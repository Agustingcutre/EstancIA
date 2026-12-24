import { randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';

export const newEmail = () => `e2e-${randomUUID().slice(0, 8)}@demo.test`;

export async function signIn(page: Page, email: string) {
  await page.goto('/ingresar');
  await page.getByLabel('Correo').fill(email);
  await page.getByRole('button', { name: 'Ingresar' }).click();
}

/** Primer uso completo por pantalla: organización, campo, depósitos y forraje. */
export async function onboard(page: Page, email = newEmail()) {
  await signIn(page, email);
  await page.getByLabel('Organización').fill('Prueba E2E');
  await page.getByLabel('Empresa').fill('Empresa de prueba');
  await page.getByRole('button', { name: 'Crear organización' }).click();
  await page.getByRole('button', { name: 'Agregar un campo' }).click();
  await page.getByLabel('Nombre').fill('Campo de prueba');
  await page.getByRole('button', { name: 'Agregar campo' }).click();
  await expect(page.getByRole('heading', { name: 'Campo de prueba' })).toBeVisible();
  await page.goto(`${page.url()}/inventario`);
  for (const name of ['Galpón norte', 'Galpón sur']) {
    await page.getByRole('button', { name: 'Agregar depósito' }).click();
    await page.getByRole('dialog').getByLabel('Nombre').fill(name);
    await page.getByRole('dialog').getByRole('button', { name: 'Agregar depósito' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  await addItem(page, 'Rollo de alfalfa');
  return email;
}

/** Tilda un artículo de la lista general. */
export async function addItem(page: Page, name: string) {
  await page.getByRole('button', { name: 'Agregar artículos' }).click();
  const d = page.getByRole('dialog');
  await d.getByLabel('Buscar').fill(name);
  await d.getByRole('checkbox', { name, exact: true }).check();
  await d.getByRole('button', { name: 'Agregar 1 artículo' }).click();
  await expect(d).toHaveCount(0);
}
