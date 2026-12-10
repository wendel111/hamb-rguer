// Serviço central de armazenamento (localStorage). Todo acesso aos dados passa por aqui.
import { uid, agora } from './utils.js';

export const CHAVE = 'wburger-data-v1';
export const VERSAO_ESQUEMA = 2;
export const COLECOES = ['insumos', 'fichas', 'produtos', 'producoes', 'movimentos', 'vendas', 'fornecedores', 'financeiro', 'log'];
const TEMAS = ['auto', 'claro', 'escuro'];

export const dadosVazios = () => ({
  schemaVersion: VERSAO_ESQUEMA,
  revision: 0,
  criadoEm: agora(),
  atualizadoEm: agora(),
  settings: { nome: 'W Burger', tema: 'auto', ultimoBackup: null, metaCMV: 35 },
  ...Object.fromEntries(COLECOES.map((c) => [c, []])),
});

// Armazenamento em memória: usado nos testes e como alternativa se o navegador bloquear o localStorage.
export function criarMemoria() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
  };
}

// Migrações: MIGRACOES[n] transforma a versão n na versão n+1.
const MIGRACOES = {
  0: (r) => {
    const base = dadosVazios();
    return {
      ...base, ...r,
      schemaVersion: 1,
      revision: Number.isInteger(r.revision) ? r.revision : 0,
      settings: { ...base.settings, ...(r.settings || {}) },
      ...Object.fromEntries(COLECOES.map((c) => [c, Array.isArray(r[c]) ? r[c] : []])),
    };
  },
  // v2 acrescenta produção de preparos e a meta de CMV nas configurações.
  1: (r) => {
    const base = dadosVazios();
    return {
      ...r,
      schemaVersion: 2,
      settings: { ...base.settings, ...(r.settings || {}) },
      producoes: Array.isArray(r.producoes) ? r.producoes : [],
    };
  },
};

export function migrar(d) {
  if (d === null || typeof d !== 'object' || Array.isArray(d)) return { ok: false, erro: 'O conteúdo não é um objeto de dados.' };
  let v = d.schemaVersion === undefined ? 0 : d.schemaVersion;
  if (!Number.isInteger(v) || v < 0) return { ok: false, erro: 'Versão dos dados inválida.' };
  if (v > VERSAO_ESQUEMA) return { ok: false, futura: true, erro: `Estes dados são de uma versão mais nova (${v}) do aplicativo. Atualize o aplicativo antes de abrir.` };
  let r = structuredClone(d);
  while (v < VERSAO_ESQUEMA) { r = MIGRACOES[v](r); v = r.schemaVersion; }
  return { ok: true, dados: r, versaoOriginal: d.schemaVersion ?? 0 };
}

export function validar(d) {
  const e = [];
  if (!d || typeof d !== 'object' || Array.isArray(d)) return ['Os dados não são um objeto.'];
  if (d.schemaVersion !== VERSAO_ESQUEMA) e.push('Versão dos dados incompatível.');
  if (!Number.isInteger(d.revision) || d.revision < 0) e.push('Contador de revisão inválido.');
  const s = d.settings;
  if (!s || typeof s !== 'object' || Array.isArray(s)) e.push('Configurações ausentes.');
  else {
    if (typeof s.nome !== 'string' || !s.nome.trim()) e.push('Nome da hamburgueria inválido.');
    if (!TEMAS.includes(s.tema)) e.push('Tema inválido.');
    if (s.ultimoBackup !== null && typeof s.ultimoBackup !== 'string') e.push('Data do último backup inválida.');
    if (s.metaCMV !== undefined && (!Number.isFinite(s.metaCMV) || s.metaCMV < 0 || s.metaCMV > 100)) e.push('Meta de CMV inválida.');
  }
  for (const c of COLECOES) {
    if (!Array.isArray(d[c])) { e.push(`A lista "${c}" está ausente ou inválida.`); continue; }
    const ids = new Set();
    d[c].forEach((x, i) => {
      if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !x.id) { e.push(`Registro ${i + 1} de "${c}" sem identificador.`); return; }
      if (ids.has(x.id)) e.push(`Identificador repetido em "${c}": ${x.id}.`);
      ids.add(x.id);
    });
  }
  return e;
}

const chaveCopia = (prefixo) => `${prefixo}${Date.now()}-${uid().slice(0, 4)}`;

