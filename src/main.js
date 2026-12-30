const { app, BrowserWindow, BrowserView, ipcMain, shell, session, dialog, safeStorage } = require('electron');
// RAM: cap renderer processes + disable unused Chromium features
app.commandLine.appendSwitch('renderer-process-limit','4');
app.commandLine.appendSwitch('disable-features','Translate,MediaRouter,OptimizationHints,AutofillServerCommunication,InterestFeedContentSuggestions,PrivacySandboxSettings4');
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('js-flags','--max-old-space-size=384');
const path = require('path');
const fs = require('fs');

const HOME = 'file://' + path.join(__dirname,'newtab.html').replace(/\\/g,'/');
const SEARCH = 'https://duckduckgo.com/?q=';
let win, tabs = [], activeId = null, nextId = 1;
const storeFile = () => path.join(app.getPath('userData'), 'velo-data.json');
let store = { bookmarks: [], history: [], disabledExtensions: [], theme:'dark' };
let downloads=[]; let waveCookie='', waveUser=null;
const SLEEP_MS=+process.env.VELO_SLEEP_MS||5*60*1000, MAX_LIVE=4;
let extensions=[]; const extDir=()=>path.join(app.getPath('userData'),'extensions');
function loadStore(){ try{ store = JSON.parse(fs.readFileSync(storeFile(),'utf8')); }catch{} }
function saveStore(){ try{ fs.writeFileSync(storeFile(), JSON.stringify(store)); }catch{} }

