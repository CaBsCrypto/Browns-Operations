import {render,screen,fireEvent,waitFor} from '@testing-library/react'
import {it,expect,vi,afterEach} from 'vitest'
import {TotemLocalQA} from '../../components/operations/TotemLocalQA'
afterEach(()=>vi.unstubAllGlobals())
it('verifies with GET only and sends confirmed action; ambiguous response retains key for recovery',async()=>{
 let receipt:unknown=null,postCount=0,key=''
 const get=vi.fn(async(path:string,init:RequestInit)=>{
  if(init.method==='POST'){
   postCount++
   const body=JSON.parse(String(init.body));expect(body).toMatchObject({selectedEmployeeId:'qa-1001',credential:'QA-1001',action:'in',confirmed:true})
   key=(init.headers as Record<string,string>)['idempotency-key'];receipt={id:'fixture-receipt',employeeId:'qa-1001',action:'in',sequence:1,source:'terminal_code',requestKey:key,receivedAt:'2026-12-23T21:00:00.000Z'}
   throw Error('simulated lost response after commit')
  }
  if(path.includes('kind=receipt')){expect(path).toContain(key);return new Response(JSON.stringify({data:receipt}))}
  return new Response(JSON.stringify({data:{employeeId:'qa-1001',events:receipt?[receipt]:[],nextAfterSequence:null}}))
 })
 vi.stubGlobal('fetch',get)
 render(<TotemLocalQA/>)
 fireEvent.click(screen.getByRole('button',{name:'Persona QA 01'}))
 expect(postCount).toBe(0)
 fireEvent.click(screen.getByRole('button',{name:'Verificar perfil de prueba y consultar historial'}))
 await waitFor(()=>expect(screen.getByRole('button',{name:'Confirmar Entrada'})).toBeEnabled())
 expect(postCount).toBe(0)
 fireEvent.click(screen.getByRole('button',{name:'Confirmar Entrada'}))
 await waitFor(()=>expect(screen.getByRole('status')).toHaveTextContent('Resultado incierto'))
 fireEvent.click(screen.getByRole('button',{name:'Recuperar comprobante'}))
 await waitFor(()=>expect(screen.getByRole('status')).toHaveTextContent('Comprobante guardado'))
 expect(postCount).toBe(1)
 expect(screen.getByText('Entrada · Secuencia 1')).toBeInTheDocument()
 expect(screen.getByText('#1 · Entrada')).toBeInTheDocument()
})
it('does not offer the confirmation controls when history cannot be loaded',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(null,{status:503})))
 render(<TotemLocalQA/>)
 fireEvent.click(screen.getByRole('button',{name:'Persona QA 01'}))
 fireEvent.click(screen.getByRole('button',{name:'Verificar perfil de prueba y consultar historial'}))
 await waitFor(()=>expect(screen.getByRole('status')).toHaveTextContent('QA no disponible'))
 expect(screen.queryByRole('button',{name:'Confirmar Entrada'})).toBeNull()
})
it('shared totem uses exact CRM API endpoint for history and explicit confirmed mark',async()=>{
 let saved:unknown=null
 const mock=vi.fn(async(path:string,init:RequestInit)=>{
  expect(path.startsWith('/api/crm/qa?siteId=sa&resource=totem')).toBe(true)
  if(init.method==='POST'){
   const body=JSON.parse(String(init.body))
   expect(body).toMatchObject({selectedEmployeeId:'qa-1001',credential:'QA-1001',confirmed:true,action:'in'})
   saved={id:'qa-receipt',employeeId:'qa-1001',action:'in',sequence:1,source:'terminal_code',requestKey:(init.headers as Record<string,string>)['idempotency-key'],receivedAt:'2026-12-23T21:00:00.000Z'}
   return new Response(JSON.stringify({data:saved}))
  }
  return new Response(JSON.stringify({data:{employeeId:'qa-1001',events:saved?[saved]:[],nextAfterSequence:null}}))
 })
 vi.stubGlobal('fetch',mock)
 render(<TotemLocalQA sharedQa/>)
 fireEvent.click(screen.getByRole('button',{name:'Persona QA 01'}))
 fireEvent.click(screen.getByRole('button',{name:'Verificar perfil de prueba y consultar historial'}))
 await waitFor(()=>expect(screen.getByRole('button',{name:'Confirmar Entrada'})).toBeEnabled())
 expect(mock.mock.calls.filter(([,init])=>init.method==='POST')).toHaveLength(0)
 fireEvent.click(screen.getByRole('button',{name:'Confirmar Entrada'}))
 await waitFor(()=>expect(screen.getByRole('status')).toHaveTextContent('Comprobante guardado'))
 expect(mock.mock.calls.filter(([,init])=>init.method==='POST')).toHaveLength(1)
 expect(screen.getByText(/Gerencia consulta estas mismas marcaciones/)).toBeInTheDocument()
})
