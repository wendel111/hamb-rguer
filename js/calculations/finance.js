// Lançamentos financeiros, pagamentos e fluxo de caixa.
// Receitas de vendas e obrigações de compras de insumos entram automaticamente; o resto é manual.
// Dinheiro é sempre calculado em centavos inteiros (money.js). Os registros guardam reais com 2 casas.
import { uid, agora, noIntervalo, diaDe, hoje } from '../utils.js';
import { centavos, reais, somaMoeda, exigirCentavos, formatarMoeda } from './money.js';

const erro = (msg, codigo) => { const e = new Error(msg); if (codigo) e.code = codigo; return e; };

export const TIPOS_LANCAMENTO = { receita: 'Receita', despesa: 'Despesa' };
export const CAT_TRANSFERENCIA = 'Transferência entre contas';
export const CAT_JUROS = 'Juros e encargos financeiros';
export const CAT_AMORTIZACAO = 'Pagamento de empréstimo (principal)';
export const CAT_COMPRA = 'Compra de insumos';
export const CATEGORIAS_RECEITA = ['Vendas', 'Outras receitas', 'Aporte', 'Empréstimo', CAT_TRANSFERENCIA, 'Outros'];
export const CATEGORIAS_DESPESA = ['Aluguel', 'Salários', 'Energia', 'Água', 'Internet', 'Gás', 'Marketing', 'Manutenção', 'Impostos', 'Taxas', CAT_JUROS, CAT_AMORTIZACAO, CAT_TRANSFERENCIA, 'Outros'];
export const FORMAS_PAGAMENTO = ['Dinheiro', 'Pix', 'Cartão de débito', 'Cartão de crédito', 'Vale refeição', 'Outro'];

// ---------- Natureza: o que cada lançamento representa para a gestão ----------
// Deduzida do tipo, da categoria e da origem. Nenhum registro antigo é reescrito para isso.
//  grupo  = onde entra no fluxo de caixa (operacional | financiamento | fora)
//  dre    = onde entra na DRE (null = fica fora do resultado)
export const NATUREZAS = {
  venda: { rotulo: 'Vendas (registradas em Vender)', grupo: 'operacional', dre: null },
  receita_vendas_manual: { rotulo: 'Vendas lançadas manualmente', grupo: 'operacional', dre: 'outras_receitas' },
  receita_operacional: { rotulo: 'Outras receitas operacionais', grupo: 'operacional', dre: 'outras_receitas' },
  aporte: { rotulo: 'Aporte de capital', grupo: 'financiamento', dre: null },
  emprestimo_recebido: { rotulo: 'Empréstimo recebido', grupo: 'financiamento', dre: null },
  despesa_operacional: { rotulo: 'Despesas operacionais', grupo: 'operacional', dre: 'despesa_operacional' },
  despesa_financeira: { rotulo: 'Juros e encargos financeiros', grupo: 'financiamento', dre: 'despesa_financeira' },
  amortizacao: { rotulo: 'Pagamento de empréstimo (principal)', grupo: 'financiamento', dre: null },
  compra_estoque: { rotulo: 'Compras de insumos (viram estoque)', grupo: 'operacional', dre: null },
  transferencia: { rotulo: 'Transferências entre contas', grupo: 'fora', dre: null },
};

export function naturezaLancamento(l) {
  if (l.origem === 'venda') return 'venda';
  if (l.origem === 'compra') return 'compra_estoque';
  const cat = String(l.categoria || '');
  if (cat === CAT_TRANSFERENCIA) return 'transferencia';
  if (l.tipo === 'receita') {
    if (cat === 'Aporte') return 'aporte';
    if (cat === 'Empréstimo') return 'emprestimo_recebido';
    if (cat === 'Vendas') return 'receita_vendas_manual';
    return 'receita_operacional';
  }
  if (cat === CAT_JUROS) return 'despesa_financeira';
  if (cat === CAT_AMORTIZACAO) return 'amortizacao';
  return 'despesa_operacional';
}

