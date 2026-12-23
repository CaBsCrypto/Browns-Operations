'use client'

import { useState } from 'react'
import Link from 'next/link'
import { MODULES, PRODUCT_NAME, type ModuleId } from '@/lib/operations/catalog'
import { ACTION_LABEL, DEMO_PEOPLE, INITIAL_DEMO, attendanceStatus, availableActions, confirmAttendance, dashboardSummary, selectPerson, simulateVerification, type DemoState } from '@/lib/operations/attendance-demo'

const statusLabel = { outside: 'Fuera', working: 'En jornada', break: 'Descanso' }
const readinessLabel = { 'existing-review': 'Reutilización en revisión', partial: 'Parcial', planned: 'En preparación' }

export function OperationsDemo({enableInventoryQa=false}:{enableInventoryQa?:boolean}={}) {
  const [module, setModule] = useState<ModuleId>('management')
  const [state, setState] = useState<DemoState>(INITIAL_DEMO)
  const summary = dashboardSummary(state.events)
  const current = MODULES.find(m => m.id === module)!
  const active = state.selected ? availableActions(state.events, state.selected) : []
  return (
    <div className="min-h-screen bg-[#f1f5f9] text-slate-900">
      <header className="border-b border-slate-200 bg-white px-5 py-4 flex flex-wrap items-center justify-between gap-3">
        <div><p className="text-xs uppercase tracking-widest font-semibold text-teal-700">Browns Studio</p><h1 className="text-xl font-bold tracking-tight">{PRODUCT_NAME}</h1></div>
        <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-900">Laboratorio · Datos ficticios</span>
      </header>
      <div className="mx-auto flex max-w-7xl flex-col lg:flex-row min-h-[85vh] gap-4 p-4 sm:p-6">
        <nav aria-label="Módulos" className="lg:w-60 lg:shrink-0 rounded-2xl bg-slate-900 p-3 text-white">
          <p className="mb-3 px-2 text-xs font-semibold text-slate-400 uppercase tracking-widest">Módulos activos</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-1 gap-1">
            {MODULES.map((m) => <button key={m.id} onClick={() => setModule(m.id)} aria-current={module === m.id ? 'page' : undefined} className={'text-left rounded-lg px-3 py-2.5 text-sm font-medium transition '+(module===m.id?'bg-teal-600 text-white':'text-slate-200 hover:bg-slate-800')}>{m.label}</button>)}
          </div>
          <p className="mt-5 px-2 text-xs text-slate-400">Empresa demostrativa · ninguna conexión real</p>
        </nav>
        <main id="main-content" tabIndex={-1} className="min-w-0 flex-1 space-y-5">
          <div className="rounded-2xl bg-white p-5 border border-slate-200">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Centro de operaciones</p><h2 className="mt-2 text-2xl font-bold">{current.label}</h2><p className="mt-1 text-slate-600 text-sm">{current.description}</p>
            {module==='management'&&<Link href="/management" className="inline-block mt-3 text-sm font-semibold text-teal-700 underline">Ver indicadores QA reconciliados</Link>}
            <p className="mt-3 text-xs font-semibold text-teal-700">{['people','access','management'].includes(module)?'Flujo de asistencia simulado disponible':readinessLabel[current.readiness]}</p>
          </div>
          <section aria-label="Indicadores de asistencia" className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[[summary.total,'Personal demo'],[summary.working,'En jornada'],[summary.onBreak,'Descanso'],[summary.events,'Marcaciones de prueba']].map(([value,label])=><div key={label} className="rounded-2xl border border-slate-200 bg-white p-4"><p className="text-xs text-slate-500">{label}</p><strong className="text-3xl mt-2 block">{value}</strong></div>)}
          </section>
          {['people','access','management'].includes(module) ? <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
            <div><h3 className="font-bold text-lg">Asistencia · prueba de flujo</h3><Link href="/totem" className="text-sm text-teal-700 underline">Abrir tótem compartido demo</Link><p className="text-sm text-slate-600">Selecciona un perfil ficticio, simula una verificación y confirma una acción. No se usa cámara ni datos biométricos.</p></div>
            <div className="grid sm:grid-cols-3 gap-2">
              {DEMO_PEOPLE.map(person=><button key={person.id} onClick={()=>setState(s=>selectPerson(s,person.id))} className={'rounded-xl border p-3 text-left '+(state.selected===person.id?'border-teal-600 bg-teal-50':'border-slate-200 hover:bg-slate-50')}><p className="font-semibold text-sm">{person.name}</p><p className="text-xs text-slate-500">{person.area}</p><p className="text-xs font-medium text-teal-700 mt-2">{statusLabel[attendanceStatus(state.events,person.id)]}</p></button>)}
            </div>
            {state.selected&&state.verified!==state.selected&&<button onClick={()=>setState(s=>simulateVerification(s,true))} className="rounded-lg bg-slate-900 text-white px-4 py-2 font-semibold text-sm">Simular verificación</button>}
            {state.selected&&state.verified===state.selected&&<div className="rounded-xl border border-teal-200 bg-teal-50 p-3"><p className="text-sm font-semibold text-teal-800 mb-2">Verificación simulada completada. Falta confirmar marcación.</p><div className="flex flex-wrap gap-2">{active.map(action=><button key={action} onClick={()=>setState(s=>confirmAttendance(s,action,crypto.randomUUID(),new Date().toISOString()))} className="rounded-lg bg-teal-700 text-white px-4 py-2 text-sm font-bold">Confirmar {ACTION_LABEL[action]}</button>)}</div></div>}
            {state.error&&<p role="alert" className="text-sm text-red-700">{state.error}</p>}
            <div className="overflow-auto"><table className="w-full min-w-[440px] text-sm"><caption className="text-left my-3 font-semibold">Historial de prueba</caption><thead className="text-left text-slate-500 border-b border-slate-200"><tr><th className="p-2">Persona</th><th className="p-2">Acción</th><th className="p-2">Hora</th></tr></thead><tbody>{state.events.length? [...state.events].reverse().map(event=><tr key={event.id} className="border-b border-slate-100"><td className="p-2">{event.personId}</td><td className="p-2">{ACTION_LABEL[event.action]}</td><td className="p-2">{new Date(event.recordedAt).toLocaleTimeString('es-CL')}</td></tr>):<tr><td colSpan={3} className="p-4 text-center text-slate-500">Sin marcaciones de prueba.</td></tr>}</tbody></table></div>
            <button onClick={()=>setState(INITIAL_DEMO)} className="text-sm text-slate-600 underline decoration-slate-400">Reiniciar datos de prueba</button>
          </section> : <section className="rounded-2xl bg-white border border-slate-200 p-5"><h3 className="font-bold">Módulo en desarrollo</h3>{module==='crm'&&<Link href="/crm" className="text-sm text-teal-700 underline">Abrir pipeline comercial demo</Link>}{enableInventoryQa&&['inventory','logistics'].includes(module)&&<Link href="/inventory" className="text-sm text-teal-700 underline">Abrir inventario y logística SQL local</Link>}{enableInventoryQa&&module==='finance'&&<Link href="/finance" className="text-sm text-teal-700 underline">Abrir finanzas SQL local</Link>}<p className="mt-2 text-sm text-slate-600">La navegación ya está preparada. Los procesos y permisos de este módulo se implementarán según el roadmap; los indicadores de arriba pertenecen a la asistencia demo.</p></section>}
        </main>
      </div>
    </div>
  )
}
