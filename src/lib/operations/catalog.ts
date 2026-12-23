// Product foundation for Browns Operations.
// Visibility is a product decision, never an authorization grant.
// Existing route candidates still require security and functional review.
export const PRODUCT_NAME = "Brown's Operations"

export type ModuleId =
  | 'core' | 'access' | 'people' | 'crm' | 'work'
  | 'finance' | 'inventory' | 'logistics' | 'management' | 'integrations'

export type Readiness = 'existing-review' | 'partial' | 'planned'
export type ModuleDefinition = {
  id: ModuleId
  label: string
  description: string
  enabledByDefault: true
  readiness: Readiness
  legacyRoutes: readonly string[]
}

export const MODULES: readonly ModuleDefinition[] = [
  { id: 'core', label: 'Administración', description: 'Empresas, equipos, roles y configuración', enabledByDefault: true, readiness: 'existing-review', legacyRoutes: ['/settings/company', '/team', '/settings/privacy'] },
  { id: 'access', label: 'Accesos', description: 'Credenciales, dispositivos y accesos autorizados', enabledByDefault: true, readiness: 'planned', legacyRoutes: [] },
  { id: 'people', label: 'Personas', description: 'Personal, turnos, asistencia y solicitudes', enabledByDefault: true, readiness: 'partial', legacyRoutes: ['/employees'] },
  { id: 'crm', label: 'CRM', description: 'Clientes, oportunidades y cotizaciones', enabledByDefault: true, readiness: 'existing-review', legacyRoutes: ['/contacts', '/pipeline', '/deals', '/proposals'] },
  { id: 'work', label: 'Operaciones', description: 'Órdenes, tareas y evidencias', enabledByDefault: true, readiness: 'partial', legacyRoutes: ['/projects', '/tasks', '/calendar'] },
  { id: 'finance', label: 'Finanzas', description: 'Cuentas por cobrar y pagar, caja y conciliación', enabledByDefault: true, readiness: 'partial', legacyRoutes: ['/invoices', '/expenses'] },
  { id: 'inventory', label: 'Inventario', description: 'Proveedores, compras, existencias y movimientos', enabledByDefault: true, readiness: 'partial', legacyRoutes: ['/suppliers'] },
  { id: 'logistics', label: 'Logística', description: 'Preparación, despacho, entrega y devoluciones', enabledByDefault: true, readiness: 'planned', legacyRoutes: [] },
  { id: 'management', label: 'Gerencia', description: 'Indicadores, reportes y aprobaciones', enabledByDefault: true, readiness: 'partial', legacyRoutes: ['/dashboard', '/reports', '/goals'] },
  { id: 'integrations', label: 'Integraciones', description: 'Importaciones, conectores y sincronización', enabledByDefault: true, readiness: 'partial', legacyRoutes: ['/settings/import'] },
]

export const DEMO_FLOWS = [
  { id: 'attendance', phase: 1, modules: ['core', 'access', 'people', 'management'], steps: ['Alta autorizada', 'Credencial declarada', 'Verificación de laboratorio', 'Marcación explícita', 'Historial y comprobante'] },
  { id: 'sales', phase: 2, modules: ['crm', 'work', 'finance', 'management'], steps: ['Cliente', 'Cotización aceptada', 'Orden', 'Cuenta por cobrar', 'Pago registrado', 'Conciliación'] },
  { id: 'logistics', phase: 3, modules: ['inventory', 'work', 'logistics', 'management'], steps: ['Compra', 'Recepción', 'Reserva', 'Despacho', 'Entrega o incidencia', 'Devolución si aplica'] },
] as const satisfies readonly { id: string; phase: number; modules: readonly ModuleId[]; steps: readonly string[] }[]

// Keep deployment readiness explicit. No current module is marked production-ready;
// static source presence and sandbox tests do not demonstrate real operations.
export function getModule(id: string): ModuleDefinition | undefined {
  return MODULES.find(module => module.id === id)
}
