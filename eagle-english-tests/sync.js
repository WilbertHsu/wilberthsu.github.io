import { base, current, interrupt, live, isMedia } from './storage.js'
import { validPrompt, validText } from './practice.js'

export const shell=['index.html','app.js','app.css','practice.js','media.js','manifest.webmanifest','sw.js',
  'storage.js','sync.js','icons/apple-touch-icon.png','icons/icon-192.png','icons/icon-512.png']
export const version='3'
const compatible=r=>r?.formatVersion===1&&r.workerProtocol===1&&['1','2',version].includes(r.appVersion)
const hashPattern=/^[a-f0-9]{64}$/
const positive=n=>Number.isSafeInteger(n)&&n>0
function requireValid(ok,detail='格式錯誤'){
  if(!ok) throw Error('教材驗證失敗 · '+detail)
}
function unique(set,id){
  requireValid(validText(id)&&!set.has(id),'重複或空白識別碼')
  set.add(id)
}
// JSON.parse otherwise silently keeps only the last duplicate member.
export function parse(bytes){
  const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
  const parsed=JSON.parse(text), stack=[]
  for(const [token] of text.matchAll(/"(?:\\.|[^"\\])*"\s*:?|[{}]/g)){
    if(token==='{') stack.push(new Set())
    else if(token==='}') stack.pop()
    else if(token.endsWith(':')) unique(stack.at(-1),JSON.parse(token.slice(0,-1)))
  }
  return parsed
}
export function validateRelease(r){
  requireValid(compatible(r),'版本不相容')
  requireValid(validText(r.releaseId)&&/^[a-zA-Z0-9_-]+$/.test(r.releaseId)&&Array.isArray(r.files))
  const paths=new Set(), required=[...shell,'lessons.json']
  for(const f of r.files){
    unique(paths,f.path)
    requireValid(Number.isSafeInteger(f.bytes)&&f.bytes>=0&&typeof f.sha256==='string'&&hashPattern.test(f.sha256))
    const media=/^(audio|pictures)\/([a-f0-9]{64})\.(wav|mp3|jpg|png|webp)$/.exec(f.path)
    requireValid(required.includes(f.path)||(media && (r.appVersion==='1'||media[1]==='pictures') && media[2]===f.sha256 &&
      (media[3]!=='webp'||r.appVersion===version) &&
      (media[1]==='audio')===['wav','mp3'].includes(media[3])),'檔案路徑錯誤')
  }
  requireValid(required.every(path=>paths.has(path)),'缺少必要檔案')
  return r
}
export function validateLessons(lessons,r){
  requireValid(Array.isArray(lessons)&&lessons.length,'空白題庫')
  const assets=new Map(r.files.filter(isMedia).map(f=>[f.sha256,f.path]))
  const ids=new Set(),prompts=new Set(),refs=new Map()
  function recording(hash){
    if(r.appVersion==='1') media(hash)
    else requireValid(hash===undefined,'新版教材只使用系統語音')
  }
  function media(hash,folder='audio'){
    requireValid(validText(hash)&&assets.get(hash)?.startsWith(folder+'/'),'缺少媒體')
  }
  for(const l of lessons){
    unique(ids,l.meaningId)
    requireValid([l.spelling,l.zhTW,l.definition].every(validText)&&Array.isArray(l.examples)&&l.examples.length &&
      Array.isArray(l.occurrences)&&l.occurrences.length&&Array.isArray(l.prompts))
    recording(l.wordAudioHash)
    for(const e of l.examples){requireValid(validText(e.text));recording(e.audioHash)}
    const occurrences=new Set()
    for(const o of l.occurrences){
      unique(occurrences,o.occurrenceId)
      requireValid(positive(o.week)&&validText(o.section)&&(o.story===null||typeof o.story==='string'))
      const signature=JSON.stringify([l.spelling,o.week,o.section,o.story])
      requireValid(!refs.has(o.occurrenceId)||refs.get(o.occurrenceId)===signature,'來源不一致')
      refs.set(o.occurrenceId,signature)
    }
    for(const p of l.prompts){
      unique(prompts,p.promptId)
      requireValid(validPrompt(p,l),'題目或答案無效')
      if(p.kind==='picture') media(p.imageHash,'pictures')
      else if(p.kind!=='definition') recording(p.audioHash)
    }
  }
  return lessons
}
export async function digest(bytes){
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('')
}

