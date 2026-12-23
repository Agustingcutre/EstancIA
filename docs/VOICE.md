# Asistente

```mermaid
flowchart LR
  audio -->|transcripción| texto --> interpreta
  interpreta -->|falta o es ambiguo| pregunta --> texto
  interpreta -->|consulta| respuesta[respuesta con fuente y fecha]
  interpreta -->|operación| propuesta -->|confirma| servicio[servicio de dominio]
  interpreta -->|no corresponde| rechazo[explica y no guarda]
```

La transcripción se muestra editable antes de enviarla. El resumen siempre dice cantidad, forraje, depósito y fecha.

## Qué hace hoy

Entradas, salidas y saldo de forraje en el campo elegido. Entiende cifras y números hablados, "ayer", "el lunes", "15/12", peso por rollo y aclaraciones en varios pasos.

## Cuándo no registra

Negaciones, dudas ("no sé si"), planes ("hay que", "mañana"), dos operaciones juntas, otro campo, compras que no llegaron y temas de otros módulos. Un forraje o depósito desconocido se pregunta; no se reemplaza por el parecido.

## Frases obligatorias de la especificación

| Frase                                                                                                                 | Hoy                                                      |
| --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Agregá 20 rollos de alfalfa al galpón norte                                                                           | Completa                                                 |
| Pasé 120 novillitos… · Vacunamos 80 vaquillonas… · Tacto de 150… · Vendimos 40 terneros · ¿Cuánto gastamos en recría? | Responde que todavía no maneja ese tema y no guarda nada |
| ¿Cuánto llovió en mayo…? · Corregí la pesada… · Cargá el video de dron… · ¿Cuántas cabezas contó el dron…?            | Igual                                                    |

## Dictado

El circuito está programado contra el contrato habitual `/audio/transcriptions` y probado con un servidor simulado. **No se probó con un proveedor ni con audios reales.** Se activa con `STT_URL`, `STT_API_KEY` y `STT_MODEL`. Sin ellos, la aplicación dice que está pendiente.

Leer respuestas en voz alta usa la voz del navegador. En la app móvil falta.

## Siguiente paso

Sumar un intérprete con modelo de lenguaje que cumpla el contrato `Interpreter`. Devuelve los mismos comandos tipados, así que no cambia permisos, confirmación ni registro. Las frases de `packages/assistant/test` son su primera vara.
