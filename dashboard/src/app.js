'use strict';
/* ---------- Settings ---------- */
// Do not edit these. Put your own values in config.js (copy config.example.js), which overrides them
const CONFIG={
  printerName:'3D printer', // shown when nothing is printing
  host:'klipper.local',     // printer address. Can also be given as ?host=1.2.3.4
  camera:'/webcam/?action=stream', // on the printer, or a full http:// address. Blank = look it up from Fluidd
  cameraStream:false,       // false = newest picture each time, so it never falls behind. true = smoother video, but it lags on slow Wi-Fi
  cameraReload:30,          // with cameraStream on, seconds between reloads. 0 = never
  bed:[220,220],            // mm
  filamentDiameter:1.75,    // mm, used for flow
  maxPreviewMB:80,
  density:1.24,             // g per cubic cm (PLA)
  // Prices for the cost figures. These are guesses: put your own in
  filamentPerKg:18,         // pounds
  electricityPerKwh:0.26,   // pounds
  averageWatts:120,         // what the printer draws on average while printing
  // Tent sensor. Its address, or '' if there isn't one. Use its IP address if the name does not work
  tent:'http://printer-tent.local/',
  tentTooHot:45,            // C. Hotter than this and PLA can soften before it reaches the nozzle
  tentTooHumid:50,          // %
  // Screens
  coolBed:40,               // bed temperature, in C, at which a print is ready to take off
  doneMinutes:60,           // how long the finished screen stays up
  replaySeconds:20,         // build-up replay on the finished screen
  spinSeconds:90,           // one full turn of the 3D model. 0 = still
  bigEvery:0,               // seconds between showing the camera or G-code full screen for a moment. 0 = never
  bigFor:10,                // seconds each one lasts
  weather:null              // or {lat:51.5,lon:-0.12,place:'London'}
};
Object.assign(CONFIG,window.FOH3D||{});
const qs=new URLSearchParams(location.search);
const HOST=qs.get('host')||CONFIG.host, BASE='http://'+HOST, CAM=qs.get('cam')||CONFIG.camera;
const $=i=>document.getElementById(i), set=(i,t)=>{const e=$(i);if(e.textContent!==t)e.textContent=t};
const getJ=async p=>{const r=await fetch(BASE+p);if(!r.ok)throw Error('HTTP '+r.status);return (await r.json()).result};
const pathEnc=f=>f.split('/').map(encodeURIComponent).join('/');

/* ---------- Printer connection (read-only) ---------- */
const S={}; let ws,rid=0,retry=1000,online=false,offMsg='Connecting to '+HOST,meta=null,metaFor=null,job=null,lastMsg=0;
const FSENSOR='filament_switch_sensor filament_sensor';
const OBJ={[FSENSOR]:null,webhooks:null,print_stats:null,virtual_sdcard:null,display_status:null,motion_report:null,gcode_move:null,extruder:null,heater_bed:null};
const merge=u=>{for(const k in u)S[k]=Object.assign(S[k]||{},u[k])};
function send(method,params){const id=++rid;ws.send(JSON.stringify({jsonrpc:'2.0',method,params,id}));return id}
let subId=0,perm='';
/* Explain a failed connection: preview window, browser permission, or printer off */
const framed=(()=>{try{return window.top!==window}catch(e){return true}})();
function why(){
  if(framed||!/^(file|http):$/.test(location.protocol))return'This preview cannot reach your printer. Download the file and open it in your browser';
  if(perm==='denied')return'The browser is blocking local network access. Allow it in the site settings, left of the address, then reload';
  if(perm==='prompt'&&ws&&ws.readyState===0)return'Waiting for permission. If the browser asks about devices on your local network, choose Allow';
  return'No answer from '+HOST+', retrying'}
(async()=>{for(const name of['local-network','local-network-access'])try{const q=await navigator.permissions.query({name});perm=q.state;q.onchange=()=>{perm=q.state};break}catch(e){}})();
function connect(){
  try{ws=new WebSocket('ws://'+HOST+'/websocket')}catch(e){offMsg=why();dirty=true;setTimeout(connect,5000);return}
  const me=ws;setTimeout(()=>{if(ws===me&&me.readyState===0){offMsg=why();dirty=true}},6000);
  ws.onopen=()=>{retry=1000;lastMsg=Date.now();subId=send('printer.objects.subscribe',{objects:OBJ});loadTemps()};
  ws.onmessage=e=>{lastMsg=Date.now();const m=JSON.parse(e.data);
    if(m.id===subId){
      if(m.result){merge(m.result.status);online=true}
      else{online=false;offMsg='Klipper is not ready';setTimeout(()=>{if(ws===me&&me.readyState===1)subId=send('printer.objects.subscribe',{objects:OBJ})},4000)}
    }else if(m.method==='notify_status_update')merge(m.params[0]);
    else if(m.method==='notify_klippy_ready')subId=send('printer.objects.subscribe',{objects:OBJ});
    else if(m.method==='notify_klippy_disconnected'||m.method==='notify_klippy_shutdown'){online=false;offMsg='Klipper has stopped'}
    dirty=true};
  ws.onclose=()=>{if(ws!==me)return;online=false;offMsg=why();dirty=true;setTimeout(connect,retry);retry=Math.min(retry*1.7,15000)};
}
setInterval(()=>{ // half-open sockets: ping, then give up
  if(ws&&ws.readyState===1){const q=Date.now()-lastMsg;if(q>15000){const w=ws;ws=null;try{w.close()}catch(e){}online=false;offMsg='No connection to '+HOST+', retrying';dirty=true;connect()}
    else if(q>5000)send('server.info',{})}},3000);

