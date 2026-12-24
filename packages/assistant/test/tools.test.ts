import { describe, expect, it } from 'vitest';
import type { Draft } from '@estancia/domain';
import { interpret } from '../src/index.ts';
import { FARM, P7, BAJO, P1, CRIA, RECRIA, ctx, id } from './fixture.ts';
const say = (text: string, draft?: Draft, c = ctx) => interpret(text, c, draft);
/** Sigue una conversación: cada respuesta usa el borrador de la pregunta anterior. */
function talk(...turns: string[]) {
  let draft: Draft | undefined;
  let r = say(turns[0]!);
  for (const next of turns.slice(1)) {
    if (r.kind !== 'question')
      throw new Error(`no preguntó antes de "${next}": ${JSON.stringify(r)}`);
    draft = r.draft;
    r = say(next, draft);
  }
  return r;
}
function op(...turns: string[]) {
  const r = talk(...turns);
  if (r.kind !== 'operation') throw new Error(`${turns.join(' / ')} → ${JSON.stringify(r)}`);
  return r;
}
const text = (...turns: string[]) => {
  const r = talk(...turns);
  if (r.kind === 'operation' || r.kind === 'query') throw new Error(JSON.stringify(r));
  return r.text;
};

describe('frases obligatorias de la especificación', () => {
  it('pasé 120 novillitos del bajo al potrero 7 esta mañana', () => {
    const r = op('Pasé 120 novillitos del bajo al potrero 7 esta mañana');
    expect(r.command).toEqual({
      type: 'cattle.transfer',
      payload: {
        herdId: RECRIA,
        fromPaddockId: BAJO,
        toPaddockId: P7,
        category: 'novillito',
        heads: 120,
        occurredOn: '2026-12-23',
      },
    });
    expect(r.summary).toContain('En El bajo quedan 60');
  });
  it('vacunamos 80 vaquillonas contra carbunclo en el lote 5', () => {
    const r = op('Vacunamos 80 vaquillonas contra carbunclo en el lote 5');
    expect(r.command).toMatchObject({
      type: 'health.apply',
      payload: {
        herdId: CRIA,
        category: 'vaquillona',
        heads: 80,
        batchId: id(45),
        quantity: '80',
        protocolId: id(61),
        taskId: id(81),
      },
    });
    expect(r.summary).toContain('lote A12');
    expect(r.notices.join(' ')).toContain('retiro hasta el 06/01/2027');
  });
  it('cuánto llovió y cuántos vientres: responde lo que sabe y dice lo que no', () => {
    const t = text('¿Cuánto llovió en mayo y cuántos vientres tenemos?');
    expect(t).toContain('230 vientres');
    expect(t).toContain('No hay lluvias registradas');
  });
  it('tacto de 150: 137 preñadas, 13 vacías', () => {
    const r = op('Tacto de 150: 137 preñadas, 13 vacías', 'vacas');
    expect(r.command.payload).toMatchObject({
      heads: 150,
      pregnant: 137,
      empty: 13,
      category: 'vaca',
    });
    expect(text('Tacto de 150 vacas: 137 preñadas, 15 vacías')).toContain('no cierran');
  });
  it('corrige la pesada sin perder ceros y pide el motivo', () => {
    const r = op('Corregí la pesada de ayer de la caravana 000123 a 245 kilos', 'Se anotó mal');
    expect(r.command).toEqual({
      type: 'weight.correct',
      payload: { weightId: id(71), kilos: '245', reason: 'Se anotó mal' },
    });
    const many = say('Corregí la pesada de la caravana 000123 a 245 kilos');
    expect(many.kind === 'question' && many.options).toHaveLength(2);
  });
  it('vendimos 40 terneros: registra la salida sin inventar comprador ni precio', () => {
    const r = op('Vendimos 40 terneros');
    expect(r.command).toMatchObject({
      type: 'cattle.exit',
      payload: { reason: 'sale', heads: 40 },
    });
    expect(r.notices[0]).toContain('van en la factura');
  });
  it('dron y gastos: no finge', () => {
    expect(text('Cargá el video de dron de la recorrida de esta mañana')).toContain('Vision');
    expect(
      text('¿Cuántas cabezas contó el dron ayer y qué diferencia hay con nuestro stock?'),
    ).toContain('Vision');
    expect(text('¿Cuánto gastamos en recría?')).toContain('finanzas');
  });
});

