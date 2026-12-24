import { describe as group, expect, it } from 'vitest';
import { COMMAND_PERMISSION, type CommandBody, type Farm, type Snapshot } from '@estancia/domain';
import {
  decimal,
  describe,
  fromPlan,
  fromReservation,
  guide,
  MENU,
  menuFor,
  menuOption,
  taskValues,
  integer,
  resolve,
  specs,
  type FormSpec,
  type Values,
} from '../src/index.ts';

const farm = {
  id: 'f',
  name: 'Campo Demo',
  timezone: 'America/Argentina/Buenos_Aires',
  status: 'active',
} as Farm;
const data = {
  role: 'owner',
  adjustments: [],
  approvalPct: null,
  warehouses: [
    { id: 'n', farmId: 'f', name: 'Galpón norte' },
    { id: 'x', farmId: 'otro', name: 'Ajeno' },
  ],
  items: [
    { id: 'a', kind: 'forage', name: 'Rollo de alfalfa', unit: 'rollo' },
    { id: 'v', kind: 'veterinary', name: 'Vacuna', unit: 'dosis' },
  ],
  stock: [],
  batches: [],
  paddocks: [
    { id: 'p1', farmId: 'f', name: 'Potrero 1', use: 'pasture' },
    { id: 'p7', farmId: 'f', name: 'Potrero 7', use: 'pasture' },
  ],
  herds: [
    { id: 'cria', farmId: 'f', name: 'Cría' },
    { id: 'recria', farmId: 'f', name: 'Recría' },
  ],
  cattle: [
    { farmId: 'f', herdId: 'cria', paddockId: 'p1', category: 'vaca', heads: 150 },
    { farmId: 'f', herdId: 'recria', paddockId: 'p7', category: 'novillito', heads: 60 },
  ],
  animals: [],
  protocols: [],
  people: [],
  machines: [],
  crops: [],
  campaigns: [],
  workPlans: [],
  rations: [],
  feedings: [],
  penLots: [],
  partners: [],
  orders: [],
  quotes: [],
  pastures: [],
  reservations: [],
  hauls: [],
  grainTrips: [],
  grainTests: [],
  finance: null,
} as unknown as Snapshot;
const all = specs({ data, farm });
const names = (fields: { options?: readonly { label: string }[] | undefined } | undefined) =>
  fields?.options?.map((o) => o.label);

group('formularios compartidos', () => {
  it('el forraje no ofrece vacunas ni depósitos de otro campo', () => {
    const { fields } = resolve(all.receive(), {});
    expect(names(fields.find((f) => f.name === 'item'))).toEqual(['Rollo de alfalfa']);
    expect(names(fields.find((f) => f.name === 'warehouse'))).toEqual(['Galpón norte']);
  });
  it('al cambiar de rodeo, la categoría y el potrero pasan a los que tiene', () => {
    const { current, fields } = resolve(all.transfer(), {
      herd: 'recria',
      category: 'vaca',
      from: 'p1',
    });
    expect(current).toMatchObject({ category: 'novillito', from: 'p7', to: 'p1' });
    expect(names(fields.find((f) => f.name === 'to'))).toEqual(['Potrero 1']);
  });
  it('resume lo cargado con nombres, no con identificadores', () =>
    expect(describe(all.transfer(), { herd: 'recria', heads: '30', date: '2026-12-23' })).toBe(
      'Trasladar hacienda. Rodeo: Recría; Categoría: novillitos; Desde: Potrero 7; Hacia: Potrero 1; Cabezas: 30; Fecha: 23/12/2026',
    ));
  it('lee números como se escriben acá', () => {
    expect(decimal('1.234,50')).toBe('1234.50');
    expect(decimal('2.5')).toBe('2.5');
    expect(decimal('30.000')).toBe('30000');
    expect(decimal('1.250.000')).toBe('1250000');
    expect(decimal('0.250')).toBe('0.250');
    expect(decimal('1234.567')).toBe('1234.567');
    expect(integer('1.200')).toBe(1200);
    expect(integer('')).toBeNaN();
  });
});

