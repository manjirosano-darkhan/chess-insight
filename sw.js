// Работа без интернета. При каждом выпуске новой версии меняйте VERSION.
const VERSION = 'v4';
const CACHE = `chess-insight-${VERSION}`;
const FILES = ['./', 'index.html', 'style.css', 'manifest.webmanifest', 'LICENSES.txt', 'privacy.html', 'js/app.js', 'js/account.js', 'js/cloud.js', 'js/config.js', 'js/board.js', 'js/core.js', 'js/engine.js', 'js/games.js', 'js/openings.js', 'js/performance.js', 'js/sound.js',
  'lib/chess.js', 'data/openings.json', 'engine/stockfish-19-lite-single.js', 'engine/stockfish-19-lite-single.wasm',
  'icons/icon-180.png', 'icons/icon-192.png', ...['w', 'b'].flatMap(c => [...'KQRBNP'].map(p => `pieces/${c}${p}.svg`))];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))));
});
self.addEventListener('message', e => { if (e.data === 'activate') self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('chess-insight-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async c => (await c.match(e.request, { ignoreSearch: true })) || fetch(e.request)));
});
