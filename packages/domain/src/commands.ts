import { z } from 'zod';

/** Decimales como texto: nunca pasan por coma flotante antes de llegar a la base. */
const decimal = (intDigits: number, scale: number, message: string) =>
  z
    .string()
    .trim()
    .regex(new RegExp(`^\\d{1,${intDigits}}(\\.\\d{1,${scale}})?$`), message)
    .refine((v) => Number(v) > 0, 'Tiene que ser mayor que cero');

export const quantitySchema = decimal(9, 3, 'Escribí una cantidad, por ejemplo 20 o 12.5');
export const moneySchema = decimal(12, 2, 'Escribí un importe, por ejemplo 150000.50');
export const dateSchema = z.iso.date('Escribí una fecha válida');
export const CURRENCIES = ['ARS', 'USD'] as const;

export const forageReceiveSchema = z
  .strictObject({
    warehouseId: z.uuid(),
    itemId: z.uuid(),
    quantity: quantitySchema,
    occurredOn: dateSchema,
    unitWeightKg: decimal(5, 2, 'Escribí el peso en kilos').optional(),
    totalCost: moneySchema.optional(),
    currency: z.enum(CURRENCIES).optional(),
    note: z.string().trim().max(300).optional(),
  })
  .refine((v) => (v.totalCost === undefined) === (v.currency === undefined), {
    path: ['currency'],
    message: 'El costo necesita importe y moneda',
  });

export const forageConsumeSchema = z.strictObject({
  warehouseId: z.uuid(),
  itemId: z.uuid(),
  quantity: quantitySchema,
  occurredOn: dateSchema,
  note: z.string().trim().max(300).optional(),
});

export const stockReverseSchema = z.strictObject({
  movementId: z.uuid(),
  reason: z.string().trim().min(3, 'Contá por qué se corrige').max(300),
});

export const CHANNELS = ['web', 'mobile', 'voice', 'text'] as const;
export type Channel = (typeof CHANNELS)[number];

export const commandBodySchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('forage.receive'), payload: forageReceiveSchema }),
  z.strictObject({ type: z.literal('forage.consume'), payload: forageConsumeSchema }),
  z.strictObject({ type: z.literal('stock.reverse'), payload: stockReverseSchema }),
]);
export type CommandBody = z.infer<typeof commandBodySchema>;
export type CommandType = CommandBody['type'];

export const commandEnvelopeSchema = z.strictObject({
  commandId: z.uuid(),
  channel: z.enum(['web', 'mobile']),
  command: commandBodySchema,
});
export type CommandEnvelope = z.infer<typeof commandEnvelopeSchema>;

/** Fecha de hoy en el huso horario del campo, no en el del servidor. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function formatDate(isoDate: string): string {
  const [y, m, d] = isoDate.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}
