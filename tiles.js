// Mapa guardado no iPhone: descarrega a faixa ao longo do trajeto e lê dela as estradas.
const HOST = 'https://tiles.openfreemap.org/', CACHE = 'outrun-map', DETAIL = 14, MAX_TILES = 6000;
const TILE = /\/(\d+)\/(\d+)\/(\d+)\.pbf$/;
export const tileAt = (p, z) => {
  const n = 2 ** z, s = Math.sin(p[0] * Math.PI / 180);
  return [Math.floor((p[1] + 180) / 360 * n), Math.floor((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n)];
};
// Quadrados do mapa junto ao trajeto: 600 m para cada lado no detalhe máximo, mais folga ao longe.
export function tilesAlong(points) {
  const out = new Map();
  for (let z = DETAIL; z >= 6; z--) {
    const size = 40075016 * Math.cos(points[0][0] * Math.PI / 180) / 2 ** z, side = z === DETAIL ? 600 : size * 0.6; let last = null;
    for (const p of points) {
      if (last && Math.abs(p[0] - last[0]) * 110574 + Math.abs(p[1] - last[1]) * 85000 < size / 8) continue;
      last = p; const dy = side / 110574, dx = dy / Math.cos(p[0] * Math.PI / 180);
      for (const y of [-dy, 0, dy]) for (const x of [-dx, 0, dx]) { const t = [z, ...tileAt([p[0] + y, p[1] + x], z)]; out.set(t.join('/'), t); }
    }
  }
  return [...out.values()];
}
const store = () => globalThis.caches ? caches.open(CACHE) : null;
const tileKey = path => `${HOST}tile/${path}`;     // sem a data da versão: o mapa guardado serve depois de uma atualização
let template = null;
async function tileUrl(z, x, y) {
  if (!template) { const j = JSON.parse(new TextDecoder().decode(await load(HOST + 'planet'))); template = j.tiles[0]; }
  return template.replace('{z}', z).replace('{x}', x).replace('{y}', y);
}
async function get(url, signal) {
  const r = await fetch(url, { signal });
  if (r.status === 404 || r.status === 204) return new ArrayBuffer(0);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.arrayBuffer();
}
// Tudo o que o mapa pede passa por aqui.
export async function load(url, signal) {
  const cache = await store()?.catch(() => null), tile = url.match(TILE) && !url.includes('/fonts/') ? url.match(TILE).slice(1).join('/') : null;
  const key = tile ? tileKey(tile) : url, saved = await cache?.match(key);
  const changes = /\/(styles\/[^/]+|planet)$/.test(url);   // estilo e índice: rede primeiro, cópia se falhar
  if (saved && !changes) return saved.arrayBuffer();
  try {
    const limit = saved && !signal ? AbortSignal.timeout(4000) : signal, data = await get(url, limit);
    if (!tile) await cache?.put(key, new Response(data)).catch(() => {});
    return data;
  } catch (err) { if (saved) return saved.arrayBuffer(); throw err; }
}
// Descarrega o que falta. progress(feitos, total, bytes); devolve {bytes, failed, full}.
export async function download(points, progress, signal) {
  const cache = await store(), tiles = tilesAlong(points); let done = 0, bytes = 0, failed = 0, full = false, next = 0;
  if (!cache) throw new Error('sem armazenamento');
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < tiles.length && !full && !signal.aborted) {
      const [z, x, y] = tiles[next++], key = tileKey(`${z}/${x}/${y}`);
      try {
        if (!await cache.match(key)) {
          const data = await get(await tileUrl(z, x, y), signal);
          try { await cache.put(key, new Response(data)); bytes += data.byteLength; } catch { full = true; }
        }
      } catch { if (!signal.aborted) failed++; }
      progress(++done, tiles.length, bytes);
    }
  }));
  if (!signal.aborted) {
    const keys = (await cache.keys()).filter(k => k.url.includes('/tile/')), mine = new Set(tiles.map(t => tileKey(t.join('/'))));
    for (const k of keys.filter(k => !mine.has(k.url)).slice(0, Math.max(0, keys.length - MAX_TILES))) await cache.delete(k);
  }
  return { bytes, failed, full, total: tiles.length };
}
export const clearMap = () => globalThis.caches ? caches.delete(CACHE) : false;

