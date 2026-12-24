/** Una copia chica y en gris del cuadro, para comparar uno con el siguiente. */
export interface Thumb {
  width: number;
  height: number;
  data: Float32Array;
}
export function toThumb(rgba: Uint8ClampedArray, width: number, height: number): Thumb {
  const data = new Float32Array(width * height);
  for (let i = 0; i < data.length; i++)
    data[i] = 0.299 * rgba[i * 4]! + 0.587 * rgba[i * 4 + 1]! + 0.114 * rgba[i * 4 + 2]!;
  return { width, height, data };
}

/** Parecido de dos cuadros con uno corrido (dx, dy), de -1 a 1. Saltea píxeles según `step`. */
function likeness(a: Thumb, b: Thumb, dx: number, dy: number, step: number) {
  const [x0, x1] = [Math.max(0, -dx), Math.min(a.width, a.width - dx)];
  const [y0, y1] = [Math.max(0, -dy), Math.min(a.height, a.height - dy)];
  let [n, sa, sb, aa, bb, ab] = [0, 0, 0, 0, 0, 0];
  for (let y = y0; y < y1; y += step)
    for (let x = x0; x < x1; x += step) {
      const p = a.data[y * a.width + x]!;
      const q = b.data[(y + dy) * b.width + x + dx]!;
      n++;
      sa += p;
      sb += q;
      aa += p * p;
      bb += q * q;
      ab += p * q;
    }
  const spread = (aa - (sa * sa) / n) * (bb - (sb * sb) / n);
  return spread <= n ? 0 : (ab - (sa * sb) / n) / Math.sqrt(spread);
}

export interface Shift {
  /** Cuánto se corrió la imagen, en partes del ancho y del alto. */
  dx: number;
  dy: number;
  /** Qué tan parecidos quedan los cuadros alineados, de 0 a 1. */
  trust: number;
}
/** Hasta dónde se busca: más de un tercio del cuadro entre dos muestras ya no se puede seguir. */
const REACH = 0.34;
/**
 * Cuánto se corrió la imagen entre dos cuadros. Busca grueso y después fino. Solo mide
 * desplazamiento: un giro o un cambio de altura baja `trust`, y quien lo usa avisa.
 */
export function shiftBetween(a: Thumb, b: Thumb): Shift {
  let best = { dx: 0, dy: 0, trust: likeness(a, b, 0, 0, 2) };
  const look = (cx: number, cy: number, rx: number, ry: number, jump: number, step: number) => {
    for (let dy = cy - ry; dy <= cy + ry; dy += jump)
      for (let dx = cx - rx; dx <= cx + rx; dx += jump) {
        const trust = likeness(a, b, dx, dy, step);
        if (trust > best.trust) best = { dx, dy, trust };
      }
  };
  const jump = 3;
  const reach = (n: number) => Math.floor((n * REACH) / jump) * jump;
  look(0, 0, reach(a.width), reach(a.height), jump, 3);
  best.trust = likeness(a, b, best.dx, best.dy, 1);
  look(best.dx, best.dy, jump, jump, 1, 1);
  return { dx: best.dx / a.width, dy: best.dy / a.height, trust: Math.max(0, best.trust) };
}
