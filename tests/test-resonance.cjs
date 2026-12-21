const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const web = process.env.RESONANCE_TEST_WEB || path.resolve(__dirname, '../src/web');
const studioSource = fs.readFileSync(path.join(web, 'studio.js'), 'utf8');
const providerSource = fs.readFileSync(path.join(web, 'provider.js'), 'utf8');
const track = n => ({
  source: 'ya', key: 'ya:' + n, title: 'Track ' + n, artist: '', art: '',
  url: 'https://music.yandex.ru/album/1/track/' + n
});

function element() {
  const attributes = new Map(), classes = new Set(), children = [];
  return {
    children, dataset: {}, value: '', style: { setProperty() {} },
    classList: {
      contains: key => classes.has(key), add: key => classes.add(key), remove: key => classes.delete(key),
      toggle(key, on = !classes.has(key)) { if (on) classes.add(key); else classes.delete(key); }
    },
    querySelectorAll: () => [], querySelector: () => null, addEventListener() {},
    getContext: () => ({}), setAttribute: (key, value) => attributes.set(key, value),
    getAttribute: key => attributes.get(key), removeAttribute: key => attributes.delete(key),
    append: (...items) => children.push(...items),
    insertBefore: (item, before) => children.splice(children.indexOf(before), 0, item),
    replaceChildren: (...items) => children.splice(0, children.length, ...items),
    replaceWith() {}, pause() {}, load() {}
  };
}
function studio(dispatch) {
  const elements = new Map();
  const document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, element());
      return elements.get(id);
    },
    documentElement: element(), body: element(), createElement: element, querySelector: () => null
  };
  const ctx = vm.createContext({ document, performance, URL, URLSearchParams, console,
    setTimeout, clearTimeout, requestAnimationFrame() {}, setInterval() {}, addEventListener() {} });
  ctx.window = ctx;
  ctx.webkit = { messageHandlers: { resonanceBridge: { postMessage({ id, cmd, params }) {
    Promise.resolve().then(() => dispatch(cmd, params)).then(
      result => ctx.__resonanceResolve(id, result), error => ctx.__resonanceReject(id, error.message)
    );
  } } } };
  const run = script => vm.runInContext(script, ctx);
  run(studioSource.replace(/\bboot\(\);\s*$/, ''));
  run('render = drawStates = drawHome = updateSidebarCounts = paintCurrent = () => {};');
  return { ctx, run };
}
function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { resolve, promise };
}

test('Восстановление и повторное сохранение очереди из 710 треков', async () => {
  const tracks = Array.from({ length: 710 }, (_, i) => track(i));
  const now = Date.now();
  let stored;
  const { run } = studio((cmd, data) => {
    if (cmd === 'state.load') return { queue: tracks, current: tracks[665], queuePosition: 665,
      times: { ya: now, sp: now, sc: now }, states: { sp: 'ready', sc: 'ready' } };
    if (cmd === 'state.saveSession') stored = data;
  });
  await run('boot()');
  await run('saveSession()');
  assert.equal(stored.queue.length, 710);
  assert.equal(stored.queue[stored.queuePosition].key, tracks[665].key);
});

test('Тема сохраняется, значок следует за ней и поддерживает ручной выбор', async () => {
  const now = Date.now();
  const saved = { times: { ya: now, sp: now, sc: now } };
  const { ctx, run } = studio((command, data) => {
    if (command === 'state.load') return saved;
    if (command === 'state.savePrefs') Object.assign(saved, data);
  });
  await run('boot()');
  assert.equal(ctx.document.documentElement.dataset.theme, 'dark');
  assert.equal(run("$('brandLogo').src"), 'resonance-icon-dark.png');
  run(`
    drawEqCurve = () => {};
    drawSettings();
    const groups = $('settingsView').children.flatMap(card => card.children).flatMap(row => row.children);
    const [darkTheme, lightTheme] = groups.find(el => el.getAttribute('aria-label') === 'Тема приложения').children;
    const [followTheme, darkIcon, lightIcon] = groups.find(el => el.getAttribute('aria-label') === 'Значок приложения').children;
    lightTheme.onclick();
  `);
  await Promise.resolve();
  assert.equal(saved.appTheme, 'light');
  assert.equal(saved.appIconStyle, 'theme');
  assert.equal(run("lightTheme.getAttribute('aria-pressed')"), 'true');
  assert.equal(run("followTheme.getAttribute('aria-pressed')"), 'true');
  assert.equal(run("$('brandLogo').src"), 'resonance-icon-light.png');
  run('darkIcon.onclick()');
  await Promise.resolve();
  assert.equal(saved.appIconStyle, 'dark');
  await run('boot()');
  assert.equal(ctx.document.documentElement.dataset.theme, 'light');
  assert.equal(run("$('brandLogo').src"), 'resonance-icon-dark.png');
});

test('Прерванное обновление сохраняет кэш, завершённое удаляет снятые лайки', async () => {
  let result = { state: 'partial', expected: 4, items: [track(3), track(2)] };
  let saved;
  const { ctx, run } = studio((cmd, p) => {
    if (p.msg?.op === 'probe') return { source: 'ya', count: 2 };
    if (p.msg?.op === 'scan') return result;
    if (cmd === 'state.saveCollection') saved = p;
  });
  ctx.previous = [track(1), track(2)];
  run('collection.ya = previous');
  await run("scan('ya')");
  assert.deepEqual(Array.from(saved.items, t => t.key), ['ya:3', 'ya:2', 'ya:1']);
  result = { state: 'ready', items: [track(2)] };
  await run("scan('ya')");
  assert.deepEqual(Array.from(saved.items, t => t.key), ['ya:2']);
});

test('Поиск работает во время синхронизации, другая запись ждёт освобождения окна', async () => {
  const entered = deferred(), release = deferred(), log = [];
  const { ctx, run } = studio((cmd, p) => log.push('close:' + p.role));
  Object.assign(ctx, { entered, release, log });
  const a = run("withWorker('sc','worker',async()=>{log.push('scan');entered.resolve();await release.promise})");
  await entered.promise;
  const b = run("withWorker('sc','worker',()=>log.push('like'))");
  await run("withWorker('sc','search',()=>log.push('search'))");
  assert.deepEqual(log, ['scan', 'search', 'close:search']);
  release.resolve();
  await Promise.all([a,b]);
  assert.deepEqual(log, ['scan', 'search', 'close:search', 'close:worker', 'like', 'close:worker']);
});

test('Медленный ответ старого трека не запускает его виджет после переключения', async () => {
  const entered = deferred(), release = deferred(), widgets = [];
  const { ctx, run } = studio(async (cmd, p) => {
    if (cmd === 'state.saveSession' && p.current.key === 'sc:a') { entered.resolve(); await release.promise; }
  });
  Object.assign(ctx, { widgets, a: { ...track(1), source: 'sc', key: 'sc:a', url: 'https://soundcloud.com/test/a' },
    b: { ...track(2), source: 'sc', key: 'sc:b', url: 'https://soundcloud.com/test/b' } });
  run('playInEmbeddedService = (t, tag, fallback) => { if (fallback) widgets.push(t.key); };');
  const first = run('choose(a,[a,b],0)');
  await entered.promise;
  await run('choose(b,[a,b],1)');
  release.resolve();
  await first;
  assert.deepEqual(widgets, ['sc:b']);
});

