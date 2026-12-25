'use strict';
const $ = (id) => document.getElementById(id);
const cmd = (name, ...args) => window.player.cmd(name, ...args).catch((e) => { console.error(name, e); toast(t('failed')); });
let settings = { uiLang: 'en' }, eqInfo = { bands: [], presets: [] }, vlcVersion = '';
let S = { state: 'idle', time: 0, length: 0, volume: 80, rate: 1, ab: {} };
let list = { items: [], index: -1 };
let tab = 'language', dragging = false, idleTimer, toastTimer, clickTimer, popupKind = '';
const video = { aspect: '', crop: '', deinterlace: '', contrast: 1, brightness: 1, hue: 0, saturation: 1, gamma: 1 };
const t = (key) => i18n.text(settings.uiLang, key);

const ICONS = {
  play: '<path class="f" d="M8 5v14l11-7z"/>', pause: '<path class="f" d="M7 5h3v14H7zM14 5h3v14h-3z"/>',
  prev: '<path class="f" d="M19 5v14L9 12z"/><path d="M6 5v14"/>', next: '<path class="f" d="M5 5v14l10-7z"/><path d="M18 5v14"/>',
  back: '<path d="M11 6l-6 6 6 6M19 6l-6 6 6 6"/>', fwd: '<path d="M13 6l6 6-6 6M5 6l6 6-6 6"/>',
  stop: '<path class="f" d="M6 6h12v12H6z"/>',
  vol: '<path class="f" d="M4 9v6h4l5 4V5L8 9z"/><path d="M16 9a4 4 0 010 6M18.5 6.5a8 8 0 010 11"/>',
  muted: '<path class="f" d="M4 9v6h4l5 4V5L8 9z"/><path d="M17 9.5l5 5M22 9.5l-5 5"/>',
  shuffle: '<path d="M3 7h4l10 10h4M3 17h4l3-3M14 10l3-3h4M18 4l3 3-3 3M18 14l3 3-3 3"/>',
  repeat: '<path d="M4 11V9a3 3 0 013-3h13M17 3l3 3-3 3M20 13v2a3 3 0 01-3 3H4M7 21l-3-3 3-3"/>',
  repeatOne: '<path d="M4 11V9a3 3 0 013-3h13M17 3l3 3-3 3M20 13v2a3 3 0 01-3 3H4M7 21l-3-3 3-3M11 10.5l1.5-1V15"/>',
  audio: '<path d="M4 10v4M8 6v12M12 9v6M16 4v16M20 10v4"/>', subs: '<path d="M3 5h18v14H3zM7 11h4M14 11h3M7 15h3M13 15h4"/>',
  camera: '<path d="M4 7h4l2-3h4l2 3h4v12H4z"/><circle cx="12" cy="13" r="3.5"/>',
  mini: '<path d="M3 5h18v14H3z"/><path class="f" d="M12 12h7v5h-7z"/>', list: '<path d="M4 6h16M4 12h16M4 18h10"/>',
  gear: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  full: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>',
};
// Only the fixed drawings above go through innerHTML; file names and tags always use textContent.
const setIcon = (el, name) => { if (el.dataset.now !== name) { el.dataset.now = name; el.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`; } };
const make = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const setTip = (el, text) => { if (el.title !== text) { el.title = text; el.setAttribute('aria-label', text); } };
const fmt = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  return `${h ? h + ':' + String(m).padStart(2, '0') : m}:${String(s % 60).padStart(2, '0')}`;
};
const fill = (el, pct) => el.style.setProperty('--p', `${pct}%`);
const loaded = () => !['idle', 'stopped', 'ended', 'error'].includes(S.state);

function toast(text) {
  $('toast').textContent = text;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 2600);
}

// ---------- language ----------
function applyLanguage() {
  document.documentElement.lang = settings.uiLang;
  document.documentElement.dir = settings.uiLang === 'ar' ? 'rtl' : 'ltr';
  document.querySelectorAll('[data-t]').forEach((e) => { e.textContent = t(e.dataset.t); });
  document.querySelectorAll('[data-tip]').forEach((e) => setTip(e, t(e.dataset.tip)));
  renderRecent(); renderList(); renderTabs(); renderState();
  if (!$('settings').hidden) renderPane();
}

// ---------- playback state ----------
function renderState() {
  const on = loaded();
  $('welcome').hidden = on;
  $('music').hidden = !on || S.video;
  $('stage').classList.toggle('opaque', !on || !S.video);
  $('musicTitle').textContent = S.title || '';
  $('musicArtist').textContent = S.artist || '';
  $('art').hidden = !S.art;
  $('disc').hidden = !!S.art;
  if (S.art && $('art').src !== S.art) $('art').src = S.art;
  setIcon($('play'), S.state === 'playing' ? 'pause' : 'play');
  setTip($('play'), t(S.state === 'playing' ? 'pause' : 'play'));
  setIcon($('mute'), S.muted || !S.volume ? 'muted' : 'vol');
  $('mute').classList.toggle('on', !!S.muted);
  if (!dragging) {
    $('seek').value = S.length ? (S.time / S.length) * 1000 : 0;
    fill($('seek'), $('seek').value / 10);
    $('now').textContent = fmt(S.time);
  }
  $('seek').disabled = !S.seekable;
  $('total').textContent = fmt(S.length);
  if (document.activeElement !== $('volume') || !$('volume').matches(':active')) $('volume').value = S.volume;
  fill($('volume'), S.volume / 1.5);
  $('volumeText').textContent = `${S.volume}%`;
  $('speed').textContent = `${+S.rate.toFixed(2)}x`;
  $('speed').classList.toggle('on', S.rate !== 1);
  $('shuffle').classList.toggle('on', !!S.shuffle);
  $('repeat').classList.toggle('on', !!S.repeat && S.repeat !== 'off');
  setIcon($('repeat'), S.repeat === 'one' ? 'repeatOne' : 'repeat');
  $('mini').classList.toggle('on', !!S.mini);
  const { a = null, b = null } = S.ab || {};
  $('ab').classList.toggle('on', a !== null);
  $('ab').textContent = a !== null && b === null ? 'A-?' : 'A-B';
  $('loopMark').hidden = a === null || !S.length;
  if (a !== null && S.length) {
    $('loopMark').style.left = `${(a / S.length) * 100}%`;
    $('loopMark').style.width = `${(((b ?? S.time) - a) / S.length) * 100}%`;
  }
  const sleep = $('sleepLeft');
  if (sleep) sleep.textContent = S.sleepLeft ? fmt(S.sleepLeft) : '';
}
function wake() {
  document.body.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (S.state === 'playing' && S.video && $('popup').hidden && $('settings').hidden && $('playlist').hidden && $('urlForm').hidden && !dragging && !document.querySelector('#bar:hover')) document.body.classList.add('idle');
  }, 2500);
}

// ---------- lists ----------
function renderRecent() {
  $('recent').replaceChildren();
  if (!settings.recent?.length) return;
  $('recent').append(make('h2', { textContent: t('recent') }));
  for (const r of settings.recent) $('recent').append(make('button', { textContent: r.split(/[\\/]/).pop() || r, title: r, dir: 'auto', onclick: () => cmd('addPaths', [r]) }));
}
function renderList() {
  const ol = $('items');
  ol.replaceChildren();
  if (!list.items.length) ol.append(make('li', { className: 'empty', textContent: t('emptyList') }));
  list.items.forEach((item, i) => {
    const del = make('button', { className: 'icon', onclick: () => cmd('remove', i) });
    setIcon(del, 'x'); setTip(del, t('remove'));
    const li = make('li', { draggable: true, className: i === list.index ? 'current' : '' },
      make('button', { className: 'name', textContent: item.title, title: item.src, dir: 'auto', onclick: () => cmd('playIndex', i) }), del);
    li.ondragstart = (e) => e.dataTransfer.setData('text/x-row', String(i));
    li.ondragover = (e) => { if (e.dataTransfer.types.includes('text/x-row')) { e.preventDefault(); li.classList.add('over'); } };
    li.ondragleave = () => li.classList.remove('over');
    li.ondrop = (e) => { const from = e.dataTransfer.getData('text/x-row'); if (from !== '') { e.preventDefault(); e.stopPropagation(); cmd('move', Number(from), i); } };
    ol.append(li);
  });
}

// ---------- popups ----------
const LANG_BY_NAME = { English: 'en', Tamil: 'ta', Hindi: 'hi', Telugu: 'te', Malayalam: 'ml', Kannada: 'kn', Spanish: 'es', French: 'fr', German: 'de', Arabic: 'ar', Japanese: 'ja', Korean: 'ko', Chinese: 'zh', Russian: 'ru', Italian: 'it', Portuguese: 'pt', Bengali: 'bn', Marathi: 'mr', Punjabi: 'pa', Gujarati: 'gu', Urdu: 'ur' };
const langName = (code) => new Intl.DisplayNames([settings.uiLang], { type: 'language' }).of(code);
function trackName(track) {
  if (track.id === -1) return t('off');
  const m = /^(?:Track (\d+)|(.*?))(?: - )?\[(.+)\]$/.exec(track.name || '');
  if (!m) return (track.name || '').replace(/^Track (\d+)$/, `${t('track')} $1`);
  const lang = LANG_BY_NAME[m[3]] ? langName(LANG_BY_NAME[m[3]]) : m[3];
  return `${lang} (${m[1] ? `${t('track')} ${m[1]}` : m[2]})`;
}
const option = (label, checked, onclick) => { const b = make('button', { textContent: label, onclick, dir: 'auto' }); b.setAttribute('role', 'menuitemradio'); b.setAttribute('aria-checked', String(!!checked)); return b; };
async function openPopup(kind, anchor) {
  if (!$('popup').hidden && popupKind === kind) { closePopup(); return; }
  const p = $('popup');
  popupKind = kind;
  const nodes = [];
  if (kind === 'speed') {
    nodes.push(make('h3', { textContent: t('speed') }));
    for (const r of [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]) nodes.push(option(`${r}x`, S.rate === r, () => { cmd('rate', r); closePopup(); }));
  } else {
    const tr = await cmd('tracks');
    if (!tr) return;
    const audio = kind === 'audio';
    const tracks = audio ? tr.audio : tr.subs, active = audio ? tr.audioId : tr.subId;
    nodes.push(make('h3', { textContent: t(audio ? 'audioLanguage' : 'subtitles') }));
    if (!tracks.length) nodes.push(make('p', { className: 'empty', textContent: t('noTracks') }));
    for (const x of tracks) nodes.push(option(trackName(x), x.id === active, () => { cmd(audio ? 'setAudio' : 'setSub', x.id); closePopup(); toast(trackName(x)); }));
    if (!audio) nodes.push(make('hr'), option(t('addSubtitle'), false, () => { closePopup(); cmd('addSub'); }));
  }
  p.replaceChildren(...nodes);
  p.hidden = false;
  const r = anchor.getBoundingClientRect();
  p.style.left = `${Math.max(8, Math.min(innerWidth - p.offsetWidth - 8, r.left + r.width / 2 - p.offsetWidth / 2))}px`;
}
const closePopup = () => { $('popup').hidden = true; };
function toggleSheet(id, force) {
  const show = force ?? $(id).hidden;
  for (const s of ['playlist', 'settings']) $(s).hidden = s !== id || !show;
  closePopup();
  if (show && id === 'settings') renderPane();
  wake();
}
function showUrl(show = true) {
  $('urlForm').hidden = !show;
  $('urlError').textContent = '';
  if (show) { $('urlInput').value = ''; $('urlInput').focus(); }
}

// ---------- settings ----------
const TABS = ['language', 'audio', 'equalizer', 'subtitles', 'video', 'general', 'info', 'shortcuts'];
function renderTabs() {
  $('tabs').replaceChildren(...TABS.map((k) => {
    const b = make('button', { textContent: t(k), onclick: () => { tab = k; renderTabs(); renderPane(); } });
    b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(k === tab));
    return b;
  }));
}
const field = (label, control) => { control.setAttribute('aria-label', label); return make('div', { className: 'field' }, make('span', { textContent: label }), control); };
function select(label, options, value, onchange) {
  const s = make('select', { onchange: () => onchange(s.value) }, ...options.map(([v, text]) => make('option', { value: v, textContent: text })));
  s.value = value;
  return field(label, s);
}
const check = (label, value, onchange) => { const c = make('input', { type: 'checkbox', checked: value, onchange: () => onchange(c.checked) }); return field(label, c); };
function slider(label, min, max, step, value, oninput) {
  const r = make('input', { type: 'range', min, max, step, value });
  const paint = () => fill(r, ((r.value - min) / (max - min)) * 100);
  r.oninput = () => { paint(); oninput(Number(r.value)); };
  paint();
  return field(label, r);
}
function stepper(label, value, step, onchange) {
  const out = make('span', { textContent: `${value} ms`, dir: 'ltr' });
  const change = (d) => { value += d; out.textContent = `${value} ms`; onchange(value); };
  return field(label, make('div', { className: 'stepper' }, make('button', { textContent: '-', onclick: () => change(-step) }), out, make('button', { textContent: '+', onclick: () => change(step) })));
}
const button = (label, onclick) => make('button', { textContent: label, onclick });
const set = async (key, value) => { if (await cmd('set', key, value)) settings[key] = value; };

const mediaLangs = { ta: 'ta,tam', hi: 'hi,hin', te: 'te,tel', ml: 'ml,mal', kn: 'kn,kan', en: 'en,eng', bn: 'bn,ben', mr: 'mr,mar', pa: 'pa,pan', gu: 'gu,guj', ur: 'ur,urd', es: 'es,spa', fr: 'fr,fre,fra', de: 'de,ger,deu', ar: 'ar,ara', it: 'it,ita', pt: 'pt,por', ru: 'ru,rus', ja: 'ja,jpn', ko: 'ko,kor', zh: 'zh,chi,zho' };
const langOptions = () => [['', t('fileDefault')], ...Object.entries(mediaLangs).map(([k, v]) => [v, langName(k)])];

const panes = {
  language: () => [
    select(t('appLanguage'), Object.entries(i18n.languages), settings.uiLang, async (v) => { await set('uiLang', v); applyLanguage(); }),
    select(t('preferAudio'), langOptions(), settings.audioLang, (v) => set('audioLang', v)),
    select(t('preferSubs'), langOptions(), settings.subLang, (v) => set('subLang', v)),
    make('p', { className: 'note', textContent: t('nextFileNote') }),
  ],
  audio: async () => {
    const devices = (await cmd('devices')) || [];
    const opts = [['', t('automatic')], ...devices.filter((d) => d.id).map((d) => [d.id, d.name])];
    return [
      select(t('device'), opts, opts.some(([id]) => id === settings.device) ? settings.device : '', (v) => { settings.device = v; cmd('device', v); }),
      stepper(t('audioDelay'), S.audioDelay || 0, 50, (v) => cmd('audioDelay', v)),
    ];
  },
  equalizer: () => {
    const eq = settings.eq;
    const push = () => cmd('eq', eq);
    const same = eqInfo.presets.findIndex((p) => p.amps.every((a, i) => Math.abs(a - eq.amps[i]) < 0.06));
    const bands = make('div', { id: 'bands' }, ...eqInfo.bands.map((f, i) => {
      const name = f >= 1000 ? `${Math.round(f / 1000)}k` : String(Math.round(f));
      const r = make('input', { type: 'range', min: -20, max: 20, step: 0.5, value: eq.amps[i] });
      r.oninput = () => { eq.amps[i] = Number(r.value); eq.on = true; push(); };
      r.onchange = renderPane;
      return make('label', {}, r, name);
    }));
    return [
      check(t('equalizer'), eq.on, (v) => { eq.on = v; push(); }),
      select(t('preset'), [['-1', t('custom')], ...eqInfo.presets.map((p, i) => [String(i), p.name])], String(same), (v) => {
        const p = eqInfo.presets[v]; if (!p) return;
        Object.assign(eq, { on: true, preamp: p.preamp, amps: [...p.amps] }); push(); renderPane();
      }),
      bands,
    ];
  },
  subtitles: () => [
    button(t('addSubtitle'), () => cmd('addSub')), make('p', { textContent: '\u00a0' }),
    stepper(t('subDelay'), S.subDelay || 0, 50, (v) => cmd('subDelay', v)),
    select(t('subSize'), [75, 100, 125, 150, 200].map((v) => [String(v), `${v}%`]), String(settings.subScale), (v) => set('subScale', Number(v))),
  ],
  video: () => {
    const shape = (key, label, values) => select(t(label), [['', t('automatic')], ...values.map((v) => [v, v])], video[key], (v) => { video[key] = v; cmd(key, v); });
    const send = () => cmd('adjust', video);
    const adj = (key, min, max) => slider(t(key), min, max, key === 'hue' ? 1 : 0.02, video[key], (v) => { video[key] = v; send(); });
    return [
      shape('aspect', 'aspect', ['16:9', '4:3', '21:9', '1:1', '16:10', '9:16']), shape('crop', 'crop', ['16:9', '4:3', '21:9', '1:1', '16:10', '185:100', '235:100']),
      select(t('rotate'), [['0', t('off')], ['90', '90°'], ['180', '180°'], ['270', '270°'], ['hflip', t('flipH')], ['vflip', t('flipV')]], settings.rotate, (v) => set('rotate', v)),
      select(t('deinterlace'), [['', t('off')], ['yadif', 'Yadif'], ['blend', 'Blend'], ['bob', 'Bob'], ['linear', 'Linear']], video.deinterlace, (v) => { video.deinterlace = v; cmd('deinterlace', v); }),
      adj('brightness', 0, 2), adj('contrast', 0, 2), adj('saturation', 0, 3), adj('hue', -180, 180), adj('gamma', 0.1, 4),
      button(t('reset'), () => { Object.assign(video, { contrast: 1, brightness: 1, hue: 0, saturation: 1, gamma: 1 }); send(); renderPane(); }),
      make('p', { textContent: '\u00a0' }), check(t('hwdec'), settings.hwdec, (v) => set('hwdec', v)),
    ];
  },
  general: () => [
    check(t('alwaysOnTop'), !!S.onTop, () => cmd('onTop')),
    check(t('resume'), settings.resume, (v) => set('resume', v)),
    select(t('sleep'), [['0', t('off')], ...[10, 15, 30, 45, 60, 90, 120].map((m) => [String(m), `${m} ${t('minutes')}`])], '0', (v) => cmd('sleep', Number(v))),
    make('p', { id: 'sleepLeft', className: 'note' }),
    make('div', { className: 'row' }, button(t('openUrl'), () => showUrl()), button(t('snapshotFolder'), () => cmd('showSnapshots')),
      button(t('clearHistory'), async () => { await cmd('clearHistory'); settings.recent = []; renderRecent(); })),
    make('p', { textContent: '\u00a0' }), make('p', { className: 'note', textContent: `libVLC ${vlcVersion}`, dir: 'ltr' }),
  ],
  info: async () => {
    const [info, tr] = await Promise.all([cmd('info'), cmd('tracks')]);
    if (!info || !loaded()) return [make('p', { className: 'empty', textContent: t('openFirst') })];
    const dl = make('dl');
    const row = (k, v) => { if (v) dl.append(make('dt', { textContent: k }), make('dd', { textContent: v, dir: 'auto' })); };
    row(t('playlist'), info.title); row('', info.artist); row('', info.album);
    row(t('position'), `${fmt(S.time)} / ${fmt(S.length)}`);
    const names = { audio: t('audio'), video: t('video'), subtitle: t('subtitles') };
    for (const x of info.tracks) row(names[x.type] || x.type, [x.codec, x.width && `${x.width}x${x.height}`, x.fps && `${x.fps.toFixed(2)} fps`, x.rate && `${x.rate} Hz`, x.language !== 'und' && x.language].filter(Boolean).join(', '));
    const out = [dl];
    if (tr?.chapters > 1) out.unshift(select(t('chapters'), Array.from({ length: tr.chapters }, (_x, i) => [String(i), String(i + 1)]), String(tr.chapter), (v) => cmd('chapter', Number(v))));
    return out;
  },
  shortcuts: () => {
    const dl = make('dl');
    for (const [k, label] of [['Space', `${t('play')} / ${t('pause')}`], ['←  →', `${t('back10')} / ${t('fwd10')}`], ['↑  ↓', t('volume')], ['F', t('fullscreen')], ['M', t('mute')], ['N  P', `${t('next')} / ${t('previous')}`], ['S', t('stop')], ['B', t('audioLanguage')], ['V', t('subtitles')], ['[  ]', t('speed')], ['E', t('frame')], ['A', t('abLoop')], ['G  H', t('subDelay')], ['J  K', t('audioDelay')], ['L', t('playlist')], ['I', t('miniPlayer')], ['Shift+S', t('snapshot')], ['Ctrl+O', t('openFile')], ['Ctrl+N', t('openUrl')]]) dl.append(make('dt', {}, make('kbd', { textContent: k, dir: 'ltr' })), make('dd', { textContent: label }));
    return [dl];
  },
};
async function renderPane() {
  const want = tab;
  const nodes = await panes[want]();
  if (want === tab) $('pane').replaceChildren(...nodes);
}

// ---------- keyboard and mouse ----------
async function cycle(kind) {
  const tr = await cmd('tracks');
  const all = kind === 'audio' ? tr.audio.filter((x) => x.id !== -1) : tr.subs;
  if (all.length < 2) { toast(t('noTracks')); return; }
  const nextOne = all[(all.findIndex((x) => x.id === (kind === 'audio' ? tr.audioId : tr.subId)) + 1) % all.length];
  await cmd(kind === 'audio' ? 'setAudio' : 'setSub', nextOne.id);
  toast(`${t(kind === 'audio' ? 'audioLanguage' : 'subtitles')}: ${trackName(nextOne)}`);
}
const volume = (v) => { v = Math.max(0, Math.min(150, v)); S.volume = v; cmd('volume', v); toast(`${t('volume')}: ${v}%`); };
const speed = (d) => { const r = Math.max(0.25, Math.min(4, +(S.rate + d).toFixed(2))); S.rate = r; cmd('rate', r); toast(`${t('speed')}: ${r}x`); };
const delay = (name, d) => { const v = (S[name] || 0) + d; S[name] = v; cmd(name, v); toast(`${t(name)}: ${v} ms`); };
const KEYS = {
  ' ': () => cmd('toggle'), MediaPlayPause: () => cmd('toggle'), MediaTrackNext: () => cmd('next'), MediaTrackPrevious: () => cmd('prev'), MediaStop: () => cmd('stop'),
  ArrowLeft: () => cmd('skip', -10000), ArrowRight: () => cmd('skip', 10000), ArrowUp: () => volume(S.volume + 5), ArrowDown: () => volume(S.volume - 5),
  f: () => cmd('fullscreen'), F11: () => cmd('fullscreen'), m: () => cmd('mute'), n: () => cmd('next'), p: () => cmd('prev'), s: () => cmd('stop'), S: () => cmd('snapshot'),
  b: () => cycle('audio'), v: () => cycle('subs'), '[': () => speed(-0.1), ']': () => speed(0.1), e: () => cmd('frame'), a: () => cmd('ab'),
  g: () => delay('subDelay', -50), h: () => delay('subDelay', 50), j: () => delay('audioDelay', -50), k: () => delay('audioDelay', 50),
  l: () => toggleSheet('playlist'), i: () => cmd('mini'),
  Escape: () => {
    if (!$('urlForm').hidden) showUrl(false);
    else if (!$('popup').hidden) closePopup();
    else if (!$('settings').hidden || !$('playlist').hidden) { $('settings').hidden = $('playlist').hidden = true; } else if (S.fullscreen) cmd('fullscreen', false);
  },
};
addEventListener('keydown', (e) => {
  wake();
  if (e.key === 'Escape') { KEYS.Escape(); return; }
  if (e.target.matches('input[type=text], select')) return;
  if (e.ctrlKey && !e.altKey) {
    const k = e.key.toLowerCase();
    if (k === 'o') { e.preventDefault(); cmd('openFiles'); }
    if (k === 'n') { e.preventDefault(); showUrl(); }
    return;
  }
  if (e.altKey || e.metaKey) return;
  // Keyboard users can still operate a focused control in the panels.
  if (e.target.closest('.sheet, #popup, #welcome, #urlForm') && [' ', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
  const fn = Object.hasOwn(KEYS, e.key) ? KEYS[e.key] : e.key === 'S' ? KEYS.S : KEYS[e.key.toLowerCase()];
  if (fn) { e.preventDefault(); fn(); }
});
addEventListener('mousemove', wake);
$('stage').addEventListener('click', (e) => {
  if (e.target.closest('button')) return;
  if (!$('popup').hidden) { closePopup(); return; }
  if (!S.video || !loaded()) return;
  clearTimeout(clickTimer);
  if (e.detail === 1) clickTimer = setTimeout(() => cmd('toggle'), 230);
});
$('stage').addEventListener('dblclick', (e) => { if (!e.target.closest('button')) { clearTimeout(clickTimer); cmd('fullscreen'); } });
$('stage').addEventListener('wheel', (e) => { if (loaded()) volume(S.volume + (e.deltaY < 0 ? 5 : -5)); }, { passive: true });
addEventListener('contextmenu', (e) => { e.preventDefault(); cmd('menu'); });
addEventListener('dragover', (e) => { e.preventDefault(); if (e.dataTransfer.types.includes('Files')) $('stage').classList.add('drop'); });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) $('stage').classList.remove('drop'); });
addEventListener('drop', (e) => {
  e.preventDefault();
  $('stage').classList.remove('drop');
  const paths = [...e.dataTransfer.files].map((f) => window.player.pathOf(f)).filter(Boolean);
  if (paths.length) cmd('addPaths', paths);
});
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-cmd], [data-pop], [data-sheet], [data-close]');
  if (!b) { if (!e.target.closest('#popup')) closePopup(); return; }
  const { cmd: name, arg, pop, sheet, close } = b.dataset;
  if (pop) openPopup(pop, b);
  else if (sheet) toggleSheet(sheet);
  else if (close) toggleSheet(close, false);
  else { closePopup(); if (arg) cmd(name, Number(arg)); else cmd(name); }
});
$('shuffle').onclick = () => cmd('set', 'shuffle', !S.shuffle);
$('repeat').onclick = () => cmd('set', 'repeat', { off: 'all', all: 'one', one: 'off' }[S.repeat] || 'all');
$('volume').oninput = () => { S.volume = Number($('volume').value); cmd('volume', S.volume); renderState(); };
$('seek').oninput = () => { dragging = true; fill($('seek'), $('seek').value / 10); $('now').textContent = fmt(($('seek').value / 1000) * S.length); };
$('seek').onchange = async () => { const ms = ($('seek').value / 1000) * S.length; await cmd('seek', ms); S.time = ms; dragging = false; };
$('seekWrap').onmousemove = (e) => {
  if (!S.length) return;
  const r = $('seekWrap').getBoundingClientRect(), x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  $('hoverTime').hidden = false;
  $('hoverTime').textContent = fmt(x * S.length);
  $('hoverTime').style.left = `${x * 100}%`;
};
$('seekWrap').onmouseleave = () => { $('hoverTime').hidden = true; };
$('urlOpen').onclick = () => showUrl();
$('urlCancel').onclick = () => showUrl(false);
$('urlForm').onsubmit = async (e) => {
  e.preventDefault();
  if (await cmd('openUrl', $('urlInput').value)) showUrl(false); else $('urlError').textContent = t('badUrl');
};

document.querySelectorAll('[data-icon]').forEach((e) => setIcon(e, e.dataset.icon));
window.player.on('state', (s) => { S = s; renderState(); });
window.player.on('playlist', (p) => { list = p; renderList(); });
window.player.on('toast', ({ key, extra }) => toast(extra ? `${t(key)}: ${extra}` : t(key)));
window.player.on('panel', (id) => toggleSheet(id, true));
(async () => {
  // The engine may still be starting when the page is ready.
  for (let i = 0; i < 100; i++) {
    try {
      const d = await window.player.cmd('init');
      settings = d.settings; eqInfo = d.eq; vlcVersion = d.vlcVersion;
      break;
    } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  applyLanguage();
  wake();
  document.body.dataset.ready = '1';
})();
