// Use the real document/worker location. Cached modules live under __eagle/.
export function sitePath(location){
  if(!location) return '/'
  if(location.hostname==='127.0.0.1'&&location.pathname==='/start/') return '/'
  return new URL('.',location.href).pathname
}
export const base=sitePath(globalThis.location)
const suffix=base==='/'?'':':'+base
export const databaseName='eagle-english'+suffix
export const mediaCache='eagle-media'+suffix
const prefix=suffix?'eagle'+suffix+'shell-':'eagle-shell-'
export const shellCache=id=>prefix+id
export const scope=id=>base+'__eagle/'+encodeURIComponent(id)+'/'
export const isMedia=f=>/^(audio|pictures)\//.test(f.path)
export const fileKey=(id,f)=>isMedia(f)?base+f.path:scope(id)+f.path
export const cacheName=(id,f)=>isMedia(f)?mediaCache:shellCache(id)

export function database(){
  const ready=new Promise((resolve,reject)=>{
    const request=indexedDB.open(databaseName,1)
    request.onupgradeneeded=()=>{
      const db=request.result
      for(const name of ['activation','downloads','releases','lessons','sessions','scores']){
        const store=db.createObjectStore(name)
        if(name==='sessions'){
          store.createIndex('releaseId','releaseId')
          store.createIndex('state','state')
        }
        if(name==='lessons') store.createIndex('releaseId','releaseId')
      }
    }
    request.onsuccess=()=>resolve(request.result)
    request.onerror=()=>reject(request.error)
  })
  const wrap=req=>new Promise((resolve,reject)=>{
    req.onsuccess=()=>resolve(req.result)
    req.onerror=()=>reject(req.error)
  })
  return async (names,run,mode='readwrite')=>{
    const db=await ready
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(names,mode)
      let result
      tx.oncomplete=()=>resolve(result)
      tx.onabort=()=>reject(tx.error||Error('Transaction interrupted'))
      const api={
        get:(name,key)=>wrap(tx.objectStore(name).get(key)),
        put:(name,key,value)=>wrap(tx.objectStore(name).put(value,key)),
        remove:(name,key)=>wrap(tx.objectStore(name).delete(key)),
        all:(name,id)=>wrap(id?tx.objectStore(name).index('releaseId').getAll(id):tx.objectStore(name).getAll())
      }
      Promise.resolve().then(()=>run(api)).then(r=>result=r,e=>{
        try {tx.abort()} catch {}
        reject(e)
      })
    })
  }
}
export function cacheFiles(){
  return {
    async read(id,f) {return (await caches.open(cacheName(id,f))).match(fileKey(id,f))},
    async write(id,f,response){await (await caches.open(cacheName(id,f))).put(fileKey(id,f),response)},
    async prune(ids,paths){
      for(const name of await caches.keys())
        if(name.startsWith(prefix)&&!ids.has(name.slice(prefix.length))) await caches.delete(name)
      const media=await caches.open(mediaCache)
      for(const req of await media.keys()) if(!paths.has(new URL(req.url).pathname.slice(base.length))) await media.delete(req)
    }
  }
}
export const current=async tx=>(await tx.get('activation','current'))??{active:null,pending:null,previous:null}
export const live=(s,time)=>['active','results'].includes(s.state)&&time-s.heartbeat<60000
export async function interrupt(tx,time){
  const sessions=await tx.all('sessions')
  for(const s of sessions) if(!live(s,time)&&['active','results'].includes(s.state)){
    s.resumeState=s.state
    s.state='interrupted'
    await tx.put('sessions',s.attemptId,s)
  }
  return sessions
}
export function attempts(db,ownerId=crypto.randomUUID(),now=Date.now){
  const write=fn=>db(['activation','sessions','scores'],fn)
  const list=()=>write(tx=>interrupt(tx,now()))
  const owned=async (tx,attempt,completed=false)=>{
    const s=await tx.get('sessions',attempt.attemptId)
    if(!s||s.ownerId!==ownerId||s.generation!==attempt.generation||(!completed&&!live(s,now())))
      throw Error('練習已暫停，請回首頁繼續。')
    return s
  }
  const store=async(tx,s)=>{
    s.heartbeat=now()
    await tx.put('sessions',s.attemptId,s)
    return s
  }
  return {
    list,
    start:(releaseId,weeks,activity,promptIds,definitionOptions)=>write(async tx=>{
      if(!releaseId||(await current(tx)).active!==releaseId || !promptIds.length) throw Error('教材已更新，請重新選擇。')
      return store(tx,{attemptId:crypto.randomUUID(),releaseId,ownerId,generation:1,state:'active',
        weeks,activity,promptIds,definitionOptions,position:0,answers:{},failures:{}})
    }),
    renew:(attempt,patch={})=>write(async tx=>{
      const s=await owned(tx,attempt)
      for(const k of ['position','answers','failures']) if(Object.hasOwn(patch,k) && (s.state==='active'||k==='position')) s[k]=patch[k]
      return store(tx,s)
    }),
    resume:attempt=>write(async tx=>{
      const s=await tx.get('sessions',attempt.attemptId)
      if(!s||live(s,now())||s.generation!==attempt.generation) throw Error('這份練習正在其他視窗使用。')
      s.ownerId=ownerId
      s.generation++
      s.state=s.resumeState??s.state
      delete s.resumeState
      return store(tx,s)
    }),
    removeMistake:(attemptId,index)=>db(['scores'],async tx=>{
      const score=await tx.get('scores',attemptId)
      if(!score?.mistakes) return
      score.mistakes=score.mistakes.filter(m=>m.index!==index)
      await tx.put('scores',attemptId,score)
    }),
    submit:(attempt,result,mistakes=[])=>write(async tx=>{
      const id=attempt.attemptId
      const saved=await tx.get('scores',id)
      if(saved) return saved
      const s=await owned(tx,attempt)
      if(s.state!=='active'||s.activity==='review') throw Error('Invalid attempt')
      const {matched,graded,unavailable}=result
      const score={attemptId:id,completed:now(),releaseId:s.releaseId,weeks:s.weeks,activity:s.activity,matched,graded,unavailable,mistakes}
      await tx.put('scores',id,score)
      s.state='results'
      await store(tx,s)
      return score
    }),
    end:attempt=>write(async tx=>{
      const s=await tx.get('sessions',attempt.attemptId)
      if(!s) return
      if(s.generation!==attempt.generation|| (live(s,now())&&s.ownerId!==ownerId)) throw Error('練習已由其他視窗接手。')
      await tx.remove('sessions',s.attemptId)
    })
  }
}
