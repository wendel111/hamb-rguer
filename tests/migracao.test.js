// Dados no Supabase — lado do app: tradução dos registros, store remota, importação, conciliação e retorno.
// O banco aqui é um simulador (tests/apoio/banco-falso.mjs). O banco real é testado por supabase/tests/dados_teste.sql.
import test from 'node:test';
import assert from 'node:assert/strict';
import { criarStore, criarMemoria, dadosVazios, CHAVE } from '../js/storage.js';
import { paraLinha, paraRegistro, canonico, idBanco, ehUuid, COLECOES_BANCO } from '../js/dados/mapa.js';
import { criarStoreRemota, diferencas, montarDados } from '../js/dados/store-remota.js';
import { analisar, conciliar, fotografia, compararFotografias, compararRegistros, validarBackup, copiaCompleta } from '../js/dados/importador.js';
import { voltarAoLocal } from '../js/modules/migration.js';
import { podeAcessar } from '../js/auth/permissoes.js';
import { criarInsumo, registrarPerda } from '../js/calculations/inventory.js';
import { criarProduto, criarFicha } from '../js/calculations/recipes.js';
import { criarVenda } from '../js/calculations/sales.js';
import { criarLancamento, registrarPagamento } from '../js/calculations/finance.js';
import { criarBancoFalso } from './apoio/banco-falso.mjs';
import { roteiro } from './apoio/roteiro.mjs';
import { dadosAntigos } from './apoio/antigos.mjs';

const operar = (store) => async (desc, fn) => {
  let res;
  const r = await store.atualizar((d) => { res = fn(d); }, desc);
  assert.equal(r.ok, true, `${desc}: ${r.erro}`);
  return res;
};
const local = (storage = criarMemoria()) => { const s = criarStore(storage); s.carregar(); return s; };
async function remota(banco, opcoes = {}) {
  const s = criarStoreRemota({ api: banco.api, esperas: [0, 0, 0], ...opcoes });
  const r = await s.carregar();
  assert.equal(r.status, 'ok', r.erro);
  return s;
}
// Dois aparelhos geram ids diferentes; para comparar execuções separadas, tiramos a parte indexada por id.
const semInsumos = (f) => { const c = structuredClone(f); delete c.estoque.insumos; return c; };

// ============================== tradução dos registros ==============================

test('mapa: ida e volta de uma operação completa não muda nenhum valor', async () => {
  const s = local();
  await roteiro(operar(s));
  const d = s.obter();
  for (const c of COLECOES_BANCO) for (const x of d[c]) {
    const volta = paraRegistro(c, JSON.parse(JSON.stringify(paraLinha(c, x))));
    assert.equal(canonico(c, volta), canonico(c, x), `${c} ${x.id}`);
  }
  const v = d.vendas[0], vv = paraRegistro('vendas', JSON.parse(JSON.stringify(paraLinha('vendas', v))));
  assert.deepEqual(vv.itens, v.itens);
  assert.deepEqual(vv.pagamentos, v.pagamentos);
  assert.equal(vv.em, v.em);
});

test('mapa: registros antigos continuam antigos (nenhum pagamento, rateio ou data inventados)', () => {
  const d = dadosAntigos();
  const v = paraRegistro('vendas', paraLinha('vendas', d.vendas[0]));
  assert.equal('pagamentos' in v, false);
  assert.equal('valorLiquido' in v.itens[0], false);
  assert.equal('rendimentoFicha' in v.itens[0], false);
  assert.deepEqual(v.campoEstranho, { a: 1 }, 'campo desconhecido preservado');
  const l = paraRegistro('financeiro', paraLinha('financeiro', d.financeiro[1]));
  assert.equal('pagamentos' in l, false);
  assert.equal(l.valor, 99.999);
  assert.equal(l.em, '2026-09-11');
  assert.equal(l.pagoEm, '2026-09-15T12:00:00.000Z');
  const m = paraRegistro('movimentos', paraLinha('movimentos', d.movimentos[0]));
  assert.equal('classificacaoPerda' in m, false);
  assert.equal('lancamentoId' in m, false);
});

