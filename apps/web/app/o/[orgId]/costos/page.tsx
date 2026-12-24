'use client';
import { Scroll } from '@/components/scroll';
import { useState } from 'react';
import { Coins, Receipt, Wrench } from '@phosphor-icons/react';
import {
  ACTIVITY_LABELS,
  addMonths,
  ANIMAL_GAPS,
  BEHAVIOR_LABELS,
  budgetLabel,
  byActivity,
  byAnimal,
  byCenter,
  byPresence,
  capital,
  CATEGORY_LABELS,
  changes,
  CONCEPTS,
  costReport,
  CROP_LABELS,
  CURRENCIES,
  CURRENCY_LABELS,
  deviations,
  forecast,
  formatDate,
  formatMoney,
  monthly,
  monthName,
  opportunity,
  previous,
  priceFor,
  todayIn,
  type AnimalResult,
  type Category,
  type CostEntry,
  type CostScope,
  type Currency,
} from '@estancia/domain';
import { useAct, useStart } from '@/components/actions';
import { CostChart } from '@/components/cost-chart';
import { History } from '@/components/history';
import { Simulator } from '@/components/simulator';
import { api, messageOf } from '@/lib/api';
import { useOrg } from '@/lib/org';

const VIEWS = [
  'Resumen',
  'Ganadería',
  'Agricultura',
  'Presupuesto',
  'Simulador',
  'Imputaciones',
  'Supuestos',
] as const;
type View = (typeof VIEWS)[number];
const num = (v: number, digits = 0) =>
  v.toLocaleString('es-AR', { maximumFractionDigits: digits }).replace('-', '−');
const PAGE = 30;

