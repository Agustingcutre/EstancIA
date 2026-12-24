import {
  dryKilos,
  formatDate,
  formatQuantity,
  grazingState,
  isWholeUnit,
  lastPasture,
  mix,
  pastureLeft,
  pastureText,
  penResult,
  type PenLot,
  type Tool,
} from '@estancia/domain';
import type { AssistantContext } from './context.ts';
import type { Interpretation } from './interpret.ts';
import {
  ask,
  decline,
  kg,
  kilosSaid,
  operation,
  paddockName,
  pick,
  PLANNED,
  QUESTION,
  SCHEDULE,
  when,
  type Said,
  type Slots,
} from './kit.ts';

const answer = (text: string): Interpretation => ({ kind: 'answer', text });
const n = (v: number) => v.toLocaleString('es-AR');
const GAVE =
  /\b(dimos|di|dieron|repartimos|reparti|repartieron|suministramos|echamos|pusimos|tiramos|racionamos)\b/;
const FOOD =
  /\b(racion(es)?|rollos?|fardos?|bolson(es)?|silo|silaje|heno|alfalfa|maiz|alimento|comida)\b/;
const headsAt = (ctx: AssistantContext, paddockId: string) =>
  ctx.data.cattle.filter((c) => c.paddockId === paddockId).reduce((a, c) => a + c.heads, 0);

const PASTO = /\b(pasto|pastura|materia seca|disponibilidad)\b/;
const PER_HA = /\b(\d+(?:\.\d+)?) ?(?:kilos?|kg)\b.*\b(?:por|la|cada) (?:hectarea|ha)\b/;

/** Pastoreo, alimento y encierres. Null: que lo mire el resto. */
export function detectPens(said: Said, ctx: AssistantContext): Tool | null {
  const { plain, raw, text } = said;
  const question = raw.includes('?') || QUESTION.test(plain);
  if (PASTO.test(plain) && !GAVE.test(plain)) {
    if (question) return 'pasture.query';
    if (!SCHEDULE.test(plain) || /\banot\w+/.test(plain))
      if (PER_HA.test(text)) return 'pasture.measure';
  }
  if (question) {
    if (
      !/\b(rotacion|calendario|cuando)\b/.test(plain) &&
      (/\b(descans\w*|pastore\w*|potreros? (\w+ )?(libres?|vacios?|ocupad\w*))\b/.test(plain) ||
        (/\b(cuanto hace que|hace cuant[oa]s?)\b/.test(plain) && said.paddocks().length > 0))
    )
      return 'paddock.query';
    if (
      /\b(encierres?|conversion|comi(o|eron)|comen|come|racion(es)?)\b/.test(plain) &&
      !/\b(queda|stock|hay)\b/.test(plain)
    )
      return 'feed.query';
    return null;
  }
  if (/\b(crea\w*|arma\w*|agrega\w*|nueva|formul\w*) (una |la )?(nueva )?racion\b/.test(plain))
    return 'ration.create';
  if (/\b(cerr(amos|e|a|ar)|termin(amos|o)) (el |un )?encierre\b/.test(plain)) return 'pen.close';
  if (
    /\b(encerramos|encerre|encerraron)\b|\b(abri\w*|empez\w*|arranc\w*|inici\w*) (el |un )?encierre\b/.test(
      plain,
    )
  )
    return 'pen.open';
  if (
    /\b\d+ (?:dias? )?(?:de )?(?:pastoreo|descanso)\b/.test(text) ||
    /\b(es|como|sera) (un )?(corral|potrero de pastoreo)\b/.test(plain)
  )
    return said.paddocks().length > 0 ? 'paddock.configure' : null;
  if (SCHEDULE.test(plain) || PLANNED.test(plain)) return null;
  const food = FOOD.test(plain) || pick(text, ctx.items).length > 0;
  if (
    GAVE.test(plain) &&
    food &&
    (/\bracion(es)?\b|\bcorral\b/.test(plain) || said.paddocks().length > 0)
  )
    return 'feed.record';
  return null;
}

/** Potrero nombrado, o el único posible. Si hay varios, pregunta. */
function placeSaid(
  said: Said,
  s: Slots,
  ctx: AssistantContext,
  question: string,
  options: readonly { id: string; name: string }[],
) {
  const [place] = said.paddocks();
  if (place) s.paddock = place.id;
  if (!s.paddock && options.length === 1) s.paddock = options[0]!.id;
  if (!s.paddock)
    throw ask(
      'paddock',
      question,
      (options.length > 0 ? options : ctx.data.paddocks).map((p) => p.name),
    );
  return ctx.data.paddocks.find((p) => p.id === s.paddock)!;
}

