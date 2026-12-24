'use client';
import { useOrg } from '@/lib/org';
import { useStart } from './actions';

/** Entrada y salida de forraje, según permisos. Si falta algo para operar, guía paso a paso. */
export function QuickActions() {
  const { allowed, farm } = useOrg();
  const start = useStart();
  if (!farm || (!allowed('stock.receive') && !allowed('stock.consume'))) return null;
  return (
    <div className="row">
      {allowed('stock.receive') && (
        <button onClick={() => start('receive')}>Entrada de rollos</button>
      )}
      {allowed('stock.consume') && (
        <button onClick={() => start('consume')}>Salida de rollos</button>
      )}
    </div>
  );
}
