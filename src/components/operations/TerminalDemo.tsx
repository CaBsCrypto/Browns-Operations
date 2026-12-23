'use client'
import {useEffect,useState} from 'react'
import Link from 'next/link'
import {DEMO_PEOPLE,ACTION_LABEL,INITIAL_DEMO,selectPerson,simulateVerification,availableActions,confirmAttendance,type DemoState,type PersonId,type Action} from '@/lib/operations/attendance-demo'

type Method='qr'|'code'
const demoCodes:Record<PersonId,string>={'P-1001':'1001','P-1002':'1002','P-1003':'1003'}
export function TerminalDemo(){
 const [state,setState]=useState<DemoState>(INITIAL_DEMO)
 const [method,setMethod]=useState<Method>('qr')
 const [credential,setCredential]=useState('')
 const [receipt,setReceipt]=useState<string|null>(null)
 const [error,setError]=useState<string|null>(null)
 const reset=()=>{setState(s=>({...s,selected:null,verified:null,error:null}));setReceipt(null);setCredential('');setError(null)}
 useEffect(()=>{
  if(!receipt)return
  const timeout=setTimeout(()=>{setState(s=>({...s,selected:null,verified:null,error:null}));setReceipt(null);setCredential('');setError(null)},8000)
  return()=>clearTimeout(timeout)
 },[receipt])
 useEffect(()=>{
  if(!state.verified)return
  const timeout=setTimeout(()=>{setState(s=>({...s,selected:null,verified:null,error:null}));setCredential('');setError('Verificación vencida. Vuelve a comenzar.')},30000)
  return()=>clearTimeout(timeout)
 },[state.verified])
 const verify=()=>{
  setError(null)
  const selected=method==='qr'?DEMO_PEOPLE.find(p=>'QR-DEMO-'+demoCodes[p.id]===credential.trim())?.id:state.selected
  const match=selected&&(method==='qr'||demoCodes[selected]===credential.trim())
  setCredential('')
  if(!selected||!match){setState(s=>({...s,verified:null}));setError('Credencial de prueba incorrecta. Inténtalo nuevamente.');return}
  setState(s=>simulateVerification(selectPerson(s,selected),true))
 }
 const mark=(action:Action)=>{
  if(!state.verified||receipt)return
  const id=globalThis.crypto.randomUUID()
  const updated=confirmAttendance(state,action,id,new Date().toISOString())
  setState(updated)
  if(!updated.error){setReceipt(ACTION_LABEL[action]);setCredential('')}
 }
 return <main id="main-content" tabIndex={-1} className="min-h-screen bg-slate-950 text-white p-4 sm:p-8">
  <div className="mx-auto max-w-xl space-y-5">
   <div className="flex items-center justify-between gap-4"><Link href="/" className="text-sm text-teal-300 underline">Panel demo</Link><span className="rounded-full bg-amber-300 px-3 py-1 text-xs text-slate-950 font-bold">LABORATORIO · SIMULADO</span></div>
   <header><p className="uppercase tracking-widest text-teal-300 text-xs font-bold">Brown’s Operations · Access</p><h1 className="text-3xl font-bold mt-2">Tótem de asistencia</h1><p className="text-slate-300 mt-2">Elige una credencial alternativa. No se usa cámara ni biometría; los perfiles y códigos son ficticios.</p></header>
   <section className="rounded-2xl border border-slate-700 bg-slate-900 p-5 space-y-4">
    {receipt?<div role="status" className="space-y-3"><p className="text-2xl text-teal-300 font-bold">Marcación simulada registrada</p><p>{receipt}</p><p className="text-sm text-slate-400">Regresando al inicio en 8 segundos. No corresponde a asistencia real.</p><button onClick={reset} className="w-full rounded-xl bg-teal-700 p-3 font-bold">Volver al inicio</button></div>:state.verified?<div className="space-y-4">
     <p className="text-teal-200 font-semibold">Credencial ficticia comprobada</p><p className="text-xl">{DEMO_PEOPLE.find(x=>x.id===state.verified)?.name}</p>
     <p className="text-sm text-slate-300">Confirma una acción. No se genera ningún evento hasta que la elijas.</p>
     <div className="grid gap-3">{availableActions(state.events,state.verified).map(action=><button key={action} onClick={()=>mark(action)} className="rounded-xl bg-teal-700 min-h-14 font-bold p-3">Confirmar {ACTION_LABEL[action]}</button>)}</div>
     <button onClick={reset} className="underline text-slate-300">Cancelar</button>
    </div>:<>
     <div className="grid grid-cols-2 gap-2" aria-label="Método de identificación">
      {(['qr','code'] as const).map(m=><button key={m} aria-pressed={method===m} onClick={()=>{reset();setMethod(m)}} className={'rounded-xl p-3 font-semibold border '+(method===m?'border-teal-300 bg-teal-900':'border-slate-600')}>{m==='qr'?'QR de prueba':'Perfil + código'}</button>)}
     </div>
     {method==='code'&&<div className="grid gap-2" aria-label="Perfiles de prueba">{DEMO_PEOPLE.map(p=><button key={p.id} aria-pressed={state.selected===p.id} onClick={()=>{setState(s=>selectPerson(s,p.id));setCredential('');setError(null)}} className={'rounded-lg p-3 text-left border '+(state.selected===p.id?'border-teal-300 bg-teal-950':'border-slate-700')}>{p.name}</button>)}</div>}
     <form onSubmit={e=>{e.preventDefault();verify()}} className="space-y-3"><label htmlFor="terminal-credential" className="block font-semibold">{method==='qr'?'Texto del QR (pegar o lector de teclado)':'Código de prueba'}</label><input id="terminal-credential" value={credential} onChange={e=>setCredential(e.target.value)} type={method==='code'?'password':'text'} inputMode={method==='code'?'numeric':'text'} autoComplete="off" maxLength={64} className="w-full rounded-xl p-3 bg-slate-950 border border-slate-600" required/>
      <p className="text-xs text-slate-400">{method==='qr'?'Ejemplo: QR-DEMO-1001':'Para Persona Demo 01: 1001; Demo 02: 1002; Demo 03: 1003.'}</p>
      <button disabled={method==='code'&&!state.selected} className="w-full rounded-xl bg-teal-700 p-3 min-h-14 font-bold disabled:opacity-50">Verificar credencial</button>
     </form>
     {error&&<p role="alert" className="text-rose-300">{error}</p>}
    </>}
   </section>
   <p className="text-xs text-slate-400">Marcaciones ficticias en esta sesión: {state.events.length}. No se envían ni guardan datos reales.</p>
  </div>
 </main>
}
