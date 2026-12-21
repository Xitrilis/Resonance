'use strict';

const $ = id => document.getElementById(id);

// MARK: - Native Swift WKWebView Promise Bridge

let nextBridgeId = 1;
const pendingBridge = new Map();

window.__resonanceResolve = (id, res) => {
  const p = pendingBridge.get(id);
  if (p) {
    pendingBridge.delete(id);
    clearTimeout(p.timer);
    p.resolve(res);
  }
};

window.__resonanceReject = (id, err) => {
  const p = pendingBridge.get(id);
  if (p) {
    pendingBridge.delete(id);
    clearTimeout(p.timer);
    p.reject(new Error(String(err || 'Bridge error')));
  }
};

function bridge(cmd, params = {}, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    const id = nextBridgeId++;
    const timer = timeoutMs ? setTimeout(() => {
      pendingBridge.delete(id);
      reject(new Error('Сервис долго не отвечает.'));
    }, timeoutMs) : undefined;
    pendingBridge.set(id, { resolve, reject, timer });
    try {
      window.webkit.messageHandlers.resonanceBridge.postMessage({ id, cmd, params });
    } catch (e) {
      pendingBridge.delete(id);
      clearTimeout(timer);
      reject(e);
    }
  });
}

// MARK: - Service Definitions & Constants

const providers = {
  ya: {
    name: 'Яндекс Музыка',
    short: '✳ ЯМ',
    origin: 'https://music.yandex.ru',
    lib: '/collection',
    search: q => '/search?text=' + encodeURIComponent(q)
  },
  sc: {
    name: 'SoundCloud',
    short: '☁ SC',
    origin: 'https://soundcloud.com',
    lib: '/discover',
    search: q => '/search/sounds?q=' + encodeURIComponent(q)
  },
  sp: {
    name: 'Spotify',
    short: '≋ SP',
    origin: 'https://open.spotify.com',
    lib: '/collection/tracks',
    search: q => '/search/' + encodeURIComponent(q) + '/tracks'
  }
};

const names = {
  home: 'Главная',
  all: 'Медиатека',
  ya: 'Яндекс Музыка',
  sc: 'SoundCloud',
  sp: 'Spotify',
  local: 'На этом Mac',
  settings: 'Настройки'
};

const shortBadges = {
  ya: '✳ ЯМ',
  sc: '☁ SC',
  sp: '≋ SP',
  local: '♫ Mac'
};

const stateText = {
  ready: 'подключено',
  partial: 'часть коллекции',
  login: 'войти',
  unknown: 'проверить',
  error: 'повторить',
  empty: 'подключено'
};

const EQ_FREQS = [60, 230, 910, 3600, 8000, 14000];
const EQ_LABELS = ['60 Гц', '230 Гц', '910 Гц', '3.6 кГц', '8 кГц', '14 кГц'];
const EQ_PRESETS = {
  flat: { name: 'Ровный', bands: [0, 0, 0, 0, 0, 0] },
  bass: { name: 'Бас+', bands: [6, 4.5, 1, 0, 1, 2] },
  vocal: { name: 'Вокал', bands: [-2, 0, 4, 4.5, 2, 0] },
  electronic: { name: 'Электроника', bands: [5, 3, -1, 2, 4, 5] },
  rock: { name: 'Рок', bands: [4, 2, -1, 2.5, 4, 3] },
  night: { name: 'Ночной', bands: [-3, 1, 2, 1, -1, -3] }
};

const CURSOR_STYLES = [
  { id: 'dot', name: 'Точка', desc: 'Классическая светящаяся жемчужина' },
  { id: 'comet', name: 'Комета', desc: 'Звезда с мягким шлейфом искр' },
  { id: 'pulse', name: 'Импульс', desc: 'Расходящиеся световые кольца' },
  { id: 'vinyl', name: 'Пластинка', desc: 'Мини-винил, крутящийся по треку' },
  { id: 'note', name: 'Нота ♪', desc: 'Плавная светящаяся нота на волне' },
  { id: 'spark', name: 'Звезда ✦', desc: 'Вращающаяся четырёхлучевая искра' }
];

const GLOW_LEVELS = { off: 0, soft: 0.55, medium: 1.0, vivid: 1.45 };

const fallbackPalettes = {
  ya: { primary: '#ffd452', secondary: '#ff9248', deep: '#4a3420', primaryRgb: '255, 212, 82', secondaryRgb: '255, 146, 72', deepRgb: '74, 52, 32' },
  sc: { primary: '#ff8a4c', secondary: '#ffd166', deep: '#4d2b22', primaryRgb: '255, 138, 76', secondaryRgb: '255, 209, 102', deepRgb: '77, 43, 34' },
  sp: { primary: '#5ce892', secondary: '#5eead4', deep: '#1a4231', primaryRgb: '92, 232, 146', secondaryRgb: '94, 234, 212', deepRgb: '26, 66, 49' },
  local: { primary: '#a5b4fc', secondary: '#d4fc9b', deep: '#2b2d52', primaryRgb: '165, 180, 252', secondaryRgb: '212, 252, 155', deepRgb: '43, 45, 82' },
  default: { primary: '#d4fc9b', secondary: '#7ef3d4', deep: '#3c294a', primaryRgb: '212, 252, 155', secondaryRgb: '126, 243, 212', deepRgb: '60, 41, 74' }
};
const lightPalette = {
  primaryRgb: '94, 75, 196', secondaryRgb: '56, 106, 157', deepRgb: '63, 54, 117'
};

const sleep = ms => new Promise(r => setTimeout(r, ms));
const text = (tag, content, cls) => Object.assign(document.createElement(tag), { textContent: content, className: cls || '' });
const report = message => { $('status').textContent = message || ''; };
const format = t => {
  const sec = Math.max(0, Math.floor(Number(t) || 0));
  return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
};

// MARK: - App State

let collection = { ya: [], sc: [], sp: [] };
let discover = { ya: [], sc: [], sp: [] };
let states = {};
let accounts = {};
let times = {};
let local = [];
let recentlyPlayed = [];
let newTrackKeys = [];
let filter = 'home';
let homeSourceFilter = 'all';
let homeNewLimit = 12;
let found = [];
let lookup = '';
let epoch = 0;
let queue = [];
let queuePosition = -1;
const QUEUE_PAGE_SIZE = 40;
let queueLimit = QUEUE_PAGE_SIZE;
let current = null;
let activePlaybackService = null; // 'ya' | 'sc' | 'sp' | null
let generation = 0;
let fullAttemptGeneration = null;
let finishedGeneration = -1;
let pendingPlaybackGeneration = null;
let confirmed = false;
let playing = false;
let duration = 0;
let elapsed = 0;
let displayElapsed = 0;
let elapsedAnchor = 0;
let elapsedAnchorTs = 0;
let lastAnimTs = 0;
let lastElapsedSecText = -1;
let editingSeek = false;
let seekPreviewRatio = 0;
let seekRevision = 0;
let pendingServiceSeek = null;
let pollingGeneration = null;
let shown = 100;
let volume = 0.85;
let muted = false;
let shuffle = false;
let repeatMode = 'off'; // 'off' | 'all' | 'one'
let widgetCompact = false;
let appTheme = 'dark';
let appIconStyle = 'theme';
let dockVisualizer = 'gemini';
let vizMode = 'wave'; // 'wave' | 'spectrum' | 'ribbon' | 'flat'
let cursorStyle = 'dot'; // 'dot' | 'comet' | 'pulse' | 'vinyl' | 'note' | 'spark'
let waveSensitivity = 1.0;
let glowLevel = 'medium'; // 'off' | 'soft' | 'medium' | 'vivid'
let adaptivePalette = true;
let vinylSpin = true;
let alwaysStartZero = true;
let autoAdvance = true;
let smoothFade = true;
let eqEnabled = false;
let eqPreset = 'flat';
let eqBands = [0, 0, 0, 0, 0, 0];
let lyricsLayout = 'hybrid'; // hybrid | full
let lyricsOpen = false;
let lyricsRequestToken = 0;
let lyricsActiveIndex = -1;
let lyricsOffsetSec = 0;
let lyricsSmoothTime = 0;
let lyricsUserBrowseUntil = 0;
let lyricsProgrammaticScrollUntil = 0;
let lyricsRenderedKey = '';
let lyricsLineEls = [];
let lyricsCurrentState = { key: '', status: 'idle', found: false, synced: false, lines: [], plainLines: [], provider: '' };
const lyricsCache = new Map();
let confirmedServiceTitle = '';
let startingEmbedGeneration = null;
let lastNowPlayingPush = 0;
let recordedGeneration = -1;
let yaForceZeroUntil = 0;
let yaConfirmedAt = 0;
let localPickerOpen = false;

const busy = new Set();
const rescanAfterLogin = new Set();
const workerTails = new Map();
const accountVersion = { ya: 0, sc: 0, sp: 0 };
let searchCount = 0;

function updateSyncSpinner() {
  $('sync').classList.toggle('spinning', busy.size > 0 || searchCount > 0);
}

// Collection changes share a worker. Searches have a separate one per service.
function withWorker(service, role, operation) {
  const key = service + ':' + role;
  const previous = workerTails.get(key) || Promise.resolve();
  const task = previous.catch(() => {}).then(async () => {
    try {
      return await operation();
    } finally {
      await bridge('service.closeWorker', { service, role }).catch(() => {});
    }
  });
  workerTails.set(key, task);
  return task.finally(() => {
    if (workerTails.get(key) === task) workerTails.delete(key);
  });
}

// Dynamic extracted album art palette
let albumPalette = fallbackPalettes.default;
let themeColors = {
  p: [212, 252, 155],
  s: [126, 243, 212],
  d: [60, 41, 74]
};

// MARK: - Real Audio Analysis & Beat Engine (100% Genuine — Zero-Lag Beat Sync)

const BAND_COUNT = 32;
const WAVE_PCM_COUNT = 128;

let audioTapStatus = 'idle'; // idle | starting | active | silent | denied | unsupported
let audioTapStopTimer = null;
let audioTapStarting = false;

const audioState = {
  bands: new Float32Array(BAND_COUNT),
  wave: new Float32Array(WAVE_PCM_COUNT),
  bass: 0,
  mid: 0,
  high: 0,
  rms: 0,
  beat: 0,
  grow: 0, // 0 = perfectly flat resting line, 1 = wave fully emerged out of the line
  live: false,
  sourceKind: 'none', // 'coreaudio' | 'webaudio' | 'none'
  lastLiveTs: 0
};

// Local Web Audio API Analyser + Real 6-Band Graphic Equalizer DSP (zero-permission 120fps FFT!)
let localAudioCtx = null;
let localMediaSource = null;
let localEqFilters = [];
let localGainNode = null;
let localPauseTimer = null;
let localAnalyser = null;
let localFreqFloat = null;
let localTimeData = null;
let localPrevSpec = null;
let localSlowAGC = 0.14;
let localKickFloor = 0.04;
let localBeatEnv = 0;
let localSmoothedBands = new Float32Array(BAND_COUNT);

function applyLocalEQ() {
  if (!localEqFilters.length || !localAudioCtx) return;
  const now = localAudioCtx.currentTime;
  for (let i = 0; i < localEqFilters.length; i++) {
    const g = eqEnabled ? Number(eqBands[i] || 0) : 0;
    try {
      localEqFilters[i].gain.setTargetAtTime(g, now, 0.025);
    } catch {
      localEqFilters[i].gain.value = g;
    }
  }
}

function ensureLocalWebAudio() {
  if (localAnalyser) {
    if (localAudioCtx && localAudioCtx.state === 'suspended') {
      localAudioCtx.resume().catch(() => {});
    }
    applyLocalEQ();
    return true;
  }
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    const audioEl = $('audio');
    localAudioCtx = new AC();
    localMediaSource = localAudioCtx.createMediaElementSource(audioEl);

    // Build real 6-band BiquadFilter chain
    localEqFilters = EQ_FREQS.map((freq, idx) => {
      const f = localAudioCtx.createBiquadFilter();
      f.type = idx === 0 ? 'lowshelf' : idx === EQ_FREQS.length - 1 ? 'highshelf' : 'peaking';
      f.frequency.value = freq;
      f.Q.value = 1.1;
      f.gain.value = eqEnabled ? Number(eqBands[idx] || 0) : 0;
      return f;
    });

    localGainNode = localAudioCtx.createGain();
    localGainNode.gain.value = 1.0;

    localAnalyser = localAudioCtx.createAnalyser();
    localAnalyser.fftSize = 2048;
    localAnalyser.smoothingTimeConstant = 0.12;

    let node = localMediaSource;
    for (const f of localEqFilters) {
      node.connect(f);
      node = f;
    }
    node.connect(localGainNode);
    localGainNode.connect(localAnalyser);
    localAnalyser.connect(localAudioCtx.destination);

    localFreqFloat = new Uint8Array(localAnalyser.frequencyBinCount);
    localTimeData = new Float32Array(localAnalyser.fftSize);
    localPrevSpec = new Float32Array(localAnalyser.frequencyBinCount);
    return true;
  } catch {
    return false;
  }
}

function sampleLocalWebAudio() {
  if (!localAnalyser || !playing || current?.source !== 'local') return;
  if (localAudioCtx && localAudioCtx.state === 'suspended') {
    localAudioCtx.resume().catch(() => {});
  }
  localAnalyser.getByteFrequencyData(localFreqFloat);
  localAnalyser.getFloatTimeDomainData(localTimeData);

  const n = localTimeData.length;
  let sumSq = 0;
  let maxAbs = 0;
  for (let i = 0; i < n; i++) {
    const v = localTimeData[i];
    sumSq += v * v;
    const a = Math.abs(v);
    if (a > maxAbs) maxAbs = a;
  }
  const rmsRaw = Math.sqrt(sumSq / n);
  const hasAudio = maxAbs > 0.0005;

  if (rmsRaw > 0.002) {
    localSlowAGC = rmsRaw > localSlowAGC ? localSlowAGC * 0.90 + rmsRaw * 0.10 : localSlowAGC * 0.996 + rmsRaw * 0.004;
    localSlowAGC = Math.max(0.045, Math.min(0.65, localSlowAGC));
  } else {
    localSlowAGC = Math.max(0.08, localSlowAGC * 0.995);
  }

  const waveScale = Math.max(0.07, localSlowAGC * 1.6);
  const step = Math.floor(n / WAVE_PCM_COUNT);
  for (let i = 0; i < WAVE_PCM_COUNT; i++) {
    audioState.wave[i] = Math.max(-1, Math.min(1, localTimeData[i * step] / waveScale));
  }

  const sr = localAudioCtx?.sampleRate || 44100;
  const binHz = sr / localAnalyser.fftSize;
  const halfN = localFreqFloat.length;

  const magAt = hz => {
    const fb = hz / binHz;
    const i0 = Math.max(1, Math.min(halfN - 2, Math.floor(fb)));
    const frac = Math.max(0, Math.min(1, fb - i0));
    return ((localFreqFloat[i0] * (1 - frac) + localFreqFloat[i0 + 1] * frac) / 255);
  };

  // Dedicated kick transient detection (36..115 Hz)
  const kLo = Math.max(1, Math.floor(36 / binHz));
  const kHi = Math.min(halfN - 1, Math.max(kLo + 1, Math.ceil(115 / binHz)));
  let kickE = 0;
  let kickFlux = 0;
  for (let k = kLo; k <= kHi; k++) {
    const m = localFreqFloat[k] / 255;
    kickE += m;
    const d = m - localPrevSpec[k];
    if (d > 0) kickFlux += d;
  }
  kickE /= kHi - kLo + 1;
  for (let k = 0; k < halfN; k++) localPrevSpec[k] = localFreqFloat[k] / 255;

  localKickFloor = localKickFloor * 0.93 + kickE * 0.07;
  const kickPunch = Math.max(0, (kickE - localKickFloor * 0.64) * 1.25) + kickFlux * 0.62;
  const rawBeat = hasAudio ? Math.tanh(Math.max(0, kickPunch) * 1.05) : 0;
  if (rawBeat > localBeatEnv) localBeatEnv = localBeatEnv * 0.42 + rawBeat * 0.58;
  else {
    localBeatEnv *= 0.85;
    if (localBeatEnv < 0.006) localBeatEnv = 0;
  }

  const minF = 38;
  const maxF = Math.min(13500, sr * 0.44);
  const ratio = Math.pow(maxF / minF, 1 / BAND_COUNT);

  let bassSum = 0;
  let midSum = 0;
  let highSum = 0;
  for (let b = 0; b < BAND_COUNT; b++) {
    const fLo = minF * Math.pow(ratio, b);
    const fHi = fLo * ratio;
    const fMid = Math.sqrt(fLo * fHi);
    const iLo = Math.max(1, Math.min(halfN - 1, Math.floor(fLo / binHz)));
    const iHi = Math.max(iLo, Math.min(halfN - 1, Math.ceil(fHi / binHz)));
    let val = 0;
    if (iHi - iLo <= 1) {
      val = magAt(fMid);
    } else {
      let peak = 0;
      let avg = 0;
      for (let k = iLo; k <= iHi; k++) {
        const m = localFreqFloat[k] / 255;
        if (m > peak) peak = m;
        avg += m;
      }
      avg /= iHi - iLo + 1;
      val = peak * 0.52 + avg * 0.48;
    }
    const shaped = Math.tanh(Math.pow(Math.max(0, val * (1 + b * 0.024)), 1.18) * 1.08);
    const prev = localSmoothedBands[b];
    const next = shaped > prev ? prev * 0.52 + shaped * 0.48 : prev * 0.82 + shaped * 0.18;
    localSmoothedBands[b] = next;
    audioState.bands[b] = next;
    if (b < 8) bassSum += next;
    else if (b < 20) midSum += next;
    else highSum += next;
  }

  const rmsNorm = Math.tanh(rmsRaw / Math.max(0.05, localSlowAGC * 1.32));
  ingestRealAudioFrame(bassSum / 8, midSum / 12, highSum / 12, rmsNorm, localBeatEnv, hasAudio, 'webaudio');
}

// Entry point called at ~60fps from Swift CoreAudioTapAnalyzer (zero extra lag!)
window.__resonanceAudio = (bands32, wave128, bass, mid, high, rms, beat, live, ioFresh = live) => {
  if (!playing || !current || current.source === 'local') return;
  if (ioFresh) lastTapFrameTs = performance.now();
  const bLen = Math.min(BAND_COUNT, bands32.length);
  for (let i = 0; i < bLen; i++) {
    audioState.bands[i] = Math.max(0, Math.min(1, bands32[i] / 100));
  }
  const wLen = Math.min(WAVE_PCM_COUNT, wave128.length);
  for (let i = 0; i < wLen; i++) {
    audioState.wave[i] = Math.max(-1, Math.min(1, wave128[i] / 100));
  }
  ingestRealAudioFrame(bass, mid, high, rms, beat, Boolean(live), 'coreaudio');
};

function ingestRealAudioFrame(bass, mid, high, rms, beat, live, kind) {
  audioState.bass = bass;
  audioState.mid = mid;
  audioState.high = high;
  audioState.rms = rms;
  audioState.beat = beat;

  if (live) {
    audioState.live = true;
    audioState.sourceKind = kind;
    audioState.lastLiveTs = performance.now();
  }
}

let trackPeaks = [];
let waveformRequest = '';

async function loadTrackWaveform(track) {
  const request = JSON.stringify([track.key, track.waveformUrl || '']);
  if (waveformRequest === request) return;
  waveformRequest = request;
  trackPeaks = [];
  if (track.source !== 'local' && track.source !== 'sc') return;
  try {
    const result = await bridge('track.waveform', {
      key: track.key, source: track.source, url: track.url,
      localId: track.localId || null, waveformUrl: track.waveformUrl || null
    }, 60000);
    if (waveformRequest === request && Array.isArray(result?.peaks)) {
      trackPeaks = result.peaks.map(v => Math.min(1, Math.max(0, Number(v) || 0)));
      lastStillDockFrame = '';
    }
  } catch {}
}

let lastTapFrameTs = 0;
let lastTapHealTs = 0;
let playingStartedTs = 0;

function startCoreAudioTapIfNeeded(forceEnsure = false) {
  if (audioTapStopTimer) {
    clearTimeout(audioTapStopTimer);
    audioTapStopTimer = null;
  }
  if (!current || current.source === 'local') return;
  if (audioTapStarting || audioTapStatus === 'unsupported') return;
  if (forceEnsure || audioTapStatus === 'idle') {
    audioTapStarting = true;
    bridge('audioTap.start', {}, 5000)
      .then(r => {
        if (r?.status) audioTapStatus = r.status;
        updateLiveIndicators();
      })
      .catch(() => {})
      .finally(() => { audioTapStarting = false; });
  }
}

function scheduleCoreAudioTapStop() {
  if (audioTapStopTimer) clearTimeout(audioTapStopTimer);
  // Keep CoreAudio tap alive across song switches (only release after 60s of real pause!)
  audioTapStopTimer = setTimeout(() => {
    if (!playing || current?.source === 'local') {
      bridge('audioTap.stop', {}).catch(() => {});
      audioTapStatus = 'idle';
      audioState.live = false;
      updateLiveIndicators();
    }
  }, 60000);
}

function updateLiveIndicators() {
  const el = $('setLiveStatus');
  if (!el) return;
  const freshLive = audioState.live && performance.now() - audioState.lastLiveTs < 1200;
  let label = 'Готов · включается автоматически при воспроизведении';
  if (playing && freshLive) {
    label = audioState.sourceKind === 'webaudio'
      ? 'Активен (локальный Web Audio DSP)'
      : 'Активен (системный поток CoreAudio)';
  } else if (current?.source !== 'local') {
    if (audioTapStatus === 'denied') label = 'Требуется доступ к системному аудио в macOS';
    else if (audioTapStatus === 'silent' && playing) label = 'Ожидаю звук от системного потока';
    else if (audioTapStatus === 'unsupported') label = 'Доступно для локальных файлов (требуется macOS 14.2+)';
  }
  if (el.textContent !== label) el.textContent = label;
}

function applyVisualSettings() {
  const mult = GLOW_LEVELS[glowLevel] ?? 1.0;
  document.documentElement.style.setProperty('--glow-mult', String(mult));
  document.body.classList.toggle('no-vinyl-spin', !vinylSpin);
}

function setAppIconStyle(style) {
  appIconStyle = style === 'light' || style === 'dark' ? style : 'theme';
  const resolved = appIconStyle === 'theme' ? appTheme : appIconStyle;
  $('brandLogo').src = `resonance-icon-${resolved}.png`;
}

function setAppTheme(theme) {
  appTheme = theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = appTheme;
  setAppIconStyle(appIconStyle);
  setThemePalette(albumPalette);
  lastStillDockFrame = '';
}

// MARK: - Dynamic Album-Art Atmosphere Palette

