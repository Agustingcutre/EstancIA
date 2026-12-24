import { packPlural, unpack, UNIT_LABELS } from '@estancia/domain';
import type { AssistantContext } from './context.ts';
import { contentTokens, normalize, singular } from './text.ts';

/** Envases de los que se sabe que no son una unidad del catálogo. */
const CONTAINERS =
  'bidon(?:es)?|tambor(?:es)?|baldes?|frascos?|bolsas?|tachos?|latas?|botellas?|big bags?';

/**
 * Pasa lo dicho en envases a la unidad del artículo: "3 bidones de glifosato" son "60 litros de
 * glifosato". Si no se sabe cuánto trae, saca el número: "3" no puede terminar siendo 3 litros.
 */
export function unpackSaid(text: string, ctx: AssistantContext): string {
  const { supplies, veterinary } = ctx.data;
  const items = [...supplies, ...veterinary, ...ctx.items].filter((i) => i.packName && i.packSize);
  let out = text.replace(
    new RegExp(
      `\\b(\\d+(?:\\.\\d+)?|una?) (?:${CONTAINERS}) (?:de|con) (\\d+(?:\\.\\d+)?) ?(litros?|lts?|kilos?|kg|ml|dosis|unidades)\\b`,
      'g',
    ),
    (_, n: string, size: string, unit: string) => `${unpack(/^u/.test(n) ? '1' : n, size)} ${unit}`,
  );
  const said = new Set(text.split(' ').map(singular));
  for (const name of new Set(items.map((i) => i.packName!))) {
    const re = new RegExp(
      `(?<!\\bcada )\\b(\\d+(?:\\.\\d+)?|una?) (?:${normalize(name)}|${normalize(packPlural(name))})\\b`,
      'g',
    );
    const own = items.filter((i) => i.packName === name);
    const named = own.filter((i) => contentTokens(i.name).some((w) => said.has(w)));
    const pool = named.length > 0 ? named : own;
    const same = pool.every((i) => i.packSize === pool[0]!.packSize && i.unit === pool[0]!.unit);
    // Con tamaños distintos y sin saber cuál es, se pregunta la cantidad.
    if (same)
      out = out.replace(
        re,
        (_, n: string) =>
          `${unpack(/^u/.test(n) ? '1' : n, pool[0]!.packSize!)} ${normalize(UNIT_LABELS[pool[0]!.unit].many)}`,
      );
  }
  return out.replace(new RegExp(`\\b\\d+(?:\\.\\d+)? (?=(?:${CONTAINERS})\\b)`, 'g'), '');
}
