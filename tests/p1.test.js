// Fase P1 — integridade financeira: DRE, CMV, estornos, compras e caixa, descontos, pagamentos, precisão e preservação.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dadosVazios, criarStore, criarMemoria, CHAVE, VERSAO_ESQUEMA, migrar } from '../js/storage.js';
import { criarInsumo, registrarMovimento, estornar, conciliacaoValorEstoque } from '../js/calculations/inventory.js';
import { criarFicha, editarFicha, criarProduto, editarProduto, produzir, cancelarProducao } from '../js/calculations/recipes.js';
import { criarVenda, cancelarVenda, resumoVendas, itensComRateio, pagamentosDaVenda } from '../js/calculations/sales.js';
import {
  criarLancamento, marcarPago, editarLancamento, cancelarLancamento, resumoFinanceiro, fluxoCaixa, registrarPagamento, estornarPagamento,
  pagamentosDe, situacaoLancamento, saldoPendente, valorPago, naturezaLancamento, emAberto,
} from '../js/calculations/finance.js';
import { registrarCompra, obrigacaoDaCompra } from '../js/calculations/purchases.js';
import { calcularDRE } from '../js/calculations/dre.js';
import { centavos, reais, arredMoeda, somaMoeda, ratear, formatarMoeda, arredInt } from '../js/calculations/money.js';
import { moedaCSV, fmtMoeda, hoje } from '../js/utils.js';
import { paraBase } from '../js/calculations/units.js';

const perto = (a, b, msg = '') => assert.ok(Math.abs(a - b) < 1e-9, `${msg} esperado ${b}, obtido ${a}`);
const abrir = (b) => { const s = criarStore(b); s.carregar(); return s; };
const chavesCom = (b, p) => { const r = []; for (let i = 0; i < b.length; i++) { const k = b.key(i); if (k.startsWith(p)) r.push(k); } return r; };
const lanc = (d, f) => criarLancamento(d, { em: '2026-12-05', ...f });
const TUDO = ['', ''];

// Saldo de cada insumo = soma das movimentações; valor do estoque = soma dos custos históricos.
function conferirEstoque(d, { valor = true } = {}) {
  for (const i of d.insumos) {
    const soma = d.movimentos.filter((m) => m.insumoId === i.id).reduce((a, m) => a + m.delta, 0);
    assert.ok(Math.abs(soma - i.estoqueAtual) < 1e-6, `razão de quantidade de ${i.nome}: ${soma} ≠ ${i.estoqueAtual}`);
  }
  if (valor) for (const c of conciliacaoValorEstoque(d)) assert.ok(Math.abs(c.diferenca) < 1e-6, `razão de valor de ${c.nome}: diferença ${c.diferenca}`);
}

function cenario() {
  const d = dadosVazios();
  const blend = criarInsumo(d, { nome: 'Blend', categoria: 'Carnes', tipo: 'massa', unidadeCompra: 'kg', estoqueMinimo: 0, qtdInicial: 5, custoUnitInicial: 20 });
  const pao = criarInsumo(d, { nome: 'Pão', categoria: 'Pães', tipo: 'contagem', unidadeCompra: 'un', estoqueMinimo: 0, qtdInicial: 50, custoUnitInicial: 1.4 });
  const ficha = criarFicha(d, { nome: 'X Burger', tipo: 'produto', rendimento: 1, itens: [{ insumoId: blend.id, quantidade: 160, unidade: 'g' }, { insumoId: pao.id, quantidade: 1, unidade: 'un' }] });
  const burger = criarProduto(d, { nome: 'X Burger', precoVenda: 25, fichaId: ficha.id });
  const refri = criarProduto(d, { nome: 'Refrigerante', categoria: 'Bebidas', precoVenda: 6, custoManual: 2.5 });
  const batata = criarProduto(d, { nome: 'Batata', categoria: 'Porções', precoVenda: 19, custoManual: 4 });
  return { d, blend, pao, ficha, burger, refri, batata };
}

// ============================== DRE ==============================

test('DRE: empréstimo recebido entra no caixa, mas não é receita operacional nem lucro', () => {
  const { d, burger } = cenario();
  criarVenda(d, { itens: [{ produtoId: burger.id, quantidade: 2 }] });
  const antes = calcularDRE(d, ...TUDO);
  lanc(d, { tipo: 'receita', categoria: 'Empréstimo', descricao: 'Banco', valor: 5000, pago: true });
  const depois = calcularDRE(d, ...TUDO);
  assert.equal(naturezaLancamento(d.financeiro.at(-1)), 'emprestimo_recebido');
  assert.equal(depois.receitaLiquida, antes.receitaLiquida);
  assert.equal(depois.outrasReceitas, 0);
  assert.equal(depois.resultadoOperacional, antes.resultadoOperacional);
  assert.equal(depois.resultado, antes.resultado);
  assert.equal(depois.foraDoResultado.emprestimosRecebidos, 5000);
  const cx = fluxoCaixa(d.financeiro, ...TUDO);
  assert.equal(cx.grupos.financiamento.entradas, 5000);
  assert.equal(cx.entradas, 5050);
});

test('DRE: aporte de capital não é faturamento nem lucro', () => {
  const { d, burger } = cenario();
  criarVenda(d, { itens: [{ produtoId: burger.id, quantidade: 1 }] });
  lanc(d, { tipo: 'receita', categoria: 'Aporte', descricao: 'Sócio', valor: 2000, pago: true });
  const r = calcularDRE(d, ...TUDO);
  assert.equal(r.vendasLiquidas, 25);
  assert.equal(r.receitaLiquida, 25);
  assert.equal(r.foraDoResultado.aportes, 2000);
  perto(r.resultado, 25 - 4.6);
  assert.equal(resumoVendas(d.vendas, ...TUDO).receita, 25);
});

test('DRE: pagamento do principal não reduz o resultado operacional; juros aparecem separados', () => {
  const { d, burger } = cenario();
  criarVenda(d, { itens: [{ produtoId: burger.id, quantidade: 4 }] }); // 100,00 de venda, CMV 18,40
  lanc(d, { tipo: 'despesa', categoria: 'Aluguel', descricao: 'Aluguel', valor: 30, pago: true });
  const base = calcularDRE(d, ...TUDO);
  lanc(d, { tipo: 'despesa', categoria: 'Pagamento de empréstimo (principal)', descricao: 'Parcela 1 (principal)', valor: 400, pago: true });
  const comPrincipal = calcularDRE(d, ...TUDO);
  assert.equal(comPrincipal.resultadoOperacional, base.resultadoOperacional);
  assert.equal(comPrincipal.resultado, base.resultado);
  assert.equal(comPrincipal.despesasOperacionais, 30);
  assert.equal(comPrincipal.foraDoResultado.amortizacoes, 400);
  lanc(d, { tipo: 'despesa', categoria: 'Juros e encargos financeiros', descricao: 'Parcela 1 (juros)', valor: 35.5, pago: true });
  const comJuros = calcularDRE(d, ...TUDO);
  assert.equal(comJuros.resultadoOperacional, base.resultadoOperacional, 'juros não entram no operacional');
  assert.equal(comJuros.despesasFinanceiras, 35.5);
  assert.equal(comJuros.resultado, reais(centavos(base.resultado) - 3550));
  assert.equal(comJuros.resultadoOperacional, reais(10000 - 1840 - 3000));
  const cx = fluxoCaixa(d.financeiro, ...TUDO);
  assert.equal(cx.grupos.financiamento.saidas, 435.5);
  assert.equal(cx.grupos.operacional.saidas, 30);
});

