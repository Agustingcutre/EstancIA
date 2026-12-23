import { expect, test, type Page } from '@playwright/test';
import { addItem, newEmail, onboard, signIn } from './helpers.ts';

test('entrada, salida y corrección de rollos por formulario', async ({ page }) => {
  await onboard(page);
  await addItem(page, 'Medicamento y vacuna', 'Vacuna carbunclo', 'dosis');

  await page.getByRole('button', { name: 'Entrada de rollos' }).click();
  const form = page.getByRole('dialog');
  // El error que originó la reconstrucción: el alta de forraje no puede ofrecer una vacuna.
  await expect(form.getByLabel('Forraje').locator('option')).toHaveText(['Rollo de alfalfa']);
  await expect(form.getByLabel(/Cantidad/)).toBeFocused();
  await form.getByLabel(/Cantidad/).fill('2,5');
  await form.getByRole('button', { name: 'Registrar entrada' }).click();
  await expect(form.getByRole('alert')).toContainText('unidades enteras');
  await form.getByLabel(/Cantidad/).fill('20');
  await form.getByText('Peso, costo y nota').click();
  await form.getByLabel('Costo total').fill('1.500.000,50');
  await form.getByRole('button', { name: 'Registrar entrada' }).click();
  await expect(page.getByRole('status')).toContainText('Quedan 20');
  await expect(page.getByText('Costo ARS 1.500.000,5')).toBeVisible();

  await page.getByRole('button', { name: 'Salida de rollos' }).click();
  await expect(form.getByText('Hay 20 rollos')).toBeVisible();
  await form.getByLabel(/Cantidad/).fill('21');
  await form.getByRole('button', { name: 'Registrar salida' }).click();
  await expect(form.getByRole('alert')).toContainText('hay 20 rollos');
  await form.getByLabel(/Cantidad/).fill('5');
  await form.getByRole('button', { name: 'Registrar salida' }).click();
  await expect(page.getByRole('status')).toContainText('Quedan 15');

  await page
    .getByRole('listitem')
    .filter({ hasText: '−5 rollos' })
    .getByRole('button', { name: 'Corregir' })
    .click();
  await page.getByLabel('¿Qué pasó?').fill('eran del otro galpón');
  await page.getByRole('button', { name: 'Anular movimiento' }).click();
  await expect(page.getByText('Corrección de')).toBeVisible();
  await expect(page.locator('.stock .qty')).toHaveText(/20/);

  await page.getByRole('link', { name: 'Auditoría' }).click();
  await expect(page.getByText(/se anuló la salida de 5 rollos/)).toBeVisible();
});

test('el asistente pregunta, resume, confirma y consulta', async ({ page }) => {
  await onboard(page);
  await page.getByRole('button', { name: 'Hablar con el asistente' }).click();
  const box = page.getByRole('complementary', { name: 'Asistente' });
  const say = async (text: string) => {
    await box.getByLabel('Mensaje').fill(text);
    await box.getByRole('button', { name: 'Enviar' }).click();
  };
  await say('Agregá veinte rollos de alfalfa');
  await box.getByRole('button', { name: 'Galpón sur' }).click();
  await expect(box.getByText('Entrada de 20 rollos')).toBeVisible();
  await expect(page.locator('.stock')).toHaveCount(0);
  await box.getByRole('button', { name: 'Confirmar' }).click();
  await expect(box.getByText('Listo, quedó registrado')).toBeVisible();
  await expect(page.locator('.stock .qty')).toHaveText(/20/);
  await say('¿cuántos rollos quedan en el galpón sur?');
  await expect(
    box.getByText(/20 rollos \(Rollo de alfalfa\) en Galpón sur, último movimiento/),
  ).toBeVisible();
  await say('¿Cuánto ganamos con la soja?');
  await expect(box.getByText(/[Tt]odavía no/)).toBeVisible();
  await say('Usamos 3 rollos de alfalfa del galpón sur');
  await box.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await expect(box.getByText('No registré nada')).toBeVisible();
  await expect(page.locator('.stock .qty')).toHaveText(/20/);
});

