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
import { conta, usuarios } from './modules/account.js';
import { migracao } from './modules/migration.js';
import { exigirAcesso, vigiarAcesso } from './auth/fluxo.js';
import { podeAcessar, pode } from './auth/permissoes.js';
import { criarApi } from './dados/api.js';
import { criarStoreRemota } from './dados/store-remota.js';
import { criarSincronia, vigiarFonteLocal } from './dados/sincronia.js';
import { telaCarregando, telaErroAcesso } from './auth/telas.js';
import { sair } from './auth/servico.js';

addEventListener('error', (e) => toast('Erro inesperado: ' + e.message, 'erro'));
addEventListener('unhandledrejection', (e) => toast('Erro inesperado: ' + (e.reason?.message || e.reason), 'erro'));

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('Modo offline indisponível:', e.message));
}

let backend, backendReal = true;
try {
  backend = window.localStorage;
  backend.setItem('wburger-teste', '1'); backend.removeItem('wburger-teste');
} catch { backend = criarMemoria(); backendReal = false; }

const elApp = document.getElementById('app');
const elNav = document.getElementById('nav');

// Nada do app (nem a store com os dados locais) abre antes de o acesso ser confirmado no Supabase.
const acesso = await exigirAcesso({ el: elApp, storage: backend });

// Uma fonte por vez, definida pela empresa no banco: ou todos os aparelhos gravam no Supabase, ou cada um no
// próprio localStorage (modo anterior). O app nunca grava nos dois.
let store, sincronia = null;
if (acesso.fonte === 'supabase') {
  sincronia = criarSincronia({ elApp, redesenhar: () => router.desenhar() });
  store = criarStoreRemota({ api: criarApi(acesso.org.id), nomeEmpresa: acesso.org.nome, ...sincronia });
  for (;;) {
    telaCarregando(elApp, 'Carregando os dados da empresa…');
    const r = await store.carregar();
    if (r.status === 'ok') break;
    if (await telaErroAcesso(elApp, r.erro) === 'sair') { await sair(); location.reload(); await new Promise(() => {}); }
  }
  document.body.classList.remove('modo-auth');
} else {
  store = criarStore(backend);
  store.carregar();
}

function aplicarTema(t) {
  const h = document.documentElement;
  if (t === 'claro') h.dataset.theme = 'light';
  else if (t === 'escuro') h.dataset.theme = 'dark';
  else h.removeAttribute('data-theme');
}
aplicarTema(store.obter().settings.tema);

const ctx = {
  store, backendReal, aplicarTema, persistente: null, rerender: () => router.desenhar(),
  acesso, podeAcessar: (rota) => podeAcessar(acesso.papel, rota), pode: (acao) => pode(acesso.papel, acao),
};
const emRecuperacao = () => ['corrompido', 'erro', 'desatualizado'].includes(store.status());
const avisoRecuperacao = (c, el) => { el.innerHTML = '<h1>Dados em recuperação</h1><p class="card erro">Os dados deste aparelho precisam ser recuperados antes de continuar. Peça ao proprietário para entrar e abrir Configurações. Nada foi apagado.</p>'; };
const tela = (fn) => (c, el) => (emRecuperacao() ? (c.podeAcessar('config') ? telaRecuperacao(c, el) : avisoRecuperacao(c, el)) : fn(c, el));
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
    { id: 'migracao', titulo: 'Migração', nav: false, grupo: 'mais', render: tela(migracao) },
    { id: 'conta', titulo: 'Minha conta', nav: false, grupo: 'mais', render: conta },
    { id: 'usuarios', titulo: 'Usuários', nav: false, grupo: 'mais', render: usuarios },
  ],
  ctx, elApp, elNav,
  podeAcessar: ctx.podeAcessar,
  aoNegar: (rota) => toast(`Seu papel não tem acesso a ${rota.titulo}.`, 'erro'),
});

vigiarAcesso(acesso, { aviso: (t) => toast(t, 'erro') });
if (sincronia) sincronia.iniciar(store);
else if (acesso.bancoPronto) vigiarFonteLocal(acesso.org.id);

// Mede a capacidade real do localStorage deste navegador (varia entre navegadores) depois da primeira tela.
// O resultado alimenta o aviso preventivo e o bloqueio de gravações sem margem segura.
if (!sincronia && backendReal && store.capacidadeDesatualizada()) {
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
