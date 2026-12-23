import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { OperationsDemo } from '@/components/operations/OperationsDemo'
describe('Operations demo UI', () => {
  it('renders all ten modules with clear synthetic label', () => {
    render(<OperationsDemo />)
    expect(screen.getByRole('navigation',{name:'Módulos'}).querySelectorAll('button')).toHaveLength(10)
    expect(screen.getByText('Laboratorio · Datos ficticios')).toBeInTheDocument()
  })
  it('requires explicit confirmation and writes an event to demo history', async () => {
    const user = userEvent.setup()
    render(<OperationsDemo />)
    await user.click(screen.getByRole('button',{name:/Persona Demo 01/}))
    await user.click(screen.getByRole('button',{name:'Simular verificación'}))
    expect(screen.getByText('Sin marcaciones de prueba.')).toBeInTheDocument()
    await user.click(screen.getByRole('button',{name:'Confirmar Entrada'}))
    expect(screen.getByRole('cell',{name:'P-1001'})).toBeInTheDocument()
    expect(screen.getByRole('cell',{name:'Entrada'})).toBeInTheDocument()
  })
  it('does not present unfinished logistics as functional', async () => {
    const user=userEvent.setup()
    render(<OperationsDemo />)
    await user.click(screen.getByRole('button',{name:/^Logística$/}))
    expect(screen.getByText('Módulo en desarrollo')).toBeInTheDocument()
    expect(screen.queryByRole('button',{name:'Simular verificación'})).not.toBeInTheDocument()
  })
})
