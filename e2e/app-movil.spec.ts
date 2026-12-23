import { expect, test, type Page } from '@playwright/test';
import { newEmail } from './helpers.ts';

/** Prepara la organización por la API: la app móvil no crea campos ni depósitos. */
async function prepare(page: Page) {
  const email = newEmail();
  await page.goto('/');
  await page.evaluate(async (who) => {
    const call = async (path: string, body?: object, token?: string) => {
      const r = await fetch(`/v1${path}`, {
        method: body ? 'POST' : 'GET',
        headers: {
          'content-type': 'application/json',
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (!r.ok) throw new Error(`${path} ${r.status}`);
      return r.json();
    };
    const { token } = await call('/auth/dev-login', { email: who });
    const { id } = await call('/organizations', { name: 'App E2E', companyName: 'Empresa' }, token);
    const o = `/organizations/${id}`;
    const { snapshot } = await call(`${o}/sync`, undefined, token);
    const farm = await call(
      `${o}/farms`,
      { companyId: snapshot.companies[0].id, name: 'Campo de prueba' },
      token,
    );
    await call(`${o}/warehouses`, { farmId: farm.id, name: 'Galpón norte' }, token);
    await call(`${o}/items`, { kind: 'forage', name: 'Rollo de alfalfa', unit: 'rollo' }, token);
  }, email);
  await page.getByLabel('Correo').fill(email);
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page.getByRole('heading', { name: 'Campo de prueba' })).toBeVisible();
}
const cut = (page: Page) => page.route('**/v1/**', (r) => r.abort());
const tab = (page: Page, name: string | RegExp) => page.getByRole('tab', { name }).click();

test('sin señal: carga, cierra, reabre y se registra una sola vez', async ({ page }) => {
  await prepare(page);
  await cut(page);
  await page.getByRole('button', { name: 'Entrada de rollos' }).click();
  await page.getByLabel(/Cantidad/).fill('20');
  await page.getByRole('button', { name: 'Guardar entrada' }).click();
  await expect(page.getByText('+20 rollos sin confirmar')).toBeVisible();
  await expect(page.getByText('0 rollos', { exact: true })).toBeVisible();
  await expect(page.getByText(/Sin conexión. 1 carga espera/)).toBeVisible();

  await page.reload();
  await expect(page.getByText('+20 rollos sin confirmar')).toBeVisible();
  await tab(page, 'Pendientes (1)');
  await expect(page.getByText(/Entrada de 20 rollos/)).toBeVisible();

  await page.unroute('**/v1/**');
  await page.getByRole('button', { name: 'Sincronizar ahora' }).click();
  await expect(page.getByText('Todo lo que cargaste ya está registrado')).toBeVisible();
  await tab(page, 'Inicio');
  await expect(page.getByText('20 rollos', { exact: true })).toBeVisible();
  await expect(page.getByText('sin confirmar')).toHaveCount(0);
});

test('el asistente funciona sin señal y el rechazo del servidor queda a la vista', async ({
  page,
}) => {
  await prepare(page);
  await cut(page);
  await tab(page, 'Asistente');
  const say = async (text: string) => {
    await page.getByLabel('Mensaje').fill(text);
    await page.getByRole('button', { name: 'Enviar' }).click();
  };
  await say('Usamos cinco rollos de alfalfa del galpón norte');
  await expect(page.getByText(/Voy a registrar: Salida de 5 rollos/)).toBeVisible();
  await page.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByText('Guardado en el teléfono')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirmar' })).toHaveCount(0);

  await page.unroute('**/v1/**');
  await tab(page, /Pendientes/);
  await page.getByRole('button', { name: 'Sincronizar ahora' }).click();
  await expect(page.getByText(/No se registró. En Galpón norte hay 0 rollos/)).toBeVisible();
  await page.getByRole('button', { name: 'Descartar' }).click();
  await expect(page.getByText('Todo lo que cargaste ya está registrado')).toBeVisible();
});

test('salir con cargas pendientes avisa antes de borrarlas', async ({ page }) => {
  await prepare(page);
  await cut(page);
  await page.getByRole('button', { name: 'Entrada de rollos' }).click();
  await page.getByLabel(/Cantidad/).fill('1');
  await page.getByRole('button', { name: 'Guardar entrada' }).click();
  await tab(page, 'Más');
  await page.getByRole('button', { name: 'Salir', exact: true }).click();
  await expect(page.getByText(/Hay 1 carga sin registrar/)).toBeVisible();
  await page.getByRole('button', { name: 'Salir y perder lo pendiente' }).click();
  await expect(page.getByRole('heading', { name: 'Ingresar' })).toBeVisible();
});
