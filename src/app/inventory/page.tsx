import Link from 'next/link'
import {InventoryLocalQA} from '@/components/operations/InventoryLocalQA'
export default function InventoryPage(){
 if(process.env.NODE_ENV==='development'&&process.env.BROWNS_LOCAL_CRM_QA==='1')return <InventoryLocalQA/>
 return <main id="main-content" tabIndex={-1} className="p-8"><h1>Inventario y logística</h1><p>Laboratorio interactivo no disponible en producción. Sin operaciones reales.</p><Link href="/">Volver a módulos</Link></main>
}
