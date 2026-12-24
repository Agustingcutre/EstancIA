import { commandBodySchema, type Draft, type Quote } from '@estancia/domain';
import { describe, expect, it } from 'vitest';
import { interpret, type AssistantContext } from '../src/index.ts';
import { ctx as plain, FARM, id } from './fixture.ts';

const [SUR, COOP, FUEL, UREA, VIEJA] = [id(301), id(302), id(303), id(304), id(305)];
const ctx: AssistantContext = {
  ...plain,
  data: {
    ...plain.data,
    partners: [
      { id: SUR, name: 'Agro del Sur', taxId: null },
      { id: COOP, name: 'Cooperativa Ficticia', taxId: null },
    ],
    supplies: [
      { id: FUEL, kind: 'fuel', name: 'Gasoil', unit: 'litro' },
      { id: UREA, kind: 'agro_input', name: 'Urea', unit: 'kg' },
    ],
  },
};
const quote = (n: number, partnerId: string, unitPrice: string, x: Partial<Quote> = {}): Quote => ({
  id: id(n),
  eventId: id(n + 50),
  farmId: FARM,
  partnerId,
  itemId: UREA,
  unitPrice,
  currency: 'ARS',
  quantity: null,
  quotedOn: '2026-12-20',
  validUntil: null,
  delivered: null,
  paymentDays: null,
  note: null,
  ordered: false,
  ...x,
});
const quoted: AssistantContext = {
  ...ctx,
  data: {
    ...ctx.data,
    quotes: [
      quote(401, SUR, '940.0000', { delivered: true }),
      quote(402, COOP, '905.0000', { delivered: false }),
      { ...quote(403, SUR, '1.0000', { validUntil: '2026-12-01' }), itemId: FUEL, id: VIEJA },
    ],
  },
};
const say = (text: string, c = ctx, draft?: Draft) => interpret(text, c, draft);
const op = (text: string, c = ctx, draft?: Draft) => {
  const r = say(text, c, draft);
  if (r.kind !== 'operation') throw new Error(`${text}: ${JSON.stringify(r)}`);
  expect(commandBodySchema.safeParse(r.command).success).toBe(true);
  return r;
};
const answer = (text: string, c = quoted) => {
  const r = say(text, c);
  if (r.kind !== 'answer') throw new Error(`${text}: ${JSON.stringify(r)}`);
  return r.text;
};

describe('cotizaciones hablando', () => {
  it('toma precio, condiciones y vencimiento sin confundirlos', () => {
    const r = op(
      'Agro del Sur cotizó la urea a 900 pesos el kilo, puesta en el campo, a 30 días, vale hasta el 30 de diciembre',
    );
    expect(r.command).toEqual({
      type: 'purchase.quote',
      payload: {
        farmId: FARM,
        partnerId: SUR,
        itemId: UREA,
        unitPrice: '900',
        currency: 'ARS',
        quotedOn: '2026-12-23',
        validUntil: '2026-12-30',
        delivered: true,
        paymentDays: 30,
      },
    });
  });
  it('separa la cantidad del precio y no supone el flete', () => {
    const r = op('La cooperativa ficticia nos pasó precio por 2000 litros de gasoil a 1.150 pesos');
    expect(r.command.payload).toMatchObject({ quantity: '2000', unitPrice: '1150', itemId: FUEL });
    expect(r.command.payload).not.toHaveProperty('delivered');
    expect(r.summary).toMatch(/no aclaró el flete/i);
  });
  it('pregunta la moneda y el precio que falten', () => {
    const q = say('Agro del Sur cotizó la urea a 900');
    if (q.kind !== 'question') throw new Error(JSON.stringify(q));
    expect(q.text).toMatch(/pesos o en dólares/);
    expect(op('Dólares', ctx, q.draft).command.payload).toMatchObject({
      currency: 'USD',
      unitPrice: '900',
    });
    const p = say('Anotá una cotización de urea de Agro del Sur');
    if (p.kind !== 'question') throw new Error(JSON.stringify(p));
    expect(p.text).toMatch(/A cuánto/);
    expect(op('950 pesos', ctx, p.draft).command.payload).toMatchObject({ unitPrice: '950' });
  });
  it('compara, avisa por el flete y no usa las vencidas', () => {
    expect(answer('¿Quién tiene la urea más barata?')).toMatch(
      /Cooperativa Ficticia a .*905.*precio más bajo.*Agro del Sur.*no todas incluyen el flete/s,
    );
    expect(answer('¿Qué cotizaciones tenemos de gasoil?')).toMatch(/ya vencieron/);
    expect(answer('¿Qué cotizaciones tenemos?', ctx)).toMatch(/No hay cotizaciones/);
    const blind = { ...ctx, data: { ...ctx.data, quotes: null } };
    expect(answer('¿Qué cotizaciones tenemos?', blind)).toMatch(/Tu rol/);
  });
  it('un pedido sin precio usa el cotizado y lo dice; con precio dicho, manda el dicho', () => {
    const r = op('Pedimos 3000 kilos de urea a Agro del Sur', quoted);
    expect(r.command.payload).toMatchObject({
      lines: [{ itemId: UREA, quantity: '3000', unitPrice: '940', quoteId: id(401) }],
    });
    expect(r.summary).toMatch(/precio que cotizó/);
    const own = op('Pedimos 3000 kilos de urea a Agro del Sur a 920 pesos el kilo', quoted);
    expect(JSON.stringify(own.command)).not.toMatch(/quoteId/);
    // La vencida no se usa.
    const fuel = op('Pedimos 100 litros de gasoil a Agro del Sur', quoted);
    expect(JSON.stringify(fuel.command)).not.toMatch(/unitPrice/);
  });
  it('no confunde lo pendiente ni el dólar con una cotización', () => {
    for (const t of ['Hay que pedir cotización de urea mañana', 'El dólar cotizó a 1500'])
      expect(JSON.stringify(say(t))).not.toMatch(/purchase\.quote/);
  });
});
