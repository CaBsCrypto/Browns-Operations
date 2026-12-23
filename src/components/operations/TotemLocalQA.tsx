'use client'
import {useState,useRef} from 'react'
import Link from 'next/link'
import {ACTION_LABEL,type Action} from '@/lib/operations/attendance-demo'
import {TOTEM_FIXTURE_PEOPLE,type TotemFixtureId} from '@/lib/operations/totem-local-qa'
type Receipt={id:string;employeeId:TotemFixtureId;action:Action;sequence:number;source:'terminal_code';requestKey:string;receivedAt:string}
type Pending={employeeId:TotemFixtureId;action:Action;key:string}
const URL='/api/totem/qa'
const SHARED_URL='/api/crm/qa?siteId=sa&resource=totem'
const actions=Object.keys(ACTION_LABEL) as Action[]
const messages:Record<number,string>={400:'Solicitud QA inválida.',401:'Código ficticio rechazado.',404:'Comprobante inexistente para este perfil.',409:'Acción no válida o conflicto de solicitud. Recarga el historial.',503:'QA no disponible. Verifica el servidor local.'}
class HttpError extends Error{constructor(readonly status:number){super(messages[status]??'Error del backend QA.')}}
function validReceipt(value:unknown,person:TotemFixtureId):value is Receipt{
 if(!value||typeof value!=='object')return false
 const x=value as Record<string,unknown>
 return typeof x.id==='string'&&x.employeeId===person&&actions.includes(x.action as Action)&&Number.isSafeInteger(x.sequence)&&Number(x.sequence)>0&&x.source==='terminal_code'&&typeof x.requestKey==='string'&&typeof x.receivedAt==='string'&&Number.isFinite(Date.parse(x.receivedAt))
}
async function request(sharedQa:boolean,path='',init?:RequestInit){
 const response=await fetch(sharedQa?SHARED_URL+path.replace(/^\?/,'&'):URL+path,{cache:'no-store',...init})
 if(!response.ok)throw new HttpError(response.status)
 return (await response.json()).data
}
async function getHistory(person:TotemFixtureId,sharedQa:boolean):Promise<Receipt[]>{
 const result:Receipt[]=[];let cursor=0
 for(let page=0;page<3;page++){
  const data=await request(sharedQa,'?kind=history&employeeId='+person+'&afterSequence='+cursor)
  if(data?.employeeId!==person||!Array.isArray(data.events)||!data.events.every((e:unknown)=>validReceipt(e,person)))throw Error('Historial QA inválido.')
  for(const entry of data.events){if(entry.sequence<=cursor)throw Error('Secuencia inválida.');cursor=entry.sequence;result.push(entry)}
  if(data.nextAfterSequence===null)return result
  if(data.nextAfterSequence!==cursor||!data.events.length)throw Error('Cursor inválido.')
 }
 throw Error('No se pudo obtener el historial completo.')
}
export function TotemLocalQA({sharedQa=false}:{sharedQa?:boolean}={}){
 const [selected,setSelected]=useState<TotemFixtureId|null>(null),[verified,setVerified]=useState(false),[history,setHistory]=useState<Receipt[]>([])
 const [pending,setPending]=useState<Pending|null>(null),[receipt,setReceipt]=useState<Receipt|null>(null),[status,setStatus]=useState('Selecciona un perfil ficticio.')
 const [busy,setBusy]=useState(false),lock=useRef(false)
 const person=TOTEM_FIXTURE_PEOPLE.find(p=>p.id===selected)
 async function act(task:()=>Promise<void>){
  if(lock.current)return
  lock.current=true;setBusy(true)
  try{await task()}catch(e){setStatus(e instanceof Error?e.message:'Error QA.')}
  finally{lock.current=false;setBusy(false)}
 }
 function select(id:TotemFixtureId){setSelected(id);setVerified(false);setHistory([]);setReceipt(null);setStatus('Perfil seleccionado, sin marcación.')}
 async function verify(){
  if(!selected||pending)return
  await act(async()=>{setVerified(false);setStatus('Consultando historial SQL…');setHistory(await getHistory(selected,sharedQa));setVerified(true);setStatus('Perfil de prueba habilitado. Código ficticio, no autenticación real. No se ha generado ninguna marcación.')})
 }
 async function accept(data:unknown,p:Pending){
  if(!validReceipt(data,p.employeeId)||data.action!==p.action||data.requestKey!==p.key)throw Error('Respuesta QA inválida; conserva la solicitud para recuperar.')
  setReceipt(data);setPending(null);setVerified(false)
  try{setHistory(await getHistory(p.employeeId,sharedQa));setStatus('Comprobante guardado y consultado en SQL local.')}
  catch{setStatus('Comprobante recibido. No se actualizó el historial; vuelve a consultarlo.')}
 }
 async function send(p:Pending){
  const fixture=TOTEM_FIXTURE_PEOPLE.find(x=>x.id===p.employeeId)!
  await act(async()=>{
   setStatus('Enviando marcación confirmada…')
   try{const data=await request(sharedQa,'',{method:'POST',headers:{'content-type':'application/json','idempotency-key':p.key},body:JSON.stringify({method:'code',credential:fixture.code,selectedEmployeeId:p.employeeId,action:p.action,confirmed:true,claimedDeviceAt:null})});await accept(data,p)}
   catch(e){
    if(e instanceof HttpError&&[400,401,404,409].includes(e.status)){setPending(null);setVerified(false);setStatus(e.message)}
    else setStatus('Resultado incierto. Recupera el comprobante o reintenta la misma solicitud; no se crea una clave nueva.')
   }
  })
 }
 async function mark(action:Action){
  if(!verified||!person||pending||lock.current)return
  const p={employeeId:person.id,action,key:globalThis.crypto.randomUUID()}
  setPending(p);await send(p)
 }
 async function recover(){
  if(!pending)return
  await act(async()=>{try{await accept(await request(sharedQa,'?kind=receipt&employeeId='+pending.employeeId+'&requestKey='+encodeURIComponent(pending.key)),pending)}catch(e){setStatus(e instanceof HttpError&&e.status===404?'Todavía no hay comprobante. Puedes reintentar la misma solicitud.':'No se pudo recuperar. Conserva la solicitud.') }})
 }
 const last=history.at(-1)?.action
 const allowed:Action[]=last==='break_start'?['break_end']:last==='in'||last==='break_end'?['break_start','out']:['in']
 return <main id="main-content" tabIndex={-1} className="min-h-screen bg-slate-950 text-white p-4 sm:p-8"><div className="mx-auto max-w-xl space-y-5">
 <Link href="/" className="text-teal-300 underline">Volver a módulos</Link>{sharedQa&&<Link className="ml-3 text-teal-300 underline" href="/management">Gerencia</Link>}<header><h1 className="text-3xl font-bold">Tótem de asistencia · QA local</h1><p className="mt-2 text-sm text-slate-300">Datos ficticios únicamente. No hay cámara, biometría, asistencia oficial ni autenticación real. SQL embebido en memoria; todos los datos se eliminan al reiniciar el servidor. {sharedQa?'Gerencia consulta estas mismas marcaciones ficticias en la base compartida con CRM, inventario y finanzas.':'No se vincula con el fixture de Gerencia o CRM.'}</p></header>
 <section className="rounded-2xl border border-slate-700 bg-slate-900 p-4 space-y-3"><h2 className="font-bold">Perfiles ficticios</h2>{TOTEM_FIXTURE_PEOPLE.map(p=><button key={p.id} disabled={busy||!!pending} aria-pressed={selected===p.id} onClick={()=>select(p.id)} className="block w-full text-left border rounded p-3 disabled:opacity-50">{p.name}</button>)}
 {person&&<><p>Código alternativo de prueba: {person.code}</p><button disabled={busy||!!pending} onClick={()=>void verify()} className="rounded bg-teal-700 p-3 w-full font-bold disabled:opacity-50">Verificar perfil de prueba y consultar historial</button></>}
 {verified&&!pending&&<div className="space-y-2"><p>Confirma explícitamente una acción:</p>{allowed.map(a=><button key={a} disabled={busy} onClick={()=>void mark(a)} className="block rounded bg-teal-700 p-3 w-full font-bold disabled:opacity-50">Confirmar {ACTION_LABEL[a]}</button>)}</div>}
 {pending&&<div className="space-y-2"><p>Solicitud pendiente: {ACTION_LABEL[pending.action]}</p><button disabled={busy} onClick={()=>void recover()} className="block border rounded p-3">Recuperar comprobante</button><button disabled={busy} onClick={()=>void send(pending)} className="block border rounded p-3">Reintentar la misma solicitud</button></div>}
 <p role="status" className="rounded bg-amber-950 text-amber-200 p-3">{status}</p>
 {receipt&&<aside className="rounded border border-teal-400 p-3"><h2 className="font-bold">Comprobante QA</h2><p>{ACTION_LABEL[receipt.action]} · Secuencia {receipt.sequence}</p><p className="break-all text-xs">{receipt.id}</p><p className="text-xs">Recepción UTC: {receipt.receivedAt}</p></aside>}</section>
 <section className="rounded-2xl border border-slate-700 p-4"><h2 className="font-bold">Historial SQL {person?.name??''}</h2>{history.length?<ol className="space-y-2 mt-2">{history.map(e=><li key={e.id}>#{e.sequence} · {ACTION_LABEL[e.action]} <span className="block text-xs text-slate-300">{e.receivedAt} UTC</span></li>)}</ol>:<p>Sin marcaciones consultadas.</p>}</section></div></main>
}
