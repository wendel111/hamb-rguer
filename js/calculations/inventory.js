// Regras de estoque. Funções puras que alteram o objeto `dados` recebido (use dentro de store.atualizar).
// Toda mudança de estoque passa por gravar(), que cria a movimentação correspondente.
import { uid, agora } from '../utils.js';
import { paraBase, custoPorBase, BASE_POR_TIPO } from './units.js';
import { valorPago } from './finance.js';
import { formatarMoeda } from './money.js';

const EPS = 1e-9;
export const SINAIS = { estoque_inicial: 1, compra: 1, producao: 1, ajuste_positivo: 1, perda: -1, ajuste_negativo: -1, consumo_producao: -1, consumo_venda: -1 };
export const ROTULOS = { estoque_inicial: 'Estoque inicial', compra: 'Compra', producao: 'Produção', consumo_producao: 'Consumo de produção', consumo_venda: 'Consumo de venda', perda: 'Perda', ajuste_positivo: 'Ajuste (+)', ajuste_negativo: 'Ajuste (−)', estorno: 'Estorno' };
export const CATEGORIAS = ['Carnes', 'Pães', 'Queijos e frios', 'Hortifrúti', 'Molhos e temperos', 'Preparos', 'Embalagens', 'Bebidas', 'Outros'];
export const TIPOS_ENTRADA = ['compra', 'estoque_inicial', 'producao'];

function erro(msg, codigo) { const e = new Error(msg); if (codigo) e.code = codigo; return e; }

export function custoMedioPonderado({ estoqueAnterior, custoAnterior, qtdCompra, custoTotal, custoConhecido = true }) {
  if (!Number.isFinite(qtdCompra) || !(qtdCompra > 0)) throw erro('A quantidade da compra deve ser maior que zero.');
  if (!Number.isFinite(custoTotal) || custoTotal < 0) throw erro('O valor da compra não pode ser negativo.');
  if (!custoConhecido || !(estoqueAnterior > 0)) return custoTotal / qtdCompra;
  return (estoqueAnterior * custoAnterior + custoTotal) / (estoqueAnterior + qtdCompra);
}

function gravar(dados, ins, m) {
  const novo = ins.estoqueAtual + m.delta;
  let autorizado = false;
  if (novo < -EPS) {
    if (!m.permitirNegativo) throw erro(`Estoque insuficiente de ${ins.nome}.`, 'ESTOQUE_INSUFICIENTE');
    if (!String(m.justificativaNegativo || '').trim()) throw erro('Para deixar o estoque negativo, escreva a justificativa.', 'JUSTIFICATIVA');
    autorizado = true;
  }
  ins.estoqueAtual = Math.abs(novo) < EPS ? 0 : novo;
  if (m.custoMedioNovo !== undefined) ins.custoMedio = m.custoMedioNovo;
  if (m.custoConhecidoNovo !== undefined) ins.custoConhecido = m.custoConhecidoNovo;
  const mov = {
    id: uid(), insumoId: ins.id, insumoNome: ins.nome, tipo: m.tipo, quantidade: Math.abs(m.delta), delta: m.delta,
    custoTotal: m.custoTotal, custoMedioApos: ins.custoMedio, estoqueApos: ins.estoqueAtual, em: agora(),
    descricao: m.descricao || '', origemId: m.origemId ?? null, estornoDe: m.estornoDe ?? null, estornadoPor: null,
    fornecedorId: m.fornecedorId ?? null, vendaId: m.vendaId ?? null, producaoId: m.producaoId ?? null,
    negativoAutorizado: autorizado, justificativaNegativo: autorizado ? String(m.justificativaNegativo).trim() : '',
    ...(m.extras || {}),
  };
  dados.movimentos.push(mov);
  return mov;
}

const achar = (dados, id) => {
  const i = dados.insumos.find((x) => x.id === id);
  if (!i) throw erro('Insumo não encontrado.');
  return i;
};

