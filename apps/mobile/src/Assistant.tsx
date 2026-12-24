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
  CHANGE,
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
  /** Lo que se entendió, si se corrigió algo de lo oído. */
  heard?: string;
  /** Sigue solo con lo que quedaba de la frase. */
  more?: boolean;
  open?: OpenScreen;
}

const EXAMPLES = [
  'Pasé 30 novillitos al potrero 7',
  '¿Qué tenemos para esta semana?',
  'Agendá el service del tractor para el lunes',
  'Usamos 5 rollos de alfalfa del galpón norte y ayer llovieron 12 milímetros',
];

/** Interpreta en el teléfono, así funciona igual con y sin señal. El servidor valida al recibir. */
const OPEN = {
  documentos: 'Documentos',
  finanzas: 'Finanzas',
  reportes: 'el informe',
  vision: 'EstancIA Vision',
  mercado: 'Mercado',
  plan: 'Plan',
  inventario: 'Depósitos',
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
  const [mute, setMute] = useState(false);
  /** Lo que quedó de una frase con varias cosas; `queued`, cuando ya le toca. */
  const rest = useRef<string | null>(null);
  const [queued, setQueued] = useState<string | null>(null);
  /** Lo que se dijo por voz se contesta por voz, y si espera una respuesta se vuelve a escuchar. */
  const aloud = useRef(false);
  const next = useRef(0);
  const scroll = useRef<ScrollViewInstance>(null);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const data = view.snapshot!;

  const add = (
    entry: Omit<Entry, 'id'>,
    { keep = false, trouble = false }: { keep?: boolean; trouble?: boolean } = {},
  ) => {
    const id = next.current++;
    // Solo lo último que espera una respuesta conserva sus botones.
    setLog((l) => [...(keep ? l : l.map(({ reply: _closed, ...e }) => e)), { ...entry, id }]);
    if (entry.from === 'me' || (!handsFree && !aloud.current)) return;
    // Tras un problema no se insiste: con el micrófono tapado quedaría hablando solo.
    const then = () => {
      if (!trouble && (handsFree || entry.reply)) again.current();
    };
    if (mute) then();
    else void speak(entry.text, then);
  };
  const follow = () => {
    setQueued(rest.current);
    rest.current = null;
  };
  const confirm = (entry: Entry) => {
    const r = entry.reply;
    if (r?.kind !== 'operation') return;
    // Se agrega antes de guardar: quita los botones y evita confirmar dos veces.
    add({ from: 'me', text: 'Confirmar' });
    enqueue(r.command, r.summary, entry.source ?? 'text').then(
      () => {
        add({
          from: 'it',
          text: 'Guardado en el teléfono. Queda registrado cuando el servidor lo confirma; lo ves en Más, Pendientes.',
        });
        follow();
      },
      (err: Error) =>
        add({ from: 'it', text: `No se pudo guardar: ${err.message}` }, { trouble: true }),
    );
  };
  const cancel = (entry: Entry) => {
    add({ from: 'it', text: 'Cancelado. No registré nada.' });
    // Lo que seguía dependía de esto: no se puede hacer sin lo que se acaba de cancelar.
    if (entry.reply?.kind === 'operation' && !entry.reply.draft) rest.current = null;
    follow();
  };

  const say = (
    message: string,
    from = source,
    { others = [], more = false }: { others?: string[]; more?: boolean } = {},
  ) => {
    const clean = message.trim();
    const ctx = farm && contextFrom(data, farm.id, new Date(), randomUUID);
    if (!clean || !farm || !ctx) return;
    hush();
    aloud.current = from === 'voice';
    setText('');
    setSource('text');
    const waiting = log.findLast((e) => e.reply?.kind === 'operation');
    const proposed = waiting?.reply?.kind === 'operation' ? waiting.reply : null;
    const decision = proposed ? decisionOf(clean) : null;
    if (waiting && decision === 'yes') return confirm(waiting);
    const change = proposed?.draft && { ...proposed.draft, asking: CHANGE };
    const reply = interpret(clean, ctx, draft ?? change, others);
    // Una respuesta suelta no cierra lo que esperaba confirmación.
    const keep =
      proposed !== null &&
      decision === null &&
      ['query', 'answer', 'declined'].includes(reply.kind);
    add(
      { from: 'me', text: clean, more, ...(reply.heard ? { heard: reply.heard } : {}) },
      { keep },
    );
    if (waiting && decision === 'no') return cancel(waiting);
    if (reply.rest) rest.current = reply.rest;
    setDraft(reply.kind === 'question' ? reply.draft : undefined);
    if (reply.kind === 'query' || reply.kind === 'answer') {
      const answer =
        reply.kind === 'answer' ? reply.text : answerStock(reply.query, ctx, data.stock).text;
      const day = view.savedAt && todayIn(farm.timezone, new Date(view.savedAt));
      const old = day && day !== ctx.today ? `\nDatos bajados el ${formatDate(day)}.` : '';
      const pending = view.queue.some((q) => q.status === 'pending');
      add(
        {
          from: 'it',
          text: `${answer}${old}${pending ? '\nIncluye lo que cargaste y todavía no se envió.' : ''}`,
          ...(reply.kind === 'answer' && reply.open ? { open: reply.open } : {}),
        },
        { keep },
      );
      if (!keep) follow();
    } else if (reply.kind === 'operation') {
      if (!can(data.role, COMMAND_PERMISSION[reply.command.type])) {
        add({ from: 'it', text: 'Tu rol no permite registrar esto. No guardé nada.' });
        follow();
      } else
        add({
          from: 'it',
          text: [`Voy a registrar: ${reply.summary}. ¿Confirmás?`, ...reply.notices].join(' '),
          reply,
          source: from,
        });
    } else if (reply.kind === 'question') add({ from: 'it', text: reply.text, reply });
    else {
      add({ from: 'it', text: reply.text }, { keep });
      if (!keep) follow();
    }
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
        done: (final, problem, others) => {
          setListening(null);
          // No hace falta revisarlo antes: nada se guarda sin confirmar el resumen.
          if (final) latest.current(final, 'voice', { others: others ?? [] });
          else if (problem) add({ from: 'it', text: problem }, { trouble: true, keep: true });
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
      if (canListen() && !listening) void dictate();
    };
  });
  useEffect(() => {
    if (!queued) return;
    const t = setTimeout(() => {
      setQueued(null);
      latest.current(queued, aloud.current ? 'voice' : 'text', { more: true });
    }, 0);
    return () => clearTimeout(t);
  }, [queued]);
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
        <View style={{ gap: 10 }}>
          <Title>Asistente</Title>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button
              title="Silenciar"
              selected={mute}
              onPress={() => {
                hush();
                setMute(!mute);
              }}
            />
            <Button
              title="Manos libres"
              selected={handsFree}
              onPress={() => {
                if (handsFree) hush();
                setHandsFree(!handsFree);
              }}
            />
          </View>
        </View>
        {log.length === 0 && (
          <>
            <Text style={s.body}>
              Contame qué pasó en {farm.name}, como te salga. Podés decir varias cosas juntas y
              corregirte. Antes de guardar te muestro un resumen.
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
            {e.more && <Text style={s.soft}>Sigo con lo otro</Text>}
            <Text style={s.body}>{e.text}</Text>
            {e.heard && <Text style={s.soft}>Entendí: {e.heard}</Text>}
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
                <Button title="Cancelar" onPress={() => cancel(e)} />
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