function normalize(input){
  input = (input||'').trim(); if(!input) return HOME;
  if(/^(https?|file):\/\//i.test(input)) return input;
  if(/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(input) && !input.includes(' ')) return 'https://'+input;
  return SEARCH + encodeURIComponent(input);
}
function bounds(){
  const [w,h] = win.getContentSize();
  return { x:50, y:92, width:w-50, height:h-92 };
}
function sendState(){
  if(!win) return;
  win.webContents.send('state', {
    tabs: tabs.map(t=>({id:t.id,title:t.title||'New Tab',url:t.url||'',loading:t.loading,favicon:t.favicon||'',incognito:!!t.incognito,sleeping:!!t.sleeping})), extensions,
    activeId, bookmarks: store.bookmarks, history: store.history.slice(0,50), downloads, theme:store.theme||'dark', waveUser
  });
}
function attachView(tab){
  const view = new BrowserView({ webPreferences:{ contextIsolation:true, nodeIntegration:false, sandbox:true, spellcheck:false, backgroundThrottling:true, partition: tab.incognito?'incognito':undefined } });
  tab.view=view; tab.sleeping=false;
  const wc = view.webContents;
  wc.setWindowOpenHandler(({url})=>{ createTab(url,tab.incognito); return {action:'deny'}; });
  wc.on('did-start-loading',()=>{tab.loading=true;sendState();});
  wc.on('did-stop-loading',()=>{tab.loading=false;tab.title=wc.getTitle()||tab.title;tab.url=wc.getURL();sendState();});
  wc.on('page-title-updated',(_e,t)=>{tab.title=t;sendState();});
  wc.on('page-favicon-updated',(_e,f)=>{tab.favicon=f[0]||'';sendState();});
  const nav = ()=>{ tab.url=wc.getURL(); tab.title=wc.getTitle()||tab.title;
    if(!tab.incognito && tab.url && !tab.url.startsWith('about:') && !tab.url.startsWith('file:')){
      store.history = [{url:tab.url,title:tab.title,at:Date.now()}, ...store.history.filter(h=>h.url!==tab.url)].slice(0,500);
      saveStore();
    } sendState(); };
  wc.on('did-navigate', nav); wc.on('did-navigate-in-page', nav);
  wc.loadURL(tab.url||HOME);
}
function sleepTab(tab){
  if(!tab||tab.id===activeId||!tab.view||tab.sleeping) return;
  try{ tab.url=tab.view.webContents.getURL()||tab.url; tab.title=tab.view.webContents.getTitle()||tab.title; }catch{}
  try{ tab.view.webContents.close(); }catch{}
  tab.view=null; tab.sleeping=true; tab.loading=false; sendState();
}
function enforceLiveLimit(){
  const live=tabs.filter(t=>t.view&&t.id!==activeId).sort((a,b)=>a.lastUsed-b.lastUsed);
  while(tabs.filter(t=>t.view).length>MAX_LIVE && live.length) sleepTab(live.shift());
}
setInterval(()=>{ const now=Date.now(); for(const t of tabs) if(t.id!==activeId&&now-t.lastUsed>SLEEP_MS) sleepTab(t); }, Math.min(30000,Math.max(500,SLEEP_MS)));
function createTab(url,incognito=false){
  const tab = { id: nextId++, view:null, title:incognito?'Incognito':'New Tab', url:normalize(url||HOME), loading:false, favicon:'', incognito, sleeping:false, lastUsed:Date.now() };
  tabs.push(tab); attachView(tab); activate(tab.id); enforceLiveLimit();
  return tab;
}
function activate(id){
  activeId = id;
  const t=tabs.find(x=>x.id===id); if(!t) return;
  t.lastUsed=Date.now();
  if(!t.view) attachView(t);
  win.setBrowserView(t.view); t.view.setBounds(bounds());
  enforceLiveLimit(); sendState();
}
function closeTab(id){
  const i = tabs.findIndex(t=>t.id===id); if(i<0) return;
  const [t] = tabs.splice(i,1);
  try{ t.view?.webContents.close(); }catch{}
  if(t.incognito && !tabs.some(x=>x.incognito)){ const s=session.fromPartition('incognito'); s.clearStorageData().catch(()=>{}); s.clearCache().catch(()=>{}); }
  if(!tabs.length) return createTab();
  if(activeId===id) activate(tabs[Math.max(0,i-1)].id); else sendState();
}
const active = ()=>tabs.find(t=>t.id===activeId);

// Auto-update: electron-updater is primary (download + install in-app).
// The GitHub API check is a last resort, only after electron-updater errors.
let updaterStarted=false, fallbackDone=false;
function cmpVer(a,b){ const pa=String(a).split('.').map(Number), pb=String(b).split('.').map(Number);
  for(let i=0;i<3;i++){ if((pa[i]||0)!==(pb[i]||0)) return (pa[i]||0)-(pb[i]||0); } return 0; }
function setupUpdater(){
  if(!app.isPackaged || updaterStarted) return;
  updaterStarted=true;
  let autoUpdater;
  try{ ({ autoUpdater } = require('electron-updater')); }
  catch(e){ console.error('updater load failed',e); return fallbackUpdateCheck(); }
  autoUpdater.autoDownload=false;           // ask first, then download
  autoUpdater.autoInstallOnAppQuit=true;    // if they pick Later, installs on quit
  autoUpdater.allowDowngrade=false;
  autoUpdater.on('update-available', async info=>{
    const r=await dialog.showMessageBox(win,{type:'info',title:'Velo update available',
      message:`Velo ${info.version} is available`,detail:'Download it now? It installs when you restart Velo.',
      buttons:['Download now','Later'],defaultId:0,cancelId:1});
    if(r.response===0){ try{ await autoUpdater.downloadUpdate(); }catch(e){ fallbackUpdateCheck(); } }
  });
  autoUpdater.on('download-progress',p=>{ if(win) win.setProgressBar((p.percent||0)/100); });
  autoUpdater.on('update-downloaded', async info=>{
    if(win) win.setProgressBar(-1);
    const r=await dialog.showMessageBox(win,{type:'info',title:'Velo update ready',
      message:`Velo ${info.version} downloaded`,detail:'Restart Velo now to install it?',
      buttons:['Restart and install','Later'],defaultId:0,cancelId:1});
    if(r.response===0) autoUpdater.quitAndInstall(false,true);
  });
  autoUpdater.on('error',err=>{ console.error('autoUpdater error',err); if(win) win.setProgressBar(-1); fallbackUpdateCheck(); });
  // checkForUpdates rejects on error too; the 'error' handler above owns fallback (once)
  autoUpdater.checkForUpdates().catch(()=>{});
}
// Fallback only: electron-updater failed, so just point at the release page.
function fallbackUpdateCheck(){
  if(fallbackDone) return; fallbackDone=true;
  try{
    const https=require('https');
    https.get({host:'api.github.com',path:'/repos/ethancoulthard4-code/Velo/releases/latest',headers:{'User-Agent':'Velo'}},res=>{
      let d=''; res.on('data',c=>d+=c); res.on('end',async()=>{
        try{ const r=JSON.parse(d); const tag=(r.tag_name||'').replace(/^v/,'');
          if(tag && cmpVer(tag,app.getVersion())>0 && win){
            const x=await dialog.showMessageBox(win,{type:'info',title:'Velo update available',
              message:`Velo ${tag} is available`,detail:'Automatic update hit a problem. Download the installer from GitHub Releases?',
              buttons:['Open GitHub Releases','Later'],defaultId:0,cancelId:1});
            if(x.response===0) shell.openExternal('https://github.com/ethancoulthard4-code/Velo/releases/latest');
          }
        }catch(e){}
      });
    }).on('error',()=>{});
  }catch(e){}
}
async function loadExtensions(){
  extensions=[];
  try{ fs.mkdirSync(extDir(),{recursive:true});
    for(const name of fs.readdirSync(extDir())){
      const dir=path.join(extDir(),name);
      try{ const man=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'),'utf8'));
        const enabled=!store.disabledExtensions.includes(name);
        let id='';
        if(enabled){ try{ const ext=await session.defaultSession.loadExtension(dir,{allowFileAccess:true}); id=ext.id; }catch(e){} }
        extensions.push({name:man.name||name,version:man.version||'',manifestVersion:man.manifest_version||2,enabled,id,dir:name,description:man.description||''});
      }catch(e){}
    }
  }catch(e){}
  sendState();
}
app.whenReady().then(async ()=>{
  loadStore(); await loadExtensions(); loadWaveSession();
  for(const ses of [session.defaultSession, session.fromPartition('incognito')]) ses.on('will-download',(_e,item)=>{
    const dir=app.getPath('downloads'); let name=item.getFilename()||'download'; let dest=path.join(dir,name); let n=1;
    while(fs.existsSync(dest)){ const ext=path.extname(name); dest=path.join(dir,path.basename(name,ext)+' ('+(n++)+')'+ext); }
    item.setSavePath(dest);
    const d={id:Date.now()+Math.random(),name:path.basename(dest),path:dest,total:item.getTotalBytes(),received:0,state:'progressing',at:Date.now()};
    downloads=[d,...downloads].slice(0,50); sendState();
    item.on('updated',(_e,st)=>{d.received=item.getReceivedBytes();d.total=item.getTotalBytes();d.state=st;sendState();});
    item.once('done',(_e,st)=>{d.received=item.getReceivedBytes();d.state=st;sendState();});
  });
  session.defaultSession.setPermissionRequestHandler((_wc,_p,cb)=>cb(false));
  win = new BrowserWindow({ width:1280, height:820, minWidth:720, minHeight:480,
    backgroundColor:'#07131a', title:'Velo',
    icon: path.join(__dirname,'..','assets','icon.png'),
    webPreferences:{ preload:path.join(__dirname,'preload.js'), contextIsolation:true, nodeIntegration:false } });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname,'index.html'));
  win.on('resize',()=>{ const t=active(); if(t) t.view.setBounds(bounds()); });
  win.webContents.once('did-finish-load',()=>{ createTab(); setTimeout(setupUpdater,1500);
    if(process.env.VELO_BENCH){ const heavy='data:text/html,<script>window.a=[];for(let i=0;i<40;i++)a.push(new Array(250000).fill(i));document.title="heavy"</script>heavy';
      for(let i=0;i<7;i++) createTab(heavy);
      setTimeout(()=>{ const m=app.getAppMetrics(); const kb=m.reduce((a,x)=>a+(x.memory?.workingSetSize||0),0);
        console.log('VELO_BENCH '+JSON.stringify({processes:m.length,rssMB:Math.round(kb/1024),types:m.map(x=>x.type),tabs:tabs.length,live:tabs.filter(t=>t.view).length,sleeping:tabs.filter(t=>t.sleeping).length})); app.quit(); },9000); }
    if(process.env.VELO_SCREENSHOT){ setTimeout(async()=>{ try{ const img=await win.capturePage(); fs.writeFileSync(process.env.VELO_SCREENSHOT,img.toPNG()); const v=active(); if(v){const vi=await v.view.webContents.capturePage(); fs.writeFileSync(process.env.VELO_SCREENSHOT+'.view.png',vi.toPNG());} }catch(e){console.error(e)} app.quit(); },3500); } });
});
app.on('window-all-closed',()=>app.quit());

