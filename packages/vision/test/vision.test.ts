import { describe, expect, it } from 'vitest';
import {
  bestRows,
  decode,
  Herd,
  merge,
  project,
  shiftBetween,
  tiles,
  toInput,
  type Detection,
  type Thumb,
} from '../src/index.ts';

const cow = (x: number, y: number, score = 0.9): Detection => ({ x, y, w: 40, h: 20, score });
const FRAME = { width: 1000, height: 1000 };
/** Ruido repetible: el mismo terreno en cada corrida. */
function noise(seed: number) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

describe('recortes y detecciones', () => {
  it('cubren todo el cuadro, sin salirse y con margen entre vecinos', () => {
    for (const [w, h] of [
      [3840, 2160],
      [1920, 1080],
      [1080, 1920],
      [640, 640],
    ] as const)
      // prettier-ignore
      for (const rows of [1, 2, 3, 4]) {
        const list = tiles(w, h, rows);
        for (const [length, axis] of [[w, 'x'], [h, 'y']] as const) { // prettier-ignore
          const starts = [...new Set(list.map((t) => t[axis]))].sort((a, b) => a - b);
          expect(starts[0]).toBeLessThanOrEqual(0);
          expect(starts.at(-1)! + list[0]!.size).toBeGreaterThanOrEqual(length);
          for (let i = 1; i < starts.length; i++)
            expect(starts[i]! - starts[i - 1]!).toBeLessThanOrEqual(list[0]!.size * 0.81);
        }
      }
  });
  it('normaliza la imagen por planos', () => {
    const out = toInput(new Uint8ClampedArray([255, 0, 0, 255]), 1);
    expect([...out].map((v) => v.toFixed(2))).toEqual(['2.25', '-2.04', '-1.80']);
  });
  it('lee las cajas de la clase pedida, en píxeles del cuadro', () => {
    const boxes = new Float32Array([0.5, 0.5, 0.125, 0.25, 0.1, 0.1, 0.1, 0.1]);
    const logits = new Float32Array([-9, 3, 3, -9]);
    const out = decode(boxes, logits, { x: 100, y: 200, size: 400 }, { index: 1, threshold: 0.5 }, FRAME); // prettier-ignore
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ x: 300, y: 400, w: 50, h: 100 });
    expect(out[0]!.score).toBeCloseTo(0.953, 2);
  });
  it('descarta lo que corta un recorte, no lo que corta el borde del cuadro', () => {
    const look = (x: number, tileX: number) =>
      decode(new Float32Array([x, 0.5, 0.25, 0.25]), new Float32Array([5]), { x: tileX, y: 0, size: 400 }, { index: 0, threshold: 0.5 }, FRAME).length; // prettier-ignore
    expect([look(0.125, 0), look(0.125, 200), look(0.875, 200), look(0.875, 600)]).toEqual([1, 0, 0, 1]); // prettier-ignore
    expect(look(0.5, 200)).toBe(1);
  });
  it('junta el animal repetido entre recortes y su mitad, no dos que se rozan', () => {
    const half = { ...cow(110, 100, 0.5), w: 20 };
    expect(merge([half, cow(100, 100), cow(103, 101, 0.7), cow(130, 108)])).toHaveLength(2);
  });
  it('elige los recortes que encuentran más, no los que dudan de todo', () => {
    const doubt = Array.from({ length: 12 }, () => cow(0, 0, 0.3));
    const sure = Array.from({ length: 6 }, () => cow(0, 0, 0.9));
    expect(bestRows([{ rows: 1, found: [] }, { rows: 2, found: sure }, { rows: 4, found: doubt }])).toBe(2); // prettier-ignore
    expect(bestRows([{ rows: 2, found: [] }, { rows: 3, found: [] }])).toBe(2); // prettier-ignore
  });
});

