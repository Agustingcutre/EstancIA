import { Text, View } from 'react-native';
import { contractPending, contractState, HAUL_LABELS, relativeDay } from '@estancia/domain';
import {
  fromReservation,
  haulFacts,
  haulName,
  reservationFacts,
  reservationName,
} from '@estancia/forms';
import { useFarm, type Act } from './screens';
import { Button, Heading, Notice, s, Tag, Title } from './ui';

/** Lo prometido y los camiones: lo que hace falta al cargar en la manga o en el silo. */
export function SalesScreen({ act }: { act: Act }) {
  const { data, farm, allowed, today } = useFarm();
  if (!allowed('stock.read')) return <Notice>Tu rol no incluye las ventas.</Notice>;
  const write = allowed('sale.write');
  const open = data.reservations.filter((r) => r.farmId === farm.id && contractPending(r));
  const own = data.hauls.filter((h) => h.farmId === farm.id && h.status !== 'cancelled');
  const hauls = [
    ...own.filter((h) => h.status === 'loaded'),
    ...own
      .filter((h) => h.status === 'planned')
      .sort((a, b) => a.plannedOn.localeCompare(b.plannedOn)),
    ...own.filter((h) => h.status === 'arrived').slice(0, 3),
  ];
  return (
    <>
      <Title>Reservas y viajes</Title>
      {write &&
        (data.partners.length === 0 ? (
          <Button primary title="Agregar comprador" onPress={() => act('partner')} />
        ) : (
          <Button primary title="Reservar una venta" onPress={() => act('saleReserve')} />
        ))}
      <Heading>Reservado</Heading>
      {open.length === 0 && (
        <Text style={s.body}>
          No hay nada reservado. Podés decirle al asistente «reservá 40 novillos para el
          frigorífico».
        </Text>
      )}
      {open.map((r) => {
        const toFix = r.pricing === 'open' && contractState(r).toFix > 0;
        const active = r.status === 'open';
        return (
          <View key={r.id} style={[s.line, { gap: 6 }]}>
            <Text style={s.label}>{reservationName(r, data)}</Text>
            {reservationFacts(r).map((x) => (
              <Text key={x} style={s.soft}>
                {x}
              </Text>
            ))}
            {active && r.deliverOn && (
              <View style={s.row}>
                <Tag tone={r.deliverOn < today ? 'error' : 'plain'}>
                  {`${r.deliverOn < today ? 'Entrega atrasada: era' : 'Entrega'} ${relativeDay(r.deliverOn, today)}`}
                </Tag>
              </View>
            )}
            <View style={[s.row, { marginLeft: -8 }]}>
              {toFix && write && (
                <Button
                  plain
                  title="Fijar precio"
                  onPress={() => act('saleFix', { reservation: r.id })}
                />
              )}
              {active && allowed(r.kind === 'cattle' ? 'cattle.write' : 'stock.consume') && (
                <Button
                  plain
                  title="Entregar"
                  onPress={() =>
                    act(r.kind === 'cattle' ? 'exit' : 'grainDeliver', fromReservation(r, data))
                  }
                />
              )}
              {active && write && (
                <Button
                  plain
                  title="Programar viaje"
                  onPress={() => act('haulPlan', { reservation: r.id })}
                />
              )}
              {active && write && (
                <Button
                  plain
                  title="Cerrar"
                  onPress={() => act('saleClose', { reservation: r.id })}
                />
              )}
            </View>
          </View>
        );
      })}
      <Heading>Viajes</Heading>
      {hauls.length === 0 && <Text style={s.body}>No hay viajes pendientes.</Text>}
      {write && <Button title="Programar un viaje" onPress={() => act('haulPlan')} />}
      {hauls.map((h) => {
        const r = open.find((x) => x.id === h.reservationId && x.status === 'open');
        const cattle = r ? r.kind === 'cattle' : data.cattle.some((c) => c.farmId === farm.id);
        const late = h.status === 'planned' && h.plannedOn < today;
        return (
          <View key={h.id} style={[s.line, { gap: 6 }]}>
            <Text style={s.label}>{haulName({ ...h, plate: null })}</Text>
            {haulFacts(h, data).map((x) => (
              <Text key={x} style={s.soft}>
                {x}
              </Text>
            ))}
            <View style={s.row}>
              <Tag tone={h.status === 'arrived' ? 'good' : late ? 'error' : 'plain'}>
                {late ? 'Carga atrasada' : HAUL_LABELS[h.status]}
              </Tag>
            </View>
            <View style={[s.row, { marginLeft: -8 }]}>
              {h.status === 'planned' && allowed(cattle ? 'cattle.write' : 'stock.consume') && (
                <Button
                  plain
                  title="Cargar el camión"
                  onPress={() =>
                    act(cattle ? 'exit' : 'grainDeliver', {
                      reason: 'sale',
                      ...(r ? fromReservation(r, data) : {}),
                      haul: h.id,
                    })
                  }
                />
              )}
              {h.status === 'loaded' && allowed('cattle.write') && (
                <Button
                  plain
                  title="Registrar llegada"
                  onPress={() => act('haulArrive', { haul: h.id })}
                />
              )}
              {h.status === 'planned' && write && (
                <Button plain title="Cancelar" onPress={() => act('haulCancel', { haul: h.id })} />
              )}
            </View>
          </View>
        );
      })}
    </>
  );
}