export default function Costs() {
  const { orgId, data, farm, allowed } = useOrg();
  const act = useAct();
  const start = useStart();
  const [view, setView] = useState<View>('Resumen');
  const [range, setRange] = useState('12');
  const [currency, setCurrency] = useState<Currency>('ARS');
  const [whole, setWhole] = useState(false);
  const [all, setAll] = useState<{ revision: string; rows: CostEntry[] } | null>(null);
  const [shown, setShown] = useState(PAGE);
  const [problem, setProblem] = useState<string | null>(null);
  if (!farm) return <p className="notice">Primero agregá un campo desde Hoy.</p>;
  const { economics: e } = data;
  if (!e)
    return (
      <p className="notice">
        Los costos los ve quien administra toda la organización, no un campo solo.
      </p>
    );
  const write = allowed('finance.write');
  const now = todayIn(farm.timezone).slice(0, 7);
  const campaign = data.campaigns.find((c) => c.id === range);
  const scope: CostScope = {
    currency,
    farmId: whole ? undefined : farm.id,
    ...(campaign
      ? {
          from: campaign.startsOn.slice(0, 7),
          to: campaign.endsOn.slice(0, 7) < now ? campaign.endsOn.slice(0, 7) : now,
        }
      : range === 'year'
        ? { from: `${now.slice(0, 4)}-01`, to: now }
        : { from: addMonths(now, 1 - Number(range)), to: now }),
  };
  const r = costReport(e, data, scope);
  const before = costReport(e, data, previous(scope));
  const m = (v: number) => {
    const n = Math.abs(v) >= 100 ? Math.round(v) : Math.round(v * 100) / 100;
    return formatMoney(n || 0, currency);
  };
  const maybe = (v: number | null, why = 'Sin datos') =>
    v === null ? <span className="soft">{why}</span> : m(v);
  const herd = (id: string) => data.herds.find((h) => h.id === id)?.name ?? 'Rodeo';
  const paddock = (id?: string) => data.paddocks.find((p) => p.id === id)?.name ?? '';
  const crop = (id: string | null) => {
    const c = data.crops.find((x) => x.id === id);
    return c ? `${CROP_LABELS[c.crop]}, ${paddock(c.paddockId)}` : 'Cultivo';
  };
  const targetName = (x: CostEntry) =>
    x.target === 'herd'
      ? herd(x.targetId!)
      : x.target === 'crop'
        ? crop(x.targetId)
        : x.target === 'machine'
          ? (data.machines.find((k) => k.id === x.targetId)?.name ?? 'Máquina')
          : x.target === 'center'
            ? (e.centers.find((k) => k.id === x.targetId)?.name ?? 'Centro anulado')
            : 'Compartido';
  const measured = r.herds.filter((h) => h.kilos !== null);
  const kilos = measured.reduce((n, h) => n + h.kilos!, 0);
  const perKilo = kilos > 0 ? measured.reduce((n, h) => n + h.cost, 0) / kilos : null;
  const tags = byAnimal(e, r, data.animals, data.weights);
  const k = capital(e, currency, scope.farmId);
  const chance = opportunity(e, r);
  const budget = deviations(e, r);
  const off = budget.filter((d) => d.alert);
  const up = changes(r, before);
  const biggest = Math.max(...r.byConcept.map(([, v]) => v), 1);
  const next = forecast(e, data, { ...scope, to: now }, 6);
  const paid = monthly(e, scope).reduce((n, x) => n + x.paid, 0);
  const centers = byCenter(e, r);
  const entries = all?.revision === data.revision ? all.rows : e.entries;
  const listed = entries.filter((x) => whole || x.farmId === null || x.farmId === farm.id);
  const unclassified = r.herds.filter((h) => h.activity === null);
  const change = before.total > 0 ? ((r.total - before.total) / before.total) * 100 : null;

  return (
    <>
      <div className="head">
        <div>
          <h1>Costos</h1>
          <p>
            Cargá acá lo que pagaste o te facturaron. Lo demás se suma solo: consumos, labores y
            arreglos ya registrados no se cargan de nuevo.
          </p>
        </div>
        <div className="filters">
          <select aria-label="Período" value={range} onChange={(x) => setRange(x.target.value)}>
            <option value="12">Últimos 12 meses</option>
            <option value="6">Últimos 6 meses</option>
            <option value="3">Últimos 3 meses</option>
            <option value="1">Este mes</option>
            <option value="year">Este año</option>
            {data.campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                Campaña {c.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Moneda"
            value={currency}
            onChange={(x) => setCurrency(x.target.value as Currency)}
          >
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {CURRENCY_LABELS[c]}
              </option>
            ))}
          </select>
          {data.farms.length > 1 && (
            <select
              aria-label="Alcance"
              value={whole ? 'all' : 'farm'}
              onChange={(x) => setWhole(x.target.value === 'all')}
            >
              <option value="farm">{farm.name}</option>
              <option value="all">Todos los campos</option>
            </select>
          )}
        </div>
      </div>
      {write && (
        <div className="choices" role="group" aria-label="Cargar costos">
          <button className="primary" onClick={() => start('expense')}>
            <Coins size={26} aria-hidden />
            <span>
              <strong>Agregar un gasto</strong>
              <span className="small">Lo que ya pagaste</span>
            </span>
          </button>
          <button onClick={() => start('billIn')}>
            <Receipt size={26} aria-hidden />
            <span>
              <strong>Cargar una factura</strong>
              <span className="small">Pagada o por pagar</span>
            </span>
          </button>
          <button onClick={() => start('repair')}>
            <Wrench size={26} aria-hidden />
            <span>
              <strong>Arreglo o service</strong>
              <span className="small">Va directo al costo de la máquina</span>
            </span>
          </button>
        </div>
      )}
      <div className="filters" role="group" aria-label="Vista">
        {VIEWS.map((v) => (
          <button key={v} aria-pressed={view === v} onClick={() => setView(v)}>
            {v}
          </button>
        ))}
      </div>

      {view === 'Resumen' && (
        <>
          <div className="figures">
            <div>
              <p className="figure num">{m(r.total)}</p>
              <p className="soft">
                Costo del período
                {change !== null &&
                  `, ${change >= 0 ? '+' : '−'}${num(Math.abs(change))} % contra el anterior`}
              </p>
            </div>
            <div>
              <p className="figure num">{perKilo === null ? 'Sin pesadas' : m(perKilo)}</p>
              <p className="soft">Por kilo de carne producido</p>
            </div>
            <div>
              <p className="figure num">{m(k.total)}</p>
              <p className="soft">Capital en hacienda, insumos y bienes</p>
            </div>
          </div>
          <Alerts />
          <section className="stack">
            <h2>Ventas y costos por mes</h2>
            {r.total === 0 && r.sales === 0 ? (
              <div className="empty">
                <p>
                  Todavía no hay costos en este período. Aparecen al registrar un consumo con
                  precio, una labor, un arreglo o una factura.
                </p>
              </div>
            ) : (
              <>
                <CostChart rows={monthly(e, scope)} currency={currency} />
                <details>
                  <summary>Ver los números</summary>
                  <Scroll>
                    <table>
                      <thead>
                        <tr>
                          <th>Mes</th>
                          <th className="n">Ventas</th>
                          <th className="n">Costos</th>
                          <th className="n">Pagado</th>
                        </tr>
                      </thead>
                      <tbody>
                        {monthly(e, scope).map((x) => (
                          <tr key={x.month}>
                            <td>{monthName(x.month)}</td>
                            <td className="n">{m(x.income)}</td>
                            <td className="n">{m(x.cost)}</td>
                            <td className="n">{m(x.paid)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </Scroll>
                </details>
              </>
            )}
          </section>
          {r.byConcept.length > 0 && (
            <div className="cols">
              <section className="stack">
                <h2>En qué se va</h2>
                <ul className="bars">
                  {r.byConcept.map(([c, v]) => {
                    const x = up.find((y) => y.concept === c);
                    return (
                      <li key={c}>
                        <span>{CONCEPTS[c]}</span>
                        <span className="num">{m(v)}</span>
                        <span className="bar" style={{ width: `${(v / biggest) * 100}%` }} />
                        {before.total > 0 && x && (
                          <span className="soft small">
                            {x.percent === null
                              ? 'Antes no había'
                              : `${x.percent >= 0 ? '+' : '−'}${num(Math.abs(x.percent))} % contra el período anterior`}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
              <section className="stack">
                <h2>Cómo son esos costos</h2>
                <table>
                  <tbody>
                    <Pair label="Fijos" value={m(r.fixed)} />
                    <Pair label="Variables" value={m(r.total - r.fixed)} />
                    <Pair
                      label="Directos"
                      value={m(
                        r.lines
                          .filter(
                            (l) =>
                              l.origin === 'direct' && (l.target === 'herd' || l.target === 'crop'),
                          )
                          .reduce((n, l) => n + l.amount, 0),
                      )}
                    />
                    <Pair
                      label="Repartidos entre rodeos y cultivos"
                      value={m(
                        r.lines
                          .filter(
                            (l) =>
                              l.origin !== 'direct' && (l.target === 'herd' || l.target === 'crop'),
                          )
                          .reduce((n, l) => n + l.amount, 0),
                      )}
                    />
                    <Pair label="Sin repartir" value={m(r.pending)} />
                    <Pair
                      label="Pagado en el período, compras de insumos incluidas"
                      value={m(paid)}
                    />
                    <Pair
                      label="Costo de oportunidad, aparte"
                      value={chance ? m(chance.total) : 'Sin supuestos'}
                    />
                  </tbody>
                </table>
                <p className="soft small">
                  Sin IVA. Los insumos cuestan cuando se usan, no cuando se compran.
                </p>
              </section>
            </div>
          )}
          <section className="stack">
            <h2>Resultado por actividad</h2>
            {byActivity(r).length === 0 ? (
              <p className="soft">Aparece cuando un rodeo o un cultivo tiene costos o ventas.</p>
            ) : (
              <Scroll>
                <table>
                  <thead>
                    <tr>
                      <th>Actividad</th>
                      <th className="n">Costo</th>
                      <th className="n">Ventas</th>
                      <th className="n">Resultado</th>
                      <th className="n">Sobre el costo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {byActivity(r).map((a) => (
                      <tr key={a.activity}>
                        <td>{ACTIVITY_LABELS[a.activity]}</td>
                        <td className="n">{m(a.cost)}</td>
                        <td className="n">{m(a.sales)}</td>
                        <td className="n">{maybe(a.result, 'Faltan pesadas o precios')}</td>
                        <td className="n">
                          {a.returnOnCost === null ? '' : `${num(a.returnOnCost, 1)} %`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Scroll>
            )}
            <p className="soft small">
              Resultado: ventas facturadas, menos compras y pases de hacienda, más el cambio de
              existencias al precio de referencia de hoy, menos costos.
            </p>
          </section>
          {centers.length > 0 && (
            <section className="stack">
              <h2>Por centro de costo</h2>
              <table>
                <tbody>
                  {centers.map((c) => (
                    <tr key={c.id}>
                      <td style={{ paddingLeft: c.depth * 24 }}>{c.name}</td>
                      <td className="n">{m(c.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </>
      )}

      {view === 'Ganadería' && (
        <>
          {write && unclassified.length > 0 && (
            <div className="notice row between">
              <span>
                {unclassified.map((h) => herd(h.herdId)).join(', ')}{' '}
                {unclassified.length === 1 ? 'no tiene' : 'no tienen'} actividad: decí si es cría,
                recría, invernada o feedlot.
              </span>
              <button onClick={() => act('costUnit', { unit: `herd:${unclassified[0]!.herdId}` })}>
                Elegir actividad
              </button>
            </div>
          )}
          {r.herds.length === 0 ? (
            <div className="empty">
              <p>No hubo hacienda en este período.</p>
            </div>
          ) : (
            <>
              <section className="stack">
                <h2>Por rodeo</h2>
                <Scroll>
                  <table>
                    <thead>
                      <tr>
                        <th>Rodeo</th>
                        <th className="n">Costo</th>
                        <th className="n">Por cabeza y año</th>
                        <th className="n">Kilos producidos</th>
                        <th className="n">Por kilo</th>
                        <th className="n">Por ternero nacido</th>
                        <th className="n">Por destetado</th>
                        <th className="n">Resultado</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.herds.map((h) => (
                        <tr key={h.herdId}>
                          <td>
                            {herd(h.herdId)}
                            {h.activity && (
                              <span className="soft small"> · {ACTIVITY_LABELS[h.activity]}</span>
                            )}
                          </td>
                          <td className="n">{m(h.cost)}</td>
                          <td className="n">{maybe(h.perHeadYear)}</td>
                          <td className="n">
                            {h.kilos === null ? (
                              <span className="soft">Faltan pesadas</span>
                            ) : (
                              `${num(h.kilos)} kg`
                            )}
                          </td>
                          <td className="n">{maybe(h.perKilo)}</td>
                          <td className="n">{maybe(h.perBorn, '')}</td>
                          <td className="n">{maybe(h.perWeaned, '')}</td>
                          <td className="n">{maybe(h.result, 'Faltan pesadas o precios')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Scroll>
                <p className="soft small">
                  Kilos producidos: existencia final menos inicial, más salidas, menos entradas,
                  según las pesadas. No se estiman.
                </p>
              </section>
              <section className="stack">
                <h2>En qué gasta cada rodeo</h2>
                <Scroll>
                  <table>
                    <thead>
                      <tr>
                        <th>Tipo de costo</th>
                        {r.herds.map((h) => (
                          <th key={h.herdId} className="n">
                            {herd(h.herdId)}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {r.byConcept
                        .filter(([c]) => r.herds.some((h) => h.byConcept.some(([x]) => x === c)))
                        .map(([c]) => (
                          <tr key={c}>
                            <td>{CONCEPTS[c]}</td>
                            {r.herds.map((h) => (
                              <td key={h.herdId} className="n">
                                {m(h.byConcept.find(([x]) => x === c)?.[1] ?? 0)}
                              </td>
                            ))}
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </Scroll>
              </section>
              <div className="cols">
                <Share
                  title="Por categoría"
                  rows={byPresence(e, r, 'category').map((x) => ({
                    ...x,
                    name: CATEGORY_LABELS[x.id as Category].many,
                  }))}
                />
                <Share
                  title="Por potrero"
                  rows={byPresence(e, r, 'paddockId').map((x) => ({ ...x, name: paddock(x.id) }))}
                />
              </div>
              {tags.length > 0 && (
                <Tags
                  rows={tags}
                  name={(id) => {
                    const a = data.animals.find((x) => x.id === id);
                    return a?.visualTag ?? a?.eid ?? 'Sin número';
                  }}
                  herd={herd}
                  m={m}
                />
              )}
              {perKilo !== null && (
                <section className="stack">
                  <h2>¿A qué precio vender?</h2>
                  <div className="figures">
                    {[0, 10, 20, 30].map((g) => (
                      <div key={g}>
                        <p className="figure num">{m(priceFor(perKilo, g)!)}</p>
                        <p className="soft">{g === 0 ? 'Para no perder' : `Margen del ${g} %`}</p>
                      </div>
                    ))}
                  </div>
                  <p className="soft small">
                    Por kilo vivo: costo por kilo dividido uno menos el margen. No incluye lo que
                    costó comprar la hacienda.
                  </p>
                </section>
              )}
            </>
          )}
        </>
      )}

      {view === 'Agricultura' &&
        (r.crops.length === 0 ? (
          <div className="empty">
            <p>No hay costos agrícolas en este período. Aparecen al registrar labores e insumos.</p>
          </div>
        ) : (
          <>
            <section className="stack">
              <h2>Por cultivo</h2>
              <Scroll>
                <table>
                  <thead>
                    <tr>
                      <th>Cultivo</th>
                      <th className="n">Hectáreas</th>
                      <th className="n">Costo</th>
                      <th className="n">Por hectárea</th>
                      <th className="n">Cosecha</th>
                      <th className="n">Por tonelada</th>
                      <th className="n">Margen bruto</th>
                      <th className="n">Margen neto</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.crops.map((x) => (
                      <tr key={x.cropId}>
                        <td>
                          {crop(x.cropId)}
                          <span className="soft small">
                            {' '}
                            · {data.campaigns.find((c) => c.id === x.campaignId)?.name}
                          </span>
                        </td>
                        <td className="n">{num(x.areaHa, 1)}</td>
                        <td className="n">{m(x.cost)}</td>
                        <td className="n">{m(x.perHa)}</td>
                        <td className="n">
                          {x.tons > 0 ? (
                            `${num(x.tons, 1)} t`
                          ) : (
                            <span className="soft">Sin cosecha</span>
                          )}
                        </td>
                        <td className="n">{maybe(x.perTon, '')}</td>
                        <td className="n">
                          {x.income === 0 ? (
                            <span className="soft">Sin ingresos</span>
                          ) : (
                            maybe(x.grossMargin, 'Falta el precio')
                          )}
                        </td>
                        <td className="n">{x.income === 0 ? '' : maybe(x.result, '')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Scroll>
              <p className="soft small">
                El margen bruto resta los costos variables; el neto resta todos. El ingreso suma las
                ventas, el grano que comió la hacienda y el cambio de lo guardado o entregado sin
                liquidar, al precio de referencia. Lo que salió directo del lote cuenta cuando se
                factura a ese cultivo.
              </p>
            </section>
            <section className="stack">
              <h2>En qué gasta cada cultivo</h2>
              <Scroll>
                <table>
                  <thead>
                    <tr>
                      <th>Tipo de costo, por hectárea</th>
                      {r.crops.map((x) => (
                        <th key={x.cropId} className="n">
                          {crop(x.cropId)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {r.byConcept
                      .filter(([c]) => r.crops.some((x) => x.byConcept.some(([y]) => y === c)))
                      .map(([c]) => (
                        <tr key={c}>
                          <td>{CONCEPTS[c]}</td>
                          {r.crops.map((x) => (
                            <td key={x.cropId} className="n">
                              {m((x.byConcept.find(([y]) => y === c)?.[1] ?? 0) / x.areaHa)}
                            </td>
                          ))}
                        </tr>
                      ))}
                  </tbody>
                </table>
              </Scroll>
            </section>
          </>
        ))}

      {view === 'Presupuesto' && (
        <div className="cols">
          <section className="stack">
            <div className="row between">
              <h2>Real contra presupuesto</h2>
              {write && <button onClick={() => act('budget')}>Cargar presupuesto</button>}
            </div>
            {budget.length === 0 ? (
              <div className="empty">
                <p>
                  No hay presupuesto en este período. Cargalo por mes y te avisamos si algo se
                  desvía más del 10 %.
                </p>
              </div>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Concepto</th>
                    <th className="n">Presupuesto</th>
                    <th className="n">Real</th>
                    <th className="n">Diferencia</th>
                  </tr>
                </thead>
                <tbody>
                  {budget.map((d) => (
                    <tr key={d.line}>
                      <td>
                        {budgetLabel(d.line)} {d.alert && <span className="tag bad">Desviado</span>}
                      </td>
                      <td className="n">{m(d.budget)}</td>
                      <td className="n">{m(d.actual)}</td>
                      <td className="n">
                        {d.percent >= 0 ? '+' : '−'}
                        {num(Math.abs(d.percent))} %
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {budget.length > 0 && (
              <p className="soft small">Compara solo los meses que tienen presupuesto.</p>
            )}
          </section>
          <section className="stack">
            <h2>Próximos 6 meses</h2>
            {next === null ? (
              <p className="soft">Hace falta al menos un mes completo con datos para proyectar.</p>
            ) : (
              <>
                <table>
                  <thead>
                    <tr>
                      <th>Mes</th>
                      <th className="n">Ventas</th>
                      <th className="n">Costos</th>
                      <th className="n">Resultado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {next.months.map((x) => (
                      <tr key={x.month}>
                        <td>{monthName(x.month)}</td>
                        <td className="n">{m(x.income)}</td>
                        <td className="n">{m(x.cost)}</td>
                        <td className="n">{m(x.result)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="soft small">
                  Usa el presupuesto donde está cargado. En lo demás, el promedio de{' '}
                  {next.basis === 1
                    ? 'el último mes completo'
                    : `los últimos ${next.basis} meses completos`}
                  , sin inflación ni estacionalidad.
                </p>
              </>
            )}
          </section>
        </div>
      )}

      {view === 'Simulador' && <Simulator economics={e} report={r} />}

      {view === 'Imputaciones' && (
        <section className="stack">
          <h2>De dónde sale cada costo</h2>
          <p className="soft">
            Cada renglón viene de un registro. Si quedó mal cargado, corregí a quién le toca: el
            registro original no cambia y queda tu motivo.
          </p>
          {listed.length === 0 && (
            <div className="empty">
              <p>Todavía no hay imputaciones.</p>
            </div>
          )}
          <ul className="log wide">
            {listed.slice(0, shown).map((x, i) => (
              <li key={`${x.key}${x.on}${i}`}>
                <div>
                  <h3>{x.label}</h3>
                  <p className="num">
                    <strong>
                      {x.amount === null ? 'Sin precio' : formatMoney(x.amount, x.currency)}
                    </strong>{' '}
                    <span className="soft small">
                      {formatDate(x.on)} · {CONCEPTS[x.concept]} ·{' '}
                      {BEHAVIOR_LABELS[x.behavior].toLowerCase()} · {targetName(x)}
                    </span>
                  </p>
                  {x.excluded && <span className="tag">No cuenta como costo</span>}
                  {x.corrected && <p className="soft small">Corregido: {x.corrected}</p>}
                </div>
                {write && (
                  <div className="row act">
                    <button
                      className="plain"
                      onClick={() =>
                        act('costCorrect', {
                          key: x.key,
                          label: `${x.label}, ${x.amount === null ? 'sin precio' : formatMoney(x.amount, x.currency)}, ${formatDate(x.on)}`,
                        })
                      }
                    >
                      Corregir
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {(shown < listed.length || (e.entries.length === 200 && entries === e.entries)) && (
            <div>
              <button
                onClick={() => {
                  setShown(shown + PAGE);
                  if (shown + PAGE >= 200 && entries === e.entries)
                    api.costs(orgId).then(
                      (rows) => {
                        setAll({ revision: data.revision, rows });
                        setProblem(null);
                      },
                      (x) => setProblem(messageOf(x)),
                    );
                }}
              >
                Ver más
              </button>
            </div>
          )}
          {problem && (
            <p className="notice error" role="alert">
              {problem}
            </p>
          )}
          <h2>Historia</h2>
          <History only={['cost', 'asset', 'budget']} />
        </section>
      )}

      {view === 'Supuestos' && (
        <>
          <div className="cols">
            <section className="stack">
              <div className="row between">
                <h2>Precios de referencia</h2>
                {write && <button onClick={() => act('costPrice')}>Cargar precio</button>}
              </div>
              {e.prices.length === 0 ? (
                <p className="soft">
                  Hacen falta para valuar la hacienda y calcular el resultado. No los buscamos en
                  línea.
                </p>
              ) : (
                <table>
                  <tbody>
                    {e.prices.map((p) => (
                      <tr key={p.kind + p.key}>
                        <td>
                          {p.kind === 'cattle'
                            ? CATEGORY_LABELS[p.key as Category].many
                            : CROP_LABELS[p.key as keyof typeof CROP_LABELS]}
                          <span className="soft small">
                            {' '}
                            · {formatDate(p.on)}, {p.source}
                          </span>
                        </td>
                        <td className="n">
                          {formatMoney(p.price, p.currency)} por{' '}
                          {p.kind === 'cattle' ? 'kilo' : 'tonelada'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
            <section className="stack">
              <div className="row between">
                <h2>Gastos compartidos</h2>
                {write && <button onClick={() => act('costRule')}>Definir reparto</button>}
              </div>
              {e.rules.filter((x) => x.farmId === farm.id).length === 0 ? (
                <p className="soft">
                  Sin una regla, lo que no es de un rodeo ni de un cultivo queda sin repartir.
                </p>
              ) : (
                <table>
                  <tbody>
                    {e.rules
                      .filter((x) => x.farmId === farm.id)
                      .map((x) => (
                        <tr key={x.scope}>
                          <td>
                            {x.scope === 'all'
                              ? 'Todos los demás'
                              : x.scope in CONCEPTS
                                ? CONCEPTS[x.scope as keyof typeof CONCEPTS]
                                : (e.centers.find((c) => c.id === x.scope)?.name ??
                                  'Centro anulado')}
                          </td>
                          <td className="n">
                            {num(Number(x.cattlePercent), 2)} % ganadería,{' '}
                            {num(100 - Number(x.cattlePercent), 2)} % agricultura
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              )}
              {e.rules.some((x) => x.farmId === farm.id && x.scope === 'all') && (
                <p className="soft small">
                  Alimento, sanidad, reproducción y pasturas van enteros a ganadería; semillas,
                  agroquímicos y cosecha, a agricultura. Una regla propia los cambia.
                </p>
              )}
            </section>
          </div>
          <div className="cols">
            <section className="stack">
              <div className="row between">
                <h2>Bienes que se amortizan</h2>
                {write && (
                  <div className="row">
                    {e.assets.some((a) => a.farmId === farm.id && !a.retiredOn) && (
                      <button className="plain" onClick={() => act('assetRetire')}>
                        Dar de baja
                      </button>
                    )}
                    <button onClick={() => act('asset')}>Agregar bien</button>
                  </div>
                )}
              </div>
              {e.assets.filter((a) => a.farmId === farm.id).length === 0 ? (
                <p className="soft">
                  Galpones, máquinas o mejoras: su valor se reparte en los años que duran.
                </p>
              ) : (
                <table>
                  <tbody>
                    {e.assets
                      .filter((a) => a.farmId === farm.id)
                      .map((a) => (
                        <tr key={a.id}>
                          <td>
                            {a.name}
                            <span className="soft small">
                              {' '}
                              · {formatDate(a.boughtOn)}, {a.lifeYears} años
                            </span>
                          </td>
                          <td className="n">
                            {a.retiredOn
                              ? `De baja el ${formatDate(a.retiredOn)}`
                              : `Quedan ${formatMoney(Math.round(Number(a.book)), a.currency)} de ${formatMoney(a.cost, a.currency)}`}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              )}
            </section>
            <section className="stack">
              <div className="row between">
                <h2>Centros y actividades</h2>
                {write && <button onClick={() => act('costCenter')}>Agregar centro</button>}
              </div>
              {centers.length === 0 && (
                <p className="soft">Opcionales: agrupan los gastos como los mirás vos.</p>
              )}
              <table>
                <tbody>
                  {centers.map((c) => (
                    <tr key={c.id}>
                      <td style={{ paddingLeft: c.depth * 24 }}>{c.name}</td>
                      <td className="n soft">
                        {e.units.filter((u) => u.centerId === c.id).length} asignados
                      </td>
                    </tr>
                  ))}
                  {data.herds
                    .filter((h) => h.farmId === farm.id)
                    .map((h) => {
                      const a = e.units.find((u) => u.refId === h.id)?.activity;
                      return (
                        <tr key={h.id}>
                          <td>Rodeo {h.name}</td>
                          <td className="n">
                            {a ? ACTIVITY_LABELS[a] : <span className="soft">Sin actividad</span>}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
              {write && (
                <div>
                  <button className="plain" onClick={() => act('costUnit')}>
                    Cambiar actividad o centro
                  </button>
                </div>
              )}
            </section>
          </div>
          <section className="stack">
            <div className="row between">
              <h2>Costo de oportunidad</h2>
              {write && <button onClick={() => act('costOpportunity')}>Cargar supuestos</button>}
            </div>
            <p>
              {chance
                ? `En este período, ${m(chance.total)}: ${m(chance.land)} por la tierra y ${m(chance.capital)} por el capital.`
                : 'Lo que dejás de ganar por usar tierra y capital propios.'}{' '}
              <span className="soft">No es un gasto: nunca se suma a los costos.</span>
            </p>
          </section>
        </>
      )}
    </>
  );

  function Alerts() {
    const notes = [
      ...off.map((d) => ({
        id: d.line,
        tone: 'bad',
        text: `${budgetLabel(d.line)}: ${m(d.actual)} contra ${m(d.budget)} presupuestados (${d.percent >= 0 ? '+' : '−'}${num(Math.abs(d.percent))} %).`,
        action: 'Ver presupuesto',
        go: () => setView('Presupuesto'),
      })),
      ...e!.duplicates.map((d) => ({
        id: d.key,
        tone: 'warn',
        text: `Puede estar dos veces: ${d.label} y ${d.otherLabel}, por ${formatMoney(d.amount, d.currency)}.`,
        action: 'Revisar',
        go: () =>
          act('costCorrect', {
            key: d.key,
            off: '1',
            label: `${d.label}, ${formatMoney(d.amount, d.currency)}. Se parece a: ${d.otherLabel}`,
          }),
      })),
      ...(r.pending > 0.5
        ? [
            {
              id: 'pending',
              tone: '',
              text: `${m(r.pending)} de gastos compartidos sin repartir entre ganadería y agricultura.`,
              action: 'Definir reparto',
              go: () => act('costRule'),
            },
          ]
        : []),
      ...(r.missing > 0
        ? [
            {
              id: 'missing',
              tone: 'warn',
              text: `El costo real es mayor: ${r.missing === 1 ? 'hay un registro' : `hay ${r.missing} registros`} sin precio o sin cotización del dólar para su fecha.`,
              action: 'Ver imputaciones',
              go: () => setView('Imputaciones'),
            },
          ]
        : []),
      ...(k.unpriced.length > 0
        ? [
            {
              id: 'grain',
              tone: '',
              text: `Hay grano guardado sin precio de referencia: ${k.unpriced.map((c) => CROP_LABELS[c].toLowerCase()).join(', ')}.`,
              action: 'Cargar precio',
              go: () => act('costPrice', { what: `grain:${k.unpriced[0]}` }),
            },
          ]
        : []),
      ...(k.lacking.length > 0
        ? [
            {
              id: 'lacking',
              tone: '',
              text: `Sin una pesada y un precio de referencia no se valúan: ${k.lacking.map((c) => CATEGORY_LABELS[c].many).join(', ')}.`,
              action: 'Ver supuestos',
              go: () => setView('Supuestos'),
            },
          ]
        : []),
    ];
    const loose = e!.unlinked;
    if (notes.length === 0 && loose.count === 0) return null;
    return (
      <section className="stack">
        <h2>Para revisar</h2>
        <ul className="log wide">
          {notes.map((n) => (
            <li key={n.id}>
              <div>
                {n.tone && (
                  <span className={`tag ${n.tone}`}>
                    {n.tone === 'bad' ? 'Desvío' : 'Atención'}
                  </span>
                )}
                <p>{n.text}</p>
              </div>
              {write && (
                <div className="row act">
                  <button className="plain" onClick={n.go}>
                    {n.action}
                  </button>
                </div>
              )}
            </li>
          ))}
          {loose.count > 0 && (
            <li>
              <p>
                {loose.count === 1
                  ? 'Una factura de insumos'
                  : `${loose.count} renglones de insumos`}{' '}
                sin pedido ni destino{loose[currency] === null ? '' : `, por ${m(loose[currency])}`}
                . No {loose.count === 1 ? 'suma' : 'suman'} al costo hasta que se registre el
                consumo.
              </p>
            </li>
          )}
        </ul>
      </section>
    );
  }
  function Share({
    title,
    rows,
  }: {
    title: string;
    rows: { id: string; name: string; cost: number; headDays: number; perHeadYear: number }[];
  }) {
    return (
      <section className="stack">
        <h2>{title}</h2>
        <table>
          <thead>
            <tr>
              <th />
              <th className="n">Costo</th>
              <th className="n">Por cabeza y año</th>
            </tr>
          </thead>
          <tbody>
            {rows
              .sort((a, b) => b.cost - a.cost)
              .map((x) => (
                <tr key={x.id}>
                  <td>{x.name}</td>
                  <td className="n">{m(x.cost)}</td>
                  <td className="n">{m(x.perHeadYear)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </section>
    );
  }
}
const Pair = ({ label, value }: { label: string; value: string }) => (
  <tr>
    <td>{label}</td>
    <td className="n">{value}</td>
  </tr>
);

/** Cuenta de engorde por caravana. Las que no se pueden calcular se cuentan, con el motivo. */
function Tags({
  rows,
  name,
  herd,
  m,
}: {
  rows: AnimalResult[];
  name: (id: string) => string;
  herd: (id: string) => string;
  m: (v: number) => string;
}) {
  const [shown, setShown] = useState(10);
  const done = rows.filter((x) => x.result !== null).sort((a, b) => b.result! - a.result!);
  const gaps = Map.groupBy(
    rows.filter((x) => x.gap !== null),
    (x) => x.gap!,
  );
  return (
    <section className="stack">
      <h2>Por caravana</h2>
      {done.length > 0 && (
        <Scroll>
          <table>
            <thead>
              <tr>
                <th>Caravana</th>
                <th>Entre pesadas</th>
                <th className="n">Kilos ganados</th>
                <th className="n">Por día</th>
                <th className="n">Valen hoy</th>
                <th className="n">Costo</th>
                <th className="n">Resultado</th>
              </tr>
            </thead>
            <tbody>
              {done.slice(0, shown).map((x) => (
                <tr key={x.animalId}>
                  <td>
                    {name(x.animalId)}
                    <span className="soft small"> · {herd(x.herdId)}</span>
                  </td>
                  <td className="num">
                    {formatDate(x.from!)} al {formatDate(x.to!)}
                  </td>
                  <td className="n">{num(x.gain!, 1)} kg</td>
                  <td className="n">{num(x.perDay!, 2)} kg</td>
                  <td className="n">{m(x.value!)}</td>
                  <td className="n">{m(x.cost!)}</td>
                  <td className="n">{m(x.result!)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Scroll>
      )}
      {done.length > shown && (
        <div>
          <button onClick={() => setShown(shown + PAGE)}>
            Ver más, quedan {num(done.length - shown)}
          </button>
        </div>
      )}
      {gaps.size > 0 && (
        <p className="soft">
          Sin calcular:{' '}
          {[...gaps]
            .map(([g, l]) => `${num(l.length)} (${ANIMAL_GAPS[g].toLowerCase()})`)
            .join(', ')}
          .
        </p>
      )}
      <p className="soft small">
        Kilos ganados al precio de referencia de hoy, menos lo que costó un animal promedio de su
        rodeo en esos días. No es un gasto medido por animal, y no incluye compra, venta ni crías.
      </p>
    </section>
  );
}
