'use client';
import { Scroll } from '@/components/scroll';
import Link from 'next/link';
import { useState } from 'react';
import {
  agenda,
  costReport,
  CROP_LABELS,
  cropStage,
  cropYield,
  formatDate,
  formatHa,
  formatMoney,
  formatTons,
  formatQuantity,
  isOpen,
  relativeDay,
  todayIn,
  workGaps,
  STAGE_LABELS,
  WORK_LABELS,
} from '@estancia/domain';
import { qualityLine, tripName } from '@estancia/forms';
import { useAct } from '@/components/actions';
import { History } from '@/components/history';
import { Agenda } from '@/components/tasks';
import { useOrg } from '@/lib/org';

export default function Farming() {
  const { orgId, data, farm, allowed } = useOrg();
  const act = useAct();
  const [chosen, setChosen] = useState<string | null>(null);
  if (!farm) return <p className="notice">Primero agregá un campo desde Hoy.</p>;
  if (!allowed('crop.read')) return <p className="notice">Tu rol no incluye la agricultura.</p>;
  const campaign = data.campaigns.find((c) => c.id === chosen) ?? data.campaigns[0];
  const paddocks = data.paddocks.filter((p) => p.farmId === farm.id);
  const crops = data.crops.filter((c) => c.farmId === farm.id && c.campaignId === campaign?.id);
  const works = data.works.filter((w) => crops.some((c) => c.id === w.cropId));
  const tasks = agenda(data, farm.id).filter((t) => isOpen(t) && t.kind === 'farm_work');
  const today = todayIn(farm.timezone);
  const orders = data.workPlans
    .filter((p) => crops.some((c) => c.id === p.cropId))
    .flatMap((plan) => {
      const task = tasks.find((t) => t.id === plan.taskId);
      return task ? [{ plan, task, crop: crops.find((c) => c.id === plan.cropId)! }] : [];
    })
    .sort((a, b) => a.task.dueOn.localeCompare(b.task.dueOn));
  const silos = data.stock.flatMap((s) => {
    const item = data.items.find((i) => i.id === s.itemId);
    const place = data.warehouses.find((w) => w.id === s.warehouseId);
    return item?.kind === 'grain' && place?.farmId === farm.id && Number(s.quantity) > 0
      ? [{ ...s, item, place }]
      : [];
  });
  const trips = data.grainTrips.filter((x) => x.farmId === farm.id).slice(0, 6);
  // Desde que arranca la campaña hasta hoy: incluye lo que se vendió después de cosechar.
  const margins =
    data.economics && campaign
      ? costReport(data.economics, data, {
          from: campaign.startsOn.slice(0, 7),
          to: today.slice(0, 7),
          currency: 'ARS',
          farmId: farm.id,
        }).crops
      : [];
  const before = (c: (typeof crops)[number]) =>
    data.crops
      .filter((x) => x.paddockId === c.paddockId && x.id !== c.id)
      .map((x) => ({ x, on: data.campaigns.find((k) => k.id === x.campaignId)?.startsOn ?? '' }))
      .filter(({ on }) => on < (campaign?.startsOn ?? ''))
      .sort((a, b) => b.on.localeCompare(a.on))[0]?.x;
  const total = crops.reduce((n, c) => n + Number(c.areaHa), 0);
  const write = allowed('crop.write');
  const name = (id: string) => paddocks.find((p) => p.id === id)?.name ?? '';
  const act2 = (label: string, onClick: () => void) => (
    <button className="plain" onClick={onClick}>
      {label}
    </button>
  );
  return (
    <>
      <div className="head">
        <div>
          <h1>Agricultura</h1>
          {campaign && (
            <p className="num">
              Campaña {campaign.name}: {formatHa(Math.round(total * 100) / 100)} en {crops.length}{' '}
              {crops.length === 1 ? 'lote' : 'lotes'}.
            </p>
          )}
        </div>
        <div className="row">
          {write && <button onClick={() => act('campaign')}>Crear campaña</button>}
          {write && campaign && paddocks.length > 0 && (
            <button
              className={crops.length === 0 ? 'primary' : ''}
              onClick={() => act('crop', { campaign: campaign.id })}
            >
              Agregar cultivo
            </button>
          )}
          {crops.length > 0 && write && (
            <button onClick={() => act('planWork', { crop: crops[0]!.id })}>Hacer una orden</button>
          )}
          {crops.length > 0 && allowed('work.write') && (
            <button className="primary" onClick={() => act('work', { crop: crops[0]!.id })}>
              Registrar labor
            </button>
          )}
        </div>
      </div>
      {campaign && paddocks.length === 0 && (
        <p className="notice">Los lotes son los potreros del campo. Agregalos desde Mapa.</p>
      )}
      {data.campaigns.length > 1 && (
        <div className="filters">
          <select
            aria-label="Campaña"
            value={campaign?.id}
            onChange={(e) => setChosen(e.target.value)}
          >
            {data.campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                Campaña {c.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {!campaign ? (
        <div className="empty">
          <p>
            Todo empieza por una campaña, de julio a junio. Después agregá qué cultivo va en cada
            lote.
          </p>
        </div>
      ) : (
        <div className="cols">
          <section className="stack">
            <h2>Cultivos</h2>
            {crops.length === 0 ? (
              <div className="empty">
                <p>Todavía no hay cultivos en esta campaña.</p>
              </div>
            ) : (
              <ul className="log wide">
                {crops.map((c) => {
                  const stage = cropStage(c);
                  const kg = cropYield(c);
                  const previous = before(c);
                  const margin = margins.find((x) => x.cropId === c.id);
                  return (
                    <li key={c.id}>
                      <div>
                        <div className="row" style={{ gap: 8 }}>
                          <h3>
                            {CROP_LABELS[c.crop]}, {name(c.paddockId)}
                          </h3>
                          <span className={stage === 'harvested' ? 'tag good' : 'tag'}>
                            {STAGE_LABELS[stage]}
                          </span>
                        </div>
                        <p className="small soft">
                          {[
                            formatHa(c.areaHa),
                            c.variety,
                            c.sownOn && `sembrado desde el ${formatDate(c.sownOn)}`,
                            Number(c.sownHa) > 0 &&
                              Number(c.sownHa) < Number(c.areaHa) &&
                              `van ${formatHa(c.sownHa)} sembradas`,
                          ]
                            .filter(Boolean)
                            .join(', ')}
                          .
                        </p>
                        {kg !== null && (
                          <p>
                            <strong className="num">{formatQuantity(kg, 'kg')} por hectárea</strong>
                            <span className="soft small">
                              {' '}
                              ({formatQuantity(c.yieldKg, 'kg')} en {formatHa(c.harvestedHa)})
                            </span>
                          </p>
                        )}
                        {previous && (
                          <p className="small soft">
                            Antes en este lote: {CROP_LABELS[previous.crop].toLowerCase()}, campaña{' '}
                            {data.campaigns.find((k) => k.id === previous.campaignId)?.name}.
                          </p>
                        )}
                        {margin && margin.tons > 0 && (
                          <p className="small">
                            {margin.result === null ? (
                              <span className="soft">
                                Margen neto: falta el precio de referencia del grano guardado.
                              </span>
                            ) : (
                              <>
                                Margen neto{' '}
                                <strong className="num">
                                  {formatMoney(margin.result.toFixed(0), 'ARS')}
                                </strong>
                                <span className="soft">
                                  , {formatMoney((margin.result / margin.areaHa).toFixed(0), 'ARS')}{' '}
                                  por hectárea
                                </span>
                              </>
                            )}
                          </p>
                        )}
                      </div>
                      <div className="row act">
                        {write &&
                          stage !== 'harvested' &&
                          act2('Hacer una orden', () => act('planWork', { crop: c.id }))}
                        {allowed('work.write') &&
                          stage !== 'harvested' &&
                          act2('Registrar labor', () => act('work', { crop: c.id }))}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          <section className="stack">
            <h2>Órdenes de labor</h2>
            {orders.length === 0 ? (
              <div className="empty">
                <p>No hay órdenes abiertas en esta campaña.</p>
              </div>
            ) : (
              <>
                <Agenda tasks={orders.map((o) => o.task)} />
                <ul className="log wide">
                  {orders.map(({ plan, task, crop }) => (
                    <li key={plan.id}>
                      <p className="small">
                        <strong>Orden {plan.number}</strong>, {WORK_LABELS[plan.kind].toLowerCase()}{' '}
                        en {name(crop.paddockId)}{' '}
                        <span className="soft">{relativeDay(task.dueOn, today)}</span>
                      </p>
                      <Link className="act" href={`/o/${orgId}/agricultura/orden/${plan.id}`}>
                        Ver la hoja
                      </Link>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </div>
      )}
      {(silos.length > 0 || trips.length > 0 || crops.some((c) => Number(c.yieldKg) > 0)) &&
        allowed('stock.read') && (
          <section className="stack">
            <div className="row between">
              <h2>Granos guardados</h2>
              {silos.length > 0 && allowed('stock.consume') && (
                <div className="row">
                  <button onClick={() => act('grainDeliver')}>Entregar grano</button>
                  <button onClick={() => act('grainFeed')}>Pasar a alimento</button>
                </div>
              )}
            </div>
            {silos.length === 0 ? (
              <p className="soft">
                No hay grano guardado. Al registrar una cosecha podés elegir en qué depósito quedó.
              </p>
            ) : (
              <ul className="stock">
                {silos.map((s) => (
                  <li key={s.warehouseId + s.itemId}>
                    <div>
                      <h3>{s.item.name}</h3>
                      <p className="soft small">
                        {s.place.name}. Último movimiento {formatDate(s.lastMovementOn)}
                      </p>
                      {qualityLine(data, s) && <p className="small num">{qualityLine(data, s)}</p>}
                    </div>
                    <p className="qty num">{formatTons(s.quantity)}</p>
                  </li>
                ))}
              </ul>
            )}
            {(silos.length > 0 || trips.length > 0) && (
              <div className="row between">
                <h3>Últimas entregas</h3>
                {allowed('stock.consume') && (
                  <button onClick={() => act('grainTest')}>Cargar un análisis</button>
                )}
              </div>
            )}
            {trips.length === 0
              ? silos.length > 0 && <p className="soft">Todavía no salió grano del campo.</p>
              : null}
            {trips.length > 0 && (
              <ul className="log wide">
                {trips.map((x) => {
                  const quality = qualityLine(data, { deliveryId: x.eventId });
                  return (
                    <li key={x.eventId}>
                      <div>
                        <h3>{tripName(x, data)}</h3>
                        <p className={quality ? 'small num' : 'small soft'}>
                          {quality ?? 'Sin análisis cargado'}
                        </p>
                      </div>
                      {!quality && allowed('stock.consume') && (
                        <div className="row act">
                          <button
                            className="plain"
                            onClick={() => act('grainTest', { sample: x.eventId })}
                          >
                            Cargar análisis
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}
      {works.length > 0 && (
        <section className="stack">
          <h2>Labores hechas</h2>
          <Scroll>
            <table>
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Labor</th>
                  <th>Lote</th>
                  <th className="n">Superficie</th>
                  <th>Insumos</th>
                  <th>Contra la orden</th>
                  {allowed('cost.read') && <th className="n">Costo cargado</th>}
                </tr>
              </thead>
              <tbody>
                {works.map((w) => {
                  const c = crops.find((x) => x.id === w.cropId)!;
                  return (
                    <tr key={w.id}>
                      <td className="num">{formatDate(w.occurredOn)}</td>
                      <td>{WORK_LABELS[w.kind]}</td>
                      <td>
                        {CROP_LABELS[c.crop]}, {name(c.paddockId)}
                      </td>
                      <td className="n">{formatHa(w.areaHa)}</td>
                      <td>
                        {w.inputs
                          .map((i) => {
                            const item = data.items.find((x) => x.id === i.itemId);
                            return (
                              item && `${formatQuantity(i.quantity, item.unit)} de ${item.name}`
                            );
                          })
                          .join(', ')}
                      </td>
                      <td>
                        {w.order ? (
                          <>
                            Orden {w.order.number}
                            <br />
                            <span className="soft small">
                              {workGaps(w)
                                .map((g) => {
                                  const item = data.items.find((x) => x.id === g.itemId)?.name;
                                  return g.percent === null
                                    ? `${item}: no estaba pedido`
                                    : g.used === 0
                                      ? `${item}: no se usó`
                                      : `${item}: ${Math.abs(Math.round(g.percent))} % ${g.percent > 0 ? 'más' : 'menos'}`;
                                })
                                .join(', ') || 'Como se pidió'}
                            </span>
                          </>
                        ) : (
                          <span className="soft">Sin orden</span>
                        )}
                      </td>
                      {allowed('cost.read') && (
                        <td className="n">
                          {w.cost && `${w.currency} ${Number(w.cost).toLocaleString('es-AR')}`}
                        </td>
                      )}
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
        <History only={['crop', 'work', 'grain']} />
      </section>
    </>
  );
}
