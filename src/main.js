'use strict';
const { app, BaseWindow, BrowserWindow, Menu, dialog, ipcMain, powerSaveBlocker, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const { Vlc } = require('./vlc');
const i18n = require('./i18n');

const VIDEO = 'mp4 mkv avi mov wmv webm flv m4v mpg mpeg ts m2ts mts 3gp ogv vob divx asf rmvb mxf'.split(' ');
const AUDIO = 'mp3 flac wav m4a ogg opus aac wma aiff ac3 dts mka ape amr mid'.split(' ');
const LISTS = ['m3u', 'm3u8'];
const SUBS = 'srt ass ssa sub vtt idx'.split(' ');
const URL_RE = /^(https?|rtsp|rtmp|rtp|udp|mms|ftp|smb):\/\/\S+$/i;
const ext = (f) => path.extname(f).slice(1).toLowerCase();
const isMedia = (f) => VIDEO.includes(ext(f)) || AUDIO.includes(ext(f));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Number(v) || 0));

const DEFAULTS = {
  uiLang: '', audioLang: '', subLang: '', volume: 80, repeat: 'off', shuffle: false, onTop: false,
  resume: true, subScale: 100, rotate: '0', hwdec: true, device: '',
  eq: { on: false, preamp: 12, amps: Array(10).fill(0) },
  recent: [], positions: {},
};
let settings = structuredClone(DEFAULTS);
let settingsFile, saveTimer;
let win, ui, vlc, blocker = null;
let playlist = [], index = -1, played = [];
let fresh = false, handledEnd = true, muted = false, rate = 1, ab = { a: null, b: null };
let sleepAt = 0, audioDelay = 0, subDelay = 0, miniBounds = null;
let aspect = '', crop = '', deinterlace = '';
let adjust = { contrast: 1, brightness: 1, hue: 0, saturation: 1, gamma: 1 };
let last = { state: 'idle', time: 0, length: 0 };
let ready = false, pendingPaths = [], quitting = false;

const t = (key) => i18n.text(settings.uiLang, key);
const send = (channel, data) => { if (ui && !ui.isDestroyed()) ui.webContents.send(channel, data); };
const notify = (key, extra = '') => send('toast', { key, extra });

// ---------- settings ----------
function loadSettings() {
  settingsFile = path.join(app.getPath('userData'), 'settings.json');
  try { settings = { ...settings, ...JSON.parse(fs.readFileSync(settingsFile, 'utf8')) }; } catch { /* first run */ }
  if (!i18n.languages[settings.uiLang]) {
    const sys = app.getLocale().split('-')[0];
    settings.uiLang = i18n.languages[sys] ? sys : 'en';
  }
}
function writeSettings() {
  clearTimeout(saveTimer);
  try { fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2)); } catch (e) { console.error('Settings not saved:', e.message); }
}
function save() { clearTimeout(saveTimer); saveTimer = setTimeout(writeSettings, 500); }

// ---------- playlist ----------
const makeItem = (src) => {
  const url = URL_RE.test(src);
  return { src, url, title: url ? src : path.basename(src, path.extname(src)) };
};
function expand(p, depth = 0) {
  if (URL_RE.test(p)) return [makeItem(p)];
  let st;
  try { st = fs.statSync(p); } catch { return []; }
  if (st.isDirectory()) {
    if (depth > 4) return [];
    let names = [];
    try { names = fs.readdirSync(p); } catch { return []; }
    return names.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .map((n) => path.join(p, n))
      .flatMap((f) => (isMedia(f) || !path.extname(f) ? expand(f, depth + 1) : []));
  }
  if (LISTS.includes(ext(p))) {
    const text = fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
    if (!text.includes('#EXT-X-')) { // a plain playlist, not an HLS stream
      return text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
        .map((l) => (URL_RE.test(l) ? l : path.resolve(path.dirname(p), l)))
        .filter((l) => URL_RE.test(l) || (fs.existsSync(l) && !LISTS.includes(ext(l)))).map(makeItem);
    }
  }
  return [makeItem(path.resolve(p))];
}
function sendPlaylist() { send('playlist', { items: playlist.map((i) => ({ title: i.title, src: i.src })), index }); }

