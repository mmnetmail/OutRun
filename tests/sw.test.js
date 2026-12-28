import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const ORIGIN = 'https://exemplo.test';
function worker() {
  const store = new Map(), on = {}, net = { version: 1, online: true, slow: false, calls: [] };
  const key = k => typeof k === 'string' ? k : k.url;
  const cache = { match: async k => store.get(key(k))?.clone(), put: async (k, r) => { store.set(key(k), r); }, delete: async k => store.delete(key(k)), keys: async () => [...store.keys()].map(url => ({ url })) };
  const fetch = (u, o = {}) => { net.calls.push(u); return new Promise((ok, no) => {
    if (!net.online) return no(new TypeError('sem rede'));
    if (net.slow) { o.signal?.addEventListener('abort', () => no(new Error('abort'))); return; }
    ok(new Response(`${new URL(u).pathname} v${net.version}`));
  }); };
  vm.runInNewContext(readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), {
    self: { addEventListener: (n, f) => { on[n] = f; }, skipWaiting() {}, clients: { claim() {} } }, caches: { open: async () => cache },
    fetch, URL, AbortController, location: { origin: ORIGIN }, setTimeout: (f, ms) => setTimeout(f, ms / 100), clearTimeout,
  });
  const get = async (path, mode = 'cors') => { let r; on.fetch({ request: { url: ORIGIN + path, method: 'GET', mode }, respondWith: p => { r = p; } }); return r && (await r).text(); };
  return { get, net, store };
}
test('a página vem da rede; os ficheiros da versão vêm da cópia guardada', async () => {
  const { get, net, store } = worker();
  await get('/', 'navigate'); await get('/app.js?v=1'); net.version = 2;
  assert.equal(await get('/', 'navigate'), '/ v2');
  assert.equal(await get('/app.js?v=1'), '/app.js v1');
  assert.equal(await get('/app.js?v=2'), '/app.js v2');
  assert.deepEqual([...store.keys()], [ORIGIN + '/', ORIGIN + '/app.js?v=2']);
});
test('sem rede ou com rede lenta abre a última versão', async () => {
  const { get, net } = worker();
  await get('/?x=1', 'navigate'); await get('/app.js?v=1'); net.online = false;
  assert.equal(await get('/', 'navigate'), '/ v1'); assert.equal(await get('/app.js?v=1'), '/app.js v1');
  net.online = true; net.slow = true; assert.equal(await get('/', 'navigate'), '/ v1');
});
test('não mexe no version.json nem nos mapas', async () => {
  const { get } = worker(); assert.equal(await get('/version.json'), undefined);
});
