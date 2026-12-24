# Pruebas

| Qué                                                      | Dónde                        | Comando         |
| -------------------------------------------------------- | ---------------------------- | --------------- |
| Reglas, asistente, formularios, vista sin señal y diseño | `packages/*/test`            | `pnpm test`     |
| API, permisos, concurrencia y cruce entre organizaciones | `apps/api/test`, con PostGIS | `pnpm test`     |
| Recorridos en la web, la web en celular y la app         | `e2e`, en Chromium           | `pnpm test:e2e` |

La app se recorre en su vista previa web. **Un navegador no es un teléfono:** cifrado, micrófono, dictado nativo, voz y avisos necesitan un equipo real.

En las pruebas de voz de la web, el dictado del navegador se reemplaza por uno simulado. Comprueban qué se hace con la frase, no la precisión del reconocimiento.

## Para revisar en un teléfono

1. Abrir la API a la red con `HOST=0.0.0.0`, solo con datos demo y en una red de confianza: el ingreso de desarrollo no pide contraseña. Instalar una versión de desarrollo e ingresar con señal.
2. Tocar el botón amarillo, dar permiso y decir "pasé 30 novillitos del bajo al potrero 7". Confirmar diciendo "dale".
3. En Más, instalar el idioma. Poner modo avión y repetir.
4. Activar Manos libres y mantener una charla de tres turnos. Comprobar que no se escuche a sí mismo.
5. Repetir con viento, con el motor en marcha y con guantes.
6. En Calendario, activar los avisos, agendar algo para mañana y comprobar que avise a las 7.
7. Cargar algo en modo avión, cerrar la aplicación, abrirla y recuperar la señal: se registra una sola vez.

## Rendimiento, medido el 24/12/2026

En el contenedor de desarrollo, con PostgreSQL 16 local y sin red de por medio. Sirve para comparar entre versiones, no como promesa para un teléfono ni para la nube.

Organización con la demo más 18.600 registros inventados: tres años de alimento, lluvias, facturas y traslados, y 2.000 animales con siete pesadas cada uno.

| Lectura                                 | Resultado                               |
| --------------------------------------- | --------------------------------------- |
| Primera sincronización completa         | 530 ms; 3,2 MB, que viajan como 0,35 MB |
| Sincronización sin cambios              | 2 ms                                    |
| Reporte de 12 meses                     | 470 ms                                  |
| Registrar una operación                 | 5 a 10 ms                               |
| Descargar todos los datos               | 480 ms                                  |
| Abrir una pantalla de la web desde cero | 0,85 a 0,96 s                           |

Para repetirlo, en una base descartable con la demo: en `apps/api`, `node --env-file=.env scripts/measure-load.ts 3 2000`.

## Ensayo de restauración

`pnpm db:check-backup` copia la base, la restaura en otra nueva, compara filas, contenido, políticas, permisos, disparadores y funciones de cada tabla, y borra la de ensayo. Hay que correrlo sin nadie usando la base. No cubre los archivos adjuntos ni los videos, que viven aparte.

## Accesibilidad

`e2e/accesibilidad.spec.ts` revisa todas las pantallas de la web con axe y frena si aparece una falla. Eso detecta una parte de los problemas: falta recorrerla con personas que usan lector de pantalla, y revisar la app en un teléfono con TalkBack y VoiceOver.
