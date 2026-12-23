import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { OpaqueCookieSessionAuthority, SESSION_COOKIE, type SessionRecord } from '../../lib/server/opaque-session-authority'
import { resolveAuthorizedContext } from '../../lib/server/session-context'

const token = Buffer.alloc(32, 7).toString('base64url') // synthetic fixture only, not a usable credential
const digest = createHash('sha256').update(token, 'ascii').digest('hex')
const time = () => new Date('2026-12-23T06:00:00.000Z')
const record: SessionRecord = {credentialDigest:digest, subject:'employee-a', activeOrganizationId:'org-a', expiresAt:'2026-12-23T07:00:00.000Z',revoked:false}
const req = (cookie?:string) => new Request('https://qa.invalid/?token='+token, {
  method:'POST',
  headers: {'content-type':'application/json','x-subject':'administrator','x-organization-id':'org-b','authorization':'Bearer '+token,...(cookie===undefined?{}:{cookie})},
  body:JSON.stringify({authenticated:true,role:'owner',token,subject:'administrator',organizationId:'org-b'}),
})
const sessionCookie = SESSION_COOKIE+'='+token
function fixture(saved: SessionRecord | null = record) {
  const store={findByDigest:vi.fn(async (_digest:string)=>saved)}
  return {store,authority:new OpaqueCookieSessionAuthority(store,time)}
}
describe('opaque server credential adapter',()=>{
  it('authenticates only through a server-stored matching digest and returns minimal trusted fields',async()=>{
    const {store,authority}=fixture()
    const request=req('other=unrelated; '+sessionCookie)
    const result=await authority.readVerifiedSession(request)
    expect(result).toEqual({subject:'employee-a',activeOrganizationId:'org-a',expiresAt:record.expiresAt,revoked:false})
    expect(store.findByDigest).toHaveBeenCalledExactlyOnceWith(digest)
    expect(request.bodyUsed).toBe(false)
  })
  it.each([undefined,'unrelated='+token,SESSION_COOKIE+'=bad', sessionCookie+'; '+sessionCookie,sessionCookie+'; '+SESSION_COOKIE,
    SESSION_COOKIE+'='+token+'=',SESSION_COOKIE+'='+token.slice(0,-1)+'d',SESSION_COOKIE+'=%'+token,
    'other='+('x'.repeat(8200))+'; '+sessionCookie,
  ])('ignores missing, malformed, ambiguous or oversized credentials',async cookie=>{
    const {store,authority}=fixture()
    expect(await authority.readVerifiedSession(req(cookie))).toBeNull()
    expect(store.findByDigest).not.toHaveBeenCalled()
  })
  it.each([null,{...record,credentialDigest:'wrong'},{...record,revoked:true},
    {...record,expiresAt:time().toISOString()},{...record,expiresAt:'bad'},
    {...record,subject:''},{...record,activeOrganizationId:' '},
  ])('rejects absent, mismatched, expired, revoked or malformed records',async saved=>{
    const {authority}=fixture(saved)
    expect(await authority.readVerifiedSession(req(sessionCookie))).toBeNull()
  })
  it('reads store again rather than accepting a cached verified session',async()=>{
    const {authority,store}=fixture()
    expect(await authority.readVerifiedSession(req(sessionCookie))).not.toBeNull()
    store.findByDigest.mockResolvedValueOnce({...record,revoked:true})
    expect(await authority.readVerifiedSession(req(sessionCookie))).toBeNull()
    expect(store.findByDigest).toHaveBeenCalledTimes(2)
  })
  it('integrates with BO-01 and denies forged administrator claims and storage failure',async()=>{
    const {authority,store}=fixture()
    const repository={
      loadOrganization:vi.fn(async(id:string)=>({id,active:true})),
      loadMembership:vi.fn(async(organizationId:string,subject:string)=>({id:'m1',subject,organizationId,role:'employee',active:true,organizationWide:false,permittedSiteIds:[]})),
      loadSite:vi.fn(async()=>null),
    }
    const deps={sessions:authority,repository,now:time}
    expect(await resolveAuthorizedContext(req(sessionCookie),{action:'organization:read'},deps)).toMatchObject({ok:true,context:{subject:'employee-a',organizationId:'org-a'}})
    expect(await resolveAuthorizedContext(req(sessionCookie),{action:'members:manage'},deps)).toEqual({ok:false,status:403})
    store.findByDigest.mockRejectedValueOnce(new Error('storage unavailable'))
    expect(await resolveAuthorizedContext(req(sessionCookie),{action:'organization:read'},deps)).toEqual({ok:false,status:503})
  })
})
