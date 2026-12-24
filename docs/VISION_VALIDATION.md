# EstancIA Vision: cómo se va a validar

**Estado: hay misiones, video y conteo hecho por personas. No hay modelo, métricas ni resultados automáticos.** Este documento fija las condiciones para sumarlos.

Cada conteo sobre el video guarda dónde y cuándo se marcó cada animal. Con permiso escrito de quien sea dueño del video, esas marcas pueden servir de referencia para probar un modelo.

## Reglas

- Sin pesadas reales asociadas a imágenes no se muestran kilos: se muestra "no disponible".
- Un conteo no cambia el stock ni crea animales. Propone una diferencia que una persona aprueba.
- Un peso estimado nunca se mezcla con una pesada, ni sirve para vender o facturar.
- La cámara no lee caravanas electrónicas.

## Datos necesarios

| Para      | Hace falta                                                                                              |
| --------- | ------------------------------------------------------------------------------------------------------- |
| Conteo    | Videos de recorridas con el número real contado por personas, en varios rodeos, pelajes, horas y campos |
| Peso      | Imágenes cenitales con escala conocida y la pesada de balanza del mismo animal, el mismo día            |
| Licencias | Permiso escrito para usar cada video en entrenamiento; revisión de código, pesos y datos de terceros    |

## Evaluación

- Separar entrenamiento y prueba por animal, fecha, rodeo y establecimiento.
- Conteo: error absoluto y relativo por lote, precisión, exhaustividad, IDF1.
- Peso: MAE, RMSE, MAPE, sesgo, error por raza y rango, cobertura del intervalo.
- Informar siempre tamaño de muestra y límites.

Metas de investigación, no promesas: conteo con error de hasta 1 % y peso con MAPE de hasta 5 %, en un protocolo validado.
