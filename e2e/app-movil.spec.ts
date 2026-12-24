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
    const paddocks = [];
    for (const name of ['Potrero 1', 'Potrero 7'])
      paddocks.push(await call(`${o}/paddocks`, { farmId: farm.id, name, boundary: null }, token));
    const send = (type: string, payload: object) =>
      call(
        `${o}/commands`,
        { commandId: crypto.randomUUID(), channel: 'web', command: { type, payload } },
        token,
      );
    const herd = await send('herd.create', { farmId: farm.id, name: 'Recría' });
    await send('cattle.enter', {
      herdId: herd.refId,
      paddockId: paddocks[0].id,
      category: 'novillito',
      heads: 80,
      reason: 'opening',
      occurredOn: '2026-01-10',
    });
  }, email);
  await page.getByLabel('Correo').fill(email);
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page.getByRole('heading', { name: 'Campo de prueba' })).toBeVisible();
  return email;
}
const cut = (page: Page) => page.route('**/v1/**', (r) => r.abort());
const tab = (page: Page, name: string | RegExp) => page.getByRole('tab', { name }).click();
const pending = async (page: Page) => {
  await tab(page, /^Más/);
  await page.getByRole('button', { name: /^Pendientes/ }).click();
};

test('sin señal: carga, cierra, reabre y se registra una sola vez', async ({ page }) => {
  await prepare(page);
  await cut(page);
  await page.getByRole('button', { name: 'Entrada de rollos' }).click();
  await page.getByLabel(/Cantidad/).fill('20');
  await page.getByRole('button', { name: 'Registrar entrada' }).click();
  await expect(page.getByText('+20 rollos sin confirmar')).toBeVisible();
  await expect(page.getByText('0 rollos', { exact: true })).toBeVisible();
  await expect(page.getByText(/Sin conexión. 1 carga espera/)).toBeVisible();

  await page.reload();
  await expect(page.getByText('+20 rollos sin confirmar')).toBeVisible();
  await pending(page);
  await expect(page.getByText(/Entrada de forraje.*Cantidad \(rollos\): 20/)).toBeVisible();

  await page.unroute('**/v1/**');
  await page.getByRole('button', { name: 'Sincronizar ahora' }).click();
  await expect(page.getByText('Todo lo que cargaste ya está registrado')).toBeVisible();
  await tab(page, 'Hoy');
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
  await pending(page);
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
  await page.getByRole('button', { name: 'Registrar entrada' }).click();
  await tab(page, /^Más/);
  await page.getByRole('button', { name: 'Salir', exact: true }).click();
  await expect(page.getByText(/Hay 1 carga sin registrar/)).toBeVisible();
  await page.getByRole('button', { name: 'Salir y perder lo pendiente' }).click();
  await expect(page.getByRole('heading', { name: 'Ingresar' })).toBeVisible();
});

test('hacienda y calendario sin señal: se ve al instante y después se registra', async ({
  page,
}) => {
  await prepare(page);
  await cut(page);
  await tab(page, 'Asistente');
  const say = async (text: string) => {
    await page.getByLabel('Mensaje').fill(text);
    await page.getByRole('button', { name: 'Enviar' }).click();
  };
  await say('pasé 30 novillitos del potrero 1 al potrero 7');
  await expect(page.getByText(/Voy a registrar.*30 novillitos/)).toBeVisible();
  await say('dale');
  await expect(page.getByText('Guardado en el teléfono')).toBeVisible();
  await say('agendá el service del tractor para mañana');
  await page.getByRole('button', { name: 'Confirmar' }).click();
  await say('¿qué tenemos para esta semana?');
  await expect(page.getByText(/tractor.*mañana/i).last()).toBeVisible();

  await tab(page, 'Hacienda');
  await expect(page.getByText('50 novillitos')).toBeVisible();
  await expect(page.getByText('30 novillitos')).toBeVisible();
  await page.getByRole('button', { name: 'Trasladar' }).first().click();
  await expect(page.getByText('Hay 50 novillitos')).toBeVisible();
  await page.getByLabel('Cabezas').fill('10');
  await page.getByLabel('Fecha', { exact: true }).fill('31/02/2026');
  await page.getByRole('button', { name: 'Registrar traslado' }).click();
  await expect(page.getByRole('alert')).toContainText('día/mes/año');
  await page.getByRole('button', { name: 'Hoy', exact: true }).click();
  await page.getByRole('button', { name: 'Registrar traslado' }).click();
  await expect(page.getByText('40 novillitos')).toHaveCount(2);

  await page.unroute('**/v1/**');
  await pending(page);
  await page.getByRole('button', { name: 'Sincronizar ahora' }).click();
  await expect(page.getByText('Todo lo que cargaste ya está registrado')).toBeVisible();
  await tab(page, 'Hacienda');
  await expect(page.getByText('40 novillitos')).toHaveCount(2);
  await tab(page, 'Calendario');
  await page.getByRole('button', { name: /tractor/i }).click();
  await page.getByRole('button', { name: 'Marcar como hecha' }).click();
  await page.getByRole('button', { name: 'Marcar como hecha' }).click();
  await expect(page.getByText('El calendario está vacío')).toBeVisible();
});

