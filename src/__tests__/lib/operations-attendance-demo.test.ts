import { describe, expect, it } from 'vitest'
import { INITIAL_DEMO, attendanceStatus, availableActions, confirmAttendance, dashboardSummary, selectPerson, simulateVerification, type DemoState, type Action } from '@/lib/operations/attendance-demo'
const time = '2026-12-23T06:00:00Z'
const person = 'P-1001'
const other = 'P-1002'
const ready = (state: DemoState = INITIAL_DEMO) => simulateVerification(selectPerson(state, person), true)
const mark = (state: DemoState, action: Action, id: string) => confirmAttendance(ready(state), action, id, time)
describe('Operations attendance demo (synthetic only)', () => {
  it('starts with all demo profiles outside',()=>expect(dashboardSummary([])).toEqual({total:3,working:0,onBreak:0,outside:3,events:0}))
  it('requires selecting a profile before verification',()=>expect(simulateVerification(INITIAL_DEMO,true).verified).toBeNull())
  it('verification alone creates no attendance event',()=>expect(ready().events).toHaveLength(0))
  it('rejects confirmation without verification',()=>expect(confirmAttendance(selectPerson(INITIAL_DEMO,person),'in','1',time).events).toHaveLength(0))
  it('clears verification when switching profiles',()=>expect(selectPerson(ready(),other).verified).toBeNull())
  it('supports rejected simulated verification',()=>expect(simulateVerification(selectPerson(INITIAL_DEMO,person),false).verified).toBeNull())
  it('runs the four explicit actions and resets selection',()=>{
    let s=mark(INITIAL_DEMO,'in','1');expect(s.verified).toBeNull();expect(attendanceStatus(s.events,person)).toBe('working')
    s=mark(s,'break_start','2');expect(attendanceStatus(s.events,person)).toBe('break')
    s=mark(s,'break_end','3');expect(attendanceStatus(s.events,person)).toBe('working')
    s=mark(s,'out','4');expect(attendanceStatus(s.events,person)).toBe('outside');expect(s.events).toHaveLength(4);expect(s.events.every(e=>e.simulated)).toBe(true)
  })
  it('does not allow exit before entry',()=>expect(mark(INITIAL_DEMO,'out','1').error).toBeTruthy())
  it('rejects duplicate entry when already working',()=>expect(mark(mark(INITIAL_DEMO,'in','1'),'in','2').events).toHaveLength(1))
  it('replays an exact event id without creating a duplicate',()=>{let s=mark(INITIAL_DEMO,'in','1');expect(confirmAttendance(s,'in','1',time)).toEqual(s)})
  it('requires ending break before exit',()=>{let s=mark(mark(INITIAL_DEMO,'in','1'),'break_start','2');expect(availableActions(s.events,person)).toEqual(['break_end']);expect(mark(s,'out','3').events).toHaveLength(2)})
  it('does not mix profiles',()=>{let s=mark(INITIAL_DEMO,'in','1');expect(attendanceStatus(s.events,other)).toBe('outside');expect(dashboardSummary(s.events).working).toBe(1)})
})
