'use strict';
// Thin binding from Node.js to the native libVLC 3 library.
const path = require('node:path');
const koffi = require('koffi');

const STATES = ['idle', 'opening', 'buffering', 'playing', 'paused', 'stopped', 'ended', 'error'];
const ADJUST = { contrast: 1, brightness: 2, hue: 3, saturation: 4, gamma: 5 };

const TrackDescription = koffi.struct('TrackDescription', { id: 'int', name: 'str', next: 'void *' });
const AudioDevice = koffi.struct('AudioDevice', { next: 'void *', device: 'str', description: 'str' });
const MediaTrack = koffi.struct('MediaTrack', {
  codec: 'uint32', fourcc: 'uint32', id: 'int', type: 'int', profile: 'int', level: 'int',
  detail: 'void *', bitrate: 'uint', language: 'str', description: 'str',
});
const AudioDetail = koffi.struct('AudioDetail', { channels: 'uint', rate: 'uint' });
const VideoDetail = koffi.struct('VideoDetail', {
  height: 'uint', width: 'uint', sarNum: 'uint', sarDen: 'uint', fpsNum: 'uint', fpsDen: 'uint',
});

function bind(dir) {
  // Loading the core first lets Windows resolve libvlc.dll's dependency on it.
  koffi.load(path.join(dir, 'libvlccore.dll'));
  const lib = koffi.load(path.join(dir, 'libvlc.dll'));
  const f = (name, ret, ...args) => lib.func(`libvlc_${name}`, ret, args);
  const P = 'void *';
  return {
    new: f('new', P, 'int', 'const char **'),
    release: f('release', 'void', P),
    version: f('get_version', 'str'),
    errmsg: f('errmsg', 'str'),
    mediaPath: f('media_new_path', P, P, 'str'),
    mediaUrl: f('media_new_location', P, P, 'str'),
    mediaOption: f('media_add_option', 'void', P, 'str'),
    mediaRelease: f('media_release', 'void', P),
    mediaMeta: f('media_get_meta', 'str', P, 'int'),
    mediaTracks: f('media_tracks_get', 'uint', P, koffi.out(koffi.pointer(P))),
    mediaTracksFree: f('media_tracks_release', 'void', P, 'uint'),
    codecName: f('media_get_codec_description', 'str', 'int', 'uint32'),
    playerNew: f('media_player_new', P, P),
    playerRelease: f('media_player_release', 'void', P),
    setMedia: f('media_player_set_media', 'void', P, P),
    getMedia: f('media_player_get_media', P, P),
    setHwnd: f('media_player_set_hwnd', 'void', P, 'uintptr_t'),
    play: f('media_player_play', 'int', P),
    setPause: f('media_player_set_pause', 'void', P, 'int'),
    stop: f('media_player_stop', 'void', P),
    state: f('media_player_get_state', 'int', P),
    time: f('media_player_get_time', 'int64', P),
    setTime: f('media_player_set_time', 'void', P, 'int64'),
    length: f('media_player_get_length', 'int64', P),
    seekable: f('media_player_is_seekable', 'int', P),
    vouts: f('media_player_has_vout', 'uint', P),
    nextFrame: f('media_player_next_frame', 'void', P),
    setRate: f('media_player_set_rate', 'int', P, 'float'),
    chapter: f('media_player_get_chapter', 'int', P),
    chapterCount: f('media_player_get_chapter_count', 'int', P),
    setChapter: f('media_player_set_chapter', 'void', P, 'int'),
    mouseInput: f('video_set_mouse_input', 'void', P, 'uint'),
    keyInput: f('video_set_key_input', 'void', P, 'uint'),
    setVolume: f('audio_set_volume', 'int', P, 'int'),
    setMute: f('audio_set_mute', 'void', P, 'int'),
    audioTracks: f('audio_get_track_description', P, P),
    audioTrack: f('audio_get_track', 'int', P),
    setAudioTrack: f('audio_set_track', 'int', P, 'int'),
    setAudioDelay: f('audio_set_delay', 'int', P, 'int64'),
    devices: f('audio_output_device_enum', P, P),
    devicesFree: f('audio_output_device_list_release', 'void', P),
    setDevice: f('audio_output_device_set', 'void', P, 'str', 'str'),
    subTracks: f('video_get_spu_description', P, P),
    subTrack: f('video_get_spu', 'int', P),
    setSubTrack: f('video_set_spu', 'int', P, 'int'),
    setSubDelay: f('video_set_spu_delay', 'int', P, 'int64'),
    addSlave: f('media_player_add_slave', 'int', P, 'int', 'str', 'bool'),
    tracksFree: f('track_description_list_release', 'void', P),
    setAspect: f('video_set_aspect_ratio', 'void', P, 'str'),
    setCrop: f('video_set_crop_geometry', 'void', P, 'str'),
    setDeinterlace: f('video_set_deinterlace', 'void', P, 'str'),
    snapshot: f('video_take_snapshot', 'int', P, 'uint', 'str', 'uint', 'uint'),
    adjustInt: f('video_set_adjust_int', 'void', P, 'uint', 'int'),
    adjustFloat: f('video_set_adjust_float', 'void', P, 'uint', 'float'),
    eqCount: f('audio_equalizer_get_preset_count', 'uint'),
    eqName: f('audio_equalizer_get_preset_name', 'str', 'uint'),
    eqBands: f('audio_equalizer_get_band_count', 'uint'),
    eqFreq: f('audio_equalizer_get_band_frequency', 'float', 'uint'),
    eqNew: f('audio_equalizer_new', P),
    eqPreset: f('audio_equalizer_new_from_preset', P, 'uint'),
    eqRelease: f('audio_equalizer_release', 'void', P),
    eqGetPreamp: f('audio_equalizer_get_preamp', 'float', P),
    eqSetPreamp: f('audio_equalizer_set_preamp', 'int', P, 'float'),
    eqGetAmp: f('audio_equalizer_get_amp_at_index', 'float', P, 'uint'),
    eqSetAmp: f('audio_equalizer_set_amp_at_index', 'int', P, 'float', 'uint'),
    setEq: f('media_player_set_equalizer', 'int', P, P),
  };
}

