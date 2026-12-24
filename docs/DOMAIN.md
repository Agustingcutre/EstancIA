# Dominio

## Glosario

| Término                                           | Significado en EstancIA                                            |
| ------------------------------------------------- | ------------------------------------------------------------------ |
| Organización                                      | Quien contrata. Límite de aislamiento: nada cruza de una a otra    |
| Empresa                                           | Razón social dentro de la organización                             |
| Campo                                             | Establecimiento, con su huso horario                               |
| Potrero                                           | Parte de un campo. Sin contorno, su superficie es desconocida      |
| Depósito                                          | Lugar donde hay stock: galpón, tinglado, silo                      |
| Artículo                                          | Algo que se guarda o consume, con un tipo y una unidad             |
| Forraje                                           | Tipo de artículo: rollos, fardos, bolsones o kilos                 |
| Movimiento                                        | Entrada, salida o corrección. Es inmutable                         |
| Saldo                                             | Suma de los movimientos de un artículo en un depósito              |
| Comando                                           | Pedido de cambio con identificador único                           |
| Evento                                            | Hecho registrado: qué pasó, quién, cuándo y por qué canal          |
| Propuesta                                         | Lo que el asistente entendió y espera confirmación                 |
| Lote de hacienda / lote agrícola / lote de insumo | Tres conceptos distintos que nunca comparten entidad (fases 2 y 4) |

## Entidades implementadas

```mermaid
erDiagram
  ORGANIZATION ||--o{ COMPANY : tiene
  ORGANIZATION ||--o{ MEMBERSHIP : ""
  APP_USER ||--o{ MEMBERSHIP : "rol y campos"
  COMPANY ||--o{ FARM : explota
  FARM ||--o{ PADDOCK : ""
  FARM ||--o{ WAREHOUSE : ""
  ORGANIZATION ||--o{ ITEM : catálogo
  WAREHOUSE ||--o{ STOCK_MOVEMENT : ""
  ITEM ||--o{ STOCK_MOVEMENT : ""
  STOCK_MOVEMENT |o--o| STOCK_MOVEMENT : corrige
  STOCK_MOVEMENT }o--|| DOMAIN_EVENT : "nace de"
  WAREHOUSE ||--o{ STOCK_BALANCE : "saldo derivado"
  PROPOSAL ||--o| COMMAND : "al confirmar"
  DOMAIN_EVENT ||--|| OUTBOX : ""
  FARM ||--o{ RAIN_RECORD : ""
  FARM ||--o{ MACHINE : ""
  MACHINE ||--o{ MACHINE_READING : "horas o km"
  MACHINE ||--o{ MACHINE_PLAN : mantenimiento
  MACHINE ||--o{ MACHINE_SERVICE : ""
  CAMPAIGN ||--o{ CROP : ""
  PADDOCK ||--o{ CROP : "un cultivo por lote y ciclo"
  CROP ||--o{ WORK_PLAN : ""
  CROP ||--o{ FARM_WORK : ""
  PARTNER ||--o{ PURCHASE_ORDER : ""
  PURCHASE_ORDER ||--o{ ORDER_LINE : ""
  ORDER_LINE ||--o{ STOCK_MOVEMENT : "se recibe en"
  PARTNER ||--o{ BILL : "compra o venta"
  BILL ||--o{ PAYMENT : ""
  ACCOUNT ||--o{ PAYMENT : "caja o banco"
  DOMAIN_EVENT ||--o{ JOURNAL_ENTRY : asienta
  COST_CENTER |o--o{ COST_CENTER : contiene
  COST_CENTER |o--o{ COST_UNIT : "agrupa rodeo, cultivo o máquina"
  FARM ||--o{ COST_RULE : "reparte lo compartido"
  FARM ||--o{ COST_CORRECTION : "cambia una imputación"
  ORGANIZATION ||--o{ REFERENCE_PRICE : "valúa existencias"
  FARM ||--o{ OPPORTUNITY_COST : supuestos
  FARM ||--o{ ASSET : amortiza
  ASSET ||--o| ASSET_RETIREMENT : "se da de baja"
  FARM ||--o{ BUDGET_LINE : "por mes y tipo"
```