test('DRE: transferência entre contas próprias não gera receita, despesa nem caixa', () => {
  const { d } = cenario();
  lanc(d, { tipo: 'despesa', categoria: 'Transferência entre contas', descricao: 'Caixa → banco', valor: 300, pago: true });
  lanc(d, { tipo: 'receita', categoria: 'Transferência entre contas', descricao: 'Caixa → banco', valor: 300, pago: true });
  const r = calcularDRE(d, ...TUDO);
  assert.equal(r.receitaLiquida, 0);
  assert.equal(r.despesasOperacionais, 0);
  assert.equal(r.resultado, 0);
  assert.equal(r.foraDoResultado.transferencias, 600);
  const rf = resumoFinanceiro(d.financeiro, ...TUDO);
  assert.equal(rf.totalReceitas, 0);
  assert.equal(rf.totalDespesas, 0);
  const cx = fluxoCaixa(d.financeiro, ...TUDO);
  assert.equal(cx.entradas, 0);
  assert.equal(cx.saidas, 0);
});

test('DRE: CMV não é contado duas vezes (compra vira estoque, só a venda gera CMV)', () => {
  const { d, blend, burger } = cenario();
  registrarCompra(d, { insumoId: blend.id, quantidade: 5000, valorTotal: 100, situacao: 'pago' });
  const v = criarVenda(d, { itens: [{ produtoId: burger.id, quantidade: 3 }] });
  const r = calcularDRE(d, ...TUDO);
  perto(r.cmv, arredMoeda(v.custoTotal));
  assert.equal(r.despesasOperacionais, 0, 'a compra não é despesa');
  assert.equal(r.foraDoResultado.comprasEstoque, 100);
  const rf = resumoFinanceiro(d.financeiro, ...TUDO);
  assert.equal(rf.totalDespesas, 0);
  assert.equal(rf.porNatureza.compra_estoque, 100);
  assert.equal(fluxoCaixa(d.financeiro, ...TUDO).saidas, 100, 'a compra paga sai do caixa uma vez');
});

test('DRE: venda cancelada sai da receita, do CMV e do caixa e aparece só no informativo', () => {
  const { d, burger, refri } = cenario();
  criarVenda(d, { itens: [{ produtoId: burger.id, quantidade: 1 }] });
  const v2 = criarVenda(d, { itens: [{ produtoId: refri.id, quantidade: 2 }] });
  cancelarVenda(d, v2.id, 'Cliente desistiu');
  const r = calcularDRE(d, ...TUDO);
  assert.equal(r.vendasLiquidas, 25);
  perto(r.cmv, 4.6);
  assert.equal(r.informativo.vendasCanceladas, 1);
  assert.equal(r.informativo.valorCancelado, 12);
  assert.equal(fluxoCaixa(d.financeiro, ...TUDO).entradas, 25);
  assert.deepEqual(r.avisos.filter((a) => a.codigo === 'CONCILIACAO_VENDAS'), []);
  assert.throws(() => cancelarVenda(d, v2.id, 'de novo'), /já está cancelada/);
});

test('DRE: descontos aparecem como dedução; despesas por grupo; avisos de classificação duvidosa', () => {
  const { d, burger, refri } = cenario();
  const forn = { id: 'f1' };
  d.fornecedores.push({ id: forn.id, nome: 'Açougue', ativo: true });
  criarVenda(d, { itens: [{ produtoId: burger.id, quantidade: 2 }, { produtoId: refri.id, quantidade: 1 }], desconto: 6 });
  lanc(d, { tipo: 'despesa', categoria: 'Marketing', descricao: 'Panfletos', valor: 50 });
  lanc(d, { tipo: 'despesa', categoria: 'Energia', descricao: 'Luz', valor: 120 });
  lanc(d, { tipo: 'despesa', categoria: 'Outros', descricao: 'Carne', valor: 80, fornecedorId: forn.id });
  lanc(d, { tipo: 'receita', categoria: 'Vendas', descricao: 'Vendas de sábado (caderno)', valor: 40, pago: true });
  const r = calcularDRE(d, ...TUDO);
  assert.equal(r.receitaBruta, 56);
  assert.equal(r.descontos, 6);
  assert.equal(r.vendasLiquidas, 50);
  assert.equal(r.outrasReceitas, 40);
  assert.equal(r.receitaLiquida, 90);
  assert.equal(r.despesasOperacionais, 250, 'competência: pendentes também entram');
  assert.deepEqual(r.despesasPorGrupo.map((g) => [g.grupo, g.valor]), [['administrativas', 120], ['comerciais', 50], ['outras', 80]]);
  const codigos = r.avisos.map((a) => a.codigo);
  assert.ok(codigos.includes('VENDAS_MANUAIS'));
  assert.ok(codigos.includes('POSSIVEL_COMPRA_COMO_DESPESA'));
  assert.ok(!codigos.includes('CONCILIACAO_VENDAS'));
});

test('DRE: aporte e empréstimo antigos deixam de inflar o resultado (antes eram "outras receitas")', () => {
  const { d } = cenario();
  lanc(d, { tipo: 'receita', categoria: 'Aporte', descricao: 'Sócio', valor: 1000, pago: true });
  lanc(d, { tipo: 'receita', categoria: 'Empréstimo', descricao: 'Banco', valor: 3000, pago: true });
  lanc(d, { tipo: 'receita', categoria: 'Outras receitas', descricao: 'Aluguel do espaço', valor: 200, pago: true });
  const r = calcularDRE(d, ...TUDO);
  // Fórmula antiga do relatório: lucro bruto + todas as receitas não vindas de venda − despesas = 4.200.
  assert.equal(r.resultado, 200);
  assert.equal(r.outrasReceitas, 200);
});

// ============================== CMV e estoque ==============================

test('CMV: custo por unidade considera o rendimento e bate com os movimentos de estoque', () => {
  const { d, blend, pao } = cenario();
  const ficha = criarFicha(d, { nome: 'Smash duplo (10 porções)', tipo: 'produto', rendimento: 10, itens: [{ insumoId: blend.id, quantidade: 1, unidade: 'kg' }, { insumoId: pao.id, quantidade: 10, unidade: 'un' }] });
  const smash = criarProduto(d, { nome: 'Smash', precoVenda: 30, fichaId: ficha.id });
  const v = criarVenda(d, { itens: [{ produtoId: smash.id, quantidade: 3 }] });
  // (1000 g × R$ 0,02 + 10 × R$ 1,40) ÷ 10 = R$ 3,40 por unidade
  perto(v.itens[0].custoUnitario, 3.4);
  perto(v.custoTotal, 10.2);
  const movs = d.movimentos.filter((m) => m.vendaId === v.id);
  perto(movs.reduce((a, m) => a + m.custoTotal, 0), v.custoTotal);
  assert.equal(v.itens[0].custoIncompleto, false);
  conferirEstoque(d);
});

