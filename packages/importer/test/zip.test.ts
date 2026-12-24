import { strFromU8, unzipSync } from 'fflate';
import { expect, it } from 'vitest';
import { zipTables } from '../src/index.ts';

it('arma una planilla por tabla y no deja fórmulas vivas', () => {
  const files = unzipSync(
    zipTables('24/12/2026', [
      {
        name: 'campos',
        rows: [
          { id: 1, name: '=1+1' },
          { id: 2, note: 'a;"b"' },
        ],
      },
    ]),
  );
  expect(Object.keys(files)).toEqual(['LEEME.txt', 'campos.csv']);
  expect(strFromU8(files['campos.csv']!).replace('\uFEFF', '').split('\r\n')).toEqual([
    'id;name;note',
    "1;'=1+1;",
    '2;;"a;""b"""',
  ]);
});
