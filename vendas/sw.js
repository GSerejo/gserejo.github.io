// App /vendas: a página abre mesmo sem internet (última versão salva). Os dados (/api) nunca ficam em cache.
const CACHE = 'vendas-v1';
const BASE = ['/vendas/', '/vendas/manifest.webmanifest', '/vendas/icone-192.png', '/vendas/icone-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(BASE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !u.pathname.startsWith('/vendas/')) return;
  // rede primeiro (sempre a versão nova); sem internet, usa a cópia salva
  const chave = e.request.mode === 'navigate' ? '/vendas/' : e.request;
  e.respondWith(
    fetch(e.request)
      .then((r) => {
        if (r.ok && r.type === 'basic') { const copia = r.clone(); caches.open(CACHE).then((c) => c.put(chave, copia)); }
        return r;
      })
      .catch(() => caches.match(chave).then((r) => r || Response.error()))
  );
});
