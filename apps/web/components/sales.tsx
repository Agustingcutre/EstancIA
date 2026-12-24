'use client';
import {
  contractPending,
  contractState,
  formatDate,
  HAUL_LABELS,
  RESERVATION_LABELS,
  todayIn,
} from '@estancia/domain';
import {
  fromReservation,
  haulFacts,
  haulName,
  reservationFacts,
  reservationName,
} from '@estancia/forms';
import { useOrg } from '@/lib/org';
import { useAct } from './actions';

/** Lo vendido que todavía está en el campo. */
export function Reservations() {
  const { data, farm, allowed } = useOrg();
  const act = useAct();
  const today = todayIn(farm!.timezone);
  const write = allowed('sale.write');
  const own = data.reservations.filter((r) => r.farmId === farm!.id);
  const list = [...own.filter(contractPending), ...own.filter((r) => !contractPending(r))];
  if (list.length === 0)
    return (
      <div className="empty">
        <p>
          Reservá lo que ya comprometiste y nadie lo vende dos veces. También podés decirle al
          asistente «reservá 40 novillos para el frigorífico».
        </p>
      </div>
    );
  return (
    <ul className="log wide">
      {list.map((r) => {
        const toFix = r.pricing === 'open' && contractState(r).toFix > 0;
        const lateFix = toFix && r.fixBy !== null && r.fixBy < today;
        const late = r.status === 'open' && r.deliverOn !== null && r.deliverOn < today;
        return (
          <li key={r.id}>
            <div>
              <h3>{reservationName(r, data)}</h3>
              <p className="small soft">
                Acordado el {formatDate(r.agreedOn)}
                {r.deliverOn
                  ? r.deliverFrom
                    ? `, entrega del ${formatDate(r.deliverFrom)} al ${formatDate(r.deliverOn)}`
                    : `, entrega el ${formatDate(r.deliverOn)}`
                  : ''}
              </p>
              {reservationFacts(r).map((x) => (
                <p key={x} className="small num">
                  {x}
                </p>
              ))}
              <span className={r.status === 'done' ? 'tag good' : late ? 'tag bad' : 'tag'}>
                {late ? 'Entrega atrasada' : RESERVATION_LABELS[r.status]}
              </span>{' '}
              {lateFix && <span className="tag bad">Venció el plazo para fijar</span>}
            </div>
            {(r.status === 'open' || toFix) && (
              <div className="row act">
                {toFix && write && (
                  <button className="plain" onClick={() => act('saleFix', { reservation: r.id })}>
                    Fijar precio
                  </button>
                )}
                {r.status === 'open' &&
                  allowed(r.kind === 'cattle' ? 'cattle.write' : 'stock.consume') && (
                    <button
                      className="plain"
                      onClick={() =>
                        act(r.kind === 'cattle' ? 'exit' : 'grainDeliver', fromReservation(r, data))
                      }
                    >
                      Entregar
                    </button>
                  )}
                {r.status === 'open' && write && (
                  <>
                    <button
                      className="plain"
                      onClick={() => act('haulPlan', { reservation: r.id })}
                    >
                      Programar viaje
                    </button>
                    <button
                      className="plain"
                      onClick={() => act('saleClose', { reservation: r.id })}
                    >
                      Cerrar
                    </button>
                  </>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const ORDER = { loaded: 0, planned: 1, arrived: 2, cancelled: 3 } as const;

/** Los camiones: por cargar, en camino y llegados, con lo que se perdió en el viaje. */
export function Hauls() {
  const { data, farm, allowed } = useOrg();
  const act = useAct();
  const today = todayIn(farm!.timezone);
  const unbilled = data.finance?.unbilledHauls ?? [];
  const list = data.hauls
    .filter((h) => h.farmId === farm!.id)
    .sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.plannedOn.localeCompare(a.plannedOn));
  if (list.length === 0)
    return (
      <div className="empty">
        <p>
          Programá el camión, cargalo con la salida y registrá cómo llegó. También podés decirle al
          asistente «pedí un camión para el viernes a Liniers».
        </p>
      </div>
    );
  return (
    <ul className="log wide">
      {list.map((h) => {
        const late = h.status === 'planned' && h.plannedOn < today;
        const r = data.reservations.find((x) => x.id === h.reservationId && x.status === 'open');
        const cattle = r ? r.kind === 'cattle' : data.cattle.some((c) => c.farmId === h.farmId);
        return (
          <li key={h.id}>
            <div>
              <h3>{haulName({ ...h, plate: null })}</h3>
              {haulFacts(h, data).map((x) => (
                <p key={x} className="small num">
                  {x}
                </p>
              ))}
              <span className={h.status === 'arrived' ? 'tag good' : late ? 'tag bad' : 'tag'}>
                {late ? 'Carga atrasada' : HAUL_LABELS[h.status]}
              </span>
            </div>
            <div className="row act">
              {h.status === 'planned' && allowed(cattle ? 'cattle.write' : 'stock.consume') && (
                <button
                  className="plain"
                  onClick={() =>
                    act(cattle ? 'exit' : 'grainDeliver', {
                      reason: 'sale',
                      ...(r ? fromReservation(r, data) : {}),
                      haul: h.id,
                    })
                  }
                >
                  Cargar el camión
                </button>
              )}
              {h.status === 'loaded' && allowed('cattle.write') && (
                <button className="plain" onClick={() => act('haulArrive', { haul: h.id })}>
                  Registrar llegada
                </button>
              )}
              {unbilled.includes(h.id) && h.status !== 'planned' && allowed('finance.write') && (
                <button
                  className="plain"
                  onClick={() =>
                    act('bill', {
                      direction: 'purchase',
                      hauls: h.id,
                      ...(h.carrierId ? { partner: h.carrierId } : {}),
                      ...(h.currency ? { currency: h.currency } : {}),
                    })
                  }
                >
                  Cargar su factura
                </button>
              )}
              {h.status === 'planned' && allowed('sale.write') && (
                <button className="plain" onClick={() => act('haulCancel', { haul: h.id })}>
                  Cancelar
                </button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
