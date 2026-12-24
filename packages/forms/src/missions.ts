import {
  formatDate,
  gapText,
  isOpen,
  MISSION_LABELS,
  MISSION_PURPOSES,
  missionGap,
  type AutoCount,
  type Farm,
  type Mark,
  type Marked,
  type Mission,
  type Snapshot,
} from '@estancia/domain';
import { integer, type FormSpec, type Values } from './index.ts';

/** Dónde se voló: potrero, rodeo o todo el campo. */
export const missionPlace = (
  m: Pick<Mission, 'paddockId' | 'herdId'>,
  data: Pick<Snapshot, 'paddocks' | 'herds'>,
) =>
  [
    data.paddocks.find((p) => p.id === m.paddockId)?.name,
    data.herds.find((h) => h.id === m.herdId)?.name,
  ]
    .filter(Boolean)
    .join(', ') || 'Todo el campo';
/** "118 contadas y 120 en el stock ese día: 2 menos que el stock". Null si nadie contó. */
export function missionResult(m: Mission): string | null {
  const last = m.counts[0];
  if (!last) return null;
  const n = (v: number) => v.toLocaleString('es-AR');
  const gap = missionGap(m);
  return gap === null
    ? `${n(last.heads)} contadas`
    : `${n(last.heads)} contadas y ${n(m.stock!)} en el stock ese día. ${gapText(gap)}`;
}

export function missionSpecs(
  data: Snapshot,
  farm: Farm | null,
  today: string,
  newId: () => string,
) {
  const own = <T extends { farmId: string; id: string; name: string }>(list: readonly T[]) =>
    list.filter((x) => x.farmId === farm?.id).map((x) => ({ value: x.id, label: x.name }));
  return {
    missionCreate: (preset: Values): FormSpec => ({
      title: 'Nueva misión de dron',
      submit: 'Crear misión',
      intro: 'Anotá el vuelo. Después subís el video.',
      initial: { id: newId(), date: today },
      fields: () => {
        const tasks = data.tasks.filter(
          (t) => t.farmId === farm?.id && t.kind === 'drone_check' && isOpen(t),
        );
        return [
          { name: 'date', label: 'Fecha del vuelo', type: 'date', max: today, half: true },
          {
            name: 'purpose',
            label: 'Para qué',
            type: 'select',
            half: true,
            options: MISSION_PURPOSES.map((p) => ({ value: p, label: MISSION_LABELS[p] })),
          },
          {
            name: 'paddock',
            label: 'Potrero',
            type: 'select',
            optional: true,
            options: own(data.paddocks),
            hint: 'Sin elegir, es de todo el campo.',
          },
          {
            name: 'herd',
            label: 'Rodeo',
            type: 'select',
            optional: true,
            options: own(data.herds),
            hint: 'Elegilo solo si en el video hay un único rodeo.',
          },
          (preset.task !== undefined || tasks.length > 0) && {
            name: 'task',
            label: 'Cumple esta tarea del calendario',
            type: 'select',
            optional: true,
            options: tasks.map((t) => ({
              value: t.id,
              label: `${t.title}, ${formatDate(t.dueOn)}`,
            })),
          },
          { name: 'note', label: 'Nota', optional: true, more: true },
        ];
      },
      build: (v) => ({
        type: 'mission.create',
        payload: {
          missionId: v.id,
          farmId: farm?.id ?? '',
          purpose: v.purpose,
          flownOn: v.date,
          ...(v.paddock ? { paddockId: v.paddock } : {}),
          ...(v.herd ? { herdId: v.herd } : {}),
          ...(v.task ? { taskId: v.task } : {}),
          ...(v.note ? { note: v.note } : {}),
        },
      }),
    }),
    /** `marks` llega armado desde el video; sin él, se escribe el total. */
    missionCount: (preset: Values): FormSpec => {
      const marks = preset.marks ? (JSON.parse(preset.marks) as Mark[]) : null;
      const auto = preset.auto ? (JSON.parse(preset.auto) as AutoCount) : null;
      return {
        title: 'Guardar conteo',
        submit: 'Guardar conteo',
        intro: marks
          ? `${marks.length.toLocaleString('es-AR')} ${marks.length === 1 ? 'animal marcado' : 'animales marcados'} en el video. Se compara con el stock de ese día y no lo cambia.`
          : 'Se compara con el stock de ese día y no lo cambia.',
        initial: {},
        fields: (v) => {
          const m = data.missions.find((x) => x.id === v.mission);
          const ready = m?.videos.filter((x) => x.ready) ?? [];
          return [
            !preset.mission && {
              name: 'mission',
              label: 'Misión',
              type: 'select',
              options: data.missions
                .filter((x) => x.farmId === farm?.id)
                .map((x) => ({
                  value: x.id,
                  label: `${missionPlace(x, data)}, ${formatDate(x.flownOn)}`,
                })),
            },
            !marks && { name: 'heads', label: 'Cabezas contadas', type: 'integer' },
            !marks &&
              ready.length > 0 && {
                name: 'video',
                label: 'Video que miraste',
                type: 'select',
                optional: true,
                options: ready.map((x) => ({ value: x.id, label: x.name })),
                hint: 'Sin elegir, queda como contado en el terreno.',
              },
            { name: 'note', label: 'Nota', optional: true, more: true },
          ];
        },
        build: (v) => ({
          type: 'mission.count',
          payload: {
            missionId: v.mission,
            heads: marks ? marks.length : integer(v.heads),
            ...(v.video ? { videoId: v.video } : {}),
            ...(marks ? { marks } : {}),
            ...(marks && auto ? { auto } : {}),
            ...(v.note ? { note: v.note } : {}),
          },
        }),
      };
    },
    /** `points` llega con los toques sobre el video: referencia, largo y ancho. */
    missionMeasure: (preset: Values): FormSpec => ({
      title: 'Guardar medida',
      submit: 'Guardar medida',
      intro:
        'Si ese animal se pesó en la balanza el mismo día del vuelo, elegí su caravana: con esos pares se aprende a estimar.',
      initial: {},
      fields: () => {
        const m = data.missions.find((x) => x.id === preset.mission);
        const known = data.animals.filter(
          (a) => a.farmId === farm?.id && (!m?.herdId || a.herdId === m.herdId),
        );
        return [
          {
            name: 'animal',
            label: 'Caravana',
            type: 'select',
            optional: true,
            options: known.map((a) => ({ value: a.id, label: a.visualTag ?? a.eid ?? '' })),
            hint: 'Solo si la reconocés sin dudas.',
          },
          { name: 'note', label: 'Nota', optional: true, more: true },
        ];
      },
      build: (v) => ({
        type: 'mission.measure',
        payload: {
          missionId: v.mission,
          videoId: v.video,
          ...(JSON.parse(v.points ?? '{}') as Marked & { t: number }),
          ...(v.animal ? { animalId: v.animal } : {}),
          ...(v.note ? { note: v.note } : {}),
        },
      }),
    }),
  };
}
