(() => {
  if (window.__resonanceProvider) return;

  const host = location.hostname;
  const ya = host === 'music.yandex.ru' || host.endsWith('.yandex.ru');
  const sc = host === 'soundcloud.com' || host.endsWith('.soundcloud.com');
  const sp = host === 'open.spotify.com' || host.endsWith('.spotify.com');
  const source = ya ? 'ya' : sc ? 'sc' : sp ? 'sp' : 'unknown';

  // Adaptive Yandex CDN mirror optimizer: detects stalled/slow regional edge caches and promotes fast Yandex mirrors
  const YA_CDN_TTL_MS = 20 * 60 * 1000;
  const YA_CDN_STORAGE_KEY = 'resonance:ya:cdnHealth:v1';
  const yaCdnHealth = new Map();
  const yaInFlightProbes = new Map();

  function yaCdnStorage() {
    try {
      if (typeof localStorage !== 'undefined') return localStorage;
    } catch {}
    try {
      if (typeof sessionStorage !== 'undefined') return sessionStorage;
    } catch {}
    return null;
  }

  function yaHostOf(url) {
    if (typeof url !== 'string' || !url) return '';
    try { return new URL(url).host.toLowerCase(); } catch { return ''; }
  }

  function yaClusterOf(h) {
    return h ? h.replace(/-\d+(?=\.)/, '') : '';
  }

  function yaLoadCdnHealth() {
    if (!ya) return;
    try {
      const store = yaCdnStorage();
      const raw = store && store.getItem(YA_CDN_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      const nowMs = Date.now();
      for (const [k, v] of Object.entries(parsed || {})) {
        if (v && (v.state === 'fast' || v.state === 'slow') && nowMs - Number(v.at || 0) < YA_CDN_TTL_MS) {
          yaCdnHealth.set(k, { state: v.state, rttMs: Number(v.rttMs) || 0, at: Number(v.at) });
        }
      }
    } catch {}
  }

  function yaSaveCdnHealth() {
    if (!ya) return;
    try {
      const store = yaCdnStorage();
      if (!store) return;
      const nowMs = Date.now();
      const out = {};
      for (const [k, v] of yaCdnHealth.entries()) {
        if (nowMs - v.at < YA_CDN_TTL_MS) out[k] = v;
      }
      store.setItem(YA_CDN_STORAGE_KEY, JSON.stringify(out));
    } catch {}
  }

  function yaMarkHost(h, state, rttMs = 0) {
    if (!h) return;
    const at = Date.now();
    yaCdnHealth.set(h, { state, rttMs: Math.max(0, Math.round(rttMs)), at });
    if (state === 'fast') {
      const cluster = yaClusterOf(h);
      if (cluster && cluster !== h) {
        const prev = yaCdnHealth.get('cluster:' + cluster);
        if (!prev || at - prev.at >= YA_CDN_TTL_MS || rttMs < prev.rttMs) {
          yaCdnHealth.set('cluster:' + cluster, { state: 'fast', rttMs: Math.max(0, Math.round(rttMs)), at });
        }
      }
    }
    yaSaveCdnHealth();
  }

  function yaGetHostHealth(h) {
    if (!h) return null;
    const nowMs = Date.now();
    const exact = yaCdnHealth.get(h);
    if (exact && nowMs - exact.at < YA_CDN_TTL_MS) return exact;
    const cluster = yaClusterOf(h);
    if (cluster && cluster !== h) {
      const cEntry = yaCdnHealth.get('cluster:' + cluster);
      if (cEntry && cEntry.state === 'fast' && nowMs - cEntry.at < YA_CDN_TTL_MS) return cEntry;
    }
    return null;
  }

  function yaOrderMirrorUrls(urls) {
    if (!Array.isArray(urls) || urls.length < 2) return Array.isArray(urls) ? urls : [];
    const fast = [];
    const unknown = [];
    const slow = [];
    urls.forEach((url, idx) => {
      const h = yaHostOf(url);
      const info = yaGetHostHealth(h);
      const item = { url, host: h, idx, rttMs: info?.rttMs ?? 0 };
      if (info?.state === 'slow') slow.push(item);
      else if (info?.state === 'fast') fast.push(item);
      else unknown.push(item);
    });
    fast.sort((a, b) => (a.rttMs - b.rttMs) || (a.idx - b.idx));
    const splitUnique = list => {
      const seen = new Set();
      const primary = [];
      const dups = [];
      for (const item of list) {
        if (item.host && !seen.has(item.host)) {
          seen.add(item.host);
          primary.push(item.url);
        } else {
          dups.push(item.url);
        }
      }
      return { primary, dups };
    };
    const f = splitUnique(fast);
    const u = splitUnique(unknown);
    const s = splitUnique(slow);
    return [...f.primary, ...u.primary, ...f.dups, ...u.dups, ...s.primary, ...s.dups];
  }

  function yaProbeMirrorPair(primaryUrl, altUrl, origFetch) {
    const primaryHost = yaHostOf(primaryUrl);
    const altHost = yaHostOf(altUrl);
    if (!primaryHost || !altHost || primaryHost === altHost) return Promise.resolve();
    if (yaInFlightProbes.has(primaryHost)) return yaInFlightProbes.get(primaryHost);

    const probe = new Promise(resolve => {
      const ctrlA = typeof AbortController === 'function' ? new AbortController() : null;
      const ctrlB = typeof AbortController === 'function' ? new AbortController() : null;
      const startedAt = Date.now();
      let settled = false;
      let altWon = false;
      let primaryFailed = false;
      let graceTimer = null;

      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(hardTimer);
        clearTimeout(graceTimer);
        try { ctrlA?.abort(); } catch {}
        try { ctrlB?.abort(); } catch {}
        resolve();
      };

      const hardTimer = setTimeout(finish, 900);

      const probeOne = (url, ctrl) => {
        const t0 = Date.now();
        return Promise.resolve()
          .then(() => origFetch(url, {
            method: 'GET',
            headers: { Range: 'bytes=0-1023' },
            cache: 'no-store',
            ...(ctrl ? { signal: ctrl.signal } : {})
          }))
          .then(async resp => {
            if (!resp || (!resp.ok && resp.status !== 206)) return { ok: false, rttMs: Date.now() - t0 };
            if (typeof resp.arrayBuffer === 'function') await resp.arrayBuffer();
            return { ok: true, rttMs: Date.now() - t0 };
          })
          .catch(() => ({ ok: false, rttMs: Date.now() - t0 }));
      };

      probeOne(primaryUrl, ctrlA).then(res => {
        if (settled) return;
        if (res.ok) {
          yaMarkHost(primaryHost, 'fast', res.rttMs);
          finish();
        } else {
          primaryFailed = true;
          if (altWon) {
            yaMarkHost(primaryHost, 'slow', res.rttMs);
            finish();
          }
        }
      });

      probeOne(altUrl, ctrlB).then(res => {
        if (settled) return;
        if (res.ok) {
          altWon = true;
          yaMarkHost(altHost, 'fast', res.rttMs);
          if (primaryFailed) {
            yaMarkHost(primaryHost, 'slow', Date.now() - startedAt);
            finish();
            return;
          }
          const remaining = Math.max(0, 880 - (Date.now() - startedAt));
          const graceMs = Math.min(260, remaining);
          graceTimer = setTimeout(() => {
            if (settled) return;
            yaMarkHost(primaryHost, 'slow', Date.now() - startedAt);
            finish();
          }, graceMs);
        }
      });
    }).finally(() => {
      yaInFlightProbes.delete(primaryHost);
    });

    yaInFlightProbes.set(primaryHost, probe);
    return probe;
  }

  function yaFindFileInfoEntries(payload, out = []) {
    if (!payload || typeof payload !== 'object') return out;
    if (Array.isArray(payload.urls)) out.push(payload);
    if (Array.isArray(payload.fileInfos)) {
      for (const item of payload.fileInfos) yaFindFileInfoEntries(item, out);
    }
    if (payload.downloadInfo && typeof payload.downloadInfo === 'object') {
      yaFindFileInfoEntries(payload.downloadInfo, out);
    }
    if (payload.result && typeof payload.result === 'object') {
      yaFindFileInfoEntries(payload.result, out);
    }
    return out;
  }

  async function yaOptimizeFileInfoPayload(payload, origFetch) {
    const entries = yaFindFileInfoEntries(payload).filter(e => Array.isArray(e.urls) && e.urls.length >= 2);
    if (!entries.length) return false;

    const probes = [];
    for (const entry of entries) {
      const firstUrl = entry.urls[0];
      const firstHost = yaHostOf(firstUrl);
      if (!firstHost || yaGetHostHealth(firstHost)) continue;
      const altUrl = entry.urls.find(u => {
        const h = yaHostOf(u);
        return h && h !== firstHost && yaGetHostHealth(h)?.state !== 'slow';
      });
      if (altUrl) probes.push(yaProbeMirrorPair(firstUrl, altUrl, origFetch));
    }
    if (probes.length) await Promise.all(probes);

    let changed = false;
    for (const entry of entries) {
      const ordered = yaOrderMirrorUrls(entry.urls);
      if (ordered.length === entry.urls.length && ordered.some((u, i) => u !== entry.urls[i])) {
        entry.urls = ordered;
        if (typeof entry.url === 'string' && ordered[0]) entry.url = ordered[0];
        changed = true;
      }
    }
    return changed;
  }

  if (ya && typeof window.fetch === 'function') {
    yaLoadCdnHealth();
    const origFetch = window.fetch;
    const fileInfoPattern = /\/(?:resources\/v\d+\/file-info(?:\/batch)?|get-file-info)(?:[/?#]|$)/i;
    window.fetch = function (input, init) {
      const rawUrl = typeof input === 'string' ? input : (input?.url || '');
      const promise = origFetch.apply(this, arguments);
      if (!fileInfoPattern.test(rawUrl)) return promise;
      return promise.then(async resp => {
        if (!resp || !resp.ok || typeof resp.clone !== 'function') return resp;
        try {
          const data = await resp.clone().json();
          const changed = await yaOptimizeFileInfoPayload(data, origFetch);
          if (!changed || typeof Response !== 'function') return resp;
          const headers = typeof Headers === 'function' ? new Headers(resp.headers || undefined) : undefined;
          if (headers) {
            headers.delete('content-length');
            headers.delete('content-encoding');
            if (!headers.has('content-type')) headers.set('content-type', 'application/json; charset=utf-8');
          }
          const rewritten = new Response(JSON.stringify(data), {
            status: resp.status,
            statusText: resp.statusText,
            ...(headers ? { headers } : {})
          });
          if (resp.url) {
            try { Object.defineProperty(rewritten, 'url', { value: resp.url }); } catch {}
          }
          return rewritten;
        } catch {
          return resp;
        }
      });
    };
  }

  const $$ = (q, root = document) => Array.from(root.querySelectorAll(q));
  const delay = ms => new Promise(ok => setTimeout(ok, ms));
  const clean = s => String(s ?? '').replace(/\s+/g, ' ').trim();
  const normalizeTitle = s => clean(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

  const emit = payload => {
    try {
      window.webkit?.messageHandlers?.resonanceProvider?.postMessage(payload);
    } catch {}
  };

  const trackLinks = ya
    ? 'a[aria-label^="Трек "],a[href*="/track/"]'
    : sc
      ? 'a.soundTitle__title,a.trackItem__trackTitle,a.activity__trackTitle'
      : 'a[href^="/track/"],a[href*="highlight=spotify:track:"]';

  const artistLinks = ya
    ? 'a[href*="/artist/"]'
    : sc
      ? '.soundTitle__username,.trackItem__username,.activity__username'
      : 'a[href^="/artist/"]';

  function upgradeArt(url) {
    if (!url || !url.startsWith('https://')) return '';
    if (ya) return url.replace(/\/\d+x\d+$/, '/200x200');
    if (sc) return url.replace(/-(t50x50|large|t120x120|t300x300)\./, '-t500x500.');
    return url;
  }

  function rowFor(link) {
    const direct = link.closest(
      '[data-testid="tracklist-row"],[data-testid="card"],.soundList__item,.trackItem,.sound,.searchList__item,[class*="Track_root"],[class*="TrackPlaylist_root"],[class*="HorizontalCardContainer"]'
    );
    if (direct) return direct;
    for (let n = link.parentElement, i = 0; n && i < 12; n = n.parentElement, i++) {
      if (
        n.querySelector(artistLinks) &&
        new Set($$(trackLinks, n).map(x => x.href).filter(Boolean)).size <= 2
      ) {
        return n;
      }
    }
    return link.parentElement?.parentElement || document.body;
  }

  function spTrackIdFromHref(href) {
    try {
      const u = new URL(href, location.origin);
      const m1 = u.pathname.match(/\/track\/([A-Za-z0-9]{10,})/);
      if (m1) return m1[1];
      const hl = u.searchParams.get('highlight') || '';
      const m2 = hl.match(/spotify:track:([A-Za-z0-9]{10,})/);
      if (m2) return m2[1];
    } catch {}
    return '';
  }

  function urlKey(s) {
    if (sp) return spTrackIdFromHref(s);
    try {
      const u = new URL(s);
      return (
        u.pathname.match(/\/track\/(\d+)/)?.[1] ||
        u.searchParams.get('activeTrack') ||
        u.pathname.replace(/\/$/, '')
      );
    } catch {
      return '';
    }
  }

  function collect(root = document) {
    const found = new Map();
    for (const a of $$(trackLinks, root)) {
      if (!a.href) continue;
      let parsed;
      try {
        parsed = new URL(a.href);
      } catch {
        continue;
      }
      if (parsed.origin !== location.origin) continue;
      if (a.closest('footer,[class*="PlayerBar"],[class*="SonataControls"],.playControls,[data-testid="now-playing-bar"],aside,nav')) continue;
      if (sc && /^\/(you|discover|feed|charts|stream|upload|signin|login|search|people|tags|welcome)(\/|$)/.test(parsed.pathname)) continue;
      if (sc && parsed.pathname.split('/').filter(Boolean).length < 2) continue;

      const title = clean((a.getAttribute('aria-label') || a.textContent).replace(/^Трек\s+/, ''));
      if (!title) continue;

      const row = rowFor(a);
      const artist = [...new Set($$(artistLinks, row).map(el => clean(el.textContent)).filter(Boolean))].join(', ');

      let rawArt = '';
      const spCard = sp ? (row.closest('[data-encore-id="card"], [data-testid="card"], [role="group"]') || row.parentElement?.parentElement) : null;
      const imgs = [...$$('img', row), ...(spCard ? $$('img', spCard) : [])];
      const bestImg = imgs.find(im => /scdn\.co|yandex|sndcdn/i.test(im.currentSrc || im.src || '')) || imgs[0];
      rawArt = bestImg?.currentSrc || bestImg?.src || '';
      if (!rawArt) {
        const bgCandidates = $$('.sc-artwork, span[role="img"], [style*="background-image"]', row);
        for (const bgEl of bgCandidates) {
          const compBg = bgEl.style?.backgroundImage || getComputedStyle(bgEl).backgroundImage || '';
          const m = compBg.match(/url\(["']?(https:[^"')]+)/);
          if (m && m[1]) {
            rawArt = m[1];
            break;
          }
        }
      }

      const art = upgradeArt(rawArt);
      const key = urlKey(a.href);
      if (!key) continue;

      parsed.hash = '';
      const activeId = parsed.searchParams.get('activeTrack');
      parsed.search = '';
      if (ya && activeId) parsed.searchParams.set('activeTrack', activeId);
      const canonicalUrl = sp ? `${location.origin}/track/${key}` : parsed.href;
      const t = {
        source,
        title,
        artist,
        art,
        url: canonicalUrl,
        key: source + ':' + key,
        ...(sp ? { trackId: key, uri: 'spotify:track:' + key } : {})
      };
      const prev = found.get(key);
      if (!prev || (!prev.artist && artist) || (!prev.art && art)) {
        found.set(key, t);
      }
    }
    return [...found.values()];
  }

  // MARK: - SoundCloud Direct API v2 Integration

  function scHydration() {
    const h = Array.isArray(window.__sc_hydration) ? window.__sc_hydration : [];
    const me = h.find(x => x?.hydratable === 'meUser')?.data || null;
    const cid = h.find(x => x?.hydratable === 'apiClient')?.data?.id || '';
    const oauthMatch = document.cookie.match(/(?:^|;\s*)oauth_token=([^;]+)/);
    let oauth = '';
    if (oauthMatch) {
      try { oauth = decodeURIComponent(oauthMatch[1]); } catch {}
    }
    const headers = oauth ? { Authorization: 'OAuth ' + oauth } : {};
    return { me, cid, oauth, headers };
  }

  function scMapTrack(raw, liked = false) {
    if (!raw || !raw.permalink_url || !raw.title) return null;
    let parsed;
    try {
      parsed = new URL(raw.permalink_url);
    } catch {
      return null;
    }
    if (parsed.origin !== 'https://soundcloud.com') return null;
    const key = parsed.pathname.replace(/\/$/, '');
    if (!key) return null;
    const rawArt = raw.artwork_url || raw.user?.avatar_url || '';
    return {
      source: 'sc',
      key: 'sc:' + key,
      trackId: raw.id ? String(raw.id) : undefined,
      title: clean(raw.title),
      artist: clean(raw.user?.username || ''),
      art: upgradeArt(rawArt),
      url: parsed.origin + parsed.pathname,
      duration: Math.max(Number(raw.duration) || 0, Number(raw.full_duration) || 0) / 1000 || undefined,
      playbackAccess: ['playable', 'preview', 'blocked'].includes(raw.access) ? raw.access : undefined,
      waveformUrl: typeof raw.waveform_url === 'string' && raw.waveform_url.startsWith('https://') ? raw.waveform_url : undefined,
      liked
    };
  }

  async function scRequest(url, headers, method = 'GET') {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(url, { headers, method, signal: controller.signal });
      return {
        ok: response.ok,
        status: response.status,
        data: response.ok && method === 'GET' ? await response.json() : null
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  async function scFetchDiscover(cid, headers) {
    if (!cid) return [];
    const tracks = new Map();
    const addRaw = raw => {
      const mapped = scMapTrack(raw, false);
      if (mapped && !tracks.has(mapped.key)) tracks.set(mapped.key, mapped);
    };

    try {
      const r = await scRequest(`https://api-v2.soundcloud.com/mixed-selections?client_id=${encodeURIComponent(cid)}&limit=6`, headers);
      if (r.ok) {
        const j = r.data;
        const playlistIds = [];
        for (const sec of j.collection || []) {
          for (const item of sec.items?.collection || []) {
            if (item.kind === 'track') addRaw(item);
            else if (item.kind === 'playlist' || item.kind === 'system-playlist') {
              if (Array.isArray(item.tracks)) {
                for (const tr of item.tracks) {
                  if (tr && tr.title && tr.permalink_url) addRaw(tr);
                }
              }
              if (item.uri && playlistIds.length < 2) playlistIds.push(item.uri);
            }
          }
        }
        if (tracks.size < 12 && playlistIds.length) {
          for (const uri of playlistIds) {
            try {
              const pr = await scRequest(`https://api-v2.soundcloud.com/resolve?url=${encodeURIComponent(uri)}&client_id=${encodeURIComponent(cid)}`, headers);
              if (pr.ok) {
                const pj = pr.data;
                for (const tr of pj.tracks || []) {
                  if (tr && tr.title && tr.permalink_url) addRaw(tr);
                }
              }
            } catch {}
          }
        }
      }
    } catch {}

    // Guaranteed fallback so SoundCloud Discovery always has rich playable tracks
    if (tracks.size < 10) {
      for (const q of ['electronic chill', 'hip hop beat', 'indie synth']) {
        if (tracks.size >= 24) break;
        try {
          const sr = await scRequest(`https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(q)}&client_id=${encodeURIComponent(cid)}&limit=10`, headers);
          if (sr.ok) {
            const sj = sr.data;
            for (const tr of sj.collection || []) addRaw(tr);
          }
        } catch {}
      }
    }

    return [...tracks.values()].slice(0, 30);
  }

  async function scLibrary() {
    for (let i = 0; i < 20; i++) {
      const h = scHydration();
      if (h.cid && (h.me?.id || document.querySelector('.header__login'))) break;
      await delay(200);
    }
    const { me, cid, headers } = scHydration();
    const discovery = scFetchDiscover(cid, headers);

    if (!me || !me.id) {
      return {
        state: document.querySelector('.header__login') ? 'login' : 'unknown',
        detail: 'Не удалось прочитать профиль SoundCloud.',
        discover: await discovery
      };
    }

    const items = new Map();
    const account = clean(me.username || me.full_name || me.permalink || 'SoundCloud');
    let next = new URL(`https://api-v2.soundcloud.com/users/${me.id}/track_likes?limit=200`);
    const visited = new Set();
    let complete = false;
    let requiresLogin = false;
    while (cid && next && next.origin === 'https://api-v2.soundcloud.com') {
      next.searchParams.set('client_id', cid);
      if (visited.has(next.href)) break;
      visited.add(next.href);
      try {
        const response = await scRequest(next.href, headers);
        if (response.status === 401) requiresLogin = true;
        if (!response.ok) break;
        const page = response.data;
        if (!Array.isArray(page.collection)) break;
        for (const entry of page.collection) {
          const track = scMapTrack(entry?.track || entry, true);
          if (track) items.set(track.key, track);
        }
        emit({ type: 'scanProgress', source: 'sc', count: items.size });
        if (!page.next_href) {
          complete = true;
          break;
        }
        next = new URL(page.next_href, next);
      } catch {
        break;
      }
    }
    return {
      state: complete ? 'ready' : requiresLogin ? 'login' : items.size ? 'partial' : 'unknown',
      account: requiresLogin ? '' : account, items: [...items.values()], discover: await discovery,
      detail: 'Не удалось загрузить список лайков SoundCloud.'
    };
  }

  async function scSearch(query) {
    for (let i = 0; i < 15; i++) {
      const h = scHydration();
      if (h.cid) break;
      await delay(150);
    }
    const { cid, headers } = scHydration();
    if (cid && query) {
      try {
        const r = await scRequest(
          `https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(query)}&client_id=${encodeURIComponent(cid)}&limit=25`,
          headers
        );
        if (r.ok) {
          const j = r.data;
          const items = (j.collection || []).map(tr => scMapTrack(tr, false)).filter(Boolean);
          return { items, state: '' };
        }
      } catch {}
    }
    return location.pathname.startsWith('/search')
      ? { items: collect(), state: status('search') }
      : { error: 'Поиск SoundCloud не загрузился.' };
  }

  async function scToggleLike(trackId, like) {
    for (let i = 0; i < 15; i++) {
      const h = scHydration();
      if (h.cid && h.me) break;
      await delay(150);
    }
    const { me, cid, headers } = scHydration();
    if (!me?.id || !cid || !trackId) return { ok: false, error: 'login' };
    try {
      const r = await scRequest(
        `https://api-v2.soundcloud.com/users/${me.id}/track_likes/${encodeURIComponent(trackId)}?client_id=${encodeURIComponent(cid)}`,
        headers, like ? 'PUT' : 'DELETE'
      );
      return { ok: r.ok, status: r.status, error: r.status === 401 ? 'login' : undefined };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  }

  // MARK: - Auth Status & Scrollers

  function status(purpose = '') {
    if (host.startsWith('passport.yandex') || host.startsWith('accounts.spotify')) return 'login';
    const body = document.body?.innerText || '';
    if (ya) {
      if (purpose === 'scan' && (location.pathname === '/' || location.pathname === '')) return 'login';
      const hasPassportLink = Boolean(document.querySelector('a[href*="passport.yandex"]'));
      const hasLoginBtn = $$('a,button').some(el => /^Войти$/i.test(clean(el.textContent)));
      if ((hasPassportLink || hasLoginBtn) && !document.querySelector('a[href*="/playlists/lk."]')) {
        if (location.pathname === '/' || location.pathname === '/collection' || /Войдите|Войти в аккаунт|слушать без ограничений/i.test(body)) {
          return 'login';
        }
      }
    }
    if (sc) {
      const { me } = scHydration();
      if (me?.id || (document.querySelector('.header__userNavUsernameButton') && !document.querySelector('.header__login'))) {
        return '';
      }
      if (/^\/(signin|login)/.test(location.pathname)) return 'login';
      if (purpose === 'scan') return 'login';
    }
    if (sp) {
      if (document.querySelector('[data-testid="login-button"]')) return 'login';
    }
    return '';
  }

  function scroller(root = document) {
    if (sp) {
      const vp = document.querySelector('[data-overlayscrollbars-viewport], .main-view-container__scroll-node');
      if (vp && vp.scrollHeight > vp.clientHeight + 20) return vp;
    }
    const a = root.querySelector(trackLinks);
    for (let n = a?.parentElement; n; n = n.parentElement) {
      if (n.clientHeight > 100 && n.scrollHeight > n.clientHeight + 30 && /auto|scroll/.test(getComputedStyle(n).overflowY)) {
        return n;
      }
    }
    return document.scrollingElement || document.documentElement;
  }

  function collectionCount(link) {
    for (let n = link; n && n !== document.body; n = n.parentElement) {
      const match = n.innerText?.match(/([\d\s\u00a0]+)\s+трек(?:ов|а)?(?:\s|$)/i);
      if (match) return Number(match[1].replace(/\D/g, ''));
    }
    return null;
  }

  async function likedPlaylist(expected) {
    const selector = '[aria-label^="Список треков плейлиста"], main';
    for (let i = 0; i < 60 && !document.querySelector(selector)?.querySelector(trackLinks); i++) {
      await delay(200);
    }
    const root = document.querySelector('[aria-label^="Список треков плейлиста"]') || document.querySelector('main');
    if (!root) return { state: 'unknown', items: [], detail: 'Не удалось прочитать список «Мне нравится».' };

    const s = scroller(root);
    const items = new Map();
    let lastReported = 0;
    let reachedEnd = false;

    function capture() {
      for (const t of collect(root)) {
        const old = items.get(t.key);
        if (!old || (!old.art && t.art) || (!old.artist && t.artist)) {
          items.set(t.key, t);
        }
      }
      if (items.size - lastReported >= 15) {
        lastReported = items.size;
        emit({ type: 'scanProgress', source, count: items.size, expected: expected || 0 });
      }
    }

    const observer = new MutationObserver(capture);
    observer.observe(root, { childList: true, subtree: true });
    try {
      s.scrollTop = 0;
      await delay(280);
      capture();
      for (let pass = 0; pass < 2; pass++) {
        const forward = pass % 2 === 0;
        const stride = Math.max(70, Math.round(s.clientHeight * (pass === 0 ? 0.42 : 0.35)));
        let edge = 0;
        for (let i = 0; i < 2000; i++) {
          capture();
          if (expected && items.size >= expected) break;
          const previous = s.scrollTop;
          const next = Math.max(0, Math.min(s.scrollHeight - s.clientHeight, previous + (forward ? stride : -stride)));
          s.scrollTop = next;
          await delay(previous === next ? 240 : 145);
          if (Math.abs(s.scrollTop - previous) < 1) {
            if (++edge >= 5) {
              if (forward && s.scrollTop + s.clientHeight >= s.scrollHeight - 2) reachedEnd = true;
              break;
            }
          } else {
            edge = 0;
          }
        }
        capture();
        if (!expected || items.size >= expected) break;
      }
    } finally {
      observer.disconnect();
    }

    emit({ type: 'scanProgress', source, count: items.size, expected: expected || items.size });
    const complete = expected != null ? items.size >= expected : reachedEnd && items.size > 0;
    return { state: complete ? (items.size ? 'ready' : 'empty') : items.size || expected > 0 ? 'partial' : 'unknown', items: [...items.values()], expected };
  }

  async function spLibrary() {
    for (let i = 0; i < 24; i++) {
      if (document.querySelector('[data-testid="login-button"], [data-testid="user-widget-link"], [data-testid="tracklist-row"]')) break;
      await delay(220);
    }

    if (document.querySelector('[data-testid="login-button"]')) {
      // Even logged out, Spotify Home displays real popular tracks we can surface in Discover!
      const discover = collect().slice(0, 24);
      return { state: 'login', items: [], discover };
    }

    const userEl = document.querySelector('[data-testid="user-widget-link"]');
    const avatarAlt = clean(userEl?.querySelector('img')?.getAttribute('alt') || document.querySelector('[data-testid="user-widget-avatar"]')?.getAttribute('title') || '');
    const rawUser = clean(userEl?.getAttribute('aria-label') || userEl?.getAttribute('title') || userEl?.textContent || 'Spotify');
    const account = avatarAlt && avatarAlt.length < 24 ? avatarAlt : (rawUser.length > 20 && /^[a-z0-9]{18,}$/i.test(rawUser) ? 'Spotify' : rawUser);

    if (!location.pathname.match(/\/collection\/tracks\/?$/)) return { state: 'unknown' };
    const root = document.querySelector('main') || document;
    let reachedEnd = false;
    const items = new Map();
    let lastReported = 0;
    const capture = () => {
      for (const t of collect(root)) {
        const old = items.get(t.key);
        if (!old || (!old.art && t.art) || (!old.artist && t.artist)) {
          items.set(t.key, { ...t, liked: true });
        }
      }
      if (items.size - lastReported >= 15) {
        lastReported = items.size;
        emit({ type: 'scanProgress', source: 'sp', count: items.size, expected: 0 });
      }
    };

    const observer = new MutationObserver(capture);
    observer.observe(root, { childList: true, subtree: true });
    try {
      const s = scroller(root);
      let edge = 0;
      for (let step = 0; step < 300 && items.size < 4000; step++) {
        capture();
        if (!s) break;
        const prev = s.scrollTop;
        const next = Math.min(s.scrollHeight - s.clientHeight, prev + Math.max(240, Math.round(s.clientHeight * 0.65)));
        s.scrollTop = next;
        await delay(prev === next ? 240 : 130);
        if (Math.abs(s.scrollTop - prev) < 1) {
          if (++edge >= 5) {
            reachedEnd = s.scrollTop + s.clientHeight >= s.scrollHeight - 2;
            break;
          }
        } else {
          edge = 0;
        }
      }
      capture();
    } finally {
      observer.disconnect();
    }

    const empty = userEl && /liked songs will appear|songs you like|понравившиеся треки появятся|понравится трек/i.test(root.innerText || '');
    return { state: items.size ? (reachedEnd ? 'ready' : 'partial') : empty ? 'empty' : 'unknown', account, items: [...items.values()], discover: [] };
  }

  async function library(expected) {
    if (sc) return await scLibrary();
    if (sp) return await spLibrary();

    if (status('scan') === 'login') return { state: 'login', items: [] };

    if (ya && /^\/collection\/?$/.test(location.pathname)) {
      let likes = null;
      for (let i = 0; i < 35 && !likes; i++) {
        if (status('scan') === 'login') return { state: 'login', items: [] };
        likes = $$('a[href*="/playlists/lk."],a[href]').find(
          a =>
            a.pathname.startsWith('/playlists/lk.') ||
            clean(a.textContent) === 'Мне нравится' ||
            a.getAttribute('aria-label') === 'Мне нравится'
        );
        if (!likes) await delay(220);
      }
      if (likes) return { goto: likes.href, expected: collectionCount(likes) };
      return { state: status('scan') || 'unknown', items: [], detail: 'Яндекс ещё не показал плейлист «Мне нравится».' };
    }

    if (ya && location.pathname.startsWith('/playlists/lk.')) {
      return likedPlaylist(expected);
    }

    return { state: 'unknown', items: [] };
  }

  // MARK: - Playback Controls (Yandex / Fallback SC / SP)

  function label(b) {
    return [b.getAttribute('aria-label'), b.title, b.textContent].filter(Boolean).join(' ').trim();
  }

  const buttons = (root = document) => $$('button,[role="button"],.sc-button-play', root);

  function soundCloudTrackDocument(track) {
    const key = urlKey(track.url);
    for (const frame of $$('iframe[src]')) {
      try {
        const url = new URL(frame.src);
        const path = url.pathname.replace(/^\/n(?=\/)/, '').replace(/\/$/, '');
        if (url.origin === location.origin && path === key && frame.contentDocument) return frame.contentDocument;
      } catch {}
    }
    return urlKey(location.href) === key ? document : null;
  }

  function playButton(root = document) {
    if (sc) return root.querySelector('.sc-button-play:not(.playing),.playButton:not(.playing),button[aria-label="Play" i]:not(:disabled),button[title="Play" i]:not(:disabled)');
    if (sp) return root.querySelector('[data-testid="play-button"]:not(:disabled),[data-testid="play-pause-button"]:not(:disabled)');
    return buttons(root).find(
      b =>
        /^(Воспроизведение|Воспроизвести|Слушать|Играть|Play)(\s|$)/i.test(label(b)) &&
        !b.disabled &&
        !b.closest('footer,.playControls,[class*="PlayerBar"],[class*="Sonata"]')
    );
  }

  function controlButton() {
    if (sc) return document.querySelector('.playControls__play,button[aria-label="Play current"],button[aria-label="Pause current"],button[title="Play current"],button[title="Pause current"]');
    if (sp) return document.querySelector('[data-testid="control-button-playpause"]');
    const all = buttons();
    return (
      all.find(
        b =>
          /^(Пауза|Приостановить|Pause)(\s|$)/i.test(label(b)) &&
          b.closest('footer,[class*="PlayerBar"],[class*="Sonata"],[class*="Player_"]')
      ) ||
      all.find(
        b =>
          /^(Воспроизведение|Пауза)/i.test(label(b)) &&
          b.parentElement?.querySelector('[aria-label*="песня"],[aria-label*="трек"],[aria-label*="Предыдущ"],[aria-label*="Следующ"]')
      ) ||
      all.filter(b => /^(Воспроизведение|Пауза)(\s|$)/i.test(label(b))).at(-1)
    );
  }

  function serviceTimeline() {
    if (ya) {
      const el = document.querySelector('[aria-label="Управление таймкодом"], input[type="range"][aria-label*="таймкод"]');
      if (el) {
        const duration = Number(el.getAttribute('aria-valuemax') || el.max);
        const position = Number(el.getAttribute('aria-valuenow') ?? el.value);
        if (duration > 0 && Number.isFinite(position)) return { position, duration, el };
      }
    }
    if (sc) {
      const bar = document.querySelector('.playbackTimeline__progressWrapper');
      if (!bar) {
        const player = document.querySelector('[aria-label="miniplayer" i]');
        const el = player?.querySelector('[role="progressbar"], progress, [role="slider"]:not([aria-label="Volume" i])');
        const labels = player?.textContent || '';
        const position = parseClock(el?.getAttribute('aria-valuetext')) ||
          parseClock(labels.match(/Current time:\s*([^\n]*?)(?=Duration:|$)/i)?.[1]);
        const duration = parseClock(labels.match(/Duration:\s*((?:\d+\s*(?:hours?|minutes?|seconds?)\s*)+)/i)?.[1]);
        if (el && duration) return { position, duration, el, inputMax: Number(el.max || el.getAttribute('aria-valuemax') || duration) };
      }
      return {
        position: parseClock(document.querySelector('.playbackTimeline__timePassed [aria-hidden=true]')?.textContent),
        duration: parseClock(document.querySelector('.playbackTimeline__duration [aria-hidden=true]')?.textContent),
        el: bar
      };
    }
    if (sp) {
      const el = document.querySelector('[data-testid="playback-progressbar"] input[type="range"], input[data-testid="playback-progressbar"], input[aria-label*="позиции трека" i], input[aria-label*="playback position" i], input[aria-label*="Change progress" i]');
      if (el) {
        const clocks = el.getAttribute('aria-valuetext')?.match(/\b\d+(?::\d{2}){1,2}\b/g) || [];
        const max = Number(el.max || el.getAttribute('aria-valuemax') || 0);
        const position = Number(el.value || el.getAttribute('aria-valuenow') || 0);
        const unit = max >= 10000 ? 1000 : 1;
        const duration = parseClock(clocks[1]) || max / unit;
        if (duration > 0) return { position: parseClock(clocks[0]) || position / unit, duration, el, inputMax: max };
      }
    }
    return { duration: 0, position: 0 };
  }

  function parseClock(value) {
    const s = clean(value);
    if (/^\d+(?::\d{2}){1,2}$/.test(s)) return s.split(':').reduce((n, part) => n * 60 + Number(part), 0);
    return Number(s.match(/(\d+)\s*hours?/i)?.[1] || 0) * 3600 +
      Number(s.match(/(\d+)\s*minutes?/i)?.[1] || 0) * 60 +
      Number(s.match(/(\d+)\s*seconds?/i)?.[1] || 0);
  }

  function setInputValue(el, value, ratio = 0) {
    const str = String(value);
    const prev = el.value;
    const rect = el.getBoundingClientRect();
    const cx = rect.width > 4 ? rect.left + Math.max(1, Math.min(rect.width - 1, rect.width * ratio)) : 0;
    const cy = rect.height > 0 ? rect.top + rect.height / 2 : 0;
    const pInit = { bubbles: true, cancelable: true, clientX: cx, clientY: cy, pointerId: 1, isPrimary: true, button: 0, buttons: 1 };
    const mInit = { bubbles: true, cancelable: true, clientX: cx, clientY: cy, button: 0, buttons: 1 };

    // Full React slider lifecycle: pointerdown/mousedown -> value + input/change -> pointerup/mouseup
    if (typeof PointerEvent === 'function') el.dispatchEvent(new PointerEvent('pointerdown', pInit));
    el.dispatchEvent(new MouseEvent('mousedown', mInit));

    const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    if (desc?.set) desc.set.call(el, str);
    else el.value = str;
    if (el._valueTracker) {
      el._valueTracker.setValue(prev === str ? '__reset__' : prev);
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));

    if (typeof PointerEvent === 'function') el.dispatchEvent(new PointerEvent('pointerup', { ...pInit, buttons: 0 }));
    el.dispatchEvent(new MouseEvent('mouseup', { ...mInit, buttons: 0 }));
  }

  let yaSonataCache = null;

  function yaSonata() {
    if (!ya) return null;
    try {
      if (yaSonataCache?.ap && yaSonataCache?.state && yaSonataCache.root && document.body?.contains?.(yaSonataCache.root)) {
        return yaSonataCache;
      }
      const roots = [
        document.querySelector('footer'),
        document.querySelector('[class*="PlayerBar"]'),
        document.querySelector('main'),
        document.body?.firstElementChild
      ].filter(Boolean);
      let state = null;
      let pc = null;
      let foundRoot = null;
      const visited = new Set();
      for (const r of roots) {
        const fk = Object.keys(r).find(k => k.startsWith('__reactFiber') || k.startsWith('__reactContainer'));
        if (!fk) continue;
        let cur = r[fk];
        let steps = 0;
        while (cur && steps++ < 200) {
          const val = cur.memoizedProps?.value;
          if (val && typeof val === 'object' && !visited.has(val)) {
            visited.add(val);
            if (!state && val.sonataState) { state = val.sonataState; foundRoot = r; }
            if (!pc && val.playbackController) { pc = val.playbackController; foundRoot = foundRoot || r; }
            if (state && pc) break;
          }
          cur = cur.return;
        }
        if (state && pc) break;
      }
      const ap = pc?.getPlayback?.('MAIN') || pc?.playbacks?.get?.('MAIN') || null;
      if (!ap && !state) return null;
      yaSonataCache = { state, pc, ap, root: foundRoot || document.body };
      return yaSonataCache;
    } catch {
      return null;
    }
  }

  function yaTrackMeta(track) {
    const url = String(track?.url || '');
    const mAlbum = url.match(/\/album\/(\d+)/);
    const mTrack = url.match(/\/track\/(\d+)/);
    const keyPart = String(track?.key || '').replace(/^ya:/, '');
    const rawId = mTrack?.[1] || urlKey(url) || keyPart;
    const trackId = /^\d+$/.test(rawId) ? rawId : '';
    const albumId = mAlbum?.[1] || '';
    return { trackId, albumId };
  }

  let playbackVolume = null;
  function applyMediaVolume(media) {
    if (!playbackVolume) return;
    try {
      media.volume = playbackVolume.level;
      media.muted = playbackVolume.muted;
    } catch {}
  }

  function setVolume(vol, muted) {
    const v = Math.max(0, Math.min(1, Number(vol) || 0));
    const eff = muted ? 0 : v;
    playbackVolume = { level: eff, muted: Boolean(muted) };
    for (const media of $$('audio,video')) applyMediaVolume(media);
    if (ya) {
      const ap = yaSonata()?.ap;
      if (ap) {
        try {
          if (typeof ap.setExponentVolume === 'function') ap.setExponentVolume(eff);
          else if (typeof ap.setVolume === 'function') ap.setVolume(eff);
        } catch {}
      }
    }
    if (ya || sp) {
      const slider = document.querySelector('input[type="range"][aria-label*="громкост" i], input[type="range"][aria-label*="volume" i], [data-testid="volume-bar"] input[type="range"]');
      if (slider) {
        const max = Number(slider.max || slider.getAttribute('aria-valuemax') || 1);
        setInputValue(slider, max > 1 ? Math.round(eff * max) : eff, eff);
      }
    }
    return { ok: true };
  }

  function playbackMedia() {
    const list = $$('audio,video');
    return list.find(x => !x.paused && !x.ended && x.readyState >= 1) || list.find(x => x.readyState >= 1);
  }

  function yaCurrentAudio(ap) {
    try {
      const mp = ap?.mediaController?.currentMediaPlayer?.value
        ?? ap?.mediaController?.currentMediaPlayer?.observableValue?.value;
      return mp?.currentAudioElement?.value ?? mp?.currentAudioElement ?? null;
    } catch {
      return null;
    }
  }

  function yaCurrentEntity(ap) {
    try {
      return ap?.queueController?.queue?.state?.currentEntity?.value?.entity ?? null;
    } catch {
      return null;
    }
  }

  function yaHasAlternateMirror(entity, currentHost) {
    const urls = entity?.mediaSourceData?.data?.urls;
    if (!Array.isArray(urls) || urls.length < 2) return false;
    return urls.some(u => {
      const h = yaHostOf(u);
      return h && h !== currentHost;
    });
  }

  function yaReorderEntityUrls(entity) {
    const data = entity?.mediaSourceData?.data;
    if (!data || !Array.isArray(data.urls) || data.urls.length < 2) return false;
    const ordered = yaOrderMirrorUrls(data.urls);
    const changed = ordered.some((u, i) => u !== data.urls[i]);
    if (changed) {
      data.urls = ordered;
      if (typeof data.url === 'string' && ordered[0]) data.url = ordered[0];
    }
    return changed;
  }

  function now() {
    const media = playbackMedia();
    const button = controlButton();
    const meta = navigator.mediaSession?.metadata;
    const pauseButton = button && !button.disabled && button.getAttribute('aria-disabled') !== 'true' &&
      (button.classList.contains('playing') || /^(Пауза|Pause|Приостановить)/i.test(label(button)));
    const spotifyTime = sp ? serviceTimeline() : null;
    const sonataRef = ya ? yaSonata() : null;
    const sonata = sonataRef?.state || null;
    const sonataAp = sonataRef?.ap || null;
    const sonataStatus = sonata && typeof sonata.status === 'string' ? sonata.status : '';
    const hasSonataState = Boolean(sonata && (sonataStatus || sonata.entityMeta?.id));
    const yaAudio = sonataAp ? yaCurrentAudio(sonataAp) : null;

    let playing;
    let time;
    let ended;
    if (hasSonataState) {
      const metaDur = Number(sonata.entityMeta?.durationMs) > 0 ? Number(sonata.entityMeta.durationMs) / 1000 : 0;
      const rawDur = Number(sonata.duration) > 0 ? Number(sonata.duration) : 0;
      const sDur = metaDur > 0 && (!rawDur || Math.abs(rawDur - metaDur) > 2) ? metaDur : (rawDur || metaDur);
      const yaAudioUnloaded = (sonataStatus === 'loadingMediaSource' || sonataStatus === 'buffering') &&
        yaAudio && yaAudio.readyState === 0 && (yaAudio.currentTime || 0) < 0.25;
      const rawPos = yaAudioUnloaded
        ? 0
        : (Number.isFinite(Number(sonata.position)) && Number(sonata.position) >= 0 ? Number(sonata.position) : 0);
      const sPos = sDur > 0 ? Math.min(sDur, rawPos) : rawPos;
      const domTime = sDur > 0 ? null : serviceTimeline();
      time = sDur > 0 ? { position: sPos, duration: sDur } : (domTime || { position: sPos, duration: 0 });
      playing = sonataStatus === 'playing' || sonataStatus === 'buffering' || sonataStatus === 'loadingMediaSource';
      ended = sonataStatus === 'ended';
    } else {
      playing = sp
        ? Boolean(pauseButton && spotifyTime.duration > 0 && !spotifyTime.el.disabled)
        : Boolean(pauseButton || (media && !media.paused && !media.ended) || navigator.mediaSession?.playbackState === 'playing');
      time = spotifyTime || (
        Number.isFinite(media?.duration) && media.duration > 0
          ? { position: media.currentTime, duration: media.duration }
          : serviceTimeline());
      ended = sp ? Boolean(!playing && time.duration > 0 && time.position >= time.duration - 0.3) : Boolean(media?.ended);
    }

    let barTitle = meta?.title || '';
    let barKey = '';
    if (ya) {
      if (sonata?.entityMeta?.id) {
        barKey = String(sonata.entityMeta.id);
        const stTitle = clean(sonata.entityMeta.title || '');
        if (stTitle) barTitle = stTitle;
      }
      if (!barKey || !barTitle) {
        const barLink = document.querySelector('footer a[href*="/track/"], [class*="PlayerBar"] a[href*="/track/"], [class*="Sonata"] a[href*="/track/"]');
        if (barLink) {
          if (!barKey) barKey = urlKey(barLink.href);
          const bt = clean((barLink.getAttribute('aria-label') || barLink.textContent || '').replace(/^Трек\s+/, ''));
          if (!barTitle && bt) barTitle = bt;
        }
      }
    } else {
      const barLink = sc
        ? document.querySelector('a[aria-label^="Current track:"], .playbackSoundBadge__titleLink')
        : sp && document.querySelector('a[data-testid="nowplaying-track-link"], [data-testid="context-item-info-title"] a, .main-trackInfo-name a, [data-testid="now-playing-widget"] a[href*="/track/"]');
      if (barLink) {
        barKey = urlKey(barLink.href);
        barTitle = clean(barLink.textContent) || barTitle;
      } else if (sp) {
        const nowPlaying = document.querySelector('[aria-label^="Сейчас играет:"], [aria-label^="Now playing:" i]');
        const ariaTitle = nowPlaying?.getAttribute('aria-label')?.match(/^[^:]+:\s*(.*?)\s+\([^()]+\)$/)?.[1];
        barTitle = clean(ariaTitle) || barTitle;
      }
    }

    let stalledMirror = false;
    if (ya && sonataAp && sonataStatus === 'buffering' && yaAudio && yaAudio.readyState <= 1 && (!yaAudio.buffered || yaAudio.buffered.length === 0)) {
      const curHost = yaHostOf(yaAudio.currentSrc || yaAudio.src || '');
      if (curHost && yaHasAlternateMirror(yaCurrentEntity(sonataAp), curHost)) {
        stalledMirror = true;
      }
    }

    return {
      playing,
      ...(sonataStatus ? { sonataStatus } : {}),
      ...(stalledMirror ? { stalledMirror } : {}),
      title: barTitle,
      activeKey: barKey,
      artist: meta?.artist || '',
      art: upgradeArt(meta?.artwork?.at(-1)?.src || ''),
      position: Number.isFinite(time.position) ? time.position : 0,
      duration: Number.isFinite(time.duration) ? time.duration : 0,
      ended,
      path: location.pathname
    };
  }

  function seekSeconds(sec) {
    let ok = false;
    if (ya) {
      const sonata = yaSonata();
      const ap = sonata?.ap;
      const sDur = Number(sonata?.state?.duration) || serviceTimeline().duration;
      if (ap && typeof ap.setProgress === 'function' && sDur > 0) {
        try {
          ap.setProgress(Math.max(0, Math.min(sDur, sec)));
          return true;
        } catch {}
      }
    }
    const t = serviceTimeline();
    const media = sp ? null : playbackMedia();
    if (Number.isFinite(media?.duration) && media.duration > 0) {
      try {
        media.currentTime = Math.max(0, Math.min(media.duration, sec));
        ok = true;
      } catch {}
    }
    if (t.el && !t.el.disabled && t.duration > 0) {
      const clamped = Math.max(0, Math.min(t.duration, sec));
      if (t.el instanceof HTMLInputElement) {
        const ratio = clamped / t.duration;
        setInputValue(t.el, (t.inputMax || t.duration) * ratio, ratio);
        ok = true;
      } else {
        const rect = t.el.getBoundingClientRect();
        if (rect.width > 4) {
          const ratio = Math.max(0, Math.min(1, clamped / t.duration));
          const init = {
            bubbles: true,
            cancelable: true,
            clientX: rect.left + Math.max(1, Math.min(rect.width - 1, rect.width * ratio)),
            clientY: rect.top + rect.height / 2
          };
          for (const name of ['mousedown', 'mouseup', 'click']) {
            t.el.dispatchEvent(new MouseEvent(name, init));
          }
          ok = true;
        }
      }
    }
    return ok;
  }

  let playVersion = 0;
  let playbackGeneration = null;

  async function yaPlayDirect(track, upcoming = [], opts = {}) {
    const version = ++playVersion;
    if (!ya) return { ok: false, fallback: true };
    if (status('play') === 'login') return { ok: false, login: 'login' };

    const sonata = yaSonata();
    const ap = sonata?.ap;
    const factory = ap?.contextController?.factory;
    const { trackId, albumId } = yaTrackMeta(track);
    if (!ap || typeof ap.playContext !== 'function' || !factory || typeof factory.createContext !== 'function' || !trackId) {
      return { ok: false, fallback: true };
    }

    if (Number.isFinite(opts.volume)) setVolume(opts.volume, Boolean(opts.muted));
    try { if (typeof ap.setRepeatMode === 'function') ap.setRepeatMode('none'); } catch {}

    const nextIds = [];
    for (const item of Array.isArray(upcoming) ? upcoming : []) {
      const id = yaTrackMeta(item).trackId;
      if (id && id !== trackId && !nextIds.includes(id)) nextIds.push(id);
      if (nextIds.length >= 4) break;
    }

    let mode = 'playContext';
    const prevId = String(sonata.state?.entityMeta?.id || '');
    const prevPos = Number(sonata.state?.position) || 0;
    let playErr = null;
    try {
      const curStatus = String(sonata.state?.status || '');
      const curCtxId = String(ap.contextController?.currentContext?.data?.meta?.id || '');
      const entityList = ap.queueController?.queue?.state?.entityList?.value;
      const existingIdx = Array.isArray(entityList)
        ? entityList.findIndex(e => String(e?.entity?.data?.meta?.id || '') === trackId)
        : -1;
      const canReuseQueue = curCtxId.startsWith('resonance:') && existingIdx >= 0 && entityList.length <= 24 &&
        (nextIds.length > 0 || existingIdx === entityList.length - 1);

      const ensureNextPreloaded = () => {
        if (!nextIds.length || typeof ap.injectNext !== 'function') return;
        const latestList = ap.queueController?.queue?.state?.entityList?.value;
        const curIdx = Array.isArray(latestList)
          ? latestList.findIndex(e => String(e?.entity?.data?.meta?.id || '') === trackId)
          : existingIdx;
        const afterId = curIdx >= 0 ? String(latestList?.[curIdx + 1]?.entity?.data?.meta?.id || '') : '';
        if (afterId !== nextIds[0]) {
          try {
            ap.injectNext({ entitiesData: [{ type: 'unloaded', meta: { id: Number(nextIds[0]) || nextIds[0] } }], silent: true });
          } catch {}
        }
      };

      if (prevId === trackId && canReuseQueue) {
        mode = 'sameTrack';
        if (curStatus === 'mediaElementError' && typeof ap.reloadEntity === 'function') {
          await ap.reloadEntity();
        } else if (curStatus === 'paused' || curStatus === 'ended' || curStatus === 'idle') {
          if (opts.alwaysStartZero && typeof ap.setProgress === 'function') {
            try { ap.setProgress(0); } catch {}
          }
          await (typeof ap.resume === 'function' ? ap.resume() : ap.play());
        } else if (opts.alwaysStartZero && curStatus === 'playing' && prevPos > 1.2 && typeof ap.setProgress === 'function') {
          try { ap.setProgress(0); } catch {}
        }
        ensureNextPreloaded();
      } else if (canReuseQueue && typeof ap.setEntityByIndex === 'function') {
        mode = 'preloaded';
        try { yaReorderEntityUrls(entityList?.[existingIdx]?.entity); } catch {}
        Promise.resolve(ap.setEntityByIndex(existingIdx)).then(() => {
          if (version !== playVersion) return;
          const stAfter = String(sonata.state?.status || '');
          if ((stAfter === 'paused' || stAfter === 'idle') && typeof ap.resume === 'function') {
            try { ap.resume(); } catch {}
          }
          ensureNextPreloaded();
        }, e => { playErr = e; });
      } else {
        mode = 'playContext';
        const entitiesData = [trackId, ...nextIds].map(id => ({
          type: 'unloaded',
          meta: { id: Number(id) || id }
        }));
        const startWith = params => {
          const ctx = factory.createContext(params);
          return Promise.resolve(ap.playContext({
            context: ctx,
            entitiesData,
            queueParams: { entityId: String(trackId), index: 0 },
            loadContextMeta: false
          }));
        };
        const primaryParams = {
          data: {
            type: 'various',
            meta: { id: 'resonance:' + trackId + ':' + Date.now() },
            from: 'web-default'
          }
        };
        const fallbackParams = albumId ? {
          data: {
            type: 'album',
            meta: { id: Number(albumId) },
            from: 'web-album-album-default'
          }
        } : null;

        startWith(primaryParams).catch(err1 => {
          if (version !== playVersion) return;
          if (fallbackParams) {
            return startWith(fallbackParams).catch(err2 => { playErr = err2; });
          }
          playErr = err1;
        });
      }
    } catch {
      return { ok: false, fallback: true };
    }

    // Fast 35ms poll until Sonata binds our target track and starts loading/playing
    let recovered = false;
    const switchedTrack = prevId !== trackId;
    for (let i = 0; i < 95; i++) {
      if (version !== playVersion) return { ok: false };
      if (playErr) return { ok: false, fallback: true };
      const st = now();
      if (st.activeKey === trackId) {
        if (st.sonataStatus === 'mediaElementError' && !recovered && typeof ap.reloadEntity === 'function') {
          recovered = true;
          try { ap.reloadEntity(); } catch {}
        } else if (st.playing) {
          // Avoid reporting the previous track's lingering position on the very first frame after switching
          const stalePos = switchedTrack && prevPos > 1.5 && Math.abs(st.position - prevPos) < 2.0;
          const cleanState = stalePos ? { ...st, position: 0 } : st;
          return { ok: true, direct: true, freshTrack: switchedTrack, mode, state: cleanState };
        }
      }
      await delay(35);
    }
    const finalState = now();
    if (finalState.activeKey === trackId && finalState.playing) {
      const stalePos = switchedTrack && prevPos > 1.5 && Math.abs(finalState.position - prevPos) < 2.0;
      return { ok: true, direct: true, freshTrack: switchedTrack, mode, state: stalePos ? { ...finalState, position: 0 } : finalState };
    }
    return { ok: false, fallback: true };
  }

  async function play(track) {
    const version = ++playVersion;
    const targetKey = urlKey(track.url);
    const targetAlbum = (track.url || '').match(/\/album\/(\d+)/)?.[1] || '';
    const targetTitleNorm = normalizeTitle(track.title);

    const findTargetPlayButton = () => {
      const mainRoot = document.querySelector('main');
      const onTargetPage =
        urlKey(location.href) === targetKey ||
        (targetAlbum && location.pathname.includes('/album/' + targetAlbum));

      if (sp && onTargetPage) {
        const actionBar = (mainRoot || document).querySelector('[data-testid="action-bar-row"]');
        const b = playButton(actionBar || mainRoot || document);
        if (b) return { b, onTargetPage };
      }

      // 1. Exact matching track link inside main or track drawer
      const a = $$(trackLinks).find(
        x => urlKey(x.href) === targetKey && !x.closest('footer,.playControls,[class*="PlayerBar"],[class*="Sonata"]')
      );
      let b = a && playButton(rowFor(a));

      // 2. Yandex track side-panel / dialog drawer (mounted outside <main> with track title heading!)
      if (!b && ya && targetTitleNorm) {
        const heading = $$('h1,h2,h3').find(
          h => !h.closest('footer,[class*="PlayerBar"]') && normalizeTitle(h.textContent) === targetTitleNorm
        );
        if (heading) {
          for (let p = heading.parentElement, k = 0; p && k < 5 && !b; p = p.parentElement, k++) {
            b = playButton(p);
          }
        }
      }

      // 3. Fallback to main play button once navigated onto the target album/track page
      if (sc && !b) {
        const trackPage = soundCloudTrackDocument(track);
        if (trackPage) {
          const header = trackPage.querySelector('[aria-label="Track header" i], .fullHero, main') || trackPage;
          const unavailable = $$('button:disabled, button[aria-disabled=true]', header).some(btn => /^Unavailable\b/i.test(label(btn)));
          if (unavailable) return { b: null, onTargetPage: true, unavailable };
          b = playButton(header);
        }
      }
      if (!b && onTargetPage) {
        b = sc
          ? document.querySelector('.fullHero__playButton .sc-button-play,.soundTitle__playButton .sc-button-play')
          : playButton(mainRoot || document);
      }
      return { b, onTargetPage };
    };

    const isHydrated = el => {
      if (!ya || !el) return true;
      return Object.keys(el).some(k => k.startsWith('__reactProps') || k.startsWith('__reactFiber'));
    };

    const isTargetLoaded = st => {
      if (st.activeKey && targetKey) return st.activeKey === targetKey;
      if (st.title && targetTitleNorm) return normalizeTitle(st.title) === targetTitleNorm;
      return !sp;
    };

    let clickedOnce = false;
    let ticksSinceClick = 0;
    const stepMs = ya ? 60 : 120;
    const maxTicks = ya ? 140 : 75;
    const retryTicks = ya ? 6 : 8; // ~360ms on Yandex instead of 2000ms!
    const hydrateFallbackTick = ya ? 40 : 20;

    for (let i = 0; i < maxTicks; i++) {
      if (version !== playVersion) return { ok: false };
      const { b, onTargetPage, unavailable } = findTargetPlayButton();
      if (unavailable) return { ok: false, unavailable: true };
      const st = now();
      const targetActive = isTargetLoaded(st);

      if (st.playing && targetActive && (clickedOnce || (onTargetPage && (st.activeKey || st.title)))) {
        return { ok: true, state: st };
      }

      if (b && (isHydrated(b) || i >= hydrateFallbackTick)) {
        const isPauseBtn = /^(Пауза|Pause|Приостановить)/i.test(label(b));
        if (!isPauseBtn && (!clickedOnce || ticksSinceClick >= retryTicks)) {
          if (!b.classList.contains('playing')) b.click();
          clickedOnce = true;
          ticksSinceClick = 0;
        } else {
          ticksSinceClick++;
        }
      } else if (ya && onTargetPage && st.playing && targetActive) {
        return { ok: true, state: st };
      } else if (clickedOnce) {
        ticksSinceClick++;
      }

      await delay(stepMs);
    }

    const finalState = now();
    return { ok: clickedOnce || (finalState.playing && isTargetLoaded(finalState)), state: finalState };
  }

  async function handle(m) {
    if (!m || !m.op) return { ok: false };
    if (m.op === 'probe') {
      const scReady = sc && Boolean(scHydration().cid || scHydration().me);
      const sonataReady = Boolean(ya && yaSonata()?.ap);
      const hasPlayBtn = Boolean(m.purpose === 'play' && playButton());
      return {
        source,
        host,
        path: location.pathname,
        login: status(m.purpose || ''),
        sonataReady,
        hasPlayBtn,
        count: scReady ? Math.max(1, collect().length) : collect().length
      };
    }
    if (m.op === 'scan') return await library(m.expected);
    if (m.op === 'search') {
      if (sc) return await scSearch(m.query || '');
      return { items: collect(), state: status('search') };
    }
    if (m.op === 'like' && sc) return await scToggleLike(m.trackId, Boolean(m.like));
    if (m.op === 'yaPlay') {
      playbackGeneration = Number.isInteger(m.generation) ? m.generation : null;
      return await yaPlayDirect(m.track, m.upcoming, {
        alwaysStartZero: Boolean(m.alwaysStartZero),
        volume: m.volume,
        muted: m.muted
      });
    }
    if (m.op === 'yaRecover') {
      const ap = yaSonata()?.ap;
      if (ap && typeof ap.reloadEntity === 'function') {
        try {
          const curAudio = yaCurrentAudio(ap);
          const curEnt = yaCurrentEntity(ap);
          const curHost = yaHostOf(curAudio?.currentSrc || curAudio?.src || '');
          if (curHost && (m.failoverMirror || yaHasAlternateMirror(curEnt, curHost))) {
            yaMarkHost(curHost, 'slow', 3000);
            yaReorderEntityUrls(curEnt);
          }
          await ap.reloadEntity();
          return { ok: true };
        } catch {}
      }
      return { ok: false };
    }
    if (m.op === 'play') {
      playbackGeneration = Number.isInteger(m.generation) ? m.generation : null;
      return await play(m.track);
    }
    if (m.op === 'now') return now();
    if (m.op === 'volume') return setVolume(m.value, m.muted);
    if (m.op === 'toggle' || m.op === 'pause') {
      playVersion++;
      if (m.op === 'pause') playbackGeneration = null;
      const state = now();
      if (m.op === 'pause' && !state.playing) return { ok: true };
      if (ya) {
        const sonata = yaSonata();
        const ap = sonata?.ap;
        if (ap) {
          try {
            if (m.op === 'pause' || state.playing) {
              if (typeof ap.pause === 'function') { ap.pause(); return { ok: true }; }
            } else if (typeof ap.resume === 'function') {
              await ap.resume();
              return { ok: true };
            } else if (typeof ap.togglePause === 'function') {
              await ap.togglePause();
              return { ok: true };
            }
          } catch {}
        }
      }
      const b = controlButton();
      if (b && !b.disabled && b.getAttribute('aria-disabled') !== 'true') {
        b.click();
        return { ok: true };
      }
      const media = sp ? null : playbackMedia();
      if (media) {
        if (m.op === 'pause' || !media.paused) media.pause();
        else {
          try { await media.play(); } catch { return { ok: false }; }
        }
        return { ok: true };
      }
      return { ok: false };
    }
    if (m.op === 'seek') {
      return { ok: Number.isFinite(m.value) && seekSeconds(m.value) };
    }
    return { ok: false };
  }

  document.addEventListener(
    'ended',
    event => {
      if (!sp && playbackGeneration !== null && event.target instanceof HTMLMediaElement && event.target === playbackMedia()) {
        emit({ type: 'ended', source, generation: playbackGeneration });
      }
    },
    true
  );

  for (const event of ['loadstart', 'play']) {
    document.addEventListener(event, e => {
      if (e.target instanceof HTMLMediaElement) applyMediaVolume(e.target);
    }, true);
  }

  window.__resonanceProvider = { handle };
})();
