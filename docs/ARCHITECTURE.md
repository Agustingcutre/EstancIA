# Arquitectura

Una aplicación modular por dominios, no microservicios. Las decisiones y sus motivos están en [DECISIONS.md](DECISIONS.md).

```mermaid
flowchart TD
  web[Web Next.js] -->|cookie HttpOnly| bff[Servidor web]
  bff --> api
  app[App Expo] --> cola[(SQLite: copia y cola)]
  cola --> api
  subgraph api[API Hono]
    asistente[Asistente: interpreta y propone] --> dominio[Servicios de dominio]
  end
  asistente <-.-> stt[Transcripción: pendiente de proveedor]
  dominio --> pg[(PostgreSQL + PostGIS, RLS)]
  pg -.outbox.-> workers[Procesos asíncronos: fase 3]
```

## Cómo se escribe un dato

1. La API valida la sesión y abre una transacción con `app.user_id` y `app.org_id`.
2. El servicio comprueba el permiso del rol.
3. Bloquea la fila de la organización. Desde ahí los cambios van en orden.
4. Si el `commandId` ya existe, devuelve el resultado original.
5. Valida reglas, escribe evento, outbox, movimiento, saldo y comando. O todo, o nada.

Bloquear la organización limita las escrituras simultáneas de una misma organización, no entre organizaciones. A cambio, `revision` es consecutiva y sincronizar es seguro. Hay que medirlo antes de la beta con cargas masivas de manga.

## Cómo se arma un costo

Los costos no se cargan: se derivan. Ninguna tabla guarda "el costo de un rodeo".

```mermaid
flowchart LR
  hechos[Facturas, gastos, consumos, labores, arreglos, bienes] --> imp[Imputaciones: una por hecho]
  corr[Correcciones con autor y motivo] --> imp
  imp --> rep[Informe: máquina por hectáreas, reglas de reparto]
  sup[Precios de referencia, cotización, presupuesto] --> rep
  rep --> pantallas[Web y app]
  rep --> voz[Asistente]
  rep --> sim[Simulador: solo en memoria]
```

1. `apps/api/src/services/costs.ts` lee los hechos ya registrados y arma una imputación por cada uno, con una clave estable. La compra de un insumo no es costo: lo es su uso.
2. Una corrección guarda qué cambia de esa clave. El hecho original no se toca, y anular la corrección lo devuelve a como estaba.
3. `packages/domain/src/costs.ts` calcula el informe con funciones puras. La web, la app sin señal y el asistente usan las mismas, así que no pueden dar números distintos.
4. El simulador recibe un informe y devuelve otro. No existe un comando que lo guarde.

Las fórmulas están en [DOMAIN.md](DOMAIN.md#costos-y-rentabilidad).

## Límites actuales

- La outbox se llena pero nadie la consume: todavía no hay procesos que la necesiten. pg-boss entra con el primero.
- El límite de pedidos vive en memoria de una instancia.
- La sincronización baja una foto completa cuando algo cambió. Alcanza para catálogos y saldos; con miles de animales habrá que pasar a cambios parciales.
- Los costos se recalculan enteros en cada consulta. Falta medirlo con varios años de datos; el paso siguiente es guardar meses cerrados.
- Los listados muestran los últimos 200 registros, sin paginar.