/* ---------- Formatting ---------- */
const dur=s=>{if(s==null||!isFinite(s))return'--';s=Math.max(0,Math.floor(s));const h=s/3600|0,m=(s%3600)/60|0;return(h?h+'h ':'')+m+'m '+(s%60)+'s'};
const clock=d=>{const t=d.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'});return d.toDateString()===new Date().toDateString()?t:d.toLocaleDateString('en-GB',{weekday:'short'})+' '+t};
const STATES={printing:'Printing',paused:'Paused',complete:'Finished',cancelled:'Cancelled',error:'Printer error',standby:'Idle'};

/* ---------- Per-job data ---------- */
async function loadJob(fn){
  metaFor=fn;meta=null;job=null;buildBar();$('ask').hidden=true;$('thumb').hidden=true;
  if(!fn){gcMsg('No file loaded');return}
  gcMsg('Loading G-code');
  try{
    let m=null;try{m=await getJ('/server/files/metadata?filename='+encodeURIComponent(fn))}catch(e){}
    if(metaFor!==fn)return;meta=m;
    const th=(m&&m.thumbnails||[]).slice().sort((a,b)=>b.width-a.width)[0];
    if(th){const dir=fn.includes('/')?fn.slice(0,fn.lastIndexOf('/')+1):'';$('thumb').src=BASE+'/server/files/gcodes/'+pathEnc(dir+th.relative_path);$('thumb').onload=()=>$('thumb').hidden=false}
    if(m&&m.size>CONFIG.maxPreviewMB*1048576){gcMsg('This file is too large to preview');return}
    const key=[fn,m&&m.size,m&&m.modified].join('|');let buf=await cache(key);
    if(!buf){
      // Moonraker does not let other pages read files, so go through serve.py when it is running
      const served=location.protocol==='http:';
      try{const r=await fetch(served?'/gcode/'+pathEnc(fn):BASE+'/server/files/gcodes/'+pathEnc(fn));if(!r.ok)throw Error(r.status);buf=await r.arrayBuffer()}
      catch(e){if(metaFor!==fn)return;if(served)throw e;askFile(fn,m,key);return}
    }
    await useGcode(fn,buf);
  }catch(e){if(metaFor===fn){gcMsg('Could not load the G-code. Trying again shortly');setTimeout(()=>{if(metaFor===fn&&!job)loadJob(fn)},8000)}}
}
async function useGcode(fn,buf){
  const text=new TextDecoder('latin1').decode(buf); // 1 byte = 1 char, so indexes are file positions
  const j=await parse(text,()=>metaFor!==fn);if(!j||metaFor!==fn)return;
  job=j;gcMsg(j.n?'':'No printable moves in this file');buildBar();legend();rep0=Date.now();dirty=true;
}
/* Opened as a plain file: the G-code has to be handed over once, then it is remembered */
let asked=null;
function askFile(fn,m,key){
  asked={fn,m,key};gcMsg('');$('ask').hidden=false;$('dl').href=BASE+'/server/files/gcodes/'+pathEnc(fn);
  $('askMsg').textContent='The printer will not let this page read the G-code by itself. Run "Start FOH3D" to load every print automatically, or do it by hand for this one: download the file, then open it here.'}
async function giveFile(f){
  if(!f||!asked)return;const q=asked;
  if(q.m&&q.m.size&&f.size!==q.m.size){$('askMsg').textContent='That is not the exact file being printed. The printer changes files when they are uploaded, so use the copy from step 1, not the one from your slicer.';return}
  $('ask').hidden=true;gcMsg('Loading G-code');
  try{const buf=await f.arrayBuffer();if(metaFor!==q.fn)return;await useGcode(q.fn,buf);cache(q.key,buf)}
  catch(e){gcMsg('');$('ask').hidden=false;$('askMsg').textContent='That file could not be read. Try downloading it again.'}}
$('pick').onclick=()=>$('fileIn').click();
$('fileIn').onchange=e=>{giveFile(e.target.files[0]);e.target.value=''};
addEventListener('dragover',e=>e.preventDefault());
addEventListener('drop',e=>{e.preventDefault();giveFile(e.dataTransfer.files[0])});
/* Remembers the latest G-code file in this browser */
function cache(key,buf){return new Promise(done=>{try{
  const o=indexedDB.open('ender3',1);o.onupgradeneeded=()=>o.result.createObjectStore('g');o.onerror=()=>done(null);
  o.onsuccess=()=>{const db=o.result,t=db.transaction('g',buf?'readwrite':'readonly'),st=t.objectStore('g');let q;
    if(buf){st.clear();st.put(buf,key)}else q=st.get(key);
    t.oncomplete=()=>{db.close();done(q&&q.result||null)};t.onerror=t.onabort=()=>{db.close();done(null)}}
}catch(e){done(null)}})}
function gcMsg(t){$('gcMsg').textContent=t}

const typeOf=s=>/support/i.test(s)?4:/skirt|brim|prime|wipe/i.test(s)?5:/skin|surface|solid|bridge|ironing/i.test(s)?3:/outer|external/i.test(s)?0:/inner|perimeter|gap/i.test(s)?1:/fill/i.test(s)?2:5;
/* G-code parser: keeps extruding moves and their byte offset */
async function parse(t,stop){
  let cap=65536,n=0,X=new Float32Array(cap*4),P=new Float64Array(cap),K=new Uint8Array(cap),V=new Float32Array(cap),T=new Float64Array(cap+1),kind=5,typed=false,F=50,tm=0;
  const pauses=[];
  const layers=[],marked=/^;LAYER:\d/m.test(t);
  let x=0,y=0,z=0,e=0,abs=true,eabs=true,i=0,count=0,lastZ=null;
  const add=(a,b,c,d,pos)=>{if(n===cap){cap*=2;const A=new Float32Array(cap*4);A.set(X);X=A;const B=new Float64Array(cap);B.set(P);P=B;const k=new Uint8Array(cap);k.set(K);K=k;const v=new Float32Array(cap);v.set(V);V=v;const c=new Float64Array(cap+1);c.set(T);T=c}
    X[n*4]=a;X[n*4+1]=b;X[n*4+2]=c;X[n*4+3]=d;P[n]=pos;K[n]=kind;V[n]=F;tm+=Math.hypot(c-a,d-b)/F;n++;T[n]=tm};
  const newLayer=pos=>layers.push({s:n,e:n,z:null,pos});
  while(i<t.length){
    let nl=t.indexOf('\n',i);if(nl<0)nl=t.length;
    const c=t.charCodeAt(i);
    if(c===59){if(marked&&t.startsWith(';LAYER:',i))newLayer(i);
      else if(t.startsWith(';TYPE:',i)){typed=true;kind=typeOf(t.slice(i+6,nl))}}
    else if(c===80&&/^PAUSE\b/.test(t.slice(i,nl)))pauses.push({pos:i,t:tm,what:'Planned pause',layer:layers.length});
    else if(c===71||c===77){
      const raw=t.slice(i,nl),k=raw.indexOf(';'),l=k<0?raw:raw.slice(0,k),m=/^([GM]\d+)(?=\s|$)/.exec(l);
      if(m){const g=m[1];
        if(g==='G1'||g==='G0'||g==='G2'||g==='G3'){
          const a={},re=/([XYZEIJF])(-?\d*\.?\d+)/g;let w;while(w=re.exec(l))a[w[1]]=+w[2];
          const nx=a.X==null?x:abs?a.X:x+a.X,ny=a.Y==null?y:abs?a.Y:y+a.Y,nz=a.Z==null?z:abs?a.Z:z+a.Z;
          if(a.F>0)F=a.F/60;
          let de=0;if(a.E!=null){if(eabs){de=a.E-e;e=a.E}else de=a.E}
          const arc=g==='G2'||g==='G3';
          if(de>0&&(nx!==x||ny!==y||arc)){
            if(!marked&&(lastZ===null||nz>lastZ+.01)){newLayer(i);lastZ=nz}
            const L=layers[layers.length-1];
            if(L){if(L.z===null)L.z=nz;
              if(arc&&(a.I!=null||a.J!=null)){
                const cx=x+(a.I||0),cy=y+(a.J||0),r=Math.hypot(x-cx,y-cy);let a0=Math.atan2(y-cy,x-cx),a1=Math.atan2(ny-cy,nx-cx);
                if(g==='G3'){if(a1<=a0+1e-6)a1+=2*Math.PI}else if(a1>=a0-1e-6)a1-=2*Math.PI;
                const st=Math.max(2,Math.min(64,Math.ceil(Math.abs(a1-a0)*r)));let px=x,py=y;
                for(let q=1;q<=st;q++){const an=a0+(a1-a0)*q/st,qx=q===st?nx:cx+r*Math.cos(an),qy=q===st?ny:cy+r*Math.sin(an);add(px,py,qx,qy,i);px=qx;py=qy}
              }else add(x,y,nx,ny,i);
              L.e=n}
          }
          else tm+=Math.hypot(nx-x,ny-y,nz-z)/F;
          x=nx;y=ny;z=nz;
        }else if(g==='G90')abs=eabs=true;else if(g==='G91')abs=eabs=false;
        else if(g==='M82')eabs=true;else if(g==='M83')eabs=false;
        else if(g==='G92'){const w=/E(-?\d*\.?\d+)/.exec(l);if(w)e=+w[1]}
        else if(g==='G28'){x=y=z=0}
        else if(g==='M600')pauses.push({pos:i,t:tm,what:'Filament change',layer:layers.length});
        else if(g==='M0'||g==='M1'||g==='M25'||g==='M601'||g==='M226')pauses.push({pos:i,t:tm,what:'Planned pause',layer:layers.length});
        else if(g==='G4'){const w=/([PS])(\d*\.?\d+)/.exec(l);if(w)tm+=w[1]==='P'?w[2]/1000:+w[2]}
      }}
    i=nl+1;
    if(++count%60000===0){await new Promise(r=>setTimeout(r));if(stop())return null}
  }
  const ls=layers.filter(l=>l.e>l.s);let b=[1e9,1e9,-1e9,-1e9];
  for(let q=ls.length?ls[0].s:0;q<n;q++){const o=q*4;b[0]=Math.min(b[0],X[o],X[o+2]);b[1]=Math.min(b[1],X[o+1],X[o+3]);b[2]=Math.max(b[2],X[o],X[o+2]);b[3]=Math.max(b[3],X[o+1],X[o+3])}
  const D=new Float64Array(n+1);for(let q=0;q<n;q++){const o=q*4;D[q+1]=D[q]+Math.hypot(X[o+2]-X[o],X[o+3]-X[o+1])}
  if(!typed)K.fill(0,0,n); // no line types in the file: treat everything as visible
  let kinds=0;const vs=[];for(let q=ls.length?ls[0].s:0;q<n;q++){kinds|=1<<K[q];if(q%7===0)vs.push(V[q])}vs.sort((p,q)=>p-q);
  for(const l of ls){l.shell=l.walls=0;for(let q=l.s;q<l.e;q++){if(0b111001>>K[q]&1)l.shell++;if(0b010001>>K[q]&1)l.walls++}}
  return{X,P,D,K,V,T,tt:tm,pauses:ls.length?pauses.filter(q=>q.pos>ls[0].pos):[],kinds,vmax:Math.max(1,vs[vs.length*.98|0]||1),n,layers:ls,b,len:t.length,at:0,u:1,shown:null};
}
/* last segment starting before a file position */
function segAt(pos){let a=0,b=job.n;while(a<b){const m=(a+b)>>1;if(job.P[m]<pos)a=m+1;else b=m}return a}
/* Klipper reads the file a little ahead of the nozzle, so match recent moves to the real position */
function progressSeg(){
  const st=(S.print_stats||{}).state;if(st==='complete'){job.u=1;return job.n}
  const v=S.virtual_sdcard||{},end=segAt(v.file_position||0),lp=(S.motion_report||{}).live_position;
  if(!end||!lp){job.u=1;return end}
  let best=end,bd=.6,bu=1;const lo=Math.max(0,end-300);
  for(let i=end-1;i>=lo;i--){const o=i*4,X=job.X,dx=X[o+2]-X[o],dy=X[o+3]-X[o+1],l=dx*dx+dy*dy||1;
    const u=Math.max(0,Math.min(1,((lp[0]-X[o])*dx+(lp[1]-X[o+1])*dy)/l)),d=Math.hypot(lp[0]-X[o]-u*dx,lp[1]-X[o+1]-u*dy);
    if(d<bd-.05){bd=d;best=i+1;bu=u}}
  if(best<job.at&&job.at<=end){best=job.at;bu=job.u}
  job.u=bu;
  return job.at=best;
}
function layerOfSeg(s){const L=job.layers;let r=0;for(let i=0;i<L.length;i++)if(L[i].s<s)r=i;return r}

/* ---------- Header, figures ---------- */
function buildBar(){const b=$('bar');b.textContent='';
  const L=job&&job.layers.length>1&&job.layers.length<=150?job.layers:null;
  if(!L){const d=document.createElement('div');d.style.flex='1';b.append(d);return}
  const end=meta&&meta.gcode_end_byte||job.len;
  L.forEach((l,i)=>{const d=document.createElement('div');l.to=i+1<L.length?L[i+1].pos:end;d.style.flex=Math.max(1,l.to-l.pos)+' 1 0';d.title='Layer '+(i+1);b.append(d)})}
let dirty=true,lastRun=0;
const money=v=>'£'+v.toFixed(2);
const cost=(mm,s)=>{const g=Math.PI*(CONFIG.filamentDiameter/2)**2*mm/1000*CONFIG.density;return g/1000*CONFIG.filamentPerKg+s/3.6e6*CONFIG.averageWatts*CONFIG.electricityPerKwh};
const filText=f=>f>=1000?(f/1000).toFixed(2)+' m':f>=100?(f/10).toFixed(1)+' cm':f.toFixed(1)+' mm';
const nice=f=>f.split('/').pop().replace(/\.(gcode|gco|g)$/i,'').replace(/^CE3S1PRO_/,'');
const near=s=>s<60?Math.max(0,Math.round(s))+'s':s<600?(s/60|0)+'m '+(Math.round(s)%60)+'s':dur(s).replace(/ \d+s$/,'');

/* Which screen to show: printing, just finished, or idle */
let camLabel='Camera',done=null,last=null,wasActive=false,checked=false;
function setMode(m){if(document.body.dataset.mode===m)return;document.body.dataset.mode=m;bigOff();
  if(m==='idle')idleData();else stopLapse();if(m!=='done')$('still').hidden=true;set('camName',camLabel);set('gcName',m==='done'?'Build-up replay':'G-code');rep0=Date.now();dirty=true;thermals()}
async function lastJob(){const h=await getJ('/server/history/list?limit=1&order=desc');return h.jobs&&h.jobs[0]}
async function finishUp(sure){ // the Sonic Pad clears the job as soon as it ends, so ask its history how it went
  const mine=done={...last,end:Date.now(),show:sure||last.p>.97};if(mine.show)takeStill();dirty=true;
  for(let i=0;i<4;i++){await new Promise(r=>setTimeout(r,i?5000:2500));if(done!==mine)return;
    try{const j=await lastJob();if(!j||j.filename!==mine.fn||j.status==='in_progress')continue;
      if(j.status==='completed'){mine.dur=j.print_duration;mine.fil=j.filament_used;if(!mine.show){mine.show=true;takeStill()}}else done=null;
      dirty=true;return}catch(e){}}
  if(!mine.show)done=null;dirty=true}
async function checkRecent(){ // page opened just after a print ended
  try{const j=await lastJob();if(j&&j.status==='completed'&&!wasActive&&!done&&Date.now()/1000-j.end_time<CONFIG.doneMinutes*60){
    done={fn:j.filename,dur:j.print_duration,fil:j.filament_used,end:j.end_time*1000,show:true};dirty=true}}catch(e){}}
function takeStill(){const im=[...$('view').querySelectorAll('img')].find(i=>i.naturalWidth&&i.style.opacity!=='0'),c=$('still');if(!im)return;
  c.width=im.naturalWidth;c.height=im.naturalHeight;c.style.transform=im.style.transform;c.getContext('2d').drawImage(im,0,0);c.hidden=false}

function figures(){
  const ps=S.print_stats||{},sd=S.virtual_sdcard||{},mr=S.motion_report||{},st=ps.state||'standby';
  const active=st==='printing'||st==='paused',fn=ps.filename||'',t=ps.print_duration||0,fu=ps.filament_used||0;
  let p=0;const pos=sd.file_position||0;
  if(st==='complete')p=1;
  else if(meta&&meta.gcode_end_byte>meta.gcode_start_byte)p=(pos-meta.gcode_start_byte)/(meta.gcode_end_byte-meta.gcode_start_byte);
  else p=sd.progress||0;
  p=Math.max(0,Math.min(1,p));
  if(online){
    if(active){if(done){done=null}const again=t<lastRun-5;lastRun=t;wasActive=checked=true;
      if(fn!==metaFor||again)loadJob(fn);
      if(t>0)last={fn,dur:t,fil:fu,p}}
    else if(wasActive){wasActive=false;lastRun=0;if(last&&st!=='cancelled'&&st!=='error')finishUp(st==='complete')}
    else if(!checked){checked=true;checkRecent()}
    const bed=(S.heater_bed||{}).temperature;
    if(done&&done.show&&Date.now()-done.end>CONFIG.doneMinutes*60000&&!(bed>CONFIG.coolBed))done=null;
    if(!active){const want=st==='error'?fn:done?done.fn:'';if(want!==metaFor)loadJob(want)}
    setMode(active||st==='error'?'print':done&&done.show?'done':'idle');
  }
  const mode=document.body.dataset.mode;
  document.body.classList.toggle('stale',!online);
  $('state').dataset.s=online?st:'offline';
  let msg=online?(mode==='done'?'Finished':STATES[st]||st):offMsg;
  if(online&&S.webhooks&&S.webhooks.state&&S.webhooks.state!=='ready'){msg='Klipper: '+S.webhooks.state;$('state').dataset.s='error'}
  const note=online&&(st==='error'?ps.message:active?(S.display_status||{}).message:'');if(note)msg+=': '+note;
  set2($('state').lastElementChild,msg);
  set('title',mode==='print'?fn||(online?'No print loaded':CONFIG.printerName):CONFIG.printerName);set('s-file',fn||'--');

  const show=!!fn&&st!=='standby',pc=Math.floor(p*100);
  set('pct',show?pc+'%':'--');$('bar').setAttribute('aria-valuenow',show?pc:0);
  const segs=$('bar').children;
  if(segs.length===1||!job)segs[0].style.setProperty('--f',show?p:0);
  else job.layers.forEach((l,i)=>{segs[i].className=active&&pos>=l.pos&&pos<l.to?'now':'';segs[i].style.setProperty('--f',!show?0:st==='complete'?1:Math.max(0,Math.min(1,(pos-l.pos)/(l.to-l.pos))))});

  const ef=active&&p>0&&t>0?t/p-t:null,es=active&&meta&&meta.estimated_time?meta.estimated_time-t:null;
  const a=Math.PI*(CONFIG.filamentDiameter/2)**2,fl=Math.max(0,(mr.live_extruder_velocity||0)*a);
  set('s-speed',online&&mr.live_velocity!=null?Math.round(mr.live_velocity)+' mm/s':'--');
  set('s-flow',online&&mr.live_extruder_velocity!=null?fl.toFixed(1)+' mm³/s':'--');
  set('s-fil',show?filText(fu):'--');set('s-cost',show?money(cost(fu,t)):'--');
  set('s-efile',dur(ef));set('s-eslicer',dur(es));set('s-total',show?dur(t):'--');
  const left=es!=null&&es>0?es:ef,f=active&&left!=null?(st==='paused'?'Paused':clock(new Date(Date.now()+left*1000))):st==='complete'?'Done':'--';
  set('s-fin',f);set('finBig',f==='--'?'--:--':f);

  let cur=null,tot=meta&&meta.layer_count||null;const inf=ps.info||{};
  if(inf.current_layer!=null){cur=inf.current_layer;tot=inf.total_layer||tot}
  else if(job&&job.layers.length){tot=tot||job.layers.length;cur=st==='complete'?tot:pos<job.layers[0].pos?0:layerOfSeg(job.cur||0)+1}
  else if(meta&&meta.layer_height&&S.gcode_move)cur=Math.max(0,Math.ceil((S.gcode_move.gcode_position[2]-meta.first_layer_height)/meta.layer_height+1));
  if(cur!=null&&tot)cur=Math.min(cur,tot);
  const lt=show&&cur!=null?cur+' / '+(tot||'?'):'--';set('s-layer',lt);

  // next layer and planned pauses, timed from the G-code and corrected by how this print is really going
  let nx='--',plan='';
  if(active&&job&&job.n&&job.cur){const at=job.cur,T=job.T,now=T[at-1]+(T[at]-T[at-1])*job.u,k=pace(t,now),li=layerOfSeg(at);
    nx=near((T[job.layers[li].e]-now)*k);set('s-nextL',li===job.layers.length-1?'Last layer, left':'Layer '+(li+2)+' in');
    const w=job.pauses.find(q=>q.pos>pos);if(w)plan=w.what+' in '+near((w.t-now)*k)+(w.layer?', layer '+w.layer:'')}
  set('s-next',st==='paused'?'Paused':nx);
  $('plan').hidden=!plan;set('plan',plan);

  if(mode==='done'&&done){
    set('d-name',nice(done.fn));set('d-time',near(done.dur||0));set('d-fil',filText(done.fil||0));set('d-cost',money(cost(done.fil||0,done.dur||0)));set('d-at',clock(new Date(done.end)));
    const b=(S.heater_bed||{}).temperature,ready=b!=null&&b<=CONFIG.coolBed;$('cool').className=ready?'ready':'';
    set('coolT',b==null?'Checking the bed':ready?'Ready to take off':'Bed cooling, '+Math.round(b)+' °C');
    set('coolS',b==null?'':ready?'Bed is at '+Math.round(b)+' °C':'Ready at '+CONFIG.coolBed+' °C');
    $('cool').querySelector('i').style.transform='scaleX('+Math.max(0,Math.min(1,((b||0)-CONFIG.coolBed)/(done.hot=Math.max(done.hot||0,b||0,CONFIG.coolBed+1)-CONFIG.coolBed)))+')';
    if(!$('still').hidden)set('camName','Final picture, '+clock(new Date(done.end)));
  }
  if(document.body.classList.contains('big')){set('o-pct',pc+'%');set('o-name',nice(fn));set('o-layer',lt);set('o-left',left!=null?near(left):'--');set('o-fin',f);
    for(const[i,h]of[['o-noz','extruder'],['o-bed','heater_bed']]){const v=(S[h]||{}).temperature;set(i,v!=null?Math.round(v)+' °C':'--')}}
  document.title=!online?'Offline - FOH3D':active?pc+'% '+fn+' - FOH3D':(mode==='done'?'Finished':STATES[st]||st)+' - FOH3D';
  trouble(st,active);
}
function set2(e,t){if(e.textContent!==t)e.textContent=t}
function pace(real,model){let k=meta&&meta.estimated_time&&job.tt?meta.estimated_time/job.tt:1.15;
  if(model>60&&real>60){const w=Math.min(1,model/900);k=k*(1-w)+real/model*w}return Math.max(.3,Math.min(4,k))}

/* ---------- Trouble: red border and a plain message ---------- */
let seen=false,offAt=0;
function trouble(st,active){
  const m=[],w=S.webhooks||{},fs=S[FSENSOR]||{};
  if(online){seen=true;offAt=0;
    if(w.state&&w.state!=='ready'&&w.state!=='startup')m.push('Printer firmware has stopped');
    if(st==='error')m.push('Printer error');
    if(st==='paused')m.push('Print paused');
    if(active&&fs.enabled&&fs.filament_detected===false)m.push('Filament has run out');
    if(st==='printing')for(const k in hit)if(hit[k].off)m.push((k==='extruder'?'Nozzle':'Bed')+' temperature is off target');
  }else if(seen){offAt=offAt||Date.now();if(Date.now()-offAt>20000)m.push(offMsg.startsWith('Klipper')?'Printer firmware has stopped':'Lost contact with the printer')}
  const t=m.join('. ');if(t)bigOff();
  document.body.classList.toggle('alert',!!t);$('alert').hidden=!t;set('alert',t);
}

/* ---------- G-code view ---------- */
function layerBar(f,n){const on=f!==null,pc=on?Math.max(0,Math.min(100,Math.floor(f*100+1e-6))):0,e=$('lay').children[1];
  $('lay').className=on?'on':'';set('layN',on?'Layer '+n+' of '+(meta&&meta.layer_count||job.layers.length):'This layer');set('layP',on?pc+'%':'--');
  e.setAttribute('aria-valuenow',pc);e.firstChild.style.transform='scaleX('+(on?Math.max(0,Math.min(1,f)):0)+')'}
const cv=document.querySelector('#cv canvas'),cx=cv.getContext('2d'),bk=document.createElement('canvas'),bx=bk.getContext('2d');
let three=true,follow=true,yaw=-.6,tilt=.95,bkKey='',bkJob=null,moving=false,dot=null,spin=CONFIG.spinSeconds>0,lastDraw=0,lastDrag=0,budget=60000,colour=0,rep0=Date.now();
const GREEN=[108,242,147],DARK='#17613a',ORANGE=[238,138,44],LATER='139,156,177',FADE=4000; // ms for a finished layer to turn from green to orange
const rgb=(a,b,t,q=1)=>'rgb('+a.map((v,i)=>Math.round((v+(b[i]-v)*t)*q)).join(',')+')';
const TYPES=[['Outer wall','#338ced'],['Inner wall','#e76624'],['Infill','#00a888'],['Top and bottom','#d28e05'],['Support','#e24d8b'],['Skirt and other','#8b9cb1']];
const SPEEDS=['#14706a','#0D8F86','#19b3a7','#5fe3d8','#d6fffa'];
const SHELL=0b111001,WALLS=0b010001; // which line types can be seen from outside
const cls=i=>colour===1?job.K[i]:Math.min(4,job.V[i]/job.vmax*5|0),clsCol=c=>colour===1?TYPES[c][1]:SPEEDS[c];
function legend(){const k=[];
  if(colour===0)k.push(['var(--path)','Earlier layers'],['rgb('+LATER+')','Later layers']);
  else if(colour===1){const on=job?job.kinds:63;TYPES.forEach((t,i)=>{if(on>>i&1)k.push([t[1],t[0]])})}
  else SPEEDS.forEach((c,i)=>{const v=job?job.vmax/5:0;k.push([c,job?(Math.round(v*i)+'-'+Math.round(v*(i+1))+(i===4?' mm/s':'')):''])});
  $('key').innerHTML=k.map(([c,t])=>'<span><i style="background:'+c+'"></i>'+t+'</span>').join('')}

function drawG(){
  const now=Date.now(),dt=Math.min(500,now-lastDraw);lastDraw=now;
  const r=cv.getBoundingClientRect(),d=Math.min(2,devicePixelRatio||1),W=r.width,H=r.height,pw=Math.round(W*d),ph=Math.round(H*d);
  if(cv.width!==pw||cv.height!==ph){cv.width=pw;cv.height=ph}
  cx.setTransform(1,0,0,1,0,0);cx.clearRect(0,0,pw,ph);moving=false;
  if(!job||!job.n){layerBar(null);return}if(!pw||!ph)return;
  const {X,D,K,b,layers:LS}=job,N=LS.length,rg=$('rng'),st=(S.print_stats||{}).state,active=online&&(st==='printing'||st==='paused');
  const replay=document.body.dataset.mode==='done';
  let at,live,whole,prev=1,last=1;
  if(replay){ // the finished model builds itself up from the first layer, holds, and starts again
    const f=(now-rep0)%(CONFIG.replaySeconds*1500)/(CONFIG.replaySeconds*1000),a=D[LS[0].s];moving=true;whole=f>=1;
    job.shown=a+(D[job.n]-a)*Math.min(1,f);let lo=0,hi=job.n-1;while(lo<hi){const m=(lo+hi)>>1;if(D[m+1]<job.shown)lo=m+1;else hi=m}
    at=whole?job.n:lo+1;live=layerOfSeg(at);
  }else{
    at=progressSeg();live=layerOfSeg(at);whole=st==='complete';job.cur=at;
    // the drawn line glides towards the nozzle's real place instead of jumping between updates
    const goal=at?D[at-1]+(D[at]-D[at-1])*job.u:0,from=at?D[LS[live].s]:0;
    if(job.shown===null||goal<job.shown||goal-job.shown>400)job.shown=goal;
    else{job.shown=Math.max(from,job.shown+(goal-job.shown)*(1-Math.exp(-dt/200)));if(goal-job.shown<.05)job.shown=goal;else moving=true}
    layerBar(whole?1:active&&at?(job.shown-D[LS[live].s])/(D[LS[live].e]-D[LS[live].s]||1):null,live+1);
    if(job.live===undefined)job.live=live;
    if(live!==job.live){job.fade=live===job.live+1?{i:job.live,t:now}:null;job.live=live}
    if(job.fade&&!colour)prev=Math.min(1,(now-job.fade.t)/FADE);
    if(prev<1)moving=true;
    if(+rg.max!==N)rg.max=N;if(follow)rg.value=live+1;
  }
  const turning=three&&spin&&!drag&&now-lastDrag>15000;
  if(turning){yaw=(yaw+dt/1000*2*Math.PI/CONFIG.spinSeconds)%(2*Math.PI);moving=true}
  const all=follow||replay,sh=all?live:Math.min(N,+rg.value)-1,L=LS[sh];
  if(!replay)set('lyr','Layer '+(sh+1)+', '+(L.z||0).toFixed(2)+' mm');

  // a straight-line projection: screen = A0 + A1 x + A2 y, B0 + B1 x + B2 y + B3 z
  const mx=(b[0]+b[2])/2,my=(b[1]+b[3])/2,bw=Math.max(20,b[2]-b[0]),bh=Math.max(20,b[3]-b[1]),zt=LS[N-1].z||0;
  const top0=replay||document.body.classList.contains('big')?8:32;let k,A1,A2,B1,B2,B3=0;
  if(!three){k=Math.min(W/(bw*1.1),(H-top0*2)/(bh*1.04));A1=k;A2=0;B1=0;B2=-k}
  else{const c=Math.cos(yaw),s=Math.sin(yaw),ct=Math.cos(tilt),q=Math.sin(tilt),R=Math.hypot(bw,bh);
    const w=spin?R:Math.abs(bw*c)+Math.abs(bh*s),h=(spin?R:Math.abs(bw*s)+Math.abs(bh*c))*ct+zt*q;k=Math.min(W/(w*1.08),(H-top0*2)/(h*1.04));
    A1=c*k;A2=-s*k;B1=-s*ct*k;B2=-c*ct*k;B3=-q*k}
  const A0=W/2-A1*mx-A2*my,B0=H/2-B1*mx-B2*my-B3*zt/2,pj=(x,y,z)=>[A0+A1*x+A2*y,B0+B1*x+B2*y+B3*z];
  const run=(g,s,e,z,col,w,mask=63)=>{if(e<=s)return;const bz=B0+B3*z;let lx=NaN,ly=NaN;g.beginPath();g.strokeStyle=col;g.lineWidth=w;
    for(let i=s,o=s*4;i<e;i++,o+=4){if(!(mask>>K[i]&1))continue;const x0=X[o],y0=X[o+1],x1=X[o+2],y1=X[o+3];
      if(x0!==lx||y0!==ly)g.moveTo(A0+A1*x0+A2*y0,bz+B1*x0+B2*y0);g.lineTo(A0+A1*x1+A2*y1,bz+B1*x1+B2*y1);lx=x1;ly=y1}g.stroke()};
  const runC=(g,s,e,z,w,mask=63)=>{if(e<=s)return;const bz=B0+B3*z,ps=[];let lx=NaN,ly=NaN,lc=-1;
    for(let i=s,o=s*4;i<e;i++,o+=4){if(!(mask>>K[i]&1))continue;const c=cls(i),p=ps[c]||(ps[c]=new Path2D()),x0=X[o],y0=X[o+1],x1=X[o+2],y1=X[o+3];
      if(x0!==lx||y0!==ly||c!==lc)p.moveTo(A0+A1*x0+A2*y0,bz+B1*x0+B2*y0);p.lineTo(A0+A1*x1+A2*y1,bz+B1*x1+B2*y1);lx=x1;ly=y1;lc=c}
    g.lineWidth=w;ps.forEach((p,c)=>{g.strokeStyle=clsCol(c);g.stroke(p)})};
  const lw=three?Math.max(1,Math.min(3,.3*k)):Math.max(1,Math.min(6,.36*k));
  const shade=i=>whole?.5+.5*((i+1)/N):.42+.36*((i+1)/Math.max(1,live+1)); // lower layers a little darker, for depth
  const paint=(g,i,w,mask)=>colour?runC(g,LS[i].s,LS[i].e,LS[i].z,w,mask):run(g,LS[i].s,LS[i].e,LS[i].z,rgb(ORANGE,ORANGE,0,three?shade(i):1),w,mask);

  // everything except the layer being printed changes rarely, so keep it as a picture
  const key=[pw,ph,three,yaw,tilt,sh,live,all,whole,colour,replay,spin].join();
  if(key!==bkKey||bkJob!==job){bkKey=key;bkJob=job;const t0=performance.now();
    if(bk.width!==pw||bk.height!==ph){bk.width=pw;bk.height=ph}
    bx.setTransform(1,0,0,1,0,0);bx.clearRect(0,0,pw,ph);bx.setTransform(d,0,0,d,0,0);bx.lineCap='round';
    const[BX,BY]=CONFIG.bed;bx.beginPath();bx.strokeStyle='#1f3249';bx.lineWidth=1;
    for(let g=0;g<=BX;g+=10){bx.moveTo(...pj(g,0,0));bx.lineTo(...pj(g,BY,0))}
    for(let g=0;g<=BY;g+=10){bx.moveTo(...pj(0,g,0));bx.lineTo(...pj(BX,g,0))}bx.stroke();
    if(three){
      const top=all?N-1:sh,end=Math.min(top,whole?N-1:live-1),full=turning||replay?budget:Math.max(budget,250000);
      let segs=0;for(let i=0;i<=end;i++)segs+=LS[i].shell;
      // tall models: skip layers and thicken the lines, so turning stays smooth
      const every=Math.max(1,Math.ceil(segs/full)),gap=N>1?every*(zt/(N-1))*-B3:1,w=Math.max(lw,Math.min(12,gap*1.2));
      if(!whole&&!replay){let g=0;for(let i=live+1;i<=top;i++)g+=LS[i].walls;const e2=Math.max(1,Math.ceil(g/(full*.4)),Math.ceil((top-live)/60)),al=Math.max(.05,Math.min(.35,2.2/Math.max(1,(top-live)/e2))).toFixed(3);
        for(let i=top;i>live;i-=e2)run(bx,LS[i].s,LS[i].e,LS[i].z,'rgba('+LATER+','+al+')',1,WALLS)}
      for(let i=end%every;i<=end;i+=every)paint(bx,i,i===end?lw:w,i>=end-every?63:SHELL);
      if(every>1&&end>=0)paint(bx,end,lw);
    }else if(sh>live&&!whole)run(bx,L.s,L.e,0,'#3b5069',lw);
    else if(sh<live||whole)colour?runC(bx,L.s,L.e,0,lw):run(bx,L.s,L.e,0,rgb(ORANGE,ORANGE,0),lw);
    const c=performance.now()-t0;if(turning||replay)budget=Math.max(6000,Math.min(150000,c>45?budget*.8:c<16?budget*1.08:budget));
  }
  cx.drawImage(bk,0,0);cx.setTransform(d,0,0,d,0,0);cx.lineCap='round';
  const see=i=>three?(all||i<=sh):i===sh,Z=i=>three?LS[i].z:0;
  // the layer just finished: green to orange
  if(!whole&&prev<1&&see(job.fade.i)){const i=job.fade.i;run(cx,LS[i].s,LS[i].e,Z(i),rgb(GREEN,ORANGE,prev,three?1+(shade(i)-1)*prev:1),lw)}
  // the layer being printed
  let tip=null;
  if(!whole&&see(live)){const l=LS[live],z=Z(live);
    let lo=l.s,hi=l.e;while(lo<hi){const m=(lo+hi)>>1;if(D[m+1]<job.shown)lo=m+1;else hi=m}
    if(!replay)run(cx,l.s,l.e,z,colour?'#2c4059':DARK,lw);
    colour?runC(cx,l.s,lo,z,lw):run(cx,l.s,lo,z,rgb(GREEN,GREEN,0),lw);
    if(at&&lo<l.e){const o=lo*4,q=Math.max(0,Math.min(1,(job.shown-D[lo])/(D[lo+1]-D[lo]||1)));tip=[X[o]+(X[o+2]-X[o])*q,X[o+1]+(X[o+3]-X[o+1])*q];
      cx.beginPath();cx.strokeStyle=colour?clsCol(cls(lo)):rgb(GREEN,GREEN,0);cx.lineWidth=lw;cx.moveTo(...pj(X[o],X[o+1],z));cx.lineTo(...pj(tip[0],tip[1],z));cx.stroke();
      // fresh plastic glows for the last couple of centimetres
      if(!replay&&active){let x=tip[0],y=tip[1],gone=0;for(let i=lo;i>=l.s&&i>lo-80&&gone<20;i--){const p=i*4,x0=X[p],y0=X[p+1],n=Math.max(1,Math.ceil(Math.hypot(x-x0,y-y0)/2));
        if(i<lo&&(X[p+2]!==x||X[p+3]!==y))break;
        for(let q=0;q<n&&gone<20;q++){const xa=x+(x0-x)*q/n,ya=y+(y0-y)*q/n,xb=x+(x0-x)*(q+1)/n,yb=y+(y0-y)*(q+1)/n;
          cx.beginPath();cx.strokeStyle='rgba(255,236,190,'+(1-gone/20).toFixed(2)+')';cx.lineWidth=lw+1.5;cx.moveTo(...pj(xa,ya,z));cx.lineTo(...pj(xb,yb,z));cx.stroke();gone+=Math.hypot(xb-xa,yb-ya)}
        x=x0;y=y0}}}}
  // nozzle: on the end of the line while printing, at its real position during travel moves
  const lp=(S.motion_report||{}).live_position;
  if((lp&&active||replay&&tip&&!whole)&&see(live)){
    let to,on;
    if(replay){to=[tip[0],tip[1],LS[live].z];on=true}
    else{const o=(at?at-1:0)*4;on=tip&&Math.hypot(X[o]+(X[o+2]-X[o])*job.u-lp[0],X[o+1]+(X[o+3]-X[o+1])*job.u-lp[1])<1;to=on?[tip[0],tip[1],LS[live].z]:[lp[0],lp[1],lp[2]]}
    if(!dot||on)dot=to;else{dot=dot.map((v,i)=>v+(to[i]-v)*(1-Math.exp(-dt/140)));if(Math.hypot(dot[0]-to[0],dot[1]-to[1])>.05)moving=true}
    // blue when cold, orange at printing temperature
    const e=S.extruder||{},h=replay?1:Math.max(0,Math.min(1,((e.temperature||25)-30)/(Math.max(180,e.target||200)-30))),c=[74,156,255].map((v,i)=>Math.round(v+([255,122,40][i]-v)*h)).join();
    const q=pj(dot[0],dot[1],three?dot[2]:0),R=replay?14:22,gr=cx.createRadialGradient(q[0],q[1],3,q[0],q[1],R);gr.addColorStop(0,'rgba('+c+',.85)');gr.addColorStop(1,'rgba('+c+',0)');
    cx.fillStyle=gr;cx.beginPath();cx.arc(q[0],q[1],R,0,7);cx.fill();
    cx.beginPath();cx.arc(q[0],q[1],replay?3.5:5.5,0,7);cx.fillStyle='#fff';cx.fill();cx.lineWidth=2;cx.strokeStyle='rgb('+c+')';cx.stroke()}
  else dot=null;
}
const view3=t=>{three=t;$('b2').setAttribute('aria-pressed',!t);$('b3').setAttribute('aria-pressed',t);cv.style.cursor=t?'grab':'';dirty=true};
const fol=f=>{follow=f;$('follow').setAttribute('aria-pressed',f);dirty=true};
$('b2').onclick=()=>view3(false);$('b3').onclick=()=>view3(true);$('follow').onclick=()=>fol(!follow);$('rng').oninput=()=>fol(false);
$('bs').onclick=()=>{spin=!spin;lastDrag=0;$('bs').setAttribute('aria-pressed',spin);dirty=true};$('bs').setAttribute('aria-pressed',spin);
const setColour=c=>{colour=c;$('bc').textContent='Colour: '+['progress','line type','speed'][c];legend();dirty=true};
$('bc').onclick=()=>setColour((colour+1)%3);
let drag=null;cv.onpointerdown=e=>{if(three){drag=[e.clientX,e.clientY];cv.setPointerCapture(e.pointerId)}};
cv.onpointermove=e=>{if(!drag)return;yaw+=(e.clientX-drag[0])*.008;tilt=Math.max(.1,Math.min(1.5,tilt-(e.clientY-drag[1])*.006));drag=[e.clientX,e.clientY];lastDrag=Date.now();dirty=true};
cv.onpointerup=cv.onpointercancel=()=>drag=null;

/* ---------- Thermals: 10 minutes, one sample a second ---------- */
const WIN=600,T={extruder:[],heater_bed:[],tent:[],humidity:[]},hit={};let hoverX=null;
async function loadTemps(){try{const h=await getJ('/server/temperature_store'),now=Date.now();
  for(const k in T)if(h[k]){const a=h[k].temperatures||[],g=h[k].targets||[];T[k]=a.map((v,i)=>[now-(a.length-1-i)*1000,v,g[i]||0])}dirty=true}catch(e){}}
setInterval(()=>{{const n=Date.now();for(const k in T){if(!online&&k!=='tent'&&k!=='humidity')continue;const s=S[k];if(s&&s.temperature!=null){T[k].push([n,s.temperature,s.target||0]);while(T[k].length&&T[k][0][0]<n-WIN*1000)T[k].shift()}}}thermals()},1000);
function thermals(){
  for(const k in T){
    const el=$('t-'+k),s=S[k]||{},A=T[k],temp=s.temperature,tg=s.target||0,own=k==='tent'||k==='humidity',U=k==='humidity'?'%':' °C';if(temp==null){if(own&&tentAt){el.querySelector('b').textContent='--';const q=el.querySelector('.s');q.className='s bad';q.textContent='No reading'}continue}
    el.querySelector('b').textContent=temp.toFixed(k==='humidity'?0:1)+U;
    el.querySelector('.g').textContent=(own?'':tg?'target '+tg.toFixed(0)+' °C':'no target')+(!own&&s.power!=null&&innerWidth>1500&&!tentAt?', '+Math.round(s.power*100)+'% power':'');
    // only alarm once a target has been reached and is then lost
    const h=hit[k]||(hit[k]={});if(h.t!==tg){h.t=tg;h.ok=false}if(tg&&Math.abs(temp-tg)<=2)h.ok=true;
    const off=h.off=!!(tg&&h.ok&&Math.abs(temp-tg)>8),se=el.querySelector('.s');se.className='s'+(off?' bad':'');
    if(own){const w=k==='tent'?temp>CONFIG.tentTooHot:temp>CONFIG.tentTooHumid;se.className='s'+(w?' bad':'');se.textContent=w?(k==='tent'?'Too warm':'Too humid'):'Good'}
    else se.textContent=off?'⚠ Off target':!tg?(temp>45?'Cooling':'Off'):temp<tg-2?'Heating':temp>tg+2?'Above target':'At target';
    const pl=el.querySelector('.plot'),W=pl.clientWidth,H=pl.clientHeight;if(!W||H<40||!A.length)continue;
    const l=38,rt=6,tp=10,bt=20,now=Date.now();let lo=1e9,hi=-1e9;
    for(const q of A){lo=Math.min(lo,q[1]);hi=Math.max(hi,q[1]);if(q[2]){lo=Math.min(lo,q[2]);hi=Math.max(hi,q[2])}}
    const mid=(lo+hi)/2,span=Math.max(10,(hi-lo)*1.15);lo=mid-span/2;hi=mid+span/2;
    const x=t=>l+(W-l-rt)*(1-(now-t)/(WIN*1000)),y=v=>tp+(H-tp-bt)*(1-(v-lo)/(hi-lo));
    const st=[2,5,10,20,50,100].find(q=>span/q<=4)||200;let o='';
    for(let v=Math.ceil(lo/st)*st;v<=hi;v+=st)o+=`<line x1="${l}" x2="${W-rt}" y1="${y(v)}" y2="${y(v)}" stroke="#24374f"/><text x="${l-6}" y="${y(v)+4}" text-anchor="end">${v}</text>`;
    for(const m of[10,5,0]){const px=x(now-m*60000);o+=`<text x="${px}" y="${H-4}" text-anchor="${m===10?'start':m?'middle':'end'}">${m?m+' min ago':'now'}</text>`}
    let a='',g='',on=false,pt=null;
    for(const q of A){const px=x(q[0]);if(px<l)continue;const gap=pt!==null&&q[0]-pt>5000;a+=(a&&!gap?'L':'M')+px.toFixed(1)+' '+y(q[1]).toFixed(1);
      if(q[2]){g+=(on&&!gap?'L':'M')+px.toFixed(1)+' '+y(q[2]).toFixed(1);on=true}else on=false;pt=q[0]}
    o+=`<path d="${g}" fill="none" stroke="#C3CDD6" stroke-width="1.5" stroke-dasharray="4 4"/><path d="${a}" fill="none" stroke="var(--c)" stroke-width="2" stroke-linejoin="round"/>`;
    const tip=pl.querySelector('.tip');
    if(hoverX!=null){const t=now-(1-(hoverX*W-l)/(W-l-rt))*WIN*1000;let bq=A[0];for(const q of A)if(Math.abs(q[0]-t)<Math.abs(bq[0]-t))bq=q;
      const px=Math.max(l,x(bq[0]));o+=`<line x1="${px}" x2="${px}" y1="${tp}" y2="${H-bt}" stroke="#8b9cb1"/><circle cx="${px}" cy="${y(bq[1])}" r="4" fill="var(--c)" stroke="#132338" stroke-width="2"/>`;
      tip.hidden=false;tip.textContent=new Date(bq[0]).toLocaleTimeString('en-GB')+'  '+bq[1].toFixed(1)+U+(bq[2]?', target '+bq[2].toFixed(0):'');
      tip.style.left=Math.min(W-tip.offsetWidth,Math.max(0,px+10+tip.offsetWidth>W?px-10-tip.offsetWidth:px+10))+'px'}
    else tip.hidden=true;
    pl.querySelector('svg').innerHTML=o;
  }
}
document.querySelectorAll('.plot').forEach(p=>{p.onpointermove=e=>{const r=p.getBoundingClientRect();hoverX=(e.clientX-r.left)/r.width;thermals()};p.onpointerleave=()=>{hoverX=null;thermals()}});

/* ---------- Camera: uses whatever is configured on the printer ---------- */
let camTok=0;
async function findCam(){
  if(CAM)return{name:'Camera',stream:CAM,type:/\.(mp4|m3u8|webm)/.test(CAM)?'video':'mjpeg'};
  const list=[];
  try{const r=await getJ('/server/webcams/list');for(const c of r.webcams||[])list.push({name:c.name,type:c.service||'',stream:c.stream_url,snap:c.snapshot_url,fx:c.flip_horizontal,fy:c.flip_vertical,rot:c.rotation,on:c.enabled!==false})}catch(e){}
  if(!list.length)try{const r=await getJ('/server/database/item?namespace=fluidd&key=cameras');for(const c of(r.value&&r.value.cameras)||[])list.push({name:c.name,type:c.type||c.service||'',stream:c.urlStream||c.url,snap:c.urlSnapshot,fx:c.flipX,fy:c.flipY,rot:+c.rotation||0,on:c.enabled!==false})}catch(e){}
  return list.find(c=>c.on&&(c.stream||c.snap))||{name:'Camera',type:'mjpeg',stream:'/webcam/?action=stream'};
}
const abs=u=>{try{return new URL(u,BASE+'/').href}catch(e){return''}};
async function startCam(){
  const tok=++camTok,v=$('view'),msg=$('camMsg'),live=()=>tok===camTok;
  const clear=()=>[...v.children].forEach(c=>{if(c!==msg&&c.id!=='still'){c.removeAttribute('src');c.remove()}});
  clear();msg.textContent='Connecting to the camera';
  const c=await findCam();if(!live())return;set('camName',camLabel=c.name||'Camera');
  const ty=c.type.toLowerCase(),tag=/iframe|webrtc|go2rtc|mediamtx/.test(ty)?'iframe':/ipstream|ipcamera|video|hls/.test(ty)?'video':'img';
  // newest pictures one after another, or the stream. Whichever comes second is the fallback
  const tries=[],pics=[],vids=[],shot=u=>u.replace('action=stream','action=snapshot');
  if(c.snap)pics.push(['snap',abs(c.snap)]);
  if(c.stream&&/action=snapshot/.test(c.stream))pics.push(['snap',abs(c.stream)]);
  else if(c.stream){vids.push([tag,abs(c.stream)]);if(tag==='img'&&/action=stream/.test(c.stream))pics.push(['snap',abs(shot(c.stream))])}
  if(!CAM){vids.push(['img',abs('/webcam/?action=stream')]);pics.push(['snap',abs('/webcam/?action=snapshot')])}
  tries.push(...(CONFIG.cameraStream||tag!=='img'?[...vids,...pics]:[...pics,...vids]));
  const wait=ms=>new Promise(r=>setTimeout(r,ms)),name=t=>{camLabel=(c.name||'Camera')+t;if($('still').hidden)set('camName',camLabel)};
  const fresh=u=>{const x=new URL(u);x.searchParams.set('_',Date.now());return x.href};
  for(const[kind,src]of tries){
    if(!/^https?:/.test(src))continue;
    const tf=[];if(+c.rot)tf.push('rotate('+(+c.rot)+'deg)');if(c.fx)tf.push('scaleX(-1)');if(c.fy)tf.push('scaleY(-1)');
    if(kind==='snap'){ // ask for the next picture only once this one has arrived, so a slow link means fewer pictures and not older ones
      let cur=null;
      while(live()){
        const n=new Image();n.alt='Live view of the printer';n.style.transform=tf.join(' ');n.src=fresh(src);
        const ok=await Promise.race([n.decode().then(()=>true,()=>false),wait(8000)]);
        if(!live()||!ok)n.removeAttribute('src');
        if(!live())return;
        if(ok){v.insertBefore(n,$('still'));if(cur)cur.remove();else msg.textContent='';cur=n;name('');await wait(100)}
        else if(cur){name(': not responding, showing the last picture');await wait(1000)}
        else break}
      continue}
    const el=document.createElement(kind);el.style.transform=tf.join(' ');
    if(kind==='video')el.muted=el.autoplay=el.playsInline=true;
    if(el.tagName==='IMG')el.alt='Live view of the printer';
    let dead=false,loaded=false;
    el.onload=()=>loaded=true;el.onerror=()=>dead=true;
    el.src=kind==='img'?fresh(src):src;v.insertBefore(el,$('still'));
    const t0=Date.now();let up=false,cur=el,last=t0;
    while(live()&&!dead){
      if(!up&&(el.naturalWidth>0||el.videoWidth>0||(kind==='iframe'&&loaded))){up=true;msg.textContent=''}
      if(!up&&Date.now()-t0>10000)break;
      // a stalled stream freezes without an error, so open a new one behind it and swap when it has a picture
      if(up&&kind==='img'&&CONFIG.cameraReload&&Date.now()-last>CONFIG.cameraReload*1000){
        const n=document.createElement('img');let bad=false;n.alt=cur.alt;n.style.transform=cur.style.transform;n.style.opacity=0;
        n.onerror=()=>bad=true;n.src=fresh(src);v.insertBefore(n,$('still'));
        const t1=Date.now();while(live()&&!bad&&!n.naturalWidth&&Date.now()-t1<10000)await new Promise(r=>setTimeout(r,100));
        if(!live())return;
        const got=n.naturalWidth>0&&!bad,drop=got?cur:n;drop.onload=drop.onerror=null;drop.removeAttribute('src');drop.remove();
        if(got){cur=n;dead=false;n.style.opacity='';n.onerror=()=>dead=true}
        camLabel=(c.name||'Camera')+(got?'':': not responding, showing the last picture');if($('still').hidden)set('camName',camLabel);
        last=Date.now()}
      await new Promise(r=>setTimeout(r,250))}
    if(!live())return;
    clear();
    if(up){msg.textContent='The camera dropped out. Reconnecting';setTimeout(()=>{if(live())startCam()},3000);return}
  }
  msg.textContent='The camera is not responding. Trying again every 10 seconds';setTimeout(()=>{if(live())startCam()},10000);
}
$('camRe').onclick=startCam;$('camFs').onclick=()=>document.fullscreenElement?document.exitFullscreen():$('view').requestFullscreen();

/* ---------- Unattended screen ---------- */
const HELPER='http://localhost:8074/';
if(location.protocol==='file:'&&!framed){ // opened as a file: move to the helper as soon as it is running, so G-code loads by itself
  const hop=async()=>{try{await fetch(HELPER+'ping',{mode:'no-cors',cache:'no-store'});location.replace(HELPER+location.search)}catch(e){setTimeout(hop,5000)}};hop()}
let lock=null;const awake=async()=>{try{if(!lock&&document.visibilityState==='visible'){lock=await navigator.wakeLock.request('screen');lock.onrelease=()=>lock=null}}catch(e){lock=null}};
awake();setInterval(awake,30000);document.addEventListener('visibilitychange',awake);
let idle=setTimeout(()=>document.body.style.cursor='none',4000);addEventListener('pointermove',()=>{document.body.style.cursor='';clearTimeout(idle);idle=setTimeout(()=>document.body.style.cursor='none',4000)});
setInterval(async()=>{ // the printer may still be reading a new file's details when the print starts
  const fn=metaFor;if(!online||!fn||meta)return;try{const m=await getJ('/server/files/metadata?filename='+encodeURIComponent(fn));if(metaFor===fn&&!meta){meta=m;if(job)buildBar();dirty=true}}catch(e){}},10000);

/* ---------- Clock and weather ---------- */
const WX={0:'Clear',1:'Mostly clear',2:'Part cloudy',3:'Cloudy',45:'Fog',48:'Freezing fog',51:'Light drizzle',53:'Drizzle',55:'Heavy drizzle',56:'Freezing drizzle',57:'Freezing drizzle',61:'Light rain',63:'Rain',65:'Heavy rain',66:'Freezing rain',67:'Freezing rain',71:'Light snow',73:'Snow',75:'Heavy snow',77:'Snow grains',80:'Light showers',81:'Showers',82:'Heavy showers',85:'Snow showers',86:'Snow showers',95:'Thunderstorm',96:'Thunder and hail',99:'Thunder and hail'};
/* Line icons in the Sonic Labs style: rounded ends, 2px stroke, teal for sun, rain and snow */
const CLOUD='<path d="M17.5 17H8a5 5 0 1 1 1.2-9.85A6 6 0 0 1 20.6 10 3.6 3.6 0 0 1 17.5 17Z"/>',HIGH='<path d="M17 14.5H8.2a4.4 4.4 0 1 1 1-8.7 5.4 5.4 0 0 1 10.3 2.6A3.1 3.1 0 0 1 17 14.5Z"/>',
 LOW='<path d="M16.5 20H8.6a4.1 4.1 0 1 1 1-8.1 4.9 4.9 0 0 1 9.4 2.3A2.9 2.9 0 0 1 16.5 20Z"/>';
const ICON={
 sun:'<g class="a"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></g>',
 moon:'<path class="a" d="M20.5 14.2A8.5 8.5 0 1 1 9.8 3.5a6.8 6.8 0 0 0 10.7 10.7Z"/>',
 sunCloud:'<path class="a" d="M11 2v1.6M4.2 4.8l1.1 1.1M2 11h1.6M17.8 4.8l-1.1 1.1M7.3 9.6a4 4 0 0 1 7.3-1.4"/>'+LOW,
 moonCloud:'<path class="a" d="M9 8.6A5.4 5.4 0 0 1 13.6 2a4.6 4.6 0 0 0 6.6 5.9 5.4 5.4 0 0 1-.7 2.6"/>'+LOW,
 cloud:CLOUD,
 fog:HIGH+'<path class="a" d="M5 18h14M8 21.5h8"/>',
 drizzle:HIGH+'<path class="a" d="M8.5 18v.6M12 20.4v.6M15.5 18v.6"/>',
 rain:HIGH+'<path class="a" d="M9 17.5l-1.2 3.5M13 17.5 11.8 21M17 17.5 15.8 21"/>',
 snow:HIGH+'<path class="a" d="M8 18h.01M12 18h.01M16 18h.01M10 21.4h.01M14 21.4h.01"/>',
 storm:HIGH+'<path class="a" d="M12.8 12.5 10 17h4l-2.8 4.5"/>'};
const iconFor=(c,day)=>c<=1?(day?'sun':'moon'):c===2?(day?'sunCloud':'moonCloud'):c===3?'cloud':c<=48?'fog':c<=57?'drizzle':c<=67?'rain':c<=77?'snow':c<=82?'rain':c<=86?'snow':'storm';
let wxT='',wxAt=0,wxI='';
function put(id,icon,text){const e=$(id),i=e.firstElementChild;if(i.dataset.i!==icon){i.dataset.i=icon;i.innerHTML=icon?'<svg viewBox="0 0 24 24" aria-hidden="true">'+ICON[icon]+'</svg>':''}set2(e.lastElementChild,text)}
function ticker(){const n=new Date(),t=n.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'});set('clock',t);set('bigClock',t);
  if(Date.now()-wxAt>2*3600e3)wxT=wxI='';
  const day=n.toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'long'});
  put('wx',wxI,wxT||n.toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short'}));
  put('idleDay',wxI,day+(wxT?'. '+wxT+(CONFIG.weather.place?' in '+CONFIG.weather.place:''):''))}
