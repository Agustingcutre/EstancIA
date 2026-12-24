import {
  CATEGORY_LABELS,
  CHUTE_LABELS,
  chuteSentence,
  findByCode,
  FINDING_LABELS,
  formatDate,
  isOpen,
  type Category,
  type Chute,
  type ChutePurpose,
  type Finding,
} from '@estancia/domain';
import type { AssistantContext } from './context.ts';
import type { Interpretation } from './interpret.ts';
import {
  asCategory,
  ask,
  decline,
  FIND_CATEGORY,
  herdName,
  kg,
  kilosSaid,
  operation,
  pick,
  QUESTION,
  type Said,
  type Slots,
} from './kit.ts';
import { digitize, normalize } from './text.ts';

type ChuteTool = 'chute.open' | 'chute.record' | 'chute.identify' | 'chute.close' | 'chute.query';

/** Un número de caravana dicho: "A12", "1234", o los 15 dígitos dictados de a uno. */
const CODE = '(?:\\d(?: ?\\d){14}|[a-z]{0,4}-?\\d[a-z0-9-]{0,14})';
const openChute = (ctx: AssistantContext) => ctx.data.chutes.find((c) => c.status === 'open');

function codeSaid(plain: string, asking?: string): string | undefined {
  const text = digitize(plain);
  const named = new RegExp(
    `\\b(?:caravana|chip|electronica|eid)(?: (?:numero|nro|n))? (${CODE}|[a-z]+)\\b`,
  ).exec(text);
  const lead = new RegExp(`^(?:(?:paso|va|sigue|ahora) )?(?:la |el )?(${CODE})\\b`).exec(text);
  const raw = named?.[1] ?? lead?.[1] ?? (asking === 'code' ? text : undefined);
  return raw?.replace(/\s/g, '').toUpperCase();
}
const FINDING = /\b(prenada|vacia)\b/;

/** Con una manga abierta, "caravana A12, 312 kilos" es una pasada de esa manga. */
export function detectChute(plain: string, raw: string, ctx: AssistantContext): ChuteTool | null {
  const question = raw.includes('?') || QUESTION.test(plain);
  const named = /\bmanga\b/.test(plain);
  const current = openChute(ctx);
  if (question) {
    if (named || (current && /\b(pasaron|van pasando|pasamos)\b/.test(plain))) return 'chute.query';
    if (current && /\bpromedio\b/.test(plain)) return 'chute.query';
    return null;
  }
  if (named && /\b(cerra\w*|cierra|termin\w*|finaliz\w*|listo)\b/.test(plain)) return 'chute.close';
  if (
    named &&
    /\b(abri\w*|abre|empez\w*|empieza|arranc\w*|inici\w*|nueva|vamos a|prepar\w*)\b/.test(plain)
  )
    return 'chute.open';
  const waiting = ctx.data.chutes.flatMap((c) => c.entries).filter((e) => e.animalId === null);
  if (
    waiting.some((e) => new RegExp(`\\b${normalize(e.code)}\\b`).test(plain)) &&
    /\b(es|era|identific\w*)\b/.test(plain)
  )
    return 'chute.identify';
  if (!current || /\b(corregi\w*|agend\w*|muri\w*|vend\w*|estaba mal)\b/.test(plain)) return null;
  const text = digitize(plain);
  if (/\b(caravana|chip|electronica|eid)\b/.test(plain)) return 'chute.record';
  // Sin decir "caravana" tiene que ser un número seguido del peso, el tacto o el aparte.
  return new RegExp(
    `^(?:(?:paso|va|sigue|ahora) )?(?:la |el )?${CODE} (?:(?:peso|pesa|da|dio|con) )?(?:\\d{2,4}(?:\\.\\d+)?(?: ?(?:kilos?|kg))?$|\\d+(?:\\.\\d+)? ?(?:kilos?|kg)\\b|prenada|vacia|al? (?:el )?rodeo)`,
  ).test(text)
    ? 'chute.record'
    : null;
}

const PURPOSES: readonly (readonly [RegExp, ChutePurpose])[] = [
  [/\b(pes(ar|ada|amos)|peso)\b/, 'weighing'],
  [/\b(tacto|tactar)\b/, 'pregnancy'],
  [/\b(vacun\w*|desparasit\w*|sanidad|curar)\b/, 'health'],
  [/\b(apart\w*|clasific\w*|separar)\b/, 'sorting'],
];

