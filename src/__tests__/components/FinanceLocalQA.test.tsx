import {render,screen,fireEvent,waitFor} from '@testing-library/react'
import {it,expect,vi,afterEach} from 'vitest'
import {FinanceLocalQA} from '../../components/operations/FinanceLocalQA'
afterEach(()=>vi.unstubAllGlobals())
it('requires separate explicit confirmation before creating receivable and recording settlement; reads SQL response',async()=>{
 let created=false,paid=false,mutations=0
 const doc={id:'qa-ar',documentRef:'QA-AR-qa-order',kind:'receivable',currency:'CLP',totalMinor:'600',approval:'approved',orderId:'qa-order'}
 const response=(data:unknown)=>new Response(JSON.stringify({data}))
 vi.stubGlobal('fetch',vi.fn(async(path:string,init:RequestInit)=>{
  if(path.includes('resource=receivables')){
   if(init.method==='POST'){mutations++;expect(JSON.parse(String(init.body))).toMatchObject({orderId:'qa-order',documentRef:'QA-AR-qa-order'});created=true;return response(doc)}
   return response({documents:created?[doc]:[]})
  }
  if(path.includes('resource=orders'))return response({orders:[{id:'qa-order',status:'confirmed'}]})
  if(path.includes('resource=payables'))return response({documents:[]})
  if(path.includes('resource=financeReport'))return response({totals:[]})
  if(path.includes('resource=cash'))return response({movements:[]})
  if(init.method==='POST'){mutations++;expect(JSON.parse(String(init.body))).toMatchObject({kind:'payment',amountMinor:'100',confirmed:true});expect(new Headers(init.headers).get('idempotency-key')).toBe('qa-payment-qa-ar-0');paid=true}
  return response({balance:{currency:'CLP',totalMinor:'600',settledMinor:paid?'100':'0',balanceMinor:paid?'500':'600'},events:[]})
 }))
 render(<FinanceLocalQA/>)
 const status=screen.getByRole('status'),check=screen.getByLabelText('Confirmo la próxima operación ficticia.')
 await waitFor(()=>expect(status).toHaveTextContent('SQL local consultado'))
 expect(mutations).toBe(0)
 fireEvent.change(screen.getByLabelText('Orden SQL'),{target:{value:'qa-order'}})
 expect(screen.getByRole('button',{name:'Registrar cuenta por cobrar QA'})).toBeDisabled()
 fireEvent.click(check);fireEvent.click(screen.getByRole('button',{name:'Registrar cuenta por cobrar QA'}))
 await waitFor(()=>expect(status).toHaveTextContent('Cuenta por cobrar ficticia creada'))
 expect(screen.getByRole('button',{name:'Registrar liquidación QA'})).toBeDisabled()
 fireEvent.click(check);fireEvent.click(screen.getByRole('button',{name:'Registrar liquidación QA'}))
 await waitFor(()=>expect(status).toHaveTextContent('Liquidación ficticia registrada'))
 expect(screen.getByText('Total CLP 600 · Liquidado CLP 100 · Pendiente CLP 500')).toBeInTheDocument()
 expect(mutations).toBe(2)
})
