'use client';
import { useEffect, useRef, useState } from 'react';
import type { AssistantResponse, Draft } from '@estancia/domain';
import { api, messageOf } from '@/lib/api';
import { useOrg } from '@/lib/org';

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

export function Assistant({ onClose }: { onClose: () => void }) {
  const { orgId, farm, refresh } = useOrg();
  const [log, setLog] = useState<Entry[]>([]);
  const [text, setText] = useState('');
  const [source, setSource] = useState<'text' | 'voice'>('text');
  const [draft, setDraft] = useState<Draft | undefined>();
  const [busy, setBusy] = useState(false);
  const [aloud, setAloud] = useState(false);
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
  // Con llaves: en navegadores nuevos scrollIntoView devuelve una promesa, y React la tomaría como limpieza.
  useEffect(() => {
    void end.current?.scrollIntoView({ block: 'end' });
  }, [log]);
  useEffect(() => () => recorder?.stream.getTracks().forEach((t) => t.stop()), [recorder]);
  const newId = () => next.current++;

  const it = (message: string, extra: { reply?: AssistantResponse; error?: boolean } = {}) => {
    const id = newId();
    setLog((l) => [...l, { id, from: 'it', text: message, ...extra }]);
    if (aloud && window.speechSynthesis) {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(message);
      u.lang = 'es-AR';
      window.speechSynthesis.speak(u);
    }
  };
  /** Solo la última respuesta conserva sus botones. */
  const closeAll = () =>
    setLog((l) => l.map((e) => (e.from === 'it' ? { ...e, closed: true } : e)));

  const say = async (message: string, from: 'text' | 'voice' = source) => {
    const clean = message.trim();
    if (!clean || busy || !farm) return;
    closeAll();
    const id = newId();
    setLog((l) => [...l, { id, from: 'me', text: clean }]);
    setText('');
    setSource('text');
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
          `Listo, quedó registrado. ${r.summary}. Saldo: ${Number(r.balance).toLocaleString('es-AR')}.`,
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

  const record = async () => {
    if (!speech) {
      it(
        'La transcripción de voz está pendiente de proveedor. Mientras tanto, escribí el mensaje.',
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
            <input type="checkbox" checked={aloud} onChange={(e) => setAloud(e.target.checked)} />
            Leer en voz alta
          </label>
          <button className="plain" onClick={onClose}>
            Cerrar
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
            <div className="row">
              {['Agregá 20 rollos de alfalfa al galpón norte', '¿Cuántos rollos quedan?'].map(
                (s) => (
                  <button
                    key={s}
                    onClick={() => void say(s, 'text')}
                    style={{ height: 'auto', padding: '10px 14px', textAlign: 'left' }}
                  >
                    {s}
                  </button>
                ),
              )}
            </div>
          </div>
        )}
        {log.map((e) =>
          e.from === 'me' ? (
            <p key={e.id} className="me">
              {e.text}
            </p>
          ) : (
            <div key={e.id} className="it">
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
        {recorder ? (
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
              <button type="button" disabled={busy} onClick={() => void record()}>
                Grabar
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
          </>
        )}
      </form>
    </aside>
  );
}
