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
import { useAct } from '@/components/actions';
import { History } from '@/components/history';
import { VetStock } from '@/components/stock-list';
import { Agenda } from '@/components/tasks';
import { useOrg } from '@/lib/org';

export default function Health() {
  const { data, farm, allowed, warehouses } = useOrg();
  const act = useAct();
  if (!farm) return <p className="notice">Primero agregá un campo desde Hoy.</p>;
  if (!allowed('cattle.read')) return <p className="notice">Tu rol no incluye la sanidad.</p>;
  const vets = data.items.filter((i) => i.kind === 'veterinary');
  const has = data.cattle.some((c) => c.farmId === farm.id);
  const protocols = data.protocols.filter((p) => p.status !== 'retired');
  const valid = protocols.some((p) => p.status === 'validated');
  const tasks = agenda(data, farm.id).filter((t) => isOpen(t) && TASK_AREA[t.kind] === 'sanidad');
  return (
    <>
      <div className="head">
        <div>
          <h1>Sanidad</h1>
          <p>
            Las fechas, los refuerzos y los retiros salen solo de protocolos que validó un
            veterinario.
          </p>
        </div>
        <div className="row">
          {has && valid && allowed('task.write') && (
            <button onClick={() => act('planHealth')}>Agendar</button>
          )}
          {has && allowed('health.write') && (
            <button className="primary" onClick={() => act('apply')}>
              Registrar aplicación
            </button>
          )}
        </div>
      </div>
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
            {vets.length > 0 && warehouses.length > 0 && allowed('stock.receive') && (
              <button className="plain" onClick={() => act('vetReceive')}>
                Cargar entrada
              </button>
            )}
          </div>
          <VetStock />
        </section>
      </div>
      <section className="stack">
        <div className="row between">
          <h2>Protocolos</h2>
          {allowed('protocol.write') && vets.length > 0 && (
            <button onClick={() => act('protocol')}>Nuevo protocolo</button>
          )}
        </div>
        {vets.length === 0 && (
          <p className="notice">
            Primero agregá el producto al catálogo desde Inventario, como medicamento o vacuna.
          </p>
        )}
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
