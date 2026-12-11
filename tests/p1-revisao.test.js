// Revisão complementar da P1: perdas como despesa operacional, cancelamento × reembolso e casos extremos do custo médio.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dadosVazios, criarStore, criarMemoria, CHAVE, VERSAO_ESQUEMA } from '../js/storage.js';
import {
  criarInsumo, registrarMovimento, registrarPerda, estornar, conciliacaoValorEstoque, custoMedioPonderado, MOTIVOS_PERDA, perdaClassificada,
} from '../js/calculations/inventory.js';
import { criarFicha, criarProduto, produzir } from '../js/calculations/recipes.js';
import { criarVenda, cancelarVenda, registrarReembolso, estornarReembolso, lancamentoDaVenda } from '../js/calculations/sales.js';
import { fluxoCaixa, valorReembolsado, reembolsosAtivos, pagamentosDe } from '../js/calculations/finance.js';
import { calcularDRE } from '../js/calculations/dre.js';
import { hoje } from '../js/utils.js';

const TUDO = ['', ''];
const perto = (a, b, msg = '') => assert.ok(Math.abs(a - b) < 1e-9, `${msg} esperado ${b}, obtido ${a}`);
const abrir = (b) => { const s = criarStore(b); s.carregar(); return s; };
const FUTURO = '2099-01-15';

function cenario() {
  const d = dadosVazios();
  const blend = criarInsumo(d, { nome: 'Blend', categoria: 'Carnes', tipo: 'massa', unidadeCompra: 'kg', estoqueMinimo: 0, qtdInicial: 5, custoUnitInicial: 20 });
  const pao = criarInsumo(d, { nome: 'Pão', categoria: 'Pães', tipo: 'contagem', unidadeCompra: 'un', estoqueMinimo: 0, qtdInicial: 50, custoUnitInicial: 1.4 });
  const ficha = criarFicha(d, { nome: 'X Burger', tipo: 'produto', rendimento: 1, itens: [{ insumoId: blend.id, quantidade: 160, unidade: 'g' }, { insumoId: pao.id, quantidade: 1, unidade: 'un' }] });
  const burger = criarProduto(d, { nome: 'X Burger', precoVenda: 25, fichaId: ficha.id });
  const refri = criarProduto(d, { nome: 'Refrigerante', categoria: 'Bebidas', precoVenda: 6, custoManual: 2.5 });
  return { d, blend, pao, burger, refri };
}

// Nenhum número do estoque pode virar NaN ou Infinity.
function semNaN(d) {
  for (const i of d.insumos) {
    assert.ok(Number.isFinite(i.estoqueAtual), `${i.nome}: estoque ${i.estoqueAtual}`);
    assert.ok(Number.isFinite(i.custoMedio), `${i.nome}: custo médio ${i.custoMedio}`);
  }
  for (const m of d.movimentos) {
    for (const k of ['quantidade', 'delta', 'custoTotal', 'custoMedioApos', 'estoqueApos']) assert.ok(Number.isFinite(m[k]), `movimento ${m.tipo}: ${k} = ${m[k]}`);
  }
}
function conciliado(d, insumo) {
  const c = conciliacaoValorEstoque(d).find((x) => x.insumoId === insumo.id);
  assert.ok(Math.abs(c.diferenca) < 1e-6, `${insumo.nome}: saldo × médio ${c.valorSaldo} ≠ movimentos ${c.valorMovimentos}`);
  assert.ok(Math.abs(c.quantidade - insumo.estoqueAtual) < 1e-6);
}
const insumoUn = (d, nome = 'A', extra = {}) => criarInsumo(d, { nome, tipo: 'contagem', unidadeCompra: 'un', estoqueMinimo: 0, ...extra });
const mov = (d, i, tipo, quantidade, custoTotal, extra = {}) => registrarMovimento(d, { insumoId: i.id, tipo, quantidade, custoTotal, ...extra });

// ============================== Perdas ==============================

