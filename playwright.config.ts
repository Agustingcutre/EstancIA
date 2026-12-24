import { defineConfig, devices } from '@playwright/test';

const DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://estancia_api:estancia_api@localhost:5432/estancia';
const chromium = process.env.PLAYWRIGHT_CHROMIUM_PATH;
const launch = chromium ? { launchOptions: { executablePath: chromium } } : {};

/** Usa la compilación de producción: antes hay que correr `pnpm --filter @estancia/web build`. */
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: 'http://localhost:3100',
    locale: 'es-AR',
    timezoneId: 'America/Argentina/Buenos_Aires',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'escritorio',
      testMatch: /(web|campo|accesibilidad)\.spec/,
      use: { ...devices['Desktop Chrome'], ...launch },
    },
    { name: 'celular', testMatch: /web-celular/, use: { ...devices['Pixel 7'], ...launch } },
    {
      name: 'app',
      testMatch: /app-movil/,
      use: { ...devices['Pixel 7'], ...launch, baseURL: 'http://localhost:3200' },
    },
  ],
  webServer: [
    {
      command: 'node apps/api/src/main.ts',
      url: 'http://localhost:8790/health',
      env: {
        PORT: '8790',
        DATABASE_URL,
        AUTH_MODE: 'dev',
        AUTH_DEV_SECRET: 'solo-para-pruebas-automaticas-12345678',
        FILES_DIR: 'test-results/archivos',
      },
    },
    {
      command: 'pnpm --filter @estancia/web exec next start -p 3100',
      url: 'http://localhost:3100/ingresar',
      env: { API_URL: 'http://localhost:8790' },
    },
    { command: 'node e2e/serve-app.ts', url: 'http://localhost:3200/' },
  ],
});
