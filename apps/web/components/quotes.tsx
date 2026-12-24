'use client';
import {
  compareQuotes,
  formatDate,
  formatQuantity,
  quotePrice,
  quoteTerms,
  todayIn,
  UNIT_LABELS,
} from '@estancia/domain';
import { fromQuotePreset } from '@estancia/forms';
import { useOrg } from '@/lib/org';
import { useAct } from './actions';

/** Lo que pide cada proveedor, artículo por artículo. */
export function Quotes() {
  const { data, farm, allowed } = useOrg();
  const act = useAct();
  const groups = compareQuotes(
    (data.quotes ?? []).filter((q) => q.farmId === farm!.id),
    todayIn(farm!.timezone),
  );
  if (groups.length === 0)
    return (
      <div className="empty">
        <p>
          Cargá lo que te pasó cada proveedor y compará antes de comprar. También podés decirle al
          asistente «Agro del Sur cotizó la urea a 900 pesos el kilo».
        </p>
      </div>
    );
  return (
    <>
      <p className="small soft">
        Precios sin IVA, el último de cada proveedor. Pesos y dólares no se comparan entre sí, y a
        lo que no incluye flete no se le suma.
      </p>
      {groups.map((g) => {
        const item = data.items.find((i) => i.id === g.itemId);
        if (!item) return null;
        return (
          <section key={g.itemId} className="stack">
            <h2>{item.name}</h2>
            <ul className="log wide">
              {g.offers.map((o) => (
                <li key={o.id}>
                  <div>
                    <h3>{data.partners.find((p) => p.id === o.partnerId)?.name}</h3>
                    <p className="num">
                      <strong>{quotePrice(o)}</strong> cada {UNIT_LABELS[item.unit].one}
                      {o.quantity && (
                        <span className="soft">, por {formatQuantity(o.quantity, item.unit)}</span>
                      )}
                    </p>
                    <p className="small soft">
                      Del {formatDate(o.quotedOn)}: {quoteTerms(o).join(', ')}
                      {o.note && `. ${o.note}`}
                    </p>
                    {o.lowest && <span className="tag good">Precio más bajo</span>}
                    {o.expired && <span className="tag bad">Vencida</span>}
                    {o.ordered && <span className="tag">Ya pedido</span>}
                  </div>
                  {!o.expired && allowed('purchase.write') && (
                    <div className="row act">
                      <button className="plain" onClick={() => act('order', fromQuotePreset(o))}>
                        Hacer el pedido
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </>
  );
}