test('mapa: id antigo vira sempre o mesmo UUID; UUID não muda; sem colisão em 20 mil ids', () => {
  assert.equal(idBanco('id-abc'), idBanco('id-abc'));
  assert.ok(ehUuid(idBanco('id-abc')));
  const u = '3f2b8c1e-1111-4222-8333-444455556666';
  assert.equal(idBanco(u), u);
  assert.equal(new Set(Array.from({ length: 20000 }, (_, i) => idBanco('id-' + i.toString(36)))).size, 20000);
});

test('mapa: número inválido ou data inválida são recusados, nunca corrigidos', () => {
  const d = dadosAntigos();
  assert.throws(() => paraLinha('vendas', { ...d.vendas[0], total: '18' }));
  assert.throws(() => paraLinha('financeiro', { ...d.financeiro[0], em: 'ontem' }));
});

// ============================== store remota ==============================

test('store remota: a semana inteira dá os mesmos relatórios que a store local', async () => {
  const a = local(), banco = criarBancoFalso(), b = await remota(banco);
  await roteiro(operar(a));
  await roteiro(operar(b));
  assert.deepEqual(compararFotografias(semInsumos(fotografia(a.obter())), semInsumos(fotografia(b.obter()))), []);
  // E o que outro aparelho lê do banco é igual ao que está na memória de quem gravou.
  const outro = await remota(banco);
  assert.deepEqual(compararFotografias(fotografia(b.obter()), fotografia(outro.obter())), []);
  for (const c of COLECOES_BANCO) assert.deepEqual(outro.obter()[c].map((x) => canonico(c, x)), b.obter()[c].map((x) => canonico(c, x)), c);
  assert.equal(outro.obter().settings.metaCMV, 32.5);
});

test('store remota: envia só o que mudou', async () => {
  const banco = criarBancoFalso(), s = await remota(banco), f = operar(s);
  const novo = (nome) => (d) => criarInsumo(d, { nome, tipo: 'massa', unidadeCompra: 'kg', estoqueMinimo: 0, qtdInicial: 1, custoUnitInicial: 10 });
  const ins = await f('a', novo('A'));
  await f('b', novo('B'));
  await f('perda', (d) => registrarPerda(d, { insumoId: ins.id, quantidade: 10, motivo: 'outro' }));
  const m = banco.b.chamadas.at(-1).mudancas;
  assert.deepEqual(Object.keys(m).sort(), ['insumos', 'movimentos_estoque']);
  assert.equal(m.insumos.length, 1);
  assert.equal(m.movimentos_estoque.length, 1);
});

test('store remota: erro de regra não chega ao banco e não muda a memória', async () => {
  const banco = criarBancoFalso(), s = await remota(banco);
  const ins = await operar(s)('a', (d) => criarInsumo(d, { nome: 'A', tipo: 'massa', unidadeCompra: 'kg', estoqueMinimo: 0, qtdInicial: 1, custoUnitInicial: 10 }));
  const n = banco.b.chamadas.length, antes = JSON.stringify(s.obter());
  const r = await s.atualizar((d) => registrarPerda(d, { insumoId: ins.id, quantidade: 5000, motivo: 'outro' }), 'x');
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'ESTOQUE_INSUFICIENTE');
  assert.equal(banco.b.chamadas.length, n);
  assert.equal(JSON.stringify(s.obter()), antes);
});

