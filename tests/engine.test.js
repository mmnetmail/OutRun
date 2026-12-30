import test from 'node:test';
import assert from 'node:assert/strict';
import { Route, Race, SimDriver, Recorder, Ghost, reverseRows, snapTrack, dist } from '../engine.js';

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

// grava uma viagem na rota r com a velocidade dada em cada segundo
const record = (r, speedAt, max = 3000) => {
  const rec = new Recorder(); let s = 0;
  for (let t = 0; t < max && s < r.length; t++) { const v = speedAt(t); s = Math.min(r.length, s + v); rec.add({ t: 1000 + t, p: r.pos(s), speed: v, accuracy: 5 }); }
  return rec;
};
const stopAndGo = t => t < 5 ? 0 : t >= 60 && t < 90 ? 0 : 12;

test('a gravação guarda a paragem e corta a espera antes e depois', () => {
  const r = line(3), rec = record(r, stopAndGo), end = rec.last;
  for (let i = 1; i < 60; i++) rec.add({ t: end.t + i, p: end.p, speed: 0, accuracy: 5 });
  const g = new Ghost(rec.result());
  assert.ok(Math.abs(g.duration - (r.length / 12 + 30)) < 4, String(g.duration));
  assert.ok(Math.abs(g.sAt(65) - g.sAt(80)) < 0.01);
  assert.ok(Math.abs(g.route.length - r.length) < 30);
});
test('o vermelho repete a gravação mesmo que eu pare, e só parte quando arranco', () => {
  const g = new Ghost(record(line(3), stopAndGo).result()), race = new Race(g.route, g); let s = 0;
  for (let t = 0; t < 120; t++) {
    const v = t < 20 ? 0 : t < 40 ? 12 : 0; s += v;
    race.onFix({ t, p: g.route.pos(s), speed: v, accuracy: 5 }); race.tick(1);
    if (t === 19) { assert.equal(race.state, 'armed'); assert.equal(race.red.s, 0); }
  }
  assert.ok(Math.abs(race.red.s - g.sAt(race.ghostStart + race.elapsed)) < 0.01);
  assert.ok(race.red.s > race.me.s + 300); assert.ok(race.gap().seconds < -20);
});
test('repetir igual dá empate; mais devagar perde pelo tempo certo', () => {
  const g = new Ghost(record(line(3), () => 12).result());
  const run = v => { const race = new Race(g.route, g); let s = 0; for (let t = 0; t < 900 && race.state !== 'done'; t++) { s = Math.min(g.route.length, s + v); race.onFix({ t, p: g.route.pos(s), speed: v, accuracy: 5 }); race.tick(1); } return race.result; };
  const same = run(12), slow = run(10);
  assert.ok(Math.abs(same.mine - same.red) < 4, `${same.mine} ${same.red}`);
  assert.ok(Math.abs(slow.mine - slow.red - (g.route.length / 10 - g.route.length / 12)) < 6);
});
test('o excesso de velocidade conta para os dois', () => {
  const rows = record(line(3), () => 20).result(), g = new Ghost(rows, rows.map(() => ({ limit: 50, known: true })));
  assert.ok(Math.abs(g.duration + g.penaltyAt(g.duration) - g.route.length / (50 / 3.6)) < 6);
});
test('longe do início não arranca', () => {
  const g = new Ghost(record(line(3), () => 12).result()), race = new Race(g.route, g);
  for (let t = 0; t < 10; t++) race.onFix({ t, p: [39.9, -8 + t * 1e-4], speed: 10, accuracy: 5 });
  assert.equal(race.state, 'armed'); assert.equal(race.far, true);
});
test('ida e volta ao mesmo sítio não acaba logo à partida', () => {
  const pts = []; for (let i = 0; i <= 20; i++) pts.push([40 + i * 0.0009, -8]); for (let i = 19; i >= 0; i--) pts.push([40 + i * 0.0009, -8.0002]);
  const r = new Route(pts, pts.map(() => ({ limit: 50, known: true }))), g = new Ghost(record(r, () => 12).result());
  const race = new Race(g.route, g); let s = 0;
  for (let t = 0; t < 900 && race.state !== 'done'; t++) { s = Math.min(g.route.length, s + 12); race.onFix({ t, p: g.route.pos(s), speed: 12, accuracy: 5 }); race.tick(1); }
  assert.ok(race.result.arrived); assert.ok(race.driven > g.route.length * 0.9);
});
test('gravar por cima muitas vezes não encolhe a viagem', () => {
  let g = new Ghost(record(line(3), () => 12).result()); const before = g.route.length;
  for (let k = 0; k < 8; k++) {
    const race = new Race(g.route, g), rec = new Recorder(); let s = 0;
    for (let t = 0; t < 900 && race.state !== 'done'; t++) { const v = t < 3 ? 0 : 12; s = Math.min(g.route.length, s + v); const f = { t, p: g.route.pos(s), speed: v, accuracy: 5 }; rec.add(f); race.onFix(f); race.tick(1); }
    g = new Ghost(rec.result({ ghost: g, s: race.tailS }));
  }
  assert.ok(Math.abs(g.route.length - before) < 40, `${before} → ${g.route.length}`);
});

