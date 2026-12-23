'use client';
import { useState } from 'react';
import {
  agenda,
  CROP_LABELS,
  cropStage,
  cropYield,
  formatDate,
  formatHa,
  formatQuantity,
  isOpen,
  STAGE_LABELS,
  WORK_LABELS,
} from '@estancia/domain';
import { useAct } from '@/components/actions';
import { History } from '@/components/history';
import { Agenda } from '@/components/tasks';
import { useOrg } from '@/lib/org';

export default function Farming() {
  const { data, farm, allowed } = useOrg();
  const act = useAct();
  const [chosen, setChosen] = useState<string | null>(null);
  if (!farm) return <p className="notice">Primero agregá un campo desde Hoy.</p>;
  if (!allowed('crop.read')) return <p className="notice">Tu rol no incluye la agricultura.</p>;
  const campaign = data.campaigns.find((c) => c.id === chosen) ?? data.campaigns[0];
  const paddocks = data.paddocks.filter((p) => p.farmId === farm.id);
  const crops = data.crops.filter((c) => c.farmId === farm.id && c.campaignId === campaign?.id);
  const works = data.works.filter((w) => crops.some((c) => c.id === w.cropId));
  const tasks = agenda(data, farm.id).filter((t) => isOpen(t) && t.kind === 'farm_work');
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
            <button onClick={() => act('planWork', { crop: crops[0]!.id })}>Planificar</button>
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
                      </div>
                      <div className="row act">
                        {write &&
                          stage !== 'harvested' &&
                          act2('Planificar', () => act('planWork', { crop: c.id }))}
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
            <h2>Lo que viene</h2>
            {tasks.length === 0 ? (
              <div className="empty">
                <p>No hay labores planificadas.</p>
              </div>
            ) : (
              <Agenda tasks={tasks} />
            )}
          </section>
        </div>
      )}
      {works.length > 0 && (
        <section className="stack">
          <h2>Labores hechas</h2>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Labor</th>
                  <th>Lote</th>
                  <th className="n">Superficie</th>
                  <th>Insumos</th>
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
          </div>
        </section>
      )}
      <section className="stack">
        <h2>Historia</h2>
        <History only={['crop', 'work']} />
      </section>
    </>
  );
}
