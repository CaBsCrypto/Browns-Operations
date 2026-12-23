# Ciclo de desarrollo continuo — Brown’s Operations

**Objetivo:** completar 50 pasos posteriores al Core v0.2, con entregables pequeños, revisión y evidencia reproducible. Los siete sprints son grupos de trabajo, no promesas de duración.

## Roles operativos

- Product Owner: Cristian define prioridades, alcance comercial y aceptación de gates externos.
- Project Manager: OctavIa organiza dependencias, PRD, riesgos, entregables y comunicación.
- Scrum Master: rol de coordinación por iteración; limita trabajo en curso a un paso principal, registra impedimentos y conduce retrospectiva.
- Development: implementa el paso en cambios pequeños y prueba regresiones.
- QA/reviewer: revisa cambios contra criterio, seguridad, datos y regresión; si no existe revisor independiente disponible, registrar auto-revisión explícitamente y no simular aprobación independiente.

Para cada iteración, PM selecciona el primer paso desbloqueado; Scrum Master prepara objetivo, criterios y bloqueos; Development implementa; QA verifica; si falla, vuelve a Development y repite. Si pasa, revisión documental, commit con ID, verificación del SHA remoto y actualización de estado/evidencia; luego elegir siguiente paso. Un paso bloqueado por cliente/hardware/datos reales no se declara terminado: continuar con otro paso independiente y registrar el motivo.

**Flujo:** Backlog → Ready → In progress → Review → QA → Done (commit verificado) → retrospectiva → siguiente. Fallo → Fix → retest. Bloqueo → Blocked con condición de desbloqueo. 

## Definition of done

1. Criterio de aceptación escrito y dependencia resuelta o alcance de prueba explícito.
2. Código, pruebas unitarias/integración y smoke test por flujo cuando aplique. Build y typecheck correctos; repetir la suite existente. Para rendimiento, registrar medición comparable, no mejora supuesta.
3. Revisar diff, permisos por tenant/sede, idempotencia, manejo de errores, datos y secretos. No copiar material privado ni publicar credenciales.
4. Registrar SHA base, comandos/resultados, tipo de evidencia (sintética, QA real o validación física), limitaciones, y próximo paso. Un commit pequeño por mejora coherente; ref sin force, comprobar SHA remoto. No mezclar trabajo ajeno. Una fase con gates externos no cerrados queda parcial.
5. Actualizar el registro de ejecución y PRD/checklist; comunicar cambios relevantes y bloqueos accionables, no cada intento fallido. Si una regresión ocurre, reabrir el paso y corregir antes de avanzar.
6. No habilitar despliegues automáticos, workers, pagos, hardware, datos biométricos reales, comunicaciones externas ni gastos sin autorización correspondiente. Las pruebas deben usar datos sintéticos y QA aislado; piloto oficial y comercialización necesitan aceptación expresa y validación aplicable.

## Fuente de verdad

Este backlog define los pasos y sus criterios. El registro EXECUTION.md conserva el estado verificable por paso. El roadmap general y PRD maestros conservan la visión. Registrar cualquier cambio de prioridad sin borrar la evidencia previa.

## Backlog: 50 próximos pasos

## Sprint 1 · Core seguro

| ID | Módulo | Entrega | Depende de | Criterio de aceptación |
|---|---|---|---|---|
| BO-01 | Core | Contrato de sesión y contexto de servidor | — | Identidad y organización se obtienen del servidor; headers/body manipulados no elevan permisos. |
| BO-02 | Core | Adaptador de autenticación | 01 | Sesión expirada, ausente y revocada denegada; integración real solo tras elegir proveedor. |
| BO-03 | Core | Unidad de trabajo PostgreSQL | 01 | Contexto de tenant por transacción; rollback y reutilización de conexión sin fuga. |
| BO-04 | Core | API y validación de dominio | 01,03 | Errores tipados, límites de entrada, 401/403/404 sin revelar otra empresa. |
| BO-05 | Core | Administración de organizaciones y sedes | 02,04 | Alta y edición autorizadas; dos empresas sintéticas aisladas. |
| BO-06 | Core | Gestión de usuarios y roles | 02,04 | Invitación de prueba, revocación, cambios auditados y sin autoescalamiento. |
| BO-07 | Core | Auditoría consultable y trazabilidad | 03,04 | Eventos append-only, paginados, filtrados y sin secretos. |
| BO-08 | Core | Puerta QA de plataforma | 01–07 | Suite completa, build, restauración en QA aislado y sesión real comprobada antes de piloto. |