test('o vermelho anda os km/h escolhidos abaixo do limite de cada estrada', () => {
  const flat = l => { const p = Array.from({ length: 41 }, (_, i) => [40 + i * 0.0009, -8]); return new Route(p, p.map(() => ({ limit: l, known: true })), 10); };
  for (const l of [40, 50, 90]) { const r = flat(l); assert.ok(Math.abs(r.speed(r.length / 2) * 3.6 - (l - 10)) < 1e-6); assert.ok(r.base.duration < r.duration); }
  assert.ok(Math.abs(flat(15).speed(2000) * 3.6 - 10) < 1e-6);   // nunca abaixo de 10
});
test('com a opção desligada o vermelho não para comigo', () => {
  const run = mirror => { const r = line(4), race = new Race(r, null, mirror); let s = 0; for (let t = 0; t < 80; t++) { const v = t < 30 ? 12 : 0; s += v; race.onFix({ t, p: r.pos(s), speed: v, accuracy: 5 }); race.tick(1); } return race; };
  assert.equal(run(true).red.v, 0); const free = run(false); assert.ok(free.red.v > 5); assert.ok(free.red.s > run(true).red.s + 300);
});

test('o regresso faz a gravação ao contrário, com os mesmos tempos e paragens', () => {
  const rows = record(line(3), stopAndGo).result(), go = new Ghost(rows), back = new Ghost(reverseRows(rows));
  assert.ok(Math.abs(back.duration - go.duration) < 0.11); assert.ok(Math.abs(back.route.length - go.route.length) < 0.01);
  assert.ok(dist(back.route.pos(0), go.route.pos(go.route.length)) < 1);
  for (const t of [20, 70, 150, 240]) assert.ok(Math.abs(back.sAt(back.duration - t) - (go.route.length - go.sAt(t))) < 1);
  const race = new Race(back.route, back); let s = 0;
  for (let t = 0; t < 900 && race.state !== 'done'; t++) { const v = t < 5 ? 0 : 12; s = Math.min(back.route.length, s + v); race.onFix({ t, p: back.route.pos(s), speed: v, accuracy: 5 }); race.tick(1); }
  assert.ok(race.result.arrived); assert.ok(Math.abs(race.result.red - race.result.mine - 30) < 5);   // sem a paragem de 30 s
});
test('o regresso pela faixa contrária conta como o mesmo caminho', () => {
  const back = new Ghost(reverseRows(record(line(3), () => 12).result())), race = new Race(back.route, back); let s = 0;
  for (let t = 0; t < 900 && race.state !== 'done'; t++) { s = Math.min(back.route.length, s + 12); const p = back.route.pos(s); race.onFix({ t, p: [p[0] + 0.00018, p[1] + 0.00018], speed: s < back.route.length ? 12 : 0, accuracy: 5 }); race.tick(1); assert.equal(race.me.off, false); }
  assert.ok(race.result.arrived);
});

