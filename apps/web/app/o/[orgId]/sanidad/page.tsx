'use client';
import {
  agenda,
  CATEGORY_LABELS,
  formatQuantity,
  HEALTH_LABELS,
  isOpen,
  TASK_AREA,
  type Protocol,
} from '@estancia/domain';
import { Bug, FirstAidKit, Syringe } from '@phosphor-icons/react';
import { useAct, useStart } from '@/components/actions';
import { History } from '@/components/history';
import { VetStock } from '@/components/stock-list';
import { Agenda } from '@/components/tasks';
import { useOrg } from '@/lib/org';

const HEALTH_DOORS = [
  { id: 'vaccinate', label: 'Vacunar', hint: 'Carbunclo, aftosa, brucelosis', icon: Syringe },
  { id: 'deworm', label: 'Desparasitar', hint: 'Parásitos, garrapata, bicheras', icon: Bug },
  {
    id: 'treat',
    label: 'Tratar o curar',
    hint: 'Antibióticos y otros remedios',
    icon: FirstAidKit,
  },
] as const;

export default function Health() {
  const { data, farm, allowed } = useOrg();
  const start = useStart();
  if (!farm) return <p className="notice">Primero agregá un campo desde Hoy.</p>;
  if (!allowed('cattle.read')) return <p className="notice">Tu rol no incluye la sanidad.</p>;
  const protocols = data.protocols.filter((p) => p.status !== 'retired');
  const valid = protocols.some((p) => p.status === 'validated');
  const tasks = agenda(data, farm.id).filter((t) => isOpen(t) && TASK_AREA[t.kind] === 'sanidad');
  return (
    <>
      <div className="head">
        <div>
          <h1>Sanidad</h1>
          <p>Contá qué se aplicó y a cuántos animales. El stock y el costo se descuentan solos.</p>
        </div>
        <div className="row">
          {allowed('task.write') && <button onClick={() => start('planHealth')}>Agendar</button>}
        </div>
      </div>
      {allowed('health.write') && (
        <div className="choices" role="group" aria-label="Registrar sanidad">
          {HEALTH_DOORS.map(({ id, label, hint, icon: Icon }, i) => (
            <button key={id} className={i === 0 ? 'primary' : undefined} onClick={() => start(id)}>
              <Icon size={26} aria-hidden />
              <span>
                <strong>{label}</strong>
                <span className="small">{hint}</span>
              </span>
            </button>
          ))}
        </div>
      )}
      <div className="cols">
        <section className="stack">
          <h2>Lo que viene</h2>
          {tasks.length === 0 ? (
            <div className="empty">
              <p>
                No hay fechas sanitarias.{' '}
                {valid
                  ? 'Agendá una aplicación con un protocolo validado.'
                  : 'Cargá un protocolo y pedile al veterinario que lo valide.'}
              </p>
            </div>
          ) : (
            <Agenda tasks={tasks} />
          )}
        </section>
        <section className="stack">
          <div className="row between">
            <h2>En stock</h2>
            {allowed('stock.receive') && (
              <button className="plain" onClick={() => start('vetReceive')}>
                Entraron remedios
              </button>
            )}
          </div>
          <VetStock />
        </section>
      </div>
      <section className="stack">
        <div className="row between">
          <h2>Protocolos</h2>
          {allowed('protocol.write') && (
            <button onClick={() => start('protocol')}>Nuevo protocolo</button>
          )}
        </div>
        <p>
          Las fechas, los refuerzos y los retiros salen solo de protocolos que validó un
          veterinario.
        </p>
        {protocols.length > 0 && (
          <ul className="log wide">
            {protocols.map((p) => (
              <ProtocolRow key={p.id} protocol={p} />
            ))}
          </ul>
        )}
      </section>
      <section className="stack">
        <h2>Aplicaciones</h2>
        <History only={['health']} />
      </section>
    </>
  );
}

function ProtocolRow({ protocol: p }: { protocol: Protocol }) {
  const { data, allowed } = useOrg();
  const act = useAct();
  const item = data.items.find((i) => i.id === p.itemId);
  const parts = [
    item && `${formatQuantity(p.dosePerHead, item.unit)} de ${item.name} por cabeza`,
    `para ${p.categories.map((c) => CATEGORY_LABELS[c].many).join(', ')}`,
    p.boosterDays && `refuerzo a los ${p.boosterDays} días`,
    p.repeatDays && `se repite cada ${p.repeatDays} días`,
    p.withdrawalDays === null ? 'retiro sin informar' : `retiro de ${p.withdrawalDays} días`,
  ].filter(Boolean);
  const review = (decision: 'validate' | 'retire') => act('review', { protocol: p.id, decision });
  return (
    <li>
      <div>
        <div className="row" style={{ gap: 8 }}>
          <h3>{p.name}</h3>
          <span className="soft small">{HEALTH_LABELS[p.kind]}</span>
          <span className={p.status === 'validated' ? 'tag good' : 'tag warn'}>
            {p.status === 'validated' ? 'Validado' : 'Falta validar'}
          </span>
        </div>
        <p className="small">{parts.join(', ')}.</p>
        {p.notes && <p className="small soft">{p.notes}</p>}
        {p.status === 'validated' && (
          <p className="small soft">
            Validó {p.validatedBy}. {p.reference}
          </p>
        )}
      </div>
      <div className="row act">
        {p.status === 'draft' &&
          (allowed('protocol.validate') ? (
            <button className="primary" onClick={() => review('validate')}>
              Validar
            </button>
          ) : (
            <span className="soft small">Lo valida un veterinario del equipo</span>
          ))}
        {allowed('protocol.validate') && (
          <button className="plain" onClick={() => review('retire')}>
            Dar de baja
          </button>
        )}
      </div>
    </li>
  );
}