test('manga sin señal: pasan los animales y se registra una sola vez al volver', async ({
  page,
}) => {
  await prepare(page);
  await cut(page);
  await tab(page, 'Hacienda');
  await page.getByRole('button', { name: 'Manga' }).click();
  await page.getByRole('button', { name: 'Abrir manga' }).click();
  await page.getByRole('button', { name: 'Abrir manga' }).click();
  for (const [code, kilos] of [
    ['C1', '250'],
    ['C2', '270'],
  ] as const) {
    await page.getByLabel('Caravana').fill(code);
    await page.getByLabel('Peso en kg').fill(kilos);
    await page.getByRole('button', { name: 'Registrar', exact: true }).click();
    await expect(page.getByText(code, { exact: true })).toBeVisible();
  }
  await expect(page.getByText('260 kg')).toBeVisible();
  await tab(page, 'Asistente');
  await page.getByLabel('Mensaje').fill('C3, 281 kilos');
  await page.getByRole('button', { name: 'Enviar' }).click();
  await page.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByText('Guardado en el teléfono')).toBeVisible();

  await page.reload();
  await page.unroute('**/v1/**');
  await pending(page);
  await page.getByRole('button', { name: 'Sincronizar ahora' }).click();
  await expect(page.getByText('Todo lo que cargaste ya está registrado')).toBeVisible();
  await tab(page, /^Más/);
  await page.getByRole('button', { name: 'Manga' }).click();
  await expect(page.getByText('267 kg')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Identificar' })).toHaveCount(3);
});

test('pastoreo sin señal: el traslado deja descansando el potrero', async ({ page }) => {
  await prepare(page);
  await tab(page, /^Más/);
  await page.getByRole('button', { name: 'Pastoreo y corrales' }).click();
  await expect(page.getByText(/^Con hacienda hace/)).toBeVisible();
  await page.getByRole('button', { name: 'Medir pasto' }).first().click();
  await page.getByLabel('Hay, en kg').fill('1500');
  await page.getByRole('button', { name: 'Guardar medición' }).click();
  await expect(page.getByText(/Para calcular los días falta/)).toBeVisible();
  await cut(page);
  await page.getByRole('button', { name: 'Trasladar' }).click();
  await page.getByLabel('Cabezas').fill('80');
  await page.getByRole('button', { name: 'Registrar traslado' }).click();
  await expect(page.getByText('Descansa hace 0 días')).toBeVisible();
  await expect(page.getByText('Con hacienda hace 0 días')).toBeVisible();
  await page.unroute('**/v1/**');
  await pending(page);
  await page.getByRole('button', { name: 'Sincronizar ahora' }).click();
  await expect(page.getByText('Todo lo que cargaste ya está registrado')).toBeVisible();
});

