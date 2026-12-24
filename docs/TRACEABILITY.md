# Matriz de trazabilidad

Estados: **pendiente**, **iniciado**, **implementado** (código sin prueba automática suficiente), **probado** (pruebas automáticas), **validado** (en un campo o dispositivo real), **bloqueado** (depende de algo externo). Hoy no hay nada validado.

## Fase 1

| Requisito                                   | Entidad               | API o herramienta de voz | Pantalla               | Prueba                                 | Estado                                                            |
| ------------------------------------------- | --------------------- | ------------------------ | ---------------------- | -------------------------------------- | ----------------------------------------------------------------- |
| Multiempresa y aislamiento                  | Organization, Company | todas                    | Empezar                | `platform.test.ts`                     | probado                                                           |
| Roles, alcance por campo, revocación        | Membership            | `members`, `invitations` | Equipo                 | `platform.test.ts`, `web.spec.ts`      | probado                                                           |
| Ingreso con contraseña y MFA                | AppUser               | token Supabase           | Ingresar               |                                        | bloqueado: cuenta                                                 |
| Campos y archivo excepcional                | Farm                  | `farms`                  | Hoy, Equipo            | `platform.test.ts`                     | probado                                                           |
| Potreros: dibujo, GeoJSON, superficie       | Paddock               | `paddocks`               | Mapa                   | `platform.test.ts`, `web.spec.ts`      | probado                                                           |
| Importar plano por foto, KML/KMZ, exportar  | Paddock               |                          |                        |                                        | pendiente                                                         |
| Imagen satelital                            |                       |                          | Mapa                   |                                        | bloqueado: proveedor                                              |
| Catálogo tipado                             | Item                  | `items`                  | Inventario             | `stock.test.ts`, `domain.test.ts`      | probado                                                           |
| Rollos: entrada, salida, corrección         | StockMovement         | `commands`, asistente    | Inventario, app        | `stock.test.ts`, `web.spec.ts`         | probado                                                           |
| Auditoría inmutable                         | DomainEvent           | `audit`                  | Auditoría              | `platform.test.ts`                     | probado                                                           |
| Outbox y procesos asíncronos                | Outbox                |                          |                        |                                        | iniciado: se escribe, nadie la consume                            |
| Asistente por texto                         | Proposal              | `assistant/messages`     | Asistente              | `interpret.test.ts`, `web.spec.ts`     | probado                                                           |
| Dictado en la web                           |                       | navegador                | Asistente              | `web.spec.ts` con dictado simulado     | probado sin audio real                                            |
| Dictado nativo en la app, con y sin señal   |                       | teléfono                 | Asistente, Más         | compila                                | bloqueado: teléfono                                               |
| Transcripción por proveedor (respaldo)      |                       | `assistant/audio`        | Asistente              | `stock.test.ts` con servidor simulado  | bloqueado: proveedor                                              |
| App sin conexión                            | cola local            | `sync`, `commands`       | App                    | `offline.test.ts`, `app-movil.spec.ts` | probado en navegador                                              |
| App en Android y iPhone, cifrado, micrófono |                       |                          | App                    | compila                                | bloqueado: teléfono                                               |
| Archivos privados                           | Document              | `files`, `documents`     | Documentos (web y app) | `documents.test.ts`                    | probado con carpeta local; Supabase Storage: bloqueado por cuenta |
| Sistema de diseño                           |                       |                          | todas                  | `design.test.ts`, revisión visual      | probado: contraste                                                |
| Accesibilidad AA                            |                       |                          | todas                  |                                        | iniciado: falta auditoría                                         |

## Fase 2: hacienda, sanidad y calendario