test('simultâneo: dois caixas vendem ao mesmo tempo; as duas vendas entram, números e estoque corretos', async () => {
  const banco = criarBancoFalso(), a = await remota(banco), f = operar(a);
  const ins = await f('i', (d) => criarInsumo(d, { nome: 'Carne', tipo: 'massa', unidadeCompra: 'kg', estoqueMinimo: 0, qtdInicial: 1, custoUnitInicial: 30 }));
  const ficha = await f('f', (d) => criarFicha(d, { nome: 'X', tipo: 'produto', rendimento: 1, itens: [{ insumoId: ins.id, quantidade: 200, unidade: 'g' }] }));
  const p = await f('p', (d) => criarProduto(d, { nome: 'X', precoVenda: 20, fichaId: ficha.id }));
  const b = await remota(banco);
  const vender = (s, chave) => s.atualizar((d) => criarVenda(d, { itens: [{ produtoId: p.id, quantidade: 1 }], formaPagamento: 'Pix', chave }), 'Venda');
  const rs = await Promise.all([vender(a, 'caixa-a-1'), vender(b, 'caixa-b-1')]);
  assert.ok(rs.every((r) => r.ok), JSON.stringify(rs.map((r) => r.erro)));
  await a.sincronizar();
  await b.sincronizar();
  for (const s of [a, b]) {
    assert.deepEqual(s.obter().vendas.map((v) => v.numero), [1, 2]);
    assert.equal(s.obter().insumos[0].estoqueAtual, 600);
  }
  // Sobram 3 porções: com 4 pedidos alternados, o último é recusado por falta de estoque.
  const r2 = [await vender(a, 'caixa-a-2'), await vender(b, 'caixa-b-2'), await vender(a, 'caixa-a-3'), await vender(b, 'caixa-b-3')];
  assert.deepEqual(r2.map((r) => r.ok), [true, true, true, false]);
  assert.equal(r2[3].codigo, 'ESTOQUE_INSUFICIENTE');
});

test('clique duplo: a segunda chamada é recusada enquanto a primeira grava', async () => {
  const banco = criarBancoFalso(), s = await remota(banco);
  const criar = () => s.atualizar((d) => criarLancamento(d, { tipo: 'despesa', descricao: 'Gás', valor: 100, em: '2026-12-01' }), 'Gás');
  const [r1, r2] = await Promise.all([criar(), criar()]);
  assert.equal(r1.ok, true);
  assert.equal(r2.codigo, 'OCUPADO');
  assert.equal(s.obter().financeiro.length, 1);
});

test('queda de conexão: resposta perdida é reenviada com a mesma chave e não duplica', async () => {
  const banco = criarBancoFalso(), s = await remota(banco);
  banco.b.falhas.push('depois', 'antes');
  const r = await s.atualizar((d) => criarLancamento(d, { tipo: 'despesa', descricao: 'Gás', valor: 100, em: '2026-12-01' }), 'Gás');
  assert.equal(r.ok, true, r.erro);
  assert.equal(banco.b.tabelas.lancamentos.size, 1);
  assert.equal(s.obter().financeiro.length, 1);
});

test('queda longa: o app não diz que salvou, confere depois e não deixa repetir às cegas', async () => {
  const banco = criarBancoFalso(), s = await remota(banco);
  const gas = (d) => criarLancamento(d, { tipo: 'despesa', descricao: 'Gás', valor: 100, em: '2026-12-01' });
  const foraDoAr = (sim) => { banco.b.foraDoAr = sim; };
  // Gravou, mas a resposta se perdeu e a rede caiu de vez.
  const aplicar = banco.api.aplicar;
  banco.api.aplicar = async (op) => { const r = await aplicar(op); foraDoAr(true); await aplicar(op); return r; };
  const r = await s.atualizar(gas, 'Gás');
  banco.api.aplicar = aplicar;
  assert.equal(r.codigo, 'SEM_CONFIRMACAO', JSON.stringify(r));
  assert.equal(s.obter().financeiro.length, 0);
  foraDoAr(false);
  const r2 = await s.atualizar(gas, 'Gás');
  assert.equal(r2.codigo, 'ANTERIOR_GRAVADA');
  assert.equal(s.obter().financeiro.length, 1);
  assert.equal(banco.b.tabelas.lancamentos.size, 1);
  // Agora a queda acontece antes de chegar ao banco: a conferência libera e a repetição grava uma vez.
  foraDoAr(true);
  const r3 = await s.atualizar(gas, 'Gás');
  assert.equal(r3.ok, false);
  foraDoAr(false);
  const p = await s.conferirPendencia();
  if (p) assert.equal(p.gravada, false);
  assert.equal((await s.atualizar(gas, 'Gás')).ok, true);
  assert.equal(banco.b.tabelas.lancamentos.size, 2);
});

