'use client';
import { useState } from 'react';
import { useOrg } from '@/lib/org';
import { MovementForm } from './movement-form';

/** Acciones frecuentes, según permisos. Si falta algo para operar, dice qué. */
export function QuickActions({ onDone }: { onDone?: () => void }) {
  const { allowed, warehouses, forages, farm } = useOrg();
  const [open, setOpen] = useState<'forage.receive' | 'forage.consume' | null>(null);
  const [message, setMessage] = useState<string | null>(null);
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
    <div className="stack">
      <div className="row">
        {allowed('stock.receive') && (
          <button className="primary" onClick={() => setOpen('forage.receive')}>
            Entrada de rollos
          </button>
        )}
        {allowed('stock.consume') && (
          <button onClick={() => setOpen('forage.consume')}>Salida de rollos</button>
        )}
      </div>
      {message && (
        <p className="notice good" role="status">
          {message}
        </p>
      )}
      {open && (
        <MovementForm
          kind={open}
          onClose={() => setOpen(null)}
          onDone={(r) => {
            setMessage(
              `Registrado. ${r.summary}. Quedan ${Number(r.balance).toLocaleString('es-AR')}.`,
            );
            onDone?.();
          }}
        />
      )}
    </div>
  );
}