describe('hacienda', () => {
  it('pregunta solo lo que falta y mantiene lo dicho', () => {
    const r = op('Moví 30 novillitos', 'al potrero 1');
    expect(r.command.payload).toMatchObject({ fromPaddockId: BAJO, toPaddockId: P1, heads: 30 });
    expect(op('Pasamos los novillitos del bajo al 7', 'todas').command.payload).toMatchObject({
      heads: 180,
    });
    expect(op('Pasamos todas las vacas al potrero 7').command.payload).toMatchObject({
      heads: 150,
    });
  });
  it('no mueve más de lo que hay ni desde donde no hay', () => {
    expect(text('Pasé 500 novillitos del bajo al potrero 7')).toContain('180 novillitos');
    expect(text('Pasé 10 toros del bajo al potrero 7')).toContain('No tengo toros');
  });
  it('entradas, muertes y rodeos nuevos', () => {
    expect(op('Llegaron 40 novillos que compramos al potrero 7', 'Recría').command).toMatchObject({
      type: 'cattle.enter',
      payload: {
        reason: 'purchase',
        category: 'novillo',
        heads: 40,
        herdId: RECRIA,
        paddockId: P7,
      },
    });
    expect(op('Se murió una vaca ayer').command).toMatchObject({
      type: 'cattle.exit',
      payload: { reason: 'death', heads: 1, category: 'vaca', occurredOn: '2026-12-22' },
    });
    expect(op('Murió la caravana 000123').command.payload).toMatchObject({
      animalId: id(51),
      heads: 1,
    });
    expect(op('Creá el rodeo Invernada Sur').command.payload).toMatchObject({
      name: 'Invernada Sur',
    });
  });
  it.each([
    ['No pases los novillitos al potrero 7', 'declined'],
    ['No vacunamos las vaquillonas', 'declined'],
    ['Compramos 40 novillos', 'declined'],
    ['Pasamos 20 vacas de La Esperanza al potrero 7', 'declined'],
  ])('%s', (t, kind) => expect(say(t).kind).toBe(kind));
  it('consultas', () => {
    expect(text('¿Dónde están los novillitos?')).toContain('180 novillitos en El bajo');
    expect(text('¿Qué hay en el potrero 1?')).toContain('228 cabezas');
    expect(text('¿Cuántas vacas preñadas tenemos?')).toContain('137 preñadas vigentes');
    expect(text('¿Cuánto pesó la caravana 000123?')).toContain('1,2 kg');
    expect(text('¿Cuánto pesan los novillitos?')).toContain('310,5 kg promedio de 40');
  });
});

describe('sanidad', () => {
  it('no usa un lote vencido ni inventa la dosis sin protocolo', () => {
    const q = say('Desparasitamos 80 vaquillonas');
    expect(q.kind === 'question' && q.options).toEqual(['Vacuna carbunclo', 'Ivermectina']);
    const r = op('Desparasitamos 80 vaquillonas con ivermectina', '400 ml');
    expect(r.command.payload).toMatchObject({ quantity: '400', batchId: id(47) });
    expect(r.command.payload).not.toHaveProperty('protocolId');
    expect(r.notices[0]).toContain('sin protocolo');
  });
  it('si no alcanza el lote, lo dice', () => {
    expect(text('Vacunamos 150 vacas contra carbunclo')).toContain('hacen falta 150 dosis');
  });
  it('agenda solo con protocolos validados', () => {
    expect(text('Agendá la vacunación de aftosa de las vacas para el viernes')).toContain(
      'todavía no fue validado',
    );
    const r = op('Hay que vacunar las vacas contra carbunclo el viernes, a cargo de Ana');
    expect(r.command).toEqual({
      type: 'health.plan',
      payload: {
        protocolId: id(61),
        herdId: CRIA,
        category: 'vaca',
        dueOn: '2026-12-25',
        assigneeId: id(92),
      },
    });
  });
  it('algo futuro no se registra como hecho', () => {
    expect(op('Vacunamos las vacas contra carbunclo mañana').command.type).toBe('health.plan');
  });
});

describe('reproducción', () => {
  it('servicio, parición y destete', () => {
    expect(op('Echamos los toros a las vacas', 'todas').command.payload).toMatchObject({
      method: 'natural',
      category: 'vaca',
      heads: 150,
    });
    expect(op('Inseminamos 60 vaquillonas ayer').command.payload).toMatchObject({
      method: 'ai',
      heads: 60,
      startOn: '2026-12-22',
    });
    expect(
      op('Nacieron 5 terneros', '3 machos y 2 hembras', 'Potrero 1').command.payload,
    ).toMatchObject({ males: 3, females: 2, paddockId: P1 });
    expect(op('Nacieron 5 terneros', '3 machos', 'Potrero 1').command.payload).toMatchObject({
      males: 3,
      females: 2,
    });
    expect(
      op('Destetamos todos los terneros al rodeo Recría', 'Potrero 7').command.payload,
    ).toEqual({
      herdId: CRIA,
      paddockId: P1,
      males: 40,
      females: 38,
      toHerdId: RECRIA,
      toPaddockId: P7,
      occurredOn: '2026-12-23',
    });
    expect(op('Sangramos las vaquillonas', 'todas').command.type).toBe('repro.bleed');
  });
});

