import { expect, it } from 'vitest';
import { area, color, contrast, sky } from '../src/index.ts';

const c = color;
it.each<readonly [string, string, string]>([
  ['texto', c.ink, c.ground],
  ['texto suave', c.inkSoft, c.ground],
  ['texto suave en hueco', c.inkSoft, c.sunken],
  ['marca', c.brand, c.surface],
  ['marca en tinte', c.brand, c.brandTint],
  ['botón principal', c.onBrand, c.brandHover],
  ['asistente', c.onTag, c.tag],
  ['error', c.danger, c.dangerTint],
  ['aviso', c.warn, c.warnTint],
  ['bien', c.good, c.goodTint],
  ...Object.entries(area).map(([k, v]) => [k, v, c.surface] as const),
  ...Object.values(sky).flatMap((s, i) =>
    s.sky.slice(0, 2).map((v) => [`cielo ${i}`, '#ffffff', v] as const),
  ),
])('%s se lee', (_n, ink, ground) => expect(contrast(ink, ground)).toBeGreaterThanOrEqual(4.5));
it('el borde de un campo se distingue del fondo', () =>
  expect(contrast(c.lineStrong, c.surface)).toBeGreaterThanOrEqual(3));
