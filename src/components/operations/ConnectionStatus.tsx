'use client'
import {useSyncExternalStore,useEffect} from 'react'
const subscribe=(onChange:()=>void)=>{window.addEventListener('online',onChange);window.addEventListener('offline',onChange);return()=>{window.removeEventListener('online',onChange);window.removeEventListener('offline',onChange)}}
const online=()=>navigator.onLine
const serverOnline=()=>true
export function ConnectionStatus(){
 const connected=useSyncExternalStore(subscribe,online,serverOnline)
 useEffect(()=>{
  if('serviceWorker'in navigator&&window.isSecureContext){
   // Register only the public lab shell. Never register on a future authenticated route.
   if(['/','/totem','/crm','/management'].includes(window.location.pathname))navigator.serviceWorker.register('/sw.js').catch(()=>{/* ordinary online page remains usable */})
  }
 },[])
 return <div role="status" aria-live="polite">{!connected&&<p className="bg-amber-100 text-amber-950 px-4 py-3 text-sm font-semibold">Sin conexión. Solo laboratorio local; ninguna operación real se registra ni se sincroniza.</p>}</div>
}
