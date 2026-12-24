# Estado

Última actualización: 23/12/2026. Fase 0 completa. Fase 1 con los bloqueos de abajo. Fase 2 avanzada: hacienda, manga, pastoreo, corrales, reproducción, sanidad y calendario funcionan de punta a punta en la web, en la app y hablando. De la fase 4 ya están lluvias manuales, maquinaria, insumos y labores agrícolas, con voz. De las fases 4 y 5, compras, ventas y finanzas: del pedido al pago, con libro diario, vencimientos en el calendario y costo por cultivo y por encierre. La importación de planillas es solo de la web.

## Resultados

| Comprobación                                              | Resultado                                                        |
| --------------------------------------------------------- | ---------------------------------------------------------------- |
| `pnpm test`                                               | 427 de 427, con PostgreSQL 16 y PostGIS 3.4                      |
| `pnpm test:e2e`                                           | 22 de 22 en Chromium: 14 de la web y 8 de la app en vista previa |
| `pnpm lint`, `pnpm typecheck`, `pnpm format:check`        | Sin errores                                                      |
| Compilación de JavaScript de la app para Android y iPhone | Correcta                                                         |

No se probó nada en un teléfono, con audio real, con PostgreSQL 17 ni con Supabase. La integración continua todavía no corrió en GitHub: se activa con el pull request o con `main`.

## Fallas encontradas y corregidas en esta etapa

- "30.000" escrito sin coma se leía como treinta. Ahora es treinta mil en todos los formularios.
- Anular una factura o un pago dejaba ver importes en la historia a quien no tiene acceso a finanzas.
- Preguntar por la ganancia de un cultivo no cargado respondía con el total del campo.
- El aviso de error de un formulario quedaba a la vista después de corregir el dato.

No quedan fallas graves conocidas abiertas.

## Límites conocidos

- La importación carga caravanas y pesadas, no eventos sanitarios, ni completa la electrónica de una caravana ya registrada.
- El tacto por caravana en la manga no actualiza solo el resumen del rodeo: la pantalla ofrece registrarlo.
- El cambio de horómetro no está contemplado y los costos de labores no se cargan por voz.
- **El costo por promedio ponderado está por confirmar con Agustín y su contador antes de usar datos reales** (decisión 23).
- Finanzas no tiene notas de crédito, anticipos sin factura, cheques, conciliación bancaria, cierre de períodos, presupuesto ni plan de cuentas propio. Una factura se paga desde una cuenta de su misma moneda.
- Imputar a un cultivo la factura de una labor que ya tenía costo lo cuenta dos veces: el formulario lo advierte.
- El stock mínimo se avisa en Hoy, en Inventario y por voz; todavía no llega como aviso al teléfono.
- Un traslado a otro campo se registra por pantalla, no por voz.
- Las entregas en rollos o bolsones no tienen kilos, así que ese encierre queda sin consumo ni conversión.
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

Documentos y reportes.

Para continuar: `pnpm install && pnpm db:setup && pnpm test`. Los pasos para probar en un teléfono están en `docs/QA.md`.
