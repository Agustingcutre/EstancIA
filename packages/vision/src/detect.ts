/** Un animal visto en un cuadro. Centro, ancho y alto, en píxeles del cuadro entero. */
export interface Detection {
  x: number;
  y: number;
  w: number;
  h: number;
  score: number;
}
export type Box = Omit<Detection, 'score'>;
export interface Tile {
  x: number;
  y: number;
  size: number;
}
/** Un animal cortado por el borde de un recorte tiene que entrar entero en el de al lado. */
const OVERLAP = 0.2;

/** Recortes cuadrados que cubren el cuadro, con `rows` en el lado corto. */
export function tiles(width: number, height: number, rows: number): Tile[] {
  const size = Math.ceil(Math.min(width, height) / (rows - (rows - 1) * OVERLAP));
  const along = (length: number) => {
    const n = length <= size ? 1 : Math.ceil((length - size) / (size * (1 - OVERLAP))) + 1;
    return Array.from({ length: n }, (_, i) =>
      n === 1 ? (length - size) / 2 : (i * (length - size)) / (n - 1),
    );
  };
  return along(height).flatMap((y) =>
    along(width).map((x) => ({ x: Math.round(x), y: Math.round(y), size })),
  );
}

const MEAN = [0.485, 0.456, 0.406];
const DEVIATION = [0.229, 0.224, 0.225];
/** De píxeles RGBA a lo que espera el modelo: tres planos, normalizados. */
export function toInput(rgba: Uint8ClampedArray, size: number): Float32Array {
  const n = size * size;
  const out = new Float32Array(n * 3);
  for (let c = 0; c < 3; c++)
    for (let i = 0; i < n; i++)
      out[c * n + i] = (rgba[i * 4 + c]! / 255 - MEAN[c]!) / DEVIATION[c]!;
  return out;
}

/** Qué tan pegada al borde del recorte tiene que estar una caja para tomarla por cortada. */
const EDGE = 0.01;
/**
 * Lee la salida de RF-DETR: cajas de 0 a 1 dentro del recorte, y un puntaje por clase. Lo que
 * corta el borde de un recorte se descarta: entra entero en el vecino. Si es más grande que el
 * margen entre vecinos, no aparece, y `bestRows` elige recortes más grandes.
 */
export function decode(
  boxes: Float32Array,
  logits: Float32Array,
  tile: Tile,
  { index, threshold }: { index: number; threshold: number },
  frame: { width: number; height: number },
): Detection[] {
  const count = boxes.length / 4;
  const classes = logits.length / count;
  const out: Detection[] = [];
  for (let i = 0; i < count; i++) {
    const score = 1 / (1 + Math.exp(-logits[i * classes + index]!));
    if (score < threshold) continue;
    const at = (k: number) => boxes[i * 4 + k]! * tile.size;
    const cut = (start: number, middle: number, side: number, length: number) =>
      (start > 0 && middle - side / 2 < tile.size * EDGE) ||
      (start + tile.size < length && middle + side / 2 > tile.size * (1 - EDGE));
    if (cut(tile.x, at(0), at(2), frame.width) || cut(tile.y, at(1), at(3), frame.height)) continue;
    out.push({ x: tile.x + at(0), y: tile.y + at(1), w: at(2), h: at(3), score });
  }
  return out;
}

/** Cuánto se pisan dos cajas, respecto de la más chica: junta también un animal con su mitad. */
export function covered(a: Box, b: Box) {
  const side = (p: number, s: number, q: number, t: number) =>
    Math.max(0, Math.min(p + s / 2, q + t / 2) - Math.max(p - s / 2, q - t / 2));
  const shared = side(a.x, a.w, b.x, b.w) * side(a.y, a.h, b.y, b.h);
  return shared / Math.min(a.w * a.h, b.w * b.h);
}
/** Deja una sola caja por animal cuando lo vieron dos recortes. */
export function merge(list: readonly Detection[], limit = 0.6): Detection[] {
  const kept: Detection[] = [];
  for (const d of [...list].sort((a, b) => b.score - a.score))
    if (kept.every((k) => covered(k, d) < limit)) kept.push(d);
  return kept;
}

/**
 * Con cuántas filas de recortes conviene mirar: la que encuentra más, con seguridad. Pesa el
 * puntaje para no premiar un recorte tan chico que inventa animales en una mata de pasto.
 */
export function bestRows(tried: readonly { rows: number; found: readonly Detection[] }[]) {
  const worth = (f: readonly Detection[]) => f.reduce((n, d) => n + d.score ** 2, 0);
  return tried.reduce((a, b) => (worth(b.found) > worth(a.found) * 1.1 ? b : a)).rows;
}
