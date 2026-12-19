const accents=[
  {lang:'en-US',label:'美式',pitch:1,rate:0.9},
  {lang:'en-GB',label:'英式',pitch:1.15,rate:0.85},
  {lang:'en-AU',label:'澳式',pitch:0.9,rate:0.95}
]
const locale=v=>v.lang.toLowerCase().replaceAll('_','-')
export function chooseVoice(voices,random=Math.random){
  const english=voices.filter(v=>v.localService!==false && /^en(-|$)/.test(locale(v)))
  const choices=accents.map(a=>({...a,voice:english.find(v=>locale(v)===a.lang.toLowerCase())}))
    .filter(a=>a.voice)
  if(choices.length) return choices[Math.floor(random()*choices.length)]
  if(english.length) return {voice:english[0],label:'系統英文',pitch:1,rate:0.9}
  // Some browsers populate the voice list only after the first utterance.
  if(!voices.length) return {...accents[Math.floor(random()*accents.length)],label:'系統英文'}
}

export function player(read, synth=globalThis.speechSynthesis, Utterance=globalThis.SpeechSynthesisUtterance) {
  let generation=0, utterance, url
  synth?.getVoices()
  function stop(){
    generation++
    if(utterance){
      utterance=null
      synth.cancel()
    }
    if(url) URL.revokeObjectURL(url)
    url=null
  }
  async function show(value,{image,speed=1,manual=false,onError,onVoice,onEnd}={}) {
    stop()
    const ticket=generation
    try {
      if(!image){
        const accent=synth && chooseVoice(synth.getVoices())
        if(!accent||!Utterance) return 'failed'
        const u=new Utterance(value)
        utterance=u
        if(accent.voice) u.voice=accent.voice
        u.lang=accent.voice?.lang??accent.lang
        u.rate=accent.rate*speed
        u.pitch=accent.pitch
        u.onstart=()=>{if(ticket===generation) onVoice?.(accent.label)}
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
  return {stop,show}
}
