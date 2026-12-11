// Vendas: baixa os insumos pela ficha do produto, congela preços, desconto e custo do momento e gera a receita financeira.
// Dinheiro em centavos inteiros (money.js); a venda guarda reais com 2 casas.
import { uid, agora, noIntervalo, diaDe, hoje } from '../utils.js';
import { paraBase } from './units.js';
import { registrarMovimento, estornar } from './inventory.js';
import { acharProduto, acharFicha } from './recipes.js';
import { criarLancamento, FORMAS_PAGAMENTO, valorPago, reembolsosDe, reembolsosAtivos, reembolsadoCent, valorReembolsado } from './finance.js';
import { centavos, reais, arredInt, ratear, formatarMoeda, exigirCentavos } from './money.js';

const erro = (msg, codigo) => { const e = new Error(msg); if (codigo) e.code = codigo; return e; };

// Rendimento (porções) de uma ficha de cardápio. Recusa zero, negativo ou ausente para nunca dividir por zero.
export function rendimentoDaFicha(ficha) {
  const r = Number(ficha.rendimento);
  if (!Number.isFinite(r) || !(r > 0)) throw erro(`A ficha "${ficha.nome}" está sem rendimento válido. Corrija o rendimento antes de vender.`, 'RENDIMENTO_INVALIDO');
  return r;
}

// Quantidade-base consumida de um insumo: (quantidade na receita ÷ porções da receita) × unidades vendidas.
export const consumoPorVenda = (baseNaReceita, rendimento, unidadesVendidas) => (baseNaReceita / rendimento) * unidadesVendidas;

// Desconto da venda em centavos. Aceita valor fixo (`desconto`, em reais) OU percentual (`descontoPercentual`).
export function calcularDesconto(subtotalC, { desconto, descontoPercentual } = {}) {
  const temValor = desconto !== undefined && desconto !== null && desconto !== '' && Number(desconto) !== 0;
  const temPct = descontoPercentual !== undefined && descontoPercentual !== null && descontoPercentual !== '' && Number(descontoPercentual) !== 0;
  if (temValor && temPct) throw erro('Use desconto em reais OU em percentual, não os dois.', 'DESCONTO_DUPLO');
  if (temPct) {
    const pct = Number(descontoPercentual);
    if (!Number.isFinite(pct)) throw erro('O percentual de desconto é inválido.');
    if (pct < 0) throw erro('O desconto não pode ser negativo.');
    if (pct > 100) throw erro('O desconto não pode ser maior que 100%.');
    return { descontoC: arredInt((subtotalC * pct) / 100), tipo: 'percentual', percentual: pct };
  }
  const c = temValor ? centavos(desconto) : 0;
  if (!Number.isFinite(c)) throw erro('O valor do desconto é inválido.');
  if (c < 0) throw erro('O desconto não pode ser negativo.');
  if (c > subtotalC) throw erro('O desconto não pode ser maior que o subtotal.');
  return { descontoC: c, tipo: c > 0 ? 'valor' : null, percentual: null };
}

