// Descobre em que estrada vais. Em vez de escolher a mais próxima em cada leitura, compara
// caminhos: mudar para a rua do lado só ganha se as leituras seguintes o confirmarem.
const deg = 180 / Math.PI, KY = 110574;
const turn = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
export class RoadTracker {
  constructor() { this.reset(); }
  reset() { this.states = []; this.last = null; }
  // p: [lat, lon]; lines: [{coords: [[lon, lat]…], oneway: 1, -1 ou 0}]; heading em graus ou null se parado
  step(p, lines, { heading = null, accuracy = 8 } = {}) {
    const kx = 111320 * Math.cos(p[0] / deg), sigma = Math.min(15, Math.max(6, accuracy * 0.8)), reach = Math.max(30, sigma * 3.5);
    const all = [];
    for (const { coords, oneway } of lines) {
      let best = null;
      for (let i = 1; i < coords.length; i++) {
        const ax = (coords[i - 1][0] - p[1]) * kx, ay = (coords[i - 1][1] - p[0]) * KY;
        const dx = (coords[i][0] - p[1]) * kx - ax, dy = (coords[i][1] - p[0]) * KY - ay;
        const k = Math.min(1, Math.max(0, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1))), x = ax + k * dx, y = ay + k * dy, d = Math.hypot(x, y);
        if (d > reach) continue;
        let along = (Math.atan2(dx, dy) * deg + 360) % 360, cost = d * d / (2 * sigma * sigma);
        if (oneway === -1) along = (along + 180) % 360;
        if (heading != null) {
          if (turn(along, heading) > 90) { along = (along + 180) % 360; if (oneway) cost += 4; }
          cost += Math.min(8, (turn(along, heading) / 25) ** 2);
        }
        if (!best || cost < best.cost) best = { p: [p[0] + y / KY, p[1] + x / kx], heading: along, cost, road: true };
      }
      if (best) all.push(best);
    }
    all.sort((a, b) => a.cost - b.cost);
    const next = [];
    for (const c of all) if (next.length < 10 && !next.some(n => this._d(n.p, c.p) < 2 && turn(n.heading, c.heading) < 20)) next.push(c);
    next.push({ p, heading, cost: 7, road: false });   // parque ou caminho que não está no mapa
    const moved = this.last ? this._d(this.last, p) : 0;
    if (this.states.length && moved < 300) for (const c of next)
      c.cost += Math.min(...this.states.map(s => s.cost + Math.min(12, Math.abs(this._d(s.p, c.p) - moved) / 4) + (s.road === c.road ? 0 : 2)
        // o avanço tem de ser na direção da estrada, não de lado
        + (c.road && s.road && moved > 4 ? Math.min(6, this._side(s.p, c) / 4) : 0)));
    const low = Math.min(...next.map(c => c.cost)); for (const c of next) c.cost -= low;
    this.states = next.filter(c => c.cost < 25); this.last = p;
    return this.states.find(c => c.cost === 0);
  }
  _d(a, b) { return Math.hypot((b[1] - a[1]) * 111320 * Math.cos(a[0] / deg), (b[0] - a[0]) * KY); }
  _side(a, c) {
    const x = (c.p[1] - a[1]) * 111320 * Math.cos(a[0] / deg), y = (c.p[0] - a[0]) * KY, h = c.heading / deg;
    return Math.abs(x * Math.cos(h) - y * Math.sin(h));
  }
}
