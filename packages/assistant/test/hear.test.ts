import { ARTICLES, CHANGE, commandBodySchema } from '@estancia/domain';
import { describe, expect, it } from 'vitest';
import { interpret, soundOf } from '../src/index.ts';
import { ctx } from './fixture.ts';

const say = (text: string, ...more: [Parameters<typeof interpret>[2]?, string[]?]) =>
  interpret(text, ctx, ...more);
const op = (text: string, ...more: [Parameters<typeof interpret>[2]?, string[]?]) => {
  const r = say(text, ...more);
  if (r.kind !== 'operation') throw new Error(`${text}: ${JSON.stringify(r)}`);
  expect(commandBodySchema.safeParse(r.command).success).toBe(true);
  return r;
};

describe('correcciones en la misma frase', () => {
  const moved = op('Pasé 40 novillitos al potrero 7').command;
  it.each([
    'Pasé 30 novillitos al potrero 7, no, perdón, 40',
    'Pasé 30, digo 40 novillitos al potrero 7',
    'Pasé 30 no 40 novillitos al potrero 7',
    'Pasé 30 novillitos al potrero 7, no, eran 40',
    'Pasé 40 novillitos al potrero 1, perdón, al potrero 7',
    'Pasé 40 terneras al potrero 7, quise decir novillitos',
    'Pasé 20 novillitos, no, 30, no, perdón, 40 al potrero 7',
  ])('%s', (text) => expect(op(text).command).toEqual(moved));

  it('cambia la fecha y lo oído queda a la vista', () => {
    const r = op('Ayer llovieron 20 milímetros, perdón, hoy');
    expect(r.command.payload).toMatchObject({ mm: '20', occurredOn: ctx.today });
    expect(r.heard).toContain('hoy');
  });
  it('la segunda frase entera reemplaza a la primera', () =>
    expect(
      op('Pasé 30 novillitos al potrero 7, no, vacunamos 80 vaquillonas contra carbunclo').command
        .type,
    ).toBe('health.apply'));
  it('si no sabe qué cambia, no propone lo que se dijo primero', () => {
    const r = say('Pasé 30 novillitos al potrero 7, no, perdón, el otro');
    expect(r.kind).toBe('declined');
  });
  it('cambiar de kilos a rollos cambia también la unidad', () =>
    expect(JSON.stringify(say('Entraron 20 rollos, perdón, 200 kilos'))).not.toContain(
      '"quantity":"200","unit":"rollo"',
    ));
  it('también dentro de una respuesta', () => {
    const q = say('Pasé novillitos al potrero 7');
    if (q.kind !== 'question') throw new Error('debía preguntar');
    expect(op('30, no, perdón, 40', q.draft).command).toEqual(moved);
  });
});

describe('corregir lo que se acaba de proponer', () => {
  const first = op('Pasé 30 novillitos al potrero 7');
  const change = { ...first.draft!, asking: CHANGE };
  it.each([
    ['no, eran 25', { heads: 25 }],
    ['eran 25', { heads: 25 }],
    ['fue ayer', { occurredOn: '2026-12-22' }],
  ])('%s', (text, payload) => expect(op(text, change).command.payload).toMatchObject(payload));
  it('el lugar', () => expect(op('no, al potrero 1', change).summary).toContain('Potrero 1'));
  it('si no entiende, lo dice y no inventa', () =>
    expect(say('ponele onda', change)).toMatchObject({
      kind: 'declined',
      text: expect.stringContaining('No entendí qué cambiar'),
    }));
  it('otra orden completa reemplaza a la anterior', () =>
    expect(op('Ayer llovieron 12 milímetros', change).command.type).toBe('rain.record'));
});

describe('varias cosas en una frase', () => {
  it('responde la primera y deja el resto para después', () => {
    const r = op('Pasé 30 novillitos al potrero 7 y vacunamos 80 vaquillonas contra carbunclo');
    expect(r.command.type).toBe('cattle.transfer');
    expect(op(r.rest!).command.type).toBe('health.apply');
  });
  it('tres', () => {
    const r = op(
      'Pasé 30 novillitos al potrero 7, ayer llovieron 12 milímetros y usamos 5 rollos de alfalfa del galpón norte',
    );
    const second = op(r.rest!);
    expect(second.command.type).toBe('rain.record');
    expect(op(second.rest!).command.type).toBe('forage.consume');
  });
  it('un "y" que no separa acciones no corta', () =>
    expect(op('Pasé 30 novillitos del bajo al potrero 7').rest).toBeUndefined());
});

