# Estado

Última actualización: 23/12/2026. Fase 0 completa. Fase 1 con los bloqueos de abajo. Fase 2 avanzada: hacienda, reproducción, sanidad y calendario funcionan de punta a punta en la web, en la app y hablando.

## Resultados

| Comprobación                                              | Resultado                                                       |
| --------------------------------------------------------- | --------------------------------------------------------------- |
| `pnpm test`                                               | 239 de 239, con PostgreSQL 16 y PostGIS 3.4                     |
| `pnpm test:e2e`                                           | 12 de 12 en Chromium: 8 de la web y 4 de la app en vista previa |
| `pnpm lint`, `pnpm typecheck`, `pnpm format:check`        | Sin errores                                                     |
| Compilación de JavaScript de la app para Android y iPhone | Correcta                                                        |

No se probó nada en un teléfono, con audio real, con PostgreSQL 17 ni con Supabase. La integración continua todavía no corrió en GitHub: se activa con el pull request o con `main`.

## Fallas encontradas y corregidas en esta etapa

- "¿Cuánto ganamos con la soja?" se respondía con el stock de rollos.
- "¿Cuánto cosechamos?" se respondía con la agenda de labores.
- "¿Cuándo nacen los terneros?" buscaba terneros en vez de la parición.

No quedan fallas graves conocidas abiertas.

## Bloqueos

| Qué                                                     | Hace falta                        |
| ------------------------------------------------------- | --------------------------------- |
| Dictado nativo, avisos, cifrado y corte de señal reales | Un teléfono Android o iPhone      |
| Ingreso con contraseña, archivos privados               | Proyecto de Supabase              |
| Avisos por push o correo                                | Cuentas de Apple, Google o correo |
| Fondo satelital                                         | Proveedor de mapas                |

Hablar ya no depende de contratar un proveedor: transcribe el teléfono o el navegador.

## Próxima tarea

Importador de hacienda por CSV y XLSX con vista previa de errores, y sesión de manga. Después, lluvias, maquinaria y labores agrícolas, que pasan a alimentar el calendario.

Para continuar: `pnpm install && pnpm db:setup && pnpm test`. Los pasos para probar en un teléfono están en `docs/QA.md`.
