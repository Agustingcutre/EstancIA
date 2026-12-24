import { useRef, useState } from 'react';
import { Text, TextInput, View, type TextInputInstance } from 'react-native';
import {
  addDays,
  agenda,
  campaignAt,
  CHUTE_LABELS,
  chuteTotals,
  commandBodySchema,
  CROP_LABELS,
  cropStage,
  cropYield,
  findByCode,
  FINDING_LABELS,
  formatDate,
  formatHa,
  formatMeter,
  formatMm,
  formatQuantity,
  formatTons,
  times,
  grazingState,
  lastPasture,
  pastureText,
  isInfra,
  isOpen,
  MACHINE_LABELS,
  penResult,
  planRemaining,
  rainByDay,
  rainTotal,
  relativeDay,
  STAGE_LABELS,
  type Chute,
  type Finding,
  type Task,
} from '@estancia/domain';
import { decimal, pasturePreset, qualityLine, tripName } from '@estancia/forms';
import { ZodError } from 'zod';
import { useStart } from './add';
import { useSession } from './session';
import { LowStock, PendingCounts, TaskList, useFarm, type Act } from './screens';
import { Button, color, font, Heading, Notice, s, Tag, Title } from './ui';

const kg = (v: string | number) => `${Number(v).toLocaleString('es-AR')} kg`;
const Section = ({ children }: { children: React.ReactNode }) => (
  <View style={{ borderTopWidth: 2, borderColor: color.ink, paddingTop: 14, gap: 8 }}>
    {children}
  </View>
);

/** Manga: se usa parado, con una mano y muchas veces sin señal. */
export function ChuteScreen({ act }: { act: Act }) {
  const { data, farm, allowed } = useFarm();
  if (!allowed('cattle.read')) return <Notice>Tu rol no incluye la hacienda.</Notice>;
  const chutes = data.chutes.filter((c) => c.farmId === farm.id);
  const open = chutes.find((c) => c.status === 'open');
  return (
    <>
      <Title>Manga</Title>
      {open ? (
        <Working key={open.id} chute={open} act={act} />
      ) : (
        <>
          <Text style={s.body}>
            Los animales pasan de a uno y cada pasada queda guardada en el teléfono, aun sin señal.
          </Text>
          {allowed('weight.write') && (
            <Button primary title="Abrir manga" onPress={() => act('chute')} />
          )}
        </>
      )}
      {chutes.some((c) => c.status === 'closed') && (
        <View>
          <Heading>Anteriores</Heading>
          {chutes
            .filter((c) => c.status === 'closed')
            .map((c) => {
              const t = chuteTotals(c.entries);
              return (
                <View key={c.id} style={s.line}>
                  <Text style={s.label}>
                    {`${CHUTE_LABELS[c.purpose]}, ${formatDate(c.occurredOn)}`}
                  </Text>
                  <Text style={s.soft}>
                    {`${t.passed} ${t.passed === 1 ? 'animal' : 'animales'}${t.average === null ? '' : `, promedio ${kg(t.average)}`}${t.unknown > 0 ? `, ${t.unknown} sin identificar` : ''}`}
                  </Text>
                </View>
              );
            })}
        </View>
      )}
    </>
  );
}

