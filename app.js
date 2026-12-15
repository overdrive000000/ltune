'use strict';
const $=id=>document.getElementById(id), names=['C','C♯','D','E♭','E','F','F♯','G','A♭','A','B♭','B'];
const builtins=[['E Standard',[40,45,50,55,59,64]],['Drop D',[38,45,50,55,59,64]],['D Standard',[38,43,48,53,57,62]],['Drop C',[36,43,48,53,57,62]],['C Standard',[36,41,46,51,55,60]],['Drop B',[35,42,47,52,56,61]],['B Standard',[35,40,45,50,54,59]],['Drop A',[33,40,45,50,54,59]],['E♭ Standard',[39,44,49,54,58,63]],['C♯ Standard',[37,42,47,52,56,61]],['Drop C♯',[37,44,49,54,58,63]],['Open D',[38,45,50,54,57,62]],['Open G',[38,43,50,55,59,62]],['Open E',[40,47,52,56,59,64]],['Open C',[36,43,48,55,60,64]],['Open A',[40,45,52,57,61,64]],['DADGAD',[38,45,50,55,57,62]],['Double Drop D',[38,45,50,55,59,62]],['New Standard',[36,43,50,57,64,67]]];
const validCustom=x=>Array.isArray(x)&&x.length<=100&&x.every(p=>Array.isArray(p)&&typeof p[0]==='string'&&p[0].trim().length>0&&p[0].length<=40&&Array.isArray(p[1])&&p[1].length===6&&p[1].every(n=>Number.isInteger(n)&&n>=28&&n<=76));
let saved={};try{saved=JSON.parse(localStorage.getItem('ltune-v1')||'{}')||{}}catch{}let custom=validCustom(saved.custom)?saved.custom:[], appearance=['system','light','dark'].includes(saved.appearance)?saved.appearance:'system', presetIndex=0, selected=0, auto=true, done=new Set(), ctx, stream, analyser, frame=0, running=false, pending=false, refOsc=null, muteUntil=0, history=[], lastValid=0, stableSince=0, lastIndex=-1;
const A4=440;
const hz=n=>A4*2**((n-69)/12), noteName=n=>names[n%12], full=n=>noteName(n)+ (Math.floor(n/12)-1), all=()=>builtins.concat(custom), tuning=()=>all()[presetIndex][1];
function store(){try{localStorage.setItem('ltune-v1',JSON.stringify({custom,appearance,presetIndex}))}catch{}}
function theme(){document.body.classList.toggle('light',appearance==='light'||(appearance==='system'&&matchMedia('(prefers-color-scheme:light)').matches));$('appearance').value=appearance;document.querySelector('meta[name=theme-color]').content=document.body.classList.contains('light')?'#f5f5f7':'#0c0d10'}
function presets(){let p=$('preset');p.replaceChildren();all().forEach(([name,notes],i)=>{let o=new Option(name,i);p.add(o)});p.value=presetIndex; $('presetName').textContent=all()[presetIndex][0];$('presetNotes').textContent=tuning().map(noteName).join(' ')}
function strings(){let s=$('strings');s.replaceChildren();tuning().forEach((n,i)=>{let b=document.createElement('button');b.innerHTML=`<small>${6-i}. tel</small>${noteName(n)}`;b.setAttribute('aria-label',`${6-i}. tel ${full(n)}`);b.onclick=()=>{auto=false;selected=i;resetPitch();idle(micStatus());updateStrings()};s.append(b)});updateStrings()}
function updateStrings(){[...$('strings').children].forEach((b,i)=>{b.classList.toggle('selected',i===selected);b.classList.toggle('done',done.has(i));b.setAttribute('aria-pressed',i===selected)});$('auto').setAttribute('aria-pressed',auto);$('auto').textContent=auto?'Otomatik':'Manuel'}
function resetPitch(){history=[];stableSince=0;lastIndex=-1;lastValid=0}
function idle(msg){angle=goal=0;let n=tuning()[selected];$('note').innerHTML=noteName(n)+'<sub>'+ (Math.floor(n/12)-1)+'</sub>';$('freq').textContent='Hedef '+hz(n).toFixed(2)+' Hz';$('cent').textContent='— cent';$('cent').style.color='var(--muted)';$('status').textContent=msg;$('needle').setAttribute('opacity','.22');$('needle').setAttribute('transform','rotate(0 170 174)')}
function changePreset(i){presetIndex=i;selected=0;done.clear();resetPitch();presets();strings();idle(micStatus());store()}
for(let i=0;i<=50;i++){let a=Math.PI-i*Math.PI/50,r=i%5===0?143:151;let l=document.createElementNS('http://www.w3.org/2000/svg','line');for(let [k,v] of Object.entries({x1:170+158*Math.cos(a),y1:174-158*Math.sin(a),x2:170+r*Math.cos(a),y2:174-r*Math.sin(a),stroke:'var(--muted)','stroke-opacity':i%5===0?.85:.45,'stroke-width':i%5===0?2:1}))l.setAttribute(k,v);$('ticks').append(l)}
// Average samples before decimation to keep the analysis cost low on phones.
const ANALYSIS_SECONDS=.16;
const samples=new Float32Array(6144), diff=new Float64Array(2048);
function yin(buf,sr){
  const step=Math.max(1,Math.floor(sr/18000)), rate=sr/step;
  const count=Math.min(samples.length,Math.floor(buf.length/step),Math.round(rate*ANALYSIS_SECONDS));
  let sum=0,power=0;
  for(let i=0,j=buf.length-count*step;i<count;i++){
    let x=0;
    for(let k=0;k<step;k++)x+=buf[j++];
    x/=step;
    samples[i]=x;sum+=x;power+=x*x;
  }
  if(power/count-(sum/count)**2<.0008**2)return null;
  // Keep the initial estimate responsive. Use older samples only for refinement.
  const recent=Math.min(count,Math.round(rate*.08));
  const max=Math.min(Math.ceil(rate/32),Math.floor(recent/2)-1), width=recent-max;

  for(let lag=1;lag<=max;lag++){
    let error=0;
    for(let i=count-recent;i<count-max;i++){
      const e=samples[i]-samples[i+lag];
      error+=e*e;
    }
    diff[lag]=error;

  }
  // YIN threshold. Refine on the unnormalized difference to avoid pitch bias.
  let cumulative=0,period=0,quality=Infinity;
  for(let lag=1;lag<max;lag++){
    cumulative+=diff[lag];
    if(lag<rate/1200||diff[lag]>diff[lag-1]||diff[lag]>=diff[lag+1])continue;
    const slope=diff[lag+1]-diff[lag-1];
    const curvature=diff[lag+1]+diff[lag-1]-2*diff[lag];
    const score=(diff[lag]-slope*slope/(8*curvature))*lag/cumulative;
    if(!(score<.15))continue;
    if(period){
      // A loud second or third harmonic can produce an earlier shallow minimum.
      const multiple=lag/period<1.75 ? 1.5 : Math.round(lag/period);
      if(multiple>4)break;
      if(Math.abs(lag-multiple*period)>multiple+lag*.025||
         quality-score<.012||score>quality*.45)continue;
    }
    period=lag;quality=score;
  }
  if(!period)return null;
  const a=diff[period-1],b=diff[period],c=diff[period+1];
  const coarse=rate/(period+.5*(a-c)/(a+c-2*b));
  // Limit the phase baseline for high strings and when a new note starts.
  const length=Math.min(count,Math.round(rate*Math.max(.08,Math.min(.16,26/coarse))));
  if(length*coarse/rate<10)return coarse;
  if(length<count)samples.copyWithin(0,count-length,count);
  return fundamental(coarse,rate,length,power/count);
}

