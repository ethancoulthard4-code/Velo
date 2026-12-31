const { app, BrowserWindow, BrowserView, ipcMain, shell, session, dialog, safeStorage } = require('electron');
// RAM: cap renderer processes + disable unused Chromium features
app.commandLine.appendSwitch('renderer-process-limit','4');
app.commandLine.appendSwitch('disable-features','Translate,MediaRouter,OptimizationHints,AutofillServerCommunication,InterestFeedContentSuggestions,PrivacySandboxSettings4');
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('js-flags','--max-old-space-size=384');
const path = require('path');
const fs = require('fs');
const { Vault, encryptPayload, decryptPayload, generatePassword } = require('./vault-core');

const HOME = 'file://' + path.join(__dirname,'newtab.html').replace(/\\/g,'/');
const SEARCHES = { duckduckgo:'https://duckduckgo.com/?q=', bing:'https://www.bing.com/search?q=' };
const REWARDS_URL='https://rewards.microsoft.com/';
let win, tabs = [], activeId = null, nextId = 1;
const storeFile = () => path.join(app.getPath('userData'), 'velo-data.json');
let store = { bookmarks: [], history: [], disabledExtensions: [], theme:'dark', searchEngine:'duckduckgo' };
let downloads=[]; let waveCookie='', waveUser=null; let uiInset=0;
let vault=null, vaultPrompt=null, syncVersion=0, syncAt=null, masterPw=null;
const vaultFile=()=>path.join(app.getPath('userData'),'velo-vault.json');
const SLEEP_MS=+process.env.VELO_SLEEP_MS||5*60*1000, MAX_LIVE=4;
let extensions=[]; const extDir=()=>path.join(app.getPath('userData'),'extensions');
function loadStore(){ try{ const d=JSON.parse(fs.readFileSync(storeFile(),'utf8')); store={bookmarks:[],history:[],disabledExtensions:[],theme:'dark',searchEngine:'duckduckgo',...d}; if(!SEARCHES[store.searchEngine])store.searchEngine='duckduckgo'; if(!Array.isArray(store.bookmarks))store.bookmarks=[]; if(!Array.isArray(store.history))store.history=[]; if(!Array.isArray(store.disabledExtensions))store.disabledExtensions=[]; }catch{} }
function saveStore(){ try{ fs.writeFileSync(storeFile(), JSON.stringify(store)); }catch{} }

