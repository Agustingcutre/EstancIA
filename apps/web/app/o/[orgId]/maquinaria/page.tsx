'use client';
import {
  agenda,
  formatDate,
  formatMeter,
  formatQuantity,
  isInfra,
  isOpen,
  MACHINE_LABELS,
  MACHINE_STATUS_LABELS,
  planRemaining,
  relativeDay,
  todayIn,
  type Machine,
} from '@estancia/domain';
import { useState } from 'react';
import { useAct } from '@/components/actions';
import { History } from '@/components/history';
import { Agenda } from '@/components/tasks';
import { useOrg } from '@/lib/org';

export default function Machinery() {
  const { data, farm, allowed, warehouses } = useOrg();
  const act = useAct();
  const [infra, setInfra] = useState(false);
  if (!farm) return <p className="notice">Primero agregá un campo desde Hoy.</p>;
  if (!allowed('machine.read')) return <p className="notice">Tu rol no incluye la maquinaria.</p>;
  // Lo que no anda va primero.
  const machines = data.machines
    .filter((m) => m.farmId === farm.id && m.status !== 'retired' && isInfra(m) === infra)
    .sort((a, b) => Number(b.status === 'broken') - Number(a.status === 'broken'));
  // Una tarea a mano no dice de qué es: se muestra con las máquinas.
  const fixed = new Set(
    data.machines
      .filter(isInfra)
      .flatMap((m) => [m.repairTaskId, ...m.plans.map((p) => p.id)].filter(Boolean)),
  );
  const tasks = agenda(data, farm.id).filter(
    (t) =>
      isOpen(t) && t.kind === 'machinery' && (fixed.has(t.id) || fixed.has(t.planId)) === infra,
  );
  const fuel = data.items.some((i) => i.kind === 'fuel' || i.kind === 'spare_part');
  return (
    <>
      <div className="head">
        <div>
          <h1>Maquinaria</h1>
          <p>Uso, combustible y mantenimiento. Las fechas por uso salen de las lecturas reales.</p>
        </div>
        <div className="row">
          {!infra &&
            machines.length > 0 &&
            fuel &&
            warehouses.length > 0 &&
            allowed('stock.consume') && (
              <button onClick={() => act('supplyOut')}>Cargar combustible</button>
            )}
          {allowed('machine.write') && (
            <button className="primary" onClick={() => act('machine', infra ? { infra: '1' } : {})}>
              {infra ? 'Agregar instalación' : 'Agregar máquina'}
            </button>
          )}
        </div>
      </div>
      <div className="filters" role="group" aria-label="Qué mostrar">
        <button aria-pressed={!infra} onClick={() => setInfra(false)}>
          Máquinas y vehículos
        </button>
        <button aria-pressed={infra} onClick={() => setInfra(true)}>
          Aguadas e instalaciones
        </button>
      </div>
      {machines.length === 0 ? (
        <div className="empty">
          <p>
            {infra
              ? 'Agregá molinos, bebederos, alambrados, tranqueras o mangas, con su potrero. Si se rompe una aguada, Hoy avisa qué hacienda queda sin agua.'
              : 'Agregá tractores, camionetas o implementos. Después programá cada cuánto se mantienen y el calendario avisa solo.'}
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
  const { data, farm, allowed } = useOrg();
  const act = useAct();
  const place = data.paddocks.find((p) => p.id === m.paddockId)?.name;
  const today = todayIn(farm!.timezone);
  const log = allowed('machine.log');
  return (
    <section className="herd">
      <div className="row between">
        <div>
          <h2>{m.name}</h2>
          <p className="soft small">
            {MACHINE_LABELS[m.kind]}
            {place && `, en ${place}`}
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
        {isInfra(m) && allowed('machine.write') && (
          <button className="plain" onClick={() => act('machinePlace', { machine: m.id })}>
            {place ? 'Cambiar de lugar' : 'Elegir potrero'}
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
