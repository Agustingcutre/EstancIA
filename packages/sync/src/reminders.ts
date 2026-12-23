import { addDays, isOpen, relativeDay, TASK_LABELS, type Task } from '@estancia/domain';

/** Los teléfonos admiten pocas decenas de avisos en espera; se programan los más próximos. */
const LIMIT = 50;
const HOUR = 7;

export interface Reminder {
  id: string;
  title: string;
  body: string;
  at: Date;
}
/** Qué avisar y cuándo: lo mío y lo que nadie tomó, con la anticipación que tiene cada tarea. */
export function planReminders(
  tasks: readonly Task[],
  userId: string,
  now = new Date(),
): Reminder[] {
  return tasks
    .filter((t) => isOpen(t) && (!t.assigneeId || t.assigneeId === userId))
    .flatMap((t) =>
      t.remindDays.map((d) => {
        const day = addDays(t.dueOn, -d);
        const [y, m, date] = day.split('-').map(Number) as [number, number, number];
        return {
          id: `${t.id}:${d}`,
          title: t.title,
          body: `${TASK_LABELS[t.kind]} ${relativeDay(t.dueOn, day)}`,
          at: new Date(y, m - 1, date, HOUR),
        };
      }),
    )
    .filter((r) => r.at > now)
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .slice(0, LIMIT);
}
