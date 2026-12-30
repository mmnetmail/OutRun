import test from 'node:test';
import assert from 'node:assert/strict';
import { Route, Ghost, reverseRows } from '../engine.js?v=26';
import { compare, legalReturn, retime } from '../back.js';
const at = (x, y) => [40 + y / 111195, -8 + x / 85180];
const path = pts => { const out = []; for (let i = 1; i < pts.length; i++) { const [a, b] = [pts[i - 1], pts[i]], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 20); for (let k = i > 1 ? 1 : 0; k <= n; k++) out.push(at(a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n)); } return out; };
const route = pts => { const p = path(pts); return new Route(p, p.map(() => ({ limit: 50, known: true }))); };
test('pede para passar pela estrada original e recusa grandes voltas', async () => {
  const orig = route([[0, 0], [0, 1000], [1000, 1000]]), straight = { points: path([[0, 0], [1000, 0], [1000, 1000]]) }, same = { points: path([[12, 0], [12, 990], [1000, 990]]) };
  const good = await legalReturn(orig, async p => p.length > 2 ? same : straight);
  assert.ok(good.covered > 0.99); assert.equal(good.vias.length, 1);
  const far = { points: path([[0, 0], [0, 300], [-2500, 300], [-2500, -500], [1000, -500], [1000, 1000]]) };
  assert.equal((await legalReturn(orig, async p => p.length > 2 ? far : straight)).r, straight);
  assert.ok(compare(orig, route([[0, 0], [1000, 0], [1000, 1000]])).gaps.length > 0);
});
test('o regresso mantém o ritmo e as paragens da gravação', () => {
  const r = route([[0, 0], [0, 1000], [1000, 1000]]), rows = []; let t = 0;
  for (let s = 0; s <= r.length; s += 8) { const p = r.pos(s); rows.push([t, ...p]); if (s === 1200) { t += 40; rows.push([t, ...p]); } t += 1; }
  const back = new Ghost(reverseRows(rows)), out = retime(route([[1000, 1010], [-10, 1010], [-10, 0]]), back), g = new Ghost(out.rows, out.limits.map(l => l && { limit: l[0], known: true }));
  assert.ok(Math.abs(g.duration - back.duration) < 15, `${g.duration} ${back.duration}`);
  let wait = 0; for (let i = 1; i < g.S.length; i++) if (g.S[i] === g.S[i - 1]) wait += g.T[i] - g.T[i - 1];
  assert.ok(Math.abs(wait - 40) < 1); assert.equal(g.route.points.length, out.limits.length);
  for (let i = 1; i < g.T.length; i++) assert.ok(g.T[i] > g.T[i - 1]);
});
