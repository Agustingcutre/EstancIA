import { describe, expect, it } from 'vitest';
import { commandBodySchema, type Draft } from '@estancia/domain';
import { interpret, type AssistantContext } from '../src/index.ts';
import { ctx as plain, FARM, id, L5, P1, P7, task } from './fixture.ts';

const [TRACTOR, CAMIONETA, COSECHADORA, ACEITE] = [id(101), id(102), id(103), id(111)];
const [GASOIL, SEMILLA, GLIFO, FILTRO] = [id(121), id(122), id(123), id(124)];
const [SOJA, MAIZ, SIEMBRA] = [id(131), id(132), id(141)];
const machine = {
  farmId: FARM,
  plate: null,
  status: 'active' as const,
  statusReason: null,
  fuel90: '480',
  usage90: '120',
  plans: [],
  paddockId: null,
  repairTaskId: null,
};
const crop = {
  farmId: FARM,
  campaignId: id(130),
  variety: null,
  sownHa: '0',
  sownOn: null,
  harvestedHa: '0',
  yieldKg: '0',
};
const line = (itemId: string, warehouseId: string, quantity: string) => ({
  itemId,
  warehouseId,
  quantity,
  batchId: null,
  lastMovementOn: '2026-12-20',
});
/** Datos sintéticos. */
const ctx: AssistantContext = {
  ...plain,
  warehouses: [...plain.warehouses, { id: id(2), farmId: FARM, name: 'Tanque de combustible' }],
  data: {
    ...plain.data,
    supplies: [
      { id: GASOIL, kind: 'fuel', name: 'Gasoil', unit: 'litro' },
      { id: SEMILLA, kind: 'agro_input', name: 'Semilla de soja', unit: 'kg' },
      { id: GLIFO, kind: 'agro_input', name: 'Glifosato', unit: 'litro' },
      { id: FILTRO, kind: 'spare_part', name: 'Filtro de aceite', unit: 'unidad' },
    ],
    stock: [
      line(GASOIL, id(2), '1500'),
      line(SEMILLA, id(1), '3000'),
      line(GLIFO, id(1), '60'),
      line(FILTRO, id(1), '4'),
    ],
    rain: [
      {
        id: id(151),
        eventId: id(161),
        farmId: FARM,
        paddockId: null,
        occurredOn: '2026-12-22',
        mm: '20.0',
        source: 'manual',
        note: null,
      },
      {
        id: id(152),
        eventId: id(162),
        farmId: FARM,
        paddockId: null,
        occurredOn: '2026-11-10',
        mm: '35.5',
        source: 'manual',
        note: null,
      },
    ],
    machines: [
      {
        ...machine,
        id: TRACTOR,
        name: 'Tractor grande',
        kind: 'tractor',
        meter: 'hours',
        reading: { value: '3400.0', occurredOn: '2026-12-10' },
        plans: [
          {
            id: ACEITE,
            name: 'Cambio de aceite',
            everyMeter: 250,
            everyDays: null,
            lastOn: '2026-08-01',
            lastValue: '3200.0',
            dueValue: '3450',
            dueOn: '2027-01-10',
            estimated: true,
          },
        ],
      },
      {
        ...machine,
        id: CAMIONETA,
        name: 'Camioneta blanca',
        kind: 'vehicle',
        meter: 'km',
        reading: null,
      },
      {
        ...machine,
        id: COSECHADORA,
        name: 'Cosechadora',
        kind: 'harvester',
        meter: 'hours',
        status: 'broken',
        statusReason: 'Correa cortada',
        reading: null,
      },
    ],
    campaigns: [{ id: id(130), name: '2026/27', startsOn: '2026-07-01', endsOn: '2027-06-30' }],
    crops: [
      { ...crop, id: SOJA, paddockId: L5, crop: 'soja', areaHa: '40' },
      {
        ...crop,
        id: MAIZ,
        paddockId: P7,
        crop: 'maiz',
        areaHa: '25',
        sownHa: '25',
        sownOn: '2026-09-20',
      },
    ],
    tasks: [
      ...plain.data.tasks.filter((t) => t.kind !== 'machinery'),
      task(142, { kind: 'farm_work', title: 'Siembra: Soja en Lote 5', planId: SIEMBRA }),
    ],
    workPlans: [
      {
        number: 7,
        id: SIEMBRA,
        cropId: SOJA,
        taskId: id(142),
        kind: 'sowing',
        areaHa: '40',
        machineId: null,
        contractor: null,
        note: null,
        inputs: [{ itemId: SEMILLA, perHa: '70' }],
      },
    ],
  },
};
const say = (text: string, draft?: Draft, c = ctx) => interpret(text, c, draft);
const op = (text: string, draft?: Draft) => {
  const r = say(text, draft);
  if (r.kind !== 'operation') throw new Error(`${text}: ${JSON.stringify(r)}`);
  // Lo que propone la voz tiene que pasar por la misma puerta que un formulario.
  expect(commandBodySchema.safeParse(r.command).success).toBe(true);
  return r;
};
const asks = (text: string, draft?: Draft) => {
  const r = say(text, draft);
  if (r.kind !== 'question') throw new Error(`${text}: ${JSON.stringify(r)}`);
  return r;
};
const text = (t: string) => {
  const r = say(t);
  if (r.kind !== 'answer') throw new Error(`${t}: ${JSON.stringify(r)}`);
  return r.text;
};

