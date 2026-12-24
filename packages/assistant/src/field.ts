import {
  addDays,
  campaignAt,
  CROP_LABELS,
  cropStage,
  cropYield,
  dryPaddocks,
  formatDate,
  formatHa,
  formatMeter,
  formatMm,
  formatQuantity,
  isInfra,
  isWholeUnit,
  MACHINE_LABELS,
  MACHINE_STATUS_LABELS,
  planRemaining,
  rainByDay,
  rainTotal,
  relativeDay,
  STAGE_LABELS,
  times,
  WORK_LABELS,
  type Crop,
  type CropLot,
  type Item,
  type Machine,
  type MachineKind,
  type Meter,
  type Tool,
  type WorkKind,
} from '@estancia/domain';
import type { AssistantContext } from './context.ts';
import { extractFuture } from './dates.ts';
import type { Interpretation } from './interpret.ts';
import {
  ask,
  decline,
  operation,
  paddockName,
  pick,
  PLANNED,
  QUESTION,
  SCHEDULE,
  type Said,
  type Slots,
  when,
} from './kit.ts';
import { places } from './storage.ts';
import { normalize } from './text.ts';

const answer = (text: string): Interpretation => ({ kind: 'answer', text });
const RAIN = /\b(llovio|llovieron|llueve|lluvias?|milimetros|mm)\b/;
const MACHINE_WORDS: readonly (readonly [RegExp, MachineKind])[] = [
  [/\btractor(es)?\b/, 'tractor'],
  [/\bcosechadoras?\b/, 'harvester'],
  [/\b(pulverizadoras?|mosquito)\b/, 'sprayer'],
  [/\bsembradoras?\b/, 'seeder'],
  [/\b(camionetas?|camion(es)?|cuatriciclo|vehiculos?|auto)\b/, 'vehicle'],
  [/\b(molinos?|bombas?|aguadas?|bebederos?|tanques? australianos?)\b/, 'water'],
  [/\b(alambrados?|alambres?|electrico|boyeros?|tranqueras?)\b/, 'fence'],
  [/\b(mangas?|bretes?|cargadores?|corrales)\b/, 'facility'],
  [/\b(mixer|enrolladora|desmalezadora|rastra|implemento|acoplado)\b/, 'implement'],
];
const CROP_WORDS: readonly (readonly [RegExp, Crop])[] = [
  [/\bsoja\b/, 'soja'],
  [/\bmaiz\b/, 'maiz'],
  [/\btrigo\b/, 'trigo'],
  [/\bgirasol\b/, 'girasol'],
  [/\bsorgo\b/, 'sorgo'],
  [/\bcebada\b/, 'cebada'],
  [/\bavena\b/, 'avena'],
  [/\bcenteno\b/, 'centeno'],
  [/\bra(i|y)gras\b/, 'raigras'],
  [/\balfalfa\b/, 'alfalfa'],
  [/\bpasturas?\b/, 'pastura'],
  [/\bmoha\b/, 'moha'],
];
const WORK_WORDS: readonly (readonly [RegExp, WorkKind])[] = [
  [/\b(sembr\w*|siembra)\b(?!dora)/, 'sowing'],
  [/\b(cosech(amos|aron|e|ar|a|as)|trill\w*)\b/, 'harvest'],
  [/\b(pulveriz(amos|aron|e|ar|acion)|fumig\w*)\b/, 'spraying'],
  [/\b(fertiliz(amos|aron|e|ar|acion))\b/, 'fertilizing'],
  [/\b(aramos|araron|arar|disque\w*|laboreo|rastr(eamos|ear)|pasamos la rastra)\b/, 'tillage'],
  [/\b(enroll(amos|aron|ar|ado)|hicimos (los )?rollos)\b/, 'baling'],
];
/** Labores ya hechas, dichas en pasado. "Sembramos alfalfa" no es una carga de forraje. */
export const WORKED =
  /\b(sembr(amos|aron|e)|cosech(amos|aron|e)|trillamos|pulveriz(amos|aron|e)|fumig(amos|aron|ue)|fertiliz(amos|aron|e)|aramos|araron|disqueamos|rastreamos|pasamos la rastra|enroll(amos|aron)|hicimos (los )?rollos)\b/;
const SUPPLY_WORD =
  /\b(gasoil|gas oil|nafta|combustible|repuestos?|glifosato|herbicidas?|fertilizantes?|semillas?|agroquimicos?|urea)\b/;
const RECEIVED =
  /\b(llegaron|llego|entraron|entro|ingres\w*|recibimos|recibi|agrega\w*|suma\w*|guardamos|trajeron|trajimos)\b/;
const USED = /\b(usamos|use|usaron|gastamos|gasto|gaste|consumimos|sacamos|saque|pusimos|puse)\b/;
const LOADED = /\b(carg(amos|ue|aron|a|ale|uen))\b/;
const EVERY = /\bcada (\d+|un|una)? ?(horas?|hs|kilometros|km|dias?|semanas?|mes(?:es)?|anos?)\b/;
const SERVICE =
  /\b(hicimos|hice|hicieron|cambiamos|cambie|cambiaron|engras(amos|e|aron)|arregl(amos|e|aron)|arreglo|repar(amos|e|aron)|se hizo|service hecho)\b/;
const BROKEN =
  /\b(se (rompio|corto|cayo|rajo|pincho)|sin agua|no (sube|tira|saca|larga) agua|esta (cortad|caid)[oa]|esta rot[oa]|rompimos|no (arranca|anda|funciona)|fuera de servicio)\b/;
const FIXED = /\b(ya (anda|funciona|arranca)|volvio a (andar|funcionar)|quedo andando)\b/;
const INFRA_WORD =
  /\b(molinos?|aguadas?|bebederos?|alambrados?|tranqueras?|instalaciones|infraestructura)\b/;
const THIRST = /\b(sin agua|falta agua|se quedo sin agua)\b/;
const SWAPPED =
  /\b(cambi\w+|pus(imos|e|ieron)|coloc\w+|reemplaz\w+)\b.*\b(horometro|cuentakilometros|medidor)\b|\b(horometro|cuentakilometros|medidor) nuevo\b/;
const RETIRED = /\b(de baja)\b/;
const DISTANCE = /\b(\d+(?:\.\d)?) ?(?:horas?|hs|h|kilometros|km)\b/;

export const cropIn = (t: string) => CROP_WORDS.find(([re]) => re.test(t))?.[1];
const workIn = (t: string) => WORK_WORDS.find(([re]) => re.test(t))?.[1];
const kindOf = (t: string) => MACHINE_WORDS.find(([re]) => re.test(t))?.[1];
/** Máquinas nombradas: por su nombre, o por lo que son si no se dijo cuál. */
function machinesSaid(text: string, ctx: AssistantContext): Machine[] {
  const list = ctx.data.machines.filter((m) => m.status !== 'retired');
  const named = pick(text, list);
  if (named.length > 0) return named;
  const kind = kindOf(text);
  return kind ? list.filter((m) => m.kind === kind) : [];
}
const suppliesSaid = (text: string, ctx: AssistantContext) => {
  const full = pick(text, ctx.data.supplies);
  if (full.length > 0) return full;
  const loose = pick(text, ctx.data.supplies, true);
  if (loose.length > 0) return loose;
  return /\bcombustible\b/.test(text) ? ctx.data.supplies.filter((i) => i.kind === 'fuel') : [];
};
/** Lotes con cultivo que coinciden con lo dicho; los más nuevos primero. */
function cropsSaid(said: Pick<Said, 'text' | 'paddocks'>, ctx: AssistantContext): CropLot[] {
  const crop = cropIn(said.text);
  const places = said.paddocks().map((p) => p.id);
  if (!crop && places.length === 0) return [];
  const start = (c: CropLot) =>
    ctx.data.campaigns.find((x) => x.id === c.campaignId)?.startsOn ?? '';
  return ctx.data.crops
    .filter(
      (c) => (!crop || c.crop === crop) && (places.length === 0 || places.includes(c.paddockId)),
    )
    .sort((a, b) => start(b).localeCompare(start(a)));
}

