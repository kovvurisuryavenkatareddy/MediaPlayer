// Drives the real app and checks playback, languages and controls.
// Usage: node scripts/smoke-test.mjs [path-to-exe]   (needs ffmpeg on PATH to create the sample movie)
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const root = resolve(import.meta.dirname, '..');
const exe = process.argv[2] ? resolve(process.argv[2]) : require('electron');
const base = process.argv[2] ? [] : [root];
const dir = mkdtempSync(join(tmpdir(), 'player-test-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${JSON.stringify(detail)}`}`); };

const i18n = require('../src/i18n.js');
check('every text has all languages', Object.values(i18n.rows).every((r) => r.length === i18n.order.length && r.every(Boolean)));
const source = ['src/main.js', 'src/ui/ui.js', 'src/ui/index.html'].map((f) => readFileSync(join(root, f), 'utf8')).join('\n');
const used = [...source.matchAll(/(?:\bt\(|notify\(|go\(|data-t="|data-tip=")'?([A-Za-z0-9]+)/g)].map((m) => m[1]);
const known = ['last', 'audio', 'kind', 'key', 'name', 'label', 'k', 'e', 'S', 'ok', 'vlc'];
check('every text key exists', used.every((k) => i18n.rows[k] || known.includes(k)), used.filter((k) => !i18n.rows[k] && !known.includes(k)));

const movie = join(dir, 'movie தமிழ்.mkv'), song = join(dir, 'song.mp3'), extra = join(dir, 'extra.srt');
const srt = (s) => `1\n00:00:00,100 --> 00:00:28,000\n${s}\n`;
writeFileSync(join(dir, 'en.txt.srt'), srt('Hello'));
writeFileSync(join(dir, 'ta.txt.srt'), srt('வணக்கம்'));
writeFileSync(extra, srt('Extra'));
const ff = (...a) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...a]);
ff('-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=30', '-f', 'lavfi', '-i', 'sine=440:d=30', '-f', 'lavfi', '-i', 'sine=880:d=30',
  '-i', join(dir, 'en.txt.srt'), '-i', join(dir, 'ta.txt.srt'), '-map', '0', '-map', '1', '-map', '2', '-map', '3', '-map', '4',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-c:s', 'srt',
  '-metadata:s:a:0', 'language=eng', '-metadata:s:a:1', 'language=tam', '-metadata:s:s:0', 'language=eng', '-metadata:s:s:1', 'language=tam', movie);
ff('-f', 'lavfi', '-i', 'sine=330:d=3', '-metadata', 'title=Short Song', song);

const freePort = () => new Promise((r) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });

const children = new Set();
async function launch(profile, ...files) {
  const port = await freePort();
  const child = spawn(exe, [...base, `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, ...files], { stdio: 'ignore' });
  children.add(child);
  const exited = new Promise((r) => child.once('exit', () => { children.delete(child); r(); }));
  let page;
  for (let i = 0; i < 200 && !page; i++) {
    try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((p) => p.url.endsWith('index.html')); } catch { /* starting */ }
    if (!page) await sleep(150);
  }
  if (!page) { child.kill(); throw new Error('App did not start'); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  const closed = new Promise((r) => { ws.onclose = r; });
  let id = 0;
  const waiting = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); waiting.get(d.id)?.(d); waiting.delete(d.id); };
  const call = (method, params = {}) => new Promise((r) => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || expression);
    return r.result?.result?.value;
  };
  const until = async (expression, ms = 8000) => {
    for (const end = Date.now() + ms; Date.now() < end;) { if (await run(expression)) return true; await sleep(100); }
    return false;
  };
  const shot = async (file) => writeFileSync(file, Buffer.from((await call('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
  if (!await until('document.body?.dataset.ready === "1"', 20000)) throw new Error('Interface did not become ready');
  const quit = async () => {
    // Without /F this sends the same close request as clicking the window's X.
    try { execFileSync('taskkill', ['/PID', String(child.pid)], { stdio: 'ignore' }); } catch { /* reported below */ }
    // The connection drops when the app itself has shut down. Windows can take longer to
    // remove the finished process, so that is reported but is not an app failure.
    const start = Date.now();
    const ok = await Promise.race([closed.then(() => true), sleep(8000).then(() => false)]);
    if (ok) console.log(`      app shut down in ${Date.now() - start} ms`);
    const gone = await Promise.race([exited.then(() => true), sleep(1500).then(() => false)]);
    if (!gone) { console.log('      Windows is still removing the finished process'); child.kill(); }
    return ok;
  };
  return { run, until, shot, quit };
}
const shots = process.env.SHOT_DIR;
const J = JSON.stringify;
const newProfile = (name) => {
  const p = join(dir, name);
  mkdirSync(p);
  writeFileSync(join(p, 'settings.json'), J({ volume: 5, uiLang: 'en' }));
  return p;
};

// The two halves use separate profiles, so they run side by side.
async function playback() {
  const a = await launch(newProfile('playback'));
  check('starts on the welcome screen', await a.run('!document.getElementById("welcome").hidden'));
  if (shots) await a.shot(join(shots, 'welcome.png'));
  await a.run(`cmd('set','audioLang','ta,tam')`);
  await a.run(`cmd('set','subLang','ta,tam')`);
  await a.run(`cmd('addPaths', ${J([movie])})`);
  check('plays video from a Tamil file name', await a.until('S.state==="playing" && S.video && S.time>300'), await a.run('S'));
  await a.until(`cmd('tracks').then(x=>x.subs.length===3)`);
  let tr = await a.run(`cmd('tracks')`);
  const by = (l, n) => l.find((x) => x.name.includes(n))?.id;
  check('finds both audio and subtitle languages', tr.audio.length === 3 && tr.subs.length === 3, tr);
  check('preferred language selected automatically', tr.audioId === by(tr.audio, 'Tamil') && tr.subId === by(tr.subs, 'Tamil'), tr);
  await a.run(`openPopup('audio', document.querySelector('[data-pop=audio]'))`);
  if (shots) await a.shot(join(shots, 'audio-popup.png'));
  await a.run(`[...document.querySelectorAll('#popup button')].find(b=>/English|ஆங்/.test(b.textContent)).click()`);
  check('switches audio language from the menu', await a.until(`cmd('tracks').then(x=>x.audioId===${by(tr.audio, 'English')})`));
  await a.run(`cmd('setSub', ${by(tr.subs, 'English')})`);
  check('switches subtitle language', await a.until(`cmd('tracks').then(x=>x.subId===${by(tr.subs, 'English')})`));
  await a.run(`cmd('setSub', -1)`);
  check('turns subtitles off', await a.until(`cmd('tracks').then(x=>x.subId===-1)`));
  await a.run(`cmd('addPaths', ${J([extra])})`);
  check('adds an external subtitle file', await a.until(`cmd('tracks').then(x=>x.subs.length===4)`), await a.run(`cmd('tracks')`));

  await a.run(`cmd('seek',12000)`);
  check('seeks', await a.until('S.time>=11500 && S.time<15000'), await a.run('S.time'));
  await a.run(`cmd('toggle')`);
  check('pauses', await a.until('S.state==="paused"'));
  await a.run(`cmd('toggle')`);
  check('continues', await a.until('S.state==="playing"'));
  await a.run(`cmd('volume',12)`); await a.run(`cmd('rate',1.5)`); await a.run(`cmd('mute')`);
  check('volume, speed and mute', await a.until('S.volume===12 && S.rate===1.5 && S.muted'));
  await a.run(`cmd('mute')`); await a.run(`cmd('rate',1)`);
  await a.run(`cmd('eq',{on:true,preamp:10,amps:[5,4,3,0,0,0,0,3,4,5]})`);
  await a.run(`cmd('adjust',{contrast:1.2,brightness:1.1,hue:10,saturation:1.4,gamma:1.1})`);
  await a.run(`cmd('aspect','4:3')`); await a.run(`cmd('crop','1:1')`); await a.run(`cmd('deinterlace','yadif')`);
  await sleep(700);
  check('keeps playing with equalizer and video effects', await a.run('S.state==="playing"'));
  await a.run(`cmd('aspect','')`); await a.run(`cmd('crop','')`); await a.run(`cmd('deinterlace','')`);
  const info = await a.run(`cmd('info')`);
  check('reads media information', info.tracks.some((x) => x.width === 640 && x.height === 360), info);

  await a.run(`cmd('seek',5000)`); await a.until('S.time>=5000 && S.time<7000');
  await a.run(`cmd('ab')`); await sleep(1200); await a.run(`cmd('ab')`); await sleep(2500);
  check('A-B loop repeats a section', await a.run('S.ab.b!==null && S.time>=S.ab.a-500 && S.time<=S.ab.b+700'), await a.run('S'));
  await a.run(`cmd('ab')`);

  const before = await a.run('S.time');
  await a.run(`cmd('set','rotate','90')`);
  check('rotates and keeps its place', await a.until(`S.state==="playing" && S.video && S.time>=${before - 1500}`), await a.run('S'));
  await a.run(`cmd('set','rotate','0')`);
  await a.until('S.state==="playing" && S.video && S.time>0');

  check('playback half closes cleanly', await a.quit());
}

async function interfaceAndPlaylist() {
  const profile = newProfile('interface');
  let a = await launch(profile, movie);
  check('opens a file given on the command line', await a.until('S.state==="playing" && S.video'), await a.run('S'));
  await a.run(`cmd('fullscreen')`);
  check('full screen', await a.until('S.fullscreen && innerWidth===screen.width && innerHeight===screen.height'), await a.run('[innerWidth,innerHeight,screen.width,screen.height]'));
  await a.run(`cmd('fullscreen')`); await a.until('!S.fullscreen');
  await a.run(`cmd('mini')`);
  check('mini player', await a.until('S.mini && innerWidth<500'));
  if (shots) await a.shot(join(shots, 'mini.png'));
  await a.run(`cmd('mini')`);
  check('returns from mini player', await a.until('!S.mini && innerWidth>900'));

  for (const lang of i18n.order) {
    await a.run(`toggleSheet('settings',true)`);
    await a.run(`(()=>{const s=document.querySelector('#pane select');s.value='${lang}';s.dispatchEvent(new Event('change'))})()`);
    const ok = await a.until(`document.documentElement.lang==='${lang}' && document.querySelector('#settings h2').textContent===${J(i18n.text(lang, 'settings'))}`, 3000);
    check(`menus in ${lang}`, ok);
    if (shots && ['ta', 'ar'].includes(lang)) { await sleep(150); await a.shot(join(shots, `settings-${lang}.png`)); }
  }
  await a.run(`cmd('set','uiLang','ta')`);
  for (const k of ['language', 'audio', 'equalizer', 'subtitles', 'video', 'general', 'info', 'shortcuts']) {
    await a.run(`tab='${k}'; renderTabs(); renderPane()`);
    if (shots && ['equalizer', 'video'].includes(k)) await a.shot(join(shots, `tab-${k}.png`));
    check(`settings page: ${k}`, await a.run(`document.getElementById('pane').children.length>0`));
  }

  await a.run(`cmd('addPaths', ${J([song])})`);
  check('plays audio with its title', await a.until('S.state==="playing" && !S.video && S.title==="Short Song"'), await a.run('S'));
  if (shots) await a.shot(join(shots, 'music.png'));
  await a.run(`cmd('set','repeat','all')`);
  check('moves to the next item and repeats', await a.until('list.index===0 && S.state==="playing"', 10000), await a.run('[list.index,S.state]'));
  await a.run(`cmd('set','repeat','off')`);
  await a.run(`cmd('move',1,0)`);
  check('reorders the playlist', await a.until('list.index===1'));
  check('rejects bad addresses', (await a.run(`cmd('openUrl','file:///C:/x')`)) === false);
  await a.until('S.state==="playing" && S.video');
  await a.run(`cmd('seek',15000)`); await a.until('S.time>=14500');
  check('closes cleanly', await a.quit());

  const saved = JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8'));
  check('remembers language and position', saved.uiLang === 'ta' && saved.positions[movie] > 13000, saved);
  a = await launch(profile, movie);
  check('reopens in Tamil and resumes', await a.until('settings.uiLang==="ta" && S.state==="playing" && S.time>13000'), await a.run('S'));
  const bad = join(dir, 'broken.mp4');
  writeFileSync(bad, 'not a video');
  await a.run(`cmd('addPaths', ${J([bad])})`);
  await sleep(2000);
  await a.run(`cmd('addPaths', ${J([movie])})`);
  check('recovers after a broken file', await a.until('S.state==="playing" && S.video'), await a.run('S'));
  check('closes cleanly again', await a.quit());
}

const results = await Promise.allSettled([playback(), interfaceAndPlaylist()]);
for (const r of results) if (r.status === 'rejected') { failed++; console.log('FAIL ', r.reason?.stack || r.reason); }
for (const c of children) c.kill();
await sleep(800);
try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch (e) { console.log('Test files left in', dir, e.code); }
console.log(failed ? `${failed} failed` : 'All checks passed');
process.exit(failed ? 1 : 0);
