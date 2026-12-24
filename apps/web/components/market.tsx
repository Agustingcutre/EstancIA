'use client';
import {
  DEAL_LABELS,
  formatDate,
  KG_SOURCE_LABELS,
  LISTING_STATUS_LABELS,
  listingPlace,
  listingTitle,
  priceText,
  toAnswer,
  TRUCK_LABELS,
  type Listing,
  type MarketState,
  type Party,
} from '@estancia/domain';
import { fromDeal, offerPreset } from '@estancia/forms';
import { useOrg } from '@/lib/org';
import { useAct } from './actions';

const stars = (p: Pick<Party, 'stars' | 'reviews'>) =>
  p.stars === null
    ? 'sin calificaciones'
    : `${p.stars.toLocaleString('es-AR')} de 5, ${p.reviews} ${p.reviews === 1 ? 'calificación' : 'calificaciones'}`;

/** Una publicación, igual para quien la hizo y para quien la mira. */
export function ListingRow({ l }: { l: Listing }) {
  const { data, allowed } = useOrg();
  const act = useAct();
  const write = allowed('sale.write');
  const m = data.market!;
  const offered = m.offers.some((o) => o.listingId === l.id && o.status === 'pending' && o.mine);
  const label = `${listingTitle(l)}, ${l.locality}`;
  return (
    <li>
      <div>
        <h3>{listingTitle(l)}</h3>
        <p className="num">{priceText(l)}</p>
        <p className="small soft">
          {[
            listingPlace(l),
            l.kgHead &&
              `${Number(l.kgHead).toLocaleString('es-AR')} kg por cabeza, peso ${l.kgSource === 'scale' ? KG_SOURCE_LABELS.scale : KG_SOURCE_LABELS.estimate}`,
            l.from && `desde el ${formatDate(l.from)}`,
            `hasta el ${formatDate(l.until)}`,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
        {l.terms && <p className="small">{l.terms}</p>}
        {!l.mine && (
          <p className="small soft">
            {l.owner.name}, {stars(l.owner)}
          </p>
        )}
        {(l.mine || l.private || l.status !== 'open') && (
          <div className="row" style={{ gap: 6 }}>
            <span className={l.status === 'removed' ? 'tag bad' : 'tag'}>
              {LISTING_STATUS_LABELS[l.status]}
            </span>
            {l.private && <span className="tag">Privada</span>}
          </div>
        )}
      </div>
      {write && (
        <div className="row act">
          {l.mine
            ? (l.status === 'open' || l.status === 'expired') && (
                <button
                  className="plain"
                  aria-label={`Cerrar ${label}`}
                  onClick={() => act('marketClose', { listing: l.id })}
                >
                  Cerrar
                </button>
              )
            : l.status === 'open' && (
                <>
                  <button
                    aria-label={`Ofertar por ${label}`}
                    onClick={() => act('marketOffer', offerPreset(l))}
                  >
                    {offered ? 'Cambiar mi oferta' : 'Ofertar'}
                  </button>
                  <button
                    className="plain"
                    aria-label={`Denunciar ${label}`}
                    onClick={() => act('marketReport', { listing: l.id })}
                  >
                    Denunciar
                  </button>
                </>
              )}
        </div>
      )}
    </li>
  );
}

/** Cada negociación con su última oferta a la vista y las anteriores debajo. */
export function Offers({ m }: { m: MarketState }) {
  const { allowed } = useOrg();
  const act = useAct();
  const threads = new Map<string, MarketState['offers']>();
  for (const o of m.offers) {
    const key = `${o.listingId} ${o.bidder.id}`;
    threads.set(key, [...(threads.get(key) ?? []), o]);
  }
  const waiting = new Set(toAnswer(m).map((o) => o.id));
  if (threads.size === 0)
    return (
      <div className="empty">
        <p>Todavía no hay ofertas. Las que hagas y las que recibas van a estar acá.</p>
      </div>
    );
  return (
    <ul className="log wide">
      {[...threads].map(([key, [last, ...before]]) => {
        const l = m.listings.find((x) => x.id === last!.listingId);
        if (!l || !last) return null;
        const who = l.mine ? last.bidder : l.owner;
        const live = last.status === 'pending' && l.status === 'open';
        return (
          <li key={key}>
            <div>
              <h3>{who.name}</h3>
              <p className="num">
                {last.mine ? 'Tu oferta' : 'Te ofrece'}: {priceText(last)}
              </p>
              <p className="small soft">
                {listingTitle(l)}. {priceText(l)}
              </p>
              <p className="small soft">
                {who.name}, {stars(who)}
              </p>
              {last.message && <p className="small">«{last.message}»</p>}
              {before.length > 0 && (
                <p className="small soft num">
                  Antes:{' '}
                  {before.map((o) => `${o.mine ? 'vos' : who.name}, ${priceText(o)}`).join('; ')}
                </p>
              )}
              <span className={waiting.has(last.id) ? 'tag warn' : 'tag'}>
                {live
                  ? waiting.has(last.id)
                    ? 'Espera tu respuesta'
                    : 'Espera a la otra parte'
                  : last.status === 'accepted'
                    ? 'Aceptada'
                    : last.status === 'rejected'
                      ? 'Rechazada'
                      : last.status === 'withdrawn'
                        ? 'Retirada'
                        : 'La publicación ya no está abierta'}
              </span>
            </div>
            {allowed('sale.write') && live && (
              <div className="row act">
                {last.mine ? (
                  <button
                    className="plain"
                    onClick={() => act('marketAnswer', { offer: last.id, answer: 'withdraw' })}
                  >
                    Retirar
                  </button>
                ) : (
                  <>
                    <button
                      aria-label={`Aceptar la oferta de ${who.name}`}
                      onClick={() => act('marketAnswer', { offer: last.id, answer: 'accept' })}
                    >
                      Aceptar
                    </button>
                    <button
                      className="plain"
                      onClick={() =>
                        act('marketOffer', offerPreset(l, l.mine ? last.bidder.id : undefined))
                      }
                    >
                      Contraofertar
                    </button>
                    <button
                      className="plain"
                      onClick={() => act('marketAnswer', { offer: last.id, answer: 'reject' })}
                    >
                      Rechazar
                    </button>
                  </>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function Deals({ m }: { m: MarketState }) {
  const { data, allowed } = useOrg();
  const act = useAct();
  if (m.deals.length === 0)
    return (
      <div className="empty">
        <p>Cuando se acepta una oferta, el acuerdo aparece acá con el teléfono de la otra parte.</p>
      </div>
    );
  return (
    <ul className="log wide">
      {m.deals.map((d) => {
        const l = m.listings.find((x) => x.id === d.listingId);
        const o = m.offers.find((x) => x.id === d.offerId);
        const next = fromDeal(d, data);
        const going = d.status === 'agreed' || d.status === 'disputed';
        const move = (action: string) => () => act('marketDeal', { deal: d.id, action });
        return (
          <li key={d.id}>
            <div>
              <h3>{d.other.name}</h3>
              {l && o && (
                <p className="num">
                  {listingTitle(l)}. {priceText(o)}
                </p>
              )}
              <p className="small soft">
                Acordado el {formatDate(d.agreedOn)}
                {d.phone && (
                  <>
                    {' · '}
                    <a href={`tel:${d.phone.replace(/[^\d+]/g, '')}`}>{d.phone}</a>
                  </>
                )}
              </p>
              {d.reason && (
                <p className="small">
                  {d.byMe ? 'Dijiste' : `${d.other.name} dijo`}: «{d.reason}»
                </p>
              )}
              {d.status === 'agreed' && (d.iConfirmed || d.otherConfirmed) && (
                <p className="small soft">
                  {d.iConfirmed
                    ? 'Ya confirmaste. Falta la otra parte.'
                    : 'La otra parte ya confirmó que se cumplió.'}
                </p>
              )}
              <span
                className={`tag ${{ agreed: '', done: 'good', cancelled: '', disputed: 'bad' }[d.status]}`}
              >
                {DEAL_LABELS[d.status]}
              </span>
            </div>
            {allowed('sale.write') && (
              <div className="row act">
                {d.status === 'agreed' && !d.iConfirmed && (
                  <button onClick={move('done')}>Se cumplió</button>
                )}
                {d.status === 'agreed' && next && (
                  <button className="plain" onClick={() => act(next.action, next.preset)}>
                    {next.label}
                  </button>
                )}
                {d.status === 'agreed' && (
                  <button className="plain" onClick={move('dispute')}>
                    Abrir reclamo
                  </button>
                )}
                {d.status === 'disputed' && d.byMe && (
                  <button onClick={move('resume')}>Retirar reclamo</button>
                )}
                {going && (
                  <button className="plain" onClick={move('cancel')}>
                    Cancelar
                  </button>
                )}
                {d.status === 'done' && !d.reviewed && (
                  <button onClick={() => act('marketReview', { deal: d.id })}>Calificar</button>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function MarketProfile({ m }: { m: MarketState }) {
  const { allowed } = useOrg();
  const act = useAct();
  const p = m.profile!;
  const write = allowed('sale.write');
  return (
    <>
      <section className="stack">
        <div className="row between">
          <h2>{p.name}</h2>
          {write && <button onClick={() => act('marketProfile')}>Cambiar mis datos</button>}
        </div>
        {p.about && <p>{p.about}</p>}
        <dl className="facts">
          <dt>Zona</dt>
          <dd>
            {p.locality}, {p.province}
          </dd>
          <dt>Teléfono</dt>
          <dd>{p.phone}. Lo ve solo quien tiene un acuerdo con vos.</dd>
          <dt>Tu código</dt>
          <dd>
            <strong className="num">{p.code}</strong>. Dáselo a quien quiera hacerte una oferta
            privada.
          </dd>
          <dt>Calificación</dt>
          <dd>
            {p.stars === null
              ? 'Todavía nadie te calificó'
              : stars({ stars: p.stars, reviews: p.reviews.length })}
          </dd>
        </dl>
      </section>
      {p.reviews.length > 0 && (
        <section>
          <h2>Lo que dicen de vos</h2>
          <ul className="log wide">
            {p.reviews.map((r) => (
              <li key={r.id}>
                <div>
                  <h3>
                    {r.by}, {r.stars} de 5
                  </h3>
                  {r.text && <p>{r.text}</p>}
                  <p className="small soft">{formatDate(r.on)}</p>
                </div>
                {write && (
                  <div className="row act">
                    <button className="plain" onClick={() => act('marketReport', { review: r.id })}>
                      Denunciar
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {(p.role !== 'producer' || m.trucks.length > 0) && (
        <section>
          <div className="row between">
            <h2>Mis camiones</h2>
            {write && <button onClick={() => act('marketTruck')}>Agregar camión</button>}
          </div>
          {m.trucks.length === 0 ? (
            <p className="soft">Cargá un camión para ofrecer transporte.</p>
          ) : (
            <ul className="log wide">
              {m.trucks.map((t) => (
                <li key={t.id}>
                  <div>
                    <h3>{t.name}</h3>
                    <p className="small soft">
                      {[
                        TRUCK_LABELS[t.body],
                        t.plate,
                        t.heads && `${t.heads} cabezas`,
                        t.tons && `${Number(t.tons).toLocaleString('es-AR')} toneladas`,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                    {!t.active && <span className="tag">No disponible</span>}
                  </div>
                  {write && (
                    <div className="row act">
                      <button
                        className="plain"
                        aria-label={`Cambiar ${t.name}`}
                        onClick={() => act('marketTruck', { truck: t.id })}
                      >
                        Cambiar
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  );
}
