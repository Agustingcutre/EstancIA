import {
  ACTIVITIES,
  ACTIVITY_LABELS,
  addMonths,
  budgetLabel,
  ANIMAL_GAPS,
  byActivity,
  byAnimal,
  byPresence,
  capital,
  CATEGORY_LABELS,
  changes,
  CONCEPTS,
  costReport,
  CROP_LABELS,
  CROPS,
  deviations,
  forecast,
  formatDate,
  formatMoney,
  monthName,
  NO_CHANGE,
  opportunity,
  previous,
  priceFor,
  SCENARIO_LABELS,
  simulate,
  type Activity,
  type AnyActivity,
  type BudgetLine,
  type Category,
  type Concept,
  type CostEntry,
  type CostReport,
  type CostScope,
  type Currency,
  type Economics,
  type Scenario,
  type Tool,
} from '@estancia/domain';
import type { AssistantContext } from './context.ts';
import type { Interpretation } from './interpret.ts';
import {
  ask,
  asCategory,
  decline,
  FIND_CATEGORY,
  herdName,
  operation,
  pick,
  QUESTION,
  when,
  type Said,
  type Slots,
} from './kit.ts';
import { amounts, currencySaid, digitizeMoney, MONTHS, periodSaid } from './money.ts';
import { digitize, normalize } from './text.ts';

const answer = (text: string): Interpretation => ({ kind: 'answer', text });
const num = (v: number, digits = 0) => v.toLocaleString('es-AR', { maximumFractionDigits: digits });
/** Números en cifras. "Por ciento" se junta antes, para que "ciento" no se lea como 100. */
const figures = (t: string) => digitize(t.replace(/\bpor ciento\b/g, 'porciento'));
const money = (v: number, c: Currency) =>
  formatMoney(String(Math.abs(v) >= 100 ? Math.round(v) : Math.round(v * 100) / 100), c);

const CONCEPT_WORDS: readonly (readonly [RegExp, Concept])[] = [
  [/\b(alimentacion|alimento|raciones?|comida|rollos|forraje)\b/, 'feed'],
  [/\b(sanidad|vacunas?|veterinari\w*|remedios)\b/, 'health'],
  [/\b(reproduccion|tactos?|inseminacion)\b/, 'repro'],
  [/\b(sueldos?|personal|jornales?|empleados)\b/, 'labor'],
  [/\b(amortizacion(es)?)\b/, 'depreciation'],
  [/\b(gasoil|combustibles?|nafta)\b/, 'fuel'],
  [/\b(maquinaria|maquinas|repuestos|reparaciones|tractor)\b/, 'machinery'],
  [/\b(pasturas?|verdeos?)\b/, 'pasture'],
  [/\b(semillas?|agroquimicos|fertilizantes?|herbicidas?|fitosanitarios?)\b/, 'inputs'],
  [/\b(cosecha)\b/, 'harvest'],
  [/\b(labores|contratistas?)\b/, 'works'],
  [/\b(fletes?|transporte)\b/, 'freight'],
  [/\b(almacenamiento|silobolsa|acopio)\b/, 'storage'],
  [/\b(arrendamientos?|alquiler(es)?)\b/, 'rent'],
  [/\b(impuestos?|tasas?)\b/, 'taxes'],
  [/\b(honorarios|comisiones)\b/, 'fees'],
  [/\b(servicios|seguros?|luz|internet)\b/, 'services'],
  [/\b(mermas?)\b/, 'shrinkage'],
];
const conceptIn = (plain: string) => CONCEPT_WORDS.find(([re]) => re.test(plain))?.[1];
const activityIn = (plain: string): AnyActivity | undefined =>
  /\bagricultura\b/.test(plain)
    ? 'crops'
    : ACTIVITIES.find((a) =>
        (a === 'feedlot' ? /\b(feedlot|feed lot|encierre)\b/ : new RegExp(`\\b${a}\\b`)).test(
          plain,
        ),
      );

const SHIFT = /\b(baj\w*|cae\w*|disminu\w*|sub\w*|aument\w*|crec\w*)\b/;
const WHAT_IF = /\b(y si|que pasa(ria)? si|simul\w*|supon\w*|imagin\w*)\b/;

/** Costos y rentabilidad. Va antes que las finanzas: usa las mismas palabras para otra pregunta. */
/** "¿Cuánto dejó la caravana 204?", "¿Qué caravana rinde más?" */
const TAG_MONEY =
  /\bcaravanas?\b.*\b(rentab\w*|gano plata|rinde\w*|rindi\w*|dej\w*|conviene|cuesta|costo)\b|\b(rentab\w*|rinde\w*|rindi\w*|dej\w*|cuesta|costo)\b.*\bcaravanas?\b/;

export function detectCosts(said: Said, _ctx: AssistantContext): Tool | null {
  const { plain, raw } = said;
  const text = digitizeMoney(plain);
  if (WHAT_IF.test(plain) && SHIFT.test(plain) && /\d/.test(figures(plain))) return 'cost.simulate';
  if (raw.includes('?') || QUESTION.test(plain) || /^a (que|cuanto)\b/.test(plain)) {
    if (
      /\bkilo (de carne|producido|vivo)\b|\bproducir (un|cada|el) kilo\b/.test(plain) ||
      /\b(rodeo|rodeos|actividad|actividades|negocio)\b.*\b(rentab\w*|gan\w*|rinde\w*|dej\w*|conviene)\b/.test(
        plain,
      ) ||
      /\bconviene mas\b/.test(plain) ||
      TAG_MONEY.test(plain) ||
      /\bmantener (una?|cada|el|la)\b|\bcuesta (una?|cada) (vaca|vaquillona|toro|novill\w+|cabeza|animal)\b/.test(
        plain,
      ) ||
      /\b(tendria|tengo|hay|deberia)\b.*\bvender\b|\bprecio de equilibrio\b/.test(plain) ||
      /\bcostos?\b.*\b(aument\w*|sub\w*|crec\w*)\b|\b(aument\w*|sub\w*|crec\w*)\b.*\bcostos?\b/.test(
        plain,
      ) ||
      /\b(capital|inmovilizad\w*)\b/.test(plain) ||
      /\b(ternero|ternera)s? (nacid|destetad)|\bcuesta (un|cada) tern/.test(plain) ||
      /\b(cuesta|costo|costos)\b.*\b(hectarea|tonelada|campana|potreros?|categorias?)\b/.test(
        plain,
      ) ||
      /\b(presupuest\w*|desvi\w*|proyecc\w*|proyecta\w*|oportunidad|sin repartir|amortiz\w*|bienes)\b/.test(
        plain,
      ) ||
      /\bcostos? (de|en|total\w*|fijos?|variables?)\b|\blos costos\b|\bmis costos\b/.test(plain) ||
      /\brentabilidad (de|del) (la |el )?(cria|recria|invernada|feedlot|rodeo|campo|ganaderia|agricultura)\b/.test(
        plain,
      )
    )
      return 'cost.query';
    return null;
  }
  if (/\bcentro de costos?\b/.test(plain) && /\b(crea|agrega|nuevo|arma|suma)\w*\b/.test(plain))
    return 'cost.center';
  if (/\bcosto de oportunidad\b/.test(plain)) return 'cost.opportunity';
  if (/\brepart\w*\b/.test(plain) && /\b(ganaderia|agricultura)\b/.test(plain)) return 'cost.rule';
  if (/\bpresupuest\w*\b/.test(plain)) return 'budget.set';
  if (/\b(da\w*|dale|saca\w*) de baja (el|al|un) bien\b/.test(plain)) return 'asset.retire';
  if (/\bamortiz\w*\b|\b(el|un) bien (de uso )?\w/.test(plain) && amounts(text).length > 0)
    return 'asset.create';
  if (/\bactividad\b/.test(plain) && activityIn(plain)) return 'cost.unit';
  if (
    /\b(imput\w*|reasign\w*|pas\w*|exclu\w*|sac\w*)\b.*\b(gastos?|facturas?|costos?|consumo|reparacion|labor)\b/.test(
      plain,
    ) &&
    amounts(text).length === 0
  )
    return 'cost.correct';
  if (
    /\b(kilo|kg|tonelada)\b/.test(plain) &&
    /\b(precio|esta|vale|cotiza|referencia)\b/.test(plain) &&
    (FIND_CATEGORY.test(plain) || CROPS.some((c) => plain.includes(normalize(CROP_LABELS[c])))) &&
    /\d/.test(text)
  )
    return 'cost.price';
  return null;
}

