import { expect, it } from 'vitest';
import { area, color, contrast, dark, sky } from '../src/index.ts';

const pairs = (when: string, c: typeof dark.color, areas: typeof dark.area) =>
  (
    [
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
      ['marca sobre el fondo', c.brand, c.ground],
      ['número sobre rojo', c.surface, c.danger],
      ['texto en el tinte del asistente', c.ink, c.tagTint],
      ...Object.entries(areas).map(([k, v]) => [k, v, c.surface] as const),
    ] as const
  ).map(([name, ink, ground]) => [`${when}: ${name}`, ink, ground] as const);
it.each<readonly [string, string, string]>([
  ...pairs('claro', color, area),
  ...pairs('oscuro', dark.color, dark.area),
  ...Object.values(sky).flatMap((s, i) =>
    s.sky.slice(0, 2).map((v) => [`cielo ${i}`, '#ffffff', v] as const),
  ),
])('%s se lee', (_n, ink, ground) => expect(contrast(ink, ground)).toBeGreaterThanOrEqual(4.5));
it('el borde de un campo se distingue del fondo', () => {
  for (const c of [color, dark.color])
    expect(contrast(c.lineStrong, c.surface)).toBeGreaterThanOrEqual(3);
});
