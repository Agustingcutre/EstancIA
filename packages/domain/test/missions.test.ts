import { describe, expect, it } from 'vitest';
import {
  gapText,
  missionCountSchema,
  missionGap,
  missionState,
  modelRecords,
  partCount,
  partSize,
  PART_BYTES,
  sniffVideo,
} from '../src/index.ts';

const box = (brand: string) => new Uint8Array(Buffer.from(`\0\0\0\x18ftyp${brand}\0\0\0\0`));
const M = '10000000-0000-4000-8000-000000000001';

describe('misiones', () => {
  it('reconoce el video por su contenido y no acepta fotos con la misma caja', () => {
    expect(sniffVideo(box('isom'))).toBe('video/mp4');
    expect(sniffVideo(box('qt  '))).toBe('video/quicktime');
    for (const b of ['heic', 'mif1', 'avif']) expect(sniffVideo(box(b))).toBeNull();
    expect(sniffVideo(new Uint8Array(Buffer.from('%PDF-1.4 no es un video')))).toBeNull();
    expect(sniffVideo(new Uint8Array())).toBeNull();
  });
  it('parte el archivo entero, sin sobrar ni faltar', () => {
    for (const bytes of [1, PART_BYTES, PART_BYTES + 1, 3 * PART_BYTES - 5]) {
      const sizes = Array.from({ length: partCount(bytes) }, (_, i) => partSize(bytes, i));
      expect(sizes.reduce((a, b) => a + b, 0)).toBe(bytes);
      expect(Math.min(...sizes)).toBeGreaterThan(0);
    }
  });
  it('hay una marca por cabeza, y solo sobre un video', () => {
    const mark = { t: 1, x: 0.5, y: 0.5 };
    const ok = (v: object) => missionCountSchema.safeParse({ missionId: M, ...v }).success;
    expect(ok({ heads: 0 })).toBe(true);
    expect(ok({ videoId: M, heads: 1, marks: [mark] })).toBe(true);
    expect(ok({ videoId: M, heads: 2, marks: [mark] })).toBe(false);
    expect(ok({ heads: 1, marks: [mark] })).toBe(false);
    expect(ok({ videoId: M, heads: 1, marks: [{ ...mark, x: 1.2 }] })).toBe(false);
  });
  it('la propuesta del modelo no puede confirmar más de lo que propuso ni de lo que quedó', () => {
    const marks = [{ t: 1, x: 0.5, y: 0.5 }];
    const ok = (auto: object, extra: object = { videoId: M, marks }) =>
      missionCountSchema.safeParse({ missionId: M, heads: 1, auto, ...extra }).success;
    expect(ok({ model: 'm', proposed: 3, kept: 1 })).toBe(true);
    expect(ok({ model: 'm', proposed: 3, kept: 2 })).toBe(false);
    expect(ok({ model: 'm', proposed: 0, kept: 1 })).toBe(false);
    expect(ok({ model: 'm', proposed: 3, kept: 1 }, {})).toBe(false);
  });
  it('mide al modelo con lo que corrigió la gente, un conteo por video', () => {
    const row = (videoId: string, heads: number, proposed: number, kept: number) => ({
      ...{ id: M, eventId: M, videoId, heads, marked: true, note: null, by: '' },
      auto: { model: 'm', proposed, kept },
    });
    const other = M.replace('1', '2');
    // El primero de la lista es el más nuevo: el repetido del mismo video no suma.
    const counts = [row(M, 10, 8, 8), row(M, 10, 1, 1), row(other, 20, 22, 19)];
    expect(modelRecords([{ counts }])).toEqual([
      { model: 'm', counts: 2, heads: 30, proposed: 30, kept: 27, error: expect.closeTo(0.15) },
    ]);
    expect(modelRecords([{ counts: [] }])).toEqual([]);
  });
  it('compara el último conteo y dice en qué está', () => {
    const count = (heads: number) => ({
      ...{ id: M, eventId: M, videoId: null, marked: false, note: null, by: '' },
      auto: null,
      heads,
    });
    expect(missionGap({ counts: [count(118), count(90)], stock: 120 })).toBe(-2);
    expect(missionGap({ counts: [], stock: 120 })).toBeNull();
    expect(missionGap({ counts: [count(1)], stock: null })).toBeNull();
    expect([gapText(-2), gapText(3), gapText(0)]).toEqual([
      '2 menos que el stock',
      '3 más que el stock',
      'Coincide con el stock',
    ]);
    const video = {
      ...{ id: M, name: 'a.mp4', bytes: 1, seconds: null, width: null, height: null },
      ...{ received: 1, parts: 1, ready: true },
    };
    expect(missionState({ purpose: 'count', videos: [], counts: [], measures: [] })).toBe('empty');
    expect(missionState({ purpose: 'count', videos: [video], counts: [], measures: [] })).toBe(
      'review',
    );
    expect(missionState({ purpose: 'weight', videos: [video], counts: [], measures: [] })).toBe(
      'measure',
    );
    expect(
      missionState({
        purpose: 'count',
        videos: [{ ...video, ready: false }],
        counts: [],
        measures: [],
      }),
    ).toBe('uploading');
  });
});