/** Lluvias, máquinas, insumos y labores. Null: que lo mire el resto. */
export function detectField(said: Said, ctx: AssistantContext): Tool | null {
  const { plain, raw, text } = said;
  const question = raw.includes('?') || QUESTION.test(plain);
  const cattle =
    /\b(vientres?|cabezas|hacienda|vacas?|vaquillonas?|terner\w+|novill\w+|toros?|prenad\w*|rodeo)\b/.test(
      plain,
    );
  const machines = machinesSaid(text, ctx);
  const supply = SUPPLY_WORD.test(plain) || pick(text, ctx.data.supplies).length > 0;
  if (question && THIRST.test(plain)) return 'machine.query';
  if (question) {
    if (cattle) return null;
    if (RAIN.test(plain)) return 'rain.query';
    if (/\b(maquinas?|maquinaria)\b/.test(plain) && !/\bcuando\b/.test(plain))
      return 'machine.query';
    if (
      INFRA_WORD.test(plain) &&
      /\b(como|estan?|and(a|an)|funciona\w*|rot[oa]s?|hay)\b/.test(plain)
    )
      return 'machine.query';
    if (
      machines.length > 0 &&
      /\b(horas?|kilometros|km|gast\w*|consum\w*|usamos|uso|como esta|rot[oa]|aceite|service|mantenimiento|toca)\b/.test(
        plain,
      )
    )
      return 'machine.query';
    if (supply) return 'supply.query';
    if (
      /\b(cosech(amos|aron|e)|sembr(amos|aron|e|ad[oa]s?)|rindio|rinde|rindes|cultivos?|campana|implantad\w*)\b/.test(
        plain,
      ) ||
      (cropIn(plain) && /\b(hectareas?|ha|como (viene|esta|va))\b/.test(plain))
    )
      return 'crop.query';
    return null;
  }
  if (RAIN.test(plain) || (/\bcayeron\b/.test(plain) && /\b(mm|milimetros|agua)\b/.test(plain)))
    return SCHEDULE.test(plain) && !/\banot\w*|\bregistr\w*/.test(plain) ? null : 'rain.record';
  const every = EVERY.exec(text);
  if (every && SCHEDULE.test(plain) && (machines.length > 0 || /^(h|k)/.test(every[2]!)))
    // "Para el 15, cada 3 meses" ya trae su fecha: es una tarea que se repite.
    if (extractFuture(text.replace(EVERY, ' '), ctx.today).kind === 'none') return 'machine.plan';
  if (/\b(crea\w*|agrega\w*|nueva|empeza\w*|abri\w*) (la )?(nueva )?campana\b/.test(plain))
    return 'campaign.create';
  if (WORKED.test(plain)) return 'work.record';
  if (workIn(plain) && (SCHEDULE.test(plain) || PLANNED.test(plain)))
    return cropsSaid(said, ctx).length > 0 ? 'work.plan' : null;
  if (cattle) return null;
  if (
    cropIn(plain) &&
    /\b(\d+(\.\d+)?) ?(hectareas?|ha)\b/.test(text) &&
    !RECEIVED.test(plain.replace(/\b(agrega|suma)\w*/, ''))
  )
    return 'crop.create';
  if (/\b(sac(a|ar|ame)|quit\w*|elimin\w*) (el )?(plan|mantenimiento|service)\b/.test(plain))
    return 'machine.unplan';
  // "Se rompió el molino, hay que arreglarlo mañana": cuenta la rotura y para cuándo el arreglo.
  if (machines.length > 0 && BROKEN.test(plain) && !SCHEDULE.test(plain)) return 'machine.status';
  if (SCHEDULE.test(plain) || PLANNED.test(plain)) return null;
  if (supply && (RECEIVED.test(plain) || USED.test(plain) || LOADED.test(plain))) {
    if (RECEIVED.test(plain)) return 'supply.receive';
    if (USED.test(plain) || machines.length > 0) return 'supply.consume';
    return /\b(al|en el|en la|a la) (galpon|deposito|tanque|tinglado|cisterna)\b/.test(plain)
      ? 'supply.receive'
      : 'supply.consume';
  }
  if (
    /\b(agrega\w*|registra\w*|crea\w*|suma\w*|compramos) (un |una |el |la )?(nuev[oa] )?(maquina|tractor|cosechadora|pulverizadora|sembradora|camioneta|camion|molino|bomba|mixer|enrolladora|implemento|aguada|bebedero|tanque australiano|alambrado|tranquera|manga|brete|cargador)\b/.test(
      plain,
    )
  )
    return 'machine.create';
  if (machines.length === 0) return null;
  if (
    machines.every(isInfra) &&
    /\b(esta|queda|es|ubica\w*|pone(lo|la)?|mov(i|e|imos))\b.* (en|al|del?) /.test(plain) &&
    !BROKEN.test(plain) &&
    said.paddocks().length > 0
  )
    return 'machine.place';
  if (SWAPPED.test(plain)) return 'machine.swap';
  if (RETIRED.test(plain) || BROKEN.test(plain) || FIXED.test(plain)) return 'machine.status';
  if (SERVICE.test(plain)) return 'machine.service';
  if (DISTANCE.test(text) || /\b(horometro|cuentakilometros|marca)\b/.test(plain))
    return 'machine.meter';
  return null;
}

/* ---------------------------------------------- Lluvias ---------------------------------------------- */
const MONTHS =
  'enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre'.split(
    ' ',
  );
function recordRain(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  if (said.asking === 'more') {
    if (/\b(suma\w*|otra|si|aparte|mas)\b/.test(said.plain)) s.more = 'yes';
    else return { kind: 'declined', text: 'Queda la que ya estaba. No guardé nada nuevo.' };
  } else {
    said.date(s, 'rain.record');
    const text = said.text.replace(/\b(\d+) y medi[oa]\b/, '$1.5');
    const m =
      /\b(\d+(?:\.\d+)?) ?(?:mm|milimetros)\b/.exec(text) ??
      /\b(?:llovio|llovieron|cayeron|lluvia de)(?: unos| otros)? (\d+(?:\.\d+)?)\b/.exec(text) ??
      (said.asking === 'mm' ? /\b(\d+(?:\.\d+)?)\b/.exec(text) : null);
    if (m) s.mm = String(Math.round(Number(m[1]) * 10) / 10);
    if (/\b(otr[oa]s?|mas|de nuevo|ademas)\b/.test(said.plain)) s.more = 'yes';
    const [place] = said.paddocks();
    if (place) s.paddock = place.id;
  }
  if (!s.mm) throw ask('mm', '¿Cuántos milímetros fueron?');
  if (!(Number(s.mm) > 0) || Number(s.mm) > 500) {
    delete s.mm;
    throw ask('mm', 'Ese número no parece una lluvia de un día. ¿Cuántos milímetros fueron?');
  }
  const occurredOn = when(s, ctx);
  const where = s.paddock ? paddockName(ctx, s.paddock) : ctx.farmName;
  const before = ctx.data.rain
    .filter((r) => r.occurredOn === occurredOn && r.paddockId === (s.paddock ?? null))
    .reduce((n, r) => n + Number(r.mm), 0);
  if (before > 0 && !s.more)
    throw ask(
      'more',
      `El ${formatDate(occurredOn)} ya hay ${formatMm(before)} en ${where}. ¿Estos ${formatMm(s.mm)} se suman o es la misma lluvia?`,
      ['Se suman', 'Es la misma'],
    );
  return operation(
    {
      type: 'rain.record',
      payload: {
        farmId: ctx.data.farmId,
        occurredOn,
        mm: s.mm,
        ...(s.paddock ? { paddockId: s.paddock } : {}),
        ...(before > 0 ? { additional: true } : {}),
      },
    },
    `Lluvia: ${formatMm(s.mm)} en ${where}, ${formatDate(occurredOn)}${before > 0 ? `. Con lo ya cargado, ${formatMm(before + Number(s.mm))} ese día` : ''}`,
  );
}

