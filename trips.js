// Viagens gravadas: ficam só neste telemóvel (localStorage).
const KEY = 'outrun.trips', DRAFT = 'outrun.draft';
const read = (k, fallback) => { try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch { return fallback; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };

export const readSettings = () => ({ below: 10, mirrorStops: true, saveMap: true, cars: 'normal', glass: true, ...read('outrun.settings', {}) });
export const saveSettings = s => write('outrun.settings', s);
export const listPlaces = () => read('outrun.places', []);
export const savePlaces = all => write('outrun.places', all);
export const listTrips = () => read(KEY, []);
export function saveTrip(trip) {
  const all = listTrips(), i = all.findIndex(t => t.id === trip.id);
  if (i < 0) all.unshift(trip); else all[i] = trip;
  navigator.storage?.persist?.().catch(() => {});
  return write(KEY, all);
}
export const saveTrips = all => write(KEY, all);
export const deleteTrip = id => write(KEY, listTrips().filter(t => t.id !== id));
// Rascunho: se o Safari fechar a meio, a gravação não se perde.
export const saveDraft = rows => write(DRAFT, rows);
export const readDraft = () => read(DRAFT, null);
export const clearDraft = () => { try { localStorage.removeItem(DRAFT); } catch { /* sem armazenamento */ } };
