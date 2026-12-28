import { Route, decodePolyline, edgeLimit } from './engine.js?v=5';
const VALHALLA = 'https://valhalla1.openstreetmap.de', PHOTON = 'https://photon.komoot.io';

async function getJSON(url, body) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 30000);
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

async function limitsFor(points, maneuvers) {
  // Se faltar o detalhe, usa a velocidade média de cada manobra.
  const segs = points.map(() => ({ limit: 50, known: false, roundabout: false }));
  for (const m of maneuvers) {
    const avg = m.time ? m.length / m.time * 3600 : 50;
    const limit = avg > 95 ? 120 : avg > 65 ? 90 : 50;
    for (let i = m.begin_shape_index; i < m.end_shape_index; i++) segs[i].limit = limit;
  }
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
    } catch (err) { console.warn('limites em falta num troço', err.message); }
  }));
  return segs;
}

export async function planRoute(from, to, below) {
  const ll = p => ({ lat: p[0], lon: p[1] });
  const r = await getJSON(VALHALLA + '/route', { locations: [ll(from), ll(to)], costing: 'auto', units: 'kilometers' });
  const leg = r.trip.legs[0], points = decodePolyline(leg.shape);
  return new Route(points, await limitsFor(points, leg.maneuvers), below);
}

// Limites de uma viagem gravada: um por ponto, ou null onde o mapa não sabe.
export async function trackLimits(points) {
  const out = points.map(() => null), SIZE = 2500, jobs = [];
  for (let a = 0; a < points.length; a += SIZE) jobs.push((async () => {
    const r = await getJSON(VALHALLA + '/trace_attributes', {
      shape: points.slice(a, a + SIZE).map(([lat, lon]) => ({ lat, lon })), shape_match: 'map_snap', costing: 'auto',
      filters: { action: 'include', attributes: ['edge.speed_limit', 'edge.road_class', 'edge.use', 'edge.density', 'matched.edge_index', 'matched.type'] },
    });
    r.matched_points?.forEach((m, i) => { const e = r.edges[m.edge_index]; if (e) out[a + i] = edgeLimit(e); });
  })());
  await Promise.all(jobs);
  return out;
}