function addPaths(paths, playNow = true) {
  const subs = paths.filter((p) => SUBS.includes(ext(p)) && !URL_RE.test(p));
  const items = paths.filter((p) => !subs.includes(p)).flatMap((p) => expand(p));
  if (subs.length && !items.length) { subs.forEach(attachSub); return; }
  if (!items.length) { notify('nothingFound'); return; }
  const at = playlist.length;
  playlist.push(...items);
  if (playNow || index < 0) playIndex(at); else sendPlaylist();
}
function attachSub(file) {
  if (index < 0 || !vlc.mp) { notify('openFirst'); return; }
  const uri = 'file:///' + file.replace(/\\/g, '/').split('/').map((s, i) => (i === 0 ? s : encodeURIComponent(s))).join('/');
  notify(vlc.c.addSlave(vlc.mp, 0, uri, true) === 0 ? 'subAdded' : 'failed');
}

function rememberPosition() {
  const item = playlist[index];
  if (!item || item.url || !last.length) return;
  delete settings.positions[item.src];
  if (last.time > 10000 && last.time < last.length * 0.95) {
    settings.positions[item.src] = last.time;
    const keys = Object.keys(settings.positions);
    if (keys.length > 200) delete settings.positions[keys[0]];
  }
  save();
}

async function playIndex(i, startMs = null, history = true) {
  const item = playlist[i];
  if (!item) return;
  rememberPosition();
  if (history && index >= 0 && index !== i) played.push(index);
  index = i;
  last = { state: 'opening', time: 0, length: 0 };
  ab = { a: null, b: null };
  audioDelay = subDelay = 0;
  handledEnd = true;
  settings.recent = [item.src, ...settings.recent.filter((r) => r !== item.src)].slice(0, 12);
  save();
  sendPlaylist();
  const start = startMs ?? (settings.resume ? settings.positions[item.src] || 0 : 0);
  const opts = [];
  if (settings.audioLang) opts.push(`:audio-language=${settings.audioLang}`);
  if (settings.subLang) opts.push(`:sub-language=${settings.subLang}`);
  if (start > 0) opts.push(`:start-time=${(start / 1000).toFixed(2)}`);
  try {
    await vlc.load(item.src, item.url, opts);
    fresh = true;
    handledEnd = false;
    if (start > 0 && startMs === null) notify('resumed');
  } catch (e) { notify('cannotPlay', item.title); console.error(e.message); }
}

function pick(step, auto) {
  if (!playlist.length) return -1;
  if (auto && settings.repeat === 'one') return index;
  if (step < 0) return played.length ? played.pop() : Math.max(0, index - 1);
  if (settings.shuffle && playlist.length > 1) {
    const recent = new Set([...played, index]);
    let pool = playlist.map((_x, i) => i).filter((i) => !recent.has(i));
    if (!pool.length) {
      if (auto && settings.repeat !== 'all') return -1;
      played = [];
      pool = playlist.map((_x, i) => i).filter((i) => i !== index);
    }
    return pool[Math.floor(Math.random() * pool.length)];
  }
  if (index + 1 < playlist.length) return index + 1;
  return settings.repeat === 'all' ? 0 : -1;
}
async function stop() {
  rememberPosition();
  handledEnd = true;
  await vlc.stop();
}
function advance(step, auto = false) {
  const i = pick(step, auto);
  if (i >= 0) return playIndex(i, auto && i === index ? 0 : null, step > 0);
  return auto ? stop() : undefined;
}

