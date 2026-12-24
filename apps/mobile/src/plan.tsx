import { Text, View } from 'react-native';
import { formatDate, formatMoney, planPrice, planStatusText, todayIn } from '@estancia/domain';
import { useFarm, type Act } from './screens';
import { Button, Heading, Notice, s, Tag, Title } from './ui';

const n = (v: string | number) => Number(v).toLocaleString('es-AR');

export function PlanScreen({ act }: { act: Act }) {
  const { data } = useFarm();
  const p = data.plan;
  if (!p) return <Notice>El plan lo ve quien administra toda la organización.</Notice>;
  const terms = p.options.find((o) => o.id === p.plan)!;
  const price = planPrice(terms, p.cut);
  return (
    <>
      <Title>{`Plan ${terms.name}`}</Title>
      <Text style={s.body}>{planStatusText(p, todayIn('America/Argentina/Buenos_Aires'))}</Text>
      <Heading>Lo que usan</Heading>
      <Text style={s.body}>{`${p.users} de ${terms.maxUsers} personas`}</Text>
      <Text style={s.body}>
        {`${n((p.videoBytes / 1024 ** 3).toFixed(1))} de ${terms.videoGb} GB de videos`}
      </Text>
      <Text style={s.body}>
        {`${n(p.now.heads)} cabezas y ${n(p.now.hectares)} hectáreas de cultivo hoy`}
      </Text>
      <Text style={s.soft}>
        {`Último corte, el ${formatDate(p.cut.on)}: ${n(p.cut.heads)} cabezas y ${n(p.cut.hectares)} hectáreas`}
      </Text>
      <Text style={s.body}>
        {price === null
          ? 'El precio todavía no está definido. No se cobra nada.'
          : `${formatMoney(price, terms.currency)} por mes con lo del último corte`}
      </Text>
      <Heading>Planes</Heading>
      {p.options.map((o) => (
        <View key={o.id} style={[s.line, { gap: 6 }]}>
          <Text style={s.label}>{o.name}</Text>
          <Text style={s.soft}>{o.about}</Text>
          <View style={s.row}>
            {o.id === p.plan ? (
              <Tag>El de ustedes</Tag>
            ) : (
              <Button
                title="Cambiar a este"
                label={`Cambiar a este plan: ${o.name}`}
                onPress={() => act('planChoose', { plan: o.id })}
              />
            )}
          </View>
        </View>
      ))}
      <Text style={s.soft}>Cancelar el plan y descargar todos los datos se hace desde la web.</Text>
    </>
  );
}
