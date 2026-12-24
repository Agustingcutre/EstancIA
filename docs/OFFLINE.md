# Trabajo sin conexión

Aplica a la app móvil. La web necesita conexión.

- **Guardar primero.** La carga se escribe en SQLite antes de avisar que se guardó. Sobrevive al cierre de la app.
- **Nunca decir "registrado" sin respuesta del servidor.** Mientras tanto figura "sin confirmar", separado del saldo.
- **Enviar en orden.** Si falla la red o el servidor, se detiene y reintenta después. Si el servidor rechaza una carga, muestra el motivo y sigue con las demás.
- **Respuesta perdida.** Se reenvía el mismo `commandId` y el servidor devuelve lo ya registrado.
- **Conflicto de stock.** Gana el primero que llega. Al otro se le explica cuánto queda, y decide reintentar o descartar.
- **Lo pendiente no se descarta**, porque pudo haber llegado. Solo se descarta lo rechazado.
- **Asistente sin señal.** Interpreta en el teléfono con las mismas reglas del servidor.

Se sincroniza al abrir, al volver a la app, después de cada carga y cada 30 segundos.

| Situación            | Qué pasa con los datos del teléfono              |
| -------------------- | ------------------------------------------------ |
| Salir                | Se borran, con aviso si hay cargas sin registrar |
| Acceso revocado      | Se borra la copia; lo encolado queda rechazado   |
| Sesión vencida       | Se conserva todo hasta volver a ingresar         |
| Ingresa otra persona | No ve ni envía lo de la anterior                 |

La app muestra el estado previsto: hacienda, tareas y stock ya incluyen lo cargado. Los refuerzos y partos estimados los calcula el servidor al recibirlo. La manga funciona completa sin señal. Un rodeo creado sin señal se puede usar recién cuando se registra.

Los avisos del calendario se programan en el teléfono, hasta 50 a la vez, a las 7 de la mañana. Incluyen lo propio y lo que nadie tomó.

Un traslado entre depósitos y un recuento se ven al instante. Si el saldo cambió antes de que llegue el recuento, el servidor lo rechaza y lo explica. Recibir un pedido, pagar y registrar un gasto funcionan sin señal y mueven los saldos previstos. Pedidos y facturas nuevos se ven cuando el servidor los registra.

La importación de planillas se hace solo en la web.

**Falta:** mapas sin conexión y prueba en teléfonos reales.
