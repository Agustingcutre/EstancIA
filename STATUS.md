# Estado

Última actualización: 23/12/2026. Fase 0 completa. Fase 1: la primera rebanada funciona de punta a punta; quedan los bloqueos de abajo.

## Resultados

| Comprobación                                              | Resultado                                                       |
| --------------------------------------------------------- | --------------------------------------------------------------- |
| `pnpm test`                                               | 134 de 134, con PostgreSQL 16 y PostGIS 3.4                     |
| `pnpm test:e2e`                                           | 10 de 10 en Chromium: 7 de la web y 3 de la app en vista previa |
| `pnpm lint`, `pnpm typecheck`, `pnpm format:check`        | Sin errores                                                     |
| Compilación de JavaScript de la app para Android y iPhone | Correcta                                                        |

PostgreSQL 17 se prueba en la integración continua. No se probó nada en un teléfono, con un proveedor de voz ni con Supabase.

## Fallas encontradas y corregidas

- El asistente cerraba la pantalla en navegadores recientes.
- El mapa no dibujaba los potreros guardados, y la primera versión de la prueba no lo detectaba.
- "¿Cuántos rollos entraron ayer?" se tomaba como una carga.

No quedan fallas graves conocidas abiertas.

## Bloqueos

| Qué                                        | Hace falta                             |
| ------------------------------------------ | -------------------------------------- |
| Dictado real                               | Clave de un proveedor de transcripción |
| Ingreso con contraseña, archivos privados  | Proyecto de Supabase                   |
| Cifrado, micrófono y corte de señal reales | Un teléfono Android o iPhone           |
| Fondo satelital                            | Proveedor de mapas                     |

## Próxima tarea

Fase 2, primer corte: rodeos y animales en modo agregado (cantidad y categoría por potrero), con el movimiento "Pasé 120 novillitos del bajo al potrero 7" por formulario y asistente. Reglas a probar primero: un traslado no crea ni pierde animales, y dos traslados simultáneos no dejan un potrero en negativo.

Para continuar: `pnpm install && pnpm db:setup && pnpm test`.
