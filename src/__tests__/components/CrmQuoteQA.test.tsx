import {render,screen,fireEvent,waitFor} from '@testing-library/react'
import {it,expect,vi,afterEach} from 'vitest'
import {CrmQuoteQA} from '../../components/operations/CrmQuoteQA'
afterEach(()=>vi.unstubAllGlobals())
it('creates and revises a quote, preserves old version, requires explicit acceptance and verifies stored order',async()=>{
 let latest=0,accepted=false,accepts=0
 const quote=(revision:number)=>({id:'qa-quote',opportunityId:'qa-lead',currency:'CLP',revision,totalMinor:revision===1?'3000':'4500',validUntil:'2027-12-01T00:00:00Z',lines:[{description:'Servicio ficticio',quantity:revision===1?2:3,unitMinor:'1500',totalMinor:revision===1?'3000':'4500'}]})
 const order={id:'qa-order',opportunityId:'qa-lead',status:'confirmed',quoteId:'qa-quote',quoteRevision:2,currency:'CLP',totalMinor:'4500'}
 const response=(data:unknown)=>new Response(JSON.stringify({data}))
 const mock=vi.fn(async(path:string,init:RequestInit)=>{
  const body=init.body?JSON.parse(String(init.body)):null
  if(path.includes('resource=orders'))return response(path.includes('&id=')?{order}:{orders:accepted?[order]:[]})
  if(path.includes('resource=acceptance')){accepts++;expect(body).toMatchObject({quoteId:'qa-quote',revision:2,confirmed:true});accepted=true;return response(order)}
  if(init.method==='POST'){expect(body.opportunityId).toBe('qa-lead');latest=1;return response(quote(1))}
  if(init.method==='PATCH'){expect(body.expectedRevision).toBe(1);expect(body.lines[0].quantity).toBe(3);latest=2;return response(quote(2))}
  if(path.includes('&opportunityId='))return response({quotes:latest?[{id:'qa-quote',currency:'CLP',revision:latest,total_minor:quote(latest).totalMinor}]:[]})
  const revision=path.includes('&revision=1')?1:latest
  return response({quote:quote(revision),versions:Array.from({length:latest},(_,i)=>({revision:latest-i,totalMinor:quote(latest-i).totalMinor,validUntil:quote(latest-i).validUntil}))})
 })
 vi.stubGlobal('fetch',mock)
 const onAccepted=vi.fn(async()=>{})
 render(<CrmQuoteQA opportunityId="qa-lead" title="Fictional lead" stage="proposal" onAccepted={onAccepted} onClose={()=>{}}/>)
 const status=screen.getByRole('status',{name:'Estado de cotización'})
 await waitFor(()=>expect(status).toHaveTextContent('consultadas en SQL'))
 fireEvent.click(screen.getByRole('button',{name:'Crear cotización ficticia'}))
 await waitFor(()=>expect(screen.getByText('Total exacto: CLP 3000')).toBeInTheDocument())
 fireEvent.change(screen.getByLabelText('Cantidad'),{target:{value:'3'}})
 fireEvent.click(screen.getByRole('button',{name:'Guardar nueva revisión'}))
 await waitFor(()=>expect(screen.getByText('Total exacto: CLP 4500')).toBeInTheDocument())
 expect(screen.getByRole('button',{name:'Aceptar cotización y crear orden QA'})).toBeDisabled()
 expect(accepts).toBe(0)
 fireEvent.click(screen.getByRole('button',{name:'Ver revisión 1 · 3000'}))
 await waitFor(()=>expect(screen.getByText('Total exacto: CLP 3000')).toBeInTheDocument())
 expect(screen.queryByRole('button',{name:'Aceptar cotización y crear orden QA'})).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'Ver revisión 2 · 4500'}))
 await waitFor(()=>expect(screen.getByText('Total exacto: CLP 4500')).toBeInTheDocument())
 fireEvent.click(screen.getByLabelText('Confirmo la aceptación ficticia de esta revisión exacta.'))
 fireEvent.click(screen.getByRole('button',{name:'Aceptar cotización y crear orden QA'}))
 await waitFor(()=>expect(status).toHaveTextContent('orden verificada en SQL'))
 expect(accepts).toBe(1);expect(onAccepted).toHaveBeenCalledOnce()
 expect(screen.getByText('Orden qa-order · confirmed')).toBeInTheDocument()
})
it('does not claim an accepted quote when backend is unavailable',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(null,{status:503})))
 render(<CrmQuoteQA opportunityId="qa-lead" title="Fictional lead" stage="won" onAccepted={async()=>{}} onClose={()=>{}}/>)
 await waitFor(()=>expect(screen.getByRole('status',{name:'Estado de cotización'})).toHaveTextContent('QA no disponible'))
 expect(screen.queryByRole('button',{name:'Aceptar cotización y crear orden QA'})).toBeNull()
})
