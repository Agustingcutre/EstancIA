'use client';
import { Scroll } from '@/components/scroll';
import { useState } from 'react';
import {
  accountTitle,
  addCosts,
  chartEntries,
  addDays,
  CROP_LABELS,
  CURRENCIES,
  EXPENSES,
  formatDate,
  formatMoney,
  INCOMES,
  isPaid,
  owed,
  penResult,
  relativeDay,
  sumMoney,
  todayIn,
  toCents,
  totalOwed,
  UNIT_LABELS,
  VALUATION_LABEL,
  type Cost,
  type Currency,
  type Direction,
} from '@estancia/domain';
import { Accounting } from '@/components/accounting';
import { useAct } from '@/components/actions';
import { History } from '@/components/history';
import { Closing, Credits, Cheques, Reconcile } from '@/components/treasury';
import { Vat } from '@/components/vat';
import { api, messageOf } from '@/lib/api';
import { downloadCsv } from '@/lib/csv';
import { useOrg } from '@/lib/org';

const both = (rows: readonly { currency: Currency; amount: string }[]) =>
  CURRENCIES.flatMap((c) => {
    const total = sumMoney(rows.filter((r) => r.currency === c).map((r) => r.amount));
    return toCents(total) === 0n ? [] : [formatMoney(total, c)];
  });
const costText = (c: Cost) =>
  CURRENCIES.filter((k) => toCents(c[k]) !== 0n)
    .map((k) => formatMoney(c[k], k))
    .join(' + ') || 'Sin importes';