## Invariantes

1. El saldo es igual a la suma de movimientos y nunca es negativo.
2. Un movimiento de forraje solo puede apuntar a un artículo de tipo forraje, con la unidad de ese artículo.
3. Rollos, fardos y bolsones se cuentan enteros.
4. Una corrección apunta a un movimiento, una sola vez, y no se corrige a sí misma.
5. No se anula una entrada cuyo stock ya se usó.
6. La fecha no puede ser futura en el huso del campo.
7. Un campo archivado no admite cambios, y archivarlo exige propietario, nombre exacto y motivo.
8. Siempre queda un propietario activo con acceso a todos los campos.

Conocido y aceptado: una salida con fecha anterior a la entrada se permite si el saldo actual alcanza, porque en el campo se carga tarde y desordenado.

### Hacienda, sanidad y calendario

9. Las cabezas se cuentan por rodeo, potrero y categoría. Un traslado no crea ni pierde animales y ningún grupo queda en negativo.
10. Una caravana identifica a un animal ya contado; no suma cabezas. En una salida de grupo sin elegir la caravana, las caravanas pueden diferir de las cabezas hasta corregirlo.
11. Solo un veterinario valida un protocolo. Uno validado no se edita: se da de baja y se carga otro.
12. Las fechas sanitarias, los refuerzos y los retiros salen únicamente de protocolos validados. Una aplicación sin protocolo no informa retiro, y eso se dice.
13. No se aplica un lote vencido ni más de lo que hay.
14. Una venta dentro del período de retiro se frena hasta que alguien confirme que lo revisó.
15. Vacunar, tactar, destetar o servir cierra la tarea al registrarse; no se marca a mano.
16. Anular un registro revierte todos sus efectos, con autor y motivo.

### Manga, lluvias, maquinaria y agricultura

17. Cada animal queda registrado al pasar por la manga, una vez por sesión. Una pasada mal cargada se anula.
18. Una caravana desconocida se registra igual y queda "sin identificar" hasta asociarla a un animal contado.
19. Dos lluvias del mismo día y lugar exigen confirmar que se suman.
20. Una lectura de máquina no puede ser menor que la anterior. Si se cambió el medidor se registra el cambio: el uso total sigue sumando y los mantenimientos no se corren.
21. Registrar una labor descuenta sus insumos en la misma operación; anularla los devuelve. Una siembra con cosecha no se anula.
22. Forraje, producto veterinario e insumo tienen servicios separados: ninguno acepta un artículo de otro tipo.
23. EstancIA no recomienda productos ni dosis agrícolas: las indica quien planifica.

Cotizaciones:

- Una cotización no es un pedido: no mueve stock ni genera deuda. El pedido puede decir de cuál salió, y entonces es del mismo proveedor, artículo y moneda.
- Se compara la última de cada proveedor. Una vencida no compite. Lo que el proveedor no aclaró se muestra como no aclarado.
- Con un pedido hecho no se anula: primero se anula el pedido.

Aguadas, alambrados e instalaciones:

- Tienen un potrero de su mismo campo; una máquina no, porque se mueve.
- Al marcar algo fuera de servicio se puede poner para cuándo arreglarlo. Esa tarea se cierra sola cuando vuelve a andar y se cancela si se da de baja; a mano no se puede dar por hecha.
- Si en un potrero con hacienda no anda ninguna de sus aguadas, Hoy lo avisa primero.

El grano:

- Una cosecha dice cuánto se guardó y en qué depósito del campo. Nunca más de lo cosechado. Lo demás salió directo del lote.
- El grano solo entra por una cosecha y solo sale por una entrega o un pase a alimento. No se compra, no se devuelve y un forraje no lo ofrece.
- Un viaje entregado se liquida una sola vez, con la factura de quien lo recibió. Mientras esté liquidado no se anula.
- Una cosecha no se anula si su grano ya salió.
- Lo hecho se compara con lo pedido en la orden, en proporción a las hectáreas trabajadas.

### Pastoreo y corrales