// Confere os pagamentos contra o valor devido. Regra explícita de troco: só pagamento em Dinheiro pode
// receber mais que a sua parte (o excesso vira troco). A soma das partes tem de ser exatamente o total.
export function conferirPagamentos(totalC, linhas) {
  if (totalC === 0) {
    if ((linhas || []).some((l) => centavos(l.valor) > 0)) throw erro('Esta venda está zerada e não pode ter pagamento.', 'PAGAMENTO_ACIMA');
    return { pagamentos: [], trocoC: 0 };
  }
  if (!Array.isArray(linhas) || !linhas.length) throw erro('Informe a forma de pagamento.', 'SEM_PAGAMENTO');
  let somaC = 0, trocoC = 0;
  const pagamentos = linhas.map((l) => {
    const forma = String(l.forma || '').trim();
    if (!FORMAS_PAGAMENTO.includes(forma)) throw erro(`Forma de pagamento inválida: "${forma || 'vazia'}".`, 'FORMA_INVALIDA');
    const c = centavos(l.valor);
    if (!Number.isFinite(c)) throw erro(`O valor pago em ${forma} é inválido.`, 'VALOR_INVALIDO');
    if (c < 0) throw erro(`O valor pago em ${forma} não pode ser negativo.`, 'VALOR_NEGATIVO');
    if (c === 0) throw erro(`O valor pago em ${forma} deve ser maior que zero (remova a linha vazia).`, 'VALOR_ZERO');
    const p = { forma, valor: reais(c) };
    const temRecebido = l.recebido !== undefined && l.recebido !== null && l.recebido !== '';
    if (temRecebido) {
      const rc = centavos(l.recebido);
      if (!Number.isFinite(rc) || rc < 0) throw erro('O valor recebido é inválido.', 'VALOR_INVALIDO');
      if (forma !== 'Dinheiro' && rc !== c) throw erro(`Só pagamento em Dinheiro pode ter troco. Em ${forma}, o valor recebido deve ser igual à parte paga.`, 'PAGAMENTO_ACIMA');
      if (rc < c) throw erro('O valor recebido em dinheiro é menor que a parte paga em dinheiro.', 'PAGAMENTO_INSUFICIENTE');
      if (rc > c) { p.recebido = reais(rc); p.troco = reais(rc - c); trocoC += rc - c; }
    }
    somaC += c;
    return p;
  });
  if (somaC > totalC) throw erro(`Os pagamentos somam ${formatarMoeda(reais(somaC))}, mais que o total de ${formatarMoeda(reais(totalC))}. Para dar troco, informe o valor recebido em dinheiro.`, 'PAGAMENTO_ACIMA');
  if (somaC < totalC) throw erro(`Faltam ${formatarMoeda(reais(totalC - somaC))} para fechar o total de ${formatarMoeda(reais(totalC))}.`, 'PAGAMENTO_INSUFICIENTE');
  return { pagamentos, trocoC };
}

// Pagamentos de uma venda (vendas antigas têm só `formaPagamento`).
export const pagamentosDaVenda = (v) => (Array.isArray(v.pagamentos) ? v.pagamentos : (v.total > 0 ? [{ forma: v.formaPagamento || 'Outro', valor: v.total }] : []));

