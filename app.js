import { Race, SimDriver, Recorder, Ghost, trackPoints, reverseRows, snapTrack, dist } from './engine.js?v=29';
import { load, download, clearMap, roadsNear } from './tiles.js?v=29';
import { RoadTracker } from './roads.js?v=29';
import { frameBoth, carSize, nearZoom, CLOSE, NORMAL, frameAll, boundsOf, between } from './camera.js?v=29';
import { Rerouter } from './reroute.js?v=29';
import { search, planRoute, planReturn, planDetour, trackRoad } from './routing.js?v=29';
import { makeBackup, readBackup, mergeTrips, mergePlaces, backupName } from './backup.js?v=29';
import { listTrips, saveTrip, saveTrips, deleteTrip, listPlaces, savePlaces, saveDraft, readDraft, clearDraft, readSettings, saveSettings } from './trips.js?v=29';

const $ = id => document.getElementById(id), body = document.body;
const root = document.documentElement, isDark = () => root.dataset.theme === 'dark';
const mapStyle = () => `https://tiles.openfreemap.org/styles/${isDark() ? 'fiord' : 'liberty'}`;
// O mapa lê primeiro o que está guardado no iPhone.
maplibregl.addProtocol('mapa', async ({ url, type }, ctl) => {
  const data = await load(url.replace('mapa://', 'https://'), ctl?.signal);
  return { data: type === 'json' ? JSON.parse(new TextDecoder().decode(data)) : data };
});
const map = new maplibregl.Map({
  transformRequest: url => ({ url: url.startsWith('https://tiles.openfreemap.org/') ? url.replace('https://', 'mapa://') : url }),
  container: 'map', style: mapStyle(),
  center: [-8.1, 40.3], zoom: 6.3, attributionControl: { compact: true }, pitchWithRotate: false,
});
const lngLat = p => [p[1], p[0]], tracker = new RoadTracker();
const settings = readSettings();
if (settings.cars === 'piloto') settings.cars = 'virago';   // a versão 21 tinha duas motas; ficou só a que tem condutor
// Modelos à escolha: o normal é desenhado; os outros são imagens, [a tua, a do adversário]. length é o comprimento no mapa, em píxeis.
// Nos carros o teu é o cinzento e o adversário o vermelho; nas motas a tua é a vermelha e a do adversário a preta.
// No código, «vermelho»/red é sempre o adversário e «cinzento»/me és sempre tu.
const MODELS = { normal: { length: 44 }, alfa: { files: ['alfa147-me', 'alfa147-red'], length: 52 },
  virago: { files: ['virago-piloto-red', 'virago-piloto-black'], length: 68, bike: true } };
const model = () => MODELS[settings.cars] ?? MODELS.normal, halfCar = () => Math.max(26, model().length / 2);
let here = null, from = null, to = null, route = null, planId = 0;
let race = null, rec = null, trip = null, ghost = null, unsaved = null, recShown = null, sim = null, rate = 1, watchId = null, wake = null, lastFrame = 0, endArmed = 0, camera = null;

const car = (cls, color, glass) => {
  const el = document.createElement('div'); el.className = 'car ' + cls;
  el.innerHTML = `<svg viewBox="0 0 24 44" aria-hidden="true"><g fill="#111"><rect x="0" y="7" width="4" height="9" rx="1.5"/><rect x="20" y="7" width="4" height="9" rx="1.5"/><rect x="0" y="29" width="4" height="9" rx="1.5"/><rect x="20" y="29" width="4" height="9" rx="1.5"/></g>
  <path d="M6 1h12q4 1 4 7v29q0 6-4 6H6q-4 0-4-6V8q0-6 4-7z" fill="${color}" stroke="#fff" stroke-width="1"/><path d="M5 15q7-4 14 0l-1.500 5h-11zM6.500 34h11l1.500 4H5z" fill="${glass}"/><path d="M4 3h4v2H4zM16 3h4v2h-4z" fill="#fff3b0"/></svg><img alt="" draggable="false">`;
  return new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'map', subpixelPositioning: true });
};
const redCar = car('red', '#d8231f', '#3a1412'), meCar = car('me', '#8d979f', '#22282d');
const rivalColor = () => model().bike ? '#111417' : '#d8231f';
function showModel() {
  document.documentElement.dataset.cars = settings.cars; const { files, bike } = model();
  document.documentElement.dataset.kind = bike ? 'bike' : 'car';
  if (files) [meCar, redCar].forEach((m, i) => { m.getElement().querySelector('img').src = `${files[i]}.webp?v=29`; });
  const mine = meCar.getElement().querySelector(files ? 'img' : 'svg').cloneNode(true); $('myModel').replaceChildren(mine);   // miniatura ao lado das opções
  if (map.getLayer('redRoute')) map.setPaintProperty('redRoute', 'line-color', rivalColor());
}
showModel();
document.querySelector('.models.drawn').append(...[meCar, redCar].map(m => m.getElement().querySelector('svg').cloneNode(true)));
const destPin = new maplibregl.Marker({ color: '#15191d' });