function open(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const current = openChute(ctx);
  if (current && !s.sessionId)
    throw decline(
      `Ya hay una manga abierta (${CHUTE_LABELS[current.purpose].toLowerCase()} del ${formatDate(current.occurredOn)}). Decime "cerrá la manga" o seguí con esa.`,
    );
  said.herd(s);
  const [place] = said.paddocks();
  if (place) s.paddock = place.id;
  s.purpose ||= PURPOSES.find(([re]) => re.test(said.plain))?.[1] ?? '';
  if (!s.purpose)
    throw ask('purpose', '¿Para qué es la manga?', ['Pesar', 'Vacunar', 'Tacto', 'Apartar']);
  const purpose = s.purpose as ChutePurpose;
  const task =
    purpose === 'weighing'
      ? ctx.data.tasks.find(
          (t) =>
            isOpen(t) &&
            t.kind === 'weighing' &&
            t.dueOn <= ctx.today &&
            (!s.herd || !t.herdId || t.herdId === s.herd),
        )
      : undefined;
  return operation(
    {
      type: 'chute.open',
      payload: {
        sessionId: ctx.newId(),
        farmId: ctx.data.farmId,
        purpose,
        occurredOn: ctx.today,
        ...(s.herd ? { herdId: s.herd } : {}),
        ...(s.paddock ? { paddockId: s.paddock } : {}),
        ...(task ? { taskId: task.id } : {}),
      },
    },
    `Abrir una manga: ${CHUTE_LABELS[purpose].toLowerCase()}${s.herd ? ` de ${herdName(ctx, s.herd)}` : ''}, ${formatDate(ctx.today)}`,
    ['Después decime cada caravana con su peso, por ejemplo "A12, 312 kilos".'],
  );
}

function record(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const chute = openChute(ctx);
  if (!chute) throw decline('No hay una manga abierta. Decime "abrí una manga para pesar".');
  const code = said.asking === 'kilos' ? undefined : codeSaid(said.plain, said.asking);
  if (code) s.code = code;
  kilosSaid(said, s);
  if (!s.kilos && s.code && said.asking !== 'code') {
    // "A12 312": lo que sigue a la caravana es el peso.
    const after = new RegExp(`^.*?\\b${s.code.toLowerCase()} (?:\\w+ )?(\\d{2,4}(?:\\.\\d+)?)$`);
    const m = after.exec(said.text);
    if (m) s.kilos = m[1]!;
  }
  if (/\b(sin pesar|no la pese|no lo pese|sin peso)\b/.test(said.plain)) s.skip = 'yes';
  const f = FINDING.exec(said.plain)?.[1];
  if (f) s.finding = f === 'vacia' ? 'empty' : 'pregnant';
  if (/\b(rodeo|apart\w*|pasa)\b/.test(said.plain)) {
    const to = pick(said.text, ctx.data.herds);
    if (to.length === 1) s.to = to[0]!.id;
  }
  if (!s.code) throw ask('code', '¿Qué caravana es?');
  if (!/^([A-Z0-9-]{1,20})$/.test(s.code))
    throw ask('code', 'No entendí la caravana. Decila con letras y números.');
  if (/^\d{16,}$/.test(s.code)) throw ask('code', 'La electrónica tiene 15 dígitos. ¿Cuál es?');
  if (chute.purpose === 'weighing' && !s.kilos && !s.skip)
    throw ask('kilos', `¿Cuánto pesó la ${s.code}?`, ['Sin pesar']);
  const animal = findByCode(ctx.data.animals, ctx.data.farmId, s.code);
  const passed = chute.entries.find((e) => (animal ? e.animalId === animal.id : e.code === s.code));
  if (passed)
    throw decline(
      `La ${s.code} ya pasó por esta manga${passed.kilos ? ` con ${kg(passed.kilos)}` : ''}. No guardé nada.`,
    );
  if (s.to && !animal)
    throw decline(
      `No tengo registrada la ${s.code}: para apartarla primero hay que identificarla.`,
    );
  if (animal && s.to === animal.herdId) delete s.to;
  const notices: string[] = [];
  if (!animal)
    notices.push('Esa caravana no está registrada: la guardo para identificarla después.');
  const last = animal && ctx.data.weights.find((w) => w.animalId === animal.id);
  if (last && s.kilos) {
    const change = Number(s.kilos) / Number(last.kilos) - 1;
    notices.push(
      `La anterior fue ${kg(last.kilos)}, el ${formatDate(last.occurredOn)}${Math.abs(change) > 0.3 ? '. Es mucha diferencia: revisá el número' : ''}.`,
    );
  }
  const parts = [
    s.kilos ? kg(s.kilos) : '',
    s.finding ? FINDING_LABELS[s.finding as Finding].toLowerCase() : '',
    s.to ? `pasa a ${herdName(ctx, s.to)}` : '',
  ].filter(Boolean);
  return operation(
    {
      type: 'chute.record',
      payload: {
        sessionId: chute.id,
        code: s.code,
        ...(s.kilos ? { kilos: s.kilos } : {}),
        ...(s.finding ? { finding: s.finding as Finding } : {}),
        ...(s.to ? { toHerdId: s.to } : {}),
      },
    },
    `Caravana ${s.code}${parts.length > 0 ? `: ${parts.join(', ')}` : ', sin datos'}`,
    notices,
  );
}

