# Estado

Última actualización: 24/12/2026. Fase 0 completa. Fase 1 con los bloqueos de abajo. Fase 2 avanzada: hacienda, manga, pastoreo, corrales, reproducción, sanidad y calendario funcionan de punta a punta en la web, en la app y hablando. De las fases 4 y 5 ya están lluvias manuales, maquinaria, aguadas e instalaciones, insumos, órdenes de labor, granos, compras, ventas, finanzas y el **sistema de costos y rentabilidad** (Anexo A), con voz. También **documentos y reportes**, y la segunda parte de finanzas: notas de crédito, anticipos, cheques, retenciones, conciliación y cierre de meses. Lo último: **tema oscuro**, limpieza de archivos sueltos y rentabilidad por caravana. Antes, **planes** con prueba gratuita, topes y descarga completa de los datos, sin cobro. Antes, **mercado y fletes** entre organizaciones: publicar, ofertar, acordar y calificar, sin manejar plata. Antes, misiones de dron con conteo hecho por una persona. Antes, plan de cuentas propio con subcuentas, asiento manual, sumas y saldos, mayor y percepciones por impuesto. Antes, **importar el plano del campo** desde KML, KMZ, GeoJSON o una foto que se calca, y exportarlo. Antes, contratos de grano a fijar con análisis de calidad, disponibilidad de pasto, cotizaciones y la importación del extracto del banco. Antes, reservas de venta y viajes, con desbaste y factura del flete. Antes, tareas que se repiten por mes, cambio de medidor, devolución a un proveedor, recuentos que aprueba otra persona, envases y el reporte de uso de insumos. La importación de planillas es solo de la web.

## Resultados

| Comprobación                                       | Resultado                                                         |
| -------------------------------------------------- | ----------------------------------------------------------------- |
| `pnpm test`                                        | 929 de 929, con PostgreSQL 16 y PostGIS 3.4                       |
| `pnpm test:e2e`                                    | 46 de 46 en Chromium: 32 de la web y 14 de la app en vista previa |
| `pnpm lint`, `pnpm typecheck`, `pnpm format:check` | Sin errores                                                       |
| Compilación de la app para la vista previa web     | Correcta                                                          |

No se probó nada en un teléfono, con audio real ni con Supabase. La integración continua corre en GitHub, con PostgreSQL 17, desde el pull request 1; el resultado de cada commit se ve ahí.

## Lo último

- **Voz:** entiende correcciones ("30, no, perdón, 40"), varias cosas en una frase, palabras oídas distinto y cambios sobre lo propuesto ("no, eran 25"). Espera las pausas y contesta hablando a quien habla.
- **Artículos con nombre definido:** 647, genéricos, para tildar de una lista. Se pueden sumar hablando.
- **Botón "Agregar"** en todas las pantallas, con guía de lo que falta antes. Sanidad y Costos tienen sus botones de carga a la vista aunque la organización esté vacía.

## Fallas encontradas y corregidas en esta etapa

- "Pasé 30 novillitos al potrero 7, no, perdón, 40" proponía 30.
- Al trasladar, preguntaba si los animales salían del mismo potrero al que iban.

- La API y la web de desarrollo atendían a toda la red, con un ingreso que no pide contraseña: ahora solo a la propia computadora.
- Con más de mil pesadas, un animal pesado hace tiempo figuraba sin peso, y los pedidos y ventas por facturar más viejos podían no aparecer.
- La sincronización viajaba sin comprimir.
- Las tablas anchas no se podían correr con el teclado, y algunos botones no decían lo mismo que se lee en pantalla.
- "La vaca está a 2000 pesos el kilo según el mercado" se leía como una consulta al módulo Mercado.
- En Mercado y en las otras pantallas con pestañas, la elegida no se distinguía.
- El asiento manual proponía una cuenta ya elegida en cada renglón: ahora hay que elegirla.
- "Creá la subcuenta…, número…" se leía como un cambio de nombre.
- Al calcar una foto del plano, los puntos quedaban corridos respecto de donde se tocaba.
- En el celular, de día y de noche, el sol o la luna de la portada tapaba el nombre del campo.
- "Se rompió el molino, hay que arreglarlo mañana" se leía como una consulta de stock.
- Un segundo camión no podía salir si la reserva que lo originó ya se había cumplido.
- "Reservame un turno con el veterinario" se leía como una consulta de ventas.
- Un gasto compartido se repartía también entre cultivos de campañas ya cerradas.
- Con permiso para un solo campo, el número de una orden podía repetirse.
- En los formularios, dos campos en la misma línea quedaban a distinta altura si uno tenía ayuda.
- "3 bidones de glifosato" sin envase cargado se habría leído como 3 litros: ahora se pregunta la cantidad.
- Anular un cambio de medidor recién hecho se rechazaba, porque el propio cambio contaba como lectura posterior.
- "Que la tarea se repita cada mes" se tomaba como una pregunta.
- La cámara, configurada sin micrófono, le quitaba a la app Android el permiso que usa el dictado.
- En el informe impreso, una tabla partida entre dos hojas se encimaba con su nota.
- El desvío de presupuesto comparaba el gasto de todo el período contra los pocos meses presupuestados.
- El reparto general le cargaba al cultivo una parte del alimento de la hacienda.
- Pasar hacienda de un rodeo a otro, o cargarla al empezar, figuraba como ganancia o pérdida.
- El capital en hacienda quedaba viejo si se había vendido todo.
- El orden de los depósitos en Inventario podía cambiar entre una lectura y otra.
- Los controles del simulador no tenían nombre para un lector de pantalla.

