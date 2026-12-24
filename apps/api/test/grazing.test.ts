import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, penResult, type Snapshot } from '@estancia/domain';
import { owner, today, world, type World } from './helpers.ts';

let w: World;
let herd: string;
let bajo: string;
let corral: string;
let maize: string;
let silage: string;
const ago = (n: number) => addDays(today, -n);
async function run(type: string, payload: object, who = w.boss): Promise<string> {
  const r = await w.send(who, { type, payload });
  if (r.status !== 200) throw new Error(`${type}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.refId;
}
const code = async (type: string, payload: object, who = w.boss): Promise<string> =>
  (await w.send(who, { type, payload })).body.error?.code ?? 'ok';
const see = async (who = w.boss): Promise<Snapshot> =>
  (await who.must('GET', `${w.base}/sync`)).snapshot;
const undo = async (type: string) => {
  const list = await w.boss.must('GET', `${w.base}/farms/${w.farmId}/history`);
  const { eventId } = list.find(
    (e: { type: string; reversed: boolean }) => e.type === type && !e.reversed,
  );
  return code('record.reverse', { eventId, reason: 'Se cargó mal' });
};
const make = async (path: string, body: object): Promise<string> =>
  (await w.boss.must('POST', `${w.base}/${path}`, body)).id;
const quantity = async (itemId: string) =>
  Number((await see()).stock.find((s) => s.itemId === itemId)?.quantity ?? 0);
const enter = (paddockId: string, heads: number, occurredOn: string) =>
  run('cattle.enter', {
    herdId: herd,
    paddockId,
    category: 'novillito',
    heads,
    reason: 'opening',
    occurredOn,
  });
const move = (from: string, to: string, heads: number, occurredOn = today) =>
  run('cattle.transfer', {
    herdId: herd,
    fromPaddockId: from,
    toPaddockId: to,
    category: 'novillito',
    heads,
    occurredOn,
  });
const ration = (extra: object = {}) => ({
  name: 'Terminación',
  formulatedBy: 'Nutricionista de prueba',
  ingredients: [
    { itemId: maize, percent: '70', dryMatter: '88' },
    { itemId: silage, percent: '30', dryMatter: '35' },
  ],
  ...extra,
});

beforeEach(async () => {
  w = await world();
  herd = await run('herd.create', { farmId: w.farmId, name: 'Invernada' });
  bajo = await make('paddocks', { farmId: w.farmId, name: 'El bajo' });
  corral = await make('paddocks', { farmId: w.farmId, name: 'Corral 1' });
  maize = await make('items', { kind: 'forage', name: 'Maíz molido', unit: 'kg' });
  silage = await make('items', { kind: 'forage', name: 'Silo de maíz', unit: 'kg' });
  for (const itemId of [maize, silage])
    await run('forage.receive', {
      warehouseId: w.north,
      itemId,
      quantity: '1000',
      occurredOn: ago(60),
    });
});

describe('pastoreo', () => {
  const setup = (extra: object = {}) => ({
    paddockId: bajo,
    use: 'pasture',
    grazeDays: 10,
    restDays: 30,
    ...extra,
  });
  const rotation = async () =>
    (await see()).tasks.filter((t) => t.source === 'grazing' && t.status === 'open');

  it('la rotación sale de los movimientos y se cumple al sacar la hacienda', async () => {
    await enter(bajo, 40, ago(4));
    expect(await rotation()).toEqual([]);
    await run('paddock.configure', setup());
    let [task] = await rotation();
    expect(task).toMatchObject({ paddockId: bajo, dueOn: addDays(today, 6) });
    expect(await code('task.complete', { taskId: task!.id, occurredOn: today })).toBe(
      'needs_record',
    );
    await move(bajo, corral, 15);
    expect(await rotation()).toHaveLength(1);
    await move(bajo, corral, 25);
    expect(await rotation()).toEqual([]);
    expect((await see()).paddocks.find((p) => p.id === bajo)).toMatchObject({
      occupiedSince: null,
      emptySince: today,
    });
    expect(await undo('cattle.transfer')).toBe('ok');
    [task] = await rotation();
    expect(task).toMatchObject({ dueOn: addDays(today, 6) });
    expect((await see()).paddocks.find((p) => p.id === bajo)!.occupiedSince).toBe(ago(4));
  });
  it('respeta la fecha que puso una persona mientras el cálculo no cambie', async () => {
    await run('paddock.configure', setup());
    await enter(bajo, 40, ago(4));
    const [task] = await rotation();
    await run('task.update', { taskId: task!.id, dueOn: addDays(today, 9) });
    await enter(bajo, 5, today);
    expect((await rotation())[0]!.dueOn).toBe(addDays(today, 9));
    await run('paddock.configure', setup({ grazeDays: 20 }));
    expect((await rotation())[0]!.dueOn).toBe(addDays(today, 16));
    await run('paddock.configure', setup({ grazeDays: null }));
    expect(await rotation()).toEqual([]);
  });
  it('anular la entrada no deja una rotación colgada', async () => {
    await run('paddock.configure', setup());
    await enter(bajo, 40, today);
    expect(await rotation()).toHaveLength(1);
    expect(await undo('cattle.enter')).toBe('ok');
    expect(await rotation()).toEqual([]);
  });
});

describe('alimento', () => {
  const feed = (extra: object = {}) => ({
    paddockId: corral,
    warehouseId: w.north,
    quantity: '100',
    occurredOn: today,
    ...extra,
  });
  it('una ración descuenta cada ingrediente, y anularla los devuelve', async () => {
    await enter(corral, 20, ago(10));
    const rationId = await run('ration.create', ration());
    await run('feed.record', feed({ rationId }));
    expect([await quantity(maize), await quantity(silage)]).toEqual([930, 970]);
    const [f] = (await see()).feedings;
    expect(f).toMatchObject({ heads: 20, kilos: '100.000', dryKilos: '72.100' });
    const { body } = await w.boss.get(`${w.base}/farms/${w.farmId}/movements`);
    expect(await code('stock.reverse', { movementId: body[0].id, reason: 'Se cargó mal' })).toBe(
      'not_reversible',
    );
    expect(await undo('feed.record')).toBe('ok');
    expect([await quantity(maize), await quantity(silage)]).toEqual([1000, 1000]);
    expect((await see()).feedings).toEqual([]);
  });
  it('si falta un ingrediente no se descuenta ninguno', async () => {
    await enter(corral, 20, ago(10));
    const rationId = await run('ration.create', ration());
    expect(await code('feed.record', feed({ rationId, quantity: '1500' }))).toBe(
      'insufficient_stock',
    );
    expect([await quantity(maize), await quantity(silage)]).toEqual([1000, 1000]);
  });
  it('dos entregas simultáneas no pasan del stock', async () => {
    await enter(corral, 20, ago(10));
    const all = await Promise.all(
      [1, 2, 3].map(() => code('feed.record', feed({ itemId: maize, quantity: '500' }))),
    );
    expect(all.sort()).toEqual(['insufficient_stock', 'ok', 'ok']);
    expect(await quantity(maize)).toBe(0);
  });
  it('una vacuna no es alimento, ni en una entrega ni en una ración, ni por la base', async () => {
    await enter(corral, 20, ago(10));
    expect(await code('feed.record', feed({ itemId: w.vaccine, quantity: '5' }))).toBe(
      'wrong_item_kind',
    );
    const bad = { ingredients: [{ itemId: w.vaccine, percent: '100' }] };
    expect(await code('ration.create', ration(bad))).toBe('wrong_item_kind');
    const id = await run('ration.create', ration());
    await expect(
      owner.query(
        `insert into app.ration_item (ration_id, org_id, item_id, percent)
         select $1, org_id, id, 10 from app.item where id = $2`,
        [id, w.vaccine],
      ),
    ).rejects.toThrow(/foreign key/);
  });
  it('sin hacienda no hay entrega, y los porcentajes cierran en 100', async () => {
    expect(await code('feed.record', feed({ itemId: maize }))).toBe('insufficient_heads');
    const short = { ingredients: [{ itemId: maize, percent: '70' }] };
    expect(await code('ration.create', ration(short))).toBe('validation');
    await run('ration.create', ration());
    expect(await code('ration.create', ration({ name: 'terminación' }))).toBe('duplicate');
  });
});

describe('encierres', () => {
  const open = (extra: object = {}) => ({
    paddockId: corral,
    startedOn: ago(50),
    entryKg: '300',
    ...extra,
  });
  beforeEach(async () => {
    await enter(corral, 20, ago(50));
  });
  const pen = () =>
    run('paddock.configure', { paddockId: corral, use: 'pen', grazeDays: null, restDays: null });

  it('mide días, ganancia y conversión con lo registrado', async () => {
    expect(await code('pen.open', open())).toBe('validation');
    await pen();
    const lotId = await run('pen.open', open());
    expect(await code('pen.open', open())).toBe('duplicate');
    const rationId = await run('ration.create', ration());
    await run('feed.record', {
      paddockId: corral,
      warehouseId: w.north,
      quantity: '1000',
      rationId,
      occurredOn: ago(20),
    });
    // Mueren cuatro a los 25 días: dejan de contar desde ahí.
    await run('cattle.exit', {
      herdId: herd,
      paddockId: corral,
      category: 'novillito',
      heads: 4,
      reason: 'death',
      occurredOn: ago(25),
    });
    await run('pen.close', { lotId, endedOn: today, exitKg: '360' });
    const [lot] = (await see()).penLots;
    expect(lot).toMatchObject({ status: 'closed', headDays: 25 * 20 + 25 * 16, fedKg: 1000 });
    const r = penResult(lot!, today);
    expect(r).toMatchObject({ days: 50, gain: 60, dailyGain: 1.2, dry: true, perHead: 0.8 });
    expect(r.conversion).toBeCloseTo(721 / 900 / 1.2, 2);
    expect(await undo('pen.open')).toBe('not_reversible');
    expect(await undo('pen.close')).toBe('ok');
    expect(await undo('pen.open')).toBe('ok');
    expect((await see()).penLots).toEqual([]);
  });
  it('respeta permisos, campo y organización', async () => {
    await pen();
    const reader = await w.join('readonly');
    const vet = await w.join('veterinarian');
    const rider = await w.join('rider', [w.farm2Id]);
    expect(await code('pen.open', open(), reader)).toBe('forbidden');
    expect(await code('pen.open', open(), vet)).toBe('forbidden');
    expect(await code('pen.open', open(), rider)).toBe('not_found');
    expect(await code('ration.create', ration(), await w.join('rider'))).toBe('forbidden');
    expect(await code('ration.create', ration(), vet)).toBe('ok');
    await run('pen.open', open());
    expect((await see(rider)).penLots).toEqual([]);
    const other = await world();
    const snapshot = (await other.boss.must('GET', `${other.base}/sync`)).snapshot;
    expect([snapshot.penLots, snapshot.rations, snapshot.feedings]).toEqual([[], [], []]);
    const r = await other.send(other.boss, { type: 'pen.open', payload: open() });
    expect(r.status).toBe(404);
  });
});

describe('pasto', () => {
  const measure = (extra: object = {}) => ({
    paddockId: bajo,
    measuredOn: ago(10),
    kgHa: '1800',
    keepKgHa: '800',
    intakeKg: '10',
    ...extra,
  });
  it('cuenta los días-animal desde la medición, también si se anula un traslado', async () => {
    await enter(bajo, 40, ago(30));
    await run('pasture.measure', measure());
    const eaten = async () => (await see()).pastures[0]!.headDays;
    expect(await eaten()).toBe(400);
    await move(bajo, corral, 40, ago(4));
    expect(await eaten()).toBe(240);
    expect(await undo('cattle.transfer')).toBe('ok');
    expect(await eaten()).toBe(400);
    // La medición nueva arranca de cero; anularla vuelve a la anterior.
    await run('pasture.measure', measure({ measuredOn: today, kgHa: '1500' }));
    expect(await eaten()).toBe(0);
    expect(await undo('pasture.measure')).toBe('ok');
    expect(await eaten()).toBe(400);
  });
  it('rechaza corrales, fechas futuras y dejar más de lo que hay', async () => {
    await run('paddock.configure', {
      paddockId: corral,
      use: 'pen',
      grazeDays: null,
      restDays: null,
    });
    expect(await code('pasture.measure', measure({ paddockId: corral }))).toBe('validation');
    expect(await code('pasture.measure', measure({ measuredOn: addDays(today, 1) }))).toBe(
      'validation',
    );
    expect(await code('pasture.measure', measure({ keepKgHa: '1800' }))).toBe('validation');
  });
  it('respeta permisos, campos y organizaciones', async () => {
    expect(await code('pasture.measure', measure(), await w.join('readonly'))).toBe('forbidden');
    const far = await w.join('rider', [w.farm2Id]);
    expect(await code('pasture.measure', measure(), far)).toBe('not_found');
    await run('pasture.measure', measure(), await w.join('rider', [w.farmId]));
    expect((await see(far)).pastures).toEqual([]);
    const other = await world();
    const r = await other.send(other.boss, { type: 'pasture.measure', payload: measure() });
    expect(r.status).toBe(404);
    expect((await other.boss.must('GET', `${other.base}/sync`)).snapshot.pastures).toEqual([]);
  });
});
