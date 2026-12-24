'use client';
import { useRef, useState } from 'react';
import {
  articleKey,
  CATALOG_KINDS,
  createItemSchema,
  ITEM_KIND_LABELS,
  searchArticles,
  UNIT_LABELS,
  UNITS_BY_KIND,
  type CreateItem,
  type ItemKind,
} from '@estancia/domain';
import { api } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { FormDialog, text } from './form';

/** Artículos con nombre definido: se tildan de la lista. Escribir uno propio es la excepción. */
export function Articles({
  kind: first,
  onClose,
  onDone,
}: {
  kind?: ItemKind | undefined;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { orgId, data, refresh } = useOrg();
  const [kind, setKind] = useState<ItemKind | ''>(first ?? '');
  const [search, setSearch] = useState('');
  const [chosen, setChosen] = useState<CreateItem[]>([]);
  const [own, setOwn] = useState(false);
  // Un identificador por contenido: reintentar después de un corte no duplica.
  const attempt = useRef<{ id: string; body: string } | null>(null);
  const mine = new Set(data.items.map((i) => articleKey(i.name)));
  const found = searchArticles(search, kind || null);
  const groups = [...new Set(found.map((a) => a.group))];
  const manual = kind || 'forage';

  const save = async (items: CreateItem[]) => {
    if (items.length === 0) throw new Error('Tildá al menos un artículo de la lista.');
    const body = JSON.stringify(items);
    if (attempt.current?.body !== body) attempt.current = { id: crypto.randomUUID(), body };
    const r = await api.command(orgId, {
      commandId: attempt.current.id,
      channel: 'web',
      command: { type: 'item.add', payload: { items } },
    });
    await refresh();
    onDone(`${r.summary}.`);
  };
  const kinds = (
    <label>
      Tipo
      <select value={own ? manual : kind} onChange={(e) => setKind(e.target.value as ItemKind)}>
        {!own && <option value="">Todos</option>}
        {CATALOG_KINDS.map((k) => (
          <option key={k} value={k}>
            {ITEM_KIND_LABELS[k]}
          </option>
        ))}
      </select>
    </label>
  );
  if (own)
    return (
      <FormDialog
        key="own"
        title="Agregar uno que no está en la lista"
        submit="Agregar artículo"
        onClose={onClose}
        onSubmit={(d) =>
          save([
            createItemSchema.parse({ kind: manual, name: text(d, 'name'), unit: text(d, 'unit') }),
          ])
        }
      >
        {kinds}
        <label>
          Nombre
          <span className="hint">Escribilo como figura en el envase o la factura</span>
          <input name="name" required maxLength={80} defaultValue={search} />
        </label>
        <label>
          Se cuenta en
          <select name="unit" key={manual}>
            {UNITS_BY_KIND[manual].map((u) => (
              <option key={u} value={u}>
                {UNIT_LABELS[u].many}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="plain" onClick={() => setOwn(false)}>
          Volver a la lista
        </button>
      </FormDialog>
    );
  return (
    <FormDialog
      key="list"
      title="Agregar artículos"
      submit={
        chosen.length > 1
          ? `Agregar ${chosen.length} artículos`
          : chosen.length === 1
            ? 'Agregar 1 artículo'
            : 'Agregar'
      }
      onClose={onClose}
      onSubmit={() => save(chosen)}
    >
      <div className="pair">
        <label>
          Buscar
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Carbunclo, alfalfa, gasoil"
            // Enter en el buscador no guarda: todavía se está eligiendo.
            onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
          />
        </label>
        {kinds}
      </div>
      <div className="picker" tabIndex={0} role="group" aria-label="Lista de artículos">
        {groups.map((g) => (
          <fieldset key={g}>
            <legend className="label">{g}</legend>
            {found
              .filter((a) => a.group === g)
              .map((a) => {
                const had = mine.has(articleKey(a.name));
                return (
                  <label key={a.name} className="check">
                    <input
                      type="checkbox"
                      aria-label={a.name}
                      disabled={had}
                      checked={had || chosen.some((c) => c.name === a.name)}
                      onChange={(e) =>
                        setChosen(
                          e.target.checked
                            ? [
                                ...chosen,
                                { kind: a.kind as CreateItem['kind'], name: a.name, unit: a.unit },
                              ]
                            : chosen.filter((c) => c.name !== a.name),
                        )
                      }
                    />
                    <span>
                      {a.name}{' '}
                      <span className="soft small">
                        {had ? 'ya lo tenés' : UNIT_LABELS[a.unit].many}
                      </span>
                    </span>
                  </label>
                );
              })}
          </fieldset>
        ))}
        {found.length === 0 && <p className="soft">No hay ninguno con ese nombre en la lista.</p>}
      </div>
      {chosen.length > 0 && (
        <p className="small">Elegidos: {chosen.map((c) => c.name).join(', ')}.</p>
      )}
      <button type="button" className="plain" onClick={() => setOwn(true)}>
        No está en la lista
      </button>
    </FormDialog>
  );
}
