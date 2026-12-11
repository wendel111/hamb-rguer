// Serviço central de armazenamento (localStorage). Todo acesso aos dados passa por aqui.
import { uid, agora } from './utils.js';

export const CHAVE = 'wburger-data-v1';
export const VERSAO_ESQUEMA = 3;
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
  // v3 (Fase P1, integridade financeira): só muda o número da versão. Nenhum registro é reescrito.
  // Os campos novos (pagamentos, rateio de desconto, obrigação de compra) existem só nos registros criados
  // a partir de agora; os antigos são lidos como estão. A troca de versão impede que uma aba com o código
  // antigo grave por cima (proteção B8) e crie compras sem conta a pagar ou vendas sem pagamentos.
  2: (r) => ({ ...r, schemaVersion: 3 }),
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


// ---------- Cópias de segurança, hash e capacidade ----------

export const CHAVE_CAPACIDADE = 'wburger-capacidade';
const CHAVE_SONDA = 'wburger-sonda';
export const LIMITE_ALERTA = 0.7;   // aviso preventivo a partir de 70% da capacidade medida
export const LIMITE_SEGURO = 0.9;   // acima de 90% nenhuma gravação que aumente os dados é feita

const MSG_VERSAO_NOVA = 'Os dados foram atualizados por uma versão mais nova do W Burger (provavelmente em outra aba). Recarregue a página para continuar. Nada foi salvo e nada foi apagado.';

