# EstancIA 2.0: reglas permanentes

Plataforma de gestión agropecuaria. La especificación es `docs/PRODUCT_SPEC.md`: no se edita, solo se le suman anexos que pide Agustín. Antes de trabajar, leé `STATUS.md`. Todo texto visible, documentación y commits van en español rioplatense.

## Reglas que no se negocian

- **Una sola puerta de escritura.** Formulario, voz y cola sin conexión llaman al mismo servicio de dominio. La IA propone; nunca escribe en la base ni genera SQL.
- **Taxonomía estricta.** Un forraje jamás ofrece ni acepta un producto sanitario. La base lo impide además del servicio.
- **El stock y el dinero no se editan.** Se corrigen con un movimiento inverso, con autor y motivo.
- **Los costos se derivan, no se cargan.** Un hecho genera una imputación; se corrige la imputación, nunca el hecho. Las cuentas viven en `packages/domain/src/costs.ts` y las usan todas las pantallas y el asistente.
- **Todo dato pertenece a una organización.** Tabla nueva: `org_id`, RLS, política y prueba de cruce entre organizaciones.
- **Repetir no duplica.** Toda operación lleva `commandId`.
- **Sin simulaciones.** Lo que no tiene proveedor, datos u hardware lo dice en pantalla y figura como bloqueado en la matriz. No se inventan métricas, precios, dosis, pesos ni datos de campos reales.
- **Ante la duda, preguntar.** El asistente no completa datos que la persona no dijo sin mostrarlos antes de confirmar.
- **Decimales como texto** hasta la base. Fechas en el huso del campo.
- **Fuera de alcance:** lectores electrónicos de caravanas (Bluetooth, USB, SDK), por decisión del fundador.

## Requiere autorización de Agustín

Desplegar, crear infraestructura, contratar servicios, enviar WhatsApp, usar datos reales de hacienda, borrar datos o proyectos.

## Mapa del código

- `packages/domain`: esquemas, permisos, catálogo. Sin dependencias de plataforma.
- `packages/design`: colores, letra, medidas y dibujos. Reglas en `docs/DESIGN.md`. Ninguna pantalla usa un color suelto.
- `packages/forms`: formularios de operación sin interfaz, compartidos por la web y la app.
- `packages/assistant`: interpreta frases y arma propuestas. Función pura: corre en el servidor y en el teléfono.
- `packages/importer`: lee CSV y XLSX y revisa cada fila. No escribe.
- `packages/vision`: recortes, movimiento de cámara y seguimiento para contar sobre video. Funciones puras; el modelo vive en `apps/web/vision`.
- `packages/sync`: cola y copia local. `packages/api-client`: cliente tipado.
- `apps/api`: servicios (`src/services`) y migraciones. `apps/web`: Next.js. `apps/mobile`: Expo.

## Cómo se trabaja

- Migraciones: archivo nuevo en `apps/api/migrations`. Una aplicada no se modifica; el comando lo detecta y frena.
- Antes de cerrar: `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test`, y `pnpm test:e2e` si cambió una pantalla.
- Cada módulo nuevo agrega: servicio con permisos y evento, frases del asistente, pruebas de permisos y concurrencia, y su fila en `docs/TRACEABILITY.md`.
- Al terminar una sesión, actualizá `STATUS.md` con resultados reales.