// ---- Leitura das estradas (formato Mapbox Vector Tile) ----
export function decodeRoads(buffer, z, x, y, classes) {
  const b = new Uint8Array(buffer), text = new TextDecoder(), roads = [];
  const varint = c => { let v = 0, m = 1, n; do { n = b[c.i++]; v += (n & 127) * m; m *= 128; } while (n > 127); return v; };
  const fields = function* (i, end) {
    const c = { i };
    while (c.i < end) {
      const tag = varint(c), type = tag & 7, id = Math.floor(tag / 8);
      if (type === 0) yield [id, varint(c)];
      else if (type === 2) { const n = varint(c), a = c.i; c.i += n; yield [id, a, a + n]; }
      else if (type === 1) c.i += 8; else if (type === 5) c.i += 4; else return;
    }
  };
  const list = (a, end) => { const c = { i: a }, out = []; while (c.i < end) out.push(varint(c)); return out; };
  for (const [id, a, e] of fields(0, b.length)) {
    if (id !== 3) continue;
    let name = '', extent = 4096; const feats = [], keys = [], values = [];
    for (const [f, p, q] of fields(a, e)) {
      if (f === 1) name = text.decode(b.subarray(p, q)); else if (f === 2) feats.push([p, q]); else if (f === 3) keys.push(text.decode(b.subarray(p, q)));
      else if (f === 4) { let v = null; for (const [k, s, t] of fields(p, q)) v = k === 1 ? text.decode(b.subarray(s, t)) : k === 6 ? (s % 2 ? -(s + 1) / 2 : s / 2) : k === 4 && s > 2 ** 60 ? -1 : s; values.push(v); }
      else if (f === 5) extent = p;
    }
    if (name !== 'transportation') continue;
    const n = 2 ** z, at = (px, py) => [(x + px / extent) / n * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + py / extent) / n))) * 180 / Math.PI];
    for (const [p, q] of feats) {
      let tags = [], type = 0, geom = []; for (const [f, s, t] of fields(p, q)) { if (f === 2) tags = list(s, t); else if (f === 3) type = s; else if (f === 4) geom = list(s, t); }
      if (type !== 2) continue;
      const props = {}; for (let i = 0; i < tags.length; i += 2) props[keys[tags[i]]] = values[tags[i + 1]];
      if (!classes.has(props.class)) continue;
      let px = 0, py = 0, line = null; const zz = v => v % 2 ? -(v + 1) / 2 : v / 2;
      for (let i = 0; i < geom.length;) {
        const cmd = geom[i] & 7, count = geom[i++] >> 3;
        for (let k = 0; k < count && cmd !== 7; k++) {
          px += zz(geom[i++]); py += zz(geom[i++]);
          if (cmd === 1) { line = []; roads.push({ coords: line, oneway: props.oneway || 0 }); }
          line.push(at(px, py));
        }
      }
    }
  }
  return roads;
}
const DRIVE = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service']), decoded = new Map();
// Estradas à volta de p, sempre com o detalhe máximo. null enquanto o mapa dessa zona não chegou.
export function roadsNear(p) {
  const dy = 80 / 110574, dx = dy / Math.cos(p[0] * Math.PI / 180), here = tileAt(p, DETAIL).join('/'), want = new Set([here]);
  for (const y of [-dy, dy]) for (const x of [-dx, dx]) want.add(tileAt([p[0] + y, p[1] + x], DETAIL).join('/'));
  const out = [];
  for (const k of want) {
    if (!decoded.has(k)) {
      const [x, y] = k.split('/').map(Number); decoded.set(k, null);
      tileUrl(DETAIL, x, y).then(load).then(d => decoded.set(k, decodeRoads(d, DETAIL, x, y, DRIVE)))
        .catch(() => setTimeout(() => decoded.delete(k), 5000));
      if (decoded.size > 40) for (const old of decoded.keys()) { if (decoded.size <= 40) break; if (!want.has(old)) decoded.delete(old); }
    }
    out.push(...decoded.get(k) || []);
  }
  return decoded.get(here) ? out : null;
}
