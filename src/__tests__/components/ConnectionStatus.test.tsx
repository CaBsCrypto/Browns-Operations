import {render,screen,act} from '@testing-library/react'
import {it,expect,vi} from 'vitest'
import {ConnectionStatus} from '@/components/operations/ConnectionStatus'
it('offline indicator is announced, clears on reconnection',()=>{
 const spy=vi.spyOn(window.navigator,'onLine','get').mockReturnValue(true)
 render(<ConnectionStatus/>)
 expect(screen.getByRole('status').textContent).toBe('')
 spy.mockReturnValue(false);act(()=>window.dispatchEvent(new Event('offline')))
 expect(screen.getByRole('status').textContent).toContain('ninguna operación real')
 spy.mockReturnValue(true);act(()=>window.dispatchEvent(new Event('online')))
 expect(screen.getByRole('status').textContent).toBe('')
 spy.mockRestore()
})
