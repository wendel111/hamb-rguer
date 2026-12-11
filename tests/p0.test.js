// Testes de regressão da Fase P0 (auditoria de 10/12/2026): B1, B2, B3, B8, B9, B10 e armazenamento cheio.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dadosVazios, criarStore, criarMemoria, CHAVE, VERSAO_ESQUEMA, medirCapacidade, hashTexto } from '../js/storage.js';
import { criarInsumo, registrarMovimento, estornar } from '../js/calculations/inventory.js';
import { criarFicha, criarProduto, produzir, cancelarProducao } from '../js/calculations/recipes.js';
import { criarVenda, cancelarVenda } from '../js/calculations/sales.js';
import { diagnosticoRendimento } from '../js/calculations/diagnostics.js';
import { uid } from '../js/utils.js';

const perto = (a, b, msg = '') => assert.ok(Math.abs(a - b) < 1e-9, `${msg} esperado ${b}, obtido ${a}`);
const abrir = (b) => { const s = criarStore(b); s.carregar(); return s; };
const chavesCom = (b, p) => { const r = []; for (let i = 0; i < b.length; i++) { const k = b.key(i); if (k.startsWith(p)) r.push(k); } return r; };

// Saldo de cada insumo = soma das movimentações (o histórico explica o estoque).
function conferirRazao(d) {
  for (const i of d.insumos) {
    const soma = d.movimentos.filter((m) => m.insumoId === i.id).reduce((a, m) => a + m.delta, 0);
    perto(i.estoqueAtual, soma, `razão de ${i.nome}:`);
  }
}
// O CMV congelado da venda é igual ao valor das saídas de estoque que ela gerou (itens com ficha e custo conhecido).
const valorMovsVenda = (d, v) => d.movimentos.filter((m) => m.vendaId === v.id && m.tipo === 'consumo_venda').reduce((a, m) => a + m.custoTotal, 0);

// localStorage com limite (como nos navegadores). Cada navegador tem um limite diferente.
function memoriaLimitada(limite, criarErro = () => Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError', code: 22 })) {
  const m = criarMemoria();
  const set = m.setItem;
  const total = () => { let t = 0; for (let i = 0; i < m.length; i++) { const k = m.key(i); t += k.length + m.getItem(k).length; } return t; };
  m.setItem = (k, v) => {
    const atual = m.getItem(k);
    const novo = total() - (atual == null ? 0 : k.length + atual.length) + k.length + String(v).length;
    if (novo > limite) throw criarErro();
    set(k, v);
  };
  return m;
}

// ---------------------------------------------------------------- B1: rendimento
function cenarioB1(rendimento, itens) {
  const d = dadosVazios();
  const blend = criarInsumo(d, { nome: 'Blend', tipo: 'massa', unidadeCompra: 'kg', estoqueMinimo: 0, qtdInicial: 10, custoUnitInicial: 40 });
  const molho = criarInsumo(d, { nome: 'Molho', tipo: 'volume', unidadeCompra: 'L', estoqueMinimo: 0, qtdInicial: 5, custoUnitInicial: 20 });
  const pao = criarInsumo(d, { nome: 'Pão', tipo: 'contagem', unidadeCompra: 'un', estoqueMinimo: 0, qtdInicial: 100, custoUnitInicial: 1.5 });
  const ins = { blend, molho, pao };
  const ficha = criarFicha(d, { nome: 'Burger', tipo: 'produto', rendimento, itens: itens.map(([k, q, u]) => ({ insumoId: ins[k].id, quantidade: q, unidade: u })) });
  const produto = criarProduto(d, { nome: 'Burger', precoVenda: 30, fichaId: ficha.id });
  return { d, ...ins, ficha, produto };
}

test('B1 rendimento 1: comportamento anterior preservado (baixa a ficha inteira por unidade)', () => {
  const { d, blend, pao, produto } = cenarioB1(1, [['blend', 160, 'g'], ['pao', 1, 'un']]);
  const v = criarVenda(d, { itens: [{ produtoId: produto.id, quantidade: 1 }] });
  assert.equal(blend.estoqueAtual, 10000 - 160);
  assert.equal(pao.estoqueAtual, 99);
  perto(v.custoTotal, 160 * 0.04 + 1.5);
  perto(v.custoTotal, valorMovsVenda(d, v));
  assert.equal(v.itens[0].rendimentoFicha, 1);
  conferirRazao(d);
});

test('B1 rendimento 2: cada unidade consome metade da receita', () => {
  const { d, blend, produto } = cenarioB1(2, [['blend', 300, 'g']]);
  const v = criarVenda(d, { itens: [{ produtoId: produto.id, quantidade: 1 }] });
  assert.equal(blend.estoqueAtual, 10000 - 150);
  perto(v.custoTotal, 150 * 0.04);
  perto(v.custoTotal, valorMovsVenda(d, v));
  conferirRazao(d);
});