group('formularios de campo', () => {
  const ready = {
    ...data,
    items: [
      ...data.items,
      { id: 's', kind: 'agro_input', name: 'Semilla de soja', unit: 'kg' },
      { id: 'g', kind: 'fuel', name: 'Gasoil', unit: 'litro' },
    ],
    stock: [{ itemId: 's', warehouseId: 'n', quantity: '3000' }],
    campaigns: [{ id: 'c', name: '2026/27', startsOn: '2026-07-01', endsOn: '2027-06-30' }],
    crops: [
      {
        id: 'k',
        farmId: 'f',
        campaignId: 'c',
        paddockId: 'p1',
        crop: 'soja',
        areaHa: '40',
      },
    ],
    works: [],
    workPlans: [
      {
        id: 'w',
        cropId: 'k',
        kind: 'sowing',
        areaHa: '40',
        machineId: null,
        contractor: null,
        inputs: [{ itemId: 's', perHa: '80' }],
      },
    ],
  } as unknown as Snapshot;
  const forms = specs({ data: ready, farm });
  it('una labor no ofrece forraje, vacunas ni gasoil como insumo', () => {
    const { fields } = resolve(forms.work(), {});
    const offered = names(fields.find((f) => f.name === 'item0'));
    expect(offered).toContain('Semilla de soja');
    for (const wrong of ['Rollo de alfalfa', 'Vacuna', 'Gasoil'])
      expect(offered).not.toContain(wrong);
  });
  it('lo planificado llega precargado con el total por superficie', () => {
    expect(fromPlan('w', ready)).toMatchObject({ crop: 'k', area: '40', item0: 's', qty0: '3200' });
    expect(fromPlan('otro', ready)).toEqual({});
  });
});

group('depósitos', () => {
  const stored = {
    ...data,
    farms: [farm],
    warehouses: [
      { id: 'n', farmId: 'f', name: 'Norte' },
      { id: 's', farmId: 'f', name: 'Sur' },
    ],
    items: [{ id: 'r', kind: 'forage', name: 'Rollo de alfalfa', unit: 'rollo' }],
    stock: [
      { warehouseId: 'n', itemId: 'r', batchId: null, quantity: '40.000', lastMovementOn: '' },
    ],
    batches: [],
    minimums: [],
  } as unknown as Snapshot;
  const forms = specs({ data: stored, farm });
  it('un traslado no ofrece el depósito de origen', () => {
    const { fields } = resolve(forms.stockTransfer(), {});
    expect(names(fields.find((f) => f.name === 'to'))).toEqual(['Sur']);
  });
  it('el recuento muestra la diferencia y pide motivo solo si la hay', () => {
    const at = (counted: string) => resolve(forms.stockCount(), { counted }).fields;
    expect(at('37').find((f) => f.name === 'counted')?.hint).toContain('faltan 3 rollos');
    expect(at('37').some((f) => f.name === 'reason')).toBe(true);
    expect(at('40').some((f) => f.name === 'reason')).toBe(false);
    const waits = (extra: object) =>
      resolve(specs({ data: { ...stored, ...extra } as Snapshot, farm }).stockCount(), {
        counted: '37',
      }).fields.find((f) => f.name === 'reason')?.hint;
    expect(waits({})).toBeUndefined();
    expect(waits({ approvalPct: 5 })).toContain('otra persona');
    expect(waits({ approvalPct: 10 })).toBeUndefined();
    expect(waits({ role: 'rider' })).toContain('otra persona');
  });
  it('lo contado en envases se guarda en la unidad del artículo', () => {
    const packed = {
      ...stored,
      items: [
        {
          id: 'g',
          kind: 'agro_input',
          name: 'Glifosato',
          unit: 'litro',
          packName: 'bidón',
          packSize: '20.000',
        },
      ],
    } as unknown as Snapshot;
    const form = specs({ data: packed, farm }).supplyIn();
    const { fields, current } = resolve(form, { pack: 'pack', quantity: '3', date: '2026-12-23' });
    expect(fields.find((f) => f.name === 'quantity')).toMatchObject({
      label: 'Cantidad (bidones)',
      hint: 'Son 60 litros',
    });
    expect(form.build(current).payload).toMatchObject({ quantity: '60' });
    expect(form.build({ ...current, pack: 'unit' }).payload).toMatchObject({ quantity: '3' });
  });
});

