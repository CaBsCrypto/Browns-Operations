// Client transport state contract. No storage, background worker or real
// endpoint configured here. A request is created only after user confirmation.
export type PendingAction='in'|'break_start'|'break_end'|'out'
export type PendingMark=Readonly<{requestKey:string;siteId:string;action:PendingAction;claimedDeviceAt:string|null;confirmed:true}>
export type MarkDelivery={state:'pending';mark:PendingMark}|{state:'review';mark:PendingMark;status:number}|{state:'accepted';receipt:{id:string;requestKey:string;sequence:number}}
export function prepareConfirmedMark(input:Omit<PendingMark,'confirmed'>):PendingMark{
 return Object.freeze({...input,confirmed:true})
}
export type MarkTransport=(mark:PendingMark)=>Promise<Response>
export async function deliverPendingMark(mark:PendingMark,transport:MarkTransport):Promise<MarkDelivery>{
 try{
  const result=await transport(mark)
  if(result.status===200||result.status===201){
   const body=await result.json() as {data?:{id?:unknown;requestKey?:unknown;sequence?:unknown}}
   const receipt=body.data
   if(!receipt||typeof receipt.id!=='string'||receipt.requestKey!==mark.requestKey||
    typeof receipt.sequence!=='number'||!Number.isInteger(receipt.sequence)||receipt.sequence<1)return {state:'pending',mark}
   return {state:'accepted',receipt:{id:receipt.id,requestKey:mark.requestKey,sequence:receipt.sequence}}
  }
  // Network/server uncertainty does not mean failure or success. Keep the
  // same immutable request key/payload. Only explicit review resolves 4xx;
  // do not mint an alternative request or invent a punch.
  if(result.status>=400&&result.status<500&&result.status!==408&&result.status!==429)return {state:'review',mark,status:result.status}
  return {state:'pending',mark}
 }catch{return {state:'pending',mark}}
}
