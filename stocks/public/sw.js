/* Mode hors ligne : garde l'application (pas les données) pour l'ouvrir sans Wi-Fi. Réseau d'abord, copie sinon. */
const C = 'mb-stocks-__MB_VERSION__';
const SHELL = ['./', 'index.html', 'app.js?v=__MB_VERSION__', 'ar.js?v=__MB_VERSION__', 'style.css?v=__MB_VERSION__', 'logo.png', 'logo-blanc.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(C).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== C).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const cp = r.clone(); caches.open(C).then(c => c.put(e.request, cp)); } return r; })
    .catch(() => caches.match(e.request).then(r => r || caches.match('index.html'))));
});
