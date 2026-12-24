# Sistema de diseño

Los valores viven en `packages/design` y los usan la web y la app. Una pantalla nunca escribe un color suelto. Las pruebas de ese paquete exigen contraste de 4,5 en cada par de texto y fondo.

## Idea

El campo a la hora en que se lo mira: la portada dibuja el horizonte con la luz del momento. El resto es sobrio, para que lo primero que se vea sea lo que hay que hacer.

## Reglas

- **Amarillo caravana (`tag`): solo el asistente y el signo.** Si algo es amarillo, se le puede hablar.
- **Petróleo (`brand`): el botón principal y lo elegido.** Un solo botón principal por pantalla.
- **Un color por área del calendario** (sanidad, reproducción, hacienda, campo, administración), siempre junto a su nombre: el color solo no informa.
- **Rojo:** atrasado, vencido o borrar. **Ámbar:** falta algo. **Verde:** hecho o validado.
- **Gráficos:** ventas en azul petróleo (`chart.income`) y costos en teja (`chart.cost`), comprobados para daltonismo y contraste sobre fondo claro. Siempre con leyenda y con la tabla de los mismos números. Un solo eje.
- **Letra Archivo**, de Omnibus-Type (Buenos Aires), con licencia OFL. Los títulos van más anchos en la web. Los números de tablas son tabulares.
- **Lo que se toca mide 48 px o más**: se usa con guantes y al sol.
- **Agregar está siempre a la vista** y ofrece todo con las palabras del campo. Un botón no se esconde porque falte algo: abre una guía con los pasos, de a uno.
- **Listas con líneas, no cajas dentro de cajas.** El panel con borde redondeado queda para el asistente, los formularios y los estados vacíos.
- **Íconos Phosphor** (licencia MIT), siempre con texto, salvo cerrar y mes anterior o siguiente.
- **Estados vacíos** explican qué aparece ahí y cómo se llena.

## Piezas

| Pieza                                     | Web                       | App               |
| ----------------------------------------- | ------------------------- | ----------------- |
| Signo y horizonte                         | `components/brand.tsx`    | `src/brand.tsx`   |
| Lista de tareas                           | `components/tasks.tsx`    | `src/screens.tsx` |
| Cualquier formulario                      | `command-form.tsx`        | `src/Form.tsx`    |
| Menú "Agregar", guía y lista de artículos | `add.tsx`, `articles.tsx` | `src/add.tsx`     |

Los formularios se definen una sola vez en `packages/forms`: campos, opciones según lo ya elegido y comando que arman. El menú y sus pasos previos también, en `menu.ts`. Cada plataforma solo los dibuja.

## Tema oscuro

Sigue al del equipo. `packages/design` exporta `dark` con los mismos nombres que `color`, `area` y `chart`: son valores elegidos y con el mismo contraste exigido, no una inversión. La web cambia sola; la app lo toma al abrirse. Lo impreso siempre sale claro.

**Falta:** una auditoría de accesibilidad con lector de pantalla, hecha por personas.
