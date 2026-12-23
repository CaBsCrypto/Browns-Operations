// Server-side policy contract. No client input can establish a trusted identity.
// Future auth adapters supply an authenticated subject; a server repository loads
// membership, active organization, and current site assignments for each request.
export const ROLES = ['owner','admin','hr','security','sales','operations','warehouse','finance','manager','employee','support'] as const
export type Role = typeof ROLES[number]
export const ACTIONS = [
  'organization:read','organization:configure','members:manage','sites:manage',
  'people:directory','people:manage','attendance:self','attendance:review',
  'access:read','access:manage','crm:read','crm:write','work:read','work:write','work:evidence:read','work:approve',
  'finance:read','finance:write','finance:approve','stock:read','stock:write','logistics:read','logistics:write',
  'management:aggregate','management:approval_queue','management:alerts:write','audit:read','integrations:manage',
] as const
export type Action = typeof ACTIONS[number]
const grant: Record<Role, readonly Action[]> = {
  owner: ['organization:read','organization:configure','members:manage','sites:manage','management:aggregate','audit:read','integrations:manage'],
  admin: ['organization:read','organization:configure','members:manage','sites:manage','management:aggregate','audit:read','integrations:manage'],
  hr: ['organization:read','people:directory','people:manage','attendance:review','attendance:self'],
  security: ['organization:read','access:read','access:manage','attendance:self'],
  sales: ['organization:read','crm:read','crm:write','work:read','attendance:self'],
  operations: ['organization:read','work:read','work:write','work:evidence:read','stock:read','logistics:read','logistics:write','attendance:self'],
  warehouse: ['organization:read','stock:read','stock:write','logistics:read','logistics:write','attendance:self'],
  finance: ['organization:read','finance:read','finance:write','management:aggregate','attendance:self'],
  manager: ['organization:read','people:directory','work:read','work:evidence:read','work:approve','finance:approve','management:aggregate','management:approval_queue','management:alerts:write','attendance:self'],
  employee: ['organization:read','attendance:self'],
  // Support rights must be narrow and time-bound. No customer records, biometrics or financial data.
  support: ['organization:read'],
}

export type Principal = { subject: string; authenticated: boolean }
export type Organization = { id: string; active: boolean }
export type Site = { id: string; organizationId: string; active: boolean }
export type Membership = {
  id: string; organizationId: string; subject: string; role: string
  active: boolean; organizationWide: boolean; permittedSiteIds: readonly string[]
  expiresAt?: string | null
}
export type AuthorizationRequest = {
  organizationId: string; action: Action; siteId?: string
  targetSubject?: string
}
export type AuthorizationDecision = { allowed: true; membershipId: string } | { allowed: false; reason: 'unauthenticated'|'organization'|'membership'|'role'|'site'|'self'|'invalid' }
export type AuthorizationContext = { principal: Principal | null; organization: Organization | null; membership: Membership | null; site: Site | null; now: Date }

// A site-scoped role must explicitly name and validate a site on all
// domain actions. Directory, self-attendance, and aggregate views are
// site-scoped too; cross-site aggregates require org-wide membership.
const ORG_ACTIONS = new Set<Action>(['organization:read','organization:configure','members:manage','sites:manage','audit:read','integrations:manage'])
const ADMIN_ORG_ACTIONS = new Set<Action>(['organization:configure','members:manage','sites:manage','audit:read','integrations:manage'])
const deny = (reason: Extract<AuthorizationDecision,{allowed:false}>['reason']): AuthorizationDecision => ({allowed:false,reason})
export function authorize(ctx: AuthorizationContext, req: AuthorizationRequest): AuthorizationDecision {
  const {principal,organization,membership,site,now}=ctx
  if(!principal?.authenticated || !principal.subject) return deny('unauthenticated')
  if(!req.organizationId || !ACTIONS.includes(req.action) || !Number.isFinite(now.getTime())) return deny('invalid')
  if(!organization?.active || organization.id !== req.organizationId) return deny('organization')
  if(!membership?.active || membership.organizationId!==organization.id || membership.subject!==principal.subject) return deny('membership')
  if(membership.expiresAt != null) {
    const expires=Date.parse(membership.expiresAt)
    if(!Number.isFinite(expires)||expires<=now.getTime()) return deny('membership')
  }
  if(membership.role==='support' && !membership.expiresAt) return deny('membership')
  if(!ROLES.includes(membership.role as Role)||!grant[membership.role as Role].includes(req.action)) return deny('role')
  if(ADMIN_ORG_ACTIONS.has(req.action) && (!membership.organizationWide || req.siteId)) return deny('site')
  if(req.siteId){
    if(!site?.active||site.id!==req.siteId||site.organizationId!==organization.id) return deny('site')
    if(!membership.organizationWide&&!membership.permittedSiteIds.includes(site.id)) return deny('site')
  } else if(!membership.organizationWide&&!ORG_ACTIONS.has(req.action)) return deny('site')
  if(req.action==='attendance:self' && req.targetSubject!==principal.subject) return deny('self')
  return {allowed:true,membershipId:membership.id}
}