Cada asiento lleva la cuenta del sistema y, si la hay, una subcuenta propia de esa misma cuenta. La base impide mezclarlas. Las percepciones se guardan por impuesto y provincia, y una nota de crédito no devuelve más de lo percibido.

Un plano se importa en un solo hecho: crea potreros o les cambia el contorno, y la superficie la calcula la base. Los contornos que se cruzan se rechazan con su nombre.

El pasto disponible sale de la última medición del potrero: lo medido menos lo que se quiere dejar, por la superficie, menos lo que comió la hacienda presente cada día desde entonces. Si falta un dato se nombra cuál; nunca se supone.

24. Ocupación y descanso se cuentan desde los movimientos en pie; no se cargan a mano. Los días de pastoreo y descanso los define el establecimiento.
25. Una ración lleva solo alimentos en kilos, suma 100 % y dice quién la formuló. EstancIA no propone dietas.
26. Una entrega descuenta todos sus ingredientes o ninguno, y exige hacienda en el lugar ese día.
27. Los días-animal dejan de contar cuando un animal muere o sale. La conversión usa materia seca si todas las entregas la tienen; si falta un kilo, no se calcula.
28. Hay un solo encierre abierto por corral. Se anula primero el cierre y después la apertura.

### Compras, ventas y finanzas

29. Pedir, recibir, facturar y pagar son cuatro hechos. Pedir no suma stock ni deuda; recibir suma stock; facturar genera deuda; pagar baja la deuda y no toca el stock.
30. No se recibe más de lo pedido ni se paga más de lo que se debe.
31. Todo asiento cierra en cero en cada moneda. Se anula con el asiento inverso, y una factura con pagos exige anularlos antes.
32. Una caja no queda en negativo; un banco puede.
33. Pesos y dólares no se suman. Se convierten solo con una cotización cargada, que dice su fecha y su origen; sin ella el costo se muestra parcial.
34. Una entrada sin precio no vale cero: el costo queda parcial y se avisa.
35. La alícuota de IVA la elige la persona; nunca viene puesta.
36. EstancIA registra comprobantes. No emite facturas ante ARCA, no mueve dinero y no consulta bancos. El resultado del período no incluye el cambio de existencias, así que no se presenta como ganancia contable.

### IVA

La posición de un mes es el IVA de las ventas menos el de las compras, por fecha de factura, por empresa y por moneda. El redondeo es por renglón, igual que en cada factura. No es la declaración jurada: no cuenta saldos anteriores, retenciones, percepciones ni prorrateos, y un gasto sin factura no da crédito.

**Cómo se cancela una factura.** Con dinero, un cheque, un saldo a favor o una nota de crédito, más las retenciones. Nunca por más de lo que se debe.

- **Nota de crédito:** corrige renglones de una factura, hasta su neto. Lo que supera la deuda queda como saldo a favor. Acreditar entero un renglón de pedido, o una venta de hacienda, permite volver a facturarlo.
- **Anticipo:** entra o sale dinero sin factura. No es gasto ni ingreso. Se aplica de a partes y lo que sobra se devuelve.
- **Cheque propio:** cancela al entregarlo; el banco baja al debitarse. **De terceros:** queda en cartera hasta depositarlo o entregarlo entero. No se acredita antes de su fecha. Al rechazarse vuelven las deudas de quien lo dio y de quien lo recibió. Cada uno pone su fecha en el calendario, sin importe.
- **Retención:** la que hacemos queda por depositar; la que nos hacen, como crédito. No se calculan: se cargan. Depositarlas no es un gasto nuevo.
- **Conciliación:** se marcan los movimientos que figuran en el extracto y se guarda solo si da igual al centavo. Lo conciliado no se anula sin anular antes la conciliación.
- **Cierre:** hasta un mes ya terminado. Cierra los asientos; no frena los registros de hacienda, insumos ni las imputaciones de costos.

### Depósitos

