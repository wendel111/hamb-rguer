// Service Worker: guarda os arquivos do app para abrir sem internet. Não mexe nos dados do usuário.
// Ao alterar qualquer arquivo do app, aumente o número de VERSAO para forçar a atualização.
const VERSAO = 'wburger-shell-v11';
const ARQUIVOS = ['./', './index.html', './manifest.json', './css/styles.css', './css/components.css', './css/auth.css', './vendor/supabase/supabase-2.120.0.js', './js/app.js', './js/router.js', './js/storage.js', './js/utils.js', './js/ui.js',
  './js/calculations/units.js', './js/calculations/inventory.js', './js/calculations/recipes.js', './js/calculations/sales.js', './js/calculations/finance.js', './js/calculations/suppliers.js', './js/calculations/diagnostics.js', './js/calculations/money.js', './js/calculations/purchases.js', './js/calculations/dre.js',
  './js/modules/dashboard.js', './js/modules/ingredients.js', './js/modules/inventory.js', './js/modules/recipes.js', './js/modules/products.js', './js/modules/production.js',
  './js/modules/sales.js', './js/modules/suppliers.js', './js/modules/finance.js', './js/modules/reports.js', './js/modules/more.js', './js/modules/settings.js', './js/modules/account.js', './js/modules/migration.js',
  './js/dados/mapa.js', './js/dados/api.js', './js/dados/store-remota.js', './js/dados/importador.js', './js/dados/sincronia.js',
  './js/auth/config.js', './js/auth/cliente.js', './js/auth/servico.js', './js/auth/permissoes.js', './js/auth/vinculo.js', './js/auth/telas.js', './js/auth/fluxo.js',
  './assets/icons/icon.svg', './assets/icons/icon-192.png', './assets/icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSAO).then((c) => c.addAll(ARQUIVOS.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('wburger-shell-') && k !== VERSAO).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(caches.open(VERSAO).then(async (cache) => {
    const guardado = await cache.match(req, { ignoreSearch: true });
    const rede = fetch(req).then((r) => { if (r.ok) cache.put(req, r.clone()); return r; }).catch(() => null);
    return guardado || (await rede) || (req.mode === 'navigate' ? cache.match('./index.html') : Response.error());
  }));
});