test('sem conexão ao abrir: não abre vazio nem cai no modo local', async () => {
  const banco = criarBancoFalso();
  banco.b.foraDoAr = true;
  const s = criarStoreRemota({ api: banco.api });
  assert.notEqual((await s.carregar()).status, 'ok');
  assert.equal((await s.atualizar(() => {}, 'x')).ok, false);
});

test('outro aparelho: a sincronização traz novidades e atualiza registros sem duplicar', async () => {
  const banco = criarBancoFalso(), a = await remota(banco);
  let avisos = 0;
  const b = await remota(banco, { aoMudar: () => { avisos++; } });
  const l = await operar(a)('conta', (d) => criarLancamento(d, { tipo: 'despesa', descricao: 'Luz', valor: 100, em: '2026-12-01' }));
  const s1 = await b.sincronizar();
  assert.equal(s1.ok, true);
  assert.equal(s1.mudou, true);
  await operar(a)('pago', (d) => registrarPagamento(d, l.id, { valor: 40, em: '2026-12-02' }));
  await b.sincronizar();
  assert.equal(b.obter().financeiro.length, 1);
  assert.equal(b.obter().financeiro[0].pagamentos.length, 1);
  assert.equal(avisos, 2);
  assert.equal((await b.sincronizar()).mudou, false);
});

test('empresa voltou ao modo local: gravação remota é recusada e o app é avisado', async () => {
  const banco = criarBancoFalso();
  let fonte = null;
  const s = await remota(banco, { aoMudarFonte: (f) => { fonte = f; } });
  banco.b.cfg.fonte = 'local';
  const r = await s.atualizar((d) => criarLancamento(d, { tipo: 'despesa', descricao: 'Gás', valor: 1, em: '2026-12-01' }), 'x');
  assert.equal(r.codigo, 'FONTE');
  assert.equal(fonte, 'local');
  assert.equal(banco.b.tabelas.lancamentos.size, 0);
});

test('nenhuma operação pode apagar registro', () => {
  const d = dadosAntigos(), x = structuredClone(d);
  x.vendas.pop();
  assert.throws(() => diferencas(d, x));
});

test('no Supabase, restaurar arquivo por cima de todos não é permitido; exportar mantém o formato', async () => {
  const banco = criarBancoFalso(), s = await remota(banco);
  await roteiro(operar(s));
  assert.equal(s.restaurar({ ok: true, dados: dadosVazios() }).ok, false);
  const v = validarBackup(s.exportar(), s.obter());
  assert.equal(v.ok, true, v.erro);
  assert.equal(v.resumo.vendas, 5);
});

// ============================== importação e conciliação ==============================

async function importar(banco, dados, atualizar = false) {
  const an = analisar(dados);
  const r = await banco.api.importar({ origem: 'teste', dados: an.carga, atualizar });
  const c = conciliar(dados, montarDados(await banco.api.carregar(-1), 'X'), an.rejeitados);
  await banco.api.conciliar({ importacao: r.importacao, aprovada: c.aprovada });
  return { an, r, c };
}

