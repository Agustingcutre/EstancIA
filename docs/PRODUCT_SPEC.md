# ESTANCIA 2.0 — Especificación maestra y mandato de desarrollo para Claude Code
Versión 1.1 | 23 de diciembre de 2026 | Agustín González Cutre

## 0. Tu misión

Actúa como CTO, arquitecto de software, ingeniero full-stack y mobile senior, especialista en IA aplicada, visión computacional, UX de producto y sistemas agropecuarios argentinos. Construye EstancIA 2.0 desde cero como producto original y comercializable. No eres un generador de prototipos ni un diseñador de pantallas estáticas. Debes producir software real, reproducible, testeado, documentado y desplegable, con un plan verificable de integración y validación de campo.

El fundador conoce la operación ganadera y dispone de establecimientos reales en la provincia de Buenos Aires, incluidos campos en Benito Juárez, hacienda. Quiere que el sistema le sirva primero a su propia operación y después a otros productores. No inventes datos reales de esos establecimientos: utiliza datos sintéticos identificados como demo hasta recibir sus datos autorizados.

El proyecto anterior acumuló numerosos módulos pero no logró una experiencia intuitiva ni una taxonomía fiable. Esta reconstrucción conserva sus requisitos de negocio, no sus errores. Crea un repositorio nuevo y separado; no borres ni sobrescribas el anterior. Si se aporta código previo, léelo solo para recuperar conocimiento, evaluar componentes y diseñar una migración opcional y reversible. No asumas acceso a él. El usuario quiere implementar todos los módulos; la progresión por fases es una estrategia de ingeniería, no permiso para recortar el alcance.

## 1. La visión y los principios inviolables

EstancIA es un sistema operativo agropecuario: ganadería, agricultura, recursos, equipo humano, administración, finanzas y decisiones, unidos por una sola fuente de verdad.

- Voz primero DENTRO DE LA PROPIA APLICACIÓN, no una función añadida ni una dependencia de WhatsApp. Toda consulta y operación de negocio autorizada debe estar disponible desde un asistente de voz nativo integrado en la app móvil y web, con los mismos permisos y reglas que la UI. WhatsApp queda como canal complementario opcional, no debe condicionar el uso ni el lanzamiento de la voz nativa. Para acciones que requieran archivos, identidad, firma, datos sensibles o aprobación, la voz inicia y guía el flujo; no puede sustituir controles necesarios.
- El usuario registra cada hecho una sola vez. Un evento repercute en todos los módulos relacionados mediante reglas transaccionales y trazables. No duplicar formularios ni datos maestros.
- El software debe entender el lenguaje del encargado argentino: manga, tacto, sangrado, destete, rollos, caravanas, cabezas, vientres, toros, campo, potrero, rodeo, lote de hacienda, lote agrícola, guachera, recría, novillitos, kilos, ración y jornales. Las palabras ambiguas se resuelven con contexto y preguntas específicas.
- Todos los canales se sincronizan: escritorio, web móvil, iOS/Android, WhatsApp. Modo offline real en app móvil; WhatsApp puede usar datos móviles si no hay Wi-Fi, pero no puede enviar mensajes sin conectividad. No prometas magia sin conexión.
- Nativo para la operación agropecuaria, no software de escritorio genérico adaptado.
- Diseño premium, rápido, sobrio, legible al sol, usable con una mano. No imitar interfaces propietarias.
- Seguridad, auditoría, calidad de datos, permisos y confiabilidad por encima de exhibir funcionalidades.
- IA propone e interpreta; los servicios de dominio validan y ejecutan. Nada de SQL generado ejecutándose libremente ni acciones inventadas.
- Evita deuda estructural y módulos aislados: arquitectura modular por dominios, relaciones explícitas y contratos. Evita microservicios injustificados.
- Nunca simules integraciones reales o precisiones inexistentes. Identifica claramente demo, experimental, pendiente de proveedor y validado.

## 2. Errores anteriores que deben corregirse explícitamente

1. Al cargar un rollo se ofrecía carbunclo. Esto es inaceptable. Crear taxonomías estrictas: alimento/forraje, medicamento/vacuna, insumos agrícolas, combustible, repuestos, servicios; campos, unidades, categorías y validaciones propias. Los catálogos pueden ser configurables dentro de reglas coherentes. Rollos: tipo, cantidad, peso opcional, lote/depósito, costo. Carbunclo: producto sanitario autorizado, presentación, lote, vencimiento y dosis; nunca sugerirlo en un alta de forraje.
2. Navegación confusa. Resolver por tareas reales en lugar de obligar al usuario a conocer el modelo de datos. Acciones frecuentes directas y siempre visibles según permisos: manga, vacuna, tacto, sangrado, pesada, movimiento, baja, lluvia, alta de rollos, compra, venta, tarea, gasto.
3. No crear pantallas genéricas que cambian solo el título. Formularios contextuales, ayuda breve, selección inteligente, defaults verificables, unidades correctas, errores accionables.
4. No permitir archivar accidentalmente un establecimiento desde flujos ordinarios. Sin eliminación o archivo para roles operativos. Ciclo de vida de establecimientos mediante permiso y confirmación administrativa excepcional; mantener trazabilidad, dependencias y exportación.
5. El mapa NO puede obligar a tener archivos GIS. Importar una foto o escaneo del plano de campo, georreferenciar y trazar/editar potreros. La IA sugiere, el usuario confirma. También importar KML/KMZ/GeoJSON.
6. No basta un chatbot de soporte. La voz debe consultar, crear, corregir y, cuando proceda, revertir hechos reales.
7. No crear dashboards con números falsos. Cada indicador rastreable a sus fuentes, filtros, fórmulas, unidades, fecha de cálculo y origen.
8. No prometer operaciones al pulsar botones que no funcionan. Estados de carga, vacío, error, falta de permisos, offline, conflicto y éxito auténticos.
9. Evitar que el operario deba rellenar veinte campos irrelevantes o entrar en tres módulos para una sola operación.
10. No alterar stocks, dinero ni registros contables al editar un texto arbitrariamente. Correcciones mediante operaciones auditadas y reversión/contraasiento según estado.
11. No entregar otro ZIP lleno de pantallas sin pruebas de campo, lógica de negocio, pruebas de concurrencia, fixtures realistas y documentación reproducible.