// Grupos de despesa operacional na DRE.
const GRUPO_DESPESA = {
  Aluguel: 'administrativas', 'Salários': 'administrativas', Energia: 'administrativas', 'Água': 'administrativas',
  Internet: 'administrativas', 'Gás': 'administrativas', 'Manutenção': 'administrativas',
  Marketing: 'comerciais', Taxas: 'comerciais', Impostos: 'tributarias',
};
export const grupoDespesa = (categoria) => GRUPO_DESPESA[categoria] || 'outras';
export const ROTULOS_GRUPO_DESPESA = { administrativas: 'Despesas administrativas', comerciais: 'Despesas comerciais (marketing, taxas)', tributarias: 'Impostos e tributos', perdas: 'Perdas de estoque (custo)', outras: 'Outras despesas operacionais' };

// ---------- Pagamentos ----------
// Lançamentos novos guardam `pagamentos: [{ id, valor, em, forma, estornado }]`.
// Lançamentos antigos só têm `pago` (true/false): são lidos como um pagamento único, sem alterar o registro.
const JANELA_PAGO_NA_CRIACAO = 60_000;

function dataPagamentoLegado(l) {
  if (l.origem === 'venda' || !l.pagoEm) return diaDe(l.em);
  const pg = Date.parse(l.pagoEm), cr = Date.parse(l.criadoEm);
  // Marcado como pago no próprio cadastro: o pagamento é da data informada no lançamento.
  if (Number.isFinite(pg) && Number.isFinite(cr) && Math.abs(pg - cr) < JANELA_PAGO_NA_CRIACAO) return diaDe(l.em);
  return diaDe(l.pagoEm);
}

export function pagamentosDe(l) {
  if (Array.isArray(l.pagamentos)) return l.pagamentos;
  if (!l.pago) return [];
  return [{ id: `legado-${l.id}`, valor: l.valor, em: dataPagamentoLegado(l), forma: l.formaPagamento || null, legado: true, estornado: false }];
}
export const pagamentosAtivos = (l) => pagamentosDe(l).filter((p) => !p.estornado);
const pagoCent = (l) => pagamentosAtivos(l).reduce((a, p) => a + (centavos(p.valor) || 0), 0);
export const valorPago = (l) => reais(pagoCent(l));

// ---------- Reembolsos (devolução de dinheiro de uma venda já recebida) ----------
// Ficam em `reembolsos: [{ id, valor, em, forma, motivo, chave, estornado }]` no lançamento da venda.
// A entrada original continua no caixa na data dela; o reembolso é uma saída na data em que o dinheiro foi devolvido.
export const reembolsosDe = (l) => (Array.isArray(l?.reembolsos) ? l.reembolsos : []);
export const reembolsosAtivos = (l) => reembolsosDe(l).filter((r) => !r.estornado);
export const reembolsadoCent = (l) => reembolsosAtivos(l).reduce((a, r) => a + (centavos(r.valor) || 0), 0);
export const valorReembolsado = (l) => reais(reembolsadoCent(l));
// Lançamento cancelado só sai do caixa quando foi anulado (registro por engano, dinheiro não entrou).
// Cancelamento com reembolso mantém a entrada e mostra a devolução. Cancelamentos antigos (sem tipo) são anulações.
export const contaNoCaixa = (l) => !l.cancelado || l.tipoCancelamento === 'reembolso';
export const saldoPendente = (l) => (l.cancelado ? 0 : reais(Math.max(0, centavos(l.valor) - pagoCent(l))));
export function situacaoLancamento(l) {
  if (l.cancelado) return 'cancelado';
  const pago = pagoCent(l), total = centavos(l.valor);
  if (pago >= total) return 'pago';
  return pago > 0 ? 'parcial' : 'pendente';
}

// Converte o formato antigo (só `pago`) em lista de pagamentos. Só é chamado quando o usuário mexe no lançamento.
function materializar(l) {
  if (!Array.isArray(l.pagamentos)) l.pagamentos = pagamentosDe(l).map((p) => ({ ...p }));
}
function sincronizar(l) {
  const quitado = situacaoLancamento(l) === 'pago';
  if (quitado && !l.pago) l.pagoEm = agora();
  if (!quitado) l.pagoEm = null;
  l.pago = quitado;
}

const acharLancamento = (dados, id) => {
  const l = dados.financeiro.find((x) => x.id === id);
  if (!l) throw erro('Lançamento não encontrado.');
  return l;
};

function dataValida(valor, padrao) {
  const d = diaDe(valor) || padrao;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw erro('Data inválida.');
  return d;
}

