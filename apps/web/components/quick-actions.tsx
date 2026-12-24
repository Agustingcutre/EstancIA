'use client';
import { useOrg } from '@/lib/org';
import { useAct } from './actions';

/** Entrada y salida de forraje, según permisos. Si falta algo para operar, dice qué. */
export function QuickActions() {
  const { allowed, warehouses, forages, farm } = useOrg();
  const act = useAct();
  if (!farm || (!allowed('stock.receive') && !allowed('stock.consume'))) return null;
  if (warehouses.length === 0 || forages.length === 0)
    return (
      <p className="notice">
        Para registrar forraje falta{' '}
        {warehouses.length === 0 ? 'un depósito en este campo' : 'un forraje en el catálogo'}.
        {allowed('warehouse.write') ? ' Agregalo desde Inventario.' : ' Pedíselo al encargado.'}
      </p>
    );
  return (
    <div className="row">
      {allowed('stock.receive') && (
        <button onClick={() => act('receive')}>Entrada de rollos</button>
      )}
      {allowed('stock.consume') && <button onClick={() => act('consume')}>Salida de rollos</button>}
    </div>
  );
}
