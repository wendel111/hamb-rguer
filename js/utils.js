// Funções de apoio. Nada aqui depende da tela, exceto toast() e baixarArquivo().
export const uid = () =>
  globalThis.crypto?.randomUUID?.() ??
  'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

export const agora = () => new Date().toISOString();

export const fmtData = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR') : '—');

export const fmtBytes = (n) =>
  n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(2)} MB`;

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function diasDesde(iso) {
  if (!iso) return null;
  return Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
}

export function toast(msg, tipo = 'ok') {
  const box = document.getElementById('toasts');
  if (!box) return;
  const t = document.createElement('div');
  t.className = 'toast ' + tipo;
  t.textContent = msg;
  box.append(t);
  setTimeout(() => t.remove(), tipo === 'erro' ? 9000 : 3500);
}

export function baixarArquivo(nome, texto, tipo = 'application/json') {
  const url = URL.createObjectURL(new Blob([texto], { type: tipo }));
  const a = Object.assign(document.createElement('a'), { href: url, download: nome });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// Interpreta números digitados no padrão brasileiro ("1.234,56" ou "12,5"). Vazio ou inválido vira NaN.
export function parseNum(v) {
  let s = String(v ?? '').trim();
  if (!s) return NaN;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  return /^-?\d*\.?\d+$/.test(s) ? Number(s) : NaN;
}
// Arredondamento só na apresentação.
export const fmtMoeda = (v) => (+v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const fmtNum = (v) => (+v || 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
export function fmtQtd(base, tipo) {
  const n = +base || 0;
  if (tipo === 'massa') return Math.abs(n) >= 1000 ? `${fmtNum(n / 1000)} kg` : `${fmtNum(n)} g`;
  if (tipo === 'volume') return Math.abs(n) >= 1000 ? `${fmtNum(n / 1000)} L` : `${fmtNum(n)} ml`;
  return `${fmtNum(n)} un`;
}
export function fmtCustoUnit(custoBase, tipo) {
  if (tipo === 'massa') return `${fmtMoeda(custoBase * 1000)}/kg`;
  if (tipo === 'volume') return `${fmtMoeda(custoBase * 1000)}/L`;
  return `${fmtMoeda(custoBase)}/un`;
}
