import {TerminalDemo} from '@/components/operations/TerminalDemo'
import {TotemLocalQA} from '@/components/operations/TotemLocalQA'
export default function TotemPage(){
 if(process.env.NODE_ENV==='development'&&process.env.BROWNS_LOCAL_CRM_QA==='1')return <TotemLocalQA sharedQa/>
 if(process.env.NODE_ENV==='development'&&process.env.BROWNS_LOCAL_TOTEM_QA==='1')return <TotemLocalQA/>
 return <TerminalDemo/>
}
