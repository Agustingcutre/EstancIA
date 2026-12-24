import { z } from 'zod';

/**
 * EstancIA Vision, hasta donde se puede sin modelo: misión, video y conteo de una persona sobre el
 * video. No hay conteo automático ni kilos estimados: ver docs/VISION_VALIDATION.md.
 */
export const MISSION_PURPOSES = ['count', 'weight'] as const;
export type MissionPurpose = (typeof MISSION_PURPOSES)[number];
export const MISSION_LABELS: Record<MissionPurpose, string> = {
  count: 'Contar hacienda',
  weight: 'Estimar peso',
};
export const AUTO_COUNT_PENDING =
  'El conteo automático todavía no está: hace falta un modelo entrenado y probado con videos contados por personas.';
export const WEIGHT_PENDING =
  'La estimación de peso todavía no está: hacen falta videos con la pesada de balanza de los mismos animales.';

const uuid = z.uuid();
const note = z.string().trim().max(300).optional();
export const missionCreateSchema = z.strictObject({
  /** Lo elige quien la crea: así un conteo sin señal ya sabe a qué misión va. */
  missionId: uuid,
  farmId: uuid,
  purpose: z.enum(MISSION_PURPOSES),
  /** Sin potrero ni rodeo, es de todo el campo. */
  paddockId: uuid.optional(),
  herdId: uuid.optional(),
  flownOn: z.iso.date('Escribí una fecha válida'),
  /** La recorrida del calendario que se cumple. */
  taskId: uuid.optional(),
  note,
});
export const MAX_MARKS = 3000;
const fraction = z.number().min(0).max(1);
/** Un animal marcado: en qué segundo y en qué punto de la imagen. */
export const markSchema = z.strictObject({
  t: z.number().min(0).max(86_400),
  x: fraction,
  y: fraction,
});
export type Mark = z.infer<typeof markSchema>;
export const missionCountSchema = z
  .strictObject({
    missionId: uuid,
    /** El video que se miró. Sin video, es un conteo hecho en el campo. */
    videoId: uuid.optional(),
    heads: z.int('Escribí cuántas cabezas').min(0).max(100_000),
    marks: z.array(markSchema).min(1).max(MAX_MARKS).optional(),
    note,
  })
  .refine((v) => !v.marks || (v.videoId !== undefined && v.marks.length === v.heads), {
    path: ['marks'],
    message: 'Las marcas son sobre un video, y una por cabeza',
  });

/** Los videos viajan en partes: si se corta la señal, se sigue desde donde quedó. */
export const PART_BYTES = 8 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 4 * 1024 ** 3;
/** Tope de videos guardados por organización. */
export const MAX_ORG_VIDEO_BYTES = 40 * 1024 ** 3;
export const VIDEO_TYPES = { 'video/mp4': 'mp4', 'video/quicktime': 'mov' } as const;
export type VideoType = keyof typeof VIDEO_TYPES;
/** Por el contenido: MP4 y MOV empiezan con una caja `ftyp` que dice cuál es. */
export function sniffVideo(b: Uint8Array): VideoType | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.slice(from, to));
  if (ascii(4, 8) !== 'ftyp') return null;
  const brand = ascii(8, 12);
  // Las fotos HEIC y AVIF usan la misma caja.
  if (/^(hei|hev|mif|msf|avi)/.test(brand)) return null;
  return brand === 'qt  ' ? 'video/quicktime' : 'video/mp4';
}
export const partCount = (bytes: number) => Math.ceil(bytes / PART_BYTES);
export const partSize = (bytes: number, index: number) =>
  Math.min(PART_BYTES, bytes - index * PART_BYTES);
export const videoStartSchema = z.strictObject({
  name: z.string().trim().min(1).max(160),
  bytes: z
    .int()
    .min(1, 'El archivo está vacío')
    .max(MAX_VIDEO_BYTES, 'El video pesa más de 4 GB. Cortalo en partes y subilas por separado.'),
  /** Lo que informó el navegador al abrirlo. Orienta: no se comprueba en el servidor. */
  seconds: z.number().positive().max(86_400).optional(),
  width: z.int().positive().max(20_000).optional(),
  height: z.int().positive().max(20_000).optional(),
});
export type VideoStart = z.infer<typeof videoStartSchema>;
export const videoProgressSchema = z.object({
  videoId: uuid,
  parts: z.number(),
  /** Las que ya llegaron. */
  received: z.array(z.number()),
  ready: z.boolean(),
});
export const missionVideoSchema = z.object({
  id: uuid,
  name: z.string(),
  bytes: z.number(),
  seconds: z.number().nullable(),
  width: z.number().nullable(),
  height: z.number().nullable(),
  /** Partes recibidas y totales. */
  received: z.number(),
  parts: z.number(),
  ready: z.boolean(),
});
export const missionCountRowSchema = z.object({
  id: uuid,
  eventId: uuid,
  videoId: uuid.nullable(),
  heads: z.number(),
  /** Quedaron marcados los animales sobre el video. */
  marked: z.boolean(),
  note: z.string().nullable(),
  by: z.string(),
});
export const missionSchema = z.object({
  id: uuid,
  eventId: uuid,
  farmId: uuid,
  purpose: z.enum(MISSION_PURPOSES),
  paddockId: uuid.nullable(),
  herdId: uuid.nullable(),
  flownOn: z.string(),
  note: z.string().nullable(),
  by: z.string(),
  /** Cabezas que había en ese lugar al terminar ese día, según los movimientos. Null: sin sincronizar. */
  stock: z.number().nullable(),
  videos: z.array(missionVideoSchema),
  /** De lo más nuevo a lo más viejo. */
  counts: z.array(missionCountRowSchema),
});
export type Mission = z.infer<typeof missionSchema>;
export type MissionVideo = z.infer<typeof missionVideoSchema>;

/** En qué está una misión y qué falta. */
export function missionState(m: Pick<Mission, 'videos' | 'counts' | 'purpose'>) {
  if (m.counts.length > 0) return 'counted' as const;
  if (m.videos.some((v) => v.ready)) return m.purpose === 'weight' ? 'stored' : 'review';
  if (m.videos.length > 0) return 'uploading' as const;
  return 'empty' as const;
}
export const MISSION_STATE_LABELS: Record<ReturnType<typeof missionState>, string> = {
  empty: 'Falta el video',
  uploading: 'Falta terminar de subir el video',
  review: 'Lista para contar',
  stored: 'Video guardado, sin estimación',
  counted: 'Contada',
};
/** Lo contado menos lo que dice el stock. Null si falta alguno de los dos. */
export function missionGap(m: Pick<Mission, 'counts' | 'stock'>): number | null {
  const last = m.counts[0];
  return last && m.stock !== null ? last.heads - m.stock : null;
}
export const gapText = (gap: number) =>
  gap === 0
    ? 'Coincide con el stock'
    : `${Math.abs(gap).toLocaleString('es-AR')} ${gap > 0 ? 'más' : 'menos'} que el stock`;
export const formatLength = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
