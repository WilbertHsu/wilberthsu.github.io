export const activities = {review:'複習', listening:'聽句選字', dictation:'聽寫', picture:'看圖拼字', definition:'讀定義選字'}
export const fold = text => text.trim().toLowerCase()
export const validText = value => typeof value === 'string' && !!value.trim()
const unique = values => new Set(values.map(fold)).size === values.length
const placeholder = /^(?:option|choice|distractor|選項|干擾項)\s*[\dA-Z]*$|^(?:_+|\?+|n\/a|placeholder|tbd)$/i
export function cleanChoices(answer, wrong) {
  const seen = new Set([fold(answer)])
  const result=[answer]
  for(const s of wrong) {
    if(!validText(s) || placeholder.test(s.trim()) || seen.has(fold(s))) continue
    seen.add(fold(s))
    result.push(s.trim())
  }
  return result
}
function pattern(text) {
  return new RegExp('(?<![a-z0-9-])'+text.replace(/[.*+?^$()|[\]\\{}]/g,'\\$&')+'(?![a-z0-9-])','gi')
}
export function blank(prompt) {
  return prompt.transcript.replace(pattern(prompt.missing),'＿'.repeat(4))
}
export function validPrompt(p,lesson) {
  if(!p || !validText(p.promptId) || !Array.isArray(p.answers) || !p.answers.length ||
    !p.answers.every(a=>validText(a)&&!placeholder.test(a)) || !unique(p.answers)) return false
  if(p.kind==='listening') {
    return validText(p.transcript) && validText(p.missing) && p.answers.length===1 &&
      fold(p.answers[0])===fold(p.missing) && p.transcript.match(pattern(p.missing))?.length===1 &&
      lesson.examples.some(e=>e.text===p.transcript && e.audioHash===p.audioHash) &&
      Array.isArray(p.choices) && p.choices.length>=3 && p.choices.every(c=>validText(c)&&!placeholder.test(c)) &&
      unique(p.choices) && p.choices.some(c=>fold(c)===fold(p.missing))
  }
  if(!p.answers.some(a=>fold(a)===fold(lesson.spelling))) return false
  switch(p.kind){
    case 'definition': return validText(p.clue) && !p.answers.some(a=>pattern(a).test(p.clue))
    case 'picture': return validText(p.imageHash)
    case 'dictation': return (p.transcript===undefined||validText(p.transcript)) &&
      (fold(lesson.spelling)!=='blew'||(validText(p.transcript)&&
        pattern('blew').test(p.transcript) && fold(p.transcript)!=='blew'))
    default:return false
  }
}
export function speechText(q){
  if(q.kind==='listening') return q.transcript
  const word=q.lesson.spelling
  return q.transcript ? word+'. '+q.transcript : word
}
export function definitionChoices(q,lessons){
  const excluded=new Set(q.answers.map(fold))
  const pool=cleanChoices(q.lesson.spelling,lessons.map(l=>l.spelling)).filter(s=>!excluded.has(fold(s)))
  return shuffle([q.lesson.spelling,...shuffle(pool).slice(0,3)])
}
export function select(lessons,weeks,available=()=>true) {
  const entries=new Set(),words=new Set(),seen=new Set()
  const groups=Object.fromEntries(Object.keys(activities).map(k=>[k,[]]))
  for(const lesson of lessons) {
    const refs=lesson.occurrences.filter(o=>weeks.includes(o.week))
    if(!refs.length) continue
    refs.forEach(o=>entries.add(o.occurrenceId))
    words.add(fold(lesson.spelling))
    if(seen.has(lesson.meaningId)) continue
    seen.add(lesson.meaningId)
    if([lesson.zhTW,lesson.definition,lesson.spelling].every(validText) &&
      lesson.examples.length && lesson.examples.every(e=>validText(e.text)))
      groups.review.push({lesson,promptId:lesson.meaningId,kind:'review'})
    const used=new Set()
    for(const p of lesson.prompts) {
      if(used.has(p.kind)||!validPrompt(p,lesson)) continue
      if(p.kind==='picture' && !available(p.imageHash)) continue
      if(p.kind==='definition' && !lessons.some(l=>validText(l.spelling)&&!placeholder.test(l.spelling.trim())&&
        !p.answers.some(a=>fold(a)===fold(l.spelling)))) continue
      used.add(p.kind)
      groups[p.kind].push({...p,lesson})
    }
  }
  return {entries:entries.size,spellings:words.size,groups}
}
export function shuffle(items) {
  const a=[...items]
  for(let i=a.length-1;i>0;i--){
    const j=Math.floor(Math.random()*(i+1))
    ;[a[i],a[j]]=[a[j],a[i]]
  }
  return a
}
function outcome(p,answers,failures){
  if(failures[p.promptId]==='skipped') return 'skipped'
  const text=fold(answers[p.promptId]??'')
  if(!text) return 'blank'
  return p.answers.some(a=>fold(a)===text)?'correct':'wrong'
}
// Store the text seen in this attempt so later edits cannot change the review.
export function reviewRows(items,s){
  return items.map((q,index)=>{
    const {lesson,kind,promptId}=q
    const sentence=kind==='listening'?q.transcript:lesson.examples[0].text
    return {index,promptId,kind,status:outcome(q,s.answers,s.failures),
      word:lesson.spelling,translation:lesson.zhTW,answers:q.answers,answer:s.answers[promptId]??'',
      options:kind==='definition'?s.definitionOptions?.[index]:q.choices,
      prompt:kind==='definition'?q.clue:kind==='dictation'?speechText(q):sentence,
      imageHash:q.imageHash,sentence}
  })
}
export const mistakesOf=rows=>rows.filter(row=>row.status==='wrong'||row.status==='blank')
export function grade(items,answers,failures) {
  let matched=0,graded=0,unavailable=0,unanswered=0
  for(const p of items){
    const status=outcome(p,answers,failures)
    if(status==='skipped'){unavailable++;continue}
    graded++
    if(status==='blank') unanswered++
    if(status==='correct') matched++
  }
  return {matched,graded,unavailable,unanswered,label:graded?matched+'/'+graded:'No score'}
}