group('compras y finanzas', () => {
  const [line, exit] = ['l', 'e'];
  const money = {
    ...data,
    crops: [],
    partners: [
      { id: 'sur', name: 'Agro del Sur' },
      { id: 'otro', name: 'Otro' },
    ],
    orders: [
      {
        id: 'o',
        farmId: 'f',
        partnerId: 'sur',
        orderedOn: '2026-12-01',
        currency: 'ARS',
        status: 'open',
        lines: [
          {
            id: line,
            itemId: 'r',
            quantity: '100',
            unitPrice: '30000',
            received: '40',
            billed: '0',
          },
        ],
      },
    ],
    items: [{ id: 'r', kind: 'forage', name: 'Rollo de alfalfa', unit: 'rollo' }],
    finance: {
      accounts: [
        { id: 'ars', name: 'Banco', kind: 'bank', currency: 'ARS', balance: '100.00' },
        { id: 'usd', name: 'Dólares', kind: 'cash', currency: 'USD', balance: '5.00' },
      ],
      bills: [
        {
          id: 'b',
          direction: 'purchase',
          partnerId: 'sur',
          issuedOn: '2026-12-01',
          currency: 'USD',
          total: '50.00',
          paid: '20.00',
        },
      ],
      unbilled: [
        { eventId: exit, farmId: 'f', occurredOn: '2026-12-02', category: 'novillo', heads: 40 },
      ],
      results: [],
    },
  } as unknown as Snapshot;
  const forms = specs({ data: money, farm });
  const build = (spec: FormSpec, values: Values) =>
    spec.build(resolve(spec, { ...spec.initial, ...values }).current).payload as {
      lines: object[];
      [k: string]: unknown;
    };
  it('la factura de un pedido completa la cantidad y deja el IVA sin elegir', () => {
    const spec = forms.bill({ direction: 'purchase' });
    const p = build(spec, { partner: 'sur', order: 'o', net0: '3.000.000,00' });
    expect(p.lines).toEqual([
      { account: 'supplies', net: '3000000.00', vatRate: '', orderLineId: line, quantity: '100' },
    ]);
  });
  it('al cambiar de proveedor deja de facturar el pedido del anterior', () => {
    const p = build(forms.bill({ direction: 'purchase' }), {
      partner: 'otro',
      order: 'o',
      net0: '10',
      vat0: '21',
    });
    expect(p.lines).toMatchObject([{ net: '10', vatRate: '21' }]);
    expect(p.lines[0]).not.toHaveProperty('orderLineId');
  });
  it('una venta de hacienda calcula el neto con kilos y precio', () => {
    const p = build(forms.bill({ direction: 'sale' }), {
      exit,
      kilos: '16000',
      price: '2500,50',
      vat0: '10.5',
    });
    expect(p).toMatchObject({
      direction: 'sale',
      exitEventId: exit,
      lines: [{ account: 'cattle_sale', net: '40008000.00', heads: 40, kilos: '16000' }],
    });
  });
  it('un pago solo ofrece cuentas en la moneda de la factura', () => {
    const { fields } = resolve(forms.payment({ direction: 'purchase' }), {});
    expect(names(fields.find((f) => f.name === 'account'))).toEqual(['Dólares, US$\u00a05']);
    expect(fields.find((f) => f.name === 'amount')?.hint).toBe('Quedan US$\u00a030');
  });
});