const big = [
  s.input,
  { minHeight: 76, fontSize: 32, fontFamily: font.bold, fontVariant: ['tabular-nums' as const] },
];
function Working({ chute, act }: { chute: Chute; act: Act }) {
  const { data, farm, allowed } = useFarm();
  const { enqueue, view } = useSession();
  const [code, setCode] = useState('');
  const [kilos, setKilos] = useState('');
  const [finding, setFinding] = useState<Finding | ''>('');
  const [to, setTo] = useState('');
  const [sorting, setSorting] = useState(chute.purpose === 'sorting');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const codeInput = useRef<TextInputInstance>(null);
  const kilosInput = useRef<TextInputInstance>(null);
  const herds = data.herds.filter((h) => h.farmId === farm.id);
  const t = chuteTotals(chute.entries);
  const animal = code.trim() ? findByCode(data.animals, farm.id, code) : undefined;
  const last = animal && data.weights.find((w) => w.animalId === animal.id);
  const change = last && kilos ? Number(decimal(kilos)) / Number(last.kilos) - 1 : 0;
  const can = allowed('weight.write');

  const pass = async () => {
    setError(null);
    const c = code.trim().toUpperCase();
    if (!c) return codeInput.current?.focus();
    if (chute.purpose === 'weighing' && !kilos) return kilosInput.current?.focus();
    if (chute.entries.some((e) => (animal ? e.animalId === animal.id : e.code === c)))
      return setError(`La ${c} ya pasó por esta manga.`);
    if (to && !animal)
      return setError(`La ${c} no está registrada: para apartarla primero hay que identificarla.`);
    setBusy(true);
    try {
      const command = commandBodySchema.parse({
        type: 'chute.record',
        payload: {
          sessionId: chute.id,
          code: c,
          ...(kilos ? { kilos: decimal(kilos) } : {}),
          ...(finding ? { finding } : {}),
          ...(to && to !== animal?.herdId ? { toHerdId: to } : {}),
        },
      });
      await enqueue(command, `Manga: caravana ${c}${kilos ? `, ${kg(decimal(kilos))}` : ''}`);
      setCode('');
      setKilos('');
      setFinding('');
      codeInput.current?.focus();
    } catch (e) {
      setError(
        e instanceof ZodError ? (e.issues[0]?.message ?? 'Revisá los datos') : (e as Error).message,
      );
    } finally {
      setBusy(false);
    }
  };
  const close = () =>
    void enqueue(
      { type: 'chute.close', payload: { sessionId: chute.id } },
      `Cerrar la manga del ${formatDate(chute.occurredOn)}`,
    ).catch((e: Error) => setError(e.message));
  const pending = new Set(view.queue.map((q) => q.commandId));
  return (
    <>
      <View style={s.between}>
        <View>
          <Text style={s.soft}>
            {`${CHUTE_LABELS[chute.purpose]}, ${formatDate(chute.occurredOn)}`}
          </Text>
          <Text style={s.body}>
            <Text style={s.figure}>{t.passed.toLocaleString('es-AR')}</Text>
            {t.passed === 1 ? ' animal' : ' animales'}
          </Text>
        </View>
        {t.average !== null && (
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={s.soft}>Promedio</Text>
            <Text style={[s.figure, { fontSize: 34, lineHeight: 44 }]}>{kg(t.average)}</Text>
          </View>
        )}
      </View>
      {can && (
        <View style={{ gap: 14 }}>
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <View style={{ flex: 1, gap: 6 }}>
              <Text style={s.label}>Caravana</Text>
              <TextInput
                ref={codeInput}
                accessibilityLabel="Caravana"
                autoFocus
                autoCapitalize="characters"
                autoCorrect={false}
                value={code}
                onChangeText={setCode}
                returnKeyType="next"
                submitBehavior="submit"
                onSubmitEditing={() => kilosInput.current?.focus()}
                style={big}
              />
            </View>
            <View style={{ flex: 1, gap: 6 }}>
              <Text style={s.label}>Peso en kg</Text>
              <TextInput
                ref={kilosInput}
                accessibilityLabel="Peso en kg"
                inputMode="decimal"
                value={kilos}
                onChangeText={setKilos}
                returnKeyType="done"
                submitBehavior="submit"
                onSubmitEditing={() => void pass()}
                style={big}
              />
            </View>
          </View>
          {code.trim() !== '' && (
            <Text style={s.soft}>
              {animal
                ? last
                  ? `Pesada anterior: ${kg(last.kilos)}, el ${formatDate(last.occurredOn)}.`
                  : 'Sin pesadas anteriores.'
                : 'No está registrada: queda guardada para identificarla después.'}
              {Math.abs(change) > 0.3 && Number(decimal(kilos)) > 30
                ? ' Es mucha diferencia: revisá el número.'
                : ''}
            </Text>
          )}
          <View style={s.row}>
            {(['pregnant', 'empty'] as const).map((f) => (
              <Button
                key={f}
                title={FINDING_LABELS[f]}
                selected={finding === f}
                onPress={() => setFinding(finding === f ? '' : f)}
              />
            ))}
            {allowed('cattle.move') && (
              <Button
                title="Apartar"
                selected={sorting}
                onPress={() => {
                  setSorting(!sorting);
                  setTo('');
                }}
              />
            )}
          </View>
          {sorting && (
            <View style={s.row}>
              {herds.map((h) => (
                <Button
                  key={h.id}
                  title={`A ${h.name}`}
                  selected={to === h.id}
                  onPress={() => setTo(to === h.id ? '' : h.id)}
                />
              ))}
            </View>
          )}
          {error && <Notice tone="error">{error}</Notice>}
          <Button primary disabled={busy} title="Registrar" onPress={() => void pass()} />
        </View>
      )}
      {chute.entries.length > 0 && (
        <View>
          <Heading>Pasadas</Heading>
          {chute.entries.slice(0, 60).map((e) => (
            <View key={e.id} style={[s.line, s.between, { paddingVertical: 10 }]}>
              <View style={{ flex: 1, gap: 3, alignItems: 'flex-start' }}>
                <Text style={s.label}>{e.code}</Text>
                {(e.finding || e.toHerdId) && (
                  <Text style={s.soft}>
                    {[
                      e.finding && FINDING_LABELS[e.finding],
                      e.toHerdId && `Pasó a ${herds.find((h) => h.id === e.toHerdId)?.name ?? ''}`,
                    ]
                      .filter(Boolean)
                      .join('. ')}
                  </Text>
                )}
                {!e.animalId && <Tag tone="warn">Sin identificar</Tag>}
              </View>
              <Text style={s.heading}>{e.kilos ? kg(e.kilos) : ''}</Text>
              {/* Lo que no llegó al servidor se corrige desde Pendientes. */}
              {!pending.has(e.id) && !e.animalId && can && (
                <Button
                  plain
                  title="Identificar"
                  onPress={() => act('chuteIdentify', { entry: e.id })}
                />
              )}
              {!pending.has(e.id) && allowed('record.correct') && (
                <Button plain title="Anular" onPress={() => act('reverse', { event: e.eventId })} />
              )}
            </View>
          ))}
        </View>
      )}
      {can && <Button title="Cerrar manga" onPress={close} />}
    </>
  );
}