test('B1 rendimento 10 (exemplo da auditoria): 1.000 g ÷ 10 porções = 100 g por venda', () => {
  const { d, blend, produto } = cenarioB1(10, [['blend', 1000, 'g']]);
  const v = criarVenda(d, { itens: [{ produtoId: produto.id, quantidade: 1 }] });
  assert.equal(blend.estoqueAtual, 10000 - 100);
  assert.equal(d.movimentos.find((m) => m.vendaId === v.id).quantidade, 100);
  perto(v.custoTotal, 4);
  perto(valorMovsVenda(d, v), 4, 'antes da correção o movimento valia R$ 40:');
  conferirRazao(d);
});

test('B1 várias unidades e várias linhas do carrinho do mesmo produto', () => {
  const { d, blend, produto } = cenarioB1(10, [['blend', 1000, 'g']]);
  const v = criarVenda(d, { itens: [{ produtoId: produto.id, quantidade: 2 }, { produtoId: produto.id, quantidade: 1 }] });
  assert.equal(blend.estoqueAtual, 10000 - 300);
  perto(v.custoTotal, 12);
  perto(v.custoTotal, valorMovsVenda(d, v));
  conferirRazao(d);
});

test('B1 unidades diferentes na mesma ficha (kg, L, un) são convertidas antes de dividir', () => {
  const { d, blend, molho, pao, produto } = cenarioB1(10, [['blend', 1, 'kg'], ['molho', 0.5, 'L'], ['pao', 10, 'un']]);
  const v = criarVenda(d, { itens: [{ produtoId: produto.id, quantidade: 3 }] });
  perto(blend.estoqueAtual, 10000 - 300);
  perto(molho.estoqueAtual, 5000 - 150);
  perto(pao.estoqueAtual, 100 - 3);
  perto(v.custoTotal, 300 * 0.04 + 150 * 0.02 + 3 * 1.5);
  perto(v.custoTotal, valorMovsVenda(d, v));
  conferirRazao(d);
});

test('B1 rendimento inválido (zero, negativo, vazio) nunca divide por zero: a venda é recusada', () => {
  for (const ruim of [0, -2, undefined, NaN]) {
    const { d, ficha, produto, blend } = cenarioB1(10, [['blend', 1000, 'g']]);
    ficha.rendimento = ruim; // dado antigo/corrompido: criarFicha já não aceita
    const antes = JSON.stringify(d);
    assert.throws(() => criarVenda(d, { itens: [{ produtoId: produto.id, quantidade: 1 }] }), (e) => e.code === 'RENDIMENTO_INVALIDO');
    assert.equal(blend.estoqueAtual, 10000);
    assert.ok(Number.isFinite(blend.estoqueAtual));
    assert.equal(antes.length > 0, true);
  }
});

test('B1 rendimento inválido via store: nada é gravado', () => {
  const b = criarMemoria(); const s = abrir(b);
  let pid;
  s.atualizar((d) => {
    const i = criarInsumo(d, { nome: 'Blend', tipo: 'massa', unidadeCompra: 'g', estoqueMinimo: 0, qtdInicial: 1000, custoUnitInicial: 0.04 });
    const f = criarFicha(d, { nome: 'B', tipo: 'produto', rendimento: 5, itens: [{ insumoId: i.id, quantidade: 500, unidade: 'g' }] });
    f.rendimento = 0;
    pid = criarProduto(d, { nome: 'B', precoVenda: 10, fichaId: f.id }).id;
  });
  const antes = b.getItem(CHAVE);
  const r = s.atualizar((d) => criarVenda(d, { itens: [{ produtoId: pid, quantidade: 1 }] }));
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'RENDIMENTO_INVALIDO');
  assert.equal(b.getItem(CHAVE), antes);
});

test('B1 preparo intermediário: produção do molho e venda com rendimento usam o custo do preparo', () => {
  const d = dadosVazios();
  const tomate = criarInsumo(d, { nome: 'Tomate', tipo: 'massa', unidadeCompra: 'kg', estoqueMinimo: 0, qtdInicial: 4, custoUnitInicial: 10 });
  const prep = criarFicha(d, { nome: 'Molho da casa', tipo: 'preparo', tipoMedida: 'volume', unidadeRendimento: 'L', rendimento: 1, itens: [{ insumoId: tomate.id, quantidade: 2, unidade: 'kg' }] });
  produzir(d, { fichaId: prep.id, lotes: 1 }); // 1 L de molho por R$ 20 → R$ 0,02/ml
  const molho = d.insumos.find((i) => i.id === prep.insumoProduzidoId);
  assert.equal(molho.estoqueAtual, 1000);
  perto(molho.custoMedio, 0.02);
  const ficha = criarFicha(d, { nome: 'Porção com molho', tipo: 'produto', rendimento: 4, itens: [{ insumoId: molho.id, quantidade: 200, unidade: 'ml' }] });
  const p = criarProduto(d, { nome: 'Porção', precoVenda: 12, fichaId: ficha.id });
  const v = criarVenda(d, { itens: [{ produtoId: p.id, quantidade: 2 }] });
  assert.equal(molho.estoqueAtual, 1000 - 100);
  perto(v.custoTotal, 100 * 0.02);
  perto(v.custoTotal, valorMovsVenda(d, v));
  conferirRazao(d);
});