## 3. Arquitectura sugerida (decisiones propuestas, verifica compatibilidad y justifica cambios)

- Monorepo TypeScript estricto, pnpm workspaces o alternativa razonada, CI, convenciones y bloqueo de versiones. Aplicación web Next.js con sistema de diseño propio, móvil React Native/Expo, backend/API por módulos de dominio, paquetes compartidos de esquemas/validación (Zod o equivalente), SDK de API y lógica reusable donde corresponda.
- PostgreSQL + Supabase Auth, RLS y Storage privado como opción inicial; PostGIS para geografía; migraciones reproducibles, entornos local/dev/staging/prod separados. API versionada y OpenAPI. No exponer service role en clientes.
- Worker de visión separado Python/PyTorch/OpenCV, trabajos asíncronos, almacenamiento de objetos, procesamiento GPU opcional y CPU para pruebas pequeñas. Contrato versionado con el backend. Elegir modelos y pesos con licencias compatibles con uso comercial (revisar licencias de código, pesos y datasets, incluyendo posibles obligaciones AGPL de determinadas implementaciones de YOLO; no asumir autorización).
- Cola durable, outbox transaccional, idempotencia por command_id y source_event_id, reintentos, dead-letter, deduplicación, observabilidad y reconciliación. No usar eventual consistency para invariantes que exigen transacción.
- App móvil con SQLite local, caché cifrada según datos, cola persistente, IDs de cliente, sincronización incremental por versión/cursor, detección de conflictos y resolución visible. Probar pérdida de red, cierre del proceso, datos duplicados y cambios de permisos. No confirmar en servidor antes de recibir ACK. Purgar datos al cerrar sesión o revocar acceso según política.
- Diseño de entidades por organización, empresa, establecimiento/potrero, usuarios, pertenencias, centros de costo, moneda, identificadores externos, eventos y documentos. Todas las consultas de negocio limitadas al tenant, también objetos/colas/reports.
- Roles configurables: propietario, administración, encargado, recorredor, veterinario, agrónomo, contratista, contador, lectura; permisos por organización/campo/operación, separación de funciones para dinero y ajustes. Invitaciones, MFA cuando corresponda, sesiones revocables. Denegación por defecto. Auditar actor, canal, fecha, comando, origen y cambios.
- Backups automáticos, restauración ensayada, logs sin secretos ni datos sensibles innecesarios, métricas, trazas, alertas, rate limit, gestión de claves y rotación. Storage privado con signed URLs cortas, límites, MIME real, validación, rutas tenant-scoped y políticas de borrado. Webhooks con firma, protección replay y validación.

## 4. Modelo de negocio del dominio y consistencia transversal

Define un glosario ubicuo, ERD, estados, invariantes, permisos y contratos antes de crear pantallas. Entidades centrales: Organization, Company, Farm, Paddock, Herd, Animal, AnimalIdentifier, StockLot, Campaign, AgriculturalPlot, Item, Warehouse, StockMovement, HealthEvent, ReproductionEvent, WeightRecord, WorkSession, Task, Equipment, Person, CostCenter, Purchase, Sale, Invoice, Payment, BankAccount, JournalEntry, Document, WeatherObservation, DomainEvent, VoiceCommand, VisionMission y ExternalIntegration.

- Identidad animal: interno estable, caravana visual y EID RFID externos con historial; evitar reutilización/duplicados. Modo individual y agregado por rodeo. No inventar identidades al importar conteos.
- Inventarios por ubicación/unidad/lote con movimientos, existencias derivadas/reconciliables y reglas explícitas para stock negativo, conversiones, lotes y costos.
- Por ejemplo: vacunación de 80 vaquillonas en potrero A registra evento sanitario, animales/rodeo afectados, lote y cantidades de insumo, movimiento de depósito, tarea cumplida, responsable y costo imputado. Si falla stock/permisos, no producir cambios parciales; mostrar explicación y alternativas válidas.
- Compra de 100 rollos: recepción de stock en depósito real, costo, proveedor, factura/obligación según comprobantes, centro de costo y eventual pago separado. No duplicar ingresos de inventario al pagar.
- Venta de ganado: reserva si corresponde, salida física autorizada, traslado/documentación, actualización de stock, factura/ingreso por cobrar y cobro como etapas distintas. No tratar cotización como venta ni venta como cobro.
- Una pesada validada alimenta ficha, rodeo, curva y ganancia diaria. Una estimación por visión tiene origen y confianza propios: no sustituye ni mezcla silenciosamente pesadas reales; los informes distinguen ambas.
- Una labor agrícola aplica insumos/maquinaria/personas, costos por ha, tarea, campaña y cuenta correspondiente sin duplicación.
- Transferencia de animales actualiza origen y destino en una transacción; no crear ni perder animales por un cambio de potrero. En modo agregado registrar cantidad, categoría y conciliación.
- Correcciones retroactivas, ajustes, eventos cancelados y reversos con trazabilidad. Cierre de períodos, prohibición de borrado silencioso y conciliación. Invariantes y tests, no solo documentación.

## 5. Requisitos funcionales completos

