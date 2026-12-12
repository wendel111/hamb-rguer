// Operações de autenticação, organização e usuários. Toda chamada ao Supabase passa por aqui.
// Erros viram mensagens em português (traduzirErro). Organização e papel sempre vêm do banco.
import { obterCliente } from './cliente.js';
import { papelValido } from './permissoes.js';

const POR_CODIGO = {
  invalid_credentials: 'E-mail ou senha incorretos.',
  email_not_confirmed: 'Confirme seu e-mail antes de entrar. Procure a mensagem do W Burger na sua caixa de entrada (e no spam).',
  user_already_exists: 'Já existe uma conta com este e-mail. Entre ou recupere a senha.',
  email_exists: 'Já existe uma conta com este e-mail. Entre ou recupere a senha.',
  weak_password: 'Senha fraca. Use pelo menos 8 caracteres, com letras e números.',
  same_password: 'A nova senha precisa ser diferente da atual.',
  over_email_send_rate_limit: 'Muitos e-mails enviados em pouco tempo. Aguarde alguns minutos e tente de novo.',
  over_request_rate_limit: 'Muitas tentativas em pouco tempo. Aguarde um pouco e tente de novo.',
  otp_expired: 'O link expirou ou já foi usado. Peça um novo.',
  email_address_invalid: 'E-mail inválido.',
  email_address_not_authorized: 'O serviço de e-mail de testes do Supabase não envia para este endereço. Configure um SMTP próprio (veja SUPABASE.md).',
  signup_disabled: 'O cadastro de novas contas está desativado neste sistema.',
  session_not_found: 'Sua sessão expirou. Entre de novo.',
  refresh_token_not_found: 'Sua sessão expirou. Entre de novo.',
  session_expired: 'Sua sessão expirou. Entre de novo.',
  user_not_found: 'Conta não encontrada.',
  validation_failed: 'Confira os dados informados.',
};
const POR_TEXTO = [
  [/invalid login credentials/i, POR_CODIGO.invalid_credentials],
  [/email not confirmed/i, POR_CODIGO.email_not_confirmed],
  [/already registered/i, POR_CODIGO.user_already_exists],
  [/password should be at least|password is too weak/i, POR_CODIGO.weak_password],
  [/failed to fetch|networkerror|load failed|network request failed/i, 'Sem conexão com o servidor. Verifique a internet e tente de novo.'],
  [/jwt expired|invalid jwt|refresh token/i, POR_CODIGO.session_expired],
  [/permission denied|row-level security/i, 'Você não tem permissão para esta ação.'],
  [/code verifier/i, 'Abra o link no mesmo navegador em que você pediu o e-mail, ou peça um novo link.'],
];

export function traduzirErro(e) {
  if (!e) return 'Erro desconhecido.';
  if (e.code && POR_CODIGO[e.code]) return POR_CODIGO[e.code];
  const msg = String(e.message || e.error_description || e);
  for (const [re, txt] of POR_TEXTO) if (re.test(msg)) return txt;
  // Erros das funções do banco já vêm em português (raise exception).
  if (/[áéíóúãõç]/i.test(msg) || e.code === '42501' || e.code === '22023' || e.code === '23505' || e.code === '28000') return msg;
  return 'Não foi possível concluir: ' + msg;
}

class ErroServico extends Error {
  constructor(original) { super(traduzirErro(original)); this.original = original; this.code = original?.code; }
}
const falhar = (e) => { throw new ErroServico(e); };
async function exigir(promessa) {
  let r;
  try { r = await promessa; } catch (e) { falhar(e); }
  if (r?.error) falhar(r.error);
  return r?.data;
}

export const urlBase = () => location.origin + location.pathname;

// ---------------- validação dos campos (antes de chamar o servidor)
export function validarEmail(email) {
  const e = String(email || '').trim().toLowerCase();
  if (!e) return { ok: false, erro: 'Digite o e-mail.' };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return { ok: false, erro: 'E-mail inválido.' };
  return { ok: true, valor: e };
}
export function validarSenha(senha) {
  const s = String(senha || '');
  if (s.length < 8) return { ok: false, erro: 'A senha precisa ter pelo menos 8 caracteres.' };
  if (!/[a-zA-Z]/.test(s) || !/\d/.test(s)) return { ok: false, erro: 'Use letras e números na senha.' };
  if (s.length > 72) return { ok: false, erro: 'A senha pode ter no máximo 72 caracteres.' };
  return { ok: true, valor: s };
}

