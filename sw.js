/* Service Worker — REQUISIÇÃO ELTON
   - App funciona OFFLINE (app shell + SDK Firebase em cache)
   - Sempre busca a versão nova quando ONLINE (network-first no HTML)
   - Ativa a nova versão imediatamente (skipWaiting) para forçar atualização
   - v3.25.12: a subpasta /protocolo-nfe/ (BPO, mesmo domínio) é IGNORADA
     por completo — nunca cacheia nem responde por ela, para o HTML da BPO
     não sobrescrever o cache do Requisição. App-shell = só a raiz/index
     do próprio app (escopo deste SW).
*/
const CACHE = 'req-elton-v3-25-12';
const CORE = [
  './',
  './index.html',
  './manifest.json',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  'https://www.gstatic.com/firebasejs/9.22.1/firebase-app-compat.js',
  'https://www.gstatic.com/firebasejs/9.22.1/firebase-database-compat.js'
];

// Caminho do escopo deste SW (ex.: /requisicao-elton/). Só ele é app-shell.
function escopoPath() {
  try { return new URL(self.registration.scope).pathname; } catch (e) { return '/'; }
}
function ehProtocoloNfe(pathname) {
  return pathname.indexOf('/protocolo-nfe/') !== -1 || pathname.endsWith('/protocolo-nfe');
}
function ehAppShell(url) {
  const escopo = escopoPath();
  return url.pathname === escopo
    || url.pathname === escopo + 'index.html'
    || (escopo === '/' && (url.pathname === '/' || url.pathname === '/index.html'));
}

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.all(CORE.map(u => c.add(new Request(u, { cache: 'reload' })).catch(() => {})));
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
    const clients = await self.clients.matchAll({ type: 'window' });
    clients.forEach(c => { try { c.postMessage({ type: 'SW_UPDATED', cache: CACHE }); } catch(err) {} });
  })());
});

self.addEventListener('message', e => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
  if (e.data && e.data.type === 'CACHE_URLS' && Array.isArray(e.data.urls)) {
    const urls = e.data.urls.filter(u => {
      try { return !ehProtocoloNfe(new URL(u, location.href).pathname); } catch (err) { return false; }
    });
    e.waitUntil(caches.open(CACHE).then(c =>
      Promise.all(urls.map(u => c.add(u).catch(() => {})))
    ));
  }
});

async function networkFirstHTML(req, cacheKey) {
  const c = await caches.open(CACHE);
  try {
    const fresh = await fetch(req, { cache: 'no-store' });
    if (fresh && fresh.ok) {
      await c.put(cacheKey || './index.html', fresh.clone());
      return fresh;
    }
    return (await c.match(cacheKey || './index.html')) || (await c.match('./')) || fresh;
  } catch (e) {
    return (await c.match(req)) || (await c.match('./index.html')) || (await c.match('./'));
  }
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch (e) { return; }

  // BPO (/protocolo-nfe/): nem cachear, nem responder — rede direta.
  if (ehProtocoloNfe(url.pathname)) return;

  if (url.hostname === 'www.gstatic.com' && url.pathname.indexOf('/firebasejs/') !== -1) {
    e.respondWith((async () => {
      const c = await caches.open(CACHE);
      const hit = await c.match(req);
      if (hit) return hit;
      try {
        const r = await fetch(req);
        c.put(req, r.clone()).catch(() => {});
        return r;
      } catch (err) { return hit; }
    })());
    return;
  }

  if (url.origin !== location.origin) return;

  // App-shell somente: raiz/index do próprio app. Qualquer outro HTML
  // (outra página do mesmo domínio) passa direto, sem tocar no cache.
  if (ehAppShell(url)) { e.respondWith(networkFirstHTML(req)); return; }
  if (url.pathname === escopoPath() + 'manifest.json') { e.respondWith(networkFirstHTML(req, './manifest.json')); return; }
  if (req.mode === 'navigate' || (req.headers.get('accept') || '').indexOf('text/html') !== -1) return;

  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(req);
    if (hit) {
      fetch(req).then(r => { if (r && r.ok) c.put(req, r.clone()); }).catch(() => {});
      return hit;
    }
    try {
      const r = await fetch(req);
      if (r && r.ok) c.put(req, r.clone());
      return r;
    } catch (err) { return hit; }
  })());
});