class TestMediaElement {}
class TestRangeInput {}

function provider(host, pathname, document, fetch, hydration) {
  const ctx = vm.createContext({ URL, console, location: new URL('https://' + host + pathname),
    document: { cookie: '', body: { innerText: '' }, addEventListener() {}, querySelector: () => null,
      querySelectorAll: () => [], ...document },
    MutationObserver: class { observe() {} disconnect() {} },
    setTimeout: (fn, ms) => ms >= 8000 ? setTimeout(fn, 35) : queueMicrotask(fn),
    clearTimeout, AbortController, fetch, __sc_hydration: hydration, navigator: {},
    HTMLInputElement: TestRangeInput, HTMLMediaElement: TestMediaElement,
    MouseEvent: class {}, Event: class {}
  });
  ctx.window = ctx;
  vm.runInContext(providerSource, ctx);
  return ctx.__resonanceProvider;
}

test('Яндекс отличает 9 из 10 от полного списка и неизвестную пустую страницу от пустой коллекции', async () => {
  const scroller = { scrollTop: 0, scrollHeight: 100, clientHeight: 100 };
  let links = Array.from({length: 9}, (_, i) => ({
    href: track(i).url, textContent: 'Трек ' + i, getAttribute: () => null,
    closest: () => null, parentElement: null
  }));
  const root = { querySelector: () => links[0], querySelectorAll: q => q.startsWith('a[aria-label') ? links : [] };
  const body = { innerText: '', querySelectorAll: () => [] };
  const api = provider('music.yandex.ru', '/playlists/lk.123', {
    body, scrollingElement: scroller, querySelector: q => q.includes('Список треков') ? root : null
  });
  assert.equal((await api.handle({op:'scan',expected:10})).state, 'partial');
  assert.equal((await api.handle({op:'scan',expected:9})).state, 'ready');
  links = [];
  assert.equal((await api.handle({op:'scan',expected:null})).state, 'unknown');
  assert.equal((await api.handle({op:'scan',expected:0})).state, 'empty');
});

test('SoundCloud обходит все страницы лайков и различает сбой API и пустой аккаунт', async () => {
  const hydration = [{ hydratable: 'meUser', data: { id: 1, username: 'test' } },
    { hydratable: 'apiClient', data: { id: 'test' } }];
  let mode = 'all';
  const fetch = async address => {
    const url = new URL(address);
    if (!url.pathname.endsWith('/track_likes')) {
      assert.match(url.pathname, /mixed-selections|search\/tracks/);
      return { ok: false };
    }
    const idx = Number(url.searchParams.get('page') || 1);
    if (mode === 'fail' || (mode === 'partial' && idx === 3)) return { ok: false };
    const raw = { title: 'Song ' + idx, permalink_url: 'https://soundcloud.com/me/' + idx, id: idx };
    return { ok: true, json: async () => ({ collection: mode === 'empty' ? [] : [{ track: raw }],
      next_href: mode !== 'empty' && idx < 17 ? '?page=' + (idx+1) : null }) };
  };
  const api = provider('soundcloud.com', '/discover', {}, fetch, hydration);
  const scan = () => api.handle({op:'scan'});
  assert.equal((await scan()).items.length, 17);
  mode = 'partial';
  assert.equal((await scan()).state, 'partial');
  mode = 'fail';
  assert.equal((await scan()).state, 'unknown');
  mode = 'empty';
  const empty = await scan();
  assert.equal(empty.state, 'ready');
  assert.equal(empty.items.length, 0);
});

test('Результат старого запроса формы волны не меняет новый трек', async () => {
  const pending = deferred();
  const { ctx, run } = studio((cmd,p) => p.key === 'local:old' ? pending.promise : { peaks: [0.2,0.7] });
  const a = run("loadTrackWaveform({source:'local',key:'local:old'})");
  await run("loadTrackWaveform({source:'local',key:'local:new'})");
  pending.resolve({peaks:[1,1]});
  await a;
  assert.deepEqual(Array.from(run('trackPeaks')), [0.2,0.7]);
});

test('После выхода из аккаунта запоздавший ответ не восстанавливает старую коллекцию', async () => {
  const entered = deferred(), released = deferred(), writes = [];
  const { run } = studio(async (cmd,p) => {
    if (p.msg?.op === 'probe') return { source:'sc', count:1 };
    if (p.msg?.op === 'scan') { entered.resolve(); await released.promise; return {state:'ready',items:[],account:'previous'}; }
    if (cmd === 'state.saveCollection') writes.push(p);
  });
  const scan = run("scan('sc')");
  await entered.promise;
  await run("logout('sc')");
  released.resolve();
  await scan;
  assert.deepEqual(writes, []);
  assert.equal(run('states.sc'), 'login');
});

test('CoreAudio self-heal перезапускает зависший поток (ioFresh=false), но не дёргает тихий живой (ioFresh=true)', async () => {
  const calls = [];
  const { run } = studio(cmd => { calls.push(cmd); return { ok: true, status: 'active' }; });
  run(`
    current = { source: 'ya', key: 'ya:1', title: 'T', artist: 'A', url: 'https://music.yandex.ru/track/1' };
    playing = true;
    playingStartedTs = 0;
    lastTapHealTs = 0;
    lastTapFrameTs = 0;
    audioTapStatus = 'active';
    renderWaveformFrame = renderHeroAuraFrame = () => {};
  `);
  // 1. Live quiet frames (ioFresh=true, live=false) must NOT trigger restart
  run('window.__resonanceAudio([0], [0], 0, 0, 0, 0, 0, false, true)');
  run('animationLoop(performance.now() + 100)');
  await Promise.resolve();
  assert.deepEqual(calls, []);

  // 2. Stalled IOProc frames (ioFresh=false, live=false) MUST trigger audioTap.restart after >2.6s
  run('lastTapFrameTs = 0; playingStartedTs = 0; lastTapHealTs = 0;');
  run('window.__resonanceAudio([0], [0], 0, 0, 0, 0, 0, false, false)');
  run('animationLoop(10000)');
  await Promise.resolve();
  assert.deepEqual(calls, ['audioTap.restart']);
});

test('Выход из аккаунта останавливает активное воспроизведение этого сервиса', () => {
  const { run } = studio(() => ({ ok: true }));
  run(`
    current = { source: 'ya', key: 'ya:7', title: 'Song', artist: 'A', url: 'https://music.yandex.ru/track/7' };
    activePlaybackService = 'ya';
    confirmed = true;
    playing = true;
    forgetCollection('ya');
    clearTimeout(audioTapStopTimer);
  `);
  assert.equal(run('playing'), false);
  assert.equal(run('activePlaybackService'), null);
  assert.equal(run('confirmed'), false);
});

