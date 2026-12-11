import { criarStore, criarMemoria } from './storage.js';
import { iniciarRouter } from './router.js';
import { toast } from './utils.js';
import { inicio } from './modules/dashboard.js';
import { estoque } from './modules/inventory.js';
import { cardapio } from './modules/recipes.js';
import { vender } from './modules/sales.js';
import { mais } from './modules/more.js';
import { financeiro } from './modules/finance.js';
import { fornecedores } from './modules/suppliers.js';
import { relatorios } from './modules/reports.js';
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
const emRecuperacao = () => ['corrompido', 'erro', 'desatualizado'].includes(store.status());
const tela = (fn) => (c, el) => (emRecuperacao() ? telaRecuperacao(c, el) : fn(c, el));
const svg = (p) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;

const router = iniciarRouter({
  rotas: [
    { id: 'inicio', titulo: 'Início', icone: svg('<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/>'), render: tela(inicio) },
    { id: 'estoque', titulo: 'Estoque', icone: svg('<path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/>'), render: tela(estoque) },
    { id: 'cardapio', titulo: 'Cardápio', icone: svg('<path d="M4 4h16v16H4z"/><path d="M8 8h8M8 12h8M8 16h5"/>'), render: tela(cardapio) },
    { id: 'vender', titulo: 'Vender', icone: svg('<path d="M6 3h12l2 5-8 13L4 8z"/><path d="M4 8h16M9 8a3 3 0 0 0 6 0"/>'), render: tela(vender) },
    { id: 'mais', titulo: 'Mais', grupo: 'mais', icone: svg('<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>'), render: tela(mais) },
    { id: 'financeiro', titulo: 'Financeiro', nav: false, grupo: 'mais', render: tela(financeiro) },
    { id: 'fornecedores', titulo: 'Fornecedores', nav: false, grupo: 'mais', render: tela(fornecedores) },
    { id: 'relatorios', titulo: 'Relatórios', nav: false, grupo: 'mais', render: tela(relatorios) },
    { id: 'config', titulo: 'Configurações', nav: false, grupo: 'mais', render: tela(configuracoes) },
  ],
  ctx, elApp: document.getElementById('app'), elNav: document.getElementById('nav'),
});

addEventListener('error', (e) => toast('Erro inesperado: ' + e.message, 'erro'));
addEventListener('unhandledrejection', (e) => toast('Erro inesperado: ' + (e.reason?.message || e.reason), 'erro'));

// Mede a capacidade real do localStorage deste navegador (varia entre navegadores) depois da primeira tela.
// O resultado alimenta o aviso preventivo e o bloqueio de gravações sem margem segura.
if (backendReal && store.capacidadeDesatualizada()) {
  setTimeout(() => {
    try {
      const antes = store.capacidade().nivel;
      const c = store.medirCapacidade();
      // Avisa sem redesenhar a tela (não apaga um formulário em preenchimento).
      if (c.nivel !== antes && (c.nivel === 'alerta' || c.nivel === 'critico')) {
        toast(`Armazenamento em ${Math.round(c.pct * 100)}% da capacidade deste navegador. Baixe um backup em Configurações.`, 'erro');
      }
    } catch (e) { console.warn('Não foi possível medir o armazenamento:', e.message); }
  }, 1500);
}

// Pede ao navegador para não apagar os dados do app quando faltar espaço no aparelho.
navigator.storage?.persist?.().then((ok) => { ctx.persistente = ok; }).catch(() => {});

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('Modo offline indisponível:', e.message));
}
