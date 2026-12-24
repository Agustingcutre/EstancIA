import { cookies } from 'next/headers';
import { API_URL, COOKIE, isSameApp, refuse } from '@/lib/session';

async function forward(request: Request) {
  if (!isSameApp(request)) return refuse();
  const { pathname, search } = new URL(request.url);
  const token = (await cookies()).get(COOKIE)?.value;
  const headers = new Headers({ 'x-estancia-client': 'web' });
  const type = request.headers.get('content-type');
  if (type) headers.set('content-type', type);
  if (token) headers.set('authorization', `Bearer ${token}`);
  try {
    const r = await fetch(`${API_URL}${pathname.replace(/^\/api/, '')}${search}`, {
      method: request.method,
      headers,
      body:
        request.method === 'GET' || request.method === 'DELETE'
          ? null
          : await request.arrayBuffer(),
      cache: 'no-store',
    });
    return new Response(r.body, {
      status: r.status,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    });
  } catch {
    return Response.json(
      { error: { code: 'internal', message: 'El servidor no responde. Probá en un momento.' } },
      { status: 502 },
    );
  }
}
export { forward as GET, forward as POST, forward as PUT, forward as DELETE };