function measure(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  said.date(s, 'pasture.measure');
  const place = placeSaid(
    said,
    s,
    ctx,
    '¿En qué potrero?',
    ctx.data.paddocks.filter((p) => p.use === 'pasture'),
  );
  if (place.use !== 'pasture') throw decline(`${place.name} es un corral. No guardé nada.`);
  const keep = /\bdej(?:ar|amos|ando|o|e|an) (?:unos )?(\d+(?:\.\d+)?)/.exec(said.text);
  const eat = /\bcom(?:en|e|iendo) (?:unos )?(\d+(?:\.\d+)?)/.exec(said.text);
  let rest = said.text;
  for (const m of [keep, eat]) if (m) rest = rest.replace(m[0], ' ');
  const has = /\b(\d+(?:\.\d+)?) ?(?:kilos?|kg)\b/.exec(rest);
  if (has) s.kg = has[1]!;
  if (!s.kg) throw ask('kg', '¿Cuántos kilos de materia seca por hectárea?');
  // Lo que se deja y lo que comen se repite de la medición anterior, y se muestra.
  const last = lastPasture(ctx.data.pastures, place.id);
  const keepKg = keep?.[1] ?? (last?.keepKgHa ? String(Number(last.keepKgHa)) : undefined);
  const intake = eat?.[1] ?? (last?.intakeKg ? String(Number(last.intakeKg)) : undefined);
  const { plain } = said;
  const method = /\ba ojo\b/.test(plain)
    ? ('eye' as const)
    : /\b(corte|cortamos|cortando)\b/.test(plain)
      ? ('cut' as const)
      : /\b(pasturometro|regla|plato)\b/.test(plain)
        ? ('meter' as const)
        : undefined;
  const measuredOn = when(s, ctx);
  const repeated = (!keep && keepKg) || (!eat && intake);
  return operation(
    {
      type: 'pasture.measure',
      payload: {
        paddockId: place.id,
        measuredOn,
        kgHa: s.kg,
        ...(keepKg ? { keepKgHa: keepKg } : {}),
        ...(intake ? { intakeKg: intake } : {}),
        ...(method ? { method } : {}),
      },
    },
    `Pasto en ${place.name}: ${n(Number(s.kg))} kg de materia seca por hectárea${keepKg ? `, dejando ${n(Number(keepKg))}` : ''}${intake ? `, con ${n(Number(intake))} kg por cabeza y día` : ''}, ${formatDate(measuredOn)}`,
    [
      ...(repeated ? ['Repetí lo que se deja o lo que comen de la medición anterior.'] : []),
      ...(!keepKg || !intake
        ? ['Para calcular los días falta decir cuánto se deja y cuánto come cada cabeza.']
        : []),
    ],
  );
}

function queryPasture(said: Said, _s: Slots, ctx: AssistantContext): Interpretation {
  const [place] = said.paddocks();
  const measured = ctx.data.paddocks.flatMap((p) => {
    if (p.use !== 'pasture' || (place && place.id !== p.id)) return [];
    const m = lastPasture(ctx.data.pastures, p.id);
    return m ? [{ p, m, heads: headsAt(ctx, p.id) }] : [];
  });
  if (measured.length === 0)
    return answer(
      `No hay mediciones de pasto${place ? ` en ${paddockName(ctx, place.id)}` : ''}. Decime por ejemplo "el potrero 7 tiene 1800 kilos de pasto por hectárea, dejamos 800 y comen 10 por día".`,
    );
  // Primero donde menos días quedan.
  const left = (x: (typeof measured)[number]) =>
    pastureLeft(x.m, x.p.areaHa, x.heads).days ?? Infinity;
  measured.sort((a, b) => (left(a) < left(b) ? -1 : left(a) > left(b) ? 1 : 0));
  return answer(
    `${measured
      .slice(0, 6)
      .map(
        ({ p, m, heads }) =>
          `${p.name}: ${pastureText(m, p.areaHa, heads).toLowerCase()}. Se midieron ${n(Number(m.kgHa))} kg por hectárea el ${formatDate(m.measuredOn)}`,
      )
      .join('. ')}. No cuento lo que creció desde entonces.`,
  );
}

