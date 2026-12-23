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

## Estados

- **Propuesta:** pendiente → confirmada o cancelada. Vence a los 10 minutos.
- **Campo:** activo → archivado.
- **Carga en el teléfono:** pendiente → aceptada, o rechazada → reintentada o descartada.

## Roles

| Permiso                        | Prop. | Admin. | Encarg. | Recorr. | Vet. | Agrón. | Contrat. | Contador | Lectura |
| ------------------------------ | :---: | :----: | :-----: | :-----: | :--: | :----: | :------: | :------: | :-----: |
| Ver campos                     |   ✓   |   ✓    |    ✓    |    ✓    |  ✓   |   ✓    |    ✓     |    ✓     |    ✓    |
| Archivar campos                |   ✓   |        |         |         |      |        |          |          |         |
| Crear campos, gestionar equipo |   ✓   |   ✓    |         |         |      |        |          |          |         |
| Potreros                       |   ✓   |   ✓    |    ✓    |         |      |   ✓    |          |          |         |
| Depósitos y catálogo           |   ✓   |   ✓    |    ✓    |         |      |        |          |          |         |
| Ver stock                      |   ✓   |   ✓    |    ✓    |    ✓    |  ✓   |   ✓    |          |    ✓     |    ✓    |
| Entradas y salidas             |   ✓   |   ✓    |    ✓    |    ✓    |      |        |          |          |         |
| Corregir                       |   ✓   |   ✓    |    ✓    |         |      |        |          |          |         |
| Ver costos y auditoría         |   ✓   |   ✓    |         |         |      |        |          |    ✓     |         |

Además, cada persona puede quedar limitada a algunos campos.