test('B1 cancelar venda com rendimento devolve exatamente o que foi baixado', () => {
  const { d, blend, produto } = cenarioB1(10, [['blend', 1000, 'g']]);
  const v = criarVenda(d, { itens: [{ produtoId: produto.id, quantidade: 3 }] });
  cancelarVenda(d, v.id, 'cliente desistiu');
  assert.equal(blend.estoqueAtual, 10000);
  conferirRazao(d);
});

// Reproduz uma venda feita pela versão antiga: a ficha estava com rendimento 1 na baixa e o item não guarda rendimento.
function vendaLegada(d, produto, ficha, quantidade) {
  const real = ficha.rendimento;
  ficha.rendimento = 1;
  const v = criarVenda(d, { itens: [{ produtoId: produto.id, quantidade }] });
  ficha.rendimento = real;
  for (const i of v.itens) delete i.rendimentoFicha;
  return v;
}

test('B1 diagnóstico: encontra fichas, vendas, período e movimentos afetados sem alterar nada', () => {
  const { d, blend, ficha, produto } = cenarioB1(10, [['blend', 1000, 'g']]);
  const v1 = vendaLegada(d, produto, ficha, 1); // baixou 1000 g; deveria 100 g
  const v2 = vendaLegada(d, produto, ficha, 2); // baixou 2000 g; deveria 200 g
  const v3 = vendaLegada(d, produto, ficha, 1);
  cancelarVenda(d, v3.id, 'teste'); // cancelada: devolveu tudo, não conta
  const nova = criarVenda(d, { itens: [{ produtoId: produto.id, quantidade: 1 }] }); // já corrigida
  const antes = JSON.stringify(d);

  const r = diagnosticoRendimento(d);
  assert.equal(JSON.stringify(d), antes, 'o diagnóstico não pode alterar os dados');
  assert.deepEqual(r.fichasAfetadas.map((f) => f.id), [ficha.id]);
  assert.deepEqual(r.vendas.map((v) => v.vendaId).sort(), [v1.id, v2.id].sort());
  assert.ok(!r.vendas.some((v) => v.vendaId === nova.id));
  assert.equal(r.canceladasIgnoradas, 1);
  assert.equal(r.porInsumo.length, 1);
  perto(r.porInsumo[0].excesso, 900 + 1800);
  perto(r.porInsumo[0].valorExcesso, (900 + 1800) * 0.04);
  assert.equal(r.totalMovimentos, 2);
  assert.equal(r.porInsumo[0].movimentosIds.length, 2);
  assert.ok(r.periodo && r.periodo.de <= r.periodo.ate);
  // O saldo atual ficou 2.700 g abaixo do correto: é o que o inventário físico deve confirmar.
  assert.equal(blend.estoqueAtual, 10000 - 1000 - 2000 - 100);
});

test('B1 diagnóstico: sem fichas com rendimento ≠ 1, nada a corrigir', () => {
  const { d, produto } = cenarioB1(1, [['blend', 160, 'g']]);
  criarVenda(d, { itens: [{ produtoId: produto.id, quantidade: 5 }] });
  const r = diagnosticoRendimento(d);
  assert.equal(r.fichasAfetadas.length, 0);
  assert.equal(r.vendas.length, 0);
  assert.equal(r.periodo, null);
});