/** Milímetros del período que se nombró. También completa respuestas de otros módulos. */
export function rainSentence(said: Said, ctx: AssistantContext): string {
  const { today } = ctx;
  const t = said.text;
  const [place] = said.paddocks();
  const days = rainByDay(ctx.data.rain, place?.id);
  const where = place ? paddockName(ctx, place.id) : ctx.farmName;
  const last = [...days].at(-1);
  if (!last) return `No hay lluvias registradas en ${where}.`;
  let [from, to, label] = [addDays(today, -29), today, 'en los últimos 30 días'];
  const month = MONTHS.findIndex((m) => new RegExp(`\\b${m}\\b`).test(t));
  const n = /\b(?:ultimos|ultimas) (\d+) (dias|semanas|meses)\b/.exec(t);
  const start = `${today.slice(0, 7)}-01`;
  if (n) {
    const count = Number(n[1]) * (n[2] === 'dias' ? 1 : n[2] === 'semanas' ? 7 : 30);
    [from, label] = [addDays(today, 1 - count), `en los últimos ${n[1]} ${n[2]}`];
  } else if (month >= 0) {
    const y = Number(today.slice(0, 4)) - (month + 1 > Number(today.slice(5, 7)) ? 1 : 0);
    const key = `${y}-${String(month + 1).padStart(2, '0')}`;
    [from, to, label] = [`${key}-01`, `${key}-31`, `en ${MONTHS[month]} de ${y}`];
  } else if (/\bmes pasado\b/.test(t)) {
    const key = addDays(start, -1).slice(0, 7);
    [from, to, label] = [`${key}-01`, `${key}-31`, 'el mes pasado'];
  } else if (/\bhoy\b/.test(t)) [from, label] = [today, 'hoy'];
  else if (/\bayer\b/.test(t)) [from, to, label] = [addDays(today, -1), addDays(today, -1), 'ayer'];
  else if (/\bsemana\b/.test(t)) [from, label] = [addDays(today, -6), 'en los últimos 7 días'];
  else if (/\bmes\b/.test(t)) [from, label] = [start, 'en lo que va del mes'];
  else if (/\bcampana\b/.test(t))
    [from, label] = [campaignAt(today).startsOn, `en la campaña ${campaignAt(today).name}`];
  else if (/\bano\b/.test(t))
    [from, label] = [`${today.slice(0, 4)}-01-01`, 'en lo que va del año'];
  const sum = rainTotal(days, from, to);
  const latest = ` La última registrada fue de ${formatMm(last[1])}, el ${formatDate(last[0])}.`;
  if (/\bcuando\b/.test(t)) return latest.trim();
  return sum.days === 0
    ? `No hay lluvias registradas ${label} en ${where}.${latest}`
    : `En ${where} llovieron ${formatMm(sum.mm)} ${label}, en ${sum.days} ${sum.days === 1 ? 'día' : 'días'}.${sum.days > 1 ? latest : ''}`;
}

/* ---------------------------------------------- Insumos ---------------------------------------------- */
const COST =
  /\b(?:costo |salio |por )?\d+(?:\.\d+)?(?: \d+)? ?(?:pesos|dolares|usd)\b|\$ ?\d+(?:\.\d+)?/g;
const costNotice = (text: string) =>
  text.search(COST) >= 0
    ? ['El costo no lo cargo desde el asistente: agregalo desde el formulario.']
    : [];
const UNIT = '(?:litros?|lts?|kilos?|kg|toneladas?|tn|bolsas?|unidades|ml|cc|bidones|dosis)';

const available = (ctx: AssistantContext, itemId: string, warehouseId: string) =>
  Number(
    ctx.data.stock.find((x) => x.itemId === itemId && x.warehouseId === warehouseId)?.quantity ?? 0,
  );
/** Depósito dicho; si no, el único posible. Para sacar, el único donde ese insumo está. */
function place(said: Said, s: Slots, ctx: AssistantContext, item: Item | null, entry: boolean) {
  const exact = pick(said.text, ctx.warehouses);
  // "Al tanque" alcanza si hay un solo depósito que se llame así.
  const named = exact.length > 0 ? exact : pick(said.text, ctx.warehouses, true);
  if (named.length === 1) s.warehouse = named[0]!.id;
  if (s.warehouse) return ctx.warehouses.find((w) => w.id === s.warehouse)!;
  if (ctx.warehouses.length === 0)
    throw decline(`${ctx.farmName} todavía no tiene depósitos. Creá uno desde Inventario.`);
  const some =
    entry || !item
      ? ctx.warehouses
      : ctx.warehouses.filter((w) => available(ctx, item.id, w.id) > 0);
  if (item && some.length === 0)
    throw decline(
      `No tengo ${item.name} en ningún depósito de ${ctx.farmName}. Cargá primero la entrada.`,
    );
  if (some.length > 1)
    throw ask(
      'warehouse',
      entry ? '¿En qué depósito quedó?' : '¿De qué depósito salió?',
      some.map((w) => w.name),
    );
  s.warehouse = some[0]!.id;
  return some[0]!;
}

function moveSupply(entry: boolean) {
  return (said: Said, s: Slots, ctx: AssistantContext): Interpretation => {
    said.date(s, entry ? 'supply.receive' : 'supply.consume');
    const text = said.text.replace(COST, ' ');
    if (ctx.data.supplies.length === 0)
      throw decline(
        'Todavía no hay combustibles, repuestos ni insumos agrícolas en el catálogo. Agregalos desde Inventario.',
      );
    const items = suppliesSaid(text, ctx);
    if (items.length === 1) s.item = items[0]!.id;
    const item = ctx.data.supplies.find((i) => i.id === s.item);
    if (!item)
      throw ask(
        'item',
        '¿Qué insumo es?',
        (items.length > 0 ? items : ctx.data.supplies).map((i) => i.name),
      );
    const m =
      new RegExp(`\\b(\\d+(?:\\.\\d+)?) ?(?:${UNIT})\\b`).exec(text) ??
      (said.asking === 'quantity' ? /\b(\d+(?:\.\d+)?)\b/.exec(text) : null) ??
      (said.asking ? null : /\b(\d+(?:\.\d+)?) (?!horas|hs|km)[a-z]/.exec(text));
    if (m) s.quantity = m[1]!;
    if (!s.quantity || !(Number(s.quantity) > 0))
      throw ask('quantity', `¿Qué cantidad de ${item.name}?`);
    if (isWholeUnit(item.unit) && Number(s.quantity) % 1 !== 0) {
      delete s.quantity;
      throw ask('quantity', `${item.name} se cuenta en unidades enteras. ¿Cuántas son?`);
    }
    if (!entry && item.kind !== 'agro_input') {
      const found = machinesSaid(said.text, ctx);
      if (found.length === 1) s.machine = found[0]!.id;
      else if (found.length > 1)
        throw ask(
          'machine',
          '¿En qué máquina?',
          found.map((x) => x.name),
        );
    }
    const depot = place(said, s, ctx, item, entry);
    const have = available(ctx, item.id, depot.id);
    if (!entry && have < Number(s.quantity)) {
      delete s.quantity;
      throw ask(
        'quantity',
        `En ${depot.name} hay ${formatQuantity(have, item.unit)} de ${item.name}: no alcanza. ¿Cuánto fue?`,
      );
    }
    const machine = ctx.data.machines.find((x) => x.id === s.machine);
    const occurredOn = when(s, ctx);
    const base = { warehouseId: depot.id, itemId: item.id, quantity: s.quantity, occurredOn };
    return operation(
      entry
        ? { type: 'supply.receive', payload: base }
        : {
            type: 'supply.consume',
            payload: { ...base, ...(machine ? { machineId: machine.id } : {}) },
          },
      `${entry ? 'Entrada' : 'Salida'} de ${formatQuantity(s.quantity, item.unit)} (${item.name}) ${entry ? 'en' : 'de'} ${depot.name}${machine ? ` para ${machine.name}` : ''}, ${formatDate(occurredOn)}`,
      costNotice(said.text),
    );
  };
}

