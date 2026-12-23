import ManagementDashboard from '@/components/operations/ManagementDashboard'
export default function ManagementPage(){
 return <ManagementDashboard enableQa={process.env.NODE_ENV==='development'&&process.env.BROWNS_LOCAL_MANAGEMENT_QA==='1'}/>
}