// Measure phase drift at the fundamental across overlapping Hann windows.
// Stretched upper partials can bias the period even when the string is in tune.
function fundamental(coarse,rate,count,meanSquare){
  const shift=Math.floor(count/3),width=count-shift;
  const omega=2*Math.PI*coarse/rate;
  const cos=Math.cos(omega),sin=Math.sin(omega);
  let x=1,y=0,ar=0,ai=0,br=0,bi=0;
  for(let i=0;i<width;i++){
    const w=.5-.5*Math.cos(2*Math.PI*i/(width-1));
    const a=w*samples[i],b=w*samples[i+shift];
    ar+=a*x;ai-=a*y;br+=b*x;bi-=b*y;
    const next=x*cos-y*sin;
    y=y*cos+x*sin;x=next;
  }
  const minPower=meanSquare*width*width*.001;
  const strength=Math.min(ar*ar+ai*ai,br*br+bi*bi)/minPower;
  if(strength<.05)return coarse;
  // With a weak fundamental, require consistent phase drift in both halves.
  // A different microphone response can otherwise switch us to the sharper overtones.
  if(strength<1){
    const half=Math.floor(shift/2);
    let mr=0,mi=0;
    x=1;y=0;
    for(let i=0;i<width;i++){
      const v=samples[i+half]*(.5-.5*Math.cos(2*Math.PI*i/(width-1)));
      mr+=v*x;mi-=v*y;
      const next=x*cos-y*sin;
      y=y*cos+x*sin;x=next;
    }
    if(mr*mr+mi*mi<minPower*.05)return coarse;
    const first=Math.atan2(mi*ar-mr*ai,mr*ar+mi*ai)-omega*half;
    const last=Math.atan2(bi*mr-br*mi,br*mr+bi*mi)-omega*(shift-half);
    const wrap=v=>Math.atan2(Math.sin(v),Math.cos(v));
    const delta=Math.abs(wrap(first)/half-wrap(last)/(shift-half))/omega;
    if(delta>.003)return coarse;
  }
  const phase=Math.atan2(bi*ar-br*ai,br*ar+bi*ai)-omega*shift;
  const drift=Math.atan2(Math.sin(phase),Math.cos(phase));
  const refined=coarse+drift*rate/(2*Math.PI*shift);
  return Math.abs(1200*Math.log2(refined/coarse))<40?refined:coarse;
}
// A weak lower tone can take over the period estimate as a string decays.
// Verify the old pitch independently, without snapping to the target note.
function trackPitch(f,buf,sr,previous){
  if(!previous||!f||Math.abs(1200*Math.log2(2*f/previous))>60)return f;
  const step=Math.max(1,Math.floor(sr/12000)),rate=sr/step;
  const length=Math.min(Math.floor(buf.length/step),Math.round(.16*rate));
  let power=0;
  for(let i=0,j=buf.length-length*step;i<length;i++,j+=step){
    samples[i]=buf[j];
    power+=samples[i]*samples[i];
  }
  function energy(freq){
    const omega=2*Math.PI*freq/rate,c=Math.cos(omega),s=Math.sin(omega);
    let x=1,y=0,re=0,im=0;
    for(let i=0;i<length;i++){
      const v=samples[i]*(.5-.5*Math.cos(2*Math.PI*i/(length-1)));
      re+=v*x;im+=v*y;
      const next=x*c-y*s;
      y=y*c+x*s;x=next;
    }
    return re*re+im*im;
  }
  const low=energy(f),high=energy(f*2);
  if(low>high)return f;
  if(high<low*2||high<.015*power*length)return null;
  return fundamental(2*f,rate,length,power/length);
}
function drawWave(buf){let c=$('wave'),w=c.clientWidth,h=c.clientHeight,dpr=Math.min(devicePixelRatio||1,2);if(c.width!==Math.round(w*dpr)||c.height!==Math.round(h*dpr)){c.width=Math.round(w*dpr);c.height=Math.round(h*dpr)}let g=c.getContext('2d');g.clearRect(0,0,c.width,c.height);g.strokeStyle=getComputedStyle(document.body).getPropertyValue('--accent').trim();g.lineWidth=2*dpr;g.lineCap='round';for(let i=0;i<48;i++){let amp=0;if(buf){let start=Math.floor(i*buf.length/48),end=Math.floor((i+1)*buf.length/48);for(let j=start;j<end;j++)amp+=buf[j]**2;amp=Math.sqrt(amp/(end-start))}let x=(i+.5)*c.width/48,y=Math.max(dpr,Math.min(c.height*.42,amp*c.height*18));g.globalAlpha=.25+ .75*Math.sin(Math.PI*(i+.5)/48);g.beginPath();g.moveTo(x,c.height/2-y);g.lineTo(x,c.height/2+y);g.stroke()}}
let lastAnalysis=0,lastFrame=0,angle=0,goal=0;
function loop(t){
  if(!running)return;
  frame=requestAnimationFrame(loop);
  const dt=Math.min(40,t-lastFrame);
  lastFrame=t;
  if(ctx.state==='running'&&t-lastAnalysis>=30){
    lastAnalysis=t;
    analyze(t);
  }
  if(angle!==goal){
    angle+=(goal-angle)*(1-Math.exp(-dt/55));
    if(Math.abs(goal-angle)<.01)angle=goal;
    $('needle').setAttribute('transform','rotate('+angle+' 170 174)');
  }
}
function analyze(t){
  if(stream.getAudioTracks()[0]?.muted){
    if(t-lastSignal>2200&&!noInput){
      noInput=true;
      resetPitch();
      idle('Mikrofon kesildi · göstergeye dokun');
      drawWave(null);
    }
    return;
  }
  analyser.getFloatTimeDomainData(buffer);
  drawWave(buffer);
  let peak=0;
  for(let i=0;i<buffer.length;i++)peak=Math.max(peak,Math.abs(buffer[i]));
  if(peak>.00001){
    lastSignal=t;
    if(noInput){noInput=false;idle(micStatus())}
  }else if(t-lastSignal>2200){
    if(!recovered){
      recovered=true;
      reconnect();
      return;
    }
    if(!noInput){noInput=true;resetPitch();idle('Ses gelmiyor · göstergeye dokun')}
    return;
  }
  if(performance.now()<muteUntil){resetPitch();idle('Referans ses çalınıyor');return}
  let f=yin(buffer,ctx.sampleRate);
  const previous=history.length>=2&&t-lastValid<220?history[history.length-1]:0;
  f=trackPitch(f,buffer,ctx.sampleRate,previous);
  const targets=tuning();
  const outside=f&&!(auto?targets:[targets[selected]]).some(n=>Math.abs(1200*Math.log2(f/hz(n)))<=400);
  if(outside){
    stableSince=0;
    if(!lastValid||t-lastValid>250){
      resetPitch();
      if($('status').textContent!=='Teli tekrar çal')idle('Teli tekrar çal');
    }
    return;
  }
  if(!f||!Number.isFinite(f)){stableSince=0;if(lastValid&&t-lastValid>300){resetPitch();idle('Teli çal')}
  if(!lastValid&&peak>.002&&$('status').textContent!=='Ses var · tek tel çal')$('status').textContent='Ses var · tek tel çal';
  return}
  if(t-lastValid>220)history=[];
  lastValid=t;history.push(f);if(history.length>3)history.shift();f=[...history].sort((a,b)=>a-b)[Math.floor(history.length/2)];let distances=tuning().map(n=>1200*Math.log2(f/hz(n)));if(auto){let i=distances.reduce((best,v,i)=>Math.abs(v)<Math.abs(distances[best])?i:best,0);if(i!==selected){selected=i;updateStrings()}}let cents=distances[selected], target=tuning()[selected], actual=Math.max(0,Math.min(127,Math.round(69+12*Math.log2(f/A4))));let ok=Math.abs(cents)<=3;let color=ok?'var(--green)':'#e6a557';$('note').innerHTML=noteName(actual)+'<sub>'+ (Math.floor(actual/12)-1)+'</sub>';$('freq').textContent=f.toFixed(2)+' Hz';$('cent').textContent=(Math.abs(cents)<.5?'0':(cents>0?'+':'')+Math.round(cents))+' cent';$('cent').style.color=color;$('needle').setAttribute('opacity','1');goal=Math.max(-50,Math.min(50,cents))*1.8;$('needle').firstElementChild.setAttribute('stroke',color);$('status').textContent=ok?'✓ Akort doğru':cents<0?'Pes · teli sık':'Tiz · teli gevşet';if(ok){if(lastIndex!==selected||!stableSince){lastIndex=selected;stableSince=t}if(t-stableSince>350&&!done.has(selected)){done.add(selected);updateStrings()}}else {stableSince=0;if(Math.abs(cents)>5&&done.delete(selected))updateStrings()}}