ipcMain.handle('tab:new',(_e,url)=>createTab(url).id);
ipcMain.handle('tab:activate',(_e,id)=>activate(id));
ipcMain.handle('tab:close',(_e,id)=>closeTab(id));
ipcMain.handle('nav:go',(_e,input)=>{ const t=active(); if(t){ if(!t.view)attachView(t); t.url=normalize(input); t.view.webContents.loadURL(t.url);} });
ipcMain.handle('nav:back',()=>{ const wc=active()?.view.webContents; if(wc?.canGoBack()) wc.goBack(); });
ipcMain.handle('nav:forward',()=>{ const wc=active()?.view.webContents; if(wc?.canGoForward()) wc.goForward(); });
ipcMain.handle('nav:reload',()=>active()?.view.webContents.reload());
ipcMain.handle('nav:stop',()=>active()?.view.webContents.stop());
ipcMain.handle('nav:home',()=>active()?.view.webContents.loadURL(HOME));
ipcMain.handle('bookmark:toggle',()=>{
  const t=active(); if(!t?.url||t.incognito) return;
  const i=store.bookmarks.findIndex(b=>b.url===t.url);
  if(i>=0) store.bookmarks.splice(i,1); else store.bookmarks.push({url:t.url,title:t.title});
  saveStore(); sendState();
});
ipcMain.handle('bookmark:remove',(_e,url)=>{ store.bookmarks=store.bookmarks.filter(b=>b.url!==url); saveStore(); sendState(); });
ipcMain.handle('history:clear',()=>{ store.history=[]; saveStore(); sendState(); });
ipcMain.handle('external',(_e,url)=>shell.openExternal(url));

