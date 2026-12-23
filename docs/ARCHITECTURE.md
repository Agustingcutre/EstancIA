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

## Límites actuales

- La outbox se llena pero nadie la consume: todavía no hay procesos que la necesiten. pg-boss entra con el primero.
- El límite de pedidos vive en memoria de una instancia.
- La sincronización baja una foto completa cuando algo cambió. Alcanza para catálogos y saldos; con miles de animales habrá que pasar a cambios parciales.
- Los listados muestran los últimos 200 registros, sin paginar.