| Requisito                                                | Entidad              | Comando o herramienta de voz      | Pantalla            | Prueba                                                  | Estado              |
| -------------------------------------------------------- | -------------------- | --------------------------------- | ------------------- | ------------------------------------------------------- | ------------------- |
| Rodeos, entradas, salidas, traslados, categorías         | Herd, CattleMovement | `herd.create`, `cattle.*`         | Hacienda            | `livestock.test.ts`, `web.spec.ts`, `app-movil.spec.ts` | probado             |
| Caravana visual y EID a mano                             | Animal               | `animal.identify` (formulario)    | Hacienda            | `livestock.test.ts`                                     | probado             |
| Pesadas, corrección, ganancia diaria                     | Weight               | `weight.*`                        | Hacienda            | `livestock.test.ts`, `tools.test.ts`                    | probado             |
| Servicio, tacto, sangrado, pérdida, nacimientos, destete | ReproEvent           | `repro.*`                         | Hacienda            | `livestock.test.ts`                                     | probado             |
| Protocolos validados por veterinario                     | Protocol             | `protocol.*` (formulario)         | Sanidad             | `livestock.test.ts`                                     | probado             |
| Aplicaciones con lote, vencimiento y retiro              | HealthEvent, Batch   | `health.apply`, `vet.receive`     | Sanidad, Inventario | `livestock.test.ts`                                     | probado             |
| Calendario alimentado por los módulos                    | Task                 | `task.*`, `health.plan`, consulta | Calendario, Hoy     | `livestock.test.ts`, `web.spec.ts`                      | probado             |
| Responsables, atrasos, insumos, anticipación             | Task                 | `task.update`, consulta           | Calendario          | `livestock.test.ts`, `tools.test.ts`                    | probado             |
| Avisos en la web                                         | Notification         | `notifications`                   | Campana             | `livestock.test.ts`                                     | probado             |
| Avisos en el teléfono                                    |                      |                                   | Calendario          | `project.test.ts`                                       | bloqueado: teléfono |
| Avisos por push o correo                                 | Outbox               |                                   |                     |                                                         | bloqueado: cuentas  |
| Anular un registro completo                              | DomainEvent          | `record.reverse` (formulario)     | Historia            | `livestock.test.ts`                                     | probado             |

## Fases 2 y 4: importador, manga, lluvias, maquinaria y labores

| Requisito                                               | Entidad                     | Comando o herramienta de voz                               | Pantalla             | Prueba                                                                  | Estado               |
| ------------------------------------------------------- | --------------------------- | ---------------------------------------------------------- | -------------------- | ----------------------------------------------------------------------- | -------------------- |
| Importar hacienda y pesadas por CSV o XLSX              | Animal, Weighing            | importación (formulario)                                   | Importar planilla    | `campo.spec.ts`                                                         | probado              |
| Sesión de manga: pesar, tactar, apartar                 | ChuteSession                | `chute.*`                                                  | Manga                | `campo.spec.ts`, `app-movil.spec.ts`                                    | probado              |
| Lluvias manuales                                        | RainRecord                  | `rain.*`                                                   | Lluvias              | `farming.test.ts`, `campo.spec.ts`                                      | probado              |
| Lluvias automáticas                                     |                             |                                                            |                      |                                                                         | bloqueado: proveedor |
| Máquinas, lecturas, combustible, mantenimiento          | Machine                     | `machine.*`                                                | Maquinaria           | `farming.test.ts`, `field.test.ts`, `campo.spec.ts`                     | probado              |
| Campañas, cultivos y labores                            | Campaign, Crop, FarmWork    | `campaign.create`, `crop.*`, `work.*`                      | Agricultura          | `farming.test.ts`, `field.test.ts`, `campo.spec.ts`                     | probado              |
| Combustible, repuestos e insumos agrícolas              | StockMovement               | `supply.*`                                                 | Inventario           | `farming.test.ts`, `field.test.ts`                                      | probado              |
| Traslados, recuento y stock mínimo                      | StockMovement, StockMinimum | `stock.transfer`, `stock.count`, `stock.minimum`, consulta | Inventario, Hoy, app | `storage.test.ts` (API y voz), `campo.spec.ts`, `app-movil.spec.ts`     | probado              |
| Pastoreo rotativo: ocupación, descanso, carga, rotación | Paddock, Task               | `paddock.configure`, `paddock.query`                       | Pastoreo y corrales  | `grazing.test.ts`, `pens.test.ts`, `campo.spec.ts`, `app-movil.spec.ts` | probado              |
| Raciones, entregas y consumo                            | Ration, Feeding             | `ration.create` (formulario), `feed.*`                     | Pastoreo y corrales  | `grazing.test.ts`, `pens.test.ts`, `campo.spec.ts`                      | probado              |
| Encierres: días, ganancia y conversión                  | PenLot                      | `pen.open`, `pen.close`                                    | Pastoreo y corrales  | `grazing.test.ts`, `pens.test.ts`                                       | probado              |

## Fases 4 y 5: compras, ventas y finanzas