function notice(text, ms = 0) {
  clearTimeout(notice.timer); $('notice').textContent = text || ''; $('notice').hidden = !text;
  if (text && ms) notice.timer = setTimeout(() => notice(''), ms);
}
const mins = s => { const m = Math.max(1, Math.round(s / 60)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
const clock = s => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
const metres = m => m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`;

// ---- Mapa ----
const lines = {};   // o que está desenhado, para repor quando o mapa muda de dia para noite
map.once('load', () => document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'));
map.on('style.load', () => {
  // No mapa escuro as estradas quase não se distinguem do fundo: cores claras, por importância.
  if (isDark()) for (const l of map.getStyle().layers) {
    if (l['source-layer'] === 'transportation' && l.type === 'line') {
      const color = { highway_minor: '#8e99b3', highway_major_casing: '#2b3245', highway_major_inner: '#c3cad9', highway_major_subtle: '#aab3c6', highway_motorway_casing: '#2b3245', highway_motorway_inner: '#e0b36a', highway_motorway_subtle: '#e0b36a', tunnel_motorway_inner: '#a98a58' }[l.id];
      if (color) { map.setPaintProperty(l.id, 'line-color', color); map.setPaintProperty(l.id, 'line-opacity', 1); }
    } else if (l.id === 'building') {   // casas mais claras do que o fundo, com contorno, para se verem de noite
      for (const [k, v] of Object.entries({ 'fill-color': '#6f7c9f', 'fill-outline-color': '#a9b4d0', 'fill-antialias': true, 'fill-opacity': 0.9 })) map.setPaintProperty(l.id, k, v);
    } else if (l.id === 'highway_name_other') { map.setPaintProperty(l.id, 'text-color', '#ffffff'); map.setPaintProperty(l.id, 'text-halo-color', '#2b3245'); }
  }
  for (const [id, color, width, opacity] of [['redRoute', rivalColor(), 6, 0.5], ['route', '#2f7de1', 7, 0.75]]) {
    map.addSource(id, { type: 'geojson', data: lineData(lines[id]) });
    map.addLayer({ id, type: 'line', source: id, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': color, 'line-width': width, 'line-opacity': opacity } });
  }
});
const lineData = r => r ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: r.grid.map(lngLat) } } : { type: 'FeatureCollection', features: [] };
function draw(id, r) { lines[id] = r; if (id === 'route') body.classList.toggle('has-route', !!r); map.getSource(id)?.setData(lineData(r)); }

// ---- Dia e noite ----
function showTheme() { $('theme').setAttribute('aria-label', isDark() ? 'Mudar para o modo dia' : 'Mudar para o modo noite'); }
function setTheme(theme) {
  if (theme === root.dataset.theme) return;
  root.dataset.theme = theme; showTheme(); map.setStyle(mapStyle(), { diff: false });
}
$('theme').onclick = () => { const next = isDark() ? 'light' : 'dark'; setTheme(next); settings.theme = next; saveSettings(settings); };
// Enquanto não escolheres, segue o modo do iPhone.
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', e => { if (!settings.theme) setTheme(e.matches ? 'dark' : 'light'); });
showTheme();
function fit(points, padding, duration = 600) {
  const b = new maplibregl.LngLatBounds(); points.forEach(p => b.extend(lngLat(p)));
  map.fitBounds(b, { padding, duration, maxZoom: 17, bearing: 0 });
}
// Um toque fecha o menu aberto; manter o dedo meio segundo marca o destino.
const HOLD = 500;
let press = null, held = false;
const closeMenu = on => { body.classList.toggle('menu-closed', on); if (on) document.activeElement?.blur?.(); };
new MutationObserver(() => closeMenu(false)).observe(body, { attributes: true, attributeFilter: ['data-screen'] });
$('menu').onclick = () => closeMenu(false);
const release = () => { clearTimeout(press?.timer); press = null; };
function pressStart(e) {
  release(); held = false;
  if (body.dataset.screen !== 'plan' || e.originalEvent.touches?.length > 1 || e.originalEvent.button) return;
  const p = [e.lngLat.lat, e.lngLat.lng];
  press = { at: e.point, timer: setTimeout(() => {
    press = null; held = true; if (body.dataset.screen !== 'plan') return;
    $('results').hidden = true; closeMenu(false); setPlace('to', { name: 'Ponto no mapa', p });
  }, HOLD) };
}
map.on('touchstart', pressStart); map.on('mousedown', pressStart);
for (const type of ['touchmove', 'mousemove']) map.on(type, e => { if (press && Math.hypot(e.point.x - press.at.x, e.point.y - press.at.y) > 10) release(); });
for (const type of ['touchend', 'touchcancel', 'mouseup', 'dragstart', 'zoomstart']) map.on(type, release);
// Um toque no mapa apaga o destino escolhido; se não houver nenhum, fecha o menu aberto.
map.on('click', () => {
  if (body.dataset.screen === 'race') { setWide(false); return; }
  if (held) return;
  if (body.dataset.screen === 'plan' && to) { clearPlace(); closeMenu(false); notice('Trajeto apagado', 2000); } else closeMenu(true);
});
map.getCanvasContainer().addEventListener('contextmenu', e => e.preventDefault());

// Estrada em que vais, lida do mapa com o detalhe máximo, esteja o ecrã afastado ou não.
let lastRoad = null;
function onRoad(p, heading, accuracy) {
  if (lastRoad?.from === p) return lastRoad;   // cada leitura do GPS conta uma só vez
  return lastRoad = { ...findRoad(p, heading, accuracy), from: p };
}
function findRoad(p, heading, accuracy) {
  const roads = roadsNear(p);
  if (!roads) { tracker.reset(); return { p, heading, road: false }; }
  return tracker.step(p, roads, { heading, accuracy });
}
// Posição livre (a gravar ou fora do trajeto): encostada à estrada e suavizada entre leituras.
const free = { left: 0, t: null, raw: null, target: null, shown: null, heading: null, trail: [] };
function freePosition(fix, course, v, dt) {
  const { p } = fix, heading = fix.heading ?? course;
  if (p !== free.raw) {
    const road = onRoad(p, v > 2 ? heading : null, fix.accuracy); free.raw = p; free.target = road.p; free.aim = road.heading ?? free.heading ?? heading ?? 0;
    // Parado, as oscilações do GPS não mexem o carro.
    if (free.shown && v < 1 && dist(free.shown, road.p) < 12) free.target = free.shown;
    // Desliza a velocidade constante até à leitura nova, durante o tempo que falta para a seguinte.
    free.left = 1.2 * Math.min(2, Math.max(0.5, free.t == null ? 1 : fix.t - free.t)); free.t = fix.t;
    if (v > 2) free.trail.push(road.p);
  }
  free.heading = free.heading == null ? free.aim : free.heading + (((free.aim - free.heading + 540) % 360) - 180) * (1 - Math.exp(-dt * 4));
  const k = free.shown && dist(free.shown, free.target) < 200 ? Math.min(1, dt / Math.max(free.left, 0.001)) : 1, a = free.shown || free.target;
  free.left -= dt;
  return free.shown = [a[0] + (free.target[0] - a[0]) * k, a[1] + (free.target[1] - a[1]) * k];
}
// Quando os carros se tocam no ecrã, o vermelho fica transparente e o cinzento passa por cima.
function overlap() {
  const a = map.project(redCar.getLngLat()), b = map.project(meCar.getLngLat());
  const el = redCar.getElement(), under = el.classList.contains('under'), length = model().length - 1;
  el.classList.toggle('under', Math.hypot(a.x - b.x, a.y - b.y) < (length + (under ? 2 : -1)) * (camera?.shown ?? 1));   // folga, para não piscar
}

// ---- Escolha do trajeto ----
const locate = () => new Promise((ok, no) => navigator.geolocation
  ? navigator.geolocation.getCurrentPosition(g => ok(here = [g.coords.latitude, g.coords.longitude]), no, { enableHighAccuracy: true, timeout: 12000, maximumAge: 10000 })
  : no(new Error('sem GPS')));

// Botão da minha posição: centra o mapa e deixa um ponto azul que acompanha até começar uma viagem.
const hereDot = new maplibregl.Marker({ element: Object.assign(document.createElement('div'), { className: 'here' }) });
let hereWatch = null;
function hideHere() {
  if (hereWatch != null) navigator.geolocation.clearWatch(hereWatch);
  hereWatch = null; hereDot.remove(); $('whereAmI').className = '';
}
$('whereAmI').onclick = async () => {
  const b = $('whereAmI'), planning = () => ['plan', 'trips', 'trip', 'settings', 'places'].includes(body.dataset.screen);
  if (b.classList.contains('busy')) return;
  b.classList.add('busy');
  try {
    const p = await locate(); if (!planning()) return;
    hereDot.setLngLat(lngLat(p)).addTo(map); b.classList.add('on');
    // A folha tapa a parte de baixo: a posição fica no meio do mapa que se vê.
    const top = body.classList.contains('menu-closed') ? innerHeight : document.querySelector(`#${body.dataset.screen}`).getBoundingClientRect().top;
    const middle = innerWidth > innerHeight ? innerHeight / 2 : Math.max(90, top / 2);
    map.easeTo({ center: lngLat(p), zoom: 16, bearing: 0, offset: [0, middle - innerHeight / 2], duration: 700 });
    hereWatch ??= navigator.geolocation.watchPosition(g => {
      here = [g.coords.latitude, g.coords.longitude]; hereDot.setLngLat(lngLat(here));
    }, () => {}, { enableHighAccuracy: true });
  } catch (e) {
    notice(e.code === 1 ? 'Autoriza a localização nas definições do Safari' : 'Não consigo saber onde estás. Tenta ao ar livre.', 5000);
  } finally { b.classList.remove('busy'); }
};

