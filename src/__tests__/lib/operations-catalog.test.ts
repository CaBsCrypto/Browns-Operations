import { describe, expect, it } from 'vitest'
import { DEMO_FLOWS, getModule, MODULES, PRODUCT_NAME } from '@/lib/operations/catalog'

describe('Browns Operations technical module catalog', () => {
  it('uses the approved unified brand', () => expect(PRODUCT_NAME).toBe("Brown's Operations"))
  it('defines exactly ten distinct modules', () => {
    expect(MODULES).toHaveLength(10)
    expect(new Set(MODULES.map(m => m.id)).size).toBe(10)
  })
  it('defaults all modules to enabled without claiming any authorization', () => {
    expect(MODULES.every(m => m.enabledByDefault)).toBe(true)
    expect(MODULES.every(m => !('permissions' in m))).toBe(true)
  })
  it('labels access and logistics as planned, without linking to invented routes', () => {
    for (const id of ['access', 'logistics']) {
      expect(getModule(id)?.readiness).toBe('planned')
      expect(getModule(id)?.legacyRoutes).toEqual([])
    }
  })
  it('marks financial and people features as partial', () => {
    expect(getModule('finance')?.readiness).toBe('partial')
    expect(getModule('people')?.readiness).toBe('partial')
  })
  it('does not advertise payroll as an attendance or production module', () => {
    expect(getModule('people')?.legacyRoutes).not.toContain('/payroll')
  })
  it('orders three staged demonstration flows', () => {
    expect(DEMO_FLOWS.map(f => f.id)).toEqual(['attendance', 'sales', 'logistics'])
    expect(DEMO_FLOWS.map(f => f.phase)).toEqual([1, 2, 3])
  })
  it('references only known modules', () => {
    for (const flow of DEMO_FLOWS)
      expect(flow.modules.every(id => getModule(id))).toBe(true)
  })
  it('distinguishes face verification from deliberate attendance registration', () => {
    const steps = DEMO_FLOWS[0].steps
    expect(steps).toContain('Verificación de laboratorio')
    expect(steps).toContain('Marcación explícita')
  })
  it('declares cash reconciliation distinct from accounts receivable', () => {
    expect(DEMO_FLOWS[1].steps).toContain('Cuenta por cobrar')
    expect(DEMO_FLOWS[1].steps).toContain('Pago registrado')
    expect(DEMO_FLOWS[1].steps).toContain('Conciliación')
  })
  it('returns undefined for an unrecognized module', () => expect(getModule('unknown')).toBeUndefined())
})
