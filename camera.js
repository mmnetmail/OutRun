// Enquadramento: que zoom e centro mostram os dois carros dentro da área livre do ecrã.
const EARTH = 40075016.686, M = 111320;
// Zoom em que os carros têm o tamanho normal, e o mais perto que o mapa chega (carros 4x maiores).
export const NORMAL = 17.4, CLOSE = NORMAL + 2;
// Os carros crescem com o mapa, entre 1x e 4x: nunca ficam mais pequenos do que o normal.
export const carSize = zoom => Math.min(4, Math.max(1, 2 ** (zoom - NORMAL)));
// Zoom desejado para a velocidade v (m/s). Com dois carros é a distância entre eles que o reduz (frameBoth);
// a gravar, só com um, é a velocidade.
export const nearZoom = (v, alone) => alone
  ? CLOSE - 2 * Math.min(1, v * 3.6 / 50) - Math.min(2, v * 3.6 / 60)
  : CLOSE - Math.max(0, v * 3.6 - 50) / 40;
// me/red: [lat, lon]; bearing: graus para cima; area: {width, height} em píxeis; max: zoom quando estão perto
export function frameBoth(me, red, bearing, area, max) {
  const cos = Math.cos(me[0] * Math.PI / 180), a = bearing * Math.PI / 180;
  const e = (red[1] - me[1]) * M * cos, n = (red[0] - me[0]) * M;
  const across = Math.abs(e * Math.cos(a) - n * Math.sin(a)), along = Math.abs(e * Math.sin(a) + n * Math.cos(a));
  const metresPerPixel = Math.max(across / Math.max(40, area.width), along / Math.max(40, area.height), 1e-6);
  return {
    zoom: Math.min(max, Math.log2(EARTH * cos / (512 * metresPerPixel))),
    center: [(me[0] + red[0]) / 2, (me[1] + red[1]) / 2],
  };
}
// ---- Vista do trajeto inteiro ----
const mercY = lat => 0.5 - Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) / (2 * Math.PI), latOf = y => Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) * 360 / Math.PI - 90;
export function boundsOf(points, b = [90, 180, -90, -180]) {
  b = [...b]; for (const [lat, lon] of points) { b[0] = Math.min(b[0], lat); b[1] = Math.min(b[1], lon); b[2] = Math.max(b[2], lat); b[3] = Math.max(b[3], lon); }
  return b;
}
// Norte para cima; o zoom e o centro que mostram o retângulo todo na área livre.
export function frameAll([south, west, north, east], area, max) {
  const top = mercY(north), low = mercY(south), wide = Math.max((east - west) / 360, 1e-9), tall = Math.max(low - top, 1e-9);
  return { zoom: Math.min(max, Math.log2(Math.max(40, area.width) / (512 * wide)), Math.log2(Math.max(40, area.height) / (512 * tall))), center: [latOf((top + low) / 2), (west + east) / 2] };
}
// Passagem suave entre duas vistas {zoom, center, h}; w vai de 0 (a) a 1 (b). O centro acompanha a escala, para o mapa não dar um salto lateral.
export function between(a, b, w) {
  if (w <= 0) return a; if (w >= 1) return b;
  const zoom = a.zoom + (b.zoom - a.zoom) * w, from = 2 ** -a.zoom, to = 2 ** -b.zoom, f = Math.abs(a.zoom - b.zoom) < 0.01 ? w : (2 ** -zoom - from) / (to - from), ya = mercY(a.center[0]), yb = mercY(b.center[0]);
  return { zoom, center: [latOf(ya + (yb - ya) * f), a.center[1] + (b.center[1] - a.center[1]) * f], h: a.h + (((b.h - a.h + 540) % 360 + 360) % 360 - 180) * w };
}