export function criarVenda(dados, p) {
  const entradas = Array.isArray(p.itens) ? p.itens : [];
  if (!entradas.length) throw erro('Inclua pelo menos um produto na venda.');
  if (p.chave && dados.vendas.some((v) => v.chave === p.chave)) throw erro('Esta venda já foi registrada (pedido repetido). Nada foi gravado de novo.', 'VENDA_DUPLICADA');
  const agrupado = new Map();
  for (const item of entradas) {
    const produto = acharProduto(dados, item.produtoId);
    if (!produto.ativo) throw erro(`"${produto.nome}" está arquivado e não pode ser vendido.`);
    if (!Number.isFinite(item.quantidade) || !(item.quantidade > 0)) throw erro(`Informe a quantidade de "${produto.nome}".`);
    agrupado.set(produto.id, (agrupado.get(produto.id) || 0) + item.quantidade);
  }

  // 1ª passada: preços congelados e validações (nada é gravado ainda).
  const linhas = [];
  for (const [produtoId, quantidade] of agrupado) {
    const produto = acharProduto(dados, produtoId);
    const precoC = centavos(produto.precoVenda);
    if (!Number.isFinite(precoC) || precoC < 0) throw erro(`O preço de "${produto.nome}" é inválido.`);
    let ficha = null, rendimento = null;
    if (produto.fichaId) {
      ficha = acharFicha(dados, produto.fichaId);
      if (!ficha.ativo) throw erro(`A ficha "${ficha.nome}" está arquivada. Reative-a antes de vender "${produto.nome}".`);
      if (ficha.tipo !== 'produto') throw erro(`A ficha "${ficha.nome}" é um preparo e não pode ser vendida diretamente.`);
      rendimento = rendimentoDaFicha(ficha);
    }
    linhas.push({ produto, quantidade, precoC, brutoC: arredInt(precoC * quantidade), ficha, rendimento });
  }
  const subtotalC = linhas.reduce((a, l) => a + l.brutoC, 0);
  const { descontoC, tipo: descontoTipo, percentual } = calcularDesconto(subtotalC, p);
  const totalC = subtotalC - descontoC;
  const rateio = ratear(descontoC, linhas.map((l) => l.brutoC));
  const linhasPag = Array.isArray(p.pagamentos) && p.pagamentos.length
    ? p.pagamentos
    : (totalC > 0 ? [{ forma: p.formaPagamento || 'Dinheiro', valor: reais(totalC), recebido: p.valorRecebido }] : []);
  const { pagamentos, trocoC } = conferirPagamentos(totalC, linhasPag);

  // 2ª passada: baixa de estoque. O CMV de cada item é a soma do custo dos movimentos que ele gerou.
  const numero = Math.max(0, ...dados.vendas.map((v) => v.numero || 0)) + 1;
  const vendaId = uid();
  const itens = [];
  const movimentosIds = [];
  let custoTotal = 0, custoIncompleto = false;
  linhas.forEach((l, idx) => {
    const { produto, quantidade, ficha, rendimento } = l;
    let custoItem = 0, incompleto = false;
    if (ficha) {
      for (const item of ficha.itens) {
        const insumo = dados.insumos.find((i) => i.id === item.insumoId);
        if (!insumo) throw erro(`Um insumo da ficha "${ficha.nome}" não existe mais.`);
        if (!insumo.custoConhecido) incompleto = true;
        // A ficha descreve a receita inteira; cada unidade vendida consome uma porção (receita ÷ rendimento).
        const qtd = consumoPorVenda(paraBase(item.quantidade, item.unidade, insumo), rendimento, quantidade);
        const mov = registrarMovimento(dados, {
          insumoId: insumo.id, tipo: 'consumo_venda', quantidade: qtd,
          descricao: `Venda #${numero} — ${produto.nome}`,
          origemId: vendaId, vendaId,
          permitirNegativo: p.permitirNegativo,
          justificativaNegativo: p.justificativaNegativo,
        });
        custoItem += mov.custoTotal;
        movimentosIds.push(mov.id);
      }
    } else {
      custoItem = (produto.custoManual || 0) * quantidade;
      incompleto = !(produto.custoManual > 0);
    }
    custoTotal += custoItem;
    custoIncompleto = custoIncompleto || incompleto;
    const itemVenda = {
      produtoId: produto.id, produtoNome: produto.nome, quantidade,
      precoUnitario: reais(l.precoC), valorBruto: reais(l.brutoC),
      descontoRateado: reais(rateio[idx]), valorLiquido: reais(l.brutoC - rateio[idx]),
      custoUnitario: quantidade > 0 ? custoItem / quantidade : 0, custoTotal: custoItem,
      custoIncompleto: incompleto, fichaId: produto.fichaId || null,
    };
    // Guarda o rendimento usado na baixa: o diagnóstico do B1 separa vendas novas (corretas) das antigas.
    if (ficha) itemVenda.rendimentoFicha = rendimento;
    itens.push(itemVenda);
  });

  const formas = [...new Set(pagamentos.map((x) => x.forma))];
  const total = reais(totalC);
  const venda = {
    id: vendaId, numero, em: agora(), itens,
    subtotal: reais(subtotalC), desconto: reais(descontoC), descontoTipo, descontoPercentual: percentual, total,
    custoTotal, custoIncompleto, lucro: total - custoTotal,
    formaPagamento: formas.length > 1 ? 'Dividido' : (formas[0] || p.formaPagamento || 'Dinheiro'),
    pagamentos, troco: reais(trocoC), chave: p.chave || null, versaoCalculo: 2,
    observacao: String(p.observacao || '').trim(), movimentosIds, cancelada: false,
    canceladaEm: null, motivoCancelamento: '',
  };
  dados.vendas.push(venda);

  if (totalC > 0) {
    criarLancamento(dados, {
      tipo: 'receita', categoria: 'Vendas', descricao: `Venda #${numero}`,
      valor: total, em: venda.em, formaPagamento: venda.formaPagamento,
      pagamentos: pagamentos.map((x) => ({ valor: x.valor, em: venda.em, forma: x.forma })),
      origem: 'venda', vendaId,
    });
  }
  return venda;
}