test('Perdas: cada motivo entra na DRE como despesa operacional própria, pelo custo médio, fora do CMV', () => {
  const { d, blend, pao, burger } = cenario();
  criarVenda(d, { itens: [{ produtoId: burger.id, quantidade: 1 }] });
  const antes = calcularDRE(d, ...TUDO);
  registrarPerda(d, { insumoId: blend.id, quantidade: 500, motivo: 'vencimento' });            // 500 g × 0,02 = 10,00
  registrarPerda(d, { insumoId: blend.id, quantidade: 250, motivo: 'deterioracao' });          // 5,00
  registrarPerda(d, { insumoId: pao.id, quantidade: 3, motivo: 'erro_operacional', observacao: 'caiu no chão' }); // 4,20
  registrarPerda(d, { insumoId: pao.id, quantidade: 1, motivo: 'outro' });                     // 1,40
  const dre = calcularDRE(d, ...TUDO);
  assert.equal(dre.perdas, 20.6);
  assert.deepEqual(Object.fromEntries(dre.perdasPorMotivo.map((p) => [p.motivo, p.valor])), { vencimento: 10, deterioracao: 5, erro_operacional: 4.2, outro: 1.4 });
  assert.equal(dre.despesasPorGrupo.find((g) => g.grupo === 'perdas').valor, 20.6);
  assert.equal(dre.despesasOperacionais, antes.despesasOperacionais + 20.6);
  assert.equal(dre.cmv, antes.cmv, 'perda não é CMV');
  assert.equal(dre.lucroBruto, antes.lucroBruto);
  assert.equal(dre.resultadoOperacional, Math.round((antes.resultadoOperacional - 20.6) * 100) / 100);
  assert.equal(dre.informativo.perdasAnteriores, 0);
  for (const m of d.movimentos.filter((x) => x.tipo === 'perda')) {
    assert.ok(perdaClassificada(m));
    assert.ok(MOTIVOS_PERDA[m.motivoPerda]);
  }
  assert.match(d.movimentos.at(-2).descricao, /Erro operacional.*caiu no chão/);
});

test('Perdas: sem dupla contagem — não geram lançamento financeiro, não mexem no caixa e só aparecem uma vez na DRE', () => {
  const { d, blend } = cenario();
  const lancAntes = d.financeiro.length;
  registrarPerda(d, { insumoId: blend.id, quantidade: 1000, motivo: 'vencimento' }); // 20,00
  assert.equal(d.financeiro.length, lancAntes);
  assert.equal(fluxoCaixa(d.financeiro, ...TUDO).saidas, 0);
  const dre = calcularDRE(d, ...TUDO);
  assert.equal(dre.despesasOperacionais, 20);
  assert.equal(dre.resultado, -20);
  assert.equal(dre.foraDoResultado.comprasEstoque, 0);
  assert.equal(dre.informativo.perdasEstoque, 0, 'perda classificada não aparece de novo no informativo');
});

test('Perdas: estorno tira a perda da DRE e devolve o estoque pelo custo histórico', () => {
  const { d, blend } = cenario();
  const p = registrarPerda(d, { insumoId: blend.id, quantidade: 1000, motivo: 'deterioracao' });
  mov(d, blend, 'compra', 5000, 150); // custo sobe depois da perda: (4000×0,02 + 150) / 9000
  estornar(d, p.id, 'Lançada errada');
  assert.equal(calcularDRE(d, ...TUDO).perdas, 0);
  assert.equal(blend.estoqueAtual, 10000);
  perto(blend.custoMedio, (80 + 150 + 20) / 10000, 'volta pelo custo da perda (20,00), não pelo médio atual');
  conciliado(d, blend);
});

test('Perdas antigas não são convertidas em despesa e os registros ficam intactos', () => {
  const { d, blend } = cenario();
  // Perda no formato anterior (sem motivo nem classificação).
  const antiga = mov(d, blend, 'perda', 500);
  const copia = structuredClone(d);
  const dre = calcularDRE(d, ...TUDO);
  assert.deepEqual(d, copia, 'calcular a DRE não altera nada');
  assert.equal(perdaClassificada(antiga), false);
  assert.equal(dre.perdas, 0);
  assert.equal(dre.resultado, 0);
  assert.equal(dre.informativo.perdasAnteriores, 10);
  assert.ok(dre.avisos.some((a) => a.codigo === 'PERDAS_ANTERIORES'));
});