group('alimento y corrales', () => {
  const fed = {
    ...data,
    items: [...data.items, { id: 'm', kind: 'forage', name: 'Maíz molido', unit: 'kg' }],
    rations: [
      {
        id: 'r',
        name: 'Engorde',
        formulatedBy: 'Nutricionista de prueba',
        active: true,
        ingredients: [{ itemId: 'm', percent: '100', dryMatter: '88' }],
      },
    ],
  } as unknown as Snapshot;
  const forms = specs({ data: fed, farm });
  it('una entrega ofrece raciones y forrajes, nunca una vacuna', () => {
    const { fields } = resolve(forms.feed(), { paddock: 'p7', food: 'r', quantity: '600' });
    expect(names(fields.find((f) => f.name === 'food'))).toEqual([
      'Ración Engorde',
      'Rollo de alfalfa',
      'Maíz molido',
    ]);
    expect(fields.find((f) => f.name === 'quantity')?.hint).toBe(
      '10 kg por cabeza, 8,8 kg de materia seca',
    );
  });
  it('una ración lleva solo alimentos que se cuentan en kilos', () => {
    const { fields } = resolve(forms.ration(), {});
    expect(names(fields.find((f) => f.name === 'item0'))).toEqual(['Maíz molido']);
  });
});

group('costos', () => {
  const economics = {
    entries: [
      {
        key: 'expense:1',
        label: 'Sueldos',
        amount: 1000,
        currency: 'ARS',
        on: '2026-12-01',
        farmId: 'f',
      },
    ],
    centers: [{ id: 'c', name: 'Oficina', parentId: null }],
    units: [{ kind: 'herd', refId: 'cria', activity: 'cria', centerId: 'c' }],
    rules: [],
    assets: [],
  };
  const forms = specs({ data: { ...data, economics } as unknown as Snapshot, farm });
  const built = (f: FormSpec, v: Values) => f.build(resolve(f, v).current);

  it('corregir manda solo lo que se eligió cambiar', () => {
    const f = forms.costCorrect({ key: 'expense:1' });
    expect(f.intro).toMatch(/Sueldos.*1\.000.*no cambian/);
    expect(built(f, { what: 'target', target: 'herd:recria', reason: 'Era de la recría' })).toEqual(
      {
        type: 'cost.correct',
        payload: {
          key: 'expense:1',
          target: { kind: 'herd', id: 'recria' },
          reason: 'Era de la recría',
        },
      },
    );
    const twice = forms.costCorrect({ key: 'expense:1', off: '1' });
    expect(built(twice, { ...twice.initial, reason: 'Repetido' }).payload).toEqual({
      key: 'expense:1',
      excluded: true,
      reason: 'Repetido',
    });
  });
  it('el reparto muestra cuánto queda para la otra actividad y vacío lo saca', () => {
    const f = forms.costRule();
    expect(resolve(f, { percent: '62,5' }).fields.at(-1)?.hint).toBe(
      'El 37,5 % restante va a agricultura',
    );
    expect(built(f, { percent: '62,5' }).payload).toMatchObject({
      scope: 'all',
      cattlePercent: '62.5',
    });
    expect(built(f, { percent: '' }).payload).toMatchObject({ cattlePercent: null });
  });
  it('un precio en miles llega entero, y el presupuesto con sus meses', () => {
    expect(
      built(forms.costPrice(), {
        what: 'cattle:novillo',
        price: '3.200',
        on: '2026-12-01',
        source: 'x',
      }).payload,
    ).toMatchObject({ kind: 'cattle', key: 'novillo', price: '3200', currency: 'ARS' });
    expect(
      built(forms.budget(), { ...forms.budget().initial, line: 'feed', amount: '500.000' }).payload,
    ).toMatchObject({ line: 'feed', amount: '500000' });
  });
  it('la actividad se le pone a un rodeo, no a una máquina o a un cultivo', () => {
    const withMachine = specs({
      data: {
        ...data,
        economics,
        machines: [{ id: 'm', farmId: 'f', name: 'Tractor' }],
      } as unknown as Snapshot,
      farm,
    }).costUnit();
    const has = (unit: string) =>
      resolve(withMachine, { unit }).fields.some((x) => x.name === 'activity');
    expect([has('herd:cria'), has('machine:m')]).toEqual([true, false]);
    expect(built(withMachine, { unit: 'machine:m', center: 'none' }).payload).toEqual({
      kind: 'machine',
      refId: 'm',
      centerId: null,
    });
  });
});

