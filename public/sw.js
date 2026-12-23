// Explicitly only the generic offline fallback is cached. No API, credentials,
// business records, route HTML, assets, background sync, push or remote worker.
const CACHE='browns-offline-v1';
const FALLBACK='/offline.html';
const PUBLIC_DEMO=new Set(['/','/totem','/crm','/management']);
self.addEventListener('install',event=>{
 event.waitUntil(caches.open(CACHE).then(cache=>cache.add(FALLBACK)));
});
self.addEventListener('activate',event=>{
 event.waitUntil((async()=>{
  for(const key of await caches.keys())if(key.startsWith('browns-offline-')&&key!==CACHE)await caches.delete(key);
  await self.clients.claim();
 })());
});
self.addEventListener('fetch',event=>{
 const r=event.request,u=new URL(r.url);
 if(r.method!=='GET'||r.mode!=='navigate'||u.origin!==self.location.origin||u.search||!PUBLIC_DEMO.has(u.pathname))return;
 event.respondWith(fetch(r).catch(async()=>{
  const offline=await caches.match(FALLBACK,{cacheName:CACHE});
  return offline||new Response('Sin conexión. No se guardó ninguna operación.',{status:503,headers:{'content-type':'text/plain; charset=utf-8'}});
 }));
});