test('Perdas: motivo inválido é recusado e nada é gravado; insumo sem custo gera aviso', () => {
  const { d, blend } = cenario();
  const movs = d.movimentos.length, estoque = blend.estoqueAtual;
  assert.throws(() => registrarPerda(d, { insumoId: blend.id, quantidade: 100, motivo: 'qualquer' }), { code: 'MOTIVO_PERDA' });
  assert.throws(() => registrarPerda(d, { insumoId: blend.id, quantidade: 100 }), { code: 'MOTIVO_PERDA' });
  assert.equal(d.movimentos.length, movs);
  assert.equal(blend.estoqueAtual, estoque);
  const semCusto = insumoUn(d, 'Alface', { qtdInicial: 10 });
  const p = registrarPerda(d, { insumoId: semCusto.id, quantidade: 2, motivo: 'vencimento' });
  assert.equal(p.custoTotal, 0);
  assert.equal(p.custoIncompleto, true);
  assert.ok(calcularDRE(d, ...TUDO).avisos.some((a) => a.codigo === 'PERDAS_SEM_CUSTO'));
});

test('Perdas: entram na DRE pela data do movimento', () => {
  const { d, blend } = cenario();
  registrarPerda(d, { insumoId: blend.id, quantidade: 500, motivo: 'vencimento' });
  assert.equal(calcularDRE(d, hoje(), hoje()).perdas, 10);
  assert.equal(calcularDRE(d, '2000-01-01', '2000-01-31').perdas, 0);
});

// ============================== Cancelamento e reembolso ==============================

function vendaPaga(extra = {}) {
  const c = cenario();
  const v = criarVenda(c.d, { itens: [{ produtoId: c.burger.id, quantidade: 2 }], ...extra }); // R$ 50,00
  return { ...c, v, lanc: lancamentoDaVenda(c.d, v) };
}

test('Cancelamento por engano (anulação, comportamento anterior): o recebimento sai do caixa', () => {
  const { d, v } = vendaPaga();
  cancelarVenda(d, v.id, 'Registrada duas vezes');
  assert.equal(v.tipoCancelamento, 'anulacao');
  const cx = fluxoCaixa(d.financeiro, ...TUDO);
  assert.equal(cx.entradas, 0);
  assert.equal(cx.saidas, 0);
  assert.equal(calcularDRE(d, ...TUDO).receitaLiquida, 0);
});

test('Cancelamento com reembolso: a entrada fica na data original e a devolução sai na data do reembolso', () => {
  const { d, v, lanc, blend } = vendaPaga();
  cancelarVenda(d, v.id, 'Cliente desistiu', { modo: 'reembolso', em: FUTURO, forma: 'Pix' });
  assert.equal(v.cancelada, true);
  assert.equal(v.tipoCancelamento, 'reembolso');
  assert.equal(lanc.cancelado, true);
  assert.equal(pagamentosDe(lanc).length, 1, 'a entrada original não foi alterada');
  assert.equal(reembolsosAtivos(lanc).length, 1);
  assert.equal(valorReembolsado(lanc), 50);
  const dia = fluxoCaixa(d.financeiro, hoje(), hoje());
  assert.equal(dia.entradas, 50);
  assert.equal(dia.saidas, 0);
  const depois = fluxoCaixa(d.financeiro, '2099-01-01', '2099-01-31');
  assert.equal(depois.entradas, 0);
  assert.equal(depois.saidas, 50);
  assert.equal(depois.movimentos[0].lado, 'saida');
  assert.equal(depois.movimentos[0].forma, 'Pix');
  const tudo = fluxoCaixa(d.financeiro, ...TUDO);
  assert.equal(tudo.saldo, 0);
  // DRE: a venda cancelada sai inteira; o reembolso não vira uma segunda dedução.
  const dre = calcularDRE(d, ...TUDO);
  assert.equal(dre.receitaLiquida, 0);
  assert.equal(dre.devolucoes, 0);
  assert.equal(dre.cmv, 0);
  assert.equal(blend.estoqueAtual, 5000, 'estoque devolvido');
});