test('CMV: produção não gera venda, receita nem CMV; a entrada do preparo vale o que foi consumido', () => {
  const d = dadosVazios();
  const tomate = criarInsumo(d, { nome: 'Tomate', tipo: 'massa', unidadeCompra: 'kg', estoqueMinimo: 0, qtdInicial: 5, custoUnitInicial: 8 });
  const ficha = criarFicha(d, { nome: 'Molho', tipo: 'preparo', tipoMedida: 'massa', unidadeRendimento: 'kg', rendimento: 1, itens: [{ insumoId: tomate.id, quantidade: 1200, unidade: 'g' }] });
  const p = produzir(d, { fichaId: ficha.id, lotes: 2 });
  const consumo = d.movimentos.filter((m) => m.producaoId === p.id && m.tipo === 'consumo_producao').reduce((a, m) => a + m.custoTotal, 0);
  perto(p.custoTotal, 19.2);
  perto(consumo, p.custoTotal);
  assert.equal(d.vendas.length, 0);
  assert.equal(d.financeiro.length, 0);
  const r = calcularDRE(d, ...TUDO);
  assert.equal(r.cmv, 0);
  assert.equal(r.receitaLiquida, 0);
  assert.equal(r.resultado, 0);
  assert.equal(r.informativo.custoProducao, 19.2);
  conferirEstoque(d);
  cancelarProducao(d, p.id, 'Lote errado');
  assert.throws(() => cancelarProducao(d, p.id, 'de novo'), /já está cancelada/);
  assert.equal(calcularDRE(d, ...TUDO).informativo.custoProducao, 0);
  conferirEstoque(d);
});

test('CMV: compra de estoque não vira CMV na hora', () => {
  const { d, blend } = cenario();
  registrarCompra(d, { insumoId: blend.id, quantidade: 10000, valorTotal: 400, situacao: 'pendente' });
  const r = calcularDRE(d, ...TUDO);
  assert.equal(r.cmv, 0);
  assert.equal(r.resultado, 0);
  assert.equal(r.foraDoResultado.comprasEstoque, 400);
});

test('CMV: venda antiga mantém o custo histórico mesmo com novo preço de insumo e ficha alterada', () => {
  const { d, blend, pao, ficha, burger } = cenario();
  const v = criarVenda(d, { itens: [{ produtoId: burger.id, quantidade: 2 }] });
  perto(v.custoTotal, 9.2);
  const congelado = structuredClone(v);
  registrarCompra(d, { insumoId: blend.id, quantidade: 5000, valorTotal: 400, situacao: 'pago' }); // R$ 80/kg
  editarFicha(d, ficha.id, { nome: 'X Burger', rendimento: 1, itens: [{ insumoId: blend.id, quantidade: 200, unidade: 'g' }, { insumoId: pao.id, quantidade: 1, unidade: 'un' }] });
  editarProduto(d, burger.id, { nome: 'X Burger', precoVenda: 32, fichaId: ficha.id });
  assert.deepEqual(d.vendas[0], congelado);
  perto(calcularDRE(d, ...TUDO).cmv, 9.2);
  assert.equal(resumoVendas(d.vendas, ...TUDO).receita, 50);
  const nova = criarVenda(d, { itens: [{ produtoId: burger.id, quantidade: 1 }] });
  assert.ok(nova.custoTotal > 4.6, 'a venda nova usa o custo atual');
  assert.equal(nova.total, 32);
});

test('Estorno: saída estornada volta pelo custo histórico, não pelo custo médio atual', () => {
  const d = dadosVazios();
  const queijo = criarInsumo(d, { nome: 'Queijo', tipo: 'massa', unidadeCompra: 'g', estoqueMinimo: 0 });
  registrarCompra(d, { insumoId: queijo.id, quantidade: 1000, valorTotal: 10, situacao: 'pago' }); // R$ 0,01/g
  const perda = registrarMovimento(d, { insumoId: queijo.id, tipo: 'perda', quantidade: 100, descricao: 'Queda' });
  perto(perda.custoTotal, 1);
  registrarCompra(d, { insumoId: queijo.id, quantidade: 1000, valorTotal: 30, situacao: 'pago' }); // médio = 39/1900
  perto(queijo.custoMedio, 39 / 1900);
  const e = estornar(d, perda.id, 'Lançada por engano');
  perto(e.custoTotal, 1, 'o estorno vale o mesmo que a saída original');
  perto(queijo.custoMedio, 0.02, '(39 + 1) ÷ 2000');
  assert.equal(queijo.estoqueAtual, 2000);
  assert.equal(perda.estornadoPor, e.id);
  assert.equal(e.estornoDe, perda.id);
  assert.throws(() => estornar(d, perda.id, 'de novo'), /já foi estornada/);
  assert.throws(() => estornar(d, e.id, 'estorno do estorno'), /não pode ser estornado/);
  conferirEstoque(d);
});

test('Estorno: cancelar venda depois de mudança de custo devolve o custo histórico e mantém o estoque conciliado', () => {
  const d = dadosVazios();
  const carne = criarInsumo(d, { nome: 'Carne', tipo: 'massa', unidadeCompra: 'g', estoqueMinimo: 0 });
  registrarCompra(d, { insumoId: carne.id, quantidade: 1000, valorTotal: 10, situacao: 'pago' });
  const ficha = criarFicha(d, { nome: 'Burger', tipo: 'produto', rendimento: 1, itens: [{ insumoId: carne.id, quantidade: 100, unidade: 'g' }] });
  const p = criarProduto(d, { nome: 'Burger', precoVenda: 20, fichaId: ficha.id });
  const v = criarVenda(d, { itens: [{ produtoId: p.id, quantidade: 1 }] });
  registrarCompra(d, { insumoId: carne.id, quantidade: 1000, valorTotal: 30, situacao: 'pago' });
  cancelarVenda(d, v.id, 'Erro de pedido');
  perto(carne.custoMedio, 0.02);
  assert.throws(() => cancelarVenda(d, v.id, 'de novo'), /já está cancelada/);
  assert.equal(d.movimentos.filter((m) => m.tipo === 'estorno' && m.vendaId === v.id).length, 1);
  conferirEstoque(d);
  // As proteções da P0 continuam: movimento de venda não é estornado sozinho.
  const v2 = criarVenda(d, { itens: [{ produtoId: p.id, quantidade: 1 }] });
  assert.throws(() => estornar(d, v2.movimentosIds[0], 'teste'), /cancele a venda/);
});

test('Estoque: sequência mista (compras, vendas, perdas, ajustes, produção e estornos) continua conciliada', () => {
  const { d, blend, pao, burger } = cenario();
  registrarCompra(d, { insumoId: blend.id, quantidade: 3000, valorTotal: 75, situacao: 'pago' });
  const v1 = criarVenda(d, { itens: [{ produtoId: burger.id, quantidade: 5 }] });
  registrarMovimento(d, { insumoId: pao.id, tipo: 'perda', quantidade: 3 });
  const aj = registrarMovimento(d, { insumoId: blend.id, tipo: 'ajuste_positivo', quantidade: 50 });
  registrarCompra(d, { insumoId: pao.id, quantidade: 40, valorTotal: 70, situacao: 'pendente' });
  estornar(d, aj.id, 'Contagem errada');
  cancelarVenda(d, v1.id, 'Teste');
  criarVenda(d, { itens: [{ produtoId: burger.id, quantidade: 2 }] });
  conferirEstoque(d);
});

// ============================== Compras e fluxo de caixa ==============================

test('Compra à vista: estoque, custo e saída de caixa na data do pagamento; nada pendente', () => {
  const { d, blend } = cenario();
  const { movimento, lancamento } = registrarCompra(d, { insumoId: blend.id, quantidade: 2000, valorTotal: 90, em: '2026-12-03', dataPagamento: '2026-12-04', situacao: 'pago', forma: 'Pix' });
  assert.equal(blend.estoqueAtual, 7000);
  assert.equal(movimento.custoTotal, 90);
  assert.equal(movimento.lancamentoId, lancamento.id);
  assert.equal(lancamento.origem, 'compra');
  assert.equal(lancamento.em, '2026-12-03', 'data da compra');
  assert.equal(situacaoLancamento(lancamento), 'pago');
  assert.equal(saldoPendente(lancamento), 0);
  assert.equal(fluxoCaixa(d.financeiro, '2026-12-03', '2026-12-03').saidas, 0, 'no dia da compra ainda não saiu dinheiro');
  assert.equal(fluxoCaixa(d.financeiro, '2026-12-04', '2026-12-04').saidas, 90, 'saiu no dia do pagamento');
  assert.equal(emAberto(d.financeiro).length, 0);
});

