'use client';
import { useState } from 'react';
import {
  formatMoney,
  NO_CHANGE,
  SCENARIO_LABELS,
  simulate,
  type CostReport,
  type Economics,
  type Scenario,
} from '@estancia/domain';

const KEYS = Object.keys(SCENARIO_LABELS) as (keyof Scenario)[];

/** Todo pasa en la pantalla: no hay ningún comando que guarde un escenario. */
export function Simulator({ economics, report }: { economics: Economics; report: CostReport }) {
  const [change, setChange] = useState<Scenario>(NO_CHANGE);
  const { base, changed } = simulate(economics, report, change);
  const after = changed ?? base;
  const m = (v: number) => formatMoney(Math.round(v), report.currency);
  const touched = KEYS.some((k) => change[k] !== 0);
  return (
    <div className="cols">
      <section className="stack">
        <h2>¿Qué cambia?</h2>
        {KEYS.map((k) => (
          <div key={k} className="slide">
            <span>{SCENARIO_LABELS[k]}</span>
            <output className="num">
              {change[k] > 0 ? '+' : change[k] < 0 ? '−' : ''}
              {Math.abs(change[k])} %
            </output>
            <input
              type="range"
              aria-label={SCENARIO_LABELS[k]}
              aria-valuetext={`${change[k]} %`}
              min={-50}
              max={100}
              step={5}
              value={change[k]}
              onChange={(e) => setChange({ ...change, [k]: Number(e.target.value) })}
            />
          </div>
        ))}
        {touched && (
          <div>
            <button onClick={() => setChange(NO_CHANGE)}>Volver a lo registrado</button>
          </div>
        )}
      </section>
      <section className="stack" aria-live="polite">
        <h2>Ventas menos costos</h2>
        <p className="figure num" style={{ fontSize: 44 }}>
          {m(after.result)}
        </p>
        <table>
          <thead>
            <tr>
              <th />
              <th className="n">Registrado</th>
              <th className="n">Simulado</th>
            </tr>
          </thead>
          <tbody>
            {(
              [
                ['Ventas', 'income'],
                ['Costos', 'cost'],
                ['Resultado', 'result'],
              ] as const
            ).map(([label, k]) => (
              <tr key={k}>
                <td>{label}</td>
                <td className="n">{m(base[k])}</td>
                <td className="n">{m(after[k])}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="soft small">
          Supone que vendés en proporción a lo que producís y que comen lo mismo. El tipo de cambio
          mueve solo lo que está en la otra moneda. Nada de esto se guarda ni toca la contabilidad.
        </p>
      </section>
    </div>
  );
}
