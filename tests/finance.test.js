import test from 'node:test';
import assert from 'node:assert/strict';
import { dadosVazios } from '../js/storage.js';
import { criarLancamento, editarLancamento, marcarPago, cancelarLancamento, resumoFinanceiro } from '../js/calculations/finance.js';

test('lançamentos: receita, despesa, pendências e saldo', () => {
  const d = dadosVazios();
  criarLancamento(d, { tipo: 'receita', categoria: 'Vendas', descricao: 'Venda do dia', valor: 100, em: '2026-12-01', pago: true });
  criarLancamento(d, { tipo: 'despesa', categoria: 'Gás', descricao: 'Botijão', valor: 40, em: '2026-12-02', pago: false });
  criarLancamento(d, { tipo: 'despesa', categoria: 'Energia', descricao: 'Conta', valor: 60, em: '2026-12-03', pago: true });
  const r = resumoFinanceiro(d.financeiro, '2026-12-01', '2026-12-31');
  assert.equal(r.totalReceitas, 100);
  assert.equal(r.totalDespesas, 100);
  assert.equal(r.saldo, 0);
  assert.equal(r.pendentesPagar, 40);
  assert.equal(r.pendentesReceber, 0);
});

test('período filtra os lançamentos', () => {
  const d = dadosVazios();
  criarLancamento(d, { tipo: 'despesa', categoria: 'Gás', descricao: 'Novembro', valor: 10, em: '2026-11-30' });
  criarLancamento(d, { tipo: 'despesa', categoria: 'Gás', descricao: 'Dezembro', valor: 20, em: '2026-12-01' });
  assert.equal(resumoFinanceiro(d.financeiro, '2026-12-01', '2026-12-31').totalDespesas, 20);
  assert.equal(resumoFinanceiro(d.financeiro, '', '').totalDespesas, 30);
});

test('marcar pago e cancelar (com motivo) mantêm o histórico', () => {
  const d = dadosVazios();
  const l = criarLancamento(d, { tipo: 'despesa', categoria: 'Gás', descricao: 'Botijão', valor: 40, em: '2026-12-02', pago: false });
  assert.equal(resumoFinanceiro(d.financeiro, '', '').pendentesPagar, 40);
  marcarPago(d, l.id, true);
  assert.equal(resumoFinanceiro(d.financeiro, '', '').pendentesPagar, 0);
  assert.throws(() => cancelarLancamento(d, l.id, ' '), /motivo/);
  cancelarLancamento(d, l.id, 'Lançado em duplicidade');
  assert.equal(l.cancelado, true);
  assert.equal(resumoFinanceiro(d.financeiro, '', '').totalDespesas, 0);
  assert.equal(d.financeiro.length, 1);
});

test('editar não aceita valor zero e não altera lançamento de venda', () => {
  const d = dadosVazios();
  const l = criarLancamento(d, { tipo: 'despesa', categoria: 'Outros', descricao: 'Teste', valor: 10, em: '2026-12-01' });
  assert.throws(() => editarLancamento(d, l.id, { tipo: 'despesa', categoria: 'Outros', descricao: 'Teste', valor: 0, em: '2026-12-01' }), /maior que zero/);
  const v = criarLancamento(d, { tipo: 'receita', categoria: 'Vendas', descricao: 'Venda', valor: 30, em: '2026-12-01', origem: 'venda', vendaId: 'v1' });
  assert.throws(() => editarLancamento(d, v.id, { tipo: 'receita', categoria: 'Vendas', descricao: 'Outra', valor: 30, em: '2026-12-01' }), /veio de uma venda/);
  assert.throws(() => cancelarLancamento(d, v.id, 'teste'), /veio de uma venda/);
});