// ---------------------------------------------------------------- B2: estorno isolado bloqueado
test('B2 movimento de venda não pode ser estornado sozinho; a venda continua íntegra', () => {
  const { d, blend, produto } = cenarioB1(1, [['blend', 160, 'g']]);
  const v = criarVenda(d, { itens: [{ produtoId: produto.id, quantidade: 3 }] });
  const antes = JSON.stringify(d);
  assert.throws(() => estornar(d, v.movimentosIds[0], 'erro qualquer'), (e) => e.code === 'VINCULADO_VENDA' && /venda #1/.test(e.message) && /cancele a venda/.test(e.message));
  assert.equal(JSON.stringify(d), antes);
  assert.equal(blend.estoqueAtual, 10000 - 480);
  // O caminho correto continua funcionando
  cancelarVenda(d, v.id, 'errei');
  assert.equal(blend.estoqueAtual, 10000);
  conferirRazao(d);
});

test('B2 movimentos de produção (consumo e entrada) não podem ser estornados sozinhos', () => {
  const d = dadosVazios();
  const t = criarInsumo(d, { nome: 'Tomate', tipo: 'volume', unidadeCompra: 'L', estoqueMinimo: 0, qtdInicial: 2, custoUnitInicial: 10 });
  const f = criarFicha(d, { nome: 'Molho', tipo: 'preparo', tipoMedida: 'volume', unidadeRendimento: 'ml', rendimento: 500, itens: [{ insumoId: t.id, quantidade: 1000, unidade: 'ml' }] });
  const pr = produzir(d, { fichaId: f.id, lotes: 1 });
  for (const id of pr.movimentosIds) {
    assert.throws(() => estornar(d, id, 'x'), (e) => e.code === 'VINCULADO_PRODUCAO' && /cancele a produção/.test(e.message));
  }
  assert.ok(!d.movimentos.some((m) => m.estornadoPor));
});

test('B2 compras, perdas e ajustes continuam estornáveis', () => {
  const d = dadosVazios();
  const i = criarInsumo(d, { nome: 'Queijo', tipo: 'massa', unidadeCompra: 'g', estoqueMinimo: 0 });
  const c = registrarMovimento(d, { insumoId: i.id, tipo: 'compra', quantidade: 1000, custoTotal: 50 });
  const p = registrarMovimento(d, { insumoId: i.id, tipo: 'perda', quantidade: 100 });
  estornar(d, p.id, 'contagem errada');
  estornar(d, c.id, 'nota errada');
  assert.equal(i.estoqueAtual, 0);
  conferirRazao(d);
});

// ---------------------------------------------------------------- B3: cancelar produção
function cenarioProducao() {
  const d = dadosVazios();
  const tomate = criarInsumo(d, { nome: 'Tomate', tipo: 'massa', unidadeCompra: 'g', estoqueMinimo: 0, qtdInicial: 3000, custoUnitInicial: 0.01 });
  const azeite = criarInsumo(d, { nome: 'Azeite', tipo: 'volume', unidadeCompra: 'ml', estoqueMinimo: 0, qtdInicial: 500, custoUnitInicial: 0.05 });
  const f = criarFicha(d, { nome: 'Molho', tipo: 'preparo', tipoMedida: 'volume', unidadeRendimento: 'ml', rendimento: 1000,
    itens: [{ insumoId: tomate.id, quantidade: 1000, unidade: 'g' }, { insumoId: azeite.id, quantidade: 100, unidade: 'ml' }] });
  const molho = d.insumos.find((i) => i.id === f.insumoProduzidoId);
  return { d, tomate, azeite, f, molho };
}

test('B3 cancelarProducao reverte consumo e entrada, registra estornos, motivo e status', () => {
  const { d, tomate, azeite, f, molho } = cenarioProducao();
  const pr = produzir(d, { fichaId: f.id, lotes: 2 });
  assert.equal(tomate.estoqueAtual, 1000);
  assert.equal(molho.estoqueAtual, 2000);
  const qtdMovs = d.movimentos.length;
  const c = cancelarProducao(d, pr.id, 'lote queimou');
  assert.equal(tomate.estoqueAtual, 3000);
  assert.equal(azeite.estoqueAtual, 500);
  assert.equal(molho.estoqueAtual, 0);
  assert.equal(c.cancelada, true);
  assert.equal(c.motivoCancelamento, 'lote queimou');
  assert.ok(c.canceladaEm);
  assert.equal(c.estornosIds.length, pr.movimentosIds.length);
  assert.equal(d.movimentos.length, qtdMovs + pr.movimentosIds.length, 'originais preservados + um estorno para cada');
  for (const id of pr.movimentosIds) assert.ok(d.movimentos.find((m) => m.id === id).estornadoPor);
  assert.ok(d.movimentos.filter((m) => m.tipo === 'estorno').every((m) => m.producaoId === pr.id && /lote queimou/.test(m.descricao)));
  conferirRazao(d);
});

test('B3 cancelamento duplicado é recusado e não cria novos estornos', () => {
  const { d, f } = cenarioProducao();
  const pr = produzir(d, { fichaId: f.id, lotes: 1 });
  cancelarProducao(d, pr.id, 'erro');
  const n = d.movimentos.length;
  assert.throws(() => cancelarProducao(d, pr.id, 'de novo'), (e) => e.code === 'JA_CANCELADA');
  assert.equal(d.movimentos.length, n);
  assert.throws(() => cancelarProducao(d, 'nao-existe', 'x'), /não encontrada/);
});

test('B3 motivo é obrigatório', () => {
  const { d, f } = cenarioProducao();
  const pr = produzir(d, { fichaId: f.id, lotes: 1 });
  assert.throws(() => cancelarProducao(d, pr.id, '   '), /motivo/);
  assert.equal(d.producoes[0].cancelada, false);
});

test('B3 atômico: se o preparo já foi usado, nada é cancelado pela metade (via store)', () => {
  const b = criarMemoria(); const s = abrir(b);
  let prId;
  s.atualizar((d) => {
    const t = criarInsumo(d, { nome: 'Tomate', tipo: 'massa', unidadeCompra: 'g', estoqueMinimo: 0, qtdInicial: 2000, custoUnitInicial: 0.01 });
    const f = criarFicha(d, { nome: 'Molho', tipo: 'preparo', tipoMedida: 'massa', unidadeRendimento: 'g', rendimento: 1000, itens: [{ insumoId: t.id, quantidade: 1000, unidade: 'g' }] });
    prId = produzir(d, { fichaId: f.id, lotes: 1 }).id;
    registrarMovimento(d, { insumoId: f.insumoProduzidoId, tipo: 'perda', quantidade: 600 }); // preparo já usado
  });
  const antes = b.getItem(CHAVE);
  const r = s.atualizar((d) => cancelarProducao(d, prId, 'errei'));
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'ESTOQUE_INSUFICIENTE');
  assert.equal(b.getItem(CHAVE), antes, 'nenhum estorno parcial foi gravado');
  assert.equal(s.obter().producoes[0].cancelada, false);
  // Com autorização e justificativa, cancela tudo
  const r2 = s.atualizar((d) => cancelarProducao(d, prId, 'errei', { permitirNegativo: true, justificativaNegativo: 'preparo já consumido, ajustar no inventário' }));
  assert.equal(r2.ok, true);
  const d = s.obter();
  assert.equal(d.producoes[0].cancelada, true);
  assert.equal(d.insumos.find((i) => i.nome === 'Tomate').estoqueAtual, 2000);
  assert.equal(d.insumos.find((i) => i.nome === 'Molho').estoqueAtual, -600);
  assert.ok(d.movimentos.some((m) => m.tipo === 'estorno' && m.negativoAutorizado));
  conferirRazao(d);
});

