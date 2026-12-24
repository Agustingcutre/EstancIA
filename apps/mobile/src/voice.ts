import { bestVoice, joinHeard, pauseAfter, spoken } from '@estancia/domain';
import { ExpoSpeechRecognitionModule as Recognizer } from 'expo-speech-recognition';
import * as Speech from 'expo-speech';
import { Platform } from 'react-native';

/**
 * Voz nativa: reconoce el propio teléfono, sin proveedor contratado y sin que el audio pase por
 * nuestro servidor. Si el idioma está instalado, tampoco sale del teléfono y anda sin señal.
 */
export const canListen = () => {
  try {
    return Recognizer.isRecognitionAvailable();
  } catch {
    return false;
  }
};

/** Con el permiso ya dado, tocar el botón amarillo alcanza para empezar a hablar. */
export async function readyToListen(): Promise<boolean> {
  try {
    return Platform.OS !== 'web' && canListen() && (await Recognizer.getPermissionsAsync()).granted;
  } catch {
    return false;
  }
}

const LOCALES = ['es-AR', 'es-419', 'es-US', 'es-MX', 'es-ES'];
const same = (a: string, b: string) => a.replace('_', '-').toLowerCase() === b.toLowerCase();

/** El español que este teléfono puede reconocer sin conexión, si hay alguno. */
export async function offlineLocale(): Promise<string | null> {
  if (Platform.OS === 'web') return null;
  try {
    if (!Recognizer.supportsOnDeviceRecognition()) return null;
    const { installedLocales } = await Recognizer.getSupportedLocales({});
    return LOCALES.find((l) => installedLocales.some((i) => same(i, l))) ?? null;
  } catch {
    // Android 12 y anteriores no informan los idiomas instalados: se dicta con conexión.
    return null;
  }
}
/** Solo Android descarga el idioma desde la aplicación; en iPhone se instala desde Ajustes. */
export const canDownload = Platform.OS === 'android';
export async function downloadOffline(): Promise<string> {
  const { status } = await Recognizer.androidTriggerOfflineModelDownload({ locale: 'es-US' });
  return status === 'download_success'
    ? 'Listo: ya podés dictar sin señal.'
    : 'Android está descargando el idioma. Cuando termine vas a poder dictar sin señal.';
}

const PROBLEMS: Record<string, string> = {
  'not-allowed':
    'No tengo permiso para usar el micrófono. Habilitalo en los ajustes del teléfono o escribí el mensaje.',
  'service-not-allowed':
    'El dictado está apagado en este teléfono. Activalo en los ajustes o escribí el mensaje.',
  'audio-capture': 'No pude usar el micrófono. Cerrá otras aplicaciones que lo usen o escribí.',
  network:
    'Para dictar sin señal falta instalar el idioma en el teléfono: se hace desde Más. Mientras tanto, escribí el mensaje.',
  'no-speech': 'No escuché nada. Probá de nuevo más cerca del micrófono.',
  'speech-timeout': 'No escuché nada. Probá de nuevo más cerca del micrófono.',
  'language-not-supported': 'Este teléfono no tiene instalado el español. Escribí el mensaje.',
};

export interface Listening {
  finish: () => void;
  discard: () => void;
}
/**
 * Escucha hasta que la persona termina de hablar. Una pausa para pensar no corta la frase: el
 * silencio lo medimos acá, y si el teléfono se detiene antes de tiempo se vuelve a escuchar.
 */
export async function listen(on: {
  /** Nombres del campo: potreros, rodeos y artículos se entienden mejor si el teléfono los conoce. */
  names: readonly string[];
  text: (partial: string) => void;
  /** `others`: las otras formas en que el teléfono pudo haber oído lo mismo. */
  done: (final: string | null, problem?: string, others?: string[]) => void;
}): Promise<Listening | null> {
  const { granted } = await Recognizer.requestPermissionsAsync();
  if (!granted) {
    on.done(null, PROBLEMS['not-allowed']);
    return null;
  }
  const local = await offlineLocale();
  /** Lo oído en tandas anteriores y los tramos ya cerrados de esta. */
  let before = '';
  let closed: string[] = [];
  let heard = '';
  let others: string[] = [];
  let fresh = false;
  let problem: string | undefined;
  let state: 'open' | 'closing' | 'discarded' = 'open';
  let timer: ReturnType<typeof setTimeout> | undefined;

  const close = () => {
    if (state !== 'open') return;
    state = 'closing';
    clearTimeout(timer);
    Recognizer.stop();
  };
  const run = () => {
    fresh = false;
    closed = [];
    Recognizer.start({
      lang: local ?? 'es-AR',
      interimResults: true,
      maxAlternatives: 4,
      // Android 12 y anteriores no escuchan de corrido: cortan en cada pausa y se vuelve a empezar.
      continuous: Platform.OS !== 'android' || Number(Platform.Version) >= 33,
      requiresOnDeviceRecognition: local !== null,
      contextualStrings: [...on.names].slice(0, 100),
      iosTaskHint: 'dictation',
      iosCategory: {
        category: 'playAndRecord',
        categoryOptions: ['defaultToSpeaker', 'allowBluetooth'],
        mode: 'default',
      },
    });
  };
  const subscriptions = [
    Recognizer.addListener('result', (e) => {
      if (!e.results[0]) return;
      fresh = true;
      const version = (n: number) =>
        joinHeard([before, ...closed, (e.results[n] ?? e.results[0]!).transcript]);
      heard = version(0);
      others = e.results
        .map((_, n) => version(n))
        .filter((v, n, all) => all.indexOf(v) === n && n > 0);
      if (e.isFinal) closed.push(e.results[0].transcript);
      on.text(heard);
      clearTimeout(timer);
      timer = setTimeout(close, pauseAfter(heard));
    }),
    Recognizer.addListener('error', (e) => {
      if (e.error !== 'aborted')
        problem = PROBLEMS[e.error] ?? 'No pude escuchar. Escribí el mensaje.';
    }),
    Recognizer.addListener('end', () => {
      if (state === 'open' && fresh && !problem) {
        before = heard;
        return run();
      }
      clearTimeout(timer);
      subscriptions.forEach((x) => x.remove());
      const final = state === 'discarded' ? '' : heard.trim();
      on.done(final || null, final || state === 'discarded' ? undefined : problem, others);
    }),
  ];
  run();
  return {
    finish: close,
    discard: () => {
      state = 'discarded';
      clearTimeout(timer);
      Recognizer.abort();
    },
  };
}

/** La voz más parecida a la de acá que tenga el teléfono. Se busca una sola vez. */
let voice: Promise<string | undefined> | undefined;
const findVoice = () =>
  (voice ??= Speech.getAvailableVoicesAsync().then(
    (all) => bestVoice(all)?.identifier,
    () => undefined,
  ));
export async function speak(message: string, onDone: () => void) {
  void Speech.stop();
  const chosen = await findVoice();
  Speech.speak(spoken(message, new Date().toISOString()), {
    language: 'es-AR',
    rate: 1.05,
    ...(chosen ? { voice: chosen } : {}),
    onDone,
    onError: onDone,
  });
}
export const hush = () => void Speech.stop();
