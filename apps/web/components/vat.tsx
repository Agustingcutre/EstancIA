'use client';
import { Scroll } from '@/components/scroll';
import { useState } from 'react';
import {
  formatDate,
  formatMoney,
  monthName,
  perceptionName,
  PERCEPTIONS,
  sumMoney,
  WITHHOLDING_LABELS,
  negate,
  toCents,
  vatPosition,
  type Finance,
} from '@estancia/domain';
import { api, messageOf } from '@/lib/api';
import { downloadCsv } from '@/lib/csv';
import { useOrg } from '@/lib/org';

const HEADER = [
  'Fecha',
  'Tipo',
  'Comprobante',
  'Razón social',
  'CUIT',
  'Empresa',
  'Moneda',
  'Neto',
  'IVA',
  ...PERCEPTIONS.map((t) => `Percepción de ${WITHHOLDING_LABELS[t]}`),
  'Otros tributos',
  'Total',
];

/** Posición de IVA del mes, con lo ya facturado. */
export function Vat({ finance, month }: { finance: Finance; month: string }) {
  const { orgId } = useOrg();
  const [problem, setProblem] = useState<string | null>(null);
  const list = vatPosition(finance.vat, month, month, finance.taxes);
  const taxes = finance.taxes.filter((x) => x.month === month);
  const many = new Set(finance.vat.map((v) => v.companyId)).size > 1;
  const download = async () => {
    try {
      const bills = await api.taxBills(orgId, month);
      downloadCsv(`iva-${month}.csv`, [
        HEADER,
        ...bills.map((b) => [
          formatDate(b.issuedOn),
          `${b.kind === 'credit' ? 'Nota de crédito, ' : ''}${b.direction === 'sale' ? 'venta' : 'compra'}`,
          b.number ?? '',
          b.partner,
          b.taxId ?? '',
          b.company,
          b.currency,
          ...[
            b.net,
            b.vat,
            ...PERCEPTIONS.map((t) =>
              sumMoney(b.perceptions.filter((p) => p.tax === t).map((p) => p.amount)),
            ),
            sumMoney([b.other, ...b.perceptions.map((p) => negate(p.amount))]),
            b.total,
          ].map((v) => v.replace('.', ',')),
        ]),
      ]);
      setProblem(null);
    } catch (e) {
      setProblem(messageOf(e));
    }
  };
  return (
    <section className="stack">
      <div className="row between">
        <h2>IVA de {monthName(month)}</h2>
        {list.length > 0 && (
          <button onClick={() => void download()}>Descargar facturas del mes</button>
        )}
      </div>
      {list.length === 0 ? (
        <p className="soft">Sin facturas en ese mes.</p>
      ) : (
        list.map((x) => {
          const m = (v: string) => formatMoney(v, x.currency);
          const n = toCents(x.balance);
          return (
            <Scroll key={x.companyId + x.currency}>
              <table aria-label={`IVA de ${x.company}`}>
                <thead>
                  <tr>
                    <th>{many ? x.company : 'Alícuota'}</th>
                    <th className="n">Neto</th>
                    <th className="n">IVA</th>
                  </tr>
                </thead>
                <tbody>
                  {x.rows.map((r) => (
                    <tr key={r.direction + r.rate}>
                      <td>
                        {r.direction === 'sale' ? 'Ventas' : 'Compras'} al{' '}
                        {r.rate.replace('.', ',')} %
                      </td>
                      <td className="n">{m(r.net)}</td>
                      <td className="n">{m(r.vat)}</td>
                    </tr>
                  ))}
                  <tr>
                    <th scope="row">{n < 0n ? 'A favor' : 'A pagar'}</th>
                    <td />
                    <th className="n">{m(n < 0n ? negate(x.balance) : x.balance)}</th>
                  </tr>
                  {toCents(x.prepaid) !== 0n && (
                    <>
                      <tr>
                        <td>Percepciones y retenciones de IVA</td>
                        <td />
                        <td className="n">{m(negate(x.prepaid))}</td>
                      </tr>
                      <tr>
                        <th scope="row">
                          {toCents(x.net) < 0n ? 'Queda a favor' : 'Queda a pagar'}
                        </th>
                        <td />
                        <th className="n">{m(toCents(x.net) < 0n ? negate(x.net) : x.net)}</th>
                      </tr>
                    </>
                  )}
                </tbody>
              </table>
            </Scroll>
          );
        })
      )}
      {taxes.length > 0 && (
        <Scroll>
          <table aria-label="Percepciones y retenciones">
            <thead>
              <tr>
                <th>Percepciones y retenciones</th>
                <th className="n">Nos hicieron</th>
                <th className="n">Hicimos</th>
              </tr>
            </thead>
            <tbody>
              {[
                ...Map.groupBy(
                  taxes,
                  (x) =>
                    `${x.source === 'perception' ? 'Percepción' : 'Retención'} de ${perceptionName(x)}${many ? `, ${x.company}` : ''}|${x.currency}`,
                ),
              ].map(([key, rows]) => {
                const of = (suffered: boolean) =>
                  sumMoney(rows.filter((r) => r.suffered === suffered).map((r) => r.amount));
                const cell = (v: string) =>
                  toCents(v) === 0n ? '' : formatMoney(v, rows[0]!.currency);
                return (
                  <tr key={key}>
                    <td>{key.split('|')[0]}</td>
                    <td className="n">{cell(of(true))}</td>
                    <td className="n">{cell(of(false))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Scroll>
      )}
      {problem && (
        <p className="notice error" role="alert">
          {problem}
        </p>
      )}
      <p className="soft small">
        IVA de ventas menos IVA de compras, por fecha de factura. No es la declaración: faltan
        saldos anteriores, y los gastos sin factura no suman crédito. Revisalo con tu contador.
      </p>
    </section>
  );
}
