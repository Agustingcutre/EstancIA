import { expect, it } from 'vitest';
import { decisionOf } from '../src/index.ts';

it.each(['sí', 'Dale.', 'Sí, confirmo', 'ok', 'Listo, registralo'])('"%s" confirma', (t) =>
  expect(decisionOf(t)).toBe('yes'),
);
it.each(['no', 'No, gracias', 'cancelá', 'dejalo'])('"%s" cancela', (t) =>
  expect(decisionOf(t)).toBe('no'),
);
it.each([
  'sí, pero fueron 40',
  'no, eran 25 vaquillonas',
  'dale 5 rollos a las vacas',
  'mañana',
  '',
])('"%s" no decide nada: se interpreta como otra frase', (t) => expect(decisionOf(t)).toBeNull());
