// Test end-to-end: relay + device finto (stream H264 reale) + viewer (WebCodecs).
// Verifica che il viewer decodifichi e disegni frame.
const { chromium } = require('playwright');
const { WebSocket } = require('ws');
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 8911, SECRET = 'testsec', ID = 'devX';
const H264 = fs.readFileSync('/tmp/test.h264');

// --- static server per il viewer (localhost = contesto sicuro per WebCodecs) ---
const web = http.createServer((q,s)=>{
  let f = q.url.split('?')[0]; if(f==='/') f='/index.html';
  const fp = path.join(__dirname, f);
  if(!fs.existsSync(fp)){ s.statusCode=404; s.end('nf'); return; }
  s.setHeader('content-type', f.endsWith('.css')?'text/css':'text/html');
  s.end(fs.readFileSync(fp));
}).listen(8912);

// --- relay ---
const srv = spawn('node', ['../relay/server.js'], { env:{...process.env, RENKO_PORT:String(PORT), RENKO_SECRET:SECRET, RENKO_PLAIN:'1'}, stdio:'inherit' });

// split Annex-B in access unit: ogni frame = NAL non-VCL accumulati + il primo VCL (1 o 5)
function splitAUs(buf){
  const nals = []; let i=0;
  const starts=[];
  for(let j=0;j+3<buf.length;j++){ if(buf[j]===0&&buf[j+1]===0&&buf[j+2]===1){ starts.push(j); } }
  for(let k=0;k<starts.length;k++){ const s=starts[k], e=(k+1<starts.length)?starts[k+1]:buf.length; nals.push(buf.subarray(s,e)); }
  const aus=[]; let cur=[];
  for(const n of nals){ const type = n[3] & 0x1f; cur.push(n); if(type===1||type===5){ aus.push(Buffer.concat(cur)); cur=[]; } }
  if(cur.length) aus.push(Buffer.concat(cur));
  return aus;
}
const AUS = splitAUs(H264);

(async () => {
  await new Promise(r=>setTimeout(r,700));
  const base = `ws://127.0.0.1:${PORT}/?key=${SECRET}&id=${ID}`;
  // device finto: appena arriva 'start', manda gli AU uno ogni ~80ms, in loop
  const device = new WebSocket(base + '&role=device');
  let streaming=false;
  device.on('message', (d,bin)=>{ if(!bin && d.toString().includes('"start"') && !streaming){ streaming=true; pump(); } });
  async function pump(){
    device.send(JSON.stringify({t:'meta', w:480, h:320}));
    for(let round=0; round<2; round++){
      for(const au of AUS){ if(device.readyState!==1) return; device.send(au,{binary:true}); await new Promise(r=>setTimeout(r,60)); }
    }
  }

  const b = await chromium.launch({ args:['--no-sandbox'] });
  const page = await b.newPage();
  page.on('console', m => { const t=m.text(); if(/err|fail|codec|decode/i.test(t)) console.log('PAGE:', t); });
  await page.goto('http://127.0.0.1:8912/index.html?debug=1');
  await page.evaluate(({base, id})=>{
    localStorage.setItem('rr_relay', base.split('/?')[0]);
    localStorage.setItem('rr_rkey', 'testsec');
  }, { base, id: ID });
  // avvia sessione direttamente
  await page.evaluate((id)=>{ window.__renko.startSession({ device_id:id, name:'Tablet X' }); }, ID);

  await new Promise(r=>setTimeout(r,4000));
  const frames = await page.evaluate(()=> window.__renko.frames);
  const status = await page.evaluate(()=> document.querySelector('#status').textContent);
  console.log('\n--- ESITO VIEWER ---');
  console.log('status:', status);
  console.log('frame decodificati e disegnati:', frames);
  await b.close(); srv.kill(); web.close();
  const ok = frames > 3;
  console.log(ok ? '\n==== VIEWER OK ✅ ====' : '\n==== VIEWER FAIL ❌ ====');
  process.exit(ok?0:1);
})();
