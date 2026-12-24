import { describe, expect, it } from 'vitest';
import { bestVoice, joinHeard, pauseAfter, spoken } from '../src/index.ts';

describe('escuchar', () => {
  it('espera más si la frase quedó por la mitad', () => {
    expect(pauseAfter('Pasé 30 novillitos al')).toBeGreaterThan(pauseAfter('Pasé 30 novillitos'));
    expect(pauseAfter('no, perdón,')).toBeGreaterThan(2000);
  });
  it('une los tramos sin repetir lo que el teléfono manda acumulado', () => {
    expect(joinHeard(['pasé 30', 'novillitos al 7'])).toBe('pasé 30 novillitos al 7');
    expect(joinHeard(['Pasé', 'pasé 30', 'Pasé 30 novillitos'])).toBe('Pasé 30 novillitos');
  });
});

describe('hablar', () => {
  it('prefiere el acento de acá y después la calidad', () => {
    const v = (name: string, language: string) => ({ name, language });
    expect(bestVoice([v('Mónica', 'es-ES'), v('Diego', 'es_AR'), v('Bob', 'en-US')])?.name).toBe(
      'Diego',
    );
    expect(bestVoice([v('Elena', 'es-AR'), v('Elena Natural', 'es-AR')])?.name).toBe(
      'Elena Natural',
    );
    expect(bestVoice([v('Bob', 'en-US')])).toBeNull();
  });
  it('lee fechas, plata y unidades como se dicen', () => {
    expect(spoken('Traslado, 23/12/2026. USD 300 y 1.800 kg/ha', '2026-12-24')).toBe(
      'Traslado, 23 de diciembre. 300 dólares y 1.800 kilos por hectárea',
    );
    expect(spoken('ARS 1.500\n12 mm')).toBe('1.500 pesos. 12 milímetros');
  });
});
