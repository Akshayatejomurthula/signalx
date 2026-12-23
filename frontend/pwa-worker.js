const CACHE='signalx-static-__BUILD_VERSION__'
const FILES=__STATIC_FILES__
const urls=FILES.map(file=>new URL(file,self.registration.scope).href)
const allowed=new Set(urls)
const offline=new URL('offline.html',self.registration.scope).href

self.addEventListener('install',event=>{
  event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(urls)).then(()=>self.skipWaiting()))
})
self.addEventListener('activate',event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(
    keys.filter(key=>key.startsWith('signalx-static-')&&key!==CACHE).map(key=>caches.delete(key))
  )).then(()=>self.clients.claim()))
})
self.addEventListener('fetch',event=>{
  const request=event.request
  if(request.method!=='GET')return
  const url=new URL(request.url)
  // Live endpoints and external map tiles always go directly to the network.
  if(url.origin!==self.location.origin || url.pathname.includes('/api/') || url.pathname.endsWith('/ws'))return
  if(request.mode==='navigate'){
    event.respondWith(fetch(request).catch(async()=>(
      await caches.match(offline) || new Response('SignalX is offline.',{status:503})
    )))
    return
  }
  if(allowed.has(url.href)){
    event.respondWith(caches.match(request).then(cached=>cached||fetch(request)))
  }
})
