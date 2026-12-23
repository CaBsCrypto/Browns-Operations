import {spawn} from 'node:child_process'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {createServer} from 'node:net'
const base='http://127.0.0.1:4403',port=9467,after=process.argv.includes('--after'),ownedServer=process.argv.includes('--owned-server')
let app,chrome,ws
const delay=ms=>new Promise(r=>setTimeout(r,ms))
const verifyPortFree=(portToCheck=4403)=>new Promise((resolve,reject)=>{
 const probe=createServer()
 probe.once('error',reject)
 probe.listen(portToCheck,'127.0.0.1',()=>probe.close(err=>err?reject(err):resolve()))
})
const startApp=async()=>{
 await verifyPortFree()
 app=spawn(process.execPath,['node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p','4403'],{stdio:'ignore',cwd:process.cwd()})
 let spawnError
 app.once('error',err=>{spawnError=err})
 for(let i=0;i<100;i++){
  if(spawnError)throw spawnError
  if(app.exitCode!==null||app.signalCode!==null)throw Error('Owned Next process exited before ready')
  try{if((await fetch(base,{signal:AbortSignal.timeout(500)})).ok)return}catch{}
  await delay(100)
 }
 throw Error('Owned Next process not ready')
}
const stopApp=async()=>{
 if(!app)return
 const child=app
 if(child.pid&&child.exitCode===null&&child.signalCode===null){
  const exited=new Promise(resolve=>child.once('exit',resolve))
  child.kill()
  if(!(await Promise.race([exited.then(()=>true),delay(3000).then(()=>false)]))){
   child.kill('SIGKILL')
   if(!(await Promise.race([exited.then(()=>true),delay(3000).then(()=>false)])))throw Error('Owned Next process did not stop')
  }
 }
 app=undefined
 await verifyPortFree()
}
const dir=await mkdtemp(join(tmpdir(),'browns-browser-qa-'))
try{
 if(ownedServer)await startApp()
 await verifyPortFree(port)
 chrome=spawn(process.env.CHROMIUM||'chromium',['--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--disable-sync','--no-first-run','--no-default-browser-check','--remote-debugging-address=127.0.0.1','--remote-debugging-port='+port,'--user-data-dir='+dir,'about:blank'],{stdio:'ignore'})
 let spawnError
 chrome.once('error',err=>{spawnError=err})
 let targets
 for(let n=0;n<50;n++){if(spawnError)throw spawnError; if(chrome.exitCode!==null||chrome.signalCode!==null)throw Error('Chromium exited before ready');try{targets=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();break}catch{await delay(100)}}
 assert.ok(targets,'Chromium CDP available')
 ws=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl)
 await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true})})
 let serial=0;const pending=new Map()
 ws.addEventListener('message',e=>{const r=JSON.parse(e.data);if(r.id&&pending.has(r.id)){const {resolve,reject}=pending.get(r.id);pending.delete(r.id);r.error?reject(Error(JSON.stringify(r.error))):resolve(r.result)}})
 const send=(method,params={})=>new Promise((resolve,reject)=>{const id=++serial;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));setTimeout(()=>{if(pending.delete(id))reject(Error('CDP timeout '+method))},10000).unref()})
 const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value}
 await send('Page.enable');await send('Network.enable');await send('Network.setCacheDisabled',{cacheDisabled:true})
 const navigate=async path=>{
  await send('Page.navigate',{url:base+path})
  for(let n=0;n<100;n++){await delay(50);const complete=await evaluate('document.readyState==="complete" && location.pathname==='+JSON.stringify(path));if(complete)return}
  throw Error('Navigation did not complete '+path)
 }
 const rows=[]
 for(const viewport of [[1440,900],[768,1024],[390,844]]){
  await send('Emulation.setDeviceMetricsOverride',{width:viewport[0],height:viewport[1],deviceScaleFactor:1,mobile:false})
  for(const route of ['/','/totem','/crm','/management']){
   await navigate(route)
   const data=await evaluate(`(()=>{const n=performance.getEntriesByType('navigation')[0];return {width:innerWidth,clientWidth:document.documentElement.clientWidth,scrollWidth:document.documentElement.scrollWidth,headings:document.querySelectorAll('h1').length,main:document.querySelectorAll('main').length,unnamedButtons:[...document.querySelectorAll('button')].filter(x=>!x.innerText.trim()&&!x.getAttribute('aria-label')).length,loadMs:Math.round(n.loadEventEnd||performance.now()),scriptBytes:performance.getEntriesByType('resource').filter(x=>x.initiatorType==='script').reduce((a,x)=>a+x.transferSize,0)}})()`)
   rows.push({viewport:viewport[0],route,...data})
   if(after){assert.ok(data.scrollWidth<=data.clientWidth,route+' viewport overflow');assert.equal(data.main,1);assert.equal(data.unnamedButtons,0)}
  }
 }
 if(after){
  await navigate('/')
  await evaluate('new Promise(resolve=>navigator.serviceWorker.ready.then(()=>resolve(true)))')
  for(let i=0;i<30&&!(await evaluate('Boolean(navigator.serviceWorker.controller)'));i++)await delay(100)
  assert.equal(await evaluate('Boolean(navigator.serviceWorker.controller)'),true,'PWA service worker controls page')
  const status=await evaluate(`(async()=>{const r=await fetch('/api/core/context');const contents=await Promise.all((await caches.keys()).map(async k=>({key:k,paths:(await (await caches.open(k)).keys()).map(r=>new URL(r.url).pathname)})));return {status:r.status,contents}})()`)
  assert.equal(status.status,503);assert.deepEqual(status.contents,[{key:'browns-offline-v1',paths:['/offline.html']}])
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9})
  assert.equal(await evaluate('document.activeElement.textContent.trim()'),'Saltar al contenido')
  if(ownedServer)await stopApp()
  await send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0})
  await send('Page.navigate',{url:base+'/management'})
  for(let i=0;i<50;i++){await delay(100);if(await evaluate('document.body?.innerText.includes("Sin conexión")'))break}
  assert.equal(await evaluate('document.body?.innerText.includes("Sin conexión")'),true)
  assert.equal(await evaluate('document.body?.innerText.includes("No se guardó ninguna operación")'),true)
  await send('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1})
  if(ownedServer)await startApp()
  await navigate('/management');assert.ok(await evaluate('document.body.innerText.includes("Snapshot QA")'))
 }
 console.log(JSON.stringify({mode:after?'after':'before',rows},null,2))
}finally{try{if(ownedServer)await stopApp()}finally{ws?.close();chrome?.kill();await delay(300);await rm(dir,{recursive:true,force:true}).catch(()=>{})}}
