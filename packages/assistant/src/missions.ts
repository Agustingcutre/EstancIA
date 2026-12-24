import {
  addDays,
  AUTO_COUNT_NOTE,
  formatDate,
  gapText,
  isOpen,
  MISSION_LABELS,
  MISSION_STATE_LABELS,
  missionGap,
  missionState,
  studyText,
  type Mission,
  type Tool,
} from '@estancia/domain';
import type { AssistantContext } from './context.ts';
import type { Interpretation } from './interpret.ts';
import {
  ask,
  decline,
  herdName,
  operation,
  paddockName,
  PLANNED,
  QUESTION,
  SCHEDULE,
  when,
  type Said,
  type Slots,
} from './kit.ts';

const DRONE = /\b(dron|drones|drone|videos?|vuelos?|vision)\b/;
const MONEY = /\b(compr\w*|pag\w*|gast\w*|factur\w*|cost\w*|vend\w*|cuesta)\b/;
const COUNTED = /\b(cont(amos|e|aron|ado|adas|ados)|conteo)\b/;
const WEIGHT = /\b(pes(o|os|an|a|ar|aje)|kilos|kg)\b/;
const WHOLE = /\btodo el campo\b/;
const n = (v: number) => v.toLocaleString('es-AR');
const open = { screen: 'vision' as const };

export function detectMissions(said: Said): Tool | null {
  const { plain, raw, text } = said;
  if (!DRONE.test(plain) || MONEY.test(plain)) return null;
  // Lo que falta hacer es del calendario.
  if (SCHEDULE.test(plain) || PLANNED.test(plain) || said.isFuture()) return null;
  if (/\b(no|nunca|tampoco)( (lo|la|los|las|se))* (cont|vol|hic|grab|film|sub|carg)\w*/.test(plain))
    return null;
  const question = raw.includes('?') || QUESTION.test(plain);
  if (question)
    return /\b(cuando|proxim\w*|calendario|pendientes?|atrasad\w*|toca)\b/.test(plain)
      ? null
      : 'mission.query';
  if (COUNTED.test(plain) && /\b\d+\b/.test(text)) return 'mission.count';
  if (/\b(cont(a|ar|ame|alas|alos)|estim\w*)\b/.test(plain)) return 'mission.query';
  if (
    /\b(carg\w*|sub\w*|guard\w*|vol(amos|e|aron|o)|hicimos|hice|grab\w*|film\w*|cre\w*|nueva|mision|recorrida|recorrimos|registr\w*|agreg\w*)\b/.test(
      plain,
    )
  )
    return 'mission.create';
  return null;
}

const placeOf = (m: Pick<Mission, 'paddockId' | 'herdId'>, ctx: AssistantContext) =>
  [m.paddockId && paddockName(ctx, m.paddockId), m.herdId && herdName(ctx, m.herdId)]
    .filter(Boolean)
    .join(', ') || 'todo el campo';

function where(said: Said, s: Slots) {
  const [place] = said.paddocks();
  if (place) s.paddock = place.id;
  said.herd(s);
}
/** De lo más nuevo a lo más viejo, según lo que se dijo de lugar y fecha. */
const matching = (s: Slots, ctx: AssistantContext, whole = false) =>
  ctx.data.missions.filter(
    (m) =>
      (!s.date || m.flownOn === s.date) &&
      (!s.paddock || m.paddockId === s.paddock) &&
      (!s.herd || m.herdId === s.herd) &&
      (!whole || (!m.paddockId && !m.herdId)),
  );
const none = (s: Slots, ctx: AssistantContext) =>
  `No hay una misión de dron${s.paddock ? ` en ${paddockName(ctx, s.paddock)}` : s.herd ? ` de ${herdName(ctx, s.herd)}` : ` en ${ctx.farmName}`}${s.date ? ` del ${formatDate(s.date)}` : ''}`;

/** La voz anota el vuelo. El archivo lo elige la persona: no se finge que se subió. */
function create(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  said.date(s, 'mission.create');
  where(said, s);
  const whole = WHOLE.test(said.plain);
  if (whole) s.whole = '1';
  const flownOn = when(s, ctx);
  const [known] =
    s.paddock || s.herd || whole
      ? matching({ ...s, date: flownOn }, ctx, whole)
      : matching({ date: flownOn }, ctx);
  if (known)
    return {
      kind: 'answer',
      text: `La misión de ${placeOf(known, ctx)} del ${formatDate(flownOn)} ya está anotada. ${known.videos.some((v) => v.ready) ? 'Tiene el video subido y falta contar o revisar el conteo.' : 'Falta el video: abrí EstancIA Vision desde la web y elegí el archivo.'}`,
      open,
    };
  if (!s.paddock && !s.herd && !s.whole)
    throw ask('paddock', '¿Qué recorrió el dron?', [
      'Todo el campo',
      ...ctx.data.paddocks.map((p) => p.name),
    ]);
  if (WEIGHT.test(said.plain)) s.purpose = 'weight';
  const purpose = s.purpose === 'weight' ? 'weight' : 'count';
  // La recorrida agendada para esos días y ese lugar queda cumplida; se muestra antes de confirmar.
  const tasks = ctx.data.tasks.filter(
    (t) =>
      t.kind === 'drone_check' &&
      isOpen(t) &&
      (t.paddockId ?? undefined) === s.paddock &&
      t.dueOn <= addDays(flownOn, 7),
  );
  const task = tasks.length === 1 ? tasks[0] : undefined;
  return operation(
    {
      type: 'mission.create',
      payload: {
        missionId: ctx.newId(),
        farmId: ctx.data.farmId,
        purpose,
        flownOn,
        ...(s.paddock ? { paddockId: s.paddock } : {}),
        ...(s.herd ? { herdId: s.herd } : {}),
        ...(task ? { taskId: task.id } : {}),
      },
    },
    `Misión de dron en ${placeOf({ paddockId: s.paddock ?? null, herdId: s.herd ?? null }, ctx)}, ${formatDate(flownOn)}: ${MISSION_LABELS[purpose].toLowerCase()}`,
    [
      'Esto anota el vuelo. El video se elige después en EstancIA Vision, desde la web: todavía no subí ni analicé nada.',
      ...(purpose === 'weight' ? [studyText(ctx.data.weightStudy)] : []),
      ...(task ? [`Queda cumplida la tarea "${task.title}" del ${formatDate(task.dueOn)}.`] : []),
    ],
  );
}

