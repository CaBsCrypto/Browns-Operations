export const STAGES=['lead','qualified','proposal','negotiation','won','lost'] as const
export type Stage=typeof STAGES[number]
export const STAGE_LABEL:Record<Stage,string>={lead:'Prospecto',qualified:'Calificado',proposal:'Propuesta',negotiation:'Negociación',won:'Ganado',lost:'Perdido'}
const allowed:Record<Stage,readonly Stage[]>={lead:['qualified','lost'],qualified:['lead','proposal','lost'],proposal:['qualified','negotiation','lost'],negotiation:['proposal','lost'],won:[],lost:[]}
// A won opportunity is produced only by accepted-quote/order flow (BO-23).
export function canMove(from:Stage,to:Stage):boolean{return from===to&&from!=='won'&&from!=='lost'||allowed[from].includes(to)}