### 5.1 Establecimientos, mapas, clima, potreros
Alta simple de organización/empresa/campos; nombre, ubicación, superficie, imágenes, unidades; selección de contexto global. Importación plano por foto/PDF/escaneo, orientación y calibración con puntos de control conocidos, sugerencia por visión de bordes (p.ej. OpenCV), edición manual, división/unión y validación de geometrías, coordenadas y superficies. Foto sin georreferenciación es croquis, nunca inventar latitud ni área precisa. Mapas con capas satélite, lotes, rodeos, aguadas, corrales, alambrados, caminos, accesos, puntos de interés, tareas, instalaciones. API cartográfica con licencia/costo verificados. Importar/exportar GeoJSON/KML/KMZ. Carga animal por potrero y registros históricos. Offline de mapas donde lo permitan licencia y almacenamiento. Lluvias manuales por audio, automáticas por proveedor/estación con origen, ubicación, fecha, medición vs estimación y deduplicación; previsión, alertas, acumulación temporal. Posibles NDVI/pasturas con datos autorizados y limitaciones explicadas.

### 5.2 Ganadería: cría, recría, invernada, feedlot, cabaña
Stock actualizado por categoría, raza, sexo, edad, estado fisiológico, procedencia, propietario, campo/potrero/rodeo. Altas, compras, ventas, nacimientos, muertes con causa si conocida, ajustes justificados, transferencias, cambios de categoría/rodeo/potrero. Inventarios agregados e individuales y migración controlada a individual. Ficha y genealogía opcional, historial, trazabilidad, condición corporal, alertas, destete, selección, inventario y auditoría.
Sesión de manga: crear sesión con objetivo, identificar por EID ingresado manualmente o importado, registrar pesada y otros eventos compatibles, asignar lote, revisar y confirmar, manejo de animal desconocido, duplicados, corrección, importación y cierre. Pantalla de operación rápida, usable offline.
Pesadas individuales y de rodeo, peso bruto/neto según método, origen, fecha, curva, GDM/ADPV con intervalos válidos, peso objetivo, proyección con supuestos, dispersión, selección de venta, comparación de lotes. No calcular GDM con fechas iguales o identidades distintas sin explicitar estimación.
Feedlot: corrales, raciones, formulación/configuración con profesional, suministro, consumo, materia seca, disponibilidad, días de encierre, conversión, costo alimentación/kg, resultados y cierres. Pastoreo: disponibilidad y ocupación, rotación, carga, descansos y seguimiento de potreros. No emitir recomendaciones veterinarias o nutricionales peligrosas ni dosis sin datos y revisión profesional.

### 5.3 Sanidad y reproducción
Calendario, campañas, vacunas, antiparasitarios, tratamientos, tacto, sangrado, servicio natural/IA, inseminación, preñez, parición, abortos, destete, estado de vientre y toros, índices productivos, alertas de vencimiento/retiro cuando corresponda bajo fuente oficial/etiqueta y veterinario. Catálogo sanitario propio, lote/vencimiento/dosis/unidad/vía/responsable, adjuntos, stock y costo integrados, sin confirmar diagnósticos por IA. Accesos directos por voz: vacunación, tacto, sangrado y manga. Protocolos configurables, no inventar requisitos SENASA.

### 5.4 Identificación animal y caravanas electrónicas, sin integración de lector
La conexión directa con lectores Gallagher u otros dispositivos queda EXCLUIDA del alcance actual por decisión del fundador. No implementar Bluetooth, USB/serie, SDK, API propietaria, sincronización en vivo ni simuladores de lector; no condicionar ninguna fase, prueba de aceptación o fecha de lanzamiento a hardware. No eliminar la identidad electrónica: cada animal puede contar con EID como identificador de texto estable, además de caravana visual e identificador interno. Validar duplicados y conservar ceros, historial y trazabilidad.
Permitir alta y consulta manual por EID, incluso por voz con confirmación de dígitos, y un importador genérico CSV/XLSX para datos de animales, eventos y pesadas ya exportados por el usuario, independiente de marca. Mapeo revisable, validación de fecha/unidad/peso, coincidencias, vista previa, deduplicación y errores recuperables. No exigir archivos de un fabricante específico. No prometer lectura remota de RFID con el dron; la identidad individual en imágenes solo puede vincularse si existe evidencia verificable y revisión humana. La integración de hardware podrá considerarse en una versión futura únicamente por nueva decisión explícita del fundador.