test('Оба визуализатора переключаются в настройках, выбор сохраняется и загружается', async () => {
  const now = Date.now();
  const saved = { times: { ya: now, sc: now, sp: now }, vizMode: 'ribbon' };
  const { run } = studio((cmd, p) => {
    if (cmd === 'state.load') return saved;
    if (cmd === 'state.savePrefs') Object.assign(saved, p);
  });
  await run('boot()');
  run(`
    drawEqCurve = () => {};
    drawSettings();
    const choices = $('settingsView').children.flatMap(card => card.children)
      .find(el => el.className === 'visualizerChoices');
    const [gemini, gpt] = choices.children;
  `);
  assert.equal(run('gemini.children[0].textContent'), 'Gemini эквалайзер');
  assert.equal(run('gpt.children[0].textContent'), 'GPT эквалайзер');
  assert.equal(run("gemini.getAttribute('aria-pressed')"), 'true');
  run('gpt.onclick()');
  await Promise.resolve();
  assert.equal(run("gpt.getAttribute('aria-pressed')"), 'true');
  assert.equal(saved.dockVisualizer, 'gpt');
  assert.equal(saved.vizMode, 'ribbon');
  await run('boot()');
  assert.equal(run('dockVisualizer'), 'gpt');
  run('gemini.onclick()');
  await Promise.resolve();
  assert.equal(saved.dockVisualizer, 'gemini');
  assert.equal(saved.vizMode, 'ribbon');
});

test('Спектр GPT следует входной полосе, удерживает пик и затухает в тишине', () => {
  const { run } = studio(() => ({}));
  run('audioState.bands[3] = 0.6; updateSpectrumBars(100, 0.05, true);');
  const level = run('spectrumBarLevels[3]');
  assert.ok(level > 0.4);
  assert.equal(run('spectrumBarLevels[10]'), 0);
  run('audioState.bands[3] = 0; updateSpectrumBars(160, 0.05, true);');
  assert.ok(run('spectrumBarLevels[3]') < level);
  assert.equal(run('spectrumPeakLevels[3]'), level);
  run('for (let i = 0; i < 32; i++) updateSpectrumBars(250 + i * 50, 0.05, false);');
  assert.equal(run('spectrumBarLevels[3]'), 0);
  assert.equal(run('spectrumPeakLevels[3]'), 0);
});

test('Частичное обновление SoundCloud повторяется после перезапуска', async () => {
  const now = Date.now();
  const { ctx, run } = studio(() => ({
    times: { ya: now, sc: now, sp: now }, states: { ya: 'ready', sc: 'partial', sp: 'ready' }
  }));
  ctx.requests = [];
  run('scan = s => requests.push(s)');
  await run('boot()');
  assert.deepEqual(ctx.requests, ['sc']);
});

test('Устаревший ответ стриминга не откатывает перемотку, неудачная перемотка оставляет позицию', async () => {
  const response = deferred();
  let probes = 0, seekOkay = true;
  const { ctx, run } = studio((cmd, p) => {
    if (p.msg?.op === 'now') { probes++; return response.promise; }
    if (p.msg?.op === 'seek') return { ok: seekOkay };
    return {};
  });
  ctx.t = track(7);
  run("current = t; activePlaybackService = 'ya'; confirmed = true; timing(10, 180, true)");
  const oldPoll = run('poll()');
  await run('poll()');
  assert.equal(probes, 1);
  await run('seekToSeconds(80)');
  response.resolve({ playing: false, position: 11, duration: 180 });
  await oldPoll;
  assert.equal(run('elapsed'), 80);
  seekOkay = false;
  await run('seekToSeconds(120)');
  assert.equal(run('elapsed'), 80);
});

test('Очистка очереди во время переключения сохраняет выбранный трек', async () => {
  const entered = deferred(), release = deferred(), sessions = [];
  const { ctx, run } = studio(async (cmd, p) => {
    if (cmd === 'service.pauseOthers') { entered.resolve(); await release.promise; }
    if (cmd === 'state.saveSession') sessions.push(JSON.parse(JSON.stringify(p)));
    return {};
  });
  Object.assign(ctx, { a: track(1), b: track(2) });
  run("playInEmbeddedService = async () => {}; current = a;");
  const switchTrack = run("choose(b,[a,b],1)");
  await entered.promise;
  assert.equal(run('current.key'), 'ya:2');
  run("$('clearQueue').onclick()");
  release.resolve();
  await switchTrack;
  assert.deepEqual(sessions.at(-1).queue.map(t => t.key), ['ya:2']);
  assert.equal(sessions.at(-1).current.key, 'ya:2');
});

test('Перемешивание проходит очередь без повтора и возвращает предыдущий сыгранный трек', async () => {
  const { ctx, run } = studio(() => ({}));
  ctx.tracks = Array.from({ length: 10 }, (_, index) => track(index + 1));
  run(`
    shuffle = true;
    const playedKeys = [];
    playback = async t => { current = t; playedKeys.push(t.key); };
    choose(tracks[4], tracks, 4);
    for (let i = 0; i < 12; i++) step(1, true);
  `);
  const played = Array.from(run('playedKeys'));
  assert.equal(played.length, 10);
  assert.equal(new Set(played).size, 10);
  assert.equal(played[0], 'ya:5');
  run('step(-1)');
  assert.equal(run('current.key'), played[8]);
});

test('Очередь показывает треки и за первой страницей', () => {
  const { ctx, run } = studio(() => ({}));
  ctx.tracks = Array.from({ length: 95 }, (_, index) => track(index));
  run("row = t => t.key; queue = tracks; drawQueue();");
  assert.equal(run("$('queueRows').children.length"), 41);
  run("$('queueRows').children.at(-1).onclick()");
  assert.equal(run("$('queueRows').children[79]"), 'ya:79');
});

test('Повтор события окончания не пропускает следующий трек, старое поколение игнорируется', () => {
  const { ctx, run } = studio(() => ({}));
  ctx.t = track(8);
  run(`
    current = t; generation = 9; activePlaybackService = 'ya'; confirmed = true;
    let advances = 0;
    step = () => { advances++; };
    window.__resonanceEvent('ended', { source: 'ya', generation: 8 });
  `);
  assert.equal(run('advances'), 0);
  run(`
    window.__resonanceEvent('ended', { source: 'ya', generation: 9 });
    handleTrackFinished();
  `);
  assert.equal(run('advances'), 1);
});

test('Spotify переходит во встроенный плеер, если уже загруженный API не создаёт виджет', () => {
  const { ctx, run } = studio(() => ({}));
  ctx.t = { ...track(4), source: 'sp', key: 'sp:abcdef', trackId: 'abcdef', url: 'https://open.spotify.com/track/abcdef' };
  run(`
    const fallbacks = [];
    let fallbackTimer;
    setTimeout = fn => { fallbackTimer = fn; };
    spotifyIFrameAPI = { createController() {} };
    playInEmbeddedService = t => fallbacks.push(t.key);
    startSpotifyWidget(t);
    fallbackTimer();
  `);
  assert.deepEqual(Array.from(run('fallbacks')), ['sp:abcdef']);
});