// quantidade e custoTotal sempre positivos; quantidade já na unidade-base.
export function registrarMovimento(dados, p) {
  const ins = achar(dados, p.insumoId);
  if (!(p.tipo in SINAIS)) throw erro('Tipo de movimentação inválido.');
  if (!ins.ativo) throw erro(`${ins.nome} está arquivado. Reative o insumo para movimentar.`);
  if (!Number.isFinite(p.quantidade) || !(p.quantidade > 0)) throw erro('A quantidade deve ser maior que zero.');
  const sinal = SINAIS[p.tipo];
  const m = { ...p, delta: sinal * p.quantidade, custoTotal: p.custoTotal ?? 0, extras: { ...(p.extras || {}) } };
  if (TIPOS_ENTRADA.includes(p.tipo)) {
    if (!Number.isFinite(m.custoTotal) || m.custoTotal < 0) throw erro('O valor não pode ser negativo.');
    if (p.tipo === 'compra' && !(m.custoTotal > 0)) throw erro('O valor da compra deve ser maior que zero.');
    if (m.custoTotal > 0) {
      m.custoMedioNovo = custoMedioPonderado({ estoqueAnterior: ins.estoqueAtual, custoAnterior: ins.custoMedio, qtdCompra: p.quantidade, custoTotal: m.custoTotal, custoConhecido: ins.custoConhecido });
      m.custoConhecidoNovo = true;
    } else if (ins.custoConhecido && ins.estoqueAtual > EPS) {
      // Entrada sem custo sobre saldo com custo conhecido: o valor do estoque é conservado e o médio se dilui.
      // (Antes o médio ficava igual e as unidades sem custo ganhavam um valor que nunca foi pago.)
      m.custoMedioNovo = (ins.estoqueAtual * ins.custoMedio) / (ins.estoqueAtual + p.quantidade);
      m.extras.custoIncompleto = true;
    } else if (ins.custoConhecido) {
      // Sem saldo valorizado para diluir: o custo destas unidades é desconhecido. Não herda o custo antigo.
      m.custoMedioNovo = 0;
      m.custoConhecidoNovo = false;
      m.extras.custoIncompleto = true;
    } else {
      m.extras.custoIncompleto = true;
    }
  } else {
    m.custoTotal = p.quantidade * ins.custoMedio; // saídas e ajustes valem o custo médio do momento
    if (!ins.custoConhecido) m.extras.custoIncompleto = true;
  }
  return gravar(dados, ins, m);
}

// ---------- Perdas ----------
// Perdas registradas a partir desta versão levam `motivoPerda` e `classificacaoPerda: 'despesa_operacional'`
// e entram na DRE como grupo próprio de despesa operacional, pelo custo médio do momento (fora do CMV).
// Perdas antigas (sem esses campos) NÃO são reclassificadas: continuam só como informação.
export const MOTIVOS_PERDA = {
  vencimento: 'Vencimento',
  deterioracao: 'Deterioração (estragou)',
  erro_operacional: 'Erro operacional (preparo, queda, acidente)',
  sobra_descartada: 'Sobra descartada',
  outro: 'Outro motivo',
};
export const CLASSIFICACAO_PERDA = 'despesa_operacional';
export const perdaClassificada = (m) => m.tipo === 'perda' && m.classificacaoPerda === CLASSIFICACAO_PERDA;

export function registrarPerda(dados, { insumoId, quantidade, motivo, observacao = '', permitirNegativo = false, justificativaNegativo = '' }) {
  if (!MOTIVOS_PERDA[motivo]) throw erro('Escolha o motivo da perda.', 'MOTIVO_PERDA');
  const obs = String(observacao || '').trim();
  return registrarMovimento(dados, {
    insumoId, tipo: 'perda', quantidade, permitirNegativo, justificativaNegativo,
    descricao: `Perda — ${MOTIVOS_PERDA[motivo]}${obs ? ': ' + obs : ''}`,
    extras: { motivoPerda: motivo, classificacaoPerda: CLASSIFICACAO_PERDA },
  });
}

// Diz por que um movimento não pode ser estornado sozinho (ou null se pode).
// Movimentos de venda e de produção só são desfeitos pelo cancelamento da operação inteira.
export function bloqueioEstornoIsolado(dados, mov) {
  if (mov.vendaId) {
    const v = dados.vendas.find((x) => x.id === mov.vendaId);
    const ref = v ? `venda #${v.numero}` : 'uma venda';
    return { codigo: 'VINCULADO_VENDA', mensagem: `Este movimento pertence à ${ref}. Para corrigir, cancele a venda em Vender → Histórico: o estoque, o CMV e a receita são desfeitos juntos.` };
  }
  if (mov.producaoId) {
    const p = dados.producoes.find((x) => x.id === mov.producaoId);
    const ref = p ? `produção de ${p.fichaNome}` : 'uma produção';
    return { codigo: 'VINCULADO_PRODUCAO', mensagem: `Este movimento pertence à ${ref}. Para corrigir, cancele a produção em Cardápio → Produção: o consumo dos insumos e a entrada do preparo são desfeitos juntos.` };
  }
  return null;
}