// Registra um pagamento (ou recebimento) total ou parcial. Nunca aceita mais do que o saldo pendente.
export function registrarPagamento(dados, id, { valor, em, forma = null, chave = null } = {}) {
  const l = acharLancamento(dados, id);
  if (l.cancelado) throw erro('Um lançamento cancelado não pode receber pagamentos.');
  if (l.origem === 'venda') throw erro('O recebimento de uma venda é registrado na própria venda.');
  const c = exigirCentavos(valor, 'O valor do pagamento');
  if (chave && pagamentosAtivos(l).some((p) => p.chave === chave)) throw erro('Este pagamento já foi registrado.', 'PAGAMENTO_DUPLICADO');
  const saldo = centavos(l.valor) - pagoCent(l);
  if (saldo <= 0) throw erro('Este lançamento já está quitado. Nada foi registrado.', 'JA_QUITADO');
  if (c > saldo) throw erro(`O pagamento (${formatarMoeda(reais(c))}) é maior que o saldo pendente (${formatarMoeda(reais(saldo))}). Nada foi registrado.`, 'PAGAMENTO_ACIMA');
  materializar(l);
  const pagamento = { id: uid(), valor: reais(c), em: dataValida(em, hoje()), forma: forma || null, chave: chave || null, registradoEm: agora(), estornado: false };
  l.pagamentos.push(pagamento);
  sincronizar(l);
  return pagamento;
}

// Desfaz um pagamento registrado por engano. O registro continua no histórico, marcado como estornado.
export function estornarPagamento(dados, id, pagamentoId, motivo) {
  const l = acharLancamento(dados, id);
  if (l.cancelado) throw erro('Um lançamento cancelado não pode ser alterado.');
  if (l.origem === 'venda') throw erro('O recebimento de uma venda só é desfeito cancelando a venda.');
  const m = String(motivo || '').trim();
  if (!m) throw erro('Informe o motivo do estorno do pagamento.');
  materializar(l);
  const p = l.pagamentos.find((x) => x.id === pagamentoId);
  if (!p) throw erro('Pagamento não encontrado.');
  if (p.estornado) throw erro('Este pagamento já foi estornado.', 'JA_ESTORNADO');
  Object.assign(p, { estornado: true, estornadoEm: agora(), motivoEstorno: m });
  sincronizar(l);
  return p;
}

// ---------- Lançamentos ----------

function validar(f) {
  if (!TIPOS_LANCAMENTO[f.tipo]) throw erro('Escolha se é receita ou despesa.');
  const descricao = String(f.descricao || '').trim();
  if (!descricao) throw erro('Digite uma descrição.');
  const valor = reais(exigirCentavos(f.valor, 'O valor'));
  const em = dataValida(f.em, diaDe(agora()));
  return { tipo: f.tipo, categoria: f.categoria || (f.tipo === 'receita' ? 'Outras receitas' : 'Outros'), descricao, valor, em };
}

export function criarLancamento(dados, f) {
  const v = validar(f);
  let pagamentos;
  if (Array.isArray(f.pagamentos)) {
    pagamentos = f.pagamentos.map((p) => ({ id: uid(), valor: reais(exigirCentavos(p.valor, 'O valor do pagamento')), em: p.em || v.em, forma: p.forma || null, chave: null, registradoEm: agora(), estornado: false }));
    const pagos = pagamentos.reduce((a, p) => a + centavos(p.valor), 0);
    if (pagos > centavos(v.valor)) throw erro('Os pagamentos são maiores que o valor do lançamento.', 'PAGAMENTO_ACIMA');
  } else {
    pagamentos = f.pago ? [{ id: uid(), valor: v.valor, em: dataValida(f.dataPagamento, v.em), forma: f.formaPagamento || null, chave: null, registradoEm: agora(), estornado: false }] : [];
  }
  const lancamento = {
    id: uid(), ...v, vencimento: diaDe(f.vencimento) || null, pago: false, pagoEm: null,
    formaPagamento: f.formaPagamento || null, fornecedorId: f.fornecedorId || null,
    origem: f.origem || 'manual', vendaId: f.vendaId || null, movimentoId: f.movimentoId || null,
    pagamentos, cancelado: false, motivoCancelamento: '', criadoEm: agora(),
  };
  sincronizar(lancamento);
  dados.financeiro.push(lancamento);
  return lancamento;
}

