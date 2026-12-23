// Server-only boundary: route handlers call this with a trusted resolver.
// The provider must verify its own credential before returning a session.
// Never construct VerifiedSession from request JSON, headers or query parameters.
import type { Action, Membership, Organization, Site } from '../core/authorization'
import { authorize } from '../core/authorization'

export type VerifiedSession = Readonly<{
  subject: string
  activeOrganizationId: string
  expiresAt: string
  revoked: boolean
}>

export interface SessionAuthority {
  // A server-side adapter validates a credential (including revocation), and
  // resolves the active organization from trusted session state.
  readVerifiedSession(request: Request): Promise<VerifiedSession | null>
}

export interface AuthorizationRepository {
  loadOrganization(id: string): Promise<Organization | null>
  loadMembership(organizationId: string, subject: string): Promise<Membership | null>
  loadSite(organizationId: string, siteId: string): Promise<Site | null>
}

// Construct in server route code. The action is chosen by the handler, not
// by a caller's body. Site/target IDs are selectors, never trusted grants.
export type RouteIntent = Readonly<{
  action: Action
  requestedOrganizationId?: string
  siteId?: string
  targetSubject?: string
}>

export type AuthorizedSessionContext = Readonly<{
  subject: string
  organizationId: string
  membershipId: string
  membershipExpiresAt?: string
  action: Action
  siteId?: string
  targetSubject?: string
}>

export type SessionResult =
  | { ok: true; context: AuthorizedSessionContext }
  | { ok: false; status: 401 | 403 | 503 }

export type ServerDependencies = Readonly<{
  sessions: SessionAuthority
  repository: AuthorizationRepository
  // A server clock; injection allows deterministic tests.
  now?: () => Date
}>

export async function resolveAuthorizedContext(
  request: Request,
  intent: RouteIntent,
  deps: ServerDependencies,
): Promise<SessionResult> {
  try {
    const session = await deps.sessions.readVerifiedSession(request)
    const clock = deps.now ?? (() => new Date())
    const now = clock()
    const expires = session ? Date.parse(session.expiresAt) : NaN
    if (!session || typeof session.subject !== 'string' || !session.subject.trim() ||
        typeof session.activeOrganizationId !== 'string' || !session.activeOrganizationId.trim() ||
        session.revoked !== false || !Number.isFinite(expires) ||
        !Number.isFinite(now.getTime()) || expires <= now.getTime()) {
      return { ok: false, status: 401 }
    }
    const { subject, activeOrganizationId: organizationId } = session
    if (intent.requestedOrganizationId !== undefined && intent.requestedOrganizationId !== organizationId) {
      return { ok: false, status: 403 }
    }
    const [organization, membership, site] = await Promise.all([
      deps.repository.loadOrganization(organizationId),
      deps.repository.loadMembership(organizationId, subject),
      intent.siteId ? deps.repository.loadSite(organizationId, intent.siteId) : Promise.resolve(null),
    ])
    const authorizationTime = clock()
    if (!Number.isFinite(authorizationTime.getTime()) || expires <= authorizationTime.getTime()) {
      return { ok: false, status: 401 }
    }
    const decision = authorize({
      principal: { subject, authenticated: true }, organization, membership, site, now: authorizationTime,
    }, { organizationId, action: intent.action, siteId: intent.siteId, targetSubject: intent.targetSubject })
    if (!decision.allowed) return { ok: false, status: 403 }
    return { ok: true, context: Object.freeze({
      subject, organizationId, membershipId: decision.membershipId,
      ...(membership?.expiresAt != null ? { membershipExpiresAt: membership.expiresAt } : {}),
      action: intent.action, siteId: intent.siteId, targetSubject: intent.targetSubject,
    }) }
  } catch {
    // Fail closed; never leak provider/DB details or fall back to user claims.
    return { ok: false, status: 503 }
  }
}
