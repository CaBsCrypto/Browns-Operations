import {render,screen,fireEvent,act} from '@testing-library/react'
import {describe,it,expect,vi} from 'vitest'
import {TerminalDemo} from '../../components/operations/TerminalDemo'

describe('fictitious terminal UI',()=>{
 it('accepts QR text, requires explicit action, then resets by timer',()=>{
  vi.useFakeTimers()
  try{
   render(<TerminalDemo/>)
   fireEvent.change(screen.getByLabelText('Texto del QR (pegar o lector de teclado)'),{target:{value:'QR-DEMO-1001'}})
   fireEvent.click(screen.getByRole('button',{name:'Verificar credencial'}))
   expect(screen.getByText('Credencial ficticia comprobada')).toBeVisible()
   expect(screen.getByText('Marcaciones ficticias en esta sesión: 0.',{exact:false})).toBeVisible()
   fireEvent.click(screen.getByRole('button',{name:'Confirmar Entrada'}))
   expect(screen.getByRole('status')).toHaveTextContent('Marcación simulada registrada')
   act(()=>vi.advanceTimersByTime(8000))
   expect(screen.getByLabelText('Texto del QR (pegar o lector de teclado)')).toHaveValue('')
   expect(screen.queryByText('Persona Demo 01')).toBeNull()
  }finally{vi.useRealTimers()}
 })
 it('requires selected profile and corresponding code; cancels without marking',()=>{
  render(<TerminalDemo/>)
  fireEvent.click(screen.getByRole('button',{name:'Perfil + código'}))
  expect(screen.getByRole('button',{name:'Verificar credencial'})).toBeDisabled()
  fireEvent.click(screen.getByRole('button',{name:'Persona Demo 02'}))
  fireEvent.change(screen.getByLabelText('Código de prueba'),{target:{value:'1001'}})
  fireEvent.click(screen.getByRole('button',{name:'Verificar credencial'}))
  expect(screen.getByRole('alert')).toHaveTextContent('incorrecta')
  fireEvent.change(screen.getByLabelText('Código de prueba'),{target:{value:'1002'}})
  fireEvent.click(screen.getByRole('button',{name:'Verificar credencial'}))
  fireEvent.click(screen.getByRole('button',{name:'Cancelar'}))
  expect(screen.getByLabelText('Código de prueba')).toHaveValue('')
  expect(screen.getByText('Marcaciones ficticias en esta sesión: 0.',{exact:false})).toBeVisible()
 })
})