let buffer;
async function audio(){if(!ctx||ctx.state==='closed')ctx=new (window.AudioContext||window.webkitAudioContext)();if(ctx.state==='suspended'||ctx.state==='interrupted')await ctx.resume();return ctx}

let recovered=false,source,silent,blocked=false,noInput=false,lastSignal=0;
async function autoListen(){
  if(document.hidden||pending||running||blocked)return;
  try{
    const permission=await navigator.permissions.query({name:'microphone'});
    if(permission.state==='granted')start();
    else if(permission.state==='denied'&&!running&&!pending){
      blocked=true;
      idle('Site ayarlarından mikrofon izni ver');
    }
  }catch{} // If permission cannot be checked, wait for an explicit tap.
}
function activate(){
  if(document.hidden||pending)return;
  if(blocked){idle('Site ayarlarından mikrofon izni ver ve yenile');return}
  if(running&&ctx.state!=='running'&&!stream.getAudioTracks()[0]?.muted){wake();return}
  const retry=noInput||stream?.getAudioTracks()[0]?.muted;
  if(retry){
    stop();
    if(ctx){ctx.close().catch(()=>{});ctx=null}
  }
  // Unlock audio within the gesture, before the first asynchronous permission check.
  audio().catch(()=>idle(micStatus()));
  if(!running)start(retry);
}
function micStatus(){
  if(!running)return blocked?'Mikrofon kullanılamıyor':'Dinlemek için göstergeye dokun';
  return ctx.state==='running'?'Teli çal':'Dinlemek için göstergeye dokun';
}
function wake(){
  if(document.hidden||blocked)return;
  if(!running)return;
  if(ctx&&ctx.state!=='running')audio().catch(()=>idle(micStatus()));
}
async function start(defaultInput=false){
  if(pending||running||document.hidden||blocked)return;
  pending=true;
  $('error').textContent='';
  idle('Mikrofon izni bekleniyor');
  try{
    if(!navigator.mediaDevices?.getUserMedia)throw Error('Mikrofon için HTTPS bağlantısı gerekir.');
    // Request capture before waiting for a user-gesture-gated AudioContext.
    const capture=await navigator.mediaDevices.getUserMedia({audio:defaultInput?true:{
      echoCancellation:false,noiseSuppression:false,autoGainControl:false,channelCount:1
    }});
    if(document.hidden){capture.getTracks().forEach(track=>track.stop());return}
    stream=capture;
    recovered=false;
    connectInput();
  }catch(e){
    blocked=e.name==='NotAllowedError'||!navigator.mediaDevices?.getUserMedia;
    stop();
    if(!blocked)idle('Tekrar denemek için göstergeye dokun');
    $('error').textContent=e.name==='NotAllowedError'?
      'Tarayıcı ayarlarından mikrofon izni verip sayfayı yenile.':e.message||'Mikrofon açılamadı.';
  }finally{pending=false}
}
function connectInput(){
    if(!ctx||ctx.state==='closed')ctx=new (window.AudioContext||window.webkitAudioContext)();
    analyser=ctx.createAnalyser();
    analyser.fftSize=Math.min(32768,2**Math.ceil(Math.log2(ctx.sampleRate*ANALYSIS_SECONDS)));
    buffer=new Float32Array(analyser.fftSize);
    source=ctx.createMediaStreamSource(stream);
    silent=ctx.createGain();
    silent.gain.value=0;
    source.connect(analyser);
    analyser.connect(silent);
    silent.connect(ctx.destination);
    noInput=false;lastSignal=performance.now();
    running=true;
    resetPitch();
    ctx.onstatechange=()=>{
      if(!running)return;
      resetPitch();
      idle(micStatus());
      if(ctx.state==='interrupted'&&!document.hidden)ctx.resume().catch(()=>{});
    };
    idle(micStatus());
    if(ctx.state!=='running')ctx.resume().catch(()=>idle(micStatus()));
    frame=requestAnimationFrame(loop);
    for(const track of stream.getAudioTracks()){
      track.onended=()=>{stop();idle('Tekrar dinlemek için göstergeye dokun')};
      track.onmute=()=>{resetPitch();idle('Mikrofon kesildi · göstergeye dokun')};
      track.onunmute=()=>{lastSignal=performance.now();noInput=false;wake();idle(micStatus())};
    }
}
function disconnectAudio(){
  cancelAnimationFrame(frame);
  if(ctx)ctx.onstatechange=null;
  for(const node of [source,analyser,silent])node?.disconnect();
  source=analyser=silent=null;
}
function reconnect(){
  // Keep the live track. Rebuilding Web Audio does not request capture again.
  disconnectAudio();
  if(ctx)ctx.close().catch(()=>{});
  ctx=null;
  try{connectInput()}catch{stop();idle('Yeniden denemek için göstergeye dokun')}
}
function stop(){
  running=false;noInput=false;
  disconnectAudio();
  if(navigator.standalone&&ctx){
    ctx.close().catch(()=>{});
    ctx=null;
    refOsc=null;muteUntil=0;
    $('tone').textContent='♪ Referans ses';
  }
  if(stream)for(const track of stream.getTracks()){
    track.onended=track.onmute=track.onunmute=null;
    track.stop();
  }
  stream=null;
  resetPitch();
  idle(micStatus());
  drawWave(null);
}
$('tone').onclick=async()=>{try{await audio();if(refOsc){try{refOsc.stop()}catch{}refOsc=null;muteUntil=performance.now()+250;$('tone').textContent='♪ Referans ses';return}let o=ctx.createOscillator(),g=ctx.createGain();o.type='triangle';o.frequency.value=hz(tuning()[selected]);let now=ctx.currentTime;g.gain.setValueAtTime(0,now);g.gain.linearRampToValueAtTime(.12,now+.05);g.gain.setValueAtTime(.12,now+1.2);g.gain.linearRampToValueAtTime(0,now+1.6);o.connect(g).connect(ctx.destination);refOsc=o;muteUntil=performance.now()+1850;$('tone').textContent='■ Sesi durdur';o.start();o.stop(now+1.65);o.onended=()=>{if(refOsc===o){refOsc=null;$('tone').textContent='♪ Referans ses'}o.disconnect();g.disconnect()}}catch(e){$('error').textContent='Referans ses başlatılamadı.'}};
$('preset').onchange=e=>changePreset(+e.target.value);$('auto').onclick=()=>{auto=!auto;resetPitch();updateStrings()};$('theme').onclick=()=>{appearance=document.body.classList.contains('light')?'dark':'light';theme();store()};$('appearance').onchange=e=>{appearance=e.target.value;theme();store()};matchMedia('(prefers-color-scheme:light)').addEventListener('change',theme);
$('settings').onclick=()=>{$('customMsg').textContent='';$('customNotes').replaceChildren();tuning().forEach((n,i)=>{let s=document.createElement('select');s.setAttribute('aria-label',`${6-i}. tel`);for(let k=28;k<=76;k++)s.add(new Option(full(k),k));s.value=n;$('customNotes').append(s)});$('dialog').showModal()};$('close').onclick=()=>$('dialog').close();$('saveCustom').onclick=()=>{let name=$('customName').value.trim();if(!name||custom.length>=100){$('customMsg').textContent='Bir ad gir veya özel akort sınırını kontrol et.';return}custom.push([name,[...$('customNotes').children].map(s=>+s.value)]);changePreset(all().length-1);$('customName').value='';$('dialog').close()};$('export').onclick=()=>{let u=URL.createObjectURL(new Blob([JSON.stringify({version:1,custom,appearance,presetIndex},null,2)],{type:'application/json'}));let a=document.createElement('a');a.href=u;a.download='Ltune-yedek.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)};$('import').onclick=()=>$('file').click();$('file').onchange=async e=>{try{let f=e.target.files[0];if(!f)return;if(f.size>100000)throw Error();let v=JSON.parse(await f.text());if(!validCustom(v.custom))throw Error();custom=v.custom;if(['system','dark','light'].includes(v.appearance))appearance=v.appearance;theme();changePreset(Number.isInteger(v.presetIndex)&&all()[v.presetIndex]?v.presetIndex:0);$('customMsg').textContent='Yedek yüklendi.'}catch{$('customMsg').textContent='Geçersiz yedek dosyası.'}finally{e.target.value=''}};

document.addEventListener('visibilitychange',()=>document.hidden?stop():autoListen());
window.addEventListener('pagehide',stop);
window.addEventListener('pageshow',autoListen);
const gauge=document.querySelector('.gauge');
gauge.addEventListener('click',activate);
gauge.addEventListener('keydown',e=>{
  if(e.key==='Enter'||e.key===' '){e.preventDefault();activate()}
});
document.addEventListener('click',wake,true);
presetIndex=Number.isInteger(saved.presetIndex)&&all()[saved.presetIndex]?saved.presetIndex:0;theme();changePreset(presetIndex);drawWave(null);if('serviceWorker'in navigator&&location.protocol.startsWith('http'))navigator.serviceWorker.register('./sw.js').catch(console.warn);

autoListen();
