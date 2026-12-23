import { cookies } from 'next/headers';
import { API_URL, COOKIE, isSameApp, refuse } from '@/lib/session';

/** El token queda en una cookie HttpOnly: el código de la página no puede leerlo. */
export async function POST(request: Request) {
  if (!isSameApp(request)) return refuse();
  let r: Response;
  try {
    r = await fetch(`${API_URL}/v1/auth/dev-login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: await request.text(),
    });
  } catch {
    return Response.json(
      { error: { code: 'internal', message: 'El servidor no responde. Probá en un momento.' } },
      { status: 502 },
    );
  }
  const data = (await r.json()) as { token?: string };
  if (!r.ok || !data.token) return Response.json(data, { status: r.status });
  (await cookies()).set(COOKIE, data.token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: new URL(request.url).protocol === 'https:',
    path: '/',
    maxAge: 12 * 3600,
  });
  return Response.json({ ok: true });
}

export async function DELETE(request: Request) {
  if (!isSameApp(request)) return refuse();
  (await cookies()).delete(COOKIE);
  return Response.json({ ok: true });
}