## Sprint 2 · Personas y asistencia

| ID | Módulo | Entrega | Depende de | Criterio de aceptación |
|---|---|---|---|---|
| BO-09 | People | Directorio y ficha laboral | 03,04 | Alta y baja sintéticas con permisos y sede; datos sensibles minimizados. |
| BO-10 | People | Turnos y calendario | 09 | Cruce de medianoche, zona horaria, descansos y cambios históricos. |
| BO-11 | People | Marcaciones persistentes | 09,03 | Entrada, inicio/fin de descanso y salida válidas; eventos inmutables. |
| BO-12 | People | Idempotencia y recibos | 11 | Mismo evento no duplica; payload discordante se rechaza; recibo recuperable. |
| BO-13 | Access | Tótem compartido y credenciales alternativas | 09,11 | QR/código y selección explícita; confirmación y retorno a inicio; sin biometría simulada etiquetada como real. |
| BO-14 | People | Historial y excepciones | 11,12 | Hora de dispositivo, de servidor y sincronización diferenciadas; sin inferir marcaciones. |
| BO-15 | People | Correcciones y solicitudes | 14 | Original intacto; aprobación autorizada, motivo y trazabilidad. |
| BO-16 | People | Reportes y exportación | 14,15 | Conciliación de cuatro tipos de evento; CSV por permisos; historial propio. |
| BO-17 | Access | Contrato de verificación 1:1 y consentimiento | 09,13 | Adaptador desacoplado, expiración/revocación y dos alternativas efectivas; sin plantillas reales en repo. |
| BO-18 | Access | Prueba privada de dispositivo | 13,17 | Cámara física PC/Android, éxito/error/PAD y alternativas; requiere evaluación humana, no reconocimiento pasivo. |
| BO-19 | People/Access | QA del flujo asistencia | 09–18 | E2E sintético con confirmación, rechazo, red caída y corrección; validación física queda explícita si pendiente. |

## Sprint 3 · CRM y órdenes

| ID | Módulo | Entrega | Depende de | Criterio de aceptación |
|---|---|---|---|---|
| BO-20 | CRM | Clientes, contactos y búsqueda | 03,04 | Entidades propias, deduplicación, permisos y filtros. |
| BO-21 | CRM | Prospectos y oportunidades | 20 | Kanban con dueño, etapa, próxima acción e historial. |
| BO-22 | CRM | Cotizaciones y versiones | 20,21 | Líneas, moneda y totales exactos; versiones previas conservadas. |
| BO-23 | CRM/Work | Aceptación y creación de orden | 22 | Una cotización aceptada crea exactamente una orden autorizada. |
| BO-24 | Work | Planificación y asignaciones | 23 | Encargado, fecha, tareas y cambios de estado auditados. |
| BO-25 | Work | Evidencias e incidencias | 24 | Adjuntos sintéticos limitados y permisos; bloqueo y resolución. |
| BO-26 | Work | Aprobación y cierre de orden | 24,25 | Separación de funciones y transiciones; reapertura auditada. |
| BO-27 | CRM/Work | QA comercial | 20–26 | Prospecto a orden cerrada, rechazo, duplicado y acceso de otro tenant. |

## Sprint 4 · Finanzas