function homeUrl(){ return HOME+'?search='+(store.searchEngine||'duckduckgo'); }
function normalize(input){
  input = (input||'').trim(); if(!input) return homeUrl();
  if(input===HOME||input.startsWith(HOME+'?')) return homeUrl();
  if(/^(https?|file):\/\//i.test(input)||/^(data|about):/i.test(input)) return input;
  if(/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(input) && !input.includes(' ')) return 'https://'+input;
  return (SEARCHES[store.searchEngine]||SEARCHES.duckduckgo) + encodeURIComponent(input);
}
function bounds(){
  const [w,h] = win.getContentSize();
  return { x:50, y:92, width:Math.max(200,w-50-uiInset), height:Math.max(100,h-92) };
}
function applyBounds(){ const t=active(); if(t&&t.view) t.view.setBounds(bounds()); }
function sendState(){
  if(!win) return;
  win.webContents.send('state', {
    tabs: tabs.map(t=>({id:t.id,title:t.title||'New Tab',url:t.url||'',loading:t.loading,favicon:t.favicon||'',incognito:!!t.incognito,sleeping:!!t.sleeping,canGoBack:!!t.view&&t.view.webContents.canGoBack(),canGoForward:!!t.view&&t.view.webContents.canGoForward()})), extensions, version:app.getVersion(),
    activeId, searchEngine:store.searchEngine||'duckduckgo', bookmarks: store.bookmarks, history: store.history.slice(0,50), downloads, theme:store.theme||'dark', waveUser, vault: vault?vault.status():{exists:false,unlocked:false}, vaultPrompt, syncVersion, syncAt
  });
}
function attachView(tab){
  const view = new BrowserView({ webPreferences:{ contextIsolation:true, nodeIntegration:false, sandbox:true, spellcheck:false, backgroundThrottling:true, partition: tab.incognito?'incognito':undefined } });
  tab.view=view; tab.sleeping=false;
  const wc = view.webContents;
  wc.setWindowOpenHandler(({url})=>{ createTab(url,tab.incognito); return {action:'deny'}; });
  wc.on('before-input-event',(e,input)=>{ if(input.type!=='keyDown')return; const k=(input.key||'').toLowerCase();
    if(input.control&&input.shift&&k==='n'){e.preventDefault();createTab(null,true);}
    else if(input.control&&k==='t'){e.preventDefault();createTab();}
    else if(input.control&&k==='w'){e.preventDefault();closeTab(tab.id);}
    else if(input.control&&k==='l'){e.preventDefault();win.webContents.focus();win.webContents.send('focus-addr');}
    else if(input.control&&k==='r'||input.key==='F5'){e.preventDefault();wc.reload();}
    else if(input.alt&&input.key==='ArrowLeft'){e.preventDefault();if(wc.canGoBack())wc.goBack();}
    else if(input.alt&&input.key==='ArrowRight'){e.preventDefault();if(wc.canGoForward())wc.goForward();}
  });
  wc.on('did-start-loading',()=>{tab.loading=true;sendState();});
  wc.on('did-stop-loading',()=>{tab.loading=false;tab.title=wc.getTitle()||tab.title;tab.url=wc.getURL();sendState();checkVaultPrompt(tab);});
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
  const tab = { id: nextId++, view:null, title:incognito?'Incognito':'New Tab', url:normalize(url||homeUrl()), loading:false, favicon:'', incognito, sleeping:false, lastUsed:Date.now() };
  tabs.push(tab); attachView(tab); activate(tab.id); enforceLiveLimit();
  return tab;
}
function activate(id){
  activeId = id;
  const t=tabs.find(x=>x.id===id); if(!t) return;
  t.lastUsed=Date.now();
  if(!t.view) attachView(t);
  if(win){ win.setBrowserView(t.view); t.view.setBounds(bounds()); }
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
  catch(e){ console.error('updater load failed',e); return; }
  autoUpdater.autoDownload=true;            // silent background download, no prompt
  autoUpdater.autoInstallOnAppQuit=true;
  autoUpdater.allowDowngrade=false;
  autoUpdater.on('download-progress',p=>{ if(win){win.setProgressBar((p.percent||0)/100); win.webContents.send('update-progress',Math.round(p.percent||0));} });
  autoUpdater.on('update-downloaded', async info=>{
    if(win){win.setProgressBar(-1); win.webContents.send('update-progress',100);}
    const r=await dialog.showMessageBox(win,{type:'info',title:'Velo update ready',
      message:`Velo ${info.version} is ready`,detail:'Restart now to finish? It installs silently — no wizard.',
      buttons:['Restart now','Later'],defaultId:0,cancelId:1});
    if(r.response===0) autoUpdater.quitAndInstall(true,true); // silent install + relaunch
  });
  autoUpdater.on('error',err=>{ console.error('autoUpdater error',err); if(win) win.setProgressBar(-1); });
  const check=()=>autoUpdater.checkForUpdates().catch(()=>{});
  setTimeout(check,20000); // don't compete with startup
  setInterval(check,4*60*60*1000);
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
  loadStore(); vault=new Vault(vaultFile()); await loadExtensions(); loadWaveSession();
  for(const ses of [session.defaultSession, session.fromPartition('incognito')]) ses.on('will-download',(_e,item)=>{
    const dir=app.getPath('downloads'); let name=item.getFilename()||'download'; let dest=path.join(dir,name); let n=1;
    while(fs.existsSync(dest)){ const ext=path.extname(name); dest=path.join(dir,path.basename(name,ext)+' ('+(n++)+')'+ext); }
    item.setSavePath(dest);
    const d={id:Date.now()+Math.random(),name:path.basename(dest),path:dest,total:item.getTotalBytes(),received:0,state:'progressing',at:Date.now()};
    downloads=[d,...downloads].slice(0,50); sendState();
    item.on('updated',(_e,st)=>{d.received=item.getReceivedBytes();d.total=item.getTotalBytes();d.state=st;sendState();});
    item.once('done',(_e,st)=>{d.received=item.getReceivedBytes();d.state=st;sendState();});
  });
  for(const ses of [session.defaultSession, session.fromPartition('incognito')]) ses.setPermissionRequestHandler((_wc,_p,cb)=>cb(false));
  win = new BrowserWindow({ width:1280, height:820, minWidth:720, minHeight:480,
    backgroundColor:'#07131a', title:'Velo',
    icon: path.join(__dirname,'..','assets','icon.png'),
    webPreferences:{ preload:path.join(__dirname,'preload.js'), contextIsolation:true, nodeIntegration:false } });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname,'index.html'));
  win.on('resize',applyBounds);
  win.webContents.once('did-finish-load',()=>{ createTab(); setTimeout(setupUpdater,1500);
    if(process.env.VELO_BENCH){ const heavy='data:text/html,<script>window.a=[];for(let i=0;i<40;i++)a.push(new Array(250000).fill(i));document.title="heavy"</script>heavy';
      for(let i=0;i<7;i++) createTab(heavy);
      setTimeout(()=>{ const m=app.getAppMetrics(); const kb=m.reduce((a,x)=>a+(x.memory?.workingSetSize||0),0);
        console.log('VELO_BENCH '+JSON.stringify({processes:m.length,rssMB:Math.round(kb/1024),types:m.map(x=>x.type),tabs:tabs.length,live:tabs.filter(t=>t.view).length,sleeping:tabs.filter(t=>t.sleeping).length})); app.quit(); },9000); }

    if(process.env.VELO_BUTTON_TEST){ (async()=>{
      const sleep=ms=>new Promise(r=>setTimeout(r,ms));
      const ev=js=>win.webContents.executeJavaScript(js);
      const R=[]; const check=(name,ok,extra='')=>{R.push({name,ok:!!ok,extra:String(extra)});};
      const click=async id=>{await ev(`document.getElementById('${id}').click()`);await sleep(320);};
      const panelTitle=()=>ev(`document.getElementById('panel').classList.contains('open')?document.getElementById('panel').dataset.t:''`);
      const fullW=()=>win.getContentSize()[0]-50;
      try{
        await sleep(1700); // splash
        check('initial tab',tabs.length===1,tabs.length);
        check('back disabled initially',await ev(`document.getElementById('back').disabled`));
        check('fwd disabled initially',await ev(`document.getElementById('fwd').disabled`));
        for(const [id,title] of [['bm','Bookmarks'],['hist','History'],['dlBtn','Downloads'],['ext','Extensions'],['sync','Sync'],['settingsBtn','Settings'],['vaultBtn','Velo Vault'],['sVault','Velo Vault']]){
          await click(id);
          check(id+' opens '+title,(await panelTitle())===title,await panelTitle());
          check(id+' panel shrinks page view',active().view.getBounds().width<=fullW()-350,active().view.getBounds().width+' vs '+fullW());
          await click(id); // toggle shut (settings/sidebar too)
          check(id+' toggles shut',(await panelTitle())==='',await panelTitle());
        }
        check('page view restored',active().view.getBounds().width===fullW(),active().view.getBounds().width);
        await click('bm'); await click('panelX');
        check('panel X closes',(await panelTitle())==='');
        await click('settingsBtn'); await click('setTheme');
        check('settings theme switch',await ev(`document.body.classList.contains('light')`)===(store.theme==='light'),store.theme);
        await click('setBm'); check('settings->bookmarks',(await panelTitle())==='Bookmarks');
        await ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`);await sleep(120);
        check('Esc closes panel',(await panelTitle())==='');
        await click('star');
        check('star on newtab explains',/Open a web page/.test(await ev(`document.getElementById('toast').textContent`)),await ev(`document.getElementById('toast').textContent`));
        check('no duplicate sidebar bm/hist/dl',await ev(`!document.getElementById('sBm')&&!document.getElementById('sHist')&&!document.getElementById('sDl')&&!document.getElementById('theme')`));
        // Vault end-to-end (isolated userData in test env)
        check('vault create', (await ev(`velo.vaultCreate('test-master-pw-123')`)).ok);
        check('vault add', (await ev(`velo.vaultUpsert({site:'Example',url:'http://127.0.0.1/',username:'ethan',password:'hunter2-secret'})`)).ok);
        const vl=await ev(`velo.vaultList()`);
        check('vault list hides password', vl.ok&&vl.entries.length===1&&!JSON.stringify(vl).includes('hunter2'));
        await ev(`velo.vaultLock()`);
        check('vault wrong pw rejected', !(await ev(`velo.vaultUnlock('wrong-password')`)).ok);
        check('vault unlock', (await ev(`velo.vaultUnlock('test-master-pw-123')`)).ok);
        check('vault file is ciphertext', !require('fs').readFileSync(vaultFile(),'utf8').includes('hunter2'));
        await click('waveBtn');
        check('wave panel opens',await ev(`document.getElementById('wavePanel').classList.contains('open')`));
        check('wave shrinks page view',active().view.getBounds().width<=fullW()-340,active().view.getBounds().width);
        check('wave login form',await ev(`!!document.getElementById('wUser')&&!!document.getElementById('wLogin')`));
        await ev(`document.getElementById('waveInput').value='hi'`); await click('waveSend');
        check('wave send signed-out explains',/Sign in/.test(await ev(`document.getElementById('toast').textContent`)));
        await click('waveBtn');
        check('wave panel closes',!(await ev(`document.getElementById('wavePanel').classList.contains('open')`)));
        const n0=tabs.length; await click('inc');
        check('incognito tab',tabs.length===n0+1&&active().incognito,tabs.length);
        check('incognito badge',await ev(`document.body.classList.contains('incognito')`));
        await ev(`document.querySelector('[data-close="${activeId}"]').click()`);await sleep(200);
        check('close incognito tab',tabs.length===n0,tabs.length);
        await click('new'); check('new tab button',tabs.length===n0+1,tabs.length);
        await ev(`document.querySelector('[data-close="${activeId}"]').click()`);await sleep(200);
        check('close tab button',tabs.length===n0,tabs.length);
        // navigate via address bar to a local page, bookmark it, back/forward
        const srv=require('http').createServer((req,res)=>{res.setHeader('content-type','text/html');res.end(req.url==='/two'?'<title>PageTwo</title>two':'<title>PageOne</title>one');});
        await new Promise(r=>srv.listen(0,'127.0.0.1',r)); const base='http://127.0.0.1:'+srv.address().port;
        await ev(`(()=>{const a=document.getElementById('addr');a.focus();a.value='${base}/one';a.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));})()`);
        await sleep(700);
        check('address bar navigates',/PageOne/.test(active().title),active().title+' '+active().url);
        await click('star');
        check('star bookmarks page',store.bookmarks.some(b=>b.url===active().url),JSON.stringify(store.bookmarks).slice(0,80));
        await click('bm');
        check('bookmark listed',await ev(`document.getElementById('panel').textContent.includes('PageOne')`));
        await ev(`document.querySelector('[data-unbm]').click()`);await sleep(250);
        check('bookmark remove',!store.bookmarks.some(b=>b.url===active().url));
        await click('bm');
        await ev(`velo.vaultUpsert({site:'Local',url:'${base}/one',username:'ethan',password:'hunter2-secret'})`);
        await active().view.webContents.executeJavaScript(`document.body.innerHTML='<form><input name=username><input type=password></form>'`);
        const vid=(await ev(`velo.vaultList()`)).entries.find(e=>e.site==='Local').id;
        check('vault autofill', (await ev(`velo.vaultFill('${vid}')`)).ok);
        check('autofill values', await active().view.webContents.executeJavaScript(`document.querySelector('[name=username]').value+'/'+document.querySelector('[type=password]').value`)==='ethan/hunter2-secret');
        await ev(`velo.go('${base}/two')`);await sleep(700);
        check('back enabled',await ev(`!document.getElementById('back').disabled`));
        await click('back');await sleep(500);
        check('back works',/one|PageOne/.test(active().title+active().url),active().title);
        await click('fwd');await sleep(500);
        check('forward works',/two|PageTwo/.test(active().title+active().url),active().title);
        await click('reload');await sleep(400); check('reload no crash',!!active().view);
        await click('home');await sleep(800);
        check('home goes newtab',/newtab\.html/.test(active().url),active().url);
        await click('sHome');await sleep(400); check('sidebar home',/newtab\.html/.test(active().url));
        // new-tab page itself (script must run: tiles/clock/customise)
        const view=active().view.webContents;
        const nt=await view.executeJavaScript(`({tiles:document.querySelectorAll('.tile').length,clock:document.getElementById('time').textContent,date:document.getElementById('date').textContent})`);
        check('newtab tiles render',nt.tiles>=6,nt.tiles);
        check('newtab clock runs',/\d/.test(nt.clock),nt.clock+' '+nt.date);
        await view.executeJavaScript(`document.getElementById('customise').click()`);
        check('newtab customise opens',await view.executeJavaScript(`document.getElementById('panel').classList.contains('open')`));
        await view.executeJavaScript(`document.querySelector('[data-w="sunset"]').click()`);
        check('newtab wallpaper switch',await view.executeJavaScript(`document.body.dataset.wall`)==='sunset');
        await view.executeJavaScript(`document.querySelector('[data-w="alpine"]').click();document.getElementById('sName').value='TestSite';document.getElementById('sUrl').value='example.org';document.getElementById('sAdd').click()`);
        check('newtab add shortcut',await view.executeJavaScript(`document.querySelectorAll('.tile').length`)===nt.tiles+1);
        await view.executeJavaScript(`document.querySelectorAll('.tile .x')[document.querySelectorAll('.tile .x').length-1].click()`);
        check('newtab remove shortcut',await view.executeJavaScript(`document.querySelectorAll('.tile').length`)===nt.tiles);
        // 1.7.2 alive + Microsoft Rewards
        check('rewards sidebar button',await ev(`!!document.getElementById('sRewards')`));
        const nt2=await view.executeJavaScript(`({tiles:document.querySelectorAll('.tile').length,rewards:[...document.querySelectorAll('.tile')].some(t=>/rewards\\.microsoft\\.com/.test(t.href)),aurora:getComputedStyle(document.querySelector('.wall'),'::before').animationName,stars:getComputedStyle(document.querySelector('.stars')).animationName})`);
        check('newtab rewards tile',nt2.rewards,JSON.stringify(nt2));
        check('newtab aurora animates',/auroraDrift/.test(nt2.aurora),nt2.aurora);
        check('newtab stars twinkle',/twinkle/.test(nt2.stars),nt2.stars);
        await click('settingsBtn');
        check('settings rewards note',await ev(`/Microsoft Rewards/.test(document.getElementById('panel').textContent)&&/sign in/.test(document.getElementById('panel').textContent)`));
        await click('setSearch');
        check('search engine switches to Bing',store.searchEngine==='bing'&&normalize('test query').startsWith('https://www.bing.com/search?q='),store.searchEngine+' '+normalize('test query'));
        await click('setSearch');
        check('search engine switches back',store.searchEngine==='duckduckgo',store.searchEngine);
        await ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`);await sleep(120);
        // keyboard shortcuts while page focused
        const ntabs=tabs.length;
        view.focus(); view.sendInputEvent({type:'keyDown',keyCode:'T',modifiers:['control']});await sleep(350);
        check('Ctrl+T in page',tabs.length===ntabs+1,tabs.length);
        active().view.webContents.focus();
        active().view.webContents.sendInputEvent({type:'keyDown',keyCode:'L',modifiers:['control']});await sleep(250);
        check('Ctrl+L focuses address',await ev(`document.activeElement.id`)==='addr',await ev(`document.activeElement.id`));
      }catch(e){ check('harness completed',false,e.stack||e); }
      const fails=R.filter(r=>!r.ok);
      console.log('VELO_BUTTON_TEST '+JSON.stringify({total:R.length,passed:R.length-fails.length,fails,results:R},null,1));
      app.exit(fails.length?1:0);
    })(); }
    if(process.env.VELO_SCREENSHOT){ setTimeout(async()=>{ try{ const img=await win.capturePage(); fs.writeFileSync(process.env.VELO_SCREENSHOT,img.toPNG()); const v=active(); if(v){const vi=await v.view.webContents.capturePage(); fs.writeFileSync(process.env.VELO_SCREENSHOT+'.view.png',vi.toPNG());} }catch(e){console.error(e)} app.quit(); },3500); } });
});
app.on('window-all-closed',()=>app.quit());