No quedan fallas graves conocidas abiertas.

## Límites conocidos

- **Las mejoras de voz se probaron con frases escritas y dictado simulado**, no con audio de campo ni en un teléfono. Una frase con dos traslados encadenados ("del bajo al 7 y del 7 al 1") todavía se lee mal: se ve en el resumen antes de confirmar.
- La lista de artículos es general: no trae marcas, dosis ni registros de SENASA. En la app, crear un depósito o un potrero necesita señal, y la guía no cuenta lo que quedó sin enviar.
- **No hay cobro ni precios definidos**, así que terminar la prueba no frena nada. El uso para facturar se recalcula al mirarlo: antes de cobrar hay que congelarlo por mes. No se cobra ni se mide el procesamiento de EstancIA Vision.
- La copia de los datos sale en CSV con los nombres de columna de la base, sin los adjuntos ni los videos. Se arma en memoria: no se probó con una organización muy grande.
- **El mercado no cobra, no retiene plata ni garantiza el cumplimiento**, y no adjunta comprobantes ni documentación: eso se arregla entre las partes. Un camión no publica rutas ni agenda, solo su zona y fechas.
- Publicar, ofertar y acordar necesitan señal para que los demás lo vean. En la app, reclamos, cancelaciones, camiones y perfil están en la web. No avisa por push una oferta nueva: se ve en el menú y en Mercado.
- Nadie está nombrado como moderador: hay que hacerlo en la base. Faltan los términos de uso.
- **EstancIA Vision no cuenta ni pesa sola**: guarda el video y cuenta una persona sobre él. No hay modelo ni datos para probarlo.
- El video se sube y se cuenta desde la web, con señal; la app anota vuelos, muestra resultados y carga totales. Subir se corta al salir de la pantalla y se retoma eligiendo el mismo archivo. Se probó con un video dibujado de 10 segundos y archivos de dos partes, no con uno real de un dron.
- Los videos no se convierten: si el navegador no reconoce el formato (por ejemplo, algunos H.265), se escribe el total a mano. Los que quedan a medio subir ocupan lugar del tope hasta borrarlos.
- Subir y abrir papeles necesita señal; no hay cola de archivos sin conexión. La cámara no se probó en un teléfono.
- Un archivo subido y no guardado como papel se descarta solo a los 30 días. No se probó contra Supabase Storage.
- La app toma el tema claro u oscuro del teléfono al abrirse: si se cambia con la app abierta, se ve al volver a abrirla. El tema no se probó en un teléfono.
- El PDF de un reporte se genera al imprimir desde la web. En la app se lee y se comparte como texto.
- La importación carga caravanas y pesadas, no eventos sanitarios, ni completa la electrónica de una caravana ya registrada.
- El tacto por caravana en la manga no actualiza solo el resumen del rodeo: la pantalla ofrece registrarlo.
- Los costos de labores no se cargan por voz.
- **El costo por promedio ponderado está por confirmar con Agustín y su contador antes de usar datos reales** (decisión 23).
- El plan de cuentas cambia números y nombres y suma subcuentas de ingresos y gastos; las cuentas principales son las del sistema. Los ingresos y gastos no se cierran solos a fin de año. En la app, el libro y el plan se consultan hablando: la pantalla está en la web.
- Un asiento manual no cambia los costos de rodeos ni cultivos. Las percepciones van a una sola cuenta contable; su detalle por impuesto sale de las facturas.
- **El tratamiento de percepciones y retenciones a cuenta del IVA está por confirmar con el contador** (decisión 60).
- El extracto se importa de un Excel o CSV en la web, sin conexión con el banco; no se probó con archivos de bancos reales, y dos cobros acreditados juntos se marcan a mano. Una factura se paga desde una cuenta de su misma moneda.
- Una nota de crédito no saca mercadería del depósito: la devolución física se registra aparte, en Inventario. Devolver tampoco reabre el pedido.
- Las retenciones y percepciones se cargan, no se calculan. Un anticipo con cheque se carga en pantalla, no por voz.
- Cerrar un mes frena los asientos, no los registros productivos: un consumo cargado tarde todavía cambia el costo de ese mes.
- Un gasto cargado dos veces se avisa en Costos, pero no se descuenta solo.
- El IVA del mes sale de las facturas: no cuenta saldos anteriores, y no se presenta ante ARCA.
- No hay pantalla para sumar una segunda empresa a la organización.
- Los costos no se ajustan por inflación. Los precios de referencia y la cotización se cargan a mano.
- Lo que sale directo del lote, sin pasar por un depósito, figura como ingreso recién cuando se factura a ese cultivo. El grano guardado necesita un precio de referencia: sin él no se muestra margen.
- Una cosecha se guarda en un solo depósito por registro, y una orden es de un solo lote. El precio fijado de un contrato no cambia la valorización del grano guardado, que sigue a precio de referencia. La ventana de entrega de un contrato se carga en pantalla; por voz, solo la fecha final. No hay canje por insumos.
- La primera cosecha de un cultivo cargada sin señal muestra el grano recién al sincronizar.
- **El valor del grano guardado y del que come la hacienda está por confirmar con Agustín y su contador** (decisiones 41 y 42).
- El flete de una carga de grano, o de hacienda de varios rodeos, no se reparte solo: se corrige en Costos.
- Una reserva no sigue a la hacienda si cambia de rodeo o categoría: se cierra y se hace de nuevo. Sin las dos pesadas no se calcula desbaste.
- El aviso de hacienda sin agua mira solo las aguadas cargadas con su potrero. Una aguada que sirve a dos potreros figura en uno solo.
- Una cotización cargada sin señal se ve en la lista recién al sincronizar.
- Los días de pasto no suman el crecimiento ni restan lo que se da de alimento en el potrero. Un traslado o una medición sin señal cambian la cuenta recién al sincronizar.
- Al calcar una foto del plano, el trabajo vive en esa pantalla hasta guardar: si se recarga, se pierde. No hay sugerencia automática de bordes, ni se leen PDF ni shapefiles. No se dividen ni unen potreros desde el mapa.
- Los viajes no emiten guías ni DT-e.
- Una reserva o un viaje creado sin señal se ve en la lista recién al sincronizar.
- La rentabilidad por caravana mide engorde entre dos pesadas: usa el costo promedio de su rodeo, no gastos medidos por animal, y no suma compra, venta ni crías. Una caravana que cambió de rodeo entre pesadas queda sin cuenta, y la pantalla lo dice.
- Reproducción y almacenamiento no tienen un origen automático: se asignan corrigiendo el tipo de costo.
- El stock mínimo se avisa en Hoy, en Inventario y por voz; todavía no llega como aviso al teléfono.
- Si los recuentos necesitan aprobación y hay una sola persona que puede darla, lo que ella cuenta queda esperando hasta sumar a otra o cambiar la regla.
- El reporte de uso de insumos se abre hablando, pero el asistente no lo lee.
- Un ritmo mensual que no está en la lista del formulario se define por voz.
- Un traslado a otro campo se registra por pantalla, no por voz.
- Las entregas en rollos o bolsones no tienen kilos, así que ese encierre queda sin consumo ni conversión.
- Un rodeo creado sin señal se usa recién al sincronizar.

## Bloqueos

| Qué                                                     | Hace falta                                |
| ------------------------------------------------------- | ----------------------------------------- |
| Dictado nativo, avisos, cifrado y corte de señal reales | Un teléfono Android o iPhone              |
| Ingreso con contraseña                                  | Proyecto de Supabase                      |
| Archivos en la nube (código escrito, sin comprobar)     | Proyecto de Supabase con un balde privado |
| Avisos por push o correo, envío de reportes             | Cuentas de Apple, Google o correo         |
| Lluvias automáticas                                     | Proveedor de clima                        |
| Fondo satelital                                         | Proveedor de mapas                        |

Hablar ya no depende de contratar un proveedor: transcribe el teléfono o el navegador.

## Próxima tarea

Lo que sigue pendiente y sin bloqueo en `docs/TRACEABILITY.md`.

Para continuar: `pnpm install && pnpm db:setup && pnpm test`. Los pasos para probar en un teléfono están en `docs/QA.md`.
