import { OperationsDemo } from '@/components/operations/OperationsDemo'
export default function Page() { return <OperationsDemo enableInventoryQa={process.env.NODE_ENV==='development'&&process.env.BROWNS_LOCAL_CRM_QA==='1'} /> }
