// Lançamentos financeiros. Receitas de vendas entram automaticamente; o resto é manual.
import { uid, agora, noIntervalo, diaDe } from '../utils.js';

const erro = (msg, codigo) => { const e = new Error(msg); if (codigo) e.code = codigo; return e; };

export const TIPOS_LANCAMENTO = { receita: 'Receita', despesa: 'Despesa' };
export const CATEGORIAS_RECEITA = ['Vendas', 'Outras receitas', 'Aporte', 'Empréstimo', 'Outros'];
export const CATEGORIAS_DESPESA = ['Aluguel', 'Salários', 'Energia', 'Água', 'Internet', 'Gás', 'Marketing', 'Manutenção', 'Impostos', 'Taxas', 'Outros'];
export const FORMAS_PAGAMENTO = ['Dinheiro', 'Pix', 'Cartão de débito', 'Cartão de crédito', 'Vale refeição', 'Outro'];

function validar(f) {
  if (!TIPOS_LANCAMENTO[f.tipo]) throw erro('Escolha se é receita ou despesa.');
  const descricao = String(f.descricao || '').trim();
  if (!descricao) throw erro('Digite uma descrição.');
  if (!Number.isFinite(f.valor) || f.valor <= 0) throw erro('O valor deve ser maior que zero.');
  const em = diaDe(f.em) || diaDe(agora());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(em)) throw erro('Data inválida.');
  return { tipo: f.tipo, categoria: f.categoria || (f.tipo === 'receita' ? 'Outras receitas' : 'Outros'), descricao, valor: f.valor, em };
}

export function criarLancamento(dados, f) {
  const v = validar(f);
  const lancamento = {
    id: uid(), ...v, vencimento: diaDe(f.vencimento) || null, pago: !!f.pago,
    pagoEm: f.pago ? agora() : null, formaPagamento: f.formaPagamento || null,
    fornecedorId: f.fornecedorId || null, origem: f.origem || 'manual', vendaId: f.vendaId || null,
    cancelado: false, motivoCancelamento: '', criadoEm: agora(),
  };
  dados.financeiro.push(lancamento);
  return lancamento;
}

export function editarLancamento(dados, id, f) {
  const l = dados.financeiro.find((x) => x.id === id);
  if (!l) throw erro('Lançamento não encontrado.');
  if (l.origem === 'venda') throw erro('Este lançamento veio de uma venda. Para alterá-lo, cancele a venda no histórico.');
  if (l.cancelado) throw erro('Um lançamento cancelado não pode ser editado.');
  const v = validar(f);
  Object.assign(l, v, {
    vencimento: diaDe(f.vencimento) || null, pago: !!f.pago,
    pagoEm: f.pago ? (l.pago ? l.pagoEm : agora()) : null,
    formaPagamento: f.formaPagamento || null, fornecedorId: f.fornecedorId || null,
  });
  return l;
}

export function marcarPago(dados, id, pago) {
  const l = dados.financeiro.find((x) => x.id === id);
  if (!l) throw erro('Lançamento não encontrado.');
  if (l.cancelado) throw erro('Um lançamento cancelado não pode ser alterado.');
  l.pago = !!pago;
  l.pagoEm = pago ? agora() : null;
  return l;
}

export function cancelarLancamento(dados, id, motivo) {
  const l = dados.financeiro.find((x) => x.id === id);
  if (!l) throw erro('Lançamento não encontrado.');
  if (l.origem === 'venda') throw erro('Este lançamento veio de uma venda. Cancele a venda no histórico.');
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

export function resumoFinanceiro(lancamentos, de, ate) {
  const lista = lancamentosDoPeriodo(lancamentos, de, ate);
  const receitas = lista.filter((l) => l.tipo === 'receita');
  const despesas = lista.filter((l) => l.tipo === 'despesa');
  const totalReceitas = receitas.reduce((a, l) => a + l.valor, 0);
  const totalDespesas = despesas.reduce((a, l) => a + l.valor, 0);
  const porCategoria = {};
  for (const l of lista) {
    const k = `${l.tipo}:${l.categoria}`;
    porCategoria[k] = (porCategoria[k] || 0) + l.valor;
  }
  return {
    lista, totalReceitas, totalDespesas, saldo: totalReceitas - totalDespesas,
    pendentesReceber: receitas.filter((l) => !l.pago).reduce((a, l) => a + l.valor, 0),
    pendentesPagar: despesas.filter((l) => !l.pago).reduce((a, l) => a + l.valor, 0),
    porCategoria,
  };
}

export function lancamentoDeVenda(dados, venda) {
  return dados.financeiro.find((l) => l.vendaId === venda.id) || null;
}
