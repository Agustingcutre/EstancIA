# Integraciones

| Servicio                          | Estado                                                                                                          | Qué falta                                                      |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Voz del teléfono                  | Programada, sin costo ni cuenta                                                                                 | Probar en Android y iPhone                                     |
| Transcripción por proveedor       | Respaldo programado y probado con un servidor simulado                                                          | Solo si hace falta: proveedor, clave y presupuesto             |
| Avisos en el teléfono             | Programados, sin servicio externo                                                                               | Probar en Android y iPhone                                     |
| Avisos enviados desde el servidor | Los avisos se generan y se ven en la web; no se envían afuera                                                   | Cuentas de Apple y Google (push) o proveedor de correo         |
| Supabase Auth                     | Verificación de token programada, sin probar contra un proyecto real. Falta la pantalla con contraseña          | Cuenta y proyecto                                              |
| Supabase Storage                  | Escrito (`apps/api/src/files.ts`), sin comprobar contra el servicio. Hoy se usa una carpeta local (`FILES_DIR`) | Cuenta, balde privado, `FILES_BUCKET` y `SUPABASE_SERVICE_KEY` |
| Imágenes satelitales              | La web acepta un proveedor de mosaicos por configuración                                                        | Elegir proveedor                                               |
| Modelo de lenguaje                | Contrato definido                                                                                               | Elegir proveedor y presupuesto                                 |
| Clima                             | Lluvias cargadas a mano; la carga automática no está                                                            | Elegir proveedor                                               |
| WhatsApp                          | No iniciado, opcional                                                                                           | Cuenta Business y plantillas                                   |
| ARCA y SENASA                     | No iniciado                                                                                                     | Especificaciones y credenciales oficiales                      |
| Lectores de caravanas             | **Excluido** por decisión del fundador                                                                          |                                                                |