37. Un traslado saca de un depósito y suma en otro en un solo hecho; la base exige que cierre en cero. Se anula entero, y entre campos hace falta acceso a los dos.
38. Un recuento ajusta el saldo a lo contado, con motivo si hay diferencia. Si el saldo cambió mientras se contaba, no se aplica. Si lo registra quien no puede corregir el stock, o la diferencia supera el porcentaje que fijó la organización, queda esperando: lo aprueba o rechaza otra persona, nunca quien contó.
39. El stock mínimo es por artículo y por campo, suma todos sus depósitos y no cuenta lotes vencidos.
40. Un traslado no cambia el costo; lo que sobra en un recuento entra al costo vigente.

### Costos y rentabilidad

41. Un hecho genera una sola imputación. Comprar un insumo no es costo: lo es usarlo, al promedio ponderado. Si dos registros parecen el mismo gasto se avisa, y decide la persona.
42. Las tablas de costos solo se agregan. Vale lo último que sigue en pie; anular vuelve a lo anterior.
43. Lo que no tiene precio o cotización no vale cero: se cuenta como faltante y el total se muestra parcial.
44. El costo de una máquina va a los cultivos según las hectáreas que trabajó en el período. Sin labores, sigue la regla de reparto.
45. Lo compartido se reparte solo si hay una regla: primero la del centro, después la del tipo de costo y al final la general. Entre rodeos, por días-animal; entre cultivos, por hectáreas. Lo que no se puede repartir queda a la vista.
46. La regla general no parte lo que es de una sola actividad: alimento, sanidad, reproducción y pasturas van a ganadería; semillas, agroquímicos y cosecha, a agricultura. Una regla propia del tipo de costo sí manda.
47. El costo de oportunidad nunca se suma a los costos. Un precio de referencia valúa, no registra una venta.
48. El presupuesto se compara solo en los meses y campos que lo tienen. Se avisa si el gasto lo supera en más del 10 %, o si la venta queda más del 10 % abajo.

| Indicador                  | Fórmula                                                                                                                             |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Kilos producidos           | Existencia final menos inicial, más salidas, menos entradas, según pesadas. Sin pesadas, no hay                                     |
| Costo por kilo             | Costo del rodeo dividido kilos producidos                                                                                           |
| Costo por cabeza y año     | Costo dividido días-animal, por 365                                                                                                 |
| Por ternero                | Costo del rodeo dividido nacidos, o destetados                                                                                      |
| Resultado de un rodeo      | Ventas, menos compras y pases recibidos, más cambio de existencias a precio de hoy, menos costos                                    |
| Ingreso de un cultivo      | Ventas, más grano pasado a alimento, más cambio de lo guardado y lo entregado sin liquidar, a precio de referencia                  |
| Resultado de una caravana  | Kilos ganados entre su primera y su última pesada del período a precio de hoy, menos el costo por día-animal de su rodeo, mes a mes |
| Margen bruto de un cultivo | Ingreso menos costos variables                                                                                                      |
| Margen neto de un cultivo  | Ingreso menos todos sus costos                                                                                                      |
| Precio para un margen      | Costo por kilo o tonelada dividido (1 − margen)                                                                                     |
| Amortización               | (Valor − valor final) dividido meses de vida, desde el mes siguiente a la compra                                                    |
| Capital inmovilizado       | Hacienda a precio de referencia, insumos al costo y bienes sin amortizar                                                            |
| Proyección                 | Presupuesto donde existe; en lo demás, promedio de los últimos 6 meses completos, sin inflación                                     |

## De dónde salen las fechas del calendario

| Fecha                                         | Origen                                                                                           |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Vacunación, desparasitación, refuerzo, retiro | Protocolo validado más la aplicación registrada                                                  |
| Tacto, parición, destete                      | Servicio, tacto y nacimientos, con los días configurados. Son estimadas                          |
| Vencimiento de productos                      | Lote cargado en el inventario                                                                    |
| Mantenimiento de máquinas                     | Plan por uso, por días o lo que llegue antes. Por uso es estimada y sale de las lecturas reales  |
| Labores agrícolas                             | Labor planificada sobre un cultivo                                                               |
| Rotación de potreros                          | Día de entrada de la hacienda más los días de pastoreo definidos. Se cumple al vaciar el potrero |
| Pagos y cobros                                | Vencimiento de la factura. Se cumple al quedar saldada                                           |
| Pesadas, dron, vencimientos administrativos   | Las agenda una persona, con repetición opcional                                                  |