// Cancela a venda: devolve o estoque por estorno, marca a venda e cancela a receita financeira.
// Cancelamento de venda. O estoque sempre volta por estorno e a venda sai da receita e do CMV (DRE pela data da venda).
// O que muda é o dinheiro:
//  modo 'anulacao' (padrão, comportamento anterior): a venda foi registrada por engano e o dinheiro não entrou.
//                   O recebimento sai do caixa. Recusado se já houve devolução de dinheiro.
//  modo 'reembolso': o cliente pagou e recebeu o dinheiro de volta. A entrada original fica no caixa na data dela
//                   e o que ainda não foi devolvido vira uma saída na data do reembolso (`em`).
export function cancelarVenda(dados, vendaId, motivo, opcoes = {}) {
  const venda = dados.vendas.find((v) => v.id === vendaId);
  if (!venda) throw erro('Venda não encontrada.');
  if (venda.cancelada) throw erro('Esta venda já está cancelada.', 'JA_CANCELADA');
  const m = String(motivo || '').trim();
  if (!m) throw erro('Informe o motivo do cancelamento.');
  const modo = opcoes.modo || 'anulacao';
  if (modo !== 'anulacao' && modo !== 'reembolso') throw erro('Escolha como o cancelamento afeta o dinheiro.', 'MODO_CANCELAMENTO');
  const lanc = lancamentoDaVenda(dados, venda);

  // Validações antes de qualquer alteração.
  let reembolso = null;
  if (modo === 'anulacao' && lanc && reembolsosAtivos(lanc).length) {
    throw erro(`Esta venda já teve ${formatarMoeda(valorReembolsado(lanc))} devolvidos ao cliente: o dinheiro entrou. Cancele escolhendo "o cliente pagou e recebeu o dinheiro de volta".`, 'REEMBOLSO_EXISTENTE');
  }
  if (modo === 'reembolso') {
    if (!lanc) throw erro('Esta venda não tem lançamento financeiro; não há recebimento para reembolsar. Cancele como registro por engano.', 'SEM_LANCAMENTO');
    const restante = centavos(valorPago(lanc)) - reembolsadoCent(lanc);
    if (restante > 0) reembolso = novoReembolso(venda, lanc, { valor: reais(restante), em: opcoes.em, forma: opcoes.forma, motivo: `Cancelamento: ${m}`, chave: opcoes.chave });
  }

  for (const movId of venda.movimentosIds || []) {
    const mov = dados.movimentos.find((x) => x.id === movId);
    if (mov && !mov.estornadoPor) estornar(dados, movId, `Cancelamento da venda #${venda.numero}: ${m}`, { viaCancelamento: true });
  }

  venda.cancelada = true;
  venda.canceladaEm = agora();
  venda.motivoCancelamento = m;
  venda.tipoCancelamento = modo;

  for (const l of dados.financeiro) {
    if (l.vendaId === venda.id && !l.cancelado) {
      l.cancelado = true;
      l.canceladoEm = agora();
      l.motivoCancelamento = `Venda #${venda.numero} cancelada`;
      l.tipoCancelamento = modo;
    }
  }
  if (reembolso) {
    if (!Array.isArray(lanc.reembolsos)) lanc.reembolsos = [];
    lanc.reembolsos.push(reembolso);
  }
  return venda;
}

