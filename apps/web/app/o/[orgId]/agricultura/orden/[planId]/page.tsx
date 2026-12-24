'use client';
import { Scroll } from '@/components/scroll';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  CROP_LABELS,
  formatDate,
  formatHa,
  formatQuantity,
  TASK_STATUS_LABELS,
  times,
  WORK_LABELS,
} from '@estancia/domain';
import { useOrg } from '@/lib/org';

/** La hoja que se lleva quien hace la labor. Lo que pasó de verdad se registra después. */
export default function WorkOrder() {
  const { orgId, data, allowed } = useOrg();
  const { planId } = useParams<{ planId: string }>();
  const back = <Link href={`/o/${orgId}/agricultura`}>Volver a Agricultura</Link>;
  if (!allowed('crop.read')) return <p className="notice">Tu rol no incluye la agricultura.</p>;
  const plan = data.workPlans.find((p) => p.id === planId);
  const crop = data.crops.find((c) => c.id === plan?.cropId);
  if (!plan || !crop)
    return (
      <div className="empty">
        <p>Esa orden ya se hizo, se canceló o no existe.</p>
        <p>{back}</p>
      </div>
    );
  const task = data.tasks.find((t) => t.id === plan.taskId);
  const paddock = data.paddocks.find((p) => p.id === crop.paddockId);
  const machine = data.machines.find((m) => m.id === plan.machineId);
  const person = data.people.find((p) => p.userId === task?.assigneeId);
  const facts: [string, string | null | undefined][] = [
    ['Campo', data.farms.find((f) => f.id === crop.farmId)?.name],
    ['Lote', paddock?.name],
    ['Cultivo', [CROP_LABELS[crop.crop], crop.variety].filter(Boolean).join(', ')],
    ['Superficie', formatHa(plan.areaHa)],
    ['Fecha prevista', task && formatDate(task.dueOn)],
    ['Estado', task && TASK_STATUS_LABELS[task.status]],
    ['Responsable', person?.name],
    ['Contratista', plan.contractor],
    ['Máquina', machine?.name],
    ['Nota', plan.note],
  ];
  return (
    <>
      <div className="head">
        <div>
          <h1>Orden de labor {plan.number}</h1>
          <p>{WORK_LABELS[plan.kind]}</p>
        </div>
        <div className="row no-print">
          {back}
          <button className="primary" onClick={() => window.print()}>
            Imprimir o guardar PDF
          </button>
        </div>
      </div>
      <dl className="facts">
        {facts.map(
          ([k, v]) =>
            v && (
              <div key={k} style={{ display: 'contents' }}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ),
        )}
      </dl>
      <section className="stack report">
        <h2>Insumos</h2>
        {plan.inputs.length === 0 ? (
          <p>Esta labor no lleva insumos.</p>
        ) : (
          <Scroll>
            <table>
              <thead>
                <tr>
                  <th>Producto</th>
                  <th className="n">Por hectárea</th>
                  <th className="n">Total a retirar</th>
                  <th className="only-print-cell">Usado</th>
                </tr>
              </thead>
              <tbody>
                {plan.inputs.map((x) => {
                  const item = data.items.find((i) => i.id === x.itemId);
                  return (
                    item && (
                      <tr key={x.itemId}>
                        <td>{item.name}</td>
                        <td className="n">{formatQuantity(x.perHa, item.unit)}</td>
                        <td className="n">
                          {formatQuantity(times(x.perHa, plan.areaHa), item.unit)}
                        </td>
                        <td className="only-print-cell" />
                      </tr>
                    )
                  );
                })}
              </tbody>
            </table>
          </Scroll>
        )}
        <p className="small soft">
          Las dosis las indicó quien planificó la labor. EstancIA no recomienda productos ni dosis.
        </p>
      </section>
      <div className="only-print signs">
        <p>Fecha y hora de inicio:</p>
        <p>Hectáreas hechas:</p>
        <p>Viento, temperatura y humedad:</p>
        <p>Firma de quien la hizo:</p>
      </div>
    </>
  );
}
