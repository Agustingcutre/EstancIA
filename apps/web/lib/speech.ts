import { bestVoice, joinHeard, pauseAfter, spoken } from '@estancia/domain';

/** Dictado del propio navegador. TypeScript todavía no trae estos tipos. */
interface Result {
  readonly isFinal: boolean;
  readonly 0: { readonly transcript: string };
  readonly [other: number]: { readonly transcript: string } | undefined;
}
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<Result> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type Constructor = new () => Recognition;

const find = (): Constructor | undefined => {
  const w = window as unknown as Record<string, Constructor | undefined>;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};
export const canDictate = () => typeof window !== 'undefined' && find() !== undefined;

/** Con el permiso ya dado, abrir el asistente alcanza para empezar a hablar. */
export async function readyToListen(): Promise<boolean> {
  if (!canDictate()) return false;
  try {
    const { state } = await navigator.permissions.query({ name: 'microphone' as PermissionName });
    return state === 'granted';
  } catch {
    return false;
  }
}

const PROBLEMS: Record<string, string> = {
  'not-allowed':
    'No tengo permiso para usar el micrófono. Habilitalo en el navegador o escribí el mensaje.',
  'audio-capture': 'No encuentro un micrófono. Escribí el mensaje.',
  network: 'El dictado del navegador necesita conexión. Escribí el mensaje.',
  'no-speech': 'No escuché nada. Probá de nuevo más cerca del micrófono.',
};

export interface Listening {
  finish: () => void;
  discard: () => void;
}
/**
 * Escucha hasta que la persona termina de hablar. Una pausa para pensar no corta la frase: el
 * silencio lo medimos acá, y si el navegador se detiene antes de tiempo se vuelve a escuchar.
 */
export function listen(on: {
  text: (partial: string) => void;
  /** `others`: las otras formas en que el navegador pudo haber oído lo mismo. */
  done: (final: string | null, problem?: string, others?: string[]) => void;
}): Listening {
  /** Lo oído en tandas anteriores: el navegador las corta por su cuenta. */
  let before = '';
  let heard = '';
  let others: string[] = [];
  let problem: string | undefined;
  let state: 'open' | 'closing' | 'discarded' = 'open';
  let timer: ReturnType<typeof setTimeout> | undefined;
  let r: Recognition;

  const close = () => {
    if (state !== 'open') return;
    state = 'closing';
    clearTimeout(timer);
    r.stop();
  };
  const run = () => {
    let fresh = false;
    r = new (find()!)();
    r.lang = 'es-AR';
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 4;
    r.onresult = (e) => {
      fresh = true;
      const parts = Array.from(e.results);
      const version = (n: number) =>
        joinHeard([before, ...parts.map((x) => (x[n] ?? x[0]).transcript)]);
      heard = version(0);
      others = [1, 2, 3].map(version).filter((v, i, all) => v !== heard && all.indexOf(v) === i);
      on.text(heard);
      clearTimeout(timer);
      timer = setTimeout(close, pauseAfter(heard));
    };
    r.onerror = (e) => {
      if (e.error !== 'aborted')
        problem = PROBLEMS[e.error] ?? 'No pude escuchar. Escribí el mensaje.';
    };
    r.onend = () => {
      if (state === 'open' && fresh && !problem) {
        before = heard;
        return run();
      }
      clearTimeout(timer);
      const final = state === 'discarded' ? '' : heard.trim();
      on.done(final || null, final || state === 'discarded' ? undefined : problem, others);
    };
    r.start();
  };
  run();
  return {
    finish: close,
    discard: () => {
      state = 'discarded';
      clearTimeout(timer);
      r.abort();
    },
  };
}

/** Lee en voz alta con la voz más parecida a la de acá que tenga el equipo. */
export function speak(message: string, onEnd?: () => void) {
  if (!window.speechSynthesis) return onEnd?.();
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(spoken(message, new Date().toISOString()));
  const voice = bestVoice(
    window.speechSynthesis.getVoices().map((v) => ({ name: v.name, language: v.lang, v })),
  )?.v;
  u.lang = voice?.lang ?? 'es-AR';
  if (voice) u.voice = voice;
  u.rate = 1.05;
  if (onEnd) u.onend = onEnd;
  window.speechSynthesis.speak(u);
}
export const hush = () => window.speechSynthesis?.cancel();
