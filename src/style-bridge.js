const {contextBridge,ipcRenderer}=require('electron');
if(process.isMainFrame && location.protocol==='file:' && location.pathname.endsWith('/newtab.html')){
 contextBridge.exposeInMainWorld('midnight',{
 read:()=>ipcRenderer.sendSync('style:read'),
 layout:(...args)=>ipcRenderer.send('style:write',...args),
 listen:fn=>ipcRenderer.on('style:changed',(_,data)=>fn(data))
 });
}