test('invitar a un recorredor: ve su campo, no la administración', async ({ page, browser }) => {
  await onboard(page);
  const email = newEmail();
  await page.getByRole('link', { name: 'Equipo' }).click();
  await page.getByRole('button', { name: 'Invitar a alguien' }).click();
  await page.getByLabel('Correo').fill(email);
  await page.getByRole('button', { name: 'Crear invitación' }).click();
  const url = await page.getByLabel('Enlace de invitación').inputValue();

  const other = await (await browser.newContext({ locale: 'es-AR' })).newPage();
  await other.goto(url);
  await other.getByRole('button', { name: 'Aceptar invitación' }).click();
  await other.getByLabel('Correo').fill(email);
  await other.getByRole('button', { name: 'Ingresar' }).click();
  await other.getByRole('button', { name: 'Aceptar invitación' }).click();
  await expect(other.getByRole('heading', { name: 'Campo de prueba' })).toBeVisible();
  await expect(other.getByRole('button', { name: 'Entrada de rollos' })).toBeVisible();
  await expect(other.getByRole('link', { name: 'Auditoría' })).toHaveCount(0);
  await other.goto(`${other.url()}/auditoria`);
  await expect(other.getByRole('alert').filter({ hasText: 'Tu rol no permite' })).toBeVisible();
});

test('dibujar un potrero en el mapa calcula su superficie', async ({ page }) => {
  await onboard(page);
  await page.getByRole('link', { name: 'Mapa' }).click();
  await page.getByRole('button', { name: 'Agregar potrero' }).click();
  await page.getByRole('dialog').getByLabel('Nombre').fill('Potrero 7');
  await page.getByRole('dialog').getByRole('button', { name: 'Agregar potrero' }).click();
  await expect(page.getByText('superficie desconocida')).toBeVisible();
  await page.getByRole('button', { name: 'Dibujar' }).click();
  await expect(page.locator('.map[data-ready]')).toBeVisible();
  const map = page.getByRole('application');
  const blank = await map.screenshot();
  for (const position of [
    { x: 100, y: 100 },
    { x: 300, y: 100 },
    { x: 300, y: 300 },
  ]) {
    await map.click({ position });
    await page.waitForTimeout(350); // Dos toques seguidos serían un doble clic, que acerca el mapa.
  }
  await page.getByRole('button', { name: 'Guardar contorno' }).click();
  await expect(page.getByText(/ha según el contorno/)).toBeVisible();
  await expect(map.getByText('Potrero 7')).toBeVisible();
  // Con el trazo ya cerrado, solo el potrero guardado puede cambiar la imagen del mapa.
  await expect.poll(async () => (await map.screenshot()).equals(blank)).toBe(false);
  await page.reload();
  await expect(page.locator('.map[data-ready]')).toBeVisible();
  await expect(map.getByText('Potrero 7')).toBeVisible();
  await expect.poll(async () => (await map.screenshot()).equals(blank)).toBe(false);
  await page.getByLabel('Importar contorno de Potrero 7').setInputFiles({
    name: 'x.geojson',
    mimeType: 'application/json',
    buffer: Buffer.from('{"type":"Point"}'),
  });
  await expect(page.getByRole('alert').filter({ hasText: 'un solo polígono' })).toBeVisible();
});

test('si se corta el servidor, avisa y no pierde lo escrito', async ({ page }) => {
  await onboard(page);
  await page.getByRole('button', { name: 'Entrada de rollos' }).click();
  const form = page.getByRole('dialog');
  await form.getByLabel(/Cantidad/).fill('20');
  // El servidor registra, pero la respuesta no llega. Reintentar no puede duplicar.
  await page.route(
    '**/commands',
    async (route) => {
      await route.fetch();
      await route.abort();
    },
    { times: 1 },
  );
  await form.getByRole('button', { name: 'Registrar entrada' }).click();
  await expect(form.getByRole('alert')).toContainText('Sin conexión');
  await expect(form.getByLabel(/Cantidad/)).toHaveValue('20');
  await form.getByRole('button', { name: 'Registrar entrada' }).click();
  await expect(page.getByRole('status')).toContainText('Quedan 20');
});

