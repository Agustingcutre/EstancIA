import { z } from 'zod';
import { can, type Permission, type Role } from './permissions.ts';

/**
 * Papeles y fotos. El tipo decide quién los ve: `money` exige acceso a las finanzas de toda la
 * organización, y no se nombran en el calendario ni en la historia.
 */
export const DOCUMENTS = {
  invoice: { label: 'Factura o comprobante', needs: 'finance.read', money: true },
  contract: { label: 'Contrato', needs: 'finance.read', money: true },
  tax: { label: 'Impuestos y trámites', needs: 'finance.read', money: true },
  insurance: { label: 'Seguro', needs: 'machine.read', money: false },
  license: { label: 'Habilitación o patente', needs: 'machine.read', money: false },
  transit: { label: 'Guía o documento de tránsito', needs: 'cattle.read', money: false },
  health: { label: 'Análisis o certificado sanitario', needs: 'cattle.read', money: false },
  soil: { label: 'Análisis de suelo o de cultivo', needs: 'crop.read', money: false },
  photo: { label: 'Foto', needs: 'farm.read', money: false },
  other: { label: 'Otro papel', needs: 'farm.read', money: false },
} as const satisfies Record<string, { label: string; needs: Permission; money: boolean }>;
export type DocumentKind = keyof typeof DOCUMENTS;
export const DOCUMENT_KINDS = Object.keys(DOCUMENTS) as [DocumentKind, ...DocumentKind[]];

/** A qué se adjunta. Se ve solo si además se ve aquello a lo que está adjunto. */
export const DOCUMENT_LINKS = {
  herd: 'cattle.read',
  animal: 'cattle.read',
  machine: 'machine.read',
  crop: 'crop.read',
  bill: 'finance.read',
} as const satisfies Record<string, Permission>;
export type DocumentLink = keyof typeof DOCUMENT_LINKS;
export const DOCUMENT_LINK_KINDS = Object.keys(DOCUMENT_LINKS) as [DocumentLink, ...DocumentLink[]];

export const isMoneyDocument = (kind: DocumentKind, link?: DocumentLink | null) =>
  DOCUMENTS[kind].money || link === 'bill';
/** `wholeOrg`: la persona entra a todos los campos. */
export const seesDocument = (
  role: Role,
  wholeOrg: boolean,
  kind: DocumentKind,
  link?: DocumentLink | null,
) =>
  can(role, DOCUMENTS[kind].needs) &&
  (!link || can(role, DOCUMENT_LINKS[link])) &&
  (!isMoneyDocument(kind, link) || (can(role, 'finance.read') && wholeOrg));

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const FILE_TYPES = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
} as const;
export type FileType = keyof typeof FILE_TYPES;
const FILE_TYPE_LIST = Object.keys(FILE_TYPES) as [FileType, ...FileType[]];

/** El tipo sale del contenido, no del nombre ni de lo que declara quien lo sube. */
export function sniffFile(b: Uint8Array): FileType | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.slice(from, to));
  if (ascii(0, 5) === '%PDF-') return 'application/pdf';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && ascii(1, 8) === 'PNG\r\n\x1a\n') return 'image/png';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

export const documentAddSchema = z
  .strictObject({
    farmId: z.uuid(),
    fileId: z.uuid('Elegí un archivo'),
    kind: z.enum(DOCUMENT_KINDS, 'Elegí el tipo'),
    name: z.string().trim().min(2, 'Escribí un nombre para encontrarlo').max(120),
    issuedOn: z.iso.date().optional(),
    expiresOn: z.iso.date().optional(),
    link: z.strictObject({ kind: z.enum(DOCUMENT_LINK_KINDS), id: z.uuid() }).optional(),
  })
  .refine((v) => !v.issuedOn || !v.expiresOn || v.expiresOn >= v.issuedOn, {
    path: ['expiresOn'],
    message: 'El vencimiento no puede ser anterior a la fecha del papel',
  });

export const documentSchema = z.object({
  id: z.uuid(),
  eventId: z.uuid(),
  farmId: z.uuid(),
  kind: z.enum(DOCUMENT_KINDS),
  name: z.string(),
  issuedOn: z.string().nullable(),
  expiresOn: z.string().nullable(),
  link: z.object({ kind: z.enum(DOCUMENT_LINK_KINDS), id: z.uuid() }).nullable(),
  type: z.enum(FILE_TYPE_LIST),
  bytes: z.number(),
  addedOn: z.string(),
  addedBy: z.string(),
});
export type DocumentRecord = z.infer<typeof documentSchema>;
export const uploadedFileSchema = z.object({
  fileId: z.uuid(),
  type: z.enum(FILE_TYPE_LIST),
  bytes: z.number(),
});
export const formatBytes = (n: number) =>
  n >= 1024 * 1024
    ? `${(n / 1024 / 1024).toLocaleString('es-AR', { maximumFractionDigits: 1 })} MB`
    : `${Math.max(1, Math.round(n / 1024)).toLocaleString('es-AR')} KB`;