function setThemePalette(pal) {
  albumPalette = pal || fallbackPalettes.default;
  const light = appTheme === 'light';
  const p = light && albumPalette === fallbackPalettes.default ? lightPalette : albumPalette;
  const parseRgb = s => String(s).split(',').map(Number);
  const onLight = rgb => {
    const linear = rgb.map(n => {
      const channel = n / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    const luminance = linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
    const scale = luminance > 0.125 ? (0.125 / luminance) ** 0.47 : 1;
    return rgb.map(n => Math.floor(n * scale));
  };
  const primary = parseRgb(p.primaryRgb);
  const secondary = parseRgb(p.secondaryRgb);
  const primaryRgb = light ? onLight(primary) : primary;
  const secondaryRgb = light ? onLight(secondary) : secondary;
  const root = document.documentElement.style;
  root.setProperty('--accent-1', light ? `rgb(${primaryRgb.join(',')})` : p.primary);
  root.setProperty('--accent-2', light ? `rgb(${secondaryRgb.join(',')})` : p.secondary);
  root.setProperty('--accent-1-rgb', primaryRgb.join(','));
  root.setProperty('--accent-2-rgb', secondaryRgb.join(','));
  root.setProperty('--deep-rgb', p.deepRgb);

  themeColors = {
    p: primaryRgb,
    s: secondaryRgb,
    d: parseRgb(p.deepRgb)
  };
  if (filter === 'settings') drawEqCurve();
}

async function applyPaletteForTrack(track) {
  if (!adaptivePalette || !track) {
    setThemePalette(fallbackPalettes.default);
    return;
  }
  const fallback = fallbackPalettes[track.source] || fallbackPalettes.default;
  if (!track.art) {
    setThemePalette(fallback);
    return;
  }
  const targetKey = track.key;
  const artURL = track.art;
  setThemePalette(fallback);
  try {
    const pal = await bridge('art.palette', { url: artURL });
    if (!adaptivePalette || current?.key !== targetKey || current.art !== artURL) return;
    if (pal && pal.primary && pal.primaryRgb) {
      setThemePalette(pal);
    }
  } catch {}
}

// MARK: - High-DPI Canvas Render Loop (Waveform Scrubber + Hero Live Aura)

const waveCanvas = $('waveCanvas');
const waveCtx = waveCanvas.getContext('2d');
const heroCanvas = $('heroCanvas');
const heroCtx = heroCanvas.getContext('2d');

let waveHoverRatio = -1;
let lastCssPulseTs = 0;
let lastDockSampleTs = 0;
let lastDecorationTs = 0;
let lastStatusRefreshTs = 0;
let lastCssEnergy = '';
let lastStillDockFrame = '';
let heroAuraDrawn = false;

function canvasInk(alpha = 1) {
  return `rgba(${appTheme === 'light' ? '39,47,78' : '255,255,255'},${alpha})`;
}

function syncCanvasSize(canvas, cssW, cssH) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(1, Math.round(cssW * dpr));
  const h = Math.max(1, Math.round(cssH * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  return { w: cssW, h: cssH, dpr };
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function catmullRomBand(pos) {
  const maxI = BAND_COUNT - 1;
  const i1 = Math.max(0, Math.min(maxI, Math.floor(pos)));
  const t = pos - i1;
  const i0 = Math.max(0, i1 - 1);
  const i2 = Math.min(maxI, i1 + 1);
  const i3 = Math.min(maxI, i1 + 2);
  const p0 = audioState.bands[i0];
  const p1 = audioState.bands[i1];
  const p2 = audioState.bands[i2];
  const p3 = audioState.bands[i3];
  const t2 = t * t;
  const t3 = t2 * t;
  const v = 0.5 * (
    (2 * p1) +
    (-p0 + p2) * t +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * t3
  );
  return Math.max(0, Math.min(1, v));
}

// Reusable high-density pixel curve buffers (zero GC churn at 60fps)
let curveBufA = new Float32Array(1024);
let curveBufB = new Float32Array(1024);
let renderCurve = new Float32Array(1024);
let wavePhase = 0;

function bandRangeAvg(from, to) {
  let s = 0;
  for (let i = from; i <= to; i++) s += audioState.bands[i];
  return s / (to - from + 1);
}

function eqVisualWeight(groupIdx) {
  if (!eqEnabled) return 1;
  const db = Number(eqBands[groupIdx] || 0);
  // Subtle visual frequency shaping (+/- ~28% max) so EQ adjustments softly reflect in the wave too
  return Math.max(0.72, Math.min(1.32, 1 + (db / 12) * 0.28));
}

function computeBeatCurve(n, grow, dt) {
  if (curveBufA.length < n) {
    curveBufA = new Float32Array(n);
    curveBufB = new Float32Array(n);
    renderCurve = new Float32Array(n);
  }
  const beat = audioState.beat;
  const rms = audioState.rms;
  const sens = Math.max(0.4, Math.min(1.6, Number(waveSensitivity) || 1.0));

  // 6 real FFT frequency energy groups driving ONE unified full-width flowing wave (NOT mirrored from center!)
  const gSub = bandRangeAvg(0, 3) * eqVisualWeight(0);
  const gBass = bandRangeAvg(4, 8) * eqVisualWeight(1);
  const gLowMid = bandRangeAvg(9, 14) * eqVisualWeight(2);
  const gMid = bandRangeAvg(15, 20) * eqVisualWeight(3);
  const gHighMid = bandRangeAvg(21, 26) * eqVisualWeight(4);
  const gTreble = bandRangeAvg(27, 31) * eqVisualWeight(5);

  const ph = wavePhase;
  const twoPi = Math.PI * 2;
  const beatLift = (0.52 + beat * 0.48) * sens;

  for (let i = 0; i < n; i++) {
    const nx = i / Math.max(1, n - 1);
    const edge = Math.pow(Math.sin(nx * Math.PI), 0.44);

    // Unified organic flowing harmonics across the entire width (left -> right, zero center symmetry)
    const w0 = (0.55 + 0.45 * Math.sin(nx * twoPi * 1.15 - ph * 0.82)) * gSub;
    const w1 = (0.52 + 0.48 * Math.sin(nx * twoPi * 2.10 - ph * 1.20 + 1.05)) * gBass;
    const w2 = (0.50 + 0.50 * Math.sin(nx * twoPi * 3.35 - ph * 1.58 + 2.30)) * gLowMid;
    const w3 = (0.50 + 0.50 * Math.sin(nx * twoPi * 4.90 - ph * 1.96 + 0.70)) * gMid;
    const w4 = (0.50 + 0.50 * Math.sin(nx * twoPi * 7.10 - ph * 2.38 + 3.45)) * gHighMid;
    const w5 = (0.50 + 0.50 * Math.sin(nx * twoPi * 10.2 - ph * 2.82 + 1.80)) * gTreble;

    const combined = (w0 * 0.34 + w1 * 0.27 + w2 * 0.20 + w3 * 0.16 + w4 * 0.11 + w5 * 0.08) * beatLift + rms * 0.12 * sens;
    curveBufA[i] = Math.tanh(combined * 1.18) * edge * grow;
  }

  // 4 fast spatial smoothing passes -> pure unified liquid silk line
  for (let pass = 0; pass < 4; pass++) {
    const src = pass % 2 === 0 ? curveBufA : curveBufB;
    const dst = pass % 2 === 0 ? curveBufB : curveBufA;
    dst[0] = 0;
    dst[n - 1] = 0;
    for (let i = 1; i < n - 1; i++) {
      dst[i] = src[i - 1] * 0.25 + src[i] * 0.50 + src[i + 1] * 0.25;
    }
  }

  // Frame-rate-independent 120fps exponential smoothing (identical butter-smooth physics at 60Hz and 120Hz ProMotion!)
  const stepDt = Math.max(0.001, Math.min(0.05, dt || 0.016));
  const riseAlpha = 1 - Math.exp(-19 * stepDt);
  const fallAlpha = 1 - Math.exp(-9.5 * stepDt);
  for (let i = 0; i < n; i++) {
    const target = curveBufA[i];
    const prev = renderCurve[i];
    const alpha = target > prev ? riseAlpha : fallAlpha;
    renderCurve[i] = prev + (target - prev) * alpha;
  }
  return renderCurve;
}

function drawPlayheadCursor(ctx, x, y, style, nowSec, beat, grow, pr, pg, pb, sr, sg, sb, isMoving, allowSpin = true) {
  ctx.save();
  if (style === 'comet') {
    // Glowing comet with smooth stardust tail trailing along the played bar
    const tailLen = 22 + (isMoving ? 10 : 0) + grow * beat * 8;
    const tailGrad = ctx.createLinearGradient(x - tailLen, y, x, y);
    tailGrad.addColorStop(0, `rgba(${pr},${pg},${pb},0)`);
    tailGrad.addColorStop(0.55, `rgba(${sr},${sg},${sb},0.48)`);
    tailGrad.addColorStop(1, canvasInk(0.95));
    ctx.strokeStyle = tailGrad;
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(Math.max(0, x - tailLen), y);
    ctx.lineTo(x, y);
    ctx.stroke();

    // Soft floating stardust sparkles trailing behind
    for (let i = 0; i < 5; i++) {
      const phase = ((nowSec * (isMoving ? 1.55 : 0.7) + i * 0.21) % 1);
      const sx = x - 4 - phase * tailLen * 0.92;
      if (sx < 1) continue;
      const sy = y + Math.sin(phase * 9 + i * 2.1 + nowSec * 2.5) * (2.2 + phase * 3.0);
      const srDot = (1 - phase) * 1.65;
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(0.4, srDot), 0, Math.PI * 2);
      ctx.fillStyle = i % 2 === 0
        ? canvasInk((1 - phase) * 0.85)
        : `rgba(${pr},${pg},${pb},${((1 - phase) * 0.85).toFixed(3)})`;
      ctx.fill();
    }

    const r = 3.8 + grow * beat * 1.1;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = canvasInk();
    ctx.shadowColor = `rgba(${pr},${pg},${pb},0.92)`;
    ctx.shadowBlur = 9 + grow * beat * 6;
    ctx.fill();
  } else if (style === 'pulse') {
    // Expanding concentric light rings pulsing softly from the playhead
    const speed = isMoving ? 0.92 : 0.45;
    for (let k = 0; k < 2; k++) {
      const p = (nowSec * speed + k * 0.5) % 1;
      const ringR = 3.5 + p * (9.5 + grow * beat * 3.5);
      const alpha = Math.pow(1 - p, 1.55) * 0.72;
      ctx.beginPath();
      ctx.arc(x, y, ringR, 0, Math.PI * 2);
      ctx.strokeStyle = k === 0
        ? `rgba(${pr},${pg},${pb},${alpha.toFixed(3)})`
        : `rgba(${sr},${sg},${sb},${alpha.toFixed(3)})`;
      ctx.lineWidth = 1.45;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(x, y, 3.6 + grow * beat * 0.9, 0, Math.PI * 2);
    ctx.fillStyle = canvasInk();
    ctx.shadowColor = `rgba(${pr},${pg},${pb},0.85)`;
    ctx.shadowBlur = 7;
    ctx.fill();
  } else if (style === 'vinyl') {
    // Spinning miniature vinyl record right on the playhead
    const r = 6.2 + grow * beat * 0.6;
    const angle = !allowSpin ? 0 : (isMoving ? nowSec * 3.6 : nowSec * 0.55);
    ctx.translate(x, y);
    ctx.rotate(angle);

    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = '#141620';
    ctx.shadowColor = `rgba(${pr},${pg},${pb},0.72)`;
    ctx.shadowBlur = 7;
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 0.8;
    ctx.stroke();

    // Subtle groove sheen arc
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.72, -0.5, 0.9);
    ctx.strokeStyle = 'rgba(255,255,255,0.34)';
    ctx.lineWidth = 0.9;
    ctx.stroke();

    // Colored center label
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.42, 0, Math.PI * 2);
    ctx.fillStyle = `rgb(${pr},${pg},${pb})`;
    ctx.fill();

    // Spindle pinhole
    ctx.beginPath();
    ctx.arc(0, 0, 1.05, 0, Math.PI * 2);
    ctx.fillStyle = '#0e1017';
    ctx.fill();
  } else if (style === 'note') {
    // Gently swaying glowing eighth note ♪ riding along the track bar
    const sway = Math.sin(nowSec * (isMoving ? 3.8 : 1.8)) * (isMoving ? 0.16 : 0.06);
    const bob = isMoving ? -Math.abs(Math.sin(nowSec * 3.8)) * (1.8 + grow * beat * 1.4) : 0;
    ctx.translate(x, y + bob);
    ctx.rotate(sway);

    ctx.fillStyle = canvasInk();
    ctx.strokeStyle = canvasInk();
    ctx.shadowColor = `rgba(${pr},${pg},${pb},0.92)`;
    ctx.shadowBlur = 8 + grow * beat * 5;

    // Oval tilted notehead
    ctx.beginPath();
    ctx.ellipse(-1.2, 1.2, 3.1, 2.2, -0.35, 0, Math.PI * 2);
    ctx.fill();

    // Stem
    ctx.lineWidth = 1.55;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(1.5, 0.4);
    ctx.lineTo(1.5, -8.2);
    ctx.stroke();

    // Graceful curved flag
    ctx.beginPath();
    ctx.moveTo(1.5, -8.2);
    ctx.quadraticCurveTo(6.2, -6.4, 4.6, -2.5);
    ctx.stroke();
  } else if (style === 'spark') {
    // Rotating shimmering 4-point star ✦
    const rot = nowSec * (isMoving ? 1.8 : 0.65);
    const s = (5.8 + Math.sin(nowSec * 4.5) * 0.7 + grow * beat * 1.5);
    ctx.translate(x, y);
    ctx.rotate(rot);

    ctx.shadowColor = `rgba(${pr},${pg},${pb},0.92)`;
    ctx.shadowBlur = 9 + grow * beat * 6;
    ctx.fillStyle = canvasInk();

    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const rad = i % 2 === 0 ? s : s * 0.28;
      const px0 = Math.cos(a) * rad;
      const py0 = Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(px0, py0);
      else ctx.lineTo(px0, py0);
    }
    ctx.closePath();
    ctx.fill();

    // Accent center diamond
    ctx.beginPath();
    ctx.arc(0, 0, 1.6, 0, Math.PI * 2);
    ctx.fillStyle = `rgb(${pr},${pg},${pb})`;
    ctx.fill();
  } else {
    // Default 'dot': Luminous sleek pearl orb
    const orbR = 3.6 + grow * beat * 1.1;
    ctx.beginPath();
    ctx.arc(x, y, orbR, 0, Math.PI * 2);
    ctx.fillStyle = canvasInk();
    ctx.shadowColor = `rgba(${pr},${pg},${pb},0.88)`;
    ctx.shadowBlur = 6 + grow * beat * 6;
    ctx.fill();
  }
  ctx.restore();
}

// One column per FFT band, ordered from low to high frequencies.
const spectrumBarLevels = new Float32Array(BAND_COUNT);
const spectrumPeakLevels = new Float32Array(BAND_COUNT);
const spectrumPeakUntil = new Float64Array(BAND_COUNT);

function updateSpectrumBars(nowMs, dt, hasSound) {
  const attack = 1 - Math.exp(-dt / 0.045);
  const release = 1 - Math.exp(-dt / 0.17);
  for (let i = 0; i < BAND_COUNT; i++) {
    const level = spectrumBarLevels[i];
    const weighted = Math.max(0, audioState.bands[i] - 0.012) * waveSensitivity;
    const target = hasSound ? Math.min(1, Math.pow(weighted * 1.45, 0.75)) : 0;
    const next = level + (target - level) * (target > level ? attack : release);
    spectrumBarLevels[i] = next < 0.001 ? 0 : next;
    if (hasSound && next > spectrumPeakLevels[i]) {
      spectrumPeakLevels[i] = next;
      spectrumPeakUntil[i] = nowMs + 140;
    } else if (!hasSound || nowMs >= spectrumPeakUntil[i]) {
      spectrumPeakLevels[i] = Math.max(next, spectrumPeakLevels[i] - dt * (hasSound ? 1.65 : 3.8));
    }
  }
}

function resetTrackVisualization() {
  audioState.bands.fill(0);
  audioState.wave.fill(0);
  Object.assign(audioState, {
    bass: 0, mid: 0, high: 0, rms: 0, beat: 0, grow: 0,
    live: false, lastLiveTs: 0, sourceKind: 'none'
  });
  localSmoothedBands.fill(0);
  localPrevSpec?.fill(0);
  localBeatEnv = 0;
  renderCurve.fill(0);
  spectrumBarLevels.fill(0);
  spectrumPeakLevels.fill(0);
  spectrumPeakUntil.fill(0);
}

function drawGptSpectrum(ctx, w, h, grow, progress, colors) {
  const mid = h / 2;
  const pitch = w / BAND_COUNT;
  const barW = Math.min(7, pitch * 0.56);
  const heightLimit = h * 0.39 * grow;
  const { p, s } = colors;
  const primary = p.join(',');
  const secondary = s.join(',');
  const bars = ctx.createLinearGradient(0, 0, w, 0);
  bars.addColorStop(0, `rgba(${primary},0.96)`);
  bars.addColorStop(0.58, `rgba(${secondary},0.84)`);
  bars.addColorStop(1, `rgba(${secondary},0.62)`);

  if (grow > 0.004 && !((editingSeek || waveHoverRatio >= 0) && trackPeaks.length)) {
    ctx.beginPath();
    for (let i = 0; i < BAND_COUNT; i++) {
      const barH = spectrumBarLevels[i] * heightLimit;
      if (barH < 0.55) continue;
      const x = (i + 0.5) * pitch - barW / 2;
      ctx.rect(x, mid - 1 - barH, barW, barH);
    }
    ctx.fillStyle = bars;
    ctx.fill();

    ctx.beginPath();
    for (let i = 0; i < BAND_COUNT; i++) {
      const reflection = spectrumBarLevels[i] * heightLimit * 0.52;
      const x = (i + 0.5) * pitch - barW / 2;
      if (reflection >= 0.55) ctx.rect(x, mid + 2, barW, reflection);
      const peak = spectrumPeakLevels[i] * heightLimit;
      if (peak - spectrumBarLevels[i] * heightLimit > 1.55) ctx.rect(x, mid - 2 - peak, barW, 1);
    }
    ctx.globalAlpha = 0.34;
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  ctx.fillStyle = canvasInk(0.22);
  drawRoundedRect(ctx, 0, mid - 1, w, 2, 1);
  ctx.fill();
  if (progress > 0) {
    ctx.fillStyle = bars;
    drawRoundedRect(ctx, 0, mid - 1, progress, 2, 1);
    ctx.fill();
  }
  if (waveHoverRatio >= 0 && duration > 0) {
    ctx.fillStyle = canvasInk(0.70);
    ctx.fillRect(Math.min(w - 1, w * waveHoverRatio), mid - 4, 1, 8);
  }
}

function renderWaveformFrame(nowMs, dt) {
  const rect = waveCanvas.getBoundingClientRect();
  if (rect.width < 10 || rect.height < 10) return;
  const staticCursor = !duration || cursorStyle === 'dot' || (cursorStyle === 'vinyl' && !vinylSpin);
  if (!playing && !editingSeek && audioState.grow === 0 && staticCursor) {
    const frame = [rect.width, rect.height, window.devicePixelRatio, dockVisualizer, vizMode, vinylSpin,
      cursorStyle, displayElapsed, duration, waveHoverRatio, trackPeaks.length, themeColors.p, themeColors.s].join('|');
    if (frame === lastStillDockFrame) return;
    lastStillDockFrame = frame;
  } else {
    lastStillDockFrame = '';
  }
  const { w, h, dpr } = syncCanvasSize(waveCanvas, rect.width, rect.height);
  waveCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  waveCtx.clearRect(0, 0, w, h);

  const progress = editingSeek
    ? seekPreviewRatio
    : duration > 0
      ? Math.min(1, Math.max(0, displayElapsed / duration))
      : 0;
  const px = Math.max(0, Math.min(w, w * progress));
  const cursorX = Math.max(6, Math.min(w - 6, px));
  const useGptSpectrum = dockVisualizer === 'gpt';
  const grow = !useGptSpectrum && vizMode === 'flat' ? 0 : audioState.grow;
  const nowSec = nowMs * 0.001;
  const [pr, pg, pb] = themeColors.p;
  const [sr, sg, sb] = themeColors.s;

  if (trackPeaks.length && (waveHoverRatio >= 0 || editingSeek) && (useGptSpectrum || vizMode !== 'flat')) {
    const pitch = w / trackPeaks.length;
    for (let i = 0; i < trackPeaks.length; i++) {
      const height = Math.max(1, trackPeaks[i] * h * 0.62);
      waveCtx.fillStyle = i * pitch < px ? `rgba(${pr},${pg},${pb},0.40)` : canvasInk(0.25);
      waveCtx.fillRect(i * pitch, (h - height) / 2, Math.max(1, pitch * 0.65), height);
    }
  }

  if (useGptSpectrum) {
    drawGptSpectrum(waveCtx, w, h, grow, px, themeColors);
    if (duration > 0) {
      drawPlayheadCursor(waveCtx, cursorX, h / 2, cursorStyle, nowSec, audioState.beat, grow, pr, pg, pb, sr, sg, sb, playing, vinylSpin);
    }
    return;
  }

  const gradPlayed = waveCtx.createLinearGradient(0, 0, Math.max(24, Math.max(px, w * 0.35)), 0);
  gradPlayed.addColorStop(0, `rgb(${pr},${pg},${pb})`);
  gradPlayed.addColorStop(0.72, `rgb(${sr},${sg},${sb})`);
  gradPlayed.addColorStop(1, canvasInk());

  if (vizMode === 'ribbon') {
    // Real 128-point PCM Oscilloscope morphing subtly out of the centered flat line
    const cy = h * 0.50;
    const sens = Math.max(0.4, Math.min(1.6, Number(waveSensitivity) || 1.0));
    const amp = h * 0.36 * grow * sens;

    const tracePCM = (scaleY, shift = 0) => {
      waveCtx.beginPath();
      const pts = WAVE_PCM_COUNT;
      for (let i = 0; i < pts; i++) {
        const t = i / (pts - 1);
        const x = t * w;
        const edge = Math.pow(Math.sin(t * Math.PI), 0.72);
        const idx = (i + shift) % pts;
        const y = cy + Math.max(-1, Math.min(1, audioState.wave[idx])) * edge * amp * scaleY;
        if (i === 0) waveCtx.moveTo(x, y);
        else {
          const prevX = ((i - 1) / (pts - 1)) * w;
          waveCtx.quadraticCurveTo(prevX, prevY, (prevX + x) * 0.5, (prevY + y) * 0.5);
        }
        var prevY = y;
      }
      waveCtx.lineTo(w, cy);
    };

    waveCtx.save();
    waveCtx.beginPath();
    waveCtx.rect(px, 0, w - px, h);
    waveCtx.clip();
    tracePCM(1.0, 0);
    waveCtx.strokeStyle = canvasInk(grow > 0.02 ? 0.34 : 0.22);
    waveCtx.lineWidth = grow > 0.02 ? 1.85 : 2.6;
    waveCtx.lineCap = 'round';
    waveCtx.stroke();
    waveCtx.restore();

    if (waveHoverRatio >= 0 && duration > 0) {
      const hx = w * waveHoverRatio;
      const x0 = Math.min(px, hx);
      const x1 = Math.max(px, hx);
      waveCtx.fillStyle = `rgba(${pr},${pg},${pb},0.35)`;
      drawRoundedRect(waveCtx, x0, cy - 1.4, Math.max(1, x1 - x0), 2.8, 1.4);
      waveCtx.fill();
    }

    if (px > 0.5) {
      waveCtx.save();
      waveCtx.beginPath();
      waveCtx.rect(0, 0, px, h);
      waveCtx.clip();
      if (grow > 0.02) {
        tracePCM(0.58, 8);
        waveCtx.strokeStyle = `rgba(${sr},${sg},${sb},0.28)`;
        waveCtx.lineWidth = 3.4;
        waveCtx.stroke();
      }
      tracePCM(1.0, 0);
      waveCtx.strokeStyle = gradPlayed;
      waveCtx.lineWidth = 2.0;
      waveCtx.lineCap = 'round';
      waveCtx.shadowColor = `rgba(${pr},${pg},${pb},0.55)`;
      waveCtx.shadowBlur = 4 + audioState.beat * 4;
      waveCtx.stroke();
      waveCtx.restore();
    }

    if (duration > 0) {
      drawPlayheadCursor(waveCtx, cursorX, cy, cursorStyle, nowSec, audioState.beat, grow, pr, pg, pb, sr, sg, sb, playing, vinylSpin);
    }
    return;
  }

  // Tight, balanced geometry: dead-center when paused (zero gap under Play), gently lowers 4px as the wave softly rises at 120fps!
  const baseline = h * (0.50 + grow * 0.13);
  const maxTop = h * 0.48;
  const maxRef = h * 0.16;

  // 1. Sleek flat progress rail
  waveCtx.fillStyle = canvasInk(0.18);
  drawRoundedRect(waveCtx, 0, baseline - 1.35, w, 2.7, 1.35);
  waveCtx.fill();

  if (waveHoverRatio >= 0 && duration > 0) {
    const hx = w * waveHoverRatio;
    const x0 = Math.min(px, hx);
    const x1 = Math.max(px, hx);
    waveCtx.fillStyle = `rgba(${pr},${pg},${pb},0.40)`;
    drawRoundedRect(waveCtx, x0, baseline - 1.45, Math.max(1, x1 - x0), 2.9, 1.45);
    waveCtx.fill();
  }

  if (px > 0.5) {
    waveCtx.save();
    waveCtx.fillStyle = gradPlayed;
    waveCtx.shadowColor = `rgba(${pr},${pg},${pb},0.52)`;
    waveCtx.shadowBlur = 4 + grow * audioState.beat * 5;
    drawRoundedRect(waveCtx, 0, baseline - 1.45, px, 2.9, 1.45);
    waveCtx.fill();
    waveCtx.restore();
  }

  // 2. Gentle, fluid 120fps wave rising directly out of the flat progress line
  if (grow > 0.005) {
    const sampleCount = Math.max(120, Math.min(900, Math.round(w)));
    const curve = computeBeatCurve(sampleCount, grow, dt);

    if (vizMode === 'spectrum') {
      const pitch = 1.65;
      const count = Math.max(160, Math.floor(w / pitch));
      const lineW = 1.05;

      for (let i = 0; i < count; i++) {
        const nx = i / Math.max(1, count - 1);
        const x = nx * w;
        const cIdx = Math.min(sampleCount - 1, Math.round(nx * (sampleCount - 1)));
        const val = curve[cIdx];
        if (val < 0.004) continue;
        const topH = val * maxTop;
        const refH = val * maxRef;
        const isPlayed = x <= px;

        waveCtx.fillStyle = isPlayed ? gradPlayed : canvasInk(0.28);
        waveCtx.fillRect(x, baseline - topH, lineW, topH);

        waveCtx.fillStyle = isPlayed ? `rgba(${pr},${pg},${pb},0.22)` : canvasInk(0.08);
        waveCtx.fillRect(x, baseline + 1.4, lineW, refH);
      }

      const traceFilamentCrest = () => {
        waveCtx.beginPath();
        for (let i = 0; i < sampleCount; i++) {
          const x = (i / (sampleCount - 1)) * w;
          const y = baseline - curve[i] * maxTop;
          if (i === 0) waveCtx.moveTo(x, y);
          else waveCtx.lineTo(x, y);
        }
      };
      waveCtx.save();
      waveCtx.beginPath();
      waveCtx.rect(0, 0, px, h);
      waveCtx.clip();
      traceFilamentCrest();
      waveCtx.strokeStyle = gradPlayed;
      waveCtx.lineWidth = 1.35;
      waveCtx.stroke();
      waveCtx.restore();
    } else {
      const buildUpperFill = () => {
        waveCtx.beginPath();
        waveCtx.moveTo(0, baseline);
        for (let i = 0; i < sampleCount; i++) {
          const x = (i / (sampleCount - 1)) * w;
          waveCtx.lineTo(x, baseline - curve[i] * maxTop);
        }
        waveCtx.lineTo(w, baseline);
        waveCtx.closePath();
      };

      const buildMirrorFill = () => {
        waveCtx.beginPath();
        waveCtx.moveTo(0, baseline + 1.4);
        for (let i = 0; i < sampleCount; i++) {
          const x = (i / (sampleCount - 1)) * w;
          waveCtx.lineTo(x, baseline + 1.4 + curve[i] * maxRef);
        }
        waveCtx.lineTo(w, baseline + 1.4);
        waveCtx.closePath();
      };

      const buildCrestLine = () => {
        waveCtx.beginPath();
        for (let i = 0; i < sampleCount; i++) {
          const x = (i / (sampleCount - 1)) * w;
          const y = baseline - curve[i] * maxTop;
          if (i === 0) waveCtx.moveTo(x, y);
          else waveCtx.lineTo(x, y);
        }
      };

      if (px < w) {
        waveCtx.save();
        waveCtx.beginPath();
        waveCtx.rect(px, 0, w - px, h);
        waveCtx.clip();

        const unplayedGrad = waveCtx.createLinearGradient(0, baseline - maxTop, 0, baseline);
        unplayedGrad.addColorStop(0, canvasInk(0.20));
        unplayedGrad.addColorStop(1, canvasInk(0.02));
        buildUpperFill();
        waveCtx.fillStyle = unplayedGrad;
        waveCtx.fill();

        buildMirrorFill();
        waveCtx.fillStyle = canvasInk(0.045);
        waveCtx.fill();

        buildCrestLine();
        waveCtx.strokeStyle = canvasInk(0.34);
        waveCtx.lineWidth = 1.45;
        waveCtx.lineJoin = 'round';
        waveCtx.stroke();
        waveCtx.restore();
      }

      if (px > 0.5) {
        waveCtx.save();
        waveCtx.beginPath();
        waveCtx.rect(0, 0, px, h);
        waveCtx.clip();

        const fillGrad = waveCtx.createLinearGradient(0, baseline - maxTop, 0, baseline);
        fillGrad.addColorStop(0, `rgba(${pr},${pg},${pb},0.52)`);
        fillGrad.addColorStop(0.55, `rgba(${sr},${sg},${sb},0.24)`);
        fillGrad.addColorStop(1, `rgba(${pr},${pg},${pb},0.03)`);
        buildUpperFill();
        waveCtx.fillStyle = fillGrad;
        waveCtx.fill();

        const refGrad = waveCtx.createLinearGradient(0, baseline + 1.4, 0, baseline + maxRef + 2);
        refGrad.addColorStop(0, `rgba(${pr},${pg},${pb},0.22)`);
        refGrad.addColorStop(1, `rgba(${pr},${pg},${pb},0)`);
        buildMirrorFill();
        waveCtx.fillStyle = refGrad;
        waveCtx.fill();

        buildCrestLine();
        waveCtx.strokeStyle = gradPlayed;
        waveCtx.lineWidth = 1.85;
        waveCtx.lineJoin = 'round';
        waveCtx.shadowColor = `rgba(${pr},${pg},${pb},0.68)`;
        waveCtx.shadowBlur = 4 + audioState.beat * 6;
        waveCtx.stroke();
        waveCtx.restore();
      }
    }
  }

  // 3. Customizable animated playhead cursor riding right on the baseline
  if (duration > 0) {
    drawPlayheadCursor(waveCtx, cursorX, baseline, cursorStyle, nowSec, audioState.beat, grow, pr, pg, pb, sr, sg, sb, playing, vinylSpin);
  }

  // Hover scrub marker dot
  if (waveHoverRatio >= 0 && duration > 0) {
    const hx = w * waveHoverRatio;
    waveCtx.beginPath();
    waveCtx.arc(hx, baseline, 2.5, 0, Math.PI * 2);
    waveCtx.fillStyle = canvasInk(0.75);
    waveCtx.fill();
  }
}

function renderHeroAuraFrame(nowMs) {
  const glowMult = GLOW_LEVELS[glowLevel] ?? 1.0;
  const showAura = audioState.grow >= 0.01 && glowMult > 0 && (dockVisualizer === 'gpt' || vizMode !== 'flat');
  if (!showAura && !heroAuraDrawn) return;
  const rect = heroCanvas.getBoundingClientRect();
  if (rect.width < 20 || rect.height < 20 || rect.bottom < 0 || rect.top > window.innerHeight - 92) return;
  const { w, h, dpr } = syncCanvasSize(heroCanvas, rect.width, rect.height);
  heroCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  heroCtx.clearRect(0, 0, w, h);
  heroAuraDrawn = showAura;
  if (!showAura) return;

  const [pr, pg, pb] = themeColors.p;
  const [sr, sg, sb] = themeColors.s;

  const drawSilkWave = (freqMult, phaseOff, alpha, heightScale, colorRgb) => {
    heroCtx.beginPath();
    heroCtx.moveTo(0, h);
    const pts = 56;
    const gLo = bandRangeAvg(0, 7);
    const gMid = bandRangeAvg(8, 19);
    for (let i = 0; i < pts; i++) {
      const nx = i / (pts - 1);
      const x = nx * w;
      const edge = Math.pow(Math.sin(nx * Math.PI), 0.45);
      const flow = 0.52 + 0.30 * Math.sin(nx * Math.PI * 2 * freqMult - wavePhase * 0.9 + phaseOff)
        + 0.18 * Math.sin(nx * Math.PI * 2 * (freqMult * 1.9) - wavePhase * 1.45 + phaseOff * 2);
      const energy = gLo * 0.65 + gMid * 0.35;
      const y = h - 4 - flow * energy * edge * audioState.grow * h * heightScale * (0.62 + audioState.beat * 0.50);
      if (i === 0) heroCtx.lineTo(x, y);
      else {
        const prevX = ((i - 1) / (pts - 1)) * w;
        heroCtx.quadraticCurveTo(prevX, prevY, (prevX + x) * 0.5, (prevY + y) * 0.5);
      }
      var prevY = y;
    }
    heroCtx.lineTo(w, h);
    heroCtx.closePath();

    const g = heroCtx.createLinearGradient(0, h * 0.25, 0, h);
    g.addColorStop(0, `rgba(${colorRgb[0]},${colorRgb[1]},${colorRgb[2]},${Math.min(0.45, alpha * glowMult)})`);
    g.addColorStop(1, `rgba(${colorRgb[0]},${colorRgb[1]},${colorRgb[2]},0)`);
    heroCtx.fillStyle = g;
    heroCtx.fill();
  };

  drawSilkWave(1.3, 0, (0.12 + audioState.beat * 0.08) * audioState.grow, 0.34, [pr, pg, pb]);
  drawSilkWave(2.2, 2.1, (0.09 + audioState.bass * 0.06) * audioState.grow, 0.25, [sr, sg, sb]);
}

function renderCursorPreviews(nowMs) {
  const host = $('settingsView');
  if (!host || host.classList.contains('hidden')) return;
  const canvases = host.querySelectorAll('canvas.cursorPreview');
  if (!canvases.length) return;
  const nowSec = nowMs * 0.001;
  const [pr, pg, pb] = themeColors.p;
  const [sr, sg, sb] = themeColors.s;

  canvases.forEach((canvas, idx) => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 12 || rect.bottom < 0 || rect.top > window.innerHeight - 92) return;
    const { w, h, dpr } = syncCanvasSize(canvas, rect.width, rect.height);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const cy = h * 0.54;
    // Smooth looping glide across the mini bar so every cursor style is immediately obvious
    const rawT = (nowSec * 0.22 + idx * 0.14) % 1;
    const eased = 0.12 + 0.78 * (0.5 - 0.5 * Math.cos(rawT * Math.PI * 2));
    const px = w * eased;

    ctx.fillStyle = canvasInk(0.16);
    drawRoundedRect(ctx, 4, cy - 1.25, w - 8, 2.5, 1.25);
    ctx.fill();

    const grad = ctx.createLinearGradient(4, 0, Math.max(24, px), 0);
    grad.addColorStop(0, `rgb(${pr},${pg},${pb})`);
    grad.addColorStop(1, `rgb(${sr},${sg},${sb})`);
    ctx.fillStyle = grad;
    drawRoundedRect(ctx, 4, cy - 1.35, Math.max(2, px - 4), 2.7, 1.35);
    ctx.fill();

    const styleId = canvas.dataset.cursorPreview || 'dot';
    const demoBeat = 0.35 + 0.35 * Math.sin(nowSec * 4.5 + idx);
    drawPlayheadCursor(ctx, px, cy, styleId, nowSec, demoBeat, 0.85, pr, pg, pb, sr, sg, sb, true, vinylSpin);
  });
}

