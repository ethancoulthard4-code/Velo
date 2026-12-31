// Decodes text-encoded binary assets (wallpaper) after npm install.
// The GitHub connector snapshot only carries UTF-8, so binaries ship as .b64.
const fs=require('fs'),path=require('path');
const dir=path.join(__dirname,'..','assets');
for(const f of fs.readdirSync(dir)){if(f.endsWith('.b64')){const out=path.join(dir,f.slice(0,-4));fs.writeFileSync(out,Buffer.from(fs.readFileSync(path.join(dir,f),'utf8').trim(),'base64'));console.log('extracted',path.basename(out));}}