test('B3 produção com entrada já estornada antes da correção: cancela o restante sem duplicar', () => {
  const { d, tomate, f, molho } = cenarioProducao();
  const pr = produzir(d, { fichaId: f.id, lotes: 1 });
  const entrada = d.movimentos.find((m) => m.tipo === 'producao');
  estornar(d, entrada.id, 'legado', { viaCancelamento: true }); // simula o estorno isolado feito pela versão antiga
  cancelarProducao(d, pr.id, 'corrigir legado');
  assert.equal(tomate.estoqueAtual, 3000);
  assert.equal(molho.estoqueAtual, 0);
  assert.equal(d.movimentos.filter((m) => m.estornoDe === entrada.id).length, 1);
  conferirRazao(d);
});

// ---------------------------------------------------------------- B8: versão mais nova em outra aba
function dadosDeVersaoNova(b, mexer = () => {}) {
  const novo = JSON.parse(b.getItem(CHAVE));
  novo.schemaVersion = VERSAO_ESQUEMA + 1;
  novo.vendas.push({ id: 'venda-da-versao-nova', numero: 99 });
  mexer(novo);
  b.setItem(CHAVE, JSON.stringify(novo));
  return b.getItem(CHAVE);
}

test('B8 aba antiga não grava sobre dados de versão mais nova (duas abas)', () => {
  const b = criarMemoria();
  const abaAntiga = abrir(b);
  abaAntiga.atualizar((d) => { d.settings.nome = 'Aba antiga'; });
  const bruto = dadosDeVersaoNova(b); // aba nova salvou com esquema mais novo
  const r = abaAntiga.atualizar((d) => { d.settings.metaCMV = 30; });
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'VERSAO_NOVA');
  assert.match(r.erro, /Recarregue/);
  assert.equal(b.getItem(CHAVE), bruto, 'dados da versão nova intactos');
  assert.equal(abaAntiga.status(), 'desatualizado');
  assert.equal(abaAntiga.versaoFutura(), true);
  // Continua recusando, sem migração regressiva
  assert.equal(abaAntiga.atualizar((d) => { d.settings.nome = 'X'; }).ok, false);
  assert.equal(abaAntiga.restaurar(abaAntiga.analisarBackup(abaAntiga.exportar())).ok, false);
  assert.equal(b.getItem(CHAVE), bruto);
  assert.equal(chavesCom(b, 'wburger-corrompido-').length, 0, 'versão nova não é tratada como corrompida');
});