function querySupply(said: Said, _s: Slots, ctx: AssistantContext): Interpretation {
  const items = suppliesSaid(said.text, ctx);
  const list = items.length > 0 ? items : SUPPLY_WORD.test(said.plain) ? [] : ctx.data.supplies;
  const lines = ctx.data.stock.flatMap((x) => {
    const item = list.find((i) => i.id === x.itemId);
    const depot = ctx.warehouses.find((w) => w.id === x.warehouseId);
    return item && depot
      ? [
          `${formatQuantity(x.quantity, item.unit)} de ${item.name} en ${depot.name}, último movimiento ${formatDate(x.lastMovementOn)}`,
        ]
      : [];
  });
  return answer(
    lines.length === 0
      ? `No hay movimientos registrados de eso en ${ctx.farmName}.`
      : `Según los movimientos registrados: ${lines.join('; ')}.`,
  );
}

/* --------------------------------------------- Maquinaria --------------------------------------------- */
function machineSaid(said: Said, s: Slots, ctx: AssistantContext): Machine {
  let found = machinesSaid(said.text, ctx);
  // "El molino del potrero 7": el lugar distingue a uno de otro.
  if (found.length > 1) {
    const at = said.paddocks().map((p) => p.id);
    const there = found.filter((m) => m.paddockId && at.includes(m.paddockId));
    if (there.length > 0) found = there;
  }
  if (found.length === 1) s.machine = found[0]!.id;
  const machine = ctx.data.machines.find((m) => m.id === s.machine);
  if (machine) return machine;
  const list = found.length > 0 ? found : ctx.data.machines.filter((m) => m.status !== 'retired');
  if (list.length === 0)
    throw decline(`${ctx.farmName} no tiene máquinas cargadas. Agregalas desde Maquinaria.`);
  throw ask(
    'machine',
    list.every(isInfra) ? '¿Cuál de estas?' : '¿Cuál máquina?',
    list.map((m) => m.name),
  );
}
const sentence = (raw: string) => {
  const t = raw.trim().replace(/[.\s]+$/, '');
  return `${t[0]!.toUpperCase()}${t.slice(1, 290)}`;
};
/** Un dato dicho no cabe siempre en el borrador: se guarda el comienzo. */
const keep = (raw: string) => sentence(raw).slice(0, 118);
function readingSaid(said: Said, s: Slots) {
  const m =
    DISTANCE.exec(said.text.replace(EVERY, ' ')) ??
    (said.asking === 'value' ? /\b(\d+(?:\.\d)?)\b/.exec(said.text) : null) ??
    /\b(?:marca|horometro|cuentakilometros)\b.*?\b(\d+(?:\.\d)?)\b/.exec(said.text);
  if (m) s.value = m[1]!;
}
/** El horómetro no retrocede: conviene avisar antes de confirmar. */
function checkValue(m: Machine, s: Slots, on: string) {
  if (m.reading && s.value && on >= m.reading.occurredOn && +s.value < +m.reading.value) {
    const said = s.value;
    delete s.value;
    throw ask(
      'value',
      `El ${formatDate(m.reading.occurredOn)} ${m.name} marcaba ${formatMeter(m.reading.value, m.meter)}: no puede marcar ${formatMeter(said, m.meter)} ahora. ¿Cuánto marca?`,
    );
  }
}

function createMachine(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  if (!s.name) {
    const m =
      /(?:agreg\S*|registr\S*|cre\S*|sum\S*|compramos)\s+(?:un |una |el |la )?(?:nuev[oa] )?(?:m[aá]quina:? )?(.+)$/i.exec(
        said.raw.trim(),
      );
    s.name = keep(
      (said.asking === 'name' ? said.raw : (m?.[1] ?? '')).split(/[,.]/)[0]! || ' ',
    ).trim();
  }
  if (s.name.length < 3) {
    delete s.name;
    throw ask('name', '¿Cómo la llaman?');
  }
  s.kind ||= kindOf(said.asking === 'name' ? normalize(s.name) : said.plain) ?? '';
  if (!s.kind) throw ask('kind', '¿Qué es?', Object.values(MACHINE_LABELS));
  const kind = s.kind as MachineKind;
  const infra = isInfra({ kind });
  if (infra && !s.paddock) {
    const [at] = said.paddocks();
    if (at) s.paddock = at.id;
  }
  if (infra) s.meter ||= 'none';
  const meter = /\bsin medidor\b/.test(said.plain)
    ? 'none'
    : /\b(horas?|horometro)\b/.test(said.plain)
      ? 'hours'
      : /\b(km|kilometros?)\b/.test(said.plain)
        ? 'km'
        : undefined;
  if (meter) s.meter = meter;
  if (!s.meter)
    throw ask('meter', `¿${s.name} se controla por horas o por kilómetros?`, [
      'Horas',
      'Kilómetros',
      'Sin medidor',
    ]);
  return operation(
    {
      type: 'machine.create',
      payload: {
        farmId: ctx.data.farmId,
        name: s.name,
        kind,
        meter: s.meter as Meter,
        ...(s.paddock ? { paddockId: s.paddock } : {}),
      },
    },
    `Agregar ${s.name} (${MACHINE_LABELS[kind].toLowerCase()}) a ${ctx.farmName}${s.paddock ? `, en ${paddockName(ctx, s.paddock)}` : ''}${infra ? '' : ', '}${infra && s.meter === 'none' ? '' : s.meter === 'none' ? 'sin medidor' : s.meter === 'hours' ? 'con control por horas' : 'con control por kilómetros'}`,
  );
}

function placeMachine(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const m = machineSaid(said, s, ctx);
  const at = said.paddocks().at(-1);
  if (at) s.paddock = at.id;
  if (!s.paddock)
    throw ask(
      'paddock',
      `¿En qué potrero está ${m.name}?`,
      ctx.data.paddocks.map((p) => p.name),
    );
  return operation(
    { type: 'machine.place', payload: { machineId: m.id, paddockId: s.paddock } },
    `${m.name} está en ${paddockName(ctx, s.paddock)}`,
  );
}

