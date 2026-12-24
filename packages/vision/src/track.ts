import { covered, type Detection } from './detect.ts';
import type { Shift } from './motion.ts';

/** Debajo de esto, dos cuadros seguidos no se reconocen como el mismo lugar. */
export const MIN_TRUST = 0.5;
/** Distancia para tomarlos por el mismo animal, en largos de animal. */
const NEAR = 0.7;
/** Cuánto puede haberse corrido caminando, en largos por segundo, y hasta cuántos. */
const WALK = 0.35;
const FAR = 1.5;
/** Al entrar por el borde se ve de a partes y su centro se corre: también vale que las cajas se pisen. */
const SHARED = 0.6;
/** Visto una sola vez, cuenta solo si el detector estaba muy seguro. */
const SURE = 0.6;

interface Animal {
  /** Posición sobre el terreno, en píxeles desde el primer cuadro. */
  x: number;
  y: number;
  size: number;
  w: number;
  h: number;
  seen: number;
  last: number;
  /** El momento en que mejor se lo vio. */
  best: { t: number; x: number; y: number; score: number };
}
/** Un animal propuesto: dónde y cuándo tocarlo en el video, y con qué puntaje lo vio el modelo. */
export interface Found {
  t: number;
  x: number;
  y: number;
  score: number;
}

/** Dónde estaba la cámara en un momento. */
export interface Stop {
  t: number;
  x: number;
  y: number;
}
function cameraAt(path: readonly Stop[], t: number): Stop {
  const i = path.findIndex((p) => p.t >= t);
  if (i === -1) return path.at(-1)!;
  if (i === 0) return path[0]!;
  const [a, b] = [path[i - 1]!, path[i]!];
  const k = (t - a.t) / (b.t - a.t);
  return { t, x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
}
/** Segundos en que una marca sigue pegada a su animal: después pudo haber caminado. */
const GLUED = 5;
/** Dónde dibujar una marca en otro momento del video. Null si ya no está a la vista. */
export function project(mark: Stop, at: number, path: readonly Stop[]) {
  if (Math.abs(at - mark.t) > GLUED) return null;
  const [from, to] = [cameraAt(path, mark.t), cameraAt(path, at)];
  const [x, y] = [mark.x + from.x - to.x, mark.y + from.y - to.y];
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
}

/**
 * Sigue a cada animal sobre el terreno y no sobre la pantalla: descuenta lo que se movió la
 * cámara, así uno que sale del cuadro y vuelve a entrar se cuenta una sola vez.
 */
export class Herd {
  private animals: Animal[] = [];
  private origin = { x: 0, y: 0 };
  /** Por dónde fue la cámara, en partes del cuadro. */
  readonly path: Stop[] = [{ t: 0, x: 0, y: 0 }];
  /** Momentos en que se perdió la referencia: puede haber animales repetidos. */
  readonly breaks: number[] = [];
  readonly width: number;
  readonly height: number;
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }

  /** La cámara se movió. Va para cada par de cuadros, aunque en alguno no se busquen animales. */
  move(shift: Shift, t: number) {
    if (shift.trust < MIN_TRUST) {
      this.breaks.push(t);
      // Lo que sigue es otro lugar: lejos de todo lo anterior, para no confundirlos.
      this.origin.x += this.width * 1000;
    } else {
      this.origin.x -= shift.dx * this.width;
      this.origin.y -= shift.dy * this.height;
    }
    this.path.push({ t, x: this.origin.x / this.width, y: this.origin.y / this.height });
  }

  see(found: readonly Detection[], t: number) {
    const pairs: { a: Animal; i: number; far: number }[] = [];
    const place = found.map((d) => ({ x: d.x + this.origin.x, y: d.y + this.origin.y }));
    for (const a of this.animals)
      found.forEach((d, i) => {
        const size = (a.size + Math.max(d.w, d.h)) / 2;
        const reach = Math.min(FAR, NEAR + WALK * (t - a.last));
        const far = Math.hypot(place[i]!.x - a.x, place[i]!.y - a.y) / size;
        const shared = covered({ ...place[i]!, w: d.w, h: d.h }, a);
        if (far <= reach || shared >= SHARED) pairs.push({ a, i, far: Math.min(far, 1 - shared) });
      });
    // Primero los que están más cerca: cada animal toma una sola caja y al revés.
    pairs.sort((p, q) => p.far - q.far);
    const [taken, used] = [new Set<Animal>(), new Set<number>()];
    for (const { a, i } of pairs) {
      if (taken.has(a) || used.has(i)) continue;
      taken.add(a);
      used.add(i);
      this.note(a, found[i]!, place[i]!, t);
    }
    found.forEach((d, i) => {
      if (used.has(i)) return;
      const a: Animal = {
        ...{ x: 0, y: 0, size: 0, w: d.w, h: d.h, seen: 0, last: t },
        best: { t, x: 0, y: 0, score: -1 },
      };
      this.note(a, d, place[i]!, t);
      this.animals.push(a);
    });
  }

  private note(a: Animal, d: Detection, at: { x: number; y: number }, t: number) {
    a.x = at.x;
    a.y = at.y;
    a.size = Math.max(d.w, d.h, a.size * 0.8);
    a.w = d.w;
    a.h = d.h;
    a.seen++;
    a.last = t;
    if (d.score <= a.best.score) return;
    const inside = (n: number) => Math.min(1, Math.max(0, n));
    a.best = { t, x: inside(d.x / this.width), y: inside(d.y / this.height), score: d.score };
  }

  /** Los animales distintos, en el orden en que aparecen. */
  result(): Found[] {
    return this.animals
      .filter((a) => a.seen > 1 || a.best.score >= SURE)
      .map((a) => a.best)
      .sort((a, b) => a.t - b.t || a.x - b.x);
  }
}
