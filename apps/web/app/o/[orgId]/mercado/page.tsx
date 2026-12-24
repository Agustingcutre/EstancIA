'use client';
import { useEffect, useState } from 'react';
import {
  JURISDICTIONS,
  LISTING_KINDS,
  MARKET_LIMITS,
  toAnswer,
  type Listing,
  type ListingKind,
} from '@estancia/domain';
import { useAct } from '@/components/actions';
import { Deals, ListingRow, MarketProfile, Offers } from '@/components/market';
import { api, messageOf } from '@/lib/api';
import { useOrg } from '@/lib/org';

type Tab = 'search' | 'mine' | 'offers' | 'deals' | 'profile';
/** Vistas desde quien busca, no desde quien publicó. */
const LOOKING: Record<ListingKind, string> = {
  sell: 'Lo que venden',
  buy: 'Lo que buscan comprar',
  freight: 'Cargas que necesitan flete',
  truck: 'Camiones disponibles',
};

export default function Market() {
  const { orgId, data, allowed } = useOrg();
  const act = useAct();
  const [tab, setTab] = useState<Tab>('search');
  const [query, setQuery] = useState({ kind: '', goods: '', province: '' });
  const [found, setFound] = useState<Listing[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const m = data.market;
  const joined = Boolean(m?.profile);
  const { kind, goods, province } = query;
  useEffect(() => {
    if (!joined) return;
    let live = true;
    const q = Object.fromEntries(
      Object.entries({ kind, goods, province }).filter(([, v]) => v !== ''),
    );
    api.market(orgId, q).then(
      (list) => {
        if (!live) return;
        setFound(list);
        setProblem(null);
      },
      (e) => live && setProblem(messageOf(e)),
    );
    return () => {
      live = false;
    };
  }, [orgId, joined, kind, goods, province, data.revision]);
  if (!m)
    return (
      <p className="notice">
        El mercado compromete a toda la organización: lo usa quien tiene acceso a todos los campos.
      </p>
    );
  const write = allowed('sale.write');
  if (!m.profile)
    return (
      <>
        <div className="head">
          <div>
            <h1>Mercado</h1>
            <p>Vendé o comprá hacienda y granos, y conseguí flete, directo con otras empresas.</p>
          </div>
        </div>
        <div className="empty">
          <p>
            Para entrar, contá cómo querés que te vean: nombre, zona y teléfono. Tu campo y tu stock
            no se muestran a nadie.
          </p>
          {write ? (
            <button className="primary" onClick={() => act('marketProfile')}>
              Completar mis datos
            </button>
          ) : (
            <p className="soft">Lo completa quien puede vender en nombre de la organización.</p>
          )}
        </div>
        <p className="notice">{MARKET_LIMITS}</p>
      </>
    );
  const waiting = toAnswer(m).length;
  const mine = m.listings.filter((l) => l.mine);
  const tabs: [Tab, string][] = [
    ['search', 'Buscar'],
    ['mine', 'Lo que publiqué'],
    ['offers', waiting > 0 ? `Ofertas (${waiting})` : 'Ofertas'],
    ['deals', 'Acuerdos'],
    ['profile', 'Mis datos'],
  ];
  const filter = (name: keyof typeof query, label: string, options: [string, string][]) => (
    <select
      aria-label={label}
      value={query[name]}
      onChange={(e) => setQuery({ ...query, [name]: e.target.value })}
    >
      {options.map(([value, text]) => (
        <option key={value} value={value}>
          {text}
        </option>
      ))}
    </select>
  );
  return (
    <>
      <div className="head">
        <div>
          <h1>Mercado</h1>
          <p>Hacienda, granos y fletes, directo con otras empresas.</p>
        </div>
        {write && (
          <button className="primary" onClick={() => act('marketPublish')}>
            Publicar
          </button>
        )}
      </div>
      <div className="row" role="group" aria-label="Qué ver">
        {tabs.map(([id, label]) => (
          <button key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>
      <h2 className="unseen">{tabs.find(([id]) => id === tab)![1]}</h2>
      {tab === 'search' && (
        <>
          <div className="filters">
            {filter('kind', 'Tipo de publicación', [
              ['', 'Todo'],
              ...LISTING_KINDS.map((k): [string, string] => [k, LOOKING[k]]),
            ])}
            {filter('goods', 'Hacienda o grano', [
              ['', 'Hacienda y grano'],
              ['cattle', 'Hacienda'],
              ['grain', 'Grano'],
            ])}
            {filter('province', 'Provincia', [
              ['', 'Todo el país'],
              ...JURISDICTIONS.map((p): [string, string] => [p, p]),
            ])}
          </div>
          {problem && (
            <p className="notice error" role="alert">
              {problem}
            </p>
          )}
          {!found && !problem && <p className="soft">Buscando…</p>}
          {found?.length === 0 && (
            <div className="empty">
              <p>No hay publicaciones con ese filtro. Publicá lo que buscás y que te encuentren.</p>
            </div>
          )}
          {found && found.length > 0 && (
            <ul className="log wide">
              {found.map((l) => (
                <ListingRow key={l.id} l={l} />
              ))}
            </ul>
          )}
        </>
      )}
      {tab === 'mine' &&
        (mine.length === 0 ? (
          <div className="empty">
            <p>
              No publicaste nada. También podés decirle al asistente «publicá 40 terneros a 3.200
              pesos el kilo».
            </p>
          </div>
        ) : (
          <ul className="log wide">
            {mine.map((l) => (
              <ListingRow key={l.id} l={l} />
            ))}
          </ul>
        ))}
      {tab === 'offers' && <Offers m={m} />}
      {tab === 'deals' && <Deals m={m} />}
      {tab === 'profile' && <MarketProfile m={m} />}
      <p className="notice">{MARKET_LIMITS}</p>
    </>
  );
}