const round = (v: number) => Math.round(v * 100) / 100;
const TABS = [
  ['summary', 'Resumen'],
  ['treasury', 'Cheques y saldos a favor'],
  ['books', 'Conciliación y cierre'],
  ['accounting', 'Contabilidad'],
] as const;
const MONTH = new Intl.DateTimeFormat('es-AR', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export default function Money() {
  const { orgId, data, farm, allowed } = useOrg();
  const act = useAct();
  const [month, setMonth] = useState<string | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('summary');
  const [problem, setProblem] = useState<string | null>(null);
  if (!farm) return <p className="notice">Primero agregá un campo desde Hoy.</p>;
  const { finance } = data;
  if (!finance)
    return (
      <p className="notice">
        Las finanzas las ve quien administra toda la organización, no un campo solo.
      </p>
    );
  const today = todayIn(farm.timezone);
  const write = allowed('finance.write');
  const partner = (id: string) => data.partners.find((p) => p.id === id)?.name ?? '';
  const months = [
    ...new Set([today.slice(0, 7), ...[...finance.results, ...finance.vat].map((r) => r.month)]),
  ]
    .sort()
    .reverse();
  const shown = month ?? months[0]!;
  const rows = finance.results.filter((r) => r.month === shown);
  const groups = (pool: typeof EXPENSES) =>
    [
      ...Map.groupBy(
        rows.filter((r) => pool.includes(r.account)),
        (r) => r.account,
      ),
    ].map(([a, list]) => ({
      name: accountTitle(finance.chart, { account: a }),
      totals: both(list),
    }));
  const due = finance.bills
    .filter((b) => !isPaid(b))
    .sort((a, b) => (a.dueOn ?? '9999').localeCompare(b.dueOn ?? '9999'));
  const soon = addDays(today, 30);
  const flow = (direction: Direction) =>
    totalOwed(
      finance.bills.filter((b) => b.dueOn && b.dueOn <= soon),
      direction,
    )
      .map((x) => formatMoney(x.amount, x.currency))
      .join(' y ') || formatMoney(0, 'ARS');
  const crops = data.crops.flatMap((c) => {
    const cost = finance.cropCosts.find((x) => x.cropId === c.id);
    if (!cost) return [];
    const total = addCosts(cost.works, cost.inputs, cost.bills);
    const sold = finance.results.filter((r) => r.cropId === c.id && INCOMES.includes(r.account));
    return [{ c, cost, total, sold }];
  });
  const pens = data.penLots.flatMap((l) => {
    const feed = finance.penCosts.find((p) => p.lotId === l.id)?.feed;
    if (!feed || (toCents(feed.ARS) === 0n && toCents(feed.USD) === 0n && feed.missing === 0))
      return [];
    const r = penResult(l, today);
    // Kilos ganados: días-animal por ganancia diaria. Con costos sin precio no se calcula.
    const gained = r.dailyGain && r.dailyGain > 0 ? r.dailyGain * l.headDays : null;
    const perKg =
      gained && feed.missing === 0
        ? CURRENCIES.filter((k) => toCents(feed[k]) !== 0n)
            .map((k) => formatMoney(round(Number(feed[k]) / gained), k))
            .join(' + ')
        : null;
    return [{ l, feed, perKg }];
  });
  /** Libro diario para el contador. Se arma acá, con lo mismo que devuelve la API. */
  const download = async () => {
    try {
      const journal = await api.journal(orgId);
      const amount = (v: string) => v.replace('.', ',');
      const chart = chartEntries(finance.chart);
      const entry = (l: (typeof journal)[number]) =>
        chart.find((e) => e.account === l.account && e.subaccountId === l.subaccountId)!;
      downloadCsv(`libro-diario-${today}.csv`, [
        ['Fecha', 'Asiento', 'Cuenta', 'Nombre de la cuenta', 'Detalle', 'Moneda', 'Debe', 'Haber'],
        ...journal.map((l) => [
          formatDate(l.occurredOn),
          l.summary,
          entry(l).number,
          entry(l).name,
          l.detail ?? '',
          l.currency,
          l.amount.startsWith('-') ? '' : amount(l.amount),
          l.amount.startsWith('-') ? amount(l.amount.slice(1)) : '',
        ]),
      ]);
      setProblem(null);
    } catch (e) {
      setProblem(messageOf(e));
    }
  };
  return (
    <>
      <div className="head">
        <div>
          <h1>Finanzas</h1>
          <p>De toda la organización, según lo cargado. No se conecta con bancos ni con ARCA.</p>
        </div>
        {write && tab === 'summary' && (
          <div className="row">
            <button onClick={() => act('accountOpen')}>Agregar cuenta</button>
            {finance.accounts.length > 0 && (
              <button className="primary" onClick={() => act('expense')}>
                Registrar gasto
              </button>
            )}
          </div>
        )}
      </div>
      <div className="filters" role="group" aria-label="Qué mostrar">
        {TABS.map(([id, label]) => (
          <button key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'treasury' && (
        <>
          <Cheques finance={finance} today={today} />
          <Credits finance={finance} />
        </>
      )}
      {tab === 'books' && (
        <>
          <Reconcile finance={finance} today={today} />
          <Closing finance={finance} today={today} />
        </>
      )}
      {tab === 'accounting' && <Accounting finance={finance} today={today} />}
      {tab === 'summary' && (
        <>
          {finance.accounts.length === 0 ? (
            <div className="empty">
              <p>
                Agregá una caja o un banco con su saldo, y desde ahí registrás pagos, cobros y
                gastos.
              </p>
            </div>
          ) : (
            <section className="stack">
              <div className="row between">
                <h2>Cajas y bancos</h2>
                {write && finance.accounts.length > 1 && (
                  <button className="plain" onClick={() => act('moneyTransfer')}>
                    Pasar entre cuentas
                  </button>
                )}
              </div>
              <div className="figures">
                {finance.accounts.map((a) => (
                  <div key={a.id}>
                    <p className="figure num">{formatMoney(a.balance, a.currency)}</p>
                    <p className="soft">{a.name}</p>
                  </div>
                ))}
              </div>
            </section>
          )}
          <div className="cols">
            <section className="stack">
              <h2>Por pagar y por cobrar</h2>
              {due.length === 0 ? (
                <div className="empty">
                  <p>No hay facturas pendientes. Se cargan desde Compras y ventas.</p>
                </div>
              ) : (
                <>
                  <p className="soft small num">
                    Hasta el {formatDate(soon)} vencen {flow('purchase')} por pagar y {flow('sale')}{' '}
                    por cobrar, contando lo atrasado.
                  </p>
                  <ul className="log wide">
                    {due.map((b) => (
                      <li key={b.id}>
                        <div>
                          <h3>{partner(b.partnerId)}</h3>
                          <p className="num">
                            <strong>{formatMoney(owed(b), b.currency)}</strong>{' '}
                            <span className="soft small">
                              {b.direction === 'sale' ? 'por cobrar' : 'por pagar'}
                            </span>
                          </p>
                          {b.dueOn && (
                            <span className={b.dueOn < today ? 'tag bad' : 'tag'}>
                              {b.dueOn < today ? 'Venció' : 'Vence'} {relativeDay(b.dueOn, today)}
                            </span>
                          )}
                        </div>
                        {write && (
                          <div className="row act">
                            <button
                              className="plain"
                              onClick={() => act('payment', { direction: b.direction, bill: b.id })}
                            >
                              {b.direction === 'sale' ? 'Registrar cobro' : 'Registrar pago'}
                            </button>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
            <section className="stack">
              <div className="row between">
                <h2>Ingresos y gastos</h2>
                <select
                  aria-label="Mes"
                  style={{ width: 'auto' }}
                  value={shown}
                  onChange={(e) => setMonth(e.target.value)}
                >
                  {months.map((m) => (
                    <option key={m} value={m}>
                      {MONTH.format(new Date(`${m}-01T00:00:00Z`))}
                    </option>
                  ))}
                </select>
              </div>
              {rows.length === 0 ? (
                <p className="soft">Sin facturas ni gastos en ese mes.</p>
              ) : (
                <table>
                  <tbody>
                    {(
                      [
                        ['Ingresos', INCOMES],
                        ['Gastos', EXPENSES],
                      ] as const
                    ).map(([title, pool]) =>
                      groups(pool).length === 0 ? null : (
                        <Block
                          key={title}
                          title={title}
                          groups={groups(pool)}
                          total={both(rows.filter((r) => pool.includes(r.account)))}
                        />
                      ),
                    )}
                  </tbody>
                </table>
              )}
              <p className="soft small">
                Cuenta facturas y gastos por su fecha, sin IVA. Lo pagado o cobrado puede ser otro
                mes.
              </p>
            </section>
          </div>
          <Vat finance={finance} month={shown} />
          {crops.length > 0 && (
            <section className="stack">
              <h2>Costo por cultivo</h2>
              <Scroll>
                <table>
                  <thead>
                    <tr>
                      <th>Cultivo</th>
                      <th className="n">Labores</th>
                      <th className="n">Insumos</th>
                      <th className="n">Facturas imputadas</th>
                      <th className="n">Por hectárea</th>
                      <th className="n">Vendido</th>
                    </tr>
                  </thead>
                  <tbody>
                    {crops.map(({ c, cost, total, sold }) => (
                      <tr key={c.id}>
                        <td>
                          {CROP_LABELS[c.crop]},{' '}
                          {data.paddocks.find((p) => p.id === c.paddockId)?.name}
                          {total.missing > 0 && (
                            <>
                              {' '}
                              <span className="tag warn">Parcial: hay insumos sin precio</span>
                            </>
                          )}
                        </td>
                        <td className="n">{costText(cost.works)}</td>
                        <td className="n">{costText(cost.inputs)}</td>
                        <td className="n">{costText(cost.bills)}</td>
                        <td className="n">
                          {CURRENCIES.filter((k) => toCents(total[k]) !== 0n)
                            .map((k) => formatMoney(round(Number(total[k]) / Number(c.areaHa)), k))
                            .join(' + ')}
                        </td>
                        <td className="n">{both(sold).join(' + ') || 'Sin ventas'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Scroll>
            </section>
          )}
          {pens.length > 0 && (
            <section className="stack">
              <h2>Costo de alimentación por encierre</h2>
              <Scroll>
                <table>
                  <thead>
                    <tr>
                      <th>Corral</th>
                      <th>Desde</th>
                      <th className="n">Alimento</th>
                      <th className="n">Por kilo ganado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pens.map(({ l, feed, perKg }) => (
                      <tr key={l.id}>
                        <td>{data.paddocks.find((p) => p.id === l.paddockId)?.name}</td>
                        <td className="num">{formatDate(l.startedOn)}</td>
                        <td className="n">
                          {costText(feed)}
                          {feed.missing > 0 && ' (parcial: falta algún precio)'}
                        </td>
                        <td className="n">
                          {perKg ?? (l.status === 'open' ? 'Al cerrar el encierre' : 'Sin datos')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Scroll>
            </section>
          )}
          <div className="cols">
            <section className="stack">
              <h2>Costo de los insumos</h2>
              {finance.itemCosts.length === 0 ? (
                <p className="soft">Aparece cuando cargás compras con precio.</p>
              ) : (
                <table>
                  <tbody>
                    {finance.itemCosts.map((x) => {
                      const item = data.items.find((i) => i.id === x.itemId);
                      return (
                        item && (
                          <tr key={x.itemId}>
                            <td>
                              {item.name}
                              {x.incomplete && (
                                <span className="soft small"> · hay entradas sin precio</span>
                              )}
                            </td>
                            <td className="n">
                              {formatMoney(round(Number(x.unitCost)), x.currency)} por{' '}
                              {UNIT_LABELS[item.unit].one}
                            </td>
                          </tr>
                        )
                      );
                    })}
                  </tbody>
                </table>
              )}
              <p className="soft small">
                {VALUATION_LABEL} de las compras, sin IVA. Confirmá el método con tu contador.
              </p>
            </section>
            <section className="stack">
              <h2>Dólar y libro diario</h2>
              <p>
                {finance.rate
                  ? `${formatMoney(finance.rate.arsPerUsd, 'ARS')} por dólar el ${formatDate(finance.rate.on)}, según ${finance.rate.source}.`
                  : 'No hay ninguna cotización cargada.'}
              </p>
              <div className="row">
                {write && <button onClick={() => act('rate')}>Cargar cotización</button>}
                <button onClick={() => void download()}>Descargar libro diario</button>
              </div>
              {problem && (
                <p className="notice error" role="alert">
                  {problem}
                </p>
              )}
            </section>
          </div>
        </>
      )}
      <section className="stack">
        <h2>Historia</h2>
        <History
          only={
            tab === 'summary'
              ? ['bill', 'payment', 'expense', 'money', 'account', 'fx', 'tax']
              : tab === 'treasury'
                ? ['cheque', 'credit', 'payment']
                : tab === 'books'
                  ? ['bank', 'period']
                  : ['chart', 'journal']
          }
        />
      </section>
    </>
  );
}

function Block({
  title,
  groups,
  total,
}: {
  title: string;
  groups: { name: string; totals: string[] }[];
  total: string[];
}) {
  return (
    <>
      <tr>
        <th scope="row">{title}</th>
        <th className="n">{total.join(' y ')}</th>
      </tr>
      {groups.map((g) => (
        <tr key={g.name}>
          <td>{g.name}</td>
          <td className="n">{g.totals.join(' y ')}</td>
        </tr>
      ))}
    </>
  );
}
