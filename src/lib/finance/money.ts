// Exact monetary values only. JSON/storage use canonical integer strings;
// CLP has 0 decimals and USD has 2. Never infer an exchange rate or round.
export const CURRENCIES = ['CLP','USD'] as const
export type Currency = typeof CURRENCIES[number]
export const MAX_MINOR = 999999999999999999n
export type Money = Readonly<{currency:Currency;minor:string}>
export class MoneyError extends Error {}
export function isCurrency(value:unknown):value is Currency{
 return value==='CLP'||value==='USD'
}
export function parseMinor(value:unknown):bigint{
 if(typeof value!=='string'||!/^(0|[1-9]\d{0,17})$(?![\s\S])/.test(value))throw new MoneyError('Invalid minor units')
 return BigInt(value)
}
export function checkedMinor(value:bigint):string{
 if(typeof value!=='bigint'||value<0n||value>MAX_MINOR)throw new MoneyError('Amount outside bounds')
 return value.toString()
}
export function money(currency:unknown,minor:unknown):Money{
 if(!isCurrency(currency))throw new MoneyError('Unsupported currency')
 return Object.freeze({currency,minor:checkedMinor(parseMinor(minor))})
}
export function fromMajor(currency:unknown,major:unknown):Money{
 if(!isCurrency(currency)||typeof major!=='string')throw new MoneyError('Invalid currency or amount')
 // US dollars use exactly at most 2 decimal places, integer pesos only.
 const regex=currency==='CLP'?/^(0|[1-9]\d{0,17})$/:/^(0|[1-9]\d{0,15})(?:\.(\d{1,2}))?$/
 const match=regex.exec(major)
 if(!match||match[0]!==major)throw new MoneyError('Invalid decimal precision')
 const minor=currency==='CLP'?BigInt(match[1]):BigInt(match[1])*100n+BigInt((match[2]??'').padEnd(2,'0'))
 return money(currency,checkedMinor(minor))
}
export function toMajor(value:Money):string{
 const m=money(value.currency,value.minor),digits=m.minor
 if(m.currency==='CLP')return digits
 const padded=digits.padStart(3,'0')
 return padded.slice(0,-2)+'.'+padded.slice(-2)
}
function comparable(a:Money,b:Money){
 const x=money(a.currency,a.minor),y=money(b.currency,b.minor)
 if(x.currency!==y.currency)throw new MoneyError('Currency mismatch')
 return [parseMinor(x.minor),parseMinor(y.minor)] as const
}
export function addMoney(a:Money,b:Money):Money{
 const [x,y]=comparable(a,b);return money(a.currency,checkedMinor(x+y))
}
export function subtractMoney(a:Money,b:Money):Money{
 const [x,y]=comparable(a,b);return money(a.currency,checkedMinor(x-y))
}
export function compareMoney(a:Money,b:Money):-1|0|1{
 const [x,y]=comparable(a,b);return x<y?-1:x>y?1:0
}
export function sumMoney(currency:Currency,values:readonly Money[]):Money{
 return values.reduce((total,amount)=>addMoney(total,amount),money(currency,'0'))
}
export function multiplyMinor(unitMinor:unknown,quantity:unknown):string{
 if(typeof quantity!=='number'||!Number.isSafeInteger(quantity)||quantity<1||quantity>100000)throw new MoneyError('Invalid quantity')
 return checkedMinor(parseMinor(unitMinor)*BigInt(quantity))
}