export const lancamentoDaVenda = (dados, venda) => dados.financeiro.find((l) => l.vendaId === venda.id && l.origem === 'venda') || dados.financeiro.find((l) => l.vendaId === venda.id) || null;

function novoReembolso(venda, lanc, { valor, em, forma, motivo, chave }) {
  const c = exigirCentavos(valor, 'O valor do reembolso');
  const restante = centavos(valorPago(lanc)) - reembolsadoCent(lanc);
  if (restante <= 0) throw erro('Todo o valor recebido desta venda já foi devolvido.', 'JA_REEMBOLSADO');
  if (c > restante) throw erro(`O reembolso (${formatarMoeda(reais(c))}) é maior que o valor recebido ainda não devolvido (${formatarMoeda(reais(restante))}). Nada foi registrado.`, 'REEMBOLSO_ACIMA');
  if (chave && reembolsosDe(lanc).some((r) => r.chave === chave)) throw erro('Este reembolso já foi registrado.', 'REEMBOLSO_DUPLICADO');
  const formaFinal = forma || pagamentosDaVenda(venda)[0]?.forma || 'Dinheiro';
  if (!FORMAS_PAGAMENTO.includes(formaFinal)) throw erro('Forma de devolução inválida.', 'FORMA_INVALIDA');
  const dia = diaDe(em) || hoje();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) throw erro('Data do reembolso inválida.');
  if (dia < diaDe(venda.em)) throw erro('O reembolso não pode ser anterior à venda.', 'DATA_ANTERIOR');
  const mot = String(motivo || '').trim();
  if (!mot) throw erro('Informe o motivo da devolução.');
  return { id: uid(), valor: reais(c), em: dia, forma: formaFinal, motivo: mot, chave: chave || null, registradoEm: agora(), estornado: false };
}

// Devolução parcial de dinheiro (abatimento) numa venda que continua válida. Não mexe no estoque nem no CMV:
// os itens foram consumidos. Na DRE aparece como "Devoluções e abatimentos" na data do reembolso.
// Também serve para completar o reembolso de uma venda cancelada com reembolso.
export function registrarReembolso(dados, vendaId, { valor, em, forma, motivo, chave = null } = {}) {
  const venda = dados.vendas.find((v) => v.id === vendaId);
  if (!venda) throw erro('Venda não encontrada.');
  if (venda.cancelada && venda.tipoCancelamento !== 'reembolso') throw erro('Esta venda foi cancelada como registro por engano: não houve recebimento para devolver.', 'VENDA_ANULADA');
  const lanc = lancamentoDaVenda(dados, venda);
  if (!lanc) throw erro('Esta venda não tem lançamento financeiro; não há recebimento para devolver.', 'SEM_LANCAMENTO');
  const r = novoReembolso(venda, lanc, { valor, em, forma, motivo, chave });
  if (!Array.isArray(lanc.reembolsos)) lanc.reembolsos = [];
  lanc.reembolsos.push(r);
  return r;
}

// Desfaz um reembolso registrado por engano. Ele continua no histórico, marcado como estornado.
export function estornarReembolso(dados, vendaId, reembolsoId, motivo) {
  const venda = dados.vendas.find((v) => v.id === vendaId);
  if (!venda) throw erro('Venda não encontrada.');
  const lanc = lancamentoDaVenda(dados, venda);
  const r = reembolsosDe(lanc).find((x) => x.id === reembolsoId);
  if (!r) throw erro('Reembolso não encontrado.');
  if (r.estornado) throw erro('Este reembolso já foi estornado.', 'JA_ESTORNADO');
  const mot = String(motivo || '').trim();
  if (!mot) throw erro('Informe o motivo do estorno do reembolso.');
  Object.assign(r, { estornado: true, estornadoEm: agora(), motivoEstorno: mot });
  return r;
}


