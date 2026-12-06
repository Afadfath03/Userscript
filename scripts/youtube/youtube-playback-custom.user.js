// ==UserScript==
// @name         YouTube: Playback Custom
// @namespace    https://github.com/Afadfath03/Userscript
// @version      2.17
// @description  Preferred resolution, playback defaults, autoplay control, auto-expand description, video bookmarks, and buffer recovery in one YouTube script
// @author       Afadfath03
// @homepageURL  https://github.com/Afadfath03/Userscript
// @supportURL   https://github.com/Afadfath03/Userscript/issues
// @downloadURL  https://raw.githubusercontent.com/Afadfath03/Userscript/main/scripts/youtube/youtube-playback-custom.user.js
// @updateURL    https://raw.githubusercontent.com/Afadfath03/Userscript/main/scripts/youtube/youtube-playback-custom.user.js
// @icon         https://raw.githubusercontent.com/Afadfath03/Userscript/main/assets/icons/youtube/youtube-playback-custom.png
// @license      MIT
// @match        https://www.youtube.com/*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// ==/UserScript==

(() => {
  if (window.self !== window.top) return;

  const QUALITY_ORDER = ['highres', 'hd2880', 'hd2160', 'hd1440', 'hd1080', 'hd720', 'large', 'medium', 'small', 'tiny'];
  const QUALITY = [
    ['auto', 'Auto'],
    ['highest', 'Highest available'],
    ['highres', '4320p'],
    ['hd2880', '2880p'],
    ['hd2160', '2160p'],
    ['hd1440', '1440p'],
    ['hd1080', '1080p'],
    ['hd720', '720p'],
    ['large', '480p'],
    ['medium', '360p'],
    ['small', '240p'],
    ['tiny', '144p'],
  ];
  const SPEEDS = [['leave', 'Leave as-is'], [0.75, '0.75x'], [1, '1x'], [1.25, '1.25x'], [1.5, '1.5x'], [1.75, '1.75x'], [2, '2x']];
  const VOLUMES = [['leave', 'Leave as-is'], [0, '0%'], [10, '10%'], [20, '20%'], [30, '30%'], [40, '40%'], [50, '50%'], [60, '60%'], [70, '70%'], [80, '80%'], [90, '90%'], [100, '100%']];
  const ONOFF = [['leave', 'Leave as-is'], ['on', 'On'], ['off', 'Off']];
  const AUDIOS = [['leave', 'Leave as-is'], ['original', 'Original (first track)']];
  const BEHAVIORS = [
    ['leave', 'Leave as-is'],
    ['next', 'Next immediately'],
    ['wait', 'Wait then next'],
    ['stop', 'Stop at end'],
    ['loop', 'Loop current'],
  ];
  const DELAYS = [[0, '0s'], [3, '3s'], [5, '5s'], [10, '10s'], [15, '15s'], [30, '30s']];
  const LIMITS = [[0, 'Off'], [3, '3'], [5, '5'], [10, '10'], [20, '20']];
  const STALL_TIMEOUTS = [[3, '3s'], [5, '5s'], [8, '8s'], [10, '10s'], [15, '15s'], [20, '20s']];

  const get = (key, fallback) => {
    const v = GM_getValue(`ytpc.${key}`, fallback);
    return v === undefined || v === null ? fallback : v;
  };
  const put = (key, value) => GM_setValue(`ytpc.${key}`, value);
  const enabled = () => get('on', true) === true;
  const choice = (key, options, fallback) => {
    const v = get(key, fallback);
    return options.some(([val]) => val === v) ? v : fallback;
  };
  const flag = (key, fallback = false) => enabled() && get(key, fallback) === true;

  const currentVideo = () => document.querySelector('#movie_player video');
  const playerEl = () => document.getElementById('movie_player');
  const videoIdFromUrl = () => (location.pathname === '/watch' ? new URLSearchParams(location.search).get('v') || '' : '');

  // ---------- preferred resolution ----------

  function resolveQuality(pref, available) {
    if (pref === 'auto' || !available.length) return null;
    const ranked = available.filter((q) => QUALITY_ORDER.includes(q));
    if (!ranked.length) return null;
    if (pref === 'highest') return ranked[0];
    const rank = QUALITY_ORDER.indexOf(pref);
    if (ranked.includes(pref)) return pref;
    const below = ranked.filter((q) => QUALITY_ORDER.indexOf(q) >= rank);
    return below[0] || ranked[ranked.length - 1];
  }

  let qualityTimer = 0;
  let qualityTries = 0;
  let qualityApplied = false;
  function startQualityWatchdog() {
    clearInterval(qualityTimer);
    qualityTimer = 0;
    qualityTries = 0;
    qualityApplied = false;
    const pref = choice('quality', QUALITY, 'auto');
    if (!enabled() || pref === 'auto') return;
    qualityTimer = setInterval(() => {
      if (!enabled()) {
        clearInterval(qualityTimer);
        return;
      }
      const el = playerEl();
      if (!el || typeof el.getAvailableQualityLevels !== 'function') {
        if (++qualityTries >= 30) clearInterval(qualityTimer);
        return;
      }
      if (el.classList.contains('ad-showing')) return;
      const code = resolveQuality(choice('quality', QUALITY, 'auto'), el.getAvailableQualityLevels() || []);
      if (!code) {
        if (++qualityTries >= 30) clearInterval(qualityTimer);
        return;
      }
      if (qualityApplied && typeof el.getPlaybackQuality === 'function' && el.getPlaybackQuality() === code) {
        clearInterval(qualityTimer);
        return;
      }
      if (typeof el.setPlaybackQualityRange === 'function') el.setPlaybackQualityRange(code, code);
      if (typeof el.setPlaybackQuality === 'function') el.setPlaybackQuality(code);
      qualityApplied = true;
      if (++qualityTries >= 30) clearInterval(qualityTimer);
    }, 400);
  }

  // ---------- video & audio defaults ----------

  let theaterClickedAt = 0;
  let theaterClicks = 0;
  function applyTheater() {
    const mode = choice('theater', ONOFF, 'leave');
    if (!enabled() || mode === 'leave' || document.fullscreenElement) return true;
    const flexy = document.querySelector('ytd-watch-flexy');
    if (!flexy) return location.pathname !== '/watch';
    if (flexy.hasAttribute('theater') === (mode === 'on')) return true;
    if (Date.now() - theaterClickedAt < 800) return false;
    if (theaterClicks >= 3) return true;
    const btn = document.querySelector('.ytp-size-button');
    if (!btn) return false;
    theaterClickedAt = Date.now();
    theaterClicks++;
    btn.click();
    return false;
  }

  function applyVideo() {
    if (!enabled()) return true;
    const video = currentVideo();
    if (!video) return location.pathname !== '/watch';
    let done = true;
    const rate = choice('speed', SPEEDS, 'leave');
    if (rate !== 'leave' && video.playbackRate !== rate) {
      video.playbackRate = rate;
      done = video.playbackRate === rate;
    }
    const level = choice('volume', VOLUMES, 'leave');
    if (level !== 'leave') {
      const target = level / 100;
      if (Math.abs(video.volume - target) > 0.001) video.volume = target;
      if (target > 0 && video.muted) video.muted = false;
      if (Math.abs(video.volume - target) > 0.001) done = false;
    }
    return done;
  }

  let subtitleClickedAt = 0;
  let subtitleClicks = 0;
  function applySubtitles() {
    const mode = choice('subtitles', ONOFF, 'leave');
    if (!enabled() || mode === 'leave') return true;
    const btn = document.querySelector('.ytp-subtitles-button');
    if (!btn || btn.hidden || btn.getAttribute('aria-pressed') === null) return location.pathname !== '/watch';
    if ((btn.getAttribute('aria-pressed') === 'true') === (mode === 'on')) return true;
    if (Date.now() - subtitleClickedAt < 400) return false;
    if (subtitleClicks >= 2) return true;
    subtitleClickedAt = Date.now();
    subtitleClicks++;
    btn.click();
    return false;
  }

  let audioSetAt = 0;
  let audioClicks = 0;
  function applyAudio() {
    const mode = choice('audio', AUDIOS, 'leave');
    if (!enabled() || mode === 'leave') return true;
    const el = playerEl();
    if (!el || typeof el.getAvailableAudioTracks !== 'function') return location.pathname !== '/watch';
    const tracks = el.getAvailableAudioTracks() || [];
    if (tracks.length < 2) return location.pathname !== '/watch';
    const first = tracks[0];
    const cur = typeof el.getAudioTrack === 'function' ? el.getAudioTrack() : null;
    if (cur && cur.id === first.id) return true;
    if (Date.now() - audioSetAt < 1200) return false;
    if (audioClicks >= 3) return true;
    audioSetAt = Date.now();
    audioClicks++;
    if (typeof el.setAudioTrack === 'function') el.setAudioTrack(first);
    return false;
  }

  let syncTimer = 0;
  let syncTries = 0;
  function startPlaybackSync() {
    clearTimeout(syncTimer);
    syncTimer = 0;
    syncTries = 0;
    theaterClicks = 0;
    subtitleClicks = 0;
    audioClicks = 0;
    if (!enabled()) return;
    const tick = () => {
      hookVideo();
      const vDone = applyVideo();
      const tDone = applyTheater();
      const sDone = applySubtitles();
      const aDone = applyAudio();
      if ((vDone && tDone && sDone && aDone) || ++syncTries > 16) return;
      syncTimer = setTimeout(tick, 250);
    };
    tick();
  }

  // ---------- autoplay & tab visibility ----------

  const COUNT_KEY = 'ytpc.count';
  const toggleEl = () => document.querySelector('.ytp-autonav-toggle-button');
  const inPlaylist = () => location.pathname === '/watch' && new URLSearchParams(location.search).has('list');

  function setAutoplay(on) {
    const el = toggleEl();
    if (!el) return;
    if ((el.getAttribute('aria-checked') === 'true') === on) return;
    (el.closest('button') || el).click();
  }

  function nextInPlaylist() {
    const all = [...document.querySelectorAll('ytd-playlist-panel-video-renderer')];
    if (!all.length) return null;
    const visible = all.filter((item) => !item.closest('[hidden]'));
    const items = visible.length ? visible : all;
    const selected = items.find(
      (item) => item.hasAttribute('selected') || item.getAttribute('aria-current') === 'true'
    );
    if (!selected) return null;
    for (const item of items.slice(items.indexOf(selected) + 1)) {
      const link = item.querySelector('a#wc-endpoint, a[href*="/watch?v="]');
      if (!link || !link.href) continue;
      if (flag('skipShorts') && link.href.includes('/shorts/')) continue;
      return link;
    }
    return null;
  }

  function pickNext() {
    const playlist = nextInPlaylist();
    if (playlist) return playlist;
    const skip = flag('skipShorts');
    if (inPlaylist()) {
      const nextBtn = document.querySelector('#movie_player .ytp-next-button[href*="/watch?v="]');
      if (nextBtn && nextBtn.href && !(skip && nextBtn.href.includes('/shorts/'))) return nextBtn;
    }
    const cards = document.querySelectorAll('#movie_player .ytp-videowall-still, #movie_player .ytp-ce-video');
    const related = document.querySelectorAll(
      'ytd-watch-next-secondary-results-renderer yt-lockup-view-model a[href*="/watch?v="], ' +
        '#secondary ytd-compact-video-renderer a#thumbnail'
    );
    for (const el of [...cards, ...related]) {
      if (!el.href) continue;
      if (skip && el.href.includes('/shorts/')) continue;
      return el;
    }
    return null;
  }

  function count() {
    try {
      const n = Number.parseInt(sessionStorage.getItem(COUNT_KEY) || '0', 10);
      return Number.isFinite(n) && n > 0 ? n : 0;
    } catch {
      return 0;
    }
  }

  function bumpCount() {
    try { sessionStorage.setItem(COUNT_KEY, String(count() + 1)); } catch {}
  }

  let endTimer = 0;
  let preEndTimer = 0;
  let playlistEndHandled = false;
  let playlistEndVideoId = '';

  function clearEndTimer() {
    clearTimeout(endTimer);
    endTimer = 0;
  }

  function clearPreEndTimer() {
    clearTimeout(preEndTimer);
    preEndTimer = 0;
  }

  function resetPlaylistEnd() {
    clearPreEndTimer();
    playlistEndHandled = false;
    playlistEndVideoId = videoIdFromUrl();
  }

  function playlistEndTime(video, player) {
    const dur = video.duration;
    const pDur = player && typeof player.getDuration === 'function' ? player.getDuration() : NaN;
    return Number.isFinite(pDur) && pDur > 1 && pDur < dur ? pDur : dur;
  }

  function cancelCountdown() {
    document.querySelector('.ytp-autonav-endscreen-upnext-cancel-button')?.click();
  }

  function handleEnd() {
    if (!enabled()) return;
    const player = playerEl();
    if (player && player.classList.contains('ad-showing')) return;
    const mode = choice('behavior', BEHAVIORS, 'leave');
    if (mode === 'leave') return;
    cancelCountdown();
    if (mode === 'stop') {
      setAutoplay(false);
      return;
    }
    if (mode === 'loop') {
      const video = currentVideo();
      if (!video) return;
      playlistEndHandled = false;
      video.currentTime = 0;
      video.play().catch(() => {});
      return;
    }
    const cap = choice('limit', LIMITS, 0);
    if (cap && count() >= cap) {
      setAutoplay(false);
      return;
    }
    if (flag('pauseHidden') && document.hidden) return;
    clearEndTimer();
    const ended = videoIdFromUrl();
    const waitMs = mode === 'next' ? 0 : choice('delay', DELAYS, 5) * 1000;
    endTimer = setTimeout(() => {
      endTimer = 0;
      if (!enabled()) return;
      const curMode = choice('behavior', BEHAVIORS, 'leave');
      if (curMode === 'leave' || curMode === 'stop' || curMode === 'loop') return;
      if (flag('pauseHidden') && document.hidden) return;
      if (videoIdFromUrl() !== ended) return;
      cancelCountdown();
      const target = pickNext();
      if (!target) {
        setAutoplay(true);
        return;
      }
      bumpCount();
      target.click();
    }, waitMs);
  }

  function onEnded() {
    if (playlistEndHandled && videoIdFromUrl() === playlistEndVideoId) return;
    handleEnd();
  }

  function interceptPlaylistEnd(video, player) {
    if (playlistEndHandled) return;
    playlistEndHandled = true;
    clearPreEndTimer();
    if (player && typeof player.pauseVideo === 'function') {
      try { player.pauseVideo(); } catch {}
    }
    if (!video.paused) video.pause();
    handleEnd();
  }

  // In playlists and Mixes, YouTube hides the autoplay toggle and advances immediately on ended;
  // arming a precision timer near the end pauses playback before ended even if timeupdate is sparse.
  function onTimeUpdate() {
    if (!enabled() || !inPlaylist()) {
      clearPreEndTimer();
      return;
    }
    if (choice('behavior', BEHAVIORS, 'leave') === 'leave') {
      clearPreEndTimer();
      return;
    }
    const video = currentVideo();
    if (!video || !Number.isFinite(video.duration) || video.duration <= 1) return;
    const player = playerEl();
    if (player && player.classList.contains('ad-showing')) {
      clearPreEndTimer();
      return;
    }
    const rate = video.playbackRate || 1;
    const margin = Math.max(document.hidden ? 1.0 : 0.55, rate * 0.45);
    const endAt = playlistEndTime(video, player);
    const remaining = endAt - video.currentTime;
    const curId = videoIdFromUrl();
    if (curId !== playlistEndVideoId) {
      clearPreEndTimer();
      playlistEndHandled = false;
      playlistEndVideoId = curId;
    }
    if (remaining > margin + 1) {
      if (playlistEndHandled) {
        clearTimeout(endTimer);
        endTimer = 0;
        playlistEndHandled = false;
      }
    }
    if (video.paused || video.ended || video.seeking) {
      clearPreEndTimer();
      return;
    }
    if (playlistEndHandled) return;
    if (remaining <= margin) {
      interceptPlaylistEnd(video, player);
      return;
    }
    if (remaining <= 6) {
      clearPreEndTimer();
      const waitMs = Math.max(0, ((remaining - margin) / rate) * 1000);
      const armedId = curId;
      preEndTimer = setTimeout(() => {
        preEndTimer = 0;
        if (!enabled() || !inPlaylist() || choice('behavior', BEHAVIORS, 'leave') === 'leave') return;
        if (videoIdFromUrl() !== armedId || playlistEndHandled) return;
        const v = currentVideo();
        const p = playerEl();
        if (!v || v.paused || v.ended || v.seeking) return;
        if (p && p.classList.contains('ad-showing')) return;
        const r = playlistEndTime(v, p) - v.currentTime;
        if (r <= margin + 0.25) interceptPlaylistEnd(v, p);
      }, waitMs);
    } else {
      clearPreEndTimer();
    }
  }

  let autoSyncTimer = 0;
  let autoSyncTries = 0;
  function syncAutoplay() {
    clearTimeout(autoSyncTimer);
    autoSyncTimer = 0;
    autoSyncTries = 0;
    resetPlaylistEnd();
    const mode = choice('behavior', BEHAVIORS, 'leave');
    if (!enabled()) {
      clearEndTimer();
      cancelCountdown();
      setAutoplay(true);
      return;
    }
    if (mode === 'leave') {
      clearEndTimer();
      return;
    }
    if (mode === 'stop' || mode === 'loop') clearEndTimer();
    const tick = () => {
      hookVideo();
      setAutoplay(false);
      const ready = Boolean(currentVideo()) && (inPlaylist() || Boolean(toggleEl()));
      if (ready || ++autoSyncTries > 20) return;
      autoSyncTimer = setTimeout(tick, 250);
    };
    tick();
  }

  const hooked = new WeakSet();
  function hookVideo() {
    const video = currentVideo();
    if (!video || hooked.has(video)) return;
    hooked.add(video);
    video.addEventListener('loadedmetadata', startPlaybackSync);
    video.addEventListener('ended', onEnded);
    video.addEventListener('timeupdate', onTimeUpdate);
    video.addEventListener('ratechange', onTimeUpdate);
    video.addEventListener('pause', clearPreEndTimer);
    video.addEventListener('play', clearEndTimer);
    video.addEventListener('playing', clearEndTimer);
    video.addEventListener('seeking', () => {
      clearPreEndTimer();
      clearEndTimer();
    });
  }

  let pausedByUs = false;
  window.addEventListener('blur', () => {
    if (!flag('pauseBlur')) return;
    const video = currentVideo();
    if (video && !video.paused) video.pause();
  });

  document.addEventListener('visibilitychange', () => {
    if (!flag('pauseHidden')) return;
    const video = currentVideo();
    if (!video) return;
    if (document.hidden) {
      if (!video.paused) {
        pausedByUs = true;
        video.pause();
      }
      return;
    }
    if (!pausedByUs) return;
    pausedByUs = false;
    video.play().catch(() => {});
  });

  // ---------- watch page: auto expand description ----------

  let expRaf = 0;
  let expTries = 0;
  let expUrl = '';
  let expDone = '';

  function scanExpand() {
    expRaf = 0;
    if (!flag('expandDesc', true) || location.pathname !== '/watch') {
      expUrl = '';
      expDone = '';
      expTries = 0;
      return;
    }
    if (location.search !== expUrl) {
      expUrl = location.search;
      expDone = '';
      expTries = 0;
    }
    if (expUrl === expDone) return;
    const box = document.querySelector('#description-inline-expander');
    if (!box) return;
    const btn = box.querySelector('#expand');
    if (!btn || btn.hidden) return;
    if (expTries++ >= 5) return;
    btn.click();
    requestAnimationFrame(() => {
      if (btn.hidden || !btn.isConnected) expDone = expUrl;
      else setTimeout(scheduleExpand, 300);
    });
  }

  const scheduleExpand = () => { if (!expRaf) expRaf = requestAnimationFrame(scanExpand); };
  new MutationObserver(scheduleExpand).observe(document.documentElement, { childList: true, subtree: true });

  // ---------- video bookmarks ----------

  const MARK_LIMIT = 50;
  const VIDEO_ID = /^[A-Za-z0-9_-]{6,}$/;
  const clock = (seconds, withHours) => {
    const total = Math.max(0, Math.floor(seconds));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h || withHours ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  };
  const parseClock = (text) => {
    const value = String(text).trim();
    if (/^\d+$/.test(value)) {
      const sec = Number(value);
      return sec <= 86400 ? sec : null;
    }
    const match = /^(?:(\d+):)?([0-5]?\d):([0-5]\d)$/.exec(value);
    if (!match) return null;
    const sec = (match[1] ? Number(match[1]) : 0) * 3600 + Number(match[2]) * 60 + Number(match[3]);
    return sec <= 86400 ? sec : null;
  };
  const isMark = (m) =>
    !!m && typeof m === 'object' && Number.isInteger(m.t) && m.t >= 0 && m.t <= 86400 &&
    typeof m.n === 'string' && m.n.length <= 60 && Number.isFinite(m.at);
  const isMarkMap = (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    return Object.entries(value).every(
      ([id, list]) => VIDEO_ID.test(id) && Array.isArray(list) && list.length <= MARK_LIMIT && list.every(isMark)
    );
  };
  const isMarkMetaEntry = (entry) =>
    !!entry && typeof entry === 'object' && !Array.isArray(entry) &&
    typeof entry.title === 'string' && entry.title.trim().length > 0 && entry.title.length <= 120 &&
    (entry.channel === undefined || (typeof entry.channel === 'string' && entry.channel.length <= 80)) &&
    Number.isFinite(entry.updatedAt);
  const isMarkMetaMap = (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    return Object.entries(value).every(([id, entry]) => VIDEO_ID.test(id) && isMarkMetaEntry(entry));
  };
  const markMap = () => {
    const raw = get('marks', {});
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  };
  const markMetaMap = () => {
    const raw = get('markMeta', {});
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  };
  const marksFor = (id) => {
    const list = markMap()[id];
    return Array.isArray(list) ? list.filter(isMark) : [];
  };
  const sortedMarks = (id) => marksFor(id).slice().sort((a, b) => a.t - b.t);
  const allMarkedVideoIds = () => Object.keys(markMap()).filter((id) => marksFor(id).length > 0);
  const readPageVideoMeta = () => {
    const h1 = document.querySelector('ytd-watch-metadata h1')?.textContent?.trim() || '';
    const docTitle = (document.title || '').replace(/\s*-\s*YouTube\s*$/i, '').trim();
    const rawTitle = h1 || (docTitle && docTitle.toLowerCase() !== 'youtube' ? docTitle : '');
    const title = rawTitle.replace(/\s+/g, ' ').trim().slice(0, 120);
    const channel = (document.querySelector('#owner ytd-channel-name a')?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    return { title, channel };
  };
  const touchMarkMeta = (id) => {
    if (!id || id !== videoIdFromUrl()) return;
    const { title, channel } = readPageVideoMeta();
    const meta = { ...markMetaMap() };
    const prev = meta[id];
    const nextTitle = title || prev?.title || '';
    if (!nextTitle) return;
    const entry = { title: nextTitle, updatedAt: Date.now() };
    const nextChannel = channel || prev?.channel || '';
    if (nextChannel) entry.channel = nextChannel;
    meta[id] = entry;
    put('markMeta', meta);
  };
  const backfillCurrentMeta = () => {
    const id = videoIdFromUrl();
    if (!id || !marksFor(id).length) return;
    const cur = markMetaMap()[id];
    const { title, channel } = readPageVideoMeta();
    if (!title) return;
    if (!cur || !cur.title || (channel && !cur.channel)) touchMarkMeta(id);
  };
  const videoTitleFor = (id) => {
    const stored = markMetaMap()[id]?.title;
    if (stored) return stored;
    if (id && id === videoIdFromUrl()) {
      const { title } = readPageVideoMeta();
      if (title) return title;
    }
    return `Video ${id}`;
  };
  const isLegacyVideo = (id) => !markMetaMap()[id]?.title;
  const safeChapterFilename = (id) => {
    const raw = markMetaMap()[id]?.title || `video-${id}`;
    const slug = raw.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || `video-${id}`;
    return `${slug}-chapters.txt`;
  };
  const writeMarks = (id, list) => {
    const all = { ...markMap() };
    if (list.length) {
      all[id] = list.slice().sort((a, b) => a.t - b.t);
      put('marks', all);
      touchMarkMeta(id);
    } else {
      delete all[id];
      put('marks', all);
      const meta = { ...markMetaMap() };
      if (id in meta) {
        delete meta[id];
        put('markMeta', meta);
      }
    }
  };
  const chapterLines = (id) => {
    const list = sortedMarks(id);
    const hours = list.some((m) => m.t >= 3600);
    return list.map((m) => `${clock(m.t, hours)} ${m.n.replace(/\s+/g, ' ').trim()}`).join('\n');
  };
  const chapterIssue = (id, isCurrent) => {
    const list = sortedMarks(id);
    const hours = list.some((m) => m.t >= 3600);
    if (list.length < 3) return 'YouTube needs at least 3 chapters.';
    if (list[0].t !== 0) return 'The first chapter must be at 0:00. Add a mark at the start of the video.';
    for (let i = 1; i < list.length; i++) {
      if (list[i].t - list[i - 1].t < 10) {
        return `${clock(list[i].t, hours)} is less than 10 seconds after ${clock(list[i - 1].t, hours)}.`;
      }
    }
    if (isCurrent) {
      const video = currentVideo();
      const duration = video && Number.isFinite(video.duration) ? video.duration : 0;
      if (duration && duration - list[list.length - 1].t < 10) {
        return 'The last chapter needs 10 seconds of video after it.';
      }
    }
    return '';
  };

  function stepRate(delta) {
    const video = currentVideo();
    if (!video) return;
    const next = delta === 0 ? 1 : video.playbackRate + delta;
    video.playbackRate = Math.min(2, Math.max(0.25, Math.round(next * 4) / 4));
  }

  document.addEventListener(
    'keydown',
    (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (document.getElementById('ytpc-panel')) return;
      const t = e.target;
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return;
      if (flag('hotkeys') && (e.key === '[' || e.key === ']' || e.key === '0')) {
        e.preventDefault();
        e.stopPropagation();
        stepRate(e.key === '0' ? 0 : e.key === ']' ? 0.25 : -0.25);
        return;
      }
      if (flag('bookmarksOn') && e.key === 'b' && !e.repeat && !e.shiftKey && videoIdFromUrl()) {
        e.preventDefault();
        openPanel('addMark', 'bookmarks', 'hotkey');
      }
    },
    true
  );

  // ---------- buffer & recovery ----------

  const BUF_CSS = `
#ytpc-buf-refresh{position:relative;display:inline-flex;align-items:center;justify-content:center;width:48px;height:100%;padding:0;border:0;background:none;color:#fff;cursor:pointer;opacity:.9;vertical-align:top}
#ytpc-buf-refresh:hover{opacity:1}
#ytpc-buf-refresh:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#065fd4);outline-offset:-3px;opacity:1}
#ytpc-buf-refresh svg{display:block;width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
#ytpc-buf-refresh.is-spinning svg{animation:ytpcBufSpin 520ms ease-in-out}
@keyframes ytpcBufSpin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}
#ytpc-buf-float{position:fixed;right:18px;bottom:18px;z-index:2147483647;width:min(320px,calc(100vw - 24px));border-radius:12px;background:var(--yt-spec-base-background,#181818);color:var(--yt-spec-text-primary,#f1f1f1);border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.24));box-shadow:0 12px 30px rgba(0,0,0,.44);font-family:Roboto,Arial,sans-serif;overflow:hidden;animation:ytpcBufPop 150ms cubic-bezier(.2,.8,.2,1)}
@media (max-width:520px){#ytpc-buf-float{left:12px;right:12px;bottom:12px;width:auto}}
@keyframes ytpcBufPop{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}
@media (prefers-reduced-motion:reduce){#ytpc-buf-refresh.is-spinning svg,#ytpc-buf-float{animation:none}}
#ytpc-buf-float .ytp-bf-head{display:flex;align-items:center;gap:9px;padding:10px 10px 10px 12px;background:rgba(43,166,64,.12);border-bottom:1px solid rgba(43,166,64,.28)}
#ytpc-buf-float.is-warn .ytp-bf-head{background:rgba(250,204,21,.12);border-bottom-color:rgba(250,204,21,.28)}
#ytpc-buf-float .ytp-bf-icon{width:16px;height:16px;flex:0 0 auto;color:#2ba640}
html:not([dark]) #ytpc-buf-float .ytp-bf-icon{color:#137333}
#ytpc-buf-float.is-warn .ytp-bf-icon{color:#eab308}
#ytpc-buf-float .ytp-bf-text{flex:1 1 auto;min-width:0}
#ytpc-buf-float .ytp-bf-title{margin:0;font-size:13px;font-weight:600;line-height:1.3}
#ytpc-buf-float .ytp-bf-meta{margin:2px 0 0;font-size:11.5px;color:var(--yt-spec-text-secondary,#aaa);font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytpc-buf-float .ytp-bf-close{width:44px;height:44px;margin:-7px -6px -7px 0;padding:0;border:0;border-radius:50%;background:transparent;color:inherit;font:inherit;font-size:18px;line-height:1;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;flex:0 0 auto}
#ytpc-buf-float .ytp-bf-close:hover{background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.14))}
#ytpc-buf-float .ytp-bf-close:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#3ea6ff);outline-offset:-2px}`;

  let bufCooldownUntil = 0;
  let bufRetries = 0;
  let bufStallTimer = 0;
  let bufNetTimer = 0;
  let bufEscalateTimer = 0;
  let bufLastManualAt = 0;
  let bufDriftCleanup = null;
  let bufLastTime = -1;
  let bufStableBase = -1;
  let bufVideoEl = null;
  let bufFloatTimer = 0;

  function ensureBufStyle() {
    if (document.getElementById('ytpc-buf-style')) return;
    const style = document.createElement('style');
    style.id = 'ytpc-buf-style';
    style.textContent = BUF_CSS;
    document.head.append(style);
  }

  function makeBufSvg(cls) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    if (cls) svg.setAttribute('class', cls);
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M21 12a9 9 0 1 1-2.64-6.36');
    const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    poly.setAttribute('points', '21 3 21 9 15 9');
    svg.append(path, poly);
    return svg;
  }

  function formatBufClock(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
  }

  function isLiveStream(el) {
    if (!el) return false;
    try {
      if (typeof el.getVideoData === 'function' && el.getVideoData()?.isLive === true) return true;
    } catch {}
    return Boolean(el.querySelector('.ytp-live'));
  }

  function closeBufferFloat() {
    clearTimeout(bufFloatTimer);
    bufFloatTimer = 0;
    document.getElementById('ytpc-buf-float')?.remove();
  }

  function scheduleBufferFloatHide() {
    clearTimeout(bufFloatTimer);
    bufFloatTimer = setTimeout(closeBufferFloat, 4000);
  }

  function showBufferFloat(title, meta, warn = false) {
    ensureBufStyle();
    let card = document.getElementById('ytpc-buf-float');
    if (!card) {
      card = document.createElement('div');
      card.id = 'ytpc-buf-float';
      card.setAttribute('role', 'region');
      card.setAttribute('aria-label', 'Video Buffer Recovery');
      card.addEventListener('mouseenter', () => { clearTimeout(bufFloatTimer); bufFloatTimer = 0; });
      card.addEventListener('mouseleave', () => { if (card.isConnected) scheduleBufferFloatHide(); });
      document.body.append(card);
    }
    card.classList.toggle('is-warn', Boolean(warn));
    card.textContent = '';

    const head = document.createElement('div');
    head.className = 'ytp-bf-head';
    head.setAttribute('role', 'status');
    head.setAttribute('aria-live', 'polite');

    const icon = makeBufSvg('ytp-bf-icon');
    icon.setAttribute('fill', 'none');
    icon.setAttribute('stroke', 'currentColor');
    icon.setAttribute('stroke-width', '2.2');
    icon.setAttribute('stroke-linecap', 'round');
    icon.setAttribute('stroke-linejoin', 'round');

    const text = document.createElement('div');
    text.className = 'ytp-bf-text';
    const h = document.createElement('p');
    h.className = 'ytp-bf-title';
    h.textContent = title;
    const m = document.createElement('p');
    m.className = 'ytp-bf-meta';
    m.textContent = meta;
    text.append(h, m);

    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'ytp-bf-close';
    close.setAttribute('aria-label', 'Close notification');
    close.textContent = '\u00d7';
    close.addEventListener('click', closeBufferFloat);

    head.append(icon, text, close);
    card.append(head);
    scheduleBufferFloatHide();
  }

  function clearBufferTimers() {
    clearTimeout(bufStallTimer);
    bufStallTimer = 0;
    clearTimeout(bufNetTimer);
    bufNetTimer = 0;
    clearTimeout(bufEscalateTimer);
    bufEscalateTimer = 0;
    if (bufDriftCleanup) {
      bufDriftCleanup();
      bufDriftCleanup = null;
    }
  }

  function resetBufferState() {
    clearBufferTimers();
    bufRetries = 0;
    bufCooldownUntil = 0;
    bufLastTime = -1;
    bufStableBase = -1;
    bufLastManualAt = 0;
  }

  function syncUrlTime(sec) {
    if (location.pathname !== '/watch') return;
    const s = Math.floor(sec || 0);
    if (s < 1) return;
    try {
      const url = new URL(location.href);
      url.searchParams.set('t', `${s}s`);
      history.replaceState(history.state, '', url.toString());
    } catch {}
  }

  function attachDriftCorrection(el, video, targetTime) {
    if (bufDriftCleanup) {
      bufDriftCleanup();
      bufDriftCleanup = null;
    }
    if (targetTime < 2) return;
    let timer = 0;
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener('playing', onReady);
      video.removeEventListener('canplay', onReady);
      if (bufDriftCleanup === cleanup) bufDriftCleanup = null;
    };
    const onReady = () => {
      const cur = Number.isFinite(video.currentTime) ? video.currentTime : 0;
      if (targetTime - cur > 1.5) {
        if (typeof el.seekTo === 'function') {
          try { el.seekTo(targetTime, true); } catch {}
        } else {
          try { video.currentTime = targetTime; } catch {}
        }
      }
      cleanup();
    };
    timer = setTimeout(cleanup, 6000);
    video.addEventListener('playing', onReady);
    video.addEventListener('canplay', onReady);
    bufDriftCleanup = cleanup;
  }

  function hardReloadStream(el, video, videoId, targetTime, wasPaused) {
    syncUrlTime(targetTime);
    if (!wasPaused && typeof el.loadVideoById === 'function') {
      attachDriftCorrection(el, video, targetTime);
      el.loadVideoById({ videoId, startSeconds: targetTime });
    } else if (wasPaused && typeof el.cueVideoById === 'function') {
      el.cueVideoById({ videoId, startSeconds: targetTime });
    } else {
      try { video.currentTime = targetTime; } catch {}
      if (!wasPaused) video.play?.().catch?.(() => {});
    }
  }

  function refreshVideoStream(reason) {
    const isAuto = reason !== 'manual';
    if (!enabled()) {
      if (!isAuto) showBufferFloat('Refresh unavailable', 'Script is disabled', true);
      return false;
    }
    const videoId = videoIdFromUrl();
    const el = playerEl();
    const video = currentVideo();
    if (!videoId || !el || !video) {
      if (!isAuto) showBufferFloat('Refresh unavailable', 'Open a YouTube watch page first', true);
      return false;
    }
    if (el.classList.contains('ad-showing')) {
      if (!isAuto) showBufferFloat('Refresh skipped', 'Advertisement is playing', true);
      return false;
    }
    if (isLiveStream(el)) {
      if (!isAuto) showBufferFloat('Refresh skipped', 'Not available on live streams', true);
      return false;
    }
    const now = Date.now();
    if (isAuto) {
      if (!flag('bufferAuto', false)) return false;
      if (video.paused || video.ended) return false;
      if (navigator.onLine === false) return false;
      if (now < bufCooldownUntil) return false;
      if (bufRetries >= 3) return false;
      bufRetries += 1;
      bufCooldownUntil = now + 15000;
    } else {
      bufRetries = 0;
    }

    const forceHard = !isAuto && bufLastManualAt > 0 && (now - bufLastManualAt) < 6000;
    if (!isAuto) bufLastManualAt = forceHard ? 0 : now;

    clearTimeout(bufStallTimer);
    bufStallTimer = 0;
    clearTimeout(bufEscalateTimer);
    bufEscalateTimer = 0;

    const rawTime = Number.isFinite(video.currentTime) && video.currentTime > 0
      ? video.currentTime
      : (typeof el.getCurrentTime === 'function' ? el.getCurrentTime() : 0);
    const targetTime = Math.max(0, Number((rawTime || 0).toFixed(2)));
    const wasPaused = Boolean(video.paused);
    let usedHard = false;

    if (!forceHard && typeof el.seekTo === 'function') {
      el.seekTo(targetTime, true);
      if (!wasPaused) {
        if (typeof el.playVideo === 'function') {
          try { el.playVideo(); } catch {}
        } else {
          video.play?.().catch?.(() => {});
        }
        const baseTime = Number.isFinite(video.currentTime) ? video.currentTime : targetTime;
        bufEscalateTimer = setTimeout(() => {
          bufEscalateTimer = 0;
          if (!enabled() || (isAuto && !flag('bufferAuto', false))) return;
          const v = currentVideo();
          const p = playerEl();
          const id = videoIdFromUrl();
          if (!v || !p || !id || v.paused || v.ended || p.classList.contains('ad-showing') || isLiveStream(p)) return;
          const nowTime = Number.isFinite(v.currentTime) ? v.currentTime : 0;
          if (nowTime - baseTime < 0.25) {
            const retryTarget = Math.max(targetTime, Number(nowTime.toFixed(2)));
            hardReloadStream(p, v, id, retryTarget, false);
            startQualityWatchdog();
            startPlaybackSync();
            showBufferFloat('Stream reloaded', `${formatBufClock(retryTarget)} \u00b7 ${reason}`);
          }
        }, 2500);
      }
    } else {
      usedHard = true;
      hardReloadStream(el, video, videoId, targetTime, wasPaused);
    }

    const btn = document.getElementById('ytpc-buf-refresh');
    if (btn) {
      btn.classList.remove('is-spinning');
      void btn.offsetWidth;
      btn.classList.add('is-spinning');
    }

    startQualityWatchdog();
    startPlaybackSync();

    const ts = formatBufClock(targetTime);
    showBufferFloat(usedHard ? 'Stream reloaded' : 'Stream refreshed', `${ts} \u00b7 ${reason}`);
    return true;
  }

  function startStallTimer() {
    if (!flag('bufferAuto', false) || !videoIdFromUrl()) return;
    const video = currentVideo();
    if (!video || video.paused || video.ended) return;
    if (bufStallTimer) return;
    const sec = choice('bufferStallSec', STALL_TIMEOUTS, 5);
    bufStallTimer = setTimeout(() => {
      bufStallTimer = 0;
      refreshVideoStream('stall');
    }, sec * 1000);
  }

  function cancelStallTimer() {
    clearTimeout(bufStallTimer);
    bufStallTimer = 0;
  }

  function onBufTimeUpdate() {
    const video = currentVideo();
    if (!video) return;
    const t = video.currentTime || 0;
    if (bufLastTime < 0 || t < bufLastTime) {
      bufStableBase = t;
      bufLastTime = t;
      return;
    }
    if (t - bufLastTime >= 0.25) {
      cancelStallTimer();
      clearTimeout(bufEscalateTimer);
      bufEscalateTimer = 0;
      if (bufStableBase < 0) bufStableBase = t;
      else if (t - bufStableBase >= 5) {
        bufRetries = 0;
        bufStableBase = t;
      }
      bufLastTime = t;
    }
  }

  function hookBufferVideo() {
    const video = currentVideo();
    if (!video || video === bufVideoEl) return;
    if (bufVideoEl) {
      bufVideoEl.removeEventListener('waiting', startStallTimer);
      bufVideoEl.removeEventListener('stalled', startStallTimer);
      bufVideoEl.removeEventListener('playing', cancelStallTimer);
      bufVideoEl.removeEventListener('canplay', cancelStallTimer);
      bufVideoEl.removeEventListener('pause', cancelStallTimer);
      bufVideoEl.removeEventListener('ended', cancelStallTimer);
      bufVideoEl.removeEventListener('timeupdate', onBufTimeUpdate);
    }
    bufVideoEl = video;
    video.addEventListener('waiting', startStallTimer);
    video.addEventListener('stalled', startStallTimer);
    video.addEventListener('playing', cancelStallTimer);
    video.addEventListener('canplay', cancelStallTimer);
    video.addEventListener('pause', cancelStallTimer);
    video.addEventListener('ended', cancelStallTimer);
    video.addEventListener('timeupdate', onBufTimeUpdate);
  }

  function onNetChange() {
    if (!flag('bufferAuto', false) || !videoIdFromUrl()) return;
    clearTimeout(bufNetTimer);
    bufNetTimer = setTimeout(() => {
      bufNetTimer = 0;
      refreshVideoStream('network');
    }, 1200);
  }

  window.addEventListener('online', onNetChange);
  try { navigator.connection?.addEventListener?.('change', onNetChange); } catch {}

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !document.getElementById('ytpc-panel') && document.getElementById('ytpc-buf-float')) {
      closeBufferFloat();
    }
  });

  function syncBufferButton() {
    const wanted = enabled() && get('bufferButton', true) === true && Boolean(videoIdFromUrl());
    if (!wanted) {
      document.getElementById('ytpc-buf-refresh')?.remove();
      return;
    }
    const controls = document.querySelector('#movie_player .ytp-right-controls');
    if (!controls) return;
    ensureBufStyle();
    let btn = document.getElementById('ytpc-buf-refresh');
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'ytpc-buf-refresh';
      btn.className = 'ytp-button';
      btn.setAttribute('aria-label', 'Refresh video buffer');
      btn.title = 'Refresh video buffer';
      btn.append(makeBufSvg());
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        refreshVideoStream('manual');
      });
    }
    const anchor = controls.querySelector('#ytc-vf-btn, #ytvf-btn, .ytp-settings-button');
    if (anchor && anchor.parentElement) {
      if (btn.nextElementSibling !== anchor) anchor.parentElement.insertBefore(btn, anchor);
    } else if (btn.parentElement !== controls) {
      controls.prepend(btn);
    }
  }

  // ---------- panel ----------

  const SUBSECTIONS = [
    {
      id: 'video',
      title: 'Video & Audio',
      desc: 'Default quality, speed, theater mode, volume, subtitles, and audio track.',
      rows: [
        { key: 'quality', label: 'Quality', type: 'choice', def: 'auto', options: QUALITY },
        { key: 'speed', label: 'Speed', type: 'choice', def: 'leave', options: SPEEDS },
        { key: 'hotkeys', label: 'Speed hotkeys ([ ] 0)', type: 'toggle', def: false },
        { key: 'theater', label: 'Theater mode', type: 'choice', def: 'leave', options: ONOFF },
        { key: 'volume', label: 'Volume', type: 'choice', def: 'leave', options: VOLUMES },
        { key: 'subtitles', label: 'Subtitles', type: 'choice', def: 'leave', options: ONOFF },
        { key: 'audio', label: 'Audio track', type: 'choice', def: 'leave', options: AUDIOS },
      ],
      summary: () => {
        const q = QUALITY.find(([v]) => v === choice('quality', QUALITY, 'auto'))?.[1] || 'Auto';
        const s = choice('speed', SPEEDS, 'leave');
        return s === 'leave' ? q : `${q}, ${s}x`;
      },
    },
    {
      id: 'autoplay',
      title: 'Autoplay',
      desc: 'End-of-video behavior, per-tab limit, Shorts skip, and tab visibility pause.',
      rows: [
        { key: 'behavior', label: 'When a video ends', type: 'choice', def: 'leave', options: BEHAVIORS },
        { key: 'delay', label: 'Delay', type: 'choice', def: 5, options: DELAYS },
        { key: 'limit', label: 'Video limit (per tab)', type: 'choice', def: 0, options: LIMITS },
        { key: 'skipShorts', label: 'Skip Shorts', type: 'toggle', def: false },
        { key: 'pauseHidden', label: 'Pause when tab hidden', type: 'toggle', def: false },
        { key: 'pauseBlur', label: 'Pause when window loses focus', type: 'toggle', def: false },
      ],
      summary: () => BEHAVIORS.find(([v]) => v === choice('behavior', BEHAVIORS, 'leave'))?.[1] || 'Leave as-is',
    },
    {
      id: 'watch',
      title: 'Watch Page',
      desc: 'Automatic watch-page adjustments while opening a video.',
      rows: [
        { key: 'expandDesc', label: 'Auto expand description', type: 'toggle', def: true },
      ],
      summary: () => (get('expandDesc', true) ? 'Expand on' : 'Off'),
    },
    {
      id: 'bookmarks',
      title: 'Video Bookmarks',
      desc: 'Save labelled timestamp bookmarks, jump back to them, or copy as chapters.',
      rows: [
        { key: 'bookmarksOn', label: 'Enable Video Bookmarks (hotkey b)', type: 'toggle', def: false },
        { key: 'openBookmarks', label: 'Show video bookmarks', type: 'action' },
        { key: 'addBookmark', label: 'Add bookmark at current time', type: 'action' },
      ],
      summary: () => {
        const n = marksFor(videoIdFromUrl()).length;
        return get('bookmarksOn', false) ? (n ? `On (${n})` : 'On') : 'Off';
      },
    },
    {
      id: 'buffer',
      title: 'Buffer Recovery',
      desc: 'Refresh video stream state at the current timestamp when the connection changes or buffering stalls.',
      rows: [
        { key: 'bufferAuto', label: 'Auto-recover on network change or stall', type: 'toggle', def: false },
        { key: 'bufferStallSec', label: 'Stall timeout', type: 'choice', def: 5, options: STALL_TIMEOUTS },
        { key: 'bufferButton', label: 'Show refresh button on player', type: 'toggle', def: true },
        { key: 'refreshBuffer', label: 'Refresh video stream now', type: 'action' },
      ],
      summary: () => {
        if (get('bufferAuto', false) === true) return `Auto (${choice('bufferStallSec', STALL_TIMEOUTS, 5)}s)`;
        return get('bufferButton', true) === true ? 'Manual button' : 'Off';
      },
    },
  ];

  const PANEL_CSS = `
#ytpc-backdrop{position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.5)}
#ytpc-panel,#ytpc-panel *{box-sizing:border-box}
#ytpc-panel{position:relative;width:clamp(320px,88vw,420px);height:min(76dvh,560px);display:flex;flex-direction:column;overflow:hidden;border-radius:14px;background:var(--yt-spec-base-background,#fff);color:var(--yt-spec-text-primary,#0f0f0f);box-shadow:0 16px 40px rgba(0,0,0,.45);font-family:Roboto,Arial,sans-serif}
#ytpc-panel .ytp-head{flex:0 0 auto;display:grid;grid-template-columns:36px 1fr 36px;align-items:center;gap:6px;padding:10px 12px 8px;border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.2))}
#ytpc-panel .ytp-title-wrap{min-width:0;text-align:center}
#ytpc-panel .ytp-crumb{display:block;font-size:11px;line-height:1.25;color:var(--yt-spec-text-secondary,#606060);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytpc-panel h2{margin:0;font-size:15px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytpc-panel .ytp-spacer{width:36px;height:36px}
#ytpc-panel .ytp-icon{width:36px;height:36px;min-height:36px;padding:0;justify-content:center;border-radius:50%;font-size:18px}
#ytpc-panel .ytp-body{flex:1 1 auto;overflow-y:auto;overscroll-behavior:contain;padding:8px 0 12px}
#ytpc-panel .ytp-desc{margin:4px 16px 8px;font-size:12.5px;line-height:1.45;color:var(--yt-spec-text-secondary,#606060)}
#ytpc-panel .ytp-section{padding:10px 16px 4px;font-size:12px;font-weight:600;color:var(--yt-spec-text-secondary,#606060);text-transform:uppercase;letter-spacing:.03em}
#ytpc-panel hr{margin:6px 0;border:0;border-top:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.2))}
#ytpc-panel button{display:flex;align-items:center;gap:10px;width:100%;min-height:44px;padding:0 16px;border:0;background:none;color:inherit;font:inherit;font-size:14px;text-align:left;cursor:pointer}
#ytpc-panel button:hover:not(:disabled){background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.1))}
#ytpc-panel button:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#065fd4);outline-offset:-2px}
#ytpc-panel .ytp-group.is-disabled{opacity:.42;pointer-events:none;user-select:none}
#ytpc-panel .ytp-val{margin-left:auto;font-size:13px;color:var(--yt-spec-text-secondary,#606060)}
#ytpc-panel .ytp-chev{font-size:16px;opacity:.6}
#ytpc-panel .ytp-check{margin-left:auto;font-weight:700;color:var(--yt-spec-call-to-action,#3ea6ff)}
#ytpc-panel .ytp-reset{color:var(--yt-spec-text-secondary,#606060);font-size:13px}
#ytpc-panel .ytp-reset.is-armed{color:#e05a52;font-weight:500}
#ytpc-panel .ytp-input{display:block;width:calc(100% - 32px);min-height:40px;margin:4px 16px 10px;padding:0 12px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.35));border-radius:8px;background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.08));color:inherit;font:inherit}
#ytpc-panel .ytp-actions{display:flex;gap:8px;padding:6px 16px}
#ytpc-panel .ytp-actions button{flex:1;justify-content:center;border-radius:22px;min-height:40px}
#ytpc-panel .ytp-primary{background:var(--yt-spec-call-to-action,#065fd4);color:#fff;font-weight:500}
#ytpc-panel .ytp-secondary{background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.12))}
#ytpc-panel .ytp-error{margin:0 16px 8px;font-size:12px;color:#e05a52}
#ytpc-panel .ytp-label{display:block;margin:8px 16px 4px;font-size:12px;color:var(--yt-spec-text-secondary,#606060)}
#ytpc-panel .ytp-textarea{display:block;width:calc(100% - 32px);min-height:110px;margin:0 16px 8px;padding:8px 10px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.32));border-radius:8px;background:transparent;color:inherit;font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;resize:vertical;box-sizing:border-box}
#ytpc-panel .ytp-textarea:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#065fd4);outline-offset:-1px}
#ytpc-panel .ytp-import{display:block;width:calc(100% - 32px);margin:4px 16px 6px;padding:9px 14px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.32));border-radius:8px;background:transparent;color:inherit;font:inherit;text-align:center;cursor:pointer}
#ytpc-panel .ytp-import:hover:not(:disabled){background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.1))}
#ytpc-panel .ytp-import:disabled{opacity:.45;cursor:not-allowed}
#ytpc-panel .ytp-status{margin:4px 16px 10px;min-height:16px;font-size:12px;color:var(--yt-spec-text-secondary,#606060)}
#ytpc-panel .ytp-bk-card{margin:10px 14px;padding:12px 14px;border-radius:12px;background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.08));border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.18));display:flex;flex-direction:column;gap:10px}
#ytpc-panel .ytp-bk-title{margin:0;font-size:13.5px;font-weight:600}
#ytpc-panel .ytp-bk-warn{margin:10px 14px 2px;padding:10px 12px;border-radius:8px;border-left:3px solid #f9ab00;background:rgba(249,171,0,.12);font-size:12.5px;line-height:1.45}
#ytpc-panel .ytp-bk-field{display:flex;flex-direction:column;gap:4px}
#ytpc-panel .ytp-bk-field label{font-size:12px;color:var(--yt-spec-text-secondary,#606060)}
#ytpc-panel .ytp-bk-select{width:100%;min-height:36px;padding:6px 10px;border-radius:8px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.32));background:var(--yt-spec-base-background,#121212);color:inherit;font:inherit;font-size:13px;cursor:pointer}
#ytpc-panel .ytp-bk-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
#ytpc-panel .ytp-bk-link{width:auto;min-height:28px;padding:0 8px;border-radius:6px;font-size:12px;color:var(--yt-spec-call-to-action,#3ea6ff)}
#ytpc-panel button[hidden]{display:none}
#ytpc-panel .ytp-bk-list{display:flex;flex-direction:column;gap:4px}
#ytpc-panel .ytp-bk-item{border-radius:8px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.16));background:var(--yt-spec-base-background,rgba(0,0,0,.12))}
#ytpc-panel .ytp-bk-irow{display:flex;align-items:center;gap:8px;padding:6px 10px}
#ytpc-panel .ytp-bk-ilabel{flex:1 1 auto;min-width:0;display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer}
#ytpc-panel input[type="checkbox"].ytp-bk-cb{display:inline-block;flex:0 0 auto;width:16px;height:16px;margin:0;accent-color:var(--yt-spec-call-to-action,#3ea6ff);cursor:pointer}
#ytpc-panel .ytp-bk-cnt{margin-left:auto;font-size:12px;color:var(--yt-spec-text-secondary,#606060);font-variant-numeric:tabular-nums}
#ytpc-panel .ytp-bk-exp{width:28px;min-height:28px;padding:0;justify-content:center;border-radius:6px;font-size:13px;color:var(--yt-spec-text-secondary,#606060)}
#ytpc-panel .ytp-bk-det{padding:6px 12px 8px 34px;border-top:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.12));font-size:12px;line-height:1.45;color:var(--yt-spec-text-secondary,#606060);word-break:break-word}
#ytpc-panel .ytp-bk-det[hidden]{display:none}
#ytpc-panel .ytp-bk-actions{display:flex;gap:8px}
#ytpc-panel .ytp-bk-btn{flex:1 1 0;min-height:38px;padding:0 14px;border-radius:20px;justify-content:center;font-size:13px;font-weight:500;background:var(--yt-spec-10-percent-layer,rgba(128,128,128,.18))}
#ytpc-panel .ytp-bk-btn.is-primary{background:var(--yt-spec-call-to-action,#3ea6ff);color:#0f0f0f}
#ytpc-panel .ytp-bk-btn:disabled{opacity:.45;cursor:not-allowed}
#ytpc-panel .ytp-bk-src{display:flex;align-items:center;gap:8px}
#ytpc-panel .ytp-bk-file-name{flex:1 1 auto;min-width:0;font-size:12px;color:var(--yt-spec-text-secondary,#606060);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytpc-panel .ytp-bk-ta{width:100%;margin:0}
#ytpc-panel .ytp-bk-ta:disabled{opacity:.45;cursor:not-allowed}
#ytpc-panel .ytp-bk-hint{margin:0;font-size:12px;color:var(--yt-spec-text-secondary,#606060)}
#ytpc-panel .ytp-bk-err{margin:0;font-size:12px;color:#e05a52}
#ytpc-panel .ytp-bm-tabs{flex:0 0 auto;display:grid;grid-template-columns:1fr 1fr;gap:4px;padding:6px 12px;border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.2))}
#ytpc-panel .ytp-bm-tab{min-height:32px;padding:0 10px;border-radius:8px;justify-content:center;gap:5px;font-size:12.5px;font-weight:500;color:var(--yt-spec-text-secondary,#606060)}
#ytpc-panel .ytp-bm-tab[aria-selected="true"]{background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.14));color:var(--yt-spec-text-primary,inherit);font-weight:600;box-shadow:inset 0 0 0 1px var(--yt-spec-10-percent-layer,rgba(128,128,128,.22))}
#ytpc-panel .ytp-bm-tcnt{font-size:11px;font-variant-numeric:tabular-nums;opacity:.78}
#ytpc-panel .ytp-bm-ctx{flex:0 0 auto;display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.2))}
#ytpc-panel .ytp-bm-back{width:auto;min-height:30px;padding:0 8px 0 6px;border-radius:7px;background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.12));font-size:12.5px;font-weight:500;gap:3px;flex:0 0 auto}
#ytpc-panel .ytp-bm-dot{width:7px;height:7px;border-radius:50%;background:#2ba640;flex:0 0 auto}
#ytpc-panel .ytp-bm-ctitle{flex:1 1 auto;min-width:0;font-size:13px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytpc-panel .ytp-bm-cta{flex:0 0 auto;width:auto;min-height:30px;padding:0 11px;border-radius:999px;background:var(--yt-spec-call-to-action,#3ea6ff);color:#0f0f0f;font-size:12px;font-weight:600;text-decoration:none;display:inline-flex;align-items:center;gap:4px;font-variant-numeric:tabular-nums;cursor:pointer}
#ytpc-panel .ytp-bm-cta:hover{filter:brightness(1.06)}
#ytpc-panel .ytp-bm-cta:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#065fd4);outline-offset:2px}
#ytpc-panel .ytp-bm-cta.is-subtle{background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.12));color:var(--yt-spec-call-to-action,#3ea6ff)}
#ytpc-panel .ytp-bm-filter{flex:0 0 auto;display:flex;align-items:center;gap:6px;padding:8px 12px 6px}
#ytpc-panel .ytp-bm-swrap{position:relative;flex:1 1 auto;min-width:0;display:flex;align-items:center}
#ytpc-panel .ytp-bm-search{width:100%;height:32px;padding:0 28px 0 10px;border-radius:8px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.3));background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.08));color:inherit;font:inherit;font-size:12.5px}
#ytpc-panel .ytp-bm-search:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#065fd4);outline-offset:-1px}
#ytpc-panel .ytp-bm-sclr{position:absolute;right:3px;width:24px;height:24px;min-height:24px;padding:0;justify-content:center;border-radius:5px;font-size:13px;color:var(--yt-spec-text-secondary,#606060)}
#ytpc-panel .ytp-bm-sort{flex:0 0 auto;height:32px;max-width:128px;padding:0 6px;border-radius:8px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.3));background:var(--yt-spec-base-background,#161616);color:inherit;font:inherit;font-size:12px;cursor:pointer}
#ytpc-panel .ytp-bm-sort:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#065fd4);outline-offset:1px}
#ytpc-panel .ytp-bm-note{margin:0 12px 4px;font-size:11.5px;color:var(--yt-spec-text-secondary,#606060)}
#ytpc-panel .ytp-bm-vrow{display:flex;align-items:center;gap:10px;min-height:52px;padding:7px 14px}
#ytpc-panel .ytp-bm-vmain{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:1px}
#ytpc-panel .ytp-bm-vtop{display:flex;align-items:center;gap:6px;min-width:0}
#ytpc-panel .ytp-bm-vtitle{font-size:13.5px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytpc-panel .ytp-bm-vtitle.is-legacy{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px}
#ytpc-panel .ytp-bm-live{padding:1px 6px;border-radius:999px;font-size:10.5px;font-weight:600;color:#2ba640;background:rgba(43,166,64,.16);flex:0 0 auto}
#ytpc-panel .ytp-bm-vsub{font-size:12px;color:var(--yt-spec-text-secondary,#606060);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}
#ytpc-panel .ytp-bm-pill{flex:0 0 auto;min-width:24px;height:20px;padding:0 6px;border-radius:999px;background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.12));border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.2));font-size:11.5px;font-weight:600;font-variant-numeric:tabular-nums;display:inline-flex;align-items:center;justify-content:center}
#ytpc-panel .ytp-bm-mrow{display:flex;align-items:center;gap:2px;padding:0 8px 0 0}
#ytpc-panel .ytp-bm-mrow.is-armed{background:rgba(224,90,82,.14)}
#ytpc-panel .ytp-bm-mmain{flex:1 1 auto;min-width:0;min-height:44px;padding:5px 8px 5px 12px;display:flex;align-items:center;gap:10px;color:inherit;text-decoration:none;text-align:left;cursor:pointer}
#ytpc-panel .ytp-bm-mmain:hover{background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.1))}
#ytpc-panel .ytp-bm-mmain:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#065fd4);outline-offset:-2px}
#ytpc-panel .ytp-bm-time{flex:0 0 auto;min-width:48px;padding:2px 6px;border-radius:5px;background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.12));color:var(--yt-spec-call-to-action,#3ea6ff);font-size:12px;font-weight:600;font-variant-numeric:tabular-nums;text-align:center}
#ytpc-panel .ytp-bm-mname{flex:1 1 auto;min-width:0;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytpc-panel .ytp-bm-mrow.is-armed .ytp-bm-mname{color:#e05a52;font-weight:500}
#ytpc-panel .ytp-bm-jump{font-size:12px;color:var(--yt-spec-text-secondary,#606060);flex:0 0 auto}
#ytpc-panel .ytp-bm-ibtn{width:34px;height:34px;min-height:34px;padding:0;justify-content:center;border-radius:50%;font-size:15px;flex:0 0 auto;color:var(--yt-spec-text-secondary,#606060)}
#ytpc-panel .ytp-bm-foot{flex:0 0 auto;border-top:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.2));padding:8px 12px;background:var(--yt-spec-base-background,#fff)}
#ytpc-panel .ytp-bm-factions{display:flex;align-items:center;gap:6px}
#ytpc-panel .ytp-bm-fbtn{flex:1 1 0;min-height:34px;padding:0 10px;border-radius:8px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.25));background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.1));font-size:12px;font-weight:500;white-space:nowrap;justify-content:center}
#ytpc-panel .ytp-bm-fbtn.is-done{border-color:#2ba640;color:#2ba640}
#ytpc-panel .ytp-bm-fbtn.is-danger{flex:0 0 76px;color:#e05a52;border-color:transparent;background:transparent;padding:0}
#ytpc-panel .ytp-bm-fbtn.is-danger:hover{background:rgba(224,90,82,.14)}
#ytpc-panel .ytp-bm-fbtn.is-armed{flex:0 0 76px;color:#fff;background:#e05a52;border-color:transparent;padding:0}
#ytpc-panel .ytp-bm-toast{position:absolute;left:12px;right:12px;bottom:60px;padding:7px 11px;border-radius:8px;background:var(--yt-spec-base-background,#212121);border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.3));box-shadow:0 6px 18px rgba(0,0,0,.35);font-size:12px;text-align:center;pointer-events:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytpc-panel .ytp-bm-toast.is-low{bottom:12px}
#ytpc-panel .ytp-bm-empty{margin:24px 16px;font-size:13px;line-height:1.45;color:var(--yt-spec-text-secondary,#606060);text-align:center}
#ytpc-panel .ytp-bm-ebtn{width:auto;margin:10px auto 0;min-height:34px;padding:0 14px;border-radius:17px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.25));background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.1));font-size:12.5px;font-weight:500;justify-content:center}
#ytpc-panel .ytp-bm-form{padding:10px 14px;display:flex;flex-direction:column;gap:10px}
#ytpc-panel .ytp-bm-field{display:flex;flex-direction:column;gap:4px}
#ytpc-panel .ytp-bm-field label{font-size:12px;font-weight:500;color:var(--yt-spec-text-secondary,#606060)}
#ytpc-panel .ytp-bm-input{width:100%;min-height:38px;padding:0 12px;border-radius:8px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.35));background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.08));color:inherit;font:inherit;font-size:13.5px}
#ytpc-panel .ytp-bm-input:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#065fd4);outline-offset:-1px}
@media (prefers-reduced-motion:reduce){#ytpc-panel *{transition:none!important;animation:none!important}}
#ytpc-panel .ytp-ra-body{flex:1 1 auto;overflow-y:auto;overscroll-behavior:contain;padding:14px 16px 16px;display:flex;flex-direction:column;gap:14px}
#ytpc-panel .ytp-ra-banner{display:flex;align-items:flex-start;gap:10px;padding:11px 13px;border-radius:10px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.22));background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.08))}
#ytpc-panel .ytp-ra-banner.is-applied{border-color:rgba(43,166,64,.35);background:rgba(43,166,64,.12)}
#ytpc-panel .ytp-ra-banner.is-disabled{border-color:rgba(62,166,255,.3);background:rgba(62,166,255,.1)}
#ytpc-panel .ytp-ra-icon{width:18px;height:18px;margin-top:2px;flex:0 0 auto;color:var(--yt-spec-call-to-action,#3ea6ff)}
#ytpc-panel .ytp-ra-banner.is-applied .ytp-ra-icon{color:#2ba640}
html:not([dark]) #ytpc-panel .ytp-ra-banner.is-applied .ytp-ra-icon{color:#137333}
#ytpc-panel .ytp-ra-btitle{margin:0;font-size:13.5px;font-weight:600;line-height:1.35}
#ytpc-panel .ytp-ra-bmeta{margin:2px 0 0;font-size:12px;color:var(--yt-spec-text-secondary,#606060);font-variant-numeric:tabular-nums}
#ytpc-panel .ytp-ra-sec{display:flex;flex-direction:column;gap:6px}
#ytpc-panel .ytp-ra-label{margin:0;font-size:12.5px;font-weight:600;color:var(--yt-spec-text-secondary,#606060)}
#ytpc-panel .ytp-ra-copy{margin:0;font-size:13px;line-height:1.5}
#ytpc-panel .ytp-ra-card{border-radius:10px;background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.08));border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.2));overflow:hidden}
#ytpc-panel .ytp-ra-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 12px;font-size:13px;border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.16))}
#ytpc-panel .ytp-ra-row:last-child{border-bottom:0}
#ytpc-panel .ytp-ra-name{font-weight:500}
#ytpc-panel .ytp-ra-val{font-size:12.5px;color:var(--yt-spec-text-secondary,#606060);text-align:right;font-variant-numeric:tabular-nums}
#ytpc-panel .ytp-ra-empty{margin:0;padding:11px 12px;font-size:13px;color:var(--yt-spec-text-secondary,#606060)}
#ytpc-panel .ytp-ra-how{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:7px}
#ytpc-panel .ytp-ra-how li{display:flex;align-items:flex-start;gap:9px;font-size:12.5px;line-height:1.48;color:var(--yt-spec-text-secondary,#606060)}
#ytpc-panel .ytp-ra-how strong{color:var(--yt-spec-text-primary,inherit);font-weight:600}
#ytpc-panel .ytp-ra-hicon{width:15px;height:15px;margin-top:2px;flex:0 0 auto;color:var(--yt-spec-text-secondary,#606060)}
#ytpc-panel .ytp-ra-foot{flex:0 0 auto;display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:10px 14px;border-top:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.2))}
#ytpc-panel .ytp-ra-btn{width:auto;min-height:44px;padding:0 18px;border-radius:999px;font-size:13.5px;font-weight:600;justify-content:center;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.28));background:transparent;color:inherit}
#ytpc-panel .ytp-ra-btn:hover{background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.12))}
#ytpc-panel .ytp-ra-btn:active{background:var(--yt-spec-10-percent-layer,rgba(128,128,128,.22))}
#ytpc-panel .ytp-ra-btn.is-primary{min-width:120px;border:0;background:var(--yt-spec-call-to-action,#3ea6ff);color:var(--yt-spec-text-primary-inverse,#0f0f0f)}
#ytpc-panel .ytp-ra-btn.is-primary:hover{opacity:.92}
#ytpc-panel .ytp-ra-btn.is-primary:active{opacity:.82}
`;

  const RA_FLOAT_CSS = `
#ytpc-ra-float,#ytpc-ra-float *{box-sizing:border-box}
#ytpc-ra-float{position:fixed;right:18px;bottom:18px;z-index:2147483647;width:min(320px,calc(100vw - 24px));border-radius:12px;background:var(--yt-spec-base-background,#181818);color:var(--yt-spec-text-primary,#f1f1f1);border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.24));box-shadow:0 12px 30px rgba(0,0,0,.44);font-family:Roboto,Arial,sans-serif;overflow:hidden;animation:ytpcRaPop 150ms cubic-bezier(.2,.8,.2,1)}
@media (max-width:520px){#ytpc-ra-float{left:12px;right:12px;bottom:12px;width:auto}}
@keyframes ytpcRaPop{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}
@media (prefers-reduced-motion:reduce){#ytpc-ra-float{animation:none}}
#ytpc-ra-float .ytp-raf-head{display:flex;align-items:center;gap:9px;padding:10px 10px 9px 12px;background:rgba(43,166,64,.12);border-bottom:1px solid rgba(43,166,64,.28)}
#ytpc-ra-float .ytp-raf-head.is-disabled{background:rgba(62,166,255,.1);border-bottom-color:rgba(62,166,255,.28)}
#ytpc-ra-float .ytp-raf-icon{width:16px;height:16px;flex:0 0 auto;color:#2ba640}
html:not([dark]) #ytpc-ra-float .ytp-raf-icon{color:#137333}
#ytpc-ra-float .ytp-raf-head.is-disabled .ytp-raf-icon{color:var(--yt-spec-call-to-action,#3ea6ff)}
#ytpc-ra-float .ytp-raf-text{flex:1 1 auto;min-width:0}
#ytpc-ra-float .ytp-raf-title{margin:0;font-size:13px;font-weight:600;line-height:1.3}
#ytpc-ra-float .ytp-raf-meta{margin:1px 0 0;font-size:11px;color:var(--yt-spec-text-secondary,#aaa);font-variant-numeric:tabular-nums}
#ytpc-ra-float .ytp-raf-close{width:44px;height:44px;margin:-7px -6px -7px 0;padding:0;border:0;border-radius:50%;background:transparent;color:inherit;font:inherit;font-size:18px;line-height:1;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;flex:0 0 auto}
#ytpc-ra-float .ytp-raf-close:hover{background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.14))}
#ytpc-ra-float .ytp-raf-close:active{background:var(--yt-spec-10-percent-layer,rgba(128,128,128,.24))}
#ytpc-ra-float .ytp-raf-close:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#3ea6ff);outline-offset:-2px}
#ytpc-ra-float .ytp-raf-list{padding:6px 12px 8px;display:flex;flex-direction:column}
#ytpc-ra-float .ytp-raf-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:5px 0;font-size:12px;border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.16))}
#ytpc-ra-float .ytp-raf-row:last-child{border-bottom:0}
#ytpc-ra-float .ytp-raf-name{font-weight:500}
#ytpc-ra-float .ytp-raf-val{color:var(--yt-spec-text-secondary,#aaa);text-align:right;font-variant-numeric:tabular-nums}
#ytpc-ra-float .ytp-raf-off{padding:5px 0 2px;font-size:11px;color:var(--yt-spec-text-secondary,#aaa)}
`;

  const state = { view: 'home', sub: null, rowKey: null, resetArmed: false, backupSub: null, openedFrom: 'settings', reapplied: false, reappliedAt: '' };
  const bm = {
    tab: 'thisVideo',
    selectedId: null,
    formMode: null,
    formVideoId: null,
    editAt: null,
    armedMarkAt: null,
    armedClearAll: false,
    query: '',
    sort: 'recent',
    markQuery: '',
    markSort: 'timeAsc',
    copyDone: false,
    dlDone: false,
    toast: '',
  };
  let bmCopyTimer = 0;
  let bmDlTimer = 0;
  let bmToastTimer = 0;
  let addPausedVideo = null;

  function resetBmState() {
    clearTimeout(bmCopyTimer);
    clearTimeout(bmDlTimer);
    clearTimeout(bmToastTimer);
    bm.tab = videoIdFromUrl() ? 'thisVideo' : 'allVideos';
    bm.selectedId = null;
    bm.formMode = null;
    bm.formVideoId = null;
    bm.editAt = null;
    bm.armedMarkAt = null;
    bm.armedClearAll = false;
    bm.query = '';
    bm.sort = 'recent';
    bm.markQuery = '';
    bm.markSort = 'timeAsc';
    bm.copyDone = false;
    bm.dlDone = false;
    bm.toast = '';
  }

  function showBmToast(text) {
    clearTimeout(bmToastTimer);
    bm.toast = text;
    bmToastTimer = setTimeout(() => {
      bm.toast = '';
      if (state.view === 'marks' && document.getElementById('ytpc-panel')) render();
    }, 2200);
  }

  function resumeAddPause() {
    if (addPausedVideo && addPausedVideo === currentVideo() && addPausedVideo.paused) {
      addPausedVideo.play()?.catch?.(() => {});
    }
    addPausedVideo = null;
  }

  let scrollLockCount = 0;
  let savedScrollStyle = null;

  function lockPageScroll() {
    if (scrollLockCount === 0) {
      const root = document.documentElement;
      const body = document.body;
      const gap = Math.max(0, window.innerWidth - root.clientWidth);
      savedScrollStyle = {
        rootOverflow: root.style.overflow,
        rootPaddingRight: root.style.paddingRight,
        bodyOverflow: body ? body.style.overflow : '',
      };
      root.style.overflow = 'hidden';
      if (body) body.style.overflow = 'hidden';
      if (gap > 0) root.style.paddingRight = `${gap}px`;
    }
    scrollLockCount++;
  }

  function unlockPageScroll() {
    if (scrollLockCount <= 0) return;
    scrollLockCount--;
    if (scrollLockCount === 0 && savedScrollStyle) {
      const root = document.documentElement;
      const body = document.body;
      root.style.overflow = savedScrollStyle.rootOverflow;
      root.style.paddingRight = savedScrollStyle.rootPaddingRight;
      if (body) body.style.overflow = savedScrollStyle.bodyOverflow;
      savedScrollStyle = null;
    }
  }

  window.addEventListener('pagehide', () => {
    while (scrollLockCount > 0) unlockPageScroll();
  });

  function closePanel() {
    state.resetArmed = false;
    state.backupSub = null;
    clearTimeout(bmCopyTimer);
    clearTimeout(bmDlTimer);
    clearTimeout(bmToastTimer);
    resumeAddPause();
    document.removeEventListener('keydown', onKey, true);
    const backdrop = document.getElementById('ytpc-backdrop');
    if (backdrop) {
      backdrop.remove();
      unlockPageScroll();
    }
    document.getElementById('ytpc-style')?.remove();
  }

  function onKey(e) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      state.resetArmed = false;
      const active = document.activeElement;
      if (active && active.id === 'ytpc-backup' && active.value.trim()) {
        document.querySelector('#ytpc-panel [aria-label="Close"]')?.focus();
        return;
      }
      resumeAddPause();
      if (state.view === 'marks') {
        if (bm.formMode) { bm.formMode = null; render(); }
        else if (bm.tab === 'allVideos' && bm.selectedId) {
          bm.selectedId = null;
          bm.markQuery = '';
          bm.armedMarkAt = null;
          bm.armedClearAll = false;
          render();
        } else if (state.openedFrom === 'settings') {
          state.view = 'sub';
          state.sub = 'bookmarks';
          render();
        } else {
          closePanel();
        }
        return;
      }
      if (state.view === 'addMark') {
        if (state.openedFrom === 'hotkey') closePanel();
        else { state.view = 'sub'; state.sub = 'bookmarks'; render(); }
        return;
      }
      if (state.view === 'options') { state.view = 'sub'; render(); }
      else if (state.view === 'reapply') { if (state.openedFrom === 'settings') { state.view = 'home'; render(); } else closePanel(); }
      else if (state.view === 'backup' && state.backupSub) { state.backupSub = null; render(); }
      else if (state.view === 'sub' || state.view === 'backup') { state.view = 'home'; state.backupSub = null; render(); }
      else closePanel();
      return;
    }
    if (e.key !== 'Tab') return;
    const panel = document.getElementById('ytpc-panel');
    if (!panel) return;
    const items = [...panel.querySelectorAll('a[href], button:not([hidden]):not(:disabled), input:not([hidden]):not(:disabled), select:not([hidden]):not(:disabled), textarea:not([hidden]):not(:disabled)')];
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (!items.includes(document.activeElement)) {
      e.preventDefault();
      first.focus();
    } else if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  function header(titleText, onBack, crumb) {
    const head = document.createElement('div');
    head.className = 'ytp-head';
    if (onBack) {
      const back = document.createElement('button');
      back.type = 'button';
      back.className = 'ytp-icon';
      back.setAttribute('aria-label', 'Back');
      back.textContent = '\u2190';
      back.addEventListener('click', () => { state.resetArmed = false; resumeAddPause(); onBack(); });
      head.append(back);
    } else {
      const spacer = document.createElement('span');
      spacer.className = 'ytp-spacer';
      head.append(spacer);
    }
    const wrap = document.createElement('div');
    wrap.className = 'ytp-title-wrap';
    if (crumb) {
      const c = document.createElement('span');
      c.className = 'ytp-crumb';
      c.textContent = crumb;
      wrap.append(c);
    }
    const h2 = document.createElement('h2');
    h2.textContent = titleText;
    wrap.append(h2);
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'ytp-icon';
    close.setAttribute('aria-label', 'Close');
    close.textContent = '\u00d7';
    close.addEventListener('click', closePanel);
    head.append(wrap, close);
    return head;
  }

  function rowBtn(label, val, onClick, opts = {}) {
    const btn = document.createElement('button');
    btn.type = 'button';
    if (opts.disabled) btn.disabled = true;
    if (opts.pressed !== undefined) btn.setAttribute('aria-pressed', opts.pressed ? 'true' : 'false');
    const name = document.createElement('span');
    name.textContent = label;
    btn.append(name);
    if (val !== undefined) {
      const v = document.createElement('span');
      v.className = 'ytp-val';
      v.textContent = val;
      btn.append(v);
    }
    if (opts.chevron) {
      const c = document.createElement('span');
      c.className = 'ytp-chev';
      c.textContent = '\u203a';
      btn.append(c);
    }
    if (opts.checked) {
      const ck = document.createElement('span');
      ck.className = 'ytp-check';
      ck.textContent = '\u2713';
      btn.append(ck);
    }
    btn.addEventListener('click', () => {
      if (!opts.keepArmed) state.resetArmed = false;
      onClick();
    });
    return btn;
  }

  let bufSyncTimer = 0;
  let bufSyncTries = 0;
  function scheduleBufferSync() {
    clearTimeout(bufSyncTimer);
    bufSyncTimer = 0;
    bufSyncTries = 0;
    const tick = () => {
      hookBufferVideo();
      syncBufferButton();
      const needsButton = enabled() && get('bufferButton', true) === true && Boolean(videoIdFromUrl());
      const hasVideo = Boolean(currentVideo());
      const hasButton = !needsButton || Boolean(document.getElementById('ytpc-buf-refresh'));
      if (!videoIdFromUrl() || (hasVideo && hasButton) || ++bufSyncTries >= 8) return;
      bufSyncTimer = setTimeout(tick, 400);
    };
    tick();
  }

  function applyAll() {
    if (!enabled()) clearBufferTimers();
    else if (!flag('bufferAuto', false)) {
      clearTimeout(bufStallTimer);
      bufStallTimer = 0;
      clearTimeout(bufNetTimer);
      bufNetTimer = 0;
    }
    hookVideo();
    scheduleBufferSync();
    startQualityWatchdog();
    startPlaybackSync();
    syncAutoplay();
    scheduleExpand();
    backfillCurrentMeta();
    drawMenu();
  }

  function render(preserveFocus = false) {
    const selStart = preserveFocus ? document.activeElement?.selectionStart : null;
    const panel = document.getElementById('ytpc-panel');
    if (!panel) return;
    panel.textContent = '';

    const body = document.createElement('div');
    body.className = 'ytp-body';

    if (state.view === 'home') {
      panel.append(header('YouTube: Playback Custom'), body);
      const desc = document.createElement('p');
      desc.className = 'ytp-desc';
      desc.textContent = 'Quality, playback defaults, autoplay behavior, watch page tweaks, and video bookmarks.';
      body.append(desc, document.createElement('hr'));
      const on = enabled();
      body.append(rowBtn('Enabled', on ? 'On' : 'Off', () => {
        put('on', !on);
        applyAll();
        render();
      }, { pressed: on }));

      const group = document.createElement('div');
      group.className = on ? 'ytp-group' : 'ytp-group is-disabled';
      const sec = document.createElement('div');
      sec.className = 'ytp-section';
      sec.textContent = 'Sub-sections';
      group.append(sec);
      for (const s of SUBSECTIONS) {
        group.append(rowBtn(s.title, s.summary(), () => {
          state.view = 'sub';
          state.sub = s.id;
          render();
        }, { chevron: true, disabled: !on }));
      }
      body.append(group, document.createElement('hr'));
      body.append(rowBtn('Backup', undefined, () => {
        state.view = 'backup';
        state.backupSub = null;
        render();
      }, { chevron: true }));
      body.append(rowBtn('Reapply Settings', 'Checkpoint', () => {
        state.view = 'reapply';
        state.openedFrom = 'settings';
        state.reapplied = false;
        state.reappliedAt = '';
        render();
      }, { chevron: true }));

      const reset = rowBtn(
        state.resetArmed ? 'Click again to reset Playback Custom' : 'Reset Playback Custom',
        undefined,
        () => {
          if (!state.resetArmed) { state.resetArmed = true; render(); return; }
          state.resetArmed = false;
          if (typeof GM_deleteValue === 'function') {
            GM_deleteValue('ytpc.on');
            for (const s of SUBSECTIONS) for (const r of s.rows) if (r.type !== 'action') GM_deleteValue(`ytpc.${r.key}`);
          } else {
            put('on', true);
            for (const s of SUBSECTIONS) for (const r of s.rows) if (r.type !== 'action') put(r.key, r.def);
          }
          applyAll();
          render();
        },
        { keepArmed: true }
      );
      reset.className = state.resetArmed ? 'ytp-reset is-armed' : 'ytp-reset';
      body.append(reset);
      return;
    }

    if (state.view === 'reapply') {
      closeReapplyFloat();
      const fromSettings = state.openedFrom === 'settings';
      const applied = state.reapplied === true;
      const snap = reapplySnapshot();
      panel.append(header('Reapply Settings', fromSettings ? () => { state.view = 'home'; render(); } : null, fromSettings ? 'Playback Custom' : ''));
      const rBody = document.createElement('div');
      rBody.className = 'ytp-ra-body';
      rBody.append(...buildReapplySections(snap, applied, state.reappliedAt));
      const foot = document.createElement('div');
      foot.className = 'ytp-ra-foot';
      if (applied) {
        const cBtn = document.createElement('button');
        cBtn.type = 'button'; cBtn.className = 'ytp-ra-btn'; cBtn.textContent = 'Close';
        cBtn.addEventListener('click', closePanel);
        foot.append(cBtn);
      }
      const pBtn = document.createElement('button');
      pBtn.type = 'button'; pBtn.className = 'ytp-ra-btn is-primary';
      pBtn.textContent = applied ? 'Reapply again' : 'Reapply';
      pBtn.addEventListener('click', () => {
        reapplyAll();
        state.reapplied = true;
        state.reappliedAt = raNowTime();
        render();
      });
      foot.append(pBtn);
      panel.append(rBody, foot);
      pBtn.focus();
      return;
    }

    if (state.view === 'backup') {
      const GROUPS = [
        { id: 'module', label: 'Module Toggle', keys: ['on'] },
        ...SUBSECTIONS.map((s) => ({
          id: s.id,
          label: s.title,
          keys: s.id === 'bookmarks'
            ? [...s.rows.filter((r) => r.type !== 'action').map((r) => r.key), 'marks', 'markMeta']
            : s.rows.filter((r) => r.type !== 'action').map((r) => r.key),
        })),
      ];
      const VALID_ROWS = new Map(SUBSECTIONS.flatMap((s) => s.rows.filter((r) => r.type !== 'action').map((r) => [r.key, r])));
      const fmtVal = (v) => (typeof v === 'boolean' ? (v ? 'On' : 'Off') : v && typeof v === 'object' ? `${Object.keys(v).length} entries` : String(v));
      const validVal = (k, v) => {
        if (k === 'on') return typeof v === 'boolean';
        if (k === 'marks') return isMarkMap(v);
        if (k === 'markMeta') return isMarkMetaMap(v);
        const r = VALID_ROWS.get(k);
        if (!r) return false;
        if (r.type === 'toggle') return typeof v === 'boolean';
        if (r.type === 'choice') return r.options.some(([opt]) => opt === v);
        return false;
      };
      const storedGroups = () => GROUPS.map((g) => ({
        ...g,
        entries: g.keys.map((k) => [k, GM_getValue(`ytpc.${k}`)]).filter(([, v]) => v !== undefined),
      }));
      const scriptVer = (typeof GM_info === 'object' && GM_info && GM_info.script && GM_info.script.version) ? String(GM_info.script.version) : '2.16';
      const buildExport = (selIds, fmt) => {
        const gs = storedGroups().filter((g) => selIds.has(g.id));
        if (fmt === 'txt') {
          const lines = [`youtube-playback-custom backup (${scriptVer})`, `Exported: ${new Date().toISOString()}`, ''];
          for (const g of gs) {
            lines.push(`[${g.label}]`);
            if (!g.entries.length) lines.push('  (defaults only)');
            else for (const [k, v] of g.entries) lines.push(`  ${k}: ${fmtVal(v)}`);
            lines.push('');
          }
          return lines.join('\n').trimEnd() + '\n';
        }
        const settings = {};
        for (const g of gs) for (const [k, v] of g.entries) settings[k] = v;
        const payload = { script: 'youtube-playback-custom', version: scriptVer, format: 1, exportedAt: new Date().toISOString(), settings };
        return fmt === 'compact' ? JSON.stringify(payload) : JSON.stringify(payload, null, 2);
      };
      const LIBRARY_KEYS = new Set(['marks', 'markMeta']);
      const isOwnKey = (k) => k === 'on' || LIBRARY_KEYS.has(k) || VALID_ROWS.has(k);
      const parseBackup = (text) => {
        let data;
        try { data = JSON.parse(text); } catch { return { error: 'That is not valid JSON.' }; }
        const settings = data && data.settings;
        if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return { error: 'That JSON has no settings object.' };
        const src = typeof data.script === 'string' ? data.script.trim() : '';
        const fromCol = src === 'youtube-custom-collection';
        if (src && src !== 'youtube-playback-custom' && !fromCol) return { error: `This export belongs to "${src}".` };
        const valid = [];
        const skipped = [];
        const present = new Set();
        for (const [rk, v] of Object.entries(settings)) {
          const k = fromCol
            ? (rk === 'playbackOn' ? 'on' : rk === 'bookmarks' ? 'marks' : rk === 'bookmarkMeta' ? 'markMeta' : rk)
            : (rk === 'bookmarks' ? 'marks' : rk === 'bookmarkMeta' ? 'markMeta' : rk);
          if (isOwnKey(k)) present.add(k);
          if (validVal(k, v)) valid.push([k, v]);
          else if (!fromCol || isOwnKey(k)) skipped.push(rk);
        }
        return { valid, skipped, present };
      };
      const makeList = (gs, sel, onToggle, pfx) => {
        const list = document.createElement('div'); list.className = 'ytp-bk-list';
        for (const g of gs) {
          const item = document.createElement('div'); item.className = 'ytp-bk-item';
          const irow = document.createElement('div'); irow.className = 'ytp-bk-irow';
          const lab = document.createElement('label'); lab.className = 'ytp-bk-ilabel';
          const cb = document.createElement('input'); cb.type = 'checkbox'; cb.className = 'ytp-bk-cb'; cb.id = `${pfx}-${g.id}`; cb.checked = sel.has(g.id);
          cb.addEventListener('change', () => { if (cb.checked) sel.add(g.id); else sel.delete(g.id); onToggle(); });
          const nm = document.createElement('span'); nm.textContent = g.label;
          const cnt = document.createElement('span'); cnt.className = 'ytp-bk-cnt'; cnt.textContent = g.entries.length ? `${g.entries.length} key${g.entries.length === 1 ? '' : 's'}` : 'Defaults';
          lab.append(cb, nm, cnt);
          const det = document.createElement('div'); det.className = 'ytp-bk-det'; det.hidden = true;
          det.textContent = g.entries.length ? g.entries.map(([k, v]) => `${k}: ${fmtVal(v)}`).join(' · ') : 'Using default values';
          const exp = document.createElement('button'); exp.type = 'button'; exp.className = 'ytp-bk-exp'; exp.setAttribute('aria-expanded', 'false'); exp.setAttribute('aria-label', `Details for ${g.label}`); exp.textContent = '\u25b8';
          exp.addEventListener('click', () => { const open = det.hidden; det.hidden = !open; exp.setAttribute('aria-expanded', String(open)); exp.textContent = open ? '\u25be' : '\u25b8'; });
          irow.append(lab, exp); item.append(irow, det); list.append(item);
        }
        return list;
      };

      if (state.backupSub === 'export') {
        panel.append(header('Export', () => { state.backupSub = null; render(); }, 'Playback Custom \u203a Backup'), body);
        const gs = storedGroups();
        const sel = new Set(gs.map((g) => g.id));
        const card = document.createElement('div'); card.className = 'ytp-bk-card';
        const fmtField = document.createElement('div'); fmtField.className = 'ytp-bk-field';
        const fmtLab = document.createElement('label'); fmtLab.htmlFor = 'ytpc-export-format'; fmtLab.textContent = 'Format';
        const fmtSel = document.createElement('select'); fmtSel.id = 'ytpc-export-format'; fmtSel.className = 'ytp-bk-select';
        for (const [v, t] of [['json', 'JSON (Formatted)'], ['compact', 'JSON (Compact)'], ['txt', 'Plain text summary (.txt)']]) {
          const o = document.createElement('option'); o.value = v; o.textContent = t; fmtSel.append(o);
        }
        fmtField.append(fmtLab, fmtSel);
        const hd = document.createElement('div'); hd.className = 'ytp-bk-head';
        const ti = document.createElement('span'); ti.className = 'ytp-bk-title'; ti.textContent = 'Select sections';
        const tg = document.createElement('button'); tg.type = 'button'; tg.className = 'ytp-bk-link'; tg.textContent = 'Deselect all';
        hd.append(ti, tg);
        const acts = document.createElement('div'); acts.className = 'ytp-bk-actions';
        const copyBtn = document.createElement('button'); copyBtn.id = 'ytpc-export-copy'; copyBtn.type = 'button'; copyBtn.className = 'ytp-bk-btn'; copyBtn.textContent = 'Copy';
        const dlBtn = document.createElement('button'); dlBtn.id = 'ytpc-export-download'; dlBtn.type = 'button'; dlBtn.className = 'ytp-bk-btn is-primary'; dlBtn.textContent = 'Download .json';
        acts.append(copyBtn, dlBtn);
        const status = document.createElement('p'); status.className = 'ytp-status'; status.setAttribute('role', 'status');
        const sync = () => { tg.textContent = sel.size === gs.length ? 'Deselect all' : 'Select all'; copyBtn.disabled = sel.size === 0; dlBtn.disabled = sel.size === 0; dlBtn.textContent = fmtSel.value === 'txt' ? 'Download .txt' : 'Download .json'; };
        const listEl = makeList(gs, sel, sync, 'ytpc-exp');
        tg.addEventListener('click', () => { const all = sel.size !== gs.length; sel.clear(); if (all) for (const g of gs) sel.add(g.id); for (const cb of listEl.querySelectorAll('input[type="checkbox"]')) cb.checked = all; sync(); });
        fmtSel.addEventListener('change', sync);
        let ct = 0;
        copyBtn.addEventListener('click', async () => {
          clearTimeout(ct);
          try { await navigator.clipboard.writeText(buildExport(sel, fmtSel.value)); copyBtn.textContent = 'Copied'; status.textContent = ''; ct = setTimeout(() => { if (copyBtn.isConnected) copyBtn.textContent = 'Copy'; }, 1500); }
          catch { status.textContent = 'Clipboard blocked. Use Download instead.'; }
        });
        let dt = 0;
        dlBtn.addEventListener('click', () => {
          clearTimeout(dt);
          const ext = fmtSel.value === 'txt' ? 'txt' : 'json';
          const blob = new Blob([buildExport(sel, fmtSel.value)], { type: ext === 'txt' ? 'text/plain' : 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a'); a.href = url; a.download = `youtube-playback-custom-${new Date().toISOString().slice(0, 10)}.${ext}`;
          document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
          dlBtn.textContent = 'Downloaded'; dt = setTimeout(() => { if (dlBtn.isConnected) sync(); }, 1500);
        });
        card.append(fmtField, hd, listEl, acts); body.append(card, status); sync(); fmtSel.focus(); return;
      }

      if (state.backupSub === 'import') {
        panel.append(header('Import', () => { state.backupSub = null; render(); }, 'Playback Custom \u203a Backup'), body);
        const warn = document.createElement('div'); warn.className = 'ytp-bk-warn'; warn.textContent = 'Importing will replace the settings you check below. Unchecked sections stay untouched.';
        const srcCard = document.createElement('div'); srcCard.className = 'ytp-bk-card';
        const srcTitle = document.createElement('p'); srcTitle.className = 'ytp-bk-title'; srcTitle.textContent = 'Choose a backup source';
        const fileIn = document.createElement('input'); fileIn.id = 'ytpc-backup-file'; fileIn.type = 'file'; fileIn.accept = '.json,application/json'; fileIn.hidden = true; fileIn.style.display = 'none';
        const fRow = document.createElement('div'); fRow.className = 'ytp-bk-src';
        const fBtn = document.createElement('button'); fBtn.id = 'ytpc-backup-file-btn'; fBtn.type = 'button'; fBtn.className = 'ytp-bk-btn'; fBtn.textContent = 'Select .json file';
        const fName = document.createElement('span'); fName.className = 'ytp-bk-file-name';
        const fClr = document.createElement('button'); fClr.type = 'button'; fClr.className = 'ytp-bk-link'; fClr.textContent = 'Clear'; fClr.hidden = true;
        fRow.append(fBtn, fName, fClr);
        const pHead = document.createElement('div'); pHead.className = 'ytp-bk-head';
        const pLab = document.createElement('label'); pLab.htmlFor = 'ytpc-backup'; pLab.style.fontSize = '12px'; pLab.textContent = 'Or paste JSON';
        const pClr = document.createElement('button'); pClr.type = 'button'; pClr.className = 'ytp-bk-link'; pClr.textContent = 'Clear'; pClr.hidden = true;
        pHead.append(pLab, pClr);
        const box = document.createElement('textarea'); box.id = 'ytpc-backup'; box.className = 'ytp-textarea ytp-bk-ta'; box.spellcheck = false; box.placeholder = 'Paste exported JSON here';
        const hint = document.createElement('p'); hint.className = 'ytp-bk-hint';
        srcCard.append(srcTitle, fRow, fileIn, pHead, box, hint);
        const pWrap = document.createElement('div');
        const status = document.createElement('p'); status.className = 'ytp-status'; status.setAttribute('role', 'status');
        body.append(warn, srcCard, pWrap, status);

        let fText = ''; let fLoaded = '';
        const renderPrev = () => {
          pWrap.textContent = '';
          const hasF = Boolean(fLoaded); const hasP = Boolean(box.value.trim());
          fBtn.disabled = hasP; fClr.hidden = !hasF; fName.textContent = fLoaded;
          box.disabled = hasF; pClr.hidden = !hasP;
          hint.textContent = hasF ? 'Clear the selected file to paste JSON instead.' : hasP ? 'Clear the pasted JSON to select a file instead.' : 'Also accepts YouTube: Custom Collection backups.';
          const raw = hasF ? fText : box.value;
          if (!raw.trim()) return;
          const p = parseBackup(raw);
          if (p.error) { const ec = document.createElement('div'); ec.className = 'ytp-bk-card'; const ep = document.createElement('p'); ep.className = 'ytp-bk-err'; ep.textContent = p.error; ec.append(ep); pWrap.append(ec); return; }
          const gs = GROUPS.map((g) => ({ ...g, entries: p.valid.filter(([k]) => g.keys.includes(k)) })).filter((g) => g.entries.length);
          if (!gs.length) { const ec = document.createElement('div'); ec.className = 'ytp-bk-card'; const ep = document.createElement('p'); ep.className = 'ytp-bk-err'; ep.textContent = 'No recognised settings found in this backup.'; ec.append(ep); pWrap.append(ec); return; }
          const checked = new Set(gs.map((g) => g.id));
          const pc = document.createElement('div'); pc.className = 'ytp-bk-card';
          const ph = document.createElement('div'); ph.className = 'ytp-bk-head';
          const pt = document.createElement('span'); pt.className = 'ytp-bk-title'; pt.textContent = 'Import preview (not applied yet)';
          const ptg = document.createElement('button'); ptg.type = 'button'; ptg.className = 'ytp-bk-link'; ptg.textContent = 'Deselect all';
          ph.append(pt, ptg);
          const imp = document.createElement('button'); imp.id = 'ytpc-import'; imp.type = 'button'; imp.className = 'ytp-bk-btn is-primary';
          const syncImp = () => { const c = gs.filter((g) => checked.has(g.id)).reduce((s, g) => s + g.entries.length, 0); ptg.textContent = checked.size === gs.length ? 'Deselect all' : 'Select all'; imp.disabled = checked.size === 0; imp.textContent = c ? `Apply ${c} checked setting${c === 1 ? '' : 's'}` : 'Select at least one section'; };
          const listEl = makeList(gs, checked, syncImp, 'ytpc-imp');
          ptg.addEventListener('click', () => { const all = checked.size !== gs.length; checked.clear(); if (all) for (const g of gs) checked.add(g.id); for (const cb of listEl.querySelectorAll('input[type="checkbox"]')) cb.checked = all; syncImp(); });
          imp.addEventListener('click', () => {
            if (!checked.size) return;
            const chosen = gs.filter((g) => checked.has(g.id));
            if (typeof GM_deleteValue === 'function') {
              for (const g of chosen) {
                for (const k of g.keys) {
                  if (LIBRARY_KEYS.has(k) && !p.present.has(k)) continue;
                  GM_deleteValue(`ytpc.${k}`);
                }
              }
            }
            let applied = 0;
            for (const g of chosen) for (const [k, v] of g.entries) { put(k, v); applied++; }
            applyAll();
            status.textContent = p.skipped.length ? `Imported ${applied}, skipped ${p.skipped.length} unknown or invalid: ${p.skipped.slice(0, 5).join(', ')}${p.skipped.length > 5 ? ` and ${p.skipped.length - 5} more` : ''}.` : `Imported ${applied} setting${applied === 1 ? '' : 's'}.`;
          });
          pc.append(ph, listEl);
          if (p.skipped.length) { const sk = document.createElement('p'); sk.className = 'ytp-bk-hint'; sk.textContent = `${p.skipped.length} unknown or invalid key${p.skipped.length === 1 ? '' : 's'} will be skipped.`; pc.append(sk); }
          pc.append(imp); pWrap.append(pc); syncImp();
        };
        fBtn.addEventListener('click', () => fileIn.click());
        fileIn.addEventListener('change', async () => {
          const f = fileIn.files && fileIn.files[0]; fileIn.value = '';
          if (!f) return;
          if (f.size > 2 * 1024 * 1024) { status.textContent = 'File is too large (max 2 MB).'; return; }
          try { fText = await f.text(); fLoaded = f.name; status.textContent = ''; renderPrev(); } catch { status.textContent = 'Could not read that file.'; }
        });
        fClr.addEventListener('click', () => { fText = ''; fLoaded = ''; status.textContent = ''; renderPrev(); });
        pClr.addEventListener('click', () => { box.value = ''; status.textContent = ''; renderPrev(); });
        box.addEventListener('input', () => { status.textContent = ''; renderPrev(); });
        renderPrev(); fBtn.focus(); return;
      }

      panel.append(header('Backup', () => { state.view = 'home'; state.backupSub = null; render(); }, 'Playback Custom'), body);
      const desc = document.createElement('p'); desc.className = 'ytp-desc'; desc.textContent = 'Export selected sections or preview and import a backup file or JSON text.';
      body.append(desc, document.createElement('hr'));
      const total = storedGroups().reduce((s, g) => s + g.entries.length, 0);
      body.append(
        rowBtn('Export', total ? `${total} keys` : 'Defaults only', () => { state.backupSub = 'export'; render(); }, { chevron: true }),
        rowBtn('Import', 'File or JSON', () => { state.backupSub = 'import'; render(); }, { chevron: true })
      );
      return;
    }

    if (state.view === 'marks') {
      const watchId = videoIdFromUrl();
      if (!watchId) bm.tab = 'allVideos';
      const fromSettings = state.openedFrom === 'settings';
      panel.append(header(
        'Bookmarks',
        fromSettings ? () => { state.view = 'sub'; state.sub = 'bookmarks'; render(); } : null,
        fromSettings ? 'Playback Custom \u203a Video Bookmarks' : null
      ));

      if (watchId) {
        const tabs = document.createElement('div');
        tabs.className = 'ytp-bm-tabs';
        tabs.setAttribute('role', 'tablist');
        tabs.setAttribute('aria-label', 'Bookmark scope');

        const mkTab = (id, label, count, onClick) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'ytp-bm-tab';
          b.setAttribute('role', 'tab');
          b.setAttribute('aria-selected', String(bm.tab === id));
          const cnt = document.createElement('span');
          cnt.className = 'ytp-bm-tcnt';
          cnt.textContent = `(${count})`;
          b.append(document.createTextNode(label), cnt);
          b.addEventListener('click', onClick);
          return b;
        };

        tabs.append(
          mkTab('thisVideo', 'This video', sortedMarks(watchId).length, () => {
            resumeAddPause();
            bm.tab = 'thisVideo';
            bm.formMode = null;
            bm.markQuery = '';
            bm.armedMarkAt = null;
            bm.armedClearAll = false;
            render();
          }),
          mkTab('allVideos', 'All videos', allMarkedVideoIds().length, () => {
            resumeAddPause();
            if (bm.tab === 'allVideos' && (bm.selectedId || bm.formMode)) bm.selectedId = null;
            bm.tab = 'allVideos';
            bm.formMode = null;
            bm.markQuery = '';
            bm.armedMarkAt = null;
            bm.armedClearAll = false;
            render();
          })
        );
        panel.append(tabs);
      }

      if (bm.formMode) {
        const id = bm.formVideoId;
        const list = sortedMarks(id);
        const hours = list.some((m) => m.t >= 3600);
        const editing = bm.formMode === 'edit' ? list.find((m) => m.at === bm.editAt) : null;
        const video = currentVideo();
        if (bm.formMode === 'add' && video && !video.paused && !addPausedVideo) {
          addPausedVideo = video;
          video.pause();
        }
        const initialTime = editing ? editing.t : Math.floor(video ? video.currentTime : 0);
        const initialName = editing ? editing.n : '';

        const closeForm = () => {
          resumeAddPause();
          bm.formMode = null;
          render();
        };

        const ctx = document.createElement('div');
        ctx.className = 'ytp-bm-ctx';
        const backBtn = document.createElement('button');
        backBtn.type = 'button';
        backBtn.className = 'ytp-bm-back';
        backBtn.textContent = '\u2190 Back';
        backBtn.addEventListener('click', closeForm);
        const ctxTitle = document.createElement('span');
        ctxTitle.className = 'ytp-bm-ctitle';
        ctxTitle.textContent = bm.formMode === 'edit' ? 'Edit bookmark' : 'Add bookmark';
        ctxTitle.title = videoTitleFor(id);
        ctx.append(backBtn, ctxTitle);
        panel.append(ctx);

        const form = document.createElement('form');
        form.className = 'ytp-bm-form';

        const fTime = document.createElement('div');
        fTime.className = 'ytp-bm-field';
        const tLab = document.createElement('label');
        tLab.htmlFor = 'ytpc-edit-time';
        tLab.textContent = 'Timestamp';
        const tIn = document.createElement('input');
        tIn.type = 'text';
        tIn.id = 'ytpc-edit-time';
        tIn.className = 'ytp-bm-input';
        tIn.value = clock(initialTime, hours);
        fTime.append(tLab, tIn);

        const fName = document.createElement('div');
        fName.className = 'ytp-bm-field';
        const nLab = document.createElement('label');
        nLab.htmlFor = 'ytpc-edit-name';
        nLab.textContent = 'Label';
        const nIn = document.createElement('input');
        nIn.type = 'text';
        nIn.id = 'ytpc-edit-name';
        nIn.className = 'ytp-bm-input';
        nIn.maxLength = 60;
        nIn.placeholder = 'Label (optional)';
        nIn.value = initialName;
        fName.append(nLab, nIn);

        const err = document.createElement('p');
        err.className = 'ytp-error';
        err.style.margin = '0';
        err.setAttribute('role', 'alert');
        err.hidden = true;

        const actions = document.createElement('div');
        actions.className = 'ytp-actions';
        actions.style.padding = '4px 0 0';
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'ytp-secondary';
        cancel.textContent = 'Cancel';
        cancel.addEventListener('click', closeForm);
        const save = document.createElement('button');
        save.type = 'submit';
        save.className = 'ytp-primary';
        save.textContent = bm.formMode === 'edit' ? 'Save changes' : 'Add bookmark';
        actions.append(cancel, save);

        form.addEventListener('submit', (e) => {
          e.preventDefault();
          const sec = parseClock(tIn.value);
          if (sec === null) { err.textContent = 'Use mm:ss, h:mm:ss, or seconds.'; err.hidden = false; return; }
          const clash = list.find((m) => m.t === sec && (!editing || m.at !== editing.at));
          if (clash) { err.textContent = `${clock(sec, hours)} is already saved as "${clash.n}". Pick another time.`; err.hidden = false; return; }
          if (!editing && list.length >= MARK_LIMIT) { err.textContent = `This video already holds ${MARK_LIMIT} bookmarks.`; err.hidden = false; return; }
          const label = nIn.value.trim().slice(0, 60) || clock(sec, hours);
          if (editing) {
            writeMarks(id, list.map((m) => (m.at === editing.at ? { ...m, t: sec, n: label } : m)));
            showBmToast(`Updated "${label}".`);
          } else {
            writeMarks(id, [...list, { t: sec, n: label, at: Date.now() }]);
            showBmToast(`Saved "${label}" at ${clock(sec, hours)}.`);
          }
          resumeAddPause();
          bm.formMode = null;
          drawMenu();
          render();
        });

        form.append(fTime, fName, err, actions);
        body.append(form);
        panel.append(body);
        nIn.focus();
        return;
      }

      const renderVideoPane = (id, inAllTab) => {
        const list = sortedMarks(id);
        const isCurrent = watchId === id;
        const hours = list.some((m) => m.t >= 3600);
        const title = videoTitleFor(id);

        const ctx = document.createElement('div');
        ctx.className = 'ytp-bm-ctx';
        if (inAllTab) {
          const backAll = document.createElement('button');
          backAll.type = 'button';
          backAll.className = 'ytp-bm-back';
          backAll.textContent = '\u2190 All';
          backAll.addEventListener('click', () => {
            bm.selectedId = null;
            bm.markQuery = '';
            bm.armedMarkAt = null;
            bm.armedClearAll = false;
            render();
          });
          ctx.append(backAll);
        } else {
          const dot = document.createElement('span');
          dot.className = 'ytp-bm-dot';
          dot.title = 'Watching now';
          ctx.append(dot);
        }
        const ctxTitle = document.createElement('span');
        ctxTitle.className = 'ytp-bm-ctitle';
        ctxTitle.textContent = title;
        ctxTitle.title = title;
        ctx.append(ctxTitle);
        if (isCurrent) {
          const addBtn = document.createElement('button');
          addBtn.type = 'button';
          addBtn.className = 'ytp-bm-cta';
          const video = currentVideo();
          const at = Math.floor(video ? video.currentTime : 0);
          addBtn.textContent = `+ ${clock(at, hours)}`;
          addBtn.setAttribute('aria-label', `Add bookmark at ${clock(at, hours)}`);
          addBtn.addEventListener('click', () => {
            bm.formMode = 'add';
            bm.formVideoId = id;
            bm.armedMarkAt = null;
            bm.armedClearAll = false;
            render();
          });
          ctx.append(addBtn);
        } else {
          const openLink = document.createElement('a');
          openLink.className = 'ytp-bm-cta is-subtle';
          openLink.href = `https://www.youtube.com/watch?v=${id}`;
          openLink.textContent = 'Open \u2197';
          ctx.append(openLink);
        }
        panel.append(ctx);

        if (list.length) {
          const fRow = document.createElement('div');
          fRow.className = 'ytp-bm-filter';
          const sWrap = document.createElement('div');
          sWrap.className = 'ytp-bm-swrap';
          const sIn = document.createElement('input');
          sIn.type = 'text';
          sIn.className = 'ytp-bm-search ytp-bm-msearch';
          sIn.placeholder = 'Search bookmarks...';
          sIn.setAttribute('aria-label', 'Search bookmarks in this video');
          sIn.value = bm.markQuery;
          sIn.addEventListener('input', (e) => { bm.markQuery = e.target.value; render('markSearch'); });
          sWrap.append(sIn);
          if (bm.markQuery) {
            const clr = document.createElement('button');
            clr.type = 'button';
            clr.className = 'ytp-bm-sclr';
            clr.setAttribute('aria-label', 'Clear bookmark search');
            clr.textContent = '\u00d7';
            clr.addEventListener('click', () => { bm.markQuery = ''; render(); });
            sWrap.append(clr);
          }
          const sortSel = document.createElement('select');
          sortSel.className = 'ytp-bm-sort';
          sortSel.setAttribute('aria-label', 'Sort bookmarks');
          for (const [val, lbl] of [['timeAsc', 'Time \u2191'], ['timeDesc', 'Time \u2193'], ['addedDesc', 'Newest'], ['addedAsc', 'Oldest'], ['nameAsc', 'Name A-Z'], ['nameDesc', 'Name Z-A']]) {
            const opt = document.createElement('option');
            opt.value = val;
            opt.textContent = lbl;
            opt.selected = bm.markSort === val;
            sortSel.append(opt);
          }
          sortSel.addEventListener('change', (e) => { bm.markSort = e.target.value; render(); });
          fRow.append(sWrap, sortSel);
          panel.append(fRow);
        }

        if (!list.length) {
          const p = document.createElement('p');
          p.className = 'ytp-bm-empty';
          p.textContent = 'No bookmarks yet. Press b on the watch page, or click the + button above.';
          body.append(p);
        } else {
          const q = bm.markQuery.trim().toLowerCase();
          const visible = (q
            ? list.filter((m) => m.n.toLowerCase().includes(q) || clock(m.t, hours).toLowerCase().includes(q))
            : list.slice()
          ).sort((a, b) => {
            if (bm.markSort === 'timeDesc') return b.t - a.t;
            if (bm.markSort === 'addedDesc') return b.at - a.at;
            if (bm.markSort === 'addedAsc') return a.at - b.at;
            if (bm.markSort === 'nameAsc') return a.n.localeCompare(b.n);
            if (bm.markSort === 'nameDesc') return b.n.localeCompare(a.n);
            return a.t - b.t;
          });
          if (q) {
            const note = document.createElement('p');
            note.className = 'ytp-bm-note';
            note.textContent = `Showing ${visible.length} of ${list.length}`;
            body.append(note);
          }
          if (!visible.length) {
            const wrap = document.createElement('div');
            wrap.className = 'ytp-bm-empty';
            const msg = document.createElement('p');
            msg.style.margin = '0';
            msg.textContent = `No bookmarks match "${bm.markQuery.trim()}".`;
            const clrBtn = document.createElement('button');
            clrBtn.type = 'button';
            clrBtn.className = 'ytp-bm-ebtn';
            clrBtn.textContent = 'Clear search';
            clrBtn.addEventListener('click', () => { bm.markQuery = ''; render(); });
            wrap.append(msg, clrBtn);
            body.append(wrap);
          } else {
            for (const m of visible) {
              const armed = bm.armedMarkAt === m.at;
              const timeText = clock(m.t, hours);
              const row = document.createElement('div');
              row.className = armed ? 'ytp-bm-mrow is-armed' : 'ytp-bm-mrow';
              const main = document.createElement(isCurrent ? 'button' : 'a');
              main.className = 'ytp-bm-mmain';
              if (isCurrent) {
                main.type = 'button';
                main.addEventListener('click', () => {
                  if (armed) { bm.armedMarkAt = null; render(); return; }
                  const v = currentVideo();
                  if (v) {
                    const max = Number.isFinite(v.duration) && v.duration > 0 ? Math.floor(v.duration) : m.t;
                    v.currentTime = Math.min(Math.max(0, m.t), max);
                  }
                  closePanel();
                });
              } else {
                main.href = `https://www.youtube.com/watch?v=${id}&t=${m.t}s`;
                main.addEventListener('click', (e) => {
                  if (armed) { e.preventDefault(); bm.armedMarkAt = null; render(); }
                });
              }
              const tSpan = document.createElement('span');
              tSpan.className = 'ytp-bm-time';
              tSpan.textContent = timeText;
              const nSpan = document.createElement('span');
              nSpan.className = 'ytp-bm-mname';
              nSpan.textContent = armed ? 'Press delete again' : m.n;
              nSpan.title = m.n;
              main.append(tSpan, nSpan);
              if (!isCurrent) {
                const jSpan = document.createElement('span');
                jSpan.className = 'ytp-bm-jump';
                jSpan.setAttribute('aria-hidden', 'true');
                jSpan.textContent = '\u2197';
                main.append(jSpan);
              }
              const editBtn = document.createElement('button');
              editBtn.type = 'button';
              editBtn.className = 'ytp-bm-ibtn';
              editBtn.setAttribute('aria-label', `Edit ${m.n}`);
              editBtn.title = 'Edit';
              editBtn.textContent = '\u270e';
              editBtn.addEventListener('click', () => {
                bm.armedMarkAt = null;
                bm.formMode = 'edit';
                bm.formVideoId = id;
                bm.editAt = m.at;
                render();
              });
              const delBtn = document.createElement('button');
              delBtn.type = 'button';
              delBtn.className = 'ytp-bm-ibtn';
              delBtn.setAttribute('aria-label', `Delete ${m.n}`);
              delBtn.title = armed ? 'Confirm delete' : 'Delete';
              delBtn.textContent = '\u2715';
              delBtn.addEventListener('click', () => {
                if (!armed) { bm.armedMarkAt = m.at; render(); return; }
                bm.armedMarkAt = null;
                const next = list.filter((x) => x.at !== m.at);
                writeMarks(id, next);
                if (!next.length && inAllTab) {
                  bm.selectedId = null;
                  bm.markQuery = '';
                  showBmToast(`Removed last bookmark for "${title}".`);
                } else {
                  showBmToast(`Deleted "${m.n}".`);
                }
                drawMenu();
                render();
              });
              row.append(main, editBtn, delBtn);
              body.append(row);
            }
          }
        }
        panel.append(body);

        if (list.length) {
          const foot = document.createElement('div');
          foot.className = 'ytp-bm-foot';
          const acts = document.createElement('div');
          acts.className = 'ytp-bm-factions';

          const copyBtn = document.createElement('button');
          copyBtn.type = 'button';
          copyBtn.className = bm.copyDone ? 'ytp-bm-fbtn is-done' : 'ytp-bm-fbtn';
          copyBtn.textContent = bm.copyDone ? 'Copied' : 'Copy chapters';
          copyBtn.addEventListener('click', async () => {
            const issue = chapterIssue(id, isCurrent);
            if (issue) { showBmToast(issue); render(); return; }
            const text = chapterLines(id);
            try {
              await navigator.clipboard.writeText(text);
              clearTimeout(bmCopyTimer);
              bm.copyDone = true;
              bmCopyTimer = setTimeout(() => { bm.copyDone = false; if (state.view === 'marks') render(); }, 1500);
              render();
            } catch {
              showBmToast('Clipboard blocked. Use Download .txt instead.');
              render();
            }
          });

          const dlBtn = document.createElement('button');
          dlBtn.type = 'button';
          dlBtn.className = bm.dlDone ? 'ytp-bm-fbtn is-done' : 'ytp-bm-fbtn';
          dlBtn.textContent = bm.dlDone ? 'Downloaded' : 'Download .txt';
          dlBtn.addEventListener('click', () => {
            const text = chapterLines(id) + '\n';
            const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = safeChapterFilename(id);
            document.body.append(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            clearTimeout(bmDlTimer);
            bm.dlDone = true;
            bmDlTimer = setTimeout(() => { bm.dlDone = false; if (state.view === 'marks') render(); }, 1500);
            render();
          });

          const clrBtn = document.createElement('button');
          clrBtn.type = 'button';
          clrBtn.className = bm.armedClearAll ? 'ytp-bm-fbtn is-armed' : 'ytp-bm-fbtn is-danger';
          clrBtn.textContent = bm.armedClearAll ? 'Confirm?' : 'Clear';
          clrBtn.addEventListener('click', () => {
            if (!bm.armedClearAll) { bm.armedClearAll = true; render(); return; }
            bm.armedClearAll = false;
            writeMarks(id, []);
            bm.markQuery = '';
            if (inAllTab) bm.selectedId = null;
            showBmToast(`Cleared all bookmarks for "${title}".`);
            drawMenu();
            render();
          });

          acts.append(copyBtn, dlBtn, clrBtn);
          foot.append(acts);
          panel.append(foot);
        }

        if (bm.toast) {
          const toast = document.createElement('div');
          toast.className = list.length ? 'ytp-bm-toast' : 'ytp-bm-toast is-low';
          toast.setAttribute('role', 'status');
          toast.textContent = bm.toast;
          panel.append(toast);
        }
      };

      const renderAllVideosPane = () => {
        const allIds = allMarkedVideoIds();
        const meta = markMetaMap();
        if (allIds.length) {
          const fRow = document.createElement('div');
          fRow.className = 'ytp-bm-filter';
          const sWrap = document.createElement('div');
          sWrap.className = 'ytp-bm-swrap';
          const sIn = document.createElement('input');
          sIn.type = 'text';
          sIn.className = 'ytp-bm-search ytp-bm-vsearch';
          sIn.placeholder = 'Search videos or bookmarks...';
          sIn.setAttribute('aria-label', 'Search videos or bookmarks');
          sIn.value = bm.query;
          sIn.addEventListener('input', (e) => { bm.query = e.target.value; render('vidSearch'); });
          sWrap.append(sIn);
          if (bm.query) {
            const clr = document.createElement('button');
            clr.type = 'button';
            clr.className = 'ytp-bm-sclr';
            clr.setAttribute('aria-label', 'Clear search');
            clr.textContent = '\u00d7';
            clr.addEventListener('click', () => { bm.query = ''; render(); });
            sWrap.append(clr);
          }
          const sortSel = document.createElement('select');
          sortSel.className = 'ytp-bm-sort';
          sortSel.setAttribute('aria-label', 'Sort bookmarked videos');
          for (const [val, lbl] of [['recent', 'Recent'], ['count', 'Most marks'], ['title', 'Title A-Z']]) {
            const opt = document.createElement('option');
            opt.value = val;
            opt.textContent = lbl;
            opt.selected = bm.sort === val;
            sortSel.append(opt);
          }
          sortSel.addEventListener('change', (e) => { bm.sort = e.target.value; render(); });
          fRow.append(sWrap, sortSel);
          panel.append(fRow);
        }

        if (!allIds.length) {
          const p = document.createElement('p');
          p.className = 'ytp-bm-empty';
          p.textContent = 'No bookmarked videos yet. Open any YouTube video and press b to save a timestamp.';
          body.append(p);
        } else {
          const q = bm.query.trim().toLowerCase();
          const entries = [];
          for (const id of allIds) {
            const marks = sortedMarks(id);
            const title = videoTitleFor(id);
            const channel = meta[id]?.channel || '';
            const latestAt = marks.reduce((mx, m) => Math.max(mx, m.at), 0);
            const matchedMarks = q ? marks.filter((m) => m.n.toLowerCase().includes(q)) : [];
            const matchesVideo = !q || title.toLowerCase().includes(q) || channel.toLowerCase().includes(q) || id.toLowerCase().includes(q);
            if (matchesVideo || matchedMarks.length) entries.push({ id, title, channel, marks, latestAt, matchedMarks });
          }
          entries.sort((a, b) => {
            if (bm.sort === 'count') return b.marks.length - a.marks.length || b.latestAt - a.latestAt;
            if (bm.sort === 'title') return a.title.localeCompare(b.title);
            return b.latestAt - a.latestAt;
          });
          if (q) {
            const note = document.createElement('p');
            note.className = 'ytp-bm-note';
            note.textContent = `Showing ${entries.length} of ${allIds.length} videos`;
            body.append(note);
          }
          if (!entries.length) {
            const wrap = document.createElement('div');
            wrap.className = 'ytp-bm-empty';
            const msg = document.createElement('p');
            msg.style.margin = '0';
            msg.textContent = `No videos or bookmarks match "${bm.query.trim()}".`;
            const clrBtn = document.createElement('button');
            clrBtn.type = 'button';
            clrBtn.className = 'ytp-bm-ebtn';
            clrBtn.textContent = 'Clear search';
            clrBtn.addEventListener('click', () => { bm.query = ''; render(); });
            wrap.append(msg, clrBtn);
            body.append(wrap);
          } else {
            for (const entry of entries) {
              const btn = document.createElement('button');
              btn.type = 'button';
              btn.className = 'ytp-bm-vrow';
              btn.addEventListener('click', () => {
                bm.selectedId = entry.id;
                bm.markQuery = '';
                bm.armedMarkAt = null;
                bm.armedClearAll = false;
                render();
              });
              const main = document.createElement('div');
              main.className = 'ytp-bm-vmain';
              const top = document.createElement('div');
              top.className = 'ytp-bm-vtop';
              const vTitle = document.createElement('span');
              vTitle.className = isLegacyVideo(entry.id) ? 'ytp-bm-vtitle is-legacy' : 'ytp-bm-vtitle';
              vTitle.textContent = entry.title;
              vTitle.title = entry.title;
              top.append(vTitle);
              if (watchId === entry.id) {
                const live = document.createElement('span');
                live.className = 'ytp-bm-live';
                live.textContent = 'Watching';
                top.append(live);
              }
              const sub = document.createElement('span');
              sub.className = 'ytp-bm-vsub';
              const hours = entry.marks.some((m) => m.t >= 3600);
              if (q && entry.matchedMarks.length) {
                sub.textContent = 'Match: ' + entry.matchedMarks.slice(0, 2).map((m) => `${clock(m.t, hours)} ${m.n}`).join(', ');
              } else {
                const times = entry.marks.slice(0, 3).map((m) => clock(m.t, hours)).join(', ');
                const extra = entry.marks.length > 3 ? `, +${entry.marks.length - 3}` : '';
                sub.textContent = entry.channel ? `${entry.channel} (${times}${extra})` : `${times}${extra}`;
              }
              main.append(top, sub);
              const pill = document.createElement('span');
              pill.className = 'ytp-bm-pill';
              pill.textContent = String(entry.marks.length);
              const chev = document.createElement('span');
              chev.className = 'ytp-chev';
              chev.setAttribute('aria-hidden', 'true');
              chev.textContent = '\u203a';
              btn.append(main, pill, chev);
              body.append(btn);
            }
          }
        }
        panel.append(body);
        if (bm.toast) {
          const toast = document.createElement('div');
          toast.className = 'ytp-bm-toast is-low';
          toast.setAttribute('role', 'status');
          toast.textContent = bm.toast;
          panel.append(toast);
        }
      };

      if (bm.tab === 'thisVideo' && watchId) renderVideoPane(watchId, false);
      else if (bm.selectedId) renderVideoPane(bm.selectedId, true);
      else renderAllVideosPane();

      if (preserveFocus) {
        const selector = preserveFocus === 'markSearch' ? '.ytp-bm-msearch' : '.ytp-bm-vsearch';
        const inp = panel.querySelector(selector);
        if (inp) { inp.focus(); if (typeof selStart === 'number') inp.setSelectionRange(selStart, selStart); }
      }
      return;
    }

    if (state.view === 'addMark') {
      const id = videoIdFromUrl();
      const fromHotkey = state.openedFrom === 'hotkey';
      panel.append(header(
        'Add bookmark',
        fromHotkey ? null : () => { resumeAddPause(); state.view = 'sub'; state.sub = 'bookmarks'; render(); },
        fromHotkey ? null : 'Playback Custom \u203a Video Bookmarks'
      ), body);
      if (!id) {
        const p = document.createElement('p');
        p.className = 'ytp-desc';
        p.textContent = 'Open a video on /watch to add a bookmark.';
        body.append(p);
        return;
      }
      const video = currentVideo();
      if (video && !video.paused && !addPausedVideo) {
        addPausedVideo = video;
        video.pause();
      }
      const list = marksFor(id);
      const hours = list.some((m) => m.t >= 3600);
      const at = Math.floor(video ? video.currentTime : 0);
      const desc = document.createElement('p');
      desc.className = 'ytp-desc';
      desc.textContent = 'The video is paused. Adjust the time or label before saving.';
      const tLbl = document.createElement('div');
      tLbl.className = 'ytp-section';
      tLbl.textContent = 'Time';
      const tIn = document.createElement('input');
      tIn.className = 'ytp-input';
      tIn.value = clock(at, hours);
      const nLbl = document.createElement('div');
      nLbl.className = 'ytp-section';
      nLbl.textContent = 'Name';
      const nIn = document.createElement('input');
      nIn.className = 'ytp-input';
      nIn.maxLength = 60;
      let autoLabel = clock(at, hours);
      nIn.value = autoLabel;
      tIn.addEventListener('input', () => {
        const sec = parseClock(tIn.value);
        if (sec === null) return;
        if (nIn.value.trim() === '' || nIn.value === autoLabel) {
          autoLabel = clock(sec, hours);
          nIn.value = autoLabel;
        }
      });
      const err = document.createElement('p');
      err.className = 'ytp-error';
      err.setAttribute('role', 'alert');
      err.hidden = true;
      const actions = document.createElement('div');
      actions.className = 'ytp-actions';
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'ytp-secondary';
      cancel.textContent = 'Cancel';
      cancel.addEventListener('click', () => {
        resumeAddPause();
        if (fromHotkey) closePanel();
        else { state.view = 'sub'; state.sub = 'bookmarks'; render(); }
      });
      const save = document.createElement('button');
      save.type = 'submit';
      save.className = 'ytp-primary';
      save.textContent = 'Add bookmark';
      const form = document.createElement('form');
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const sec = parseClock(tIn.value);
        if (sec === null) { err.textContent = 'Use mm:ss, h:mm:ss, or seconds.'; err.hidden = false; return; }
        const clash = list.find((m) => m.t === sec);
        if (clash) { err.textContent = `${clock(sec, hours)} is already saved as "${clash.n}". Pick another time.`; err.hidden = false; return; }
        if (list.length >= MARK_LIMIT) { err.textContent = `This video already holds ${MARK_LIMIT} bookmarks.`; err.hidden = false; return; }
        const label = nIn.value.trim().slice(0, 60) || clock(sec, hours);
        writeMarks(id, [...list, { t: sec, n: label, at: Date.now() }]);
        resumeAddPause();
        drawMenu();
        if (fromHotkey) closePanel();
        else { resetBmState(); state.openedFrom = 'settings'; state.view = 'marks'; render(); }
      });
      actions.append(cancel, save);
      form.append(desc, tLbl, tIn, nLbl, nIn, err, actions);
      body.append(form);
      tIn.focus();
      return;
    }

    const sub = SUBSECTIONS.find((s) => s.id === state.sub);
    if (!sub) { state.view = 'home'; render(); return; }

    if (state.view === 'sub') {
      panel.append(header(sub.title, () => { state.view = 'home'; render(); }, 'Playback Custom'), body);
      const desc = document.createElement('p');
      desc.className = 'ytp-desc';
      desc.textContent = sub.desc;
      body.append(desc, document.createElement('hr'));
      for (const r of sub.rows) {
        if (r.type === 'toggle') {
          const on = get(r.key, r.def) === true;
          body.append(rowBtn(r.label, on ? 'On' : 'Off', () => {
            put(r.key, !on);
            applyAll();
            render();
          }, { pressed: on }));
        } else if (r.type === 'choice') {
          const cur = choice(r.key, r.options, r.def);
          const hit = r.options.find(([v]) => v === cur);
          body.append(rowBtn(r.label, hit ? hit[1] : String(cur), () => {
            state.view = 'options';
            state.rowKey = r.key;
            render();
          }, { chevron: true }));
        } else if (r.type === 'action') {
          body.append(rowBtn(r.label, undefined, () => {
            if (r.key === 'refreshBuffer') {
              closePanel();
              refreshVideoStream('manual');
              return;
            }
            state.openedFrom = 'settings';
            if (r.key === 'addBookmark') {
              state.view = 'addMark';
            } else {
              resetBmState();
              state.view = 'marks';
            }
            render();
          }, { chevron: r.key !== 'refreshBuffer' }));
        }
      }
      return;
    }

    const row = sub.rows.find((r) => r.key === state.rowKey);
    if (!row) { state.view = 'sub'; render(); return; }
    panel.append(header(row.label, () => { state.view = 'sub'; render(); }, `Playback Custom \u203a ${sub.title}`), body);
    const cur = choice(row.key, row.options, row.def);
    for (const [val, label] of row.options) {
      body.append(rowBtn(label, undefined, () => {
        put(row.key, val);
        applyAll();
        state.view = 'sub';
        render();
      }, { checked: val === cur }));
    }
  }

  const RA_SVG_NS = 'http://www.w3.org/2000/svg';
  const RA_PATHS = {
    sync: [
      ['path', { d: 'M20 12a8 8 0 0 1-13.7 5.6M4 12a8 8 0 0 1 13.7-5.6', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.9', 'stroke-linecap': 'round' }],
      ['path', { d: 'M17.5 3.8v3.1h-3.1M6.5 20.2v-3.1h3.1', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.9', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }],
    ],
    check: [
      ['circle', { cx: '12', cy: '12', r: '9.5', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.9' }],
      ['path', { d: 'M8.2 12.3l2.5 2.5 5.1-5.4', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }],
    ],
    info: [
      ['circle', { cx: '12', cy: '12', r: '9.5', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.9' }],
      ['path', { d: 'M12 10.5v5.2M12 7.6h.01', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round' }],
    ],
    shield: [
      ['path', { d: 'M12 3.5l6.5 2.6v5.2c0 4.3-2.8 7.8-6.5 9.2-3.7-1.4-6.5-4.9-6.5-9.2V6.1L12 3.5z', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linejoin': 'round' }],
    ],
    reload: [
      ['path', { d: 'M19 8a7.5 7.5 0 1 0 1.4 6.2', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round' }],
      ['path', { d: 'M19 4v4h-4', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }],
    ],
  };

  function raSvg(kind, cls) {
    const svg = document.createElementNS(RA_SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    if (cls) svg.setAttribute('class', cls);
    for (const [tag, attrs] of RA_PATHS[kind] || []) {
      const node = document.createElementNS(RA_SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
      svg.append(node);
    }
    return svg;
  }

  function raNowTime() { return new Date().toTimeString().slice(0, 8); }

  function reapplySnapshot() {
    if (!enabled()) return { active: false, items: [] };
    return { active: true, items: SUBSECTIONS.map((s) => [s.title, s.summary()]) };
  }

  function reapplyAll() {
    expDone = '';
    expTries = 0;
    bufRetries = 0;
    bufCooldownUntil = 0;
    applyAll();
  }

  function buildReapplySections(snap, applied, at) {
    const banner = document.createElement('div');
    banner.className = `ytp-ra-banner${!snap.active ? ' is-disabled' : (applied ? ' is-applied' : '')}`;
    banner.setAttribute('role', 'status');
    banner.setAttribute('aria-live', 'polite');
    const bText = document.createElement('div');
    const bTitle = document.createElement('p');
    bTitle.className = 'ytp-ra-btitle';
    bTitle.textContent = !snap.active ? (applied ? 'Script is disabled' : 'Script is currently disabled') : (applied ? 'Settings applied on this tab' : 'Ready to reapply settings');
    const bMeta = document.createElement('p');
    bMeta.className = 'ytp-ra-bmeta';
    bMeta.textContent = applied ? `Page: ${location.pathname} \u00b7 ${at}` : `Page: ${location.pathname} \u00b7 Click Reapply below to sync without reloading`;
    bText.append(bTitle, bMeta);
    banner.append(raSvg(!snap.active ? 'info' : (applied ? 'check' : 'sync'), 'ytp-ra-icon'), bText);

    const secWhat = document.createElement('div'); secWhat.className = 'ytp-ra-sec';
    const lWhat = document.createElement('h3'); lWhat.className = 'ytp-ra-label'; lWhat.textContent = 'Active on this page';
    const card = document.createElement('div'); card.className = 'ytp-ra-card';
    if (snap.active) {
      for (const [name, val] of snap.items) {
        const row = document.createElement('div'); row.className = 'ytp-ra-row';
        const n = document.createElement('span'); n.className = 'ytp-ra-name'; n.textContent = name;
        const v = document.createElement('span'); v.className = 'ytp-ra-val'; v.textContent = val;
        row.append(n, v); card.append(row);
      }
    } else {
      const empty = document.createElement('p'); empty.className = 'ytp-ra-empty'; empty.textContent = 'No active rules are enabled.';
      card.append(empty);
    }
    secWhat.append(lWhat, card);

    const secWhy = document.createElement('div'); secWhy.className = 'ytp-ra-sec';
    const lWhy = document.createElement('h3'); lWhy.className = 'ytp-ra-label'; lWhy.textContent = 'Why settings can drift';
    const pWhy = document.createElement('p'); pWhy.className = 'ytp-ra-copy';
    pWhy.textContent = 'YouTube updates its page and video player dynamically without a full reload. Late player initialization, adaptive quality (ABR), or background-tab throttling can overwrite active script settings.';
    secWhy.append(lWhy, pWhy);

    const secHow = document.createElement('div'); secHow.className = 'ytp-ra-sec';
    const lHow = document.createElement('h3'); lHow.className = 'ytp-ra-label'; lHow.textContent = 'How Reapply works';
    const howList = document.createElement('ul'); howList.className = 'ytp-ra-how';
    for (const [icon, lead, rest] of [
      ['sync', 'Re-syncs in place: ', 'Re-runs active hooks, watchers, and one-shot guards without reloading the tab or interrupting video playback.'],
      ['shield', 'Non-destructive: ', 'Never changes saved settings, bookmarks, video filter presets, or session counters.'],
      ['reload', 'When to reload instead: ', 'If the script was never injected on this tab (its menu entry was missing), reload the tab once.'],
    ]) {
      const li = document.createElement('li');
      const sp = document.createElement('span');
      const st = document.createElement('strong'); st.textContent = lead;
      sp.append(st, document.createTextNode(rest));
      li.append(raSvg(icon, 'ytp-ra-hicon'), sp);
      howList.append(li);
    }
    secHow.append(lHow, howList);
    return [banner, secWhat, secWhy, secHow];
  }

  let raFloatTimer = 0;
  function closeReapplyFloat() {
    clearTimeout(raFloatTimer); raFloatTimer = 0;
    document.removeEventListener('keydown', raFloatKey, true);
    document.getElementById('ytpc-ra-float')?.remove();
    document.getElementById('ytpc-ra-float-style')?.remove();
  }
  function raFloatKey(e) {
    if (e.key !== 'Escape' || document.getElementById('ytpc-backdrop')) return;
    closeReapplyFloat();
  }
  function openReapplyFloat() {
    if (document.getElementById('ytpc-backdrop')) closePanel();
    reapplyAll();
    closeReapplyFloat();
    const style = document.createElement('style'); style.id = 'ytpc-ra-float-style'; style.textContent = RA_FLOAT_CSS; document.head.append(style);
    const snap = reapplySnapshot();
    const box = document.createElement('aside'); box.id = 'ytpc-ra-float'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite');
    const head = document.createElement('div'); head.className = `ytp-raf-head${snap.active ? '' : ' is-disabled'}`;
    const tw = document.createElement('div'); tw.className = 'ytp-raf-text';
    const ti = document.createElement('p'); ti.className = 'ytp-raf-title'; ti.textContent = snap.active ? 'Settings applied' : 'Script is disabled';
    const mt = document.createElement('p'); mt.className = 'ytp-raf-meta'; mt.textContent = `Page: ${location.pathname} \u00b7 ${raNowTime()}`;
    tw.append(ti, mt);
    const cb = document.createElement('button'); cb.type = 'button'; cb.className = 'ytp-raf-close'; cb.setAttribute('aria-label', 'Close'); cb.textContent = '\u00d7';
    cb.addEventListener('click', closeReapplyFloat);
    head.append(raSvg(snap.active ? 'check' : 'info', 'ytp-raf-icon'), tw, cb);
    const list = document.createElement('div'); list.className = 'ytp-raf-list';
    if (snap.active) {
      for (const [name, val] of snap.items) {
        const row = document.createElement('div'); row.className = 'ytp-raf-row';
        const n = document.createElement('span'); n.className = 'ytp-raf-name'; n.textContent = name;
        const v = document.createElement('span'); v.className = 'ytp-raf-val'; v.textContent = val;
        row.append(n, v); list.append(row);
      }
    } else {
      const off = document.createElement('div'); off.className = 'ytp-raf-off'; off.textContent = 'No active rules were applied because this script is turned off.';
      list.append(off);
    }
    const startDismiss = () => { clearTimeout(raFloatTimer); raFloatTimer = setTimeout(closeReapplyFloat, 4000); };
    box.addEventListener('mouseenter', () => clearTimeout(raFloatTimer));
    box.addEventListener('mouseleave', startDismiss);
    box.append(head, list);
    document.body.append(box);
    document.addEventListener('keydown', raFloatKey, true);
    startDismiss();
  }

  function openPanel(initialView = 'home', subId = null, openedFrom = 'settings') {
    if (document.getElementById('ytpc-backdrop')) closePanel();
    closeReapplyFloat();
    state.view = initialView;
    state.sub = subId;
    state.rowKey = null;
    state.resetArmed = false;
    state.backupSub = null;
    state.openedFrom = openedFrom;
    state.reapplied = false;
    state.reappliedAt = '';
    if (initialView === 'marks') resetBmState();
    const style = document.createElement('style');
    style.id = 'ytpc-style';
    style.textContent = PANEL_CSS;
    document.head.append(style);

    const backdrop = document.createElement('div');
    backdrop.id = 'ytpc-backdrop';
    backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) closePanel(); });
    const panel = document.createElement('div');
    panel.id = 'ytpc-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', 'YouTube: Playback Custom');
    backdrop.append(panel);
    document.body.append(backdrop);
    lockPageScroll();
    document.addEventListener('keydown', onKey, true);
    render();
    if (!panel.contains(document.activeElement)) {
      panel.querySelector('.ytp-body button:not([hidden]):not(:disabled), .ytp-bm-tabs button, .ytp-bm-ctx button, .ytp-ra-btn.is-primary')?.focus();
    }
  }

  let menuIds = [];
  function drawMenu() {
    if (typeof GM_registerMenuCommand !== 'function') return;
    if (typeof GM_unregisterMenuCommand === 'function') {
      for (const id of menuIds) GM_unregisterMenuCommand(id);
    }
    menuIds = [
      GM_registerMenuCommand('Settings', () => openPanel('home')),
    ];
    if (flag('bookmarksOn')) {
      menuIds.push(GM_registerMenuCommand('Video Bookmark', () => openPanel('marks', 'bookmarks', 'menu')));
    }
    menuIds.push(GM_registerMenuCommand('Refresh Buffer', () => refreshVideoStream('manual')));
    menuIds.push(GM_registerMenuCommand('Reapply Settings', () => openPanel('reapply', null, 'menu')));
    menuIds.push(GM_registerMenuCommand('Reapply Settings Now', () => openReapplyFloat()));
  }

  document.addEventListener('yt-navigate-finish', () => { clearEndTimer(); resetBufferState(); applyAll(); setTimeout(backfillCurrentMeta, 1000); });
  window.addEventListener('yt-page-data-updated', () => { applyAll(); setTimeout(backfillCurrentMeta, 1000); });
  applyAll();
  setTimeout(backfillCurrentMeta, 1000);
})();
