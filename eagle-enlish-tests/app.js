import { activities, select, grade, shuffle, blank, definitionChoices, speechText } from './practice.js'
import { player } from './media.js'
import { database, attempts, cacheFiles, isMedia } from './storage.js'
import { synchronizer } from './sync.js'

const $=id=>document.getElementById(id)
const el=(tag,text='',props={})=>Object.assign(document.createElement(tag),{textContent:text},props)
function handle(fn){
  return async event=>{
    try{await fn(event)} catch(e){problem(e)}
  }
}
const button=(text,fn,cls='')=>el('button',text,{onclick:handle(fn),className:cls})
const home=$('home'), panel=$('practice')
const installed=navigator.standalone||matchMedia('(display-mode: standalone)').matches
const localLaunch=location.hostname==='127.0.0.1'&&location.pathname==='/start/'
const db=database(), cache=cacheFiles(), sessions=attempts(db)
let release, weeks=[], attempt, items=[], updating=false, speed=1, saving=Promise.resolve(), first=true, starting=false
const media=player(async hash=>{
  const f=release.r.files.find(f=>isMedia(f)&&f.sha256===hash)
  return f && cache.read(release.id,f)
})
function problem(e){
  $('message').textContent=e.message
  $('retry').hidden=false
  if(attempt) alert(e.message)
}
function progress({id,bytes,total}){
  $('meter').max=total||1
  $('meter').value=bytes
  $('bytes').textContent=id+' · '+bytes.toLocaleString()+' / '+total.toLocaleString()+' bytes'
}
async function protocol(){
  const worker=navigator.serviceWorker?.controller
  if(!worker) return 0
  return new Promise(resolve=>{
    const channel=new MessageChannel()
    const timer=setTimeout(()=>{channel.port1.close();resolve(0)},2500)
    channel.port1.onmessage=e=>{clearTimeout(timer);channel.port1.close();resolve(e.data)}
    worker.postMessage('protocol',[channel.port2])
  })
}
const sync=synchronizer({db,cache,protocol,progress})
const locked=fn=>navigator.locks?navigator.locks.request('eagle-update',fn):fn()
async function attemptsList(){
  const box=$('attempts')
  box.replaceChildren()
  for(const s of await sessions.list()){
    if(s.state!=='interrupted') continue
    const row=el('section',activities[s.activity]+' · Week '+s.weeks.join(', '))
    row.append(button('Resume · 繼續',async()=>{
      const saved=await sync.audit(s.releaseId)
      if(!saved?.bank) throw Error('請連線復原教材。')
      const qs=restore(saved,s)
      attempt=await sessions.resume(s)
      release=saved
      items=qs
      renderActiveQuestion()
    }),button('End · 結束',async()=>{
      if(confirm('結束這份練習？未交卷的答案會移除。')){await sessions.end(s);await refresh()}
    }))
    box.append(row)
  }
  const scores=await db(['scores'],tx=>tx.all('scores'),'readonly')
  $('scores').replaceChildren(...scores.sort((a,b)=>b.completed-a.completed).map(s=>el('p',
    new Date(s.completed).toLocaleDateString()+' · W'+s.weeks.join(', ')+' · '+activities[s.activity]+'　'+(s.graded?s.matched+'/'+s.graded:'No score'))))
}
function restore(saved,s){
  const group=select(saved.bank,s.weeks).groups[s.activity]
  return s.promptIds.map(id=>{
    const item=group.find(q=>q.promptId===id)
    if(!item) throw Error('無法讀取題目')
    return item
  })
}
async function show(saved){
  if(attempt||!saved?.bank) return
  release=saved
  progress(saved)
  const ready=saved.complete&&await protocol()===1
  if(attempt) return
  $('status').textContent=ready?(installed?'Ready offline':'Safari 已下載'):'尚未完成離線準備'
  if(!ready) {
    $('retry').hidden=false
    if(!$('message').textContent) $('message').textContent='Connect to finish downloading · 請連線補齊檔案。'
  }else if($('message').textContent.startsWith('Connect to finish downloading')){
    $('message').textContent=''
    $('retry').hidden=true
  }
  home.hidden=false
  const choices=[...new Set(saved.bank.flatMap(l=>l.occurrences.map(o=>o.week)))].sort((a,b)=>a-b)
  weeks=weeks.filter(w=>choices.includes(w))
  if(!weeks.length) weeks=[...choices]
  function choose(){
    const buttons=[button('全部',()=>{weeks=[...choices];choose()})]
    for(const w of choices){
      const b=button('Week '+w,()=>{
        if(weeks.length===choices.length) weeks=[w]
        else if(!weeks.includes(w)) weeks.push(w)
        else if(weeks.length>1) weeks=weeks.filter(x=>x!==w)
        choose()
      })
      b.setAttribute('aria-pressed',weeks.includes(w))
      buttons.push(b)
    }
    $('weeks').replaceChildren(...buttons)
    const {groups,entries,spellings}=select(saved.bank,weeks,h=>saved.available.has(h))
    const all=select(saved.bank,weeks)
    $('count').textContent='課本 '+entries+' 筆 · '+spellings+' 個拼字'
    $('words').textContent=saved.bank.filter(l=>l.occurrences.some(o=>weeks.includes(o.week))).map(l=>l.spelling).join('　')
    $('activities').replaceChildren(...Object.entries(activities).map(([k,name])=>{
      const n=groups[k].length
      const b=button(name+' · '+n+(n<all.groups[k].length?'（缺檔）':''),()=>startTest(k))
      b.disabled=!n
      return b
    }))
    $('availability').textContent=Object.values(groups).some(a=>!a.length)?'0 題表示尚無可用的教材。請改選週次、練習方式或連線重試。':''
  }
  choose()
  await attemptsList()
}
async function refresh(){
  if(updating) return
  updating=true
  $('message').textContent=''
  $('retry').hidden=true
  try{
    const local=first?await sync.open():await sync.audit((await sync.pointers()).active)
    first=false
    await show(local)
    await locked(async()=>{
      if(navigator.onLine||localLaunch) await sync.update()
      else await sync.activate()
      const p=await sync.pointers()
      const saved=await sync.audit(p.active)
      if(!saved?.bank) throw Error('Connect to finish downloading')
      await show(saved)
      if(localLaunch&&saved.complete&&!p.pending&&location.pathname==='/start/')
        history.replaceState(null,'','/')
      if(saved.complete) await sync.cleanup()
      if(p.pending) $('message').textContent='更新已暫存，等練習結束或重新開啟後套用。'
    })
  }catch(e){
    $('message').textContent=(release?'保留現有教材。':'Connect to finish downloading · ')+e.message
    $('retry').hidden=false
    if(!release) $('status').textContent='需要連線'
    else if(!attempt) await show(await sync.audit(release.id))
  }finally{updating=false}
}
async function startTest(kind){
  if(attempt||starting) return
  starting=true
  try{await begin(kind)}finally{starting=false}
}
async function begin(kind){
  const saved=await sync.audit(release.id)
  if(!saved?.bank) return refresh()
  await show(saved)
  const available=select(saved.bank,weeks,h=>saved.available.has(h)).groups[kind]
  if(!available.length) return
  const n=Number($('limit').value)
  if(kind!=='review' && n!==99999 && available.length<n && !confirm('只有 '+available.length+' 題，全部練習嗎？')) return
  const qs=kind==='review'?available:shuffle(available).slice(0,n)
  if(attempt) return
  home.inert=true
  try{
    const options=kind==='definition'?qs.map(q=>definitionChoices(q,saved.bank)):undefined
    attempt=await sessions.start(saved.id,[...weeks],kind,qs.map(p=>p.promptId),options)
    release=saved
    items=qs
    renderActiveQuestion()
  }finally{home.inert=false}
}
function saveProgress(){
  const s=attempt
  const patch=structuredClone({position:s.position,answers:s.answers,failures:s.failures})
  saving=saving.catch(()=>{}).then(()=>sessions.renew(s,patch))
  saving.catch(()=>{if(attempt===s) suspend()})
  return saving
}
function suspend(){
  media.stop()
  attempt=null
  panel.hidden=true
  home.hidden=false
  refresh().catch(problem)
}
async function exit(){
  const s=attempt
  if(s.state==='active' && s.activity!=='review'&&!confirm('結束並放棄未交卷的答案？')) return
  await saving.catch(()=>{})
  await sessions.end(s)
  suspend()
}
async function submitTest(){
  const s=attempt
  const result=grade(items,s.answers,s.failures)
  if(result.unanswered&&!confirm('還有 '+result.unanswered+' 題尚未作答，確定交卷嗎？')) return
  await saveProgress()
  await sessions.submit(s,result)
  s.state='results'
  renderActiveQuestion()
}
function renderActiveQuestion(){
  media.stop()
  const s=attempt, index=s.position, q=items[index], id=q.promptId
  const results=s.state==='results', review=q.kind==='review'
  home.hidden=true
  panel.hidden=false
  const controls=el('nav'), content=el('article'), bottom=el('nav')
  const rate=el('select','',{'ariaLabel':'播放速度'})
  for(const n of [0.65,0.8,1,1.2]) rate.append(new Option(n+'×',n,false,n===speed))
  rate.onchange=()=>speed=Number(rate.value)
  controls.append(button('首頁',exit),el('b',activities[q.kind]+'　'+(index+1)+' / '+items.length),rate)
  panel.replaceChildren(controls,el('progress','',{max:items.length,value:index+1}),content,bottom)
  if(results){
    const score=grade(items,s.answers,s.failures)
    content.append(el('h1',score.label+' · 跳過 '+score.unavailable+' 題'))
    if(!score.graded) content.append(el('p','請檢查圖片或裝置的英文語音。'))
  }
  const notice=el('div')
  const showMedia=async(source,manual=false,image)=>{
    notice.replaceChildren()
    const status=value=>{
      if(!content.isConnected || value==='cancelled') return
      if(value==='play'){notice.textContent='請點 Play 播放。';return}
      if(value==='failed'){
        if(!results){s.failures[id]='failed';saveProgress()}
        notice.replaceChildren(el('span',image?'圖片無法使用。':'無法朗讀，請確認裝置已安裝英文語音。'),
          button('Retry',()=>showMedia(source,true,image)))
        if(!review&&!results) notice.append(button('Skip',async()=>{
          s.failures[id]='skipped'
          await saveProgress()
          if(index+1<items.length) await move(1)
          else renderActiveQuestion()
        }))
      }else if(!results && s.failures[id]==='failed'){delete s.failures[id];saveProgress()}
    }
    status(await media.show(source,{manual,speed,image,onError:status,onVoice:label=>notice.textContent=label+'發音'}))
  }
  const play=(text,name='▶ Play')=>button(name,()=>showMedia(text,true))
  const skipped=s.failures[id]==='skipped'
  if(review){
    const l=q.lesson
    content.append(el('h1',l.spelling+' · '+l.zhTW),play(l.spelling),el('p',l.definition))
    for(const e of l.examples) content.append(el('p',e.text),play(e.text,'▶ 例句'))
  }else if(skipped){
    content.append(el('p','已跳過，不計分。'))
  }else{
    if(q.kind==='picture'){
      const image=el('img','',{alt:'Name this picture'})
      content.append(image,el('h1','Write the name for this picture.'))
      showMedia(q.imageHash,true,image)
    }else if(q.kind==='definition') content.append(el('h1',q.clue))
    else{
      const text=speechText(q)
      content.append(el('h1',q.kind==='listening'?blank(q):'Write the word you hear.'),play(text))
      showMedia(text)
    }
    if(results) content.append(el('p','你的答案　'+(s.answers[id]||'—')),el('b','正解　'+q.answers.join(' / ')))
    else if(q.kind==='listening'||q.kind==='definition'){
      const row=el('nav')
      const choices=q.kind==='listening'?q.choices:
        (s.definitionOptions?.[index]??(q.choices??=definitionChoices(q,release.bank)))
      for(const choice of choices){
        const b=button(choice,()=>{
          s.answers[id]=choice
          for(const other of row.children) other.setAttribute('aria-pressed',other===b)
          saveProgress()
        })
        b.setAttribute('aria-pressed',s.answers[id]===choice)
        row.append(b)
      }
      content.append(row)
    }else{
      const field=el('input','',{lang:'en',autocomplete:'off',spellcheck:false,autocapitalize:'none',value:s.answers[id]??''})
      field.setAttribute('autocorrect','off')
      field.setAttribute('aria-label','Your answer')
      field.oninput=()=>{s.answers[id]=field.value;saveProgress()}
      content.append(el('div'),field)
    }
  }
  content.append(notice)
  async function move(step){
    if(s.position!==index) return
    media.stop()
    s.position+=step
    await saveProgress()
    if(attempt===s) renderActiveQuestion()
  }
  if(index>0) bottom.append(button('上一題',()=>move(-1)))
  if(index+1<items.length) bottom.append(button('下一題',()=>move(1),'primary'))
  bottom.append(review||results?button('完成',exit):button('交卷',submitTest,'primary'))
  window.scrollTo(0,0)
}
window.visualViewport?.addEventListener('resize',()=>{
  document.documentElement.style.setProperty('--screen',visualViewport.height+'px')
  if(attempt) panel.scrollIntoView({block:'nearest'})
})
async function heartbeat(){
  if(document.hidden) return
  if(attempt){
    try{await sessions.renew(attempt)}catch{suspend()}
  }else if(!home.hidden){
    await attemptsList()
    const p=await sync.pointers()
    if(p.pending&&p.confirmed) await locked(()=>sync.activate())
    const id=(await sync.pointers()).active
    if(id&&id!==release?.id) await show(await sync.audit(id))
  }
}
setInterval(handle(heartbeat),15000)
document.addEventListener('visibilitychange',handle(()=>{
  if(document.hidden) media.stop()
  return heartbeat()
}))
window.addEventListener('online',handle(()=>{if($('install').hidden) return refresh()}))
async function boot(){
  if(!navigator.serviceWorker) throw Error('請用 HTTPS 開啟。')
  if(!installed && !(await sync.pointers()).active && !sessionStorage.getItem('stay')){
    $('install').hidden=false
    $('status').textContent='請選擇開啟方式'
    $('stay').onclick=handle(()=>{sessionStorage.setItem('stay','1');$('install').hidden=true;return boot()})
    return
  }
  if(installed) navigator.storage?.persist?.().catch(()=>{})
  if(navigator.serviceWorker.controller) {
    await refresh()
    if(!navigator.onLine) return
  }
  try{
    await navigator.serviceWorker.register('/sw.js',{scope:'/',type:'module',updateViaCache:'none'})
    if(!navigator.serviceWorker.controller){
      await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(()=>reject(Error('啟動逾時')),15000))])
      if(!attempt&&!sessionStorage.getItem('starting')){
        sessionStorage.setItem('starting','1')
        location.reload()
      }else throw Error('請重新開啟以完成離線準備。')
    }else sessionStorage.removeItem('starting')
  }catch(e){
    if(!release) await refresh()
    throw e
  }
}
$('retry').onclick=handle(()=>navigator.serviceWorker?.controller?refresh():boot())
boot().catch(problem)