export function RainScreen({ act }: { act: Act }) {
  const { data, farm, today, allowed } = useFarm();
  const days = rainByDay(data.rain.filter((r) => r.farmId === farm.id));
  const season = campaignAt(today);
  const totals = [
    ['7 días', addDays(today, -6)],
    ['30 días', addDays(today, -29)],
    [`Campaña ${season.name}`, season.startsOn],
  ] as const;
  return (
    <>
      <Title>Lluvias</Title>
      {allowed('rain.write') && (
        <Button primary title="Registrar lluvia" onPress={() => act('rain')} />
      )}
      {days.size === 0 ? (
        <Text style={s.body}>
          Todavía no hay lluvias cargadas. También podés decirle al asistente “llovieron 25
          milímetros”.
        </Text>
      ) : (
        <>
          <View>
            {totals.map(([label, from]) => (
              <View key={label} style={[s.line, s.between]}>
                <Text style={s.body}>{label}</Text>
                <Text style={s.heading}>{formatMm(rainTotal(days, from, today).mm)}</Text>
              </View>
            ))}
          </View>
          <View>
            <Heading>Día por día</Heading>
            {[...days]
              .reverse()
              .slice(0, 30)
              .map(([date, mm]) => (
                <View key={date} style={[s.line, s.between, { paddingVertical: 10 }]}>
                  <Text style={s.body}>{formatDate(date)}</Text>
                  <Text style={s.label}>{formatMm(mm)}</Text>
                </View>
              ))}
          </View>
        </>
      )}
    </>
  );
}

