import {
  CROP_LABELS,
  DOCUMENT_KINDS,
  DOCUMENTS,
  formatDate,
  seesDocument,
  type DocumentLink,
  type DocumentRecord,
  type Farm,
  type Snapshot,
} from '@estancia/domain';
import type { FormSpec, Values } from './index.ts';

/** A qué está adjunto un papel, en palabras. */
export function linkName(link: DocumentRecord['link'], data: Snapshot): string | null {
  if (!link) return null;
  if (link.kind === 'herd') return data.herds.find((h) => h.id === link.id)?.name ?? 'Rodeo';
  if (link.kind === 'machine')
    return data.machines.find((m) => m.id === link.id)?.name ?? 'Máquina';
  if (link.kind === 'animal') {
    const a = data.animals.find((x) => x.id === link.id);
    return a ? `Caravana ${a.visualTag ?? a.eid}` : 'Animal';
  }
  if (link.kind === 'crop') {
    const c = data.crops.find((x) => x.id === link.id);
    const place = data.paddocks.find((p) => p.id === c?.paddockId)?.name;
    return c ? `${CROP_LABELS[c.crop]}, ${place}` : 'Cultivo';
  }
  const b = data.finance?.bills.find((x) => x.id === link.id);
  const who = data.partners.find((p) => p.id === b?.partnerId)?.name;
  return b ? `Factura de ${who}, ${formatDate(b.issuedOn)}` : 'Factura';
}

const ANIMAL = 'animal';
export function documentSpecs(data: Snapshot, farm: Farm | null, today: string) {
  const own = <T extends { farmId: string; id: string }>(kind: DocumentLink, list: readonly T[]) =>
    list
      .filter((x) => x.farmId === farm?.id)
      .map((x) => ({ value: `${kind}:${x.id}`, label: linkName({ kind, id: x.id }, data)! }));
  return {
    documentAdd: (_: Values): FormSpec => ({
      title: 'Guardar papel o foto',
      submit: 'Guardar',
      more: 'Agregar fecha o adjuntarlo a un registro',
      initial: {},
      fields: (v) => {
        // Sin finanzas a la vista no hay papeles económicos para elegir ni para adjuntar.
        const sees = (kind: (typeof DOCUMENT_KINDS)[number], link?: DocumentLink) =>
          seesDocument(data.role, data.finance !== null, kind, link);
        const kinds = DOCUMENT_KINDS.filter((k) => sees(k));
        const chosen = kinds.find((k) => k === v.kind);
        const kind = chosen ?? 'other';
        const links = [
          ...(sees(kind, 'machine') ? own('machine', data.machines) : []),
          ...(sees(kind, 'herd') ? own('herd', data.herds) : []),
          ...(sees(kind, 'crop') ? own('crop', data.crops) : []),
          ...(sees(kind, 'bill') ? own('bill', data.finance?.bills.slice(0, 60) ?? []) : []),
          ...(sees(kind, 'animal') && data.animals.some((a) => a.farmId === farm?.id)
            ? [{ value: ANIMAL, label: 'Un animal, por caravana' }]
            : []),
        ];
        return [
          {
            name: 'kind',
            label: 'Tipo',
            type: 'select',
            // Arranca sin elegir: el tipo decide quién lo va a ver.
            options: [
              { value: '', label: 'Elegí el tipo' },
              ...kinds.map((k) => ({ value: k, label: DOCUMENTS[k].label })),
            ],
            hint: DOCUMENTS[kind].money
              ? 'Lo ve solo quien administra toda la organización.'
              : undefined,
          },
          { name: 'name', label: 'Nombre', hint: 'Como lo buscarías después.' },
          {
            name: 'expires',
            label: 'Vence',
            type: 'date',
            optional: true,
            hint: 'Si vence, queda agendado en el calendario.',
          },
          {
            name: 'issued',
            label: 'Fecha del papel',
            type: 'date',
            max: today,
            optional: true,
            more: true,
          },
          links.length > 0 && {
            name: 'link',
            label: 'Adjuntar a',
            type: 'select',
            optional: true,
            options: links,
            more: true,
          },
          v.link === ANIMAL && { name: 'tag', label: 'Caravana', more: true },
        ];
      },
      build: (v) => {
        const [kind, id] = (v.link ?? '').split(':');
        const said = (v.tag ?? '').trim().toLowerCase();
        const animal =
          v.link === ANIMAL
            ? data.animals.find(
                (a) =>
                  a.farmId === farm?.id &&
                  [a.visualTag, a.eid].some((t) => t && t.toLowerCase() === said),
              )
            : undefined;
        if (v.link === ANIMAL && !animal)
          throw new Error(`No encontré la caravana ${v.tag ?? ''} en este campo`);
        return {
          type: 'document.add',
          payload: {
            farmId: farm?.id ?? '',
            fileId: v.file,
            kind: v.kind,
            name: v.name,
            ...(v.issued ? { issuedOn: v.issued } : {}),
            ...(v.expires ? { expiresOn: v.expires } : {}),
            ...(animal
              ? { link: { kind: 'animal', id: animal.id } }
              : id
                ? { link: { kind, id } }
                : {}),
          },
        };
      },
      done: () => 'Papel guardado.',
    }),
  };
}
/** Nombre inicial a partir del archivo: "Poliza_tractor-2027.pdf" pasa a "Poliza tractor 2027". */
export const nameOf = (file: string) =>
  file
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim()
    .slice(0, 120);