async function weather(){const w=CONFIG.weather;if(!w||w.lat==null)return;
  try{const r=await fetch('https://api.open-meteo.com/v1/forecast?latitude='+w.lat+'&longitude='+w.lon+'&current=temperature_2m,weather_code,is_day');const c=(await r.json()).current;
    if(c&&c.temperature_2m!=null){wxT=Math.round(c.temperature_2m)+' °C'+(WX[c.weather_code]?', '+WX[c.weather_code].toLowerCase():'');wxI=iconFor(c.weather_code,c.is_day!==0);wxAt=Date.now();ticker()}}catch(e){}}

/* ---------- Tent sensor (an ESP32 with an SHT41, see tent-sensor.ino) ---------- */
const TENT=qs.get('tent')||CONFIG.tent;let tentAt=0;
function tentState(){const t=S.tent&&S.tent.temperature,h=S.humidity&&S.humidity.temperature;if(t==null)return null;

  return{t,h,hot:t>CONFIG.tentTooHot,damp:h>CONFIG.tentTooHumid}}
async function readTent(){if(!TENT)return;
  try{const r=await fetch(TENT,{cache:'no-store',signal:AbortSignal.timeout(4000)}),j=await r.json();
    if(j.ok&&isFinite(j.temperature)&&j.temperature!==null){const n=Date.now(),fresh=n-tentAt>30000;tentAt=n;
      S.tent={temperature:j.temperature};S.humidity={temperature:j.humidity};
      if(fresh)for(const[k,a]of[['tent',j.temperatures],['humidity',j.humidities]])if(a&&a.length)T[k]=a.map((v,i)=>[n-(a.length-1-i)*(j.every||5)*1000,v,0])}
  }catch(e){}
  if(Date.now()-tentAt>30000){S.tent={};S.humidity={}}
  if(tentAt)document.body.classList.add('hastent'); // the panels appear once the sensor has been heard from
  const s=tentState();$('tentLine').hidden=!s;
  if(s){set('tl-t',s.t.toFixed(0)+' °C');set('tl-h',s.h.toFixed(0)+'%');const e=$('tl-s');e.className=s.hot||s.damp?'bad':'ok';set2(e,s.damp?'Humid. Dry the filament first':s.hot?'Still warm':'Good to print')}
  thermals()}