test('Reembolso: data anterior à venda, valor acima do recebido, zero, negativo e forma inválida são recusados sem gravar nada', () => {
  const { d, v, lanc } = vendaPaga();
  const copia = structuredClone(d);
  assert.throws(() => cancelarVenda(d, v.id, 'x', { modo: 'reembolso', em: '2000-01-01' }), { code: 'DATA_ANTERIOR' });
  assert.throws(() => cancelarVenda(d, v.id, 'x', { modo: 'outro' }), { code: 'MODO_CANCELAMENTO' });
  assert.throws(() => cancelarVenda(d, v.id, 'x', { modo: 'reembolso', forma: 'Cheque' }), { code: 'FORMA_INVALIDA' });
  assert.throws(() => registrarReembolso(d, v.id, { valor: 50.01, motivo: 'x' }), { code: 'REEMBOLSO_ACIMA' });
  assert.throws(() => registrarReembolso(d, v.id, { valor: 0, motivo: 'x' }), { code: 'VALOR_ZERO' });
  assert.throws(() => registrarReembolso(d, v.id, { valor: -5, motivo: 'x' }), { code: 'VALOR_NEGATIVO' });
  assert.throws(() => registrarReembolso(d, v.id, { valor: 5, motivo: '' }));
  assert.deepEqual(d, copia, 'nenhuma tentativa recusada alterou os dados');
  assert.equal(lanc.reembolsos, undefined);
});

test('Devolução parcial: entra como dedução na DRE na data do reembolso, sai do caixa e não mexe no estoque nem no CMV', () => {
  const { d, v, lanc, blend } = vendaPaga();
  const estoque = blend.estoqueAtual, cmv = calcularDRE(d, ...TUDO).cmv;
  registrarReembolso(d, v.id, { valor: 12.5, em: FUTURO, forma: 'Dinheiro', motivo: 'Lanche frio' });
  assert.equal(v.cancelada, false);
  assert.equal(blend.estoqueAtual, estoque);
  const hojeDre = calcularDRE(d, hoje(), hoje());
  assert.equal(hojeDre.vendasLiquidas, 50, 'o mês da venda não muda');
  const futuro = calcularDRE(d, '2099-01-01', '2099-01-31');
  assert.equal(futuro.devolucoes, 12.5);
  assert.equal(futuro.vendasLiquidas, -12.5);
  const tudo = calcularDRE(d, ...TUDO);
  assert.equal(tudo.vendasLiquidas, 37.5);
  assert.equal(tudo.cmv, cmv);
  assert.ok(!tudo.avisos.some((a) => a.codigo === 'CONCILIACAO_VENDAS'), 'a conciliação compara as vendas antes das devoluções');
  assert.equal(fluxoCaixa(d.financeiro, ...TUDO).saldo, 37.5);
  // Segunda devolução até o limite; acima disso é recusada.
  registrarReembolso(d, v.id, { valor: 37.5, em: FUTURO, motivo: 'Resto' });
  assert.throws(() => registrarReembolso(d, v.id, { valor: 0.01, em: FUTURO, motivo: 'x' }), { code: 'JA_REEMBOLSADO' });
  assert.equal(valorReembolsado(lanc), 50);
});

test('Devolução parcial seguida de cancelamento com reembolso: devolve só o que falta e não conta duas vezes', () => {
  const { d, v, lanc } = vendaPaga();
  registrarReembolso(d, v.id, { valor: 10, em: FUTURO, motivo: 'Abatimento' });
  cancelarVenda(d, v.id, 'Cliente devolveu', { modo: 'reembolso', em: FUTURO });
  assert.deepEqual(reembolsosAtivos(lanc).map((r) => r.valor), [10, 40]);
  const dre = calcularDRE(d, ...TUDO);
  assert.equal(dre.devolucoes, 0, 'venda cancelada: a receita inteira já saiu');
  assert.equal(dre.vendasLiquidas, 0);
  assert.equal(fluxoCaixa(d.financeiro, ...TUDO).saldo, 0);
  assert.throws(() => registrarReembolso(d, v.id, { valor: 1, em: FUTURO, motivo: 'x' }), { code: 'JA_REEMBOLSADO' });
});