// ----------------------------------------------------------------------------------- Consultas

function economicsOf(ctx: AssistantContext): Economics {
  if (!ctx.data.economics)
    throw decline('Tu rol o tu alcance no incluyen los costos de la organización. No guardé nada.');
  return ctx.data.economics;
}
const cropName = (ctx: AssistantContext, id: string) => {
  const c = ctx.data.crops.find((x) => x.id === id);
  const place = ctx.data.paddocks.find((p) => p.id === c?.paddockId)?.name;
  return c ? `${CROP_LABELS[c.crop]}${place ? ` en ${place}` : ''}` : 'cultivo';
};

/** Sin período dicho, los últimos 12 meses: un ciclo completo. Siempre se dice cuál se usó. */
function scopeOf(asked: string, ctx: AssistantContext): { scope: CostScope; period: string } {
  const now = ctx.today.slice(0, 7);
  const last = /\bultimos? (\d+) mes(?:es)?\b/.exec(figures(asked));
  const said = periodSaid(asked.replace(/\btod[oa]s?\b/g, ''), ctx.today);
  const months = Math.min(Number(last?.[1] ?? 12), 24) || 12;
  const range =
    !last && said && said.from !== '0000-00'
      ? said
      : { from: addMonths(now, 1 - months), to: now, name: `en los últimos ${months} meses` };
  return {
    scope: {
      from: range.from,
      to: range.to,
      currency: currencySaid(asked) ?? 'ARS',
      farmId: ctx.data.farmId,
    },
    period: range.name,
  };
}
/** Lo que falta para que el número sea completo. Nunca se calla. */
function gaps(e: Economics, r: CostReport): string {
  const out = [
    r.missing > 0
      ? `Es parcial: ${r.missing === 1 ? 'hay un registro' : `hay ${r.missing} registros`} sin precio o sin cotización`
      : '',
    r.pending > 0.5
      ? `Quedan ${money(r.pending, r.currency)} de gastos compartidos sin repartir`
      : '',
    e.duplicates.length > 0
      ? `Hay ${e.duplicates.length === 1 ? 'un posible gasto repetido' : `${e.duplicates.length} posibles gastos repetidos`} para revisar en Costos`
      : '',
  ].filter(Boolean);
  return out.length > 0 ? ` ${out.join('. ')}.` : '';
}
const NO_PRICE =
  'Para el resultado hacen falta pesadas y el precio de referencia de cada categoría. Decime por ejemplo "el novillo está a 3000 pesos el kilo según el mercado".';