function count(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  said.date(s, 'mission.count');
  where(said, s);
  said.heads(s);
  if (!s.heads || s.heads === 'all') {
    const m = new RegExp(`${COUNTED.source} (?:unas )?(\\d+)\\b`).exec(said.text);
    if (m) s.heads = m.at(-1)!;
    else throw ask('heads', '¿Cuántas cabezas contaron?');
  }
  const [m] = matching(s, ctx);
  if (!m)
    throw decline(
      `${none(s, ctx)}, así que no sé con qué comparar. Creala primero: decime, por ejemplo, "volamos el dron hoy en el potrero 7". No guardé nada.`,
    );
  const ready = m.videos.filter((v) => v.ready);
  if (/\bvideos?\b/.test(said.plain) && ready.length === 0)
    throw decline(
      `La misión de ${placeOf(m, ctx)} del ${formatDate(m.flownOn)} todavía no tiene un video subido. Si contaron en el terreno, decímelo sin nombrar el video. No guardé nada.`,
    );
  const heads = Number(s.heads);
  const gap = m.stock === null ? null : heads - m.stock;
  return operation(
    {
      type: 'mission.count',
      payload: {
        missionId: m.id,
        heads,
        ...(ready.length === 1 ? { videoId: ready[0]!.id } : {}),
      },
    },
    `Conteo de ${n(heads)} cabezas en ${placeOf(m, ctx)}, vuelo del ${formatDate(m.flownOn)}${gap === null ? '' : `. ${gapText(gap)} de ese día (${n(m.stock!)})`}`,
    [
      'No cambia el stock: queda como diferencia para revisar.',
      ...(ready.length === 0 ? ['Queda como contado en el terreno, sin video.'] : []),
    ],
  );
}

function query(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  said.date(s, 'mission.query');
  where(said, s);
  const say = (text: string): Interpretation => ({ kind: 'answer', text, open });
  const list = matching(s, ctx);
  if (WEIGHT.test(said.plain)) return say(weights(list, ctx));
  const [m] = list;
  if (!m) return say(`${none(s, ctx)}. ${AUTO_COUNT_NOTE}`);
  const name = `${placeOf(m, ctx)}, vuelo del ${formatDate(m.flownOn)}`;
  const last = m.counts[0];
  const more = list.length > 1 ? ` Hay ${list.length - 1} más en EstancIA Vision.` : '';
  if (!last)
    return say(
      `En ${name}, todavía no hay un conteo: ${MISSION_STATE_LABELS[missionState(m)].toLowerCase()}. ${AUTO_COUNT_NOTE}${more}`,
    );
  const gap = missionGap(m);
  return say(
    `En ${name}, ${last.by || 'una persona'} contó ${n(last.heads)} cabezas ${last.auto ? `revisando las ${n(last.auto.proposed)} que propuso el conteo automático` : last.videoId ? 'mirando el video' : 'en el terreno'}. ${
      gap === null
        ? 'La comparación con el stock aparece cuando haya señal.'
        : `Según los movimientos, ese día había ${n(m.stock!)}: ${gap === 0 ? 'coincide' : gapText(gap)}. El stock no cambió.`
    }${more}`,
  );
}

/** Kilos del último vuelo con estimación, siempre con su margen y nunca mezclados con la balanza. */
function weights(list: readonly Mission[], ctx: AssistantContext) {
  const study = studyText(ctx.data.weightStudy);
  for (const m of list) {
    const got = m.measures.flatMap((x) => x.estimate ?? []);
    if (got.length === 0) continue;
    const mean = (f: (e: (typeof got)[number]) => number) =>
      n(Math.round(got.reduce((a, e) => a + f(e), 0) / got.length));
    return `En ${placeOf(m, ctx)}, vuelo del ${formatDate(m.flownOn)}, ${got.length === 1 ? 'el animal medido da' : `los ${n(got.length)} animales medidos promedian`} ${mean((e) => e.kilos)} kg estimados, entre ${mean((e) => e.low)} y ${mean((e) => e.high)}. No son una pesada. ${study}`;
  }
  return `No tengo kilos sacados de un video. ${study}`;
}

export const MISSION_TOOLS = {
  'mission.create': create,
  'mission.count': count,
  'mission.query': query,
};
