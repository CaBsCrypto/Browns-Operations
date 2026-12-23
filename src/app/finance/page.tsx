import Link from 'next/link'
import {FinanceLocalQA} from '@/components/operations/FinanceLocalQA'
export default function FinancePage(){
 if(process.env.NODE_ENV==='development'&&process.env.BROWNS_LOCAL_CRM_QA==='1')return <FinanceLocalQA/>
 return <main id="main-content" tabIndex={-1} className="p-8"><h1>Finanzas</h1><p>Laboratorio interactivo no disponible en producción. Sin operaciones reales.</p><Link href="/">Volver a módulos</Link></main>
}
