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
export async function listen(on: {
  /** Nombres del campo: potreros, rodeos y artículos se entienden mejor si el teléfono los conoce. */
  names: readonly string[];
  text: (partial: string) => void;
  done: (final: string | null, problem?: string) => void;
}): Promise<Listening | null> {
  const { granted } = await Recognizer.requestPermissionsAsync();
  if (!granted) {
    on.done(null, PROBLEMS['not-allowed']);
    return null;
  }
  const local = await offlineLocale();
  let text = '';
  let problem: string | undefined;
  let discarded = false;
  const subscriptions = [
    Recognizer.addListener('result', (e) => {
      text = e.results[0]?.transcript ?? text;
      on.text(text);
    }),
    Recognizer.addListener('error', (e) => {
      if (e.error !== 'aborted')
        problem = PROBLEMS[e.error] ?? 'No pude escuchar. Escribí el mensaje.';
    }),
    Recognizer.addListener('end', () => {
      subscriptions.forEach((x) => x.remove());
      const final = discarded ? '' : text.trim();
      on.done(final || null, final ? undefined : discarded ? undefined : problem);
    }),
  ];
  Recognizer.start({
    lang: local ?? 'es-AR',
    interimResults: true,
    maxAlternatives: 1,
    continuous: false,
    requiresOnDeviceRecognition: local !== null,
    contextualStrings: [...on.names].slice(0, 100),
    iosTaskHint: 'dictation',
    iosCategory: {
      category: 'playAndRecord',
      categoryOptions: ['defaultToSpeaker', 'allowBluetooth'],
      mode: 'default',
    },
  });
  return {
    finish: () => Recognizer.stop(),
    discard: () => {
      discarded = true;
      Recognizer.abort();
    },
  };
}

export function speak(message: string, onDone: () => void) {
  void Speech.stop();
  Speech.speak(message, { language: 'es-AR', onDone, onError: onDone });
}
export const hush = () => void Speech.stop();