test('passar ao lado do destino a meio do caminho não acaba a corrida', () => {
  // vai para norte 1 km, passa pelo destino e volta a ele depois de mais 500 m de ida e volta
  const pts = []; for (let i = 0; i <= 15; i++) pts.push([40 + i * 0.0009, -8]); for (let i = 14; i >= 10; i--) pts.push([40 + i * 0.0009, -8.0001]);
  const r = new Route(pts, pts.map(() => ({ limit: 50, known: true }))), g = new Ghost(record(r, () => 12).result());
  for (const race of [new Race(g.route, g), new Race(r)]) {
    const route = race.me.route; let s = 0;
    for (let t = 0; t < 900 && race.state !== 'done'; t++) { s = Math.min(route.length, s + 12); race.onFix({ t, p: route.pos(s), speed: 12, accuracy: 5 }); race.tick(1); }
    assert.ok(race.result.arrived); assert.ok(race.driven > route.length * 0.93, `${race.driven} de ${route.length}`);
  }
});
test('chegar ao destino por outro caminho acaba a corrida', () => {
  const g = new Ghost(record(line(3), () => 12).result()), race = new Race(g.route, g), a = g.route.pos(1200), b = g.route.pos(g.route.length);
  let t = 0; const fix = p => { race.onFix({ t: t++, p, speed: 12, accuracy: 5 }); race.tick(1); };
  for (let s = 0; s <= 1200; s += 12) fix(g.route.pos(s));
  const via = [a[0], b[1]];   // corta a esquina, longe do trajeto
  for (const [p, q] of [[a, via], [via, b]]) for (let k = 1, n = Math.ceil(dist(p, q) / 12); k <= n && race.state !== 'done'; k++) fix([p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n]);
  assert.equal(race.state, 'done');
});

test('numa inversão de marcha não se perde, mesmo com o GPS desviado', () => {
  // 700 m para norte, inverte e volta 1,8 km para sul com as faixas a 9 m uma da outra
  const pts = []; for (let i = 0; i <= 8; i++) pts.push([40 + i * 0.0009, -8]); for (let i = 8; i >= -12; i--) pts.push([40 + i * 0.0009, -8.0001]);
  const r = new Route(pts, pts.map(() => ({ limit: 50, known: true })));
  for (const off of [-0.00015, 0, 0.00015]) for (const v of [6, 13, 25]) {
    const race = new Race(r); let s = 0, worst = 0;
    for (let t = 0; t < 900 && race.state !== 'done'; t++) {
      s = Math.min(r.length, s + v); const p = r.pos(s); race.onFix({ t, p: [p[0], p[1] + off], speed: v, accuracy: 6 });
      if (t > 3 && s < r.length - 60) worst = Math.max(worst, Math.abs(race.me.s + race.me.correction - s)); race.tick(1);
    }
    assert.ok(race.result?.arrived, `desvio ${off}, ${v} m/s`); assert.ok(worst < 60, `erro ${worst} com desvio ${off}, ${v} m/s`);
  }
});

test('quem vai à frente na estrada aparece à frente, com ou sem penalização', () => {
  const r = line(4), g = new Ghost(record(r, () => 12).result(), null);
  for (const race of [new Race(r), new Race(g.route, g)]) {
    let s = 0, seen = 0;
    for (let t = 0; t < 200 && race.state !== 'done'; t++) {
      const v = t < 40 ? 30 : t < 70 ? 0 : t < 100 ? 5 : 25; s = Math.min(race.me.route.length, s + v);   // acelera, para e recupera
      race.onFix({ t, p: race.me.route.pos(s), speed: v, accuracy: 5 }); race.tick(1);
      const lead = race.me.s - race.red.s; if (race.state !== 'racing' || Math.abs(lead) < 5) continue;
      seen++; assert.equal(Math.sign(race.gap().seconds), Math.sign(lead), `t=${t} avanço ${lead} m, ${race.gap().seconds} s`);
    }
    assert.ok(seen > 30);
  }
});
test('encostar à estrada mantém os tempos, as paragens e os limites certos', () => {
  const rows = [[0, 40, -8], [5, 40.001, -8], [30, 40.001, -8], [40, 40.002, -8], [50, 40.003, -8]];
  const snap = [[40, -8.0001], [40.001, -8.0001], [40.001, -8.0001], null], lim = [30, 50, 50, 90].map(limit => ({ limit, known: true }));
  const out = snapTrack(rows, snap, lim);
  assert.deepEqual(out.rows.map(r => r[0]), [0, 5, 30, 40, 50]); assert.deepEqual(out.limits.map(l => l.limit), [30, 50, 90]);
  assert.equal(new Ghost(out.rows, out.limits).route.points.length, out.limits.length);
});