test('Compra pendente: gera obrigação, não mexe no caixa; pagamento parcial reduz a dívida; quitação fecha', () => {
  const { d, pao } = cenario();
  const { lancamento: l } = registrarCompra(d, { insumoId: pao.id, quantidade: 100, valorTotal: 150, em: '2026-12-01', situacao: 'pendente', vencimento: '2026-12-15' });
  assert.equal(situacaoLancamento(l), 'pendente');
  assert.equal(l.vencimento, '2026-12-15');
  assert.equal(fluxoCaixa(d.financeiro, ...TUDO).saidas, 0);
  assert.equal(resumoFinanceiro(d.financeiro, ...TUDO).pendentesPagar, 150);
  assert.equal(resumoFinanceiro(d.financeiro, ...TUDO).totalDespesas, 0, 'obrigação de compra não é despesa');
  registrarPagamento(d, l.id, { valor: 60.5, em: '2026-12-10', forma: 'Pix' });
  assert.equal(situacaoLancamento(l), 'parcial');
  assert.equal(valorPago(l), 60.5);
  assert.equal(saldoPendente(l), 89.5);
  assert.equal(l.pago, false);
  assert.equal(fluxoCaixa(d.financeiro, ...TUDO).saidas, 60.5);
  registrarPagamento(d, l.id, { valor: 89.5, em: '2026-12-15', forma: 'Dinheiro' });
  assert.equal(situacaoLancamento(l), 'pago');
  assert.equal(l.pago, true);
  assert.equal(saldoPendente(l), 0);
  assert.equal(fluxoCaixa(d.financeiro, ...TUDO).saidas, 150);
  assert.equal(fluxoCaixa(d.financeiro, '2026-12-11', '2026-12-31').saidas, 89.5);
  assert.equal(calcularDRE(d, ...TUDO).despesasOperacionais, 0);
});

test('Compra paga em parte já no cadastro: valor pago precisa ser menor que o total', () => {
  const { d, blend } = cenario();
  assert.throws(() => registrarCompra(d, { insumoId: blend.id, quantidade: 1000, valorTotal: 50, situacao: 'parcial', valorPago: 50 }), /menor que o total/);
  assert.throws(() => registrarCompra(d, { insumoId: blend.id, quantidade: 1000, valorTotal: 50, situacao: 'parcial', valorPago: 0 }), /maior que zero/);
  const { lancamento } = registrarCompra(d, { insumoId: blend.id, quantidade: 1000, valorTotal: 50, situacao: 'parcial', valorPago: 20, forma: 'Pix' });
  assert.equal(saldoPendente(lancamento), 30);
});

test('Pagamento de compra: duplicado, acima do saldo, negativo ou após quitação é recusado', () => {
  const { d, pao } = cenario();
  const { lancamento: l } = registrarCompra(d, { insumoId: pao.id, quantidade: 10, valorTotal: 20, situacao: 'pendente' });
  registrarPagamento(d, l.id, { valor: 5, chave: 'pg-1' });
  assert.throws(() => registrarPagamento(d, l.id, { valor: 5, chave: 'pg-1' }), (e) => e.code === 'PAGAMENTO_DUPLICADO');
  assert.throws(() => registrarPagamento(d, l.id, { valor: 15.01 }), (e) => e.code === 'PAGAMENTO_ACIMA');
  assert.throws(() => registrarPagamento(d, l.id, { valor: -1 }), (e) => e.code === 'VALOR_NEGATIVO');
  assert.throws(() => registrarPagamento(d, l.id, { valor: 0 }), (e) => e.code === 'VALOR_ZERO');
  registrarPagamento(d, l.id, { valor: 15 });
  assert.throws(() => registrarPagamento(d, l.id, { valor: 1 }), (e) => e.code === 'JA_QUITADO');
  assert.equal(valorPago(l), 20);
  assert.throws(() => registrarCompra(d, { insumoId: pao.id, quantidade: 1, valorTotal: 2, chave: 'c-1' }) && registrarCompra(d, { insumoId: pao.id, quantidade: 1, valorTotal: 2, chave: 'c-1' }), (e) => e.code === 'COMPRA_DUPLICADA');
});

test('Cancelar compra: pendente é estornada e a obrigação cancelada; com pagamento exige estornar o pagamento antes', () => {
  const { d, blend } = cenario();
  const a = registrarCompra(d, { insumoId: blend.id, quantidade: 1000, valorTotal: 40, situacao: 'pendente' });
  estornar(d, a.movimento.id, 'Nota lançada em duplicidade');
  assert.equal(a.lancamento.cancelado, true);
  assert.equal(blend.estoqueAtual, 5000);
  assert.equal(resumoFinanceiro(d.financeiro, ...TUDO).pendentesPagar, 0);
  const b = registrarCompra(d, { insumoId: blend.id, quantidade: 1000, valorTotal: 40, situacao: 'parcial', valorPago: 10 });
  assert.throws(() => estornar(d, b.movimento.id, 'Devolvida'), (e) => e.code === 'COMPRA_PAGA');
  assert.equal(b.movimento.estornadoPor, null, 'nada foi estornado');
  const pg = pagamentosDe(b.lancamento)[0];
  estornarPagamento(d, b.lancamento.id, pg.id, 'Fornecedor devolveu o dinheiro');
  assert.throws(() => estornarPagamento(d, b.lancamento.id, pg.id, 'de novo'), (e) => e.code === 'JA_ESTORNADO');
  estornar(d, b.movimento.id, 'Devolvida');
  assert.equal(b.lancamento.cancelado, true);
  assert.equal(fluxoCaixa(d.financeiro, ...TUDO).saidas, 0);
  assert.throws(() => cancelarLancamento(d, b.lancamento.id, 'x'), /compra de insumo/);
  assert.throws(() => editarLancamento(d, b.lancamento.id, { tipo: 'despesa', descricao: 'x', valor: 1 }), /compra de insumo/);
  conferirEstoque(d);
});

test('Compra + pagamento não duplicam despesa: DRE sem despesa, caixa com uma única saída', () => {
  const { d, blend } = cenario();
  const { lancamento } = registrarCompra(d, { insumoId: blend.id, quantidade: 1000, valorTotal: 45, situacao: 'pendente' });
  marcarPago(d, lancamento.id, true, { em: '2026-12-08' });
  const cx = fluxoCaixa(d.financeiro, ...TUDO);
  assert.equal(cx.saidas, 45);
  assert.equal(cx.movimentos.length, 1);
  assert.equal(calcularDRE(d, ...TUDO).despesasOperacionais, 0);
  assert.equal(resumoFinanceiro(d.financeiro, ...TUDO).totalDespesas, 0);
  assert.equal(d.financeiro.length, 1);
});