### 5.5 EstancIA Vision: conteo, estimación de peso y monitoreo con drones
Producto original independiente a nivel técnico y nativo a nivel experiencia, sin depender de GanaderIA ni copiar su código, algoritmos propietarios, diseño, marca o materiales. Inspiración funcional: conteo y estimación de peso sin balanza durante uso cotidiano. Usar filmaciones DJI 4K como punto de partida, comprobar modelos y metadatos realmente soportados. No se requiere SDK de vuelo para la primera etapa. La app no opera ni pilota aeronaves inicialmente; importación de video desde SD/app y asociación a misión/rodeo/potrero. Carga resumible, cola, progreso, resultados y revisión.
Pipeline conteo:
- ingesta, verificación de resolución, duración, FPS, integridad y metadatos; extracción eficiente de frames, calidad, distorsión y movimiento de cámara.
- detección/segmentación bovina por modelo con licencia comercial; comparar opciones; tracking temporal con IDs de trayectoria (no EID), compensación de cámara, deduplicación y conteo por línea/región de interés o mosaico de recorrido apropiado. No sumar cada frame; tratar oclusiones, reentradas, crías, pelajes, densidad, sombras, animales parcialmente visibles.
- visualizar video anotado, intervalos, revisar manualmente, registrar confianza, errores y motivo de rechazo; exportar CSV/PDF y reconciliar con stock solo tras aprobación. No crear animales individuales ficticios.
Pipeline estimación de peso:
- protocolo repetible de captura cenital, iluminación, geometría, resolución, distancia al animal, calibración intrínseca de cámara y corrección óptica; objeto de dimensiones conocidas o control geométrico propio, sin copiar diseños protegidos. Telemetría/altura por sí sola no garantiza escala métrica debido a relieve, postura y óptica.
- segmentación, puntos anatómicos, dimensiones geométricas (longitud, anchura, área, proporciones), métricas de calidad; explorar reconstrucción 3D/multivista o sensores de profundidad si aportan evidencia. Evaluar postura y orientación; rechazar detecciones de baja calidad. Comparar regresión geométrica simple, modelos de árboles y redes multimodales según datos. Reportar intervalo de predicción, modelo/versión, calidad y unidades.
- No queremos llevar ganado a balanza para cada operación ni imponer pesadas adicionales como dependencia cotidiana. Comenzar con investigación de datasets de peso vivo pareados con imágenes útiles, autorizados y licenciados, y aprovechar registros históricos solo si se pueden asociar correctamente con imágenes y fechas. Si no existe dataset válido para nuestras condiciones, no inventar etiquetas ni usar pseudo-pesos como verdad. La validación absoluta del pesaje requiere datos de referencia pareados independientes (p.ej. registros de pesadas rutinarias ya disponibles, estudios de terceros o un protocolo autorizado). Diseñar esa validación y explicar qué falta; no bloquear el desarrollo de conteo, importación y revisión.
- Splits por animal, fecha, rodeo, establecimiento y condición de captura para evitar leakage. Métricas count MAE/error relativo y discrepancia por lote, detección precision/recall/mAP, tracking IDF1, peso MAE/RMSE/MAPE, sesgo, errores por raza/categoría/rango, cobertura de incertidumbre. Reportar resultados reales, tamaño muestral y límites; meta inicial de investigación conteo con error <=1% en protocolo validado y peso MAPE <=5% si evidencia lo permite. Metas, NO promesas ni cifras logradas. Comparar peso estimado medio de lote vs individual. Rechazo de inputs fuera de distribución; no usar resultados experimentales para facturación ni venta por kg.
- Modelo Registry: versión, dataset, licencia, parámetros, fecha, métricas, reproducibilidad, aprobador, rollback y monitoreo drift. Retener videos según consentimiento/contrato, cifrar y aislar por tenant. Consentimiento opt-in y acuerdo para usar datos ajenos en entrenamiento, no compartirlos automáticamente entre productores.
- Pantalla fluida Nueva misión: seleccionar campo/potrero/rodeo, subir video, tipo conteo o estimación, revisión, visualizar resultados y confirmar registro. App offline conserva archivos localmente y sincroniza después. Reportes con cantidad, promedio, suma estimada, histograma, confianzas, diferencias contra stock, fecha y notas. Seguimiento temporal agregado; individual solo con identidad verificada de manera no ambigua. Alertas de discrepancia como propuestas, sin cambios silenciosos.
- Futuro: monitoreo aéreo de distribución, comportamiento o anomalías como alertas no diagnósticas, drones autónomos sólo tras auditoría de compatibilidad, permisos/reglas ANAC vigentes, seguridad y bienestar animal. No incluir automatización de vuelo no validada. Mantener distancias y procedimientos seguros, operador capacitado y requisitos locales. No inferir identificación RFID desde una cámara.
- Entrega por hitos: ingestión y UI funcional -> conteo reproducible con dataset licenciado -> pesos experimentales solo con modelo válido -> validación externa -> beta de campo -> lanzamiento. Si no hay pesos reales, no devolver kg ficticios; mostrar no disponible. Permitir integración mediante API con otros ERPs en el futuro.

### 5.6 Agricultura
Campañas, lotes agrícolas asociados a geometría/potreros, cultivo/variedad, superficie, fechas, rotaciones, siembra, fertilización, fitosanitarios, labores, cosecha, rendimiento, existencias de granos, transporte, venta, contratos, costo y margen bruto por ha/campaña. Plan vs ejecución, maquinaria/contratistas, insumos por unidad/ha, stock y costos, documentos. Aplicaciones agronómicas registran datos autorizados, sin recomendación automática de uso químico o dosis no validada. Distinguir lote agrícola de lote de hacienda y lote de inventario. Estimar hectáreas sembradas por campaña, evitar doble contabilización según regla comercial publicada.

### 5.7 Inventario, depósitos y compras
Catálogos tipados y subcategorías coherentes, búsqueda contextual, unidades y conversiones permitidas, múltiples depósitos, lotes/series, vencimientos, trazabilidad, entradas/salidas/traslados/consumo, inventario físico y ajustes aprobados; mínimos, alertas y costo con método definido. Forrajes/rollos con unidad/masa opcional y diferenciar cantidad de peso. Compras con solicitud, proveedor, orden, recepción parcial, factura, crédito, anticipo y pago; reconciliar cantidad y valor, no duplicar movimientos. Transferencias internas con origen/destino. Reportes de vencimiento, uso y valoración.

### 5.8 Maquinaria e infraestructura
Maquinaria, vehículos, herramientas, identificación, kilometraje/horómetro, consumo combustible, servicios, repuestos, mantenimientos preventivos/correctivos, alertas, costo por hora/km/ha, asignación a tarea/labor/campo, disponibilidad, averías. Aguadas, molinos, alambrados, corrales, instalaciones y estados/tareas de mantenimiento. Libro de actividad y documentos.

### 5.9 Equipo y tareas
Personas, roles, permisos, contratistas, jornales, asistencias operativas y costos (no simular liquidación laboral oficial), tareas recurrentes, calendario, responsables, prioridad, campo/potrero, checklist, fotos, audio, dependencias, estados asignada/en curso/bloqueada/completada, aprobación y notificaciones. Operario ve qué necesita hacer, no módulos contables irrelevantes. Control de tiempos y costos por tarea. Privacidad de datos personales.

### 5.10 Ventas, transporte y marketplace
Compradores, vendedores, proveedores, productos y servicios, cotización, oferta privada, negociación, orden, comprobantes, recepción/entrega y conciliación. Comercialización directa de ganado con categoría, cantidad, pesos con origen, ubicación no expuesta sin autorización, documentación y condiciones. Marketplace futuro módulo comercial: productores publican búsqueda/oferta; transportistas/camioneros registran flota, capacidad, disponibilidad, rutas y cotizan fletes; contratación, estado, comprobantes, reseñas verificadas, moderación, disputas. Permisos y datos mínimos, no compartir automáticamente datos internos. No prometer escrow/pagos custodiales sin proveedor legal y regulación comprobada; si se agrega usar proveedor externo autorizado.