// Cria uma movimentação inversa que aponta para a original. A original nunca é apagada.
// `viaCancelamento` é usado só por cancelarVenda/cancelarProducao, que estornam a operação inteira.
export function estornar(dados, movId, motivo, opcoes = {}) {
  const { viaCancelamento = false, ...extras } = opcoes;
  const o = dados.movimentos.find((x) => x.id === movId);
  if (!o) throw erro('Movimentação não encontrada.');
  if (o.tipo === 'estorno') throw erro('Um estorno não pode ser estornado.');
  if (o.estornadoPor) throw erro('Esta movimentação já foi estornada.');
  if (!viaCancelamento) {
    const b = bloqueioEstornoIsolado(dados, o);
    if (b) throw erro(b.mensagem, b.codigo);
  }
  if (!String(motivo || '').trim()) throw erro('Informe o motivo do estorno.');
  // Compra com obrigação financeira: só é estornada sem pagamentos, e a obrigação é cancelada junto.
  let obrigacao = null;
  if (o.tipo === 'compra') {
    obrigacao = dados.financeiro.find((l) => l.origem === 'compra' && l.movimentoId === o.id && !l.cancelado) || null;
    if (obrigacao && valorPago(obrigacao) > 0) throw erro(`Esta compra já tem ${formatarMoeda(valorPago(obrigacao))} pagos. Estorne os pagamentos dela em Financeiro → Contas a pagar antes de estornar a compra.`, 'COMPRA_PAGA');
  }
  const ins = achar(dados, o.insumoId);
  const delta = -o.delta;
  // Movimento antigo sem custo gravado: o estorno não inventa um custo; fica com 0 e marcado como incompleto.
  const custoOriginalConhecido = Number.isFinite(o.custoTotal) && o.custoTotal >= 0;
  const custoHistorico = custoOriginalConhecido ? o.custoTotal : 0;
  const m = {
    tipo: 'estorno', delta, custoTotal: custoHistorico, descricao: `Estorno: ${motivo.trim()}`,
    origemId: o.id, estornoDe: o.id, fornecedorId: o.fornecedorId ?? null,
    vendaId: o.vendaId ?? null, producaoId: o.producaoId ?? null, ...extras, extras: {},
  };
  if (!custoOriginalConhecido || o.custoIncompleto) m.extras.custoIncompleto = true;
  // Custo médio: o estorno devolve (ou retira) exatamente o valor HISTÓRICO do movimento original, nunca o custo atual.
  // Entradas estornadas saem pelo custo da entrada; saídas estornadas voltam pelo custo com que saíram.
  const restante = ins.estoqueAtual + delta;
  const valor = ins.estoqueAtual * ins.custoMedio + Math.sign(delta) * custoHistorico;
  if (restante > EPS && ins.custoConhecido && custoOriginalConhecido && valor >= -EPS) m.custoMedioNovo = Math.max(0, valor) / restante;
  else if (restante > EPS && ins.custoConhecido) {
    // Não há como recalcular sem inventar valor (ex.: estornar uma compra cujo custo já saiu em vendas, deixando
    // valor negativo). O médio fica como estava e a diferença fica registrada para a conciliação do estoque.
    m.extras.custoMedioMantido = true;
    if (custoOriginalConhecido) m.extras.diferencaValor = valor - restante * ins.custoMedio;
  }
  const mov = gravar(dados, ins, m);
  o.estornadoPor = mov.id;
  if (obrigacao) {
    obrigacao.cancelado = true;
    obrigacao.canceladoEm = agora();
    obrigacao.motivoCancelamento = `Compra estornada: ${motivo.trim()}`;
  }
  return mov;
}

export function criarInsumo(dados, f) {
  const nome = String(f.nome || '').trim();
  if (!nome) throw erro('Digite o nome do insumo.');
  if (dados.insumos.some((i) => i.ativo && i.nome.toLowerCase() === nome.toLowerCase())) throw erro(`Já existe um insumo ativo chamado "${nome}".`);
  if (!BASE_POR_TIPO[f.tipo]) throw erro('Escolha como o insumo é medido.');
  if (!(f.estoqueMinimo >= 0)) throw erro('O estoque mínimo não pode ser negativo.');
  const ins = {
    id: uid(), nome, categoria: f.categoria || 'Outros', tipo: f.tipo, unidadeCompra: f.unidadeCompra,
    conteudoEmbalagem: f.unidadeCompra === 'emb' ? f.conteudoEmbalagem : null, estoqueMinimo: f.estoqueMinimo || 0,
    estoqueAtual: 0, custoMedio: 0, custoConhecido: false, ativo: true, criadoEm: agora(),
  };
  if (f.unidadeCompra === 'emb' && !(f.conteudoEmbalagem > 0)) throw erro('Informe quanto vem em cada embalagem.');
  paraBase(1, f.unidadeCompra, ins); // valida a unidade
  dados.insumos.push(ins);
  if (f.qtdInicial > 0) {
    const custoUnit = Number.isFinite(f.custoUnitInicial) ? f.custoUnitInicial : 0;
    if (custoUnit < 0) throw erro('O custo não pode ser negativo.');
    registrarMovimento(dados, { insumoId: ins.id, tipo: 'estoque_inicial', quantidade: paraBase(f.qtdInicial, f.unidadeCompra, ins), custoTotal: f.qtdInicial * custoUnit, descricao: 'Estoque inicial' });
  }
  return ins;
}

