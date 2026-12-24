'use client';
import { useCallback, useEffect, useState } from 'react';
import {
  formatDate,
  formatQuantity,
  ITEM_KIND_LABELS,
  ITEM_KINDS,
  packLabel,
  type Movement,
} from '@estancia/domain';
import { useAct, useStart } from '@/components/actions';
import { QuickActions } from '@/components/quick-actions';
import { History } from '@/components/history';
import { LowStock, PendingCounts, StockList, VetStock } from '@/components/stock-list';
import { api, messageOf } from '@/lib/api';
import { useOrg } from '@/lib/org';

const CHANNEL = { web: 'web', mobile: 'celular', voice: 'voz', text: 'asistente' } as const;

export default function Inventory() {
  const { orgId, farm, data, warehouses, allowed } = useOrg();
  const [movements, setMovements] = useState<Movement[] | null>(null);
  const [shown, setShown] = useState(15);
  const [problem, setProblem] = useState<string | null>(null);
  const act = useAct();
  const start = useStart();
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

  const inPlace = data.stock.some((s) => warehouses.some((w) => w.id === s.warehouseId));

  if (!farm) return <p className="notice">Primero agregá un campo desde Hoy.</p>;
  return (
    <>
      <div className="head">
        <h1>Inventario</h1>
        <QuickActions />
      </div>
      <LowStock />
      <PendingCounts />
      {inPlace && (
        <div className="row">
          {allowed('stock.consume') && data.warehouses.length > 1 && (
            <button onClick={() => act('stockTransfer')}>Pasar a otro depósito</button>
          )}
          {allowed('stock.consume') && (
            <button onClick={() => act('stockCount')}>Registrar recuento</button>
          )}
          {allowed('stock.correct') && data.partners.length > 0 && (
            <button onClick={() => act('stockReturn')}>Devolver a un proveedor</button>
          )}
        </div>
      )}
      <div className="cols">
        <section className="stack">
          <h2>Forraje disponible</h2>
          <StockList />
        </section>
        <section className="stack">
          <div className="row between">
            <h2>Productos veterinarios</h2>
            {allowed('stock.receive') && (
              <button className="plain" onClick={() => start('vetReceive')}>
                Entraron remedios
              </button>
            )}
          </div>
          <VetStock />
        </section>
        <section className="stack">
          <div className="row between">
            <h2>Combustible, repuestos e insumos agrícolas</h2>
            <div className="row" style={{ gap: 0 }}>
              {allowed('stock.receive') && (
                <button className="plain" onClick={() => start('supplyIn')}>
                  Entraron insumos
                </button>
              )}
              {allowed('stock.consume') && (
                <button className="plain" onClick={() => start('supplyOut')}>
                  Se usaron insumos
                </button>
              )}
            </div>
          </div>
          <StockList supplies />
        </section>
      </div>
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
          {movements?.slice(0, shown).map((m) => {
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
                    {m.reason === 'reversal' && 'Corrección de '}
                    {m.reason === 'transfer' && 'Traslado de '}
                    {m.reason === 'count' && 'Recuento de '}
                    {m.reason === 'harvest' && 'Cosecha guardada por '}
                    {m.reason === 'delivery' &&
                      `Entrega${m.partnerId ? ` a ${data.partners.find((p) => p.id === m.partnerId)?.name}` : ''}${m.waybill ? `, carta de porte ${m.waybill}` : ''}, por `}
                    {m.reason === 'conversion' && 'Grano pasado a alimento por '}
                    {m.reason === 'return' &&
                      `Devolución a ${data.partners.find((p) => p.id === m.partnerId)?.name ?? 'un proveedor'}, por `}
                    {m.actorName}, por {CHANNEL[m.channel]}
                    {m.totalCost &&
                      `. Costo ${m.currency} ${Number(m.totalCost).toLocaleString('es-AR')}`}
                    {m.note && `. ${m.note}`}
                    {m.reversed && '. Anulado'}
                  </p>
                </div>
                {allowed('stock.correct') &&
                  !m.reversed &&
                  m.reason !== 'reversal' &&
                  !(m.batchId && out && m.reason === 'consumption') && (
                    <button
                      className="plain act"
                      onClick={() => act('reverseStock', { movement: m.id })}
                    >
                      Corregir
                    </button>
                  )}
              </li>
            );
          })}
        </ul>
        {movements && movements.length > shown && (
          <div>
            <button onClick={() => setShown(shown + 50)}>Ver más movimientos</button>
          </div>
        )}
      </section>
      <section className="stack">
        <h2>Recuentos y mínimos</h2>
        <History
          only={[
            'stock.count',
            'stock.approve',
            'stock.policy',
            'stock.minimum',
            'item.pack',
            'item.add',
          ]}
        />
      </section>
      <section className="stack">
        <div className="row between">
          <h2>Depósitos y catálogo</h2>
          <div className="row">
            {allowed('item.write') && data.items.length > 0 && (
              <button onClick={() => act('stockMinimum')}>Definir stock mínimo</button>
            )}
            {allowed('item.write') && data.items.length > 0 && (
              <button onClick={() => act('itemPack')}>Cómo viene envasado</button>
            )}
            {allowed('org.manage') && (
              <button onClick={() => act('stockPolicy')}>Quién aprueba los recuentos</button>
            )}
            {allowed('warehouse.write') && (
              <button onClick={() => start('warehouse')}>Agregar depósito</button>
            )}
            {allowed('item.write') && (
              <button className="primary" onClick={() => start('items')}>
                Agregar artículos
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
                <strong>{ITEM_KIND_LABELS[k]}:</strong>{' '}
                {list
                  .map((i) => (packLabel(i) ? `${i.name} (${packLabel(i)})` : i.name))
                  .join(', ')}
                .
              </p>
            )
          );
        })}
      </section>
    </>
  );
}