function setPlace(which, place) {
  $(which).value = place.name; $(which).blur();
  if (which === 'to') { to = place.p; destPin.setLngLat(lngLat(to)).addTo(map); } else from = place.p;
  plan();
}
const HINT = $('hint').textContent;
function clearPlace() {
  to = null; destPin.remove(); $('to').value = ''; $('to').blur(); $('from').blur(); $('results').hidden = true;
  saving?.abort(); saving = null; document.querySelectorAll('.map-save').forEach(e => { e.hidden = true; });
  plan(); $('hint').textContent = HINT; $('hint').hidden = false;
}
// ---- Mapa do trajeto guardado no iPhone ----
let saving = null;
async function saveMap(points) {
  saving?.abort(); const ctl = saving = new AbortController();
  const say = text => { if (saving === ctl) document.querySelectorAll('.map-save').forEach(e => { e.textContent = text; e.hidden = !text; }); };
  if (!settings.saveMap) { say(''); return; }
  say('A guardar o mapa do trajeto…');
  try {
    const r = await download(points, (n, all) => say(`A guardar o mapa do trajeto: ${Math.round(100 * n / all)}%`), ctl.signal);
    say(r.full ? 'Sem espaço para guardar o mapa todo. Apaga mapas antigos nas opções.' : r.failed ? 'O mapa ficou incompleto. O resto descarrega-se pelo caminho.' : 'Mapa do trajeto guardado no iPhone.');
  } catch { say('Não consegui guardar o mapa. Descarrega-se pelo caminho.'); }
}
function planTimes() {
  $('eta').textContent = mins(route.base.duration);
  $('redPlan').textContent = `Ele demora ${mins(route.duration)}, ${settings.below ? `${settings.below} km/h abaixo do limite` : 'sempre no limite'}, e ${settings.mirrorStops ? 'para quando paras' : 'nunca para'}.`;
}
async function plan() {
  const id = ++planId; route = null; $('summary').hidden = true; draw('route', null);
  if (!to) return;
  $('hint').hidden = false; $('hint').textContent = 'A calcular o trajeto…';
  let start = from;
  if (!start) {
    try { start = await locate(); }
    catch { if (id === planId) { $('hint').textContent = 'Não consigo saber onde estás. Autoriza a localização ou escreve a partida.'; } return; }
  }
  try {
    const r = await planRoute(start, to, settings.below);
    if (id !== planId) return;
    route = r.withBelow(settings.below); planTimes(); $('km').textContent = `${metres(r.length)}, sem trânsito nem semáforos`;
    $('hint').hidden = true; $('summary').hidden = false;
    saveMap(r.grid); draw('route', r); fit(r.grid, { top: 60, left: 40, right: 76, bottom: Math.min($('plan').offsetHeight + 40, innerHeight * 0.65) });
  } catch (err) { console.error(err); if (id === planId) $('hint').textContent = 'Não consegui calcular o trajeto. Verifica a internet ou escolhe outro ponto.'; }
}
// Campo de pesquisa de moradas: sugestões em list, avisos em say (texto vazio esconde).
function searchBox(input, list, { pick, changed, say }) {
  let timer, seq = 0;
  const run = async () => {
    const q = input.value.trim(), n = ++seq;
    if (q.length < 3) { list.hidden = true; return; }
    try {
      const found = await search(q, from || here);
      if (n !== seq) return;
      list.replaceChildren(...found.map(f => {
        const li = document.createElement('li'), b = document.createElement('button'), small = document.createElement('small');
        b.append(f.name, small); small.textContent = f.detail; li.append(b);
        b.onclick = () => { seq++; list.hidden = true; pick(f); };
        return li;
      }));
      list.hidden = !found.length; say(found.length ? '' : 'Não encontrei esse sítio. Tenta outro nome ou mantém o dedo no mapa.');
    } catch { if (n === seq) say('A pesquisa falhou. Verifica a internet.'); }
  };
  input.addEventListener('input', () => { clearTimeout(timer); seq++; if (changed?.() !== false) timer = setTimeout(run, 350); });
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { clearTimeout(timer); run(); input.blur(); } });
}
for (const which of ['from', 'to']) searchBox($(which), $('results'), {
  pick: f => setPlace(which, f),
  say: text => { $('hint').hidden = !text; if (text) $('hint').textContent = text; },
  changed: () => {
    if (which === 'from') from = null; else to = null;
    planId++; route = null; $('summary').hidden = true; draw('route', null);
    if (which === 'from' && !$(which).value.trim()) { $('results').hidden = true; plan(); return false; }
    if (which === 'to') { destPin.remove(); if (!$(which).value.trim()) { $('results').hidden = true; $('hint').textContent = HINT; $('hint').hidden = false; return false; } }
  },
});

// Partir daqui: limpa a partida escrita; com destino refaz o trajeto, sem ele mostra-te no mapa.
$('fromHere').onclick = () => {
  from = null; $('from').value = ''; $('from').dispatchEvent(new Event('input')); $('from').blur();
  if (!to) $('whereAmI').onclick();
};
// ---- Favoritos ----
const GRIP = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14M5 12h14M5 16h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const TRASH = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const PLACES_HINT = 'Carrega 1 segundo num favorito para mudar a ordem ou apagar.', EDIT_HINT = 'Arrasta pelos três traços para mudar a ordem. Toca fora da lista para terminar.';
let newPlace = null;
const sayPlace = text => { $('placeNote').textContent = text; };
function showPlaces() {
  const all = listPlaces(), naming = !!newPlace;
  $('placeForm').hidden = !naming; $('placeAdd').hidden = naming; $('placeTo').hidden = !to;
  $('noPlaces').hidden = naming || all.length > 0; $('placeList').hidden = !all.length;
  $('placeList').replaceChildren(...all.map(f => {
    const li = document.createElement('li'), go = document.createElement('button'); li.dataset.id = f.id;
    go.textContent = f.name; go.onclick = () => { if (editing()) return; newPlace = null; body.dataset.screen = 'plan'; showPlan(); setPlace('to', f); };
    holdToEdit(go); li.append(go);
    if (all.length > 1) {
      const grip = document.createElement('button'); grip.className = 'grip'; grip.innerHTML = GRIP; grip.ariaLabel = `Mudar a ordem de ${f.name}: arrasta, ou usa as setas para cima e para baixo`;
      dragToSort(grip, li); li.append(grip);
    }
    const del = document.createElement('button'), rest = () => { delete del.dataset.armed; del.innerHTML = TRASH; del.ariaLabel = `Apagar ${f.name}`; };
    del.className = 'remove'; rest();
    del.onclick = () => {   // o segundo toque confirma
      if (!del.dataset.armed) { del.dataset.armed = 1; del.textContent = 'Apagar?'; del.ariaLabel = `Confirmar: apagar ${f.name}`; setTimeout(rest, 4000); return; }
      savePlaces(listPlaces().filter(x => x.id !== f.id)); showPlaces(); sayPlace(`«${f.name}» apagado.`);
    };
    li.append(del); return li;
  }));
  if (!all.length) $('placeList').classList.remove('editing');
}
// Carregar 1 segundo num favorito mostra os três traços e o caixote do lixo; um toque fora da lista volta ao normal.
const HOLD_EDIT = 1000, editing = () => $('placeList').classList.contains('editing');
const hintPlaces = () => sayPlace(!listPlaces().length ? '' : editing() ? EDIT_HINT : PLACES_HINT);
function editPlaces(on) { if (on === editing()) return; $('placeList').classList.toggle('editing', on); if (!on) showPlaces(); hintPlaces(); }
// Pisca uma vez, para se perceber que o segundo já passou.
function blink(li) { li.classList.add('blink'); li.onanimationend = () => li.classList.remove('blink'); }
function holdToEdit(go) {
  let timer = 0, at = null; const stop = () => clearTimeout(timer);
  go.onpointerdown = e => { if (!e.isPrimary || e.button) return; at = e; stop(); timer = setTimeout(() => { if (editing()) return; editPlaces(true); blink(go.parentElement); }, HOLD_EDIT); };
  go.onpointermove = e => { if (at && Math.hypot(e.clientX - at.clientX, e.clientY - at.clientY) > 10) stop(); };
  go.onpointerup = go.onpointercancel = go.onpointerleave = stop;
  go.oncontextmenu = e => e.preventDefault();
  go.onkeydown = e => { if (e.key === 'Delete' || e.key === 'Backspace') editPlaces(true); };
}
document.addEventListener('click', e => {
  if (!editing() || $('placeList').contains(e.target)) return;
  editPlaces(false); if ($('map').contains(e.target)) e.stopPropagation();   // no mapa, o primeiro toque só termina a edição
}, true);