test('Ответ стриминга без длительности сохраняет полосу и таймкод', async () => {
  const { ctx, run } = studio((cmd, p) => p.msg?.op === 'now'
    ? { playing: false, position: 13, duration: 0 } : {});
  ctx.t = track(3);
  run("current = t; activePlaybackService = 'ya'; confirmed = true; timing(10, 180, true)");
  await run('poll()');
  assert.equal(run('elapsed'), 13);
  assert.equal(run('duration'), 180);
});

test('Импорт не открывает второе окно и отличает обновление файла от нового трека', async () => {
  const opened = deferred(), selection = deferred();
  let panels = 0;
  const { ctx, run } = studio(cmd => {
    if (cmd === 'local.pick') { panels++; opened.resolve(); return selection.promise; }
    return {};
  });
  const existing = { ...track(1), source: 'local', key: 'local:old', url: 'http://127.0.0.1:12/local-audio/old' };
  const newer = { ...existing, title: 'Imported', key: 'local:new' };
  ctx.existing = existing;
  run('local = [existing]');
  const importTask = run('pickLocalFiles()');
  await opened.promise;
  const secondImport = run('pickLocalFiles()');
  selection.resolve({ tracks: [{ ...existing, title: 'Updated' }, newer] });
  await Promise.all([importTask, secondImport]);
  assert.equal(panels, 1);
  assert.deepEqual(Array.from(run('local'), t => t.title), ['Imported', 'Updated']);
  assert.deepEqual(Array.from(run('newTrackKeys')), ['local:new']);
});

test('Зависшая команда возвращает ошибку, а следующее обращение к мосту работает', async () => {
  const { run } = studio(cmd => cmd === 'test.hang' ? new Promise(() => {}) : { ok: true });
  await assert.rejects(run("bridge('test.hang', {}, 20)"), /долго не отвечает/);
  assert.equal(run('pendingBridge.size'), 0);
  assert.equal((await run("bridge('test.ok')")).ok, true);
});

test('Повреждённая запись коллекции не сбрасывает сохранённый визуализатор и очередь', async () => {
  const now = Date.now();
  const { run } = studio(() => ({
    collections: { ya: 'broken' }, queue: [track(1)], current: track(1), queuePosition: 0,
    times: { ya: now, sc: now, sp: now }, dockVisualizer: 'gpt'
  }));
  await run('boot()');
  assert.equal(run('dockVisualizer'), 'gpt');
  assert.equal(run('current.key'), 'ya:1');
});

test('Перемотка не отчитывается об успехе, когда полоса сервиса скрыта', async () => {
  const api = provider('soundcloud.com', '/artist/track', {
    querySelector: q => q === '.playbackTimeline__progressWrapper'
      ? { getBoundingClientRect: () => ({ width: 0 }) }
      : q.includes('__duration') ? { textContent: '3:00' } : null,
    querySelectorAll: () => []
  });
  assert.equal((await api.handle({ op: 'seek', value: 120 })).ok, false);
});

test('SoundCloud прерывает загрузку зависшей страницы лайков и сохраняет полученную часть', async () => {
  const hydration = [{ hydratable: 'meUser', data: { id: 2, username: 'test' } },
    { hydratable: 'apiClient', data: { id: 'test' } }];
  let aborted = false;
  const fetch = async (address, options) => {
    const url = new URL(address);
    if (!url.pathname.endsWith('/track_likes')) return { ok: false };
    if (url.searchParams.has('cursor')) {
      return new Promise((resolve, reject) => {
        options.signal.addEventListener('abort', () => { aborted = true; reject(new Error('timeout')); });
      });
    }
    return {
      ok: true, json: async () => ({
        collection: [{ track: { title: 'First', permalink_url: 'https://soundcloud.com/test/first', id: 5 } }],
        next_href: '?cursor=2'
      })
    };
  };
  const api = provider('soundcloud.com', '/discover', { cookie: 'oauth_token=%broken' }, fetch, hydration);
  const data = await api.handle({ op: 'scan' });
  assert.equal(aborted, true);
  assert.equal(data.state, 'partial');
  assert.equal(data.items.length, 1);
});

test('Громкость и mute действуют на аудио, которое сервис создал после команды', async () => {
  const events = new Map();
  const api = provider('soundcloud.com', '/artist/track', {
    addEventListener: (name, handler) => events.set(name, handler)
  });
  await api.handle({ op: 'volume', value: 0.4, muted: true });
  const lateAudio = new TestMediaElement();
  lateAudio.volume = 1;
  lateAudio.muted = false;
  assert.equal(typeof events.get('loadstart'), 'function');
  events.get('loadstart')({ target: lateAudio });
  assert.equal(lateAudio.volume, 0);
  assert.equal(lateAudio.muted, true);
});

test('Spotify и SoundCloud пробуют полную страницу до запуска виджета', async () => {
  for (const [source, url, key] of [
    ['sc', 'https://soundcloud.com/artist/track', '/artist/track'],
    ['sp', 'https://open.spotify.com/track/abcdefghijkl', 'abcdefghijkl']
  ]) {
    const commands = [];
    const { ctx, run } = studio((command, data) => {
      commands.push(data.msg?.op || command);
      if (data.msg?.op === 'probe') return { source, count: 1 };
      if (data.msg?.op === 'play') return { ok: true };
      if (data.msg?.op === 'now') return { playing: true, position: 58, duration: 229, activeKey: key };
      return { ok: true };
    });
    ctx.t = { ...track(4), source, key: source + ':' + key, url };
    run('alwaysStartZero = false; startSoundCloudWidget = startSpotifyWidget = () => { throw Error("widget should stay closed"); };');
    await run('choose(t, [t], 0)');
    assert.ok(commands.includes('service.navigate'));
    assert.equal(run('elapsed'), 58);
    assert.equal(run('duration'), 229);
    assert.equal(run('activePlaybackService'), source);
  }
});

test('Запасной виджет не зацикливается на недоступном полном SoundCloud', async () => {
  const { ctx, run } = studio((command, data) => {
    if (data.msg?.op === 'probe') return { source:'sc', count:1 };
    if (data.msg?.op === 'play') return { ok:false, unavailable:true };
    return { ok:true };
  });
  ctx.t = { ...track(4), source:'sc', key:'sc:/artist/track', url:'https://soundcloud.com/artist/track' };
  run('let widgetsStarted = 0; startSoundCloudWidget = () => { widgetsStarted++; };');
  await run('choose(t,[t],0)');
  assert.equal(run('widgetsStarted'), 1);
  run("playInEmbeddedService = () => { throw Error('repeated attempt'); }; reopenFromWidget(t,generation);");
  assert.equal(run('activePlaybackService'), null);
});

test('Фрагмент Spotify помечается и по окончании не листает очередь', () => {
  const { ctx, run } = studio(() => ({}));
  ctx.t = { ...track(4), source:'sp', key:'sp:abcdef', trackId:'abcdef', url:'https://open.spotify.com/track/abcdef' };
  run("handleTrackFinished = () => { throw Error('preview should not advance'); }; finishWidgetTrack(t, 29)");
  assert.match(run("$('widgetTitle').textContent"), /Фрагмент 0:29/);
  assert.equal(run('finishedGeneration'), run('generation'));
});

