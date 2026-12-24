/** Lo común a escuchar y hablar, en la web y en el teléfono. Funciones puras. */

const plain = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Cuánto esperar en silencio antes de dar la frase por terminada. Quien está en el campo piensa
 * mientras habla: si lo último pide algo más ("al", "en el", "y"), se espera el doble.
 */
export function pauseAfter(text: string): number {
  return /(^| )(y|e|o|a|al|de|del|en|el|la|los|las|un|una|con|para|por|contra|que|desde|hasta|eh|este|no|perdon|digo)$/.test(
    plain(text),
  )
    ? 3600
    : 1800;
}

/** Une los tramos dictados. Algunos teléfonos repiten en cada tramo todo lo anterior. */
export function joinHeard(parts: readonly string[]): string {
  let out = '';
  for (const part of parts.map((p) => p.trim()).filter(Boolean))
    out = !out || plain(part).startsWith(plain(out)) ? part : `${out} ${part}`;
  return out;
}

const VOICE_ORDER = ['es-ar', 'es-uy', 'es-419', 'es-us', 'es-mx', 'es-cl', 'es-co', 'es-es', 'es'];
/** La voz más parecida a la de acá y, a igual acento, la de mejor calidad. Null: que elija el equipo. */
export function bestVoice<V extends { name: string; language: string; quality?: string }>(
  voices: readonly V[],
): V | null {
  const score = (v: V) => {
    const lang = v.language.replace('_', '-').toLowerCase();
    const place = VOICE_ORDER.findIndex((l) => lang === l || (l !== 'es' && lang.startsWith(l)));
    if (place < 0 && !lang.startsWith('es')) return -1;
    const good = /natural|neural|premium|enhanced|mejorada|siri|google|online/i.test(
      `${v.name} ${v.quality ?? ''}`,
    );
    return 100 - (place < 0 ? VOICE_ORDER.length : place) * 4 + (good ? 10 : 0);
  };
  return voices.filter((v) => score(v) >= 0).sort((a, b) => score(b) - score(a))[0] ?? null;
}

const MONTHS =
  'enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre'.split(
    ' ',
  );
/** El texto como se lee en voz alta: fechas, unidades y monedas dichas, sin signos sueltos. */
export function spoken(text: string, today?: string): string {
  const year = today?.slice(0, 4);
  return text
    .replace(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g, (all, d: string, m: string, y: string) =>
      MONTHS[Number(m) - 1]
        ? `${Number(d)} de ${MONTHS[Number(m) - 1]}${y === year ? '' : ` de ${y}`}`
        : all,
    )
    .replace(/\bARS ?([\d.,]+)|\$ ?([\d.,]+)/g, (_, a?: string, b?: string) => `${a ?? b} pesos`)
    .replace(/\bUSD ?([\d.,]+)/g, '$1 dólares')
    .replace(/\bkg\/ha\b/g, 'kilos por hectárea')
    .replace(/\bkg\b/g, 'kilos')
    .replace(/\bha\b/g, 'hectáreas')
    .replace(/(\d) mm\b/g, '$1 milímetros')
    .replace(/(\d) ml\b/g, '$1 mililitros')
    .replace(/ ?%/g, ' por ciento')
    .replace(/ · /g, ', ')
    .replace(/["“”]/g, '')
    .replace(/\n+/g, '. ')
    .replace(/([.:?!])\. /g, '$1 ')
    .trim();
}
