// Autenticação: regras que rodam no navegador (sem servidor). A segurança dos dados é testada no próprio
// Supabase por supabase/tests/rls_teste.sql; aqui não há simulação de login.
import test from 'node:test';
import assert from 'node:assert/strict';
import { validarConfig } from '../js/auth/config.js';
import { podeAcessar, pode, rotasDoPapel, papelValido, rotuloPapel } from '../js/auth/permissoes.js';
import { decidirVinculo, temDadosLocais, lerVinculo, gravarVinculo, CHAVE_VINCULO } from '../js/auth/vinculo.js';
import { traduzirErro, validarEmail, validarSenha, lerLink } from '../js/auth/servico.js';
import { criarMemoria, CHAVE, dadosVazios } from '../js/storage.js';

const jwt = (payload) => ['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify(payload)).toString('base64url'), 'assinatura'].join('.');
const URL_OK = 'https://abcdefgh.supabase.co';

test('config: aceita URL https e chave anon (JWT) ou publishable', () => {
  assert.equal(validarConfig({ url: URL_OK + '/', anonKey: jwt({ role: 'anon' }) }).ok, true);
  assert.equal(validarConfig({ url: URL_OK, anonKey: 'sb_publishable_abc123' }).ok, true);
  assert.equal(validarConfig({ url: 'http://127.0.0.1:54321', anonKey: jwt({ role: 'anon' }) }).ok, true, 'Supabase local');
  assert.equal(validarConfig({ url: URL_OK + '/', anonKey: jwt({ role: 'anon' }) }).url, URL_OK);
});

test('config: recusa a service_role e a chave secreta (nunca no navegador)', () => {
  assert.equal(validarConfig({ url: URL_OK, anonKey: jwt({ role: 'service_role' }) }).codigo, 'CHAVE_PRIVADA');
  assert.equal(validarConfig({ url: URL_OK, anonKey: 'sb_secret_xyz' }).codigo, 'CHAVE_PRIVADA');
  assert.equal(validarConfig({ url: URL_OK, anonKey: jwt({ role: 'authenticated' }) }).codigo, 'CHAVE_INVALIDA');
  assert.equal(validarConfig({ url: URL_OK, anonKey: 'qualquer-coisa' }).codigo, 'CHAVE_INVALIDA');
});

test('config: ausente ou URL insegura é recusada', () => {
  assert.equal(validarConfig({}).codigo, 'AUSENTE');
  assert.equal(validarConfig({ url: URL_OK }).codigo, 'AUSENTE');
  assert.equal(validarConfig({ url: 'http://abcdefgh.supabase.co', anonKey: jwt({ role: 'anon' }) }).codigo, 'URL_INVALIDA');
  assert.equal(validarConfig({ url: 'não é url', anonKey: jwt({ role: 'anon' }) }).codigo, 'URL_INVALIDA');
});

test('config: recusa URL com https duplicado, de outro domínio, com caminho ou com valores de exemplo', () => {
  const anonKey = 'sb_publishable_abc123';
  for (const url of ['https:https://abcdefgh.supabase.co', 'https://https://abcdefgh.supabase.co', 'https:http://abcdefgh.supabase.co']) assert.equal(validarConfig({ url, anonKey }).codigo, 'URL_DUPLICADA', url);
  for (const url of ['https://abcdefgh.supabase.co.exemplo.com', 'https://supabase.co', URL_OK + '/rest/v1']) assert.equal(validarConfig({ url, anonKey }).codigo, 'URL_INVALIDA', url);
  assert.equal(validarConfig({ url: 'https://SEU-PROJETO.supabase.co', anonKey }).codigo, 'AUSENTE');
  assert.equal(validarConfig({ url: URL_OK, anonKey: 'COLE-AQUI-A-CHAVE-ANON' }).codigo, 'AUSENTE');
});

test('papéis: cada papel vê só as telas dele', () => {
  assert.equal(podeAcessar('owner', 'usuarios'), true);
  assert.equal(podeAcessar('owner', 'config'), true);
  for (const r of ['usuarios', 'config']) assert.equal(podeAcessar('gerente', r), false, `gerente sem ${r}`);
  for (const r of ['inicio', 'vender', 'financeiro', 'relatorios', 'estoque', 'cardapio']) assert.equal(podeAcessar('gerente', r), true, `gerente com ${r}`);
  assert.deepEqual(rotasDoPapel('estoque'), ['estoque', 'mais', 'fornecedores', 'conta']);
  assert.deepEqual(rotasDoPapel('caixa'), ['vender', 'mais', 'conta']);
  for (const r of ['inicio', 'financeiro', 'relatorios', 'config', 'usuarios', 'estoque']) assert.equal(podeAcessar('caixa', r), false, `caixa sem ${r}`);
  for (const p of ['owner', 'gerente', 'estoque', 'caixa']) assert.equal(podeAcessar(p, 'conta'), true, `${p} acessa a própria conta`);
});

test('papéis: ações sensíveis e papel desconhecido', () => {
  assert.equal(pode('owner', 'usuarios.gerenciar'), true);
  assert.equal(pode('gerente', 'usuarios.gerenciar'), false);
  assert.equal(pode('gerente', 'vendas.cancelar'), true);
  assert.equal(pode('caixa', 'vendas.cancelar'), false);
  assert.equal(pode('caixa', 'vendas.devolver'), false);
  assert.equal(pode('estoque', 'dados.vincular'), false);
  for (const p of [undefined, null, '', 'admin', '__proto__', 'constructor', 'toString']) {
    assert.equal(papelValido(p), false, `papel inválido ${p}`);
    assert.equal(podeAcessar(p, 'inicio'), false);
    assert.equal(pode(p, 'usuarios.gerenciar'), false);
    assert.deepEqual(rotasDoPapel(p), []);
  }
  assert.equal(rotuloPapel('owner'), 'Proprietário');
});

test('vínculo: dados vazios são vinculados sozinhos; dados existentes pedem confirmação de owner/gerente', () => {
  assert.equal(decidirVinculo({ vinculo: null, orgId: 'A', papel: 'caixa', haDados: false }), 'vincular_automatico');
  assert.equal(decidirVinculo({ vinculo: null, orgId: 'A', papel: 'owner', haDados: true }), 'pedir_confirmacao');
  assert.equal(decidirVinculo({ vinculo: null, orgId: 'A', papel: 'gerente', haDados: true }), 'pedir_confirmacao');
  assert.equal(decidirVinculo({ vinculo: null, orgId: 'A', papel: 'caixa', haDados: true }), 'aguardar_responsavel');
  assert.equal(decidirVinculo({ vinculo: null, orgId: 'A', papel: 'estoque', haDados: true }), 'aguardar_responsavel');
});

test('vínculo: dados de outra empresa nunca são abertos, nem por owner', () => {
  const vinculo = { orgId: 'A', orgNome: 'Burger A' };
  assert.equal(decidirVinculo({ vinculo, orgId: 'A', papel: 'caixa', haDados: true }), 'ok');
  for (const papel of ['owner', 'gerente', 'estoque', 'caixa']) assert.equal(decidirVinculo({ vinculo, orgId: 'B', papel, haDados: true }), 'outra_organizacao');
});

test('vínculo: leitura e gravação não tocam nos dados do app; arquivo danificado conta como "tem dados"', () => {
  const m = criarMemoria();
  assert.equal(temDadosLocais(m), false);
  m.setItem(CHAVE, JSON.stringify(dadosVazios()));
  assert.equal(temDadosLocais(m), false, 'estrutura vazia não é dado');
  const d = dadosVazios(); d.vendas.push({ id: 'v1' });
  m.setItem(CHAVE, JSON.stringify(d));
  assert.equal(temDadosLocais(m), true);
  m.setItem(CHAVE, '{quebrado');
  assert.equal(temDadosLocais(m), true);
  const antes = m.getItem(CHAVE);
  gravarVinculo(m, { orgId: 'A', orgNome: 'Burger A', usuarioId: 'u1' });
  assert.equal(lerVinculo(m).orgId, 'A');
  assert.equal(m.getItem(CHAVE), antes, 'os dados do app não mudaram');
  m.setItem(CHAVE_VINCULO, 'lixo');
  assert.equal(lerVinculo(m), null);
});

test('erros do Supabase viram mensagens em português', () => {
  assert.equal(traduzirErro({ code: 'invalid_credentials', message: 'Invalid login credentials' }), 'E-mail ou senha incorretos.');
  assert.match(traduzirErro({ message: 'Email not confirmed' }), /Confirme seu e-mail/);
  assert.match(traduzirErro({ message: 'TypeError: Failed to fetch' }), /Sem conexão/);
  assert.match(traduzirErro({ code: 'refresh_token_not_found' }), /sessão expirou/);
  assert.match(traduzirErro({ message: 'new row violates row-level security policy' }), /permissão/);
  assert.equal(traduzirErro({ code: '42501', message: 'Só o proprietário convida usuários.' }), 'Só o proprietário convida usuários.');
  assert.match(traduzirErro({ code: 'over_email_send_rate_limit' }), /Aguarde/);
});

test('link de e-mail: erro depois do # ou do ? é reconhecido e nunca vira confirmação', () => {
  const H = '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired&sb=';
  const a = lerLink('?fluxo=confirmado', H);
  assert.match(a.erro, /expirou ou já foi usado/); assert.equal(a.temCodigo, false); assert.equal(a.hashDeErro, true);
  assert.match(lerLink('?fluxo=redefinir&' + H.slice(1), '').erro, /expirou/);
  const ok = lerLink('?fluxo=confirmado&code=abc', '#/inicio');
  assert.equal(ok.erro, null); assert.equal(ok.temCodigo, true); assert.equal(ok.hashDeErro, false);
  assert.equal(lerLink('?fluxo=confirmado', '').temCodigo, false, 'endereço digitado à mão não confirma nada');
  assert.equal(lerLink('', '#/financeiro').erro, null, 'rota do app não é erro');
});

test('validação dos campos antes de chamar o servidor', () => {
  assert.equal(validarEmail(' Dono@Exemplo.com ').valor, 'dono@exemplo.com');
  assert.equal(validarEmail('sem-arroba').ok, false);
  assert.equal(validarEmail('').ok, false);
  assert.equal(validarSenha('curta1').ok, false);
  assert.equal(validarSenha('somenteletras').ok, false);
  assert.equal(validarSenha('12345678').ok, false);
  assert.equal(validarSenha('burger2026').ok, true);
  assert.equal(validarSenha('a1'.repeat(40)).ok, false);
});
