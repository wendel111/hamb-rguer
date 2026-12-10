// Service Worker: guarda os arquivos do app para abrir sem internet. Não mexe nos dados do usuário.
// Ao alterar qualquer arquivo do app, aumente o número de VERSAO para forçar a atualização.
const VERSAO = 'wburger-shell-v2';
const ARQUIVOS = ['./', './index.html', './manifest.json', './css/styles.css', './js/app.js', './js/router.js', './js/storage.js', './js/utils.js',
  './js/calculations/units.js', './js/calculations/inventory.js', './js/modules/dashboard.js', './js/modules/ingredients.js', './js/modules/inventory.js', './js/modules/settings.js', './assets/icons/icon.svg', './assets/icons/icon-192.png', './assets/icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSAO).then((c) => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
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
