'use client'
import {useState} from 'react'
import Link from 'next/link'
import {STAGES,STAGE_LABEL,canMove,type Stage} from '@/lib/operations/crm-pipeline'
type Card={id:string;title:string;owner:string;nextAction:string;stage:Stage}
const INITIAL:Card[]=[
 {id:'D1',title:'Cliente ficticio · diagnóstico',owner:'Ventas Demo 01',nextAction:'Reunión de descubrimiento',stage:'lead'},
 {id:'D2',title:'Cliente ficticio · servicio',owner:'Ventas Demo 02',nextAction:'Preparar propuesta',stage:'qualified'},
 {id:'D3',title:'Cliente ficticio · logística',owner:'Ventas Demo 01',nextAction:'Revisar cotización',stage:'proposal'},
]
export function CrmBoardDemo(){
 const [cards,setCards]=useState(INITIAL)
 const [history,setHistory]=useState<string[]>([])
 function move(card:Card,stage:Stage){
  if(!canMove(card.stage,stage)||card.stage===stage)return
  setCards(items=>items.map(x=>x.id===card.id?{...x,stage,nextAction:stage==='lost'?'—':x.nextAction}:x))
  setHistory(items=>[`${card.title}: ${STAGE_LABEL[card.stage]} → ${STAGE_LABEL[stage]}`,...items])
 }
 return <main id="main-content" tabIndex={-1} className="min-h-screen bg-slate-100 text-slate-900 p-4 sm:p-8">
  <div className="max-w-7xl mx-auto space-y-5">
   <header className="flex flex-wrap justify-between gap-3 items-start"><div><Link href="/" className="text-sm text-teal-700 underline">Panel demo</Link><p className="text-xs text-teal-700 font-bold tracking-widest uppercase mt-4">Brown’s Operations · CRM</p><h1 className="text-3xl font-bold">Pipeline comercial</h1><p className="text-sm text-slate-600 mt-2">Datos ficticios, cambios en esta sesión. Ganado requiere una cotización aceptada.</p></div><span className="rounded-full bg-amber-100 text-amber-900 px-3 py-1 text-xs font-bold">LABORATORIO · SIMULADO</span></header>
   <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6 gap-3">
    {STAGES.map(stage=><section key={stage} aria-label={STAGE_LABEL[stage]} className="rounded-2xl border border-slate-200 bg-white p-3 min-h-36">
     <h2 className="font-bold mb-3">{STAGE_LABEL[stage]} <span className="text-slate-500 text-sm">{cards.filter(c=>c.stage===stage).length}</span></h2>
     {cards.filter(c=>c.stage===stage).map(card=><article key={card.id} className="rounded-xl bg-slate-50 border border-slate-200 p-3 mb-2 space-y-2">
      <h3 className="font-semibold">{card.title}</h3><p className="text-xs text-slate-600">Responsable: {card.owner}</p><p className="text-sm">Próxima acción: {card.nextAction}</p>
      <div className="flex flex-wrap gap-1">{STAGES.filter(s=>s!==stage&&canMove(stage,s)).map(s=><button key={s} aria-label={card.title+' a '+STAGE_LABEL[s]} onClick={()=>move(card,s)} className="rounded-lg bg-teal-700 text-white text-xs px-2 py-2">→ {STAGE_LABEL[s]}</button>)}</div>
     </article>)}
     {!cards.some(c=>c.stage===stage)&&<p className="text-xs text-slate-500">Sin oportunidades</p>}
    </section>)}
   </div>
   <section className="rounded-2xl bg-white border border-slate-200 p-4"><h2 className="font-bold">Historial de cambios demo</h2>{history.length?<ul className="mt-3 text-sm space-y-2" aria-live="polite">{history.map((x,i)=><li key={i}>{x}</li>)}</ul>:<p className="text-sm text-slate-500 mt-2">Sin cambios.</p>}</section>
  </div>
 </main>
}
