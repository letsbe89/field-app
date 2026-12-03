// 앱 화면(HTML·JS·CSS·아이콘)을 보관해 네트워크 없이도 열리게 한다(요청서 2-5).
// 네트워크 우선 → 실패하면 보관본. 처음 설치할 때 index.html이 가리키는 파일을 미리 받아 둔다.
const CACHE = 'field-shell-v3';
const SCOPE = new URL(self.registration.scope);

async function precache() {
  const c = await caches.open(CACHE);
  const res = await fetch(SCOPE.href, { cache: 'reload' });
  if (!res.ok) return;
  const html = await res.clone().text();
  await c.put(SCOPE.href, res);
  const urls = new Set([...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => new URL(m[1], SCOPE).href));
  await Promise.all([...urls].filter((u) => u.startsWith(SCOPE.href)).map(async (u) => {
    try { const r = await fetch(u, { cache: 'reload' }); if (r.ok) await c.put(u, r); } catch { /* 다음 방문 때 보관 */ }
  }));
}

// 처음 설치(아직 제어 중인 옛 워커가 없을 때)만 바로 켜고, 업데이트는 앱의 '지금 적용' 버튼을 받은 뒤에 켠다
self.addEventListener('install', (e) => e.waitUntil((async () => {
  await precache().catch(() => {});
  if (!self.registration.active) await self.skipWaiting();
})()));
self.addEventListener('message', (e) => { if (e.data === 'SKIP_WAITING') self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname)) return;
  const key = req.mode === 'navigate' ? SCOPE.href : url.href.split('#')[0];
  e.respondWith((async () => {
    try {
      const res = await fetch(req);
      if (res.ok && !res.redirected && res.type === 'basic') {
        const c = await caches.open(CACHE);
        await c.put(key, res.clone());
      }
      return res;
    } catch (err) {
      const hit = await caches.match(key);
      if (hit) return hit;
      throw err;
    }
  })());
});