function animationLoop(nowMs) {
  const dt = lastAnimTs ? Math.min(0.05, Math.max(0.001, (nowMs - lastAnimTs) / 1000)) : 0.016;
  lastAnimTs = nowMs;

  // Silky 120fps clock-interpolated progress playhead (zero 1-second stuttering!)
  if (!editingSeek && duration > 0) {
    if (playing) {
      if (current?.source === 'local') {
        const curT = $('audio').currentTime;
        if (Number.isFinite(curT)) displayElapsed = Math.max(0, Math.min(duration, curT));
      } else {
        const prevDisplay = displayElapsed;
        displayElapsed += dt;
        const sinceAnchor = Math.min(3.5, Math.max(0, (nowMs - elapsedAnchorTs) / 1000));
        const predicted = Math.min(duration, elapsedAnchor + sinceAnchor);
        const err = predicted - displayElapsed;
        if (Math.abs(err) > 2.2) {
          displayElapsed = predicted;
        } else {
          const nextDisplay = displayElapsed + err * (1 - Math.exp(-3.6 * dt));
          // Prevent tiny backward tugs between integer-second telemetry updates while playing forward
          displayElapsed = err < 0 ? Math.max(prevDisplay, nextDisplay) : nextDisplay;
        }
        displayElapsed = Math.max(0, Math.min(duration, displayElapsed));
      }
    } else if (Math.abs(elapsed - displayElapsed) > 0.005) {
      displayElapsed += (elapsed - displayElapsed) * (1 - Math.exp(-18 * dt));
    } else {
      displayElapsed = elapsed;
    }

    const secInt = Math.floor(displayElapsed);
    if (secInt !== lastElapsedSecText) {
      lastElapsedSecText = secInt;
      $('elapsed').textContent = format(displayElapsed);
    }
  }

  // Sample local Web Audio API directly if playing local file
  if (playing && current?.source === 'local') {
    sampleLocalWebAudio();
  }

  // Determine whether real live audio is actively flowing right now
  const liveFresh = playing && audioState.live && nowMs - audioState.lastLiveTs < 520;
  const hasSound = liveFresh && (audioState.rms > 0.006 || audioState.beat > 0.015);
  if (dockVisualizer === 'gpt' && (hasSound || audioState.grow > 0)) updateSpectrumBars(nowMs, dt, hasSound);

  // Self-heal CoreAudio tap if streaming track is actively playing >2.6s without fresh live frames
  if (
    playing &&
    current &&
    current.source !== 'local' &&
    nowMs - lastTapFrameTs > 2600 &&
    !audioTapStarting &&
    audioTapStatus !== 'denied' &&
    audioTapStatus !== 'unsupported' &&
    nowMs - playingStartedTs > 2600 &&
    nowMs - lastTapHealTs > 5000
  ) {
    lastTapHealTs = nowMs;
    bridge('audioTap.restart', {})
      .then(r => {
        if (r?.status) audioTapStatus = r.status;
        updateLiveIndicators();
      })
      .catch(() => {});
  }

  // Advance organic wave flow smoothly at exact time-step (120fps ProMotion ready!)
  if (hasSound) {
    wavePhase += dt * (1.0 + audioState.rms * 2.2 + audioState.beat * 1.35);
  }

  // Silky 120fps exponential wave emergence: gently rises on Play instead of jumping, melts smoothly back on Pause
  const targetGrow = hasSound ? 1.0 : 0.0;
  const growRate = hasSound ? 4.4 : 3.4;
  audioState.grow += (targetGrow - audioState.grow) * (1 - Math.exp(-growRate * dt));
  if (audioState.grow < 0.002) audioState.grow = 0;

  // Frame-rate-independent clean decay when paused/silent
  if (!liveFresh) {
    const decay = Math.exp(-9.5 * dt);
    for (let i = 0; i < BAND_COUNT; i++) {
      audioState.bands[i] *= decay;
      if (audioState.bands[i] < 0.003) audioState.bands[i] = 0;
    }
    for (let i = 0; i < WAVE_PCM_COUNT; i++) {
      audioState.wave[i] *= decay;
    }
    audioState.bass *= decay;
    audioState.mid *= decay;
    audioState.high *= decay;
    audioState.rms *= decay;
    audioState.beat *= decay;
    if (audioState.rms < 0.004) {
      audioState.bass = 0;
      audioState.mid = 0;
      audioState.high = 0;
      audioState.rms = 0;
      audioState.beat = 0;
    }
  }

  // Push smooth CSS energy variables at ~30fps
  if (nowMs - lastCssPulseTs > 32) {
    lastCssPulseTs = nowMs;
    const beat = audioState.beat.toFixed(3);
    const bass = audioState.bass.toFixed(3);
    const rms = audioState.rms.toFixed(3);
    const energy = beat + bass + rms;
    if (energy !== lastCssEnergy) {
      lastCssEnergy = energy;
      const style = document.documentElement.style;
      style.setProperty('--beat', beat);
      style.setProperty('--bass', bass);
      style.setProperty('--rms', rms);
    }
  }

  if (playing || editingSeek || audioState.grow > 0 || nowMs - lastDockSampleTs >= 32) {
    lastDockSampleTs = nowMs;
    renderWaveformFrame(nowMs, dt);
  }
  if (nowMs - lastDecorationTs >= 32) {
    lastDecorationTs = nowMs;
    renderHeroAuraFrame(nowMs);
    if (filter === 'settings') renderCursorPreviews(nowMs);
  }
  if (lyricsOpen) {
    updateKaraokeFrame(nowMs);
  }
  if (filter === 'settings' && nowMs - lastStatusRefreshTs >= 300) {
    lastStatusRefreshTs = nowMs;
    updateLiveIndicators();
  }
  requestAnimationFrame(animationLoop);
}

// MARK: - Helpers & Preferences

function safeTrack(t) {
  if (!t || typeof t.key !== 'string' || !t.key || typeof t.url !== 'string' ||
      typeof t.title !== 'string' || typeof t.artist !== 'string' || typeof t.art !== 'string') return false;
  if (t.source === 'local') return t.url.startsWith('http://127.0.0.1:');
  const p = providers[t.source];
  if (!p) return false;
  try {
    return new URL(t.url).origin === p.origin;
  } catch {
    return false;
  }
}

function effectiveVolume() {
  return muted ? 0 : volume;
}

const speakerIcons = {
  mute: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>',
  low: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>',
  high: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>'
};

function updateVolumeUI() {
  const pct = Math.round(effectiveVolume() * 100);
  $('volume').value = String(Math.round(volume * 100));
  $('volume').style.setProperty('--pct', pct + '%');
  $('mute').innerHTML = muted || volume === 0 ? speakerIcons.mute : volume < 0.45 ? speakerIcons.low : speakerIcons.high;
  const widgetVolumeUnavailable = spActive && !spHasMediaVolume;
  $('volume').disabled = $('mute').disabled = widgetVolumeUnavailable;
  $('volume').title = widgetVolumeUnavailable ? 'Громкость этого плеера регулируется на Mac' : 'Громкость';
  $('mute').title = widgetVolumeUnavailable ? $('volume').title : muted ? 'Включить звук' : 'Без звука';
}

function applyVolumeEverywhere() {
  const eff = effectiveVolume();
  const audio = $('audio');
  audio.volume = volume;
  audio.muted = muted;
  if (spActive) {
    $('widgetSlot').querySelector('iframe')?.contentWindow?.postMessage({ resonanceVolume: eff }, providers.sp.origin);
  }
  if (scWidget) {
    scWidgetCommand('setVolume', Math.round(eff * 100));
  }
  if (activePlaybackService) {
    bridge('service.call', {
      service: activePlaybackService,
      role: 'playback',
      msg: { op: 'volume', value: volume, muted }
    }).catch(() => {});
  }
}

function updateModeButtons() {
  $('shuffle').classList.toggle('on', shuffle);
  $('shuffle').title = shuffle ? 'Перемешивание включено' : 'Перемешать';
  const rep = $('repeat');
  rep.classList.toggle('on', repeatMode !== 'off');
  rep.textContent = repeatMode === 'one' ? '↻¹' : '↻';
  rep.title = repeatMode === 'one' ? 'Повтор одного трека' : repeatMode === 'all' ? 'Повтор очереди' : 'Повтор выключен';
}

function savePrefs() {
  bridge('state.savePrefs', {
    volume,
    muted,
    shuffle,
    repeatMode,
    widgetCompact,
    appTheme,
    appIconStyle,
    dockVisualizer,
    vizMode,
    cursorStyle,
    waveSensitivity,
    glowLevel,
    adaptivePalette,
    vinylSpin,
    alwaysStartZero,
    autoAdvance,
    smoothFade,
    eqEnabled,
    eqPreset,
    eqBands,
    lyricsLayout
  }).catch(() => {});
}

function saveSession() {
  return bridge('state.saveSession', {
    queue,
    queuePosition,
    current
  }).catch(() => {});
}

function pushNowPlaying(force = false) {
  const nowTs = Date.now();
  if (!force && nowTs - lastNowPlayingPush < 900) return;
  lastNowPlayingPush = nowTs;
  if (!current) {
    bridge('nowPlaying.update', { playing: false, title: '' }).catch(() => {});
    return;
  }
  bridge('nowPlaying.update', {
    title: current.title || 'Resonance',
    artist: current.artist || names[current.source] || 'Resonance',
    duration: duration || 0,
    elapsed: elapsed || 0,
    playing,
    art: current.art || ''
  }).catch(() => {});
}

// MARK: - Embedded Service Helpers (Worker & Playback)

async function waitProviderReady(service, role, purpose, expectedTag = null, expectedPath = null) {
  let last = null;
  const deadline = performance.now() + 12000;
  const stepMs = purpose === 'play' ? 80 : 250;
  const maxTries = purpose === 'play' ? 120 : 40;
  for (let i = 0; i < maxTries && performance.now() < deadline; i++) {
    if (expectedTag !== null && expectedTag !== generation) return null;
    try {
      last = await bridge('service.call', {
        service,
        role,
        msg: { op: 'probe', purpose }
      }, 2000);
      if (expectedTag !== null && expectedTag !== generation) return null;
      if (last && !last.error) {
        if (last.login && service === 'ya') return last;
        const pathMatches = !expectedPath || last.path?.replace(/\/$/, '') === expectedPath.replace(/\/$/, '');
        const playReady = purpose === 'play' && (last.sonataReady || last.hasPlayBtn);
        if (last.source === service && pathMatches && (playReady || last.count > 0 || i >= (purpose === 'scan' ? 9 : 12))) return last;
      }
    } catch {}
    await sleep(stepMs);
  }
  if (!expectedPath && last?.source === service) return last;
  throw new Error('Сервис не ответил. Проверь соединение.');
}

async function scan(s, afterLogin = false) {
  if (busy.has(s)) {
    if (afterLogin === true) rescanAfterLogin.add(s);
    return;
  }
  const version = accountVersion[s];
  busy.add(s);
  updateSyncSpinner();
  drawStates();

  try {
    await withWorker(s, 'worker', async () => {
      const p = providers[s];
      await bridge('service.navigate', { service: s, role: 'worker', url: p.origin + p.lib });
      const probed = await waitProviderReady(s, 'worker', 'scan');

      if (version !== accountVersion[s]) return;
      if (s === 'ya' && probed.login === 'login') {
        times[s] = Date.now();
        states[s] = 'login';
        accounts[s] = '';
        await bridge('state.saveCollection', { service: s, state: 'login', account: '', time: Date.now() });
        return;
      }

      let r = await bridge('service.call', { service: s, role: 'worker', msg: { op: 'scan' } }, s === 'sc' ? 240000 : 65000);

      if (r?.goto && new URL(r.goto).origin === p.origin) {
        await bridge('service.navigate', { service: s, role: 'worker', url: r.goto });
        await waitProviderReady(s, 'worker', 'scan', null, new URL(r.goto).pathname);
        r = await bridge('service.call', { service: s, role: 'worker', msg: { op: 'scan', expected: r.expected ?? null } }, 610000);
      }

      if (version !== accountVersion[s]) return;
      if (r?.error) throw new Error(r.error);
      const previousAccount = accounts[s];
      const state = r?.state || 'unknown';
      states[s] = state;
      times[s] = Date.now();
      if (typeof r?.account === 'string') {
        accounts[s] = r.account;
      } else if (state === 'login') {
        accounts[s] = '';
      }

      const disc = Array.isArray(r?.discover) ? r.discover.filter(safeTrack) : null;
      if (disc && disc.length) {
        discover[s] = disc;
      }

      if (state === 'partial') {
        const count = r.items?.length || 0;
        report(names[s] + ' · загружено ' + count + (r.expected ? ' из ' + r.expected : '') + '. Коллекция загрузилась частично.');
      } else if (state === 'ready') {
        const cnt = r.items?.length || 0;
        const acc = accounts[s] ? ' (' + accounts[s] + ')' : '';
        report(names[s] + acc + (cnt ? ' · треков: ' + cnt : ' · подключено (лайков пока 0).'));
      } else if (state === 'unknown') {
        report(names[s] + ' · ' + (r?.detail || 'Список треков не загрузился.'));
      }

      const savePayload = {
        service: s,
        state,
        account: accounts[s] || '',
        time: times[s]
      };
      if (['ready', 'empty', 'partial'].includes(state)) {
        const incoming = (r?.items || []).filter(safeTrack);
        const sameAccount = !previousAccount || !accounts[s] || previousAccount === accounts[s];
        const keys = new Set(incoming.map(t => t.key));
        collection[s] = state === 'partial' && sameAccount
          ? [...incoming, ...collection[s].filter(t => !keys.has(t.key))]
          : incoming;
        savePayload.items = collection[s];
      }
      if (disc && disc.length) {
        savePayload.discover = disc;
      }
      const saveRes = await bridge('state.saveCollection', savePayload);
      if (version !== accountVersion[s]) return;
      if (Array.isArray(saveRes?.newKeys) && saveRes.newKeys.length) {
        for (const k of saveRes.newKeys.slice().reverse()) {
          newTrackKeys = [k, ...newTrackKeys.filter(x => x !== k)].slice(0, 60);
        }
      }
    });
  } catch (err) {
    if (accountVersion[s] !== version) return;
    states[s] = 'error';
    report(names[s] + ' · ' + err.message);
  } finally {
    busy.delete(s);
    updateSyncSpinner();
    render();
    if (rescanAfterLogin.delete(s)) return scan(s);
  }
}

function forgetCollection(s) {
  accountVersion[s]++;
  if (s === 'ya') yaPrewarmed = false;
  states[s] = 'login';
  accounts[s] = '';
  collection[s] = [];
  discover[s] = [];
  delete times[s];
  newTrackKeys = newTrackKeys.filter(k => !k.startsWith(s + ':'));
  if (current?.source === s) {
    generation++;
    pendingPlaybackGeneration = null;
    pendingServiceSeek = null;
    startingEmbedGeneration = null;
    closeWidgets();
    activePlaybackService = null;
    confirmedServiceTitle = '';
    confirmed = false;
    transport(false);
    timing(0, 0, true);
  }
  render();
}

async function logout(s) {
  try {
    await bridge('service.logout', { service: s });
    forgetCollection(s);
    return true;
  } catch (error) {
    report('Не удалось выйти из аккаунта · ' + error.message);
    return false;
  }
}

async function searchOnline() {
  const q = $('query').value.trim();
  if (!q) return;
  const tag = ++epoch;
  found = [];
  lookup = q.toLocaleLowerCase();
  const ids = onlineSources();
  if (!ids.length) return;
  const catalogNames = ids.map(s => providers[s].name).join(', ');
  report('Ищу «' + q + '» · ' + catalogNames);
  searchCount++;
  updateSyncSpinner();

  const failed = [];
  await Promise.all(ids.map(async s => {
    try {
      await withWorker(s, 'search', async () => {
        if (tag !== epoch) return;
        const p = providers[s];
        const targetUrl = p.origin + p.search(q);
        await bridge('service.navigate', { service: s, role: 'search', url: targetUrl });
        await waitProviderReady(s, 'search', 'search');
        const r = await bridge('service.call', { service: s, role: 'search', msg: { op: 'search', query: q } });
        if (!Array.isArray(r?.items)) throw new Error('Поиск не ответил');
        if (tag === epoch) found.push(...r.items.filter(safeTrack));
      });
    } catch { failed.push(providers[s].name); }
  }));

  searchCount--;
  updateSyncSpinner();
  if (tag === epoch) {
    const unavailable = failed.length ? ' · Не ответили: ' + failed.join(', ') : '';
    report((found.length ? 'Найдено в каталогах · ' + found.length : 'По этому запросу ничего не найдено') + unavailable);
    render();
  }
}

function onlineSources() {
  if (providers[filter]) return [filter];
  return filter === 'local' ? [] : ['ya', 'sc', 'sp'];
}

async function toggleSoundCloudLike(t) {
  if (!t || t.source !== 'sc' || !t.trackId) {
    report('Открой «Окно сервиса», чтобы лайкнуть этот трек в SoundCloud.');
    return;
  }
  const version = accountVersion.sc;
  try {
    await withWorker('sc', 'worker', async () => {
      if (version !== accountVersion.sc) return;
      const currentlyLiked = (collection.sc || []).some(x => x.key === t.key);
      const nextLike = !currentlyLiked;
      report(nextLike ? 'Сохраняю лайк в SoundCloud…' : 'Убираю лайк в SoundCloud…');
      await bridge('service.navigate', { service: 'sc', role: 'worker', url: 'https://soundcloud.com/discover' });
      await waitProviderReady('sc', 'worker', 'search');
      if (version !== accountVersion.sc) return;
      const r = await bridge('service.call', {
        service: 'sc',
        role: 'worker',
        msg: { op: 'like', trackId: t.trackId, like: nextLike }
      });
      if (version !== accountVersion.sc) return;
      if (r?.ok) {
        if (nextLike) {
          const entry = { ...t, liked: true };
          collection.sc = [entry, ...(collection.sc || []).filter(x => x.key !== t.key)];
          newTrackKeys = [t.key, ...newTrackKeys.filter(x => x !== t.key)].slice(0, 60);
          report('Сохранено в лайки SoundCloud · ' + t.title);
        } else {
          collection.sc = (collection.sc || []).filter(x => x.key !== t.key);
          newTrackKeys = newTrackKeys.filter(k => k !== t.key);
          report('Убрано из лайков SoundCloud · ' + t.title);
        }
        await bridge('state.saveCollection', {
          service: 'sc',
          items: collection.sc,
          state: states.sc || 'ready',
          account: accounts.sc || '',
          time: Date.now()
        });
        render();
      } else if (r?.error === 'login') {
        report('Войди в SoundCloud, чтобы сохранять лайки.');
        openServiceInApp('sc', 'login');
      } else {
        report('SoundCloud не принял лайк (статус ' + (r?.status || '?') + ').');
      }
    });
  } catch (err) {
    report('Ошибка лайка SoundCloud: ' + err.message);
  }
}

function openServiceInApp(service, mode = 'service', url = null) {
  bridge('service.openOverlay', { service, mode, url }).catch(() => {});
}

