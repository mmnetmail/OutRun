// Motor da corrida: sem mapa nem browser, para se poder testar com o Node.
const R = 6371000, rad = Math.PI / 180;
export const DS = 10;            // metros entre pontos da grelha
const LATERAL = 2.2;             // m/s² em curva
const ACCEL = 1.6, BRAKE = 2.0;  // m/s²
const kmh = v => v / 3.6;

export function dist(a, b) {
  const x = (b[1] - a[1]) * rad * Math.cos((a[0] + b[0]) / 2 * rad), y = (b[0] - a[0]) * rad;
  return Math.hypot(x, y) * R;
}
export function bearing(a, b) {
  const x = (b[1] - a[1]) * Math.cos((a[0] + b[0]) / 2 * rad), y = b[0] - a[0];
  return (Math.atan2(x, y) / rad + 360) % 360;
}
const angleDiff = (a, b) => ((b - a + 540) % 360) - 180;

export function decodePolyline(str) {
  const out = []; let i = 0, lat = 0, lon = 0;
  const next = () => {
    let shift = 0, val = 0, b;
    do { b = str.charCodeAt(i++) - 63; val |= (b & 31) << shift; shift += 5; } while (b >= 32);
    return val & 1 ? ~(val >> 1) : val >> 1;
  };
  while (i < str.length) { lat += next(); lon += next(); out.push([lat / 1e6, lon / 1e6]); }
  return out;
}

// Limite em km/h de um troço; "known" diz se vem dos dados do mapa ou se é estimado.
export function edgeLimit(e) {
  if (e.speed_limit > 0 && e.speed_limit <= 130) return { limit: e.speed_limit, known: true };
  const urban = (e.density ?? 0) >= 6;
  const byClass = {
    motorway: 120, trunk: 100, primary: urban ? 50 : 90, secondary: urban ? 50 : 90,
    tertiary: urban ? 50 : 90, unclassified: urban ? 50 : 70, residential: 50, service_other: 20,
  };
  let limit = byClass[e.road_class] ?? 50;
  if (e.use === 'ramp' || e.use === 'turn_channel') limit = Math.min(limit, 60);
  return { limit, known: false };
}