// ---------------- sessão
export async function entrar(email, senha) {
  return exigir(obterCliente().auth.signInWithPassword({ email: String(email).trim().toLowerCase(), password: senha }));
}

// Com confirmação de e-mail ligada, o Supabase não devolve sessão: a pessoa precisa clicar no link.
// Por segurança ele também não diz se o e-mail já existia (devolve um usuário sem identidades).
export async function cadastrar({ nome, email, senha }) {
  const data = await exigir(obterCliente().auth.signUp({
    email: String(email).trim().toLowerCase(), password: senha,
    options: { data: { nome: String(nome || '').trim().slice(0, 120) }, emailRedirectTo: urlBase() + '?fluxo=confirmado' },
  }));
  return { sessao: data?.session || null, talvezExistente: Array.isArray(data?.user?.identities) && data.user.identities.length === 0 };
}

export async function recuperarSenha(email) {
  await exigir(obterCliente().auth.resetPasswordForEmail(String(email).trim().toLowerCase(), { redirectTo: urlBase() + '?fluxo=redefinir' }));
}
export async function redefinirSenha(nova) {
  await exigir(obterCliente().auth.updateUser({ password: nova }));
}
export async function sair() {
  // 'local': encerra a sessão deste aparelho. Se o servidor não responder, a sessão local é apagada mesmo assim.
  try { await obterCliente().auth.signOut({ scope: 'local' }); } catch { /* sem rede: o SDK já removeu a sessão local */ }
}
export async function sessaoAtual() {
  const data = await exigir(obterCliente().auth.getSession());
  return data?.session || null;
}
export const aoMudarSessao = (cb) => obterCliente().auth.onAuthStateChange((evento, sessao) => cb(evento, sessao));

// Links de e-mail: ?token_hash=…&type=… (modelo de e-mail recomendado em SUPABASE.md, funciona em qualquer aparelho),
// ?code=… (padrão do Supabase, trocado pelo SDK) e ?error=… (link vencido). Devolve o que aconteceu e limpa a URL.
// O Supabase devolve o erro do link ora em ?error=…, ora em #error=… (depois do #): os dois são lidos.
export function lerLink(search, hash) {
  const q = new URLSearchParams(search);
  const h = /^#(?!\/)/.test(hash || '') ? new URLSearchParams(hash.slice(1)) : new URLSearchParams();
  const pega = (k) => q.get(k) || h.get(k) || null;
  const codigo = pega('error_code');
  const bruto = pega('error_description') || pega('error') || codigo;
  return {
    fluxo: q.get('fluxo') || (q.get('type') === 'recovery' ? 'redefinir' : null),
    tokenHash: q.get('token_hash'), tipo: q.get('type'),
    temCodigo: !!(q.get('code') || q.get('token_hash')), // só um link de e-mail válido traz isto
    erro: bruto ? (POR_CODIGO[codigo] || traduzirErro({ message: bruto })) : null,
    hashDeErro: h.has('error') || h.has('error_code'),
    temParametros: [...q.keys()].length > 0,
  };
}

export async function processarLinkDaUrl() {
  const l = lerLink(location.search, location.hash);
  let { erro } = l, sessao = null;
  if (!erro && l.tokenHash && l.tipo) {
    try { await exigir(obterCliente().auth.verifyOtp({ token_hash: l.tokenHash, type: l.tipo })); }
    catch (e) { erro = e.message; } // já traduzido por exigir()
  }
  // Espera o SDK terminar de ler ?code= (troca por sessão) antes de limpar a URL.
  try { sessao = (await obterCliente().auth.getSession()).data?.session || null; } catch { /* o erro aparece na próxima etapa */ }
  if (l.temParametros || l.hashDeErro) history.replaceState(null, '', location.pathname + (l.hashDeErro ? '' : location.hash));
  // O código só vira sessão no navegador que pediu o e-mail. A confirmação do e-mail vale mesmo assim; a nova senha não.
  if (!erro && l.fluxo === 'redefinir' && l.temCodigo && !sessao) erro = 'Abra o link no mesmo navegador em que você pediu a nova senha, ou peça um novo link aqui.';
  return { fluxo: l.fluxo, erro, confirmado: l.fluxo === 'confirmado' && l.temCodigo && !erro };
}