function machineStatus(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  if (said.asking === 'reason') s.reason = keep(said.raw);
  else {
    const by = extractFuture(said.text, ctx.today);
    if (by.kind === 'date' && by.date > ctx.today) s.date = by.date;
  }
  const m = machineSaid(said, s, ctx);
  if (!s.status) {
    s.status = RETIRED.test(said.plain) ? 'retired' : FIXED.test(said.plain) ? 'active' : 'broken';
    // Lo que se dijo es el motivo, con las palabras de la persona.
    if (s.status !== 'retired' && said.plain.split(' ').length > 4) s.reason ??= keep(said.raw);
  }
  const status = s.status as 'broken';
  if (m.status === status)
    throw decline(`${m.name} ya figura como "${MACHINE_STATUS_LABELS[status].toLowerCase()}".`);
  const fixBy = s.status === 'broken' ? s.date : undefined;
  const dry =
    s.status === 'broken' && m.paddockId
      ? dryPaddocks(
          ctx.data.machines.map((x) => (x.id === m.id ? { ...x, status: 'broken' as const } : x)),
          ctx.data.cattle.filter((c) => c.paddockId === m.paddockId),
        )
      : [];
  if (!s.reason || s.reason.length < 3)
    throw ask(
      'reason',
      s.status === 'retired' ? '¿Por qué se da de baja?' : `¿Qué pasó con ${m.name}?`,
      s.status === 'retired' ? ['Se vendió', 'Ya no se usa'] : [],
    );
  return operation(
    {
      type: 'machine.status',
      payload: { machineId: m.id, status, reason: s.reason, ...(fixBy ? { fixBy } : {}) },
    },
    `${m.name} pasa a "${MACHINE_STATUS_LABELS[status].toLowerCase()}". Motivo: ${s.reason}${fixBy ? `. Arreglo agendado para el ${formatDate(fixBy)}` : ''}`,
    s.status === 'retired'
      ? ['También se cancelan sus mantenimientos agendados.']
      : dry.map(
          (d) =>
            `En ${paddockName(ctx, d.paddockId)} hay ${d.heads} cabezas y no queda otra aguada cargada que ande.`,
        ),
  );
}

function meter(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  said.date(s, 'machine.meter');
  const m = machineSaid(said, s, ctx);
  if (m.meter === 'none') throw decline(`${m.name} no tiene horómetro ni cuentakilómetros.`);
  readingSaid(said, s);
  if (!s.value) throw ask('value', `¿Cuánto marca ${m.name}?`);
  const occurredOn = when(s, ctx);
  checkValue(m, s, occurredOn);
  return operation(
    { type: 'machine.meter', payload: { machineId: m.id, value: s.value, occurredOn } },
    `Lectura de ${m.name}: ${formatMeter(s.value, m.meter)}, ${formatDate(occurredOn)}`,
    m.reading
      ? [
          `La anterior fue ${formatMeter(m.reading.value, m.meter)}, el ${formatDate(m.reading.occurredOn)}.`,
        ]
      : [],
  );
}

/** Un medidor nuevo: hace falta en cuánto quedó el viejo para no perder el uso acumulado. */
function swap(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  said.date(s, 'machine.swap');
  const m = machineSaid(said, s, ctx);
  if (m.meter === 'none') throw decline(`${m.name} no tiene horómetro ni cuentakilómetros.`);
  const old =
    /\b(?:viejo|anterior|marcaba|quedo|iba)\b(?:(?!\bnuevo\b).)*?\b(\d+(?:\.\d)?)\b/.exec(
      said.text,
    ) ?? (said.asking === 'last' ? /\b(\d+(?:\.\d)?)\b/.exec(said.text) : null);
  const fresh = /\bnuevo\b(?:(?!\b(?:viejo|anterior|marcaba|quedo)\b).)*?\b(\d+(?:\.\d)?)\b/.exec(
    said.text,
  );
  if (old) s.last = old[1]!;
  if (fresh) s.value = fresh[1]!;
  if (!s.last)
    throw ask(
      'last',
      `¿En cuánto quedó el medidor viejo de ${m.name}?`,
      m.reading ? [formatMeter(m.reading.value, m.meter)] : [],
    );
  const occurredOn = when(s, ctx);
  if (m.reading && occurredOn >= m.reading.occurredOn && +s.last < +m.reading.value) {
    delete s.last;
    throw ask(
      'last',
      `El ${formatDate(m.reading.occurredOn)} ${m.name} ya marcaba ${formatMeter(m.reading.value, m.meter)}. ¿En cuánto quedó el viejo?`,
    );
  }
  const value = s.value ?? '0';
  return operation(
    {
      type: 'machine.swap',
      payload: { machineId: m.id, lastValue: s.last, value, occurredOn },
    },
    `Cambio de medidor de ${m.name}: el viejo quedó en ${formatMeter(s.last, m.meter)} y el nuevo arranca en ${formatMeter(value, m.meter)}, ${formatDate(occurredOn)}`,
    ['El uso total de la máquina sigue contando.'],
  );
}

function planMachine(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const m = machineSaid(said, s, ctx);
  const e = EVERY.exec(said.text);
  if (e) {
    const n = Number(e[1]) || 1;
    if (/^h/.test(e[2]!)) s.meter = String(n);
    else if (/^k/.test(e[2]!)) s.meter = String(n);
    else
      s.days = String(
        n * (/^d/.test(e[2]!) ? 1 : /^s/.test(e[2]!) ? 7 : /^m/.test(e[2]!) ? 30 : 365),
      );
  }
  if (!s.meter && !s.days) throw ask('every', '¿Cada cuánto? Por ejemplo "cada 250 horas".');
  if (s.meter && m.meter === 'none')
    throw decline(`${m.name} no tiene medidor: programalo por días, por ejemplo "cada 90 días".`);
  if (!s.name) {
    const found =
      said.asking === 'name'
        ? said.raw
        : /(?:program\S*|agend\S*|anot\S*|record\S*)\s+(?:el |la |un |una )?(.+?)\s+(?:del|de la|al|a la|para|cada|en)\b/i.exec(
            said.raw,
          )?.[1];
    if (!found) throw ask('name', '¿Qué mantenimiento es?', ['Cambio de aceite', 'Engrase']);
    s.name = keep(found).slice(0, 80);
  }
  readingSaid(said, s);
  const value = s.value ?? m.reading?.value;
  if (s.meter && !value) throw ask('value', `¿Cuánto marca hoy ${m.name}?`);
  const every = [
    s.meter ? formatMeter(s.meter, m.meter) : '',
    s.days ? `${s.days} días` : '',
  ].filter(Boolean);
  return operation(
    {
      type: 'machine.plan',
      payload: {
        machineId: m.id,
        name: s.name,
        ...(s.meter ? { everyMeter: Number(s.meter) } : {}),
        ...(s.days ? { everyDays: Number(s.days) } : {}),
        lastOn: ctx.today,
        ...(value && m.meter !== 'none' ? { lastValue: value } : {}),
      },
    },
    `Programar "${s.name}" de ${m.name} cada ${every.join(' o ')}, contando desde hoy${s.meter && value ? ` con ${formatMeter(value, m.meter)}` : ''}`,
    ['Si se hizo antes de hoy, cargá esa fecha desde Maquinaria para que cuente bien.'],
  );
}

function unplan(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  if (said.asking === 'reason') s.reason = keep(said.raw);
  const m = machineSaid(said, s, ctx);
  const found = pick(said.text, m.plans, true);
  if (!s.plan && (found.length === 1 || m.plans.length === 1))
    s.plan = (found[0] ?? m.plans[0]!).id;
  const plan = m.plans.find((p) => p.id === s.plan);
  if (!plan) {
    if (m.plans.length === 0) throw decline(`${m.name} no tiene mantenimientos programados.`);
    throw ask(
      'plan',
      '¿Cuál?',
      m.plans.map((p) => p.name),
    );
  }
  if (!s.reason || s.reason.length < 3)
    throw ask('reason', `¿Por qué se deja de programar "${plan.name}"?`, ['Ya no hace falta']);
  return operation(
    { type: 'machine.unplan', payload: { planId: plan.id, reason: s.reason } },
    `Dejar de programar "${plan.name}" de ${m.name}. Motivo: ${s.reason}`,
  );
}