export function criarStore(backend) {
  let dados = null, status = 'novo', erroCarga = null, aviso = null;
  const ler = () => backend.getItem(CHAVE);

  function corrompido(bruto, motivo) {
    try { backend.setItem(chaveCopia('wburger-corrompido-'), bruto); } catch { /* sem espaço: o original continua intacto */ }
    dados = dadosVazios(); status = 'corrompido'; erroCarga = motivo;
    return { status, erro: motivo };
  }

  function carregar() {
    let bruto;
    try { bruto = ler(); } catch (e) {
      dados = dadosVazios(); status = 'erro'; erroCarga = 'Não foi possível ler o armazenamento: ' + e.message;
      return { status, erro: erroCarga };
    }
    if (bruto == null) { dados = dadosVazios(); status = 'novo'; return { status }; }
    let obj;
    try { obj = JSON.parse(bruto); } catch { return corrompido(bruto, 'O arquivo de dados está danificado (JSON inválido).'); }
    const m = migrar(obj);
    if (!m.ok) return corrompido(bruto, m.erro);
    const erros = validar(m.dados);
    if (erros.length) return corrompido(bruto, erros.slice(0, 5).join(' '));
    dados = m.dados; status = 'ok'; erroCarga = null;
    if (m.versaoOriginal !== VERSAO_ESQUEMA) {
      try {
        backend.setItem(chaveCopia(`wburger-premigracao-v${m.versaoOriginal}-`), bruto);
        backend.setItem(CHAVE, JSON.stringify(dados));
      } catch (e) { aviso = 'Dados atualizados só na memória: ' + e.message; }
    }
    return { status };
  }

  // Único caminho para alterar dados: relê o armazenamento (outra aba pode ter salvo), aplica, valida e grava.
  function atualizar(fn, descricaoLog) {
    if (status === 'corrompido' || status === 'erro') return { ok: false, erro: 'O armazenamento está em modo de recuperação. Restaure um backup ou comece do zero.' };
    let atual = dados;
    try {
      const b = ler();
      if (b != null) { const m = migrar(JSON.parse(b)); if (m.ok && !validar(m.dados).length) atual = m.dados; }
    } catch { /* usa a versão em memória */ }
    const copia = structuredClone(atual);
    try { fn(copia); } catch (e) { return { ok: false, erro: e.message, codigo: e.code }; }
    if (descricaoLog) copia.log.push({ id: uid(), em: agora(), descricao: descricaoLog });
    copia.revision = (atual.revision || 0) + 1;
    copia.atualizadoEm = agora();
    const erros = validar(copia);
    if (erros.length) return { ok: false, erro: 'Dados inválidos, nada foi salvo: ' + erros.slice(0, 3).join(' ') };
    try { backend.setItem(CHAVE, JSON.stringify(copia)); }
    catch (e) { return { ok: false, erro: 'Não foi possível salvar (armazenamento cheio ou bloqueado). Faça um backup agora. ' + e.message }; }
    dados = copia; status = 'ok';
    return { ok: true, dados };
  }

  function exportar() {
    return JSON.stringify({ app: 'wburger', formato: 1, exportadoEm: agora(), dados }, null, 2);
  }

  function analisarBackup(texto) {
    let o;
    try { o = JSON.parse(texto); } catch { return { ok: false, erros: ['O arquivo não é um JSON válido.'] }; }
    if (!o || o.app !== 'wburger' || o.formato !== 1 || !o.dados) return { ok: false, erros: ['Este arquivo não é um backup do W Burger.'] };
    const m = migrar(o.dados);
    if (!m.ok) return { ok: false, erros: [m.erro] };
    const erros = validar(m.dados);
    if (erros.length) return { ok: false, erros: erros.slice(0, 5) };
    const resumo = Object.fromEntries(COLECOES.filter((c) => c !== 'log').map((c) => [c, m.dados[c].length]));
    return { ok: true, dados: m.dados, resumo, nome: m.dados.settings.nome, exportadoEm: o.exportadoEm || null };
  }

  function restaurar(a) {
    if (!a || !a.ok) return { ok: false, erro: 'O backup ainda não foi validado.' };
    let bruto = null;
    try { bruto = ler(); } catch { /* segue com a memória */ }
    const copia = chaveCopia('wburger-antes-restauracao-');
    try {
      if (bruto != null) backend.setItem(copia, bruto);
      else if (dados) backend.setItem(copia, JSON.stringify(dados));
    } catch (e) { return { ok: false, erro: 'Não foi possível guardar uma cópia dos dados atuais. Restauração cancelada. ' + e.message }; }
    const novo = structuredClone(a.dados);
    novo.revision = Math.max(dados?.revision || 0, novo.revision) + 1;
    novo.atualizadoEm = agora();
    novo.log.push({ id: uid(), em: agora(), descricao: 'Backup restaurado. Os dados anteriores ficaram em uma cópia de segurança.' });
    try { backend.setItem(CHAVE, JSON.stringify(novo)); }
    catch (e) { return { ok: false, erro: 'Não foi possível gravar o backup. Seus dados anteriores continuam como estavam. ' + e.message }; }
    dados = novo; status = 'ok'; erroCarga = null;
    return { ok: true, copia };
  }

  function iniciarVazio() {
    if (status !== 'corrompido') return { ok: false, erro: 'Só é possível recomeçar a partir do modo de recuperação.' };
    const novo = dadosVazios();
    novo.revision = 1;
    novo.log.push({ id: uid(), em: agora(), descricao: 'Recomeçou do zero. Os dados com problema ficaram em uma cópia de segurança.' });
    try { backend.setItem(CHAVE, JSON.stringify(novo)); } catch (e) { return { ok: false, erro: e.message }; }
    dados = novo; status = 'ok'; erroCarga = null;
    return { ok: true };
  }

  function diagnostico() {
    const chaves = [];
    for (let i = 0; i < backend.length; i++) {
      const k = backend.key(i);
      if (k && k.startsWith('wburger')) chaves.push({ chave: k, bytes: (k.length + (backend.getItem(k) || '').length) * 2 });
    }
    const conta = (p) => chaves.filter((c) => c.chave.startsWith(p)).length;
    return {
      chaves, total: chaves.reduce((a, c) => a + c.bytes, 0), limiteEstimado: 5 * 1024 * 1024,
      copiasCorrompidas: conta('wburger-corrompido-'), copiasRestauracao: conta('wburger-antes-restauracao-'),
      copiasMigracao: conta('wburger-premigracao-'), schemaVersion: dados?.schemaVersion, revision: dados?.revision, status,
    };
  }

  return {
    carregar, atualizar, exportar, analisarBackup, restaurar, iniciarVazio, diagnostico,
    obter: () => dados, status: () => status, erro: () => erroCarga, aviso: () => aviso,
    brutoCorrompido: () => { try { return ler(); } catch { return null; } },
    marcarBackup: () => atualizar((d) => { d.settings.ultimoBackup = agora(); }, 'Backup exportado'),
  };
}
