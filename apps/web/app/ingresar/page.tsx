'use client';
import { Brand, Gate } from '@/components/brand';
import { useEffect, useState, type FormEvent } from 'react';
import { api, messageOf, signIn } from '@/lib/api';

export default function SignIn() {
  const [mode, setMode] = useState<'loading' | 'dev' | 'pending' | 'down'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.capabilities().then(
      (c) => setMode(c.devLogin ? 'dev' : 'pending'),
      () => setMode('down'),
    );
  }, []);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get('email'));
    setBusy(true);
    setError(null);
    try {
      await signIn(email);
      window.location.assign(sessionStorage.getItem('volver') ?? '/');
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  };
  return (
    <Gate>
      <div className="stack">
        <Brand />
        <h1>Ingresar</h1>
        {mode === 'loading' && (
          <p className="soft" role="status">
            Conectando…
          </p>
        )}
        {mode === 'down' && (
          <p className="notice error" role="alert">
            El servidor no responde. Probá en un momento.
          </p>
        )}
        {mode === 'pending' && (
          <p className="notice warn">
            El ingreso con contraseña está pendiente: falta conectar la cuenta de Supabase.
          </p>
        )}
        {mode === 'dev' && (
          <form className="stack" onSubmit={(e) => void submit(e)}>
            <p className="notice warn">
              Ambiente de desarrollo: se ingresa solo con el correo, sin contraseña.
            </p>
            <label>
              Correo
              <input name="email" type="email" required autoFocus autoComplete="email" />
            </label>
            {error && (
              <p className="notice error" role="alert">
                {error}
              </p>
            )}
            <button className="primary" disabled={busy}>
              {busy ? 'Ingresando…' : 'Ingresar'}
            </button>
          </form>
        )}
      </div>
    </Gate>
  );
}
