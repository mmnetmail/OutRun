import test from 'node:test';
import assert from 'node:assert/strict';
import { Route, Race, SimDriver, dist } from '../engine.js';

const seeded = (a = 7) => () => ((a = (a * 16807) % 2147483647) / 2147483647);
const line = (km, limit = 50) => {   // para norte, com uma curva a meio
  const pts = [[40, -8]], n = km * 10;
  for (let i = 1; i <= n; i++) pts.push(i <= n / 2 ? [40 + i * 0.0009, -8] : [40 + (n / 2) * 0.0009, -8 + (i - n / 2) * 0.00117]);
  return new Route(pts, pts.map(() => ({ limit, known: true, roundabout: false })));
};
const drive = (route, speedAt, max = 3000) => {   // velocidade constante por função
  const race = new Race(route); let s = 0;
  for (let t = 0; t < max && race.state !== 'done'; t++) {
    const v = speedAt(t, race); s = Math.min(route.length, s + v);
    race.onFix({ t, p: route.pos(s), speed: v, accuracy: 5 }); race.tick(1);
  }
  return race;
};

test('o vermelho nunca passa o limite e abranda na curva', () => {
  const r = line(4);
  assert.ok(Math.max(...r.v) <= 50 / 3.6 + 1e-9);
  assert.ok(Math.min(...r.v.slice(r.n / 2 - 5, r.n / 2 + 5)) < 9);
  assert.ok(r.duration > r.length / (50 / 3.6));
});
test('fica à espera até arrancares e para quando paras', () => {
  const race = drive(line(4), t => t < 10 ? 0 : t < 60 ? 12 : t < 90 ? 0 : 12, 85);
  assert.equal(race.stops, 1); assert.equal(race.held, true); assert.equal(race.red.v, 0);
  assert.ok(race.elapsed < 76);
});
test('o tempo ganho acima do limite é devolvido', () => {
  const fast = drive(line(4, 50), () => 100 / 3.6);
  assert.ok(fast.result.arrived);
  const legal = fast.driven / (50 / 3.6);
  assert.ok(Math.abs(fast.result.mine - legal) < 6, `${fast.result.mine} vs ${legal}`);
});
test('a pausa congela tudo', () => {
  const race = drive(line(4), () => 12, 60), e = race.elapsed, s = race.red.s;
  race.setPaused(true); race.tick(100);
  assert.equal(race.elapsed, e); assert.equal(race.red.s, s);
});
test('desvio é detetado e o novo caminho não mexe no vermelho', () => {
  const r = line(4), race = drive(r, () => 12, 60), p = r.pos(700);
  for (let t = 60; t < 70; t++) { race.onFix({ t, p: [p[0], p[1] - 0.003 - t * 1e-5], speed: 10, accuracy: 5 }); race.tick(1); }
  assert.equal(race.me.off, true);
  const redRoute = race.red.route; race.reroute(line(3));
  assert.equal(race.me.off, false); assert.equal(race.red.route, redRoute);
});
test('simulação completa chega ao fim com o GPS colado à posição real', () => {
  const r = line(8), race = new Race(r), sim = new SimDriver(r, seeded()); let worst = 0;
  for (let i = 0; i < 60000 && race.state !== 'done'; i++) {
    sim.tick(0.1, f => race.onFix(f)); race.tick(0.1);
    if (race.state === 'racing' && race.elapsed > 5) worst = Math.max(worst, dist(race.me.p, r.pos(sim.s)));
  }
  assert.ok(race.result?.arrived); assert.ok(race.stops > 0); assert.ok(worst < 25, 'erro ' + worst);
});
