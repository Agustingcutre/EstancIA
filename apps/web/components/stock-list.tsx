'use client';
import {
  addDays,
  committed,
  countGap,
  formatDate,
  formatQuantity,
  isSupply,
  relativeDay,
  shortages,
  todayIn,
} from '@estancia/domain';
import { useAct } from '@/components/actions';
import { useOrg } from '@/lib/org';

/** Lo que se guarda por cantidad: forrajes, o insumos si se piden. */
export function StockList({ supplies = false }: { supplies?: boolean }) {
  const { data, farm, warehouses, allowed } = useOrg();
  if (!allowed('stock.read')) return <p className="notice">Tu rol no incluye ver el inventario.</p>;
  const rows = data.stock.filter(
    (s) =>
      data.items.some(
        (i) => i.id === s.itemId && (supplies ? isSupply(i.kind) : i.kind === 'forage'),
      ) && warehouses.some((w) => w.id === s.warehouseId),
  );
  const asked = supplies && farm ? committed(data.workPlans, data.crops, farm.id) : null;
  if (rows.length === 0)
    return (
      <div className="empty">
        <p>
          {supplies
            ? 'Combustible, repuestos, semillas y agroquímicos. Primero agregalos al catálogo y después cargá la entrada.'
            : 'Todavía no hay movimientos de forraje en este campo.'}
        </p>
      </div>
    );
  return (
    <ul className="stock">
      {rows.map((s) => {
        const item = data.items.find((i) => i.id === s.itemId)!;
        const [amount, ...unit] = formatQuantity(s.quantity, item.unit).split(' ');
        return (
          <li key={s.warehouseId + s.itemId}>
            <div>
              <h3>{item.name}</h3>
              <p className="soft small">
                {warehouses.find((w) => w.id === s.warehouseId)!.name}. Último movimiento{' '}
                {formatDate(s.lastMovementOn)}
              </p>
              {asked?.has(item.id) && (
                <p className="small">
                  Las órdenes abiertas piden {formatQuantity(asked.get(item.id)!, item.unit)}
                </p>
              )}
            </div>
            <p className="qty num">
              {amount}{' '}
              <span className="small soft" style={{ fontWeight: 400 }}>
                {unit.join(' ')}
              </span>
            </p>
          </li>
        );
      })}
    </ul>
  );
}

/** Lo que hay que reponer. No muestra nada si no falta nada. */
export function LowStock() {
  const { data, farm, allowed } = useOrg();
  if (!farm || !allowed('stock.read')) return null;
  const low = shortages(data, farm.id, todayIn(farm.timezone));
  if (low.length === 0) return null;
  return (
    <section className="notice warn stack" aria-label="Por debajo del mínimo">
      <strong>Por debajo del mínimo</strong>
      <ul className="bare">
        {low.map(({ item, available, minimum }) => (
          <li key={item.id}>
            {item.name}: quedan <strong>{formatQuantity(available, item.unit)}</strong> de un mínimo
            de {formatQuantity(minimum, item.unit)}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Recuentos con diferencia que esperan a otra persona. */
export function PendingCounts() {
  const { data, farm, allowed } = useOrg();
  const act = useAct();
  const list = data.adjustments.filter((a) => a.farmId === farm?.id);
  if (list.length === 0) return null;
  return (
    <section className="notice warn stack" aria-label="Recuentos por aprobar">
      <strong>Recuentos por aprobar</strong>
      <ul className="bare stack">
        {list.map((a) => {
          const item = data.items.find((i) => i.id === a.itemId);
          if (!item) return null;
          const gap = countGap(a.counted, a.expected);
          const batch = data.batches.find((b) => b.id === a.batchId);
          return (
            <li key={a.id} className="row between">
              <div>
                <p>
                  {item.name}
                  {batch && `, lote ${batch.code}`}: {gap > 0 ? 'sobran' : 'faltan'}{' '}
                  <strong>{formatQuantity(Math.abs(gap), item.unit)}</strong> en{' '}
                  {data.warehouses.find((w) => w.id === a.warehouseId)?.name}
                </p>
                <p className="small">
                  Contó {a.authorName} el {formatDate(a.occurredOn)}. {a.reason}
                </p>
              </div>
              {allowed('stock.correct') && !a.mine && (
                <div className="row">
                  <button onClick={() => act('stockApprove', { adjustment: a.id, approve: '1' })}>
                    Aprobar
                  </button>
                  <button
                    className="plain"
                    onClick={() => act('stockApprove', { adjustment: a.id, approve: '0' })}
                  >
                    Rechazar
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Productos veterinarios por lote. Un lote vencido se ve, pero no cuenta como disponible. */
export function VetStock() {
  const { data, warehouses, farm, allowed } = useOrg();
  if (!allowed('stock.read') || !farm) return null;
  const today = todayIn(farm.timezone);
  const rows = data.stock.flatMap((s) => {
    const batch = data.batches.find((b) => b.id === s.batchId);
    const place = warehouses.find((w) => w.id === s.warehouseId);
    const item = data.items.find((i) => i.id === s.itemId);
    return batch && place && item && Number(s.quantity) > 0 ? [{ s, batch, place, item }] : [];
  });
  if (rows.length === 0)
    return (
      <div className="empty">
        <p>No hay productos veterinarios en stock. Se cargan con el lote y el vencimiento.</p>
      </div>
    );
  return (
    <ul className="stock">
      {rows
        .sort((a, b) => a.batch.expiresOn.localeCompare(b.batch.expiresOn))
        .map(({ s, batch, place, item }) => {
          const expired = batch.expiresOn < today;
          return (
            <li key={place.id + batch.id}>
              <div>
                <h3>{item.name}</h3>
                <p className="soft small">
                  Lote {batch.code}, {place.name}
                </p>
                <p className="small">
                  {expired ? (
                    <span className="tag bad">Vencido el {formatDate(batch.expiresOn)}</span>
                  ) : batch.expiresOn <= addDays(today, 30) ? (
                    <span className="tag warn">Vence {relativeDay(batch.expiresOn, today)}</span>
                  ) : (
                    <span className="soft">Vence el {formatDate(batch.expiresOn)}</span>
                  )}
                </p>
              </div>
              <p className="qty num">{formatQuantity(s.quantity, item.unit)}</p>
            </li>
          );
        })}
    </ul>
  );
}