// ---------- engine ----------
function engineArgs() {
  const args = ['--no-video-title-show', '--quiet', `--sub-text-scale=${settings.subScale}`];
  const rotated = settings.rotate !== '0';
  args.push(`--avcodec-hw=${settings.hwdec && !rotated ? 'any' : 'none'}`);
  if (rotated) args.push('--video-filter=transform', `--transform-type=${settings.rotate}`);
  return args;
}
// Some options only apply when VLC starts, so restart it and continue from the same place.
async function restartEngine() {
  const active = ['playing', 'paused', 'buffering', 'opening'].includes(last.state) && index >= 0;
  const at = last.time;
  handledEnd = true;
  await vlc.start(engineArgs());
  if (active) await playIndex(index, at, false);
}
function applyToPlayer() {
  const { c, mp } = vlc;
  c.setVolume(mp, settings.volume);
  c.setMute(mp, muted ? 1 : 0);
  c.setRate(mp, rate);
  c.setAudioDelay(mp, audioDelay * 1000);
  c.setSubDelay(mp, subDelay * 1000);
  c.setAspect(mp, aspect || null);
  c.setCrop(mp, crop || null);
  c.setDeinterlace(mp, deinterlace || null);
  if (settings.device) c.setDevice(mp, null, settings.device);
  vlc.adjust(adjust);
  vlc.equalizer(settings.eq);
}
function tick() {
  if (!vlc || quitting) return;
  const s = vlc.status();
  if (s.state === 'playing' && fresh) {
    fresh = false;
    applyToPlayer();
    const info = vlc.info();
    const item = playlist[index];
    if (item && info) {
      if (info.title && !/^(imem|fd):/.test(info.title) && !(item.url && info.title === path.basename(item.src))) {
        item.title = path.basename(item.src) === info.title ? item.title : info.title;
      }
      item.artist = info.artist || '';
      item.art = artData(info.art);
      sendPlaylist();
    }
  }
  if (!handledEnd && s.state === 'ended') {
    handledEnd = true;
    if (playlist[index]) delete settings.positions[playlist[index].src];
    last = { ...s, time: 0, length: 0 };
    advance(1, true);
  } else if (!handledEnd && s.state === 'error') {
    handledEnd = true;
    notify('cannotPlay', playlist[index]?.title);
  }
  if (ab.a !== null && ab.b !== null && s.state === 'playing' && (s.time >= ab.b || s.time < ab.a - 1500)) {
    vlc.c.setTime(vlc.mp, ab.a);
  }
  if (sleepAt && Date.now() >= sleepAt) { sleepAt = 0; stop(); }
  if (s.state !== 'ended') last = s;
  const playing = s.state === 'playing';
  if (playing && blocker === null) blocker = powerSaveBlocker.start('prevent-display-sleep');
  if (!playing && blocker !== null) { powerSaveBlocker.stop(blocker); blocker = null; }
  const item = playlist[index];
  const title = item && !['idle', 'stopped', 'ended'].includes(s.state) ? `${item.title} - ${t('appName')}` : t('appName');
  if (win.getTitle() !== title) win.setTitle(title);
  send('state', {
    ...s, title: item?.title || '', artist: item?.artist || '', art: item?.art || '',
    volume: settings.volume, muted, rate, ab, repeat: settings.repeat, shuffle: settings.shuffle,
    onTop: settings.onTop, fullscreen: win.isFullScreen(), mini: !!miniBounds, audioDelay, subDelay,
    sleepLeft: sleepAt ? Math.max(0, sleepAt - Date.now()) : 0,
  });
}
function artData(uri) {
  try {
    if (!uri?.startsWith('file:')) return '';
    const f = fileURLToPath(uri);
    if (fs.statSync(f).size > 8e6) return '';
    return `data:image/${ext(f) === 'png' ? 'png' : 'jpeg'};base64,${fs.readFileSync(f).toString('base64')}`;
  } catch { return ''; }
}

// ---------- commands from the interface ----------
const seekTo = (ms) => { if (vlc.mp && last.seekable) vlc.c.setTime(vlc.mp, Math.round(clamp(ms, 0, Math.max(0, last.length - 500)))); };
const withPlayer = (fn) => (vlc.mp ? fn(vlc.c, vlc.mp) : undefined);
const pickFiles = async (filters, properties) => {
  const r = await dialog.showOpenDialog(win, { filters, properties });
  return r.canceled ? [] : r.filePaths;
};
const LANG_RE = /^[a-z]{2,3}(,[a-z]{2,3})*$/;

