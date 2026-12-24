import { randomUUID } from 'expo-crypto';
import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { ZodError } from 'zod';
import { addDays, commandBodySchema, formatDate, isWholeUnit, todayIn } from '@estancia/domain';
import {
  decimal,
  describe,
  resolve,
  specs,
  type ActionName,
  type Field as FieldSpec,
  type FormSpec,
  type Values,
} from '@estancia/forms';
import { useSession } from './session';
import { Button, Choice, Field, Notice, s, Title } from './ui';

/** "5/1/27" o "05/01/2027". Una fecha imposible no se corrige: queda vacía y se pide de nuevo. */
export function parseDate(text: string): string | null {
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(text.trim());
  if (!m) return null;
  const iso = `${m[3]!.length === 2 ? '20' : ''}${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  const date = new Date(`${iso}T12:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null;
}

function DateField({
  spec,
  today,
  value,
  onChange,
}: {
  spec: FieldSpec;
  today: string;
  value: string;
  onChange: (iso: string) => void;
}) {
  const [text, setText] = useState(value ? formatDate(value) : '');
  const quick = (
    spec.max
      ? [
          ['Hoy', 0],
          ['Ayer', -1],
          ['Anteayer', -2],
        ]
      : [
          ['Hoy', 0],
          ['Mañana', 1],
          ['En una semana', 7],
        ]
  ) as [string, number][];
  return (
    <View style={{ gap: 8 }}>
      <Field
        label={spec.label}
        value={text}
        placeholder="día/mes/año"
        inputMode="text"
        hint={spec.hint}
        onChangeText={(t) => {
          setText(t);
          onChange(parseDate(t) ?? (t.trim() ? 'invalid' : ''));
        }}
      />
      <View style={[s.row, { gap: 8 }]}>
        {quick.map(([name, n]) => {
          const day = addDays(today, n);
          return (
            <Button
              key={name}
              title={name}
              selected={value === day}
              onPress={() => {
                setText(formatDate(day));
                onChange(day);
              }}
            />
          );
        })}
      </View>
    </View>
  );
}

/** Cualquier operación, con las mismas reglas que la web. Se guarda en el teléfono y se envía sola. */
export function Form({
  name,
  preset,
  onClose,
}: {
  name: ActionName;
  preset: Values;
  onClose: (message?: string) => void;
}) {
  const { view, farm, enqueue } = useSession();
  const data = view.snapshot!;
  const today = todayIn(farm!.timezone);
  const spec = (specs({ data, farm, newId: randomUUID })[name] as (p: Values) => FormSpec)(preset);
  const [values, setValues] = useState<Values>({ ...spec.initial, ...preset });
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { fields, current } = resolve(spec, values);
  const set = (key: string, value: string) => {
    setError(null);
    setValues((v) => ({ ...v, [key]: value }));
  };
  const firstEmpty = fields.find(
    (f) => !current[f.name] && !f.more && !f.optional && f.type !== 'select' && f.type !== 'checks',
  );
  const [focus] = useState(firstEmpty?.name);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      for (const f of fields) {
        const v = current[f.name];
        if (f.type === 'date' && v === 'invalid')
          throw new Error(`${f.label}: escribila como día/mes/año, por ejemplo 05/01/2027`);
        if (!v && !f.optional && f.type !== 'check')
          throw new Error(
            f.type === 'select' ? `${f.label}: no hay opciones disponibles` : `Falta ${f.label}`,
          );
        if (f.type === 'date' && v && ((f.max && v > f.max) || (f.min && v < f.min)))
          throw new Error(
            f.max && v > f.max
              ? `${f.label}: no puede ser una fecha futura`
              : `${f.label}: esa fecha ya pasó`,
          );
      }
      const item = data.items.find((i) => i.id === current.item);
      if (item && isWholeUnit(item.unit) && Number(decimal(current.quantity)) % 1 !== 0)
        throw new Error(`${item.name} se cuenta en unidades enteras`);
      await enqueue(commandBodySchema.parse(spec.build(current)), describe(spec, current));
      onClose('Guardado en el teléfono. Se registra cuando el servidor lo confirma.');
    } catch (e) {
      setError(
        e instanceof ZodError ? (e.issues[0]?.message ?? 'Revisá los datos') : (e as Error).message,
      );
      setBusy(false);
    }
  };

  const control = (f: FieldSpec) => {
    const value = current[f.name] ?? '';
    const options = f.options?.map((o) => ({ id: o.value, name: o.label })) ?? [];
    if (f.type === 'select')
      return (
        <Choice
          key={f.name}
          label={f.label}
          hint={f.hint}
          value={value}
          options={f.optional ? [{ id: '', name: 'Sin elegir' }, ...options] : options}
          onChange={(v) => set(f.name, v)}
        />
      );
    if (f.type === 'checks') {
      const on = value.split(',').filter(Boolean);
      return (
        <View key={f.name} style={{ gap: 6 }} role="group" aria-label={f.label}>
          <Text style={s.label}>{f.label}</Text>
          <View style={[s.row, { gap: 8 }]}>
            {options.map((o) => (
              <Button
                key={o.id}
                title={o.name}
                selected={on.includes(o.id)}
                onPress={() =>
                  set(
                    f.name,
                    (on.includes(o.id) ? on.filter((x) => x !== o.id) : [...on, o.id]).join(','),
                  )
                }
              />
            ))}
          </View>
        </View>
      );
    }
    if (f.type === 'check')
      return (
        <Button
          key={f.name}
          title={f.label}
          selected={value === '1'}
          onPress={() => set(f.name, value === '1' ? '' : '1')}
        />
      );
    if (f.type === 'date')
      return (
        <DateField
          key={f.name}
          spec={f}
          today={today}
          value={value}
          onChange={(v) => set(f.name, v)}
        />
      );
    return (
      <Field
        key={f.name}
        label={f.label}
        hint={f.hint}
        value={value}
        maxLength={300}
        inputMode={f.type === 'integer' ? 'numeric' : f.type === 'decimal' ? 'decimal' : 'text'}
        autoFocus={f.name === focus}
        onChangeText={(v) => set(f.name, v)}
      />
    );
  };
  const extra = fields.filter((f) => f.more);
  return (
    <ScrollView
      contentContainerStyle={{ padding: 20, gap: 22, paddingBottom: 40 }}
      keyboardShouldPersistTaps="handled"
    >
      <Title>{spec.title}</Title>
      {spec.intro && <Text style={[s.body, { marginTop: -12 }]}>{spec.intro}</Text>}
      {fields.filter((f) => !f.more).map(control)}
      {extra.length > 0 &&
        (more ? (
          extra.map(control)
        ) : (
          <View style={{ alignItems: 'flex-start' }}>
            <Button plain title={spec.more ?? 'Agregar una nota'} onPress={() => setMore(true)} />
          </View>
        ))}
      {error && <Notice tone="error">{error}</Notice>}
      <View style={{ gap: 10 }}>
        <Button primary disabled={busy} title={spec.submit} onPress={() => void save()} />
        <Button plain title="Cancelar" onPress={() => onClose()} />
      </View>
    </ScrollView>
  );
}