function query(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const e = economicsOf(ctx);
  if (!said.asking) s.q = said.plain.slice(0, 118);
  const asked = s.q ?? said.plain;
  const { scope, period } = scopeOf(asked, ctx);
  const c = scope.currency;
  const m = (v: number) => money(v, c);
  const r = costReport(e, ctx.data, scope);
  const note = gaps(e, r);
  const activity = activityIn(asked);
  const [named] = pick(asked, ctx.data.herds);
  const herds = r.herds.filter((h) =>
    named ? h.herdId === named.id : activity ? h.activity === activity : true,
  );
  const who = named ? ` de ${named.name}` : activity ? ` de ${ACTIVITY_LABELS[activity]}` : '';

  if (TAG_MONEY.test(asked)) {
    const rows = byAnimal(e, r, ctx.data.animals, ctx.data.weights);
    const tag = (animalId: string) => {
      const a = ctx.data.animals.find((x) => x.id === animalId);
      return `la caravana ${a?.visualTag ?? a?.eid ?? 'sin número'}`;
    };
    const how =
      'El costo es el de un animal promedio de su rodeo en esos días, no un gasto medido por animal. No incluye compra, venta ni crías.';
    if (!/\bcaravana (numero |nro |n )?\w*\d/.test(asked)) {
      const done = rows
        .filter((x) => x.result !== null && (!named || x.herdId === named.id))
        .sort((a, b) => b.result! - a.result!);
      if (/\b(menos|peor\w*)\b/.test(asked)) done.reverse();
      if (done.length === 0)
        return answer(
          `Todavía no puedo comparar caravanas ${period}: hacen falta dos pesadas de cada una y el precio de referencia de su categoría.`,
        );
      return answer(
        `${done
          .slice(0, 3)
          .map((x) => `${tag(x.animalId)}, ${m(x.result!)}`)
          .join('; ')
          .replace(
            /^l/,
            'L',
          )}. Comparé ${done.length} de ${rows.length}, entre sus pesadas ${period}: kilos ganados al precio de hoy, menos costos. ${how}${note}`,
      );
    }
    said.animal(s);
    const x = rows.find((y) => y.animalId === s.animal);
    if (!x) return answer('Decime el número, por ejemplo "¿cuánto dejó la caravana 204?".');
    const name = tag(x.animalId).replace(/^l/, 'L');
    if (x.gain === null)
      return answer(
        `${name} no tiene dos pesadas ${period}, así que no puedo sacar la cuenta. Pesala de nuevo y la calculo.`,
      );
    const span = `entre el ${formatDate(x.from!)} y el ${formatDate(x.to!)}, ${num(x.days)} ${x.days === 1 ? 'día' : 'días'}`;
    const grew = `${x.gain < 0 ? 'perdió' : 'ganó'} ${num(Math.abs(x.gain), 1)} kg ${span}`;
    if (x.result === null)
      return answer(
        `${name} ${grew}. No puedo decirte cuánto dejó: ${ANIMAL_GAPS[x.gap!].toLowerCase()}.${note}`,
      );
    return answer(
      `${name} ${grew}. Son ${m(x.value!)} al precio de referencia de hoy, menos ${m(x.cost!)} de costos: ${x.result < 0 ? `perdió ${m(-x.result)}` : `dejó ${m(x.result)}`}. ${how}${note}`,
    );
  }
  if (/\b(capital|inmovilizad\w*)\b/.test(asked)) {
    const k = capital(e, c, ctx.data.farmId);
    return answer(
      `Tenés ${m(k.total)} inmovilizados en ${ctx.farmName}: hacienda ${m(k.cattle)}, ${k.grain > 0 ? `grano propio ${m(k.grain)}, ` : ''}insumos en depósito ${m(k.supplies)} y bienes ${m(k.assets)}. La hacienda es kilos de la última pesada por el precio de referencia; los insumos van al costo, y los bienes, a su valor sin amortizar.${k.lacking.length > 0 ? ` No sumé ${k.lacking.map((x) => CATEGORY_LABELS[x].many).join(', ')}: falta una pesada o un precio.` : ''}${k.unpriced.length > 0 ? ` Tampoco sumé ${k.unpriced.map((x) => CROP_LABELS[x].toLowerCase()).join(', ')} guardado: falta el precio de referencia.` : ''}${k.missing > 0 ? ` Hay ${k.missing} ${k.missing === 1 ? 'valor' : 'valores'} sin precio o sin cotización.` : ''}`,
    );
  }
  if (/\boportunidad\b/.test(asked)) {
    const o = opportunity(e, r);
    return answer(
      o
        ? `Costo de oportunidad ${period}: ${m(o.total)}. Por la tierra propia, ${m(o.land)}, y por el capital, ${m(o.capital)}. No es un gasto ni está sumado a los costos: es lo que dejás de ganar por usarlos vos.`
        : 'No hay supuestos cargados. Decime por ejemplo "costo de oportunidad: 300 hectáreas a 150 dólares y 4 por ciento de capital".',
    );
  }
  if (/\b(presupuest\w*|desvi\w*)\b/.test(asked)) {
    const list = deviations(e, r);
    if (list.length === 0)
      return answer(
        `No hay presupuesto cargado ${period}. Decime por ejemplo "presupuestá 500 mil por mes en sueldos de enero a junio".`,
      );
    const off = list.filter((d) => d.alert);
    const say = (d: (typeof list)[number]) =>
      `${budgetLabel(d.line)}, ${m(d.actual)} contra ${m(d.budget)} (${d.percent > 0 ? '+' : ''}${num(d.percent)} %)`;
    return answer(
      off.length > 0
        ? `${off.length === 1 ? 'Hay un desvío' : `Hay ${off.length} desvíos`} de más del 10 % ${period}: ${off.map(say).join('; ')}.${note}`
        : `Sin desvíos de más del 10 % ${period}: ${list.slice(0, 5).map(say).join('; ')}.${note}`,
    );
  }
  if (/\bproyec/.test(asked)) {
    const months = Math.min(
      Number(/\b(\d+) mes/.exec(figures(asked))?.[1] ?? (/\bano\b/.test(asked) ? 12 : 6)),
      24,
    );
    const p = forecast(e, ctx.data, { ...scope, to: ctx.today.slice(0, 7) }, months);
    if (!p) return answer('Todavía no hay un mes completo con datos, así que no puedo proyectar.');
    const total = (k: 'income' | 'cost' | 'result') => p.months.reduce((n, x) => n + x[k], 0);
    return answer(
      `Para los próximos ${months} meses proyecto ventas por ${m(total('income'))}, costos por ${m(total('cost'))} y un resultado de ${m(total('result'))}. Uso el presupuesto donde está cargado; en lo demás, el promedio de los últimos ${p.basis === 1 ? 'un mes' : `${p.basis} meses`} completos, sin inflación ni estacionalidad.${note}`,
    );
  }
  if (/\b(aument\w*|sub\w*|crec\w*)\b/.test(asked)) {
    const before = costReport(e, ctx.data, previous(scope));
    const up = changes(r, before).filter((x) => x.change > 0.5);
    if (before.total === 0)
      return answer(
        `No hay costos en el período anterior para comparar. ${period[0]!.toUpperCase()}${period.slice(1)} suman ${m(r.total)}.${note}`,
      );
    return answer(
      up.length > 0
        ? `Lo que más subió ${period}, contra el período anterior: ${up
            .slice(0, 4)
            .map(
              (x) =>
                `${CONCEPTS[x.concept]}, ${m(x.change)} más${x.percent === null ? ' (antes no había)' : ` (${num(x.percent)} %)`}`,
            )
            .join(
              '; ',
            )}. En total, de ${m(before.total)} a ${m(r.total)}. Son valores de cada momento, sin descontar inflación.${note}`
        : `Ningún costo subió ${period} contra el período anterior: de ${m(before.total)} a ${m(r.total)}.${note}`,
    );
  }
  if (/\bvender\b|\bequilibrio\b/.test(asked)) {
    if (said.asking === 'margin') said.number('margin', /\b(\d+(?:\.\d+)?)\b/, s);
    else {
      const n = /\b(\d+(?:\.\d+)?)\b/.exec(figures(asked.replace(/\bultimos? \S+ mes(es)?\b/, '')));
      if (n) s.margin = n[1]!;
      else if (/\bequilibrio\b|\bno perder\b/.test(asked)) s.margin = '0';
    }
    if (!s.margin)
      throw ask('margin', '¿Qué margen querés, en porcentaje?', ['10 %', '20 %', '30 %']);
    const margin = Number(s.margin);
    if (margin >= 100)
      return answer('El margen se mide sobre la venta: tiene que ser menor que 100 %.');
    const say = (unit: number, per: string, what: string) =>
      `Para un margen del ${num(margin, 1)} % sobre la venta tendrías que vender ${what} a ${m(priceFor(unit, margin)!)} por ${per}. Sale de un costo de ${m(unit)} dividido (1 − ${num(margin / 100, 3)}), con los costos ${period}`;
    const crop = r.crops.find((x) => {
      const own = ctx.data.crops.find((y) => y.id === x.cropId);
      return own && asked.includes(normalize(CROP_LABELS[own.crop]));
    });
    if (crop)
      return answer(
        crop.perTon === null
          ? `Todavía no hay cosecha de ${cropName(ctx, crop.cropId)} ${period}: sin toneladas no puedo dar el precio.`
          : `${say(crop.perTon, 'tonelada', cropName(ctx, crop.cropId))}.${note}`,
      );
    const k = perKilo(herds);
    return answer(
      k === null
        ? noKilos(herds, ctx, period)
        : `${say(k.cost / k.kilos, 'kilo vivo', 'la hacienda')}. No incluye lo que costó comprar la hacienda.${note}`,
    );
  }
  if (/\b(tern\w+)\b/.test(asked) && /\b(nacid|destetad|cuesta)/.test(asked)) {
    const born = herds.reduce((n, h) => n + h.born, 0);
    const weaned = herds.reduce((n, h) => n + h.weaned, 0);
    const own = herds.filter((h) => h.born > 0 || h.weaned > 0);
    const cost = own.reduce((n, h) => n + h.cost, 0);
    if (born + weaned === 0)
      return answer(`No hay nacimientos ni destetes registrados ${period}, así que no lo calculo.`);
    return answer(
      `${[
        born > 0 ? `Cada ternero nacido costó ${m(cost / born)}` : '',
        weaned > 0 ? `cada ternero destetado, ${m(cost / weaned)}` : '',
      ]
        .filter(Boolean)
        .join(
          ' y ',
        )}. Es el costo de ${own.map((h) => herdName(ctx, h.herdId)).join(', ')} ${period}, ${m(cost)}, dividido ${born > 0 ? `${born} nacidos` : ''}${born > 0 && weaned > 0 ? ' o ' : ''}${weaned > 0 ? `${weaned} destetados` : ''}.${note}`,
    );
  }
  if (/\bkilo\b/.test(asked)) {
    const k = perKilo(herds);
    if (k === null) return answer(noKilos(herds, ctx, period));
    const out = herds.filter((h) => h.kilos === null).map((h) => herdName(ctx, h.herdId));
    return answer(
      `Producir un kilo de carne${who} te cuesta ${m(k.cost / k.kilos)}. Son ${m(k.cost)} de costos divididos ${num(k.kilos)} kg producidos ${period}. Los kilos son la diferencia de existencias más las salidas, menos las entradas, según las pesadas.${out.length > 0 ? ` No conté ${out.join(', ')}: ${out.length === 1 ? 'le faltan' : 'les faltan'} pesadas.` : ''}${note}`,
    );
  }
  if (
    /\b(rodeos?)\b/.test(asked) &&
    /\b(rentab\w*|gan\w*|dej\w*|rinde\w*|conviene)\b/.test(asked) &&
    !named
  ) {
    const ranked = r.herds.filter((h) => h.result !== null).sort((a, b) => b.result! - a.result!);
    const rest = r.herds.filter((h) => h.result === null).map((h) => herdName(ctx, h.herdId));
    if (ranked.length === 0) return answer(`Todavía no puedo comparar los rodeos. ${NO_PRICE}`);
    const [best, ...others] = ranked;
    return answer(
      `El rodeo con mejor resultado ${period} es ${herdName(ctx, best!.herdId)}: ${m(best!.result!)}${best!.headDays > 0 ? `, ${m((best!.result! / best!.headDays) * 365)} por cabeza y por año` : ''}. ${others.length > 0 ? `Siguen: ${others.map((h) => `${herdName(ctx, h.herdId)}, ${m(h.result!)}`).join('; ')}. ` : ''}Es ventas menos compras, más el cambio de existencias a precio de referencia de hoy, menos costos.${rest.length > 0 ? ` No comparé ${rest.join(', ')}: faltan pesadas o precios.` : ''}${note}`,
    );
  }
  if (/\b(actividad\w*|negocio|conviene mas)\b/.test(asked)) {
    const list = byActivity(r);
    const ranked = list
      .filter((a) => a.returnOnCost !== null)
      .sort((a, b) => b.returnOnCost! - a.returnOnCost!);
    const rest = list
      .filter((a) => a.returnOnCost === null)
      .map((a) => ACTIVITY_LABELS[a.activity]);
    if (ranked.length === 0)
      return answer(`Todavía no puedo comparar las actividades. ${NO_PRICE}`);
    return answer(
      `La actividad con mayor rentabilidad ${period} es ${ACTIVITY_LABELS[ranked[0]!.activity]}: ${ranked
        .map(
          (a, i) =>
            `${i === 0 ? '' : `${ACTIVITY_LABELS[a.activity]}, `}${m(a.result!)}, ${num(a.returnOnCost!, 1)} % sobre el costo`,
        )
        .join(
          '; ',
        )}. La rentabilidad es el resultado dividido el costo.${rest.length > 0 ? ` No comparé ${rest.join(', ')}: faltan datos.` : ''}${note}`,
    );
  }
  const category = asCategory(FIND_CATEGORY.exec(asked)?.[1] ?? '');
  if (/\bmantener\b/.test(asked) || (category && /\bcuesta\b/.test(asked))) {
    const rows = byPresence(e, r, 'category');
    const x = category
      ? rows.find((y) => y.id === category)
      : {
          cost: rows.reduce((n, y) => n + y.cost, 0),
          headDays: rows.reduce((n, y) => n + y.headDays, 0),
        };
    const what = category ? CATEGORY_LABELS[category].one : 'cabeza';
    if (!x || x.headDays === 0)
      return answer(`No hubo ${category ? CATEGORY_LABELS[category].many : 'hacienda'} ${period}.`);
    const day = x.cost / x.headDays;
    return answer(
      `Mantener una ${what} cuesta ${m(day * 365)} por año, ${m(day)} por día.`.replace(
        /una (ternero|novill|tor)/,
        'un $1',
      ) +
        ` Son ${m(x.cost)} divididos ${num(x.headDays)} días-animal ${period}, llevados a 365 días. Dentro de cada rodeo, el costo se reparte igual por cabeza.${note}`,
    );
  }
  if (
    /\b(hectarea|tonelada|campana|agricultura)\b/.test(asked) ||
    CROPS.some((k) => asked.includes(normalize(CROP_LABELS[k])))
  ) {
    const list = r.crops.filter((x) => {
      const crop = ctx.data.crops.find((y) => y.id === x.cropId)!;
      const all = !CROPS.some((k) => asked.includes(normalize(CROP_LABELS[k])));
      return all || asked.includes(normalize(CROP_LABELS[crop.crop]));
    });
    if (list.length === 0) return answer(`No hay costos agrícolas cargados ${period} para eso.`);
    return answer(
      `${list
        .slice(0, 5)
        .map(
          (x) =>
            `${cropName(ctx, x.cropId)}: ${m(x.perHa)} por hectárea${x.perTon === null ? ', todavía sin cosecha' : ` y ${m(x.perTon)} por tonelada`}${x.income === 0 ? '' : x.result === null || x.grossMargin === null ? ', sin margen hasta que cargues el precio de referencia del grano guardado' : `, margen bruto ${m(x.grossMargin)} y neto ${m(x.result)}, ${m(x.result / x.areaHa)} por hectárea`}`,
        )
        .join(
          '; ',
        )}. Costos ${period} divididos la superficie${list.some((x) => x.perTon !== null) ? ' o las toneladas cosechadas' : ''}.${note}`,
    );
  }
  if (/\b(potreros?)\b/.test(asked)) {
    const rows = byPresence(e, r, 'paddockId').sort((a, b) => b.cost - a.cost);
    return answer(
      rows.length === 0
        ? `No hubo hacienda ${period}.`
        : `Costo de la hacienda por potrero ${period}, según los días que estuvo en cada uno: ${rows
            .slice(0, 5)
            .map(
              (x) =>
                `${ctx.data.paddocks.find((p) => p.id === x.id)?.name ?? 'Potrero'}, ${m(x.cost)}`,
            )
            .join('; ')}.${note}`,
    );
  }
  if (/\brepart/.test(asked))
    return answer(
      r.pending > 0.5
        ? `Hay ${m(r.pending)} sin repartir ${period}. Decime por ejemplo "repartí los gastos 70 por ciento a ganadería".`
        : `No queda nada sin repartir ${period}.`,
    );
  if (named || activity) {
    const h = byActivity({ ...r, herds, crops: activity === 'crops' ? r.crops : [] })[0];
    if (!h) return answer(`No hay costos${who} ${period}.`);
    const lines = herds.flatMap((x) => x.byConcept);
    const top = [...Map.groupBy(lines, ([k]) => k)]
      .map(([k, l]) => [k, l.reduce((n, x) => n + x[1], 0)] as const)
      .sort((a, b) => b[1] - a[1]);
    return answer(
      `Costos${who} ${period}: ${m(h.cost)}${
        top.length > 0
          ? `. ${top
              .slice(0, 4)
              .map(([k, v]) => `${CONCEPTS[k]}, ${m(v)}`)
              .join('; ')}`
          : ''
      }. ${h.result === null ? NO_PRICE : `Resultado: ${m(h.result)}.`}${note}`,
    );
  }
  const concept = conceptIn(asked);
  if (concept) {
    const v = r.byConcept.find(([k]) => k === concept)?.[1] ?? 0;
    return answer(
      `${CONCEPTS[concept]} ${period}: ${m(v)}${r.total > 0 ? `, ${num((v / r.total) * 100)} % de los costos` : ''}. Es lo consumido o devengado, sin IVA.${note}`,
    );
  }
  if (r.total === 0)
    return answer(`No hay costos registrados ${period} en ${ctx.farmName}.${note}`);
  return answer(
    `Los costos de ${ctx.farmName} ${period} suman ${m(r.total)}: fijos ${m(r.fixed)} y variables ${m(r.total - r.fixed)}. ${r.byConcept
      .slice(0, 5)
      .map(([k, v]) => `${CONCEPTS[k]}, ${m(v)}`)
      .join('; ')}. Es lo consumido o devengado, sin IVA.${note}`,
  );
}
function perKilo(herds: CostReport['herds']) {
  const list = herds.filter((h) => h.kilos !== null);
  const kilos = list.reduce((n, h) => n + h.kilos!, 0);
  return kilos > 0 ? { kilos, cost: list.reduce((n, h) => n + h.cost, 0) } : null;
}
const noKilos = (herds: CostReport['herds'], ctx: AssistantContext, period: string) => {
  const without = herds.filter((h) => h.kilos === null).map((h) => herdName(ctx, h.herdId));
  return without.length > 0
    ? `No puedo calcular los kilos producidos ${period}: ${without.length === 1 ? 'le falta' : 'les faltan'} pesadas a ${without.join(', ')}. No los estimo.`
    : `No hay kilos producidos ${period}, así que no calculo el costo por kilo.`;
};

