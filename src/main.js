const { app, BrowserWindow, BrowserView, ipcMain, shell, session, dialog } = require('electron');
const path = require('path');
const fs = require('fs');

const HOME = 'file://' + path.join(__dirname,'newtab.html').replace(/\\/g,'/');
const SEARCH = 'https://duckduckgo.com/?q=';
let win, tabs = [], activeId = null, nextId = 1;
const storeFile = () => path.join(app.getPath('userData'), 'velo-data.json');
let store = { bookmarks: [], history: [], disabledExtensions: [] };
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
    tabs: tabs.map(t=>({id:t.id,title:t.title||'New Tab',url:t.url||'',loading:t.loading,favicon:t.favicon||'',incognito:!!t.incognito})), extensions,
    activeId, bookmarks: store.bookmarks, history: store.history.slice(0,50)
  });
}
function createTab(url,incognito=false){
  const view = new BrowserView({ webPreferences:{ contextIsolation:true, nodeIntegration:false, sandbox:true, partition: incognito?'incognito':undefined } });
  const tab = { id: nextId++, view, title:incognito?'Incognito':'New Tab', url:'', loading:false, favicon:'', incognito };
  tabs.push(tab);
  const wc = view.webContents;
  wc.setWindowOpenHandler(({url})=>{ createTab(url,incognito); return {action:'deny'}; });
  wc.on('did-start-loading',()=>{tab.loading=true;sendState();});
  wc.on('did-stop-loading',()=>{tab.loading=false;tab.title=wc.getTitle();tab.url=wc.getURL();sendState();});
  wc.on('page-title-updated',(_e,t)=>{tab.title=t;sendState();});
  wc.on('page-favicon-updated',(_e,f)=>{tab.favicon=f[0]||'';sendState();});
  const nav = ()=>{ tab.url=wc.getURL(); tab.title=wc.getTitle()||tab.title;
    if(!tab.incognito && tab.url && !tab.url.startsWith('about:') && !tab.url.startsWith('file:')){
      store.history = [{url:tab.url,title:tab.title,at:Date.now()}, ...store.history.filter(h=>h.url!==tab.url)].slice(0,500);
      saveStore();
    } sendState(); };
  wc.on('did-navigate', nav); wc.on('did-navigate-in-page', nav);
  wc.loadURL(normalize(url||HOME));
  activate(tab.id);
  return tab;
}
function activate(id){
  activeId = id;
  for(const t of tabs){ if(t.id===id){ win.setBrowserView(t.view); t.view.setBounds(bounds()); } }
  sendState();
}
function closeTab(id){
  const i = tabs.findIndex(t=>t.id===id); if(i<0) return;
  const [t] = tabs.splice(i,1);
  try{ t.view.webContents.close(); }catch{}
  if(t.incognito && !tabs.some(x=>x.incognito)){ const s=session.fromPartition('incognito'); s.clearStorageData().catch(()=>{}); s.clearCache().catch(()=>{}); }
  if(!tabs.length) return createTab();
  if(activeId===id) activate(tabs[Math.max(0,i-1)].id); else sendState();
}
const active = ()=>tabs.find(t=>t.id===activeId);

function setupUpdater(){
  if(!app.isPackaged) return;
  try{
    const { autoUpdater } = require('electron-updater');
    autoUpdater.autoDownload = true;
    autoUpdater.on('update-downloaded', ()=>{ try{ autoUpdater.quitAndInstall(); }catch(e){} });
    autoUpdater.on('error', ()=>{ fallbackUpdateCheck(); });
    autoUpdater.checkForUpdates().catch(()=>fallbackUpdateCheck());
  }catch(e){ fallbackUpdateCheck(); }
}
// Fallback: plain GitHub releases check, notify only (no fake install)
function fallbackUpdateCheck(){
  try{
    const https=require('https');
    https.get({host:'api.github.com',path:'/repos/ethancoulthard4-code/Velo/releases/latest',headers:{'User-Agent':'Velo'}},res=>{
      let d=''; res.on('data',c=>d+=c); res.on('end',()=>{
        try{ const r=JSON.parse(d); const tag=(r.tag_name||'').replace(/^v/,'');
          if(tag && tag!==app.getVersion() && win) win.webContents.executeJavaScript(`alert('Velo ${tag} is available on GitHub Releases')`).catch(()=>{});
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
  loadStore(); await loadExtensions();
  setupUpdater();
  session.defaultSession.setPermissionRequestHandler((_wc,_p,cb)=>cb(false));
  win = new BrowserWindow({ width:1280, height:820, minWidth:720, minHeight:480,
    backgroundColor:'#07131a', title:'Velo',
    icon: path.join(__dirname,'..','assets','icon.png'),
    webPreferences:{ preload:path.join(__dirname,'preload.js'), contextIsolation:true, nodeIntegration:false } });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname,'index.html'));
  win.on('resize',()=>{ const t=active(); if(t) t.view.setBounds(bounds()); });
  win.webContents.once('did-finish-load',()=>{ createTab();
    if(process.env.VELO_SCREENSHOT){ setTimeout(async()=>{ try{ const img=await win.capturePage(); fs.writeFileSync(process.env.VELO_SCREENSHOT,img.toPNG()); const v=active(); if(v){const vi=await v.view.webContents.capturePage(); fs.writeFileSync(process.env.VELO_SCREENSHOT+'.view.png',vi.toPNG());} }catch(e){console.error(e)} app.quit(); },3500); } });
});
app.on('window-all-closed',()=>app.quit());

ipcMain.handle('tab:new',(_e,url)=>createTab(url).id);
ipcMain.handle('tab:activate',(_e,id)=>activate(id));
ipcMain.handle('tab:close',(_e,id)=>closeTab(id));
ipcMain.handle('nav:go',(_e,input)=>{ const t=active(); if(t) t.view.webContents.loadURL(normalize(input)); });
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