test('backup: é restaurável e a cópia completa não leva a sessão de login', async () => {
  const mem = criarMemoria(), s = local(mem);
  await roteiro(operar(s));
  mem.setItem('sb-wburger-auth', 'TOKEN-SECRETO');
  assert.equal(validarBackup(s.exportar(), s.obter()).ok, true);
  assert.equal(validarBackup(s.exportar(), dadosVazios()).ok, false, 'detecta backup diferente dos dados');
  const copia = copiaCompleta(mem);
  assert.equal(copia.includes('TOKEN-SECRETO'), false);
  assert.equal(JSON.parse(copia).chaves[CHAVE], mem.getItem(CHAVE));
});

const CENARIOS = [
  ['semana completa', async () => { const s = local(); await roteiro(operar(s)); return s.obter(); }],
  ['registros antigos', async () => dadosAntigos()],
];
for (const [nome, criar] of CENARIOS) {
  test(`importação (${nome}): concilia sem nenhuma diferença e reimportar não duplica`, async () => {
    const d = await criar(), original = JSON.stringify(d), banco = criarBancoFalso({ fonte: 'local' });
    const { an, r, c } = await importar(banco, d);
    assert.deepEqual(an.rejeitados, []);
    assert.equal(c.aprovada, true, JSON.stringify(c.diferencasFinanceiras.slice(0, 3)) + JSON.stringify(c.registros) + c.logAusente + c.configOk);
    assert.ok(c.indicadores.every((i) => i.ok));
    assert.equal(r.contagens.vendas.inseridos, d.vendas.length);
    const n = Object.values(banco.b.tabelas).map((t) => t.size), rev = banco.b.revisao;
    const deNovo = await importar(banco, d);
    assert.ok(Object.values(deNovo.r.contagens).every((x) => x.inseridos === 0 && x.atualizados === 0));
    assert.deepEqual(Object.values(banco.b.tabelas).map((t) => t.size), n);
    assert.equal(banco.b.revisao, rev);
    assert.equal(deNovo.c.aprovada, true);
    assert.equal(JSON.stringify(d), original, 'a origem não é alterada');
  });
}

test('importação: compra antiga não vira conta a pagar e é avisada', async () => {
  const { an } = await importar(criarBancoFalso({ fonte: 'local' }), dadosAntigos());
  for (const cod of ['COMPRA_SEM_OBRIGACAO', 'LANCAMENTO_ANTIGO', 'FRACAO_CENTAVO', 'IDS_CONVERTIDOS']) assert.ok(an.avisos.some((a) => a.codigo === cod), cod);
  assert.equal(an.carga.lancamentos.length, 2);
});

test('importação: registro inconsistente é rejeitado com motivo, junto de quem depende dele, e bloqueia o corte', async () => {
  const d = dadosAntigos();
  d.insumos[0].tipo = 'litros';
  d.fornecedores.push({ id: 'ok-1', nome: 'Bom', contato: '', telefone: '', email: '', observacoes: '', ativo: true, criadoEm: '2026-09-01T10:00:00.000Z' });
  const banco = criarBancoFalso({ fonte: 'local' });
  const { an, c } = await importar(banco, d);
  const de = (col) => an.rejeitados.filter((r) => r.colecao === col).length;
  assert.deepEqual(['insumos', 'movimentos', 'fichas', 'produtos', 'vendas'].map(de), [1, 2, 1, 1, 1], JSON.stringify(an.rejeitados));
  assert.equal(an.contagens.fornecedores.aceitos, 1);
  assert.equal(c.aprovada, false);
  await assert.rejects(banco.api.definirFonte('supabase'), /conciliada/);
});

test('análise: venda repetida pela chave de envio, saldo divergente e venda sem recebimento são apontados', () => {
  const d = dadosAntigos();
  d.vendas[0].chave = 'k-1';
  d.vendas.push({ ...d.vendas[0], id: 'id-v2', numero: 2, movimentosIds: [] });
  d.insumos[0].estoqueAtual = 1;
  d.financeiro.shift();
  const an = analisar(d);
  assert.ok(an.rejeitados.some((r) => /mesma chave/.test(r.motivo)));
  for (const cod of ['ESTOQUE_DIVERGENTE', 'VENDA_SEM_LANCAMENTO']) assert.ok(an.avisos.some((a) => a.codigo === cod), cod);
});

