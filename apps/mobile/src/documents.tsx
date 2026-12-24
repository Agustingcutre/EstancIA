import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useState } from 'react';
import { Linking, Share, Text, View } from 'react-native';
import {
  addDays,
  addMonths,
  DOCUMENTS,
  FILE_TYPES,
  formatBytes,
  formatDate,
  MAX_FILE_BYTES,
  monthName,
  relativeDay,
  reportCell,
  type DocumentRecord,
  type Report,
} from '@estancia/domain';
import { linkName, nameOf } from '@estancia/forms';
import { useFarm, type Act } from './screens';
import { useSession } from './session';
import { Button, Field, Heading, Notice, s, Tag, Title } from './ui';

const plain = (t: string) =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

/** Papeles y fotos. Subir y abrir necesita señal; la lista y los vencimientos, no. */
export function DocumentsScreen({ act }: { act: Act }) {
  const { api, saved } = useSession();
  const { data, farm, allowed, today } = useFarm();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const orgId = saved!.orgId!;
  const own = data.documents.filter((d) => d.farmId === farm.id);
  const list = own.filter((d) =>
    plain(`${d.name} ${DOCUMENTS[d.kind].label} ${linkName(d.link, data) ?? ''}`).includes(
      plain(search.trim()),
    ),
  );
  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    setProblem(null);
    try {
      await work();
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const send = async (uri: string, name: string) => {
    const file = await (await fetch(uri)).blob();
    if (file.size > MAX_FILE_BYTES)
      throw new Error('El archivo pesa más de 10 MB. No lo subí. Achicalo y probá de nuevo.');
    const { fileId } = await api.upload(orgId, file);
    act('documentAdd', { file: fileId, name });
  };
  const photo = () =>
    attempt(async () => {
      if (!(await ImagePicker.requestCameraPermissionsAsync()).granted)
        throw new Error('No tengo permiso para usar la cámara. Habilitalo en los ajustes.');
      // Sin ubicación ni datos de la cámara: alcanza con la imagen.
      const r = await ImagePicker.launchCameraAsync({ quality: 0.7, exif: false });
      const shot = r.assets?.[0];
      if (shot) await send(shot.uri, '');
    });
  const choose = () =>
    attempt(async () => {
      const r = await DocumentPicker.getDocumentAsync({ type: Object.keys(FILE_TYPES) });
      const file = r.assets?.[0];
      if (file) await send(file.uri, nameOf(file.name));
    });
  const open = (d: DocumentRecord) =>
    attempt(async () => {
      const { token } = await api.documentLink(orgId, d.id);
      await Linking.openURL(`${process.env.EXPO_PUBLIC_API_URL ?? ''}/v1/files/${token}`);
    });
  return (
    <>
      <Title>Documentos</Title>
      {allowed('document.write') && (
        <View style={{ gap: 10 }}>
          <Button primary title="Sacar foto" disabled={busy} onPress={() => void photo()} />
          <Button title="Elegir PDF o imagen" disabled={busy} onPress={() => void choose()} />
          <Text style={s.soft}>Subir y abrir papeles necesita señal.</Text>
        </View>
      )}
      {busy && (
        <Text role="status" style={s.body}>
          Un momento…
        </Text>
      )}
      {problem && <Notice tone="error">{problem}</Notice>}
      {own.length === 0 && (
        <Text style={s.body}>
          Todavía no hay papeles guardados. Si tienen vencimiento, te aviso antes.
        </Text>
      )}
      {own.length > 5 && <Field label="Buscar" value={search} onChangeText={setSearch} />}
      {list.map((d) => (
        <View key={d.id} style={[s.line, { gap: 8 }]}>
          <Text style={s.label}>{d.name}</Text>
          <Text style={s.soft}>
            {[DOCUMENTS[d.kind].label, linkName(d.link, data), formatBytes(d.bytes)]
              .filter(Boolean)
              .join(' · ')}
          </Text>
          {d.expiresOn && (
            <View style={s.row}>
              {d.expiresOn < today ? (
                <Tag tone="error">{`Vencido el ${formatDate(d.expiresOn)}`}</Tag>
              ) : (
                <Tag tone={d.expiresOn <= addDays(today, 30) ? 'warn' : 'plain'}>
                  {`Vence ${relativeDay(d.expiresOn, today)}, ${formatDate(d.expiresOn)}`}
                </Tag>
              )}
            </View>
          )}
          <View style={s.row}>
            <Button title="Abrir" label={`Abrir ${d.name}`} onPress={() => void open(d)} />
            {allowed('record.correct') && (
              <Button
                plain
                title="Anular"
                label={`Anular ${d.name}`}
                onPress={() => act('reverse', { event: d.eventId })}
              />
            )}
          </View>
        </View>
      ))}
    </>
  );
}

export interface Period {
  from: string;
  to: string;
}
/** Los mismos informes que la web, para leer o compartir. Los arma el servidor. */
export function ReportsScreen({ start }: { start: Period | null }) {
  const { api, saved } = useSession();
  const { farm, today } = useFarm();
  const now = today.slice(0, 7);
  const options: [string, Period][] = [
    ['Este mes', { from: now, to: now }],
    ['Mes pasado', { from: addMonths(now, -1), to: addMonths(now, -1) }],
    ['3 meses', { from: addMonths(now, -2), to: now }],
    ['12 meses', { from: addMonths(now, -11), to: now }],
  ];
  const [period, setPeriod] = useState<Period>(start ?? { from: now, to: now });
  const [made, setMade] = useState<{ key: string; report: Report } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const orgId = saved!.orgId!;
  const { from, to } = period;
  const key = [farm.id, from, to].join(' ');
  useEffect(() => {
    let live = true;
    api.report(orgId, farm.id, { from, to, currency: 'ARS' }).then(
      (report) => {
        if (!live) return;
        setMade({ key, report });
        setProblem(null);
      },
      (e: Error) => live && setProblem(`${e.message}. Los informes necesitan señal.`),
    );
    return () => {
      live = false;
    };
  }, [api, orgId, farm.id, from, to, key]);
  const r = made?.key === key ? made.report : null;
  const name = from === to ? monthName(from) : `${monthName(from)} a ${monthName(to)}`;
  const full = r?.sections.filter((x) => x.rows.length > 0) ?? [];
  const share = () => {
    const text = full.map((x) =>
      [
        x.title.toUpperCase(),
        ...[...x.rows, ...(x.total ? [x.total] : [])].map((row) =>
          row
            .map((v, i) => (i === 0 ? reportCell(v) : `${x.columns[i]}: ${reportCell(v)}`))
            .join(', '),
        ),
        x.note,
      ].join('\n'),
    );
    Share.share({ message: [`${farm.name}, ${name}`, ...text].join('\n\n') }).catch(() =>
      setProblem('No se pudo abrir el menú para compartir'),
    );
  };
  return (
    <>
      <Title>Reportes</Title>
      <View style={[s.row, { gap: 8 }]}>
        {options.map(([title, p]) => (
          <Button
            key={title}
            title={title}
            selected={p.from === from && p.to === to}
            onPress={() => setPeriod(p)}
          />
        ))}
      </View>
      <Text style={s.body}>{`${farm.name}, ${name}`}</Text>
      {problem && !r && <Notice tone="error">{problem}</Notice>}
      {!r && !problem && (
        <Text role="status" style={s.body}>
          Armando el informe…
        </Text>
      )}
      {r && full.length === 0 && <Text style={s.body}>No hay registros en ese período.</Text>}
      {full.map((x) => (
        <View key={x.id} style={{ gap: 4 }}>
          <Heading>{x.title}</Heading>
          {[...x.rows, ...(x.total ? [x.total] : [])].map((row, i) => (
            <View key={i} style={[s.line, { gap: 4 }]}>
              <Text style={s.label}>{reportCell(row[0]!)}</Text>
              <Text style={s.soft}>
                {row
                  .slice(1)
                  // Los ceros del medio solo hacen ruido en una pantalla chica; el cierre va siempre.
                  .flatMap((v, j) =>
                    v === '' || (v === 0 && j < row.length - 2)
                      ? []
                      : [`${x.columns[j + 1]}: ${reportCell(v)}`],
                  )
                  .join(' · ')}
              </Text>
            </View>
          ))}
          <Text style={[s.soft, { marginTop: 8 }]}>{x.note}</Text>
        </View>
      ))}
      {full.length > 0 && <Button title="Compartir" onPress={share} />}
      <Text style={s.soft}>Para imprimirlo o bajarlo a una planilla, abrilo en la web.</Text>
    </>
  );
}
