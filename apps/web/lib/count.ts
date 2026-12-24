import { z } from 'zod';
import {
  bestRows,
  Herd,
  merge,
  MIN_TRUST,
  shiftBetween,
  tiles,
  toThumb,
  type Detection,
  type Found,
  type Stop,
  type Thumb,
  type Tile,
} from '@estancia/vision';
import type { WorkerJob, WorkerReply } from './count.worker';

const modelSchema = z.object({
  /** Nombre y versión: queda guardado en cada conteo. */
  name: z.string(),
  file: z.string(),
  /** Lado de la imagen que espera, qué salida es "vaca" y desde qué puntaje cuenta. */
  input: z.number(),
  index: z.number(),
  threshold: z.number(),
});
export type CountModel = z.infer<typeof modelSchema>;
/** El modelo instalado en este servidor, o null si no hay. */
export async function countModel(): Promise<CountModel | null> {
  const r = await fetch('/vision/model.json').catch(() => null);
  return r?.ok ? modelSchema.parse(await r.json()) : null;
}

/** Cada cuánto se mira si la cámara se movió, y cuándo vale la pena buscar animales de nuevo. */
const STEP = 0.5;
const MOVED = 0.12;
const WAIT = 2;
/** Formas de partir el cuadro que se prueban: el animal se ve más chico cuanto más alto se vuela. */
const ROWS = [1, 2, 3, 5];
const THUMB = 160;

export interface Proposal {
  model: string;
  found: Found[];
  path: Stop[];
  /** Segundos en que se perdió la referencia: ahí puede haber repetidos. */
  breaks: number[];
}

class Pool {
  private free: Worker[] = [];
  private waiting: ((w: Worker) => void)[] = [];
  private readonly all: Worker[];
  constructor(size: number) {
    this.all = Array.from(
      { length: size },
      () => new Worker(new URL('./count.worker.ts', import.meta.url), { type: 'module' }),
    );
  }
  private ask(w: Worker, job: WorkerJob, send: Transferable[] = []) {
    return new Promise<Detection[]>((done, fail) => {
      w.onmessage = (e: MessageEvent<WorkerReply>) =>
        'found' in e.data ? done(e.data.found) : fail(new Error(e.data.problem));
      w.onerror = (e) => fail(new Error(e.message));
      w.postMessage(job, send);
    });
  }
  async load(m: CountModel) {
    const { input, index, threshold } = m;
    const url = `/vision/${m.file}`;
    // El primero baja el modelo; los demás lo toman de la memoria del navegador.
    for (const w of this.all) {
      await this.ask(w, { kind: 'load', url, input, index, threshold });
      this.free.push(w);
    }
  }
  async look(image: ImageBitmap, tile: Tile, frame: { width: number; height: number }) {
    const w = this.free.pop() ?? (await new Promise<Worker>((r) => this.waiting.push(r)));
    try {
      return await this.ask(w, { kind: 'look', image, tile, frame }, [image]);
    } finally {
      const next = this.waiting.shift();
      if (next) next(w);
      else this.free.push(w);
    }
  }
  close() {
    for (const w of this.all) w.terminate();
  }
}

/**
 * Recorre el video y propone una marca por animal. Corre entero en este equipo: el video no va a
 * ningún otro lado. No guarda nada: lo que devuelve lo revisa una persona.
 */
export async function proposeCount(
  src: string,
  model: CountModel,
  signal: AbortSignal,
  onProgress: (done: number) => void,
): Promise<Proposal> {
  const video = document.createElement('video');
  const pool = new Pool(Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)));
  // Al cancelar, cortar los hilos dejaría esperas colgadas: gana el aviso de cancelado.
  const stopped = new Promise<never>((_, fail) =>
    signal.addEventListener('abort', () => fail(signal.reason as Error), { once: true }),
  );
  const or = <T>(work: Promise<T>) => Promise.race([work, stopped]);
  stopped.catch(() => {});
  const once = (name: 'loadeddata' | 'seeked') =>
    new Promise<void>((done, fail) => {
      video.addEventListener(name, () => done(), { once: true });
      video.addEventListener('error', () => fail(new Error('No pude leer el video.')), {
        once: true,
      });
    });
  try {
    Object.assign(video, { muted: true, preload: 'auto', src });
    await or(once('loadeddata'));
    const { videoWidth: w, videoHeight: h, duration } = video;
    if (!Number.isFinite(duration)) throw new Error('No pude saber cuánto dura el video.');
    await or(pool.load(model));
    const go = async (t: number) => {
      const at = Math.min(t, Math.max(0, duration - 0.05));
      if (Math.abs(video.currentTime - at) < 0.001) return;
      const ready = once('seeked');
      video.currentTime = at;
      await or(ready);
    };
    const look = async (rows: number) => {
      const found = await or(
        Promise.all(
          tiles(w, h, rows).map(async (tile) => {
            const image = await createImageBitmap(video, tile.x, tile.y, tile.size, tile.size, {
              resizeWidth: model.input,
              resizeHeight: model.input,
              resizeQuality: 'medium',
            });
            return pool.look(image, tile, { width: w, height: h });
          }),
        ),
      );
      return merge(found.flat());
    };
    const tried = ROWS.map((rows) => ({ rows, found: [] as Detection[] }));
    for (const part of [0.25, 0.75]) {
      await go(duration * part);
      for (const x of tried) x.found.push(...(await look(x.rows)));
    }
    const rows = bestRows(tried);

    const small = new OffscreenCanvas(THUMB, Math.max(1, Math.round((THUMB * h) / w)));
    const pen = small.getContext('2d', { willReadFrequently: true })!;
    const thumb = () => {
      pen.drawImage(video, 0, 0, small.width, small.height);
      const { data } = pen.getImageData(0, 0, small.width, small.height);
      return toThumb(data, small.width, small.height);
    };
    const herd = new Herd(w, h);
    let before: Thumb | null = null;
    let [moved, last] = [0, -Infinity];
    for (let t = 0; t < duration; t += STEP) {
      await go(t);
      const now = thumb();
      if (before) {
        const shift = shiftBetween(before, now);
        herd.move(shift, t);
        moved += shift.trust < MIN_TRUST ? 1 : Math.hypot(shift.dx, shift.dy);
      }
      before = now;
      if (moved >= MOVED || t - last >= WAIT || t + STEP >= duration) {
        herd.see(await look(rows), t);
        [moved, last] = [0, t];
      }
      onProgress(Math.min(1, (t + STEP) / duration));
    }
    return { model: model.name, found: herd.result(), path: herd.path, breaks: herd.breaks };
  } finally {
    pool.close();
    video.removeAttribute('src');
    video.load();
  }
}