describe('calendario', () => {
  it('consulta por período, tipo, atraso y persona', () => {
    expect(text('¿Qué tenemos para esta semana?')).toMatch(
      /Hay 3 tareas.*vaquillonas.*molino.*tractor/s,
    );
    expect(text('¿Qué está atrasado?')).toContain('Carbunclo anual');
    expect(text('¿Qué está atrasado?')).not.toContain('tractor');
    expect(text('¿Cuándo paren las vacas?')).toContain(
      'entre el 11/07/2027 y el 09/09/2027 (estimada)',
    );
    expect(text('¿Qué tiene que hacer Juan esta semana?')).toMatch(/Hay una tarea[^]*molino/);
    expect(text('¿Alcanza la vacuna para las vaquillonas?')).toContain(
      'Alcanza: hacen falta 80 dosis',
    );
  });
  it('agenda con aviso, responsable y repetición', () => {
    expect(
      op('Agendá el service del tractor para el 15 de enero, cada 3 meses, avisame 5 días antes')
        .command.payload,
    ).toEqual({
      farmId: FARM,
      kind: 'machinery',
      title: 'Service del tractor',
      dueOn: '2027-01-15',
      remindDays: [5],
      repeatMonths: 3,
    });
    expect(op('Recordame pagar la cuota del crédito el 10/1').command.payload).toMatchObject({
      kind: 'financial_due',
      title: 'Pagar la cuota del crédito',
      dueOn: '2027-01-10',
    });
    expect(
      op('Agendá un control con dron en el potrero 7 para mañana').command.payload,
    ).toMatchObject({ kind: 'drone_check', paddockId: P7, dueOn: '2026-12-24' });
    expect(op('Agendá arreglar el alambrado', 'el lunes').command.payload).toMatchObject({
      title: 'Arreglar el alambrado',
      dueOn: '2026-12-28',
    });
  });
  it('mueve, asigna, cancela y cierra', () => {
    expect(op('Pasá el service del tractor al lunes').command.payload).toEqual({
      taskId: id(82),
      dueOn: '2026-12-28',
    });
    expect(op('Asignale el service del tractor a Juan').command.payload).toEqual({
      taskId: id(82),
      assigneeId: id(91),
    });
    expect(op('Cancelá la tarea del molino', 'Ya no hace falta').command.payload).toMatchObject({
      taskId: id(84),
      status: 'cancelled',
    });
    expect(op('Ya hicimos el service del tractor').command).toEqual({
      type: 'task.complete',
      payload: { taskId: id(82), occurredOn: '2026-12-23' },
    });
    expect(text('Marcá la vacunación como hecha')).toContain('registrando lo que se hizo');
  });
});

describe('los forrajes siguen aparte', () => {
  it('no se cruzan con hacienda ni con sanidad', () => {
    expect(op('Agregá 20 rollos de alfalfa al galpón norte').command.type).toBe('forage.receive');
    expect(op('Agregá 20 rollos').command.type).toBe('forage.receive');
    expect(op('Usamos 5 rollos de alfalfa para las vacas').command.type).toBe('forage.consume');
  });
});

describe('consultas que no hablan de rollos', () => {
  it('¿Cuánto ganamos con la soja? no se responde con el stock', () => {
    const r = interpret('¿Cuánto ganamos con la soja?', ctx);
    expect(r).toMatchObject({ kind: 'declined' });
    expect(r.kind === 'declined' && r.text).toContain('finanzas');
  });
});

describe('maneras de decirlo', () => {
  it('"cuándo nacen" pregunta por la parición, no por los terneros que hay', () => {
    const r = interpret('¿Cuándo nacen los terneros?', ctx);
    expect(r.kind === 'answer' && r.text).toMatch(/[Pp]arición/);
  });
  it('pone a cargo a alguien sin decir "asignar"', () => {
    const r = interpret('Poné a cargo de Juan el arreglo del molino', ctx);
    expect(r.kind).toBe('operation');
    expect(r.kind === 'operation' && r.summary).toContain('queda a cargo de Juan');
  });
  it('una planilla se importa desde la pantalla, no hablando', () => {
    const r = interpret('importá la planilla de caravanas', ctx);
    expect(r.kind).toBe('declined');
    expect(r.kind === 'declined' && r.text).toContain('Importar planilla');
  });
  it('los porcentajes llevan coma', () => {
    const r = interpret('Tacto de 150 vacas: 130 preñadas y 20 vacías', ctx);
    expect(r.kind === 'operation' && r.summary).toContain('86,7% de preñez');
  });
});

describe('tareas que se repiten', () => {
  it('por mes conserva el día; por semana cuenta días', () => {
    expect(op('Recordame pagar la luz el 10 de cada mes').command.payload).toMatchObject({
      title: 'Pagar la luz',
      dueOn: '2027-01-10',
      repeatMonths: 1,
    });
    expect(
      op('Agendá revisar los molinos para el lunes, todas las semanas').command.payload,
    ).toMatchObject({ dueOn: '2026-12-28', repeatDays: 7 });
    expect(
      op('Agendá renovar el seguro para el 5 de marzo, todos los años').command.payload,
    ).toMatchObject({ dueOn: '2027-03-05', repeatMonths: 12 });
  });
  it('cambia el ritmo o deja de repetir', () => {
    expect(op('Que la tarea del molino se repita cada 15 días').command).toMatchObject({
      type: 'task.update',
      payload: { repeat: { days: 15 } },
    });
    expect(op('Que la tarea del molino no se repita más').command.payload).toMatchObject({
      repeat: null,
    });
  });
});