export function MachineryScreen({ act, onOpen }: { act: Act; onOpen: (t: Task) => void }) {
  const { data, farm, today, allowed } = useFarm();
  if (!allowed('machine.read')) return <Notice>Tu rol no incluye la maquinaria.</Notice>;
  const machines = data.machines.filter((m) => m.farmId === farm.id && m.status !== 'retired');
  const tasks = agenda(data, farm.id).filter((t) => isOpen(t) && t.kind === 'machinery');
  const log = allowed('machine.log');
  return (
    <>
      <Title>Maquinaria</Title>
      <View style={s.row}>
        {allowed('stock.consume') && data.items.some((i) => i.kind === 'fuel') && (
          <Button primary title="Cargar combustible" onPress={() => act('supplyOut')} />
        )}
        {allowed('machine.write') && (
          <>
            <Button title="Agregar máquina" onPress={() => act('machine')} />
            <Button title="Agregar instalación" onPress={() => act('machine', { infra: '1' })} />
          </>
        )}
      </View>
      {machines.length === 0 && (
        <Text style={s.body}>
          Agregá tractores, camionetas, aguadas o alambrados y programá cada cuánto se mantienen.
        </Text>
      )}
      {tasks.length > 0 && (
        <View>
          <Heading>Lo que viene</Heading>
          <TaskList tasks={tasks} onOpen={onOpen} />
        </View>
      )}
      {[...machines]
        .sort(
          (a, b) =>
            Number(b.status === 'broken') - Number(a.status === 'broken') ||
            Number(isInfra(a)) - Number(isInfra(b)),
        )
        .map((m) => (
          <Section key={m.id}>
            <View style={s.between}>
              <View style={{ flex: 1 }}>
                <Heading>{m.name}</Heading>
                <Text style={s.soft}>
                  {[MACHINE_LABELS[m.kind], data.paddocks.find((p) => p.id === m.paddockId)?.name]
                    .filter(Boolean)
                    .join(', ')}
                </Text>
              </View>
              {m.meter !== 'none' && (
                <Text style={s.heading}>
                  {m.reading ? formatMeter(m.reading.value, m.meter) : 'Sin lecturas'}
                </Text>
              )}
            </View>
            {m.status === 'broken' && (
              <Notice tone="error">{`Fuera de servicio. ${m.statusReason ?? ''}`}</Notice>
            )}
            {m.plans.map((p) => {
              const left = planRemaining(m, p);
              return (
                <View key={p.id} style={[s.line, { paddingVertical: 10, gap: 2 }]}>
                  <Text style={s.label}>{p.name}</Text>
                  <Text style={s.soft}>
                    {[
                      p.dueOn
                        ? `Toca ${relativeDay(p.dueOn, today)}${p.estimated ? ', estimado' : ''}`
                        : 'Faltan lecturas para estimar la fecha',
                      left?.text,
                    ]
                      .filter(Boolean)
                      .join('; ')}
                  </Text>
                </View>
              );
            })}
            <View style={[s.row, { gap: 4, marginLeft: -8 }]}>
              {log && m.meter !== 'none' && (
                <Button
                  plain
                  title="Cargar lectura"
                  onPress={() => act('machineMeter', { machine: m.id })}
                />
              )}
              {log && m.meter !== 'none' && m.reading && (
                <Button
                  plain
                  title="Se cambió el medidor"
                  onPress={() => act('machineSwap', { machine: m.id })}
                />
              )}
              {log && (
                <>
                  <Button
                    plain
                    title="Mantenimiento"
                    onPress={() => act('machineService', { machine: m.id })}
                  />
                  <Button
                    plain
                    title="Cambiar estado"
                    onPress={() => act('machineStatus', { machine: m.id })}
                  />
                </>
              )}
              {isInfra(m) && allowed('machine.write') && (
                <Button
                  plain
                  title="Cambiar de lugar"
                  onPress={() => act('machinePlace', { machine: m.id })}
                />
              )}
              {allowed('machine.write') && (
                <Button
                  plain
                  title="Programar"
                  onPress={() => act('machinePlan', { machine: m.id })}
                />
              )}
            </View>
          </Section>
        ))}
    </>
  );
}

