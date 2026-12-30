import test from 'node:test';
import assert from 'node:assert/strict';
import { tileAt, tilesAlong, decodeRoads } from '../tiles.js';
test('os quadrados cobrem o trajeto todo e a margem', () => {
  assert.deepEqual(tileAt([0.0001, 0.0001], 1), [1, 0]);
  const pts = Array.from({ length: 500 }, (_, i) => [40 + i * 0.0002, -8 + i * 0.0004]), have = new Set(tilesAlong(pts).map(t => t.join('/')));
  for (const p of pts) for (const z of [6, 10, 14]) for (const d of [-0.004, 0, 0.004]) assert.ok(have.has([z, ...tileAt([p[0] + d, p[1]], z)].join('/')));
  assert.ok(have.size < 200, String(have.size));
});
test('lê uma estrada e ignora caminhos', () => {
  const str = s => [...new TextEncoder().encode(s)], f = (id, b) => [id << 3 | 2, b.length, ...b], zz = v => v < 0 ? -v * 2 - 1 : v * 2;
  const feat = cls => f(2, [...f(2, [0, cls, 1, 2]), 3 << 3, 2, ...f(4, [9, zz(10), zz(20), 18, zz(30), zz(0), zz(0), zz(-5)])]);
  const layer = [...f(1, str('transportation')), ...feat(0), ...feat(1), ...f(3, str('class')), ...f(3, str('oneway')), ...f(4, f(1, str('minor'))), ...f(4, f(1, str('path'))), ...f(4, [4 << 3, 1]), 5 << 3, 100];
  const roads = decodeRoads(new Uint8Array(f(3, layer)).buffer, 1, 1, 0, new Set(['minor']));
  assert.equal(roads.length, 1); assert.equal(roads[0].oneway, 1); assert.equal(roads[0].coords.length, 3);
  assert.ok(Math.abs(roads[0].coords[0][0] - 18) < 1e-9); assert.ok(Math.abs(roads[0].coords[1][0] - 72) < 1e-9);
});
