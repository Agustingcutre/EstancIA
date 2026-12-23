import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio';
import { useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Text,
  TextInput,
  View,
  type ScrollViewInstance,
} from 'react-native';
import {
  answerStock,
  interpret,
  type AssistantContext,
  type Interpretation,
} from '@estancia/assistant';
import { can, formatDate, todayIn, type Draft } from '@estancia/domain';
import { useSession } from './session';
import { Button, color, Notice, s } from './ui';

interface Entry {
  id: number;
  from: 'me' | 'it';
  text: string;
  reply?: Interpretation;
  source?: 'text' | 'voice';
}

/** Interpreta en el teléfono, así funciona igual con y sin señal. El servidor valida al recibir. */
export function Assistant() {
  const { view, farm, enqueue, api, saved } = useSession();
  const [log, setLog] = useState<Entry[]>([]);
  const [text, setText] = useState('');
  const [source, setSource] = useState<'text' | 'voice'>('text');
  const [draft, setDraft] = useState<Draft | undefined>();
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const next = useRef(0);
  const scroll = useRef<ScrollViewInstance>(null);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const data = view.snapshot!;

  const add = (entry: Omit<Entry, 'id'>) => {
    const id = next.current++;
    setLog((l) => [...l.map(({ reply: _closed, ...rest }) => rest), { ...entry, id }]);
  };
  const say = (message: string, from = source) => {
    const clean = message.trim();
    if (!clean || !farm) return;
    const ctx: AssistantContext = {
      today: todayIn(farm.timezone),
      farmName: farm.name,
      otherFarmNames: data.farms.filter((f) => f.id !== farm.id).map((f) => f.name),
      warehouses: data.warehouses.filter((w) => w.farmId === farm.id),
      items: data.items.filter((i) => i.kind === 'forage'),
    };
    add({ from: 'me', text: clean });
    setText('');
    setSource('text');
    const reply = interpret(clean, ctx, draft);
    setDraft(reply.kind === 'question' ? reply.draft : undefined);
    if (reply.kind === 'query') {
      const pending = view.queue.some((q) => q.status === 'pending');
      const answer = answerStock(reply.query, ctx, data.stock).text;
      const saved = view.savedAt
        ? ` Datos bajados el ${formatDate(todayIn(farm.timezone, new Date(view.savedAt)))}.`
        : '';
      add({
        from: 'it',
        text: `${answer}${saved}${pending ? ' No incluye lo que está pendiente de enviar.' : ''}`,
      });
    } else if (reply.kind === 'operation') {
      const allowed = can(
        data.role,
        reply.command.type === 'forage.receive' ? 'stock.receive' : 'stock.consume',
      );
      if (!allowed) add({ from: 'it', text: 'Tu rol no permite registrar esto. No guardé nada.' });
      else
        add({
          from: 'it',
          text: [`Voy a registrar: ${reply.summary}. ¿Confirmás?`, ...reply.notices].join(' '),
          reply,
          source: from,
        });
    } else add({ from: 'it', text: reply.text, reply });
  };

  const record = async () => {
    try {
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
          text: 'La transcripción de voz está pendiente de proveedor. Mientras tanto, escribí el mensaje.',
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
        <Text role="heading" style={s.title}>
          Asistente
        </Text>
        <Text style={s.body}>
          Decime qué pasó en {farm.name}. Antes de registrar te muestro un resumen.
        </Text>
        {log.map((e) => (
          <View
            key={e.id}
            style={[
              { gap: 10 },
              e.from === 'me' && {
                alignSelf: 'flex-end',
                maxWidth: '86%',
                backgroundColor: color.fieldTint,
                padding: 12,
                borderRadius: 6,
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
            {e.reply?.kind === 'operation' && (
              <View style={s.row}>
                <Button
                  primary
                  title="Confirmar"
                  onPress={() => {
                    const r = e.reply as Extract<Interpretation, { kind: 'operation' }>;
                    // Se agrega antes de guardar: quita los botones y evita confirmar dos veces.
                    add({ from: 'me', text: 'Confirmar' });
                    enqueue(r.command, r.summary, e.source ?? 'text').then(
                      () =>
                        add({
                          from: 'it',
                          text: 'Guardado en el teléfono. Queda registrado cuando el servidor lo confirma; lo ves en Pendientes.',
                        }),
                      (err: Error) =>
                        add({ from: 'it', text: `No se pudo guardar: ${err.message}` }),
                    );
                  }}
                />
                <Button
                  title="Cancelar"
                  onPress={() => add({ from: 'it', text: 'Cancelado. No registré nada.' })}
                />
              </View>
            )}
          </View>
        ))}
      </ScrollView>
      <View
        style={{
          padding: 14,
          gap: 10,
          borderTopWidth: 1,
          borderColor: color.line,
          backgroundColor: color.surface,
        }}
      >
        <TextInput
          accessibilityLabel="Mensaje"
          placeholder="Escribí o dictá"
          placeholderTextColor={color.soft}
          style={s.input}
          value={text}
          onChangeText={setText}
          maxLength={500}
          onSubmitEditing={() => say(text)}
          submitBehavior="submit"
        />
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button
            title={recording ? 'Terminar' : 'Grabar'}
            selected={recording}
            disabled={busy}
            onPress={() => void record()}
          />
          <View style={{ flex: 1 }}>
            <Button
              primary
              title={busy ? 'Un momento…' : 'Enviar'}
              disabled={busy || !text.trim()}
              onPress={() => say(text)}
            />
          </View>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}