function simulation(said: Said, _s: Slots, ctx: AssistantContext): Interpretation {
  const e = economicsOf(ctx);
  const { scope, period } = scopeOf(said.plain, ctx);
  const change: Scenario = { ...NO_CHANGE };
  let down = false;
  let any = false;
  for (const part of figures(said.plain).split(/\b(?:y(?! si)|con|pero|mientras)\b/)) {
    const verb = SHIFT.exec(part)?.[0];
    if (verb) down = /^(baj|cae|dism)/.test(verb);
    const n = /\b(\d+(?:\.\d+)?)\b/.exec(part)?.[1];
    if (!n) continue;
    const key: keyof Scenario | undefined = /\b(dolar|tipo de cambio)\b/.test(part)
      ? 'exchange'
      : /\b(rendimientos?|rindes?)\b/.test(part)
        ? 'yield'
        : /\b(ganancia|engorde|kilos)\b/.test(part)
          ? 'gain'
          : /\bprecio|\bhacienda\b|\bsoja\b|\bmaiz\b|\btrigo\b/.test(part)
            ? CROPS.some((k) => part.includes(normalize(CROP_LABELS[k]))) ||
              /\bgranos?\b/.test(part)
              ? 'grainPrice'
              : 'cattlePrice'
            : conceptIn(part) === 'feed'
              ? 'feedCost'
              : /\b(costos?|gastos?)\b/.test(part)
                ? 'otherCost'
                : undefined;
    if (!key) continue;
    change[key] = Number(n) * (down ? -1 : 1);
    any = true;
  }
  if (!any)
    throw decline(
      'Decime qué cambia y cuánto. Por ejemplo: "¿y si el precio de la hacienda baja 10 por ciento y el alimento sube 20?".',
    );
  if (Object.values(change).some((v) => v < -99 || v > 1000))
    throw decline('Ese cambio está fuera de rango. Probá con un porcentaje entre -99 y 1000.');
  const r = costReport(e, ctx.data, scope);
  const { base, changed } = simulate(e, r, change);
  const m = (v: number) => money(v, scope.currency);
  const said2 = (Object.keys(change) as (keyof Scenario)[])
    .filter((k) => change[k] !== 0)
    .map(
      (k) =>
        `${SCENARIO_LABELS[k].toLowerCase()} ${change[k] > 0 ? '+' : '−'}${num(Math.abs(change[k]), 1)} %`,
    )
    .join(', ');
  return answer(
    `Con ${said2}, el resultado de ventas menos costos pasaría de ${m(base.result)} a ${m(changed!.result)}: ventas ${m(changed!.income)} y costos ${m(changed!.cost)}. Es una simulación sobre lo registrado ${period}: supone que vendés en proporción a lo que producís y que comen lo mismo. No cambié nada en la contabilidad.${gaps(e, r)}`,
  );
}

