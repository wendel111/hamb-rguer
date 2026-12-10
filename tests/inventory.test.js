import test from 'node:test';
import assert from 'node:assert/strict';
import { paraBase, custoPorBase, unidadesCompativeis } from '../js/calculations/units.js';
import { custoMedioPonderado, registrarMovimento, estornar, criarInsumo, editarInsumo, definirAtivo, diferencasInventario, aplicarInventario, valorEstoque, abaixoDoMinimo } from '../js/calculations/inventory.js';
import { criarStore, criarMemoria, dadosVazios } from '../js/storage.js';
import { parseNum, fmtQtd } from '../js/utils.js';

const perto = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg || ''} esperado ${b}, obtido ${a}`);
const base = () => dadosVazios();
const blend = (d, extra = {}) => criarInsumo(d, { nome: 'Blend', categoria: 'Carnes', tipo: 'massa', unidadeCompra: 'kg', estoqueMinimo: 2000, qtdInicial: 5, custoUnitInicial: 20, ...extra });
const soma = (d, id) => d.movimentos.filter((m) => m.insumoId === id).reduce((a, m) => a + m.delta, 0);

test('conversão kg → g e L → ml', () => {
  const m = { tipo: 'massa' }, v = { tipo: 'volume' };
  assert.equal(paraBase(2.5, 'kg', m), 2500);
  assert.equal(paraBase(750, 'g', m), 750);
  assert.equal(paraBase(1.5, 'L', v), 1500);
  assert.equal(paraBase(200, 'ml', v), 200);
  perto(custoPorBase(38, 'kg', m), 0.038);
});

test('embalagem converte pelo conteúdo informado e exige o conteúdo', () => {
  assert.equal(paraBase(3, 'emb', { tipo: 'contagem', conteudoEmbalagem: 12 }), 36);
  assert.throws(() => paraBase(1, 'emb', { tipo: 'massa', conteudoEmbalagem: null }), /embalagem/);
  assert.deepEqual(unidadesCompativeis('volume'), ['L', 'ml', 'emb']);
});

test('unidades incompatíveis não se misturam (kg em insumo de volume)', () => {
  assert.throws(() => paraBase(1, 'kg', { tipo: 'volume' }), /Não é possível/);
});

test('custo médio ponderado: 5 kg a R$ 20/kg + 5 kg por R$ 120 = R$ 22/kg', () => {
  const d = base(); const i = blend(d);
  assert.equal(i.estoqueAtual, 5000);
  perto(i.custoMedio * 1000, 20);
  const m = registrarMovimento(d, { insumoId: i.id, tipo: 'compra', quantidade: paraBase(5, 'kg', i), custoTotal: 120 });
  perto(m.custoMedioApos * 1000, 22);
  assert.equal(i.estoqueAtual, 10000);
});

test('o valor total da nota não vira custo unitário', () => {
  const d = base(); const i = blend(d, { qtdInicial: 0 });
  const m = registrarMovimento(d, { insumoId: i.id, tipo: 'compra', quantidade: 5000, custoTotal: 120 });
  perto(m.custoMedioApos, 0.024);
});

test('custo médio: sem estoque anterior, estoque sem custo conhecido e divisão por zero', () => {
  perto(custoMedioPonderado({ estoqueAnterior: 0, custoAnterior: 99, qtdCompra: 4, custoTotal: 10 }), 2.5);
  perto(custoMedioPonderado({ estoqueAnterior: 1000, custoAnterior: 0, qtdCompra: 1000, custoTotal: 30, custoConhecido: false }), 0.03);
  assert.throws(() => custoMedioPonderado({ estoqueAnterior: 1, custoAnterior: 1, qtdCompra: 0, custoTotal: 5 }), /maior que zero/);
});

test('compras com quantidade ou valor inválidos são recusadas e nada muda', () => {
  const d = base(); const i = blend(d); const n = d.movimentos.length;
  for (const p of [{ quantidade: -5, custoTotal: 10 }, { quantidade: 0, custoTotal: 10 }, { quantidade: 5, custoTotal: -1 }, { quantidade: 5, custoTotal: 0 }, { quantidade: NaN, custoTotal: 10 }])
    assert.throws(() => registrarMovimento(d, { insumoId: i.id, tipo: 'compra', ...p }));
  assert.equal(d.movimentos.length, n);
  assert.equal(i.estoqueAtual, 5000);
});

test('estoque inicial sem custo: custo fica desconhecido e a 1ª compra define o custo', () => {
  const d = base(); const i = blend(d, { custoUnitInicial: NaN });
  assert.equal(i.custoConhecido, false);
  assert.equal(i.custoMedio, 0);
  registrarMovimento(d, { insumoId: i.id, tipo: 'compra', quantidade: 5000, custoTotal: 100 });
  perto(i.custoMedio * 1000, 20);
  assert.equal(i.custoConhecido, true);
});

test('perda baixa o estoque e vale o custo médio', () => {
  const d = base(); const i = blend(d);
  const m = registrarMovimento(d, { insumoId: i.id, tipo: 'perda', quantidade: 500, descricao: 'Vencimento' });
  assert.equal(i.estoqueAtual, 4500);
  perto(m.custoTotal, 10);
  assert.equal(m.delta, -500);
});

test('estoque insuficiente: bloqueia; negativo só com autorização e justificativa registrada', () => {
  const d = base(); const i = blend(d);
  assert.throws(() => registrarMovimento(d, { insumoId: i.id, tipo: 'perda', quantidade: 6000 }), (e) => e.code === 'ESTOQUE_INSUFICIENTE');
  assert.equal(i.estoqueAtual, 5000);
  assert.throws(() => registrarMovimento(d, { insumoId: i.id, tipo: 'perda', quantidade: 6000, permitirNegativo: true }), (e) => e.code === 'JUSTIFICATIVA');
  const m = registrarMovimento(d, { insumoId: i.id, tipo: 'perda', quantidade: 6000, permitirNegativo: true, justificativaNegativo: 'Contagem atrasada' });
  assert.equal(i.estoqueAtual, -1000);
  assert.equal(m.negativoAutorizado, true);
  assert.equal(m.justificativaNegativo, 'Contagem atrasada');
});

test('estorno de compra cria movimentação inversa, restaura estoque e custo médio e mantém o original', () => {
  const d = base(); const i = blend(d);
  const c = registrarMovimento(d, { insumoId: i.id, tipo: 'compra', quantidade: 5000, custoTotal: 120 });
  registrarMovimento(d, { insumoId: i.id, tipo: 'perda', quantidade: 1000 });
  const e = estornar(d, c.id, 'Nota lançada errada');
  assert.equal(e.tipo, 'estorno');
  assert.equal(e.estornoDe, c.id);
  assert.equal(e.origemId, c.id);
  assert.equal(d.movimentos.find((x) => x.id === c.id).estornadoPor, e.id);
  assert.equal(i.estoqueAtual, 4000);
  // A perda de 1 kg foi valorizada a R$ 22/kg; ao tirar a compra, restam 4 kg que valem R$ 78 (R$ 19,50/kg).
  perto(i.custoMedio * 1000, 19.5);
  assert.ok(d.movimentos.some((x) => x.id === c.id));
});

test('estorno de compra sem outras saídas devolve exatamente o custo médio anterior', () => {
  const d = base(); const i = blend(d);
  const c = registrarMovimento(d, { insumoId: i.id, tipo: 'compra', quantidade: 5000, custoTotal: 120 });
  estornar(d, c.id, 'Nota errada');
  assert.equal(i.estoqueAtual, 5000);
  perto(i.custoMedio * 1000, 20);
});

test('duplicação: estornar duas vezes ou estornar um estorno é recusado', () => {
  const d = base(); const i = blend(d);
  const c = registrarMovimento(d, { insumoId: i.id, tipo: 'compra', quantidade: 1000, custoTotal: 30 });
  const e = estornar(d, c.id, 'erro');
  const n = d.movimentos.length;
  assert.throws(() => estornar(d, c.id, 'de novo'), /já foi estornada/);
  assert.throws(() => estornar(d, e.id, 'desfazer'), /não pode ser estornado/);
  assert.throws(() => estornar(d, c.id, ''), /já foi estornada|motivo/);
  assert.equal(d.movimentos.length, n);
});

test('estorno que deixaria o estoque negativo é bloqueado', () => {
  const d = base(); const i = blend(d, { qtdInicial: 0 });
  const c = registrarMovimento(d, { insumoId: i.id, tipo: 'compra', quantidade: 1000, custoTotal: 30 });
  registrarMovimento(d, { insumoId: i.id, tipo: 'perda', quantidade: 900 });
  assert.throws(() => estornar(d, c.id, 'erro'), (e) => e.code === 'ESTOQUE_INSUFICIENTE');
});

test('rastreabilidade: a soma das movimentações é sempre igual ao estoque atual', () => {
  const d = base(); const i = blend(d);
  registrarMovimento(d, { insumoId: i.id, tipo: 'compra', quantidade: 2500, custoTotal: 60 });
  registrarMovimento(d, { insumoId: i.id, tipo: 'perda', quantidade: 700 });
  const c = registrarMovimento(d, { insumoId: i.id, tipo: 'compra', quantidade: 100, custoTotal: 3 });
  estornar(d, c.id, 'teste');
  perto(soma(d, i.id), i.estoqueAtual);
});

test('inventário: compara contagem com o sistema, exige justificativa e gera ajustes', () => {
  const d = base(); const i = blend(d); const j = criarInsumo(d, { nome: 'Pão', tipo: 'contagem', unidadeCompra: 'un', estoqueMinimo: 10, qtdInicial: 50, custoUnitInicial: 1.4 });
  const difs = diferencasInventario(d.insumos, { [i.id]: 4800, [j.id]: 50 });
  assert.equal(difs.length, 1);
  assert.equal(difs[0].diff, -200);
  assert.throws(() => aplicarInventario(d, { [i.id]: 4800 }, ' '), /justificativa/);
  const r = aplicarInventario(d, { [i.id]: 4800, [j.id]: 55 }, 'Contagem de sexta');
  assert.equal(r.length, 2);
  assert.equal(i.estoqueAtual, 4800);
  assert.equal(j.estoqueAtual, 55);
  assert.deepEqual(r.map((m) => m.tipo).sort(), ['ajuste_negativo', 'ajuste_positivo']);
  assert.throws(() => aplicarInventario(d, { [i.id]: -1 }, 'x'), /negativa/);
});

test('arquivar mantém o histórico, bloqueia novas movimentações e some dos totais', () => {
  const d = base(); const i = blend(d);
  const antes = d.movimentos.length;
  definirAtivo(d, i.id, false);
  assert.equal(d.movimentos.length, antes);
  assert.throws(() => registrarMovimento(d, { insumoId: i.id, tipo: 'perda', quantidade: 1 }), /arquivado/);
  assert.equal(valorEstoque(d.insumos), 0);
  definirAtivo(d, i.id, true);
  perto(valorEstoque(d.insumos), 100);
});

test('cadastro: nome repetido é recusado; editar não altera estoque nem custo', () => {
  const d = base(); const i = blend(d);
  assert.throws(() => blend(d), /Já existe/);
  editarInsumo(d, i.id, { nome: 'Blend 160 g', categoria: 'Carnes', unidadeCompra: 'g', estoqueMinimo: 3000 });
  assert.equal(i.estoqueAtual, 5000);
  perto(i.custoMedio * 1000, 20);
  assert.equal(i.estoqueMinimo, 3000);
});

test('estoque mínimo e valor do estoque (sem misturar com faturamento)', () => {
  const d = base(); blend(d, { estoqueMinimo: 5000 });
  assert.equal(abaixoDoMinimo(d.insumos).length, 1);
  perto(valorEstoque(d.insumos), 100);
});

test('persistência: insumos e movimentações sobrevivem a recarregar (via store)', () => {
  const b = criarMemoria(); const s = criarStore(b); s.carregar();
  const r = s.atualizar((d) => { const i = blend(d); registrarMovimento(d, { insumoId: i.id, tipo: 'compra', quantidade: 5000, custoTotal: 120 }); }, 'teste');
  assert.equal(r.ok, true);
  const s2 = criarStore(b); s2.carregar();
  const d = s2.obter();
  assert.equal(d.insumos.length, 1);
  assert.equal(d.movimentos.length, 2);
  perto(d.insumos[0].custoMedio * 1000, 22);
  assert.equal(s.atualizar((x) => registrarMovimento(x, { insumoId: d.insumos[0].id, tipo: 'perda', quantidade: 99999 })).codigo, 'ESTOQUE_INSUFICIENTE');
});

test('números no padrão brasileiro e formatação de quantidade', () => {
  assert.equal(parseNum('1.234,56'), 1234.56);
  assert.equal(parseNum('12,5'), 12.5);
  assert.equal(parseNum('3'), 3);
  assert.ok(Number.isNaN(parseNum('')));
  assert.ok(Number.isNaN(parseNum('abc')));
  assert.match(fmtQtd(1500, 'massa'), /1,5 kg/);
  assert.match(fmtQtd(250, 'volume'), /250 ml/);
});
