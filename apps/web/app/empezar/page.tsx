'use client';
import { Brand, Gate } from '@/components/brand';
import { useState, type FormEvent } from 'react';
import { api, messageOf } from '@/lib/api';

export default function Onboarding() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const d = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const { id } = await api.createOrganization({
        name: String(d.get('name')),
        companyName: String(d.get('company')),
      });
      window.location.assign(`/o/${id}`);
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  };
  return (
    <Gate>
      <form className="stack" onSubmit={(e) => void submit(e)}>
        <Brand />
        <h1>Armá tu organización</h1>
        <p>Dos datos y entrás. Los campos y el equipo se agregan después.</p>
        <label>
          Organización
          <span className="hint">El nombre con el que se conocen, por ejemplo Familia Pérez</span>
          <input name="name" required minLength={2} maxLength={80} autoFocus />
        </label>
        <label>
          Empresa<span className="hint">La razón social</span>
          <input name="company" required minLength={2} maxLength={80} />
        </label>
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        <button className="primary" disabled={busy}>
          {busy ? 'Creando…' : 'Crear organización'}
        </button>
      </form>
    </Gate>
  );
}