### 5.11 Finanzas, tesorería y contabilidad
Finanzas operativas conectadas con producción: ventas/compras, ingresos/gastos, cuentas por cobrar/pagar, vencimientos, facturas, notas de crédito, anticipos y pagos parciales, fondos/caja/bancos con monedas ARS/USD, tipo de cambio con fuente/fecha, transferencias, conciliación bancaria, diferencias de cambio y reversos. Imputación por empresa, establecimiento, campaña, actividad, rodeo, categoría y centro de costo según regla; no duplicar costo por centro. Dinero DECIMAL/enteros mínimos, balances por moneda, signos y redondeo explícitos. Contabilidad de partida doble, plan de cuentas configurable, asientos balanceados, trazabilidad a comprobantes, cierres, contraasientos, libro diario/mayor y reportes. Costos de producción/kg, margen, flujo de caja y proyecciones con supuestos visibles. Documentos fiscales e integración ARCA/SENASA solo con especificaciones y credenciales oficiales validadas; no afirmar cumplimiento fiscal automático ni crear certificados reales simulados. Exportación a contador.
Operaciones económicas de alto impacto por voz requieren revisión, permisos y aprobación antes de ejecutar, nunca transferir fondos desde un audio ambiguo.

### 5.12 Documentos, notificaciones y reportes
Archivos vinculados a actores/animales/rodeo/campaña/compra/tarea/contabilidad, fotos, PDFs, comprobantes, contratos y exportaciones. OCR solo como borrador revisable. Encriptación, acceso temporal, auditoría. Alertas centralizadas con prioridad, preferencias y deduplicación (sanidad, clima, vencimiento, stock, ventas, tareas, desfase visión, documentos, conciliación). Notificaciones in-app/push/WhatsApp con opt-in y proveedores verificados. Reporte periódico WhatsApp/PDF con actividad, stock, lluvias, tareas, novedades y métricas sin exponer datos a personas no autorizadas. Exportaciones CSV/XLSX/PDF, permisos, filtros, moneda y fecha. Importadores con previsualización, validación de errores por fila, rollback y no duplicación.
Analytics: dashboard productivo, económico y operativo, KPI por rol, filtros y drill-down. Indicadores definidos, trazables y diferenciados si son previstos/estimados vs reales.

## 6. EstancIA IA: voz nativa en la aplicación, prioridad máxima (WhatsApp opcional)

La aplicación debe tener su propio asistente de voz integrado: botón de micrófono central accesible desde cualquier módulo, grabar/soltar/pausar/cancelar, transcripción editable, respuesta hablada y visual, historial, aclaraciones conversacionales, confirmaciones in-app y salto a la ficha o acción realizada. El usuario nunca necesita abrir WhatsApp para operar. Probar permisos de micrófono, interrupciones, ruido, conexión lenta, accesibilidad y lectura de respuestas. Implementar notas de voz primero; conversación dúplex en tiempo real como ampliación tras medir latencia y costos. El sistema debe ser un asistente experto en gestión agropecuaria, sin sustituir al profesional. Debe entender español rioplatense, audios con ruido, mensajes encadenados, números hablados, fechas relativas a la zona horaria del campo (Argentina: UTC-3 según configuración), unidades y contexto. Memoria limitada al usuario y tenant autorizado; no transferir datos entre cuentas. Conexión a base real mediante herramientas tipadas con JSON schema, no acceso indiscriminado.

Arquitectura: capturar audio -> transcribir (modelo/proveedor intercambiable, manejar errores) -> detectar intención -> extraer entidades -> resolver contra catálogo, contexto y permisos -> validar reglas -> generar propuesta -> pedir aclaración/confirmación cuando aplique -> ejecutar el mismo servicio que UI -> auditar y responder texto/audio según canal y preferencia. Consultas informativas permitidas directo. Acciones simples reversibles pueden confirmarse mediante confirmación proporcional configurada; alto riesgo, movimientos masivos, cambios financieros, bajas, stock y publicación requieren resumen y confirmación explícita, eventualmente aprobación adicional. Los botones/respuestas de confirmación deben caducar, ser idempotentes y estar ligados a actor/tenant/payload. No prometer que un audio fue guardado si no hay commit. OCR y documentos se tratan como entrada no confiable, protección prompt injection.

Ejemplos obligatorios de tests conversacionales:
- “Pasé 120 novillitos del bajo al potrero 7 esta mañana”. Resolver campo/potrero/rodeo, mostrar efecto y confirmar según regla.
- “Vacunamos 80 vaquillonas contra carbunclo en el lote 5”. Preguntar producto/lote/dosis si falta; no inferir.
- “Agregá 20 rollos de alfalfa al galpón norte”. No ofrecer carbunclo, registro y unidad contextual.
- “¿Cuánto llovió en mayo y cuántos vientres tenemos?” Filtrar y responder con fuente/fecha.
- “Tacto de 150: 137 preñadas, 13 vacías” Validar totales, campaña/rodeo, vinculación individual si existe y registrar.
- “Corregí la pesada de ayer de la caravana 000123 a 245 kilos” Resolver si hay varias pesadas, no perder ceros, auditar revisión.
- “Vendimos 40 terneros” Pedir datos esenciales; no inventar comprador, peso, precio, IVA, cobro.
- “Cargá el video de dron de la recorrida de esta mañana” Guiar a archivo/cola, confirmar misión y estado, no fingir procesamiento.
- “¿Cuántas cabezas contó el dron ayer y qué diferencia hay con nuestro stock?” devolver conteo, fecha, confianza, comparación y referencia.
- “¿Cuánto gastamos en recría?” Aclarar período y criterio si falta; no confundir egresos de caja con costo devengado.
- Negaciones, cambios de opinión, audios fragmentados, mensajes repetidos, ambiguos, sin permiso, sin stock y offline.