function identify(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const waiting = ctx.data.chutes.flatMap((c) => c.entries).filter((e) => e.animalId === null);
  if (!s.entry) {
    const entry = waiting.find((e) => new RegExp(`\\b${normalize(e.code)}\\b`).test(said.plain));
    if (!entry) throw decline('No encontré esa caravana entre las que faltan identificar.');
    s.entry = entry.id;
  }
  const entry = waiting.find((e) => e.id === s.entry);
  if (!entry) throw decline('Esa caravana ya está identificada.');
  const other = new RegExp(
    `\\b(?:es|era) (?:en realidad )?(?:la |el )?(?:caravana )?(${CODE})\\b`,
  ).exec(said.text)?.[1];
  if (other) {
    const animal = findByCode(ctx.data.animals, ctx.data.farmId, other.replace(/\s/g, ''));
    if (!animal) throw decline(`Tampoco tengo registrada la ${other.toUpperCase()}.`);
    return operation(
      { type: 'chute.identify', payload: { entryId: entry.id, animalId: animal.id } },
      `La caravana leída como ${entry.code} es la ${animal.visualTag ?? animal.eid}${entry.kilos ? `, con ${kg(entry.kilos)}` : ''}`,
    );
  }
  const c = FIND_CATEGORY.exec(said.text);
  if (c) s.category = asCategory(c[1]!)!;
  said.herd(s);
  if (!s.category)
    throw ask('category', `¿Qué categoría es la ${entry.code}?`, [
      ...new Set(ctx.data.cattle.map((x) => CATEGORY_LABELS[x.category].one)),
    ]);
  const herds = [
    ...new Set(ctx.data.cattle.filter((x) => x.category === s.category).map((x) => x.herdId)),
  ];
  if (herds.length === 1) s.herd ??= herds[0]!;
  if (!s.herd)
    throw ask(
      'herd',
      '¿De qué rodeo es?',
      herds.map((h) => herdName(ctx, h)),
    );
  const category = s.category as Category;
  return operation(
    { type: 'chute.identify', payload: { entryId: entry.id, herdId: s.herd, category } },
    `La caravana ${entry.code} es una de las cabezas de ${herdName(ctx, s.herd)}: ${CATEGORY_LABELS[category].one}${entry.kilos ? `, con ${kg(entry.kilos)}` : ''}`,
  );
}

const label = (c: Chute) =>
  `${CHUTE_LABELS[c.purpose]} del ${formatDate(c.occurredOn)}${c.status === 'open' ? ' (abierta)' : ''}`;

function close(_said: Said, _s: Slots, ctx: AssistantContext): Interpretation {
  const chute = openChute(ctx);
  if (!chute) throw decline('No hay ninguna manga abierta.');
  const unknown = chute.entries.filter((e) => e.animalId === null).length;
  return operation(
    { type: 'chute.close', payload: { sessionId: chute.id } },
    `Cerrar la manga (${CHUTE_LABELS[chute.purpose].toLowerCase()}). ${chuteSentence(chute.entries)}`,
    unknown > 0 ? ['Las que faltan identificar las podés resolver después.'] : [],
  );
}

function query(_said: Said, _s: Slots, ctx: AssistantContext): Interpretation {
  const chute = openChute(ctx) ?? ctx.data.chutes[0];
  if (!chute) return { kind: 'answer', text: `No hay mangas registradas en ${ctx.farmName}.` };
  return { kind: 'answer', text: `${label(chute)}. ${chuteSentence(chute.entries)}.` };
}

export const CHUTE_TOOLS = {
  'chute.open': open,
  'chute.record': record,
  'chute.identify': identify,
  'chute.close': close,
  'chute.query': query,
};
