import test from 'node:test';
import assert from 'node:assert/strict';
import { Rerouter } from '../reroute.js';
const settle = () => new Promise(r => setTimeout(r));
const good = { match: () => ({ d: 5, opposed: false }), length: 1000 }, bad = { match: () => ({ d: 200, opposed: false }), length: 1000 };
const race = (off, suspect) => ({ state: 'racing', paused: false, me: { off }, suspect, go: 90, lastFix: { p: [40, -8], road: [40.1, -8] } });
test('pede à primeira suspeita, usa só quando o desvio se confirma', async () => {
  const asked = [], r = new Rerouter(async (...a) => { asked.push(a); return { route: good }; });
  assert.equal(r.step(race(false, false), 'casa', 0), null); assert.equal(asked.length, 0);
  assert.equal(r.step(race(false, true), 'casa', 1000), null); await settle();
  assert.deepEqual(asked, [[[40.1, -8], 90, 'casa']]);
  assert.equal(r.step(race(false, true), 'casa', 1100), null);
  assert.equal(r.step(race(true, true), 'casa', 1200).route, good);
});
test('um falso alarme deita fora o caminho e um caminho ultrapassado é pedido de novo', async () => {
  let n = 0, next = good; const r = new Rerouter(async () => { n++; return { route: next }; });
  r.step(race(false, true), 'casa', 0); await settle(); r.step(race(false, false), 'casa', 100); assert.equal(r.ready, null);
  next = bad; r.step(race(true, true), 'casa', 5000); await settle(); assert.equal(r.step(race(true, true), 'casa', 5100), null);
  next = good; r.step(race(true, true), 'casa', 9000); await settle(); assert.equal(r.step(race(true, true), 'casa', 9100).route, good); assert.equal(n, 3);
});
test('sem rede tenta de novo, cada vez mais espaçado', async () => {
  const at = []; let now = 0; const r = new Rerouter(async () => { at.push(now); throw new Error('sem rede'); }), warn = console.warn; console.warn = () => {};
  for (; now < 60000; now += 250) { r.step(race(true, true), 'casa', now); await settle(); }
  console.warn = warn; assert.equal(r.failed, true); assert.ok(at[1] - at[0] <= 2000); assert.ok(at.length < 10); 
});
