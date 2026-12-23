'use client'
import {useState,useEffect,useRef,type FormEvent} from 'react'
import Link from 'next/link'
import {CrmQuoteQA} from './CrmQuoteQA'
import {STAGES,STAGE_LABEL,canMove,type Stage} from '@/lib/operations/crm-pipeline'
type Lead={id:string;title:string;stage:Stage;revision:number;nextAction:string|null;nextActionAt:string|null}
const URL='/api/crm/qa?siteId=sa'
const nextDate=()=>new Date(Date.now()+86400000).toISOString()
const messages:Record<number,string>={400:'Datos inválidos. Revisa los campos.',403:'Operación no autorizada.',404:'Oportunidad o sede no disponible.',409:'Cambió la revisión o la etapa no está permitida.',413:'Límite de registros alcanzado.',503:'QA no disponible. Reinicia el servidor local.'}
function lead(value:unknown):value is Lead {
 if(!value||typeof value!=='object')return false
 const x=value as Record<string,unknown>
 return typeof x.id==='string'&&typeof x.title==='string'&&STAGES.includes(x.stage as Stage)&&Number.isSafeInteger(x.revision)&&Number(x.revision)>0&&
  (x.nextAction===null||typeof x.nextAction==='string')&&(x.nextActionAt===null||typeof x.nextActionAt==='string')
}
async function call(path:string,method='GET',body?:unknown){
 const response=await fetch(URL+path,{method,cache:'no-store',...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)})})
 if(!response.ok)throw Error(messages[response.status]??'Error del backend QA.')
 return (await response.json()).data
}
export function CrmLocalQA(){
 const [cards,setCards]=useState<Lead[]>([]),[title,setTitle]=useState(''),[action,setAction]=useState(''),[search,setSearch]=useState('')
 const [status,setStatus]=useState('Cargando datos QA…'),[busy,setBusy]=useState(true),[history,setHistory]=useState<{lead:string;entries:{revision:number;stage:Stage;reason:string}[]}|null>(null)
 const [quoteFor,setQuoteFor]=useState<string|null>(null)
 const mounted=useRef(false)
 async function load(){
  const data=await call('')
  if(!Array.isArray(data?.columns))throw Error('Respuesta QA inválida.')
  const values:unknown[]=data.columns.flatMap((c:{opportunities?:unknown})=>Array.isArray(c?.opportunities)?c.opportunities:[null])
  if(!values.every(lead))throw Error('Respuesta QA inválida.')
  if(mounted.current)setCards(values)
 }
 async function act(operation:()=>Promise<void>,success:string){
  setBusy(true);setStatus('Procesando…')
  try{await operation();if(mounted.current)setStatus(success)}
  catch(error){if(mounted.current)setStatus(error instanceof Error?error.message:'Error QA.')}
  finally{if(mounted.current)setBusy(false)}
 }
 useEffect(()=>{mounted.current=true;void act(load,'Registros cargados desde SQL local.');return()=>{mounted.current=false}},[])
 async function create(e:FormEvent){
  e.preventDefault()
  await act(async()=>{await call('','POST',{accountId:'account',contactId:null,ownerMembershipId:'seller',title,nextAction:action,nextActionAt:nextDate()});setTitle('');setAction('');await load()},'Prospecto guardado en SQL local.')
 }
 async function move(card:Lead,stage:Stage){
  await act(async()=>{await call('&id='+encodeURIComponent(card.id),'PATCH',{ownerMembershipId:'seller',expectedRevision:card.revision,title:card.title,stage,nextAction:stage==='lost'?null:card.nextAction,nextActionAt:stage==='lost'?null:card.nextActionAt,reason:'Movimiento QA local'});await load();setHistory(null)},'Etapa guardada y consultada desde SQL local.')
 }
 async function openHistory(card:Lead){
  await act(async()=>{const data=await call('&id='+encodeURIComponent(card.id));if(!Array.isArray(data?.history)||!data.history.every((h:{revision:number;stage:Stage;reason:string})=>Number.isSafeInteger(h?.revision)&&STAGES.includes(h.stage)&&typeof h.reason==='string'))throw Error('Historial QA inválido.');setHistory({lead:card.title,entries:data.history})},'Historial SQL consultado.')
 }
 const quoteCard=cards.find(c=>c.id===quoteFor)
 const visible=cards.filter(c=>c.title.toLocaleLowerCase().includes(search.toLocaleLowerCase()))
 return <main id="main-content" tabIndex={-1} className="min-h-screen bg-slate-100 text-slate-900 p-4 sm:p-8">
 <div className="max-w-7xl mx-auto space-y-5"><header><Link href="/" className="text-teal-700 underline">Volver a módulos</Link><Link href="/inventory" className="ml-4 text-teal-700 underline">Inventario y logística QA</Link><h1 className="text-3xl font-bold mt-3">Pipeline comercial · QA local</h1><p className="mt-2 text-sm">Consulta y cambios sobre SQL embebido. Datos ficticios únicamente. No ingreses información personal o comercial real. Se elimina todo al reiniciar el servidor; sin autenticación real ni conexión a empresas.</p></header>
 <form onSubmit={create} className="rounded-xl border bg-white p-4 grid gap-3 sm:grid-cols-3"><label>Título ficticio<input required maxLength={120} value={title} onChange={e=>setTitle(e.target.value)} className="block border rounded p-2 w-full"/></label><label>Próxima acción ficticia<input required maxLength={240} value={action} onChange={e=>setAction(e.target.value)} className="block border rounded p-2 w-full"/></label><button type="submit" disabled={busy} className="rounded bg-teal-700 text-white p-2 self-end disabled:opacity-50">Crear prospecto</button></form>
 <div className="flex flex-wrap gap-3 items-end"><label>Buscar por título<input value={search} onChange={e=>setSearch(e.target.value)} className="block rounded border bg-white p-2"/></label><button disabled={busy} onClick={()=>void act(load,'Registros actualizados desde SQL local.')} className="rounded border p-2">Recargar SQL</button></div>
 <p role="status" className="rounded border border-amber-500 bg-amber-50 p-3">{status}</p>
 <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6 gap-3">{STAGES.map(stage=><section key={stage} aria-label={STAGE_LABEL[stage]} className="rounded-2xl border bg-white p-3"><h2 className="font-bold mb-3">{STAGE_LABEL[stage]}</h2>{visible.filter(c=>c.stage===stage).map(c=><article key={c.id} className="rounded-xl bg-slate-50 border p-3 mb-2 space-y-2"><h3 className="font-semibold">{c.title}</h3><p>Revisión {c.revision}</p><p>{c.nextAction??'Sin próxima acción'}</p><div className="flex gap-2 flex-wrap">{STAGES.filter(s=>s!==stage&&canMove(stage,s)).map(s=><button key={s} disabled={busy} aria-label={c.title+' a '+STAGE_LABEL[s]} onClick={()=>void move(c,s)} className="bg-teal-700 text-white p-2 rounded text-xs">→ {STAGE_LABEL[s]}</button>)}</div><button disabled={busy} onClick={()=>void openHistory(c)} className="underline text-sm">Historial de {c.title}</button>{['proposal','negotiation','won'].includes(c.stage)&&<button disabled={busy} onClick={()=>setQuoteFor(c.id)} className="block underline text-sm">Cotizaciones de {c.title}</button>}</article>)}{!visible.some(c=>c.stage===stage)&&<p className="text-sm">Sin oportunidades</p>}</section>)}</div>
 {history&&<section className="rounded-xl border bg-white p-4"><h2 className="font-bold">Historial SQL · {history.lead}</h2><ul>{history.entries.map(h=><li key={h.revision}>Rev. {h.revision} · {STAGE_LABEL[h.stage]} · {h.reason}</li>)}</ul></section>}
 {quoteCard&&<CrmQuoteQA key={quoteCard.id} opportunityId={quoteCard.id} title={quoteCard.title} stage={quoteCard.stage} onAccepted={load} onClose={()=>setQuoteFor(null)}/>}
 <p className="text-sm">Ganado requiere aceptación ficticia explícita de la última revisión. Las órdenes generadas son sintéticas.</p></div></main>
}
