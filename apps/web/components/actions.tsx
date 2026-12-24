'use client';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { specs, type ActionName, type FormSpec, type Values } from '@estancia/forms';
import { useOrg } from '@/lib/org';
import { CommandForm } from './command-form';

export type { ActionName };
const Context = createContext<((name: ActionName, preset?: Values) => void) | null>(null);
/** Abre cualquier formulario desde cualquier pantalla: `act('transfer', { herd })`. */
export function useAct() {
  const act = useContext(Context);
  if (!act) throw new Error('useAct fuera de Actions');
  return act;
}

export function Actions({ children }: { children: ReactNode }) {
  const org = useOrg();
  const [open, setOpen] = useState<{ name: ActionName; preset: Values } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const build = open && (specs(org)[open.name] as (preset: Values) => FormSpec);
  const spec = build && build(open.preset);
  return (
    <Context
      value={(name, preset = {}) => {
        setMessage(null);
        setOpen({ name, preset });
      }}
    >
      {message && (
        <div className="notice good row between" role="status">
          <span>{message}</span>
          <button className="plain" onClick={() => setMessage(null)}>
            Cerrar
          </button>
        </div>
      )}
      {children}
      {spec && (
        <CommandForm
          key={open.name}
          spec={{ ...spec, initial: { ...spec.initial, ...open.preset } }}
          onClose={() => setOpen(null)}
          onDone={(m) => {
            setMessage(m);
            window.scrollTo({ top: 0 });
          }}
        />
      )}
    </Context>
  );
}
