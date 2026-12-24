import { describe, expect, it } from 'vitest';
import type { Mission } from '@estancia/domain';
import { interpret, type AssistantContext } from '../src/index.ts';
import { ctx as base, FARM, id, P7 } from './fixture.ts';

const mission = (extra: Partial<Mission> = {}): Mission => ({
  ...{ id: id(800), eventId: id(801), farmId: FARM, purpose: 'count', paddockId: P7 },
  ...{ herdId: null, flownOn: '2026-12-22', note: null, by: 'Ana', stock: 120 },
  ...{ videos: [], counts: [], measures: [] },
  ...extra,
});
const video: Mission['videos'][number] = {
  ...{ id: id(810), name: 'vuelo.mp4', bytes: 9, seconds: 60, width: null, height: null },
  ...{ received: 1, parts: 1, ready: true },
};
const count: Mission['counts'][number] = {
  ...{ id: id(820), eventId: id(821), videoId: id(810), heads: 118, marked: true, auto: null },
  ...{ note: null, by: 'Ana' },
};
const withMissions = (...missions: Mission[]): AssistantContext => ({
  ...base,
  data: { ...base.data, missions },
});
const text = (said: string, c = base) => {
  const r = interpret(said, c);
  return 'text' in r ? r.text : JSON.stringify(r);
};

describe('misiones de dron por voz', () => {
  it('cargar el video: pregunta el lugar, anota el vuelo y no finge que lo procesó', () => {
    const first = interpret('Cargá el video de dron de la recorrida de esta mañana', base);
    expect(first).toMatchObject({ kind: 'question', draft: { asking: 'paddock' } });
    if (first.kind !== 'question') return;
    expect(first.options).toContain('Todo el campo');
    const place = interpret('potrero 7', base, first.draft);
    expect(place).toMatchObject({
      kind: 'operation',
      command: {
        type: 'mission.create',
        payload: { paddockId: P7, flownOn: '2026-12-23', purpose: 'count' },
      },
    });
    expect(JSON.stringify(place)).toContain('todavía no subí ni analicé nada');
    const whole = interpret('Todo el campo', base, first.draft);
    expect(whole).toMatchObject({ kind: 'operation', command: { type: 'mission.create' } });
    expect(whole).not.toHaveProperty('command.payload.paddockId');
  });
  it('si el vuelo ya está anotado, no lo repite', () => {
    const r = interpret('Subí el video del dron de ayer', withMissions(mission()));
    expect(r).toMatchObject({ kind: 'answer', open: { screen: 'vision' } });
    expect(text('Subí el video del dron de ayer', withMissions(mission()))).toContain(
      'ya está anotada',
    );
  });
  it('compara el conteo con el stock de ese día', () => {
    const said = '¿Cuántas cabezas contó el dron ayer y qué diferencia hay con nuestro stock?';
    const c = withMissions(mission({ videos: [video], counts: [count] }));
    expect(text(said, c)).toMatch(
      /22\/12\/2026, Ana contó 118 cabezas mirando el video.*120.*2 menos/,
    );
    expect(text(said, withMissions(mission({ videos: [video] })))).toMatch(
      /todavía no hay un conteo.*conteo automático propone marcas/,
    );
    expect(text(said)).toContain('No hay una misión de dron');
  });
  it('registra lo que contó una persona, sin tocar el stock', () => {
    const c = withMissions(mission({ videos: [video] }));
    const r = interpret('Contamos 118 cabezas en el video del potrero 7', c);
    expect(r).toMatchObject({
      kind: 'operation',
      command: {
        type: 'mission.count',
        payload: { missionId: id(800), heads: 118, videoId: id(810) },
      },
    });
    expect(JSON.stringify(r)).toMatch(/2 menos que el stock.*No cambia el stock/);
    expect(
      text('Contamos 118 cabezas en el video del potrero 7', withMissions(mission())),
    ).toContain('todavía no tiene un video subido');
    expect(text('Contamos 118 cabezas con el dron')).toContain('Creala primero');
  });
  it('no inventa kilos', () => {
    const c = withMissions(mission({ videos: [video], counts: [count] }));
    expect(text('¿Cuánto pesan los novillos según el dron?', c)).toContain(
      'Todavía no hay kilos: van 0 de 30 animales',
    );
  });
  it.each([
    'Agendá un vuelo de dron en el potrero 7 para mañana',
    'Compramos un dron por 500000 pesos',
    'No volamos el dron',
    'Contamos 118 cabezas en el potrero 7',
    '¿Cuándo toca el próximo vuelo de dron?',
  ])('no es una misión: %s', (said) => {
    expect(JSON.stringify(interpret(said, base))).not.toContain('mission.');
  });
});