test('Веб-плеер Spotify считывает миллисекунды и перематывает полный трек', async () => {
  const slider = new TestRangeInput();
  Object.assign(slider, {
    value:'60000', max:'229000', getAttribute: name => name === 'aria-valuetext' ? '1:00 из 3:49' : null,
    getBoundingClientRect: () => ({width:460,height:10,left:0,top:0}), dispatchEvent() {}
  });
  const api = provider('open.spotify.com', '/track/abcdefghijkl', {
    querySelector: q => q.startsWith('[data-testid="playback-progressbar"]') ? slider : null,
    querySelectorAll: () => []
  });
  const now = await api.handle({op:'now'});
  assert.equal(now.position, 60);
  assert.equal(now.duration, 229);
  assert.equal((await api.handle({op:'seek',value:90})).ok, true);
  assert.equal(slider.value, '90000');
});

test('Spotify не принимает отключённую кнопку или вспомогательное аудио за проигрывание трека', async () => {
  const control = {
    disabled: true, classList: { contains: () => false }, textContent: '',
    getAttribute: name => name === 'aria-label' ? 'Пауза' : null
  };
  const media = { currentTime: 3, duration: 29, paused: false, readyState: 4 };
  const api = provider('open.spotify.com', '/track/abcdefghijkl', {
    querySelector: q => q === '[data-testid="control-button-playpause"]' ? control : null,
    querySelectorAll: q => q === 'audio,video' ? [media] : []
  });
  const now = await api.handle({op:'now'});
  assert.equal(now.playing, false);
  assert.equal(now.position, 0);
  assert.equal(now.duration, 0);
});

test('Spotify не выдаёт другую песню за выбранную, когда сайт прислал только название', async () => {
  const { ctx, run } = studio((command, data) => {
    if (data.msg?.op === 'probe') return { source:'sp', count:1 };
    if (data.msg?.op === 'now') return { playing:true, title:'Ashes', position:31, duration:166 };
    return { ok:true };
  });
  ctx.t = { ...track(4), title:'Everything Black', source:'sp', key:'sp:abcdefghijkl', url:'https://open.spotify.com/track/abcdefghijkl' };
  ctx.setTimeout = (fn, ms) => setTimeout(fn, ms === 220 ? 0 : ms);
  run('let widgetsStarted = 0; startSpotifyWidget = () => { widgetsStarted++; };');
  await run('choose(t,[t],0)');
  assert.equal(run('confirmed'), false);
  assert.equal(run('elapsed'), 0);
  assert.equal(run('widgetsStarted'), 1);
});

test('SoundCloud не запускает другого исполнителя, если нужный трек недоступен во вложенной странице', async () => {
  const unplayable = { title:'Unavailable', textContent:'', getAttribute: () => null };
  const frameDoc = {
    querySelector: () => null,
    querySelectorAll: q => q.startsWith('button:disabled') ? [unplayable] : []
  };
  const frame = { src:'https://soundcloud.com/n/artist/track?embedded=crossfade', contentDocument: frameDoc };
  const api = provider('soundcloud.com', '/welcome', {
    querySelectorAll: q => q === 'iframe[src]' ? [frame] : []
  });
  const result = await api.handle({op:'play',track:{ url:'https://soundcloud.com/artist/track',title:'Track' },generation:4});
  assert.equal(result.ok, false);
  assert.equal(result.unavailable, true);
});

test('Сохранённая миниатюра Spotify открывается в крупных форматах без изменения коллекции', () => {
  const { ctx, run } = studio(() => ({}));
  ctx.Image = class {};
  ctx.t = { source: 'sp', art: 'https://i.scdn.co/image/ab67616d000011eb96957b0279e407485635f831' };
  assert.equal(run('thumbnail(t).children[0].src'), ctx.t.art.replace('000011eb', '00001e02'));
  assert.equal(run("thumbnail(t, 'cardArt').children[0].src"), ctx.t.art.replace('000011eb', '0000b273'));
  assert.equal(run('artworkImage(t, { large: true }).src'), ctx.t.art.replace('000011eb', '0000b273'));
  assert.match(ctx.t.art, /000011eb/);
});

test('Обложка Spotify переходит от большой к средней и исходной, обложки других сервисов сохраняются', () => {
  const { ctx, run } = studio(() => ({}));
  ctx.Image = class {};
  ctx.t = { source: 'sp', art: 'https://i.scdn.co/image/ab67616d0000485196957b0279e407485635f831' };
  run('let artworkErrors = 0; const im = artworkImage(t, {large:true, onError: () => { artworkErrors++; }}); im.onerror();');
  assert.equal(run('im.src'), ctx.t.art.replace('00004851', '00001e02'));
  run('im.onerror();');
  assert.equal(run('im.src'), ctx.t.art);
  assert.equal(run('artworkErrors'), 0);
  run('im.onerror();');
  assert.equal(run('im.onerror'), null);
  assert.equal(run('artworkErrors'), 1);
  assert.equal(run("artworkImage({ ...t, source: 'sc' }, { large: true }).src"), ctx.t.art);
  assert.equal(run("artworkImage({ ...t, art: 'https://i.scdn.co/image/another-image-format' }).src"), 'https://i.scdn.co/image/another-image-format');
});

test('Для отсутствующей обложки Spotify несколько карточек используют один запрос метаданных', async () => {
  const url = 'https://image-cdn-fa.spotifycdn.com/image/ab67616d00001e0265d53e12652d87c39bb8f81a';
  const requests = [];
  const { ctx, run } = studio((command, data) => {
    requests.push([command, data.trackId]);
    return { url };
  });
  ctx.Image = class {};
  ctx.t = { source: 'sp', art: '', url: 'https://open.spotify.com/track/2IJ5mOkRoqwr8Ex15gxjiS' };
  const [first, second] = await run('Promise.all([findSpotifyArtwork(t), findSpotifyArtwork(t)])');
  assert.equal(first, url);
  assert.equal(second, url);
  assert.deepEqual(requests, [['art.spotify', '2IJ5mOkRoqwr8Ex15gxjiS']]);
  assert.equal(await run("findSpotifyArtwork({ ...t, url: 'https://example.com/track/2IJ5mOkRoqwr8Ex15gxjiS' })"), '');
  assert.equal(await run('findSpotifyArtwork(t).then(art => artworkImage({ ...t, art }, { large: true }).src)'), url.replace('00001e02', '0000b273'));
});

