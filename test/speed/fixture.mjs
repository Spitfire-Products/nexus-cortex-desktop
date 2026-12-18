// test/speed/fixture.mjs — the X11 fixture for the speed benchmark and the settle-quality test: a private Xvfb display + one Chromium --app window showing a
// small "application" (menu bar, a 4-field contact dialog, a button grid, a text area, Open / Save As dialogs, a Go button that repaints a panel after a KNOWN delay).
// Every effect is reported to a local HTTP server, so a task is verified from the PRIMARY (what the app received), never from a screenshot.
// Geometry is fixed: the window sits at 0,0 on a 1280x800 display with no window manager, so CSS px = screen px = screenshot px (maxWidth 1280).
import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const GEOM = {
  field: [[520, 154], [520, 204], [520, 254], [520, 304]], ok: [520, 360], dialogRegion: [280, 100, 700, 400],
  button: i => [770 + 100 * (i % 5), 78 + 50 * Math.floor(i / 5)], go: [780, 330], anim: [900, 330], panelRegion: [730, 370, 1230, 570], panelProbe: [900, 470],
  textarea: [490, 590], fileMenu: [24, 15], exportItem: [60, 75], historyItem: [190, 105],
  openList: [640, 250], openButton: [640, 340], saveField: [640, 290], saveButton: [640, 340],
  colorOld: '#3a3a8c', colorNew: '#cc6633',
};
export const findChromium = () => {
  if (process.env.NEXUS_FIXTURE_CHROMIUM) return process.env.NEXUS_FIXTURE_CHROMIUM;
  for (const c of ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable']) { for (const d of (process.env.PATH ?? '').split(':')) { try { fs.accessSync(path.join(d, c), fs.constants.X_OK); return path.join(d, c); } catch { /* next */ } } }
  return null;
};
const PAGE = (caret) => `<!doctype html><title>Fixture App</title><meta charset=utf-8>
<style>*{box-sizing:border-box}body{margin:0;width:1280px;height:800px;overflow:hidden;font:16px sans-serif;background:#e8e8f0;position:relative;${caret ? '' : 'caret-color:transparent;'}}
.a{position:absolute}.m{position:absolute;background:#fff;border:1px solid #888;display:none}.m div{height:30px;line-height:30px;padding-left:10px}
input,textarea,button{font:16px sans-serif}.dlg{position:absolute;background:#fff;border:2px solid #557;display:none;z-index:9}</style>
<div class=a style="left:0;top:0;width:1280px;height:30px;background:#ccd"><span class=a style="left:12px;top:6px">File</span><span class=a style="left:70px;top:6px">Edit</span></div>
<div id=mFile class=m style="left:8px;top:30px;width:140px"><div>Open…</div><div id=mExport>Export ▸</div><div>Quit</div></div>
<div id=mSub class=m style="left:148px;top:60px;width:140px"><div>Summary</div><div>History</div></div>
<div class=a style="left:280px;top:100px;width:420px;height:300px;background:#fff;border:2px solid #557" id=contact>
 <div class=a style="left:10px;top:8px">New contact</div>
 <div class=a style="left:10px;top:44px">Name</div><input id=f0 autocomplete=off class=a style="left:100px;top:40px;width:280px;height:28px">
 <div class=a style="left:10px;top:94px">Surname</div><input id=f1 autocomplete=off class=a style="left:100px;top:90px;width:280px;height:28px">
 <div class=a style="left:10px;top:144px">Email</div><input id=f2 autocomplete=off class=a style="left:100px;top:140px;width:280px;height:28px">
 <div class=a style="left:10px;top:194px">City</div><input id=f3 autocomplete=off class=a style="left:100px;top:190px;width:280px;height:28px">
 <button id=ok class=a style="left:150px;top:244px;width:120px;height:32px">OK</button></div>
<div id=grid></div>
<button id=go class=a style="left:730px;top:312px;width:100px;height:36px">Go</button><button id=anim class=a style="left:850px;top:312px;width:100px;height:36px">Anim</button>
<div id=panel class=a style="left:730px;top:370px;width:500px;height:200px;background:${GEOM.colorOld}"></div>
<textarea id=ta class=a style="left:280px;top:440px;width:420px;height:300px"></textarea>
<div id=dOpen class=dlg style="left:380px;top:200px;width:520px;height:180px"><div class=a style="left:10px;top:8px">Open</div><div id=oItem class=a style="left:250px;top:40px;width:120px;height:30px;border:1px solid #99a;padding:4px">data.csv</div><input id=oName autocomplete=off class=a style="left:20px;top:75px;width:480px;height:30px"><button id=oBtn class=a style="left:200px;top:130px;width:120px;height:32px">Open</button></div>
<div id=dSave class=dlg style="left:380px;top:200px;width:520px;height:180px"><div class=a style="left:10px;top:8px">Save As</div><input id=sName autocomplete=off class=a style="left:20px;top:75px;width:480px;height:30px"><button id=sBtn class=a style="left:200px;top:130px;width:120px;height:32px">Save</button></div>
<script>
const $=id=>document.getElementById(id); let doc=null, menu='';
const post=(o)=>fetch('/e',{method:'POST',body:JSON.stringify(Object.assign({t:Date.now()},o))});
function title(t){document.title=t;}
function init(){ doc=null; menu=''; title('Fixture App'); for(const id of ['f0','f1','f2','f3','ta','oName','sName'])$(id).value=''; $('contact').style.display='block';
  for(const id of ['mFile','mSub','dOpen','dSave'])$(id).style.display='none'; $('panel').style.background='${GEOM.colorOld}'; document.activeElement&&document.activeElement.blur(); }
function closeMenus(){ $('mFile').style.display='none'; $('mSub').style.display='none'; menu=''; }
function pick(path){ post({type:'menu',path}); closeMenus(); }
function openFile(){ closeMenus(); $('dOpen').style.display='block'; title('Open'); $('oName').value=''; $('oName').focus(); }
function doOpen(name){ if(!name) return; $('dOpen').style.display='none'; doc=name; title(name+' — Fixture'); post({type:'open',name}); }
function openSave(){ closeMenus(); if($('dSave').style.display==='block') return; $('dSave').style.display='block'; title('Save As'); $('sName').value=''; $('sName').focus(); }
function doSave(name){ if(!name) return; $('dSave').style.display='none'; title(doc?doc+' — Fixture':'Fixture App'); post({type:'save',name,from:doc,text:$('ta').value.length}); }
(function(){ const g=$('grid'); for(let i=0;i<20;i++){ const b=document.createElement('button'); b.className='a'; b.textContent='b'+(i+1); b.style.cssText='left:'+(730+100*(i%5))+'px;top:'+(60+50*Math.floor(i/5))+'px;width:80px;height:36px'; b.onclick=()=>post({type:'click',n:i+1}); g.appendChild(b);} })();
$('mFile').children[0].onclick=()=>openFile(); $('mExport').onclick=()=>{ $('mSub').style.display='block'; menu='sub'; };
$('mSub').children[0].onclick=()=>pick('File>Export>Summary'); $('mSub').children[1].onclick=()=>pick('File>Export>History');
document.querySelector('span').onclick=()=>{ closeMenus(); $('mFile').style.display='block'; menu='file'; };
$('ok').onclick=()=>{ post({type:'contact',fields:[$('f0').value,$('f1').value,$('f2').value,$('f3').value]}); $('contact').style.display='none'; title('Fixture App — saved'); };
$('f3').addEventListener('keydown',e=>{ if(e.key==='Enter') $('ok').click(); });
$('oItem').onclick=()=>{ $('oName').value='data.csv'; }; $('oBtn').onclick=()=>doOpen($('oName').value);
$('oName').addEventListener('keydown',e=>{ if(e.key==='Enter') doOpen($('oName').value); });
$('sBtn').onclick=()=>doSave($('sName').value); $('sName').addEventListener('keydown',e=>{ if(e.key==='Enter') doSave($('sName').value); });
$('go').onclick=async()=>{ const c=Date.now(); post({type:'go'}); const d=(await (await fetch('/cfg')).json()).delay; setTimeout(()=>{ $('panel').style.background='${GEOM.colorNew}'; post({type:'repaint',after:Date.now()-c}); }, Math.max(0,d-(Date.now()-c))); };
$('anim').onclick=async()=>{ post({type:'anim'}); const g=(await (await fetch('/cfg')).json()).gap; const cols=['#4a4a9c','#5a6aac','#8a8a8c','#aa7a5c','${GEOM.colorNew}']; cols.forEach((c,i)=>setTimeout(()=>{ $('panel').style.background=c; if(i===cols.length-1) post({type:'anim_done'}); }, i*g)); };
document.addEventListener('mousedown',e=>post({type:'md',id:e.target.id,x:e.clientX,y:e.clientY}),true); document.addEventListener('focusin',e=>post({type:'fi',id:e.target.id}));
let tt; $('ta').addEventListener('input',()=>{ clearTimeout(tt); tt=setTimeout(()=>post({type:'typed',len:$('ta').value.length,text:$('ta').value}),120); });
document.addEventListener('keydown',e=>{
  if(e.altKey&&e.key==='f'){ e.preventDefault(); closeMenus(); $('mFile').style.display='block'; menu='file'; return; }
  if(menu==='file'&&!e.ctrlKey&&!e.altKey){ if(e.key==='e'){ $('mSub').style.display='block'; menu='sub'; e.preventDefault(); return; } if(e.key==='o'){ openFile(); e.preventDefault(); return; } }
  else if(menu==='sub'&&!e.ctrlKey&&!e.altKey){ if(e.key==='h'){ pick('File>Export>History'); e.preventDefault(); return; } if(e.key==='s'){ pick('File>Export>Summary'); e.preventDefault(); return; } }
  if(e.ctrlKey&&['n','t','N','T'].includes(e.key)){ e.preventDefault(); window.__c=(window.__c||0)+1; window.open('/child?n='+window.__c,'_blank','popup,width=260,height=160,left='+(1300+(window.__c%3)*10)+',top='+(300+(window.__c%5)*30)); post({type:'child',n:window.__c}); }
  if(e.ctrlKey&&e.key==='o'){ e.preventDefault(); openFile(); } if(e.ctrlKey&&e.key==='e'){ e.preventDefault(); openSave(); }
  if(e.key==='Escape') closeMenus();
});
(async()=>{ try{ window.__gen=(await (await fetch('/gen')).json()).gen; init(); post({type:'ready'}); }catch(e){} })();
setInterval(async()=>{ try{ const g=(await (await fetch('/gen')).json()).gen; if(window.__gen!==undefined&&g!==window.__gen){ location.reload(); } }catch(e){} },120);
</script>`;

/** Start Xvfb on `display` + the app. Returns { state(), reset(), setDelay(ms), desktopOptions, stop() }. Throws when Xvfb / xdotool / xwd-or-import / Chromium are missing. */
export async function startFixture({ display = ':121', delay = 700, caret = true, home, blinker = false } = {}) {
  const chromium = findChromium();
  if (!chromium) throw new Error('SKIP: no Chromium on PATH (set NEXUS_FIXTURE_CHROMIUM)');
  const events = []; let gen = 1, cfg = { delay, gap: 60 };
  const server = http.createServer((req, res) => {
    const send = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.method === 'POST' && req.url === '/e') { let b = ''; req.on('data', c => b += c); req.on('end', () => { try { events.push(JSON.parse(b)); } catch { /* ignore */ } res.writeHead(204); res.end(); }); return; }
    if (req.url === '/blink') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>Busy Window</title><body style="margin:0"><script>let i=0;setInterval(()=>{document.body.style.background="rgb("+(i%256)+","+((i>>8)%256)+","+((i*7)%256)+")";i++;},100);</script>'); return; }
    if (req.url.startsWith('/child')) { const n = req.url.split('n=')[1] ?? '0'; res.writeHead(200, { 'content-type': 'text/html' }); res.end(`<!doctype html><title>Child ${n}</title><body style="margin:0;background:#cde">child ${n}</body>`); return; }
    if (req.url === '/gen') return send({ gen });
    if (req.url === '/cfg') return send(cfg);
    if (req.url === '/state') return send({ events });
    res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE(caret));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const dir = home ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nx-fixture-'));
  const env = { ...process.env, DISPLAY: display };
  const xvfb = spawn('Xvfb', [display, '-screen', '0', `${blinker ? 1920 : 1280}x800x24`, '-nolisten', 'tcp'], { stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { execFileSync('xdotool', ['getdisplaygeometry'], { env, stdio: 'ignore' }); break; } catch { await new Promise(r => setTimeout(r, 150)); } }
  const chrome = spawn(chromium, ['--no-sandbox', '--test-type', '--no-first-run', '--disable-gpu', '--disable-extensions', `--user-data-dir=${path.join(dir, 'prof')}`, '--window-position=0,0', '--window-size=1280,800',
    '--force-device-scale-factor=1', `--app=${url}`], { env, stdio: 'ignore' });
  // rc2: a SECOND window elsewhere on the screen that repaints every 100 ms (a terminal, a clock, a video: a real desktop is never globally still)
  const busy = blinker ? spawn(chromium, ['--no-sandbox', '--test-type', '--no-first-run', '--disable-gpu', '--disable-extensions', `--user-data-dir=${path.join(dir, 'prof2')}`, '--window-position=1300,0', '--window-size=620,800', '--force-device-scale-factor=1', `--app=${url}blink`], { env, stdio: 'ignore' }) : null;
  const waitReady = async (since, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (events.some(e => e.type === 'ready' && e.t >= since)) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
  if (!(await waitReady(0, 30000))) { try { chrome.kill(); xvfb.kill(); server.close(); } catch { /* gone */ } throw new Error('the fixture window never reported ready'); }
  const api = {
    display, url, home: dir, events,
    state() { return { events: events.slice() }; },
    of(type) { return events.filter(e => e.type === type); },
    async reset() { const since = Date.now(); events.length = 0; gen++; const ok = await waitReady(since - 1, 8000); await new Promise(r => setTimeout(r, 120)); return ok; },
    setDelay(ms) { cfg = { ...cfg, delay: ms }; },
    setGap(ms) { cfg = { ...cfg, gap: ms }; },
    desktopOptions: { mode: 'virtual', display, maxWidth: blinker ? 1920 : 1280, apps: [] },
    async stop() { for (const p of [busy, chrome, xvfb].filter(Boolean)) { try { p.kill(); } catch { /* gone */ } } try { server.close(); } catch { /* closed */ } },
  };
  return api;
}
/** The colour of one pixel of a PNG (ImageMagick): '#rrggbb'. */
export function pixelAt(png, x, y) {
  const out = execFileSync('convert', ['png:-', '-crop', '1x1+' + x + '+' + y, '+repage', '-depth', '8', '-format', '#%[hex:u.p{0,0}]', 'info:'], { input: png }).toString().trim().toLowerCase();
  return out.slice(0, 7);
}