const commands = {
  init: () => {
    const { positions, ...visible } = settings;
    setTimeout(sendPlaylist, 0);
    return { settings: visible, eq: vlc.eqInfo(), vlcVersion: vlc.c.version() };
  },
  openFiles: async () => {
    const f = await pickFiles([{ name: t('mediaFiles'), extensions: [...VIDEO, ...AUDIO, ...LISTS] }, { name: t('allFiles'), extensions: ['*'] }], ['openFile', 'multiSelections']);
    if (f.length) addPaths(f);
  },
  openFolder: async () => { const f = await pickFiles([], ['openDirectory']); if (f.length) addPaths(f); },
  openUrl: (url) => { const u = String(url).trim(); if (URL_RE.test(u)) { addPaths([u]); return true; } return false; },
  addPaths: (paths) => { if (Array.isArray(paths)) addPaths(paths.filter((p) => typeof p === 'string' && p)); },
  playIndex: (i) => playIndex(Number(i)),
  toggle: () => {
    if (last.state === 'playing') return withPlayer((c, mp) => c.setPause(mp, 1));
    if (last.state === 'paused') return withPlayer((c, mp) => c.setPause(mp, 0));
    if (playlist.length) return playIndex(Math.max(0, index));
    return commands.openFiles();
  },
  stop, next: () => advance(1), prev: () => (last.time > 5000 ? seekTo(0) : advance(-1)),
  seek: seekTo, skip: (ms) => seekTo(last.time + Number(ms)),
  volume: (v) => { settings.volume = Math.round(clamp(v, 0, 150)); muted = false; save(); withPlayer((c, mp) => { c.setMute(mp, 0); c.setVolume(mp, settings.volume); }); },
  mute: () => { muted = !muted; withPlayer((c, mp) => c.setMute(mp, muted ? 1 : 0)); },
  rate: (r) => { rate = clamp(r, 0.25, 4); withPlayer((c, mp) => c.setRate(mp, rate)); },
  frame: () => withPlayer((c, mp) => c.nextFrame(mp)),
  fullscreen: (on) => { if (miniBounds) commands.mini(); win.setFullScreen(on ?? !win.isFullScreen()); },
  mini: () => {
    if (miniBounds) { win.setBounds(miniBounds); miniBounds = null; win.setAlwaysOnTop(settings.onTop); return; }
    if (win.isFullScreen()) win.setFullScreen(false);
    if (win.isMaximized()) win.unmaximize();
    miniBounds = win.getBounds();
    win.setSize(480, 310);
    win.setAlwaysOnTop(true);
  },
  onTop: () => { settings.onTop = !settings.onTop; win.setAlwaysOnTop(settings.onTop || !!miniBounds); save(); },
  tracks: () => vlc.tracks(), devices: () => vlc.devices(), info: () => vlc.info(),
  setAudio: (id) => withPlayer((c, mp) => c.setAudioTrack(mp, Number(id)) === 0),
  setSub: (id) => withPlayer((c, mp) => c.setSubTrack(mp, Number(id)) === 0),
  addSub: async () => { const f = await pickFiles([{ name: t('subtitles'), extensions: SUBS }], ['openFile']); if (f.length) attachSub(f[0]); },
  audioDelay: (ms) => { audioDelay = clamp(ms, -10000, 10000); withPlayer((c, mp) => c.setAudioDelay(mp, audioDelay * 1000)); },
  subDelay: (ms) => { subDelay = clamp(ms, -60000, 60000); withPlayer((c, mp) => c.setSubDelay(mp, subDelay * 1000)); },
  chapter: (i) => withPlayer((c, mp) => c.setChapter(mp, Number(i))),
  aspect: (v) => { aspect = /^\d+:\d+$/.test(v) ? v : ''; withPlayer((c, mp) => c.setAspect(mp, aspect || null)); },
  crop: (v) => { crop = /^\d+:\d+$/.test(v) ? v : ''; withPlayer((c, mp) => c.setCrop(mp, crop || null)); },
  deinterlace: (v) => { deinterlace = ['yadif', 'blend', 'bob', 'linear'].includes(v) ? v : ''; withPlayer((c, mp) => c.setDeinterlace(mp, deinterlace || null)); },
  adjust: (v) => {
    adjust = { contrast: clamp(v.contrast, 0, 2), brightness: clamp(v.brightness, 0, 2), hue: clamp(v.hue, -180, 180), saturation: clamp(v.saturation, 0, 3), gamma: clamp(v.gamma, 0.1, 4) };
    vlc.adjust(adjust);
  },
  eq: (v) => {
    settings.eq = { on: !!v.on, preamp: clamp(v.preamp, -20, 20), amps: Array.from({ length: 10 }, (_x, i) => clamp(v.amps?.[i], -20, 20)) };
    save(); vlc.equalizer(settings.eq);
  },
  device: (id) => { settings.device = String(id || ''); save(); withPlayer((c, mp) => c.setDevice(mp, null, settings.device)); },
  ab: () => {
    if (ab.a === null) ab = { a: last.time, b: null };
    else if (ab.b === null && last.time > ab.a + 300) ab = { ...ab, b: last.time };
    else ab = { a: null, b: null };
  },
  sleep: (min) => { const m = clamp(min, 0, 600); sleepAt = m ? Date.now() + m * 60000 : 0; },
  snapshot: async () => {
    if (!last.video) { notify('noVideo'); return null; }
    const dir = path.join(app.getPath('pictures'), 'Media Player');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `snapshot-${new Date().toISOString().replace(/[:.]/g, '-')}.png`);
    const ok = (await vlc.snapshot(file)) === 0;
    notify(ok ? 'snapshotSaved' : 'failed', ok ? file : '');
    return ok ? file : null;
  },
  showSnapshots: () => { const d = path.join(app.getPath('pictures'), 'Media Player'); fs.mkdirSync(d, { recursive: true }); shell.openPath(d); },
  set: async (key, value) => {
    const rules = {
      uiLang: (v) => !!i18n.languages[v], audioLang: (v) => v === '' || LANG_RE.test(v), subLang: (v) => v === '' || LANG_RE.test(v),
      resume: (v) => typeof v === 'boolean', hwdec: (v) => typeof v === 'boolean', shuffle: (v) => typeof v === 'boolean',
      repeat: (v) => ['off', 'all', 'one'].includes(v), subScale: (v) => [75, 100, 125, 150, 200].includes(v),
      rotate: (v) => ['0', '90', '180', '270', 'hflip', 'vflip'].includes(v),
    };
    if (!Object.hasOwn(rules, key) || !rules[key](value)) return false;
    settings[key] = value;
    save();
    if (key === 'shuffle') played = [];
    if (['subScale', 'rotate', 'hwdec'].includes(key)) await restartEngine();
    return true;
  },
  remove: async (i) => {
    i = Number(i);
    if (!playlist[i]) return;
    if (i === index) { await stop(); index = -1; } else if (i < index) index--;
    playlist.splice(i, 1);
    played = [];
    sendPlaylist();
  },
  move: (from, to) => {
    if (!playlist[from] || !playlist[to]) return;
    const current = playlist[index];
    playlist.splice(to, 0, playlist.splice(from, 1)[0]);
    index = current ? playlist.indexOf(current) : -1;
    played = [];
    sendPlaylist();
  },
  clear: async () => { await stop(); playlist = []; index = -1; played = []; sendPlaylist(); },
  savePlaylist: async () => {
    if (!playlist.length) return;
    const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('music'), 'playlist.m3u8'), filters: [{ name: 'M3U8', extensions: ['m3u8'] }] });
    if (r.canceled) return;
    fs.writeFileSync(r.filePath, '#EXTM3U\n' + playlist.map((i) => `#EXTINF:-1,${i.title.replace(/[\r\n]+/g, ' ')}\n${i.src}`).join('\n') + '\n');
    notify('playlistSaved');
  },
  clearHistory: () => { settings.recent = []; settings.positions = {}; writeSettings(); },
  menu: () => {
    const go = (key, fn, extra = {}) => ({ label: t(key), click: fn, ...extra });
    Menu.buildFromTemplate([
      go(last.state === 'playing' ? 'pause' : 'play', commands.toggle), go('stop', stop), go('previous', commands.prev), go('next', commands.next),
      { type: 'separator' },
      go('openFile', commands.openFiles), go('openFolder', commands.openFolder), go('addSubtitle', commands.addSub),
      { type: 'separator' },
      go('fullscreen', () => commands.fullscreen(), { type: 'checkbox', checked: win.isFullScreen() }),
      go('miniPlayer', commands.mini, { type: 'checkbox', checked: !!miniBounds }),
      go('alwaysOnTop', commands.onTop, { type: 'checkbox', checked: settings.onTop }),
      go('snapshot', commands.snapshot),
      { type: 'separator' },
      go('settings', () => send('panel', 'settings')), go('quit', () => win.close()),
    ]).popup({ window: ui });
  },
};

