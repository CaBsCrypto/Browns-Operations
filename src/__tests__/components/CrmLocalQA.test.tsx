import {render,screen,fireEvent,waitFor,within} from '@testing-library/react'
import {it,expect,vi,afterEach} from 'vitest'
import {CrmLocalQA} from '../../components/operations/CrmLocalQA'
afterEach(()=>vi.unstubAllGlobals())
const item={id:'qa1',title:'Fictional deal',stage:'lead',revision:1,nextAction:'QA discussion',nextActionAt:'2027-01-01T12:00:00Z'}
it('creates from form, rereads backend, filters, moves and reads history',async()=>{
 let cards:unknown[]=[]
 const get=vi.fn(async(path:string,init:RequestInit)=>{
  const body=init.body?JSON.parse(String(init.body)):null
  if(init.method==='POST'){expect(body.title).toBe(item.title);cards=[item];return new Response(JSON.stringify({data:item}),{status:201})}
  if(init.method==='PATCH'){expect(body.expectedRevision).toBe(1);expect(body.stage).toBe('qualified');cards=[{...item,stage:'qualified',revision:2}];return new Response(JSON.stringify({data:cards[0]}))}
  if(path.includes('&id='))return new Response(JSON.stringify({data:{history:[{revision:2,stage:'qualified',reason:'QA move'}]}}))
  return new Response(JSON.stringify({data:{columns:[{opportunities:cards}]}}))
 })
 vi.stubGlobal('fetch',get)
 render(<CrmLocalQA/>)
 await waitFor(()=>expect(screen.getByRole('status')).toHaveTextContent('Registros cargados'))
 fireEvent.change(screen.getByLabelText('Título ficticio'),{target:{value:item.title}})
 fireEvent.change(screen.getByLabelText('Próxima acción ficticia'),{target:{value:item.nextAction}})
 fireEvent.click(screen.getByRole('button',{name:'Crear prospecto'}))
 await waitFor(()=>expect(screen.getByRole('status')).toHaveTextContent('Prospecto guardado'))
 expect(within(screen.getByRole('region',{name:'Prospecto'})).getByText(item.title)).toBeInTheDocument()
 fireEvent.change(screen.getByLabelText('Buscar por título'),{target:{value:'not found'}})
 expect(screen.queryByText(item.title)).toBeNull()
 fireEvent.change(screen.getByLabelText('Buscar por título'),{target:{value:''}})
 fireEvent.click(screen.getByRole('button',{name:item.title+' a Calificado'}))
 await waitFor(()=>expect(screen.getByRole('status')).toHaveTextContent('Etapa guardada'))
 expect(within(screen.getByRole('region',{name:'Calificado'})).getByText('Revisión 2')).toBeInTheDocument()
 fireEvent.click(screen.getByRole('button',{name:'Historial de '+item.title}))
 await waitFor(()=>expect(screen.getByText('Rev. 2 · Calificado · QA move')).toBeInTheDocument())
})
it('reports backend failure without showing simulated success',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(null,{status:503})))
 render(<CrmLocalQA/>)
 await waitFor(()=>expect(screen.getByRole('status')).toHaveTextContent('QA no disponible'))
 expect(screen.queryByText('Prospecto guardado')).toBeNull()
})
