/** Dictado del propio navegador. TypeScript todavía no trae estos tipos. */
interface Result {
  readonly isFinal: boolean;
  readonly 0: { readonly transcript: string };
}
interface Recognition {
  lang: string;
  interimResults: boolean;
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
/** Escucha una frase. `onText` recibe lo que se va entendiendo; `onDone`, el texto final o null. */
export function listen(on: {
  text: (partial: string) => void;
  done: (final: string | null, problem?: string) => void;
}): Listening {
  const r = new (find()!)();
  r.lang = 'es-AR';
  r.interimResults = true;
  let text = '';
  let problem: string | undefined;
  let discarded = false;
  r.onresult = (e) => {
    text = Array.from(e.results, (x) => x[0].transcript).join(' ');
    on.text(text);
  };
  r.onerror = (e) => {
    if (e.error !== 'aborted')
      problem = PROBLEMS[e.error] ?? 'No pude escuchar. Escribí el mensaje.';
  };
  r.onend = () => on.done(discarded || !text.trim() ? null : text.trim(), problem);
  r.start();
  return {
    finish: () => r.stop(),
    discard: () => {
      discarded = true;
      r.abort();
    },
  };
}

export function speak(message: string, onEnd?: () => void) {
  if (!window.speechSynthesis) return onEnd?.();
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(message);
  u.lang = 'es-AR';
  if (onEnd) u.onend = onEnd;
  window.speechSynthesis.speak(u);
}