ipcMain.handle('tab:newIncognito',()=>createTab(null,true).id);
ipcMain.handle('ext:loadUnpacked',async()=>{
  const r=await dialog.showOpenDialog(win,{properties:['openDirectory'],title:'Select unpacked extension folder (contains manifest.json)'});
  if(r.canceled||!r.filePaths[0]) return {ok:false};
  const src=r.filePaths[0];
  try{ JSON.parse(fs.readFileSync(path.join(src,'manifest.json'),'utf8')); }catch(e){ return {ok:false,error:'No valid manifest.json in that folder'}; }
  const dest=path.join(extDir(),path.basename(src)+'-'+Date.now());
  fs.cpSync(src,dest,{recursive:true});
  await loadExtensions(); return {ok:true};
});
ipcMain.handle('ext:toggle',async(_e,dir)=>{
  const i=store.disabledExtensions.indexOf(dir);
  if(i>=0) store.disabledExtensions.splice(i,1); else store.disabledExtensions.push(dir);
  saveStore();
  // Electron cannot unload extensions at runtime; disabling takes full effect on restart
  await loadExtensions(); return {restartNeeded:true};
});
ipcMain.handle('ext:remove',async(_e,dir)=>{
  try{ fs.rmSync(path.join(extDir(),dir),{recursive:true,force:true}); }catch(e){}
  store.disabledExtensions=store.disabledExtensions.filter(d=>d!==dir); saveStore();
  await loadExtensions(); return {restartNeeded:true};
});

