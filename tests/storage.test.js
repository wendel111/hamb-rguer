import test from 'node:test';
import assert from 'node:assert/strict';
import { criarStore, criarMemoria, CHAVE, VERSAO_ESQUEMA, dadosVazios } from '../js/storage.js';
import { uid } from '../js/utils.js';

const abrir = (b = criarMemoria()) => { const s = criarStore(b); s.carregar(); return s; };
const chavesCom = (b, p) => Array.from({ length: b.length }, (_, i) => b.key(i)).filter((k) => k.startsWith(p));
const addInsumo = (s, id = 'a1') => s.atualizar((d) => { d.insumos.push({ id, nome: 'Blend' }); }, 'Teste');

test('primeira abertura: dados vazios, sem nada fictício', () => {
  const s = abrir();
  assert.equal(s.status(), 'novo');
  for (const c of ['insumos', 'fichas', 'produtos', 'movimentos', 'vendas', 'fornecedores', 'financeiro']) assert.equal(s.obter()[c].length, 0);
});

test('persistência: o que foi salvo continua após recarregar', () => {
  const b = criarMemoria();
  const r = abrir(b).atualizar((d) => { d.settings.nome = 'Minha Burger'; }, 'Renomeou');
  assert.equal(r.ok, true);
  const s2 = abrir(b);
  assert.equal(s2.status(), 'ok');
  assert.equal(s2.obter().settings.nome, 'Minha Burger');
  assert.equal(s2.obter().revision, 1);
});

test('identificadores: 2000 ids gerados, todos diferentes', () => {
  assert.equal(new Set(Array.from({ length: 2000 }, uid)).size, 2000);
});

test('dado corrompido (JSON quebrado): original preservado, cópia criada, gravação bloqueada', () => {
  const b = criarMemoria(); b.setItem(CHAVE, '{quebrado');
  const s = abrir(b);
  assert.equal(s.status(), 'corrompido');
  assert.equal(b.getItem(CHAVE), '{quebrado');
  const cp = chavesCom(b, 'wburger-corrompido-');
  assert.equal(cp.length, 1);
  assert.equal(b.getItem(cp[0]), '{quebrado');
  assert.equal(s.atualizar((d) => { d.settings.nome = 'X'; }).ok, false);
});

test('estrutura inválida (lista trocada por texto): entra em recuperação', () => {
  const b = criarMemoria();
  const base = abrir(criarMemoria()).obter();
  b.setItem(CHAVE, JSON.stringify({ ...base, insumos: 'texto' }));
  assert.equal(abrir(b).status(), 'corrompido');
});

test('versão futura: não abre, não altera o arquivo', () => {
  const b = criarMemoria(); const raw = JSON.stringify({ schemaVersion: 99 }); b.setItem(CHAVE, raw);
  const s = abrir(b);
  assert.equal(s.status(), 'corrompido');
  assert.match(s.erro(), /mais nova/);
  assert.equal(b.getItem(CHAVE), raw);
});

test('migração v0 → versão atual: completa campos, mantém o nome e guarda cópia antes', () => {
  const b = criarMemoria(); const raw = JSON.stringify({ settings: { nome: 'Casa do Burger' } }); b.setItem(CHAVE, raw);
  const s = abrir(b);
  assert.equal(s.status(), 'ok');
  assert.equal(s.obter().schemaVersion, VERSAO_ESQUEMA);
  assert.equal(s.obter().settings.nome, 'Casa do Burger');
  assert.deepEqual(s.obter().insumos, []);
  const cp = chavesCom(b, 'wburger-premigracao-v0-');
  assert.equal(cp.length, 1);
  assert.equal(b.getItem(cp[0]), raw);
});

test('migração v1 → v2: acrescenta produções e meta de CMV sem perder dados', () => {
  const b = criarMemoria();
  const v1 = dadosVazios();
  v1.schemaVersion = 1;
  delete v1.producoes;
  v1.settings = { nome: 'Antiga', tema: 'claro', ultimoBackup: null };
  v1.insumos.push({ id: 'i1', nome: 'Pão' });
  b.setItem(CHAVE, JSON.stringify(v1));
  const s = abrir(b);
  assert.equal(s.status(), 'ok');
  assert.equal(s.obter().schemaVersion, VERSAO_ESQUEMA);
  assert.equal(s.obter().settings.nome, 'Antiga');
  assert.equal(s.obter().settings.metaCMV, 35);
  assert.deepEqual(s.obter().producoes, []);
  assert.equal(s.obter().insumos[0].id, 'i1');
  assert.equal(chavesCom(b, 'wburger-premigracao-v1-').length, 1);
});

