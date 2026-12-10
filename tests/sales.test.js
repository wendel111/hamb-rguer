import test from 'node:test';
import assert from 'node:assert/strict';
import { dadosVazios } from '../js/storage.js';
import { criarInsumo } from '../js/calculations/inventory.js';
import { criarFicha, criarProduto } from '../js/calculations/recipes.js';
import { criarVenda, cancelarVenda, resumoVendas } from '../js/calculations/sales.js';

const perto = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg || ''} esperado ${b}, obtido ${a}`);

function cenario() {
  const d = dadosVazios();
  const blend = criarInsumo(d, { nome: 'Blend', categoria: 'Carnes', tipo: 'massa', unidadeCompra: 'kg', estoqueMinimo: 1000, qtdInicial: 5, custoUnitInicial: 20 });
  const pao = criarInsumo(d, { nome: 'Pão', categoria: 'Pães', tipo: 'contagem', unidadeCompra: 'un', estoqueMinimo: 10, qtdInicial: 50, custoUnitInicial: 1.4 });
  const ficha = criarFicha(d, {
    nome: 'X Burger', tipo: 'produto', rendimento: 1,
    itens: [{ insumoId: blend.id, quantidade: 160, unidade: 'g' }, { insumoId: pao.id, quantidade: 1, unidade: 'un' }],
  });
  const produto = criarProduto(d, { nome: 'X Burger', precoVenda: 25, fichaId: ficha.id });
  const refri = criarProduto(d, { nome: 'Refrigerante', categoria: 'Bebidas', precoVenda: 6, custoManual: 2.5 });
  return { d, blend, pao, ficha, produto, refri };
}

test('venda baixa insumos pela ficha, calcula CMV e cria receita financeira', () => {
  const { d, blend, pao, produto } = cenario();
  const v = criarVenda(d, { itens: [{ produtoId: produto.id, quantidade: 2 }], formaPagamento: 'Pix' });
  assert.equal(v.numero, 1);
  assert.equal(v.subtotal, 50);
  assert.equal(v.total, 50);
  perto(v.custoTotal, 9.2);
  perto(v.lucro, 40.8);
  assert.equal(blend.estoqueAtual, 4680);
  assert.equal(pao.estoqueAtual, 48);
  assert.equal(d.movimentos.filter((m) => m.tipo === 'consumo_venda').length, 2);
  const rec = d.financeiro.find((l) => l.vendaId === v.id);
  assert.ok(rec);
  assert.equal(rec.valor, 50);
  assert.equal(rec.tipo, 'receita');
});

test('produto sem ficha não mexe no estoque e usa o custo informado', () => {
  const { d, refri } = cenario();
  const v = criarVenda(d, { itens: [{ produtoId: refri.id, quantidade: 3 }] });
  assert.equal(v.total, 18);
  perto(v.custoTotal, 7.5);
  assert.equal(d.movimentos.filter((m) => m.tipo === 'consumo_venda').length, 0);
});

test('estoque insuficiente bloqueia a venda inteira e nada é gravado', () => {
  const { d, blend, produto } = cenario();
  const antes = blend.estoqueAtual;
  assert.throws(() => criarVenda(d, { itens: [{ produtoId: produto.id, quantidade: 100 }] }), (e) => e.code === 'ESTOQUE_INSUFICIENTE');
  assert.equal(d.vendas.length, 0);
  assert.equal(d.financeiro.length, 0);
  assert.equal(blend.estoqueAtual, antes);
});

test('estoque negativo só com autorização e justificativa', () => {
  const { d, produto } = cenario();
  assert.throws(() => criarVenda(d, { itens: [{ produtoId: produto.id, quantidade: 100 }], permitirNegativo: true }), (e) => e.code === 'JUSTIFICATIVA');
  const v = criarVenda(d, { itens: [{ produtoId: produto.id, quantidade: 100 }], permitirNegativo: true, justificativaNegativo: 'Contagem atrasada' });
  assert.equal(v.total, 2500);
  const mov = d.movimentos.find((m) => m.tipo === 'consumo_venda');
  assert.equal(mov.negativoAutorizado, true);
});

test('cancelar venda devolve estoque, estorna movimentos e cancela a receita', () => {
  const { d, blend, pao, produto } = cenario();
  const v = criarVenda(d, { itens: [{ produtoId: produto.id, quantidade: 2 }] });
  assert.equal(blend.estoqueAtual, 4680);
  cancelarVenda(d, v.id, 'Cliente desistiu');
  assert.equal(v.cancelada, true);
  assert.equal(blend.estoqueAtual, 5000);
  assert.equal(pao.estoqueAtual, 50);
  assert.ok(d.movimentos.some((m) => m.tipo === 'estorno' && m.vendaId === v.id));
  assert.equal(d.financeiro.find((l) => l.vendaId === v.id).cancelado, true);
  assert.throws(() => cancelarVenda(d, v.id, 'de novo'), /já está cancelada/);
});

test('desconto maior que o subtotal é recusado; desconto válido reduz o total', () => {
  const { d, produto } = cenario();
  assert.throws(() => criarVenda(d, { itens: [{ produtoId: produto.id, quantidade: 1 }], desconto: 30 }), /desconto/);
  const v = criarVenda(d, { itens: [{ produtoId: produto.id, quantidade: 2 }], desconto: 10 });
  assert.equal(v.total, 40);
  assert.equal(d.financeiro.find((l) => l.vendaId === v.id).valor, 40);
});

test('resumo de vendas ignora canceladas e calcula ticket e CMV', () => {
  const { d, produto } = cenario();
  criarVenda(d, { itens: [{ produtoId: produto.id, quantidade: 1 }] });
  const v2 = criarVenda(d, { itens: [{ produtoId: produto.id, quantidade: 3 }] });
  cancelarVenda(d, v2.id, 'teste');
  const r = resumoVendas(d.vendas, '', '');
  assert.equal(r.quantidade, 1);
  assert.equal(r.receita, 25);
  assert.equal(r.ticketMedio, 25);
  perto(r.cmvPct, (4.6 / 25) * 100);
  assert.equal(r.ranking[0].nome, 'X Burger');
});