| ID | Módulo | Entrega | Depende de | Criterio de aceptación |
|---|---|---|---|---|
| BO-28 | Finance | Modelo monetario y moneda | 03,04 | CLP exacto e importes por unidad menor; no floats ni mezcla de monedas. |
| BO-29 | Finance | Ventas y cuentas por cobrar | 22,23,28 | Referencia de documento y vencimiento; venta no equivale a caja. |
| BO-30 | Finance | Gastos y cuentas por pagar | 28 | Categoría, aprobación, vencimiento y restricciones de lectura. |
| BO-31 | Finance | Pagos parciales y reversos | 29,30 | Saldos consistentes, idempotencia, reverso separado; no transferencias reales. |
| BO-32 | Finance | Conciliación y movimientos de caja | 31 | Caja desde movimientos confirmados; diferencias reproducibles. |
| BO-33 | Finance | Reportes financieros y QA comercial | 28–32,27 | Cotización→orden→cobro parcial→conciliación; permisos y cifras verificadas. |

## Sprint 5 · Inventario y logística

| ID | Módulo | Entrega | Depende de | Criterio de aceptación |
|---|---|---|---|---|
| BO-34 | Inventory | Catálogo, bodegas y unidades | 03,04 | SKU, sede, ubicación; precisión de cantidades y permisos. |
| BO-35 | Inventory | Compras y recepciones | 34 | Recepción parcial y control de duplicados. |
| BO-36 | Inventory | Kardex y stock disponible | 35 | Saldo derivado de movimientos, ajustes con motivo y trazabilidad. |
| BO-37 | Inventory | Reservas y concurrencia | 23,36 | Reserva atómica, liberar y prevenir sobrerreserva simultánea. |
| BO-38 | Logistics | Preparación y despacho | 37 | Sin reserva/liberación no despacha; asignación y transición válida. |
| BO-39 | Logistics | Entrega, evidencia e incidencias | 38 | Confirmación autorizada, entrega parcial y faltantes. |
| BO-40 | Logistics/Inventory | Retornos y reconciliación | 39,36 | Devolución repone solo una vez; stock, envío y orden concilian. |
| BO-41 | Inventory/Logistics | QA de cadena logística | 34–40 | Compra→recepción→reserva→despacho→entrega/devolución, concurrencia y aislamiento. |

## Sprint 6 · Gestión, integraciones y calidad

| ID | Módulo | Entrega | Depende de | Criterio de aceptación |
|---|---|---|---|---|
| BO-42 | Management | Dashboard con KPI reales de QA | 19,33,41 | Cifras reconciliadas a fuentes; filtros y permisos; demo etiquetada. |
| BO-43 | Management | Aprobaciones y alertas internas | 26,30,37 | Umbrales, decisor diferente cuando aplique, historial; sin notificaciones externas. |
| BO-44 | Integrations | Importación CSV y mapeos | 09,20,34 | Vista previa, filas inválidas, rollback, deduplicación y reporte. |
| BO-45 | Integrations | Contratos API y adaptadores | 04,44 | Pruebas de contrato, secretos fuera del repo, reintentos; reloj real depende de marca/SDK. |
| BO-46 | UX/QA | PWA, accesibilidad y rendimiento | 19,33,41,42 | Desktop/móvil, estados de error/offline, medición con datos QA, comparación antes/después. |
| BO-47 | Security/QA | Hardening y regresión transversal | 08,19,33,41,45,46 | Revisión separada de permisos, dependencias, backups/restore y tres E2E; ningún crítico sin resolver. |

## Sprint 7 · Piloto y SaaS

| ID | Módulo | Entrega | Depende de | Criterio de aceptación |
|---|---|---|---|---|
| BO-48 | Pilot | Diagnóstico y checklist de marcha blanca | 47 | Cliente, rubro, reloj, flujo, responsables y tratamiento confirmados; plan de consentimiento y sistema paralelo. |
| BO-49 | Pilot | Marcha blanca y cierre de brechas | 48 | KPI medidos con personas autorizadas; informes sin sanción/nómina; certificaciones/integraciones externas pendientes se declaran. |
| BO-50 | SaaS | Segunda empresa y preparación release | 49 | Onboarding aislado, límites y soporte, recuperación, costos y autorización de release; go/no-go documentado. |
