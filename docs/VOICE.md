# Asistente

```mermaid
flowchart LR
  audio -->|transcripción| texto --> interpreta
  interpreta -->|falta o es ambiguo| pregunta --> texto
  interpreta -->|consulta| respuesta[respuesta con fuente y fecha]
  interpreta -->|operación| propuesta -->|confirma| servicio[servicio de dominio]
  interpreta -->|no corresponde| rechazo[explica y no guarda]
```

La frase dictada se interpreta enseguida; nada se guarda sin confirmar el resumen. Se confirma con el botón o diciendo "sí" o "dale". Con **Manos libres**, la aplicación lee cada respuesta y vuelve a escuchar.

## Quién reconoce la voz

| Dónde    | Quién transcribe                                             | Sin señal                                      | Estado                        |
| -------- | ------------------------------------------------------------ | ---------------------------------------------- | ----------------------------- |
| App      | El sistema del teléfono, con los nombres de cada campo       | Sí, con el idioma instalado (se ofrece en Más) | Programado, falta un teléfono |
| Web      | El navegador. En Chrome el audio pasa por Google, y se avisa | No                                             | Probado con dictado simulado  |
| Respaldo | Proveedor contratado, contrato `/audio/transcriptions`       | No                                             | Bloqueado: clave              |

Orden en la web: proveedor contratado si está configurado, y si no el navegador. En la app: primero el teléfono. Hablar no requiere contratar nada; un proveedor sirve para equipos sin dictado o si las pruebas de campo muestran que entiende mejor.

## Qué hace hoy

- **Hacienda:** crear rodeos, entradas, salidas, traslados, pesadas y su corrección; consultar cabezas, peso, ganancia y preñez.
- **Reproducción:** servicio, inseminación, tacto, sangrado, nacimientos y destete.
- **Sanidad:** registrar aplicaciones con lote y dosis; agendarlas desde un protocolo validado.
- **Calendario:** consultar por período, tipo, persona o atraso y si alcanza el insumo; agendar, repetir ("el 10 de cada mes"), reprogramar, asignar, cancelar y cumplir.
- **Manga:** abrir, registrar animales de a uno ("la 204, 412 kilos, preñada") y cerrar.
- **Lluvias:** registrar y consultar por período.
- **Maquinaria:** altas, estado, lecturas, cambio de medidor, mantenimiento programado y hecho, consultas.
- **Pasto:** "El potrero 7 tiene 1800 kilos de pasto por hectárea, dejamos 800 y comen 10 por día", "¿Cuánto pasto queda en el bajo?", "¿Para cuántos días hay pasto?".
- **Cotizaciones:** "Agro del Sur cotizó la urea a 900 pesos el kilo, puesta en el campo, vale hasta el 30", "¿Quién tiene la urea más barata?". Un pedido sin precio propone el que cotizó ese proveedor.
- **Aguadas e instalaciones:** "Agregá un bebedero en el potrero 7", "El alambrado sur está en el potrero 7", "Se rompió el molino del bajo, hay que arreglarlo mañana", "¿Cómo están las aguadas?", "¿Hay hacienda sin agua?".
- **Ventas:** reservar hacienda o grano con precio y fecha, cerrar una reserva, programar un viaje, registrar cómo llegó, cancelarlo y consultar. Si se vende algo reservado, pregunta si es esa venta.
- **Contratos:** "Vendimos 200 toneladas de soja al acopio, a fijar hasta el 30 de mayo, contrato 77", "Fijé 100 toneladas a 320 dólares", "¿Cuánto falta fijar?".
- **Calidad del grano:** "El camión de ayer dio 14,5 de humedad y 600 kilos de merma", "¿Qué calidad tuvo la soja?". Al liquidar ofrece el precio del contrato y descuenta la merma.
- **Agricultura:** campañas, cultivos, órdenes de labor ("leeme la orden 12"), labores hechas y dónde quedó la cosecha, entregas con carta de porte, pase de grano a alimento, liquidación de los viajes, grano guardado y margen de cada cultivo.
- **Pastoreo y corrales:** ocupación y descanso, días de pastoreo, entregas de alimento, abrir, cerrar y consultar encierres. La fórmula de una ración se carga en pantalla.
- **Compras, ventas y finanzas:** agregar proveedores, pedir, recibir, cargar facturas, pagar, cobrar, registrar gastos, pasar entre cuentas y cargar la cotización; registrar pagos y cobros con cheque o con saldo a favor, anticipos, devoluciones, retenciones, notas de crédito de una factura con un solo concepto, lo que le pasa a un cheque, conciliar un banco cuando coincide y cerrar meses; consultar cheques, saldos a favor, pendientes de conciliar, deudas, saldos, gastos, IVA del mes, costos y resultado. La factura de un pedido o de una salida de hacienda, y la recepción de un producto veterinario, se cargan en pantalla.
- **Costos y rentabilidad:** costo por kilo, cabeza, ternero, hectárea y tonelada; rodeo, actividad y caravana con mejor resultado; cuánto dejó una caravana; precio para un margen; qué aumentó; capital inmovilizado; desvíos, proyección y escenarios ("¿y si la hacienda baja 10 por ciento y el alimento sube 20?"). También carga precios de referencia, presupuesto, centros, repartos, bienes y supuestos de oportunidad, y corrige una imputación. Cada respuesta dice con qué cuenta se hizo y qué falta.
- **Mercado:** "Publicá 40 terneros a 3200 pesos el kilo", "¿Qué ofertas tengo?", "Aceptá la oferta de…". Antes de publicar muestra qué van a ver los demás. Ofertar, contraofertar, reclamar y calificar se hacen en pantalla.
- **Plan:** "¿En qué plan estamos?", "¿Cuándo termina la prueba gratuita?", "Pasanos al plan Ganadería". Cancelar y descargar los datos se hacen en pantalla.
- **Forraje e insumos:** entradas, salidas, saldo, traslados entre depósitos, recuentos y su aprobación, stock mínimo, envases ("tres bidones"), devoluciones a un proveedor y qué falta reponer.

