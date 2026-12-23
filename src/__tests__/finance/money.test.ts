import {describe,it,expect} from 'vitest'
import {money,fromMajor,toMajor,addMoney,subtractMoney,compareMoney,sumMoney,multiplyMinor,MAX_MINOR,MoneyError} from '../../lib/finance/money'
describe('currency-tagged, exact minor units',()=>{
 it('CLP integer peso and USD cents are distinct; no rounding',()=>{
  expect(fromMajor('CLP','12345')).toEqual({currency:'CLP',minor:'12345'})
  expect(fromMajor('USD','123.45')).toEqual({currency:'USD',minor:'12345'})
  expect(fromMajor('USD','1.2').minor).toBe('120')
  expect(toMajor(money('USD','1'))).toBe('0.01')
  expect(toMajor(money('CLP','12345'))).toBe('12345')
  for(const [c,v] of [['CLP','12.1'],['USD','1.001'],['USD','1e2'],['CLP','-1'],['USD','01.20'],['BTC','10']])expect(()=>fromMajor(c,v)).toThrow(MoneyError)
 })
 it('works beyond safe integers without floating point',()=>{
  const amount=money('CLP','9007199254740993')
  expect(addMoney(amount,money('CLP','7')).minor).toBe('9007199254741000')
  expect(subtractMoney(amount,money('CLP','3')).minor).toBe('9007199254740990')
  expect(compareMoney(amount,money('CLP','9007199254740992'))).toBe(1)
  expect(multiplyMinor('3000000000000000',3)).toBe('9000000000000000')
  expect(toMajor(money('USD',MAX_MINOR.toString()))).toBe('9999999999999999.99')
 })
 it('currency mismatches fail all monetary operations, even equal minor values',()=>{
  const clp=money('CLP','100'),usd=money('USD','100')
  for(const fn of [addMoney,subtractMoney,compareMoney])expect(()=>fn(clp,usd)).toThrow(MoneyError)
  expect(()=>sumMoney('CLP',[clp,usd])).toThrow(MoneyError)
  expect(sumMoney('USD',[])).toEqual(money('USD','0'))
  expect(sumMoney('USD',[usd,usd]).minor).toBe('200')
 })
 it('rejects noncanonical numeric inputs, overflow and negative balances',()=>{
  for(const v of [1,0.1,1n,null,'00','01','+1','-1','1.0','1e3','1\n','1000000000000000000'])expect(()=>money('CLP',v)).toThrow(MoneyError)
  expect(()=>addMoney(money('CLP',MAX_MINOR.toString()),money('CLP','1'))).toThrow(MoneyError)
  expect(()=>subtractMoney(money('CLP','0'),money('CLP','1'))).toThrow(MoneyError)
  expect(()=>multiplyMinor(MAX_MINOR.toString(),2)).toThrow(MoneyError)
  for(const q of [0,-1,1.5,100001,'2',Infinity])expect(()=>multiplyMinor('1',q)).toThrow(MoneyError)
 })
})