// Arrastar pela pega. São os vizinhos que mudam de sítio na página: mexer no que está debaixo do dedo interrompia o toque.
function savePlaceOrder() {
  const all = listPlaces(), order = [...$('placeList').children].map(li => li.dataset.id);
  if (!savePlaces(all.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)))) { showPlaces(); sayPlace('Sem espaço para guardar a nova ordem.'); }
}
function dragToSort(grip, li) {
  const list = $('placeList'), sheet = $('places'), scrolled = () => list.scrollTop + sheet.scrollTop; let drag = null;
  const follow = () => {
    const h = li.offsetHeight, y = Math.max(0, Math.min(list.scrollHeight - h, drag.top + drag.y - drag.y0 + scrolled() - drag.scroll)) + list.offsetTop;
    for (let p; (p = li.previousElementSibling) && y < p.offsetTop + p.offsetHeight / 2;) li.after(p);
    for (let n; (n = li.nextElementSibling) && y + h > n.offsetTop + n.offsetHeight / 2;) li.before(n);
    li.style.transform = `translateY(${y - li.offsetTop}px)`;
  };
  const step = () => {   // junto às margens do que se vê da lista, ela desliza
    if (!drag) return; const r = list.getBoundingClientRect(), s = sheet.getBoundingClientRect(), v = drag.y < Math.max(r.top, s.top) + 30 ? -6 : drag.y > Math.min(r.bottom, s.bottom) - 30 ? 6 : 0;
    if (v) { const was = list.scrollTop; list.scrollTop += v; if (list.scrollTop === was && (v < 0 ? r.top < s.top : r.bottom > s.bottom)) sheet.scrollTop += v; follow(); } requestAnimationFrame(step);
  };
  grip.onpointerdown = e => {
    if (drag || !e.isPrimary || e.button) return; e.preventDefault(); grip.setPointerCapture(e.pointerId);
    drag = { y: e.clientY, y0: e.clientY, top: li.offsetTop - list.offsetTop, scroll: scrolled() }; li.classList.add('dragging'); requestAnimationFrame(step);
  };
  grip.onpointermove = e => { if (drag) { drag.y = e.clientY; follow(); } };
  grip.onpointerup = grip.onpointercancel = () => { if (!drag) return; drag = null; li.classList.remove('dragging'); li.style.transform = ''; savePlaceOrder(); };
  grip.onkeydown = e => {
    const up = e.key === 'ArrowUp', other = up ? li.previousElementSibling : e.key === 'ArrowDown' ? li.nextElementSibling : null; if (!other) return;
    e.preventDefault(); if (up) li.after(other); else li.before(other); savePlaceOrder();
  };
}
function namePlace(p, name) { newPlace = { p }; sayPlace(''); showPlaces(); $('placeName').value = name; $('placeName').focus(); }
$('openPlaces').onclick = () => { newPlace = null; $('results').hidden = true; body.dataset.screen = 'places'; $('placeList').classList.remove('editing'); showPlaces(); hintPlaces(); };
$('placeTo').onclick = () => { const name = $('to').value.trim(); namePlace(to, name === 'Ponto no mapa' ? '' : name.slice(0, 40)); };
$('placeHere').onclick = async () => {
  sayPlace('À procura da tua posição…');
  try { const p = await locate(); if (body.dataset.screen === 'places') namePlace(p, ''); } catch { sayPlace('Não consigo saber onde estás. Autoriza a localização.'); }
};
$('placeCancel').onclick = () => { newPlace = null; showPlaces(); hintPlaces(); };
$('placeSave').onclick = () => {
  const name = $('placeName').value.trim(); if (!newPlace) return;
  if (!name) { sayPlace('Dá um nome ao sítio.'); $('placeName').focus(); return; }
  // Guardar outra vez o mesmo sítio só lhe muda o nome.
  const all = listPlaces(), same = all.find(f => dist(f.p, newPlace.p) < 15), place = { id: same?.id ?? String(Date.now()), name, p: newPlace.p.map(x => Math.round(x * 1e6) / 1e6) };
  if (!savePlaces(same ? all.map(f => f === same ? place : f) : [...all, place])) { sayPlace('Sem espaço para guardar o favorito.'); return; }
  navigator.storage?.persist?.().catch(() => {});
  newPlace = null; $('placeName').blur(); showPlaces(); sayPlace(same && same.name !== name ? `«${same.name}» passou a chamar-se «${name}».` : `«${name}» guardado neste iPhone.`);
};
$('placeName').onkeydown = e => { if (e.key === 'Enter') $('placeSave').click(); };

// ---- Casa ----
const sayHome = text => { $('homeHint').textContent = text; };
function setHome(name, p) { $('home').blur(); changeSettings({ home: p && { name, p } }); sayHome(p ? 'Casa guardada neste iPhone.' : HOME_HINT); }
const HOME_HINT = 'Depois basta carregar na casinha, ao lado do destino.';
searchBox($('home'), $('homeResults'), {
  pick: f => setHome([f.name, f.detail.split(', ')[0]].filter(Boolean).join(', '), f.p),
  say: text => sayHome(text && text.replace(' ou mantém o dedo no mapa', ' ou usa a tua posição quando estiveres em casa')),
  changed: () => { if (!$('home').value.trim()) { $('homeResults').hidden = true; setHome('', null); return false; } },
});
$('homeHere').onclick = async () => {
  sayHome('À procura da tua posição…');
  try { setHome('A minha posição marcada', await locate()); } catch { sayHome('Não consigo saber onde estás. Autoriza a localização.'); }
};
// Da posição atual para casa, estejas onde estiveres.
$('goHome').onclick = () => {
  if (!settings.home) { $('openSettings').click(); sayHome('Define primeiro a morada de casa.'); $('home').focus(); return; }
  $('from').value = ''; from = null; $('results').hidden = true; setPlace('to', { name: 'Casa', p: settings.home.p });
};

// ---- Opções ----
function showSettings() {
  const { below, mirrorStops } = settings;
  $('below').textContent = `${below} km/h`; $('belowLess').disabled = below <= 0; $('belowMore').disabled = below >= 40;
  $('belowExample').textContent = below ? `Numa estrada de 50 anda a ${Math.max(10, 50 - below)}; numa de 90, a ${90 - below}.` : 'Anda sempre ao limite da estrada.';
  if (document.activeElement !== $('home')) $('home').value = settings.home?.name || '';
  $('mirror').checked = mirrorStops; $('saveMap').checked = settings.saveMap; $('glass').checked = settings.glass; for (const r of document.getElementsByName('cars')) r.checked = r.value === settings.cars;
  $('mirrorExample').textContent = mirrorStops ? 'Ele só para quando tu paras, e volta a andar contigo.' : 'Ele nunca para até ao destino, mesmo que tu pares.';
}
function showGlass() { root.toggleAttribute('data-solid', !settings.glass); }
showGlass();
function changeSettings(change) { Object.assign(settings, change); saveSettings(settings); showModel(); showGlass(); showSettings(); }
$('openSettings').onclick = () => { showSettings(); sayBackup(BACKUP_HINT); $('homeResults').hidden = true; sayHome(HOME_HINT); $('results').hidden = true; $('clearMap').textContent = 'Apagar mapas guardados'; body.dataset.screen = 'settings'; };
// ---- Cópia de segurança ----
const BACKUP_HINT = 'Um ficheiro com as viagens, os favoritos, a casa e as opções. Mostra a tua morada e os teus trajetos a quem o abrir.';
const sayBackup = text => { $('backupNote').textContent = text; };
const placeCount = n => n === 1 ? '1 favorito' : `${n} favoritos`;
const tripCount = n => n === 1 ? '1 viagem' : `${n} viagens`;
$('backup').onclick = async () => {
  const trips = listTrips(), places = listPlaces(), file = new File([makeBackup(settings, trips, places)], backupName(), { type: 'application/json' });
  const what = `Cópia com ${tripCount(trips.length)}, ${placeCount(places.length)}${settings.home ? ' e a casa' : ''}.`;
  const check = `${what} Confirma na app Ficheiros que «${file.name}» lá está antes de removeres o OutRun.`;
  if (navigator.canShare?.({ files: [file] })) {
    try { sayBackup(`${what} Escolhe «Guardar em Ficheiros».`); await navigator.share({ files: [file] }); sayBackup(check); return; }
    catch (err) { if (err.name === 'AbortError') { sayBackup('A cópia não foi guardada.'); return; } console.warn('partilha', err.message); }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000); sayBackup(check);
};
$('restore').onclick = () => { $('restoreFile').value = ''; $('restoreFile').click(); };
$('restoreFile').onchange = async e => {
  const file = e.target.files[0]; if (!file) return;
  try {
    const copy = readBackup(await file.text());
    // Os limites e o regresso calculados voltam a obter-se da internet: se vierem estragados, ficam de fora.
    const sound = copy.trips.filter(t => isGood(t.rows)).map(t => {
      try { makeGhost(t, 'go'); makeGhost(t, 'back'); return t; }
      catch { const { limits, snap, legal, ...rest } = t; if (rest.back) rest.back = { rows: t.back.rows, date: t.back.date }; return rest; }
    });
    const bad = copy.bad + copy.trips.length - sound.length, { trips, added } = mergeTrips(listTrips(), sound), before = listPlaces(), places = mergePlaces(before, copy.places), extra = places.length - before.length;
    if (!savePlaces(places) || !saveTrips(trips)) { savePlaces(before); sayBackup('Sem espaço para repor a cópia. Não mudei nada.'); return; }
    changeSettings(copy.settings); if (copy.settings.theme) setTheme(copy.settings.theme);
    if (route) { route = route.withBelow(settings.below); planTimes(); }
    if (copy.settings.home) sayHome('Casa guardada neste iPhone.');
    sayBackup(`Cópia reposta: ${added ? `${tripCount(added)} de volta` : 'nenhuma viagem nova'}${extra ? `, ${placeCount(extra)}` : ''}${copy.settings.home ? ', a casa' : ''} e as opções.${bad ? ` ${tripCount(bad)} do ficheiro não se ${bad === 1 ? 'conseguiu' : 'conseguiram'} ler.` : ''}`);
  } catch (err) { console.warn('cópia', err); sayBackup(/cópia/.test(err.message) ? err.message : 'Não consegui ler esse ficheiro. Não mudei nada.'); }
};
$('belowLess').onclick = () => changeSettings({ below: Math.max(0, settings.below - 5) });
$('belowMore').onclick = () => changeSettings({ below: Math.min(40, settings.below + 5) });
$('mirror').onchange = e => changeSettings({ mirrorStops: e.target.checked });
for (const r of document.getElementsByName('cars')) r.onchange = () => changeSettings({ cars: r.value });   // escolha única: um modelo desliga os outros
$('glass').onchange = e => changeSettings({ glass: e.target.checked });
$('saveMap').onchange = e => { changeSettings({ saveMap: e.target.checked }); if (route) saveMap(route.grid); };
$('clearMap').onclick = () => confirmTap($('clearMap'), 'Apagar mapas guardados', async () => { saving?.abort(); await clearMap(); $('clearMap').textContent = 'Mapas apagados'; });
$('settingsOk').onclick = () => { if (route) { route = route.withBelow(settings.below); planTimes(); } body.dataset.screen = 'plan'; };