export function FarmingScreen({ act, onOpen }: { act: Act; onOpen: (t: Task) => void }) {
  const { data, farm, today, allowed } = useFarm();
  if (!allowed('crop.read')) return <Notice>Tu rol no incluye la agricultura.</Notice>;
  const campaign = data.campaigns[0];
  const crops = data.crops.filter((c) => c.farmId === farm.id && c.campaignId === campaign?.id);
  const tasks = agenda(data, farm.id).filter((t) => isOpen(t) && t.kind === 'farm_work');
  const write = allowed('crop.write');
  const silos = data.stock.flatMap((x) => {
    const item = data.items.find((i) => i.id === x.itemId);
    const place = data.warehouses.find((w) => w.id === x.warehouseId);
    return item?.kind === 'grain' && place?.farmId === farm.id && Number(x.quantity) > 0
      ? [{ ...x, item, place }]
      : [];
  });
  const trips = data.grainTrips.filter((x) => x.farmId === farm.id).slice(0, 4);
  const orders = tasks.flatMap((t) => {
    const plan = data.workPlans.find((p) => p.taskId === t.id);
    return plan ? [{ plan, t }] : [];
  });
  return (
    <>
      <Title>Agricultura</Title>
      <View style={s.row}>
        {crops.length > 0 && allowed('work.write') && (
          <Button
            primary
            title="Registrar labor"
            onPress={() => act('work', { crop: crops[0]!.id })}
          />
        )}
        {crops.length > 0 && write && (
          <Button title="Hacer una orden" onPress={() => act('planWork', { crop: crops[0]!.id })} />
        )}
        {campaign && write && (
          <Button title="Agregar cultivo" onPress={() => act('crop', { campaign: campaign.id })} />
        )}
        {!campaign && write && (
          <Button primary title="Crear campaña" onPress={() => act('campaign')} />
        )}
      </View>
      {tasks.length > 0 && (
        <View>
          <Heading>Lo que viene</Heading>
          <TaskList tasks={tasks} onOpen={onOpen} />
        </View>
      )}
      {orders.length > 0 && (
        <View style={{ gap: 12 }}>
          <Heading>Órdenes de labor</Heading>
          {orders.map(({ plan, t }) => (
            <Section key={plan.id}>
              <Text style={s.label}>{`Orden ${plan.number}. ${t.title}`}</Text>
              <Text style={s.soft}>
                {`${formatHa(plan.areaHa)}, ${relativeDay(t.dueOn, today)}${plan.contractor ? `, ${plan.contractor}` : ''}`}
              </Text>
              {plan.inputs.map((x) => {
                const item = data.items.find((i) => i.id === x.itemId);
                return (
                  item && (
                    <Text key={x.itemId} style={s.body}>
                      {`${item.name}: ${formatQuantity(x.perHa, item.unit)} por hectárea, ${formatQuantity(times(x.perHa, plan.areaHa), item.unit)} en total`}
                    </Text>
                  )
                );
              })}
              {plan.note && <Text style={s.soft}>{plan.note}</Text>}
            </Section>
          ))}
        </View>
      )}
      {silos.length > 0 && allowed('stock.read') && (
        <View style={{ gap: 12 }}>
          <Heading>Granos guardados</Heading>
          {silos.map((x) => (
            <View key={x.warehouseId + x.itemId} style={s.between}>
              <View style={{ flex: 1 }}>
                <Text style={s.label}>{x.item.name}</Text>
                <Text style={s.soft}>{x.place.name}</Text>
                {qualityLine(data, x) && <Text style={s.soft}>{qualityLine(data, x)}</Text>}
              </View>
              <Text style={s.label}>{formatTons(x.quantity)}</Text>
            </View>
          ))}
          {allowed('stock.consume') && (
            <View style={s.row}>
              <Button title="Entregar grano" onPress={() => act('grainDeliver')} />
              <Button title="Pasar a alimento" onPress={() => act('grainFeed')} />
              <Button title="Cargar un análisis" onPress={() => act('grainTest')} />
            </View>
          )}
        </View>
      )}
      {trips.length > 0 && allowed('stock.read') && (
        <View style={{ gap: 12 }}>
          <Heading>Últimas entregas de grano</Heading>
          {trips.map((x) => {
            const quality = qualityLine(data, { deliveryId: x.eventId });
            return (
              <View key={x.eventId} style={[s.line, { gap: 6 }]}>
                <Text style={s.label}>{tripName(x, data)}</Text>
                <Text style={s.soft}>{quality ?? 'Sin análisis cargado'}</Text>
                {!quality && allowed('stock.consume') && (
                  <View style={[s.row, { marginLeft: -8 }]}>
                    <Button
                      plain
                      title="Cargar análisis"
                      onPress={() => act('grainTest', { sample: x.eventId })}
                    />
                  </View>
                )}
              </View>
            );
          })}
        </View>
      )}
      {campaign && <Heading>{`Campaña ${campaign.name}`}</Heading>}
      {crops.length === 0 && <Text style={s.body}>Todavía no hay cultivos cargados.</Text>}
      {crops.map((c) => {
        const yieldKg = cropYield(c);
        return (
          <Section key={c.id}>
            <View style={s.between}>
              <Text style={[s.label, { flex: 1 }]}>
                {`${CROP_LABELS[c.crop]}, ${data.paddocks.find((p) => p.id === c.paddockId)?.name ?? ''}`}
              </Text>
              <Tag>{STAGE_LABELS[cropStage(c)]}</Tag>
            </View>
            <Text style={s.soft}>
              {`${formatHa(c.areaHa)}${c.sownOn ? `, sembrado desde el ${formatDate(c.sownOn)}` : ''}`}
            </Text>
            {yieldKg !== null && (
              <Text style={s.body}>{`${formatQuantity(yieldKg, 'kg')} por hectárea`}</Text>
            )}
          </Section>
        );
      })}
    </>
  );
}