function serviceMachine(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  if (said.asking !== 'plan') said.date(s, 'machine.service');
  const m = machineSaid(said, s, ctx);
  s.detail ||= keep(said.raw);
  s.kind ||= /\b(arregl|repar)/.test(said.plain) ? 'repair' : 'service';
  readingSaid(said, s);
  if (s.kind === 'service' && !s.plan && m.plans.length > 0) {
    const text = said.text.replace(/\b(service|mantenimiento)\b/g, ' ');
    const found =
      said.asking === 'plan' && /\bningun/.test(said.plain) ? [] : pick(text, m.plans, true);
    if (said.asking === 'plan' && /\bningun/.test(said.plain)) s.plan = 'none';
    else if (found.length === 1) s.plan = found[0]!.id;
    else if (/\b(service|mantenimiento)\b/.test(said.plain) && m.plans.length === 1)
      s.plan = m.plans[0]!.id;
    else
      throw ask('plan', '¿Corresponde a alguno de los programados?', [
        ...m.plans.slice(0, 5).map((p) => p.name),
        'Ninguno',
      ]);
  }
  const plan = m.plans.find((p) => p.id === s.plan);
  if (plan?.everyMeter && !s.value)
    throw ask('value', `¿Cuánto marcaba ${m.name}? Lo necesito para calcular el próximo.`);
  const occurredOn = when(s, ctx);
  checkValue(m, s, occurredOn);
  const fixed = m.status === 'broken' && s.kind === 'repair';
  return operation(
    {
      type: 'machine.service',
      payload: {
        machineId: m.id,
        kind: s.kind as 'service',
        detail: s.detail,
        occurredOn,
        ...(plan ? { planId: plan.id } : {}),
        ...(s.value && m.meter !== 'none' ? { value: s.value } : {}),
        ...(fixed ? { works: true } : {}),
      },
    },
    `${s.kind === 'repair' ? 'Reparación' : 'Mantenimiento'} de ${m.name}${plan ? ` (${plan.name})` : ''}${s.value ? `, con ${formatMeter(s.value, m.meter)}` : ''}, ${formatDate(occurredOn)}: "${s.detail}"${fixed ? '. Vuelve a quedar en uso' : ''}`,
    [
      ...costNotice(said.text),
      ...(plan ? ['Al confirmar, se agenda el próximo.'] : []),
      ...(m.status === 'broken' && !fixed ? [`${m.name} sigue fuera de servicio.`] : []),
    ],
  );
}

function describe(m: Machine, ctx: AssistantContext) {
  const { today } = ctx;
  const at = m.paddockId && paddockName(ctx, m.paddockId);
  const plans = m.plans.map((p) => {
    const left = planRemaining(m, p);
    return `${p.name}: ${p.dueOn ? `${relativeDay(p.dueOn, today)}, ${formatDate(p.dueOn)}${p.estimated ? ' (estimado)' : ''}` : 'sin fecha estimada, faltan lecturas'}${left ? `, ${left.text}` : ''}`;
  });
  return `${m.name}${at ? `, en ${at}` : ''}: ${MACHINE_STATUS_LABELS[m.status].toLowerCase()}${m.status === 'broken' && m.statusReason ? ` (${m.statusReason})` : ''}${m.reading ? `, ${formatMeter(m.reading.value, m.meter)} al ${formatDate(m.reading.occurredOn)}` : m.meter === 'none' ? '' : ', sin lecturas'}${plans.length > 0 ? `. ${plans.join('. ')}` : ''}`;
}
function queryMachines(said: Said, _s: Slots, ctx: AssistantContext): Interpretation {
  const all = ctx.data.machines.filter((m) => m.status !== 'retired');
  if (all.length === 0 && !INFRA_WORD.test(said.plain) && !THIRST.test(said.plain))
    return answer(`No hay máquinas cargadas en ${ctx.farmName}.`);
  const named = machinesSaid(said.text, ctx);
  if (THIRST.test(said.plain)) {
    const dry = dryPaddocks(all, ctx.data.cattle);
    const known = all.some((m) => m.kind === 'water' && m.paddockId);
    return answer(
      dry.length > 0
        ? `${dry.map((d) => `En ${paddockName(ctx, d.paddockId)} hay ${d.heads} cabezas y no anda ${d.names.join(' ni ')}`).join('. ')}.`
        : known
          ? 'Ninguna aguada con hacienda figura rota. Solo miro las que tienen potrero asignado.'
          : 'No hay aguadas con potrero asignado, así que no puedo saberlo. Agregalas en Maquinaria, en Aguadas e instalaciones.',
    );
  }
  let list =
    named.length > 0
      ? named
      : /\b(instalaciones|infraestructura)\b/.test(said.plain)
        ? all.filter(isInfra)
        : all;
  if (named.length === 0 && INFRA_WORD.test(said.plain) && !list.some(isInfra))
    return answer(`No hay aguadas, alambrados ni instalaciones cargadas en ${ctx.farmName}.`);
  if (/\b(rot[oa]s?|fuera de servicio|no andan?)\b/.test(said.plain) && named.length === 0) {
    list = all.filter((m) => m.status === 'broken');
    if (list.length === 0) return answer(`Ninguna máquina figura fuera de servicio.`);
  }
  if (/\b(gast\w*|consum\w*|gasoil|combustible|nafta)\b/.test(said.plain))
    return answer(
      list
        .slice(0, 6)
        .map((m) =>
          Number(m.fuel90) > 0
            ? `${m.name}: ${formatQuantity(m.fuel90, 'litro')} cargados en los últimos 90 días${m.usage90 ? `, con ${formatMeter(m.usage90, m.meter)} de uso medido` : ''}.`
            : `${m.name}: sin cargas de combustible registradas en los últimos 90 días.`,
        )
        .join('\n'),
    );
  return answer(
    `${list
      .slice(0, 6)
      .map((m) => describe(m, ctx))
      .join('.\n')}.`,
  );
}

/* -------------------------------------------- Agricultura --------------------------------------------- */
const lotName = (ctx: AssistantContext, c: CropLot) =>
  `${CROP_LABELS[c.crop]} en ${paddockName(ctx, c.paddockId)}`;
const HA = /\b(\d+(?:\.\d+)?) ?(?:hectareas?|has?)\b/;

function createCampaign(said: Said, _s: Slots, ctx: AssistantContext): Interpretation {
  const y =
    /\b(20)?(\d\d) ?\/ ?(?:20)?\d\d\b/.exec(said.plain) ?? /\b(20)(\d\d)\b/.exec(said.plain);
  const c = campaignAt(y ? `20${y[2]}-07-01` : ctx.today);
  if (ctx.data.campaigns.some((x) => x.name === c.name))
    throw decline(`La campaña ${c.name} ya existe.`);
  return campaignFirst(c, []);
}
const campaignFirst = (c: ReturnType<typeof campaignAt>, notices: string[]) =>
  operation(
    { type: 'campaign.create', payload: c },
    `Crear la campaña ${c.name}, del ${formatDate(c.startsOn)} al ${formatDate(c.endsOn)}`,
    notices,
  );

function createCrop(said: Said, s: Slots, ctx: AssistantContext, after = ''): Interpretation {
  const crop = cropIn(said.text);
  if (crop) s.crop = crop;
  const [where] = said.paddocks();
  if (where) s.paddock = where.id;
  const ha =
    HA.exec(said.text) ?? (said.asking === 'area' ? /\b(\d+(?:\.\d+)?)\b/.exec(said.text) : null);
  if (ha) s.area = ha[1]!;
  if (!s.crop) throw ask('crop', '¿Qué cultivo?', ['Soja', 'Maíz', 'Trigo', 'Girasol', 'Avena']);
  if (!s.paddock)
    throw ask(
      'paddock',
      '¿En qué lote o potrero?',
      ctx.data.paddocks.map((p) => p.name),
    );
  if (!s.area) throw ask('area', '¿Cuántas hectáreas?');
  const campaign = ctx.data.campaigns.find((c) => c.startsOn <= ctx.today && c.endsOn >= ctx.today);
  if (!campaign)
    return campaignFirst(campaignAt(ctx.today), [
      'Hace falta una campaña para cargar el cultivo. Confirmala y repetime el pedido.',
    ]);
  return operation(
    {
      type: 'crop.create',
      payload: {
        farmId: ctx.data.farmId,
        campaignId: campaign.id,
        paddockId: s.paddock,
        crop: s.crop as Crop,
        areaHa: s.area,
      },
    },
    `Agregar ${CROP_LABELS[s.crop as Crop]} en ${paddockName(ctx, s.paddock)}: ${formatHa(s.area)}, campaña ${campaign.name}`,
    after ? [after] : [],
  );
}