// ---- Corrida ----
async function keepAwake() {
  try { wake = await navigator.wakeLock.request('screen'); } catch { wake = null; }
}
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (rec && !race) saveDraft(rec.rows); } else if (body.dataset.screen === 'race') keepAwake(); });

// mode: 'limits' (respeita os limites), 'ghost' (repete uma viagem gravada) ou 'rec' (só grava)
function start(mode, simulated) {
  if (mode === 'limits' && !route) return;
  hideHere(); free.raw = free.target = free.shown = free.heading = free.t = pads = shownPads = shift = meShown = turned.me = turned.red = null; wasLoose = false; free.trail = []; tracker.reset(); redCar.getElement().classList.remove('under');
  race = mode === 'rec' ? null : mode === 'ghost' ? new Race(ghost.route, ghost) : new Race(route, null, settings.mirrorStops);
  rec = simulated || mode === 'limits' ? null : new Recorder(); recShown = null; lastDraft = 0;
  sim = simulated ? new SimDriver(race.me.route) : null; body.dataset.mode = mode;
  rate = 1; $('simRate').textContent = '1×'; $('simStop').textContent = 'Simular paragem'; $('pause').textContent = 'Pausa';
  body.classList.toggle('simulated', simulated); body.dataset.screen = 'race';
  camera = null; setWide(false); wide = 0; armEnd(false); rerouter.reset(); drawn = null;
  if (race) { redCar.setLngLat(lngLat(race.red.route.pos(0))).addTo(map); meCar.setLngLat(lngLat(race.me.p)).addTo(map); }
  else { draw('route', null); destPin.remove(); }
  keepAwake(); lastFrame = performance.now(); requestAnimationFrame(frame);
  if (!simulated) watchId = navigator.geolocation.watchPosition(
    g => { here = [g.coords.latitude, g.coords.longitude]; const f = { t: g.timestamp / 1000, p: here, speed: g.coords.speed, accuracy: g.coords.accuracy, heading: g.coords.heading >= 0 && g.coords.speed > 1 ? g.coords.heading : null };
      if (race && f.speed > 2 && f.heading != null && f.accuracy <= 20) { const m = onRoad(f.p, f.heading, f.accuracy); f.road = m.road ? m.p : null; }
      if (race?.state !== 'arriving') rec?.add(f);
      race?.onFix(f); },
    e => { if (e.code === 1) { finish(false); notice('Sem autorização para usar a localização', 6000); } },
    { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
}
// Tocar no carro cinzento: perguntar se o vermelho vem para junto dele.
Object.assign(meCar.getElement(), { role: 'button', tabIndex: 0, ariaLabel: 'És tu. Toca para o trazer para junto de ti' });
// O aviso fica sempre acima dos botões, tenham eles uma ou mais linhas.
new ResizeObserver(() => { const h = $('controls').offsetHeight; if (h) document.documentElement.style.setProperty('--controls', h + 'px'); }).observe($('controls'));
const askBring = e => { e.stopPropagation(); if (wideOn) { setWide(false); return; } if (race?.state === 'racing' && !race.waiting) { $('bring').hidden = false; $('bringYes').focus({ preventScroll: true }); } };
meCar.getElement().addEventListener('click', askBring);
meCar.getElement().addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); askBring(e); } });
$('bringNo').onclick = () => { $('bring').hidden = true; };
$('bringYes').onclick = () => { $('bring').hidden = true; if (race?.state !== 'racing') return; race.bringRed(); draw('redRoute', null); hud(); };
function status() {
  if (!race) return rec.state === 'recording' ? '' : rec.last ? 'Pronto. A gravação começa quando arrancares.' : 'À procura do GPS…';
  if (race.state === 'arriving') return race.redLeft && race.redLeft <= 10 ? 'Chegaste! Ele está quase…' : 'Chegaste!';
  if (race.waiting) return 'Ele está à tua espera';
  if (race.far) return dir === 'back' ? 'Vai até ao ponto de chegada para começar o regresso' : 'Vai até ao início da viagem gravada para começar';
  if (race.paused) return 'Em pausa';
  if (race.state === 'armed') return sim ? 'A arrancar…' : race.lastFix ? 'Pronto. A corrida começa quando arrancares.' : 'À procura do GPS…';
  if (race.me.off) return rerouter.failed ? 'Sem rede para calcular outro caminho. A tentar de novo…' : 'Novo caminho a ser calculado…';
  if (race.fixAge > 6 && !sim) return 'Sem sinal de GPS';
  if (race.held && !race.ghost && race.mirrorStops) return 'Parados';
  if (race.red.finishedAt != null) return 'Ele já chegou';
  return '';
}
let shownStatus = '';
function hud() {
  const g = race.gap(), { me, red } = race, even = Math.abs(g.seconds) < 1;
  $('hud').className = 'panel ' + (even ? '' : g.seconds > 0 ? 'ahead' : 'behind');
  const s = Math.abs(g.seconds); $('gapTime').textContent = s < 60 ? `${Math.round(s)} s` : `${clock(s)} min`;
  $('gapText').textContent = even ? 'Lado a lado' : `${g.seconds > 0 ? 'Vais à frente' : 'Vais atrás'}`;
  $('gapTime').className = s >= 600 ? 'long' : '';   // 10 minutos ou mais: letra menor, para caber ao lado da chegada
  const d = Math.abs(g.metres);
  if (!even && d >= 10) $('gapText').textContent += Math.sign(g.metres) === Math.sign(g.seconds) ? `, ${metres(d)}` : '';
  const l = me.route.limitAt(me.s); $('limit').textContent = l.limit ?? ''; $('limit').ariaLabel = l.limit == null ? 'Limite desconhecido' : `Limite: ${l.limit}${l.known ? '' : ', aproximado'}`; $('limit').className = l.limit == null ? 'none' : l.limit >= 100 ? 'three' : '';
  if (race.ghost && me.off && !race.waiting) { $('hud').className = 'panel'; $('gapTime').textContent = '–'; $('gapText').textContent = 'Diferença em espera'; }
  $('myEta').textContent = mins(race.timeLeft());
  const total = red.route.length, pct = left => `${Math.min(100, Math.max(0, 100 * (1 - left / total)))}%`;
  $('dotRed').style.left = pct(total - red.s); $('dotMe').style.left = pct(me.route.length - me.s);
  showStatus();
}
function showStatus() { const st = status(); if (st !== shownStatus) { shownStatus = st; notice(st); } }
// Área do mapa que os painéis não tapam, com folga para os carros caberem inteiros.
let pads = null;
function measure() {
  const top = $(race ? 'hud' : 'rec').getBoundingClientRect(), low = $('controls').getBoundingClientRect(), side = innerWidth > innerHeight;
  pads = { top: side ? 40 : top.bottom + halfCar() + 8, bottom: innerHeight - low.top + halfCar() + 8, left: side ? top.right + 34 : 40, right: 40 };
}
// Vista do trajeto inteiro, com os dois carros: liga no botão, desliga com um toque no mapa.
let wideOn = false, wide = 0, wideBox = null;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
function setWide(on) { wideOn = on; $('wide').setAttribute('aria-pressed', on); $('wide').ariaLabel = on ? 'Voltar à vista normal' : 'Ver o trajeto inteiro'; }
$('wide').onclick = () => {
  if (body.dataset.screen === 'race') { setWide(!wideOn); return; }
  const r = lines.route, sheet = body.classList.contains('menu-closed') ? 0 : $(body.dataset.screen).offsetHeight;   // antes de partir: enquadra outra vez o trajeto
  if (r) fit(r.grid, { top: 90, left: 40, right: 76, bottom: Math.min(sheet + 40, innerHeight * 0.65) });
};
new ResizeObserver(() => { const h = $('hud').offsetHeight; if (h) document.documentElement.style.setProperty('--hud', h + 'px'); }).observe($('hud'));
function wholeRoute() {
  const mine = race.me.route, his = race.red.route;
  if (wideBox?.mine !== mine || wideBox.his !== his) wideBox = { mine, his, box: boundsOf(his === mine ? [] : his.grid, boundsOf(mine.grid)) };
  const area = { width: innerWidth - shownPads.left - shownPads.right - 36, height: innerHeight - shownPads.top - shownPads.bottom - 20 };
  return { ...frameAll(boundsOf([meShown, redShown], wideBox.box), area, NORMAL), h: 0 };
}
// O mapa segue a direção do cinzento e afasta-se o necessário para o vermelho nunca sair do ecrã.
function moveCamera(dt) {
  if (!pads) measure();
  // Quando os painéis mudam de altura o mapa desliza em vez de saltar.
  shownPads ??= { ...pads }; for (const k in pads) shownPads[k] += (pads[k] - shownPads[k]) * (1 - Math.exp(-dt * 3));
  const me = race ? meShown : recShown, red = race ? redShown : me;
  const h = race && !race.me.off ? race.me.heading : free.heading ?? rec?.heading ?? race.me.heading, v = race ? race.me.v : rec.v;
  camera ??= { h, zoom: 99, size: 4 };
  // Carros maiores precisam de mais margem para caberem inteiros.
  const near = nearZoom(v, !race), extra = (camera.size - 1) * halfCar(), area = { width: innerWidth - shownPads.left - shownPads.right - extra - 16, height: innerHeight - shownPads.top - shownPads.bottom - extra * 2 - 16 };
  camera.h += (((h - camera.h + 540) % 360) - 180) * (1 - Math.exp(-dt * 3));
  const fitZoom = frameBoth(me, red, camera.h, area, CLOSE).zoom, { zoom, center } = frameBoth(me, red, camera.h, area, near);
  // Aproxima devagar; afasta logo que seja preciso.
  camera.zoom = Math.min(fitZoom, camera.zoom + (zoom - camera.zoom) * (camera.zoom === 99 ? 1 : 1 - Math.exp(-dt * 1.2)));
  camera.size = carSize(camera.zoom);
  let view = { zoom: camera.zoom, center, h: camera.h }, room = shownPads;
  wide = calm.matches ? +wideOn : Math.min(1, Math.max(0, wide + (wideOn ? dt : -dt) / 0.7));
  if (race && wide) {   // à direita, espaço para o botão não tapar o trajeto
    const w = wide * wide * (3 - 2 * wide); view = between(view, wholeRoute(), w); room = { ...shownPads, right: shownPads.right + 36 * w };
  }
  camera.shown = carSize(view.zoom); document.documentElement.style.setProperty('--car', camera.shown.toFixed(3));
  map.jumpTo({ center: lngLat(view.center), bearing: view.h, zoom: view.zoom, padding: room });
  map.redraw();   // desenha já, para o mapa e os carros mudarem na mesma imagem
}
// Viraste para outra estrada: novo caminho até ao destino, o mais depressa possível.
const rerouter = new Rerouter((from, heading, to) => planDetour(from, heading, to, settings.below));
let drawn = null;
function reroute() {
  const goal = race.ghost ? race.ghost.route.pos(race.ghost.route.length) : to, found = rerouter.step(race, goal, Date.now());
  if (found) {
    const current = race; race.reroute(found.route); saveMap(found.route.grid);
    found.full.then(r => { const was = drawn === found.route; current.refine(found.route, r); if (was && current.me.route === r) drawn = r; }, () => {});
  }
  if (drawn !== race.me.route) {
    if (drawn) { draw('redRoute', race.red.route === race.me.route ? null : race.red.route); draw('route', race.me.route); }
    drawn = race.me.route; destPin.setLngLat(lngLat(drawn.pos(drawn.length))).addTo(map);   // o pino fica onde a estrada acaba
  }
}
// Direções dos carros, suavizadas.
const turned = { me: null, red: null };
function turn(who, to, dt) {
  const a = turned[who]; return turned[who] = a == null ? to : a + (((to - a + 540) % 360) - 180) * (1 - Math.exp(-dt * 6));
}
// O vermelho de uma gravação: média de 3 segundos, porque o GPS gravado também treme.
function redAt() {
  const { red, ghost: g } = race; if (!g || race.waiting) return red.s;
  const t = race.ghostStart + race.elapsed, w = Math.min(1.5, race.elapsed, Math.max(0, g.duration - t)); let sum = 0;
  for (let i = -5; i <= 5; i++) sum += g.sAt(t + i * w / 5);
  return sum / 11;
}
// Entre a estrada livre e o trajeto o carro desliza em vez de saltar.
let shift = null, wasLoose = false;
function glide(p, loose, dt) {
  if (loose !== wasLoose && meShown) shift = dist(meShown, p) < 200 ? [meShown[0] - p[0], meShown[1] - p[1]] : null;
  wasLoose = loose; if (!shift) return p;
  const k = Math.exp(-dt * 2.5); shift = [shift[0] * k, shift[1] * k];
  return [p[0] + shift[0], p[1] + shift[1]];
}
let shownPads = null, lastHud = 0, lastDraft = 0, meShown = null, redShown = null;
function recordFrame(now, real) {
  if (rec.last) {
    recShown = freePosition(rec.last, rec.heading, rec.v, real);
    meCar.setLngLat(lngLat(recShown)).setRotation(free.heading).addTo(map); moveCamera(real);
  }
  if (now - lastHud > 250) {
    lastHud = now; showStatus(); measure();
    $('recTime').textContent = clock(rec.elapsed); $('recSpeed').textContent = Math.round(rec.v * 3.6); $('recDist').textContent = metres(rec.length);
  }
  if (now - lastDraft > 10000 && rec.rows.length > 1) { lastDraft = now; saveDraft(rec.rows); if (free.trail.length > 1) draw('route', { grid: free.trail }); }
}
function frame(now) {
  if (body.dataset.screen !== 'race') return;
  const real = Math.max(0, (now - lastFrame) / 1000); lastFrame = now;
  if (!race) { recordFrame(now, real); requestAnimationFrame(frame); return; }
  if (sim) {
    let dt = Math.min(real, 0.25) * rate;     // ao voltar de segundo plano a simulação não salta
    if (!race.paused) while (dt > 0 && race.state !== 'done') { const h = Math.min(dt, 0.2); sim.tick(h, f => race.onFix(f)); race.tick(h); dt -= h; }
  } else race.tick(real);
  if (race.state === 'done') { showResult(); return; }
  reroute();
  const loose = race.me.off || race.far;
  meShown = glide(loose ? freePosition(race.lastFix, race.me.heading, race.me.v, real) : race.me.p, loose, real);
  if (!loose) free.shown = free.heading = null;
  meCar.setLngLat(lngLat(meShown)).setRotation(turn('me', loose ? free.heading : race.me.heading, real));
  const redS = redAt(); redShown = race.waiting ? meShown : race.red.route.pos(redS);
  redCar.setLngLat(lngLat(redShown)).setRotation(turn('red', race.waiting ? turned.me : race.red.route.heading(redS), real));
  moveCamera(real); overlap();
  if (now - lastHud > 250) { lastHud = now; hud(); measure(); }
  requestAnimationFrame(frame);
}
function stopAll() {
  if (watchId != null) navigator.geolocation.clearWatch(watchId);
  $('bring').hidden = true; watchId = null; wake?.release().catch(() => {}); wake = null; shownStatus = ''; notice('');
}
function finish(arrived) {
  if (!race) { stopRecording(); return; }
  if (race.state === 'armed') { stopAll(); reset(); return; }
  race.finish(arrived || race.nearEnd);
}
function showResult() {
  stopAll(); const r = race.result, diff = Math.round(r.red) - Math.round(r.mine);
  $('verdict').textContent = !r.arrived ? 'Viagem terminada antes do destino' : Math.abs(diff) < 1 ? 'Empate!' : diff > 0 ? `Ganhaste por ${clock(diff)}` : `Ele ganhou por ${clock(-diff)}`;
  $('resMe').textContent = r.arrived ? clock(r.mine) : '–'; $('resRed').textContent = r.arrived ? clock(r.red) : '–';
  $('resNote').textContent = `${r.stops === 1 ? '1 paragem' : r.stops + ' paragens'}, ${metres(r.driven)}. ` + (r.penalty >= 1 ? `Tempo de viagem ${clock(r.raw)}, mais ${clock(r.penalty)} de penalização por excesso de velocidade.` : 'Sem penalizações por velocidade.');
  const full = race.ghost && rec && (r.arrived || race.driven >= race.me.route.length * 0.8);
  unsaved = full ? rec.result(r.arrived && !race.me.off && !race.detour ? { ghost, s: race.tailS ?? race.me.s } : null) : null;
  $('overwrite').hidden = !full; $('overwrite').disabled = false; if (full) $('overwrite').textContent = dir === 'go' ? `Gravar por cima de «${trip.name}»` : trip.back ? `Gravar por cima do regresso de «${trip.name}»` : `Guardar como regresso de «${trip.name}»`;
  body.dataset.screen = 'done';
}
function reset() {
  const back = body.dataset.mode === 'ghost' && trip;
  race = null; rec = null; sim = null; unsaved = null; redCar.remove(); meCar.remove(); draw('redRoute', null);
  if (back) { map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 }); openTrip(trip.id, dir); return; }
  showPlan();
}
function showPlan() {
  draw('route', route); if (to) destPin.setLngLat(lngLat(to)).addTo(map); else destPin.remove();
  body.dataset.screen = 'plan'; map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
  if (route) fit(route.grid, { top: 60, left: 40, right: 76, bottom: Math.min($('plan').offsetHeight + 40, innerHeight * 0.65) });
}
$('play').onclick = () => {
  if (here && dist(here, route.pos(0)) > 500) { notice('Estás longe da partida. Limpa a partida para usar a tua posição, ou simula.', 5000); return; }
  start('limits', false);
};
$('simulate').onclick = () => start('limits', true);
$('again').onclick = () => { const mode = body.dataset.mode; reset(); if (mode === 'limits' && !from) plan(); };

