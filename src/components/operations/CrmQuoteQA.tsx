'use client'
import {useEffect,useRef,useState,type FormEvent} from 'react'
import {isCurrency,parseMinor,type Currency} from '@/lib/finance/money'
import type {Stage} from '@/lib/operations/crm-pipeline'
type Quote={id:string;opportunityId:string;currency:Currency;revision:number;totalMinor:string;validUntil:string;lines:{description:string;quantity:number;unitMinor:string;totalMinor:string}[]}
type Version={revision:number;totalMinor:string;validUntil:string}
type QuoteList={id:string;currency:Currency;revision:number;total_minor:string}
type Order={id:string;opportunityId:string;status:string}
const URL='/api/crm/qa?siteId=sa'
const date=()=>new Date(Date.now()+7*86400000).toISOString()
const moneyMinor=(v:unknown)=>{try{parseMinor(v);return true}catch{return false}}
const positive=(v:unknown)=>Number.isSafeInteger(v)&&Number(v)>0
const instant=(v:unknown)=>typeof v==='string'&&Number.isFinite(Date.parse(v))
const identified=(v:unknown)=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(v)
function isQuote(v:unknown,opportunityId:string):v is Quote{
 if(!v||typeof v!=='object')return false
 const x=v as Quote
 return identified(x.id)&&x.opportunityId===opportunityId&&isCurrency(x.currency)&&positive(x.revision)&&moneyMinor(x.totalMinor)&&instant(x.validUntil)&&Array.isArray(x.lines)&&x.lines.length>0&&x.lines.every(l=>l&&typeof l.description==='string'&&positive(l.quantity)&&moneyMinor(l.unitMinor)&&moneyMinor(l.totalMinor))
}
function isVersion(v:unknown):v is Version{return !!v&&typeof v==='object'&&positive((v as Version).revision)&&moneyMinor((v as Version).totalMinor)&&instant((v as Version).validUntil)}
function isQuoteList(v:unknown):v is QuoteList{return !!v&&typeof v==='object'&&identified((v as QuoteList).id)&&isCurrency((v as QuoteList).currency)&&positive((v as QuoteList).revision)&&moneyMinor((v as QuoteList).total_minor)}
function isOrder(v:unknown):v is Order{return !!v&&typeof v==='object'&&identified((v as Order).id)&&identified((v as Order).opportunityId)&&typeof (v as Order).status==='string'}
async function call(resource:string,query='',method='GET',body?:unknown){
 const r=await fetch(URL+'&resource='+resource+query,{method,cache:'no-store',...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)})})
 if(!r.ok)throw Error(({400:'Datos inválidos.',404:'Recurso no disponible.',405:'Operación no permitida.',409:'Etapa, revisión o aceptación en conflicto; recarga los datos.',503:'QA no disponible.'} as Record<number,string>)[r.status]??'Error QA.')
 return (await r.json()).data
}
export function CrmQuoteQA({opportunityId,title,stage,onAccepted,onClose}:{opportunityId:string;title:string;stage:Stage;onAccepted:()=>Promise<void>;onClose:()=>void}){
 const [quotes,setQuotes]=useState<QuoteList[]>([]),[quote,setQuote]=useState<Quote|null>(null),[versions,setVersions]=useState<Version[]>([]),[orders,setOrders]=useState<Order[]>([])
 const [description,setDescription]=useState('Servicio ficticio'),[quantity,setQuantity]=useState('2'),[unit,setUnit]=useState('1500'),[currency,setCurrency]=useState<Currency>('CLP')
 const [confirm,setConfirm]=useState(false),[busy,setBusy]=useState(true),[status,setStatus]=useState('Cargando cotizaciones QA…')
 const lock=useRef(false),mounted=useRef(false)
 const eligible=['proposal','negotiation'].includes(stage)
 const isLatest=!!quote&&versions[0]?.revision===quote.revision
 const canWrite=eligible&&orders.length===0
 async function loadList(){
  const [list,saved]=await Promise.all([call('quote','&opportunityId='+encodeURIComponent(opportunityId)),call('orders')])
  if(!Array.isArray(list?.quotes)||!list.quotes.every(isQuoteList)||!Array.isArray(saved?.orders)||!saved.orders.every(isOrder))throw Error('Respuesta QA inválida.')
  if(mounted.current){setQuotes(list.quotes);setOrders(saved.orders.filter((o:Order)=>o.opportunityId===opportunityId))}
 }
 async function loadQuote(id:string,revision?:number){
  const data=await call('quote','&id='+encodeURIComponent(id)+(revision?'&revision='+revision:''))
  if(!isQuote(data?.quote,opportunityId)||!Array.isArray(data.versions)||!data.versions.every(isVersion))throw Error('Cotización QA inválida.')
  if(mounted.current){setQuote(data.quote);setVersions(data.versions);setConfirm(false);if(data.quote.lines.length===1){setDescription(data.quote.lines[0].description);setQuantity(String(data.quote.lines[0].quantity));setUnit(data.quote.lines[0].unitMinor);setCurrency(data.quote.currency)}}
 }
 async function act(task:()=>Promise<void>,success:string){
  if(lock.current)return
  lock.current=true;setBusy(true);setStatus('Procesando…')
  try{await task();if(mounted.current)setStatus(success)}
  catch(e){if(mounted.current)setStatus(e instanceof Error?e.message:'Error QA.')}
  finally{lock.current=false;if(mounted.current)setBusy(false)}
 }
 useEffect(()=>{mounted.current=true;void act(loadList,'Cotizaciones y órdenes consultadas en SQL local.');return()=>{mounted.current=false}},[])
 function line(){return {description,quantity:Number(quantity),unitMinor:unit}}
 async function save(e:FormEvent){
  e.preventDefault()
  if(!canWrite||(quote&&(!isLatest||quote.lines.length!==1)))return
  await act(async()=>{
   const data=await call('quote',quote?'&id='+encodeURIComponent(quote.id):'',quote?'PATCH':'POST',quote?{expectedRevision:quote.revision,validUntil:date(),lines:[line()]}:{opportunityId,currency,validUntil:date(),lines:[line()]})
   if(!isQuote(data,opportunityId))throw Error('Respuesta QA inválida.')
   await loadList();await loadQuote(data.id)
  },'Versión guardada y consultada desde SQL local.')
 }
 async function accept(){
  if(!quote||!isLatest||!confirm||!canWrite)return
  const id=quote.id,revision=quote.revision
  await act(async()=>{
   // Stable reference for exact replay on an ambiguous response; no duplicated order.
   const result=await call('acceptance','','POST',{quoteId:id,revision,acceptanceRef:'qa-'+id+'-r'+revision,confirmed:true})
   const accepted=result as Order&{quoteId?:string;quoteRevision?:number;currency?:string;totalMinor?:string}
   if(!isOrder(result)||accepted.opportunityId!==opportunityId||accepted.quoteId!==id||accepted.quoteRevision!==revision||accepted.currency!==quote.currency||accepted.totalMinor!==quote.totalMinor)throw Error('Respuesta de aceptación inválida; recarga SQL.')
   const stored=await call('orders','&id='+encodeURIComponent(result.id))
   if(!isOrder(stored?.order)||stored.order.id!==result.id||stored.order.opportunityId!==opportunityId)throw Error('No se pudo verificar la orden. Recarga SQL.')
   await loadList();setConfirm(false);await onAccepted()
  },'Aceptación ficticia registrada; orden verificada en SQL y oportunidad ganada.')
 }
 return <section aria-label="Cotizaciones y órdenes QA" className="rounded-xl bg-white border p-4 space-y-4">
 <div className="flex justify-between gap-2"><h2 className="font-bold text-xl">Cotizaciones · {title}</h2><button disabled={busy} onClick={onClose} className="underline">Cerrar cotizaciones</button></div>
 <p className="text-sm">Cotizaciones y aceptación ficticias, sin envío, firma, cobro ni operación comercial real. Valores en unidades menores (CLP: pesos; USD: centavos).</p>
 <button disabled={busy} onClick={()=>void act(async()=>{await loadList();if(quote)await loadQuote(quote.id)},'Lista SQL actualizada.')} className="border rounded p-2">Recargar cotizaciones y órdenes</button>
 <ul className="space-y-2">{quotes.map(q=><li key={q.id}><button disabled={busy} onClick={()=>void act(()=>loadQuote(q.id),'Cotización consultada.')} className="underline">Consultar cotización {q.id.slice(0,8)} · Rev. {q.revision} · {q.currency} {q.total_minor}</button></li>)}</ul>
 {canWrite&&<button disabled={busy} onClick={()=>{setQuote(null);setVersions([]);setConfirm(false)}} className="border rounded p-2">Nueva cotización</button>}
 {quote&&<div className="rounded bg-slate-100 p-3"><h3 className="font-semibold">Cotización guardada · Revisión {quote.revision}</h3><p>Total exacto: {quote.currency} {quote.totalMinor}</p><p>Válida hasta (UTC): {quote.validUntil}</p><ul>{quote.lines.map((l,i)=><li key={i}>{l.description} · {l.quantity} × {l.unitMinor} = {l.totalMinor}</li>)}</ul><h4 className="font-semibold mt-2">Versiones inmutables</h4>{versions.map(v=><button className="block underline" key={v.revision} disabled={busy} onClick={()=>void act(()=>loadQuote(quote.id,v.revision),'Versión histórica consultada.')}>Ver revisión {v.revision} · {v.totalMinor}</button>)}</div>}
 {canWrite&&(!quote||(isLatest&&quote.lines.length===1))&&<form onSubmit={save} className="grid gap-3 sm:grid-cols-4"><label>Descripción ficticia<input required maxLength={240} value={description} onChange={e=>setDescription(e.target.value)} className="border rounded p-2 w-full"/></label><label>Cantidad<input required type="number" min="1" max="100000" step="1" value={quantity} onChange={e=>setQuantity(e.target.value)} className="border rounded p-2 w-full"/></label><label>Valor unitario menor<input required pattern="0|[1-9][0-9]{0,17}" inputMode="numeric" value={unit} onChange={e=>setUnit(e.target.value)} className="border rounded p-2 w-full"/></label>{!quote&&<label>Moneda<select value={currency} onChange={e=>setCurrency(e.target.value as Currency)} className="border rounded p-2 w-full"><option>CLP</option><option>USD</option></select></label>}<button disabled={busy} type="submit" className="rounded bg-teal-700 text-white p-2">{quote?'Guardar nueva revisión':'Crear cotización ficticia'}</button></form>}
 {quote&&quote.lines.length>1&&<p className="text-sm">Esta interfaz solo edita cotizaciones de una línea; las versiones de varias líneas son de lectura y aceptación.</p>}
 {quote&&canWrite&&isLatest&&<div className="border rounded p-3 space-y-3"><label className="flex gap-2"><input type="checkbox" checked={confirm} onChange={e=>setConfirm(e.target.checked)}/>Confirmo la aceptación ficticia de esta revisión exacta.</label><button disabled={busy||!confirm} onClick={()=>void accept()} className="rounded bg-teal-700 text-white p-3 disabled:opacity-50">Aceptar cotización y crear orden QA</button></div>}
 <h3 className="font-bold">Órdenes SQL de esta oportunidad</h3>{orders.length?<ul>{orders.map(o=><li key={o.id} className="break-all">Orden {o.id} · {o.status}</li>)}</ul>:<p>Sin órdenes guardadas.</p>}
 <p role="status" aria-label="Estado de cotización" className="bg-amber-50 border rounded p-2">{status}</p>
 </section>
}