test('Яндекс переключается напрямую через Sonata без перезагрузки страницы и не обрывает звук', async () => {
  const calls = [];
  const { ctx, run } = studio((cmd, p) => {
    calls.push([cmd, p.msg?.op || p.except || '']);
    if (p.msg?.op === 'yaPlay') {
      return {
        ok: true, direct: true, freshTrack: true, mode: 'preloaded',
        state: { playing: true, sonataStatus: 'playing', activeKey: '101', title: 'Track 101', position: 0, duration: 182.5 }
      };
    }
    return { ok: true };
  });
  ctx.tracks = [
    track(101), track(102),
    { ...track(103), source: 'sp', key: 'sp:abc', url: 'https://open.spotify.com/track/abc' },
    track(104)
  ];
  await run('choose(tracks[0], tracks, 0)');
  assert.equal(calls.some(([cmd]) => cmd === 'service.navigate'), false);
  assert.equal(calls.some(([cmd, arg]) => cmd === 'service.pauseOthers' && arg === 'ya'), true);
  assert.equal(calls.some(([, op]) => op === 'seek'), false);
  assert.deepEqual(Array.from(run('upcomingYandexQueue(tracks[0])'), t => t.key), ['ya:102']);
  assert.equal(run('playing'), true);
  assert.equal(run('duration'), 182.5);
});

test('Яндекс откатывается к обычной навигации, если Sonata ещё не прогрета', async () => {
  const ops = [];
  const { ctx, run } = studio((cmd, p) => {
    ops.push(p.msg?.op || cmd);
    if (p.msg?.op === 'yaPlay') return { ok: false, fallback: true };
    if (p.msg?.op === 'probe') return { source: 'ya', count: 1, hasPlayBtn: true, sonataReady: false };
    if (p.msg?.op === 'play') {
      return { ok: true, state: { playing: true, activeKey: '201', title: 'Track 201', position: 0, duration: 140 } };
    }
    return { ok: true };
  });
  ctx.t = track(201);
  await run('choose(t, [t], 0)');
  assert.ok(ops.includes('service.navigate'));
  assert.ok(ops.includes('play'));
  assert.equal(run('confirmed'), true);
  assert.equal(run('playing'), true);
});

test('Провайдер Яндекса управляет Sonata напрямую: playContext, preloaded setEntityByIndex, injectNext и float-позиция', async () => {
  const sonataState = { status: 'paused', position: 0, duration: 0, entityMeta: null };
  let currentContext = null;
  let entityList = [];
  const actions = [];
  const ap = {
    contextController: {
      get currentContext() { return currentContext; },
      factory: {
        createContext(arg) { return { data: arg.data }; }
      }
    },
    queueController: {
      queue: { state: { entityList: { get value() { return entityList; } } } }
    },
    async playContext({ context, entitiesData, queueParams }) {
      actions.push(['playContext', context.data.type, entitiesData.map(e => String(e.meta.id))]);
      currentContext = context;
      entityList = entitiesData.map(e => ({ entity: { data: { meta: { id: String(e.meta.id) } } } }));
      sonataState.entityMeta = { id: String(queueParams.entityId), title: 'T ' + queueParams.entityId, durationMs: 150000 };
      sonataState.status = 'playing';
      sonataState.duration = 150.25;
      sonataState.position = 0.1;
    },
    async setEntityByIndex(idx) {
      actions.push(['setEntityByIndex', idx]);
      const id = entityList[idx].entity.data.meta.id;
      // Simulate Yandex leaving previous track position for one tick right after switch
      sonataState.entityMeta = { id, title: 'T ' + id, durationMs: 200000 };
      sonataState.status = 'playing';
    },
    injectNext({ entitiesData }) {
      actions.push(['injectNext', entitiesData.map(e => String(e.meta.id))]);
      entityList.push(...entitiesData.map(e => ({ entity: { data: { meta: { id: String(e.meta.id) } } } })));
    },
    setProgress(sec) { actions.push(['seek', sec]); sonataState.position = sec; },
    setExponentVolume(v) { actions.push(['vol', v]); },
    pause() { actions.push(['pause']); sonataState.status = 'paused'; },
    async resume() { actions.push(['resume']); sonataState.status = 'playing'; },
    setRepeatMode() {}
  };
  const root = {
    __reactFiber$test: {
      memoizedProps: { value: { sonataState, playbackController: { getPlayback: k => k === 'MAIN' ? ap : null } } },
      return: null
    }
  };
  const api = provider('music.yandex.ru', '/collection', {
    body: { innerText: '', contains: el => el === root, firstElementChild: root },
    querySelector: q => q === 'footer' ? root : null,
    querySelectorAll: () => []
  });

  const r1 = await api.handle({ op: 'yaPlay', track: track(10), upcoming: [track(11)], volume: 0.7, muted: false, alwaysStartZero: true });
  assert.equal(r1.ok, true);
  assert.equal(r1.mode, 'playContext');
  assert.equal(r1.state.duration, 150.25);

  sonataState.position = 42.5;
  const r2 = await api.handle({ op: 'yaPlay', track: track(11), upcoming: [track(12)], alwaysStartZero: true });
  assert.equal(r2.ok, true);
  assert.equal(r2.mode, 'preloaded');
  assert.equal(r2.freshTrack, true);
  assert.equal(r2.state.position, 0);
  assert.equal(r2.state.duration, 200);
  assert.ok(actions.some(([name, arg]) => name === 'setEntityByIndex' && arg === 1));
  assert.ok(actions.some(([name, ids]) => name === 'injectNext' && ids[0] === '12'));

  assert.equal((await api.handle({ op: 'seek', value: 55 })).ok, true);
  assert.equal((await api.handle({ op: 'pause' })).ok, true);
  assert.equal((await api.handle({ op: 'now' })).playing, false);
  assert.equal((await api.handle({ op: 'toggle' })).ok, true);
  assert.equal((await api.handle({ op: 'now' })).playing, true);
});

test('Опрос Яндекса автоматически восстанавливает mediaElementError (не более 2 раз) и отслеживает смену трека', async () => {
  const ops = [];
  let response = { playing: false, sonataStatus: 'mediaElementError', activeKey: '301', position: 0, duration: 120 };
  const { ctx, run } = studio((cmd, p) => {
    ops.push(p.msg?.op || cmd);
    if (p.msg?.op === 'now') return response;
    return { ok: true };
  });
  ctx.t = track(301);
  run(`
    current = t; activePlaybackService = 'ya'; confirmed = true; generation = 5;
    timing(12, 120, true);
    let finished = 0;
    handleTrackFinished = () => { finished++; };
  `);
  await run('poll()');
  await run('poll()');
  await run('poll()');
  assert.equal(ops.filter(o => o === 'yaRecover').length, 2);

  response = { playing: true, sonataStatus: 'playing', activeKey: '302', title: 'Next', position: 0.2, duration: 150 };
  await run('poll()');
  assert.equal(run('finished'), 1);
});