// MARK: - Stylized Artwork & Rendering Helpers

function hashHue(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) % 360;
}

function makeFallbackArt(t) {
  const h1 = hashHue((t?.title || '') + (t?.artist || ''));
  const h2 = (h1 + 42) % 360;
  const el = text('div', '', 'artFallback');
  el.style.background = `radial-gradient(circle at 25% 20%, hsla(${h1}, 76%, 62%, 0.72), transparent 65%), linear-gradient(135deg, hsl(${h1}, 46%, 24%), hsl(${h2}, 52%, 17%))`;
  const letter = ((t?.title || '♫').trim()[0] || '♫').toUpperCase();
  el.textContent = letter;
  return el;
}

function eqOverlay() {
  const eq = text('div', '', 'eqBadge');
  eq.append(document.createElement('span'), document.createElement('span'), document.createElement('span'));
  return eq;
}

const spotifyArtwork = new Map();
const pendingArtwork = new Map();
const artworkObserver = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
  for (const { target, isIntersecting } of entries) {
    if (!isIntersecting) continue;
    artworkObserver.unobserve(target);
    if (target.isConnected) pendingArtwork.get(target)?.();
    pendingArtwork.delete(target);
  }
}) : null;

function findSpotifyArtwork(track) {
  const trackId = /^https:\/\/open\.spotify\.com\/track\/([a-z0-9]{22})\/?$/i.exec(track.url)?.[1];
  if (!trackId) return Promise.resolve('');
  if (!spotifyArtwork.has(trackId)) {
    spotifyArtwork.set(trackId, bridge('art.spotify', { trackId }).then(result => result?.url || '').catch(() => ''));
  }
  return spotifyArtwork.get(trackId);
}

function artworkImage(track, { large = false, lazy = false, onError } = {}) {
  const original = track?.art;
  if (!original || !(original.startsWith('https://') || original.startsWith('http://127.0.0.1:'))) return null;

  // Spotify's album image ID stays the same across its standard CDN sizes.
  const album = track.source === 'sp' && original.match(/^(https:\/\/(?:i\.scdn\.co|image-cdn-[a-z]+\.spotifycdn\.com)\/image\/ab67616d0000)(?:11eb|4851|1e02)([a-f0-9]{24})$/i);
  const sources = [original];
  if (album) {
    const [, prefix, imageId] = album;
    const medium = prefix + '1e02' + imageId;
    if (medium !== original) sources.unshift(medium);
    if (large) sources.unshift(prefix + 'b273' + imageId);
  }
  const im = new Image();
  im.alt = '';
  if (lazy) im.loading = 'lazy';
  let index = 0;
  im.onerror = () => {
    if (++index < sources.length) {
      im.src = sources[index];
    } else {
      im.onerror = null;
      onError?.(im);
    }
  };
  im.src = sources[0];
  return im;
}

function thumbnail(t, cls = 'thumb', showEq = false) {
  const wrap = text('div', '', cls);
  const options = {
    large: cls === 'cardArt',
    lazy: true,
    onError(im) {
      im.remove();
      wrap.prepend(makeFallbackArt(t));
    }
  };
  const im = artworkImage(t, options);
  if (im) {
    wrap.append(im);
  } else {
    const placeholder = makeFallbackArt(t);
    wrap.append(placeholder);
    if (t?.source === 'sp') {
      const request = () => findSpotifyArtwork(t).then(art => {
        if (!art || !placeholder.isConnected) return;
        const resolved = artworkImage({ ...t, art }, options);
        if (resolved) placeholder.replaceWith(resolved);
      });
      if (artworkObserver) {
        pendingArtwork.set(placeholder, request);
        artworkObserver.observe(placeholder);
      } else {
        request();
      }
    }
  }
  if (showEq && current?.key === t?.key) {
    wrap.append(eqOverlay());
  }
  return wrap;
}

function allTracks() {
  return [...(collection.ya || []), ...(collection.sc || []), ...(collection.sp || []), ...local];
}

function updateSidebarCounts() {
  const yaLen = (collection.ya || []).length;
  const scLen = (collection.sc || []).length;
  const spLen = (collection.sp || []).length;
  const locLen = local.length;
  const total = yaLen + scLen + spLen + locLen;
  $('cnt-all').textContent = total ? String(total) : '';
  $('cnt-ya').textContent = yaLen ? String(yaLen) : '';
  $('cnt-sc').textContent = scLen ? String(scLen) : '';
  $('cnt-sp').textContent = spLen ? String(spLen) : '';
  $('cnt-local').textContent = locLen ? String(locLen) : '';
}

function buildNewTracksFeed(srcFilter = 'all') {
  const allByKey = new Map();
  for (const t of allTracks()) allByKey.set(t.key, t);

  const result = [];
  const seen = new Set();
  const push = t => {
    if (!t || seen.has(t.key)) return;
    if (srcFilter !== 'all' && t.source !== srcFilter) return;
    seen.add(t.key);
    result.push(t);
  };

  // 1. Explicitly newly synced / recently imported tracks first
  for (const k of newTrackKeys) {
    const t = allByKey.get(k);
    if (t) push(t);
  }

  // 2. Newest tracks from each connected source (interleaved when viewing 'all' so every service shines!)
  if (srcFilter === 'all') {
    const lists = [
      (collection.ya || []).slice(0, 36),
      (collection.sp || []).slice(0, 24),
      (collection.sc || []).slice(0, 24),
      local.slice(0, 24)
    ].filter(a => a.length > 0);

    // Weighted round-robin: 2 Yandex, 1 Spotify, 1 SoundCloud, 1 Local per wave so everything feels balanced
    const cursors = lists.map(() => 0);
    let progressed = true;
    while (progressed && result.length < 60) {
      progressed = false;
      for (let li = 0; li < lists.length; li++) {
        const list = lists[li];
        const take = list[0]?.source === 'ya' ? 2 : 1;
        for (let k = 0; k < take && cursors[li] < list.length; k++) {
          push(list[cursors[li]++]);
          progressed = true;
        }
      }
    }
  } else {
    const list = srcFilter === 'local' ? local : (collection[srcFilter] || []);
    for (const t of list.slice(0, 60)) push(t);
  }

  return result;
}

function buildDiscoverFeed() {
  const owned = new Set(allTracks().map(x => x.key));
  const scD = (discover.sc || []).filter(t => !owned.has(t.key));
  const spD = (discover.sp || []).filter(t => !owned.has(t.key));
  const out = [];
  const maxLen = Math.max(scD.length, spD.length);
  for (let i = 0; i < maxLen; i++) {
    if (scD[i]) out.push(scD[i]);
    if (spD[i]) out.push(spD[i]);
  }
  return out.slice(0, 28);
}

function visible() {
  const q = $('query').value.toLocaleLowerCase().trim();
  const map = new Map();
  for (const t of [...allTracks(), ...(q && lookup === q ? found : [])]) {
    if (filter !== 'all' && filter !== 'home' && filter !== 'settings' && t.source !== filter) continue;
    if (q) {
      const hay = ((t.title || '') + ' ' + (t.artist || '')).toLocaleLowerCase();
      if (!hay.includes(q) && !(found.includes(t) && lookup === q)) continue;
    }
    const saved = map.get(t.key);
    if (!saved) map.set(t.key, t);
    else map.set(t.key, {
      ...t,
      ...saved,
      artist: saved.artist || t.artist,
      art: saved.art || t.art,
      trackId: saved.trackId || t.trackId,
      playbackAccess: saved.playbackAccess || t.playbackAccess,
      waveformUrl: saved.waveformUrl || t.waveformUrl
    });
  }
  return [...map.values()];
}

function discoverForCurrentTab() {
  const q = $('query').value.trim();
  if (q) return [];
  if (filter === 'sc') {
    const owned = new Set((collection.sc || []).map(x => x.key));
    return (discover.sc || []).filter(t => !owned.has(t.key));
  }
  if (filter === 'sp') {
    const owned = new Set((collection.sp || []).map(x => x.key));
    return (discover.sp || []).filter(t => !owned.has(t.key));
  }
  return [];
}

// MARK: - Home Page Artwork Card Component

function trackCard(t, order, isNewBadge = false) {
  const isActive = current?.key === t.key;
  const card = text('div', '', 'trackCard' + (isActive ? ' active' : ''));
  const art = thumbnail(t, 'cardArt', isActive);

  const badges = text('div', '', 'cardBadges');
  badges.append(text('span', shortBadges[t.source] || t.source, 'svcPill ' + t.source));
  if (isNewBadge) {
    badges.append(text('span', 'NEW', 'newPill'));
  }
  art.append(badges);

  const fab = text('button', isActive && playing ? 'Ⅱ' : '▶', 'cardPlayFab');
  fab.title = isActive && playing ? 'Пауза' : 'Слушать';
  fab.onclick = e => {
    e.stopPropagation();
    if (isActive) togglePlayPause();
    else choose(t, order);
  };
  art.append(fab);

  const titleEl = text('div', t.title, 'cardTitle');
  titleEl.title = t.title;

  const foot = text('div', '', 'cardFoot');
  const artistEl = text('div', t.artist || names[t.source], 'cardArtist');
  artistEl.title = t.artist || names[t.source];

  const addBtn = text('button', '＋', 'cardAddBtn');
  addBtn.title = 'Добавить в очередь';
  addBtn.onclick = e => {
    e.stopPropagation();
    queue.push(t);
    saveSession();
    drawQueue();
    report('Добавлено в очередь · ' + t.title);
  };
  foot.append(artistEl, addBtn);

  card.append(art, titleEl, foot);
  card.onclick = () => {
    if (isActive) togglePlayPause();
    else choose(t, order);
  };
  return card;
}

// MARK: - Home View Renderer

function drawHome() {
  const dst = $('homeView');
  dst.replaceChildren();

  // 1. «Новые треки в твоей медиатеке»
  const newTracks = buildNewTracksFeed(homeSourceFilter);
  const newSet = new Set(newTrackKeys);

  const newSection = document.createElement('section');
  const head1 = text('div', '', 'homeBlockHead');
  const title1 = text('div', '', 'homeBlockTitle');
  title1.append(
    text('h2', 'Новые треки в медиатеке'),
    text('span', newTracks.length ? String(newTracks.length) : '')
  );

  const tabs = text('div', '', 'homeTabs');
  const tabDefs = [
    ['all', 'Все'],
    ['ya', 'Яндекс'],
    ['sp', 'Spotify'],
    ['sc', 'SoundCloud']
  ];
  if (local.length) tabDefs.push(['local', 'Файлы']);

  for (const [key, lbl] of tabDefs) {
    const b = text('button', lbl, 'homeTab' + (homeSourceFilter === key ? ' active' : ''));
    b.onclick = () => {
      homeSourceFilter = key;
      homeNewLimit = 12;
      drawHome();
    };
    tabs.append(b);
  }
  head1.append(title1, tabs);
  newSection.append(head1);

  if (newTracks.length) {
    const grid = text('div', '', 'cardGrid');
    newTracks.slice(0, homeNewLimit).forEach((t, idx) => {
      const markNew = newSet.has(t.key) || (idx < 3 && homeSourceFilter === 'all');
      grid.append(trackCard(t, newTracks, markNew));
    });
    newSection.append(grid);

    if (newTracks.length > homeNewLimit) {
      const more = text('button', 'Показать ещё (' + Math.min(12, newTracks.length - homeNewLimit) + ')', 'showMoreBtn');
      more.onclick = () => {
        homeNewLimit += 12;
        drawHome();
      };
      newSection.append(more);
    }
  } else {
    const card = text('div', '', 'hintCard');
    card.append(
      text('strong', 'Здесь появятся твои новые треки'),
      document.createTextNode('Подключи Яндекс Музыку, SoundCloud, Spotify или добавь локальные файлы — свежие треки автоматически окажутся на главной.')
    );
    newSection.append(card);
  }
  dst.append(newSection);

  // 2. «Недавно слушали» (Compact 2-Column Quick Resume)
  const validRecent = recentlyPlayed.filter(safeTrack).slice(0, 6);
  if (validRecent.length) {
    const recSec = document.createElement('section');
    const recHead = text('div', '', 'homeBlockHead');
    const recTitle = text('div', '', 'homeBlockTitle');
    recTitle.append(text('h2', 'Недавно слушали'), text('span', String(validRecent.length)));
    recHead.append(recTitle);
    recSec.append(recHead);

    const recGrid = text('div', '', 'recentGrid');
    for (const t of validRecent) {
      const isAct = current?.key === t.key;
      const rc = text('div', '', 'recentCard' + (isAct ? ' active' : ''));
      const info = text('div', '', 'info');
      info.append(text('strong', t.title), text('small', t.artist || names[t.source]));
      rc.append(thumbnail(t, 'thumb', true), info, text('span', shortBadges[t.source] || '', 'svcPill ' + t.source));
      rc.onclick = () => {
        if (isAct) togglePlayPause();
        else choose(t, validRecent);
      };
      recGrid.append(rc);
    }
    recSec.append(recGrid);
    dst.append(recSec);
  }

  // 3. «Свежие открытия» (Horizontal Scrollable Rail: SoundCloud Discover + Spotify Popular)
  const discItems = buildDiscoverFeed();
  if (discItems.length) {
    const discSec = document.createElement('section');
    const discHead = text('div', '', 'homeBlockHead');
    const discTitle = text('div', '', 'homeBlockTitle');
    discTitle.append(text('h2', 'Свежие открытия'), text('span', 'SoundCloud & Spotify'));

    const railNav = text('div', '', 'railNav');
    const prevRail = text('button', '‹', 'railBtn');
    const nextRail = text('button', '›', 'railBtn');
    railNav.append(prevRail, nextRail);
    discHead.append(discTitle, railNav);
    discSec.append(discHead);

    const rail = text('div', '', 'cardRail');
    for (const t of discItems) {
      rail.append(trackCard(t, discItems, false));
    }
    prevRail.onclick = () => rail.scrollBy({ left: -360, behavior: 'smooth' });
    nextRail.onclick = () => rail.scrollBy({ left: 360, behavior: 'smooth' });

    discSec.append(rail);
    dst.append(discSec);
  }
}

// MARK: - List / Row Rendering

function row(t, inQueue = false, index = -1, orderOverride = null) {
  const isAct = current?.key === t.key;
  const r = text('div', '', 'row' + (isAct ? ' active' : ''));
  const b = text('button', '');
  const info = text('div', '', 'info');
  info.append(
    text('strong', t.title),
    text('small', t.artist || names[t.source])
  );
  b.append(thumbnail(t, 'thumb', true), info);
  b.onclick = () => {
    const ord = orderOverride || (inQueue ? queue : visible());
    choose(t, ord, inQueue ? index : -1);
  };
  r.append(b);

  if (!inQueue) {
    if (filter === 'all' || filter === 'home' || filter === 'settings') {
      r.append(text('span', names[t.source], 'service'));
    }
    if (t.source === 'sc' && t.trackId && states.sc === 'ready') {
      const isLiked = (collection.sc || []).some(x => x.key === t.key);
      const likeBtn = text('button', isLiked ? '♥' : '♡', 'likeBtn' + (isLiked ? ' liked' : ''));
      likeBtn.title = isLiked ? 'Убрать из лайков SoundCloud' : 'Добавить в лайки SoundCloud';
      likeBtn.onclick = () => toggleSoundCloudLike(t);
      r.append(likeBtn);
    }
    const add = text('button', '＋', 'more');
    add.title = 'Добавить в очередь';
    add.setAttribute('aria-label', 'В очередь: ' + t.title);
    add.onclick = () => {
      queue.push(t);
      saveSession();
      drawQueue();
      report('Добавлено в очередь · ' + t.title);
    };
    r.append(add);

    if (t.source === 'local') {
      const del = text('button', '✕', 'removeBtn');
      del.title = 'Убрать из медиатеки';
      del.onclick = async () => {
        try { await bridge('local.remove', { key: t.key }); }
        catch (error) { report('Не удалось убрать файл · ' + error.message); return; }
        if (current?.key === t.key) {
          generation++;
          clearTimeout(localPauseTimer);
          localPauseTimer = null;
          if (localGainNode && localAudioCtx) {
            localGainNode.gain.cancelScheduledValues(localAudioCtx.currentTime);
            localGainNode.gain.setValueAtTime(1.0, localAudioCtx.currentTime);
          }
          audio.pause();
          audio.removeAttribute('src');
          audio.load();
          current = null;
          transport(false);
          timing(0, 0, true);
          $('current').textContent = 'Выбери трек';
          $('artist').textContent = 'Resonance';
          $('heroTitle').textContent = 'Моя музыка';
          $('heroArtist').textContent = 'Личная коллекция';
          $('heroSource').textContent = 'RESONANCE';
          $('heroCover').replaceChildren();
          $('heroCover').classList.add('hidden');
          $('mini').replaceChildren(document.createTextNode('♫'));
          $('official').disabled = false;
          waveformRequest = '';
          trackPeaks = [];
          setThemePalette(fallbackPalettes.default);
          pushNowPlaying(true);
        }
        local = local.filter(x => x.key !== t.key);
        recentlyPlayed = recentlyPlayed.filter(x => x.key !== t.key);
        newTrackKeys = newTrackKeys.filter(x => x !== t.key);
        queuePosition = Math.min(Math.max(-1, queuePosition), queue.length - 1);
        queuePosition -= queue.slice(0, queuePosition + 1).filter(x => x.key === t.key).length;
        queue = queue.filter(x => x.key !== t.key);
        await saveSession();
        render();
      };
      r.append(del);
    }
  } else {
    const del = text('button', '✕', 'removeBtn');
    del.title = 'Убрать из очереди';
    del.onclick = () => {
      if (index >= 0 && index < queue.length) {
        queue.splice(index, 1);
        if (index <= queuePosition) queuePosition--;
        saveSession();
        drawQueue();
      }
    };
    r.append(del);
  }
  return r;
}

function drawStates() {
  const d = $('states');
  d.replaceChildren();
  for (const s of Object.keys(providers)) {
    if (filter !== 'all' && filter !== 'home' && filter !== s) continue;
    const st = states[s];
    const count = (collection[s] || []).length;
    const rawAcc = accounts[s] || '';
    const isNoiseAcc = rawAcc.toLowerCase() === names[s].toLowerCase() || (rawAcc.length > 18 && /^[a-z0-9]{16,}$/i.test(rawAcc));
    const acc = isNoiseAcc ? '' : rawAcc;
    let msg;
    if (busy.has(s)) {
      msg = 'синхронизация…';
    } else if (st === 'ready' || st === 'empty') {
      if (count && acc) msg = acc + ' · ' + count;
      else if (count) msg = 'подключено · ' + count;
      else if (acc) msg = 'подключено · ' + acc;
      else msg = 'подключено';
    } else {
      msg = stateText[st] || 'подключить';
    }

    const grp = text('div', '', 'stateGroup');
    const mainBtn = text('button', '', 'state ' + (st || ''));
    mainBtn.append(text('i', ''), document.createTextNode(names[s] + ' · ' + msg));
    mainBtn.onclick = () => {
      if (st === 'login' || !st) openServiceInApp(s, 'login');
      else scan(s);
    };
    grp.append(mainBtn);

    if (st && st !== 'login') {
      const accBtn = text('button', 'Аккаунт', 'stateAction');
      accBtn.title = 'Открыть или сменить аккаунт ' + names[s] + ' внутри Resonance';
      accBtn.onclick = () => openServiceInApp(s, 'login');
      grp.append(accBtn);
    }
    d.append(grp);
  }

  const heroLogin = $('heroLogin');
  if (providers[filter] && (states[filter] === 'login' || !states[filter])) {
    heroLogin.textContent = 'Войти в ' + names[filter];
    heroLogin.classList.remove('hidden');
    heroLogin.onclick = () => openServiceInApp(filter, 'login');
  } else {
    heroLogin.classList.add('hidden');
  }
}

function drawList() {
  const items = visible();
  const disc = discoverForCurrentTab();
  const dst = $('rows');
  dst.replaceChildren();
  const totalCount = items.length || disc.length;
  $('count').textContent = totalCount ? String(totalCount) : '';

  const q = $('query').value.trim();
  const services = onlineSources();
  if (q && services.length) {
    const b = text('button', '⌕ Искать «' + q + '» · ' + services.map(s => providers[s].name).join(', '), 'searchOnlineBtn');
    b.onclick = searchOnline;
    dst.append(b);
  }

  for (const t of items.slice(0, shown)) {
    dst.append(row(t));
  }

  if (items.length > shown) {
    const b = text('button', 'Показать ещё (' + (items.length - shown) + ')', 'showMoreBtn');
    b.onclick = () => {
      shown += 120;
      drawList();
    };
    dst.append(b);
  }

  if (!items.length && !q) {
    if (busy.size) {
      dst.append(text('p', 'Загружаю коллекцию…', 'hint'));
    } else if (filter === 'local') {
      const card = text('div', '', 'hintCard');
      card.append(
        text('strong', 'Локальная музыка с твоего Mac'),
        document.createTextNode('Добавь аудиофайлы (MP3, FLAC, M4A, WAV) или целую папку — реальная звуковая волна, обложки и теги подтянутся автоматически.')
      );
      const actions = text('div', '', 'hintActions');
      const btn = text('button', '＋ Выбрать файлы или папку', 'hintBtn');
      btn.onclick = pickLocalFiles;
      actions.append(btn);
      card.append(actions);
      dst.append(card);
    } else if (filter === 'sc' && states.sc === 'ready') {
      const card = text('div', '', 'hintCard');
      const who = accounts.sc ? ' как «' + accounts.sc + '»' : '';
      card.append(
        text('strong', 'SoundCloud подключён' + who + ' · лайков пока 0'),
        document.createTextNode('Можешь сразу слушать подборку ниже, искать любые треки в SoundCloud через поиск (Enter) и нажимать ♡. Если твои лайки на другом аккаунте — нажми «Сменить аккаунт».')
      );
      const actions = text('div', '', 'hintActions');
      const swBtn = text('button', 'Сменить аккаунт SoundCloud', 'hintBtn');
      swBtn.onclick = async () => {
        if (await logout('sc')) openServiceInApp('sc', 'login');
      };
      actions.append(swBtn);
      card.append(actions);
      dst.append(card);
    } else if (filter === 'sp' && ['empty', 'ready'].includes(states.sp)) {
      const card = text('div', '', 'hintCard');
      card.append(
        text('strong', 'Spotify подключён'),
        document.createTextNode('В «Любимых треках» пока пусто — ищи треки Spotify через поиск (Enter) или нажми ⟳ для повторной синхронизации.')
      );
      dst.append(card);
    } else if (filter === 'sp' && states.sp !== 'ready') {
      const card = text('div', '', 'hintCard');
      card.append(
        text('strong', 'Spotify работает прямо внутри Resonance'),
        document.createTextNode('Поиск и прослушивание треков Spotify доступны сразу. Чтобы подтянуть личные «Любимые треки», войди в Spotify по почте, коду или Apple ID во встроенном окне.')
      );
      const actions = text('div', '', 'hintActions');
      const spBtn = text('button', '≋ Войти в Spotify', 'hintBtn');
      spBtn.onclick = () => openServiceInApp('sp', 'login');
      actions.append(spBtn);
      card.append(actions);
      dst.append(card);
    } else if (filter === 'ya' || filter === 'all') {
      const card = text('div', '', 'hintCard');
      card.append(
        text('strong', 'Подключи сервисы прямо внутри Resonance'),
        document.createTextNode('Браузер и расширения не нужны — вход выполняется один раз во встроенном окне.')
      );
      const actions = text('div', '', 'hintActions');
      if (filter === 'all' || filter === 'ya') {
        const yaBtn = text('button', '✳ Войти в Яндекс Музыку', 'hintBtn');
        yaBtn.onclick = () => openServiceInApp('ya', 'login');
        actions.append(yaBtn);
      }
      if (filter === 'all') {
        const scBtn = text('button', '☁ Войти в SoundCloud', 'hintBtn');
        scBtn.onclick = () => openServiceInApp('sc', 'login');
        actions.append(scBtn);
      }
      card.append(actions);
      dst.append(card);
    }
  } else if (!items.length && q) {
    const hint = services.length ? 'В сохранённой коллекции совпадений нет. Нажми Enter для поиска в каталогах.' : 'Среди локальных файлов совпадений нет.';
    dst.append(text('p', hint, 'hint'));
  }

  if (disc.length) {
    const sub = text('div', '', 'subHeading');
    sub.append(
      text('span', filter === 'sc' ? 'ПОДБОРКА SOUNDCLOUD' : 'ПОПУЛЯРНОЕ В SPOTIFY'),
      text('span', String(disc.length))
    );
    dst.append(sub);
    for (const t of disc) {
      dst.append(row(t, false, -1, disc));
    }
  }
}

function drawQueue() {
  const upcoming = queue.slice(queuePosition + 1);
  $('queueCount').textContent = upcoming.length ? String(upcoming.length) : '';
  $('clearQueue').classList.toggle('hidden', upcoming.length === 0);
  const dst = $('queueRows');
  dst.replaceChildren();
  upcoming.slice(0, queueLimit).forEach((t, i) => dst.append(row(t, true, queuePosition + 1 + i)));
  if (upcoming.length > queueLimit) {
    const more = text('button', 'Показать ещё (' + (upcoming.length - queueLimit) + ')', 'showMoreBtn');
    more.onclick = () => {
      queueLimit += QUEUE_PAGE_SIZE;
      drawQueue();
    };
    dst.append(more);
  }
  if (!upcoming.length) {
    dst.append(text('p', 'Нажми ＋ у любого трека, чтобы добавить его в очередь.', 'hint'));
  }
}

