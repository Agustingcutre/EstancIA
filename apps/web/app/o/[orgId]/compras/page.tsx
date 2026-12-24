'use client';
import {
  accountTitle,
  formatDate,
  formatTons,
  formatHeads,
  formatMoney,
  formatQuantity,
  isPaid,
  owed,
  pendingOf,
  toCents,
  todayIn,
  type Bill,
} from '@estancia/domain';
import { useState } from 'react';
import { useAct } from '@/components/actions';
import { History } from '@/components/history';
import { Quotes } from '@/components/quotes';
import { Hauls, Reservations } from '@/components/sales';
import { useOrg } from '@/lib/org';

type Tab = 'orders' | 'quotes' | 'purchase' | 'reserved' | 'hauls' | 'sale';

export default function Trade() {
  const { data, farm, allowed } = useOrg();
  const act = useAct();
  const [tab, setTab] = useState<Tab>('orders');
  if (!farm) return <p className="notice">Primero agregá un campo desde Hoy.</p>;
  if (!allowed('stock.read')) return <p className="notice">Tu rol no incluye compras ni ventas.</p>;
  const today = todayIn(farm.timezone);
  const { finance } = data;
  const orders = data.orders.filter((o) => o.farmId === farm.id);
  const partner = (id: string) => data.partners.find((p) => p.id === id)?.name ?? '';
  const item = (id: string) => data.items.find((i) => i.id === id);
  const canOrder = allowed('purchase.write') && data.items.length > 0;
  const canBill = allowed('finance.write') && finance !== null;
  const trips = finance?.unbilledGrain.filter((x) => x.farmId === farm.id) ?? [];
  const unbilled = finance?.unbilled.filter((x) => x.farmId === farm.id) ?? [];
  const tabs: [Tab, string][] = [
    ...(data.quotes ? ([['quotes', 'Cotizaciones']] as [Tab, string][]) : []),
    ['orders', 'Pedidos'],
    ...(finance ? ([['purchase', 'Facturas de compra']] as [Tab, string][]) : []),
    ['reserved', 'Reservas y contratos'],
    ['hauls', 'Viajes'],
    ...(finance ? ([['sale', 'Facturas de venta']] as [Tab, string][]) : []),
  ];
  const state = (b: Bill) => {
    if (toCents(b.credited) >= toCents(b.total)) return <span className="tag">Acreditada</span>;
    if (isPaid(b))
      return <span className="tag good">{b.direction === 'sale' ? 'Cobrada' : 'Pagada'}</span>;
    if (b.dueOn && b.dueOn < today) return <span className="tag bad">Vencida</span>;
    return b.dueOn ? <span className="tag">Vence el {formatDate(b.dueOn)}</span> : null;
  };
  const primary =
    data.partners.length === 0
      ? allowed('partner.write') && (
          <button className="primary" onClick={() => act('partner')}>
            Agregar proveedor o comprador
          </button>
        )
      : tab === 'quotes'
        ? canOrder && (
            <button className="primary" onClick={() => act('quote')}>
              Cargar cotización
            </button>
          )
        : tab === 'orders'
          ? canOrder && (
              <button className="primary" onClick={() => act('order')}>
                Cargar pedido
              </button>
            )
          : tab === 'reserved' || tab === 'hauls'
            ? allowed('sale.write') && (
                <button
                  className="primary"
                  onClick={() => act(tab === 'hauls' ? 'haulPlan' : 'saleReserve')}
                >
                  {tab === 'hauls' ? 'Programar viaje' : 'Reservar una venta'}
                </button>
              )
            : canBill && (
                <button className="primary" onClick={() => act('bill', { direction: tab })}>
                  Cargar factura
                </button>
              );
  const list = (direction: 'purchase' | 'sale') => {
    const bills = (finance?.bills ?? []).filter((b) => b.direction === direction);
    if (bills.length === 0)
      return (
        <div className="empty">
          <p>
            {direction === 'purchase'
              ? 'Acá van las facturas de tus proveedores, con su vencimiento y lo que falta pagar.'
              : 'Acá van las facturas que emitís, con su vencimiento y lo que falta cobrar.'}
          </p>
        </div>
      );
    return (
      <ul className="log wide">
        {bills.map((b) => (
          <li key={b.id}>
            <div>
              <h3>{partner(b.partnerId)}</h3>
              <p className="small soft">
                {b.number ? `${b.number}, ` : ''}
                {formatDate(b.issuedOn)}.{' '}
                {b.lines.map((l) => accountTitle(data.finance?.chart ?? [], l)).join(', ')}
              </p>
              <p className="num">
                <strong>{formatMoney(b.total, b.currency)}</strong>
                {!isPaid(b) && Number(b.paid) > 0 && (
                  <span className="soft small"> · quedan {formatMoney(owed(b), b.currency)}</span>
                )}
              </p>
              {toCents(b.credited) > 0n && (
                <p className="small soft num">
                  Con notas de crédito por {formatMoney(b.credited, b.currency)}
                </p>
              )}
              {state(b)}
            </div>
            {canBill && (
              <div className="row act">
                {!isPaid(b) && (
                  <button
                    className="plain"
                    onClick={() => act('payment', { direction, bill: b.id })}
                  >
                    {direction === 'sale' ? 'Registrar cobro' : 'Registrar pago'}
                  </button>
                )}
                {toCents(b.credited) < toCents(b.total) && (
                  <button className="plain" onClick={() => act('billCredit', { bill: b.id })}>
                    Nota de crédito
                  </button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    );
  };
  return (
    <>
      <div className="head">
        <div>
          <h1>Compras y ventas</h1>
          <p>Pedir, recibir, facturar y pagar son pasos separados.</p>
        </div>
        <div className="row">
          {data.partners.length > 0 && allowed('partner.write') && (
            <button onClick={() => act('partner')}>Agregar a la agenda</button>
          )}
          {primary}
        </div>
      </div>
      {tabs.length > 1 && (
        <div className="filters" role="group" aria-label="Qué mostrar">
          {tabs.map(([id, label]) => (
            <button key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>
      )}
      <h2 className="unseen">{tabs.find(([id]) => id === tab)?.[1]}</h2>
      {tab === 'orders' &&
        (orders.length === 0 ? (
          <div className="empty">
            <p>
              Cargá lo que pediste y, cuando llegue, lo recibís desde acá. También podés decirle al
              asistente «pedimos 100 rollos de alfalfa».
            </p>
          </div>
        ) : (
          <ul className="log wide">
            {orders.map((o) => (
              <li key={o.id}>
                <div className="stack" style={{ gap: 6 }}>
                  <div>
                    <h3>{partner(o.partnerId)}</h3>
                    <p className="small soft">
                      Pedido el {formatDate(o.orderedOn)}
                      {o.expectedOn && o.status === 'open'
                        ? `, llega el ${formatDate(o.expectedOn)}`
                        : ''}
                    </p>
                  </div>
                  {o.lines.map((l) => {
                    const i = item(l.itemId);
                    if (!i) return null;
                    const left = pendingOf(l);
                    return (
                      <div key={l.id} className="row">
                        <p className="num">
                          <strong>{formatQuantity(l.quantity, i.unit)}</strong> {i.name}
                          {l.unitPrice && (
                            <span className="soft"> a {formatMoney(l.unitPrice, o.currency)}</span>
                          )}
                          {left !== '0' && Number(l.received) > 0 && (
                            <span className="soft small">
                              {' '}
                              · faltan {formatQuantity(left, i.unit)}
                            </span>
                          )}
                        </p>
                        {o.status === 'open' && left !== '0' && allowed('stock.receive') && (
                          <button
                            className="plain"
                            onClick={() => act('orderReceive', { line: l.id })}
                          >
                            Recibir
                          </button>
                        )}
                      </div>
                    );
                  })}
                  <div className="row">
                    <span
                      className={
                        o.status === 'received'
                          ? 'tag good'
                          : o.status === 'open' && o.expectedOn && o.expectedOn < today
                            ? 'tag bad'
                            : 'tag'
                      }
                    >
                      {o.status === 'received'
                        ? 'Recibido'
                        : o.status === 'closed'
                          ? 'Cerrado sin completar'
                          : o.expectedOn && o.expectedOn < today
                            ? 'Entrega atrasada'
                            : 'Esperando entrega'}
                    </span>
                  </div>
                </div>
                <div className="row act">
                  {canBill && o.lines.some((l) => Number(l.billed) < Number(l.quantity)) && (
                    <button
                      className="plain"
                      onClick={() =>
                        act('bill', {
                          direction: 'purchase',
                          partner: o.partnerId,
                          order: o.id,
                          currency: o.currency,
                        })
                      }
                    >
                      Cargar su factura
                    </button>
                  )}
                  {o.status === 'open' && allowed('purchase.write') && (
                    <button className="plain" onClick={() => act('orderClose', { order: o.id })}>
                      Cerrar
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        ))}
      {tab === 'quotes' && <Quotes />}
      {tab === 'purchase' && list('purchase')}
      {tab === 'reserved' && <Reservations />}
      {tab === 'hauls' && <Hauls />}
      {tab === 'sale' && (
        <>
          {trips.length > 0 && (
            <section className="stack">
              <h2>Grano entregado sin liquidar</h2>
              <ul className="log wide">
                {trips.map((x) => (
                  <li key={x.eventId}>
                    <div>
                      <h3>
                        {data.items.find((i) => i.id === x.itemId)?.name}, {formatTons(x.kilos)}
                      </h3>
                      <p className="small soft">
                        {data.partners.find((p) => p.id === x.partnerId)?.name ??
                          'Sin comprador cargado'}
                        , {formatDate(x.occurredOn)}
                        {x.waybill && `, carta de porte ${x.waybill}`}
                      </p>
                    </div>
                    {canBill && data.partners.length > 0 && (
                      <div className="row act">
                        <button
                          className="plain"
                          onClick={() =>
                            act('bill', {
                              direction: 'sale',
                              load: x.eventId,
                              ...(x.partnerId ? { partner: x.partnerId } : {}),
                            })
                          }
                        >
                          Cargar su liquidación
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {unbilled.length > 0 && (
            <section className="stack">
              <h2>Salieron y falta la factura</h2>
              <ul className="log wide">
                {unbilled.map((x) => (
                  <li key={x.eventId}>
                    <div>
                      <h3>{formatHeads(x.heads, x.category)}</h3>
                      <p className="small soft">Salieron el {formatDate(x.occurredOn)}</p>
                    </div>
                    {canBill && data.partners.length > 0 && (
                      <div className="row act">
                        <button
                          className="plain"
                          onClick={() => act('bill', { direction: 'sale', exit: x.eventId })}
                        >
                          Cargar su factura
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {list('sale')}
        </>
      )}
      <section className="stack">
        <h2>Historia</h2>
        <History only={['purchase', 'bill', 'payment', 'credit', 'partner', 'sale', 'haul']} />
      </section>
    </>
  );
}