test('B8 abrir dados de versão mais nova: não recomeça do zero nem restaura por cima', () => {
  const b = criarMemoria(); abrir(b).atualizar((d) => { d.settings.nome = 'Base'; });
  const bruto = dadosDeVersaoNova(b);
  const s = abrir(b);
  assert.equal(s.versaoFutura(), true);
  assert.equal(s.iniciarVazio().ok, false);
  assert.equal(s.atualizar(() => {}).ok, false);
  assert.equal(b.getItem(CHAVE), bruto);
  assert.equal(chavesCom(b, 'wburger-').filter((k) => k !== CHAVE).length, 0, 'nenhuma cópia desnecessária');
});

test('B8 dados de versão mais antiga (outra aba antiga) continuam sendo migrados normalmente', () => {
  const b = criarMemoria(); const s = abrir(b);
  s.atualizar((d) => { d.settings.nome = 'Atual'; });
  const v1 = JSON.parse(b.getItem(CHAVE)); v1.schemaVersion = 1; delete v1.producoes; b.setItem(CHAVE, JSON.stringify(v1));
  const r = s.atualizar((d) => { d.settings.metaCMV = 31; });
  assert.equal(r.ok, true);
  assert.equal(JSON.parse(b.getItem(CHAVE)).schemaVersion, VERSAO_ESQUEMA);
});

// ---------------------------------------------------------------- B9: corrupção na releitura
test('B9 releitura com JSON quebrado: interrompe, preserva cópia, entra em recuperação e não sobrescreve', () => {
  const b = criarMemoria(); const s = abrir(b);
  s.atualizar((d) => { d.settings.nome = 'Bom'; });
  b.setItem(CHAVE, '{"quebrado":');
  const r = s.atualizar((d) => { d.settings.nome = 'Novo'; });
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'CORROMPIDO');
  assert.match(r.erro, /recuperação/);
  assert.equal(b.getItem(CHAVE), '{"quebrado":', 'nada foi gravado por cima');
  const cp = chavesCom(b, 'wburger-corrompido-');
  assert.equal(cp.length, 1);
  assert.equal(b.getItem(cp[0]), '{"quebrado":');
  assert.equal(s.status(), 'corrompido');
  // A última versão válida desta aba pode ser baixada e restaurada
  assert.equal(s.memoriaValida(), true);
  const a = s.analisarBackup(s.exportar());
  assert.equal(a.ok, true);
  assert.equal(a.nome, 'Bom');
  assert.equal(s.restaurar(a).ok, true);
  assert.equal(abrir(b).obter().settings.nome, 'Bom');
  assert.equal(chavesCom(b, 'wburger-corrompido-').length, 1, 'a cópia do dado quebrado continua guardada');
});

test('B9 releitura com estrutura inválida também interrompe sem sobrescrever', () => {
  const b = criarMemoria(); const s = abrir(b);
  s.atualizar((d) => { d.settings.nome = 'Bom'; });
  const ruim = JSON.stringify({ ...JSON.parse(b.getItem(CHAVE)), vendas: 'texto' });
  b.setItem(CHAVE, ruim);
  const r = s.atualizar((d) => { d.settings.nome = 'Novo'; });
  assert.equal(r.ok, false);
  assert.equal(b.getItem(CHAVE), ruim);
  assert.equal(s.status(), 'corrompido');
});

test('B9 falha ao ler o armazenamento antes de gravar: nada é salvo', () => {
  const b = criarMemoria(); const s = abrir(b);
  s.atualizar((d) => { d.settings.nome = 'Bom'; });
  const antes = b.getItem(CHAVE);
  const get = b.getItem; b.getItem = () => { throw new Error('acesso negado'); };
  const r = s.atualizar((d) => { d.settings.nome = 'Novo'; });
  b.getItem = get;
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'LEITURA');
  assert.equal(b.getItem(CHAVE), antes);
});

// ---------------------------------------------------------------- B10: cópias sem duplicar
test('B10 recarregar várias vezes o mesmo dado corrompido gera uma única cópia', () => {
  const b = criarMemoria(); b.setItem(CHAVE, '{quebrado');
  for (let i = 0; i < 5; i++) assert.equal(abrir(b).status(), 'corrompido');
  const cp = chavesCom(b, 'wburger-corrompido-');
  assert.equal(cp.length, 1);
  assert.ok(cp[0].endsWith('-' + hashTexto('{quebrado')), 'a chave identifica o conteúdo pelo hash');
  assert.equal(b.getItem(cp[0]), '{quebrado');
});

test('B10 conteúdos diferentes geram cópias diferentes e nenhuma cópia é apagada', () => {
  const b = criarMemoria();
  b.setItem(CHAVE, '{quebrado-1'); abrir(b); abrir(b);
  b.setItem(CHAVE, '{quebrado-2'); abrir(b); abrir(b);
  const cp = chavesCom(b, 'wburger-corrompido-');
  assert.equal(cp.length, 2);
  assert.deepEqual(cp.map((k) => b.getItem(k)).sort(), ['{quebrado-1', '{quebrado-2']);
});

