import { expect, test, type Page } from '@playwright/test';
import { addItem, onboard } from './helpers.ts';

/** Un campo con potrero, rodeo y diez vacas contadas. */
async function ranch(page: Page) {
  await onboard(page);
  await page.getByRole('link', { name: 'Mapa' }).click();
  await page.getByRole('button', { name: 'Agregar potrero' }).click();
  await page.getByRole('dialog').getByLabel('Nombre').fill('Lote 5');
  await page.getByRole('dialog').getByRole('button', { name: 'Agregar potrero' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}
async function herd(page: Page) {
  await page.getByRole('link', { name: 'Hacienda' }).click();
  await page.getByRole('button', { name: 'Crear rodeo' }).click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Nombre').fill('Cría');
  await form.getByRole('button', { name: 'Crear rodeo' }).click();
  await page.getByRole('button', { name: 'Entrada', exact: true }).click();
  await form.getByLabel('Categoría').selectOption({ label: 'vacas' });
  await form.getByLabel('Cabezas').fill('10');
  await form.getByRole('button', { name: 'Registrar entrada' }).click();
  await expect(page.getByText('10 cabezas en 1 rodeo')).toBeVisible();
}
const figure = (page: Page, label: string) =>
  page.locator('.figures > div').filter({ hasText: label }).locator('.figure');

test('importar una planilla: revisa, informa filas malas y no duplica', async ({ page }) => {
  await ranch(page);
  await herd(page);
  await page.getByRole('link', { name: 'Importar planilla' }).click();
  const csv = [
    'Caravana;Categoría;Rodeo;Peso;Fecha pesada',
    'A1;vaca;Cría;412,5;01/12/2026',
    'A2;vaca;Cría;398;01/12/2026',
    'A3;vaca;Invernada;401;01/12/2026',
    'A4;vaca;Cría;9999;01/12/2026',
  ].join('\n');
  const upload = () =>
    page
      .getByLabel(/^Archivo/)
      .setInputFiles({ name: 'hacienda.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await upload();
  await expect(figure(page, 'Caravanas nuevas')).toHaveText('2');
  await expect(figure(page, 'Con problemas')).toHaveText('2');
  await expect(page.getByText('No existe el rodeo "Invernada" en este campo')).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Descargar para corregir' }).click();
  expect((await download).suggestedFilename()).toBe('filas-para-corregir.csv');
  await page.getByRole('button', { name: 'Importar 2 filas' }).click();
  await expect(page.getByText(/Listo: 2 caravanas nuevas y 2 pesadas/)).toBeVisible();
  await upload();
  await expect(figure(page, 'Ya estaban')).toHaveText('2');
  await expect(page.getByRole('button', { name: 'No hay nada nuevo' })).toBeDisabled();
});

test('manga: pasan de a uno, se corrige una pasada y se identifica otra', async ({ page }) => {
  await ranch(page);
  await herd(page);
  await page.getByRole('link', { name: 'Manga' }).click();
  await page.getByRole('button', { name: 'Abrir manga' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Abrir manga' }).click();
  const pass = async (code: string, kilos: string) => {
    await page.getByLabel('Caravana').fill(code);
    await page.getByLabel('Peso en kg').fill(kilos);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: new RegExp(code) })).toBeVisible();
    // Queda listo para el que sigue, sin tocar la pantalla.
    await expect(page.getByLabel('Caravana')).toBeFocused();
    await expect(page.getByLabel('Caravana')).toHaveValue('');
  };
  await pass('B1', '400');
  await pass('B2', '420,5');
  await expect(figure(page, 'Promedio')).toHaveText('410,3 kg');
  await page.getByLabel('Caravana').fill('B2');
  await page.getByLabel('Peso en kg').fill('420');
  await page.getByRole('button', { name: 'Registrar', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'ya pasó' })).toBeVisible();

  const row = (code: string) => page.locator('.passes li').filter({ hasText: code });
  await row('B2').getByRole('button', { name: 'Anular' }).click();
  await page.getByLabel('¿Qué pasó?').fill('la balanza estaba mal');
  await page.getByRole('button', { name: 'Anular registro' }).click();
  await expect(figure(page, 'Pasaron')).toHaveText('1');
  await row('B1').getByRole('button', { name: 'Identificar' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Identificar' }).click();
  await expect(row('B1').getByText('Sin identificar')).toHaveCount(0);
  await page.getByRole('button', { name: 'Cerrar manga' }).click();
  await expect(page.getByRole('heading', { name: 'Anteriores' })).toBeVisible();
});

test('lluvias, maquinaria y labores por formulario y hablando', async ({ page }) => {
  await ranch(page);
  await page.getByRole('link', { name: 'Inventario' }).click();
  await addItem(page, 'Insumo agrícola', 'Semilla de soja', 'kg');
  await page.getByRole('button', { name: 'Cargar entrada' }).click();
  const form = page.getByRole('dialog');
  await form.getByLabel(/Cantidad/).fill('3000');
  await form.getByRole('button', { name: 'Registrar entrada' }).click();
  await expect(page.getByRole('status')).toContainText('Quedan 3.000');

  await page.getByRole('link', { name: 'Lluvias' }).click();
  for (const again of [false, true]) {
    await page.getByRole('button', { name: 'Registrar lluvia' }).first().click();
    await form.getByLabel('Milímetros').fill('12,5');
    await form.getByRole('button', { name: 'Registrar lluvia' }).click();
    if (!again) continue;
    await expect(form.getByRole('alert')).toContainText('ya hay 12,5 mm');
    await form.getByLabel(/se suma/).check();
    await form.getByRole('button', { name: 'Registrar lluvia' }).click();
  }
  await expect(figure(page, 'Últimos 7 días')).toHaveText('25 mm');

  await page.getByRole('link', { name: 'Maquinaria' }).click();
  await page.getByRole('button', { name: 'Agregar máquina' }).click();
  await form.getByLabel('Nombre').fill('Tractor grande');
  await form.getByLabel('Cuánto marca hoy').fill('3400');
  await form.getByRole('button', { name: 'Agregar', exact: true }).click();
  await page.getByRole('button', { name: 'Programar' }).click();
  await form.getByLabel('Mantenimiento').fill('Engrase general');
  await form.getByLabel('Cada cuántos días').fill('30');
  await form.getByRole('button', { name: 'Programar' }).click();
  await page.getByRole('button', { name: /Engrase general: Tractor grande/ }).click();
  await expect(page.getByRole('button', { name: 'Marcar como hecha' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Registrar mantenimiento' }).click();
  await form.getByRole('button', { name: 'Registrar', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Mantenimiento de Tractor grande');

  await page.getByRole('link', { name: 'Maquinaria' }).click();
  await page.getByRole('button', { name: 'Aguadas e instalaciones' }).click();
  await page.getByRole('button', { name: 'Agregar instalación' }).click();
  await form.getByLabel('Nombre').fill('Molino viejo');
  await form.getByLabel('En qué potrero está').selectOption({ index: 1 });
  await form.getByRole('button', { name: 'Agregar', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Cambiar de lugar' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Tractor grande' })).toHaveCount(0);

  await page.getByRole('link', { name: 'Agricultura' }).click();
  await page.getByRole('button', { name: 'Crear campaña' }).click();
  await form.getByRole('button', { name: 'Crear campaña' }).click();
  await page.getByRole('button', { name: 'Agregar cultivo' }).click();
  await form.getByLabel('Hectáreas').fill('40');
  await form.getByRole('button', { name: 'Agregar cultivo' }).click();
  await page.getByRole('button', { name: 'Hablar con el asistente' }).click();
  const box = page.getByRole('complementary', { name: 'Asistente' });
  const say = async (text: string) => {
    await box.getByLabel('Mensaje').fill(text);
    await box.getByRole('button', { name: 'Enviar' }).click();
  };
  await say('Agendá la siembra de la soja para mañana con 80 kilos por hectárea de semilla');
  await expect(box.getByText('harían falta 3.200 kg')).toBeVisible();
  await box.getByRole('button', { name: 'Confirmar' }).click();
  await expect(box.getByText('Listo, quedó registrado')).toBeVisible();
  await say('¿cuánto llovió esta semana?');
  await expect(box.getByText(/llovieron 25 mm en los últimos 7 días/)).toBeVisible();
  await box.getByRole('button', { name: 'Cerrar' }).click();

  const task = page.getByRole('button', { name: /Siembra: Soja en Lote 5/ });
  await expect(task).toContainText('Falta insumo');
  await task.click();
  await page.getByRole('button', { name: 'Registrar labor' }).last().click();
  await expect(form.getByLabel(/Total usado/)).toHaveValue('3200');
  await form.getByLabel(/Total usado/).fill('2900');
  await form.getByRole('button', { name: 'Registrar labor' }).click();
  await expect(page.getByText('Implantado')).toBeVisible();
  await expect(page.getByText('No hay órdenes abiertas en esta campaña')).toBeVisible();
  await expect(page.getByRole('cell', { name: '2.900 kg de Semilla de soja' })).toBeVisible();
  await expect(page.getByRole('cell', { name: /Orden 1.*9 % menos/ })).toBeVisible();
});

test('granos: orden en papel, cosecha al depósito, viajes y una sola liquidación', async ({
  page,
}) => {
  await ranch(page);
  const form = page.getByRole('dialog');
  await page.getByRole('link', { name: 'Agricultura' }).click();
  await page.getByRole('button', { name: 'Crear campaña' }).click();
  await form.getByRole('button', { name: 'Crear campaña' }).click();
  await page.getByRole('button', { name: 'Agregar cultivo' }).click();
  await form.getByLabel('Hectáreas').fill('40');
  await form.getByRole('button', { name: 'Agregar cultivo' }).click();
  await page.getByRole('button', { name: 'Hacer una orden' }).first().click();
  await form.getByLabel('Fecha prevista').fill('2027-06-01');
  await form.getByLabel(/^Hectáreas/).fill('40');
  await form.getByRole('button', { name: 'Guardar orden' }).click();
  await page.getByRole('link', { name: 'Ver la hoja' }).click();
  await expect(page.getByRole('heading', { name: /Orden de labor 1/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Imprimir o guardar PDF' })).toBeVisible();

  await page.getByRole('link', { name: 'Agricultura' }).first().click();
  await page.getByRole('button', { name: 'Hablar con el asistente' }).click();
  const box = page.getByRole('complementary', { name: 'Asistente' });
  const say = async (what: string) => {
    await box.getByLabel('Mensaje').fill(what);
    await box.getByRole('button', { name: 'Enviar' }).click();
  };
  const confirm = async () => {
    await box.getByRole('button', { name: 'Confirmar' }).click();
    await expect(box.getByRole('button', { name: 'Confirmar' })).toHaveCount(0);
  };
  await say('Agregá el comprador Acopio ficticio');
  await confirm();
  await say('Cosechamos toda la soja, 120 toneladas');
  await expect(box.getByText('¿Dónde quedó el grano?')).toBeVisible();
  await say('En el galpón norte');
  await confirm();
  await say('Entregamos 30 toneladas de soja a Acopio ficticio');
  await confirm();
  await box.getByRole('button', { name: 'Cerrar' }).click();
  const silos = page.locator('.stock .qty');
  await expect(silos).toHaveText('90 t');

  await page.getByRole('button', { name: 'Entregar grano' }).click();
  await form.getByLabel('Kilos que salieron').fill('28.000');
  await form.getByLabel('A quién').selectOption({ label: 'Acopio ficticio' });
  await form.getByRole('button', { name: 'Registrar entrega' }).click();
  await expect(silos).toHaveText('62 t');

  // Un contrato a fijar, por voz; el análisis de una entrega descuenta su merma al liquidar.
  await page.getByRole('button', { name: 'Hablar con el asistente' }).click();
  await say('Vendimos 40 toneladas de soja a Acopio ficticio a fijar sin plazo, contrato 77');
  await confirm();
  await say('Fijé 10 toneladas del contrato 77 a 310 dólares');
  await confirm();
  await box.getByRole('button', { name: 'Cerrar' }).click();
  await page.getByRole('button', { name: 'Cargar análisis' }).first().click();
  await form.getByLabel('Humedad, %').fill('14,8');
  await form.getByLabel('Kilos de merma').fill('400');
  await form.getByRole('button', { name: 'Guardar análisis' }).click();
  await expect(page.getByText(/humedad 14,8 %, merma 400 kg/).first()).toBeVisible();

  await page.getByRole('link', { name: 'Compras y ventas' }).click();
  await page.getByRole('button', { name: 'Reservas y contratos' }).click();
  await expect(page.getByText(/Fijadas 10 t a .*promedio; faltan 30 t/)).toBeVisible();
  await page.getByRole('button', { name: 'Facturas de venta' }).click();
  await expect(page.getByText('Grano entregado sin liquidar')).toBeVisible();
  await page.getByRole('button', { name: 'Cargar su liquidación' }).first().click();
  await form.getByLabel('Entregas de grano que liquida').selectOption({ index: 1 });
  await expect(form.getByText('Vacío: 57.600 kg')).toBeVisible();
  await form.getByLabel(/^Precio por tonelada/).fill('300.000');
  await form.getByRole('combobox', { name: 'IVA', exact: true }).selectOption('10.5');
  await form.getByRole('button', { name: 'Guardar factura' }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByText('Grano entregado sin liquidar')).toHaveCount(0);

  await page.getByRole('link', { name: 'Agricultura' }).click();
  await expect(page.getByText(/falta el precio de referencia/)).toBeVisible();
});

test('corral: ración, encierre con conversión y rotación en el calendario', async ({ page }) => {
  await ranch(page);
  await herd(page);
  await page.getByRole('link', { name: 'Inventario' }).click();
  await addItem(page, 'Alimento y forraje', 'Maíz molido', 'kg');
  const form = page.getByRole('dialog');
  await page.getByRole('button', { name: 'Entrada de rollos' }).click();
  await form.getByLabel(/Cantidad/).fill('5000');
  await form.getByRole('button', { name: 'Registrar entrada' }).click();
  await expect(page.getByRole('status')).toContainText('5.000');

  await page.getByRole('link', { name: 'Pastoreo y corrales' }).click();
  await page.getByRole('button', { name: 'Configurar' }).click();
  await form.getByLabel('Días de pastoreo').fill('15');
  await form.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText(/^Rotar el/)).toBeVisible();
  await page.getByRole('link', { name: 'Calendario' }).click();
  await page.getByRole('button', { name: /Rotar Lote 5/ }).click();
  await expect(page.getByRole('button', { name: 'Marcar como hecha' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Registrar traslado' })).toBeVisible();
  await form.getByRole('button', { name: 'Cerrar' }).click();

  await page.getByRole('link', { name: 'Pastoreo y corrales' }).click();
  await page.getByRole('button', { name: 'Medir pasto' }).click();
  await form.getByLabel('Hay, en kg').fill('1.800');
  await form.getByLabel('Dejar, en kg').fill('800');
  await form.getByRole('button', { name: 'Guardar medición' }).click();
  await expect(page.getByText(/falta .*cuánto come cada cabeza/)).toBeVisible();
  // La medición siguiente arranca con lo que se dejaba.
  await page.getByRole('button', { name: 'Medir pasto' }).click();
  await expect(form.getByLabel('Dejar, en kg')).toHaveValue('800');
  await form.getByRole('button', { name: 'Cancelar' }).click();
  await page.getByRole('button', { name: 'Configurar' }).click();
  await form.getByLabel('Uso').selectOption({ label: 'Corral' });
  await form.getByRole('button', { name: 'Guardar' }).click();
  await page.getByRole('button', { name: 'Abrir encierre' }).click();
  await form.getByLabel(/Peso promedio/).fill('310');
  await form.getByRole('button', { name: 'Abrir encierre' }).click();
  await page.getByRole('button', { name: 'Cargar ración' }).click();
  await form.getByLabel('Nombre').fill('Engorde');
  await form.getByLabel('Formulada por').fill('Nutricionista de prueba');
  await form.getByLabel('Ingrediente').selectOption({ label: 'Maíz molido' });
  await form.getByLabel(/Porcentaje/).fill('100');
  await form.getByRole('button', { name: 'Guardar ración' }).click();
  await expect(page.getByText(/^100 % Maíz molido/)).toBeVisible();

  await page.getByRole('button', { name: 'Hablar con el asistente' }).click();
  const box = page.getByRole('complementary', { name: 'Asistente' });
  await box.getByLabel('Mensaje').fill('Dimos 120 kilos de ración en el lote 5');
  await box.getByRole('button', { name: 'Enviar' }).click();
  await expect(box.getByText(/12 kg por cabeza/)).toBeVisible();
  await box.getByRole('button', { name: 'Confirmar' }).click();
  await expect(box.getByText('Listo, quedó registrado')).toBeVisible();
  await box.getByRole('button', { name: 'Cerrar' }).click();
  await expect(page.getByRole('cell', { name: 'Ración Engorde' })).toBeVisible();
  await expect(page.getByRole('cell', { name: '120 kg' })).toBeVisible();
});

test('compras: pedido, recepción, factura, pago y libro diario', async ({ page }) => {
  await onboard(page);
  const form = page.getByRole('dialog');
  await page.getByRole('link', { name: 'Compras y ventas' }).click();
  await page.getByRole('button', { name: 'Agregar proveedor o comprador' }).click();
  await form.getByLabel('Nombre o razón social').fill('Agro de prueba');
  await form.getByRole('button', { name: 'Agregar' }).click();
  await page.getByRole('button', { name: 'Cargar pedido' }).click();
  await form.getByRole('combobox', { name: 'Artículo', exact: true }).selectOption({ index: 1 });
  await form.getByLabel(/^Cantidad/).fill('100');
  await form.getByLabel(/^Precio por rollo/).fill('30.000');
  await expect(form.getByText('Son $ 3.000.000')).toBeVisible();
  await form.getByRole('button', { name: 'Guardar pedido' }).click();
  await expect(page.getByText('Esperando entrega')).toBeVisible();

  await page.getByRole('button', { name: 'Hablar con el asistente' }).click();
  const box = page.getByRole('complementary', { name: 'Asistente' });
  await box.getByLabel('Mensaje').fill('Llegaron 40 rollos del pedido al galpón norte');
  await box.getByRole('button', { name: 'Enviar' }).click();
  await expect(box.getByText(/Del pedido quedan 60 rollos/)).toBeVisible();
  await box.getByRole('button', { name: 'Confirmar' }).click();
  await expect(box.getByText('Listo, quedó registrado')).toBeVisible();
  await box.getByRole('button', { name: 'Cerrar' }).click();
  await expect(page.getByText('faltan 60 rollos')).toBeVisible();

  await page.getByRole('button', { name: 'Cargar su factura' }).click();
  await form.getByLabel('Neto, sin IVA').fill('3.000.000');
  await form.getByRole('button', { name: 'Guardar factura' }).click();
  await expect(form.getByText('Elegí la alícuota de IVA')).toBeVisible();
  await form.getByRole('combobox', { name: 'IVA', exact: true }).selectOption('10.5');
  await expect(form.getByText(/Total \$\s3\.315\.000/)).toBeVisible();
  await form.getByRole('button', { name: 'Guardar factura' }).click();
  await expect(form).toHaveCount(0);

  await page.getByRole('link', { name: 'Finanzas' }).click();
  await page.getByRole('button', { name: 'Agregar cuenta' }).click();
  await form.getByLabel('Nombre').fill('Banco de prueba');
  await form.getByLabel('Tipo').selectOption({ label: 'Banco' });
  await form.getByLabel('Saldo inicial').fill('5.000.000');
  await form.getByRole('button', { name: 'Agregar cuenta' }).click();
  await expect(figure(page, 'Banco de prueba')).toHaveText('$ 5.000.000');
  await page.getByRole('button', { name: 'Registrar pago' }).click();
  await form.getByLabel('Importe').fill('3.315.000,00');
  await form.getByRole('button', { name: 'Registrar pago' }).click();
  await expect(figure(page, 'Banco de prueba')).toHaveText('$ 1.685.000');
  await expect(page.getByText('No hay facturas pendientes')).toBeVisible();
  await expect(page.getByRole('table', { name: /^IVA de/ })).toContainText(/A favor\$\s315\.000/);
  const taxes = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Descargar facturas del mes' }).click();
  expect((await taxes).suggestedFilename()).toMatch(/^iva-\d{4}-\d\d\.csv$/);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Descargar libro diario' }).click();
  expect((await download).suggestedFilename()).toMatch(/^libro-diario-.*\.csv$/);
  // Pagar no toca el stock: siguen los 40 que llegaron.
  await page.getByRole('link', { name: 'Inventario' }).click();
  await expect(page.locator('.stock').first()).toContainText('40');
});

test('depósitos: pasar rollos, contar con diferencia y avisar por debajo del mínimo', async ({
  page,
}) => {
  await onboard(page);
  const form = page.getByRole('dialog');
  await page.getByRole('button', { name: 'Entrada de rollos' }).click();
  await form.getByLabel(/Cantidad/).fill('40');
  await form.getByRole('button', { name: 'Registrar entrada' }).click();
  await page.getByRole('button', { name: 'Pasar a otro depósito' }).click();
  await form.getByLabel(/Cantidad/).fill('15');
  await form.getByRole('button', { name: 'Registrar traslado' }).click();
  await expect(page.locator('.stock .qty')).toHaveText([/25/, /15/]);

  await page.getByRole('button', { name: 'Registrar recuento' }).click();
  await form.getByLabel(/^Cuánto hay/).fill('23');
  await expect(form.getByText(/faltan 2 rollos/)).toBeVisible();
  await form.getByLabel('Motivo de la diferencia').fill('Se mojaron dos');
  await form.getByRole('button', { name: 'Registrar recuento' }).click();
  await expect(page.locator('.stock .qty')).toHaveText([/23/, /15/]);
  await expect(
    page.locator('.log').getByText(/faltan 2 rollos. Motivo: Se mojaron dos/),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Hablar con el asistente' }).click();
  const box = page.getByRole('complementary', { name: 'Asistente' });
  const say = async (what: string) => {
    await box.getByLabel('Mensaje').fill(what);
    await box.getByRole('button', { name: 'Enviar' }).click();
  };
  await say('Avisame cuando queden menos de 50 rollos de alfalfa');
  await box.getByRole('button', { name: 'Confirmar' }).click();
  await expect(box.getByText('Listo, quedó registrado')).toBeVisible();
  await say('¿Qué hay que comprar?');
  await expect(box.getByText(/quedan 38 rollos y el mínimo es 50 rollos/)).toBeVisible();
  await box.getByRole('button', { name: 'Cerrar' }).click();
  await page.getByRole('link', { name: 'Hoy' }).click();
  await expect(page.getByRole('region', { name: 'Por debajo del mínimo' })).toContainText('38');

  await page.getByRole('link', { name: 'Inventario' }).click();
  await page.getByRole('button', { name: 'Quién aprueba los recuentos' }).click();
  await form.getByLabel('Cuando hay una diferencia').selectOption('above');
  await form.getByRole('button', { name: 'Guardar' }).click();
  await page.getByRole('button', { name: 'Registrar recuento' }).click();
  await form.getByLabel(/^Cuánto hay/).fill('10');
  await expect(form.getByText('El saldo se ajusta cuando lo apruebe otra persona')).toBeVisible();
  await form.getByLabel('Motivo de la diferencia').fill('No cierra');
  await form.getByRole('button', { name: 'Registrar recuento' }).click();
  const waiting = page.getByRole('region', { name: 'Recuentos por aprobar' });
  await expect(waiting).toContainText('faltan 13 rollos');
  // Lo contó esta misma persona: no se le ofrece aprobarlo.
  await expect(waiting.getByRole('button')).toHaveCount(0);
  await expect(page.locator('.stock .qty')).toHaveText([/23/, /15/]);
});

test('envases, devolución, medidor nuevo y tarea mensual', async ({ page }) => {
  await ranch(page);
  const form = page.getByRole('dialog');
  await page.getByRole('link', { name: 'Inventario' }).click();
  await addItem(page, 'Insumo agrícola', 'Glifosato', 'litros');
  await page.getByRole('button', { name: 'Cómo viene envasado' }).click();
  await form.getByLabel('Artículo').selectOption({ label: 'Glifosato' });
  await form.getByLabel('Envase').fill('Bidón');
  await form.getByLabel(/^Cuánto trae/).fill('20');
  await form.getByRole('button', { name: 'Guardar envase' }).click();
  await expect(page.getByText('Glifosato (bidón de 20 litros)')).toBeVisible();
  await page.getByRole('button', { name: 'Cargar entrada' }).last().click();
  await form.getByLabel('Se cuenta en').selectOption('pack');
  await form.getByLabel('Cantidad (bidones)').fill('5');
  await expect(form.getByText('Son 100 litros')).toBeVisible();
  await form.getByRole('button', { name: 'Registrar entrada' }).click();
  await expect(page.getByRole('status')).toContainText('Quedan 100');

  await page.getByRole('button', { name: 'Hablar con el asistente' }).click();
  const box = page.getByRole('complementary', { name: 'Asistente' });
  const say = async (what: string) => {
    await box.getByLabel('Mensaje').fill(what);
    await box.getByRole('button', { name: 'Enviar' }).click();
    await box.getByRole('button', { name: 'Confirmar' }).click();
    await expect(box.getByRole('button', { name: 'Confirmar' })).toHaveCount(0);
  };
  await say('Agregá el proveedor Agro ficticio');
  await say('Devolvimos 2 bidones de glifosato a Agro ficticio porque vinieron rotos');
  await say('Recordame pagar la luz el 10 de cada mes');
  await box.getByRole('button', { name: 'Cerrar' }).click();
  await expect(page.locator('.log').getByText(/Devolución a Agro ficticio/)).toBeVisible();
  await expect(page.locator('.stock .qty').filter({ hasText: '60' })).toBeVisible();

  await page.getByRole('link', { name: 'Calendario' }).click();
  await page
    .getByRole('button', { name: /Pagar la luz/ })
    .first()
    .click();
  await expect(form.getByText('El 10 de cada mes')).toBeVisible();
  await page.getByRole('button', { name: 'Cambiar', exact: true }).click();
  await expect(form.getByLabel('Se repite')).toHaveValue('m1');
  await form.getByRole('button', { name: 'Cancelar' }).first().click();

  await page.getByRole('link', { name: 'Maquinaria' }).click();
  await page.getByRole('button', { name: 'Agregar máquina' }).click();
  await form.getByLabel('Nombre').fill('Tractor grande');
  await form.getByLabel('Cuánto marca hoy').fill('3400');
  await form.getByRole('button', { name: 'Agregar', exact: true }).click();
  await page.getByRole('button', { name: 'Se cambió el medidor' }).click();
  await form.getByLabel('Cuánto marcaba el viejo').fill('3410');
  await form.getByRole('button', { name: 'Registrar cambio' }).click();
  await expect(page.getByRole('status')).toContainText('el nuevo arranca en 0');
  await expect(page.locator('.figure', { hasText: '0 h' })).toBeVisible();
});

test('costos: un gasto se imputa solo, se corrige, se compara, se simula y se pregunta', async ({
  page,
}) => {
  await ranch(page);
  await herd(page);
  const form = page.getByRole('dialog');
  await page.getByRole('link', { name: 'Finanzas' }).click();
  await page.getByRole('button', { name: 'Agregar cuenta' }).click();
  await form.getByLabel('Nombre').fill('Banco de prueba');
  await form.getByLabel('Saldo inicial').fill('5.000.000');
  await form.getByRole('button', { name: 'Agregar cuenta' }).click();
  await page.getByRole('button', { name: 'Registrar gasto' }).click();
  await form.getByLabel('¿En qué?').fill('Jornales');
  await form.getByLabel('Tipo de gasto').selectOption({ label: 'Sueldos y jornales' });
  await form.getByLabel('Importe').fill('100.000');
  await form.getByRole('button', { name: 'Registrar gasto' }).click();
  await expect(form).toHaveCount(0);

  await page.getByRole('link', { name: 'Costos' }).click();
  await expect(figure(page, 'Costo del período')).toHaveText(/\$\s100\.000/);
  const view = (name: string) => page.getByRole('button', { name, exact: true }).click();
  await view('Imputaciones');
  await page.getByRole('button', { name: 'Corregir' }).click();
  await form.getByLabel('Se le carga a').selectOption({ label: 'Rodeo Cría' });
  await form.getByLabel('Motivo').fill('Trabajaron con las vacas');
  await form.getByRole('button', { name: 'Guardar corrección' }).click();
  await expect(form).toHaveCount(0);
  await view('Ganadería');
  await expect(page.getByRole('row', { name: /^Cría/ }).first()).toContainText('100.000');

  await view('Presupuesto');
  await page.getByRole('button', { name: 'Cargar presupuesto' }).click();
  await form.getByLabel('De qué').selectOption({ label: 'Personal' });
  await form.getByLabel('Importe por mes').fill('50.000');
  await form.getByRole('button', { name: 'Guardar presupuesto' }).click();
  await expect(page.getByRole('row', { name: /^Personal Desviado/ })).toContainText('+100 %');

  await view('Simulador');
  // De 0 a 20 %, con el teclado: la pantalla no guarda nada.
  const slider = page.getByRole('slider', { name: /Los demás costos/ });
  await slider.focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('row', { name: /^Costos/ })).toContainText(/100\.000.*120\.000/);
  await view('Resumen');
  await expect(figure(page, 'Costo del período')).toHaveText(/\$\s100\.000/);

  await page.getByRole('button', { name: 'Hablar con el asistente' }).click();
  const box = page.getByRole('complementary', { name: 'Asistente' });
  const say = async (what: string) => {
    await box.getByLabel('Mensaje').fill(what);
    await box.getByRole('button', { name: 'Enviar' }).click();
  };
  await say('¿Cuánto me cuesta producir un kilo de carne?');
  await expect(box.getByText(/No los estimo/)).toBeVisible();
  await say('La vaca está a 2000 pesos el kilo según el mercado');
  await box.getByRole('button', { name: 'Confirmar' }).click();
  await expect(box.getByText('Listo, quedó registrado')).toBeVisible();
  await box.getByRole('button', { name: 'Cerrar' }).click();
  await view('Supuestos');
  await expect(page.getByRole('row', { name: /^vacas/ })).toContainText('2.000');
  await page.getByRole('link', { name: 'Hoy' }).click();
  await expect(page.getByText(/te pasaste del presupuesto en personal/)).toBeVisible();
});

const PDF = Buffer.from('%PDF-1.4 papel de prueba');
test('papeles y reportes: se sube, vence en el calendario, se abre, se pregunta y se informa', async ({
  page,
}) => {
  await ranch(page);
  await herd(page);
  await page.getByRole('link', { name: 'Documentos' }).click();
  const input = page.getByLabel('Archivo');
  await input.setInputFiles({ name: 'falso.pdf', mimeType: 'application/pdf', buffer: Buffer.from('no soy un pdf') }); // prettier-ignore
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Subí un PDF o una foto');
  await input.setInputFiles({ name: 'Poliza_tractor.pdf', mimeType: 'application/pdf', buffer: PDF }); // prettier-ignore
  const form = page.getByRole('dialog');
  await expect(form.getByLabel('Nombre')).toHaveValue('Poliza tractor');
  await form.getByRole('button', { name: 'Guardar' }).click();
  await expect(form.getByRole('alert')).toContainText('Elegí el tipo');
  await form.getByLabel('Tipo').selectOption({ label: 'Seguro' });
  const due = new Date(Date.now() + 5 * 864e5).toLocaleDateString('en-CA');
  await form.getByLabel('Vence').fill(due);
  await form.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByRole('heading', { name: 'Poliza tractor' })).toBeVisible();
  const popup = page.waitForEvent('popup');
  const file = page.context().waitForEvent('response', (r) => r.url().includes('/api/files/'));
  await page.getByRole('button', { name: 'Abrir' }).click();
  const got = await file;
  expect(got.status()).toBe(200);
  expect(got.headers()['content-type']).toBe('application/pdf');
  await (await popup).close();
  const stale = await page.request.get('/api/files/nada.nada');
  expect(stale.status()).toBe(404);

  await page.getByRole('link', { name: 'Calendario' }).click();
  await expect(page.getByText('Vence Poliza tractor').first()).toBeVisible();

  await page.getByRole('button', { name: 'Hablar con el asistente' }).click();
  const box = page.getByRole('complementary', { name: 'Asistente' });
  const say = async (what: string) => {
    await box.getByLabel('Mensaje').fill(what);
    await box.getByRole('button', { name: 'Enviar' }).click();
  };
  await say('¿Cuándo vence el seguro del tractor?');
  await expect(box.getByText(/Poliza tractor, vence/)).toBeVisible();
  await say('Mostrame el informe de este mes');
  await box.getByRole('link', { name: 'Abrir el informe' }).click();
  await box.getByRole('button', { name: 'Cerrar' }).click();
  await expect(page.getByRole('heading', { name: 'Movimiento de hacienda' })).toBeVisible();
  await expect(page.getByRole('row', { name: /^Vacas 0 10 0 0 0 0 10/ })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Bajar planilla' }).first().click();
  expect((await download).suggestedFilename()).toMatch(/^cattle-\d{4}-\d{2}\.csv$/);
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('heading', { name: 'Movimiento de hacienda' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Principal' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Imprimir o guardar PDF' })).toBeHidden();
});

test('valores: cobrar con cheque, depositarlo, conciliar el banco, acreditar y cerrar el mes', async ({
  page,
}) => {
  await onboard(page);
  const form = page.getByRole('dialog');
  await page.getByRole('link', { name: 'Finanzas' }).click();
  await page.getByRole('button', { name: 'Agregar cuenta' }).click();
  await form.getByLabel('Nombre').fill('Banco de prueba');
  await form.getByLabel('Tipo').selectOption({ label: 'Banco' });
  await form.getByLabel('Saldo inicial').fill('100.000');
  await form.getByRole('button', { name: 'Agregar cuenta' }).click();
  await expect(figure(page, 'Banco de prueba')).toHaveText('$ 100.000');

  await page.getByRole('link', { name: 'Compras y ventas' }).click();
  await page.getByRole('button', { name: 'Agregar proveedor o comprador' }).click();
  await form.getByLabel('Nombre o razón social').fill('Cliente de prueba');
  await form.getByRole('button', { name: 'Agregar' }).click();
  await page.getByRole('button', { name: 'Facturas de venta' }).click();
  await page.getByRole('button', { name: 'Cargar factura' }).click();
  await form.getByLabel('Neto, sin IVA').fill('50.000');
  await form.getByRole('combobox', { name: 'IVA', exact: true }).first().selectOption('0');
  await form.getByRole('button', { name: 'Guardar factura' }).click();
  await page.getByRole('button', { name: 'Registrar cobro' }).click();
  await form.getByLabel('Con qué pagan').selectOption({ label: 'Un cheque' });
  await form.getByLabel('Banco que lo emite').fill('Banco ficticio');
  await form.getByLabel('Número').fill('555');
  await form.getByLabel('Se cobra el').fill(await form.getByLabel('Fecha').inputValue());
  await form.getByLabel('Importe').fill('50.000');
  await form.getByRole('button', { name: 'Registrar cobro' }).click();
  await expect(page.getByText('Cobrada')).toBeVisible();

  // Pagada con cheque, el banco no se mueve hasta depositarlo.
  await page.getByRole('link', { name: 'Finanzas' }).click();
  await expect(figure(page, 'Banco de prueba')).toHaveText('$ 100.000');
  await page.getByRole('button', { name: 'Cheques y saldos a favor' }).click();
  await page.getByRole('button', { name: 'Se depositó' }).click();
  await form.getByRole('button', { name: 'Registrar depósito' }).click();
  await expect(page.getByRole('cell', { name: /^Depositado/ })).toBeVisible();

  await page.getByRole('button', { name: 'Conciliación y cierre' }).click();
  const save = page.getByRole('button', { name: 'Guardar conciliación' });
  await page.getByLabel('Saldo del extracto').fill('150.000');
  await page.getByRole('checkbox', { name: /^Cuenta Banco/ }).check();
  await expect(page.getByText(/Diferencia con el extracto: \$\s50\.000/)).toBeVisible();
  await expect(save).toBeDisabled();
  await page.getByRole('checkbox', { name: /depositado en/ }).check();
  await save.click();
  await expect(page.getByText('No queda nada por conciliar')).toBeVisible();

  // Lo ya cobrado que se acredita queda a favor del cliente.
  await page.getByRole('link', { name: 'Compras y ventas' }).click();
  await page.getByRole('button', { name: 'Facturas de venta' }).click();
  await page.getByRole('button', { name: 'Nota de crédito' }).click();
  await form.getByLabel(/neto a descontar/).fill('10.000');
  await form.getByLabel('Motivo').fill('Bonificación');
  await form.getByRole('button', { name: 'Guardar nota' }).click();
  await expect(page.getByText(/Con notas de crédito por \$\s10\.000/)).toBeVisible();

  await page.getByRole('link', { name: 'Finanzas' }).click();
  await page.getByRole('button', { name: 'Cheques y saldos a favor' }).click();
  await expect(page.getByText('a favor del cliente', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Conciliación y cierre' }).click();
  await page.getByRole('button', { name: 'Cerrar meses' }).click();
  await form.getByRole('button', { name: 'Cerrar', exact: true }).click();
  await expect(page.getByText(/Los libros están cerrados hasta/)).toBeVisible();

  await page.getByRole('button', { name: 'Hablar con el asistente' }).click();
  const box = page.getByRole('complementary', { name: 'Asistente' });
  await box.getByLabel('Mensaje').fill('¿Hasta qué mes están cerrados los libros?');
  await box.getByRole('button', { name: 'Enviar' }).click();
  await expect(box.getByText(/cerrados hasta/)).toBeVisible();
});

test('ventas: se reserva, sale en su viaje, llega con desbaste y se factura el flete', async ({
  page,
}) => {
  await ranch(page);
  await herd(page);
  const form = page.getByRole('dialog');
  await page.getByRole('link', { name: 'Compras y ventas' }).click();
  for (const name of ['Frigorífico ficticio', 'Transporte ficticio']) {
    await page
      .getByRole('button', { name: /^Agregar (proveedor o comprador|a la agenda)$/ })
      .click();
    await form.getByLabel('Nombre o razón social').fill(name);
    await form.getByRole('button', { name: 'Agregar' }).click();
    await expect(form).toHaveCount(0);
  }
  await page.getByRole('button', { name: 'Reservas y contratos' }).click();
  await page.getByRole('button', { name: 'Hablar con el asistente' }).click();
  const box = page.getByRole('complementary', { name: 'Asistente' });
  await box
    .getByLabel('Mensaje')
    .fill('Reservá 8 vacas para el Frigorífico ficticio a 2.500 pesos el kilo');
  await box.getByRole('button', { name: 'Enviar' }).click();
  await box.getByRole('button', { name: 'Confirmar' }).click();
  await expect(box.getByText('Listo, quedó registrado')).toBeVisible();
  await box.getByRole('button', { name: 'Cerrar' }).click();
  await expect(
    page.getByRole('heading', { name: '8 vacas de Cría para Frigorífico ficticio' }),
  ).toBeVisible();

  // Vender a otro lo prometido pide confirmarlo.
  await page.getByRole('link', { name: 'Hacienda' }).click();
  await page.getByRole('button', { name: 'Salida', exact: true }).click();
  await form.getByLabel('Motivo').selectOption({ label: 'Venta' });
  await form.getByLabel('Cabezas').fill('5');
  await form.getByRole('button', { name: 'Registrar salida' }).click();
  await expect(form.getByText(/con reserva para Frigorífico ficticio/)).toBeVisible();
  await expect(form.getByLabel(/reservado para otro/)).toBeVisible();
  await form.getByRole('button', { name: 'Cancelar' }).click();

  await page.getByRole('link', { name: 'Compras y ventas' }).click();
  await page.getByRole('button', { name: 'Reservas y contratos' }).click();
  await page.getByRole('button', { name: 'Programar viaje' }).click();
  await form.getByLabel('Cuándo se carga').fill(new Date().toISOString().slice(0, 10));
  await form.getByLabel('A dónde va').fill('Planta ficticia');
  await form.getByLabel('Transportista').selectOption({ label: 'Transporte ficticio' });
  await form.getByLabel('Flete acordado').fill('200.000');
  await form.getByRole('button', { name: 'Programar viaje' }).click();
  await expect(form).toHaveCount(0);
  await page.getByRole('button', { name: 'Viajes', exact: true }).click();
  await page.getByRole('button', { name: 'Cargar el camión' }).click();
  await expect(form.getByLabel('Cabezas')).toHaveValue('8');
  await form.getByRole('button', { name: 'Registrar salida' }).click();
  await expect(page.getByText('En camino')).toBeVisible();
  await page.getByRole('button', { name: 'Registrar llegada' }).click();
  await form.getByLabel('Cabezas que llegaron').fill('8');
  await form.getByLabel('Kilos en la salida').fill('3.600');
  await form.getByLabel('Kilos en destino').fill('3.420');
  await form.getByRole('button', { name: 'Registrar llegada' }).click();
  await expect(page.getByText('Desbaste: 180 kg (5 %)')).toBeVisible();

  await page.getByRole('button', { name: 'Cargar su factura' }).click();
  await expect(form.getByText(/^Acordado: \$\s200\.000/)).toBeVisible();
  await form.getByLabel(/^Neto del flete/).fill('200.000');
  await form.getByRole('combobox', { name: 'IVA', exact: true }).first().selectOption('21');
  await form.getByRole('button', { name: 'Guardar factura' }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Cargar su factura' })).toHaveCount(0);
});

test('extracto: se importa, marca lo que coincide, carga lo que falta y concilia', async ({
  page,
}) => {
  await onboard(page);
  const form = page.getByRole('dialog');
  await page.getByRole('link', { name: 'Finanzas' }).click();
  await page.getByRole('button', { name: 'Agregar cuenta' }).click();
  await form.getByLabel('Nombre').fill('Banco de prueba');
  await form.getByLabel('Tipo').selectOption({ label: 'Banco' });
  await form.getByLabel('Saldo inicial').fill('100.000');
  const today = await form.getByLabel('A la fecha').inputValue();
  await form.getByRole('button', { name: 'Agregar cuenta' }).click();
  await expect(figure(page, 'Banco de prueba')).toHaveText('$ 100.000');
  await page.getByRole('button', { name: 'Registrar gasto' }).click();
  await form.getByLabel('¿En qué?').fill('Alambre');
  await form.getByLabel('Importe').fill('20.000');
  await form.getByRole('button', { name: 'Registrar gasto' }).click();
  await expect(figure(page, 'Banco de prueba')).toHaveText('$ 80.000');

  await page.getByRole('button', { name: 'Conciliación y cierre' }).click();
  const day = today.split('-').reverse().join('/');
  await page.getByLabel(/^Extracto en Excel o CSV/).setInputFiles({
    name: 'extracto.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      `Cuenta de prueba\nFecha;Concepto;Débito;Crédito;Saldo\n${day};COMPRA;20.000,00;;80.000,00\n${day};COMISION;1.500,50;;78.499,50\n`,
    ),
  });
  await expect(page.getByText(/2 coinciden con lo registrado y 1 faltan/)).toBeVisible();
  await expect(page.getByLabel('Saldo del extracto')).toHaveValue('78499,50');
  const save = page.getByRole('button', { name: 'Guardar conciliación' });
  await expect(save).toBeDisabled();
  await page.getByRole('button', { name: 'Es un gasto' }).click();
  await expect(form.getByLabel('Importe')).toHaveValue('1500,50');
  await expect(form.getByLabel('Tipo de gasto')).toHaveValue('fees');
  await form.getByRole('button', { name: 'Registrar gasto' }).click();
  await expect(page.getByText('Coincide con el extracto.')).toBeVisible();
  await expect(page.getByText('En el banco y sin registrar')).toHaveCount(0);
  await save.click();
  await expect(page.getByText('No queda nada por conciliar')).toBeVisible();
});

test('cotizaciones: se comparan y la elegida pasa a pedido con su precio', async ({ page }) => {
  await ranch(page);
  await page.getByRole('link', { name: 'Inventario' }).click();
  await addItem(page, 'Insumo agrícola', 'Urea', 'kg');
  await page.getByRole('link', { name: 'Compras y ventas' }).click();
  const form = page.getByRole('dialog');
  for (const name of ['Agro ficticio', 'Cooperativa ficticia']) {
    await page.getByRole('button', { name: /^Agregar (proveedor|a la agenda)/ }).click();
    await form.getByLabel('Nombre').fill(name);
    await form.getByRole('button', { name: 'Agregar', exact: true }).click();
    await expect(form).toHaveCount(0);
  }
  await page.getByRole('button', { name: 'Cotizaciones', exact: true }).click();
  for (const [name, price] of [
    ['Agro ficticio', '940'],
    ['Cooperativa ficticia', '905,5'],
  ] as const) {
    await page.getByRole('button', { name: 'Cargar cotización' }).click();
    await form.getByLabel('Proveedor').selectOption({ label: name });
    await form.getByLabel('Artículo').selectOption({ label: 'Urea' });
    await form.getByLabel(/^Precio/).fill(price);
    await form.getByRole('button', { name: 'Guardar cotización' }).click();
    await expect(form).toHaveCount(0);
  }
  const best = page.getByRole('listitem').filter({ hasText: 'Precio más bajo' });
  await expect(best).toHaveCount(1);
  await expect(best).toContainText('Cooperativa ficticia');
  await best.getByRole('button', { name: 'Hacer el pedido' }).click();
  await expect(form.getByLabel(/^Precio/)).toHaveValue('905,5');
  await form.getByLabel('Cantidad').fill('1000');
  await form.getByRole('button', { name: 'Guardar pedido' }).click();
  await expect(form).toHaveCount(0);
  await expect(best).toContainText('Ya pedido');
  await page.getByRole('button', { name: 'Pedidos', exact: true }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Pedido el' })).toContainText(
    '1.000 kg',
  );
});

test('contabilidad: subcuenta propia, factura con percepciones, asiento y mayor', async ({
  page,
}) => {
  await onboard(page);
  const form = page.getByRole('dialog');
  await page.getByRole('link', { name: 'Finanzas' }).click();
  await page.getByRole('button', { name: 'Contabilidad' }).click();
  await page.getByRole('button', { name: 'Agregar subcuenta' }).click();
  await form.getByLabel('Dentro de').selectOption({ label: '5.6 Combustible' });
  await expect(form.getByText('Vacío: 5.6.1')).toBeVisible();
  await form.getByLabel('Nombre').fill('Gasoil de prueba');
  await form.getByRole('button', { name: 'Agregar subcuenta' }).click();
  await expect(page.getByRole('table', { name: 'Plan de cuentas' })).toContainText(
    '5.6.1Gasoil de prueba',
  );

  await page.getByRole('link', { name: 'Compras y ventas' }).click();
  await page.getByRole('button', { name: 'Agregar proveedor o comprador' }).click();
  await form.getByLabel('Nombre o razón social').fill('Proveedor de prueba');
  await form.getByRole('button', { name: 'Agregar' }).click();
  await page.getByRole('button', { name: 'Facturas de compra' }).click();
  await page.getByRole('button', { name: 'Cargar factura' }).click();
  await form.getByLabel('Concepto').selectOption({ label: 'Combustible: Gasoil de prueba' });
  await form.getByLabel('Neto, sin IVA').first().fill('100.000');
  await form.getByRole('combobox', { name: 'IVA', exact: true }).first().selectOption('21');
  await form.getByText('Percepciones, imputación y nota').click();
  await form.getByLabel('Percepción de IVA').fill('3.000');
  await form.getByLabel('Percepción de Ingresos Brutos').fill('1.500');
  await form.getByLabel('De qué provincia').selectOption('Buenos Aires');
  await expect(form.getByText(/Total \$\s125\.500/)).toBeVisible();
  await form.getByRole('button', { name: 'Guardar factura' }).click();
  await expect(form).toHaveCount(0);

  await page.getByRole('link', { name: 'Finanzas' }).click();
  await expect(page.getByRole('table', { name: /^IVA de/ })).toContainText(
    /Queda a favor\$\s24\.000/,
  );
  await expect(page.getByRole('table', { name: 'Percepciones y retenciones' })).toContainText(
    'Percepción de Ingresos Brutos, Buenos Aires',
  );
  await page.getByRole('button', { name: 'Contabilidad' }).click();
  await page.getByRole('button', { name: 'Cargar asiento' }).click();
  await form.getByLabel('Motivo').fill('Ajuste de prueba');
  await form.getByLabel('Debe 1').fill('500');
  await form.getByRole('button', { name: 'Guardar asiento' }).click();
  await expect(form.getByText('Elegí la cuenta').last()).toBeVisible();
  await form.getByLabel('Cuenta 1').selectOption({ label: 'Combustible: Gasoil de prueba' });
  await form.getByLabel('Debe 1').fill('500');
  await form.getByLabel('Cuenta 2').selectOption({ label: 'Saldos iniciales' });
  await form.getByLabel('Haber 2').fill('400');
  await expect(form.getByText('Todavía no cierra')).toBeVisible();
  await form.getByLabel('Haber 2').fill('500');
  await expect(form.getByText(/haber \$\s500\. Cierra/)).toBeVisible();
  await form.getByRole('button', { name: 'Guardar asiento' }).click();
  await expect(form).toHaveCount(0);
  const trial = page.getByRole('table', { name: 'Sumas y saldos' });
  await expect(trial.getByRole('row', { name: /Gasoil de prueba/ })).toContainText(/100\.500/);
  await trial.getByRole('button', { name: /Gasoil de prueba/ }).click();
  await expect(page.getByRole('table', { name: 'Mayor de Gasoil de prueba' })).toContainText(
    'Ajuste de prueba',
  );
});

const FLIGHT = 'e2e/fixtures/vuelo-demo.mp4';
test('misión de dron: se anota por voz, se sube el video, se cuenta encima y se compara', async ({
  page,
}) => {
  await ranch(page);
  await herd(page);
  await page.getByRole('button', { name: 'Hablar con el asistente' }).click();
  const box = page.getByRole('complementary', { name: 'Asistente' });
  const say = async (what: string) => {
    await box.getByLabel('Mensaje').fill(what);
    await box.getByRole('button', { name: 'Enviar' }).click();
  };
  await say('Cargá el video de dron de la recorrida de esta mañana en el lote 5');
  await expect(box.getByText(/todavía no subí ni analicé nada/)).toBeVisible();
  await box.getByRole('button', { name: 'Confirmar' }).click();
  await expect(box.getByText(/Misión de dron: contar hacienda en Lote 5/).last()).toBeVisible();
  await box.getByRole('button', { name: 'Cerrar' }).click();

  await page.getByRole('link', { name: 'EstancIA Vision' }).click();
  await expect(page.getByRole('list', { name: /^Pasos de/ })).toContainText('Subir el video');
  const pick = async (file: Parameters<ReturnType<Page['locator']>['setInputFiles']>[0]) => {
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: /^Subir video/ }).click();
    await (await chooser).setFiles(file);
  };
  await pick({ name: 'falso.mp4', mimeType: 'video/mp4', buffer: Buffer.from('no soy un video') });
  await expect(page.getByRole('main').getByRole('alert')).toContainText('MP4 o MOV');
  await page.getByRole('button', { name: 'Borrar falso.mp4' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Borrar video' }).click();
  await expect(page.getByText('falso.mp4', { exact: false })).toHaveCount(0);
  await pick(FLIGHT);
  await page.getByRole('button', { name: 'Contar', exact: true }).click();

  const video = page.locator('video');
  await expect(page.getByText('0:00 de 0:10')).toBeVisible();
  // Las marcas se pueden poner recién cuando cargó la imagen.
  await expect(page.locator('.film svg')).toBeVisible();
  const tap = async (x: number, y: number) => {
    const at = await video.boundingBox();
    await page.mouse.click(at!.x + at!.width * x, at!.y + at!.height * y);
  };
  for (const [x, y] of [[0.2, 0.3], [0.5, 0.5], [0.8, 0.4]] as const) await tap(x, y); // prettier-ignore
  await expect(page.locator('.film circle')).toHaveCount(3);
  // La marca cae donde se tocó.
  const mark = await page.locator('.film circle').nth(1).boundingBox();
  const film = await video.boundingBox();
  expect(Math.abs(mark!.x + mark!.width / 2 - (film!.x + film!.width / 2))).toBeLessThan(2);
  expect(Math.abs(mark!.y + mark!.height / 2 - (film!.y + film!.height / 2))).toBeLessThan(2);
  await page.getByRole('button', { name: '+5 s' }).click();
  await expect(page.getByText('0:05 de 0:10')).toBeVisible();
  await expect(page.locator('.film circle')).toHaveCount(0);
  for (const x of [0.1, 0.3, 0.5, 0.7, 0.9, 0.6]) await tap(x, 0.6);
  await page.getByRole('button', { name: 'Deshacer la última marca' }).click();
  await page.getByRole('button', { name: 'Guardar conteo' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Guardar conteo' }).click();
  await expect(page.getByText(/8 contadas y 10 en el stock ese día\. 2 menos/)).toBeVisible();
  await page.getByRole('button', { name: 'Ver marcas' }).click();
  await expect(page.locator('.film circle')).toHaveCount(3);
  await page.getByRole('button', { name: 'Volver a las misiones' }).click();

  await page.getByRole('button', { name: 'Hablar con el asistente' }).click();
  await say('¿Cuántas cabezas contó el dron hoy y qué diferencia hay con nuestro stock?');
  await expect(box.getByText(/contó 8 cabezas mirando el video.*había 10/)).toBeVisible();
});

test('vision: el modelo propone, la persona corrige y queda medido cuánto acertó', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await ranch(page);
  await page.getByRole('link', { name: 'EstancIA Vision' }).click();
  await page.getByRole('button', { name: /^Contar hacienda/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Crear misión' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /^Subir video/ }).click();
  await (await chooser).setFiles('e2e/fixtures/dos-vacas.mp4');
  await page.getByRole('button', { name: 'Contar', exact: true }).click();
  await page.getByRole('button', { name: 'Contar automáticamente' }).click();
  await expect(page.getByText('Buscando animales')).toBeVisible();
  // El modelo de verdad, en el navegador: dos vacas que se ven muchas veces son dos.
  await expect(page.getByText('El conteo automático propuso 2')).toBeVisible({ timeout: 90_000 });
  const marks = page.locator('.film circle');
  await expect(marks.first()).toBeVisible();
  const spot = await marks.first().boundingBox();
  const before = await marks.count();
  await page.mouse.click(spot!.x + spot!.width / 2, spot!.y + spot!.height / 2);
  await expect(marks).toHaveCount(before - 1);
  await page.getByRole('button', { name: 'Deshacer el último cambio' }).click();
  const film = await page.locator('video').boundingBox();
  await page.mouse.click(film!.x + film!.width * 0.1, film!.y + film!.height * 0.1);
  await page.getByRole('button', { name: 'Guardar conteo' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Guardar conteo' }).click();
  await expect(page.getByText(/3 contadas.*revisó las 2 del conteo automático/)).toBeVisible();
  await expect(
    page.getByText(/propuso 2 animales\. Quedaron 3 después de corregir, 2/),
  ).toBeVisible();
});

test('vision: medir un animal pide referencia, largo y ancho, y no inventa kilos', async ({
  page,
}) => {
  await ranch(page);
  await page.getByRole('link', { name: 'EstancIA Vision' }).click();
  await page.getByRole('button', { name: /^Medir para estimar peso/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Crear misión' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /^Subir video/ }).click();
  await (await chooser).setFiles(FLIGHT);
  await page.getByRole('button', { name: 'Medir animales' }).click();
  await expect(page.locator('.film svg')).toBeVisible();
  const film = await page.locator('video').boundingBox();
  // Cuadro de 640 × 360: la referencia de 2 m ocupa 128 puntos.
  const touch = async (x: number, y: number) =>
    page.mouse.click(film!.x + film!.width * x, film!.y + film!.height * y);
  for (const [x, y] of [[0.1, 0.1], [0.3, 0.1], [0.4, 0.5], [0.54, 0.5], [0.47, 0.4], [0.47, 0.5]] as const) await touch(x, y); // prettier-ignore
  await page.getByLabel('Largo real de la referencia, en metros').fill('2');
  await expect(page.getByText(/Mide 1(39|40|41)[,\d]* cm de largo y 5[5-7][,\d]* cm de ancho/)).toBeVisible(); // prettier-ignore
  await page.getByLabel('Largo real de la referencia, en metros').fill('9');
  await expect(page.getByText(/no son las de un vacuno/)).toBeVisible();
  await page.getByLabel('Largo real de la referencia, en metros').fill('2');
  await page.getByRole('button', { name: 'Guardar medida' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Guardar medida' }).click();
  await page.getByRole('button', { name: 'Volver a las misiones' }).click();
  await expect(page.getByRole('cell', { name: 'No disponible' })).toBeVisible();
  await expect(page.getByText(/van 0 de 30 animales/).first()).toBeVisible();
});

test('mercado: dos empresas publican, negocian, acuerdan y se califican', async ({
  page,
  browser,
}) => {
  await onboard(page);
  const second = await (await browser.newContext()).newPage();
  await onboard(second);
  const name = `Venta ${Date.now()}`;
  const join = async (p: Page, as: string) => {
    await p.getByRole('link', { name: 'Mercado' }).click();
    await p.getByRole('button', { name: 'Completar mis datos' }).click();
    const form = p.getByRole('dialog');
    await form.getByLabel('Nombre').fill(as);
    await form.getByLabel('Localidad o partido').fill('Tandil');
    await form.getByLabel('Teléfono').fill('249 555-0101');
    await form.getByRole('button', { name: 'Guardar' }).click();
    await expect(p.getByRole('button', { name: 'Publicar', exact: true })).toBeVisible();
  };
  await join(page, name);
  await join(second, `Compra ${name}`);
  const send = async (p: Page, button: string) => {
    await p.getByRole('dialog').getByRole('button', { name: button, exact: true }).click();
    await expect(p.getByRole('dialog')).toHaveCount(0);
  };
  await page.getByRole('button', { name: 'Publicar', exact: true }).click();
  let form = page.getByRole('dialog');
  await form.getByLabel('Categoría').selectOption({ label: 'terneros' });
  await form.getByLabel('Cabezas').fill('40');
  await form.getByLabel('Precio', { exact: false }).first().fill('3300');
  await send(page, 'Publicar');
  await page.getByRole('button', { name: 'Lo que publiqué' }).click();
  await expect(page.getByRole('heading', { name: 'Vendo: 40 terneros' })).toBeVisible();

  await second.reload();
  const row = second.getByRole('listitem').filter({ hasText: `${name},` });
  await expect(row).toContainText('$ 3.300 por kilo');
  await expect(second.getByRole('main')).not.toContainText('249 555-0101');
  await row.getByRole('button', { name: /^Ofertar por/ }).click();
  form = second.getByRole('dialog');
  await form.getByLabel('Precio', { exact: false }).first().fill('3100');
  await send(second, 'Enviar oferta');

  await page.reload();
  await page.getByRole('button', { name: 'Ofertas (1)' }).click();
  await page.getByRole('button', { name: 'Contraofertar' }).click();
  await page.getByRole('dialog').getByLabel('Precio', { exact: false }).first().fill('3200');
  await send(page, 'Enviar oferta');
  await expect(page.getByText('Espera a la otra parte')).toBeVisible();

  await second.reload();
  await second.getByRole('button', { name: 'Ofertas (1)' }).click();
  await second.getByRole('button', { name: /^Aceptar la oferta/ }).click();
  await expect(second.getByRole('dialog')).toContainText('$ 3.200 por kilo');
  await send(second, 'Aceptar');
  await second.getByRole('button', { name: 'Acuerdos' }).click();
  await expect(second.getByRole('link', { name: '249 555-0101' })).toBeVisible();
  await second.getByRole('button', { name: 'Se cumplió' }).click();
  await send(second, 'Se cumplió');
  await expect(second.getByText('Ya confirmaste. Falta la otra parte.')).toBeVisible();

  await page.reload();
  await page.getByRole('button', { name: 'Acuerdos' }).click();
  await page.getByRole('button', { name: 'Se cumplió' }).click();
  await send(page, 'Se cumplió');
  await page.getByRole('button', { name: 'Calificar' }).click();
  await send(page, 'Enviar calificación');
  await second.reload();
  await second.getByRole('button', { name: 'Mis datos' }).click();
  await expect(second.getByText('5 de 5, 1 calificación')).toBeVisible();
  await second.context().close();
});

test('plan: ver la prueba, preguntar, cambiar de plan y descargar todos los datos', async ({
  page,
}) => {
  await onboard(page);
  await page.getByRole('link', { name: 'Plan', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Plan Producción integral' })).toBeVisible();
  await expect(page.getByText(/^Prueba gratuita hasta el/)).toBeVisible();
  await expect(page.getByText(/Todavía no está definido/)).toBeVisible();
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Descargar todos los datos' }).click(),
  ]);
  expect(file.suggestedFilename()).toMatch(/^estancia-\d{4}-\d\d-\d\d\.zip$/);
  await page.getByRole('button', { name: 'Cambiar a este plan: Ganadería' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cambiar de plan' }).click();
  await expect(page.getByRole('heading', { name: 'Plan Ganadería' })).toBeVisible();
  await page.getByRole('button', { name: 'Hablar con el asistente' }).click();
  const box = page.getByRole('complementary', { name: 'Asistente' });
  await box.getByRole('textbox').fill('¿En qué plan estamos?');
  await box.getByRole('textbox').press('Enter');
  await expect(box.getByText(/Plan Ganadería\. Prueba gratuita/)).toBeVisible();
});