// Não altera estoque nem tipo de medida: estoque só muda por movimentação.
export function editarInsumo(dados, id, f) {
  const ins = achar(dados, id);
  const nome = String(f.nome || '').trim();
  if (!nome) throw erro('Digite o nome do insumo.');
  if (dados.insumos.some((i) => i.id !== id && i.ativo && i.nome.toLowerCase() === nome.toLowerCase())) throw erro(`Já existe um insumo ativo chamado "${nome}".`);
  if (!(f.estoqueMinimo >= 0)) throw erro('O estoque mínimo não pode ser negativo.');
  if (f.unidadeCompra === 'emb' && !(f.conteudoEmbalagem > 0)) throw erro('Informe quanto vem em cada embalagem.');
  Object.assign(ins, { nome, categoria: f.categoria || ins.categoria, unidadeCompra: f.unidadeCompra, conteudoEmbalagem: f.unidadeCompra === 'emb' ? f.conteudoEmbalagem : null, estoqueMinimo: f.estoqueMinimo });
  paraBase(1, ins.unidadeCompra, ins);
  return ins;
}

export function definirAtivo(dados, id, ativo) {
  const ins = achar(dados, id);
  if (ativo && dados.insumos.some((i) => i.id !== id && i.ativo && i.nome.toLowerCase() === ins.nome.toLowerCase())) throw erro(`Já existe outro insumo ativo chamado "${ins.nome}".`);
  ins.ativo = ativo;
  return ins;
}

export function diferencasInventario(insumos, contagens) {
  return insumos.filter((i) => i.ativo && Number.isFinite(contagens[i.id]))
    .map((i) => ({ insumo: i, sistema: i.estoqueAtual, contado: contagens[i.id], diff: contagens[i.id] - i.estoqueAtual }))
    .filter((d) => Math.abs(d.diff) > EPS);
}

export function aplicarInventario(dados, contagens, justificativa) {
  for (const v of Object.values(contagens)) if (Number.isFinite(v) && v < 0) throw erro('A contagem não pode ser negativa.');
  const difs = diferencasInventario(dados.insumos, contagens);
  if (!difs.length) return [];
  if (!String(justificativa || '').trim()) throw erro('Escreva a justificativa da correção de estoque.');
  return difs.map((d) => registrarMovimento(dados, {
    insumoId: d.insumo.id, tipo: d.diff > 0 ? 'ajuste_positivo' : 'ajuste_negativo', quantidade: Math.abs(d.diff),
    descricao: `Inventário: sistema ${d.sistema}, contado ${d.contado}. ${justificativa.trim()}`,
  }));
}

// Valor do estoque pelos movimentos (entradas − saídas, cada um pelo seu custo histórico) comparado com
// saldo × custo médio. Com custo médio ponderado os dois coincidem; diferença indica estoque sem custo conhecido
// ou saldo negativo no meio do caminho.
export function conciliacaoValorEstoque(dados) {
  return dados.insumos.map((ins) => {
    const movs = dados.movimentos.filter((m) => m.insumoId === ins.id);
    const quantidade = movs.reduce((a, m) => a + m.delta, 0);
    const valorMovimentos = movs.reduce((a, m) => a + Math.sign(m.delta) * (m.custoTotal || 0), 0);
    const valorSaldo = ins.estoqueAtual * ins.custoMedio;
    const custoIncompleto = movs.some((m) => m.custoIncompleto);
    const estornosSemRecalculo = movs.filter((m) => m.custoMedioMantido).length;
    return { insumoId: ins.id, nome: ins.nome, quantidade, estoqueAtual: ins.estoqueAtual, valorMovimentos, valorSaldo, diferenca: valorSaldo - valorMovimentos, custoIncompleto, estornosSemRecalculo };
  });
}

export const valorEstoque = (insumos) => insumos.filter((i) => i.ativo).reduce((a, i) => a + Math.max(0, i.estoqueAtual) * i.custoMedio, 0);
export const abaixoDoMinimo = (insumos) => insumos.filter((i) => i.ativo && i.estoqueMinimo > 0 && i.estoqueAtual <= i.estoqueMinimo);
export const comprasRecentes = (movs, n = 5) => movs.filter((m) => m.tipo === 'compra' && !m.estornadoPor).slice(-n).reverse();
