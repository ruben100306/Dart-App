// Offline support: network first (so updates arrive immediately), cache as fallback.
const CACHE = 'dartapp-v17';
const ASSETS = ['./', 'index.html', 'css/app.css', 'css/fonts.css', 'fonts/barlow-400.woff2', 'fonts/barlow-500.woff2', 'fonts/barlow-600.woff2', 'fonts/barlow-700.woff2', 'fonts/barlow-condensed-500.woff2', 'fonts/barlow-condensed-700.woff2', 'fonts/barlow-condensed-800.woff2', 'manifest.json', 'icons/icon.svg', 'js/app.js', 'js/board.js', 'js/checkout.js', 'js/game.js', 'js/bot.js', 'js/vision.js', 'js/learn.js', 'js/learndata.js', 'js/pair.js', 'js/profiles.js', 'js/training.js', 'js/storage.js', 'js/safety.js', 'js/trainui.js', 'js/stats.js', 'js/party.js', 'js/partyui.js', 'js/vendor/peerjs.min.js', 'js/vendor/qrcode.js'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || (u.origin !== location.origin && !u.host.includes('fonts.'))) return;
  e.respondWith(fetch(e.request).then((r) => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then((x) => x.put(e.request, c)); } return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: u.origin === location.origin })));
});
