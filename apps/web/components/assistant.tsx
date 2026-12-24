'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Microphone, SpeakerHigh, SpeakerSlash, X } from '@phosphor-icons/react';
import {
  CHANGE,
  decisionOf,
  type AssistantResponse,
  type Draft,
  type OpenScreen,
} from '@estancia/domain';
import { api, messageOf } from '@/lib/api';
import { useOrg } from '@/lib/org';
import { canDictate, hush, listen, readyToListen, speak, type Listening } from '@/lib/speech';

type Entry =
  /** `heard`: lo que se entendió. `more`: sigue solo con lo que quedaba de la frase. */
  | { id: number; from: 'me'; text: string; heard?: string; more?: boolean }
  | {
      id: number;
      from: 'it';
      text: string;
      reply?: AssistantResponse;
      error?: boolean;
    };

const EXAMPLES = [
  'Pasé 30 novillitos al potrero 7',
  '¿Qué tenemos para esta semana?',
  'Vacunamos 80 vaquillonas contra carbunclo',
  'Agendá el service del tractor para el lunes',
  'Agregá 20 rollos de alfalfa al galpón norte y ayer llovieron 12 milímetros',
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
  inventario: 'Inventario',
} as const;
export function Assistant({ onClose, first }: { onClose: () => void; first?: string }) {
  const { orgId, farm, refresh } = useOrg();
  const [log, setLog] = useState<Entry[]>([]);
  const [text, setText] = useState('');
  const [source, setSource] = useState<'text' | 'voice'>('text');
  const [draft, setDraft] = useState<Draft | undefined>();
  /** Lo propuesto, a la espera de un sí, un no o un cambio. */
  const [pending, setPending] = useState<{ id: string; draft: Draft | undefined } | null>(null);
  /** El mensaje que conserva sus botones. */
  const [active, setActive] = useState<number | null>(null);
  const rest = useRef<string | null>(null);
  const [mute, setMute] = useState(false);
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
    return hush;
  }, []);
  useEffect(() => () => listening?.discard(), [listening]);
  // Con llaves: en navegadores nuevos scrollIntoView devuelve una promesa, y React la tomaría como limpieza.
  useEffect(() => {
    void end.current?.scrollIntoView({ block: 'end' });
  }, [log]);
  useEffect(() => () => recorder?.stream.getTracks().forEach((t) => t.stop()), [recorder]);
  const newId = () => next.current++;

  /** Lo que se dijo por voz se contesta por voz, y si espera una respuesta se vuelve a escuchar. */
  const aloud = useRef(false);
  const it = (message: string, extra: { reply?: AssistantResponse; error?: boolean } = {}) => {
    const id = newId();
    setLog((l) => [...l, { id, from: 'it', text: message, ...extra }]);
    if (!handsFree && !aloud.current) return id;
    const waits = extra.reply?.kind === 'question' || extra.reply?.kind === 'proposal';
    // Tras un problema no se insiste: con el micrófono tapado quedaría hablando solo.
    const then = () => !extra.error && (handsFree || waits) && again.current();
    if (mute) then();
    else speak(message, then);
    return id;
  };

  const say = async (
    message: string,
    from: 'text' | 'voice' = source,
    { others = [], more = false }: { others?: string[]; more?: boolean } = {},
  ) => {
    const clean = message.trim().slice(0, 500);
    if (!clean || busy || !farm) return;
    hush();
    aloud.current = from === 'voice';
    const decision = pending ? decisionOf(clean) : null;
    setLog((l) => [...l, { id: newId(), from: 'me', text: clean, more }]);
    setText('');
    setSource('text');
    if (pending && decision) return decide(decision === 'yes');
    setBusy(true);
    try {
      const change = pending?.draft && { ...pending.draft, asking: CHANGE };
      const reply = await api.say(orgId, {
        text: clean,
        farmId: farm.id,
        source: from,
        ...((draft ?? change) ? { draft: draft ?? change! } : {}),
        ...(others.length > 0 ? { alternatives: others.map((x) => x.slice(0, 500)) } : {}),
      });
      const heard = reply.heard;
      if (heard) setLog((l) => l.map((e, i) => (i === l.length - 1 ? { ...e, heard } : e)));
      // Una respuesta suelta no cierra lo que esperaba confirmación.
      const keeps = pending && (reply.kind === 'answer' || reply.kind === 'declined');
      if (!keeps) {
        // Propuso otra cosa: la anterior ya no se puede confirmar.
        if (pending) await api.cancel(orgId, pending.id).catch(() => {});
        setPending(
          reply.kind === 'proposal' ? { id: reply.proposal.id, draft: reply.draft } : null,
        );
      }
      setDraft(reply.kind === 'question' ? reply.draft : undefined);
      if (reply.rest) rest.current = reply.rest;
      const id = it(reply.text, { reply });
      if (!keeps) setActive(reply.kind === 'question' || reply.kind === 'proposal' ? id : null);
      if (reply.kind === 'answer' || reply.kind === 'declined') if (!keeps) follow();
    } catch (error) {
      it(messageOf(error), { error: true });
      setText(clean);
    } finally {
      setBusy(false);
      input.current?.focus();
    }
  };
  /** Sigue con lo que quedó de una frase con varias cosas. */
  const [queued, setQueued] = useState<string | null>(null);
  const follow = () => {
    setQueued(rest.current);
    rest.current = null;
  };
  const decide = async (yes: boolean) => {
    if (!pending) return;
    setBusy(true);
    try {
      if (yes) {
        const r = await api.confirm(orgId, pending.id);
        it(
          `Listo, quedó registrado. ${r.summary}.${r.balance === null ? '' : ` Saldo: ${Number(r.balance).toLocaleString('es-AR')}.`}`,
        );
        await refresh();
      } else {
        await api.cancel(orgId, pending.id);
        it('Cancelado. No registré nada.');
        // Lo que seguía dependía de esto: no se puede hacer sin lo que se acaba de cancelar.
        if (!pending.draft) rest.current = null;
      }
      setPending(null);
      setActive(null);
      follow();
    } catch (error) {
      // Los botones siguen: confirmar de nuevo es seguro, el servidor registra una sola vez.
      it(messageOf(error), { error: true });
    } finally {
      setBusy(false);
    }
  };

  /** Dictado del navegador: sin proveedor y sin que el audio pase por nuestro servidor. */
  const dictate = () => {
    hush();
    setHeard('');
    setListening(
      listen({
        text: setHeard,
        done: (final, trouble, others) => {
          setListening(null);
          if (trouble) it(trouble, { error: true });
          // No hace falta revisarlo antes: nada se guarda sin confirmar el resumen.
          else if (final) void latest.current(final, 'voice', { others: others ?? [] });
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
      if (canDictate() && !listening) dictate();
    };
  });

  useEffect(() => {
    if (!queued || busy) return;
    const t = setTimeout(() => {
      setQueued(null);
      void latest.current(queued, aloud.current ? 'voice' : 'text', { more: true });
    }, 0);
    return () => clearTimeout(t);
  }, [queued, busy]);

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
                if (!e.target.checked) hush();
              }}
            />
            Manos libres
          </label>
          <button
            className="plain icon"
            aria-pressed={mute}
            aria-label="Silenciar las respuestas"
            title="Silenciar las respuestas"
            onClick={() => {
              setMute(!mute);
              hush();
            }}
          >
            {mute ? <SpeakerSlash size={22} aria-hidden /> : <SpeakerHigh size={22} aria-hidden />}
          </button>
          <button className="plain icon" onClick={onClose} aria-label="Cerrar">
            <X size={22} aria-hidden />
          </button>
        </div>
      </header>
      <div className="talk" role="log" aria-live="polite">
        {log.length === 0 && (
          <div className="it">
            <p>
              Contame qué pasó en {farm?.name ?? 'el campo'}, como te salga. Podés decir varias
              cosas juntas y corregirte. Antes de guardar te muestro un resumen.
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
            <div key={e.id} className="me">
              {e.more && <p className="soft small">Sigo con lo otro</p>}
              <p>{e.text}</p>
              {e.heard && <p className="soft small">Entendí: {e.heard}</p>}
            </div>
          ) : (
            <div
              key={e.id}
              className={e.id === active && e.reply?.kind === 'proposal' ? 'it plan' : 'it'}
            >
              <p className={e.error ? 'notice error' : undefined}>{e.text}</p>
              {e.id === active && e.reply?.kind === 'question' && (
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
              {e.id === active && e.reply?.kind === 'proposal' && (
                <div className="row">
                  <button className="primary" disabled={busy} onClick={() => void decide(true)}>
                    Confirmar
                  </button>
                  <button disabled={busy} onClick={() => void decide(false)}>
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
