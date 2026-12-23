'use client';
import { Brand, Gate } from '@/components/brand';
import { useState } from 'react';
import { ApiError } from '@estancia/api-client';
import { api, messageOf } from '@/lib/api';

export default function Invitation() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const accept = async () => {
    setBusy(true);
    try {
      const { id } = await api.acceptInvitation(window.location.hash.slice(1));
      sessionStorage.removeItem('volver');
      window.location.assign(`/o/${id}`);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        sessionStorage.setItem('volver', `/invitacion${window.location.hash}`);
        window.location.assign('/ingresar');
        return;
      }
      setError(messageOf(e));
      setBusy(false);
    }
  };
  return (
    <Gate>
      <div className="stack">
        <Brand />
        <h1>Te invitaron a un equipo</h1>
        <p>Ingresá con el mismo correo al que llegó la invitación.</p>
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        <button className="primary" disabled={busy} onClick={() => void accept()}>
          Aceptar invitación
        </button>
      </div>
    </Gate>
  );
}