// ---- Viagens gravadas ----
const tripInfo = rows => { const g = new Ghost(rows); return { time: mins(g.duration), length: g.route.length }; };
const isGood = rows => { try { return rows.length > 2 && new Ghost(rows).route.length >= 200; } catch { return false; } };
// Os limites são um extra: sem internet a viagem fica guardada na mesma e tenta-se mais tarde.
// O regresso gravado, quando existe, fica em trip.back com os seus próprios limites.
async function addLimits(id, back) {
  const part = t => back ? t?.back : t, before = part(listTrips().find(t => t.id === id));
  if (!before || (before.limits && before.snap)) return;
  try {
    const road = await trackRoad(trackPoints(before.rows)), limits = road.limits.map(l => l && [l.limit, +l.known]);
    const snap = road.snap.map(p => p && p.map(x => Math.round(x * 1e6) / 1e6));
    const stored = listTrips().find(t => t.id === id), target = part(stored);
    if (!target || target.date !== before.date) return;
    target.limits = limits; target.snap = snap; saveTrip(stored);
    if (trip?.id === id && !race) { trip = stored; ghost = makeGhost(trip, dir); if (body.dataset.screen === 'trip') draw('route', ghost.route); }
  } catch (err) { console.warn('limites da viagem', err.message); }
}
const legalBack = t => t.legal?.date === t.date ? t.legal : null;
let backJob = null;
async function planBack(id) {
  const busy = on => { $('tripPlay').disabled = $('tripSim').disabled = on; };
  busy(true); $('tripHint').textContent = 'A calcular o regresso mais perto da viagem original…';
  if (backJob === id) return;
  backJob = id;
  let failed = false;
  try {
    const t = trip, { rows, limits } = await planReturn(makeGhost(t, 'back')), stored = listTrips().find(x => x.id === id);
    if (stored && stored.date === t.date && !stored.back) { stored.legal = { rows, limits, date: t.date }; saveTrip(stored); if (trip?.id === id) trip = stored; }
  } catch (err) { console.warn('regresso', err.message); failed = true; }
  backJob = null;
  if (trip?.id === id && dir === 'back' && body.dataset.screen === 'trip' && !race) setDir('back', failed);
}
function makeGhost(t, dir) {
  // Regresso: o que gravaste, senão um caminho legal calculado, senão (sem rede) a ida invertida.
  const own = dir === 'back' && (t.back || legalBack(t)), flip = dir === 'back' && !own, from = own || t;
  const { rows, limits } = snapTrack(from.rows, from.snap, from.limits?.map(l => l && { limit: l[0], known: !!l[1] }));
  return new Ghost(flip ? reverseRows(rows) : rows, flip ? limits.reverse() : limits);
}

