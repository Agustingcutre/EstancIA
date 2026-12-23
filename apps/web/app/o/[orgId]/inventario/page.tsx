'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createItemSchema,
  formatDate,
  formatQuantity,
  ITEM_KIND_LABELS,
  ITEM_KINDS,
  UNIT_LABELS,
  UNITS_BY_KIND,
  type ItemKind,
  type Movement,
} from '@estancia/domain';
import { FormDialog, text } from '@/components/form';
import { QuickActions } from '@/components/quick-actions';
import { StockList } from '@/components/stock-list';
import { api, messageOf } from '@/lib/api';
import { useOrg } from '@/lib/org';

const CHANNEL = { web: 'web', mobile: 'celular', voice: 'voz', text: 'asistente' } as const;

export default function Inventory() {
  const { orgId, farm, data, warehouses, allowed, refresh } = useOrg();
  const [movements, setMovements] = useState<Movement[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [open, setOpen] = useState<'warehouse' | 'item' | null>(null);
  const [fixing, setFixing] = useState<Movement | null>(null);
  const [kind, setKind] = useState<ItemKind>('forage');
  const fixId = useRef('');
  const farmId = farm?.id;

  const load = useCallback(async () => {
    if (!farmId) return;
    try {
      setMovements(await api.movements(orgId, farmId));
      setProblem(null);
    } catch (error) {
      setProblem(messageOf(error));
    }
  }, [orgId, farmId]);
  // Se recarga también cuando otra pantalla o el asistente cambian la revisión.
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga asíncrona
  useEffect(() => void load(), [load, data.revision]);

  if (!farm) return <p className="notice">Primero agregá un campo desde Inicio.</p>;
  return (
    <>
      <h1>Inventario de forraje</h1>
      <QuickActions />
      <section className="stack">
        <h2>Disponible</h2>
        <StockList />
      </section>
      <section className="stack">
        <h2>Movimientos</h2>
        {problem && (
          <div className="notice error" role="alert">
            {problem} <button onClick={() => void load()}>Reintentar</button>
          </div>
        )}
        {!movements && !problem && (
          <p className="soft" role="status">
            Cargando movimientos…
          </p>
        )}
        {movements?.length === 0 && (
          <div className="empty">
            <p>Acá vas a ver cada entrada y salida, con quién la cargó.</p>
          </div>
        )}
        <ul className="log">
          {movements?.map((m) => {
            const item = data.items.find((i) => i.id === m.itemId);
            const out = m.quantity.startsWith('-');
            return (
              <li key={m.id} className={m.reversed ? 'undone' : undefined}>
                <span className="when soft small num">{formatDate(m.occurredOn)}</span>
                <div>
                  <p className="what">
                    <strong className="num">
                      {out ? '−' : '+'}
                      {item ? formatQuantity(m.quantity.replace('-', ''), item.unit) : m.quantity}
                    </strong>{' '}
                    {item?.name}, {data.warehouses.find((w) => w.id === m.warehouseId)?.name}
                  </p>
                  <p className="soft small">
                    {m.reason === 'reversal' ? 'Corrección de ' : ''}
                    {m.actorName}, por {CHANNEL[m.channel]}
                    {m.totalCost &&
                      `. Costo ${m.currency} ${Number(m.totalCost).toLocaleString('es-AR')}`}
                    {m.note && `. ${m.note}`}
                    {m.reversed && '. Anulado'}
                  </p>
                </div>
                {allowed('stock.correct') && !m.reversed && m.reason !== 'reversal' && (
                  <button
                    className="plain act"
                    onClick={() => {
                      fixId.current = crypto.randomUUID();
                      setFixing(m);
                    }}
                  >
                    Corregir
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </section>
      <section className="stack">
        <div className="row between">
          <h2>Depósitos y catálogo</h2>
          <div className="row">
            {allowed('warehouse.write') && (
              <button onClick={() => setOpen('warehouse')}>Agregar depósito</button>
            )}
            {allowed('item.write') && (
              <button
                onClick={() => {
                  setKind('forage');
                  setOpen('item');
                }}
              >
                Agregar artículo
              </button>
            )}
          </div>
        </div>
        <p>
          {warehouses.length
            ? `Depósitos: ${warehouses.map((w) => w.name).join(', ')}.`
            : 'Este campo todavía no tiene depósitos.'}
        </p>
        {ITEM_KINDS.map((k) => {
          const list = data.items.filter((i) => i.kind === k);
          return (
            list.length > 0 && (
              <p key={k}>
                <strong>{ITEM_KIND_LABELS[k]}:</strong> {list.map((i) => i.name).join(', ')}.
              </p>
            )
          );
        })}
        {data.items.some((i) => i.kind !== 'forage') && (
          <p className="soft small">Por ahora solo los forrajes registran movimientos.</p>
        )}
      </section>

      {open === 'warehouse' && (
        <FormDialog
          title="Agregar depósito"
          submit="Agregar depósito"
          onClose={() => setOpen(null)}
          onSubmit={async (d) => {
            await api.createWarehouse(orgId, { farmId: farm.id, name: text(d, 'name') });
            await refresh();
          }}
        >
          <label>
            Nombre<span className="hint">Como lo llaman en el campo, por ejemplo Galpón norte</span>
            <input name="name" required autoFocus maxLength={80} />
          </label>
        </FormDialog>
      )}
      {open === 'item' && (
        <FormDialog
          title="Agregar artículo"
          submit="Agregar artículo"
          onClose={() => setOpen(null)}
          onSubmit={async (d) => {
            await api.createItem(
              orgId,
              createItemSchema.parse({ kind, name: text(d, 'name'), unit: text(d, 'unit') }),
            );
            await refresh();
          }}
        >
          <label>
            Tipo
            <select value={kind} onChange={(e) => setKind(e.target.value as ItemKind)}>
              {ITEM_KINDS.map((k) => (
                <option key={k} value={k}>
                  {ITEM_KIND_LABELS[k]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Nombre
            <input name="name" required autoFocus maxLength={80} />
          </label>
          <label>
            Se cuenta en
            <select name="unit" key={kind}>
              {UNITS_BY_KIND[kind].map((u) => (
                <option key={u} value={u}>
                  {UNIT_LABELS[u].many}
                </option>
              ))}
            </select>
          </label>
        </FormDialog>
      )}
      {fixing && (
        <FormDialog
          title="Corregir movimiento"
          submit="Anular movimiento"
          danger
          onClose={() => setFixing(null)}
          onSubmit={async (d) => {
            await api.command(orgId, {
              commandId: fixId.current,
              channel: 'web',
              command: {
                type: 'stock.reverse',
                payload: { movementId: fixing.id, reason: text(d, 'reason') },
              },
            });
            await refresh();
          }}
        >
          <p>
            Se agrega un movimiento inverso y el original queda a la vista. Después cargá el dato
            correcto.
          </p>
          <label>
            ¿Qué pasó?
            <input name="reason" required minLength={3} maxLength={300} autoFocus />
          </label>
        </FormDialog>
      )}
    </>
  );
}
