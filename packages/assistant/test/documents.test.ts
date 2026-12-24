import { describe, expect, it } from 'vitest';
import type { DocumentRecord } from '@estancia/domain';
import { interpret, type AssistantContext } from '../src/index.ts';
import { ctx as base, FARM, id } from './fixture.ts';

const paper = (n: number, extra: Partial<DocumentRecord>): DocumentRecord => ({
  id: id(n),
  eventId: id(n + 50),
  farmId: FARM,
  kind: 'insurance',
  name: 'Papel',
  issuedOn: null,
  expiresOn: null,
  link: null,
  type: 'application/pdf',
  bytes: 1000,
  addedOn: '2026-12-01',
  addedBy: 'Demo',
  ...extra,
});
const ctx: AssistantContext = {
  ...base,
  data: {
    ...base.data,
    documents: [
      paper(700, { name: 'Póliza del tractor', expiresOn: '2027-01-10' }),
      paper(701, { name: 'Análisis de agua', kind: 'other' }),
      paper(702, { name: 'VTV camioneta', kind: 'license', expiresOn: '2026-12-01' }),
      paper(703, { name: 'Contrato de pastaje', kind: 'contract', expiresOn: '2027-11-30' }),
    ],
  },
};
const say = (text: string, c = ctx) => interpret(text, c);

it.each(['Quiero importar el plano del campo', '¿Puedo descargar el plano?', 'Subí el kml'])(
  'el plano: %s',
  (said) => {
    const r = interpret(said, ctx);
    expect(JSON.stringify(r)).toContain('Importar plano');
  },
);

describe('papeles por voz', () => {
  it.each([
    '¿Cuándo vence el seguro del tractor?',
    'buscame la póliza del tractor',
    'mostrame el papel del seguro del tractor',
  ])('%s', (text) => {
    const r = say(text);
    expect(r).toMatchObject({ kind: 'answer', open: { screen: 'documentos' } });
    expect(r).toHaveProperty('text', expect.stringMatching(/Póliza del tractor.*10\/01\/2027/));
    expect(r).toHaveProperty('text', expect.not.stringContaining('Contrato'));
  });
  it('lista lo vencido y lo que vence pronto, sin lo lejano', () => {
    const r = say('¿Qué papeles vencen?') as { text: string };
    expect(r.text).toContain('VTV camioneta, venció el 01/12/2026');
    expect(r.text).toContain('Póliza del tractor');
    expect(r.text).not.toContain('pastaje');
  });
  it('dice cuando no lo encuentra o no hay nada', () => {
    expect(say('buscame la escritura')).toHaveProperty(
      'text',
      expect.stringContaining('No encontré'),
    );
    expect(say('¿qué documentos tenemos?', base)).toHaveProperty(
      'text',
      expect.stringContaining('no hay papeles guardados que puedas ver'),
    );
  });
  it.each(['guardá la póliza de la camioneta', 'subí una foto', 'quiero adjuntar un documento'])(
    'para guardar lleva a la pantalla y aclara que no guardó: %s',
    (text) => {
      expect(say(text)).toMatchObject({
        kind: 'answer',
        text: expect.stringContaining('Todavía no guardé nada'),
        open: { screen: 'documentos' },
      });
    },
  );
  it('no se queda con lo que es de las cuentas o del calendario', () => {
    for (const text of ['pagamos el seguro 50000 pesos', '¿cuánto pagamos de seguro?'])
      expect(JSON.stringify(say(text))).not.toContain('documentos');
    expect(JSON.stringify(say('¿qué vence esta semana?'))).not.toContain('documentos');
  });
});

describe('informes por voz', () => {
  it.each([
    ['mostrame el informe del mes pasado', '2026-11', '2026-11'],
    ['quiero el reporte de octubre', '2026-10', '2026-10'],
    ['armá el informe de los últimos 3 meses', '2026-10', '2026-12'],
    ['reporte del último trimestre', '2026-10', '2026-12'],
    ['¿me das el informe de este año?', '2026-01', '2026-12'],
    ['informe de hacienda', '2026-12', '2026-12'],
  ])('%s', (text, from, to) => {
    expect(say(text)).toMatchObject({ kind: 'answer', open: { screen: 'reportes', from, to } });
  });
  it('no promete enviarlo', () => {
    expect(say('mandá el informe por WhatsApp')).toHaveProperty(
      'text',
      expect.stringContaining('No lo envío solo'),
    );
  });
  it('rechaza un período fuera de rango', () => {
    expect(say('informe de los últimos 40 meses')).toMatchObject({ kind: 'declined' });
  });
});
