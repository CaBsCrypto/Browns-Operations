import {render,screen,fireEvent,waitFor} from '@testing-library/react'
import {it,expect,vi,afterEach} from 'vitest'
import ManagementDashboard from '../../components/operations/ManagementDashboard'
import {QA_MANAGEMENT_SNAPSHOT} from '../../lib/operations/management-qa'
afterEach(()=>vi.unstubAllGlobals())
it('does not show a QA query button by default',()=>{
 render(<ManagementDashboard/>)
 expect(screen.queryByRole('button',{name:'Consultar backend QA local'})).toBeNull()
})
it('refreshes the dashboard from the endpoint and labels the synthetic origin',async()=>{
 const get=vi.fn().mockResolvedValue(new Response(JSON.stringify({data:{...QA_MANAGEMENT_SNAPSHOT,operational:{...QA_MANAGEMENT_SNAPSHOT.operational,active_people:2},finance:[]}}),{status:200}))
 vi.stubGlobal('fetch',get)
 render(<ManagementDashboard enableQa/>)
 fireEvent.click(screen.getByRole('button',{name:'Consultar backend QA local'}))
 await waitFor(()=>expect(screen.getByRole('status')).toHaveTextContent('Consulta completada'))
 expect(get).toHaveBeenCalledWith('/api/management/qa?siteId=sa&from=2026-12-23&to=2026-12-23',{cache:'no-store'})
 expect(screen.getByText('Personal activo').nextElementSibling).toHaveTextContent('2')
 expect(screen.getByText('Sin movimientos financieros en este fixture.')).toBeInTheDocument()
})
it('returns to the labeled snapshot if backend is unavailable',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(null,{status:503})))
 render(<ManagementDashboard enableQa/>)
 fireEvent.click(screen.getByRole('button',{name:'Consultar backend QA local'}))
 await waitFor(()=>expect(screen.getByRole('status')).toHaveTextContent('Backend QA no disponible'))
 expect(screen.getByText('Personal activo').nextElementSibling).toHaveTextContent('1')
})

it('rejects unsupported currency and noncanonical finance values without crashing',async()=>{
 for(const finance of [[{...QA_MANAGEMENT_SNAPSHOT.finance[0],currency:'ZZZ'}],[{...QA_MANAGEMENT_SNAPSHOT.finance[0],cashNetMinor:'1.2'}]]){
  const view=render(<ManagementDashboard enableQa/>)
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify({data:{...QA_MANAGEMENT_SNAPSHOT,finance}}))))
  fireEvent.click(screen.getByRole('button',{name:'Consultar backend QA local'}))
  await waitFor(()=>expect(screen.getByRole('status')).toHaveTextContent('Backend QA no disponible'))
  view.unmount()
 }
})