// ---------------- contexto verificado no servidor
export async function carregarContexto() {
  const sb = obterCliente();
  const { user } = await exigir(sb.auth.getUser()); // valida o token no servidor (não confia só no que está salvo)
  const perfil = await exigir(sb.from('perfis').select('id, nome, email').eq('id', user.id).maybeSingle());
  const membros = await exigir(sb.from('membros').select('organizacao_id, papel, ativo').eq('usuario_id', user.id));
  const ids = membros.filter((m) => m.ativo).map((m) => m.organizacao_id);
  const orgs = ids.length ? await exigir(sb.from('organizacoes').select('id, nome').in('id', ids)) : [];
  const vinculos = membros.map((m) => ({
    orgId: m.organizacao_id, papel: papelValido(m.papel) ? m.papel : null, ativo: m.ativo,
    orgNome: orgs.find((o) => o.id === m.organizacao_id)?.nome || null,
  }));
  const ativos = vinculos.filter((v) => v.ativo && v.papel && v.orgNome);
  const convites = ativos.length ? [] : await exigir(sb.rpc('meus_convites'));
  const podeCriarOrg = ativos.length ? false : await exigir(sb.rpc('pode_criar_organizacao'));
  return { usuario: { id: user.id, email: user.email }, perfil, vinculos, ativos, convites: convites || [], podeCriarOrg: !!podeCriarOrg };
}

export const criarOrganizacao = (nome) => exigir(obterCliente().rpc('criar_organizacao', { p_nome: nome }));
export const aceitarConvite = (id) => exigir(obterCliente().rpc('aceitar_convite', { p_convite: id }));

// ---------------- gestão (o banco confere se quem chama é owner)
export async function listarMembros(orgId) {
  const sb = obterCliente();
  const membros = await exigir(sb.from('membros').select('usuario_id, papel, ativo, criado_em').eq('organizacao_id', orgId).order('criado_em'));
  const ids = membros.map((m) => m.usuario_id);
  const perfis = ids.length ? await exigir(sb.from('perfis').select('id, nome, email').in('id', ids)) : [];
  return membros.map((m) => ({ ...m, perfil: perfis.find((p) => p.id === m.usuario_id) || null }));
}
export const listarConvites = (orgId) => exigir(obterCliente().from('convites')
  .select('id, email, papel, criado_em, expira_em').eq('organizacao_id', orgId)
  .is('aceito_em', null).is('revogado_em', null).order('criado_em', { ascending: false }));
export const convidar = (orgId, email, papel) => exigir(obterCliente().rpc('convidar_membro', { p_org: orgId, p_email: email, p_papel: papel }));
export const revogarConvite = (id) => exigir(obterCliente().rpc('revogar_convite', { p_convite: id }));
export const alterarPapel = (orgId, usuarioId, papel) => exigir(obterCliente().rpc('alterar_papel', { p_org: orgId, p_usuario: usuarioId, p_papel: papel }));
export const definirAtivo = (orgId, usuarioId, ativo) => exigir(obterCliente().rpc('definir_membro_ativo', { p_org: orgId, p_usuario: usuarioId, p_ativo: ativo }));
export async function atualizarMeuNome(usuarioId, nome) {
  const linhas = await exigir(obterCliente().from('perfis').update({ nome: String(nome).trim().slice(0, 120) }).eq('id', usuarioId).select('id'));
  if (!linhas?.length) throw new ErroServico({ message: 'permission denied' });
}
export async function renomearEmpresa(orgId, nome) {
  const linhas = await exigir(obterCliente().from('organizacoes').update({ nome: String(nome).trim() }).eq('id', orgId).select('id'));
  if (!linhas?.length) throw new ErroServico({ message: 'permission denied' });
}
