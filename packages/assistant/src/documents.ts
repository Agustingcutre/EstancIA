import {
  addDays,
  addMonths,
  DOCUMENTS,
  formatDate,
  monthName,
  relativeDay,
  type DocumentRecord,
  type Tool,
} from '@estancia/domain';
import type { AssistantContext } from './context.ts';
import type { Interpretation } from './interpret.ts';
import { decline, QUESTION, type Said, type Slots } from './kit.ts';
import { periodSaid } from './money.ts';
import { contentTokens } from './text.ts';

const PAPER =
  /\b(papel(es|eria)?|documentos?|documentacion|poliza\w*|seguros?|contratos?|certificados?|comprobantes?|patentes?|habilitacion\w*|escrituras?|carnets?|vtv|pdf|fotos?)\b/;
const KEEP =
  /\b(guard\w*|sub(i|ir|ime|amos)|adjunt\w*|escane\w*|carg(a|ar|ame|ue|uemos)|agreg\w*)\b/;
const REPORT = /\b(reportes?|informes?)\b/;
const MONEY = /\b(pag\w*|gast\w*|cost\w*|cuanto|cobr\w*|rentab\w*|iva|presupuest\w*)\b/;

export function detectDocuments(said: Said): Tool | null {
  const { plain, raw } = said;
  // "Informe de costos" o "cuánto pagamos de seguro" los contesta quien lleva las cuentas.
  if (MONEY.test(plain)) return null;
  if (/\b(plano|kml|kmz|geojson)\b/.test(plain)) return 'paddock.plan';
  if (REPORT.test(plain)) return 'report.open';
  if (!PAPER.test(plain)) return null;
  if (KEEP.test(plain)) return 'document.add';
  return raw.includes('?') ||
    QUESTION.test(plain) ||
    /\b(busc\w*|abri\w*|mostr\w*|vence\w*|vencid\w*)\b/.test(plain)
    ? 'document.query'
    : null;
}

/** Palabras que nombran el pedido y no el papel buscado. */
const ASKING = new Set(
  `que cual cuando cuale vence vencen vencer vencido vencida vencimiento papel papele documento documentacion papeleria hay
  tenemo tengo busca buscame buscar abri abrime mostrame mostra decime foto pdf esta este mes semana
  proximo proxima mi me lo la se guardado guardada todo`.split(/\s+/),
);
const linked = (d: DocumentRecord, { data }: AssistantContext) =>
  [...data.machines, ...data.herds].find((x) => x.id === d.link?.id)?.name ?? '';

function query(said: Said, _s: Slots, ctx: AssistantContext): Interpretation {
  const { documents } = ctx.data;
  const { today } = ctx;
  const open = { screen: 'documentos' as const };
  if (documents.length === 0)
    return {
      kind: 'answer',
      text: `En ${ctx.farmName} no hay papeles guardados que puedas ver.`,
      open,
    };
  const due = (d: DocumentRecord) =>
    d.expiresOn === null
      ? 'sin vencimiento cargado'
      : d.expiresOn < today
        ? `venció el ${formatDate(d.expiresOn)}`
        : `vence ${relativeDay(d.expiresOn, today)}, el ${formatDate(d.expiresOn)}`;
  const say = (list: readonly DocumentRecord[]) =>
    list
      .slice(0, 6)
      .map((d) => `${d.name}, ${due(d)}`)
      .join('; ') + (list.length > 6 ? `; y ${list.length - 6} más` : '');
  const asked = contentTokens(said.plain).filter((w) => !ASKING.has(w));
  if (asked.length > 0) {
    const scored = documents.map((d) => {
      const own = new Set(contentTokens(`${d.name} ${DOCUMENTS[d.kind].label} ${linked(d, ctx)}`));
      return { d, hits: asked.filter((w) => own.has(w)).length };
    });
    const best = Math.max(...scored.map((x) => x.hits));
    const found = scored.filter((x) => x.hits === best && best > 0).map((x) => x.d);
    return {
      kind: 'answer',
      text:
        found.length > 0
          ? `Encontré ${found.length === 1 ? 'este papel' : `${found.length} papeles`}: ${say(found)}.`
          : `No encontré ningún papel con ese nombre en ${ctx.farmName}. Hay ${documents.length} ${documents.length === 1 ? 'guardado' : 'guardados'}.`,
      open,
    };
  }
  const limit = addDays(today, 60);
  const soon = documents
    .filter((d) => d.expiresOn !== null && d.expiresOn <= limit)
    .sort((a, b) => a.expiresOn!.localeCompare(b.expiresOn!));
  return {
    kind: 'answer',
    text:
      soon.length > 0
        ? `Papeles vencidos o que vencen en 60 días: ${say(soon)}.`
        : `Hay ${documents.length} ${documents.length === 1 ? 'papel guardado' : 'papeles guardados'} en ${ctx.farmName} y ninguno vence en los próximos 60 días.`,
    open,
  };
}

/** El archivo se elige en pantalla: la voz lleva hasta ahí, no inventa que lo guardó. */
const add = (): Interpretation => ({
  kind: 'answer',
  text: 'Para guardarlo necesito el archivo o la foto. Abrí Documentos, elegilo y completá el nombre y el vencimiento. Todavía no guardé nada.',
  open: { screen: 'documentos' },
});

function report(said: Said, _s: Slots, ctx: AssistantContext): Interpretation {
  const now = ctx.today.slice(0, 7);
  const { plain } = said;
  const back = /\bultim[oa]s? (\d{1,2}|trimestre|semestre|ano)\b/.exec(plain)?.[1];
  const n = { trimestre: 3, semestre: 6, ano: 12 }[back ?? ''] ?? (back ? Number(back) : undefined);
  if (n !== undefined && (n < 1 || n > 24)) throw decline('Los informes van de 1 a 24 meses.');
  const p = n ? { from: addMonths(now, 1 - n), to: now } : periodSaid(plain, ctx.today);
  const from = p && p.from > '1' ? p.from : now;
  const to = p && p.from > '1' ? p.to : now;
  const name = from === to ? monthName(from) : `${monthName(from)} a ${monthName(to)}`;
  const send = /\b(mand\w*|envi\w*|pasa\w*|whatsapp|correo|mail)\b/.test(plain)
    ? ' No lo envío solo: eso está pendiente de un proveedor. Podés compartirlo vos desde ahí.'
    : '';
  return {
    kind: 'answer',
    text: `Informe de ${ctx.farmName}, ${name}. Abrilo para ver hacienda, insumos, lluvias y lo demás que tu rol permite.${send}`,
    open: { screen: 'reportes', from, to },
  };
}

/** El plano sale de un archivo o de una foto que se marca a mano: la voz solo indica dónde. */
const plan = (): Interpretation => ({
  kind: 'answer',
  text: 'El plano se maneja en Mapa, desde la web. Con Importar plano podés usar un archivo KML, KMZ o GeoJSON, o una foto con tres puntos de ubicación conocida. Desde ahí también se descarga. No cambié nada.',
});

export const DOCUMENT_TOOLS = {
  'paddock.plan': plan,
  'document.query': query,
  'document.add': add,
  'report.open': report,
};
