'use client'
import Link from 'next/link'
import {useEffect,useRef,useState} from 'react'
import {isCurrency,money,toMajor,fromMajor,type Currency} from '@/lib/finance/money'
const endpoint='/api/crm/qa?siteId=sa&resource='
type Doc={id:string;documentRef:string;kind:'receivable'|'payable';currency:Currency;totalMinor:string;approval:string;orderId:string|null}
type Event={id:string;kind:string;amountMinor:string;currency:Currency}
type Balance={currency:Currency;totalMinor:string;settledMinor:string;balanceMinor:string}
type Snapshot={balance:Balance;events:Event[]}
type Movement={id:string;direction:string;currency:Currency;amount_minor:string;event_id:string|null}
type Order={id:string;status:string}
type Totals={currency:Currency;receivable_due_minor:string;payable_due_minor:string;pending_payable_minor:string;cash_net_minor:string;unmatched_event_minor:string;unmatched_cash_minor:string}
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(v)
const minor=(v:unknown):v is string=>typeof v==='string'&&/^(0|[1-9]\d{0,17})$/.test(v)&&!(/\s/.test(v))
const wide=(v:unknown):v is string=>typeof v==='string'&&/^(0|-?[1-9]\d{0,31})$/.test(v)&&!(/\s/.test(v))
const doc=(v:unknown):v is Doc=>record(v)&&id(v.id)&&typeof v.documentRef==='string'&&['receivable','payable'].includes(String(v.kind))&&isCurrency(v.currency)&&minor(v.totalMinor)&&typeof v.approval==='string'&&(v.orderId===null||id(v.orderId))
const order=(v:unknown):v is Order=>record(v)&&id(v.id)&&typeof v.status==='string'
const event=(v:unknown):v is Event=>record(v)&&id(v.id)&&['payment','reversal'].includes(String(v.kind))&&isCurrency(v.currency)&&minor(v.amountMinor)
const movement=(v:unknown):v is Movement=>record(v)&&id(v.id)&&['in','out'].includes(String(v.direction))&&isCurrency(v.currency)&&minor(v.amount_minor)&&(v.event_id===null||id(v.event_id))
const totalKeys=['receivable_due_minor','payable_due_minor','pending_payable_minor','cash_net_minor','unmatched_event_minor','unmatched_cash_minor'] as const
const totals=(v:unknown):v is Totals=>record(v)&&isCurrency(v.currency)&&totalKeys.every(k=>wide(v[k]))
function array<T>(v:unknown,guard:(v:unknown)=>v is T):T[]{if(!Array.isArray(v)||!v.every(guard))throw Error('Respuesta SQL QA inválida.');return v}
function snapshot(v:unknown):Snapshot{if(!record(v)||!record(v.balance)||!isCurrency(v.balance.currency)||!minor(v.balance.totalMinor)||!minor(v.balance.settledMinor)||!minor(v.balance.balanceMinor))throw Error('Saldo SQL inválido.');return {balance:v.balance as Balance,events:array(v.events,event)}}
const today=()=>new Date().toISOString().slice(0,10)
const fmt=(currency:Currency,amount:string)=>currency+' '+toMajor(money(currency,amount))
async function call(resource:string,query='',method='GET',body?:unknown,key?:string){
 const r=await fetch(endpoint+resource+query,{method,cache:'no-store',...(body===undefined?{}:{headers:{'content-type':'application/json',...(key?{'idempotency-key':key}:{})},body:JSON.stringify(body)})})
 if(!r.ok)throw Error(({400:'Datos o confirmación inválidos.',403:'Operación fuera de permisos.',404:'Registro fuera de alcance.',409:'Conflicto, duplicado o saldo insuficiente. Recarga SQL.',503:'QA no disponible. Recarga SQL antes de repetir.'} as Record<number,string>)[r.status]??'Error QA; recarga SQL.')
 return (await r.json()).data
}
export function FinanceLocalQA(){
 const [docs,setDocs]=useState<Doc[]>([]),[orders,setOrders]=useState<Order[]>([]),[report,setReport]=useState<Totals[]>([]),[moves,setMoves]=useState<Movement[]>([])
 const [selected,setSelected]=useState(''),[orderId,setOrderId]=useState(''),[detail,setDetail]=useState<Snapshot|null>(null),[eventId,setEventId]=useState(''),[moveId,setMoveId]=useState('')
 const [currency,setCurrency]=useState<Currency>('CLP'),[expense,setExpense]=useState('1000'),[expenseRef,setExpenseRef]=useState('QA-AP-1'),[amount,setAmount]=useState('100'),[cashAmount,setCashAmount]=useState('100'),[cashDirection,setCashDirection]=useState<'in'|'out'>('in'),[cashCurrency,setCashCurrency]=useState<Currency>('CLP'),[statementRef,setStatementRef]=useState('QA-statement-1')
 const [busy,setBusy]=useState(true),[confirmed,setConfirmed]=useState(false),[status,setStatus]=useState('Consultando SQL…')
 const mounted=useRef(false),lock=useRef(false),date=useRef(today())
 const range='&from='+date.current+'&to='+date.current
 async function loadBase(){
  const [ar,ap,o,r,c]=await Promise.all([call('receivables'),call('payables'),call('orders'),call('financeReport',range),call('cash',range)])
  const rows=[...array(ar?.documents,doc),...array(ap?.documents,doc)],ord=array(o?.orders,order),rep=array(r?.totals,totals),cash=array(c?.movements,movement)
  if(mounted.current){setDocs(rows);setOrders(ord);setReport(rep);setMoves(cash)}
 }
 async function loadDetail(d:string){const value=snapshot(await call('payments','&id='+encodeURIComponent(d)));if(mounted.current){setSelected(d);setDetail(value);setEventId('');setMoveId('')}}
 async function action(task:()=>Promise<void>,message:string,mutation=false){
  if(lock.current||(mutation&&!confirmed))return
  lock.current=true;setBusy(true);if(mutation)setConfirmed(false);setStatus('Procesando SQL…')
  try{await task();if(mounted.current)setStatus(message)}catch(e){if(mounted.current)setStatus(e instanceof Error?e.message:'Error QA. Recarga SQL.')}
  finally{lock.current=false;if(mounted.current)setBusy(false)}
 }
 useEffect(()=>{mounted.current=true;void action(loadBase,'SQL local consultado.');return()=>{mounted.current=false}},[])
 const chosen=docs.find(d=>d.id===selected)
 function run(task:()=>Promise<void>,message:string){void action(task,message,true)}
 function receivable(){run(async()=>{const r=await call('receivables','','POST',{orderId,documentRef:'QA-AR-'+orderId,issuedOn:date.current,dueOn:date.current});if(!doc(r))throw Error('Respuesta inválida. Recarga SQL.');await loadBase();await loadDetail(r.id)},'Cuenta por cobrar ficticia creada desde orden aceptada.')}
 function payable(){run(async()=>{const r=await call('payables','','POST',{documentRef:expenseRef,category:'services',counterpartyLabel:'Proveedor ficticio',currency,totalMinor:fromMajor(currency,expense).minor,issuedOn:date.current,dueOn:date.current});if(!doc(r))throw Error('Respuesta inválida. Recarga SQL.');await loadBase();await loadDetail(r.id)},'Cuenta por pagar ficticia pendiente de decisión.')}
 function approve(d:Doc,decision:'approved'|'rejected'){run(async()=>{await call('approval','&id='+d.id,'PATCH',{decision,reason:'Decisión ficticia QA del gerente'});await loadBase();await loadDetail(d.id)},'Decisión del gerente ficticio registrada.')}
 function pay(){if(!chosen||!detail)return;const d=chosen.id,b=detail.balance;run(async()=>{const key='qa-payment-'+d+'-'+b.settledMinor;await call('payments','&id='+d,'POST',{kind:'payment',currency:b.currency,amountMinor:fromMajor(b.currency,amount).minor,externalRef:key,occurredOn:date.current,reason:'Registro ficticio de liquidación',confirmed:true},key);await loadBase();await loadDetail(d)},'Liquidación ficticia registrada; saldo SQL consultado.')}
 function cash(){run(async()=>{await call('cash','','POST',{direction:cashDirection,currency:cashCurrency,amountMinor:fromMajor(cashCurrency,cashAmount).minor,statementRef,occurredOn:date.current,evidenceLabel:'Extracto ficticio independiente QA',confirmed:true});await loadBase()},'Movimiento manual ficticio registrado; no verificado por banco.')}
 function match(){if(!moveId||!eventId)return;run(async()=>{await call('cash','&id='+moveId,'PATCH',{eventId,reason:'Conciliación manual ficticia QA',confirmed:true});await loadBase();setEventId('');setMoveId('')},'Conciliación registrada en SQL.')}
 const btn='rounded bg-teal-700 p-2 text-white disabled:opacity-40',field='block border rounded p-2 w-full',section='bg-white rounded-xl border p-4 space-y-3'
 return <main id="main-content" tabIndex={-1} className="min-h-screen bg-slate-100 text-slate-900 p-4 sm:p-8"><div className="max-w-5xl mx-auto space-y-4">
 <header><Link href="/" className="underline">Módulos</Link> · <Link href="/crm" className="underline">CRM</Link> · <Link href="/inventory" className="underline">Inventario</Link><h1 className="text-3xl font-bold">Finanzas · QA local</h1><p>Solo datos ficticios; misma SQL en memoria que CRM e inventario. Finanzas y gerente son roles fijos distintos. No ejecuta pagos, emite facturas, calcula impuestos ni conecta bancos. Gerencia consulta estos mismos registros del proceso; tótem utiliza otro fixture. Fecha de prueba UTC: {date.current}.</p></header>
 <p role="status" className="bg-amber-50 border rounded p-3">{status}</p>
 <button className="border rounded p-2" disabled={busy} onClick={()=>void action(async()=>{await loadBase();if(selected)await loadDetail(selected)},'SQL actualizado.')}>Recargar SQL</button>
 <label className="block bg-amber-100 rounded p-3"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/> Confirmo la próxima operación ficticia.</label>
 <section className={section}><h2 className="font-bold">1. Cuenta por cobrar desde orden aceptada</h2><label>Orden SQL<select className={field} value={orderId} onChange={e=>setOrderId(e.target.value)}><option value="">Seleccionar orden</option>{orders.filter(o=>!docs.some(d=>d.orderId===o.id)).map(o=><option key={o.id} value={o.id}>{o.id.slice(0,8)} · {o.status}</option>)}</select></label><button disabled={busy||!confirmed||!orderId} className={btn} onClick={receivable}>Registrar cuenta por cobrar QA</button></section>
 <section className={section}><h2 className="font-bold">2. Cuenta por pagar y decisión separada</h2><label>Referencia ficticia<input className={field} value={expenseRef} maxLength={120} onChange={e=>setExpenseRef(e.target.value)}/></label><label>Moneda<select className={field} value={currency} onChange={e=>setCurrency(e.target.value as Currency)}><option>CLP</option><option>USD</option></select></label><label>Monto en moneda seleccionada<input className={field} value={expense} onChange={e=>setExpense(e.target.value)} inputMode="decimal"/></label><button className={btn} disabled={busy||!confirmed} onClick={payable}>Crear cuenta por pagar QA</button>
 {docs.filter(d=>d.kind==='payable'&&d.approval==='pending').map(d=><article key={d.id} className="border p-2"><p>{d.documentRef} · {fmt(d.currency,d.totalMinor)}</p><button disabled={busy||!confirmed} onClick={()=>approve(d,'approved')} className={btn}>Aprobar (gerente)</button> <button disabled={busy||!confirmed} onClick={()=>approve(d,'rejected')} className={btn}>Rechazar (gerente)</button></article>)}</section>
 <section className={section}><h2 className="font-bold">3. Consultar obligaciones y liquidaciones</h2><label>Documento QA<select className={field} value={selected} disabled={busy} onChange={e=>{const d=e.target.value;setSelected(d);setDetail(null);setEventId('');setMoveId('');if(d)void action(()=>loadDetail(d),'Saldo SQL consultado.')}}><option value="">Seleccionar documento</option>{docs.map(d=><option key={d.id} value={d.id}>{d.documentRef} · {d.approval} · {fmt(d.currency,d.totalMinor)}</option>)}</select></label>
 {detail&&chosen&&<><p>Total {fmt(detail.balance.currency,detail.balance.totalMinor)} · Liquidado {fmt(detail.balance.currency,detail.balance.settledMinor)} · Pendiente {fmt(detail.balance.currency,detail.balance.balanceMinor)}</p><ul>{detail.events.map(e=><li key={e.id}>{e.kind} · {fmt(e.currency,e.amountMinor)} · {e.id.slice(0,8)}</li>)}</ul><label>Monto de liquidación ficticia<input className={field} value={amount} inputMode="decimal" onChange={e=>setAmount(e.target.value)}/></label><button className={btn} disabled={busy||!confirmed||chosen.approval!=='approved'||detail.balance.balanceMinor==='0'} onClick={pay}>Registrar liquidación QA</button></>}</section>
 <section className={section}><h2 className="font-bold">4. Caja manual separada y conciliación</h2><label>Referencia extracto ficticio<input className={field} value={statementRef} onChange={e=>setStatementRef(e.target.value)}/></label><label>Dirección<select className={field} value={cashDirection} onChange={e=>setCashDirection(e.target.value as 'in'|'out')}><option value="in">Entrada</option><option value="out">Salida</option></select></label><label>Moneda<select className={field} value={cashCurrency} onChange={e=>setCashCurrency(e.target.value as Currency)}><option>CLP</option><option>USD</option></select></label><label>Monto manual<input className={field} value={cashAmount} inputMode="decimal" onChange={e=>setCashAmount(e.target.value)}/></label><button className={btn} disabled={busy||!confirmed} onClick={cash}>Registrar movimiento QA</button>
 <label>Movimiento sin conciliar<select className={field} value={moveId} onChange={e=>setMoveId(e.target.value)}><option value="">Seleccionar movimiento</option>{moves.filter(m=>!m.event_id).map(m=><option key={m.id} value={m.id}>{m.id.slice(0,8)} · {m.direction} · {fmt(m.currency,m.amount_minor)}</option>)}</select></label><label>Liquidación del documento elegido<select className={field} value={eventId} onChange={e=>setEventId(e.target.value)}><option value="">Seleccionar evento</option>{detail?.events.filter(e=>!moves.some(m=>m.event_id===e.id)).map(e=><option key={e.id} value={e.id}>{e.id.slice(0,8)} · {fmt(e.currency,e.amountMinor)}</option>)}</select></label><button className={btn} disabled={busy||!confirmed||!eventId||!moveId} onClick={match}>Conciliar registros QA</button></section>
 <section className={section}><h2 className="font-bold">5. Reporte SQL por moneda (unidades menores exactas)</h2><p>No es estado financiero ni extracto bancario. CLP en pesos, USD en centavos; no se suman monedas.</p>{report.map(r=><article key={r.currency} className="border rounded p-2"><h3>{r.currency}</h3><p>Por cobrar {r.receivable_due_minor} · Por pagar {r.payable_due_minor} · Aprobación pendiente {r.pending_payable_minor}</p><p>Caja neta {r.cash_net_minor} · Eventos sin conciliar {r.unmatched_event_minor} · Caja sin conciliar {r.unmatched_cash_minor}</p></article>)}</section>
 </div></main>
}