function configure(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const place = placeSaid(said, s, ctx, '¿Qué potrero?', ctx.data.paddocks);
  const graze = /\b(\d+) (?:dias? )?(?:de )?pastoreo\b/.exec(said.text)?.[1];
  const rest = /\b(\d+) (?:dias? )?(?:de )?descanso\b/.exec(said.text)?.[1];
  const pen = !graze && !rest && /\b(es|como|sera) (un )?corral\b/.test(said.plain);
  const grazeDays = pen ? null : graze ? Number(graze) : place.grazeDays;
  const restDays = pen ? null : rest ? Number(rest) : place.restDays;
  for (const d of [grazeDays, restDays])
    if (d !== null && (d < 1 || d > 365)) throw decline('Los días tienen que estar entre 1 y 365.');
  const parts = [
    grazeDays && `${grazeDays} días de pastoreo`,
    restDays && `${restDays} días de descanso`,
  ].filter(Boolean);
  return operation(
    {
      type: 'paddock.configure',
      payload: { paddockId: place.id, use: pen ? 'pen' : 'pasture', grazeDays, restDays },
    },
    pen
      ? `Marcar ${place.name} como corral`
      : `${place.name}: ${parts.join(' y ') || 'potrero de pastoreo'}`,
  );
}

function queryPaddocks(said: Said, _s: Slots, ctx: AssistantContext): Interpretation {
  const [place] = said.paddocks();
  const one = (p: (typeof ctx.data.paddocks)[number]) => {
    const g = grazingState(p, ctx.today);
    if (g.status === 'unknown') return `${p.name} no tiene movimientos de hacienda registrados`;
    if (g.status === 'occupied')
      return `${p.name} tiene ${n(headsAt(ctx, p.id))} cabezas desde hace ${g.days} días${g.leaveOn ? `, para rotar el ${formatDate(g.leaveOn)}${g.overdue ? ', atrasado' : ''}` : ''}`;
    return `${p.name} descansa hace ${g.days} días${g.readyOn ? (g.ready ? ', ya cumplió el descanso' : `, cumple el descanso el ${formatDate(g.readyOn)}`) : ''}`;
  };
  if (place) return answer(`${one(ctx.data.paddocks.find((p) => p.id === place.id)!)}.`);
  const wanted = /\bocupad\w*\b/.test(said.plain) ? 'occupied' : 'resting';
  const list = ctx.data.paddocks.filter(
    (p) => p.use === 'pasture' && grazingState(p, ctx.today).status === wanted,
  );
  return answer(
    list.length === 0
      ? `No hay potreros ${wanted === 'resting' ? 'en descanso' : 'ocupados'} según los movimientos registrados.`
      : `${list.slice(0, 8).map(one).join('; ')}.`,
  );
}