// ----------------------------------------------------------------------------------- Decisiones

const percentSaid = (text: string) => /\b(\d+(?:\.\d+)?)\b/.exec(figures(text))?.[1];
const title = (v: string) => v[0]!.toUpperCase() + v.slice(1);

function newCenter(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const e = economicsOf(ctx);
  if (!s.name) {
    const m =
      said.asking === 'name'
        ? said.raw
        : /centro de costos?\s+(?:llamado\s+|que se llama\s+|para\s+)?(.+)$/i.exec(said.raw)?.[1];
    const [name, parent] = (m ?? '').split(/,?\s+(?:dentro|adentro|abajo) de(?:l)?\s+/i);
    const clean = name!.replace(/["“”.,]/g, '').trim();
    if (clean.length < 2) throw ask('name', '¿Cómo se llama el centro de costo?');
    s.name = title(clean);
    if (parent) {
      const [found] = pick(normalize(parent), e.centers);
      if (!found)
        throw decline(`No encontré el centro ${parent.trim()}. Creá primero ese. No guardé nada.`);
      s.parent = found.id;
    }
  }
  const parent = e.centers.find((c) => c.id === s.parent);
  return operation(
    {
      type: 'cost.center',
      payload: { name: s.name, ...(parent ? { parentId: parent.id } : {}) },
    },
    `Crear el centro de costo ${s.name}${parent ? `, dentro de ${parent.name}` : ''}`,
  );
}

function setActivity(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  economicsOf(ctx);
  // El rodeo puede llamarse igual que una actividad: vale lo que sigue a "es".
  const at = said.plain.search(/\b(es|como|a la de|a) (?=\S+( \S+)?$)/);
  const [left, right] =
    at > 0 ? [said.plain.slice(0, at), said.plain.slice(at)] : [said.plain, said.plain];
  if (said.asking === 'herd') said.herd(s);
  else {
    const found = pick(left, ctx.data.herds);
    if (found.length === 1) s.herd = found[0]!.id;
    const a = activityIn(right);
    if (a && a !== 'crops') s.activity = a;
  }
  if (!s.herd)
    throw ask(
      'herd',
      '¿Qué rodeo?',
      ctx.data.herds.map((h) => h.name),
    );
  if (!s.activity)
    throw ask(
      'activity',
      '¿Qué actividad hace?',
      ACTIVITIES.map((a) => ACTIVITY_LABELS[a]),
    );
  return operation(
    {
      type: 'cost.unit',
      payload: { kind: 'herd', refId: s.herd, activity: s.activity as Activity },
    },
    `${herdName(ctx, s.herd)} pasa a contarse como ${ACTIVITY_LABELS[s.activity as Activity].toLowerCase()} en los costos`,
  );
}

function shareRule(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  economicsOf(ctx);
  const text = figures(said.plain);
  if (!said.asking) {
    const concept = conceptIn(said.plain);
    if (concept) s.scope = concept;
    if (/\bagricultura\b/.test(text) && !/\bganaderia\b/.test(text)) s.crops = '1';
    // "70 a ganadería y 30 a agricultura": vale el que acompaña a ganadería.
    const near =
      /\b(\d+(?:\.\d+)?)(?: porciento)?(?: es| va| van)? (?:a|para) (?:la )?ganaderia\b/.exec(text);
    if (near) s.percent = near[1]!;
  }
  if (!s.percent) {
    const n = percentSaid(said.plain);
    if (n) s.percent = n;
  }
  if (!s.percent)
    throw ask('percent', `¿Qué porcentaje va a ${s.crops ? 'agricultura' : 'ganadería'}?`, [
      '50',
      '70',
      '100',
    ]);
  if (Number(s.percent) > 100) {
    delete s.percent;
    throw ask('percent', 'Tiene que estar entre 0 y 100. ¿Qué porcentaje?');
  }
  const cattle = s.crops ? 100 - Number(s.percent) : Number(s.percent);
  const scope = (s.scope as Concept | undefined) ?? 'all';
  return operation(
    {
      type: 'cost.rule',
      payload: {
        farmId: ctx.data.farmId,
        scope,
        cattlePercent: String(Math.round(cattle * 100) / 100),
      },
    },
    `Repartir ${scope === 'all' ? 'los gastos compartidos' : CONCEPTS[scope].toLowerCase()} de ${ctx.farmName}: ${num(cattle, 2)} % a ganadería, según días-animal, y ${num(100 - cattle, 2)} % a agricultura, según hectáreas`,
    ['Vale para todos los períodos. Las facturas y los gastos no cambian.'],
  );
}

function setPrice(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  economicsOf(ctx);
  said.date(s, 'cost.price');
  if (!said.asking) {
    const text = digitizeMoney(said.plain);
    const cat = asCategory(FIND_CATEGORY.exec(text)?.[1] ?? '');
    const crop = CROPS.find((c) => text.includes(normalize(CROP_LABELS[c])));
    s.kind = cat ? 'cattle' : 'grain';
    s.key = cat ?? crop ?? '';
    const n =
      /\b(?:a|en|vale|de|es) \$? ?(\d+(?:\.\d+)?)\b(?! ?(?:de |\/))/.exec(text)?.[1] ??
      amounts(text)[0];
    if (n) s.amount = n;
    const c = currencySaid(text);
    if (c) s.currency = c;
  } else if (said.asking === 'amount') s.amount = percentSaid(digitizeMoney(said.plain)) ?? '';
  else if (said.asking === 'currency') s.currency = currencySaid(said.plain) ?? '';
  const m = /(?:seg[uú]n|fuente)\s+(?:el\s+|la\s+)?([^,.]{2,60})$/i.exec(said.raw);
  const source = said.asking === 'source' ? said.raw.trim() : m?.[1]?.trim();
  if (source) s.source = source;
  const cattle = s.kind === 'cattle';
  const what = cattle
    ? CATEGORY_LABELS[s.key as Category].one
    : CROP_LABELS[s.key as (typeof CROPS)[number]].toLowerCase();
  const unit = cattle ? 'kilo vivo' : 'tonelada';
  if (!s.amount) throw ask('amount', `¿A cuánto está el ${unit} de ${what}?`);
  if (!s.currency) throw ask('currency', '¿En pesos o en dólares?', ['Pesos', 'Dólares']);
  if (!s.source)
    throw ask('source', '¿De dónde sale ese precio?', ['Mercado', 'Consignatario', 'Última venta']);
  const on = when(s, ctx);
  const currency = s.currency as Currency;
  return operation(
    {
      type: 'cost.price',
      payload: {
        kind: cattle ? 'cattle' : 'grain',
        key: s.key!,
        price: s.amount,
        currency,
        on,
        source: s.source,
      },
    },
    `Precio de referencia de ${what}: ${formatMoney(s.amount, currency)} por ${unit}, ${formatDate(on)}, según ${s.source}`,
    ['Se usa para valuar existencias. No registra una venta.'],
  );
}

function setOpportunity(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  economicsOf(ctx);
  const text = digitizeMoney(figures(said.plain));
  const ha = /\b(\d+(?:\.\d+)?) ?(?:hectareas?|ha)\b/.exec(text)?.[1];
  const per = /\b(?:a|en|por) \$? ?(\d+(?:\.\d+)?)(?= ?(?:pesos|dolares|usd|la|por|y|$))/.exec(
    text,
  )?.[1];
  const rate = /\b(\d+(?:\.\d+)?) ?(?:porciento|de capital|anual)/.exec(text)?.[1];
  if (ha) s.ha = ha;
  if (per && per !== ha) s.per = per;
  if (rate && rate !== per) s.rate = rate;
  const c = currencySaid(said.plain);
  if (c) s.currency = c;
  const only = percentSaid(text);
  if (said.asking && ['ha', 'per', 'rate'].includes(said.asking) && only) s[said.asking] = only;
  if (!s.ha) throw ask('ha', '¿Cuántas hectáreas propias podrías alquilar?');
  if (!s.per) throw ask('per', '¿A cuánto se alquila la hectárea por año?');
  if (!s.currency) throw ask('currency', '¿En pesos o en dólares?', ['Pesos', 'Dólares']);
  if (!s.rate)
    throw ask('rate', '¿Qué rendimiento anual tendría ese capital en otra cosa, en porcentaje?');
  const currency = s.currency as Currency;
  return operation(
    {
      type: 'cost.opportunity',
      payload: {
        farmId: ctx.data.farmId,
        landHa: s.ha,
        landPerHa: s.per,
        currency,
        capitalRate: s.rate,
      },
    },
    `Costo de oportunidad de ${ctx.farmName}: ${num(Number(s.ha), 2)} hectáreas a ${formatMoney(s.per, currency)} por año y ${num(Number(s.rate), 2)} % anual sobre el capital`,
    ['Se muestra aparte: no suma a los costos contables.'],
  );
}

function newAsset(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  economicsOf(ctx);
  said.date(s, 'asset.create');
  const text = digitizeMoney(said.plain);
  if (!said.asking) {
    const name =
      /\b(?:bien(?: de uso)?|amortiza\w*) (?:el |la |un |una )?([a-z][a-z0-9 ]*?)(?= (?:por|a|en|de|comprad\w*|que)\b|$)/.exec(
        said.plain,
      )?.[1];
    if (name) s.name = title(name);
    const [amount] = amounts(text);
    if (amount) s.amount = amount;
  } else if (said.asking === 'name') s.name = title(said.raw.trim());
  const years = /\b(\d+) anos?\b/.exec(said.text)?.[1];
  if (years) s.years = years;
  else if (said.asking === 'years') s.years = percentSaid(said.plain) ?? '';
  const c = currencySaid(said.plain);
  if (c) s.currency = c;
  if (!s.name) throw ask('name', '¿Qué bien es?');
  if (!s.currency)
    throw ask('currency', '¿El importe es en pesos o en dólares?', ['Pesos', 'Dólares']);
  if (!s.years)
    throw ask('years', '¿En cuántos años se amortiza?', ['5 años', '10 años', '20 años']);
  if (!s.date) throw ask('date', '¿Qué día se compró?', ['Hoy']);
  const [machine, ...more] = pick(normalize(s.name), ctx.data.machines);
  const linked = machine && more.length === 0 ? machine : undefined;
  const currency = s.currency as Currency;
  return operation(
    {
      type: 'asset.create',
      payload: {
        farmId: ctx.data.farmId,
        name: s.name,
        ...(linked ? { machineId: linked.id } : {}),
        cost: Number(s.amount).toFixed(2),
        currency,
        boughtOn: s.date,
        lifeYears: Number(s.years),
      },
    },
    `Bien ${s.name}${linked ? `, que es la máquina ${linked.name}` : ''}: ${formatMoney(s.amount!, currency)}, comprado el ${formatDate(s.date)}, se amortiza en ${s.years} años`,
    ['No registra la compra ni un pago: solo reparte el valor en el tiempo.'],
  );
}

function dropAsset(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const e = economicsOf(ctx);
  if (!said.asking) said.date(s, 'asset.retire');
  const list = e.assets.filter((a) => !a.retiredOn && a.farmId === ctx.data.farmId);
  if (list.length === 0)
    throw decline(`No hay bienes cargados en ${ctx.farmName}. No guardé nada.`);
  if (said.asking === 'reason') s.reason = said.raw.trim();
  else {
    const [found] = pick(said.text, list, true);
    if (found) s.asset = found.id;
  }
  const asset = list.find((a) => a.id === s.asset);
  if (!asset)
    throw ask(
      'asset',
      '¿Qué bien?',
      list.map((a) => a.name),
    );
  if (!s.reason || s.reason.length < 3)
    throw ask('reason', '¿Por qué se da de baja?', ['Se vendió', 'Se rompió', 'Ya no se usa']);
  const retiredOn = when(s, ctx);
  return operation(
    { type: 'asset.retire', payload: { assetId: asset.id, retiredOn, reason: s.reason } },
    `Dar de baja ${asset.name}, ${formatDate(retiredOn)}: deja de amortizarse. Motivo: ${s.reason}`,
  );
}

function setBudget(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  economicsOf(ctx);
  const text = digitizeMoney(said.plain);
  if (!said.asking || said.asking === 'line') {
    const line: BudgetLine | undefined = /\bventas? de (hacienda|terneros|novillos)\b/.test(text)
      ? 'cattle_income'
      : /\bventas? de (granos?|soja|maiz|trigo)\b/.test(text)
        ? 'grain_income'
        : (conceptIn(text) ?? (/\botros gastos\b/.test(text) ? 'other' : undefined));
    if (line) s.line = line;
  }
  if (!said.asking) {
    const [n] = amounts(text);
    if (n) s.amount = n;
  } else if (said.asking === 'amount') s.amount = percentSaid(text) ?? '';
  const c = currencySaid(text);
  if (c) s.currency = c;
  if (!said.asking || said.asking === 'month') {
    const now = ctx.today.slice(0, 7);
    // El presupuesto mira hacia adelante: un mes ya pasado es el del año que viene.
    const next = (i: number, from = now) => {
      let y = Number(from.slice(0, 4));
      const mm = String(i + 1).padStart(2, '0');
      if (`${y}-${mm}` < from) y++;
      return `${y}-${mm}`;
    };
    const said2 = MONTHS.flatMap((m, i) => {
      const at = text.search(new RegExp(`\\b${m}\\b`));
      return at < 0 ? [] : [{ i, at }];
    }).sort((a, b) => a.at - b.at);
    if (said2[0]) {
      s.from = next(said2[0].i);
      s.to = said2[1] ? next(said2[1].i, s.from) : s.from;
    } else if (/\beste mes\b/.test(text)) s.from = s.to = now;
    else if (/\b(mes que viene|proximo mes)\b/.test(text)) s.from = s.to = addMonths(now, 1);
    else if (/\b(este ano|resto del ano)\b/.test(text)) {
      s.from = now;
      s.to = `${now.slice(0, 4)}-12`;
    } else if (/\bproximos (\d+|doce|seis|tres) meses\b/.test(said.text)) {
      const n = Number(/\bproximos (\d+)/.exec(said.text)?.[1] ?? 12);
      s.from = addMonths(now, 1);
      s.to = addMonths(now, Math.min(n, 24));
    }
  }
  if (!s.line)
    throw ask(
      'line',
      '¿De qué es el presupuesto?',
      (['feed', 'health', 'labor', 'fuel', 'inputs', 'cattle_income'] as const).map(budgetLabel),
    );
  if (!s.amount) throw ask('amount', '¿Cuánto por mes?');
  if (!s.from || !s.to)
    throw ask('month', '¿Para qué meses?', [
      'Este mes',
      'El mes que viene',
      'Los próximos 12 meses',
    ]);
  if (!s.currency) throw ask('currency', '¿En pesos o en dólares?', ['Pesos', 'Dólares']);
  const line = s.line as BudgetLine;
  const currency = s.currency as Currency;
  return operation(
    {
      type: 'budget.set',
      payload: {
        farmId: ctx.data.farmId,
        line,
        from: s.from,
        to: s.to,
        amount: Number(s.amount).toFixed(2),
        currency,
      },
    },
    `Presupuesto de ${budgetLabel(line).toLowerCase()} en ${ctx.farmName}: ${formatMoney(s.amount, currency)} ${s.from === s.to ? `para ${monthName(s.from)}` : `por mes, de ${monthName(s.from)} a ${monthName(s.to)}`}`,
    ['Si esos meses ya tenían un presupuesto para eso, lo reemplaza.'],
  );
}

const entryLabel = (x: CostEntry) =>
  `${x.label}, ${x.amount === null ? 'sin precio' : formatMoney(x.amount, x.currency)}, ${formatDate(x.on)}`;
function fixEntry(said: Said, s: Slots, ctx: AssistantContext): Interpretation {
  const e = economicsOf(ctx);
  const list = e.entries.filter((x) => x.farmId === null || x.farmId === ctx.data.farmId);
  if (!said.asking) {
    if (/\b(exclu\w*|sac\w*)\b/.test(said.plain)) s.off = '1';
    // Lo que sigue a la última "a" o "en" es el destino; lo de antes, el gasto.
    const m = /^(.*)\b(?:al?|en) (?:la |el |rodeo |centro )*(.+)$/.exec(said.plain);
    const [what, where] = m && !s.off ? [m[1]!, m[2]!] : [said.plain, ''];
    const target = where && targetIn(where, e, ctx);
    if (target) [s.kind, s.target] = target;
    const words = what.replace(
      /\b(imput\w*|reasign\w*|pas\w*|exclu\w*|sac\w*|gastos?|facturas?|costos?|como|del?|los|las)\b/g,
      ' ',
    );
    const named = pick(
      words.trim(),
      list.map((x) => ({ id: x.key, name: x.label })),
      true,
    );
    const concept = conceptIn(words);
    const found = new Set(
      named.length > 0
        ? named.map((x) => x.id)
        : list.filter((x) => x.concept === concept).map((x) => x.key),
    );
    if (found.size === 1) s.key = [...found][0]!;
    else if (found.size > 1)
      throw ask('entry', '¿Cuál de estos?', list.filter((x) => found.has(x.key)).map(entryLabel));
  } else if (said.asking === 'entry') {
    const same = list.find((x) => normalize(entryLabel(x)) === said.plain);
    if (same) s.key = same.key;
  } else if (said.asking === 'target') {
    const target = targetIn(said.plain, e, ctx);
    if (target) [s.kind, s.target] = target;
  } else if (said.asking === 'reason') s.reason = said.raw.trim().slice(0, 118);
  const entry = list.find((x) => x.key === s.key);
  if (!entry) {
    if (list.length === 0)
      throw decline('No hay costos registrados para corregir. No guardé nada.');
    throw ask('entry', '¿Qué gasto?', list.map(entryLabel));
  }
  if (!s.off && !s.target)
    throw ask('target', '¿A dónde va?', [
      ...ctx.data.herds.map((h) => h.name),
      ...e.centers.map((c) => c.name),
    ]);
  if (!s.reason || s.reason.length < 3)
    throw ask('reason', '¿Cuál es el motivo?', ['Estaba mal imputado', 'Está repetido']);
  const name =
    s.kind === 'herd'
      ? herdName(ctx, s.target!)
      : s.kind === 'crop'
        ? cropName(ctx, s.target!)
        : s.kind === 'machine'
          ? (ctx.data.machines.find((x) => x.id === s.target)?.name ?? '')
          : (e.centers.find((x) => x.id === s.target)?.name ?? '');
  return operation(
    {
      type: 'cost.correct',
      payload: {
        key: entry.key,
        ...(s.off
          ? { excluded: true }
          : {
              target: { kind: s.kind as 'herd' | 'crop' | 'machine' | 'center', id: s.target! },
            }),
        reason: s.reason,
      },
    },
    `Corregir la imputación de ${entryLabel(entry)}: ${s.off ? 'deja de contar como costo' : `va a ${name}`}. Motivo: ${s.reason}`,
    ['La factura o el gasto original no cambian.'],
  );
}
function targetIn(text: string, e: Economics, ctx: AssistantContext): [string, string] | null {
  for (const [kind, list] of [
    ['herd', ctx.data.herds],
    ['center', e.centers],
    ['machine', ctx.data.machines],
    ['crop', ctx.data.crops.map((c) => ({ id: c.id, name: CROP_LABELS[c.crop] }))],
  ] as const) {
    const found = pick(text, list);
    if (found.length === 1) return [kind, found[0]!.id];
  }
  return null;
}

export const COST_TOOLS = {
  'cost.query': query,
  'cost.simulate': simulation,
  'cost.center': newCenter,
  'cost.unit': setActivity,
  'cost.rule': shareRule,
  'cost.correct': fixEntry,
  'cost.price': setPrice,
  'cost.opportunity': setOpportunity,
  'asset.create': newAsset,
  'asset.retire': dropAsset,
  'budget.set': setBudget,
};
