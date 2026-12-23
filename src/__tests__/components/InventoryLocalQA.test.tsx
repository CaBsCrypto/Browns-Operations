import {render,screen,fireEvent,waitFor} from '@testing-library/react'
import {it,expect,vi,afterEach} from 'vitest'
import {InventoryLocalQA} from '../../components/operations/InventoryLocalQA'
afterEach(()=>vi.unstubAllGlobals())
it('requires explicit confirmation, creates purchase and receives from SQL; no mutation on mount',async()=>{
 let created=false,received=false,mutations=0
 const purchase=()=>({id:'qa-purchase',purchaseRef:'QA-PO-1',status:received?'received':'open',lines:[{id:'qa-line',itemId:'qa-item',unit:'piece',orderedMinor:'10',receivedMinor:received?'10':'0',remainingMinor:received?'0':'10'}]})
 const response=(data:unknown)=>new Response(JSON.stringify({data}))
 const mock=vi.fn(async(path:string,init:RequestInit)=>{
  const body=init.body?JSON.parse(String(init.body)):null
  if(path.includes('resource=stock'))return response({onHandMinor:received?'10':'0',reservedMinor:'0',availableMinor:received?'10':'0',events:[]})
  if(path.includes('resource=purchase')){
   if(init.method==='POST'){mutations++;expect(body).toMatchObject({purchaseRef:'QA-PO-1',lines:[{itemId:'qa-item',quantityMinor:'10'}]});created=true;return response(purchase())}
   if(init.method==='PATCH'){mutations++;expect(body).toMatchObject({lineId:'qa-line',confirmed:true,quantityMinor:'10'});received=true;return response({purchase:purchase()})}
   if(path.includes('&id='))return response(purchase())
   return response({purchases:created?[{id:'qa-purchase',purchase_ref:'QA-PO-1'}]:[]})
  }
  if(path.includes('resource=orders'))return response({orders:[]})
  if(path.includes('resource=reservation'))return response({reservations:[]})
  return response({shipments:[]})
 })
 vi.stubGlobal('fetch',mock)
 render(<InventoryLocalQA/>)
 const status=screen.getByRole('status'),check=screen.getByLabelText('Confirmo la siguiente operación ficticia (requerida antes de cada cambio).')
 await waitFor(()=>expect(status).toHaveTextContent('Registros consultados'))
 expect(mutations).toBe(0);expect(screen.getByRole('button',{name:'Crear compra QA'})).toBeDisabled()
 fireEvent.click(check);fireEvent.click(screen.getByRole('button',{name:'Crear compra QA'}))
 await waitFor(()=>expect(status).toHaveTextContent('Compra ficticia guardada'))
 expect(screen.getByText('Comprado 10 · Recibido 0 · Pendiente 10')).toBeInTheDocument()
 expect(screen.getByRole('button',{name:'Registrar recepción QA'})).toBeDisabled()
 fireEvent.click(check);fireEvent.click(screen.getByRole('button',{name:'Registrar recepción QA'}))
 await waitFor(()=>expect(status).toHaveTextContent('Recepción registrada'))
 expect(screen.getByText('Comprado 10 · Recibido 10 · Pendiente 0')).toBeInTheDocument()
 expect(screen.queryByRole('button',{name:'Registrar recepción QA'})).toBeNull()
 expect(screen.getByRole('button',{name:'Reservar stock QA'})).toBeDisabled()
 expect(mutations).toBe(2)
})
it('reports database unavailable and does not mutate without an explicit confirmation',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(null,{status:503})))
 render(<InventoryLocalQA/>)
 await waitFor(()=>expect(screen.getByRole('status')).toHaveTextContent('QA no disponible'))
 expect(screen.getByRole('button',{name:'Crear compra QA'})).toBeDisabled()
})