test('otra organización no se abre aunque se conozca su dirección', async ({ page, browser }) => {
  await onboard(page);
  const url = page.url();
  const other = await (await browser.newContext()).newPage();
  await signIn(other, newEmail());
  await expect(other.getByRole('heading', { name: 'Armá tu organización' })).toBeVisible();
  await other.goto(url);
  await expect(other.getByRole('alert').filter({ hasText: 'No tenés acceso' })).toBeVisible();
});

/** El navegador de pruebas no trae dictado: se reemplaza por uno que "escucha" lo que se le indica. */
async function fakeDictation(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    w.spoken = [] as string[];
    class Fake {
      onresult: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      start() {
        setTimeout(() => {
          const said = (w.spoken as string[]).shift() ?? '';
          const result = Object.assign([{ transcript: said }], { isFinal: true });
          if (said) this.onresult?.({ resultIndex: 0, results: [result] });
          this.onend?.();
        }, 50);
      }
      stop() {}
      abort() {
        this.onend?.();
      }
    }
    w.SpeechRecognition = Fake;
    w.webkitSpeechRecognition = Fake;
  });
}

test('hacienda y calendario se cargan y se confirman hablando', async ({ page }) => {
  await fakeDictation(page);
  await onboard(page);
  await page.getByRole('link', { name: 'Mapa' }).click();
  for (const name of ['Potrero 1', 'Potrero 7']) {
    await page.getByRole('button', { name: 'Agregar potrero' }).click();
    await page.getByRole('dialog').getByLabel('Nombre').fill(name);
    await page.getByRole('dialog').getByRole('button', { name: 'Agregar potrero' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  await page.getByRole('link', { name: 'Hacienda' }).click();
  await page.getByRole('button', { name: 'Crear rodeo' }).click();
  await page.getByRole('dialog').getByLabel('Nombre').fill('Recría');
  await page.getByRole('dialog').getByRole('button', { name: 'Crear rodeo' }).click();
  await page.getByRole('button', { name: 'Entrada', exact: true }).click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Categoría').selectOption({ label: 'novillitos' });
  await form.getByLabel('Potrero').selectOption({ label: 'Potrero 1' });
  await form.getByLabel('Cabezas').fill('80');
  await form.getByRole('button', { name: 'Registrar entrada' }).click();
  await expect(page.getByText('80 cabezas en 1 rodeo')).toBeVisible();

  await page.getByRole('button', { name: 'Hablar con el asistente' }).click();
  const box = page.getByRole('complementary', { name: 'Asistente' });
  const speak = async (...said: string[]) => {
    for (const text of said) {
      await page.evaluate((t) => (window as unknown as { spoken: string[] }).spoken.push(t), text);
      await box.getByRole('button', { name: 'Hablar' }).click();
      await expect(box.getByText(text, { exact: true }).last()).toBeVisible();
      await expect(box.getByRole('button', { name: 'Hablar' })).toBeEnabled();
    }
  };
  await speak('pasé 30 novillitos del potrero 1 al potrero 7');
  await expect(box.getByRole('button', { name: 'Confirmar' })).toBeVisible();
  // Hasta que la persona dice que sí, nada cambia.
  await expect(page.getByRole('cell', { name: 'Potrero 7' })).toHaveCount(0);
  await speak('dale');
  await expect(box.getByText('Listo, quedó registrado')).toBeVisible();
  await expect(page.getByRole('row', { name: /Potrero 7/ })).toContainText('30');

  await speak('agendá el service del tractor para mañana', 'sí');
  await expect(box.getByText('Listo, quedó registrado')).toHaveCount(2);
  await speak('¿qué tenemos para esta semana?');
  await expect(box.getByText(/tractor.*mañana/i).last()).toBeVisible();
  await box.getByRole('button', { name: 'Cerrar' }).click();
  await page.getByRole('link', { name: 'Calendario' }).click();
  await page.getByRole('button', { name: /tractor/i }).click();
  await page.getByRole('button', { name: 'Marcar como hecha' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Marcar como hecha' }).click();
  await expect(page.getByText('El calendario está vacío')).toBeVisible();
});
