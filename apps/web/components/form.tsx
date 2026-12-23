'use client';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { messageOf } from '@/lib/api';

/** Formulario en diálogo. Muestra el error donde se está trabajando y no deja enviar dos veces. */
export function FormDialog({
  title,
  submit,
  onSubmit,
  onClose,
  children,
  danger = false,
}: {
  title: string;
  submit: string;
  onSubmit: (data: FormData) => Promise<void>;
  onClose: () => void;
  children: ReactNode;
  danger?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    // showModal enfoca el primer control; acá lo primero que se completa es un texto.
    d?.querySelector<HTMLInputElement>('input:not([type=checkbox])')?.focus();
    return () => d?.close();
  }, []);
  const send = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      await onSubmit(data);
      onClose();
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  };
  return (
    <dialog ref={ref} aria-labelledby={id} onCancel={onClose}>
      <form onSubmit={(e) => void send(e)}>
        <h2 id={id}>{title}</h2>
        {children}
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        <div className="row">
          <button type="submit" className={danger ? 'danger' : 'primary'} disabled={busy}>
            {busy ? 'Guardando…' : submit}
          </button>
          <button type="button" className="plain" onClick={onClose}>
            Cancelar
          </button>
        </div>
      </form>
    </dialog>
  );
}

export const text = (d: FormData, name: string) => String(d.get(name) ?? '').trim();
/** "1.234,50" y "1234.50" llegan igual a la API. */
export const decimalText = (d: FormData, name: string) => {
  const v = text(d, name);
  return v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v;
};
