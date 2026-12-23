'use client'
import {useEffect,useRef,useState,type FormEvent} from 'react'
import Link from 'next/link'
const URL='/api/crm/qa?siteId=sa',ITEM='qa-item',LOCATION='qa-location',UNIT='piece'
type Id={id:string}
type Stock={onHandMinor:string;reservedMinor:string;availableMinor:string;events:{source_id:string;source_kind:string;direction:string;quantity_minor:string;reference:string}[]}
type PurchaseList=Id&{purchase_ref:string}
type Purchase=Id&{purchaseRef:string;status:string;lines:(Id&{itemId:string;unit:string;orderedMinor:string;receivedMinor:string;remainingMinor:string})[]}
type Order=Id&{status:string;opportunityId:string}
type Reservation=Id&{orderId:string;itemId:string;locationId:string;quantityMinor:string;status:string}
type Shipment=Id&{reservationId:string;orderId:string;quantityMinor:string;status:string}
type Delivery={shipmentId:string;deliveredMinor:string;missingMinor:string;pendingMinor:string;status:string;events:(Id&{outcome:string;quantityMinor:string})[]}
type Recon={shipmentId:string;returnedMinor:string;netStockOutMinor:string;unresolvedMissingMinor:string}
const id=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(x)
const minor=(x:unknown):x is string=>typeof x==='string'&&/^(0|[1-9]\d{0,31})$/.test(x)&&!/\s/.test(x)
const str=(x:unknown):x is string=>typeof x==='string'
const record=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x)
function array<T>(x:unknown,guard:(v:unknown)=>v is T):T[]{if(!Array.isArray(x)||!x.every(guard))throw Error('Respuesta SQL QA inválida.');return x}
const purchaseList=(v:unknown):v is PurchaseList=>record(v)&&id(v.id)&&str(v.purchase_ref)
const order=(v:unknown):v is Order=>record(v)&&id(v.id)&&id(v.opportunityId)&&str(v.status)
const reservation=(v:unknown):v is Reservation=>record(v)&&id(v.id)&&id(v.orderId)&&id(v.itemId)&&id(v.locationId)&&minor(v.quantityMinor)&&str(v.status)
const shipment=(v:unknown):v is Shipment=>record(v)&&id(v.id)&&id(v.reservationId)&&id(v.orderId)&&minor(v.quantityMinor)&&str(v.status)
const event=(v:unknown):v is Delivery['events'][number]=>record(v)&&id(v.id)&&(v.outcome==='delivered'||v.outcome==='missing')&&minor(v.quantityMinor)
function stock(v:unknown):Stock{
 if(!record(v)||!minor(v.onHandMinor)||!minor(v.reservedMinor)||!minor(v.availableMinor)||!Array.isArray(v.events)||!v.events.every(e=>record(e)&&id(e.source_id)&&str(e.source_kind)&&str(e.direction)&&minor(e.quantity_minor)&&str(e.reference)))throw Error('Saldo SQL inválido.')
 return v as Stock
}
function purchase(v:unknown):Purchase{
 if(!record(v)||!id(v.id)||!str(v.purchaseRef)||!str(v.status)||!Array.isArray(v.lines)||!v.lines.every(l=>record(l)&&id(l.id)&&id(l.itemId)&&str(l.unit)&&minor(l.orderedMinor)&&minor(l.receivedMinor)&&minor(l.remainingMinor)))throw Error('Compra SQL inválida.')
 return v as Purchase
}
function delivery(v:unknown):Delivery{
 if(!record(v)||!id(v.shipmentId)||!minor(v.deliveredMinor)||!minor(v.missingMinor)||!minor(v.pendingMinor)||!str(v.status))throw Error('Entrega SQL inválida.')
 return {...v,events:array(v.events,event)} as Delivery
}
function recon(v:unknown):v is Recon{return record(v)&&id(v.shipmentId)&&minor(v.returnedMinor)&&minor(v.netStockOutMinor)&&minor(v.unresolvedMissingMinor)}
async function call(resource:string,query='',method='GET',body?:unknown){
 const response=await fetch(URL+'&resource='+resource+query,{method,cache:'no-store',...(body===undefined?{}:{headers:{'content-type':'application/json'},body:JSON.stringify(body)})})
 if(!response.ok)throw Error(({400:'Datos o confirmación inválidos.',404:'Recurso fuera de alcance.',405:'Operación no permitida.',409:'Conflicto de estado, duplicado o saldo insuficiente. Revisa SQL.',503:'QA no disponible; sin confirmación de resultado. Recarga SQL antes de reintentar.'} as Record<number,string>)[response.status]??'Error QA.')
 return (await response.json()).data
}
const ref=(prefix:string,idValue:string,suffix='')=>prefix+'-'+idValue.slice(0,36)+(suffix?'-'+suffix:'')
export function InventoryLocalQA(){
 const [value,setValue]=useState<Stock|null>(null),[purchases,setPurchases]=useState<PurchaseList[]>([]),[orders,setOrders]=useState<Order[]>([]),[reservations,setReservations]=useState<Reservation[]>([]),[shipments,setShipments]=useState<Shipment[]>([])
 const [chosenPurchase,setChosenPurchase]=useState<Purchase|null>(null),[chosenShipment,setChosenShipment]=useState<Shipment|null>(null),[del,setDel]=useState<Delivery|null>(null),[reconciliation,setReconciliation]=useState<Recon|null>(null)
 const [orderId,setOrderId]=useState(''),[purchaseRef,setPurchaseRef]=useState('QA-PO-1'),[purchaseQty,setPurchaseQty]=useState('10'),[receiptQty,setReceiptQty]=useState('10'),[reserveQty,setReserveQty]=useState('6'),[deliveryQty,setDeliveryQty]=useState('4'),[outcome,setOutcome]=useState<'delivered'|'missing'>('delivered'),[returnQty,setReturnQty]=useState('1'),[returnEvent,setReturnEvent]=useState('')
 const [busy,setBusy]=useState(true),[status,setStatus]=useState('Cargando SQL local…'),[confirmed,setConfirmed]=useState(false)
 const mounted=useRef(false),lock=useRef(false)
 async function loadBase(){
  const [s,p,o,r,h]=await Promise.all([call('stock','&id='+ITEM+'&locationId='+LOCATION),call('purchase'),call('orders'),call('reservation'),call('shipment')])
  if(mounted.current){setValue(stock(s));setPurchases(array(p?.purchases,purchaseList));setOrders(array(o?.orders,order));setReservations(array(r?.reservations,reservation).filter(r=>r.itemId===ITEM&&r.locationId===LOCATION));setShipments(array(h?.shipments,shipment))}
 }
 async function loadPurchase(p:string){const data=purchase(await call('purchase','&id='+encodeURIComponent(p)));if(mounted.current)setChosenPurchase(data)}
 async function loadShipment(s:string){
  const [ships,d,r]=await Promise.all([call('shipment','&id='+encodeURIComponent(s)),call('delivery','&id='+encodeURIComponent(s)),call('returns','&id='+encodeURIComponent(s))])
  const ship=array(ships?.shipments,shipment)[0],detail=delivery(d),reconData=array(r?.shipments,recon)[0]
  if(!ship||ship.id!==s||detail.shipmentId!==s||!reconData||reconData.shipmentId!==s)throw Error('Detalle SQL inválido.')
  if(mounted.current){setChosenShipment(ship);setDel(detail);setReconciliation(reconData)}
 }
 async function act(task:()=>Promise<void>,description:string,mutation=false){
  if(lock.current||mutation&&!confirmed)return
  lock.current=true;setBusy(true);setStatus('Procesando…')
  if(mutation)setConfirmed(false)
  try{await task();if(mounted.current)setStatus(description)}
  catch(e){if(mounted.current)setStatus(e instanceof Error?e.message:'Error QA.')}
  finally{lock.current=false;if(mounted.current)setBusy(false)}
 }
 useEffect(()=>{mounted.current=true;void act(loadBase,'Registros consultados desde SQL local.');return()=>{mounted.current=false}},[])
 const line=chosenPurchase?.lines.find(l=>l.itemId===ITEM&&l.unit===UNIT)
 const applicable=shipments.filter(s=>!orderId||s.orderId===orderId)
 async function createPurchase(e:FormEvent){e.preventDefault();valMutate(async()=>{const p=purchase(await call('purchase','','POST',{purchaseRef,supplierLabel:'Proveedor ficticio',lines:[{itemId:ITEM,unit:UNIT,quantityMinor:purchaseQty}]}));await loadBase();await loadPurchase(p.id)},'Compra ficticia guardada en SQL.')}
 function valMutate(task:()=>Promise<void>,success:string){void act(task,success,true)}
 function receive(){if(!chosenPurchase||!line)return;const p=chosenPurchase.id;valMutate(async()=>{await call('purchase','&id='+p,'PATCH',{lineId:line.id,locationId:LOCATION,unit:UNIT,quantityMinor:receiptQty,receiptRef:ref('qa-recv',p,line.receivedMinor),confirmed:true});await loadBase();await loadPurchase(p)},'Recepción registrada; stock actualizado.')}
 function reserve(){if(!orderId)return;valMutate(async()=>{await call('reservation','','POST',{orderId,itemId:ITEM,locationId:LOCATION,unit:UNIT,quantityMinor:reserveQty,reservationRef:ref('qa-res',orderId),reason:'Reserva logística ficticia',confirmed:true});await loadBase()},'Reserva ficticia registrada; saldo disponible actualizado.')}
 function prepare(r:Reservation){valMutate(async()=>{const data=await call('shipment','','POST',{reservationId:r.id,assigneeMembershipId:'operator',shipmentRef:ref('qa-ship',r.id),confirmed:true});if(!id(data?.shipment?.id))throw Error('Respuesta inválida; recarga SQL.');await loadBase();await loadShipment(data.shipment.id)},'Envío ficticio preparado por bodega.')}
 function advance(s:Shipment,action:'release'|'dispatch'){valMutate(async()=>{await call(action==='dispatch'?'dispatch':'shipment','&id='+s.id,'PATCH',{action,reason:action==='release'?'Liberación QA por bodega':'Despacho QA por operador asignado',confirmed:true});await loadBase();await loadShipment(s.id)},action==='release'?'Envío liberado por bodega.':'Despacho registrado por operador; stock actualizado.')}
 function deliver(){if(!chosenShipment||!del)return;const s=chosenShipment.id;valMutate(async()=>{await call('delivery','&id='+s,'POST',{outcome,unit:UNIT,quantityMinor:deliveryQty,deliveryRef:ref('qa-del',s,del.pendingMinor),evidenceLabel:'Evidencia ficticia local',reason:'Resultado de entrega QA',confirmed:true});await loadBase();await loadShipment(s)},'Resultado ficticio de entrega registrado.')}
 function returnUnits(){if(!chosenShipment||!returnEvent)return;const s=chosenShipment.id;valMutate(async()=>{await call('returns','&id='+s,'POST',{deliveryEventId:returnEvent,unit:UNIT,quantityMinor:returnQty,returnRef:ref('qa-return',returnEvent),reason:'Devolución QA reingresable',evidenceLabel:'Evidencia ficticia local',confirmed:true,restockable:true});await loadBase();await loadShipment(s)},'Devolución ficticia registrada; conciliación consultada.')}
 const btn='rounded bg-teal-700 p-2 text-white disabled:opacity-40',field='block border rounded p-2 w-full'
 return <main id="main-content" tabIndex={-1} className="min-h-screen bg-slate-100 text-slate-900 p-4 sm:p-8"><div className="max-w-6xl mx-auto space-y-5">
 <header><Link href="/" className="underline text-teal-700">Módulos</Link><Link href="/crm" className="ml-4 underline text-teal-700">CRM (crear orden aceptada)</Link><Link href="/finance" className="ml-4 underline text-teal-700">Finanzas</Link><h1 className="text-3xl font-bold mt-3">Inventario y logística · QA local</h1><p>Datos ficticios únicamente. Misma base SQL en memoria que CRM; roles fijos de bodega y operador simulados. Sin compras, envíos, pagos ni datos reales. Gerencia consulta estos mismos registros; tótem conserva otro fixture.</p></header>
 <p role="status" className="border bg-amber-50 rounded p-3">{status}</p>
 <button disabled={busy} onClick={()=>void act(async()=>{await loadBase();if(chosenPurchase)await loadPurchase(chosenPurchase.id);if(chosenShipment)await loadShipment(chosenShipment.id)},'SQL actualizado.')} className="border p-2 rounded">Recargar SQL</button>
 <label className="block rounded border bg-amber-100 p-3"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/> Confirmo la siguiente operación ficticia (requerida antes de cada cambio).</label>
 <section className="bg-white border rounded-xl p-4"><h2 className="font-bold">Stock · Producto ficticio / Ubicación ficticia · piezas</h2>{value&&<><dl className="grid grid-cols-3 gap-3 mt-2"><div><dt>Existencia</dt><dd className="font-bold">{value.onHandMinor}</dd></div><div><dt>Reservado</dt><dd className="font-bold">{value.reservedMinor}</dd></div><div><dt>Disponible</dt><dd className="font-bold">{value.availableMinor}</dd></div></dl><ul className="mt-3">{value.events.map(e=><li key={e.source_id+e.source_kind}>{e.source_kind} · {e.direction==='in'?'+':'−'}{e.quantity_minor} · {e.reference}</li>)}</ul></>}</section>
 <section className="bg-white border rounded-xl p-4 space-y-3"><h2 className="font-bold">1. Compra y recepción</h2><form onSubmit={createPurchase} className="grid gap-2 sm:grid-cols-3"><label>Referencia ficticia<input required maxLength={120} value={purchaseRef} onChange={e=>setPurchaseRef(e.target.value)} className={field}/></label><label>Piezas a comprar<input required pattern="[1-9][0-9]{0,17}" value={purchaseQty} onChange={e=>setPurchaseQty(e.target.value)} className={field}/></label><button disabled={busy||!confirmed} className={btn}>Crear compra QA</button></form>
 {purchases.map(p=><button key={p.id} disabled={busy} onClick={()=>void act(()=>loadPurchase(p.id),'Compra consultada.')} className="block underline">Ver compra {p.purchase_ref}</button>)}
 {chosenPurchase&&line&&<div className="border p-3 rounded space-y-2"><p>{chosenPurchase.purchaseRef} · {chosenPurchase.status}</p><p>Comprado {line.orderedMinor} · Recibido {line.receivedMinor} · Pendiente {line.remainingMinor}</p>{line.remainingMinor!=='0'&&<><label>Piezas recibidas<input value={receiptQty} onChange={e=>setReceiptQty(e.target.value)} className={field}/></label><button disabled={busy||!confirmed} onClick={receive} className={btn}>Registrar recepción QA</button></>}</div>}</section>
 <section className="bg-white border rounded-xl p-4 space-y-3"><h2 className="font-bold">2. Reserva para una orden aceptada de CRM</h2><label>Orden SQL<select className={field} value={orderId} onChange={e=>{setOrderId(e.target.value);setChosenShipment(null);setDel(null);setReconciliation(null);setReturnEvent('')}}><option value="">Seleccionar orden</option>{orders.filter(o=>['confirmed','planned','assigned','in_progress'].includes(o.status)).map(o=><option key={o.id} value={o.id}>{o.id.slice(0,8)} · {o.status}</option>)}</select></label>
 {!orders.length&&<p>No hay órdenes aceptadas: créala primero en CRM.</p>}<label>Piezas a reservar<input value={reserveQty} onChange={e=>setReserveQty(e.target.value)} className={field}/></label><button disabled={busy||!confirmed||!orderId} onClick={reserve} className={btn}>Reservar stock QA</button>
 {reservations.filter(r=>!orderId||r.orderId===orderId).map(r=><article key={r.id} className="border rounded p-3"><p>Reserva {r.id.slice(0,8)} · {r.quantityMinor} piezas · {r.status}</p>{r.status==='active'&&!shipments.some(s=>s.reservationId===r.id&&s.status!=='cancelled')&&<button className={btn} disabled={busy||!confirmed} onClick={()=>prepare(r)}>Preparar envío QA</button>}</article>)}</section>
 <section className="bg-white border rounded-xl p-4 space-y-3"><h2 className="font-bold">3. Preparación, liberación y despacho</h2>{applicable.map(s=><article key={s.id} className="rounded border p-3 space-y-2"><p>Envío {s.id.slice(0,8)} · {s.quantityMinor} piezas · {s.status}</p><button disabled={busy} onClick={()=>void act(async()=>{await loadShipment(s.id);setReturnEvent('')},'Envío consultado.')} className="underline">Ver entrega y conciliación</button>{s.status==='prepared'&&<button disabled={busy||!confirmed} onClick={()=>advance(s,'release')} className={btn}>Liberar envío (bodega)</button>}{s.status==='released'&&<button disabled={busy||!confirmed} onClick={()=>advance(s,'dispatch')} className={btn}>Despachar (operador asignado)</button>}</article>)}</section>
 <section className="bg-white border rounded-xl p-4 space-y-3"><h2 className="font-bold">4. Entrega, faltantes y devolución</h2>{chosenShipment&&del&&reconciliation?<><p>Envío {chosenShipment.id.slice(0,8)} · {del.status}</p><p>Entregado {del.deliveredMinor} · Faltante {del.missingMinor} · Pendiente {del.pendingMinor}</p>{del.pendingMinor!=='0'&&<><label>Resultado<select value={outcome} onChange={e=>setOutcome(e.target.value as 'delivered'|'missing')} className={field}><option value="delivered">Entregado</option><option value="missing">Faltante</option></select></label><label>Piezas del resultado<input value={deliveryQty} onChange={e=>setDeliveryQty(e.target.value)} className={field}/></label><button disabled={busy||!confirmed} onClick={deliver} className={btn}>Registrar resultado QA</button></>}
 <label>Evento a devolver<select value={returnEvent} onChange={e=>setReturnEvent(e.target.value)} className={field}><option value="">Seleccionar evento</option>{del.events.map(e=><option value={e.id} key={e.id}>{e.outcome} · {e.quantityMinor} piezas</option>)}</select></label><label>Piezas reingresables<input value={returnQty} onChange={e=>setReturnQty(e.target.value)} className={field}/></label><button disabled={busy||!confirmed||!returnEvent} onClick={returnUnits} className={btn}>Registrar devolución QA</button>
 <p>Devuelto {reconciliation.returnedMinor} · Salida neta {reconciliation.netStockOutMinor} · Faltante sin resolver {reconciliation.unresolvedMissingMinor}</p></>:<p>Selecciona un envío para consultar los resultados reales del fixture.</p>}</section></div></main>
}