function bloquearAutomatico(l, acao) {
  if (l.origem === 'venda') throw erro(`Este lançamento veio de uma venda. Para ${acao}, cancele a venda no histórico.`);
  if (l.origem === 'compra') throw erro(`Este lançamento veio de uma compra de insumo. Para ${acao}, estorne a compra em Estoque → Histórico (antes, estorne os pagamentos dela).`);
}

export function editarLancamento(dados, id, f) {
  const l = acharLancamento(dados, id);
  if (l.origem === 'venda') throw erro('Este lançamento veio de uma venda. Para alterá-lo, cancele a venda no histórico.');
  bloquearAutomatico(l, 'alterá-lo');
  if (l.cancelado) throw erro('Um lançamento cancelado não pode ser editado.');
  const v = validar(f);
  if (centavos(v.valor) < pagoCent(l)) throw erro(`O novo valor é menor que o já pago (${formatarMoeda(valorPago(l))}). Estorne pagamentos antes de reduzir o valor.`);
  const estavaQuitado = situacaoLancamento(l) === 'pago';
  materializar(l);
  Object.assign(l, v, { vencimento: diaDe(f.vencimento) || null, formaPagamento: f.formaPagamento || null, fornecedorId: f.fornecedorId || null });
  sincronizar(l);
  if (f.pago && situacaoLancamento(l) !== 'pago') {
    // Marcado como pago: quita o que falta (inclusive a diferença, se o valor aumentou).
    registrarPagamento(dados, l.id, { valor: saldoPendente(l), em: f.dataPagamento || hoje(), forma: l.formaPagamento });
  } else if (!f.pago && estavaQuitado) {
    // Desmarcado de propósito: estorna os pagamentos (ficam no histórico). Pagamentos parciais não são tocados.
    for (const p of pagamentosAtivos(l)) estornarPagamento(dados, l.id, p.id, 'Desmarcado como pago na edição');
  }
  return l;
}

// Atalho da tela: "pago" quita o saldo pendente com data de hoje (ou a informada); "pendente" estorna os pagamentos.
export function marcarPago(dados, id, pago, { em = null, forma = null } = {}) {
  const l = acharLancamento(dados, id);
  if (l.cancelado) throw erro('Um lançamento cancelado não pode ser alterado.');
  if (l.origem === 'venda') throw erro('O recebimento de uma venda só muda cancelando a venda.');
  if (pago) {
    const saldo = saldoPendente(l);
    if (saldo > 0) registrarPagamento(dados, id, { valor: saldo, em: em || hoje(), forma: forma || l.formaPagamento });
  } else {
    for (const p of pagamentosAtivos(l)) estornarPagamento(dados, id, p.id, 'Marcado como pendente');
  }
  return l;
}

export function cancelarLancamento(dados, id, motivo) {
  const l = acharLancamento(dados, id);
  if (l.origem === 'venda') throw erro('Este lançamento veio de uma venda. Cancele a venda no histórico.');
  bloquearAutomatico(l, 'cancelá-lo');
  if (l.cancelado) throw erro('Este lançamento já está cancelado.');
  if (!String(motivo || '').trim()) throw erro('Informe o motivo do cancelamento.');
  l.cancelado = true;
  l.motivoCancelamento = String(motivo).trim();
  l.canceladoEm = agora();
  return l;
}

export const lancamentosDoPeriodo = (lancamentos, de, ate) =>
  lancamentos.filter((l) => !l.cancelado && noIntervalo(l.em || l.criadoEm, de, ate));

// Para a lista de lançamentos: inclui cancelados, para o histórico não sumir.
export const lancamentosNoPeriodo = (lancamentos, de, ate) =>
  lancamentos.filter((l) => noIntervalo(l.em || l.criadoEm, de, ate));

