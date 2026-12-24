import { copyFileSync, cpSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { NextConfig } from 'next';

// El empaquetador no detecta el worker de MapLibre: se sirve como archivo propio, de la misma versión.
const worker = createRequire(import.meta.url).resolve('maplibre-gl/dist/maplibre-gl-worker.mjs');
mkdirSync(new URL('public/', import.meta.url), { recursive: true });
copyFileSync(worker, new URL('public/maplibre-gl-worker.mjs', import.meta.url));

// El conteo automático corre en el navegador: el motor y el modelo se sirven desde acá, sin terceros.
const vision = new URL('public/vision/', import.meta.url);
cpSync(new URL('vision/', import.meta.url), vision, {
  recursive: true,
  filter: (f) => !f.endsWith('.md'),
});
const engine = createRequire(import.meta.url).resolve('onnxruntime-web/wasm');
for (const f of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'])
  copyFileSync(new URL(f, `file://${engine}`), new URL(f, vision));

const config: NextConfig = {
  transpilePackages: [
    '@estancia/domain',
    '@estancia/api-client',
    '@estancia/design',
    '@estancia/forms',
    '@estancia/importer',
    '@estancia/vision',
  ],
  experimental: { optimizePackageImports: ['@phosphor-icons/react'] },
  poweredByHeader: false,
  devIndicators: false,
  headers: async () => [
    {
      source: '/:path*',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Referrer-Policy', value: 'same-origin' },
        { key: 'Permissions-Policy', value: 'camera=(), geolocation=(self), microphone=(self)' },
      ],
    },
  ],
};
export default config;
