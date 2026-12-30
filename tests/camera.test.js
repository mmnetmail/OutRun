import test from 'node:test';
import assert from 'node:assert/strict';
import { frameBoth, carSize, nearZoom, CLOSE, frameAll, boundsOf, between } from '../camera.js';
test('os dois carros cabem sempre na área livre e o mapa só encolhe quando é preciso', () => {
  const me = [40.64, -8.65], area = { width: 300, height: 360 }; let last = 99;
  for (const m of [0, 20, 100, 500, 2000, 20000, 80000]) for (const dir of [0, 70, 160]) for (const bearing of [0, 45, 200]) {
    const d = dir * Math.PI / 180, cos = Math.cos(me[0] * Math.PI / 180), red = [me[0] + m * Math.cos(d) / 111320, me[1] + m * Math.sin(d) / 111320 / cos];
    const { zoom, center } = frameBoth(me, red, bearing, area, 17.4), px = 512 * 2 ** zoom / (40075016.686 * cos), r = d - bearing * Math.PI / 180;
    assert.ok(Math.abs(m * Math.sin(r) * px) <= 300.5 && Math.abs(m * Math.cos(r) * px) <= 360.5, `${m} m`);
    assert.ok(Math.abs(center[0] - (me[0] + red[0]) / 2) < 1e-9);
    if (m <= 20) assert.equal(zoom, 17.4);
    if (!dir && !bearing) { assert.ok(zoom <= last); last = zoom; }
  }
});

test('carros 4x na partida, a encolher com a distância e nunca abaixo do normal', () => {
  const area = { width: 295, height: 370 }, size = m => carSize(frameBoth([40, -8], [40 + m / 111320, -8], 0, area, nearZoom(10, false)).zoom);
  assert.equal(carSize(CLOSE), 4); assert.equal(size(0), 4);
  let last = 4; for (const m of [20, 40, 80, 160, 400, 5000]) { assert.ok(size(m) <= last && size(m) >= 1); last = size(m); }
  assert.ok(size(60) > 1.5 && size(60) < 3, String(size(60))); assert.equal(size(5000), 1);
  assert.equal(carSize(nearZoom(0, true)), 4); assert.equal(carSize(nearZoom(14, true)), 1);
});

test('a vista do trajeto mostra todos os pontos na área livre, seja curto ou longo', () => {
  const area = { width: 260, height: 400 }, world = p => [(p[1] + 180) / 360, 0.5 - Math.log(Math.tan(Math.PI / 4 + p[0] * Math.PI / 360)) / (2 * Math.PI)];
  for (const size of [0.0005, 0.02, 0.6, 4]) {
    const pts = [[40, -8.6], [40 + size, -8.5 - size / 2], [40 + size / 3, -8.6 + size]], { zoom, center } = frameAll(boundsOf(pts), area, 17.4), c = world(center);
    assert.ok(zoom <= 17.4);
    for (const p of pts) { const q = world(p), k = 512 * 2 ** zoom; assert.ok(Math.abs(q[0] - c[0]) * k <= 130.5 && Math.abs(q[1] - c[1]) * k <= 200.5, String(size)); }
  }
});
test('a passagem entre vistas começa e acaba certa e roda pelo lado mais curto', () => {
  const a = { zoom: 19, center: [40.6, -8.6], h: 350 }, b = { zoom: 12, center: [40.7, -8.5], h: 0 };
  assert.equal(between(a, b, 0), a); assert.equal(between(a, b, 1), b);
  let z = 19, lat = 40.6; for (let w = 0.1; w < 1; w += 0.1) { const m = between(a, b, w); assert.ok(m.zoom < z && m.center[0] > lat && m.h >= 350 && m.h <= 360); z = m.zoom; lat = m.center[0]; }
});