function drawEqCurve() {
  const canvas = $('eqCurveCanvas');
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 20 || rect.height < 16) return;
  const { w, h, dpr } = syncCanvasSize(canvas, rect.width, rect.height);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const [pr, pg, pb] = themeColors.p;
  const [sr, sg, sb] = themeColors.s;
  const midY = h * 0.5;
  const padX = w / 12; // align each point directly above the 6 equal-width slider columns!

  // Subtle horizontal reference grid
  ctx.save();
  ctx.strokeStyle = canvasInk(0.06);
  ctx.lineWidth = 1;
  for (const frac of [0.22, 0.78]) {
    ctx.beginPath();
    ctx.moveTo(8, h * frac);
    ctx.lineTo(w - 8, h * frac);
    ctx.stroke();
  }
  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = canvasInk(0.14);
  ctx.beginPath();
  ctx.moveTo(8, midY);
  ctx.lineTo(w - 8, midY);
  ctx.stroke();
  ctx.restore();

  const pts = EQ_FREQS.map((_, i) => {
    const x = padX + (i * (w - padX * 2)) / (EQ_FREQS.length - 1);
    const db = eqEnabled ? Math.max(-12, Math.min(12, Number(eqBands[i] || 0))) : 0;
    const y = midY - (db / 12) * (h * 0.38);
    return { x, y };
  });

  // Smooth monotone curve across all 6 bands
  const traceCurve = () => {
    ctx.beginPath();
    ctx.moveTo(0, pts[0].y);
    ctx.lineTo(pts[0].x, pts[0].y);
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      const cx = (p0.x + p1.x) * 0.5;
      ctx.bezierCurveTo(cx, p0.y, cx, p1.y, p1.x, p1.y);
    }
    ctx.lineTo(w, pts[pts.length - 1].y);
  };

  // Translucent area between curve and 0 dB line
  ctx.save();
  traceCurve();
  ctx.lineTo(w, midY);
  ctx.lineTo(0, midY);
  ctx.closePath();
  const fillG = ctx.createLinearGradient(0, 0, w, 0);
  fillG.addColorStop(0, `rgba(${pr},${pg},${pb},${eqEnabled ? 0.24 : 0.08})`);
  fillG.addColorStop(1, `rgba(${sr},${sg},${sb},${eqEnabled ? 0.24 : 0.08})`);
  ctx.fillStyle = fillG;
  ctx.fill();
  ctx.restore();

  // Glowing EQ curve line
  ctx.save();
  traceCurve();
  const lineG = ctx.createLinearGradient(0, 0, w, 0);
  lineG.addColorStop(0, eqEnabled ? `rgb(${pr},${pg},${pb})` : canvasInk(0.28));
  lineG.addColorStop(1, eqEnabled ? `rgb(${sr},${sg},${sb})` : canvasInk(0.28));
  ctx.strokeStyle = lineG;
  ctx.lineWidth = 2.1;
  if (eqEnabled) {
    ctx.shadowColor = `rgba(${pr},${pg},${pb},0.65)`;
    ctx.shadowBlur = 7;
  }
  ctx.stroke();
  ctx.restore();

  // Band anchor dots
  for (const p of pts) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = canvasInk(eqEnabled ? 1 : 0.38);
    ctx.fill();
  }
}

function makeSwitch(isOn, ariaLabel, onToggle) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'switchBtn' + (isOn ? ' on' : '');
  btn.setAttribute('role', 'switch');
  btn.setAttribute('aria-checked', String(Boolean(isOn)));
  btn.setAttribute('aria-label', ariaLabel);
  btn.onclick = () => {
    const next = !btn.classList.contains('on');
    btn.classList.toggle('on', next);
    btn.setAttribute('aria-checked', String(next));
    onToggle(next);
  };
  return btn;
}

function makeSetRow(title, desc, controlEl) {
  const r = text('div', '', 'setRow');
  const lbl = text('div', '', 'setLabel');
  lbl.append(text('strong', title));
  if (desc) lbl.append(text('small', desc));
  r.append(lbl, controlEl);
  return r;
}