Registrar un vuelo cumple su control con dron y, si se repite, agenda el próximo.

## Misiones de dron

- **Misión:** un vuelo con fecha, lugar (potrero, rodeo o todo el campo) y objetivo. Tiene videos y conteos.
- **Video:** viaja en partes de 8 MB, cada una con su huella. Queda listo cuando están todas. Borrarlo libera el espacio; el conteo queda.
- **Conteo:** lo hace una persona, sobre el video (una marca por animal, con momento y posición) o en el terreno. Vale el último; anularlo devuelve el anterior.
- **Diferencia:** contadas menos las cabezas que había en ese lugar al terminar el día del vuelo. Sale de los movimientos cada vez que se mira: no se guarda y nunca cambia el stock.

## Mercado y fletes

- **Perfil:** nombre, zona, rol y código con que otras organizaciones ven a una. Sin perfil no se entra. Lo usa quien puede vender y tiene acceso a todos los campos.
- **Publicación:** vendo, busco comprar, necesito flete u ofrezco transporte (con un camión cargado). Tiene fecha de cierre. Puede ser privada, para un solo código.
- **Oferta:** una negociación es una fila de ofertas entre dos partes, con una sola pendiente. Contraofertar reemplaza la anterior. Acepta quien la recibió.
- **Acuerdo:** uno por publicación. Se cumple cuando confirman los dos; un reclamo lo frena hasta que lo retira quien lo abrió o se cancela.
- **Calificación:** solo sobre un acuerdo cumplido. Se denuncia igual que una publicación; retirar una u otra lo decide un moderador.

## Planes

- **Plan:** qué contrató la organización, aparte de los permisos de cada persona. Ganadería no incluye campañas, labores ni granos. Topes y precios viven en la base.
- **Prueba:** dos meses desde que se crea la organización, con todo abierto.
- **Tope de personas:** cuentan las activas y las invitaciones sin usar.
- **Copia de los datos:** una planilla por tema, en un archivo comprimido. No depende del plan.

## Estados

- **Propuesta:** pendiente → confirmada o cancelada. Vence a los 10 minutos.
- **Campo:** activo → archivado.
- **Carga en el teléfono:** pendiente → aceptada, o rechazada → reintentada o descartada.

## Roles

