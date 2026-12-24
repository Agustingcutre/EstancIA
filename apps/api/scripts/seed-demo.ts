import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { addDays, addMonths, campaignAt, todayIn, type Snapshot } from '@estancia/domain';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { Database } from '../src/db.ts';

/** Datos sintéticos. No describen ningún establecimiento real. Usa la API, así pasa por las mismas reglas. */
const config = loadConfig();
if (config.AUTH_MODE !== 'dev') throw new Error('Los datos demo solo se cargan con AUTH_MODE=dev');
const ownerUrl = process.env.MIGRATION_DATABASE_URL;
if (!ownerUrl) throw new Error('Falta MIGRATION_DATABASE_URL');
const email = 'demo@estancia.local';

const db = new Database(config.DATABASE_URL);
const app = createApp({ config, db, log: () => {} });
let token = '';
async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await app.request(`/v1${path}`, {
    method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(`${path}: ${JSON.stringify(data)}`);
  return data as T;
}
type Id = { id: string };

token = (await call<{ token: string }>('POST', '/auth/dev-login', { email })).token;
const me = await call<{ organizations: { isDemo: boolean }[] }>('GET', '/me');
if (me.organizations.some((o) => o.isDemo)) {
  console.log(`La demo ya existe. Ingresá con ${email}`);
} else {
  const { id: orgId } = await call<Id>('POST', '/organizations', {
    name: 'Demo · Los Aromos',
    companyName: 'Empresa Demo',
  });
  const o = `/organizations/${orgId}`;
  const { snapshot } = await call<{ snapshot: { companies: Id[] } }>('GET', `${o}/sync`);
  const { id: farmId } = await call<Id>('POST', `${o}/farms`, {
    companyId: snapshot.companies[0]!.id,
    name: 'Campo Demo Norte',
  });
  const [x, y] = [-60.02, -37.02];
  const box = (dx: number, dy: number) => ({
    type: 'Polygon',
    coordinates: [
      [
        [x + dx, y + dy],
        [x + dx + 0.009, y + dy],
        [x + dx + 0.009, y + dy + 0.007],
        [x + dx, y + dy + 0.007],
        [x + dx, y + dy],
      ],
    ],
  });
  const paddock = async (name: string, boundary: unknown = null) =>
    (await call<Id>('POST', `${o}/paddocks`, { farmId, name, boundary })).id;
  const p1 = await paddock('Potrero 1', box(0, 0));
  const p7 = await paddock('Potrero 7', box(0.01, 0));
  const lot5 = await paddock('Lote 5', box(0, 0.008));
  const low = await paddock('El bajo', box(0.01, 0.008));
  const warehouse = async (name: string) =>
    (await call<Id>('POST', `${o}/warehouses`, { farmId, name })).id;
  const north = await warehouse('Galpón norte');
  const south = await warehouse('Galpón sur');
  const item = async (kind: string, name: string, unit: string) =>
    (await call<Id>('POST', `${o}/items`, { kind, name, unit })).id;
  const alfalfa = await item('forage', 'Rollo de alfalfa', 'rollo');
  await item('forage', 'Rollo de moha', 'rollo');
  const vaccine = await item('veterinary', 'Vacuna carbunclo (demo)', 'dosis');
  const wormer = await item('veterinary', 'Antiparasitario (demo)', 'ml');

  const today = todayIn('America/Argentina/Buenos_Aires');
  const on = (days: number) => addDays(today, days);
  /** Cada paso pasa por la misma puerta que usa una persona. */
  const send = async (type: string, payload: object, as = token) => {
    const boss = token;
    token = as;
    try {
      const r = await call<{ refId: string }>('POST', `${o}/commands`, {
        commandId: crypto.randomUUID(),
        channel: 'web',
        command: { type, payload },
      });
      return r.refId;
    } finally {
      token = boss;
    }
  };
  const forage = { warehouseId: north, itemId: alfalfa };
  await send('forage.receive', { ...forage, quantity: '60', occurredOn: on(-12) });
  await send('forage.consume', { ...forage, quantity: '14', occurredOn: on(-3) });
  await send('planning.configure', {
    gestationDays: 283,
    pregnancyCheckDays: 60,
    weaningDays: 180,
    remindDays: [7, 1, 0],
  });

  // Un veterinario ficticio del equipo: es quien valida los protocolos.
  const vetMail = 'veterinaria@estancia.local';
  const invitation = await call<{ token: string }>('POST', `${o}/invitations`, {
    email: vetMail,
    role: 'veterinarian',
    farmIds: null,
  });
  const boss = token;
  const vet = (await call<{ token: string }>('POST', '/auth/dev-login', { email: vetMail })).token;
  token = vet;
  await call('POST', '/invitations/accept', { token: invitation.token });
  token = boss;
  // Y un recorredor ficticio: cuenta, pero no corrige el saldo.
  const riderMail = 'recorredor@estancia.local';
  const second = await call<{ token: string }>('POST', `${o}/invitations`, {
    email: riderMail,
    role: 'rider',
    farmIds: [farmId],
  });
  const rider = (await call<{ token: string }>('POST', '/auth/dev-login', { email: riderMail }))
    .token;
  token = rider;
  await call('POST', '/invitations/accept', { token: second.token });
  token = boss;

  const cria = await send('herd.create', { farmId, name: 'Cría' });
  const recria = await send('herd.create', { farmId, name: 'Recría' });
  const enter = (herdId: string, paddockId: string, category: string, heads: number) =>
    send('cattle.enter', {
      herdId,
      paddockId,
      category,
      heads,
      reason: 'opening',
      occurredOn: on(-120),
    });
  await enter(cria, p1, 'vaca', 150);
  await enter(cria, lot5, 'vaquillona', 80);
  await enter(cria, p1, 'toro', 6);
  await enter(recria, low, 'novillito', 180);
  await send('cattle.transfer', {
    herdId: recria,
    fromPaddockId: low,
    toPaddockId: p7,
    category: 'novillito',
    heads: 60,
    occurredOn: on(-9),
  });
  const cow = await send('animal.identify', {
    herdId: cria,
    category: 'vaca',
    visualTag: '000123',
  });
  await send('weight.record', { animalId: cow, kilos: '412', occurredOn: on(-60) });
  await send('weight.record', { animalId: cow, kilos: '431', occurredOn: on(-5) });
  const young = { herdId: recria, category: 'novillito', heads: 40 };
  await send('weight.record', { ...young, kilos: '236.5', occurredOn: on(-9) });

  const receive = (itemId: string, batch: string, expires: number, quantity: string) =>
    send('vet.receive', {
      warehouseId: north,
      itemId,
      batch,
      expiresOn: on(expires),
      quantity,
      occurredOn: on(-40),
    });
  await receive(vaccine, 'DEMO-A12', 210, '100');
  await receive(wormer, 'DEMO-P4', 24, '900');
  // Dosis y plazos inventados para mostrar el circuito: no son una indicación sanitaria.
  const protocol = async (payload: object) => {
    const id = await send('protocol.create', payload);
    await send(
      'protocol.review',
      { protocolId: id, decision: 'validate', reference: 'Matrícula ficticia, solo demo' },
      vet,
    );
    return id;
  };
  const yearly = await protocol({
    name: 'Carbunclo anual (demo)',
    kind: 'vaccination',
    itemId: vaccine,
    dosePerHead: '1',
    categories: ['vaca', 'vaquillona'],
    boosterDays: 21,
    repeatDays: 365,
    withdrawalDays: 14,
  });
  await send('protocol.create', {
    name: 'Desparasitación de recría (demo)',
    kind: 'deworming',
    itemId: wormer,
    dosePerHead: '5',
    categories: ['novillito'],
    boosterDays: null,
    repeatDays: 90,
    withdrawalDays: null,
  });
  await send('health.plan', {
    protocolId: yearly,
    herdId: cria,
    category: 'vaquillona',
    dueOn: on(2),
  });
  await send('health.plan', { protocolId: yearly, herdId: cria, category: 'vaca', dueOn: on(6) });

  await send('repro.service', {
    herdId: cria,
    category: 'vaca',
    heads: 150,
    method: 'natural',
    startOn: on(-110),
    endOn: on(-65),
  });
  const task = (kind: string, title: string, days: number, extra: object = {}) =>
    send('task.create', { farmId, kind, title, dueOn: on(days), ...extra });
  await task('paddock_rotation', 'Pasar la recría a El bajo', 3, {
    herdId: recria,
    paddockId: low,
  });
  await task('drone_check', 'Recorrida con dron de El bajo', 5, { paddockId: low });
  await task('financial_due', 'Vence la cuota del crédito', 9);
  await task('admin_due', 'Renovar el seguro de la camioneta', 18);

  for (const [days, mm] of [
    [-310, 62],
    [-285, 41],
    [-240, 18],
    [-214, 33],
    [-170, 12],
    [-131, 27],
    [-98, 45],
    [-74, 71],
    [-52, 38],
    [-33, 24],
    [-19, 55],
    [-8, 16.5],
    [-2, 31],
  ] as const)
    await send('rain.record', { farmId, occurredOn: on(days), mm: String(mm) });

  const fuel = await item('fuel', 'Gasoil', 'litro');
  const seed = await item('agro_input', 'Semilla de maíz (demo)', 'kg');
  const urea = await item('agro_input', 'Fertilizante (demo)', 'kg');
  const stockIn = (itemId: string, quantity: string, totalCost: string) =>
    send('supply.receive', {
      warehouseId: north,
      itemId,
      quantity,
      occurredOn: on(-90),
      totalCost,
      currency: 'ARS',
    });
  // Precios inventados: no son una referencia de mercado.
  await stockIn(fuel, '3000', '3300000');
  await stockIn(seed, '1500', '1800000');
  await stockIn(urea, '2000', '1500000');
  const machine = (name: string, kind: string, meter: string, value?: string) =>
    send('machine.create', {
      farmId,
      name,
      kind,
      meter,
      ...(value ? { value, readOn: on(-120) } : {}),
    });
  const tractor = await machine('Tractor grande', 'tractor', 'hours', '3180');
  const truck = await machine('Camioneta', 'vehicle', 'km', '118400');
  const fixed = (name: string, kind: string, paddockId: string) =>
    send('machine.create', { farmId, name, kind, meter: 'none', paddockId });
  const mill = await fixed('Molino del bajo', 'water', low);
  await fixed('Bebedero del 7', 'water', p7);
  await fixed('Alambrado sur', 'fence', p1);
  await send('machine.status', {
    machineId: mill,
    status: 'broken',
    reason: 'No sube agua',
    fixBy: on(1),
  });
  await send('machine.plan', {
    machineId: tractor,
    name: 'Aceite y filtros',
    everyMeter: 250,
    lastOn: on(-120),
    lastValue: '3180',
  });
  await send('machine.plan', {
    machineId: truck,
    name: 'Cambio de aceite',
    everyMeter: 10000,
    everyDays: 180,
    lastOn: on(-120),
    lastValue: '118400',
  });
  await send('machine.meter', { machineId: tractor, value: '3392', occurredOn: on(-4) });
  await send('machine.meter', { machineId: truck, value: '125100', occurredOn: on(-6) });
  for (const days of [-60, -31, -5])
    await send('supply.consume', {
      warehouseId: north,
      itemId: fuel,
      quantity: '180',
      machineId: tractor,
      occurredOn: on(days),
    });

  const season = campaignAt(today);
  const campaignId = await send('campaign.create', season);
  const maize = await send('crop.create', {
    farmId,
    campaignId,
    paddockId: lot5,
    crop: 'maiz',
    areaHa: '58',
  });
  await send('work.record', {
    cropId: maize,
    kind: 'sowing',
    occurredOn: on(-45),
    areaHa: '58',
    machineId: tractor,
    inputs: [{ itemId: seed, warehouseId: north, quantity: '1160' }],
  });
  await send('work.plan', {
    cropId: maize,
    kind: 'fertilizing',
    dueOn: on(4),
    areaHa: '58',
    contractor: 'Aplicador Demo',
    note: 'No aplicar con pronóstico de lluvia fuerte.',
    inputs: [{ itemId: urea, perHa: '80' }],
  });
  // Trigo ya cosechado: una parte se guardó y otra salió directo del lote.
  const silo = await warehouse('Silobolsa del lote 6');
  const wheat = await send('crop.create', {
    farmId,
    campaignId,
    paddockId: await paddock('Lote 6'),
    crop: 'trigo',
    areaHa: '45',
  });
  const wheatPlan = await send('work.plan', {
    cropId: wheat,
    kind: 'fertilizing',
    dueOn: on(-70),
    areaHa: '45',
    inputs: [{ itemId: urea, perHa: '10' }],
  });
  await send('work.record', {
    cropId: wheat,
    planId: wheatPlan,
    kind: 'fertilizing',
    occurredOn: on(-70),
    areaHa: '45',
    inputs: [{ itemId: urea, warehouseId: north, quantity: '500' }],
  });
  await send('work.record', {
    cropId: wheat,
    kind: 'harvest',
    occurredOn: on(-15),
    areaHa: '45',
    inputs: [],
    yieldKg: '171000',
    stored: [{ warehouseId: silo, kilos: '171000' }],
    contractor: 'Cosechero Demo',
    cost: '4500000',
    currency: 'ARS',
  });

  const chute = crypto.randomUUID();
  await send('chute.open', {
    sessionId: chute,
    farmId,
    purpose: 'weighing',
    occurredOn: on(-1),
    herdId: cria,
  });
  for (let i = 1; i <= 8; i++)
    await send('animal.identify', { herdId: cria, category: 'vaca', visualTag: `D${100 + i}` });
  for (let i = 1; i <= 9; i++)
    await send('chute.record', {
      sessionId: chute,
      code: `D${100 + i}`,
      kilos: String(395 + ((i * 17) % 61)),
    });

  // Un corral con encierre abierto, y potreros con pastoreo y descanso definidos.
  const yard = await paddock('Corral 1');
  const finishing = await send('herd.create', { farmId, name: 'Terminación (demo)' });
  await send('cattle.enter', {
    herdId: finishing,
    paddockId: yard,
    category: 'novillo',
    heads: 60,
    reason: 'opening',
    occurredOn: on(-45),
  });
  await send('paddock.configure', { paddockId: yard, use: 'pen', grazeDays: null, restDays: null });
  await send('pen.open', { paddockId: yard, startedOn: on(-45), entryKg: '318' });
  const grain = await item('forage', 'Maíz molido (demo)', 'kg');
  const silage = await item('forage', 'Silo de maíz (demo)', 'kg');
  for (const [itemId, quantity, totalCost] of [
    [grain, '30000', '6000000'],
    [silage, '25000', '1500000'],
  ] as const)
    await send('forage.receive', {
      warehouseId: north,
      itemId,
      quantity,
      occurredOn: on(-46),
      totalCost,
      currency: 'ARS',
    });
  const rationId = await send('ration.create', {
    name: 'Terminación (demo)',
    formulatedBy: 'Nutricionista ficticio de la demo',
    ingredients: [
      { itemId: grain, percent: '65', dryMatter: '88' },
      { itemId: silage, percent: '35', dryMatter: '35' },
    ],
  });
  for (let day = -45; day < 0; day++)
    await send('feed.record', {
      paddockId: yard,
      warehouseId: north,
      rationId,
      quantity: String(720 + ((day + 45) % 5) * 15),
      occurredOn: on(day),
    });
  for (const paddockId of [p1, p7, low])
    await send('paddock.configure', { paddockId, use: 'pasture', grazeDays: 21, restDays: 40 });
  // Medidas y consumos inventados: no son una recomendación.
  for (const [paddockId, kgHa, days] of [
    [p1, '1900', -8],
    [p7, '1450', -3],
  ] as const)
    await send('pasture.measure', {
      paddockId,
      measuredOn: on(days),
      kgHa,
      keepKgHa: '800',
      intakeKg: '9.5',
      method: 'eye',
    });

  // Empresas, importes y precios inventados.
  const supplier = await send('partner.create', { name: 'Agro Demo del Sur' });
  const buyer = await send('partner.create', { name: 'Frigorífico Demo' });
  const elevator = await send('partner.create', { name: 'Acopio Demo' });
  const { items } = (await call<{ snapshot: Snapshot }>('GET', `${o}/sync`)).snapshot;
  const wheatGrain = items.find((i) => i.crop === 'trigo')!.id;
  const trip = async (days: number, quantity: string, waybill: string) => {
    await send('grain.deliver', {
      warehouseId: silo,
      itemId: wheatGrain,
      quantity,
      occurredOn: on(days),
      partnerId: elevator,
      waybill,
    });
  };
  await trip(-12, '30200', 'DEMO-0001');
  await trip(-12, '29800', 'DEMO-0002');
  const open = (await call<{ snapshot: Snapshot }>('GET', `${o}/sync`)).snapshot.finance!
    .unbilledGrain;
  await send('bill.record', {
    farmId,
    direction: 'sale',
    partnerId: elevator,
    issuedOn: on(-8),
    dueOn: on(12),
    currency: 'ARS',
    lines: [{ account: 'grain_sale', net: '13200000', vatRate: '10.5', kilos: '60000' }],
    deliveryIds: open.map((x) => x.eventId),
  });
  await trip(-3, '30500', 'DEMO-0003');
  const bank = await send('account.open', {
    name: 'Banco demo',
    kind: 'bank',
    currency: 'ARS',
    openedOn: on(-60),
    openingBalance: '18500000',
  });
  const cash = await send('account.open', {
    name: 'Caja del campo (demo)',
    kind: 'cash',
    currency: 'ARS',
    openedOn: on(-60),
    openingBalance: '450000',
  });
  await send('account.open', {
    name: 'Dólares demo',
    kind: 'cash',
    currency: 'USD',
    openedOn: on(-60),
    openingBalance: '3200',
  });
  const order = (itemId: string, quantity: string, unitPrice: string, days: number, due: number) =>
    send('purchase.order', {
      farmId,
      partnerId: supplier,
      orderedOn: on(days),
      expectedOn: on(due),
      currency: 'ARS',
      lines: [{ itemId, quantity, unitPrice }],
    });
  const rival = await send('partner.create', { name: 'Cooperativa ficticia' });
  const quote = (partnerId: string, itemId: string, unitPrice: string, extra: object) =>
    send('purchase.quote', {
      farmId,
      partnerId,
      itemId,
      unitPrice,
      currency: 'ARS',
      quotedOn: on(-2),
      validUntil: on(6),
      ...extra,
    });
  await quote(supplier, urea, '940', { delivered: true, paymentDays: 30, quantity: '3000' });
  await quote(rival, urea, '905', { delivered: false, paymentDays: 0 });
  await quote(rival, seed, '1310', {});
  const rolls = await order(alfalfa, '100', '32000', -6, 4);
  await order(fuel, '2000', '1150', -2, 2);
  const { orders } = (
    await call<{ snapshot: { orders: { id: string; lines: Id[] }[] } }>('GET', `${o}/sync`)
  ).snapshot;
  const orderLineId = orders.find((x) => x.id === rolls)!.lines[0]!.id;
  await send('purchase.receive', {
    orderLineId,
    warehouseId: north,
    quantity: '40',
    occurredOn: on(-1),
  });
  await send('bill.record', {
    farmId,
    direction: 'purchase',
    partnerId: supplier,
    number: 'DEMO-0001',
    issuedOn: on(-1),
    dueOn: on(12),
    currency: 'ARS',
    lines: [{ account: 'supplies', net: '1280000', vatRate: '10.5', orderLineId, quantity: '40' }],
  });
  const freight = await send('bill.record', {
    farmId,
    direction: 'purchase',
    partnerId: supplier,
    number: 'DEMO-0002',
    issuedOn: on(-20),
    dueOn: on(-3),
    currency: 'ARS',
    lines: [{ account: 'freight', net: '600000', vatRate: '21' }],
  });
  await send('payment.record', {
    billId: freight,
    accountId: bank,
    amount: '300000',
    occurredOn: on(-5),
  });
  // Un viaje llegado y sin factura, y otro por salir con su reserva.
  const carrier = await send('partner.create', { name: 'Transportes Demo' });
  const past = await send('haul.plan', {
    farmId,
    carrierId: carrier,
    plannedOn: on(-8),
    destination: 'Planta de Frigorífico Demo',
    plate: 'DE000MO',
    freight: '380000',
    currency: 'ARS',
  });
  await send('cattle.exit', {
    herdId: finishing,
    paddockId: yard,
    category: 'novillo',
    heads: 20,
    reason: 'sale',
    occurredOn: on(-8),
    haulId: past,
  });
  await send('haul.arrive', {
    haulId: past,
    arrivedOn: on(-8),
    heads: 20,
    originKg: '7400',
    arrivedKg: '7104',
  });
  const promised = await send('sale.reserve', {
    kind: 'cattle',
    farmId,
    partnerId: buyer,
    herdId: finishing,
    category: 'novillo',
    heads: 30,
    agreedOn: on(-2),
    deliverOn: on(6),
    unitPrice: '3300',
    currency: 'ARS',
  });
  await send('haul.plan', {
    farmId,
    reservationId: promised,
    carrierId: carrier,
    plannedOn: on(6),
    destination: 'Planta de Frigorífico Demo',
    freight: '400000',
    currency: 'ARS',
  });
  await send('sale.reserve', {
    kind: 'grain',
    farmId,
    partnerId: elevator,
    itemId: wheatGrain,
    kilos: '28000',
    agreedOn: on(-1),
    deliverOn: on(12),
    unitPrice: '228000',
    currency: 'ARS',
  });
  // Un contrato a fijar, con una parte entregada, analizada y con precio.
  const forward = await send('sale.reserve', {
    kind: 'grain',
    farmId,
    partnerId: elevator,
    itemId: wheatGrain,
    kilos: '60000',
    agreedOn: on(-15),
    deliverFrom: on(-10),
    deliverOn: on(25),
    contractNo: 'DEMO-31',
    pricing: 'open',
    fixBy: on(40),
  });
  await send('sale.fix', {
    reservationId: forward,
    occurredOn: on(-6),
    kilos: '20000',
    unitPrice: '231000',
    currency: 'ARS',
  });
  await send('grain.deliver', {
    warehouseId: silo,
    itemId: wheatGrain,
    quantity: '9800',
    occurredOn: on(-4),
    reservationId: forward,
    waybill: 'DEMO-0004',
  });
  const { grainTrips } = (
    await call<{ snapshot: { grainTrips: { eventId: string; waybill: string | null }[] } }>(
      'GET',
      `${o}/sync`,
    )
  ).snapshot;
  await send('grain.test', {
    farmId,
    deliveryId: grainTrips.find((x) => x.waybill === 'DEMO-0004')!.eventId,
    testedOn: on(-3),
    certificate: 'DEMO-C3',
    moisture: '14.8',
    foreignMatter: '1.2',
    protein: '11.4',
    testWeight: '78.5',
    kilosOff: '147',
  });
  const { finance } = (
    await call<{ snapshot: { finance: { unbilled: { eventId: string }[] } } }>('GET', `${o}/sync`)
  ).snapshot;
  const sale = await send('bill.record', {
    farmId,
    direction: 'sale',
    partnerId: buyer,
    number: 'DEMO-V-01',
    issuedOn: on(-8),
    dueOn: on(22),
    currency: 'ARS',
    exitEventId: finance.unbilled[0]!.eventId,
    lines: [{ account: 'cattle_sale', net: '24000000', vatRate: '10.5', heads: 20, kilos: '7400' }],
  });
  await send('payment.record', {
    billId: sale,
    accountId: bank,
    amount: '12000000',
    occurredOn: on(-2),
  });
  // Lo que falta de la venta entra con un cheque; al proveedor se le paga con uno propio.
  await send('payment.record', {
    billId: sale,
    cheque: { number: '30012', bank: 'Banco ficticio', dueOn: on(0) },
    amount: '8000000',
    occurredOn: on(-1),
  });
  await send('payment.record', {
    billId: freight,
    accountId: bank,
    cheque: { number: '1001', dueOn: on(6) },
    amount: '200000',
    withholdings: [{ tax: 'income', amount: '6000' }],
    occurredOn: on(-1),
  });
  await send('credit.advance', {
    farmId,
    direction: 'purchase',
    partnerId: supplier,
    currency: 'ARS',
    accountId: bank,
    amount: '500000',
    occurredOn: on(-1),
  });
  for (const [category, amount, description, days] of [
    ['machinery', '85000', 'Correas y filtros', -4],
    ['labor', '120000', 'Jornales de alambrado', -2],
  ] as const)
    await send('expense.record', {
      farmId,
      accountId: cash,
      category,
      amount,
      occurredOn: on(days),
      description,
    });
  const diesel = await send('chart.add', { account: 'fuel', number: '5.6.1', name: 'Gasoil' });
  await send('bill.record', {
    farmId,
    direction: 'purchase',
    partnerId: supplier,
    number: 'DEMO-0009',
    issuedOn: on(-3),
    dueOn: on(20),
    currency: 'ARS',
    perceptions: [
      { tax: 'vat', amount: '27000' },
      { tax: 'gross_income', jurisdiction: 'Buenos Aires', amount: '13500' },
    ],
    lines: [
      {
        account: 'fuel',
        subaccountId: diesel,
        description: 'Gasoil demo',
        net: '900000',
        vatRate: '21',
      },
    ],
  });
  await send('journal.entry', {
    occurredOn: on(-1),
    currency: 'ARS',
    description: 'Ajuste demo del contador',
    lines: [
      { account: 'taxes', side: 'debit', amount: '13500' },
      { account: 'other_taxes', side: 'credit', amount: '13500' },
    ],
  });
  await send('stock.transfer', {
    itemId: alfalfa,
    fromWarehouseId: north,
    toWarehouseId: south,
    quantity: '25',
    occurredOn: on(-1),
  });
  await send('stock.minimum', { farmId, itemId: alfalfa, quantity: '120' });
  await send('stock.minimum', { farmId, itemId: fuel, quantity: '500' });
  await send('item.pack', { itemId: urea, name: 'bolsa', size: '50' });
  await send(
    'stock.count',
    {
      warehouseId: south,
      itemId: alfalfa,
      expected: '25',
      counted: '22',
      occurredOn: today,
      reason: 'Tres rollos podridos abajo',
    },
    rider,
  );
  await send('task.create', {
    farmId,
    kind: 'admin_due',
    title: 'Pagar la luz del campo',
    dueOn: on(6),
    repeatMonths: 1,
  });
  await send('machine.swap', {
    machineId: truck,
    lastValue: '125400',
    value: '0',
    occurredOn: on(-3),
  });

  // Costos: supuestos inventados para mostrar el tablero, no una referencia.
  await send('fx.record', { on: on(-120), arsPerUsd: '1400', source: 'Valor inventado' });
  await send('weight.record', { ...young, kilos: '181', occurredOn: on(-119) });
  for (const [kilos, days] of [
    ['302', -118],
    ['331', -4],
  ] as const)
    await send('weight.record', {
      herdId: cria,
      category: 'vaquillona',
      heads: 40,
      kilos,
      occurredOn: on(days),
    });
  for (const [category, heads, kilos, days] of [
    ['vaca', 150, '412', -118],
    ['vaca', 150, '426', -3],
    ['toro', 6, '690', -118],
    ['toro', 6, '705', -3],
  ] as const)
    await send('weight.record', { herdId: cria, category, heads, kilos, occurredOn: on(days) });
  await send('weight.record', {
    herdId: finishing,
    category: 'novillo',
    heads: 40,
    kilos: '374',
    occurredOn: on(-1),
  });
  for (const [key, price] of [
    ['vaca', '1900'],
    ['toro', '2100'],
    ['vaquillona', '2700'],
    ['novillito', '3400'],
    ['novillo', '3200'],
  ] as const)
    await send('cost.price', {
      kind: 'cattle',
      key,
      price,
      currency: 'ARS',
      on: on(-1),
      source: 'Valor inventado',
    });
  await send('cost.price', {
    kind: 'grain',
    key: 'trigo',
    price: '225000',
    currency: 'ARS',
    on: on(-5),
    source: 'Valor inventado',
  });
  for (const [refId, activity] of [
    [cria, 'cria'],
    [recria, 'recria'],
    [finishing, 'feedlot'],
  ] as const)
    await send('cost.unit', { kind: 'herd', refId, activity });
  const office = await send('cost.center', { name: 'Administración' });
  await send('cost.center', { name: 'Seguros', parentId: office });
  await send('cost.rule', { farmId, scope: 'all', cattlePercent: '70' });
  await send('asset.create', {
    farmId,
    name: 'Tractor grande',
    machineId: tractor,
    cost: '60000',
    residual: '20000',
    currency: 'USD',
    boughtOn: on(-700),
    lifeYears: 10,
  });
  // El mismo arreglo cargado como gasto y en la máquina: el tablero avisa que puede estar repetido.
  await send('machine.service', {
    machineId: tractor,
    kind: 'repair',
    detail: 'Correas y filtros',
    occurredOn: on(-4),
    cost: '85000',
    currency: 'ARS',
    works: true,
  });
  const month = today.slice(0, 7);
  for (const [line, amount] of [
    ['feed', '3500000'],
    ['labor', '150000'],
    ['fuel', '150000'],
  ] as const)
    await send('budget.set', {
      farmId,
      line,
      from: month,
      to: addMonths(month, 5),
      amount,
      currency: 'ARS',
    });
  await send('cost.opportunity', {
    farmId,
    landHa: '240',
    landPerHa: '110',
    currency: 'USD',
    capitalRate: '4',
  });
  // Dos vuelos inventados. El video es un dibujo animado: no se ve ningún campo ni animal real.
  const seen = (await call<{ snapshot: Snapshot }>('GET', `${o}/sync`)).snapshot;
  const headsIn = (id: string) =>
    seen.cattle.filter((c) => c.paddockId === id).reduce((n, c) => n + c.heads, 0);
  const fly = async (paddockId: string, days: number, note: string) => {
    const missionId = crypto.randomUUID();
    const where = { farmId, paddockId, purpose: 'count' };
    await send('mission.create', { missionId, ...where, flownOn: on(days), note });
    return missionId;
  };
  const flown = await fly(low, 0, 'Vuelo de demostración');
  await send('mission.count', { missionId: flown, heads: headsIn(low) - 2 });
  const filmed = await fly(p7, 0, 'Video dibujado, de demostración');
  if (config.FILES_DIR) {
    const film = await readFile(new URL('../../../e2e/fixtures/vuelo-demo.mp4', import.meta.url));
    const { videoId } = await call<{ videoId: string }>('POST', `${o}/missions/${filmed}/videos`, {
      ...{ name: 'vuelo-demo.mp4', bytes: film.length, seconds: 10, width: 640, height: 360 },
    });
    await app.request(`/v1${o}/videos/${videoId}/parts/0`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}` },
      body: new Uint8Array(film),
    });
  }
  // Papeles inventados: el propio PDF dice que es de demostración.
  const page = 'BT /F1 18 Tf 60 760 Td (Documento de demostracion, sin validez) Tj ET';
  const pdf = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length ${page.length}>>stream
${page}
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>`;
  if (config.FILES_DIR)
    for (const [kind, name, expires, machineId] of [
      ['insurance', 'Póliza de la camioneta (demo)', 20, truck],
      ['license', 'VTV de la camioneta (demo)', -9, truck],
      ['health', 'Análisis de agua del bajo (demo)', null, null],
      ['contract', 'Contrato de pastaje (demo)', 95, null],
    ] as const) {
      const r = await app.request(`/v1${o}/files`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        body: pdf,
      });
      const { fileId } = (await r.json()) as { fileId: string };
      await send('document.add', {
        farmId,
        fileId,
        kind,
        name,
        issuedOn: on(-120),
        ...(expires === null ? {} : { expiresOn: on(expires) }),
        ...(machineId ? { link: { kind: 'machine', id: machineId } } : {}),
      });
    }
  // Mercado: otra organización inventada, para ver las dos puntas de una negociación.
  const until = on(20);
  const zone = { province: 'Buenos Aires', phone: '000 000-0000' };
  await send('market.profile', {
    ...{ name: 'Campo Demo Norte', role: 'producer', locality: 'Partido Demo', ...zone },
  });
  const offered = crypto.randomUUID();
  const place = { province: 'Buenos Aires', locality: 'Partido Demo' };
  await send('market.publish', {
    ...{ listingId: offered, kind: 'sell', goods: 'cattle', category: 'ternero', heads: 40 },
    ...{ kgHead: '180', kgSource: 'estimate', ...place, until },
    ...{
      price: '3300',
      priceUnit: 'kg',
      currency: 'ARS',
      terms: 'Precio inventado, de demostración',
    },
  });
  const mine = token;
  token = (
    await call<{ token: string }>('POST', '/auth/dev-login', { email: 'otra@estancia.local' })
  ).token;
  const otherOrg = (
    await call<Id>('POST', '/organizations', {
      name: 'Transportes Demo',
      companyName: 'Transportes Demo',
    })
  ).id;
  const deal = (type: string, payload: object) =>
    call('POST', `/organizations/${otherOrg}/commands`, {
      commandId: crypto.randomUUID(),
      channel: 'web',
      command: { type, payload },
    });
  await deal('market.profile', {
    ...{ name: 'Transportes Demo', role: 'both', locality: 'Ciudad Demo', ...zone },
  });
  const truckId = crypto.randomUUID();
  await deal('market.truck', { truckId, name: 'Jaula 1', body: 'cage', heads: 60, active: true });
  await deal('market.publish', {
    ...{ listingId: crypto.randomUUID(), kind: 'truck', goods: 'cattle', truckId, ...place, until },
    ...{ price: '1500', priceUnit: 'km', currency: 'ARS', terms: 'Tarifa inventada' },
  });
  await deal('market.publish', {
    ...{ listingId: crypto.randomUUID(), kind: 'buy', goods: 'grain', crop: 'maiz', tons: '90' },
    ...{ ...place, until },
  });
  const other = new pg.Client({ connectionString: ownerUrl });
  await other.connect();
  await other.query('update app.organization set is_demo = true where id = any($1)', [
    [orgId, otherOrg],
  ]);
  await other.end();
  await deal('market.offer', {
    ...{ offerId: crypto.randomUUID(), listingId: offered, price: '3100', priceUnit: 'kg' },
    ...{ currency: 'ARS', message: 'Los retiro yo' },
  });
  token = mine;
  await db.raiseAlerts();
  const admin = new pg.Client({ connectionString: ownerUrl });
  await admin.connect();
  await admin.query('update app.organization set is_demo = true where id = $1', [orgId]);
  await admin.end();
  console.log(`Demo lista. Ingresá con ${email}`);
}
await db.close();
