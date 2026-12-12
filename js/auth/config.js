// Configuração do Supabase. O projeto não usa Vite: as variáveis VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY
// do arquivo .env viram js/config.local.js (fora do Git) pelo script scripts/gerar-config.mjs.
// Só a chave pública (anon / publishable) pode chegar ao navegador. A service_role nunca.

function payloadJWT(chave) {
  const partes = String(chave).split('.');
  if (partes.length !== 3) return null;
  try {
    const b64 = partes[1].replace(/-/g, '+').replace(/_/g, '/');
    const txt = typeof atob === 'function' ? atob(b64) : Buffer.from(b64, 'base64').toString('utf8');
    return JSON.parse(txt);
  } catch { return null; }
}

export function validarConfig(c) {
  const url = String(c?.url || '').trim().replace(/\/+$/, '');
  const chave = String(c?.anonKey || '').trim();
  if (!url || !chave) return { ok: false, codigo: 'AUSENTE', erro: 'Faltam VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY.' };
  // "https:https://x" é aceito por new URL() (vira o host "https"), por isso é conferido antes.
  if (/^https?:\/*https?:/i.test(url)) return { ok: false, codigo: 'URL_DUPLICADA', erro: 'VITE_SUPABASE_URL está com "https:" repetido. Use https://SEU-PROJETO.supabase.co' };
  if (/SEU-PROJETO/i.test(url) || /COLE-AQUI/i.test(chave)) return { ok: false, codigo: 'AUSENTE', erro: 'O .env ainda tem os valores de exemplo. Preencha com os dados do seu projeto.' };
  let u;
  try { u = new URL(url); } catch { return { ok: false, codigo: 'URL_INVALIDA', erro: 'VITE_SUPABASE_URL não é um endereço válido.' }; }
  const local = ['localhost', '127.0.0.1'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return { ok: false, codigo: 'URL_INVALIDA', erro: 'VITE_SUPABASE_URL precisa usar https.' };
  if (!local && !/^[a-z0-9-]+\.supabase\.co$/.test(u.hostname)) return { ok: false, codigo: 'URL_INVALIDA', erro: 'VITE_SUPABASE_URL deve ser https://SEU-PROJETO.supabase.co' };
  if (u.pathname !== '/' || u.search || u.hash || u.username) return { ok: false, codigo: 'URL_INVALIDA', erro: 'VITE_SUPABASE_URL deve ter só o endereço do projeto, sem caminho (como /rest/v1) nem parâmetros.' };
  if (chave.startsWith('sb_secret_')) return { ok: false, codigo: 'CHAVE_PRIVADA', erro: 'Esta é uma chave secreta (sb_secret_). Use a chave pública (publishable/anon).' };
  const p = payloadJWT(chave);
  if (p && p.role === 'service_role') return { ok: false, codigo: 'CHAVE_PRIVADA', erro: 'Esta é a chave service_role. Ela dá acesso total ao banco e nunca pode ir para o navegador. Use a chave anon.' };
  if (p && p.role && p.role !== 'anon') return { ok: false, codigo: 'CHAVE_INVALIDA', erro: `Chave com papel inesperado (${p.role}). Use a chave anon.` };
  if (!p && !chave.startsWith('sb_publishable_')) return { ok: false, codigo: 'CHAVE_INVALIDA', erro: 'A chave não parece ser a chave pública (anon) do Supabase.' };
  return { ok: true, url, anonKey: chave };
}

export async function carregarConfig() {
  let m;
  try { m = await import('../config.local.js'); }
  catch { return { ok: false, codigo: 'AUSENTE', erro: 'O arquivo js/config.local.js não existe. Gere-o a partir do .env (veja SUPABASE.md).' }; }
  return validarConfig(m.default || m);
}