test('backup: exportar e importar em outro aparelho devolve os mesmos dados', () => {
  const a = abrir(); addInsumo(a);
  const texto = a.exportar();
  const b = criarMemoria(); const s2 = abrir(b);
  const an = s2.analisarBackup(texto);
  assert.equal(an.ok, true);
  assert.equal(an.resumo.insumos, 1);
  assert.equal(s2.restaurar(an).ok, true);
  assert.equal(abrir(b).obter().insumos[0].id, 'a1');
});

test('backup inválido é recusado (não-JSON, outro app, sem dados, dados quebrados)', () => {
  const s = abrir();
  assert.equal(s.analisarBackup('isso não é json').ok, false);
  assert.equal(s.analisarBackup(JSON.stringify({ app: 'outro', formato: 1, dados: {} })).ok, false);
  assert.equal(s.analisarBackup(JSON.stringify({ app: 'wburger', formato: 1 })).ok, false);
  const ruim = JSON.parse(s.exportar()); ruim.dados.vendas = 'x';
  assert.equal(s.analisarBackup(JSON.stringify(ruim)).ok, false);
});

test('restaurar guarda uma cópia dos dados atuais antes de substituir', () => {
  const b = criarMemoria(); const s = abrir(b); addInsumo(s, 'velho');
  const outro = abrir(); addInsumo(outro, 'novo');
  const r = s.restaurar(s.analisarBackup(outro.exportar()));
  assert.equal(r.ok, true);
  assert.equal(s.obter().insumos[0].id, 'novo');
  const cp = chavesCom(b, 'wburger-antes-restauracao-');
  assert.equal(cp.length, 1);
  assert.equal(JSON.parse(b.getItem(cp[0])).insumos[0].id, 'velho');
});

test('duas abas abertas: uma não apaga a alteração da outra', () => {
  const b = criarMemoria(); const s1 = abrir(b), s2 = abrir(b);
  s1.atualizar((d) => { d.settings.nome = 'Aba 1'; });
  s2.atualizar((d) => { d.insumos.push({ id: 'z', nome: 'Pão' }); });
  const f = abrir(b).obter();
  assert.equal(f.settings.nome, 'Aba 1');
  assert.equal(f.insumos.length, 1);
  assert.equal(f.revision, 2);
});

test('armazenamento cheio: devolve erro claro e não perde o que já estava salvo', () => {
  const b = criarMemoria(); const s = abrir(b);
  s.atualizar((d) => { d.settings.nome = 'Antes'; });
  const set = b.setItem; b.setItem = () => { throw new Error('QuotaExceededError'); };
  const r = s.atualizar((d) => { d.settings.nome = 'Depois'; });
  b.setItem = set;
  assert.equal(r.ok, false);
  assert.match(r.erro, /cheio/);
  assert.equal(s.obter().settings.nome, 'Antes');
  assert.equal(abrir(b).obter().settings.nome, 'Antes');
});

test('validação antes de salvar: nome vazio e id repetido são recusados e nada é gravado', () => {
  const b = criarMemoria(); const s = abrir(b); addInsumo(s);
  const antes = b.getItem(CHAVE);
  assert.equal(s.atualizar((d) => { d.settings.nome = '  '; }).ok, false);
  assert.equal(s.atualizar((d) => { d.insumos.push({ id: 'a1' }); }).ok, false);
  assert.equal(b.getItem(CHAVE), antes);
});

test('recuperação: recomeçar do zero mantém a cópia dos dados com problema', () => {
  const b = criarMemoria(); b.setItem(CHAVE, '{quebrado');
  const s = abrir(b);
  assert.equal(s.iniciarVazio().ok, true);
  assert.equal(s.status(), 'ok');
  assert.equal(chavesCom(b, 'wburger-corrompido-').length, 1);
  assert.equal(abrir(b).status(), 'ok');
});

test('diagnóstico: lista as chaves do app e soma o espaço usado', () => {
  const b = criarMemoria(); const s = abrir(b); addInsumo(s);
  b.setItem('outro-app', 'x');
  const d = s.diagnostico();
  assert.equal(d.chaves.length, 1);
  assert.ok(d.total > 0);
  assert.equal(d.schemaVersion, VERSAO_ESQUEMA);
});
