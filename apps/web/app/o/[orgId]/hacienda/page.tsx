'use client';
import { Scroll } from '@/components/scroll';
import Link from 'next/link';
import { useState } from 'react';
import {
  CATEGORIES,
  CATEGORY_LABELS,
  dailyGain,
  formatDate,
  formatHeads,
  type Herd,
} from '@estancia/domain';
import { useAct, useStart, type ActionName } from '@/components/actions';
import { History } from '@/components/history';
import { useOrg } from '@/lib/org';

export default function Livestock() {
  const { data, farm, allowed, orgId } = useOrg();
  const act = useAct();
  const start = useStart();
  const [tab, setTab] = useState<'herds' | 'weights' | 'animals' | 'history'>('herds');
  if (!farm) return <p className="notice">Primero agregá un campo desde Hoy.</p>;
  if (!allowed('cattle.read')) return <p className="notice">Tu rol no incluye la hacienda.</p>;
  const herds = data.herds.filter((h) => h.farmId === farm.id);
  const cattle = data.cattle.filter((c) => c.farmId === farm.id);
  const paddocks = data.paddocks.filter((p) => p.farmId === farm.id);
  const animals = data.animals.filter((a) => a.farmId === farm.id);
  const weights = data.weights.filter((w) => w.farmId === farm.id);
  const total = cattle.reduce((n, c) => n + c.heads, 0);
  const tag = (id: string | null) => {
    const a = animals.find((x) => x.id === id);
    return a ? (a.visualTag ?? a.eid) : null;
  };
  const ready = herds.length > 0 && paddocks.length > 0;
  const has = cattle.length > 0;
  const button = (name: ActionName, label: string, primary = false) => (
    <button key={name} className={primary ? 'primary' : ''} onClick={() => act(name)}>
      {label}
    </button>
  );
  return (
    <>
      <div className="head">
        <div>
          <h1>Hacienda</h1>
          {has && (
            <p className="num">
              {total.toLocaleString('es-AR')} cabezas en {herds.length}{' '}
              {herds.length === 1 ? 'rodeo' : 'rodeos'}.
            </p>
          )}
        </div>
        <div className="row">
          {has && allowed('cattle.move') && button('transfer', 'Trasladar', true)}
          {herds.length > 0 && allowed('cattle.write') && (
            <button className={has ? undefined : 'primary'} onClick={() => start('enter')}>
              Entrada
            </button>
          )}
          {has && allowed('cattle.write') && button('exit', 'Salida')}
          {allowed('herd.write') && button('herd', 'Crear rodeo', herds.length === 0)}
          {has && (
            <Link className="button" href={`/o/${orgId}/manga`}>
              Manga
            </Link>
          )}
          {ready && allowed('cattle.write') && allowed('weight.write') && (
            <Link className="button" href={`/o/${orgId}/importar`}>
              Importar planilla
            </Link>
          )}
        </div>
      </div>
      <div className="filters" role="group" aria-label="Vistas">
        {(
          [
            ['herds', 'Rodeos'],
            ['weights', 'Pesadas'],
            ['animals', 'Caravanas'],
            ['history', 'Historia'],
          ] as const
        ).map(([key, label]) => (
          <button key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'herds' &&
        (herds.length === 0 ? (
          <div className="empty">
            <p>
              Un rodeo es un grupo que se maneja junto, como Cría o Recría. Creá el primero y cargá
              cuántas cabezas tiene en cada potrero.
            </p>
          </div>
        ) : (
          <div>
            {herds.map((h) => (
              <HerdSection key={h.id} herd={h} />
            ))}
          </div>
        ))}

      {tab === 'weights' && (
        <section className="stack">
          {has && allowed('weight.write') && (
            <div>{button('weigh', 'Registrar una pesada', true)}</div>
          )}
          {weights.length === 0 ? (
            <div className="empty">
              <p>
                Todavía no hay pesadas. Se cargan por caravana o como promedio de un grupo; la
                ganancia diaria se calcula recién con dos pesadas de la misma caravana.
              </p>
            </div>
          ) : (
            <Scroll>
              <table>
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Quién</th>
                    <th className="n">Peso</th>
                    <th className="n">Ganancia diaria</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {weights.slice(0, 100).map((w) => {
                    const before =
                      w.animalId &&
                      weights.find((o) => o.animalId === w.animalId && o.occurredOn < w.occurredOn);
                    const gain = before ? dailyGain(before, w) : null;
                    return (
                      <tr key={w.id}>
                        <td className="num">{formatDate(w.occurredOn)}</td>
                        <td>
                          {w.animalId
                            ? `Caravana ${tag(w.animalId) ?? 'dada de baja'}`
                            : `${formatHeads(w.heads, w.category)}, ${herds.find((h) => h.id === w.herdId)?.name} (promedio)`}
                        </td>
                        <td className="n">{Number(w.kilos).toLocaleString('es-AR')} kg</td>
                        <td className="n">
                          {gain === null ? '' : `${gain.toLocaleString('es-AR')} kg`}
                        </td>
                        <td>
                          {allowed('weight.write') && (
                            <button
                              className="plain"
                              onClick={() => act('correctWeight', { weight: w.id })}
                            >
                              Corregir
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Scroll>
          )}
        </section>
      )}

      {tab === 'animals' && (
        <section className="stack">
          {has && allowed('cattle.write') && (
            <div>{button('identify', 'Identificar una caravana', true)}</div>
          )}
          <p className="soft small">
            Las caravanas se escriben a mano. EstancIA no se conecta a lectores electrónicos.
          </p>
          {animals.length === 0 ? (
            <div className="empty">
              <p>
                No hace falta identificar a todos: el rodeo se cuenta igual. Identificá a los que
                querés seguir de a uno.
              </p>
            </div>
          ) : (
            <Scroll>
              <table>
                <thead>
                  <tr>
                    <th>Caravana</th>
                    <th>Electrónica</th>
                    <th>Rodeo</th>
                    <th>Categoría</th>
                  </tr>
                </thead>
                <tbody>
                  {animals.map((a) => (
                    <tr key={a.id}>
                      <td className="num">
                        <strong>{a.visualTag ?? 'Sin visual'}</strong>
                      </td>
                      <td className="num">{a.eid}</td>
                      <td>{herds.find((h) => h.id === a.herdId)?.name}</td>
                      <td>{CATEGORY_LABELS[a.category].one}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Scroll>
          )}
        </section>
      )}
      {tab === 'history' && (
        <History only={['cattle', 'herd', 'animal', 'weight', 'repro', 'chute', 'record']} />
      )}
    </>
  );
}

function HerdSection({ herd }: { herd: Herd }) {
  const { data, allowed } = useOrg();
  const act = useAct();
  const cattle = data.cattle.filter((c) => c.herdId === herd.id);
  const places = data.paddocks.filter((p) => cattle.some((c) => c.paddockId === p.id));
  const cats = CATEGORIES.filter((c) => cattle.some((x) => x.category === c));
  const total = cattle.reduce((n, c) => n + c.heads, 0);
  const repro = data.reproduction.find((r) => r.herdId === herd.id);
  const breeding = cats.some((c) => c === 'vaca' || c === 'vaquillona');
  const young = cats.some((c) => c === 'ternero' || c === 'ternera');
  const button = (name: ActionName, label: string) => (
    <button className="plain" onClick={() => act(name, { herd: herd.id })}>
      {label}
    </button>
  );
  return (
    <section className="herd">
      <div className="row between">
        <h2>{herd.name}</h2>
        <p className="figure num" style={{ fontSize: 30 }}>
          {total.toLocaleString('es-AR')} <span className="sr">cabezas</span>
        </p>
      </div>
      {total === 0 ? (
        <p className="soft">Sin cabezas cargadas.</p>
      ) : (
        <Scroll>
          <table>
            <thead>
              <tr>
                <th>Potrero</th>
                {cats.map((c) => (
                  <th key={c} className="n">
                    {CATEGORY_LABELS[c].many}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {places.map((p) => (
                <tr key={p.id}>
                  <td>{p.name}</td>
                  {cats.map((c) => (
                    <td key={c} className="n">
                      {cattle
                        .find((x) => x.paddockId === p.id && x.category === c)
                        ?.heads.toLocaleString('es-AR') ?? ''}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </Scroll>
      )}
      {repro && (repro.exposed > 0 || repro.checked > 0 || repro.born > 0) && (
        <p>
          {repro.serviceFrom &&
            `Servicio desde el ${formatDate(repro.serviceFrom)} con ${repro.exposed} vientres. `}
          {repro.checked > 0 && (
            <strong className="num">
              {repro.pregnant} preñadas vigentes, {repro.empty} vacías de {repro.checked}{' '}
              revisadas.{' '}
            </strong>
          )}
          {repro.born > 0 && `${repro.born} nacidos.`}
        </p>
      )}
      {total > 0 && (
        <div className="row" style={{ gap: 2, marginLeft: -10 }}>
          {allowed('cattle.move') && button('transfer', 'Trasladar')}
          {allowed('weight.write') && button('weigh', 'Pesar')}
          {allowed('repro.write') && breeding && (
            <>
              {button('service', 'Servicio')}
              {button('check', 'Tacto')}
              {button('bleed', 'Sangrado')}
              {repro && repro.pregnant > 0 && button('loss', 'Pérdida')}
            </>
          )}
          {allowed('cattle.write') && breeding && button('calving', 'Nacimientos')}
          {allowed('cattle.write') && young && button('weaning', 'Destete')}
          {allowed('cattle.write') && button('recategorize', 'Cambiar categoría')}
        </div>
      )}
    </section>
  );
}
