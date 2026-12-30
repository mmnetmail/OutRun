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
