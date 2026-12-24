import 'server-only';

export const API_URL = process.env.API_URL ?? 'http://localhost:8787';
export const COOKIE = 'estancia_session';

/** La cookie es SameSite=Strict; el encabezado propio suma una segunda barrera contra pedidos de otros sitios. */
export const isSameApp = (request: Request) => request.headers.get('x-estancia-client') === 'web';
export const refuse = () =>
  Response.json({ error: { code: 'forbidden', message: 'Pedido no permitido' } }, { status: 403 });