// points: [[lat, lon]]; segs: por segmento de points, {limit, known, roundabout}
export class Route {
  constructor(points, segs, pace = 1) {
    const cum = [0];
    for (let i = 1; i < points.length; i++) cum.push(cum[i - 1] + dist(points[i - 1], points[i]));
    this.length = cum[cum.length - 1];
    if (!(this.length > 1)) throw new Error('rota vazia');
    const n = Math.max(1, Math.ceil(this.length / DS));
    this.step = this.length / n; this.n = n;
    this.grid = []; this.limit = []; this.known = [];
    const slow = [];
    for (let k = 0, i = 0; k <= n; k++) {
      const s = Math.min(k * this.step, this.length);
      while (i < points.length - 2 && cum[i + 1] <= s) i++;
      const f = Math.min(1, (s - cum[i]) / (cum[i + 1] - cum[i] || 1)), a = points[i], b = points[i + 1];
      this.grid.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
      this.limit.push(segs[i].limit); this.known.push(segs[i].known); slow.push(segs[i].roundabout);
    }
    const heads = this.grid.map((p, k) => bearing(this.grid[Math.max(0, k - 1)], this.grid[Math.min(n, k + 1)]));
    const v = this.v = this.limit.map((l, k) => {
      let m = kmh(l) * pace;
      if (slow[k]) m = Math.min(m, kmh(30));
      const a = Math.max(0, k - 2), b = Math.min(n, k + 2);
      const turn = Math.abs(angleDiff(heads[a], heads[b])) * rad;
      if (turn > 0.02) m = Math.min(m, Math.max(kmh(12), Math.sqrt(LATERAL * (b - a) * this.step / turn)));
      return m;
    });
    v[0] = v[n] = 0;
    for (let k = 1; k <= n; k++) v[k] = Math.min(v[k], Math.sqrt(v[k - 1] ** 2 + 2 * ACCEL * this.step));
    for (let k = n - 1; k >= 0; k--) v[k] = Math.min(v[k], Math.sqrt(v[k + 1] ** 2 + 2 * BRAKE * this.step));
    this.left = new Array(n + 1).fill(0);   // segundos até ao fim
    for (let k = n - 1; k >= 0; k--) this.left[k] = this.left[k + 1] + 2 * this.step / (v[k] + v[k + 1]);
    this.duration = this.left[0];
  }
  _at(arr, s) {
    const x = Math.min(this.n, Math.max(0, s / this.step)), k = Math.min(this.n - 1, Math.floor(x));
    return arr[k] + (arr[k + 1] - arr[k]) * (x - k);
  }
  pos(s) {
    const x = Math.min(this.n, Math.max(0, s / this.step)), k = Math.min(this.n - 1, Math.floor(x)), f = x - k;
    const a = this.grid[k], b = this.grid[k + 1];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  }
  heading(s) { return bearing(this.pos(Math.max(0, s - 6)), this.pos(Math.min(this.length, s + 6))); }
  speed(s) { return this._at(this.v, s); }
  timeLeft(s) { return this._at(this.left, s); }
  limitAt(s) { const k = Math.min(this.n, Math.max(0, Math.round(s / this.step))); return { limit: this.limit[k], known: this.known[k] }; }
  // Ponto da rota mais perto de p, entre s0 e s1
  match(p, s0 = 0, s1 = this.length) {
    const k0 = Math.max(0, Math.floor(s0 / this.step)), k1 = Math.min(this.n - 1, Math.ceil(s1 / this.step));
    const cx = R * rad * Math.cos(p[0] * rad), cy = R * rad;
    let best = { s: s0, d: Infinity };
    for (let k = k0; k <= k1; k++) {
      const ax = (this.grid[k][1] - p[1]) * cx, ay = (this.grid[k][0] - p[0]) * cy;
      const dx = (this.grid[k + 1][1] - p[1]) * cx - ax, dy = (this.grid[k + 1][0] - p[0]) * cy - ay;
      const f = Math.min(1, Math.max(0, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(ax + f * dx, ay + f * dy);
      if (d < best.d) best = { s: (k + f) * this.step, d };
    }
    return best;
  }
}

const OFF_ROUTE = 60, STOP_V = kmh(3), GO_V = kmh(8), START_V = kmh(8), TOLERANCE = kmh(3), ARRIVE = 40;

// Estados: armed (à espera que arranques) → racing → done
export class Race {
  constructor(route) {
    this.state = 'armed'; this.elapsed = 0; this.paused = false;
    this.red = { route, s: 0, v: 0, finishedAt: null };
    this.me = { route, s: 0, v: 0, p: route.pos(0), heading: route.heading(0), off: false, correction: 0 };
    this.held = false; this.penalty = 0; this.stops = 0; this.driven = 0;
    this.lastFix = null; this.fixAge = Infinity; this.slowSince = null; this.offSince = null;
  }
  // fix: {t: segundos, p: [lat, lon], speed: m/s ou null, accuracy: m}
  onFix(fix) {
    if (this.state === 'done' || fix.accuracy > 100) return;
    const me = this.me, prev = this.lastFix, dt = prev ? fix.t - prev.t : 0;
    if (prev && dt <= 0) return;
    const moved = prev ? dist(prev.p, fix.p) : 0;
    let v = fix.speed;
    if (v == null || !(v >= 0)) v = !prev ? 0 : moved < Math.max(4, fix.accuracy / 3) ? 0 : moved / dt;
    this.lastFix = fix; this.fixAge = 0; me.v = v;

    let m = me.route.match(fix.p, me.s - 60, me.s + Math.max(150, v * dt * 2 + 100));
    if (m.d > OFF_ROUTE) { const g = me.route.match(fix.p); if (g.d <= OFF_ROUTE) m = g; }
    if (m.d <= OFF_ROUTE + fix.accuracy / 2) {
      me.off = false; this.offSince = null;
      me.correction = m.s - me.s;
      if (Math.abs(me.correction) > 80) { me.s = m.s; me.correction = 0; }
    } else {
      this.offSince ??= fix.t;
      if (fix.t - this.offSince >= 4) me.off = true;
      if (v > 2 && prev && moved > 3) me.heading = bearing(prev.p, fix.p);
      me.p = fix.p; me.correction = 0;
    }

    if (this.state === 'armed') {
      if (v < START_V) return;
      this.state = 'racing'; me.s = Math.max(0, m.d <= 200 ? m.s : 0); me.correction = 0;
      this.red.s = me.s;                       // partem lado a lado
      return;
    }
    if (this.paused) return;
    this.driven += v * Math.min(dt, 120);
    // O tempo ganho acima do limite é devolvido como penalização.
    if (!me.off) {
      const lim = kmh(me.route.limitAt(me.s).limit), span = Math.min(dt, 5);
      if (v > lim + TOLERANCE) this.penalty += span * (v - lim) / lim;
    }
    if (v < STOP_V) {
      this.slowSince ??= fix.t;
      if (!this.held && fix.t - this.slowSince >= 1.5) { this.held = true; this.stops++; }
    } else { this.slowSince = null; if (v > GO_V) this.held = false; }

    if (dist(fix.p, me.route.pos(me.route.length)) < ARRIVE || (!me.off && me.route.length - m.s < ARRIVE)) this.finish(true);
  }
  tick(dt) {
    if (this.state !== 'racing' || this.paused) return;
    while (dt > 0) { const h = Math.min(dt, 0.2); this._step(h); dt -= h; }
  }
  _step(h) {
    this.elapsed += h; this.fixAge += h;
    const { red, me } = this;
    if (red.finishedAt == null) {
      if (this.held) red.v = Math.max(0, red.v - 3.5 * h);
      else red.v = Math.min(red.v + ACCEL * h, Math.max(1, red.route.speed(red.s)));
      red.s += red.v * h;
      if (red.s >= red.route.length - ARRIVE) { red.finishedAt = this.elapsed; red.v = 0; }
    }
    // Entre leituras (e em túneis) o cinzento continua à última velocidade.
    if (!me.off) {
      const c = me.correction * Math.min(1, h * 2); me.correction -= c;
      const dr = this.fixAge < 120 ? me.v * h : 0;
      me.s = Math.min(me.route.length, Math.max(0, me.s + dr + c));
      me.p = me.route.pos(me.s); me.heading = me.route.heading(me.s);
    }
  }
  setPaused(on) { if (this.state === 'racing') { this.paused = on; this.slowSince = null; } }
  // Novo caminho depois de um desvio: só muda o teu, o vermelho mantém o dele.
  reroute(route) {
    const m = route.match(this.lastFix.p);
    Object.assign(this.me, { route, s: m.s, off: false, correction: 0 }); this.offSince = null;
  }
  // Positivo = vais à frente
  gap() {
    const { red, me } = this;
    return {
      seconds: red.route.timeLeft(red.s) - me.route.timeLeft(me.s) - this.penalty,
      metres: (red.route.length - red.s) - (me.route.length - me.s),
    };
  }
  finish(arrived) {
    const r = this.red, tail = r.route.timeLeft(r.route.length - ARRIVE);
    this.state = 'done';
    const mine = this.elapsed + this.penalty;
    const red = r.finishedAt ?? this.elapsed + Math.max(0, r.route.timeLeft(r.s) - tail);
    this.result = { arrived, mine, red, raw: this.elapsed, penalty: this.penalty, stops: this.stops, driven: this.driven };
  }
}

// Condutor simulado: gera leituras de GPS como as do telemóvel, uma por segundo.
export class SimDriver {
  constructor(route, rnd = Math.random) {
    this.route = route; this.rnd = rnd; this.t = 0; this.s = 0; this.v = 0; this.next = 0; this.wait = 0;
    this.mood = 1; this.manualStop = false; this.lights = [];
    for (let s = 300; s < route.length - 200; s += 350 + rnd() * 700)
      if (route.limitAt(s).limit <= 50 && rnd() < 0.5) this.lights.push({ s, wait: 6 + rnd() * 22 });
  }
  tick(dt, emit) {
    while (dt > 1e-9) {
      const h = Math.min(dt, 0.2); dt -= h; this.t += h;
      if (this.rnd() < h / 25) this.mood = 0.88 + this.rnd() * 0.18;
      let target = Math.max(1.5, this.route.speed(this.s) * this.mood);
      const light = this.lights[0];
      if (light) {
        const d = light.s - this.s;
        if (d < 1) { target = 0; if (this.v < 0.3 && (light.wait -= h) <= 0) this.lights.shift(); }
        else target = Math.min(target, Math.max(0.8, Math.sqrt(2 * 2 * d)));
      }
      if (this.manualStop || this.t < 2 || this.s >= this.route.length - 5) target = 0;
      this.v += Math.max(-3.5 * h, Math.min(1.8 * h, target - this.v)); if (this.v < 0.05) this.v = 0;
      this.s = Math.min(this.route.length, this.s + this.v * h);
      if (this.t >= this.next) {
        this.next += 1; const p = this.route.pos(this.s), j = () => (this.rnd() - 0.5) * 6 / 111000;
        emit({ t: this.t, p: [p[0] + j(), p[1] + j()], speed: this.v, accuracy: 5 });
      }
    }
  }
}