test('Lançamento manual: pago no cadastro, quitação posterior e "marcar pendente" ficam no histórico', () => {
  const d = dadosVazios();
  const a = criarLancamento(d, { tipo: 'despesa', categoria: 'Gás', descricao: 'Botijão', valor: 120, em: '2026-12-02', pago: true, dataPagamento: '2026-12-03' });
  assert.equal(pagamentosDe(a)[0].em, '2026-12-03');
  const b = criarLancamento(d, { tipo: 'despesa', categoria: 'Energia', descricao: 'Luz', valor: 200, em: '2026-12-02' });
  registrarPagamento(d, b.id, { valor: 80, em: '2026-12-05' });
  // Editar a descrição de um lançamento pago em parte não apaga os pagamentos.
  editarLancamento(d, b.id, { tipo: 'despesa', categoria: 'Energia', descricao: 'Conta de luz', valor: 200, em: '2026-12-02', pago: false });
  assert.equal(valorPago(b), 80);
  assert.throws(() => editarLancamento(d, b.id, { tipo: 'despesa', categoria: 'Energia', descricao: 'Luz', valor: 50, em: '2026-12-02' }), /menor que o já pago/);
  marcarPago(d, a.id, false);
  assert.equal(situacaoLancamento(a), 'pendente');
  assert.equal(pagamentosDe(a).length, 1, 'o pagamento estornado continua registrado');
  assert.equal(pagamentosDe(a)[0].estornado, true);
  assert.equal(fluxoCaixa(d.financeiro, ...TUDO).saidas, 80);
});

// ============================== Descontos ==============================

test('Desconto: venda com um item', () => {
  const { d, burger } = cenario();
  const v = criarVenda(d, { itens: [{ produtoId: burger.id, quantidade: 1 }], desconto: 5 });
  assert.equal(v.total, 20);
  assert.equal(v.itens[0].descontoRateado, 5);
  assert.equal(v.itens[0].valorBruto, 25);
  assert.equal(v.itens[0].valorLiquido, 20);
  assert.equal(v.descontoTipo, 'valor');
});

test('Desconto: rateio proporcional entre vários itens, soma exata', () => {
  const { d, burger, refri, batata } = cenario();
  // brutos: 50,00 (2 burgers), 6,00, 19,00 → total 75,00; desconto 10,00
  const v = criarVenda(d, { itens: [{ produtoId: burger.id, quantidade: 2 }, { produtoId: refri.id, quantidade: 1 }, { produtoId: batata.id, quantidade: 1 }], desconto: 10 });
  assert.deepEqual(v.itens.map((i) => i.descontoRateado), [6.67, 0.8, 2.53]);
  assert.equal(somaMoeda(v.itens, (i) => i.descontoRateado), 10);
  assert.equal(somaMoeda(v.itens, (i) => i.valorLiquido), v.total);
  assert.equal(v.total, 65);
});

test('Desconto percentual: arredonda no centavo e rateia', () => {
  const { d, burger, refri } = cenario();
  const v = criarVenda(d, { itens: [{ produtoId: burger.id, quantidade: 1 }, { produtoId: refri.id, quantidade: 1 }], descontoPercentual: 12.5 }); // 31,00 × 12,5% = 3,875 → 3,88
  assert.equal(v.desconto, 3.88);
  assert.equal(v.descontoTipo, 'percentual');
  assert.equal(v.descontoPercentual, 12.5);
  assert.equal(v.total, 27.12);
  assert.equal(somaMoeda(v.itens, (i) => i.descontoRateado), 3.88);
  assert.throws(() => criarVenda(d, { itens: [{ produtoId: refri.id, quantidade: 1 }], descontoPercentual: 101 }), /100%/);
  assert.throws(() => criarVenda(d, { itens: [{ produtoId: refri.id, quantidade: 1 }], descontoPercentual: -5 }), /negativo/);
  assert.throws(() => criarVenda(d, { itens: [{ produtoId: refri.id, quantidade: 1 }], desconto: 1, descontoPercentual: 5 }), (e) => e.code === 'DESCONTO_DUPLO');
  assert.throws(() => criarVenda(d, { itens: [{ produtoId: refri.id, quantidade: 1 }], desconto: -1 }), /negativo/);
});

