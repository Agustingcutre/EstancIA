import { ZodError } from 'zod';
import { createClient } from '@estancia/api-client';

export const api = createClient({ baseUrl: '/api', client: 'web' });

const session = (method: 'POST' | 'DELETE', body?: object) =>
  fetch('/api/session', {
    method,
    headers: { 'x-estancia-client': 'web', 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
export async function signIn(email: string) {
  const r = await session('POST', { email });
  if (!r.ok) {
    const data = (await r.json()) as { error?: { message?: string } };
    throw new Error(data.error?.message ?? 'No se pudo ingresar');
  }
}
export async function signOut() {
  await session('DELETE');
  window.location.assign('/ingresar');
}
export function messageOf(error: unknown): string {
  // Los esquemas compartidos validan antes de enviar; su primer mensaje ya está escrito para la persona.
  if (error instanceof ZodError) return error.issues[0]?.message ?? 'Revisá los datos';
  return error instanceof Error ? error.message : 'Algo falló. Probá de nuevo.';
}