test('B10 cópia antiga (formato sem hash) com o mesmo conteúdo também não é duplicada', () => {
  const b = criarMemoria();
  b.setItem('wburger-corrompido-1700000000000-ab12', '{quebrado');
  b.setItem(CHAVE, '{quebrado');
  abrir(b);
  assert.equal(chavesCom(b, 'wburger-corrompido-').length, 1);
});

test('B10 recuperação após recargas: recomeçar e restaurar mantêm uma cópia íntegra do dado com problema', () => {
  const b = criarMemoria(); b.setItem(CHAVE, '{quebrado');
  abrir(b); abrir(b);
  const s = abrir(b);
  assert.equal(s.iniciarVazio().ok, true);
  const cp = chavesCom(b, 'wburger-corrompido-');
  assert.equal(cp.length, 1);
  assert.equal(b.getItem(cp[0]), '{quebrado');
  assert.equal(abrir(b).status(), 'ok');
});

test('B10 restaurar duas vezes com os mesmos dados atuais não duplica a cópia de segurança', () => {
  const b = criarMemoria(); const s = abrir(b);
  s.atualizar((d) => { d.settings.nome = 'Atual'; });
  const atual = b.getItem(CHAVE);
  const outro = abrir(criarMemoria()); outro.atualizar((d) => { d.settings.nome = 'Backup'; });
  const a = s.analisarBackup(outro.exportar());
  b.setItem(CHAVE, atual); s.carregar(); s.restaurar(a);
  b.setItem(CHAVE, atual); s.carregar(); s.restaurar(a);
  assert.equal(chavesCom(b, 'wburger-antes-restauracao-').length, 1);
});

// ---------------------------------------------------------------- Armazenamento cheio
test('capacidade: medida no próprio navegador, sem limite fixo, e a chave de teste é removida', () => {
  for (const limite of [150_000, 400_000]) {
    const b = memoriaLimitada(limite);
    const s = abrir(b);
    s.atualizar((d) => { d.settings.nome = 'Medindo'; });
    const r = medirCapacidade(b);
    assert.ok(r.limite <= limite && r.limite > limite - 5000, `limite ${limite}: medido ${r.limite}`);
    assert.equal(b.getItem('wburger-sonda'), null);
    const c = s.medirCapacidade();
    assert.equal(c.fonte, 'medido');
    assert.equal(c.nivel, 'ok');
  }
});

test('capacidade: aviso preventivo perto do limite e bloqueio quando não há margem segura', () => {
  const b = memoriaLimitada(40_000);
  const s = abrir(b);
  s.atualizar((d) => { d.vendas.push({ id: 'v1', numero: 1 }); });
  s.medirCapacidade();
  const r1 = s.atualizar((d) => { d.log.push({ id: uid(), descricao: 'x'.repeat(28_000) }); });
  assert.equal(r1.ok, true);
  assert.equal(s.capacidade().nivel, 'alerta');
  const antes = b.getItem(CHAVE);
  const r2 = s.atualizar((d) => { d.log.push({ id: uid(), descricao: 'y'.repeat(6_000) }); });
  assert.equal(r2.ok, false);
  assert.equal(r2.codigo, 'ARMAZENAMENTO_CHEIO');
  assert.match(r2.erro, /nada foi salvo/);
  assert.equal(b.getItem(CHAVE), antes, 'dados anteriores preservados');
  assert.equal(s.obter().vendas.length, 1, 'nada é apagado para liberar espaço');
  assert.equal(abrir(b).obter().log.length, 1);
});

test('capacidade: gravação que diminui os dados continua permitida mesmo no limite', () => {
  const b = memoriaLimitada(40_000);
  const s = abrir(b);
  s.atualizar((d) => { d.settings.nome = 'Nome bem comprido ' + 'z'.repeat(37_000); });
  s.medirCapacidade();
  assert.equal(s.capacidade().nivel, 'critico');
  assert.equal(s.atualizar((d) => { d.settings.nome = 'Curto'; }).ok, true);
});

test('capacidade: erro de quota no estilo Firefox é tratado e o limite observado passa a valer', () => {
  const erroFirefox = () => Object.assign(new Error('Persistent storage maximum size reached'), { name: 'NS_ERROR_DOM_QUOTA_REACHED', code: 1014 });
  const b = memoriaLimitada(20_000, erroFirefox);
  const s = abrir(b);
  s.atualizar((d) => { d.settings.nome = 'Antes'; });
  const antes = b.getItem(CHAVE);
  const r = s.atualizar((d) => { d.log.push({ id: uid(), descricao: 'x'.repeat(25_000) }); });
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'ARMAZENAMENTO_CHEIO');
  assert.match(r.erro, /cheio/);
  assert.equal(b.getItem(CHAVE), antes);
  assert.equal(s.obter().settings.nome, 'Antes', 'a memória não registra o que não foi salvo');
  assert.equal(s.capacidade().fonte, 'observado');
});