WhatsApp: integrar mediante WhatsApp Business Platform oficial con proveedor adapter, verificación webhooks, descarga segura de media, deduplicación, vinculación explícita de teléfono y usuario/tenant, selección de campo si hay varios, plantillas/ventanas de mensajería y opt-in según políticas vigentes verificadas antes de implementar, revocación. La web/app y WhatsApp consumen la misma API. Nunca pedir códigos/secretos por chat ni publicar información privada en grupos sin flujo autorizado. Sin credenciales usar mocks exclusivos para tests y estado pendiente visible. Offline app: grabación durable, cola con transcripción local si capacidad/privacidad permiten, en caso contrario sincronizar al volver conexión; mostrar pendientes y confirmación posterior.

## 7. Experiencia visual y diseño

Diseño editorial premium, contemporáneo, original. Referencia de calidad: una aplicación profesional creada para trabajadores del campo, no un panel SaaS genérico. Paleta propuesta: blanco cálido, carbón, verde campo oscuro y acentos tierra moderados. Tipografía legible, mapas protagonistas, iconografía semántica, datos jerarquizados. Nada de degradados arbitrarios, tarjetas repetitivas, adornos superfluos, botones decorativos o KPI sin contexto. Tokens semánticos, WCAG AA como objetivo, navegación por teclado, contraste al sol, objetivos táctiles amplios, soporte lectores y responsive real.

Web desktop: Inicio; Operación (ganadería, agricultura, mapa, sanidad, maquinaria, inventario, tareas); Administración (compras/ventas, finanzas, contabilidad, documentos); Análisis; EstancIA Vision; configuración por rol. Evitar exponer toda la jerarquía a la vez. Selector persistente de empresa/campo, búsqueda global, centro de acciones rápidas y asistente de voz siempre accesible.
App móvil: cinco destinos propuestos Inicio, Mapa, Voz/Acciones, Operación, Más (validar en prototipo navegable y pruebas); roles diferentes ven lo relevante. Voz central e inmediata, sin obligar a navegar. El inicio prioriza tareas y alertas reales. Acciones rápidas configurable por rol. Formularios breves, autocompletado fiable, edición segura, datos opcionales colapsados, unidad contextual.
Onboarding: crear organización, empresa, campo, importar mapa y stock o modo demo aislado, invitar equipo, configurar voz nativa e integraciones; WhatsApp opcional. Progresivo, sin obligar a completar todos los módulos. Probar personas reales: dueño, encargado, recorredor, administrativo. Flujo de manga con manos ocupadas y sol; carga offline; usuario con poca familiaridad digital. Criterios: sin >3 pasos innecesarios para acciones frecuentes; objetivo de registro simple por voz en una interacción más confirmación si lo permite el contexto. Test de usabilidad real y corregir resultados, no declarar métricas sin medir.

## 8. Producto SaaS, monetización y configuración

Multiempresa/multicampo/multiusuario desde inicio, no bifurcar por cliente. Dos planes configurables como propuesta: Ganadería y Producción integral/mixta (validar nombres, límites y pricing con fundador). Dos meses iniciales gratuitos según requisito anterior. Facturación mensual por cabezas y hectáreas agrícolas según fórmula y fecha de corte publicadas, límites por plan y hasta 20 usuarios como hipótesis comercial configurable. USD 20/mes fue una referencia exploratoria, no fijar ni garantizar precio; simular propuestas, hacer análisis de costos de IA, audio, GPU, storage, mensajería y mapas. Plan/entitlement separado de permisos. EstancIA Vision puede ser add-on por procesamiento o incluido según plan; definir unidad, presupuesto máximo, cuotas, avisos y evitar cobros inesperados. Sin integración de pagos real hasta autorización, proveedor y acuerdo. Trial, renovación, expiración, cancelación y acceso/exportación de datos según política. Nunca impedir acceso a datos históricos por un error de cobro. Feature flags y plan limits server-side.

## 9. Plan de ejecución y criterios de paso

No parar tras generar un plan. Implementar por cortes verticales con commits pequeños, pruebas y documentación. Completar primero infraestructura reusable, luego entregar flujos reales de principio a fin; el alcance completo permanece en backlog trazable.

Fase 0 — proyecto nuevo, diagnóstico y diseño: iniciar repo separado, mapa de dominio, ADRs, glosario, diagramas, matriz requerimiento -> entidad -> endpoint/herramienta voz -> UI -> test, riesgos e integraciones, backlog por prioridad. CLAUDE.md persistente y STATUS.md de sesión. Decidir versiones verificables. 
Fase 1 — plataforma: auth, multi-tenant, permisos, storage, DB, API, eventos, design system, web/móvil, modo local, sincronización base, CI; campos/potreros y una primera acción end-to-end por texto/voz. Probar cross-tenant y offline.
Fase 2 — núcleo ganadero: animales/rodeos, stock, movimientos, manga, pesadas, sanidad y reproducción, inventario/rollos; costeo e integración de eventos básicos; identificación EID manual e importador genérico; voz nativa ya conectada a servicios reales en modo dev, WhatsApp complementario si hay credenciales y tiempo sin retrasar el núcleo, credenciales externas pendientes declaradas. Pruebas de campo con datos sintéticos.
Fase 3 — EstancIA Vision: misión, importación, procesamiento, dataset/límites/licencias, conteo y revisión; pipeline de peso condicionado a datos de referencia, informe de métricas y plan de validación independiente. Puede avanzar en paralelo a otros módulos sin fingir integración o métricas.
Fase 4 — agricultura, equipo, tareas, maquinaria, lluvias, compras, ventas, documentos, notificaciones, mapas e integración de costos. Cada actividad propagada a afectados; extender herramientas de voz y tests por módulo.
Fase 5 — tesorería, contabilidad, reportes, proyecciones, conciliación y marketplace/fletes; permisos económicos, estados y eventos.
Fase 6 — SaaS, configuración, importación/exportación, planes y billing adapter, gestión de cuotas, auditoría transversal, hardening, pruebas de accesibilidad, rendimiento, datos de prueba y beta piloto. Despliegue solo con autorización del fundador y credenciales adecuadas.
Fase 7 — validación real con productor/encargados, videos/datasets reales autorizados, exactitud de Vision, seguridad y restauración. Ajustar según feedback. Módulos pendientes de proveedor o validación quedan bloqueados para producción, no se presentan como 100%.

