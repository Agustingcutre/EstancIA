# Pruebas

| Qué                                                      | Dónde                        | Comando         |
| -------------------------------------------------------- | ---------------------------- | --------------- |
| Reglas, asistente, formularios, vista sin señal y diseño | `packages/*/test`            | `pnpm test`     |
| API, permisos, concurrencia y cruce entre organizaciones | `apps/api/test`, con PostGIS | `pnpm test`     |
| Recorridos en la web, la web en celular y la app         | `e2e`, en Chromium           | `pnpm test:e2e` |

La app se recorre en su vista previa web. **Un navegador no es un teléfono:** cifrado, micrófono, dictado nativo, voz y avisos necesitan un equipo real.

En las pruebas de voz de la web, el dictado del navegador se reemplaza por uno simulado. Comprueban qué se hace con la frase, no la precisión del reconocimiento.

## Para revisar en un teléfono

1. Instalar una versión de desarrollo e ingresar con señal.
2. Tocar el botón amarillo, dar permiso y decir "pasé 30 novillitos del bajo al potrero 7". Confirmar diciendo "dale".
3. En Más, instalar el idioma. Poner modo avión y repetir.
4. Activar Manos libres y mantener una charla de tres turnos. Comprobar que no se escuche a sí mismo.
5. Repetir con viento, con el motor en marcha y con guantes.
6. En Calendario, activar los avisos, agendar algo para mañana y comprobar que avise a las 7.
7. Cargar algo en modo avión, cerrar la aplicación, abrirla y recuperar la señal: se registra una sola vez.
