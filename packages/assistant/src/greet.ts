import { agenda, formatDate, isOpen, isOverdue, addDays, shortages } from '@estancia/domain';
import type { AssistantContext } from './context.ts';
import type { Interpretation } from './interpret.ts';
import { catalog } from './money.ts';
import { normalize } from './text.ts';

const count = (n: number, one: string, many: string) =>
  `${n.toLocaleString('es-AR')} ${n === 1 ? one : many}`;

/** Un saludo, una duda sobre qué se puede decir o un "¿cómo viene todo?" también tienen respuesta. */
export function greet(text: string, ctx: AssistantContext): Interpretation | null {
  const t = normalize(text);
  const answer = (said: string): Interpretation => ({ kind: 'answer', text: said });
  if (/^(muchas )?gracias( che)?$|^(barbaro|genial|perfecto|buenisimo) ?(gracias)?$/.test(t))
    return answer('De nada. Cuando quieras, seguimos.');
  if (
    /^(hola|buenas|buen dia|buenos dias|buenas tardes|buenas noches)( (che|como (andas|estas|va)))?$/.test(
      t,
    )
  )
    return answer(`Hola. Contame qué pasó en ${ctx.farmName} o preguntame lo que quieras.`);
  if (
    /\b(que|como) (podes|puedo|sabes|se puede)( \w+)? (hacer|decir|pedir|preguntar)\w*$|^ayuda(me)?$|\bcomo (funcionas|te uso|se usa)\b/.test(
      t,
    )
  )
    return answer(
      'Podés contarme lo que pasó, como te salga: movimientos de hacienda, vacunaciones, tactos, pesadas, lluvias, entradas y salidas de depósitos, labores, arreglos, gastos y ventas. También podés preguntarme: "¿qué hay para esta semana?", "¿cuántas vacas hay en el bajo?", "¿cuánto me cuesta el kilo?". Si te equivocás, corregite hablando. Antes de guardar siempre te muestro el resumen.',
    );
  if (
    !/^(contame |decime )?como (viene|va|anda|esta|estamos|venimos|andamos)( (el campo|todo|la cosa|las cosas|hoy))*$/.test(
      t,
    )
  )
    return null;
  const { data } = ctx;
  const heads = data.cattle.reduce((n, c) => n + c.heads, 0);
  const tasks = agenda(
    { ...data, farms: [{ id: data.farmId }], items: catalog(ctx), warehouses: ctx.warehouses },
    data.farmId,
  ).filter(isOpen);
  const late = tasks.filter((x) => isOverdue(x, ctx.today));
  const soon = tasks.filter((x) => !isOverdue(x, ctx.today) && x.dueOn <= addDays(ctx.today, 7));
  const low = shortages(
    { ...data, items: catalog(ctx), warehouses: [...ctx.warehouses] },
    data.farmId,
    ctx.today,
  );
  const rain = data.rain.toSorted((a, b) => b.occurredOn.localeCompare(a.occurredOn))[0];
  return answer(
    [
      heads > 0
        ? `En ${ctx.farmName} hay ${count(heads, 'cabeza', 'cabezas')}`
        : `${ctx.farmName} todavía no tiene hacienda cargada`,
      late.length > 0
        ? `${count(late.length, 'tarea atrasada', 'tareas atrasadas')}, la primera: ${late[0]!.title}`
        : 'No hay nada atrasado',
      soon.length > 0
        ? `En los próximos siete días hay ${count(soon.length, 'tarea', 'tareas')}`
        : 'No hay tareas en los próximos siete días',
      low.length > 0
        ? `Queda poco de ${low
            .slice(0, 3)
            .map((l) => l.item.name)
            .join(', ')}`
        : '',
      rain
        ? `La última lluvia fue de ${Number(rain.mm).toLocaleString('es-AR')} milímetros, el ${formatDate(rain.occurredOn)}`
        : '',
    ]
      .filter(Boolean)
      .join('. ') + '.',
  );
}
