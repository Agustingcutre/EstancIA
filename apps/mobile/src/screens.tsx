import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import {
  addDays,
  agenda,
  AREA_LABELS,
  can,
  CATEGORIES,
  dryPaddocks,
  CATEGORY_LABELS,
  needsRecord,
  formatDate,
  formatHeads,
  formatQuantity,
  HEALTH_LABELS,
  isOpen,
  isOverdue,
  relativeDay,
  shortages,
  countGap,
  TASK_AREA,
  TASK_LABELS,
  taskSupply,
  todayIn,
  type Permission,
  type Task,
} from '@estancia/domain';
import {
  recordFor,
  taskFacts,
  taskGroups,
  taskValues,
  type ActionName,
  type Values,
} from '@estancia/forms';
import { Horizon } from './brand';
import * as reminders from './reminders';
import { useStart } from './add';
import { useSession } from './session';
import { area, Button, color, font, Heading, Notice, s, Tag, Title } from './ui';

export type Act = (name: ActionName, preset?: Values) => void;

/** Datos del campo elegido y permisos de quien usa el teléfono. */
export function useFarm() {
  const { view, farm } = useSession();
  const data = view.snapshot!;
  const allowed = (p: Permission) => can(data.role, p);
  const today = todayIn(farm!.timezone);
  return { data, farm: farm!, today, allowed, stock: view.stock };
}

