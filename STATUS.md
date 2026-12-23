# Estado

Última actualización: 23/12/2026. Fase 0 completa. Fase 1 con los bloqueos de abajo. Fase 2 avanzada: hacienda, manga, pastoreo, corrales, reproducción, sanidad y calendario funcionan de punta a punta en la web, en la app y hablando. De la fase 4 ya están lluvias manuales, maquinaria, insumos y labores agrícolas, con voz. La importación de planillas es solo de la web.

## Resultados

| Comprobación                                              | Resultado                                                        |
| --------------------------------------------------------- | ---------------------------------------------------------------- |
| `pnpm test`                                               | 337 de 337, con PostgreSQL 16 y PostGIS 3.4                      |
| `pnpm test:e2e`                                           | 18 de 18 en Chromium: 12 de la web y 6 de la app en vista previa |
| `pnpm lint`, `pnpm typecheck`, `pnpm format:check`        | Sin errores                                                      |
| Compilación de JavaScript de la app para Android y iPhone | Correcta                                                         |

No se probó nada en un teléfono, con audio real, con PostgreSQL 17 ni con Supabase. La integración continua todavía no corrió en GitHub: se activa con el pull request o con `main`.

## Fallas encontradas y corregidas en esta etapa

- Un insumo dicho por voz que no existía en el catálogo se descartaba en silencio. Ahora se rechaza y se explica.
- Anular un registro no exigía el permiso del módulo que lo había cargado.

No quedan fallas graves conocidas abiertas.

## Límites conocidos

- La importación carga caravanas y pesadas, no eventos sanitarios, ni completa la electrónica de una caravana ya registrada.
- El tacto por caravana en la manga no actualiza solo el resumen del rodeo: la pantalla ofrece registrarlo.
- El cambio de horómetro no está contemplado y los costos de labores no se cargan por voz.
- El costo de alimentación por kilo todavía no se calcula: llega con compras. Las entregas en rollos o bolsones no tienen kilos, así que ese encierre queda sin consumo ni conversión.
- Un rodeo creado sin señal se usa recién al sincronizar.

## Bloqueos

| Qué                                                     | Hace falta                        |
| ------------------------------------------------------- | --------------------------------- |
| Dictado nativo, avisos, cifrado y corte de señal reales | Un teléfono Android o iPhone      |
| Ingreso con contraseña, archivos privados               | Proyecto de Supabase              |
| Avisos por push o correo                                | Cuentas de Apple, Google o correo |
| Lluvias automáticas                                     | Proveedor de clima                |
| Fondo satelital                                         | Proveedor de mapas                |

Hablar ya no depende de contratar un proveedor: transcribe el teléfono o el navegador.

## Próxima tarea

Compras, ventas y finanzas, que completan los costos por lote y por kilo y los vencimientos del calendario.

Para continuar: `pnpm install && pnpm db:setup && pnpm test`. Los pasos para probar en un teléfono están en `docs/QA.md`.
