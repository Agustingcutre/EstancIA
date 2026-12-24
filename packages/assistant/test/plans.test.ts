import { describe, expect, it } from 'vitest';
import type { PlanState } from '@estancia/domain';
import { interpret, type AssistantContext } from '../src/index.ts';
import { ctx as base } from './fixture.ts';

const none = { basePrice: null, headPrice: null, hectarePrice: null, currency: 'USD' as const };
const plan: PlanState = {
  ...{ plan: 'mixed', trialEnds: '2027-02-20', paidUntil: null, cancelledOn: null },
  ...{ enforced: false, users: 3, invited: 0, videoBytes: 0 },
  options: [
    {
      id: 'livestock',
      name: 'Ganadería',
      about: 'Hacienda.',
      crops: false,
      maxUsers: 20,
      videoGb: 40,
      ...none,
    },
    {
      id: 'mixed',
      name: 'Producción integral',
      about: 'Todo.',
      crops: true,
      maxUsers: 20,
      videoGb: 40,
      ...none,
    },
  ],
  now: { on: '2026-12-23', heads: 1200, hectares: '85.50' },
  cut: { on: '2026-12-01', heads: 1100, hectares: '85.50' },
};
const ctx = (p: PlanState | null = plan): AssistantContext => ({
  ...base,
  data: { ...base.data, plan: p },
});

describe('plan por voz', () => {
  it('dice en qué plan están, hasta cuándo y qué usan', () => {
    for (const said of ['¿En qué plan estamos?', '¿Cuándo termina la prueba gratuita?']) {
      const r = interpret(said, ctx());
      expect(r).toMatchObject({ kind: 'answer', open: { screen: 'plan' } });
      const text = JSON.stringify(r);
      for (const x of [
        'Producción integral',
        '20/02/2027',
        '3 de 20',
        '1.200 cabezas',
        'no está definido',
      ])
        expect(text).toContain(x);
    }
  });
  it('cambia de plan con confirmación y sin inventar el precio', () => {
    const r = interpret('Pasanos al plan ganadería', ctx());
    expect(r).toMatchObject({
      kind: 'operation',
      command: { type: 'plan.choose', payload: { plan: 'livestock' } },
    });
    expect(JSON.stringify(r)).toContain('todavía no está definido');
  });
  it('quien no administra no lo ve', () => {
    expect(JSON.stringify(interpret('¿En qué plan estamos?', ctx(null)))).toContain(
      'quien administra',
    );
  });
  it('no se confunde con otros planes', () => {
    for (const said of [
      '¿Qué plan sanitario tiene el rodeo?',
      'Agregá al plan de cuentas la subcuenta 5.1.9 Fletes',
      '¿Qué hay planeado para mañana?',
    ])
      expect(JSON.stringify(interpret(said, ctx()))).not.toContain('"plan"');
  });
});
