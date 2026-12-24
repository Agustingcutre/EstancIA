import { API_URL } from '@/lib/session';

/**
 * Entrega un papel a quien trae un enlace vigente. El enlace es la llave: dura unos minutos y la
 * API vuelve a comprobar el acceso de la persona. Acá no se usa la sesión.
 */
export async function GET(_: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const headers = new Headers({
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
  });
  const say = (text: string, status: number) => {
    headers.set('content-type', 'text/plain; charset=utf-8');
    return new Response(text, { status, headers });
  };
  if (!/^[\w-]+\.[\w-]+$/.test(token)) return say('El enlace no es válido.', 404);
  try {
    const r = await fetch(`${API_URL}/v1/files/${token}`, { cache: 'no-store' });
    if (!r.ok)
      return say('El enlace venció o ya no tenés acceso. Volvé a abrir el papel.', r.status);
    for (const h of ['content-type', 'content-disposition']) {
      const v = r.headers.get(h);
      if (v) headers.set(h, v);
    }
    return new Response(r.body, { headers });
  } catch {
    return say('El servidor no responde. Probá en un momento.', 502);
  }
}