describe('lo que suena igual', () => {
  it('b y v, s, c y z, ll e y', () => {
    expect(soundOf('baquiyona')).toBe(soundOf('vaquillona'));
    expect(soundOf('carvunclo')).toBe(soundOf('carbunclo'));
    expect(soundOf('zilaje')).toBe(soundOf('silaje'));
    expect(soundOf('caso')).not.toBe(soundOf('chaso'));
  });
  it.each([
    ['Vakunamos 80 baquillonas contra carvunclo', 'health.apply'],
    ['Pasé 30 nobiyitos al potrero siete', 'cattle.transfer'],
    ['Che, pasame treinta novillitos del bajo al siete', 'cattle.transfer'],
    ['Eché 30 novillitos al potrero 7', 'cattle.transfer'],
    ['Poné 30 novillitos en el 7', 'cattle.transfer'],
    ['Trajeron veinte rollos de alfalfa y los dejaron en el galpón norte', 'forage.receive'],
    ['Les di 5 rollos de alfalfa del galpón norte', 'forage.consume'],
    ['Acordate de llamar al veterinario el lunes', 'task.create'],
  ])('%s', (text, type) => expect(op(text).command.type).toBe(type));
  it('un nombre nuevo queda como se lo dijo', () =>
    expect(op('Agregá el proveedor Semillas Baca').command.payload).toMatchObject({
      name: 'Semillas Baca',
    }));
  it('prueba las otras formas en que se pudo oír', () => {
    const r = op('pase trenta nobles al pote', undefined, ['Pasé 30 novillitos al potrero 7']);
    expect(r.heard).toBe('Pasé 30 novillitos al potrero 7');
  });
});

describe('artículos por voz', () => {
  it('los suma con el nombre de la lista', () =>
    expect(op('Agregá la vacuna aftosa a mis artículos').command.payload).toMatchObject({
      items: [{ kind: 'veterinary', name: 'Vacuna aftosa', unit: 'dosis' }],
    }));
  it('si hay varios, pregunta cuál', () => {
    const q = say('Agregá ivermectina al catálogo');
    if (q.kind !== 'question') throw new Error('debía preguntar');
    expect(op(q.options[1]!, q.draft).command.payload).toMatchObject({
      items: [{ name: q.options[1] }],
    });
  });
  it('lo que no está en la lista no se inventa', () =>
    expect(say('Agregá pirulín al catálogo').kind).toBe('answer'));
  it('carga algo que todavía no estaba: primero lo suma, después sigue', () => {
    const text = 'Cargué 200 litros de gasoil en el galpón norte';
    expect(op(text)).toMatchObject({ command: { type: 'item.add' }, rest: text });
  });
  it('un sanitario nunca entra como forraje', () => {
    const forage = ARTICLES.filter((a) => a.kind === 'forage').map((a) => a.name);
    expect(forage.join()).not.toMatch(/vacuna|ivermectina|antibi/i);
  });
});

describe('traslados', () => {
  it('no pregunta si salen del mismo potrero al que van', () => {
    const line = ctx.data.cattle.find((c) => c.category === 'novillito')!;
    const p7 = ctx.data.paddocks.find((p) => p.name === 'Potrero 7')!.id;
    const both = {
      ...ctx,
      data: { ...ctx.data, cattle: [...ctx.data.cattle, { ...line, paddockId: p7, heads: 20 }] },
    };
    const r = interpret('Pasé 30 novillitos al potrero 7', both);
    expect(r).toMatchObject({
      kind: 'operation',
      command: { payload: { fromPaddockId: line.paddockId, toPaddockId: p7 } },
    });
  });
});

describe('conversación', () => {
  it.each(['Hola', 'gracias', '¿Qué podés hacer?', '¿Cómo viene el campo?'])('%s', (text) =>
    expect(say(text).kind).toBe('answer'),
  );
  it('el resumen del campo sale de los datos', () =>
    expect(say('¿Cómo viene el campo?')).toMatchObject({ text: expect.stringContaining('488') }));
});
