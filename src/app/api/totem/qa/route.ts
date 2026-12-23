import {runLocalTotemQA} from '@/lib/server/totem-local-qa'
export const runtime='nodejs'
export const dynamic='force-dynamic'
const handler=(request:Request)=>runLocalTotemQA(request,process.env.NODE_ENV,process.env.BROWNS_LOCAL_TOTEM_QA)
export {handler as GET,handler as POST}
