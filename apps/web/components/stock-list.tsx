'use client';
import { formatDate, formatQuantity } from '@estancia/domain';
import { useOrg } from '@/lib/org';

export function StockList() {
  const { data, warehouses, allowed } = useOrg();
  if (!allowed('stock.read')) return <p className="notice">Tu rol no incluye ver el inventario.</p>;
  const rows = data.stock.filter((s) => warehouses.some((w) => w.id === s.warehouseId));
  if (rows.length === 0)
    return (
      <div className="empty">
        <p>Todavía no hay movimientos de forraje en este campo.</p>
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
              <h3 style={{ fontSize: 18 }}>{item.name}</h3>
              <p className="soft small">
                {warehouses.find((w) => w.id === s.warehouseId)!.name}. Último movimiento{' '}
                {formatDate(s.lastMovementOn)}
              </p>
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