readTent();setInterval(readTent,5000);

/* ---------- Idle screen ---------- */
const ago=s=>s<3600?Math.max(1,s/60|0)+' min ago':s<86400?(s/3600|0)+' h ago':s<172800?'yesterday':(s/86400|0)+' days ago';
async function idleData(){
  try{const h=await getJ('/server/history/list?limit=20&order=desc'),ul=$('recent');ul.textContent='';
    const js=(h.jobs||[]).filter(j=>j.status==='completed').slice(0,innerHeight>900?5:tentAt?3:4);$('recentH').hidden=!js.length;
    for(const j of js){const li=document.createElement('li'),th=(j.metadata&&j.metadata.thumbnails||[]).slice().sort((a,b)=>b.width-a.width)[0];
      let im=document.createElement(th&&j.exists!==false?'img':'div');im.className='ph';
      if(im.tagName==='IMG'){const dir=j.filename.includes('/')?j.filename.slice(0,j.filename.lastIndexOf('/')+1):'';im.alt='';im.onerror=()=>im.style.visibility='hidden';im.src=BASE+'/server/files/gcodes/'+pathEnc(dir+th.relative_path)}
      const b=document.createElement('b'),s=document.createElement('span'),n=document.createElement('span');b.textContent=nice(j.filename);s.textContent=near(j.print_duration);n.className='n';n.textContent=ago(Date.now()/1000-j.end_time);
      li.append(im,b,s,n);ul.append(li)}
  }catch(e){}
  try{const t=(await getJ('/server/history/totals')).job_totals;set('t-n',t.total_jobs.toLocaleString('en-GB'));set('t-h',Math.round(t.total_print_time/3600).toLocaleString('en-GB')+' hours');set('t-f',(t.total_filament_used/1e6).toFixed(2)+' km');$('totals').hidden=false}catch(e){}
  if(document.body.dataset.mode!=='idle')return;
  try{const f=(await getJ('/server/files/list?root=timelapse')).filter(x=>/\.mp4$/i.test(x.path||x.filename)).sort((a,b)=>b.modified-a.modified)[0];
    if(f&&document.body.dataset.mode==='idle'){const p=f.path||f.filename,u=BASE+'/server/files/timelapse/'+pathEnc(p),v=$('tlv');
      if(v.dataset.u!==u){v.dataset.u=u;v.onerror=()=>document.body.classList.add('notl');v.onloadeddata=()=>document.body.classList.remove('notl');v.src=u;const g=v.play();if(g)g.catch(()=>{})}
      set('tlName','Last time-lapse, '+ago(Date.now()/1000-f.modified))}
  }catch(e){}}