function lotSaid(said: Said, s: Slots, ctx: AssistantContext, question: string): CropLot {
  if (!s.lot) {
    const all =
      said.asking === 'lot'
        ? ctx.data.crops.filter((c) => normalize(lotName(ctx, c)) === said.plain)
        : [];
    const found = (all.length > 0 ? all : cropsSaid(said, ctx)).filter(
      (c, _, list) => list.length === 1 || cropStage(c) !== 'harvested',
    );
    if (found.length === 1) s.lot = found[0]!.id;
    else {
      const list =
        found.length > 0 ? found : ctx.data.crops.filter((c) => cropStage(c) !== 'harvested');
      if (list.length === 0)
        throw decline(
          'Todavía no hay cultivos cargados. Decime por ejemplo "agregá soja en el lote 5, 40 hectáreas".',
        );
      throw ask(
        'lot',
        question,
        list.map((c) => lotName(ctx, c)),
      );
    }
  }
  return ctx.data.crops.find((c) => c.id === s.lot)!;
}

interface SaidInput {
  item: Item;
  amount: string;
  perHa: boolean;
}
/** "70 kilos por hectárea de semilla", "2800 kg de semilla y 80 litros de glifosato". */
function inputsSaid(text: string, ctx: AssistantContext): SaidInput[] {
  const re = new RegExp(
    `\\b(\\d+(?:\\.\\d+)?) ?(${UNIT}) ?(por hectarea|por ha|x ha|\\/ha)? ?de ((?:(?!\\b(?:y|con|en|para) \\d)(?!\\bpor (?:ha|hectarea)).)+)(por hectarea|por ha)?`,
    'g',
  );
  return [...text.matchAll(re)].map((m) => {
    const found = suppliesSaid(m[4]!, ctx).filter((i) => i.kind === 'agro_input');
    // Lo que se dijo y no se encontró no se deja pasar en silencio.
    if (found.length !== 1)
      throw decline(
        found.length === 0
          ? `No encontré "${m[4]!.trim()}" entre los insumos agrícolas del catálogo. Agregalo desde Inventario, o repetímelo sin ese insumo. No guardé nada.`
          : `Hay más de un insumo parecido a "${m[4]!.trim()}": ${found.map((i) => i.name).join(', ')}. Repetímelo con el nombre completo.`,
      );
    const ton = /^t/.test(m[2]!) && found[0]!.unit === 'kg';
    return {
      item: found[0]!,
      amount: ton ? times(m[1]!, 1000) : m[1]!,
      perHa: Boolean(m[3] ?? m[5]),
    };
  });
}

const DIRECT = 'Salió directo del lote';
function recordWork(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  if (!['used', 'lot', 'silo'].includes(said.asking ?? '')) said.date(s, 'work.record');
  s.kind ||= workIn(said.plain) ?? 'other';
  const kind = s.kind as WorkKind;
  const occurredOn = when(s, ctx);
  if (kind === 'sowing' && !s.lot && cropIn(said.text) && cropsSaid(said, ctx).length === 0) {
    if (said.paddocks().length === 0)
      throw decline(
        `No tengo ${CROP_LABELS[cropIn(said.text)!]} cargada en ningún lote. Decime el lote y las hectáreas para agregarla.`,
      );
    return createCrop(
      said,
      {},
      ctx,
      'Ese cultivo todavía no estaba cargado: primero lo agrego. Después repetime la siembra.',
    );
  }
  const lot = lotSaid(said, s, ctx, '¿En qué lote fue?');
  const text = said.text.replace(COST, ' ');
  const ha = HA.exec(text.replace(/\bpor (hectarea|ha)\b/g, ' '));
  if (ha) s.area = ha[1]!;
  else if (/\btod[oa]\b/.test(text) || (said.asking === 'area' && /\btod/.test(text)))
    s.area = lot.areaHa;
  else if (said.asking === 'area') said.number('area', /\b(\d+(?:\.\d+)?)\b/, s);
  if (!s.area)
    throw ask('area', '¿Cuántas hectáreas se hicieron?', [`Todas (${formatHa(lot.areaHa)})`]);
  if (Number(s.area) > Number(lot.areaHa)) {
    delete s.area;
    throw ask('area', `${lotName(ctx, lot)} tiene ${formatHa(lot.areaHa)}. ¿Cuántas se hicieron?`);
  }
  const area = String(Number(s.area));
  if (kind === 'harvest') {
    const m =
      /\b(\d+(?:\.\d+)?) ?(toneladas?|tn|quintales|qq|kilos?|kg)\b( por hectarea| por ha)?/.exec(
        text,
      ) ?? (said.asking === 'yield' ? /\b(\d+(?:\.\d+)?)\b/.exec(text) : null);
    if (m) {
      const unit = /^t/.test(m[2] ?? '') ? 1000 : /^q/.test(m[2] ?? '') ? 100 : 1;
      s.yield = String(Math.round(Number(m[1]) * unit * (m[3] ? Number(area) : 1)));
    }
    if (!s.yield) throw ask('yield', '¿Cuánto se cosechó en total? Por ejemplo "96 toneladas".');
    if (ctx.warehouses.length > 0) {
      const silo = places(said, ctx).find((p) => p.role !== 'from');
      if (silo) s.silo = silo.place.id;
      else if (/\b(direct[oa]|no se guardo|acopio|puerto|cooperativa)\b/.test(said.plain))
        s.silo = 'none';
      if (!s.silo)
        throw ask('silo', '¿Dónde quedó el grano?', [...ctx.warehouses.map((w) => w.name), DIRECT]);
    }
  }
  const plan = ctx.data.workPlans.find((p) => p.cropId === lot.id && p.kind === kind);
  const known = (id: string) => ctx.data.supplies.find((i) => i.id === id)!;
  if (kind !== 'harvest')
    for (const x of inputsSaid(text, ctx))
      s[`i:${x.item.id.slice(-12)}`] = `${x.item.id}|${x.perHa ? times(x.amount, area) : x.amount}`;
  const list = () =>
    Object.entries(s)
      .filter(([k]) => k.startsWith('i:'))
      .map(([, v]) => v.split('|') as [string, string]);
  if (plan && plan.inputs.length > 0 && list().length === 0 && !s.used) {
    const planned = plan.inputs.map((x) => [x.itemId, times(x.perHa, area)] as const);
    if (said.asking === 'used' && /\b(planificado|eso|si|igual)\b/.test(said.plain))
      for (const [id, q] of planned) s[`i:${id.slice(-12)}`] = `${id}|${q}`;
    else if (said.asking === 'used' && /\b(nada|ninguno|sin)\b/.test(said.plain)) s.used = 'none';
    else
      throw ask(
        'used',
        `Estaba planificado usar ${planned.map(([id, q]) => `${formatQuantity(q, known(id).unit)} de ${known(id).name}`).join(' y ')}. ¿Cuánto se usó?`,
        ['Lo planificado', 'No se usó nada'],
      );
  }
  const inputs = list().map(([itemId, quantity]) => {
    const item = known(itemId);
    const where = place(
      said,
      { ...(s.warehouse ? { warehouse: s.warehouse } : {}) },
      ctx,
      item,
      false,
    );
    const have = available(ctx, itemId, where.id);
    if (have < Number(quantity))
      throw decline(
        `En ${where.name} hay ${formatQuantity(have, item.unit)} de ${item.name} y se necesitan ${formatQuantity(quantity, item.unit)}. Cargá primero la entrada que falta. No guardé nada.`,
      );
    if (said.asking === 'warehouse') s.warehouse = where.id;
    return { itemId, quantity, warehouseId: where.id, item, where };
  });
  const [machine] = machinesSaid(said.text.replace(/\bsembr\w+|\bcosech(amos|aron)\b/g, ' '), ctx);
  if (machine && !s.machine) s.machine = machine.id;
  const used = ctx.data.machines.find((m) => m.id === s.machine);
  const silo = ctx.warehouses.find((w) => w.id === s.silo);
  return operation(
    {
      type: 'work.record',
      payload: {
        cropId: lot.id,
        kind,
        occurredOn,
        areaHa: area,
        inputs: inputs.map(({ itemId, quantity, warehouseId }) => ({
          itemId,
          quantity,
          warehouseId,
        })),
        ...(plan ? { planId: plan.id } : {}),
        ...(used ? { machineId: used.id } : {}),
        ...(s.yield ? { yieldKg: s.yield } : {}),
        ...(silo ? { stored: [{ warehouseId: silo.id, kilos: s.yield! }] } : {}),
      },
    },
    `${WORK_LABELS[kind]} de ${formatHa(area)}: ${lotName(ctx, lot)}, ${formatDate(occurredOn)}${s.yield ? `. Cosechados ${formatQuantity(s.yield, 'kg')}, ${formatQuantity(Math.round(Number(s.yield) / Number(area)), 'kg')} por hectárea` : ''}${silo ? `. Quedan guardados en ${silo.name}` : ''}${used ? `, con ${used.name}` : ''}${inputs.length > 0 ? `. Se descuentan ${inputs.map((x) => `${formatQuantity(x.quantity, x.item.unit)} de ${x.item.name} (${x.where.name})`).join(' y ')}` : ''}`,
    [
      ...costNotice(said.text),
      ...(plan ? ['Cierra la labor que estaba planificada.'] : []),
      ...(inputs.length === 0 && ['sowing', 'spraying', 'fertilizing'].includes(kind)
        ? ['Sin insumos: no se descuenta nada del stock.']
        : []),
    ],
  );
}