test('Venda com devolução não pode ser anulada como engano; a store não grava nada pela metade', () => {
  const b = criarMemoria();
  const s = abrir(b);
  let vendaId;
  s.atualizar((x) => {
    const blend = criarInsumo(x, { nome: 'Blend', tipo: 'massa', unidadeCompra: 'kg', estoqueMinimo: 0, qtdInicial: 5, custoUnitInicial: 20 });
    const ficha = criarFicha(x, { nome: 'X', tipo: 'produto', rendimento: 1, itens: [{ insumoId: blend.id, quantidade: 160, unidade: 'g' }] });
    const p = criarProduto(x, { nome: 'X', precoVenda: 25, fichaId: ficha.id });
    vendaId = criarVenda(x, { itens: [{ produtoId: p.id, quantidade: 1 }] }).id;
  });
  assert.equal(s.atualizar((x) => registrarReembolso(x, vendaId, { valor: 5, motivo: 'Abatimento' })).ok, true);
  const antes = b.getItem(CHAVE);
  const r = s.atualizar((x) => cancelarVenda(x, vendaId, 'engano', { modo: 'anulacao' }));
  assert.equal(r.ok, false);
  assert.match(r.erro, /devolvidos ao cliente/);
  assert.equal(b.getItem(CHAVE), antes, 'nem estoque, nem venda, nem financeiro mudaram');
});

test('Reembolso duplicado (mesma chave) e cancelamento duplicado são recusados; estorno de reembolso não se repete', () => {
  const { d, v, lanc } = vendaPaga();
  registrarReembolso(d, v.id, { valor: 5, motivo: 'Abatimento', chave: 'k1' });
  assert.throws(() => registrarReembolso(d, v.id, { valor: 5, motivo: 'Abatimento', chave: 'k1' }), { code: 'REEMBOLSO_DUPLICADO' });
  const r = reembolsosAtivos(lanc)[0];
  estornarReembolso(d, v.id, r.id, 'Lançado por engano');
  assert.throws(() => estornarReembolso(d, v.id, r.id, 'de novo'), { code: 'JA_ESTORNADO' });
  assert.equal(lanc.reembolsos.length, 1, 'o reembolso estornado continua no histórico');
  assert.equal(valorReembolsado(lanc), 0);
  assert.equal(fluxoCaixa(d.financeiro, ...TUDO).saldo, 50);
  cancelarVenda(d, v.id, 'Desistiu', { modo: 'reembolso' });
  const reembolsos = lanc.reembolsos.length;
  assert.throws(() => cancelarVenda(d, v.id, 'de novo', { modo: 'reembolso' }), { code: 'JA_CANCELADA' });
  assert.equal(lanc.reembolsos.length, reembolsos);
});

test('Venda anulada não aceita reembolso; venda com pagamento dividido devolve no máximo o recebido (sem o troco)', () => {
  const a = vendaPaga();
  cancelarVenda(a.d, a.v.id, 'engano');
  assert.throws(() => registrarReembolso(a.d, a.v.id, { valor: 1, motivo: 'x' }), { code: 'VENDA_ANULADA' });
  const b = vendaPaga({ pagamentos: [{ forma: 'Dinheiro', valor: 20, recebido: 30 }, { forma: 'Pix', valor: 30 }] });
  assert.equal(b.v.troco, 10);
  assert.throws(() => registrarReembolso(b.d, b.v.id, { valor: 50.01, motivo: 'x' }), { code: 'REEMBOLSO_ACIMA' });
  cancelarVenda(b.d, b.v.id, 'Desistiu', { modo: 'reembolso' });
  assert.equal(valorReembolsado(b.lanc), 50);
});