test('Desconto: frações de centavo são distribuídas de forma determinística sem criar nem perder dinheiro', () => {
  const { d } = cenario();
  const ps = ['A', 'B', 'C'].map((n) => criarProduto(d, { nome: n, precoVenda: 1, custoManual: 0.3 }));
  const v = criarVenda(d, { itens: ps.map((p) => ({ produtoId: p.id, quantidade: 1 })), desconto: 1 });
  assert.deepEqual(v.itens.map((i) => i.descontoRateado), [0.34, 0.33, 0.33]);
  assert.deepEqual(ratear(100, [100, 100, 100]), [34, 33, 33]);
  assert.deepEqual(ratear(100, [100, 100, 100]), [34, 33, 33], 'mesma entrada, mesmo resultado');
  // Propriedade: para vários valores e pesos, a soma das partes é sempre o total e nenhuma parte é negativa.
  let semente = 7;
  const aleatorio = () => (semente = (semente * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let k = 0; k < 500; k++) {
    const pesos = Array.from({ length: 1 + Math.floor(aleatorio() * 8) }, () => Math.floor(aleatorio() * 10000));
    if (!pesos.some((p) => p > 0)) pesos[0] = 1;
    const somaP = pesos.reduce((a, p) => a + p, 0);
    const total = Math.floor(aleatorio() * somaP);
    const partes = ratear(total, pesos);
    assert.equal(partes.reduce((a, x) => a + x, 0), total);
    assert.ok(partes.every((x, i) => x >= 0 && x <= pesos[i]));
  }
});

test('Desconto: valores originais e finais ficam congelados na venda', () => {
  const { d, burger, refri } = cenario();
  const v = criarVenda(d, { itens: [{ produtoId: burger.id, quantidade: 1 }, { produtoId: refri.id, quantidade: 1 }], desconto: 3.1 });
  const antes = structuredClone(v);
  editarProduto(d, burger.id, { nome: 'X Burger', precoVenda: 40, fichaId: burger.fichaId });
  editarProduto(d, refri.id, { nome: 'Refrigerante', precoVenda: 9, custoManual: 3 });
  assert.deepEqual(d.vendas[0], antes);
  assert.equal(d.vendas[0].itens[0].precoUnitario, 25);
  assert.equal(d.vendas[0].subtotal, 31);
  assert.equal(d.vendas[0].desconto, 3.1);
});

// ============================== Pagamentos ==============================

test('Pagamento integral: uma forma cobre o total e vira o recebimento da venda', () => {
  const { d, burger } = cenario();
  const v = criarVenda(d, { itens: [{ produtoId: burger.id, quantidade: 2 }], formaPagamento: 'Pix' });
  assert.deepEqual(v.pagamentos, [{ forma: 'Pix', valor: 50 }]);
  assert.equal(v.formaPagamento, 'Pix');
  const l = d.financeiro.find((x) => x.vendaId === v.id);
  assert.equal(l.valor, 50);
  assert.equal(situacaoLancamento(l), 'pago');
  assert.equal(fluxoCaixa(d.financeiro, ...TUDO).entradas, 50);
});

test('Pagamento dividido: soma exata, relatório por forma e caixa pelo valor da venda', () => {
  const { d, burger, refri } = cenario();
  const v = criarVenda(d, { itens: [{ produtoId: burger.id, quantidade: 2 }, { produtoId: refri.id, quantidade: 1 }], pagamentos: [{ forma: 'Pix', valor: 30 }, { forma: 'Dinheiro', valor: 16, recebido: 20 }, { forma: 'Cartão de crédito', valor: 10 }] });
  assert.equal(v.total, 56);
  assert.equal(v.formaPagamento, 'Dividido');
  assert.equal(v.troco, 4);
  assert.equal(v.pagamentos[1].troco, 4);
  const r = resumoVendas(d.vendas, ...TUDO);
  assert.deepEqual(r.porForma, { Pix: 30, Dinheiro: 16, 'Cartão de crédito': 10 });
  assert.equal(fluxoCaixa(d.financeiro, ...TUDO).entradas, 56, 'troco não é receita nem entrada de caixa');
  // Dividir a conta entre duas pessoas no mesmo meio é permitido.
  const v2 = criarVenda(d, { itens: [{ produtoId: burger.id, quantidade: 2 }], pagamentos: [{ forma: 'Pix', valor: 25 }, { forma: 'Pix', valor: 25 }] });
  assert.equal(v2.pagamentos.length, 2);
});

test('Pagamento: parcial, negativo, acima do total, troco fora do dinheiro e divergência são recusados', () => {
  const { d, burger } = cenario();
  const itens = [{ produtoId: burger.id, quantidade: 2 }]; // 50,00
  assert.throws(() => criarVenda(d, { itens, pagamentos: [{ forma: 'Pix', valor: 40 }] }), (e) => e.code === 'PAGAMENTO_INSUFICIENTE');
  assert.throws(() => criarVenda(d, { itens, pagamentos: [{ forma: 'Pix', valor: 60 }, { forma: 'Dinheiro', valor: -10 }] }), (e) => e.code === 'VALOR_NEGATIVO');
  assert.throws(() => criarVenda(d, { itens, pagamentos: [{ forma: 'Pix', valor: 50.01 }] }), (e) => e.code === 'PAGAMENTO_ACIMA');
  assert.throws(() => criarVenda(d, { itens, pagamentos: [{ forma: 'Pix', valor: 50, recebido: 60 }] }), /Só pagamento em Dinheiro pode ter troco/);
  assert.throws(() => criarVenda(d, { itens, pagamentos: [{ forma: 'Dinheiro', valor: 50, recebido: 45 }] }), (e) => e.code === 'PAGAMENTO_INSUFICIENTE');
  assert.throws(() => criarVenda(d, { itens, pagamentos: [{ forma: 'Pix', valor: 30 }, { forma: 'Dinheiro', valor: 0 }] }), (e) => e.code === 'VALOR_ZERO');
  assert.throws(() => criarVenda(d, { itens, pagamentos: [{ forma: 'Cheque', valor: 50 }] }), (e) => e.code === 'FORMA_INVALIDA');
  assert.equal(d.vendas.length, 0);
});

test('Pagamento duplicado: o mesmo pedido enviado duas vezes não vira duas vendas', () => {
  const b = criarMemoria();
  const s = abrir(b);
  let produtoId;
  s.atualizar((x) => {
    const pao = criarInsumo(x, { nome: 'Pão', tipo: 'contagem', unidadeCompra: 'un', estoqueMinimo: 0, qtdInicial: 10, custoUnitInicial: 1 });
    const f = criarFicha(x, { nome: 'Pão na chapa', tipo: 'produto', rendimento: 1, itens: [{ insumoId: pao.id, quantidade: 1, unidade: 'un' }] });
    produtoId = criarProduto(x, { nome: 'Pão na chapa', precoVenda: 8, fichaId: f.id }).id;
  });
  const pedido = { itens: [{ produtoId, quantidade: 1 }], formaPagamento: 'Pix', chave: 'pedido-42' };
  assert.equal(s.atualizar((x) => criarVenda(x, pedido)).ok, true);
  const rev = s.obter().revision;
  const r2 = s.atualizar((x) => criarVenda(x, pedido));
  assert.equal(r2.ok, false);
  assert.equal(r2.codigo, 'VENDA_DUPLICADA');
  assert.equal(s.obter().revision, rev);
  assert.equal(s.obter().vendas.length, 1);
  assert.equal(s.obter().financeiro.length, 1);
  assert.equal(s.obter().insumos[0].estoqueAtual, 9);
});

test('Pagamento divergente via store: nada é gravado (nem venda, nem estoque, nem financeiro)', () => {
  const b = criarMemoria();
  const s = abrir(b);
  let produtoId;
  s.atualizar((x) => {
    const pao = criarInsumo(x, { nome: 'Pão', tipo: 'contagem', unidadeCompra: 'un', estoqueMinimo: 0, qtdInicial: 10, custoUnitInicial: 1 });
    const f = criarFicha(x, { nome: 'Pão na chapa', tipo: 'produto', rendimento: 1, itens: [{ insumoId: pao.id, quantidade: 1, unidade: 'un' }] });
    produtoId = criarProduto(x, { nome: 'Pão na chapa', precoVenda: 8, fichaId: f.id }).id;
  });
  const bruto = b.getItem(CHAVE);
  const r = s.atualizar((x) => criarVenda(x, { itens: [{ produtoId, quantidade: 2 }], pagamentos: [{ forma: 'Pix', valor: 10 }, { forma: 'Dinheiro', valor: 5 }] }));
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'PAGAMENTO_INSUFICIENTE');
  assert.equal(b.getItem(CHAVE), bruto);
});

// ============================== Precisão ==============================

test('Precisão: R$ 0,10 + R$ 0,20 = R$ 0,30 e centavos arredondados de forma determinística', () => {
  assert.notEqual(0.1 + 0.2, 0.3, 'o problema existe em ponto flutuante');
  assert.equal(somaMoeda([0.1, 0.2]), 0.3);
  assert.equal(centavos(1.005), 101);
  assert.equal(centavos(2.675), 268);
  assert.equal(centavos(-1.005), -101);
  assert.equal(centavos(19.99), 1999);
  assert.equal(arredInt(2.5), 3);
  assert.equal(arredInt(-2.5), -3);
  assert.equal(reais(-0), 0);
  assert.ok(Object.is(reais(0 * -1), 0));
  assert.equal(arredMoeda(0.1 * 3), 0.3);
});

test('Precisão: vendas com centavos somam exato na venda, no financeiro e nos relatórios', () => {
  const d = dadosVazios();
  const bala = criarProduto(d, { nome: 'Bala', precoVenda: 0.1, custoManual: 0.03 });
  const chiclete = criarProduto(d, { nome: 'Chiclete', precoVenda: 0.2, custoManual: 0.05 });
  for (let k = 0; k < 10; k++) criarVenda(d, { itens: [{ produtoId: bala.id, quantidade: 1 }, { produtoId: chiclete.id, quantidade: 1 }] });
  assert.ok(d.vendas.every((v) => v.total === 0.3));
  const r = resumoVendas(d.vendas, ...TUDO);
  assert.equal(r.receita, 3);
  assert.equal(r.custo, 0.8);
  assert.equal(r.lucro, 2.2);
  assert.equal(r.ticketMedio, 0.3);
  assert.equal(calcularDRE(d, ...TUDO).vendasLiquidas, 3);
  assert.equal(fluxoCaixa(d.financeiro, ...TUDO).entradas, 3);
  assert.equal(resumoFinanceiro(d.financeiro, ...TUDO).totalReceitas, 3);
});

test('Precisão: valores grandes continuam exatos', () => {
  assert.equal(somaMoeda([9_999_999.99, 9_999_999.99, 9_999_999.99]), 29_999_999.97);
  const d = dadosVazios();
  const p = criarProduto(d, { nome: 'Evento fechado', precoVenda: 123_456.78, custoManual: 50_000 });
  const v = criarVenda(d, { itens: [{ produtoId: p.id, quantidade: 3 }], desconto: 0.01 });
  assert.equal(v.subtotal, 370_370.34);
  assert.equal(v.total, 370_370.33);
  assert.equal(centavos(v.total), 37_037_033);
});

