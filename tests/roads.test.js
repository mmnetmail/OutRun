import test from 'node:test';
import assert from 'node:assert/strict';
import { RoadTracker } from '../roads.js';
const O = [40.64, -8.65], kx = 111320 * Math.cos(O[0] * Math.PI / 180), ll = (x, y) => [O[1] + x / kx, O[0] + y / 110574];
const line = (pts, oneway = 0) => ({ coords: pts.map(p => ll(...p)), oneway });
const rng = s => () => (s = (s * 16807) % 2147483647) / 2147483647;
// GPS realista: o desvio varia devagar, não salta de leitura para leitura
function drive(path, lines, { seed = 3, v = 11, sigma = 6, heading = true } = {}) {
  const r = rng(seed), g = () => Math.sqrt(-2 * Math.log(r())) * Math.cos(6.283 * r()), t = new RoadTracker(); let ex = 0, ey = 0, wrong = 0, n = 0;
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]], L = Math.hypot(b[0] - a[0], b[1] - a[1]), h = Math.atan2(b[0] - a[0], b[1] - a[1]) * 180 / Math.PI;
    for (let s = 0; s < L; s += v) {
      ex = ex * 0.9 + g() * sigma * 0.44; ey = ey * 0.9 + g() * sigma * 0.44;
      const x = a[0] + (b[0] - a[0]) * s / L, y = a[1] + (b[1] - a[1]) * s / L, c = ll(x + ex, y + ey);
      const m = t.step([c[1], c[0]], lines, { heading: heading ? (h + g() * 8 + 360) % 360 : null, accuracy: 8 });
      const mx = (m.p[1] - O[1]) * kx, my = (m.p[0] - O[0]) * 110574, off = Math.abs((mx - a[0]) * (b[1] - a[1]) - (my - a[1]) * (b[0] - a[0])) / L;
      n++; if (off > 5 && s > 30 && s < L - 30) wrong++;
    }
  }
  return { wrong, n };
}
const grid = [line([[0, 0], [0, 1500]]), line([[22, 0], [22, 1500]]), ...[200, 500, 800, 1100].map(y => line([[-200, y], [200, y]]))];
test('não salta para a rua paralela nem para as transversais', () => {
  let wrong = 0, n = 0;
  for (let seed = 1; seed <= 40; seed++) { const r = drive([[0, 0], [0, 1500]], grid, { seed: seed * 7919 }); wrong += r.wrong; n += r.n; }
  assert.ok(wrong / n < 0.03, `${wrong} de ${n}`);
});
test('segue as viragens a sério', () => {
  let wrong = 0, n = 0;
  for (let seed = 1; seed <= 40; seed++) { const r = drive([[0, 0], [0, 500], [200, 500]], grid, { seed: seed * 104729 }); wrong += r.wrong; n += r.n; }
  assert.ok(wrong / n < 0.05, `${wrong} de ${n}`);
});
test('escolhe a faixa do sentido certo', () => {
  const dual = [line([[0, 0], [0, 1500]], -1), line([[14, 0], [14, 1500]], 1)]; let wrong = 0, n = 0;
  for (let seed = 1; seed <= 40; seed++) { const r = drive([[14, 0], [14, 1500]], dual, { seed: seed * 1299709 }); wrong += r.wrong; n += r.n; }
  assert.ok(wrong / n < 0.05, `${wrong} de ${n}`);
});
test('num sítio sem estradas fica na posição do GPS', () => {
  const t = new RoadTracker(); assert.deepEqual(t.step([40, -8], [], {}).p, [40, -8]);
});