export const vendasDoPeriodo = (vendas, de, ate) =>
  vendas.filter((v) => !v.cancelada && noIntervalo(v.em, de, ate));

// Desconto por item de uma venda. Vendas antigas não guardavam o rateio: ele é calculado aqui só para leitura
// (mesma regra determinística), sem alterar o registro.
export function itensComRateio(v) {
  const itens = v.itens || [];
  if (itens.every((i) => i.valorLiquido !== undefined)) return itens;
  const brutos = itens.map((i) => centavos((i.precoUnitario || 0) * (i.quantidade || 0)) || 0);
  const somaBrutos = brutos.reduce((a, b) => a + b, 0);
  const descC = Math.min(centavos(v.desconto || 0) || 0, somaBrutos);
  const partes = somaBrutos > 0 ? ratear(descC, brutos) : brutos.map(() => 0);
  return itens.map((i, k) => ({ ...i, valorBruto: reais(brutos[k]), descontoRateado: reais(partes[k]), valorLiquido: reais(brutos[k] - partes[k]) }));
}

export function resumoVendas(vendas, de, ate) {
  const lista = vendasDoPeriodo(vendas, de, ate);
  let receitaC = 0, brutoC = 0, descontoC = 0, custo = 0, itens = 0, semCusto = 0;
  const porForma = {};
  const produtos = new Map();

  for (const v of lista) {
    receitaC += centavos(v.total || 0) || 0;
    brutoC += centavos(v.subtotal ?? v.total ?? 0) || 0;
    descontoC += centavos(v.desconto || 0) || 0;
    if (Number.isFinite(v.custoTotal)) custo += v.custoTotal;
    if (v.custoIncompleto || !Number.isFinite(v.custoTotal)) semCusto += 1;
    for (const pg of pagamentosDaVenda(v)) porForma[pg.forma] = (porForma[pg.forma] || 0) + (centavos(pg.valor) || 0);
    for (const item of itensComRateio(v)) {
      itens += item.quantidade || 0;
      const atual = produtos.get(item.produtoNome) || { nome: item.produtoNome, quantidade: 0, receitaC: 0, liquidaC: 0, custo: 0 };
      atual.quantidade += item.quantidade || 0;
      atual.receitaC += centavos(item.valorBruto) || 0;
      atual.liquidaC += centavos(item.valorLiquido) || 0;
      atual.custo += Number.isFinite(item.custoTotal) ? item.custoTotal : (item.custoUnitario || 0) * (item.quantidade || 0);
      produtos.set(item.produtoNome, atual);
    }
  }

  // Custo é avaliação de estoque (precisão total); o total do período é arredondado uma vez, no centavo.
  const custoC = centavos(custo) || 0;
  const receita = reais(receitaC), custoR = reais(custoC), lucro = reais(receitaC - custoC);
  const ranking = [...produtos.values()]
    .map((x) => ({ nome: x.nome, quantidade: x.quantidade, receita: reais(x.receitaC), receitaLiquida: reais(x.liquidaC), custo: x.custo }))
    .sort((a, b) => b.receita - a.receita);
  return {
    lista, quantidade: lista.length, itens, receita, receitaBruta: reais(brutoC), descontos: reais(descontoC),
    custo: custoR, lucro, semCusto,
    ticketMedio: lista.length ? reais(Math.round(receitaC / lista.length)) : 0,
    cmvPct: receitaC > 0 ? (custoC / receitaC) * 100 : 0,
    margemPct: receitaC > 0 ? ((receitaC - custoC) / receitaC) * 100 : 0,
    porForma: Object.fromEntries(Object.entries(porForma).map(([k, c]) => [k, reais(c)])),
    ranking,
  };
}

export const vendasRecentes = (vendas, n = 5) => vendas.slice(-n).reverse();
