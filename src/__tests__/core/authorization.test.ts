import { describe, expect, it } from 'vitest'
import { authorize, type AuthorizationContext, type Action } from '@/lib/core/authorization'
import { makeAuditRecord } from '@/lib/core/audit'
const context=(role='employee',wide=false):AuthorizationContext=>({
 principal:{subject:'person-a',authenticated:true}, organization:{id:'org-a',active:true},
 membership:{id:'m-a',organizationId:'org-a',subject:'person-a',role,active:true,organizationWide:wide,permittedSiteIds:['site-a']},
 site:{id:'site-a',organizationId:'org-a',active:true}, now:new Date('2026-12-23T12:00:00Z'),
})
const req=(action:Action,extra:Record<string,unknown>={})=>({organizationId:'org-a',action,siteId:'site-a',...extra})
describe('Core server authorization contract',()=>{
 it('allows own attendance at an assigned site',()=>expect(authorize(context(),req('attendance:self',{targetSubject:'person-a'})).allowed).toBe(true))
 it('denies another subject attendance',()=>expect(authorize(context(),req('attendance:self',{targetSubject:'person-b'}))).toEqual({allowed:false,reason:'self'}))
 it('denies unauthenticated requests',()=>expect(authorize({...context(),principal:null},req('attendance:self')).allowed).toBe(false))
 it('denies a client attempting another organization',()=>expect(authorize(context(),req('organization:read',{organizationId:'org-b'})).allowed).toBe(false))
 it('denies a membership belonging to a different subject',()=>{const c=context();c.membership!.subject='person-b';expect(authorize(c,req('organization:read')).allowed).toBe(false)})
 it('denies inactive organization and membership',()=>{const c=context();c.organization!.active=false;expect(authorize(c,req('organization:read')).allowed).toBe(false);c.organization!.active=true;c.membership!.active=false;expect(authorize(c,req('organization:read')).allowed).toBe(false)})
 it('deny unassigned site and forged same-name site from other tenant',()=>{const c=context();c.site={id:'site-b',organizationId:'org-a',active:true};expect(authorize(c,req('attendance:self',{siteId:'site-b',targetSubject:'person-a'})).allowed).toBe(false);c.site={id:'site-a',organizationId:'org-b',active:true};expect(authorize(c,req('attendance:self',{targetSubject:'person-a'})).allowed).toBe(false)})
 it('rejects a missing site for site-scoped finance',()=>expect(authorize(context('finance'),req('finance:read',{siteId:undefined})).allowed).toBe(false))
 it('financial roles cannot read biometrics or manage attendance',()=>{expect(authorize(context('finance'),req('access:read')).allowed).toBe(false);expect(authorize(context('finance'),req('attendance:review')).allowed).toBe(false)})
 it('HR and security have separate permissions',()=>{expect(authorize(context('hr'),req('people:manage')).allowed).toBe(true);expect(authorize(context('hr'),req('access:manage')).allowed).toBe(false);expect(authorize(context('security'),req('access:manage')).allowed).toBe(true);expect(authorize(context('security'),req('finance:read')).allowed).toBe(false)})
 it('sales cannot manage finance or personnel',()=>{expect(authorize(context('sales'),req('crm:write')).allowed).toBe(true);expect(authorize(context('sales'),req('finance:read')).allowed).toBe(false);expect(authorize(context('sales'),req('people:directory')).allowed).toBe(false)})
 it('management sees aggregates rather than unrestricted financial or attendance records',()=>{expect(authorize(context('manager'),req('management:aggregate')).allowed).toBe(true);expect(authorize(context('manager'),req('finance:read')).allowed).toBe(false);expect(authorize(context('manager'),req('attendance:review')).allowed).toBe(false)})
 it('org-wide owner can manage members, site scoped owner cannot',()=>{expect(authorize(context('owner',true),req('members:manage',{siteId:undefined})).allowed).toBe(true);expect(authorize(context('owner'),req('members:manage',{siteId:undefined})).allowed).toBe(false)})
 it('rejects unknown roles and expired memberships',()=>{expect(authorize(context('unrecognized'),req('organization:read')).allowed).toBe(false);const c=context();c.membership!.expiresAt='2026-12-22';expect(authorize(c,req('organization:read')).allowed).toBe(false)})
 it('support requires a valid future expiry and has limited grants',()=>{const c=context('support');expect(authorize(c,req('organization:read')).allowed).toBe(false);c.membership!.expiresAt='2026-12-24';expect(authorize(c,req('organization:read')).allowed).toBe(true);expect(authorize(c,req('finance:read')).allowed).toBe(false)})
 it('audit does not retain extra raw fields even if supplied',()=>{const input={organizationId:'org-a',actorSubject:'person-a',action:'organization:read' as const,resourceType:'organization',resourceId:'org-a',occurredAt:'2026-12-23T12:00:00Z',correlationId:'c1',password:'discard'};const record=makeAuditRecord(input,authorize(context(),req('organization:read')));expect(record.outcome).toBe('allowed');expect(record).not.toHaveProperty('password')})
})