function stopLapse(){const v=$('tlv');if(!v.dataset.u)return;v.onerror=null;delete v.dataset.u;v.removeAttribute('src');v.load();document.body.classList.add('notl')}
setInterval(()=>{if(online&&document.body.dataset.mode==='idle')idleData()},300000);

/* ---------- Big picture: camera and model take turns at filling the screen ---------- */
let bigNext=Date.now()+CONFIG.bigEvery*1000,bigEnd=0,bigTurn=0,touched=0;
addEventListener('pointermove',()=>{touched=Date.now();bigOff()});addEventListener('pointerdown',()=>{touched=Date.now();bigOff()});
function bigOff(){if(!document.body.classList.contains('big'))return;document.body.classList.remove('big','big-cam','big-gc');bigNext=Date.now()+CONFIG.bigEvery*1000;dirty=true}
setInterval(()=>{const n=Date.now(),c=document.body.classList;ticker();
  if(c.contains('big')){if(n>bigEnd)bigOff();return}
  if(!CONFIG.bigEvery||n<bigNext||n-touched<60000||!online||c.contains('alert')||document.body.dataset.mode!=='print'||!last||document.fullscreenElement||innerWidth<1101)return;
  const camOk=!$('camMsg').textContent,gcOk=job&&job.n;if(!camOk&&!gcOk)return;
  const w=(bigTurn++%2===0&&camOk)||!gcOk?'big-cam':'big-gc';c.add('big',w);bigEnd=n+CONFIG.bigFor*1000;dirty=true},1000);
weather();setInterval(weather,900000);ticker();

/* ---------- Loop ---------- */
new ResizeObserver(()=>{dirty=true;thermals()}).observe(document.querySelector('main'));
view3(true);setColour(Math.max(0,['progress','type','speed'].indexOf(qs.get('colour'))));
setInterval(()=>dirty=true,1000);
let figAt=0;(function loop(){const t0=performance.now();
  try{const was=dirty;if(dirty&&t0-figAt>95){dirty=false;figAt=t0;figures()}
    if((was||moving)&&$('gc').offsetWidth)drawG()}catch(e){console.error(e)}
  // slower machines get a lower frame rate rather than a busy processor
  setTimeout(loop,Math.max(40,(performance.now()-t0)*1.6))})();
connect();startCam();