## 10. QA y auditoría independiente

Antes de considerar cada módulo terminado: dominio (unit tests/invariantes), integración DB/RLS/storage/API, E2E web y rutas críticas móviles, tests de permisos (tenant A vs B), concurrency/idempotencia y offline sync, casos negativos y recuperación, accesibilidad, migraciones en DB limpia, importadores, seguridad de archivos y eventos, errores externos. Cubre escritura por voz de todo proceso y paridad con UI, casos conversacionales por módulo. Pruebas finanzas: partida doble, conciliación y reversión, exactitud monetaria, doble pago impedido. Tests de ganado: conservación de stock, EID duplicado, movimientos, reversión. Tests Vision: clips sintéticos para pipeline no para métricas, datasets reales licenciados para evaluación, reproducibilidad, fallos de archivo, GPU unavailable, cancelación y retry sin duplicados. Pruebas de identificación EID manual e importación genérica con archivos de ejemplo y duplicados; no hay pruebas de hardware de identificación en este alcance.
Revisión de producto como auditor independiente: intenta romper flujos, no aceptar despliegue por número de tests, no esconder fallos ni reemplazar asserts con mocks vacíos. Incluye evidencias reproducibles de comandos/resultados, bugs y severidades. Cero fallos P0/P1 abiertos antes de declarar release. Targets de latencia y dispositivos se fijan con entorno documentado y se miden. No inventes métricas. 
Verifica que toda pantalla crítica tenga acciones conectadas/errores/estados vacíos reales y que botones funcionen. Verifica cada alta, edición, relación y reporte con permisos. Las reglas de negocio nunca se duplican descontroladamente entre frontend, IA y backend.

## 11. Entregables y forma de trabajar con Agustín

1. Crea CLAUDE.md con reglas permanentes y docs/PRODUCT_SPEC.md (esta especificación preservada), docs/DOMAIN.md, docs/ARCHITECTURE.md, docs/INTEGRATIONS.md (capabilities y verificación), docs/SECURITY.md, docs/OFFLINE.md, docs/VOICE.md, docs/VISION_VALIDATION.md, docs/QA.md, docs/DECISIONS.md y STATUS.md. Backlog/matriz de trazabilidad con estados: pendiente, iniciado, implementado, probado, validado en entorno real, bloqueado. No confundirlos.
2. README con pasos exactos de desarrollo local, variables .env.example sin secretos, migraciones, seeds demo, comandos, builds web/app y worker de visión, CI. README operativo para dueño no técnico. Separar entorno demo de datos reales.
3. Checkpoints Git regulares locales, commits descriptivos, backups y release manifests. No publicar repos, hacer push remoto, borrar proyectos, comprar servicios, provisionar nube, enviar WhatsApps reales, compartir datos de hacienda o ejecutar acciones irreversibles sin autorización. Dentro del repo nuevo avanza sin pedir aprobación por cada edición reversible; respeta permisos de herramientas y detente ante un bloqueo real. No intentar evadir controles. Si se agota el contexto, actualizar STATUS.md con siguiente tarea exacta, riesgos y comandos para continuar.
4. En cada cierre: qué cambió, comandos/tests con resultados reales, qué falta, bloqueos/decisiones, next step. Si no puedes acceder al sistema de archivos o terminal desde el chat, dilo y entrega instrucciones para Claude Code, sin afirmar que implementaste.
5. No obligar al fundador a descargar/instalar o probar ZIPs a mitad de desarrollo salvo que expresamente quiera un piloto; sí preparar entorno y ejecutar tests de forma continua. Cuando se requiera hardware, datos, revisión de campo, credenciales o costos reales, enumerar los insumos precisos y pedirlos en el hito correspondiente. No confundir desarrollo con lanzamiento.
6. Auditoría final por flujos reales y matriz completa. Cualquier función sin credenciales/datos/hardware no puede marcarse como validada. Diferenciar implementación, integración, aceptación y disponibilidad comercial.

## 12. Matriz de dificultad y riesgo técnico (evaluación inicial, no promesa)

Clasifica cada requisito y mantén la matriz actualizada con evidencia. Dificultad 1-5, de implementación relativamente abordable a I+D/alto riesgo; no confundas un formulario con un módulo completo y validado.

| Funcionalidad | Dificultad | Dependencia y riesgo crítico |
|---|---:|---|
| Tareas, personal operativo, documentos, notificaciones | 2 | UX, permisos, archivos y estados |
| Inventario tipado, catálogo, lluvias manuales | 2-3 | Unidades, movimientos, conciliación |
| Mapas GIS y edición manual | 3 | Licencia, geometría, georreferenciación |
| Ganadería, sanidad, reproducción, agricultura, maquinaria | 3-4 | Invariantes, sesiones, costos y eventos relacionados |
| Lluvias automáticas | 3 | Proveedor, localización y distinguir medición/estimación |
| Voz nativa: grabar, transcribir, consultar | 2-3 | STT, UX móvil, conectividad y privacidad |
| Voz nativa que ejecuta todos los procesos de negocio | 4 | Herramientas tipadas, resolución, permisos, confirmación y pruebas |
| Identificación por EID e importación genérica CSV/XLSX | 2-3 | Formatos de archivos, validación, deduplicación y trazabilidad |
| WhatsApp complementario | 3 | Credenciales, plantillas, webhooks, opt-in |
| Offline y sincronización de datos complejos multiusuario | 5 | Consistencia, conflictos, reintentos, stock y revocación |
| Finanzas, contabilidad y costeo integral | 5 | Reglas, partida doble, trazabilidad, concurrencia, períodos |
| Detectar potreros automáticamente a partir de foto de plano | 4 | Variación de imágenes, calibración, revisión humana |
| Vision: conteo de ganado con drones | 4 | Datasets, tracking, oclusiones, validación de campo |
| Vision: estimación confiable de peso mediante dron | 5+ I+D | Escala/óptica, pesos pareados para validación, generalización, intervalos |
| Visión + EID identidad individual automática | 5+ I+D | La cámara no lee RFID; exige protocolo de asociación verificado |
| Marketplace/fletes y suscripciones | 3-4 | Flujos multiempresa, permisos, moderación, proveedores |

