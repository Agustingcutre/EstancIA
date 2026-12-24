'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Microphone, X } from '@phosphor-icons/react';
import { decisionOf, type AssistantResponse, type Draft, type OpenScreen } from '@estancia/domain';
import { api, messageOf } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { canDictate, listen, readyToListen, speak, type Listening } from '@/lib/speech';

type Entry =
  | { id: number; from: 'me'; text: string }
  | {
      id: number;
      from: 'it';
      text: string;
      reply?: AssistantResponse;
      closed?: boolean;
      error?: boolean;
    };

const EXAMPLES = [
  'Pasé 30 novillitos al potrero 7',
  '¿Qué tenemos para esta semana?',
  'Vacunamos 80 vaquillonas contra carbunclo',
  'Agendá el service del tractor para el lunes',
  'Agregá 20 rollos de alfalfa al galpón norte',
];

const hrefOf = (orgId: string, { screen, from, to }: OpenScreen) =>
  `/o/${orgId}/${screen}${from && to ? `?${new URLSearchParams({ from, to })}` : ''}`;

const OPEN = {
  documentos: 'Documentos',
  finanzas: 'Finanzas',
  reportes: 'el informe',
  vision: 'EstancIA Vision',
  mercado: 'Mercado',
  plan: 'Plan',
} as const;
export function Assistant({ onClose, first }: { onClose: () => void; first?: string }) {
  const { orgId, farm, refresh } = useOrg();
  const [log, setLog] = useState<Entry[]>([]);
  const [text, setText] = useState('');
  const [source, setSource] = useState<'text' | 'voice'>('text');
  const [draft, setDraft] = useState<Draft | undefined>();
  const [busy, setBusy] = useState(false);
  /** Manos libres: lee la respuesta y vuelve a escuchar. */
  const [handsFree, setHandsFree] = useState(false);
  const [listening, setListening] = useState<Listening | null>(null);
  const [heard, setHeard] = useState('');
  const [speech, setSpeech] = useState<boolean | null>(null);
  const [recorder, setRecorder] = useState<MediaRecorder | null>(null);
  const cancelled = useRef(false);
  const next = useRef(0);
  const input = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    input.current?.focus();
    api.capabilities().then(
      (c) => setSpeech(c.speech),
      () => setSpeech(false),
    );
    return () => window.speechSynthesis?.cancel();
  }, []);
  useEffect(() => () => listening?.discard(), [listening]);
  // Con llaves: en navegadores nuevos scrollIntoView devuelve una promesa, y React la tomaría como limpieza.
  useEffect(() => {
    void end.current?.scrollIntoView({ block: 'end' });
  }, [log]);
  useEffect(() => () => recorder?.stream.getTracks().forEach((t) => t.stop()), [recorder]);
  const newId = () => next.current++;

  const it = (message: string, extra: { reply?: AssistantResponse; error?: boolean } = {}) => {
    const id = newId();
    setLog((l) => [...l, { id, from: 'it', text: message, ...extra }]);
    // Con manos libres la conversación sigue sola: se escucha de nuevo al terminar de hablar.
    if (handsFree) speak(message, () => again.current());
  };
  /** Solo la última respuesta conserva sus botones. */
  const closeAll = () =>
    setLog((l) => l.map((e) => (e.from === 'it' ? { ...e, closed: true } : e)));

  const say = async (message: string, from: 'text' | 'voice' = source) => {
    const clean = message.trim();
    if (!clean || busy || !farm) return;
    const open = log.findLast((e) => e.from === 'it');
    const waiting =
      open?.from === 'it' && !open.closed && open.reply?.kind === 'proposal'
        ? open.reply.proposal.id
        : null;
    const decision = waiting ? decisionOf(clean) : null;
    closeAll();
    const id = newId();
    setLog((l) => [...l, { id, from: 'me', text: clean }]);
    setText('');
    setSource('text');
    if (waiting && decision) return decide(waiting, decision === 'yes');
    setBusy(true);
    try {
      const reply = await api.say(orgId, {
        text: clean,
        farmId: farm.id,
        source: from,
        ...(draft ? { draft } : {}),
      });
      setDraft(reply.kind === 'question' ? reply.draft : undefined);
      it(reply.text, { reply });
    } catch (error) {
      it(messageOf(error), { error: true });
      setText(clean);
    } finally {
      setBusy(false);
      input.current?.focus();
    }
  };

  const decide = async (id: string, yes: boolean) => {
    setBusy(true);
    try {
      if (yes) {
        const r = await api.confirm(orgId, id);
        closeAll();
        it(
          `Listo, quedó registrado. ${r.summary}.${r.balance === null ? '' : ` Saldo: ${Number(r.balance).toLocaleString('es-AR')}.`}`,
        );
        await refresh();
      } else {
        await api.cancel(orgId, id);
        closeAll();
        it('Cancelado. No registré nada.');
      }
    } catch (error) {
      // Los botones siguen: confirmar de nuevo es seguro, el servidor registra una sola vez.
      it(messageOf(error), { error: true });
    } finally {
      setBusy(false);
    }
  };

  /** Dictado del navegador: sin proveedor y sin que el audio pase por nuestro servidor. */
  const dictate = () => {
    window.speechSynthesis?.cancel();
    setHeard('');
    setListening(
      listen({
        text: setHeard,
        done: (final, trouble) => {
          setListening(null);
          if (trouble) it(trouble, { error: true });
          // No hace falta revisarlo antes: nada se guarda sin confirmar el resumen.
          else if (final) void latest.current(final, 'voice');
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
      if (handsFree && canDictate()) dictate();
    };
  });

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (first) void latest.current(first, 'text');
    else void readyToListen().then((ready) => ready && start.current());
  }, [first]);

  const record = async () => {
    if (!speech) {
      if (canDictate()) return dictate();
      it(
        'Este navegador no trae dictado y la transcripción propia está pendiente de proveedor. Mientras tanto, escribí el mensaje.',
      );
      input.current?.focus();
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      it(
        'No tengo permiso para usar el micrófono. Habilitalo en el navegador o escribí el mensaje.',
        { error: true },
      );
      return;
    }
    const r = new MediaRecorder(stream);
    const parts: Blob[] = [];
    cancelled.current = false;
    r.ondataavailable = (e) => parts.push(e.data);
    r.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      setRecorder(null);
      if (cancelled.current) return;
      setBusy(true);
      api
        .transcribe(orgId, new Blob(parts, { type: r.mimeType }))
        .then(
          ({ transcript }) => {
            // Queda editable: la persona revisa lo que se entendió antes de enviarlo.
            setText(transcript);
            setSource('voice');
          },
          (error) => it(messageOf(error), { error: true }),
        )
        .finally(() => {
          setBusy(false);
          input.current?.focus();
        });
    };
    r.start();
    setRecorder(r);
  };

  return (
    <aside
      className="assistant"
      aria-label="Asistente"
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
    >
      <header>
        <h2>Asistente</h2>
        <div className="row">
          <label className="check small">
            <input
              type="checkbox"
              checked={handsFree}
              onChange={(e) => {
                setHandsFree(e.target.checked);
                if (!e.target.checked) window.speechSynthesis?.cancel();
              }}
            />
            Manos libres
          </label>
          <button className="plain icon" onClick={onClose} aria-label="Cerrar">
            <X size={22} aria-hidden />
          </button>
        </div>
      </header>
      <div className="talk" role="log" aria-live="polite">
        {log.length === 0 && (
          <div className="it">
            <p>
              Decime qué pasó en {farm?.name ?? 'el campo'}. Antes de registrar te muestro un
              resumen.
            </p>
            {EXAMPLES.map((s) => (
              <button key={s} className="try" onClick={() => void say(s, 'text')}>
                {s}
              </button>
            ))}
          </div>
        )}
        {log.map((e) =>
          e.from === 'me' ? (
            <p key={e.id} className="me">
              {e.text}
            </p>
          ) : (
            <div
              key={e.id}
              className={!e.closed && e.reply?.kind === 'proposal' ? 'it plan' : 'it'}
            >
              <p className={e.error ? 'notice error' : undefined}>{e.text}</p>
              {!e.closed && e.reply?.kind === 'question' && (
                <div className="row">
                  {e.reply.options.map((o) => (
                    <button key={o} disabled={busy} onClick={() => void say(o, 'text')}>
                      {o}
                    </button>
                  ))}
                </div>
              )}
              {e.reply?.kind === 'answer' && e.reply.open && (
                <Link className="button" href={hrefOf(orgId, e.reply.open)}>
                  Abrir {OPEN[e.reply.open.screen]}
                </Link>
              )}
              {!e.closed && e.reply?.kind === 'proposal' && (
                <div className="row">
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() =>
                      void decide((e.reply as { proposal: { id: string } }).proposal.id, true)
                    }
                  >
                    Confirmar
                  </button>
                  <button
                    disabled={busy}
                    onClick={() =>
                      void decide((e.reply as { proposal: { id: string } }).proposal.id, false)
                    }
                  >
                    Cancelar
                  </button>
                </div>
              )}
            </div>
          ),
        )}
        <div ref={end} />
      </div>
      <form
        className="compose"
        onSubmit={(e) => {
          e.preventDefault();
          void say(text);
        }}
      >
        {listening ? (
          <div className="listening">
            <span className="wave" aria-hidden>
              <i />
              <i />
              <i />
              <i />
            </span>
            <p role="status" style={{ flex: 1 }}>
              {heard || 'Te escucho…'}
            </p>
            <button type="button" className="plain" onClick={() => listening.discard()}>
              Escribir
            </button>
            <button type="button" className="primary" onClick={() => listening.finish()}>
              Listo
            </button>
          </div>
        ) : recorder ? (
          <div className="row">
            <button type="button" className="rec" onClick={() => recorder.stop()}>
              Terminar
            </button>
            <button
              type="button"
              onClick={() => (recorder.state === 'paused' ? recorder.resume() : recorder.pause())}
            >
              Pausar o seguir
            </button>
            <button
              type="button"
              className="plain"
              onClick={() => {
                cancelled.current = true;
                recorder.stop();
              }}
            >
              Descartar
            </button>
          </div>
        ) : (
          <>
            <label>
              <span className="sr">Mensaje</span>
              <textarea
                ref={input}
                rows={2}
                maxLength={500}
                value={text}
                placeholder="Escribí o dictá"
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void say(text);
                  }
                }}
              />
            </label>
            <div className="row">
              <button type="button" className="voice" disabled={busy} onClick={() => void record()}>
                <Microphone size={20} weight="fill" aria-hidden /> Hablar
              </button>
              <button
                type="submit"
                className="primary"
                style={{ flex: 1 }}
                disabled={busy || !text.trim()}
              >
                {busy ? 'Un momento…' : 'Enviar'}
              </button>
            </div>
            {speech === false && canDictate() && (
              <p className="hint">
                El dictado lo hace tu navegador; en Chrome, el audio pasa por Google.
              </p>
            )}
          </>
        )}
      </form>
    </aside>
  );
}