group('tareas que se repiten', () => {
  const task = { id: 't', dueOn: '2026-01-31', remindDays: [], source: 'manual', status: 'open' };
  const edit = (extra: object) => {
    const form = specs({ data, farm }).editTask();
    const { fields, current } = resolve(form, taskValues({ ...task, ...extra } as never));
    return { shown: fields.map((f) => f.name), payload: form.build(current).payload };
  };
  it('el formulario devuelve el mismo ritmo que recibió', () => {
    const none = { repeatDays: null, repeatMonths: null, repeatDay: null };
    expect(edit(none).payload).toMatchObject({ repeat: null });
    expect(edit({ ...none, repeatDays: 45 }).payload).toMatchObject({ repeat: { days: 45 } });
    expect(edit({ ...none, repeatDays: 7 }).payload).toMatchObject({ repeat: { days: 7 } });
    expect(edit({ ...none, repeatMonths: 1, repeatDay: 31 }).payload).toMatchObject({
      repeat: { months: 1 },
    });
    // Un ritmo que el formulario no ofrece no se toca.
    const odd = edit({ ...none, repeatMonths: 5, repeatDay: 31 });
    expect([odd.shown.includes('repeat'), 'repeat' in odd.payload]).toEqual([false, false]);
    expect(edit({ ...none, source: 'finance' }).shown).not.toContain('repeat');
  });
});

group('granos', () => {
  const silo = {
    ...data,
    items: [
      ...data.items,
      { id: 'g', kind: 'grain', name: 'Grano de maíz', unit: 'kg', crop: 'maiz' },
      { id: 'm', kind: 'forage', name: 'Maíz molido', unit: 'kg' },
    ],
    stock: [
      { itemId: 'g', warehouseId: 'n', quantity: '50000' },
      { itemId: 'g', warehouseId: 'x', quantity: '9000' },
    ],
    partners: [
      { id: 'a', name: 'Acopio', taxId: null },
      { id: 'b', name: 'Otro', taxId: null },
    ],
    finance: {
      accounts: [],
      bills: [],
      unbilled: [],
      results: [],
      unbilledGrain: ['t1', 't2'].map((eventId, i) => ({
        eventId,
        farmId: 'f',
        itemId: 'g',
        kilos: `${30000 - i * 1500}.000`,
        partnerId: 'a',
        occurredOn: '2026-12-20',
        waybill: null,
      })),
    },
  } as unknown as Snapshot;
  const forms = specs({ data: silo, farm });
  const names = (f?: { options?: { label: string }[] }) => f?.options?.map((o) => o.label);
  const field = (spec: FormSpec, name: string, v: Values = {}) =>
    resolve(spec, v).fields.find((f) => f.name === name) as never;
  it('un forraje no ofrece grano, y el grano solo pasa a un alimento en kilos', () => {
    expect(names(field(forms.consume(), 'item'))).not.toContain('Grano de maíz');
    expect(names(field(forms.grainFeed(), 'silo'))).toEqual(['Grano de maíz en Galpón norte']);
    expect(names(field(forms.grainFeed(), 'to'))).toEqual(['Maíz molido']);
  });
  it('la liquidación junta los viajes y calcula el neto por tonelada', () => {
    const spec = forms.bill({ direction: 'sale' });
    const values = { partner: 'a', load: 'all:g', price: '200.000', vat0: '10.5' };
    const { payload } = spec.build(resolve(spec, { ...spec.initial, ...values }).current);
    expect(payload).toMatchObject({
      deliveryIds: ['t1', 't2'],
      lines: [{ account: 'grain_sale', net: '11700000.00', kilos: '58500' }],
    });
    expect(field(spec, 'load', { partner: 'b' })).toBeUndefined();
  });
});

