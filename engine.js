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
  // below: km/h que o carro vermelho anda abaixo do limite. base é a mesma rota no limite.
  constructor(points, segs, below = 0) {
    this.points = points; this.segs = segs; this.below = below;
    this.base = below ? new Route(points, segs) : this;
    const cum = [0];
    for (let i = 1; i < points.length; i++) cum.push(cum[i - 1] + dist(points[i - 1], points[i]));
    this.length = cum[cum.length - 1];
    if (!(this.length > 1)) throw new Error('rota vazia');
    const n = Math.max(1, Math.ceil(this.length / DS));
    this.step = this.length / n; this.n = n;
    this.grid = []; this.limit = []; this.known = []; this.none = [];   // none: sem qualquer informação de limite
    const slow = [];
    for (let k = 0, i = 0; k <= n; k++) {
      const s = Math.min(k * this.step, this.length);
      while (i < points.length - 2 && cum[i + 1] <= s) i++;
      const f = Math.min(1, (s - cum[i]) / (cum[i + 1] - cum[i] || 1)), a = points[i], b = points[i + 1];
      this.grid.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
      this.limit.push(segs[i].limit); this.known.push(segs[i].known); this.none.push(!!segs[i].none); slow.push(segs[i].roundabout);
    }
    const heads = this.grid.map((p, k) => bearing(this.grid[Math.max(0, k - 1)], this.grid[Math.min(n, k + 1)]));
    const v = this.v = this.limit.map((l, k) => {
      let m = kmh(Math.min(l, Math.max(10, l - below)));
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
  withBelow(below) { return below === this.below ? this : new Route(this.points, this.segs, below); }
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
  limitAt(s) { const k = Math.min(this.n, Math.max(0, Math.round(s / this.step))); return { limit: this.none[k] ? null : this.limit[k], known: this.known[k] }; }
  // Ponto da rota mais perto de p, entre s0 e s1. Com head (direção do movimento, em graus),
  // um troço percorrido ao contrário só ganha se não houver outro razoável por perto.
  match(p, s0 = 0, s1 = this.length, head = null) {
    const k0 = Math.max(0, Math.floor(s0 / this.step)), k1 = Math.min(this.n - 1, Math.ceil(s1 / this.step));
    const cx = R * rad * Math.cos(p[0] * rad), cy = R * rad;
    let best = { s: s0, d: Infinity, cost: Infinity, opposed: false };
    for (let k = k0; k <= k1; k++) {
      const ax = (this.grid[k][1] - p[1]) * cx, ay = (this.grid[k][0] - p[0]) * cy;
      const dx = (this.grid[k + 1][1] - p[1]) * cx - ax, dy = (this.grid[k + 1][0] - p[0]) * cy - ay;
      const f = Math.min(1, Math.max(0, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(ax + f * dx, ay + f * dy);
      if (d >= best.cost) continue;
      const opposed = head != null && Math.abs(angleDiff(head, Math.atan2(dx, dy) / rad)) > 100, cost = d + (opposed ? 45 : 0);
      if (cost < best.cost) best = { s: (k + f) * this.step, d, cost, opposed };
    }
    return best;
  }
}

function fixSpeed(prev, fix) {
  if (fix.speed != null && fix.speed >= 0) return fix.speed;
  if (!prev) return 0;
  const d = dist(prev.p, fix.p);
  return d < Math.max(4, fix.accuracy / 3) ? 0 : d / (fix.t - prev.t);
}
const OFF_ROUTE = 60, STOP_V = kmh(3), GO_V = kmh(8), START_V = kmh(8), TOLERANCE = kmh(3), PIN = 8;   // PIN: metros do destino em que a chegada conta
const SURE = 4;       // indícios necessários para dar o desvio como certo
const STILL_V = 0.7;   // m/s: abaixo disto o GPS só está a oscilar

// Estados: armed (à espera que arranques) → racing → done
export class Race {
  // Com ghost, o vermelho repete uma viagem gravada e ignora o que o cinzento fizer.
  // mirrorStops: o vermelho para quando o cinzento para.
  constructor(route, ghost = null, mirrorStops = true) {
    this.ghost = ghost; this.mirrorStops = mirrorStops; this.ghostStart = 0; this.penaltyFrom = 0; this.far = false; this.waiting = false; this.flow = 0; this.doubt = 0; this.go = null; this.back = 0; this.ghostS = 0;
    this.state = 'armed'; this.elapsed = 0; this.paused = false;
    this.red = { route, s: 0, v: 0, finishedAt: null };
    this.me = { route, s: 0, v: 0, p: route.pos(0), heading: route.heading(0), off: false, correction: 0 };
    this.held = false; this.penalty = 0; this.stops = 0; this.driven = 0; this.offDriven = 0; this.course = null; this.opposed = 0;
    this.lastFix = null; this.fixAge = Infinity; this.slowSince = null; this.offSince = null;
  }
  // Já há sinais de que viraste para outra estrada, mas ainda não é certo.
  get suspect() { return this.doubt >= 2; }
  get detour() { return !!this.ghost && this.me.route !== this.ghost.route; }
  // fix: {t: segundos, p: [lat, lon], speed: m/s ou null, accuracy: m, heading: graus ou null, road: posição na estrada do mapa ou null}
  onFix(fix) {
    if (this.state === 'done' || this.state === 'arriving' || fix.accuracy > 100) return;
    const me = this.me, prev = this.lastFix, dt = prev ? fix.t - prev.t : 0;
    if (prev && dt <= 0) return;
    const moved = prev ? dist(prev.p, fix.p) : 0;
    const v = fixSpeed(prev, fix);
    this.lastFix = fix; this.fixAge = 0; me.v = v;

    if (this.ghost && this.state === 'armed') {
      // Primeiro junto à partida: o trajeto pode voltar a passar por ela mais à frente.
      let m = me.route.match(fix.p, 0, Math.min(150, me.route.length / 2));
      if (m.d > OFF_ROUTE) m = me.route.match(fix.p, 0, Math.min(1000, me.route.length / 2));
      this.far = m.d > OFF_ROUTE; me.p = fix.p;
      if (!this.far) { me.s = m.s; me.p = me.route.pos(m.s); me.heading = me.route.heading(m.s); }
      if (this.far || v < START_V) return;
      this.state = 'racing'; me.s = m.s;
      this.ghostStart = this.penaltyFrom = this.ghost.timeAt(m.s); this.red.s = m.s;
      return;
    }
    const cameBack = this.offDriven > 0;   // regressa agora de um desvio
    if (moved > 5 && v > 2) this.course = bearing(prev.p, fix.p);
    const head = v > 2 ? this.course : null;
    this.jump = fix.heading == null && moved > v * dt * 1.6 + 8;   // salto do GPS: a direção não é de fiar
    this.go = v > 2 ? fix.heading ?? this.course : this.go;
    if (this.detour) this._rejoin(fix, v);
    let m = me.route.match(fix.p, me.s - 60, me.s + Math.max(150, v * dt * 2 + 100), head);
    // Vários segundos em sentido contrário: procura noutra passagem pela mesma estrada.
    this.opposed = m.opposed && m.d <= OFF_ROUTE ? this.opposed + 1 : 0;
    if (this.opposed >= 5) { const g = me.route.match(fix.p, 0, me.route.length, head); if (!g.opposed && g.d <= 30) { m = g; this.opposed = 0; } }
    // Ao regressar de um desvio procura primeiro para a frente: na ida e volta a estrada repete-se.
    if (m.d > OFF_ROUTE && this.offDriven) { const f = me.route.match(fix.p, me.s - 60, me.s + this.offDriven * 1.5 + 500, head); if (f.d < m.d) m = f; }
    if (m.d > OFF_ROUTE) { const g = me.route.match(fix.p, 0, me.route.length, head); if (g.d <= OFF_ROUTE) m = g; }
    this._judge(fix, m, v);
    if (m.d <= OFF_ROUTE + fix.accuracy / 2 && this.doubt < SURE) {
      me.off = false; this.offSince = null;
      me.correction = m.s - me.s;
      if (Math.abs(me.correction) > 80) { me.s = m.s; me.correction = 0; }
    } else {
      this.offSince ??= fix.t;
      if (fix.t - this.offSince >= 2 || this.doubt >= SURE) me.off = true;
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
    this.driven += v * Math.min(dt, 120); if (me.off) this.offDriven += v * dt; else this.offDriven = 0;
    // O tempo ganho acima do limite é devolvido como penalização.
    if (!me.off) {
      const lim = kmh(me.route.limitAt(me.s).limit ?? Infinity), span = Math.min(dt, 5);
      if (v > lim + TOLERANCE) this.penalty += span * (v - lim) / lim;
    }
    if (v < STOP_V) {
      this.slowSince ??= fix.t;
      if (!this.held && fix.t - this.slowSince >= 1.5) { this.held = true; this.stops++; }
    } else { this.slowSince = null; if (v > GO_V) this.held = false; }

    if (this.ghost && this.driven < me.route.length * 0.5) return;   // viagens que acabam onde começam
    // Passar ao lado do destino a meio do caminho não conta: só perto do fim do trajeto.
    const left = me.route.length - m.s, gap = dist(fix.p, me.route.pos(me.route.length)), last = left < 150 || (cameBack && this.driven > me.route.length * 0.8);
    if (!me.off && (left <= PIN || (gap <= 15 && last))) this._arrive(m.s, this.elapsed + Math.min(3, left / Math.max(3, v)));
    // Estacionaste mesmo ao lado: conta desde que paraste.
    else if (v < STOP_V && fix.t - this.slowSince >= 5 && gap <= 25 + fix.accuracy / 2 && (last || me.off)) this._arrive(m.s, this.elapsed - (fix.t - this.slowSince));
  }
  // Chegaste. Falta os carros andarem até ao pino no ecrã, e o vermelho também, se já vier perto.
  _arrive(s, at) {
    const { me } = this; this.state = 'arriving'; this.mineAt = at; this.tailS = this.detour ? null : s;
    if (me.off) { me.off = false; me.s = Math.max(s, me.route.length - 30); }
    this.doubt = 0; this.held = false;
  }
  get redLeft() {   // segundos até o vermelho chegar
    const { red, ghost } = this;
    return red.finishedAt != null ? 0 : ghost ? Math.max(0, ghost.timeAt(red.route.length) - this.ghostStart - this.elapsed) : red.route.timeLeft(red.s);
  }
  // Junta indícios de desvio: afastado do trajeto e noutra direção (ou noutra estrada do mapa), ou em sentido contrário.
  _judge(fix, m, v) {
    if (v <= 2 || this.state !== 'racing') return;
    const { route } = this.me; if (route.length - m.s < 40) return;   // a entrar no estacionamento do destino
    if (this.jump) return;
    const q = fix.road ? route.match(fix.road, m.s - 80, m.s + 80) : m;
    const turned = this.go == null ? 0 : Math.abs(angleDiff(this.go, route.heading(q.s)));
    const margin = (fix.road ? 10 : 12 + fix.accuracy / 2) + (this.ghost && !this.detour ? 8 : 0);   // uma gravação é menos exata
    const away = q.d > margin && (turned > 30 || (fix.road && q.d > margin + 5));
    if (away) this.doubt = Math.min(SURE + 2, this.doubt + (fix.road && turned > 30 ? 2 : 1));
    else if (!this.ghost && this.opposed >= 4 && turned > 120) this.doubt = SURE;   // inversão de marcha
    else this.doubt = Math.max(0, this.doubt - 2);
  }
  // Numa viagem gravada: depois de um desvio, volta ao trajeto gravado assim que passas nele.
  _rejoin(fix, v) {
    if (v <= 2) return;
    const { route } = this.ghost, g = route.match(fix.road || fix.p, this.ghostS - 60, route.length, this.go);
    const same = g.d <= 15 && !g.opposed && Math.abs(angleDiff(this.go ?? 0, route.heading(g.s))) < 30;
    this.back = same ? this.back + 1 : 0;
    if (this.back >= 3) { Object.assign(this.me, { route, s: g.s, off: false, correction: 0 }); this.back = this.doubt = 0; this.offSince = null; }
  }
  tick(dt) {
    if ((this.state !== 'racing' && this.state !== 'arriving') || this.paused) return;
    while (dt > 0 && this.state !== 'done') { const h = Math.min(dt, 0.2); this._step(h); dt -= h; }
  }
  _step(h) {
    this.elapsed += h; this.fixAge += h;
    const { red, me } = this;
    if (this.waiting) {   // ao lado do cinzento até ele voltar a andar na estrada
      if (!this.detour) { red.route = me.route; red.s = me.s; }
      red.v = 0;
      if (this.ghost) this.ghostStart = this.ghost.timeAt(red.s) - this.elapsed;
      if (me.v > GO_V && !me.off && !this.detour && this.fixAge < 3) this.waiting = false;
    } else if (this.ghost) {
      const s = this.ghost.sAt(this.ghostStart + this.elapsed);
      red.v = (s - red.s) / h; red.s = s;
      if (red.finishedAt == null && s >= red.route.length - 0.5) red.finishedAt = this.elapsed;
    } else if (red.finishedAt == null) {
      if (this.held && this.mirrorStops) red.v = Math.max(0, red.v - 3.5 * h);
      else red.v = Math.min(red.v + ACCEL * h, Math.max(1, red.route.speed(red.s)));
      red.s = Math.min(red.route.length, red.s + red.v * h);
      if (red.s >= red.route.length - 0.5) { red.finishedAt = this.elapsed; red.v = 0; }
    }
    if (this.state === 'arriving') {
      this.flow = Math.max(4, this.flow); me.s = Math.min(me.route.length, me.s + this.flow * h);
      me.p = me.route.pos(me.s); me.heading = me.route.heading(me.s);
      if (me.s < me.route.length) return;
      me.v = 0; if (this.waiting) red.finishedAt ??= this.mineAt;
      if (red.finishedAt != null || this.redLeft > 10) this.finish(true);
      return;
    }
    // Entre leituras (e em túneis) o cinzento continua à última velocidade.
    if (!me.off) {
      // O acerto com o GPS só acelera ou abranda um pouco o carro: nunca o puxa para trás em andamento.
      const target = this.fixAge < 120 && me.v >= STILL_V ? me.v : 0;
      // Parado, as oscilações do GPS não mexem o carro.
      const room = target ? Math.max(1.5, target * 0.35) : Math.abs(me.correction) > 10 ? 2 : 0;
      const want = target + Math.max(-room, Math.min(room, me.correction * 0.8));
      this.flow += ((target ? Math.max(0, want) : want) - this.flow) * (1 - Math.exp(-h * 3));
      if (!want && Math.abs(this.flow) < 0.1) this.flow = 0;
      me.correction -= (this.flow - target) * h;
      me.s = Math.min(me.route.length, Math.max(0, me.s + this.flow * h));
      me.p = me.route.pos(me.s); me.heading = me.route.heading(me.s);
      if (this.ghost && !this.detour) this.ghostS = me.s;
    }
  }
  // Traz o vermelho para junto do cinzento; a comparação recomeça daí.
  bringRed() {
    if (this.state !== 'racing') return;
    this.waiting = true; this.red.finishedAt = null; this.penalty = 0;
    this.red.v = 0;
    if (this.ghost) this.red.s = this.detour ? this.ghostS : this.me.s; else { this.red.route = this.me.route; this.red.s = this.me.s; }
    if (this.ghost) { this.penaltyFrom = this.ghost.timeAt(this.red.s); this.ghostStart = this.penaltyFrom - this.elapsed; }
  }
  setPaused(on) { if (this.state === 'racing') { this.paused = on; this.slowSince = null; } }
  // Novo caminho depois de um desvio: só muda o teu, o vermelho mantém o dele.
  reroute(route) {
    const m = route.match(this.lastFix.p, 0, Math.min(route.length, 1500), this.go);
    Object.assign(this.me, { route, s: m.s, off: false, correction: 0 }); this.offSince = null; this.doubt = this.opposed = this.back = this.offDriven = 0;
  }
  // O mesmo caminho, agora com os limites de velocidade certos.
  refine(old, route) { if (this.me.route === old) this.me.route = route; }
  // Positivo = vais à frente. Só conta a posição na estrada, para bater certo com o mapa;
  // as penalizações mostram-se à parte e somam-se no fim.
  gap() {
    const { red, me, ghost } = this;
    if (this.detour) return {   // por outro caminho: compara o que falta a cada um
      seconds: ghost.duration - this.ghostStart - this.elapsed - me.route.timeLeft(me.s),
      metres: (red.route.length - red.s) - (me.route.length - me.s),
    };
    if (ghost) {   // a que horas passou aqui a viagem gravada?
      const then = ghost.timeAt(me.s);
      return {
        seconds: then - this.ghostStart - this.elapsed,
        metres: me.s - red.s,
      };
    }
    return {
      seconds: red.route.timeLeft(red.s) - me.route.timeLeft(me.s),
      metres: (red.route.length - red.s) - (me.route.length - me.s),
    };
  }
  _ghostPenalty(t) { return Math.max(0, this.ghost.penaltyAt(t) - this.ghost.penaltyAt(this.penaltyFrom)); }
  timeLeft() { return this.ghost && !this.detour ? this.ghost.duration - this.ghost.timeAt(this.me.s) : this.me.route.base.timeLeft(this.me.s); }
  finish(arrived) {
    const mine = (this.mineAt ?? this.elapsed) + this.penalty, end = this.elapsed + this.redLeft;
    const red = (this.red.finishedAt ?? end) + (this.ghost ? this._ghostPenalty(this.ghost.timeAt(this.red.route.length)) : 0);
    this.state = 'done';
    this.result = { arrived, mine, red, raw: this.mineAt ?? this.elapsed, penalty: this.penalty, stops: this.stops, driven: this.driven };
  }
  // Estacionaste perto e carregaste em Terminar: vale como chegada.
  get nearEnd() { return this.state === 'arriving' || (!!this.lastFix && dist(this.lastFix.p, this.me.route.pos(this.me.route.length)) < 100 && this.driven > this.me.route.length * 0.5); }
}

const round6 = x => Math.round(x * 1e6) / 1e6;
// Grava uma viagem em linhas [segundos, lat, lon]. Uma paragem são duas linhas no mesmo sítio.
export class Recorder {
  constructor() { this.rows = []; this.last = null; this.state = 'armed'; this.v = 0; this.length = 0; this.heading = 0; this.t0 = 0; }
  get elapsed() { return this.last && this.state === 'recording' ? this.last.t - this.t0 : 0; }
  add(fix) {
    if (fix.accuracy > 50) return;
    const prev = this.last; if (prev && fix.t <= prev.t) return;
    const v = this.v = fixSpeed(prev, fix); this.last = fix;
    const row = (t, p) => this.rows.push([Math.round((t - this.t0) * 10) / 10, round6(p[0]), round6(p[1])]);
    if (this.state === 'armed') {
      if (v < START_V) return;
      const first = prev && fix.t - prev.t < 5 ? prev : fix;
      this.state = 'recording'; this.t0 = first.t; row(first.t, first.p);
      if (first === fix) return;
    }
    const a = this.rows.at(-1), b = this.rows.at(-2), at = [a[1], a[2]], d = dist(at, fix.p), t = fix.t - this.t0;
    if (v < STOP_V) {
      if (b && b[1] === a[1] && b[2] === a[2]) a[0] = Math.round(t * 10) / 10; else row(fix.t, at);
    } else if (d >= 4 && d / Math.max(1, t - a[0]) < 70) { this.length += d; this.heading = bearing(at, fix.p); row(fix.t, fix.p); }
  }
  // Viagem pronta a guardar, sem o tempo parado no fim. Com tail, junta os últimos metros da
  // viagem anterior (a corrida acaba um pouco antes do destino e a gravação não deve encolher).
  result(tail = null) {
    const rows = this.rows.map(r => [...r]), n = () => rows.length;
    if (tail) {
      const from = tail.ghost.timeAt(tail.s), base = this.elapsed;
      for (const [t, lat, lon] of tail.ghost.rows) if (t > from) rows.push([Math.round((base + t - from) * 10) / 10, lat, lon]);
    }
    while (n() > 1 && rows[n() - 1][1] === rows[n() - 2][1] && rows[n() - 1][2] === rows[n() - 2][2]) rows.pop();
    return rows;
  }
}
export const trackPoints = rows => rows.filter((r, i) => !i || r[1] !== rows[i - 1][1] || r[2] !== rows[i - 1][2]).map(r => [r[1], r[2]]);

// A mesma viagem ao contrário: cada troço e cada paragem demoram o mesmo.
export const reverseRows = rows => rows.map(([t, lat, lon]) => [Math.round((rows.at(-1)[0] - t) * 10) / 10, lat, lon]).reverse();

// Encosta a gravação ao centro da estrada. snap e limits têm um valor por ponto de trackPoints(rows).
export function snapTrack(rows, snap, limits) {
  const out = [], lim = []; let i = -1;
  rows.forEach((r, k) => {
    if (!k || r[1] !== rows[k - 1][1] || r[2] !== rows[k - 1][2]) i++;
    const p = snap?.[i] || [r[1], r[2]], last = out.at(-1);
    if (!last || last[1] !== p[0] || last[2] !== p[1]) lim.push(limits?.[i] ?? null);
    out.push([r[0], p[0], p[1]]);
  });
  return { rows: out, limits: lim };
}

// Viagem gravada, pronta a repetir. limits: por ponto, {limit, known} ou null.
export class Ghost {
  constructor(rows, limits = null) {
    this.rows = rows; const points = trackPoints(rows);
    this.route = new Route(points, points.map((_, i) => ({ limit: 50, known: false, none: !limits?.[i], roundabout: false, ...limits?.[i] })));
    this.T = rows.map(r => r[0]); this.S = [0];
    for (let i = 1; i < rows.length; i++) this.S.push(this.S[i - 1] + dist([rows[i - 1][1], rows[i - 1][2]], [rows[i][1], rows[i][2]]));
    this.duration = this.T.at(-1);
    this.P = [0];
    for (let i = 1; i < rows.length; i++) {
      const dt = this.T[i] - this.T[i - 1], v = dt > 0 ? (this.S[i] - this.S[i - 1]) / dt : 0;
      const lim = kmh(this.route.limitAt((this.S[i] + this.S[i - 1]) / 2).limit ?? Infinity);
      this.P.push(this.P[i - 1] + (v > lim + TOLERANCE ? Math.min(dt, 5) * (v - lim) / lim : 0));
    }
  }
  _lerp(xs, ys, x) {   // primeiro ponto em que xs chega a x
    if (x <= xs[0]) return ys[0];
    let lo = 0, hi = xs.length - 1; if (x > xs[hi]) return ys[hi];
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (xs[mid] >= x) hi = mid; else lo = mid; }
    return ys[lo] + (ys[hi] - ys[lo]) * (x - xs[lo]) / (xs[hi] - xs[lo] || 1);
  }
  sAt(t) { return this._lerp(this.T, this.S, t); }
  timeAt(s) { return this._lerp(this.S, this.T, s); }
  penaltyAt(t) { return this._lerp(this.T, this.P, t); }
}

// Condutor simulado: gera leituras de GPS como as do telemóvel, uma por segundo.
export class SimDriver {
  constructor(route, rnd = Math.random) {
    route = route.base; this.route = route; this.rnd = rnd; this.t = 0; this.s = 0; this.v = 0; this.next = 0; this.wait = 0;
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
      this.v += Math.max(-3.5 * h, Math.min(1.8 * h, target - this.v)); if (!target && this.v < 0.05) this.v = 0;
      this.s = Math.min(this.route.length, this.s + this.v * h);
      if (this.t >= this.next) {
        this.next += 1; const p = this.route.pos(this.s), j = () => (this.rnd() - 0.5) * 6 / 111000;
        emit({ t: this.t, p: [p[0] + j(), p[1] + j()], speed: this.v, accuracy: 5 });
      }
    }
  }
}
