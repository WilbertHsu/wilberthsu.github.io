const accents=new Map([['en-us','美式'],['en-gb','英式'],['en-au','澳式']])
export const locale=v=>v.lang.toLowerCase().replaceAll('_','-')
export const voiceId=v=>locale(v)+'|'+(v.voiceURI||v.name)
export const voiceLabel=v=>accents.get(locale(v))??v.lang
// Voice names are device-specific. Only prefer quality tiers the device identifies.
function priority(v){
  const name=v.name+' '+v.voiceURI
  if(/premium|特級|頂級/i.test(name)) return 3
  if(/enhanced|增強|加強/i.test(name)) return 2
  return v.default?1:0
}
export function englishVoices(voices){
  return voices.filter(v=>v.localService!==false&&/^en(-|$)/.test(locale(v)))
    .sort((a,b)=>priority(b)-priority(a))
}
export function chooseVoice(voices,preference='auto',random=Math.random){
  const english=englishVoices(voices)
  const choices=Array.from(accents.keys(),lang=>english.find(v=>locale(v)===lang)).filter(Boolean)
  const selected=preference==='random'?choices[Math.floor(random()*choices.length)]:
    english.find(v=>voiceId(v)===preference)
  const voice=selected??choices[0]??english[0]
  if(voice) return {voice,label:voiceLabel(voice)}
  // Some browsers populate the voice list only after the first utterance.
  if(!voices.length) return {lang:'en-US',label:'系統英文'}
}

// Cache only the selected ID, never credentials or browser voice objects.
// Previews have no question, so each tap draws again.
export function questionPicker(random=Math.random){
  const selected=new WeakMap()
  let last
  return (choices,question)=>{
    if(!choices.length)return
    let choice=selected.get(question)
    if(!choices.includes(choice)){
      const pool=choices.length>1?choices.filter(v=>v!==last):choices
      choice=pool[Math.floor(random()*pool.length)]
      if(question)selected.set(question,choice)
    }
    last=choice
    return choice
  }
}

export function localVoiceIds(voices,accent){
  const local=englishVoices(voices)
  const matches=local.filter(v=>locale(v)===accent)
  return [...new Set((matches.length?matches:local).map(voiceId))]
}

function googleError(status,body){
  const reason=body?.error?.details?.find?.(item=>item.reason)?.reason
  if(reason==='SERVICE_DISABLED') return '請在金鑰所屬專案啟用 Cloud Text-to-Speech API。'
  if(reason==='BILLING_DISABLED') return '請確認 Google Cloud 帳單已啟用。'
  if(reason==='API_KEY_HTTP_REFERRER_BLOCKED') return '請檢查金鑰允許的網站來源。'
  if(status===429) return 'Google 語音已達用量或頻率限制。'
  if([400,401,403].includes(status)) return '請檢查 Google 金鑰及 API 限制。'
  return 'Google 語音暫時無法使用。'
}

export const usageWarning=700000,usageLimit=800000
const billingPeriod=new Intl.DateTimeFormat('en-US',{
  year:'numeric',month:'2-digit',timeZone:'America/Los_Angeles'
})
export function billingMonth(date){
  const parts=billingPeriod.formatToParts(date)
  return parts.find(p=>p.type==='year').value+'-'+parts.find(p=>p.type==='month').value
}

// Use a separate key in the existing IndexedDB metadata store. Read, check and
// reserve in one write transaction so simultaneous tabs cannot spend the same balance.
export function speechUsage(db,now=Date.now){
  return (text='',signal)=>db(['activation'],async tx=>{
    const month=billingMonth(now())
    const key='chirp-usage:'+month
    const saved=await tx.get('activation',key)
    const state=saved===undefined?{used:0,blocked:false}:saved
    if(!Number.isSafeInteger(state.used)||state.used<0||state.used>usageLimit||typeof state.blocked!=='boolean')
      throw Error('語音用量紀錄異常')
    let {used,blocked}=state
    blocked=blocked||used===usageLimit
    let allowed=false
    if(text&&!blocked&&!signal?.aborted){
      const total=used+Array.from(text).length
      allowed=total<=usageLimit
      if(allowed)used=total
      // If a whole sentence won't fit, leave the counter accurate and stop for this month.
      blocked=total>=usageLimit
      await tx.put('activation',key,{used,blocked})
    }
    return {month,used,blocked,allowed}
  },text?'readwrite':'readonly')
}