// ---------- windows ----------
function createWindows() {
  // VLC draws into this window; the interface is a transparent window kept exactly on top of it.
  win = new BaseWindow({ width: 1100, height: 700, minWidth: 420, minHeight: 280, title: t('appName'), backgroundColor: '#000000', show: false, icon: app.isPackaged ? undefined : path.join(__dirname, '..', 'build', 'icon.png') });
  ui = new BrowserWindow({
    parent: win, frame: false, transparent: true, hasShadow: false, resizable: false, skipTaskbar: true, show: false,
    roundedCorners: false, thickFrame: false, minimizable: false, maximizable: false, fullscreenable: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true, backgroundThrottling: false },
  });
  const sync = () => { if (!win.isMinimized() && !ui.isDestroyed()) ui.setBounds(win.getContentBounds()); };
  for (const e of ['resize', 'move', 'maximize', 'unmaximize', 'restore', 'enter-full-screen', 'leave-full-screen', 'show']) win.on(e, () => { sync(); setTimeout(sync, 60); });
  win.on('focus', () => ui.focus());
  win.setAlwaysOnTop(settings.onTop);
  win.on('close', (e) => { if (!quitting) { e.preventDefault(); quit(); } });
  ui.on('close', (e) => { if (!quitting) { e.preventDefault(); quit(); } });
  ui.on('closed', () => quit()); // also covers the page going away on its own
  ui.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  ui.webContents.on('will-navigate', (e) => e.preventDefault());
  ui.webContents.session.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  ui.once('ready-to-show', () => { win.show(); sync(); ui.show(); ui.focus(); });
  ui.loadFile(path.join(__dirname, 'ui', 'index.html'));
}
async function quit() {
  if (quitting) return;
  rememberPosition();
  quitting = true;
  writeSettings();
  win.hide();
  // Never leave a hidden process behind if a network stream refuses to stop.
  await Promise.race([vlc ? vlc.close().catch(() => {}) : null, new Promise((r) => setTimeout(r, 4000))]);
  app.exit(0);
}
const argPaths = (argv, cwd) => argv.slice(app.isPackaged ? 1 : 2).filter((a) => a && !a.startsWith('-'))
  .map((a) => (URL_RE.test(a) ? a : path.resolve(cwd, a))).filter((a) => URL_RE.test(a) || fs.existsSync(a));