// Calls that can wait on VLC's video thread run off the UI thread; otherwise both could wait on each other.
const offThread = (fn, ...args) => new Promise((resolve, reject) =>
  fn.async(...args, (err, res) => (err ? reject(err) : resolve(res))));

class Vlc {
  constructor(dir, hwnd) {
    this.c = bind(dir);
    this.hwnd = hwnd;
    this.queue = Promise.resolve();
  }

  // Load, stop and restart operations must never overlap.
  serial(job) {
    const run = this.queue.then(job);
    this.queue = run.catch(() => {});
    return run;
  }

  start(args) {
    return this.serial(async () => {
      if (this.mp) await this.#dispose();
      const inst = this.c.new(args.length, args);
      if (!inst) throw new Error(`libVLC could not start: ${this.c.errmsg() || 'unknown error'}`);
      this.inst = inst;
      const mp = this.c.playerNew(inst);
      this.c.setHwnd(mp, this.hwnd);
      this.c.mouseInput(mp, 0);
      this.c.keyInput(mp, 0);
      this.mp = mp;
    });
  }

  async #dispose() {
    const { mp, inst } = this;
    this.mp = this.inst = null;
    await offThread(this.c.stop, mp);
    await offThread(this.c.playerRelease, mp);
    await offThread(this.c.release, inst);
  }

  close() { return this.serial(async () => { if (this.mp) await this.#dispose(); }); }

  load(source, isUrl, options) {
    return this.serial(async () => {
      if (!this.mp) return;
      await offThread(this.c.stop, this.mp);
      const media = isUrl ? this.c.mediaUrl(this.inst, source) : this.c.mediaPath(this.inst, source);
      if (!media) throw new Error(this.c.errmsg() || 'Cannot open media');
      for (const o of options) this.c.mediaOption(media, o);
      this.c.setMedia(this.mp, media);
      this.c.mediaRelease(media);
      if (await offThread(this.c.play, this.mp) !== 0) throw new Error(this.c.errmsg() || 'Cannot play media');
    });
  }

  stop() { return this.serial(async () => { if (this.mp) await offThread(this.c.stop, this.mp); }); }

  status() {
    if (!this.mp) return { state: 'opening', time: 0, length: 0, seekable: false, video: false };
    const { c, mp } = this;
    return {
      state: STATES[c.state(mp)] || 'idle',
      time: Math.max(0, Number(c.time(mp))),
      length: Math.max(0, Number(c.length(mp))),
      seekable: !!c.seekable(mp),
      video: c.vouts(mp) > 0,
    };
  }

  #list(head) {
    const out = [];
    for (let p = head; p;) {
      const n = koffi.decode(p, TrackDescription);
      out.push({ id: n.id, name: n.name });
      p = n.next;
    }
    if (head) this.c.tracksFree(head);
    return out;
  }

  tracks() {
    const { c, mp } = this;
    if (!mp) return { audio: [], subs: [], audioId: -1, subId: -1, chapters: 0, chapter: -1 };
    return {
      audio: this.#list(c.audioTracks(mp)), audioId: c.audioTrack(mp),
      subs: this.#list(c.subTracks(mp)), subId: c.subTrack(mp),
      chapters: Math.max(0, c.chapterCount(mp)), chapter: c.chapter(mp),
    };
  }

  devices() {
    if (!this.mp) return [];
    const head = this.c.devices(this.mp);
    const out = [];
    for (let p = head; p;) {
      const n = koffi.decode(p, AudioDevice);
      out.push({ id: n.device || '', name: n.description || '' });
      p = n.next;
    }
    if (head) this.c.devicesFree(head);
    return out;
  }

  adjust(values) {
    if (!this.mp) return;
    const neutral = values.hue === 0 && ['contrast', 'brightness', 'saturation', 'gamma'].every((k) => values[k] === 1);
    this.c.adjustInt(this.mp, 0, neutral ? 0 : 1);
    if (!neutral) for (const k of Object.keys(ADJUST)) this.c.adjustFloat(this.mp, ADJUST[k], values[k]);
  }

  eqInfo() {
    const { c } = this;
    const bands = Array.from({ length: c.eqBands() }, (_, i) => c.eqFreq(i));
    const presets = Array.from({ length: c.eqCount() }, (_, i) => {
      const e = c.eqPreset(i);
      const p = { name: c.eqName(i), preamp: c.eqGetPreamp(e), amps: bands.map((_f, b) => c.eqGetAmp(e, b)) };
      c.eqRelease(e);
      return p;
    });
    return { bands, presets };
  }

  equalizer(eq) {
    if (!this.mp) return;
    if (!eq.on) { this.c.setEq(this.mp, null); return; }
    const e = this.c.eqNew();
    this.c.eqSetPreamp(e, eq.preamp);
    eq.amps.forEach((a, i) => this.c.eqSetAmp(e, a, i));
    this.c.setEq(this.mp, e); // libVLC copies the values
    this.c.eqRelease(e);
  }

  snapshot(file) { return offThread(this.c.snapshot, this.mp, 0, file, 0, 0); }

  info() {
    const { c, mp } = this;
    const media = mp && c.getMedia(mp);
    if (!media) return null;
    const out = { title: c.mediaMeta(media, 0), artist: c.mediaMeta(media, 1), album: c.mediaMeta(media, 4), art: c.mediaMeta(media, 15), tracks: [] };
    const ref = [null];
    const count = c.mediaTracks(media, ref);
    if (count) {
      for (const ptr of koffi.decode(ref[0], koffi.array('void *', count))) {
        const t = koffi.decode(ptr, MediaTrack);
        const row = { type: ['audio', 'video', 'subtitle'][t.type] || 'other', codec: c.codecName(t.type, t.codec), language: t.language || '', bitrate: t.bitrate };
        if (t.type === 0 && t.detail) Object.assign(row, koffi.decode(t.detail, AudioDetail));
        if (t.type === 1 && t.detail) {
          const v = koffi.decode(t.detail, VideoDetail);
          Object.assign(row, { width: v.width, height: v.height, fps: v.fpsDen ? v.fpsNum / v.fpsDen : 0 });
        }
        out.tracks.push(row);
      }
      c.mediaTracksFree(ref[0], count);
    }
    c.mediaRelease(media);
    return out;
  }
}

module.exports = { Vlc };
