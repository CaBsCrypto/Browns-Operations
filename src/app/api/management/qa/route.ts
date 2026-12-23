import {apiError} from '@/lib/server/core-api'
import {allowLocalManagementQA,runLocalManagementQA} from '@/lib/server/management-local-qa'
export const runtime='nodejs'
export const dynamic='force-dynamic'
export async function GET(request:Request){
 if(!allowLocalManagementQA(request,process.env.NODE_ENV,process.env.BROWNS_LOCAL_MANAGEMENT_QA))return apiError(503)
 return runLocalManagementQA(request)
}
