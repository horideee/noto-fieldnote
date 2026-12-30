// 電波がないときも記録するページを開けるようにする。つながるときは必ず新しいほうを使う。
const C = 'kiroku-1';
const FILES = ['./', 'kiroku.css', 'base.js', 'voice.js', 'kiroku.js', 'lame.min.js', 'manifest.json', 'icon-180.png', '../player.js', '../player.css', ...['kao1', 'kao2', 'kao3', 'uta1', 'uta2', 'uta3'].map(n => `../koe/${n}.png`)];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(C).then(c => c.addAll(FILES))); });
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  // 電波が弱くて返事がこないときは、3秒でしまってあるほうを出す
  const old = () => caches.match(e.request, { ignoreSearch: true });
  e.respondWith(new Promise((ok, ng) => {
    const t = setTimeout(async () => { const c = await old(); if (c) ok(c); }, 3000);
    fetch(u.href, { cache: 'no-cache' }).then(r => { clearTimeout(t); if (r.ok) { const copy = r.clone(); caches.open(C).then(c => c.put(e.request, copy)); } ok(r); }, async x => { clearTimeout(t); const c = await old(); if (c) ok(c); else ng(x); });
  }));
});
