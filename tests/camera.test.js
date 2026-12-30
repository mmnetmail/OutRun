import test from 'node:test';
import assert from 'node:assert/strict';
import { frameBoth } from '../camera.js';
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
