// Vendas: baixa os insumos pela ficha do produto, guarda o custo do momento e gera a receita financeira.
import { uid, agora, noIntervalo } from '../utils.js';
import { paraBase } from './units.js';
import { registrarMovimento, estornar } from './inventory.js';
import { acharProduto, acharFicha, custoProduto } from './recipes.js';
import { criarLancamento } from './finance.js';

const erro = (msg, codigo) => { const e = new Error(msg); if (codigo) e.code = codigo; return e; };

// Rendimento (porções) de uma ficha de cardápio. Recusa zero, negativo ou ausente para nunca dividir por zero.
export function rendimentoDaFicha(ficha) {
  const r = Number(ficha.rendimento);
  if (!Number.isFinite(r) || !(r > 0)) throw erro(`A ficha "${ficha.nome}" está sem rendimento válido. Corrija o rendimento antes de vender.`, 'RENDIMENTO_INVALIDO');
  return r;
}

// Quantidade-base consumida de um insumo: (quantidade na receita ÷ porções da receita) × unidades vendidas.
export const consumoPorVenda = (baseNaReceita, rendimento, unidadesVendidas) => (baseNaReceita / rendimento) * unidadesVendidas;

export function criarVenda(dados, p) {
  const entradas = Array.isArray(p.itens) ? p.itens : [];
  if (!entradas.length) throw erro('Inclua pelo menos um produto na venda.');
  const agrupado = new Map();
  for (const item of entradas) {
    const produto = acharProduto(dados, item.produtoId);
    if (!produto.ativo) throw erro(`"${produto.nome}" está arquivado e não pode ser vendido.`);
    if (!Number.isFinite(item.quantidade) || !(item.quantidade > 0)) throw erro(`Informe a quantidade de "${produto.nome}".`);
    agrupado.set(produto.id, (agrupado.get(produto.id) || 0) + item.quantidade);
  }

  const numero = Math.max(0, ...dados.vendas.map((v) => v.numero || 0)) + 1;
  const vendaId = uid();
  const itens = [];
  const movimentosIds = [];
  let subtotal = 0, custoTotal = 0;

  for (const [produtoId, quantidade] of agrupado) {
    const produto = acharProduto(dados, produtoId);
    const { custo } = custoProduto(dados, produto);
    const precoUnitario = produto.precoVenda;
    subtotal += precoUnitario * quantidade;
    custoTotal += custo * quantidade;
    const itemVenda = {
      produtoId, produtoNome: produto.nome, quantidade, precoUnitario, custoUnitario: custo,
      fichaId: produto.fichaId || null,
    };
    itens.push(itemVenda);

    if (produto.fichaId) {
      const ficha = acharFicha(dados, produto.fichaId);
      if (!ficha.ativo) throw erro(`A ficha "${ficha.nome}" está arquivada. Reative-a antes de vender "${produto.nome}".`);
      if (ficha.tipo !== 'produto') throw erro(`A ficha "${ficha.nome}" é um preparo e não pode ser vendida diretamente.`);
      const rendimento = rendimentoDaFicha(ficha);
      // Guarda o rendimento usado na baixa: o diagnóstico do B1 separa vendas novas (corretas) das antigas.
      itemVenda.rendimentoFicha = rendimento;
      for (const item of ficha.itens) {
        const insumo = dados.insumos.find((i) => i.id === item.insumoId);
        if (!insumo) throw erro(`Um insumo da ficha "${ficha.nome}" não existe mais.`);
        // A ficha descreve a receita inteira; cada unidade vendida consome uma porção (receita ÷ rendimento).
        const qtd = consumoPorVenda(paraBase(item.quantidade, item.unidade, insumo), rendimento, quantidade);
        const mov = registrarMovimento(dados, {
          insumoId: insumo.id, tipo: 'consumo_venda', quantidade: qtd,
          descricao: `Venda #${numero} — ${produto.nome}`,
          origemId: vendaId, vendaId,
          permitirNegativo: p.permitirNegativo,
          justificativaNegativo: p.justificativaNegativo,
        });
        movimentosIds.push(mov.id);
      }
    }
  }

  const desconto = Number(p.desconto) || 0;
  if (desconto < 0) throw erro('O desconto não pode ser negativo.');
  if (desconto > subtotal + 1e-9) throw erro('O desconto não pode ser maior que o subtotal.');
  const total = Math.max(0, subtotal - desconto);

  const venda = {
    id: vendaId, numero, em: agora(), itens, subtotal, desconto, total,
    custoTotal, lucro: total - custoTotal, formaPagamento: p.formaPagamento || 'Dinheiro',
    observacao: String(p.observacao || '').trim(), movimentosIds, cancelada: false,
    canceladaEm: null, motivoCancelamento: '',
  };
  dados.vendas.push(venda);

  if (total > 0) {
    criarLancamento(dados, {
      tipo: 'receita', categoria: 'Vendas', descricao: `Venda #${numero}`,
      valor: total, em: venda.em, pago: true, formaPagamento: venda.formaPagamento,
      origem: 'venda', vendaId,
    });
  }
  return venda;
}

