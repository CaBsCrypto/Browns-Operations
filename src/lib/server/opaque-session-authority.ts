import { createHash } from 'node:crypto'
import type { SessionAuthority, VerifiedSession } from './session-context'

// A credential adapter, not a login/identity provider. The authenticated
// provider is responsible for issuing 32 random bytes, binding the verified
// subject and active organization, and revoking/rotating stored sessions.
export const SESSION_COOKIE = '__Host-browns-session'

export type SessionRecord = VerifiedSession & { credentialDigest: string }
export interface SessionStore {
  // Must read current server-side state (including revocation) on every call.
  // No raw cookie in persistence, telemetry or error messages.
  findByDigest(digest: string): Promise<SessionRecord | null>
}

// A canonical 32-byte base64url token has 43 characters, no padding.
function parseCredential(request: Request): string | null {
  const header = request.headers.get('cookie')
  if (!header || header.length > 8192) return null
  const values: string[] = []
  for (const part of header.split(';')) {
    const separator = part.indexOf('=')
    if (separator < 0) {
      if (part.trim() === SESSION_COOKIE) return null
      continue
    }
    if (part.slice(0, separator).trim() !== SESSION_COOKIE) continue
    values.push(part.slice(separator + 1).trim())
  }
  if (values.length !== 1) return null
  const value = values[0]
  if (!/^[A-Za-z0-9_-]{43}$/.test(value)) return null
  const bytes = Buffer.from(value, 'base64url')
  return bytes.length === 32 && bytes.toString('base64url') === value ? value : null
}

export class OpaqueCookieSessionAuthority implements SessionAuthority {
  constructor(private readonly store: SessionStore, private readonly now: () => Date = () => new Date()) {}

  async readVerifiedSession(request: Request): Promise<VerifiedSession | null> {
    // The fixed __Host cookie is the only credential source. Never accept
    // query tokens, arbitrary identity headers or body claims.
    const credential = parseCredential(request)
    if (!credential) return null
    const digest = createHash('sha256').update(credential, 'ascii').digest('hex')
    const record = await this.store.findByDigest(digest)
    const expires = record ? Date.parse(record.expiresAt) : NaN
    const now = this.now().getTime()
    if (!record || record.credentialDigest !== digest || record.revoked !== false ||
        typeof record.subject !== 'string' || !record.subject.trim() ||
        typeof record.activeOrganizationId !== 'string' || !record.activeOrganizationId.trim() ||
        !Number.isFinite(expires) || !Number.isFinite(now) || expires <= now) return null
    // Data minimization: no token, digest or storage metadata crosses boundary.
    return Object.freeze({
      subject: record.subject,
      activeOrganizationId: record.activeOrganizationId,
      expiresAt: record.expiresAt,
      revoked: false,
    })
  }
}
