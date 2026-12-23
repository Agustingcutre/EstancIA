'use client';

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="gate">
      <div className="stack">
        <h1>Esta pantalla falló</h1>
        <p>Lo que ya estaba registrado sigue guardado.</p>
        <div className="row">
          <button className="primary" onClick={reset}>
            Reintentar
          </button>
          <a className="button" href="/">
            Ir al inicio
          </a>
        </div>
      </div>
    </div>
  );
}