ipcMain.handle('tab:new',(_e,url)=>createTab(url).id);
ipcMain.handle('tab:activate',(_e,id)=>activate(id));
ipcMain.handle('tab:close',(_e,id)=>closeTab(id));
ipcMain.handle('nav:go',(_e,input)=>{ const t=active(); if(t){ if(!t.view)attachView(t); t.url=normalize(input); t.view.webContents.loadURL(t.url);} });
function activeView(){ const t=active(); if(!t) return null; if(!t.view){ attachView(t); if(win){win.setBrowserView(t.view);t.view.setBounds(bounds());} } return t.view; }
ipcMain.handle('nav:back',()=>{ const wc=active()?.view?.webContents; if(wc?.canGoBack()) wc.goBack(); sendState(); });
ipcMain.handle('nav:forward',()=>{ const wc=active()?.view?.webContents; if(wc?.canGoForward()) wc.goForward(); sendState(); });
ipcMain.handle('nav:reload',()=>activeView()?.webContents.reload());
ipcMain.handle('nav:stop',()=>active()?.view?.webContents.stop());
ipcMain.handle('nav:home',()=>{ const t=active(); if(!t) return createTab().id; t.url=homeUrl(); activeView()?.webContents.loadURL(t.url); });
ipcMain.handle('ui:inset',(_e,right)=>{ uiInset=Math.max(0,Math.min(720,+right||0)); applyBounds(); return uiInset; });
ipcMain.handle('bookmark:toggle',()=>{
  const t=active();
  if(!t||!t.url||/^(file|about|data):/.test(t.url)) return {ok:false,error:'Open a web page first, then bookmark it'};
  if(t.incognito) return {ok:false,error:'Bookmarks are off in incognito'};
  const i=store.bookmarks.findIndex(b=>b.url===t.url);
  let bookmarked;
  if(i>=0){ store.bookmarks.splice(i,1); bookmarked=false; }
  else { store.bookmarks.push({url:t.url,title:t.title||t.url}); bookmarked=true; }
  saveStore(); sendState(); return {ok:true,bookmarked};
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
  try{ const target=path.join(extDir(),path.basename(String(dir))); fs.rmSync(target,{recursive:true,force:true}); }catch(e){}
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
ipcMain.handle('search:set',(_e,e)=>{ store.searchEngine=SEARCHES[e]?e:'duckduckgo'; saveStore(); sendState(); return store.searchEngine; });
ipcMain.handle('theme:toggle',()=>{ store.theme=store.theme==='light'?'dark':'light'; saveStore(); sendState(); return store.theme; });
// Downloads
ipcMain.handle('dl:open',(_e,p)=>shell.openPath(p));
ipcMain.handle('dl:show',(_e,p)=>shell.showItemInFolder(p));
ipcMain.handle('dl:clear',()=>{downloads=downloads.filter(d=>d.state==='progressing');sendState();});

// ---- Velo Vault (encrypted local) + Echo-account sync (client-side encrypted) ----
async function checkVaultPrompt(tab){
  try{
    if(!vault||tab.incognito||tab.id!==activeId||!tab.view) return;
    const url=tab.view.webContents.getURL();
    if(!/^https?:/.test(url)) { if(vaultPrompt){vaultPrompt=null;sendState();} return; }
    const hasPw=await tab.view.webContents.executeJavaScript(`!!document.querySelector('input[type=password]')`).catch(()=>false);
    if(!hasPw){ if(vaultPrompt&&vaultPrompt.url===url){vaultPrompt=null;sendState();} return; }
    const matches=vault.unlocked?vault.matchForUrl(url):[];
    vaultPrompt={url,host:new URL(url).hostname,locked:!vault.unlocked,exists:vault.exists(),
      matches:matches.map(e=>({id:e.id,site:e.site,username:e.username}))};
    sendState();
  }catch(e){}
}
ipcMain.handle('vault:status',()=>vault.status());
ipcMain.handle('vault:create',(_e,pw)=>{const r=vault.create(pw);if(r.ok){masterPw=pw;sendState();checkVaultPrompt(active());}return r;});
ipcMain.handle('vault:unlock',(_e,pw)=>{const r=vault.unlock(pw);if(r.ok){masterPw=pw;sendState();checkVaultPrompt(active());}return r;});
ipcMain.handle('vault:lock',()=>{masterPw=null;vaultPrompt=null;const r=vault.lock();sendState();return r;});
ipcMain.handle('vault:list',()=>vault.list());
ipcMain.handle('vault:reveal',(_e,id)=>vault.reveal(id));
ipcMain.handle('vault:upsert',(_e,entry)=>{const r=vault.upsert(entry);sendState();return r;});
ipcMain.handle('vault:remove',(_e,id)=>{const r=vault.remove(id);sendState();return r;});
ipcMain.handle('vault:generate',()=>({ok:true,password:generatePassword(20)}));
ipcMain.handle('vault:fill',async(_e,id)=>{
  const t=active(); if(!t||!t.view) return {ok:false,error:'No page'};
  if(t.incognito) return {ok:false,error:'Vault autofill is off in incognito'};
  const url=t.view.webContents.getURL();
  const entry=vault.matchForUrl(url).find(e=>e.id===id);
  if(!entry) return {ok:false,error:'No matching login for this site (vault locked?)'};
  const ok=await t.view.webContents.executeJavaScript(`(()=>{const u=${JSON.stringify(entry.username)},p=${JSON.stringify(entry.password)};
    const pw=document.querySelector('input[type=password]'); if(!pw) return false;
    const form=pw.closest('form')||document;
    const user=[...form.querySelectorAll('input')].find(i=>/user|email|login/i.test(i.name+' '+i.id+' '+i.autocomplete)||i.type==='email'||i.type==='text');
    const set=(el,v)=>{if(!el)return;const s=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value')?.set;if(s)s.call(el,v);else el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));};
    set(user,u); set(pw,p); pw.focus(); return true;})()`).catch(()=>false);
  return ok?{ok:true}:{ok:false,error:'No password field on this page'};
});
ipcMain.handle('vault:saveFromPage',async()=>{
  const t=active(); if(!t||!t.view) return {ok:false,error:'No page'};
  if(t.incognito) return {ok:false,error:'Not saved in incognito'};
  if(!vault.unlocked) return {ok:false,error:'Unlock Vault first'};
  const url=t.view.webContents.getURL();
  const cred=await t.view.webContents.executeJavaScript(`(()=>{const pw=document.querySelector('input[type=password]');if(!pw||!pw.value)return null;
    const form=pw.closest('form')||document;
    const user=[...form.querySelectorAll('input')].find(i=>/user|email|login/i.test(i.name+' '+i.id+' '+i.autocomplete)||i.type==='email'||i.type==='text');
    return {username:user?user.value:'',password:pw.value};})()`).catch(()=>null);
  if(!cred) return {ok:false,error:'Type your login on the page first, then save'};
  const host=new URL(url).hostname;
  const existing=vault.matchForUrl(url).find(e=>e.username===cred.username);
  const r=vault.upsert({id:existing?.id,site:host,url,username:cred.username,password:cred.password});
  sendState(); return r.ok?{ok:true,site:host}:r;
});
// Sync: payload (vault file + bookmarks/history/theme) encrypted client-side
// with the master password BEFORE upload. Echo only stores an opaque blob.
async function echoSyncReq(method,body){
  const https=require('https');
  return new Promise((resolve,reject)=>{
    const data=body?JSON.stringify(body):null;
    const req=https.request(ECHO+'/api/velo/sync',{method,headers:{'content-type':'application/json',cookie:waveCookie,...(data?{'content-length':Buffer.byteLength(data)}:{})}},res=>{
      let d='';res.on('data',c=>d+=c);res.on('end',()=>{let j={};try{j=JSON.parse(d)}catch{} resolve({status:res.statusCode,json:j});});
    }); req.on('error',reject); req.end(data||undefined);
  });
}
ipcMain.handle('sync:push',async()=>{
  if(!waveCookie) return {ok:false,error:'Sign in to Echo first (Wave panel)'};
  if(!vault.unlocked||!masterPw) return {ok:false,error:'Unlock Vault first — sync is encrypted with your master password'};
  try{
    const payload={app:'velo-sync',v:1,exportedAt:new Date().toISOString(),
      vault:vault.exportRaw(),bookmarks:store.bookmarks,history:store.history.slice(0,500),theme:store.theme};
    const blob=encryptPayload(masterPw,payload);
    const r=await echoSyncReq('PUT',{blob,baseVersion:syncVersion});
    if(r.status===409) return {ok:false,conflict:true,error:'Sync changed on another device — pull first, then push',version:r.json.version};
    if(r.status!==200) return {ok:false,error:r.json.error||('Sync failed ('+r.status+')')};
    syncVersion=r.json.version; syncAt=new Date().toISOString(); sendState();
    return {ok:true,version:syncVersion};
  }catch(e){ return {ok:false,error:'Network error'}; }
});
ipcMain.handle('sync:pull',async()=>{
  if(!waveCookie) return {ok:false,error:'Sign in to Echo first (Wave panel)'};
  if(!masterPw) return {ok:false,error:'Unlock Vault first — sync is encrypted with your master password'};
  try{
    const r=await echoSyncReq('GET');
    if(r.status!==200) return {ok:false,error:r.json.error||('Sync failed ('+r.status+')')};
    if(!r.json.blob){ syncVersion=r.json.version||0; return {ok:false,error:'Nothing synced yet — push from this device first'}; }
    let payload;
    try{ payload=decryptPayload(masterPw,r.json.blob); }
    catch(e){ return {ok:false,error:'Could not decrypt sync — same master password as the other device?'}; }
    if(payload.vault) vault.importRaw(payload.vault);
    if(Array.isArray(payload.bookmarks)) store.bookmarks=payload.bookmarks;
    if(Array.isArray(payload.history)) store.history=payload.history;
    if(payload.theme) store.theme=payload.theme;
    saveStore(); syncVersion=r.json.version||0; syncAt=new Date().toISOString();
    masterPw=null; vaultPrompt=null; sendState();
    return {ok:true,version:syncVersion,note:'Vault replaced and locked — unlock with your master password'};
  }catch(e){ return {ok:false,error:'Network error'}; }
});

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
  try{ const r=await echoReq('/api/wave/chat',{message,history:history||[],clientTime:new Date().toISOString(),timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone||'Europe/London'},waveCookie);
    if(r.status===401){waveCookie='';waveUser=null;saveWaveSession();sendState();return{ok:false,error:'Session expired — sign in again'};}
    if(r.status!==200) return {ok:false,error:r.json.error||'Wave error'};
    return {ok:true,reply:r.json.reply||'',mode:r.json.mode};
  }catch(e){ return {ok:false,error:'Network error'}; }
});