Importar una planilla, validar un protocolo, anular un registro y configurar los cálculos no se hacen por voz: piden revisar datos en pantalla.

## Cuándo no registra

Negaciones, dudas ("no sé si"), planes dichos como hechos, dos operaciones juntas, otro campo, compras que no llegaron y módulos que no existen. Un nombre desconocido se pregunta; no se reemplaza por el parecido.

## Frases obligatorias de la especificación

Probadas contra los datos demo el 23/12/2026.

| Frase                                                                                | Hoy                                                                                                         |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| Agregá 20 rollos… · Pasé 120 novillitos… · Vacunamos 80 vaquillonas… · Tacto de 150… | Completas                                                                                                   |
| Vendimos 40 terneros                                                                 | Registra la salida de hacienda. La factura de venta se carga aparte, desde esa salida                       |
| Corregí la pesada…                                                                   | Completa. Si hay varias pesadas, pregunta cuál                                                              |
| ¿Cuánto llovió…?                                                                     | Completa, con lo cargado a mano                                                                             |
| ¿Cuánto gastamos…?                                                                   | Completa, según lo facturado y los gastos cargados                                                          |
| Cargá el video de dron…                                                              | Anota el vuelo, pregunta qué recorrió si falta y lleva a elegir el archivo. Aclara que no analizó nada      |
| ¿Cuántas cabezas contó el dron…?                                                     | Dice quién contó, cuántas, de qué día, y la diferencia con el stock de ese día                              |
| ¿Cuánto pesan los novillos según el dron?                                            | Kilos estimados con su margen, o cuántos animales medidos y pesados faltan. Nunca los mezcla con la balanza |
| Contamos 118 cabezas en el video del potrero 7                                       | Guarda el conteo en esa misión, sin cambiar el stock                                                        |
| ¿Cuánto pesan según el dron?                                                         | Dice que la estimación de peso todavía no está                                                              |
| ¿Cuándo vence el seguro del tractor? · ¿Qué papeles vencen?                          | Completa, sobre los papeles que el rol puede ver                                                            |
| Guardá la póliza…                                                                    | Lleva a Documentos: el archivo se elige en pantalla y aclara que todavía no guardó nada                     |
| Agregá la subcuenta Lubricantes dentro de Combustible                                | Propone el primer número libre y lo muestra antes de confirmar                                              |
| Hacé un asiento de 50 mil pesos, debe otros gastos, haber saldos iniciales, por…     | Asiento manual; pregunta lo que falte y rechaza cajas y deudas                                              |
| Factura… con percepción de IVA de 6000                                               | Separa la percepción del neto y del IVA                                                                     |
| ¿Cuántas percepciones nos hicieron? ¿Cuál es el saldo de IVA crédito fiscal?         | Lee las facturas y el libro diario                                                                          |
| Quiero importar el plano del campo                                                   | Lleva a Mapa, Importar plano: el archivo o la foto se elige en pantalla                                     |
| Mostrame el informe del mes pasado                                                   | Abre Reportes en ese período. No lo envía solo: falta proveedor                                             |

## Siguiente paso

Medir el dictado con audios de campo. Después, un modelo de lenguaje detrás del mismo contrato para frases más libres: devolvería los mismos comandos, sin cambiar permisos ni confirmación.
