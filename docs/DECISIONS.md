# Decisiones de arquitectura

Versiones consultadas en los registros oficiales el 23/12/2026 y fijadas en `pnpm-lock.yaml`.

| #   | Decisión                                                     | Motivo                                                                                                      | Qué la haría cambiar                                                        |
| --- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| 1   | Monorepo con pnpm 12.30.1, Node.js 24 LTS                    | Un solo lenguaje y reglas compartidas entre web, app y API                                                  |                                                                             |
| 2   | TypeScript 6.0.3, no 7.1                                     | typescript-eslint 8.77 exige menos de 6.1 y la plantilla de Expo 58 usa 6.0.3                               | Que ambos admitan la 7                                                      |
| 3   | Expo 58 con React Native 0.88.2 y React 19.3.0               | Es la combinación que fija ese SDK. La web usa el mismo React                                               | SDK siguiente                                                               |
| 4   | Hono 4.13.28, no 5                                           | La 5 salió el 8/12/2026                                                                                     | Algunos meses de estabilidad                                                |
| 5   | Migraciones SQL a mano; Drizzle solo para consultar          | RLS, restricciones y funciones son parte del diseño y quedan revisables                                     |                                                                             |
| 6   | Aislamiento en la base con RLS, además de la API             | Un olvido en el código no expone datos. La API usa un usuario que no es dueño de las tablas ni puede borrar |                                                                             |
| 7   | Comandos con identificador, no copia de tablas               | El servidor revalida todo; repetir es seguro                                                                |                                                                             |
| 8   | Bloqueo por organización al escribir                         | Simple y correcto: revisiones consecutivas, sin carreras de stock                                           | Medición que muestre esperas                                                |
| 9   | Saldo guardado y derivado por un disparador                  | Lectura rápida y siempre reconstruible                                                                      |                                                                             |
| 10  | Asistente con reglas propias antes que un modelo de lenguaje | Funciona sin señal, sin costo y sin inventar. Cubre bien el vocabulario de rollos                           | Fase 2: con más dominios, un modelo detrás del mismo contrato `Interpreter` |
| 11  | Sincronización propia, no PowerSync ni ElectricSQL           | Hacen falta validación y rechazos explicados, no réplica de filas                                           | Volumen que justifique cambios parciales                                    |
| 12  | Token en cookie HttpOnly del servidor web                    | El código de la página no puede leerlo                                                                      |                                                                             |
| 13  | Movimientos habilitados solo para forraje                    | Vacunas y otros insumos necesitan lote, vencimiento y dosis: entran con su propio servicio                  | Fase 2                                                                      |
| 14  | Vision sin Ultralytics por defecto                           | Su licencia AGPL-3.0 complica un producto cerrado. RF-DETR declara Apache 2.0; falta revisar pesos y datos  | Licencia comercial                                                          |
| 15  | Letra Atkinson Hyperlegible Next en la web                   | Diseñada para leerse con baja visión; ayuda al sol. Licencia OFL                                            |                                                                             |

## Pendientes de decidir

- Proveedor de transcripción: elegir por precisión con audios de campo.
- Proveedor de imágenes satelitales: licencia, costo y uso sin conexión.
- PostGIS en Supabase con PostgreSQL 17: comprobar antes de crear el ambiente.
