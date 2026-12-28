import { Race, SimDriver, Recorder, Ghost, trackPoints, reverseRows, dist } from './engine.js?v=6';
import { search, planRoute, trackLimits } from './routing.js?v=6';
import { listTrips, saveTrip, deleteTrip, saveDraft, readDraft, clearDraft, readSettings, saveSettings } from './trips.js?v=6';

const $ = id => document.getElementById(id), body = document.body;
const dark = matchMedia('(prefers-color-scheme: dark)').matches;
const map = new maplibregl.Map({
  container: 'map', style: `https://tiles.openfreemap.org/styles/${dark ? 'fiord' : 'liberty'}`,
  center: [-8.1, 40.3], zoom: 6.3, attributionControl: { compact: true }, pitchWithRotate: false,
});
const lngLat = p => [p[1], p[0]];
const settings = readSettings();
let here = null, from = null, to = null, route = null, planId = 0;
let race = null, rec = null, trip = null, ghost = null, unsaved = null, recShown = null, sim = null, rate = 1, view = 'me', watchId = null, wake = null, rerouting = 0, lastFrame = 0, endArmed = 0, camera = null;

const car = (cls, color, glass) => {
  const el = document.createElement('div'); el.className = 'car ' + cls;
  el.innerHTML = `<svg viewBox="0 0 24 44" aria-hidden="true"><g fill="#111"><rect x="0" y="7" width="4" height="9" rx="1.5"/><rect x="20" y="7" width="4" height="9" rx="1.5"/><rect x="0" y="29" width="4" height="9" rx="1.5"/><rect x="20" y="29" width="4" height="9" rx="1.5"/></g>
  <path d="M6 1h12q4 1 4 7v29q0 6-4 6H6q-4 0-4-6V8q0-6 4-7z" fill="${color}" stroke="#fff" stroke-width="1"/><path d="M5 15q7-4 14 0l-1.500 5h-11zM6.500 34h11l1.500 4H5z" fill="${glass}"/><path d="M4 3h4v2H4zM16 3h4v2h-4z" fill="#fff3b0"/></svg>`;
  return new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'map' });
};
const redCar = car('red', '#d8231f', '#3a1412'), meCar = car('me', '#8d979f', '#22282d');
const destPin = new maplibregl.Marker({ color: '#15191d' });