test('Precisão: exibição em reais e planilha arredondam no centavo', () => {
  const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  assert.equal(formatarMoeda(0.1 + 0.2), brl.format(0.3));
  assert.equal(fmtMoeda(1234.5), brl.format(1234.5));
  assert.equal(fmtMoeda(-0.001), brl.format(0), 'nada de "R$ -0,00"');
  assert.match(fmtMoeda(1234.56), /1\.234,56/);
  assert.equal(moedaCSV(0.1 + 0.2), '0,30');
  assert.equal(moedaCSV(4.6 * 2), '9,20');
  assert.equal(moedaCSV(1.005), '1,01');
});

test('Precisão: quantidades físicas não são arredondadas', () => {
  const { d, blend } = cenario();
  assert.equal(paraBase(1.2345, 'kg', blend), 1234.5);
  const ficha = criarFicha(d, { nome: 'Terço', tipo: 'produto', rendimento: 3, itens: [{ insumoId: blend.id, quantidade: 1, unidade: 'kg' }] });
  const p = criarProduto(d, { nome: 'Terço', precoVenda: 10, fichaId: ficha.id });
  criarVenda(d, { itens: [{ produtoId: p.id, quantidade: 1 }] });
  const mov = d.movimentos.at(-1);
  perto(mov.quantidade, 1000 / 3);
  assert.notEqual(mov.quantidade, 333.33);
  perto(blend.estoqueAtual, 5000 - 1000 / 3);
});

// ============================== Preservação e migração ==============================

function dadosV2Antigos() {
  const d = dadosVazios();
  d.schemaVersion = 2;
  d.insumos.push({ id: 'i1', nome: 'Blend', categoria: 'Carnes', tipo: 'massa', unidadeCompra: 'kg', conteudoEmbalagem: null, estoqueMinimo: 0, estoqueAtual: 4840, custoMedio: 0.02, custoConhecido: true, ativo: true, criadoEm: '2026-11-01T12:00:00.000Z' });
  d.movimentos.push(
    { id: 'm1', insumoId: 'i1', insumoNome: 'Blend', tipo: 'compra', quantidade: 5000, delta: 5000, custoTotal: 100, custoMedioApos: 0.02, estoqueApos: 5000, em: '2026-11-01T12:00:00.000Z', descricao: 'Compra', origemId: null, estornoDe: null, estornadoPor: null, fornecedorId: null, vendaId: null, producaoId: null, negativoAutorizado: false, justificativaNegativo: '' },
    { id: 'm2', insumoId: 'i1', insumoNome: 'Blend', tipo: 'consumo_venda', quantidade: 160, delta: -160, custoTotal: 3.2, custoMedioApos: 0.02, estoqueApos: 4840, em: '2026-11-10T15:00:00.000Z', descricao: 'Venda #1 — X', origemId: 'v1', estornoDe: null, estornadoPor: null, fornecedorId: null, vendaId: 'v1', producaoId: null, negativoAutorizado: false, justificativaNegativo: '' },
  );
  d.vendas.push({ id: 'v1', numero: 1, em: '2026-11-10T15:00:00.000Z', itens: [{ produtoId: 'p1', produtoNome: 'X', quantidade: 1, precoUnitario: 25, custoUnitario: 3.2, fichaId: 'f1', rendimentoFicha: 1 }, { produtoId: 'p2', produtoNome: 'Refri', quantidade: 1, precoUnitario: 6, custoUnitario: 2.5, fichaId: null }], subtotal: 31, desconto: 1, total: 30, custoTotal: 5.7, lucro: 24.3, formaPagamento: 'Pix', observacao: '', movimentosIds: ['m2'], cancelada: false, canceladaEm: null, motivoCancelamento: '' });
  const base = { vencimento: null, fornecedorId: null, vendaId: null, cancelado: false, motivoCancelamento: '', formaPagamento: null };
  d.financeiro.push(
    { ...base, id: 'l1', tipo: 'receita', categoria: 'Vendas', descricao: 'Venda #1', valor: 30, em: '2026-11-10', pago: true, pagoEm: '2026-11-10T15:00:00.100Z', formaPagamento: 'Pix', origem: 'venda', vendaId: 'v1', criadoEm: '2026-11-10T15:00:00.100Z' },
    { ...base, id: 'l2', tipo: 'despesa', categoria: 'Gás', descricao: 'Botijão', valor: 120, em: '2026-11-05', pago: true, pagoEm: '2026-11-20T15:00:00.000Z', origem: 'manual', criadoEm: '2026-11-20T15:00:00.010Z' },
    { ...base, id: 'l3', tipo: 'despesa', categoria: 'Aluguel', descricao: 'Aluguel', valor: 900, em: '2026-11-01', pago: true, pagoEm: '2026-11-15T15:00:00.000Z', origem: 'manual', criadoEm: '2026-11-01T15:00:00.000Z' },
    { ...base, id: 'l4', tipo: 'receita', categoria: 'Empréstimo', descricao: 'Banco', valor: 5000, em: '2026-11-02', pago: true, pagoEm: '2026-11-02T15:00:00.000Z', origem: 'manual', criadoEm: '2026-11-02T15:00:00.000Z' },
    { ...base, id: 'l5', tipo: 'despesa', categoria: 'Energia', descricao: 'Luz', valor: 300, em: '2026-11-25', pago: false, pagoEm: null, origem: 'manual', criadoEm: '2026-11-25T15:00:00.000Z' },
  );
  return d;
}

test('Preservação: dados v2 abrem na v3 sem perder nem alterar nenhum registro, com cópia antes da migração', () => {
  const b = criarMemoria();
  const antigo = dadosV2Antigos();
  const raw = JSON.stringify(antigo);
  b.setItem(CHAVE, raw);
  const s = abrir(b);
  assert.equal(s.status(), 'ok');
  const d = s.obter();
  assert.equal(d.schemaVersion, VERSAO_ESQUEMA);
  assert.equal(VERSAO_ESQUEMA, 3);
  for (const c of ['insumos', 'movimentos', 'vendas', 'financeiro', 'fichas', 'produtos', 'producoes', 'fornecedores']) assert.deepEqual(d[c], antigo[c], `coleção ${c} intacta`);
  const copias = chavesCom(b, 'wburger-premigracao-v2-');
  assert.equal(copias.length, 1);
  assert.equal(b.getItem(copias[0]), raw);
  // Reabrir não migra de novo nem cria outra cópia (idempotente).
  const s2 = abrir(b);
  assert.deepEqual(s2.obter().vendas, antigo.vendas);
  assert.equal(chavesCom(b, 'wburger-premigracao-').length, 1);
  const m1 = migrar(antigo), m2 = migrar(m1.dados);
  assert.deepEqual(m2.dados, m1.dados);
  assert.deepEqual(antigo, JSON.parse(raw), 'migrar não altera o objeto de entrada');
});

