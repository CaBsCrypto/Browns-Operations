'use client'
import {useState} from 'react'
import Link from 'next/link'
import {QA_MANAGEMENT_SNAPSHOT as snapshot} from '@/lib/operations/management-qa'
import {isCurrency} from '@/lib/finance/money'
function canonicalInteger(v:unknown,signed=false):boolean {
 return typeof v==='string' && (signed?/^(0|-?[1-9]\d{0,31})$/:/^(0|[1-9]\d{0,31})$/).test(v) && !/\s/.test(v)
}
function validFinance(rows:unknown):boolean{
 if(!Array.isArray(rows)||rows.length>2)return false
 const currencies=new Set<string>()
 for(const row of rows){
  if(!row||!isCurrency(row.currency)||currencies.has(row.currency))return false
  if(!['receivableDueMinor','payableDueMinor','pendingPayableMinor','unmatchedCashMinor','unmatchedEventMinor'].every(k=>canonicalInteger(row[k]))||!canonicalInteger(row.cashNetMinor,true))return false
  currencies.add(row.currency)
 }
 return true
}
export default function ManagementDashboard({enableQa=false}:{enableQa?:boolean}){
 const [qa,setQa]=useState(snapshot)
 const [status,setStatus]=useState<'snapshot'|'loading'|'connected'|'error'>('snapshot')
 async function queryFixture(){
  setStatus('loading')
  try{
   const response=await fetch('/api/management/qa?siteId=sa&from=2026-12-23&to=2026-12-23',{cache:'no-store'})
   if(!response.ok)throw Error('unavailable')
   const {data}=await response.json()
   if(data?.siteId!=='sa'||data.from!==snapshot.from||data.to!==snapshot.to||!Object.keys(snapshot.operational).every(k=>Number.isSafeInteger(data.operational?.[k])&&data.operational[k]>=0)||!validFinance(data.finance))throw Error('invalid')
   setQa(data);setStatus('connected')
  }catch{setQa(snapshot);setStatus('error')}
 }
 const groups=[
 {name:'Personas',values:[['Personal activo',qa.operational.active_people],['Entradas',qa.operational.attendance_in],['Salidas',qa.operational.attendance_out],['Descansos iniciados',qa.operational.break_start],['Descansos terminados',qa.operational.break_end]]},
 {name:'CRM y operaciones',values:[['Oportunidades abiertas',qa.operational.opportunities_open],['Ganadas',qa.operational.opportunities_won],['Órdenes abiertas',qa.operational.orders_open],['Órdenes cerradas',qa.operational.orders_closed],['Bloqueadas',qa.operational.orders_blocked]]},
 {name:'Inventario y logística',values:[['Ubicaciones/SKU con stock',qa.operational.positions_on_hand],['Posiciones reservadas',qa.operational.positions_reserved],['Envíos despachados',qa.operational.shipments_dispatched],['Pendientes de entrega',qa.operational.shipments_pending_delivery],['Con faltantes no resueltos',qa.operational.shipments_unresolved_shortage]]}
] as const
 return <main id="main-content" tabIndex={-1} className="min-h-screen bg-slate-950 text-slate-100 p-4 sm:p-8">
 <div className="max-w-6xl mx-auto space-y-6">
 <header className="flex flex-wrap justify-between gap-4 items-start"><div><p className="text-teal-300 uppercase text-xs tracking-widest font-bold">Browns Studio · Operations</p><h1 className="text-3xl font-bold mt-2">Gerencia</h1><p className="text-slate-300 text-sm mt-2">Indicadores calculados a partir de los flujos del laboratorio</p></div><Link className="rounded-lg border border-slate-600 px-4 py-2 text-sm focus-visible:outline-2 focus-visible:outline-teal-300" href="/">Volver a módulos</Link></header>
 <aside className="rounded-xl border border-amber-500/60 bg-amber-950/60 p-4" aria-label="Origen de datos"><strong className="text-amber-200">{status==='connected'?'Consulta SQL QA · Fixture sintético desechable':'Snapshot QA · Datos ficticios verificados'}</strong><p className="text-sm text-amber-100 mt-1">Sede sintética A · {qa.from}. No conectado a empresa real, banco ni asistencia oficial. No son cifras en vivo. {status==='connected'&&'Consulta ejecutada sobre una base local nueva con registros semilla de personas, CRM, inventario y caja; sin órdenes ni despachos.'}</p>{enableQa&&<button type="button" className="mt-3 rounded-lg border border-amber-400 px-3 py-2 text-sm" disabled={status==='loading'} onClick={queryFixture}>Consultar backend QA local</button>}<p role="status" className="text-sm mt-2">{status==='loading'?'Consultando…':status==='error'?'Backend QA no disponible. Se muestra el snapshot, no datos actuales.':status==='connected'?'Consulta completada.':''}</p></aside>
 <div className="grid gap-4 md:grid-cols-3">{groups.map(group=><section key={group.name} className="rounded-2xl border border-slate-700 bg-slate-900 p-5"><h2 className="text-lg font-bold text-teal-200">{group.name}</h2><dl className="mt-4 space-y-3">{group.values.map(([label,v])=><div className="flex justify-between items-center gap-3 border-b border-slate-700 pb-2" key={label}><dt className="text-sm text-slate-300">{label}</dt><dd className="font-bold text-xl tabular-nums">{v}</dd></div>)}</dl></section>)}</div>
 <section className="rounded-2xl bg-slate-900 border border-slate-700 p-5"><h2 className="text-lg font-bold text-teal-200">Finanzas · por moneda</h2><p className="text-slate-300 text-sm mt-2">Cartera no equivale a caja. Importes exactos en unidades menores.</p>{qa.finance.length===0&&<p className="mt-4 text-sm text-slate-300">Sin movimientos financieros en este fixture.</p>}<div className="grid gap-4 sm:grid-cols-3 mt-5">{qa.finance.flatMap(row=>[['Por cobrar',row.receivableDueMinor],['Por pagar',row.payableDueMinor],['Caja neta confirmada',row.cashNetMinor]].map(([label,value])=><div key={row.currency+label} className="rounded-xl bg-slate-800 p-4"><p className="text-sm text-slate-300">{label}</p><strong className="block text-2xl font-bold mt-2 tabular-nums">{row.currency} {BigInt(value).toLocaleString('es-CL')}</strong></div>))}</div></section>
 <p className="text-slate-400 text-xs">Marcaciones según fecha UTC de recepción; cartera hasta corte y caja dentro del período civil; demás indicadores representan estado actual del fixture. No inferimos horas ni rendimiento individual.</p>
 </div></main>
}