test('Vendas e lançamentos antigos: cancelamento antigo continua fora do caixa e devolução não reescreve o recebimento legado', () => {
  const { d, v, lanc } = vendaPaga();
  // Simula o formato anterior: lançamento só com `pago`, sem lista de pagamentos.
  delete lanc.pagamentos;
  lanc.pago = true;
  registrarReembolso(d, v.id, { valor: 10, motivo: 'Abatimento' });
  assert.equal(lanc.pagamentos, undefined, 'o recebimento legado não foi convertido');
  assert.equal(fluxoCaixa(d.financeiro, ...TUDO).saldo, 40);
  // Cancelamento antigo: lançamento cancelado sem tipo → tratado como anulação, como antes.
  const outro = vendaPaga();
  Object.assign(outro.lanc, { cancelado: true, motivoCancelamento: 'antigo' });
  outro.v.cancelada = true;
  const copia = structuredClone(outro.d);
  assert.equal(fluxoCaixa(outro.d.financeiro, ...TUDO).entradas, 0);
  calcularDRE(outro.d, ...TUDO);
  assert.deepEqual(outro.d, copia);
});

// ============================== Custo médio: casos extremos ==============================

test('Custo médio: entrada com estoque zero, saída parcial, saída total e novo saldo zero', () => {
  const d = dadosVazios();
  const a = insumoUn(d);
  mov(d, a, 'compra', 10, 100);
  assert.equal(a.custoMedio, 10);
  mov(d, a, 'perda', 4);
  assert.equal(d.movimentos.at(-1).custoTotal, 40);
  conciliado(d, a);
  mov(d, a, 'perda', 6);
  assert.equal(a.estoqueAtual, 0);
  assert.equal(a.custoMedio, 10, 'saldo zero mantém o último custo como referência');
  conciliado(d, a);
  mov(d, a, 'compra', 2, 30);
  assert.equal(a.custoMedio, 15, 'nova entrada com saldo zero define o custo');
  conciliado(d, a);
  semNaN(d);
});

test('Custo médio: estorno de saída e de entrada usam o valor histórico', () => {
  const d = dadosVazios();
  const a = insumoUn(d);
  mov(d, a, 'compra', 5, 100);           // 20/un
  const c2 = mov(d, a, 'compra', 5, 200);// 30/un
  const saida = mov(d, a, 'perda', 2);   // 60
  mov(d, a, 'compra', 2, 100);           // (240 + 100) / 10 = 34
  estornar(d, saida.id, 'x');            // volta 60, não 2 × 34
  perto(a.custoMedio, 400 / 12);
  conciliado(d, a);
  estornar(d, c2.id, 'x');               // sai 200, não 5 × médio
  perto(a.custoMedio, 200 / 7);
  conciliado(d, a);
  semNaN(d);
});

test('Custo médio: estorno até saldo zero não divide por zero e preserva o custo de referência', () => {
  const d = dadosVazios();
  const a = insumoUn(d);
  const c = mov(d, a, 'compra', 5, 50);
  estornar(d, c.id, 'x');
  assert.equal(a.estoqueAtual, 0);
  assert.equal(a.custoMedio, 10);
  semNaN(d);
  assert.throws(() => custoMedioPonderado({ estoqueAnterior: 0, custoAnterior: 0, qtdCompra: 0, custoTotal: 10 }));
  assert.throws(() => custoMedioPonderado({ estoqueAnterior: 0, custoAnterior: 0, qtdCompra: 1, custoTotal: NaN }));
  assert.throws(() => mov(d, a, 'compra', 0, 10));
  assert.throws(() => mov(d, a, 'compra', Infinity, 10));
});

test('Custo médio: estoque negativo autorizado e compra depois — valores finitos, custo da compra e diferença conhecida', () => {
  const d = dadosVazios();
  const a = insumoUn(d);
  mov(d, a, 'compra', 2, 20);
  mov(d, a, 'perda', 5, undefined, { permitirNegativo: true, justificativaNegativo: 'teste' });
  assert.equal(a.estoqueAtual, -3);
  conciliado(d, a);
  mov(d, a, 'compra', 10, 150);
  assert.equal(a.estoqueAtual, 7);
  assert.equal(a.custoMedio, 15, 'o saldo que sobra vale o custo da compra');
  // As 3 unidades que saíram sem estoque foram baixadas a 10 e custaram 15: diferença de 15 fica visível na conciliação.
  const c = conciliacaoValorEstoque(d).find((x) => x.insumoId === a.id);
  perto(c.diferenca, -15);
  semNaN(d);
});