describe('lluvias por voz', () => {
  it.each([
    ['Llovieron 25 milímetros', { mm: '25', occurredOn: '2026-12-23' }],
    ['Anoche no, hoy cayeron 12 y medio mm', { mm: '12.5', occurredOn: '2026-12-23' }],
    [
      'Anotá una lluvia de 30 mm el lunes en el potrero 7',
      { mm: '30', occurredOn: '2026-12-21', paddockId: P7 },
    ],
    ['Llovieron treinta y cinco milímetros anteayer', { mm: '35', occurredOn: '2026-12-21' }],
  ])('%s', (said, payload) => {
    expect(op(said).command).toEqual({
      type: 'rain.record',
      payload: { farmId: FARM, ...payload },
    });
  });
  it('si ese día ya había, pregunta antes de sumar', () => {
    const q = asks('Ayer llovieron 10 mm');
    expect(q.text).toContain('20 mm');
    expect(op('Se suman', q.draft).command.payload).toMatchObject({ mm: '10', additional: true });
    expect(say('Es la misma', q.draft).kind).toBe('declined');
    expect(op('Ayer llovieron otros 10 mm').summary).toContain('30 mm ese día');
  });
  it('responde por período y no inventa', () => {
    expect(text('¿Cuánto llovió este mes?')).toContain('20 mm en lo que va del mes');
    expect(text('¿Cuánto llovió en noviembre?')).toContain('35,5 mm en noviembre de 2026');
    expect(text('¿Cuánto llovió en la campaña?')).toContain('55,5 mm');
    expect(text('¿Cuándo llovió por última vez?')).toContain('22/12/2026');
    expect(text('¿Cuánto llovió en mayo y cuántos vientres tenemos?')).toMatch(
      /230 vientres.*No hay lluvias registradas en mayo/s,
    );
    expect(say('No llovió').kind).toBe('declined');
  });
});

describe('insumos por voz', () => {
  it('entra al depósito, sale a una máquina', () => {
    expect(op('Llegaron 2000 litros de gasoil al tanque').command).toEqual({
      type: 'supply.receive',
      payload: { warehouseId: id(2), itemId: GASOIL, quantity: '2000', occurredOn: '2026-12-23' },
    });
    for (const said of [
      'Cargamos 120 litros de gasoil al tractor',
      'Ayer le pusimos 120 litros de gasoil al tractor grande',
    ])
      expect(op(said).command).toMatchObject({
        type: 'supply.consume',
        payload: { warehouseId: id(2), quantity: '120', machineId: TRACTOR },
      });
    expect(op('Usamos 2 filtros de aceite').command.payload).toMatchObject({
      itemId: FILTRO,
      quantity: '2',
      warehouseId: id(1),
    });
  });
  it('no deja sacar más de lo que hay y contesta el stock', () => {
    expect(asks('Cargamos 9000 litros de gasoil al tractor').text).toContain('1.500');
    expect(text('¿Cuánto gasoil queda?')).toContain('1.500');
    expect(text('¿Cuánto gasoil gastó el tractor?')).toContain('480');
    expect(say('Agregá 20 rollos de alfalfa al galpón norte').kind).toBe('operation');
  });
});

