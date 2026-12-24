# Seguridad

| Riesgo                                        | Control                                                                                                                                                | Prueba                                           |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| Ver datos de otra organización                | RLS exige pertenencia activa, además del control de la API                                                                                             | `platform.test.ts`, por API y directo en la base |
| Mercado: único cruce entre organizaciones     | Tablas propias, sin campos, stock ni correo. Teléfono en tabla aparte, visible solo con acuerdo. Privadas solo para invitados. Demo y reales no se ven | `market.test.ts`, por API y directo en la base   |
| Activarse un plan o alargar la prueba         | La aplicación no tiene permiso de escritura sobre esas columnas                                                                                        | `plans.test.ts`                                  |
| Copia completa en manos equivocadas           | Solo propietario o administración con todos los campos; no incluye enlaces de acceso ni datos de otras organizaciones                                  | `plans.test.ts`                                  |
| Acceso por campo                              | `farm_allowed()` en las políticas                                                                                                                      | recorredor limitado a un campo                   |
| Escalar permisos                              | Nadie nombra propietarios sin serlo; invitación atada al correo, de un uso y 7 días                                                                    | invitaciones y roles                             |
| Acceso revocado                               | Se comprueba la pertenencia en cada pedido; el teléfono borra su copia al sincronizar                                                                  | `platform.test.ts`, `offline.test.ts`            |
| Reescribir la historia                        | El usuario de la API no tiene DELETE, ni UPDATE sobre eventos y movimientos                                                                            | intento directo en la base                       |
| Doble registro                                | `commandId` único por organización y contenido verificado                                                                                              | 20 envíos en paralelo                            |
| Confirmar una propuesta ajena o vieja         | Atada a persona, organización y contenido; vence a los 10 minutos; se revalida el permiso                                                              | `stock.test.ts`                                  |
| Robo de sesión en la web                      | Cookie HttpOnly, SameSite=Strict, encabezado propio obligatorio                                                                                        |                                                  |
| Archivos disfrazados                          | El tipo sale del contenido, no del nombre: solo PDF, JPG, PNG y WebP. Tope de 10 MB. El audio no se guarda                                             | audio, `documents.test.ts`                       |
| Papel económico a la vista de quien no debe   | Lo tapan el servicio y la base (`restricted`); la historia y el calendario no dicen su nombre                                                          | `documents.test.ts`                              |
| Enlace a un papel que se comparte o se filtra | Firmado, para un solo papel, 5 minutos, y se vuelve a comprobar el acceso al abrir. No queda en el registro del servidor                               | `documents.test.ts`                              |
| Teléfono perdido                              | SQLCipher con clave en el llavero; sin SQLCipher, la app se niega a abrir                                                                              | **falta probar en un teléfono**                  |
| Registros con datos sensibles                 | Solo método, ruta, estado y duración                                                                                                                   |                                                  |

## Antes de producción

- Nombrar moderadores del mercado (`app.platform_moderator`, solo desde la base) y escribir sus términos de uso con asesoramiento legal.
- Conectar Supabase Auth con confirmación de correo obligatoria: aceptar invitaciones depende de que el correo sea de quien ingresa. Sumar MFA para propietario y administración.
- Límite de pedidos compartido entre instancias.
- Política de contenido (CSP) en la web.
- Copias de seguridad automáticas (el ensayo de restauración ya existe: `pnpm db:check-backup`), alertas y rotación de claves.
- Revisión de seguridad externa.
