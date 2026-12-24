'use client';
import { Scroll } from '@/components/scroll';
import { useState } from 'react';
import {
  chartEntries,
  CURRENCIES,
  CURRENCY_LABELS,
  formatDate,
  formatMoney,
  ledgerOf,
  monthName,
  negate,
  sumMoney,
  toCents,
  trialBalance,
  type Currency,
  type Finance,
  type JournalLine,
  type TrialRow,
} from '@estancia/domain';
import { useAct } from '@/components/actions';
import { api, messageOf } from '@/lib/api';
import { downloadCsv } from '@/lib/csv';
import { useOrg } from '@/lib/org';

/** El mayor se abre debajo de una tabla larga: se lo trae a la vista. */
const reveal = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'nearest' });
const plain = (v: string) => v.replace('.', ',');
const same = (a: Pick<TrialRow, 'account' | 'subaccountId'>, b: typeof a) =>
  a.account === b.account && a.subaccountId === b.subaccountId;
const keyOf = (e: Pick<TrialRow, 'account' | 'subaccountId'>) =>
  e.subaccountId ? `${e.account}:${e.subaccountId}` : e.account;

/** Balance de sumas y saldos, mayor de cada cuenta y plan de cuentas. */
export function Accounting({ finance, today }: { finance: Finance; today: string }) {
  const { orgId, allowed } = useOrg();
  const act = useAct();
  const write = allowed('finance.write');
  const now = today.slice(0, 7);
  const [from, setFrom] = useState(`${now.slice(0, 4)}-01`);
  const [to, setTo] = useState(now);
  const [currency, setCurrency] = useState<Currency>('ARS');
  const [chosen, setChosen] = useState<TrialRow | null>(null);
  const [journal, setJournal] = useState<JournalLine[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const months = [...new Set([now, `${now.slice(0, 4)}-01`, ...finance.books.map((b) => b.month)])]
    .sort()
    .reverse();
  const used = CURRENCIES.filter((c) => finance.books.some((b) => b.currency === c));
  const shown = used.includes(currency) ? currency : (used[0] ?? 'ARS');
  const rows = trialBalance(finance, from, to).filter((r) => r.currency === shown);
  const m = (v: string) => (toCents(v) === 0n ? '' : formatMoney(v, shown));
  const sum = (pick: (r: TrialRow) => string) => sumMoney(rows.map(pick));
  const entries = chartEntries(finance.chart);
  const row = chosen && rows.find((r) => same(r, chosen));
  const ledger = row && journal ? ledgerOf(journal, row, from, to) : null;

  const open = async (r: TrialRow) => {
    setChosen(r);
    setJournal(null);
    try {
      setJournal(await api.journal(orgId));
      setProblem(null);
    } catch (e) {
      setProblem(messageOf(e));
    }
  };
  const period = from === to ? monthName(from) : `${monthName(from)} a ${monthName(to)}`;
  const download = () =>
    downloadCsv(`sumas-y-saldos-${from}-${to}.csv`, [
      ['Número', 'Cuenta', 'Moneda', 'Saldo anterior', 'Debe', 'Haber', 'Saldo'],
      ...trialBalance(finance, from, to).map((r) => [
        r.number,
        r.name,
        r.currency,
        ...[r.before, r.debit, r.credit, r.balance].map(plain),
      ]),
    ]);
  return (
    <>
      <section className="stack">
        <div className="row between">
          <h2>Sumas y saldos</h2>
          <div className="row">
            {rows.length > 0 && <button onClick={download}>Descargar</button>}
            {write && (
              <button className="primary" onClick={() => act('journalEntry')}>
                Cargar asiento
              </button>
            )}
          </div>
        </div>
        <div className="row">
          {(
            [
              ['Desde', from, setFrom],
              ['Hasta', to, setTo],
            ] as const
          ).map(([label, value, set]) => (
            <select
              key={label}
              aria-label={label}
              style={{ width: 'auto' }}
              value={value}
              onChange={(e) => {
                set(e.target.value);
                if (label === 'Desde' && e.target.value > to) setTo(e.target.value);
                if (label === 'Hasta' && e.target.value < from) setFrom(e.target.value);
              }}
            >
              {months.map((x) => (
                <option key={x} value={x}>
                  {label} {monthName(x)}
                </option>
              ))}
            </select>
          ))}
          {used.length > 1 && (
            <select
              aria-label="Moneda"
              style={{ width: 'auto' }}
              value={shown}
              onChange={(e) => setCurrency(e.target.value as Currency)}
            >
              {used.map((c) => (
                <option key={c} value={c}>
                  {CURRENCY_LABELS[c]}
                </option>
              ))}
            </select>
          )}
        </div>
        {rows.length === 0 ? (
          <div className="empty">
            <p>Sin asientos en ese período. Facturas, pagos y gastos se asientan solos.</p>
          </div>
        ) : (
          <Scroll>
            <table aria-label="Sumas y saldos">
              <thead>
                <tr>
                  <th>Cuenta</th>
                  <th className="n">Saldo anterior</th>
                  <th className="n">Debe</th>
                  <th className="n">Haber</th>
                  <th className="n">Saldo</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={keyOf(r)}>
                    <td>
                      <button
                        className="plain cell"
                        aria-expanded={Boolean(row && same(r, row))}
                        onClick={() => (row && same(r, row) ? setChosen(null) : void open(r))}
                      >
                        <span className="num">{r.number}</span> {r.name}
                      </button>
                    </td>
                    <td className="n">{m(r.before)}</td>
                    <td className="n">{m(r.debit)}</td>
                    <td className="n">{m(r.credit)}</td>
                    <td className="n">{m(r.balance)}</td>
                  </tr>
                ))}
                <tr>
                  <th scope="row">Total</th>
                  <th className="n">
                    {formatMoney(
                      sum((r) => r.before),
                      shown,
                    )}
                  </th>
                  <th className="n">
                    {formatMoney(
                      sum((r) => r.debit),
                      shown,
                    )}
                  </th>
                  <th className="n">
                    {formatMoney(
                      sum((r) => r.credit),
                      shown,
                    )}
                  </th>
                  <th className="n">
                    {formatMoney(
                      sum((r) => r.balance),
                      shown,
                    )}
                  </th>
                </tr>
              </tbody>
            </table>
          </Scroll>
        )}
        <p className="soft small">
          Un saldo negativo es acreedor. Una anulación suma a los dos lados. Las cuentas de ingresos
          y gastos no se cierran solas a fin de año. Revisalo con tu contador.
        </p>
        {problem && (
          <p className="notice error" role="alert">
            {problem}
          </p>
        )}
      </section>
      {row && ledger && (
        <section className="stack" ref={reveal}>
          <div className="row between">
            <h2>
              Mayor de {row.name}, {period}
            </h2>
            <button className="plain" onClick={() => setChosen(null)}>
              Cerrar
            </button>
          </div>
          <Scroll>
            <table aria-label={`Mayor de ${row.name}`}>
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Asiento</th>
                  <th className="n">Debe</th>
                  <th className="n">Haber</th>
                  <th className="n">Saldo</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td />
                  <td className="soft">Saldo anterior</td>
                  <td />
                  <td />
                  <td className="n">{formatMoney(ledger.before, shown)}</td>
                </tr>
                {ledger.lines.map((l, i) => {
                  const credit = l.amount.startsWith('-');
                  return (
                    <tr key={i}>
                      <td className="num">{formatDate(l.occurredOn)}</td>
                      <td>{l.summary}</td>
                      <td className="n">{credit ? '' : formatMoney(l.amount, shown)}</td>
                      <td className="n">{credit ? formatMoney(negate(l.amount), shown) : ''}</td>
                      <td className="n">{formatMoney(l.balance, shown)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Scroll>
        </section>
      )}
      <section className="stack">
        <div className="row between">
          <h2>Plan de cuentas</h2>
          {write && <button onClick={() => act('chartAdd')}>Agregar subcuenta</button>}
        </div>
        <p className="soft">
          Poné los números y nombres que usa tu contador. Las subcuentas dividen ingresos y gastos.
        </p>
        <Scroll>
          <table className="mid" aria-label="Plan de cuentas">
            <tbody>
              {entries
                .filter((e) => e.active)
                .map((e) => (
                  <tr key={keyOf(e)}>
                    <td className="num">{e.number}</td>
                    <td>{e.name}</td>
                    <td className="n">
                      {write && (
                        <>
                          <button
                            className="plain"
                            aria-label={`Cambiar ${e.name}`}
                            onClick={() => act('chartName', { entry: keyOf(e) })}
                          >
                            Cambiar
                          </button>
                          {e.subaccountId && (
                            <button
                              className="plain"
                              aria-label={`Dar de baja ${e.name}`}
                              onClick={() => act('chartClose', { entry: keyOf(e) })}
                            >
                              Dar de baja
                            </button>
                          )}
                        </>
                      )}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </Scroll>
      </section>
    </>
  );
}
