import {render,screen,fireEvent,within} from '@testing-library/react'
import {it,expect} from 'vitest'
import {CrmBoardDemo} from '../../components/operations/CrmBoardDemo'
it('moves a fictitious prospect through allowed stages and records history, never marks won manually',()=>{
 render(<CrmBoardDemo/>)
 const key='Cliente ficticio · diagnóstico'
 expect(within(screen.getByRole('region',{name:'Prospecto'})).getByText(key)).toBeVisible()
 fireEvent.click(screen.getByRole('button',{name:key+' a Calificado'}))
 expect(within(screen.getByRole('region',{name:'Calificado'})).getByText(key)).toBeVisible()
 expect(screen.getByText(key+': Prospecto → Calificado')).toBeVisible()
 expect(screen.queryByRole('button',{name:key+' a Ganado'})).toBeNull()
})