function feed(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  said.date(s, 'feed.record');
  const rations = ctx.data.rations.filter((r) => r.active);
  const amount =
    /\b(\d+(?:\.\d+)?|una?) ?(kilos?|kg|toneladas?|tn|rollos?|fardos?|bolson(?:es)?)\b/.exec(
      said.text,
    );
  if (amount) {
    const many = /^u/.test(amount[1]!) ? '1' : amount[1]!;
    s.quantity = /^t/.test(amount[2]!) ? String(Math.round(Number(many) * 1e6) / 1e3) : many;
  } else if (said.asking === 'quantity') said.number('quantity', /\b(\d+(?:\.\d+)?)\b/, s);
  if (!s.food || said.asking === 'food') {
    const named = pick(said.text, rations);
    const items = pick(said.text, ctx.items, true);
    if (named.length === 1) s.food = `r:${named[0]!.id}`;
    else if (/\bracion(es)?\b/.test(said.plain)) {
      if (rations.length === 0)
        throw decline(
          'Todavía no hay raciones cargadas. Se arman en Pastoreo y corrales, con la fórmula de tu nutricionista. No guardé nada.',
        );
      if (rations.length === 1) s.food = `r:${rations[0]!.id}`;
    } else if (items.length === 1) s.food = `i:${items[0]!.id}`;
  }
  if (!s.food)
    throw ask(
      'food',
      '¿Qué se dio?',
      [...rations, ...ctx.items].map((x) => x.name),
    );
  const id = s.food.slice(2);
  const ration = s.food.startsWith('r:') ? rations.find((r) => r.id === id) : undefined;
  const item = ctx.items.find((i) => i.id === id);
  if (!ration && !item) throw decline('Ese alimento ya no está en el catálogo. No guardé nada.');
  const unit = ration ? 'kg' : item!.unit;
  if (amount) {
    const spoken = /^(k|t)/.test(amount[2]!) ? 'kg' : amount[2]!.replace(/(e?s)$/, '');
    if (spoken !== unit) {
      delete s.quantity;
      throw ask(
        'quantity',
        `${(ration ?? item!).name} se cuenta en ${unit === 'kg' ? 'kilos' : `${unit}s`}. ¿Cuántos fueron?`,
      );
    }
  }
  const place = placeSaid(
    said,
    s,
    ctx,
    '¿En qué corral o potrero?',
    ctx.data.paddocks.filter((p) => p.use === 'pen' && headsAt(ctx, p.id) > 0),
  );
  if (!s.quantity || !(Number(s.quantity) > 0))
    throw ask('quantity', unit === 'kg' ? '¿Cuántos kilos?' : `¿Cuántos ${unit}s?`);
  if (isWholeUnit(unit) && Number(s.quantity) % 1 !== 0)
    throw ask('quantity', `${item!.name} se cuenta en unidades enteras. ¿Cuántos?`);
  const occurredOn = when(s, ctx);
  const heads = headsAt(ctx, place.id);
  if (heads === 0 && occurredOn === ctx.today)
    throw decline(`En ${place.name} no hay hacienda registrada. No guardé nada.`);
  const parts = ration
    ? mix(ration, s.quantity)
    : [{ itemId: item!.id, quantity: s.quantity, dryMatter: null }];
  const have = (itemId: string, warehouseId: string) =>
    Number(
      ctx.data.stock.find((x) => x.itemId === itemId && x.warehouseId === warehouseId)?.quantity ??
        0,
    );
  const named = pick(said.text, ctx.warehouses);
  if (named.length === 1) s.warehouse = named[0]!.id;
  const enough = ctx.warehouses.filter((w) =>
    parts.every((p) => have(p.itemId, w.id) >= Number(p.quantity)),
  );
  const foodName = (itemId: string) => ctx.items.find((i) => i.id === itemId)?.name ?? 'alimento';
  if (s.warehouse ? !enough.some((w) => w.id === s.warehouse) : enough.length === 0) {
    const lines = parts.map((p) => {
      const total = ctx.warehouses
        .filter((w) => !s.warehouse || w.id === s.warehouse)
        .reduce((a, w) => a + have(p.itemId, w.id), 0);
      return `${foodName(p.itemId)}: hacen falta ${formatQuantity(p.quantity, unit)} y hay ${formatQuantity(total, unit)}`;
    });
    throw decline(
      `No alcanza el stock${s.warehouse ? ' de ese depósito' : ' en un mismo depósito'}. ${lines.join('; ')}. No guardé nada.`,
    );
  }
  if (!s.warehouse && enough.length > 1)
    throw ask(
      'warehouse',
      '¿De qué depósito salió?',
      enough.map((w) => w.name),
    );
  s.warehouse ??= enough[0]!.id;
  const from = ctx.warehouses.find((w) => w.id === s.warehouse)!.name;
  const dry = ration ? dryKilos(parts) : null;
  const today = occurredOn === ctx.today;
  return operation(
    {
      type: 'feed.record',
      payload: {
        paddockId: place.id,
        warehouseId: s.warehouse,
        occurredOn,
        quantity: s.quantity,
        ...(ration ? { rationId: ration.id } : { itemId: item!.id }),
      },
    },
    `Alimento en ${place.name}: ${ration ? `${kg(s.quantity)} de ración ${ration.name} (${parts.map((p) => `${kg(p.quantity)} de ${foodName(p.itemId)}`).join(' y ')})` : `${formatQuantity(s.quantity, unit)} de ${item!.name}`}, de ${from}, ${formatDate(occurredOn)}${today && unit === 'kg' ? `. Son ${kg(Math.round((Number(s.quantity) / heads) * 100) / 100)} por cabeza${dry ? `, ${kg(Math.round((Number(dry) / heads) * 100) / 100)} de materia seca` : ''}` : ''}`,
  );
}

