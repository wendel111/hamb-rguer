import { criarStore, criarMemoria } from './storage.js';
import { iniciarRouter } from './router.js';
import { toast } from './utils.js';
import { inicio } from './modules/dashboard.js';
import { estoque } from './modules/inventory.js';
import { configuracoes, telaRecuperacao } from './modules/settings.js';

let backend, backendReal = true;
try {
  backend = window.localStorage;
  backend.setItem('wburger-teste', '1'); backend.removeItem('wburger-teste');
} catch { backend = criarMemoria(); backendReal = false; }

const store = criarStore(backend);
store.carregar();

function aplicarTema(t) {
  const h = document.documentElement;
  if (t === 'claro') h.dataset.theme = 'light';
  else if (t === 'escuro') h.dataset.theme = 'dark';
  else h.removeAttribute('data-theme');
}
aplicarTema(store.obter().settings.tema);

const ctx = { store, backendReal, aplicarTema, persistente: null, rerender: () => router.desenhar() };
const emRecuperacao = () => ['corrompido', 'erro'].includes(store.status());
const tela = (fn) => (c, el) => (emRecuperacao() ? telaRecuperacao(c, el) : fn(c, el));
const svg = (p) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;

const router = iniciarRouter({
  rotas: [
    { id: 'inicio', titulo: 'Início', icone: svg('<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/>'), render: tela(inicio) },
    { id: 'estoque', titulo: 'Estoque', icone: svg('<path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/>'), render: tela(estoque) },
    { id: 'config', titulo: 'Configurações', icone: svg('<circle cx="12" cy="12" r="3"/><path d="M19 12a7 7 0 0 0-.1-1.2l2-1.5-2-3.4-2.3 1a7 7 0 0 0-2-1.2L14.2 3h-4l-.4 2.7a7 7 0 0 0-2 1.2l-2.3-1-2 3.4 2 1.5A7 7 0 0 0 5 12c0 .4 0 .8.1 1.2l-2 1.5 2 3.4 2.3-1a7 7 0 0 0 2 1.2l.4 2.7h4l.4-2.7a7 7 0 0 0 2-1.2l2.3 1 2-3.4-2-1.5c.1-.4.1-.8.1-1.2z"/>'), render: tela(configuracoes) },
  ],
  ctx, elApp: document.getElementById('app'), elNav: document.getElementById('nav'),
});

addEventListener('error', (e) => toast('Erro inesperado: ' + e.message, 'erro'));
addEventListener('unhandledrejection', (e) => toast('Erro inesperado: ' + (e.reason?.message || e.reason), 'erro'));

// Pede ao navegador para não apagar os dados do app quando faltar espaço no aparelho.
navigator.storage?.persist?.().then((ok) => { ctx.persistente = ok; }).catch(() => {});

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('Modo offline indisponível:', e.message));
}
