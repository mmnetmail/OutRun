// A página vem sempre da rede (a versão mais recente); sem rede, abre a última guardada.
// Os ficheiros com ?v=N não mudam dentro de uma versão, por isso vêm da cópia guardada.
const CACHE = 'outrun';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.endsWith('/version.json')) return;
  e.respondWith(e.request.mode === 'navigate' ? page(url) : asset(url));
});
async function page(url) {
  const cache = await caches.open(CACHE), key = url.origin + url.pathname, saved = await cache.match(key);
  const ctl = new AbortController(), timer = saved && setTimeout(() => ctl.abort(), 5000);
  try {
    const r = await fetch(url.href, { cache: 'no-cache', signal: ctl.signal });
    if (r.ok) await cache.put(key, r.clone());
    return r.ok || !saved ? r : saved;
  } catch (err) { if (saved) return saved; throw err; } finally { clearTimeout(timer); }
}
async function asset(url) {
  const cache = await caches.open(CACHE), saved = await cache.match(url.href);
  if (saved) return saved;
  const r = await fetch(url.href, { cache: 'no-cache' });
  if (r.ok) {
    for (const k of await cache.keys()) if (new URL(k.url).pathname === url.pathname) await cache.delete(k);
    await cache.put(url.href, r.clone());
  }
  return r;
}
