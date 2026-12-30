// Regresso legal: o caminho permitido mais perto da viagem gravada, com os tempos dela.
import { Route } from './engine.js?v=22';
const NEAR = 45;   // metros: a faixa contrária de uma via rápida ainda conta como a mesma estrada

// Troços de orig que ficam longe de cand: [{from, to}] em metros, e a parte coberta (0 a 1)
export function compare(orig, cand) {
  const step = Math.max(40, orig.length / 700), gaps = []; let gap = null, ok = 0, n = 0;
  for (let s = 0; s <= orig.length; s += step) {
    n++;
    if (cand.match(orig.pos(s)).d <= NEAR) { ok++; gap = null; } else if (gap) gap.to = s; else gaps.push(gap = { from: s, to: s });
  }
  return { gaps: gaps.filter(g => g.to - g.from >= 120), covered: ok / n };
}
// orig: viagem já invertida (Route). fetchRoute(pontos) devolve {points, …} de um caminho legal.
export async function legalReturn(orig, fetchRoute, tries = 8) {
  const ends = [orig.pos(0), orig.pos(orig.length)], plain = r => new Route(r.points, r.points.map(() => ({ limit: 50 })));
  const ask = async vias => { const r = await fetchRoute([ends[0], ...vias.map(s => orig.pos(s)), ends[1]]), route = plain(r); return { r, route, vias, ...compare(orig, route) }; };
  let best = await ask([]); const refused = [];
  // Onde o caminho se afasta da viagem original, pede para passar por lá, se isso não obrigar a grandes voltas.
  while (--tries > 0) {
    const g = best.gaps.filter(g => !refused.some(s => s >= g.from && s <= g.to)).sort((a, b) => (b.to - b.from) - (a.to - a.from))[0];
    if (!g || best.vias.length >= 12) break;
    const mid = (g.from + g.to) / 2, next = await ask([...best.vias, mid].sort((a, b) => a - b)).catch(() => null);
    const gained = next ? (next.covered - best.covered) * orig.length : 0;   // metros da viagem original recuperados
    if (gained > 60 && next.route.length - best.route.length <= gained + 150) best = next; else refused.push(mid);
  }
  return best;
}
// Linhas [segundos, lat, lon] para route, com as velocidades e paragens de ghost (a gravação invertida).
export function retime(route, ghost) {
  const { S, T } = ghost, stops = [], M = [0];   // M: tempo só em andamento
  for (let i = 1; i < S.length; i++) {
    const still = S[i] === S[i - 1]; if (still) stops.push({ s: S[i], wait: T[i] - T[i - 1] });
    M.push(M[i - 1] + (still ? 0 : T[i] - T[i - 1]));
  }
  const pace = s => { const a = Math.max(0, s - 60), b = Math.min(S.at(-1), s + 60); return (b - a) / Math.max(1, ghost._lerp(S, M, b) - ghost._lerp(S, M, a)); };
  const ratio = Math.min(1.2, Math.max(0.5, ghost.route.length / M.at(-1) / (route.length / route.base.duration)));
  const rows = [], limits = []; let t = 0, at = 0, kept = { k: 0, h: route.heading(0) };
  const r6 = x => Math.round(x * 1e6) / 1e6;
  const put = (k, again) => {
    const p = route.grid[k]; rows.push([Math.round(t * 10) / 10, r6(p[0]), r6(p[1])]);
    if (!again) { const l = route.limitAt(k * route.step); limits.push(l.limit && [l.limit, +l.known]); }
  };
  put(0);
  for (let k = 1; k <= route.n; k++) {
    const p = route.grid[k], h = route.heading(k * route.step), v = Math.max(2, (route.v[k] + route.v[k - 1]) / 2);
    let m = ghost.route.match(p, at - 30, at + 250, h), speed = v * ratio, wait = 0;
    if (m.d > NEAR || m.opposed) m = ghost.route.match(p, at, at + 3000, h);   // de volta à estrada da gravação, mais à frente?
    if (m.d <= NEAR && !m.opposed) {
      speed = Math.max(2, Math.min(pace(m.s), v * 1.4)); at = Math.max(at, m.s);
      while (stops.length && stops[0].s <= at) { const x = stops.shift(); if (x.s > at - 400) wait += x.wait; }
    }
    t += route.step / speed;
    if (wait || k === route.n || Math.abs(((h - kept.h + 540) % 360) - 180) > 4 || (k - kept.k) * route.step >= 40 || route.limit[k] !== route.limit[kept.k]) { put(k); kept = { k, h }; }
    if (wait && k < route.n) { t += wait; put(k, true); }
  }
  return { rows, limits };
}
