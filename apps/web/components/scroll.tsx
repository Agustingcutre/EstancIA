'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';

/** Una tabla ancha. Si no entra, se llega con el teclado y se corre con las flechas. */
export function Scroll({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const seen = new ResizeObserver(() => setWide(el.scrollWidth > el.clientWidth));
    seen.observe(el);
    if (el.firstElementChild) seen.observe(el.firstElementChild);
    return () => seen.disconnect();
  }, []);
  return (
    <div
      ref={box}
      className="scroll"
      {...(wide
        ? { tabIndex: 0, role: 'group', 'aria-label': 'Tabla, se corre hacia los costados' }
        : {})}
    >
      {children}
    </div>
  );
}