Fuera de alcance: integración de lectores electrónicos de cualquier marca. Mantener identificación EID manual y carga genérica de archivos; no iniciar investigación de SDK, APIs o Bluetooth.
Orden inicial de reducción de riesgos: 1) núcleo de datos/roles/eventos e inventario bien tipado + asistente voz nativo; 2) módulo ganadero completo y prueba de identificación EID e importación genérica; 3) cola offline y sincronización, con requisitos desde el día uno; 4) conteo aéreo reproducible y experimentos de peso independientes; 5) expansión de dominios y contabilidad rigurosa. No es una reducción de alcance: es validación temprana de los riesgos.

## 13. Primera instrucción de ejecución

Lee este documento completo y las reglas del entorno. No comiences por crear una home vistosa ni reutilices un repo viejo. Si estás en un chat sin terminal, crea un plan de ingeniería accionable y un prompt de inicio para Claude Code, indicando la limitación. Si estás en Claude Code con una carpeta nueva autorizada, confirma con inspección que está vacía o preparada; nunca sobrescribas datos. Crea el plan, ADR, CLAUDE.md y matriz, y empieza inmediatamente la Fase 1 por una rebanada vertical completa: organización/campo, permisos, inventario contextual de rollos, evento auditado y consulta/alta por voz o texto que use el mismo servicio, con tests y un cliente móvil/web funcional. Después continúa con el backlog en orden, sin detenerte a pedir permiso por decisiones reversibles y documentadas. Si falta una credencial, implementa el contrato y tests de sandbox, marca el bloqueo de integración real y continúa con trabajo no dependiente. No te limites a responder con teoría. No declares una funcionalidad terminada sin pruebas.

## Anexo A: Sistema Integral de Costos y Rentabilidad

Agregado por Agustín González Cutre el 23 de diciembre de 2026. Amplía la sección 5.11 y no reemplaza nada de lo anterior.

Quiero reforzar especialmente el Sistema Integral de Costos y Rentabilidad. Debe ser uno de los pilares fundamentales de EstancIA y estar completamente conectado con la producción, la administración, la tesorería, la contabilidad y la gestión impositiva.

### A.1 Costos ganaderos

- Costo por animal, categoría, rodeo y potrero.
- Costo por kilo producido.
- Costo por ternero nacido y destetado.
- Costo de cría, recría, invernada y feedlot.
- Costos de alimentación, sanidad, reproducción, personal, maquinaria, pasturas, arrendamientos y transporte.
- Rentabilidad por animal, rodeo y ciclo productivo.
- Proyección de costos, resultados y márgenes futuros.

### A.2 Costos agrícolas

- Costo por hectárea, lote, cultivo y campaña.
- Semillas, fertilizantes, fitosanitarios y labores.
- Costos de maquinaria propia y contratada.
- Costo de cosecha, transporte y almacenamiento.
- Costo por tonelada producida.
- Margen bruto y rentabilidad por campaña.

### A.3 Motor de costos transversal

Implementa un sistema de centros de costo jerárquicos y configurables que permita distribuir gastos por empresa, establecimiento, actividad, potrero, rodeo, maquinaria, campaña y unidad productiva. Debe contemplar:

- Costos directos e indirectos.
- Costos fijos y variables.
- Costos reales y presupuestados.
- Costos devengados y efectivamente pagados.
- Amortizaciones.
- Distribución proporcional de gastos compartidos.
- Valorización de inventarios.
- Monedas ARS y USD.
- Costos de oportunidad, identificados separadamente de los costos contables.
- Evolución histórica y comparaciones entre períodos.

### A.4 Automatización

Cada operación que tenga un impacto económico debe alimentar automáticamente el sistema de costos. Una factura, una vacunación, el consumo de rollos, una reparación de maquinaria o una labor agrícola deben generar las imputaciones correspondientes sin duplicar registros ni gastos. El usuario deberá poder corregir las imputaciones con permisos y trazabilidad.

### A.5 Inteligencia artificial económica

El asistente de voz deberá ser capaz de analizar los costos y responder preguntas como:

- ¿Cuánto me cuesta producir un kilo de carne?
- ¿Cuál es mi rodeo más rentable?
- ¿Cuánto me cuesta mantener una vaca por año?
- ¿A qué precio tendría que vender para alcanzar determinado margen?
- ¿Dónde están aumentando mis costos?
- ¿Qué actividad tiene mayor rentabilidad?
- ¿Cuánto capital tengo inmovilizado en hacienda e inventarios?

Todas las respuestas deben basarse en datos reales, fórmulas verificables y supuestos explícitos.

### A.6 Análisis y simulación

Desarrolla herramientas para simular escenarios productivos y económicos, modificar precios de venta, costos de alimentación, ganancias de peso, rendimientos agrícolas y tipos de cambio, y comparar resultados sin alterar la contabilidad real. Incorpora dashboards económicos, comparaciones históricas, alertas por desviaciones presupuestarias y proyecciones de rentabilidad.

Integra estos requisitos en el documento maestro, la arquitectura, el modelo de datos, el roadmap y la matriz de pruebas. Cada operación se registra una sola vez, todos los módulos están conectados y todo debe poder gestionarse mediante el asistente de voz nativo.