test('Preservação: registros antigos são lidos com as regras novas sem serem reescritos', () => {
  const d = dadosV2Antigos();
  const copia = structuredClone(d);
  const venda = d.vendas[0];
  assert.deepEqual(pagamentosDaVenda(venda), [{ forma: 'Pix', valor: 30 }]);
  const rateado = itensComRateio(venda);
  assert.deepEqual(rateado.map((i) => i.descontoRateado), [0.81, 0.19]);
  assert.equal(somaMoeda(rateado, (i) => i.valorLiquido), 30);
  // Pago no próprio cadastro: o caixa usa a data do lançamento; marcado depois: a data em que foi marcado.
  assert.equal(pagamentosDe(d.financeiro[1])[0].em, '2026-11-05');
  assert.equal(pagamentosDe(d.financeiro[2])[0].em, '2026-11-15');
  assert.equal(pagamentosDe(d.financeiro[4]).length, 0);
  const r = calcularDRE(d, '2026-11-01', '2026-11-30');
  assert.equal(r.receitaBruta, 31);
  assert.equal(r.vendasLiquidas, 30);
  assert.equal(r.cmv, 5.7, 'CMV antigo congelado');
  assert.equal(r.foraDoResultado.emprestimosRecebidos, 5000);
  assert.equal(r.despesasOperacionais, 1320);
  assert.equal(r.resultado, reais(3000 - 570 - 132000));
  assert.ok(r.avisos.some((a) => a.codigo === 'COMPRAS_SEM_FINANCEIRO'));
  const cx = fluxoCaixa(d.financeiro, '2026-11-01', '2026-11-30');
  assert.equal(cx.entradas, 5030);
  assert.equal(cx.saidas, 1020);
  assert.equal(resumoFinanceiro(d.financeiro, '2026-11-01', '2026-11-30').pendentesPagar, 300);
  assert.deepEqual(d, copia, 'ler não altera nada');
  // Ao quitar um lançamento antigo, o pagamento antigo vira um registro explícito com a mesma data.
  registrarPagamento(d, 'l5', { valor: 300, em: '2026-12-01' });
  marcarPago(d, 'l2', true);
  assert.equal(d.financeiro[1].pagamentos, undefined, 'já quitado: continua no formato antigo');
  estornarPagamento(d, 'l3', 'legado-l3', 'Pago em duplicidade');
  assert.equal(d.financeiro[2].pagamentos[0].em, '2026-11-15');
  assert.equal(d.financeiro[2].pagamentos[0].estornado, true);
  assert.equal(d.financeiro[2].pago, false);
});

test('Preservação: migração com dado inválido não grava nada pela metade', () => {
  const b = criarMemoria();
  const antigo = dadosV2Antigos();
  antigo.vendas.push({ ...antigo.vendas[0] }); // id repetido: a validação depois da migração recusa
  const raw = JSON.stringify(antigo);
  b.setItem(CHAVE, raw);
  const s = abrir(b);
  assert.equal(s.status(), 'corrompido');
  assert.equal(b.getItem(CHAVE), raw, 'o original continua exatamente como estava');
  assert.equal(chavesCom(b, 'wburger-premigracao-').length, 0);
  assert.equal(s.atualizar((x) => x.settings.nome = 'X').ok, false);
  assert.equal(b.getItem(CHAVE), raw);
});

test('Preservação: as proteções da P0 continuam (versão nova, JSON quebrado e armazenamento cheio)', () => {
  const b = criarMemoria();
  const s = abrir(b);
  assert.equal(s.atualizar((x) => criarLancamento(x, { tipo: 'despesa', categoria: 'Gás', descricao: 'Gás', valor: 10, em: '2026-12-01' })).ok, true);
  const novo = JSON.parse(b.getItem(CHAVE)); novo.schemaVersion = VERSAO_ESQUEMA + 1;
  b.setItem(CHAVE, JSON.stringify(novo));
  const r = s.atualizar((x) => criarLancamento(x, { tipo: 'despesa', categoria: 'Gás', descricao: 'Outro', valor: 10, em: '2026-12-01' }));
  assert.equal(r.codigo, 'VERSAO_NOVA');
  assert.equal(JSON.parse(b.getItem(CHAVE)).financeiro.length, 1);
  const b2 = criarMemoria(); const s2 = abrir(b2);
  s2.atualizar((x) => criarLancamento(x, { tipo: 'despesa', categoria: 'Gás', descricao: 'Gás', valor: 10, em: '2026-12-01' }));
  b2.setItem(CHAVE, '{quebrado');
  assert.equal(s2.atualizar((x) => x.settings.nome = 'Y').codigo, 'CORROMPIDO');
  assert.equal(b2.getItem(CHAVE), '{quebrado');
});

test('Integridade pela store: compra, pagamento parcial, venda dividida, cancelamentos e produção mantêm tudo coerente', () => {
  const b = criarMemoria();
  const s = abrir(b);
  const ids = {};
  assert.equal(s.atualizar((x) => {
    const carne = criarInsumo(x, { nome: 'Carne', tipo: 'massa', unidadeCompra: 'g', estoqueMinimo: 0 });
    const pao = criarInsumo(x, { nome: 'Pão', tipo: 'contagem', unidadeCompra: 'un', estoqueMinimo: 0 });
    ids.carne = carne.id; ids.pao = pao.id;
    ids.compra = registrarCompra(x, { insumoId: carne.id, quantidade: 4000, valorTotal: 160, situacao: 'parcial', valorPago: 60, forma: 'Pix' }).lancamento.id;
    registrarCompra(x, { insumoId: pao.id, quantidade: 40, valorTotal: 48, situacao: 'pago', forma: 'Dinheiro' });
    const f = criarFicha(x, { nome: 'Burger', tipo: 'produto', rendimento: 1, itens: [{ insumoId: carne.id, quantidade: 150, unidade: 'g' }, { insumoId: pao.id, quantidade: 1, unidade: 'un' }] });
    ids.burger = criarProduto(x, { nome: 'Burger', precoVenda: 29.9, fichaId: f.id }).id;
  }).ok, true);
  let v1, v2;
  assert.equal(s.atualizar((x) => { v1 = criarVenda(x, { itens: [{ produtoId: ids.burger, quantidade: 3 }], descontoPercentual: 10, pagamentos: [{ forma: 'Pix', valor: 50 }, { forma: 'Dinheiro', valor: 30.73, recebido: 50 }] }); }).ok, true);
  assert.equal(s.atualizar((x) => { v2 = criarVenda(x, { itens: [{ produtoId: ids.burger, quantidade: 1 }], formaPagamento: 'Cartão de débito' }); }).ok, true);
  assert.equal(s.atualizar((x) => registrarPagamento(x, ids.compra, { valor: 100, forma: 'Pix' })).ok, true);
  assert.equal(s.atualizar((x) => cancelarVenda(x, v2.id, 'Erro')).ok, true);
  const d = s.obter();
  assert.equal(v1.total, 80.73);
  assert.equal(v1.troco, 19.27);
  conferirEstoque(d);
  const dre = calcularDRE(d, ...TUDO);
  assert.equal(dre.vendasLiquidas, 80.73);
  assert.equal(dre.descontos, 8.97);
  perto(dre.cmv, arredMoeda(d.vendas[0].custoTotal));
  assert.equal(dre.despesasOperacionais, 0);
  assert.deepEqual(dre.avisos, []);
  const cx = fluxoCaixa(d.financeiro, ...TUDO);
  assert.equal(cx.entradas, 80.73);
  assert.equal(cx.saidas, 208, '60 + 100 da carne + 48 do pão');
  assert.equal(resumoFinanceiro(d.financeiro, ...TUDO).pendentesPagar, 0);
  // Recarregar não muda nada.
  assert.deepEqual(abrir(b).obter().financeiro, d.financeiro);
  assert.equal(obrigacaoDaCompra(d, d.movimentos.find((m) => m.tipo === 'compra')).id, ids.compra);
  assert.equal(hoje().length, 10);
});