test('ir por uma rua paralela conta como desvio, mas um erro passageiro não', () => {
  const run = n => { const r = line(4), race = new Race(r); for (let t = 0; t < 60; t++) { const p = r.pos(12 * (t + 1)), q = [p[0], p[1] + 0.0004]; const side = t >= 30 && t < 30 + n; race.onFix({ t, p: side ? q : p, road: side ? q : p, speed: 12, accuracy: 5 }); race.tick(1); if (race.me.off) return true; } return false; };
  assert.equal(run(3), false); assert.equal(run(15), true);
});

test('trazer o vermelho: espera ao meu lado na área de serviço e parte comigo', () => {
  const r = line(6), g = new Ghost(record(r, () => 12).result());
  for (const race of [new Race(r, null, false), new Race(g.route, g)]) {
    const route = race.me.route; let s = 0, t = 0;
    const go = (n, v, side = 0) => { for (let i = 0; i < n && race.state !== 'done'; i++, t++) { s = Math.min(route.length, s + v); const p = route.pos(s); race.onFix({ t, p: [p[0], p[1] + side], speed: v || (side ? 0 : v), accuracy: 5 }); race.tick(1); } };
    go(60, 12); go(12, 4, 0.0012); go(120, 0, 0.0012);         // sai para a área de serviço e para
    assert.equal(race.me.off, true); assert.ok(race.red.s > race.me.s + 500);
    race.bringRed(); go(200, 0, 0.0012);
    assert.equal(race.waiting, true); assert.ok(Math.abs(race.red.s - race.me.s) < 1); assert.ok(Math.abs(race.gap().seconds) < 0.5);
    go(5, 5, 0.0012); assert.equal(race.waiting, true);        // ainda dentro da área de serviço
    go(20, 12); assert.equal(race.waiting, false); assert.ok(race.red.s > 700); assert.ok(Math.abs(race.gap().seconds) < 12, String(race.gap().seconds));
    go(900, 12); assert.ok(race.result.arrived);
    assert.ok(Math.abs(race.result.mine - race.result.red) < 60, `${race.result.mine} ${race.result.red}`);
  }
});

test('o carro cinzento não treme: nunca recua em andamento nem se mexe parado', () => {
  const r = line(4), race = new Race(r, null, true); let seed = 5; const n = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
  let s = 0, v = 13, back = 0, still = 0;
  for (let t = 0; t < 200; t++) {
    const goal = t > 100 && t < 150 ? 0 : 13; v += Math.max(-2.5, Math.min(2, goal - v)); s += v; const p = r.pos(s);
    race.onFix({ t, p: [p[0] + n() * 6 / 111195, p[1] + n() * 6 / 85180], speed: Math.max(0, v + n() * 0.3), accuracy: 8 });
    for (let k = 0; k < 60; k++) { const a = race.me.s; race.tick(1 / 60); const d = race.me.s - a; if (v > 3 && d < -1e-6) back++; if (t > 115 && t < 150) still += Math.abs(d); }
    if (t > 10) assert.ok(Math.abs(race.me.s - s) < 25, `${t}: ${race.me.s - s}`);
  }
  assert.equal(back, 0); assert.ok(still < 3, String(still));
});

test('o carro simulado arranca mesmo com o ecrã a 60 e a 120 imagens por segundo', () => {
  for (const fps of [30, 60, 120]) {
    const sim = new SimDriver(line(1), () => 0.5); for (let i = 0; i < fps * 8; i++) sim.tick(1 / fps, () => {});
    assert.ok(sim.s > 10, `${fps}: ${sim.s}`);
  }
});

