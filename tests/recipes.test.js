import test from 'node:test';
import assert from 'node:assert/strict';
import { dadosVazios } from '../js/storage.js';
import { criarInsumo } from '../js/calculations/inventory.js';
import {
  criarFicha, editarFicha, custoFicha, criarProduto, margemProduto, produzir, definirFichaAtiva,
} from '../js/calculations/recipes.js';

const perto = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg || ''} esperado ${b}, obtido ${a}`);

function cenario() {
  const d = dadosVazios();
  const blend = criarInsumo(d, { nome: 'Blend', categoria: 'Carnes', tipo: 'massa', unidadeCompra: 'kg', estoqueMinimo: 1000, qtdInicial: 5, custoUnitInicial: 20 });
  const pao = criarInsumo(d, { nome: 'Pão', categoria: 'Pães', tipo: 'contagem', unidadeCompra: 'un', estoqueMinimo: 10, qtdInicial: 50, custoUnitInicial: 1.4 });
  const ficha = criarFicha(d, {
    nome: 'X Burger', tipo: 'produto', categoria: 'Lanches', rendimento: 1,
    itens: [{ insumoId: blend.id, quantidade: 160, unidade: 'g' }, { insumoId: pao.id, quantidade: 1, unidade: 'un' }],
  });
  return { d, blend, pao, ficha };
}

test('custo da ficha soma insumos e divide pelo rendimento', () => {
  const { d, ficha } = cenario();
  const c = custoFicha(d, ficha);
  perto(c.total, 4.6);
  perto(c.custoPorcao, 4.6);
  assert.equal(c.itens.length, 2);
  editarFicha(d, ficha.id, {
    nome: 'X Burger', categoria: 'Lanches', rendimento: 2,
    itens: [{ insumoId: ficha.itens[0].insumoId, quantidade: 160, unidade: 'g' }, { insumoId: ficha.itens[1].insumoId, quantidade: 1, unidade: 'un' }],
  });
  perto(custoFicha(d, ficha).custoPorcao, 2.3);
});

test('produto com ficha calcula custo, lucro e margem', () => {
  const { d, ficha } = cenario();
  const p = criarProduto(d, { nome: 'X Burger', categoria: 'Lanches', precoVenda: 25, fichaId: ficha.id });
  const m = margemProduto(d, p);
  perto(m.custo, 4.6);
  perto(m.lucro, 20.4);
  perto(m.margemPct, 81.6);
  assert.equal(m.origem, 'Ficha técnica');
});

test('produto sem ficha usa o custo informado (revenda)', () => {
  const d = dadosVazios();
  const p = criarProduto(d, { nome: 'Refrigerante', categoria: 'Bebidas', precoVenda: 6, custoManual: 2.5 });
  const m = margemProduto(d, p);
  perto(m.custo, 2.5);
  perto(m.lucro, 3.5);
  assert.equal(m.origem, 'Custo informado');
});

test('ficha não aceita insumo repetido nem quantidade zero', () => {
  const { d, blend } = cenario();
  assert.throws(() => criarFicha(d, { nome: 'Errada', tipo: 'produto', rendimento: 1, itens: [
    { insumoId: blend.id, quantidade: 100, unidade: 'g' }, { insumoId: blend.id, quantidade: 50, unidade: 'g' },
  ] }), /mais de uma vez/);
  assert.throws(() => criarFicha(d, { nome: 'Errada', tipo: 'produto', rendimento: 1, itens: [{ insumoId: blend.id, quantidade: 0, unidade: 'g' }] }), /quantidade/);
});

test('preparo cria insumo de saída, consome a ficha e dá entrada no estoque', () => {
  const d = dadosVazios();
  const tomate = criarInsumo(d, { nome: 'Tomate', categoria: 'Hortifrúti', tipo: 'volume', unidadeCompra: 'L', estoqueMinimo: 0, qtdInicial: 4, custoUnitInicial: 10 });
  const ficha = criarFicha(d, {
    nome: 'Molho', tipo: 'preparo', tipoMedida: 'volume', unidadeRendimento: 'ml', rendimento: 500,
    itens: [{ insumoId: tomate.id, quantidade: 1000, unidade: 'ml' }],
  });
  assert.ok(ficha.insumoProduzidoId);
  const saida = d.insumos.find((i) => i.id === ficha.insumoProduzidoId);
  assert.equal(saida.nome, 'Molho');
  assert.equal(saida.tipo, 'volume');

  const p = produzir(d, { fichaId: ficha.id, lotes: 2 });
  assert.equal(p.lotes, 2);
  assert.equal(p.quantidade, 1000);
  perto(p.custoTotal, 20);
  assert.equal(tomate.estoqueAtual, 2000);
  assert.equal(saida.estoqueAtual, 1000);
  perto(saida.custoMedio, 0.02);
  assert.equal(d.producoes.length, 1);
  assert.equal(d.movimentos.filter((m) => m.tipo === 'consumo_producao').length, 1);
  assert.equal(d.movimentos.filter((m) => m.tipo === 'producao').length, 1);
});

test('produzir item de cardápio é recusado; ficha arquivada também', () => {
  const { d, ficha } = cenario();
  assert.throws(() => produzir(d, { fichaId: ficha.id, lotes: 1 }), /Preparo/);
  const tomate = criarInsumo(d, { nome: 'Tomate', categoria: 'Hortifrúti', tipo: 'volume', unidadeCompra: 'L', estoqueMinimo: 0, qtdInicial: 1, custoUnitInicial: 10 });
  const prep = criarFicha(d, { nome: 'Molho', tipo: 'preparo', tipoMedida: 'volume', unidadeRendimento: 'ml', rendimento: 500, itens: [{ insumoId: tomate.id, quantidade: 500, unidade: 'ml' }] });
  definirFichaAtiva(d, prep.id, false);
  assert.throws(() => produzir(d, { fichaId: prep.id, lotes: 1 }), /arquivada/);
});

test('produção sem estoque suficiente é bloqueada e nada é gravado', () => {
  const d = dadosVazios();
  const tomate = criarInsumo(d, { nome: 'Tomate', categoria: 'Hortifrúti', tipo: 'volume', unidadeCompra: 'L', estoqueMinimo: 0, qtdInicial: 1, custoUnitInicial: 10 });
  const ficha = criarFicha(d, { nome: 'Molho', tipo: 'preparo', tipoMedida: 'volume', unidadeRendimento: 'ml', rendimento: 500, itens: [{ insumoId: tomate.id, quantidade: 1000, unidade: 'ml' }] });
  assert.throws(() => produzir(d, { fichaId: ficha.id, lotes: 3 }), (e) => e.code === 'ESTOQUE_INSUFICIENTE');
  assert.equal(d.producoes.length, 0);
  assert.equal(tomate.estoqueAtual, 1000);
});