/** Todo lo guardado, por depósito. */
export function StorageScreen({ act }: { act: Act }) {
  const start = useStart();
  const { data, farm, today, allowed } = useFarm();
  if (!allowed('stock.read')) return <Notice>Tu rol no incluye el inventario.</Notice>;
  const places = data.warehouses.filter((w) => w.farmId === farm.id);
  const held = data.stock.filter((x) => places.some((p) => p.id === x.warehouseId));
  const full = held.some((x) => Number(x.quantity) > 0);
  return (
    <>
      <Title>Depósitos</Title>
      <LowStock />
      <PendingCounts act={act} />
      <View style={s.row}>
        {full && allowed('stock.consume') && data.warehouses.length > 1 && (
          <Button title="Pasar a otro depósito" onPress={() => act('stockTransfer')} />
        )}
        {held.length > 0 && allowed('stock.consume') && (
          <Button title="Contar" onPress={() => act('stockCount')} />
        )}
        {full && allowed('stock.correct') && data.partners.length > 0 && (
          <Button title="Devolver a un proveedor" onPress={() => act('stockReturn')} />
        )}
        {allowed('stock.receive') && (
          <Button title="Entrada de alimento" onPress={() => start('receive')} />
        )}
        {allowed('stock.receive') && (
          <Button title="Entrada de insumos" onPress={() => start('supplyIn')} />
        )}
        {allowed('stock.consume') && (
          <Button title="Salida de insumos" onPress={() => start('supplyOut')} />
        )}
        {allowed('item.write') && (
          <Button title="Agregar artículos" onPress={() => start('items')} />
        )}
        {allowed('warehouse.write') && (
          <Button title="Agregar depósito" onPress={() => start('warehouse')} />
        )}
      </View>
      {places.map((place) => {
        const own = held.filter((x) => x.warehouseId === place.id && Number(x.quantity) > 0);
        return (
          <View key={place.id}>
            <Heading>{place.name}</Heading>
            {own.length === 0 && <Text style={s.soft}>No tiene nada guardado.</Text>}
            {own.map((x) => {
              const item = data.items.find((i) => i.id === x.itemId);
              const batch = data.batches.find((b) => b.id === x.batchId);
              return (
                item && (
                  <View key={item.id + (x.batchId ?? '')} style={[s.line, s.between]}>
                    <View style={{ flex: 1 }}>
                      <Text style={s.label}>{item.name}</Text>
                      {batch && (
                        <Text style={[s.soft, batch.expiresOn < today && { color: color.danger }]}>
                          Lote {batch.code}, vence {relativeDay(batch.expiresOn, today)}
                        </Text>
                      )}
                    </View>
                    <Text style={s.heading}>{formatQuantity(x.quantity, item.unit)}</Text>
                  </View>
                )
              );
            })}
          </View>
        );
      })}
    </>
  );
}

