// ==UserScript==
// @name         YouTube: Custom Collection
// @namespace    https://github.com/Afadfath03/Userscript
// @version      8.39
// @description  Collection of YouTube userscripts made by me, bundled into one install with per-feature settings
// @author       Afadfath03
// @homepageURL  https://github.com/Afadfath03/Userscript
// @supportURL   https://github.com/Afadfath03/Userscript/issues
// @downloadURL  https://raw.githubusercontent.com/Afadfath03/Userscript/main/scripts/youtube/youtube-custom-collection.user.js
// @updateURL    https://raw.githubusercontent.com/Afadfath03/Userscript/main/scripts/youtube/youtube-custom-collection.user.js
// @icon         https://raw.githubusercontent.com/Afadfath03/Userscript/main/assets/icons/youtube/youtube-custom-collection.png
// @license      MIT
// @match        https://www.youtube.com/*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @grant        GM_deleteValue
// @grant        GM_info
// @grant        GM_listValues
// @grant        GM_setClipboard
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      findyoutubevideo.thetechrobo.ca
// ==/UserScript==

(() => {
  // Embeds and live chat frames do not carry the page-level UI these features clean up
  const isTop = window.self === window.top;
  const get = (key, fallback) => {
    const v = GM_getValue(`ytc.${key}`, fallback);
    return v === undefined || v === null ? fallback : v;
  };
  const put = (key, value) => GM_setValue(`ytc.${key}`, value);
  const currentVideo = () => document.querySelector('#movie_player video');
  const playerEl = () => document.getElementById('movie_player');

  // YouTube dropped the --yt-spec-* colors this script reads, so its own elements set them for both themes
  if (isTop) {
    const own = ':is(#ytc-panel,#ytc-dialog,#ytc-ra-float,#ytc-buf-float,#ytc-playlist-length)';
    const theme = document.createElement('style');
    theme.id = 'ytc-theme';
    theme.textContent = `
${own}{--yt-spec-base-background:#fff;--yt-spec-text-primary:#0f0f0f;--yt-spec-text-secondary:#606060;--yt-spec-call-to-action:#065fd4;--yt-spec-10-percent-layer:rgba(0,0,0,.14);--yt-spec-badge-chip-background:rgba(0,0,0,.05)}
html[dark] ${own}{--yt-spec-base-background:#0f0f0f;--yt-spec-text-primary:#f1f1f1;--yt-spec-text-secondary:#aaa;--yt-spec-call-to-action:#3ea6ff;--yt-spec-10-percent-layer:rgba(255,255,255,.2);--yt-spec-badge-chip-background:rgba(255,255,255,.1)}`;
    (document.head || document.documentElement).append(theme);
  }

  // Set by the clean share link, playlist tools and liked videos tools blocks, called from the menu
  let shareCopyAtTime = () => {};
  let openPlaylistToolsDialog = () => {};
  let openLikedToolsDialog = () => {};
  // Set by Shorts Custom, used by the Video Filter button on Shorts: the active Short's column of buttons
  let shortsActionBar = () => null;
  const isTyping = (target) =>
    !!target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable);

  // Set by Section Loop, asked by autoplay, which leaves the end of the video to a running loop
  const sectionLoop = { runs: () => false };

  function isLiveStream(el) {
    if (!el) return false;
    try {
      if (typeof el.getVideoData === 'function' && el.getVideoData()?.isLive === true) return true;
    } catch {}
    return Boolean(el.querySelector('.ytp-live'));
  }

  // A short message in the corner. One per id: a new one replaces the old one
  const quickToastTimers = {};
  function quickToast(id, text, host) {
    document.getElementById(id)?.remove();
    clearTimeout(quickToastTimers[id]);
    const box = document.createElement('div');
    box.id = id;
    box.setAttribute('role', 'status');
    box.setAttribute('aria-live', 'polite');
    box.textContent = text;
    box.style.cssText =
      'position:fixed;left:24px;bottom:24px;z-index:2147483647;padding:12px 16px;border-radius:8px;background:#0f0f0f;color:#fff;font:14px Roboto,Arial,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.35);pointer-events:none';
    (host || document.body || document.documentElement).append(box);
    quickToastTimers[id] = setTimeout(() => box.remove(), 2000);
  }

  const videoIdFromUrl = () => {
    if (location.pathname === '/watch') return new URLSearchParams(location.search).get('v') || '';
    if (location.protocol === 'file:' || location.hostname === '127.0.0.1' || location.hostname === 'localhost') {
      return playerEl()?.dataset.previewVid || '';
    }
    return '';
  };
  const onWatchPage = () => !!videoIdFromUrl();
  const MARK_LIMIT = 50;

  // Seconds are what gets stored; hours only change how the label reads
  function clock(seconds, withHours) {
    const total = Math.max(0, Math.floor(seconds));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h || withHours ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  }

  function parseClock(text) {
    const value = String(text).trim();
    if (/^\d+$/.test(value)) {
      const seconds = Number(value);
      return seconds <= 86400 ? seconds : null;
    }
    const match = /^(?:(\d+):)?([0-5]?\d):([0-5]\d)$/.exec(value);
    if (!match) return null;
    const hours = match[1] ? Number(match[1]) : 0;
    const seconds = hours * 3600 + Number(match[2]) * 60 + Number(match[3]);
    return seconds <= 86400 ? seconds : null;
  }

  const VIDEO_ID = /^[A-Za-z0-9_-]{6,}$/;

  const isMark = (mark) =>
    !!mark &&
    typeof mark === 'object' &&
    Number.isInteger(mark.t) &&
    mark.t >= 0 &&
    mark.t <= 86400 &&
    typeof mark.n === 'string' &&
    mark.n.length <= 60 &&
    Number.isFinite(mark.at);

  const markMap = () => {
    const raw = get('bookmarks', {});
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  };

  const marksFor = (id) => {
    const list = markMap()[id];
    return Array.isArray(list) ? list.filter(isMark) : [];
  };

  const isMarkMetaEntry = (entry) =>
    !!entry &&
    typeof entry === 'object' &&
    !Array.isArray(entry) &&
    typeof entry.title === 'string' &&
    entry.title.trim().length > 0 &&
    entry.title.length <= 120 &&
    (entry.channel === undefined || (typeof entry.channel === 'string' && entry.channel.length <= 80)) &&
    Number.isFinite(entry.updatedAt);

  const markMetaMap = () => {
    const raw = get('bookmarkMeta', {});
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  };

  const allMarkedVideoIds = () => Object.keys(markMap()).filter((id) => marksFor(id).length > 0);

  const readPageVideoMeta = () => {
    const h1 = document.querySelector('ytd-watch-metadata h1')?.textContent?.trim() || '';
    const docTitle = (document.title || '').replace(/\s*-\s*YouTube\s*$/i, '').trim();
    const rawTitle = h1 || (docTitle && docTitle.toLowerCase() !== 'youtube' ? docTitle : '');
    const title = rawTitle.replace(/\s+/g, ' ').trim().slice(0, 120);
    const channel = (document.querySelector('#owner ytd-channel-name a')?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    return { title, channel };
  };

  function touchMarkMeta(id) {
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
    put('bookmarkMeta', meta);
  }

  function backfillCurrentMeta() {
    const id = videoIdFromUrl();
    if (!id || !marksFor(id).length) return;
    const cur = markMetaMap()[id];
    const { title, channel } = readPageVideoMeta();
    if (!title) return;
    if (!cur || !cur.title || (channel && !cur.channel)) touchMarkMeta(id);
  }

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

  function writeMarks(id, list) {
    const all = { ...markMap() };
    if (list.length) {
      all[id] = list.slice().sort((a, b) => a.t - b.t);
      put('bookmarks', all);
      touchMarkMeta(id);
    } else {
      delete all[id];
      put('bookmarks', all);
      const meta = { ...markMetaMap() };
      if (id in meta) {
        delete meta[id];
        put('bookmarkMeta', meta);
      }
    }
  }

  const VF_LIMIT = 255;
  const VF_PARAMS = [
    { key: 'brightness', label: 'Brightness', min: 0, max: 200, step: 1, def: 100, unit: '%' },
    { key: 'contrast', label: 'Contrast', min: 0, max: 200, step: 1, def: 100, unit: '%' },
    { key: 'saturation', label: 'Saturation', min: 0, max: 200, step: 1, def: 100, unit: '%' },
    { key: 'hue', label: 'Hue', min: -180, max: 180, step: 1, def: 0, unit: 'deg' },
    { key: 'sepia', label: 'Sepia', min: 0, max: 100, step: 1, def: 0, unit: '%' },
    { key: 'grayscale', label: 'Grayscale', min: 0, max: 100, step: 1, def: 0, unit: '%' },
    { key: 'invert', label: 'Invert', min: 0, max: 100, step: 1, def: 0, unit: '%' },
    { key: 'gamma', label: 'Gamma', min: 0.2, max: 3.0, step: 0.05, def: 1.0, unit: '' },
    { key: 'sharpness', label: 'Sharpness', min: 0, max: 100, step: 1, def: 0, unit: '%' },
    { key: 'temperature', label: 'Temperature', min: -100, max: 100, step: 1, def: 0, unit: '' },
    { key: 'tint', label: 'Tint', min: -100, max: 100, step: 1, def: 0, unit: '' },
    { key: 'exposure', label: 'Exposure', min: -2.0, max: 2.0, step: 0.05, def: 0, unit: '' },
    { key: 'shadows', label: 'Shadows', min: -100, max: 100, step: 1, def: 0, unit: '' },
    { key: 'highlights', label: 'Highlights', min: -100, max: 100, step: 1, def: 0, unit: '' },
  ];
  const VF_PARAM_KEYS = new Set(VF_PARAMS.map((p) => p.key));
  // Filter panel height: how much of the popover's list shows before it scrolls (heights in VF_PLAYER_CSS)
  const VF_HEIGHTS = [['short', 'Short'], ['medium', 'Medium'], ['tall', 'Tall']];
  const VF_HEIGHT_NOTES = {
    short: 'Shows 6 filters before scrolling.',
    medium: 'Shows 9 filters before scrolling.',
    tall: 'Shows all 14 filters if they fit.',
  };
  const VF_NEUTRAL = { ...Object.fromEntries(VF_PARAMS.map((p) => [p.key, p.def])), disabled: [] };
  const VF_PRESETS = [
    { id: 'neutral', label: 'Neutral', values: {} },
    { id: 'vivid', label: 'Vivid', values: { brightness: 103, contrast: 112, saturation: 125 } },
    { id: 'cinema', label: 'Cinema', values: { brightness: 96, contrast: 115, saturation: 92 } },
    { id: 'warm', label: 'Warm / Night', values: { brightness: 88, contrast: 95, saturation: 90, sepia: 25 } },
    { id: 'cool', label: 'Cool', values: { brightness: 102, contrast: 108, saturation: 94, hue: -10 } },
  ];
  const vfClamp = (num, min, max) => Math.min(max, Math.max(min, num));
  const vfRound = (p, val) => (p.step < 1 ? Math.round(val * 100) / 100 : Math.round(val));
  function vfNormalize(raw) {
    const out = { ...VF_NEUTRAL, disabled: [] };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const p of VF_PARAMS) {
      const rv = raw[p.key];
      if (rv === null || rv === '' || typeof rv === 'boolean' || Array.isArray(rv)) continue;
      const v = Number(rv);
      if (Number.isFinite(v)) out[p.key] = vfRound(p, vfClamp(v, p.min, p.max));
    }
    if (Array.isArray(raw.disabled)) {
      out.disabled = [...new Set(raw.disabled.filter((k) => VF_PARAM_KEYS.has(k)))].sort();
    }
    return out;
  }
  const vfIsOff = (f, key) => Array.isArray(f.disabled) && f.disabled.includes(key);
  const vfIsNeutral = (f) => VF_PARAMS.every((p) => vfIsOff(f, p.key) || f[p.key] === p.def);
  const vfEqual = (a, b) => {
    const da = Array.isArray(a.disabled) ? a.disabled : [];
    const db = Array.isArray(b.disabled) ? b.disabled : [];
    return da.length === db.length && da.every((k, i) => k === db[i]) && VF_PARAMS.every((p) => a[p.key] === b[p.key]);
  };
  const vfFormat = (p, val) => `${p.step < 1 ? Number(val).toFixed(2) : String(val)}${p.unit}`;
  function vfSummarize(f) {
    const parts = [];
    for (const p of VF_PARAMS) if (!vfIsOff(f, p.key) && f[p.key] !== p.def) parts.push(`${p.label} ${vfFormat(p, f[p.key])}`);
    return parts.length ? parts.join(', ') : 'Neutral';
  }
  function vfValidFilter(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    if ('disabled' in value && (!Array.isArray(value.disabled) || !value.disabled.every((k) => VF_PARAM_KEYS.has(k)))) return false;
    return VF_PARAMS.every((p) => {
      if (!(p.key in value)) return true;
      const v = value[p.key];
      return typeof v === 'number' && Number.isFinite(v) && v >= p.min && v <= p.max;
    });
  }
  const vfReadGlobal = () => vfNormalize(get('vfGlobal', VF_NEUTRAL));
  const vfWriteGlobal = (f) => put('vfGlobal', vfNormalize(f));
  // Shorts Default: null while Shorts use Global Default
  function vfReadShortsOwn() {
    const raw = get('vfShortsFilter', null);
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? vfNormalize(raw) : null;
  }
  const vfWriteShorts = (f) => put('vfShortsFilter', vfNormalize(f));
  const vfClearShorts = () => (typeof GM_deleteValue === 'function' ? GM_deleteValue('ytc.vfShortsFilter') : put('vfShortsFilter', null));
  function vfReadVideos() {
    const raw = get('vfVideos', {});
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out = {};
    for (const [id, entry] of Object.entries(raw)) {
      if (!VIDEO_ID.test(id) || !entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const at = Number(entry.at);
      out[id] = {
        ...vfNormalize(entry),
        at: Number.isFinite(at) ? at : 0,
        title: typeof entry.title === 'string' ? entry.title.slice(0, 120) : '',
      };
    }
    return out;
  }
  const vfWriteVideos = (map) => put('vfVideos', map);
  function vfPageTitle() {
    const h1 = document.querySelector('ytd-watch-metadata h1, #title h1');
    return (h1?.textContent || document.title || '').replace(/\s*-\s*YouTube\s*$/, '').trim().slice(0, 120);
  }
  function vfSaveVideo(id, f, title = '') {
    if (!VIDEO_ID.test(id)) return;
    const map = vfReadVideos();
    map[id] = {
      ...vfNormalize(f),
      at: Date.now(),
      title: (title || map[id]?.title || vfPageTitle() || '').slice(0, 120),
    };
    const keys = Object.keys(map);
    if (keys.length > VF_LIMIT) {
      keys.sort((a, b) => (map[a].at || 0) - (map[b].at || 0));
      for (let i = 0; i < keys.length - VF_LIMIT; i++) delete map[keys[i]];
    }
    vfWriteVideos(map);
  }
  function vfDeleteVideo(id) {
    const map = vfReadVideos();
    if (!(id in map)) return;
    delete map[id];
    vfWriteVideos(map);
  }
  // The user's own presets: looks for any video. A filter saved for one video stays in ytc.vfVideos
  const VF_PRESET_LIMIT = 16;
  const VF_PRESET_NAME_MAX = 24;
  const VF_PRESET_ID = /^p[a-z0-9]{3,15}$/;
  // Dropdown entries that are not presets, so a preset cannot take their name. A stored preset with one of the
  // later names (8.27) still loads: it was allowed when it was saved
  const VF_FIRST_RESERVED = ['custom', 'default / global', 'this video'];
  const VF_RESERVED_NAMES = [...VF_FIRST_RESERVED, 'global default', 'use global default', 'shorts default'];
  const vfCleanName = (s) => String(s).replace(/\s+/g, ' ').trim();
  const vfNameKey = (s) => vfCleanName(s).toLowerCase();
  // Forgiving: a broken entry is dropped and the rest load
  function vfReadPresets() {
    const raw = get('vfPresets', []);
    if (!Array.isArray(raw)) return [];
    const out = [];
    const ids = new Set();
    const names = new Set([...VF_PRESETS.map((p) => vfNameKey(p.label)), ...VF_FIRST_RESERVED]);
    for (const entry of raw) {
      if (out.length >= VF_PRESET_LIMIT) break;
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      if (typeof entry.id !== 'string' || !VF_PRESET_ID.test(entry.id) || ids.has(entry.id) || typeof entry.name !== 'string') continue;
      const name = vfCleanName(entry.name).slice(0, VF_PRESET_NAME_MAX).trim();
      if (!name || names.has(name.toLowerCase())) continue;
      ids.add(entry.id);
      names.add(name.toLowerCase());
      const at = Number(entry.at);
      out.push({ ...vfNormalize(entry), id: entry.id, name, at: Number.isFinite(at) ? at : 0 });
    }
    return out;
  }
  const vfWritePresets = (list) => put('vfPresets', list);
  // Built-in presets first, then the user's, in one shape
  const vfAllPresets = () => [
    ...VF_PRESETS.map((p) => ({ id: p.id, label: p.label, values: vfNormalize({ ...VF_NEUTRAL, ...p.values }), own: false })),
    ...vfReadPresets().map((p) => ({ id: p.id, label: p.name, values: vfNormalize(p), own: true })),
  ];
  // The dropdowns know a preset by its values, so no two presets may share them
  const vfPresetMatch = (values, skipId = '') => vfAllPresets().find((p) => p.id !== skipId && vfEqual(values, p.values)) || null;
  // Why a preset cannot be saved under this name with these values. An empty name blocks without a message
  function vfPresetProblem(name, values, skipId = '') {
    const key = vfNameKey(name);
    if (!key) return { block: true, text: '' };
    const others = vfAllPresets().filter((p) => p.id !== skipId);
    if (VF_RESERVED_NAMES.includes(key) || others.some((p) => vfNameKey(p.label) === key)) return { block: true, text: 'That name is already used.' };
    const same = others.find((p) => vfEqual(vfNormalize(values), p.values));
    if (same) return { block: true, text: `Same values as ${same.label}.` };
    if (!skipId && vfReadPresets().length >= VF_PRESET_LIMIT) return { block: true, text: `${VF_PRESET_LIMIT} presets reached.` };
    return { block: false, text: '' };
  }
  // Adds a preset, or changes the one with this id. Callers check vfPresetProblem() first
  function vfStorePreset(id, name, values) {
    const list = vfReadPresets();
    const at = list.findIndex((p) => p.id === id);
    let newId = id;
    if (at < 0) {
      do newId = `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
      while (list.some((p) => p.id === newId));
    }
    const entry = { ...vfNormalize(values), id: newId, name: vfCleanName(name).slice(0, VF_PRESET_NAME_MAX).trim(), at: at < 0 ? Date.now() : list[at].at };
    if (at < 0) list.push(entry);
    else list[at] = entry;
    vfWritePresets(list);
    return newId;
  }
  function vfDeletePreset(id) {
    const list = vfReadPresets();
    const next = list.filter((p) => p.id !== id);
    if (next.length !== list.length) vfWritePresets(next);
  }
  // List rows: each changed slider and how far it is from neutral ("Bri +3"); gamma shows its value
  const VF_SHORT = { brightness: 'Bri', contrast: 'Con', saturation: 'Sat', hue: 'Hue', sepia: 'Sep', grayscale: 'Gray', invert: 'Inv', gamma: 'Gam', sharpness: 'Sharp', temperature: 'Temp', tint: 'Tint', exposure: 'Exp', shadows: 'Shad', highlights: 'High' };
  function vfShortSummary(f) {
    const parts = [];
    for (const p of VF_PARAMS) {
      if (vfIsOff(f, p.key) || f[p.key] === p.def) continue;
      const delta = f[p.key] - p.def;
      parts.push(p.step < 1 ? `${VF_SHORT[p.key]} ${Number(f[p.key]).toFixed(2)}` : `${VF_SHORT[p.key]} ${delta > 0 ? '+' : ''}${delta}`);
    }
    return parts.length ? parts.join(' · ') : 'No changes';
  }
  // Fills a Preset dropdown: built-in presets, the user's, then Custom. Group headings appear once the user has presets
  function vfFillPresetSelect(sel, first = []) {
    const opt = (value, label) => {
      const o = document.createElement('option');
      o.value = value;
      o.textContent = label;
      return o;
    };
    const group = (label, options) => {
      const g = document.createElement('optgroup');
      g.label = label;
      g.append(...options);
      return g;
    };
    for (const [value, label] of first) sel.append(opt(value, label));
    const builtIn = VF_PRESETS.map((p) => opt(p.id, p.label));
    const mine = vfReadPresets().map((p) => opt(p.id, p.name));
    if (mine.length) sel.append(group('Built-in', builtIn), group('Your presets', mine));
    else sel.append(...builtIn);
    sel.append(opt('custom', 'Custom'));
  }
  // ---------- Video Filter backup: Global Default, Shorts Default, the saved videos and the user's presets ----------

  const vfChangeCount = (f) => {
    const n = VF_PARAMS.filter((p) => !vfIsOff(f, p.key) && f[p.key] !== p.def).length;
    return n ? `${n} change${n === 1 ? '' : 's'}` : 'No changes';
  };
  const vfPlural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  // Up to twelve video titles on one line
  function vfTitleList(entries) {
    const names = entries.slice(0, 12).map(([id, entry]) => entry.title || id);
    const more = entries.length - names.length;
    return names.join(' · ') + (more > 0 ? ` · and ${more} more` : '');
  }
  // Rows of the Export checklist; a row with heading is a label between rows
  function vfBackupItems() {
    const glob = vfReadGlobal();
    const shorts = vfReadShortsOwn();
    const videos = Object.entries(vfReadVideos());
    const mine = vfReadPresets();
    return [
      { id: 'global', label: 'Global Default', count: vfChangeCount(glob), detail: vfSummarize(glob) },
      { id: 'shorts', label: 'Shorts Default', count: shorts ? vfChangeCount(shorts) : 'None', detail: shorts ? vfSummarize(shorts) : 'Shorts use Global Default', off: !shorts },
      {
        id: 'videos',
        label: 'Saved videos',
        count: videos.length ? vfPlural(videos.length, 'video') : 'None',
        detail: videos.length ? vfTitleList(videos) : 'No saved videos',
        off: !videos.length,
      },
      { heading: mine.length ? 'Your presets' : 'Your presets: none yet' },
      ...mine.map((p) => ({ id: p.id, label: p.name, count: vfChangeCount(p), detail: vfSummarize(p) })),
    ];
  }
  function vfBackupExport(selected, format) {
    const glob = selected.has('global') ? vfReadGlobal() : null;
    const shorts = selected.has('shorts') ? vfReadShortsOwn() : null;
    const videos = selected.has('videos') ? vfReadVideos() : null;
    const presets = vfReadPresets().filter((p) => selected.has(p.id));
    const stamp = new Date().toISOString();
    if (format === 'txt') {
      const lines = [`youtube-custom-collection Video Filter backup (${version()})`, `Exported: ${stamp}`, ''];
      if (glob) lines.push('[Global Default]', `  ${vfSummarize(glob)}`, '');
      if (shorts) lines.push('[Shorts Default]', `  ${vfSummarize(shorts)}`, '');
      if (videos) {
        lines.push('[Saved videos]');
        for (const [id, entry] of Object.entries(videos)) lines.push(`  ${entry.title || id} (${id}): ${vfSummarize(entry)}`);
        lines.push('');
      }
      if (presets.length) {
        lines.push('[Presets]');
        for (const p of presets) lines.push(`  ${p.name}: ${vfSummarize(p)}`);
        lines.push('');
      }
      return lines.join('\n');
    }
    const payload = { script: 'youtube-custom-collection', feature: 'videoFilter', version: version(), format: 1, exportedAt: stamp };
    if (glob) payload.global = glob;
    if (shorts) payload.shorts = shorts;
    if (videos) payload.videos = videos;
    // A preset gets a new id where it is imported, so the id and the creation time stay behind
    if (presets.length) payload.presets = presets.map(({ id, at, ...rest }) => rest);
    return format === 'compact' ? JSON.stringify(payload) : JSON.stringify(payload, null, 2);
  }
  // Reads a Video Filter backup, or the filters inside a full Custom Collection backup.
  // Entries that break a rule are counted in skipped and left out
  function vfBackupParse(text) {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return { error: 'That is not valid JSON.' };
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { error: 'No filters found in this text.' };
    const src = typeof data.script === 'string' ? data.script.trim() : '';
    if (src && src !== 'youtube-custom-collection') return { error: `This export belongs to "${src}".` };
    const full = data.settings && typeof data.settings === 'object' && !Array.isArray(data.settings) ? data.settings : null;
    const raw = full ? { global: full.vfGlobal, shorts: full.vfShortsFilter, videos: full.vfVideos, presets: full.vfPresets } : data;
    const out = { global: null, shorts: null, videos: [], presets: [], skipped: 0 };
    for (const key of ['global', 'shorts']) {
      if (raw[key] === undefined) continue;
      if (vfValidFilter(raw[key])) out[key] = vfNormalize(raw[key]);
      else out.skipped++;
    }
    if (raw.videos !== undefined) {
      if (raw.videos && typeof raw.videos === 'object' && !Array.isArray(raw.videos)) {
        for (const [id, entry] of Object.entries(raw.videos)) {
          if (VIDEO_ID.test(id) && vfValidFilter(entry) && (entry.title === undefined || typeof entry.title === 'string')) {
            const at = Number(entry.at);
            out.videos.push([id, { ...vfNormalize(entry), at: Number.isFinite(at) ? at : 0, title: (entry.title || '').slice(0, 120) }]);
          } else out.skipped++;
        }
      } else out.skipped++;
    }
    if (raw.presets !== undefined) {
      if (Array.isArray(raw.presets)) {
        for (const entry of raw.presets) {
          const name = vfValidFilter(entry) && typeof entry.name === 'string' ? vfCleanName(entry.name).slice(0, VF_PRESET_NAME_MAX).trim() : '';
          if (name) out.presets.push({ name, values: vfNormalize(entry) });
          else out.skipped++;
        }
      } else out.skipped++;
    }
    if (!out.global && !out.shorts && !out.videos.length && !out.presets.length) return { error: 'No filters found in this text.' };
    return out;
  }
  // A preset that cannot keep its name: "Cool (imported)", then "Cool (imported 2)", cut to fit the name limit
  function vfImportedName(name, taken) {
    for (let n = 1; ; n++) {
      const tag = n === 1 ? ' (imported)' : ` (imported ${n})`;
      const next = `${name.slice(0, VF_PRESET_NAME_MAX - tag.length).trim()}${tag}`;
      if (!taken.has(vfNameKey(next))) return next;
    }
  }
  // What importing would do, against what is stored now. One row per checklist line.
  // opts.presets: a preset with the name of one of yours replaces its values instead of being added
  function vfBackupPlan(parsed, opts = {}) {
    const rows = [];
    if (parsed.global) {
      const same = vfEqual(parsed.global, vfReadGlobal());
      rows.push({ id: 'global', kind: 'default', swap: !same, label: 'Global Default', off: same, count: same ? 'Same as yours' : 'Replaces yours', lines: same ? ['Your Global Default already has these values.'] : [] });
    }
    if (parsed.shorts) {
      const own = vfReadShortsOwn();
      const same = !!own && vfEqual(parsed.shorts, own);
      rows.push({
        id: 'shorts', kind: 'default', swap: !!own && !same, label: 'Shorts Default', off: same,
        count: same ? 'Same as yours' : own ? 'Replaces yours' : 'New',
        lines: same ? ['Your Shorts Default already has these values.'] : own ? [] : ['Your Shorts use Global Default now.', vfSummarize(parsed.shorts)],
      });
    }
    if (parsed.videos.length) {
      const stored = vfReadVideos();
      const order = { new: 0, saved: 1, same: 2 };
      // new: not saved yet; saved: saved with other values; same: saved with these values. Newest first in each group
      const list = parsed.videos
        .map(([id, entry]) => ({ id, entry, kind: !stored[id] ? 'new' : vfEqual(vfNormalize(stored[id]), entry) ? 'same' : 'saved' }))
        .sort((a, b) => order[a.kind] - order[b.kind] || (b.entry.at || 0) - (a.entry.at || 0));
      rows.push({ id: 'videos', kind: 'videos', label: 'Saved videos', list, free: Math.max(0, VF_LIMIT - Object.keys(stored).length), off: list.every((v) => v.kind === 'same'), count: '', lines: [] });
    }
    if (parsed.presets.length) {
      rows.push({ heading: 'Presets' });
      // Every preset as it will be once the rows above are placed; id is set for the user's own
      const known = vfAllPresets().map((p) => ({ label: p.label, values: p.values, id: p.own ? p.id : '' }));
      const taken = new Set([...known.map((p) => vfNameKey(p.label)), ...VF_RESERVED_NAMES]);
      parsed.presets.forEach((p, i) => {
        const row = { id: `p${i}`, kind: 'preset', label: p.name, values: p.values };
        const key = vfNameKey(p.name);
        // The Preset menus know a preset by its values, so a second preset with the same values never comes in
        const twin = known.find((k) => vfEqual(p.values, k.values));
        if (twin) {
          rows.push(vfNameKey(twin.label) === key
            ? { ...row, off: true, count: 'Already here', lines: ['You already have this preset.'] }
            : { ...row, off: true, count: `Already here as "${twin.label}"`, lines: [`Preset "${twin.label}" already has these values.`] });
          return;
        }
        const values = vfSummarize(p.values);
        const mine = known.find((k) => k.id && !k.used && vfNameKey(k.label) === key);
        if (mine) {
          row.clash = true;
          if (opts.presets) {
            // The name and the place in the list stay; only the values change
            mine.used = true;
            mine.values = p.values;
            rows.push({ ...row, mode: 'replace', target: mine.id, name: mine.label, count: 'Replaces yours', lines: [`Replaces the values of your "${mine.label}".`, values] });
            return;
          }
        }
        if (!taken.has(key)) {
          taken.add(key);
          known.push({ label: p.name, values: p.values, id: '' });
          rows.push({ ...row, mode: 'add', name: p.name, count: 'New', lines: ['Not in your presets yet.', values] });
          return;
        }
        const name = vfImportedName(p.name, taken);
        taken.add(vfNameKey(name));
        known.push({ label: name, values: p.values, id: '' });
        const builtIn = VF_PRESETS.find((b) => vfNameKey(b.label) === key);
        let why = `Another preset in this file is named "${p.name}", so this one is saved as "${name}".`;
        if (mine) why = `You already have "${mine.label}" with other values, so this one is saved as "${name}".`;
        else if (builtIn) why = `"${builtIn.label}" is a built-in preset and cannot be changed, so this one is saved as "${name}".`;
        else if (VF_RESERVED_NAMES.includes(key)) why = `"${p.name}" is a name the Preset menu uses, so this one is saved as "${name}".`;
        rows.push({ ...row, mode: 'add', name, count: `As "${name}"`, lines: [why, values] });
      });
    }
    return rows;
  }
  // Stores what is checked and says what was imported. picks: the checked video ids;
  // opts.videos: a checked video you already saved takes the file's values
  function vfBackupApply(parsed, rows, checked, picks, opts = {}) {
    const done = [];
    const defaults = rows.filter((r) => r.kind === 'default' && !r.off && checked.has(r.id));
    for (const r of defaults) (r.id === 'shorts' ? vfWriteShorts : vfWriteGlobal)(parsed[r.id]);
    const verb = defaults.every((r) => r.swap) ? 'replaced' : 'set';
    const names = defaults.map((r) => r.label).join(' and ');
    const vRow = rows.find((r) => r.kind === 'videos');
    if (vRow) {
      const fresh = vRow.list.filter((v) => v.kind === 'new' && picks.has(v.id)).slice(0, vRow.free);
      const swap = opts.videos ? vRow.list.filter((v) => v.kind === 'saved' && picks.has(v.id)) : [];
      if (fresh.length || swap.length) {
        const map = vfReadVideos();
        for (const v of [...fresh, ...swap]) map[v.id] = { ...v.entry, at: v.entry.at || Date.now(), title: v.entry.title || map[v.id]?.title || '' };
        vfWriteVideos(map);
        done.push(`${vfPlural(fresh.length + swap.length, 'video')}${swap.length ? ` (${swap.length} replaced)` : ''}`);
      }
    }
    const presets = rows.filter((r) => r.kind === 'preset' && !r.off && checked.has(r.id));
    for (const r of presets) vfStorePreset(r.mode === 'replace' ? r.target : '', r.name, r.values);
    if (presets.length) {
      const swapped = presets.filter((r) => r.mode === 'replace').length;
      done.push(`${vfPlural(presets.length, 'preset')}${swapped ? ` (${swapped} replaced)` : ''}`);
    }
    if (!done.length) return names ? `${verb === 'set' ? 'Set' : 'Replaced'} your ${names}.` : 'Nothing was imported.';
    return `Imported ${done.join(' and ')}${names ? `, and ${verb} your ${names}` : ''}.`;
  }

  let vfRefreshAll = () => {};
  // Set while an Import button waits for its second click; Escape calls it to stand down
  let importDisarm = null;
  const vfPanelFilter = { query: '', sort: 'newest' };
  function vfDetectMode(values, includeGlobal) {
    if (includeGlobal) {
      const own = vfReadOwn();
      if (own && vfEqual(values, own)) return vfShortsWanted() ? 'shorts' : 'video';
      const glob = vfReadGlobal();
      if (vfEqual(values, glob)) return 'global';
    }
    return vfPresetMatch(values)?.id || 'custom';
  }

  const QUALITY = [
    ['auto', 'Auto (YouTube default)'],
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
  const BEHAVIORS = [
    ['leave', 'Leave as-is'],
    ['next', 'Next immediately'],
    ['wait', 'Wait then next'],
    ['stop', 'Stop at end'],
    ['loop', 'Loop current'],
  ];
  const OPEN_PAUSES = [['leave', 'Leave as-is'], ['background', 'Pause in background tabs'], ['always', 'Always pause']];
  const DELAYS = [[0, '0s'], [3, '3s'], [5, '5s'], [10, '10s'], [15, '15s'], [30, '30s']];
  const LIMITS = [[0, 'Off'], [3, '3'], [5, '5'], [10, '10'], [20, '20']];
  const STALL_TIMEOUTS = [[3, '3s'], [5, '5s'], [8, '8s'], [10, '10s'], [15, '15s'], [20, '20s']];
  const SCREENSHOT_ACTIONS = [['download', 'Download'], ['copy', 'Copy to clipboard']];
  const SCREENSHOT_FORMATS = [['png', 'PNG'], ['webp', 'WebP'], ['jpeg', 'JPEG']];
  const SPEEDS = [['leave', 'Leave as-is'], [0.75, '0.75x'], [1, '1x'], [1.25, '1.25x'], [1.5, '1.5x'], [1.75, '1.75x'], [2, '2x'], [2.5, '2.5x'], [3, '3x'], [4, '4x']];
  const MINI_SIZES = [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']];
  const MINI_CORNERS = [['right', 'Bottom right'], ['left', 'Bottom left']];
  const SPEED_STEPS = [[0.05, '0.05x'], [0.1, '0.1x'], [0.25, '0.25x']];
  const SPEED_LIMITS = [[2, '2x'], [3, '3x'], [4, '4x']];
  const VOLUMES = [['leave', 'Leave as-is'], [0, '0%'], [10, '10%'], [20, '20%'], [30, '30%'], [40, '40%'], [50, '50%'], [60, '60%'], [70, '70%'], [80, '80%'], [90, '90%'], [100, '100%']];
  const ONOFF = [['leave', 'Leave as-is'], ['on', 'On'], ['off', 'Off']];
  const THEATERS = ONOFF;
  const SUBTITLES = ONOFF;
  const PROMPTS = [['yes', 'Yes'], ['no', 'No'], ['leave', 'Leave as-is']];
  const HEADER_LOGOS = [['default', 'Show default'], ['static', 'Show static'], ['hidden', 'Hidden']];
  const GRID_COLUMNS = [[2, '2'], [3, '3'], [4, '4'], [5, '5'], [6, '6'], [7, '7'], [8, '8']];
  const SHORTS_GRID_COLUMNS = [[3, '3'], [4, '4'], [5, '5'], [6, '6'], [7, '7'], [8, '8'], [9, '9'], [10, '10']];
  // Share of the watch page row for the video side; the sidebar gets the rest. Auto leaves YouTube's own
  // widths, which are close to 71:29, so it sits between 70:30 and 75:25 and a step from it is a small one
  const WATCH_SPLITS = [[50, '50:50'], [55, '55:45'], [60, '60:40'], [65, '65:35'], [70, '70:30'], ['auto', 'Auto'], [75, '75:25'], [80, '80:20']];
  // Low to Extra high give every video the same player. Custom uses the choice in WATCH_FILL_MODES
  const WATCH_PLAYERS = [['default', 'YouTube default'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['extra', 'Extra high'], ['custom', 'Custom']];
  const WATCH_PLAYER_NOTES = {
    default: "YouTube's own size for each video.",
    low: 'Same size for every video. More room for the page.',
    medium: 'Same size for every video. Good for wide films.',
    high: 'Same size for every video. Best for 16:9.',
    extra: 'Same size for every video. Good for 4:3.',
    custom: 'Uses the size in Advanced.',
  };
  const WATCH_FILL_MODES = [['px', 'Custom height'], ['full', 'Full size'], ['width', 'Width only'], ['height', 'Height only']];
  const WATCH_FILL_NOTES = {
    px: 'Same size for every video.',
    full: 'Fills column width; can exceed window.',
    width: 'Fills width; keeps YouTube height.',
    height: 'Fills window height; fits column.',
  };
  const WATCH_VIDEO_FILL_MODES = [['off', 'Off'], ['stretch', 'Stretched'], ['blur', 'Blurred bg']];
  const WATCH_VIDEO_FILL_NOTES = {
    off: 'Black bars around video.',
    stretch: 'Stretches video to fill player.',
    blur: 'Blurred video fills empty bars.',
  };
  // The Video Filter popover opens inside the player and needs the minimum
  const WATCH_HEIGHT_MIN = 360;
  const WATCH_HEIGHT_MAX = 4000;
  // The tallest player this window has room for
  const watchHeightLimit = () => Math.min(WATCH_HEIGHT_MAX, Math.max(240, window.innerHeight - 80));
  const watchHeightNote = () => {
    const limit = watchHeightLimit();
    return read(rowOf('watchPlayerHeight')) > limit ? `Limited to ${limit}px by this window.` : `Up to ${limit}px in this window.`;
  };
  // There is no Off here, because YouTube default does the same
  const migrateWatchFill = (v) => (v === true ? 'full' : v === false || v === 'off' ? 'px' : v);
  // 8.31 and earlier kept the player size in watchSplitFill alone. Takes the value as it was stored
  const watchPlayerFromFill = (fill) => {
    if ([true, 'full', 'width', 'height'].includes(fill)) return 'custom';
    return fill === false || fill === 'off' ? 'default' : null;
  };
  if (get('watchPlayer', null) === null) {
    const player = watchPlayerFromFill(get('watchSplitFill', null));
    if (player) put('watchPlayer', player);
  }
  const WATCH_ACTION_STYLES = [['label', 'Icon + text'], ['icon', 'Icon only']];
  // YouTube's own narrowest sidebar: 320px plus its 16px padding
  const WATCH_SIDE_MIN = 336;
  const SHORTS_LAYOUTS = [['off', 'Leave as-is'], ['video', 'Video only'], ['description', 'Video + Description'], ['comments', 'Video + Comments']];
  const SHORTS_CONTROLS_STYLES = [['floating', 'Floating pill'], ['watch-bar', 'Watch-like bar']];
  const SHORTS_PROGRESS_POS = [['bottom', 'Default (bottom)'], ['below', 'Below video'], ['top', 'Top inside'], ['hidden', 'Hidden']];
  const SHORTS_OVERLAY_POS = [['top-right', 'Top right'], ['top-left', 'Top left'], ['top-center', 'Top center'], ['bottom-right', 'Bottom right'], ['bottom-left', 'Bottom left'], ['bottom-center', 'Bottom center']];
  const SHORTS_ADVANCE_DELAYS = [[0, 'Instant (0s)'], [1, '1s'], [3, '3s'], [5, '5s'], [10, '10s']];
  const SHORTS_SPEEDS = [[0.5, '0.5x'], [0.75, '0.75x'], [1, '1x'], [1.25, '1.25x'], [1.5, '1.5x'], [1.75, '1.75x'], [2, '2x']];
  const SHORTS_SEEK_STEPS = [[1, '1s'], [3, '3s'], [5, '5s'], [10, '10s'], [15, '15s']];

  const FEATURES = [
    {
      id: 'general',
      def: true,
      title: 'YouTube: General Custom',
      short: 'General Custom',
      desc: 'Video and Shorts grid size, and clean share links.',
      subsections: [
        {
          id: 'grid',
          title: 'Video Grid',
          desc: 'Choose how many videos fit in each row.',
          rows: [
            { key: 'gridOn', label: 'Enable Video Grid', type: 'toggle', def: true },
            { key: 'gridColumns', label: 'Videos per row', type: 'choice', ui: 'stepper', group: 'Layout', def: 4, options: GRID_COLUMNS, disabled: () => get('gridOn', true) !== true },
            { key: 'gridHome', label: 'Home', type: 'toggle', group: 'Use this grid on', def: true, disabled: () => get('gridOn', true) !== true },
            { key: 'gridSubscriptions', label: 'Subscriptions', type: 'toggle', group: 'Use this grid on', def: true, disabled: () => get('gridOn', true) !== true },
            { key: 'gridChannel', label: 'Channel pages', type: 'toggle', group: 'Use this grid on', def: true, disabled: () => get('gridOn', true) !== true },
            { key: 'gridOther', label: 'Other pages', sub: 'Any other page that shows a video grid.', type: 'toggle', group: 'Use this grid on', def: true, disabled: () => get('gridOn', true) !== true },
          ],
          summary: () => (get('gridOn', true) === true ? `${read(rowOf('gridColumns'))}/row` : 'Off'),
        },
        {
          id: 'shortsGrid',
          title: 'Shorts Grid',
          desc: 'Choose how many Shorts fit in each row.',
          rows: [
            { key: 'shortsGridOn', label: 'Enable Shorts Grid', type: 'toggle', def: true },
            { key: 'shortsGridColumns', label: 'Shorts per row', type: 'choice', ui: 'stepper', group: 'Layout', def: 6, options: SHORTS_GRID_COLUMNS, disabled: () => get('shortsGridOn', true) !== true },
            { key: 'shortsGridHome', label: 'Home', type: 'toggle', group: 'Use this grid on', def: true, disabled: () => get('shortsGridOn', true) !== true },
            { key: 'shortsGridSubscriptions', label: 'Subscriptions', type: 'toggle', group: 'Use this grid on', def: true, disabled: () => get('shortsGridOn', true) !== true },
            { key: 'shortsGridChannel', label: 'Channel pages', sub: 'Shorts tab and Shorts shelves on channels.', type: 'toggle', group: 'Use this grid on', def: true, disabled: () => get('shortsGridOn', true) !== true },
            { key: 'shortsGridSearch', label: 'Search results', type: 'toggle', group: 'Use this grid on', def: true, disabled: () => get('shortsGridOn', true) !== true },
            { key: 'shortsGridOther', label: 'Other pages', sub: 'Any other page that shows Shorts shelves.', type: 'toggle', group: 'Use this grid on', def: true, disabled: () => get('shortsGridOn', true) !== true },
          ],
          summary: () => (get('shortsGridOn', true) === true ? `${read(rowOf('shortsGridColumns'))}/row` : 'Off'),
        },
        {
          id: 'share',
          title: 'Share Link',
          desc: 'Removes tracking parts (like si=) from links you copy, and from the address bar if you want.',
          rows: [
            { key: 'cleanShare', label: 'Clean copied share links', sub: 'Links copied from the Share dialog.', type: 'toggle', def: true },
            { key: 'shareAddress', label: 'Clean address bar', sub: 'The page URL shown by the browser.', type: 'toggle', def: false },
          ],
          summary: () => (get('cleanShare', true) === true ? (get('shareAddress', false) === true ? 'Share + URL' : 'On') : 'Off'),
        },
      ],
    },
    {
      id: 'playback',
      def: true,
      title: 'YouTube: Playback Custom',
      short: 'Playback Custom',
      desc: 'Quality, speed, theater mode, autoplay behavior, watch page tweaks, and video bookmarks.',
      subsections: [
        {
          id: 'video',
          title: 'Video & Audio',
          desc: 'Default quality, speed, theater mode, volume, and subtitles.',
          rows: [
            { key: 'quality', label: 'Quality', type: 'choice', def: 'auto', options: QUALITY },
            { key: 'speed', label: 'Speed', type: 'choice', def: 'leave', options: SPEEDS },
            { key: 'hotkeys', label: 'Speed hotkeys', type: 'toggle', def: false },
            { key: 'wheelSpeed', label: 'Speed with Ctrl + wheel', sub: 'Scroll over the player while holding Ctrl.', type: 'toggle', def: false },
            { key: 'speedStep', label: 'Speed step', sub: 'For the keys and the wheel.', type: 'choice', def: 0.25, options: SPEED_STEPS, disabled: () => get('hotkeys', false) !== true && get('wheelSpeed', false) !== true },
            { key: 'speedMax', label: 'Top speed', sub: 'For the keys and the wheel.', type: 'choice', def: 2, options: SPEED_LIMITS, disabled: () => get('hotkeys', false) !== true && get('wheelSpeed', false) !== true },
            { key: 'theater', label: 'Theater mode', type: 'choice', def: 'leave', options: THEATERS },
            { key: 'volume', label: 'Volume', type: 'choice', def: 'leave', options: VOLUMES },
            { key: 'wheelVolume', label: 'Volume with wheel', sub: 'The page does not scroll while the pointer is over the player.', type: 'toggle', def: false },
            { key: 'subtitles', label: 'Subtitles', type: 'choice', def: 'leave', options: SUBTITLES },
          ],
          summary: () => {
            const q = QUALITY.find(([v]) => v === get('quality', 'auto'))?.[1] || 'Auto';
            const s = get('speed', 'leave');
            return s === 'leave' ? q : `${q}, ${s}x`;
          },
        },
        {
          id: 'autoplay',
          title: 'Autoplay',
          desc: 'What happens when a video ends, and when to pause.',
          rows: [
            { key: 'openPause', label: 'When a video opens', type: 'choice', def: 'leave', options: OPEN_PAUSES },
            { key: 'behavior', label: 'When a video ends', type: 'choice', def: 'leave', options: BEHAVIORS },
            { key: 'delay', label: 'Delay', type: 'choice', def: 5, options: DELAYS, disabled: () => get('behavior', 'leave') !== 'wait' },
            { key: 'limit', label: 'Video limit', type: 'choice', def: 0, options: LIMITS, disabled: () => !['next', 'wait'].includes(get('behavior', 'leave')) },
            { key: 'skipShorts', label: 'Skip Shorts', type: 'toggle', def: false },
            { key: 'pauseHidden', label: 'Pause when tab hidden', type: 'toggle', def: false },
            { key: 'pauseBlur', label: 'Pause when window loses focus', type: 'toggle', def: false },
            { key: 'pauseOthers', label: 'Pause other YouTube tabs', sub: 'When a video starts here, the other tabs pause.', type: 'toggle', def: false },
          ],
          summary: () => BEHAVIORS.find(([v]) => v === get('behavior', 'leave'))?.[1] || 'Leave as-is',
        },
        {
          id: 'sectionLoop',
          title: 'Section Loop',
          desc: 'Repeats a part of the video, from a start to an end that you choose.',
          rows: [
            { key: 'loopOn', label: 'Section Loop', sub: 'Repeat a part of the video on watch pages.', type: 'toggle', def: false },
            { key: 'loopButton', label: 'Show loop button on player', type: 'toggle', def: true, disabled: () => get('loopOn', false) !== true },
            { key: 'loopHotkey', label: 'Shortcut (Shift+L)', sub: 'Press for the start, again for the end, and once more to clear.', type: 'toggle', def: true, disabled: () => get('loopOn', false) !== true },
          ],
          summary: () => (get('loopOn', false) === true ? 'On' : 'Off'),
        },
        {
          id: 'extras',
          title: 'Player Extras',
          desc: 'Volume booster, cinema mode, and Picture-in-Picture.',
          rows: [
            { key: 'boostOn', label: 'Volume booster button', sub: 'Makes quiet videos louder, up to 400%.', type: 'toggle', def: false },
            { key: 'cinemaOn', label: 'Cinema mode button', sub: 'Darkens the page around the video.', type: 'toggle', def: false },
            { key: 'cinemaDark', label: 'Darkness', type: 'number', min: 50, max: 95, def: 80, disabled: () => get('cinemaOn', false) !== true },
            { key: 'pipHotkey', label: 'Picture-in-Picture (Shift+I)', sub: document.pictureInPictureEnabled ? 'Press again to close it.' : 'This browser does not let scripts open it.', type: 'toggle', def: false, disabled: () => !document.pictureInPictureEnabled },
          ],
          summary: () => [['boostOn', 'Booster'], ['cinemaOn', 'Cinema'], ['pipHotkey', 'PiP key']].filter(([k]) => get(k, false) === true).map(([, name]) => name).join(', ') || 'Off',
        },
        {
          id: 'watch',
          title: 'Watch Page',
          desc: 'Description, column widths, and action bar buttons on watch pages.',
          rows: [
            { key: 'expandDesc', label: 'Auto expand description', type: 'toggle', def: true },
            { key: 'watchSplitOn', label: 'Custom column widths', sub: 'Set how wide the video side and the sidebar are.', type: 'toggle', group: 'Columns', def: false },
            { key: 'watchSplit', label: 'Video side width', type: 'choice', ui: 'stepper', group: 'Columns', def: 'auto', options: WATCH_SPLITS, disabled: () => get('watchSplitOn', false) !== true },
            { key: 'watchPlayer', label: 'Player size', sub: () => WATCH_PLAYER_NOTES[read(rowOf('watchPlayer'))], fixedSub: true, type: 'choice', group: 'Columns', def: 'default', options: WATCH_PLAYERS, disabled: () => get('watchSplitOn', false) !== true || read(rowOf('watchSplit')) === 'auto' },
            {
              type: 'page',
              page: 'watch-advanced',
              label: 'Advanced',
              value: () => {
                const vf = read(rowOf('watchSplitVideoFill'));
                return vf === 'off' ? '' : WATCH_VIDEO_FILL_MODES.find(([v]) => v === vf)[1];
              },
              group: 'Columns',
              disabled: () => get('watchSplitOn', false) !== true || read(rowOf('watchSplit')) === 'auto',
            },
            { key: 'watchExpandActions', label: 'Expand More (...) menu', sub: 'Move More menu items into the action bar.', type: 'toggle', group: 'Action bar', def: false },
            { key: 'watchExpandActionsStyle', label: 'Expanded button style', type: 'choice', group: 'Action bar', def: 'label', options: WATCH_ACTION_STYLES, disabled: () => get('watchExpandActions', false) !== true },
            { key: 'commentsNewest', label: 'Newest comments first', sub: 'YouTube shows spam more often in this order.', type: 'toggle', group: 'Comments', def: false },
          ],
          summary: () => {
            const parts = [];
            if (get('expandDesc', true) === true) parts.push('Expand on');
            if (get('watchSplitOn', false) === true) {
              const splitKey = read(rowOf('watchSplit'));
              const splitText = WATCH_SPLITS.find(([v]) => v === splitKey)[1];
              if (splitKey === 'auto') {
                parts.push(splitText);
              } else {
                const tags = [];
                const pf = watchPlayerInUse();
                const vf = read(rowOf('watchSplitVideoFill'));
                if (pf === 'px') tags.push(`${read(rowOf('watchPlayerHeight'))}px`);
                else if (pf !== 'default') tags.push({ full: 'Full', width: 'Width', height: 'Height' }[pf] || WATCH_PLAYERS.find(([v]) => v === pf)[1]);
                if (vf !== 'off') tags.push({ stretch: 'Stretch', blur: 'Blur' }[vf]);
                parts.push(tags.length ? `${splitText} (${tags.join(', ')})` : splitText);
              }
            }
            if (get('watchExpandActions', false) === true) parts.push('Expand actions');
            return parts.length ? parts.join(', ') : 'Off';
          },
        },
        {
          id: 'mini',
          title: 'Mini Player',
          desc: 'Keeps the playing video in sight while you read the comments.',
          rows: [
            { key: 'miniOn', label: 'Mini player', sub: 'Keeps the video in a corner while you scroll down.', type: 'toggle', def: false },
            { key: 'miniSize', label: 'Size', type: 'choice', def: 'medium', options: MINI_SIZES, disabled: () => get('miniOn', false) !== true },
            { key: 'miniCorner', label: 'Corner', type: 'choice', def: 'right', options: MINI_CORNERS, disabled: () => get('miniOn', false) !== true },
          ],
          summary: () => (get('miniOn', false) === true ? MINI_SIZES.find(([v]) => v === read(rowOf('miniSize')))[1] : 'Off'),
        },
        {
          id: 'watch-advanced',
          title: 'Advanced',
          // Opened from its row on Watch Page, so the module page does not list it
          parent: 'watch',
          desc: 'What fills the space around the video, and a player size of your own.',
          rows: [
            { key: 'watchSplitVideoFill', label: 'Extra space', sub: () => WATCH_VIDEO_FILL_NOTES[read(rowOf('watchSplitVideoFill'))], fixedSub: true, type: 'choice', def: 'off', options: WATCH_VIDEO_FILL_MODES },
            { key: 'watchSplitFill', label: 'Size', sub: () => WATCH_FILL_NOTES[read(rowOf('watchSplitFill'))], fixedSub: true, type: 'choice', group: 'Custom player size', groupNote: 'Used when Player size is set to Custom.', def: 'px', options: WATCH_FILL_MODES, migrate: migrateWatchFill, disabled: () => read(rowOf('watchPlayer')) !== 'custom' },
            { key: 'watchPlayerHeight', label: 'Height', sub: watchHeightNote, fixedSub: true, type: 'number', unit: 'px', group: 'Custom player size', min: WATCH_HEIGHT_MIN, max: WATCH_HEIGHT_MAX, end: () => Math.max(WATCH_HEIGHT_MIN, watchHeightLimit()), def: 480, disabled: () => watchPlayerInUse() !== 'px' },
          ],
        },
        {
          id: 'bookmarks',
          title: 'Video Bookmarks',
          desc: 'Save moments in a video, jump back to them, or copy them as chapters.',
          rows: [
            { key: 'bookmarksOn', label: 'Video Bookmarks', sub: 'Press b on a video to save a moment.', type: 'toggle', def: false },
            { key: 'bookmarks', label: 'Show video bookmarks', type: 'list', group: 'Library', def: {} },
          ],
          summary: () => {
            if (get('bookmarksOn', false) !== true) return 'Off';
            const id = videoIdFromUrl();
            const count = id ? marksFor(id).length : 0;
            return count ? `On (${count})` : 'On';
          },
        },
        {
          id: 'buffer',
          title: 'Buffer Recovery',
          desc: 'Reloads a stuck video at the same spot, by hand or on its own.',
          rows: [
            { key: 'bufferAuto', label: 'Auto-recover on network change or stall', type: 'toggle', def: false },
            { key: 'bufferStallSec', label: 'Stall timeout', type: 'choice', def: 5, options: STALL_TIMEOUTS, disabled: () => get('bufferAuto', false) !== true },
            { key: 'bufferButton', label: 'Show reload button on player', type: 'toggle', def: true },
          ],
          summary: () => {
            if (get('bufferAuto', false) === true) {
              const sec = get('bufferStallSec', 5);
              const ok = STALL_TIMEOUTS.some(([v]) => v === sec) ? sec : 5;
              return `Auto (${ok}s)`;
            }
            return get('bufferButton', true) === true ? 'Reload button' : 'Off';
          },
        },
        {
          id: 'screenshot',
          title: 'Video Screenshot',
          desc: 'Captures a clean full-resolution frame from the video on watch pages.',
          rows: [
            { key: 'screenshotOn', label: 'Video Screenshot', sub: 'Capture the current video frame on watch pages.', type: 'toggle', def: false },
            { key: 'screenshotAction', label: 'Action', type: 'choice', def: 'download', options: SCREENSHOT_ACTIONS, disabled: () => get('screenshotOn', false) !== true },
            { key: 'screenshotFormat', label: 'Format', type: 'choice', def: 'png', options: SCREENSHOT_FORMATS, disabled: () => get('screenshotOn', false) !== true || get('screenshotAction', 'download') === 'copy' },
            { key: 'screenshotButton', label: 'Show screenshot button on player', type: 'toggle', def: true, disabled: () => get('screenshotOn', false) !== true },
            { key: 'screenshotHotkey', label: 'Shortcut (Shift+S)', sub: 'Press Shift+S on a video to capture a frame.', type: 'toggle', def: true, disabled: () => get('screenshotOn', false) !== true },
            { key: 'screenshotFilter', label: 'Include Video Filter', sub: 'Apply active Video Filter effects to the capture.', type: 'toggle', def: false, disabled: () => get('screenshotOn', false) !== true },
          ],
          summary: () => {
            if (get('screenshotOn', false) !== true) return 'Off';
            if (get('screenshotAction', 'download') === 'copy') return 'Copy to clipboard';
            const fmt = SCREENSHOT_FORMATS.find(([v]) => v === get('screenshotFormat', 'png'))?.[1] || 'PNG';
            return `Download (${fmt})`;
          },
        },
      ],
    },
    {
      id: 'playlistTools',
      def: true,
      title: 'YouTube: Playlist Tools',
      short: 'Playlist Tools',
      desc: 'Cleanup, search and export for Watch Later, Liked Videos and your playlists.',
      subsections: [
        {
          id: 'wl',
          title: 'Watch Later (WL)',
          desc: 'Tools on your Watch Later playlist.',
          rows: [
            { key: 'wlOn', label: 'Enable on Watch Later', type: 'toggle', def: true },
            {
              key: 'playlistClearMode',
              label: 'Default clear mode',
              type: 'choice',
              def: 'unavailable-only',
              options: [
                ['unavailable-only', 'Clear unavailable only'],
                ['skip-unavailable', 'Skip unavailable'],
                ['skip-deleted', 'Skip deleted'],
                ['skip-private', 'Skip private'],
                ['none', 'Delete all'],
              ],
            },
            { key: 'playlistWatchedThreshold', label: 'Counts as watched at', type: 'number', min: 10, max: 100, def: 80 },
            { key: 'playlistShowFilterBar', label: 'Show search & filter bar', type: 'toggle', def: true },
            { key: 'playlistShowDuration', label: 'Show total duration badge', type: 'toggle', def: true },
          ],
          summary: () => (get('wlOn', true) === true ? 'On' : 'Off'),
        },
        {
          id: 'normal',
          title: 'Normal Playlists',
          desc: 'Cleanup, search, export and import on your other playlists.',
          rows: [
            { key: 'normalOn', label: 'Enable on Normal Playlists', type: 'toggle', def: true },
            { key: 'playlistWatchedThreshold', label: 'Counts as watched at', type: 'number', min: 10, max: 100, def: 80 },
            {
              key: 'playlistExportScope',
              label: 'Default export scope',
              type: 'choice',
              def: 'unavailable-all',
              options: [
                ['unavailable-all', 'Unavailable: All'],
                ['unavailable-deleted', 'Unavailable: Deleted'],
                ['unavailable-private', 'Unavailable: Private'],
                ['available', 'Available'],
                ['all', 'All'],
              ],
            },
            {
              key: 'playlistExportFormat',
              label: 'Default export format',
              type: 'choice',
              def: 'md',
              options: [
                ['md', 'Markdown (.md)'],
                ['txt', 'Plain URLs (.txt)'],
              ],
            },
            { key: 'playlistResolveTitles', label: 'Resolve unavailable titles', type: 'toggle', def: false },
            { key: 'playlistImportSkipExisting', label: 'Skip existing on import', type: 'toggle', def: true },
          ],
          summary: () => (get('normalOn', true) === true ? 'On' : 'Off'),
        },
        {
          id: 'liked',
          title: 'Liked Videos (LL)',
          desc: 'Tools on your Liked Videos playlist.',
          rows: [
            { key: 'likedOn', label: 'Enable on Liked Videos', type: 'toggle', def: true },
            {
              key: 'likedClearMode',
              label: 'Default clear mode',
              type: 'choice',
              def: 'unavailable-only',
              options: [
                ['unavailable-only', 'Unlike unavailable only'],
                ['unavailable-deleted', 'Unlike deleted only'],
                ['unavailable-private', 'Unlike private only'],
                ['skip-unavailable', 'Skip unavailable'],
                ['skip-deleted', 'Skip deleted'],
                ['skip-private', 'Skip private'],
                ['none', 'Unlike all'],
              ],
            },
            { key: 'likedWatchedThreshold', label: 'Counts as watched at', type: 'number', min: 10, max: 100, def: 80 },
            {
              key: 'likedExportFormat',
              label: 'Default export format',
              type: 'choice',
              def: 'md',
              options: [
                ['md', 'Markdown (.md)'],
                ['txt', 'Plain URLs (.txt)'],
              ],
            },
            { key: 'likedResolveTitles', label: 'Resolve unavailable titles', type: 'toggle', def: false },
            { key: 'likedShowFilterBar', label: 'Show search & filter bar', type: 'toggle', def: true },
            { key: 'likedShowDuration', label: 'Show total duration badge', type: 'toggle', def: true },
          ],
          summary: () => (get('likedOn', true) === true ? 'On' : 'Off'),
        },
        {
          id: 'watch',
          title: 'Watch Page',
          desc: 'Shows how long the playlist is and how much is left in the watch-page playlist panel.',
          rows: [{ key: 'playlistLength', label: 'Show Playlist Length on /watch', type: 'toggle', def: true }],
          summary: () => (get('playlistLength', true) === true ? 'Length on' : 'Off'),
        },
      ],
    },
    {
      id: 'quiet',
      def: true,
      title: 'YouTube: Quiet Page',
      short: 'Quiet Page',
      desc: 'Turns off previews and prompts, and hides clutter in feeds, watch pages and the sidebar.',
      subsections: [
        {
          id: 'playback',
          title: 'Playback',
          desc: 'Thumbnail previews, end screens, ambient glow, and "Continue watching?" prompts.',
          rows: [
            { key: 'quietPreviews', label: 'Stop thumbnail previews', type: 'toggle', def: true },
            { key: 'quietEndScreen', label: 'Hide end screen', type: 'toggle', def: true },
            { key: 'quietInfoCards', label: 'Hide info cards', sub: 'The "i" button and pop-ups on the video.', type: 'toggle', def: false },
            { key: 'quietAmbient', label: 'Disable ambient mode', type: 'toggle', def: true },
            { key: 'answer', label: 'Dismiss paused prompt', type: 'choice', def: 'yes', options: PROMPTS },
          ],
          summary: () => {
            const t = ['quietPreviews', 'quietEndScreen', 'quietAmbient'].filter((k) => get(k, true) === true).length;
            const c = get('quietInfoCards', false) === true ? 1 : 0;
            const p = get('answer', 'yes') !== 'leave' ? 1 : 0;
            return `${t + c + p} of 5 on`;
          },
        },
        {
          id: 'feed',
          title: 'Feed & Cards',
          desc: 'Cards and shelves to hide from your feeds.',
          rows: [
            { key: 'quietMembersOnly', label: 'Hide Members-only & Premium', type: 'toggle', group: 'Cards & shelves', def: true },
            { key: 'quietFeatured', label: 'Hide YouTube featured', type: 'toggle', group: 'Cards & shelves', def: false },
            { key: 'quietPeopleMentioned', label: 'Hide People Mentioned', type: 'toggle', group: 'Cards & shelves', def: true },
            { key: 'quietShorts', label: 'Hide Shorts shelves', type: 'toggle', group: 'Cards & shelves', def: false },
            { key: 'quietTopLiveGames', label: 'Hide Top live games', type: 'toggle', group: 'Cards & shelves', def: false },
            { key: 'quietNews', label: 'Hide news shelves', type: 'toggle', group: 'Cards & shelves', def: false },
            { key: 'quietChips', label: 'Hide filter chips', type: 'toggle', group: 'Feed', def: false },
            { key: 'quietPosts', label: 'Hide community posts', type: 'toggle', group: 'Feed', def: false },
            { key: 'quietNudges', label: 'Hide feed nudges', type: 'toggle', group: 'Feed', def: false },
            { key: 'quietPromos', label: 'Hide promo banners', type: 'toggle', group: 'Feed', def: false },
          ],
          summary: () => {
            const sub = featureById('quiet').subsections[1];
            return `${sub.rows.filter((r) => get(r.key, r.def) === true).length} of ${sub.rows.length} on`;
          },
        },
        {
          id: 'watch',
          title: 'Watch Page',
          desc: 'Panels, action buttons, and description sections on watch pages.',
          rows: [
            { key: 'quietComments', label: 'Hide comments', type: 'toggle', group: 'Panels', def: false },
            { key: 'quietChat', label: 'Hide live chat', type: 'toggle', group: 'Panels', def: false },
            { key: 'quietRelated', label: 'Hide related videos', type: 'toggle', group: 'Panels', def: false },
            { key: 'quietMerch', label: 'Hide merch shelf', type: 'toggle', group: 'Panels', def: false },
            { key: 'quietTickets', label: 'Hide event tickets', type: 'toggle', group: 'Panels', def: false },
            { key: 'quietDonation', label: 'Hide donation shelves', type: 'toggle', group: 'Panels', def: false },
            { key: 'quietClarification', label: 'Hide info panels', type: 'toggle', group: 'Panels', def: false },
            { key: 'quietInfoPanels', label: 'Hide large info panels', type: 'toggle', group: 'Panels', def: false },
            { key: 'quietPlaylist', label: 'Hide playlist panel', type: 'toggle', group: 'Panels', def: false },
            { key: 'quietActionAsk', label: 'Hide Ask button', type: 'toggle', group: 'Action bar', def: false },
            { key: 'quietActionDownload', label: 'Hide Download button', type: 'toggle', group: 'Action bar', def: false },
            { key: 'quietActionShare', label: 'Hide Share button', type: 'toggle', group: 'Action bar', def: false },
            { key: 'quietActionClip', label: 'Hide Clip button', type: 'toggle', group: 'Action bar', def: false },
            { key: 'quietActionThanks', label: 'Hide Thanks button', type: 'toggle', group: 'Action bar', def: false },
            { key: 'quietActionSave', label: 'Hide Save button', type: 'toggle', group: 'Action bar', def: false },
            { key: 'quietActionReport', label: 'Hide Report button', type: 'toggle', group: 'Action bar', def: false },
            { key: 'quietActionMore', label: 'Hide More (...) button', type: 'toggle', group: 'Action bar', def: false, disabled: () => moduleOn('playback') && get('watchExpandActions', false) === true },
            { key: 'quietDescSummary', label: 'Hide AI summary', type: 'toggle', group: 'Description', def: false },
            { key: 'quietDescAsk', label: 'Hide Ask section', type: 'toggle', group: 'Description', def: false },
            { key: 'quietDescTranscript', label: 'Hide Transcript section', type: 'toggle', group: 'Description', def: false },
            { key: 'quietDescChannelCard', label: 'Hide channel & links card', type: 'toggle', group: 'Description', def: false },
            { key: 'quietDescVideoDetails', label: 'Hide Video details', type: 'toggle', group: 'Description', def: false },
            { key: 'quietDescMusic', label: 'Hide Music section', type: 'toggle', group: 'Description', def: false },
            { key: 'quietDescGame', label: 'Hide Game section', type: 'toggle', group: 'Description', def: false },
          ],
          summary: () => {
            const sub = featureById('quiet').subsections[2];
            const active = sub.rows.filter((r) => !(r.disabled && r.disabled()) && get(r.key, r.def) === true).length;
            return `${active} of ${sub.rows.length} on`;
          },
        },
        {
          id: 'shorts',
          title: 'Shorts',
          desc: 'Action bar and navigation buttons on Shorts.',
          rows: [
            { key: 'quietShortsLike', label: 'Hide Like button', type: 'toggle', group: 'Action bar', def: false },
            { key: 'quietShortsDislike', label: 'Hide Dislike button', type: 'toggle', group: 'Action bar', def: false },
            { key: 'quietShortsComment', label: 'Hide Comment button', type: 'toggle', group: 'Action bar', def: false },
            { key: 'quietShortsSave', label: 'Hide Save button', type: 'toggle', group: 'Action bar', def: false },
            { key: 'quietShortsShare', label: 'Hide Share button', type: 'toggle', group: 'Action bar', def: false },
            { key: 'quietShortsRemix', label: 'Hide Remix button', type: 'toggle', group: 'Action bar', def: false },
            { key: 'quietShortsSound', label: 'Hide Sound button', type: 'toggle', group: 'Action bar', def: false },
            {
              key: 'quietShortsInfo',
              label: 'Hide Info button',
              type: 'toggle',
              group: 'Action bar',
              def: false,
              disabled: () => !shortsInfoBtnAvailable(),
            },
            { key: 'quietShortsNav', label: 'Hide Up/Down navigation', type: 'toggle', group: 'Navigation', def: false },
          ],
          summary: () => {
            const sub = featureById('quiet').subsections[3];
            const active = sub.rows.filter((r) => !(r.disabled && r.disabled()) && get(r.key, r.def) === true).length;
            return `${active} of ${sub.rows.length} on`;
          },
        },
        {
          id: 'channel',
          title: 'Channel & Player',
          desc: 'Optional elements on channel pages and the player.',
          rows: [
            { key: 'quietChannelVideo', label: 'Hide channel featured video', type: 'toggle', group: 'Channel', def: false },
            { key: 'quietSuggested', label: 'Hide player suggestion bubble', type: 'toggle', group: 'Player', def: false },
            { key: 'quietMiniplayer', label: 'Hide miniplayer', type: 'toggle', group: 'Player', def: false },
            { key: 'quietResumeMini', label: 'Close "Continue watching" miniplayer', type: 'toggle', group: 'Player', def: false },
          ],
          summary: () => {
            const sub = featureById('quiet').subsections[4];
            return `${sub.rows.filter((r) => get(r.key, r.def) === true).length} of ${sub.rows.length} on`;
          },
        },
        {
          id: 'sidebar',
          title: 'Sidebar',
          desc: 'Sections of the left menu.',
          rows: [
            { key: 'quietShortsEntry', label: 'Hide Shorts entry', type: 'toggle', def: false },
            { key: 'quietSidebarYou', label: 'Hide You section', type: 'toggle', def: false },
            { key: 'quietSidebarSubscriptions', label: 'Hide Subscriptions section', type: 'toggle', def: false },
            { key: 'quietSidebarExplore', label: 'Hide Explore section', type: 'toggle', def: false },
            { key: 'quietSidebarMore', label: 'Hide More from YouTube', type: 'toggle', def: false },
            { key: 'quietSidebarFooter', label: 'Hide sidebar footer', type: 'toggle', def: false },
          ],
          summary: () => {
            const sub = featureById('quiet').subsections[5];
            return `${sub.rows.filter((r) => get(r.key, r.def) === true).length} of ${sub.rows.length} on`;
          },
        },
        {
          id: 'header',
          title: 'Header',
          desc: 'Elements in the top bar (logo, search controls, and right buttons).',
          rows: [
            { key: 'quietHeaderLogo', label: 'YouTube logo', sub: 'Show animated doodles, keep the static logo, or hide it.', type: 'choice', def: 'default', options: HEADER_LOGOS },
            { key: 'quietHeaderCountry', label: 'Hide country code', sub: 'Hides the country text next to the YouTube logo.', type: 'toggle', def: false, disabled: () => get('quietHeaderLogo', 'default') === 'hidden' },
            { key: 'quietHeaderSearchBtn', label: 'Hide search button', sub: 'Keeps only the search input field.', type: 'toggle', def: false },
            { key: 'quietHeaderVoice', label: 'Hide voice search (mic)', type: 'toggle', def: false },
            { key: 'quietHeaderCreate', label: 'Hide Create button', type: 'toggle', def: false },
            { key: 'quietHeaderNotifications', label: 'Hide notifications', type: 'toggle', def: false },
            { key: 'quietHeaderNotifBadge', label: 'Hide notification badge', sub: 'Hides the red unread count on the bell icon.', type: 'toggle', def: false, disabled: () => get('quietHeaderNotifications', false) === true },
          ],
          summary: () => {
            const sub = featureById('quiet').subsections[6];
            const active = sub.rows.filter((r) => !(r.disabled && r.disabled()) && (r.type === 'choice' ? get(r.key, r.def) !== r.def : get(r.key, r.def) === true)).length;
            return `${active} of ${sub.rows.length} on`;
          },
        },
      ],
    },
    {
      id: 'shorts',
      def: true,
      title: 'YouTube: Shorts Custom',
      short: 'Shorts Custom',
      desc: 'Open Shorts in the normal player, or change how the Shorts player looks and works.',
      subsections: [
        {
          id: 'shorts-watch',
          title: 'Open in Watch',
          desc: 'Play Shorts in the normal player, always or with one click.',
          rows: [
            { key: 'shortsToWatch', label: 'Open Shorts in Watch Page', type: 'toggle', def: false },
            { key: 'shortsWatchBtn', label: 'Quick "Open in Watch" button', type: 'toggle', def: true, disabled: () => get('shortsToWatch', false) === true },
          ],
          summary: () => (get('shortsToWatch', false) === true ? 'Auto-redirect' : (get('shortsWatchBtn', true) === true ? 'Quick button' : 'Off')),
        },
        {
          id: 'shorts-layout',
          title: 'Layout',
          desc: 'Choose how Shorts panels are arranged on desktop and where Next/Prev buttons sit.',
          disabled: () => get('shortsToWatch', false) === true,
          rows: [
            { key: 'shortsLayout', label: 'Shorts layout', type: 'choice', def: 'off', options: SHORTS_LAYOUTS },
            { key: 'shortsDescBtn', label: 'Show Description button in action bar', type: 'toggle', group: 'Player & action bar', def: false },
            { key: 'shortsCommentLabel', label: 'Replace comment count with "Comment"', type: 'toggle', group: 'Player & action bar', def: false },
            { key: 'shortsHideVideoMeta', label: 'Hide video info overlay', type: 'toggle', group: 'Player & action bar', def: false },
            { key: 'shortsNoAmbient', label: 'Disable ambient mode', type: 'toggle', group: 'Player & action bar', def: false },
            { key: 'shortsNavBesideVideo', label: 'Move Next/Prev buttons beside video', type: 'toggle', group: 'Player & action bar', def: false },
          ],
          summary: () => {
            if (get('shortsToWatch', false) === true) return 'Redirected';
            const l = get('shortsLayout', 'off');
            if (l === 'comments') return 'Video + Comments';
            if (l === 'description') return 'Video + Desc';
            if (l === 'video') return 'Video only';
            if (get('shortsNavBesideVideo', false) === true) return 'Nav beside';
            return 'Leave as-is';
          },
        },
        {
          id: 'shorts-controls',
          title: 'Player Bar & Overlay',
          desc: 'What the Shorts player shows, and where.',
          disabled: () => get('shortsToWatch', false) === true,
          rows: [
            { key: 'shortsTimestamp', label: 'Show timestamp (current / duration)', type: 'toggle', group: 'Visible elements', def: true },
            { key: 'shortsSpeedBadge', label: 'Show speed badge', type: 'toggle', group: 'Visible elements', def: true },
            { key: 'shortsLoopBtn', label: 'Show loop button', type: 'toggle', group: 'Visible elements', def: true },
            { key: 'shortsControlsStyle', label: 'Controls style', type: 'choice', group: 'Style & position', def: 'floating', options: SHORTS_CONTROLS_STYLES },
            { key: 'shortsProgressPos', label: 'Progress bar position', type: 'choice', group: 'Style & position', def: 'bottom', options: SHORTS_PROGRESS_POS, disabled: () => get('shortsControlsStyle', 'floating') === 'watch-bar' },
            { key: 'shortsOverlayPos', label: 'Overlay pill position', type: 'choice', group: 'Style & position', def: 'top-right', options: SHORTS_OVERLAY_POS, disabled: () => get('shortsControlsStyle', 'floating') === 'watch-bar' || (get('shortsTimestamp', true) !== true && get('shortsSpeedBadge', true) !== true && get('shortsLoopBtn', true) !== true) },
          ],
          summary: () => {
            if (get('shortsToWatch', false) === true) return 'Redirected';
            if (get('shortsControlsStyle', 'floating') === 'watch-bar') return 'Watch bar';
            const t = get('shortsTimestamp', true) === true;
            const s = get('shortsSpeedBadge', true) === true;
            const l = get('shortsLoopBtn', true) === true;
            if (t && s && l) return 'All 3';
            if (t && s) return 'Time + Speed';
            if (t && l) return 'Time + Loop';
            if (s && l) return 'Speed + Loop';
            if (t) return 'Time only';
            if (s) return 'Speed only';
            if (l) return 'Loop only';
            return 'Minimal';
          },
        },
        {
          id: 'shorts-playback',
          title: 'Playback & Hotkeys',
          desc: 'Looping, auto-advance, speed and keyboard shortcuts for Shorts.',
          disabled: () => get('shortsToWatch', false) === true,
          rows: [
            { key: 'shortsLoop', label: 'Loop Short', type: 'toggle', group: 'Loop & auto-advance', def: true },
            { key: 'shortsAutoAdvance', label: 'Auto-advance to next Short', type: 'toggle', group: 'Loop & auto-advance', def: false },
            { key: 'shortsAutoAdvanceDelay', label: 'Auto-advance delay', type: 'choice', group: 'Loop & auto-advance', def: 3, options: SHORTS_ADVANCE_DELAYS, disabled: () => get('shortsAutoAdvance', false) !== true },
            { key: 'shortsPauseAdvanceComments', label: 'Pause while comments open', type: 'toggle', group: 'Loop & auto-advance', def: true, disabled: () => get('shortsAutoAdvance', false) !== true },
            { key: 'shortsSpeed', label: 'Default Shorts speed', type: 'choice', group: 'Speed & seek', def: 1, options: SHORTS_SPEEDS },
            { key: 'shortsSpeedHotkeys', label: 'Speed hotkeys', sub: '< and > change the speed.', type: 'toggle', group: 'Speed & seek', def: true },
            { key: 'shortsSeekHotkeys', label: 'Seek hotkeys', sub: 'Left/Right arrows and 0-9.', type: 'toggle', group: 'Speed & seek', def: true },
            { key: 'shortsSeekStep', label: 'Arrow key seek step', type: 'choice', group: 'Speed & seek', def: 5, options: SHORTS_SEEK_STEPS, disabled: () => get('shortsSeekHotkeys', true) !== true },
          ],
          summary: () => {
            if (get('shortsToWatch', false) === true) return 'Redirected';
            const sp = `${get('shortsSpeed', 1)}x`;
            if (get('shortsLoop', true) === true) return `Loop, ${sp}`;
            if (get('shortsAutoAdvance', false) === true) return `Auto-next (${get('shortsAutoAdvanceDelay', 3)}s), ${sp}`;
            if (get('shortsSpeed', 1) === 1 && get('shortsSeekHotkeys', true) === true) {
              return `Stop at end, Seek (${get('shortsSeekStep', 5)}s)`;
            }
            return `Stop at end, ${sp}`;
          },
        },
      ],
    },
    {
      id: 'videoFilter',
      def: true,
      title: 'YouTube: Video Filter',
      short: 'Video Filter',
      desc: 'Adjust the picture for every video or just one.',
      // Shown on the module page above the subsections
      pageRows: [
        { key: 'vfHeight', label: 'Filter panel height', sub: () => VF_HEIGHT_NOTES[read(rowOf('vfHeight'))], type: 'choice', def: 'short', options: VF_HEIGHTS },
      ],
      subsections: [
        {
          id: 'vf-global',
          title: 'Global Default',
          desc: 'Applies to every watch page unless that video has a saved override.',
          rows: [],
          summary: () => vfPresetMatch(vfReadGlobal())?.label || 'Custom',
        },
        {
          id: 'vf-shorts',
          title: 'Shorts Default',
          desc: 'Applies to every Short. Videos keep their own filter.',
          rows: [{ key: 'vfShorts', label: 'Use filter in Shorts', sub: 'Adds a Filter button to Shorts.', type: 'toggle', def: false }],
          summary: () => {
            if (!read(rowOf('vfShorts'))) return 'Off';
            const own = vfReadShortsOwn();
            return own ? vfPresetMatch(own)?.label || 'Custom' : 'Use Global Default';
          },
        },
        {
          id: 'vf-presets',
          title: 'Presets',
          desc: 'Looks you can pick on any video. A filter saved for one video stays in Saved Videos.',
          rows: [],
          summary: () => {
            const mine = vfReadPresets().length;
            return mine ? `${VF_PRESETS.length} built-in, ${mine} yours` : `${VF_PRESETS.length} built-in`;
          },
        },
        {
          id: 'vf-videos',
          title: 'Saved Videos',
          desc: 'Videos with their own filter. Up to 255.',
          rows: [],
          summary: () => `${Object.keys(vfReadVideos()).length}/${VF_LIMIT}`,
        },
        {
          id: 'vf-backup',
          title: 'Backup',
          desc: 'Save your filters to a file, or add filters from one.',
          rows: [],
          summary: () => 'File or JSON',
        },
      ],
    },
  ];
  // A row without a key only opens a page and is not a setting
  for (const f of FEATURES) f.rows = [...(f.pageRows || []), ...f.subsections.flatMap((s) => s.rows.filter((r) => r.key))];

  const featureById = (id) => FEATURES.find((f) => f.id === id);
  const rowOf = (key) => {
    for (const feature of FEATURES) {
      for (const row of feature.rows) if (row.key === key) return row;
    }
    return null;
  };

  // Maps legacy per-feature checks onto the 6 consolidated modules + sub-toggles
  const moduleOn = (id) => {
    const feature = featureById(id);
    return get(`${id}On`, feature ? feature.def : true) === true;
  };
  const featureOn = (id) => {
    if (id === 'general' || id === 'playback' || id === 'quiet') return moduleOn(id);
    if (id === 'grid') return moduleOn('general') && get('gridOn', true) === true;
    if (id === 'shortsGrid') return moduleOn('general') && get('shortsGridOn', true) === true;
    if (id === 'shorts') return moduleOn('shorts');
    if (id === 'shortsToWatch') return moduleOn('shorts') && get('shortsToWatch', false) === true;
    if (id === 'share') return moduleOn('general') && get('cleanShare', true) === true;
    if (id === 'resolution' || id === 'autoplay') return moduleOn('playback');
    if (id === 'expand') return moduleOn('playback') && get('expandDesc', true) === true;
    if (id === 'bookmarks') return moduleOn('playback') && get('bookmarksOn', false) === true;
    if (id === 'playlistTools') {
      if (!moduleOn('playlistTools')) return false;
      const list = new URLSearchParams(location.search).get('list') || '';
      return list === 'WL' ? get('wlOn', true) === true : get('normalOn', true) === true;
    }
    if (id === 'likedTools') return moduleOn('playlistTools') && get('likedOn', true) === true;
    if (id === 'playlist') return moduleOn('playlistTools') && get('playlistLength', true) === true;
    if (id === 'paused') return moduleOn('quiet');
    if (id === 'members') return moduleOn('quiet') && get('quietMembersOnly', true) === true;
    if (id === 'featured') return moduleOn('quiet') && get('quietFeatured', false) === true;
    if (id === 'people') return moduleOn('quiet') && get('quietPeopleMentioned', true) === true;
    return moduleOn(id);
  };
  const shortsInfoBtnAvailable = () =>
    moduleOn('shorts') && get('shortsToWatch', false) !== true && get('shortsDescBtn', false) === true;

  function read(row) {
    const v = get(row.key, row.def);
    if (row.type === 'toggle') return v === true;
    if (row.type === 'list') return v && typeof v === 'object' && !Array.isArray(v) ? v : row.def;
    if (row.type === 'number') return Number.isInteger(v) && v >= row.min && v <= row.max ? v : row.def;
    const norm = row.migrate ? row.migrate(v) : v;
    return row.options.some(([value]) => value === norm) ? norm : row.def;
  }

  function markCountLabel() {
    const id = videoIdFromUrl();
    const count = id ? marksFor(id).length : 0;
    return count ? `${count} mark${count === 1 ? '' : 's'}` : 'None';
  }

  const CSS = `
#ytc-panel,#ytc-panel *{box-sizing:border-box}
#ytc-backdrop{position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.68);overscroll-behavior:contain}
#ytc-panel{width:clamp(320px,88vw,420px);height:calc(100vh - 24px);height:min(76dvh,560px);overflow:auto;overscroll-behavior:contain;padding:0 0 10px;border-radius:14px;background:var(--yt-spec-base-background,#fff);color:var(--yt-spec-text-primary,#0f0f0f);box-shadow:0 16px 40px rgba(0,0,0,.45);font-family:Roboto,Arial,sans-serif;font-size:14px;scroll-padding-top:63px}
#ytc-panel:focus{outline:none}
#ytc-panel .ytc-header{position:sticky;top:0;z-index:2;display:grid;grid-template-columns:44px 1fr 44px;align-items:center;gap:4px;padding:6px 8px;background:var(--yt-spec-base-background,#fff);border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.3))}
#ytc-panel .ytc-title-wrap{min-width:0;text-align:center}
#ytc-panel .ytc-crumb{display:block;font-size:11px;line-height:1.25;color:var(--yt-spec-text-secondary,#606060);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytc-panel .ytc-spacer{width:44px;height:44px}
#ytc-panel h2{margin:0;padding:0;font-size:15px;font-weight:600;line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytc-panel .ytc-group.is-disabled,#ytc-panel button.is-disabled{opacity:.42;pointer-events:none;user-select:none}
#ytc-panel .ytc-reset-armed{color:#e05a52;font-weight:500}
html:not([dark]) #ytc-panel .ytc-reset-armed{color:#cc3329}
#ytc-panel .ytc-reset{width:auto;margin:2px 8px;padding:0 16px 0 12px;border-radius:22px;color:#e05a52;font-weight:500}
html:not([dark]) #ytc-panel .ytc-reset{color:#cc3329}
#ytc-panel .ytc-reset:hover,#ytc-panel>button.ytc-reset:hover:not(:disabled){background:rgba(224,90,82,.14);box-shadow:none}
#ytc-panel .ytc-reset.ytc-reset-armed{background:rgba(224,90,82,.14)}
#ytc-panel .ytc-reset.ytc-reset-armed:hover{background:rgba(224,90,82,.22)}
#ytc-panel .ytc-reset svg{width:18px;height:18px;flex:0 0 auto;fill:none!important;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
#ytc-panel .ytc-reset.ytc-reset-armed{color:#e05a52;font-weight:600}
#ytc-panel .ytc-close,#ytc-panel .ytc-back{width:44px;height:44px;min-height:44px;justify-content:center;padding:0;border-radius:50%;font-size:18px;line-height:1}
#ytc-panel .ytc-close{font-size:22px}
#ytc-panel .ytc-desc{margin:12px 0 0;padding:0 20px;font-size:13px;line-height:1.5;color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel hr{margin:14px 20px 16px;border:0;border-top:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.3))}
#ytc-panel .ytc-section{display:block;margin:0;padding:8px 20px 2px;font-size:12px;font-weight:500;color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel button{display:flex;align-items:center;gap:10px;width:100%;min-height:44px;padding:0 20px;border:0;background:none;color:inherit;font:inherit;font-size:14px;line-height:1.4;text-align:left;cursor:pointer}
/* A neutral grey shows on light and dark; the site's own hover token is close to invisible on dark */
#ytc-panel{--ytc-hover:rgba(128,128,128,.26)}
#ytc-panel button:hover,#ytc-panel .ytc-ctl:hover{background:var(--ytc-hover)}
#ytc-panel :is(.ytc-ctl,.ytc-group>button):hover,#ytc-panel>button:hover:not(:disabled){box-shadow:inset 3px 0 0 var(--yt-spec-call-to-action,#065fd4)}
#ytc-panel .ytc-vf-srow{border-radius:8px}
#ytc-panel .ytc-vf-srow:hover{background:var(--ytc-hover);box-shadow:0 0 0 4px var(--ytc-hover)}
#ytc-panel .ytc-vf-sname:hover{background:none}
#ytc-panel select:hover{border-color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel button:active{background:rgba(128,128,128,.38)}
#ytc-panel button:disabled{opacity:.45;cursor:not-allowed}
#ytc-panel button:disabled:hover{background:none;box-shadow:none}
#ytc-panel button:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#065fd4);outline-offset:-2px}
#ytc-panel .ytc-value{margin-left:auto;font-size:13px;color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel .ytc-chevron{padding-left:10px;font-size:18px;line-height:1;color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel textarea{display:block;width:calc(100% - 40px);height:140px;margin:0 20px 10px;padding:8px 10px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.3));border-radius:8px;background:var(--yt-spec-badge-chip-background,rgba(0,0,0,.05));color:inherit;font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;resize:vertical}
#ytc-panel .ytc-status{min-height:calc(1.4em + 20px);margin:0;padding:8px 20px 12px;font-size:12px;line-height:1.4;color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel .ytc-info{display:flex;gap:10px;align-items:baseline;padding:6px 20px;font-size:13px;line-height:1.4}
#ytc-panel .ytc-label{display:block;padding:0 20px 6px;font-size:12px;line-height:1.4;color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel .ytc-switch{position:relative;flex:0 0 34px;width:34px;height:20px;margin-left:auto;border-radius:10px;background:var(--yt-spec-10-percent-layer,rgba(128,128,128,.45));transition:background .15s}
#ytc-panel .ytc-switch::after{content:'';position:absolute;top:3px;left:3px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.3);transition:transform .15s}
#ytc-panel button[aria-pressed="true"] .ytc-switch{background:var(--yt-spec-call-to-action,#065fd4)}
#ytc-panel button[aria-pressed="true"] .ytc-switch::after{transform:translateX(14px)}
#ytc-panel :is(.is-disabled[aria-pressed="true"],.is-disabled [aria-pressed="true"]) .ytc-switch{background:rgba(128,128,128,.45)}
#ytc-panel .ytc-row{display:flex;align-items:center;padding-right:6px}
#ytc-panel .ytc-row .ytc-main{flex:1;min-width:0;padding-right:4px}
#ytc-panel .ytc-row .ytc-time{flex:0 0 60px;font-variant-numeric:tabular-nums;color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel .ytc-row .ytc-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#ytc-panel .ytc-icon{flex:0 0 44px;width:44px;height:44px;min-height:44px;padding:0;justify-content:center;border-radius:50%;font-size:18px;color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel .ytc-armed .ytc-name{font-weight:600;color:var(--yt-spec-text-primary,#0f0f0f)}
#ytc-panel svg{display:block;width:1em;height:1em;fill:currentColor}
#ytc-panel input{display:block;width:calc(100% - 40px);min-height:44px;margin:0 20px 8px;padding:0 12px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.45));border-radius:8px;background:var(--yt-spec-badge-chip-background,rgba(0,0,0,.05));color:inherit;font:inherit;font-size:14px}
#ytc-panel input:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#065fd4);outline-offset:-2px}
#ytc-panel .ytc-empty{margin:0;padding:10px 20px 16px;font-size:13px;line-height:1.5;color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel .ytc-error{margin:0;padding:0 20px 8px;font-size:12px;line-height:1.4;color:#c00}
#ytc-panel .ytc-vf-box{padding:8px 20px 12px;display:flex;flex-direction:column;gap:10px}
#ytc-panel .ytc-vf-mode-row{display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:14px}
#ytc-panel .ytc-vf-select,#ytc-panel .ytc-vf-search{height:36px;min-height:36px;margin:0;padding:4px 10px;border-radius:8px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.32));background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.08));color:inherit;font:inherit;font-size:13px}
#ytc-panel .ytc-vf-srow{display:grid;grid-template-columns:84px 1fr 52px 24px;align-items:center;gap:6px}
#ytc-panel .ytc-vf-srow.is-muted .ytc-vf-sname{opacity:.48;text-decoration:line-through}
#ytc-panel .ytc-vf-srow.is-muted input[type="range"],#ytc-panel .ytc-vf-srow.is-muted .ytc-vf-sval{opacity:.42}
#ytc-panel .ytc-vf-sname{width:auto;min-height:24px;padding:0;font-size:13px;cursor:pointer;user-select:none}
#ytc-panel .ytc-vf-srow input[type="range"]{-webkit-appearance:none;appearance:none;width:100%;height:24px;min-height:24px;margin:0;padding:0;border:0;background:linear-gradient(var(--ytc-tick),var(--ytc-tick)) no-repeat var(--ytc-mark,-9px) 50%/2px 10px;cursor:pointer;--ytc-tick:rgba(128,128,128,.9);--ytc-fill:var(--yt-spec-call-to-action,#065fd4);--ytc-rest:var(--yt-spec-10-percent-layer,rgba(128,128,128,.3));--ytc-track:linear-gradient(to right,var(--ytc-rest) var(--ytc-from),var(--ytc-fill) var(--ytc-from),var(--ytc-fill) var(--ytc-to),var(--ytc-rest) var(--ytc-to))}
/* A 4px track filled from the default to the value, a mark at the default (all set by vfPaintSlider) and a 12px thumb */
#ytc-panel .ytc-vf-srow input[type="range"]::-webkit-slider-runnable-track{height:4px;border-radius:2px;background:var(--ytc-track)}
#ytc-panel .ytc-vf-srow input[type="range"]::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:12px;height:12px;margin-top:-4px;border:0;border-radius:50%;background:var(--ytc-fill);transition:box-shadow .15s}
#ytc-panel .ytc-vf-srow input[type="range"]::-moz-range-track{height:4px;border-radius:2px;background:var(--ytc-track)}
#ytc-panel .ytc-vf-srow input[type="range"]::-moz-range-progress{background:none}
#ytc-panel .ytc-vf-srow input[type="range"]::-moz-range-thumb{width:12px;height:12px;border:0;border-radius:50%;background:var(--ytc-fill);transition:box-shadow .15s}
#ytc-panel .ytc-vf-srow input[type="range"]:hover::-webkit-slider-thumb{box-shadow:0 0 0 4px rgba(62,166,255,.18)}
#ytc-panel .ytc-vf-srow input[type="range"]:hover::-moz-range-thumb{box-shadow:0 0 0 4px rgba(62,166,255,.18)}
#ytc-panel .ytc-vf-srow input[type="range"]:focus-visible{outline:0}
#ytc-panel .ytc-vf-srow input[type="range"]:focus-visible::-webkit-slider-thumb{box-shadow:0 0 0 4px rgba(62,166,255,.4)}
#ytc-panel .ytc-vf-srow input[type="range"]:focus-visible::-moz-range-thumb{box-shadow:0 0 0 4px rgba(62,166,255,.4)}
@media (prefers-reduced-motion:reduce){#ytc-panel .ytc-vf-srow input[type="range"]::-webkit-slider-thumb{transition:none}}
#ytc-panel .ytc-vf-sval{width:auto;min-height:24px;padding:0 6px;justify-content:center;border-radius:999px;background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.12));font-size:12px;color:var(--yt-spec-text-primary,#0f0f0f);font-variant-numeric:tabular-nums;cursor:text}
/* At its default: grey, and the value without its chip. Off keeps its own look above */
#ytc-panel .ytc-vf-srow.is-default:not(.is-muted) :is(.ytc-vf-sname,.ytc-vf-sval){color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel .ytc-vf-srow.is-default .ytc-vf-sval:not(:hover){background:none}
#ytc-panel .ytc-vf-srow.is-default input[type="range"]{--ytc-fill:#8a8a8a}
#ytc-panel .ytc-vf-snum{width:52px;min-height:24px;margin:0;padding:2px 4px;border-radius:4px;border:1px solid var(--yt-spec-call-to-action,#3ea6ff);background:var(--yt-spec-base-background,#181818);color:inherit;font:inherit;font-size:12px;text-align:right;font-variant-numeric:tabular-nums}
#ytc-panel .ytc-vf-srst{width:24px;min-height:24px;padding:0;justify-content:center;border-radius:50%;font-size:13px;color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel .ytc-vf-srst:disabled{opacity:.25;cursor:default}
#ytc-panel .ytc-vf-vbar{display:flex;gap:8px;padding:8px 20px 6px}
#ytc-panel .ytc-vf-vbar .ytc-vf-search{flex:1 1 auto;min-width:0;width:auto}
#ytc-panel .ytc-vf-vbar .ytc-vf-select{flex:0 0 136px;width:136px}
#ytc-panel .ytc-vf-vitem{display:flex;align-items:center;gap:8px;padding:8px 20px;border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.14))}
#ytc-panel .ytc-vf-vinfo{flex:1 1 auto;min-width:0}
#ytc-panel .ytc-vf-vtitle{font-size:13px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytc-panel .ytc-vf-vmeta{font-size:11.5px;color:var(--yt-spec-text-secondary,#606060);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytc-panel .ytc-vf-prow>span:first-child{flex:0 1 auto;max-width:50%;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytc-panel .ytc-vf-prow .ytc-value{flex:1 1 0;min-width:0;margin-left:0;padding-left:16px;text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytc-panel .ytc-vf-phead{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:40px;padding:8px 20px 2px;font-size:12px;font-weight:500;color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel .ytc-vf-phead .ytc-pill.ytc-pill{min-height:32px}
#ytc-panel .ytc-vf-pbox{padding-bottom:4px}
#ytc-panel .ytc-vf-pbox .ytc-vf-pinput{display:block;flex:0 1 232px;width:auto;min-width:0;min-height:36px;margin:0;padding:0 12px;border-radius:8px;font-size:14px}
#ytc-panel .ytc-vf-pbox .ytc-vf-pinput:disabled{opacity:.6}
#ytc-panel .ytc-vf-srow.is-locked:hover{background:none;box-shadow:none}
#ytc-panel .ytc-vf-srow.is-locked input[type="range"]{cursor:default;--ytc-fill:#8a8a8a}
#ytc-panel .ytc-vf-srow.is-locked :is(.ytc-vf-sname,.ytc-vf-sval):disabled{opacity:1;cursor:default}
#ytc-panel .ytc-vf-srow.is-locked .ytc-vf-srst{visibility:hidden}
#ytc-panel .ytc-vf-pacts{align-items:center;padding-top:10px}
#ytc-panel .ytc-vf-pnote{flex:1 1 auto;min-width:0;max-height:32px;overflow:hidden;font-size:12px;line-height:16px;text-align:right;color:#e05a52}
html:not([dark]) #ytc-panel .ytc-vf-pnote{color:#cc3329}
#ytc-panel .ytc-vf-pnote.is-ok{color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel .ytc-pill.ytc-vf-pdel{margin-left:-10px;padding:0 10px;border-color:transparent;color:#e05a52}
html:not([dark]) #ytc-panel .ytc-pill.ytc-vf-pdel{color:#cc3329}
#ytc-panel .ytc-pill.ytc-vf-pdel.is-armed{background:rgba(224,90,82,.14);font-weight:600}
#ytc-panel .ytc-vf-vrm{width:auto;min-height:44px;margin:-7px 0;padding:0 10px;border-radius:8px;font-size:12px;color:#e05a52}
html:not([dark]) #ytc-panel .ytc-vf-vrm{color:#cc3329}
#ytc-panel .ytc-bk-card+.ytc-status{min-height:calc(1.4em + 4px);padding-top:0;padding-bottom:4px}
#ytc-panel .ytc-bk-card{margin:10px 16px;padding:12px 14px;border-radius:12px;background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.08));border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.18));display:flex;flex-direction:column;gap:10px}
#ytc-panel .ytc-bk-title{margin:0;font-size:13.5px;font-weight:600}
#ytc-panel .ytc-bk-warn{margin:10px 16px 2px;padding:10px 12px;border-radius:8px;border-left:3px solid #f9ab00;background:rgba(249,171,0,.12);font-size:12.5px;line-height:1.45}
#ytc-panel .ytc-bk-field{display:flex;flex-direction:column;gap:4px}
#ytc-panel .ytc-bk-field>span{font-size:12px;color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel .ytc-bk-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
#ytc-panel .ytc-bk-link{width:auto;min-height:28px;padding:0 8px;border-radius:6px;font-size:12px;color:var(--yt-spec-call-to-action,#3ea6ff)}
#ytc-panel button[hidden]{display:none}
#ytc-panel .ytc-bk-list{display:flex;flex-direction:column;gap:4px}
#ytc-panel .ytc-bk-item:hover{border-color:var(--yt-spec-call-to-action,#065fd4)}
#ytc-panel .ytc-bk-item{border-radius:8px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.16));background:var(--yt-spec-base-background,rgba(0,0,0,.12))}
#ytc-panel .ytc-bk-irow{display:flex;align-items:center;gap:8px;min-height:44px;padding:6px 10px;box-sizing:border-box}
#ytc-panel .ytc-bk-ilabel{flex:1 1 auto;min-width:0;display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer}
#ytc-panel input[type="checkbox"].ytc-bk-cb{display:inline-block;flex:0 0 auto;width:16px;height:16px;min-height:16px;margin:0;padding:0;accent-color:var(--yt-spec-call-to-action,#3ea6ff);cursor:pointer}
#ytc-panel .ytc-bk-cnt{margin-left:auto;font-size:12px;color:var(--yt-spec-text-secondary,#606060);font-variant-numeric:tabular-nums}
#ytc-panel .ytc-bk-exp{width:28px;min-height:28px;padding:0;justify-content:center;border-radius:6px;font-size:18px;color:var(--yt-spec-text-secondary,#606060);transition:transform .15s}
#ytc-panel .ytc-bk-exp[aria-expanded="true"]{transform:rotate(90deg)}
#ytc-panel .ytc-bk-det{padding:6px 12px 8px 34px;border-top:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.12));font-size:12px;line-height:1.45;color:var(--yt-spec-text-secondary,#606060);word-break:break-word}
#ytc-panel .ytc-bk-det[hidden]{display:none}
#ytc-panel .ytc-bk-sub{margin:6px 2px 0;font-size:12px;font-weight:500;color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel .ytc-bk-item.is-off .ytc-bk-ilabel{opacity:.55;cursor:not-allowed}
#ytc-panel input[type="checkbox"].ytc-bk-cb:disabled{cursor:not-allowed}
#ytc-panel .ytc-bk-head .ytc-bk-link{flex:0 0 auto;min-width:7.5em;justify-content:flex-end;white-space:nowrap}
#ytc-panel .ytc-bk-det > div + div{margin-top:2px}
#ytc-panel .ytc-bk-dsub{display:block;margin-top:4px;font-weight:500;color:var(--yt-spec-text-primary,#0f0f0f)}
#ytc-panel .ytc-bk-note{margin:0;padding:0 10px 8px 34px;font-size:12px;line-height:1.4;color:var(--yt-spec-text-primary,#0f0f0f)}
#ytc-panel .ytc-bk-irow>.ytc-bk-hint{flex:1 1 auto;min-width:0}
#ytc-panel .ytc-bk-item.is-off:hover{border-color:var(--yt-spec-10-percent-layer,rgba(128,128,128,.16))}
#ytc-panel .ytc-vf-bk .ytc-bk-ilabel>span{flex:0 1 auto;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytc-panel .ytc-bk-actions{display:flex;gap:8px}
#ytc-panel .ytc-bk-btn{flex:1 1 0;min-height:38px;padding:0 14px;border-radius:20px;justify-content:center;font-size:13px;font-weight:500;background:var(--yt-spec-10-percent-layer,rgba(128,128,128,.18))}
#ytc-panel .ytc-bk-btn.is-primary{background:var(--yt-spec-call-to-action,#3ea6ff);color:#0f0f0f}
#ytc-panel .ytc-bk-btn:hover:not(:disabled,.is-primary){background:rgba(128,128,128,.42)}
#ytc-panel .ytc-bk-btn.is-primary:hover:not(:disabled){filter:brightness(1.15)}
#ytc-panel .ytc-bk-src{display:flex;align-items:center;gap:8px}
#ytc-panel .ytc-bk-file-name{flex:1 1 auto;min-width:0;font-size:12px;color:var(--yt-spec-text-secondary,#606060);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytc-panel .ytc-bk-ta{width:100%;height:110px;margin:0;padding:8px 10px;box-sizing:border-box}
#ytc-panel .ytc-bk-ta:disabled{opacity:.45;cursor:not-allowed}
#ytc-panel .ytc-bk-hint{margin:0;font-size:12px;color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel.ytc-foot-mode{display:flex;flex-direction:column}
#ytc-panel.ytc-foot-mode>*{flex-shrink:0}
#ytc-panel.ytc-foot-mode{padding-bottom:0}
#ytc-panel .ytc-foot{margin-top:auto;position:sticky;bottom:0;z-index:1;background:var(--yt-spec-base-background,#fff);border-top:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.2))}
/* Even space above and below the label and button, so both sit in the middle of the bar */
#ytc-panel .ytc-ctl.ytc-foot{padding:12px 20px}
#ytc-panel .ytc-foot-armed{color:#e05a52;font-weight:600}
html:not([dark]) #ytc-panel .ytc-foot-armed{color:#cc3329}
/* The footer action bar never lights up or shows the accent edge; only its button reacts to hover */
#ytc-panel .ytc-ctl.ytc-foot:hover{background:var(--yt-spec-base-background,#fff);box-shadow:none}
#ytc-panel .ytc-pill{width:auto;flex:0 0 auto;min-height:36px;padding:0 14px 0 12px;gap:6px;border-radius:18px;justify-content:center;font-size:13px;font-weight:500;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.3));background:none}
#ytc-panel .ytc-pill svg{width:18px;height:18px;flex:0 0 auto;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
#ytc-panel .ytc-pill.is-primary,#ytc-panel .ytc-pill.is-primary:hover{border-color:transparent;background:var(--yt-spec-call-to-action,#3ea6ff);color:#0f0f0f}
html:not([dark]) #ytc-panel .ytc-pill.is-primary{color:#fff}
#ytc-panel .ytc-pill.is-danger,#ytc-panel .ytc-pill.is-danger:hover{border-color:transparent;background:#cc3329;color:#fff}
#ytc-panel .ytc-pill:is(.is-primary,.is-danger):hover:not(:disabled){filter:brightness(1.1)}
#ytc-panel .ytc-tabs-wrap{padding:12px 16px 4px}
#ytc-panel .ytc-acts{display:flex;justify-content:flex-end;gap:8px;padding:2px 20px 10px}
#ytc-panel input[hidden]{display:none}
#ytc-panel .ytc-bk-err{margin:0;font-size:12px;color:#ff8a80}
html:not([dark]) #ytc-panel .ytc-bk-err{color:#b3261e}
#ytc-panel.ytc-bm-mode{position:relative;display:flex;flex-direction:column;overflow:hidden;padding:0}
#ytc-panel.ytc-bm-mode .ytc-header{position:static;flex:0 0 auto}
#ytc-panel .ytc-bm-tabs{flex:0 0 auto;display:grid;grid-template-columns:1fr 1fr;gap:4px;padding:6px 12px;border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.25))}
#ytc-panel .ytc-bm-tab{min-height:32px;padding:0 10px;border-radius:8px;justify-content:center;gap:5px;font-size:12.5px;font-weight:500;color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel .ytc-bm-tab[aria-selected="true"]{background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.14));color:var(--yt-spec-text-primary,inherit);font-weight:600;box-shadow:inset 0 0 0 1px var(--yt-spec-10-percent-layer,rgba(128,128,128,.25))}
#ytc-panel .ytc-bm-tcnt{min-width:18px;padding:0 6px;border-radius:9px;font-size:12px;line-height:18px;text-align:center;font-variant-numeric:tabular-nums;background:var(--yt-spec-10-percent-layer,rgba(128,128,128,.2));color:var(--yt-spec-text-primary,#0f0f0f)}
#ytc-panel .ytc-bm-ctx{flex:0 0 auto;display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.25))}
#ytc-panel .ytc-bm-back{width:auto;min-height:30px;padding:0 8px 0 6px;border-radius:7px;background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.12));font-size:12.5px;font-weight:500;gap:3px;flex:0 0 auto}
#ytc-panel .ytc-bm-dot{width:7px;height:7px;border-radius:50%;background:#2ba640;flex:0 0 auto}
#ytc-panel .ytc-bm-ctitle{flex:1 1 auto;min-width:0;font-size:13px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytc-panel .ytc-bm-cta{flex:0 0 auto;width:auto;min-height:30px;padding:0 11px;border-radius:999px;background:var(--yt-spec-call-to-action,#3ea6ff);color:#0f0f0f;font-size:12px;font-weight:600;text-decoration:none;display:inline-flex;align-items:center;gap:4px;font-variant-numeric:tabular-nums;cursor:pointer}
#ytc-panel .ytc-bm-cta:hover{filter:brightness(1.06)}
#ytc-panel .ytc-bm-cta:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#065fd4);outline-offset:2px}
#ytc-panel .ytc-bm-cta.is-subtle{background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.12));color:var(--yt-spec-call-to-action,#3ea6ff)}
#ytc-panel .ytc-bm-filter{flex:0 0 auto;display:flex;align-items:center;gap:6px;padding:8px 12px 6px}
#ytc-panel .ytc-bm-swrap{position:relative;flex:1 1 auto;min-width:0;display:flex;align-items:center}
#ytc-panel .ytc-bm-search{width:100%;height:36px;min-height:36px;margin:0;padding:0 28px 0 10px;border-radius:8px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.3));background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.08));color:inherit;font:inherit;font-size:12.5px}
#ytc-panel .ytc-bm-search:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#065fd4);outline-offset:-1px}
#ytc-panel .ytc-bm-sclr{position:absolute;right:3px;width:24px;height:24px;min-height:24px;padding:0;justify-content:center;border-radius:5px;font-size:13px;color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel .ytc-bm-sort{flex:0 0 136px;width:136px;height:36px;padding:0 6px;border-radius:8px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.3));background:var(--yt-spec-base-background,#161616);color:inherit;font:inherit;font-size:12px;cursor:pointer}
#ytc-panel .ytc-bm-sort:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#065fd4);outline-offset:1px}
#ytc-panel .ytc-bm-body{flex:1 1 auto;overflow-y:auto;padding:2px 0 8px}
#ytc-panel .ytc-bm-note{margin:0 12px 4px;font-size:11.5px;color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel .ytc-bm-vrow{display:flex;align-items:center;gap:10px;min-height:52px;padding:7px 14px}
#ytc-panel .ytc-bm-vmain{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:1px}
#ytc-panel .ytc-bm-vtop{display:flex;align-items:center;gap:6px;min-width:0}
#ytc-panel .ytc-bm-vtitle{font-size:13.5px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytc-panel .ytc-bm-vtitle.is-legacy{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px}
#ytc-panel .ytc-bm-live{padding:1px 6px;border-radius:999px;font-size:10.5px;font-weight:600;color:#2ba640;background:rgba(43,166,64,.16);flex:0 0 auto}
#ytc-panel .ytc-bm-vsub{font-size:12px;color:var(--yt-spec-text-secondary,#606060);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}
#ytc-panel .ytc-bm-pill{flex:0 0 auto;min-width:24px;height:20px;padding:0 6px;border-radius:999px;background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.12));border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.2));font-size:11.5px;font-weight:600;font-variant-numeric:tabular-nums;display:inline-flex;align-items:center;justify-content:center}
#ytc-panel.ytc-bm-mode .ytc-row{display:flex;align-items:center;gap:2px;padding:0 8px 0 0}
#ytc-panel.ytc-bm-mode .ytc-row.ytc-armed{background:rgba(224,90,82,.14)}
#ytc-panel.ytc-bm-mode .ytc-row .ytc-main{flex:1 1 auto;min-width:0;min-height:44px;padding:5px 8px 5px 12px;display:flex;align-items:center;gap:10px;color:inherit;text-decoration:none;text-align:left;cursor:pointer}
#ytc-panel.ytc-bm-mode .ytc-row .ytc-main:hover{background:var(--ytc-hover)}
#ytc-panel.ytc-bm-mode .ytc-row .ytc-main:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#065fd4);outline-offset:-2px}
#ytc-panel.ytc-bm-mode .ytc-row .ytc-time{flex:0 0 auto;min-width:48px;padding:2px 6px;border-radius:5px;background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.12));color:var(--yt-spec-call-to-action,#3ea6ff);font-size:12px;font-weight:600;font-variant-numeric:tabular-nums;text-align:center}
#ytc-panel.ytc-bm-mode .ytc-row .ytc-name{flex:1 1 auto;min-width:0;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytc-panel.ytc-bm-mode .ytc-row.ytc-armed .ytc-name{color:#e05a52;font-weight:500}
#ytc-panel .ytc-bm-jump{font-size:12px;color:var(--yt-spec-text-secondary,#606060);flex:0 0 auto}
#ytc-panel.ytc-bm-mode .ytc-icon{flex:0 0 34px;width:34px;height:34px;min-height:34px;font-size:16px}
#ytc-panel .ytc-bm-foot{flex:0 0 auto;border-top:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.25));padding:8px 12px;background:var(--yt-spec-base-background,#fff)}
#ytc-panel .ytc-bm-factions{display:flex;align-items:center;gap:6px}
#ytc-panel .ytc-bm-fbtn{flex:1 1 0;min-height:34px;padding:0 10px;border-radius:8px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.25));background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.1));font-size:12px;font-weight:500;white-space:nowrap;justify-content:center}
#ytc-panel .ytc-bm-fbtn.is-done{border-color:#2ba640;color:#2ba640}
#ytc-panel .ytc-bm-fbtn.is-danger{flex:0 0 76px;color:#e05a52;border-color:transparent;background:transparent;padding:0}
#ytc-panel .ytc-bm-fbtn.is-danger:hover{background:rgba(224,90,82,.14)}
#ytc-panel .ytc-bm-fbtn.is-armed{flex:0 0 76px;color:#fff;background:#e05a52;border-color:transparent;padding:0}
#ytc-panel .ytc-bm-toast{position:absolute;left:12px;right:12px;bottom:60px;padding:7px 11px;border-radius:8px;background:var(--yt-spec-base-background,#212121);border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.3));box-shadow:0 6px 18px rgba(0,0,0,.35);font-size:12px;text-align:center;pointer-events:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytc-panel .ytc-bm-toast.is-low{bottom:12px}
#ytc-panel .ytc-bm-empty{margin:24px 16px;padding:0;font-size:13px;line-height:1.45;color:var(--yt-spec-text-secondary,#606060);text-align:center}
#ytc-panel .ytc-bm-ebtn{width:auto;margin:10px auto 0;min-height:34px;padding:0 14px;border-radius:17px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.25));background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.1));font-size:12.5px;font-weight:500;justify-content:center}
#ytc-panel .ytc-bm-form{padding:10px 14px;display:flex;flex-direction:column;gap:10px}
#ytc-panel .ytc-bm-field{display:flex;flex-direction:column;gap:4px}
#ytc-panel .ytc-bm-field label{padding:0;font-size:12px;font-weight:500;color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel .ytc-bm-input{width:100%;min-height:38px;margin:0;padding:0 12px;border-radius:8px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.35));background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.08));color:inherit;font:inherit;font-size:13.5px}
#ytc-panel .ytc-bm-input:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#065fd4);outline-offset:-1px}
#ytc-panel .ytc-bm-fbtns{display:flex;gap:8px;margin-top:4px}
#ytc-panel .ytc-bm-btn{flex:1 1 0;min-height:38px;padding:0 14px;border-radius:19px;font-size:13px;font-weight:500;justify-content:center;background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.12))}
#ytc-panel .ytc-bm-btn.is-primary{background:var(--yt-spec-call-to-action,#3ea6ff);color:#0f0f0f}
#ytc-panel.ytc-ra-mode{display:flex;flex-direction:column;overflow:hidden;padding:0}
#ytc-panel.ytc-ra-mode .ytc-head{flex:0 0 auto;border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.2))}
#ytc-panel .ytc-ra-body{flex:1 1 auto;overflow-y:auto;padding:14px 16px 16px;display:flex;flex-direction:column;gap:14px}
#ytc-panel .ytc-ra-banner{display:flex;align-items:flex-start;gap:10px;padding:11px 13px;border-radius:10px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.22));background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.08))}
#ytc-panel .ytc-ra-banner.is-applied{border-color:rgba(43,166,64,.35);background:rgba(43,166,64,.12)}
#ytc-panel .ytc-ra-banner.is-disabled{border-color:rgba(62,166,255,.3);background:rgba(62,166,255,.1)}
#ytc-panel .ytc-ra-icon{width:18px;height:18px;margin-top:2px;flex:0 0 auto;color:var(--yt-spec-call-to-action,#3ea6ff)}
#ytc-panel .ytc-ra-banner.is-applied .ytc-ra-icon{color:#2ba640}
html:not([dark]) #ytc-panel .ytc-ra-banner.is-applied .ytc-ra-icon{color:#137333}
#ytc-panel .ytc-ra-btitle{margin:0;font-size:13.5px;font-weight:600;line-height:1.35}
#ytc-panel .ytc-ra-bmeta{margin:2px 0 0;overflow-wrap:anywhere;font-size:12px;color:var(--yt-spec-text-secondary,#606060);font-variant-numeric:tabular-nums}
#ytc-panel .ytc-ra-sec{display:flex;flex-direction:column;gap:6px}
#ytc-panel .ytc-ra-label{margin:0;font-size:12px;font-weight:500;color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel .ytc-ra-copy{margin:0;font-size:13px;line-height:1.5}
#ytc-panel .ytc-ra-card{border-radius:10px;background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.08));border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.2));overflow:hidden}
#ytc-panel .ytc-ra-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 12px;font-size:13px;border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.16))}
#ytc-panel .ytc-ra-row:last-child{border-bottom:0}
#ytc-panel .ytc-ra-name{font-weight:500}
#ytc-panel .ytc-ra-val{font-size:12.5px;color:var(--yt-spec-text-secondary,#606060);text-align:right;font-variant-numeric:tabular-nums}
#ytc-panel .ytc-ra-off{padding:7px 12px;font-size:12px;color:var(--yt-spec-text-secondary,#606060);background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.08))}
#ytc-panel .ytc-ra-empty{margin:0;padding:11px 12px;font-size:13px;color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel .ytc-ra-how{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:7px}
#ytc-panel .ytc-ra-how li{display:flex;align-items:flex-start;gap:9px;font-size:12.5px;line-height:1.48;color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel .ytc-ra-how strong{color:var(--yt-spec-text-primary,inherit);font-weight:600}
#ytc-panel .ytc-ra-hicon{width:15px;height:15px;margin-top:2px;flex:0 0 auto;color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel .ytc-ra-foot{flex:0 0 auto;display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:10px 14px;border-top:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.2))}
#ytc-panel .ytc-ra-btn{width:auto;min-height:44px;padding:0 18px;border-radius:999px;font-size:13.5px;font-weight:600;justify-content:center;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.28));background:transparent;color:inherit}
#ytc-panel .ytc-ra-btn:hover{background:var(--ytc-hover)}
#ytc-panel .ytc-ra-btn:active{background:var(--yt-spec-10-percent-layer,rgba(128,128,128,.22))}
#ytc-panel .ytc-ra-btn.is-primary{min-width:120px;border:0;background:var(--yt-spec-call-to-action,#3ea6ff);color:var(--yt-spec-text-primary-inverse,#0f0f0f)}
#ytc-panel .ytc-bk-fallback{display:flex;flex-direction:column;gap:4px}
#ytc-panel .ytc-bk-fallback[hidden]{display:none}
#ytc-panel .ytc-bk-fallback label{font-size:12px;color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel .ytc-bk-fallback textarea{width:100%;height:92px;margin:0;padding:8px 10px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.35));border-radius:8px;background:var(--yt-spec-base-background,#121212);color:inherit;font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;resize:vertical;box-sizing:border-box}
#ytc-panel .ytc-ctl{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:44px;padding:4px 20px}
#ytc-panel .ytc-ctl.is-stacked{flex-direction:column;align-items:stretch;justify-content:center;gap:6px;padding:8px 20px}
#ytc-panel :is(.ytc-ctl,.ytc-vf-box).is-disabled{opacity:.42;pointer-events:none;user-select:none}
#ytc-panel .ytc-ctl.is-disabled+.ytc-preview-box{opacity:.42}
#ytc-panel .ytc-ctl-text{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:2px;font-size:14px;line-height:1.35;text-align:left}
#ytc-panel .ytc-ctl>.ytc-ctl-text,#ytc-panel .ytc-vf-mode-row>label{cursor:pointer;user-select:none}
#ytc-panel .ytc-ctl-sub{display:block;font-size:12px;line-height:1.35;min-height:16px;color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel .ytc-ctl-sub.is-fixed{min-height:2.7em}
#ytc-panel button>.ytc-ctl-text{padding:6px 0}
#ytc-panel select{color-scheme:light dark}
html[dark] #ytc-panel select{color-scheme:dark}
html:not([dark]) #ytc-panel select{color-scheme:light}
#ytc-panel select:focus-visible,#ytc-panel input[type="range"]:focus-visible{outline:2px solid #065fd4;outline-offset:1px}
html[dark] #ytc-panel select:focus-visible,html[dark] #ytc-panel input[type="range"]:focus-visible{outline-color:#3ea6ff}
/* Values stay quieter than their labels: no box, grey at the default, and the text color once changed */
#ytc-panel .ytc-ctl-select{appearance:none;flex:0 0 auto;width:auto;max-width:168px;height:36px;padding:5px 26px 5px 0;border:0;border-radius:8px;background:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' fill='none' stroke='%23606060' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M1 1l4 4 4-4'/%3E%3C/svg%3E") no-repeat right 4px center;color:var(--yt-spec-text-primary,#0f0f0f);font:inherit;font-size:13px;font-weight:500;text-align:right;text-align-last:right;text-overflow:ellipsis;cursor:pointer}
html[dark] #ytc-panel .ytc-ctl-select{background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' fill='none' stroke='%23aaaaaa' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M1 1l4 4 4-4'/%3E%3C/svg%3E")}
#ytc-panel .ytc-ctl-select option{background:var(--yt-spec-base-background,#fff);color:var(--yt-spec-text-primary,#0f0f0f);font-weight:400}
#ytc-panel .ytc-vf-select{background:var(--yt-spec-base-background,#fff)}
html:not([dark]) #ytc-panel :is(.ytc-bk-btn.is-primary,.ytc-bm-btn.is-primary,.ytc-ra-btn.is-primary,.ytc-bm-cta:not(.is-subtle)){color:#fff}
#ytc-panel .ytc-seg{display:flex;gap:2px;height:36px;padding:2px;border-radius:10px;background:rgba(128,128,128,.14)}
#ytc-panel .ytc-ctl>.ytc-seg{flex:0 0 168px}
#ytc-panel .ytc-seg button{flex:1 1 0;width:auto;min-width:0;min-height:0;padding:0;border-radius:8px;justify-content:center;font-size:13px;white-space:nowrap;color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel .ytc-seg button:is([aria-checked="true"],[aria-selected="true"]){background:rgba(128,128,128,.34);color:var(--yt-spec-text-primary,#0f0f0f);font-weight:500}
#ytc-panel .ytc-seg button:focus-visible{outline-offset:2px}
#ytc-panel .ytc-step{flex:0 0 116px;width:116px;height:36px;display:flex;align-items:center;justify-content:space-between}
#ytc-panel .ytc-step button{width:36px;height:36px;min-height:36px;padding:0;justify-content:center;border-radius:50%;font-size:18px;line-height:1;background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.12))}
#ytc-panel .ytc-step button:hover:not(:disabled){background:rgba(128,128,128,.42)}
#ytc-panel .ytc-step output{min-width:32px;font-size:15px;font-weight:500;color:var(--yt-spec-text-primary,#0f0f0f);text-align:center;font-variant-numeric:tabular-nums}
#ytc-panel .ytc-slide{display:flex;align-items:center;gap:12px}
#ytc-panel .ytc-slide input[type="range"]{flex:1 1 auto;width:auto;min-width:0;min-height:28px;margin:0;padding:0;border:0;background:none;accent-color:var(--yt-spec-call-to-action,#065fd4);cursor:pointer}
#ytc-panel .ytc-badge{flex:0 0 68px;display:flex;align-items:center;justify-content:center;height:36px;border-radius:8px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.32));background:var(--yt-spec-base-background,#fff);font-size:13px;cursor:text}
#ytc-panel .ytc-badge:hover{border-color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel .ytc-badge:focus-within{outline:2px solid var(--yt-spec-call-to-action,#065fd4);outline-offset:1px}
#ytc-panel .ytc-badge .ytc-num{width:25px;min-height:0;height:100%;margin:0;padding:0 1px 0 0;border:0;background:none;outline:0;font-size:13px;text-align:right;font-variant-numeric:tabular-nums;appearance:textfield;-moz-appearance:textfield}
#ytc-panel .ytc-badge .ytc-num.is-wide{width:33px}
#ytc-panel .ytc-num::-webkit-inner-spin-button,#ytc-panel .ytc-num::-webkit-outer-spin-button{appearance:none;-webkit-appearance:none;margin:0}
#ytc-panel .ytc-preview-box.is-grid{display:grid;align-content:start;align-items:start;gap:6px}
#ytc-panel .ytc-preview-box.is-shorts-grid{height:78px;display:grid;align-items:center;justify-items:center;align-content:center;gap:6px}
#ytc-panel .ytc-preview-box.is-split{align-items:stretch;justify-content:flex-start;gap:6px}
#ytc-panel .ytc-pv-main{flex:0 0 70%;min-width:0;display:flex;flex-direction:column;gap:5px}
#ytc-panel .ytc-pv-player{flex:1 1 auto;border-radius:4px;background:rgba(128,128,128,.42)}
#ytc-panel .ytc-pv-main .ytc-pv-line{flex:0 0 4px;width:60%}
#ytc-panel .ytc-pv-main .ytc-pv-line+.ytc-pv-line{width:85%;background:rgba(128,128,128,.28)}
#ytc-panel .ytc-pv-side{flex:1 1 0;min-width:0;display:flex;flex-direction:column;gap:5px}
#ytc-panel .ytc-pv-rel{flex:1 1 0;border-radius:3px;background:linear-gradient(90deg,rgba(128,128,128,.42) 46%,transparent 46% 54%,rgba(128,128,128,.24) 54%)}
#ytc-panel .ytc-split-note{margin:0;padding:0 20px 8px;height:calc(1.4em + 8px);font-size:12px;line-height:1.4;color:var(--yt-spec-text-secondary,#606060);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytc-panel .ytc-pv-card{aspect-ratio:16/11;border-radius:4px;background:linear-gradient(rgba(128,128,128,.42) 78%,transparent 78% 86%,rgba(128,128,128,.28) 86%)}
#ytc-panel .ytc-pv-short-card{height:60px;max-width:100%;aspect-ratio:9/15;border-radius:4px;background:linear-gradient(rgba(128,128,128,.44) 76%,transparent 76% 84%,rgba(128,128,128,.28) 84%)}
#ytc-panel .ytc-preview-box{margin:6px 20px 10px;height:98px;border-radius:10px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.24));background:rgba(128,128,128,.08);display:flex;align-items:center;justify-content:center;gap:8px;padding:8px;position:relative;overflow:hidden}
#ytc-panel .ytc-pv-panel{width:54px;height:78px;border-radius:6px;background:rgba(128,128,128,.2);border:1px solid rgba(128,128,128,.3);display:flex;flex-direction:column;gap:4px;padding:6px 5px;font-size:9px;color:var(--yt-spec-text-secondary,#aaa)}
#ytc-panel .ytc-pv-line{height:4px;border-radius:2px;background:rgba(128,128,128,.45)}
#ytc-panel .ytc-pv-video{width:52px;height:82px;border-radius:7px;background:#111;border:1px solid rgba(255,255,255,.18);position:relative;overflow:hidden;display:flex;flex-direction:column;justify-content:flex-end;flex-shrink:0}
#ytc-panel .ytc-pv-video.is-ambient{box-shadow:0 0 14px rgba(62,166,255,.45)}
#ytc-panel .ytc-pv-meta{height:10px;margin:0 4px 5px;border-radius:2px;background:rgba(255,255,255,.32)}
#ytc-panel .ytc-pv-acts{display:flex;flex-direction:column;gap:3px;align-items:center}
#ytc-panel .ytc-pv-dot{width:8px;height:8px;border-radius:50%;background:rgba(128,128,128,.55)}
#ytc-panel .ytc-pv-dot.is-accent{background:#3ea6ff}
#ytc-panel .ytc-pv-bar{position:absolute;left:3px;right:3px;height:3px;border-radius:2px;background:#ff0033}
#ytc-panel .ytc-pv-pill{position:absolute;padding:1px 4px;border-radius:4px;background:rgba(15,15,15,.85);color:#fff;font-size:8px;line-height:1.2;white-space:nowrap}
#ytc-panel .ytc-pv-wb{position:absolute;left:0;right:0;bottom:0;height:14px;background:rgba(15,15,15,.85);border-top:2px solid #ff0033;display:flex;align-items:center;justify-content:space-between;padding:0 3px;font-size:7px;color:#fff}
#ytc-panel .ytc-ra-btn.is-primary:hover{opacity:.92}
#ytc-panel .ytc-ra-btn.is-primary:active{opacity:.82}
@media (prefers-reduced-motion:reduce){#ytc-panel .ytc-switch,#ytc-panel .ytc-switch::after,#ytc-panel .ytc-bk-exp{transition:none}}
html:not([dark]) #ytc-panel button[aria-pressed="false"] .ytc-switch{background:#8f8f8f}
#ytc-panel .ytc-vf-select,#ytc-panel .ytc-vf-search{border-color:#666}
html:not([dark]) #ytc-panel .ytc-vf-select,html:not([dark]) #ytc-panel .ytc-vf-search{border-color:#8a8a8a}
#ytc-panel .ytc-vf-vlabel{flex:0 0 auto;align-self:center;font-size:13px}
#ytc-panel #ytc-vf-import-preview .ytc-bk-name{flex:0 0 auto;max-width:60%;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytc-panel #ytc-vf-import-preview .ytc-bk-cnt{flex:1 1 0;min-width:0;text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytc-panel #ytc-vf-import-hint{min-height:1.4em}
#ytc-panel .ytc-vf-itoggle{min-height:44px;padding:0 10px 0 12px;border-radius:8px;font-size:12.5px;gap:8px}
#ytc-panel .ytc-vf-itoggle.is-in{padding-left:34px;border-radius:0;border-top:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.12))}
#ytc-panel .ytc-vf-itoggle-text{flex:1 1 auto;min-width:0}
#ytc-panel .ytc-bk-det.ytc-vf-idet{padding:0}
#ytc-panel .ytc-vf-icount{margin:0;padding:7px 12px 7px 34px;font-size:12px;line-height:1.45}
#ytc-panel .ytc-vf-icount.is-warn{color:#f9ab00}
html:not([dark]) #ytc-panel .ytc-vf-icount.is-warn{color:#a15c00}
#ytc-panel .ytc-vf-isearch{display:flex;align-items:center;gap:8px;min-height:44px;padding:4px 12px 4px 34px;border-top:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.12))}
#ytc-panel .ytc-vf-isearch label{flex:0 0 auto;font-size:12.5px;color:var(--yt-spec-text-primary,#0f0f0f)}
#ytc-panel .ytc-vf-isearch .ytc-vf-search{flex:1 1 auto;min-width:0;width:auto}
#ytc-panel .ytc-vf-ilist{max-height:220px;overflow:auto;overscroll-behavior:auto;border-top:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.12))}
#ytc-panel .ytc-vf-ilist.is-fixed{height:220px}
#ytc-panel .ytc-vf-iv{display:flex;align-items:center;gap:8px;min-height:44px;padding:0 12px 0 34px;font-size:12.5px;color:var(--yt-spec-text-primary,#0f0f0f);cursor:pointer}
#ytc-panel .ytc-vf-iv:hover{background:var(--ytc-hover)}
#ytc-panel .ytc-vf-iv.is-off{opacity:.55;cursor:not-allowed}
#ytc-panel .ytc-vf-iv.is-off:hover{background:none}
#ytc-panel .ytc-vf-iv-title{flex:1 1 auto;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytc-panel .ytc-vf-iv-st{flex:0 0 auto;font-size:12px;color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel .ytc-vf-inone{margin:0;padding:14px 12px 0 34px;font-size:12.5px;color:var(--yt-spec-text-secondary,#606060)}
#ytc-panel .ytc-bk-btn.is-primary.is-armed{background:rgba(224,90,82,.14);color:#ff8a80;font-weight:600}
#ytc-panel .ytc-bk-btn.is-primary.is-armed:hover{background:rgba(224,90,82,.22);filter:none}
html:not([dark]) #ytc-panel .ytc-bk-btn.is-primary.is-armed{color:#b3261e}
@media (max-width:454px){
#ytc-panel #ytc-vf-import-preview .ytc-bk-ilabel{flex-wrap:wrap;row-gap:1px}
#ytc-panel #ytc-vf-import-preview .ytc-bk-name{flex:1 1 calc(100% - 24px);max-width:none}
#ytc-panel #ytc-vf-import-preview .ytc-bk-cnt{flex:1 1 calc(100% - 24px);margin-left:24px;text-align:left}
#ytc-panel .ytc-vf-icount{min-height:calc(2.9em + 14px)}
#ytc-panel #ytc-vf-import-hint{min-height:2.9em}
#ytc-panel .ytc-vf-vbar{flex-wrap:wrap}
#ytc-panel .ytc-vf-vbar .ytc-vf-vlabel{flex:0 0 46px}
#ytc-panel .ytc-vf-vbar .ytc-vf-search{flex:1 1 calc(100% - 54px)}
#ytc-panel .ytc-vf-vbar .ytc-vf-select{flex:1 1 calc(100% - 54px);width:auto}
}
`;

  const REAPPLY_FLOAT_CSS = `
#ytc-ra-float,#ytc-ra-float *{box-sizing:border-box}
#ytc-ra-float{position:fixed;right:18px;bottom:18px;z-index:2147483647;width:min(320px,calc(100vw - 24px));border-radius:12px;background:var(--yt-spec-base-background,#181818);color:var(--yt-spec-text-primary,#f1f1f1);border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.24));box-shadow:0 12px 30px rgba(0,0,0,.44);font-family:Roboto,Arial,sans-serif;overflow:hidden;animation:ytcRaPop 150ms cubic-bezier(.2,.8,.2,1)}
@media (max-width:520px){#ytc-ra-float{left:12px;right:12px;bottom:12px;width:auto}}
@keyframes ytcRaPop{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}
@media (prefers-reduced-motion:reduce){#ytc-ra-float{animation:none}}
#ytc-ra-float .ytc-raf-head{display:flex;align-items:center;gap:9px;padding:10px 10px 9px 12px;background:rgba(43,166,64,.12);border-bottom:1px solid rgba(43,166,64,.28)}
#ytc-ra-float .ytc-raf-head.is-disabled{background:rgba(62,166,255,.1);border-bottom-color:rgba(62,166,255,.28)}
#ytc-ra-float .ytc-raf-icon{width:16px;height:16px;flex:0 0 auto;color:#2ba640}
html:not([dark]) #ytc-ra-float .ytc-raf-icon{color:#137333}
#ytc-ra-float .ytc-raf-head.is-disabled .ytc-raf-icon{color:var(--yt-spec-call-to-action,#3ea6ff)}
#ytc-ra-float .ytc-raf-text{flex:1 1 auto;min-width:0}
#ytc-ra-float .ytc-raf-title{margin:0;font-size:13px;font-weight:600;line-height:1.3}
#ytc-ra-float .ytc-raf-meta{margin:1px 0 0;font-size:12px;color:var(--yt-spec-text-secondary,#aaa);font-variant-numeric:tabular-nums}
#ytc-ra-float .ytc-raf-close{width:44px;height:44px;margin:-7px -6px -7px 0;padding:0;border:0;border-radius:50%;background:transparent;color:inherit;font:inherit;font-size:18px;line-height:1;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;flex:0 0 auto}
#ytc-ra-float .ytc-raf-close:hover{background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.14))}
#ytc-ra-float .ytc-raf-close:active{background:var(--yt-spec-10-percent-layer,rgba(128,128,128,.24))}
#ytc-ra-float .ytc-raf-close:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#3ea6ff);outline-offset:-2px}
#ytc-ra-float .ytc-raf-list{padding:6px 12px 8px;display:flex;flex-direction:column}
#ytc-ra-float .ytc-raf-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:5px 0;font-size:12.5px;border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.16))}
#ytc-ra-float .ytc-raf-row:last-child{border-bottom:0}
#ytc-ra-float .ytc-raf-name{font-weight:500}
#ytc-ra-float .ytc-raf-val{color:var(--yt-spec-text-secondary,#aaa);text-align:right;font-variant-numeric:tabular-nums}
#ytc-ra-float .ytc-raf-off{padding:5px 0 2px;font-size:12px;color:var(--yt-spec-text-secondary,#aaa)}
`;

  let panelState = null;

  let lastFocus = null;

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
    clearTimeout(bmCopyTimer);
    clearTimeout(bmDlTimer);
    clearTimeout(bmToastTimer);
    resumeBmAddPause();
    document.removeEventListener('keydown', panelKey, true);
    const backdrop = document.getElementById('ytc-backdrop');
    if (backdrop) {
      backdrop.remove();
      unlockPageScroll();
    }
    document.getElementById('ytc-style')?.remove();
    panelState = null;
    armedFeature = null;
    resetArmed = false;
    armedMark = null;
    if (lastFocus && lastFocus.isConnected) lastFocus.focus();
    lastFocus = null;
  }

  function panelKey(e) {
    // The add dialog owns every key while it is open, including Tab and Escape
    if (document.getElementById('ytc-dialog')) return;
    if (e.key === 'Escape') {
      if (document.activeElement?.matches('.ytc-vf-snum, .ytc-num')) return;
      e.stopPropagation();
      // An armed Import button goes back to its first step before anything closes
      if (importDisarm && document.activeElement?.matches('#ytc-import, #ytc-vf-import')) {
        importDisarm();
        return;
      }
      const box = document.getElementById('ytc-backup') || document.getElementById('ytc-marks-backup') || document.getElementById('ytc-vf-backup');
      // A pasted export is worth one keystroke of protection
      if (box && document.activeElement === box && box.value.trim()) {
        document.querySelector('#ytc-panel .ytc-close')?.focus();
        return;
      }
      // So is a search typed over the videos of an import; the field would clear itself on Escape
      if (document.activeElement?.id === 'ytc-vf-import-search' && document.activeElement.value) {
        e.preventDefault();
        document.querySelector('#ytc-panel .ytc-close')?.focus();
        return;
      }
      if (panelState && panelState.view === 'list') {
        if (bm.formMode) {
          resumeBmAddPause();
          bm.formMode = null;
          render();
          return;
        }
        if (bm.tab === 'allVideos' && bm.selectedId) {
          bm.selectedId = null;
          bm.markQuery = '';
          armedMark = null;
          bm.armedClearAll = false;
          render();
          return;
        }
        if (panelState.openedFrom === 'settings') {
          panelState.view = 'sub';
          panelState.sub = 'bookmarks';
          render();
          return;
        }
        closePanel();
        return;
      }
      if (panelState && panelState.view === 'featureBackup') {
        panelState.view = panelState.sub ? 'sub' : 'settings';
        render();
        return;
      }
      if (panelState && panelState.view === 'backup' && panelState.sub) {
        panelState.sub = null;
        render();
        return;
      }
      if (panelState && panelState.view === 'reapply') {
        if (panelState.openedFrom === 'settings') {
          backToHub();
          return;
        }
        closePanel();
        return;
      }
      if (panelState && panelState.view === 'sub' && panelState.vfBackup) {
        panelState.vfBackup = null;
        render();
        return;
      }
      if (panelState && panelState.view === 'sub' && panelState.preset) {
        // In the name field the first Escape only leaves the field, keeping what was typed
        if (document.activeElement?.id === 'ytc-vf-pr-name') {
          document.querySelector('#ytc-panel .ytc-close')?.focus();
          return;
        }
        panelState.preset = null;
        render();
        return;
      }
      if (panelState && panelState.view === 'sub') {
        leaveSub();
        return;
      }
      closePanel();
      return;
    }
    if (e.key !== 'Tab') return;
    const panel = document.getElementById('ytc-panel');
    if (!panel) return;
    const items = [...panel.querySelectorAll('a[href], button:not([hidden]):not(:disabled), input:not([hidden]):not(:disabled), select:not([hidden]):not(:disabled), textarea:not([hidden]):not(:disabled)')]
      // Unchecked radios and rows disabled in place are not Tab stops
      .filter((el) => el.tabIndex >= 0 && !el.closest('[inert]'));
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

  // Label with an optional one-line note under it
  function rowText(tag, label, sub, fixedSub = false) {
    const text = document.createElement(tag);
    text.className = 'ytc-ctl-text';
    const main = document.createElement('span');
    main.textContent = label;
    text.append(main);
    if (sub !== undefined) {
      const note = document.createElement('span');
      note.className = fixedSub ? 'ytc-ctl-sub is-fixed' : 'ytc-ctl-sub';
      note.textContent = sub;
      text.append(note);
    }
    return text;
  }

  function settingRow(label, value, onClick, pressed, sub) {
    const button = document.createElement('button');
    button.type = 'button';
    if (sub === undefined) {
      const name = document.createElement('span');
      name.textContent = label;
      button.append(name);
    } else {
      button.append(rowText('span', label, sub));
    }
    if (typeof pressed === 'boolean') {
      button.setAttribute('aria-pressed', String(pressed));
      const toggle = document.createElement('span');
      toggle.className = 'ytc-switch';
      toggle.setAttribute('aria-hidden', 'true');
      button.append(toggle);
      button.addEventListener('click', onClick);
      return button;
    }
    const current = document.createElement('span');
    current.className = 'ytc-value';
    current.textContent = value;
    button.append(current);
    button.addEventListener('click', onClick);
    return button;
  }

  // Rows stay in place when they do not apply, so nothing below them moves
  function setRowDisabled(row, disabled) {
    row.classList.toggle('is-disabled', disabled);
    if (row.tagName === 'BUTTON') {
      row.disabled = disabled;
      return;
    }
    row.toggleAttribute('inert', disabled);
    for (const el of row.querySelectorAll('select, input')) el.disabled = disabled;
  }

  // A click on a setting's label works its control, the same way a toggle row's label flips the
  // switch: a dropdown opens its list, a slider, stepper or segmented control takes the focus
  function labelWorksControl(label, control) {
    label.addEventListener('click', (e) => {
      e.preventDefault();
      if (control.disabled || control.closest('[inert]')) return;
      if (control.matches('select')) {
        control.focus({ preventScroll: true });
        try {
          control.showPicker();
        } catch {
          // Older browsers have no showPicker for a select; the focus is still there
        }
        return;
      }
      const target = control.matches('input, button')
        ? control
        : control.querySelector('[role="radio"][tabindex="0"], input[type="range"], button:not(:disabled)');
      target?.focus({ preventScroll: true });
    });
  }

  function controlRow(id, label, control, { sub, fixedSub = false, stacked = false } = {}) {
    const row = document.createElement('div');
    row.className = stacked ? 'ytc-ctl is-stacked' : 'ytc-ctl';
    // Grouped buttons are named by aria-labelledby, native controls by <label for>
    const grouped = control.hasAttribute('role');
    const text = rowText(grouped ? 'span' : 'label', label, sub, fixedSub);
    if (grouped) {
      text.firstChild.id = `${id}-label`;
      control.setAttribute('aria-labelledby', `${id}-label`);
    } else {
      text.htmlFor = id;
    }
    labelWorksControl(text, control);
    // Arrow keys change the control and must not also seek the video
    row.addEventListener('keydown', (e) => {
      if (e.key.startsWith('Arrow')) e.stopPropagation();
    });
    row.append(text, control);
    return row;
  }

  // A dropdown is as wide as its longest option. A changed value uses another font weight, which can
  // change that width, so the wider of both weights is kept and nothing beside it moves on a change
  function holdSelectWidth(sel) {
    queueMicrotask(() => {
      if (!sel.isConnected) return;
      const changed = sel.classList.contains('is-changed');
      sel.classList.remove('is-changed');
      const plain = sel.getBoundingClientRect().width;
      sel.classList.add('is-changed');
      const bold = sel.getBoundingClientRect().width;
      sel.classList.toggle('is-changed', changed);
      const width = Math.ceil(Math.max(plain, bold));
      if (width) sel.style.width = `${width}px`;
    });
  }

  // `def` is the default value: anything else is shown as changed
  function selectControl(id, options, value, def, onChange) {
    const sel = document.createElement('select');
    sel.id = id;
    sel.className = 'ytc-ctl-select';
    for (const [v, text] of options) {
      const o = document.createElement('option');
      o.value = String(v);
      o.textContent = text;
      if (v === value) o.selected = true;
      sel.append(o);
    }
    sel.classList.toggle('is-changed', value !== def);
    sel.addEventListener('change', () => {
      const hit = options.find(([v]) => String(v) === sel.value);
      if (!hit) return;
      sel.classList.toggle('is-changed', hit[0] !== def);
      onChange(hit[0]);
    });
    holdSelectWidth(sel);
    return sel;
  }

  function segmentedControl(id, options, value, onChange) {
    const group = document.createElement('div');
    group.id = id;
    group.className = 'ytc-seg';
    group.setAttribute('role', 'radiogroup');
    let current = Math.max(0, options.findIndex(([v]) => v === value));
    const radios = options.map(([, text], i) => {
      const radio = document.createElement('button');
      radio.type = 'button';
      radio.setAttribute('role', 'radio');
      radio.textContent = text;
      radio.addEventListener('click', () => pick(i));
      return radio;
    });
    const mark = () => {
      radios.forEach((radio, i) => {
        radio.setAttribute('aria-checked', String(i === current));
        radio.tabIndex = i === current ? 0 : -1;
      });
    };
    const pick = (i) => {
      if (i === current) return;
      current = i;
      mark();
      onChange(options[i][0]);
    };
    group.addEventListener('keydown', (e) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      e.stopPropagation();
      const next = (current + step + radios.length) % radios.length;
      radios[next].focus();
      pick(next);
    });
    mark();
    group.append(...radios);
    return group;
  }

  function stepperControl(id, label, options, value, def, onChange) {
    const box = document.createElement('div');
    box.id = id;
    box.className = 'ytc-step';
    box.setAttribute('role', 'group');
    let current = Math.max(0, options.findIndex(([v]) => v === value));
    const out = document.createElement('output');
    const button = (text, verb, step) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = text;
      b.setAttribute('aria-label', `${verb} ${label.toLowerCase()}`);
      b.addEventListener('click', () => {
        current += step;
        sync();
        // A button that just hit its limit is disabled and would drop the focus
        if (b.disabled) (b === less ? more : less).focus();
        onChange(options[current][0]);
      });
      return b;
    };
    const less = button('-', 'Decrease', -1);
    const more = button('+', 'Increase', 1);
    const sync = () => {
      out.textContent = options[current][1];
      out.classList.toggle('is-changed', options[current][0] !== def);
      less.disabled = current === 0;
      more.disabled = current === options.length - 1;
    };
    sync();
    box.append(less, out, more);
    return box;
  }

  // A slider for quick changes and a number box for an exact value; both show the same number
  function sliderControl(id, row, value, onChange) {
    const unit = row.unit || '%';
    const end = () => (row.end ? row.end() : row.max);
    const box = document.createElement('div');
    box.className = 'ytc-slide';
    const field = (type) => {
      const input = document.createElement('input');
      input.type = type;
      input.min = String(row.min);
      input.max = String(end());
      return input;
    };
    const range = field('range');
    range.id = id;
    const num = field('number');
    num.className = row.max > 999 ? 'ytc-num is-wide' : 'ytc-num';
    num.setAttribute('aria-label', `${row.label}, exact value`);
    let saved = value;
    const show = (v) => {
      range.value = String(v);
      num.value = String(v);
      range.setAttribute('aria-valuetext', `${v}${unit}`);
    };
    const save = (v) => {
      show(v);
      if (v === saved) return;
      saved = v;
      onChange(v);
    };
    const saveTyped = () => {
      // A saved value past the end of the slider stays until another one is typed
      if (num.value === String(saved)) return;
      const typed = num.value.trim() === '' ? NaN : Math.round(Number(num.value));
      save(Number.isFinite(typed) ? Math.min(end(), Math.max(row.min, typed)) : saved);
    };
    range.addEventListener('input', () => show(Number(range.value)));
    // Stored on release only, so a drag is one write
    range.addEventListener('change', () => save(Number(range.value)));
    num.addEventListener('focus', () => num.select());
    num.addEventListener('change', saveTyped);
    num.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Enter') saveTyped();
      else show(saved);
      range.focus();
    });
    show(value);
    // A label, so a click on the unit also starts typing
    const badge = document.createElement('label');
    badge.className = 'ytc-badge';
    badge.append(num, unit);
    box.append(range, badge);
    return box;
  }

  // Builds the control a schema row asks for and stores its value
  function inlineControl(row, onChange) {
    const id = `ytc-ctl-${row.key}`;
    const value = read(row);
    let ctlRow = null;
    const subText = () => (typeof row.sub === 'function' ? row.sub() : row.sub);
    const syncSub = () => {
      const subEl = ctlRow?.querySelector('.ytc-ctl-sub');
      if (subEl && typeof row.sub === 'function') subEl.textContent = row.sub();
    };
    const save = (v) => {
      put(row.key, v);
      syncSub();
      onChange(v);
    };
    if (row.type === 'number') ctlRow = controlRow(id, row.label, sliderControl(id, row, value, save), { sub: subText(), fixedSub: Boolean(row.fixedSub), stacked: true });
    else if (row.ui === 'stepper') ctlRow = controlRow(id, row.label, stepperControl(id, row.label, row.options, value, row.def, save), { sub: subText(), fixedSub: Boolean(row.fixedSub) });
    else ctlRow = controlRow(id, row.label, selectControl(id, row.options, value, row.def, save), { sub: subText(), fixedSub: Boolean(row.fixedSub) });
    if (row.end) {
      const [range, num] = ctlRow.querySelectorAll('input');
      onWindowResize(ctlRow, () => {
        range.max = num.max = String(row.end());
        range.value = String(read(row));
        syncSub();
      });
    }
    return ctlRow;
  }

  // Calls sync on every window resize until el has left the page
  function onWindowResize(el, sync) {
    const onResize = () => {
      if (el.isConnected) sync();
      else window.removeEventListener('resize', onResize);
    };
    window.addEventListener('resize', onResize);
  }

  // The split the watch page really gets: the sidebar never goes under YouTube's own minimum, and a
  // window that shows one column is left alone
  function watchSplitInUse() {
    const want = read(rowOf('watchSplit'));
    const flexy = location.pathname === '/watch' ? document.querySelector('ytd-watch-flexy') : null;
    const row = flexy?.querySelector('#columns')?.getBoundingClientRect().width || document.documentElement.clientWidth;
    if (want === 'auto') {
      // YouTube's own split can only be measured on a watch page that shows two columns
      const twoColumns = Boolean(flexy?.hasAttribute('is-two-columns_'));
      const side = twoColumns ? flexy.querySelector('#secondary')?.getBoundingClientRect().width : 0;
      return { want, auto: true, used: side ? Math.round(100 - (side / row) * 100) : null, oneColumn: Boolean(flexy) && !twoColumns, limited: false };
    }
    const side = Math.max(WATCH_SIDE_MIN, (row * (100 - want)) / 100);
    const used = Math.round(100 - (side / row) * 100);
    const oneColumn = flexy ? !flexy.hasAttribute('is-two-columns_') : used < WATCH_SPLITS[0][0];
    return { want, auto: false, used, oneColumn, limited: used < want };
  }

  const splitLabel = (left) => `${left}:${100 - left}`;

  // The player size the watch page gets: a WATCH_PLAYERS value, with Custom replaced by the size it stands for
  function watchPlayerInUse() {
    const player = read(rowOf('watchPlayer'));
    return player === 'custom' ? read(rowOf('watchSplitFill')) : player;
  }

  // The fixed heights of the ytc-watch-split styles in px, for a player w wide. None for a size that follows the video
  function watchFixedHeight(size, w) {
    const high = Math.min(w * 0.5625, window.innerHeight - 116);
    const ofHigh = (share) => Math.max(high * share, Math.min(WATCH_HEIGHT_MIN, high));
    const limit = watchHeightLimit();
    return { low: ofHigh(0.65), medium: ofHigh(0.8), high, extra: Math.min(w * 0.75, limit), px: Math.min(read(rowOf('watchPlayerHeight')), limit) }[size];
  }

  function drawSplitPreview(box, note) {
    const on = get('watchSplitOn', false) === true;
    const { want, auto, used, oneColumn, limited } = watchSplitInUse();
    // Auto has no number of its own: YouTube's measured split, or its usual one where it cannot be measured
    const shown = auto ? used || 71 : on && !oneColumn ? used : want;
    const block = (cls, ...kids) => {
      const el = document.createElement('span');
      el.className = cls;
      el.append(...kids);
      return el;
    };
    const player = block('ytc-pv-player');
    const fillMode = on && !auto && !oneColumn ? watchPlayerInUse() : 'default';
    const width = (document.documentElement.clientWidth * shown) / 100 - 32;
    const height = watchFixedHeight(fillMode, width);
    if (height) {
      // High is drawn like Width only, a lower player in proportion, and one as tall as the window allows fills the preview
      const high = watchFixedHeight('high', width);
      const drawn = height <= high ? (40 * height) / high : 40 + (22 * (height - high)) / (watchHeightLimit() - high);
      player.style.flex = `0 0 ${Math.round(drawn)}px`;
    } else if (fillMode === 'default') {
      player.style.width = '76%';
      player.style.margin = '0 auto';
    } else if (fillMode === 'width') {
      player.style.width = '100%';
      player.style.flex = '0 0 40px';
      player.style.margin = 'auto 0';
    } else if (fillMode === 'height') {
      player.style.width = '76%';
      player.style.margin = '0 auto';
      player.style.flex = '1 1 auto';
    }
    const main = block('ytc-pv-main', player, block('ytc-pv-line'), block('ytc-pv-line'));
    main.style.flexBasis = `${shown}%`;
    const side = block('ytc-pv-side', ...Array.from({ length: 4 }, () => block('ytc-pv-rel')));
    box.replaceChildren(main, side);
    if (!on) note.textContent = 'Off. YouTube sets the widths.';
    else if (oneColumn) note.textContent = 'Not used. This window shows one column.';
    else if (auto) note.textContent = used ? `YouTube's own widths, ${splitLabel(used)} here.` : "YouTube's own widths.";
    else if (limited) note.textContent = `Using ${splitLabel(used)}. This window is too narrow for ${splitLabel(want)}.`;
    else note.textContent = `Using ${splitLabel(used)} in this window.`;
  }

  function drawGridPreview(box, columns) {
    box.style.gridTemplateColumns = `repeat(${columns},1fr)`;
    box.replaceChildren(
      ...Array.from({ length: columns * 4 }, () => {
        const card = document.createElement('span');
        card.className = 'ytc-pv-card';
        return card;
      })
    );
  }

  function drawShortsGridPreview(box, columns) {
    box.style.gridTemplateColumns = `repeat(${columns},1fr)`;
    box.replaceChildren(
      ...Array.from({ length: columns }, () => {
        const card = document.createElement('span');
        card.className = 'ytc-pv-short-card';
        return card;
      })
    );
  }

  function panelHeader(titleText, onBack, crumb, onClose = closePanel) {
    const bar = document.createElement('div');
    bar.className = onBack ? 'ytc-header with-back' : 'ytc-header';
    if (onBack) {
      const back = document.createElement('button');
      back.type = 'button';
      back.className = 'ytc-back';
      back.setAttribute('aria-label', 'Back');
      back.textContent = '\u2190';
      back.addEventListener('click', onBack);
      bar.append(back);
    } else {
      const spacer = document.createElement('span');
      spacer.className = 'ytc-spacer';
      spacer.setAttribute('aria-hidden', 'true');
      bar.append(spacer);
    }
    const wrap = document.createElement('div');
    wrap.className = 'ytc-title-wrap';
    if (crumb) {
      const c = document.createElement('span');
      c.className = 'ytc-crumb';
      c.textContent = crumb;
      wrap.append(c);
    }
    const title = document.createElement('h2');
    title.textContent = titleText;
    wrap.append(title);
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'ytc-close';
    close.setAttribute('aria-label', 'Close');
    close.textContent = '\u00d7';
    close.addEventListener('click', onClose);
    bar.append(wrap, close);
    return bar;
  }

  function backToHub() {
    armedFeature = null;
    resetArmed = false;
    armedMark = null;
    panelState.view = 'hub';
    render();
  }

  // Back and Escape on a sub-view. One opened from another page goes back there, where the user left it
  function leaveSub() {
    const parent = featureById(panelState.feature)?.subsections.find((s) => s.id === panelState.sub)?.parent;
    panelState.view = parent ? 'sub' : 'settings';
    panelState.sub = parent || null;
    render();
    if (parent) document.getElementById('ytc-panel').scrollTop = panelState.parentTop;
  }

  const chevron = () => {
    const mark = document.createElement('span');
    mark.className = 'ytc-chevron';
    mark.setAttribute('aria-hidden', 'true');
    mark.textContent = '\u203a';
    return mark;
  };

  // Circular arrow, built with DOM calls so it works under Trusted Types
  const reloadIcon = () => {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    for (const d of ['M3 12a9 9 0 1 0 3-6.7', 'M3 4v5h5']) {
      const path = document.createElementNS(ns, 'path');
      path.setAttribute('d', d);
      svg.append(path);
    }
    return svg;
  };

  // Reset rows: grey label with a reset icon, red and bold while waiting for the second click
  function resetButton(text, armed) {
    const button = document.createElement('button');
    button.type = 'button';
    button.append(reloadIcon(), document.createElement('span'));
    setResetButton(button, text, armed);
    return button;
  }
  function setResetButton(button, text, armed) {
    button.className = armed ? 'ytc-reset ytc-reset-armed' : 'ytc-reset';
    button.lastChild.textContent = text;
  }

  // One row per slider: name (click to switch the slider off), range, value (click to type), reset.
  // o.cur() gives the filter shown, o.commit(next, store) takes a change (store is false while dragging),
  // o.after() runs once a row has redrawn, and o.locked shows the values without letting them change
  function vfSliderRows(box, o) {
    for (const p of VF_PARAMS) {
      const off = vfIsOff(o.cur(), p.key);
      const row = document.createElement('div');
      row.className = 'ytc-vf-srow';
      const nameBtn = document.createElement('button');
      nameBtn.type = 'button';
      nameBtn.className = 'ytc-vf-sname';
      nameBtn.setAttribute('aria-pressed', String(!off));
      nameBtn.title = `Click to toggle ${p.label}`;
      nameBtn.textContent = p.label;
      const input = document.createElement('input');
      input.type = 'range';
      input.id = `${o.prefix}${p.key}`;
      input.min = String(p.min);
      input.max = String(p.max);
      input.step = String(p.step);
      vfPaintSlider(row, input, p, o.cur());
      input.setAttribute('aria-label', p.label);
      const valBtn = document.createElement('button');
      valBtn.type = 'button';
      valBtn.className = 'ytc-vf-sval';
      valBtn.title = `Click to type ${p.label}`;
      valBtn.textContent = vfFormat(p, o.cur()[p.key]);
      const rstBtn = document.createElement('button');
      rstBtn.type = 'button';
      rstBtn.className = 'ytc-vf-srst';
      rstBtn.setAttribute('aria-label', `Reset ${p.label}`);
      rstBtn.title = `Reset ${p.label}`;
      rstBtn.textContent = '↺';
      rstBtn.disabled = !off && o.cur()[p.key] === p.def;
      const syncRow = () => {
        const muted = vfIsOff(o.cur(), p.key);
        vfPaintSlider(row, input, p, o.cur());
        nameBtn.setAttribute('aria-pressed', String(!muted));
        valBtn.textContent = vfFormat(p, o.cur()[p.key]);
        rstBtn.disabled = !muted && o.cur()[p.key] === p.def;
        o.after();
      };
      const update = (v, store = true) => {
        const nextDisabled = (o.cur().disabled || []).filter((k) => k !== p.key);
        o.commit({ ...o.cur(), [p.key]: v, disabled: nextDisabled }, store);
        syncRow();
      };
      nameBtn.addEventListener('click', () => {
        const nextDisabled = new Set(o.cur().disabled || []);
        if (nextDisabled.has(p.key)) nextDisabled.delete(p.key);
        else nextDisabled.add(p.key);
        o.commit({ ...o.cur(), disabled: [...nextDisabled] });
        syncRow();
      });
      input.addEventListener('input', () => update(Number(input.value), false));
      input.addEventListener('change', () => update(Number(input.value)));
      valBtn.addEventListener('click', () => {
        const numIn = document.createElement('input');
        numIn.type = 'number';
        numIn.className = 'ytc-vf-snum';
        numIn.min = String(p.min);
        numIn.max = String(p.max);
        numIn.step = String(p.step);
        numIn.value = String(o.cur()[p.key]);
        let done = false;
        const finish = (commit) => {
          if (done) return;
          done = true;
          const rawVal = numIn.value.trim();
          const parsed = rawVal === '' ? NaN : Number(rawVal);
          numIn.replaceWith(valBtn);
          if (commit && Number.isFinite(parsed)) update(parsed);
        };
        numIn.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); finish(true); }
          else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
        });
        numIn.addEventListener('blur', () => finish(true));
        valBtn.replaceWith(numIn);
        numIn.focus();
        numIn.select();
      });
      rstBtn.addEventListener('click', () => update(p.def));
      row.append(nameBtn, input, valBtn, rstBtn);
      if (o.locked) {
        row.classList.add('is-locked');
        nameBtn.title = '';
        valBtn.title = '';
        for (const control of [nameBtn, input, valBtn, rstBtn]) control.disabled = true;
      }
      box.append(row);
    }
  }

  // ---------- Video Filter backup: Export and Import ----------

  // Same cards as the root Backup, holding only Global Default, Shorts Default, the saved videos and the user's presets
  function renderVfBackup(panel, feature) {
    const back = () => {
      panelState.vfBackup = null;
      render();
      panel.focus({ preventScroll: true });
    };
    const el = bkEl;
    const button = bkButton;
    panel.textContent = '';

    if (panelState.vfBackup === 'export') {
      panel.append(panelHeader('Export', back, `${feature.short} \u203a Backup`));
      panel.setAttribute('aria-label', 'Export');
      renderExportCard(panel, {
        prefix: 'ytc-vf-',
        listId: 'ytc-vfexp',
        title: 'Select what to export',
        items: vfBackupItems(),
        make: vfBackupExport,
        fileName: 'youtube-custom-collection-video-filter',
        cls: 'ytc-vf-bk',
      });
      return;
    }

    panel.append(panelHeader('Import', back, `${feature.short} \u203a Backup`));
    panel.setAttribute('aria-label', 'Import');
    panel.append(el('div', 'ytc-bk-warn', 'Import adds what is new. Where the preview says "Replaces yours", Import asks for a second click first.'));
    const source = renderSourceCard(panel, {
      prefix: 'ytc-vf-',
      idleHint: 'Also reads the filters inside a full Custom Collection backup.',
      onChange: () => renderPreview(),
    });

    // Both replace toggles, kept while the same text is previewed so redraws keep them
    const opts = { videos: false, presets: false };
    let lastRaw = null;
    const setLines = (node, lines) => {
      node.textContent = '';
      for (const line of lines) node.append(el('div', '', line));
    };

    // keep: the choices, open details, search, scroll and focus to carry over when a toggle redraws the preview
    function renderPreview(keep = null) {
      importDisarm = null;
      const panelTop = panel.scrollTop;
      source.preview.textContent = '';
      const raw = source.read();
      if (raw !== lastRaw) {
        lastRaw = raw;
        opts.videos = false;
        opts.presets = false;
        keep = null;
      }
      if (!raw.trim()) return;
      const parsed = vfBackupParse(raw);
      if (parsed.error) {
        source.error(parsed.error);
        return;
      }
      const rows = vfBackupPlan(parsed, opts);
      // Global Default and Shorts Default rows that would replace something of the user's
      const swapRows = rows.filter((r) => r.kind === 'default' && r.swap);
      const vRow = rows.find((r) => r.kind === 'videos');
      const vList = vRow ? vRow.list : [];
      const free = vRow ? vRow.free : 0;
      const swappable = vList.filter((v) => v.kind === 'saved').length;
      const presetRows = rows.filter((r) => r.kind === 'preset');
      // A replaced preset keeps its place, so only added presets need a free one
      const places = VF_PRESET_LIMIT - vfReadPresets().length;
      const nothingNew = rows.every((r) => r.heading || r.off);
      const canPick = (v) => v.kind === 'new' || (opts.videos && v.kind === 'saved');
      const sameSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
      // The selection the preview opens with, and the one Select all and the Saved videos box go back to:
      // new videos (newest first) and added presets only as far as free places go
      const fitPicks = () => {
        const out = new Set();
        let room = free;
        for (const v of vList) if (v.kind === 'new' ? room-- > 0 : canPick(v)) out.add(v.id);
        return out;
      };
      const fitRows = () => {
        const out = new Set();
        let room = places;
        for (const r of rows) {
          if (r.heading || r.off || r.kind === 'videos') continue;
          if (r.mode === 'add' && room-- <= 0) continue;
          out.add(r.id);
        }
        return out;
      };
      const rowIds = new Set(rows.filter((r) => !r.heading && !r.off && r.kind !== 'videos').map((r) => r.id));
      const checked = keep ? new Set([...keep.checked].filter((id) => rowIds.has(id))) : fitRows();
      const picks = keep ? keep.picks : fitPicks();
      const pickedSet = () => new Set(vList.filter((v) => canPick(v) && picks.has(v.id)).map((v) => v.id));
      let query = keep ? keep.query : '';
      const refs = {};
      let countLine = null;
      let listBox = null;
      const vEls = [];

      const card = el('div', 'ytc-bk-card ytc-vf-bk');
      card.id = 'ytc-vf-import-preview';
      const head = el('div', 'ytc-bk-head');
      const all = button('ytc-vf-import-all', 'ytc-bk-link', 'Deselect all');
      head.append(el('span', 'ytc-bk-title', 'Import preview (not applied yet)'), all);
      // One fixed slot for why Import is off and for entries that were left out
      const hint = el('p', 'ytc-bk-hint');
      hint.id = 'ytc-vf-import-hint';
      const applyBtn = button('ytc-vf-import', 'ytc-bk-btn is-primary', '');
      let armed = false;

      const sync = () => {
        armed = false;
        importDisarm = null;
        applyBtn.classList.remove('is-armed');
        const pickedNew = vList.filter((v) => v.kind === 'new' && picks.has(v.id)).length;
        const pickedOld = opts.videos ? vList.filter((v) => v.kind === 'saved' && picks.has(v.id)).length : 0;
        if (pickedNew + pickedOld) checked.add('videos');
        else checked.delete('videos');
        const overVideos = pickedNew - free;
        const overPresets = presetRows.filter((r) => !r.off && r.mode === 'add' && checked.has(r.id)).length - places;
        for (const r of swapRows) {
          if (!refs[r.id]) continue;
          const on = checked.has(r.id);
          refs[r.id].cnt.textContent = on ? 'Replaces yours' : 'Keeps yours';
          setLines(refs[r.id].det, on ? [`Replaces your ${r.label}.`, vfSummarize(parsed[r.id])] : [`Your ${r.label} is kept.`]);
        }
        if (refs.videos) {
          const v = refs.videos;
          const open = vList.filter(canPick);
          const n = open.filter((x) => picks.has(x.id)).length;
          v.cb.disabled = !open.length;
          v.cb.checked = n > 0 && n === open.length;
          v.cb.indeterminate = n > 0 && n < open.length;
          v.item.classList.toggle('is-off', !open.length);
          const newTotal = vList.filter((x) => x.kind === 'new').length;
          const parts = [];
          if (newTotal) parts.push(pickedNew === newTotal ? `${newTotal} new` : `${pickedNew} of ${newTotal} new`);
          if (opts.videos && swappable) parts.push(pickedOld === swappable ? `${swappable} replaced` : `${pickedOld} of ${swappable} replaced`);
          else if (vList.length > newTotal) parts.push(`${vList.length - newTotal} already saved`);
          v.cnt.textContent = parts.join(', ');
          countLine.textContent = `${vfPlural(pickedNew, 'new video')} checked, ${vfPlural(free, 'place')} free.${overVideos > 0 ? ` Uncheck ${overVideos}.` : ''}`;
          countLine.classList.toggle('is-warn', overVideos > 0);
          for (const [x, cb] of vEls) cb.checked = canPick(x) && picks.has(x.id);
        }
        // A status cut short at narrow widths stays readable on hover
        for (const id of Object.keys(refs)) refs[id].cnt.title = refs[id].cnt.textContent;
        const count = checked.size;
        applyBtn.disabled = !count || overVideos > 0 || overPresets > 0;
        applyBtn.textContent = nothingNew ? 'Nothing new to import' : count ? `Import ${vfPlural(count, 'checked item')}` : 'Select at least one item';
        if (overVideos > 0) {
          hint.textContent = free > 0
            ? `Only ${vfPlural(free, 'video place')} ${free === 1 ? 'is' : 'are'} free. Uncheck ${vfPlural(overVideos, 'video')}.`
            : `All ${VF_LIMIT} video places are taken. Uncheck ${vfPlural(overVideos, 'video')}.`;
        } else if (overPresets > 0) {
          hint.textContent = places > 0
            ? `Only ${places} of ${VF_PRESET_LIMIT} preset places ${places === 1 ? 'is' : 'are'} free. Uncheck ${vfPlural(overPresets, 'preset')}.`
            : `All ${VF_PRESET_LIMIT} preset places are taken. Uncheck ${vfPlural(overPresets, 'preset')}.`;
        } else {
          hint.textContent = parsed.skipped ? `${parsed.skipped} invalid ${parsed.skipped === 1 ? 'entry' : 'entries'} will be skipped.` : '';
        }
        const fitR = fitRows();
        const fitP = fitPicks();
        all.disabled = !fitR.size && !fitP.size;
        const rowsNow = new Set([...checked].filter((id) => id !== 'videos'));
        all.textContent = !all.disabled && sameSet(rowsNow, fitR) && sameSet(pickedSet(), fitP) ? 'Deselect all' : 'Select all';
      };

      const switchRow = (id, text, on, inItem, onClick) => {
        const b = button(id, inItem ? 'ytc-vf-itoggle is-in' : 'ytc-vf-itoggle', '');
        b.setAttribute('aria-pressed', String(on));
        const track = el('span', 'ytc-switch');
        track.setAttribute('aria-hidden', 'true');
        b.append(el('span', 'ytc-vf-itoggle-text', text), track);
        b.addEventListener('click', onClick);
        return b;
      };
      // A toggle changes what rows say, so the preview is drawn again with everything else kept
      const redraw = (focusId) => {
        const open = new Set(Object.keys(refs).filter((id) => refs[id].exp.getAttribute('aria-expanded') === 'true'));
        renderPreview({ checked, picks, open, query, scroll: listBox ? listBox.scrollTop : 0, focusId });
      };

      const vStatus = { new: 'New', saved: opts.videos ? 'Replaces yours' : 'Already saved', same: 'Same as yours' };
      const drawVideos = () => {
        listBox.textContent = '';
        vEls.length = 0;
        const q = query.trim().toLowerCase();
        const shown = q ? vList.filter((v) => (v.entry.title || '').toLowerCase().includes(q) || v.id.toLowerCase().includes(q)) : vList;
        if (!shown.length) {
          listBox.append(el('p', 'ytc-vf-inone', `No videos match "${query.trim()}".`));
          return;
        }
        for (const v of shown) {
          const can = canPick(v);
          const title = v.entry.title || v.id;
          const row = el('label', can ? 'ytc-vf-iv' : 'ytc-vf-iv is-off');
          row.title = title;
          const cb = el('input', 'ytc-bk-cb');
          cb.type = 'checkbox';
          cb.id = `ytc-vfimp-v-${v.id}`;
          cb.disabled = !can;
          cb.addEventListener('change', () => {
            if (cb.checked) picks.add(v.id);
            else picks.delete(v.id);
            sync();
          });
          row.append(cb, el('span', 'ytc-vf-iv-title', title), el('span', 'ytc-vf-iv-st', vStatus[v.kind]));
          listBox.append(row);
          vEls.push([v, cb]);
        }
      };

      for (const r of rows) {
        if (r.heading) continue;
        if (keep && keep.open.has(r.id)) r.open = true;
        r.decorate = (p) => { refs[r.id] = p; };
      }
      if (vRow) {
        // Partly or not checked: everything that fits. Already everything that fits: nothing
        vRow.onCheck = () => {
          const fit = fitPicks();
          const same = sameSet(pickedSet(), fit);
          for (const v of vList) picks.delete(v.id);
          if (!same) for (const id of fit) picks.add(id);
        };
        vRow.decorate = (p) => {
          refs.videos = p;
          p.det.classList.add('ytc-vf-idet');
          if (swappable) {
            p.irow.after(switchRow('ytc-vf-import-rv', 'Replace videos you already saved', opts.videos, true, () => {
              opts.videos = !opts.videos;
              for (const v of vList) {
                if (v.kind !== 'saved') continue;
                if (opts.videos) picks.add(v.id);
                else picks.delete(v.id);
              }
              redraw('ytc-vf-import-rv');
            }));
          }
          countLine = el('p', 'ytc-vf-icount');
          p.det.append(countLine);
          if (vList.length > 5) {
            const srow = el('div', 'ytc-vf-isearch');
            const lab = el('label', '', 'Search');
            lab.htmlFor = 'ytc-vf-import-search';
            const input = el('input', 'ytc-vf-search');
            input.type = 'search';
            input.id = 'ytc-vf-import-search';
            input.placeholder = 'Title or video ID';
            input.value = query;
            input.addEventListener('input', () => {
              query = input.value;
              drawVideos();
              sync();
            });
            srow.append(lab, input);
            p.det.append(srow);
          }
          // Over five videos the box keeps one height, so typing a search never moves what is below
          listBox = el('div', vList.length > 5 ? 'ytc-vf-ilist is-fixed' : 'ytc-vf-ilist');
          p.det.append(listBox);
          drawVideos();
        };
      }
      const shown = [];
      for (const r of rows) {
        shown.push(r);
        if (r.heading && presetRows.some((x) => x.clash)) {
          const wrap = el('div', 'ytc-bk-item ytc-vf-iopt');
          wrap.append(switchRow('ytc-vf-import-rp', 'Replace your presets that have the same name', opts.presets, false, () => {
            opts.presets = !opts.presets;
            redraw('ytc-vf-import-rp');
          }));
          shown.push({ node: wrap });
        }
      }

      all.addEventListener('click', () => {
        const clear = all.textContent === 'Deselect all';
        checked.clear();
        picks.clear();
        if (!clear) {
          for (const id of fitRows()) checked.add(id);
          for (const id of fitPicks()) picks.add(id);
        }
        for (const id of rowIds) if (refs[id]) refs[id].cb.checked = checked.has(id);
        sync();
      });

      const swaps = () => swapRows.filter((r) => checked.has(r.id)).length
        + (opts.videos ? vList.filter((v) => v.kind === 'saved' && picks.has(v.id)).length : 0)
        + presetRows.filter((r) => r.mode === 'replace' && !r.off && checked.has(r.id)).length;
      applyBtn.addEventListener('click', () => {
        if (applyBtn.disabled) return;
        // Replacing something of yours takes a second click; adding only does not
        const n = swaps();
        if (n && !armed) {
          armed = true;
          applyBtn.classList.add('is-armed');
          applyBtn.textContent = `Click again to replace ${n} of yours`;
          importDisarm = sync;
          return;
        }
        const message = vfBackupApply(parsed, rows, checked, picks, opts);
        notifyChange();
        // Drawn again from what is stored now: what was imported reads as already here
        renderPreview();
        source.status.textContent = message;
        panel.focus({ preventScroll: true });
      });
      applyBtn.addEventListener('blur', () => { if (armed) sync(); });

      const listEl = renderChecklist(shown, checked, sync, 'ytc-vfimp');
      card.append(head, listEl, hint, applyBtn);
      source.preview.append(card);
      sync();
      if (keep) {
        panel.scrollTop = panelTop;
        if (listBox) listBox.scrollTop = keep.scroll;
        if (keep.focusId) document.getElementById(keep.focusId)?.focus({ preventScroll: true });
      }
    }

    renderPreview();
    source.focus();
  }

  // ---------- Video Filter presets: one preset ----------

  // The preset open in the panel. Nothing is stored until Save preset
  let vfDraft = null;
  // id of a built-in preset or one of the user's; anything else starts a new one, optionally as a copy
  function vfOpenPreset(id, copyFrom = null) {
    const hit = vfAllPresets().find((p) => p.id === id);
    if (hit && !hit.own) vfDraft = { kind: 'builtin', id: hit.id, name: hit.label, values: vfNormalize(hit.values) };
    else if (hit) vfDraft = { kind: 'own', id: hit.id, name: hit.label, values: vfNormalize(hit.values), baseName: hit.label, baseValues: vfNormalize(hit.values) };
    else {
      vfDraft = {
        kind: 'new',
        id: '',
        name: copyFrom ? `${copyFrom.label} copy`.slice(0, VF_PRESET_NAME_MAX) : '',
        values: vfNormalize(copyFrom ? copyFrom.values : VF_NEUTRAL),
      };
    }
    vfDraft.saved = false;
    panelState.preset = vfDraft.id || 'new';
    render();
    document.getElementById('ytc-panel')?.focus({ preventScroll: true });
  }

  function renderVfPreset(panel, feature) {
    const d = vfDraft;
    const locked = d.kind === 'builtin';
    const leave = () => {
      panelState.preset = null;
      render();
      panel.focus({ preventScroll: true });
    };
    const title = d.kind === 'new' ? 'New preset' : d.kind === 'own' ? d.baseName : d.name;
    panel.textContent = '';
    const desc = document.createElement('p');
    desc.className = 'ytc-desc';
    desc.textContent = locked
      ? 'Built-in preset. It cannot be changed.'
      : d.kind === 'new' ? 'Name it and set the sliders. It joins the Preset menu.' : 'One of your presets. Pick it in the Preset menu.';
    panel.append(panelHeader(title, leave, `${feature.short} \u203a Presets`), desc, document.createElement('hr'));
    panel.setAttribute('aria-label', title);

    const box = document.createElement('div');
    box.className = 'ytc-vf-box ytc-vf-pbox';
    const nameRow = document.createElement('div');
    nameRow.className = 'ytc-vf-mode-row';
    const nameLab = document.createElement('label');
    nameLab.htmlFor = 'ytc-vf-pr-name';
    nameLab.textContent = 'Name';
    const nameIn = document.createElement('input');
    nameIn.type = 'text';
    nameIn.id = 'ytc-vf-pr-name';
    nameIn.className = 'ytc-vf-pinput';
    nameIn.maxLength = VF_PRESET_NAME_MAX;
    nameIn.autocomplete = 'off';
    nameIn.spellcheck = false;
    nameIn.value = d.name;
    nameIn.disabled = locked;
    nameIn.setAttribute('aria-describedby', 'ytc-vf-pr-note');
    nameRow.append(nameLab, nameIn);
    box.append(nameRow);

    // One row under the sliders: Delete on the left, the reason Save is off, then Save
    const acts = document.createElement('div');
    acts.className = 'ytc-acts ytc-vf-pacts';
    const note = document.createElement('span');
    note.id = 'ytc-vf-pr-note';
    note.className = 'ytc-vf-pnote';
    note.setAttribute('role', 'status');
    const pill = (id, text, cls) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.id = id;
      b.className = cls ? `ytc-pill ${cls}` : 'ytc-pill';
      const label = document.createElement('span');
      label.textContent = text;
      b.append(label);
      return b;
    };
    let sync = () => {};
    vfSliderRows(box, {
      prefix: 'ytc-vf-pr-',
      cur: () => d.values,
      commit: (next) => {
        d.values = vfNormalize(next);
        d.saved = false;
        sync();
      },
      after: () => {},
      locked,
    });

    if (locked) {
      const copy = pill('ytc-vf-pr-copy', 'Copy to a new preset');
      const full = vfReadPresets().length >= VF_PRESET_LIMIT;
      copy.disabled = full;
      if (full) copy.title = `${VF_PRESET_LIMIT} presets reached`;
      copy.addEventListener('click', () => vfOpenPreset('', { label: d.name, values: d.values }));
      acts.append(note, copy);
    } else {
      const save = pill('ytc-vf-pr-save', 'Save preset', 'is-primary');
      sync = () => {
        const problem = vfPresetProblem(d.name, d.values, d.id);
        const changed = d.kind === 'new' || vfCleanName(d.name) !== d.baseName || !vfEqual(d.values, d.baseValues);
        save.disabled = problem.block || !changed;
        note.textContent = d.saved ? 'Saved.' : problem.text;
        note.classList.toggle('is-ok', d.saved);
      };
      save.addEventListener('click', () => {
        if (save.disabled) return;
        d.id = vfStorePreset(d.id, d.name, d.values);
        d.kind = 'own';
        d.name = vfCleanName(d.name);
        d.baseName = d.name;
        d.baseValues = vfNormalize(d.values);
        d.saved = true;
        panelState.preset = d.id;
        notifyChange();
        render();
        panel.focus({ preventScroll: true });
      });
      nameIn.addEventListener('input', () => {
        d.name = nameIn.value;
        d.saved = false;
        sync();
      });
      nameIn.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        save.click();
      });
      if (d.kind === 'own') {
        const del = pill('ytc-vf-pr-del', 'Delete preset', 'ytc-vf-pdel');
        let armed = false;
        del.addEventListener('click', () => {
          if (!armed) {
            armed = true;
            del.classList.add('is-armed');
            del.firstChild.textContent = 'Click again to delete';
            return;
          }
          vfDeletePreset(d.id);
          notifyChange();
          leave();
        });
        acts.append(del);
      }
      acts.append(note, save);
      sync();
    }
    panel.append(box, acts);
  }

  function notifyChange() {
    document.dispatchEvent(new Event('ytc-change'));
  }

  function render(preserveFocus = false) {
    const panel = document.getElementById('ytc-panel');
    if (!panel || !panelState) return;
    if (panelState.view !== 'sub' || panelState.sub !== 'vf-presets' || !panelState.preset) {
      panelState.preset = null;
      vfDraft = null;
    }
    if (panelState.view !== 'sub' || panelState.sub !== 'vf-backup') panelState.vfBackup = null;
    panel.classList.toggle('ytc-bm-mode', panelState.view === 'list');
    panel.classList.toggle('ytc-ra-mode', panelState.view === 'reapply');
    panel.classList.remove('ytc-foot-mode');
    if (panelState.view === 'hub') {
      renderHub(panel);
      return;
    }
    if (panelState.view === 'reapply') {
      renderReapply(panel);
      return;
    }
    if (panelState.view === 'diagnostics') {
      renderDiagnostics(panel);
      return;
    }
    if (panelState.view === 'backup') {
      renderBackup(panel);
      return;
    }
    if (panelState.view === 'list') {
      renderMarkList(panel, preserveFocus);
      return;
    }
    if (panelState.view === 'featureBackup') {
      renderFeatureBackup(panel);
      return;
    }
    const feature = featureById(panelState.feature);
    if (!feature) {
      // Nothing valid to show: fall back to the hub rather than leaving stale rows
      panel.textContent = '';
      renderHub(panel);
      return;
    }
    if (panelState.view === 'sub') {
      const sub = feature.subsections?.find((s) => s.id === panelState.sub);
      if (!sub) {
        panelState.view = 'settings';
        render();
        return;
      }
      if (sub.id === 'vf-presets' && panelState.preset && vfDraft) {
        renderVfPreset(panel, feature);
        return;
      }
      if (sub.id === 'vf-backup' && panelState.vfBackup) {
        renderVfBackup(panel, feature);
        return;
      }
      panel.textContent = '';
      const bar = panelHeader(sub.title, leaveSub, sub.parent ? feature.subsections.find((s) => s.id === sub.parent).title : feature.short);
      const desc = document.createElement('p');
      desc.className = 'ytc-desc';
      desc.textContent = sub.desc;
      panel.append(bar, desc, document.createElement('hr'));
      panel.setAttribute('aria-label', sub.title);

      // Global Default and Shorts Default are one page: a Preset menu and the sliders. Shorts Default has its
      // toggle on top, and Use Global Default as its first preset until Shorts get a filter of their own
      if (sub.id === 'vf-global' || sub.id === 'vf-shorts') {
        const shorts = sub.id === 'vf-shorts';
        const toggle = shorts ? rowOf('vfShorts') : null;
        const on = !toggle || read(toggle);
        if (toggle) {
          panel.append(settingRow(toggle.label, '', () => {
            put(toggle.key, !read(toggle));
            notifyChange();
            render();
          }, on, toggle.sub));
        }
        const box = document.createElement('div');
        box.className = 'ytc-vf-box';
        let cur = (shorts && vfReadShortsOwn()) || vfReadGlobal();
        let own = !shorts || !!vfReadShortsOwn();
        // The page behind the panel follows, unless it has a filter of its own or unsaved changes
        const showOnPage = (values) => {
          const follows = shorts ? vfShortsWanted() : vfPageId() && !vfReadOwn();
          if (follows && !vfLive.dirty) vfLive.values = { ...values };
          vfApply();
        };
        const commit = (next, store = true) => {
          cur = vfNormalize(next);
          own = true;
          if (store) (shorts ? vfWriteShorts : vfWriteGlobal)(cur);
          showOnPage(cur);
          if (store && document.getElementById('ytc-vf-popover')) vfRenderPopover();
        };
        const modeRow = document.createElement('div');
        modeRow.className = 'ytc-vf-mode-row';
        const modeLab = document.createElement('label');
        modeLab.htmlFor = shorts ? 'ytc-vf-s-mode' : 'ytc-vf-g-mode';
        modeLab.textContent = 'Preset';
        const modeSelect = document.createElement('select');
        modeSelect.id = modeLab.htmlFor;
        labelWorksControl(modeLab, modeSelect);
        modeSelect.className = 'ytc-ctl-select';
        modeSelect.setAttribute('aria-label', `${sub.title} preset`);
        vfFillPresetSelect(modeSelect, shorts ? [['global', 'Use Global Default']] : []);
        const syncMode = () => {
          modeSelect.value = own ? vfDetectMode(cur, false) : 'global';
          modeSelect.classList.toggle('is-changed', modeSelect.value !== (shorts ? 'global' : 'neutral'));
        };
        syncMode();
        holdSelectWidth(modeSelect);
        modeSelect.addEventListener('change', () => {
          if (modeSelect.value === 'custom') return;
          if (modeSelect.value === 'global') {
            vfClearShorts();
            showOnPage(vfReadGlobal());
            render();
            return;
          }
          const preset = vfAllPresets().find((pr) => pr.id === modeSelect.value);
          if (!preset) return;
          commit(preset.values);
          render();
        });
        modeRow.append(modeLab, modeSelect);
        box.append(modeRow);
        vfSliderRows(box, { prefix: shorts ? 'ytc-vf-s-' : 'ytc-vf-g-', cur: () => cur, commit, after: syncMode });
        if (!on) setRowDisabled(box, true);
        panel.append(box);
        return;
      }

      if (sub.id === 'vf-backup') {
        const videos = Object.keys(vfReadVideos()).length;
        const mine = vfReadPresets().length;
        const holds = [videos ? vfPlural(videos, 'video') : '', mine ? vfPlural(mine, 'preset') : ''].filter(Boolean).join(', ');
        const nav = (label, value, to) => {
          const btn = settingRow(label, value, () => {
            panelState.vfBackup = to;
            render();
          });
          btn.append(chevron());
          return btn;
        };
        const expRow = nav('Export', holds || 'Global Default', 'export');
        panel.append(expRow, nav('Import', 'File or JSON', 'import'));
        return;
      }

      if (sub.id === 'vf-presets') {
        const mine = vfReadPresets();
        const section = (text) => {
          const p = document.createElement('p');
          p.className = 'ytc-section';
          p.textContent = text;
          return p;
        };
        // The name keeps up to half the row; the short codes take the rest and end in an ellipsis
        const presetRow = (id, name, values) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'ytc-vf-prow';
          const label = document.createElement('span');
          label.textContent = name;
          const codes = document.createElement('span');
          codes.className = 'ytc-value';
          codes.textContent = vfShortSummary(values);
          btn.title = vfSummarize(values);
          btn.append(label, codes, chevron());
          btn.addEventListener('click', () => vfOpenPreset(id));
          return btn;
        };
        panel.append(section('Built-in'));
        for (const p of VF_PRESETS) panel.append(presetRow(p.id, p.label, vfNormalize({ ...VF_NEUTRAL, ...p.values })));
        const head = document.createElement('div');
        head.className = 'ytc-vf-phead';
        const count = document.createElement('span');
        count.id = 'ytc-vf-pcount';
        count.textContent = `Your presets · ${mine.length} of ${VF_PRESET_LIMIT}`;
        const add = document.createElement('button');
        add.type = 'button';
        add.id = 'ytc-vf-pnew';
        add.className = 'ytc-pill';
        add.textContent = '+ New preset';
        add.disabled = mine.length >= VF_PRESET_LIMIT;
        if (add.disabled) add.title = `${VF_PRESET_LIMIT} presets reached`;
        add.addEventListener('click', () => vfOpenPreset(''));
        head.append(count, add);
        panel.append(head);
        if (!mine.length) {
          const none = document.createElement('p');
          none.className = 'ytc-empty';
          none.textContent = 'None yet. Make one here, or with Save filter in the player.';
          panel.append(none);
        }
        for (const p of mine) panel.append(presetRow(p.id, p.name, p));
        return;
      }

      if (sub.id === 'vf-videos') {
        const allEntries = Object.entries(vfReadVideos());
        if (!allEntries.length) {
          const empty = document.createElement('p');
          empty.className = 'ytc-empty';
          empty.textContent = 'No per-video filters saved yet. Use the Video Filter button in the player to save one.';
          panel.append(empty);
        } else {
          const vbar = document.createElement('div');
          vbar.className = 'ytc-vf-vbar';
          const search = document.createElement('input');
          search.type = 'search';
          search.id = 'ytc-vf-vsearch';
          search.className = 'ytc-vf-search';
          search.placeholder = 'Title, ID, or filter';
          search.setAttribute('aria-label', 'Search saved videos');
          search.value = vfPanelFilter.query;

          const sortSel = document.createElement('select');
          sortSel.id = 'ytc-vf-vsort';
          sortSel.className = 'ytc-vf-select';
          sortSel.setAttribute('aria-label', 'Sort saved videos');
          for (const [val, label] of [
            ['newest', 'Newest saved'],
            ['oldest', 'Oldest saved'],
            ['az', 'Title A-Z'],
            ['za', 'Title Z-A'],
          ]) {
            const opt = document.createElement('option');
            opt.value = val;
            opt.textContent = label;
            sortSel.append(opt);
          }
          sortSel.value = vfPanelFilter.sort;
          const fieldLabel = (forId, text) => {
            const lab = document.createElement('label');
            lab.className = 'ytc-vf-vlabel';
            lab.htmlFor = forId;
            lab.textContent = text;
            return lab;
          };
          vbar.append(fieldLabel(search.id, 'Search'), search, fieldLabel(sortSel.id, 'Sort'), sortSel);
          panel.append(vbar);

          const listBox = document.createElement('div');
          listBox.id = 'ytc-vf-vlist';
          panel.append(listBox);

          const drawList = () => {
            listBox.textContent = '';
            const q = vfPanelFilter.query.trim().toLowerCase();
            let filtered = Object.entries(vfReadVideos());
            if (q) {
              filtered = filtered.filter(([id, entry]) =>
                id.toLowerCase().includes(q) ||
                (entry.title || '').toLowerCase().includes(q) ||
                vfSummarize(entry).toLowerCase().includes(q)
              );
            }
            filtered.sort((a, b) => {
              if (vfPanelFilter.sort === 'oldest') return (a[1].at || 0) - (b[1].at || 0);
              if (vfPanelFilter.sort === 'az') return (a[1].title || a[0]).localeCompare(b[1].title || b[0], 'en', { sensitivity: 'base' });
              if (vfPanelFilter.sort === 'za') return (b[1].title || b[0]).localeCompare(a[1].title || a[0], 'en', { sensitivity: 'base' });
              return (b[1].at || 0) - (a[1].at || 0);
            });
            if (!filtered.length) {
              const none = document.createElement('p');
              none.className = 'ytc-empty';
              none.textContent = 'No matching saved videos.';
              listBox.append(none);
              return;
            }
            for (const [id, entry] of filtered) {
              const item = document.createElement('div');
              item.className = 'ytc-vf-vitem';
              const info = document.createElement('div');
              info.className = 'ytc-vf-vinfo';
              const t = document.createElement('div');
              t.className = 'ytc-vf-vtitle';
              t.textContent = entry.title || id;
              const m = document.createElement('div');
              m.className = 'ytc-vf-vmeta';
              m.textContent = `${id} · ${vfSummarize(entry)}`;
              info.append(t, m);
              const rm = document.createElement('button');
              rm.type = 'button';
              rm.className = 'ytc-vf-vrm';
              rm.textContent = 'Remove';
              rm.addEventListener('click', () => {
                vfDeleteVideo(id);
                notifyChange();
                if (!Object.keys(vfReadVideos()).length) render();
                else drawList();
              });
              item.append(info, rm);
              listBox.append(item);
            }
          };

          search.addEventListener('input', () => {
            vfPanelFilter.query = search.value;
            drawList();
          });
          sortSel.addEventListener('change', () => {
            vfPanelFilter.sort = sortSel.value;
            drawList();
          });
          drawList();

          const clearAll = document.createElement('button');
          clearAll.type = 'button';
          clearAll.className = 'ytc-reset';
          clearAll.textContent = 'Clear all saved videos';
          let clearArmed = false;
          clearAll.addEventListener('click', () => {
            if (!clearArmed) {
              clearArmed = true;
              clearAll.className = 'ytc-reset ytc-reset-armed';
              clearAll.textContent = 'Click again to clear all saved videos';
              return;
            }
            vfWriteVideos({});
            vfPanelFilter.query = '';
            notifyChange();
            render();
          });
          panel.append(document.createElement('hr'), clearAll);
        }
        return;
      }

      if (feature.id === 'shorts') {
        const shToggle = (label, pressed, onClick, opts = {}) => {
          const btn = settingRow(label, '', onClick, pressed, opts.sub);
          if (opts.disabled) setRowDisabled(btn, true);
          return btn;
        };
        // These views redraw on change, so the control that was used gets its focus back
        const shSelect = (id, label, key, options, opts = {}) => {
          const setting = sub.rows.find((r) => r.key === key);
          const row = controlRow(id, label, selectControl(id, options, read(setting), setting.def, (v) => {
            put(key, v);
            notifyChange();
            render();
            document.getElementById(id)?.focus({ preventScroll: true });
          }), opts);
          if (opts.disabled) setRowDisabled(row, true);
          return row;
        };
        const shSec = (text) => {
          const p = document.createElement('p');
          p.className = 'ytc-section';
          p.textContent = text;
          return p;
        };
        const buildShortsLayoutPreview = () => {
          const box = document.createElement('div');
          box.className = 'ytc-preview-box';
          box.setAttribute('aria-hidden', 'true');
          const layout = get('shortsLayout', 'off');
          const hideMeta = get('shortsHideVideoMeta', false) === true;
          const noAmbient = get('shortsNoAmbient', false) === true;
          const navBeside = get('shortsNavBesideVideo', false) === true;
          const descBtn = get('shortsDescBtn', false) === true;
          const makeP = (title) => {
            const p = document.createElement('div');
            p.className = 'ytc-pv-panel';
            const t = document.createElement('span');
            t.textContent = title;
            const l1 = document.createElement('span'); l1.className = 'ytc-pv-line';
            const l2 = document.createElement('span'); l2.className = 'ytc-pv-line'; l2.style.width = '75%';
            p.append(t, l1, l2);
            return p;
          };
          const vid = document.createElement('div');
          vid.className = `ytc-pv-video${noAmbient ? '' : ' is-ambient'}`;
          if (!hideMeta) {
            const m = document.createElement('div');
            m.className = 'ytc-pv-meta';
            vid.append(m);
          }
          box.append(vid);
          const acts = document.createElement('div');
          acts.className = 'ytc-pv-acts';
          if (navBeside) {
            const u = document.createElement('span'); u.className = 'ytc-pv-dot is-accent';
            const d = document.createElement('span'); d.className = 'ytc-pv-dot is-accent';
            acts.append(u, d);
          }
          for (let i = 0; i < 3; i++) {
            const dot = document.createElement('span');
            dot.className = `ytc-pv-dot${(i === 1 && (descBtn || layout === 'comments')) ? ' is-accent' : ''}`;
            acts.append(dot);
          }
          box.append(acts);
          if (layout === 'description') box.append(makeP('Desc'));
          if (layout === 'comments') box.append(makeP('Comm'));
          return box;
        };
        const buildShortsControlsPreview = () => {
          const box = document.createElement('div');
          box.className = 'ytc-preview-box';
          box.setAttribute('aria-hidden', 'true');
          const styleMode = get('shortsControlsStyle', 'floating');
          const progPos = get('shortsProgressPos', 'bottom');
          const ovPos = get('shortsOverlayPos', 'top-right');
          const showTime = get('shortsTimestamp', true) === true;
          const showSpeed = get('shortsSpeedBadge', true) === true;
          const showLoop = get('shortsLoopBtn', true) === true;
          const vid = document.createElement('div');
          vid.className = 'ytc-pv-video';
          vid.style.width = '112px';
          if (styleMode === 'watch-bar') {
            const wb = document.createElement('div');
            wb.className = 'ytc-pv-wb';
            const left = document.createElement('span');
            left.textContent = showTime ? '\u25b6 0:12' : '\u25b6';
            const right = document.createElement('span');
            right.textContent = [showSpeed ? '1x' : '', showLoop ? '\u21ba' : ''].filter(Boolean).join(' ');
            wb.append(left, right);
            vid.append(wb);
          } else {
            const segs = [showTime ? '0:12' : '', showSpeed ? '1x' : '', showLoop ? '\u21ba' : ''].filter(Boolean);
            if (segs.length) {
              const pill = document.createElement('span');
              pill.className = 'ytc-pv-pill';
              pill.textContent = segs.join(' | ');
              if (ovPos.startsWith('top')) pill.style.top = '10px';
              else pill.style.bottom = '14px';
              if (ovPos.endsWith('right')) pill.style.right = '4px';
              else if (ovPos.endsWith('left')) pill.style.left = '4px';
              else { pill.style.left = '50%'; pill.style.transform = 'translateX(-50%)'; }
              vid.append(pill);
            }
            if (progPos !== 'hidden') {
              const bar = document.createElement('span');
              bar.className = 'ytc-pv-bar';
              if (progPos === 'top') bar.style.top = '2px';
              else if (progPos === 'below') { bar.style.bottom = '-6px'; vid.style.overflow = 'visible'; }
              else bar.style.bottom = '3px';
              vid.append(bar);
            }
          }
          box.append(vid);
          return box;
        };

        if (sub.id === 'shorts-watch') {
          const toWatch = get('shortsToWatch', false) === true;
          panel.append(
            shToggle('Open Shorts in Watch Page', toWatch, () => {
              put('shortsToWatch', !toWatch); notifyChange(); render();
            }, { sub: 'Every Short opens in the normal player, so the other Shorts settings do nothing.' }),
            shToggle('Quick "Open in Watch" button', get('shortsWatchBtn', true) === true, () => {
              put('shortsWatchBtn', !(get('shortsWatchBtn', true) === true)); notifyChange(); render();
            }, { disabled: toWatch })
          );
          return;
        }
        if (sub.id === 'shorts-layout') {
          const curLayout = get('shortsLayout', 'off');
          const layoutSubs = {
            off: 'Keeps YouTube Shorts default layout.',
            video: 'Starts with side panels closed on /shorts/.',
            description: 'Starts with Description open on the right.',
            comments: 'Starts with Comments open on the right.',
          };
          panel.append(
            shSelect('ytc-sh-layout-sel', 'Shorts layout', 'shortsLayout', SHORTS_LAYOUTS, { sub: layoutSubs[curLayout] || layoutSubs.off }),
            shSec('Player & action bar'),
            shToggle('Show Description button in action bar', get('shortsDescBtn', false) === true, () => {
              put('shortsDescBtn', !(get('shortsDescBtn', false) === true)); notifyChange(); render();
            }, { sub: 'Adds a Desc button next to Like and Comment.' }),
            shToggle('Replace comment count with "Comment"', get('shortsCommentLabel', false) === true, () => {
              put('shortsCommentLabel', !(get('shortsCommentLabel', false) === true)); notifyChange(); render();
            }),
            shToggle('Hide video info overlay', get('shortsHideVideoMeta', false) === true, () => {
              put('shortsHideVideoMeta', !(get('shortsHideVideoMeta', false) === true)); notifyChange(); render();
            }, { sub: 'The channel and title over the bottom of the video.' }),
            shToggle('Disable ambient mode', get('shortsNoAmbient', false) === true, () => {
              put('shortsNoAmbient', !(get('shortsNoAmbient', false) === true)); notifyChange(); render();
            }, { sub: 'The colored glow behind the player.' }),
            shToggle('Move Next/Prev buttons beside video', get('shortsNavBesideVideo', false) === true, () => {
              put('shortsNavBesideVideo', !(get('shortsNavBesideVideo', false) === true)); notifyChange(); render();
            }),
            shSec('Preview'),
            buildShortsLayoutPreview()
          );
          return;
        }
        if (sub.id === 'shorts-controls') {
          const styleMode = get('shortsControlsStyle', 'floating');
          const showTime = get('shortsTimestamp', true) === true;
          const showSpeed = get('shortsSpeedBadge', true) === true;
          const showLoop = get('shortsLoopBtn', true) === true;
          const isWatchBar = styleMode === 'watch-bar';
          const overlayDisabled = isWatchBar || (!showTime && !showSpeed && !showLoop);
          panel.append(
            shSec('Visible elements'),
            shToggle('Show timestamp (current / duration)', showTime, () => {
              put('shortsTimestamp', !showTime); notifyChange(); render();
            }),
            shToggle('Show speed badge', showSpeed, () => {
              put('shortsSpeedBadge', !showSpeed); notifyChange(); render();
            }),
            shToggle('Show loop button', showLoop, () => {
              put('shortsLoopBtn', !showLoop); notifyChange(); render();
            }, { sub: "Same switch as YouTube's own loop." }),
            shSec('Style & position'),
            shSelect('ytc-sh-style-sel', 'Controls style', 'shortsControlsStyle', SHORTS_CONTROLS_STYLES, { sub: isWatchBar ? 'Bar docked at the bottom.' : 'Small pill over the video.' }),
            shSelect('ytc-sh-prog-sel', 'Progress bar position', 'shortsProgressPos', SHORTS_PROGRESS_POS, { disabled: isWatchBar }),
            shSelect('ytc-sh-ov-sel', 'Overlay pill position', 'shortsOverlayPos', SHORTS_OVERLAY_POS, { disabled: overlayDisabled }),
            shSec('Preview'),
            buildShortsControlsPreview()
          );
          return;
        }
        if (sub.id === 'shorts-playback') {
          const loopOn = get('shortsLoop', true) === true;
          const autoOn = get('shortsAutoAdvance', false) === true;
          const pauseComm = get('shortsPauseAdvanceComments', true) === true;
          const seekOn = get('shortsSeekHotkeys', true) === true;
          const autoSub = autoOn && loopOn
            ? 'Waits while Loop is on.'
            : 'Plays the next one after the delay below.';
          panel.append(
            shSec('Loop & auto-advance'),
            shToggle('Loop Short', loopOn, () => {
              put('shortsLoop', !loopOn); notifyChange(); render();
            }, { sub: 'Wins over auto-advance. With both off, the Short stops at the end.' }),
            shToggle('Auto-advance to next Short', autoOn, () => {
              put('shortsAutoAdvance', !autoOn); notifyChange(); render();
            }, { sub: autoSub }),
            shSelect('ytc-sh-delay-sel', 'Auto-advance delay', 'shortsAutoAdvanceDelay', SHORTS_ADVANCE_DELAYS, { disabled: !autoOn }),
            shToggle('Pause while comments open', pauseComm, () => {
              put('shortsPauseAdvanceComments', !pauseComm); notifyChange(); render();
            }, { disabled: !autoOn, sub: 'Also in the Video + Comments layout.' }),
            shSec('Speed & seek'),
            shSelect('ytc-sh-speed-sel', 'Default Shorts speed', 'shortsSpeed', SHORTS_SPEEDS),
            shToggle('Speed hotkeys', get('shortsSpeedHotkeys', true) === true, () => {
              put('shortsSpeedHotkeys', !(get('shortsSpeedHotkeys', true) === true)); notifyChange(); render();
            }, { sub: '< and > change the speed.' }),
            shToggle('Seek hotkeys', seekOn, () => {
              put('shortsSeekHotkeys', !seekOn); notifyChange(); render();
            }, { sub: 'Left/Right arrows and 0-9.' }),
            shSelect('ytc-sh-seek-sel', 'Arrow key seek step', 'shortsSeekStep', SHORTS_SEEK_STEPS, { disabled: !seekOn })
          );
          return;
        }
      }

      let group = null;
      const drawn = [];
      const syncDisabled = () => {
        for (const [row, el] of drawn) if (row.disabled) setRowDisabled(el, row.disabled());
      };
      // The Mini Watch Preview and its status line follow every change on this view and the window width
      let syncSplit = () => {};
      for (const row of sub.rows) {
        if (row.group && row.group !== group) {
          group = row.group;
          const heading = document.createElement('p');
          heading.className = 'ytc-section';
          heading.textContent = group;
          panel.append(heading);
          if (row.groupNote) {
            const note = document.createElement('p');
            note.className = 'ytc-split-note';
            note.textContent = row.groupNote;
            panel.append(note);
          }
        }
        let el;
        if (row.type === 'toggle') {
          el = settingRow(row.label, '', () => {
            put(row.key, !read(row));
            el.setAttribute('aria-pressed', String(read(row)));
            syncDisabled();
            notifyChange();
            syncSplit();
          }, read(row), row.sub);
        } else if (row.type === 'page') {
          el = settingRow(row.label, row.value(), () => {
            panelState.parentTop = panel.scrollTop;
            panelState.sub = row.page;
            render();
            panel.scrollTop = 0;
          });
          el.append(chevron());
        } else if (row.type === 'list') {
          el = settingRow(row.label, markCountLabel(), () => {
            resetBmState();
            panelState.openedFrom = 'settings';
            panelState.view = 'list';
            render();
          });
          el.append(chevron());
        } else {
          el = inlineControl(row, (v) => {
            if (row.key === 'gridColumns') drawGridPreview(document.getElementById('ytc-grid-preview'), v);
            if (row.key === 'shortsGridColumns') drawShortsGridPreview(document.getElementById('ytc-shorts-grid-preview'), v);
            syncDisabled();
            notifyChange();
            syncSplit();
          });
        }
        drawn.push([row, el]);
        panel.append(el);
        if (row.key === 'watchSplit') {
          const preview = document.createElement('div');
          preview.className = 'ytc-preview-box is-split';
          preview.setAttribute('aria-hidden', 'true');
          const note = document.createElement('p');
          note.id = 'ytc-split-note';
          note.className = 'ytc-split-note';
          syncSplit = () => drawSplitPreview(preview, note);
          onWindowResize(note, syncSplit);
          syncSplit();
          panel.append(preview, note);
        }
        if (row.key === 'gridColumns') {
          const preview = document.createElement('div');
          preview.id = 'ytc-grid-preview';
          preview.className = 'ytc-preview-box is-grid';
          preview.setAttribute('aria-hidden', 'true');
          drawGridPreview(preview, read(row));
          panel.append(preview);
        }
        if (row.key === 'shortsGridColumns') {
          const preview = document.createElement('div');
          preview.id = 'ytc-shorts-grid-preview';
          preview.className = 'ytc-preview-box is-shorts-grid';
          preview.setAttribute('aria-hidden', 'true');
          drawShortsGridPreview(preview, read(row));
          panel.append(preview);
        }
      }
      syncDisabled();
      if (sub.id === 'bookmarks') {
        const backup = settingRow('Backup', 'JSON', () => {
          panelState.view = 'featureBackup';
          render();
        });
        backup.append(chevron());
        panel.append(backup);
      }
      if (sub.id === 'buffer') {
        // A one-off action, not a setting, so it sits apart at the bottom of the panel
        panel.classList.add('ytc-foot-mode');
        const foot = document.createElement('div');
        foot.className = 'ytc-ctl ytc-foot';
        const text = rowText('span', 'Video stuck?', '');
        const note = text.lastChild;
        note.id = 'ytc-buf-reload-note';
        const reload = document.createElement('button');
        reload.type = 'button';
        reload.className = 'ytc-pill';
        reload.setAttribute('aria-describedby', note.id);
        reload.append(reloadIcon(), document.createTextNode('Reload Buffer'));
        reload.addEventListener('click', () => {
          closePanel();
          document.dispatchEvent(new CustomEvent('ytc-buffer-refresh'));
        });
        // The note shows where the video restarts and follows playback while the panel is open
        const sync = () => {
          const video = videoIdFromUrl() ? currentVideo() : null;
          reload.disabled = !video;
          note.textContent = video ? `Restarts at ${clock(video.currentTime)}.` : 'Open a video first.';
        };
        sync();
        const timer = setInterval(() => {
          if (!note.isConnected) clearInterval(timer);
          else sync();
        }, 500);
        foot.append(text, reload);
        panel.append(foot);
      }
    } else {
      panel.textContent = '';
      const bar = panelHeader(feature.short, backToHub, 'Custom Collection');
      const desc = document.createElement('p');
      desc.className = 'ytc-desc';
      desc.textContent = feature.desc;
      panel.append(bar, desc, document.createElement('hr'));
      panel.setAttribute('aria-label', feature.title);

      const enabledRow = { key: `${feature.id}On`, label: 'Enabled', type: 'toggle', def: feature.def };
      const on = read(enabledRow);
      const toggleBtn = settingRow('Enabled', on ? 'On' : 'Off', () => {
        armedFeature = null;
        put(enabledRow.key, !read(enabledRow));
        notifyChange();
        render();
      }, on);
      panel.append(toggleBtn);

      const groupWrap = document.createElement('div');
      groupWrap.className = on ? 'ytc-group' : 'ytc-group is-disabled';
      const secHeading = document.createElement('p');
      secHeading.className = 'ytc-section';
      secHeading.textContent = 'Settings';
      groupWrap.append(secHeading);

      for (const row of feature.pageRows || []) {
        const ctl = inlineControl(row, () => notifyChange());
        setRowDisabled(ctl, !on);
        groupWrap.append(ctl);
      }

      for (const sub of feature.subsections.filter((s) => !s.parent)) {
        const subDisabled = !on || (typeof sub.disabled === 'function' && sub.disabled());
        const btn = settingRow(sub.title, sub.summary(), () => {
          armedFeature = null;
          panelState.view = 'sub';
          panelState.sub = sub.id;
          render();
        });
        btn.disabled = subDisabled;
        if (subDisabled && on) btn.classList.add('is-disabled');
        btn.append(chevron());
        groupWrap.append(btn);
      }
      panel.append(groupWrap, document.createElement('hr'));

      const armed = armedFeature === feature.id;
      const reset = resetButton(armed ? `Click again to reset ${feature.short}` : `Reset ${feature.short}`, armed);
      reset.addEventListener('click', () => {
        if (armedFeature !== feature.id) {
          armedFeature = feature.id;
          setResetButton(reset, `Click again to reset ${feature.short}`, true);
          return;
        }
        armedFeature = null;
        if (typeof GM_deleteValue === 'function') {
          for (const key of moduleKeysFor(feature.id)) {
            if (feature.id === 'playback' && (key === 'bookmarks' || key === 'bookmarkMeta')) continue;
            GM_deleteValue(`ytc.${key}`);
          }
        }
        notifyChange();
        drawMenu();
        render();
      });
      panel.append(reset);
    }

    panel.focus({ preventScroll: true });
  }

  function openPanel(featureId, view, opts = {}) {
    if (document.getElementById('ytc-backdrop')) closePanel();
    lastFocus = document.activeElement;
    const style = document.createElement('style');
    style.id = 'ytc-style';
    style.textContent = CSS;
    document.head.append(style);

    const backdrop = document.createElement('div');
    backdrop.id = 'ytc-backdrop';
    backdrop.addEventListener('mousedown', (e) => {
      if (e.target === backdrop) closePanel();
    });

    const panel = document.createElement('div');
    panel.id = 'ytc-panel';
    panel.tabIndex = -1;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', featureById(featureId)?.short || 'YouTube Custom');

    backdrop.append(panel);
    document.body.append(backdrop);
    lockPageScroll();
    document.addEventListener('keydown', panelKey, true);
    if (view === 'list') resetBmState();
    panelState = {
      feature: featureId,
      view: view || (featureById(featureId) ? 'settings' : featureId),
      openedFrom: opts.openedFrom || (view === 'list' ? 'menu' : 'settings'),
    };
    render();
  }

  // ---------- hide people shelf ----------

  {
    const PHRASES = [
      'these people are mentioned in the video',
      'orang-orang ini disebutkan dalam video',
    ].map((s) => s.replace(/\s+/g, ' ').toLowerCase());
    const STOP_TAGS = new Set(['BODY', 'YTD-APP', 'YTD-WATCH-FLEXY', 'YTD-WATCH-GRID']);
    const STOP_IDS = new Set(['below', 'primary', 'columns']);
    const squash = (s) => s.replace(/\s+/g, ' ').toLowerCase();
    // The description's own section for the same people. Its element is shared with other kinds of
    // sections, so the title has to match as a whole
    const SECTION = 'yt-video-attributes-section-view-model';
    const SECTION_TITLES = new Set(['people mentioned', 'orang-orang menyebut']);

    const enabled = () => isTop && featureOn('people');
    const hidden = new Set();

    function hideShelf(start) {
      const own = squash(start.textContent).length;
      let node = start;
      while (node.parentElement) {
        const parent = node.parentElement;
        if (STOP_TAGS.has(parent.tagName) || STOP_IDS.has(parent.id)) break;
        if (squash(parent.textContent).length > own + 400) break;
        node = parent;
      }
      node.style.setProperty('display', 'none', 'important');
      hidden.add(node);
    }

    function restore() {
      for (const node of hidden) node.style.removeProperty('display');
      hidden.clear();
    }

    function hideSections(root) {
      const found = root.matches(SECTION) ? [root] : [...root.querySelectorAll(SECTION)];
      // A title that arrives after its section is a mutation inside it
      const around = root.closest(SECTION);
      if (around && !found.includes(around)) found.push(around);
      for (const section of found) {
        if (hidden.has(section)) continue;
        const title = section.querySelector('.videoAttributesSectionViewModelTitle');
        if (!title || !SECTION_TITLES.has(squash(title.textContent).trim())) continue;
        section.style.setProperty('display', 'none', 'important');
        hidden.add(section);
      }
    }

    function scanPage() {
      if (location.pathname !== '/watch' || !document.body) return;
      const target = locate(document.body);
      if (target) hideShelf(target);
      hideSections(document.body);
    }

    function locate(root) {
      let all;
      try {
        all = squash(root.textContent || '');
      } catch {
        return null;
      }
      if (!PHRASES.some((p) => all.includes(p))) return null;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        // The panel's own title names the phrase, so never match inside it
        if (node.parentElement && node.parentElement.closest('#ytc-backdrop')) continue;
        if (PHRASES.some((p) => squash(node.nodeValue || '').includes(p))) return node.parentElement;
      }
      return null;
    }

    const queue = new Set();
    let raf = 0;

    function flush() {
      raf = 0;
      const batch = [...queue];
      queue.clear();
      if (!enabled()) return;
      for (const node of batch) {
        if (!node.isConnected) continue;
        const target = locate(node);
        if (target) hideShelf(target);
        hideSections(node);
      }
    }

    document.addEventListener('ytc-change', () => {
      restore();
      if (enabled()) scanPage();
    });
    document.addEventListener('yt-navigate-finish', () => {
      restore();
      if (enabled()) scanPage();
    });

    new MutationObserver((list) => {
      if (!enabled() || location.pathname !== '/watch') return;
      for (const mutation of list) {
        for (const node of mutation.addedNodes) if (node.nodeType === 1) queue.add(node);
      }
      if (queue.size && !raf) raf = requestAnimationFrame(flush);
    }).observe(document.documentElement, { childList: true, subtree: true });

    // The shelf already on the page at document-idle never fires a mutation
    if (enabled()) scanPage();
  }

  // ---------- hide members only & youtube featured ----------

  {
    const squash = (s) => s.replace(/\s+/g, ' ').trim().toLowerCase();
    const MEMBER_LABELS = ['members only', 'premium', 'khusus anggota'];
    const FEATURED_LABELS = ['youtube featured'];
    const BADGE = [
      'yt-badge-shape',
      'badge-shape',
      '.yt-badge-shape',
      '.ytBadgeShapeHost',
      'ytd-badge-supported-renderer',
      'yt-badge-supported-renderer',
      'yt-metadata-badge-renderer',
      'yt-badge-view-model',
      '.ytd-badge-supported-renderer.badge',
    ].join(',');
    const OUTER_CARD = [
      'ytd-rich-item-renderer',
      'ytd-rich-grid-media',
      'ytd-rich-grid-slim-media',
      'ytd-video-renderer',
      'ytd-compact-video-renderer',
      'ytd-grid-video-renderer',
      'ytd-playlist-video-renderer',
      'ytd-playlist-panel-video-renderer',
      'yt-sponsorships-channel-upsell-view-model',
    ].join(',');
    const SHELF = [
      'ytd-rich-shelf-renderer',
      'ytd-shelf-renderer',
      'ytd-brand-video-shelf-renderer',
      'grid-shelf-view-model',
      'yt-horizontal-shelf-view-model',
      'horizontal-shelf-view-model',
      'ytd-horizontal-card-list-renderer',
    ].join(',');
    const SHELF_HEADER = [
      '#rich-shelf-header',
      '#rich-shelf-header-container',
      '#title-container',
      '.grid-subheader',
      '#header',
      '#section-header-container',
      'yt-section-header-view-model',
      'yt-shelf-header-layout',
      'ytd-rich-list-header-renderer',
    ].join(',');
    const SHELF_ITEMS = '#contents, #items, #visible-video-container, #hidden-video-container, .ytGridShelfViewModelGridShelfRow';
    // Home feed wraps yt-lockup-view-model inside ytd-rich-item-renderer; prefer the outer wrapper so the grid slot collapses too.
    // Badges in a shelf header (such as "YouTube featured" on "Top hyped videos this week") hide the shelf, never cards inside item containers.
    const cardOf = (el) => {
      const card =
        el.closest(OUTER_CARD) ||
        el.closest('yt-lockup-view-model') ||
        el.closest('ytm-shorts-lockup-view-model, ytm-shorts-lockup-view-model-v2');
      if (card) return card;
      const shelf = el.closest(SHELF) || (el.closest(SHELF_HEADER) ? el.closest('ytd-rich-section-renderer') : null);
      if (!shelf) return null;
      const list = el.closest(SHELF_ITEMS);
      if (list && shelf.contains(list) && list !== shelf) return null;
      return shelf.closest('ytd-rich-section-renderer') || shelf;
    };

    const membersOn = () => featureOn('members');
    const featuredOn = () => featureOn('featured');
    const enabled = () => isTop && (membersOn() || featuredOn());
    const activeLabels = () => {
      const set = new Set();
      if (membersOn()) for (const l of MEMBER_LABELS) set.add(l);
      if (featuredOn()) for (const l of FEATURED_LABELS) set.add(l);
      return set;
    };
    const hidden = new Map();

    function videoIdOf(card) {
      const link = card.querySelector('a[href*="/watch?"], a[href*="/shorts/"]');
      if (!link) return '';
      const url = link.getAttribute('href') || '';
      if (url.includes('/shorts/')) return url.split('/shorts/')[1].split(/[?&/]/)[0];
      const match = url.match(/[?&]v=([^&]+)/);
      return match ? match[1] : '';
    }

    function hideCard(card, id) {
      card.style.setProperty('display', 'none', 'important');
      // Autoplay checks this before picking the next video; the value is the video it hid
      card.setAttribute('data-ytc-off', id);
      hidden.set(card, id);
    }

    function unhideCard(card) {
      card.style.removeProperty('display');
      card.removeAttribute('data-ytc-off');
      hidden.delete(card);
    }

    function restore() {
      for (const card of [...hidden.keys()]) unhideCard(card);
      hidden.clear();
    }

    function badgeMatches(badge, card, labels) {
      if (cardOf(badge) !== card) return false;
      const hiddenNode = badge.closest('[hidden]');
      if (hiddenNode && card.contains(hiddenNode) && hiddenNode !== card) return false;
      const text = squash(badge.textContent || badge.getAttribute('aria-label') || '');
      return labels.has(text);
    }

    // A card or shelf can hold several badges, so the decision is made once per target
    function markCard(card, labels = activeLabels()) {
      const shouldHide = labels.size > 0 && [...card.querySelectorAll(BADGE)].some((badge) => badgeMatches(badge, card, labels));
      const id = videoIdOf(card);
      if (shouldHide) hideCard(card, id);
      else unhideCard(card);
    }

    // Feed elements get recycled for other videos, so a hidden card whose video
    // changed has to be judged again, not just released
    function resync(labels = activeLabels()) {
      for (const [card, id] of [...hidden]) {
        if (!card.isConnected) {
          hidden.delete(card);
          continue;
        }
        if (videoIdOf(card) !== id) markCard(card, labels);
      }
    }

    function mark(root) {
      if (!root.isConnected) return;
      const labels = activeLabels();
      const cards = new Set();
      if (hidden.has(root)) cards.add(root);
      for (const badge of root.querySelectorAll(BADGE)) {
        const card = cardOf(badge);
        if (card) cards.add(card);
      }
      if (root.matches(BADGE)) {
        const card = cardOf(root);
        if (card) cards.add(card);
      }
      for (const card of cards) markCard(card, labels);
    }

    const queue = new Set();
    let raf = 0;

    function flush() {
      raf = 0;
      const batch = [...queue];
      queue.clear();
      if (!enabled()) return;
      resync();
      for (const node of batch) mark(node);
    }

    document.addEventListener('ytc-change', () => {
      if (!enabled()) {
        restore();
        return;
      }
      const labels = activeLabels();
      for (const card of [...hidden.keys()]) {
        if (!card.isConnected) hidden.delete(card);
        else markCard(card, labels);
      }
      if (document.body) mark(document.body);
    });

    document.addEventListener('yt-navigate-finish', () => {
      if (!enabled()) return;
      resync();
      if (document.body) mark(document.body);
    });

    new MutationObserver((list) => {
      if (!enabled()) return;
      for (const mutation of list) {
        if (mutation.type === 'childList') {
          for (const node of mutation.addedNodes) if (node.nodeType === 1) queue.add(node);
          const badge = mutation.target instanceof Element ? mutation.target.closest(BADGE) : null;
          if (badge) queue.add(badge);
          else if (mutation.removedNodes.length && mutation.target instanceof Element) {
            const c = cardOf(mutation.target);
            if (c && hidden.has(c)) queue.add(c);
          }
        } else if (mutation.type === 'characterData') {
          const el = mutation.target.parentElement;
          if (el && el.closest(BADGE)) {
            const c = cardOf(el);
            if (c) queue.add(c);
          }
        } else if (mutation.type === 'attributes') {
          const c = mutation.target instanceof Element ? cardOf(mutation.target) : null;
          if (c) queue.add(c);
        }
      }
      if (queue.size && !raf) raf = requestAnimationFrame(flush);
    }).observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['href', 'hidden', 'aria-label'],
    });

    // Content already present when the script runs never fires a mutation
    if (document.body && enabled()) mark(document.body);
  }

  // ---------- watch column split ----------

  {
    // Auto is YouTube's own layout, so nothing is applied for it
    const enabled = () => isTop && moduleOn('playback') && get('watchSplitOn', false) === true && read(rowOf('watchSplit')) !== 'auto';
    // YouTube decides when the page has two columns; fullscreen is left alone
    const page = 'html.ytc-watch-split ytd-watch-flexy[is-two-columns_]:not([fullscreen])';
    const playerScope = 'ytd-watch-flexy[is-two-columns_]:not([fullscreen]):not([theater])';
    // Heights that do not depend on the video, so every video gets the same player; watchFixedHeight() has them in px.
    // A percentage counts from the player's width. They are no variables on the root, because YouTube's own is not set there
    const high = 'min(56.25%,var(--ytd-watch-flexy-max-player-height,calc(100vh - 116px)))';
    const ofHigh = (share) => `max(calc(${high}*${share}),min(${WATCH_HEIGHT_MIN}px,${high}))`;
    const limit = 'max(240px,calc(100vh - 80px))';
    const heights = { low: ofHigh(0.65), medium: ofHigh(0.8), high, extra: `min(75%,${limit})`, px: `min(var(--ytc-watch-player-h),${limit})` };
    const style = document.createElement('style');
    style.id = 'ytc-watch-split';
    style.textContent =
      // The row and the video side lose YouTube's height-based caps, so the ratio comes from the whole row
      `${page} #columns.ytd-watch-flexy{min-width:0!important;max-width:none!important}` +
      `${page} #primary.ytd-watch-flexy{min-width:0!important;max-width:none!important}` +
      `${page} #secondary.ytd-watch-flexy{` +
      `box-sizing:border-box!important;flex:0 0 auto!important;` +
      `width:max(${WATCH_SIDE_MIN}px,calc((100 - var(--ytc-watch-split,70))*1%))!important;` +
      `min-width:0!important;max-width:none!important}` +
      // Without its minimum the player shrinks with a narrow video side instead of sticking out of it
      `${page}:not([theater]) #player-container-outer.ytd-watch-flexy{min-width:0!important}` +
      // Full size: fills video side width, height scales proportionally
      `html.ytc-watch-fill ${playerScope} #player-container-outer.ytd-watch-flexy{max-width:none!important}` +
      // Width only: fills video side width while keeping YouTube's fit-the-window height cap
      `html.ytc-watch-fill-width ${playerScope} #player-container-outer.ytd-watch-flexy{max-width:none!important}` +
      `html.ytc-watch-fill-width ${playerScope} #player-container-inner.ytd-watch-flexy{padding-top:0!important;width:100%!important;height:auto!important;aspect-ratio:var(--ytd-watch-flexy-width-ratio,16)/var(--ytd-watch-flexy-height-ratio,9)!important;max-height:var(--ytd-watch-flexy-max-player-height,calc(100vh - 116px))!important}` +
      // Height only: fills usable window height while staying inside column width
      `html.ytc-watch-fill-height ${playerScope} #player-container-outer.ytd-watch-flexy{max-width:min(100%,calc(max(240px,calc(100vh - 80px)) * var(--ytd-watch-flexy-width-ratio,16) / var(--ytd-watch-flexy-height-ratio,9)))!important}` +
      `html.ytc-watch-fill-height ${playerScope} #player-container-inner.ytd-watch-flexy{padding-top:0!important;width:100%!important;height:max(240px,calc(100vh - 80px))!important}` +
      // Fixed heights: the whole video side wide, with black bars around a video of another shape
      `html.ytc-watch-fixed ${playerScope} #player-container-outer.ytd-watch-flexy{max-width:none!important}` +
      `html.ytc-watch-fixed ${playerScope} #movie_player{background:#000!important}` +
      Object.entries(heights).map(([size, height]) => `html.ytc-watch-fixed-${size} ${playerScope} #player-container-inner.ytd-watch-flexy{padding-top:${height}!important}`).join('') +
      // Extra space: stretch video or paint live blurred canvas behind it (skip ads)
      `html.ytc-watch-video-stretch ${playerScope} #movie_player:not(.ad-showing) .html5-video-container{width:100%!important;height:100%!important}` +
      `html.ytc-watch-video-stretch ${playerScope} #movie_player:not(.ad-showing) video{width:100%!important;height:100%!important;left:0!important;top:0!important;transform:none!important;object-fit:fill!important}` +
      `#ytc-watch-bg{position:absolute!important;inset:0!important;width:100%!important;height:100%!important;object-fit:cover!important;filter:blur(28px) saturate(1.25) brightness(0.62)!important;transform:scale(1.12)!important;pointer-events:none!important;display:block!important}` +
      `html.ytc-watch-video-blur ${playerScope} #movie_player.ad-showing #ytc-watch-bg,ytd-watch-flexy:is([fullscreen],[theater]) #ytc-watch-bg,ytd-watch-flexy:not([is-two-columns_]) #ytc-watch-bg{display:none!important}`;
    document.documentElement.append(style);

    let state = '';
    let force = false;
    let bgRaf = 0;
    let bgTimer = 0;
    let bgObs = null;
    let boundVideo = null;
    let taintedSrc = '';

    function stopBgLoop() {
      clearTimeout(bgTimer);
      bgTimer = 0;
      cancelAnimationFrame(bgRaf);
      bgRaf = 0;
    }

    function teardownBg() {
      stopBgLoop();
      bgObs?.disconnect();
      bgObs = null;
      boundVideo = null;
      document.getElementById('ytc-watch-bg')?.remove();
    }

    function bgAllowed() {
      if (!enabled() || read(rowOf('watchSplitVideoFill')) !== 'blur' || location.pathname !== '/watch') return false;
      const flexy = document.querySelector('ytd-watch-flexy');
      if (!flexy || !flexy.hasAttribute('is-two-columns_') || flexy.hasAttribute('fullscreen') || flexy.hasAttribute('theater')) return false;
      const mp = playerEl();
      return Boolean(mp && !mp.classList.contains('ad-showing'));
    }

    function drawBgFrame() {
      if (!bgAllowed()) {
        stopBgLoop();
        return;
      }
      const mp = playerEl();
      const video = mp?.querySelector('video');
      if (!mp || !video) return;
      const src = video.currentSrc || video.src || '';
      if (taintedSrc && taintedSrc === src) {
        document.getElementById('ytc-watch-bg')?.remove();
        stopBgLoop();
        return;
      }
      let canvas = document.getElementById('ytc-watch-bg');
      if (!canvas || canvas.parentElement !== mp) {
        canvas?.remove();
        canvas = document.createElement('canvas');
        canvas.id = 'ytc-watch-bg';
        canvas.width = 64;
        canvas.height = 36;
        canvas.setAttribute('aria-hidden', 'true');
        mp.prepend(canvas);
      }
      if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          try {
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          } catch {
            taintedSrc = src || 'tainted';
            canvas.remove();
            stopBgLoop();
            return;
          }
        }
      }
      if (!video.paused && !video.ended && !document.hidden) {
        stopBgLoop();
        bgTimer = setTimeout(() => {
          bgRaf = requestAnimationFrame(drawBgFrame);
        }, 66);
      }
    }

    function syncBg() {
      const wantBlur = enabled() && read(rowOf('watchSplitVideoFill')) === 'blur' && location.pathname === '/watch';
      if (!wantBlur) {
        teardownBg();
        return;
      }
      const flexy = document.querySelector('ytd-watch-flexy');
      const mp = playerEl();
      if (!flexy || !mp) return;
      if (!bgObs) {
        bgObs = new MutationObserver(() => {
          if (bgAllowed()) drawBgFrame();
          else stopBgLoop();
        });
        bgObs.observe(flexy, { attributes: true, attributeFilter: ['is-two-columns_', 'fullscreen', 'theater'] });
        bgObs.observe(mp, { attributes: true, attributeFilter: ['class'] });
      }
      const video = mp.querySelector('video');
      if (video && video !== boundVideo) {
        boundVideo = video;
        const onVideoEvt = () => {
          if (bgAllowed()) drawBgFrame();
        };
        const onStopEvt = () => stopBgLoop();
        video.addEventListener('loadeddata', onVideoEvt);
        video.addEventListener('seeked', onVideoEvt);
        video.addEventListener('play', onVideoEvt);
        video.addEventListener('pause', onStopEvt);
        video.addEventListener('ended', onStopEvt);
      }
      if (bgAllowed()) drawBgFrame();
      else stopBgLoop();
    }

    function apply() {
      const root = document.documentElement;
      const on = enabled();
      const fill = on ? watchPlayerInUse() : 'default';
      const px = fill === 'px' ? `${read(rowOf('watchPlayerHeight'))}px` : '';
      const videoFill = on ? read(rowOf('watchSplitVideoFill')) : 'off';
      const split = read(rowOf('watchSplit'));
      root.classList.toggle('ytc-watch-split', on);
      root.classList.toggle('ytc-watch-fill', on && fill === 'full');
      root.classList.toggle('ytc-watch-fill-width', on && fill === 'width');
      root.classList.toggle('ytc-watch-fill-height', on && fill === 'height');
      root.classList.toggle('ytc-watch-fixed', fill in heights);
      for (const size of Object.keys(heights)) root.classList.toggle(`ytc-watch-fixed-${size}`, fill === size);
      // An empty value removes it
      root.style.setProperty('--ytc-watch-player-h', px);
      root.classList.toggle('ytc-watch-video-stretch', on && videoFill === 'stretch');
      root.classList.toggle('ytc-watch-video-blur', on && videoFill === 'blur');
      if (on) root.style.setProperty('--ytc-watch-split', String(split));
      else root.style.removeProperty('--ytc-watch-split');
      syncBg();
      const next = on ? `${split}|${fill}${px}|${videoFill}` : '';
      if (next === state && !(force && on)) return;
      state = next;
      force = false;
      // YouTube's player only measures its video again when the window reports a resize
      if (location.pathname === '/watch') {
        window.dispatchEvent(new Event('resize'));
        if (on && videoFill === 'blur') drawBgFrame();
      }
    }

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stopBgLoop();
      else if (bgAllowed()) drawBgFrame();
    });
    document.addEventListener('yt-navigate-finish', () => {
      taintedSrc = '';
      teardownBg();
      syncBg();
    });
    document.addEventListener('yt-page-data-updated', syncBg);
    // A reapply is followed by ytc-change, which then measures again even with nothing changed
    document.addEventListener('ytc-reapply', () => { force = true; });
    document.addEventListener('ytc-change', apply);
    apply();
  }

  // ---------- expand description ----------

  {
    // One click is all the expander needs; five tries covers a slow description render
    const MAX_TRIES = 5;
    let raf = 0;
    let tries = 0;
    let url = '';
    let done = '';

    const enabled = () => isTop && featureOn('expand');

    function scan() {
      raf = 0;
      if (!enabled()) return;
      if (location.pathname !== '/watch') {
        url = '';
        done = '';
        tries = 0;
        return;
      }
      if (location.search !== url) {
        url = location.search;
        done = '';
        tries = 0;
      }
      if (url === done) return;
      const box = document.querySelector('#description-inline-expander');
      if (!box) return;
      const button = box.querySelector('#expand');
      if (!button || button.hidden) return;
      if (tries++ >= MAX_TRIES) return;
      button.click();
      requestAnimationFrame(() => {
        // The click only counts once YouTube actually hides the button
        if (button.hidden || !button.isConnected) done = url;
        else setTimeout(schedule, 300);
      });
    }

    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(scan);
    };

    document.addEventListener('ytc-change', () => {
      if (!enabled()) return;
      done = '';
      tries = 0;
      schedule();
    });

    new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
    window.addEventListener('yt-navigate-finish', schedule, true);
    schedule();
  }

  // ---------- preferred resolution ----------

  {
    const ORDER = ['highres', 'hd2880', 'hd2160', 'hd1440', 'hd1080', 'hd720', 'large', 'medium', 'small', 'tiny'];
    const enabled = () => featureOn('resolution');
    const quality = () => {
      const value = get('quality', 'auto');
      return ORDER.includes(value) || value === 'auto' || value === 'highest' ? value : 'auto';
    };

    function resolveLevel(pref, available) {
      if (pref === 'auto' || !available.length) return null;
      const ranked = available.filter((q) => ORDER.includes(q));
      if (!ranked.length) return null;
      if (pref === 'highest') return ranked[0];
      const rank = ORDER.indexOf(pref);
      if (ranked.includes(pref)) return pref;
      const below = ranked.filter((q) => ORDER.indexOf(q) >= rank);
      return below[0] || ranked[ranked.length - 1];
    }

    function target() {
      const el = playerEl();
      if (!el || typeof el.getAvailableQualityLevels !== 'function') return null;
      // Quality is locked during ads; the loop retries after them
      if (el.classList.contains('ad-showing')) return null;
      return resolveLevel(quality(), el.getAvailableQualityLevels() || []);
    }

    function apply() {
      const el = playerEl();
      const code = target();
      if (!el || !code) return false;
      if (typeof el.setPlaybackQualityRange === 'function') el.setPlaybackQualityRange(code, code);
      if (typeof el.setPlaybackQuality === 'function') el.setPlaybackQuality(code);
      return true;
    }

    // 30 tries at 400ms covers a slow manifest and a full ad break
    const MAX_TRIES = 30;
    let timer = 0;
    let tries = 0;
    let applied = false;

    function start() {
      clearInterval(timer);
      tries = 0;
      applied = false;
      if (!enabled() || quality() === 'auto') return;
      timer = setInterval(() => {
        const el = playerEl();
        const code = target();
        if (applied && el && code && typeof el.getPlaybackQuality === 'function' && el.getPlaybackQuality() === code) {
          clearInterval(timer);
          return;
        }
        // Ads lock the level, so waiting on one must not burn the attempts
        if (el && el.classList.contains('ad-showing')) return;
        if (apply()) applied = true;
        if (++tries >= MAX_TRIES) clearInterval(timer);
      }, 400);
    }

    document.addEventListener('yt-navigate-finish', start);
    window.addEventListener('yt-page-data-updated', start);
    document.addEventListener('ytc-change', start);
    document.addEventListener('ytc-buffer-recovered', start);
    start();
  }

  // ---------- autoplay control ----------

  {
    // Per tab on purpose: the limit is about this session, not the account
    const COUNT_KEY = 'ytc.count';
    const enabled = () => featureOn('autoplay');
    const behavior = () => {
      const value = get('behavior', 'leave');
      return BEHAVIORS.some(([v]) => v === value) ? value : 'leave';
    };
    const delay = () => {
      const value = get('delay', 5);
      return DELAYS.some(([v]) => v === value) ? value : 5;
    };
    const limit = () => {
      const value = get('limit', 0);
      return LIMITS.some(([v]) => v === value) ? value : 0;
    };
    const hiddenPause = () => get('pauseHidden', false) === true;
    const skipShorts = () => get('skipShorts', false) === true;

    const inPlaylist = () => location.pathname === '/watch' && new URLSearchParams(location.search).has('list');

    function setAutoplay(on) {
      const el = document.querySelector('.ytp-autonav-toggle-button');
      if (!el) return;
      if ((el.getAttribute('aria-checked') === 'true') === on) return;
      (el.closest('button') || el).click();
    }

    // Inside a playlist the next item wins, so the run stays inside the list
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
        if (item.hasAttribute('data-ytc-off')) continue;
        const link = item.querySelector('a#wc-endpoint, a[href*="/watch?v="]');
        if (!link || !link.href) continue;
        if (skipShorts() && link.href.includes('/shorts/')) continue;
        return link;
      }
      return null;
    }

    function pickNext() {
      const playlist = nextInPlaylist();
      if (playlist) return playlist;
      if (inPlaylist()) {
        const nextBtn = document.querySelector('#movie_player .ytp-next-button[href*="/watch?v="]');
        if (nextBtn && nextBtn.href && !(skipShorts() && nextBtn.href.includes('/shorts/'))) return nextBtn;
      }
      const cards = document.querySelectorAll('#movie_player .ytp-videowall-still, #movie_player .ytp-ce-video');
      const related = document.querySelectorAll(
        'ytd-watch-next-secondary-results-renderer yt-lockup-view-model a[href*="/watch?v="], ' +
          '#secondary ytd-compact-video-renderer a#thumbnail'
      );
      for (const el of [...cards, ...related]) {
        if (!el.href) continue;
        if (skipShorts() && el.href.includes('/shorts/')) continue;
        if (el.closest('[data-ytc-off]')) continue;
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
      try {
        sessionStorage.setItem(COUNT_KEY, String(count() + 1));
      } catch {
        // Storage unavailable: the limit stops applying
      }
    }

    let endTimer = 0;
    let preEndTimer = 0;
    let playlistEndHandled = false;
    let playlistEndVideoId = '';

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

    // Stops YouTube's own "Up next" countdown; the only lever left when the autoplay toggle is gone
    function cancelCountdown() {
      document.querySelector('.ytp-autonav-endscreen-upnext-cancel-button')?.click();
    }

    function handleEnd() {
      if (!enabled()) return;
      const player = playerEl();
      if (player && player.classList.contains('ad-showing')) return;
      const mode = behavior();
      if (mode === 'leave') return;
      if (sectionLoop.runs()) return;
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
      const cap = limit();
      if (cap && count() >= cap) {
        setAutoplay(false);
        return;
      }
      if (hiddenPause() && document.hidden) return;
      clearEndTimer();
      // The page can move on by itself while the wait runs; this pins the video that ended
      const ended = videoIdFromUrl();
      endTimer = setTimeout(() => {
        endTimer = 0;
        const currentMode = behavior();
        if (!enabled() || currentMode === 'leave' || currentMode === 'stop' || currentMode === 'loop') return;
        if (hiddenPause() && document.hidden) return;
        if (videoIdFromUrl() !== ended) return;
        cancelCountdown();
        const target = pickNext();
        if (!target) {
          // Nothing to click: hand back to the YouTube countdown
          setAutoplay(true);
          return;
        }
        bumpCount();
        target.click();
      }, mode === 'next' ? 0 : delay() * 1000);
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
      if (!enabled() || !inPlaylist() || sectionLoop.runs()) {
        clearPreEndTimer();
        return;
      }
      if (behavior() === 'leave') {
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
          if (!enabled() || !inPlaylist() || behavior() === 'leave' || sectionLoop.runs()) return;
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

    const hooked = new WeakSet();

    function clearEndTimer() {
      clearTimeout(endTimer);
      endTimer = 0;
    }

    function hookVideo() {
      const video = currentVideo();
      if (!video || hooked.has(video)) return;
      hooked.add(video);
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

    function sync() {
      if (!enabled()) return;
      hookVideo();
      if (behavior() === 'leave') return;
      // Managed modes decide on their own when to move on
      setAutoplay(false);
    }

    let syncTries = 0;
    let syncTimer = 0;

    function startSync() {
      clearTimeout(syncTimer);
      syncTimer = 0;
      syncTries = 0;
      const mode = behavior();
      if (!enabled() || mode === 'leave' || mode === 'stop' || mode === 'loop') clearEndTimer();
      resetPlaylistEnd();
      const tick = () => {
        sync();
        const ready =
          Boolean(currentVideo()) && (inPlaylist() || Boolean(document.querySelector('.ytp-autonav-toggle-button')));
        if (ready || ++syncTries > 20) return;
        syncTimer = setTimeout(tick, 250);
      };
      tick();
    }

    document.addEventListener('yt-navigate-finish', () => {
      clearEndTimer();
      startSync();
    });
    window.addEventListener('yt-page-data-updated', startSync);
    document.addEventListener('ytc-change', () => {
      if (enabled()) {
        startSync();
        return;
      }
      clearTimeout(syncTimer);
      syncTimer = 0;
      clearPreEndTimer();
      clearEndTimer();
      // Managed modes switch autoplay off, so disabling the feature must switch it back on
      cancelCountdown();
      setAutoplay(true);
    });
    startSync();
  }

  // ---------- playback defaults ----------

  {
    const enabled = () => featureOn('playback');
    const speed = () => {
      const value = get('speed', 'leave');
      return SPEEDS.some(([v]) => v === value) ? value : 'leave';
    };
    const volume = () => {
      const value = get('volume', 'leave');
      return VOLUMES.some(([v]) => v === value) ? value : 'leave';
    };
    const theater = () => {
      const value = get('theater', 'leave');
      return THEATERS.some(([v]) => v === value) ? value : 'leave';
    };
    const subtitles = () => {
      const value = get('subtitles', 'leave');
      return SUBTITLES.some(([v]) => v === value) ? value : 'leave';
    };
    const hotkeys = () => get('hotkeys', false) === true;
    const pauseHidden = () => get('pauseHidden', false) === true;

    function theaterOn() {
      const flexy = document.querySelector('ytd-watch-flexy');
      return flexy ? flexy.hasAttribute('theater') : null;
    }

    let theaterClickedAt = 0;
    let theaterClicks = 0;

    function applyTheater() {
      if (theater() === 'leave' || document.fullscreenElement) return true;
      const on = theaterOn();
      if (on === null) return location.pathname !== '/watch';
      if (on === (theater() === 'on')) return true;
      // Clicking twice in a row undoes the first click, so space the attempts out
      if (Date.now() - theaterClickedAt < 800) return false;
      if (theaterClicks >= 3) return true;
      const button = document.querySelector('.ytp-size-button');
      if (!button) return false;
      theaterClickedAt = Date.now();
      theaterClicks++;
      button.click();
      return false;
    }

    function applyVideo() {
      const video = currentVideo();
      if (!video) return location.pathname !== '/watch';
      let done = true;
      const rate = speed();
      if (rate !== 'leave' && video.playbackRate !== rate) {
        video.playbackRate = rate;
        if (video.playbackRate !== rate) done = false;
      }
      const level = volume();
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
      if (subtitles() === 'leave') return true;
      const button = document.querySelector('.ytp-subtitles-button');
      // Videos without captions keep the button hidden; retry while watch page loads
      if (!button || button.hidden || button.getAttribute('aria-pressed') === null) return location.pathname !== '/watch';
      const on = button.getAttribute('aria-pressed') === 'true';
      if (on === (subtitles() === 'on')) return true;
      if (Date.now() - subtitleClickedAt < 400) return false;
      // Toggling is not idempotent, so stop after two attempts
      if (subtitleClicks >= 2) return true;
      subtitleClickedAt = Date.now();
      subtitleClicks++;
      button.click();
      return false;
    }

    let tries = 0;
    let syncTimer = 0;

    function pass() {
      hookVideo();
      const videoDone = applyVideo();
      const theaterDone = applyTheater();
      const subtitlesDone = applySubtitles();
      return videoDone && theaterDone && subtitlesDone;
    }

    function startSync() {
      clearTimeout(syncTimer);
      syncTimer = 0;
      tries = 0;
      theaterClicks = 0;
      if (!enabled()) return;
      subtitleClicks = 0;
      const tick = () => {
        if (pass() || ++tries > 16) return;
        syncTimer = setTimeout(tick, 250);
      };
      tick();
    }

    const hookedVideo = new WeakSet();

    function hookVideo() {
      const video = currentVideo();
      syncWheel();
      if (!video || hookedVideo.has(video)) return;
      hookedVideo.add(video);
      video.addEventListener('loadedmetadata', startSync);
    }

    // direction: 1 faster, -1 slower, 0 back to 1x
    function stepRate(direction) {
      const video = currentVideo();
      if (!video) return;
      const step = read(rowOf('speedStep'));
      const max = read(rowOf('speedMax'));
      const now = video.playbackRate;
      let next = 1;
      if (direction) {
        next = Number((Math.round((now + direction * step) / step) * step).toFixed(2));
        // A speed chosen above the limit elsewhere is not pulled down by going faster
        next = Math.min(Math.max(max, direction > 0 ? now : 0), Math.max(0.25, next));
      }
      video.playbackRate = next;
      showValue(`${Number(video.playbackRate.toFixed(2))}x`);
    }

    // Goes through YouTube's player, so its slider follows
    function stepVolume(direction) {
      const player = playerEl();
      const video = currentVideo();
      if (!player || !video) return;
      const own = typeof player.setVolume === 'function' && typeof player.getVolume === 'function';
      const now = own ? player.getVolume() : video.volume * 100;
      const next = Math.min(100, Math.max(0, Math.round((now + direction * 5) / 5) * 5));
      if (direction > 0) {
        if (own && player.isMuted?.()) player.unMute?.();
        if (video.muted) video.muted = false;
      }
      if (own) player.setVolume(next);
      else video.volume = next / 100;
      showValue(`Volume ${next}%`);
    }

    // The value on the player. The visible part follows every step; the spoken part waits for the last one
    let valueTimer = 0;
    let spokenTimer = 0;
    function showValue(text) {
      const player = playerEl();
      if (!player) return;
      let box = document.getElementById('ytc-value');
      if (!box || box.parentElement !== player) {
        box?.remove();
        box = document.createElement('div');
        box.id = 'ytc-value';
        box.style.cssText = 'position:absolute;left:50%;top:10%;z-index:60;transform:translateX(-50%);pointer-events:none';
        const seen = document.createElement('div');
        seen.setAttribute('aria-hidden', 'true');
        seen.style.cssText = 'padding:8px 14px;border-radius:18px;background:rgba(28,28,28,.9);color:#fff;font:500 16px/1.2 Roboto,Arial,sans-serif;font-variant-numeric:tabular-nums;white-space:nowrap';
        const spoken = document.createElement('div');
        spoken.setAttribute('role', 'status');
        spoken.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap';
        box.append(seen, spoken);
        player.append(box);
      }
      box.firstChild.textContent = text;
      box.firstChild.style.visibility = 'visible';
      clearTimeout(spokenTimer);
      spokenTimer = setTimeout(() => { box.lastChild.textContent = text; }, 400);
      clearTimeout(valueTimer);
      valueTimer = setTimeout(() => {
        box.firstChild.style.visibility = 'hidden';
        // Long enough for a screen reader to have read it
        valueTimer = setTimeout(() => box.remove(), 1500);
      }, 800);
    }

    const wheelSpeed = () => enabled() && get('wheelSpeed', false) === true;
    const wheelVolume = () => enabled() && get('wheelVolume', false) === true;
    // Menus and panels inside the player keep their own scrolling
    const WHEEL_SKIP = '#ytc-vf-popover,#ytc-loop-pop,#ytc-boost-pop,.ytp-popup,.ytp-playlist-menu,.iv-drawer,.ytp-suggested-action,.ytp-fullscreen-grid';
    let wheelSum = 0;
    let wheelAt = 0;
    let wheelStepAt = 0;

    function onWheel(e) {
      if (location.pathname !== '/watch' || !e.deltaY || e.altKey || e.metaKey || e.shiftKey) return;
      const forSpeed = e.ctrlKey;
      if (!(forSpeed ? wheelSpeed() : wheelVolume())) return;
      if (e.target instanceof Element && e.target.closest(WHEEL_SKIP)) return;
      e.preventDefault();
      e.stopPropagation();
      if (forSpeed && playerEl()?.classList.contains('ad-showing')) return;
      const moved = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 100 : e.deltaY;
      const now = performance.now();
      if (now - wheelAt > 300 || Math.sign(moved) !== Math.sign(wheelSum)) wheelSum = 0;
      wheelAt = now;
      wheelSum += moved;
      // A mouse sends one large move per notch, a touchpad many small ones that are added up
      if (Math.abs(moved) < 40 && Math.abs(wheelSum) < 60) return;
      wheelSum = 0;
      if (now - wheelStepAt < 30) return;
      wheelStepAt = now;
      (forSpeed ? stepRate : stepVolume)(moved < 0 ? 1 : -1);
    }

    let wheelHost = null;
    function syncWheel() {
      const host = wheelSpeed() || wheelVolume() ? playerEl() : null;
      if (host === wheelHost) return;
      // YouTube's player has an addEventListener of its own, for its own events, in front of the browser's
      const { addEventListener, removeEventListener } = EventTarget.prototype;
      if (wheelHost) removeEventListener.call(wheelHost, 'wheel', onWheel, true);
      wheelHost = host;
      if (wheelHost) addEventListener.call(wheelHost, 'wheel', onWheel, { capture: true, passive: false });
    }

    document.addEventListener(
      'keydown',
      (e) => {
        if (!enabled() || !hotkeys() || e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.key !== '[' && e.key !== ']' && e.key !== '0') return;
        if (document.getElementById('ytc-panel')) return;
        const target = e.target;
        if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;
        e.preventDefault();
        e.stopPropagation();
        stepRate(e.key === '0' ? 0 : e.key === ']' ? 1 : -1);
      },
      true
    );

    let pausedByUs = false;

    window.addEventListener('blur', () => {
      if (!enabled() || !get('pauseBlur', false)) return;
      const video = currentVideo();
      if (video && !video.paused) video.pause();
    });

    document.addEventListener('visibilitychange', () => {
      if (!enabled() || !pauseHidden()) return;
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

    document.addEventListener('yt-navigate-finish', () => {
      hookVideo();
      startSync();
    });
    window.addEventListener('yt-page-data-updated', () => {
      hookVideo();
      startSync();
    });
    document.addEventListener('ytc-change', () => {
      hookVideo();
      startSync();
    });
    document.addEventListener('ytc-buffer-recovered', () => {
      hookVideo();
      startSync();
    });
    hookVideo();
    startSync();
  }

  // ---------- buffer & recovery ----------

  {
    const BUF_CSS = `
#ytc-buf-refresh{position:relative;display:inline-flex;align-items:center;justify-content:center;width:48px;height:100%;padding:0;border:0;background:none;color:#fff;cursor:pointer;opacity:.9;vertical-align:top}
#movie_player.ytp-delhi-modern #ytc-buf-refresh{width:48px;height:40px;padding:0;box-sizing:border-box}
#ytc-buf-refresh:hover{opacity:1}
#ytc-buf-refresh:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#065fd4);outline-offset:-3px;opacity:1}
#ytc-buf-refresh svg,#movie_player.ytp-delhi-modern #ytc-buf-refresh svg{display:block;width:20px;height:20px;padding:0;box-sizing:content-box;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
#ytc-buf-refresh.is-spinning svg{animation:ytcBufSpin 520ms ease-in-out}
@keyframes ytcBufSpin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}
#ytc-buf-float{position:fixed;right:18px;bottom:18px;z-index:2147483647;width:min(320px,calc(100vw - 24px));border-radius:12px;background:var(--yt-spec-base-background,#181818);color:var(--yt-spec-text-primary,#f1f1f1);border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.24));box-shadow:0 12px 30px rgba(0,0,0,.44);font-family:Roboto,Arial,sans-serif;overflow:hidden;animation:ytcBufPop 150ms cubic-bezier(.2,.8,.2,1)}
@media (max-width:520px){#ytc-buf-float{left:12px;right:12px;bottom:12px;width:auto}}
@keyframes ytcBufPop{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}
@media (prefers-reduced-motion:reduce){#ytc-buf-refresh.is-spinning svg,#ytc-buf-float{animation:none}}
#ytc-buf-float .ytc-bf-head{display:flex;align-items:center;gap:9px;padding:10px 10px 10px 12px;background:rgba(43,166,64,.12);border-bottom:1px solid rgba(43,166,64,.28)}
#ytc-buf-float.is-warn .ytc-bf-head{background:rgba(250,204,21,.12);border-bottom-color:rgba(250,204,21,.28)}
#ytc-buf-float .ytc-bf-icon{width:16px;height:16px;flex:0 0 auto;color:#2ba640}
html:not([dark]) #ytc-buf-float .ytc-bf-icon{color:#137333}
#ytc-buf-float.is-warn .ytc-bf-icon{color:#eab308}
#ytc-buf-float .ytc-bf-text{flex:1 1 auto;min-width:0}
#ytc-buf-float .ytc-bf-title{margin:0;font-size:13px;font-weight:600;line-height:1.3}
#ytc-buf-float .ytc-bf-meta{margin:2px 0 0;font-size:12px;color:var(--yt-spec-text-secondary,#aaa);font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytc-buf-float .ytc-bf-close{width:44px;height:44px;margin:-7px -6px -7px 0;padding:0;border:0;border-radius:50%;background:transparent;color:inherit;font:inherit;font-size:18px;line-height:1;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;flex:0 0 auto}
#ytc-buf-float .ytc-bf-close:hover{background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.14))}
#ytc-buf-float .ytc-bf-close:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#3ea6ff);outline-offset:-2px}`;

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

    const bufEnabled = () => featureOn('playback');
    const bufAutoOn = () => bufEnabled() && get('bufferAuto', false) === true;
    const bufStallSec = () => {
      const v = get('bufferStallSec', 5);
      return STALL_TIMEOUTS.some(([opt]) => opt === v) ? v : 5;
    };
    const bufButtonOn = () => bufEnabled() && get('bufferButton', true) === true;

    function ensureBufStyle() {
      if (document.getElementById('ytc-buf-style')) return;
      const style = document.createElement('style');
      style.id = 'ytc-buf-style';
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

    function closeBufferFloat() {
      clearTimeout(bufFloatTimer);
      bufFloatTimer = 0;
      document.getElementById('ytc-buf-float')?.remove();
    }

    function scheduleBufferFloatHide() {
      clearTimeout(bufFloatTimer);
      bufFloatTimer = setTimeout(closeBufferFloat, 4000);
    }

    function showBufferFloat(title, meta, warn = false) {
      ensureBufStyle();
      let card = document.getElementById('ytc-buf-float');
      if (!card) {
        card = document.createElement('div');
        card.id = 'ytc-buf-float';
        card.setAttribute('role', 'region');
        card.setAttribute('aria-label', 'Buffer Recovery');
        card.addEventListener('mouseenter', () => { clearTimeout(bufFloatTimer); bufFloatTimer = 0; });
        card.addEventListener('mouseleave', () => { if (card.isConnected) scheduleBufferFloatHide(); });
        document.body.append(card);
      }
      card.classList.toggle('is-warn', Boolean(warn));
      card.textContent = '';

      const head = document.createElement('div');
      head.className = 'ytc-bf-head';
      head.setAttribute('role', 'status');
      head.setAttribute('aria-live', 'polite');

      const icon = makeBufSvg('ytc-bf-icon');
      icon.setAttribute('fill', 'none');
      icon.setAttribute('stroke', 'currentColor');
      icon.setAttribute('stroke-width', '2.2');
      icon.setAttribute('stroke-linecap', 'round');
      icon.setAttribute('stroke-linejoin', 'round');

      const text = document.createElement('div');
      text.className = 'ytc-bf-text';
      const h = document.createElement('p');
      h.className = 'ytc-bf-title';
      h.textContent = title;
      const m = document.createElement('p');
      m.className = 'ytc-bf-meta';
      m.textContent = meta;
      text.append(h, m);

      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'ytc-bf-close';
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
      if (!bufEnabled()) {
        if (!isAuto) showBufferFloat("Can't reload", 'Turn on Playback Custom first.', true);
        return false;
      }
      const videoId = videoIdFromUrl();
      const el = document.getElementById('movie_player');
      const video = document.querySelector('#movie_player video');
      if (!videoId || !el || !video) {
        if (!isAuto) showBufferFloat("Can't reload", 'Open a video first.', true);
        return false;
      }
      if (el.classList.contains('ad-showing')) {
        if (!isAuto) showBufferFloat('Reload skipped', 'Wait for the ad to end.', true);
        return false;
      }
      if (isLiveStream(el)) {
        if (!isAuto) showBufferFloat('Reload skipped', "Live streams can't be reloaded.", true);
        return false;
      }
      const now = Date.now();
      if (isAuto) {
        if (!bufAutoOn()) return false;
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
            if (!bufEnabled() || (isAuto && !bufAutoOn())) return;
            const v = document.querySelector('#movie_player video');
            const p = document.getElementById('movie_player');
            const id = videoIdFromUrl();
            if (!v || !p || !id || v.paused || v.ended || p.classList.contains('ad-showing') || isLiveStream(p)) return;
            const nowTime = Number.isFinite(v.currentTime) ? v.currentTime : 0;
            if (nowTime - baseTime < 0.25) {
              const retryTarget = Math.max(targetTime, Number(nowTime.toFixed(2)));
              hardReloadStream(p, v, id, retryTarget, false);
              document.dispatchEvent(new CustomEvent('ytc-buffer-recovered'));
              showBufferFloat('Stream reloaded', formatBufDetail(p, v, formatBufClock(retryTarget), reason));
            }
          }, 2500);
        }
      } else {
        usedHard = true;
        hardReloadStream(el, video, videoId, targetTime, wasPaused);
      }

      const btn = document.getElementById('ytc-buf-refresh');
      if (btn) {
        btn.classList.remove('is-spinning');
        void btn.offsetWidth;
        btn.classList.add('is-spinning');
      }

      document.dispatchEvent(new CustomEvent('ytc-buffer-recovered'));

      const ts = formatBufClock(targetTime);
      showBufferFloat(usedHard ? 'Video reloaded' : 'Buffer reloaded', formatBufDetail(el, video, ts, reason));
      return true;
    }

    function formatBufDetail(playerEl, videoEl, ts, reason) {
      const parts = [];
      try {
        const q =
          (typeof playerEl?.getPlaybackQualityLabel === 'function' && playerEl.getPlaybackQualityLabel()) ||
          (typeof playerEl?.getPlaybackQuality === 'function' && playerEl.getPlaybackQuality()) ||
          '';
        // getPlaybackQuality gives codes such as hd1080; show them the way YouTube's menu does (1080p)
        if (q && q !== 'unknown' && q !== 'auto') parts.push(QUALITY.find(([v]) => v === q)?.[1] || String(q));
      } catch (_) {}
      // A reload you asked for shows the speed; one that happened on its own says why instead
      const why = { stall: 'it got stuck', network: 'network error' }[reason];
      if (why) parts.unshift(why);
      else {
        const rate = Number(videoEl?.playbackRate);
        if (Number.isFinite(rate) && rate > 0) parts.push(`${Number(rate.toFixed(2))}x`);
      }
      return [`At ${ts}`, ...parts].join(' \u00b7 ');
    }

    function startStallTimer() {
      if (!bufAutoOn() || !videoIdFromUrl()) return;
      const video = document.querySelector('#movie_player video');
      if (!video || video.paused || video.ended) return;
      if (bufStallTimer) return;
      bufStallTimer = setTimeout(() => {
        bufStallTimer = 0;
        refreshVideoStream('stall');
      }, bufStallSec() * 1000);
    }

    function cancelStallTimer() {
      clearTimeout(bufStallTimer);
      bufStallTimer = 0;
    }

    function onBufTimeUpdate() {
      const video = document.querySelector('#movie_player video');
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
      const video = document.querySelector('#movie_player video');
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
      if (!bufAutoOn() || !videoIdFromUrl()) return;
      clearTimeout(bufNetTimer);
      bufNetTimer = setTimeout(() => {
        bufNetTimer = 0;
        refreshVideoStream('network');
      }, 1200);
    }

    function syncBufferButton() {
      const wanted = isTop && bufButtonOn() && Boolean(videoIdFromUrl());
      if (!wanted) {
        document.getElementById('ytc-buf-refresh')?.remove();
        return;
      }
      const controls = document.querySelector('#movie_player .ytp-right-controls');
      if (!controls) return;
      ensureBufStyle();
      let btn = document.getElementById('ytc-buf-refresh');
      if (!btn) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'ytc-buf-refresh';
        btn.className = 'ytp-button';
        btn.setAttribute('aria-label', 'Reload video buffer');
        btn.title = 'Reload video buffer';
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

    window.addEventListener('online', onNetChange);
    try { navigator.connection?.addEventListener?.('change', onNetChange); } catch {}
    document.addEventListener('ytc-buffer-refresh', () => refreshVideoStream('manual'));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !document.getElementById('ytc-panel') && document.getElementById('ytc-buf-float')) {
        closeBufferFloat();
      }
    });
    let bufSyncTimer = 0;
    let bufSyncTries = 0;

    function scheduleBufferSync() {
      clearTimeout(bufSyncTimer);
      bufSyncTimer = 0;
      bufSyncTries = 0;
      const tick = () => {
        hookBufferVideo();
        syncBufferButton();
        const needsButton = isTop && bufButtonOn() && Boolean(videoIdFromUrl());
        const hasVideo = Boolean(document.querySelector('#movie_player video'));
        const hasButton = !needsButton || Boolean(document.getElementById('ytc-buf-refresh'));
        if (!videoIdFromUrl() || (hasVideo && hasButton) || ++bufSyncTries >= 8) return;
        bufSyncTimer = setTimeout(tick, 400);
      };
      tick();
    }

    document.addEventListener('yt-navigate-finish', () => {
      resetBufferState();
      scheduleBufferSync();
    });
    window.addEventListener('yt-page-data-updated', scheduleBufferSync);
    document.addEventListener('ytc-change', () => {
      if (!bufEnabled()) clearBufferTimers();
      else if (!bufAutoOn()) {
        clearTimeout(bufStallTimer);
        bufStallTimer = 0;
        clearTimeout(bufNetTimer);
        bufNetTimer = 0;
      }
      scheduleBufferSync();
    });
    document.addEventListener('ytc-reapply', () => {
      bufRetries = 0;
      bufCooldownUntil = 0;
    });
    scheduleBufferSync();
  }

  // ---------- video screenshot ----------

  {
    const SHOT_STYLE_ID = 'ytc-shot-style';
    const shotEnabled = () => isTop && moduleOn('playback') && get('screenshotOn', false) === true;
    const shotButtonOn = () => shotEnabled() && get('screenshotButton', true) === true;
    const shotHotkeyOn = () => shotEnabled() && get('screenshotHotkey', true) === true;
    const shotFilterOn = () => get('screenshotFilter', false) === true;
    const shotAction = () => (get('screenshotAction', 'download') === 'copy' ? 'copy' : 'download');
    const shotFormat = () => {
      const f = get('screenshotFormat', 'png');
      if (f === 'webp') return { mime: 'image/webp', ext: 'webp', quality: 0.92 };
      if (f === 'jpeg') return { mime: 'image/jpeg', ext: 'jpg', quality: 0.92 };
      return { mime: 'image/png', ext: 'png', quality: undefined };
    };

    function shotToast(text) {
      quickToast('ytc-shot-toast', text);
    }

    function ensureShotStyle() {
      if (document.getElementById(SHOT_STYLE_ID)) return;
      const st = document.createElement('style');
      st.id = SHOT_STYLE_ID;
      st.textContent = [
        '#ytc-shot-btn{position:relative;display:inline-flex;align-items:center;justify-content:center;width:48px;height:100%;padding:0;border:0;background:none;color:#fff;cursor:pointer;opacity:.9;vertical-align:top}',
        '#movie_player.ytp-delhi-modern #ytc-shot-btn{width:48px;height:40px;padding:0;box-sizing:border-box}',
        '#ytc-shot-btn:hover{opacity:1}',
        '#ytc-shot-btn:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#065fd4);outline-offset:-3px;opacity:1}',
        '#ytc-shot-btn svg,#movie_player.ytp-delhi-modern #ytc-shot-btn svg{display:block;width:20px;height:20px;padding:0;box-sizing:content-box;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}',
      ].join('\n');
      (document.head || document.documentElement).append(st);
    }

    function makeShotSvg() {
      const NS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      const body = document.createElementNS(NS, 'path');
      body.setAttribute('d', 'M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z');
      const lens = document.createElementNS(NS, 'circle');
      lens.setAttribute('cx', '12');
      lens.setAttribute('cy', '13');
      lens.setAttribute('r', '4');
      svg.append(body, lens);
      return svg;
    }

    function formatShotTime(sec) {
      const total = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
      const h = Math.floor(total / 3600);
      const m = Math.floor((total % 3600) / 60);
      const s = total % 60;
      const pad = (n) => String(n).padStart(2, '0');
      return h > 0 ? `${pad(h)}-${pad(m)}-${pad(s)}` : `${pad(m)}-${pad(s)}`;
    }

    function buildShotFilename(video, ext = 'png') {
      const rawTitle = (document.querySelector('ytd-watch-metadata h1 yt-formatted-string, h1.ytd-watch-metadata')?.textContent || document.title || '')
        .replace(/\s*-\s*YouTube\s*$/i, '')
        .trim();
      const safe = rawTitle.replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, '_').slice(0, 80).replace(/^_+|_+$/g, '');
      const base = safe || videoIdFromUrl() || 'youtube-frame';
      return `${base}_${formatShotTime(video.currentTime)}.${ext}`;
    }

    function downloadShotBlob(blob, filename) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.style.display = 'none';
      (document.body || document.documentElement).append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function captureVideoScreenshot() {
      if (!shotEnabled() || location.pathname !== '/watch') return;
      const player = document.getElementById('movie_player');
      if (player?.classList.contains('ad-showing')) {
        shotToast('Screenshot unavailable during ads');
        return;
      }
      const video = player?.querySelector('video') || document.querySelector('video.html5-main-video');
      if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
        shotToast('No video frame ready');
        return;
      }
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        shotToast('Screenshot blocked by browser');
        return;
      }
      if (shotFilterOn() && video.style.filter) ctx.filter = video.style.filter;
      try {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      } catch {
        shotToast('Screenshot blocked by browser');
        return;
      }
      const wantCopy = shotAction() === 'copy';
      const fmt = wantCopy ? { mime: 'image/png', ext: 'png', quality: undefined } : shotFormat();
      const filename = buildShotFilename(video, fmt.ext);
      try {
        canvas.toBlob(async (blob) => {
          if (!blob) {
            shotToast('Screenshot blocked by browser');
            return;
          }
          if (wantCopy) {
            try {
              if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw new Error('no-clipboard');
              await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
              shotToast('Screenshot copied');
              return;
            } catch {
              downloadShotBlob(blob, filename);
              shotToast('Clipboard blocked, downloaded PNG');
              return;
            }
          }
          downloadShotBlob(blob, filename);
          shotToast('Screenshot saved');
        }, fmt.mime, fmt.quality);
      } catch {
        shotToast('Screenshot blocked by browser');
      }
    }

    function syncShotButton() {
      if (!shotButtonOn() || location.pathname !== '/watch' || !videoIdFromUrl()) {
        document.getElementById('ytc-shot-btn')?.remove();
        return;
      }
      const controls = document.querySelector('#movie_player .ytp-right-controls');
      if (!controls) return;
      ensureShotStyle();
      let btn = document.getElementById('ytc-shot-btn');
      const tip = shotHotkeyOn() ? 'Take video screenshot (Shift+S)' : 'Take video screenshot';
      if (!btn) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'ytc-shot-btn';
        btn.className = 'ytp-button';
        btn.setAttribute('aria-label', 'Take video screenshot');
        btn.append(makeShotSvg());
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          captureVideoScreenshot();
        });
      }
      btn.title = tip;
      const anchor = controls.querySelector('#ytc-buf-refresh, #ytc-vf-btn, #ytvf-btn, .ytp-settings-button');
      if (anchor && anchor.parentElement) {
        if (btn.nextElementSibling !== anchor) anchor.parentElement.insertBefore(btn, anchor);
      } else if (btn.parentElement !== controls) {
        controls.prepend(btn);
      }
    }

    let shotSyncTimer = 0;
    let shotSyncTries = 0;
    function scheduleShotSync() {
      clearTimeout(shotSyncTimer);
      shotSyncTimer = 0;
      shotSyncTries = 0;
      const tick = () => {
        syncShotButton();
        const needsButton = shotButtonOn() && location.pathname === '/watch' && Boolean(videoIdFromUrl());
        const hasButton = !needsButton || Boolean(document.getElementById('ytc-shot-btn'));
        if (!needsButton || hasButton || ++shotSyncTries >= 8) return;
        shotSyncTimer = setTimeout(tick, 400);
      };
      tick();
    }

    document.addEventListener('keydown', (e) => {
      if (!shotHotkeyOn() || location.pathname !== '/watch') return;
      if (!e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.key.toLowerCase() !== 's') return;
      if (document.getElementById('ytc-panel') || document.getElementById('ytc-vf-popover')) return;
      const t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      e.stopPropagation();
      captureVideoScreenshot();
    }, true);

    document.addEventListener('yt-navigate-finish', scheduleShotSync);
    window.addEventListener('yt-page-data-updated', scheduleShotSync);
    document.addEventListener('ytc-change', scheduleShotSync);
    document.addEventListener('ytc-reapply', scheduleShotSync);
    scheduleShotSync();
  }

  // ---------- newest comments first ----------

  if (isTop) {
    const newestOn = () => moduleOn('playback') && get('commentsNewest', false) === true && !(moduleOn('quiet') && get('quietComments', false) === true);
    // The video whose comments were sorted or left alone. One try each, so the user's own choice stays
    let doneId = '';
    let wasOn = newestOn();
    let timer = 0;

    // The comments of the last video stay on the page for a moment, so the first one has to link to this video
    function commentsOf(id) {
      const href = document.querySelector('ytd-comments ytd-comment-thread-renderer #published-time-text a')?.getAttribute('href');
      return Boolean(href) && new URL(href, 'https://www.youtube.com').searchParams.get('v') === id;
    }

    function sortNewest() {
      timer = 0;
      const id = location.pathname === '/watch' ? videoIdFromUrl() : '';
      if (!newestOn() || !id || id === doneId) {
        observer.disconnect();
        return;
      }
      if (!commentsOf(id)) return;
      doneId = id;
      observer.disconnect();
      // YouTube puts a linked comment on top only in its own order
      if (new URLSearchParams(location.search).has('lc')) return;
      // Top, then Newest, in every language. Any other list is left alone
      const choices = document.querySelectorAll('ytd-comments ytd-comments-header-renderer yt-sort-filter-sub-menu-renderer tp-yt-paper-listbox a');
      if (choices.length === 2 && choices[0].getAttribute('aria-selected') === 'true') choices[1].click();
    }

    const observer = new MutationObserver(() => {
      if (!timer) timer = setTimeout(sortNewest, 200);
    });

    function watchComments() {
      observer.disconnect();
      const id = location.pathname === '/watch' ? videoIdFromUrl() : '';
      if (!newestOn() || !id || id === doneId) return;
      observer.observe(document.documentElement, { childList: true, subtree: true });
      if (!timer) timer = setTimeout(sortNewest, 200);
    }

    document.addEventListener('ytc-change', () => {
      const on = newestOn();
      if (on === wasOn) return;
      wasOn = on;
      // Comments that are being read already keep their order
      const id = videoIdFromUrl();
      if (on && commentsOf(id)) doneId = id;
      watchComments();
    });
    document.addEventListener('yt-navigate-finish', watchComments);
    watchComments();
  }

  // ---------- pause on open and pause other tabs ----------

  if (isTop) {
    const openPause = () => {
      const value = moduleOn('playback') ? get('openPause', 'leave') : 'leave';
      return OPEN_PAUSES.some(([v]) => v === value) ? value : 'leave';
    };
    // The video this tab was opened with, when that happened in the background
    const openedHidden = document.hidden && location.pathname === '/watch' ? videoIdFromUrl() : '';
    // Every video counts once, whatever the setting is, so a later choice never stops a video being watched
    let seenId = '';
    // The video before this one played to its end, so the next one was not opened by the user
    let carriesOn = false;
    let channel = null;

    const mainVideo = (target) => target instanceof HTMLVideoElement && Boolean(target.closest('#movie_player'));

    function pauseOnOpen(video) {
      const id = location.pathname === '/watch' ? videoIdFromUrl() : '';
      if (!id || id === seenId) return;
      const followsOn = carriesOn;
      seenId = id;
      carriesOn = false;
      const mode = openPause();
      if ((mode === 'always' && !followsOn) || (mode === 'background' && id === openedHidden)) video.pause();
    }

    function syncChannel() {
      const wanted = moduleOn('playback') && get('pauseOthers', false) === true && typeof BroadcastChannel === 'function';
      if (wanted === Boolean(channel)) return;
      if (!wanted) {
        channel.close();
        channel = null;
        return;
      }
      channel = new BroadcastChannel('ytc-playing');
      channel.onmessage = () => {
        for (const video of document.querySelectorAll('#movie_player video, #shorts-player video')) if (!video.paused) video.pause();
      };
    }

    // Media events do not bubble, but they do pass the document on the way down
    document.addEventListener('playing', (e) => {
      if (mainVideo(e.target)) pauseOnOpen(e.target);
      const video = e.target;
      if (!channel || document.hidden || !(video instanceof HTMLVideoElement) || !video.closest('#movie_player, #shorts-player')) return;
      if (!video.paused && !video.muted && video.volume > 0) channel.postMessage('playing');
    }, true);

    for (const type of ['pause', 'ended']) {
      document.addEventListener(type, (e) => {
        if (!mainVideo(e.target) || playerEl()?.classList.contains('ad-showing')) return;
        carriesOn = e.target.ended || e.target.duration - e.target.currentTime < 2;
      }, true);
    }
    // Choosing another video after the end is opening it. Clicks made by scripts do not count
    document.addEventListener('click', (e) => {
      if (e.isTrusted && e.target instanceof Element && e.target.closest('a[href]')) carriesOn = false;
    }, true);
    // The player was emptied away from the watch page, so the same video can be opened again
    document.addEventListener('emptied', (e) => {
      if (mainVideo(e.target) && location.pathname !== '/watch') seenId = '';
    }, true);

    document.addEventListener('ytc-change', syncChannel);
    document.addEventListener('ytc-reapply', syncChannel);
    syncChannel();
    // The script starts late, so the first video may be playing already
    const video = currentVideo();
    if (video && !video.paused) pauseOnOpen(video);
  }

  // ---------- section loop ----------

  {
    const MIN_GAP = 1;
    const loopEnabled = () => isTop && moduleOn('playback') && get('loopOn', false) === true;
    const loopButtonOn = () => loopEnabled() && get('loopButton', true) === true;
    const loopHotkeyOn = () => loopEnabled() && get('loopHotkey', true) === true;
    // In memory only: a loop belongs to the video it was made on. Times keep their fractions, the panel shows seconds
    const loop = { id: '', start: null, end: null };
    // True while playback has not passed the end yet. A seek past the end clears it, so the video can play on there
    let beforeEnd = true;
    let loopTimer = 0;

    const inAd = () => Boolean(playerEl()?.classList.contains('ad-showing'));
    const runs = () => loopEnabled() && loop.start !== null && loop.end !== null && loop.id === videoIdFromUrl();
    const lengthOf = (video) => (Number.isFinite(video?.duration) && video.duration > 0 ? video.duration : 0);
    const label = (sec) => clock(sec, lengthOf(currentVideo()) >= 3600);
    const loopToast = (text) => quickToast('ytc-loop-toast', text, document.fullscreenElement);

    function backToStart() {
      const video = currentVideo();
      clearTimeout(loopTimer);
      loopTimer = 0;
      if (!video) return;
      const ended = video.ended;
      beforeEnd = true;
      video.currentTime = loop.start;
      if (ended) video.play()?.catch?.(() => {});
    }

    // timeupdate comes about four times a second, so the last stretch runs on a timer
    function watchEnd() {
      clearTimeout(loopTimer);
      loopTimer = 0;
      if (loop.id && loop.id !== videoIdFromUrl()) clearLoop();
      const video = currentVideo();
      if (!runs() || !video || video.paused || video.seeking || inAd()) return;
      const length = lengthOf(video);
      if (!length) return;
      const rate = video.playbackRate || 1;
      // YouTube moves on by itself when the video ends, so the jump comes just before that
      const last = length - Math.max(document.hidden ? 1 : 0.3, rate * 0.2);
      const at = beforeEnd ? Math.min(loop.end, last) : last;
      const left = (at - video.currentTime) / rate;
      if (left <= 0.01) backToStart();
      else if (left < 1.5) loopTimer = setTimeout(watchEnd, left * 1000);
    }

    sectionLoop.runs = () => runs() && !inAd();

    function clearLoop() {
      clearTimeout(loopTimer);
      loopTimer = 0;
      Object.assign(loop, { id: '', start: null, end: null });
      beforeEnd = true;
      paintLoop();
    }

    // Sets one side; a side that comes after the other one swaps with it. Returns false when they are too close
    function setSide(side, sec) {
      const video = currentVideo();
      const length = lengthOf(video);
      if (!length) return false;
      hookLoopVideo();
      const id = videoIdFromUrl();
      const next = loop.id === id ? { start: loop.start, end: loop.end } : { start: null, end: null };
      next[side] = Math.min(Math.max(0, sec), length);
      if (next.start !== null && next.end !== null) {
        if (next.start > next.end) [next.start, next.end] = [next.end, next.start];
        if (next.end - next.start < MIN_GAP) {
          loopToast('Start and end need 1 second between them');
          return false;
        }
      }
      Object.assign(loop, { id, ...next });
      if (runs()) {
        const now = video.currentTime;
        beforeEnd = true;
        if (now < loop.start || now >= loop.end) backToStart();
      }
      paintLoop();
      watchEnd();
      return true;
    }

    function stepLoop() {
      const video = currentVideo();
      if (!video || !lengthOf(video)) return;
      if (isLiveStream(playerEl())) {
        loopToast("Live streams can't be looped");
        return;
      }
      if (inAd()) {
        loopToast('Wait for the ad to end');
        return;
      }
      if (runs()) {
        clearLoop();
        loopToast('Loop cleared');
        return;
      }
      const side = loop.id === videoIdFromUrl() && loop.start !== null ? 'end' : 'start';
      if (!setSide(side, video.currentTime)) return;
      loopToast(runs() ? `Looping ${label(loop.start)} to ${label(loop.end)}` : `Loop start ${label(loop.start)}`);
    }

    // ----- button, panel and marks -----

    const loopEl = (tag, className, text) => {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text) node.textContent = text;
      if (tag === 'button') node.type = 'button';
      return node;
    };

    function loopSvg(paths) {
      const NS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      for (const d of paths) {
        const path = document.createElementNS(NS, 'path');
        path.setAttribute('d', d);
        svg.append(path);
      }
      return svg;
    }

    function ensureLoopStyle() {
      if (document.getElementById('ytc-loop-style')) return;
      const st = document.createElement('style');
      st.id = 'ytc-loop-style';
      st.textContent = `
#ytc-loop-btn{position:relative;display:inline-flex;align-items:center;justify-content:center;width:48px;height:100%;padding:0;border:0;background:none;color:#fff;cursor:pointer;opacity:.9;vertical-align:top}
#movie_player.ytp-delhi-modern #ytc-loop-btn{width:48px;height:40px;padding:0;box-sizing:border-box}
#ytc-loop-btn:hover,#ytc-loop-btn.is-on{opacity:1}
#ytc-loop-btn:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#065fd4);outline-offset:-3px;opacity:1}
#ytc-loop-btn svg,#movie_player.ytp-delhi-modern #ytc-loop-btn svg{display:block;width:20px;height:20px;padding:0;box-sizing:content-box;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
#ytc-loop-btn.is-on{color:#3ea6ff}
#ytc-loop-btn.is-on::after{content:'';position:absolute;left:14px;right:14px;bottom:3px;height:3px;border-radius:2px;background:#3ea6ff}
#movie_player.ytp-autohide:has(#ytc-loop-pop) :is(.ytp-chrome-bottom,.ytp-gradient-bottom,.ytp-progress-bar-container){opacity:1!important;visibility:visible!important}
#movie_player.ytp-autohide #ytc-loop-pop{cursor:default}
#ytc-loop-pop,#ytc-loop-pop *{box-sizing:border-box}
#ytc-loop-pop{position:absolute;right:12px;bottom:68px;z-index:2200;width:264px;padding:0 16px 6px;border-radius:12px;background:rgba(28,28,28,.96);color:#f1f1f1;box-shadow:0 12px 32px rgba(0,0,0,.6);font:400 13px/1.4 Roboto,Arial,sans-serif;text-align:left}
#ytc-loop-pop:focus{outline:0}
#ytc-loop-pop :is(button,input):focus-visible{outline:2px solid #3ea6ff;outline-offset:1px}
#ytc-loop-pop .ytc-loop-head{display:flex;align-items:center;gap:8px;margin-right:-8px;padding-top:6px;white-space:nowrap}
#ytc-loop-pop .ytc-loop-title{font-size:15px;font-weight:500}
#ytc-loop-pop .ytc-loop-state{color:#aaa;font-size:12px}
#ytc-loop-pop .ytc-loop-state.is-on{color:#7cc2ff}
#ytc-loop-pop button{height:32px;padding:0 10px;border:0;border-radius:16px;background:none;color:#3ea6ff;font:500 12.5px Roboto,Arial,sans-serif;white-space:nowrap;cursor:pointer}
#ytc-loop-pop button:hover:not(:disabled){background:rgba(255,255,255,.1)}
#ytc-loop-pop button:disabled{color:#bbb;opacity:.35;cursor:default}
#ytc-loop-pop .ytc-loop-clear{margin-left:auto;padding:0 8px;color:#ddd}
#ytc-loop-pop .ytc-loop-close{display:inline-flex;align-items:center;justify-content:center;width:32px;padding:0;color:#ddd}
#ytc-loop-pop svg{display:block;width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round}
#ytc-loop-pop .ytc-loop-row{display:grid;grid-template-columns:40px 72px 1fr;align-items:center;gap:8px;min-height:38px}
#ytc-loop-pop .ytc-loop-row label{color:#e8e8e8;font-size:12px;font-weight:500;cursor:pointer}
#ytc-loop-pop .ytc-loop-row button{justify-self:end}
#ytc-loop-pop input{width:72px;height:32px;margin:0;padding:0 4px;border:1px solid rgba(255,255,255,.18);border-radius:8px;background:#181818;color:#f1f1f1;font:400 13px Roboto,Arial,sans-serif;font-variant-numeric:tabular-nums;text-align:center}
#ytc-loop-pop input::placeholder{color:#aaa;opacity:1}
#ytc-loop-pop input:disabled{opacity:.5}
#ytc-loop-marks{position:absolute;inset:0;z-index:42;pointer-events:none}
#ytc-loop-marks span{position:absolute;top:50%;transform:translateY(-50%)}
#ytc-loop-marks .ytc-loop-band{height:8px;background:rgba(62,166,255,.55)}
#ytc-loop-marks .ytc-loop-tick{width:3px;height:16px;margin-left:-1px;border-radius:1px;background:#3ea6ff;box-shadow:0 0 0 1px rgba(0,0,0,.6)}`;
      (document.head || document.documentElement).append(st);
    }

    function paintMarks() {
      const bar = playerEl()?.querySelector('.ytp-progress-bar');
      const length = lengthOf(currentVideo());
      let marks = document.getElementById('ytc-loop-marks');
      const mine = loopEnabled() && loop.id && loop.id === videoIdFromUrl() && !inAd();
      if (!mine || !bar || !length) {
        marks?.remove();
        return;
      }
      const key = `${loop.start} ${loop.end} ${length}`;
      if (marks?.parentElement === bar && marks.dataset.key === key) return;
      marks?.remove();
      marks = loopEl('div');
      marks.id = 'ytc-loop-marks';
      marks.dataset.key = key;
      marks.setAttribute('aria-hidden', 'true');
      const percent = (sec) => `${(sec / length) * 100}%`;
      if (loop.start !== null && loop.end !== null) {
        const band = loopEl('span', 'ytc-loop-band');
        band.style.left = percent(loop.start);
        band.style.width = percent(loop.end - loop.start);
        marks.append(band);
      }
      for (const sec of [loop.start, loop.end]) {
        if (sec === null) continue;
        const tick = loopEl('span', 'ytc-loop-tick');
        tick.style.left = percent(sec);
        marks.append(tick);
      }
      bar.append(marks);
    }

    function paintButton() {
      const btn = document.getElementById('ytc-loop-btn');
      if (!btn) return;
      const on = runs();
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-label', on ? `Section Loop, on from ${label(loop.start)} to ${label(loop.end)}` : 'Section Loop');
      btn.setAttribute('aria-expanded', String(Boolean(document.getElementById('ytc-loop-pop'))));
      btn.title = loopHotkeyOn() ? 'Loop a section (Shift+L)' : 'Loop a section';
    }

    function paintPanel() {
      const pop = document.getElementById('ytc-loop-pop');
      if (!pop) return;
      const on = runs();
      const state = pop.querySelector('.ytc-loop-state');
      const text = on ? 'On' : loop.start !== null ? 'Set end' : loop.end !== null ? 'Set start' : 'Off';
      if (state.textContent !== text) state.textContent = text;
      state.classList.toggle('is-on', on);
      pop.querySelector('.ytc-loop-clear').disabled = loop.start === null && loop.end === null;
      const ad = inAd();
      for (const side of ['start', 'end']) {
        const input = pop.querySelector(`#ytc-loop-${side}`);
        const value = loop[side] === null ? '' : label(loop[side]);
        // The box shows whole seconds; only a text the user changed counts as a new time
        if (input.dataset.shown !== value) {
          input.dataset.shown = value;
          input.value = value;
        }
        input.disabled = ad;
        input.closest('.ytc-loop-row').querySelector('button').disabled = ad;
      }
    }

    function paintLoop() {
      paintMarks();
      paintButton();
      paintPanel();
    }

    function readBox(side, input) {
      if (input.value === input.dataset.shown) return;
      const sec = input.value.trim() ? parseClock(input.value) : null;
      if (sec === null || !setSide(side, sec)) input.value = input.dataset.shown;
      // A clamped or swapped time can read the same as before
      else input.value = input.dataset.shown;
    }

    function closeLoopPanel(focusButton) {
      const pop = document.getElementById('ytc-loop-pop');
      document.removeEventListener('pointerdown', loopOutside, true);
      document.removeEventListener('click', loopOutside, true);
      document.removeEventListener('keydown', loopPanelKey, true);
      window.removeEventListener('resize', placeLoopPanel);
      if (!pop) return;
      pop.remove();
      paintButton();
      if (focusButton) document.getElementById('ytc-loop-btn')?.focus();
    }

    // Stays open for presses on the player, because that is how the next time is found. Video Filter and YouTube's
    // Settings use the same place, so opening those closes it
    function loopOutside(e) {
      // Other parts of this script click YouTube's buttons too, like Auto expand description
      if (!e.isTrusted) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('#ytc-loop-pop, #ytc-loop-btn')) return;
      if (target && playerEl()?.contains(target) && !target.closest('#ytc-vf-btn, #ytc-boost-btn, .ytp-settings-button')) return;
      closeLoopPanel(false);
    }

    function loopPanelKey(e) {
      if (e.key !== 'Escape' || document.getElementById('ytc-panel') || document.getElementById('ytc-dialog')) return;
      e.preventDefault();
      e.stopPropagation();
      const pop = document.getElementById('ytc-loop-pop');
      if (document.activeElement?.tagName === 'INPUT' && pop?.contains(document.activeElement)) {
        pop.querySelector('.ytc-loop-close').focus();
        return;
      }
      closeLoopPanel(true);
    }

    function placeLoopPanel() {
      popoverAboveBar(document.getElementById('ytc-loop-pop'), document.getElementById('ytc-loop-btn'), playerEl());
    }

    function openLoopPanel() {
      const player = playerEl();
      if (!player) return;
      vfCloseNativePlayerPopups(player, document.getElementById('ytc-loop-btn'));
      const pop = loopEl('div');
      pop.id = 'ytc-loop-pop';
      pop.tabIndex = -1;
      pop.setAttribute('role', 'dialog');
      pop.setAttribute('aria-label', 'Section Loop');
      const head = loopEl('div', 'ytc-loop-head');
      const state = loopEl('span', 'ytc-loop-state');
      state.setAttribute('aria-live', 'polite');
      const clear = loopEl('button', 'ytc-loop-clear', 'Clear');
      clear.addEventListener('click', () => {
        clearLoop();
        // The button is disabled now, so the keyboard would lose its place
        pop.querySelector('#ytc-loop-start').focus();
      });
      const close = loopEl('button', 'ytc-loop-close');
      close.setAttribute('aria-label', 'Close');
      close.append(loopSvg(['M6 6l12 12', 'M18 6L6 18']));
      close.addEventListener('click', () => closeLoopPanel(true));
      head.append(loopEl('span', 'ytc-loop-title', 'Section Loop'), state, clear, close);
      pop.append(head);
      for (const [side, name] of [['start', 'Start'], ['end', 'End']]) {
        const row = loopEl('div', 'ytc-loop-row');
        const input = loopEl('input');
        input.id = `ytc-loop-${side}`;
        input.type = 'text';
        input.placeholder = '0:00';
        input.autocomplete = 'off';
        input.dataset.shown = '';
        input.addEventListener('change', () => readBox(side, input));
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') readBox(side, input);
        });
        const caption = loopEl('label', '', name);
        caption.htmlFor = input.id;
        const now = loopEl('button', '', 'Set to now');
        now.setAttribute('aria-label', `Set to now: ${name.toLowerCase()}`);
        now.addEventListener('click', () => {
          const video = currentVideo();
          if (video && !inAd()) setSide(side, video.currentTime);
        });
        row.append(caption, input, now);
        pop.append(row);
      }
      // Clicks and keys in the panel must not reach the player's own controls
      for (const type of ['click', 'dblclick', 'mousedown', 'pointerdown', 'keydown', 'keyup']) {
        pop.addEventListener(type, (e) => e.stopPropagation());
      }
      player.append(pop);
      document.addEventListener('pointerdown', loopOutside, true);
      document.addEventListener('click', loopOutside, true);
      document.addEventListener('keydown', loopPanelKey, true);
      window.addEventListener('resize', placeLoopPanel);
      paintLoop();
      placeLoopPanel();
      pop.focus({ preventScroll: true });
    }

    function hookLoopVideo() {
      const video = currentVideo();
      if (!video || loopHooked.has(video)) return;
      loopHooked.add(video);
      const tick = () => {
        if (!loop.id && !document.getElementById('ytc-loop-pop')) return;
        watchEnd();
        paintMarks();
        paintPanel();
      };
      for (const type of ['timeupdate', 'play', 'playing', 'pause', 'ratechange', 'seeked']) video.addEventListener(type, tick);
      video.addEventListener('durationchange', () => syncLoop());
      video.addEventListener('seeking', () => {
        if (runs() && !inAd()) beforeEnd = video.currentTime < loop.end;
      });
      video.addEventListener('ended', () => {
        if (sectionLoop.runs()) backToStart();
      });
    }
    const loopHooked = new WeakSet();

    // Returns false while the player is not ready for the button yet
    function syncLoop() {
      if (loop.id && (!loopEnabled() || loop.id !== videoIdFromUrl())) clearLoop();
      const player = playerEl();
      const here = loopEnabled() && location.pathname === '/watch' && Boolean(videoIdFromUrl());
      if (here) {
        ensureLoopStyle();
        hookLoopVideo();
      } else document.getElementById('ytc-loop-style')?.remove();
      let btn = document.getElementById('ytc-loop-btn');
      if (!here || !loopButtonOn() || isLiveStream(player)) {
        closeLoopPanel(false);
        btn?.remove();
        paintMarks();
        return true;
      }
      const controls = player?.querySelector('.ytp-right-controls');
      if (!controls) return false;
      if (!btn) {
        btn = loopEl('button', 'ytp-button');
        btn.id = 'ytc-loop-btn';
        btn.setAttribute('aria-controls', 'ytc-loop-pop');
        btn.append(loopSvg(['M17 2l4 4-4 4', 'M3 11V9a3 3 0 0 1 3-3h15', 'M7 22l-4-4 4-4', 'M21 13v2a3 3 0 0 1-3 3H3']));
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (document.getElementById('ytc-loop-pop')) closeLoopPanel(true);
          else openLoopPanel();
        });
      }
      const anchor = controls.querySelector('#ytc-shot-btn, #ytc-buf-refresh, #ytc-vf-btn, #ytvf-btn, .ytp-settings-button');
      if (anchor?.parentElement) {
        if (btn.nextElementSibling !== anchor) anchor.parentElement.insertBefore(btn, anchor);
      } else if (btn.parentElement !== controls) controls.prepend(btn);
      paintLoop();
      return true;
    }

    let loopSyncTimer = 0;
    function scheduleLoopSync() {
      clearTimeout(loopSyncTimer);
      let tries = 0;
      const tick = () => {
        if (syncLoop() || ++tries >= 8) return;
        loopSyncTimer = setTimeout(tick, 400);
      };
      tick();
    }

    document.addEventListener('keydown', (e) => {
      if (!loopHotkeyOn() || location.pathname !== '/watch') return;
      if (!e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.key.toLowerCase() !== 'l') return;
      if (document.querySelector('#ytc-panel, #ytc-dialog, #ytc-vf-popover')) return;
      const t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      e.stopPropagation();
      stepLoop();
    }, true);

    document.addEventListener('ytc-mini', () => closeLoopPanel(false));
    document.addEventListener('yt-navigate-finish', scheduleLoopSync);
    window.addEventListener('yt-page-data-updated', scheduleLoopSync);
    document.addEventListener('ytc-change', scheduleLoopSync);
    document.addEventListener('ytc-reapply', scheduleLoopSync);
    document.addEventListener('ytc-buffer-recovered', scheduleLoopSync);
    scheduleLoopSync();
  }

  // ---------- player extras: volume booster, cinema mode, picture-in-picture ----------

  if (isTop) {
    const extrasHere = () => moduleOn('playback') && location.pathname === '/watch' && Boolean(videoIdFromUrl());
    const boostOn = () => extrasHere() && get('boostOn', false) === true;
    const cinemaOn = () => extrasHere() && get('cinemaOn', false) === true;
    const inAd = () => Boolean(playerEl()?.classList.contains('ad-showing'));
    const say = (text) => quickToast('ytc-extras-toast', text, document.fullscreenElement);

    // ----- volume booster -----

    // A video can be routed through the browser's audio system once, and stays there until the page reloads
    let audio = null;
    let boost = 100;
    let boostId = '';

    function routeSound(video) {
      if (audio?.video === video) return true;
      const Context = window.AudioContext;
      // Sound from another site would come out silent; YouTube feeds its player from the page itself
      if (!Context || /^https?:/.test(video.currentSrc)) return false;
      let context = audio?.context;
      try {
        context ||= new Context();
        const source = context.createMediaElementSource(video);
        const gain = context.createGain();
        const limiter = context.createDynamicsCompressor();
        limiter.threshold.value = -6;
        limiter.knee.value = 6;
        limiter.ratio.value = 12;
        limiter.attack.value = 0.003;
        limiter.release.value = 0.25;
        gain.connect(limiter);
        limiter.connect(context.destination);
        source.connect(context.destination);
        audio = { video, context, source, gain, boosted: false };
        return true;
      } catch {
        if (!audio) context?.close?.();
        return false;
      }
    }

    // At 100%, and during ads, the sound goes straight out, untouched
    function applyBoost() {
      if (!audio) return;
      const wanted = boost > 100 && !inAd();
      audio.gain.gain.value = boost / 100;
      if (wanted !== audio.boosted) {
        audio.source.disconnect();
        audio.source.connect(wanted ? audio.gain : audio.context.destination);
        audio.boosted = wanted;
      }
      if (audio.context.state !== 'running') audio.context.resume().catch(() => {});
    }

    function setBoost(value) {
      const video = currentVideo();
      if (!video) return;
      if (value > 100 && !routeSound(video)) {
        boost = 100;
        say("Another extension is using this video's sound");
      } else {
        boost = value;
        boostId = videoIdFromUrl();
      }
      applyBoost();
      paintExtras();
    }

    document.addEventListener('playing', (e) => { if (e.target === audio?.video) applyBoost(); }, true);

    // ----- cinema mode -----

    let cinemaTimer = 0;
    let cinemaSize = null;

    // One dark layer with a hole where the player is, so nothing in the page has to move
    function placeCinema() {
      const layer = document.getElementById('ytc-cinema');
      const box = playerEl()?.getBoundingClientRect();
      if (!layer || !box) return;
      const [l, t, r, b] = [box.left, box.top, box.right, box.bottom].map((n) => Math.round(n));
      const c = parseFloat(getComputedStyle(playerEl()).borderTopLeftRadius) || 0;
      const w = Math.max(innerWidth, r);
      const h = Math.max(innerHeight, b);
      const path = `path(evenodd,"M0 0H${w}V${h}H0Z M${l + c} ${t}H${r - c}Q${r} ${t} ${r} ${t + c}V${b - c}Q${r} ${b} ${r - c} ${b}H${l + c}Q${l} ${b} ${l} ${b - c}V${t + c}Q${l} ${t} ${l + c} ${t}Z")`;
      if (layer.dataset.path !== path) {
        layer.dataset.path = path;
        layer.style.clipPath = path;
      }
    }

    function stopCinema() {
      const layer = document.getElementById('ytc-cinema');
      if (!layer) return;
      layer.remove();
      clearInterval(cinemaTimer);
      cinemaSize?.disconnect();
      cinemaSize = null;
      window.removeEventListener('scroll', placeCinema, true);
      window.removeEventListener('resize', placeCinema);
      document.removeEventListener('keydown', cinemaKey, true);
      paintExtras();
    }

    function cinemaKey(e) {
      if (e.key !== 'Escape' || document.fullscreenElement) return;
      if (document.querySelector('#ytc-panel, #ytc-dialog, #ytc-vf-popover, #ytc-loop-pop, #ytc-boost-pop') || isTyping(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      stopCinema();
    }

    function startCinema() {
      const player = playerEl();
      if (!player || document.getElementById('ytc-cinema')) return;
      const layer = document.createElement('div');
      layer.id = 'ytc-cinema';
      layer.setAttribute('aria-hidden', 'true');
      layer.style.cssText = 'position:fixed;inset:0;z-index:2201';
      layer.style.background = `rgba(0,0,0,${read(rowOf('cinemaDark')) / 100})`;
      layer.addEventListener('click', (e) => {
        e.stopPropagation();
        stopCinema();
      });
      document.body.append(layer);
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) layer.animate?.([{ opacity: 0 }, { opacity: 1 }], 200);
      cinemaSize = new ResizeObserver(placeCinema);
      cinemaSize.observe(player);
      window.addEventListener('scroll', placeCinema, true);
      window.addEventListener('resize', placeCinema);
      document.addEventListener('keydown', cinemaKey, true);
      // Parts of the page above the player can still load and push it down
      cinemaTimer = setInterval(placeCinema, 500);
      placeCinema();
      paintExtras();
    }

    // ----- picture-in-picture -----

    async function togglePip() {
      try {
        if (document.pictureInPictureElement) await document.exitPictureInPicture();
        else await currentVideo().requestPictureInPicture();
      } catch {
        say("Picture-in-Picture can't open for this video");
      }
    }

    document.addEventListener('keydown', (e) => {
      if (!extrasHere() || get('pipHotkey', false) !== true || !document.pictureInPictureEnabled) return;
      if (!e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.key.toLowerCase() !== 'i') return;
      if (document.querySelector('#ytc-panel, #ytc-dialog, #ytc-vf-popover') || isTyping(e.target) || !currentVideo()) return;
      e.preventDefault();
      e.stopPropagation();
      togglePip();
    }, true);

    // ----- buttons and the booster panel -----

    const make = (tag, className, text) => {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text) node.textContent = text;
      if (tag === 'button') node.type = 'button';
      return node;
    };
    function icon(paths) {
      const NS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      for (const d of paths) {
        const path = document.createElementNS(NS, 'path');
        path.setAttribute('d', d);
        svg.append(path);
      }
      return svg;
    }

    function ensureExtrasStyle() {
      if (document.getElementById('ytc-extras-style')) return;
      const st = make('style');
      st.id = 'ytc-extras-style';
      const btn = ':is(#ytc-boost-btn,#ytc-cinema-btn)';
      st.textContent = `
${btn}{position:relative;display:inline-flex;align-items:center;justify-content:center;width:48px;height:100%;padding:0;border:0;background:none;color:#fff;cursor:pointer;opacity:.9;vertical-align:top}
#movie_player.ytp-delhi-modern ${btn}{width:48px;height:40px;padding:0;box-sizing:border-box}
${btn}:hover,${btn}.is-on{opacity:1}
${btn}:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#065fd4);outline-offset:-3px;opacity:1}
${btn} svg,#movie_player.ytp-delhi-modern ${btn} svg{display:block;width:20px;height:20px;padding:0;box-sizing:content-box;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
${btn}.is-on{color:#3ea6ff}
${btn}.is-on::after{content:'';position:absolute;left:14px;right:14px;bottom:3px;height:3px;border-radius:2px;background:#3ea6ff}
#movie_player.ytp-autohide:has(#ytc-boost-pop) :is(.ytp-chrome-bottom,.ytp-gradient-bottom,.ytp-progress-bar-container){opacity:1!important;visibility:visible!important}
#ytc-boost-pop,#ytc-boost-pop *{box-sizing:border-box}
#ytc-boost-pop{position:absolute;right:12px;bottom:68px;z-index:2200;width:264px;padding:0 16px 12px;border-radius:12px;background:rgba(28,28,28,.96);color:#f1f1f1;box-shadow:0 12px 32px rgba(0,0,0,.6);font:400 13px/1.4 Roboto,Arial,sans-serif;text-align:left;cursor:default}
#ytc-boost-pop:focus{outline:0}
#ytc-boost-pop :is(button,input):focus-visible{outline:2px solid #3ea6ff;outline-offset:1px}
#ytc-boost-pop .ytc-boost-head{display:flex;align-items:center;gap:8px;margin-right:-8px;padding-top:6px;white-space:nowrap}
#ytc-boost-pop .ytc-boost-title{font-size:15px;font-weight:500}
#ytc-boost-pop output{color:#aaa;font-size:12px;font-variant-numeric:tabular-nums}
#ytc-boost-pop output.is-on{color:#7cc2ff}
#ytc-boost-pop button{height:32px;padding:0 8px;border:0;border-radius:16px;background:none;color:#ddd;font:500 12.5px Roboto,Arial,sans-serif;cursor:pointer}
#ytc-boost-pop button:hover:not(:disabled){background:rgba(255,255,255,.1)}
#ytc-boost-pop button:disabled{opacity:.35;cursor:default}
#ytc-boost-pop .ytc-boost-reset{margin-left:auto}
#ytc-boost-pop .ytc-boost-close{display:inline-flex;align-items:center;justify-content:center;width:32px;padding:0}
#ytc-boost-pop svg{display:block;width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round}
#ytc-boost-pop input{display:block;width:100%;height:24px;margin:4px 0 0;accent-color:#3ea6ff;cursor:pointer}
#ytc-boost-pop .ytc-boost-ends{display:flex;justify-content:space-between;color:#aaa;font-size:12px}`;
      (document.head || document.documentElement).append(st);
    }

    function paintExtras() {
      const boosted = boost > 100;
      const boostBtn = document.getElementById('ytc-boost-btn');
      if (boostBtn) {
        boostBtn.classList.toggle('is-on', boosted);
        boostBtn.setAttribute('aria-label', boosted ? `Volume booster, ${boost}%` : 'Volume booster');
        boostBtn.setAttribute('aria-expanded', String(Boolean(document.getElementById('ytc-boost-pop'))));
        boostBtn.title = boosted ? `Volume booster (${boost}%)` : 'Volume booster';
      }
      const cinemaBtn = document.getElementById('ytc-cinema-btn');
      if (cinemaBtn) {
        const on = Boolean(document.getElementById('ytc-cinema'));
        cinemaBtn.classList.toggle('is-on', on);
        cinemaBtn.setAttribute('aria-pressed', String(on));
      }
      const pop = document.getElementById('ytc-boost-pop');
      if (!pop) return;
      const range = pop.querySelector('input');
      if (Number(range.value) !== boost) range.value = String(boost);
      range.setAttribute('aria-valuetext', `${boost}%`);
      const value = pop.querySelector('output');
      value.textContent = `${boost}%`;
      value.classList.toggle('is-on', boosted);
      pop.querySelector('.ytc-boost-reset').disabled = !boosted;
    }

    const placeBoost = () => popoverAboveBar(document.getElementById('ytc-boost-pop'), document.getElementById('ytc-boost-btn'), playerEl());

    function closeBoost(focusButton) {
      document.removeEventListener('pointerdown', boostOutside, true);
      document.removeEventListener('click', boostOutside, true);
      document.removeEventListener('keydown', boostKey, true);
      window.removeEventListener('resize', placeBoost);
      const pop = document.getElementById('ytc-boost-pop');
      if (!pop) return;
      pop.remove();
      paintExtras();
      if (focusButton) document.getElementById('ytc-boost-btn')?.focus();
    }

    // Presses on the player keep it open; the other panels use the same place, so opening them closes it
    function boostOutside(e) {
      if (!e.isTrusted) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('#ytc-boost-pop, #ytc-boost-btn')) return;
      if (target && playerEl()?.contains(target) && !target.closest('#ytc-vf-btn, #ytc-loop-btn, .ytp-settings-button')) return;
      closeBoost(false);
    }

    function boostKey(e) {
      if (e.key !== 'Escape' || document.querySelector('#ytc-panel, #ytc-dialog')) return;
      e.preventDefault();
      e.stopPropagation();
      closeBoost(true);
    }

    function openBoost() {
      const player = playerEl();
      if (!player) return;
      vfCloseNativePlayerPopups(player, document.getElementById('ytc-boost-btn'));
      const pop = make('div');
      pop.id = 'ytc-boost-pop';
      pop.tabIndex = -1;
      pop.setAttribute('role', 'dialog');
      pop.setAttribute('aria-label', 'Volume Booster');
      const head = make('div', 'ytc-boost-head');
      const reset = make('button', 'ytc-boost-reset', 'Reset');
      const close = make('button', 'ytc-boost-close');
      close.setAttribute('aria-label', 'Close');
      close.append(icon(['M6 6l12 12', 'M18 6L6 18']));
      close.addEventListener('click', () => closeBoost(true));
      head.append(make('span', 'ytc-boost-title', 'Volume Booster'), make('output'), reset, close);
      const range = make('input');
      Object.assign(range, { type: 'range', min: '100', max: '400', step: '10', value: String(boost) });
      range.setAttribute('aria-label', 'Volume boost');
      range.addEventListener('input', () => setBoost(Number(range.value)));
      reset.addEventListener('click', () => {
        setBoost(100);
        range.focus();
      });
      const ends = make('div', 'ytc-boost-ends');
      ends.setAttribute('aria-hidden', 'true');
      ends.append(make('span', '', '100%'), make('span', '', '400%'));
      pop.append(head, range, ends);
      for (const type of ['click', 'dblclick', 'mousedown', 'pointerdown', 'keydown', 'keyup']) pop.addEventListener(type, (e) => e.stopPropagation());
      player.append(pop);
      document.addEventListener('pointerdown', boostOutside, true);
      document.addEventListener('click', boostOutside, true);
      document.addEventListener('keydown', boostKey, true);
      window.addEventListener('resize', placeBoost);
      paintExtras();
      placeBoost();
      pop.focus({ preventScroll: true });
    }

    function putButton(id, wanted, controls, before, build) {
      let btn = document.getElementById(id);
      if (!wanted) {
        btn?.remove();
        return;
      }
      if (!btn) {
        btn = make('button', 'ytp-button');
        btn.id = id;
        build(btn);
      }
      const anchor = controls.querySelector(before);
      const host = anchor?.parentElement || controls;
      if (btn.parentElement === host) return;
      if (anchor) host.insertBefore(btn, anchor);
      else host.prepend(btn);
    }

    // Returns false while the player is not ready for the buttons yet
    function syncExtras() {
      if (boost > 100 && (!boostOn() || boostId !== videoIdFromUrl())) {
        boost = 100;
        applyBoost();
      }
      if (!boostOn()) closeBoost(false);
      if (!cinemaOn()) stopCinema();
      const layer = document.getElementById('ytc-cinema');
      if (layer) layer.style.background = `rgba(0,0,0,${read(rowOf('cinemaDark')) / 100})`;
      const wanted = boostOn() || cinemaOn();
      if (wanted) ensureExtrasStyle();
      else document.getElementById('ytc-extras-style')?.remove();
      const controls = playerEl()?.querySelector('.ytp-right-controls');
      if (!controls) return !wanted;
      const rest = '#ytc-loop-btn, #ytc-shot-btn, #ytc-buf-refresh, #ytc-vf-btn, #ytvf-btn, .ytp-settings-button';
      putButton('ytc-boost-btn', boostOn(), controls, rest, (btn) => {
        btn.setAttribute('aria-controls', 'ytc-boost-pop');
        btn.append(icon(['M11 5L6 9H2v6h4l5 4z', 'M16 12h6', 'M19 9v6']));
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (document.getElementById('ytc-boost-pop')) closeBoost(true);
          else openBoost();
        });
      });
      putButton('ytc-cinema-btn', cinemaOn(), controls, `#ytc-boost-btn, ${rest}`, (btn) => {
        btn.title = 'Cinema mode';
        btn.setAttribute('aria-label', 'Cinema mode');
        btn.append(icon(['M3 5h18v14H3z', 'M7 9h10v6H7z']));
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (document.getElementById('ytc-cinema')) stopCinema();
          else startCinema();
        });
      });
      watchAds();
      paintExtras();
      return true;
    }

    // An ad must never be louder than the video, so the boost follows the player's own mark for ads
    let adPlayer = null;
    const adWatch = new MutationObserver(() => { if (boost > 100) applyBoost(); });
    function watchAds() {
      const player = boostOn() ? playerEl() : null;
      if (player === adPlayer) return;
      adWatch.disconnect();
      adPlayer = player;
      if (player) adWatch.observe(player, { attributes: true, attributeFilter: ['class'] });
    }

    let extrasTimer = 0;
    function scheduleExtras() {
      clearTimeout(extrasTimer);
      let tries = 0;
      const tick = () => {
        if (syncExtras() || ++tries >= 8) return;
        extrasTimer = setTimeout(tick, 400);
      };
      tick();
    }
    for (const type of ['yt-navigate-finish', 'ytc-change', 'ytc-reapply']) document.addEventListener(type, scheduleExtras);
    document.addEventListener('ytc-mini', () => {
      closeBoost(false);
      stopCinema();
    });
    window.addEventListener('yt-page-data-updated', scheduleExtras);
    scheduleExtras();
  }

  // ---------- mini player while scrolling ----------

  if (isTop) {
    const WIDTHS = { small: 320, medium: 400, large: 480 };
    const miniOn = () => moduleOn('playback') && get('miniOn', false) === true && location.pathname === '/watch' && Boolean(videoIdFromUrl());
    // The box that was moved to the corner, and the place it left in the page
    let box = null;
    let place = null;
    let closedId = '';

    const style = document.createElement('style');
    style.id = 'ytc-mini-style';
    style.textContent = `
[data-ytc-mini]{position:fixed!important;top:auto!important;bottom:16px!important;z-index:2000!important;width:var(--ytc-mini-w)!important;height:var(--ytc-mini-h)!important;min-width:0!important;min-height:0!important;max-width:none!important;max-height:none!important;margin:0!important;padding:0!important;overflow:hidden!important;border-radius:12px!important;background:#000!important;box-shadow:0 8px 28px rgba(0,0,0,.5)!important}
[data-ytc-mini-up]{z-index:2000!important}
[data-ytc-mini=right]{left:auto!important;right:16px!important}
[data-ytc-mini=left]{left:16px!important;right:auto!important}
[data-ytc-mini] :is(.ytp-right-controls,.ytp-chrome-top,.ytp-gradient-top,.ytp-ce-element,.ytp-cards-button,.ytp-cards-teaser,.ytp-paid-content-overlay){display:none!important}
#ytc-mini-bar{position:absolute;top:8px;right:8px;z-index:70;display:flex;gap:6px}
#ytc-mini-bar button{display:grid;place-items:center;width:32px;height:32px;margin:0;padding:0;border:0;border-radius:50%;background:rgba(15,15,15,.75);color:#fff;cursor:pointer}
#ytc-mini-bar button:hover{background:#0f0f0f}
#ytc-mini-bar button:focus-visible{outline:2px solid #3ea6ff;outline-offset:2px}
#ytc-mini-bar svg{display:block;width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}`;

    // YouTube fits the picture to its player only when the window reports a new size
    const tellPlayer = () => {
      window.dispatchEvent(new Event('resize'));
      setTimeout(() => window.dispatchEvent(new Event('resize')), 60);
    };

    // The same area for a tall video as for a wide one, so it does not fill the window
    function sizeMini() {
      const video = currentVideo();
      const ratio = video?.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 16 / 9;
      const side = Math.min(WIDTHS[read(rowOf('miniSize'))], innerWidth * 0.45);
      box.style.setProperty('--ytc-mini-w', `${Math.round(ratio >= 1 ? side : side * ratio)}px`);
      box.style.setProperty('--ytc-mini-h', `${Math.round(ratio >= 1 ? side / ratio : side)}px`);
      box.setAttribute('data-ytc-mini', read(rowOf('miniCorner')));
    }

    function button(label, paths, action) {
      const NS = 'http://www.w3.org/2000/svg';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.title = label;
      btn.setAttribute('aria-label', label);
      const svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      for (const d of paths) {
        const path = document.createElementNS(NS, 'path');
        path.setAttribute('d', d);
        svg.append(path);
      }
      btn.append(svg);
      btn.addEventListener('click', action);
      return btn;
    }

    function enterMini() {
      const player = playerEl();
      box = player.closest('#player-container') || player;
      place = box.parentElement;
      const height = place.offsetHeight;
      // The panels need more room than the small player has
      vfClosePopover();
      document.dispatchEvent(new CustomEvent('ytc-mini'));
      document.documentElement.append(style);
      sizeMini();
      // In theater mode and in one column the player sits in a layer below the rest of the page. That layer is raised
      for (let el = place; el && el !== document.body; el = el.parentElement) {
        const { zIndex, viewTransitionName } = getComputedStyle(el);
        // A view transition name makes a layer too, even without a z-index
        const layer = zIndex !== 'auto' || (viewTransitionName && viewTransitionName !== 'none');
        if (layer && !(Number(zIndex) >= 2000)) el.setAttribute('data-ytc-mini-up', '');
      }
      // Where the place gets its height from the player, it is held open, so the page does not jump
      if (place.offsetHeight < height - 1) {
        place.style.minHeight = `${height}px`;
        place.setAttribute('data-ytc-mini-place', '');
      }
      const bar = document.createElement('div');
      bar.id = 'ytc-mini-bar';
      bar.append(
        button('Back to video', ['M12 19V5', 'M5 12l7-7 7 7'], () => {
          window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        }),
        button('Close mini player', ['M6 6l12 12', 'M18 6L6 18'], () => {
          closedId = videoIdFromUrl();
          leaveMini();
        })
      );
      for (const type of ['click', 'dblclick', 'mousedown', 'pointerdown', 'keydown', 'keyup']) bar.addEventListener(type, (e) => e.stopPropagation());
      player.append(bar);
      tellPlayer();
    }

    function leaveMini() {
      if (!box) return;
      document.getElementById('ytc-mini-bar')?.remove();
      box.removeAttribute('data-ytc-mini');
      box.style.removeProperty('--ytc-mini-w');
      box.style.removeProperty('--ytc-mini-h');
      if (place.hasAttribute('data-ytc-mini-place')) {
        place.style.removeProperty('min-height');
        place.removeAttribute('data-ytc-mini-place');
      }
      for (const el of document.querySelectorAll('[data-ytc-mini-up]')) el.removeAttribute('data-ytc-mini-up');
      style.remove();
      box = null;
      place = null;
      tellPlayer();
    }

    function checkMini() {
      const player = playerEl();
      if (!player || !miniOn() || document.fullscreenElement) {
        leaveMini();
        return;
      }
      // YouTube moved the player to another layout, for example into theater mode
      if (box && (!box.isConnected || box.parentElement !== place || !box.contains(player))) leaveMini();
      const rect = (box ? place : player).getBoundingClientRect();
      if (!rect.height) return;
      // YouTube's search bar covers the first 56px of the window
      const seen = (Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 56)) / rect.height;
      if (box) {
        if (seen > 0.35) leaveMini();
        return;
      }
      const id = videoIdFromUrl();
      if (closedId && closedId !== id) closedId = '';
      const video = currentVideo();
      if (seen < 0.2 && rect.top < 56 && closedId !== id && video && !video.paused && !video.ended) enterMini();
    }

    let queued = false;
    const queueCheck = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        checkMini();
      });
    };

    let listening = false;
    function syncMini() {
      const wanted = miniOn();
      if (wanted !== listening) {
        listening = wanted;
        const act = wanted ? 'addEventListener' : 'removeEventListener';
        window[act]('scroll', queueCheck, { passive: true });
        window[act]('resize', onResize);
        document[act]('playing', queueCheck, true);
        document[act]('fullscreenchange', checkMini);
      }
      if (box && wanted) {
        sizeMini();
        tellPlayer();
      }
      checkMini();
    }
    function onResize(e) {
      // Its own signal to the player has no user behind it
      if (box && e.isTrusted) sizeMini();
      queueCheck();
    }

    // Before YouTube takes the player to another page, everything is back in its place
    document.addEventListener('yt-navigate-start', leaveMini);
    for (const type of ['yt-navigate-finish', 'ytc-change', 'ytc-reapply']) document.addEventListener(type, syncMini);
    syncMini();
  }

  // ---------- watch action bar expand & popup menu filter ----------

  {
    const STYLE_ID = 'ytc-watch-actions-style';
    const BOX_ID = 'ytc-watch-more-btns';
    const NS = 'http://www.w3.org/2000/svg';
    const expandEnabled = () => isTop && moduleOn('playback') && get('watchExpandActions', false) === true && location.pathname === '/watch';
    const expandStyle = () => (get('watchExpandActionsStyle', 'label') === 'icon' ? 'icon' : 'label');
    const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();

    function watchActionKind(label, iconType = '') {
      const t = norm(label);
      const ic = String(iconType || '').toUpperCase();
      if (/^(ask|tanya)$/.test(t) || ic.includes('SPARK')) return 'ask';
      if (/^(download|unduh)$/.test(t) || ic.includes('DOWNLOAD')) return 'download';
      if (/^(share|bagikan)$/.test(t) || ic === 'SHARE') return 'share';
      if (/^(clip|klip)$/.test(t) || ic.includes('CUT') || ic.includes('CLIP')) return 'clip';
      if (/^(thanks|terima kasih)$/.test(t) || ic.includes('MONEY_HEART') || ic.includes('THANKS')) return 'thanks';
      if (/^(save|save to playlist|simpan|simpan ke playlist)$/.test(t) || ic.includes('PLAYLIST_ADD') || ic.includes('BOOKMARK')) return 'save';
      if (/^(report|laporkan)$/.test(t) || ic.includes('FLAG')) return 'report';
      if (/^(show transcript|transcript|tampilkan transkrip|transkrip)$/.test(t) || ic.includes('TRANSCRIPT')) return 'transcript';
      return '';
    }

    function ensureWatchActionsStyle() {
      if (document.getElementById(STYLE_ID)) return;
      const st = document.createElement('style');
      st.id = STYLE_ID;
      st.textContent = [
        'html.ytc-watch-expand-actions ytd-watch-metadata #actions ytd-menu-renderer{flex-wrap:wrap;row-gap:8px}',
        'html.ytc-watch-expand-actions ytd-watch-metadata #actions ytd-menu-renderer > yt-button-shape,' +
          'html.ytc-watch-expand-actions ytd-watch-metadata #actions ytd-menu-renderer > #button-shape,' +
          'html.ytc-watch-expand-actions ytd-watch-metadata #actions ytd-menu-renderer > yt-icon-button#button{display:none!important}',
        'html.ytc-more-proxy ytd-popup-container tp-yt-iron-dropdown{opacity:0!important;pointer-events:none!important}',
        '#ytc-watch-more-btns{display:inline-flex;flex-wrap:wrap;align-items:center;gap:8px;margin-left:8px}',
        '#ytc-watch-more-btns .ytc-watch-more-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:36px;padding:0 16px 0 12px;border:0!important;box-shadow:none!important;border-radius:18px;background:rgba(0,0,0,.05);color:#0f0f0f;font:500 14px/36px Roboto,Arial,sans-serif;cursor:pointer;white-space:nowrap;box-sizing:border-box}',
        'html[dark] #ytc-watch-more-btns .ytc-watch-more-btn{background:rgba(255,255,255,.1);color:#f1f1f1}',
        '#ytc-watch-more-btns .ytc-watch-more-btn:hover{background:rgba(0,0,0,.1)}',
        'html[dark] #ytc-watch-more-btns .ytc-watch-more-btn:hover{background:rgba(255,255,255,.2)}',
        '#ytc-watch-more-btns .ytc-watch-more-btn:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#065fd4);outline-offset:2px}',
        'html[dark] #ytc-watch-more-btns .ytc-watch-more-btn:focus-visible{outline-color:var(--yt-spec-call-to-action,#3ea6ff)}',
        '#ytc-watch-more-btns .ytc-watch-more-btn svg{width:20px;height:20px;flex:0 0 auto;display:block;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}',
        'html.ytc-watch-expand-icon #ytc-watch-more-btns .ytc-watch-more-btn{width:36px;padding:0}',
        'ytd-watch-metadata #actions:has(.ytSpecButtonShapeNextSizeM) #ytc-watch-more-btns .ytc-watch-more-btn{height:40px;line-height:40px;border-radius:20px}',
        'html.ytc-watch-expand-icon ytd-watch-metadata #actions:has(.ytSpecButtonShapeNextSizeM) #ytc-watch-more-btns .ytc-watch-more-btn{width:40px;padding:0}',
        'html.ytc-watch-expand-icon #ytc-watch-more-btns .ytc-watch-more-label{display:none}',
      ].join('\n');
      (document.head || document.documentElement).append(st);
    }

    function makeActionIcon(kind) {
      const svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      const add = (tag, attrs) => {
        const el = document.createElementNS(NS, tag);
        for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
        svg.append(el);
      };
      if (kind === 'save') {
        add('path', { d: 'M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z' });
      } else if (kind === 'thanks') {
        add('path', { d: 'M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z' });
      } else if (kind === 'report') {
        add('path', { d: 'M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z' });
        add('line', { x1: '4', y1: '22', x2: '4', y2: '15' });
      } else if (kind === 'clip') {
        add('circle', { cx: '6', cy: '6', r: '3' });
        add('circle', { cx: '6', cy: '18', r: '3' });
        add('line', { x1: '20', y1: '4', x2: '8.12', y2: '15.88' });
        add('line', { x1: '14.47', y1: '14.48', x2: '20', y2: '20' });
        add('line', { x1: '8.12', y1: '8.12', x2: '12', y2: '12' });
      } else if (kind === 'download') {
        add('path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' });
        add('polyline', { points: '7 10 12 15 17 10' });
        add('line', { x1: '12', y1: '15', x2: '12', y2: '3' });
      } else if (kind === 'ask') {
        add('path', { d: 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z' });
      } else if (kind === 'transcript') {
        add('path', { d: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z' });
        add('polyline', { points: '14 2 14 8 20 8' });
        add('line', { x1: '8', y1: '13', x2: '16', y2: '13' });
        add('line', { x1: '8', y1: '17', x2: '13', y2: '17' });
      } else {
        add('circle', { cx: '12', cy: '12', r: '8' });
        add('circle', { cx: '12', cy: '12', r: '1.5' });
      }
      return svg;
    }

    function textOfRun(obj) {
      if (!obj) return '';
      if (typeof obj === 'string') return obj.trim();
      if (typeof obj.simpleText === 'string') return obj.simpleText.trim();
      if (typeof obj.content === 'string') return obj.content.trim();
      if (Array.isArray(obj.runs)) return obj.runs.map((r) => r.text || '').join('').trim();
      return '';
    }

    function parseMenuEntry(entry) {
      if (!entry || typeof entry !== 'object') return null;
      const svc = entry.menuServiceItemRenderer || entry.menuNavigationItemRenderer || entry.menuServiceItemDownloadRenderer;
      if (svc) {
        const label = textOfRun(svc.text);
        if (!label) return null;
        return { label, icon: svc.icon?.iconType || '' };
      }
      const vm = entry.listItemViewModel;
      if (vm) {
        const label = textOfRun(vm.title);
        if (!label) return null;
        const img = vm.leadingImage?.sources?.[0]?.clientResource?.imageName || '';
        return { label, icon: img };
      }
      return null;
    }

    function visibleInlineLabels(menu) {
      const labels = new Set();
      const kinds = new Set();
      for (const container of menu.querySelectorAll('#top-level-buttons-computed, #flexible-item-buttons')) {
        for (const btn of container.querySelectorAll('button')) {
          if (btn.closest(`#${BOX_ID}`)) continue;
          const st = getComputedStyle(btn);
          if (st.display === 'none' || st.visibility === 'hidden') continue;
          const a = norm(btn.getAttribute('aria-label'));
          const t = norm(btn.textContent);
          if (a) {
            labels.add(a);
            const ka = watchActionKind(a);
            if (ka) kinds.add(ka);
          }
          if (t) {
            labels.add(t);
            const kt = watchActionKind(t);
            if (kt) kinds.add(kt);
          }
        }
      }
      return { labels, kinds };
    }

    function extractMoreItems(menu) {
      const out = [];
      const seen = new Set();
      const inline = visibleInlineLabels(menu);
      const PROMO_RE = /^(watch ad-?free|tonton bebas iklan|try premium|coba premium|youtube premium)$/i;
      const push = (label, icon) => {
        const key = norm(label);
        const kind = watchActionKind(label, icon);
        if (!key || seen.has(key) || inline.labels.has(key) || (kind && inline.kinds.has(kind)) || PROMO_RE.test(key)) return;
        seen.add(key);
        out.push({ label: label.trim(), kind });
      };

      const data = menu.data || menu.__data?.data || menu.polymerController?.data;
      if (data && typeof data === 'object') {
        if (Array.isArray(data.flexibleItems)) {
          for (const f of data.flexibleItems) {
            const parsed = parseMenuEntry(f?.menuFlexibleItemRenderer?.menuItem);
            if (parsed) push(parsed.label, parsed.icon);
          }
        }
        if (Array.isArray(data.items)) {
          for (const it of data.items) {
            const parsed = parseMenuEntry(it);
            if (parsed) push(parsed.label, parsed.icon);
          }
        }
      }

      if (!out.length && menu.dataset.ytcMoreItems) {
        try {
          const parsed = JSON.parse(menu.dataset.ytcMoreItems);
          if (Array.isArray(parsed)) {
            for (const it of parsed) {
              if (it && typeof it.label === 'string') push(it.label, it.icon || '');
            }
          }
        } catch {}
      }
      return out;
    }

    function findNativeMoreButton(menu) {
      return (
        menu.querySelector(':scope > yt-button-shape button') ||
        menu.querySelector(':scope > #button-shape button') ||
        menu.querySelector(':scope > yt-icon-button#button button') ||
        menu.querySelector(':scope > button[aria-label*="More" i], :scope > button[aria-label*="lainnya" i]')
      );
    }

    function popupItemTitle(el) {
      const titleEl = el.querySelector('yt-formatted-string, .yt-core-attributed-string, .ytListItemViewModelTitle');
      return norm(titleEl ? titleEl.textContent : el.textContent);
    }

    function triggerNativeMoreItem(menu, label) {
      const moreBtn = findNativeMoreButton(menu);
      if (!moreBtn) return;
      const targetKey = norm(label);
      const root = document.documentElement;
      root.classList.add('ytc-more-proxy');
      moreBtn.click();
      let tries = 0;
      const pick = () => {
        const popup = document.querySelector('ytd-popup-container');
        if (popup) {
          const items = popup.querySelectorAll('ytd-menu-service-item-renderer, ytd-menu-navigation-item-renderer, yt-list-item-view-model');
          for (const el of items) {
            if (popupItemTitle(el) === targetKey) {
              const clickable = el.querySelector('tp-yt-paper-item, a, button') || el;
              clickable.click();
              root.classList.remove('ytc-more-proxy');
              return;
            }
          }
        }
        if (++tries < 10) setTimeout(pick, 25);
        else root.classList.remove('ytc-more-proxy');
      };
      setTimeout(pick, 25);
    }

    let lastMoreSig = '';
    function syncWatchExpandActions() {
      const root = document.documentElement;
      const on = expandEnabled();
      root.classList.toggle('ytc-watch-expand-actions', on);
      root.classList.toggle('ytc-watch-expand-icon', on && expandStyle() === 'icon');
      if (!on) {
        document.getElementById(BOX_ID)?.remove();
        lastMoreSig = '';
        return;
      }
      const menu = document.querySelector('ytd-watch-metadata #actions ytd-menu-renderer');
      if (!menu) return;
      ensureWatchActionsStyle();
      const items = extractMoreItems(menu);
      const sig = items.map((i) => `${i.kind}:${i.label}`).join('|');
      let box = document.getElementById(BOX_ID);
      if (box && box.parentElement === menu && sig === lastMoreSig) return;
      lastMoreSig = sig;
      if (!items.length) {
        box?.remove();
        return;
      }
      if (!box) {
        box = document.createElement('div');
        box.id = BOX_ID;
      } else {
        box.textContent = '';
      }
      for (const item of items) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ytc-watch-more-btn';
        if (item.kind) btn.setAttribute('data-ytc-more-kind', item.kind);
        btn.setAttribute('aria-label', item.label);
        btn.title = item.label;
        const lbl = document.createElement('span');
        lbl.className = 'ytc-watch-more-label';
        lbl.textContent = item.label;
        btn.append(makeActionIcon(item.kind), lbl);
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          triggerNativeMoreItem(menu, item.label);
        });
        box.append(btn);
      }
      const anchor = menu.querySelector(':scope > yt-button-shape, :scope > #button-shape, :scope > yt-icon-button#button');
      if (anchor) menu.insertBefore(box, anchor);
      else menu.append(box);
    }

    // Tag items inside the watch action bar's ... popup so Quiet Page toggles hide them cleanly
    let watchPopupUntil = 0;
    function tagWatchPopupItems() {
      if (location.pathname !== '/watch' || Date.now() > watchPopupUntil) return;
      const popup = document.querySelector('ytd-popup-container');
      if (!popup) return;
      for (const el of popup.querySelectorAll('ytd-menu-service-item-renderer, ytd-menu-navigation-item-renderer, yt-list-item-view-model')) {
        const kind = watchActionKind(popupItemTitle(el));
        if (kind) el.setAttribute('data-ytc-watch-menu-item', kind);
        else el.removeAttribute('data-ytc-watch-menu-item');
      }
    }

    document.addEventListener('click', (e) => {
      if (!isTop || location.pathname !== '/watch') return;
      const t = e.target;
      if (t instanceof Element && t.closest('ytd-watch-metadata #actions ytd-menu-renderer')) {
        watchPopupUntil = Date.now() + 2000;
        setTimeout(tagWatchPopupItems, 30);
        setTimeout(tagWatchPopupItems, 120);
      }
    }, true);

    let popupObs = null;
    function observePopupContainer() {
      if (popupObs || !isTop) return;
      const popup = document.querySelector('ytd-popup-container');
      if (!popup) return;
      popupObs = new MutationObserver(() => {
        if (Date.now() <= watchPopupUntil) tagWatchPopupItems();
      });
      popupObs.observe(popup, { childList: true, subtree: true });
    }

    let expandTimer = 0;
    let expandTries = 0;
    function scheduleWatchExpandSync() {
      clearTimeout(expandTimer);
      expandTimer = 0;
      expandTries = 0;
      observePopupContainer();
      const tick = () => {
        syncWatchExpandActions();
        const needs = expandEnabled();
        const has = !needs || Boolean(document.getElementById(BOX_ID));
        if (!needs || has || ++expandTries >= 8) return;
        expandTimer = setTimeout(tick, 350);
      };
      tick();
    }

    let resizeTimer = 0;
    window.addEventListener('resize', () => {
      if (!expandEnabled()) return;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        lastMoreSig = '';
        syncWatchExpandActions();
      }, 200);
    });

    document.addEventListener('yt-navigate-finish', () => {
      lastMoreSig = '';
      scheduleWatchExpandSync();
    });
    window.addEventListener('yt-page-data-updated', () => {
      lastMoreSig = '';
      scheduleWatchExpandSync();
    });
    document.addEventListener('ytc-change', () => {
      lastMoreSig = '';
      scheduleWatchExpandSync();
      tagWatchPopupItems();
    });
    document.addEventListener('ytc-reapply', () => {
      lastMoreSig = '';
      scheduleWatchExpandSync();
    });
    scheduleWatchExpandSync();
  }

  // ---------- dismiss paused prompt ----------

  {
    const squash = (s) => s.replace(/\s+/g, ' ').trim().toLowerCase();
    const PHRASES = [
      'video paused. continue watching?',
      'video dijeda. lanjutkan menonton?',
      'are you still watching?',
      'apakah anda masih menonton?',
    ];
    const YES = new Set(['yes', 'ya', 'continue watching', 'lanjutkan menonton', 'resume']);
    const NO = new Set(['no', 'tidak', 'not now', 'bukan sekarang']);
    const DIALOG = 'yt-confirm-dialog-renderer, yt-confirm-dialog-view-model, tp-yt-paper-dialog';
    const BUTTON = 'yt-button-renderer button, button, tp-yt-paper-button';
    const DONE = 'data-ytc-paused-done';
    const isVisible = (el) => el.getClientRects().length > 0;

    const enabled = () => featureOn('paused');
    const answerMode = () => {
      const value = get('answer', 'yes');
      return PROMPTS.some(([v]) => v === value) ? value : 'yes';
    };

    function answer(dialog) {
      if (dialog.parentElement && dialog.parentElement.closest(DIALOG)) return;
      if (dialog.hasAttribute(DONE) || !isVisible(dialog)) return;
      const choice = answerMode();
      if (choice === 'leave') return;
      const text = squash(dialog.textContent || '');
      if (!PHRASES.some((p) => text.includes(p))) return;
      // Matching the label keeps No and Cancel apart from the confirming button
      const wanted = choice === 'yes' ? YES : NO;
      let button = [...dialog.querySelectorAll(BUTTON)].find((b) => wanted.has(squash(b.textContent)));
      if (!button) button = [...dialog.querySelectorAll('yt-button-renderer')].find((b) => wanted.has(squash(b.textContent)));
      if (!button) return;
      dialog.setAttribute(DONE, '');
      button.click();
    }

    function scan() {
      for (const done of document.querySelectorAll(`[${DONE}]`)) {
        if (!isVisible(done)) done.removeAttribute(DONE);
      }
      // The paused dialog only exists on the watch page, so there is no retry budget here
      if (!enabled() || location.pathname !== '/watch') return;
      for (const dialog of document.querySelectorAll(DIALOG)) answer(dialog);
    }

    const queue = new Set();
    let raf = 0;

    function flush() {
      raf = 0;
      const batch = [...queue];
      queue.clear();
      for (const done of document.querySelectorAll(`[${DONE}]`)) {
        if (!isVisible(done)) done.removeAttribute(DONE);
      }
      if (!enabled() || location.pathname !== '/watch') return;
      for (const node of batch) {
        if (!node.isConnected) continue;
        if (node.matches(DIALOG)) answer(node);
        for (const dialog of node.querySelectorAll(DIALOG)) answer(dialog);
      }
    }

    new MutationObserver((list) => {
      if (!enabled()) return;
      for (const mutation of list) {
        for (const node of mutation.addedNodes) if (node.nodeType === 1) queue.add(node);
      }
      if (queue.size && !raf) raf = requestAnimationFrame(flush);
    }).observe(document.documentElement, { childList: true, subtree: true });

    setInterval(scan, 1000);
    document.addEventListener('ytc-change', scan);
    // Content already present when the script runs never fires a mutation
    if (document.body) scan();
  }

  // ---------- clean share link ----------

  {
    const enabled = () => isTop && featureOn('share');
    // Only parameters that identify the sharer or the click path; v, t, list and index stay
    const TRACKING = ['si', 'pp', 'feature', 'ab_channel', 'source_ve_path', 'embeds_referring_euri', 'embeds_referring_origin'];
    const HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be']);
    const INPUT = 'yt-copy-link-renderer #share-url, #share-url';
    const COPY = 'yt-copy-link-renderer #copy-button, yt-copy-link-renderer button';

    function stripTracking(url) {
      let changed = false;
      for (const key of TRACKING) {
        if (!url.searchParams.has(key)) continue;
        url.searchParams.delete(key);
        changed = true;
      }
      return changed;
    }

    function cleanUrl(raw) {
      let url;
      try {
        url = new URL(raw);
      } catch {
        return raw;
      }
      if (!HOSTS.has(url.hostname)) return raw;
      // An untouched link keeps its exact spelling
      return stripTracking(url) ? url.toString() : raw;
    }

    const linkAt = (id, seconds) => {
      const t = Math.floor(seconds);
      return t > 0 ? `https://youtu.be/${id}?t=${t}` : `https://youtu.be/${id}`;
    };

    async function copyText(text) {
      try {
        if (typeof GM_setClipboard === 'function') {
          GM_setClipboard(text, 'text');
          return true;
        }
      } catch {
        // fall through to the page clipboard
      }
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        return false;
      }
    }

    let toastTimer = 0;
    function toast(text) {
      document.getElementById('ytc-share-toast')?.remove();
      clearTimeout(toastTimer);
      const box = document.createElement('div');
      box.id = 'ytc-share-toast';
      box.setAttribute('role', 'status');
      box.textContent = text;
      box.style.cssText =
        'position:fixed;left:24px;bottom:24px;z-index:2147483647;padding:12px 16px;border-radius:8px;background:#0f0f0f;color:#fff;font:14px Roboto,Arial,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.35)';
      document.body.append(box);
      toastTimer = setTimeout(() => box.remove(), 2000);
    }

    function cleanInputs() {
      if (!enabled()) return;
      for (const input of document.querySelectorAll(INPUT)) {
        const clean = cleanUrl(input.value);
        if (clean !== input.value) input.value = clean;
      }
    }

    function cleanAddress() {
      if (!enabled() || get('shareAddress', false) !== true) return;
      // The page is YouTube by @match, so only the parameters need checking here
      const url = new URL(location.href);
      // replaceState keeps the entry count and YouTube's own state object
      if (stripTracking(url)) history.replaceState(history.state, '', url.toString());
    }

    // Read by the menu, which is drawn after this block
    shareCopyAtTime = async () => {
      const id = videoIdFromUrl();
      if (!enabled() || !id) return;
      const video = document.querySelector('#movie_player video') || document.querySelector('video');
      const ok = await copyText(linkAt(id, video ? video.currentTime : 0));
      toast(ok ? 'Link copied' : 'Clipboard blocked');
    };

    if (isTop) {
      // YouTube's own copy reads its data model, not the input, so the click is answered here instead
      document.addEventListener(
        'click',
        async (e) => {
          if (!enabled()) return;
          const button = e.target instanceof Element ? e.target.closest(COPY) : null;
          if (!button) return;
          const renderer = button.closest('yt-copy-link-renderer');
          const input = renderer && renderer.querySelector('#share-url, input');
          if (!input) return;
          e.preventDefault();
          e.stopImmediatePropagation();
          input.value = cleanUrl(input.value);
          if (await copyText(input.value)) {
            toast('Link copied');
            return;
          }
          // Clipboard blocked: leave the clean link selected for a manual copy
          input.focus();
          input.select();
        },
        true
      );

      let raf = 0;
      new MutationObserver((list) => {
        if (!enabled() || raf) return;
        if (!list.some((m) => m.addedNodes.length)) return;
        raf = requestAnimationFrame(() => {
          raf = 0;
          cleanInputs();
        });
      }).observe(document.documentElement, { childList: true, subtree: true });

      // "Start at" rewrites the input through its property, which no observer sees
      setInterval(() => {
        if (enabled() && document.querySelector(INPUT)) cleanInputs();
      }, 250);
    }

    const sync = () => {
      cleanAddress();
      cleanInputs();
    };
    document.addEventListener('yt-navigate-finish', sync);
    window.addEventListener('popstate', sync);
    document.addEventListener('ytc-change', sync);
    sync();
  }

  // ---------- quiet page ----------

  {
    const enabled = () => isTop && featureOn('quiet');
    const DEFAULTS = new Map();
    for (const feature of FEATURES) {
      for (const row of feature.rows) DEFAULTS.set(row.key, row.def === true);
    }
    const flag = (key) => enabled() && get(key, DEFAULTS.get(key) === true) === true;

    // Lives outside the panel stylesheet: these rules act on the page, not the dialog
    const style = document.createElement('style');
    style.id = 'ytc-quiet';
    style.textContent =
      'html.ytc-quiet-end .ytp-ce-element,html.ytc-quiet-end .ytp-videowall-still,html.ytc-quiet-end .ytp-endscreen-content{display:none!important}' +
      'html.ytc-quiet-cards .ytp-cards-button,html.ytc-quiet-cards .ytp-cards-teaser,html.ytc-quiet-cards .iv-drawer{display:none!important}' +
      'html.ytc-quiet-ambient #cinematics{display:none!important}' +
      'html.ytc-quiet-shorts ytd-reel-shelf-renderer,' +
      'html.ytc-quiet-shorts ytd-rich-section-renderer:has(ytd-reel-shelf-renderer),' +
      'html.ytc-quiet-shorts ytd-rich-section-renderer:has(a[href*="/shorts/"],a[data-ytc-shorts-href],a[data-ytgc-shorts-href],a[data-ytsc-shorts-href]),' +
      'html.ytc-quiet-shorts grid-shelf-view-model:has(a[href*="/shorts/"],a[data-ytc-shorts-href],a[data-ytgc-shorts-href],a[data-ytsc-shorts-href],ytm-shorts-lockup-view-model,ytm-shorts-lockup-view-model-v2){display:none!important}' +
      'html.ytc-quiet-top-live-games ytd-rich-section-renderer:has(a[href^="/gaming/games"]),' +
      'html.ytc-quiet-top-live-games ytd-rich-shelf-renderer:has(a[href^="/gaming/games"]),' +
      'html.ytc-quiet-top-live-games ytd-shelf-renderer:has(a[href^="/gaming/games"]),' +
      'html.ytc-quiet-top-live-games grid-shelf-view-model:has(a[href^="/gaming/games"]){display:none!important}' +
      'html.ytc-quiet-news [data-ytc-quiet-news],' +
      'html.ytc-quiet-news ytd-rich-section-renderer:has(a[href="/feed/news_destination"],a[href^="/channel/UCYfdidRxbB8Qhf0Nx7ioOYw"]),' +
      'html.ytc-quiet-news ytd-rich-shelf-renderer:has(a[href="/feed/news_destination"],a[href^="/channel/UCYfdidRxbB8Qhf0Nx7ioOYw"]),' +
      'html.ytc-quiet-news ytd-shelf-renderer:has(a[href="/feed/news_destination"],a[href^="/channel/UCYfdidRxbB8Qhf0Nx7ioOYw"]),' +
      'html.ytc-quiet-news grid-shelf-view-model:has(a[href="/feed/news_destination"],a[href^="/channel/UCYfdidRxbB8Qhf0Nx7ioOYw"]){display:none!important}' +
      'html.ytc-quiet-comments ytd-comments#comments{display:none!important}' +
      'html.ytc-quiet-chat ytd-live-chat-frame#chat{display:none!important}' +
      // Hidden, not removed: autoplay picks the next video from these links
      'html.ytc-quiet-related ytd-watch-flexy #related{display:none!important}' +
      'html.ytc-quiet-promos ytd-mealbar-promo-renderer,' +
      'html.ytc-quiet-promos ytd-statement-banner-renderer,' +
      'html.ytc-quiet-promos ytd-banner-promo-renderer{display:none!important}' +
      'html.ytc-quiet-merch #merch-shelf,html.ytc-quiet-merch ytd-merch-shelf-renderer{display:none!important}' +
      'html.ytc-quiet-tickets #ticket-shelf,html.ytc-quiet-tickets ytd-ticket-shelf-renderer{display:none!important}' +
      'html.ytc-quiet-shorts-entry ytd-guide-entry-renderer:has(a[href="/shorts/"]),' +
      'html.ytc-quiet-shorts-entry ytd-mini-guide-entry-renderer:has(a[href="/shorts/"]){display:none!important}' +
      'html.ytc-quiet-donation ytd-donation-shelf-renderer{display:none!important}' +
      'html.ytc-quiet-chips ytd-feed-filter-chip-bar-renderer{display:none!important}' +
      'html.ytc-quiet-posts ytd-post-renderer,' +
      'html.ytc-quiet-posts ytd-rich-item-renderer:has(ytd-post-renderer){display:none!important}' +
      'html.ytc-quiet-clarification ytd-clarification-renderer{display:none!important}' +
      'html.ytc-quiet-playlist ytd-playlist-panel-renderer{display:none!important}' +
      'html.ytc-quiet-nudges ytd-feed-nudge-renderer{display:none!important}' +
      'html.ytc-quiet-channel-video ytd-channel-video-player-renderer{display:none!important}' +
      'html.ytc-quiet-suggested .ytp-suggested-action{display:none!important}' +
      'html.ytc-quiet-info-panels ytd-info-panel-container-renderer{display:none!important}' +
      'html.ytc-quiet-miniplayer ytd-miniplayer{display:none!important}' +
      // The Continue watching miniplayer opens with an empty subtitle, one the user opens never does. It stays
      // hidden until its label arrives and it can be closed, for 5 seconds at most
      '@keyframes ytc-quiet-resume-wait{from,to{opacity:0;visibility:hidden}}' +
      'html.ytc-quiet-resume ytd-miniplayer:has(.ytdMiniplayerInfoBarSubtitle h1:empty) .ytdMiniplayerComponentContent{animation:ytc-quiet-resume-wait 5s}' +
      'html.ytc-quiet-resume ytd-miniplayer[data-ytc-quiet-resume] .ytdMiniplayerComponentContent{opacity:0!important;visibility:hidden!important}' +
      'html.ytc-quiet-action-ask ytd-watch-metadata #actions yt-button-view-model:has(button[aria-label="Ask" i],button[aria-label="Tanya" i]),' +
      'html.ytc-quiet-action-ask ytd-watch-metadata #actions ytd-button-renderer:has(button[aria-label="Ask" i],button[aria-label="Tanya" i]),' +
      'html.ytc-quiet-action-ask #ytc-watch-more-btns [data-ytc-more-kind="ask"],' +
      'html.ytc-quiet-action-ask ytd-popup-container [data-ytc-watch-menu-item="ask"]{display:none!important}' +
      'html.ytc-quiet-action-download ytd-watch-metadata #actions ytd-download-button-renderer,' +
      'html.ytc-quiet-action-download ytd-watch-metadata #actions yt-button-view-model:has(button[aria-label="Download" i],button[aria-label="Unduh" i]),' +
      'html.ytc-quiet-action-download #ytc-watch-more-btns [data-ytc-more-kind="download"],' +
      'html.ytc-quiet-action-download ytd-popup-container [data-ytc-watch-menu-item="download"]{display:none!important}' +
      'html.ytc-quiet-action-share ytd-watch-metadata #actions yt-button-view-model:has(button[aria-label="Share" i],button[aria-label="Bagikan" i]),' +
      'html.ytc-quiet-action-share ytd-watch-metadata #actions ytd-button-renderer:has(button[aria-label="Share" i],button[aria-label="Bagikan" i]),' +
      'html.ytc-quiet-action-share #ytc-watch-more-btns [data-ytc-more-kind="share"],' +
      'html.ytc-quiet-action-share ytd-popup-container [data-ytc-watch-menu-item="share"]{display:none!important}' +
      'html.ytc-quiet-action-clip ytd-watch-metadata #actions yt-button-view-model:has(button[aria-label="Clip" i],button[aria-label="Klip" i]),' +
      'html.ytc-quiet-action-clip ytd-watch-metadata #actions ytd-button-renderer:has(button[aria-label="Clip" i],button[aria-label="Klip" i]),' +
      'html.ytc-quiet-action-clip #ytc-watch-more-btns [data-ytc-more-kind="clip"],' +
      'html.ytc-quiet-action-clip ytd-popup-container [data-ytc-watch-menu-item="clip"]{display:none!important}' +
      'html.ytc-quiet-action-thanks ytd-watch-metadata #actions yt-button-view-model:has(button[aria-label="Thanks" i],button[aria-label="Terima kasih" i]),' +
      'html.ytc-quiet-action-thanks ytd-watch-metadata #actions ytd-button-renderer:has(button[aria-label="Thanks" i],button[aria-label="Terima kasih" i]),' +
      'html.ytc-quiet-action-thanks #ytc-watch-more-btns [data-ytc-more-kind="thanks"],' +
      'html.ytc-quiet-action-thanks ytd-popup-container [data-ytc-watch-menu-item="thanks"]{display:none!important}' +
      'html.ytc-quiet-action-save ytd-watch-metadata #actions yt-button-view-model:has(button[aria-label="Save" i],button[aria-label="Save to playlist" i],button[aria-label="Simpan" i]),' +
      'html.ytc-quiet-action-save ytd-watch-metadata #actions ytd-button-renderer:has(button[aria-label="Save" i],button[aria-label="Save to playlist" i],button[aria-label="Simpan" i]),' +
      'html.ytc-quiet-action-save #ytc-watch-more-btns [data-ytc-more-kind="save"],' +
      'html.ytc-quiet-action-save ytd-popup-container [data-ytc-watch-menu-item="save"]{display:none!important}' +
      'html.ytc-quiet-action-report ytd-watch-metadata #actions yt-button-view-model:has(button[aria-label="Report" i],button[aria-label="Laporkan" i]),' +
      'html.ytc-quiet-action-report ytd-watch-metadata #actions ytd-button-renderer:has(button[aria-label="Report" i],button[aria-label="Laporkan" i]),' +
      'html.ytc-quiet-action-report #ytc-watch-more-btns [data-ytc-more-kind="report"],' +
      'html.ytc-quiet-action-report ytd-popup-container [data-ytc-watch-menu-item="report"]{display:none!important}' +
      'html.ytc-quiet-action-more ytd-watch-metadata #actions ytd-menu-renderer > yt-button-shape,' +
      'html.ytc-quiet-action-more ytd-watch-metadata #actions ytd-menu-renderer > #button-shape,' +
      'html.ytc-quiet-action-more ytd-watch-metadata #actions ytd-menu-renderer > yt-icon-button#button{display:none!important}' +
      'html.ytc-quiet-desc-summary ytd-expandable-metadata-renderer[has-video-summary],' +
      'html.ytc-quiet-desc-summary ytd-expandable-metadata-renderer:has(video-summary-content-view-model),' +
      'html.ytc-quiet-desc-summary ytd-structured-description-content-renderer #video-summary,' +
      'html.ytc-quiet-desc-summary #description ytd-expandable-metadata-renderer:has([id*="summary" i]){display:none!important}' +
      'html.ytc-quiet-desc-ask ytd-video-description-youchat-section-renderer,' +
      'html.ytc-quiet-desc-ask yt-video-description-youchat-section-view-model,' +
      'html.ytc-quiet-desc-ask ytd-structured-description-content-renderer ytd-item-section-renderer[section-identifier*="ask" i],' +
      'html.ytc-quiet-desc-ask ytd-structured-description-content-renderer ytd-item-section-renderer[section-identifier*="youchat" i],' +
      'html.ytc-quiet-desc-ask ytd-structured-description-content-renderer ytd-item-section-renderer:has(button[aria-label*="Ask" i],button[aria-label*="Tanya" i]){display:none!important}' +
      'html.ytc-quiet-desc-transcript ytd-video-description-transcript-section-renderer{display:none!important}' +
      'html.ytc-quiet-desc-channel-card ytd-video-description-infocards-section-renderer{display:none!important}' +
      'html.ytc-quiet-desc-video-details ytd-structured-description-content-renderer ytd-item-section-renderer[section-identifier="video-details-section"]{display:none!important}' +
      // Only the card list that holds a video's songs; other card lists in the description stay
      'html.ytc-quiet-desc-music ytd-structured-description-content-renderer ytd-horizontal-card-list-renderer[has-video-attribute-view-models]{display:none!important}' +
      'html.ytc-quiet-desc-game [data-ytc-quiet-game]{display:none!important}' +
      'html.ytc-quiet-shorts-like ytd-shorts like-button-view-model,' +
      'html.ytc-quiet-shorts-like reel-action-bar-view-model like-button-view-model,' +
      'html.ytc-quiet-shorts-like ytd-shorts #like-button{display:none!important}' +
      'html.ytc-quiet-shorts-dislike ytd-shorts dislike-button-view-model,' +
      'html.ytc-quiet-shorts-dislike reel-action-bar-view-model dislike-button-view-model,' +
      'html.ytc-quiet-shorts-dislike ytd-shorts #dislike-button{display:none!important}' +
      'html.ytc-quiet-shorts-comment ytd-shorts #comments-button,' +
      'html.ytc-quiet-shorts-comment reel-action-bar-view-model>button-view-model:has(button[aria-label*="comment" i],button[aria-label*="komentar" i]){display:none!important}' +
      'html.ytc-quiet-shorts-save ytd-shorts #save-to-playlist-button,' +
      'html.ytc-quiet-shorts-save reel-action-bar-view-model>toggle-button-view-model:has([aria-label="Save" i],[aria-label="Simpan" i],[aria-label*="Save to" i],[aria-label*="Simpan ke" i]),' +
      'html.ytc-quiet-shorts-save reel-action-bar-view-model>button-view-model:has([aria-label="Save" i],[aria-label="Simpan" i],[aria-label*="Save to" i],[aria-label*="Simpan ke" i]){display:none!important}' +
      'html.ytc-quiet-shorts-share ytd-shorts #share-button,' +
      'html.ytc-quiet-shorts-share reel-action-bar-view-model>button-view-model:has(button[aria-label="Share" i],button[aria-label="Bagikan" i]){display:none!important}' +
      'html.ytc-quiet-shorts-remix ytd-shorts #remix-button,' +
      'html.ytc-quiet-shorts-remix reel-action-bar-view-model>button-view-model:has(button[aria-label="Remix" i]){display:none!important}' +
      'html.ytc-quiet-shorts-sound ytd-shorts pivot-button-view-model,' +
      'html.ytc-quiet-shorts-sound reel-action-bar-view-model pivot-button-view-model,' +
      'html.ytc-quiet-shorts-sound ytd-shorts #pivot-button{display:none!important}' +
      'html.ytc-quiet-shorts-info [data-ytc-shorts-desc-btn]{display:none!important}' +
      'html.ytc-quiet-shorts-nav #navigation-button-up,' +
      'html.ytc-quiet-shorts-nav #navigation-button-down,' +
      'html.ytc-quiet-shorts-nav ytd-shorts .navigation-container,' +
      'html.ytc-quiet-shorts-nav [data-ytc-shorts-nav-beside]{display:none!important}' +
      'html.ytc-quiet-sidebar-you ytd-guide-collapsible-section-entry-renderer:has(a[href="/feed/you"],a[href="/feed/history"]),' +
      'html.ytc-quiet-sidebar-you ytd-guide-section-renderer:not(:has(a[href="/"])):has(a[href="/feed/history"],a[href="/feed/playlists"]){display:none!important}' +
      'html.ytc-quiet-sidebar-subs ytd-guide-collapsible-section-entry-renderer:has(a[href="/feed/subscriptions"]),' +
      'html.ytc-quiet-sidebar-subs ytd-guide-section-renderer:has(a[href="/"])>#items>ytd-guide-entry-renderer:has(a[href="/feed/subscriptions"]),' +
      'html.ytc-quiet-sidebar-subs ytd-guide-section-renderer:not(:has(a[href="/"])):has(a[href="/feed/channels"],a[href="/feed/subscriptions"]){display:none!important}' +
      'html.ytc-quiet-sidebar-explore ytd-guide-section-renderer:not(:has(a[href="/"])):has(a[href^="/feed/storefront"],a[href="/gaming"],a[href="/feed/trending"],a[href="/feed/explore"],a[href="/channel/UC-9-kyTW8ZkZNDHQJ6FgpwQ"],a[href="/podcasts"],a[href="/feed/courses_destination"],a[href="/playables"],a[href="/channel_memberships"]),' +
      'html.ytc-quiet-sidebar-explore ytd-guide-collapsible-section-entry-renderer #section-items-wrapper ytd-guide-entry-renderer:has(a[href^="/feed/storefront"],a[href="/gaming"],a[href="/feed/trending"],a[href="/feed/explore"],a[href="/channel/UC-9-kyTW8ZkZNDHQJ6FgpwQ"],a[href="/podcasts"],a[href="/feed/courses_destination"],a[href="/playables"],a[href="/channel_memberships"]),' +
      'html.ytc-quiet-sidebar-explore ytd-guide-collapsible-section-entry-renderer:has(#section-items-wrapper):has(a[href^="/feed/storefront"],a[href="/gaming"],a[href="/feed/trending"],a[href="/feed/explore"],a[href="/channel/UC-9-kyTW8ZkZNDHQJ6FgpwQ"],a[href="/podcasts"],a[href="/feed/courses_destination"],a[href="/playables"],a[href="/channel_memberships"]):not(:has(a[href^="/premium"],a[href*="music.youtube.com"],a[href*="youtubekids.com"],a[href*="tv.youtube.com"],a[href="/new"],a[href="/labs"],a[href="/feed/you"],a[href="/feed/history"],a[href="/feed/subscriptions"])){display:none!important}' +
      'html.ytc-quiet-sidebar-more ytd-guide-section-renderer:not(:has(a[href="/"])):has(a[href^="/premium"],a[href*="music.youtube.com"],a[href*="youtubekids.com"],a[href*="tv.youtube.com"],a[href="/new"],a[href="/labs"]),' +
      'html.ytc-quiet-sidebar-more ytd-guide-collapsible-section-entry-renderer #section-items-wrapper ytd-guide-entry-renderer:has(a[href^="/premium"],a[href*="music.youtube.com"],a[href*="youtubekids.com"],a[href*="tv.youtube.com"],a[href="/new"],a[href="/labs"]),' +
      'html.ytc-quiet-sidebar-more ytd-guide-collapsible-section-entry-renderer:has(#section-items-wrapper):has(a[href^="/premium"],a[href*="music.youtube.com"],a[href*="youtubekids.com"],a[href*="tv.youtube.com"],a[href="/new"],a[href="/labs"]):not(:has(a[href^="/feed/storefront"],a[href="/gaming"],a[href="/feed/trending"],a[href="/feed/explore"],a[href="/channel/UC-9-kyTW8ZkZNDHQJ6FgpwQ"],a[href="/podcasts"],a[href="/feed/courses_destination"],a[href="/playables"],a[href="/channel_memberships"],a[href="/feed/you"],a[href="/feed/history"],a[href="/feed/subscriptions"])){display:none!important}' +
      'html.ytc-quiet-sidebar-explore.ytc-quiet-sidebar-more ytd-guide-collapsible-section-entry-renderer:has(#section-items-wrapper):has(a[href^="/feed/storefront"],a[href="/gaming"],a[href="/feed/trending"],a[href="/feed/explore"],a[href="/channel/UC-9-kyTW8ZkZNDHQJ6FgpwQ"],a[href="/podcasts"],a[href="/feed/courses_destination"],a[href="/playables"],a[href="/channel_memberships"],a[href^="/premium"],a[href*="music.youtube.com"],a[href*="youtubekids.com"],a[href*="tv.youtube.com"],a[href="/new"],a[href="/labs"]):not(:has(a[href="/feed/you"],a[href="/feed/history"],a[href="/feed/subscriptions"])){display:none!important}' +
      'html.ytc-quiet-sidebar-footer ytd-guide-renderer #footer{display:none!important}' +
      'html.ytc-quiet-header-logo-static ytd-masthead ytd-topbar-logo-renderer a#logo:has(>div>ytd-logo) ytd-yoodle-renderer{display:none!important}' +
      'html.ytc-quiet-header-logo-static ytd-masthead ytd-topbar-logo-renderer a#logo>div{display:block!important}' +
      'html.ytc-quiet-header-logo-static ytd-masthead ytd-topbar-logo-renderer a#logo>div>ytd-logo{display:inline!important}' +
      'html.ytc-quiet-header-logo-static ytd-masthead ytd-topbar-logo-renderer a#logo:not(:has(>div>ytd-logo)) ytd-yoodle-renderer>:not(ytd-logo){display:none!important}' +
      'html.ytc-quiet-header-logo-static ytd-masthead ytd-topbar-logo-renderer a#logo:not(:has(>div>ytd-logo)) ytd-yoodle-renderer>ytd-logo{display:inline!important}' +
      'html.ytc-quiet-header-logo-hidden ytd-masthead ytd-topbar-logo-renderer{display:none!important}' +
      'html.ytc-quiet-header-country ytd-masthead #country-code{display:none!important}' +
      'html.ytc-quiet-header-search-btn ytd-masthead button.ytSearchboxComponentSearchButton,' +
      'html.ytc-quiet-header-search-btn ytd-masthead #search-icon-legacy{display:none!important}' +
      'html.ytc-quiet-header-search-btn ytd-masthead .ytSearchboxComponentInputBox,' +
      'html.ytc-quiet-header-search-btn ytd-masthead ytd-searchbox #container{border-radius:40px!important}' +
      'html.ytc-quiet-header-voice ytd-masthead #voice-search-button{display:none!important}' +
      'html.ytc-quiet-header-create ytd-masthead ytd-topbar-menu-button-renderer:has(button[aria-label="Create" i],button[aria-label="Buat" i]),' +
      'html.ytc-quiet-header-create ytd-masthead #buttons ytd-button-renderer:has(button[aria-label="Create" i],button[aria-label="Buat" i]),' +
      'html.ytc-quiet-header-create ytd-masthead #buttons yt-button-view-model:has(button[aria-label="Create" i],button[aria-label="Buat" i]){display:none!important}' +
      'html.ytc-quiet-header-notifications ytd-masthead ytd-notification-topbar-button-renderer{display:none!important}' +
      'html.ytc-quiet-header-notif-badge ytd-masthead ytd-notification-topbar-button-renderer .yt-spec-icon-badge-shape__badge,' +
      'html.ytc-quiet-header-notif-badge ytd-masthead ytd-notification-topbar-button-renderer #notification-count{display:none!important}';
    document.documentElement.append(style);

    const NEWS_TITLES = new Set([
      'breaking news',
      'top news',
      'latest news',
      'news',
      'berita terkini',
      'berita utama',
      'berita terbaru',
      'berita',
    ]);
    const NEWS_ATTR = 'data-ytc-quiet-news';
    // The description's Game, Album and Podcast cards are the same element. The badge is the only
    // difference, and it reads "Game" on both English and Indonesian YouTube
    const GAME_BADGE = 'game';
    const GAME_ATTR = 'data-ytc-quiet-game';
    // The subtitle of the miniplayer YouTube opens by itself for the last unfinished video. The account
    // remembers that video, so it also shows up in another browser
    const RESUME_LABELS = new Set(['continue watching', 'teruskan menonton']);
    const RESUME_ATTR = 'data-ytc-quiet-resume';
    let miniplayer = null;
    // The close button already clicked for the miniplayer that is open now
    let resumeClose = null;
    let marksRaf = 0;
    let marksObserver = null;

    function syncNews() {
      if (!flag('quietNews')) {
        for (const el of document.querySelectorAll(`[${NEWS_ATTR}]`)) el.removeAttribute(NEWS_ATTR);
        return;
      }
      for (const shelf of document.querySelectorAll('ytd-rich-shelf-renderer, ytd-shelf-renderer, grid-shelf-view-model')) {
        const titleEl = shelf.querySelector('#rich-shelf-header #title, #title-container #title, #header #title, yt-shelf-header-layout h2, yt-section-header-view-model h2');
        const text = titleEl ? titleEl.textContent.replace(/\s+/g, ' ').trim().toLowerCase() : '';
        const target = shelf.closest('ytd-rich-section-renderer') || shelf;
        if (NEWS_TITLES.has(text)) target.setAttribute(NEWS_ATTR, '');
        else if (target.hasAttribute(NEWS_ATTR)) target.removeAttribute(NEWS_ATTR);
      }
    }

    function syncGame() {
      if (!flag('quietDescGame')) {
        for (const el of document.querySelectorAll(`[${GAME_ATTR}]`)) el.removeAttribute(GAME_ATTR);
        return;
      }
      for (const section of document.querySelectorAll('ytd-structured-description-content-renderer ytd-item-section-renderer[section-identifier="hero-card"]')) {
        const badges = [...section.querySelectorAll('.ytHeroCardBodyViewModelBadge')];
        const isGame = badges.length > 0 && badges.every((badge) => badge.textContent.trim().toLowerCase() === GAME_BADGE);
        section.toggleAttribute(GAME_ATTR, isGame);
      }
    }

    // Runs on every page change, not once per frame: a frame later the miniplayer could already be seen
    function syncResume() {
      if (!miniplayer?.isConnected) miniplayer = document.querySelector('ytd-miniplayer');
      if (!miniplayer) return;
      const label = miniplayer.querySelector('.ytdMiniplayerInfoBarSubtitle h1')?.textContent.trim().toLowerCase();
      // Only a playlist shows its position there, so one that has the same name is left alone
      const resume = RESUME_LABELS.has(label) && !miniplayer.querySelector('.ytdMiniplayerInfoBarPlaylistIndex') && flag('quietResumeMini');
      miniplayer.toggleAttribute(RESUME_ATTR, resume);
      const close = resume ? miniplayer.querySelector('.ytp-miniplayer-close-button') : null;
      const isNew = close !== resumeClose;
      resumeClose = close;
      if (close && isNew) close.click();
    }

    // These are told apart by their text, so they are checked again when the page changes
    const marksOn = () => flag('quietNews') || flag('quietDescGame') || flag('quietResumeMini');

    function syncMarks() {
      marksRaf = 0;
      syncNews();
      syncGame();
    }

    const scheduleMarks = () => {
      if (!marksRaf) marksRaf = requestAnimationFrame(syncMarks);
    };

    function apply() {
      const root = document.documentElement;
      root.classList.toggle('ytc-quiet-end', flag('quietEndScreen'));
      root.classList.toggle('ytc-quiet-cards', flag('quietInfoCards'));
      root.classList.toggle('ytc-quiet-ambient', flag('quietAmbient'));
      root.classList.toggle('ytc-quiet-shorts', flag('quietShorts'));
      root.classList.toggle('ytc-quiet-top-live-games', flag('quietTopLiveGames'));
      root.classList.toggle('ytc-quiet-news', flag('quietNews'));
      if (marksOn()) {
        if (!marksObserver) {
          marksObserver = new MutationObserver(() => {
            syncResume();
            scheduleMarks();
          });
          // A reused card can change only the text of its badge
          marksObserver.observe(document.documentElement, { childList: true, characterData: true, subtree: true });
        }
      } else {
        if (marksObserver) {
          marksObserver.disconnect();
          marksObserver = null;
        }
        if (marksRaf) cancelAnimationFrame(marksRaf);
      }
      syncMarks();
      syncResume();
      root.classList.toggle('ytc-quiet-comments', flag('quietComments'));
      root.classList.toggle('ytc-quiet-chat', flag('quietChat'));
      root.classList.toggle('ytc-quiet-related', flag('quietRelated'));
      root.classList.toggle('ytc-quiet-promos', flag('quietPromos'));
      root.classList.toggle('ytc-quiet-merch', flag('quietMerch'));
      root.classList.toggle('ytc-quiet-tickets', flag('quietTickets'));
      root.classList.toggle('ytc-quiet-shorts-entry', flag('quietShortsEntry'));
      root.classList.toggle('ytc-quiet-donation', flag('quietDonation'));
      root.classList.toggle('ytc-quiet-chips', flag('quietChips'));
      root.classList.toggle('ytc-quiet-posts', flag('quietPosts'));
      root.classList.toggle('ytc-quiet-clarification', flag('quietClarification'));
      root.classList.toggle('ytc-quiet-playlist', flag('quietPlaylist'));
      root.classList.toggle('ytc-quiet-nudges', flag('quietNudges'));
      root.classList.toggle('ytc-quiet-channel-video', flag('quietChannelVideo'));
      root.classList.toggle('ytc-quiet-suggested', flag('quietSuggested'));
      root.classList.toggle('ytc-quiet-info-panels', flag('quietInfoPanels'));
      root.classList.toggle('ytc-quiet-miniplayer', flag('quietMiniplayer'));
      root.classList.toggle('ytc-quiet-resume', flag('quietResumeMini'));
      root.classList.toggle('ytc-quiet-action-ask', flag('quietActionAsk'));
      root.classList.toggle('ytc-quiet-action-download', flag('quietActionDownload'));
      root.classList.toggle('ytc-quiet-action-share', flag('quietActionShare'));
      root.classList.toggle('ytc-quiet-action-clip', flag('quietActionClip'));
      root.classList.toggle('ytc-quiet-action-thanks', flag('quietActionThanks'));
      root.classList.toggle('ytc-quiet-action-save', flag('quietActionSave'));
      root.classList.toggle('ytc-quiet-action-report', flag('quietActionReport'));
      root.classList.toggle('ytc-quiet-action-more', flag('quietActionMore'));
      root.classList.toggle('ytc-quiet-desc-summary', flag('quietDescSummary'));
      root.classList.toggle('ytc-quiet-desc-ask', flag('quietDescAsk'));
      root.classList.toggle('ytc-quiet-desc-transcript', flag('quietDescTranscript'));
      root.classList.toggle('ytc-quiet-desc-channel-card', flag('quietDescChannelCard'));
      root.classList.toggle('ytc-quiet-desc-video-details', flag('quietDescVideoDetails'));
      root.classList.toggle('ytc-quiet-desc-music', flag('quietDescMusic'));
      root.classList.toggle('ytc-quiet-desc-game', flag('quietDescGame'));
      root.classList.toggle('ytc-quiet-shorts-like', flag('quietShortsLike'));
      root.classList.toggle('ytc-quiet-shorts-dislike', flag('quietShortsDislike'));
      root.classList.toggle('ytc-quiet-shorts-comment', flag('quietShortsComment'));
      root.classList.toggle('ytc-quiet-shorts-save', flag('quietShortsSave'));
      root.classList.toggle('ytc-quiet-shorts-share', flag('quietShortsShare'));
      root.classList.toggle('ytc-quiet-shorts-remix', flag('quietShortsRemix'));
      root.classList.toggle('ytc-quiet-shorts-sound', flag('quietShortsSound'));
      root.classList.toggle('ytc-quiet-shorts-info', flag('quietShortsInfo') && shortsInfoBtnAvailable());
      root.classList.toggle('ytc-quiet-shorts-nav', flag('quietShortsNav'));
      root.classList.toggle('ytc-quiet-sidebar-you', flag('quietSidebarYou'));
      root.classList.toggle('ytc-quiet-sidebar-subs', flag('quietSidebarSubscriptions'));
      root.classList.toggle('ytc-quiet-sidebar-explore', flag('quietSidebarExplore'));
      root.classList.toggle('ytc-quiet-sidebar-more', flag('quietSidebarMore'));
      root.classList.toggle('ytc-quiet-sidebar-footer', flag('quietSidebarFooter'));
      const logoMode = enabled() ? get('quietHeaderLogo', 'default') : 'default';
      root.classList.toggle('ytc-quiet-header-logo-static', logoMode === 'static');
      root.classList.toggle('ytc-quiet-header-logo-hidden', logoMode === 'hidden');
      root.classList.toggle('ytc-quiet-header-country', flag('quietHeaderCountry'));
      root.classList.toggle('ytc-quiet-header-search-btn', flag('quietHeaderSearchBtn'));
      root.classList.toggle('ytc-quiet-header-voice', flag('quietHeaderVoice'));
      root.classList.toggle('ytc-quiet-header-create', flag('quietHeaderCreate'));
      root.classList.toggle('ytc-quiet-header-notifications', flag('quietHeaderNotifications'));
      root.classList.toggle('ytc-quiet-header-notif-badge', flag('quietHeaderNotifBadge'));
    }

    // Pausing on the event catches previews wherever they start; the player and
    // the Shorts page are not thumbnails, so they keep playing
    let paused = new WeakMap();

    document.addEventListener(
      'playing',
      (event) => {
        if (!flag('quietPreviews')) return;
        const video = event.target;
        if (!(video instanceof HTMLVideoElement)) return;
        if (!video.closest('ytd-thumbnail, yt-thumbnail-view-model, ytd-playlist-thumbnail, ytd-video-preview, #inline-preview-player')) return;
        const src = video.getAttribute('src') || video.currentSrc || video.src || '';
        const now = Date.now();
        const prev = paused.get(video);
        // If YouTube restarts the same preview within 2s, three pauses is enough evidence
        const attempts = prev && prev.src === src && now - prev.at < 2000 ? prev.count : 0;
        if (attempts >= 3) return;
        paused.set(video, { count: attempts + 1, src, at: now });
        video.pause();
      },
      true
    );

    document.addEventListener('yt-navigate-finish', () => {
      paused = new WeakMap();
      if (marksOn()) scheduleMarks();
    });
    document.addEventListener('ytc-change', () => { paused = new WeakMap(); apply(); });
    apply();
  }

  // ---------- video & shorts custom grid ----------

  {
    const videoEnabled = () => isTop && featureOn('grid');
    const shortsEnabled = () => isTop && featureOn('shortsGrid');
    const V_SECTIONS = [
      { key: 'gridHome', cls: 'ytc-grid-home', scope: 'ytd-browse[page-subtype="home"]' },
      { key: 'gridSubscriptions', cls: 'ytc-grid-subs', scope: 'ytd-browse[page-subtype="subscriptions"]' },
      { key: 'gridChannel', cls: 'ytc-grid-channel', scope: 'ytd-browse[page-subtype="channels"]' },
      {
        key: 'gridOther',
        cls: 'ytc-grid-other',
        scope: 'ytd-browse:not([page-subtype="home"]):not([page-subtype="subscriptions"]):not([page-subtype="channels"])',
      },
    ];
    const S_SECTIONS = [
      { key: 'shortsGridHome', cls: 'ytc-sgrid-home', scope: 'ytd-browse[page-subtype="home"]' },
      { key: 'shortsGridSubscriptions', cls: 'ytc-sgrid-subs', scope: 'ytd-browse[page-subtype="subscriptions"]' },
      { key: 'shortsGridChannel', cls: 'ytc-sgrid-channel', scope: 'ytd-browse[page-subtype="channels"]' },
      { key: 'shortsGridSearch', cls: 'ytc-sgrid-search', scope: 'ytd-search' },
      {
        key: 'shortsGridOther',
        cls: 'ytc-sgrid-other',
        scope: 'ytd-browse:not([page-subtype="home"]):not([page-subtype="subscriptions"]):not([page-subtype="channels"])',
      },
    ];
    const SHORTS_LOCKUP = 'ytm-shorts-lockup-view-model,ytm-shorts-lockup-view-model-v2,ytd-rich-grid-slim-media';
    const SHORTS_GRID_ATTR = 'data-ytc-shorts-grid';
    const SHORTS_SHELF_ATTR = 'data-ytc-shorts-shelf';
    const SHORTS_EXPANDED_ATTR = 'data-ytc-shelf-expanded';
    const SHORTS_UNHIDE_ATTR = 'data-ytc-shorts-unhide';
    const SHORTS_OVERFLOW_ATTR = 'data-ytc-shorts-overflow';
    const SHORTS_NOMORE_ATTR = 'data-ytc-shorts-nomore';

    const vScopes = V_SECTIONS.map((s) => `html.${s.cls} ${s.scope}`);
    const vSel = (suffix) => vScopes.map((s) => `${s} ${suffix}`).join(',');
    const sScopes = S_SECTIONS.map((s) => `html.${s.cls} ${s.scope}`);
    const sSel = (suffix) => sScopes.map((s) => `${s} ${suffix}`).join(',');

    const vGrid = `ytd-rich-grid-renderer:not([is-shorts-grid]):not([${SHORTS_GRID_ATTR}])`;
    const vItem = `ytd-rich-item-renderer:not([is-slim-media]):not([is-shorts]):not([is-post]):not([is-mini-mode]):not(:has(${SHORTS_LOCKUP},a[href*="/shorts/"],a[data-ytc-shorts-href])):not(ytd-rich-shelf-renderer[is-shorts] *):not([${SHORTS_SHELF_ATTR}] *)`;
    const sShelf = `ytd-rich-shelf-renderer:is([is-shorts],[${SHORTS_SHELF_ATTR}])`;
    const sFullGrid = `ytd-rich-grid-renderer:is([is-shorts-grid],[${SHORTS_GRID_ATTR}])`;
    const sSearchGrid = `grid-shelf-view-model[${SHORTS_SHELF_ATTR}]`;

    const EMPTY_ATTR = 'data-ytc-grid-empty';
    const EMPTY_TARGET = `ytd-rich-section-renderer, ${vItem}`;
    const style = document.createElement('style');
    style.id = 'ytc-grid';
    style.textContent =
      // Regular Video Grid (strictly isolated from Shorts)
      `${vSel(vGrid)}{` +
      `--ytd-rich-grid-items-per-row:var(--ytc-grid-cols)!important;` +
      `--ytd-rich-grid-item-max-width:none!important;` +
      `--ytd-rich-grid-item-min-width:0px!important}` +
      `${vSel(`${vGrid}>#contents`)}{` +
      `display:flex!important;flex-wrap:wrap!important;align-items:flex-start!important}` +
      `${vSel(`${vGrid} ytd-rich-grid-row`)},${vSel(`${vGrid} ytd-rich-grid-row>#contents`)}{display:contents!important}` +
      `${vSel(vItem)}{` +
      `--ytd-rich-grid-items-per-row:var(--ytc-grid-cols)!important;` +
      `box-sizing:border-box!important;` +
      `width:calc(100% / var(--ytc-grid-cols) - var(--ytd-rich-grid-item-margin, 16px) - 0.01px)!important;` +
      `max-width:calc(100% / var(--ytc-grid-cols) - var(--ytd-rich-grid-item-margin, 16px) - 0.01px)!important;` +
      `min-width:0!important;` +
      `flex:0 0 calc(100% / var(--ytc-grid-cols) - var(--ytd-rich-grid-item-margin, 16px) - 0.01px)!important;` +
      `margin-left:calc(var(--ytd-rich-grid-item-margin, 16px) / 2)!important;` +
      `margin-right:calc(var(--ytd-rich-grid-item-margin, 16px) / 2)!important}` +
      `${vSel(`${vItem}>#content`)},${vSel(`${vItem} ytd-rich-grid-media`)},${vSel(`${vItem} yt-lockup-view-model`)}{` +
      `width:100%!important;max-width:100%!important;min-width:0!important}` +
      `${vSel('ytd-rich-section-renderer')},${vSel('ytd-continuation-item-renderer')}{` +
      `width:100%!important;flex:0 0 100%!important}` +
      `${vSel('ytd-rich-item-renderer:has(ytd-ad-slot-renderer)')},${vSel(`[${EMPTY_ATTR}]`)}{display:none!important}` +
      // Shorts Grid: Feed shelves (1-row locked when collapsed)
      `${sSel(sShelf)}{` +
      `--ytd-rich-grid-slim-items-per-row:var(--ytc-shorts-cols)!important;` +
      `--ytd-rich-shelf-items-count:var(--ytc-shorts-cols)!important}` +
      `${sSel(`${sShelf}>#contents`)}{` +
      `display:flex!important;flex-wrap:wrap!important;align-items:flex-start!important}` +
      `${sSel(`${sShelf}>#contents>ytd-rich-item-renderer`)},${sSel(`${sFullGrid} ytd-rich-item-renderer`)}{` +
      `--ytd-rich-grid-items-per-row:var(--ytc-shorts-cols)!important;` +
      `--ytd-rich-grid-slim-items-per-row:var(--ytc-shorts-cols)!important;` +
      `box-sizing:border-box!important;` +
      `width:calc(100% / var(--ytc-shorts-cols) - var(--ytd-rich-grid-item-margin, 16px) - 0.01px)!important;` +
      `max-width:calc(100% / var(--ytc-shorts-cols) - var(--ytd-rich-grid-item-margin, 16px) - 0.01px)!important;` +
      `min-width:0!important;` +
      `flex:0 0 calc(100% / var(--ytc-shorts-cols) - var(--ytd-rich-grid-item-margin, 16px) - 0.01px)!important;` +
      `margin-left:calc(var(--ytd-rich-grid-item-margin, 16px) / 2)!important;` +
      `margin-right:calc(var(--ytd-rich-grid-item-margin, 16px) / 2)!important}` +
      `${sSel(`${sShelf}>#contents>ytd-rich-item-renderer>#content`)},${sSel(`${sShelf} ytd-rich-grid-slim-media`)},${sSel(`${sShelf} ytm-shorts-lockup-view-model`)},${sSel(`${sShelf} ytm-shorts-lockup-view-model-v2`)},` +
      `${sSel(`${sFullGrid} ytd-rich-item-renderer>#content`)},${sSel(`${sFullGrid} ytd-rich-grid-slim-media`)},${sSel(`${sFullGrid} ytm-shorts-lockup-view-model`)},${sSel(`${sFullGrid} ytm-shorts-lockup-view-model-v2`)}{` +
      `width:100%!important;max-width:100%!important;min-width:0!important}` +
      // Shorts Grid: Full-page Channel / Hashtag /shorts grids (multi-row)
      `${sSel(sFullGrid)}{` +
      `--ytd-rich-grid-items-per-row:var(--ytc-shorts-cols)!important;` +
      `--ytd-rich-grid-slim-items-per-row:var(--ytc-shorts-cols)!important;` +
      `--ytd-rich-grid-item-max-width:none!important;` +
      `--ytd-rich-grid-item-min-width:0px!important}` +
      `${sSel(`${sFullGrid}>#contents`)}{display:flex!important;flex-wrap:wrap!important;align-items:flex-start!important}` +
      `${sSel(`${sFullGrid} ytd-rich-grid-row`)},${sSel(`${sFullGrid} ytd-rich-grid-row>#contents`)}{display:contents!important}` +
      // Shorts Grid: Search / ViewModel shelves
      `${sSel(`${sSearchGrid} .ytGridShelfViewModelGridShelfRow`)}{` +
      `display:grid!important;grid-template-columns:repeat(var(--ytc-shorts-cols),minmax(0,1fr))!important;gap:16px 8px!important;align-items:start!important}` +
      `${sSel(`${sSearchGrid} .ytGridShelfViewModelGridShelfRow>*`)},${sSel(`${sSearchGrid} .ytGridShelfViewModelGridShelfItem`)},${sSel(`${sSearchGrid} ytm-shorts-lockup-view-model`)},${sSel(`${sSearchGrid} ytm-shorts-lockup-view-model-v2`)}{` +
      `width:100%!important;max-width:100%!important;min-width:0!important;margin:0!important;box-sizing:border-box!important}` +
      // Non-destructive 1-row clamp markers (never override Quiet Page [data-ytc-off])
      `html:not(.ytc-quiet-shorts) [hidden][${SHORTS_UNHIDE_ATTR}]:not([data-ytc-off]){display:block!important}` +
      `[${SHORTS_OVERFLOW_ATTR}],[${SHORTS_NOMORE_ATTR}]{display:none!important}`;
    document.documentElement.append(style);

    const hasShortsContent = (node) =>
      Boolean(node.querySelector(`${SHORTS_LOCKUP}, a[href*="/shorts/"], a[data-ytc-shorts-href]`));

    const activeShortsScope = (node) =>
      S_SECTIONS.some((s) => document.documentElement.classList.contains(s.cls) && node.closest(s.scope));

    const isShelfExpanded = (shelf) => {
      if (shelf.hasAttribute('is-expanded') || shelf.hasAttribute(SHORTS_EXPANDED_ATTR)) return true;
      const less = shelf.querySelector('#less-button, #show-less-button, button[aria-expanded="true"]');
      return Boolean(less && !less.closest('[hidden]') && getComputedStyle(less).display !== 'none');
    };

    const clearShelfMarks = (root = document) => {
      for (const el of root.querySelectorAll(`[${SHORTS_UNHIDE_ATTR}],[${SHORTS_OVERFLOW_ATTR}],[${SHORTS_NOMORE_ATTR}]`)) {
        el.removeAttribute(SHORTS_UNHIDE_ATTR);
        el.removeAttribute(SHORTS_OVERFLOW_ATTR);
        el.removeAttribute(SHORTS_NOMORE_ATTR);
      }
    };

    const syncShelfRowLock = (shelf, items, cols) => {
      const expanded = isShelfExpanded(shelf);
      let visibleCount = 0;
      for (const item of items) {
        if (item.hasAttribute('data-ytc-off') || item.hasAttribute(EMPTY_ATTR)) {
          item.removeAttribute(SHORTS_UNHIDE_ATTR);
          item.removeAttribute(SHORTS_OVERFLOW_ATTR);
          continue;
        }
        if (expanded) {
          item.removeAttribute(SHORTS_UNHIDE_ATTR);
          item.removeAttribute(SHORTS_OVERFLOW_ATTR);
          visibleCount++;
          continue;
        }
        if (visibleCount < cols) {
          item.removeAttribute(SHORTS_OVERFLOW_ATTR);
          if (item.hasAttribute('hidden')) item.setAttribute(SHORTS_UNHIDE_ATTR, '');
          else item.removeAttribute(SHORTS_UNHIDE_ATTR);
        } else {
          item.removeAttribute(SHORTS_UNHIDE_ATTR);
          item.setAttribute(SHORTS_OVERFLOW_ATTR, '');
        }
        visibleCount++;
      }
      const more = shelf.querySelector('#more-button, #show-more-button');
      if (more) {
        if (!expanded && visibleCount <= cols) more.setAttribute(SHORTS_NOMORE_ATTR, '');
        else more.removeAttribute(SHORTS_NOMORE_ATTR);
      }
    };

    let syncRaf = 0;
    function syncGrids() {
      syncRaf = 0;
      const vOn = videoEnabled();
      const sOn = shortsEnabled();
      const sCols = read(rowOf('shortsGridColumns'));

      // 1. Classify full-page Shorts grids vs regular video grids (never match Home's outer grid via shelf children)
      for (const grid of document.querySelectorAll('ytd-rich-grid-renderer')) {
        if (grid.hasAttribute('is-shorts-grid')) {
          grid.setAttribute(SHORTS_GRID_ATTR, '');
          continue;
        }
        const directItem = grid.querySelector(
          `:scope>#contents>ytd-rich-item-renderer, :scope>#contents>ytd-rich-grid-row>#contents>ytd-rich-item-renderer`
        );
        const isShortsOnly = Boolean(
          directItem &&
            hasShortsContent(directItem) &&
            !grid.querySelector(':scope>#contents>ytd-rich-item-renderer ytd-rich-grid-media, :scope>#contents>ytd-rich-grid-row>#contents>ytd-rich-item-renderer ytd-rich-grid-media, :scope>#contents>ytd-rich-item-renderer yt-lockup-view-model, :scope>#contents>ytd-rich-grid-row>#contents>ytd-rich-item-renderer yt-lockup-view-model')
        );
        if (isShortsOnly) grid.setAttribute(SHORTS_GRID_ATTR, '');
        else grid.removeAttribute(SHORTS_GRID_ATTR);
      }

      // 2. Collapse empty slots in Video Grid
      const emptyNodes = document.querySelectorAll(EMPTY_TARGET);
      if (!vOn) {
        for (const el of emptyNodes) el.removeAttribute(EMPTY_ATTR);
      } else {
        for (const el of emptyNodes) {
          if (el.closest('[hidden]')) continue;
          if (el.hasAttribute(EMPTY_ATTR)) el.removeAttribute(EMPTY_ATTR);
          if (getComputedStyle(el).display === 'none') continue;
          if (el.getBoundingClientRect().height < 1) el.setAttribute(EMPTY_ATTR, '');
        }
      }

      // 3. Classify Shorts shelves and enforce 1-row lock when Shorts Grid is enabled
      for (const shelf of document.querySelectorAll('ytd-rich-shelf-renderer')) {
        if (shelf.hasAttribute('is-shorts') || hasShortsContent(shelf)) shelf.setAttribute(SHORTS_SHELF_ATTR, '');
        else shelf.removeAttribute(SHORTS_SHELF_ATTR);
      }
      for (const shelf of document.querySelectorAll('grid-shelf-view-model')) {
        if (hasShortsContent(shelf)) shelf.setAttribute(SHORTS_SHELF_ATTR, '');
        else shelf.removeAttribute(SHORTS_SHELF_ATTR);
      }

      if (!sOn) {
        clearShelfMarks();
        return;
      }

      for (const shelf of document.querySelectorAll(`ytd-rich-shelf-renderer[${SHORTS_SHELF_ATTR}]`)) {
        const items = [...shelf.querySelectorAll(':scope>#contents>ytd-rich-item-renderer')];
        if (activeShortsScope(shelf)) syncShelfRowLock(shelf, items, sCols);
        else clearShelfMarks(shelf);
      }
      for (const shelf of document.querySelectorAll(`grid-shelf-view-model[${SHORTS_SHELF_ATTR}]`)) {
        const items = [...shelf.querySelectorAll('.ytGridShelfViewModelGridShelfRow>*')];
        if (activeShortsScope(shelf)) syncShelfRowLock(shelf, items, sCols);
        else clearShelfMarks(shelf);
      }
    }
    const scheduleSync = () => {
      if (!syncRaf) syncRaf = requestAnimationFrame(syncGrids);
    };

    function apply() {
      const root = document.documentElement;
      const vOn = videoEnabled();
      const sOn = shortsEnabled();
      const vCols = read(rowOf('gridColumns'));
      const sCols = read(rowOf('shortsGridColumns'));
      if (vOn) root.style.setProperty('--ytc-grid-cols', String(vCols));
      else root.style.removeProperty('--ytc-grid-cols');
      if (sOn) root.style.setProperty('--ytc-shorts-cols', String(sCols));
      else root.style.removeProperty('--ytc-shorts-cols');
      for (const s of V_SECTIONS) root.classList.toggle(s.cls, vOn && get(s.key, true) === true);
      for (const s of S_SECTIONS) root.classList.toggle(s.cls, sOn && get(s.key, true) === true);
      scheduleSync();
    }

    document.addEventListener('click', (e) => {
      if (!shortsEnabled() || !(e.target instanceof Element)) return;
      const shelf = e.target.closest(`[${SHORTS_SHELF_ATTR}]`);
      if (!shelf) return;
      const more = e.target.closest('#more-button, #show-more-button, .ytGridShelfViewModelGridShelfShowMoreButton button');
      const less = e.target.closest('#less-button, #show-less-button');
      if (more) {
        shelf.setAttribute(SHORTS_EXPANDED_ATTR, '');
        scheduleSync();
      } else if (less) {
        shelf.removeAttribute(SHORTS_EXPANDED_ATTR);
        scheduleSync();
      }
    }, true);

    new MutationObserver(() => {
      if (videoEnabled() || shortsEnabled()) scheduleSync();
    }).observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['hidden', 'is-expanded', 'aria-expanded', 'data-ytc-off'],
    });
    document.addEventListener('yt-navigate-finish', () => {
      for (const el of document.querySelectorAll(`[${SHORTS_EXPANDED_ATTR}]`)) el.removeAttribute(SHORTS_EXPANDED_ATTR);
      scheduleSync();
    });
    document.addEventListener('ytc-change', apply);
    window.addEventListener('resize', () => {
      if (videoEnabled() || shortsEnabled()) scheduleSync();
    });
    apply();
  }

  // ---------- settings backup ----------

  const settingKeys = () => {
    const keys = new Set();
    for (const feature of FEATURES) {
      keys.add(`${feature.id}On`);
      for (const row of feature.rows) keys.add(row.key);
    }
    keys.add('bookmarkMeta');
    keys.add('vfGlobal');
    keys.add('vfShortsFilter');
    keys.add('vfVideos');
    keys.add('vfPresets');
    return keys;
  };

  function validValue(key, value) {
    if (key.endsWith('On')) return settingKeys().has(key) && typeof value === 'boolean';
    if (key === 'vfGlobal' || key === 'vfShortsFilter') return vfValidFilter(value);
    const row = rowOf(key);
    if (!row) return false;
    if (row.type === 'toggle') return typeof value === 'boolean';
    if (row.type === 'number') return Number.isInteger(value) && value >= row.min && value <= row.max;
    const norm = row.migrate ? row.migrate(value) : value;
    return row.options.some(([v]) => v === norm);
  }

  const isPlainObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

  // The lists the user made. pick() keeps the good entries of a backup and counts the rest: broken ones, and those
  // over the limit. It returns null when the value is not a list of that kind. mine() counts what the user has now
  const BACKUP_LIBRARIES = new Map(Object.entries({
    bookmarks: {
      word: 'bookmark',
      size: (map) => Object.values(map).reduce((n, list) => n + list.length, 0),
      mine: () => allMarkedVideoIds().reduce((n, id) => n + marksFor(id).length, 0),
      pick(value) {
        if (!isPlainObject(value)) return null;
        const good = [];
        let broken = 0;
        let over = 0;
        for (const [id, list] of Object.entries(value)) {
          if (!VIDEO_ID.test(id) || !Array.isArray(list)) {
            broken++;
            continue;
          }
          const marks = list.filter(isMark);
          broken += list.length - marks.length;
          over += Math.max(0, marks.length - MARK_LIMIT);
          if (marks.length) good.push([id, marks.slice(0, MARK_LIMIT)]);
        }
        return { value: Object.fromEntries(good), broken, over };
      },
    },
    // Titles follow the bookmarks, so they are never named as something that is replaced
    bookmarkMeta: {
      word: 'bookmark title',
      size: (map) => Object.keys(map).length,
      mine: () => 0,
      pick(value) {
        if (!isPlainObject(value)) return null;
        const all = Object.entries(value);
        const good = all.filter(([id, entry]) => VIDEO_ID.test(id) && isMarkMetaEntry(entry));
        return { value: Object.fromEntries(good), broken: all.length - good.length, over: 0 };
      },
    },
    vfVideos: {
      word: 'saved video',
      size: (map) => Object.keys(map).length,
      mine: () => Object.keys(vfReadVideos()).length,
      pick(value) {
        if (!isPlainObject(value)) return null;
        const all = Object.entries(value);
        const good = all.filter(([id, entry]) =>
          VIDEO_ID.test(id) &&
          vfValidFilter(entry) &&
          (!('at' in entry) || Number.isFinite(entry.at)) &&
          (!('title' in entry) || (typeof entry.title === 'string' && entry.title.length <= 120))
        );
        // The newest stay, the same as when one more video is saved
        const kept = good.length > VF_LIMIT ? good.slice().sort((a, b) => (b[1].at || 0) - (a[1].at || 0)).slice(0, VF_LIMIT) : good;
        return { value: Object.fromEntries(kept), broken: all.length - good.length, over: good.length - kept.length };
      },
    },
    vfPresets: {
      word: 'preset',
      size: (list) => list.length,
      mine: () => vfReadPresets().length,
      pick(value) {
        if (!Array.isArray(value)) return null;
        const ids = new Set();
        const names = new Set([...VF_PRESETS.map((p) => vfNameKey(p.label)), ...VF_FIRST_RESERVED]);
        const good = value.filter((entry) => {
          if (!vfValidFilter(entry)) return false;
          if (typeof entry.id !== 'string' || !VF_PRESET_ID.test(entry.id) || ids.has(entry.id)) return false;
          if (typeof entry.name !== 'string' || !entry.name || entry.name !== vfCleanName(entry.name) || entry.name.length > VF_PRESET_NAME_MAX) return false;
          if (names.has(entry.name.toLowerCase())) return false;
          if ('at' in entry && !Number.isFinite(entry.at)) return false;
          ids.add(entry.id);
          names.add(entry.name.toLowerCase());
          return true;
        });
        return { value: good.slice(0, VF_PRESET_LIMIT), broken: value.length - good.length, over: Math.max(0, good.length - VF_PRESET_LIMIT) };
      },
    },
  }));

  const BACKUP_MAX_BYTES = 2 * 1024 * 1024;

  function moduleKeysFor(moduleId) {
    const keys = new Set([`${moduleId}On`]);
    const feature = featureById(moduleId);
    if (feature) {
      for (const row of feature.rows) keys.add(row.key);
    }
    if (moduleId === 'playback') {
      keys.add('bookmarkMeta');
    }
    if (moduleId === 'videoFilter') {
      keys.add('vfGlobal');
      keys.add('vfShortsFilter');
      keys.add('vfVideos');
      keys.add('vfPresets');
    }
    return keys;
  }

  function downloadBackup(name, content, format) {
    const ext = format === 'txt' ? 'txt' : 'json';
    const url = URL.createObjectURL(new Blob([content], { type: ext === 'txt' ? 'text/plain' : 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${name}-${new Date().toISOString().slice(0, 10)}.${ext}`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportSettings() {
    const settings = {};
    const known = settingKeys();
    const keys =
      typeof GM_listValues === 'function'
        ? GM_listValues().filter((full) => full.startsWith('ytc.') && known.has(full.slice(4)))
        : [...known].map((key) => `ytc.${key}`);
    for (const full of keys) {
      const value = GM_getValue(full);
      if (value !== undefined) settings[full.slice(4)] = value;
    }
    return JSON.stringify(
      {
        script: 'youtube-custom-collection',
        version: version(),
        format: 1,
        exportedAt: new Date().toISOString(),
        settings,
      },
      null,
      2
    );
  }

  // Backups up to 4.9 have one switch per feature. These settings do the same today
  const OLD_SWITCHES = {
    peopleOn: 'quietPeopleMentioned',
    membersOn: 'quietMembersOnly',
    expandOn: 'expandDesc',
    shareOn: 'cleanShare',
    playlistOn: 'playlistLength',
    likedToolsOn: 'likedOn',
    shortsOn: 'shortsToWatch',
  };
  // These have no switch of their own today: off becomes the choice that does nothing
  const OLD_SWITCHES_OFF = { resolutionOn: ['quality', 'auto'], autoplayOn: ['behavior', 'leave'], pausedOn: ['answer', 'leave'] };

  // Every backup from 5.9 on names its version. Without one, shortsOn is the old Shorts to Watch and not Shorts Custom
  function upgradeOldBackup(data) {
    const settings = { ...data.settings };
    // 8.31 names its version too, and still kept the player size in watchSplitFill alone
    const player = 'watchPlayer' in settings ? null : watchPlayerFromFill(settings.watchSplitFill);
    if (player) settings.watchPlayer = player;
    if (data.version !== undefined) return settings;
    const take = (key) => {
      const value = settings[key];
      if (typeof value === 'boolean') delete settings[key];
      return value;
    };
    for (const [old, key] of Object.entries(OLD_SWITCHES)) {
      const on = take(old);
      if (typeof on === 'boolean') settings[key] = on;
    }
    // Autoplay had its own Pause when tab hidden next to the one there is today
    if (take('hiddenPause') === true && settings.autoplayOn !== false) settings.pauseHidden = true;
    for (const [old, [key, off]] of Object.entries(OLD_SWITCHES_OFF)) {
      if (take(old) === false) settings[key] = off;
    }
    return settings;
  }

  // The preview and the import read the same parse, so they cannot disagree
  function parseExport(text) {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return { error: 'That is not valid JSON.' };
    }
    const src = typeof data?.script === 'string' ? data.script.trim() : '';
    if (src && src !== 'youtube-custom-collection') {
      return { error: `This export belongs to "${src}".` };
    }
    if (!isPlainObject(data?.settings)) {
      if (data?.feature === 'bookmarks') return { error: 'This is a Video Bookmarks backup. Import it in Playback Custom > Video Bookmarks > Backup.' };
      if (data?.feature === 'videoFilter') return { error: 'This is a Video Filter backup. Import it in Video Filter > Backup.' };
      return { error: 'That JSON has no settings object.' };
    }
    const valid = [];
    // Names of settings that cannot be used, and per list how many entries stay out
    const skipped = [];
    const left = [];
    for (const [key, value] of Object.entries(upgradeOldBackup(data))) {
      const library = BACKUP_LIBRARIES.get(key);
      if (library) {
        const picked = library.pick(value);
        if (!picked) {
          skipped.push(key);
          continue;
        }
        // A list with nothing usable is left out, so it never takes the place of the user's own
        if (library.size(picked.value)) valid.push([key, picked.value]);
        if (picked.broken || picked.over) left.push({ word: library.word, broken: picked.broken, over: picked.over });
      } else if (validValue(key, value)) {
        // Keys and values outside the current features are ignored, not trusted
        const row = rowOf(key);
        valid.push([key, row?.migrate ? row.migrate(value) : value]);
      } else skipped.push(key);
    }
    return { valid, skipped, left };
  }

  const listWords = (parts) => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts.join(''));

  // What stays out of an import: { count, text }, for example "2 broken bookmarks and 1 unknown or invalid setting"
  function skippedSummary(parsed) {
    const parts = [];
    let count = parsed.skipped.length;
    for (const { word, broken, over } of parsed.left) {
      if (broken) parts.push(vfPlural(broken, `broken ${word}`));
      if (over) parts.push(`${vfPlural(over, word)} over the limit`);
      count += broken + over;
    }
    if (parsed.skipped.length) parts.push(vfPlural(parsed.skipped.length, 'unknown or invalid setting'));
    return { count, text: listWords(parts) };
  }

  // Stored values without a row of their own in Settings, or whose row is worded as an action
  const BACKUP_NAMES = {
    bookmarks: 'Bookmarks',
    bookmarkMeta: 'Bookmark titles',
    vfGlobal: 'Global Default',
    vfShortsFilter: 'Shorts Default',
    vfVideos: 'Saved videos',
    vfPresets: 'Presets',
  };

  function backupValue(key, value) {
    const library = BACKUP_LIBRARIES.get(key);
    if (library) {
      const list = library.pick(value)?.value;
      if (!list) return 'None';
      const n = library.size(list);
      return key === 'bookmarks' ? `${n} in ${vfPlural(Object.keys(list).length, 'video')}` : String(n);
    }
    if (key === 'vfGlobal' || key === 'vfShortsFilter') return vfSummarize(vfNormalize(value));
    const row = rowOf(key);
    if (row?.options) {
      const norm = row.migrate ? row.migrate(value) : value;
      return row.options.find(([v]) => v === norm)?.[1] ?? String(value);
    }
    if (typeof value === 'boolean') return value ? 'On' : 'Off';
    return row?.type === 'number' ? `${value}${row.unit || '%'}` : String(value);
  }

  // Settings by the names and values the panel shows, in its order: [{ title, items }]. title is the page they are
  // on, because two pages of a module can use the same name (Home is in both Video Grid and Shorts Grid)
  function backupLines(feature, entries) {
    const values = new Map(entries);
    const pages = new Map();
    for (const key of moduleKeysFor(feature.id)) {
      if (!values.has(key)) continue;
      const rowKey = key === 'bookmarkMeta' ? 'bookmarks' : key;
      const page = feature.subsections.find((s) => s.rows.some((r) => r.key === rowKey));
      const parent = page?.parent && feature.subsections.find((s) => s.id === page.parent);
      const title = parent ? `${parent.title} > ${page.title}` : page?.title || '';
      const name = key === `${feature.id}On` ? feature.short : BACKUP_NAMES[key] || rowOf(key).label;
      if (!pages.has(title)) pages.set(title, []);
      pages.get(title).push(`${name}: ${backupValue(key, values.get(key))}`);
    }
    // What is on no page comes first
    return [...pages].sort((a, b) => Boolean(a[0]) - Boolean(b[0])).map(([title, items]) => ({ title, items }));
  }

  const backupGroup = (f, keys, entries) => ({
    id: f.id,
    label: f.short,
    keys,
    entries,
    count: entries.length ? vfPlural(entries.length, 'setting') : 'Defaults',
    lines: entries.length ? backupLines(f, entries) : ['Using default values'],
  });

  function formatBackupTxt(groups) {
    const lines = [`youtube-custom-collection backup (${version()})`, `Exported: ${new Date().toISOString()}`, ''];
    for (const g of groups) {
      lines.push(`[${g.label}]`);
      if (!g.entries.length) lines.push('  (defaults only)');
      else {
        for (const { title, items } of g.lines) {
          if (title) lines.push(`  ${title}`);
          for (const item of items) lines.push(`${title ? '    ' : '  '}${item}`);
        }
      }
      lines.push('');
    }
    return lines.join('\n').trimEnd() + '\n';
  }

  function storedGroupsForExport() {
    const stored = JSON.parse(exportSettings()).settings || {};
    return FEATURES.map((f) => {
      const keys = moduleKeysFor(f.id);
      const entries = Object.entries(stored).filter(([k]) => keys.has(k));
      return backupGroup(f, keys, entries);
    });
  }

  function exportSelected(selectedIds, format) {
    const groups = storedGroupsForExport().filter((g) => selectedIds.has(g.id));
    if (format === 'txt') return formatBackupTxt(groups);
    const settings = {};
    for (const g of groups) {
      for (const [k, v] of g.entries) settings[k] = v;
    }
    const payload = {
      script: 'youtube-custom-collection',
      version: version(),
      format: 1,
      exportedAt: new Date().toISOString(),
      settings,
    };
    return format === 'compact' ? JSON.stringify(payload) : JSON.stringify(payload, null, 2);
  }

  function groupParsedImport(parsed) {
    const groups = [];
    for (const f of FEATURES) {
      const keys = moduleKeysFor(f.id);
      const entries = parsed.valid.filter(([k]) => keys.has(k));
      if (entries.length) groups.push(backupGroup(f, keys, entries));
    }
    return groups;
  }

  // The user's lists a section of a backup takes the place of. The list the user already has replaces nothing
  const importReplaces = (g) => g.entries.flatMap(([key, value]) => {
    const library = BACKUP_LIBRARIES.get(key);
    const n = library ? library.mine() : 0;
    return n && JSON.stringify(get(key, null)) !== JSON.stringify(value) ? [vfPlural(n, library.word)] : [];
  });

  function applyCheckedImport(parsed, groups) {
    let applied = 0;
    for (const g of groups) {
      if (typeof GM_deleteValue === 'function') {
        // A setting the backup lacks goes back to its default. The user's lists are only ever written over
        for (const key of g.keys) if (!BACKUP_LIBRARIES.has(key)) GM_deleteValue(`ytc.${key}`);
      }
      const values = new Map(g.entries);
      for (const [key, value] of values) if (key !== 'bookmarkMeta') put(key, value);
      if (values.has('bookmarkMeta')) {
        // Videos that have bookmarks now keep the title the user had, unless the backup brings one
        const mine = markMetaMap();
        const kept = allMarkedVideoIds().filter((id) => mine[id]).map((id) => [id, mine[id]]);
        put('bookmarkMeta', { ...Object.fromEntries(kept), ...values.get('bookmarkMeta') });
      }
      applied += g.entries.length;
    }
    notifyChange();
    drawMenu();
    const { count } = skippedSummary(parsed);
    return `Imported ${vfPlural(applied, 'setting')}${count ? `, skipped ${count}` : ''}.`;
  }

  // ---------- backup pages: parts shared by the main Backup and the Video Filter one ----------

  const bkEl = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  };
  const bkButton = (id, cls, text) => {
    const b = bkEl('button', cls, text);
    if (id) b.id = id;
    b.type = 'button';
    return b;
  };
  const bkStatus = () => {
    const p = bkEl('p', 'ytc-status');
    p.setAttribute('role', 'status');
    return p;
  };
  // The arrow that shows and hides the details of a row
  function bkArrow(det, name) {
    const exp = bkButton('', 'ytc-bk-exp', '\u203a');
    exp.setAttribute('aria-expanded', String(!det.hidden));
    exp.setAttribute('aria-label', name);
    exp.addEventListener('click', () => {
      det.hidden = !det.hidden;
      exp.setAttribute('aria-expanded', String(!det.hidden));
    });
    return exp;
  }

  // Format, checklist, Copy and Download. o: { prefix, listId, title, items, make(selected, format), fileName, cls }
  function renderExportCard(panel, o) {
    const open = o.items.filter((g) => !g.heading && !g.off);
    const selected = new Set(open.map((g) => g.id));
    const card = bkEl('div', `ytc-bk-card${o.cls ? ` ${o.cls}` : ''}`);

    const fmtField = bkEl('div', 'ytc-bk-field');
    const fmtLab = bkEl('span', '', 'Format');
    fmtLab.id = `${o.prefix}export-format-label`;
    let format = 'json';
    const fmtSeg = segmentedControl(`${o.prefix}export-format`, [['json', 'JSON'], ['compact', 'Compact'], ['txt', 'TXT']], format, (v) => {
      format = v;
      sync();
    });
    fmtSeg.setAttribute('aria-labelledby', fmtLab.id);
    fmtField.append(fmtLab, fmtSeg);

    const head = bkEl('div', 'ytc-bk-head');
    const all = bkButton(`${o.prefix}export-all`, 'ytc-bk-link', 'Deselect all');
    head.append(bkEl('span', 'ytc-bk-title', o.title), all);

    const actions = bkEl('div', 'ytc-bk-actions');
    const copyBtn = bkButton(`${o.prefix}export-copy`, 'ytc-bk-btn', 'Copy');
    const dlBtn = bkButton(`${o.prefix}export-download`, 'ytc-bk-btn is-primary', 'Download .json');
    actions.append(copyBtn, dlBtn);
    const status = bkStatus();

    // Clipboard blocked: the text goes where it can be selected by hand
    const fbWrap = bkEl('div', 'ytc-bk-fallback');
    fbWrap.hidden = true;
    const fbLab = bkEl('label', '', 'Select and copy backup');
    fbLab.htmlFor = `${o.prefix}export-fallback`;
    const fbBox = bkEl('textarea');
    fbBox.id = `${o.prefix}export-fallback`;
    fbBox.readOnly = true;
    fbWrap.append(fbLab, fbBox);
    const hideFallback = () => {
      fbWrap.hidden = true;
      fbBox.value = '';
    };

    const sync = () => {
      all.textContent = open.length && selected.size === open.length ? 'Deselect all' : 'Select all';
      copyBtn.disabled = selected.size === 0;
      dlBtn.disabled = selected.size === 0;
      dlBtn.textContent = format === 'txt' ? 'Download .txt' : 'Download .json';
      hideFallback();
    };
    const listEl = renderChecklist(o.items, selected, sync, o.listId);
    all.addEventListener('click', () => {
      const checkAll = selected.size !== open.length;
      selected.clear();
      if (checkAll) for (const g of open) selected.add(g.id);
      for (const cb of listEl.querySelectorAll('input[type="checkbox"]:not(:disabled)')) cb.checked = checkAll;
      sync();
    });

    let copyTimer = 0;
    copyBtn.addEventListener('click', async () => {
      clearTimeout(copyTimer);
      const content = o.make(selected, format);
      try {
        await navigator.clipboard.writeText(content);
        hideFallback();
        copyBtn.textContent = 'Copied';
        status.textContent = '';
        copyTimer = setTimeout(() => { if (copyBtn.isConnected) copyBtn.textContent = 'Copy'; }, 1500);
      } catch {
        status.textContent = 'Clipboard blocked. Select and copy below, or use Download.';
        fbBox.value = content;
        fbWrap.hidden = false;
        fbBox.focus();
        fbBox.select();
      }
    });
    let dlTimer = 0;
    dlBtn.addEventListener('click', () => {
      clearTimeout(dlTimer);
      downloadBackup(o.fileName, o.make(selected, format), format);
      dlBtn.textContent = 'Downloaded';
      dlTimer = setTimeout(() => { if (dlBtn.isConnected) sync(); }, 1500);
    });

    card.append(fmtField, head, listEl, actions, fbWrap);
    panel.append(card, status);
    sync();
    panel.focus({ preventScroll: true });
  }

  // File picker and paste box; filling one turns the other off. o: { prefix, idleHint, onChange }
  // read() brings the card up to date and returns the text to import
  function renderSourceCard(panel, o) {
    const card = bkEl('div', 'ytc-bk-card');
    const fileInput = bkEl('input');
    fileInput.id = `${o.prefix}backup-file`;
    fileInput.type = 'file';
    fileInput.accept = '.json,application/json';
    fileInput.hidden = true;
    fileInput.style.display = 'none';
    const fileRow = bkEl('div', 'ytc-bk-src');
    const fileBtn = bkButton(`${o.prefix}backup-file-btn`, 'ytc-bk-btn', 'Select .json file');
    const fileName = bkEl('span', 'ytc-bk-file-name');
    const clearFileBtn = bkButton(`${o.prefix}backup-file-clear`, 'ytc-bk-link', 'Clear');
    fileRow.append(fileBtn, fileName, clearFileBtn);
    const pasteHead = bkEl('div', 'ytc-bk-head');
    const pasteLab = bkEl('label', '', 'Or paste JSON');
    pasteLab.htmlFor = `${o.prefix}backup`;
    pasteLab.style.fontSize = '12px';
    const clearPasteBtn = bkButton(`${o.prefix}backup-paste-clear`, 'ytc-bk-link', 'Clear');
    pasteHead.append(pasteLab, clearPasteBtn);
    const box = bkEl('textarea', 'ytc-bk-ta');
    box.id = `${o.prefix}backup`;
    box.spellcheck = false;
    box.placeholder = 'Paste exported JSON here';
    const hint = bkEl('p', 'ytc-bk-hint');
    card.append(bkEl('p', 'ytc-bk-title', 'Choose a backup source'), fileRow, fileInput, pasteHead, box, hint);

    const preview = bkEl('div');
    const status = bkStatus();
    panel.append(card, preview, status);

    let fileText = '';
    let loadedName = '';
    const changed = () => {
      status.textContent = '';
      o.onChange();
    };
    fileBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0];
      fileInput.value = '';
      if (!file) return;
      if (file.size > BACKUP_MAX_BYTES) {
        status.textContent = 'File is too large (max 2 MB).';
        return;
      }
      try {
        fileText = await file.text();
        loadedName = file.name;
        changed();
      } catch {
        status.textContent = 'Could not read that file.';
      }
    });
    clearFileBtn.addEventListener('click', () => {
      fileText = '';
      loadedName = '';
      changed();
    });
    clearPasteBtn.addEventListener('click', () => {
      box.value = '';
      changed();
    });
    box.addEventListener('input', changed);

    return {
      preview,
      status,
      focus: () => fileBtn.focus(),
      error(text) {
        const errCard = bkEl('div', 'ytc-bk-card');
        errCard.append(bkEl('p', 'ytc-bk-err', text));
        preview.append(errCard);
      },
      read() {
        const hasFile = Boolean(loadedName);
        const hasPaste = Boolean(box.value.trim());
        fileBtn.disabled = hasPaste;
        clearFileBtn.hidden = !hasFile;
        fileName.textContent = loadedName;
        box.disabled = hasFile;
        clearPasteBtn.hidden = !hasPaste;
        if (hasFile) hint.textContent = 'Clear the selected file to paste JSON instead.';
        else if (hasPaste) hint.textContent = 'Clear the pasted JSON to select a file instead.';
        // Without a sentence the line keeps its height, so nothing below it moves
        else hint.textContent = o.idleHint || '\u00a0';
        return hasFile ? fileText : box.value;
      },
    };
  }

  function renderChecklist(groups, selected, onToggle, idPrefix) {
    const list = document.createElement('div');
    list.className = 'ytc-bk-list';
    // g.node: a ready element; g.count: text at the end of the row; g.open: details shown;
    // g.lines: details, one per line, as text or as { title, items }; g.detail: details as one text;
    // g.onCheck(cb): handles the checkbox instead of selected; g.decorate(parts): last changes to the built row
    for (const g of groups) {
      if (g.node) {
        list.append(g.node);
        continue;
      }
      if (g.heading) {
        const sub = document.createElement('p');
        sub.className = 'ytc-bk-sub';
        sub.textContent = g.heading;
        list.append(sub);
        continue;
      }
      const item = document.createElement('div');
      item.className = g.off ? 'ytc-bk-item is-off' : 'ytc-bk-item';

      const irow = document.createElement('div');
      irow.className = 'ytc-bk-irow';

      const label = document.createElement('label');
      label.className = 'ytc-bk-ilabel';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'ytc-bk-cb';
      cb.id = `${idPrefix}-${g.id}`;
      cb.checked = selected.has(g.id);
      cb.disabled = !!g.off;
      cb.addEventListener('change', () => {
        if (g.onCheck) g.onCheck(cb);
        else if (cb.checked) selected.add(g.id);
        else selected.delete(g.id);
        onToggle();
      });
      const name = document.createElement('span');
      name.className = 'ytc-bk-name';
      name.textContent = g.label;
      const cnt = document.createElement('span');
      cnt.className = 'ytc-bk-cnt';
      cnt.textContent = g.count;
      label.append(cb, name, cnt);

      const det = document.createElement('div');
      det.className = 'ytc-bk-det';
      det.hidden = !g.open;
      if (g.lines) {
        for (const line of g.lines) {
          const ln = document.createElement('div');
          if (line.title) ln.append(bkEl('span', 'ytc-bk-dsub', line.title));
          ln.append(line.items ? line.items.join(' \u00b7 ') : line);
          det.append(ln);
        }
      } else det.textContent = g.detail;
      const exp = bkArrow(det, `Details for ${g.label}`);

      irow.append(label, exp);
      item.append(irow, det);
      list.append(item);
      if (g.decorate) g.decorate({ item, irow, cb, cnt, det, exp });
    }
    return list;
  }

  function renderBackup(panel) {
    panel.textContent = '';
    const backToBackup = () => { panelState.sub = null; render(); };

    if (panelState && panelState.sub === 'export') {
      panel.append(panelHeader('Export', backToBackup, 'Custom Collection \u203a Backup'));
      panel.setAttribute('aria-label', 'Export');
      renderExportCard(panel, {
        prefix: 'ytc-',
        listId: 'ytc-exp',
        title: 'Select modules',
        items: storedGroupsForExport(),
        make: exportSelected,
        fileName: 'youtube-custom-collection',
      });
      return;
    }

    if (panelState && panelState.sub === 'import') {
      panel.append(panelHeader('Import', backToBackup, 'Custom Collection \u203a Backup'));
      panel.setAttribute('aria-label', 'Import');
      panel.append(bkEl('div', 'ytc-bk-warn', 'Importing will replace the settings you check below. Unchecked sections stay untouched.'));
      const source = renderSourceCard(panel, { prefix: 'ytc-', onChange: () => renderPreview() });

      function renderPreview() {
        importDisarm = null;
        source.preview.textContent = '';
        const raw = source.read();
        if (!raw.trim()) return;
        const parsed = parseExport(raw);
        const groups = parsed.error ? [] : groupParsedImport(parsed);
        if (!groups.length) {
          source.error(parsed.error || 'No recognised settings found in this backup.');
          return;
        }

        const checked = new Set(groups.map((g) => g.id));
        const card = bkEl('div', 'ytc-bk-card');
        card.id = 'ytc-import-preview';
        const head = bkEl('div', 'ytc-bk-head');
        const all = bkButton('ytc-import-all', 'ytc-bk-link', 'Deselect all');
        const title = bkEl('span', 'ytc-bk-title');
        head.append(title, all);
        const applyBtn = bkButton('ytc-import', 'ytc-bk-btn is-primary', '');
        let armed = false;

        // A section with a list that takes the place of the user's says so on a line of its own
        for (const g of groups) {
          g.replaces = importReplaces(g);
          if (!g.replaces.length) continue;
          g.note = bkEl('p', 'ytc-bk-note');
          g.decorate = ({ irow }) => irow.after(g.note);
        }
        const swaps = () => groups.filter((g) => checked.has(g.id) && !g.done).flatMap((g) => g.replaces);

        const sync = () => {
          armed = false;
          importDisarm = null;
          applyBtn.classList.remove('is-armed');
          for (const g of groups) {
            if (g.note) g.note.textContent = `${g.done ? 'Replaced' : checked.has(g.id) ? 'Replaces' : 'Keeps'} your ${listWords(g.replaces)}`;
          }
          const picked = groups.filter((g) => checked.has(g.id));
          const count = picked.reduce((sum, g) => sum + g.entries.length, 0);
          title.textContent = `Import preview (${count && picked.every((g) => g.done) ? 'already applied' : 'not applied yet'})`;
          all.textContent = checked.size === groups.length ? 'Deselect all' : 'Select all';
          applyBtn.disabled = !count;
          applyBtn.textContent = count ? `Apply ${vfPlural(count, 'checked setting')}` : 'Select at least one section';
        };

        const listEl = renderChecklist(groups, checked, sync, 'ytc-imp');
        all.addEventListener('click', () => {
          const checkAll = checked.size !== groups.length;
          checked.clear();
          if (checkAll) for (const g of groups) checked.add(g.id);
          for (const cb of listEl.querySelectorAll('input[type="checkbox"]')) cb.checked = checkAll;
          sync();
        });

        applyBtn.addEventListener('click', () => {
          const lost = swaps();
          if (lost.length && !armed) {
            armed = true;
            applyBtn.classList.add('is-armed');
            applyBtn.textContent = `Click again to replace ${lost.length === 1 ? lost[0] : 'your data'}`;
            importDisarm = sync;
            return;
          }
          const picked = groups.filter((g) => checked.has(g.id));
          source.status.textContent = applyCheckedImport(parsed, picked);
          for (const g of picked) g.done = true;
          sync();
        });
        applyBtn.addEventListener('blur', () => { if (armed) sync(); });

        card.append(head, listEl);
        const { count, text } = skippedSummary(parsed);
        if (count) {
          const line = bkEl('p', 'ytc-bk-hint', `${text} will be skipped.`);
          if (parsed.skipped.length) {
            const item = bkEl('div', 'ytc-bk-item');
            const irow = bkEl('div', 'ytc-bk-irow');
            const det = bkEl('div', 'ytc-bk-det', parsed.skipped.join(', '));
            det.hidden = true;
            irow.append(line, bkArrow(det, 'Names of the skipped settings'));
            item.append(irow, det);
            card.append(item);
          } else card.append(line);
        }
        card.append(applyBtn);
        source.preview.append(card);
        sync();
      }

      renderPreview();
      source.focus();
      return;
    }

    // Backup home view: Export & Import sub-sections
    const bar = panelHeader('Backup', backToHub, 'Custom Collection');
    const desc = document.createElement('p');
    desc.className = 'ytc-desc';
    desc.textContent = 'Save your settings to a file, or restore them from one.';
    panel.append(bar, desc, document.createElement('hr'));
    panel.setAttribute('aria-label', 'Backup');

    const storedCount = Object.keys(JSON.parse(exportSettings()).settings || {}).length;
    const mkNav = (label, value, fn) => {
      const btn = settingRow(label, value, fn);
      const chev = document.createElement('span');
      chev.className = 'ytc-chevron';
      chev.setAttribute('aria-hidden', 'true');
      chev.textContent = '\u203a';
      btn.append(chev);
      return btn;
    };
    const expRow = mkNav('Export', storedCount ? vfPlural(storedCount, 'setting') : 'Defaults only', () => {
      panelState.sub = 'export';
      render();
    });
    const impRow = mkNav('Import', 'File or JSON', () => {
      panelState.sub = 'import';
      render();
    });
    panel.append(expRow, impRow);
    expRow.focus();
  }

  // ---------- shorts custom ----------

  // The round buttons this script adds to a Short's column: Info, Watch, Previous, Next and Video Filter's Filter
  const SHORTS_ACTION_CSS = `.ytc-shorts-action-wrap{display:flex;flex-direction:column;align-items:center;gap:4px;margin:2px 0}
.ytc-shorts-action-btn{width:44px;height:44px;border-radius:50%;border:0;background:rgba(255,255,255,.12);color:var(--yt-spec-text-primary,#f1f1f1);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;transition:background 140ms ease,color 140ms ease}
html:not([dark]) .ytc-shorts-action-btn{background:rgba(0,0,0,.06);color:#0f0f0f}
.ytc-shorts-action-btn:hover:not(:disabled){background:rgba(62,166,255,.22);color:#3ea6ff}
.ytc-shorts-action-btn[aria-pressed="true"]{background:rgba(62,166,255,.24);color:#3ea6ff}
html:not([dark]) .ytc-shorts-action-btn[aria-pressed="true"]{color:#065fd4;background:rgba(6,95,212,.12)}
.ytc-shorts-action-btn:disabled{opacity:.42;cursor:default}
.ytc-shorts-action-btn svg{width:20px;height:20px}
.ytc-shorts-action-lbl{font-size:11px;line-height:1.2;color:var(--yt-spec-text-primary,#f1f1f1);font-family:Roboto,Arial,sans-serif;text-align:center}
html:not([dark]) .ytc-shorts-action-lbl{color:#0f0f0f}
`;

  {
    const NS = 'ytc-shorts';
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const SHORTS = /^\/shorts\/([A-Za-z0-9_-]{6,})/;
    const SHORTS_ORIG_ATTR = 'data-ytc-shorts-href';
    const CYCLE_SPEEDS = [1, 1.25, 1.5, 2];

    const shortsEnabled = () => isTop && moduleOn('shorts');
    const redirectOn = () => shortsEnabled() && get('shortsToWatch', false) === true;
    const playerActive = () => shortsEnabled() && get('shortsToWatch', false) !== true;
    const sBool = (k, d) => get(k, d) === true;
    const sChoice = (k, d, list) => {
      const v = get(k, d);
      return list.some(([x]) => x === v) ? v : d;
    };

    const S_ICONS = {
      loop: [
        ['path', { d: 'M17 2l4 4-4 4', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }],
        ['path', { d: 'M3 11V9a4 4 0 0 1 4-4h14', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round' }],
        ['path', { d: 'M7 22l-4-4 4-4', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }],
        ['path', { d: 'M21 13v2a4 4 0 0 1-4 4H3', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round' }],
      ],
      watch: [
        ['rect', { x: '3', y: '5', width: '18', height: '14', rx: '2.5', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.9' }],
        ['path', { d: 'M10 9.2l5 2.8-5 2.8z', fill: 'currentColor' }],
      ],
      desc: [
        ['circle', { cx: '12', cy: '12', r: '9', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.9' }],
        ['path', { d: 'M12 10.5v5.5M12 7.5h.01', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round' }],
      ],
      play: [['path', { d: 'M7 5.5l11 6.5-11 6.5z', fill: 'currentColor' }]],
      pause: [
        ['rect', { x: '6', y: '5', width: '4', height: '14', rx: '1', fill: 'currentColor' }],
        ['rect', { x: '14', y: '5', width: '4', height: '14', rx: '1', fill: 'currentColor' }],
      ],
      up: [['path', { d: 'M12 19V5M6 11l6-6 6 6', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }]],
      down: [['path', { d: 'M12 5v14M6 13l6 6 6-6', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }]],
    };

    function sSvg(paths) {
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      for (const [tag, attrs] of paths) {
        const node = document.createElementNS(SVG_NS, tag);
        for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
        svg.append(node);
      }
      return svg;
    }

    function fmtTime(sec) {
      if (!Number.isFinite(sec) || sec < 0) return '--:--';
      const s = Math.floor(sec);
      const m = Math.floor(s / 60);
      const r = s % 60;
      return `${m}:${r < 10 ? '0' : ''}${r}`;
    }

    function shortIdFromPath(pathname = location.pathname) {
      const m = SHORTS.exec(pathname);
      return m ? m[1] : null;
    }

    function toWatchUrl(raw) {
      let url;
      try { url = new URL(raw, location.origin); } catch { return null; }
      if (url.origin !== location.origin) return null;
      const match = SHORTS.exec(url.pathname);
      if (!match) return null;
      const next = new URL(`/watch?v=${match[1]}`, location.origin);
      const time = url.searchParams.get('t');
      if (time) next.searchParams.set('t', time);
      return next;
    }

    function rewriteLinks(root = document) {
      if (!redirectOn() || !root || typeof root.querySelectorAll !== 'function') return;
      const links = root.matches && root.matches('a[href*="/shorts/"]')
        ? [root, ...root.querySelectorAll('a[href*="/shorts/"]')]
        : root.querySelectorAll('a[href*="/shorts/"]');
      for (const link of links) {
        const orig = link.getAttribute('href') || '';
        const next = toWatchUrl(orig);
        if (next) {
          if (!link.hasAttribute(SHORTS_ORIG_ATTR)) link.setAttribute(SHORTS_ORIG_ATTR, orig);
          link.setAttribute('href', next.pathname + next.search);
        }
      }
    }

    function restoreLinks() {
      for (const link of document.querySelectorAll(`a[${SHORTS_ORIG_ATTR}]`)) {
        const orig = link.getAttribute(SHORTS_ORIG_ATTR);
        if (orig) link.setAttribute('href', orig);
        link.removeAttribute(SHORTS_ORIG_ATTR);
      }
    }

    function rewritePage() {
      if (!redirectOn()) return false;
      const match = SHORTS.exec(location.pathname);
      if (!match) return false;
      const url = toWatchUrl(location.pathname + location.search);
      if (!url) return false;
      location.replace(url.toString());
      return true;
    }

    const SHORTS_CSS = `
/* YouTube sizes the description panel as if it had the comments header above it, which leaves an empty strip at the bottom of the panel frame */
html.${NS}-player-on ytd-shorts #anchored-panel>ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-structured-description"]{height:100%!important}
html.${NS}-no-ambient #cinematics,
html.${NS}-no-ambient #cinematics-container,
html.${NS}-no-ambient .ytp-cinematics-container,
html.${NS}-no-ambient ytd-shorts canvas.ytp-cinematics-canvas{display:none!important}
html.${NS}-hide-meta ytd-reel-video-renderer[is-active] ytd-reel-player-overlay-renderer #overlay,
html.${NS}-hide-meta ytd-reel-video-renderer[is-active] .metadata-container,
html.${NS}-hide-meta ytd-reel-video-renderer[is-active] .ytReelMetapanelViewModelHost,
html.${NS}-hide-meta ytd-reel-video-renderer[is-active] yt-reel-metapanel-view-model,
html.${NS}-hide-meta ytd-reel-video-renderer[is-active] ytd-reel-player-header-renderer,
html.${NS}-hide-meta ytd-reel-video-renderer[is-active] [data-shorts-meta],
html.${NS}-hide-meta [data-${NS}-active-reel] .ytReelMetapanelViewModelHost,
html.${NS}-hide-meta [data-${NS}-active-reel] yt-reel-metapanel-view-model{display:none!important}
html.${NS}-watch-bar-on:not(.${NS}-hide-meta) ytd-reel-video-renderer[is-active] ytd-reel-player-overlay-renderer #overlay,
html.${NS}-watch-bar-on:not(.${NS}-hide-meta) ytd-reel-video-renderer[is-active] .metadata-container,
html.${NS}-watch-bar-on:not(.${NS}-hide-meta) ytd-reel-video-renderer[is-active] .ytReelMetapanelViewModelHost,
html.${NS}-watch-bar-on:not(.${NS}-hide-meta) ytd-reel-video-renderer[is-active] yt-reel-metapanel-view-model,
html.${NS}-watch-bar-on:not(.${NS}-hide-meta) ytd-reel-video-renderer[is-active] [data-shorts-meta],
html.${NS}-watch-bar-on:not(.${NS}-hide-meta) [data-${NS}-active-reel] .ytReelPlayerOverlayViewModelMetadataContainer,
html.${NS}-watch-bar-on:not(.${NS}-hide-meta) [data-${NS}-active-reel] .ytReelMetapanelViewModelHost,
html.${NS}-watch-bar-on:not(.${NS}-hide-meta) [data-${NS}-active-reel] yt-reel-metapanel-view-model{margin-bottom:58px!important;padding-bottom:8px!important}
html.${NS}-hide-native-progress ytd-reel-video-renderer[is-active] #scrubber,
html.${NS}-hide-native-progress ytd-reel-video-renderer[is-active] ytd-scrubber,
html.${NS}-hide-native-progress ytd-reel-video-renderer[is-active] ytd-reel-player-overlay-renderer #progress-bar,
html.${NS}-hide-native-progress ytd-reel-video-renderer[is-active] desktop-shorts-player-controls,
html.${NS}-hide-native-progress ytd-reel-video-renderer[is-active] desktop-shorts-player-controls #progress-bar,
html.${NS}-hide-native-progress ytd-reel-video-renderer[is-active] #progress-bar-line,
html.${NS}-hide-native-progress ytd-reel-video-renderer[is-active] yt-player-progress-bar,
html.${NS}-hide-native-progress ytd-reel-video-renderer[is-active] .ytPlayerProgressBarHost,
html.${NS}-hide-native-progress ytd-reel-video-renderer[is-active] .ytProgressBarLineHost,
html.${NS}-hide-native-progress ytd-reel-video-renderer[is-active] .ytProgressBarLineProgressBarLine,
html.${NS}-hide-native-progress ytd-reel-video-renderer[is-active] .ytProgressBarLineProgressBarPlayed,
html.${NS}-hide-native-progress ytd-reel-video-renderer[is-active] .ytProgressBarLineProgressBarHover,
html.${NS}-hide-native-progress ytd-reel-video-renderer[is-active] .ytp-tooltip,
html.${NS}-hide-native-progress ytd-reel-video-renderer[is-active] [data-native-progress],
html.${NS}-hide-native-progress [data-${NS}-active-reel] #scrubber,
html.${NS}-hide-native-progress [data-${NS}-active-reel] desktop-shorts-player-controls,
html.${NS}-hide-native-progress [data-${NS}-active-reel] yt-player-progress-bar,
html.${NS}-hide-native-progress [data-${NS}-active-reel] .ytPlayerProgressBarHost,
html.${NS}-hide-native-progress [data-${NS}-active-reel] .ytProgressBarLineHost,
html.${NS}-hide-native-progress [data-${NS}-active-reel] .ytp-tooltip{display:none!important}
html.${NS}-nav-beside #navigation-button-up,
html.${NS}-nav-beside #navigation-button-down{display:none!important}
html.${NS}-nav-beside ytd-reel-video-renderer[is-active] #actions,
html.${NS}-nav-beside [data-${NS}-active-reel] #actions,
html.${NS}-nav-beside [data-${NS}-active-reel] reel-action-bar-view-model{gap:2px!important;max-height:100%!important;overflow-y:auto!important;scrollbar-width:none!important;justify-content:safe flex-end!important;padding-top:4px!important;box-sizing:border-box!important}
html.${NS}-nav-beside ytd-reel-video-renderer[is-active] #actions::-webkit-scrollbar,
html.${NS}-nav-beside [data-${NS}-active-reel] #actions::-webkit-scrollbar,
html.${NS}-nav-beside [data-${NS}-active-reel] reel-action-bar-view-model::-webkit-scrollbar{display:none}
html.${NS}-nav-beside ytd-reel-video-renderer[is-active] #actions,
html.${NS}-nav-beside [data-${NS}-active-reel] #actions,
html.${NS}-nav-beside [data-${NS}-active-reel] reel-action-bar-view-model{padding-left:6px!important;padding-right:6px!important;margin-left:-6px!important;margin-right:-6px!important}
html.${NS}-nav-beside .${NS}-action-wrap{gap:2px;margin:1px 0;flex-shrink:0}
html.${NS}-nav-beside .${NS}-action-btn{width:40px;height:40px}
.${NS}-pill{position:absolute;z-index:30;display:inline-flex;align-items:center;border-radius:8px;background:rgba(15,15,15,.78);color:#f1f1f1;font-family:Roboto,Arial,sans-serif;font-size:12px;line-height:1;box-shadow:0 2px 10px rgba(0,0,0,.35);pointer-events:auto;backdrop-filter:blur(4px)}
.${NS}-pill.pos-top-right{top:64px;right:12px}
.${NS}-pill.pos-top-left{top:64px;left:12px}
.${NS}-pill.pos-top-center{top:64px;left:50%;transform:translateX(-50%)}
.${NS}-pill.pos-bottom-right{bottom:108px;right:12px}
.${NS}-pill.pos-bottom-left{bottom:108px;left:12px}
.${NS}-pill.pos-bottom-center{bottom:108px;left:50%;transform:translateX(-50%)}
html.${NS}-hide-meta .${NS}-pill.pos-bottom-right,
html.${NS}-hide-meta .${NS}-pill.pos-bottom-left,
html.${NS}-hide-meta .${NS}-pill.pos-bottom-center{bottom:18px}
.${NS}-pill-seg{display:inline-flex;align-items:center;justify-content:center;height:28px;border:0;background:transparent;color:#f1f1f1;font:inherit;padding:0;margin:0;position:relative}
.${NS}-pill-seg+.${NS}-pill-seg{border-left:1px solid rgba(255,255,255,.18)}
.${NS}-time{width:92px;font-variant-numeric:tabular-nums;font-family:Roboto,Arial,sans-serif;font-size:12px;pointer-events:none;user-select:none}
.${NS}-speed-btn{width:52px;cursor:pointer;font-weight:600;font-variant-numeric:tabular-nums}
.${NS}-speed-btn::before{content:'';position:absolute;left:-4px;right:-4px;top:-8px;bottom:-8px}
.${NS}-speed-btn.is-active{color:#3ea6ff}
.${NS}-loop-btn{width:34px;cursor:pointer}
.${NS}-loop-btn::before{content:'';position:absolute;left:-5px;right:-5px;top:-8px;bottom:-8px}
.${NS}-loop-btn svg{width:15px;height:15px}
.${NS}-loop-btn[aria-pressed="true"]{color:#3ea6ff}
.${NS}-speed-btn:focus-visible,.${NS}-loop-btn:focus-visible,.${NS}-watch-btn:focus-visible,.${NS}-desc-btn:focus-visible,.${NS}-nav-btn:focus-visible,.${NS}-wb-play:focus-visible,.${NS}-progress-wrap:focus-visible,.${NS}-wb-scrub:focus-visible{outline:2px solid #3ea6ff;outline-offset:1px;box-shadow:0 0 0 3px rgba(0,0,0,.65);border-radius:6px}
.${NS}-progress-wrap{position:absolute;left:0;right:0;z-index:30;height:14px;display:flex;align-items:center;cursor:pointer;touch-action:none;box-sizing:border-box}
.${NS}-progress-wrap.pos-top{top:0;padding:0 6px}
.${NS}-progress-wrap.pos-below{bottom:0;padding:0 6px;background:linear-gradient(transparent,rgba(0,0,0,.48))}
.${NS}-progress-track{width:100%;height:4px;background:rgba(255,255,255,.28);border-radius:2px;overflow:hidden;position:relative}
.${NS}-progress-fill{height:100%;width:0%;background:#ff0033;pointer-events:none}
.${NS}-watch-bar{position:absolute;left:0;right:0;bottom:0;z-index:32;display:flex;flex-direction:column;background:linear-gradient(transparent,rgba(15,15,15,.88) 28%);padding:4px 10px 6px;box-sizing:border-box;font-family:Roboto,Arial,sans-serif;color:#f1f1f1}
.${NS}-wb-scrub{width:100%;height:14px;display:flex;align-items:center;cursor:pointer;touch-action:none}
.${NS}-wb-row{display:flex;align-items:center;gap:8px;min-height:32px}
.${NS}-wb-play{width:32px;height:32px;border:0;background:transparent;color:#f1f1f1;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0}
.${NS}-wb-play svg{width:20px;height:20px}
.${NS}-watch-bar .${NS}-time,.${NS}-watch-bar .${NS}-speed-btn{font-size:13px}
.${NS}-wb-spacer{flex:1 1 auto}
.${NS}-hud{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:35;padding:8px 14px;border-radius:10px;background:rgba(15,15,15,.82);color:#f1f1f1;font:600 14px/1.2 Roboto,Arial,sans-serif;font-variant-numeric:tabular-nums;pointer-events:none;opacity:1;transition:opacity 140ms ease,transform 140ms ease}
.${NS}-hud.is-hiding{opacity:0;transition-duration:90ms}
@media (prefers-reduced-motion:reduce){.${NS}-hud{transition:none!important}}
${SHORTS_ACTION_CSS}.${NS}-watch-fallback{position:absolute;top:64px;right:12px;z-index:31;padding:6px 8px;border-radius:12px;background:rgba(15,15,15,.78);backdrop-filter:blur(4px);box-shadow:0 2px 10px rgba(0,0,0,.35)}
.${NS}-watch-fallback .${NS}-action-btn,html:not([dark]) .${NS}-watch-fallback .${NS}-action-btn{background:rgba(255,255,255,.16);color:#f1f1f1}
.${NS}-watch-fallback .${NS}-action-lbl,html:not([dark]) .${NS}-watch-fallback .${NS}-action-lbl{color:#f1f1f1}
.${NS}-nav-group{display:flex;flex-direction:column;align-items:center;gap:3px;padding-bottom:4px;margin-bottom:2px;flex-shrink:0;border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(255,255,255,.16))}
.${NS}-nav-group .${NS}-nav-btn{width:34px;height:34px}
`;

    function ensureShortsStyle() {
      if (document.getElementById(`${NS}-style`)) return;
      const st = document.createElement('style');
      st.id = `${NS}-style`;
      st.textContent = SHORTS_CSS;
      document.head.append(st);
    }

    let attachedVideo = null;
    let attachedReel = null;
    let attachedShortId = null;
    let videoLoopObserver = null;
    let commentLabelObserver = null;
    let settingLoopInternally = false;
    let settingRateInternally = false;
    let lastAdvanceAt = 0;
    let advanceCountdownTimer = 0;
    let advanceRemaining = 0;
    let hudTimer = 0;
    let hudFadeTimer = 0;
    let layoutAppliedSession = false;
    let lastAppliedLayoutPreset = null;
    let manualPanelState = null;
    let actionsRetryTimer = 0;
    let transitionSyncTimer = 0;
    let syncingPanelVisibility = false;
    let stoppedAtEndUntil = 0;
    let stoppedAtEndShortId = null;
    let preservePanelMode = null;
    let preservePanelUntil = 0;
    let preservePanelTimer = 0;

    const isOnShorts = () => Boolean(shortIdFromPath(location.pathname));
    const getActiveReel = () => {
      const explicit = document.querySelector('ytd-reel-video-renderer[is-active]');
      if (explicit) return explicit;
      const vid = document.querySelector('#shorts-player video, ytd-shorts video');
      const fromVid = vid?.closest?.('ytd-reel-video-renderer, .reel-video-in-sequence-new, .reel-video-in-sequence');
      if (fromVid) return fromVid;
      return document.querySelector('ytd-reel-video-renderer#reel-video-renderer, ytd-reel-video-renderer, .reel-video-in-sequence-new, #shorts-player') || null;
    };
    const getActiveVideo = (reel = getActiveReel()) => (reel && reel.querySelector('video')) || document.querySelector('#shorts-player video') || document.querySelector('ytd-shorts video') || null;
    const getOverlayHost = (reel = getActiveReel()) => (reel && (reel.querySelector('#player-container') || reel.querySelector('.html5-video-player') || reel.querySelector('#shorts-player') || reel)) || null;
    const getActionsContainer = (reel = getActiveReel()) =>
      (reel && (reel.querySelector('#actions') || reel.querySelector('ytd-reel-player-overlay-renderer #actions') || reel.querySelector('reel-action-bar-view-model') || reel.querySelector('.ytReelPlayerOverlayViewModelActionsContainer'))) ||
      (!reel?.matches?.('ytd-reel-video-renderer') ? document.querySelector('ytd-shorts reel-action-bar-view-model') : null) ||
      null;

    shortsActionBar = () => getActionsContainer();
    // Auto-advance waits while the Video Filter popover is open
    const filterOpen = () => Boolean(document.getElementById('ytc-vf-popover'));

    function isAdShowing(reel = getActiveReel()) {
      if (!isOnShorts()) return true;
      const p = document.querySelector('#shorts-player, .html5-video-player');
      if (p && p.classList.contains('ad-showing')) return true;
      if (reel && (reel.classList.contains('ad-showing') || reel.hasAttribute('is-ad') || reel.querySelector('ytd-ad-slot-renderer, .ad-showing'))) return true;
      return false;
    }

    const COMMENTS_PANEL = 'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-comments-section"], [data-comments-panel]';
    const DESC_PANEL = 'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-structured-description"], [data-desc-panel]';
    // After a watch page, ytd-watch-flexy keeps its own hidden comments and description panels in the
    // page, ahead of the Short's ones; only a panel outside it belongs to the Short
    const shortsPanel = (sel) => [...document.querySelectorAll(sel)].find((el) => !el.closest('ytd-watch-flexy')) || null;
    // YouTube's own panels are judged only by YouTube's visibility attribute, so a stale data-open never counts
    const panelOpen = (el) => Boolean(el) && (el.matches('ytd-engagement-panel-section-list-renderer')
      ? el.getAttribute('visibility') === 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED'
      : el.getAttribute('data-open') === 'true');

    function isCommentsOpen() {
      return panelOpen(shortsPanel(COMMENTS_PANEL));
    }

    function isDescOpen() {
      return panelOpen(shortsPanel(DESC_PANEL));
    }

    function currentPanelState() {
      if (isCommentsOpen()) return 'comments';
      if (isDescOpen()) return 'description';
      return 'none';
    }

    function clearPanelPreserve() {
      preservePanelMode = null;
      preservePanelUntil = 0;
      if (preservePanelTimer) { clearTimeout(preservePanelTimer); preservePanelTimer = 0; }
    }

    function schedulePreserveRestore(delay = 140) {
      if (preservePanelTimer) clearTimeout(preservePanelTimer);
      preservePanelTimer = setTimeout(() => {
        preservePanelTimer = 0;
        if (!playerActive() || !isOnShorts() || !preservePanelMode || Date.now() > preservePanelUntil) return;
        const want = preservePanelMode;
        if (currentPanelState() !== want) {
          manualPanelState = want;
          applyPanelVisibility(want);
          syncDescBtnPressed();
        }
      }, delay);
    }

    function armPanelPreserve(mode) {
      if (mode !== 'description' && mode !== 'none') return;
      preservePanelMode = mode;
      preservePanelUntil = Date.now() + 2000;
      schedulePreserveRestore(150);
    }

    function isModalOpen() {
      return Boolean(document.getElementById('ytc-backdrop') || document.querySelector('tp-yt-paper-dialog[opened], [role="dialog"][aria-modal="true"]'));
    }

    function isEditableTarget(el) {
      let cur = el;
      while (cur) {
        if (cur instanceof Element) {
          const tag = cur.tagName;
          if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
          if (cur.isContentEditable || cur.getAttribute('contenteditable') === 'true') return true;
        }
        if (cur && cur.shadowRoot && cur.shadowRoot.activeElement) { cur = cur.shadowRoot.activeElement; continue; }
        cur = cur instanceof Element ? cur.parentElement : null;
      }
      return false;
    }

    function showHud(text, persistMs = 700) {
      const host = getOverlayHost();
      if (!host) return;
      if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
      let hud = host.querySelector(`[data-${NS}-hud]`);
      if (!hud) {
        hud = document.createElement('div');
        hud.setAttribute(`data-${NS}-hud`, '');
        hud.className = `${NS}-hud`;
        hud.setAttribute('role', 'status');
        hud.setAttribute('aria-live', 'polite');
        host.append(hud);
      }
      clearTimeout(hudTimer);
      clearTimeout(hudFadeTimer);
      hud.classList.remove('is-hiding');
      hud.textContent = text;
      if (persistMs > 0) {
        hudTimer = setTimeout(() => {
          if (!hud.isConnected) return;
          hud.classList.add('is-hiding');
          hudFadeTimer = setTimeout(() => hud.remove(), 110);
        }, persistMs);
      }
    }

    function clearHud() {
      clearTimeout(hudTimer); clearTimeout(hudFadeTimer); hudTimer = 0; hudFadeTimer = 0;
      for (const el of document.querySelectorAll(`[data-${NS}-hud]`)) el.remove();
    }

    function cancelAdvanceCountdown() {
      if (advanceCountdownTimer) { clearInterval(advanceCountdownTimer); advanceCountdownTimer = 0; }
      if (advanceRemaining > 0) { advanceRemaining = 0; clearHud(); }
    }

    function isNavBtnDisabled(containerSel) {
      const wrap = document.querySelector(containerSel);
      if (!wrap || wrap.hasAttribute('hidden')) return true;
      const btn = wrap.querySelector('button') || wrap;
      return Boolean(btn.disabled || btn.getAttribute('aria-disabled') === 'true');
    }

    function triggerNextShort() {
      const btn = document.querySelector('#navigation-button-down button, ytd-shorts-navigation-button[direction="down"] button, #navigation-button-down [aria-label*="Next" i]');
      if (btn && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true' && typeof btn.click === 'function') { btn.click(); return; }
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40, bubbles: true }));
    }

    function triggerPrevShort() {
      const btn = document.querySelector('#navigation-button-up button, ytd-shorts-navigation-button[direction="up"] button, #navigation-button-up [aria-label*="Previous" i]');
      if (btn && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true' && typeof btn.click === 'function') { btn.click(); return; }
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38, bubbles: true }));
    }

    function updateLoopButtons() {
      const on = sBool('shortsLoop', true);
      for (const btn of document.querySelectorAll(`[data-${NS}-loop-btn]`)) {
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        btn.title = on ? 'Loop on' : 'Loop off';
      }
    }

    function updateSpeedButtons() {
      const sp = sChoice('shortsSpeed', 1, SHORTS_SPEEDS);
      for (const btn of document.querySelectorAll(`[data-${NS}-speed-btn]`)) {
        btn.textContent = `${sp}x`;
        btn.classList.toggle('is-active', sp !== 1);
      }
    }

    function updateTimeAndProgress(video = attachedVideo) {
      if (!video) return;
      const hasDur = Number.isFinite(video.duration) && video.duration > 0;
      const txt = hasDur ? `${fmtTime(video.currentTime)} / ${fmtTime(video.duration)}` : '0:00 / --:--';
      for (const el of document.querySelectorAll(`[data-${NS}-time]`)) el.textContent = txt;
      const pct = hasDur ? Math.max(0, Math.min(100, (video.currentTime / video.duration) * 100)) : 0;
      for (const fill of document.querySelectorAll(`[data-${NS}-progress-fill]`)) fill.style.width = `${pct}%`;
      const playState = video.paused ? 'play' : 'pause';
      for (const btn of document.querySelectorAll(`[data-${NS}-wb-play]`)) {
        if (btn.dataset.ytcPlayState !== playState) {
          btn.dataset.ytcPlayState = playState;
          btn.textContent = '';
          btn.append(sSvg(video.paused ? S_ICONS.play : S_ICONS.pause));
          btn.setAttribute('aria-label', video.paused ? 'Play' : 'Pause');
        }
      }
    }

    function applyLoopState(video = attachedVideo) {
      if (!video || !playerActive() || isAdShowing()) return;
      const wantLoop = sBool('shortsLoop', true);
      settingLoopInternally = true;
      try { video.loop = wantLoop; } finally { settingLoopInternally = false; }
      if (wantLoop) cancelAdvanceCountdown();
      updateLoopButtons();
    }

    function applySpeedState(video = attachedVideo) {
      if (!video || !playerActive() || isAdShowing()) return;
      const wantSpeed = sChoice('shortsSpeed', 1, SHORTS_SPEEDS);
      if (video.playbackRate !== wantSpeed) {
        settingRateInternally = true;
        try { video.playbackRate = wantSpeed; } finally { settingRateInternally = false; }
      }
      updateSpeedButtons();
    }

    function toggleLoopFromUi() {
      const next = !sBool('shortsLoop', true);
      put('shortsLoop', next);
      applyLoopState();
      showHud(next ? 'Loop on' : (sBool('shortsAutoAdvance', false) ? 'Loop off, next Short plays' : 'Loop off, stops at the end'), 900);
      if (document.getElementById('ytc-panel')) render();
    }

    function cycleSpeedFromUi(backward = false) {
      const cur = sChoice('shortsSpeed', 1, SHORTS_SPEEDS);
      const full = SHORTS_SPEEDS.map(([v]) => v);
      const next = backward
        ? full[full.indexOf(cur) > 0 ? full.indexOf(cur) - 1 : full.length - 1]
        : CYCLE_SPEEDS[(CYCLE_SPEEDS.indexOf(cur) + 1) % CYCLE_SPEEDS.length];
      put('shortsSpeed', next);
      applySpeedState();
      showHud(`${next}x`, 700);
      if (document.getElementById('ytc-panel')) render();
    }

    function stepSpeed(delta) {
      const full = SHORTS_SPEEDS.map(([v]) => v);
      const idx = Math.max(0, full.indexOf(sChoice('shortsSpeed', 1, SHORTS_SPEEDS)));
      const next = full[Math.max(0, Math.min(full.length - 1, idx + delta))];
      put('shortsSpeed', next);
      applySpeedState();
      showHud(`${next}x`, 700);
      if (document.getElementById('ytc-panel')) render();
    }

    function makeScrubber(cls) {
      const wrap = document.createElement('div');
      wrap.className = cls;
      wrap.setAttribute(`data-${NS}-progress`, '');
      wrap.setAttribute('role', 'slider');
      wrap.setAttribute('aria-label', 'Seek');
      wrap.setAttribute('aria-valuemin', '0');
      wrap.setAttribute('aria-valuemax', '100');
      wrap.tabIndex = 0;
      const track = document.createElement('div');
      track.className = `${NS}-progress-track`;
      const fill = document.createElement('div');
      fill.className = `${NS}-progress-fill`;
      fill.setAttribute(`data-${NS}-progress-fill`, '');
      track.append(fill);
      wrap.append(track);
      let dragging = false;
      const seekAt = (clientX) => {
        const v = attachedVideo;
        if (!v || !Number.isFinite(v.duration) || v.duration <= 0) return;
        const rect = track.getBoundingClientRect();
        if (rect.width <= 0) return;
        cancelAdvanceCountdown();
        stoppedAtEndUntil = 0;
        const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
        v.currentTime = ratio * v.duration;
        wrap.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
        updateTimeAndProgress(v);
      };
      wrap.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        dragging = true;
        try { wrap.setPointerCapture?.(e.pointerId); } catch {}
        seekAt(e.clientX);
      });
      wrap.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        e.stopPropagation();
        seekAt(e.clientX);
      });
      const stopDrag = (e) => {
        if (!dragging) return;
        dragging = false;
        try { wrap.releasePointerCapture?.(e.pointerId); } catch {}
      };
      wrap.addEventListener('pointerup', stopDrag);
      wrap.addEventListener('pointercancel', stopDrag);
      return wrap;
    }

    function buildSpeedButton() {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `${NS}-pill-seg ${NS}-speed-btn`;
      btn.setAttribute(`data-${NS}-speed-btn`, '');
      btn.setAttribute('aria-label', 'Playback speed');
      btn.addEventListener('click', (e) => { e.stopPropagation(); cycleSpeedFromUi(e.shiftKey); });
      return btn;
    }

    function buildLoopButton() {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `${NS}-pill-seg ${NS}-loop-btn`;
      btn.setAttribute(`data-${NS}-loop-btn`, '');
      btn.setAttribute('aria-label', 'Loop');
      btn.setAttribute('aria-pressed', sBool('shortsLoop', true) ? 'true' : 'false');
      btn.append(sSvg(S_ICONS.loop));
      btn.addEventListener('click', (e) => { e.stopPropagation(); toggleLoopFromUi(); });
      return btn;
    }

    function buildTimeSpan() {
      const span = document.createElement('span');
      span.className = `${NS}-pill-seg ${NS}-time`;
      span.setAttribute(`data-${NS}-time`, '');
      span.textContent = '0:00 / --:--';
      return span;
    }

    function disconnectCommentLabelObserver() {
      if (commentLabelObserver) { commentLabelObserver.disconnect(); commentLabelObserver = null; }
    }

    function restoreCommentLabels() {
      disconnectCommentLabelObserver();
      for (const el of document.querySelectorAll(`[data-${NS}-orig-comment]`)) {
        el.textContent = el.getAttribute(`data-${NS}-orig-comment`) || '';
        el.removeAttribute(`data-${NS}-orig-comment`);
      }
    }

    function applyCommentLabel(reel = attachedReel || getActiveReel()) {
      if (!playerActive() || !isOnShorts() || isAdShowing(reel) || !sBool('shortsCommentLabel', false) || !reel) return;
      const labelEl = findCommentLabelEl(reel);
      if (!labelEl) return;
      const cur = labelEl.textContent || '';
      if (cur === 'Comment') return;
      labelEl.setAttribute(`data-${NS}-orig-comment`, cur);
      labelEl.textContent = 'Comment';
      commentLabelObserver?.takeRecords();
    }

    function observeCommentLabel(reel = attachedReel || getActiveReel()) {
      disconnectCommentLabelObserver();
      if (!playerActive() || !isOnShorts() || isAdShowing(reel) || !sBool('shortsCommentLabel', false) || !reel) return;
      const actions = getActionsContainer(reel);
      const wrap = findCommentsWrapper(reel);
      const target = actions && (!wrap || actions.contains(wrap)) ? actions : (wrap || actions);
      if (!target) return;
      commentLabelObserver = new MutationObserver(() => {
        applyCommentLabel(reel);
      });
      commentLabelObserver.observe(target, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['aria-label'] });
    }

    function removeOverlays() {
      if (actionsRetryTimer) { clearTimeout(actionsRetryTimer); actionsRetryTimer = 0; }
      for (const sel of [
        `[data-${NS}-pill]`,
        `[data-${NS}-progress]`,
        `[data-${NS}-watch-bar]`,
        `[data-${NS}-watch-btn]`,
        `[data-${NS}-desc-btn]`,
        `[data-${NS}-nav-beside]`,
      ]) {
        for (const el of document.querySelectorAll(sel)) el.remove();
      }
      restoreCommentLabels();
    }

    // YouTube opens its own description panel when the Short's title is clicked
    function findDescTrigger(reel = getActiveReel()) {
      return (reel || document).querySelector('yt-shorts-video-title-view-model') ||
        document.querySelector('ytd-shorts yt-shorts-video-title-view-model');
    }

    function findCommentsTrigger(reel = getActiveReel()) {
      const scope = reel || document;
      return scope.querySelector('#comments-button button') ||
        scope.querySelector('reel-action-bar-view-model button[aria-label*="comment" i], reel-action-bar-view-model button[aria-label*="komentar" i]') ||
        (!reel?.matches?.('ytd-reel-video-renderer') ? document.querySelector('ytd-shorts reel-action-bar-view-model button[aria-label*="comment" i], ytd-shorts reel-action-bar-view-model button[aria-label*="komentar" i]') : null) ||
        null;
    }

    function findCommentsWrapper(reel = getActiveReel()) {
      const scope = reel || document;
      const legacy = scope.querySelector('#comments-button');
      if (legacy) return legacy;
      const trig = findCommentsTrigger(reel);
      return trig?.closest('button-view-model, ytd-button-renderer, #comments-button, label') || trig?.parentElement || null;
    }

    function findCommentLabelEl(reel = getActiveReel()) {
      const wrap = findCommentsWrapper(reel);
      if (!wrap) return null;
      return (
        wrap.querySelector('[data-comment-count]') ||
        wrap.querySelector('.ytSpecButtonShapeWithLabelLabel span[role="text"], .ytSpecButtonShapeWithLabelLabel .yt-core-attributed-string') ||
        wrap.querySelector('.yt-spec-button-shape-with-label__label span[role="text"], .yt-spec-button-shape-with-label__label .yt-core-attributed-string') ||
        wrap.querySelector('.ytSpecButtonShapeWithLabelLabel, .yt-spec-button-shape-with-label__label') ||
        null
      );
    }

    function syncDescBtnPressed() {
      const active = manualPanelState === 'description' && !isCommentsOpen();
      for (const b of document.querySelectorAll(`[data-${NS}-desc-btn] button`)) {
        b.setAttribute('aria-pressed', active ? 'true' : 'false');
      }
    }

    function applyPanelVisibility(mode) {
      if (syncingPanelVisibility) return;
      syncingPanelVisibility = true;
      try {
        const commentsPanel = shortsPanel(COMMENTS_PANEL);
        const descPanel = shortsPanel(DESC_PANEL);
        const setOpen = (el, open, triggerFn) => {
          if (!el) return;
          const isOpen = panelOpen(el);
          if (open && !isOpen && triggerFn) {
            const trig = triggerFn();
            if (trig && !trig.disabled && trig.getAttribute('aria-disabled') !== 'true') trig.click();
          } else if (!open && isOpen) {
            // Comments keep their X in #visibility-button; the Shorts description keeps it in its title header
            const closeBtn = el.querySelector('#visibility-button button, yt-video-title-header-view-model button-view-model button, [data-close-comments]');
            if (closeBtn && !closeBtn.disabled) closeBtn.click();
          }
          el.setAttribute('visibility', open ? 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED' : 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
          el.setAttribute('data-open', open ? 'true' : 'false');
        };
        if (mode === 'none') { setOpen(commentsPanel, false); setOpen(descPanel, false); }
        else if (mode === 'comments') { setOpen(commentsPanel, true, () => findCommentsTrigger()); setOpen(descPanel, false); }
        else if (mode === 'description') { setOpen(commentsPanel, false); setOpen(descPanel, true, () => findDescTrigger()); }
      } finally {
        syncingPanelVisibility = false;
      }
    }

    function syncOverlays() {
      removeOverlays();
      if (!playerActive() || !isOnShorts() || isAdShowing()) return;
      const reel = getActiveReel();
      const host = getOverlayHost(reel);
      if (!host) return;
      if (getComputedStyle(host).position === 'static') host.style.position = 'relative';

      const styleMode = sChoice('shortsControlsStyle', 'floating', SHORTS_CONTROLS_STYLES);
      const progPos = sChoice('shortsProgressPos', 'bottom', SHORTS_PROGRESS_POS);
      const showTime = sBool('shortsTimestamp', true);
      const showSpeed = sBool('shortsSpeedBadge', true);
      const showLoop = sBool('shortsLoopBtn', true);

      if (styleMode === 'watch-bar') {
        const bar = document.createElement('div');
        bar.className = `${NS}-watch-bar`;
        bar.setAttribute(`data-${NS}-watch-bar`, '');
        const scrub = makeScrubber(`${NS}-wb-scrub`);
        const row = document.createElement('div');
        row.className = `${NS}-wb-row`;
        const playBtn = document.createElement('button');
        playBtn.type = 'button';
        playBtn.className = `${NS}-wb-play`;
        playBtn.setAttribute(`data-${NS}-wb-play`, '');
        playBtn.setAttribute('aria-label', attachedVideo && !attachedVideo.paused ? 'Pause' : 'Play');
        playBtn.append(sSvg(attachedVideo && !attachedVideo.paused ? S_ICONS.pause : S_ICONS.play));
        playBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (!attachedVideo) return;
          cancelAdvanceCountdown();
          stoppedAtEndUntil = 0;
          if (attachedVideo.paused) attachedVideo.play?.().catch(() => {});
          else attachedVideo.pause?.();
          updateTimeAndProgress();
        });
        row.append(playBtn);
        if (showTime) row.append(buildTimeSpan());
        const spacer = document.createElement('span');
        spacer.className = `${NS}-wb-spacer`;
        row.append(spacer);
        if (showSpeed) row.append(buildSpeedButton());
        if (showLoop) row.append(buildLoopButton());
        bar.append(scrub, row);
        host.append(bar);
      } else {
        if (showTime || showSpeed || showLoop) {
          const pill = document.createElement('div');
          pill.className = `${NS}-pill pos-${sChoice('shortsOverlayPos', 'top-right', SHORTS_OVERLAY_POS)}`;
          pill.setAttribute(`data-${NS}-pill`, '');
          if (showTime) pill.append(buildTimeSpan());
          if (showSpeed) pill.append(buildSpeedButton());
          if (showLoop) pill.append(buildLoopButton());
          host.append(pill);
        }
        if (progPos === 'top' || progPos === 'below') host.append(makeScrubber(`${NS}-progress-wrap pos-${progPos}`));
      }

      const actions = getActionsContainer(reel);
      if (!actions && reel && !actionsRetryTimer) {
        let tries = 0;
        const retry = () => {
          actionsRetryTimer = 0;
          if (!playerActive() || !isOnShorts() || !reel.isConnected) return;
          if (getActionsContainer(reel)) { syncOverlays(); return; }
          if (++tries < 6) actionsRetryTimer = setTimeout(retry, 250);
        };
        actionsRetryTimer = setTimeout(retry, 250);
      }
      if (sBool('shortsNavBesideVideo', false) && actions) {
        const group = document.createElement('div');
        group.className = `${NS}-nav-group`;
        group.setAttribute(`data-${NS}-nav-beside`, '');
        const up = document.createElement('button');
        up.type = 'button'; up.className = `${NS}-action-btn ${NS}-nav-btn`; up.setAttribute('aria-label', 'Previous Short'); up.title = 'Previous Short';
        up.disabled = isNavBtnDisabled('#navigation-button-up');
        up.append(sSvg(S_ICONS.up));
        up.addEventListener('click', (e) => { e.stopPropagation(); if (up.disabled) return; cancelAdvanceCountdown(); triggerPrevShort(); });
        const dn = document.createElement('button');
        dn.type = 'button'; dn.className = `${NS}-action-btn ${NS}-nav-btn`; dn.setAttribute('aria-label', 'Next Short'); dn.title = 'Next Short';
        dn.disabled = isNavBtnDisabled('#navigation-button-down');
        dn.append(sSvg(S_ICONS.down));
        dn.addEventListener('click', (e) => { e.stopPropagation(); if (dn.disabled) return; cancelAdvanceCountdown(); triggerNextShort(); });
        group.append(up, dn);
        actions.prepend(group);
      }

      const layout = sChoice('shortsLayout', 'off', SHORTS_LAYOUTS);
      if ((sBool('shortsDescBtn', false) || layout === 'comments') && actions) {
        const wrap = document.createElement('div');
        wrap.className = `${NS}-action-wrap`;
        wrap.setAttribute(`data-${NS}-desc-btn`, '');
        const btn = document.createElement('button');
        btn.type = 'button'; btn.className = `${NS}-action-btn ${NS}-desc-btn`; btn.setAttribute('aria-label', 'Info'); btn.title = 'Show description';
        btn.setAttribute('aria-pressed', manualPanelState === 'description' && !isCommentsOpen() ? 'true' : 'false');
        btn.append(sSvg(S_ICONS.desc));
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          clearPanelPreserve();
          const descActive = manualPanelState === 'description' && !isCommentsOpen();
          manualPanelState = descActive ? (layout === 'comments' ? 'comments' : 'none') : 'description';
          applyPanelVisibility(manualPanelState);
          syncDescBtnPressed();
        });
        const lbl = document.createElement('span'); lbl.className = `${NS}-action-lbl`; lbl.textContent = 'Info';
        wrap.append(btn, lbl);
        actions.append(wrap);
      }

      if (sBool('shortsWatchBtn', true)) {
        const id = shortIdFromPath();
        if (id) {
          const wrap = document.createElement('div');
          wrap.className = `${NS}-action-wrap`;
          wrap.setAttribute(`data-${NS}-watch-btn`, '');
          const btn = document.createElement('button');
          btn.type = 'button'; btn.className = `${NS}-action-btn ${NS}-watch-btn`; btn.setAttribute('aria-label', 'Open in the watch page'); btn.title = 'Open in the watch page';
          btn.append(sSvg(S_ICONS.watch));
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            cancelAdvanceCountdown();
            const v = attachedVideo;
            const sec = v && Number.isFinite(v.currentTime) ? Math.floor(v.currentTime) : 0;
            if (v && typeof v.pause === 'function') v.pause();
            location.assign(sec >= 1 ? `/watch?v=${id}&t=${sec}s` : `/watch?v=${id}`);
          });
          const lbl = document.createElement('span'); lbl.className = `${NS}-action-lbl`; lbl.textContent = 'Watch';
          wrap.append(btn, lbl);
          if (actions) actions.append(wrap);
          else { wrap.classList.add(`${NS}-watch-fallback`); host.append(wrap); }
        }
      }

      syncDescBtnPressed();

      applyCommentLabel(reel);
      observeCommentLabel(reel);

      updateSpeedButtons();
      updateLoopButtons();
      updateTimeAndProgress();
    }

    function applyRootClasses(forcePreset = false) {
      const root = document.documentElement;
      const active = playerActive() && isOnShorts();
      const layout = active ? sChoice('shortsLayout', 'off', SHORTS_LAYOUTS) : 'off';
      const styleMode = active ? sChoice('shortsControlsStyle', 'floating', SHORTS_CONTROLS_STYLES) : 'floating';
      const progPos = active ? sChoice('shortsProgressPos', 'bottom', SHORTS_PROGRESS_POS) : 'bottom';
      root.classList.toggle(`${NS}-player-on`, active);
      root.classList.toggle(`${NS}-no-ambient`, active && sBool('shortsNoAmbient', false));
      root.classList.toggle(`${NS}-hide-meta`, active && sBool('shortsHideVideoMeta', false));
      root.classList.toggle(`${NS}-nav-beside`, active && sBool('shortsNavBesideVideo', false));
      root.classList.toggle(`${NS}-watch-bar-on`, active && styleMode === 'watch-bar');
      root.classList.toggle(`${NS}-hide-native-progress`, active && (styleMode === 'watch-bar' || progPos !== 'bottom'));
      root.classList.toggle(`${NS}-layout-video`, active && layout === 'video');
      root.classList.toggle(`${NS}-layout-description`, active && layout === 'description');
      root.classList.toggle(`${NS}-layout-comments`, active && layout === 'comments');
      if (!active) { clearPanelPreserve(); layoutAppliedSession = false; lastAppliedLayoutPreset = null; manualPanelState = null; return; }
      if (forcePreset || !layoutAppliedSession || lastAppliedLayoutPreset !== layout) {
        clearPanelPreserve();
        const ready = layout === 'description'
          ? Boolean(shortsPanel(DESC_PANEL))
          : layout === 'comments'
            ? Boolean(shortsPanel(COMMENTS_PANEL))
            : true;
        if (!ready) {
          layoutAppliedSession = false;
          lastAppliedLayoutPreset = layout;
          return;
        }
        layoutAppliedSession = true;
        lastAppliedLayoutPreset = layout;
        if (layout === 'video') { manualPanelState = 'none'; applyPanelVisibility('none'); }
        else if (layout === 'description') {
          manualPanelState = 'description';
          applyPanelVisibility('description');
          syncDescBtnPressed();
          // On a slow load YouTube may not answer the first title click yet; try once more
          setTimeout(() => {
            if (!playerActive() || !isOnShorts() || sChoice('shortsLayout', 'off', SHORTS_LAYOUTS) !== 'description') return;
            if (isDescOpen() || isCommentsOpen()) return;
            manualPanelState = 'description';
            applyPanelVisibility('description');
            syncDescBtnPressed();
          }, 1500);
        }
        else if (layout === 'comments') { manualPanelState = 'comments'; applyPanelVisibility('comments'); }
        else manualPanelState = null;
      }
    }

    function onVideoEnded() {
      if (!playerActive() || !isOnShorts() || isAdShowing()) return;
      if (sBool('shortsLoop', true)) { applyLoopState(); return; }
      if (!sBool('shortsAutoAdvance', false)) {
        applyLoopState();
        stoppedAtEndShortId = attachedShortId;
        stoppedAtEndUntil = Date.now() + 1200;
        if (attachedVideo && typeof attachedVideo.pause === 'function') attachedVideo.pause();
        return;
      }
      if (document.hidden || filterOpen() || (sBool('shortsPauseAdvanceComments', true) && isCommentsOpen())) return;
      const now = Date.now();
      if (now - lastAdvanceAt < 800) return;
      lastAdvanceAt = now;
      const delay = sChoice('shortsAutoAdvanceDelay', 3, SHORTS_ADVANCE_DELAYS);
      if (delay <= 0) { triggerNextShort(); return; }
      cancelAdvanceCountdown();
      advanceRemaining = delay;
      showHud(`Next in ${advanceRemaining}s`, 0);
      advanceCountdownTimer = setInterval(() => {
        if (!playerActive() || !isOnShorts() || sBool('shortsLoop', true) || !sBool('shortsAutoAdvance', false) || document.hidden || filterOpen() || isAdShowing() || (sBool('shortsPauseAdvanceComments', true) && isCommentsOpen())) {
          cancelAdvanceCountdown();
          return;
        }
        advanceRemaining--;
        if (advanceRemaining <= 0) { cancelAdvanceCountdown(); triggerNextShort(); }
        else showHud(`Next in ${advanceRemaining}s`, 0);
      }, 1000);
    }

    function onVideoMetaOrPlay() {
      if (!playerActive() || !isOnShorts() || isAdShowing()) return;
      if (!sBool('shortsLoop', true) && !sBool('shortsAutoAdvance', false) &&
          stoppedAtEndShortId === attachedShortId && Date.now() < stoppedAtEndUntil &&
          attachedVideo && attachedVideo.currentTime < 0.5) {
        if (typeof attachedVideo.pause === 'function') attachedVideo.pause();
        return;
      }
      cancelAdvanceCountdown();
      applyLoopState();
      applySpeedState();
      updateTimeAndProgress();
    }

    function onVideoRateChange() {
      if (settingRateInternally || !playerActive() || !isOnShorts() || isAdShowing()) return;
      const want = sChoice('shortsSpeed', 1, SHORTS_SPEEDS);
      if (attachedVideo && attachedVideo.playbackRate !== want && attachedVideo.playbackRate === 1) applySpeedState();
    }

    function onVideoTimeUpdate() { updateTimeAndProgress(); }
    function onVideoSeeking() { stoppedAtEndUntil = 0; cancelAdvanceCountdown(); updateTimeAndProgress(); }

    function detachVideo(restoreDefaults = false) {
      cancelAdvanceCountdown();
      stoppedAtEndUntil = 0;
      stoppedAtEndShortId = null;
      if (actionsRetryTimer) { clearTimeout(actionsRetryTimer); actionsRetryTimer = 0; }
      if (transitionSyncTimer) { clearTimeout(transitionSyncTimer); transitionSyncTimer = 0; }
      if (videoLoopObserver) { videoLoopObserver.disconnect(); videoLoopObserver = null; }
      disconnectCommentLabelObserver();
      if (attachedVideo) {
        attachedVideo.removeEventListener('ended', onVideoEnded);
        attachedVideo.removeEventListener('loadedmetadata', onVideoMetaOrPlay);
        attachedVideo.removeEventListener('durationchange', onVideoTimeUpdate);
        attachedVideo.removeEventListener('play', onVideoMetaOrPlay);
        attachedVideo.removeEventListener('pause', onVideoTimeUpdate);
        attachedVideo.removeEventListener('ratechange', onVideoRateChange);
        attachedVideo.removeEventListener('timeupdate', onVideoTimeUpdate);
        attachedVideo.removeEventListener('seeking', onVideoSeeking);
        if (restoreDefaults) {
          settingLoopInternally = true; settingRateInternally = true;
          try { attachedVideo.loop = true; attachedVideo.playbackRate = 1; } finally { settingLoopInternally = false; settingRateInternally = false; }
        }
        attachedVideo = null;
      }
      attachedReel = null;
      attachedShortId = null;
    }

    function attachActiveShort(forcePreset = false) {
      if (!playerActive() || !isOnShorts()) {
        clearPanelPreserve();
        detachVideo(!playerActive());
        removeOverlays();
        clearHud();
        applyRootClasses(false);
        return;
      }
      ensureShortsStyle();
      applyRootClasses(forcePreset);
      const reel = getActiveReel();
      for (const prev of document.querySelectorAll(`[data-${NS}-active-reel]`)) {
        if (prev !== reel) prev.removeAttribute(`data-${NS}-active-reel`);
      }
      if (reel) reel.setAttribute(`data-${NS}-active-reel`, '');
      const video = getActiveVideo(reel);
      const id = shortIdFromPath();
      const switchedShort = !forcePreset && attachedShortId !== null && (id !== attachedShortId || (reel && attachedReel && reel !== attachedReel));
      if (switchedShort) {
        const prevPanel = (preservePanelUntil > Date.now() && preservePanelMode)
          ? preservePanelMode
          : (manualPanelState || currentPanelState());
        if (prevPanel === 'description' || prevPanel === 'none') armPanelPreserve(prevPanel);
      }
      if (video !== attachedVideo || reel !== attachedReel || id !== attachedShortId) {
        detachVideo(false);
        attachedReel = reel; attachedVideo = video; attachedShortId = id;
        if (video) {
          video.addEventListener('ended', onVideoEnded);
          video.addEventListener('loadedmetadata', onVideoMetaOrPlay);
          video.addEventListener('durationchange', onVideoTimeUpdate);
          video.addEventListener('play', onVideoMetaOrPlay);
          video.addEventListener('pause', onVideoTimeUpdate);
          video.addEventListener('ratechange', onVideoRateChange);
          video.addEventListener('timeupdate', onVideoTimeUpdate);
          video.addEventListener('seeking', onVideoSeeking);
          videoLoopObserver = new MutationObserver(() => {
            if (settingLoopInternally || !playerActive() || isAdShowing()) return;
            const wantLoop = sBool('shortsLoop', true);
            if (Boolean(video.loop) !== wantLoop) applyLoopState(video);
          });
          videoLoopObserver.observe(video, { attributes: true, attributeFilter: ['loop'] });
        }
        if (transitionSyncTimer) clearTimeout(transitionSyncTimer);
        transitionSyncTimer = setTimeout(() => {
          transitionSyncTimer = 0;
          if (playerActive() && isOnShorts()) syncOverlays();
        }, 250);
      }
      if (!isAdShowing()) { applyLoopState(); applySpeedState(); }
      syncOverlays();
    }

    function syncShorts(forcePreset = false) {
      if (redirectOn()) {
        detachVideo(true);
        removeOverlays();
        clearHud();
        applyRootClasses(false);
        if (rewritePage()) return;
        rewriteLinks();
        return;
      }
      restoreLinks();
      attachActiveShort(forcePreset);
    }

    if (isTop) {
      document.addEventListener('click', (e) => {
        const target = e.target instanceof Element ? e.target : null;
        if (playerActive() && isOnShorts() && !syncingPanelVisibility && target && !target.closest('#ytc-panel, #ytc-backdrop')) {
          if (
            target.closest('#comments-button, reel-action-bar-view-model button[aria-label*="comment" i], reel-action-bar-view-model button[aria-label*="komentar" i], yt-shorts-video-title-view-model, #visibility-button button, yt-video-title-header-view-model button-view-model button, [data-close-comments]')
          ) {
            clearPanelPreserve();
          }
        }
        if (!redirectOn()) return;
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        if (!target || target.closest('#ytc-panel, #ytc-backdrop')) return;
        const link = target.closest('a[href]');
        if (!link) return;
        const orig = link.getAttribute(SHORTS_ORIG_ATTR);
        const href = link.getAttribute('href') || '';
        const watchUrl = orig ? toWatchUrl(orig) : toWatchUrl(href);
        if (!watchUrl) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        location.assign(watchUrl.toString());
      }, true);

      document.addEventListener('keydown', (e) => {
        if (!playerActive() || !isOnShorts() || isAdShowing()) return;
        if (e.ctrlKey || e.altKey || e.metaKey || isModalOpen()) return;
        if (isEditableTarget(e.target) || isEditableTarget(document.activeElement)) return;
        const video = attachedVideo || getActiveVideo();
        if (!video) return;
        if (sBool('shortsSpeedHotkeys', true)) {
          if (e.key === '<') { e.preventDefault(); e.stopImmediatePropagation(); stepSpeed(-1); return; }
          if (e.key === '>') { e.preventDefault(); e.stopImmediatePropagation(); stepSpeed(1); return; }
        }
        if (sBool('shortsSeekHotkeys', true)) {
          const dur = video.duration;
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault(); e.stopImmediatePropagation();
            const step = sChoice('shortsSeekStep', 5, SHORTS_SEEK_STEPS);
            const delta = e.key === 'ArrowLeft' ? -step : step;
            cancelAdvanceCountdown();
            video.currentTime = Number.isFinite(dur) && dur > 0 ? Math.max(0, Math.min(dur, video.currentTime + delta)) : Math.max(0, video.currentTime + delta);
            updateTimeAndProgress(video);
            showHud(`${delta > 0 ? '+' : ''}${delta}s`, 700);
            return;
          }
          if (e.key >= '0' && e.key <= '9' && !e.shiftKey) {
            e.preventDefault(); e.stopImmediatePropagation();
            const d = Number(e.key);
            cancelAdvanceCountdown();
            if (Number.isFinite(dur) && dur > 0) video.currentTime = (d / 10) * dur;
            updateTimeAndProgress(video);
            showHud(`${d * 10}%`, 700);
          }
        }
      }, true);

      let mutRaf = 0;
      const linkQueue = new Set();
      new MutationObserver((list) => {
        const watchRedirect = redirectOn();
        const watchPlayer = playerActive() && isOnShorts();
        if (!watchRedirect && !watchPlayer) return;
        let shouldSyncPlayer = false;
        let panelVisibilityChanged = false;
        for (const m of list) {
          if (m.type === 'attributes' && m.attributeName === 'is-active' && watchPlayer) shouldSyncPlayer = true;
          if (m.type === 'attributes' && (m.attributeName === 'visibility' || m.attributeName === 'data-open') && watchPlayer && !syncingPanelVisibility) {
            const t = m.target instanceof Element ? m.target : null;
            if (t && t.matches('ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-comments-section"], [data-comments-panel], ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-structured-description"], [data-desc-panel]') && !t.closest('ytd-watch-flexy')) {
              panelVisibilityChanged = true;
            }
          }
          if (m.type === 'childList') {
            for (const n of m.addedNodes) {
              if (n.nodeType !== 1) continue;
              if (watchRedirect) linkQueue.add(n);
              if (watchPlayer && (
                n.matches?.(`${COMMENTS_PANEL}, ${DESC_PANEL}`) ||
                n.querySelector?.(`${COMMENTS_PANEL}, ${DESC_PANEL}`)
              )) {
                panelVisibilityChanged = true;
                shouldSyncPlayer = true;
              }
              if (watchPlayer && (
                n.matches?.('ytd-reel-video-renderer, ytd-reel-player-overlay-renderer, reel-action-bar-view-model, video, #actions, #comments-button') ||
                n.querySelector?.('ytd-reel-video-renderer, ytd-reel-player-overlay-renderer, reel-action-bar-view-model, video, #actions, #comments-button')
              )) shouldSyncPlayer = true;
            }
          }
        }
        // Follow YouTube's own panels, so the Info button stays right when a panel is opened or closed by YouTube's controls.
        // During Short-to-Short navigation YouTube resets an open Description panel to Comments; preserve the active panel instead.
        if (panelVisibilityChanged) {
          const idNow = shortIdFromPath();
          const reelNow = getActiveReel();
          const shortChanged = Boolean(attachedShortId && idNow && idNow !== attachedShortId) || Boolean(attachedReel && reelNow && reelNow !== attachedReel);
          if (shortChanged && !preservePanelMode && (manualPanelState === 'description' || manualPanelState === 'none')) {
            armPanelPreserve(manualPanelState);
          }
          if (preservePanelMode && Date.now() <= preservePanelUntil) {
            if (currentPanelState() !== preservePanelMode) schedulePreserveRestore(120);
            syncDescBtnPressed();
          } else {
            if (isCommentsOpen()) manualPanelState = 'comments';
            else if (isDescOpen()) manualPanelState = 'description';
            else if (manualPanelState === 'comments' || manualPanelState === 'description') manualPanelState = 'none';
            syncDescBtnPressed();
          }
        }
        if (!linkQueue.size && !shouldSyncPlayer) return;
        if (mutRaf) return;
        mutRaf = requestAnimationFrame(() => {
          mutRaf = 0;
          if (linkQueue.size) {
            const batch = [...linkQueue]; linkQueue.clear();
            for (const node of batch) rewriteLinks(node);
          }
          if (shouldSyncPlayer && playerActive() && isOnShorts()) attachActiveShort(false);
        });
      }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['is-active', 'visibility', 'data-open'] });
    }

    document.addEventListener('yt-navigate-start', () => {
      if (redirectOn()) { rewritePage(); return; }
      if (playerActive() && isOnShorts()) {
        const cur = manualPanelState || currentPanelState();
        if (cur === 'description' || cur === 'none') armPanelPreserve(cur);
      }
      if (!isOnShorts()) { clearPanelPreserve(); detachVideo(false); removeOverlays(); clearHud(); applyRootClasses(false); }
    });
    document.addEventListener('yt-navigate-finish', () => syncShorts(false));
    window.addEventListener('popstate', () => syncShorts(false));
    document.addEventListener('ytc-change', () => {
      if (!sBool('shortsSeekHotkeys', true)) clearHud();
      syncShorts(false);
    });
    document.addEventListener('ytc-reapply', () => syncShorts(true));
    // A Short that ended before or while the filter popover was open goes on to the next one after it closes
    document.addEventListener('ytc-vf-closed', () => { if (attachedVideo?.ended) onVideoEnded(); });
    syncShorts(true);
  }

  // ---------- playlist length ----------

  {
    const LINE_ID = 'ytc-playlist-length';
    const STYLE_ID = 'ytc-playlist-style';
    const TIME = /^(?:(\d+):)?([0-5]?\d):([0-5]\d)$/;
    // Written like the duration line on playlist pages: the total first, in medium weight
    const CSS = `#ytc-playlist-length{padding:8px 16px;font:400 13px/1.4 Roboto,Arial,sans-serif;color:var(--yt-spec-text-secondary,#606060);border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.2))}
#ytc-playlist-length .ytc-pl-total{font-weight:500;color:var(--yt-spec-text-primary,#0f0f0f)}`;

    const enabled = () => isTop && featureOn('playlist');

    function parseDur(text) {
      const m = TIME.exec(String(text || '').trim());
      return m ? (m[1] ? Number(m[1]) : 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
    }

    function visiblePanel() {
      for (const p of document.querySelectorAll('ytd-playlist-panel-renderer')) {
        if (!p.closest('[hidden]') && p.getClientRects().length > 0 && getComputedStyle(p).display !== 'none') return p;
      }
      return document.querySelector('ytd-playlist-panel-renderer');
    }

    // Prefer duration badge selectors so titles like "12:00" are never misread as durations
    function durationOf(item) {
      for (const node of item.querySelectorAll('ytd-thumbnail-overlay-time-status-renderer, badge-shape, .yt-badge-shape__text, .badge-shape-wiz__text, .duration')) {
        const sec = parseDur(node.textContent);
        if (sec !== null) return sec;
      }
      for (const node of item.querySelectorAll('span, div')) {
        if (node.closest('#video-title, h3, h4, #byline, #byline-container')) continue;
        const sec = parseDur(node.textContent);
        if (sec !== null) return sec;
      }
      return null;
    }

    function totals() {
      if (location.pathname !== '/watch') return null;
      const panel = visiblePanel();
      if (!panel) return null;
      const items = [...panel.querySelectorAll('ytd-playlist-panel-video-renderer')];
      if (items.length < 2) return null;
      let total = 0;
      let unknown = 0;
      items.forEach((item) => {
        const seconds = durationOf(item);
        if (seconds === null) {
          unknown++;
          return;
        }
        total += seconds;
      });
      return { panel, count: items.length, total, unknown };
    }

    const label = (seconds) => clock(seconds, seconds >= 3600);

    function remove() {
      document.getElementById(LINE_ID)?.remove();
      document.getElementById(STYLE_ID)?.remove();
    }

    function draw() {
      if (!enabled()) {
        remove();
        return;
      }
      const data = totals();
      if (!data) {
        remove();
        return;
      }
      const totalText = label(data.total);
      const rest = ` \u00b7 ${data.count} videos` + (data.unknown ? ` (+${data.unknown} unknown)` : '');
      const text = totalText + rest;
      let line = document.getElementById(LINE_ID);
      if (line && line.isConnected && line.textContent === text) return;
      if (!line) {
        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = CSS;
        document.head.append(style);
        line = document.createElement('div');
        line.id = LINE_ID;
      }
      const total = document.createElement('span');
      total.className = 'ytc-pl-total';
      total.textContent = totalText;
      line.replaceChildren(total, rest);
      const container = data.panel.querySelector('#container') || data.panel;
      const contents = container.querySelector('#contents');
      if (contents) contents.before(line);
      else container.append(line);
    }

    let observer = null;
    let timer = 0;

    function schedule() {
      clearTimeout(timer);
      timer = setTimeout(draw, 300);
    }

    let retryTimer = 0;
    let retryTries = 0;

    function observe() {
      if (observer) observer.disconnect();
      if (location.pathname !== '/watch') return false;
      const panel = visiblePanel();
      if (!panel) return false;
      observer = new MutationObserver(schedule);
      observer.observe(panel, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['selected', 'aria-current'],
      });
      return true;
    }

    function start() {
      clearTimeout(retryTimer);
      retryTimer = 0;
      schedule();
      if (observe()) {
        retryTries = 0;
        return;
      }
      if (enabled() && location.pathname === '/watch' && retryTries < 10) {
        retryTries++;
        retryTimer = setTimeout(start, 400);
      } else {
        retryTries = 0;
      }
    }

    document.addEventListener('yt-navigate-finish', () => { retryTries = 0; start(); });
    document.addEventListener('ytc-change', () => { retryTries = 0; start(); });
    start();
  }

  // ---------- tool sheets ----------
  // Playlist Tools and Liked Videos Tools share one dialog design, built from the settings panel's rows:
  // tabs, a list of actions with live counts, one page per action, and the action button in a footer.
  // Each module keeps its own actions; these helpers only draw.

  // The settings panel's styles, scoped to a tool dialog's id, so both can exist side by side
  const toolSheetCss = (id) => CSS.replace(/^#ytc-backdrop\{.*\}$/m, '').split('#ytc-panel').join(`#${id}`);

  const SHEET_ICONS = {
    trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
    heart: 'M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10z',
    down: 'M12 4v12M6 12l6 6 6-6M4 20h16',
    up: 'M12 20V8M6 12l6-6 6 6M4 4h16',
    copy: 'M8 8h12v12H8zM4 16V4h12',
    eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
    clock: 'M12 7v5l3 2m7-2a10 10 0 1 1-20 0 10 10 0 0 1 20 0z',
    search: 'M21 21l-4.35-4.35M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z',
    x: 'M18 6 6 18M6 6l12 12',
    chev: 'M6 9l6 6 6-6',
    reset: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5',
    video: 'M3 6h18v12H3zM10 9l5 3-5 3z',
    globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18',
    listAdd: 'M4 6h11M4 12h11M4 18h6M18 14v6M15 17h6',
  };

  const sheetCount = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

  function sheetIcon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', SHEET_ICONS[name]);
    svg.append(path);
    return svg;
  }

  function sheetPill(text, icon, kind) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = kind ? `ytc-pill is-${kind}` : 'ytc-pill';
    if (icon) button.append(sheetIcon(icon));
    button.append(document.createTextNode(text));
    return button;
  }

  function sheetDesc(text) {
    const p = document.createElement('p');
    p.className = 'ytc-desc';
    p.textContent = text;
    return p;
  }

  function sheetSection(text) {
    const span = document.createElement('span');
    span.className = 'ytc-section';
    span.textContent = text;
    return span;
  }

  // A warning box, shown only while `show` is true
  function sheetWarn(text, show) {
    const box = document.createElement('div');
    box.className = 'ytc-bk-warn';
    box.setAttribute('role', 'note');
    box.textContent = text;
    box.hidden = !show;
    return box;
  }

  function sheetToggle(id, label, on, onChange, sub) {
    let pressed = on;
    const button = settingRow(label, undefined, () => {
      pressed = !pressed;
      button.setAttribute('aria-pressed', String(pressed));
      onChange(pressed);
    }, pressed, sub);
    button.id = id;
    return button;
  }

  // A text box with its label above it
  function sheetInput(id, label, value, placeholder, onInput, { multiline = false } = {}) {
    const field = document.createElement(multiline ? 'textarea' : 'input');
    field.id = id;
    if (multiline) field.className = 'ytc-bk-ta';
    else {
      field.type = 'text';
      field.className = 'ytc-bm-input';
    }
    field.value = value;
    field.placeholder = placeholder;
    field.spellcheck = false;
    field.addEventListener('input', () => onInput(field.value));
    // Typing must not reach the page's own keyboard shortcuts
    field.addEventListener('keydown', (e) => e.stopPropagation());
    return controlRow(id, label, field, { stacked: true });
  }

  // Drives one tool dialog. `draw(sheet)` fills it for the current tab and page.
  function createToolSheet(dialog, { title, tabs, draw, onClose, afterDraw }) {
    let footFn = null;
    const sheet = {
      tab: tabs[0][0],
      view: null,
      armed: false,
      dialog,
      render(focusSelector) {
        const keepScroll = sheet.lastKey === `${sheet.tab}|${sheet.view}`;
        const top = dialog.scrollTop;
        sheet.lastKey = `${sheet.tab}|${sheet.view}`;
        footFn = null;
        dialog.replaceChildren();
        dialog.classList.remove('ytc-foot-mode');
        draw(sheet);
        dialog.scrollTop = keepScroll ? top : 0;
        afterDraw?.();
        if (focusSelector) dialog.querySelector(focusSelector)?.focus();
      },
      // The header: tabs on the main page, a back arrow and the tool's name on an action page
      top(viewTitle) {
        if (sheet.view) {
          dialog.append(panelHeader(viewTitle, () => sheet.back(), title, onClose));
          return;
        }
        dialog.append(panelHeader(title, null, null, onClose), sheetTabs(tabs, sheet.tab, (id, focus) => {
          sheet.tab = id;
          sheet.view = null;
          sheet.armed = false;
          sheet.render(focus ? '[role="tab"][aria-selected="true"]' : null);
        }));
      },
      open(view) {
        sheet.view = view;
        sheet.armed = false;
        sheet.render('.ytc-back');
      },
      back() {
        const from = sheet.view;
        sheet.view = null;
        sheet.armed = false;
        sheet.render(`[data-view="${from}"]`);
      },
      nav(label, value, view) {
        const row = settingRow(label, value, () => sheet.open(view));
        row.dataset.view = view;
        row.append(chevron());
        dialog.append(row);
        return row;
      },
      // `fn` returns the footer: { title, note, label, icon, primary, disabled, confirm: { title, note }, run }.
      // With `confirm`, the first click only arms the button and the second one runs it
      foot(fn) {
        footFn = fn;
        sheet.drawFoot(false);
      },
      // Something on the page changed: drop a pending second click and count again
      refresh() {
        sheet.armed = false;
        if (footFn) sheet.drawFoot(false);
      },
      arm() {
        sheet.armed = true;
        if (footFn) sheet.drawFoot(true);
      },
      drawFoot(focus) {
        const spec = footFn();
        const armed = sheet.armed && !!spec.confirm && !spec.disabled;
        const button = sheetPill(spec.label, spec.icon, spec.primary ? 'primary' : armed ? 'danger' : '');
        button.disabled = !!spec.disabled;
        button.addEventListener('click', () => {
          if (spec.confirm && !sheet.armed) {
            sheet.arm();
            return;
          }
          sheet.armed = false;
          spec.run();
        });
        dialog.querySelector('.ytc-foot')?.remove();
        dialog.classList.add('ytc-foot-mode');
        const foot = document.createElement('div');
        foot.className = 'ytc-ctl ytc-foot';
        const text = rowText('span', armed ? spec.confirm.title : spec.title, (armed ? spec.confirm.note : spec.note) || '');
        text.setAttribute('aria-live', 'polite');
        if (armed && !spec.primary) text.firstChild.className = 'ytc-foot-armed';
        text.id = `${dialog.id}-foot-text`;
        button.setAttribute('aria-describedby', text.id);
        foot.append(text, button);
        dialog.append(foot);
        afterDraw?.();
        if (focus) button.focus();
      },
    };
    return sheet;
  }

  function sheetTabs(tabs, current, onPick) {
    const wrap = document.createElement('div');
    wrap.className = 'ytc-tabs-wrap';
    const list = document.createElement('div');
    list.className = 'ytc-seg';
    list.setAttribute('role', 'tablist');
    for (const [id, label] of tabs) {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.setAttribute('role', 'tab');
      tab.dataset.tab = id;
      tab.textContent = label;
      tab.setAttribute('aria-selected', String(id === current));
      tab.tabIndex = id === current ? 0 : -1;
      tab.addEventListener('click', () => {
        if (id !== current) onPick(id, false);
      });
      list.append(tab);
    }
    list.addEventListener('keydown', (e) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      e.stopPropagation();
      const i = tabs.findIndex(([id]) => id === current);
      onPick(tabs[(i + step + tabs.length) % tabs.length][0], true);
    });
    wrap.append(list);
    return wrap;
  }

  // Long lists load in pieces; counts only cover what has loaded so far
  function sheetLoadRow(loaded, total, onLoad) {
    const row = document.createElement('div');
    row.className = 'ytc-ctl';
    const button = sheetPill('Load all', 'down');
    button.addEventListener('click', onLoad);
    row.append(rowText('span', `${loaded} of ${total} videos loaded`, 'Counts and actions only cover loaded videos.'), button);
    return row;
  }

  // ---------- playlist page bar ----------
  // The duration line under the Tools button, the filter bar above the list, and the box shown when
  // nothing matches. Playlist Tools ('pt') and Liked Videos Tools ('lt') draw the same parts; `p` keeps
  // their class names apart. Every part wraps between items on a narrow page instead of scrolling sideways.

  function pageBarCss(p, dur, bar, empty) {
    return `
#${dur},#${bar},#${empty}{font-family:Roboto,Arial,sans-serif;box-sizing:border-box}
:is(#${dur},#${bar},#${empty}) svg[viewBox]:not([fill]){width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
#${dur}{display:block;width:100%;max-width:100%;margin:10px 0 4px;color:#606060;font-size:13px;line-height:28px;font-variant-numeric:tabular-nums}
html[dark] #${dur}{color:#aaa}
#${dur} .ytc-${p}-dur-it{display:inline-flex;align-items:center;gap:6px;white-space:nowrap;vertical-align:middle}
#${dur} .ytc-${p}-dur-total{color:#0f0f0f;font-weight:500}
html[dark] #${dur} .ytc-${p}-dur-total{color:#f1f1f1}
#${dur} .ytc-${p}-dur-dot{margin:0 4px;color:#909090}
#${dur} button{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 8px;border:0;border-radius:14px;background:none;color:#065fd4;font:500 13px/1 Roboto,Arial,sans-serif;white-space:nowrap;vertical-align:middle;cursor:pointer;transition:background .15s}
#${dur} button:hover{background:rgba(6,95,212,.1)}
html[dark] #${dur} button{color:#3ea6ff}
html[dark] #${dur} button:hover{background:rgba(62,166,255,.15)}
#${dur} button:disabled{opacity:.45;cursor:not-allowed}
#${bar}{display:flex;flex-direction:column;gap:10px;max-width:100%;margin:0 0 10px;padding:4px 24px 12px;color:#0f0f0f;font-size:13px;line-height:1.4}
@media (max-width:600px){#${bar}{padding:4px 12px 12px}}
html[dark] #${bar}{color:#f1f1f1}
#${bar} [hidden]{display:none!important}
#${bar} .ytc-${p}-frow,#${bar} .ytc-${p}-chips{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
#${bar} .ytc-${p}-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
#${bar} .ytc-${p}-search-wrap{display:flex;align-items:center;gap:4px;flex:1 1 240px;max-width:360px;min-width:0;height:40px;padding:0 0 0 16px;overflow:hidden;border:1px solid rgba(0,0,0,.15);border-radius:20px;background:#fff;box-sizing:border-box;transition:border-color .15s,box-shadow .15s}
html[dark] #${bar} .ytc-${p}-search-wrap{border-color:rgba(255,255,255,.18);background:#121212}
#${bar} .ytc-${p}-search-wrap:focus-within{border-color:#065fd4;box-shadow:0 0 0 1px #065fd4}
html[dark] #${bar} .ytc-${p}-search-wrap:focus-within{border-color:#3ea6ff;box-shadow:0 0 0 1px #3ea6ff}
#${bar} input[type="search"]{flex:1;min-width:0;height:100%;padding:0;border:0;background:transparent;color:inherit;font:400 14px Roboto,Arial,sans-serif;outline:none;-webkit-appearance:none;appearance:none}
#${bar} input[type="search"]:focus-visible{outline:none}
#${bar} input[type="search"]::-webkit-search-cancel-button{display:none;-webkit-appearance:none}
#${bar} .ytc-${p}-sclear{display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;width:32px;height:32px;padding:0;border:0;border-radius:50%;background:none;color:inherit;cursor:pointer}
#${bar} .ytc-${p}-sclear:hover{background:rgba(0,0,0,.08)}
html[dark] #${bar} .ytc-${p}-sclear:hover{background:rgba(255,255,255,.12)}
#${bar} .ytc-${p}-sbtn{display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;width:40px;height:100%;padding:0;border:0;border-left:1px solid rgba(0,0,0,.15);background:rgba(0,0,0,.04);color:inherit;cursor:pointer;transition:background .15s}
#${bar} .ytc-${p}-sbtn:hover{background:rgba(0,0,0,.09)}
html[dark] #${bar} .ytc-${p}-sbtn{border-left-color:rgba(255,255,255,.18);background:rgba(255,255,255,.08)}
html[dark] #${bar} .ytc-${p}-sbtn:hover{background:rgba(255,255,255,.14)}
#${bar} .ytc-${p}-search-wrap .ytc-${p}-sbtn:focus-visible{outline-offset:-3px}
#${bar} .ytc-${p}-counter{margin-left:auto;padding:0 4px;color:#606060;font-variant-numeric:tabular-nums;white-space:nowrap}
html[dark] #${bar} .ytc-${p}-counter{color:#aaa}
#${bar} .ytc-${p}-chip,#${empty} button{height:32px;padding:0 12px;border:0;border-radius:8px;background:rgba(0,0,0,.05);color:#0f0f0f;font:500 14px/1 Roboto,Arial,sans-serif;white-space:nowrap;cursor:pointer;transition:background .15s,color .15s}
#${bar} .ytc-${p}-chip:hover,#${empty} button:hover{background:rgba(0,0,0,.1)}
html[dark] #${bar} .ytc-${p}-chip,html[dark] #${empty} button{background:rgba(255,255,255,.1);color:#f1f1f1}
html[dark] #${bar} .ytc-${p}-chip:hover,html[dark] #${empty} button:hover{background:rgba(255,255,255,.18)}
#${bar} .ytc-${p}-chip[aria-pressed="true"]{background:#0f0f0f;color:#fff}
html[dark] #${bar} .ytc-${p}-chip[aria-pressed="true"]{background:#f1f1f1;color:#0f0f0f}
#${bar} .ytc-${p}-tbtn{height:32px;margin-left:4px;padding:0 12px;border:0;border-radius:16px;background:none;color:#065fd4;font:500 14px/1 Roboto,Arial,sans-serif;white-space:nowrap;cursor:pointer;transition:background .15s}
#${bar} .ytc-${p}-tbtn:hover{background:rgba(6,95,212,.1)}
html[dark] #${bar} .ytc-${p}-tbtn{color:#3ea6ff}
html[dark] #${bar} .ytc-${p}-tbtn:hover{background:rgba(62,166,255,.15)}
#${bar} .ytc-${p}-fbtn{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px 0 10px;border:1px solid rgba(0,0,0,.15);border-radius:16px;background:none;color:inherit;font:500 13px/1 Roboto,Arial,sans-serif;white-space:nowrap;cursor:pointer;transition:background .15s}
#${bar} .ytc-${p}-fbtn:hover{background:rgba(0,0,0,.05)}
html[dark] #${bar} .ytc-${p}-fbtn{border-color:rgba(255,255,255,.2)}
html[dark] #${bar} .ytc-${p}-fbtn:hover{background:rgba(255,255,255,.08)}
#${bar} .ytc-${p}-fbtn:disabled{opacity:.45;cursor:not-allowed}
#${empty}{display:flex;flex-direction:column;align-items:center;gap:10px;margin:8px 24px;padding:28px 16px;border-radius:12px;background:rgba(0,0,0,.04);color:#0f0f0f;font-size:14px;line-height:1.4;text-align:center}
@media (max-width:600px){#${empty}{margin:8px 12px}}
html[dark] #${empty}{background:rgba(255,255,255,.05);color:#f1f1f1}
#${empty} button:focus-visible,#${bar} .ytc-${p}-search-wrap button:focus-visible{outline:2px solid #065fd4;outline-offset:2px}
html[dark] #${empty} button:focus-visible,html[dark] #${bar} .ytc-${p}-search-wrap button:focus-visible{outline-color:#3ea6ff}
@media (prefers-reduced-motion:reduce){#${dur} button,#${bar} *,#${empty} button{transition:none}}
`;
  }

  // Fills the duration line. o: { p, fmt, totalSec, shownSec, filtered, shown, untimed, count, countUntimed, loaded, total, busy, onLoadAll }
  // Reads like `35m 15s · 4 videos · 1 without a length · 1.25x 28m 12s · 1.5x 23m 30s · 2x 17m 38s`.
  // While a filter matches nothing, it keeps showing the whole list; the empty box says why.
  function renderDurationLine(line, o) {
    if (o.filtered && !o.shown) o = { ...o, filtered: false, shown: o.count, untimed: o.countUntimed };
    const partial = o.total > o.loaded;
    const sec = o.filtered ? o.shownSec : o.totalSec;
    const items = [];
    const item = (text) => {
      const span = document.createElement('span');
      span.className = `ytc-${o.p}-dur-it`;
      span.textContent = text;
      items.push(span);
      return span;
    };
    const main = item('');
    main.classList.add(`ytc-${o.p}-dur-total`);
    main.append(sheetIcon('clock'), document.createTextNode(o.fmt(sec)));
    if (o.filtered) item(`of ${o.fmt(o.totalSec)} shown`);
    item(partial ? `${o.loaded} of ${o.total} loaded` : sheetCount(o.shown, 'video'));
    if (!partial && o.untimed > 0) item(`${o.untimed} without a length`);
    if (sec > 0) for (const rate of [1.25, 1.5, 2]) item(`${rate}x ${o.fmt(Math.round(sec / rate))}`);

    line.textContent = '';
    items.forEach((it, i) => {
      if (i) {
        const dot = document.createElement('span');
        dot.className = `ytc-${o.p}-dur-dot`;
        dot.setAttribute('aria-hidden', 'true');
        dot.textContent = '\u00b7';
        line.append(' ', dot, ' ');
      }
      line.append(it);
    });
    if (partial) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.append(sheetIcon('down'), document.createTextNode('Load all'));
      btn.disabled = !!o.busy;
      btn.addEventListener('click', o.onLoadAll);
      line.append(' ', btn);
    }
  }

  // Builds the filter bar: a search box that runs on Enter or its Search button (clearing the box shows
  // every video again right away), a count, the chips, and the buttons that only show while a filter is
  // on (Clear filter, then `actions`).
  // o: { p, id, inputId, label, placeholder, chips: [[id, text]], query, chip, onQuery, onChip, onClear, actions: [{ act, text, icon, onClick }] }
  function buildFilterBar(o) {
    const p = o.p;
    const bar = document.createElement('div');
    bar.id = o.id;

    const top = document.createElement('div');
    top.className = `ytc-${p}-frow`;
    const label = document.createElement('label');
    label.className = `ytc-${p}-sr`;
    label.htmlFor = o.inputId;
    label.textContent = o.label;
    const wrap = document.createElement('div');
    wrap.className = `ytc-${p}-search-wrap`;
    const input = document.createElement('input');
    input.id = o.inputId;
    input.type = 'search';
    input.autocomplete = 'off';
    input.placeholder = o.placeholder;
    input.value = o.query;
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = `ytc-${p}-sclear`;
    clear.setAttribute('aria-label', 'Clear search');
    clear.append(sheetIcon('x'));
    clear.hidden = !o.query;
    const search = document.createElement('button');
    search.type = 'button';
    search.className = `ytc-${p}-sbtn`;
    search.setAttribute('aria-label', 'Search');
    search.title = 'Search';
    search.append(sheetIcon('search'));
    const run = () => {
      clear.hidden = !input.value;
      o.onQuery(input.value);
    };
    search.addEventListener('click', run);
    input.addEventListener('input', () => {
      clear.hidden = !input.value;
      if (!input.value) run();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      run();
    });
    clear.addEventListener('click', () => {
      input.value = '';
      run();
      input.focus();
    });
    wrap.append(input, clear, search);
    const counter = document.createElement('span');
    counter.className = `ytc-${p}-counter`;
    counter.setAttribute('aria-live', 'polite');
    top.append(label, wrap, counter);

    const chips = document.createElement('div');
    chips.className = `ytc-${p}-chips`;
    chips.setAttribute('role', 'group');
    chips.setAttribute('aria-label', 'Show');
    for (const [id, text] of o.chips) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `ytc-${p}-chip`;
      chip.dataset.chip = id;
      chip.textContent = text;
      chip.setAttribute('aria-pressed', String(o.chip === id));
      chip.addEventListener('click', () => o.onChip(id));
      chips.append(chip);
    }
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = `ytc-${p}-tbtn`;
    reset.dataset.act = 'reset-filter';
    reset.textContent = 'Clear filter';
    reset.hidden = true;
    reset.addEventListener('click', o.onClear);
    chips.append(reset);
    for (const a of o.actions || []) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ytc-${p}-fbtn`;
      btn.dataset.act = a.act;
      btn.append(sheetIcon(a.icon), document.createTextNode(a.text));
      btn.hidden = true;
      btn.addEventListener('click', a.onClick);
      chips.append(btn);
    }
    bar.append(top, chips);
    return bar;
  }

  // Brings the bar in line with the filter: search text (unless the user is typing), pressed chip,
  // count, and the buttons that only show while a filter is on
  function syncFilterBar(bar, p, { query, chip, active, shown, pool }) {
    const input = bar.querySelector('input[type="search"]');
    if (input && document.activeElement !== input && input.value !== query) input.value = query;
    const clear = bar.querySelector(`.ytc-${p}-sclear`);
    if (clear && input) clear.hidden = !input.value;
    for (const c of bar.querySelectorAll(`.ytc-${p}-chip`)) c.setAttribute('aria-pressed', String(c.dataset.chip === chip));
    const counter = bar.querySelector(`.ytc-${p}-counter`);
    if (counter) {
      counter.textContent = !active ? sheetCount(pool, 'video') : shown ? `${shown} of ${pool} shown` : `None of ${pool} shown`;
    }
    // Clear filter shows with any filter; the buttons that act on the matches need at least one
    for (const b of bar.querySelectorAll('[data-act]')) b.hidden = !active || (!shown && b.dataset.act !== 'reset-filter');
  }

  function buildFilterEmpty(id, text, onClear) {
    const box = document.createElement('div');
    box.id = id;
    const msg = document.createElement('span');
    msg.textContent = text;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Clear filter';
    btn.addEventListener('click', onClear);
    box.append(msg, btn);
    return box;
  }

  // ---------- playlist tools ----------

  {
    const HIDDEN_ATTR = 'data-ytc-pl-hidden';
    const STYLE_ID = 'ytc-pt-style';
    const BTN_ID = 'ytc-pt-open-btn';
    const DURATION_ID = 'ytc-pt-duration-badge';
    const FILTER_ID = 'ytc-pt-filter-bar';
    const EMPTY_ID = 'ytc-pt-filter-empty';
    const BACKDROP_ID = 'ytc-pt-backdrop';
    const DIALOG_ID = 'ytc-pt-dialog';
    const TOAST_ID = 'ytc-pt-toast';
    const RESOLVE_URL = 'https://findyoutubevideo.thetechrobo.ca/api/v4/';
    const RESOLVE_CONCURRENCY = 3;
    const RESOLVE_TIMEOUT_MS = 22000;
    const IMPORT_DELAY_MS = 450;

    const CLEAR_MODES = [
      ['unavailable-only', 'Clear unavailable only'],
      ['skip-unavailable', 'Skip unavailable'],
      ['skip-deleted', 'Skip deleted'],
      ['skip-private', 'Skip private'],
      ['none', 'Delete all'],
    ];

    const EXPORT_SCOPES = [
      ['unavailable-all', 'Unavailable: All'],
      ['unavailable-deleted', 'Unavailable: Deleted'],
      ['unavailable-private', 'Unavailable: Private'],
      ['available', 'Available'],
      ['all', 'All'],
      ['filtered', 'Filtered'],
    ];

    const enabled = () => isTop && featureOn('playlistTools');
    const currentListId = () => new URLSearchParams(location.search).get('list') || '';
    const onPlaylistPage = () => location.pathname === '/playlist' && currentListId() !== 'LL';
    const isSpecialPlaylist = (id) => !id || id === 'LL' || /^RD/i.test(id);
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const cleanText = (s) => String(s || '').replace(/\s+/g, ' ').trim();
    const escapePipe = (s) => cleanText(s).replace(/\|/g, '\\|');

    const DELETED_RE = /^\[(deleted video|video dihapus|geloeschtes video|gelöschtes video|vidéo supprimée|video eliminado|vídeo excluído|削除された動画|삭제된 동영상|已删除的视频|已刪除的影片)\]$/i;
    const PRIVATE_RE = /^\[(private video|video pribadi|privates video|vidéo privée|video privado|vídeo privado|非公開動画|비공개 동영상|私享视频|私人影片)\]$/i;
    const TIME_RE = /^(?:(\d+):)?([0-5]?\d):([0-5]\d)$/;

    const titleCache = new Map();
    let activeTask = null;
    let listObserver = null;
    let mountTimer = 0;
    let lastTrigger = null;

    const filterState = {
      query: '',
      chip: 'all',
      target: 'both',
    };

    const isHiddenByMembers = (row) =>
      row.hasAttribute('data-ytc-off') || row.hasAttribute('data-ytmp-hidden') || row.hasAttribute('data-ytqp-member-off');
    const isFilterActive = () => filterState.query.trim().length > 0 || filterState.chip !== 'all';

    function parseDuration(text) {
      const s = cleanText(text);
      if (!s || /live|premiere|upcoming|shorts/i.test(s)) return null;
      const m = TIME_RE.exec(s);
      if (!m) return null;
      const h = m[1] ? Number(m[1]) : 0;
      const min = Number(m[2]);
      const sec = Number(m[3]);
      return h * 3600 + min * 60 + sec;
    }

    function formatDuration(seconds) {
      const total = Math.max(0, Math.round(seconds));
      const h = Math.floor(total / 3600);
      const m = Math.floor((total % 3600) / 60);
      const s = total % 60;
      if (h > 0) return `${h}h ${m}m ${s}s`;
      if (m > 0) return `${m}m ${s}s`;
      return `${s}s`;
    }

    function extractVideoIdFromHref(href) {
      if (!href) return '';
      if (href.includes('/shorts/')) {
        const part = href.split('/shorts/')[1] || '';
        return part.split(/[?&/]/)[0] || '';
      }
      const m = href.match(/[?&]v=([A-Za-z0-9_-]{6,})/);
      return m ? m[1] : '';
    }

    function extractSetVideoId(data) {
      if (!data || typeof data !== 'object') return '';
      if (typeof data.setVideoId === 'string' && data.setVideoId) return data.setVideoId;
      const items = data.menu?.menuRenderer?.items;
      if (Array.isArray(items)) {
        for (const item of items) {
          const actions = item?.menuServiceItemRenderer?.serviceEndpoint?.playlistEditEndpoint?.actions;
          if (Array.isArray(actions)) {
            for (const act of actions) {
              if (act?.setVideoId) return String(act.setVideoId);
            }
          }
        }
      }
      return '';
    }

    function readRow(row) {
      const data = row.data || row.__data?.data || null;
      const titleEl = row.querySelector('#video-title');
      const thumbLink = row.querySelector('a#thumbnail');
      const channelEl = row.querySelector('#channel-name a, ytd-channel-name a');
      const rawTitle = cleanText(titleEl?.textContent || data?.title?.simpleText || data?.title?.runs?.[0]?.text || '');
      const channel = cleanText(channelEl?.textContent || '');
      const videoId =
        extractVideoIdFromHref(titleEl?.getAttribute('href') || '') ||
        extractVideoIdFromHref(thumbLink?.getAttribute('href') || '') ||
        (typeof data?.videoId === 'string' ? data.videoId : '');
      const setVideoId = extractSetVideoId(data);

      let status = 'other-unavailable';
      const isUnplayable = data && data.isPlayable === false;
      if (!isUnplayable && rawTitle && channel && !DELETED_RE.test(rawTitle) && !PRIVATE_RE.test(rawTitle)) {
        status = 'available';
      } else if (DELETED_RE.test(rawTitle) || (!channel && /^\[.*deleted.*\]$/i.test(rawTitle))) {
        status = 'deleted';
      } else if (PRIVATE_RE.test(rawTitle) || (!channel && /^\[.*private.*\]$/i.test(rawTitle))) {
        status = 'private';
      }

      let durationSec = null;
      const badgeNodes = row.querySelectorAll(
        'ytd-thumbnail-overlay-time-status-renderer, badge-shape, .badge-shape-wiz__text, span.ytd-thumbnail-overlay-time-status-renderer'
      );
      for (const node of badgeNodes) {
        const parsed = parseDuration(node.textContent);
        if (parsed !== null) {
          durationSec = parsed;
          break;
        }
      }

      let watchedPct = 0;
      const progressEl = row.querySelector(
        'ytd-thumbnail-overlay-resume-playback-renderer #progress, yt-thumbnail-overlay-progress-bar-view-model .ytThumbnailOverlayProgressBarHostWatchedProgressBarSegment, .ytThumbnailOverlayProgressBarHostWatchedProgressBarSegment'
      );
      if (progressEl) {
        const w = progressEl.style?.width || progressEl.getAttribute('style') || '';
        const pm = w.match(/width\s*:\s*([\d.]+)%/i) || w.match(/([\d.]+)%/);
        if (pm) watchedPct = Math.min(100, Math.max(0, Math.round(Number(pm[1]))));
      }

      return {
        row,
        status,
        videoId,
        setVideoId,
        title: status === 'available' ? rawTitle : '',
        channel: status === 'available' ? channel : '',
        durationSec,
        watchedPct,
      };
    }

    function isElementHidden(el) {
      for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
        if (cur.hasAttribute('hidden')) return true;
        if (getComputedStyle(cur).display === 'none') return true;
      }
      return false;
    }

    function activePlaylistRoot() {
      for (const page of document.querySelectorAll('ytd-browse[page-subtype="playlist"]')) {
        if (!isElementHidden(page)) return page;
      }
      return document;
    }

    const getRows = () => [...activePlaylistRoot().querySelectorAll('ytd-playlist-video-renderer')];
    const getAllItems = () => getRows().map(readRow);

    function getTotalPlaylistCount() {
      const candidates = activePlaylistRoot().querySelectorAll(
        'ytd-playlist-header-renderer .metadata-stats, yt-page-header-view-model yt-content-metadata-view-model, yt-page-header-renderer yt-content-metadata-view-model, #stats yt-formatted-string, .yt-page-header-view-model__page-header-headline-info, .page-header-view-model-wiz__page-header-headline-info'
      );
      for (const el of candidates) {
        if (isElementHidden(el)) continue;
        const text = cleanText(el.textContent);
        const m = text.match(/([\d,.\s]+)\s+video/i);
        if (m) {
          const n = Number(m[1].replace(/[,.\s]/g, ''));
          if (Number.isFinite(n) && n > 0) return n;
        }
      }
      return null;
    }

    function hasUnavailableHiddenBanner() {
      const banners = activePlaylistRoot().querySelectorAll(
        'ytd-alert-with-button-renderer, ytd-message-renderer, #alerts, .ytd-playlist-video-list-renderer'
      );
      for (const el of banners) {
        if (isElementHidden(el)) continue;
        const t = cleanText(el.textContent).toLowerCase();
        if (t.includes('unavailable videos are hidden') || t.includes('video yang tidak tersedia disembunyikan')) {
          return true;
        }
      }
      return false;
    }

    function getYtCfg() {
      const win = typeof unsafeWindow !== 'undefined' && unsafeWindow ? unsafeWindow : window;
      return win.ytcfg || window.ytcfg || null;
    }

    function cfgGet(cfg, key) {
      if (!cfg) return undefined;
      if (typeof cfg.get === 'function') return cfg.get(key);
      return cfg.data_ ? cfg.data_[key] : cfg[key];
    }

    function readCookie(name) {
      const parts = String(document.cookie || '').split(';');
      for (const part of parts) {
        const [k, ...rest] = part.trim().split('=');
        if (k === name) return decodeURIComponent(rest.join('='));
      }
      return '';
    }

    async function buildSapisidHash(sapisid, origin) {
      const ts = Math.floor(Date.now() / 1000);
      const input = `${ts} ${sapisid} ${origin}`;
      const bytes = new TextEncoder().encode(input);
      const digest = await crypto.subtle.digest('SHA-1', bytes);
      const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
      return `SAPISIDHASH ${ts}_${hex}`;
    }

    async function editPlaylist(playlistId, actions) {
      const cfg = getYtCfg();
      const apiKey = cfgGet(cfg, 'INNERTUBE_API_KEY');
      const context = cfgGet(cfg, 'INNERTUBE_CONTEXT');
      const sapisid = readCookie('SAPISID') || readCookie('__Secure-3PAPISID');
      if (!apiKey || !context || !sapisid) {
        return { ok: false, authError: true, reason: 'missing-auth' };
      }
      const origin = 'https://www.youtube.com';
      const auth = await buildSapisidHash(sapisid, origin);
      const headers = {
        'Content-Type': 'application/json',
        Authorization: auth,
        'X-Origin': origin,
      };
      const sessionIndex = cfgGet(cfg, 'SESSION_INDEX');
      if (sessionIndex !== undefined && sessionIndex !== null && String(sessionIndex) !== '') {
        headers['X-Goog-AuthUser'] = String(sessionIndex);
      }
      const pageId = cfgGet(cfg, 'DELEGATED_SESSION_ID');
      if (pageId) headers['X-Goog-PageId'] = String(pageId);

      let res;
      try {
        res = await fetch(`/youtubei/v1/browse/edit_playlist?key=${encodeURIComponent(apiKey)}`, {
          method: 'POST',
          credentials: 'include',
          headers,
          body: JSON.stringify({ context, playlistId, actions }),
        });
      } catch {
        return { ok: false, authError: false, status: 0 };
      }
      if (res.status === 401 || res.status === 403) {
        return { ok: false, authError: true, status: res.status };
      }
      let json = null;
      try {
        json = await res.json();
      } catch {
        json = null;
      }
      if (!res.ok) return { ok: false, authError: false, status: res.status, json };
      const status = json?.status || '';
      if (status === 'STATUS_FAILED' || json?.error) {
        const code = json?.error?.code;
        return { ok: false, authError: code === 401 || code === 403, status: code || status, json };
      }
      return { ok: true, json };
    }

    const PT_CSS = `
#${BTN_ID}{display:inline-flex;align-items:center;justify-content:center;gap:8px;align-self:flex-start;width:auto;min-height:36px;margin-top:10px;padding:0 16px;border:0;border-radius:18px;background:rgba(0,0,0,.05);color:#0f0f0f;font:500 14px/1 Roboto,Arial,sans-serif;cursor:pointer;transition:background .15s}
#${BTN_ID}:hover{background:rgba(0,0,0,.1)}
html[dark] #${BTN_ID}{background:rgba(255,255,255,.1);color:#f1f1f1}
html[dark] #${BTN_ID}:hover{background:rgba(255,255,255,.2)}
#${BTN_ID} svg[viewBox]:not([fill]){width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
#${BTN_ID} svg,#${DURATION_ID} svg,#${FILTER_ID} svg{flex:0 0 auto;display:block}
#${BTN_ID}:focus-visible,#${DURATION_ID} button:focus-visible,#${FILTER_ID} button:focus-visible,#${FILTER_ID} input:focus-visible,#${TOAST_ID} button:focus-visible{outline:2px solid #065fd4;outline-offset:2px}
html[dark] #${BTN_ID}:focus-visible,html[dark] #${DURATION_ID} button:focus-visible,html[dark] #${FILTER_ID} button:focus-visible,html[dark] #${FILTER_ID} input:focus-visible,html[dark] #${TOAST_ID} button:focus-visible{outline-color:#3ea6ff}
#${TOAST_ID} button:disabled{opacity:.45;cursor:not-allowed}
[${HIDDEN_ATTR}]{display:none!important}
#${BACKDROP_ID}{position:fixed;inset:0;z-index:2147483646;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.7);padding:16px;box-sizing:border-box}
#${TOAST_ID}{position:fixed;right:24px;bottom:24px;left:auto;z-index:2147483647;max-width:calc(100vw - 32px);min-width:280px;padding:14px 16px;border-radius:14px;background:#fff;color:#0f0f0f;box-shadow:0 12px 32px rgba(0,0,0,.22);border:1px solid rgba(0,0,0,.08);font:400 13px/1.4 Roboto,Arial,sans-serif;font-variant-numeric:tabular-nums;display:flex;flex-direction:column;gap:10px;box-sizing:border-box}
html[dark] #${TOAST_ID}{background:#282828;color:#f1f1f1;box-shadow:0 12px 32px rgba(0,0,0,.55);border-color:rgba(255,255,255,.1)}
#${TOAST_ID} .ytc-pt-trow{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
#${TOAST_ID} .ytc-pt-spin{width:14px;height:14px;border:2px solid rgba(128,128,128,.3);border-top-color:#065fd4;border-radius:50%;animation:ytc-pt-rot .8s linear infinite}
html[dark] #${TOAST_ID} .ytc-pt-spin{border-top-color:#3ea6ff}
#${TOAST_ID} .ytc-pt-bar{width:100%;height:4px;border-radius:999px;background:rgba(0,0,0,.1);overflow:hidden}
html[dark] #${TOAST_ID} .ytc-pt-bar{background:rgba(255,255,255,.14)}
#${TOAST_ID} .ytc-pt-bar > span{display:block;height:100%;border-radius:999px;background:#065fd4;transition:width .18s ease}
html[dark] #${TOAST_ID} .ytc-pt-bar > span{background:#3ea6ff}
#${TOAST_ID} button{min-height:32px;padding:0 14px;border:0;border-radius:16px;background:rgba(0,0,0,.07);color:inherit;font:500 12px/1 Roboto,Arial,sans-serif;cursor:pointer;transition:background .15s}
#${TOAST_ID} button:hover{background:rgba(0,0,0,.13)}
html[dark] #${TOAST_ID} button{background:rgba(255,255,255,.12)}
html[dark] #${TOAST_ID} button:hover{background:rgba(255,255,255,.22)}
@keyframes ytc-pt-rot{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){#${TOAST_ID} .ytc-pt-spin{animation:none;display:none}#${TOAST_ID} .ytc-pt-bar > span,#${BTN_ID}{transition:none}}
`;

    function makeSvgIcon(pathD, size = 16) {
      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('width', String(size));
      svg.setAttribute('height', String(size));
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '2');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      const path = document.createElementNS(ns, 'path');
      path.setAttribute('d', pathD);
      svg.append(path);
      return svg;
    }

    const ICON_TOOLS = 'M4 6h16M4 12h10M4 18h7m7-4 2 2 4-4';

    function ensureStyle() {
      if (document.getElementById(STYLE_ID)) return;
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = PT_CSS + pageBarCss('pt', DURATION_ID, FILTER_ID, EMPTY_ID) + toolSheetCss(DIALOG_ID);
      document.head.append(style);
    }

    const clearToast = () => document.getElementById(TOAST_ID)?.remove();

    function showToast({ text, spinner = false, progress = null, actions = [] }) {
      ensureStyle();
      let toast = document.getElementById(TOAST_ID);
      if (!toast) {
        toast = document.createElement('div');
        toast.id = TOAST_ID;
        toast.setAttribute('role', 'status');
        toast.setAttribute('aria-live', 'polite');
        document.body.append(toast);
      }
      toast.textContent = '';

      const head = document.createElement('div');
      head.className = 'ytc-pt-trow';
      if (spinner) {
        const spin = document.createElement('span');
        spin.className = 'ytc-pt-spin';
        spin.setAttribute('aria-hidden', 'true');
        head.append(spin);
      }
      const msg = document.createElement('span');
      msg.textContent = text;
      head.append(msg);
      toast.append(head);

      if (typeof progress === 'number') {
        const bar = document.createElement('div');
        bar.className = 'ytc-pt-bar';
        const fill = document.createElement('span');
        fill.style.width = `${Math.max(0, Math.min(100, progress))}%`;
        bar.append(fill);
        toast.append(bar);
      }

      if (actions.length) {
        const row = document.createElement('div');
        row.className = 'ytc-pt-trow';
        for (const act of actions) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.textContent = act.label;
          btn.addEventListener('click', act.onClick);
          row.append(btn);
        }
        toast.append(row);
      }
    }

    function setBusy(busy) {
      for (const btn of document.querySelectorAll(`#${DIALOG_ID} button, #${FILTER_ID} .ytc-pt-fbtn, #${DURATION_ID} button`)) {
        if (btn.matches('.ytc-close, .ytc-back, [role="tab"]')) continue;
        if (busy) {
          if (!btn.disabled) {
            btn.dataset.ytcPtBusyDisabled = '1';
            btn.disabled = true;
          }
        } else if (btn.dataset.ytcPtBusyDisabled === '1') {
          delete btn.dataset.ytcPtBusyDisabled;
          btn.disabled = false;
        }
      }
    }

    function beginTask(name) {
      if (activeTask) return null;
      const task = { name, stopped: false, cancelled: false, finishNow: false };
      activeTask = task;
      setBusy(true);
      return task;
    }

    function endTask(task) {
      if (activeTask === task) activeTask = null;
      setBusy(false);
    }

    function cancelActiveTask() {
      if (!activeTask) return;
      activeTask.cancelled = true;
      activeTask.stopped = true;
      activeTask = null;
      setBusy(false);
      clearToast();
    }

    async function autoScrollPlaylist(task) {
      let lastCount = getRows().length;
      let stableRounds = 0;
      const updateToast = () => {
        const count = getRows().length;
        showToast({
          text: `Loading videos, ${count} so far`,
          spinner: true,
          actions: [
            { label: 'Finish now', onClick: () => { task.finishNow = true; } },
            { label: 'Cancel', onClick: () => { task.cancelled = true; } },
          ],
        });
      };
      updateToast();

      while (!task.cancelled && !task.finishNow) {
        const total = getTotalPlaylistCount();
        if (total && lastCount >= total) break;
        const continuation = activePlaylistRoot().querySelector('ytd-playlist-video-list-renderer ytd-continuation-item-renderer');
        if (!continuation && stableRounds >= 1) break;
        window.scrollTo(0, document.documentElement.scrollHeight);
        if (continuation) continuation.scrollIntoView({ block: 'end' });
        await sleep(350);
        if (task.cancelled || task.finishNow) break;
        const nowCount = getRows().length;
        if (nowCount > lastCount) {
          lastCount = nowCount;
          stableRounds = 0;
          updateToast();
        } else {
          stableRounds++;
          if (stableRounds >= 2) break;
        }
      }
      if (!task.cancelled && onPlaylistPage()) {
        updateDurationBadge();
        applyFilter();
      }
      return !task.cancelled;
    }

    async function removeViaDomFallback(row) {
      const menuBtn = row.querySelector('ytd-menu-renderer button, #menu button');
      if (!menuBtn) return { ok: false, readOnly: true };
      menuBtn.click();
      let popup = null;
      for (let i = 0; i < 15; i++) {
        popup = [...document.querySelectorAll('ytd-menu-popup-renderer')].find(
          (p) => !isElementHidden(p) && p.querySelectorAll('ytd-menu-service-item-renderer, yt-list-item-view-model').length
        ) || null;
        if (popup) break;
        await sleep(50);
      }
      if (!popup) return { ok: false, readOnly: true };
      const items = [...popup.querySelectorAll('ytd-menu-service-item-renderer, yt-list-item-view-model')];
      let target = items.find((el) => {
        const d = el.data || el.__data?.data;
        const acts = d?.serviceEndpoint?.playlistEditEndpoint?.actions;
        return Array.isArray(acts) && acts.some((a) => String(a?.action || '').includes('REMOVE_VIDEO'));
      });
      if (!target) {
        target = items.find((el) => /remove from|hapus dari/i.test(cleanText(el.textContent)));
      }
      if (!target) {
        document.body.click();
        return { ok: false, readOnly: true };
      }
      target.click();
      for (let i = 0; i < 30; i++) {
        if (!row.isConnected) return { ok: true };
        await sleep(100);
      }
      return { ok: !row.isConnected, readOnly: false };
    }

    async function removeSingleItem(item, listId, requireSetVideoId) {
      const cfg = getYtCfg();
      const sapisid = readCookie('SAPISID') || readCookie('__Secure-3PAPISID');
      const canApi = !!cfg && !!cfgGet(cfg, 'INNERTUBE_API_KEY') && !!cfgGet(cfg, 'INNERTUBE_CONTEXT') && !!sapisid;

      if (canApi) {
        let action = null;
        if (item.setVideoId) {
          action = { action: 'ACTION_REMOVE_VIDEO', setVideoId: item.setVideoId };
        } else if (!requireSetVideoId && item.videoId) {
          action = { action: 'ACTION_REMOVE_VIDEO_BY_VIDEO_ID', removedVideoId: item.videoId };
        }
        if (action) {
          const res = await editPlaylist(listId, [action]);
          if (res.ok) {
            item.row.remove();
            return { ok: true };
          }
          if (res.authError) return { ok: false, readOnly: true };
        }
      }
      return removeViaDomFallback(item.row);
    }

    async function runRemoval(targets, skippedCount, { requireSetVideoId = false } = {}) {
      const listId = currentListId();
      if (isSpecialPlaylist(listId)) {
        showToast({
          text: "This playlist can't be changed.",
          actions: [{ label: 'Close', onClick: clearToast }],
        });
        return;
      }
      if (!targets.length) {
        showToast({
          text: 'No videos to remove.',
          actions: [{ label: 'Close', onClick: clearToast }],
        });
        return;
      }
      const task = beginTask('remove');
      if (!task) return;

      let removed = 0;
      let skipped = skippedCount;
      let readOnly = false;
      const total = targets.length;
      try {
        for (let i = 0; i < total; i++) {
          if (task.stopped || task.cancelled) break;
          const item = targets[i];
          showToast({
            text: `Removing ${i + 1} of ${total}${skipped ? `, ${skipped} skipped` : ''}`,
            progress: Math.round(((i + 1) / total) * 100),
            actions: [{ label: 'Stop', onClick: () => { task.stopped = true; } }],
          });
          if (!item.row.isConnected) {
            skipped++;
            continue;
          }
          const res = await removeSingleItem(item, listId, requireSetVideoId);
          if (res.ok) removed++;
          else if (res.readOnly) {
            readOnly = true;
            break;
          } else skipped++;
          if (!task.stopped && !task.cancelled && i + 1 < total) await sleep(120);
        }
      } finally {
        endTask(task);
      }

      if (task.cancelled || !onPlaylistPage()) return;
      updateDurationBadge();
      applyFilter();
      if (readOnly) {
        showToast({
          text: "This playlist can't be changed.",
          actions: [{ label: 'Close', onClick: clearToast }],
        });
        return;
      }
      showToast({
        text: `Removed ${sheetCount(removed, 'video')}${skipped ? `, ${skipped} skipped` : ''}`,
        actions: [{ label: 'Close', onClick: clearToast }],
      });
    }

    function selectClearTargets(items, mode) {
      const targets = [];
      let skipped = 0;
      for (const it of items) {
        let remove = false;
        if (mode === 'unavailable-only') remove = it.status !== 'available';
        else if (mode === 'skip-unavailable') remove = it.status === 'available';
        else if (mode === 'skip-deleted') remove = it.status !== 'deleted';
        else if (mode === 'skip-private') remove = it.status !== 'private';
        else if (mode === 'none') remove = true;
        if (remove) targets.push(it);
        else skipped++;
      }
      return { targets, skipped };
    }

    function selectDuplicateTargets(items, keepMode) {
      const groups = new Map();
      for (const it of items) {
        if (!it.videoId) continue;
        if (!groups.has(it.videoId)) groups.set(it.videoId, []);
        groups.get(it.videoId).push(it);
      }
      const targets = [];
      for (const list of groups.values()) {
        if (list.length < 2) continue;
        if (keepMode === 'last') {
          for (let i = 0; i < list.length - 1; i++) targets.push(list[i]);
        } else {
          for (let i = 1; i < list.length; i++) targets.push(list[i]);
        }
      }
      return targets;
    }

    function matchKeywordItem(item, query, target) {
      const q = query.trim().toLowerCase();
      if (!q || item.status !== 'available') return false;
      const t = item.title.toLowerCase();
      const c = item.channel.toLowerCase();
      if (target === 'title') return t.includes(q);
      if (target === 'channel') return c.includes(q);
      return t.includes(q) || c.includes(q);
    }

    function extractTitleFromApiPayload(data) {
      if (!data || typeof data !== 'object') return '';
      if (typeof data.title === 'string' && cleanText(data.title)) return cleanText(data.title);
      if (Array.isArray(data.keys)) {
        for (const entry of data.keys) {
          const t =
            entry?.title ||
            entry?.rawdata?.title ||
            entry?.rawdata?.videoDetails?.title ||
            entry?.meta?.title ||
            '';
          if (typeof t === 'string' && cleanText(t)) return cleanText(t);
        }
      }
      if (data.rawdata && typeof data.rawdata.title === 'string' && cleanText(data.rawdata.title)) {
        return cleanText(data.rawdata.title);
      }
      return '';
    }

    function gmGetJson(url) {
      return new Promise((resolve) => {
        if (typeof GM_xmlhttpRequest !== 'function') {
          resolve({ status: 0, data: null });
          return;
        }
        GM_xmlhttpRequest({
          method: 'GET',
          url,
          timeout: RESOLVE_TIMEOUT_MS,
          onload: (res) => {
            let data = null;
            try {
              data = JSON.parse(res.responseText || 'null');
            } catch {
              data = null;
            }
            resolve({ status: res.status, data });
          },
          onerror: () => resolve({ status: 0, data: null }),
          ontimeout: () => resolve({ status: 0, data: null }),
        });
      });
    }

    async function resolveUnavailableTitle(videoId) {
      if (titleCache.has(videoId)) return titleCache.get(videoId);
      const url = `${RESOLVE_URL}${encodeURIComponent(videoId)}?includeRaw=true`;
      let res = await gmGetJson(url);
      if (res.status === 429) {
        await sleep(1200);
        res = await gmGetJson(url);
      }
      const transient = res.status === 0 || res.status === 429 || res.status >= 500;
      const title = res.status >= 200 && res.status < 300 ? extractTitleFromApiPayload(res.data) : '';
      if (!transient) titleCache.set(videoId, title);
      return title;
    }

    function filterItemsByScope(items, scope) {
      if (scope === 'unavailable-all') return items.filter((i) => i.status !== 'available');
      if (scope === 'unavailable-deleted') return items.filter((i) => i.status === 'deleted');
      if (scope === 'unavailable-private') return items.filter((i) => i.status === 'private');
      if (scope === 'available') return items.filter((i) => i.status === 'available');
      if (scope === 'filtered') {
        return items.filter((i) => !i.row.hasAttribute(HIDDEN_ATTR) && !isHiddenByMembers(i.row));
      }
      return items;
    }

    function buildExportContent(items, scope, format, resolvedTitles, withTitles) {
      const listId = currentListId() || 'playlist';
      const date = new Date().toISOString().slice(0, 10);
      const ext = format === 'txt' ? 'txt' : 'md';
      const filename = `youtube-playlist-${scope}-${listId}-${date}.${ext}`;

      if (format === 'txt') {
        const lines = items.filter((i) => i.videoId).map((i) => `https://www.youtube.com/watch?v=${i.videoId}`);
        return { filename, content: lines.join('\n') };
      }

      const groups = {
        available: items.filter((i) => i.status === 'available'),
        deleted: items.filter((i) => i.status === 'deleted'),
        private: items.filter((i) => i.status === 'private'),
        'other-unavailable': items.filter((i) => i.status === 'other-unavailable'),
      };
      const out = [
        `# YouTube Playlist Export (${listId})`,
        '',
        `- Date: ${date}`,
        `- Videos: ${EXPORT_LABELS[scope] || scope}`,
        `- Total: ${items.length} (Available: ${groups.available.length}, Deleted: ${groups.deleted.length}, Private: ${groups.private.length}, Other unavailable: ${groups['other-unavailable'].length})`,
        '',
      ];

      if (groups.available.length) {
        out.push('## Available', '', '| # | Video ID | Title | Channel | YouTube |', '| --- | --- | --- | --- | --- |');
        groups.available.forEach((it, idx) => {
          const url = `https://www.youtube.com/watch?v=${it.videoId}`;
          out.push(`| ${idx + 1} | \`${it.videoId}\` | ${escapePipe(it.title)} | ${escapePipe(it.channel)} | [Link](${url}) |`);
        });
        out.push('');
      }

      for (const [heading, list] of [
        ['Deleted', groups.deleted],
        ['Private', groups.private],
        ['Other unavailable', groups['other-unavailable']],
      ]) {
        if (!list.length) continue;
        out.push(`## ${heading}`, '');
        if (withTitles) {
          out.push('| # | Video ID | Title | YouTube | Wayback Machine |', '| --- | --- | --- | --- | --- |');
        } else {
          out.push('| # | Video ID | YouTube | Wayback Machine |', '| --- | --- | --- | --- |');
        }
        list.forEach((it, idx) => {
          const yt = `https://www.youtube.com/watch?v=${it.videoId}`;
          const wb = `https://web.archive.org/web/*/${yt}`;
          if (withTitles) {
            const found = resolvedTitles.get(it.videoId);
            const titleCell = found ? escapePipe(found) : '*(not found)*';
            out.push(`| ${idx + 1} | \`${it.videoId}\` | ${titleCell} | [Link](${yt}) | [Archive](${wb}) |`);
          } else {
            out.push(`| ${idx + 1} | \`${it.videoId}\` | [Link](${yt}) | [Archive](${wb}) |`);
          }
        });
        out.push('');
      }

      return { filename, content: out.join('\n') };
    }

    function downloadText(filename, content, mime) {
      const blob = new Blob([content], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    async function copyText(text) {
      if (typeof GM_setClipboard === 'function') {
        GM_setClipboard(text, 'text');
        return true;
      }
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        return true;
      }
      return false;
    }

    async function runExport(scope, format, resolveTitles) {
      const task = beginTask('export');
      if (!task) return;

      if (scope !== 'filtered') {
        const ok = await autoScrollPlaylist(task);
        if (!ok) {
          endTask(task);
          clearToast();
          return;
        }
      }
      task.finishNow = false;

      const items = filterItemsByScope(getAllItems(), scope);
      if (!items.length) {
        endTask(task);
        showToast({
          text: 'No videos to export.',
          actions: [{ label: 'Close', onClick: clearToast }],
        });
        return;
      }

      const unavailableItems = items.filter((i) => i.status !== 'available' && i.videoId);
      const shouldResolve = resolveTitles && format === 'md' && unavailableItems.length > 0;
      const resolvedTitles = new Map();
      let foundCount = 0;

      if (shouldResolve) {
        let done = 0;
        const total = unavailableItems.length;
        const queue = [...unavailableItems];
        const updateResolveToast = () => {
          showToast({
            text: `Finding titles ${done} of ${total}, ${foundCount} found`,
            progress: Math.round((done / total) * 100),
            actions: [
              { label: 'Finish now', onClick: () => { task.finishNow = true; } },
              { label: 'Cancel', onClick: () => { task.cancelled = true; } },
            ],
          });
        };
        updateResolveToast();

        const worker = async () => {
          while (queue.length && !task.cancelled && !task.finishNow) {
            const item = queue.shift();
            const title = await resolveUnavailableTitle(item.videoId);
            if (title) {
              resolvedTitles.set(item.videoId, title);
              foundCount++;
            } else {
              resolvedTitles.set(item.videoId, '');
            }
            done++;
            if (!task.cancelled) updateResolveToast();
          }
        };

        const workers = [];
        for (let i = 0; i < Math.min(RESOLVE_CONCURRENCY, total); i++) workers.push(worker());
        await Promise.all(workers);

        if (task.cancelled) {
          endTask(task);
          clearToast();
          return;
        }
      }

      const { filename, content } = buildExportContent(items, scope, format, resolvedTitles, shouldResolve);
      const mime = format === 'txt' ? 'text/plain;charset=utf-8' : 'text/markdown;charset=utf-8';
      endTask(task);

      const summary = shouldResolve
        ? `${sheetCount(items.length, 'video')} ready, ${sheetCount(foundCount, 'title')} found`
        : `${sheetCount(items.length, 'video')} ready`;

      const showReadyToast = (note = '') => {
        showToast({
          text: note ? `${summary} - ${note}` : summary,
          actions: [
            { label: 'Download', onClick: () => downloadText(filename, content, mime) },
            {
              label: 'Copy',
              onClick: async () => {
                try {
                  const ok = await copyText(content);
                  showReadyToast(ok ? 'Copied' : "Couldn't copy. Use Download.");
                } catch {
                  showReadyToast("Couldn't copy. Use Download.");
                }
              },
            },
            { label: 'Close', onClick: clearToast },
          ],
        });
      };
      showReadyToast();
    }

    function extractVideoIdsFromText(text) {
      const ids = [];
      const seen = new Set();
      const add = (id) => {
        if (/^[A-Za-z0-9_-]{11}$/.test(id) && !seen.has(id)) {
          seen.add(id);
          ids.push(id);
        }
      };
      const lines = String(text || '').split(/\r?\n/);
      for (const line of lines) {
        let matched = false;
        for (const m of line.matchAll(/(?:youtube\.com\/watch\?(?:[^\s)|]*&)?v=|youtu\.be\/|youtube\.com\/shorts\/)([A-Za-z0-9_-]{11})/gi)) {
          add(m[1]);
          matched = true;
        }
        if (!matched) {
          for (const m of line.matchAll(/`([A-Za-z0-9_-]{11})`/g)) {
            add(m[1]);
            matched = true;
          }
        }
        if (!matched) {
          const bare = line.trim();
          if (/^[A-Za-z0-9_-]{11}$/.test(bare)) add(bare);
        }
      }
      return ids;
    }

    async function runImport(ids, skipExisting) {
      const listId = currentListId();
      if (isSpecialPlaylist(listId)) {
        showToast({
          text: "This playlist can't be changed.",
          actions: [{ label: 'Close', onClick: clearToast }],
        });
        return;
      }
      if (!ids.length) {
        showToast({
          text: 'No video links found.',
          actions: [{ label: 'Close', onClick: clearToast }],
        });
        return;
      }

      const task = beginTask('import');
      if (!task) return;

      let partialDedupe = false;
      let added = 0;
      let skipped = 0;
      const failed = [];
      let authBlocked = false;
      let cancelled = false;

      try {
        if (skipExisting) {
          const totalKnown = getTotalPlaylistCount();
          if (totalKnown && getRows().length < totalKnown) {
            const ok = await autoScrollPlaylist(task);
            if (!ok) {
              cancelled = true;
              clearToast();
              return;
            }
            if (task.finishNow) partialDedupe = true;
            task.finishNow = false;
          }
        }

        const existing = new Set(getAllItems().map((i) => i.videoId).filter(Boolean));
        const queue = [];
        for (const id of ids) {
          if (skipExisting && existing.has(id)) skipped++;
          else queue.push(id);
        }

        for (let i = 0; i < queue.length; i++) {
          if (task.stopped || task.cancelled) break;
          const videoId = queue[i];
          showToast({
            text: `Adding ${i + 1} of ${queue.length}, ${added} added`,
            progress: Math.round(((i + 1) / queue.length) * 100),
            actions: [{ label: 'Stop', onClick: () => { task.stopped = true; } }],
          });
          const res = await editPlaylist(listId, [{ action: 'ACTION_ADD_VIDEO', addedVideoId: videoId }]);
          if (res.ok) added++;
          else if (res.authError) {
            authBlocked = true;
            break;
          } else failed.push(videoId);
          if (!task.stopped && !task.cancelled && i + 1 < queue.length) await sleep(IMPORT_DELAY_MS);
        }
        cancelled = task.cancelled;
      } finally {
        endTask(task);
      }

      if (cancelled || !onPlaylistPage()) return;

      if (authBlocked) {
        showToast({
          text: "Couldn't add the videos. Sign in, or use a playlist you own.",
          actions: [{ label: 'Close', onClick: clearToast }],
        });
        return;
      }

      const note = partialDedupe ? ' Only loaded videos were checked for copies.' : '';
      const actions = [];
      if (failed.length) {
        actions.push({
          label: 'Copy failed IDs',
          onClick: async () => {
            try {
              await copyText(failed.join('\n'));
            } catch {
              // ignore clipboard failure
            }
          },
        });
      }
      actions.push({ label: 'Reload page', onClick: () => location.reload() });
      actions.push({ label: 'Close', onClick: clearToast });

      showToast({
        text: `Added ${sheetCount(added, 'video')}${skipped ? `, ${skipped} skipped` : ''}${failed.length ? `, ${failed.length} failed` : ''}.${note}`,
        actions,
      });
    }

    function applyFilter() {
      if (!enabled() || !get('playlistShowFilterBar', true)) {
        for (const row of getRows()) row.removeAttribute(HIDDEN_ATTR);
        document.getElementById(EMPTY_ID)?.remove();
        updateDurationBadge();
        return;
      }
      const items = getAllItems();
      const q = filterState.query.trim().toLowerCase();
      const active = isFilterActive();
      const th = get('playlistWatchedThreshold', 80);
      let visible = 0;
      let totalVisiblePool = 0;

      for (const it of items) {
        if (isHiddenByMembers(it.row)) continue;
        totalVisiblePool++;
        let match = true;
        if (filterState.chip === 'available') match = it.status === 'available';
        else if (filterState.chip === 'unwatched') match = it.status === 'available' && it.watchedPct < th;
        else if (filterState.chip === 'watched') match = it.status === 'available' && it.watchedPct >= th;
        else if (filterState.chip === 'unavailable') match = it.status !== 'available';

        if (match && q) {
          if (it.status !== 'available') match = false;
          else if (filterState.target === 'title') match = it.title.toLowerCase().includes(q);
          else if (filterState.target === 'channel') match = it.channel.toLowerCase().includes(q);
          else match = it.title.toLowerCase().includes(q) || it.channel.toLowerCase().includes(q);
        }

        if (match) {
          it.row.removeAttribute(HIDDEN_ATTR);
          visible++;
        } else {
          it.row.setAttribute(HIDDEN_ATTR, '1');
        }
      }

      const bar = document.getElementById(FILTER_ID);
      if (bar) syncFilterBar(bar, 'pt', { query: filterState.query, chip: filterState.chip, active, shown: visible, pool: totalVisiblePool });

      const empty = document.getElementById(EMPTY_ID);
      if (active && totalVisiblePool > 0 && visible === 0) {
        if (!empty && bar) bar.after(buildFilterEmpty(EMPTY_ID, 'No videos match this filter.', resetFilter));
      } else if (empty) {
        empty.remove();
      }

      updateDurationBadge();
    }

    function resetFilter() {
      filterState.query = '';
      filterState.chip = 'all';
      filterState.target = 'both';
      const input = document.getElementById('ytc-pt-filter-input');
      if (input) input.value = '';
      applyFilter();
    }

    function mountFilterBar() {
      const existing = document.getElementById(FILTER_ID);
      if (!enabled() || !get('playlistShowFilterBar', true)) {
        existing?.remove();
        document.getElementById(EMPTY_ID)?.remove();
        filterState.query = '';
        filterState.chip = 'all';
        filterState.target = 'both';
        for (const row of getRows()) row.removeAttribute(HIDDEN_ATTR);
        updateDurationBadge();
        return;
      }
      const root = activePlaylistRoot();
      const listRoot =
        root.querySelector('ytd-playlist-video-list-renderer #contents') ||
        root.querySelector('ytd-playlist-video-list-renderer');
      if (!listRoot) return;
      if (existing && existing.isConnected) {
        if (existing.parentElement !== listRoot.parentElement) listRoot.before(existing);
        applyFilter();
        return;
      }

      ensureStyle();
      const bar = buildFilterBar({
        p: 'pt',
        id: FILTER_ID,
        inputId: 'ytc-pt-filter-input',
        label: 'Search this playlist',
        placeholder: 'Search this playlist',
        chips: [
          ['all', 'All'],
          ['available', 'Available'],
          ['unavailable', 'Unavailable'],
          ['watched', 'Watched'],
          ['unwatched', 'Unwatched'],
        ],
        query: filterState.query,
        chip: filterState.chip,
        onQuery: (value) => {
          filterState.query = value;
          filterState.target = 'both';
          applyFilter();
        },
        onChip: (id) => {
          filterState.chip = id;
          applyFilter();
        },
        onClear: resetFilter,
        actions: [
          { act: 'export-filtered', text: 'Export these', icon: 'down', onClick: () => openDialog('export', null, 'filtered') },
          {
            act: 'remove-filtered',
            text: 'Remove these',
            icon: 'trash',
            onClick: () => {
              const targets = getAllItems().filter((i) => !i.row.hasAttribute(HIDDEN_ATTR) && !isHiddenByMembers(i.row));
              if (!targets.length) {
                showToast({ text: 'No videos to remove.', duration: 2500 });
                return;
              }
              openDialog('cleanup', 'filtered');
            },
          },
        ],
      });
      for (const b of bar.querySelectorAll('[data-act]:not([data-act="reset-filter"])')) b.classList.add('ytc-pt-fbtn');
      listRoot.before(bar);
      applyFilter();
    }

    function computeDurationSummary(items) {
      let totalSec = 0;
      let timedCount = 0;
      for (const it of items) {
        if (typeof it.durationSec === 'number') {
          totalSec += it.durationSec;
          timedCount++;
        }
      }
      return { totalSec, timedCount, count: items.length };
    }

    function findHeaderAnchor() {
      const root = activePlaylistRoot();
      const selectors = [
        'ytd-playlist-header-renderer .metadata-action-bar',
        'ytd-playlist-header-renderer .metadata-wrapper',
        'yt-page-header-view-model .yt-page-header-view-model__page-header-headline-info',
        'yt-page-header-view-model .page-header-view-model-wiz__page-header-headline-info',
        'yt-page-header-view-model .yt-page-header-view-model__page-header-content',
        'yt-page-header-view-model .page-header-view-model-wiz__page-header-content',
        'yt-page-header-renderer .yt-page-header-view-model__page-header-content',
        'yt-page-header-renderer .page-header-view-model-wiz__page-header-content',
      ];
      for (const sel of selectors) {
        for (const el of root.querySelectorAll(sel)) {
          if (!isElementHidden(el)) return el;
        }
      }
      for (const actions of root.querySelectorAll('yt-flexible-actions-view-model')) {
        if (!isElementHidden(actions) && actions.parentElement) return actions.parentElement;
      }
      for (const sel of ['yt-page-header-view-model', 'ytd-playlist-header-renderer', 'yt-page-header-renderer']) {
        for (const el of root.querySelectorAll(sel)) {
          if (!isElementHidden(el)) return el;
        }
      }
      return null;
    }

    function updateDurationBadge() {
      const existing = document.getElementById(DURATION_ID);
      if (!enabled() || !onPlaylistPage() || !get('playlistShowDuration', true)) {
        existing?.remove();
        return;
      }
      const anchor = findHeaderAnchor();
      if (!anchor) return;
      ensureStyle();

      let badge = existing;
      if (!badge) {
        badge = document.createElement('div');
        badge.id = DURATION_ID;
        anchor.append(badge);
      } else if (badge.parentElement !== anchor) {
        anchor.append(badge);
      }

      const all = getAllItems();
      const totalSum = computeDurationSummary(all);
      const totalCount = getTotalPlaylistCount();
      const active = isFilterActive();
      const visibleItems = active
        ? all.filter((i) => !i.row.hasAttribute(HIDDEN_ATTR) && !isHiddenByMembers(i.row))
        : all;
      const shownSum = active ? computeDurationSummary(visibleItems) : totalSum;

      renderDurationLine(badge, {
        p: 'pt',
        fmt: formatDuration,
        totalSec: totalSum.totalSec,
        shownSec: shownSum.totalSec,
        filtered: active,
        shown: shownSum.count,
        untimed: shownSum.count - shownSum.timedCount,
        count: totalSum.count,
        countUntimed: totalSum.count - totalSum.timedCount,
        loaded: all.length,
        total: totalCount || 0,
        busy: !!activeTask,
        onLoadAll: async () => {
          const task = beginTask('load');
          if (!task) return;
          await autoScrollPlaylist(task);
          endTask(task);
          clearToast();
        },
      });
    }

    function mountHeaderButton() {
      if (!enabled()) {
        document.getElementById(BTN_ID)?.remove();
        return;
      }
      const anchor = findHeaderAnchor();
      if (!anchor) return;
      ensureStyle();
      const existing = document.getElementById(BTN_ID);
      const badge = document.getElementById(DURATION_ID);
      const titleTxt = currentListId() === 'WL' ? 'Watch Later Tools' : 'Playlist Tools';
      if (existing) {
        if (existing.lastChild && existing.lastChild.nodeType === 3) {
          if (existing.lastChild.textContent !== titleTxt) existing.lastChild.textContent = titleTxt;
        } else {
          existing.textContent = '';
          existing.append(makeSvgIcon(ICON_TOOLS, 16), document.createTextNode(titleTxt));
        }
        if (existing.parentElement !== anchor) {
          if (badge && badge.parentElement === anchor) anchor.insertBefore(existing, badge);
          else anchor.append(existing);
        }
        return;
      }
      const btn = document.createElement('button');
      btn.id = BTN_ID;
      btn.type = 'button';
      btn.append(makeSvgIcon(ICON_TOOLS, 16), document.createTextNode(titleTxt));
      btn.addEventListener('click', () => openDialog('cleanup'));
      if (badge && badge.parentElement === anchor) anchor.insertBefore(btn, badge);
      else anchor.append(btn);
    }

    function closeDialog() {
      document.removeEventListener('keydown', onDialogKey, true);
      sheet = null;
      const backdrop = document.getElementById(BACKDROP_ID);
      if (backdrop) {
        backdrop.remove();
        unlockPageScroll();
      }
      if (lastTrigger && lastTrigger.isConnected) lastTrigger.focus();
      lastTrigger = null;
    }

    function onDialogKey(e) {
      if (e.key === 'Escape') {
        // The number box next to a slider uses Escape to undo its own typing
        if (document.activeElement?.matches('.ytc-num')) return;
        e.stopPropagation();
        // Like the settings panel: Escape on an action page goes back to the list first
        if (sheet && sheet.view) sheet.back();
        else closeDialog();
        return;
      }
      if (e.key !== 'Tab') return;
      const dlg = document.getElementById(DIALOG_ID);
      if (!dlg) return;
      const items = [...dlg.querySelectorAll('button:not([hidden]):not(:disabled), input:not([hidden]):not(:disabled), select:not([hidden]):not(:disabled), textarea:not([hidden]):not(:disabled)')].filter((el) => el.tabIndex >= 0 && !el.closest('[hidden]'));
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

    const CLEAR_LABELS = {
      'unavailable-only': ['Unavailable videos', 'Deleted and private videos.'],
      'skip-unavailable': ['Available videos', 'Videos that still play.'],
      'skip-deleted': ['All except deleted', 'Every loaded video but deleted ones.'],
      'skip-private': ['All except private', 'Every loaded video but private ones.'],
      none: ['Everything', 'Every loaded video.'],
    };
    const EXPORT_LABELS = {
      'unavailable-all': 'Unavailable',
      'unavailable-deleted': 'Deleted',
      'unavailable-private': 'Private',
      available: 'Available',
      all: 'All',
      filtered: 'Filtered',
    };
    const KW_TARGETS = [
      ['both', 'Title and channel'],
      ['title', 'Title'],
      ['channel', 'Channel'],
    ];

    let sheet = null;

    function openDialog(initialTab = 'cleanup', initialView = null, initialExportScope = null) {
      if (document.getElementById(BACKDROP_ID)) closeDialog();
      lastTrigger = document.activeElement;
      ensureStyle();

      const dlgTitle = currentListId() === 'WL' ? 'Watch Later Tools' : 'Playlist Tools';
      const listName = currentListId() === 'WL' ? 'Watch Later' : 'This playlist';
      let kwQuery = '';
      let kwTarget = 'both';
      let dupKeep = 'first';
      let dupChecked = false;
      let importText = '';
      let importFile = '';
      let exportScope = initialExportScope || get('playlistExportScope', 'unavailable-all');
      if (exportScope === 'filtered' && !isFilterActive()) exportScope = 'unavailable-all';

      const backdrop = document.createElement('div');
      backdrop.id = BACKDROP_ID;
      let bdDown = false;
      backdrop.addEventListener('mousedown', (e) => {
        bdDown = e.target === backdrop;
      });
      backdrop.addEventListener('click', (e) => {
        if (bdDown && e.target === backdrop) closeDialog();
        bdDown = false;
      });

      const dialog = document.createElement('div');
      dialog.id = DIALOG_ID;
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.setAttribute('aria-label', dlgTitle);
      dialog.tabIndex = -1;
      backdrop.append(dialog);
      document.body.append(backdrop);
      lockPageScroll();
      document.addEventListener('keydown', onDialogKey, true);

      const loadState = () => {
        const items = getAllItems();
        const total = getTotalPlaylistCount();
        return { items, total, partial: !!total && items.length < total };
      };
      const loadedNote = (st, fallback) => (st.partial ? `In the ${st.items.length} loaded so far` : fallback);
      const removeConfirm = (n, all, st) => ({
        title: all ? `Click again to remove all ${sheetCount(n, 'video')}` : `Click again to remove ${sheetCount(n, 'video')}`,
        note: all && !st.partial ? `${listName} will be empty. This cannot be undone.` : 'This cannot be undone.',
      });
      const hiddenWarn = (show) =>
        sheetWarn('Unavailable videos are hidden on this page. Turn on "Show unavailable videos" in the playlist menu first.', show);
      const dupTargets = () => selectDuplicateTargets(getAllItems(), dupKeep);
      const isDupChecked = (st) => dupChecked || (!!st.total && st.items.length >= st.total);
      const filteredItems = () => getAllItems().filter((i) => !i.row.hasAttribute(HIDDEN_ATTR) && !isHiddenByMembers(i.row));
      const statusTargets = (items) => selectClearTargets(items, get('playlistClearMode', 'unavailable-only'));
      const watchedTargets = (items) => {
        const th = get('playlistWatchedThreshold', 80);
        return items.filter((i) => i.status === 'available' && i.watchedPct >= th);
      };

      async function loadAll() {
        const task = beginTask('load');
        if (!task) return;
        await autoScrollPlaylist(task);
        endTask(task);
        clearToast();
        if (sheet && dialog.isConnected) sheet.render();
      }

      function drawCleanup(st) {
        if (st.partial) dialog.append(sheetLoadRow(st.items.length, st.total, loadAll));
        const status = statusTargets(st.items).targets.length;
        const mode = get('playlistClearMode', 'unavailable-only');
        dialog.append(sheetSection('Remove'));
        sheet.nav('By status', status ? (mode === 'unavailable-only' ? `${status} unavailable` : sheetCount(status, 'video')) : 'None', 'status');
        const watched = watchedTargets(st.items).length;
        sheet.nav('Watched', watched ? `${watched} watched` : 'None', 'watched');
        const dups = isDupChecked(st) ? dupTargets().length : -1;
        sheet.nav('Duplicates', dups < 0 ? 'Checks all' : dups ? sheetCount(dups, 'extra copy', 'extra copies') : 'None', 'dup');
        const kw = kwQuery.trim() ? st.items.filter((i) => matchKeywordItem(i, kwQuery, kwTarget)).length : -1;
        sheet.nav('By keyword', kw < 0 ? 'Type a keyword' : kw ? sheetCount(kw, 'match', 'matches') : 'None', 'keyword');
        if (isFilterActive()) {
          const n = filteredItems().length;
          sheet.nav('Filtered videos', n ? String(n) : 'None', 'filtered');
        }
        dialog.append(sheetSection('On this page'));
        dialog.append(
          sheetToggle('ytc-pt-show-filter', 'Search and filter bar', !!get('playlistShowFilterBar', true), (on) => {
            put('playlistShowFilterBar', on);
            mountFilterBar();
          }),
          sheetToggle('ytc-pt-show-dur', 'Duration badge', !!get('playlistShowDuration', true), (on) => {
            put('playlistShowDuration', on);
            updateDurationBadge();
          })
        );
      }

      function drawStatus() {
        dialog.append(sheetDesc('Removes videos by what YouTube shows for them, like deleted or private.'));
        const mode = get('playlistClearMode', 'unavailable-only');
        const options = CLEAR_MODES.map(([v]) => [v, CLEAR_LABELS[v][0]]);
        const row = controlRow('ytc-pt-clear-mode', 'Remove', selectControl('ytc-pt-clear-mode', options, mode, 'unavailable-only', (v) => {
          put('playlistClearMode', v);
          row.querySelector('.ytc-ctl-sub').textContent = CLEAR_LABELS[v][1];
          warn.hidden = !(v !== 'skip-unavailable' && hasUnavailableHiddenBanner());
          sheet.refresh();
        }), { sub: CLEAR_LABELS[mode][1] });
        const warn = hiddenWarn(mode !== 'skip-unavailable' && hasUnavailableHiddenBanner());
        dialog.append(row, warn);
        sheet.foot(() => {
          const st = loadState();
          const m = get('playlistClearMode', 'unavailable-only');
          const { targets, skipped } = selectClearTargets(st.items, m);
          const n = targets.length;
          return {
            title: n ? sheetCount(n, 'video') : 'No videos',
            note: loadedNote(st, CLEAR_LABELS[m][0]),
            label: 'Remove',
            icon: 'trash',
            disabled: !n,
            confirm: removeConfirm(n, m === 'none', st),
            run: () => {
              closeDialog();
              runRemoval(targets, skipped);
            },
          };
        });
      }

      function drawWatched() {
        dialog.append(sheetDesc('Removes videos you watched past the mark.'));
        const row = { min: 10, max: 100, label: 'Counts as watched at' };
        dialog.append(controlRow('ytc-pt-threshold', row.label, sliderControl('ytc-pt-threshold', row, get('playlistWatchedThreshold', 80), (v) => {
          put('playlistWatchedThreshold', v);
          sheet.refresh();
        }), { stacked: true }));
        sheet.foot(() => {
          const st = loadState();
          const targets = watchedTargets(st.items);
          const n = targets.length;
          return {
            title: n ? sheetCount(n, 'video') : 'No videos',
            note: loadedNote(st, `Watched ${get('playlistWatchedThreshold', 80)}% or more`),
            label: 'Remove',
            icon: 'trash',
            disabled: !n,
            confirm: removeConfirm(n, false, st),
            run: () => {
              closeDialog();
              runRemoval(targets, st.items.length - n);
            },
          };
        });
      }

      function drawDuplicates() {
        dialog.append(sheetDesc('Removes extra copies of the same video. Checks the whole playlist first.'));
        dialog.append(controlRow('ytc-pt-dup-keep', 'Keep', selectControl('ytc-pt-dup-keep', [['first', 'First copy'], ['last', 'Last copy']], dupKeep, 'first', (v) => {
          dupKeep = v;
          sheet.refresh();
        })));
        sheet.foot(() => {
          const st = loadState();
          if (!isDupChecked(st)) {
            return { title: 'Not checked yet', note: 'Loads the whole playlist first.', label: 'Remove', icon: 'trash', run: scanDuplicates };
          }
          const targets = dupTargets();
          const n = targets.length;
          return {
            title: n ? sheetCount(n, 'extra copy', 'extra copies') : 'No duplicates',
            note: dupKeep === 'last' ? 'The last copy stays.' : 'The first copy stays.',
            label: 'Remove',
            icon: 'trash',
            disabled: !n,
            confirm: { title: `Click again to remove ${sheetCount(n, 'copy', 'copies')}`, note: 'This cannot be undone.' },
            run: () => {
              closeDialog();
              runRemoval(targets, getAllItems().length - n, { requireSetVideoId: true });
            },
          };
        });
      }

      // The first click loads everything and counts; the button then asks for the second click
      async function scanDuplicates() {
        const task = beginTask('dup-scan');
        if (!task) return;
        let ok = false;
        try {
          ok = await autoScrollPlaylist(task);
        } finally {
          endTask(task);
          clearToast();
        }
        if (!ok || !onPlaylistPage()) return;
        dupChecked = true;
        if (!dialog.isConnected) {
          const keep = dupKeep;
          openDialog('cleanup', 'dup');
          sheet.setDup(keep);
        }
        if (dupTargets().length) sheet.arm();
        else sheet.refresh();
      }

      function drawKeyword() {
        dialog.append(sheetDesc('Removes videos whose title or channel has the keyword. Only videos that still play are checked.'));
        dialog.append(sheetInput('ytc-pt-kw-input', 'Keyword', kwQuery, 'Title or channel contains', (v) => {
          kwQuery = v;
          highlight.disabled = !kwQuery.trim();
          sheet.refresh();
        }));
        dialog.append(controlRow('ytc-pt-kw-target', 'Search in', selectControl('ytc-pt-kw-target', KW_TARGETS, kwTarget, 'both', (v) => {
          kwTarget = v;
          sheet.refresh();
        })));
        const acts = document.createElement('div');
        acts.className = 'ytc-acts';
        const highlight = sheetPill('Highlight on page', 'eye');
        highlight.disabled = !kwQuery.trim();
        highlight.addEventListener('click', () => {
          if (!get('playlistShowFilterBar', true)) put('playlistShowFilterBar', true);
          filterState.query = kwQuery;
          filterState.target = kwTarget;
          filterState.chip = 'all';
          mountFilterBar();
          const bar = document.getElementById(FILTER_ID);
          if (bar) {
            const inp = bar.querySelector('input[type="search"]');
            if (inp) inp.value = kwQuery;
            for (const c of bar.querySelectorAll('.ytc-pt-chip')) {
              c.setAttribute('aria-pressed', String(c.dataset.chip === 'all'));
            }
          }
          applyFilter();
          closeDialog();
        });
        acts.append(highlight);
        dialog.append(acts);
        sheet.foot(() => {
          const st = loadState();
          const q = kwQuery.trim();
          const targets = q ? st.items.filter((i) => matchKeywordItem(i, kwQuery, kwTarget)) : [];
          const n = targets.length;
          return {
            title: !q ? 'Type a keyword' : n ? sheetCount(n, 'video') : 'No matches',
            note: q ? loadedNote(st, `Match "${q}"`) : '',
            label: 'Remove',
            icon: 'trash',
            disabled: !n,
            confirm: removeConfirm(n, false, st),
            run: () => {
              closeDialog();
              runRemoval(targets, st.items.length - n);
            },
          };
        });
      }

      function drawFiltered() {
        dialog.append(sheetDesc('Removes the videos the page filter shows now. Hidden videos stay.'));
        sheet.foot(() => {
          const targets = filteredItems();
          const n = targets.length;
          return {
            title: n ? sheetCount(n, 'video') : 'No videos',
            note: 'Shown by the page filter',
            label: 'Remove',
            icon: 'trash',
            disabled: !n,
            confirm: removeConfirm(n, false, loadState()),
            run: () => {
              closeDialog();
              runRemoval(targets, 0);
            },
          };
        });
      }

      function drawExport(st) {
        dialog.append(sheetDesc('Saves the list as a file. Loads the whole playlist first, except for Filtered.'));
        const options = EXPORT_SCOPES.filter(([v]) => v !== 'filtered' || isFilterActive()).map(([v]) => [v, EXPORT_LABELS[v]]);
        const unavailHidden = (scope) => scope !== 'available' && hasUnavailableHiddenBanner();
        dialog.append(controlRow('ytc-pt-export-scope', 'Videos', selectControl('ytc-pt-export-scope', options, exportScope, 'unavailable-all', (v) => {
          exportScope = v;
          if (v !== 'filtered') put('playlistExportScope', v);
          warn.hidden = !unavailHidden(v);
          sheet.refresh();
        })));
        dialog.append(controlRow('ytc-pt-export-fmt', 'Format', segmentedControl('ytc-pt-export-fmt', [['md', 'Markdown'], ['txt', 'URLs']], get('playlistExportFormat', 'md'), (v) => {
          put('playlistExportFormat', v);
          sheet.refresh();
        })));
        dialog.append(sheetToggle('ytc-pt-resolve-titles', 'Find titles of unavailable videos', !!get('playlistResolveTitles', false), (on) => {
          put('playlistResolveTitles', on);
        }, 'Markdown only. Looks them up on findyoutubevideo.com.'));
        const warn = hiddenWarn(unavailHidden(exportScope));
        dialog.append(warn);
        sheet.foot(() => {
          const now = loadState();
          const n = filterItemsByScope(now.items, exportScope).length;
          const fmt = get('playlistExportFormat', 'md');
          return {
            title: now.partial && exportScope !== 'filtered' ? `${n} loaded so far` : sheetCount(n, 'video'),
            note: fmt === 'txt' ? 'Text file with links (.txt)' : 'Markdown file (.md)',
            label: 'Export',
            icon: 'down',
            primary: true,
            run: () => {
              const rv = !!get('playlistResolveTitles', false);
              closeDialog();
              runExport(exportScope, fmt, rv);
            },
          };
        });
      }

      function drawImport() {
        dialog.append(sheetDesc('Adds videos from a file or from pasted links.'));
        const fileRow = document.createElement('div');
        fileRow.className = 'ytc-ctl';
        const fileText = rowText('span', 'File', importFile || 'No file chosen');
        const fileIn = document.createElement('input');
        fileIn.id = 'ytc-pt-import-file';
        fileIn.type = 'file';
        fileIn.hidden = true;
        fileIn.accept = '.md,.txt,text/plain,text/markdown';
        const choose = sheetPill('Choose file', 'up');
        choose.setAttribute('aria-describedby', 'ytc-pt-import-file-name');
        fileText.lastChild.id = 'ytc-pt-import-file-name';
        choose.addEventListener('click', () => fileIn.click());
        fileIn.addEventListener('change', async () => {
          const f = fileIn.files?.[0];
          if (!f) return;
          importText = await f.text();
          importFile = f.name;
          fileText.lastChild.textContent = f.name;
          dialog.querySelector('#ytc-pt-import-text').value = importText;
          sheet.refresh();
        });
        fileRow.append(fileText, choose, fileIn);
        dialog.append(fileRow);
        dialog.append(sheetInput('ytc-pt-import-text', 'Or paste links or video IDs', importText, 'https://www.youtube.com/watch?v=...', (v) => {
          importText = v;
          sheet.refresh();
        }, { multiline: true }));
        dialog.append(sheetToggle('ytc-pt-import-skip', 'Skip videos already here', !!get('playlistImportSkipExisting', true), (on) => {
          put('playlistImportSkipExisting', on);
          sheet.refresh();
        }));
        sheet.foot(() => {
          const ids = extractVideoIdsFromText(importText);
          if (!ids.length) return { title: 'Nothing to import yet', note: 'No video links found.', label: 'Import', icon: 'up', primary: true, disabled: true, run: () => {} };
          const skip = !!get('playlistImportSkipExisting', true);
          const existing = new Set(getAllItems().map((i) => i.videoId).filter(Boolean));
          const inList = ids.filter((id) => existing.has(id)).length;
          const toAdd = skip ? ids.length - inList : ids.length;
          return {
            title: toAdd ? `${sheetCount(toAdd, 'video')} to add` : 'Nothing new to add',
            note: `${ids.length} found, ${inList} already here`,
            label: 'Import',
            icon: 'up',
            primary: true,
            disabled: !toAdd,
            confirm: { title: `Click again to import ${sheetCount(toAdd, 'video')}`, note: `Into ${listName === 'This playlist' ? 'this playlist' : listName}` },
            run: () => {
              closeDialog();
              runImport(ids, skip);
            },
          };
        });
      }

      const VIEW_TITLES = {
        status: 'Remove by status',
        watched: 'Remove watched',
        dup: 'Remove duplicates',
        keyword: 'Remove by keyword',
        filtered: 'Remove filtered',
      };

      sheet = createToolSheet(dialog, {
        title: dlgTitle,
        tabs: [
          ['cleanup', 'Clean up'],
          ['export', 'Export'],
          ['import', 'Import'],
        ],
        onClose: closeDialog,
        afterDraw: () => setBusy(!!activeTask),
        draw: (sh) => {
          sh.top(VIEW_TITLES[sh.view]);
          const st = loadState();
          if (sh.view === 'status') drawStatus();
          else if (sh.view === 'watched') drawWatched();
          else if (sh.view === 'dup') drawDuplicates();
          else if (sh.view === 'keyword') drawKeyword();
          else if (sh.view === 'filtered') drawFiltered();
          else if (sh.tab === 'export') drawExport(st);
          else if (sh.tab === 'import') drawImport();
          else drawCleanup(st);
        },
      });
      sheet.setDup = (keep) => {
        dupKeep = keep;
        dupChecked = true;
      };
      sheet.tab = initialTab;
      sheet.view = initialView;
      sheet.render(initialView ? '.ytc-back' : '[role="tab"][aria-selected="true"]');
    }

    openPlaylistToolsDialog = () => {
      if (!enabled()) return;
      if (!onPlaylistPage()) {
        showToast({
          text: 'Open a playlist to use Playlist Tools.',
          actions: [{ label: 'Close', onClick: clearToast }],
        });
        return;
      }
      openDialog('cleanup');
    };

    let retryTimer = 0;
    let retryTries = 0;

    function teardownPageUi() {
      cancelActiveTask();
      closeDialog();
      clearTimeout(retryTimer);
      retryTimer = 0;
      retryTries = 0;
      if (listObserver) {
        listObserver.disconnect();
        listObserver = null;
      }
      clearTimeout(mountTimer);
      document.getElementById(BTN_ID)?.remove();
      document.getElementById(DURATION_ID)?.remove();
      document.getElementById(FILTER_ID)?.remove();
      document.getElementById(EMPTY_ID)?.remove();
      for (const row of getRows()) row.removeAttribute(HIDDEN_ATTR);
    }

    function observeList() {
      if (listObserver) listObserver.disconnect();
      const root = activePlaylistRoot().querySelector('ytd-playlist-video-list-renderer');
      if (!root) return false;
      listObserver = new MutationObserver(() => {
        clearTimeout(mountTimer);
        mountTimer = setTimeout(() => {
          if (!enabled() || !onPlaylistPage()) return;
          mountHeaderButton();
          mountFilterBar();
          updateDurationBadge();
          applyFilter();
        }, 200);
      });
      listObserver.observe(root, { childList: true, subtree: true });
      return true;
    }

    function syncPage() {
      clearTimeout(retryTimer);
      retryTimer = 0;
      if (!enabled() || !onPlaylistPage()) {
        teardownPageUi();
        return;
      }
      mountHeaderButton();
      mountFilterBar();
      updateDurationBadge();
      const hasList = observeList();
      const hasBtn = Boolean(document.getElementById(BTN_ID));
      if ((!hasList || !hasBtn) && retryTries < 12) {
        retryTries++;
        retryTimer = setTimeout(syncPage, 300);
      } else {
        retryTries = 0;
      }
    }

    document.addEventListener('yt-navigate-finish', () => {
      cancelActiveTask();
      closeDialog();
      retryTries = 0;
      filterState.query = '';
      filterState.chip = 'all';
      filterState.target = 'both';
      syncPage();
    });
    window.addEventListener('popstate', () => { retryTries = 0; syncPage(); });
    document.addEventListener('ytc-change', () => { retryTries = 0; syncPage(); });

    syncPage();
  }

  // ---------- liked videos tools ----------

  {
    const enabled = () => isTop && featureOn('likedTools');
    const onLikedPage = () =>
      location.pathname === '/playlist' && new URLSearchParams(location.search).get('list') === 'LL';

    const STYLE_ID = 'ytc-lt-style';
    const BTN_ID = 'ytc-lt-open-btn';
    const DURATION_ID = 'ytc-lt-duration-badge';
    const FILTER_ID = 'ytc-lt-filter-bar';
    const EMPTY_ID = 'ytc-lt-empty-state';
    const BACKDROP_ID = 'ytc-lt-backdrop';
    const DIALOG_ID = 'ytc-lt-dialog';
    const TOAST_ID = 'ytc-lt-toast';
    const HIDDEN_ATTR = 'data-ytc-lt-hidden';

    const UNLIKE_DELAY_MS = 350;
    const COPY_DELAY_MS = 400;
    const RESOLVE_CONCURRENCY = 3;
    const RESOLVE_TIMEOUT_MS = 22000;
    const SCROLL_STALL_ROUNDS = 4;
    const SCROLL_WAIT_MS = 650;

    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const cleanText = (s) => (s || '').replace(/\s+/g, ' ').trim();

    const CLEAR_MODES = [
      ['unavailable-only', 'Unlike unavailable only'],
      ['unavailable-deleted', 'Unlike deleted only'],
      ['unavailable-private', 'Unlike private only'],
      ['skip-unavailable', 'Skip unavailable (unlike available)'],
      ['skip-deleted', 'Skip deleted'],
      ['skip-private', 'Skip private'],
      ['none', 'Unlike all'],
    ];

    const resolvedTitleCache = new Map();
    let activeTask = null;
    let lastTrigger = null;
    let filterState = { query: '', chip: 'all', target: 'both' };
    let pageObserver = null;
    let mountTimer = 0;

    const LT_SVG_NS = 'http://www.w3.org/2000/svg';

    function makeSvgIcon(pathD, size = 16) {
      const svg = document.createElementNS(LT_SVG_NS, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('width', String(size));
      svg.setAttribute('height', String(size));
      svg.setAttribute('fill', 'currentColor');
      svg.setAttribute('aria-hidden', 'true');
      const path = document.createElementNS(LT_SVG_NS, 'path');
      path.setAttribute('d', pathD);
      svg.append(path);
      return svg;
    }

    function isElementHidden(el) {
      for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
        if (cur.hasAttribute('hidden')) return true;
        if (getComputedStyle(cur).display === 'none') return true;
      }
      return false;
    }

    function activeLikedRoot() {
      for (const page of document.querySelectorAll('ytd-browse[page-subtype="playlist"]')) {
        if (!isElementHidden(page)) return page;
      }
      return document;
    }

    const isHiddenByMembers = (row) =>
      row.hasAttribute('data-ytc-off') || row.hasAttribute('data-ytmp-hidden') || row.hasAttribute('data-ytqp-member-off');

    function parseDurationSeconds(text) {
      const clean = cleanText(text);
      if (!clean || /live|shorts|upcoming|premiere/i.test(clean)) return null;
      const m = clean.match(/(\d+(?::\d{1,2}){1,2})/);
      if (!m) return null;
      const parts = m[1].split(':').map((p) => Number.parseInt(p, 10));
      if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
      if (parts.length === 2) return parts[0] * 60 + parts[1];
      if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
      return null;
    }

    function formatDuration(totalSec) {
      const sec = Math.max(0, Math.round(totalSec));
      const h = Math.floor(sec / 3600);
      const m = Math.floor((sec % 3600) / 60);
      const s = sec % 60;
      if (h > 0) return `${h}h ${m}m ${s}s`;
      if (m > 0) return `${m}m ${s}s`;
      return `${s}s`;
    }

    function extractVideoInfoFromRow(row) {
      const links = row.querySelectorAll('a[href*="/watch?v="], a[href*="/shorts/"]');
      for (const link of links) {
        const href = link.getAttribute('href') || '';
        const shortMatch = href.match(/\/shorts\/([A-Za-z0-9_-]{11})/);
        if (shortMatch) return { videoId: shortMatch[1], isShort: true };
        const watchMatch = href.match(/[?&]v=([A-Za-z0-9_-]{11})/);
        if (watchMatch) return { videoId: watchMatch[1], isShort: false };
      }
      const dataId = row.data?.videoId || row.__data?.data?.videoId || '';
      return { videoId: String(dataId || ''), isShort: row.tagName.toLowerCase() === 'ytm-shorts-lockup-view-model' };
    }

    const LT_DELETED_RE = /^\[(deleted video|video dihapus|video yang dihapus|geloeschtes video|gelöschtes video|vidéo supprimée|video eliminado|vídeo excluído|削除された動画|삭제된 동영상|已删除的视频|已刪除的影片)\]$/i;
    const LT_PRIVATE_RE = /^\[(private video|video pribadi|privates video|vidéo privée|video privado|vídeo privado|非公開動画|비공개 동영상|私享视频|私人影片)\]$/i;

    function classifyStatus(rawTitle, row) {
      const cleaned = cleanText(rawTitle);
      const lower = cleaned.toLowerCase();
      if (!lower) return 'unavailable';
      if (LT_DELETED_RE.test(cleaned) || lower === 'deleted video') return 'deleted';
      if (LT_PRIVATE_RE.test(cleaned) || lower === 'private video') return 'private';
      if (lower === '[unavailable video]' || lower === '[video tidak tersedia]') return 'unavailable';
      const d = row?.data || row?.__data?.data;
      if (d && d.isPlayable === false) return 'unavailable';
      return 'available';
    }

    function readRow(row) {
      const { videoId, isShort } = extractVideoInfoFromRow(row);
      const titleEl =
        row.querySelector('a#video-title') ||
        row.querySelector('a.yt-lockup-metadata-view-model__title') ||
        row.querySelector('a.yt-lockup-metadata-view-model-wiz__title') ||
        row.querySelector('h3 a') ||
        row.querySelector('#video-title') ||
        row.querySelector('h3');
      const rawTitle = cleanText(titleEl?.textContent || titleEl?.getAttribute?.('title') || titleEl?.getAttribute?.('aria-label') || '');
      const status = classifyStatus(rawTitle, row);

      const channelEl =
        row.querySelector('ytd-channel-name a') ||
        row.querySelector('ytd-channel-name') ||
        row.querySelector('yt-content-metadata-view-model a') ||
        row.querySelector('.yt-content-metadata-view-model__metadata-row a') ||
        row.querySelector('.yt-content-metadata-view-model-wiz__metadata-row span') ||
        row.querySelector('#channel-name');
      const channel = cleanText(channelEl?.textContent || '');

      let durationSec = null;
      const badgeEls = row.querySelectorAll(
        'ytd-thumbnail-overlay-time-status-renderer, badge-shape .badge-shape-wiz__text, yt-thumbnail-badge-view-model .badge-shape-wiz__text, .yt-badge-shape__text, badge-shape'
      );
      for (const el of badgeEls) {
        const parsed = parseDurationSeconds(el.textContent);
        if (parsed !== null) {
          durationSec = parsed;
          break;
        }
      }

      const progressEl =
        row.querySelector('ytd-thumbnail-overlay-resume-playback-renderer #progress') ||
        row.querySelector('yt-thumbnail-overlay-progress-bar-view-model .ytThumbnailOverlayProgressBarHostWatchedProgressBarSegment') ||
        row.querySelector('#progress');
      let watchedPct = 0;
      if (progressEl) {
        const m = (progressEl.style?.width || progressEl.getAttribute('style') || '').match(/([\d.]+)%/);
        if (m) watchedPct = Math.min(100, Math.max(0, Number.parseFloat(m[1])));
      }

      return {
        row,
        videoId,
        isShort,
        status,
        title: status === 'available' ? rawTitle : '',
        rawTitle,
        channel: status === 'available' ? channel : '',
        durationSec,
        watchedPct,
      };
    }

    function getRows() {
      const root = activeLikedRoot();
      const candidates = root.querySelectorAll(
        'ytd-playlist-video-renderer, ytd-video-renderer, ytd-rich-item-renderer, yt-lockup-view-model, ytm-shorts-lockup-view-model'
      );
      const out = [];
      for (const el of candidates) {
        if (el.parentElement?.closest('ytd-playlist-video-renderer, ytd-video-renderer, ytd-rich-item-renderer')) continue;
        if (el.closest('ytd-playlist-header-renderer, yt-page-header-renderer, yt-page-header-view-model')) continue;
        const tag = el.tagName.toLowerCase();
        if (tag === 'ytd-rich-item-renderer' || tag === 'yt-lockup-view-model') {
          const hasLink = el.querySelector('a[href*="/watch?v="], a[href*="/shorts/"]');
          const hasTitle = el.querySelector('#video-title, h3');
          if (!hasLink && !hasTitle) continue;
        }
        out.push(el);
      }
      return out;
    }

    const getAllItems = () => getRows().map(readRow);

    function getTotalLikedCount() {
      const candidates = activeLikedRoot().querySelectorAll(
        'ytd-playlist-header-renderer .metadata-stats, yt-page-header-view-model yt-content-metadata-view-model, yt-page-header-renderer yt-content-metadata-view-model, #stats yt-formatted-string, .yt-page-header-view-model__page-header-headline-info, .page-header-view-model-wiz__page-header-headline-info'
      );
      for (const el of candidates) {
        if (isElementHidden(el)) continue;
        const text = cleanText(el.textContent);
        const m = text.match(/([\d,.\s]+)\s+video/i);
        if (m) {
          const n = Number(m[1].replace(/[,.\s]/g, ''));
          if (Number.isFinite(n) && n > 0) return n;
        }
      }
      return null;
    }

    function hasUnavailableHiddenBanner() {
      const banners = activeLikedRoot().querySelectorAll(
        'ytd-alert-with-button-renderer, ytd-message-renderer, #alerts, .ytd-playlist-video-list-renderer'
      );
      for (const el of banners) {
        if (isElementHidden(el)) continue;
        const t = cleanText(el.textContent).toLowerCase();
        if (t.includes('unavailable videos are hidden') || t.includes('video yang tidak tersedia disembunyikan')) {
          return true;
        }
      }
      return false;
    }

    function selectClearTargets(items, mode) {
      const targets = [];
      let skipped = 0;
      for (const it of items) {
        let remove = false;
        if (mode === 'unavailable-only') remove = it.status !== 'available';
        else if (mode === 'unavailable-deleted') remove = it.status === 'deleted';
        else if (mode === 'unavailable-private') remove = it.status === 'private';
        else if (mode === 'skip-unavailable') remove = it.status === 'available';
        else if (mode === 'skip-deleted') remove = it.status !== 'deleted';
        else if (mode === 'skip-private') remove = it.status !== 'private';
        else if (mode === 'none') remove = true;
        if (remove) targets.push(it);
        else skipped++;
      }
      return { targets, skipped };
    }

    function matchKeywordItem(item, query, target) {
      const q = query.trim().toLowerCase();
      if (!q) return false;
      if (item.status !== 'available') return false;
      const t = item.title.toLowerCase();
      const c = item.channel.toLowerCase();
      if (target === 'title') return t.includes(q);
      if (target === 'channel') return c.includes(q);
      return t.includes(q) || c.includes(q);
    }

    function getYtCfg() {
      const win = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
      const cfg = win?.ytcfg;
      if (!cfg) return {};
      const readCfg = (k) => (typeof cfg.get === 'function' ? cfg.get(k) : cfg.data_?.[k]);
      return {
        apiKey: readCfg('INNERTUBE_API_KEY') || '',
        context: readCfg('INNERTUBE_CONTEXT') || null,
        clientName: readCfg('INNERTUBE_CLIENT_NAME') || '1',
        clientVersion: readCfg('INNERTUBE_CLIENT_VERSION') || '',
        sessionIndex: readCfg('SESSION_INDEX'),
        pageId: readCfg('DELEGATED_SESSION_ID') || '',
      };
    }

    function readSapisidCookie() {
      const cookies = document.cookie || '';
      for (const name of ['SAPISID', '__Secure-3PAPISID', '__Secure-1PAPISID']) {
        const m = cookies.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
        if (m) return decodeURIComponent(m[1]);
      }
      return '';
    }

    async function sha1Hex(text) {
      const data = new TextEncoder().encode(text);
      const digest = await crypto.subtle.digest('SHA-1', data);
      return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    }

    async function buildAuthHeaders(cfg) {
      const sapisid = readSapisidCookie();
      if (!sapisid) return null;
      const ts = Math.floor(Date.now() / 1000);
      const origin = location.origin || 'https://www.youtube.com';
      const hash = await sha1Hex(`${ts} ${sapisid} ${origin}`);
      const headers = {
        'Content-Type': 'application/json',
        Authorization: `SAPISIDHASH ${ts}_${hash}`,
        'X-Origin': origin,
      };
      if (cfg.clientName) headers['X-Youtube-Client-Name'] = String(cfg.clientName);
      if (cfg.clientVersion) headers['X-Youtube-Client-Version'] = String(cfg.clientVersion);
      if (cfg.sessionIndex !== undefined && cfg.sessionIndex !== null && cfg.sessionIndex !== '') {
        headers['X-Goog-AuthUser'] = String(cfg.sessionIndex);
      }
      if (cfg.pageId) headers['X-Goog-PageId'] = String(cfg.pageId);
      return headers;
    }

    async function postInnerTube(endpoint, body) {
      const cfg = getYtCfg();
      const headers = await buildAuthHeaders(cfg);
      if (!headers || !cfg.context) return { ok: false, authError: true, status: 0 };
      const qs = cfg.apiKey ? `?key=${encodeURIComponent(cfg.apiKey)}&prettyPrint=false` : '?prettyPrint=false';
      try {
        const resp = await fetch(`${endpoint}${qs}`, {
          method: 'POST',
          credentials: 'include',
          headers,
          body: JSON.stringify({ context: cfg.context, ...body }),
        });
        if (resp.status === 401 || resp.status === 403) return { ok: false, authError: true, status: resp.status };
        if (!resp.ok) return { ok: false, authError: false, status: resp.status };
        const data = await resp.json().catch(() => ({}));
        if (data?.status === 'STATUS_FAILED' || data?.error) return { ok: false, authError: false, status: resp.status };
        return { ok: true, authError: false, status: resp.status, data };
      } catch {
        return { ok: false, authError: false, status: 0 };
      }
    }

    const unlikeVideo = (videoId) => postInnerTube('/youtubei/v1/like/removelike', { target: { videoId } });
    const addVideoToPlaylist = (playlistId, videoId) =>
      postInnerTube('/youtubei/v1/browse/edit_playlist', {
        playlistId,
        actions: [{ action: 'ACTION_ADD_VIDEO', addedVideoId: videoId }],
      });

    const LT_CSS = `
#${BTN_ID}{display:inline-flex;align-items:center;justify-content:center;gap:8px;align-self:flex-start;width:auto;min-height:36px;margin-top:10px;padding:0 16px;border:0;border-radius:18px;background:rgba(0,0,0,.05);color:#0f0f0f;font:500 14px/1 Roboto,Arial,sans-serif;cursor:pointer;transition:background .15s}
#${BTN_ID}:hover{background:rgba(0,0,0,.1)}
html[dark] #${BTN_ID}{background:rgba(255,255,255,.1);color:#f1f1f1}
html[dark] #${BTN_ID}:hover{background:rgba(255,255,255,.2)}
#${BTN_ID} svg[viewBox]:not([fill]){width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
#${BTN_ID} svg,#${DURATION_ID} svg,#${FILTER_ID} svg{flex:0 0 auto;display:block}
#${BTN_ID}:focus-visible,#${DURATION_ID} button:focus-visible,#${FILTER_ID} button:focus-visible,#${FILTER_ID} input:focus-visible,#${TOAST_ID} button:focus-visible{outline:2px solid #065fd4;outline-offset:2px}
html[dark] #${BTN_ID}:focus-visible,html[dark] #${DURATION_ID} button:focus-visible,html[dark] #${FILTER_ID} button:focus-visible,html[dark] #${FILTER_ID} input:focus-visible,html[dark] #${TOAST_ID} button:focus-visible{outline-color:#3ea6ff}
[${HIDDEN_ATTR}]{display:none!important}
#${BACKDROP_ID}{position:fixed;inset:0;z-index:2147483646;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.7);padding:16px;box-sizing:border-box}
#${TOAST_ID}{position:fixed;right:24px;bottom:24px;z-index:2147483647;max-width:min(380px,calc(100vw - 32px));padding:14px 16px;border-radius:12px;background:#212121;color:#f1f1f1;box-shadow:0 12px 32px rgba(0,0,0,.45);border:1px solid rgba(255,255,255,.1);font:400 13px/1.4 Roboto,Arial,sans-serif;display:flex;flex-direction:column;gap:10px}
#${TOAST_ID} .ytc-lt-tbar{height:4px;border-radius:2px;background:rgba(255,255,255,.16);overflow:hidden}
#${TOAST_ID} .ytc-lt-tbar > span{display:block;height:100%;background:#3ea6ff;transition:width .2s}
#${TOAST_ID} .ytc-lt-tactions{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end}
#${TOAST_ID} button{min-height:30px;padding:0 12px;border:0;border-radius:15px;background:rgba(255,255,255,.14);color:#f1f1f1;font:500 12px/1 Roboto,Arial,sans-serif;cursor:pointer}
#${TOAST_ID} button:hover{background:rgba(255,255,255,.24)}
`;

    function ensureStyle() {
      if (document.getElementById(STYLE_ID)) return;
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = LT_CSS + pageBarCss('lt', DURATION_ID, FILTER_ID, EMPTY_ID) + toolSheetCss(DIALOG_ID);
      (document.head || document.documentElement).append(style);
    }

    function clearToast() {
      document.getElementById(TOAST_ID)?.remove();
    }

    function showToast({ text, progress = null, actions = [] }) {
      ensureStyle();
      let toast = document.getElementById(TOAST_ID);
      if (!toast) {
        toast = document.createElement('div');
        toast.id = TOAST_ID;
        toast.setAttribute('role', 'status');
        toast.setAttribute('aria-live', 'polite');
        document.body.append(toast);
      }
      toast.textContent = '';
      const msg = document.createElement('div');
      msg.textContent = text;
      toast.append(msg);
      if (typeof progress === 'number') {
        const bar = document.createElement('div');
        bar.className = 'ytc-lt-tbar';
        const fill = document.createElement('span');
        fill.style.width = `${Math.min(100, Math.max(0, progress))}%`;
        bar.append(fill);
        toast.append(bar);
      }
      if (actions.length) {
        const row = document.createElement('div');
        row.className = 'ytc-lt-tactions';
        for (const a of actions) {
          const b = document.createElement('button');
          b.type = 'button';
          b.textContent = a.label;
          b.addEventListener('click', a.onClick);
          row.append(b);
        }
        toast.append(row);
      }
    }

    function setBusy(busy) {
      for (const btn of document.querySelectorAll(`#${DIALOG_ID} button, #${DURATION_ID} button`)) {
        if (btn.matches('.ytc-close, .ytc-back, [role="tab"]')) continue;
        if (busy) {
          if (!btn.disabled) {
            btn.dataset.ytcLtBusyDisabled = '1';
            btn.disabled = true;
          }
        } else if (btn.dataset.ytcLtBusyDisabled === '1') {
          delete btn.dataset.ytcLtBusyDisabled;
          btn.disabled = false;
        }
      }
    }

    function beginTask(name) {
      if (activeTask) return null;
      activeTask = { name, stopped: false, cancelled: false };
      setBusy(true);
      return activeTask;
    }

    function endTask(task) {
      if (activeTask === task) activeTask = null;
      setBusy(false);
      if (!task.cancelled && onLikedPage()) updateDurationBadge();
    }

    async function autoScrollLiked(task) {
      let prevCount = getRows().length;
      let stall = 0;
      while (!task.stopped && !task.cancelled && stall < SCROLL_STALL_ROUNDS) {
        window.scrollTo(0, document.documentElement.scrollHeight);
        showToast({
          text: `Loading videos, ${prevCount} so far`,
          actions: [{ label: 'Stop', onClick: () => { task.stopped = true; } }],
        });
        await sleep(SCROLL_WAIT_MS);
        if (task.cancelled || !onLikedPage()) return;
        const nextCount = getRows().length;
        if (nextCount > prevCount) {
          prevCount = nextCount;
          stall = 0;
          applyFilter();
          updateDurationBadge();
        } else {
          stall++;
        }
      }
    }

    async function unlikeViaDomFallback(row) {
      if (!row || !row.isConnected) return { ok: false, readOnly: false };
      const menuBtn = row.querySelector(
        'ytd-menu-renderer button, #menu button, yt-lockup-metadata-view-model button[aria-label], button[aria-label*="Action menu" i], button[aria-label*="More actions" i]'
      );
      if (!menuBtn) return { ok: false, readOnly: true };
      menuBtn.click();
      let items = [];
      for (let i = 0; i < 15; i++) {
        const popups = [...document.querySelectorAll('ytd-menu-popup-renderer, tp-yt-iron-dropdown')].filter(
          (p) => !isElementHidden(p)
        );
        items = popups.flatMap((p) => [
          ...p.querySelectorAll('ytd-menu-service-item-renderer, yt-list-item-view-model'),
        ]);
        if (items.length) break;
        await sleep(50);
      }
      if (!items.length) return { ok: false, readOnly: true };
      let target = items.find((el) => {
        const d = el.data || el.__data?.data;
        if (d?.serviceEndpoint?.likeEndpoint?.status === 'INDIFFERENT') return true;
        const acts = d?.serviceEndpoint?.playlistEditEndpoint?.actions;
        return Array.isArray(acts) && acts.some((a) => String(a?.action || '').includes('REMOVE_VIDEO'));
      });
      if (!target) {
        target = items.find((el) =>
          /remove from liked videos|hapus dari video yang disukai|unlike/i.test(cleanText(el.textContent))
        );
      }
      if (!target) {
        document.body.click();
        return { ok: false, readOnly: true };
      }
      target.click();
      for (let i = 0; i < 30; i++) {
        if (!row.isConnected) return { ok: true };
        await sleep(100);
      }
      return { ok: !row.isConnected, readOnly: false };
    }

    async function unlikeSingleItem(item) {
      let apiAuthError = false;
      if (item.videoId) {
        const res = await unlikeVideo(item.videoId);
        if (res.ok) {
          item.row.remove();
          return { ok: true, authError: false };
        }
        apiAuthError = !!res.authError;
      }
      const fb = await unlikeViaDomFallback(item.row);
      if (fb.ok) return { ok: true, authError: false };
      return { ok: false, authError: apiAuthError };
    }

    async function runBulkUnlike(items, label) {
      const valid = items.filter((i) => i.videoId || i.row?.isConnected);
      if (!valid.length) {
        showToast({ text: 'No videos to unlike.', actions: [{ label: 'Close', onClick: clearToast }] });
        return;
      }
      const task = beginTask('unlike');
      if (!task) return;
      closeDialog();

      let done = 0;
      let failed = 0;
      let authBlocked = false;
      const total = valid.length;
      try {
        for (let i = 0; i < total; i++) {
          if (task.stopped || task.cancelled) break;
          const item = valid[i];
          showToast({
            text: `Unliking ${i + 1} of ${total}, ${done} done`,
            progress: Math.round(((i + 1) / total) * 100),
            actions: [{ label: 'Stop', onClick: () => { task.stopped = true; } }],
          });
          const res = await unlikeSingleItem(item);
          if (res.ok) {
            done++;
          } else if (res.authError) {
            authBlocked = true;
            break;
          } else {
            failed++;
          }
          if (!task.stopped && !task.cancelled && i + 1 < total) await sleep(UNLIKE_DELAY_MS);
        }
      } finally {
        endTask(task);
      }

      if (task.cancelled || !onLikedPage()) return;
      applyFilter();
      if (authBlocked) {
        showToast({
          text: "Couldn't unlike. Sign in and reload the page.",
          actions: [{ label: 'Close', onClick: clearToast }],
        });
        return;
      }
      showToast({
        text: `${task.stopped ? `Stopped after ${sheetCount(done, 'video')}` : `Unliked ${sheetCount(done, 'video')}`}${failed ? `, ${failed} failed` : ''}`,
        actions: [{ label: 'Close', onClick: clearToast }],
      });
    }

    function gmGetJson(url) {
      return new Promise((resolve) => {
        if (typeof GM_xmlhttpRequest !== 'function') return resolve({ status: 0, data: null });
        GM_xmlhttpRequest({
          method: 'GET',
          url,
          timeout: RESOLVE_TIMEOUT_MS,
          onload: (res) => {
            let data = null;
            try {
              data = JSON.parse(res.responseText);
            } catch {
              data = null;
            }
            resolve({ status: res.status || 0, data });
          },
          onerror: () => resolve({ status: 0, data: null }),
          ontimeout: () => resolve({ status: 0, data: null }),
        });
      });
    }

    async function resolveUnavailableTitle(videoId) {
      if (!videoId) return '';
      if (resolvedTitleCache.has(videoId)) return resolvedTitleCache.get(videoId);
      const url = `https://findyoutubevideo.thetechrobo.ca/api/v4/${encodeURIComponent(videoId)}?includeRaw=true`;
      let res = await gmGetJson(url);
      if (res.status === 429) {
        await sleep(1200);
        res = await gmGetJson(url);
      }
      const transient = res.status === 0 || res.status === 429 || res.status >= 500;
      let title = '';
      if (res.status >= 200 && res.status < 300 && res.data) {
        if (typeof res.data.title === 'string' && cleanText(res.data.title)) {
          title = cleanText(res.data.title);
        } else {
          const keys = Array.isArray(res.data.keys) ? res.data.keys : [];
          for (const entry of keys) {
            const candidate =
              entry?.rawdata?.title ||
              entry?.rawdata?.videoTitle ||
              entry?.rawdata?.videoDetails?.title ||
              entry?.meta?.title ||
              entry?.title ||
              '';
            if (typeof candidate === 'string' && cleanText(candidate)) {
              title = cleanText(candidate);
              break;
            }
          }
        }
      }
      if (!transient) resolvedTitleCache.set(videoId, title);
      return title;
    }

    const escapeMd = (s) =>
      String(s || '').replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\[/g, '\\[').replace(/\]/g, '\\]');

    function downloadText(filename, content, mime) {
      const blob = new Blob([content], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    async function copyText(text) {
      if (typeof GM_setClipboard === 'function') {
        GM_setClipboard(text, 'text');
        return true;
      }
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
      return false;
    }

    function selectScopeItems(scope) {
      const all = getAllItems();
      if (scope === 'filtered') return all.filter((i) => !i.row.hasAttribute(HIDDEN_ATTR) && !isHiddenByMembers(i.row));
      if (scope === 'available') return all.filter((i) => i.status === 'available');
      if (scope === 'unavailable-all') return all.filter((i) => i.status !== 'available');
      if (scope === 'unavailable-deleted') return all.filter((i) => i.status === 'deleted');
      if (scope === 'unavailable-private') return all.filter((i) => i.status === 'private');
      if (scope === 'shorts') return all.filter((i) => i.isShort);
      return all;
    }

    async function runExport(scope, format, shouldResolve) {
      const items = selectScopeItems(scope);
      if (!items.length) {
        showToast({ text: 'No videos to export.', actions: [{ label: 'Close', onClick: clearToast }] });
        return;
      }
      const task = beginTask('export');
      if (!task) return;
      closeDialog();

      const doResolve = shouldResolve && format === 'md';
      const resolved = new Map();
      let foundCount = 0;
      try {
        if (doResolve) {
          const queue = items.filter((i) => i.status !== 'available' && i.videoId);
          let done = 0;
          const total = queue.length;
          const worker = async () => {
            while (queue.length && !task.stopped && !task.cancelled) {
              const item = queue.shift();
              const t = await resolveUnavailableTitle(item.videoId);
              if (t) {
                resolved.set(item.videoId, t);
                foundCount++;
              }
              done++;
              if (!task.cancelled) {
                showToast({
                  text: `Finding titles ${done} of ${total}, ${foundCount} found`,
                  progress: total ? Math.round((done / total) * 100) : 100,
                  actions: [{ label: 'Finish now', onClick: () => { task.stopped = true; } }],
                });
              }
            }
          };
          if (total) {
            const workers = [];
            for (let i = 0; i < Math.min(RESOLVE_CONCURRENCY, total); i++) workers.push(worker());
            await Promise.all(workers);
          }
        }
      } finally {
        endTask(task);
      }

      if (task.cancelled || !onLikedPage()) return;

      const date = new Date().toISOString().slice(0, 10);
      const ext = format === 'txt' ? 'txt' : 'md';
      const filename = `youtube-liked-videos-${scope}-${date}.${ext}`;
      const unavailableItems = items.filter((i) => i.status !== 'available' && i.videoId);
      const withTitles = doResolve && unavailableItems.length > 0;
      let content = '';
      if (format === 'txt') {
        content = items
          .filter((i) => i.videoId)
          .map((i) => (i.isShort ? `https://www.youtube.com/shorts/${i.videoId}` : `https://www.youtube.com/watch?v=${i.videoId}`))
          .join('\n');
      } else {
        const groups = {
          available: items.filter((i) => i.status === 'available'),
          deleted: items.filter((i) => i.status === 'deleted'),
          private: items.filter((i) => i.status === 'private'),
          unavailable: items.filter((i) => i.status !== 'available' && i.status !== 'deleted' && i.status !== 'private'),
        };
        const lines = [
          '# YouTube Liked Videos Export',
          '',
          `- Date: ${date}`,
          `- Videos: ${(LT_EXPORT_SCOPES.find(([v]) => v === scope) || [scope, scope])[1]}`,
          `- Total: ${items.length} (Available: ${groups.available.length}, Deleted: ${groups.deleted.length}, Private: ${groups.private.length}, Other unavailable: ${groups.unavailable.length})`,
          '',
        ];
        if (groups.available.length) {
          lines.push('## Available', '', '| # | Video ID | Title | Channel | YouTube |', '| --- | --- | --- | --- | --- |');
          groups.available.forEach((item, idx) => {
            const url = item.isShort
              ? `https://www.youtube.com/shorts/${item.videoId}`
              : `https://www.youtube.com/watch?v=${item.videoId}`;
            lines.push(`| ${idx + 1} | \`${item.videoId}\` | ${escapeMd(item.title)} | ${escapeMd(item.channel)} | [Link](${url}) |`);
          });
          lines.push('');
        }
        const unavailSections = [
          ['Deleted', groups.deleted],
          ['Private', groups.private],
          ['Other unavailable', groups.unavailable],
        ];
        for (const [heading, list] of unavailSections) {
          if (!list.length) continue;
          lines.push(`## ${heading}`, '');
          if (withTitles) {
            lines.push('| # | Video ID | Title | YouTube | Wayback Machine |', '| --- | --- | --- | --- | --- |');
          } else {
            lines.push('| # | Video ID | YouTube | Wayback Machine |', '| --- | --- | --- | --- |');
          }
          list.forEach((item, idx) => {
            const yt = item.isShort
              ? `https://www.youtube.com/shorts/${item.videoId}`
              : `https://www.youtube.com/watch?v=${item.videoId}`;
            const wb = `https://web.archive.org/web/*/${yt}`;
            if (withTitles) {
              const found = resolved.get(item.videoId);
              const titleCell = found ? escapeMd(found) : '*(not found)*';
              lines.push(`| ${idx + 1} | \`${item.videoId}\` | ${titleCell} | [Link](${yt}) | [Archive](${wb}) |`);
            } else {
              lines.push(`| ${idx + 1} | \`${item.videoId}\` | [Link](${yt}) | [Archive](${wb}) |`);
            }
          });
          lines.push('');
        }
        content = lines.join('\n');
      }

      const mime = format === 'txt' ? 'text/plain;charset=utf-8' : 'text/markdown;charset=utf-8';
      const summary = doResolve
        ? `${sheetCount(items.length, 'video')} ready, ${sheetCount(foundCount, 'title')} found`
        : `${sheetCount(items.length, 'video')} ready`;

      const showReady = (note = '') => {
        showToast({
          text: note ? `${summary} - ${note}` : summary,
          actions: [
            { label: 'Download', onClick: () => downloadText(filename, content, mime) },
            {
              label: 'Copy',
              onClick: async () => {
                const ok = await copyText(content).catch(() => false);
                showReady(ok ? 'Copied' : "Couldn't copy. Use Download.");
              },
            },
            { label: 'Close', onClick: clearToast },
          ],
        });
      };
      showReady();
    }

    function parseTargetPlaylistId(raw) {
      const input = cleanText(raw);
      if (!input) return '';
      try {
        if (/^https?:\/\//i.test(input)) {
          const u = new URL(input);
          return u.searchParams.get('list') || '';
        }
      } catch {
        // fall through
      }
      const m = input.match(/[?&]list=([A-Za-z0-9_-]+)/);
      if (m) return m[1];
      if (/^[A-Za-z0-9_-]{2,}$/.test(input)) return input;
      return '';
    }

    async function runCopyToPlaylist(rawTarget, scope) {
      const targetId = parseTargetPlaylistId(rawTarget);
      if (!targetId || targetId === 'LL') {
        showToast({
          text: targetId === 'LL' ? 'Pick a playlist other than Liked videos.' : 'Not a playlist link or ID.',
          actions: [{ label: 'Close', onClick: clearToast }],
        });
        return;
      }
      const items = selectScopeItems(scope).filter((i) => i.videoId);
      if (!items.length) {
        showToast({ text: 'No videos to copy.', actions: [{ label: 'Close', onClick: clearToast }] });
        return;
      }
      const task = beginTask('copy');
      if (!task) return;
      closeDialog();

      let added = 0;
      let failed = 0;
      let authBlocked = false;
      try {
        for (let i = 0; i < items.length; i++) {
          if (task.stopped || task.cancelled) break;
          showToast({
            text: `Copying ${i + 1} of ${items.length}, ${added} added`,
            progress: Math.round(((i + 1) / items.length) * 100),
            actions: [{ label: 'Stop', onClick: () => { task.stopped = true; } }],
          });
          const res = await addVideoToPlaylist(targetId, items[i].videoId);
          if (res.ok) added++;
          else if (res.authError) {
            authBlocked = true;
            break;
          } else failed++;
          if (!task.stopped && !task.cancelled && i + 1 < items.length) await sleep(COPY_DELAY_MS);
        }
      } finally {
        endTask(task);
      }

      if (task.cancelled || !onLikedPage()) return;
      if (authBlocked) {
        showToast({
          text: "Couldn't copy. Sign in, or pick a playlist you own.",
          actions: [{ label: 'Close', onClick: clearToast }],
        });
        return;
      }
      showToast({
        text: `${task.stopped ? 'Stopped. ' : ''}Copied ${sheetCount(added, 'video')} to ${targetId}${failed ? `, ${failed} failed` : ''}`,
        actions: [{ label: 'Close', onClick: clearToast }],
      });
    }

    const isFilterActive = () => filterState.query.trim() !== '' || filterState.chip !== 'all';

    function matchesFilter(item) {
      const chip = filterState.chip;
      const threshold = Number(get('likedWatchedThreshold', 80)) || 80;
      if (chip === 'available' && item.status !== 'available') return false;
      if (chip === 'unwatched' && (item.status !== 'available' || item.watchedPct >= threshold)) return false;
      if (chip === 'watched' && (item.status !== 'available' || item.watchedPct < threshold)) return false;
      if (chip === 'shorts' && !item.isShort) return false;
      if (chip === 'unavailable' && item.status === 'available') return false;
      const q = filterState.query.trim().toLowerCase();
      if (!q) return true;
      if (filterState.target === 'title') return `${item.title} ${item.rawTitle}`.toLowerCase().includes(q);
      if (filterState.target === 'channel') return item.channel.toLowerCase().includes(q);
      return `${item.title} ${item.rawTitle} ${item.channel}`.toLowerCase().includes(q);
    }

    function applyFilter() {
      if (!enabled() || get('likedShowFilterBar', true) !== true) {
        for (const row of getRows()) row.removeAttribute(HIDDEN_ATTR);
        document.getElementById(EMPTY_ID)?.remove();
        updateDurationBadge();
        return;
      }
      const items = getAllItems();
      const active = isFilterActive();
      let shown = 0;
      let totalVisible = 0;
      for (const item of items) {
        if (isHiddenByMembers(item.row)) continue;
        totalVisible++;
        const ok = !active || matchesFilter(item);
        if (ok) {
          item.row.removeAttribute(HIDDEN_ATTR);
          shown++;
        } else {
          item.row.setAttribute(HIDDEN_ATTR, '1');
        }
      }

      const bar = document.getElementById(FILTER_ID);
      if (bar) syncFilterBar(bar, 'lt', { query: filterState.query, chip: filterState.chip, active, shown, pool: totalVisible });

      const empty = document.getElementById(EMPTY_ID);
      if (active && totalVisible > 0 && shown === 0) {
        if (!empty && bar) bar.after(buildFilterEmpty(EMPTY_ID, 'No liked videos match this filter.', resetFilter));
      } else {
        empty?.remove();
      }
      updateDurationBadge();
    }

    function resetFilter() {
      filterState = { query: '', chip: 'all', target: 'both' };
      const input = document.getElementById('ytc-lt-filter-input');
      if (input) input.value = '';
      applyFilter();
    }

    function findListAnchor() {
      const root = activeLikedRoot();
      const selectors = [
        'ytd-playlist-video-list-renderer #contents',
        'ytd-rich-grid-renderer #contents',
        'ytd-item-section-renderer #contents',
        'ytd-section-list-renderer #contents',
        'ytd-playlist-video-list-renderer',
      ];
      for (const sel of selectors) {
        for (const el of root.querySelectorAll(sel)) {
          if (!isElementHidden(el)) return el;
        }
      }
      return null;
    }

    function mountFilterBar() {
      const existing = document.getElementById(FILTER_ID);
      if (!enabled() || get('likedShowFilterBar', true) !== true) {
        existing?.remove();
        document.getElementById(EMPTY_ID)?.remove();
        filterState = { query: '', chip: 'all', target: 'both' };
        for (const row of getRows()) row.removeAttribute(HIDDEN_ATTR);
        updateDurationBadge();
        return;
      }
      const listRoot = findListAnchor();
      if (!listRoot || !listRoot.parentElement) return;
      if (existing && existing.isConnected) {
        if (existing.parentElement !== listRoot.parentElement) listRoot.before(existing);
        applyFilter();
        return;
      }

      ensureStyle();
      const bar = buildFilterBar({
        p: 'lt',
        id: FILTER_ID,
        inputId: 'ytc-lt-filter-input',
        label: 'Search liked videos',
        placeholder: 'Search liked videos',
        chips: [
          ['all', 'All'],
          ['available', 'Available'],
          ['unavailable', 'Unavailable'],
          ['watched', 'Watched'],
          ['unwatched', 'Unwatched'],
          ['shorts', 'Shorts'],
        ],
        query: filterState.query,
        chip: filterState.chip,
        onQuery: (value) => {
          filterState.query = value;
          filterState.target = 'both';
          applyFilter();
        },
        onChip: (id) => {
          filterState.chip = id;
          applyFilter();
        },
        onClear: resetFilter,
        actions: [
          { act: 'export-filtered', text: 'Export these', icon: 'down', onClick: () => openDialog('export', null, 'filtered') },
          { act: 'unlike-filtered', text: 'Unlike these', icon: 'heart', onClick: () => openDialog('unlike', 'filtered') },
        ],
      });
      listRoot.before(bar);
      applyFilter();
    }

    function findHeaderAnchor() {
      const root = activeLikedRoot();
      const selectors = [
        'ytd-playlist-header-renderer .metadata-action-bar',
        'ytd-playlist-header-renderer .metadata-wrapper',
        'yt-page-header-view-model .yt-page-header-view-model__page-header-headline-info',
        'yt-page-header-view-model .page-header-view-model-wiz__page-header-headline-info',
        'yt-page-header-view-model .yt-page-header-view-model__page-header-content',
        'yt-page-header-view-model .page-header-view-model-wiz__page-header-content',
        'yt-page-header-renderer .yt-page-header-view-model__page-header-content',
        'yt-page-header-renderer .page-header-view-model-wiz__page-header-content',
      ];
      for (const sel of selectors) {
        for (const el of root.querySelectorAll(sel)) {
          if (!isElementHidden(el)) return el;
        }
      }
      for (const actions of root.querySelectorAll('yt-flexible-actions-view-model')) {
        if (!isElementHidden(actions) && actions.parentElement) return actions.parentElement;
      }
      for (const sel of ['yt-page-header-view-model', 'ytd-playlist-header-renderer', 'yt-page-header-renderer']) {
        for (const el of root.querySelectorAll(sel)) {
          if (!isElementHidden(el)) return el;
        }
      }
      return null;
    }

    function computeDurationSummary(items) {
      let totalSec = 0;
      let timedCount = 0;
      for (const item of items) {
        if (item.durationSec !== null) {
          totalSec += item.durationSec;
          timedCount++;
        }
      }
      return { totalSec, timedCount, count: items.length };
    }

    let lastDurationSig = '';

    function updateDurationBadge() {
      const existing = document.getElementById(DURATION_ID);
      if (!enabled() || !onLikedPage() || get('likedShowDuration', true) !== true) {
        existing?.remove();
        lastDurationSig = '';
        return;
      }
      const anchor = findHeaderAnchor();
      if (!anchor) return;
      ensureStyle();

      let badge = existing;
      if (!badge) {
        badge = document.createElement('div');
        badge.id = DURATION_ID;
        anchor.append(badge);
        lastDurationSig = '';
      } else if (badge.parentElement !== anchor) {
        anchor.append(badge);
      }

      const all = getAllItems();
      const totalSum = computeDurationSummary(all);
      const totalCount = getTotalLikedCount();
      const active = isFilterActive();
      const visibleItems = active
        ? all.filter((i) => !i.row.hasAttribute(HIDDEN_ATTR) && !isHiddenByMembers(i.row))
        : all;
      const shownSum = active ? computeDurationSummary(visibleItems) : totalSum;

      const view = {
        p: 'lt',
        fmt: formatDuration,
        totalSec: totalSum.totalSec,
        shownSec: shownSum.totalSec,
        filtered: active,
        shown: shownSum.count,
        untimed: shownSum.count - shownSum.timedCount,
        count: totalSum.count,
        countUntimed: totalSum.count - totalSum.timedCount,
        loaded: all.length,
        total: totalCount || 0,
        busy: !!activeTask,
      };
      const sig = JSON.stringify(view);
      if (sig === lastDurationSig && badge.childElementCount > 0) return;
      lastDurationSig = sig;
      view.onLoadAll = async () => {
        const task = beginTask('load');
        if (!task) return;
        try {
          await autoScrollLiked(task);
        } finally {
          endTask(task);
          if (!task.cancelled) clearToast();
        }
      };
      renderDurationLine(badge, view);
    }

    function mountHeaderButton() {
      if (!enabled()) {
        document.getElementById(BTN_ID)?.remove();
        return;
      }
      const anchor = findHeaderAnchor();
      if (!anchor) return;
      ensureStyle();
      const existing = document.getElementById(BTN_ID);
      const badge = document.getElementById(DURATION_ID);
      if (existing) {
        if (existing.parentElement !== anchor) {
          if (badge && badge.parentElement === anchor) anchor.insertBefore(existing, badge);
          else anchor.append(existing);
        }
        return;
      }
      const btn = document.createElement('button');
      btn.id = BTN_ID;
      btn.type = 'button';
      btn.append(sheetIcon('heart'), document.createTextNode('Liked Videos Tools'));
      btn.addEventListener('click', () => openDialog('unlike'));
      if (badge && badge.parentElement === anchor) anchor.insertBefore(btn, badge);
      else anchor.append(btn);
    }

    function closeDialog() {
      document.removeEventListener('keydown', onDialogKey, true);
      sheet = null;
      const backdrop = document.getElementById(BACKDROP_ID);
      if (backdrop) {
        backdrop.remove();
        unlockPageScroll();
      }
      if (lastTrigger && lastTrigger.isConnected) lastTrigger.focus();
      lastTrigger = null;
    }

    function onDialogKey(e) {
      if (e.key === 'Escape') {
        // The number box next to a slider uses Escape to undo its own typing
        if (document.activeElement?.matches('.ytc-num')) return;
        e.stopPropagation();
        // Like the settings panel: Escape on an action page goes back to the list first
        if (sheet && sheet.view) sheet.back();
        else closeDialog();
        return;
      }
      if (e.key !== 'Tab') return;
      const dlg = document.getElementById(DIALOG_ID);
      if (!dlg) return;
      const items = [...dlg.querySelectorAll('button:not([hidden]):not(:disabled), input:not([hidden]):not(:disabled), select:not([hidden]):not(:disabled), textarea:not([hidden]):not(:disabled)')].filter((el) => el.tabIndex >= 0 && !el.closest('[hidden]'));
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

    const LT_CLEAR_LABELS = {
      'unavailable-only': ['Unavailable videos', 'Deleted and private videos.'],
      'unavailable-deleted': ['Deleted only', 'Videos YouTube shows as deleted.'],
      'unavailable-private': ['Private only', 'Videos YouTube shows as private.'],
      'skip-unavailable': ['Available videos', 'Videos that still play.'],
      'skip-deleted': ['All except deleted', 'Every loaded video but deleted ones.'],
      'skip-private': ['All except private', 'Every loaded video but private ones.'],
      none: ['Everything', 'Every loaded video.'],
    };
    const LT_EXPORT_SCOPES = [
      ['all', 'All loaded'],
      ['filtered', 'Filtered'],
      ['available', 'Available'],
      ['shorts', 'Shorts'],
      ['unavailable-all', 'Unavailable'],
      ['unavailable-deleted', 'Deleted'],
      ['unavailable-private', 'Private'],
    ];
    const LT_COPY_SCOPES = [
      ['filtered', 'Filtered'],
      ['all', 'All loaded'],
      ['available', 'Available'],
      ['shorts', 'Shorts'],
    ];

    let sheet = null;

    function openDialog(initialTab = 'unlike', initialView = null, initialExportScope = null) {
      if (document.getElementById(BACKDROP_ID)) closeDialog();
      ensureStyle();
      lastTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;

      let kwQuery = '';
      let kwTarget = 'both';
      let exportScope = initialExportScope || 'all';
      let copyTarget = '';
      let copyScope = 'filtered';

      const backdrop = document.createElement('div');
      backdrop.id = BACKDROP_ID;
      backdrop.addEventListener('mousedown', (e) => {
        if (e.target === backdrop) closeDialog();
      });

      const dialog = document.createElement('div');
      dialog.id = DIALOG_ID;
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.setAttribute('aria-label', 'Liked Videos Tools');
      dialog.tabIndex = -1;
      backdrop.append(dialog);
      document.body.append(backdrop);
      lockPageScroll();
      document.addEventListener('keydown', onDialogKey, true);

      const loadState = () => {
        const items = getAllItems();
        const total = getTotalLikedCount();
        return { items, total, partial: !!total && items.length < total };
      };
      const loadedNote = (st, fallback) => (st.partial ? `In the ${st.items.length} loaded so far` : fallback);
      const unlikeConfirm = (n, all) => ({
        title: all ? `Click again to unlike all ${sheetCount(n, 'video')}` : `Click again to unlike ${sheetCount(n, 'video')}`,
        note: 'This cannot be undone.',
      });
      const hiddenWarn = (show) =>
        sheetWarn('Unavailable videos are hidden on this page. Turn on "Show unavailable videos" in the playlist menu first.', show);
      const watchedTargets = (items) => {
        const th = get('likedWatchedThreshold', 80);
        return items.filter((i) => i.watchedPct >= th);
      };

      async function loadAll() {
        const task = beginTask('load');
        if (!task) return;
        try {
          await autoScrollLiked(task);
        } finally {
          endTask(task);
          if (!task.cancelled) clearToast();
        }
        if (sheet && dialog.isConnected) sheet.render();
      }

      function unlikeFoot(getTargets, label, note, all = false) {
        sheet.foot(() => {
          const st = loadState();
          const targets = getTargets(st.items);
          const n = targets.length;
          return {
            title: n ? sheetCount(n, 'video') : 'No videos',
            note: loadedNote(st, note()),
            label: 'Unlike',
            icon: 'heart',
            disabled: !n,
            confirm: unlikeConfirm(n, all()),
            run: () => runBulkUnlike(targets, label()),
          };
        });
      }

      function drawUnlike(st) {
        if (st.partial) dialog.append(sheetLoadRow(st.items.length, st.total, loadAll));
        const mode = get('likedClearMode', 'unavailable-only');
        const status = selectClearTargets(st.items, mode).targets.length;
        dialog.append(sheetSection('Unlike'));
        sheet.nav('By status', status ? (mode === 'unavailable-only' ? `${status} unavailable` : sheetCount(status, 'video')) : 'None', 'status');
        const watched = watchedTargets(st.items).length;
        sheet.nav('Watched', watched ? `${watched} watched` : 'None', 'watched');
        const kw = kwQuery.trim() ? st.items.filter((i) => matchKeywordItem(i, kwQuery, kwTarget)).length : -1;
        sheet.nav('By keyword', kw < 0 ? 'Type a keyword' : kw ? sheetCount(kw, 'match', 'matches') : 'None', 'keyword');
        const shorts = st.items.filter((i) => i.isShort).length;
        sheet.nav('Shorts', shorts ? String(shorts) : 'None', 'shorts');
        const filtered = selectScopeItems('filtered').length;
        sheet.nav('Filtered videos', filtered ? String(filtered) : 'None', 'filtered');
        dialog.append(sheetSection('On this page'));
        dialog.append(
          sheetToggle('ytc-lt-show-filter', 'Search and filter bar', get('likedShowFilterBar', true) === true, (on) => {
            put('likedShowFilterBar', on);
            mountFilterBar();
          }),
          sheetToggle('ytc-lt-show-dur', 'Duration badge', get('likedShowDuration', true) === true, (on) => {
            put('likedShowDuration', on);
            updateDurationBadge();
          })
        );
      }

      function drawStatus() {
        dialog.append(sheetDesc('Unlikes videos by what YouTube shows for them, like deleted or private.'));
        const mode = get('likedClearMode', 'unavailable-only');
        const options = CLEAR_MODES.map(([v]) => [v, LT_CLEAR_LABELS[v][0]]);
        const row = controlRow('ytc-lt-clear-mode', 'Unlike', selectControl('ytc-lt-clear-mode', options, mode, 'unavailable-only', (v) => {
          put('likedClearMode', v);
          row.querySelector('.ytc-ctl-sub').textContent = LT_CLEAR_LABELS[v][1];
          warn.hidden = !(v !== 'skip-unavailable' && hasUnavailableHiddenBanner());
          sheet.refresh();
        }), { sub: LT_CLEAR_LABELS[mode][1] });
        const warn = hiddenWarn(mode !== 'skip-unavailable' && hasUnavailableHiddenBanner());
        dialog.append(row, warn);
        const current = () => get('likedClearMode', 'unavailable-only');
        unlikeFoot(
          (items) => selectClearTargets(items, current()).targets,
          () => LT_CLEAR_LABELS[current()][0],
          () => LT_CLEAR_LABELS[current()][0],
          () => current() === 'none'
        );
      }

      function drawWatched() {
        dialog.append(sheetDesc('Unlikes videos you watched past the mark.'));
        const row = { min: 10, max: 100, label: 'Counts as watched at' };
        dialog.append(controlRow('ytc-lt-threshold', row.label, sliderControl('ytc-lt-threshold', row, get('likedWatchedThreshold', 80), (v) => {
          put('likedWatchedThreshold', v);
          sheet.refresh();
        }), { stacked: true }));
        const label = () => `Watched ${get('likedWatchedThreshold', 80)}% or more`;
        unlikeFoot(watchedTargets, label, label, () => false);
      }

      function drawKeyword() {
        dialog.append(sheetDesc('Unlikes videos whose title or channel has the keyword. Only videos that still play are checked.'));
        dialog.append(sheetInput('ytc-lt-kw-input', 'Keyword', kwQuery, 'Title or channel contains', (v) => {
          kwQuery = v;
          highlight.disabled = !kwQuery.trim();
          sheet.refresh();
        }));
        dialog.append(controlRow('ytc-lt-kw-target', 'Search in', selectControl('ytc-lt-kw-target', [['both', 'Title and channel'], ['title', 'Title'], ['channel', 'Channel']], kwTarget, 'both', (v) => {
          kwTarget = v;
          sheet.refresh();
        })));
        const acts = document.createElement('div');
        acts.className = 'ytc-acts';
        const highlight = sheetPill('Highlight on page', 'eye');
        highlight.disabled = !kwQuery.trim();
        highlight.addEventListener('click', () => {
          if (get('likedShowFilterBar', true) !== true) put('likedShowFilterBar', true);
          filterState.query = kwQuery;
          filterState.target = kwTarget;
          filterState.chip = 'all';
          mountFilterBar();
          const bar = document.getElementById(FILTER_ID);
          if (bar) {
            const inp = bar.querySelector('input[type="search"]');
            if (inp) inp.value = kwQuery;
            for (const c of bar.querySelectorAll('.ytc-lt-chip')) {
              c.setAttribute('aria-pressed', String(c.dataset.chip === 'all'));
            }
          }
          applyFilter();
          closeDialog();
        });
        acts.append(highlight);
        dialog.append(acts);
        sheet.foot(() => {
          const st = loadState();
          const q = kwQuery.trim();
          const targets = q ? st.items.filter((i) => matchKeywordItem(i, kwQuery, kwTarget)) : [];
          const n = targets.length;
          return {
            title: !q ? 'Type a keyword' : n ? sheetCount(n, 'video') : 'No matches',
            note: q ? loadedNote(st, `Match "${q}"`) : '',
            label: 'Unlike',
            icon: 'heart',
            disabled: !n,
            confirm: unlikeConfirm(n, false),
            run: () => runBulkUnlike(targets, `Keyword "${q}"`),
          };
        });
      }

      function drawShorts() {
        dialog.append(sheetDesc('Unlikes every Short in your liked videos.'));
        unlikeFoot((items) => items.filter((i) => i.isShort), () => 'Liked Shorts', () => 'Shorts', () => false);
      }

      function drawFiltered() {
        dialog.append(sheetDesc('Unlikes the videos the page filter shows now. Hidden videos stay.'));
        unlikeFoot(() => selectScopeItems('filtered'), () => 'Filtered liked videos', () => 'Shown by the page filter', () => false);
      }

      function drawExport() {
        dialog.append(sheetDesc('Saves the loaded list as a file.'));
        const unavailHidden = (scope) => scope !== 'available' && scope !== 'shorts' && hasUnavailableHiddenBanner();
        dialog.append(controlRow('ytc-lt-export-scope', 'Videos', selectControl('ytc-lt-export-scope', LT_EXPORT_SCOPES, exportScope, 'all', (v) => {
          exportScope = v;
          warn.hidden = !unavailHidden(v);
          sheet.refresh();
        })));
        dialog.append(controlRow('ytc-lt-export-fmt', 'Format', segmentedControl('ytc-lt-export-fmt', [['md', 'Markdown'], ['txt', 'URLs']], get('likedExportFormat', 'md'), (v) => {
          put('likedExportFormat', v);
          sheet.refresh();
        })));
        dialog.append(sheetToggle('ytc-lt-resolve-titles', 'Find titles of unavailable videos', get('likedResolveTitles', false) === true, (on) => {
          put('likedResolveTitles', on);
        }, 'Markdown only. Looks them up on findyoutubevideo.com.'));
        const warn = hiddenWarn(unavailHidden(exportScope));
        dialog.append(warn);
        sheet.foot(() => {
          const n = selectScopeItems(exportScope).length;
          const fmt = get('likedExportFormat', 'md');
          return {
            title: n ? sheetCount(n, 'video') : 'No videos',
            note: fmt === 'txt' ? 'Text file with links (.txt)' : 'Markdown file (.md)',
            label: 'Export',
            icon: 'down',
            primary: true,
            disabled: !n,
            run: () => runExport(exportScope, fmt, get('likedResolveTitles', false) === true),
          };
        });
      }

      function drawCopy() {
        dialog.append(sheetDesc('Copies liked videos into another playlist.'));
        dialog.append(sheetInput('ytc-lt-copy-target', 'Destination playlist', copyTarget, 'Playlist link or ID, like WL or PL...', (v) => {
          copyTarget = v;
          sheet.refresh();
        }));
        dialog.append(controlRow('ytc-lt-copy-scope', 'Videos', selectControl('ytc-lt-copy-scope', LT_COPY_SCOPES, copyScope, 'filtered', (v) => {
          copyScope = v;
          sheet.refresh();
        })));
        sheet.foot(() => {
          const id = parseTargetPlaylistId(copyTarget);
          const n = selectScopeItems(copyScope).filter((i) => i.videoId).length;
          let note = `To ${id}`;
          if (!copyTarget.trim()) note = 'Pick a destination first.';
          else if (id === 'LL') note = 'Pick a playlist other than Liked videos.';
          else if (!id) note = 'Not a playlist link or ID.';
          return {
            title: n ? sheetCount(n, 'video') : 'No videos',
            note,
            label: 'Copy',
            icon: 'copy',
            primary: true,
            disabled: !n || !id || id === 'LL',
            run: () => runCopyToPlaylist(copyTarget, copyScope),
          };
        });
      }

      const VIEW_TITLES = {
        status: 'Unlike by status',
        watched: 'Unlike watched',
        keyword: 'Unlike by keyword',
        shorts: 'Unlike Shorts',
        filtered: 'Unlike filtered',
      };

      sheet = createToolSheet(dialog, {
        title: 'Liked Videos Tools',
        tabs: [
          ['unlike', 'Unlike'],
          ['export', 'Export'],
          ['copy', 'Copy'],
        ],
        onClose: closeDialog,
        afterDraw: () => setBusy(!!activeTask),
        draw: (sh) => {
          sh.top(VIEW_TITLES[sh.view]);
          if (sh.view === 'status') drawStatus();
          else if (sh.view === 'watched') drawWatched();
          else if (sh.view === 'keyword') drawKeyword();
          else if (sh.view === 'shorts') drawShorts();
          else if (sh.view === 'filtered') drawFiltered();
          else if (sh.tab === 'export') drawExport();
          else if (sh.tab === 'copy') drawCopy();
          else drawUnlike(loadState());
        },
      });
      sheet.tab = initialTab;
      sheet.view = initialView;
      sheet.render(initialView ? '.ytc-back' : '[role="tab"][aria-selected="true"]');
    }

    openLikedToolsDialog = () => {
      if (!enabled()) return;
      if (!onLikedPage()) {
        showToast({
          text: 'Open your Liked videos to use Liked Videos Tools.',
          actions: [{ label: 'Close', onClick: clearToast }],
        });
        return;
      }
      openDialog('unlike');
    };

    function cancelActiveTask() {
      if (activeTask) {
        activeTask.cancelled = true;
        activeTask.stopped = true;
        activeTask = null;
      }
      setBusy(false);
      clearToast();
    }

    function teardownPageUi() {
      cancelActiveTask();
      clearTimeout(mountTimer);
      lastDurationSig = '';
      document.getElementById(BTN_ID)?.remove();
      document.getElementById(DURATION_ID)?.remove();
      document.getElementById(FILTER_ID)?.remove();
      document.getElementById(EMPTY_ID)?.remove();
      for (const row of getRows()) row.removeAttribute(HIDDEN_ATTR);
      closeDialog();
      if (pageObserver) {
        pageObserver.disconnect();
        pageObserver = null;
      }
    }

    const OWN_IDS = new Set([BTN_ID, DURATION_ID, FILTER_ID, EMPTY_ID, TOAST_ID, BACKDROP_ID]);
    function isOwnMutation(m) {
      const t = m.target;
      if (!t || t.nodeType !== 1) return false;
      for (let cur = t; cur && cur.nodeType === 1; cur = cur.parentElement) {
        if (cur.id && OWN_IDS.has(cur.id)) return true;
      }
      return false;
    }

    function scheduleMount(mutations) {
      if (Array.isArray(mutations) && mutations.every(isOwnMutation)) return;
      clearTimeout(mountTimer);
      mountTimer = setTimeout(() => {
        if (!enabled() || !onLikedPage()) return;
        mountHeaderButton();
        mountFilterBar();
        updateDurationBadge();
      }, 150);
    }

    function syncPage() {
      if (!enabled() || !onLikedPage()) {
        teardownPageUi();
        return;
      }
      mountHeaderButton();
      mountFilterBar();
      updateDurationBadge();
      if (!pageObserver) {
        pageObserver = new MutationObserver(scheduleMount);
        pageObserver.observe(document.body, { childList: true, subtree: true });
      }
    }

    document.addEventListener('yt-navigate-finish', () => {
      cancelActiveTask();
      closeDialog();
      filterState = { query: '', chip: 'all', target: 'both' };
      syncPage();
    });
    window.addEventListener('popstate', syncPage);
    document.addEventListener('ytc-change', syncPage);
    syncPage();
    setTimeout(syncPage, 1000);
  }

  // ---------- bookmarks ----------

  const MARK_ICONS = {
    pencil: 'M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z',
    trash: 'M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z',
    plus: 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z',
  };

  const SVG_NS = 'http://www.w3.org/2000/svg';

  function markIcon(name) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', MARK_ICONS[name]);
    path.setAttribute('fill', 'currentColor');
    svg.append(path);
    return svg;
  }

  const marksHourMode = (id) => marksFor(id).some((mark) => mark.t >= 3600);
  const sortedMarks = (id) => marksFor(id).slice().sort((a, b) => a.t - b.t);

  const chapterLines = (id) => {
    const hours = marksHourMode(id);
    return sortedMarks(id)
      .map((mark) => `${clock(mark.t, hours)} ${mark.n.replace(/\s+/g, ' ').trim()}`)
      .join('\n');
  };

  // YouTube only treats a description block as chapters when these rules hold
  function chapterIssue(id, isCurrent = true) {
    const list = sortedMarks(id);
    const hours = marksHourMode(id);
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
  }

  let armedMark = null;
  let editMarkAt = null;
  let bmAddPausedVideo = null;
  let bmCopyTimer = 0;
  let bmDlTimer = 0;
  let bmToastTimer = 0;
  const bm = {
    tab: 'thisVideo',
    selectedId: null,
    formMode: null,
    formVideoId: null,
    armedClearAll: false,
    query: '',
    sort: 'recent',
    markQuery: '',
    markSort: 'timeAsc',
    copyDone: false,
    dlDone: false,
    toast: '',
    chaptersFallback: '',
  };

  function resumeBmAddPause() {
    if (bmAddPausedVideo && bmAddPausedVideo === currentVideo() && bmAddPausedVideo.paused) {
      bmAddPausedVideo.play()?.catch?.(() => {});
    }
    bmAddPausedVideo = null;
  }

  function resetBmState() {
    clearTimeout(bmCopyTimer);
    clearTimeout(bmDlTimer);
    clearTimeout(bmToastTimer);
    resumeBmAddPause();
    bm.tab = videoIdFromUrl() ? 'thisVideo' : 'allVideos';
    bm.selectedId = null;
    bm.formMode = null;
    bm.formVideoId = null;
    editMarkAt = null;
    armedMark = null;
    bm.armedClearAll = false;
    bm.query = '';
    bm.sort = 'recent';
    bm.markQuery = '';
    bm.markSort = 'timeAsc';
    bm.copyDone = false;
    bm.dlDone = false;
    bm.toast = '';
    bm.chaptersFallback = '';
  }

  function showBmToast(text) {
    clearTimeout(bmToastTimer);
    bm.toast = text;
    bmToastTimer = setTimeout(() => {
      bm.toast = '';
      if (panelState && panelState.view === 'list' && document.getElementById('ytc-panel')) render();
    }, 2200);
  }

  function seekTo(seconds) {
    const video = currentVideo();
    if (!video) return;
    const limit = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : seconds;
    video.currentTime = Math.max(0, Math.min(seconds, Math.floor(limit)));
  }

  function markRowElement(mark, id, isCurrent, inAllTab) {
    const hours = marksHourMode(id);
    const armed = armedMark === mark.at;
    const row = document.createElement('div');
    row.className = armed ? 'ytc-row ytc-armed' : 'ytc-row';

    const main = document.createElement(isCurrent ? 'button' : 'a');
    main.className = 'ytc-main';
    if (isCurrent) {
      main.type = 'button';
      main.addEventListener('click', () => {
        if (armed) {
          armedMark = null;
          render();
          return;
        }
        seekTo(mark.t);
        closePanel();
      });
    } else {
      main.href = `https://www.youtube.com/watch?v=${id}&t=${mark.t}s`;
      main.addEventListener('click', (e) => {
        if (armed) {
          e.preventDefault();
          armedMark = null;
          render();
        }
      });
    }
    const time = document.createElement('span');
    time.className = 'ytc-time';
    time.textContent = clock(mark.t, hours);
    const name = document.createElement('span');
    name.className = 'ytc-name';
    name.textContent = armed ? 'Click again to delete' : mark.n;
    name.title = mark.n;
    main.append(time, name);
    if (!isCurrent) {
      const jump = document.createElement('span');
      jump.className = 'ytc-bm-jump';
      jump.setAttribute('aria-hidden', 'true');
      jump.textContent = '\u2197';
      main.append(jump);
    }

    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'ytc-icon';
    edit.setAttribute('aria-label', `Edit ${mark.n}`);
    edit.title = `Edit ${mark.n}`;
    edit.append(markIcon('pencil'));
    edit.addEventListener('click', () => {
      armedMark = null;
      editMarkAt = mark.at;
      bm.formMode = 'edit';
      bm.formVideoId = id;
      render();
    });

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'ytc-icon';
    remove.setAttribute('aria-label', `Delete ${mark.n}`);
    remove.title = armed ? 'Confirm delete' : `Delete ${mark.n}`;
    remove.append(markIcon('trash'));
    remove.addEventListener('click', () => {
      if (!armed) {
        armedMark = mark.at;
        render();
        return;
      }
      armedMark = null;
      const next = marksFor(id).filter((m) => m.at !== mark.at);
      const title = videoTitleFor(id);
      writeMarks(id, next);
      if (!next.length && inAllTab) {
        bm.selectedId = null;
        bm.markQuery = '';
        showBmToast(`Removed last bookmark for "${title}".`);
      } else {
        showBmToast(`Deleted "${mark.n}".`);
      }
      notifyChange();
      drawMenu();
      render();
    });

    row.append(main, edit, remove);
    return row;
  }

  function refreshMarkList() {
    if (!document.getElementById('ytc-panel')) return;
    if (!panelState || panelState.view !== 'list') return;
    render();
  }

  function renderMarkList(panel, preserveFocus = false) {
    const selStart = preserveFocus ? document.activeElement?.selectionStart : null;
    panel.textContent = '';
    const watchId = videoIdFromUrl();
    if (!watchId) bm.tab = 'allVideos';
    const fromSettings = panelState.openedFrom === 'settings';

    panel.append(
      panelHeader(
        'Bookmarks',
        fromSettings
          ? () => {
              resumeBmAddPause();
              panelState.view = 'sub';
              panelState.sub = 'bookmarks';
              render();
            }
          : null,
        fromSettings ? 'Playback Custom \u203a Video Bookmarks' : null
      )
    );
    panel.setAttribute('aria-label', 'Bookmarks');

    if (watchId) {
      const tabs = document.createElement('div');
      tabs.className = 'ytc-bm-tabs';
      tabs.setAttribute('role', 'tablist');
      tabs.setAttribute('aria-label', 'Bookmark scope');

      const mkTab = (tabId, label, count, onClick) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ytc-bm-tab';
        b.setAttribute('role', 'tab');
        b.setAttribute('aria-selected', String(bm.tab === tabId));
        const cnt = document.createElement('span');
        cnt.className = 'ytc-bm-tcnt';
        cnt.textContent = String(count);
        cnt.setAttribute('aria-hidden', 'true');
        const noun = tabId === 'thisVideo' ? 'bookmark' : 'video';
        b.setAttribute('aria-label', `${label}, ${count} ${noun}${count === 1 ? '' : 's'}`);
        b.append(document.createTextNode(label), cnt);
        b.addEventListener('click', onClick);
        return b;
      };

      tabs.append(
        mkTab('thisVideo', 'This video', sortedMarks(watchId).length, () => {
          resumeBmAddPause();
          bm.tab = 'thisVideo';
          bm.formMode = null;
          bm.markQuery = '';
          armedMark = null;
          bm.armedClearAll = false;
          render();
        }),
        mkTab('allVideos', 'All videos', allMarkedVideoIds().length, () => {
          resumeBmAddPause();
          if (bm.tab === 'allVideos' && (bm.selectedId || bm.formMode)) bm.selectedId = null;
          bm.tab = 'allVideos';
          bm.formMode = null;
          bm.markQuery = '';
          armedMark = null;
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
      const editing = bm.formMode === 'edit' ? list.find((m) => m.at === editMarkAt) : null;
      const video = currentVideo();
      if (bm.formMode === 'add' && video && !video.paused && !bmAddPausedVideo) {
        bmAddPausedVideo = video;
        video.pause();
      }
      const initialTime = editing ? editing.t : Math.floor(video ? video.currentTime : 0);
      const initialName = editing ? editing.n : '';

      const closeForm = () => {
        resumeBmAddPause();
        bm.formMode = null;
        editMarkAt = null;
        armedMark = null;
        render();
      };

      const ctx = document.createElement('div');
      ctx.className = 'ytc-bm-ctx';
      const backBtn = document.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'ytc-bm-back';
      backBtn.textContent = '\u2190 Back';
      backBtn.addEventListener('click', closeForm);
      const ctxTitle = document.createElement('span');
      ctxTitle.className = 'ytc-bm-ctitle';
      ctxTitle.textContent = bm.formMode === 'edit' ? 'Edit bookmark' : 'Add bookmark';
      ctxTitle.title = videoTitleFor(id);
      ctx.append(backBtn, ctxTitle);
      panel.append(ctx);

      const body = document.createElement('div');
      body.className = 'ytc-bm-body';
      const form = document.createElement('form');
      form.className = 'ytc-bm-form';

      const fTime = document.createElement('div');
      fTime.className = 'ytc-bm-field';
      const tLab = document.createElement('label');
      tLab.htmlFor = 'ytc-edit-time';
      tLab.textContent = 'Time';
      const timeInput = textInput('ytc-edit-time', clock(initialTime, hours), 'Time, mm:ss or seconds');
      timeInput.className = 'ytc-bm-input';
      timeInput.setAttribute('aria-describedby', 'ytc-edit-error');
      fTime.append(tLab, timeInput);

      const fName = document.createElement('div');
      fName.className = 'ytc-bm-field';
      const nLab = document.createElement('label');
      nLab.htmlFor = 'ytc-edit-name';
      nLab.textContent = 'Name';
      const nameInput = textInput('ytc-edit-name', initialName, 'Name');
      nameInput.className = 'ytc-bm-input';
      nameInput.placeholder = 'Name (optional)';
      nameInput.maxLength = 60;
      fName.append(nLab, nameInput);

      const error = document.createElement('p');
      error.className = 'ytc-error';
      error.id = 'ytc-edit-error';
      error.style.padding = '0';
      error.setAttribute('role', 'alert');
      error.hidden = true;

      const actions = document.createElement('div');
      actions.className = 'ytc-bm-fbtns';
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'ytc-bm-btn';
      cancel.textContent = 'Cancel';
      cancel.addEventListener('click', closeForm);
      const save = document.createElement('button');
      save.type = 'submit';
      save.className = 'ytc-bm-btn is-primary';
      save.textContent = bm.formMode === 'edit' ? 'Save changes' : 'Add bookmark';
      actions.append(cancel, save);

      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const t = parseClock(timeInput.value);
        if (t === null) {
          error.textContent = 'Use mm:ss, h:mm:ss, or seconds.';
          error.hidden = false;
          return;
        }
        const clash = list.find((m) => m.t === t && (!editing || m.at !== editing.at));
        if (clash) {
          error.textContent = `${clock(t, hours)} is already saved as "${clash.n}". Pick another time.`;
          error.hidden = false;
          return;
        }
        if (!editing && list.length >= MARK_LIMIT) {
          error.textContent = `This video already holds ${MARK_LIMIT} bookmarks.`;
          error.hidden = false;
          return;
        }
        const label = nameInput.value.trim().slice(0, 60) || clock(t, hours);
        if (editing) {
          writeMarks(id, list.map((m) => (m.at === editing.at ? { ...m, t, n: label } : m)));
          showBmToast(`Updated "${label}".`);
        } else {
          writeMarks(id, [...list, { t, n: label, at: Date.now() }]);
          showBmToast(`Saved "${label}" at ${clock(t, hours)}.`);
        }
        resumeBmAddPause();
        bm.formMode = null;
        editMarkAt = null;
        armedMark = null;
        notifyChange();
        drawMenu();
        render();
      });

      form.append(fTime, fName, error, actions);
      body.append(form);
      panel.append(body);
      if (editing) {
        timeInput.focus();
        timeInput.select();
      } else {
        nameInput.focus();
      }
      return;
    }

    const renderVideoPane = (id, inAllTab) => {
      const list = sortedMarks(id);
      const isCurrent = watchId === id;
      const hours = list.some((m) => m.t >= 3600);
      const title = videoTitleFor(id);

      const ctx = document.createElement('div');
      ctx.className = 'ytc-bm-ctx';
      if (inAllTab) {
        const backAll = document.createElement('button');
        backAll.type = 'button';
        backAll.className = 'ytc-bm-back';
        backAll.textContent = '\u2190 All';
        backAll.addEventListener('click', () => {
          bm.selectedId = null;
          bm.markQuery = '';
          armedMark = null;
          bm.armedClearAll = false;
          render();
        });
        ctx.append(backAll);
      } else {
        const dot = document.createElement('span');
        dot.className = 'ytc-bm-dot';
        dot.title = 'Watching now';
        ctx.append(dot);
      }
      const ctxTitle = document.createElement('span');
      ctxTitle.className = 'ytc-bm-ctitle';
      ctxTitle.textContent = title;
      ctxTitle.title = title;
      ctx.append(ctxTitle);
      if (isCurrent) {
        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'ytc-bm-cta';
        const video = currentVideo();
        const at = Math.floor(video ? video.currentTime : 0);
        addBtn.textContent = `+ ${clock(at, hours)}`;
        addBtn.setAttribute('aria-label', `Add bookmark at ${clock(at, hours)}`);
        addBtn.addEventListener('click', () => {
          bm.formMode = 'add';
          bm.formVideoId = id;
          armedMark = null;
          bm.armedClearAll = false;
          render();
        });
        ctx.append(addBtn);
      } else {
        const openLink = document.createElement('a');
        openLink.className = 'ytc-bm-cta is-subtle';
        openLink.href = `https://www.youtube.com/watch?v=${id}`;
        openLink.textContent = 'Open \u2197';
        ctx.append(openLink);
      }
      panel.append(ctx);

      if (list.length) {
        const fRow = document.createElement('div');
        fRow.className = 'ytc-bm-filter';
        const sWrap = document.createElement('div');
        sWrap.className = 'ytc-bm-swrap';
        const sIn = document.createElement('input');
        sIn.type = 'text';
        sIn.className = 'ytc-bm-search ytc-bm-msearch';
        sIn.placeholder = 'Search bookmarks';
        sIn.setAttribute('aria-label', 'Search bookmarks in this video');
        sIn.value = bm.markQuery;
        sIn.addEventListener('input', (e) => { bm.markQuery = e.target.value; render('markSearch'); });
        sWrap.append(sIn);
        if (bm.markQuery) {
          const clr = document.createElement('button');
          clr.type = 'button';
          clr.className = 'ytc-bm-sclr';
          clr.setAttribute('aria-label', 'Clear bookmark search');
          clr.textContent = '\u00d7';
          clr.addEventListener('click', () => { bm.markQuery = ''; render(); });
          sWrap.append(clr);
        }
        const sortSel = document.createElement('select');
        sortSel.className = 'ytc-bm-sort';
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

      const body = document.createElement('div');
      body.className = 'ytc-bm-body';

      if (!list.length) {
        const empty = document.createElement('p');
        empty.className = 'ytc-bm-empty';
        empty.textContent = 'No bookmarks yet. Press b on the watch page, or click the + button above.';
        body.append(empty);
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
          note.className = 'ytc-bm-note';
          note.textContent = `Showing ${visible.length} of ${list.length}`;
          body.append(note);
        }
        if (!visible.length) {
          const wrap = document.createElement('div');
          wrap.className = 'ytc-bm-empty';
          const msg = document.createElement('p');
          msg.style.margin = '0';
          msg.textContent = `No bookmarks match "${bm.markQuery.trim()}".`;
          const clrBtn = document.createElement('button');
          clrBtn.type = 'button';
          clrBtn.className = 'ytc-bm-ebtn';
          clrBtn.textContent = 'Clear search';
          clrBtn.addEventListener('click', () => { bm.markQuery = ''; render(); });
          wrap.append(msg, clrBtn);
          body.append(wrap);
        } else {
          for (const mark of visible) body.append(markRowElement(mark, id, isCurrent, inAllTab));
        }
      }
      let chaptersBox = null;
      if (bm.chaptersFallback) {
        chaptersBox = document.createElement('textarea');
        chaptersBox.id = 'ytc-chapters';
        chaptersBox.spellcheck = false;
        chaptersBox.value = bm.chaptersFallback;
        body.append(chaptersBox);
      }
      panel.append(body);
      if (chaptersBox) {
        chaptersBox.focus();
        chaptersBox.select();
      }

      if (list.length) {
        const foot = document.createElement('div');
        foot.className = 'ytc-bm-foot';
        const acts = document.createElement('div');
        acts.className = 'ytc-bm-factions';

        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = bm.copyDone ? 'ytc-bm-fbtn is-done' : 'ytc-bm-fbtn';
        copyBtn.textContent = bm.copyDone ? 'Copied' : 'Copy chapters';
        copyBtn.addEventListener('click', async () => {
          const issue = chapterIssue(id, isCurrent);
          if (issue) {
            showBmToast(issue);
            render();
            return;
          }
          const text = chapterLines(id);
          try {
            await navigator.clipboard.writeText(text);
            bm.chaptersFallback = '';
            clearTimeout(bmCopyTimer);
            bm.copyDone = true;
            bmCopyTimer = setTimeout(() => {
              bm.copyDone = false;
              if (panelState && panelState.view === 'list') render();
            }, 1500);
            render();
          } catch {
            bm.chaptersFallback = text;
            showBmToast('Clipboard blocked, the lines are selected above.');
            render();
          }
        });

        const dlBtn = document.createElement('button');
        dlBtn.type = 'button';
        dlBtn.className = bm.dlDone ? 'ytc-bm-fbtn is-done' : 'ytc-bm-fbtn';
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
          bmDlTimer = setTimeout(() => {
            bm.dlDone = false;
            if (panelState && panelState.view === 'list') render();
          }, 1500);
          render();
        });

        const clrBtn = document.createElement('button');
        clrBtn.type = 'button';
        clrBtn.className = bm.armedClearAll ? 'ytc-bm-fbtn is-armed' : 'ytc-bm-fbtn is-danger';
        clrBtn.textContent = bm.armedClearAll ? 'Click again to clear' : 'Clear';
        clrBtn.addEventListener('click', () => {
          if (!bm.armedClearAll) {
            bm.armedClearAll = true;
            render();
            return;
          }
          bm.armedClearAll = false;
          writeMarks(id, []);
          bm.markQuery = '';
          if (inAllTab) bm.selectedId = null;
          showBmToast(`Cleared all bookmarks for "${title}".`);
          notifyChange();
          drawMenu();
          render();
        });

        acts.append(copyBtn, dlBtn, clrBtn);
        foot.append(acts);
        panel.append(foot);
      }

      if (bm.toast) {
        const toast = document.createElement('div');
        toast.className = list.length ? 'ytc-bm-toast' : 'ytc-bm-toast is-low';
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
        fRow.className = 'ytc-bm-filter';
        const sWrap = document.createElement('div');
        sWrap.className = 'ytc-bm-swrap';
        const sIn = document.createElement('input');
        sIn.type = 'text';
        sIn.className = 'ytc-bm-search ytc-bm-vsearch';
        sIn.placeholder = 'Search videos or bookmarks';
        sIn.setAttribute('aria-label', 'Search videos or bookmarks');
        sIn.value = bm.query;
        sIn.addEventListener('input', (e) => { bm.query = e.target.value; render('vidSearch'); });
        sWrap.append(sIn);
        if (bm.query) {
          const clr = document.createElement('button');
          clr.type = 'button';
          clr.className = 'ytc-bm-sclr';
          clr.setAttribute('aria-label', 'Clear search');
          clr.textContent = '\u00d7';
          clr.addEventListener('click', () => { bm.query = ''; render(); });
          sWrap.append(clr);
        }
        const sortSel = document.createElement('select');
        sortSel.className = 'ytc-bm-sort';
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

      const body = document.createElement('div');
      body.className = 'ytc-bm-body';

      if (!allIds.length) {
        const empty = document.createElement('p');
        empty.className = 'ytc-bm-empty';
        empty.textContent = 'No bookmarked videos yet. Open a video and press b to save a moment.';
        body.append(empty);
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
          note.className = 'ytc-bm-note';
          note.textContent = `Showing ${entries.length} of ${allIds.length} videos`;
          body.append(note);
        }
        if (!entries.length) {
          const wrap = document.createElement('div');
          wrap.className = 'ytc-bm-empty';
          const msg = document.createElement('p');
          msg.style.margin = '0';
          msg.textContent = `No videos or bookmarks match "${bm.query.trim()}".`;
          const clrBtn = document.createElement('button');
          clrBtn.type = 'button';
          clrBtn.className = 'ytc-bm-ebtn';
          clrBtn.textContent = 'Clear search';
          clrBtn.addEventListener('click', () => { bm.query = ''; render(); });
          wrap.append(msg, clrBtn);
          body.append(wrap);
        } else {
          for (const entry of entries) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'ytc-bm-vrow';
            btn.addEventListener('click', () => {
              bm.selectedId = entry.id;
              bm.markQuery = '';
              armedMark = null;
              bm.armedClearAll = false;
              render();
            });
            const main = document.createElement('div');
            main.className = 'ytc-bm-vmain';
            const top = document.createElement('div');
            top.className = 'ytc-bm-vtop';
            const vTitle = document.createElement('span');
            vTitle.className = isLegacyVideo(entry.id) ? 'ytc-bm-vtitle is-legacy' : 'ytc-bm-vtitle';
            vTitle.textContent = entry.title;
            vTitle.title = entry.title;
            top.append(vTitle);
            if (watchId === entry.id) {
              const live = document.createElement('span');
              live.className = 'ytc-bm-live';
              live.textContent = 'Watching';
              top.append(live);
            }
            const sub = document.createElement('span');
            sub.className = 'ytc-bm-vsub';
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
            pill.className = 'ytc-bm-pill';
            pill.textContent = String(entry.marks.length);
            btn.append(main, pill, chevron());
            body.append(btn);
          }
        }
      }
      panel.append(body);
      if (bm.toast) {
        const toast = document.createElement('div');
        toast.className = 'ytc-bm-toast is-low';
        toast.setAttribute('role', 'status');
        toast.textContent = bm.toast;
        panel.append(toast);
      }
    };

    if (bm.tab === 'thisVideo' && watchId) renderVideoPane(watchId, false);
    else if (bm.selectedId) renderVideoPane(bm.selectedId, true);
    else renderAllVideosPane();

    if (preserveFocus) {
      const selector = preserveFocus === 'markSearch' ? '.ytc-bm-msearch' : '.ytc-bm-vsearch';
      const inp = panel.querySelector(selector);
      if (inp) {
        inp.focus();
        if (typeof selStart === 'number') inp.setSelectionRange(selStart, selStart);
      }
    } else if (!panel.contains(document.activeElement)) {
      panel.focus({ preventScroll: true });
    }
  }

  function textInput(id, value, label) {
    const input = document.createElement('input');
    input.type = 'text';
    input.id = id;
    input.value = value;
    input.setAttribute('aria-label', label);
    input.setAttribute('spellcheck', 'false');
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('autocapitalize', 'off');
    return input;
  }

  const marksExport = () =>
    JSON.stringify({ script: 'youtube-custom-collection', feature: 'bookmarks', format: 1, marks: markMap(), meta: markMetaMap() }, null, 2);

  const markCount = () =>
    Object.values(markMap()).reduce((total, list) => total + (Array.isArray(list) ? list.length : 0), 0);

  function parseMarksExport(text) {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return { error: 'That is not valid JSON.' };
    }
    if (!data || typeof data !== 'object' || data.feature !== 'bookmarks') {
      return { error: 'That JSON is not a bookmark export.' };
    }
    const marks = data.marks;
    if (!marks || typeof marks !== 'object' || Array.isArray(marks)) {
      return { error: 'That JSON has no marks object.' };
    }
    const incoming = {};
    let skipped = 0;
    for (const [id, list] of Object.entries(marks)) {
      if (!VIDEO_ID.test(id) || !Array.isArray(list)) {
        skipped++;
        continue;
      }
      for (const mark of list) {
        if (!isMark(mark)) {
          skipped++;
          continue;
        }
        const bucket = incoming[id] || (incoming[id] = []);
        if (bucket.some((m) => m.t === mark.t)) {
          skipped++;
          continue;
        }
        bucket.push({ t: mark.t, n: mark.n, at: mark.at });
      }
    }
    const incomingMeta = {};
    if (data.meta && typeof data.meta === 'object' && !Array.isArray(data.meta)) {
      for (const [id, entry] of Object.entries(data.meta)) {
        if (VIDEO_ID.test(id) && isMarkMetaEntry(entry)) incomingMeta[id] = entry;
      }
    }
    return { incoming, incomingMeta, skipped };
  }

  function mergePreview(parsed) {
    let fresh = 0;
    let same = 0;
    let full = 0;
    for (const [id, list] of Object.entries(parsed.incoming)) {
      const existing = marksFor(id);
      let room = MARK_LIMIT - existing.length;
      for (const mark of list) {
        if (existing.some((m) => m.t === mark.t)) {
          same++;
        } else if (room > 0) {
          room--;
          fresh++;
        } else {
          full++;
        }
      }
    }
    return { fresh, same, full };
  }

  function mergeMarks(parsed) {
    for (const [id, list] of Object.entries(parsed.incoming)) {
      const current = marksFor(id).slice().sort((a, b) => a.t - b.t);
      for (const mark of list) {
        if (current.some((m) => m.t === mark.t)) continue;
        if (current.length >= MARK_LIMIT) continue;
        current.push(mark);
      }
      writeMarks(id, current);
    }
    if (parsed.incomingMeta) {
      const meta = { ...markMetaMap() };
      let metaChanged = false;
      for (const id of Object.keys(parsed.incoming)) {
        if (parsed.incomingMeta[id] && !meta[id]) {
          meta[id] = parsed.incomingMeta[id];
          metaChanged = true;
        }
      }
      if (metaChanged) put('bookmarkMeta', meta);
    }
  }

  function statusLine(panel) {
    const status = document.createElement('p');
    status.className = 'ytc-status';
    status.setAttribute('role', 'status');
    panel.append(status);
    return status;
  }

  function renderFeatureBackup(panel) {
    panel.textContent = '';
    panel.append(
      panelHeader('Bookmarks backup', () => {
        // Opened from the Video Bookmarks sub-section, so Back returns there, same as Escape
        panelState.view = panelState.sub ? 'sub' : 'settings';
        render();
      }, 'Playback Custom \u203a Video Bookmarks')
    );
    panel.setAttribute('aria-label', 'Bookmarks backup');

    const desc = document.createElement('p');
    desc.className = 'ytc-desc';
    desc.textContent = 'Exports only the bookmarks, not the settings. Importing merges the file with what is already stored.';
    const exportTitle = document.createElement('p');
    exportTitle.className = 'ytc-section';
    exportTitle.textContent = 'Export';
    panel.append(desc, document.createElement('hr'), exportTitle);

    const countLabel = () => {
      const videos = Object.keys(markMap()).length;
      const marks = markCount();
      return marks ? `${marks} mark${marks === 1 ? '' : 's'} in ${videos} video${videos === 1 ? '' : 's'}` : 'No bookmarks';
    };

    const exportStatus = statusLine(panel);
    let revert = 0;
    const copy = settingRow('Copy bookmarks JSON', countLabel(), async () => {
      const value = copy.querySelector('.ytc-value');
      clearTimeout(revert);
      try {
        await navigator.clipboard.writeText(marksExport());
        if (value) value.textContent = 'Copied';
        exportStatus.textContent = '';
        revert = setTimeout(() => {
          if (value && value.isConnected) value.textContent = countLabel();
        }, 1500);
      } catch {
        // Clipboard blocked: the JSON goes where the user can select it
        box.value = marksExport();
        box.select();
        if (value) value.textContent = 'Selected';
        exportStatus.textContent = 'Clipboard blocked, the JSON is selected in the box below.';
      }
    });
    panel.append(copy, document.createElement('hr'));

    const importTitle = document.createElement('p');
    importTitle.className = 'ytc-section';
    importTitle.textContent = 'Import';
    const boxLabel = document.createElement('label');
    boxLabel.className = 'ytc-label';
    boxLabel.setAttribute('for', 'ytc-marks-backup');
    boxLabel.textContent = 'Bookmarks JSON';
    const box = document.createElement('textarea');
    box.id = 'ytc-marks-backup';
    box.spellcheck = false;
    box.placeholder = 'Paste a bookmark export here';
    const load = document.createElement('button');
    load.id = 'ytc-marks-import';
    load.type = 'button';
    load.textContent = 'Import bookmarks';
    load.disabled = true;
    const importStatus = statusLine(panel);
    panel.append(importTitle, boxLabel, box, load, importStatus);

    let armed = false;

    function preview() {
      armed = false;
      const text = box.value.trim();
      load.disabled = !text;
      if (!text) {
        load.textContent = 'Import bookmarks';
        importStatus.textContent = '';
        return;
      }
      const parsed = parseMarksExport(text);
      if (parsed.error) {
        load.textContent = 'Nothing to import';
        importStatus.textContent = parsed.error;
        return;
      }
      const previewCounts = mergePreview(parsed);
      load.textContent = `Import ${previewCounts.fresh} bookmark${previewCounts.fresh === 1 ? '' : 's'}`;
      const parts = [`${previewCounts.fresh} new`, `${previewCounts.same} already saved`];
      if (previewCounts.full) parts.push(`${previewCounts.full} over the limit`);
      if (parsed.skipped) parts.push(`${parsed.skipped} skipped`);
      importStatus.textContent = `${parts.join(', ')}.`;
    }

    box.addEventListener('input', preview);

    load.addEventListener('click', () => {
      const text = box.value;
      if (!text.trim()) return;
      const parsed = parseMarksExport(text);
      if (parsed.error) {
        importStatus.textContent = parsed.error;
        return;
      }
      const previewCounts = mergePreview(parsed);
      if (!armed) {
        armed = true;
        load.textContent = `Click again to import ${previewCounts.fresh} bookmark${previewCounts.fresh === 1 ? '' : 's'}`;
        return;
      }
      armed = false;
      mergeMarks(parsed);
      const value = copy.querySelector('.ytc-value');
      if (value) value.textContent = countLabel();
      load.textContent = 'Import bookmarks';
      importStatus.textContent = `Imported ${previewCounts.fresh}, skipped ${previewCounts.same + parsed.skipped}.`;
      notifyChange();
      drawMenu();
    });

    copy.focus();
  }

  const DIALOG_CSS = `
#ytc-dialog{position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.68)}
#ytc-dialog .ytc-dialog,#ytc-dialog .ytc-dialog *{box-sizing:border-box}
#ytc-dialog .ytc-dialog{width:clamp(280px,90vw,400px);padding:0 0 8px;border-radius:14px;background:var(--yt-spec-base-background,#fff);color:var(--yt-spec-text-primary,#0f0f0f);box-shadow:0 16px 40px rgba(0,0,0,.45);font-family:Roboto,Arial,sans-serif;font-size:14px;line-height:1.4}
#ytc-dialog .ytc-dialog:focus{outline:none}
#ytc-dialog h2{margin:0;padding:18px 20px 2px;font-size:16px;font-weight:600}
#ytc-dialog .ytc-dialog-body{margin:0;padding:0 20px 14px;font-size:13px;color:var(--yt-spec-text-secondary,#606060)}
#ytc-dialog .ytc-fields{display:grid;grid-template-columns:96px 1fr;gap:10px;padding:0 20px}
#ytc-dialog label{display:block;padding:0 0 4px;font-size:12px;font-weight:500;color:var(--yt-spec-text-secondary,#606060)}
#ytc-dialog input{display:block;width:100%;min-height:38px;margin:0 0 12px;padding:0 12px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.45));border-radius:8px;background:var(--yt-spec-badge-chip-background,rgba(0,0,0,.05));color:inherit;font:inherit;font-size:13.5px}
#ytc-dialog input:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#065fd4);outline-offset:-2px}
#ytc-dialog .ytc-hint{margin:0;padding:0 20px 10px;font-size:12px;line-height:1.4;color:var(--yt-spec-text-secondary,#606060)}
#ytc-dialog .ytc-error{margin:0;padding:0 20px 10px;font-size:12px;line-height:1.4;color:#cc3329}
html[dark] #ytc-dialog .ytc-error{color:#ff8a80}
#ytc-dialog .ytc-actions{display:flex;justify-content:flex-end;gap:8px;padding:4px 20px 8px}
#ytc-dialog .ytc-actions button{display:flex;align-items:center;justify-content:center;min-height:36px;padding:0 16px;border:0;border-radius:18px;font:inherit;font-size:13px;font-weight:500;cursor:pointer}
#ytc-dialog .ytc-actions button:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#065fd4);outline-offset:2px}
#ytc-dialog .ytc-primary{background:var(--yt-spec-call-to-action,#065fd4);color:#fff}
html[dark] #ytc-dialog .ytc-primary{color:#0f0f0f}
#ytc-dialog .ytc-primary:hover{filter:brightness(1.1)}
#ytc-dialog .ytc-secondary{background:none;color:var(--yt-spec-text-primary,#0f0f0f)}
#ytc-dialog .ytc-secondary:hover{background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.12))}
`;

  let dialogWePaused = false;
  let dialogVideo = null;
  let dialogReturnFocus = null;

  function closeMarkDialog() {
    const dlg = document.getElementById('ytc-dialog');
    if (dlg) {
      dlg.remove();
      unlockPageScroll();
    }
    document.getElementById('ytc-dialog-style')?.remove();
    // Resume only the same element this dialog paused, and only if nothing restarted it
    if (dialogWePaused && dialogVideo && dialogVideo === currentVideo() && dialogVideo.paused) {
      dialogVideo.play();
    }
    dialogWePaused = false;
    dialogVideo = null;
    if (dialogReturnFocus && dialogReturnFocus.isConnected) dialogReturnFocus.focus();
    dialogReturnFocus = null;
    syncPlayButtons();
    drawMenu();
  }

  function openMarkDialog() {
    const id = videoIdFromUrl();
    if (!id || document.getElementById('ytc-dialog')) return;
    const video = currentVideo();
    const at = Math.floor(video ? video.currentTime : 0);
    const hours = marksHourMode(id);
    dialogVideo = video;
    dialogWePaused = !!video && !video.paused;
    if (dialogWePaused) video.pause();
    dialogReturnFocus = document.activeElement;

    const style = document.createElement('style');
    style.id = 'ytc-dialog-style';
    style.textContent = DIALOG_CSS;
    document.head.append(style);

    const backdrop = document.createElement('div');
    backdrop.id = 'ytc-dialog';
    const box = document.createElement('div');
    box.className = 'ytc-dialog';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-labelledby', 'ytc-dialog-title');
    box.setAttribute('aria-describedby', 'ytc-dialog-body');
    // Focus lands on the dialog itself, so no field lights up when it opens; Tab goes to Time
    box.tabIndex = -1;

    const title = document.createElement('h2');
    title.id = 'ytc-dialog-title';
    title.textContent = 'Add bookmark';
    const body = document.createElement('p');
    body.className = 'ytc-dialog-body';
    body.id = 'ytc-dialog-body';
    body.textContent = 'The video is paused until you save or cancel.';

    const timeLabel = document.createElement('label');
    timeLabel.htmlFor = 'ytc-dialog-time';
    timeLabel.textContent = 'Time';
    const timeInput = textInput('ytc-dialog-time', clock(at, hours), 'Time, mm:ss or seconds');
    timeInput.setAttribute('aria-describedby', 'ytc-dialog-hint ytc-dialog-error');

    const hint = document.createElement('p');
    hint.className = 'ytc-hint';
    hint.id = 'ytc-dialog-hint';
    hint.setAttribute('aria-live', 'polite');
    hint.hidden = true;

    const nameLabel = document.createElement('label');
    nameLabel.htmlFor = 'ytc-dialog-name';
    nameLabel.textContent = 'Name';
    const nameInput = textInput('ytc-dialog-name', clock(at, hours), 'Name');
    nameInput.maxLength = 60;

    const error = document.createElement('p');
    error.className = 'ytc-error';
    error.id = 'ytc-dialog-error';
    error.setAttribute('role', 'alert');
    error.hidden = true;

    const actions = document.createElement('div');
    actions.className = 'ytc-actions';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'ytc-secondary';
    cancel.textContent = 'Cancel';
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'ytc-primary';
    save.textContent = 'Add bookmark';
    actions.append(cancel, save);

    const fail = (text) => {
      error.textContent = text;
      error.hidden = false;
    };

    let synced = clock(at, hours);
    timeInput.addEventListener('input', () => {
      const parsed = parseClock(timeInput.value);
      if (parsed === null) return;
      if (nameInput.value === synced || nameInput.value === '') {
        synced = clock(parsed, marksHourMode(id));
        nameInput.value = synced;
      }
      const away = Math.abs(parsed - at);
      hint.hidden = away <= 30;
      if (!hint.hidden) hint.textContent = `This is ${clock(away)} away from the player.`;
    });

    const submit = () => {
      const seconds = parseClock(timeInput.value);
      if (seconds === null) {
        fail('Use mm:ss, h:mm:ss, or seconds.');
        return;
      }
      const list = marksFor(id);
      const clash = list.find((mark) => mark.t === seconds);
      if (clash) {
        fail(`${clock(seconds, hours)} is already saved as "${clash.n}". Pick another time.`);
        return;
      }
      if (list.length >= MARK_LIMIT) {
        fail(`This video already holds ${MARK_LIMIT} bookmarks.`);
        return;
      }
      const label = nameInput.value.trim().slice(0, 60) || clock(seconds, marksHourMode(id));
      writeMarks(id, [...list, { t: seconds, n: label, at: Date.now() }]);
      closeMarkDialog();
      notifyChange();
      refreshMarkList();
    };

    cancel.addEventListener('click', closeMarkDialog);
    save.addEventListener('click', submit);
    box.addEventListener('keydown', (e) => {
      // Keys pressed in the dialog never reach YouTube's player shortcuts (Space or K would restart the video)
      e.stopPropagation();
      if (e.key === 'Escape') {
        closeMarkDialog();
        return;
      }
      if (e.key === 'Enter' && (e.target.tagName === 'INPUT' || e.target === box)) {
        e.preventDefault();
        submit();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = [...box.querySelectorAll('button:not(:disabled), input')];
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (document.activeElement === box) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    });

    // Time (narrow) and Name side by side
    const fields = document.createElement('div');
    fields.className = 'ytc-fields';
    const timeCol = document.createElement('div');
    timeCol.append(timeLabel, timeInput);
    const nameCol = document.createElement('div');
    nameCol.append(nameLabel, nameInput);
    fields.append(timeCol, nameCol);
    box.append(title, body, fields, hint, error, actions);
    backdrop.append(box);
    (document.fullscreenElement || document.body).append(backdrop);
    lockPageScroll();
    box.focus();
  }

  const PLAY_CSS = `
#ytc-play-add,#ytc-play-list{position:relative;display:flex;align-items:center;justify-content:center;width:40px;height:40px;padding:0;border:0;border-radius:2px;background:none;color:#fff;cursor:pointer;opacity:.92;font-family:Roboto,Arial,sans-serif}
#movie_player.ytp-delhi-modern #ytc-play-add,#movie_player.ytp-delhi-modern #ytc-play-list{width:48px;height:40px;border-radius:20px;box-sizing:border-box}
#ytc-play-add::after,#ytc-play-list::after{content:'';position:absolute;inset:-2px}
#ytc-play-add:hover,#ytc-play-list:hover{background:rgba(255,255,255,.15);opacity:1}
#ytc-play-add:focus-visible,#ytc-play-list:focus-visible{outline:2px solid #fff;outline-offset:-2px;box-shadow:0 0 0 2px rgba(0,0,0,.65)}
#ytc-play-add svg,#ytc-play-list svg,#movie_player.ytp-delhi-modern #ytc-play-add svg,#movie_player.ytp-delhi-modern #ytc-play-list svg{display:block;width:24px;height:24px;padding:0;box-sizing:content-box;fill:currentColor}
#ytc-play-add .ytc-play-plus{position:absolute;top:2px;right:3px;font-size:13px;font-weight:700;line-height:1}
#movie_player.ytp-delhi-modern #ytc-play-add .ytc-play-plus{top:4px;right:7px}
#ytc-play-list .ytc-play-badge{box-sizing:border-box;position:absolute;top:3px;right:2px;min-width:16px;height:16px;padding:0 3px;border-radius:8px;background:#fff;color:#0f0f0f;font-size:11px;line-height:16px;text-align:center;font-weight:600}
#movie_player.ytp-delhi-modern #ytc-play-list .ytc-play-badge{top:4px;right:5px}
#ytc-play-list .ytc-play-badge[hidden]{display:none}
`;

  function playIcon(filled) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const shape = document.createElementNS(SVG_NS, 'path');
    shape.setAttribute('d', 'M17 3H7a2 2 0 0 0-2 2v16l7-4 7 4V5a2 2 0 0 0-2-2z');
    if (filled) shape.setAttribute('fill', 'currentColor');
    else {
      shape.setAttribute('fill', 'none');
      shape.setAttribute('stroke', 'currentColor');
      shape.setAttribute('stroke-width', '2');
    }
    svg.append(shape);
    return svg;
  }

  function syncPlayButtons() {
    const wanted = isTop && featureOn('bookmarks') && onWatchPage();
    if (!wanted) {
      document.getElementById('ytc-play-add')?.remove();
      document.getElementById('ytc-play-list')?.remove();
      document.getElementById('ytc-play-style')?.remove();
      return;
    }
    const controls = document.querySelector('#movie_player .ytp-right-controls');
    if (!controls) return;
    if (!document.getElementById('ytc-play-style')) {
      const style = document.createElement('style');
      style.id = 'ytc-play-style';
      style.textContent = PLAY_CSS;
      document.head.append(style);
    }

    let add = document.getElementById('ytc-play-add');
    if (!add) {
      add = document.createElement('button');
      add.type = 'button';
      add.id = 'ytc-play-add';
      add.append(playIcon(false));
      const plus = document.createElement('span');
      plus.className = 'ytc-play-plus';
      plus.setAttribute('aria-hidden', 'true');
      plus.textContent = '+';
      add.append(plus);
      add.addEventListener('click', () => openMarkDialog());
    }
    let list = document.getElementById('ytc-play-list');
    if (!list) {
      list = document.createElement('button');
      list.type = 'button';
      list.id = 'ytc-play-list';
      list.append(playIcon(true));
      const badge = document.createElement('span');
      badge.className = 'ytc-play-badge';
      list.append(badge);
      list.addEventListener('click', () => openPanel('playback', 'list', { openedFrom: 'player' }));
    }
    const host = controls.querySelector('.ytp-right-controls-left') || controls;
    const anchor = host.querySelector('#ytc-cinema-btn, #ytc-boost-btn, #ytc-loop-btn, #ytc-shot-btn, #ytc-buf-refresh, #ytc-vf-btn, #ytvf-btn, .ytp-settings-button');
    if (anchor) {
      if (add.parentElement !== host || list.parentElement !== host || add.nextElementSibling !== list || list.nextElementSibling !== anchor) {
        host.insertBefore(add, anchor);
        host.insertBefore(list, anchor);
      }
    } else if (add.parentElement !== host || list.parentElement !== host) {
      host.prepend(add, list);
    }

    const id = videoIdFromUrl();
    const count = marksFor(id).length;
    const badge = list.querySelector('.ytc-play-badge');
    if (badge) {
      badge.textContent = String(count);
      badge.hidden = count === 0;
    }
    list.setAttribute('aria-label', count ? `Bookmarks, ${count} saved` : 'Bookmarks, no saves yet');
    list.title = count ? `Bookmarks (${count})` : 'Bookmarks';
    const video = currentVideo();
    const at = clock(video ? video.currentTime : 0, marksHourMode(id));
    add.setAttribute('aria-label', `Add bookmark at ${at}`);
    add.title = `Add bookmark at ${at}`;
  }

  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'b' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (document.getElementById('ytc-panel') && panelState?.view !== 'list') return;
      if (isTyping(e.target)) return;
      if (!isTop || !featureOn('bookmarks') || !onWatchPage()) return;
      e.preventDefault();
      openMarkDialog();
    },
    true
  );

  document.addEventListener('yt-navigate-finish', () => {
    if (!isTop) return;
    // The old video is gone, so an open dialog no longer has a target
    if (document.getElementById('ytc-dialog')) closeMarkDialog();
    armedMark = null;
    editMarkAt = null;
    backfillCurrentMeta();
    // The control bar is rebuilt once metadata arrives, so check again shortly after
    syncPlayButtons();
    drawMenu();
    setTimeout(() => { syncPlayButtons(); backfillCurrentMeta(); }, 1000);
  });

  document.addEventListener('ytc-change', () => {
    if (!isTop) return;
    syncPlayButtons();
  });

  // ---------- video filter ----------

  // The slider track is drawn with a gradient, so it needs to know how far along the value is
  // Draws one slider row, in the popover and in Settings, from the filter it shows. The track fills from the
  // slider's own default to its value, with a mark at the default, so a slider at its default is empty
  function vfPaintSlider(row, input, p, f) {
    const value = f[p.key];
    const share = (v) => (v - p.min) / (p.max - p.min);
    // Where the middle of the 12px thumb sits; a default at the left end fills from the very edge
    const stop = (v) => (v === p.min && p.def === p.min ? '0px' : `calc(6px + (100% - 12px) * ${share(v)})`);
    input.value = String(value);
    input.style.setProperty('--ytc-from', stop(Math.min(value, p.def)));
    input.style.setProperty('--ytc-to', stop(Math.max(value, p.def)));
    input.style.setProperty('--ytc-mark', p.def === p.min ? '-9px' : `calc(${share(p.def) * 100}% + ${5 - 10 * share(p.def)}px)`);
    if (value === p.def) input.removeAttribute('aria-description');
    else input.setAttribute('aria-description', `Changed from default ${vfFormat(p, p.def)}`);
    row.classList.toggle('is-muted', vfIsOff(f, p.key));
    row.classList.toggle('is-default', value === p.def);
  }

  const VF_PLAYER_CSS = `
#ytc-vf-btn{position:relative;display:inline-flex;align-items:center;justify-content:center;width:48px;height:100%;padding:0;border:0;background:none;color:#fff;cursor:pointer;opacity:.9;vertical-align:top}
#movie_player.ytp-delhi-modern #ytc-vf-btn{width:48px;height:40px;padding:0;box-sizing:border-box}
#ytc-vf-btn:hover,#ytc-vf-btn[aria-expanded="true"]{opacity:1}
#ytc-vf-btn:focus-visible{outline:2px solid #fff;outline-offset:-4px}
#ytc-vf-btn svg,#movie_player.ytp-delhi-modern #ytc-vf-btn svg{width:22px;height:22px;padding:0;box-sizing:content-box;display:block}
#ytc-vf-btn .ytc-vf-dot{position:absolute;top:10px;right:10px;width:6px;height:6px;border-radius:50%;background:#3ea6ff;pointer-events:none}
#movie_player.ytp-delhi-modern #ytc-vf-btn .ytc-vf-dot{top:8px;right:11px}
#ytc-vf-btn .ytc-vf-dot[hidden]{display:none}
/* Shorts: the Filter button looks like Watch and Info and stays last in the column, blue while its popover is open */
#ytc-vf-shorts{order:99}
#ytc-vf-shorts-btn{position:relative}
#ytc-vf-shorts-btn[aria-expanded="true"]{background:rgba(62,166,255,.24);color:#3ea6ff}
html:not([dark]) #ytc-vf-shorts-btn[aria-expanded="true"]{background:rgba(6,95,212,.12);color:#065fd4}
#ytc-vf-shorts-btn .ytc-vf-dot{position:absolute;top:1px;right:1px;width:9px;height:9px;border-radius:50%;background:#065fd4;box-shadow:0 0 0 2px #fff;pointer-events:none}
html[dark] #ytc-vf-shorts-btn .ytc-vf-dot{background:#3ea6ff;box-shadow:0 0 0 2px #0f0f0f}
#ytc-vf-shorts-btn .ytc-vf-dot[hidden]{display:none}
#ytc-vf-popover.is-shorts{position:fixed;right:auto}
#ytc-vf-popover.is-shorts:focus{outline:0}
#ytc-vf-popover,#ytc-vf-popover *{box-sizing:border-box}
#movie_player:has(#ytc-vf-popover) .ytp-settings-menu{visibility:hidden!important}
/* The progress bar and controls stay visible while the popover is open, even when the pointer leaves the player */
#movie_player.ytp-autohide:has(#ytc-vf-popover) :is(.ytp-chrome-bottom,.ytp-gradient-bottom,.ytp-progress-bar-container){opacity:1!important;visibility:visible!important}
#movie_player.ytp-autohide #ytc-vf-popover{cursor:default}
#ytc-vf-popover{position:absolute;right:12px;bottom:56px;z-index:2200;width:320px;max-height:min(70vh,460px);display:flex;flex-direction:column;border-radius:12px;background:rgba(28,28,28,.96);color:#f1f1f1;box-shadow:0 12px 32px rgba(0,0,0,.6);font:400 13px/1.4 Roboto,Arial,sans-serif;backdrop-filter:blur(8px);overflow:hidden}
#ytc-vf-popover svg[viewBox]:not([fill]){flex:0 0 auto;display:block;width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
#ytc-vf-popover button{font-family:inherit;cursor:pointer}
#ytc-vf-popover button:disabled{cursor:default}
#ytc-vf-popover :is(button,select,input):focus-visible{outline:2px solid #3ea6ff;outline-offset:1px}
#ytc-vf-popover .ytc-vf-head{display:flex;align-items:center;gap:8px;padding:12px 8px 8px 16px}
#ytc-vf-popover .ytc-vf-title{font-size:15px;font-weight:500}
#ytc-vf-popover .ytc-vf-state{display:inline-flex;align-items:center;gap:6px;color:#aaa;font-size:12px}
#ytc-vf-popover .ytc-vf-state.is-video{color:#7cc2ff}
#ytc-vf-popover .ytc-vf-state.is-dirty::before{content:'';width:6px;height:6px;border-radius:50%;background:#f2b84b}
#ytc-vf-popover .ytc-vf-close{display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;margin-left:auto;padding:0;border:0;border-radius:50%;background:none;color:#ddd}
#ytc-vf-popover .ytc-vf-close svg{width:18px;height:18px}
#ytc-vf-popover .ytc-vf-top{padding:0 16px}
#ytc-vf-popover .ytc-vf-mode-row{display:grid;grid-template-columns:56px 1fr;align-items:center;gap:8px;margin:2px 0}
#ytc-vf-popover .ytc-vf-mode-row label{color:#e8e8e8;font-size:12px;font-weight:500;cursor:pointer;user-select:none}
#ytc-vf-popover .ytc-vf-select{width:100%;height:32px;padding:0 8px;border-radius:8px;border:1px solid rgba(255,255,255,.18);background:#181818;color:#f1f1f1;color-scheme:dark;font:400 13px Roboto,Arial,sans-serif;cursor:pointer}
#ytc-vf-popover .ytc-vf-adjust{display:flex;align-items:center;justify-content:space-between;min-height:28px;margin-top:8px}
#ytc-vf-popover .ytc-vf-adjust>span{color:#aaa;font-size:12px;font-weight:500}
#ytc-vf-popover .ytc-vf-adjust-acts{display:flex;align-items:center;gap:4px}
#ytc-vf-popover .ytc-vf-tb{display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 8px;border:0;border-radius:14px;background:none;color:#ddd;font-size:12.5px;font-weight:500;white-space:nowrap}
#ytc-vf-popover .ytc-vf-tb:is(:hover,:focus-visible):not(:disabled){background:rgba(255,255,255,.1)}
#ytc-vf-popover .ytc-vf-tb svg{width:14px;height:14px}
#ytc-vf-popover .ytc-vf-tb.is-blue{color:#3ea6ff}
#ytc-vf-popover .ytc-vf-tb.is-blue:is(:hover,:focus-visible),#ytc-vf-popover #ytc-vf-save[aria-expanded="true"]{background:rgba(62,166,255,.14)}
#ytc-vf-popover .ytc-vf-tb[aria-expanded="true"] svg{transform:rotate(180deg)}
#ytc-vf-popover .ytc-vf-tb.is-red{padding:0 8px 0 6px;color:#ff8a80}
#ytc-vf-popover .ytc-vf-tb.is-red:is(:hover,:focus-visible):not(:disabled){background:rgba(255,138,128,.14)}
#ytc-vf-popover .ytc-vf-tb:disabled{color:#bbb;opacity:.35}
#ytc-vf-popover .ytc-vf-sliders{flex:0 1 auto;height:154px;min-height:78px;overflow-y:auto;overscroll-behavior:contain;margin:0 6px 8px 10px;padding:0 6px;display:flex;flex-direction:column;gap:2px;scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.35) rgba(255,255,255,.06)}
/* Filter panel height: six rows, nine and a half (the cut row hints at more), or all fourteen; vfPositionPopover caps it to the player */
#ytc-vf-popover[data-height="medium"] .ytc-vf-sliders{height:246px}
#ytc-vf-popover[data-height="tall"] .ytc-vf-sliders{height:362px}
#ytc-vf-popover .ytc-vf-sliders::-webkit-scrollbar{width:6px}
#ytc-vf-popover .ytc-vf-sliders::-webkit-scrollbar-track{background:rgba(255,255,255,.06);border-radius:3px}
#ytc-vf-popover .ytc-vf-sliders::-webkit-scrollbar-thumb{background:rgba(255,255,255,.35);border-radius:3px}
#ytc-vf-popover .ytc-vf-row{display:grid;grid-template-columns:98px 1fr 44px 24px;align-items:center;gap:6px;flex:0 0 auto;min-height:24px}
#ytc-vf-popover .ytc-vf-name{display:inline-flex;align-items:center;gap:8px;justify-self:start;height:24px;margin-left:-4px;padding:0 4px;border:0;border-radius:4px;background:none;color:#fff;font-size:13px;text-align:left;white-space:nowrap;user-select:none}
#ytc-vf-popover .ytc-vf-name::before{content:'';flex:0 0 auto;width:6px;height:6px;border-radius:50%;background:#3ea6ff;transition:box-shadow .15s}
#ytc-vf-popover .ytc-vf-name:hover::before{box-shadow:0 0 0 2px rgba(62,166,255,.18)}
/* Three looks: custom (blue, white text), default (grey) and off (hollow dot, struck through), so none rests on color alone */
#ytc-vf-popover .ytc-vf-row.is-default .ytc-vf-name{color:#c4c4c4}
#ytc-vf-popover .ytc-vf-row.is-default .ytc-vf-name::before{background:#8c8c8c}
#ytc-vf-popover .ytc-vf-row.is-default input[type="range"]{--ytc-fill:#9a9a9a}
#ytc-vf-popover .ytc-vf-row.is-muted .ytc-vf-name{color:#9a9a9a;text-decoration:line-through}
#ytc-vf-popover .ytc-vf-row.is-muted .ytc-vf-name::before{background:none;box-shadow:inset 0 0 0 1.5px #9a9a9a}
#ytc-vf-popover .ytc-vf-row.is-muted .ytc-vf-name:hover::before{box-shadow:inset 0 0 0 1.5px #9a9a9a,0 0 0 2px rgba(255,255,255,.1)}
#ytc-vf-popover .ytc-vf-row.is-muted input[type="range"]{opacity:.4}
#ytc-vf-popover .ytc-vf-row input[type="range"]{-webkit-appearance:none;appearance:none;width:100%;height:24px;margin:0;padding:0;background:linear-gradient(var(--ytc-tick),var(--ytc-tick)) no-repeat var(--ytc-mark,-9px) 50%/2px 10px;cursor:pointer;--ytc-tick:rgba(255,255,255,.55);--ytc-fill:#3ea6ff;--ytc-rest:rgba(255,255,255,.2);--ytc-track:linear-gradient(to right,var(--ytc-rest) var(--ytc-from),var(--ytc-fill) var(--ytc-from),var(--ytc-fill) var(--ytc-to),var(--ytc-rest) var(--ytc-to))}
/* A 4px track filled from the default to the value, a mark at the default (all set by vfPaintSlider) and a 12px thumb */
#ytc-vf-popover .ytc-vf-row input[type="range"]::-webkit-slider-runnable-track{height:4px;border-radius:2px;background:var(--ytc-track)}
#ytc-vf-popover .ytc-vf-row input[type="range"]::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:12px;height:12px;margin-top:-4px;border:0;border-radius:50%;background:var(--ytc-fill);transition:box-shadow .15s}
#ytc-vf-popover .ytc-vf-row input[type="range"]::-moz-range-track{height:4px;border-radius:2px;background:var(--ytc-track)}
#ytc-vf-popover .ytc-vf-row input[type="range"]::-moz-range-progress{background:none}
#ytc-vf-popover .ytc-vf-row input[type="range"]::-moz-range-thumb{width:12px;height:12px;border:0;border-radius:50%;background:var(--ytc-fill);transition:box-shadow .15s}
#ytc-vf-popover .ytc-vf-row input[type="range"]:hover::-webkit-slider-thumb{box-shadow:0 0 0 4px rgba(62,166,255,.18)}
#ytc-vf-popover .ytc-vf-row input[type="range"]:hover::-moz-range-thumb{box-shadow:0 0 0 4px rgba(62,166,255,.18)}
#ytc-vf-popover .ytc-vf-row input[type="range"]:focus-visible{outline:0}
#ytc-vf-popover .ytc-vf-row input[type="range"]:focus-visible::-webkit-slider-thumb{box-shadow:0 0 0 4px rgba(62,166,255,.4)}
#ytc-vf-popover .ytc-vf-row input[type="range"]:focus-visible::-moz-range-thumb{box-shadow:0 0 0 4px rgba(62,166,255,.4)}
@media (prefers-reduced-motion:reduce){#ytc-vf-popover .ytc-vf-row input[type="range"]::-webkit-slider-thumb{transition:none}}
#ytc-vf-popover .ytc-vf-val{height:22px;padding:0 4px;border:0;border-radius:6px;background:none;color:#fff;font-size:12.5px;font-weight:500;text-align:right;font-variant-numeric:tabular-nums;cursor:text}
#ytc-vf-popover .ytc-vf-row.is-default .ytc-vf-val{color:#aaa;font-weight:400}
#ytc-vf-popover .ytc-vf-row.is-muted .ytc-vf-val{color:#9a9a9a}
#ytc-vf-popover .ytc-vf-val:hover{background:rgba(255,255,255,.1)}
#ytc-vf-popover .ytc-vf-num{width:44px;height:22px;padding:0 4px;border:1px solid #3ea6ff;border-radius:6px;background:#111;color:#fff;font:400 12.5px Roboto,Arial,sans-serif;text-align:right;font-variant-numeric:tabular-nums}
#ytc-vf-popover .ytc-vf-num:focus-visible{outline:0}
#ytc-vf-popover .ytc-vf-row-reset{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:0;border-radius:50%;background:none;color:#f1f1f1}
#ytc-vf-popover .ytc-vf-row-reset svg{width:14px;height:14px}
#ytc-vf-popover .ytc-vf-row-reset:is(:hover,:focus-visible):not(:disabled){background:rgba(255,255,255,.1)}
#ytc-vf-popover .ytc-vf-row-reset:disabled{opacity:.25}
#ytc-vf-popover .ytc-vf-foot{position:relative;display:flex;align-items:center;justify-content:flex-end;min-height:46px;padding:8px 10px 8px 16px;border-top:1px solid rgba(255,255,255,.1)}
#ytc-vf-popover .ytc-vf-menu{position:absolute;right:10px;bottom:calc(100% + 4px);z-index:1;min-width:210px;padding:6px 0;border-radius:10px;background:#282828;box-shadow:0 8px 24px rgba(0,0,0,.5)}
#ytc-vf-popover .ytc-vf-menu[hidden]{display:none}
#ytc-vf-popover .ytc-vf-menu button{display:flex;align-items:center;gap:10px;width:100%;padding:8px 14px;border:0;background:none;color:#f1f1f1;font-size:13px;text-align:left;white-space:nowrap}
#ytc-vf-popover .ytc-vf-menu button:is(:hover,:focus-visible):not(:disabled){background:rgba(255,255,255,.1);outline:0}
#ytc-vf-popover .ytc-vf-menu .ytc-vf-del{color:#ff8a80}
#ytc-vf-popover .ytc-vf-menu .ytc-vf-del.is-armed{color:#ff6b60}
#ytc-vf-popover .ytc-vf-menu button:disabled{color:#777}
#ytc-vf-popover .ytc-vf-state.is-error{min-width:0;overflow:hidden;white-space:nowrap;color:#ff8a80}
#ytc-vf-popover .ytc-vf-foot.is-naming{gap:6px}
#ytc-vf-popover .ytc-vf-foot label{flex:0 0 auto;margin-right:2px;color:#e8e8e8;font-size:12px;font-weight:500}
#ytc-vf-popover .ytc-vf-pname{flex:1 1 auto;min-width:0;height:28px;padding:0 8px;border:1px solid rgba(255,255,255,.18);border-radius:8px;background:#111;color:#f1f1f1;font:400 13px Roboto,Arial,sans-serif}
#ytc-vf-popover .ytc-vf-menu hr{height:1px;margin:6px 0;border:0;background:rgba(255,255,255,.1)}
@media (prefers-reduced-motion:reduce){#ytc-vf-popover .ytc-vf-name::before{transition:none}}
`;

  const vfLive = { videoId: '', values: { ...VF_NEUTRAL }, dirty: false };

  // The popover works on the watch page's video, or on the Short being played while Use filter in Shorts is on
  const vfShortsWanted = () => isTop && moduleOn('videoFilter') && get('vfShorts', false) === true && location.pathname.startsWith('/shorts/');
  const vfPageId = () => (vfShortsWanted() ? location.pathname : videoIdFromUrl());
  const vfPageBtn = () => document.getElementById(vfShortsWanted() ? 'ytc-vf-shorts-btn' : 'ytc-vf-btn');

  // The filter saved for this page: this video's own, or Shorts Default. null while it follows Global Default
  function vfReadOwn() {
    if (vfShortsWanted()) return vfReadShortsOwn();
    const id = videoIdFromUrl();
    const saved = id ? vfReadVideos()[id] : null;
    return saved ? vfNormalize(saved) : null;
  }
  const vfReadSaved = () => vfReadOwn() || vfReadGlobal();

  function vfLoadCurrent() {
    vfLive.videoId = vfPageId();
    vfLive.values = vfReadSaved();
    vfLive.dirty = false;
  }

  let vfLastGamma = '';
  let vfLastSharp = '';
  let vfLastColor = '';
  let vfLastTone = '';

  function vfEnsureSvgRoot() {
    let svg = document.getElementById('ytc-vf-svg');
    if (svg) return svg;
    svg = document.createElementNS(SVG_NS, 'svg');
    svg.id = 'ytc-vf-svg';
    svg.setAttribute('aria-hidden', 'true');
    svg.style.cssText = 'position:fixed;width:0;height:0;pointer-events:none;opacity:0';
    const defs = document.createElementNS(SVG_NS, 'defs');

    const makeFilter = (id) => {
      const el = document.createElementNS(SVG_NS, 'filter');
      el.id = id;
      el.setAttribute('x', '0%');
      el.setAttribute('y', '0%');
      el.setAttribute('width', '100%');
      el.setAttribute('height', '100%');
      el.setAttribute('color-interpolation-filters', 'sRGB');
      return el;
    };

    // Keep each SVG filter separate and tight-bounded so enabling one never runs the others
    const gammaFilter = makeFilter('ytc-vf-svg-gamma');
    const ct = document.createElementNS(SVG_NS, 'feComponentTransfer');
    ct.id = 'ytc-vf-gamma';
    for (const tag of ['feFuncR', 'feFuncG', 'feFuncB']) {
      const fn = document.createElementNS(SVG_NS, tag);
      fn.setAttribute('type', 'gamma');
      fn.setAttribute('amplitude', '1');
      fn.setAttribute('exponent', '1');
      fn.setAttribute('offset', '0');
      ct.append(fn);
    }
    gammaFilter.append(ct);

    const sharpFilter = makeFilter('ytc-vf-svg-sharp');
    const conv = document.createElementNS(SVG_NS, 'feConvolveMatrix');
    conv.id = 'ytc-vf-sharp';
    conv.setAttribute('order', '3');
    conv.setAttribute('preserveAlpha', 'true');
    conv.setAttribute('edgeMode', 'duplicate');
    conv.setAttribute('kernelMatrix', '0 0 0 0 1 0 0 0 0');
    sharpFilter.append(conv);

    const colorFilter = makeFilter('ytc-vf-svg-color');
    const cm = document.createElementNS(SVG_NS, 'feColorMatrix');
    cm.id = 'ytc-vf-color';
    cm.setAttribute('type', 'matrix');
    cm.setAttribute('values', '1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 1 0');
    colorFilter.append(cm);

    const toneFilter = makeFilter('ytc-vf-svg-tone');
    const toneCt = document.createElementNS(SVG_NS, 'feComponentTransfer');
    toneCt.id = 'ytc-vf-tone';
    for (const tag of ['feFuncR', 'feFuncG', 'feFuncB']) {
      const fn = document.createElementNS(SVG_NS, tag);
      fn.setAttribute('type', 'table');
      fn.setAttribute('tableValues', '0 1');
      toneCt.append(fn);
    }
    toneFilter.append(toneCt);

    defs.append(gammaFilter, sharpFilter, colorFilter, toneFilter);
    svg.append(defs);
    (document.body || document.documentElement).append(svg);
    vfLastGamma = '';
    vfLastSharp = '';
    vfLastColor = '';
    vfLastTone = '';
    return svg;
  }

  function vfEnsureSvgGamma(gamma) {
    const svg = vfEnsureSvgRoot();
    const safeGamma = vfClamp(Number.isFinite(gamma) ? gamma : 1, 0.2, 3.0);
    const exp = (1 / safeGamma).toFixed(4);
    if (exp === vfLastGamma) return;
    vfLastGamma = exp;
    for (const fn of svg.querySelectorAll('#ytc-vf-gamma > *')) fn.setAttribute('exponent', exp);
  }

  function vfEnsureSvgSharp(sharpness) {
    const svg = vfEnsureSvgRoot();
    const sharp = vfClamp(Number.isFinite(sharpness) ? sharpness : 0, 0, 100);
    const k = (sharp / 100) * 1.5;
    const c = (1 + 4 * k).toFixed(4);
    const s = (-k).toFixed(4);
    const matrix = sharp <= 0 ? '0 0 0 0 1 0 0 0 0' : `0 ${s} 0 ${s} ${c} ${s} 0 ${s} 0`;
    if (matrix === vfLastSharp) return;
    vfLastSharp = matrix;
    const conv = svg.querySelector('#ytc-vf-sharp');
    if (conv) conv.setAttribute('kernelMatrix', matrix);
  }

  function vfEnsureSvgColor(temp, tint, exp) {
    const svg = vfEnsureSvgRoot();
    const t = vfClamp(Number.isFinite(temp) ? temp : 0, -100, 100) / 100;
    const ti = vfClamp(Number.isFinite(tint) ? tint : 0, -100, 100) / 100;
    const gain = Math.pow(2, vfClamp(Number.isFinite(exp) ? exp : 0, -2.0, 2.0));
    const r = Math.max(0.05, gain * (1 + t * 0.25) * (1 + ti * 0.12)).toFixed(4);
    const g = Math.max(0.05, gain * (1 - ti * 0.22)).toFixed(4);
    const b = Math.max(0.05, gain * (1 - t * 0.25) * (1 + ti * 0.12)).toFixed(4);
    const values = `${r} 0 0 0 0 0 ${g} 0 0 0 0 0 ${b} 0 0 0 0 0 1 0`;
    if (values === vfLastColor) return;
    vfLastColor = values;
    const cm = svg.querySelector('#ytc-vf-color');
    if (cm) cm.setAttribute('values', values);
  }

  function vfEnsureSvgTone(shadows, highlights) {
    const svg = vfEnsureSvgRoot();
    const s = vfClamp(Number.isFinite(shadows) ? shadows : 0, -100, 100) / 100;
    const h = vfClamp(Number.isFinite(highlights) ? highlights : 0, -100, 100) / 100;
    const steps = 32;
    const vals = [];
    for (let i = 0; i <= steps; i++) {
      const x = i / steps;
      const wS = (1 - x) * (1 - x) * x * 1.8;
      const wH = x * x * (1 - x) * 1.8;
      vals.push(vfClamp(x + s * wS + h * wH, 0, 1).toFixed(4));
    }
    const table = vals.join(' ');
    if (table === vfLastTone) return;
    vfLastTone = table;
    for (const fn of svg.querySelectorAll('#ytc-vf-tone > *')) fn.setAttribute('tableValues', table);
  }

  function vfBuildFilter(f) {
    if (vfIsNeutral(f)) return '';
    const parts = [];
    if (!vfIsOff(f, 'brightness') && f.brightness !== 100) parts.push(`brightness(${f.brightness}%)`);
    if (!vfIsOff(f, 'contrast') && f.contrast !== 100) parts.push(`contrast(${f.contrast}%)`);
    if (!vfIsOff(f, 'saturation') && f.saturation !== 100) parts.push(`saturate(${f.saturation}%)`);
    if (!vfIsOff(f, 'hue') && f.hue !== 0) parts.push(`hue-rotate(${f.hue}deg)`);
    if (!vfIsOff(f, 'sepia') && f.sepia !== 0) parts.push(`sepia(${f.sepia}%)`);
    if (!vfIsOff(f, 'grayscale') && f.grayscale !== 0) parts.push(`grayscale(${f.grayscale}%)`);
    if (!vfIsOff(f, 'invert') && f.invert !== 0) parts.push(`invert(${f.invert}%)`);
    const effGamma = vfIsOff(f, 'gamma') ? 1 : f.gamma;
    const effSharp = vfIsOff(f, 'sharpness') ? 0 : f.sharpness;
    const effTemp = vfIsOff(f, 'temperature') ? 0 : f.temperature;
    const effTint = vfIsOff(f, 'tint') ? 0 : f.tint;
    const effExp = vfIsOff(f, 'exposure') ? 0 : f.exposure;
    const effShadows = vfIsOff(f, 'shadows') ? 0 : f.shadows;
    const effHighlights = vfIsOff(f, 'highlights') ? 0 : f.highlights;
    if (effGamma !== 1) {
      vfEnsureSvgGamma(effGamma);
      parts.push('url(#ytc-vf-svg-gamma)');
    }
    if (effTemp !== 0 || effTint !== 0 || effExp !== 0) {
      vfEnsureSvgColor(effTemp, effTint, effExp);
      parts.push('url(#ytc-vf-svg-color)');
    }
    if (effShadows !== 0 || effHighlights !== 0) {
      vfEnsureSvgTone(effShadows, effHighlights);
      parts.push('url(#ytc-vf-svg-tone)');
    }
    if (effSharp > 0) {
      vfEnsureSvgSharp(effSharp);
      parts.push('url(#ytc-vf-svg-sharp)');
    }
    return parts.join(' ');
  }

  let vfApplyRaf = 0;
  let vfApplyQueued = false;

  function vfScheduleApply() {
    if (!vfApplyRaf) {
      vfApply();
      vfApplyRaf = requestAnimationFrame(() => {
        vfApplyRaf = 0;
        if (vfApplyQueued) {
          vfApplyQueued = false;
          vfApply();
        }
      });
    } else {
      vfApplyQueued = true;
    }
  }

  function vfStatus() {
    const hasOverride = !!vfReadOwn();
    if (vfLive.dirty) return { text: 'Unsaved changes', cls: 'is-dirty', hasOverride };
    if (hasOverride) return { text: vfShortsWanted() ? 'Shorts Default' : 'Saved for this video', cls: 'is-video', hasOverride: true };
    if (!vfIsNeutral(vfLive.values)) return { text: 'Global Default', cls: '', hasOverride: false };
    return { text: 'Default', cls: '', hasOverride: false };
  }

  function vfUpdateBtn() {
    const btn = vfPageBtn();
    if (!btn) return;
    const active = !vfIsNeutral(vfLive.values);
    const dot = btn.querySelector('.ytc-vf-dot');
    if (dot) dot.hidden = !active;
    const st = vfStatus();
    btn.title = active ? `Video Filter (${st.text})` : 'Video Filter';
    btn.setAttribute('aria-label', btn.title);
    btn.setAttribute('aria-expanded', document.getElementById('ytc-vf-popover') ? 'true' : 'false');
  }

  function vfApply() {
    if (vfPageId() !== vfLive.videoId) vfLoadCurrent();
    const video = currentVideo();
    if (video) {
      const off = !isTop || !moduleOn('videoFilter') || !onWatchPage() || playerEl()?.classList.contains('ad-showing');
      video.style.filter = off ? '' : vfBuildFilter(vfLive.values);
    }
    vfApplyShorts();
    vfUpdateBtn();
  }

  // Puts a player popover centered above its button and clear of the progress bar. Returns its distance from the
  // bottom of the player, or 0 when it cannot be placed
  function popoverAboveBar(pop, btn, player) {
    if (!pop || !btn || !player) return 0;
    const pRect = player.getBoundingClientRect();
    const bRect = btn.getBoundingClientRect();
    if (!(pRect.width > 0 && bRect.width > 0)) return 0;
    const popW = pop.offsetWidth || 320;
    const targetLeft = (bRect.left - pRect.left) + (bRect.width / 2) - (popW / 2);
    pop.style.left = `${Math.round(Math.max(8, Math.min(pRect.width - popW - 8, targetLeft)))}px`;
    pop.style.right = 'auto';
    // Clears the progress bar, which the player draws above the button row; falls back to the
    // controls bar and then to the button itself when the player has no visible progress bar
    let top = bRect.top;
    for (const sel of ['.ytp-progress-bar-container', '.ytp-chrome-bottom']) {
      const r = player.querySelector(sel)?.getBoundingClientRect();
      if (r && r.height > 0 && r.top < top) { top = r.top; break; }
    }
    const bottomOffset = Math.max(48, Math.round(pRect.bottom - top + 8));
    pop.style.bottom = `${bottomOffset}px`;
    return bottomOffset;
  }

  function vfPositionPopover() {
    const pop = document.getElementById('ytc-vf-popover');
    const btn = vfPageBtn();
    if (pop && btn && vfShortsWanted()) {
      vfPositionBesideShort(pop, btn);
      return;
    }
    const player = playerEl();
    const bottomOffset = popoverAboveBar(pop, btn, player);
    // Fit inside the player: the slider list shrinks (to three rows at least) and scrolls instead
    if (bottomOffset) pop.style.maxHeight = `${Math.max(280, Math.round(player.getBoundingClientRect().height - bottomOffset - 8))}px`;
  }

  // Right of the Short's buttons, else left of the Short, else over it. A side is free when the popover fits in the
  // window there without covering an open Comments or Description panel or the Previous and Next buttons
  function vfPositionBesideShort(pop, btn) {
    const short = vfShortsPlayer()?.getBoundingClientRect();
    if (!short?.width) return;
    const vw = document.documentElement.clientWidth;
    const w = pop.offsetWidth || 320;
    const bottom = Math.min(short.bottom, window.innerHeight - 8);
    pop.style.maxHeight = `${Math.max(280, Math.round(bottom - 64))}px`;
    const top = bottom - pop.offsetHeight;
    const near = [...document.querySelectorAll('ytd-engagement-panel-section-list-renderer,#navigation-button-up,#navigation-button-down')].map((el) => el.getBoundingClientRect());
    const free = (x) => x >= 8 && x + w <= vw - 8 && !near.some((n) => n.width && n.left < x + w && n.right > x && n.top < bottom && n.bottom > top);
    const right = btn.getBoundingClientRect().right + 12;
    const left = short.left - 12 - w;
    const over = !free(right) && !free(left);
    const x = free(right) ? right : over ? vfClamp(short.left + (short.width - w) / 2, 8, Math.max(8, vw - w - 8)) : left;
    pop.style.left = `${Math.round(x)}px`;
    pop.style.bottom = `${Math.round(window.innerHeight - bottom + (over ? 12 : 0))}px`;
  }

  // Opening the popover on Shorts pauses the Short. Closing it plays on, unless the Short was already paused, the
  // user pressed Play in between, or another Short is on screen by then
  let vfHeld = null;
  const vfDropHold = () => { vfHeld = null; };
  function vfHoldShort() {
    const video = vfShortsActiveVideo();
    if (!video || video.paused) return;
    video.pause();
    vfHeld = { video, page: vfPageId() };
    video.addEventListener('play', vfDropHold, { once: true });
  }
  function vfReleaseShort() {
    const held = vfHeld;
    vfHeld = null;
    held?.video.removeEventListener('play', vfDropHold);
    if (held && held.page === vfPageId() && held.video === vfShortsActiveVideo()) held.video.play()?.catch?.(() => {});
  }

  let vfDeleteArmed = false;
  // True while a redraw nobody asked for removes the old popover content (see vfRenderPopover)
  let vfQuietRedraw = false;

  function vfCloseNativePlayerPopups(player, ownBtn) {
    if (!player) return;
    let clickedSettings = false;
    for (const el of player.querySelectorAll('.ytp-chrome-bottom button[aria-expanded="true"]')) {
      if (el === ownBtn) continue;
      if (el.classList.contains('ytp-settings-button')) clickedSettings = true;
      el.click();
    }
    if (!clickedSettings) {
      const menu = player.querySelector('.ytp-settings-menu');
      const settingsBtn = player.querySelector('.ytp-settings-button');
      if (
        menu &&
        settingsBtn &&
        !settingsBtn.hasAttribute('aria-expanded') &&
        getComputedStyle(menu).display !== 'none'
      ) {
        settingsBtn.click();
      }
    }
  }

  // YouTube shows its Settings menu at once but sets aria-expanded only after the opening animation, so a quick
  // click on Video Filter cannot close the menu yet. Close it as soon as it reports itself open.
  let vfSettingsObserver = null;
  let vfClosingSettings = false;
  function vfWatchSettingsMenu(player) {
    const settingsBtn = player?.querySelector('.ytp-settings-button');
    if (!settingsBtn) return;
    vfSettingsObserver?.disconnect();
    vfSettingsObserver = new MutationObserver(() => {
      if (settingsBtn.getAttribute('aria-expanded') !== 'true') return;
      vfClosingSettings = true;
      settingsBtn.click();
      vfClosingSettings = false;
    });
    vfSettingsObserver.observe(settingsBtn, { attributes: true, attributeFilter: ['aria-expanded'] });
  }

  function vfClosePopover() {
    vfDeleteArmed = false;
    vfNaming = null;
    vfSettingsObserver?.disconnect();
    vfSettingsObserver = null;
    document.removeEventListener('pointerdown', vfOutsidePointer, true);
    document.removeEventListener('click', vfOutsidePointer, true);
    document.removeEventListener('keydown', vfPopoverKey, true);
    window.removeEventListener('resize', vfPositionPopover);
    const pop = document.getElementById('ytc-vf-popover');
    pop?.remove();
    vfUpdateBtn();
    vfReleaseShort();
    if (pop) document.dispatchEvent(new Event('ytc-vf-closed'));
  }

  function vfOutsidePointer(e) {
    if (vfClosingSettings) return;
    const pop = document.getElementById('ytc-vf-popover');
    const btn = vfPageBtn();
    if (!pop) return;
    if (pop.contains(e.target) || (btn && btn.contains(e.target))) return;
    // A press on the Short plays or pauses it, as always, and the popover stays to go on comparing
    if (vfOnShort(e)) {
      setTimeout(vfPositionPopover, 300);
      return;
    }
    vfClosePopover();
  }

  function vfOnShort(e) {
    const player = vfShortsWanted() && vfShortsPlayer();
    if (!player) return false;
    const box = player.getBoundingClientRect();
    return player.contains(e.target) || (e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom);
  }

  function vfPopoverKey(e) {
    const pop = document.getElementById('ytc-vf-popover');
    if (!pop) return;
    if (e.key === 'Escape') {
      if (document.activeElement?.classList.contains('ytc-vf-num')) return;
      e.preventDefault();
      e.stopPropagation();
      // Escape leaves the preset name row first, then closes the Save filter menu, then the popover
      if (vfNaming) {
        vfNaming = null;
        vfRenderPopover();
        document.getElementById('ytc-vf-save')?.focus();
        return;
      }
      if (vfMenuOpen()) {
        vfCloseMenu(true);
        return;
      }
      vfClosePopover();
      vfPageBtn()?.focus();
    }
  }

  // The popover lists every filter, these four first
  const VF_FIRST_KEYS = ['brightness', 'contrast', 'saturation', 'gamma'];
  const VF_POP_PARAMS = [...VF_FIRST_KEYS.map((k) => VF_PARAMS.find((p) => p.key === k)), ...VF_PARAMS.filter((p) => !VF_FIRST_KEYS.includes(p.key))];
  // Set while Save as new preset is asking for a name: the footer shows a name row instead of Save filter
  let vfNaming = null;

  // A slider "matches" Global Default when its value and its on/off state are the same
  const vfMatchesGlobal = (values, glob, key) => values[key] === glob[key] && vfIsOff(values, key) === vfIsOff(glob, key);

  function vfMenuOpen() {
    const menu = document.querySelector('#ytc-vf-popover .ytc-vf-menu');
    return !!menu && !menu.hidden;
  }

  function vfCloseMenu(focusButton) {
    const pop = document.getElementById('ytc-vf-popover');
    const menu = pop?.querySelector('.ytc-vf-menu');
    const btn = pop?.querySelector('#ytc-vf-save');
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    btn?.setAttribute('aria-expanded', 'false');
    if (vfDeleteArmed) {
      vfDeleteArmed = false;
      const del = menu.querySelector('#ytc-vf-del-saved');
      if (del) del.lastChild.textContent = del.dataset.label;
      del?.classList.remove('is-armed');
    }
    if (focusButton) btn?.focus();
  }

  // keep: a redraw the user did not ask for (a setting change, the timed refresh) keeps what the
  // user is in the middle of: the open Save filter menu, an armed Remove, the focus, and a value
  // being typed. A redraw after an action starts fresh. The preset name row is kept either way.
  function vfRenderPopover(keep = false) {
    const shorts = vfShortsWanted();
    // On Shorts it sits beside the player, so in the page itself (or in what is shown full screen)
    const host = shorts ? document.fullscreenElement?.closest('body *') || document.body : playerEl();
    if (!host) return;
    let pop = document.getElementById('ytc-vf-popover');
    if (!pop) {
      pop = document.createElement('div');
      pop.id = 'ytc-vf-popover';
      pop.setAttribute('role', 'dialog');
      pop.setAttribute('aria-label', 'Video Filter');
      if (shorts) {
        pop.className = 'is-shorts';
        pop.tabIndex = -1;
      }
      // wheel: scrolling the list must not move on to the next Short
      for (const evt of ['click', 'mousedown', 'pointerdown', 'keydown', 'keyup', 'wheel']) {
        pop.addEventListener(evt, (e) => {
          if (evt === 'keydown' && e.key === 'Escape') return;
          e.stopPropagation();
        }, { passive: true });
      }
      // A press anywhere in the popover outside the Save filter menu closes the menu
      pop.addEventListener('pointerdown', (e) => {
        if (!e.target.closest('.ytc-vf-menu, #ytc-vf-save')) vfCloseMenu(false);
      }, true);
      host.append(pop);
    }
    const active = document.activeElement;
    const nameHadFocus = active?.id === 'ytc-vf-pop-name';
    const nameSel = nameHadFocus ? [active.selectionStart, active.selectionEnd, active.selectionDirection] : null;
    const menuWasOpen = keep && !vfNaming && vfMenuOpen();
    const wasArmed = menuWasOpen && vfDeleteArmed;
    // Menu items have no id, so the focused one is found again by its place in the menu
    const menuFocus = [...pop.querySelectorAll('.ytc-vf-menu button')].indexOf(active);
    const focusId = keep && pop.contains(active) ? active.id : '';
    // A value being typed into a slider's text field is opened again with its text, not applied
    const typing = focusId.startsWith('ytc-vf-num-')
      ? { key: focusId.slice('ytc-vf-num-'.length), value: active.value, sel: [active.selectionStart, active.selectionEnd] }
      : null;
    const listTop = pop.querySelector('.ytc-vf-sliders')?.scrollTop || 0;
    // Removing a focused text field blurs it, and its blur would apply the half-typed value
    vfQuietRedraw = keep;
    pop.textContent = '';
    vfQuietRedraw = false;
    vfDeleteArmed = false;
    pop.dataset.height = read(rowOf('vfHeight'));

    const st = vfStatus();
    const glob = vfReadGlobal();
    const icon = (name) => sheetIcon(name);
    // Set by the footer below: sliders redraw in place, and the footer has to follow the new values
    let syncFoot = () => {};

    const head = document.createElement('div');
    head.className = 'ytc-vf-head';
    const title = document.createElement('span');
    title.className = 'ytc-vf-title';
    title.textContent = 'Video Filter';
    const state = document.createElement('span');
    state.className = `ytc-vf-state ${st.cls}`.trim();
    state.textContent = st.text;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ytc-vf-close';
    closeBtn.setAttribute('aria-label', 'Close Video Filter');
    closeBtn.append(icon('x'));
    closeBtn.addEventListener('click', vfClosePopover);
    head.append(title, state, closeBtn);

    const top = document.createElement('div');
    top.className = 'ytc-vf-top';
    const modeRow = document.createElement('div');
    modeRow.className = 'ytc-vf-mode-row';
    const modeLab = document.createElement('label');
    modeLab.htmlFor = 'ytc-vf-mode';
    modeLab.textContent = 'Preset';
    const modeSelect = document.createElement('select');
    modeSelect.id = 'ytc-vf-mode';
    labelWorksControl(modeLab, modeSelect);
    modeSelect.className = 'ytc-vf-select';
    vfFillPresetSelect(modeSelect, [...(st.hasOverride ? [shorts ? ['shorts', 'Shorts Default'] : ['video', 'This video']] : []), ['global', 'Global Default']]);
    modeSelect.value = vfDetectMode(vfLive.values, true);
    modeSelect.addEventListener('change', () => {
      const choice = modeSelect.value;
      if (choice === 'custom') return;
      if (choice === 'video' || choice === 'shorts') {
        const own = vfReadOwn();
        if (!own) return;
        vfLive.values = own;
      } else if (choice === 'global') {
        vfLive.values = vfReadGlobal();
      } else {
        const preset = vfAllPresets().find((pr) => pr.id === choice);
        if (!preset) return;
        vfLive.values = vfNormalize(preset.values);
      }
      vfLive.dirty = !vfEqual(vfLive.values, vfReadSaved());
      vfApply();
      vfRenderPopover();
      document.getElementById('ytc-vf-mode')?.focus();
    });
    modeRow.append(modeLab, modeSelect);

    const adjust = document.createElement('div');
    adjust.className = 'ytc-vf-adjust';
    const adjustLab = document.createElement('span');
    adjustLab.textContent = 'Filters';
    const adjustActs = document.createElement('span');
    adjustActs.className = 'ytc-vf-adjust-acts';
    const resetAll = document.createElement('button');
    resetAll.type = 'button';
    resetAll.id = 'ytc-vf-reset';
    resetAll.className = 'ytc-vf-tb is-red';
    resetAll.title = 'Reset every slider to Global Default';
    resetAll.append(icon('reset'), document.createTextNode('Reset all'));
    resetAll.disabled = vfEqual(vfLive.values, glob);
    resetAll.addEventListener('click', () => {
      vfLive.values = vfReadGlobal();
      vfLive.dirty = !vfEqual(vfLive.values, vfReadSaved());
      vfApply();
      vfRenderPopover();
      document.getElementById('ytc-vf-mode')?.focus();
    });
    adjustActs.append(resetAll);
    adjust.append(adjustLab, adjustActs);
    top.append(modeRow, adjust);

    const sliders = document.createElement('div');
    sliders.className = 'ytc-vf-sliders';
    for (const p of VF_POP_PARAMS) {
      const row = document.createElement('div');
      row.className = 'ytc-vf-row';
      const nameBtn = document.createElement('button');
      nameBtn.type = 'button';
      nameBtn.className = 'ytc-vf-name';
      nameBtn.id = `ytc-vf-name-${p.key}`;
      nameBtn.textContent = p.label;
      const input = document.createElement('input');
      input.type = 'range';
      input.id = `ytc-vf-sl-${p.key}`;
      input.min = String(p.min);
      input.max = String(p.max);
      input.step = String(p.step);
      input.setAttribute('aria-label', p.label);
      const valBtn = document.createElement('button');
      valBtn.type = 'button';
      valBtn.className = 'ytc-vf-val';
      valBtn.id = `ytc-vf-val-${p.key}`;
      valBtn.title = `Click to type ${p.label}`;
      const rowReset = document.createElement('button');
      rowReset.type = 'button';
      rowReset.className = 'ytc-vf-row-reset';
      rowReset.id = `ytc-vf-rst-${p.key}`;
      // The look follows the filter's own default, the reset goes to Global Default: name that value
      rowReset.title = `Reset ${p.label} to ${vfFormat(p, glob[p.key])}${vfIsOff(glob, p.key) ? ', off' : ''} (global)`;
      rowReset.setAttribute('aria-label', rowReset.title);
      rowReset.append(icon('reset'));

      // Draws the row from the live values; syncRow also updates the rest of the popover and the video
      const paintRow = () => {
        const muted = vfIsOff(vfLive.values, p.key);
        vfPaintSlider(row, input, p, vfLive.values);
        nameBtn.setAttribute('aria-pressed', String(!muted));
        nameBtn.title = `Click to turn ${p.label} ${muted ? 'on' : 'off'}`;
        valBtn.textContent = vfFormat(p, vfLive.values[p.key]);
        rowReset.disabled = vfMatchesGlobal(vfLive.values, glob, p.key);
      };
      const syncRow = (throttle = false) => {
        paintRow();
        resetAll.disabled = vfEqual(vfLive.values, glob);
        modeSelect.value = vfDetectMode(vfLive.values, true);
        vfLive.dirty = !vfEqual(vfLive.values, vfReadSaved());
        const nextSt = vfStatus();
        state.textContent = nextSt.text;
        state.className = `ytc-vf-state ${nextSt.cls}`.trim();
        syncFoot();
        if (throttle) vfScheduleApply();
        else vfApply();
      };
      const onUpdate = (nextNum, throttle = false) => {
        const nextDisabled = (vfLive.values.disabled || []).filter((k) => k !== p.key);
        vfLive.values = vfNormalize({ ...vfLive.values, [p.key]: nextNum, disabled: nextDisabled });
        syncRow(throttle);
      };
      nameBtn.addEventListener('click', () => {
        const nextDisabled = new Set(vfLive.values.disabled || []);
        if (nextDisabled.has(p.key)) nextDisabled.delete(p.key);
        else nextDisabled.add(p.key);
        vfLive.values = vfNormalize({ ...vfLive.values, disabled: [...nextDisabled] });
        syncRow();
      });
      input.addEventListener('input', () => onUpdate(Number(input.value), true));
      valBtn.addEventListener('click', () => {
        // A plain text field (no up and down arrows); Enter or leaving it keeps the value, Escape cancels
        const numIn = document.createElement('input');
        numIn.type = 'text';
        numIn.inputMode = 'decimal';
        numIn.id = `ytc-vf-num-${p.key}`;
        numIn.className = 'ytc-vf-num';
        numIn.value = String(vfLive.values[p.key]);
        numIn.setAttribute('aria-label', `${p.label} value`);
        let done = false;
        const finish = (commit) => {
          if (done) return;
          done = true;
          const rawVal = numIn.value.trim();
          const parsed = rawVal === '' ? NaN : Number(rawVal);
          numIn.replaceWith(valBtn);
          if (commit && Number.isFinite(parsed)) onUpdate(parsed);
        };
        numIn.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); finish(true); }
          else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
        });
        numIn.addEventListener('blur', () => { if (!vfQuietRedraw) finish(true); });
        valBtn.replaceWith(numIn);
        numIn.focus();
        numIn.select();
      });
      rowReset.addEventListener('click', () => {
        const nextDisabled = new Set(vfLive.values.disabled || []);
        if (vfIsOff(glob, p.key)) nextDisabled.add(p.key);
        else nextDisabled.delete(p.key);
        vfLive.values = vfNormalize({ ...vfLive.values, [p.key]: glob[p.key], disabled: [...nextDisabled] });
        syncRow();
      });
      row.append(nameBtn, input, valBtn, rowReset);
      sliders.append(row);
      paintRow();
    }

    // Footer: one Save filter button whose menu saves for this video (or as Shorts Default), saves as Global Default,
    // saves a new preset, or takes the page's own filter away (greyed out while it has none; needs a second click)
    const foot = document.createElement('div');
    foot.className = 'ytc-vf-foot';
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.id = 'ytc-vf-save';
    saveBtn.className = 'ytc-vf-tb is-blue';
    saveBtn.setAttribute('aria-haspopup', 'menu');
    saveBtn.setAttribute('aria-expanded', 'false');
    saveBtn.setAttribute('aria-controls', 'ytc-vf-menu');
    saveBtn.append(document.createTextNode('Save filter'), icon('chev'));

    const menu = document.createElement('div');
    menu.id = 'ytc-vf-menu';
    menu.className = 'ytc-vf-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', 'Save filter');
    menu.hidden = true;
    const menuItem = (text, iconName, onClick) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'menuitem');
      b.append(icon(iconName), document.createTextNode(text));
      b.addEventListener('click', onClick);
      return b;
    };
    const saveOwn = () => {
      const id = videoIdFromUrl();
      if (shorts) vfWriteShorts(vfLive.values);
      else if (id) vfSaveVideo(id, vfLive.values);
    };
    const saveVid = menuItem(shorts ? 'Save as Shorts Default' : 'Save for this video', 'video', () => {
      saveOwn();
      vfLive.dirty = false;
      vfApply();
      vfRenderPopover();
      document.getElementById('ytc-vf-save')?.focus();
    });
    const saveGlob = menuItem('Save as Global Default', 'globe', () => {
      vfWriteGlobal(vfLive.values);
      if (vfReadOwn()) saveOwn();
      vfLive.dirty = false;
      vfApply();
      vfRenderPopover();
      document.getElementById('ytc-vf-save')?.focus();
    });
    const sep = document.createElement('hr');
    const delLabel = shorts ? 'Reset Shorts Default' : "Remove this video's filter";
    const delAgain = shorts ? 'Click again to reset' : 'Click again to remove';
    const delBtn = menuItem(delLabel, shorts ? 'reset' : 'trash', () => {
      if (!vfDeleteArmed) {
        vfDeleteArmed = true;
        delBtn.classList.add('is-armed');
        delBtn.lastChild.textContent = delAgain;
        return;
      }
      vfDeleteArmed = false;
      const id = videoIdFromUrl();
      if (shorts) vfClearShorts();
      else if (id) vfDeleteVideo(id);
      vfLoadCurrent();
      vfApply();
      vfRenderPopover();
      document.getElementById('ytc-vf-save')?.focus();
    });
    delBtn.id = 'ytc-vf-del-saved';
    delBtn.className = 'ytc-vf-del';
    delBtn.dataset.label = delLabel;
    delBtn.disabled = !st.hasOverride;
    delBtn.title = st.hasOverride ? '' : shorts ? 'Shorts already use Global Default' : 'Nothing is saved for this video';
    // Only the user stands Remove down; a redraw keeps it armed while there is still a filter to remove
    if (wasArmed && st.hasOverride) {
      vfDeleteArmed = true;
      delBtn.classList.add('is-armed');
      delBtn.lastChild.textContent = delAgain;
    }
    // A preset is a look for any video; it does not save anything for this video or as a default
    const savePre = menuItem('Save as new preset', 'listAdd', () => {
      vfNaming = { name: '' };
      vfRenderPopover();
      document.getElementById('ytc-vf-pop-name')?.focus();
    });
    savePre.id = 'ytc-vf-save-preset';
    // Greyed out, with the reason as its tooltip, while the values already are a preset or the list is full
    const syncSavePre = () => {
      const sameAs = vfPresetMatch(vfLive.values);
      const presetsFull = vfReadPresets().length >= VF_PRESET_LIMIT;
      savePre.disabled = !!sameAs || presetsFull;
      savePre.title = sameAs ? `Already saved as ${sameAs.label}` : presetsFull ? `${VF_PRESET_LIMIT} presets reached` : '';
    };
    syncSavePre();
    syncFoot = syncSavePre;
    menu.append(saveVid, saveGlob, savePre, sep, delBtn);

    const items = () => [...menu.querySelectorAll('button:not(:disabled)')];
    saveBtn.addEventListener('click', () => {
      if (!menu.hidden) {
        vfCloseMenu(false);
        return;
      }
      menu.hidden = false;
      saveBtn.setAttribute('aria-expanded', 'true');
      items()[0]?.focus();
    });
    menu.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
      e.preventDefault();
      const list = items();
      const at = list.indexOf(document.activeElement);
      let next = 0;
      if (e.key === 'ArrowDown') next = (at + 1) % list.length;
      else if (e.key === 'ArrowUp') next = (at - 1 + list.length) % list.length;
      else if (e.key === 'End') next = list.length - 1;
      list[next]?.focus();
    });
    menu.addEventListener('focusout', (e) => {
      if (!menu.hidden && !pop.contains(e.relatedTarget)) vfCloseMenu(false);
    });
    if (vfNaming) {
      foot.classList.add('is-naming');
      const nameLab = document.createElement('label');
      nameLab.htmlFor = 'ytc-vf-pop-name';
      nameLab.textContent = 'Preset name';
      const nameIn = document.createElement('input');
      nameIn.type = 'text';
      nameIn.id = 'ytc-vf-pop-name';
      nameIn.className = 'ytc-vf-pname';
      nameIn.maxLength = VF_PRESET_NAME_MAX;
      nameIn.autocomplete = 'off';
      nameIn.spellcheck = false;
      nameIn.value = vfNaming.name;
      const ok = document.createElement('button');
      ok.type = 'button';
      ok.id = 'ytc-vf-pop-save';
      ok.className = 'ytc-vf-tb is-blue';
      ok.textContent = 'Save';
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.id = 'ytc-vf-pop-cancel';
      cancel.className = 'ytc-vf-tb';
      cancel.textContent = 'Cancel';
      // The reason Save is off shows in the header's status slot, so the popover keeps its height
      const syncName = () => {
        const problem = vfPresetProblem(vfNaming.name, vfLive.values);
        const now = vfStatus();
        ok.disabled = problem.block;
        ok.title = problem.text;
        state.className = problem.text ? 'ytc-vf-state is-error' : `ytc-vf-state ${now.cls}`.trim();
        state.textContent = problem.text || now.text;
      };
      syncFoot = syncName;
      const done = () => {
        vfNaming = null;
        vfRenderPopover();
        document.getElementById('ytc-vf-save')?.focus();
      };
      nameIn.addEventListener('input', () => {
        vfNaming.name = nameIn.value;
        syncName();
      });
      nameIn.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        ok.click();
      });
      ok.addEventListener('click', () => {
        if (ok.disabled) return;
        vfStorePreset('', vfNaming.name, vfLive.values);
        done();
      });
      cancel.addEventListener('click', done);
      foot.append(nameLab, nameIn, ok, cancel);
      syncName();
    } else {
      foot.append(menu, saveBtn);
    }

    pop.append(head, top, sliders, foot);
    sliders.scrollTop = listTop;
    if (menuWasOpen) {
      menu.hidden = false;
      saveBtn.setAttribute('aria-expanded', 'true');
      const again = menu.querySelectorAll('button')[menuFocus];
      if (again && !again.disabled) again.focus();
      else if (menuFocus >= 0) (items()[0] || saveBtn).focus();
    }
    if (typing) {
      document.getElementById(`ytc-vf-val-${typing.key}`)?.click();
      const field = document.getElementById(focusId);
      if (field) {
        field.value = typing.value;
        field.setSelectionRange(...typing.sel);
      }
    } else if (focusId && !nameHadFocus) {
      const again = document.getElementById(focusId);
      if (again && !again.disabled && !again.closest('[hidden]')) again.focus();
    }
    if (vfNaming && nameHadFocus) {
      const nameIn = document.getElementById('ytc-vf-pop-name');
      nameIn?.focus();
      nameIn?.setSelectionRange(...nameSel);
    }
    vfPositionPopover();
    vfUpdateBtn();
  }

  function vfIcon() {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('fill', 'currentColor');
    path.setAttribute('d', 'M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z');
    svg.append(path);
    return svg;
  }

  let vfAdObserver = null;
  let vfObservedPlayer = null;
  function vfAttachAdObserver() {
    const player = playerEl();
    if (!player || player === vfObservedPlayer) return;
    if (vfAdObserver) vfAdObserver.disconnect();
    vfObservedPlayer = player;
    vfAdObserver = new MutationObserver(() => vfApply());
    vfAdObserver.observe(player, { attributes: true, attributeFilter: ['class'] });
  }

  function vfEnsureStyle() {
    if (document.getElementById('ytc-vf-style')) return;
    const style = document.createElement('style');
    style.id = 'ytc-vf-style';
    style.textContent = SHORTS_ACTION_CSS + VF_PLAYER_CSS;
    document.head.append(style);
  }

  // The button that opens the popover, in the player's controls or in a Short's column of buttons
  function vfMakeButton(id, className) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = id;
    btn.className = className;
    btn.setAttribute('aria-controls', 'ytc-vf-popover');
    btn.append(vfIcon());
    const dot = document.createElement('span');
    dot.className = 'ytc-vf-dot';
    dot.hidden = true;
    btn.append(dot);
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (document.getElementById('ytc-vf-popover')) {
        vfClosePopover();
        return;
      }
      const shorts = vfShortsWanted();
      if (shorts) vfHoldShort();
      else vfCloseNativePlayerPopups(playerEl(), btn);
      if (vfPageId() !== vfLive.videoId) vfLoadCurrent();
      vfRenderPopover();
      // On Shorts the popover is far from the button in the page, so the keyboard is taken there
      if (shorts) document.getElementById('ytc-vf-popover')?.focus({ preventScroll: true });
      else vfWatchSettingsMenu(playerEl());
      document.addEventListener('pointerdown', vfOutsidePointer, true);
      document.addEventListener('click', vfOutsidePointer, true);
      document.addEventListener('keydown', vfPopoverKey, true);
      window.addEventListener('resize', vfPositionPopover);
    });
    return btn;
  }

  function vfSyncButton() {
    const wanted = isTop && moduleOn('videoFilter') && onWatchPage();
    if (!wanted) {
      document.getElementById('ytc-vf-btn')?.remove();
      if (vfShortsWanted()) return;
      vfClosePopover();
      document.getElementById('ytc-vf-style')?.remove();
      return;
    }
    const controls = document.querySelector('#movie_player .ytp-right-controls');
    if (!controls) return;
    vfEnsureStyle();
    const btn = document.getElementById('ytc-vf-btn') || vfMakeButton('ytc-vf-btn', 'ytp-button');
    const settingsBtn = controls.querySelector('.ytp-settings-button');
    if (settingsBtn && settingsBtn.parentElement) {
      if (btn.nextElementSibling !== settingsBtn) settingsBtn.parentElement.insertBefore(btn, settingsBtn);
    } else if (btn.parentElement !== controls) {
      controls.prepend(btn);
    }
    vfUpdateBtn();
  }

  // ---------- video filter on Shorts ----------
  // Every Short gets Shorts Default, or Global Default until Shorts have their own. The Filter button opens the
  // same popover as on the watch page. No filter is saved for a single Short

  const vfShortsActiveVideo = () =>
    document.querySelector('ytd-reel-video-renderer[is-active] video') || document.querySelector('#shorts-player video');
  const vfShortsPlayer = () => {
    const video = vfShortsActiveVideo();
    return video?.closest('#player-container') || video?.closest('.html5-video-player') || null;
  };
  let vfShortsObserver = null;
  let vfShortsTimer = 0;

  // Removes the filter from every Short this script filtered, except `keep`
  function vfShortsClear(keep = null) {
    for (const v of document.querySelectorAll('video[data-ytc-vf-shorts]')) {
      if (v === keep) continue;
      v.style.filter = '';
      delete v.dataset.ytcVfShorts;
    }
  }

  function vfApplyShorts() {
    if (!vfShortsWanted()) {
      vfShortsClear();
      return;
    }
    const video = vfShortsActiveVideo();
    // Shorts renderers are recycled while swiping, so the previous one must not keep the filter
    vfShortsClear(video);
    if (!video) return;
    const ad = video.closest('.html5-video-player')?.classList.contains('ad-showing');
    const filter = ad ? '' : vfBuildFilter(vfLive.values);
    video.style.filter = filter;
    if (filter) video.dataset.ytcVfShorts = '1';
    else delete video.dataset.ytcVfShorts;
  }

  // One Filter button, moved along to the active Short's column. YouTube builds the column late: the observer
  // below runs this again once it is there
  function vfSyncShortsButton() {
    let wrap = document.getElementById('ytc-vf-shorts');
    if (!vfShortsWanted()) {
      wrap?.remove();
      return;
    }
    const bar = shortsActionBar();
    if (!bar) return;
    vfEnsureStyle();
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.id = 'ytc-vf-shorts';
      wrap.className = 'ytc-shorts-action-wrap';
      const label = document.createElement('span');
      label.className = 'ytc-shorts-action-lbl';
      label.textContent = 'Filter';
      wrap.append(vfMakeButton('ytc-vf-shorts-btn', 'ytc-shorts-action-btn'), label);
    }
    if (wrap.parentElement !== bar) bar.append(wrap);
    vfUpdateBtn();
  }

  // Watches for a new active Short, a swapped <video> and ads, only while the filter is wanted
  function vfSyncShorts() {
    const wanted = vfShortsWanted();
    if (wanted && !vfShortsObserver) {
      vfShortsObserver = new MutationObserver(() => {
        if (vfShortsTimer) return;
        vfShortsTimer = setTimeout(() => {
          vfShortsTimer = 0;
          // Another Short: unsaved changes and the popover stay behind with the old one
          if (vfPageId() !== vfLive.videoId) {
            vfClosePopover();
            vfLoadCurrent();
          }
          vfApplyShorts();
          vfSyncShortsButton();
          vfPositionPopover();
        }, 50);
      });
      vfShortsObserver.observe(document.querySelector('ytd-shorts') || document.body, {
        subtree: true, childList: true, attributes: true, attributeFilter: ['is-active', 'class'],
      });
    } else if (!wanted && vfShortsObserver) {
      vfShortsObserver.disconnect();
      vfShortsObserver = null;
      clearTimeout(vfShortsTimer);
      vfShortsTimer = 0;
    }
    vfApplyShorts();
    vfSyncShortsButton();
  }

  vfRefreshAll = () => {
    vfAttachAdObserver();
    if (!vfLive.dirty) vfLoadCurrent();
    vfSyncButton();
    vfApply();
    vfSyncShorts();
    if (document.getElementById('ytc-vf-popover')) vfRenderPopover(true);
  };

  document.addEventListener('yt-navigate-finish', () => {
    if (!isTop) return;
    vfClosePopover();
    vfLoadCurrent();
    vfRefreshAll();
    setTimeout(vfRefreshAll, 1000);
  });

  document.addEventListener('ytc-change', () => {
    if (!isTop) return;
    vfObservedPlayer = null;
    if (!document.getElementById('ytc-vf-popover') || !featureOn('videoFilter')) {
      vfLive.dirty = false;
      vfLoadCurrent();
    }
    vfRefreshAll();
  });

  // ---------- overview and diagnostics ----------

  const version = () =>
    typeof GM_info === 'object' && GM_info.script ? String(GM_info.script.version) : 'unknown';

  function infoRow(label, value) {
    const row = document.createElement('div');
    row.className = 'ytc-info';
    const name = document.createElement('span');
    name.textContent = label;
    const val = document.createElement('span');
    val.className = 'ytc-value';
    val.textContent = value;
    // Whitespace-only flex items are not rendered, so this only helps textContent
    row.append(name, ' ', val);
    return row;
  }

  const isOn = (feature) => get(`${feature.id}On`, feature.def) === true;

  let resetArmed = false;
  let armedFeature = null;

  function featureSummary(feature) {
    if (feature.id === 'general') {
      const vOn = get('gridOn', true) === true;
      const sOn = get('shortsGridOn', true) === true;
      if (vOn && sOn) return `${read(rowOf('gridColumns'))}/row \u00b7 ${read(rowOf('shortsGridColumns'))} Shorts`;
      if (vOn) return `${read(rowOf('gridColumns'))}/row`;
      if (sOn) return `${read(rowOf('shortsGridColumns'))} Shorts`;
      return 'On';
    }
    if (feature.id === 'playback') {
      const q = QUALITY.find(([value]) => value === get('quality', 'auto'));
      const speed = get('speed', 'leave');
      const qLabel = q ? q[1] : 'Auto';
      return speed === 'leave' ? qLabel : `${qLabel}, ${speed}x`;
    }
    if (feature.id === 'playlistTools') {
      return '4 sections';
    }
    if (feature.id === 'quiet') {
      return `${quietOn()} on`;
    }
    if (feature.id === 'shorts') {
      if (get('shortsToWatch', false) === true) return 'Auto-redirect';
      const l = get('shortsLayout', 'off');
      if (l === 'comments') return 'Video + Comments';
      if (l === 'description') return 'Video + Desc';
      if (l === 'video') return 'Video only';
      if (get('shortsControlsStyle', 'floating') === 'watch-bar') return 'Watch bar';
      if (get('shortsAutoAdvance', false) === true && get('shortsLoop', true) !== true) return 'Auto-next';
      if (get('shortsWatchBtn', true) === true) return 'Quick button';
      return 'On';
    }
    if (feature.id === 'videoFilter') {
      const n = Object.keys(vfReadVideos()).length;
      if (n) return `${n} saved`;
      return vfIsNeutral(vfReadGlobal()) ? 'Neutral' : 'Global';
    }
    return 'On';
  }

  function renderHub(panel) {
    panel.textContent = '';

    const bar = panelHeader('YouTube: Custom Collection');
    const desc = document.createElement('p');
    desc.className = 'ytc-desc';
    desc.textContent = 'Every feature in one place. Open one to change its settings.';
    panel.append(bar, desc, document.createElement('hr'));
    panel.setAttribute('aria-label', 'YouTube: Custom Collection');
    const heading = (text) => {
      const el = document.createElement('p');
      el.className = 'ytc-section';
      el.textContent = text;
      panel.append(el);
    };

    heading('Features');
    const rows = [];
    // Alphabetical by the label shown here, so a new feature lands in place on its own
    const ordered = [...FEATURES].sort((a, b) => a.short.localeCompare(b.short, 'en', { sensitivity: 'base' }));
    for (const feature of ordered) {
      const button = settingRow(feature.short, isOn(feature) ? featureSummary(feature) : 'Off', () => {
        panelState.feature = feature.id;
        panelState.view = 'settings';
        render();
      });
      button.append(chevron());
      rows.push([feature, button]);
      panel.append(button);
    }

    heading('Tools');
    for (const [label, value, view] of [
      ['Diagnostics', version(), 'diagnostics'],
      ['Backup', 'JSON', 'backup'],
      ['Reapply Settings', '', 'reapply'],
    ]) {
      const button = settingRow(label, value, () => {
        panelState.view = view;
        if (view === 'reapply') {
          panelState.openedFrom = 'settings';
          panelState.reapplied = false;
          panelState.reappliedAt = '';
        }
        render();
      });
      button.append(chevron());
      panel.append(button);
    }

    const reset = resetButton(resetArmed ? 'Click again to reset all settings' : 'Reset all settings', resetArmed);
    reset.addEventListener('click', () => {
      if (!resetArmed) {
        resetArmed = true;
        setResetButton(reset, 'Click again to reset all settings', true);
        return;
      }
      resetArmed = false;
      setResetButton(reset, 'Reset all settings', false);
      if (typeof GM_deleteValue === 'function') {
        for (const key of settingKeys()) GM_deleteValue(`ytc.${key}`);
      }
      // Labels are refreshed in place so the list keeps its position
      for (const [feature, button] of rows) {
        const value = button.querySelector('.ytc-value');
        if (value) value.textContent = isOn(feature) ? featureSummary(feature) : 'Off';
      }
      notifyChange();
      drawMenu();
    });
    panel.append(document.createElement('hr'), reset);

    panel.focus({ preventScroll: true });
  }

  const quietOn = () => {
    const quiet = featureById('quiet');
    return quiet.rows.filter((row) => {
      if (row.disabled && row.disabled()) return false;
      if (row.type === 'choice') return get(row.key, row.def) !== (row.key === 'answer' ? 'leave' : row.def);
      return get(row.key, row.def === true) === true;
    }).length;
  };

  function diagnosticsRows() {
    const stored = [...settingKeys()].filter((key) => GM_getValue(`ytc.${key}`) !== undefined);
    return [
      ['Script', 'youtube-custom-collection'],
      ['Version', version()],
      ['Enabled features', `${FEATURES.filter(isOn).length} of ${FEATURES.length}`],
      ['Quiet switches', `${quietOn()} on`],
      ['Stored settings', `${stored.length} of ${settingKeys().size} keys`],
      ['Settings size', `${exportSettings().length} bytes`],
      ['Page', location.pathname],
    ];
  }

  const diagnosticsText = () =>
    diagnosticsRows()
      .map(([label, value]) => `${label}: ${value}`)
      .join('\n');

  function renderDiagnostics(panel) {
    panel.textContent = '';

    const bar = panelHeader('Diagnostics', backToHub, 'Custom Collection');
    const desc = document.createElement('p');
    desc.className = 'ytc-desc';
    desc.textContent = 'What the script sees on this page. Useful when a feature does not seem to work.';
    panel.append(bar, desc, document.createElement('hr'));
    panel.setAttribute('aria-label', 'Diagnostics');

    for (const [label, value] of diagnosticsRows()) panel.append(infoRow(label, value));

    const copy = document.createElement('button');
    copy.type = 'button';
    copy.textContent = 'Copy report';
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(diagnosticsText());
        copy.textContent = 'Copied';
      } catch {
        copy.textContent = 'Clipboard blocked';
      }
    });

    panel.append(document.createElement('hr'), copy);
    copy.focus();
  }

  // ---------- reapply settings ----------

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

  function raNowTime() {
    return new Date().toTimeString().slice(0, 5);
  }

  // A readable name for the current page instead of its address
  function raPageName() {
    const p = location.pathname;
    if (p === '/watch') return 'Watch page';
    if (p === '/') return 'Home';
    if (p === '/results') return 'Search results';
    if (p === '/playlist') return 'Playlist page';
    if (p.startsWith('/shorts')) return 'Shorts';
    if (p === '/feed/subscriptions') return 'Subscriptions';
    if (p === '/feed/history') return 'History';
    if (/^\/(@|channel\/|c\/|user\/)/.test(p)) return 'Channel page';
    return p;
  }

  function reapplySnapshot() {
    const ordered = [...FEATURES].sort((a, b) => a.short.localeCompare(b.short, 'en', { sensitivity: 'base' }));
    const active = [];
    const off = [];
    for (const feature of ordered) {
      if (isOn(feature)) active.push([feature.short, featureSummary(feature)]);
      else off.push(feature.short);
    }
    const offNote = off.length
      ? `${off.length} feature${off.length === 1 ? '' : 's'} off: ${off.join(', ')}`
      : '';
    return { active: active.length > 0, items: active, offNote };
  }

  function reapplyAll() {
    document.dispatchEvent(new CustomEvent('ytc-reapply'));
    notifyChange();
    syncPlayButtons();
    backfillCurrentMeta();
  }

  let raFloatTimer = 0;

  function closeReapplyFloat() {
    clearTimeout(raFloatTimer);
    raFloatTimer = 0;
    document.removeEventListener('keydown', raFloatKey, true);
    document.getElementById('ytc-ra-float')?.remove();
    document.getElementById('ytc-ra-float-style')?.remove();
  }

  function raFloatKey(e) {
    if (e.key !== 'Escape' || document.getElementById('ytc-backdrop') || document.getElementById('ytc-dialog')) return;
    closeReapplyFloat();
  }

  function openReapplyFloat() {
    if (document.getElementById('ytc-backdrop')) closePanel();
    reapplyAll();
    closeReapplyFloat();

    const style = document.createElement('style');
    style.id = 'ytc-ra-float-style';
    style.textContent = REAPPLY_FLOAT_CSS;
    document.head.append(style);

    const snap = reapplySnapshot();
    const box = document.createElement('aside');
    box.id = 'ytc-ra-float';
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', 'Reapply Settings');

    const head = document.createElement('div');
    head.className = `ytc-raf-head${snap.active ? '' : ' is-disabled'}`;
    head.setAttribute('role', 'status');
    head.setAttribute('aria-live', 'polite');
    const textWrap = document.createElement('div');
    textWrap.className = 'ytc-raf-text';
    const title = document.createElement('p');
    title.className = 'ytc-raf-title';
    title.textContent = snap.active ? 'Settings applied' : 'Custom Collection is off';
    const meta = document.createElement('p');
    meta.className = 'ytc-raf-meta';
    meta.textContent = `${raPageName()} \u00b7 ${raNowTime()}`;
    textWrap.append(title, meta);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ytc-raf-close';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.textContent = '\u00d7';
    closeBtn.addEventListener('click', closeReapplyFloat);
    head.append(raSvg(snap.active ? 'check' : 'info', 'ytc-raf-icon'), textWrap, closeBtn);

    const list = document.createElement('div');
    list.className = 'ytc-raf-list';
    if (snap.active) {
      for (const [name, val] of snap.items) {
        const row = document.createElement('div');
        row.className = 'ytc-raf-row';
        const n = document.createElement('span');
        n.className = 'ytc-raf-name';
        n.textContent = name;
        const v = document.createElement('span');
        v.className = 'ytc-raf-val';
        v.textContent = val;
        row.append(n, v);
        list.append(row);
      }
      if (snap.offNote) {
        const off = document.createElement('div');
        off.className = 'ytc-raf-off';
        off.textContent = snap.offNote;
        list.append(off);
      }
    } else {
      const off = document.createElement('div');
      off.className = 'ytc-raf-off';
      off.textContent = 'No active rules were applied because all modules are turned off.';
      list.append(off);
    }

    const startDismiss = () => {
      clearTimeout(raFloatTimer);
      raFloatTimer = setTimeout(closeReapplyFloat, 4000);
    };
    box.addEventListener('mouseenter', () => clearTimeout(raFloatTimer));
    box.addEventListener('mouseleave', startDismiss);

    box.append(head, list);
    document.body.append(box);
    document.addEventListener('keydown', raFloatKey, true);
    startDismiss();
  }

  function renderReapply(panel) {
    closeReapplyFloat();
    panel.textContent = '';
    const fromSettings = panelState.openedFrom === 'settings';
    const applied = panelState.reapplied === true;
    const snap = reapplySnapshot();

    const bar = panelHeader('Reapply Settings', fromSettings ? backToHub : null, fromSettings ? 'Custom Collection' : '');
    panel.setAttribute('aria-label', 'Reapply Settings');

    const body = document.createElement('div');
    body.className = 'ytc-ra-body';

    const banner = document.createElement('div');
    banner.className = `ytc-ra-banner${!snap.active ? ' is-disabled' : (applied ? ' is-applied' : '')}`;
    banner.setAttribute('role', 'status');
    banner.setAttribute('aria-live', 'polite');
    const bText = document.createElement('div');
    const bTitle = document.createElement('p');
    bTitle.className = 'ytc-ra-btitle';
    bTitle.textContent = !snap.active
      ? 'Custom Collection is off'
      : (applied ? 'Settings applied on this tab' : 'Ready to reapply settings');
    const bMeta = document.createElement('p');
    bMeta.className = 'ytc-ra-bmeta';
    bMeta.textContent = applied
      ? `${raPageName()} \u00b7 ${panelState.reappliedAt}`
      : `${raPageName()} \u00b7 Applies your settings again without reloading`;
    bText.append(bTitle, bMeta);
    banner.append(raSvg(!snap.active ? 'info' : (applied ? 'check' : 'sync'), 'ytc-ra-icon'), bText);

    const secWhat = document.createElement('div');
    secWhat.className = 'ytc-ra-sec';
    const lWhat = document.createElement('h3');
    lWhat.className = 'ytc-ra-label';
    lWhat.textContent = 'Active on this page';
    const card = document.createElement('div');
    card.className = 'ytc-ra-card';
    if (snap.active) {
      for (const [name, val] of snap.items) {
        const row = document.createElement('div');
        row.className = 'ytc-ra-row';
        const n = document.createElement('span');
        n.className = 'ytc-ra-name';
        n.textContent = name;
        const v = document.createElement('span');
        v.className = 'ytc-ra-val';
        v.textContent = val;
        row.append(n, v);
        card.append(row);
      }
      if (snap.offNote) {
        const off = document.createElement('div');
        off.className = 'ytc-ra-off';
        off.textContent = snap.offNote;
        card.append(off);
      }
    } else {
      const empty = document.createElement('p');
      empty.className = 'ytc-ra-empty';
      empty.textContent = 'No active rules are enabled.';
      card.append(empty);
    }
    secWhat.append(lWhat, card);

    const secWhy = document.createElement('div');
    secWhy.className = 'ytc-ra-sec';
    const lWhy = document.createElement('h3');
    lWhy.className = 'ytc-ra-label';
    lWhy.textContent = 'Why settings can drift';
    const pWhy = document.createElement('p');
    pWhy.className = 'ytc-ra-copy';
    pWhy.textContent = 'YouTube changes the page without reloading it. When the player loads late or picks its own quality, a setting can stop sticking.';
    secWhy.append(lWhy, pWhy);

    const secHow = document.createElement('div');
    secHow.className = 'ytc-ra-sec';
    const lHow = document.createElement('h3');
    lHow.className = 'ytc-ra-label';
    lHow.textContent = 'How Reapply works';
    const howList = document.createElement('ul');
    howList.className = 'ytc-ra-how';
    for (const [icon, lead, rest] of [
      ['sync', 'Works in place: ', 'Applies every active setting again while the video keeps playing.'],
      ['shield', 'Safe: ', 'Nothing you saved is changed.'],
      ['reload', 'When to reload instead: ', "If the script's menu is missing on this tab, reload the tab once."],
    ]) {
      const li = document.createElement('li');
      const span = document.createElement('span');
      const strong = document.createElement('strong');
      strong.textContent = lead;
      span.append(strong, document.createTextNode(rest));
      li.append(raSvg(icon, 'ytc-ra-hicon'), span);
      howList.append(li);
    }
    secHow.append(lHow, howList);

    body.append(banner, secWhat, secWhy, secHow);

    const foot = document.createElement('div');
    foot.className = 'ytc-ra-foot';
    if (applied) {
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ytc-ra-btn';
      closeBtn.textContent = 'Close';
      closeBtn.addEventListener('click', closePanel);
      foot.append(closeBtn);
    }
    const primary = document.createElement('button');
    primary.type = 'button';
    primary.className = 'ytc-ra-btn is-primary';
    primary.textContent = applied ? 'Reapply again' : 'Reapply';
    primary.addEventListener('click', () => {
      reapplyAll();
      panelState.reapplied = true;
      panelState.reappliedAt = raNowTime();
      render();
    });
    foot.append(primary);

    panel.append(bar, body, foot);
    panel.focus({ preventScroll: true });
  }

  // ---------- menu ----------

  const menuIds = [];

  function playlistMenuEntry() {
    const list = location.pathname === '/playlist' ? new URLSearchParams(location.search).get('list') : null;
    if (list === 'LL') {
      return featureOn('likedTools') ? { label: 'Liked Videos Tools', action: () => openLikedToolsDialog() } : null;
    }
    if (list === 'WL') {
      return featureOn('playlistTools') ? { label: 'Watch Later Tools', action: () => openPlaylistToolsDialog() } : null;
    }
    if (featureOn('playlistTools')) return { label: 'Playlist Tools', action: () => openPlaylistToolsDialog() };
    if (featureOn('likedTools')) return { label: 'Liked Videos Tools', action: () => openLikedToolsDialog() };
    return null;
  }

  function drawMenu() {
    if (!isTop || typeof GM_registerMenuCommand !== 'function') return;
    if (menuIds.length) {
      if (typeof GM_unregisterMenuCommand !== 'function') return;
      for (const id of menuIds) GM_unregisterMenuCommand(id);
      menuIds.length = 0;
    }
    const id = GM_registerMenuCommand('Settings', () => openPanel('hub'));
    if (id !== undefined && id !== null) menuIds.push(id);
    if (featureOn('bookmarks')) {
      const marks = GM_registerMenuCommand('Video Bookmark', () => openPanel('playback', 'list', { openedFrom: 'menu' }));
      if (marks !== undefined && marks !== null) menuIds.push(marks);
    }
    const playlist = playlistMenuEntry();
    if (playlist) {
      const plTools = GM_registerMenuCommand(playlist.label, playlist.action);
      if (plTools !== undefined && plTools !== null) menuIds.push(plTools);
    }
    const bufRefresh = GM_registerMenuCommand('Reload Buffer', () => document.dispatchEvent(new CustomEvent('ytc-buffer-refresh')));
    if (bufRefresh !== undefined && bufRefresh !== null) menuIds.push(bufRefresh);
    const raSettings = GM_registerMenuCommand('Reapply Settings', () => openPanel('hub', 'reapply', { openedFrom: 'menu' }));
    if (raSettings !== undefined && raSettings !== null) menuIds.push(raSettings);
    const raNow = GM_registerMenuCommand('Reapply Settings Now', () => openReapplyFloat());
    if (raNow !== undefined && raNow !== null) menuIds.push(raNow);
  }

  document.addEventListener('ytc-change', drawMenu);
  document.addEventListener('yt-navigate-finish', drawMenu);
  window.addEventListener('popstate', drawMenu);

  drawMenu();
  syncPlayButtons();
  backfillCurrentMeta();
  vfRefreshAll();
  // The player sometimes builds its control bar after the first paint
  setTimeout(() => { syncPlayButtons(); backfillCurrentMeta(); vfRefreshAll(); }, 1500);
})();