test('finanzas sin señal: pago y gasto bajan el saldo y se registran al volver', async ({
  page,
}) => {
  const email = await prepare(page);
  await page.evaluate(async (who) => {
    const token = await fetch('/v1/auth/dev-login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: who }),
    }).then((r) => r.json());
    const call = async (path: string, body?: object) => {
      const r = await fetch(`/v1${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token.token}` },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (!r.ok) throw new Error(`${path} ${r.status} ${await r.text()}`);
      return r.json();
    };
    const { organizations } = await call('/me');
    const o = `/organizations/${organizations[0].id}`;
    const farmId = (await call(`${o}/sync`)).snapshot.farms[0].id;
    const send = async (type: string, payload: object) =>
      (
        await call(`${o}/commands`, {
          commandId: crypto.randomUUID(),
          channel: 'web',
          command: { type, payload },
        })
      ).refId;
    const partnerId = await send('partner.create', { name: 'Agro de prueba' });
    await send('account.open', {
      name: 'Caja chica',
      kind: 'cash',
      currency: 'ARS',
      openedOn: '2026-01-01',
      openingBalance: '100000',
    });
    await send('bill.record', {
      farmId,
      direction: 'purchase',
      partnerId,
      issuedOn: '2026-01-10',
      dueOn: '2026-01-20',
      currency: 'ARS',
      lines: [{ account: 'freight', net: '50000', vatRate: '21' }],
    });
  }, email);
  await page.reload();
  await tab(page, /^Más/);
  await page.getByRole('button', { name: 'Finanzas' }).click();
  await expect(page.getByText('$ 100.000')).toBeVisible();
  await cut(page);
  await page.getByRole('button', { name: 'Registrar pago' }).click();
  await page.getByLabel('Importe').fill('60.500');
  await page.getByRole('button', { name: 'Registrar pago' }).click();
  await expect(page.getByText('$ 39.500')).toBeVisible();
  await page.getByRole('button', { name: 'Registrar gasto' }).click();
  await page.getByLabel('Importe').fill('9.500');
  await page.getByLabel('¿En qué?').fill('Jornal');
  await page.getByRole('button', { name: 'Registrar gasto' }).click();
  await expect(page.getByText('$ 30.000')).toBeVisible();
  await page.unroute('**/v1/**');
  await pending(page);
  await page.getByRole('button', { name: 'Sincronizar ahora' }).click();
  await expect(page.getByText('Todo lo que cargaste ya está registrado')).toBeVisible();

  await tab(page, /^Más/);
  await page.getByRole('button', { name: 'Finanzas' }).click();
  await page.getByRole('button', { name: 'Conciliar con el extracto' }).click();
  await page.getByLabel('Saldo del extracto').fill('30.001');
  await expect(page.getByText(/Hay \$\s1 de diferencia/)).toBeVisible();
  await page.getByLabel('Saldo del extracto').fill('30.000');
  await page.getByRole('button', { name: 'Conciliar', exact: true }).click();
  await pending(page);
  await expect(page.getByText('Todo lo que cargaste ya está registrado')).toBeVisible();
});

test('depósitos sin señal: un recuento ajusta el saldo y se registra al volver', async ({
  page,
}) => {
  await prepare(page);
  await page.getByRole('button', { name: 'Entrada de rollos' }).click();
  await page.getByLabel(/Cantidad/).fill('20');
  await page.getByRole('button', { name: 'Registrar entrada' }).click();
  await expect(page.getByText('20 rollos', { exact: true })).toBeVisible();
  await tab(page, /^Más/);
  await page.getByRole('button', { name: 'Depósitos' }).click();
  await cut(page);
  await page.getByRole('button', { name: 'Contar' }).click();
  await page.getByLabel(/^Cuánto hay/).fill('18');
  await page.getByLabel('Motivo de la diferencia').fill('Dos rollos podridos');
  await page.getByRole('button', { name: 'Registrar recuento' }).click();
  await expect(page.getByText('18 rollos', { exact: true })).toBeVisible();
  await page.unroute('**/v1/**');
  await pending(page);
  await page.getByRole('button', { name: 'Sincronizar ahora' }).click();
  await expect(page.getByText('Todo lo que cargaste ya está registrado')).toBeVisible();
});

test('costos: precio de referencia y presupuesto desde la app, y simular sin señal', async ({
  page,
}) => {
  await prepare(page);
  await tab(page, /^Más/);
  await page.getByRole('button', { name: 'Costos', exact: true }).click();
  await page.getByRole('button', { name: 'Supuestos', exact: true }).click();
  await page.getByRole('button', { name: 'Cargar precio de referencia' }).click();
  await page.getByLabel('Por kilo vivo').fill('1.900');
  await page.getByLabel('De dónde sale').fill('Mercado de prueba');
  await page.getByRole('button', { name: 'Guardar precio' }).click();
  await expect(page.getByText(/\$\s1\.900 por kilo/)).toBeVisible();
  await cut(page);
  await page.getByRole('button', { name: 'Simulador', exact: true }).click();
  await page.getByRole('button', { name: 'Bajar Precio de la hacienda' }).click();
  await expect(page.getByText('−5 %')).toBeVisible();
});

