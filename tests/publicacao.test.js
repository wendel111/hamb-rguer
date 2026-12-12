// Publicação: o site só pode levar os arquivos do app e a chave pública.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { montarSite, ITENS } from '../scripts/montar-site.mjs';

const boa = { url: 'https://projeto-ficticio.supabase.co', anonKey: 'sb_publishable_ficticia' };
const pasta = (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-site-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return path.join(d, 'site');
};

test('publicação: leva só o app e a configuração recebida', (t) => {
  const destino = pasta(t);
  montarSite({ ...boa, destino });
  assert.deepEqual(fs.readdirSync(destino).sort(), [...ITENS].sort());
  const cfg = fs.readFileSync(path.join(destino, 'js/config.local.js'), 'utf8');
  assert.match(cfg, /projeto-ficticio\.supabase\.co/);
  assert.match(cfg, /sb_publishable_ficticia/);
  const todos = fs.readdirSync(destino, { recursive: true }).map(String);
  assert.equal(todos.filter((f) => /\.(sql|md|pdf|env)$|\.test\.js$|^\.env/i.test(f)).length, 0);
});

test('publicação: recusa configuração ausente ou secreta sem tocar no destino', (t) => {
  const destino = pasta(t);
  fs.mkdirSync(destino);
  fs.writeFileSync(path.join(destino, 'anterior.txt'), 'site no ar');
  const servico = ['e30', Buffer.from('{"role":"service_role"}').toString('base64url'), 'x'].join('.');
  for (const c of [{}, { ...boa, anonKey: '' }, { ...boa, anonKey: 'sb_secret_ficticia' }, { ...boa, anonKey: servico }, { ...boa, url: 'http://outro.com' }]) {
    assert.throws(() => montarSite({ ...c, destino }), /Configuração recusada/);
  }
  assert.deepEqual(fs.readdirSync(destino), ['anterior.txt']);
});

test('publicação: falha se o sw.js listar um arquivo que não existe', (t) => {
  const raiz = pasta(t), destino = pasta(t);
  fs.mkdirSync(raiz);
  for (const i of ITENS) fs.cpSync(i, path.join(raiz, i), { recursive: true });
  fs.rmSync(path.join(raiz, 'js/dados/sincronia.js'));
  assert.throws(() => montarSite({ ...boa, raiz, destino }), /sincronia\.js/);
});
