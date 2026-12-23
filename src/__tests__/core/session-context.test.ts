import { describe, expect, it, vi } from 'vitest'
import { resolveAuthorizedContext, type ServerDependencies, type VerifiedSession } from '../../lib/server/session-context'
import type { Membership } from '../../lib/core/authorization'

const now = () => new Date('2026-12-23T06:00:00Z')
const session: VerifiedSession = {
  subject: 'employee-a', activeOrganizationId: 'org-a',
  expiresAt: '2026-12-23T08:00:00Z', revoked: false,
}
const employee: Membership = {
  id: 'm1', subject: 'employee-a', organizationId: 'org-a', active: true,
  role: 'employee', organizationWide: false, permittedSiteIds: ['site-a'],
}
const forged = () => new Request('https://qa.invalid/api?organizationId=org-b&role=owner', {
  method: 'POST',
  headers: {'content-type':'application/json','x-user-id':'owner-b','x-role':'owner','x-organization-id':'org-b'},
  body: JSON.stringify({ subject:'owner-b', role:'owner', authenticated:true, organizationId:'org-b', action:'members:manage' }),
})
function fixture(verified: VerifiedSession | null = session, member: Membership | null = employee) {
  const repository = {
    loadOrganization: vi.fn(async (id: string) => ({id, active:true})),
    loadMembership: vi.fn(async (_org: string, _subject: string) => member),
    loadSite: vi.fn(async (org: string, id: string) => ({id, organizationId:org,active:true})),
  }
  const deps: ServerDependencies = {sessions: {readVerifiedSession: vi.fn(async () => verified)},repository,now}
  return {deps,repository}
}
describe('server session authority boundary', () => {
  it('rejects a fabricated identity without a verified session before any DB read', async () => {
    const {deps,repository}=fixture(null)
    expect(await resolveAuthorizedContext(forged(),{action:'organization:read'},deps)).toEqual({ok:false,status:401})
    expect(repository.loadOrganization).not.toHaveBeenCalled()
    expect(repository.loadMembership).not.toHaveBeenCalled()
  })
  it('uses only trusted subject and tenant despite forged headers, query and body', async () => {
    const {deps,repository}=fixture()
    const request=forged()
    const result=await resolveAuthorizedContext(request,{action:'attendance:self',siteId:'site-a',targetSubject:'employee-a'},deps)
    expect(result).toEqual({ok:true,context:{subject:'employee-a',organizationId:'org-a',membershipId:'m1',action:'attendance:self',siteId:'site-a',targetSubject:'employee-a'}})
    expect(repository.loadMembership).toHaveBeenCalledExactlyOnceWith('org-a','employee-a')
    expect(repository.loadSite).toHaveBeenCalledExactlyOnceWith('org-a','site-a')
    expect(request.bodyUsed).toBe(false)
  })
  it('denies a competing route tenant without querying that tenant', async () => {
    const {deps,repository}=fixture()
    expect(await resolveAuthorizedContext(forged(),{action:'organization:read',requestedOrganizationId:'org-b'},deps)).toEqual({ok:false,status:403})
    expect(repository.loadOrganization).not.toHaveBeenCalled()
  })
  it('cannot elevate a role via user claims', async () => {
    const {deps}=fixture()
    expect(await resolveAuthorizedContext(forged(),{action:'members:manage'},deps)).toEqual({ok:false,status:403})
  })
  it('denies a different person or unassigned site', async () => {
    const {deps}=fixture()
    for (const intent of [{siteId:'site-a',targetSubject:'owner-b'},{siteId:'site-b',targetSubject:'employee-a'}]) {
      expect(await resolveAuthorizedContext(forged(),{action:'attendance:self',...intent},deps)).toEqual({ok:false,status:403})
    }
  })
  it.each([
    {...session,revoked:true}, {...session,expiresAt:'2026-12-23T06:00:00Z'},
    {...session,expiresAt:'invalid'}, {...session,subject:''}, {...session,activeOrganizationId:'  '},
  ])('fails closed for invalid verified session',async invalid => {
    const {deps,repository}=fixture(invalid)
    expect(await resolveAuthorizedContext(forged(),{action:'organization:read'},deps)).toEqual({ok:false,status:401})
    expect(repository.loadMembership).not.toHaveBeenCalled()
  })
  it.each([null,{...employee,active:false},{...employee,subject:'another'},{...employee,organizationId:'org-b'}])('denies missing or mismatched current membership',async member => {
    const {deps}=fixture(session,member)
    expect(await resolveAuthorizedContext(forged(),{action:'organization:read'},deps)).toEqual({ok:false,status:403})
  })
  it('rechecks membership on each request after revocation', async () => {
    const {deps,repository}=fixture()
    expect((await resolveAuthorizedContext(forged(),{action:'organization:read'},deps)).ok).toBe(true)
    repository.loadMembership.mockResolvedValueOnce({...employee,active:false})
    expect(await resolveAuthorizedContext(forged(),{action:'organization:read'},deps)).toEqual({ok:false,status:403})
  })
  it('denies when repository returns a site from the wrong tenant', async () => {
    const {deps,repository}=fixture()
    repository.loadSite.mockResolvedValueOnce({id:'site-a',organizationId:'org-b',active:true})
    expect(await resolveAuthorizedContext(forged(),{action:'attendance:self',siteId:'site-a',targetSubject:'employee-a'},deps)).toEqual({ok:false,status:403})
  })
  it('denies a session that expires while loading current membership', async () => {
    const {deps}=fixture()
    const clock=vi.fn().mockReturnValueOnce(now()).mockReturnValueOnce(new Date(session.expiresAt))
    expect(await resolveAuthorizedContext(forged(),{action:'organization:read'},{...deps,now:clock})).toEqual({ok:false,status:401})
  })
  it('fails closed with generic error when provider or DB fails', async () => {
    const {deps,repository}=fixture()
    vi.mocked(deps.sessions.readVerifiedSession).mockRejectedValueOnce(new Error('secret provider details'))
    expect(await resolveAuthorizedContext(forged(),{action:'organization:read'},deps)).toEqual({ok:false,status:503})
    repository.loadMembership.mockRejectedValueOnce(new Error('secret database details'))
    expect(await resolveAuthorizedContext(forged(),{action:'organization:read'},deps)).toEqual({ok:false,status:503})
  })
})
