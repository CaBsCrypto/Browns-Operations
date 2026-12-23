import type { Action, AuthorizationDecision } from './authorization'
// Deliberately fixed, minimal audit fields. Never attach request bodies,
// biometric samples, financial amounts, authentication secrets or raw errors.
export type AuditRecord = {
  organizationId: string; actorSubject: string; action: Action
  resourceType: string; resourceId: string; outcome: 'allowed'|'denied'
  occurredAt: string; correlationId: string
}
export function makeAuditRecord(input: Omit<AuditRecord,'outcome'>, decision: AuthorizationDecision): AuditRecord {
  if(!input.organizationId || !input.actorSubject || !input.resourceType || !input.resourceId || !input.correlationId || !Number.isFinite(Date.parse(input.occurredAt))) throw new Error('Invalid audit fields')
  return {
    organizationId:input.organizationId, actorSubject:input.actorSubject, action:input.action,
    resourceType:input.resourceType, resourceId:input.resourceId,
    outcome: decision.allowed?'allowed':'denied',
    occurredAt:input.occurredAt,correlationId:input.correlationId,
  }
}
