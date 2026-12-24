'use client';
import { useRef, useState } from 'react';
import { ApiError } from '@estancia/api-client';
import { commandBodySchema } from '@estancia/domain';
import { resolve, type Field, type FormSpec, type Values } from '@estancia/forms';
import { api } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { FormDialog } from './form';

/** Formulario de cualquier operación. Todos terminan en la misma puerta de escritura. */
export function CommandForm({
  spec,
  onClose,
  onDone,
}: {
  spec: FormSpec;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { orgId, refresh } = useOrg();
  const [values, setValues] = useState<Values>(spec.initial);
  // Un identificador por contenido: reintentar después de un corte no duplica.
  const attempt = useRef<{ id: string; body: string } | null>(null);
  const { fields, current } = resolve(spec, values);
  const set = (name: string, value: string) => setValues((v) => ({ ...v, [name]: value }));

  const submit = async () => {
    const command = commandBodySchema.parse(spec.build(current));
    const body = JSON.stringify(command);
    if (attempt.current?.body !== body) attempt.current = { id: crypto.randomUUID(), body };
    try {
      const r = await api.command(orgId, {
        commandId: attempt.current.id,
        channel: 'web',
        command,
      });
      await refresh();
      onDone(spec.done ? spec.done(r) : `Registrado. ${r.summary}.`);
    } catch (error) {
      const more = error instanceof ApiError ? spec.recover?.(error.code) : null;
      if (more) setValues((v) => ({ ...v, ...more }));
      throw error;
    }
  };

  const control = (f: Field) => {
    if (f.type === 'checks')
      return (
        <fieldset key={f.name}>
          <legend className="label">{f.label}</legend>
          <div className="checks">
            {f.options?.map((o) => {
              const on = current[f.name]!.split(',').filter(Boolean);
              return (
                <label key={o.value} className="check">
                  <input
                    type="checkbox"
                    checked={on.includes(o.value)}
                    onChange={(e) =>
                      set(
                        f.name,
                        (e.target.checked
                          ? [...on, o.value]
                          : on.filter((x) => x !== o.value)
                        ).join(','),
                      )
                    }
                  />
                  {o.label}
                </label>
              );
            })}
          </div>
        </fieldset>
      );
    if (f.type === 'check')
      return (
        <label key={f.name} className="check">
          <input
            type="checkbox"
            checked={current[f.name] === '1'}
            onChange={(e) => set(f.name, e.target.checked ? '1' : '')}
          />
          {f.label}
        </label>
      );
    return (
      <label key={f.name}>
        {f.label}
        {f.type === 'select' ? (
          <select value={current[f.name]} onChange={(e) => set(f.name, e.target.value)}>
            {f.optional && <option value="">Sin elegir</option>}
            {f.options?.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        ) : (
          <input
            type={f.type === 'date' ? 'date' : 'text'}
            inputMode={f.type === 'integer' ? 'numeric' : f.type === 'decimal' ? 'decimal' : 'text'}
            autoComplete="off"
            required={!f.optional}
            max={f.max}
            min={f.min}
            maxLength={f.type === 'date' ? undefined : 300}
            value={current[f.name]}
            onChange={(e) => set(f.name, e.target.value)}
          />
        )}
        {f.hint && <span className="hint">{f.hint}</span>}
      </label>
    );
  };
  const layout = (list: Field[]) => {
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const [a, b] = [list[i]!, list[i + 1]];
      if (a.half && b?.half) {
        out.push(
          <div key={a.name} className="pair">
            {control(a)}
            {control(b)}
          </div>,
        );
        i++;
      } else out.push(control(a));
    }
    return out;
  };
  const more = fields.filter((f) => f.more);
  return (
    <FormDialog
      title={spec.title}
      submit={spec.submit}
      danger={spec.danger ?? false}
      onSubmit={submit}
      onClose={onClose}
    >
      {spec.intro && <p className="soft">{spec.intro}</p>}
      {layout(fields.filter((f) => !f.more))}
      {more.length > 0 && (
        <details>
          <summary>{spec.more ?? 'Agregar una nota'}</summary>
          <div className="stack">{layout(more)}</div>
        </details>
      )}
    </FormDialog>
  );
}