function drawSettings() {
  const dst = $('settingsView');
  if (!dst) return;
  // Never destroy an actively dragged slider inside Settings if a background sync calls render()
  if (document.activeElement?.tagName === 'INPUT' && dst.contains(document.activeElement)) {
    drawEqCurve();
    return;
  }

  dst.replaceChildren();

  const head = text('div', '', 'settingsHeroHead');
  head.append(
    text('h1', 'Настройки'),
    text('span', 'Resonance · Звук, анимации и сервисы')
  );
  dst.append(head);

  function appearanceChoices(label, selectedStyle, choices, onChoose) {
    const group = text('div', '', 'segGroup');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', label);
    for (const [style, title, previewUrl] of choices) {
      const selected = selectedStyle === style;
      const button = text('button', '', 'segBtn' + (selected ? ' active' : ''));
      button.type = 'button';
      button.setAttribute('aria-pressed', String(selected));
      if (previewUrl) {
        const preview = document.createElement('img');
        preview.src = previewUrl;
        preview.alt = '';
        preview.width = preview.height = 28;
        button.classList.add('iconStyleChoice');
        button.append(preview);
      }
      button.append(text('span', title));
      button.onclick = () => {
        if (button.classList.contains('active')) return;
        onChoose(style);
        for (const choice of group.children) {
          choice.classList.toggle('active', choice === button);
          choice.setAttribute('aria-pressed', String(choice === button));
        }
        savePrefs();
      };
      group.append(button);
    }
    return group;
  }

  const appearanceCard = text('section', '', 'setCard appearanceCard');
  const themes = appearanceChoices('Тема приложения', appTheme, [
    ['dark', 'Тёмная'], ['light', 'Светлая']
  ], setAppTheme);
  const icons = appearanceChoices('Значок приложения', appIconStyle, [
    ['theme', 'По теме'], ['dark', 'Тёмный', 'resonance-icon-dark.png'], ['light', 'Светлый', 'resonance-icon-light.png']
  ], setAppIconStyle);
  appearanceCard.append(
    makeSetRow('Тема приложения', '', themes),
    makeSetRow('Значок приложения', 'В боковой панели и в Dock', icons)
  );
  dst.append(appearanceCard);

  // 1. 6-Band Equalizer Card
  const eqCard = text('section', '', 'setCard');
  const eqHead = text('div', '', 'setCardHead');
  const eqHeadText = text('div', '');
  eqHeadText.append(
    text('h3', 'Эквалайзер'),
    text('p', '6-полосная настройка звука локальных файлов')
  );
  const eqToggle = makeSwitch(eqEnabled, 'Включить эквалайзер', on => {
    eqEnabled = on;
    eqBandsWrap.classList.toggle('disabled', !eqEnabled);
    applyLocalEQ();
    drawEqCurve();
    savePrefs();
  });
  eqHead.append(eqHeadText, eqToggle);
  eqCard.append(eqHead);

  const presetRow = text('div', '', 'eqPresetRow');
  const presetButtons = new Map();
  const eqSliderEls = [];
  const eqValEls = [];

  const syncEqUI = () => {
    presetButtons.forEach((b, k) => b.classList.toggle('active', eqPreset === k));
    EQ_FREQS.forEach((_, idx) => {
      const db = Number(eqBands[idx] || 0);
      if (eqSliderEls[idx]) {
        eqSliderEls[idx].value = String(db);
        eqSliderEls[idx].style.setProperty('--pct', (((db + 12) / 24) * 100).toFixed(1) + '%');
      }
      if (eqValEls[idx]) {
        eqValEls[idx].textContent = (db > 0 ? '+' : '') + db.toFixed(db % 1 === 0 ? 0 : 1) + ' дБ';
      }
    });
    drawEqCurve();
  };

  for (const [key, preset] of Object.entries(EQ_PRESETS)) {
    const b = text('button', preset.name, 'segBtn' + (eqPreset === key ? ' active' : ''));
    b.type = 'button';
    b.onclick = () => {
      eqEnabled = true;
      eqToggle.classList.add('on');
      eqToggle.setAttribute('aria-checked', 'true');
      eqBandsWrap.classList.remove('disabled');
      eqPreset = key;
      eqBands = preset.bands.slice();
      applyLocalEQ();
      syncEqUI();
      savePrefs();
    };
    presetButtons.set(key, b);
    presetRow.append(b);
  }
  const resetBtn = text('button', 'Сбросить', 'setMiniBtn');
  resetBtn.type = 'button';
  resetBtn.onclick = () => {
    eqPreset = 'flat';
    eqBands = [0, 0, 0, 0, 0, 0];
    applyLocalEQ();
    syncEqUI();
    savePrefs();
  };
  presetRow.append(resetBtn);
  eqCard.append(presetRow);

  const eqCanvas = document.createElement('canvas');
  eqCanvas.id = 'eqCurveCanvas';
  eqCanvas.className = 'eqCanvas';
  eqCard.append(eqCanvas);

  const eqBandsWrap = text('div', '', 'eqBands' + (eqEnabled ? '' : ' disabled'));
  EQ_FREQS.forEach((freq, idx) => {
    const col = text('div', '', 'eqBand');
    const db = Number(eqBands[idx] || 0);
    const valLbl = text('span', (db > 0 ? '+' : '') + db.toFixed(db % 1 === 0 ? 0 : 1) + ' дБ', 'eqBandVal');
    const sliderWrap = text('div', '', 'eqBandSliderWrap');
    const inp = document.createElement('input');
    inp.type = 'range';
    inp.min = '-12';
    inp.max = '12';
    inp.step = '0.5';
    inp.value = String(db);
    inp.title = EQ_LABELS[idx] + ' (двойной клик — сбросить в 0 дБ)';
    inp.style.setProperty('--pct', (((db + 12) / 24) * 100).toFixed(1) + '%');
    inp.oninput = () => {
      if (!eqEnabled) {
        eqEnabled = true;
        eqToggle.classList.add('on');
        eqToggle.setAttribute('aria-checked', 'true');
        eqBandsWrap.classList.remove('disabled');
      }
      eqBands[idx] = Number(inp.value);
      const matched = Object.entries(EQ_PRESETS).find(([, pr]) => pr.bands.every((v, k) => Math.abs(v - eqBands[k]) < 0.01));
      eqPreset = matched ? matched[0] : 'custom';
      applyLocalEQ();
      syncEqUI();
    };
    inp.onchange = () => savePrefs();
    inp.ondblclick = () => {
      eqBands[idx] = 0;
      eqPreset = eqBands.every(v => v === 0) ? 'flat' : 'custom';
      applyLocalEQ();
      syncEqUI();
      savePrefs();
    };
    sliderWrap.append(inp);
    col.append(valLbl, sliderWrap, text('span', EQ_LABELS[idx], 'eqBandFreq'));
    eqBandsWrap.append(col);
    eqSliderEls.push(inp);
    eqValEls.push(valLbl);
  });
  eqCard.append(eqBandsWrap);

  eqCard.append(
    text(
      'p',
      'Для локальных файлов настройки меняют звук. В стриминге они влияют только на рисунок «Волна» и «Нити» у Gemini.',
      'setNote'
    )
  );
  dst.append(eqCard);

  // 2. Progress Bar Cursor Animation Picker (6 Live 120fps Preview Cards!)
  const curCard = text('section', '', 'setCard');
  const curHead = text('div', '', 'setCardHead');
  const curHeadText = text('div', '');
  curHeadText.append(
    text('h3', 'Анимация бегунка'),
    text('p', 'Выбери, как выглядит точка, которая движется по полосе прогресса трека')
  );
  curHead.append(curHeadText);
  curCard.append(curHead);

  const curGrid = text('div', '', 'cursorGrid');
  const curCardEls = [];
  for (const item of CURSOR_STYLES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cursorCard' + (cursorStyle === item.id ? ' active' : '');
    const preview = document.createElement('canvas');
    preview.className = 'cursorPreview';
    preview.dataset.cursorPreview = item.id;
    btn.append(preview, text('strong', item.name), text('small', item.desc));
    btn.onclick = () => {
      cursorStyle = item.id;
      curCardEls.forEach(c => c.classList.toggle('active', c === btn));
      savePrefs();
    };
    curCardEls.push(btn);
    curGrid.append(btn);
  }
  curCard.append(curGrid);
  dst.append(curCard);

  // 3. Wave & Visual Effects Card
  const vizCard = text('section', '', 'setCard');
  const vizHead = text('div', '', 'setCardHead');
  const vizHeadText = text('div', '');
  vizHeadText.append(
    text('h3', 'Визуализация плеера'),
    text('p', 'Переключай варианты и сравнивай их внизу во время музыки')
  );
  vizHead.append(vizHeadText);
  vizCard.append(vizHead);

  const visualizers = [
    { id: 'gemini', name: 'Gemini эквалайзер', detail: 'Волна, нити, поток или плоская линия' },
    { id: 'gpt', name: 'GPT эквалайзер', detail: '32 полосы от баса до высоких со следами пиков' }
  ];
  const visualizerChoices = text('div', '', 'visualizerChoices');
  visualizerChoices.setAttribute('role', 'group');
  visualizerChoices.setAttribute('aria-label', 'Эквалайзер внизу плеера');
  const visualizerButtons = visualizers.map(({id, name, detail}) => {
    const button = text('button', '', 'visualizerChoice');
    button.type = 'button';
    button.append(text('strong', name), text('small', detail));
    button.onclick = () => {
      if (dockVisualizer === id) return;
      dockVisualizer = id;
      renderCurve.fill(0);
      spectrumBarLevels.fill(0);
      spectrumPeakLevels.fill(0);
      spectrumPeakUntil.fill(0);
      updateVisualizerChoices();
      savePrefs();
    };
    visualizerChoices.append(button);
    return button;
  });
  vizCard.append(visualizerChoices);

  // Wave style segmented control
  const waveStyleSeg = text('div', '', 'segGroup');
  const waveModes = [
    { id: 'wave', label: '∿ Волна' },
    { id: 'spectrum', label: '▮ Нити' },
    { id: 'ribbon', label: '〜 Поток' },
    { id: 'flat', label: '— Плоская' }
  ];
  const waveBtns = [];
  for (const m of waveModes) {
    const b = text('button', m.label, 'segBtn' + (vizMode === m.id ? ' active' : ''));
    b.type = 'button';
    b.onclick = () => {
      vizMode = m.id;
      waveBtns.forEach(x => x.classList.toggle('active', x === b));
      savePrefs();
    };
    waveBtns.push(b);
    waveStyleSeg.append(b);
  }
  const geminiStyle = makeSetRow('Стиль Gemini', 'Форма полосы трека внизу плеера', waveStyleSeg);
  vizCard.append(geminiStyle);

  function updateVisualizerChoices() {
    visualizerButtons.forEach((button, index) => {
      const selected = visualizers[index].id === dockVisualizer;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
    geminiStyle.classList.toggle('hidden', dockVisualizer !== 'gemini');
  }
  updateVisualizerChoices();

  // Sensitivity slider
  const sensWrap = text('div', '', 'setSliderWrap');
  const sensInput = document.createElement('input');
  sensInput.type = 'range';
  sensInput.className = 'setSlider';
  sensInput.min = '0.4';
  sensInput.max = '1.6';
  sensInput.step = '0.05';
  sensInput.value = String(waveSensitivity);
  const sensPct = ((waveSensitivity - 0.4) / 1.2) * 100;
  sensInput.style.setProperty('--pct', sensPct.toFixed(1) + '%');
  const sensVal = text('span', waveSensitivity.toFixed(2).replace(/0$/, '') + '×');
  sensInput.oninput = () => {
    waveSensitivity = Math.max(0.4, Math.min(1.6, Number(sensInput.value)));
    const p = ((waveSensitivity - 0.4) / 1.2) * 100;
    sensInput.style.setProperty('--pct', p.toFixed(1) + '%');
    sensVal.textContent = waveSensitivity.toFixed(2).replace(/0$/, '') + '×';
  };
  sensInput.onchange = () => savePrefs();
  sensWrap.append(sensInput, sensVal);
  vizCard.append(makeSetRow('Чувствительность', 'Насколько сильно визуализация реагирует на музыку', sensWrap));

  // Glow intensity segmented control
  const glowSeg = text('div', '', 'segGroup');
  const glowOpts = [
    { id: 'off', label: 'Выкл' },
    { id: 'soft', label: 'Мягкое' },
    { id: 'medium', label: 'Среднее' },
    { id: 'vivid', label: 'Яркое' }
  ];
  const glowBtns = [];
  for (const g of glowOpts) {
    const b = text('button', g.label, 'segBtn' + (glowLevel === g.id ? ' active' : ''));
    b.type = 'button';
    b.onclick = () => {
      glowLevel = g.id;
      glowBtns.forEach(x => x.classList.toggle('active', x === b));
      applyVisualSettings();
      savePrefs();
    };
    glowBtns.push(b);
    glowSeg.append(b);
  }
  vizCard.append(makeSetRow('Свечение страницы и обложки', 'Боковое атмосферное сияние и ореол обложки трека', glowSeg));

  // Adaptive palette toggle
  vizCard.append(
    makeSetRow(
      'Адаптивные цвета по обложке',
      'Подстраивать акценты и подсветку интерфейса под обложку текущей песни',
      makeSwitch(adaptivePalette, 'Адаптивные цвета по обложке', on => {
        adaptivePalette = on;
        if (current) applyPaletteForTrack(current);
        else setThemePalette(fallbackPalettes.default);
        drawEqCurve();
        savePrefs();
      })
    )
  );

  // Vinyl spin toggle
  vizCard.append(
    makeSetRow(
      'Вращение пластинки',
      'Плавное вращение виниловой пластинки во время воспроизведения',
      makeSwitch(vinylSpin, 'Вращение пластинки', on => {
        vinylSpin = on;
        applyVisualSettings();
        savePrefs();
      })
    )
  );

  // Live CoreAudio status row
  const audioStatusRow = text('div', '', 'setRow');
  const audioStatusLbl = text('div', '', 'setLabel');
  const audioStatusTitle = text('strong', 'Живой анализ звука (CoreAudio)');
  const audioStatusSmall = text('small', 'Проверка статуса…');
  audioStatusSmall.id = 'setLiveStatus';
  audioStatusLbl.append(audioStatusTitle, audioStatusSmall);
  const audioStatusBtns = text('div', '', 'setSvcBtns');
  const restartTapBtn = text('button', 'Перезапустить', 'setMiniBtn');
  restartTapBtn.type = 'button';
  restartTapBtn.onclick = async () => {
    report('Перезапускаю живой анализатор аудио…');
    const res = await bridge('audioTap.restart', {}).catch(() => null);
    if (res?.status) audioTapStatus = res.status;
    updateLiveIndicators();
    report(res?.ok ? 'Анализатор аудио перезапущен.' : 'Проверь доступ к записи системного аудио в Системных настройках.');
  };
  const openSysBtn = text('button', 'Системные настройки', 'setMiniBtn');
  openSysBtn.type = 'button';
  openSysBtn.onclick = () => bridge('audioTap.openSettings', {}).catch(() => {});
  audioStatusBtns.append(restartTapBtn, openSysBtn);
  audioStatusRow.append(audioStatusLbl, audioStatusBtns);
  vizCard.append(audioStatusRow);
  dst.insertBefore(vizCard, eqCard);

  // 4. Playback Preferences Card
  const playCard = text('section', '', 'setCard');
  const playHead = text('div', '', 'setCardHead');
  const playHeadText = text('div', '');
  playHeadText.append(
    text('h3', 'Воспроизведение'),
    text('p', 'Поведение плеера при запуске и переключении треков')
  );
  playHead.append(playHeadText);
  playCard.append(playHead);

  playCard.append(
    makeSetRow(
      'Всегда начинать песню с 0:00',
      'Начинать выбранный трек с самого начала, а не с сохранённой позиции',
      makeSwitch(alwaysStartZero, 'Всегда начинать с 0:00', on => {
        alwaysStartZero = on;
        savePrefs();
      })
    )
  );
  playCard.append(
    makeSetRow(
      'Автопереход к следующему треку',
      'Автоматически включать следующий трек в очереди по завершении текущего',
      makeSwitch(autoAdvance, 'Автопереход', on => {
        autoAdvance = on;
        savePrefs();
      })
    )
  );
  playCard.append(
    makeSetRow(
      'Плавный старт и пауза',
      'Мягкое нарастание и затухание звука при паузе локальных аудиофайлов',
      makeSwitch(smoothFade, 'Плавный старт и пауза', on => {
        smoothFade = on;
        savePrefs();
      })
    )
  );
  playCard.append(
    makeSetRow(
      'Режим текста и караоке',
      'Гибрид с крупной обложкой слева или текст на весь экран',
      appearanceChoices('Режим караоке', lyricsLayout, [
        ['hybrid', 'Гибрид'],
        ['full', 'Весь экран']
      ], mode => applyLyricsLayout(mode))
    )
  );
  playCard.append(
    makeSetRow(
      'Компактный виджет SoundCloud / Spotify',
      'Сворачивать встроенный мини-плеер стримингов по умолчанию',
      makeSwitch(widgetCompact, 'Компактный виджет', on => {
        widgetCompact = on;
        applyWidgetCompactUI();
        savePrefs();
      })
    )
  );
  dst.append(playCard);

  // 5. Connected Services, History & Hotkeys Card
  const svcCard = text('section', '', 'setCard');
  const svcHead = text('div', '', 'setCardHead');
  const svcHeadText = text('div', '');
  svcHeadText.append(
    text('h3', 'Сервисы и данные'),
    text('p', 'Подключённые аккаунты, синхронизация и история прослушиваний')
  );
  svcHead.append(svcHeadText);
  svcCard.append(svcHead);

  const pluralTracks = n => {
    const m100 = Math.abs(n) % 100;
    const m10 = m100 % 10;
    if (m100 >= 11 && m100 <= 19) return `${n} треков`;
    if (m10 === 1) return `${n} трек`;
    if (m10 >= 2 && m10 <= 4) return `${n} трека`;
    return `${n} треков`;
  };

  for (const s of ['ya', 'sc', 'sp']) {
    const st = states[s] || 'unknown';
    const cnt = (collection[s] || []).length;
    const acc = accounts[s] && accounts[s].toLowerCase() !== providers[s].name.toLowerCase() ? ` · ${accounts[s]}` : '';
    const statusDesc = busy.has(s)
      ? 'Синхронизация…'
      : st === 'ready' || st === 'empty'
        ? `Подключено${acc} · ${pluralTracks(cnt)}`
        : st === 'login'
          ? 'Требуется вход в аккаунт'
          : `Статус: ${stateText[st] || st}`;

    const rowEl = text('div', '', 'setSvcRow');
    const lbl = text('div', '', 'setLabel');
    lbl.append(text('strong', providers[s].short + '  ' + providers[s].name), text('small', statusDesc));
    const btns = text('div', '', 'setSvcBtns');

    const syncB = text('button', 'Обновить', 'setMiniBtn');
    syncB.type = 'button';
    syncB.onclick = () => scan(s);

    const openB = text('button', st === 'login' ? 'Войти' : 'Окно', 'setMiniBtn');
    openB.type = 'button';
    openB.onclick = () => openServiceInApp(s, st === 'login' ? 'login' : 'service');
    btns.append(syncB, openB);

    if (st === 'ready' || st === 'empty' || accounts[s]) {
      const outB = text('button', 'Выйти', 'setMiniBtn danger');
      outB.type = 'button';
      outB.onclick = async () => {
        if (await logout(s)) report(providers[s].name + ' · выполнен выход из аккаунта.');
      };
      btns.append(outB);
    }

    rowEl.append(lbl, btns);
    svcCard.append(rowEl);
  }

  // Clear recent history row
  const clrBtn = text('button', 'Очистить историю', 'setMiniBtn danger');
  clrBtn.type = 'button';
  clrBtn.disabled = recentlyPlayed.length === 0;
  clrBtn.onclick = async () => {
    recentlyPlayed = [];
    await bridge('state.clearRecent', {}).catch(() => {});
    report('История «Недавно слушали» очищена.');
    drawSettings();
  };
  svcCard.append(
    makeSetRow(
      'Недавно прослушанные треки',
      recentlyPlayed.length ? `Сохранено треков в истории: ${recentlyPlayed.length}` : 'История прослушиваний пуста',
      clrBtn
    )
  );

  // Hotkeys summary
  const hkWrap = text('div', '', 'shortcutGrid');
  const shortcuts = [
    ['Пауза / Старт', 'Пробел'],
    ['Текст / Караоке', 'L / ⌘L'],
    ['Пред. / След.', '⌘← / ⌘→'],
    ['Перемотка ±5 с', '← / →'],
    ['Поиск треков', '⌘F'],
    ['Обновить сервисы', '⌘R'],
    ['Добавить файлы', '⌘O'],
    ['Настройки', '⌘,']
  ];
  for (const [desc, keys] of shortcuts) {
    const it = text('div', '', 'shortcutItem');
    it.append(text('span', desc), text('kbd', keys));
    hkWrap.append(it);
  }
  svcCard.append(hkWrap);
  dst.append(svcCard);

  updateLiveIndicators();
  requestAnimationFrame(() => drawEqCurve());
}

function render() {
  updateSidebarCounts();
  drawStates();

  const q = $('query').value.trim();
  const showSettings = filter === 'settings' && !q;
  const showHome = filter === 'home' && !q;
  $('sync').disabled = filter === 'local';

  $('hero').classList.toggle('hidden', showSettings);
  $('states').classList.toggle('hidden', showSettings);
  $('settingsView').classList.toggle('hidden', !showSettings);
  $('homeView').classList.toggle('hidden', !showHome);
  $('listView').classList.toggle('hidden', showHome || showSettings);

  if (showSettings) {
    drawSettings();
  } else if (showHome) {
    drawHome();
  } else {
    $('heading').textContent = q ? 'Поиск · «' + q + '»' : (names[filter] || 'Медиатека');
    drawList();
  }

  drawQueue();

  for (const placeholder of pendingArtwork.keys()) {
    if (placeholder.isConnected) continue;
    artworkObserver.unobserve(placeholder);
    pendingArtwork.delete(placeholder);
  }

  const playable = showHome
    ? (buildNewTracksFeed('all').length ? buildNewTracksFeed('all') : buildDiscoverFeed())
    : (visible().length ? visible() : discoverForCurrentTab());
  $('mix').disabled = !playable.length;
  $('freshMix').disabled = !buildNewTracksFeed('all').length;
}

function paintHeroCover(t) {
  const heroCover = $('heroCover');
  const im = artworkImage(t, {
    large: true,
    onError(im) {
      if (heroCover.firstChild === im) heroCover.classList.add('hidden');
    }
  });
  if (im) {
    heroCover.replaceChildren(im);
  } else {
    heroCover.replaceChildren();
  }
  heroCover.classList.toggle('hidden', !im);
}

function paintCurrent(t) {
  $('current').textContent = t.title;
  $('artist').textContent = t.artist || names[t.source];
  $('heroSource').textContent = (names[t.source] || 'RESONANCE').toUpperCase();
  $('heroTitle').textContent = t.title;
  $('heroArtist').textContent = t.artist || names[t.source];

  const cover = thumbnail(t, 'thumb', false);
  cover.id = 'mini';
  $('mini').replaceWith(cover);

  paintHeroCover(t);
  syncLyricsTrackHeader(t);
  if (!t.art && t.source === 'sp') {
    findSpotifyArtwork(t).then(art => {
      if (!art || current !== t) return;
      t.art = art;
      paintHeroCover(t);
      syncLyricsTrackHeader(t);
      applyPaletteForTrack(t);
      pushNowPlaying(true);
    });
  }

  $('official').disabled = t.source === 'local';
  if (!duration && Number.isFinite(t.duration) && t.duration > 0) {
    timing(elapsed, t.duration);
  }
  applyPaletteForTrack(t);
  loadTrackWaveform(t);
  loadTrackLyrics(t);
  render();
  pushNowPlaying(true);
}

// MARK: - Karaoke & Lyrics Engine

function parseLrcTimestamp(minStr, secStr, fracStr) {
  const mins = Number(minStr) || 0;
  const secs = Number(secStr) || 0;
  let frac = 0;
  if (fracStr) {
    frac = Number(fracStr) / Math.pow(10, fracStr.length);
  }
  return mins * 60 + secs + frac;
}

function buildLyricWordTimings(textLine, startTime, endTime, enhancedWords = null) {
  if (Array.isArray(enhancedWords) && enhancedWords.length) {
    return enhancedWords.map((w, idx) => {
      const nextStart = enhancedWords[idx + 1]?.start ?? endTime;
      return {
        text: w.text,
        start: w.start,
        end: Math.max(w.start + 0.12, Math.min(endTime, nextStart))
      };
    });
  }
  const tokens = String(textLine || '').match(/\S+\s*/g) || [];
  if (!tokens.length) return [];
  const totalSpan = Math.max(0.45, endTime - startTime);
  const activeSpan = Math.min(totalSpan * 0.94, Math.max(0.45, Math.min(totalSpan, tokens.length * 0.65 + 1.2)));
  const weights = tokens.map(tok => {
    const bare = tok.trim();
    const punct = /[,.;:!?…—]$/.test(bare) ? 1.5 : 0;
    return Math.max(1.2, bare.length * 0.72 + 1.1 + punct);
  });
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
  let cursor = startTime;
  return tokens.map((tok, idx) => {
    const dur = activeSpan * (weights[idx] / totalWeight);
    const wStart = cursor;
    cursor += dur;
    return { text: tok, start: wStart, end: Math.max(wStart + 0.08, cursor) };
  });
}

function parseLrc(lrcText, trackDuration = 0) {
  if (typeof lrcText !== 'string' || !lrcText.trim()) return [];
  let offsetSec = 0;
  const rawEntries = [];
  const tagRe = /\[(\d{1,3}):(\d{2})(?:[.,](\d{1,3}))?\]/g;
  const wordRe = /<(\d{1,3}):(\d{2})(?:[.,](\d{1,3}))?>([^<]*)/g;

  for (const rawLine of lrcText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const offMatch = trimmed.match(/^\[offset\s*:\s*([+-]?\d+)\s*\]$/i);
    if (offMatch) {
      offsetSec = (Number(offMatch[1]) || 0) / 1000;
      continue;
    }
    if (/^\[(ar|ti|al|au|by|length|re|ve)\s*:/i.test(trimmed)) continue;

    const times = [];
    tagRe.lastIndex = 0;
    let m;
    while ((m = tagRe.exec(trimmed)) !== null) {
      times.push(parseLrcTimestamp(m[1], m[2], m[3]));
    }
    if (!times.length) continue;

    const body = trimmed.replace(tagRe, '').trim();
    const enhanced = [];
    if (body.includes('<')) {
      wordRe.lastIndex = 0;
      let wm;
      while ((wm = wordRe.exec(body)) !== null) {
        const wText = wm[4];
        if (!wText) continue;
        enhanced.push({
          start: Math.max(0, parseLrcTimestamp(wm[1], wm[2], wm[3]) - offsetSec),
          text: wText
        });
      }
    }
    const plainText = enhanced.length
      ? enhanced.map(w => w.text).join('').replace(/\s+/g, ' ').trim()
      : body.replace(/<[^>]+>/g, '').trim();

    for (const ts of times) {
      rawEntries.push({
        time: Math.max(0, ts - offsetSec),
        text: plainText,
        instrumental: !plainText || /^[♪♫•·…\-\s]+$/.test(plainText),
        enhancedWords: enhanced.length ? enhanced : null
      });
    }
  }

  rawEntries.sort((a, b) => a.time - b.time);

  // Deduplicate adjacent instrumental markers and inject intro countdown / interlude cues
  const lines = [];
  if (rawEntries.length && !rawEntries[0].instrumental && rawEntries[0].time >= 2.5) {
    lines.push({ time: 0, endTime: rawEntries[0].time, text: '', instrumental: true, intro: true, words: [] });
  }

  for (let i = 0; i < rawEntries.length; i++) {
    const cur = rawEntries[i];
    const next = rawEntries[i + 1];
    if (cur.instrumental && lines.length && lines[lines.length - 1].instrumental) continue;
    const rawEnd = next
      ? next.time
      : (trackDuration > cur.time ? Math.min(trackDuration, cur.time + 9) : cur.time + 6);
    const gapAfter = next ? next.time - cur.time : 0;

    if (!cur.instrumental && gapAfter >= 9.5 && next && !next.instrumental) {
      const vocalEnd = cur.time + Math.min(5.2, gapAfter * 0.48);
      lines.push({
        time: cur.time,
        endTime: vocalEnd,
        text: cur.text,
        instrumental: false,
        words: buildLyricWordTimings(cur.text, cur.time, vocalEnd, cur.enhancedWords)
      });
      lines.push({
        time: vocalEnd,
        endTime: next.time,
        text: '',
        instrumental: true,
        intro: false,
        words: []
      });
    } else {
      const clampedEnd = cur.instrumental
        ? Math.max(cur.time + 1.0, rawEnd)
        : Math.max(cur.time + 0.6, Math.min(rawEnd, cur.time + 12));
      const isIntroCue = cur.instrumental && lines.length === 0 && cur.time <= 1.0;
      lines.push({
        time: cur.time,
        endTime: clampedEnd,
        text: cur.text,
        instrumental: cur.instrumental,
        intro: isIntroCue,
        words: cur.instrumental ? [] : buildLyricWordTimings(cur.text, cur.time, clampedEnd, cur.enhancedWords)
      });
    }
  }

  return lines.filter(l => !l.instrumental || (l.endTime - l.time) >= 2.2);
}

function findActiveLyricIndex(lines, timeSec) {
  if (!Array.isArray(lines) || !lines.length) return -1;
  const t = Math.max(0, Number(timeSec) || 0) + 0.08;
  let lo = 0;
  let hi = lines.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].time <= t) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

function updateLyricsOffsetUI() {
  const wrap = $('lyricsOffsetWrap');
  const val = $('lyricsOffsetVal');
  if (!wrap || !val) return;
  const show = lyricsCurrentState.found && lyricsCurrentState.synced;
  wrap.classList.toggle('hidden', !show);
  const rounded = Math.round(lyricsOffsetSec * 100) / 100;
  val.textContent = (rounded > 0 ? '+' : '') + rounded.toFixed(rounded % 0.5 === 0 ? 1 : 2) + 'с';
}

function updateLyricsButton() {
  const btn = $('lyricsBtn');
  if (!btn) return;
  const hasTrack = Boolean(current);
  const st = lyricsCurrentState;
  const isLoading = hasTrack && st.key === current.key && st.status === 'loading';
  const hasLyrics = hasTrack && st.key === current.key && st.found;
  const hasSync = hasLyrics && st.synced;

  btn.disabled = !lyricsOpen && !hasLyrics;
  btn.classList.toggle('has-lyrics', hasLyrics);
  btn.classList.toggle('has-sync', hasSync);
  btn.classList.toggle('is-loading', isLoading);
  btn.classList.toggle('is-open', lyricsOpen);
  btn.setAttribute('aria-pressed', String(lyricsOpen));

  if (!hasTrack) {
    btn.title = 'Выбери трек, чтобы открыть текст и караоке (L)';
  } else if (lyricsOpen) {
    btn.title = 'Закрыть режим караоке (Esc / L)';
  } else if (hasSync) {
    btn.title = 'Открыть режим караоке с синхронизацией (L)';
  } else if (hasLyrics) {
    btn.title = 'Открыть текст песни (L)';
  } else if (isLoading) {
    btn.title = 'Ищем текст песни…';
  } else {
    btn.title = 'Для этого трека текст не найден';
  }
}

function applyLyricsLayout(mode) {
  lyricsLayout = mode === 'full' ? 'full' : 'hybrid';
  const stage = $('lyricsStage');
  if (stage) stage.dataset.layout = lyricsLayout;
  const bHybrid = $('lyricsModeHybrid');
  const bFull = $('lyricsModeFull');
  if (bHybrid) bHybrid.setAttribute('aria-pressed', String(lyricsLayout === 'hybrid'));
  if (bFull) bFull.setAttribute('aria-pressed', String(lyricsLayout === 'full'));
  if (lyricsOpen && lyricsActiveIndex >= 0) {
    requestAnimationFrame(() => scrollActiveLyricIntoView(true));
  }
}

function syncLyricsTrackHeader(t) {
  if (!t) return;
  const titleEl = $('lyricsTitle');
  const artistEl = $('lyricsArtist');
  const miniTitle = $('lyricsMiniTitle');
  const miniArtist = $('lyricsMiniArtist');
  const srcPill = $('lyricsSourcePill');
  const coverHost = $('lyricsCover');
  const miniArt = $('lyricsMiniArt');
  const bgImg = $('lyricsBackdropImg');

  const artistStr = t.artist || names[t.source] || 'Resonance';
  if (titleEl) titleEl.textContent = t.title;
  if (artistEl) artistEl.textContent = artistStr;
  if (miniTitle) miniTitle.textContent = t.title;
  if (miniArtist) miniArtist.textContent = artistStr;
  if (srcPill) srcPill.textContent = (names[t.source] || 'RESONANCE').toUpperCase();

  const hdTrack = t.source === 'ya' && typeof t.art === 'string' && /\/\d+x\d+$/.test(t.art)
    ? { ...t, art: t.art.replace(/\/\d+x\d+$/, '/600x600') }
    : t;

  let resolvedArt = '';
  if (coverHost) {
    const im = typeof Image === 'function' ? artworkImage(hdTrack, {
      large: true,
      onError(img) {
        if (hdTrack.art !== t.art && t.art) {
          img.onerror = () => { coverHost.textContent = '♫'; };
          img.src = t.art;
        } else {
          coverHost.textContent = '♫';
        }
      }
    }) : null;
    if (im) {
      resolvedArt = im.src || hdTrack.art || t.art || '';
      coverHost.replaceChildren(im);
    } else {
      coverHost.replaceChildren();
      coverHost.textContent = '♫';
    }
  }
  if (miniArt) {
    const smallCover = typeof Image === 'function' ? thumbnail(t, 'lyricsMiniArt', false) : text('div', '♫', 'lyricsMiniArt');
    smallCover.id = 'lyricsMiniArt';
    miniArt.replaceWith(smallCover);
  }
  if (bgImg) {
    const rawArt = resolvedArt || (t.art && (t.art.startsWith('https://') || t.art.startsWith('http://127.0.0.1:')) ? t.art : '');
    if (rawArt) {
      bgImg.style.backgroundImage = `url("${rawArt.replace(/"/g, '\\"')}")`;
      bgImg.classList.add('has-art');
    } else {
      bgImg.style.backgroundImage = '';
      bgImg.classList.remove('has-art');
    }
  }
}

function renderLyricsBody() {
  const host = $('lyricsLines');
  const kindPill = $('lyricsKindPill');
  const miniBadge = $('lyricsMiniBadge');
  const followBtn = $('lyricsFollowBtn');
  if (!host) return;

  const st = lyricsCurrentState;
  lyricsLineEls = [];
  lyricsActiveIndex = -1;
  lyricsRenderedKey = `${st.key}:${st.status}:${st.found}:${st.synced}`;
  host.replaceChildren();
  if (followBtn) followBtn.classList.add('hidden');
  updateLyricsOffsetUI();

  if (kindPill) {
    kindPill.classList.toggle('hidden', !st.found);
    kindPill.textContent = st.synced ? 'КАРАОКЕ' : 'ТЕКСТ';
  }
  if (miniBadge) {
    miniBadge.classList.toggle('hidden', !st.found);
    miniBadge.textContent = st.synced ? 'КАРАОКЕ' : 'ТЕКСТ';
  }

  if (!current || st.status === 'loading') {
    const card = text('div', '', 'lyricsStateCard');
    card.append(
      text('h3', 'Ищем текст песни…'),
      text('p', current ? `${current.title}${current.artist ? ' — ' + current.artist : ''}` : 'Выбери трек, чтобы включить режим караоке.')
    );
    host.append(card);
    return;
  }

  if (!st.found) {
    const card = text('div', '', 'lyricsStateCard');
    card.append(
      text('h3', 'Для этого трека текст не найден'),
      text('p', 'Похоже, это инструментал, редкий ремикс или текста пока нет в базе. Для локальных файлов можно положить рядом файл .lrc с тем же именем.')
    );
    const retry = text('button', 'Попробовать снова', 'lyricsRetryBtn');
    retry.type = 'button';
    retry.onclick = () => { if (current) loadTrackLyrics(current, true); };
    card.append(retry);
    host.append(card);
    return;
  }

  if (st.synced && st.lines.length) {
    st.lines.forEach((line, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lyricLine' + (line.instrumental ? ' lInterlude' : '');
      btn.dataset.idx = String(idx);
      const wordSpans = [];
      let badgeEl = null;
      let numEl = null;
      let fillEl = null;

      if (line.instrumental) {
        btn.setAttribute('aria-label', line.intro ? 'Отсчёт до начала слов' : 'Проигрыш');
        const row = text('div', '', 'lCountRow');
        const dotsWrap = text('div', '', 'lCountDots');
        for (let d = 0; d < 3; d++) {
          const dot = document.createElement('i');
          dotsWrap.append(dot);
          wordSpans.push(dot);
        }
        badgeEl = text('span', line.intro ? 'Слова скоро начнутся' : 'Проигрыш', 'lCountBadge');
        numEl = text('span', '', 'lCountNum hidden');
        row.append(dotsWrap, badgeEl, numEl);
        const bar = text('div', '', 'lCountBar');
        fillEl = text('span', '', 'lCountFill');
        bar.append(fillEl);
        btn.append(row, bar);
      } else {
        for (const w of line.words) {
          const sp = document.createElement('span');
          sp.className = 'lWord';
          sp.textContent = w.text;
          btn.append(sp);
          wordSpans.push(sp);
        }
      }

      btn.onclick = () => {
        lyricsUserBrowseUntil = 0;
        lyricsSmoothTime = Math.max(0, line.time);
        const scroller = $('lyricsScroll');
        if (scroller) scroller.classList.remove('is-browsing');
        if (followBtn) followBtn.classList.add('hidden');
        seekToSeconds(Math.max(0, line.time - lyricsOffsetSec));
      };

      host.append(btn);
      lyricsLineEls.push({ el: btn, line, spans: wordSpans, badgeEl, numEl, fillEl, lastCountInt: null });
    });

    const scroller = $('lyricsScroll');
    if (scroller && typeof scroller.scrollTo === 'function') {
      scroller.scrollTop = 0;
    }
    lyricsSmoothTime = Math.max(0, displayElapsed + lyricsOffsetSec);
    updateKaraokeFrame(performance.now(), true);
    return;
  }

  // Plain (unsynced) lyrics fallback
  for (const row of st.plainLines) {
    if (!row) {
      host.append(text('div', '', 'lyricPlainGap'));
    } else {
      host.append(text('p', row, 'lyricPlainLine'));
    }
  }
  const scroller = $('lyricsScroll');
  if (scroller) scroller.scrollTop = 0;
}

function scrollActiveLyricIntoView(instant = false) {
  const scroller = $('lyricsScroll');
  const item = lyricsLineEls[lyricsActiveIndex];
  if (!scroller || !item || typeof scroller.scrollTo !== 'function') return;
  const viewH = scroller.clientHeight || 0;
  if (viewH < 80) return;
  const targetTop = Math.max(0, item.el.offsetTop - viewH * 0.37 + (item.el.offsetHeight || 0) * 0.5);
  lyricsProgrammaticScrollUntil = performance.now() + (instant ? 120 : 620);
  scroller.scrollTo({ top: targetTop, behavior: instant ? 'auto' : 'smooth' });
}

function updateKaraokeFrame(nowMs, forceSnap = false) {
  if (!lyricsOpen) return;

  const st = lyricsCurrentState;
  if (!st.found || !st.synced || !lyricsLineEls.length) return;

  const rawSyncTime = Math.max(0, displayElapsed + lyricsOffsetSec);
  if (forceSnap || !playing || rawSyncTime >= lyricsSmoothTime || (lyricsSmoothTime - rawSyncTime) > 1.2) {
    lyricsSmoothTime = rawSyncTime;
  }
  const syncTime = lyricsSmoothTime;
  const nextIdx = findActiveLyricIndex(st.lines, syncTime);

  const scroller = $('lyricsScroll');
  const followBtn = $('lyricsFollowBtn');
  if (lyricsUserBrowseUntil && nowMs >= lyricsUserBrowseUntil) {
    lyricsUserBrowseUntil = 0;
    if (scroller) scroller.classList.remove('is-browsing');
    if (followBtn) followBtn.classList.add('hidden');
    if (nextIdx >= 0) scrollActiveLyricIntoView(false);
  }

  if (nextIdx !== lyricsActiveIndex || forceSnap) {
    const prevIdx = lyricsActiveIndex;
    lyricsActiveIndex = nextIdx;

    if (prevIdx >= 0 && lyricsLineEls[prevIdx]) {
      const prev = lyricsLineEls[prevIdx];
      for (const sp of prev.spans) {
        sp.classList.remove('is-lit');
        sp.style?.removeProperty?.('--wp');
      }
      if (prev.numEl) {
        prev.numEl.classList.add('hidden');
        prev.numEl.classList.remove('is-pop');
      }
      prev.lastCountInt = null;
    }

    for (let i = 0; i < lyricsLineEls.length; i++) {
      const el = lyricsLineEls[i].el;
      const dist = nextIdx >= 0 ? i - nextIdx : i + 1;
      el.classList.toggle('is-active', i === nextIdx);
      el.classList.toggle('is-past', nextIdx >= 0 && i < nextIdx);
      el.classList.toggle('is-near', dist === 1 || dist === 2);
      el.classList.toggle('is-far', dist >= 3);
    }

    if (nextIdx >= 0 && (!lyricsUserBrowseUntil || forceSnap)) {
      scrollActiveLyricIntoView(forceSnap);
    }
  }

  // Smooth, continuous 120fps karaoke sweep (zero class-flip blinking!) + live intro/interlude countdown
  if (lyricsActiveIndex >= 0 && lyricsLineEls[lyricsActiveIndex]) {
    const active = lyricsLineEls[lyricsActiveIndex];
    const line = active.line;
    if (line.instrumental) {
      const span = Math.max(0.5, line.endTime - line.time);
      const frac = Math.max(0, Math.min(1, (syncTime - line.time) / span));
      const remaining = Math.max(0, line.endTime - syncTime);
      const secLeft = Math.max(1, Math.ceil(remaining));
      const finalCountdown = remaining <= 3.05;

      if (active.fillEl) {
        active.fillEl.style?.setProperty?.('--cp', (frac * 100).toFixed(1) + '%');
      }
      const litCount = finalCountdown
        ? Math.min(3, Math.max(1, 4 - Math.min(3, secLeft)))
        : Math.min(3, Math.floor(frac * 3) + 1);
      for (let d = 0; d < active.spans.length; d++) {
        active.spans[d].classList.toggle('is-lit', d < litCount);
      }

      if (active.badgeEl && active.numEl) {
        if (finalCountdown) {
          const beatNum = Math.min(3, secLeft);
          active.badgeEl.textContent = line.intro ? 'Слова через' : 'Приготовься';
          active.numEl.classList.remove('hidden');
          if (active.lastCountInt !== beatNum) {
            active.lastCountInt = beatNum;
            active.numEl.textContent = String(beatNum);
            active.numEl.classList.remove('is-pop');
            void active.numEl.offsetWidth;
            active.numEl.classList.add('is-pop');
          }
        } else {
          active.lastCountInt = null;
          active.numEl.classList.add('hidden');
          active.numEl.classList.remove('is-pop');
          active.badgeEl.textContent = (line.intro ? 'Слова через ' : 'Проигрыш · ') + secLeft + ' с';
        }
      }
    } else {
      for (let wi = 0; wi < line.words.length; wi++) {
        const w = line.words[wi];
        const sp = active.spans[wi];
        if (!sp) continue;
        const p = Math.max(0, Math.min(1, (syncTime - w.start) / Math.max(0.05, w.end - w.start)));
        const wp = (-14 + p * 128).toFixed(1) + '%';
        sp.style?.setProperty?.('--wp', wp);
      }
    }
  }
}

async function loadTrackLyrics(t, force = false) {
  if (!t || !t.key) {
    lyricsCurrentState = { key: '', status: 'idle', found: false, synced: false, lines: [], plainLines: [], provider: '' };
    updateLyricsButton();
    if (lyricsOpen) renderLyricsBody();
    return;
  }

  const reqToken = ++lyricsRequestToken;
  lyricsOffsetSec = 0;
  lyricsSmoothTime = 0;
  lyricsUserBrowseUntil = 0;

  if (!force && lyricsCache.has(t.key)) {
    lyricsCurrentState = lyricsCache.get(t.key);
    updateLyricsButton();
    if (lyricsOpen) renderLyricsBody();
    return;
  }

  lyricsCurrentState = { key: t.key, status: 'loading', found: false, synced: false, lines: [], plainLines: [], provider: '' };
  updateLyricsButton();
  if (lyricsOpen) renderLyricsBody();

  try {
    const res = await bridge('lyrics.fetch', {
      key: t.key,
      title: t.title,
      artist: t.artist || '',
      duration: Number(t.duration || duration || 0),
      source: t.source,
      localId: t.localId || '',
      force
    }, 9500).catch(() => null);

    if (reqToken !== lyricsRequestToken || current?.key !== t.key) return;

    let state;
    if (res && res.found) {
      const parsedLines = res.synced && res.lrc ? parseLrc(res.lrc, Number(t.duration || duration || 0)) : [];
      const plainRaw = String(res.plain || '').trim();
      const plainLines = plainRaw
        ? plainRaw.split(/\r?\n/).map(s => s.trim())
        : parsedLines.filter(l => !l.instrumental).map(l => l.text);
      const hasSynced = parsedLines.some(l => !l.instrumental);
      const hasPlain = plainLines.some(Boolean);
      state = {
        key: t.key,
        status: 'ready',
        found: hasSynced || hasPlain,
        synced: hasSynced,
        lines: hasSynced ? parsedLines : [],
        plainLines,
        provider: res.provider || ''
      };
    } else {
      state = { key: t.key, status: 'ready', found: false, synced: false, lines: [], plainLines: [], provider: '' };
    }

    if (lyricsCache.size >= 80) {
      const firstKey = lyricsCache.keys().next().value;
      if (firstKey !== undefined) lyricsCache.delete(firstKey);
    }
    lyricsCache.set(t.key, state);
    lyricsCurrentState = state;
    updateLyricsButton();
    if (lyricsOpen) renderLyricsBody();
  } catch {
    if (reqToken !== lyricsRequestToken || current?.key !== t.key) return;
    lyricsCurrentState = { key: t.key, status: 'ready', found: false, synced: false, lines: [], plainLines: [], provider: '' };
    updateLyricsButton();
    if (lyricsOpen) renderLyricsBody();
  }
}

function openLyricsStage() {
  if (!current) return;
  const stage = $('lyricsStage');
  if (!stage) return;
  setQueuePanel(false);
  lyricsOpen = true;
  document.body.classList.add('lyrics-open');
  stage.classList.remove('hidden');
  stage.setAttribute('aria-hidden', 'false');
  applyLyricsLayout(lyricsLayout);
  syncLyricsTrackHeader(current);
  renderLyricsBody();
  updateLyricsButton();
  requestAnimationFrame(() => stage.classList.add('open'));
}

function closeLyricsStage() {
  const stage = $('lyricsStage');
  lyricsOpen = false;
  document.body.classList.remove('lyrics-open');
  updateLyricsButton();
  if (!stage) return;
  stage.classList.remove('open');
  stage.setAttribute('aria-hidden', 'true');
  stage.classList.add('hidden');
}

function toggleLyricsStage() {
  if (lyricsOpen) {
    closeLyricsStage();
  } else if (current && lyricsCurrentState.key === current.key && lyricsCurrentState.found) {
    openLyricsStage();
  }
}

function timing(p, d, snap = false) {
  const nextD = Number.isFinite(d) && d > 0 ? d : 0;
  const nextP = Number.isFinite(p) ? Math.max(0, nextD ? Math.min(nextD, p) : p) : 0;
  const changedPos = Math.abs(nextP - elapsed) > 0.001;
  const jumpedBack = nextP + 1 < elapsed;
  elapsed = nextP;
  duration = nextD;

  // Avoid resetting interpolation anchor when integer-second telemetry (e.g. Yandex Music) repeats the same whole second
  if (snap || !playing || changedPos) {
    elapsedAnchor = elapsed;
    elapsedAnchorTs = performance.now();
  }

  if (snap || !playing || jumpedBack || duration === 0 || (changedPos && Math.abs(elapsed - displayElapsed) > 2.2)) {
    displayElapsed = elapsed;
  }

  const wrap = $('waveWrap');
  wrap.classList.toggle('disabled', !duration);
  wrap.setAttribute('aria-disabled', String(!duration));
  if (!editingSeek) {
    const ratio = duration ? Math.min(1, displayElapsed / duration) : 0;
    wrap.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
    const secInt = Math.floor(displayElapsed);
    if (snap || secInt !== lastElapsedSecText) {
      lastElapsedSecText = secInt;
      $('elapsed').textContent = format(displayElapsed);
    }
  }
  $('duration').textContent = format(duration);
}

function transport(on) {
  const next = Boolean(on);
  const changed = playing !== next;
  playing = next;
  document.body.classList.toggle('is-playing', playing);
  $('play').textContent = playing ? 'Ⅱ' : '▶';
  $('play').setAttribute('aria-label', playing ? 'Пауза' : 'Воспроизвести');
  const coverPlay = document.querySelector('.lyricsCoverPlay');
  if (coverPlay) coverPlay.textContent = playing ? 'Ⅱ' : '▶';

  if (playing) {
    if (current && recordedGeneration !== generation) {
      recordedGeneration = generation;
      recentlyPlayed = [current, ...recentlyPlayed.filter(t => t.key !== current.key)].slice(0, 24);
      bridge('state.recordPlay', { track: current }).catch(() => {});
    }
    if (changed) {
      playingStartedTs = performance.now();
      elapsedAnchor = elapsed;
      elapsedAnchorTs = playingStartedTs;
    }
    if (current?.source === 'local') {
      ensureLocalWebAudio();
    } else {
      startCoreAudioTapIfNeeded(changed);
    }
  } else {
    if (changed) scheduleCoreAudioTapStop();
  }

  updateLiveIndicators();
  if (changed) {
    pushNowPlaying(true);
    if (filter === 'home') drawHome();
  }
}

// MARK: - Embedded Widgets (SoundCloud Widget + Spotify Official IFrame API)

const scWidgetOrigin = 'https://w.soundcloud.com';
let scWidget = null;
let scWidgetPosition = 0;
let scWidgetDuration = 0;
let scWidgetTrack = null;
let scWidgetReady = false;
let scForceZero = false;

let spotifyIFrameAPI = null;
let spController = null;
let spActive = false;
let spHasMediaVolume = false;
let spFinishedFired = false;
let spPendingTrack = null;
let spWidgetReady = false;
let spWidgetTimeout = null;
let spForceZero = false;

function markWidgetPreview(track, seconds) {
  const expected = Number(track.duration) || 0;
  const short = seconds > 0 && seconds <= 31;
  const previewDuration = short && (expected > seconds + 4 ||
    (!expected && track.source === 'sp' && seconds >= 28));
  if (!previewDuration && track.playbackAccess !== 'preview') return false;
  $('widgetTitle').textContent = names[track.source] + ' · Фрагмент' +
    (short ? ' ' + format(seconds) : '') + ' · ' + track.title;
  return true;
}

function finishWidgetTrack(track, seconds) {
  if (track && markWidgetPreview(track, seconds)) {
    finishedGeneration = generation;
    transport(false);
    report(names[track.source] + ' в виджете проиграл фрагмент. Полную версию можно проверить через «Окно сервиса».');
    return;
  }
  handleTrackFinished();
}

function reopenFromWidget(track, tag) {
  if (tag !== generation) return;
  if (fullAttemptGeneration === tag) {
    report(names[track.source] + ' не запустил этот трек автоматически. Проверь доступность через «Окно сервиса».');
    return;
  }
  closeWidgets();
  report('Открываю полный плеер ' + names[track.source] + '…');
  playInEmbeddedService(track, tag);
}

window.onSpotifyIframeApiReady = IFrameAPI => {
  spotifyIFrameAPI = IFrameAPI;
  if (spPendingTrack && current?.key === spPendingTrack.key) {
    const t = spPendingTrack;
    spPendingTrack = null;
    startSpotifyWidget(t);
  }
};

function scWidgetCommand(method, value = null) {
  scWidget?.contentWindow?.postMessage(JSON.stringify({ method, value }), scWidgetOrigin);
}

function applyWidgetCompactUI() {
  $('widgetWrap').classList.toggle('compact', widgetCompact);
  $('widgetToggle').textContent = widgetCompact ? 'Показать' : 'Свернуть';
}

function closeWidgets() {
  scWidget = null;
  scWidgetReady = false;
  scWidgetTrack = null;
  scWidgetPosition = 0;
  scWidgetDuration = 0;

  spActive = false;
  spWidgetReady = false;
  clearTimeout(spWidgetTimeout);
  spWidgetTimeout = null;
  spHasMediaVolume = false;
  updateVolumeUI();
  spPendingTrack = null;
  spFinishedFired = false;
  if (spController) {
    try { spController.pause(); } catch {}
    try { spController.destroy(); } catch {}
    spController = null;
  }

  $('widgetSlot').replaceChildren();
  $('widgetWrap').classList.add('hidden');
  $('widgetWrap').classList.remove('spotify');
}

function startSoundCloudWidget(track) {
  const tag = generation;
  const frame = document.createElement('iframe');
  frame.allow = 'autoplay';
  frame.title = 'SoundCloud · ' + track.title;
  const url = new URL('/player/', scWidgetOrigin);
  url.search = new URLSearchParams({
    url: track.url,
    auto_play: 'true',
    show_artwork: 'true',
    show_comments: 'false',
    show_user: 'true',
    show_reposts: 'false',
    color: '#d4fc9b'
  }).toString();
  frame.src = url.href;
  scWidget = frame;
  scWidgetTrack = track;
  scForceZero = alwaysStartZero;
  $('widgetWrap').classList.remove('spotify');
  $('widgetTitle').textContent = 'SoundCloud · ' + track.title;
  markWidgetPreview(track, 0);
  $('widgetSlot').replaceChildren(frame);
  $('widgetWrap').classList.remove('hidden');
  applyWidgetCompactUI();

  setTimeout(() => {
    if (scWidget !== frame || tag !== generation || confirmed) return;
    if (!scWidgetReady) {
      reopenFromWidget(track, tag);
    } else {
      report('Если трек не стартанул автоматически, нажми Play в виджете SoundCloud или «Окно сервиса».');
    }
  }, 8000);
}

function startSpotifyWidget(track) {
  const tid = track.trackId || (track.url.match(/\/track\/([A-Za-z0-9]+)/) || [])[1] || '';
  const uri = track.uri || (tid ? 'spotify:track:' + tid : '');
  if (!uri) {
    report('Некорректная ссылка трека Spotify.');
    return;
  }

  spActive = true;
  spWidgetReady = false;
  updateVolumeUI();
  spFinishedFired = false;
  spForceZero = alwaysStartZero;
  $('widgetWrap').classList.add('spotify');
  $('widgetTitle').textContent = 'Spotify · ' + track.title;
  const mount = document.createElement('div');
  mount.id = 'spEmbedHost';
  $('widgetSlot').replaceChildren(mount);
  $('widgetWrap').classList.remove('hidden');
  applyWidgetCompactUI();

  const tag = generation;
  clearTimeout(spWidgetTimeout);
  spWidgetTimeout = setTimeout(() => {
    if (tag === generation && spActive && !spWidgetReady && !confirmed) {
      reopenFromWidget(track, tag);
    }
  }, 8000);

  if (!spotifyIFrameAPI) {
    spPendingTrack = track;
    if (!$('spotifyAPI')) {
      const script = document.createElement('script');
      script.id = 'spotifyAPI';
      script.src = 'https://open.spotify.com/embed/iframe-api/v1';
      script.onerror = () => script.remove();
      document.head.append(script);
    }
    report('Загружаю плеер Spotify…');
    return;
  }

  spotifyIFrameAPI.createController(
    mount,
    { uri, width: '100%', height: 152, theme: '0' },
    controller => {
      if (tag !== generation || !spActive) {
        try { controller.destroy(); } catch {}
        return;
      }
      spController = controller;
      controller.addListener('ready', () => {
        if (tag !== generation || !spActive) return;
        spWidgetReady = true;
        try { controller.play(); } catch {}
      });
      controller.addListener('playback_update', e => {
        if (tag !== generation || !spActive || finishedGeneration === tag) return;
        const d = e?.data;
        if (typeof d?.isPaused !== 'boolean') return;
        const durSec = Number(d.duration) / 1000;
        const posSec = Number(d.position) / 1000;
        const isPlaying = !d.isPaused && !d.isBuffering;
        if (isPlaying && !confirmed) {
          confirmed = true;
          report('');
          if (spForceZero && posSec > 1.2) {
            spForceZero = false;
            try { controller.seek(0); } catch {}
          } else {
            spForceZero = false;
          }
        }
        transport(isPlaying);
        timing(Number.isFinite(posSec) ? posSec : elapsed, durSec > 0 ? durSec : duration);
        markWidgetPreview(track, durSec);
        pushNowPlaying(false);

        if (confirmed && durSec > 1 && posSec >= durSec - 0.3 && !spFinishedFired) {
          spFinishedFired = true;
          transport(false);
          finishWidgetTrack(track, durSec);
        }
      });
    }
  );
}

window.addEventListener('message', event => {
  if (spActive && event.origin === providers.sp.origin &&
      event.source === $('widgetSlot').querySelector('iframe')?.contentWindow &&
      ['init', 'ready'].includes(event.data?.resonanceVolume)) {
    if (event.data.resonanceVolume === 'ready') spHasMediaVolume = true;
    updateVolumeUI();
    event.source.postMessage({ resonanceVolume: effectiveVolume() }, providers.sp.origin);
    return;
  }
  if (!scWidget || event.origin !== scWidgetOrigin || event.source !== scWidget.contentWindow || finishedGeneration === generation) return;
  let m;
  try {
    m = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
  } catch {
    return;
  }
  if (!m) return;

  switch (m.method) {
    case 'ready':
      scWidgetReady = true;
      for (const name of ['play', 'pause', 'playProgress', 'finish', 'error', 'seek']) {
        scWidgetCommand('addEventListener', name);
      }
      scWidgetCommand('setVolume', Math.round(effectiveVolume() * 100));
      scWidgetCommand('getDuration');
      scWidgetCommand('getCurrentSound');
      if (alwaysStartZero) scWidgetCommand('seekTo', 0);
      scWidgetCommand('play');
      break;
    case 'getCurrentSound': {
      const art = m.value?.artwork_url?.replace(/-large\./, '-t500x500.');
      const wf = m.value?.waveform_url;
      let changed = false;
      if (art && current && current.source === 'sc' && !current.art) {
        current.art = art;
        changed = true;
      }
      if (wf && current && current.source === 'sc' && !current.waveformUrl) {
        current.waveformUrl = wf;
        loadTrackWaveform(current);
      }
      if (changed) paintCurrent(current);
      break;
    }
    case 'play':
      transport(true);
      confirmed = true;
      report('');
      scWidgetCommand('getDuration');
      break;
    case 'pause':
      transport(false);
      break;
    case 'playProgress':
    case 'seek':
      if (Number.isFinite(m.value?.currentPosition)) {
        scWidgetPosition = m.value.currentPosition / 1000;
      }
      if (m.method === 'playProgress' && !confirmed) {
        transport(true);
        confirmed = true;
        report('');
        if (scForceZero && scWidgetPosition > 1.2) {
          scForceZero = false;
          scWidgetCommand('seekTo', 0);
          scWidgetPosition = 0;
        } else {
          scForceZero = false;
        }
      }
      if (!scWidgetDuration && m.value?.relativePosition > 0) {
        scWidgetDuration = scWidgetPosition / m.value.relativePosition;
      }
      timing(scWidgetPosition, scWidgetDuration || duration);
      pushNowPlaying(false);
      break;
    case 'isPaused':
      if (confirmed && typeof m.value === 'boolean') transport(!m.value);
      break;
    case 'getDuration':
      if (Number(m.value) > 0) scWidgetDuration = Number(m.value) / 1000;
      timing(scWidgetPosition, scWidgetDuration || duration);
      if (scWidgetTrack) markWidgetPreview(scWidgetTrack, scWidgetDuration);
      break;
    case 'finish':
      transport(false);
      finishWidgetTrack(scWidgetTrack, scWidgetPosition || scWidgetDuration);
      break;
    case 'error':
      transport(false);
      if (scWidgetTrack && current?.key === scWidgetTrack.key) {
        reopenFromWidget(scWidgetTrack, generation);
      } else {
        report('SoundCloud не смог воспроизвести этот трек в виджете.');
      }
      break;
  }
});

// MARK: - Playback Engine

const normalizedPlaybackTitle = value => String(value || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

function matchesServiceTrack(track, state) {
  if (state.activeKey) return track.key === track.source + ':' + state.activeKey;
  if (track.source === 'ya') return true;
  if (state.title) return normalizedPlaybackTitle(track.title) === normalizedPlaybackTitle(state.title);
  return track.source !== 'sp';
}

let yaRecoveryGeneration = null;
let yaRecoveryCount = 0;
let yaStalledMirrorSince = 0;
let yaPrewarmed = false;

function upcomingYandexQueue(currentTrack) {
  if (!autoAdvance || repeatMode === 'one' || currentTrack?.source !== 'ya') return [];
  const upcoming = [];
  for (let i = queuePosition + 1; i < queue.length && upcoming.length < 4; i++) {
    const next = queue[i];
    if (!next || next.source !== 'ya') break;
    if (next.key !== currentTrack.key) upcoming.push(next);
  }
  if (!upcoming.length && repeatMode === 'all' && queue.length > 1 && queue[0]?.source === 'ya' && queue[0].key !== currentTrack.key) {
    upcoming.push(queue[0]);
  }
  return upcoming;
}

function prewarmYandex() {
  if (yaPrewarmed || generation > 0 || activePlaybackService || startingEmbedGeneration !== null) return;
  if (!['ready', 'partial'].includes(states.ya) || !(collection.ya || []).length) return;
  yaPrewarmed = true;
  bridge('service.navigate', {
    service: 'ya',
    role: 'playback',
    url: 'https://music.yandex.ru/collection'
  }, 10000).catch(() => {});
}

async function confirmEmbeddedNow(t, tag, n, freshTrack = false) {
  confirmed = true;
  if (n.title) confirmedServiceTitle = n.title;
  const stillLoading = t.source === 'ya' && (n.sonataStatus === 'loadingMediaSource' || n.sonataStatus === 'buffering');
  yaConfirmedAt = Date.now();
  yaForceZeroUntil = alwaysStartZero && (freshTrack || stillLoading || (n.position || 0) <= 1.2)
    ? yaConfirmedAt + (stillLoading ? 6000 : 2500)
    : 0;
  let startPos = (freshTrack || stillLoading) ? 0 : (n.position || 0);
  // Yandex may restore a previous position. Never seek while Sonata is still loading or on the very first transition frame.
  if (t.source === 'ya' && alwaysStartZero && !freshTrack && !stillLoading && startPos > 1.2) {
    const seek = await bridge('service.call', {
      service: t.source,
      role: 'playback',
      msg: { op: 'seek', value: 0 }
    }, 3000).catch(() => null);
    if (seek?.ok) startPos = 0;
  }
  if (tag !== generation) return;
  transport(true);
  timing(startPos, n.duration || duration, true);
  report('');
  pushNowPlaying(true);
}

async function playInEmbeddedService(t, tag, widgetFallback = false) {
  fullAttemptGeneration = tag;
  startingEmbedGeneration = tag;
  activePlaybackService = t.source;
  confirmedServiceTitle = '';
  yaRecoveryGeneration = tag;
  yaRecoveryCount = 0;
  yaStalledMirrorSince = 0;
  try {
    let r = null;

    // Fast path for Yandex Music: switch tracks directly inside the already-warm Sonata MAIN player (zero full page reload!)
    if (t.source === 'ya') {
      const direct = await bridge('service.call', {
        service: 'ya',
        role: 'playback',
        msg: {
          op: 'yaPlay',
          track: t,
          upcoming: upcomingYandexQueue(t),
          alwaysStartZero,
          volume,
          muted,
          generation: tag
        }
      }, 6000).catch(() => null);
      if (tag !== generation) return;
      if (direct?.login === 'login') {
        report('Чтобы слушать треки Яндекс Музыки целиком, войди в аккаунт во встроенном окне.');
        openServiceInApp('ya', 'login');
        return;
      }
      if (direct?.ok) {
        r = direct;
      }
    }

    if (!r) {
      await bridge('service.navigate', { service: t.source, role: 'playback', url: t.url });
      if (tag !== generation) return;

      const probeInfo = await waitProviderReady(t.source, 'playback', 'play', tag);
      if (tag !== generation || !probeInfo) return;

      if (probeInfo?.login === 'login' && t.source === 'ya') {
        report('Чтобы слушать треки Яндекс Музыки целиком, войди в аккаунт во встроенном окне.');
        openServiceInApp('ya', 'login');
        return;
      }

      if (t.source === 'ya' && probeInfo?.sonataReady) {
        const directAfterNav = await bridge('service.call', {
          service: 'ya',
          role: 'playback',
          msg: {
            op: 'yaPlay',
            track: t,
            upcoming: upcomingYandexQueue(t),
            alwaysStartZero,
            volume,
            muted,
            generation: tag
          }
        }, 6000).catch(() => null);
        if (tag !== generation) return;
        if (directAfterNav?.ok) r = directAfterNav;
      }

      if (!r) {
        await bridge('service.call', {
          service: t.source,
          role: 'playback',
          msg: { op: 'volume', value: volume, muted }
        }).catch(() => {});

        if (tag !== generation) return;
        r = await bridge('service.call', {
          service: t.source,
          role: 'playback',
          msg: { op: 'play', track: t, generation: tag }
        }, 14000);
        if (tag !== generation) return;
        if (r?.unavailable) {
          report(names[t.source] + ' пометил полный трек как недоступный.');
          return;
        }
      }
    }

    if (r?.state?.playing && matchesServiceTrack(t, r.state)) {
      await confirmEmbeddedNow(t, tag, r.state, Boolean(r.freshTrack));
      return;
    }

    const deadline = performance.now() + 5500;
    for (let i = 0; i < 20 && performance.now() < deadline; i++) {
      await sleep(220);
      if (tag !== generation) return;
      const n = await bridge('service.call', { service: t.source, role: 'playback', msg: { op: 'now' } }, 1800);
      if (tag !== generation) return;
      if (n?.playing && matchesServiceTrack(t, n)) {
        await confirmEmbeddedNow(t, tag, n);
        return;
      }
    }

    report(
      r?.ok
        ? 'Нажми «Окно сервиса» внизу справа, если сервис просит подтвердить вход или нажать Play.'
        : 'Не удалось автоматически запустить трек — нажми «Окно сервиса» для проверки.'
    );
  } catch (err) {
    if (tag === generation) {
      report('Ошибка запуска в ' + names[t.source] + ': ' + err.message);
    }
  } finally {
    if (startingEmbedGeneration === tag) startingEmbedGeneration = null;
    if (tag === generation && !confirmed && widgetFallback) {
      activePlaybackService = null;
      await bridge('service.pauseOthers', { except: null }, 2000).catch(() => {});
      if (tag !== generation) return;
      if (t.source === 'sc') startSoundCloudWidget(t);
      if (t.source === 'sp') startSpotifyWidget(t);
    }
  }
}

async function playback(t, tag) {
  confirmed = false;
  pendingPlaybackGeneration = tag;
  activePlaybackService = null;
  pendingServiceSeek = null;
  clearTimeout(localPauseTimer);
  localPauseTimer = null;
  closeWidgets();
  const audio = $('audio');
  audio.pause();
  audio.removeAttribute('src');
  audio.load();

  confirmedServiceTitle = '';
  resetTrackVisualization();
  transport(false);
  timing(0, 0);

  current = t;
  paintCurrent(t);
  try {
    // Keep warm Yandex playback WebView alive when switching between Yandex tracks so audio transitions seamlessly
    const pauseExcept = t.source === 'ya' ? 'ya' : null;
    await Promise.all([saveSession(), bridge('service.pauseOthers', { except: pauseExcept }, 5000).catch(() => {})]);
    if (tag !== generation) return;
  } finally {
    if (pendingPlaybackGeneration === tag) pendingPlaybackGeneration = null;
  }

  if (t.source === 'sc' || t.source === 'sp') {
    report('Открываю полный плеер ' + names[t.source] + '…');
    await playInEmbeddedService(t, tag, true);
    return;
  }

  if (t.source === 'local') {
    try {
      ensureLocalWebAudio();
      audio.src = t.url;
      audio.currentTime = 0;
      audio.volume = volume;
      audio.muted = muted;
      if (localGainNode && localAudioCtx) {
        const nowT = localAudioCtx.currentTime;
        localGainNode.gain.cancelScheduledValues(nowT);
        if (smoothFade) {
          localGainNode.gain.setValueAtTime(0.001, nowT);
          localGainNode.gain.linearRampToValueAtTime(1.0, nowT + 0.18);
        } else {
          localGainNode.gain.setValueAtTime(1.0, nowT);
        }
      }
      await audio.play();
      if (tag !== generation) return;
      confirmed = true;
      transport(true);
      report('');
      pushNowPlaying(true);
    } catch {
      if (tag !== generation) return;
      report('Не удалось воспроизвести локальный файл. Проверь, что файл не был перемещён.');
    }
    return;
  }

  report('Запускаю в ' + names[t.source] + '…');
  await playInEmbeddedService(t, tag);
}

function choose(t, order, index = -1) {
  if (!safeTrack(t)) return;
  const selectingNewQueue = order !== queue;
  queue = order.slice();
  queuePosition = queue[index]?.key === t.key ? index : queue.findIndex(x => x.key === t.key);
  if (queuePosition < 0) {
    queue.unshift(t);
    queuePosition = 0;
  }
  if (selectingNewQueue) {
    queueLimit = QUEUE_PAGE_SIZE;
    if (shuffle) {
      queue.splice(queuePosition, 1);
      queue = [t, ...shuffleTracks(queue)];
      queuePosition = 0;
    }
  }
  const tag = ++generation;
  // Launch immediately without waiting behind a slow/stalled previous track's navigation!
  return playback(t, tag).catch(error => {
    if (tag === generation) report('Не удалось запустить трек · ' + error.message);
  });
}

function handleTrackFinished() {
  if (!current || finishedGeneration === generation) return;
  finishedGeneration = generation;
  if (scWidget) scWidgetCommand('pause');
  if (spActive) {
    try { spController?.pause(); } catch {}
  }
  const nextIdx = queuePosition + 1 < queue.length ? queuePosition + 1 : (repeatMode === 'all' ? 0 : -1);
  const nextTrack = nextIdx >= 0 ? queue[nextIdx] : null;
  const seamlessYandexNext = activePlaybackService === 'ya' && repeatMode !== 'one' && autoAdvance && nextTrack?.source === 'ya';
  const service = activePlaybackService;
  if (service) {
    activePlaybackService = null;
    if (!seamlessYandexNext) {
      bridge('service.pauseOthers', { except: null }).catch(() => {});
    }
  }
  confirmed = false;
  transport(false);
  if (repeatMode === 'one') {
    choose(current, queue.length ? queue : [current], queuePosition >= 0 ? queuePosition : 0);
    return;
  }
  if (autoAdvance) step(1, true);
}

function step(delta, fromAutoEnd = false) {
  if (!queue.length) return;

  let i = queuePosition + delta;
  if (i >= queue.length) {
    if (repeatMode === 'all' || !fromAutoEnd) i = 0;
    else return;
  } else if (i < 0) {
    i = repeatMode === 'all' ? queue.length - 1 : 0;
  }

  const t = queue[i];
  if (t && (!fromAutoEnd || i !== queuePosition || repeatMode === 'all')) choose(t, queue, i);
}

async function togglePlayPause() {
  if (!current) {
    const items = queue.length ? queue : filter === 'home'
      ? (buildNewTracksFeed('all').length ? buildNewTracksFeed('all') : buildDiscoverFeed())
      : (visible().length ? visible() : discoverForCurrentTab());
    const next = queue.length ? Math.max(0, Math.min(queuePosition + 1, queue.length - 1)) : 0;
    if (items[next]) choose(items[next], items, next);
    return;
  }
  if (pendingPlaybackGeneration === generation) {
    generation++;
    pendingPlaybackGeneration = null;
    report('');
    return;
  }
  if (finishedGeneration === generation) {
    choose(current, queue.length ? queue : [current], queuePosition);
    return;
  }
  if (scWidget) {
    if (!scWidgetReady) { closeWidgets(); report(''); return; }
    scWidgetCommand(playing ? 'pause' : 'play');
    return;
  }
  if (spActive) {
    if (!spWidgetReady) { closeWidgets(); report(''); return; }
    try { spController?.togglePlay(); } catch { report('Плеер Spotify не ответил.'); }
    return;
  }
  if (current.source === 'local') {
    const audio = $('audio');
    if (!audio.src) {
      choose(current, queue.length ? queue : [current], queuePosition);
      return;
    }
    ensureLocalWebAudio();
    if (localPauseTimer !== null) {
      clearTimeout(localPauseTimer);
      localPauseTimer = null;
      localGainNode.gain.cancelScheduledValues(localAudioCtx.currentTime);
      localGainNode.gain.setTargetAtTime(1, localAudioCtx.currentTime, 0.02);
      return;
    }
    if (audio.paused) {
      if (localGainNode && localAudioCtx) {
        const nowT = localAudioCtx.currentTime;
        localGainNode.gain.cancelScheduledValues(nowT);
        if (smoothFade) {
          localGainNode.gain.setValueAtTime(0.001, nowT);
          localGainNode.gain.linearRampToValueAtTime(1.0, nowT + 0.16);
        } else {
          localGainNode.gain.setValueAtTime(1.0, nowT);
        }
      }
      const tag = generation;
      await audio.play().catch(() => {
        if (tag === generation) report('Не удалось продолжить воспроизведение файла.');
      });
    } else if (smoothFade && localGainNode && localAudioCtx) {
      const nowT = localAudioCtx.currentTime;
      localGainNode.gain.cancelScheduledValues(nowT);
      localGainNode.gain.setValueAtTime(localGainNode.gain.value, nowT);
      localGainNode.gain.linearRampToValueAtTime(0.001, nowT + 0.15);
      localPauseTimer = setTimeout(() => {
        localPauseTimer = null;
        audio.pause();
        if (localGainNode && localAudioCtx) {
          localGainNode.gain.setValueAtTime(1.0, localAudioCtx.currentTime);
        }
      }, 155);
    } else {
      audio.pause();
    }
    return;
  }
  if (activePlaybackService === current.source) {
    if (startingEmbedGeneration === generation && !confirmed) {
      generation++;
      startingEmbedGeneration = null;
      activePlaybackService = null;
      bridge('service.pauseOthers', { except: null }).catch(() => {});
      transport(false);
      report('');
      return;
    }
    if (!confirmed) {
      choose(current, queue.length ? queue : [current], queuePosition);
      return;
    }
    const tag = generation;
    try {
      const r = await bridge('service.call', {
        service: activePlaybackService,
        role: 'playback',
        msg: { op: 'toggle' }
      });
      if (tag !== generation) return;
      if (!r?.ok) report('Нажми «Окно сервиса», чтобы управлять плеером.');
      await poll();
    } catch {
      if (tag === generation) report('Плеер сервиса не ответил. Нажми «Окно сервиса» или выбери трек снова.');
    }
  } else {
    choose(current, queue.length ? queue : [current], queuePosition);
  }
}

async function seekToSeconds(value) {
  yaForceZeroUntil = 0;
  scForceZero = false;
  spForceZero = false;
  const tag = generation;
  const revision = ++seekRevision;
  let moved = false;
  if (!duration || !Number.isFinite(value)) return;
  const sec = Math.min(duration, Math.max(0, value));
  try {
    if (scWidget) {
      scWidgetCommand('seekTo', Math.round(sec * 1000));
      moved = true;
    } else if (spActive && spController) {
      spController.seek(Math.round(sec));
      moved = true;
    } else if (current?.source === 'local' && $('audio').src) {
      $('audio').currentTime = sec;
      moved = true;
    } else if (activePlaybackService && startingEmbedGeneration !== tag) {
      pendingServiceSeek = revision;
      const result = await bridge('service.call', {
        service: activePlaybackService,
        role: 'playback',
        msg: { op: 'seek', value: sec }
      }, 5000);
      moved = result?.ok === true;
    }
  } catch {
    moved = false;
  } finally {
    if (pendingServiceSeek === revision) pendingServiceSeek = null;
  }
  if (tag !== generation || revision !== seekRevision) return;
  if (!moved) {
    $('elapsed').textContent = format(displayElapsed);
    return;
  }
  timing(sec, duration, true);
  lyricsSmoothTime = Math.max(0, sec + lyricsOffsetSec);
  if (lyricsOpen) updateKaraokeFrame(performance.now(), true);
  pushNowPlaying(true);
}

async function poll() {
  if (scWidget) {
    if (scWidgetReady) scWidgetCommand('isPaused');
    return;
  }
  if (spActive) return;
  const svc = activePlaybackService;
  const g = generation;
  if (!svc || current?.source !== svc || startingEmbedGeneration === g || pollingGeneration === g || pendingServiceSeek !== null) return;
  const revision = seekRevision;
  pollingGeneration = g;

  try {
    const n = await bridge('service.call', { service: svc, role: 'playback', msg: { op: 'now' } }, 5000);
    if (svc !== activePlaybackService || g !== generation || revision !== seekRevision || !n || n.error) return;

    if (!confirmed && !matchesServiceTrack(current, n)) return;
    if (confirmed && !confirmedServiceTitle && n.title) {
      confirmedServiceTitle = n.title;
    }

    if (confirmed && svc === 'ya' && n.sonataStatus === 'mediaElementError') {
      if (yaRecoveryGeneration !== g) {
        yaRecoveryGeneration = g;
        yaRecoveryCount = 0;
        yaStalledMirrorSince = 0;
      }
      if (yaRecoveryCount < 2) {
        yaRecoveryCount++;
        bridge('service.call', { service: 'ya', role: 'playback', msg: { op: 'yaRecover', failoverMirror: true } }, 3000).catch(() => {});
      }
      return;
    }

    if (confirmed && svc === 'ya' && n.stalledMirror) {
      if (yaRecoveryGeneration !== g) {
        yaRecoveryGeneration = g;
        yaRecoveryCount = 0;
        yaStalledMirrorSince = 0;
      }
      const nowMs = Date.now();
      if (!yaStalledMirrorSince) yaStalledMirrorSince = nowMs;
      else if (nowMs - yaStalledMirrorSince >= 2600 && yaRecoveryCount < 2) {
        yaRecoveryCount++;
        yaStalledMirrorSince = 0;
        bridge('service.call', { service: 'ya', role: 'playback', msg: { op: 'yaRecover', failoverMirror: true } }, 3000).catch(() => {});
        return;
      }
    } else if (svc === 'ya') {
      yaStalledMirrorSince = 0;
    }

    if (
      confirmed &&
      svc === 'ya' &&
      n.activeKey &&
      current.key !== 'ya:' + n.activeKey &&
      (elapsed >= 6 || (duration > 0 && elapsed >= duration - 4))
    ) {
      confirmed = false;
      handleTrackFinished();
      return;
    }

    if (
      confirmed &&
      confirmedServiceTitle &&
      n.title &&
      elapsed >= 10 &&
      n.position < 8 &&
      normalizedPlaybackTitle(n.title) !== normalizedPlaybackTitle(confirmedServiceTitle) &&
      normalizedPlaybackTitle(n.title) !== normalizedPlaybackTitle(current.title) &&
      (svc === 'ya' || elapsed >= duration - 3)
    ) {
      confirmed = false;
      handleTrackFinished();
      return;
    }

    if (confirmed && svc !== 'ya' && (n.activeKey || n.title) && !matchesServiceTrack(current, n)) {
      confirmed = false;
      transport(false);
      bridge('service.pauseOthers', { except: null }).catch(() => {});
      report(names[svc] + ' переключил воспроизведение на другой трек. Проверь выбранный трек через «Окно сервиса».');
      return;
    }

    if (confirmed && svc === 'sp' && !n.duration) {
      confirmed = false;
      transport(false);
      report('Spotify остановил воспроизведение. Нажми Play для повтора или проверь трек через «Окно сервиса».');
      return;
    }

    // Do not overwrite loading state with stale paused telemetry before playback is confirmed
    if (n.ended && confirmed) { handleTrackFinished(); return; }
    if (!confirmed && !n.playing) return;

    // If Yandex Music asynchronously restored a cloud resume position far ahead of normal playback from 0:00, snap to 0:00 once
    const yaActuallyPlaying = !n.sonataStatus || n.sonataStatus === 'playing';
    if (alwaysStartZero && svc === 'ya' && n.playing && yaActuallyPlaying && yaForceZeroUntil > Date.now()) {
      const maxNormalPos = Math.max(0, (Date.now() - yaConfirmedAt) / 1000) + 2.5;
      if (n.position > maxNormalPos) {
        yaForceZeroUntil = 0;
        const seek = await bridge('service.call', { service: svc, role: 'playback', msg: { op: 'seek', value: 0 } }, 3000).catch(() => null);
        if (g !== generation || svc !== activePlaybackService || revision !== seekRevision) return;
        if (seek?.ok) n.position = 0;
      } else if (n.position >= 0.4) {
        yaForceZeroUntil = 0;
      }
    }

    const yaBufferingStart = svc === 'ya' && (n.sonataStatus === 'loadingMediaSource' || n.sonataStatus === 'buffering') && n.position <= 0.12;
    const reportPos = yaBufferingStart ? 0 : n.position;
    transport(n.playing);
    timing(reportPos, n.duration || duration, yaBufferingStart);

    if (n.playing && !confirmed) {
      confirmed = true;
      if (n.title) confirmedServiceTitle = n.title;
      report('');
    }
    pushNowPlaying(false);
  } catch {} finally {
    if (pollingGeneration === g) pollingGeneration = null;
  }
}

// MARK: - Local Files Picker

async function pickLocalFiles() {
  if (localPickerOpen) return;
  localPickerOpen = true;
  try {
    const res = await bridge('local.pick', {}, 0);
    const added = Array.isArray(res?.tracks) ? res.tracks : [];
    if (!added.length) {
      if (!res?.cancelled) report('В выбранных файлах и папках нет аудио поддерживаемых форматов.');
      return;
    }
    const byKey = new Map(local.map(t => [t.key, t]));
    const newTracks = [];
    for (const t of added) {
      if (byKey.has(t.key)) byKey.set(t.key, t);
      else newTracks.unshift(t);
    }
    local = [...newTracks, ...byKey.values()];
    if (current?.source === 'local' && added.some(t => t.key === current.key)) {
      waveformRequest = '';
      loadTrackWaveform(current);
    }
    newTrackKeys = [...new Set([...newTracks.map(t => t.key), ...newTrackKeys])].slice(0, 60);
    document.querySelector('[data-source="local"]')?.click();
    report('Добавлено локальных треков · ' + newTracks.length);
  } catch (err) {
    report('Не удалось добавить файлы: ' + err.message);
  } finally {
    localPickerOpen = false;
  }
}

// MARK: - Interactive Waveform Scrubber Events

const waveWrap = $('waveWrap');
const waveTip = $('waveTip');

function ratioFromPointer(e) {
  const rect = waveWrap.getBoundingClientRect();
  return Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
}

function updateWaveTip(ratio) {
  if (!duration || ratio < 0) {
    waveTip.classList.add('hidden');
    return;
  }
  waveTip.textContent = format(duration * ratio);
  waveTip.style.left = (ratio * 100).toFixed(2) + '%';
  waveTip.classList.remove('hidden');
}

waveWrap.addEventListener('pointermove', e => {
  if (!duration) return;
  const r = ratioFromPointer(e);
  waveHoverRatio = r;
  updateWaveTip(r);
  if (editingSeek) {
    seekPreviewRatio = r;
    $('elapsed').textContent = format(duration * r);
  }
});

waveWrap.addEventListener('pointerleave', () => {
  if (!editingSeek) {
    waveHoverRatio = -1;
    waveTip.classList.add('hidden');
  }
});

let seekStartGeneration = null;

waveWrap.addEventListener('pointerdown', e => {
  if (!duration || e.button !== 0) return;
  editingSeek = true;
  seekStartGeneration = generation;
  waveWrap.setPointerCapture(e.pointerId);
  const r = ratioFromPointer(e);
  seekPreviewRatio = r;
  waveHoverRatio = r;
  $('elapsed').textContent = format(duration * r);
  updateWaveTip(r);
});

waveWrap.addEventListener('pointerup', e => {
  if (!editingSeek) return;
  editingSeek = false;
  try { waveWrap.releasePointerCapture(e.pointerId); } catch {}
  const r = ratioFromPointer(e);
  waveHoverRatio = -1;
  waveTip.classList.add('hidden');
  if (duration > 0 && generation === seekStartGeneration) {
    seekToSeconds(duration * r);
  } else {
    $('elapsed').textContent = format(displayElapsed);
  }
  seekStartGeneration = null;
});

waveWrap.addEventListener('lostpointercapture', () => {
  if (!editingSeek) return;
  editingSeek = false;
  seekStartGeneration = null;
  waveHoverRatio = -1;
  waveTip.classList.add('hidden');
  timing(elapsed, duration, true);
});

waveWrap.addEventListener('keydown', e => {
  if (!duration) return;
  if (e.key === 'ArrowRight') {
    e.preventDefault();
    seekToSeconds(Math.min(duration, elapsed + 5));
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault();
    seekToSeconds(Math.max(0, elapsed - 5));
  }
});

// MARK: - Native Swift Events

window.__resonanceEvent = (type, payload = {}) => {
  if (type === 'audioTapStatus') {
    audioTapStatus = payload.status || 'idle';
    updateLiveIndicators();
    return;
  }

  if (type === 'scanProgress') {
    const svc = names[payload.source] || '';
    const txt = payload.expected
      ? `${svc} · загружено ${payload.count} из ${payload.expected} треков…`
      : `${svc} · загружено ${payload.count} треков…`;
    report(txt);
    return;
  }

  if (type === 'ended') {
    if (payload.source === activePlaybackService && payload.generation === generation && confirmed) {
      confirmed = false;
      handleTrackFinished();
    }
    return;
  }

  if (type === 'playbackUnavailable') {
    if (payload.source !== activePlaybackService) return;
    generation++;
    startingEmbedGeneration = null;
    activePlaybackService = null;
    confirmed = false;
    pendingServiceSeek = null;
    transport(false);
    report('Плеер сервиса перезапустился. Нажми Play, чтобы открыть трек снова.');
    return;
  }

  if (type === 'accountCleared' && providers[payload.service]) {
    forgetCollection(payload.service);
    return;
  }

  if (type === 'overlayClosed') {
    const svc = payload.service;
    if (svc && providers[svc] && (payload.mode === 'login' || payload.loggedIn)) {
      report(names[svc] + ' · проверяю аккаунт и синхронизирую коллекцию…');
      scan(svc, true);
    } else if (svc && svc === activePlaybackService) {
      poll();
    }
    return;
  }

  if (type === 'mediaKey') {
    const cmd = payload.command;
    if (cmd === 'toggle') togglePlayPause();
    else if (cmd === 'play' && !playing) togglePlayPause();
    else if (cmd === 'pause' && playing) togglePlayPause();
    else if (cmd === 'next') step(1);
    else if (cmd === 'prev') previousTrack();
    else if (cmd === 'seek' && Number.isFinite(payload.value)) seekToSeconds(payload.value);
    return;
  }

  if (type === 'menuAction') {
    if (payload.action === 'sync') $('sync').click();
    else if (payload.action === 'lyrics') toggleLyricsStage();
    else if (payload.action === 'search') {
      $('query').focus();
      $('query').select();
    } else if (payload.action === 'addLocal') pickLocalFiles();
    else if (payload.action === 'settings') {
      $('query').value = '';
      document.querySelector('[data-source="settings"]')?.click();
    }
  }
};

// MARK: - UI Event Listeners

$('sources').onclick = e => {
  const b = e.target.closest('[data-source]');
  if (!b) return;
  filter = b.dataset.source;
  epoch++;
  found = [];
  shown = 100;
  setQueuePanel(false);
  for (const btn of $('sources').querySelectorAll('[data-source]')) {
    btn.classList.toggle('selected', btn === b);
  }
  report('');
  render();
  $('mainScroll').scrollTop = 0;
  if ((filter === 'sc' || filter === 'sp') && !times[filter] && !busy.has(filter)) {
    scan(filter);
  }
};

$('query').oninput = () => {
  epoch++;
  found = [];
  shown = 100;
  report('');
  render();
};

$('query').onkeydown = e => {
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === 'Enter' && filter !== 'local') searchOnline();
  if (e.key === 'Escape') {
    if (!$('query').value) return;
    e.preventDefault();
    $('query').value = '';
    epoch++;
    found = [];
    report('');
    $('query').blur();
    render();
  }
};

$('sync').onclick = () => {
  const list = (filter === 'all' || filter === 'home' || filter === 'settings')
    ? ['ya', 'sc', 'sp']
    : providers[filter] ? [filter] : [];
  Promise.all(list.map(scan));
};

$('play').onclick = () => togglePlayPause();
$('next').onclick = () => step(1);
function previousTrack() {
  if (elapsed > 4) seekToSeconds(0);
  else step(-1);
}
$('prev').onclick = previousTrack;

$('shuffle').onclick = () => {
  shuffle = !shuffle;
  if (shuffle) {
    const start = queuePosition + 1;
    queue = [...queue.slice(0, start), ...shuffleTracks(queue.slice(start))];
    saveSession();
    drawQueue();
  }
  updateModeButtons();
  savePrefs();
};

$('repeat').onclick = () => {
  repeatMode = repeatMode === 'off' ? 'all' : repeatMode === 'all' ? 'one' : 'off';
  updateModeButtons();
  savePrefs();
};

function shuffleTracks(tracks) {
  const a = tracks.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function startShuffledMix(tracks) {
  const shuffled = shuffleTracks(tracks);
  if (shuffled[0]) choose(shuffled[0], shuffled, 0);
}

$('mix').onclick = () => {
  const pool = filter === 'home'
    ? (allTracks().length ? allTracks() : buildDiscoverFeed())
    : (visible().length ? visible() : discoverForCurrentTab());
  startShuffledMix(pool);
};

$('freshMix').onclick = () => {
  const fresh = buildNewTracksFeed('all').slice(0, 40);
  if (fresh.length) {
    report('Свежий микс · ' + fresh.length + ' новых треков');
    startShuffledMix(fresh);
  }
};

$('clearQueue').onclick = () => {
  queueLimit = QUEUE_PAGE_SIZE;
  queue = current ? [current] : [];
  queuePosition = current ? 0 : -1;
  saveSession();
  drawQueue();
};

function setQueuePanel(open) {
  $('queuePanel').classList.toggle('open', open);
  $('queueToggle').setAttribute('aria-expanded', String(open));
}
$('queueToggle').onclick = () => setQueuePanel(!$('queuePanel').classList.contains('open'));
$('queueClose').onclick = () => {
  setQueuePanel(false);
  $('queueToggle').focus();
};

$('volume').oninput = () => {
  volume = Math.max(0, Math.min(1, Number($('volume').value) / 100));
  if (volume > 0 && muted) muted = false;
  updateVolumeUI();
  applyVolumeEverywhere();
};

$('volume').onchange = () => savePrefs();

$('mute').onclick = () => {
  muted = !muted;
  updateVolumeUI();
  applyVolumeEverywhere();
  savePrefs();
};

$('widgetToggle').onclick = () => {
  widgetCompact = !widgetCompact;
  applyWidgetCompactUI();
  savePrefs();
};

$('official').onclick = () => {
  if (current && current.source !== 'local' && providers[current.source]) {
    if (scWidget || spActive) {
      closeWidgets();
      confirmed = false;
      finishedGeneration = null;
      activePlaybackService = current.source;
      transport(false);
    }
    openServiceInApp(current.source, 'service', current.url);
    return;
  }
  const target = providers[filter] ? filter : 'ya';
  openServiceInApp(target, 'service');
};

$('addfile').onclick = () => pickLocalFiles();

$('lyricsBtn').onclick = () => toggleLyricsStage();
$('lyricsClose').onclick = () => closeLyricsStage();
$('lyricsCoverBtn').onclick = () => togglePlayPause();
$('lyricsModeHybrid').onclick = () => { applyLyricsLayout('hybrid'); savePrefs(); };
$('lyricsModeFull').onclick = () => { applyLyricsLayout('full'); savePrefs(); };
$('lyricsOffsetMinus').onclick = () => {
  lyricsOffsetSec = Math.max(-5, Math.round((lyricsOffsetSec - 0.25) * 100) / 100);
  updateLyricsOffsetUI();
  updateKaraokeFrame(performance.now(), true);
};
$('lyricsOffsetPlus').onclick = () => {
  lyricsOffsetSec = Math.min(5, Math.round((lyricsOffsetSec + 0.25) * 100) / 100);
  updateLyricsOffsetUI();
  updateKaraokeFrame(performance.now(), true);
};
$('lyricsOffsetReset').onclick = () => {
  lyricsOffsetSec = 0;
  updateLyricsOffsetUI();
  updateKaraokeFrame(performance.now(), true);
};
$('lyricsFollowBtn').onclick = () => {
  lyricsUserBrowseUntil = 0;
  const scroller = $('lyricsScroll');
  if (scroller) scroller.classList.remove('is-browsing');
  $('lyricsFollowBtn').classList.add('hidden');
  scrollActiveLyricIntoView(false);
};
const onLyricsManualBrowse = () => {
  if (!lyricsOpen || !lyricsCurrentState.synced) return;
  if (performance.now() < lyricsProgrammaticScrollUntil) return;
  lyricsUserBrowseUntil = performance.now() + 4200;
  $('lyricsScroll').classList.add('is-browsing');
  $('lyricsFollowBtn').classList.remove('hidden');
};
$('lyricsScroll').addEventListener('wheel', onLyricsManualBrowse, { passive: true });
$('lyricsScroll').addEventListener('touchstart', onLyricsManualBrowse, { passive: true });

const audio = $('audio');
audio.onended = () => { if (current?.source === 'local' && audio.ended) handleTrackFinished(); };
audio.onplaying = () => { if (current?.source === 'local' && !audio.paused) transport(true); };
audio.onpause = () => { if (current?.source === 'local' && audio.paused) transport(false); };
audio.onerror = () => {
  if (current?.source !== 'local' || !audio.src || !audio.error) return;
  transport(false);
  if (audio.error.code !== 1) report('Не удалось прочитать аудиофайл. Проверь его доступность и формат.');
};
audio.ontimeupdate = () => {
  if (current?.source === 'local' && audio.src) {
    timing(audio.currentTime, audio.duration);
    pushNowPlaying(false);
  }
};

window.addEventListener('resize', () => {
  if (filter === 'settings') drawEqCurve();
});

window.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !e.defaultPrevented && lyricsOpen) {
    closeLyricsStage();
    $('lyricsBtn').focus();
    return;
  }
  if (e.key === 'Escape' && !e.defaultPrevented && $('queuePanel').classList.contains('open')) {
    setQueuePanel(false);
    $('queueToggle').focus();
    return;
  }
  const inInput = document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA';
  if (!inInput && !e.metaKey && !e.ctrlKey && !e.altKey && (e.code === 'KeyL' || e.key === 'l' || e.key === 'L' || e.key === 'д' || e.key === 'Д')) {
    if (lyricsOpen || (current && lyricsCurrentState.key === current.key && lyricsCurrentState.found)) {
      e.preventDefault();
      toggleLyricsStage();
      return;
    }
  }
  if (e.code === 'Space' && !inInput && !e.target.closest?.('button, a, [contenteditable=true]')) {
    e.preventDefault();
    togglePlayPause();
  }
});

