// Pure simulation with fictitious identifiers. No face data, external calls,
// official attendance or access decisions. A verification result is not a punch.
export const DEMO_PEOPLE = [
  { id: 'P-1001', name: 'Persona Demo 01', area: 'Operaciones' },
  { id: 'P-1002', name: 'Persona Demo 02', area: 'Comercial' },
  { id: 'P-1003', name: 'Persona Demo 03', area: 'Logística' },
] as const
export type PersonId = typeof DEMO_PEOPLE[number]['id']
export type Action = 'in' | 'break_start' | 'break_end' | 'out'
export type AttendanceStatus = 'outside' | 'working' | 'break'
export type DemoEvent = { id: string; personId: PersonId; action: Action; recordedAt: string; simulated: true }
export type DemoState = { events: DemoEvent[]; selected: PersonId | null; verified: PersonId | null; error: string | null }
export const ACTION_LABEL: Record<Action, string> = { in: 'Entrada', break_start: 'Inicio descanso', break_end: 'Fin descanso', out: 'Salida' }
export const INITIAL_DEMO: DemoState = { events: [], selected: null, verified: null, error: null }

export function attendanceStatus(events: readonly DemoEvent[], id: PersonId): AttendanceStatus {
  const last = events.filter(event => event.personId === id).at(-1)
  if (!last || last.action === 'out') return 'outside'
  if (last.action === 'break_start') return 'break'
  return 'working'
}
const NEXT: Record<AttendanceStatus, readonly Action[]> = {
  outside: ['in'],
  working: ['break_start', 'out'],
  break: ['break_end'],
}

export function availableActions(events: readonly DemoEvent[], id: PersonId): readonly Action[] {
  return NEXT[attendanceStatus(events, id)]
}
export function selectPerson(state: DemoState, id: PersonId): DemoState {
  if (!DEMO_PEOPLE.some(person => person.id === id)) return { ...state, selected: null, verified: null, error: 'Perfil demo no válido' }
  return { ...state, selected: id, verified: null, error: null }
}
export function simulateVerification(state: DemoState, accepted: boolean): DemoState {
  if (!state.selected) return { ...state, verified: null, error: 'Selecciona un perfil' }
  return { ...state, verified: accepted ? state.selected : null, error: accepted ? null : 'Verificación simulada rechazada' }
}
export function confirmAttendance(state: DemoState, action: Action, eventId: string, timestamp: string): DemoState {
  if (state.events.some(event => event.id === eventId)) return state
  if (!state.selected || state.verified !== state.selected) return { ...state, error: 'Verifica el perfil antes de registrar' }
  if (!availableActions(state.events, state.selected).includes(action)) return { ...state, error: 'Acción no válida en el estado actual' }
  if (!eventId || !Number.isFinite(Date.parse(timestamp))) return { ...state, error: 'Evento de prueba inválido' }
  return {
    events: [...state.events, { id: eventId, personId: state.selected, action, recordedAt: timestamp, simulated: true }],
    selected: null,
    verified: null,
    error: null,
  }
}
export function dashboardSummary(events: readonly DemoEvent[]) {
  return {
    total: DEMO_PEOPLE.length,
    working: DEMO_PEOPLE.filter(person => attendanceStatus(events, person.id) === 'working').length,
    onBreak: DEMO_PEOPLE.filter(person => attendanceStatus(events, person.id) === 'break').length,
    outside: DEMO_PEOPLE.filter(person => attendanceStatus(events, person.id) === 'outside').length,
    events: events.length,
  }
}