function openTrips() {
  body.dataset.screen = 'trips'; const all = listTrips(); draw('route', null); destPin.remove(); notice('');
  $('noTrips').hidden = all.length > 0;
  $('tripList').replaceChildren(...all.map(t => {
    const li = document.createElement('li'), b = document.createElement('button'), small = document.createElement('small');
    small.textContent = `${mins(t.duration)}, ${metres(t.length)}, gravada a ${new Date(t.date).toLocaleDateString('pt-PT', { day: 'numeric', month: 'long' })}`;
    b.append(t.name, small); b.onclick = () => openTrip(t.id); li.append(b); return li;
  }));
}
let dir = 'go', dirSeq = 0;
function openTrip(id, wanted = null) {
  trip = listTrips().find(t => t.id === id); if (!trip) { openTrips(); return; }
  body.dataset.screen = 'trip'; $('tripDelete').textContent = 'Apagar'; $('tripName').value = trip.name;
  setDir(wanted || 'go'); addLimits(id, false); addLimits(id, true);
  if (wanted) return;
  // Se já estás no destino, propõe logo o regresso.
  const seq = dirSeq;
  locate().then(p => {
    if (seq !== dirSeq || body.dataset.screen !== 'trip') return;
    const { route } = ghost;
    if (dist(p, route.pos(route.length)) < 300 && dist(p, route.pos(0)) > 300) setDir('back');
  }, () => {});
}
function setDir(d, failed = false) {
  dir = d; dirSeq++; $('tripPlay').disabled = $('tripSim').disabled = false; ghost = makeGhost(trip, dir); const { route } = ghost;
  $('dirGo').setAttribute('aria-pressed', d === 'go'); $('dirBack').setAttribute('aria-pressed', d === 'back');
  $('tripTime').textContent = mins(ghost.duration); $('tripInfo').textContent = metres(route.length);
  $('tripHint').textContent = d === 'go' ? 'Partem os dois quando arrancares. Ele repete esta viagem tal como foi gravada.'
    : trip.back ? 'Começa no ponto de chegada. Ele repete o último regresso que gravaste.'
    : legalBack(trip) ? 'Começa no ponto de chegada. Ele volta pelo caminho permitido mais perto da viagem original, ao mesmo ritmo.'
    : 'Sem rede para calcular o regresso: ele faz a viagem gravada ao contrário, mesmo em sentidos proibidos.';
  if (d === 'back' && !trip.back && !legalBack(trip) && !failed) planBack(trip.id);
  saveMap(route.grid); draw('route', route); destPin.setLngLat(lngLat(route.pos(route.length))).addTo(map);
  fit(route.grid, { top: 60, left: 40, right: 76, bottom: Math.min($('trip').offsetHeight + 40, innerHeight * 0.65) });
}
function stopRecording() {
  const rows = rec.result(); stopAll(); rec = null; meCar.remove(); map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
  if (!isGood(rows)) { clearDraft(); body.dataset.screen = 'plan'; showPlan(); notice('Viagem demasiado curta para guardar', 5000); return; }
  askName(rows);
}
function askName(rows) {
  unsaved = rows; saveDraft(rows); const i = tripInfo(rows), points = trackPoints(rows);
  $('saveTime').textContent = i.time; $('saveInfo').textContent = metres(i.length); $('saveName').value = ''; $('saveNo').textContent = 'Deitar fora';
  body.dataset.screen = 'save'; draw('route', { grid: points });
  fit(points, { top: 60, left: 40, right: 76, bottom: Math.min($('save').offsetHeight + 40, innerHeight * 0.65) });
}
function store(rows, name, id) {
  const g = new Ghost(rows), t = { id, name, date: Date.now(), duration: g.duration, length: g.route.length, rows };
  const old = listTrips().find(x => x.id === id); if (old?.back) t.back = old.back;
  if (!saveTrip(t)) return null;
  addLimits(id, false); return t;
}
// Um regresso nunca substitui a ida: fica guardado ao lado dela.
function storeBack(rows, id) {
  const t = listTrips().find(x => x.id === id); if (!t) return null;
  t.back = { rows, date: Date.now() }; if (!saveTrip(t)) return null;
  addLimits(id, true); return t;
}
// Um segundo toque confirma o que não se pode desfazer.
function confirmTap(b, label, action) {
  if (b.dataset.armed) { delete b.dataset.armed; action(); return; }
  b.dataset.armed = 1; b.textContent = 'Confirmar'; setTimeout(() => { delete b.dataset.armed; b.textContent = label; }, 4000);
}
$('record').onclick = () => start('rec', false);
$('openTrips').onclick = openTrips;
document.querySelectorAll('[data-go]').forEach(b => b.onclick = () => { if (b.dataset.go === 'trips') openTrips(); else { body.dataset.screen = 'plan'; showPlan(); } });
$('dirGo').onclick = () => setDir('go');
$('dirBack').onclick = () => setDir('back');
$('tripPlay').onclick = () => start('ghost', false);
$('tripSim').onclick = () => start('ghost', true);
$('tripName').onchange = () => {
  const name = $('tripName').value.trim(); if (!name) { $('tripName').value = trip.name; return; }
  const stored = listTrips().find(t => t.id === trip.id); stored.name = trip.name = name; saveTrip(stored);
};
for (const id of ['tripName', 'saveName']) $(id).onkeydown = e => { if (e.key === 'Enter') e.target.blur(); };
$('tripDelete').onclick = () => confirmTap($('tripDelete'), 'Apagar', () => { deleteTrip(trip.id); trip = null; openTrips(); });
$('saveOk').onclick = () => {
  const name = $('saveName').value.trim() || `Viagem de ${new Date().toLocaleDateString('pt-PT', { day: 'numeric', month: 'long' })}`;
  const t = store(unsaved, name, String(Date.now()));
  if (!t) { notice('Não há espaço para guardar. Apaga uma viagem antiga.', 6000); return; }
  clearDraft(); unsaved = null; openTrip(t.id);
};
$('saveNo').onclick = () => confirmTap($('saveNo'), 'Deitar fora', () => { clearDraft(); unsaved = null; body.dataset.screen = 'plan'; showPlan(); });
$('overwrite').onclick = () => {
  const t = isGood(unsaved) && (dir === 'back' ? storeBack(unsaved, trip.id) : store(unsaved, trip.name, trip.id));
  $('overwrite').disabled = !!t; $('overwrite').textContent = t ? 'Viagem gravada' : 'Não consegui gravar. Tentar de novo';
};
const draft = readDraft();
if (draft && isGood(draft)) { askName(draft); notice('Tinhas uma gravação por guardar', 5000); } else clearDraft();
$('simRate').onclick = () => { rate = { 1: 5, 5: 20, 20: 1 }[rate]; $('simRate').textContent = rate + '×'; };
$('simStop').onclick = () => { sim.manualStop = !sim.manualStop; $('simStop').textContent = sim.manualStop ? 'Arrancar' : 'Simular paragem'; };
$('pause').onclick = () => { race.setPaused(!race.paused); $('pause').textContent = race.paused ? 'Continuar' : 'Pausa'; };
// O primeiro toque pede confirmação, a vermelho; ao fim de 4 segundos volta ao normal.
function armEnd(on) {
  clearTimeout(endArmed); endArmed = on ? setTimeout(armEnd, 4000, false) : 0;
  $('end').textContent = on ? 'Confirmar' : 'Terminar'; $('end').classList.toggle('confirm', on);
}
$('end').onclick = () => {
  if (!endArmed) { armEnd(true); return; }
  armEnd(false); finish(false);
};