// Only audio lives in this page-scoped cache. A replay can start synchronously
// during a tap even if the browser blocked the first asynchronous play().
export function chirpClient(reserve,request=fetch,online=()=>globalThis.navigator?.onLine!==false){
  const clips=new Map()
  async function download(id,{key,lang,voice},text,signal){
    // Count before sending. An aborted or failed request may already have reached Google.
    const usage=await reserve(text,signal)
    if(signal.aborted)throw Error()
    if(!usage)return {error:'無法確認本月 Google 語音用量。'}
    if(!usage.allowed)return {error:'本月 Google 語音已暫停。'}
    const response=await request('https://texttospeech.googleapis.com/v1/text:synthesize',{
      method:'POST',credentials:'omit',redirect:'error',referrerPolicy:'strict-origin',cache:'no-store',signal,
      headers:{'Content-Type':'application/json','x-goog-api-key':key},
      body:JSON.stringify({input:{text},voice:{languageCode:lang,name:lang+'-Chirp3-HD-'+voice},
        audioConfig:{audioEncoding:'MP3'}})
    })
    const data=await response.json().catch(()=>null)
    if(!response.ok||!data?.audioContent)return {error:googleError(response.status,data)}
    const bytes=Uint8Array.from(atob(data.audioContent),c=>c.charCodeAt(0))
    if(signal.aborted||!bytes.length)throw Error()
    const blob=new Blob([bytes],{type:'audio/mpeg'})
    if(!usage.blocked)clips.set(id,blob)
    if(clips.size>48)clips.delete(clips.keys().next().value)
    return blob
  }
  return {
    clear:()=>clips.clear(),
    clip(options,text,signal){
      if(!options.key)return {error:'尚未填入 Google API 金鑰。'}
      if(!online())return {error:'目前離線。'}
      const id=JSON.stringify([options.lang,options.voice,text])
      return clips.get(id)??download(id,options,text,signal)
    }
  }
}

export function player(read, synth=globalThis.speechSynthesis, Utterance=globalThis.SpeechSynthesisUtterance,
  createAudio=()=>new Audio()) {
  let generation=0, utterance, url, audio, loading
  synth?.getVoices()
  function releaseAudio(){
    if(audio?.hasAttribute('src')){
      audio.onended=audio.onerror=null
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
    }
    if(url) URL.revokeObjectURL(url)
    url=null
  }
  function stop(){
    generation++
    loading?.controller.abort()
    loading=null
    if(utterance){
      utterance=null
      synth.cancel()
    }
    releaseAudio()
  }
  async function show(value,{image,speed=1,preference,google,manual=false,onError,onVoice,onEnd,onFallback,onLoading}={}) {
    if(!image&&google&&loading?.text===value&&loading.lang===google.lang&&loading.voice===google.voice){
      loading.speed=speed
      return 'cancelled'
    }
    stop()
    const ticket=generation
    try {
      if(!image){
        if(google){
          const controller=new AbortController()
          const job=loading={controller,text:value,lang:google.lang,voice:google.voice,speed}
          const timer=setTimeout(()=>controller.abort(),12000)
          let reason='Google 語音連線或播放失敗。'
          try{
            let result=google.clip(google,value,controller.signal)
            if(result instanceof Promise){onLoading?.();result=await result}
            if(ticket!==generation)return 'cancelled'
            loading=null
            speed=job.speed
            if(result.error)reason=result.error
            else{
              audio??=createAudio()
              url=URL.createObjectURL(result)
              audio.src=url
              audio.playbackRate=speed
              await audio.play()
              if(ticket!==generation)return 'cancelled'
              audio.onended=()=>{if(ticket===generation){releaseAudio();onEnd?.()}}
              audio.onerror=async()=>{
                if(ticket!==generation)return
                onFallback?.('Google 語音播放中斷。')
                const status=await show(value,{speed,preference,manual,onError,onVoice,onEnd})
                if(status==='failed'||status==='play')onError?.(status)
              }
              onVoice?.('Google · '+accents.get(google.lang.toLowerCase()),google.voice)
              return 'ok'
            }
          }catch(e){
            if(ticket!==generation)return 'cancelled'
            releaseAudio()
            if(e.name==='NotAllowedError'&&!manual)return 'play'
            if(controller.signal.aborted)reason='Google 語音連線逾時。'
          }finally{
            clearTimeout(timer)
            if(loading===job)loading=null
          }
          onFallback?.(reason)
        }
        const accent=synth && chooseVoice(synth.getVoices(),preference)
        if(!accent||!Utterance) return 'failed'
        const u=new Utterance(value)
        utterance=u
        if(accent.voice) u.voice=accent.voice
        u.lang=accent.voice?.lang??accent.lang
        u.rate=speed
        u.pitch=1
        u.onstart=()=>{if(ticket===generation) onVoice?.(accent.label,accent.voice?.name)}
        u.onend=()=>{if(ticket===generation){utterance=null;onEnd?.()}}
        u.onerror=()=>{
          if(ticket!==generation) return
          utterance=null
          onError?.(manual?'failed':'play')
        }
        if(synth.paused) synth.resume()
        synth.speak(u)
        return 'ok'
      }
      const response=await read(value)
      if(!response?.ok || response.status!==200) throw Error('Missing file')
      const blob=await response.blob()
      if(ticket!==generation) return 'cancelled'
      url=URL.createObjectURL(blob)
      image.src=url
      await image.decode()
      return ticket===generation?'ok':'cancelled'
    } catch(e) {
      if(ticket!==generation) return 'cancelled'
      return !image && !manual?'play':'failed'
    }
  }
  return {stop,show,stopSpeech(){if(utterance||loading||audio?.hasAttribute('src')) stop()}}
}
