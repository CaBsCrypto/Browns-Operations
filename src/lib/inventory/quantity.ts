export const UNITS=['piece','kg','l','m'] as const
export type Unit=typeof UNITS[number]
export type Quantity=Readonly<{unit:Unit;minor:string}>
export class QuantityError extends Error {}
export const MAX_QUANTITY=999999999999999999n
export function isUnit(v:unknown):v is Unit{return UNITS.includes(v as Unit)}
export function quantity(unit:unknown,minor:unknown):Quantity{
 if(!isUnit(unit)||typeof minor!=='string'||!/^(0|[1-9]\d{0,17})$(?![\s\S])/.test(minor))throw new QuantityError('Invalid unit or exact amount')
 return Object.freeze({unit,minor})
}
export function quantityFromMajor(unit:unknown,value:unknown):Quantity{
 if(!isUnit(unit)||typeof value!=='string')throw new QuantityError('Invalid quantity')
 const match=(unit==='piece'?/^(0|[1-9]\d{0,17})$/:/^(0|[1-9]\d{0,14})(?:\.(\d{1,3}))?$/).exec(value)
 if(!match||match[0]!==value)throw new QuantityError('Invalid precision')
 const minor=unit==='piece'?BigInt(match[1]):BigInt(match[1])*1000n+BigInt((match[2]??'').padEnd(3,'0'))
 return quantity(unit,minor.toString())
}
export function quantityToMajor(q:Quantity):string{
 const x=quantity(q.unit,q.minor)
 if(x.unit==='piece')return x.minor
 const s=x.minor.padStart(4,'0');return s.slice(0,-3)+'.'+s.slice(-3)
}
export function addQuantity(a:Quantity,b:Quantity):Quantity{
 const x=quantity(a.unit,a.minor),y=quantity(b.unit,b.minor)
 if(x.unit!==y.unit)throw new QuantityError('Unit mismatch')
 return quantity(x.unit,(BigInt(x.minor)+BigInt(y.minor)).toString())
}
