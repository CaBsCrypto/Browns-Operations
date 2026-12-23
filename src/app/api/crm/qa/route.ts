import {runLocalCrmQA} from '@/lib/server/crm-local-qa'
export const runtime='nodejs'
export const dynamic='force-dynamic'
const handle=(request:Request)=>runLocalCrmQA(request,process.env.NODE_ENV,process.env.BROWNS_LOCAL_CRM_QA)
export {handle as GET,handle as POST,handle as PATCH}