group('reservas y viajes', () => {
  const sold = {
    ...data,
    partners: [
      { id: 'a', name: 'Frigorífico', taxId: null },
      { id: 't', name: 'Transporte', taxId: null },
    ],
    reservations: [
      {
        id: 'r',
        farmId: 'f',
        partnerId: 'a',
        kind: 'cattle',
        herdId: 'recria',
        category: 'novillito',
        itemId: null,
        quantity: '40',
        delivered: '15',
        status: 'open',
      },
    ],
    hauls: [
      {
        id: 'v',
        farmId: 'f',
        destination: 'Planta',
        plannedOn: '2026-12-26',
        plate: null,
        status: 'planned',
        loads: [],
      },
    ],
  } as unknown as Snapshot;
  const forms = specs({ data: sold, farm });
  it('entregar desde la reserva completa la salida con lo que falta', () => {
    const spec = forms.exit();
    const v = fromReservation(sold.reservations[0]!, sold);
    const { current } = resolve(spec, { ...spec.initial, ...v, haul: 'v' });
    expect(spec.build(current).payload).toMatchObject({
      herdId: 'recria',
      paddockId: 'p7',
      category: 'novillito',
      heads: 25,
      reason: 'sale',
      reservationId: 'r',
      haulId: 'v',
    });
  });
  it('si hay algo prometido a otro, pide confirmarlo', () => {
    const spec = forms.exit();
    const more = spec.recover!('reserved')!;
    const start = { ...spec.initial, reason: 'sale', herd: 'recria', ...more };
    expect(resolve(spec, start).fields.map((f) => f.name)).toContain('reservedOk');
    const { current } = resolve(spec, { ...start, heads: '50', reservedOk: '1' });
    expect(spec.build(current).payload).toMatchObject({ reservedReviewed: true });
  });
  it('la reserva cuenta lo que ya está prometido y el flete lleva moneda', () => {
    const v = { herd: 'recria', category: 'novillito' };
    const { fields } = resolve(forms.saleReserve(), v);
    expect(fields.find((f) => f.name === 'heads')?.hint).toContain('25 ya reservadas');
    const names = (x: Values) => resolve(forms.haulPlan(), x).fields.map((f) => f.name);
    expect(names({})).not.toContain('currency');
    expect(names({ freight: '100' })).toContain('currency');
  });
});

group('contratos y calidad', () => {
  const grown = {
    ...data,
    items: [
      ...data.items,
      { id: 'soja', kind: 'grain', name: 'Grano de soja', unit: 'kg', crop: 'soja' },
    ],
    partners: [{ id: 'a', name: 'Acopio', taxId: null }],
    reservations: [
      {
        id: 'k',
        farmId: 'f',
        partnerId: 'a',
        kind: 'grain',
        itemId: 'soja',
        quantity: '100000',
        delivered: '30000',
        status: 'open',
        pricing: 'open',
        contractNo: '77',
        fixBy: '2027-05-30',
        currency: 'USD',
        fixings: [{ eventId: 'x', occurredOn: '2026-12-01', kilos: '40000', unitPrice: '300' }],
      },
    ],
    grainTrips: [
      {
        eventId: 'e',
        farmId: 'f',
        warehouseId: 'w',
        itemId: 'soja',
        occurredOn: '2026-12-20',
        kilos: '30000',
        partnerId: 'a',
        waybill: null,
        reservationId: 'k',
      },
    ],
  } as unknown as Snapshot;
  const forms = specs({ data: grown, farm });
  it('un contrato a fijar pide el plazo y no el precio', () => {
    const names = (x: Values) => resolve(forms.saleReserve(), x).fields.map((f) => f.name);
    expect(names({ kind: 'grain', pricing: 'open' })).toContain('fixBy');
    expect(names({ kind: 'grain', pricing: 'open' })).not.toContain('price');
    expect(names({ kind: 'grain', pricing: 'fixed' })).toContain('price');
    expect(names({ kind: 'cattle' })).not.toContain('pricing');
  });
  it('fijar respeta la moneda del contrato y muestra lo que falta', () => {
    const spec = forms.saleFix();
    const { fields, current } = resolve(spec, { ...spec.initial, kilos: '10000', price: '310' });
    expect(fields.find((f) => f.name === 'kilos')?.hint).toContain('60 t');
    expect(fields.find((f) => f.name === 'currency')?.options).toHaveLength(1);
    expect(spec.build(current).payload).toMatchObject({
      reservationId: 'k',
      currency: 'USD',
      unitPrice: '310',
    });
  });
  it('un análisis manda solo lo que se completó, con la rebaja en negativo', () => {
    const spec = forms.grainTest();
    const { current } = resolve(spec, {
      ...spec.initial,
      sample: 'e',
      moisture: '14,5',
      change: '-',
      percent: '1,5',
    });
    const { payload } = spec.build(current);
    expect(payload).toMatchObject({ deliveryId: 'e', moisture: '14.5', priceChange: '-1.5' });
    expect(payload).not.toHaveProperty('protein');
  });
});

