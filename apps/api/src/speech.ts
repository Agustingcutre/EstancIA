import { DomainError } from '@estancia/domain';
import type { Config } from './config.ts';

export const MAX_AUDIO_BYTES = 10 * 1024 * 1024;

export interface Transcriber {
  readonly configured: boolean;
  transcribe(audio: Uint8Array<ArrayBuffer>, mime: string): Promise<string>;
}

/** El tipo se decide por el contenido, no por lo que declara el cliente. */
export function sniffAudio(b: Uint8Array): { mime: string; extension: string } | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.slice(from, to));
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3)
    return { mime: 'audio/webm', extension: 'webm' };
  if (ascii(0, 4) === 'OggS') return { mime: 'audio/ogg', extension: 'ogg' };
  if (ascii(4, 8) === 'ftyp') return { mime: 'audio/mp4', extension: 'm4a' };
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE')
    return { mime: 'audio/wav', extension: 'wav' };
  return null;
}

/** Cliente para servicios con el contrato /audio/transcriptions. No guarda el audio. */
export function createTranscriber(
  config: Pick<Config, 'STT_URL' | 'STT_API_KEY' | 'STT_MODEL'>,
): Transcriber {
  const { STT_URL: url, STT_API_KEY: key, STT_MODEL: model } = config;
  if (!url || !key || !model)
    return {
      configured: false,
      transcribe: () =>
        Promise.reject(
          new DomainError(
            'provider_not_configured',
            'La transcripción de voz está pendiente de proveedor. Mientras tanto, escribí el mensaje.',
          ),
        ),
    };
  return {
    configured: true,
    async transcribe(audio, mime) {
      const form = new FormData();
      const extension = sniffAudio(audio)?.extension ?? 'bin';
      form.set('file', new Blob([audio], { type: mime }), `audio.${extension}`);
      form.set('model', model);
      form.set('language', 'es');
      const failed = new DomainError(
        'provider_failed',
        'No pude transcribir el audio. Probá de nuevo o escribí el mensaje.',
      );
      let text: unknown;
      try {
        const r = await fetch(url, {
          method: 'POST',
          headers: { authorization: `Bearer ${key}` },
          body: form,
          signal: AbortSignal.timeout(30_000),
        });
        if (!r.ok) throw failed;
        text = ((await r.json()) as { text?: unknown }).text;
      } catch {
        throw failed;
      }
      if (typeof text !== 'string' || !text.trim())
        throw new DomainError(
          'provider_failed',
          'No escuché ninguna palabra. Probá grabar de nuevo.',
        );
      return text.trim();
    },
  };
}
