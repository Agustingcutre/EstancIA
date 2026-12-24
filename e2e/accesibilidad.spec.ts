import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { onboard } from './helpers.ts';

/** Todas las pantallas de la organización. Una nueva se suma acá. */
const SCREENS = [
  ...['', 'agricultura', 'auditoria', 'calendario', 'compras', 'costos', 'documentos', 'equipo'],
  ...['finanzas', 'hacienda', 'importar', 'inventario', 'lluvias', 'manga', 'mapa', 'maquinaria'],
  ...['mas', 'mercado', 'pastoreo', 'plan', 'reportes', 'sanidad', 'vision'],
];
const problems = async (page: Page, where: string) =>
  (await new AxeBuilder({ page }).analyze()).violations.map(
    (v) => `${where}: ${v.id} (${v.impact}) ${v.nodes[0]!.html.slice(0, 120)}`,
  );

test('ninguna pantalla tiene fallas de accesibilidad detectables', async ({ page }) => {
  test.slow();
  await page.goto('/ingresar');
  await expect(page.getByLabel('Correo')).toBeVisible();
  const found = await problems(page, 'ingresar');
  await onboard(page);
  const base = page.url().match(/.*\/o\/[^/]+/)![0];
  for (const screen of SCREENS) {
    await page.goto(`${base}/${screen}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    found.push(...(await problems(page, screen || 'hoy')));
  }
  await page.getByRole('button', { name: 'Hablar con el asistente' }).click();
  // El contraste se mide con el panel quieto, no mientras aparece.
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
  found.push(...(await problems(page, 'asistente')));
  expect(found).toEqual([]);
});
