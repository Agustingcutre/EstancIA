import { Text, View } from 'react-native';
import {
  AUTO_COUNT_PENDING,
  formatDate,
  MISSION_LABELS,
  MISSION_STATE_LABELS,
  missionGap,
  missionState,
} from '@estancia/domain';
import { missionPlace, missionResult } from '@estancia/forms';
import { useFarm, type Act } from './screens';
import { Button, Notice, s, Tag, Title } from './ui';

/** Misiones y conteos. El video se sube y se cuenta en la web: son archivos muy pesados. */
export function VisionScreen({ act }: { act: Act }) {
  const { data, farm, allowed } = useFarm();
  const list = data.missions.filter((m) => m.farmId === farm.id);
  const write = allowed('cattle.write');
  return (
    <>
      <Title>EstancIA Vision</Title>
      {write && <Button primary title="Nueva misión" onPress={() => act('missionCreate')} />}
      <Text style={s.soft}>El video se sube y se cuenta desde la web.</Text>
      <Notice>{AUTO_COUNT_PENDING}</Notice>
      {list.length === 0 && (
        <Text style={s.body}>
          Todavía no hay misiones. Anotá un vuelo y compará lo contado con tu stock.
        </Text>
      )}
      {list.map((m) => {
        const place = missionPlace(m, data);
        const result = missionResult(m);
        const gap = missionGap(m);
        // Lo que todavía espera señal se descarta desde Pendientes.
        const event = (m.counts[0] ?? m).by ? (m.counts[0] ?? m).eventId : null;
        const label = `${place}, ${formatDate(m.flownOn)}`;
        return (
          <View key={m.id} style={[s.line, { gap: 8 }]}>
            <Text style={s.label}>{label}</Text>
            <Text style={s.soft}>
              {[MISSION_LABELS[m.purpose], m.note].filter(Boolean).join(' · ')}
            </Text>
            {result && <Text style={s.body}>{result}</Text>}
            <View style={s.row}>
              <Tag tone={gap ? 'warn' : 'plain'}>
                {gap ? 'Hay diferencia para revisar' : MISSION_STATE_LABELS[missionState(m)]}
              </Tag>
            </View>
            <View style={s.row}>
              {write && (
                <Button
                  title="Cargar conteo"
                  label={`Cargar conteo de ${label}`}
                  onPress={() => act('missionCount', { mission: m.id })}
                />
              )}
              {allowed('record.correct') && event && (
                <Button
                  plain
                  title="Anular"
                  label={`Anular ${label}`}
                  onPress={() => act('reverse', { event })}
                />
              )}
            </View>
          </View>
        );
      })}
    </>
  );
}
