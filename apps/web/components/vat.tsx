'use client';
import { useState } from 'react';
import {
  formatDate,
  formatMoney,
  monthName,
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
  'Otros tributos',
  'Total',
];

/** Posición de IVA del mes, con lo ya facturado. */
export function Vat({ finance, month }: { finance: Finance; month: string }) {
  const { orgId } = useOrg();
  const [problem, setProblem] = useState<string | null>(null);
  const list = vatPosition(finance.vat, month);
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
          ...[b.net, b.vat, b.other, b.total].map((v) => v.replace('.', ',')),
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
            <div key={x.companyId + x.currency} className="scroll">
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
                </tbody>
              </table>
            </div>
          );
        })
      )}
      {problem && (
        <p className="notice error" role="alert">
          {problem}
        </p>
      )}
      <p className="soft small">
        IVA de ventas menos IVA de compras, por fecha de factura. No es la declaración: faltan
        saldos anteriores, retenciones y percepciones, y los gastos sin factura no suman crédito.
        Revisalo con tu contador.
      </p>
    </section>
  );
}