export function TaskList({ tasks, onOpen }: { tasks: Task[]; onOpen: (t: Task) => void }) {
  const { data, today } = useFarm();
  return (
    <View>
      {tasks.map((t) => {
        const late = isOverdue(t, today);
        const supply = taskSupply(t, data, today);
        const month = new Intl.DateTimeFormat('es-AR', { month: 'short', timeZone: 'UTC' })
          .format(new Date(`${t.dueOn}T12:00:00Z`))
          .replace('.', '');
        return (
          <Pressable
            key={t.id}
            role="button"
            onPress={() => onOpen(t)}
            style={({ pressed }) => [
              s.line,
              { flexDirection: 'row', gap: 14 },
              pressed && { opacity: 0.55 },
            ]}
          >
            <View
              style={{
                width: 56,
                alignSelf: 'flex-start',
                alignItems: 'center',
                paddingVertical: 6,
                borderRadius: 8,
                backgroundColor: late ? color.dangerTint : color.sunken,
              }}
            >
              <Text
                style={{
                  fontFamily: font.bold,
                  fontSize: 21,
                  lineHeight: 24,
                  color: late ? color.danger : color.ink,
                }}
              >
                {Number(t.dueOn.slice(8))}
              </Text>
              <Text
                style={[s.soft, { fontSize: 13, lineHeight: 16 }, late && { color: color.danger }]}
              >
                {month}
              </Text>
            </View>
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={s.label}>{t.title}</Text>
              <Text style={s.soft}>
                <Text style={{ fontFamily: font.semi, color: area[TASK_AREA[t.kind]] }}>
                  {TASK_LABELS[t.kind]}
                </Text>
                {` ${
                  t.dueEndOn && t.dueEndOn !== t.dueOn
                    ? `hasta el ${formatDate(t.dueEndOn)}`
                    : relativeDay(t.dueOn, today)
                }`}
              </Text>
              {(late || t.estimated || (supply && !supply.enough)) && (
                <View style={[s.row, { gap: 6, marginTop: 3 }]}>
                  {late && <Tag tone="error">Atrasada</Tag>}
                  {supply && !supply.enough && <Tag tone="warn">Falta insumo</Tag>}
                  {t.estimated && <Tag>Estimada</Tag>}
                </View>
              )}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

export function TaskDetail({
  task: t,
  act,
  onClose,
}: {
  task: Task;
  act: Act;
  onClose: () => void;
}) {
  const { data, today, allowed } = useFarm();
  const supply = taskSupply(t, data, today);
  const record = recordFor(t, data);
  const open = isOpen(t) && t.source !== 'stock';
  return (
    <>
      <View style={{ gap: 4 }}>
        <Text style={{ fontFamily: font.semi, fontSize: 15, color: area[TASK_AREA[t.kind]] }}>
          {AREA_LABELS[TASK_AREA[t.kind]]}
        </Text>
        <Title>{t.title}</Title>
      </View>
      <View style={{ gap: 12 }}>
        {taskFacts(t, data, today).map(([k, v]) => (
          <View key={k}>
            <Text style={s.soft}>{k}</Text>
            <Text style={s.body}>{v}</Text>
          </View>
        ))}
      </View>
      {supply && <Notice tone={supply.enough ? 'good' : 'warn'}>{supply.text}</Notice>}
      <View style={{ gap: 10 }}>
        {open && record && allowed(record.needs) && (
          <Button primary title={record.label} onPress={() => act(record.action, record.preset)} />
        )}
        {open && allowed('task.complete') && !needsRecord(t) && (
          <Button
            primary={!record}
            title="Marcar como hecha"
            onPress={() => act('completeTask', { task: t.id })}
          />
        )}
        {open && allowed('task.write') && (
          <>
            <Button title="Cambiar" onPress={() => act('editTask', taskValues(t))} />
            <Button
              plain
              title="Cancelar tarea"
              onPress={() => act('cancelTask', { task: t.id })}
            />
          </>
        )}
        <Button plain title="Volver" onPress={onClose} />
      </View>
    </>
  );
}

const Empty = ({ children }: { children: string }) => (
  <View style={{ backgroundColor: color.sunken, borderRadius: 14, padding: 18 }}>
    <Text style={s.body}>{children}</Text>
  </View>
);

export function Today({
  act,
  onOpen,
  onTalk,
}: {
  act: Act;
  onOpen: (t: Task) => void;
  onTalk: () => void;
}) {
  const { data, farm, today, allowed } = useFarm();
  const tasks = agenda(data, farm.id).filter((t) => isOpen(t) && t.dueOn <= addDays(today, 14));
  const late = tasks.filter((t) => isOverdue(t, today)).length;
  const cattle = data.cattle.filter((c) => c.farmId === farm.id && c.heads > 0);
  const total = cattle.reduce((n, c) => n + c.heads, 0);
  const day = new Intl.DateTimeFormat('es-AR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: farm.timezone,
  }).format(new Date());
  return (
    <>
      <View style={{ marginHorizontal: -20, marginTop: -20, height: 270, overflow: 'hidden' }}>
        <Horizon />
        <View style={{ padding: 20, gap: 2 }}>
          <Text style={[s.body, { color: '#fff' }]}>{day[0]!.toUpperCase() + day.slice(1)}</Text>
          <Text
            role="heading"
            aria-level={1}
            style={[s.title, { color: '#fff', fontSize: 34, lineHeight: 40 }]}
          >
            {farm.name}
          </Text>
          <Pressable
            role="button"
            onPress={onTalk}
            style={({ pressed }) => ({
              marginTop: 14,
              backgroundColor: color.surface,
              borderRadius: 14,
              padding: 18,
              opacity: pressed ? 0.8 : 1,
            })}
          >
            <Text style={[s.body, { color: color.inkSoft }]}>
              Contame qué pasó o preguntame algo
            </Text>
          </Pressable>
        </View>
      </View>
      {allowed('machine.read') &&
        dryPaddocks(
          data.machines.filter((m) => m.farmId === farm.id),
          cattle,
        ).map((d) => (
          <Notice key={d.paddockId} tone="error">
            {`${d.heads} cabezas sin aguada en ${data.paddocks.find((p) => p.id === d.paddockId)?.name ?? ''}: no anda ${d.names.join(' ni ')}.`}
          </Notice>
        ))}
      {allowed('task.read') && (
        <View style={{ gap: 4 }}>
          <View style={[s.row, { alignItems: 'center' }]}>
            <Heading>Lo que viene</Heading>
            {late > 0 && (
              <Tag tone="error">{`${late} ${late === 1 ? 'atrasada' : 'atrasadas'}`}</Tag>
            )}
          </View>
          {tasks.length === 0 ? (
            <Text style={[s.body, { paddingVertical: 10 }]}>
              No hay nada agendado para los próximos 14 días.
            </Text>
          ) : (
            <TaskList tasks={tasks.slice(0, 5)} onOpen={onOpen} />
          )}
        </View>
      )}
      {allowed('cattle.read') && total > 0 && (
        <View style={{ gap: 6 }}>
          <Heading>Hacienda</Heading>
          <Text style={s.body}>
            <Text style={s.figure}>{total.toLocaleString('es-AR')}</Text> cabezas
          </Text>
          <Text style={s.soft}>
            {CATEGORIES.map((c) => ({
              c,
              n: cattle.filter((x) => x.category === c).reduce((n, x) => n + x.heads, 0),
            }))
              .filter((x) => x.n > 0)
              .map((x) => formatHeads(x.n, x.c))
              .join(', ')}
          </Text>
        </View>
      )}
      <LowStock />
      <PendingCounts act={act} />
      <Stock act={act} />
    </>
  );
}

/** Lo que hay que reponer. No muestra nada si no falta nada. */
export function LowStock() {
  const { data, farm, today, allowed } = useFarm();
  const low = allowed('stock.read') ? shortages(data, farm.id, today) : [];
  if (low.length === 0) return null;
  return (
    <Notice tone="warn">
      {`Por debajo del mínimo: ${low
        .map(
          (x) =>
            `${x.item.name}, quedan ${formatQuantity(x.available, x.item.unit)} de ${formatQuantity(x.minimum, x.item.unit)}`,
        )
        .join('; ')}.`}
    </Notice>
  );
}

/** Recuentos con diferencia que esperan a otra persona. */
export function PendingCounts({ act }: { act: Act }) {
  const { data, farm, allowed } = useFarm();
  return data.adjustments
    .filter((a) => a.farmId === farm.id)
    .map((a) => {
      const item = data.items.find((i) => i.id === a.itemId);
      if (!item) return null;
      const gap = countGap(a.counted, a.expected);
      const place = data.warehouses.find((w) => w.id === a.warehouseId)?.name;
      return (
        <View key={a.id} style={{ gap: 6 }}>
          <Notice tone="warn">
            {`Recuento por aprobar: ${gap > 0 ? 'sobran' : 'faltan'} ${formatQuantity(Math.abs(gap), item.unit)} de ${item.name} en ${place}. Contó ${a.authorName}. ${a.reason}`}
          </Notice>
          {allowed('stock.correct') && !a.mine && (
            <View style={s.row}>
              <Button
                title="Aprobar"
                onPress={() => act('stockApprove', { adjustment: a.id, approve: '1' })}
              />
              <Button
                plain
                title="Rechazar"
                onPress={() => act('stockApprove', { adjustment: a.id, approve: '0' })}
              />
            </View>
          )}
        </View>
      );
    });
}

function Stock({ act }: { act: Act }) {
  const { data, farm, stock, allowed } = useFarm();
  if (!allowed('stock.read')) return null;
  const warehouses = data.warehouses.filter((w) => w.farmId === farm.id);
  const ready = warehouses.length > 0 && data.items.some((i) => i.kind === 'forage');
  const lines = stock.flatMap((l) => {
    const item = data.items.find((i) => i.id === l.itemId && i.kind === 'forage');
    const place = warehouses.find((w) => w.id === l.warehouseId);
    return item && place ? [{ ...l, item, place }] : [];
  });
  return (
    <View style={{ gap: 8 }}>
      <Heading>Forraje disponible</Heading>
      {!ready && (
        <Notice>
          Falta un depósito o un forraje en el catálogo. Se agregan desde la web, en Inventario.
        </Notice>
      )}
      {ready && lines.length === 0 && <Text style={s.body}>Todavía no hay movimientos.</Text>}
      {lines.map((l) => (
        <View key={l.warehouseId + l.itemId} style={[s.line, s.between]}>
          <View style={{ flex: 1 }}>
            <Text style={s.label}>{l.item.name}</Text>
            <Text style={s.soft}>{l.place.name}</Text>
            {l.pending !== 0 && (
              <Text style={[s.soft, { color: color.warn }]}>
                {l.pending > 0 ? '+' : '−'}
                {formatQuantity(Math.abs(l.pending), l.item.unit)} sin confirmar
              </Text>
            )}
          </View>
          <Text style={[s.heading, { fontSize: 24 }]}>
            {formatQuantity(l.confirmed, l.item.unit)}
          </Text>
        </View>
      ))}
      {ready && (
        <View style={[s.row, { marginTop: 6 }]}>
          {allowed('stock.receive') && (
            <Button title="Entrada de rollos" onPress={() => act('receive')} />
          )}
          {allowed('stock.consume') && (
            <Button title="Salida de rollos" onPress={() => act('consume')} />
          )}
        </View>
      )}
    </View>
  );
}

export function Calendar({ act, onOpen }: { act: Act; onOpen: (t: Task) => void }) {
  const { data, farm, today, allowed } = useFarm();
  const { saved } = useSession();
  const [mine, setMine] = useState(false);
  const [granted, setGranted] = useState(true);
  useEffect(() => {
    if (reminders.supported) void reminders.allowed().then(setGranted);
  }, []);
  if (!allowed('task.read')) return <Notice>Tu rol no incluye el calendario.</Notice>;
  const me = saved!.me.id;
  const groups = taskGroups(
    agenda(data, farm.id).filter((t) => !mine || t.assigneeId === me),
    today,
  );
  return (
    <>
      <View style={s.between}>
        <Title>Calendario</Title>
        {allowed('task.write') && <Button primary title="Agendar" onPress={() => act('task')} />}
      </View>
      {!granted && (
        <Notice>
          Activá los avisos para que el teléfono te recuerde cada fecha, aun sin señal.
        </Notice>
      )}
      {!granted && (
        <Button
          title="Activar avisos"
          onPress={() =>
            void reminders.ask().then(async (ok) => {
              setGranted(ok);
              await reminders.schedule(agenda(data, farm.id), me);
            })
          }
        />
      )}
      <View style={s.row}>
        <Button title="Todo el equipo" selected={!mine} onPress={() => setMine(false)} />
        <Button title="Lo mío" selected={mine} onPress={() => setMine(true)} />
      </View>
      {groups.length === 0 && (
        <Empty>
          {mine
            ? 'No tenés nada asignado.'
            : 'El calendario está vacío. Se llena al registrar un servicio, una vacunación con protocolo o un producto con vencimiento.'}
        </Empty>
      )}
      {groups.map(([label, list]) => (
        <View key={label}>
          <Heading>{label}</Heading>
          <TaskList tasks={list} onOpen={onOpen} />
        </View>
      ))}
    </>
  );
}

export function Livestock({ act, onChute }: { act: Act; onChute: () => void }) {
  const { data, farm, allowed } = useFarm();
  if (!allowed('cattle.read')) return <Notice>Tu rol no incluye la hacienda.</Notice>;
  const herds = data.herds.filter((h) => h.farmId === farm.id);
  const paddocks = data.paddocks.filter((p) => p.farmId === farm.id);
  const cattle = data.cattle.filter((c) => c.farmId === farm.id && c.heads > 0);
  const can = {
    move: cattle.length > 0 && allowed('cattle.move'),
    enter: herds.length > 0 && paddocks.length > 0 && allowed('cattle.write'),
    exit: cattle.length > 0 && allowed('cattle.write'),
    weigh: cattle.length > 0 && allowed('weight.write'),
  };
  return (
    <>
      <Title>Hacienda</Title>
      <View style={s.row}>
        {can.move && <Button primary title="Trasladar" onPress={() => act('transfer')} />}
        {can.weigh && <Button title="Manga" onPress={onChute} />}
        {can.weigh && <Button title="Pesar" onPress={() => act('weigh')} />}
        {can.enter && <Button title="Entrada" onPress={() => act('enter')} />}
        {can.exit && <Button title="Salida" onPress={() => act('exit')} />}
        {allowed('herd.write') && <Button title="Crear rodeo" onPress={() => act('herd')} />}
      </View>
      {herds.length > 0 && paddocks.length === 0 && (
        <Notice>Falta un potrero para ubicar la hacienda. Se agrega desde la web, en Mapa.</Notice>
      )}
      {herds.length === 0 && (
        <Empty>
          Un rodeo es un grupo que se maneja junto, como Cría o Recría. Creá el primero y cargá
          cuántas cabezas tiene en cada potrero.
        </Empty>
      )}
      {herds.map((h) => {
        const own = cattle.filter((c) => c.herdId === h.id);
        const has = (...cats: string[]) => own.some((c) => cats.includes(c.category));
        const repro = data.reproduction.find((r) => r.herdId === h.id);
        const go = (name: ActionName, label: string) => (
          <Button plain title={label} onPress={() => act(name, { herd: h.id })} />
        );
        const breeding = has('vaca', 'vaquillona');
        return (
          <View
            key={h.id}
            style={{ borderTopWidth: 2, borderColor: color.ink, paddingTop: 14, gap: 6 }}
          >
            <View style={s.between}>
              <Heading>{h.name}</Heading>
              <Text style={[s.figure, { fontSize: 30, lineHeight: 34 }]}>
                {own.reduce((n, c) => n + c.heads, 0).toLocaleString('es-AR')}
              </Text>
            </View>
            {paddocks
              .filter((p) => own.some((c) => c.paddockId === p.id))
              .map((p) => (
                <View key={p.id} style={[s.line, s.between, { paddingVertical: 10 }]}>
                  <Text style={s.body}>{p.name}</Text>
                  <Text style={[s.body, { flexShrink: 1, textAlign: 'right' }]}>
                    {own
                      .filter((c) => c.paddockId === p.id)
                      .map((c) => formatHeads(c.heads, c.category))
                      .join(', ')}
                  </Text>
                </View>
              ))}
            {repro && repro.checked > 0 && (
              <Text style={s.soft}>
                {`${repro.pregnant} preñadas vigentes, ${repro.empty} vacías de ${repro.checked} revisadas.`}
              </Text>
            )}
            {own.length > 0 && (
              <View style={[s.row, { gap: 4, marginLeft: -8 }]}>
                {can.move && go('transfer', 'Trasladar')}
                {can.weigh && go('weigh', 'Pesar')}
                {breeding && allowed('repro.write') && (
                  <>
                    {go('service', 'Servicio')}
                    {go('check', 'Tacto')}
                    {go('bleed', 'Sangrado')}
                  </>
                )}
                {breeding && allowed('cattle.write') && go('calving', 'Nacimientos')}
                {has('ternero', 'ternera') && allowed('cattle.write') && go('weaning', 'Destete')}
                {allowed('cattle.write') && go('identify', 'Caravana')}
              </View>
            )}
          </View>
        );
      })}
    </>
  );
}

export function Health({ act, onOpen }: { act: Act; onOpen: (t: Task) => void }) {
  const start = useStart();
  const { data, farm, today, allowed } = useFarm();
  if (!allowed('cattle.read')) return <Notice>Tu rol no incluye la sanidad.</Notice>;
  const places = data.warehouses.filter((w) => w.farmId === farm.id);
  const lots = data.stock.flatMap((x) => {
    const batch = data.batches.find((b) => b.id === x.batchId);
    const place = places.find((w) => w.id === x.warehouseId);
    const item = data.items.find((i) => i.id === x.itemId);
    return batch && place && item && Number(x.quantity) > 0 ? [{ x, batch, place, item }] : [];
  });
  const tasks = agenda(data, farm.id).filter((t) => isOpen(t) && TASK_AREA[t.kind] === 'sanidad');
  const protocols = data.protocols.filter((p) => p.status !== 'retired');
  return (
    <>
      <Title>Sanidad</Title>
      <Text style={s.body}>
        Contá qué se aplicó y a cuántos animales. El stock y el costo se descuentan solos.
      </Text>
      {allowed('health.write') && (
        <View style={{ gap: 10 }}>
          <Button primary title="Vacunar" onPress={() => start('vaccinate')} />
          <Button title="Desparasitar" onPress={() => start('deworm')} />
          <Button title="Tratar o curar" onPress={() => start('treat')} />
        </View>
      )}
      <View style={s.row}>
        {allowed('task.write') && <Button title="Agendar" onPress={() => start('planHealth')} />}
        {allowed('stock.receive') && (
          <Button title="Cargar producto" onPress={() => start('vetReceive')} />
        )}
      </View>
      {tasks.length > 0 && (
        <View>
          <Heading>Lo que viene</Heading>
          <TaskList tasks={tasks} onOpen={onOpen} />
        </View>
      )}
      <View>
        <Heading>En stock</Heading>
        {lots.length === 0 && (
          <Text style={[s.body, { paddingVertical: 10 }]}>
            No hay productos veterinarios en stock.
          </Text>
        )}
        {lots.map(({ x, batch, place, item }) => (
          <View key={place.id + batch.id} style={[s.line, s.between]}>
            <View style={{ flex: 1, gap: 2, alignItems: 'flex-start' }}>
              <Text style={s.label}>{item.name}</Text>
              <Text style={s.soft}>{`Lote ${batch.code}, ${place.name}`}</Text>
              {batch.expiresOn < today ? (
                <Tag tone="error">{`Vencido el ${formatDate(batch.expiresOn)}`}</Tag>
              ) : batch.expiresOn <= addDays(today, 30) ? (
                <Tag tone="warn">{`Vence ${relativeDay(batch.expiresOn, today)}`}</Tag>
              ) : (
                <Text style={s.soft}>{`Vence el ${formatDate(batch.expiresOn)}`}</Text>
              )}
            </View>
            <Text style={s.heading}>{formatQuantity(x.quantity, item.unit)}</Text>
          </View>
        ))}
      </View>
      <View>
        <Heading>Protocolos</Heading>
        {protocols.length === 0 && (
          <Text style={[s.body, { paddingVertical: 10 }]}>
            Todavía no hay. Los carga el equipo y los valida un veterinario.
          </Text>
        )}
        {protocols.map((p) => {
          const item = data.items.find((i) => i.id === p.itemId);
          return (
            <View key={p.id} style={[s.line, { gap: 4, alignItems: 'flex-start' }]}>
              <Text style={s.label}>{p.name}</Text>
              <Text style={s.soft}>
                {`${HEALTH_LABELS[p.kind]}. ${item ? `${formatQuantity(p.dosePerHead, item.unit)} por cabeza, para ` : ''}${p.categories.map((c) => CATEGORY_LABELS[c].many).join(', ')}.`}
              </Text>
              <Tag tone={p.status === 'validated' ? 'good' : 'warn'}>
                {p.status === 'validated' ? `Validó ${p.validatedBy ?? ''}` : 'Falta validar'}
              </Tag>
              {p.status === 'draft' && allowed('protocol.validate') && (
                <Button
                  title="Validar"
                  onPress={() => act('review', { protocol: p.id, decision: 'validate' })}
                />
              )}
            </View>
          );
        })}
      </View>
    </>
  );
}