test('Адаптивный оптимизатор CDN Яндекса выявляет зависший edge-узел, поднимает быстрое зеркало и кэширует решение', async () => {
  const probeCalls = [];
  const origFetch = async (url, init = {}) => {
    const u = new URL(String(url));
    if (u.pathname === '/resources/v2/file-info') {
      return new Response(JSON.stringify({
        trackId: '36173105',
        urls: [
          'https://ext-strm-edge-01.strm.yandex.net/track/a',
          'https://strm-mar-204.strm.yandex.net/track/a',
          'https://strm-mar-204.strm.yandex.net/track/a',
          'https://strm-m9-81.strm.yandex.net/track/a'
        ]
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.pathname === '/resources/v2/file-info/batch') {
      return new Response(JSON.stringify({
        fileInfos: [{
          trackId: '79668618',
          urls: [
            'https://ext-strm-edge-01.strm.yandex.net/track/b',
            'https://strm-mar-206.strm.yandex.net/track/b',
            'https://strm-spbmiran-31.strm.yandex.net/track/b'
          ]
        }]
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    probeCalls.push(u.host);
    if (u.host === 'ext-strm-edge-01.strm.yandex.net') {
      return new Promise((_, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    }
    return new Response(new Uint8Array(64), { status: 206 });
  };

  const ctx = vm.createContext({
    URL, console, location: new URL('https://music.yandex.ru/collection'),
    document: { cookie: '', body: { innerText: '' }, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] },
    MutationObserver: class { observe() {} disconnect() {} },
    setTimeout, clearTimeout, AbortController, Response, Headers, fetch: origFetch, navigator: {},
    HTMLInputElement: TestRangeInput, HTMLMediaElement: TestMediaElement,
    MouseEvent: class {}, Event: class {}
  });
  ctx.window = ctx;
  vm.runInContext(providerSource, ctx);

  // 1st file-info triggers one-time race probe and demotes stalled edge node
  const r1 = await ctx.fetch('https://api.music.yandex.ru/resources/v2/file-info?trackId=36173105');
  const d1 = await r1.json();
  assert.deepEqual(d1.urls.map(u => new URL(u).host), [
    'strm-mar-204.strm.yandex.net',
    'strm-m9-81.strm.yandex.net',
    'strm-mar-204.strm.yandex.net',
    'ext-strm-edge-01.strm.yandex.net'
  ]);
  const probesAfterFirst = probeCalls.length;
  assert.equal(probesAfterFirst, 2);

  // 2nd batch call reorders synchronously with zero extra probes using cached health + cluster
  const r2 = await ctx.fetch('https://api.music.yandex.ru/resources/v2/file-info/batch');
  const d2 = await r2.json();
  assert.deepEqual(d2.fileInfos[0].urls.map(u => new URL(u).host), [
    'strm-mar-206.strm.yandex.net',
    'strm-spbmiran-31.strm.yandex.net',
    'ext-strm-edge-01.strm.yandex.net'
  ]);
  assert.equal(probeCalls.length, probesAfterFirst);
});

test('Яндекс маскирует старую позицию при незагруженном audio и переключает зависшее зеркало по yaRecover', async () => {
  const sonataState = { status: 'buffering', position: 52.4, duration: 226.3, entityMeta: { id: '79668618', title: 'Only You', durationMs: 226290 } };
  const audioEl = {
    src: 'https://ext-strm-edge-01.strm.yandex.net/track/79668618',
    currentSrc: 'https://ext-strm-edge-01.strm.yandex.net/track/79668618',
    readyState: 0,
    currentTime: 0,
    buffered: { length: 0 }
  };
  const entity = {
    mediaSourceData: {
      data: {
        urls: [
          'https://ext-strm-edge-01.strm.yandex.net/track/79668618',
          'https://strm-mar-206.strm.yandex.net/track/79668618'
        ]
      }
    }
  };
  let reloaded = 0;
  const ap = {
    mediaController: { currentMediaPlayer: { value: { currentAudioElement: { value: audioEl } } } },
    queueController: { queue: { state: { currentEntity: { value: { entity } } } } },
    async reloadEntity() { reloaded++; }
  };
  const root = {
    __reactFiber$test: {
      memoizedProps: { value: { sonataState, playbackController: { getPlayback: k => k === 'MAIN' ? ap : null } } },
      return: null
    }
  };
  const api = provider('music.yandex.ru', '/collection', {
    body: { innerText: '', contains: el => el === root, firstElementChild: root },
    querySelector: q => q === 'footer' ? root : null,
    querySelectorAll: () => []
  });

  const st = await api.handle({ op: 'now' });
  assert.equal(st.position, 0);
  assert.equal(st.stalledMirror, true);

  const rec = await api.handle({ op: 'yaRecover', failoverMirror: true });
  assert.equal(rec.ok, true);
  assert.equal(reloaded, 1);
  assert.equal(new URL(entity.mediaSourceData.data.urls[0]).host, 'strm-mar-206.strm.yandex.net');
});

test('Опрос Яндекса автоматически вызывает failoverMirror после 2.6с зависшей буферизации', async () => {
  const calls = [];
  const { ctx, run } = studio((cmd, p) => {
    if (p?.msg?.op === 'now') {
      return { playing: true, sonataStatus: 'buffering', stalledMirror: true, activeKey: '401', position: 0, duration: 180 };
    }
    if (p?.msg?.op) calls.push(p.msg);
    return { ok: true };
  });
  ctx.t = track(401);
  run(`
    current = t; activePlaybackService = 'ya'; confirmed = true; generation = 9;
    yaRecoveryGeneration = 9; yaRecoveryCount = 0; yaStalledMirrorSince = 0;
  `);
  await run('poll()');
  assert.equal(calls.length, 0);
  run('yaStalledMirrorSince = Date.now() - 2700;');
  await run('poll()');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].op, 'yaRecover');
  assert.equal(calls[0].failoverMirror, true);
});

test('alwaysStartZero не перезапускает нормально стартовавший трек Яндекса, но сбрасывает облачное восстановление позиции', async () => {
  const seeks = [];
  let nowState = { playing: true, sonataStatus: 'playing', activeKey: '501', position: 0.5, duration: 200 };
  const { ctx, run } = studio((cmd, p) => {
    if (p?.msg?.op === 'now') return nowState;
    if (p?.msg?.op === 'seek') { seeks.push(p.msg.value); return { ok: true }; }
    return { ok: true };
  });
  ctx.t = track(501);
  run(`
    current = t; activePlaybackService = 'ya'; confirmed = true; generation = 11;
    alwaysStartZero = true; yaConfirmedAt = Date.now(); yaForceZeroUntil = yaConfirmedAt + 6000;
  `);
  await run('poll()');
  nowState = { playing: true, sonataStatus: 'playing', activeKey: '501', position: 2.8, duration: 200 };
  await run('poll()');
  assert.deepEqual(seeks, []);

  // Genuine restored cloud position (e.g. 48s right after start) still snaps to 0 once
  run('yaConfirmedAt = Date.now(); yaForceZeroUntil = yaConfirmedAt + 6000;');
  nowState = { playing: true, sonataStatus: 'playing', activeKey: '501', position: 48.0, duration: 200 };
  await run('poll()');
  assert.deepEqual(seeks, [0]);
});

test('LRC-парсер разбирает таймкоды, мульти-метки, проигрыш и находит активную строку караоке', () => {
  const { run } = studio(() => ({}));
  const lrc = [
    '[ti:Test Song]',
    '[00:08.00] Первая строка песни',
    '[00:12.50][00:30.00] Припев звучит ярко',
    '[00:17.00] '
  ].join('\n');
  const lines = run(`parseLrc(${JSON.stringify(lrc)}, 60)`);
  assert.equal(lines[0].instrumental, true);
  assert.equal(lines[0].time, 0);
  assert.equal(lines[1].text, 'Первая строка песни');
  assert.ok(lines[1].words.length === 3);
  assert.equal(lines[2].text, 'Припев звучит ярко');
  assert.equal(lines[2].time, 12.5);
  assert.equal(lines.at(-1).text, 'Припев звучит ярко');
  assert.equal(lines.at(-1).time, 30);

  assert.equal(run(`findActiveLyricIndex(parseLrc(${JSON.stringify(lrc)}, 60), 2.0)`), 0);
  assert.equal(run(`findActiveLyricIndex(parseLrc(${JSON.stringify(lrc)}, 60), 8.2)`), 1);
  assert.equal(run(`findActiveLyricIndex(parseLrc(${JSON.stringify(lrc)}, 60), 13.0)`), 2);
  assert.equal(run(`findActiveLyricIndex(parseLrc(${JSON.stringify(lrc)}, 60), 30.5)`), lines.length - 1);
});

test('Кнопка текста активируется только при наличии текста и игнорирует устаревший ответ старого трека', async () => {
  const slowOld = deferred();
  const { ctx, run } = studio((cmd, p) => {
    if (cmd === 'lyrics.fetch') {
      if (p.key === 'ya:701') return slowOld.promise;
      if (p.key === 'ya:702') return { found: true, synced: true, lrc: '[00:02.00] Привет мир\n[00:06.00] Вторая строка', plain: 'Привет мир\nВторая строка', provider: 'lrclib' };
      return { found: false };
    }
    return { ok: true };
  });
  ctx.t1 = track(701);
  ctx.t2 = track(702);
  ctx.t3 = track(703);

  run('current = t1');
  const pOld = run('loadTrackLyrics(t1)');
  run('current = t2');
  await run('loadTrackLyrics(t2)');
  slowOld.resolve({ found: false });
  await pOld;

  assert.equal(run("$('lyricsBtn').disabled"), false);
  assert.equal(run("$('lyricsBtn').classList.contains('has-sync')"), true);
  assert.equal(run('lyricsCurrentState.key'), 'ya:702');

  run('current = t3');
  await run('loadTrackLyrics(t3)');
  assert.equal(run("$('lyricsBtn').disabled"), true);
  assert.equal(run("$('lyricsBtn').classList.contains('has-lyrics')"), false);
});

test('Караоке переключает режимы Гибрид / Весь экран, подсвечивает слова и перематывает по клику на строку', async () => {
  let savedPrefs = null;
  const sought = [];
  const { ctx, run } = studio((cmd, p) => {
    if (cmd === 'lyrics.fetch') {
      return {
        found: true,
        synced: true,
        lrc: '[00:01.00] Свет горит ярко\n[00:05.00] Музыка звучит снова',
        plain: 'Свет горит ярко\nМузыка звучит снова',
        provider: 'lrclib'
      };
    }
    if (cmd === 'state.savePrefs') savedPrefs = p;
    return { ok: true };
  });
  ctx.t = track(801);
  ctx.sought = sought;
  run('current = t; duration = 120; displayElapsed = 2.0; seekToSeconds = sec => { sought.push(sec); };');
  await run('loadTrackLyrics(t)');
  run('openLyricsStage()');

  assert.equal(run('lyricsOpen'), true);
  assert.equal(run("$('lyricsStage').dataset.layout"), 'hybrid');
  assert.equal(run('lyricsActiveIndex'), 0);

  // Switch to Fullscreen mode and verify pref persistence
  run("$('lyricsModeFull').onclick()");
  await Promise.resolve();
  assert.equal(run("$('lyricsStage').dataset.layout"), 'full');
  assert.equal(savedPrefs.lyricsLayout, 'full');

  // Click second lyric line -> seeks to 5.0s
  run('lyricsLineEls[1].el.onclick()');
  assert.deepEqual(sought, [5]);

  // Advance playback into second line and verify active highlight moves
  run('displayElapsed = 6.2; updateKaraokeFrame(performance.now());');
  assert.equal(run('lyricsActiveIndex'), 1);
  assert.equal(run('lyricsLineEls[0].el.classList.contains("is-past")'), true);
  assert.equal(run('lyricsLineEls[1].el.classList.contains("is-active")'), true);

  run('closeLyricsStage()');
  assert.equal(run('lyricsOpen'), false);
});

test('Караоке показывает отсчёт до начала слов (включая 3-2-1) и плавно заливает слова без мигания', async () => {
  const { ctx, run } = studio(cmd => {
    if (cmd === 'lyrics.fetch') {
      return {
        found: true,
        synced: true,
        lrc: '[00:10.00] Первый куплет пошёл\n[00:14.00] Вторая строка',
        plain: 'Первый куплет пошёл\nВторая строка',
        provider: 'lrclib'
      };
    }
    return { ok: true };
  });
  ctx.t = track(802);
  run('current = t; duration = 120; playing = true; displayElapsed = 2.0;');
  await run('loadTrackLyrics(t)');
  run('openLyricsStage()');

  // At t=2.0s before first line at 10.0s -> intro countdown "Слова через 8 с"
  assert.equal(run('lyricsActiveIndex'), 0);
  assert.equal(run('lyricsLineEls[0].line.intro'), true);
  assert.equal(run('lyricsLineEls[0].badgeEl.textContent'), 'Слова через 8 с');
  assert.equal(run('lyricsLineEls[0].numEl.classList.contains("hidden")'), true);

  // At t=7.8s (2.2s remaining) -> final 3-2-1 countdown badge shows "3"
  run('displayElapsed = 7.8; updateKaraokeFrame(performance.now());');
  assert.equal(run('lyricsLineEls[0].badgeEl.textContent'), 'Слова через');
  assert.equal(run('lyricsLineEls[0].numEl.classList.contains("hidden")'), false);
  assert.equal(run('lyricsLineEls[0].numEl.textContent'), '3');

  // At t=9.4s (0.6s remaining) -> "1"
  run('displayElapsed = 9.4; updateKaraokeFrame(performance.now());');
  assert.equal(run('lyricsLineEls[0].numEl.textContent'), '1');

  // At t=11.5s -> inside line 1, continuous --wp sweep without class-flipping is-sung/is-singing
  const wpWrites = [];
  ctx.wpWrites = wpWrites;
  run('lyricsLineEls[1].spans.forEach((s, i) => { s.style.setProperty = (k, v) => { if (k === "--wp") wpWrites.push([i, v]); }; });');
  run('displayElapsed = 11.5; updateKaraokeFrame(performance.now());');
  assert.equal(run('lyricsActiveIndex'), 1);
  assert.equal(run('lyricsLineEls[1].spans[0].classList.contains("is-sung")'), false);
  assert.equal(run('lyricsLineEls[1].spans[0].classList.contains("is-singing")'), false);
  assert.equal(wpWrites.find(([i]) => i === 0)?.[1], '114.0%');
});
