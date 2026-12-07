// Test file transfer: relay + device finto (risponde a f.ls e f.get) + viewer.
const { chromium } = require('playwright');
const { WebSocket } = require('ws');
const { spawn } = require('child_process');
const http = require('http'); const fs = require('fs'); const path = require('path');

const PORT=8931, SECRET='testsec', ID='devF';
const FILE_CONTENT = Buffer.from('Contenuto di prova RENKO '.repeat(5000)); // ~125KB → multi-chunk

const web = http.createServer((q,s)=>{ let f=q.url.split('?')[0]; if(f==='/')f='/index.html';
  const fp=path.join(__dirname,f); if(!fs.existsSync(fp)){s.statusCode=404;s.end();return;}
  s.setHeader('content-type', f.endsWith('.css')?'text/css':'text/html'); s.end(fs.readFileSync(fp)); }).listen(8932);
const srv = spawn('node',['../relay/server.js'],{env:{...process.env,RENKO_PORT:String(PORT),RENKO_SECRET:SECRET,RENKO_PLAIN:'1'},stdio:'inherit'});

const b64 = u => Buffer.from(u).toString('base64');

(async()=>{
  await new Promise(r=>setTimeout(r,700));
  const device = new WebSocket(`ws://127.0.0.1:${PORT}/?key=${SECRET}&id=${ID}&role=device`);
  device.on('message',(d,bin)=>{ if(bin) return; const o=JSON.parse(d.toString());
    if(o.t==='f.ls'){ device.send(JSON.stringify({t:'f.ls_res', path:'/sdcard', up:'/', entries:[
        {n:'Download',d:true,s:0},{n:'config.txt',d:false,s:FILE_CONTENT.length}] })); }
    else if(o.t==='f.get'){ device.send(JSON.stringify({t:'f.get_begin',name:'config.txt',size:FILE_CONTENT.length}));
      const CH=48*1024; for(let i=0;i<FILE_CONTENT.length;i+=CH) device.send(JSON.stringify({t:'f.chunk',d:b64(FILE_CONTENT.subarray(i,i+CH))}));
      device.send(JSON.stringify({t:'f.get_end'})); }
  });

  const br=await chromium.launch({args:['--no-sandbox']}); const page=await br.newPage();
  // intercetta i download
  let dlBytes=0; await page.exposeFunction('__dlReport', n=>{ dlBytes=n; });
  await page.goto('http://127.0.0.1:8932/index.html?debug=1');
  await page.evaluate(({p})=>{ localStorage.setItem('rr_relay',p); localStorage.setItem('rr_rkey','testsec'); }, {p:`ws://127.0.0.1:${PORT}`});
  // rimpiazza saveBlob per misurare i byte ricevuti
  await page.evaluate(()=>{ window.__sz=0; const orig=URL.createObjectURL; URL.createObjectURL=(blob)=>{ window.__sz=blob.size; return 'blob:x'; }; });
  await page.evaluate((id)=>{ window.__renko.startSession({device_id:id,name:'Dev F'}); }, ID);
  await new Promise(r=>setTimeout(r,800));
  // apri pannello file (manda f.ls)
  await page.click('#btnFiles');
  await new Promise(r=>setTimeout(r,800));
  const rows = await page.evaluate(()=> document.querySelectorAll('#devList .frow').length);
  // scarica config.txt
  await page.evaluate(()=>{ const b=[...document.querySelectorAll('.act[data-get]')][0]; if(b)b.click(); });
  await new Promise(r=>setTimeout(r,1500));
  const sz = await page.evaluate(()=> window.__sz);
  console.log('\n--- ESITO FILE ---');
  console.log('righe elencate:', rows, '(attese 2)');
  console.log('byte scaricati:', sz, '/ attesi', FILE_CONTENT.length);
  await br.close(); srv.kill(); web.close();
  const ok = rows===2 && sz===FILE_CONTENT.length;
  console.log(ok?'\n==== FILE OK ✅ ====':'\n==== FILE FAIL ❌ ====');
  process.exit(ok?0:1);
})();
