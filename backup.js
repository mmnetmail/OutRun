// Cópia de segurança: um ficheiro com as viagens, os favoritos, a casa e as opções.
const num = Number.isFinite, point = p => Array.isArray(p) && p.length === 2 && num(p[0]) && num(p[1]) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180;
export const backupName = (now = new Date()) => `OutRun-copia-${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}.json`;
export const makeBackup = (settings, trips, places = [], now = Date.now()) => JSON.stringify({ app: 'OutRun', format: 1, date: now, settings, trips, places });

function goodSettings(s) {
  const out = {}; if (!s || typeof s !== 'object') return out;
  if (num(s.below) && s.below >= 0 && s.below <= 40) out.below = s.below;
  for (const k of ['mirrorStops', 'saveMap', 'glass']) if (typeof s[k] === 'boolean') out[k] = s[k];
  if (['normal', 'alfa', 'virago'].includes(s.cars)) out.cars = s.cars; else if (s.cars === 'piloto') out.cars = 'virago';   // nome usado na versão 21
  if (['light', 'dark'].includes(s.theme)) out.theme = s.theme;
  if (s.home && typeof s.home.name === 'string' && point(s.home.p)) out.home = { name: s.home.name, p: s.home.p };
  return out;
}
const goodRows = rows => Array.isArray(rows) && rows.length > 2 && rows.every((r, i) => Array.isArray(r) && num(r[0]) && point([r[1], r[2]]) && (!i || r[0] >= rows[i - 1][0]));
const goodTrip = t => !!t && ['string', 'number'].includes(typeof t.id) && typeof t.name === 'string' && num(t.date) && num(t.duration) && num(t.length) && goodRows(t.rows) && (!t.back || (num(t.back.date) && goodRows(t.back.rows)));

// Lê o ficheiro sem confiar nele: o que não estiver em condições fica de fora e é contado.
export function readBackup(text) {
  let data; try { data = JSON.parse(text); } catch { data = null; }
  if (data?.app !== 'OutRun' || !Array.isArray(data.trips)) throw new Error('Este ficheiro não é uma cópia do OutRun.');
  if (data.format !== 1) throw new Error('Esta cópia é de uma versão mais recente. Atualiza a app e tenta outra vez.');
  const trips = data.trips.filter(goodTrip);
  const places = (Array.isArray(data.places) ? data.places : []).filter(f => f && typeof f.id === 'string' && typeof f.name === 'string' && point(f.p)).map(({ id, name, p }) => ({ id, name, p }));   // as cópias antigas não os têm
  return { settings: goodSettings(data.settings), trips, places, bad: data.trips.length - trips.length };
}
// Favoritos: junta os que faltam; os que já cá estão ficam como estão.
export const mergePlaces = (mine, theirs) => theirs.reduce((all, f) => all.some(m => m.id === f.id || (m.p[0] === f.p[0] && m.p[1] === f.p[1])) ? all : [...all, f], mine);
// Junta sem apagar: numa viagem que exista nos dois lados fica a gravação mais recente de cada sentido.
export function mergeTrips(mine, theirs) {
  const all = new Map(mine.map(t => [t.id, t])); let added = 0;
  for (const t of theirs) {
    const old = all.get(t.id); if (!old) { all.set(t.id, t); added++; continue; }
    const base = t.date > old.date ? t : old, back = (t.back?.date ?? 0) > (old.back?.date ?? 0) ? t.back : old.back;
    all.set(t.id, back ? { ...base, back } : base);
  }
  return { trips: [...all.values()].sort((a, b) => b.date - a.date), added };
}