// Only completed practice records belong in this file. Its format and cache
// name stay independent of the lesson manifest and the release cleanup cycle.
const historyFormat='eagle-english-scores-v1'
const historyDigest=scores=>digest(new TextEncoder().encode(JSON.stringify(scores)))
function checkScores(scores){
  const ids=new Set()
  const count=n=>Number.isSafeInteger(n)&&n>=0
  const texts=a=>Array.isArray(a)&&a.length>0&&a.every(validText)
  const valid=Array.isArray(scores)&&scores.every(s=>{
    if(!s||!validText(s.attemptId)||ids.has(s.attemptId)) return false
    ids.add(s.attemptId)
    const indexes=new Set()
    return validText(s.releaseId)&&count(s.completed)&&s.completed<=8640000000000000&&
      ['listening','picture','definition','dictation'].includes(s.activity)&&
      Array.isArray(s.weeks)&&s.weeks.length&&s.weeks.every(positive)&&
      [s.matched,s.graded,s.unavailable].every(count)&&s.matched<=s.graded&&
      (s.mistakes===undefined||Array.isArray(s.mistakes)&&s.mistakes.every(m=>{
        if(!m||!count(m.index)||indexes.has(m.index))return false
        indexes.add(m.index)
        return m.kind===s.activity&&['wrong','blank'].includes(m.status)&&
          [m.word,m.translation,m.sentence,m.prompt].every(validText)&&typeof m.answer==='string'&&
          texts(m.answers)&&(m.options==null||texts(m.options))&&
          (m.imageHash==null||hashPattern.test(m.imageHash))
      }))
  })
  if(!valid)throw Error('練習紀錄格式不符')
}
export async function readHistory(text){
  const file=JSON.parse(text)
  if(file?.format!==historyFormat)throw Error('請選擇 Eagle English 練習紀錄備份')
  checkScores(file.scores)
  if(file.sha256!==await historyDigest(file.scores))throw Error('備份檔案不完整')
  return file.scores
}
export function historyBackup(db,storage=globalThis.caches){
  const key=base+'__history__/scores.json'
  const name='eagle-history:'+base
  // Hold the last verified snapshot through a release change, even if the
  // browser drops the on-disk mirror while downloading the new lesson files.
  let retained=[]
  const read=()=>db(['scores'],tx=>tx.all('scores'),'readonly')
  async function encode(scores){
    checkScores(scores)
    return JSON.stringify({format:historyFormat,scores,sha256:await historyDigest(scores)})
  }
  // Matching IDs always retain the local record, including any deliberate
  // mistake deletions. A partial import aborts as one transaction.
  async function merge(scores){
    checkScores(scores)
    if(!scores.length)return 0
    return db(['scores'],async tx=>{
      let added=0
      for(const score of scores){
        if(await tx.get('scores',score.attemptId))continue
        await tx.put('scores',score.attemptId,score)
        added++
      }
      return added
    })
  }
  async function reconcile(){
    const cache=await storage.open(name)
    const previous=await cache.match(key)
    const text=previous&&await previous.text()
    const saved=previous?await readHistory(text):[]
    let scores=await read()
    const existing=new Set(scores.map(s=>s.attemptId))
    const expected=new Map(retained.map(s=>[s.attemptId,s]))
    for(const score of saved)expected.set(score.attemptId,score)
    const missing=[...expected.values()].filter(s=>!existing.has(s.attemptId))
    const restored=await merge(missing)
    if(missing.length){
      scores=await read()
      const verified=new Set(scores.map(s=>s.attemptId))
      if(missing.some(s=>!verified.has(s.attemptId)))throw Error('無法核對練習紀錄')
    }
    if(scores.length){
      const data=await encode(scores)
      if(data!==text){
        await cache.put(key,new Response(data,{headers:{'Content-Type':'application/json'}}))
        if(await (await cache.match(key))?.text()!==data)throw Error('練習備份寫入失敗')
      }
    }
    retained=scores
    return {restored,total:scores.length}
  }
  let queue=Promise.resolve()
  function protect(){
    const locks=globalThis.navigator?.locks
    if(locks)return locks.request(name,reconcile)
    const task=queue.then(reconcile)
    queue=task.catch(()=>{})
    return task
  }
  return {protect,merge,exportFile:async()=>encode(await read())}
}
async function checked(response,f){
  if(!response || response.status!==200) return
  const data=new Uint8Array(await response.arrayBuffer())
  if(data.length===f.bytes && await digest(data)===f.sha256) return data
}
const lock=['activation','sessions','downloads','releases']
export function synchronizer({db,cache,network=path=>fetch(base+path,{cache:'no-store',redirect:'error'}),
  quota=()=>navigator.storage?.estimate?.(),protocol,progress=()=>{},now=Date.now}){
  const read=(name,id)=>db([name],tx=>tx.get(name,id),'readonly')
  const pointers=()=>db(['activation'],current,'readonly')
  const lessons=async id=>(await db(['lessons'],tx=>tx.all('lessons',id),'readonly'))
    .sort((a,b)=>a.order-b.order).map(row=>row.lesson)
  async function present(r,f){
    if(f.path==='lessons.json'){
      const data=await lessons(r.releaseId)
      const d=await read('downloads',r.releaseId)
      if(d?.indexHash&&await digest(new TextEncoder().encode(JSON.stringify(data)))===d.indexHash){
        validateLessons(data,r)
        return data
      }
      return
    }
    try{return await checked(await cache.read(r.releaseId,f),f)} catch{return}
  }
  async function audit(id){
    if(!id) return
    const r=await read('releases',id)
    // An unreadable local version must not block fetching a compatible release.
    // The network manifest still has to pass full validation before staging.
    if(!compatible(r)) return
    validateRelease(r)
    const available=new Set(),missing=[],verified=[]
    let bank,bytes=0
    for(const f of r.files){
      const data=await present(r,f)
      if(!data){missing.push(f);continue}
      if(f.path==='lessons.json') bank=data
      if(isMedia(f)) available.add(f.sha256)
      verified.push(f.path)
      bytes+=f.bytes
    }
    const total=r.files.reduce((n,f)=>n+f.bytes,0)
    await db(['downloads'],async tx=>{
      const d=await tx.get('downloads',id)
      if(d) await tx.put('downloads',id,{...d,verified,bytes,total,complete:!missing.length})
    })
    return {id,r,bank,available,missing,bytes,total,complete:!missing.length}
  }
  async function activate(){
    const before=await pointers()
    const id=before.pending
    if(!id||!(await audit(id))?.complete) return false
    const worker=await protocol()
    if(worker!==1) return false
    return db(lock,async tx=>{
      const p=await current(tx)
      const r=await tx.get('releases',id)
      const sessions=await interrupt(tx,now())
      if(p.active!==before.active||p.pending!==id||r?.workerProtocol!==worker||
        !(await tx.get('downloads',id))?.complete||!p.confirmed||sessions.some(s=>live(s,now()))) return false
      if(p.active!==id) p.previous=p.active
      p.active=id
      p.pending=null
      p.confirmed=false
      await tx.put('activation','current',p)
      return true
    })
  }
  async function open(){
    const p=await pointers()
    const active=await audit(p.active)
    if(!p.previous) return active
    const previous=!active?.complete && await audit(p.previous)
    if(!active?.complete&&!previous?.complete) return active?.bank?active:previous
    const reverted=await db(lock,async tx=>{
      const state=await current(tx)
      if(state.active!==p.active||state.previous!==p.previous) return false
      if(!active?.complete){
        if((await interrupt(tx,now())).some(s=>live(s,now()))) return false
        state.pending??=state.active
        state.confirmed=false
        state.active=state.previous
      }
      state.previous=null
      await tx.put('activation','current',state)
      return !active?.complete
    })
    return reverted?previous:active
  }
  async function latest(){
    const res=await network('release.json')
    requireValid(res.status===200,'無法下載版本清單')
    return validateRelease(parse(await res.arrayBuffer()))
  }
  async function stage(r){
    const id=r.releaseId
    await db(lock,async tx=>{
      const p=await current(tx)
      const prior=await tx.get('releases',id)
      requireValid(!prior||JSON.stringify(prior)===JSON.stringify(r),'相同版本內容改變')
      await tx.put('releases',id,r)
      if(!prior) await tx.put('downloads',id,{releaseId:id,expected:r.files.map(f=>f.path),verified:[],bytes:0,complete:false})
      p.pending=id
      p.confirmed=false
      await tx.put('activation','current',p)
    })
    const plan=await audit(id)
    let {bytes,total}=plan
    progress({id,bytes,total})
    let space
    try {space=await quota()} catch {}
    if(space && total-bytes>space.quota-space.usage) throw Error('空間不足，請結束不用的練習後重試。')
    for(const f of plan.missing){
      let data
      if(!isMedia(f)){
        const {active}=await pointers()
        if(active&&active!==id) {
          const response=f.path==='lessons.json'?new Response(JSON.stringify(await lessons(active))):await cache.read(active,f)
          data=await checked(response,f)
        }
      }
      data??=await checked(await network(f.path),f)
      requireValid(data,'檔案損壞 '+f.path)
      let indexHash
      if(f.path==='lessons.json'){
        const list=validateLessons(parse(data),r)
        indexHash=await digest(new TextEncoder().encode(JSON.stringify(list)))
        await db(['lessons'],async tx=>{
          for(const old of await tx.all('lessons',id)) await tx.remove('lessons',[id,old.lesson.meaningId])
          for(const [order,lesson] of list.entries()) await tx.put('lessons',[id,lesson.meaningId],{releaseId:id,order,lesson})
        })
        requireValid(await digest(new TextEncoder().encode(JSON.stringify(await lessons(id))))===indexHash)
      }else{
        const ext=f.path.split('.').pop()
        const type={html:'text/html',js:'text/javascript',css:'text/css',webmanifest:'application/manifest+json',
          wav:'audio/wav',mp3:'audio/mpeg',jpg:'image/jpeg',png:'image/png',webp:'image/webp'}[ext]
        await cache.write(id,f,new Response(data,{headers:{'Content-Type':type}}))
        requireValid(await present(r,f),'無法讀回 '+f.path)
      }
      bytes+=f.bytes
      await db(['downloads'],async tx=>{
        const d=await tx.get('downloads',id)
        if(indexHash) d.indexHash=indexHash
        d.verified.push(f.path)
        d.bytes=bytes
        await tx.put('downloads',id,d)
      })
      progress({id,bytes,total})
    }
  }
  async function update(){
    let r=await latest()
    for(let i=0;i<4;i++){
      try { await stage(r) } catch(e){
        if(!e.message.includes('檔案損壞')) throw e
        const next=await latest()
        if(next.releaseId===r.releaseId) throw e
        r=next
        continue
      }
      const last=await latest()
      if(last.releaseId!==r.releaseId){ r=last;continue }
      requireValid(JSON.stringify(last)===JSON.stringify(r))
      await db(['activation'],async tx=>{
        const p=await current(tx)
        if(p.pending===r.releaseId) await tx.put('activation','current',{...p,confirmed:true})
      })
      return activate()
    }
    throw Error('教材正在更新，請重試。')
  }
  async function cleanup(){
    const {ids,paths}=await db([...lock,'lessons'],async tx=>{
      const p=await current(tx)
      const ids=new Set([p.active,p.pending,p.previous,...(await tx.all('sessions')).map(s=>s.releaseId)])
      const paths=new Set()
      for(const r of await tx.all('releases')){
        const id=r.releaseId
        if(ids.has(id)){
          for(const f of r.files.filter(isMedia)) paths.add(f.path)
          continue
        }
        for(const row of await tx.all('lessons',id)) await tx.remove('lessons',[id,row.lesson.meaningId])
        await tx.remove('downloads',id)
        await tx.remove('releases',id)
      }
      return {ids,paths}
    })
    await cache.prune(ids,paths)
  }
  return {open,update,activate,cleanup,audit,pointers,lessons}
}
