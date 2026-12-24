# Estado

Última actualización: 24/12/2026. Fase 0 completa. Fase 1 con los bloqueos de abajo. Fase 2 avanzada: hacienda, manga, pastoreo, corrales, reproducción, sanidad y calendario funcionan de punta a punta en la web, en la app y hablando. De las fases 4 y 5 ya están lluvias manuales, maquinaria, insumos, labores, compras, ventas, finanzas y el **sistema de costos y rentabilidad** (Anexo A), con voz. La importación de planillas es solo de la web.

## Resultados

| Comprobación                                       | Resultado                                                        |
| -------------------------------------------------- | ---------------------------------------------------------------- |
| `pnpm test`                                        | 493 de 493, con PostgreSQL 16 y PostGIS 3.4                      |
| `pnpm test:e2e`                                    | 24 de 24 en Chromium: 15 de la web y 9 de la app en vista previa |
| `pnpm lint`, `pnpm typecheck`, `pnpm format:check` | Sin errores                                                      |
| Compilación de la app para la vista previa web     | Correcta                                                         |

No se probó nada en un teléfono, con audio real, con PostgreSQL 17 ni con Supabase. La integración continua todavía no corrió en GitHub: se activa con el pull request o con `main`.

## Fallas encontradas y corregidas en esta etapa

- El desvío de presupuesto comparaba el gasto de todo el período contra los pocos meses presupuestados.
- El reparto general le cargaba al cultivo una parte del alimento de la hacienda.
- Pasar hacienda de un rodeo a otro, o cargarla al empezar, figuraba como ganancia o pérdida.
- El capital en hacienda quedaba viejo si se había vendido todo.
- El orden de los depósitos en Inventario podía cambiar entre una lectura y otra.
- Los controles del simulador no tenían nombre para un lector de pantalla.

No quedan fallas graves conocidas abiertas.

## Límites conocidos

- La importación carga caravanas y pesadas, no eventos sanitarios, ni completa la electrónica de una caravana ya registrada.
- El tacto por caravana en la manga no actualiza solo el resumen del rodeo: la pantalla ofrece registrarlo.
- El cambio de horómetro no está contemplado y los costos de labores no se cargan por voz.
- **El costo por promedio ponderado está por confirmar con Agustín y su contador antes de usar datos reales** (decisión 23).
- Finanzas no tiene notas de crédito, anticipos sin factura, cheques, conciliación bancaria, cierre de períodos ni plan de cuentas propio. Una factura se paga desde una cuenta de su misma moneda.
- Un gasto cargado dos veces se avisa en Costos, pero no se descuenta solo.
- El IVA del mes sale de las facturas: no cuenta saldos anteriores, retenciones ni percepciones, y no se presenta ante ARCA.
- No hay pantalla para sumar una segunda empresa a la organización.
- Los costos no se ajustan por inflación. Los precios de referencia y la cotización se cargan a mano.
- Lo cosechado y no vendido no figura como ingreso. No hay rentabilidad por caravana, solo promedio por cabeza.
- Reproducción y almacenamiento no tienen un origen automático: se asignan corrigiendo el tipo de costo.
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