test('os dois carros chegam mesmo ao pino antes do resultado', () => {
  const r = line(3), g = new Ghost(record(r, () => 11).result());
  for (const race of [new Race(r, null, true), new Race(g.route, g)]) for (const stop of [0]) {
    const route = race.me.route; let s = 0, early = null;
    for (let t = 0; t < 900 && race.state !== 'done'; t++) {
      s = Math.min(route.length - stop, s + 12); race.onFix({ t, p: route.pos(s), speed: s < route.length ? 12 : 0, accuracy: 5 });
      if (race.state !== 'racing' && s < route.length - 25) early = s;
      race.tick(1);
    }
    assert.ok(race.result.arrived); assert.equal(early, null); assert.ok(dist(race.me.p, route.pos(route.length)) < 1);
    if (race.red.finishedAt != null) assert.ok(race.red.s > race.red.route.length - 1); else assert.ok(race.result.red - race.result.mine > 5);
  }
});
test('estacionar a 20 m do destino conta desde que paraste; parar a 60 m não acaba a corrida', () => {
  const run = stop => { const r = line(3), race = new Race(r, null, false); let s = 0;
    for (let t = 0; t < 500 && race.state !== 'done'; t++) { const was = s; s = Math.min(r.length - stop, s + 12); race.onFix({ t, p: r.pos(s), speed: s > was ? 12 : 0, accuracy: 5 }); race.tick(1); } return race; };
  const near = run(20); assert.ok(near.result.arrived); assert.ok(Math.abs(near.result.mine - (near.me.route.length - 20) / 12) < 5, String(near.result.mine));
  assert.ok(dist(near.me.p, near.me.route.pos(near.me.route.length)) < 1);
  const far = run(60); assert.equal(far.state, 'racing'); assert.equal(far.nearEnd, true);
});
test('virar noutra rua é detetado em 3 segundos e seguir em frente não dá falsos alarmes', () => {
  const r = line(4), race = new Race(r); let t = 0, seen = null, suspect = null;
  for (; t < 60; t++) { const p = r.pos(12 * (t + 1)); race.onFix({ t, p, road: p, heading: 0, speed: 12, accuracy: 5 }); race.tick(1); assert.equal(race.suspect, false); }
  const a = r.pos(720);
  for (let k = 1; k < 8 && !seen; k++, t++) { const p = [a[0], a[1] - k * 9 / 85180]; race.onFix({ t, p, road: p, heading: 270, speed: 9, accuracy: 5 }); race.tick(1); if (race.suspect) suspect ??= k; if (race.me.off) seen = k; }
  assert.ok(suspect <= 2 && seen <= 3, `${suspect} ${seen}`);
});
test('numa viagem gravada: desvio, novo caminho e volta ao trajeto gravado', () => {
  const g = new Ghost(record(line(4), () => 12).result()), race = new Race(g.route, g); let t = 0;
  const go = (from, to, h, n) => { for (let k = 1; k <= n; k++, t++) { const p = [from[0] + (to[0] - from[0]) * k / n, from[1] + (to[1] - from[1]) * k / n]; race.onFix({ t, p, road: p, heading: h, speed: 12, accuracy: 5 }); race.tick(1); } };
  const a = g.route.pos(600), side = [a[0], a[1] - 120 / 85180], up = [a[0] + 480 / 111195, side[1]], b = [up[0], a[1]], c = [b[0] + 240 / 111195, b[1]];
  go(g.route.pos(0), a, 0, 50); go(a, side, 270, 10); assert.equal(race.me.off, true);
  const via = [a, side, up, b, c, g.route.pos(g.route.length)]; race.reroute(new Route(via, via.map(() => ({ limit: 50, known: true }))));
  assert.equal(race.detour, true); assert.ok(Number.isFinite(race.gap().seconds)); go(side, up, 0, 40); assert.equal(race.me.off, false);
  go(up, b, 90, 10); go(b, c, 0, 20); assert.equal(race.detour, false); assert.ok(dist(race.me.p, c) < 25);
});
