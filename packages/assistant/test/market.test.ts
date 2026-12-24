import { describe, expect, it } from 'vitest';
import type { Listing, MarketOffer, MarketState } from '@estancia/domain';
import { interpret, type AssistantContext } from '../src/index.ts';
import { ctx as base, id } from './fixture.ts';

const party = (n: number, name: string) => ({ id: id(n), name, stars: null, reviews: 0 });
const listing: Listing = {
  ...{ id: id(900), owner: party(901, 'La Demo'), mine: true, kind: 'sell', goods: 'cattle' },
  ...{ category: 'ternero', heads: 40, kgHead: null, kgSource: null, crop: null, tons: null },
  ...{ body: null, province: 'Buenos Aires', locality: 'Tandil', toProvince: null },
  ...{ toLocality: null, from: null, until: '2027-01-10', price: '3300', priceUnit: 'kg' },
  ...{ currency: 'ARS', terms: null, private: false, status: 'open' },
};
const bid = (n: number, name: string, price: string): MarketOffer => ({
  ...{ id: id(n), listingId: id(900), bidder: party(n + 50, name), mine: false, price },
  ...{ priceUnit: 'kg', currency: 'ARS', message: null, status: 'pending', createdAt: '' },
});
const market = (extra: Partial<MarketState> = {}): AssistantContext => ({
  ...base,
  data: {
    ...base.data,
    market: {
      profile: {
        ...{ name: 'La Demo', role: 'producer', province: 'Buenos Aires', locality: 'Tandil' },
        ...{ about: null, phone: '1', code: 'ABCDEFGH', stars: null, reviews: [] },
      },
      ...{ trucks: [], listings: [], offers: [], deals: [], news: [] },
      ...extra,
    },
  },
});
const text = (said: string, c = market()) => {
  const r = interpret(said, c);
  return 'text' in r ? r.text : JSON.stringify(r);
};

describe('mercado por voz', () => {
  it('publica con lo dicho y muestra qué se va a ver', () => {
    const r = interpret('Publicá 40 terneros a 3200 pesos el kilo', market());
    expect(r).toMatchObject({
      kind: 'operation',
      command: {
        type: 'market.publish',
        payload: {
          ...{ kind: 'sell', goods: 'cattle', category: 'ternero', heads: 40 },
          ...{ price: '3200', priceUnit: 'kg', currency: 'ARS', locality: 'Tandil' },
        },
      },
    });
    expect(JSON.stringify(r)).toContain('Lo van a ver otras organizaciones');
  });
  it('pregunta lo que falta y no pone un precio que nadie dijo', () => {
    const r = interpret('Publicá terneros en el mercado', market());
    expect(r).toMatchObject({ kind: 'question', draft: { asking: 'heads' } });
    if (r.kind !== 'question') return;
    const done = interpret('40', market(), r.draft);
    expect(done).toMatchObject({ kind: 'operation' });
    expect(JSON.stringify(done)).toContain('Precio a convenir');
  });
  it('granos por tonelada', () => {
    expect(
      interpret('Publicá 90 toneladas de soja a 300 dólares la tonelada', market()),
    ).toMatchObject({
      command: {
        payload: { goods: 'grain', crop: 'soja', tons: '90', priceUnit: 'ton', currency: 'USD' },
      },
    });
  });
  it('acepta la única oferta en pie; con varias, pregunta de quién', () => {
    const one = market({ listings: [listing], offers: [bid(910, 'Frigorífico Sur', '3100')] });
    expect(interpret('Aceptá la oferta', one)).toMatchObject({
      command: { type: 'market.answer', payload: { offerId: id(910), answer: 'accept' } },
    });
    const two = market({
      listings: [listing],
      offers: [bid(910, 'Frigorífico Sur', '3100'), bid(911, 'Invernada Norte', '3000')],
    });
    const r = interpret('Rechazá la oferta', two);
    expect(r).toMatchObject({ kind: 'question', options: ['Frigorífico Sur', 'Invernada Norte'] });
    if (r.kind !== 'question') return;
    expect(interpret('Invernada Norte', two, r.draft)).toMatchObject({
      command: { payload: { offerId: id(911), answer: 'reject' } },
    });
    expect(text('¿Tengo ofertas?', two)).toMatch(/Frigorífico Sur, \$ 3\.100 por kilo/);
  });
  it('sin perfil o sin acceso, lo explica y no publica', () => {
    expect(text('Publicá 40 terneros', market({ profile: null }))).toContain(
      'Todavía no completaste',
    );
    expect(text('Publicá 40 terneros', base)).toContain('toda la organización');
    expect(text('Publicá que necesito un flete', market())).toContain('No publiqué nada');
  });
  it.each([
    'Vendimos 40 terneros',
    '¿Qué cotizaciones hay de gasoil?',
    'Necesito un camión para mañana',
  ])('no es del mercado: %s', (said) =>
    expect(JSON.stringify(interpret(said, market()))).not.toContain('market.'),
  );

  it('nombrar "el mercado" en otra cosa no abre este módulo', () => {
    for (const said of [
      'La vaca está a 2000 pesos el kilo según el mercado',
      'Pagué 5000 pesos de yerba en el mercado',
    ])
      expect(JSON.stringify(interpret(said, market()))).not.toContain('"mercado"');
    expect(JSON.stringify(interpret('Mostrame el mercado', market()))).toContain('"mercado"');
  });
});