ipcMain.handle('sync:export',async()=>{
  const r=await dialog.showSaveDialog(win,{defaultPath:'velo-sync.json',filters:[{name:'JSON',extensions:['json']}]});
  if(r.canceled) return {ok:false};
  fs.writeFileSync(r.filePath,JSON.stringify({app:'velo',version:1,exportedAt:new Date().toISOString(),bookmarks:store.bookmarks,history:store.history,disabledExtensions:store.disabledExtensions},null,2));
  return {ok:true};
});
ipcMain.handle('sync:import',async()=>{
  const r=await dialog.showOpenDialog(win,{properties:['openFile'],filters:[{name:'JSON',extensions:['json']}]});
  if(r.canceled||!r.filePaths[0]) return {ok:false};
  try{ const d=JSON.parse(fs.readFileSync(r.filePaths[0],'utf8'));
    if(d.app!=='velo') return {ok:false};
    store.bookmarks=d.bookmarks||[]; store.history=d.history||[]; store.disabledExtensions=d.disabledExtensions||[];
    saveStore(); sendState(); return {ok:true};
  }catch(e){ return {ok:false}; }
});

// Theme
ipcMain.handle('theme:toggle',()=>{ store.theme=store.theme==='light'?'dark':'light'; saveStore(); sendState(); return store.theme; });
// Downloads
ipcMain.handle('dl:open',(_e,p)=>shell.openPath(p));
ipcMain.handle('dl:show',(_e,p)=>shell.showItemInFolder(p));
ipcMain.handle('dl:clear',()=>{downloads=downloads.filter(d=>d.state==='progressing');sendState();});
// Wave AI via Echo API — sign-in required, session cookie encrypted at rest, no keys embedded
const ECHO='https://echochatuk.pages.dev';
function waveFile(){return path.join(app.getPath('userData'),'velo-wave.bin');}
function loadWaveSession(){ try{ const raw=fs.readFileSync(waveFile()); const txt=safeStorage.isEncryptionAvailable()?safeStorage.decryptString(raw):raw.toString(); const d=JSON.parse(txt); waveCookie=d.cookie||''; waveUser=d.user||null; }catch{} }
function saveWaveSession(){ try{ const txt=JSON.stringify({cookie:waveCookie,user:waveUser}); fs.writeFileSync(waveFile(), safeStorage.isEncryptionAvailable()?safeStorage.encryptString(txt):Buffer.from(txt)); }catch{} }
function echoReq(pathname,body,cookie){
  return new Promise((resolve,reject)=>{
    const https=require('https'); const data=JSON.stringify(body||{});
    const req=https.request(ECHO+pathname,{method:'POST',headers:{'content-type':'application/json','content-length':Buffer.byteLength(data),...(cookie?{cookie}:{})}},res=>{
      let d='';res.on('data',c=>d+=c);res.on('end',()=>{let j={};try{j=JSON.parse(d)}catch{} resolve({status:res.statusCode,json:j,setCookie:res.headers['set-cookie']||[]});});
    }); req.on('error',reject); req.end(data);
  });
}
ipcMain.handle('wave:login',async(_e,{username,password,code,challengeToken})=>{
  try{
    const r=challengeToken?await echoReq('/api/login/2fa',{challengeToken,code}):await echoReq('/api/login',{username,password});
    if(r.json.twoFactorRequired) return {ok:false,twoFactor:true,challengeToken:r.json.challengeToken};
    if(r.status!==200||!r.json.user) return {ok:false,error:r.json.error||'Sign-in failed'};
    const c=r.setCookie.find(x=>x.startsWith('echo_session=')); if(!c) return {ok:false,error:'No session returned'};
    waveCookie=c.split(';')[0]; waveUser=r.json.user.username||username; saveWaveSession(); sendState();
    return {ok:true,user:waveUser};
  }catch(e){ return {ok:false,error:'Network error'}; }
});
ipcMain.handle('wave:logout',()=>{waveCookie='';waveUser=null;saveWaveSession();sendState();return{ok:true};});
ipcMain.handle('wave:chat',async(_e,{message,history})=>{
  if(!waveCookie) return {ok:false,error:'Sign in to Echo first'};
  try{ const r=await echoReq('/api/wave/chat',{message,history:history||[]},waveCookie);
    if(r.status===401){waveCookie='';waveUser=null;saveWaveSession();sendState();return{ok:false,error:'Session expired — sign in again'};}
    if(r.status!==200) return {ok:false,error:r.json.error||'Wave error'};
    return {ok:true,reply:r.json.reply||'',mode:r.json.mode};
  }catch(e){ return {ok:false,error:'Network error'}; }
});
