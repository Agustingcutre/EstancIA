'use client';
import { useRef, useState } from 'react';
import {
  commandBodySchema,
  formatQuantity,
  isWholeUnit,
  todayIn,
  UNIT_LABELS,
  type CommandResult,
} from '@estancia/domain';
import { api } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { decimalText, FormDialog, text } from './form';

/** Entrada o salida de forraje. Solo muestra campos que tienen sentido para un forraje. */
export function MovementForm({
  kind,
  onClose,
  onDone,
}: {
  kind: 'forage.receive' | 'forage.consume';
  onClose: () => void;
  onDone: (r: CommandResult) => void;
}) {
  const { orgId, farm, warehouses, forages, data, refresh } = useOrg();
  // Un identificador por formulario abierto: reintentar después de un corte no duplica.
  const attempt = useRef<{ id: string; body: string } | null>(null);
  const [itemId, setItemId] = useState(forages[0]?.id ?? '');
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.id ?? '');
  const item = forages.find((i) => i.id === itemId);
  const entry = kind === 'forage.receive';
  const today = todayIn(farm!.timezone);
  const available =
    data.stock.find((s) => s.itemId === itemId && s.warehouseId === warehouseId)?.quantity ?? '0';

  const submit = async (d: FormData) => {
    const cost = entry ? decimalText(d, 'cost') : '';
    const weight = entry ? decimalText(d, 'weight') : '';
    const note = text(d, 'note');
    const command = commandBodySchema.parse({
      type: kind,
      payload: {
        warehouseId,
        itemId,
        quantity: decimalText(d, 'quantity'),
        occurredOn: text(d, 'date'),
        ...(weight ? { unitWeightKg: weight } : {}),
        ...(cost ? { totalCost: cost, currency: text(d, 'currency') } : {}),
        ...(note ? { note } : {}),
      },
    });
    const body = JSON.stringify(command);
    if (attempt.current?.body !== body) attempt.current = { id: crypto.randomUUID(), body };
    const r = await api.command(orgId, { commandId: attempt.current.id, channel: 'web', command });
    await refresh();
    onDone(r);
  };

  return (
    <FormDialog
      title={entry ? 'Entrada de forraje' : 'Salida de forraje'}
      submit={entry ? 'Registrar entrada' : 'Registrar salida'}
      onSubmit={submit}
      onClose={onClose}
    >
      <label>
        Forraje
        <select value={itemId} onChange={(e) => setItemId(e.target.value)}>
          {forages.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Depósito
        <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
          {warehouses.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>
        {!entry && item && <span className="hint">Hay {formatQuantity(available, item.unit)}</span>}
      </label>
      <label>
        Cantidad{item ? ` (${UNIT_LABELS[item.unit].many})` : ''}
        <input
          name="quantity"
          required
          inputMode={item && isWholeUnit(item.unit) ? 'numeric' : 'decimal'}
          autoComplete="off"
          autoFocus
        />
      </label>
      <label>
        Fecha
        <input name="date" type="date" required defaultValue={today} max={today} />
      </label>
      <details>
        <summary>{entry ? 'Peso, costo y nota' : 'Agregar una nota'}</summary>
        <div className="stack">
          {entry && (
            <>
              <label>
                Peso de cada uno, en kg
                <input name="weight" inputMode="decimal" autoComplete="off" />
              </label>
              <div className="row" style={{ flexWrap: 'nowrap', alignItems: 'end' }}>
                <label style={{ flex: 1 }}>
                  Costo total
                  <input name="cost" inputMode="decimal" autoComplete="off" />
                </label>
                <label>
                  Moneda
                  <select name="currency">
                    <option>ARS</option>
                    <option>USD</option>
                  </select>
                </label>
              </div>
            </>
          )}
          <label>
            Nota
            <input name="note" maxLength={300} />
          </label>
        </div>
      </details>
    </FormDialog>
  );
}
