// Funções de apoio. Nada aqui depende da tela, exceto toast() e baixarArquivo().
import { formatarMoeda, arredMoeda } from './calculations/money.js';
// UUID v4. randomUUID só existe em HTTPS/localhost; em http:// na rede local (celular testando) usa getRandomValues.
export const uid = () => {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  const b = c?.getRandomValues ? c.getRandomValues(new Uint8Array(16)) : Uint8Array.from({ length: 16 }, () => Math.floor(Math.random() * 256));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

export const agora = () => new Date().toISOString();

export const fmtData = (iso) => {
  if (!iso) return '—';
  const s = String(iso);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [a, m, d] = s.split('-');
    return `${d}/${m}/${a}`;
  }
  return new Date(s).toLocaleString('pt-BR');
};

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
export const fmtMoeda = (v) => formatarMoeda(v);
// Valor para planilha (CSV brasileiro): sempre 2 casas, vírgula decimal, arredondado no centavo.
export const moedaCSV = (v) => arredMoeda(+v || 0).toFixed(2).replace('.', ',');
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
export const fmtPct = (v) => `${(+v || 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;

// Datas de calendário (AAAA-MM-DD). Evitam fuso horário nos filtros por período.
export function isoDia(data = new Date()) {
  // Uma data pura (AAAA-MM-DD) já está no calendário local: não passe por new Date(), que a leria como UTC.
  if (typeof data === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data)) return data;
  const d = data instanceof Date ? data : new Date(data);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
// Dia local de um registro. Aceita data pura (lançamentos) ou carimbo completo em UTC (vendas, produções).
// Usar o fuso local evita que uma venda das 22h caia no dia seguinte.
export const diaDe = (valor) => {
  if (!valor) return '';
  const s = String(valor);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : isoDia(new Date(s));
};
export const hoje = () => isoDia();
export const inicioDoMes = (data = new Date()) => `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, '0')}-01`;
export const fimDoMes = (data = new Date()) => {
  const d = new Date(data.getFullYear(), data.getMonth() + 1, 0);
  return isoDia(d);
};
export const fmtDia = (iso) => {
  const d = diaDe(iso);
  if (!d) return '—';
  const [a, m, dia] = d.split('-');
  return `${dia}/${m}/${a}`;
};
export const noIntervalo = (iso, de, ate) => {
  const d = diaDe(iso);
  return (!de || d >= de) && (!ate || d <= ate);
};
export const dentroDe = (iso, dias) => {
  const limite = new Date();
  limite.setDate(limite.getDate() - dias);
  return new Date(iso).getTime() >= limite.getTime();
};

export function baixarCSV(nome, linhas) {
  const texto = linhas.map((l) => l.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
  baixarArquivo(nome, '\ufeff' + texto, 'text/csv;charset=utf-8');
}

export const soma = (lista, fn = (x) => x) => lista.reduce((a, x) => a + (+fn(x) || 0), 0);
