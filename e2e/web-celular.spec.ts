import { expect, test } from '@playwright/test';
import { onboard } from './helpers.ts';

test('en el celular se registra desde el asistente y nada desborda', async ({ page }) => {
  await onboard(page);
  await page
    .getByRole('navigation', { name: 'Accesos' })
    .getByRole('button', { name: 'Asistente' })
    .click();
  const box = page.getByRole('complementary', { name: 'Asistente' });
  await box.getByRole('button', { name: 'Agregá 20 rollos' }).click();
  await box.getByRole('button', { name: 'Confirmar' }).click();
  await expect(box.getByText('Listo, quedó registrado')).toBeVisible();
  await box.getByRole('button', { name: 'Cerrar' }).click();
  await expect(page.locator('.stock .qty')).toHaveText(/20/);
  for (const name of ['Inicio', 'Mapa', 'Inventario', 'Más']) {
    await page.getByRole('navigation', { name: 'Accesos' }).getByRole('link', { name }).click();
    await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(wide, name).toBeLessThanOrEqual(0);
  }
});
