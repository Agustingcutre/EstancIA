'use client';
import { useEffect, useId, useState } from 'react';
import {
  addMonths,
  CHEQUE_STATE_LABELS,
  formatDate,
  formatMoney,
  inPlay,
  isPaid,
  monthName,
  negate,
  relativeDay,
  sumMoney,
  toCents,
  type Cheque,
  type Finance,
  type PendingLine,
} from '@estancia/domain';
import { decimal } from '@estancia/forms';
import { api, messageOf } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { useSend } from '@/lib/send';
import { useAct } from './actions';

type Props = { finance: Finance; today: string };

/** Lo que hay para depositar y lo que hay que cubrir. */
export function Cheques({ finance, today }: Props) {
  const { data, allowed } = useOrg();
  const act = useAct();
  const write = allowed('finance.write');
  const partner = (id: string | null) => data.partners.find((p) => p.id === id)?.name ?? '';
  const open = finance.cheques.filter(inPlay);
  const row = (c: Cheque) => (
    <li key={c.id}>
      <div>
        <h3>
          {c.kind === 'own' ? 'A' : 'De'} {partner(c.partnerId)}
        </h3>
        <p className="num">
          <strong>{formatMoney(c.amount, c.currency)}</strong>{' '}
          <span className="soft small">
            N.º {c.number}, {c.bank}
          </span>
        </p>
        <span className={c.dueOn < today ? 'tag bad' : c.dueOn === today ? 'tag warn' : 'tag'}>
          Para el {formatDate(c.dueOn)}, {relativeDay(c.dueOn, today)}
        </span>
      </div>
      {write && (
        <div className="row act">
          {c.dueOn <= today && (
            <button
              className="plain"
              onClick={() =>
                act('cheque', { cheque: c.id, to: c.kind === 'own' ? 'cleared' : 'deposited' })
              }
            >
              {c.kind === 'own' ? 'Se debitó' : 'Se depositó'}
            </button>
          )}
          <button className="plain" onClick={() => act('cheque', { cheque: c.id, to: 'rejected' })}>
            Lo rechazaron
          </button>
        </div>
      )}
    </li>
  );
  const group = (title: string, kind: Cheque['kind'], empty: string) => {
    const list = open.filter((c) => c.kind === kind);
    const totals = [...Map.groupBy(list, (c) => c.currency)].map(([k, l]) =>
      formatMoney(sumMoney(l.map((c) => c.amount)), k),
    );
    return (
      <section className="stack">
        <h2>{title}</h2>
        {list.length === 0 ? (
          <div className="empty">
            <p>{empty}</p>
          </div>
        ) : (
          <>
            <p className="soft small num">En total, {totals.join(' y ')}.</p>
            <ul className="log wide">{list.map(row)}</ul>
          </>
        )}
      </section>
    );
  };
  const done = finance.cheques.filter((c) => !inPlay(c));
  return (
    <>
      <div className="cols">
        {group(
          'En cartera',
          'third',
          'Cuando un cliente paga con cheque, queda acá hasta que lo depositás o lo entregás.',
        )}
        {group(
          'Nuestros, sin debitar',
          'own',
          'Cuando pagás con un cheque, queda acá hasta que el banco lo debita.',
        )}
      </div>
      {done.length > 0 && (
        <section className="stack">
          <h2>Ya resueltos</h2>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Cheque</th>
                  <th>De o para</th>
                  <th>Estado</th>
                  <th className="n">Importe</th>
                </tr>
              </thead>
              <tbody>
                {done.map((c) => (
                  <tr key={c.id}>
                    <td className="num">
                      {c.number}, {c.bank}
                    </td>
                    <td>{partner(c.partnerId)}</td>
                    <td>
                      {CHEQUE_STATE_LABELS[c.state]}
                      {c.endorsedTo && `: ${partner(c.endorsedTo)}`}, {formatDate(c.since)}
                      {(c.state === 'deposited' || c.state === 'endorsed') && write && (
                        <>
                          {' '}
                          <button
                            className="plain"
                            onClick={() => act('cheque', { cheque: c.id, to: 'rejected' })}
                          >
                            Lo rechazaron
                          </button>
                        </>
                      )}
                    </td>
                    <td className="n">{formatMoney(c.amount, c.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}

export function Credits({ finance }: { finance: Finance }) {
  const { data, allowed } = useOrg();
  const act = useAct();
  const write = allowed('finance.write');
  const due = finance.withheldDue.filter((x) => toCents(x.amount) > 0n);
  return (
    <>
      <section className="stack">
        <div className="row between">
          <h2>Anticipos y saldos a favor</h2>
          {write && data.partners.length > 0 && (
            <div className="row">
              <button onClick={() => act('advance', { direction: 'purchase' })}>
                Anticipo a proveedor
              </button>
              <button onClick={() => act('advance', { direction: 'sale' })}>
                Anticipo de cliente
              </button>
            </div>
          )}
        </div>
        {finance.credits.length === 0 ? (
          <div className="empty">
            <p>
              Acá queda lo entregado o recibido antes de la factura, y lo que sobra de una nota de
              crédito.
            </p>
          </div>
        ) : (
          <ul className="log wide">
            {finance.credits.map((c) => {
              const ours = c.direction === 'purchase';
              const bill = finance.bills.find(
                (b) =>
                  b.partnerId === c.partnerId &&
                  b.direction === c.direction &&
                  b.currency === c.currency &&
                  !isPaid(b),
              );
              return (
                <li key={c.id}>
                  <div>
                    <h3>{data.partners.find((p) => p.id === c.partnerId)?.name}</h3>
                    <p className="num">
                      <strong>{formatMoney(c.left, c.currency)}</strong>{' '}
                      <span className="soft small">
                        {ours ? 'a favor nuestro' : 'a favor del cliente'}
                      </span>
                    </p>
                    <p className="soft small">
                      {c.source === 'note' ? 'Nota de crédito' : 'Anticipo'} del{' '}
                      {formatDate(c.occurredOn)}
                    </p>
                  </div>
                  {write && (
                    <div className="row act">
                      {bill && (
                        <button
                          className="plain"
                          onClick={() =>
                            act('payment', {
                              direction: c.direction,
                              how: 'credit',
                              credit: c.id,
                              bill: bill.id,
                            })
                          }
                        >
                          Aplicar a una factura
                        </button>
                      )}
                      <button
                        className="plain"
                        onClick={() => act('creditRefund', { credit: c.id })}
                      >
                        {ours ? 'Nos lo devolvieron' : 'Se lo devolvimos'}
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <section className="stack">
        <div className="row between">
          <h2>Retenciones por depositar</h2>
          {write && finance.accounts.length > 0 && (
            <button onClick={() => act('taxPay')}>Registrar pago al fisco</button>
          )}
        </div>
        <p className="num">
          {due.length === 0
            ? 'No hay retenciones pendientes.'
            : due.map((x) => formatMoney(x.amount, x.currency)).join(' y ')}
        </p>
        <p className="soft small">
          Son las que le hiciste a un proveedor al pagarle. EstancIA no las calcula ni las presenta:
          el importe y el certificado salen de tu contador.
        </p>
      </section>
    </>
  );
}

/** Marca contra el extracto, una cuenta por vez. */
export function Reconcile({ finance, today }: Props) {
  const { orgId, data, allowed } = useOrg();
  const send = useSend();
  const [busy, setBusy] = useState(false);
  const id = useId();
  const [accountId, setAccount] = useState(
    (finance.accounts.find((a) => a.kind === 'bank') ?? finance.accounts[0])?.id ?? '',
  );
  const [until, setUntil] = useState(today);
  const [balance, setBalance] = useState('');
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  const [list, setList] = useState<{ start: string; lines: PendingLine[] } | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const account = finance.accounts.find((a) => a.id === accountId);
  useEffect(() => {
    if (!accountId) return;
    let current = true;
    api.pending(orgId, accountId).then(
      (r) => {
        if (!current) return;
        setList(r);
        setMarked(new Set());
      },
      (e) => current && setMessage({ ok: false, text: messageOf(e) }),
    );
    return () => {
      current = false;
    };
  }, [orgId, accountId, data.revision]);
  if (!account)
    return (
      <div className="empty">
        <p>Para conciliar, primero agregá una cuenta desde Resumen.</p>
      </div>
    );
  const m = (v: string) => formatMoney(v, account.currency);
  const lines = (list?.lines ?? []).filter((l) => l.occurredOn <= until);
  const chosen = lines.filter((l) => marked.has(l.id));
  const reached = sumMoney([list?.start ?? '0', ...chosen.map((l) => l.amount)]);
  const said = decimal(balance);
  const valid = /^-?\d{1,12}(\.\d{1,2})?$/.test(said);
  const off = valid ? sumMoney([said, negate(reached)]) : null;
  const toggle = (key: string) =>
    setMarked((now) => {
      const next = new Set(now);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const save = async () => {
    setBusy(true);
    try {
      const { summary } = await send({
        type: 'bank.reconcile',
        payload: { accountId, until, balance: said, lineIds: chosen.map((l) => l.id) },
      });
      setMessage({ ok: true, text: summary });
      setBalance('');
    } catch (e) {
      setMessage({ ok: false, text: messageOf(e) });
    }
    setBusy(false);
  };
  return (
    <section className="stack">
      <h2>Conciliar con el extracto</h2>
      <p>
        Marcá lo que figura en el extracto del banco. Se guarda cuando la cuenta da igual al
        centavo.
      </p>
      <div className="row" style={{ alignItems: 'end' }}>
        <div>
          <label htmlFor={`${id}a`}>Cuenta</label>
          <select id={`${id}a`} value={accountId} onChange={(e) => setAccount(e.target.value)}>
            {finance.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}d`}>Fecha del extracto</label>
          <input
            id={`${id}d`}
            type="date"
            value={until}
            max={today}
            onChange={(e) => setUntil(e.target.value || today)}
          />
        </div>
        <div>
          <label htmlFor={`${id}b`}>Saldo del extracto</label>
          <input
            id={`${id}b`}
            inputMode="decimal"
            autoComplete="off"
            value={balance}
            onChange={(e) => setBalance(e.target.value)}
          />
        </div>
      </div>
      <p className="soft small">
        {account.reconciledOn
          ? `Conciliada hasta el ${formatDate(account.reconciledOn)}, en ${m(list?.start ?? '0')}.`
          : 'Todavía no se concilió ninguna vez: marcá también el saldo inicial.'}
      </p>
      {message && (
        <p
          className={message.ok ? 'notice good' : 'notice error'}
          role={message.ok ? 'status' : 'alert'}
        >
          {message.text}
        </p>
      )}
      {list && lines.length === 0 ? (
        <div className="empty">
          <p>No queda nada por conciliar en {account.name} hasta esa fecha.</p>
        </div>
      ) : (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>
                  <input
                    type="checkbox"
                    aria-label="Marcar todo"
                    checked={lines.length > 0 && chosen.length === lines.length}
                    onChange={(e) =>
                      setMarked(new Set(e.target.checked ? lines.map((l) => l.id) : []))
                    }
                  />
                </th>
                <th>Fecha</th>
                <th>Movimiento</th>
                <th className="n">Importe</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.id}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`${l.summary}, ${m(l.amount)}`}
                      checked={marked.has(l.id)}
                      onChange={() => toggle(l.id)}
                    />
                  </td>
                  <td className="num">{formatDate(l.occurredOn)}</td>
                  <td>{l.summary}</td>
                  <td className="n">{m(l.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="row between">
        <p className="num" aria-live="polite">
          Lo marcado da <strong>{m(reached)}</strong>
          {off !== null &&
            (toCents(off) === 0n
              ? '. Coincide con el extracto.'
              : `. Diferencia con el extracto: ${m(off)}.`)}
        </p>
        {allowed('finance.write') && (
          <button
            className="primary"
            disabled={busy || off === null || toCents(off) !== 0n || !list}
            onClick={() => void save()}
          >
            Guardar conciliación
          </button>
        )}
      </div>
    </section>
  );
}

export function Closing({ finance, today }: Props) {
  const { allowed } = useOrg();
  const act = useAct();
  const last = addMonths(today.slice(0, 7), -1);
  const { closedThrough: closed } = finance;
  return (
    <section className="stack">
      <h2>Cierre de meses</h2>
      <p>
        {closed
          ? `Los libros están cerrados hasta ${monthName(closed)}.`
          : 'Todavía no se cerró ningún mes.'}{' '}
        Un mes cerrado no cambia más: ni facturas, ni pagos, ni anulaciones. No reemplaza el cierre
        de tu contador.
      </p>
      {allowed('finance.write') && (!closed || closed < last) && (
        <div className="row">
          <button onClick={() => act('periodClose')}>Cerrar meses</button>
        </div>
      )}
    </section>
  );
}
