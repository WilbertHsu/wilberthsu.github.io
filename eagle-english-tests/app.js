import { activities, select, grade, shuffle, blank, definitionChoices, speechText, reviewRows, mistakesOf } from './practice.js'
import { player, englishVoices, voiceId, voiceLabel, locale, chooseVoice, chirpClient, questionPicker, localVoiceIds,
  speechUsage, usageWarning, usageLimit } from './media.js'
import { base, database, attempts, cacheFiles, isMedia, scope } from './storage.js'
import { synchronizer, historyBackup, readHistory } from './sync.js'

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
const historyStore=historyBackup(db)
let release, weeks=[], attempt, items=[], updating=false, speed=1, saving=Promise.resolve(), first=true, starting=false
const media=player(async hash=>{
  const f=release.r.files.find(f=>isMedia(f)&&f.sha256===hash)
  return f && cache.read(release.id,f)
})
const preview=player()
const readOrReserve=speechUsage(db)
const chirp=chirpClient(updateUsage)
const pickGoogleAccent=questionPicker(),pickGoogleVoice=questionPicker(),pickLocalVoice=questionPicker()
const usingGoogle=()=>$('tts-source').value==='google'
function googleSelection(id,pick,question){
  const select=$(id)
  if(select.value!=='random')return select.value
  return pick(Array.from(select.options,o=>o.value).filter(value=>value!=='random'),question)
}
function googleOptions(question){
  if(!usingGoogle())return
  const lang=googleSelection('google-accent',pickGoogleAccent,question)
  const voice=googleSelection('google-voice',pickGoogleVoice,question)
  return {clip:chirp.clip,lang,voice,key:$('google-key').value.trim()}
}
const voiceKey='eagle-voice:'+base
const accentKey='eagle-local-accent:'+base
let preference='auto',localAccent='all'
try{
  preference=localStorage.getItem(voiceKey)||'auto'
  localAccent=localStorage.getItem(accentKey)||'all'
}catch{}
function speechOptions(question){
  let local=preference
  if(preference==='shuffle'){
    const voices=globalThis.speechSynthesis?.getVoices()??[]
    local=pickLocalVoice(localVoiceIds(voices,localAccent),question)??'auto'
  }
  return {preference:local,google:googleOptions(question)}
}
const art={
  reload:'M20 4v6h-6M20 10a8.5 8.5 0 1 0 0 5',
  phones:'M3 15v-3a9 9 0 0 1 18 0v3M3 14h5v7H5a2 2 0 0 1-2-2zM21 14h-5v7h3a2 2 0 0 0 2-2z',
  play:'M6 4v16l13-8z',
  book:'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  gear:'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  ear:'M4 10a8 8 0 1 1 14 5q-3 2-4 5a4 4 0 0 1-7-2M8 10a4 4 0 1 1 8 0q0 2-2 3M8 10q4 2 2 5',
  check:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M7 12l3 3 7-7',
  world:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2q-8 10 0 20 8-10 0-20',
  list:'M3 6l2 2 3-4M3 16l2 2 3-4M11 6h10M11 16h10',
  sliders:'M3 6h5m4 0h9M3 12h12m4 0h2M3 18h3m4 0h11M8 4v4M17 10v4M8 16v4',
  right:'M3 12h18m-7-7 7 7-7 7',left:'M21 12H3m7-7-7 7 7 7',
  speaker:'M2 9h4l6-5v16l-6-5H2zM16 8q4 4 0 8M19 5q6 7 0 14',
  pencil:'M3 21l5-1L21 7l-4-4L4 16zM14 6l4 4',
  picture:'M3 4h18v16H3zM3 17l5-5 4 4 3-3 6 6M16 9h.1'
}
function icon(name){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
  const path=document.createElementNS(svg.namespaceURI,'path')
  svg.setAttribute('viewBox','0 0 24 24')
  svg.setAttribute('aria-hidden','true')
  path.setAttribute('d',art[name])
  path.setAttribute('stroke','currentColor')
  path.setAttribute('fill',name==='play'?'currentColor':'none')
  path.setAttribute('stroke-width','2')
  path.setAttribute('stroke-linecap','round')
  path.setAttribute('stroke-linejoin','round')
  svg.append(path)
  return svg
}
for(const node of document.querySelectorAll('[data-icon]')) node.prepend(icon(node.dataset.icon))
let mode='listening',view='test'
const modes={
  listening:['phones','英語聽力挑戰','題目會從選定的週次隨機抽出。請仔細聽句子，選出正確的對應單字。'],
  definition:['book','讀定義選字挑戰','讀懂英文定義，從下方選項選出符合的單字。每題的干擾選項從整份題庫隨機抽取。'],
  dictation:['pencil','英語聽寫挑戰','仔細聽單字和辨義句，再輸入正確的英文拼字。可以重播或放慢速度。'],
  picture:['picture','看圖拼字挑戰','觀察圖片，輸入正確的英文單字。'],
  review:['list','單字複習','依照課本順序，複習單字、中文意思、英文定義與例句。點選喇叭即可重聽。']
}
function heading(name,text){
  const h=el('h2',text)
  h.prepend(icon(name))
  return h
}
function switchView(next){
  view=next
  home.hidden=next!=='test'||!release
  panel.hidden=next!=='practice'
  $('errors').hidden=next!=='errors'
  $('nav-test').setAttribute('aria-pressed',next!=='errors')
  $('nav-errors').setAttribute('aria-pressed',next==='errors')
  $('download').hidden=next!=='test'||!!release&&!$('message').textContent
  window.scrollTo(0,0)
}
function problem(e){
  $('download').hidden=false
  $('message').textContent=e.message
  $('retry').hidden=false
  if(attempt) alert(e.message)
}
function progress({id,bytes,total}){
  $('meter').max=total||1
  $('meter').value=bytes
  $('bytes').textContent=bytes.toLocaleString()+' / '+total.toLocaleString()+' bytes'
}
const workerURL=new URL(base+'sw.js',location.origin).href
const controlled=()=>navigator.serviceWorker?.controller?.scriptURL===workerURL
async function protocol(){
  const worker=navigator.serviceWorker?.controller
  if(!controlled()) return 0
  return new Promise(resolve=>{
    const channel=new MessageChannel()
    const timer=setTimeout(()=>{channel.port1.close();resolve(0)},2500)
    channel.port1.onmessage=e=>{clearTimeout(timer);channel.port1.close();resolve(e.data)}
    worker.postMessage('protocol',[channel.port2])
  })
}
const sync=synchronizer({db,cache,protocol,progress})
const locked=fn=>navigator.locks?navigator.locks.request('eagle-update'+base,fn):fn()
async function attemptsList(){
  const box=$('attempts')
  box.replaceChildren()
  for(const s of await sessions.list()){
    if(s.state!=='interrupted') continue
    const row=el('section',activities[s.activity]+' · Week '+s.weeks.join(', '),{className:'card'})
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
  await scoreHistory()
}
async function scoreHistory(){
  const scores=await db(['scores'],tx=>tx.all('scores'),'readonly')
  $('export-history').disabled=!scores.length
  scores.sort((a,b)=>b.completed-a.completed)
  $('scores').replaceChildren(...scores.map(s=>el('p',
    new Date(s.completed).toLocaleDateString()+' · W'+s.weeks.join(', ')+' · '+activities[s.activity]+'　'+(s.graded?s.matched+'/'+s.graded:'不計分'))))
  if(!scores.length) $('scores').textContent='此入口尚無紀錄。若之前做過練習，請檢查原主畫面圖示或 Safari，從仍有紀錄的入口匯出備份。'
  const count=scores.reduce((n,s)=>n+(s.mistakes?.length??0),0)
  $('error-count').hidden=!count
  $('error-count').textContent=count
  return {scores,count}
}
async function protectHistory(){
  const banner=$('history-alert'),note=$('history-status')
  try{
    const {restored,total}=await historyStore.protect()
    note.textContent=total?'已在此入口備份 '+total+' 份練習及相關錯題。':'交卷後會自動備份成績和錯題。'
    if(restored){
      banner.textContent='已從本機備份補回 '+restored+' 份練習及相關錯題。'
      banner.hidden=false
    }else if(banner.dataset.failed)banner.hidden=true
    delete banner.dataset.failed
    return true
  }catch{
    banner.hidden=false
    banner.dataset.failed='1'
    banner.textContent=note.textContent='無法核對練習備份，已暫停更新。請到設定匯出備份，確認裝置空間後重試。'
    return false
  }
}
$('export-history').onclick=handle(async()=>{
  const status=$('file-status')
  try{
    const data=await historyStore.exportFile()
    const url=URL.createObjectURL(new Blob([data],{type:'application/json'}))
    const link=el('a','',{href:url,download:'Eagle-English-'+new Date().toISOString().slice(0,10)+'.json'})
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(()=>URL.revokeObjectURL(url),60000)
    status.textContent='請確認已將 JSON 檔案儲存到「檔案」。備份含作答內容，請妥善保管。'
  }catch{status.textContent='匯出失敗，請保留原有資料並重試。'}
})
$('import-history').onclick=()=>$('history-file').click()
$('history-file').onchange=handle(async event=>{
  const file=event.target.files[0]
  event.target.value=''
  if(!file)return
  const status=$('file-status')
  let records
  try{records=await readHistory(await file.text())}catch{
    status.textContent='無法驗證檔案，請選擇完整的 Eagle English 練習備份。'
    return
  }
  if(!confirm('備份有 '+records.length+' 份練習。只加入此入口缺少的紀錄，保留現有成績和錯題。確定匯入？'))return
  let added
  try{added=await historyStore.merge(records)}catch{
    status.textContent='匯入失敗，未變更紀錄。請確認裝置空間後重試。'
    return
  }
  status.textContent='已補回 '+added+' 份練習，略過 '+(records.length-added)+' 份重複紀錄。'
  await protectHistory()
  if(view==='errors')await renderErrors()
  else await scoreHistory()
})
function highlight(text,word){
  const p=el('p',text)
  const i=text.toLowerCase().indexOf(word.toLowerCase())
  if(i>=0) p.replaceChildren(text.slice(0,i),el('u',text.slice(i,i+word.length)),text.slice(i+word.length))
  return p
}
function reviewCard(row,score){
  const wrong=row.status==='wrong'||row.status==='blank'
  const card=el('article','',{className:'review '+row.status})
  if(score) card.append(el('small',new Date(score.completed).toLocaleString()+' · Week '+score.weeks.join(', ')+' · '+activities[row.kind]))
  const top=el('div','',{className:'actions'})
  const title=el('div','',{className:'line'})
  title.append(el('span',row.index+1,{className:'num'}),el('h3',row.word),el('span',row.translation,{className:'tag'}),
    el('b',({wrong:'✕ 答錯',correct:'✓ 答對',blank:'✕ 未作答',skipped:'已跳過'})[row.status]))
  const tools=el('div','',{className:'line'})
  const notice=el('div','',{className:'notice',role:'status'})
  const replay=button(row.kind==='dictation'?'重聽題目':'重聽原句',async()=>{
    const text=row.kind==='dictation'?row.prompt:row.sentence
    const fail=()=>{notice.textContent='無法朗讀，請確認已安裝英文語音。'}
    notice.textContent=''
    if(await media.show(text,{speed,...speechOptions(row),manual:true,onError:fail,
      onFallback:reason=>{notice.textContent=reason+'改用本機語音。'}
    })==='failed') fail()
  })
  replay.prepend(icon('speaker'))
  tools.append(replay)
  if(score) tools.append(button('刪除',async()=>{
    if(!confirm('刪除「'+row.word+'」這一筆錯題？原測驗成績會保留。')) return
    await sessions.removeMistake(score.attemptId,row.index)
    await protectHistory()
    media.stop()
    await renderErrors()
  },'remove'))
  top.append(title,tools)
  card.append(top)
  if(row.imageHash){
    const img=el('img','',{alt:row.word,loading:'lazy'})
    const source=score?.releaseId??attempt.releaseId
    db(['releases'],tx=>tx.get('releases',source),'readonly').then(async manifest=>{
      const file=(manifest??release?.r)?.files.find(f=>f.sha256===row.imageHash&&f.path.startsWith('pictures/'))
      const data=file&&await cache.read(source,file)
      if(!data?.ok) return
      const blob=await data.blob()
      if(!card.isConnected) return
      img.onload=img.onerror=()=>URL.revokeObjectURL(img.src)
      img.src=URL.createObjectURL(blob)
      top.after(img)
    }).catch(()=>{})
  }
  card.append(highlight(row.prompt,row.answers[0]))
  const detail=el('div','',{className:'line'})
  if(row.status!=='skipped') detail.append(el('b','你的答案　'+(row.answer?.trim()||'未作答')))
  if(wrong||row.status==='skipped') detail.append(el('b','正確答案　'+row.answers.join(' / '),{className:'right'}))
  if(row.options) detail.append(el('small','所有選項　'+row.options.join(' / ')))
  card.append(detail,notice)
  return card
}
async function renderErrors(){
  const {scores,count}=await scoreHistory()
  $('summary').textContent=count?'共 '+count+' 筆錯題，依作答時間由新到舊排列。刪除單筆紀錄會保留原始成績。':'目前沒有錯題。交卷後，答錯及未作答的題目會保存在這台裝置上。'
  $('error-list').replaceChildren(...scores.flatMap(score=>(score.mistakes??[]).map(row=>reviewCard(row,score))))
}
async function navigate(next){
  if(attempt&&!(await exit())) return
  media.stop()
  switchView(next)
  if(next==='errors') await renderErrors()
}
$('brand').onclick=$('nav-test').onclick=handle(()=>navigate('test'))
$('nav-errors').onclick=handle(()=>navigate('errors'))
function voiceOptions(){
  $('local-filter').hidden=usingGoogle()||preference!=='shuffle'
  if(usingGoogle()){
    $('voice-note').textContent=!$('google-key').value.trim()?'尚未填入金鑰，目前使用本機語音。':
      $('google-voice').value==='random'?'每題從四種聲音抽選。同題重播保留聲音，按「試聽」可換聲音。':
      '按「試聽」確認聲音，關閉設定即可用於練習。'
    return
  }
  const voices=globalThis.speechSynthesis?.getVoices()??[]
  const local=englishVoices(voices)
  const name=v=>voiceLabel(v)+' · '+v.name
  const automatic=chooseVoice(voices)?.voice
  const picker=$('voice')
  picker.replaceChildren(new Option('自動'+(automatic?' · '+name(automatic):' · 系統英文'),'auto'),
    new Option('隨機聲音','shuffle'),
    new Option('隨機口音（美式、英式、澳式）','random'),
    ...local.map(v=>new Option(name(v),voiceId(v))))
  picker.value=preference
  const missing=picker.selectedIndex<0
  if(missing) picker.value='auto'
  const filter=$('local-accent')
  const languages=new Map(local.map(v=>[locale(v),voiceLabel(v)]))
  filter.replaceChildren(new Option('所有英文口音','all'),
    ...Array.from(languages,([lang,label])=>new Option(label,lang)))
  filter.value=languages.has(localAccent)?localAccent:'all'
  const count=localVoiceIds(local,localAccent).length
  $('voice-note').textContent=!local.length?'請先試聽。若無法播放，請在裝置上安裝英文語音。':
    missing?'找不到上次選擇的語音，暫時使用自動選擇。':
    preference==='shuffle'&&count===1?'此範圍只有一個聲音，請改選其他口音或安裝更多英文語音。':
    preference==='shuffle'?'每題從 '+count+' 個聲音抽選。同題重播保留聲音，按「試聽」可換聲音。':
    '只列出裝置上的英文語音。可試聽不同聲音，選擇會自動儲存。'
}
globalThis.speechSynthesis?.addEventListener('voiceschanged',()=>{
  if($('preferences').open&&!usingGoogle()) voiceOptions()
})
function stopSpeech(){
  preview.stop()
  media.stopSpeech()
  panel.querySelector('.playing')?.classList.remove('playing')
}
function renderSource(){
  $('google-settings').hidden=$('fallback-note').hidden=!usingGoogle()
  $('voice').hidden=usingGoogle()
  voiceOptions()
}
function updateSource(){
  stopSpeech()
  renderSource()
}
function clearGoogle(){
  $('google-key').value=''
  $('tts-source').value='local'
  chirp.clear()
  updateSource()
}
const characters=n=>n.toLocaleString('en-US')
async function updateUsage(text,signal){
  let usage
  try{usage=await readOrReserve(text,signal)}catch{
    // Don't send speech if the durable count can't be read or committed.
    usage=null
  }
  const blocked=!usage||usage.blocked
  const warning=usage?.used>=usageWarning
  const message=!usage?'無法確認用量，已停用 Google 語音。請重新載入後再試。':
    blocked?(usage.used===usageLimit?'已達 80 萬字元。':'本次朗讀會超過 80 萬字元。')+'本月改用本機 TTS。':
    warning?'Google 語音用量已達 70 萬字元，剩餘 '+characters(usageLimit-usage.used)+' 字元。':''
  const banner=$('usage-alert')
  banner.hidden=!message
  if(banner.textContent!==message)banner.textContent=message
  $('usage').className=banner.className=blocked?'blocked':warning?'warning':''
  $('usage-total').textContent=usage?characters(usage.used)+' / '+characters(usageLimit)+' 字元':''
  $('usage-meter').hidden=!usage
  $('usage-meter').max=usageLimit
  $('usage-meter').value=usage?.used??0
  const note=message||'剩餘 '+characters(usageLimit-usage.used)+' 字元。70 萬提醒，80 萬改用本機 TTS。'
  if($('usage-note').textContent!==note)$('usage-note').textContent=note
  $('tts-source').querySelector('[value="google"]').disabled=blocked
  if(blocked&&(usingGoogle()||$('google-key').value)){
    // Switch subsequent playback without cancelling the final authorized clip
    // or interrupting the local fallback for the current question.
    $('tts-source').value='local'
    $('google-key').value=''
    chirp.clear()
    renderSource()
  }
  return usage
}
$('tts-source').onchange=updateSource
$('google-voice').onchange=$('google-accent').onchange=updateSource
$('google-key').oninput=()=>{chirp.clear();updateSource()}
$('clear-key').onclick=clearGoogle
$('google-site').textContent=location.origin+'/*'
$('key-guide').onclick=()=>{
  const steps=$('key-steps')
  steps.hidden=!steps.hidden
  $('key-guide').setAttribute('aria-expanded',!steps.hidden)
  $('key-guide').textContent=steps.hidden?'如何申請金鑰？':'收起申請指引'
}
window.addEventListener('pagehide',clearGoogle)
clearGoogle()
updateUsage()
$('voice').onchange=$('local-accent').onchange=event=>{
  stopSpeech()
  if(event.target===$('voice'))preference=$('voice').value
  else localAccent=$('local-accent').value
  voiceOptions()
  try{
    localStorage.setItem(voiceKey,preference)
    localStorage.setItem(accentKey,localAccent)
  }catch{
    $('voice-note').textContent='無法儲存語音偏好，這次開啟期間仍可使用。'
  }
}
$('preview').onclick=handle(async()=>{
  stopSpeech()
  const note=$('voice-note')
  let fallback=''
  const fail=()=>{note.textContent=fallback+'無法試聽，請確認已安裝英文語音，或改選其他聲音。'}
  const sample='Grape. Would you like a green grape?'
  note.textContent=sample
  if(await preview.show(sample,{...speechOptions(),manual:true,onError:fail,
    onLoading:()=>{note.textContent='正在合成 Google 語音…'},
    onFallback:reason=>{fallback=reason+'改用本機語音。';note.textContent=fallback},
    onVoice:(label,name)=>{note.textContent=fallback+[label,name,sample].filter(Boolean).join(' · ')}})==='failed') fail()
})
$('preferences').onclose=()=>preview.stop()
$('settings').onclick=handle(async()=>{
  await Promise.all([scoreHistory(),updateUsage()])
  voiceOptions()
  reloadStatus()
  $('preferences').showModal()
})
$('close').onclick=()=>$('preferences').close()
function results(s){
  const score=grade(items,s.answers,s.failures)
  const percent=score.graded?Math.round(100*score.matched/score.graded):null
  const banner=el('div','',{className:'card score'})
  const title=percent===null?'本次沒有可計分的題目':percent>=85?'表現太棒了！測驗完成':percent>=60?'不錯喔！繼續保持練習':'再接再厲！一起檢討錯題'
  const actions=el('div','',{className:'line'})
  actions.append(button('再測驗一次',async()=>{
    const kind=s.activity
    if(await exit()) {mode=kind;await startTest(kind)}
  },'primary'),button('錯誤回收區',()=>navigate('errors')))
  banner.append(el('div',percent===null?'—':percent+'%',{className:'mark '+(percent>=85?'':percent>=60?'mid':'low')}),
    el('h2',title),el('p','共 '+items.length+' 題，答對 '+score.matched+' 題 · 答錯 '+(score.graded-score.matched-score.unanswered)+' 題 · 未作答 '+score.unanswered+' 題 · 跳過 '+score.unavailable+' 題'),actions)
  const list=el('div','',{id:'results-list',className:'reviews'})
  list.append(...reviewRows(items,s).map(row=>reviewCard(row)))
  panel.replaceChildren(banner,heading('list','詳細題號檢討 (Review Questions)'),list)
  scoreHistory().catch(problem)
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
  $('status').textContent=ready?(installed?'Ready offline':'教材已下載'):'尚未完成離線準備'
  if(!ready) {
    $('retry').hidden=false
    if(!$('message').textContent) $('message').textContent='Connect to finish downloading · 請連線補齊檔案。'
  }else if($('message').textContent.startsWith('Connect to finish downloading')){
    $('message').textContent=''
    $('retry').hidden=true
  }
  $('offline').textContent=$('status').textContent+' · '+$('bytes').textContent
  $('version').textContent='教材版本 '+saved.id.slice(0,8)
  $('download').hidden=view!=='test'||(ready&&!$('message').textContent)
  home.hidden=view!=='test'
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
    const names=Object.keys(modes)
    if(!groups[mode].length) mode=names.find(k=>groups[k].length)??'review'
    $('words').textContent=saved.bank.filter(l=>l.occurrences.some(o=>weeks.includes(o.week))).map(l=>l.spelling).join('　')
    $('activities').replaceChildren(...names.map(k=>{
      const n=groups[k].length
      const b=button(activities[k],()=>{mode=k;choose()},'mode')
      b.prepend(icon(modes[k][0]))
      b.append(el('small',n?n+(k==='review'?' 個單字':' 題'):'尚無教材'))
      b.disabled=!n
      b.setAttribute('aria-pressed',mode===k)
      return b
    }))
    const review=mode==='review'
    const n=review?groups[mode].length:Math.min(Number($('limit').value),groups[mode].length)
    $('limit').disabled=review
    $('badge').textContent=review?'VOCABULARY REVIEW':n+' QUESTIONS TEST'
    $('headline').textContent='準備開始'+modes[mode][1]
    $('intro').textContent=modes[mode][2]
    $('quantity').replaceChildren(icon('check'),review?'複習 '+n+' 個單字':'一次測驗 '+n+' 題')
    $('count').replaceChildren('課本 '+entries+' 筆 · 共 ',el('b',spellings+' 個拼字'),review?' · 依序複習':' · 隨機出題 '+n+' 題')
    $('start').disabled=!n
    $('start').querySelector('span').textContent=review?'開始複習':'開始測驗 ('+n+' 題)'
    $('availability').textContent=n?'':'目前沒有可用題目，請改選週次。'
  }
  $('limit').onchange=choose
  choose()
  await attemptsList()
}
$('start').onclick=handle(()=>startTest(mode))
function reloadStatus(message){
  $('reload').disabled=!!attempt||starting||updating
  const newer=release&&document.querySelector('base')&&new URL(document.baseURI).pathname!==scope(release.id)
  $('reload-note').textContent=attempt||starting?'請先結束練習或離開成績頁，再重新載入。':
    updating?'正在檢查版本與驗證教材…':message||
    (newer?'新版已下載，請重新載入以套用。':'連網檢查更新並重新開啟，保留練習紀錄。')
}
$('reload').onclick=handle(()=>refresh(true))
async function refresh(reload=false){
  if(updating||reload&&(attempt||starting)) return
  if(reload&&!navigator.onLine&&!localLaunch) return reloadStatus('目前離線，請連網後再重新載入。')
  updating=true
  reloadStatus()
  $('message').textContent=''
  $('retry').hidden=true
  let feedback
  try{
    const protectedHistory=await protectHistory()
    if(reload&&!controlled()&&protectedHistory)return location.reload()
    const local=first?await sync.open():await sync.audit((await sync.pointers()).active)
    first=false
    await show(local)
    if(!protectedHistory&&local?.bank){
      feedback=$('history-status').textContent
      return
    }
    await locked(async()=>{
      if(reload||navigator.onLine||localLaunch) await sync.update()
      else await sync.activate()
      const p=await sync.pointers()
      const saved=await sync.audit(p.active)
      if(!saved?.bank) throw Error('Connect to finish downloading')
      await show(saved)
      if(localLaunch&&saved.complete&&!p.pending&&location.pathname==='/start/')
        history.replaceState(null,'','/')
      if(saved.complete) await sync.cleanup()
      if((reload||local?.id!==saved.id)&&!await protectHistory()){
        feedback=$('history-status').textContent
        return
      }
      if(p.pending){
        feedback=$('message').textContent='更新已暫存，請結束其他視窗的練習或關閉舊分頁後重試。'
      }else if(reload&&$('preferences').open&&!attempt&&!starting){
        if(!saved.complete) throw Error('教材尚未下載完成，請重試。')
        location.reload()
      }
    })
  }catch(e){
    $('message').textContent=(release?'保留現有教材。':'Connect to finish downloading · ')+e.message
    feedback=e instanceof TypeError?'無法檢查更新，請確認網路連線後重試。':$('message').textContent
    $('retry').hidden=false
    if(!release) $('status').textContent='需要連線'
    else if(!attempt) await show(await sync.audit(release.id))
  }finally{
    updating=false
    reloadStatus(feedback)
    $('download').hidden=view!=='test'||!!release&&!$('message').textContent
  }
}
async function startTest(kind){
  if(attempt||starting) return
  starting=true
  try{await begin(kind)}finally{starting=false;reloadStatus()}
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
  switchView('test')
  return refresh().catch(problem)
}
async function exit(){
  const s=attempt
  if(s.state==='active' && s.activity!=='review'&&!confirm('結束並放棄未交卷的答案？')) return
  await saving.catch(()=>{})
  await sessions.end(s)
  await suspend()
  return true
}
async function submitTest(){
  const s=attempt
  const result=grade(items,s.answers,s.failures)
  if(result.unanswered&&!confirm('還有 '+result.unanswered+' 題尚未作答，確定交卷嗎？')) return
  media.stop()
  panel.inert=true
  try{
    await saveProgress()
    await sessions.submit(s,result,mistakesOf(reviewRows(items,s)))
    await protectHistory()
    s.state='results'
    if(s===attempt) renderActiveQuestion()
  }finally{panel.inert=false}
}
function renderActiveQuestion(){
  media.stop()
  const s=attempt,index=s.position,q=items[index],id=q.promptId
  switchView('practice')
  if(s.state==='results') return results(s)
  const review=q.kind==='review',listening=q.kind==='listening',skipped=s.failures[id]==='skipped'
  const controls=el('div','',{className:'card progress'})
  const info=el('div','',{className:'line'})
  const close=button('✕',exit,'close')
  close.setAttribute('aria-label','離開練習')
  const counter=el('div')
  const accent=el('span',listening||q.kind==='dictation'||review?'英文發音':activities[q.kind],{className:'tag'})
  const instruction={listening:'請聽句子並選出目標單字',dictation:'請聽發音並拼出單字',definition:'請讀英文定義並選出單字',picture:'請看圖並拼出單字',review:'單字複習'}
  counter.append(el('span','題目 '+(index+1)+' / '+items.length,{className:'pill'}),accent,el('b',instruction[q.kind]))
  info.append(close,counter)
  const numbers=el('div','',{className:'numbers'})
  items.forEach((item,i)=>{
    const b=button(String(i+1),()=>move(i),s.answers[item.promptId]?.trim()?'answered':'')
    b.setAttribute('aria-current',i===index)
    b.title='第 '+(i+1)+' 題'
    numbers.append(b)
  })
  controls.append(info,numbers)
  const content=el('article','',{className:'card player'})
  const answer=el('div'),bottom=el('div','',{className:'card actions bottom'})
  panel.replaceChildren(controls,content,answer,bottom)
  numbers.scrollLeft=numbers.children[index].offsetLeft-numbers.offsetLeft-numbers.clientWidth/2
  const notice=el('div','',{className:'notice',role:'status'})
  const quiet=()=>content.classList.remove('playing')
  async function showMedia(source,manual=false,image){
    quiet()
    notice.replaceChildren()
    const status=value=>{
      if(!content.isConnected||value==='cancelled') return
      if(value==='play'){quiet();accent.textContent='英文發音';notice.textContent='請點喇叭播放。';return}
      if(value==='failed'){
        quiet()
        s.failures[id]='failed'
        saveProgress()
        notice.replaceChildren(el('span',image?'圖片無法使用。':'無法朗讀，請確認裝置已安裝英文語音。'),
          button('重試',()=>showMedia(source,true,image)))
        if(!review) notice.append(button('跳過',async()=>{
          s.failures[id]='skipped'
          await saveProgress()
          if(index+1<items.length) await move(index+1)
          else renderActiveQuestion()
        }))
      }else if(s.failures[id]==='failed'){delete s.failures[id];saveProgress()}
    }
    let fallback=''
    status(await media.show(source,{manual,speed,image,...(image?{}:speechOptions(q)),
      onError:status,onEnd:quiet,
      onLoading:()=>{accent.textContent='Google 合成中…'},
      onFallback:reason=>{
        fallback='本機 · '
        accent.textContent='本機語音'
        notice.textContent=reason+'改用本機語音。'
      },
      onVoice:label=>{
        content.classList.add('playing')
        accent.textContent=fallback+label+'發音'
    }}))
  }
  function audio(){
    const text=speechText(q)
    const playback=el('div','',{className:'playback'})
    const wave=el('div','',{className:'wave'})
    for(let i=0;i<5;i++)wave.append(el('i'))
    const play=button('',()=>showMedia(text,true),'primary listen')
    play.append(icon('speaker'))
    play.setAttribute('aria-label',review?'重聽單字':'播放題目')
    const speeds=el('div','播放速度',{className:'speeds'})
    for(const rate of [.75,1,1.25]){
      const b=button(rate.toFixed(rate===1?1:2)+'×',()=>{
        speed=rate
        for(const other of speeds.children) other.setAttribute('aria-pressed',other===b)
        return showMedia(text,true)
      })
      b.setAttribute('aria-pressed',speed===rate)
      speeds.append(b)
    }
    playback.append(play,wave,speeds)
    content.append(playback)
    showMedia(text)
  }
  if(review){
    const l=q.lesson
    content.append(el('h2',l.spelling+' · '+l.zhTW))
    audio()
    content.append(el('p',l.definition))
    for(const e of l.examples) content.append(el('p',e.text),button('▶ 朗讀例句',()=>showMedia(e.text,true)))
  }else if(skipped){
    content.append(el('p','已跳過，不計分。'))
  }else{
    const prompt=el('div','',{className:'prompt'})
    const question=el('p')
    function fillBlank(){
      const [before,after]=blank(q).split('＿＿＿＿')
      question.replaceChildren(before,el('u',s.answers[id]||'＿＿＿＿'),after)
    }
    if(q.kind==='picture'){
      const image=el('img','',{alt:'Name this picture'})
      content.append(image,el('h2','Write the name for this picture.'))
      showMedia(q.imageHash,true,image)
    }else if(q.kind==='definition'){
      content.append(el('small','英文定義 (Definition)'),el('h2',q.clue))
    }else{
      audio()
      if(listening) fillBlank()
      else question.textContent='Write the word you hear.'
      prompt.append(el('small',listening?'聽力句子（單字填空）':'聽寫練習'),question)
      content.append(prompt)
    }
    function record(value){
      s.answers[id]=value
      numbers.children[index].classList.toggle('answered',!!value.trim())
      saveProgress()
    }
    if(listening||q.kind==='definition'){
      const row=el('div','',{className:'options'})
      const choices=listening?q.choices:(s.definitionOptions?.[index]??(q.choices??=definitionChoices(q,release.bank)))
      for(const [i,choice] of choices.entries()){
        const b=button(choice,()=>{
          record(choice)
          if(listening) fillBlank()
          for(const other of row.children) other.setAttribute('aria-pressed',other===b)
        })
        b.dataset.letter=String.fromCharCode(65+i)
        b.setAttribute('aria-pressed',s.answers[id]===choice)
        row.append(b)
      }
      answer.append(el('div',listening?'請選擇句子中包含的單字':'請選擇符合定義的單字',{className:'question-label'}),row)
    }else{
      const field=el('input','',{lang:'en',autocomplete:'off',spellcheck:false,autocapitalize:'none',value:s.answers[id]??'',placeholder:'請輸入英文單字'})
      field.setAttribute('autocorrect','off')
      field.setAttribute('aria-label','Your answer')
      field.oninput=()=>record(field.value)
      answer.append(field)
    }
  }
  answer.hidden=!answer.childElementCount
  content.append(notice)
  async function move(target,focusAnswer=false){
    if(s.position!==index||index===target||attempt!==s) return
    media.stop()
    s.position=target
    const saved=saveProgress()
    // Keep focus within the Next tap so iPad can open the on-screen keyboard.
    if(!focusAnswer) await saved
    if(attempt!==s) return
    renderActiveQuestion()
    if(focusAnswer) panel.querySelector('input')?.focus()
    return saved
  }
  const prev=button('上一題',()=>move(index-1))
  prev.prepend(icon('left'))
  prev.disabled=index===0
  bottom.append(prev)
  const actions=el('div','',{className:'line'})
  if(review) actions.append(button('完成',exit))
  if(index+1<items.length){
    const spelling=q.kind==='dictation'||q.kind==='picture'
    const next=button('下一題',()=>move(index+1,spelling),'primary')
    const field=answer.querySelector('input')
    if(spelling&&field){
      field.enterKeyHint='next'
      field.onkeydown=event=>{
        if(event.key!=='Enter'||event.isComposing||event.keyCode===229) return
        event.preventDefault()
        if(!event.repeat) next.click()
      }
    }
    next.append(icon('right'))
    actions.append(next)
  }else if(!review) actions.append(button('完成並交卷評分',submitTest,'finish'))
  bottom.append(actions)
}
window.visualViewport?.addEventListener('resize',()=>{
  document.documentElement.style.setProperty('--screen',visualViewport.height+'px')
  if(attempt) panel.scrollIntoView({block:'nearest'})
})
async function heartbeat(){
  if(document.hidden) return
  updateUsage()
  if(attempt){
    try{await sessions.renew(attempt)}catch{suspend()}
  }else if(!home.hidden){
    await attemptsList()
    const p=await sync.pointers()
    if(p.pending&&p.confirmed&&await protectHistory())await locked(()=>sync.activate())
    const id=(await sync.pointers()).active
    if(id&&id!==release?.id) await show(await sync.audit(id))
  }
}
setInterval(handle(heartbeat),15000)
document.addEventListener('visibilitychange',handle(()=>{
  if(document.hidden){media.stop();preview.stop()}
  return heartbeat()
}))
window.addEventListener('online',handle(()=>{if($('install').hidden) return refresh()}))
async function boot(){
  if(!navigator.serviceWorker) throw Error('請用 HTTPS 開啟。')
  if(!installed && (/iPad|iPhone/.test(navigator.userAgent)||navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1) && !(await sync.pointers()).active && !sessionStorage.getItem('stay')){
    $('install').hidden=false
    $('status').textContent='請選擇開啟方式'
    $('stay').onclick=handle(()=>{sessionStorage.setItem('stay','1');$('install').hidden=true;return boot()})
    return
  }
  if(installed) navigator.storage?.persist?.().catch(()=>{})
  if(controlled()) {
    await refresh()
    if(!navigator.onLine) return
  }
  try{
    const registration=await navigator.serviceWorker.register(workerURL,{scope:base,type:'module',updateViaCache:'none'})
    if(!controlled()){
      const worker=registration.installing??registration.waiting??registration.active
      if(!worker) throw Error('找不到離線程式，請重新載入。')
      if(worker.state!=='activated') await new Promise((resolve,reject)=>{
        const timeout=setTimeout(()=>reject(Error('啟動逾時，請關閉舊分頁再開啟。')),15000)
        worker.onstatechange=()=>{
          if(!['activated','redundant'].includes(worker.state)) return
          clearTimeout(timeout)
          worker.state==='activated'?resolve():reject(Error('離線程式安裝失敗，請重新載入。'))
        }
      })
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
$('retry').onclick=handle(()=>controlled()?refresh():boot())
boot().catch(problem)