// ---- Atualização automática: ao abrir ou voltar à app, nunca a meio de uma viagem ----
const VERSION = document.querySelector('meta[name=version]').content;
$('version').textContent = `Versão ${VERSION}`;
async function checkUpdate() {
  if (document.hidden || to || !['plan', 'trips', 'trip'].includes(body.dataset.screen)) return;
  try {
    const { version } = await (await fetch('version.json', { cache: 'no-store' })).json(), v = String(version);
    if (v === VERSION || sessionStorage.getItem('outrun.tried') === v) return;   // só tenta uma vez por versão
    if (to || !['plan', 'trips', 'trip'].includes(body.dataset.screen)) return;
    sessionStorage.setItem('outrun.tried', v); location.reload();
  } catch { /* sem rede: fica para a próxima */ }
}
document.addEventListener('visibilitychange', checkUpdate);
if ('serviceWorker' in navigator) {
  const first = !navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(checkUpdate, checkUpdate);
  // Na primeira visita guarda o que já foi carregado, para a app abrir sem rede.
  if (first) navigator.serviceWorker.addEventListener('controllerchange', () => {
    const own = performance.getEntriesByType('resource').map(r => r.name).filter(u => u.startsWith(location.origin) && !u.includes('version.json'));
    [...new Set(own)].forEach(u => fetch(u).catch(() => {}));
  }, { once: true });
} else checkUpdate();