function notice(text, ms = 0) {
  clearTimeout(notice.timer); $('notice').textContent = text || ''; $('notice').hidden = !text;
  if (text && ms) notice.timer = setTimeout(() => notice(''), ms);
}
const mins = s => { const m = Math.max(1, Math.round(s / 60)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
const clock = s => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
const metres = m => m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`;

// ---- Mapa ----
const styleReady = new Promise(ok => map.once('load', ok));
styleReady.then(() => {
  document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
  const line = (id, color, width, opacity = 1) => {
    map.addSource(id, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({ id, type: 'line', source: id, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': color, 'line-width': width, 'line-opacity': opacity } });
  };
  line('redRoute', '#d8231f', 6, 0.5); line('route', '#2f7de1', 7, 0.75);
});
async function draw(id, r) {
  await styleReady;
  map.getSource(id).setData(r ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: r.grid.map(lngLat) } } : { type: 'FeatureCollection', features: [] });
}
function fit(points, padding, duration = 600) {
  const b = new maplibregl.LngLatBounds(); points.forEach(p => b.extend(lngLat(p)));
  map.fitBounds(b, { padding, duration, maxZoom: 17, bearing: 0 });
}
map.on('click', e => { if (body.dataset.screen === 'plan') { $('results').hidden = true; setPlace('to', { name: 'Ponto no mapa', p: [e.lngLat.lat, e.lngLat.lng] }); } });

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
  const b = $('whereAmI'), planning = () => ['plan', 'trips', 'trip', 'settings'].includes(body.dataset.screen);
  if (b.classList.contains('busy')) return;
  b.classList.add('busy');
  try {
    const p = await locate(); if (!planning()) return;
    hereDot.setLngLat(lngLat(p)).addTo(map); b.classList.add('on');
    // A folha tapa a parte de baixo: a posição fica no meio do mapa que se vê.
    const top = document.querySelector(`#${body.dataset.screen}`).getBoundingClientRect().top;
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
function planTimes() {
  $('eta').textContent = mins(route.base.duration);
  $('redPlan').textContent = `O vermelho demora ${mins(route.duration)}, ${settings.below ? `${settings.below} km/h abaixo do limite` : 'sempre no limite'}, e ${settings.mirrorStops ? 'para quando paras' : 'nunca para'}.`;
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
    draw('route', r); fit(r.grid, { top: 60, left: 40, right: 40, bottom: Math.min($('plan').offsetHeight + 40, innerHeight * 0.65) });
  } catch (err) { console.error(err); if (id === planId) $('hint').textContent = 'Não consegui calcular o trajeto. Verifica a internet ou escolhe outro ponto.'; }
}
for (const which of ['from', 'to']) {
  let timer, seq = 0;
  const run = async () => {
    const q = $(which).value.trim(), n = ++seq;
    if (q.length < 3) { $('results').hidden = true; return; }
    try {
      const found = await search(q, from || here);
      if (n !== seq) return;
      $('results').replaceChildren(...found.map(f => {
        const li = document.createElement('li'), b = document.createElement('button'), small = document.createElement('small');
        b.append(f.name, small); small.textContent = f.detail; li.append(b);
        b.onclick = () => { seq++; $('results').hidden = true; setPlace(which, f); };
        return li;
      }));
      $('results').hidden = !found.length; $('hint').hidden = found.length > 0;
      if (!found.length) $('hint').textContent = 'Não encontrei esse sítio. Tenta outro nome ou toca no mapa.';
    } catch { if (n === seq) { $('hint').hidden = false; $('hint').textContent = 'A pesquisa falhou. Verifica a internet.'; } }
  };
  $(which).addEventListener('input', () => {
    clearTimeout(timer); seq++;
    if (which === 'from') from = null; else to = null;
    planId++; route = null; $('summary').hidden = true; draw('route', null);
    if (which === 'from' && !$(which).value.trim()) { $('results').hidden = true; plan(); return; }
    timer = setTimeout(run, 350);
  });
  $(which).addEventListener('keydown', e => { if (e.key === 'Enter') { clearTimeout(timer); run(); $(which).blur(); } });
}

// ---- Opções ----
function showSettings() {
  const { below, mirrorStops } = settings;
  $('below').textContent = `${below} km/h`; $('belowLess').disabled = below <= 0; $('belowMore').disabled = below >= 40;
  $('belowExample').textContent = below ? `Numa estrada de 50 anda a ${Math.max(10, 50 - below)}; numa de 90, a ${90 - below}.` : 'Anda sempre ao limite da estrada.';
  $('mirror').checked = mirrorStops;
  $('mirrorExample').textContent = mirrorStops ? 'O vermelho só para quando tu paras, e volta a andar contigo.' : 'O vermelho nunca para até ao destino, mesmo que tu pares.';
}
function changeSettings(change) { Object.assign(settings, change); saveSettings(settings); showSettings(); }
$('openSettings').onclick = () => { showSettings(); $('results').hidden = true; body.dataset.screen = 'settings'; };
$('belowLess').onclick = () => changeSettings({ below: Math.max(0, settings.below - 5) });
$('belowMore').onclick = () => changeSettings({ below: Math.min(40, settings.below + 5) });
$('mirror').onchange = e => changeSettings({ mirrorStops: e.target.checked });
$('settingsOk').onclick = () => { if (route) { route = route.withBelow(settings.below); planTimes(); } body.dataset.screen = 'plan'; };

// ---- Corrida ----
async function keepAwake() {
  try { wake = await navigator.wakeLock.request('screen'); } catch { wake = null; }
}
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (rec && !race) saveDraft(rec.rows); } else if (body.dataset.screen === 'race') keepAwake(); });

