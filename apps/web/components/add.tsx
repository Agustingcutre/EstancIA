'use client';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { CaretRight, CheckCircle, Circle } from '@phosphor-icons/react';
import { menuFor, menuOption, type GuideStep } from '@estancia/forms';
import { useOrg } from '@/lib/org';

function Sheet({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog ref={ref} aria-labelledby={id} onCancel={onClose}>
      <div className="sheet">
        <div className="row between">
          <h2 id={id}>{title}</h2>
          <button className="plain" onClick={onClose}>
            Cerrar
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

/** Todo lo que se puede cargar, en un solo lugar y con las palabras del campo. */
export function AddMenu({
  onPick,
  onClose,
}: {
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const { data } = useOrg();
  const [search, setSearch] = useState('');
  const groups = menuFor(data, search);
  return (
    <Sheet title="¿Qué querés cargar?" onClose={onClose}>
      <label>
        <span className="sr">Buscar</span>
        <input
          type="search"
          value={search}
          placeholder="Buscar: vacuna, gasto, rollos, lluvia"
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      <div className="menu">
        {groups.map((g) => (
          <section key={g.group}>
            <h3>{g.group}</h3>
            <ul>
              {g.options.map((o) => (
                <li key={o.id}>
                  <button className="plain" onClick={() => onPick(o.id)}>
                    {o.label}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      {groups.length === 0 && (
        <p className="soft">
          No encontré eso entre lo que podés cargar. Probá con otra palabra o decíselo al asistente.
        </p>
      )}
    </Sheet>
  );
}

/** Lo que falta antes de poder cargar algo, en orden y con un solo botón: el que sigue. */
export function Guide({
  id,
  steps,
  onStep,
  onClose,
}: {
  id: string;
  steps: GuideStep[];
  onStep: (id: string) => void;
  onClose: () => void;
}) {
  const next = steps.find((s) => !s.done)!;
  const option = menuOption(id);
  return (
    <Sheet title={option.label} onClose={onClose}>
      <p>La primera vez hace falta tener esto cargado. Vamos de a uno y no se repite.</p>
      <ol className="steps">
        {steps.map((s) => (
          <li key={s.label} className={s.done ? 'soft' : undefined}>
            {s.done ? (
              <CheckCircle size={22} weight="fill" aria-label="Listo" />
            ) : (
              <Circle size={22} aria-label="Falta" />
            )}
            <span>{s.label}</span>
            {s === next && next.by && (
              <button className="primary" onClick={() => onStep(next.by!)}>
                Cargar <CaretRight size={16} weight="bold" aria-hidden />
              </button>
            )}
          </li>
        ))}
      </ol>
      {!next.by && (
        <p className="notice">
          Este paso no lo podés hacer con tu rol. Pedíselo a quien administra la organización y
          después seguí desde acá.
        </p>
      )}
    </Sheet>
  );
}
