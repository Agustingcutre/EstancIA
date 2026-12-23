'use client';
import Link from 'next/link';
import { useState } from 'react';
import { FormDialog, text } from '@/components/form';
import { QuickActions } from '@/components/quick-actions';
import { StockList } from '@/components/stock-list';
import { api } from '@/lib/api';
import { useOrg } from '@/lib/org';

export default function Home() {
  const { farm, allowed, orgId, data, refresh, setFarm } = useOrg();
  const [adding, setAdding] = useState(false);
  const form = adding && (
    <FormDialog
      title="Agregar un campo"
      submit="Agregar campo"
      onClose={() => setAdding(false)}
      onSubmit={async (d) => {
        const { id } = await api.createFarm(orgId, {
          companyId: text(d, 'company'),
          name: text(d, 'name'),
        });
        await refresh();
        setFarm(id);
      }}
    >
      <label>
        Nombre
        <input name="name" required autoFocus maxLength={80} />
      </label>
      <label>
        Empresa
        <select name="company">
          {data.companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
    </FormDialog>
  );
  if (!farm)
    return (
      <>
        <h1>Empecemos por un campo</h1>
        {allowed('farm.create') ? (
          <div>
            <button className="primary" onClick={() => setAdding(true)}>
              Agregar un campo
            </button>
          </div>
        ) : (
          <p className="notice">
            Todavía no tenés campos asignados. Pedíselo a quien administra la organización.
          </p>
        )}
        {form}
      </>
    );
  return (
    <>
      <div className="row between">
        <h1>{farm.name}</h1>
        {allowed('farm.create') && (
          <button className="plain" onClick={() => setAdding(true)}>
            Agregar otro campo
          </button>
        )}
      </div>
      <QuickActions />
      <section className="stack">
        <div className="row between">
          <h2>Forraje disponible</h2>
          {allowed('stock.read') && <Link href={`/o/${orgId}/inventario`}>Ver movimientos</Link>}
        </div>
        <StockList />
      </section>
      {form}
    </>
  );
}
