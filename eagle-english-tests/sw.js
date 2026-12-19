import { base, database, current, shellCache, scope, cacheFiles } from './storage.js'
import { shell, digest, synchronizer } from './sync.js'

const db=database()
self.addEventListener('message',event=>{
  if(event.data==='protocol') event.ports[0]?.postMessage(1)
})
async function launchState(){
  const state=await db(['activation'],current,'readonly')
  if(!state.active || !navigator.onLine) return state
  const saved=await db(['releases'],tx=>tx.get('releases',state.active),'readonly')
  // A cached v1 shell requires recordings and cannot stage a speech-only release.
  // Use the normal verified update transaction before serving a fresh navigation.
  if(saved?.appVersion!=='1') return state
  const upgrade=async()=>{
    const signal=AbortSignal.timeout(10000)
    const sync=synchronizer({db,cache:cacheFiles(),protocol:async()=>1,
      network:path=>fetch(base+path,{cache:'no-store',redirect:'error',signal})})
    await sync.update()
    return sync.pointers()
  }
  try{
    return await (navigator.locks?navigator.locks.request('eagle-update'+base,{ifAvailable:true},lock=>lock?upgrade():state):upgrade())
  }catch{return state}
}
async function navigation(request){
  const {active,previous}=await launchState()
  for(const id of [active,previous]){
    if(!id) continue
    const folder=scope(id)
    try{
      const manifest=await db(['releases'],tx=>tx.get('releases',id),'readonly')
      const cache=await caches.open(shellCache(id))
      const checked=await Promise.all(shell.map(async path=>{
        const f=manifest.files.find(f=>f.path===path)
        const response=await cache.match(folder+path)
        if(!response?.ok||!f) throw Error('Incomplete interface')
        const data=await response.arrayBuffer()
        if(data.byteLength!==f.bytes||await digest(data)!==f.sha256) throw Error('Corrupt interface')
        return path==='index.html'?new TextDecoder().decode(data):null
      }))
      const page=checked.find(Boolean)
      const html=page.replace('<head>','<head><base href="'+folder+'">')
        .replace('href="manifest.webmanifest"','href="'+base+'manifest.webmanifest"')
      return new Response(html,
        {headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}})
    }catch{
      // The previous verified shell can still boot recovery after cache eviction.
    }
  }
  try{
    const response=await fetch(request)
    if(response.ok) return response
  }catch{}
  return new Response('<meta name="viewport" content="width=device-width"><h1>Connect to finish downloading</h1><a href="./">Retry</a>',
    {headers:{'Content-Type':'text/html; charset=utf-8'}})
}
self.addEventListener('fetch',event=>{
  const {request}=event
  const url=new URL(request.url)
  if(request.method!=='GET'||url.origin!==location.origin) return
  if(request.mode==='navigate' && [base,base+'index.html'].includes(url.pathname)){
    event.respondWith(navigation(request))
    return
  }
  if(!url.pathname.startsWith(base)) return
  if(request.destination==='manifest'&&url.pathname===base+'manifest.webmanifest'){
    event.respondWith(db(['activation'],current,'readonly').then(async({active})=>{
      const saved=active&&await (await caches.open(shellCache(active))).match(scope(active)+'manifest.webmanifest')
      return saved?new Response(saved.body,{headers:saved.headers}):fetch(request)
    }))
    return
  }
  const match=url.pathname.slice(base.length).match(/^__eagle\/([^/]+)\//)
  if(match) event.respondWith(caches.open(shellCache(decodeURIComponent(match[1]))).then(async cache=>
    (await cache.match(request))||Response.error()))
})
