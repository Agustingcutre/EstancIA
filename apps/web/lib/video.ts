import { ApiError, NetworkError } from '@estancia/api-client';
import { MAX_VIDEO_BYTES, partSize, PART_BYTES } from '@estancia/domain';
import { api } from './api';

const TRIES = 4;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Duración y tamaño de imagen, si este navegador sabe abrirlo. Si no, el video se sube igual. */
export function measure(
  file: File,
): Promise<{ seconds?: number; width?: number; height?: number }> {
  return new Promise((done) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    const end = (v: object) => {
      URL.revokeObjectURL(url);
      done(v);
    };
    video.preload = 'metadata';
    video.onloadedmetadata = () => {
      const { duration, videoWidth: width, videoHeight: height } = video;
      end({
        ...(Number.isFinite(duration) && duration > 0 ? { seconds: duration } : {}),
        ...(width && height ? { width, height } : {}),
      });
    };
    video.onerror = () => end({});
    setTimeout(() => end({}), 10_000);
    video.src = url;
  });
}

/**
 * Sube el video de a partes. Si se corta, volver a elegir el mismo archivo sigue desde donde
 * quedó: el servidor dice qué tiene y la primera parte va siempre, para comprobar que es el mismo.
 */
export async function sendVideo(
  orgId: string,
  missionId: string,
  file: File,
  signal: AbortSignal,
  onProgress: (done: number) => void,
) {
  if (file.size > MAX_VIDEO_BYTES)
    throw new Error('El video pesa más de 4 GB. Cortalo en partes y subilas por separado.');
  const start = await api.startVideo(orgId, missionId, {
    name: file.name.slice(-160),
    bytes: file.size,
    ...(await measure(file)),
  });
  const has = new Set(start.received);
  const pending = Array.from({ length: start.parts }, (_, i) => i).filter(
    (i) => i === 0 || !has.has(i),
  );
  let done = start.parts - pending.length;
  onProgress(done / start.parts);
  for (const i of pending) {
    const from = i * PART_BYTES;
    const part = file.slice(from, from + partSize(file.size, i), 'application/octet-stream');
    for (let attempt = 1; ; attempt++) {
      if (signal.aborted) return false;
      try {
        await api.videoPart(orgId, start.videoId, i, part);
        break;
      } catch (e) {
        const again =
          e instanceof NetworkError ||
          (e instanceof ApiError && (e.status >= 500 || e.code === 'rate_limited'));
        if (!again || attempt === TRIES)
          throw e instanceof NetworkError
            ? new Error('Se cortó la conexión. Volvé a elegir el mismo archivo y sigue desde ahí.')
            : e;
        await wait(1000 * 2 ** attempt);
      }
    }
    onProgress(++done / start.parts);
  }
  return true;
}