// Resumo por competência (data do lançamento). Compras de insumos não são despesa; transferências não contam.
export function resumoFinanceiro(lancamentos, de, ate) {
  const lista = lancamentosDoPeriodo(lancamentos, de, ate);
  const porNatureza = Object.fromEntries(Object.keys(NATUREZAS).map((k) => [k, 0]));
  const porCategoria = {};
  const receitas = [], despesas = [], obrigacoes = [];
  for (const l of lista) {
    const nat = naturezaLancamento(l);
    porNatureza[nat] += centavos(l.valor) || 0;
    if (nat === 'transferencia') continue;
    if (l.tipo === 'despesa') obrigacoes.push(l);
    if (nat === 'compra_estoque') continue;
    (l.tipo === 'receita' ? receitas : despesas).push(l);
    const k = `${l.tipo}:${l.categoria}`;
    porCategoria[k] = (porCategoria[k] || 0) + (centavos(l.valor) || 0);
  }
  for (const k of Object.keys(porCategoria)) porCategoria[k] = reais(porCategoria[k]);
  for (const k of Object.keys(porNatureza)) porNatureza[k] = reais(porNatureza[k]);
  const totalReceitas = somaMoeda(receitas, (l) => l.valor);
  const totalDespesas = somaMoeda(despesas, (l) => l.valor);
  return {
    lista, totalReceitas, totalDespesas, saldo: reais(centavos(totalReceitas) - centavos(totalDespesas)),
    pendentesReceber: somaMoeda(receitas, saldoPendente),
    pendentesPagar: somaMoeda(obrigacoes, saldoPendente),
    porCategoria, porNatureza,
  };
}

// Fluxo de caixa (regime de caixa): só pagamentos efetivos, pela data do pagamento.
// Pendências não mexem no caixa. Transferências entre contas próprias não entram. Cancelados não entram.
export function fluxoCaixa(lancamentos, de, ate) {
  const grupos = { operacional: { entradas: 0, saidas: 0 }, financiamento: { entradas: 0, saidas: 0 } };
  const porNatureza = {};
  const movimentos = [];
  let entradas = 0, saidas = 0;
  for (const l of lancamentos) {
    if (!contaNoCaixa(l)) continue;
    const nat = naturezaLancamento(l);
    const grupo = NATUREZAS[nat].grupo;
    if (grupo === 'fora') continue;
    for (const p of pagamentosAtivos(l)) {
      if (!noIntervalo(p.em, de, ate)) continue;
      const c = centavos(p.valor) || 0;
      const lado = l.tipo === 'receita' ? 'entradas' : 'saidas';
      if (lado === 'entradas') entradas += c; else saidas += c;
      grupos[grupo][lado] += c;
      porNatureza[nat] = porNatureza[nat] || { entradas: 0, saidas: 0 };
      porNatureza[nat][lado] += c;
      movimentos.push({ dia: diaDe(p.em), descricao: l.descricao, natureza: nat, tipo: l.tipo, lado: lado === 'entradas' ? 'entrada' : 'saida', valor: reais(c), lancamentoId: l.id, forma: p.forma || null });
    }
    for (const r of reembolsosAtivos(l)) {
      if (!noIntervalo(r.em, de, ate)) continue;
      const c = centavos(r.valor) || 0;
      const lado = l.tipo === 'receita' ? 'saidas' : 'entradas';
      if (lado === 'entradas') entradas += c; else saidas += c;
      grupos[grupo][lado] += c;
      porNatureza[nat] = porNatureza[nat] || { entradas: 0, saidas: 0 };
      porNatureza[nat][lado] += c;
      movimentos.push({ dia: diaDe(r.em), descricao: `Reembolso — ${l.descricao}`, natureza: nat, tipo: l.tipo, lado: lado === 'entradas' ? 'entrada' : 'saida', reembolso: true, valor: reais(c), lancamentoId: l.id, forma: r.forma || null });
    }
  }
  const emReais = (g) => ({ entradas: reais(g.entradas), saidas: reais(g.saidas), saldo: reais(g.entradas - g.saidas) });
  return {
    entradas: reais(entradas), saidas: reais(saidas), saldo: reais(entradas - saidas),
    grupos: { operacional: emReais(grupos.operacional), financiamento: emReais(grupos.financiamento) },
    porNatureza: Object.fromEntries(Object.entries(porNatureza).map(([k, g]) => [k, emReais(g)])),
    movimentos: movimentos.sort((a, b) => a.dia.localeCompare(b.dia)),
  };
}

// Obrigações em aberto (a pagar ou a receber), independentemente do período.
export const emAberto = (lancamentos, tipo = 'despesa') =>
  lancamentos.filter((l) => !l.cancelado && l.tipo === tipo && naturezaLancamento(l) !== 'transferencia' && saldoPendente(l) > 0);

export function lancamentoDeVenda(dados, venda) {
  return dados.financeiro.find((l) => l.vendaId === venda.id) || null;
}
