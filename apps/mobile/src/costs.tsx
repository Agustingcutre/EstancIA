import { useState } from 'react';
import { Text, View } from 'react-native';
import {
  ACTIVITY_LABELS,
  addMonths,
  budgetLabel,
  byActivity,
  byAnimal,
  capital,
  CATEGORY_LABELS,
  CONCEPTS,
  costReport,
  CROP_LABELS,
  deviations,
  formatDate,
  formatMoney,
  NO_CHANGE,
  SCENARIO_LABELS,
  simulate,
  type CostScope,
  type Currency,
  type Scenario,
} from '@estancia/domain';
import { useStart } from './add';
import { useFarm, type Act } from './screens';
import { Button, Choice, color, Heading, Notice, s, Tag, Title } from './ui';

export const COST_VIEWS = ['Resumen', 'Simulador', 'Imputaciones', 'Supuestos'] as const;
export type CostView = (typeof COST_VIEWS)[number];
const num = (v: number, digits = 0) =>
  v.toLocaleString('es-AR', { maximumFractionDigits: digits }).replace('-', '−');
const signed = (v: number) => `${v >= 0 ? '+' : '−'}${num(Math.abs(v))} %`;

/** Lo mismo que calcula la web, con lo último que se bajó: también anda sin señal. */
export function CostsScreen({
  act,
  view,
  setView,
}: {
  act: Act;
  view: CostView;
  setView: (v: CostView) => void;
}) {
  const { data, farm, allowed, today } = useFarm();
  const start = useStart();
  const [months, setMonths] = useState('12');
  const [currency, setCurrency] = useState<Currency>('ARS');
  const [change, setChange] = useState<Scenario>(NO_CHANGE);
  const { economics: e } = data;
  if (!e) return <Notice>Los costos los ve quien administra toda la organización.</Notice>;
  const write = allowed('finance.write');
  const now = today.slice(0, 7);
  const scope: CostScope = {
    from: addMonths(now, 1 - Number(months)),
    to: now,
    currency,
    farmId: farm.id,
  };
  const r = costReport(e, data, scope);
  const m = (v: number) =>
    formatMoney((Math.abs(v) >= 100 ? Math.round(v) : Math.round(v * 100) / 100) || 0, currency);
  const herd = (id: string | null) => data.herds.find((h) => h.id === id)?.name ?? 'Rodeo';
  const crop = (id: string | null) => {
    const c = data.crops.find((x) => x.id === id);
    return c
      ? `${CROP_LABELS[c.crop]}, ${data.paddocks.find((p) => p.id === c.paddockId)?.name ?? ''}`
      : 'Cultivo';
  };
  const row = (label: string, value: string, key = label) => (
    <View key={key} style={[s.line, s.between]}>
      <Text style={[s.body, { flex: 1 }]}>{label}</Text>
      <Text style={[s.label, { flexShrink: 1, textAlign: 'right' }]}>{value}</Text>
    </View>
  );
  const measured = r.herds.filter((h) => h.kilos !== null);
  const kilos = measured.reduce((n, h) => n + h.kilos!, 0);
  const tags = byAnimal(e, r, data.animals, data.weights);
  const ranked = tags.filter((x) => x.result !== null).sort((a, b) => b.result! - a.result!);
  const tag = (id: string) => {
    const a = data.animals.find((x) => x.id === id);
    return a?.visualTag ?? a?.eid ?? 'Sin número';
  };
  const k = capital(e, currency, farm.id);
  const off = deviations(e, r).filter((d) => d.alert);
  const { base, changed } = simulate(e, r, change);
  const after = changed ?? base;
  const biggest = Math.max(...r.byConcept.map(([, v]) => v), 1);
  const entries = e.entries.filter((x) => x.farmId === null || x.farmId === farm.id);
  return (
    <>
      <Title>Costos</Title>
      {write && (
        <View style={{ gap: 10 }}>
          <Text style={s.body}>
            Cargá acá lo que pagaste o te facturaron. Lo demás se suma solo.
          </Text>
          <Button primary title="Agregar un gasto" onPress={() => start('expense')} />
          <Button title="Cargar una factura" onPress={() => start('billIn')} />
        </View>
      )}
      <View style={[s.row, { gap: 8 }]} role="group" aria-label="Vista">
        {COST_VIEWS.map((v) => (
          <Button key={v} title={v} selected={v === view} onPress={() => setView(v)} />
        ))}
      </View>
      {(view === 'Resumen' || view === 'Simulador') && (
        <>
          <Choice
            label="Período"
            value={months}
            onChange={setMonths}
            options={[
              { id: '1', name: 'Este mes' },
              { id: '6', name: '6 meses' },
              { id: '12', name: '12 meses' },
            ]}
          />
          <Choice
            label="Moneda"
            value={currency}
            onChange={(v) => setCurrency(v as Currency)}
            options={[
              { id: 'ARS', name: 'Pesos' },
              { id: 'USD', name: 'Dólares' },
            ]}
          />
        </>
      )}
      {view === 'Resumen' && (
        <>
          <View>
            <Text style={[s.figure, { fontSize: 36, lineHeight: 42 }]}>{m(r.total)}</Text>
            <Text style={s.soft}>Costo del período, sin IVA</Text>
          </View>
          {off.map((d) => (
            <Notice key={d.line} tone="error">
              {`${budgetLabel(d.line)}: ${signed(d.percent)} contra el presupuesto.`}
            </Notice>
          ))}
          {e.duplicates.map((d) => (
            <View key={d.key} style={[s.line, { gap: 6 }]}>
              <View style={s.row}>
                <Tag tone="warn">Puede estar dos veces</Tag>
              </View>
              <Text style={s.body}>
                {`${d.label} y ${d.otherLabel}, por ${formatMoney(d.amount, d.currency)}`}
              </Text>
              {write && (
                <View style={[s.row, { marginLeft: -8 }]}>
                  <Button
                    plain
                    title="Revisar"
                    onPress={() => act('costCorrect', { key: d.key, off: '1' })}
                  />
                </View>
              )}
            </View>
          ))}
          {r.missing > 0 && (
            <Notice tone="warn">
              {`El costo real es mayor: ${r.missing === 1 ? 'hay un registro' : `hay ${r.missing} registros`} sin precio o sin cotización.`}
            </Notice>
          )}
          <View>
            {row(
              'Por kilo de carne producido',
              kilos > 0 ? m(measured.reduce((n, h) => n + h.cost, 0) / kilos) : 'Faltan pesadas',
            )}
            {row('Capital inmovilizado', m(k.total))}
            {row('Costos fijos', m(r.fixed))}
            {row('Sin repartir', m(r.pending))}
          </View>
          {k.lacking.length > 0 && (
            <Text style={s.soft}>
              {`Sin valuar: ${k.lacking.map((c) => CATEGORY_LABELS[c].many).join(', ')}. Falta una pesada o un precio.`}
            </Text>
          )}
          <View style={{ gap: 12 }}>
            <Heading>En qué se va</Heading>
            {r.byConcept.length === 0 && (
              <Text style={s.body}>Todavía no hay costos en este período.</Text>
            )}
            {r.byConcept.map(([c, v]) => (
              <View key={c} style={{ gap: 5 }}>
                <View style={s.between}>
                  <Text style={[s.body, { flex: 1 }]}>{CONCEPTS[c]}</Text>
                  <Text style={s.label}>{m(v)}</Text>
                </View>
                <View
                  style={{
                    height: 8,
                    borderRadius: 4,
                    backgroundColor: color.brand,
                    width: `${Math.max(1, (v / biggest) * 100)}%`,
                  }}
                />
              </View>
            ))}
          </View>
          <View>
            <Heading>Rodeos y cultivos</Heading>
            {r.herds.map((h) => (
              <View key={h.herdId} style={[s.line, { gap: 4 }]}>
                <View style={s.between}>
                  <Text style={[s.label, { flex: 1 }]}>{herd(h.herdId)}</Text>
                  <Text style={s.label}>{m(h.cost)}</Text>
                </View>
                <Text style={s.soft}>
                  {[
                    h.perHeadYear === null ? '' : `${m(h.perHeadYear)} por cabeza y año`,
                    h.perKilo === null ? '' : `${m(h.perKilo)} por kilo`,
                    h.perBorn === null ? '' : `${m(h.perBorn)} por ternero nacido`,
                    h.result === null
                      ? 'Resultado: faltan pesadas o precios'
                      : `Resultado: ${m(h.result)}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </View>
            ))}
            {r.crops.map((x) => (
              <View key={x.cropId} style={[s.line, { gap: 4 }]}>
                <View style={s.between}>
                  <Text style={[s.label, { flex: 1 }]}>{crop(x.cropId)}</Text>
                  <Text style={s.label}>{m(x.cost)}</Text>
                </View>
                <Text style={s.soft}>
                  {`${m(x.perHa)} por hectárea${x.perTon === null ? '' : ` · ${m(x.perTon)} por tonelada`}${x.income === 0 ? '' : x.result === null ? ' · Margen neto: falta el precio del grano' : ` · Margen neto: ${m(x.result)}`}`}
                </Text>
              </View>
            ))}
          </View>
          {tags.length > 0 && (
            <View>
              <Heading>Por caravana</Heading>
              {ranked.slice(0, 10).map((x) => (
                <View key={x.animalId} style={[s.line, { gap: 4 }]}>
                  <View style={s.between}>
                    <Text style={[s.label, { flex: 1 }]}>{tag(x.animalId)}</Text>
                    <Text style={s.label}>{m(x.result!)}</Text>
                  </View>
                  <Text style={s.soft}>
                    {`${num(x.gain!, 1)} kg en ${x.days} días · Valen ${m(x.value!)} · Costo ${m(x.cost!)}`}
                  </Text>
                </View>
              ))}
              <Text style={[s.soft, { paddingTop: 8 }]}>
                {`${ranked.length} de ${tags.length} con cuenta${ranked.length > 10 ? ', acá las diez mejores' : ''}. Kilos ganados al precio de hoy, menos el costo de un animal promedio de su rodeo en esos días. No incluye compra, venta ni crías. Hacen falta dos pesadas y el precio de la categoría.`}
              </Text>
            </View>
          )}
          <View>
            <Heading>Por actividad</Heading>
            {byActivity(r).map((a) =>
              row(
                ACTIVITY_LABELS[a.activity],
                a.returnOnCost === null
                  ? 'Faltan datos'
                  : `${m(a.result!)}, ${num(a.returnOnCost, 1)} %`,
                a.activity,
              ),
            )}
            <Text style={s.soft}>Resultado, y qué parte es del costo.</Text>
          </View>
        </>
      )}
      {view === 'Simulador' && (
        <>
          <View>
            <Text style={[s.figure, { fontSize: 36, lineHeight: 42 }]}>{m(after.result)}</Text>
            <Text style={s.soft}>{`Ventas menos costos. Registrado: ${m(base.result)}`}</Text>
          </View>
          {(Object.keys(SCENARIO_LABELS) as (keyof Scenario)[]).map((key) => (
            <View key={key} style={[s.line, s.between]}>
              <Text style={[s.body, { flex: 1 }]}>{SCENARIO_LABELS[key]}</Text>
              <Button
                title="−"
                label={`Bajar ${SCENARIO_LABELS[key]}`}
                disabled={change[key] <= -50}
                onPress={() => setChange({ ...change, [key]: change[key] - 5 })}
              />
              <Text style={[s.label, { minWidth: 58, textAlign: 'center' }]}>
                {change[key] === 0 ? '0 %' : signed(change[key])}
              </Text>
              <Button
                title="+"
                label={`Subir ${SCENARIO_LABELS[key]}`}
                disabled={change[key] >= 100}
                onPress={() => setChange({ ...change, [key]: change[key] + 5 })}
              />
            </View>
          ))}
          <Text style={s.soft}>
            Supone que vendés en proporción a lo que producís y que comen lo mismo. No se guarda ni
            toca la contabilidad.
          </Text>
        </>
      )}
      {view === 'Imputaciones' && (
        <View>
          {entries.length === 0 && <Text style={s.body}>Todavía no hay imputaciones.</Text>}
          {entries.slice(0, 40).map((x, i) => (
            <View key={`${x.key}${i}`} style={[s.line, { gap: 4 }]}>
              <Text style={s.label}>{x.label}</Text>
              <Text style={s.body}>
                {x.amount === null ? 'Sin precio' : formatMoney(x.amount, x.currency)}
              </Text>
              <Text style={s.soft}>
                {`${formatDate(x.on)} · ${CONCEPTS[x.concept]} · ${
                  x.target === 'herd'
                    ? herd(x.targetId)
                    : x.target === 'crop'
                      ? crop(x.targetId)
                      : x.target === 'machine'
                        ? (data.machines.find((y) => y.id === x.targetId)?.name ?? 'Máquina')
                        : x.target === 'center'
                          ? (e.centers.find((y) => y.id === x.targetId)?.name ?? 'Centro anulado')
                          : 'Compartido'
                }${x.excluded ? ' · No cuenta como costo' : ''}`}
              </Text>
              {write && (
                <View style={[s.row, { marginLeft: -8 }]}>
                  <Button
                    plain
                    title="Corregir"
                    onPress={() => act('costCorrect', { key: x.key })}
                  />
                </View>
              )}
            </View>
          ))}
          {entries.length > 40 && <Text style={s.soft}>Las anteriores están en la web.</Text>}
        </View>
      )}
      {view === 'Supuestos' && (
        <>
          {write && (
            <View style={{ gap: 10 }}>
              <Button title="Cargar precio de referencia" onPress={() => act('costPrice')} />
              <Button title="Repartir gastos compartidos" onPress={() => act('costRule')} />
              <Button title="Cargar presupuesto" onPress={() => act('budget')} />
              <Button title="Actividad y centro de costo" onPress={() => act('costUnit')} />
              <Button title="Agregar centro de costo" onPress={() => act('costCenter')} />
              <Button title="Agregar un bien que se amortiza" onPress={() => act('asset')} />
              {e.assets.some((a) => a.farmId === farm.id && !a.retiredOn) && (
                <Button title="Dar de baja un bien" onPress={() => act('assetRetire')} />
              )}
              <Button title="Costo de oportunidad" onPress={() => act('costOpportunity')} />
            </View>
          )}
          <View>
            <Heading>Precios de referencia</Heading>
            {e.prices.length === 0 && <Text style={s.body}>No hay ninguno cargado.</Text>}
            {e.prices.map((p) =>
              row(
                p.kind === 'cattle'
                  ? CATEGORY_LABELS[p.key as keyof typeof CATEGORY_LABELS].many
                  : CROP_LABELS[p.key as keyof typeof CROP_LABELS],
                `${formatMoney(p.price, p.currency)} por ${p.kind === 'cattle' ? 'kilo' : 'tonelada'}`,
                p.kind + p.key,
              ),
            )}
          </View>
        </>
      )}
    </>
  );
}
