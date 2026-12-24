import { API_URL } from '@/lib/session';

const PASS = [
  'accept-ranges',
  'content-disposition',
  'content-length',
  'content-range',
  'content-type',
];

/**
 * Entrega un video de dron a quien trae un enlace vigente. Pasa el tramo que pide el reproductor:
 * así se puede saltar a cualquier minuto sin bajar el archivo entero.
 */
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const headers = new Headers({
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
  });
  if (!/^[\w-]+\.[\w-]+$/.test(token)) return new Response(null, { status: 404, headers });
  const range = request.headers.get('range');
  try {
    const r = await fetch(`${API_URL}/v1/videos/${token}`, {
      cache: 'no-store',
      signal: request.signal,
      ...(range ? { headers: { range } } : {}),
    });
    if (!r.ok) return new Response(null, { status: r.status, headers });
    for (const h of PASS) {
      const v = r.headers.get(h);
      if (v) headers.set(h, v);
    }
    return new Response(r.body, { status: r.status, headers });
  } catch {
    return new Response(null, { status: 502, headers });
  }
}
