const { app, BrowserWindow, BrowserView, ipcMain, shell, session } = require('electron');
const path = require('path');
const fs = require('fs');

const HOME = 'file://' + path.join(__dirname,'newtab.html').replace(/\\/g,'/');
const SEARCH = 'https://duckduckgo.com/?q=';
let win, tabs = [], activeId = null, nextId = 1;
const storeFile = () => path.join(app.getPath('userData'), 'velo-data.json');
let store = { bookmarks: [], history: [] };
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
    tabs: tabs.map(t=>({id:t.id,title:t.title||'New Tab',url:t.url||'',loading:t.loading,favicon:t.favicon||''})),
    activeId, bookmarks: store.bookmarks, history: store.history.slice(0,50)
  });
}
function createTab(url){
  const view = new BrowserView({ webPreferences:{ contextIsolation:true, nodeIntegration:false, sandbox:true } });
  const tab = { id: nextId++, view, title:'New Tab', url:'', loading:false, favicon:'' };
  tabs.push(tab);
  const wc = view.webContents;
  wc.setWindowOpenHandler(({url})=>{ createTab(url); return {action:'deny'}; });
  wc.on('did-start-loading',()=>{tab.loading=true;sendState();});
  wc.on('did-stop-loading',()=>{tab.loading=false;tab.title=wc.getTitle();tab.url=wc.getURL();sendState();});
  wc.on('page-title-updated',(_e,t)=>{tab.title=t;sendState();});
  wc.on('page-favicon-updated',(_e,f)=>{tab.favicon=f[0]||'';sendState();});
  const nav = ()=>{ tab.url=wc.getURL(); tab.title=wc.getTitle()||tab.title;
    if(tab.url && !tab.url.startsWith('about:') && !tab.url.startsWith('file:')){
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
app.whenReady().then(()=>{
  loadStore(); setupUpdater();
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
  const t=active(); if(!t?.url) return;
  const i=store.bookmarks.findIndex(b=>b.url===t.url);
  if(i>=0) store.bookmarks.splice(i,1); else store.bookmarks.push({url:t.url,title:t.title});
  saveStore(); sendState();
});
ipcMain.handle('bookmark:remove',(_e,url)=>{ store.bookmarks=store.bookmarks.filter(b=>b.url!==url); saveStore(); sendState(); });
ipcMain.handle('history:clear',()=>{ store.history=[]; saveStore(); sendState(); });
ipcMain.handle('external',(_e,url)=>shell.openExternal(url));
