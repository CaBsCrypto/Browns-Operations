import {CrmBoardDemo} from '@/components/operations/CrmBoardDemo'
import {CrmLocalQA} from '@/components/operations/CrmLocalQA'
export default function CrmPage(){
 if(process.env.NODE_ENV==='development'&&process.env.BROWNS_LOCAL_CRM_QA==='1')return <CrmLocalQA/>
 return <CrmBoardDemo/>
}