/** Pastoreo, corrales y alimento. */
export function GrazingScreen({ act }: { act: Act }) {
  const { data, farm, allowed, today } = useFarm();
  if (!allowed('cattle.read')) return <Notice>Tu rol no incluye la hacienda.</Notice>;
  const paddocks = data.paddocks.filter((p) => p.farmId === farm.id);
  const heads = (id: string) =>
    data.cattle.filter((c) => c.paddockId === id).reduce((n, c) => n + c.heads, 0);
  const canFeed =
    allowed('feed.write') &&
    paddocks.some((p) => heads(p.id) > 0) &&
    data.items.some((i) => i.kind === 'forage') &&
    data.warehouses.some((w) => w.farmId === farm.id);
  const days = (n: number) => `${n} ${n === 1 ? 'día' : 'días'}`;
  return (
    <>
      <Title>Pastoreo y corrales</Title>
      {canFeed && <Button primary title="Registrar alimento" onPress={() => act('feed')} />}
      {paddocks.length === 0 && (
        <Text style={s.body}>Todavía no hay potreros. Se agregan desde la web, en Mapa.</Text>
      )}
      {[...paddocks]
        .sort((a, b) => Number(b.use === 'pen') - Number(a.use === 'pen'))
        .map((p) => {
          const lot = data.penLots.find((l) => l.paddockId === p.id && l.status === 'open');
          const r = lot && penResult(lot, today);
          const g = grazingState(p, today);
          const m = lastPasture(data.pastures, p.id);
          return (
            <Section key={p.id}>
              <View style={s.between}>
                <View style={{ flex: 1 }}>
                  <Text style={s.label}>{p.name}</Text>
                  <Text style={s.soft}>
                    {g.status === 'unknown'
                      ? 'Sin movimientos de hacienda'
                      : g.status === 'occupied'
                        ? `Con hacienda hace ${days(g.days)}`
                        : p.use === 'pen'
                          ? 'Sin hacienda'
                          : `Descansa hace ${days(g.days)}`}
                  </Text>
                </View>
                {heads(p.id) > 0 && <Text style={s.heading}>{`${heads(p.id)}`}</Text>}
              </View>
              {g.status === 'occupied' && g.leaveOn && (
                <View style={s.row}>
                  <Tag tone={g.overdue ? 'error' : 'plain'}>
                    {g.overdue ? 'Rotación atrasada' : `Rotar el ${formatDate(g.leaveOn)}`}
                  </Tag>
                </View>
              )}
              {g.status === 'resting' && g.readyOn && (
                <View style={s.row}>
                  <Tag>{g.ready ? 'Descanso cumplido' : `Listo el ${formatDate(g.readyOn)}`}</Tag>
                </View>
              )}
              {p.use === 'pasture' && m && (
                <Text style={s.body}>
                  {`${pastureText(m, p.areaHa, heads(p.id))}. Medido el ${formatDate(m.measuredOn)}, sin contar lo que creció.`}
                </Text>
              )}
              {lot && r && (
                <Text style={s.body}>
                  {`Encierre de ${days(r.days)}, entraron con ${kg(lot.entryKg)}${r.perHead === null ? '' : `. Comen ${kg(r.perHead)} por cabeza y día${r.dry ? ' de materia seca' : ''}`}`}
                </Text>
              )}
              <View style={[s.row, { gap: 4, marginLeft: -8 }]}>
                {heads(p.id) > 0 && p.use === 'pasture' && allowed('cattle.move') && (
                  <Button
                    plain
                    title="Trasladar"
                    onPress={() => {
                      const line = data.cattle.find((c) => c.paddockId === p.id && c.heads > 0)!;
                      act('transfer', {
                        from: p.id,
                        herd: line.herdId,
                        category: line.category,
                      });
                    }}
                  />
                )}
                {p.use === 'pasture' && allowed('work.write') && (
                  <Button
                    plain
                    title="Medir pasto"
                    onPress={() => act('pasture', pasturePreset(data, p.id))}
                  />
                )}
                {p.use === 'pen' && !lot && heads(p.id) > 0 && allowed('cattle.write') && (
                  <Button
                    plain
                    title="Abrir encierre"
                    onPress={() => act('penOpen', { paddock: p.id })}
                  />
                )}
                {lot && allowed('cattle.write') && (
                  <Button
                    plain
                    title="Cerrar encierre"
                    onPress={() => act('penClose', { lot: lot.id })}
                  />
                )}
                {allowed('paddock.write') && (
                  <Button
                    plain
                    title="Configurar"
                    onPress={() =>
                      act('paddockUse', {
                        paddock: p.id,
                        use: p.use,
                        graze: p.grazeDays ? String(p.grazeDays) : '',
                        rest: p.restDays ? String(p.restDays) : '',
                      })
                    }
                  />
                )}
              </View>
            </Section>
          );
        })}
    </>
  );
}