test('Custo médio: entrada sem custo não cria valor que nunca foi pago', () => {
  const d = dadosVazios();
  const a = insumoUn(d);
  mov(d, a, 'compra', 10, 100);
  const e = mov(d, a, 'producao', 10, 0);
  assert.equal(a.custoMedio, 5, 'dilui: o valor do estoque continua 100');
  assert.equal(e.custoIncompleto, true);
  conciliado(d, a);
  const b = insumoUn(d, 'B');
  mov(d, b, 'compra', 4, 40);
  mov(d, b, 'perda', 4);
  mov(d, b, 'producao', 6, 0);
  assert.equal(b.custoMedio, 0, 'sem saldo para diluir: não herda o custo antigo');
  assert.equal(b.custoConhecido, false);
  conciliado(d, b);
  semNaN(d);
});

test('Custo médio: estorno de entrada que deixaria valor negativo mantém o médio e registra a diferença', () => {
  const d = dadosVazios();
  const a = insumoUn(d);
  mov(d, a, 'compra', 10, 10);
  const cara = mov(d, a, 'compra', 1, 100); // médio 10
  mov(d, a, 'perda', 9);                     // saem 90
  const e = estornar(d, cara.id, 'valor digitado errado');
  assert.equal(a.estoqueAtual, 1);
  assert.equal(a.custoMedio, 10);
  assert.equal(e.custoTotal, 100, 'o estorno usa o custo histórico da compra');
  assert.equal(e.custoMedioMantido, true);
  perto(e.diferencaValor, -90);
  assert.equal(conciliacaoValorEstoque(d).find((x) => x.insumoId === a.id).estornosSemRecalculo, 1);
  semNaN(d);
});

test('Custo médio: movimento antigo sem custo gravado — o estorno não inventa custo', () => {
  const d = dadosVazios();
  const a = insumoUn(d);
  mov(d, a, 'compra', 10, 100);
  const s = mov(d, a, 'perda', 2);
  delete s.custoTotal; // formato antigo hipotético
  const e = estornar(d, s.id, 'x');
  assert.equal(e.custoTotal, 0);
  assert.equal(e.custoIncompleto, true);
  assert.equal(e.custoMedioMantido, true);
  assert.equal(a.custoMedio, 10);
  assert.equal(a.estoqueAtual, 10);
});

test('Custo médio: produção com insumo sem custo é marcada como incompleta', () => {
  const d = dadosVazios();
  const tomate = insumoUn(d, 'Tomate', { qtdInicial: 10 });
  const molho = insumoUn(d, 'Molho');
  const ficha = criarFicha(d, { nome: 'Molho', tipo: 'preparo', tipoMedida: 'contagem', rendimento: 5, unidadeRendimento: 'un', insumoProduzidoId: molho.id, itens: [{ insumoId: tomate.id, quantidade: 2, unidade: 'un' }] });
  const p = produzir(d, { fichaId: ficha.id, lotes: 1 });
  assert.equal(p.custoTotal, 0);
  assert.equal(p.custoIncompleto, true);
  assert.equal(d.movimentos.at(-1).custoIncompleto, true);
  semNaN(d);
});

test('Custo médio: precisão em sequência longa com frações continua conciliada', () => {
  const d = dadosVazios();
  const a = insumoUn(d);
  const saidas = [];
  for (let i = 1; i <= 40; i++) {
    mov(d, a, 'compra', i * 0.37, i * 0.11 + 0.07);
    saidas.push(mov(d, a, 'perda', i * 0.13));
  }
  for (const s of saidas.filter((_, i) => i % 3 === 0)) estornar(d, s.id, 'x');
  conciliado(d, a);
  semNaN(d);
});

test('Revisão não muda a versão dos dados', () => {
  assert.equal(VERSAO_ESQUEMA, 3);
});
