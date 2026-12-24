import { describe, expect, it } from 'vitest';
import type { Chute, Draft } from '@estancia/domain';
import { interpret, type AssistantContext } from '../src/index.ts';
import { CRIA, ctx, FARM, id, RECRIA } from './fixture.ts';

const chute = (extra: Partial<Chute> = {}): Chute => ({
  id: id(700),
  farmId: FARM,
  purpose: 'weighing',
  occurredOn: ctx.today,
  herdId: null,
  paddockId: null,
  taskId: null,
  status: 'open',
  openedBy: 'Demo',
  entries: [],
  ...extra,
});
const entry = (code: string, extra: Partial<Chute['entries'][number]> = {}) => ({
  id: id(710),
  eventId: id(711),
  animalId: null,
  code,
  kilos: '380.00',
  finding: null,
  note: null,
  toHerdId: null,
  ...extra,
});
const withChute = (extra: Partial<Chute> = {}): AssistantContext => ({
  ...ctx,
  data: { ...ctx.data, chutes: [chute(extra)] },
});
const say = (text: string, c = withChute(), draft?: Draft) => {
  const r = interpret(text, c, draft);
  return r.kind === 'operation' ? { ...r.command.payload, type: r.command.type } : r;
};

describe('manga por voz', () => {
  it('se abre diciendo para qué es', () => {
    expect(say('Abrí una manga para pesar la recría', ctx)).toEqual({
      type: 'chute.open',
      sessionId: id(999),
      farmId: FARM,
      purpose: 'weighing',
      occurredOn: ctx.today,
      herdId: RECRIA,
    });
    const q = interpret('Arrancamos la manga', ctx);
    expect(q).toMatchObject({ kind: 'question', draft: { asking: 'purpose' } });
    expect(say('Vacunar', ctx, (q as { draft: Draft }).draft)).toMatchObject({ purpose: 'health' });
    expect(say('Abrí otra manga nueva para pesar')).toMatchObject({ kind: 'declined' });
  });

  it.each([
    ['Caravana 000123, 262 kilos', { code: '000123', kilos: '262' }],
    ['A12 312', { code: 'A12', kilos: '312' }],
    ['la A12 pesó 312,5 kilos', { code: 'A12', kilos: '312.5' }],
    ['1234, doscientos ochenta kilos, vacía', { code: '1234', kilos: '280', finding: 'empty' }],
    ['caravana 0 3 2 0 0 0 0 0 0 0 0 0 1 2 3 300 kilos', { code: '032000000000123', kilos: '300' }],
    ['000123 300 kilos, pasa al rodeo Recría', { code: '000123', kilos: '300', toHerdId: RECRIA }],
  ])('"%s"', (text, expected) => {
    expect(say(text)).toEqual({ type: 'chute.record', sessionId: id(700), ...expected });
  });

  it('si falta el peso lo pregunta, y se puede seguir sin pesar', () => {
    const q = interpret('Caravana A12', withChute());
    expect(q).toMatchObject({ kind: 'question', text: '¿Cuánto pesó la A12?' });
    const { draft } = q as { draft: Draft };
    expect(say('312', withChute(), draft)).toMatchObject({ code: 'A12', kilos: '312' });
    expect(say('Sin pesar', withChute(), draft)).toMatchObject({ code: 'A12' });
    expect(say('A12 preñada', withChute({ purpose: 'pregnancy' }))).toMatchObject({
      finding: 'pregnant',
    });
  });

  it('avisa cuando el peso no se parece al anterior y cuando no conoce la caravana', () => {
    const notices = (t: string) => (interpret(t, withChute()) as { notices: string[] }).notices;
    expect(notices('000123 962 kilos')[0]).toContain('revisá el número');
    expect(notices('A12 300 kilos')[0]).toContain('no está registrada');
  });

  it('no repite una pasada', () => {
    const c = withChute({ entries: [entry('000123', { animalId: id(51) })] });
    expect(say('000123 300 kilos', c)).toMatchObject({ kind: 'declined' });
  });

  it('identifica la que faltaba', () => {
    const c = withChute({ entries: [entry('A12')] });
    expect(say('La A12 es una vaca', c)).toEqual({
      type: 'chute.identify',
      entryId: id(710),
      herdId: CRIA,
      category: 'vaca',
    });
    expect(say('La A12 era la 000123', c)).toEqual({
      type: 'chute.identify',
      entryId: id(710),
      animalId: id(51),
    });
  });

  it('cuenta cómo viene y se cierra', () => {
    const c = withChute({ entries: [entry('A12'), entry('A13', { kilos: '400' })] });
    expect(interpret('¿Cuántos pasaron?', c)).toMatchObject({
      kind: 'answer',
      text: expect.stringContaining('Pasaron 2 animales; 2 pesados, promedio 390 kg'),
    });
    expect(say('Cerrá la manga', c)).toEqual({ type: 'chute.close', sessionId: id(700) });
    expect(say('Terminamos la manga', ctx)).toMatchObject({ kind: 'declined' });
  });

  it('con la manga abierta, el resto del campo sigue funcionando', () => {
    expect(say('Pasé 30 novillitos al potrero 7')).toMatchObject({ type: 'cattle.transfer' });
    expect(say('Agregá 20 rollos de alfalfa al galpón norte')).toMatchObject({
      type: 'forage.receive',
    });
    expect(say('Pesamos 40 novillitos, promedio 320 kilos')).toMatchObject({
      type: 'weight.record',
    });
  });
});
