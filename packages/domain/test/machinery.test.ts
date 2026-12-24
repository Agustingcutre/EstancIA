import { expect, it } from 'vitest';
import { dryPaddocks } from '../src/index.ts';

const water = (
  name: string,
  paddockId: string | null,
  status: 'active' | 'broken' | 'retired',
) => ({
  kind: 'water' as const,
  name,
  paddockId,
  status,
});
const cattle = [
  { paddockId: 'a', heads: 100 },
  { paddockId: 'a', heads: 20 },
  { paddockId: 'b', heads: 30 },
];

it('avisa solo si no queda ninguna aguada que ande donde hay hacienda', () => {
  expect(dryPaddocks([water('Molino', 'a', 'broken')], cattle)).toEqual([
    { paddockId: 'a', heads: 120, names: ['Molino'] },
  ]);
  // Queda otra que anda.
  expect(
    dryPaddocks([water('Molino', 'a', 'broken'), water('Bebedero', 'a', 'active')], cattle),
  ).toEqual([]);
  // Una dada de baja no cuenta como agua.
  expect(
    dryPaddocks([water('Molino', 'a', 'broken'), water('Viejo', 'a', 'retired')], cattle),
  ).toHaveLength(1);
  // Sin hacienda, sin potrero, o un alambrado: no hay nada que avisar.
  expect(
    dryPaddocks(
      [
        water('Otro', 'c', 'broken'),
        water('Suelto', null, 'broken'),
        { ...water('Alambre', 'b', 'broken'), kind: 'fence' },
      ],
      cattle,
    ),
  ).toEqual([]);
});
