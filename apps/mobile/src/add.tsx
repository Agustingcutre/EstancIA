import { randomUUID } from 'expo-crypto';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import {
  articleKey,
  CATALOG_KINDS,
  commandBodySchema,
  ITEM_KIND_LABELS,
  searchArticles,
  UNIT_LABELS,
  UNITS_BY_KIND,
  type CreateItem,
  type ItemKind,
  type Unit,
} from '@estancia/domain';
import { menuFor, menuOption, type GuideStep } from '@estancia/forms';
import { useSession } from './session';
import { Button, Choice, color, Field, font, Heading, Notice, s, Title } from './ui';

const Start = createContext<(id: string) => void>(() => {});
export const StartProvider = Start.Provider;
/** Abre una opción del menú "Agregar". Si falta algo antes, guía paso a paso: `start('vaccinate')`. */
export const useStart = () => useContext(Start);

const Page = ({ children }: { children: ReactNode }) => (
  <ScrollView
    contentContainerStyle={{ padding: 20, gap: 20, paddingBottom: 48 }}
    keyboardShouldPersistTaps="handled"
  >
    {children}
  </ScrollView>
);

/** Todo lo que se puede cargar, en un solo lugar y con las palabras del campo. */
export function AddScreen({
  onPick,
  onClose,
}: {
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const { view } = useSession();
  const [search, setSearch] = useState('');
  const groups = menuFor(view.snapshot!, search);
  return (
    <Page>
      <Title>¿Qué querés cargar?</Title>
      <Field
        label="Buscar"
        value={search}
        placeholder="Vacuna, gasto, rollos, lluvia"
        onChangeText={setSearch}
      />
      {groups.length === 0 && (
        <Text style={s.body}>
          No encontré eso entre lo que podés cargar. Probá con otra palabra o decíselo al asistente.
        </Text>
      )}
      {groups.map((g) => (
        <View key={g.group}>
          <Heading>{g.group}</Heading>
          {g.options.map((o) => (
            <Pressable key={o.id} role="button" style={s.line} onPress={() => onPick(o.id)}>
              <Text style={[s.body, { color: color.brand, fontFamily: font.medium }]}>
                {o.label}
              </Text>
            </Pressable>
          ))}
        </View>
      ))}
      <Button plain title="Cerrar" onPress={onClose} />
    </Page>
  );
}

/** Lo que falta antes de poder cargar algo, en orden y con un solo botón: el que sigue. */
export function GuideScreen({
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
  const { view } = useSession();
  const next = steps.find((x) => !x.done)!;
  return (
    <Page>
      <Title>{menuOption(id).label}</Title>
      <Text style={s.body}>
        La primera vez hace falta tener esto cargado. Vamos de a uno y no se repite.
      </Text>
      <View>
        {steps.map((x) => (
          <View key={x.label} style={[s.line, { gap: 10 }]}>
            <Text style={x.done ? s.soft : s.label}>{`${x.done ? 'Listo: ' : ''}${x.label}`}</Text>
            {x === next && x.by && <Button primary title="Cargar" onPress={() => onStep(x.by!)} />}
          </View>
        ))}
      </View>
      {!next.by && (
        <Notice>
          Este paso no lo podés hacer con tu rol. Pedíselo a quien administra la organización.
        </Notice>
      )}
      {view.queue.some((q) => q.status === 'pending') && (
        <Notice>Lo que cargaste sin señal figura acá recién cuando se envía.</Notice>
      )}
      <Button plain title="Cerrar" onPress={onClose} />
    </Page>
  );
}

/** Artículos con nombre definido: se eligen de la lista. Escribir uno propio es la excepción. */
export function ArticlesScreen({
  kind: first,
  onClose,
}: {
  kind?: ItemKind | undefined;
  onClose: (message?: string) => void;
}) {
  const { view, enqueue } = useSession();
  const [kind, setKind] = useState<ItemKind>(first ?? 'forage');
  const [search, setSearch] = useState('');
  const [chosen, setChosen] = useState<CreateItem[]>([]);
  const [own, setOwn] = useState(false);
  const [unit, setUnit] = useState<Unit>(UNITS_BY_KIND[first ?? 'forage'][0]!);
  const [error, setError] = useState<string | null>(null);
  const mine = new Set(view.snapshot!.items.map((i) => articleKey(i.name)));
  const found = searchArticles(search, kind);

  const save = async (items: CreateItem[]) => {
    setError(null);
    const command = commandBodySchema.safeParse({
      type: 'item.add',
      payload: { items: items.map((i) => ({ ...i, id: randomUUID() })) },
    });
    if (!command.success) return setError(command.error.issues[0]?.message ?? 'Revisá los datos');
    try {
      await enqueue(command.data, `Artículos: ${items.map((i) => i.name).join(', ')}`);
      onClose('Guardado en el teléfono. Se registra cuando el servidor lo confirma.');
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Page>
      <Title>Agregar artículos</Title>
      <Choice
        label="Tipo"
        value={kind}
        options={CATALOG_KINDS.map((k) => ({ id: k, name: ITEM_KIND_LABELS[k] }))}
        onChange={(k) => {
          setKind(k as ItemKind);
          setUnit(UNITS_BY_KIND[k as ItemKind][0]!);
        }}
      />
      <Field
        label={own ? 'Nombre, como figura en el envase' : 'Buscar'}
        value={search}
        maxLength={80}
        onChangeText={setSearch}
      />
      {own ? (
        <Choice
          label="Se cuenta en"
          value={unit}
          options={UNITS_BY_KIND[kind].map((u) => ({ id: u, name: UNIT_LABELS[u].many }))}
          onChange={(u) => setUnit(u as Unit)}
        />
      ) : (
        [...new Set(found.map((a) => a.group))].map((g) => (
          <View key={g}>
            <Heading>{g}</Heading>
            {found
              .filter((a) => a.group === g)
              .map((a) => {
                const had = mine.has(articleKey(a.name));
                const on = chosen.some((c) => c.name === a.name);
                return (
                  <Pressable
                    key={a.name}
                    role="checkbox"
                    aria-checked={had || on}
                    aria-label={a.name}
                    disabled={had}
                    style={[s.line, s.between]}
                    onPress={() =>
                      setChosen(
                        on
                          ? chosen.filter((c) => c.name !== a.name)
                          : [
                              ...chosen,
                              { kind: a.kind as CreateItem['kind'], name: a.name, unit: a.unit },
                            ],
                      )
                    }
                  >
                    <Text style={[on ? s.label : s.body, { flex: 1 }]}>{a.name}</Text>
                    <Text style={on ? [s.label, { color: color.brand }] : s.soft}>
                      {had ? 'Ya lo tenés' : on ? 'Elegido' : UNIT_LABELS[a.unit].many}
                    </Text>
                  </Pressable>
                );
              })}
          </View>
        ))
      )}
      {!own && found.length === 0 && (
        <Text style={s.body}>No hay ninguno con ese nombre en la lista.</Text>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      <Button
        primary
        disabled={own ? search.trim().length < 2 : chosen.length === 0}
        title={
          own || chosen.length <= 1 ? 'Agregar artículo' : `Agregar ${chosen.length} artículos`
        }
        onPress={() =>
          void save(
            own ? [{ kind: kind as CreateItem['kind'], name: search.trim(), unit }] : chosen,
          )
        }
      />
      <Button
        plain
        title={own ? 'Volver a la lista' : 'No está en la lista'}
        onPress={() => setOwn(!own)}
      />
      <Button plain title="Cancelar" onPress={() => onClose()} />
    </Page>
  );
}

/** Depósitos y potreros: alcanza con el nombre. Los crea el servidor, así que hace falta señal. */
export function PlaceScreen({
  kind,
  onClose,
}: {
  kind: 'warehouse' | 'paddock';
  onClose: (message?: string) => void;
}) {
  const { api, saved, farm, sync } = useSession();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const store = kind === 'warehouse';
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const input = { farmId: farm!.id, name: name.trim() };
      if (store) await api.createWarehouse(saved!.orgId!, input);
      else await api.createPaddock(saved!.orgId!, { ...input, boundary: null });
      await sync();
      onClose(`${store ? 'Depósito' : 'Potrero'} ${input.name} agregado.`);
    } catch (e) {
      setError(`${(e as Error).message}. Para esto hace falta señal.`);
      setBusy(false);
    }
  };
  return (
    <Page>
      <Title>{store ? 'Agregar depósito' : 'Agregar potrero'}</Title>
      <Field
        label="Nombre"
        value={name}
        maxLength={80}
        hint={
          store
            ? 'Como lo llaman en el campo, por ejemplo Galpón norte'
            : 'El contorno se carga después, desde la web'
        }
        onChangeText={setName}
      />
      {error && <Notice tone="error">{error}</Notice>}
      <Button
        primary
        disabled={busy || name.trim().length < 2}
        title={store ? 'Agregar depósito' : 'Agregar potrero'}
        onPress={() => void save()}
      />
      <Button plain title="Cancelar" onPress={() => onClose()} />
    </Page>
  );
}