// mode: 'limits' (respeita os limites), 'ghost' (repete uma viagem gravada) ou 'rec' (só grava)
function start(mode, simulated) {
  if (mode === 'limits' && !route) return;
  hideHere();
  race = mode === 'rec' ? null : mode === 'ghost' ? new Race(ghost.route, ghost) : new Race(route, null, settings.mirrorStops);
  rec = simulated || mode === 'limits' ? null : new Recorder(); recShown = null; lastDraft = 0;
  sim = simulated ? new SimDriver(race.me.route) : null; body.dataset.mode = mode;
  rate = 1; $('simRate').textContent = '1×'; $('simStop').textContent = 'Parar o cinzento'; $('pause').textContent = 'Pausa';
  body.classList.toggle('simulated', simulated); body.dataset.screen = 'race';
  view = 'me'; $('view').textContent = 'Ver os dois'; camera = null; endArmed = 0; rerouting = 0;
  if (race) { redCar.setLngLat(lngLat(race.red.route.pos(0))).addTo(map); meCar.setLngLat(lngLat(race.me.p)).addTo(map); }
  else { draw('route', null); destPin.remove(); }
  keepAwake(); lastFrame = performance.now(); requestAnimationFrame(frame);
  if (!simulated) watchId = navigator.geolocation.watchPosition(
    g => { here = [g.coords.latitude, g.coords.longitude]; const f = { t: g.timestamp / 1000, p: here, speed: g.coords.speed, accuracy: g.coords.accuracy }; rec?.add(f); race?.onFix(f); },
    e => { if (e.code === 1) { finish(false); notice('Sem autorização para usar a localização', 6000); } },
    { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
}
function status() {
  if (!race) return rec.state === 'recording' ? '' : rec.last ? 'Pronto. A gravação começa quando arrancares.' : 'À procura do GPS…';
  if (race.far) return dir === 'back' ? 'Vai até ao ponto de chegada para começar o regresso' : 'Vai até ao início da viagem gravada para começar';
  if (race.ghost && race.me.off) return 'Fora do trajeto gravado. O vermelho continua.';
  if (race.paused) return 'Em pausa';
  if (race.state === 'armed') return sim ? 'A arrancar…' : race.lastFix ? 'Pronto. A corrida começa quando arrancares.' : 'À procura do GPS…';
  if (race.me.off) return 'Saíste do trajeto. A calcular outro caminho…';
  if (race.fixAge > 6 && !sim) return 'Sem sinal de GPS';
  if (race.held && !race.ghost && race.mirrorStops) return 'Parados';
  if (race.red.finishedAt != null) return 'O vermelho já chegou';
  return '';
}
let shownStatus = '';
function hud() {
  const g = race.gap(), { me, red } = race, even = Math.abs(g.seconds) < 1;
  $('hud').className = 'panel ' + (even ? '' : g.seconds > 0 ? 'ahead' : 'behind');
  const s = Math.abs(g.seconds); $('gapTime').textContent = s < 60 ? `${Math.round(s)} s` : `${clock(s)} min`;
  $('gapText').textContent = even ? 'Lado a lado' : `${g.seconds > 0 ? 'Vais à frente' : 'Vermelho à frente'}`;
  const d = Math.abs(g.metres);
  if (!even && d >= 10) $('gapText').textContent += Math.sign(g.metres) === Math.sign(g.seconds) ? `, ${metres(d)}` : '';
  const l = me.route.limitAt(me.s); $('limit').textContent = l.limit ?? ''; $('limit').className = l.limit == null ? 'none' : l.known ? '' : 'guess';
  if (race.ghost && me.off) { $('hud').className = 'panel'; $('gapTime').textContent = '–'; $('gapText').textContent = 'Diferença em espera'; }
  $('mySpeed').textContent = Math.round(me.v * 3.6); $('redSpeed').textContent = Math.round(red.finishedAt == null ? red.v * 3.6 : 0); $('myEta').textContent = mins(race.timeLeft()); $('penalty').textContent = race.penalty < 60 ? `${Math.round(race.penalty)} s` : clock(race.penalty);
  const total = red.route.length, pct = left => `${Math.min(100, Math.max(0, 100 * (1 - left / total)))}%`;
  $('dotRed').style.left = pct(total - red.s); $('dotMe').style.left = pct(me.route.length - me.s);
  showStatus();
}
function showStatus() { const st = status(); if (st !== shownStatus) { shownStatus = st; notice(st); } }
function moveCamera(dt) {
  if (view === 'both') {
    if (performance.now() - (moveCamera.last || 0) > 1500) {
      moveCamera.last = performance.now();
      fit([race.me.p, race.red.route.pos(race.red.s)], { top: 230, bottom: 160, left: 60, right: 60 }, 1200);
    }
    return;
  }
  const onRed = view === 'red', p = onRed ? race.red.route.pos(race.red.s) : race ? race.me.p : recShown;
  const h = onRed ? race.red.route.heading(race.red.s) : race ? race.me.heading : rec.heading, v = onRed ? race.red.v : race ? race.me.v : rec.v;
  const zoom = 17.4 - Math.min(2, v * 3.6 / 60);
  if (!camera) camera = { h, zoom };
  const k = 1 - Math.exp(-dt * 3);
  camera.h += (((h - camera.h + 540) % 360) - 180) * k; camera.zoom += (zoom - camera.zoom) * k * 0.4;
  map.jumpTo({ center: lngLat(p), bearing: camera.h, zoom: camera.zoom, padding: { top: innerHeight * 0.3, bottom: 0, left: 0, right: 0 } });
}
async function reroute() {
  if (race.ghost || rerouting || !race.me.off || Date.now() < (reroute.next || 0)) return;
  rerouting = 1; reroute.next = Date.now() + 15000; const current = race;
  try {
    const r = await planRoute(race.lastFix.p, to, settings.below);
    if (race === current && race.state === 'racing') { draw('redRoute', race.red.route); race.reroute(r); draw('route', r); }
  } catch (err) { console.warn('desvio', err.message); }
  rerouting = 0;
}
let lastHud = 0, lastDraft = 0;
function recordFrame(now, real) {
  if (rec.last) {
    const p = rec.last.p, k = recShown ? 1 - Math.exp(-real * 2.5) : 1;
    recShown ??= p; recShown = [recShown[0] + (p[0] - recShown[0]) * k, recShown[1] + (p[1] - recShown[1]) * k];
    meCar.setLngLat(lngLat(recShown)).setRotation(rec.heading).addTo(map); moveCamera(real);
  }
  if (now - lastHud > 250) {
    lastHud = now; showStatus();
    $('recTime').textContent = clock(rec.elapsed); $('recSpeed').textContent = Math.round(rec.v * 3.6); $('recDist').textContent = metres(rec.length);
  }
  if (now - lastDraft > 10000 && rec.rows.length > 1) { lastDraft = now; saveDraft(rec.rows); draw('route', { grid: trackPoints(rec.rows) }); }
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
  redCar.setLngLat(lngLat(race.red.route.pos(race.red.s))).setRotation(race.red.route.heading(race.red.s));
  meCar.setLngLat(lngLat(race.me.p)).setRotation(race.me.heading);
  moveCamera(real);
  if (now - lastHud > 250) { lastHud = now; hud(); }
  requestAnimationFrame(frame);
}
function stopAll() {
  if (watchId != null) navigator.geolocation.clearWatch(watchId);
  watchId = null; wake?.release().catch(() => {}); wake = null; shownStatus = ''; notice('');
}
function finish(arrived) {
  if (!race) { stopRecording(); return; }
  if (race.state === 'armed') { stopAll(); reset(); return; }
  race.finish(arrived);
}
function showResult() {
  stopAll(); const r = race.result, diff = Math.round(r.red) - Math.round(r.mine);
  $('verdict').textContent = !r.arrived ? 'Viagem terminada antes do destino' : Math.abs(diff) < 1 ? 'Empate!' : diff > 0 ? `Ganhaste por ${clock(diff)}` : `O vermelho ganhou por ${clock(-diff)}`;
  $('resMe').textContent = r.arrived ? clock(r.mine) : '–'; $('resRed').textContent = r.arrived ? clock(r.red) : '–';
  $('resNote').textContent = `${r.stops === 1 ? '1 paragem' : r.stops + ' paragens'}, ${metres(r.driven)}. ` + (r.penalty >= 1 ? `Tempo de viagem ${clock(r.raw)}, mais ${clock(r.penalty)} de penalização por excesso de velocidade.` : 'Sem penalizações por velocidade.');
  const full = race.ghost && rec && (r.arrived || race.driven >= race.me.route.length * 0.8);
  unsaved = full ? rec.result(r.arrived && !race.me.off ? { ghost, s: race.me.s } : null) : null;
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
  if (route) fit(route.grid, { top: 60, left: 40, right: 40, bottom: Math.min($('plan').offsetHeight + 40, innerHeight * 0.65) });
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
  if (!before || before.limits) return;
  try {
    const limits = (await trackLimits(trackPoints(before.rows))).map(l => l && [l.limit, +l.known]);
    const stored = listTrips().find(t => t.id === id), target = part(stored);
    if (!target || target.date !== before.date) return;
    target.limits = limits; saveTrip(stored);
    if (trip?.id === id && !race) { trip = stored; ghost = makeGhost(trip, dir); }
  } catch (err) { console.warn('limites da viagem', err.message); }
}
function makeGhost(t, dir) {
  const own = dir === 'back' && t.back, flip = dir === 'back' && !own, from = own || t;
  const limits = from.limits?.map(l => l && { limit: l[0], known: !!l[1] });
  return new Ghost(flip ? reverseRows(from.rows) : from.rows, flip ? limits?.reverse() : limits);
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
function setDir(d) {
  dir = d; dirSeq++; ghost = makeGhost(trip, dir); const { route } = ghost;
  $('dirGo').setAttribute('aria-pressed', d === 'go'); $('dirBack').setAttribute('aria-pressed', d === 'back');
  $('tripTime').textContent = mins(ghost.duration); $('tripInfo').textContent = metres(route.length);
  $('tripHint').textContent = d === 'go' ? 'Os carros partem quando arrancares. O vermelho repete esta viagem tal como foi gravada.'
    : trip.back ? 'Começa no ponto de chegada. O vermelho repete o último regresso que gravaste.'
    : 'Começa no ponto de chegada. O vermelho faz a viagem gravada ao contrário.';
  draw('route', route); destPin.setLngLat(lngLat(route.pos(route.length))).addTo(map);
  fit(route.grid, { top: 60, left: 40, right: 40, bottom: Math.min($('trip').offsetHeight + 40, innerHeight * 0.65) });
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
  fit(points, { top: 60, left: 40, right: 40, bottom: Math.min($('save').offsetHeight + 40, innerHeight * 0.65) });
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
$('view').onclick = () => {
  view = { me: 'both', both: 'red', red: 'me' }[view]; camera = null; moveCamera.last = 0; map.stop();
  map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
  $('view').textContent = { me: 'Ver os dois', both: 'Ver o vermelho', red: 'Ver o meu' }[view];
};
$('simRate').onclick = () => { rate = { 1: 5, 5: 20, 20: 1 }[rate]; $('simRate').textContent = rate + '×'; };
$('simStop').onclick = () => { sim.manualStop = !sim.manualStop; $('simStop').textContent = sim.manualStop ? 'Arrancar' : 'Parar o cinzento'; };
$('pause').onclick = () => { race.setPaused(!race.paused); $('pause').textContent = race.paused ? 'Continuar' : 'Pausa'; };
$('end').onclick = () => {
  if (Date.now() - endArmed > 4000) { endArmed = Date.now(); $('end').textContent = 'Confirmar'; setTimeout(() => $('end').textContent = 'Terminar', 4000); return; }
  endArmed = 0; $('end').textContent = 'Terminar'; finish(false);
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
