// @vitest-environment node
import {it,expect} from 'vitest'
import {allowLocalManagementQA,runLocalManagementQA} from '../../lib/server/management-local-qa'
import {GET} from '../../app/api/management/qa/route'
const request=(site='sa',header:Record<string,string>={})=>new Request('http://localhost:4484/api/management/qa?siteId='+site+'&from=2026-12-23&to=2026-12-23',{headers:{host:'127.0.0.1:4484','x-forwarded-host':'127.0.0.1:4484','x-forwarded-for':'127.0.0.1',...header}})
it('allows only opted-in local development and rejects remote proxies and cross-site requests',async()=>{
 expect(allowLocalManagementQA(request(),'development','1')).toBe(true)
 for(const [mode,flag] of [['production','1'],['development','0'],['test','1']])expect(allowLocalManagementQA(request(),mode,flag)).toBe(false)
 expect(allowLocalManagementQA(request('sa',{host:'example.com'}),'development','1')).toBe(false)
 expect(allowLocalManagementQA(request('sa',{'x-forwarded-for':'203.0.113.1'}),'development','1')).toBe(false)
 expect(allowLocalManagementQA(request('sa',{'sec-fetch-site':'cross-site'}),'development','1')).toBe(false)
 expect((await GET(request())).status).toBe(503)
})
it('queries real management handler in a disposable migrated database',async()=>{
 const res=await runLocalManagementQA(request())
 expect(res.status).toBe(200);expect(res.headers.get('cache-control')).toBe('no-store')
 const data=(await res.json()).data
 expect(data.operational.active_people).toBe(2)
 expect(data.operational).toMatchObject({opportunities_open:1,positions_on_hand:1,shipments_dispatched:0})
 expect(data.finance).toMatchObject([{currency:'CLP',cashNetMinor:'2500',unmatchedCashMinor:'2500'}])
 expect(JSON.stringify(data)).not.toContain('Fictional')
 expect((await runLocalManagementQA(request('sb'))).status).toBe(404)
},25000)
