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