| Requisito                                     | Entidad            | Comando o herramienta de voz                                    | Pantalla                        | Prueba                                                   | Estado                                                                                 |
| --------------------------------------------- | ------------------ | --------------------------------------------------------------- | ------------------------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Proveedores y compradores                     | Partner            | `partner.create`                                                | Compras y ventas                | `finance.test.ts`, `campo.spec.ts`                       | probado                                                                                |
| Cotizaciones de proveedores (5.7)             | PurchaseQuote      | `purchase.quote`, `purchase.order`                              | Compras y ventas, Pedidos (app) | `quotes.test.ts`, `campo.spec.ts`, `app-movil.spec.ts`   | probado                                                                                |
| Pedido, recepción parcial y cierre            | PurchaseOrder      | `purchase.*`                                                    | Compras y ventas, app           | `finance.test.ts`, `money.test.ts`, `campo.spec.ts`      | probado                                                                                |
| Facturas de compra y venta                    | Bill               | `bill.record`                                                   | Compras y ventas                | `finance.test.ts`, `money.test.ts`, `campo.spec.ts`      | probado                                                                                |
| Pagos, cobros y vencimientos en el calendario | Payment, Task      | `payment.record`, consulta                                      | Finanzas, Calendario            | `finance.test.ts`, `campo.spec.ts`, `app-movil.spec.ts`  | probado                                                                                |
| Cajas, bancos, gastos y pases                 | Account            | `account.open` (formulario), `expense.record`, `money.transfer` | Finanzas                        | `finance.test.ts`, `app-movil.spec.ts`                   | probado                                                                                |
| Libro diario por partida doble                | JournalEntry       | `journal`                                                       | Finanzas, CSV                   | `finance.test.ts`, `campo.spec.ts`                       | probado                                                                                |
| Costo por cultivo, encierre e insumo          | derivado           | consulta                                                        | Finanzas                        | `finance.test.ts`                                        | probado; método por confirmar con el contador                                          |
| Cotización del dólar                          | FxRate             | `fx.record`                                                     | Finanzas                        | `finance.test.ts`                                        | probado, manual                                                                        |
| Notas de crédito                              | CreditNote         | `bill.credit`                                                   | Compras y ventas                | `treasury.test.ts`, `campo.spec.ts`                      | probado                                                                                |
| Anticipos y saldos a favor                    | PartnerCredit      | `credit.advance`, `credit.refund`, `payment.record`             | Finanzas                        | `treasury.test.ts`                                       | probado                                                                                |
| Cheques propios y de terceros, con rechazo    | Cheque, ChequeMove | `payment.record`, `cheque.move`, `treasury.query`               | Finanzas, Calendario            | `treasury.test.ts`, `campo.spec.ts`                      | probado                                                                                |
| Retenciones hechas y sufridas                 | Withholding        | `payment.record`, `tax.pay`                                     | Finanzas                        | `treasury.test.ts`                                       | probado; se cargan, no se calculan                                                     |
| Conciliación con el extracto                  | Reconciliation     | `bank.reconcile`                                                | Finanzas                        | `treasury.test.ts`, `campo.spec.ts`, `app-movil.spec.ts` | probado, a mano o importando un archivo (`statement.test.ts`); sin conexión con bancos |
| Cierre de meses                               | PeriodClose        | `period.close`                                                  | Finanzas                        | `treasury.test.ts`, `campo.spec.ts`                      | probado                                                                                |

## Órdenes de labor, granos y margen por lote

| Requisito                              | Entidad             | Comando o herramienta de voz | Pantalla                     | Prueba                                                |
| -------------------------------------- | ------------------- | ---------------------------- | ---------------------------- | ----------------------------------------------------- |
| Orden numerada, con hoja para imprimir | WorkPlan            | `work.plan`, `work.query`    | Agricultura, app             | `grain.test.ts`, `campo.spec.ts`, `app-movil.spec.ts` |
| Lo usado contra lo pedido              | derivado            | ninguna: se ve en pantalla   | Agricultura                  | `grain.test.ts`, `campo.spec.ts`                      |
| Stock de granos por depósito           | Item, StockMovement | `work.record`, `grain.query` | Agricultura, Inventario, app | `grain.test.ts`, `campo.spec.ts`                      |
| Entregas con carta de porte y patente  | StockMovement       | `grain.deliver`              | Agricultura, app             | `grain.test.ts`, `app-movil.spec.ts`                  |
| Liquidación de uno o varios viajes     | BillDelivery        | `grain.settle`               | Compras y ventas             | `grain.test.ts`, `forms.test.ts`, `campo.spec.ts`     |
| Grano propio como alimento             | StockMovement       | `grain.feed`                 | Agricultura, app             | `grain.test.ts`                                       |
| Margen neto por lote                   | derivado            | consulta de Costos           | Agricultura, Costos, app     | `grain.test.ts`                                       |