test('conciliação: percebe um centavo de diferença, registro a mais e registro faltando', async () => {
  const s = local();
  await roteiro(operar(s));
  const d = s.obter();
  const mudar = (fn) => { const x = structuredClone(d); fn(x); return conciliar(d, x); };
  const c1 = mudar((x) => { x.vendas[0].total += 0.01; });
  assert.equal(c1.aprovada, false);
  assert.equal(c1.registros.vendas.diferentes.length, 1);
  const c2 = mudar((x) => { x.financeiro.find((l) => l.descricao === 'Botijão P13').valor += 0.01; });
  assert.ok(c2.diferencasFinanceiras.length);
  assert.equal(mudar((x) => { x.movimentos.pop(); }).registros.movimentos.ausentes.length, 1);
  assert.equal(mudar((x) => { x.fornecedores.push({ ...x.fornecedores[0], id: 'zz' }); }).registros.fornecedores.sobrando.length, 1);
  assert.equal(mudar(() => {}).aprovada, true);
});

// ============================== corte e retorno ==============================

test('ciclo completo: importar, ativar, operar, voltar ao local e migrar de novo sem perder nada', async () => {
  const mem = criarMemoria(), s = local(mem);
  await roteiro(operar(s));
  const antesDoCorte = mem.getItem(CHAVE);
  const banco = criarBancoFalso({ fonte: 'local' });
  assert.equal((await importar(banco, s.obter())).c.aprovada, true);
  await banco.api.definirFonte('supabase');
  const r = await remota(banco);
  await operar(r)('Conta nova', (d) => criarLancamento(d, { tipo: 'despesa', descricao: 'Água', valor: 77.7, em: '2026-12-11' }));
  assert.equal(mem.getItem(CHAVE), antesDoCorte, 'o localStorage não é tocado enquanto o Supabase está ativo');

  let baixado = null;
  const volta = await voltarAoLocal({ store: r, api: banco.api, storage: mem, baixar: (t) => { baixado = t; } });
  assert.ok(baixado);
  assert.equal(banco.b.cfg.fonte, 'local');
  assert.deepEqual(compararFotografias(fotografia(r.obter()), fotografia(volta.obter())), []);
  const valores = Array.from({ length: mem.length }, (_, i) => mem.key(i)).filter((k) => k !== CHAVE).map((k) => mem.getItem(k));
  assert.ok(valores.includes(antesDoCorte), 'a versão anterior ao retorno continua guardada');

  // Trabalha no local e migra de novo: registro editado exige "substituir"; sem isso, a conciliação acusa.
  const local2 = local(mem);
  const conta = local2.obter().financeiro.find((l) => l.descricao === 'Água');
  await operar(local2)('Paga água em parte', (d) => registrarPagamento(d, conta.id, { valor: 20, em: '2026-12-12' }));
  const previa = compararRegistros(local2.obter(), montarDados(await banco.api.carregar(-1), 'X'));
  assert.equal(previa.financeiro.diferentes.length, 1);
  assert.equal((await importar(banco, local2.obter())).c.aprovada, false);
  const c2 = (await importar(banco, local2.obter(), true)).c;
  assert.equal(c2.aprovada, true, JSON.stringify(c2.registros) + c2.logAusente + c2.configOk);
  await banco.api.definirFonte('supabase');
  assert.equal((await remota(banco)).obter().financeiro.find((l) => l.descricao === 'Água').pagamentos.length, 1);
});