| Permiso                                      | Prop. | Admin. | Encarg. | Recorr. | Vet. | Agrón. | Contrat. | Contador | Lectura |
| -------------------------------------------- | :---: | :----: | :-----: | :-----: | :--: | :----: | :------: | :------: | :-----: |
| Ver campos                                   |   ✓   |   ✓    |    ✓    |    ✓    |  ✓   |   ✓    |    ✓     |    ✓     |    ✓    |
| Archivar campos                              |   ✓   |        |         |         |      |        |          |          |         |
| Crear campos, gestionar equipo               |   ✓   |   ✓    |         |         |      |        |          |          |         |
| Potreros                                     |   ✓   |   ✓    |    ✓    |         |      |   ✓    |          |          |         |
| Depósitos, catálogo y mínimos                |   ✓   |   ✓    |    ✓    |         |      |        |          |          |         |
| Ver stock                                    |   ✓   |   ✓    |    ✓    |    ✓    |  ✓   |   ✓    |          |    ✓     |    ✓    |
| Entradas, salidas y traslados de stock       |   ✓   |   ✓    |    ✓    |    ✓    |      |        |          |          |         |
| Contar un depósito                           |   ✓   |   ✓    |    ✓    |    ✓    |      |        |          |          |         |
| Corregir stock, devolver y aprobar recuentos |   ✓   |   ✓    |    ✓    |         |      |        |          |          |         |
| Ver costos y auditoría                       |   ✓   |   ✓    |         |         |      |        |          |    ✓     |         |
| Ver hacienda y sanidad                       |   ✓   |   ✓    |    ✓    |    ✓    |  ✓   |   ✓    |          |    ✓     |    ✓    |
| Rodeos                                       |   ✓   |   ✓    |    ✓    |         |      |        |          |          |         |
| Entradas, salidas y nacimientos              |   ✓   |   ✓    |    ✓    |    ✓    |      |        |          |          |         |
| Trasladar                                    |   ✓   |   ✓    |    ✓    |    ✓    |      |        |          |          |         |
| Pesar                                        |   ✓   |   ✓    |    ✓    |    ✓    |  ✓   |        |          |          |         |
| Servicio, tacto y sangrado                   |   ✓   |   ✓    |    ✓    |    ✓    |  ✓   |        |          |          |         |
| Aplicar productos                            |   ✓   |   ✓    |    ✓    |    ✓    |  ✓   |        |          |          |         |
| Cargar protocolos                            |   ✓   |   ✓    |    ✓    |         |  ✓   |        |          |          |         |
| Validar protocolos                           |       |        |         |         |  ✓   |        |          |          |         |
| Ver calendario                               |   ✓   |   ✓    |    ✓    |    ✓    |  ✓   |   ✓    |    ✓     |    ✓     |    ✓    |
| Agendar y asignar                            |   ✓   |   ✓    |    ✓    |         |  ✓   |   ✓    |          |    ✓     |         |
| Cumplir tareas                               |   ✓   |   ✓    |    ✓    |    ✓    |  ✓   |   ✓    |    ✓     |          |         |
| Configurar cálculos                          |   ✓   |   ✓    |    ✓    |         |  ✓   |        |          |          |         |
| Anular registros                             |   ✓   |   ✓    |    ✓    |         |  ✓   |   ✓    |          |    ✓     |         |
| Proveedores y compradores                    |   ✓   |   ✓    |    ✓    |         |      |        |          |    ✓     |         |
| Reservas de venta y viajes                   |   ✓   |   ✓    |    ✓    |         |      |        |          |          |         |
| Pedidos y recepción                          |   ✓   |   ✓    |    ✓    |         |      |        |          |          |         |
| Guardar papeles                              |   ✓   |   ✓    |    ✓    |    ✓    |  ✓   |   ✓    |          |    ✓     |         |
| Ver y cargar finanzas                        |   ✓   |   ✓    |         |         |      |        |          |    ✓     |         |

Además, cada persona puede quedar limitada a algunos campos. En ese caso no ve finanzas, y los importes no aparecen en la historia ni en la auditoría. Anular exige también el permiso del módulo que cargó el registro.

## Reservas y viajes

- Reservar no mueve existencias ni genera plata. La hacienda se reserva sobre lo que hay; el grano, también antes de cosecharlo.
- Una salida puede cumplir una reserva, ir en un viaje o las dos cosas. Si se lleva lo prometido a otro, se frena hasta confirmarlo.
- Un viaje pasa de por cargar a en camino con su primera carga, y a llegado con su recepción. Lleva hacienda o grano, no los dos.
- El desbaste sale de las dos pesadas; la merma del grano, de lo entregado contra lo recibido. No cambia lo que salió.
- Se anula de atrás para adelante: llegada, carga, viaje, reserva.
- Un contrato de grano es una reserva con número, ventana de entrega y precio acordado o a fijar. Se puede hacer sobre un cultivo que nunca se cosechó.
- Fijar pone precio a una parte, siempre en la misma moneda, y nunca a más kilos que los del contrato. Si se cierra antes, se puede fijar solo lo que ya salió.
- Un análisis es de una entrega o de una muestra del depósito. Vale el último. Su merma no toca el stock: descuenta los kilos que se liquidan.
- La rebaja o bonificación se avisa al liquidar; el precio lo escribe quien carga la factura.

## Documentos y reportes

- Un papel tiene un tipo, y el tipo decide quién lo ve. Facturas, contratos e impuestos, y todo lo adjunto a una factura, exigen finanzas de toda la organización.
- Puede adjuntarse a un rodeo, animal, máquina, cultivo o factura del mismo campo. Si vence, crea una tarea en el calendario. Anularlo saca las dos cosas; el archivo se conserva.
- Un reporte es una lectura por meses enteros: no guarda nada, no cuenta lo anulado y trae solo las partes que el rol ve en pantalla.