if (!app.requestSingleInstanceLock({ paths: argPaths(process.argv, process.cwd()) })) {
  app.exit(0);
} else {
  app.on('second-instance', (_e, _argv, _cwd, data) => {
    const paths = Array.isArray(data?.paths) ? data.paths : [];
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
    if (!paths.length) return;
    if (ready) addPaths(paths); else pendingPaths.push(...paths);
  });
  app.on('window-all-closed', () => quit());
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    loadSettings();
    pendingPaths.push(...argPaths(process.argv, process.cwd()));
    createWindows();
    const dir = app.isPackaged ? path.join(process.resourcesPath, 'vlc') : path.join(__dirname, '..', 'vendor', 'vlc');
    vlc = new Vlc(dir, win.getNativeWindowHandle().readBigUInt64LE(0));
    await vlc.start(engineArgs());
    ipcMain.handle('cmd', async (event, name, ...args) => {
      if (event.sender !== ui.webContents || !Object.hasOwn(commands, name)) throw new Error('Unknown command');
      if (name === 'init') {
        const data = commands.init();
        if (!ready) { ready = true; if (pendingPaths.length) setTimeout(() => addPaths(pendingPaths.splice(0)), 0); }
        return data;
      }
      return commands[name](...args);
    });
    setInterval(tick, 200);
  }).catch((e) => { dialog.showErrorBox('Media Player', String(e?.message || e)); app.exit(1); });
}