test('retorno ao local: venda feita em outro aparelho durante a cópia não fica para trás', async () => {
  const banco = criarBancoFalso(), r = await remota(banco), outro = await remota(banco), mem = criarMemoria();
  const conta = (n) => (d) => criarLancamento(d, { tipo: 'despesa', descricao: n, valor: 10, em: '2026-12-11' });
  await operar(r)('x', conta('Primeira'));
  // O outro aparelho grava exatamente entre a cópia e a troca de modo.
  const api = { ...banco.api, definirFonte: async (...a) => { await operar(outro)('y', conta('No meio do retorno')); return banco.api.definirFonte(...a); } };
  await assert.rejects(voltarAoLocal({ store: r, api, storage: mem, baixar: () => {} }), /Outro aparelho gravou/);
  assert.equal(banco.b.cfg.fonte, 'supabase', 'a empresa continua no Supabase');
  // Tentando de novo, depois de atualizar, a gravação do outro aparelho vem junto.
  assert.equal((await r.sincronizar()).ok, true);
  const volta = await voltarAoLocal({ store: r, api: banco.api, storage: mem, baixar: () => {} });
  assert.deepEqual(volta.obter().financeiro.map((l) => l.descricao), ['Primeira', 'No meio do retorno']);
  assert.equal(banco.b.cfg.fonte, 'local');
});

test('conferência do servidor: baixa fora da ficha, recebimento cancelado sozinho e item extra são recusados e nada muda', async () => {
  const banco = criarBancoFalso(), r = await remota(banco);
  const rot = await roteiro(operar(r));
  const antes = JSON.stringify(await banco.api.carregar(-1));
  const enviar = (mud) => banco.api.aplicar({ chave: 'ataque-' + Math.random(), revisao: banco.b.revisao, descricao: 'x', mudancas: mud });
  const copia = structuredClone(r.obter());
  criarVenda(copia, { itens: [{ produtoId: rot.pX.id, quantidade: 1 }], formaPagamento: 'Pix', chave: 'venda-ataque' });
  const { mudancas } = diferencas(r.obter(), copia);
  const meia = structuredClone(mudancas);
  meia.movimentos_estoque[0].quantidade /= 2;
  await assert.rejects(enviar(meia), /ficha técnica/);
  const semPreco = structuredClone(mudancas);
  semPreco.vendas[0].itens[0].preco_unitario = null;
  await assert.rejects(enviar(semPreco), /preço ou custo/);
  const receb = [...banco.b.tabelas.lancamentos.values()].find((l) => l.venda_id === rot.v1.id);
  await assert.rejects(enviar({ lancamentos: [{ ...receb, cancelado: true }] }), /cancelado sozinho/);
  const v1 = banco.b.tabelas.vendas.get(rot.v1.id);
  await assert.rejects(enviar({ vendas: [{ ...v1, itens: [...v1.itens, v1.itens[0]] }] }), /novos itens/);
  const semData = (t) => t.replace(/"em":"[^"]*"/g, '');
  assert.equal(semData(JSON.stringify(await banco.api.carregar(-1))), semData(antes), 'nenhuma tentativa deixou rastro');
  assert.equal((await enviar(mudancas)).ok, true, 'a venda correta continua aceita');
});

test('retorno ao local falha sem espaço no navegador: a empresa continua no Supabase', async () => {
  const banco = criarBancoFalso(), r = await remota(banco);
  await operar(r)('x', (d) => criarLancamento(d, { tipo: 'despesa', descricao: 'Água', valor: 1, em: '2026-12-11' }));
  const mem = criarMemoria();
  mem.setItem = () => { const e = new Error('cheio'); e.name = 'QuotaExceededError'; throw e; };
  await assert.rejects(voltarAoLocal({ store: r, api: banco.api, storage: mem, baixar: () => {} }));
  assert.equal(banco.b.cfg.fonte, 'supabase');
});

test('permissões: só o owner abre a migração', () => {
  assert.equal(podeAcessar('owner', 'migracao'), true);
  for (const p of ['gerente', 'estoque', 'caixa']) assert.equal(podeAcessar(p, 'migracao'), false);
});