describe('movimiento de cámara', () => {
  const [W, H] = [160, 90];
  const next = noise(7);
  const ground = Float32Array.from({ length: 400 * 300 }, () => next() * 255);
  // El terreno real cambia de a poco: se suaviza el ruido.
  const at = (x: number, y: number) => {
    let sum = 0;
    for (let j = 0; j < 6; j++) for (let i = 0; i < 6; i++) sum += ground[(y + j) * 400 + x + i]!;
    return sum / 36;
  };
  const view = (ox: number, oy: number): Thumb => ({
    width: W,
    height: H,
    data: Float32Array.from({ length: W * H }, (_, i) => at(ox + (i % W), oy + Math.floor(i / W))),
  });
  it('mide el corrimiento exacto en las cuatro direcciones', () => {
    for (const [dx, dy] of [
      [0, 0],
      [17, 4],
      [-23, 11],
      [2, -26],
      [-40, -1],
    ] as const) {
      // prettier-ignore
      const s = shiftBetween(view(100, 100), view(100 - dx, 100 - dy));
      expect([Math.round(s.dx * W) + 0, Math.round(s.dy * H) + 0]).toEqual([dx, dy]);
      expect(s.trust).toBeGreaterThan(0.95);
    }
  });
  it('no confía en dos lugares distintos ni en un cuadro liso', () => {
    expect(shiftBetween(view(0, 0), view(230, 200)).trust).toBeLessThan(0.5);
    const flat: Thumb = { width: W, height: H, data: new Float32Array(W * H).fill(90) };
    expect(shiftBetween(flat, flat).trust).toBe(0);
  });
});

describe('seguimiento', () => {
  const still = { dx: 0, dy: 0, trust: 1 };
  /** Un dron que recorre un potrero: cada animal entra y sale del cuadro. */
  function fly(animals: readonly { x: number; y: number }[], walk = 0) {
    const herd = new Herd(1000, 500);
    for (let k = 0; k <= 30; k++) {
      if (k > 0) herd.move({ dx: -0.1, dy: 0, trust: 0.9 }, k);
      herd.see(
        animals.map((a) => cow(a.x - k * 100, a.y + k * walk)).filter((d) => d.x > 0 && d.x < 1000),
        k,
      );
    }
    return herd.result();
  }
  const field = Array.from({ length: 60 }, (_, i) => ({ x: 60 + i * 60, y: 60 + (i % 7) * 60 }));
  it('cuenta una vez a cada uno, no una por cuadro', () => {
    expect(fly(field)).toHaveLength(60);
  });
  it('también si van caminando', () => {
    expect(fly(field, 6)).toHaveLength(60);
  });
  it('no repite al que sale y vuelve a entrar', () => {
    const herd = new Herd(1000, 500);
    herd.see([cow(900, 200)], 0);
    herd.see([cow(900, 200)], 1);
    herd.move({ dx: 0.3, dy: 0, trust: 0.9 }, 2);
    herd.see([], 2);
    herd.move({ dx: -0.3, dy: 0, trust: 0.9 }, 3);
    herd.see([cow(902, 203)], 3);
    expect(herd.result()).toHaveLength(1);
  });
  it('un animal grande que entra de a partes por el borde es uno solo', () => {
    const herd = new Herd(1000, 500);
    for (let k = 1; k <= 8; k++) {
      if (k > 1) herd.move({ dx: -0.1, dy: 0, trust: 0.9 }, k);
      const w = k * 100;
      herd.see([{ x: 1000 - w / 2, y: 250, w, h: 300, score: 0.9 }], k);
    }
    expect(herd.result()).toHaveLength(1);
  });
  it('descarta lo dudoso visto una vez y conserva lo seguro', () => {
    const herd = new Herd(1000, 500);
    herd.see([cow(100, 100, 0.4), cow(500, 100, 0.8)], 0);
    expect(herd.result()).toMatchObject([{ t: 0, x: 0.5, y: 0.2, score: 0.8 }]);
  });
  it('la marca sigue pegada al animal cuando la cámara avanza', () => {
    const herd = new Herd(1000, 500);
    herd.move({ dx: -0.2, dy: 0.1, trust: 0.9 }, 1);
    herd.move({ dx: -0.2, dy: 0.1, trust: 0.9 }, 2);
    const mark = { t: 0, x: 0.5, y: 0.5 };
    const at = (t: number) => project(mark, t, herd.path);
    expect(at(1)!.x).toBeCloseTo(0.3);
    expect(at(1.5)!.x).toBeCloseTo(0.2);
    expect(at(1.5)!.y).toBeCloseTo(0.65);
    expect(project({ t: 2, x: 0.1, y: 0.7 }, 0, herd.path)!.x).toBeCloseTo(0.5);
    expect(project({ ...mark, x: 0.1 }, 2, herd.path)).toBeNull();
    expect(at(6)).toBeNull();
  });
  it('avisa dónde perdió la referencia', () => {
    const herd = new Herd(1000, 500);
    herd.see([cow(100, 100)], 0);
    herd.move({ ...still, trust: 0.2 }, 4);
    herd.see([cow(100, 100)], 4);
    expect(herd.breaks).toEqual([4]);
    expect(herd.result()).toHaveLength(2);
  });
});
