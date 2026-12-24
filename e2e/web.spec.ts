import { expect, test, type Page } from '@playwright/test';
import { addItem, newEmail, onboard, signIn } from './helpers.ts';

test('entrada, salida y corrección de rollos por formulario', async ({ page }) => {
  await onboard(page);
  await addItem(page, 'Vacuna carbunclo');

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
  // Un archivo sin potreros se rechaza con el motivo y no cambia nada.
  await page.getByRole('link', { name: 'Importar plano' }).click();
  await page.getByLabel('Archivo o foto').setInputFiles({
    name: 'x.geojson',
    mimeType: 'application/json',
    buffer: Buffer.from('{"type":"Point"}'),
  });
  await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Guardar/ })).toHaveCount(0);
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

test('varias cosas en una frase, con correcciones y sin perder el resto', async ({ page }) => {
  await fakeDictation(page);
  await onboard(page);
  await page.getByRole('button', { name: 'Hablar con el asistente' }).click();
  const box = page.getByRole('complementary', { name: 'Asistente' });
  const write = async (text: string) => {
    await box.getByLabel('Mensaje').fill(text);
    await box.getByRole('button', { name: 'Enviar' }).click();
  };
  const plan = box.locator('.plan');
  await write(
    'trajeron 20 rollos de alfalfa, no, perdón, 30, y los dejaron en el galpón norte y ayer llovieron 12 milímetros',
  );
  await expect(plan).toContainText('30 rollos');
  // Corregir lo propuesto no obliga a repetir todo, ni deja dos propuestas abiertas.
  await write('no, eran 25');
  await expect(plan).toContainText('25 rollos');
  await expect(box.getByRole('button', { name: 'Confirmar' })).toHaveCount(1);
  await box.getByRole('button', { name: 'Confirmar' }).click();
  await expect(plan).toContainText('12 mm');
  await box.getByRole('button', { name: 'Confirmar' }).click();
  await expect(box.getByText('Listo, quedó registrado')).toHaveCount(2);
  await expect(page.getByText('25 rollos').first()).toBeVisible();
});

test('un plano KML se revisa, se corrige el nombre y se guarda entero', async ({ page }) => {
  await onboard(page);
  await page.getByRole('link', { name: 'Mapa' }).click();
  await page.getByRole('button', { name: 'Agregar potrero' }).click();
  await page.getByRole('dialog').getByLabel('Nombre').fill('Lote 5');
  await page.getByRole('dialog').getByRole('button', { name: 'Agregar potrero' }).click();
  await page.getByRole('link', { name: 'Importar plano' }).click();
  const ring = (x: number) =>
    [`${x},-37.7`, `${x + 0.01},-37.7`, `${x + 0.01},-37.69`, `${x},-37.69`, `${x},-37.7`].join(
      ' ',
    );
  const mark = (name: string, x: number) =>
    `<Placemark><name>${name}</name><Polygon><outerBoundaryIs><LinearRing><coordinates>${ring(x)}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>`;
  await page.getByLabel('Archivo o foto').setInputFiles({
    name: 'campo.kml',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(
      `<kml><Document>${mark('LOTE 5', -59.8)}${mark('', -59.78)}${mark('Casa', -59.76)}</Document></kml>`,
    ),
  });
  await expect(page.getByLabel('Qué hacer con LOTE 5').locator('option:checked')).toHaveText(
    'Ponerle contorno a Lote 5',
  );
  await page
    .getByLabel(/^Nombre/)
    .first()
    .fill('El bajo');
  await page.getByLabel('Qué hacer con Casa').selectOption({ label: 'No importar' });
  await page.getByRole('button', { name: 'Guardar 2 potreros' }).click();
  await expect(page.getByText('se guardaron 2 potreros de campo.kml')).toBeVisible();
  await page.getByRole('link', { name: 'Ver en el mapa' }).click();
  await expect(page.getByText(/ha según el contorno/)).toHaveCount(2);
  const file = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Descargar KML' }).click();
  expect((await file).suggestedFilename()).toMatch(/\.kml$/);
});

test('una foto del plano se ubica con tres puntos y se calca', async ({ page }) => {
  await onboard(page);
  await page.getByRole('link', { name: 'Mapa' }).click();
  await page.getByRole('link', { name: 'Importar plano' }).click();
  const image = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 800;
    c.height = 600;
    const x = c.getContext('2d')!;
    x.fillStyle = 'white';
    x.fillRect(0, 0, 800, 600);
    x.strokeRect(100, 100, 400, 300);
    return c.toDataURL('image/png').split(',')[1]!;
  });
  await page.getByLabel('Archivo o foto').setInputFiles({
    name: 'plano.png',
    mimeType: 'image/png',
    buffer: Buffer.from(image, 'base64'),
  });
  const photo = page.getByAltText('Foto del plano');
  await expect(photo).toBeVisible();
  const tap = async (x: number, y: number) => {
    const box = (await photo.boundingBox())!;
    await photo.click({ position: { x: (x / 800) * box.width, y: (y / 600) * box.height } });
  };
  // Dos metros y medio por punto de la foto, con el norte hacia arriba.
  const where = (x: number, y: number) =>
    `${(-37.7 - (y * 2.5) / 110_983).toFixed(6)}, ${(-59.8 + (x * 2.5) / 88_180).toFixed(6)}`;
  const start = page.getByRole('button', { name: 'Empezar a calcar' });
  for (const [i, [x, y]] of (
    [
      [100, 100],
      [700, 100],
      [100, 500],
    ] as const
  ).entries()) {
    await expect(start).toBeDisabled();
    await tap(x, y);
    // La marca queda donde se tocó: si no, se calca corrido sin darse cuenta.
    const [box, dot] = await Promise.all([
      photo.boundingBox(),
      page.locator('.photo circle').nth(i).boundingBox(),
    ]);
    expect(Math.abs(dot!.x + dot!.width / 2 - box!.x - (x / 800) * box!.width)).toBeLessThan(2);
    expect(Math.abs(dot!.y + dot!.height / 2 - box!.y - (y / 600) * box!.height)).toBeLessThan(2);
    await page.getByLabel(`Ubicación del punto ${i + 1}`).fill(where(x, y));
  }
  await start.click();
  for (const [x, y] of [
    [100, 100],
    [500, 100],
    [500, 400],
    [100, 400],
  ] as const)
    await tap(x, y);
  // 1000 por 750 metros.
  await expect(page.getByText(/Unas (74|75|76)(,\d)? ha/)).toBeVisible();
  await page.getByLabel('Nombre del potrero').fill('La loma');
  await page.getByRole('button', { name: 'Agregar este potrero' }).click();
  await page.getByRole('button', { name: 'Revisar antes de guardar' }).click();
  await page.getByRole('button', { name: 'Guardar 1 potrero' }).click();
  await expect(page.getByText('se guardó un potrero de plano.png')).toBeVisible();
});