// Cancela a venda: devolve o estoque por estorno, marca a venda e cancela a receita financeira.
export function cancelarVenda(dados, vendaId, motivo) {
  const venda = dados.vendas.find((v) => v.id === vendaId);
  if (!venda) throw erro('Venda não encontrada.');
  if (venda.cancelada) throw erro('Esta venda já está cancelada.');
  const m = String(motivo || '').trim();
  if (!m) throw erro('Informe o motivo do cancelamento.');

  for (const movId of venda.movimentosIds || []) {
    const mov = dados.movimentos.find((x) => x.id === movId);
    if (mov && !mov.estornadoPor) estornar(dados, movId, `Cancelamento da venda #${venda.numero}: ${m}`, { viaCancelamento: true });
  }

  venda.cancelada = true;
  venda.canceladaEm = agora();
  venda.motivoCancelamento = m;

  for (const l of dados.financeiro) {
    if (l.vendaId === venda.id && !l.cancelado) {
      l.cancelado = true;
      l.canceladoEm = agora();
      l.motivoCancelamento = `Venda #${venda.numero} cancelada`;
    }
  }
  return venda;
}

export const vendasDoPeriodo = (vendas, de, ate) =>
  vendas.filter((v) => !v.cancelada && noIntervalo(v.em, de, ate));

export function resumoVendas(vendas, de, ate) {
  const lista = vendasDoPeriodo(vendas, de, ate);
  let receita = 0, custo = 0, itens = 0;
  const porForma = {};
  const produtos = new Map();

  for (const v of lista) {
    receita += v.total || 0;
    custo += v.custoTotal || 0;
    const forma = v.formaPagamento || 'Outro';
    porForma[forma] = (porForma[forma] || 0) + (v.total || 0);
    for (const item of v.itens || []) {
      itens += item.quantidade || 0;
      const atual = produtos.get(item.produtoNome) || { nome: item.produtoNome, quantidade: 0, receita: 0, custo: 0 };
      atual.quantidade += item.quantidade || 0;
      atual.receita += (item.precoUnitario || 0) * (item.quantidade || 0);
      atual.custo += (item.custoUnitario || 0) * (item.quantidade || 0);
      produtos.set(item.produtoNome, atual);
    }
  }

  const lucro = receita - custo;
  const ranking = [...produtos.values()].sort((a, b) => b.receita - a.receita);
  return {
    lista, quantidade: lista.length, itens, receita, custo, lucro,
    ticketMedio: lista.length ? receita / lista.length : 0,
    cmvPct: receita > 0 ? (custo / receita) * 100 : 0,
    margemPct: receita > 0 ? (lucro / receita) * 100 : 0,
    porForma, ranking,
  };
}

export const vendasRecentes = (vendas, n = 5) => vendas.slice(-n).reverse();