describe('maquinaria por voz', () => {
  it('lee el medidor y avisa si retrocede', () => {
    expect(op('El tractor marca 3450 horas').command).toEqual({
      type: 'machine.meter',
      payload: { machineId: TRACTOR, value: '3450', occurredOn: '2026-12-23' },
    });
    expect(op('La camioneta tiene 120.500 km').command.payload).toMatchObject({
      machineId: CAMIONETA,
      value: '120500',
    });
    const q = asks('El tractor marca 3300 horas');
    expect(q.text).toContain('no puede marcar');
    expect(op('3500', q.draft).command.payload).toMatchObject({ value: '3500' });
  });
  it('registra el mantenimiento programado y pide el dato que falta', () => {
    const q = asks('Le cambiamos el aceite al tractor');
    expect(q.text).toContain('Cuánto marcaba');
    expect(op('3450', q.draft).command).toMatchObject({
      type: 'machine.service',
      payload: { planId: ACEITE, value: '3450', detail: 'Le cambiamos el aceite al tractor' },
    });
    expect(op('Hicimos el service del tractor con 3450 horas').command.payload).toMatchObject({
      planId: ACEITE,
    });
    expect(op('Arreglamos la cosechadora').command.payload).toMatchObject({
      kind: 'repair',
      works: true,
    });
  });
  it('programa por uso, por días, y deja como tarea lo que tiene fecha', () => {
    expect(op('Programá el engrase del tractor cada 50 horas').command).toEqual({
      type: 'machine.plan',
      payload: {
        machineId: TRACTOR,
        name: 'Engrase',
        everyMeter: 50,
        lastOn: '2026-12-23',
        lastValue: '3400.0',
      },
    });
    expect(
      op('Agendá el control de frenos de la camioneta cada 6 meses').command.payload,
    ).toMatchObject({ machineId: CAMIONETA, name: 'Control de frenos', everyDays: 180 });
    expect(op('Agendá el service del tractor para el 15 de enero, cada 3 meses').command.type).toBe(
      'task.create',
    );
  });
  it('estado, alta y consultas', () => {
    expect(op('Se rompió el tractor, pierde aceite').command.payload).toEqual({
      machineId: TRACTOR,
      status: 'broken',
      reason: 'Se rompió el tractor, pierde aceite',
    });
    const q = asks('Dimos de baja la camioneta');
    expect(op('Se vendió', q.draft).command.payload).toMatchObject({ status: 'retired' });
    const m = asks('Agregá un tractor John Deere');
    expect(op('Horas', m.draft).command.payload).toMatchObject({
      name: 'Tractor John Deere',
      kind: 'tractor',
      meter: 'hours',
    });
    expect(text('¿Qué máquinas están rotas?')).toMatch(/^Cosechadora: fuera de servicio/);
    expect(text('¿Cuándo le toca el service al tractor?')).toContain('faltan 50 h');
  });
});

