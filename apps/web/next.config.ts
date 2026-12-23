import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { NextConfig } from 'next';

// El empaquetador no detecta el worker de MapLibre: se sirve como archivo propio, de la misma versión.
const worker = createRequire(import.meta.url).resolve('maplibre-gl/dist/maplibre-gl-worker.mjs');
mkdirSync(new URL('public/', import.meta.url), { recursive: true });
copyFileSync(worker, new URL('public/maplibre-gl-worker.mjs', import.meta.url));

const config: NextConfig = {
  transpilePackages: [
    '@estancia/domain',
    '@estancia/api-client',
    '@estancia/design',
    '@estancia/forms',
    '@estancia/importer',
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