// MARK: - Boot

async function boot() {
  try {
    const saved = await bridge('state.load', {});
    const validTracks = value => Array.isArray(value) ? value.filter(safeTrack) : [];
    collection = {
      ya: validTracks(saved?.collections?.ya),
      sc: validTracks(saved?.collections?.sc),
      sp: validTracks(saved?.collections?.sp)
    };
    discover = {
      ya: validTracks(saved?.discover?.ya),
      sc: validTracks(saved?.discover?.sc),
      sp: validTracks(saved?.discover?.sp)
    };
    states = saved?.states || {};
    accounts = saved?.accounts || {};
    times = saved?.times || {};
    local = validTracks(saved?.localTracks);
    recentlyPlayed = validTracks(saved?.recentlyPlayed);
    newTrackKeys = Array.isArray(saved?.newTrackKeys) ? saved.newTrackKeys : [];
    const storedQueue = Array.isArray(saved?.queue) ? saved.queue : [];
    queue = validTracks(storedQueue);
    current = saved?.current && safeTrack(saved.current) ? saved.current : null;
    const savedIndex = Number.isInteger(saved?.queuePosition) ? Math.min(storedQueue.length - 1, Math.max(-1, saved.queuePosition)) : -1;
    queuePosition = !current || (safeTrack(storedQueue[savedIndex]) && storedQueue[savedIndex].key === current.key)
      ? validTracks(storedQueue.slice(0, savedIndex + 1)).length - 1
      : queue.findIndex(x => x.key === current.key);
    if (current && queuePosition === -1) {
      queue.unshift(current);
      queuePosition = 0;
    }
    volume = Number.isFinite(saved?.volume) ? Math.min(1, Math.max(0, saved.volume)) : 0.85;
    muted = Boolean(saved?.muted);
    shuffle = Boolean(saved?.shuffle);
    repeatMode = ['off', 'all', 'one'].includes(saved?.repeatMode) ? saved.repeatMode : 'off';
    widgetCompact = Boolean(saved?.widgetCompact);
    setAppIconStyle(saved?.appIconStyle);
    setAppTheme(saved?.appTheme);
    dockVisualizer = saved?.dockVisualizer === 'gpt' ? 'gpt' : 'gemini';
    vizMode = ['wave', 'spectrum', 'ribbon', 'flat'].includes(saved?.vizMode) ? saved.vizMode : 'wave';
    cursorStyle = CURSOR_STYLES.some(c => c.id === saved?.cursorStyle) ? saved.cursorStyle : 'dot';
    waveSensitivity = Number.isFinite(saved?.waveSensitivity) ? Math.max(0.4, Math.min(1.6, saved.waveSensitivity)) : 1.0;
    glowLevel = Object.prototype.hasOwnProperty.call(GLOW_LEVELS, saved?.glowLevel) ? saved.glowLevel : 'medium';
    adaptivePalette = typeof saved?.adaptivePalette === 'boolean' ? saved.adaptivePalette : true;
    vinylSpin = typeof saved?.vinylSpin === 'boolean' ? saved.vinylSpin : true;
    alwaysStartZero = typeof saved?.alwaysStartZero === 'boolean' ? saved.alwaysStartZero : true;
    autoAdvance = typeof saved?.autoAdvance === 'boolean' ? saved.autoAdvance : true;
    smoothFade = typeof saved?.smoothFade === 'boolean' ? saved.smoothFade : true;
    eqEnabled = Boolean(saved?.eqEnabled);
    eqPreset = typeof saved?.eqPreset === 'string' ? saved.eqPreset : 'flat';
    if (Array.isArray(saved?.eqBands) && saved.eqBands.length === EQ_FREQS.length) {
      eqBands = saved.eqBands.map(v => Math.max(-12, Math.min(12, Number(v) || 0)));
    }
    lyricsLayout = saved?.lyricsLayout === 'full' ? 'full' : 'hybrid';
  } catch (err) {
    report('Не удалось загрузить сохранённое состояние: ' + err.message);
  }

  applyVisualSettings();
  applyLocalEQ();
  applyLyricsLayout(lyricsLayout);
  updateLyricsButton();
  updateVolumeUI();
  updateModeButtons();
  if (current) paintCurrent(current);
  else {
    setThemePalette(fallbackPalettes.default);
    render();
  }

  requestAnimationFrame(animationLoop);

  const nowTs = Date.now();
  for (const s of ['ya', 'sc', 'sp']) {
    if (!times[s] || nowTs - times[s] > 300000 || ['partial', 'error', 'unknown'].includes(states[s])) {
      scan(s);
    }
  }
  prewarmYandex();
}

setInterval(poll, 900);
boot();
