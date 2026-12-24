'use client';
import {
  agenda,
  formatDate,
  formatMeter,
  formatQuantity,
  isOpen,
  MACHINE_LABELS,
  MACHINE_STATUS_LABELS,
  planRemaining,
  relativeDay,
  todayIn,
  type Machine,
} from '@estancia/domain';
import { useAct } from '@/components/actions';
import { History } from '@/components/history';
import { Agenda } from '@/components/tasks';
import { useOrg } from '@/lib/org';

export default function Machinery() {
  const { data, farm, allowed, warehouses } = useOrg();
  const act = useAct();
  if (!farm) return <p className="notice">Primero agregá un campo desde Hoy.</p>;
  if (!allowed('machine.read')) return <p className="notice">Tu rol no incluye la maquinaria.</p>;
  const machines = data.machines.filter((m) => m.farmId === farm.id && m.status !== 'retired');
  const tasks = agenda(data, farm.id).filter((t) => isOpen(t) && t.kind === 'machinery');
  const fuel = data.items.some((i) => i.kind === 'fuel' || i.kind === 'spare_part');
  return (
    <>
      <div className="head">
        <div>
          <h1>Maquinaria</h1>
          <p>Uso, combustible y mantenimiento. Las fechas por uso salen de las lecturas reales.</p>
        </div>
        <div className="row">
          {machines.length > 0 && fuel && warehouses.length > 0 && allowed('stock.consume') && (
            <button onClick={() => act('supplyOut')}>Cargar combustible</button>
          )}
          {allowed('machine.write') && (
            <button className="primary" onClick={() => act('machine')}>
              Agregar máquina
            </button>
          )}
        </div>
      </div>
      {machines.length === 0 ? (
        <div className="empty">
          <p>
            Agregá tractores, camionetas, molinos o mangas. Después programá cada cuánto se
            mantienen y el calendario avisa solo.
          </p>
        </div>
      ) : (
        <div className="cols">
          <div>
            {machines.map((m) => (
              <MachineSection key={m.id} machine={m} />
            ))}
          </div>
          <section className="stack">
            <h2>Lo que viene</h2>
            {tasks.length === 0 ? (
              <div className="empty">
                <p>No hay mantenimientos agendados.</p>
              </div>
            ) : (
              <Agenda tasks={tasks} />
            )}
          </section>
        </div>
      )}
      <section className="stack">
        <h2>Historia</h2>
        <History only={['machine']} />
      </section>
    </>
  );
}

function MachineSection({ machine: m }: { machine: Machine }) {
  const { farm, allowed } = useOrg();
  const act = useAct();
  const today = todayIn(farm!.timezone);
  const log = allowed('machine.log');
  return (
    <section className="herd">
      <div className="row between">
        <div>
          <h2>{m.name}</h2>
          <p className="soft small">
            {MACHINE_LABELS[m.kind]}
            {m.plate && `, ${m.plate}`}
          </p>
        </div>
        {m.meter !== 'none' && (
          <p className="figure num" style={{ fontSize: 30 }}>
            {m.reading ? formatMeter(m.reading.value, m.meter) : 'Sin lecturas'}
          </p>
        )}
      </div>
      {m.status === 'broken' && (
        <p className="notice error">
          {MACHINE_STATUS_LABELS.broken}. {m.statusReason}
        </p>
      )}
      {(m.reading || Number(m.fuel90) > 0) && (
        <p className="soft">
          {[
            m.reading && `Leído el ${formatDate(m.reading.occurredOn)}`,
            Number(m.fuel90) > 0 &&
              `${formatQuantity(m.fuel90, 'litro')} de combustible en 90 días`,
            m.usage90 && `${formatMeter(m.usage90, m.meter)} de uso medido`,
          ]
            .filter(Boolean)
            .join('. ')}
          .
        </p>
      )}
      {m.plans.length > 0 && (
        <ul className="log wide">
          {m.plans.map((p) => {
            const left = planRemaining(m, p);
            const late = p.dueOn !== null && p.dueOn < today;
            return (
              <li key={p.id}>
                <div>
                  <h3>{p.name}</h3>
                  <p className="small soft">
                    Cada{' '}
                    {[
                      p.everyMeter && formatMeter(p.everyMeter, m.meter),
                      p.everyDays && `${p.everyDays} días`,
                    ]
                      .filter(Boolean)
                      .join(' o ')}
                    . Último: {formatDate(p.lastOn)}
                    {left && `. ${left.text[0]!.toUpperCase()}${left.text.slice(1)}`}
                  </p>
                  <p className="small">
                    {p.dueOn ? (
                      <span className={late ? 'tag bad' : 'tag'}>
                        {relativeDay(p.dueOn, today)}
                        {p.estimated && ', estimado'}
                      </span>
                    ) : (
                      <span className="tag warn">Faltan lecturas para estimar la fecha</span>
                    )}
                  </p>
                </div>
                <div className="row act">
                  {log && (
                    <button
                      className="plain"
                      onClick={() =>
                        act('machineService', { machine: m.id, plan: p.id, detail: p.name })
                      }
                    >
                      Hecho
                    </button>
                  )}
                  {allowed('machine.write') && (
                    <button className="plain" onClick={() => act('machineUnplan', { plan: p.id })}>
                      Quitar
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <div className="row" style={{ gap: 2, marginLeft: -10 }}>
        {log && m.meter !== 'none' && (
          <button className="plain" onClick={() => act('machineMeter', { machine: m.id })}>
            Cargar lectura
          </button>
        )}
        {log && m.meter !== 'none' && m.reading && (
          <button className="plain" onClick={() => act('machineSwap', { machine: m.id })}>
            Se cambió el medidor
          </button>
        )}
        {log && (
          <button className="plain" onClick={() => act('machineService', { machine: m.id })}>
            Mantenimiento o reparación
          </button>
        )}
        {allowed('machine.write') && (
          <button className="plain" onClick={() => act('machinePlan', { machine: m.id })}>
            Programar
          </button>
        )}
        {log && (
          <button className="plain" onClick={() => act('machineStatus', { machine: m.id })}>
            Cambiar estado
          </button>
        )}
      </div>
    </section>
  );
}