## Reservas de venta y transporte

| Requisito                                | Entidad         | Comando o herramienta de voz                 | Pantalla                   | Prueba                                                | Estado                               |
| ---------------------------------------- | --------------- | -------------------------------------------- | -------------------------- | ----------------------------------------------------- | ------------------------------------ |
| Reservar hacienda o grano con precio     | SaleReservation | `sale.reserve`, `sale.close`, `sale.query`   | Compras y ventas, app      | `sales.test.ts`, `forms.test.ts`, `campo.spec.ts`     | probado                              |
| No vender a otro lo prometido            | derivado        | `cattle.exit`, `grain.deliver`, `grain.feed` | Hacienda, Agricultura, app | `sales.test.ts`, `campo.spec.ts`                      | probado                              |
| Viajes con transportista, patente, flete | Haul, Dispatch  | `haul.plan`, `haul.cancel`, `haul.query`     | Compras y ventas, app      | `sales.test.ts`, `campo.spec.ts`, `app-movil.spec.ts` | probado; sin guías ni DT-e oficiales |
| Llegada, desbaste y merma                | HaulArrival     | `haul.arrive`                                | Compras y ventas, app      | `sales.test.ts`, `campo.spec.ts`                      | probado                              |
| Factura del flete imputada al rodeo      | BillHaul        | ninguna: se carga en pantalla                | Compras y ventas           | `sales.test.ts`, `campo.spec.ts`                      | probado                              |

## Control de insumos, medidores y tareas que se repiten

| Requisito                                                              | Entidad                      | Comando o herramienta de voz                         | Pantalla                             | Prueba                                                                                        | Estado  |
| ---------------------------------------------------------------------- | ---------------------------- | ---------------------------------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------- | ------- |
| Ajuste aprobado por otra persona                                       | StockPolicy, StockAdjustment | `stock.count`, `stock.approve`, `stock.policy`       | Hoy, Inventario, app                 | `storage.test.ts`, `campo.spec.ts`                                                            | probado |
| Devolución física a un proveedor                                       | StockMovement                | `stock.return`                                       | Inventario, app                      | `storage.test.ts`, `campo.spec.ts`                                                            | probado |
| Envases y conversión a la unidad                                       | Item                         | `item.pack`                                          | Inventario y formularios de cantidad | `storage.test.ts`, `forms.test.ts`, `campo.spec.ts`                                           | probado |
| Uso de insumos por destino, con costo                                  | derivado                     | abre el reporte                                      | Reportes                             | `storage.test.ts`                                                                             | probado |
| Aguadas, alambrados e instalaciones con lugar y arreglo agendado (5.8) | Machine, Task                | `machine.place`, `machine.status`, `machine.service` | Maquinaria, Hoy, app                 | `farming.test.ts`, `machinery.test.ts`, `infra.test.ts`, `campo.spec.ts`, `app-movil.spec.ts` | probado |
| Cambio de medidor sin perder el uso                                    | MachineReading               | `machine.swap`                                       | Maquinaria, app                      | `farming.test.ts`, `campo.spec.ts`                                                            | probado |
| Tareas que se repiten por días o meses                                 | Task                         | `task.create`, `task.update`                         | Calendario                           | `repeat.test.ts`, `livestock.test.ts`, `campo.spec.ts`                                        | probado |

## Costos y rentabilidad (Anexo A)

Pruebas: motor y permisos en `apps/api/test/costs.test.ts`, voz en `packages/assistant/test/costs.test.ts`, formularios en `forms.test.ts`, recorridos en `campo.spec.ts` y `app-movil.spec.ts`.

