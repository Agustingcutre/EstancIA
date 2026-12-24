'use client';
import { Scroll } from '@/components/scroll';
import {
  formatDate,
  formatQuantity,
  grazingState,
  lastPasture,
  PASTURE_METHOD_LABELS,
  pastureText,
  penResult,
  todayIn,
  type Paddock,
} from '@estancia/domain';
import { pasturePreset } from '@estancia/forms';
import { useAct } from '@/components/actions';
import { History } from '@/components/history';
import { useOrg } from '@/lib/org';

const n = (v: number) => v.toLocaleString('es-AR');
const kg = (v: string | number) => `${n(Number(v))} kg`;
const days = (v: number) => `${v} ${v === 1 ? 'día' : 'días'}`;

export default function Grazing() {
  const { data, farm, allowed } = useOrg();
  const act = useAct();
  if (!farm) return <p className="notice">Primero agregá un campo desde Hoy.</p>;
  if (!allowed('cattle.read')) return <p className="notice">Tu rol no incluye la hacienda.</p>;
  const today = todayIn(farm.timezone);
  const paddocks = data.paddocks.filter((p) => p.farmId === farm.id);
  const heads = (id: string) =>
    data.cattle.filter((c) => c.paddockId === id).reduce((a, c) => a + c.heads, 0);
  const pens = paddocks.filter((p) => p.use === 'pen');
  const pasture = paddocks.filter((p) => p.use === 'pasture');
  const lots = data.penLots.filter((l) => l.farmId === farm.id);
  const closed = lots.filter((l) => l.status === 'closed');
  const rations = data.rations.filter((r) => r.active);
  const feedings = data.feedings.filter((f) => f.farmId === farm.id).slice(0, 30);
  const name = (id: string) => paddocks.find((p) => p.id === id)?.name ?? '';
  const item = (id: string | null) => data.items.find((i) => i.id === id);
  const cattle = allowed('cattle.write');
  const canFeed =
    allowed('feed.write') &&
    paddocks.some((p) => heads(p.id) > 0) &&
    data.items.some((i) => i.kind === 'forage') &&
    data.warehouses.some((w) => w.farmId === farm.id);
  const configure = (p: Paddock) =>
    allowed('paddock.write') && (
      <button
        className="plain"
        onClick={() =>
          act('paddockUse', {
            paddock: p.id,
            use: p.use,
            graze: p.grazeDays ? String(p.grazeDays) : '',
            rest: p.restDays ? String(p.restDays) : '',
          })
        }
      >
        Configurar
      </button>
    );
  const state = (p: Paddock) => {
    const g = grazingState(p, today);
    const load =
      p.areaHa && heads(p.id) > 0
        ? `, ${n(Math.round((heads(p.id) / Number(p.areaHa)) * 100) / 100)} por ha`
        : '';
    if (g.status === 'unknown') return { text: 'Sin movimientos de hacienda', tag: null };
    if (g.status === 'occupied')
      return {
        text: `${n(heads(p.id))} cabezas${load}, desde hace ${days(g.days)}`,
        tag: g.leaveOn && (
          <span className={g.overdue ? 'tag bad' : 'tag'}>
            {g.overdue ? 'Rotación atrasada' : `Rotar el ${formatDate(g.leaveOn)}`}
          </span>
        ),
      };
    return {
      text: `Descansa hace ${days(g.days)}`,
      tag: g.readyOn && (
        <span className={g.ready ? 'tag good' : 'tag'}>
          {g.ready ? 'Descanso cumplido' : `Listo el ${formatDate(g.readyOn)}`}
        </span>
      ),
    };
  };
  return (
    <>
      <div className="head">
        <div>
          <h1>Pastoreo y corrales</h1>
          <p>Ocupación y descanso salen de los traslados registrados.</p>
        </div>
        <div className="row">
          {allowed('ration.write') &&
            data.items.some((i) => i.kind === 'forage' && i.unit === 'kg') && (
              <button onClick={() => act('ration')}>Cargar ración</button>
            )}
          {canFeed && (
            <button className="primary" onClick={() => act('feed')}>
              Registrar alimento
            </button>
          )}
        </div>
      </div>
      {paddocks.length === 0 ? (
        <div className="empty">
          <p>Todavía no hay potreros ni corrales. Agregalos desde Mapa.</p>
        </div>
      ) : (
        <div className="cols">
          <section className="stack">
            <h2>Potreros</h2>
            {data.pastures.some((m) => m.farmId === farm.id) && (
              <p className="small soft">
                Los días de pasto descuentan lo que comió la hacienda desde la medición. No suman lo
                que creció.
              </p>
            )}
            <ul className="log wide">
              {pasture.map((p) => {
                const s = state(p);
                const m = lastPasture(data.pastures, p.id);
                return (
                  <li key={p.id}>
                    <div>
                      <h3>{p.name}</h3>
                      <p className="small soft num">{s.text}.</p>
                      {s.tag}
                      {m && (
                        <p className="small num">
                          {pastureText(m, p.areaHa, heads(p.id))}.{' '}
                          <span className="soft">
                            Se midieron {kg(m.kgHa)} por ha el {formatDate(m.measuredOn)}
                            {m.method && `, ${PASTURE_METHOD_LABELS[m.method].toLowerCase()}`}.
                          </span>
                        </p>
                      )}
                    </div>
                    <div className="row act">
                      {allowed('work.write') && (
                        <button
                          className="plain"
                          onClick={() => act('pasture', pasturePreset(data, p.id))}
                        >
                          Medir pasto
                        </button>
                      )}
                      {configure(p)}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
          <section className="stack">
            <h2>Corrales</h2>
            {pens.length === 0 && (
              <div className="empty">
                <p>
                  Ningún potrero está marcado como corral. Tocá Configurar en el que uses para
                  encerrar.
                </p>
              </div>
            )}
            {pens.length > 0 && (
              <ul className="log wide">
                {pens.map((p) => {
                  const lot = lots.find((l) => l.paddockId === p.id && l.status === 'open');
                  const r = lot && penResult(lot, today);
                  return (
                    <li key={p.id}>
                      <div>
                        <h3>{p.name}</h3>
                        <p className="small soft num">
                          {heads(p.id) === 0
                            ? 'Sin hacienda'
                            : `${n(heads(p.id))} cabezas${lot && r ? `. Encierre de ${days(r.days)}, entraron con ${kg(lot.entryKg)}` : ', sin encierre abierto'}`}
                          .
                        </p>
                        {r && r.perHead !== null && (
                          <p className="num">
                            <strong>{kg(r.perHead)} por cabeza y día</strong>
                            <span className="soft small">
                              {r.dry ? ' de materia seca' : ' tal cual'}
                            </span>
                          </p>
                        )}
                        {lot && lot.fedKg === null && (
                          <p className="small soft">
                            Hay entregas en rollos o bolsones: sin kilos no se calcula el consumo.
                          </p>
                        )}
                      </div>
                      <div className="row act">
                        {cattle && !lot && heads(p.id) > 0 && (
                          <button
                            className="plain"
                            onClick={() => act('penOpen', { paddock: p.id })}
                          >
                            Abrir encierre
                          </button>
                        )}
                        {cattle && lot && (
                          <button
                            className="plain"
                            onClick={() => act('penClose', { lot: lot.id })}
                          >
                            Cerrar encierre
                          </button>
                        )}
                        {configure(p)}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            <h2>Raciones</h2>
            {rations.length === 0 ? (
              <div className="empty">
                <p>
                  Cargá la fórmula de tu nutricionista y cada entrega descuenta sus ingredientes.
                  Los alimentos tienen que estar en Inventario, en kilos.
                </p>
              </div>
            ) : (
              <ul className="log wide">
                {rations.map((r) => (
                  <li key={r.id}>
                    <div>
                      <h3>{r.name}</h3>
                      <p className="small soft">
                        {r.ingredients
                          .map((x) => `${n(Number(x.percent))} % ${item(x.itemId)?.name ?? ''}`)
                          .join(', ')}
                        . Formulada por {r.formulatedBy}.
                      </p>
                    </div>
                    {allowed('ration.write') && (
                      <div className="row act">
                        <button
                          className="plain"
                          onClick={() => act('rationRetire', { ration: r.id })}
                        >
                          Dar de baja
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
      {closed.length > 0 && (
        <section className="stack">
          <h2>Encierres cerrados</h2>
          <Scroll>
            <table>
              <thead>
                <tr>
                  <th>Corral</th>
                  <th>Período</th>
                  <th className="n">Cabezas</th>
                  <th className="n">Entrada</th>
                  <th className="n">Salida</th>
                  <th className="n">Kg por día</th>
                  <th className="n">Conversión</th>
                </tr>
              </thead>
              <tbody>
                {closed.map((l) => {
                  const r = penResult(l, today);
                  return (
                    <tr key={l.id}>
                      <td>{name(l.paddockId)}</td>
                      <td className="num">
                        {formatDate(l.startedOn)} al {formatDate(l.endedOn!)}, {days(r.days)}
                      </td>
                      <td className="n">{n(l.heads)}</td>
                      <td className="n">{kg(l.entryKg)}</td>
                      <td className="n">{kg(l.exitKg!)}</td>
                      <td className="n">{r.dailyGain === null ? '' : n(r.dailyGain)}</td>
                      <td className="n">
                        {r.conversion === null
                          ? 'Sin datos'
                          : `${n(r.conversion)}${r.dry ? ' MS' : ' tal cual'}`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Scroll>
        </section>
      )}
      {feedings.length > 0 && (
        <section className="stack">
          <h2>Últimas entregas</h2>
          <Scroll>
            <table>
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Lugar</th>
                  <th>Alimento</th>
                  <th className="n">Cantidad</th>
                  <th className="n">Por cabeza</th>
                </tr>
              </thead>
              <tbody>
                {feedings.map((f) => {
                  const ration = data.rations.find((r) => r.id === f.rationId);
                  const food = item(f.itemId);
                  return (
                    <tr key={f.id}>
                      <td className="num">{formatDate(f.occurredOn)}</td>
                      <td>{name(f.paddockId)}</td>
                      <td>{ration ? `Ración ${ration.name}` : food?.name}</td>
                      <td className="n">{formatQuantity(f.quantity, food?.unit ?? 'kg')}</td>
                      <td className="n">
                        {f.kilos && kg(Math.round((Number(f.kilos) / f.heads) * 100) / 100)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Scroll>
        </section>
      )}
      <section className="stack">
        <h2>Historia</h2>
        <History only={['feed', 'pen', 'paddock', 'pasture']} />
      </section>
    </>
  );
}