group('menú "Agregar"', () => {
  const ids = (d: Snapshot, search = '') =>
    menuFor(d, search).flatMap((g) => g.options.map((o) => o.id));
  it('cada opción pide el mismo permiso que la operación que abre', () => {
    const all = specs({
      data: {
        ...data,
        planning: { gestationDays: 283, remindDays: [7, 1] },
      } as unknown as Snapshot,
      farm,
    });
    for (const o of MENU.flatMap((g) => g.options)) {
      if (!('act' in o.go)) continue;
      const spec = (all[o.go.act] as (p: Values) => FormSpec)(o.go.preset ?? {});
      const { type } = spec.build(resolve(spec, { ...spec.initial, ...o.go.preset }).current);
      expect([o.id, o.permission]).toEqual([o.id, COMMAND_PERMISSION[type as CommandBody['type']]]);
    }
  });
  it('se busca con las palabras de cada uno', () => {
    expect(ids(data, 'carbunclo')).toContain('vaccinate');
    expect(ids(data, 'GÁSOIL')).toContain('supplyIn');
    expect(ids(data, 'xyz')).toEqual([]);
  });
  it('solo ofrece lo que el rol puede cargar', () => {
    const rider = ids({ ...data, role: 'rider' });
    expect(rider).toContain('transfer');
    expect(rider).not.toContain('expense');
  });
  it('dice qué falta para vacunar, en orden, y quién puede resolverlo', () => {
    const steps = guide('vaccinate', data, farm);
    expect(steps.map((x) => x.done)).toEqual([true, true, true, true, true, false]);
    expect(steps.at(-1)!.by).toBe('vetReceive');
    const none = { ...data, role: 'rider' as const, items: [] };
    expect(guide('vaccinate', none, farm).at(-2)).toMatchObject({ done: false, by: null });
    const ready = {
      ...data,
      stock: [{ warehouseId: 'n', itemId: 'v', batchId: 'b', quantity: '50' }],
      batches: [{ id: 'b', itemId: 'v', code: 'L1', expiresOn: '2099-01-01' }],
    } as unknown as Snapshot;
    expect(guide('vaccinate', ready, farm)).toEqual([]);
    const old = { ...ready, batches: [{ ...ready.batches[0]!, expiresOn: '2020-01-01' }] };
    expect(guide('vaccinate', old, farm)).not.toEqual([]);
  });
  it('todo paso lleva a una opción que existe', () => {
    for (const o of MENU.flatMap((g) => g.options))
      for (const step of guide(o.id, { ...data, role: 'owner' }, farm))
        if (step.by) expect(menuOption(step.by)).toBeDefined();
  });
});