describe('agricultura por voz', () => {
  it('sembrar cierra lo planificado y pregunta cuánto se usó', () => {
    const q = asks('Sembramos toda la soja del lote 5');
    expect(q.text).toContain('2.800');
    const r = op('Lo planificado', q.draft);
    expect(r.command).toEqual({
      type: 'work.record',
      payload: {
        cropId: SOJA,
        planId: SIEMBRA,
        kind: 'sowing',
        occurredOn: '2026-12-23',
        areaHa: '40',
        inputs: [{ itemId: SEMILLA, quantity: '2800', warehouseId: id(1) }],
      },
    });
    expect(
      op('Sembramos 20 hectáreas de soja en el lote 5 con 65 kilos por hectárea de semilla de soja')
        .command.payload,
    ).toMatchObject({ areaHa: '20', inputs: [{ quantity: '1300' }] });
  });
  it('cosecha en toneladas, quintales o por hectárea', () => {
    for (const said of [
      'Cosechamos 25 hectáreas de maíz, 200 toneladas',
      'Cosechamos todo el maíz y rindió 80 quintales por hectárea',
      'Ayer cosechamos 25 ha de maíz con 200000 kilos',
    ])
      expect(op(`${said}, directo al acopio`).command.payload).toEqual(
        expect.objectContaining({ cropId: MAIZ, yieldKg: '200000' }),
      );
    // El grano no se pierde de vista: si no se dijo dónde quedó, se pregunta.
    const where = asks('Cosechamos 25 hectáreas de maíz, 200 toneladas');
    expect(where.text).toContain('Dónde quedó');
    expect(
      op('Cosechamos 25 hectáreas de maíz, 200 toneladas, al galpón norte').command.payload,
    ).toMatchObject({ stored: [{ kilos: '200000' }] });
    expect(asks('Cosechamos todo el maíz').text).toContain('Cuánto se cosechó');
  });
  it('no descuenta lo que no hay', () => {
    expect(say('Pulverizamos todo el maíz con 4 litros por hectárea de glifosato')).toMatchObject({
      kind: 'declined',
    });
    expect(
      op('Pulverizamos todo el maíz con 50 litros de glifosato').command.payload,
    ).toMatchObject({ kind: 'spraying', inputs: [{ itemId: GLIFO, quantity: '50' }] });
  });
  it('planifica con fecha, responsable e insumos', () => {
    const r = op(
      'Agendá la pulverización del maíz para el lunes con 3 litros por hectárea de glifosato',
    );
    expect(r.command).toEqual({
      type: 'work.plan',
      payload: {
        cropId: MAIZ,
        kind: 'spraying',
        dueOn: '2026-12-28',
        areaHa: '25',
        inputs: [{ itemId: GLIFO, perHa: '3' }],
      },
    });
    expect(r.notices.join()).toContain('harían falta 75');
  });
  it('agrega el cultivo si no estaba, aunque sea alfalfa', () => {
    expect(op('Agregá 20 hectáreas de alfalfa en el potrero 1').command).toMatchObject({
      type: 'crop.create',
      payload: { paddockId: P1, crop: 'alfalfa', areaHa: '20' },
    });
    expect(op('Sembramos 20 hectáreas de alfalfa en el potrero 1').command.type).toBe(
      'crop.create',
    );
  });
  it('consultas', () => {
    expect(text('¿Qué tenemos sembrado?')).toMatch(/65 ha.*Maíz en Potrero 7.*implantado/s);
    expect(text('¿Cuánto rindió el maíz?')).toContain('No hay cosechas registradas');
    expect(text('¿Cuándo es la siembra?')).toContain('Siembra: Soja en Lote 5');
  });
  it('una vacuna o un forraje nunca entran como insumo de una labor', () => {
    const r = say('Pulverizamos todo el maíz con 50 ml de ivermectina');
    expect(r.kind === 'declined' && r.text).toContain('No encontré "ivermectina"');
  });
});

describe('cambio de medidor', () => {
  it('pide en cuánto quedó el viejo y no lo confunde con un arreglo', () => {
    expect(
      op('Cambiamos el horómetro del tractor, el viejo marcaba 3450 y el nuevo arranca en 0')
        .command,
    ).toEqual({
      type: 'machine.swap',
      payload: { machineId: TRACTOR, lastValue: '3450', value: '0', occurredOn: '2026-12-23' },
    });
    const q = asks('Le pusimos un horómetro nuevo al tractor');
    expect(q.draft.asking).toBe('last');
    expect(op('3460 horas', q.draft).command.payload).toMatchObject({
      lastValue: '3460',
      value: '0',
    });
    expect(asks('Cambiamos el horómetro del tractor, el viejo quedó en 3300').text).toContain(
      'ya marcaba 3.400',
    );
  });
});
