import ManagementDashboard from '@/components/operations/ManagementDashboard'
export default function ManagementPage(){
 const sharedQa=process.env.NODE_ENV==='development'&&process.env.BROWNS_LOCAL_CRM_QA==='1'
 return <ManagementDashboard sharedQa={sharedQa} enableQa={sharedQa||process.env.NODE_ENV==='development'&&process.env.BROWNS_LOCAL_MANAGEMENT_QA==='1'}/>
}