test('papeles y reportes desde la app: guardar un PDF, abrirlo y leer el informe', async ({
  page,
}) => {
  await prepare(page);
  await tab(page, /^Más/);
  await page.getByRole('button', { name: 'Documentos' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Elegir PDF o imagen' }).click();
  await (
    await chooser
  ).setFiles({
    name: 'Guia de traslado.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4 papel de prueba'),
  });
  await expect(page.getByLabel('Nombre')).toHaveValue('Guia de traslado');
  await page.getByRole('button', { name: 'Guía o documento de tránsito' }).click();
  await page.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(page.getByText('Guia de traslado', { exact: true })).toBeVisible();
  const file = page.context().waitForEvent('response', (r) => r.url().includes('/v1/files/'));
  await page.getByRole('button', { name: 'Abrir Guia de traslado' }).click();
  expect((await file).status()).toBe(200);

  await tab(page, 'Asistente');
  await page.getByLabel('Mensaje').fill('mostrame el informe de este año');
  await page.getByLabel('Mensaje').press('Enter');
  await page.getByRole('button', { name: 'Abrir el informe' }).click();
  await expect(page.getByText('Movimiento de hacienda')).toBeVisible();
  await expect(page.getByText(/Ingresos: 80 .* Al cierre: 80/).first()).toBeVisible();
});

test('granos sin señal: lee la orden, sale un camión y se registra una sola vez', async ({
  page,
}) => {
  const email = await prepare(page);
  await page.evaluate(async (who) => {
    const token = await fetch('/v1/auth/dev-login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: who }),
    }).then((r) => r.json());
    const call = async (path: string, body?: object) => {
      const r = await fetch(`/v1${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token.token}` },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (!r.ok) throw new Error(`${path} ${r.status} ${await r.text()}`);
      return r.json();
    };
    const { organizations } = await call('/me');
    const o = `/organizations/${organizations[0].id}`;
    const { farms, warehouses, paddocks } = (await call(`${o}/sync`)).snapshot;
    const send = async (type: string, payload: object) =>
      (
        await call(`${o}/commands`, {
          commandId: crypto.randomUUID(),
          channel: 'web',
          command: { type, payload },
        })
      ).refId;
    const campaignId = await send('campaign.create', {
      name: 'Prueba',
      startsOn: '2026-01-01',
      endsOn: '2026-12-31',
    });
    const lot = (paddockId: string, crop: string) =>
      send('crop.create', { farmId: farms[0].id, campaignId, paddockId, crop, areaHa: '20' });
    await send('work.record', {
      cropId: await lot(paddocks[0].id, 'trigo'),
      kind: 'harvest',
      occurredOn: '2026-02-01',
      areaHa: '20',
      inputs: [],
      yieldKg: '80000',
      stored: [{ warehouseId: warehouses[0].id, kilos: '80000' }],
    });
    await send('work.plan', {
      cropId: await lot(paddocks[1].id, 'soja'),
      kind: 'sowing',
      dueOn: '2026-12-31',
      areaHa: '20',
      inputs: [],
    });
  }, email);
  await page.reload();
  await tab(page, /^Más/);
  await page.getByRole('button', { name: 'Agricultura' }).click();
  await expect(page.getByText(/^Orden 1\. Siembra/)).toBeVisible();
  await expect(page.getByText('80 t', { exact: true })).toBeVisible();
  await cut(page);
  await page.getByRole('button', { name: 'Entregar grano' }).click();
  await page.getByLabel('Kilos que salieron').fill('30.000');
  await page.getByRole('button', { name: 'Registrar entrega' }).click();
  await expect(page.getByText('50 t', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Cargar análisis' }).click();
  await page.getByLabel('Humedad, %').fill('13,9');
  await page.getByRole('button', { name: 'Guardar análisis' }).click();
  await expect(page.getByText(/humedad 13,9 %/).first()).toBeVisible();
  await page.unroute('**/v1/**');
  await pending(page);
  await page.getByRole('button', { name: 'Sincronizar ahora' }).click();
  await expect(page.getByText('Todo lo que cargaste ya está registrado')).toBeVisible();
});

test('ventas sin señal: reserva con señal, sale el camión sin señal y se registra una sola vez', async ({
  page,
}) => {
  await prepare(page);
  await tab(page, /^Más/);
  await page.getByRole('button', { name: 'Reservas y viajes' }).click();
  await page.getByRole('button', { name: 'Agregar comprador' }).click();
  await page.getByLabel('Nombre o razón social').fill('Frigorífico ficticio');
  await page.getByRole('button', { name: 'Agregar', exact: true }).click();
  await page.getByRole('button', { name: 'Reservar una venta' }).click();
  await page.getByLabel('Cabezas').fill('30');
  await page.getByRole('button', { name: 'Guardar reserva' }).click();
  await expect(
    page.getByText('30 novillitos de Recría para Frigorífico ficticio', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Programar un viaje' }).click();
  await page.getByLabel('Cuándo se carga').fill('31/12/2026');
  await page.getByLabel('A dónde va').fill('Planta ficticia');
  await page.getByRole('button', { name: 'Programar viaje' }).click();
  await expect(page.getByText('Por cargar')).toBeVisible();
  await cut(page);
  await page.getByRole('button', { name: 'Cargar el camión' }).click();
  await page.getByLabel('Cabezas').fill('30');
  await page.getByRole('button', { name: 'Registrar salida' }).click();
  await expect(page.getByText('En camino')).toBeVisible();
  await page.unroute('**/v1/**');
  await pending(page);
  await page.getByRole('button', { name: 'Sincronizar ahora' }).click();
  await expect(page.getByText('Todo lo que cargaste ya está registrado')).toBeVisible();
});

test('una aguada se agrega desde Maquinaria, sin mezclarla con las máquinas', async ({ page }) => {
  await prepare(page);
  await tab(page, /^Más/);
  await page.getByRole('button', { name: 'Maquinaria' }).click();
  await page.getByRole('button', { name: 'Agregar instalación' }).click();
  await expect(page.getByText('En qué potrero está')).toBeVisible();
  await page.getByLabel('Nombre').fill('Molino viejo');
  await page.getByRole('button', { name: 'Agregar', exact: true }).click();
  await expect(page.getByText('Molino viejo', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cambiar de lugar' })).toBeVisible();
});

test('cotizaciones en la app: se comparan y la más baja pasa a pedido', async ({ page }) => {
  const email = await prepare(page);
  await page.evaluate(async (who) => {
    let token = '';
    const call = async (path: string, body?: object) => {
      const r = await fetch(`/v1${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (!r.ok) throw new Error(`${path} ${r.status} ${await r.text()}`);
      return r.json();
    };
    token = (await call('/auth/dev-login', { email: who })).token;
    const o = `/organizations/${(await call('/me')).organizations[0].id}`;
    const { snapshot } = await call(`${o}/sync`);
    const send = (type: string, payload: object) =>
      call(`${o}/commands`, {
        commandId: crypto.randomUUID(),
        channel: 'web',
        command: { type, payload },
      });
    for (const [name, unitPrice] of [
      ['Agro ficticio', '940'],
      ['Cooperativa ficticia', '905'],
    ])
      await send('purchase.quote', {
        farmId: snapshot.farms[0].id,
        partnerId: (await send('partner.create', { name })).refId,
        itemId: snapshot.items[0].id,
        unitPrice,
        currency: 'ARS',
        quotedOn: '2026-01-10',
      });
  }, email);
  await page.reload();
  await tab(page, /^Más/);
  await page.getByRole('button', { name: 'Pedidos' }).click();
  await expect(page.getByText('Precio más bajo')).toHaveCount(1);
  await page.getByRole('button', { name: 'Hacer el pedido' }).first().click();
  await expect(page.getByLabel(/^Precio/)).toHaveValue('905');
  await page.getByLabel('Cantidad').fill('100');
  await page.getByRole('button', { name: 'Guardar pedido' }).click();
  await expect(page.getByText('Ya pedido')).toBeVisible();
  await expect(page.getByText(/Faltan 100 rollos/)).toBeVisible();
});
