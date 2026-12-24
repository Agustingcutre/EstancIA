import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio';
import { useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  type ScrollViewInstance,
} from 'react-native';
import { randomUUID } from 'expo-crypto';
import { answerStock, contextFrom, interpret, type Interpretation } from '@estancia/assistant';
import {
  can,
  COMMAND_PERMISSION,
  decisionOf,
  formatDate,
  todayIn,
  type Draft,
  type OpenScreen,
} from '@estancia/domain';
import { Icon } from './icons';
import { useSession } from './session';
import { Button, color, font, Notice, s, Title } from './ui';
import { canListen, hush, listen, readyToListen, speak, type Listening } from './voice';

interface Entry {
  id: number;
  from: 'me' | 'it';
  text: string;
  reply?: Interpretation;
  source?: 'text' | 'voice';
  open?: OpenScreen;
}

const EXAMPLES = [
  'Pasé 30 novillitos al potrero 7',
  '¿Qué tenemos para esta semana?',
  'Agendá el service del tractor para el lunes',
  'Usamos 5 rollos de alfalfa del galpón norte',
];

/** Interpreta en el teléfono, así funciona igual con y sin señal. El servidor valida al recibir. */
const OPEN = {
  documentos: 'Documentos',
  finanzas: 'Finanzas',
  reportes: 'el informe',
  vision: 'EstancIA Vision',
  mercado: 'Mercado',
  plan: 'Plan',
} as const;
export function Assistant({ onGo }: { onGo: (to: OpenScreen) => void }) {
  const { view, farm, enqueue, api, saved } = useSession();
  const [log, setLog] = useState<Entry[]>([]);
  const [text, setText] = useState('');
  const [source, setSource] = useState<'text' | 'voice'>('text');
  const [draft, setDraft] = useState<Draft | undefined>();
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState<Listening | null>(null);
  const [heard, setHeard] = useState('');
  /** Manos libres: lee la respuesta y vuelve a escuchar. */
  const [handsFree, setHandsFree] = useState(false);
  const next = useRef(0);
  const scroll = useRef<ScrollViewInstance>(null);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const data = view.snapshot!;

  const add = (entry: Omit<Entry, 'id'>) => {
    const id = next.current++;
    setLog((l) => [...l.map(({ reply: _closed, ...rest }) => rest), { ...entry, id }]);
    if (entry.from === 'it' && handsFree) speak(entry.text, () => again.current());
  };
  const confirm = (entry: Entry) => {
    const r = entry.reply;
    if (r?.kind !== 'operation') return;
    // Se agrega antes de guardar: quita los botones y evita confirmar dos veces.
    add({ from: 'me', text: 'Confirmar' });
    enqueue(r.command, r.summary, entry.source ?? 'text').then(
      () =>
        add({
          from: 'it',
          text: 'Guardado en el teléfono. Queda registrado cuando el servidor lo confirma; lo ves en Más, Pendientes.',
        }),
      (err: Error) => add({ from: 'it', text: `No se pudo guardar: ${err.message}` }),
    );
  };
  const cancel = () => add({ from: 'it', text: 'Cancelado. No registré nada.' });

  const say = (message: string, from = source) => {
    const clean = message.trim();
    const ctx = farm && contextFrom(data, farm.id, new Date(), randomUUID);
    if (!clean || !farm || !ctx) return;
    setText('');
    setSource('text');
    const last = log.at(-1);
    const decision = last?.reply?.kind === 'operation' ? decisionOf(clean) : null;
    if (last && decision === 'yes') return confirm(last);
    add({ from: 'me', text: clean });
    if (decision === 'no') return cancel();
    const reply = interpret(clean, ctx, draft);
    setDraft(reply.kind === 'question' ? reply.draft : undefined);
    if (reply.kind === 'query' || reply.kind === 'answer') {
      const answer =
        reply.kind === 'answer' ? reply.text : answerStock(reply.query, ctx, data.stock).text;
      const day = view.savedAt && todayIn(farm.timezone, new Date(view.savedAt));
      const old = day && day !== ctx.today ? `\nDatos bajados el ${formatDate(day)}.` : '';
      const pending = view.queue.some((q) => q.status === 'pending');
      add({
        from: 'it',
        text: `${answer}${old}${pending ? '\nIncluye lo que cargaste y todavía no se envió.' : ''}`,
        ...(reply.kind === 'answer' && reply.open ? { open: reply.open } : {}),
      });
    } else if (reply.kind === 'operation') {
      if (!can(data.role, COMMAND_PERMISSION[reply.command.type]))
        add({ from: 'it', text: 'Tu rol no permite registrar esto. No guardé nada.' });
      else
        add({
          from: 'it',
          text: [`Voy a registrar: ${reply.summary}. ¿Confirmás?`, ...reply.notices].join(' '),
          reply,
          source: from,
        });
    } else add({ from: 'it', text: reply.text, reply });
  };

  const dictate = async () => {
    hush();
    setHeard('');
    setListening(
      await listen({
        names: [
          ...data.paddocks,
          ...data.herds,
          ...data.warehouses,
          ...data.items,
          ...data.protocols,
        ].map((x) => x.name),
        text: setHeard,
        done: (final, problem) => {
          setListening(null);
          // No hace falta revisarlo antes: nada se guarda sin confirmar el resumen.
          if (final) latest.current(final, 'voice');
          else if (problem) add({ from: 'it', text: problem });
        },
      }),
    );
  };
  // El dictado termina bastante después de empezar: usa siempre la última versión de `say`.
  const latest = useRef(say);
  const again = useRef(() => {});
  const start = useRef(dictate);
  useEffect(() => {
    latest.current = say;
    start.current = dictate;
    again.current = () => {
      if (handsFree && canListen()) void dictate();
    };
  });
  useEffect(() => {
    void readyToListen().then((ready) => {
      if (ready) void start.current();
    });
  }, []);
  useEffect(
    () => () => {
      hush();
      listening?.discard();
    },
    [listening],
  );

  /** Con el dictado del teléfono alcanza; el proveedor contratado queda para equipos que no lo traen. */
  const record = async () => {
    try {
      if (canListen()) return await dictate();
      if (recording) {
        setRecording(false);
        await recorder.stop();
        if (!recorder.uri || !saved?.orgId) return;
        setBusy(true);
        const audio = await (await fetch(recorder.uri)).blob();
        const { transcript } = await api.transcribe(saved.orgId, audio);
        setText(transcript);
        setSource('voice');
        return;
      }
      const { speech } = await api.capabilities();
      if (!speech)
        return add({
          from: 'it',
          text: 'Este teléfono no trae dictado y la transcripción propia está pendiente de proveedor. Mientras tanto, escribí el mensaje.',
        });
      if (!(await requestRecordingPermissionsAsync()).granted)
        return add({
          from: 'it',
          text: 'No tengo permiso para usar el micrófono. Habilitalo en los ajustes del teléfono o escribí el mensaje.',
        });
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      setRecording(true);
    } catch (e) {
      add({
        from: 'it',
        text: `${(e as Error).message}. La voz necesita señal; escribir funciona igual.`,
      });
    } finally {
      setBusy(false);
    }
  };

  if (!farm)
    return (
      <View style={{ padding: 20 }}>
        <Notice>Elegí un campo para empezar.</Notice>
      </View>
    );
  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        ref={scroll}
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 20, gap: 14 }}
        onContentSizeChange={() => scroll.current?.scrollToEnd()}
        keyboardShouldPersistTaps="handled"
      >
        <View style={s.between}>
          <Title>Asistente</Title>
          <Button
            title="Manos libres"
            selected={handsFree}
            onPress={() => {
              if (handsFree) hush();
              setHandsFree(!handsFree);
            }}
          />
        </View>
        {log.length === 0 && (
          <>
            <Text style={s.body}>
              Decime qué pasó en {farm.name}. Antes de registrar te muestro un resumen.
            </Text>
            {EXAMPLES.map((x) => (
              <Pressable key={x} role="button" style={[s.line]} onPress={() => say(x, 'text')}>
                <Text style={[s.body, { color: color.brand, fontFamily: font.medium }]}>{x}</Text>
              </Pressable>
            ))}
          </>
        )}
        {log.map((e) => (
          <View
            key={e.id}
            style={[
              { gap: 10 },
              e.reply?.kind === 'operation' && {
                backgroundColor: color.surface,
                borderWidth: 1,
                borderColor: color.line,
                borderRadius: 14,
                padding: 16,
              },
              e.from === 'me' && {
                alignSelf: 'flex-end',
                maxWidth: '86%',
                backgroundColor: color.brandTint,
                padding: 12,
                borderRadius: 12,
              },
            ]}
          >
            <Text style={s.body}>{e.text}</Text>
            {e.reply?.kind === 'question' && (
              <View style={s.row}>
                {e.reply.options.map((o) => (
                  <Button key={o} title={o} onPress={() => say(o, 'text')} />
                ))}
              </View>
            )}
            {e.open && (
              <View style={s.row}>
                <Button title={`Abrir ${OPEN[e.open.screen]}`} onPress={() => onGo(e.open!)} />
              </View>
            )}
            {e.reply?.kind === 'operation' && (
              <View style={s.row}>
                <Button primary title="Confirmar" onPress={() => confirm(e)} />
                <Button title="Cancelar" onPress={cancel} />
              </View>
            )}
          </View>
        ))}
      </ScrollView>
      <View
        style={{
          padding: 14,
          paddingBottom: 28,
          gap: 10,
          borderTopWidth: 1,
          borderColor: color.line,
          backgroundColor: color.surface,
        }}
      >
        {listening ? (
          <>
            <Text role="status" style={[s.body, { fontSize: 20, lineHeight: 28 }]}>
              {heard || 'Te escucho…'}
            </Text>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button plain title="Escribir" onPress={() => listening.discard()} />
              <View style={{ flex: 1 }}>
                <Button primary title="Listo" onPress={() => listening.finish()} />
              </View>
            </View>
          </>
        ) : (
          <>
            <TextInput
              accessibilityLabel="Mensaje"
              placeholder="Escribí o dictá"
              placeholderTextColor={color.inkSoft}
              style={s.input}
              value={text}
              onChangeText={setText}
              maxLength={500}
              onSubmitEditing={() => say(text)}
              submitBehavior="submit"
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Pressable
                role="button"
                disabled={busy}
                onPress={() => void record()}
                style={({ pressed }) => [
                  s.button,
                  {
                    flex: 1,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    backgroundColor: color.tag,
                    borderColor: color.tag,
                  },
                  (pressed || busy) && { opacity: 0.55 },
                ]}
              >
                <Icon name="voice" size={22} filled tint={color.onTag} />
                <Text style={[s.buttonText, { color: color.onTag }]}>
                  {recording ? 'Terminar' : 'Hablar'}
                </Text>
              </Pressable>
              <View style={{ flex: 1 }}>
                <Button
                  primary
                  title={busy ? 'Un momento…' : 'Enviar'}
                  disabled={busy || !text.trim()}
                  onPress={() => say(text)}
                />
              </View>
            </View>
          </>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}
