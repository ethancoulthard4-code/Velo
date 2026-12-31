(()=>{
const el=id=>document.getElementById(id),key='velo-midnight-1';
const base={rail:'icons',vertical:false,minimal:false,accent:'#dedee5',blur:16,opacity:54,mono:false,showTime:true,centre:true,wall:'mono',rotate:0,photo:0};
let a={...base,wall:localStorage.getItem('velo-wall')||'mono'},timer,url,seq=0,db,photos=[];
try{Object.assign(a,JSON.parse(localStorage.getItem(key)))}catch{}
const checks={minimal:'Minimal mode',vertical:'Vertical tabs',centre:'Show central search',showTime:'Clock and date',mono:'Monochrome shortcuts'};
el('studio').innerHTML='<header>Appearance<button id="done" aria-label="Close appearance">Done</button></header>'+
'<div class="presets"><button data-p="mono">Midnight Glass</button><button data-p="black">Pure Black</button><button data-p="minimal">Minimal</button></div>'+
'<small id="status" role="status">Live preview · Changes save automatically</small><h3>Layout</h3>'+
'<label>Sidebar<select id="rail"><option value="icons">Visible</option><option value="labels">Labels</option><option value="auto">Auto-collapse</option><option value="hidden">Hidden</option></select></label>'+
Object.entries(checks).map(([id,label])=>'<label>'+label+'<input id="'+id+'" type="checkbox"></label>').join('')+
'<h3>Glass</h3><label>Transparency <output id="amount"></output><input id="opacity" type="range" min="0" max="90"></label><label>Blur <output id="radius"></output><input id="blur" type="range" min="0" max="28"></label><label>Accent<input id="accent" type="color"></label>'+
'<h3>My wallpapers</h3><input type="file" aria-label="Add wallpapers" id="upload" accept="image/png,image/jpeg,image/webp" multiple><select id="pictures" aria-label="Uploaded wallpapers" hidden style="width:100%"></select>'+
'<label>Rotate every<select id="rotate"><option value="0">Off</option><option value="1">1 minute</option><option value="15">15 minutes</option><option value="60">Hour</option><option value="1440">Day</option></select></label><small>Rotates uploaded photos, or built-in wallpapers if fewer than two photos.</small><p><button id="reset">Reset to defaults</button></p>';
const looks={Midnight:'#dedee5',Berry:'#fa68aa',Iris:'#ab91ff',Glacier:'#64c6ff',Ember:'#ff9962',Jade:'#49dfb6'};
const themes=document.createElement('div');
themes.className='looks';
el('status').before(themes);
for(const [name,tint] of Object.entries(looks)){
 const btn=document.createElement('button');
 btn.dataset.look=name;btn.textContent=name;btn.style.setProperty('--tint',tint);
 btn.onclick=()=>{Object.assign(a,{accent:tint,wall:'mono',rotate:0});update()};
 themes.append(btn)
}
const controls=['rail',...Object.keys(checks),'opacity','blur','accent','rotate'];
function apply(saveIt=true){
 const b=document.body;
 b.classList.toggle('toned',a.accent!==base.accent);
 for(const btn of themes.children)btn.setAttribute('aria-pressed',String(a.wall==='mono'&&!a.rotate&&looks[btn.dataset.look]===a.accent));
 document.querySelectorAll('[data-p]').forEach(c=>c.setAttribute('aria-pressed',String(c.dataset.p===(a.minimal?'minimal':a.wall==='black'?'black':a.wall==='mono'&&a.accent===base.accent?'mono':''))));
 b.classList.toggle('mono',a.mono);
 b.style.setProperty('--accent',a.accent);
 b.style.setProperty('--blur',a.blur+'px');
 b.style.setProperty('--alpha',1-a.opacity/100);
 el('clock').hidden=!a.showTime||a.minimal;
 el('search').hidden=!a.centre;
 el('tiles').hidden=a.minimal;
 el('amount').textContent=a.opacity+'%';el('radius').textContent=a.blur+'px';
 for(const id of controls){
 const c=el(id);if(c.type==='checkbox')c.checked=a[id];else c.value=a[id];
 c.disabled=a.minimal&&['rail','showTime','mono'].includes(id)
 }
 if(saveIt)try{localStorage.setItem(key,JSON.stringify(a));localStorage.setItem('velo-wall',a.wall)}catch{el('status').textContent='Could not save preferences'}
 const layout=JSON.stringify([a.rail,a.vertical,a.minimal,a.accent,a.opacity]);
 if(layout!==apply.last){apply.last=layout;window.midnight?.layout(a.rail,a.vertical,a.minimal,a.accent,a.opacity)}
}
async function wall(){
 const n=++seq;
 clearTimeout(timer);
 let w=a.wall,id=a.photo;
 if(a.rotate){
 const ms=a.rotate*60000,slot=Math.floor(Date.now()/ms);
 if(photos.length>1){w='photo';id=photos[slot%photos.length]}
 else w=['mono','alpine','aurora','dusk'][slot%4];
 if(!document.hidden)timer=setTimeout(wall,ms-Date.now()%ms+30)
 }
 let next;
 if(w==='photo'){
 if(!db)return;
 const req=db.transaction('pics').objectStore('pics').get(+id);
 const file=await new Promise(r=>{req.onsuccess=()=>r(req.result);req.onerror=()=>r(null)});
 if(n!==seq)return;
 if(file){next=URL.createObjectURL(file);el('pictures').value=id}else w='mono'
 }
 if(url)URL.revokeObjectURL(url);url=next;
 document.body.style.setProperty('--photo',url?'url("'+url+'")':'');
 document.body.dataset.wall=w;markWalls()
}
function update(){apply();wall()}
for(const id of controls)el(id).oninput=e=>{
 const c=e.target;
 a[id]=c.type==='checkbox'?c.checked:c.type==='range'||id==='rotate'?+c.value:c.value;
 apply();if(id==='rotate')wall()
};
el('done').onclick=()=>{el('panel').classList.remove('open');el('customise').focus()};
function preset(p){a={...base};if(p==='black')Object.assign(a,{wall:'black',blur:0,opacity:0});if(p==='minimal')a.minimal=true;update()}
el('reset').onclick=()=>preset('mono');
document.querySelectorAll('[data-p]').forEach(c=>c.onclick=()=>preset(c.dataset.p));
document.querySelectorAll('[data-w]').forEach(c=>c.onclick=()=>{a.wall=c.dataset.w;a.rotate=0;update()});
function showPhotos(){
 el('pictures').replaceChildren(new Option('Choose a photo',''),...photos.map((id,i)=>new Option('Photo '+(i+1),id)));
 el('pictures').hidden=!photos.length;wall()
}
el('pictures').onchange=e=>{if(e.target.value){a.photo=+e.target.value;a.wall='photo';a.rotate=0;update()}};
const req=indexedDB.open('velo-wallpapers',1);
req.onupgradeneeded=()=>req.result.createObjectStore('pics',{autoIncrement:true});
req.onerror=()=>el('status').textContent='Local picture storage unavailable';
req.onsuccess=()=>{db=req.result;const list=db.transaction('pics').objectStore('pics').getAllKeys();list.onsuccess=()=>{photos=list.result;showPhotos()}};
el('upload').onchange=async e=>{
 try{
 for(const f of e.target.files){
 if(!['image/jpeg','image/png','image/webp'].includes(f.type)||f.size>20000000)throw Error();
 const img=await createImageBitmap(f);img.close();
 const id=await new Promise((resolve,reject)=>{const tx=db.transaction('pics','readwrite'),r=tx.objectStore('pics').add(f);tx.oncomplete=()=>resolve(r.result);tx.onabort=reject});
 photos.push(id);a.photo=id
 }
 if(e.target.files.length){a.wall='photo';a.rotate=0;showPhotos();update()} }catch{el('status').textContent='Could not save photo. Try a PNG, JPG or WebP under 20 MB.'}
 e.target.value=''
};
let from=-1;
const tilesEl=el('tiles'),idx=t=>Array.from(tilesEl.children).indexOf(t.closest('.tile'));
function move(i,j){if(i<0||j<0||i===j||j>=shortcuts.length)return;shortcuts.splice(j,0,shortcuts.splice(i,1)[0]);save();renderTiles();tilesEl.children[j].focus()}
function clear(){tilesEl.querySelectorAll('.target').forEach(x=>x.classList.remove('target'))}
tilesEl.ondragstart=e=>{from=idx(e.target);e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',String(from))};
tilesEl.ondragover=e=>{if(from<0)return;e.preventDefault();clear();e.target.closest('.tile')?.classList.add('target')};
tilesEl.ondrop=e=>{e.preventDefault();clear();move(from,idx(e.target));from=-1};
tilesEl.ondragend=()=>{from=-1;clear()};
tilesEl.onkeydown=e=>{if(e.altKey&&['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();const i=idx(e.target);move(i,i+(e.key==='ArrowLeft'?-1:1))}};
tilesEl.title='Drag shortcuts to reorder, or use Alt + Left / Right';
addEventListener('storage',e=>{
 if(e.key===key&&e.newValue){if(db){const list=db.transaction('pics').objectStore('pics').getAllKeys();list.onsuccess=()=>{photos=list.result;showPhotos()}}a={...base,...JSON.parse(e.newValue)};if(window.midnight)receive(window.midnight.read());else apply(false);wall()}
 if(e.key==='velo-shortcuts'&&e.newValue){shortcuts=JSON.parse(e.newValue);renderTiles()}
});
document.addEventListener('visibilitychange',()=>{if(a.rotate)wall()});

function receive(p){if(!p)return;Object.assign(a,{vertical:p.verticalTabs,rail:p.sidebar,accent:p.accent,minimal:p.minimal,opacity:Math.round(p.glass*100)});apply.last=JSON.stringify([a.rail,a.vertical,a.minimal,a.accent,a.opacity]);apply(false)}
if(window.midnight){receive(window.midnight.read());window.midnight.listen(receive)}

apply(false);wall()
})();



