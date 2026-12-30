import { Route, decodePolyline, edgeLimit } from './engine.js?v=18';
import { legalReturn, retime } from './back.js?v=18';
const VALHALLA = 'https://valhalla1.openstreetmap.de', PHOTON = 'https://photon.komoot.io';

async function getJSON(url, body, ms = 30000) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, body ? { method: 'POST', body: JSON.stringify(body), signal: ctl.signal } : { signal: ctl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(timer); }
}

export async function search(q, near) {
  let url = `${PHOTON}/api/?limit=6&q=${encodeURIComponent(q)}`;
  if (near) url += `&lat=${near[0].toFixed(1)}&lon=${near[1].toFixed(1)}`;  // só a zona aproximada
  const seen = new Set(), out = [];
  for (const f of (await getJSON(url)).features) {
    const p = f.properties, name = p.name || [p.street, p.housenumber].filter(Boolean).join(' ');
    const detail = [...new Set([p.street, p.city, p.county, p.country])].filter(x => x && x !== name).join(', ');
    if (!name || seen.has(name + detail)) continue;
    seen.add(name + detail);
    out.push({ name, detail, p: [f.geometry.coordinates[1], f.geometry.coordinates[0]] });
  }
  return out;
}

// Limites aproximados, pela velocidade média de cada manobra.
function roughLimits(points, maneuvers) {
  const segs = points.map(() => ({ limit: 50, known: false, roundabout: false }));
  for (const m of maneuvers) {
    const avg = m.time ? m.length / m.time * 3600 : 50;
    const limit = avg > 95 ? 120 : avg > 65 ? 90 : 50;
    for (let i = m.begin_shape_index; i < m.end_shape_index; i++) segs[i].limit = limit;
  }
  return segs;
}
async function limitsFor(points, maneuvers) {
  const segs = roughLimits(points, maneuvers);   // o que valer se faltar o detalhe
  const chunks = []; const SIZE = 3000;
  for (let i = 0; i < points.length - 1; i += SIZE) chunks.push([i, Math.min(points.length, i + SIZE + 1)]);
  await Promise.all(chunks.map(async ([a, b]) => {
    try {
      const r = await getJSON(VALHALLA + '/trace_attributes', {
        shape: points.slice(a, b).map(([lat, lon]) => ({ lat, lon })), shape_match: 'edge_walk', costing: 'auto',
        filters: { action: 'include', attributes: ['edge.speed_limit', 'edge.road_class', 'edge.use', 'edge.density',
          'edge.roundabout', 'edge.begin_shape_index', 'edge.end_shape_index'] },
      });
      for (const e of r.edges) {
        const seg = { ...edgeLimit(e), roundabout: !!e.roundabout };
        for (let i = e.begin_shape_index; i < e.end_shape_index && a + i < b - 1; i++) segs[a + i] = seg;
      }
    } catch {   // com pontos de passagem a meio de uma estrada: procura ponto a ponto
      try { (await trackRoad(points.slice(a, b))).limits.forEach((l, i) => { if (l && a + i < b - 1) segs[a + i] = l; }); }
      catch (err) { console.warn('limites em falta num troço', err.message); }
    }
  }));
  return segs;
}

async function fetchLegs(points, start = {}, ms) {
  const locations = points.map(([lat, lon], i) => i && i < points.length - 1
    ? { lat, lon, type: 'via', radius: 45, rank_candidates: false }   // serve qualquer das faixas
    : { lat, lon });
  Object.assign(locations[0], start);
  const r = await getJSON(VALHALLA + '/route', { locations, costing: 'auto', units: 'kilometers' }, ms), out = [], maneuvers = [];
  for (const leg of r.trip.legs) {
    const shape = decodePolyline(leg.shape), base = out.length ? out.length - 1 : 0;
    for (const m of leg.maneuvers) maneuvers.push({ ...m, begin_shape_index: m.begin_shape_index + base, end_shape_index: m.end_shape_index + base });
    out.push(...(out.length ? shape.slice(1) : shape));
  }
  return { points: out, maneuvers };
}
export async function planRoute(from, to, below) {
  const { points, maneuvers } = await fetchLegs([from, to]);
  return new Route(points, await limitsFor(points, maneuvers), below);
}
// Depois de um desvio: o caminho vem logo, a partir da direção em que vais; os limites certos chegam a seguir, em full.
export async function planDetour(from, heading, to, below) {
  const start = heading == null ? {} : { heading: Math.round(heading) % 360, heading_tolerance: 60 };
  const { points, maneuvers } = await fetchLegs([from, to], start, 8000);
  return { route: new Route(points, roughLimits(points, maneuvers), below), full: limitsFor(points, maneuvers).then(segs => new Route(points, segs, below)) };
}
// ghost: a gravação já invertida. Devolve {rows, limits} de um regresso sem contramão.
export async function planReturn(ghost) {
  const { r } = await legalReturn(ghost.route, fetchLegs);
  return retime(new Route(r.points, await limitsFor(r.points, r.maneuvers)), ghost);
}

// Para cada ponto de uma viagem gravada: o limite e a posição no centro da estrada, ou null onde o mapa não sabe.
export async function trackRoad(points) {
  const limits = points.map(() => null), snap = points.map(() => null), SIZE = 2500, jobs = [];
  for (let a = 0; a < points.length; a += SIZE) jobs.push((async () => {
    const r = await getJSON(VALHALLA + '/trace_attributes', {
      shape: points.slice(a, a + SIZE).map(([lat, lon]) => ({ lat, lon })), shape_match: 'map_snap', costing: 'auto',
      trace_options: { gps_accuracy: 8, search_radius: 40, turn_penalty_factor: 200 },   // evita entradas e saídas em ruas laterais
      filters: { action: 'include', attributes: ['edge.speed_limit', 'edge.road_class', 'edge.use', 'edge.density', 'edge.roundabout', 'matched.edge_index', 'matched.type', 'matched.point', 'matched.distance_from_trace_point'] },
    });
    r.matched_points?.forEach((m, i) => { 
      const e = r.edges[m.edge_index]; if (!e) return;
      limits[a + i] = { ...edgeLimit(e), roundabout: !!e.roundabout };
      if (m.type !== 'unmatched' && m.distance_from_trace_point <= 25) snap[a + i] = [m.lat, m.lon];
    });
  })());
  await Promise.all(jobs);
  return { limits, snap };
}
