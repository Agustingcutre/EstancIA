# Matriz de trazabilidad

Estados: **pendiente**, **iniciado**, **implementado** (código sin prueba automática suficiente), **probado** (pruebas automáticas), **validado** (en un campo o dispositivo real), **bloqueado** (depende de algo externo). Hoy no hay nada validado.

## Fase 1

| Requisito                                   | Entidad               | API o herramienta de voz | Pantalla        | Prueba                                 | Estado                                 |
| ------------------------------------------- | --------------------- | ------------------------ | --------------- | -------------------------------------- | -------------------------------------- |
| Multiempresa y aislamiento                  | Organization, Company | todas                    | Empezar         | `platform.test.ts`                     | probado                                |
| Roles, alcance por campo, revocación        | Membership            | `members`, `invitations` | Equipo          | `platform.test.ts`, `web.spec.ts`      | probado                                |
| Ingreso con contraseña y MFA                | AppUser               | token Supabase           | Ingresar        |                                        | bloqueado: cuenta                      |
| Campos y archivo excepcional                | Farm                  | `farms`                  | Inicio, Equipo  | `platform.test.ts`                     | probado                                |
| Potreros: dibujo, GeoJSON, superficie       | Paddock               | `paddocks`               | Mapa            | `platform.test.ts`, `web.spec.ts`      | probado                                |
| Importar plano por foto, KML/KMZ, exportar  | Paddock               |                          |                 |                                        | pendiente                              |
| Imagen satelital                            |                       |                          | Mapa            |                                        | bloqueado: proveedor                   |
| Catálogo tipado                             | Item                  | `items`                  | Inventario      | `stock.test.ts`, `domain.test.ts`      | probado                                |
| Rollos: entrada, salida, corrección         | StockMovement         | `commands`, asistente    | Inventario, app | `stock.test.ts`, `web.spec.ts`         | probado                                |
| Auditoría inmutable                         | DomainEvent           | `audit`                  | Auditoría       | `platform.test.ts`                     | probado                                |
| Outbox y procesos asíncronos                | Outbox                |                          |                 |                                        | iniciado: se escribe, nadie la consume |
| Asistente por texto                         | Proposal              | `assistant/messages`     | Asistente       | `interpret.test.ts`, `web.spec.ts`     | probado                                |
| Dictado                                     |                       | `assistant/audio`        | Asistente       | `stock.test.ts` con servidor simulado  | bloqueado: proveedor                   |
| App sin conexión                            | cola local            | `sync`, `commands`       | App             | `offline.test.ts`, `app-movil.spec.ts` | probado en navegador                   |
| App en Android y iPhone, cifrado, micrófono |                       |                          | App             | compila                                | bloqueado: teléfono                    |
| Archivos privados                           | Document              |                          |                 |                                        | bloqueado: cuenta                      |
| Sistema de diseño                           |                       |                          | todas           | revisión visual                        | implementado                           |
| Accesibilidad AA                            |                       |                          | todas           |                                        | iniciado: falta auditoría              |

## Fases 2 a 7

| Sección | Requisito                                             | Fase | Dificultad | Estado                          |
| ------- | ----------------------------------------------------- | :--: | :--------: | ------------------------------- |
| 5.2     | Animales, rodeos, movimientos, categorías             |  2   |    3-4     | pendiente                       |
| 5.2     | Sesión de manga y pesadas, ganancia diaria            |  2   |    3-4     | pendiente                       |
| 5.2     | Feedlot y pastoreo                                    |  2   |    3-4     | pendiente                       |
| 5.3     | Sanidad y reproducción, con lote y vencimiento        |  2   |    3-4     | pendiente                       |
| 5.4     | EID manual e importador CSV/XLSX                      |  2   |    2-3     | pendiente                       |
| 5.7     | Insumos no forrajeros, traslados, mínimos, recuento   |  2   |     3      | pendiente                       |
| 6       | Intérprete con modelo de lenguaje                     |  2   |     4      | bloqueado: proveedor            |
| 5.5     | Misiones, carga de video y conteo                     |  3   |     4      | pendiente                       |
| 5.5     | Estimación de peso                                    |  3   |     5+     | bloqueado: pesadas con imágenes |
| 5.1     | Lluvias manuales y automáticas                        |  4   |    2-3     | pendiente                       |
| 5.6     | Agricultura                                           |  4   |    3-4     | pendiente                       |
| 5.7     | Compras: orden, recepción, factura, pago              |  4   |     4      | pendiente                       |
| 5.8     | Maquinaria e infraestructura                          |  4   |    3-4     | pendiente                       |
| 5.9     | Tareas y equipo                                       |  4   |     2      | pendiente                       |
| 5.10    | Ventas y transporte                                   |  4   |    3-4     | pendiente                       |
| 5.12    | Documentos, notificaciones, reportes                  |  4   |     2      | pendiente                       |
| 6       | WhatsApp                                              |  4   |     3      | bloqueado: cuenta               |
| 5.11    | Tesorería, contabilidad, costos                       |  5   |     5      | pendiente                       |
| 5.10    | Marketplace y fletes                                  |  5   |    3-4     | pendiente                       |
| 5.11    | ARCA y SENASA                                         |  5   |     5      | bloqueado: credenciales         |
| 8       | Planes, prueba gratuita, cuotas, cobro                |  6   |    3-4     | pendiente                       |
| 10      | Rendimiento, restauración, auditoría de accesibilidad |  6   |     3      | pendiente                       |
| 9       | Validación con productores y encargados               |  7   |     5      | pendiente                       |
