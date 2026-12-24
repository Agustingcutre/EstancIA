'use client';
import { useRouter } from 'next/navigation';
import { createContext, useContext, useState, type ReactNode } from 'react';
import {
  guide,
  menuOption,
  specs,
  type ActionName,
  type FormSpec,
  type Go,
  type Values,
} from '@estancia/forms';
import { api } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { AddMenu, Guide } from './add';
import { Articles } from './articles';
import { CommandForm } from './command-form';
import { FormDialog, text } from './form';

export type { ActionName };
interface Doors {
  act: (name: ActionName, preset?: Values) => void;
  start: (id: string) => void;
  add: () => void;
  message: ReactNode;
}
const Context = createContext<Doors | null>(null);
const useDoors = () => {
  const doors = useContext(Context);
  if (!doors) throw new Error('Falta Actions alrededor');
  return doors;
};
/** Abre cualquier formulario desde cualquier pantalla: `act('transfer', { herd })`. */
export const useAct = () => useDoors().act;
/** Abre una opción del menú "Agregar". Si falta algo antes, guía paso a paso: `start('vaccinate')`. */
export const useStart = () => useDoors().start;
export const useAdd = () => useDoors().add;
/** Lo último que se registró, arriba de la pantalla. */
export const ActionMessage = () => useDoors().message;

export function Actions({ children }: { children: ReactNode }) {
  const org = useOrg();
  const router = useRouter();
  const [menu, setMenu] = useState(false);
  /** Lo que se quiere cargar, y el paso previo que se está completando. */
  const [goal, setGoal] = useState<string | null>(null);
  const [step, setStep] = useState<Go | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const missing = goal && org.farm ? guide(goal, org.data, org.farm) : [];
  const now: Go | null = step ?? (goal && missing.length === 0 ? menuOption(goal).go : null);

  const begin = (go: Go | null, id: string | null) => {
    setMessage(null);
    setMenu(false);
    setStep(go);
    setGoal(id);
  };
  const start = (id: string) => {
    const { go } = menuOption(id);
    if ('open' in go && go.open === 'document') {
      begin(null, null);
      router.push(`/o/${org.orgId}/documentos`);
    } else begin(null, id);
  };
  /** Cerrar un paso vuelve a la guía; cerrar lo que se quería cargar, termina. */
  const close = () => (step ? setStep(null) : setGoal(null));
  const done = (m: string) => {
    setMessage(m);
    close();
    window.scrollTo({ top: 0 });
  };

  const spec =
    now && 'act' in now
      ? (specs(org)[now.act] as (preset: Values) => FormSpec)(now.preset ?? {})
      : null;
  const naming = now && 'open' in now && (now.open === 'warehouse' || now.open === 'paddock');
  return (
    <Context
      value={{
        act: (act, preset = {}) => begin({ act, preset }, null),
        start,
        add: () => {
          begin(null, null);
          setMenu(true);
        },
        message: message && (
          <div className="notice good row between" role="status">
            <span>{message}</span>
            <button className="plain" onClick={() => setMessage(null)}>
              Cerrar
            </button>
          </div>
        ),
      }}
    >
      {children}
      {menu && <AddMenu onPick={start} onClose={() => setMenu(false)} />}
      {goal && !now && missing.length > 0 && (
        <Guide
          id={goal}
          steps={missing}
          onStep={(id) => setStep(menuOption(id).go)}
          onClose={() => setGoal(null)}
        />
      )}
      {spec && now && 'act' in now && (
        <CommandForm
          key={`${now.act} ${step ? '' : goal}`}
          spec={{ ...spec, initial: { ...spec.initial, ...now.preset } }}
          onClose={close}
          onDone={done}
        />
      )}
      {now && 'open' in now && now.open === 'items' && (
        <Articles kind={now.kind} onClose={close} onDone={done} />
      )}
      {naming && <Place kind={now.open} onClose={close} onDone={done} />}
    </Context>
  );
}

/** Depósitos y potreros: alcanza con el nombre. */
function Place({
  kind,
  onClose,
  onDone,
}: {
  kind: string;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { orgId, farm, refresh } = useOrg();
  const store = kind === 'warehouse';
  const title = store ? 'Agregar depósito' : 'Agregar potrero';
  return (
    <FormDialog
      key={kind}
      title={title}
      submit={title}
      onClose={onClose}
      onSubmit={async (d) => {
        const name = text(d, 'name');
        if (store) await api.createWarehouse(orgId, { farmId: farm!.id, name });
        else await api.createPaddock(orgId, { farmId: farm!.id, name, boundary: null });
        await refresh();
        onDone(`${store ? 'Depósito' : 'Potrero'} ${name} agregado.`);
      }}
    >
      <label>
        Nombre
        <span className="hint">
          {store
            ? 'Como lo llaman en el campo, por ejemplo Galpón norte'
            : 'El contorno se puede cargar después'}
        </span>
        <input name="name" required autoFocus maxLength={80} />
      </label>
    </FormDialog>
  );
}
