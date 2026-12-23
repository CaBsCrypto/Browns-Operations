// @vitest-environment node
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {it,expect} from 'vitest'
type Event={request?:{method:string;mode:string;url:string};waitUntil?:(p:Promise<unknown>)=>void;respondWith?:(p:Promise<unknown>)=>void}
it('PWA caches only the offline notice; protected/POST/cross-origin never intercepted',async()=>{
 const listeners:Record<string,(event:Event)=>void>={},cached:string[]=[],deleted:string[]=[]
 let offline=false,claimed=false
 const fallback=new Response('Sin conexión')
 runInNewContext(readFileSync('public/sw.js','utf8'),{
  self:{location:{origin:'https://qa.invalid'},addEventListener:(kind:string,fn:(event:Event)=>void)=>{listeners[kind]=fn},clients:{claim:async()=>{claimed=true}}},
  caches:{open:async()=>({add:async(p:string)=>{cached.push(p)}}),keys:async()=>['browns-offline-v0','unrelated'],delete:async(k:string)=>{deleted.push(k)},match:async()=>fallback},
  fetch:async()=>{if(offline)throw Error('offline');return new Response('online')},URL,Response
 })
 let work:Promise<unknown>|undefined
 listeners.install({waitUntil:p=>{work=p}});await work;expect(cached).toEqual(['/offline.html'])
 listeners.activate({waitUntil:p=>{work=p}});await work;expect(deleted).toEqual(['browns-offline-v0']);expect(claimed).toBe(true)
 const request=(path:string,method='GET',mode='navigate')=>{let response:Promise<Response>|undefined;listeners.fetch({request:{url:path.startsWith('http')?path:'https://qa.invalid'+path,method,mode},respondWith:p=>{response=p as Promise<Response>}});return response}
 expect(await (await request('/management'))?.text()).toBe('online')
 offline=true;expect(await (await request('/management'))?.text()).toBe('Sin conexión')
 for(const r of [request('/api/core/context'),request('/','POST'),request('/management?secret=x'),request('https://other.invalid/'),request('/customer-data'),request('/','GET','cors')])expect(r).toBeUndefined()
 expect(cached).toEqual(['/offline.html'])
})
it('manifest and offline content disclose laboratory/no confirmed actions',()=>{
 const m=JSON.parse(readFileSync('public/manifest.webmanifest','utf8'))
 expect(m).toMatchObject({scope:'/',start_url:'/',display:'standalone',lang:'es-CL'})
 expect(readFileSync('public/offline.html','utf8')).toContain('No se guardó ninguna operación')
})