function openPen(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  said.date(s, 'pen.open');
  kilosSaid(said, s);
  const taken = new Set(
    ctx.data.penLots.filter((l) => l.status === 'open').map((l) => l.paddockId),
  );
  const place = placeSaid(
    said,
    s,
    ctx,
    '¿En qué corral?',
    ctx.data.paddocks.filter((p) => p.use === 'pen' && !taken.has(p.id) && headsAt(ctx, p.id) > 0),
  );
  if (place.use !== 'pen')
    throw decline(
      `${place.name} no está marcado como corral. Decime "${place.name} es un corral" y después abrimos el encierre.`,
    );
  if (taken.has(place.id)) throw decline(`${place.name} ya tiene un encierre abierto.`);
  const heads = headsAt(ctx, place.id);
  if (heads === 0)
    throw decline(
      `En ${place.name} no hay hacienda registrada. Registrá primero el traslado o la entrada.`,
    );
  if (!s.kilos) throw ask('kilos', '¿Con cuántos kilos promedio entraron?');
  const startedOn = when(s, ctx);
  return operation(
    { type: 'pen.open', payload: { paddockId: place.id, startedOn, entryKg: s.kilos } },
    `Abrir encierre en ${place.name}: ${n(heads)} cabezas hoy en el corral, ${kg(s.kilos)} promedio de entrada, desde el ${formatDate(startedOn)}`,
  );
}
function closePen(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  said.date(s, 'pen.close');
  kilosSaid(said, s);
  const open = ctx.data.penLots.filter((l) => l.status === 'open');
  if (open.length === 0) throw decline(`No hay encierres abiertos en ${ctx.farmName}.`);
  const place = placeSaid(
    said,
    s,
    ctx,
    '¿Qué encierre cerramos?',
    open.map((l) => ({ id: l.paddockId, name: paddockName(ctx, l.paddockId) })),
  );
  const lot = open.find((l) => l.paddockId === place.id);
  if (!lot) throw decline(`${place.name} no tiene un encierre abierto.`);
  if (!s.kilos) throw ask('kilos', '¿Con cuántos kilos promedio salieron?');
  const endedOn = when(s, ctx);
  if (endedOn <= lot.startedOn)
    throw decline(`Ese encierre empezó el ${formatDate(lot.startedOn)}: el cierre va después.`);
  const r = penResult({ ...lot, exitKg: s.kilos, endedOn }, endedOn);
  return operation(
    { type: 'pen.close', payload: { lotId: lot.id, endedOn, exitKg: s.kilos } },
    `Cerrar el encierre de ${place.name}: ${r.days} días, de ${kg(lot.entryKg)} a ${kg(s.kilos)} promedio, ${n(r.dailyGain!)} kg por día, ${formatDate(endedOn)}`,
  );
}
const lotSentence = (l: PenLot, ctx: AssistantContext) => {
  const r = penResult(l, ctx.today);
  return [
    `${paddockName(ctx, l.paddockId)}: ${r.days} días de encierre`,
    l.status === 'open' && `${n(headsAt(ctx, l.paddockId))} cabezas`,
    `entraron con ${kg(l.entryKg)}`,
    l.exitKg && `salieron con ${kg(l.exitKg)}`,
    r.dailyGain !== null && `${n(r.dailyGain)} kg por día`,
    r.perHead !== null
      ? `comen ${kg(r.perHead)} por cabeza y día${r.dry ? ' de materia seca' : ''}`
      : l.fedKg === null && 'hay entregas sin kilos, así que no calculo el consumo',
    r.conversion !== null && `conversión ${n(r.conversion)}`,
  ]
    .filter(Boolean)
    .join(', ');
};
function queryFeed(said: Said, _s: Slots, ctx: AssistantContext): Interpretation {
  const [place] = said.paddocks();
  const lots = ctx.data.penLots.filter((l) => !place || l.paddockId === place.id);
  const open = lots.filter((l) => l.status === 'open');
  if (open.length > 0) return answer(`${open.map((l) => lotSentence(l, ctx)).join('; ')}.`);
  if (lots[0]) return answer(`Último encierre cerrado. ${lotSentence(lots[0], ctx)}.`);
  const last = ctx.data.feedings.find((f) => !place || f.paddockId === place.id);
  if (!last)
    return answer(
      `No hay encierres ni entregas de alimento registradas en ${place ? paddockName(ctx, place.id) : ctx.farmName}.`,
    );
  const name =
    ctx.data.rations.find((r) => r.id === last.rationId)?.name ??
    ctx.items.find((i) => i.id === last.itemId)?.name ??
    'alimento';
  return answer(
    `La última entrega en ${paddockName(ctx, last.paddockId)} fue de ${last.kilos ? kg(last.kilos) : n(Number(last.quantity))} de ${name} para ${n(last.heads)} cabezas, el ${formatDate(last.occurredOn)}.`,
  );
}

export const PEN_TOOLS = {
  'pasture.measure': measure,
  'pasture.query': queryPasture,
  'paddock.query': queryPaddocks,
  'paddock.configure': configure,
  'feed.record': feed,
  'feed.query': queryFeed,
  'ration.create': (): Interpretation => ({
    kind: 'declined',
    text: 'La fórmula de una ración se carga en pantalla, en Pastoreo y corrales, para revisar cada porcentaje y quién la formuló. Después me decís "dimos 800 kilos de ración en el corral 1" y la descuento.',
  }),
  'pen.open': openPen,
  'pen.close': closePen,
};