// Hash rápido (cyrb53) para identificar cópias com o mesmo conteúdo. A comparação final é sempre pelo conteúdo.
export function hashTexto(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

// Cada navegador sinaliza "sem espaço" de um jeito (Chrome/Safari: QuotaExceededError/22; Firefox: 1014).
export function ehErroQuota(e) {
  if (!e) return false;
  return e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22 || e.code === 1014
    || /quota/i.test(String(e.message || ''));
}

// Caracteres ocupados por todas as chaves desta origem (o limite do localStorage é por origem, não por app).
export function tamanhoBackend(backend, ignorar = CHAVE_SONDA) {
  let total = 0;
  for (let i = 0; i < backend.length; i++) {
    const k = backend.key(i);
    if (k == null || k === ignorar) continue;
    total += k.length + (backend.getItem(k) || '').length;
  }
  return total;
}

// Mede o espaço livre real deste navegador gravando uma chave de teste cada vez maior (não usa limite fixo).
// A chave de teste é sempre removida. Devolve o limite em caracteres (uso atual + espaço livre).
export function medirCapacidade(backend, { maximo = 32 * 1024 * 1024, inicio = 64 * 1024, precisao = 4096 } = {}) {
  try { backend.removeItem(CHAVE_SONDA); } catch { /* ignora */ }
  const uso = tamanhoBackend(backend);
  const cabe = (n) => {
    try { backend.setItem(CHAVE_SONDA, 'x'.repeat(n)); return true; }
    catch (e) { if (ehErroQuota(e)) return false; throw e; }
  };
  try {
    let ok = 0, falha = null;
    for (let n = inicio; n <= maximo; n *= 2) {
      if (cabe(n)) ok = n; else { falha = n; break; }
    }
    if (falha === null) return { limite: uso + ok + CHAVE_SONDA.length, livre: ok, uso, minimo: true };
    while (falha - ok > precisao) {
      const meio = Math.floor((ok + falha) / 2);
      if (cabe(meio)) ok = meio; else falha = meio;
    }
    return { limite: uso + ok + CHAVE_SONDA.length, livre: ok, uso, minimo: false };
  } finally {
    try { backend.removeItem(CHAVE_SONDA); } catch { /* ignora */ }
  }
}

export function criarStore(backend) {
  let dados = null, status = 'novo', erroCarga = null, aviso = null;
  let versaoFutura = false, memoriaValida = false;
  let capacidade = lerCapacidadeSalva();
  const ler = () => backend.getItem(CHAVE);

  function lerCapacidadeSalva() {
    try {
      const c = JSON.parse(backend.getItem(CHAVE_CAPACIDADE) || 'null');
      return c && Number.isFinite(c.limite) && c.limite > 0 ? c : null;
    } catch { return null; }
  }

  // Guarda uma cópia recuperável. Se já existe uma cópia com o mesmo conteúdo (mesmo prefixo), não duplica.
  // Nunca apaga cópias existentes.
  function preservarCopia(prefixo, bruto) {
    const hash = hashTexto(bruto);
    for (let i = 0; i < backend.length; i++) {
      const k = backend.key(i);
      if (!k || !k.startsWith(prefixo)) continue;
      const v = backend.getItem(k);
      if (v != null && v.length === bruto.length && v === bruto) return { ok: true, chave: k, nova: false, hash };
    }
    const chave = `${prefixo}${Date.now()}-${hash}`;
    backend.setItem(chave, bruto); // pode lançar (sem espaço): quem chama decide
    return { ok: true, chave, nova: true, hash };
  }

  function registrarLimiteObservado(tentativa) {
    // A gravação de `tentativa` caracteres falhou: o limite real é menor que isso.
    if (!capacidade || capacidade.limite >= tentativa) {
      capacidade = { limite: Math.max(1, tentativa - 1), fonte: 'observado', em: agora() };
      try { backend.setItem(CHAVE_CAPACIDADE, JSON.stringify(capacidade)); } catch { /* sem espaço: fica só na memória */ }
    }
  }

  // Único ponto que grava a chave principal: confere capacidade, trata quota e confirma o que foi gravado.
  function gravarPrincipal(texto, { tamanhoAtual = null, extra = 0 } = {}) {
    let usoAgora = 0, atualLen = 0;
    try {
      usoAgora = tamanhoBackend(backend);
      atualLen = tamanhoAtual ?? (ler() || '').length;
    } catch { /* sem medição: segue para a gravação, que ainda trata erro de quota */ }
    const projetado = usoAgora - atualLen + texto.length + extra;
    const cresce = projetado > usoAgora;
    if (capacidade && cresce && projetado > capacidade.limite * LIMITE_SEGURO) {
      return { ok: false, codigo: 'ARMAZENAMENTO_CHEIO', erro: `Armazenamento quase cheio: ${Math.round((projetado / capacidade.limite) * 100)}% da capacidade deste navegador. Para não arriscar seus dados, nada foi salvo. Baixe um backup agora (Configurações → Backup).` };
    }
    try { backend.setItem(CHAVE, texto); }
    catch (e) {
      if (ehErroQuota(e)) registrarLimiteObservado(projetado);
      return { ok: false, codigo: ehErroQuota(e) ? 'ARMAZENAMENTO_CHEIO' : 'GRAVACAO', erro: 'Não foi possível salvar (armazenamento cheio ou bloqueado). Seus dados anteriores continuam como estavam. Faça um backup agora. ' + (e?.message || '') };
    }
    let confirmado = false;
    try { confirmado = ler() === texto; } catch { confirmado = false; }
    if (!confirmado) return { ok: false, codigo: 'NAO_CONFIRMADO', erro: 'O navegador não confirmou a gravação. Considere que a última operação NÃO foi salva e confira os dados antes de repetir.' };
    return { ok: true };
  }

  function corrompido(bruto, motivo) {
    try { preservarCopia('wburger-corrompido-', bruto); } catch { /* sem espaço: o original continua intacto na chave principal */ }
    dados = dadosVazios(); status = 'corrompido'; erroCarga = motivo; memoriaValida = false;
    return { status, erro: motivo };
  }

  function carregar() {
    versaoFutura = false; memoriaValida = false;
    let bruto;
    try { bruto = ler(); } catch (e) {
      dados = dadosVazios(); status = 'erro'; erroCarga = 'Não foi possível ler o armazenamento: ' + e.message;
      return { status, erro: erroCarga };
    }
    if (bruto == null) { dados = dadosVazios(); status = 'novo'; return { status }; }
    let obj;
    try { obj = JSON.parse(bruto); } catch { return corrompido(bruto, 'O arquivo de dados está danificado (JSON inválido).'); }
    const m = migrar(obj);
    if (!m.ok && m.futura) {
      // Dados válidos de uma versão mais nova: não copia, não migra para trás, não grava.
      dados = dadosVazios(); status = 'corrompido'; erroCarga = m.erro; versaoFutura = true;
      return { status, erro: m.erro };
    }
    if (!m.ok) return corrompido(bruto, m.erro);
    const erros = validar(m.dados);
    if (erros.length) return corrompido(bruto, erros.slice(0, 5).join(' '));
    dados = m.dados; status = 'ok'; erroCarga = null;
    if (m.versaoOriginal !== VERSAO_ESQUEMA) {
      try {
        preservarCopia(`wburger-premigracao-v${m.versaoOriginal}-`, bruto);
        const g = gravarPrincipal(JSON.stringify(dados), { tamanhoAtual: bruto.length });
        if (!g.ok) aviso = 'Dados atualizados só na memória: ' + g.erro;
      } catch (e) { aviso = 'Dados atualizados só na memória: ' + e.message; }
    }
    return { status };
  }

  // Entra em recuperação sem gravar nada. Os dados desta aba continuam na memória para poderem ser baixados.
  function entrarRecuperacao(bruto, motivo) {
    let copia = null;
    try { copia = preservarCopia('wburger-corrompido-', bruto).chave; } catch { /* sem espaço: o original segue na chave principal */ }
    status = 'corrompido'; erroCarga = motivo; memoriaValida = !!dados;
    return { ok: false, codigo: 'CORROMPIDO', copia, erro: `${motivo} Nada foi salvo e nada foi substituído. O app entrou em modo de recuperação e os dados com problema foram preservados.` };
  }

  // Único caminho para alterar dados: relê o armazenamento (outra aba pode ter salvo), confere versão e integridade,
  // aplica, valida e grava. Qualquer dúvida sobre o que está salvo interrompe a gravação.
  function atualizar(fn, descricaoLog) {
    if (status === 'desatualizado') return { ok: false, codigo: 'VERSAO_NOVA', erro: MSG_VERSAO_NOVA };
    if (status === 'corrompido' || status === 'erro') return { ok: false, codigo: 'RECUPERACAO', erro: 'O armazenamento está em modo de recuperação. Restaure um backup ou comece do zero.' };
    let b;
    try { b = ler(); } catch (e) {
      return { ok: false, codigo: 'LEITURA', erro: 'Não foi possível conferir os dados salvos antes de gravar. Nada foi salvo. ' + e.message };
    }
    let atual = dados;
    if (b != null) {
      let obj;
      try { obj = JSON.parse(b); } catch { return entrarRecuperacao(b, 'Os dados salvos estão danificados (JSON inválido), provavelmente por outra aba ou por falha do navegador.'); }
      const m = migrar(obj);
      if (!m.ok && m.futura) { status = 'desatualizado'; versaoFutura = true; erroCarga = MSG_VERSAO_NOVA; return { ok: false, codigo: 'VERSAO_NOVA', erro: MSG_VERSAO_NOVA }; }
      if (!m.ok) return entrarRecuperacao(b, m.erro);
      const errosSalvos = validar(m.dados);
      if (errosSalvos.length) return entrarRecuperacao(b, 'Os dados salvos estão inválidos: ' + errosSalvos.slice(0, 3).join(' '));
      atual = m.dados;
    }
    const copia = structuredClone(atual);
    try { fn(copia); } catch (e) { return { ok: false, erro: e.message, codigo: e.code }; }
    if (descricaoLog) copia.log.push({ id: uid(), em: agora(), descricao: descricaoLog });
    copia.revision = (atual.revision || 0) + 1;
    copia.atualizadoEm = agora();
    const erros = validar(copia);
    if (erros.length) return { ok: false, erro: 'Dados inválidos, nada foi salvo: ' + erros.slice(0, 3).join(' ') };
    const g = gravarPrincipal(JSON.stringify(copia), { tamanhoAtual: b == null ? 0 : b.length });
    if (!g.ok) return g;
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
    if (versaoFutura) return { ok: false, codigo: 'VERSAO_NOVA', erro: 'Os dados deste aparelho são de uma versão mais nova do app. Atualize/recarregue o app antes de restaurar, para não perder dados.' };
    let bruto = null;
    try { bruto = ler(); } catch { /* segue com a memória */ }
    let copia = null;
    try {
      if (bruto != null) copia = preservarCopia('wburger-antes-restauracao-', bruto).chave;
      else if (dados) copia = preservarCopia('wburger-antes-restauracao-', JSON.stringify(dados)).chave;
    } catch (e) { return { ok: false, codigo: ehErroQuota(e) ? 'ARMAZENAMENTO_CHEIO' : undefined, erro: 'Não foi possível guardar uma cópia dos dados atuais. Restauração cancelada. ' + e.message }; }
    const novo = structuredClone(a.dados);
    novo.revision = Math.max(dados?.revision || 0, novo.revision) + 1;
    novo.atualizadoEm = agora();
    novo.log.push({ id: uid(), em: agora(), descricao: 'Backup restaurado. Os dados anteriores ficaram em uma cópia de segurança.' });
    const g = gravarPrincipal(JSON.stringify(novo), { tamanhoAtual: bruto == null ? 0 : bruto.length });
    if (!g.ok) return { ok: false, codigo: g.codigo, erro: 'Não foi possível gravar o backup. Seus dados anteriores continuam como estavam. ' + g.erro };
    dados = novo; status = 'ok'; erroCarga = null; memoriaValida = false;
    return { ok: true, copia };
  }

  function iniciarVazio() {
    if (status !== 'corrompido') return { ok: false, erro: 'Só é possível recomeçar a partir do modo de recuperação.' };
    if (versaoFutura) return { ok: false, codigo: 'VERSAO_NOVA', erro: 'Os dados deste aparelho são de uma versão mais nova do app. Recarregue/atualize o app em vez de recomeçar.' };
    const novo = dadosVazios();
    novo.revision = 1;
    novo.log.push({ id: uid(), em: agora(), descricao: 'Recomeçou do zero. Os dados com problema ficaram em uma cópia de segurança.' });
    // Garante a cópia do que estiver na chave principal antes de substituir (sem duplicar).
    try { const b = ler(); if (b != null) preservarCopia('wburger-corrompido-', b); }
    catch (e) { return { ok: false, erro: 'Não foi possível guardar uma cópia dos dados com problema. Nada foi alterado. ' + e.message }; }
    const g = gravarPrincipal(JSON.stringify(novo));
    if (!g.ok) return g;
    dados = novo; status = 'ok'; erroCarga = null; memoriaValida = false;
    return { ok: true };
  }

  function estadoCapacidade() {
    let uso = 0;
    try { uso = tamanhoBackend(backend); } catch { /* ignora */ }
    if (!capacidade) return { uso, limite: null, pct: null, nivel: 'desconhecido', fonte: null };
    const pct = uso / capacidade.limite;
    const nivel = pct >= LIMITE_SEGURO ? 'critico' : pct >= LIMITE_ALERTA ? 'alerta' : 'ok';
    return { uso, limite: capacidade.limite, pct, nivel, fonte: capacidade.fonte, em: capacidade.em, minimo: !!capacidade.minimo };
  }

  // Mede a capacidade real deste navegador e guarda o resultado (usado para o aviso e o bloqueio preventivo).
  function medirEGuardarCapacidade() {
    const r = medirCapacidade(backend);
    capacidade = { limite: r.limite, fonte: 'medido', minimo: r.minimo, em: agora(), ua: globalThis.navigator?.userAgent || '' };
    try { backend.setItem(CHAVE_CAPACIDADE, JSON.stringify(capacidade)); } catch { /* sem espaço: só na memória */ }
    return estadoCapacidade();
  }

  // Remede se nunca mediu, se o navegador mudou ou se a medição tem mais de 30 dias.
  function capacidadeDesatualizada() {
    if (!capacidade || capacidade.fonte !== 'medido') return true;
    if ((capacidade.ua || '') !== (globalThis.navigator?.userAgent || '')) return true;
    return !capacidade.em || Date.now() - new Date(capacidade.em).getTime() > 30 * 86400000;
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
      capacidade: estadoCapacidade(),
    };
  }

  return {
    carregar, atualizar, exportar, analisarBackup, restaurar, iniciarVazio, diagnostico,
    capacidade: estadoCapacidade, medirCapacidade: medirEGuardarCapacidade, capacidadeDesatualizada,
    obter: () => dados, status: () => status, erro: () => erroCarga, aviso: () => aviso,
    versaoFutura: () => versaoFutura, memoriaValida: () => memoriaValida,
    brutoCorrompido: () => { try { return ler(); } catch { return null; } },
    marcarBackup: () => atualizar((d) => { d.settings.ultimoBackup = agora(); }, 'Backup exportado'),
  };
}