function planWork(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  if (said.asking !== 'lot') said.date(s, 'work.plan');
  s.kind ||= workIn(said.plain) ?? 'other';
  const lot = lotSaid(said, s, ctx, '¿En qué lote?');
  said.person(s);
  const ha = HA.exec(said.text.replace(/\bpor (hectarea|ha)\b/g, ' '));
  if (ha) s.area = ha[1]!;
  for (const x of inputsSaid(said.text, ctx))
    s[`i:${x.item.id.slice(-12)}`] =
      `${x.item.id}|${x.perHa ? x.amount : times(x.amount, 1 / Number(s.area ?? lot.areaHa))}`;
  if (!s.date) throw ask('date', '¿Para qué día?', ['Mañana', 'En 7 días']);
  const area = String(Number(s.area ?? lot.areaHa));
  if (Number(area) > Number(lot.areaHa))
    throw decline(`${lotName(ctx, lot)} tiene ${formatHa(lot.areaHa)}. No guardé nada.`);
  const kind = s.kind as WorkKind;
  const inputs = Object.entries(s)
    .filter(([k]) => k.startsWith('i:'))
    .map(([, v]) => {
      const [itemId, perHa] = v.split('|') as [string, string];
      return { itemId, perHa };
    });
  const person = ctx.data.people.find((p) => p.userId === s.person);
  const short = inputs.flatMap((x) => {
    const item = ctx.data.supplies.find((i) => i.id === x.itemId)!;
    const need = Number(times(x.perHa, area));
    const have = ctx.data.stock
      .filter((k) => k.itemId === x.itemId)
      .reduce((n, k) => n + Number(k.quantity), 0);
    return have < need
      ? [
          `Hoy hay ${formatQuantity(have, item.unit)} de ${item.name} y harían falta ${formatQuantity(need, item.unit)}.`,
        ]
      : [];
  });
  return operation(
    {
      type: 'work.plan',
      payload: {
        cropId: lot.id,
        kind,
        dueOn: s.date,
        areaHa: area,
        inputs,
        ...(person ? { assigneeId: person.userId } : {}),
      },
    },
    `Orden de labor: ${WORK_LABELS[kind].toLowerCase()} de ${formatHa(area)}: ${lotName(ctx, lot)}, para el ${formatDate(s.date)}${person ? `, a cargo de ${person.name}` : ''}${inputs.length > 0 ? `, con ${inputs.map((x) => `${formatQuantity(x.perHa, ctx.data.supplies.find((i) => i.id === x.itemId)!.unit)} por hectárea de ${ctx.data.supplies.find((i) => i.id === x.itemId)!.name}`).join(' y ')}` : ''}`,
    short,
  );
}

function queryCrops(said: Said, _s: Slots, ctx: AssistantContext): Interpretation {
  const crop = cropIn(said.text);
  const found = cropsSaid(said, ctx);
  const asked = crop !== undefined || said.paddocks().length > 0;
  let list = asked ? found : ctx.data.crops;
  const what = crop ? CROP_LABELS[crop].toLowerCase() : 'cultivos';
  if (list.length === 0) return answer(`No hay ${what} registrados en ${ctx.farmName}.`);
  const latest = ctx.data.campaigns.find((c) => list.some((l) => l.campaignId === c.id));
  list = list.filter((l) => l.campaignId === latest?.id);
  if (/\b(cosech|rind)\w*/.test(said.plain)) {
    const done = list.filter((l) => Number(l.harvestedHa) > 0);
    if (done.length === 0)
      return answer(`No hay cosechas registradas de ${what} en la campaña ${latest?.name}.`);
    return answer(
      `Campaña ${latest?.name}, según las cosechas registradas: ${done
        .map(
          (l) =>
            `${lotName(ctx, l)}, ${formatQuantity(l.yieldKg, 'kg')} en ${formatHa(l.harvestedHa)}, ${formatQuantity(cropYield(l)!, 'kg')} por hectárea`,
        )
        .join('; ')}.`,
    );
  }
  const total = list.reduce((n, l) => n + Number(l.areaHa), 0);
  return answer(
    `Campaña ${latest?.name}: ${formatHa(Math.round(total * 100) / 100)} de ${what}. ${list
      .slice(0, 8)
      .map(
        (l) =>
          `${lotName(ctx, l)}, ${formatHa(l.areaHa)}, ${STAGE_LABELS[cropStage(l)].toLowerCase()}${l.sownOn ? ` desde el ${formatDate(l.sownOn)}` : ''}`,
      )
      .join('; ')}.`,
  );
}

export const FIELD_TOOLS = {
  'rain.record': recordRain,
  'rain.query': (said: Said, _s: Slots, ctx: AssistantContext) => answer(rainSentence(said, ctx)),
  'supply.receive': moveSupply(true),
  'supply.consume': moveSupply(false),
  'supply.query': querySupply,
  'machine.create': createMachine,
  'machine.status': machineStatus,
  'machine.place': placeMachine,
  'machine.meter': meter,
  'machine.swap': swap,
  'machine.plan': planMachine,
  'machine.unplan': unplan,
  'machine.service': serviceMachine,
  'machine.query': queryMachines,
  'campaign.create': createCampaign,
  'crop.create': (said: Said, s: Slots, ctx: AssistantContext) => createCrop(said, s, ctx),
  'crop.query': queryCrops,
  'work.plan': planWork,
  'work.record': recordWork,
};
