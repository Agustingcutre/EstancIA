# EstancIA Vision: qué hace y cómo se valida

**Estado: el conteo automático funciona y propone marcas que corrige una persona. Su precisión en campos argentinos no está medida. No hay kilos hasta que una organización junte sus propios pares de medida y balanza.**

## Reglas

- El modelo propone; una persona corrige y confirma. Un conteo no cambia el stock ni crea animales.
- Sin pesadas reales asociadas a imágenes no se muestran kilos: se muestra "no disponible" y cuánto falta.
- Un peso estimado nunca se mezcla con una pesada, ni sirve para vender o facturar.
- La cámara no lee caravanas electrónicas.

## Cómo cuenta

1. Mira un cuadro cada medio segundo y mide cuánto se corrió la imagen.
2. Cuando la cámara avanzó, o cada 2 segundos, parte el cuadro en recortes y busca vacas en cada uno. Prueba varios tamaños de recorte y usa el que mejor las ve.
3. Ubica cada animal sobre el terreno, no sobre la pantalla: el que sale y vuelve a entrar se cuenta una vez.
4. Propone una marca por animal. La persona saca las que sobran y agrega las que faltan.

Todo corre en el navegador (`packages/vision` y `apps/web/lib/count.ts`). El video no sale a terceros. En el contenedor de desarrollo, cada recorte tarda cerca de 1 segundo por hilo, con hasta 4 hilos. No se midió en otra computadora.

**Límites:** mide desplazamiento, no giros ni cambios de altura; cuando pierde la referencia lo avisa y muestra el momento. Animales muy juntos o tapados se pueden contar de menos.

## Cómo se mide al modelo

Cada conteo revisado guarda cuántos animales propuso el modelo y cuántos quedaron. La pantalla muestra esa diferencia con el tamaño de la muestra. Es una medida de uso, no una validación: quien revisa parte de la propuesta y puede no ver un error.

Para validar hacen falta videos de recorridas con el número real contado aparte, en varios rodeos, pelajes, horas y campos.

## Cómo se llega a los kilos

Una persona marca sobre un cuadro una referencia de largo conocido, el largo del animal (de la cruz al nacimiento de la cola) y el ancho de la panza. Si la caravana se pesó en la balanza el mismo día del vuelo, queda un par.

La cuenta relaciona el peso con largo × ancho² y se prueba dejando afuera un día entero por vez, con sus animales. Muestra kilos solo con 30 animales distintos, 3 días y un error medio de hasta 10 %, y solo para tamaños dentro de los ya conocidos. Esos mínimos se eligieron en el desarrollo: son un piso, no una validación externa.

## Datos con licencia ya revisados

| Conjunto                                                      | Qué trae                                                      | Licencia  |
| ------------------------------------------------------------- | ------------------------------------------------------------- | --------- |
| [ICAERUS, abril de 2024](https://zenodo.org/records/11048412) | 1.385 fotos de dron desde arriba, a 60 y 100 m; 4.941 vacas   | CC BY 4.0 |
| [ICAERUS, 2023](https://zenodo.org/records/10245396)          | Unas 1.100 fotos de dron desde arriba, a 30, 60 y 100 m       | CC BY 4.0 |
| [Nueva Zelanda](https://zenodo.org/records/5908869)           | 655 imágenes aéreas de 10 cm por píxel; 29.803 vacas marcadas | CC BY 4.0 |

Son campos de Francia y Nueva Zelanda: sirven para entrenar y para una primera medida, no para afirmar cómo anda en la Argentina. No se encontró un conjunto de peso con licencia clara para uso comercial.

## Evaluación

- Separar entrenamiento y prueba por animal, fecha, rodeo y establecimiento.
- Conteo: error absoluto y relativo por lote, precisión, exhaustividad, IDF1.
- Peso: MAE, RMSE, MAPE, sesgo, error por raza y rango, cobertura del intervalo.
- Informar siempre tamaño de muestra y límites.

Metas de investigación, no promesas: conteo con error de hasta 1 % y peso con MAPE de hasta 5 %, en un protocolo validado.