| Requisito                                                      | Entidad                | Comando o herramienta de voz   | Pantalla             | Estado                                                              |
| -------------------------------------------------------------- | ---------------------- | ------------------------------ | -------------------- | ------------------------------------------------------------------- |
| A.1 Por rodeo, categoría y potrero; por kilo y por ternero     | derivado               | consulta                       | Costos, Ganadería    | probado                                                             |
| A.1 Por animal                                                 | derivado               | consulta                       | Costos, Ganadería    | parcial: promedio por cabeza, no por caravana                       |
| A.1 Cría, recría, invernada y feedlot                          | CostUnit               | `cost.unit`                    | Costos, Supuestos    | probado                                                             |
| A.1 Tipos de costo                                             | derivado               | `cost.correct`                 | Costos, Resumen      | probado; reproducción se asigna corrigiendo el tipo                 |
| A.1 Rentabilidad y proyección                                  | derivado               | consulta                       | Costos               | probado; por animal, pendiente                                      |
| A.2 Por hectárea, lote, cultivo, campaña y tonelada            | derivado               | consulta                       | Costos, Agricultura  | probado                                                             |
| A.2 Maquinaria propia y contratada, cosecha y flete            | derivado               | consulta                       | Costos, Agricultura  | probado; almacenamiento se asigna corrigiendo el tipo               |
| A.2 Margen bruto y resultado por campaña                       | derivado               | consulta                       | Costos, Agricultura  | probado; bruto y neto, con el grano guardado a precio de referencia |
| A.3 Centros jerárquicos y reparto                              | CostCenter, CostRule   | `cost.center`, `cost.rule`     | Costos, Supuestos    | probado                                                             |
| A.3 Directos, indirectos, fijos, variables, devengado y pagado | derivado               | `cost.correct`                 | Costos, Resumen      | probado                                                             |
| A.3 Amortizaciones                                             | Asset                  | `asset.create`, `asset.retire` | Costos, Supuestos    | probado                                                             |
| A.3 Pesos y dólares, inventarios                               | FxRate, ReferencePrice | `cost.price`                   | Costos               | probado; precios y cotización manuales                              |
| A.3 Costo de oportunidad aparte                                | OpportunityCost        | `cost.opportunity`             | Costos, Supuestos    | probado                                                             |
| A.3 Comparación entre períodos                                 | derivado               | consulta                       | Costos, Resumen      | probado; sin ajuste por inflación                                   |
| A.4 Imputación automática sin duplicar                         | derivado               | ninguno: sale del hecho        | Costos, Imputaciones | probado; los repetidos se avisan                                    |
| A.4 Corrección con permiso y rastro                            | CostCorrection         | `cost.correct`                 | Costos, Imputaciones | probado                                                             |
| A.5 Las siete preguntas del anexo                              | derivado               | consulta                       | Asistente            | probado con texto; falta audio real                                 |
| A.6 Simulador que no guarda                                    | ninguna                | consulta                       | Costos, Simulador    | probado                                                             |
| A.6 Presupuesto, desvíos y aviso                               | BudgetLine             | `budget.set`                   | Costos, Hoy          | probado; el aviso al teléfono, pendiente                            |
| Gestión impositiva: IVA por mes y listado de facturas          | derivado de Bill       | consulta                       | Finanzas             | probado; ARCA bloqueado, percepciones pendientes                    |

## Fases 2 a 7

| Sección | Requisito                                                                                      | Fase | Dificultad | Estado                          |
| ------- | ---------------------------------------------------------------------------------------------- | :--: | :--------: | ------------------------------- |
| 6       | Intérprete con modelo de lenguaje                                                              |  2   |     4      | bloqueado: proveedor            |
| 5.6     | Contratos de grano y calidad de la mercadería                                                  |  4   |     3      | pendiente                       |
| 5.2     | Disponibilidad de pasto                                                                        |  2   |     3      | pendiente                       |
| 5.5     | Misiones, carga de video y conteo                                                              |  3   |     4      | pendiente                       |
| 5.5     | Estimación de peso                                                                             |  3   |     5+     | bloqueado: pesadas con imágenes |
| 5.10    | Transporte, liquidaciones y reservas de venta                                                  |  4   |    3-4     | probado                         |
| 5.12    | Documentos y reportes: hechos. Envío automático por correo o WhatsApp: bloqueado por proveedor |  4   |     2      | parcial                         |
| 6       | WhatsApp                                                                                       |  4   |     3      | bloqueado: cuenta               |
| 5.11    | Plan de cuentas propio, percepciones discriminadas                                             |  5   |     5      | pendiente                       |
| 5.10    | Marketplace y fletes                                                                           |  5   |    3-4     | pendiente                       |
| 5.11    | ARCA y SENASA                                                                                  |  5   |     5      | bloqueado: credenciales         |
| 8       | Planes, prueba gratuita, cuotas, cobro                                                         |  6   |    3-4     | pendiente                       |
| 10      | Rendimiento, restauración, auditoría de accesibilidad                                          |  6   |     3      | pendiente                       |
| 9       | Validación con productores y encargados                                                        |  7   |     5      | pendiente                       |