test('capacidade: se o navegador não confirmar a gravação, a operação não é dada como salva', () => {
  const b = criarMemoria(); const s = abrir(b);
  s.atualizar((d) => { d.settings.nome = 'Antes'; });
  const set = b.setItem; b.setItem = () => {}; // descarta em silêncio
  const r = s.atualizar((d) => { d.settings.nome = 'Depois'; });
  b.setItem = set;
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'NAO_CONFIRMADO');
  assert.equal(s.obter().settings.nome, 'Antes');
});

// ---------------------------------------------------------------- Integridade geral pela store
test('integridade: vendas, produção e cancelamentos pela store mantêm razão, vínculos e idempotência', () => {
  const b = criarMemoria(); const s = abrir(b);
  let ids = {};
  s.atualizar((d) => {
    const blend = criarInsumo(d, { nome: 'Blend', tipo: 'massa', unidadeCompra: 'kg', estoqueMinimo: 0, qtdInicial: 5, custoUnitInicial: 40 });
    const tomate = criarInsumo(d, { nome: 'Tomate', tipo: 'massa', unidadeCompra: 'g', estoqueMinimo: 0, qtdInicial: 2000, custoUnitInicial: 0.01 });
    const prep = criarFicha(d, { nome: 'Molho', tipo: 'preparo', tipoMedida: 'massa', unidadeRendimento: 'g', rendimento: 1000, itens: [{ insumoId: tomate.id, quantidade: 1000, unidade: 'g' }] });
    const ficha = criarFicha(d, { nome: 'Burger', tipo: 'produto', rendimento: 10, itens: [{ insumoId: blend.id, quantidade: 1, unidade: 'kg' }, { insumoId: prep.insumoProduzidoId, quantidade: 300, unidade: 'g' }] });
    ids = { prep: prep.id, produto: criarProduto(d, { nome: 'Burger', precoVenda: 30, fichaId: ficha.id }).id };
  });
  assert.equal(s.atualizar((d) => { ids.producao = produzir(d, { fichaId: ids.prep, lotes: 1 }).id; }).ok, true);
  assert.equal(s.atualizar((d) => { ids.venda = criarVenda(d, { itens: [{ produtoId: ids.produto, quantidade: 4 }] }).id; }).ok, true);
  let d = s.obter();
  const venda = d.vendas[0];
  assert.deepEqual(d.movimentos.filter((m) => m.vendaId === venda.id && m.tipo === 'consumo_venda').map((m) => m.id).sort(), [...venda.movimentosIds].sort());
  assert.deepEqual(d.movimentos.filter((m) => m.producaoId === ids.producao).map((m) => m.id).sort(), [...d.producoes[0].movimentosIds].sort());
  perto(venda.custoTotal, valorMovsVenda(d, venda));
  assert.equal(d.insumos.find((i) => i.nome === 'Blend').estoqueAtual, 5000 - 400);
  assert.equal(d.insumos.find((i) => i.nome === 'Molho').estoqueAtual, 1000 - 120);
  conferirRazao(d);

  assert.equal(s.atualizar((x) => cancelarVenda(x, ids.venda, 'teste')).ok, true);
  const r = s.atualizar((x) => cancelarVenda(x, ids.venda, 'de novo'));
  assert.equal(r.ok, false, 'cancelamento de venda é idempotente');
  assert.equal(s.atualizar((x) => cancelarProducao(x, ids.producao, 'teste')).ok, true);
  assert.equal(s.atualizar((x) => cancelarProducao(x, ids.producao, 'de novo')).ok, false);
  d = abrir(b).obter(); // recarregado do armazenamento
  assert.equal(d.insumos.find((i) => i.nome === 'Blend').estoqueAtual, 5000);
  assert.equal(d.insumos.find((i) => i.nome === 'Tomate').estoqueAtual, 2000);
  assert.equal(d.insumos.find((i) => i.nome === 'Molho').estoqueAtual, 0);
  const vinculados = d.movimentos.filter((m) => m.tipo !== 'estorno' && (m.vendaId || m.producaoId));
  assert.equal(vinculados.length, 2 + 2, 'originais preservados: venda (blend e molho) e produção (consumo do tomate e entrada do molho)');
  assert.ok(vinculados.every((m) => m.estornadoPor), 'cada original foi estornado exatamente pela operação de cancelamento');
  assert.ok(d.movimentos.filter((m) => m.tipo === 'estoque_inicial').every((m) => !m.estornadoPor));
  conferirRazao(d);
});
