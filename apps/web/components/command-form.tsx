'use client';
import { useRef, useState } from 'react';
import { ApiError } from '@estancia/api-client';
import { commandBodySchema, type CommandResult } from '@estancia/domain';
import { api } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { FormDialog } from './form';

export type Values = Record<string, string>;
export interface Field {
  name: string;
  label: string;
  type?: 'text' | 'select' | 'integer' | 'decimal' | 'date' | 'checks' | 'check';
  options?: readonly { value: string; label: string }[];
  hint?: string | undefined;
  optional?: boolean;
  max?: string;
  min?: string;
  /** Va dentro del desplegable de datos opcionales. */
  more?: boolean;
  /** Ocupa media línea. */
  half?: boolean;
}
export interface FormSpec {
  title: string;
  submit: string;
  danger?: boolean;
  more?: string;
  intro?: string;
  initial: Values;
  /** Los campos dependen de lo ya elegido: nada se ofrece si no corresponde. */
  fields: (v: Values) => (Field | false | null | undefined)[];
  build: (v: Values) => { type: string; payload: object };
  /** Texto de éxito. Por defecto, el resumen que devolvió el servidor. */
  done?: (r: CommandResult) => string;
  /** Ante cierto error del servidor, habilita lo que falta y deja reintentar. */
  recover?: (code: string) => Values | null;
}

/** "1.234,50" y "1234.50" llegan igual a la API. */
export const decimal = (v = '') =>
  v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v.trim();
export const integer = (v = '') => Number(v.replace(/\./g, '') || NaN);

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
  const fields = spec.fields(values).filter((f): f is Field => Boolean(f));
  const first = (f: Field) =>
    f.type === 'select' && !f.optional ? (f.options?.[0]?.value ?? '') : '';
  // Si una elección cambia las opciones de otra, vale la primera disponible.
  const read = (f: Field) => {
    const v = values[f.name] ?? first(f);
    return f.type === 'select' && !f.options?.some((o) => o.value === v) ? first(f) : v;
  };
  const current: Values = {
    ...values,
    ...Object.fromEntries(fields.map((f) => [f.name, read(f)])),
  };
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
