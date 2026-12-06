// ==UserScript==
// @name         YouTube: Video Filter
// @namespace    https://github.com/Afadfath03/Userscript
// @version      1.14
// @description  Real-time YouTube video visual filters (brightness, contrast, saturation, hue, sepia, grayscale, invert, gamma, sharpness) with presets, global defaults, and per-video overrides
// @author       Afadfath03
// @homepageURL  https://github.com/Afadfath03/Userscript
// @supportURL   https://github.com/Afadfath03/Userscript/issues
// @downloadURL  https://raw.githubusercontent.com/Afadfath03/Userscript/main/scripts/youtube/youtube-video-filter.user.js
// @updateURL    https://raw.githubusercontent.com/Afadfath03/Userscript/main/scripts/youtube/youtube-video-filter.user.js
// @icon         https://raw.githubusercontent.com/Afadfath03/Userscript/main/assets/icons/youtube/youtube-video-filter.png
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

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const VIDEO_LIMIT = 255;
  const VIDEO_ID = /^[A-Za-z0-9_-]{6,}$/;

  const PARAMS = [
    { key: 'brightness', label: 'Brightness', min: 0, max: 200, step: 1, def: 100, unit: '%' },
    { key: 'contrast', label: 'Contrast', min: 0, max: 200, step: 1, def: 100, unit: '%' },
    { key: 'saturation', label: 'Saturation', min: 0, max: 200, step: 1, def: 100, unit: '%' },
    { key: 'hue', label: 'Hue', min: -180, max: 180, step: 1, def: 0, unit: 'deg' },
    { key: 'sepia', label: 'Sepia', min: 0, max: 100, step: 1, def: 0, unit: '%' },
    { key: 'grayscale', label: 'Grayscale', min: 0, max: 100, step: 1, def: 0, unit: '%' },
    { key: 'invert', label: 'Invert', min: 0, max: 100, step: 1, def: 0, unit: '%' },
    { key: 'gamma', label: 'Gamma', min: 0.2, max: 3.0, step: 0.05, def: 1.0, unit: '' },
    { key: 'sharpness', label: 'Sharpness', min: 0, max: 100, step: 1, def: 0, unit: '%' },
  ];

  const PARAM_KEYS = new Set(PARAMS.map((p) => p.key));
  const NEUTRAL = { ...Object.fromEntries(PARAMS.map((p) => [p.key, p.def])), disabled: [] };

  const PRESETS = [
    { id: 'neutral', label: 'Neutral', values: {} },
    { id: 'vivid', label: 'Vivid', values: { brightness: 103, contrast: 112, saturation: 125 } },
    { id: 'cinema', label: 'Cinema', values: { brightness: 96, contrast: 115, saturation: 92 } },
    { id: 'warm', label: 'Warm / Night', values: { brightness: 88, contrast: 95, saturation: 90, sepia: 25 } },
    { id: 'cool', label: 'Cool', values: { brightness: 102, contrast: 108, saturation: 94, hue: -10 } },
  ];

  const get = (key, fallback) => {
    const v = GM_getValue(`ytvf.${key}`, fallback);
    return v === undefined || v === null ? fallback : v;
  };
  const put = (key, value) => GM_setValue(`ytvf.${key}`, value);
  const enabled = () => get('on', true) === true;

  const currentVideo = () => document.querySelector('#movie_player video');
  const playerEl = () => document.getElementById('movie_player');
  const videoIdFromUrl = () => {
    if (location.pathname === '/watch') return new URLSearchParams(location.search).get('v') || '';
    if (location.protocol === 'file:' || location.hostname === '127.0.0.1' || location.hostname === 'localhost') {
      return playerEl()?.dataset.previewVid || '';
    }
    return '';
  };
  const onWatchPage = () => VIDEO_ID.test(videoIdFromUrl());

  function clamp(num, min, max) {
    return Math.min(max, Math.max(min, num));
  }

  function roundParam(param, val) {
    if (param.step < 1) return Math.round(val * 100) / 100;
    return Math.round(val);
  }

  function normalizeFilter(raw) {
    const out = { ...NEUTRAL, disabled: [] };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const p of PARAMS) {
      const rv = raw[p.key];
      if (rv === null || rv === '' || typeof rv === 'boolean' || Array.isArray(rv)) continue;
      const v = Number(rv);
      if (Number.isFinite(v)) out[p.key] = roundParam(p, clamp(v, p.min, p.max));
    }
    if (Array.isArray(raw.disabled)) {
      out.disabled = [...new Set(raw.disabled.filter((k) => PARAM_KEYS.has(k)))].sort();
    }
    return out;
  }

  const isParamOff = (f, key) => Array.isArray(f.disabled) && f.disabled.includes(key);

  function isNeutral(f) {
    return PARAMS.every((p) => isParamOff(f, p.key) || f[p.key] === p.def);
  }

  function filtersEqual(a, b) {
    const da = Array.isArray(a.disabled) ? a.disabled : [];
    const db = Array.isArray(b.disabled) ? b.disabled : [];
    return (
      da.length === db.length &&
      da.every((k, i) => k === db[i]) &&
      PARAMS.every((p) => a[p.key] === b[p.key])
    );
  }

  function formatValue(p, val) {
    const shown = p.step < 1 ? Number(val).toFixed(2) : String(val);
    return p.unit ? `${shown}${p.unit}` : shown;
  }

  function summarizeFilter(f) {
    const parts = [];
    for (const p of PARAMS) {
      if (!isParamOff(f, p.key) && f[p.key] !== p.def) parts.push(`${p.label} ${formatValue(p, f[p.key])}`);
    }
    return parts.length ? parts.join(', ') : 'Neutral';
  }

  function readGlobal() {
    return normalizeFilter(get('global', NEUTRAL));
  }

  function writeGlobal(f) {
    put('global', normalizeFilter(f));
  }

  function readVideos() {
    const raw = get('videos', {});
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out = {};
    for (const [id, entry] of Object.entries(raw)) {
      if (!VIDEO_ID.test(id) || !entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const at = Number(entry.at);
      out[id] = {
        ...normalizeFilter(entry),
        at: Number.isFinite(at) ? at : 0,
        title: typeof entry.title === 'string' ? entry.title.slice(0, 120) : '',
      };
    }
    return out;
  }

  function writeVideos(map) {
    put('videos', map);
  }

  function pageTitle() {
    const h1 = document.querySelector('ytd-watch-metadata h1, #title h1');
    const raw = (h1?.textContent || document.title || '').replace(/\s*-\s*YouTube\s*$/, '').trim();
    return raw.slice(0, 120);
  }

  function saveVideo(id, f, title = '') {
    if (!VIDEO_ID.test(id)) return;
    const map = readVideos();
    map[id] = {
      ...normalizeFilter(f),
      at: Date.now(),
      title: (title || map[id]?.title || pageTitle() || '').slice(0, 120),
    };
    const keys = Object.keys(map);
    if (keys.length > VIDEO_LIMIT) {
      keys.sort((a, b) => (map[a].at || 0) - (map[b].at || 0));
      const dropCount = keys.length - VIDEO_LIMIT;
      for (let i = 0; i < dropCount; i++) delete map[keys[i]];
    }
    writeVideos(map);
  }

  function deleteVideo(id) {
    const map = readVideos();
    if (!(id in map)) return;
    delete map[id];
    writeVideos(map);
  }

  // ---------- filter engine ----------

  const live = {
    videoId: '',
    values: { ...NEUTRAL },
    dirty: false,
  };

  function resolveSavedFor(id) {
    const videos = readVideos();
    if (id && videos[id]) return { source: 'video', values: normalizeFilter(videos[id]) };
    const glob = readGlobal();
    return { source: isNeutral(glob) ? 'default' : 'global', values: glob };
  }

  function loadLiveForCurrentVideo() {
    const id = videoIdFromUrl();
    live.videoId = id;
    live.values = resolveSavedFor(id).values;
    live.dirty = false;
  }

  let lastSvgGamma = '';
  let lastSvgSharp = '';

  function ensureSvgRoot() {
    let svg = document.getElementById('ytvf-svg');
    if (svg) return svg;
    svg = document.createElementNS(SVG_NS, 'svg');
    svg.id = 'ytvf-svg';
    svg.setAttribute('aria-hidden', 'true');
    svg.style.cssText = 'position:fixed;width:0;height:0;pointer-events:none;opacity:0';
    const defs = document.createElementNS(SVG_NS, 'defs');

    // Keep gamma and sharpness in separate tight-bounded filters so enabling one never runs the other
    const gammaFilter = document.createElementNS(SVG_NS, 'filter');
    gammaFilter.id = 'ytvf-svg-gamma';
    gammaFilter.setAttribute('x', '0%');
    gammaFilter.setAttribute('y', '0%');
    gammaFilter.setAttribute('width', '100%');
    gammaFilter.setAttribute('height', '100%');
    gammaFilter.setAttribute('color-interpolation-filters', 'sRGB');
    const ct = document.createElementNS(SVG_NS, 'feComponentTransfer');
    ct.id = 'ytvf-gamma';
    for (const tag of ['feFuncR', 'feFuncG', 'feFuncB']) {
      const fn = document.createElementNS(SVG_NS, tag);
      fn.setAttribute('type', 'gamma');
      fn.setAttribute('amplitude', '1');
      fn.setAttribute('exponent', '1');
      fn.setAttribute('offset', '0');
      ct.append(fn);
    }
    gammaFilter.append(ct);

    const sharpFilter = document.createElementNS(SVG_NS, 'filter');
    sharpFilter.id = 'ytvf-svg-sharp';
    sharpFilter.setAttribute('x', '0%');
    sharpFilter.setAttribute('y', '0%');
    sharpFilter.setAttribute('width', '100%');
    sharpFilter.setAttribute('height', '100%');
    sharpFilter.setAttribute('color-interpolation-filters', 'sRGB');
    const conv = document.createElementNS(SVG_NS, 'feConvolveMatrix');
    conv.id = 'ytvf-sharp';
    conv.setAttribute('order', '3');
    conv.setAttribute('preserveAlpha', 'true');
    conv.setAttribute('edgeMode', 'duplicate');
    conv.setAttribute('kernelMatrix', '0 0 0 0 1 0 0 0 0');
    sharpFilter.append(conv);

    defs.append(gammaFilter, sharpFilter);
    svg.append(defs);
    (document.body || document.documentElement).append(svg);
    lastSvgGamma = '';
    lastSvgSharp = '';
    return svg;
  }

  function ensureSvgGamma(gamma) {
    const svg = ensureSvgRoot();
    const safeGamma = clamp(Number.isFinite(gamma) ? gamma : 1, 0.2, 3.0);
    const exp = (1 / safeGamma).toFixed(4);
    if (exp === lastSvgGamma) return;
    lastSvgGamma = exp;
    for (const fn of svg.querySelectorAll('#ytvf-gamma > *')) {
      fn.setAttribute('exponent', exp);
    }
  }

  function ensureSvgSharp(sharpness) {
    const svg = ensureSvgRoot();
    const sharp = clamp(Number.isFinite(sharpness) ? sharpness : 0, 0, 100);
    const k = (sharp / 100) * 1.5;
    const center = (1 + 4 * k).toFixed(4);
    const side = (-k).toFixed(4);
    const matrix = sharp <= 0 ? '0 0 0 0 1 0 0 0 0' : `0 ${side} 0 ${side} ${center} ${side} 0 ${side} 0`;
    if (matrix === lastSvgSharp) return;
    lastSvgSharp = matrix;
    const conv = svg.querySelector('#ytvf-sharp');
    if (conv) conv.setAttribute('kernelMatrix', matrix);
  }

  function buildFilterString(f) {
    if (isNeutral(f)) return '';
    const parts = [];
    if (!isParamOff(f, 'brightness') && f.brightness !== 100) parts.push(`brightness(${f.brightness}%)`);
    if (!isParamOff(f, 'contrast') && f.contrast !== 100) parts.push(`contrast(${f.contrast}%)`);
    if (!isParamOff(f, 'saturation') && f.saturation !== 100) parts.push(`saturate(${f.saturation}%)`);
    if (!isParamOff(f, 'hue') && f.hue !== 0) parts.push(`hue-rotate(${f.hue}deg)`);
    if (!isParamOff(f, 'sepia') && f.sepia !== 0) parts.push(`sepia(${f.sepia}%)`);
    if (!isParamOff(f, 'grayscale') && f.grayscale !== 0) parts.push(`grayscale(${f.grayscale}%)`);
    if (!isParamOff(f, 'invert') && f.invert !== 0) parts.push(`invert(${f.invert}%)`);
    const effGamma = isParamOff(f, 'gamma') ? 1 : f.gamma;
    const effSharp = isParamOff(f, 'sharpness') ? 0 : f.sharpness;
    if (effGamma !== 1) {
      ensureSvgGamma(effGamma);
      parts.push('url(#ytvf-svg-gamma)');
    }
    if (effSharp > 0) {
      ensureSvgSharp(effSharp);
      parts.push('url(#ytvf-svg-sharp)');
    }
    return parts.join(' ');
  }

  let applyRaf = 0;
  let applyQueued = false;

  function scheduleApplyFilter() {
    if (!applyRaf) {
      applyFilter();
      applyRaf = requestAnimationFrame(() => {
        applyRaf = 0;
        if (applyQueued) {
          applyQueued = false;
          applyFilter();
        }
      });
    } else {
      applyQueued = true;
    }
  }

  function applyFilter() {
    const video = currentVideo();
    if (!video) return;
    const player = playerEl();
    if (!enabled() || !onWatchPage() || (player && player.classList.contains('ad-showing'))) {
      video.style.filter = '';
      updateButtonState();
      return;
    }
    const id = videoIdFromUrl();
    if (id !== live.videoId) loadLiveForCurrentVideo();
    video.style.filter = buildFilterString(live.values);
    updateButtonState();
  }

  // ---------- player button and popover ----------

  const PLAYER_CSS = `
#ytvf-btn{position:relative;display:inline-flex;align-items:center;justify-content:center;width:48px;height:100%;padding:0;border:0;background:none;color:#fff;cursor:pointer;opacity:.9;vertical-align:top}
#ytvf-btn:hover,#ytvf-btn[aria-expanded="true"]{opacity:1}
#ytvf-btn:focus-visible{outline:2px solid #fff;outline-offset:-4px}
#ytvf-btn svg{width:22px;height:22px;display:block}
#ytvf-btn .ytvf-dot{position:absolute;top:10px;right:10px;width:6px;height:6px;border-radius:50%;background:#3ea6ff;pointer-events:none}
#ytvf-btn .ytvf-dot[hidden]{display:none}
#ytvf-popover,#ytvf-popover *{box-sizing:border-box}
#ytvf-popover{position:absolute;right:12px;bottom:56px;z-index:2200;width:310px;max-height:min(70vh,460px);display:flex;flex-direction:column;border-radius:12px;background:rgba(28,28,28,.95);color:#f1f1f1;border:1px solid rgba(255,255,255,.14);box-shadow:0 12px 32px rgba(0,0,0,.6);font-family:Roboto,Arial,sans-serif;font-size:13px;line-height:1.4;backdrop-filter:blur(8px);overflow:hidden}
#ytvf-popover .ytvf-head{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid rgba(255,255,255,.1)}
#ytvf-popover .ytvf-title{font-weight:600;font-size:13.5px}
#ytvf-popover .ytvf-pill{font-size:11px;padding:2px 7px;border-radius:999px;background:rgba(255,255,255,.1);color:#ccc}
#ytvf-popover .ytvf-pill.is-video{background:rgba(62,166,255,.22);color:#7cc2ff}
#ytvf-popover .ytvf-pill.is-dirty{background:rgba(255,193,7,.2);color:#ffd54f}
#ytvf-popover .ytvf-close{margin-left:auto;width:28px;height:28px;border:0;border-radius:50%;background:none;color:#ddd;font-size:16px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
#ytvf-popover .ytvf-close:hover{background:rgba(255,255,255,.12)}
#ytvf-popover .ytvf-body{flex:1 1 auto;overflow-y:auto;padding:10px 12px;display:flex;flex-direction:column;gap:10px}
#ytvf-popover .ytvf-mode-row{display:grid;grid-template-columns:52px 1fr;align-items:center;gap:8px}
#ytvf-popover .ytvf-mode-row label{font-size:12px;color:#d6d6d6}
#ytvf-popover .ytvf-select{width:100%;min-height:30px;padding:4px 8px;border-radius:8px;border:1px solid rgba(255,255,255,.18);background:#181818;color:#f1f1f1;font:inherit;font-size:12px;cursor:pointer}
#ytvf-popover .ytvf-select:focus-visible{outline:2px solid #3ea6ff;outline-offset:1px}
#ytvf-popover .ytvf-sliders{display:flex;flex-direction:column;gap:8px}
#ytvf-popover .ytvf-row{display:grid;grid-template-columns:72px 1fr 48px 22px;align-items:center;gap:6px}
#ytvf-popover .ytvf-row.is-muted .ytvf-name{opacity:.48;text-decoration:line-through}
#ytvf-popover .ytvf-row.is-muted input[type="range"],#ytvf-popover .ytvf-row.is-muted .ytvf-val{opacity:.42}
#ytvf-popover .ytvf-name{border:0;background:none;padding:2px 0;color:#d6d6d6;font:inherit;font-size:12px;text-align:left;white-space:nowrap;cursor:pointer;user-select:none}
#ytvf-popover .ytvf-name:hover{color:#fff}
#ytvf-popover .ytvf-row input[type="range"]{width:100%;margin:0;accent-color:#3ea6ff;cursor:pointer}
#ytvf-popover .ytvf-val{font-size:11.5px;color:#aaa;text-align:right;font-variant-numeric:tabular-nums;border:0;background:none;padding:2px 0;cursor:text}
#ytvf-popover .ytvf-val:hover{color:#fff;text-decoration:underline}
#ytvf-popover .ytvf-num{width:48px;padding:1px 3px;border-radius:4px;border:1px solid #3ea6ff;background:#111;color:#fff;font:inherit;font-size:11.5px;text-align:right;font-variant-numeric:tabular-nums}
#ytvf-popover .ytvf-row-reset{width:22px;height:22px;padding:0;border:0;border-radius:50%;background:none;color:#aaa;font-size:13px;line-height:1;cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
#ytvf-popover .ytvf-row-reset:hover:not(:disabled){background:rgba(255,255,255,.14);color:#fff}
#ytvf-popover .ytvf-row-reset:disabled{opacity:.25;cursor:default}
#ytvf-popover .ytvf-foot{display:flex;flex-wrap:wrap;gap:6px;padding:10px 12px;border-top:1px solid rgba(255,255,255,.1);background:rgba(18,18,18,.6)}
#ytvf-popover .ytvf-act{flex:1 1 auto;min-height:30px;padding:4px 8px;border-radius:8px;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.08);color:#f1f1f1;font:inherit;font-size:11.5px;cursor:pointer;white-space:nowrap}
#ytvf-popover .ytvf-act:hover{background:rgba(255,255,255,.16)}
#ytvf-popover .ytvf-act.is-primary{background:#3ea6ff;color:#0f0f0f;border-color:transparent;font-weight:600}
#ytvf-popover .ytvf-act.is-primary:hover{background:#65b8ff}
#ytvf-popover .ytvf-del{flex:1 0 100%;margin-top:2px;padding:2px 4px;border:0;background:none;color:#999;font:inherit;font-size:11px;text-align:center;cursor:pointer}
#ytvf-popover .ytvf-del:hover{color:#ddd;text-decoration:underline}
#ytvf-popover .ytvf-del.is-armed{color:#ff7b72;font-weight:500}
`;

  function filterIcon() {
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

  function statusInfo() {
    const id = videoIdFromUrl();
    const videos = readVideos();
    const hasOverride = !!(id && videos[id]);
    if (live.dirty) return { text: 'Unsaved', cls: 'is-dirty', hasOverride };
    if (hasOverride) return { text: 'Saved for video', cls: 'is-video', hasOverride: true };
    if (!isNeutral(live.values)) return { text: 'Global', cls: '', hasOverride: false };
    return { text: 'Default', cls: '', hasOverride: false };
  }

  function updateButtonState() {
    const btn = document.getElementById('ytvf-btn');
    if (!btn) return;
    const active = !isNeutral(live.values);
    const dot = btn.querySelector('.ytvf-dot');
    if (dot) dot.hidden = !active;
    const st = statusInfo();
    btn.title = active ? `Video Filter (${st.text})` : 'Video Filter';
    btn.setAttribute('aria-label', btn.title);
    btn.setAttribute('aria-expanded', document.getElementById('ytvf-popover') ? 'true' : 'false');
  }

  function positionPopover() {
    const pop = document.getElementById('ytvf-popover');
    const btn = document.getElementById('ytvf-btn');
    const player = playerEl();
    if (!pop || !btn || !player) return;
    const pRect = player.getBoundingClientRect();
    const bRect = btn.getBoundingClientRect();
    const popW = pop.offsetWidth || 310;
    if (pRect.width > 0 && bRect.width > 0) {
      const targetLeft = (bRect.left - pRect.left) + (bRect.width / 2) - (popW / 2);
      const clampedLeft = Math.max(8, Math.min(pRect.width - popW - 8, targetLeft));
      pop.style.left = `${Math.round(clampedLeft)}px`;
      pop.style.right = 'auto';
      const bottomOffset = Math.max(48, Math.round(pRect.bottom - bRect.top + 8));
      pop.style.bottom = `${bottomOffset}px`;
    }
  }

  let deleteArmed = false;

  function closeNativePlayerPopups(player, ownBtn) {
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

  function closePopover() {
    deleteArmed = false;
    document.removeEventListener('pointerdown', onOutsidePointer, true);
    document.removeEventListener('click', onOutsidePointer, true);
    document.removeEventListener('keydown', onPopoverKey, true);
    window.removeEventListener('resize', positionPopover);
    document.getElementById('ytvf-popover')?.remove();
    updateButtonState();
  }

  function onOutsidePointer(e) {
    const pop = document.getElementById('ytvf-popover');
    const btn = document.getElementById('ytvf-btn');
    if (!pop) return;
    if (pop.contains(e.target) || (btn && btn.contains(e.target))) return;
    closePopover();
  }

  function onPopoverKey(e) {
    const pop = document.getElementById('ytvf-popover');
    if (!pop) return;
    if (e.key === 'Escape') {
      if (document.activeElement?.classList.contains('ytvf-num')) return;
      e.preventDefault();
      e.stopPropagation();
      closePopover();
      document.getElementById('ytvf-btn')?.focus();
    }
  }

  function detectMode(values, includeGlobal) {
    if (includeGlobal) {
      const id = videoIdFromUrl();
      const savedVid = id ? readVideos()[id] : null;
      if (savedVid && filtersEqual(values, normalizeFilter(savedVid))) return 'video';
      const glob = readGlobal();
      if (filtersEqual(values, glob)) return 'global';
    }
    for (const preset of PRESETS) {
      if (filtersEqual(values, normalizeFilter({ ...NEUTRAL, ...preset.values }))) return preset.id;
    }
    return 'custom';
  }

  function renderPopover() {
    const player = playerEl();
    if (!player) return;
    let pop = document.getElementById('ytvf-popover');
    if (!pop) {
      pop = document.createElement('div');
      pop.id = 'ytvf-popover';
      pop.setAttribute('role', 'dialog');
      pop.setAttribute('aria-label', 'Video Filter');
      for (const evt of ['click', 'mousedown', 'pointerdown', 'keydown', 'keyup']) {
        pop.addEventListener(evt, (e) => {
          if (evt === 'keydown' && e.key === 'Escape') return;
          e.stopPropagation();
        });
      }
      player.append(pop);
    }
    pop.textContent = '';

    const st = statusInfo();

    const head = document.createElement('div');
    head.className = 'ytvf-head';
    const title = document.createElement('span');
    title.className = 'ytvf-title';
    title.textContent = 'Video Filter';
    const pill = document.createElement('span');
    pill.className = `ytvf-pill ${st.cls}`.trim();
    pill.textContent = st.text;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ytvf-close';
    closeBtn.setAttribute('aria-label', 'Close Video Filter');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', closePopover);
    head.append(title, pill, closeBtn);

    const body = document.createElement('div');
    body.className = 'ytvf-body';

    const modeRow = document.createElement('div');
    modeRow.className = 'ytvf-mode-row';
    const modeLab = document.createElement('label');
    modeLab.htmlFor = 'ytvf-mode';
    modeLab.textContent = 'Mode';
    const modeSelect = document.createElement('select');
    modeSelect.id = 'ytvf-mode';
    modeSelect.className = 'ytvf-select';
    modeSelect.setAttribute('aria-label', 'Filter mode');
    const modeOptions = [
      ...(st.hasOverride ? [['video', 'Saved for video']] : []),
      ['global', 'Global'],
      ...PRESETS.map((pr) => [pr.id, pr.label]),
      ['custom', 'Custom'],
    ];
    for (const [val, label] of modeOptions) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = label;
      modeSelect.append(opt);
    }
    modeSelect.value = detectMode(live.values, true);
    modeSelect.addEventListener('change', () => {
      deleteArmed = false;
      const choice = modeSelect.value;
      if (choice === 'custom') return;
      if (choice === 'video') {
        const id = videoIdFromUrl();
        const savedVid = id ? readVideos()[id] : null;
        if (!savedVid) return;
        live.values = normalizeFilter(savedVid);
      } else if (choice === 'global') {
        live.values = readGlobal();
      } else {
        const preset = PRESETS.find((pr) => pr.id === choice);
        if (!preset) return;
        live.values = normalizeFilter({ ...NEUTRAL, ...preset.values });
      }
      const saved = resolveSavedFor(videoIdFromUrl()).values;
      live.dirty = !filtersEqual(live.values, saved);
      applyFilter();
      renderPopover();
    });
    modeRow.append(modeLab, modeSelect);
    body.append(modeRow);

    const sliders = document.createElement('div');
    sliders.className = 'ytvf-sliders';
    for (const p of PARAMS) {
      const off = isParamOff(live.values, p.key);
      const row = document.createElement('div');
      row.className = off ? 'ytvf-row is-muted' : 'ytvf-row';

      const nameBtn = document.createElement('button');
      nameBtn.type = 'button';
      nameBtn.className = 'ytvf-name';
      nameBtn.id = `ytvf-name-${p.key}`;
      nameBtn.setAttribute('aria-pressed', String(!off));
      nameBtn.title = `Click to toggle ${p.label}`;
      nameBtn.textContent = p.label;

      const input = document.createElement('input');
      input.type = 'range';
      input.id = `ytvf-sl-${p.key}`;
      input.min = String(p.min);
      input.max = String(p.max);
      input.step = String(p.step);
      input.value = String(live.values[p.key]);
      input.setAttribute('aria-label', p.label);

      const valBtn = document.createElement('button');
      valBtn.type = 'button';
      valBtn.className = 'ytvf-val';
      valBtn.id = `ytvf-val-${p.key}`;
      valBtn.title = `Click to type ${p.label}`;
      valBtn.textContent = formatValue(p, live.values[p.key]);

      const rowReset = document.createElement('button');
      rowReset.type = 'button';
      rowReset.className = 'ytvf-row-reset';
      rowReset.id = `ytvf-rst-${p.key}`;
      rowReset.setAttribute('aria-label', `Reset ${p.label}`);
      rowReset.title = `Reset ${p.label}`;
      rowReset.textContent = '↺';
      rowReset.disabled = !off && live.values[p.key] === p.def;

      const syncRow = (throttle = false) => {
        const muted = isParamOff(live.values, p.key);
        row.className = muted ? 'ytvf-row is-muted' : 'ytvf-row';
        nameBtn.setAttribute('aria-pressed', String(!muted));
        input.value = String(live.values[p.key]);
        valBtn.textContent = formatValue(p, live.values[p.key]);
        rowReset.disabled = !muted && live.values[p.key] === p.def;
        modeSelect.value = detectMode(live.values, true);
        const saved = resolveSavedFor(videoIdFromUrl()).values;
        live.dirty = !filtersEqual(live.values, saved);
        const nextSt = statusInfo();
        pill.textContent = nextSt.text;
        pill.className = `ytvf-pill ${nextSt.cls}`.trim();
        if (throttle) scheduleApplyFilter();
        else applyFilter();
      };

      const onUpdate = (nextNum, throttle = false) => {
        const nextDisabled = (live.values.disabled || []).filter((k) => k !== p.key);
        live.values = normalizeFilter({ ...live.values, [p.key]: nextNum, disabled: nextDisabled });
        syncRow(throttle);
      };

      nameBtn.addEventListener('click', () => {
        const nextDisabled = new Set(live.values.disabled || []);
        if (nextDisabled.has(p.key)) nextDisabled.delete(p.key);
        else nextDisabled.add(p.key);
        live.values = normalizeFilter({ ...live.values, disabled: [...nextDisabled] });
        syncRow();
      });

      input.addEventListener('input', () => onUpdate(Number(input.value), true));

      valBtn.addEventListener('click', () => {
        const numIn = document.createElement('input');
        numIn.type = 'number';
        numIn.className = 'ytvf-num';
        numIn.min = String(p.min);
        numIn.max = String(p.max);
        numIn.step = String(p.step);
        numIn.value = String(live.values[p.key]);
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
          if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            finish(true);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            finish(false);
          }
        });
        numIn.addEventListener('blur', () => finish(true));
        valBtn.replaceWith(numIn);
        numIn.focus();
        numIn.select();
      });

      rowReset.addEventListener('click', () => onUpdate(p.def));
      row.append(nameBtn, input, valBtn, rowReset);
      sliders.append(row);
    }
    body.append(sliders);

    const foot = document.createElement('div');
    foot.className = 'ytvf-foot';

    const saveVid = document.createElement('button');
    saveVid.type = 'button';
    saveVid.className = 'ytvf-act is-primary';
    saveVid.textContent = 'Save for this video';
    saveVid.addEventListener('click', () => {
      const id = videoIdFromUrl();
      if (!id) return;
      saveVideo(id, live.values);
      live.dirty = false;
      applyFilter();
      renderPopover();
    });

    const saveGlob = document.createElement('button');
    saveGlob.type = 'button';
    saveGlob.className = 'ytvf-act';
    saveGlob.textContent = 'Save as global';
    saveGlob.addEventListener('click', () => {
      writeGlobal(live.values);
      const id = videoIdFromUrl();
      if (id && readVideos()[id]) {
        saveVideo(id, live.values);
      }
      live.dirty = false;
      applyFilter();
      renderPopover();
    });

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'ytvf-act';
    resetBtn.textContent = 'Reset';
    resetBtn.addEventListener('click', () => {
      live.values = { ...NEUTRAL };
      const saved = resolveSavedFor(videoIdFromUrl()).values;
      live.dirty = !filtersEqual(live.values, saved);
      applyFilter();
      renderPopover();
    });

    foot.append(saveVid, saveGlob, resetBtn);

    if (st.hasOverride) {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.id = 'ytvf-del-saved';
      delBtn.className = deleteArmed ? 'ytvf-del is-armed' : 'ytvf-del';
      delBtn.textContent = deleteArmed ? 'Click again to delete' : 'Delete saved';
      delBtn.addEventListener('click', () => {
        if (!deleteArmed) {
          deleteArmed = true;
          delBtn.className = 'ytvf-del is-armed';
          delBtn.textContent = 'Click again to delete';
          return;
        }
        deleteArmed = false;
        const id = videoIdFromUrl();
        if (id) deleteVideo(id);
        loadLiveForCurrentVideo();
        applyFilter();
        renderPopover();
      });
      foot.append(delBtn);
    }

    pop.append(head, body, foot);
    positionPopover();
    updateButtonState();
  }

  function togglePopover() {
    if (document.getElementById('ytvf-popover')) {
      closePopover();
      return;
    }
    closeNativePlayerPopups(playerEl(), document.getElementById('ytvf-btn'));
    if (videoIdFromUrl() !== live.videoId) loadLiveForCurrentVideo();
    renderPopover();
    document.addEventListener('pointerdown', onOutsidePointer, true);
    document.addEventListener('click', onOutsidePointer, true);
    document.addEventListener('keydown', onPopoverKey, true);
    window.addEventListener('resize', positionPopover);
  }

  function syncButton() {
    const wanted = enabled() && onWatchPage();
    if (!wanted) {
      closePopover();
      document.getElementById('ytvf-btn')?.remove();
      document.getElementById('ytvf-player-style')?.remove();
      return;
    }
    const controls = document.querySelector('#movie_player .ytp-right-controls');
    if (!controls) return;
    if (!document.getElementById('ytvf-player-style')) {
      const style = document.createElement('style');
      style.id = 'ytvf-player-style';
      style.textContent = PLAYER_CSS;
      document.head.append(style);
    }
    let btn = document.getElementById('ytvf-btn');
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'ytvf-btn';
      btn.className = 'ytp-button';
      btn.setAttribute('aria-controls', 'ytvf-popover');
      btn.append(filterIcon());
      const dot = document.createElement('span');
      dot.className = 'ytvf-dot';
      dot.hidden = true;
      btn.append(dot);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        togglePopover();
      });
    }
    const settingsBtn = controls.querySelector('.ytp-settings-button');
    if (settingsBtn && settingsBtn.parentElement) {
      if (btn.nextElementSibling !== settingsBtn) settingsBtn.parentElement.insertBefore(btn, settingsBtn);
    } else if (btn.parentElement !== controls) {
      controls.prepend(btn);
    }
    updateButtonState();
  }

  // ---------- settings panel ----------

  const PANEL_CSS = `
#ytvf-backdrop{position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.5)}
#ytvf-panel,#ytvf-panel *{box-sizing:border-box}
#ytvf-panel{width:clamp(320px,88vw,430px);height:min(78dvh,580px);display:flex;flex-direction:column;overflow:hidden;border-radius:14px;background:var(--yt-spec-base-background,#fff);color:var(--yt-spec-text-primary,#0f0f0f);box-shadow:0 16px 40px rgba(0,0,0,.45);font-family:Roboto,Arial,sans-serif}
#ytvf-panel:focus{outline:none}
#ytvf-panel .ytp-head{flex:0 0 auto;display:grid;grid-template-columns:36px 1fr 36px;align-items:center;gap:6px;padding:10px 12px 8px;border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.2))}
#ytvf-panel .ytp-title-wrap{min-width:0;text-align:center}
#ytvf-panel .ytp-crumb{display:block;font-size:11px;line-height:1.25;color:var(--yt-spec-text-secondary,#606060);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytvf-panel h2{margin:0;font-size:15px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytvf-panel .ytp-spacer{width:36px;height:36px}
#ytvf-panel .ytp-icon{width:36px;height:36px;min-height:36px;padding:0;justify-content:center;border-radius:50%;font-size:18px}
#ytvf-panel .ytp-body{flex:1 1 auto;overflow-y:auto;overscroll-behavior:contain;padding:8px 0 12px}
#ytvf-panel .ytp-desc{margin:4px 16px 8px;font-size:12.5px;line-height:1.45;color:var(--yt-spec-text-secondary,#606060)}
#ytvf-panel hr{margin:6px 0;border:0;border-top:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.2))}
#ytvf-panel button{display:flex;align-items:center;gap:10px;width:100%;min-height:44px;padding:0 16px;border:0;background:none;color:inherit;font:inherit;font-size:14px;text-align:left;cursor:pointer}
#ytvf-panel button:hover:not(:disabled){background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.1))}
#ytvf-panel button:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#065fd4);outline-offset:-2px}
#ytvf-panel .ytp-group.is-disabled{opacity:.42;pointer-events:none;user-select:none}
#ytvf-panel .ytp-val{margin-left:auto;font-size:13px;color:var(--yt-spec-text-secondary,#606060)}
#ytvf-panel .ytp-chev{font-size:16px;opacity:.6}
#ytvf-panel .ytp-reset{color:var(--yt-spec-text-secondary,#606060);font-size:13px}
#ytvf-panel .ytp-reset.is-armed{color:#e05a52;font-weight:500}
#ytvf-panel .ytp-section{padding:10px 16px 4px;font-size:12px;font-weight:600;color:var(--yt-spec-text-secondary,#606060);text-transform:uppercase;letter-spacing:.03em}
#ytvf-panel .ytp-label{display:block;margin:8px 16px 4px;font-size:12px;color:var(--yt-spec-text-secondary,#606060)}
#ytvf-panel .ytp-textarea{display:block;width:calc(100% - 32px);min-height:110px;margin:0 16px 8px;padding:8px 10px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.32));border-radius:8px;background:transparent;color:inherit;font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;resize:vertical;box-sizing:border-box}
#ytvf-panel .ytp-textarea:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#065fd4);outline-offset:-1px}
#ytvf-panel .ytp-import{display:block;width:calc(100% - 32px);margin:4px 16px 6px;padding:9px 14px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.32));border-radius:8px;background:transparent;color:inherit;font:inherit;text-align:center;cursor:pointer}
#ytvf-panel .ytp-import:hover:not(:disabled){background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.1))}
#ytvf-panel .ytp-import:disabled{opacity:.45;cursor:not-allowed}
#ytvf-panel .ytp-status{margin:4px 16px 10px;min-height:16px;font-size:12px;color:var(--yt-spec-text-secondary,#606060)}
#ytvf-panel .ytp-bk-card{margin:10px 14px;padding:12px 14px;border-radius:12px;background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.08));border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.18));display:flex;flex-direction:column;gap:10px}
#ytvf-panel .ytp-bk-title{margin:0;font-size:13.5px;font-weight:600}
#ytvf-panel .ytp-bk-warn{margin:10px 14px 2px;padding:10px 12px;border-radius:8px;border-left:3px solid #f9ab00;background:rgba(249,171,0,.12);font-size:12.5px;line-height:1.45}
#ytvf-panel .ytp-bk-field{display:flex;flex-direction:column;gap:4px}
#ytvf-panel .ytp-bk-field label{font-size:12px;color:var(--yt-spec-text-secondary,#606060)}
#ytvf-panel .ytp-bk-select{width:100%;min-height:36px;padding:6px 10px;border-radius:8px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.32));background:var(--yt-spec-base-background,#121212);color:inherit;font:inherit;font-size:13px;cursor:pointer}
#ytvf-panel .ytp-bk-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
#ytvf-panel .ytp-bk-link{width:auto;min-height:28px;padding:0 8px;border-radius:6px;font-size:12px;color:var(--yt-spec-call-to-action,#3ea6ff)}
#ytvf-panel button[hidden]{display:none}
#ytvf-panel .ytp-bk-list{display:flex;flex-direction:column;gap:4px}
#ytvf-panel .ytp-bk-item{border-radius:8px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.16));background:var(--yt-spec-base-background,rgba(0,0,0,.12))}
#ytvf-panel .ytp-bk-irow{display:flex;align-items:center;gap:8px;padding:6px 10px}
#ytvf-panel .ytp-bk-ilabel{flex:1 1 auto;min-width:0;display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer}
#ytvf-panel input[type="checkbox"].ytp-bk-cb{display:inline-block;flex:0 0 auto;width:16px;height:16px;margin:0;accent-color:var(--yt-spec-call-to-action,#3ea6ff);cursor:pointer}
#ytvf-panel .ytp-bk-cnt{margin-left:auto;font-size:12px;color:var(--yt-spec-text-secondary,#606060);font-variant-numeric:tabular-nums}
#ytvf-panel .ytp-bk-exp{width:28px;min-height:28px;padding:0;justify-content:center;border-radius:6px;font-size:13px;color:var(--yt-spec-text-secondary,#606060)}
#ytvf-panel .ytp-bk-det{padding:6px 12px 8px 34px;border-top:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.12));font-size:12px;line-height:1.45;color:var(--yt-spec-text-secondary,#606060);word-break:break-word}
#ytvf-panel .ytp-bk-det[hidden]{display:none}
#ytvf-panel .ytp-bk-actions{display:flex;gap:8px}
#ytvf-panel .ytp-bk-btn{flex:1 1 0;min-height:38px;padding:0 14px;border-radius:20px;justify-content:center;font-size:13px;font-weight:500;background:var(--yt-spec-10-percent-layer,rgba(128,128,128,.18))}
#ytvf-panel .ytp-bk-btn.is-primary{background:var(--yt-spec-call-to-action,#3ea6ff);color:#0f0f0f}
#ytvf-panel .ytp-bk-btn:disabled{opacity:.45;cursor:not-allowed}
#ytvf-panel .ytp-bk-src{display:flex;align-items:center;gap:8px}
#ytvf-panel .ytp-bk-file-name{flex:1 1 auto;min-width:0;font-size:12px;color:var(--yt-spec-text-secondary,#606060);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytvf-panel .ytp-bk-ta{width:100%;margin:0}
#ytvf-panel .ytp-bk-ta:disabled{opacity:.45;cursor:not-allowed}
#ytvf-panel .ytp-bk-hint{margin:0;font-size:12px;color:var(--yt-spec-text-secondary,#606060)}
#ytvf-panel .ytp-bk-err{margin:0;font-size:12px;color:#e05a52}
#ytvf-panel .ytvf-box{padding:8px 16px;display:flex;flex-direction:column;gap:10px}
#ytvf-panel .ytvf-mode-row{display:grid;grid-template-columns:56px 1fr;align-items:center;gap:8px}
#ytvf-panel .ytvf-mode-row label{font-size:13px}
#ytvf-panel .ytvf-select,#ytvf-panel .ytvf-search{min-height:34px;padding:4px 10px;border-radius:8px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.32));background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.08));color:inherit;font:inherit;font-size:13px}
#ytvf-panel .ytvf-srow{display:grid;grid-template-columns:76px 1fr 52px 24px;align-items:center;gap:6px}
#ytvf-panel .ytvf-srow.is-muted .ytvf-sname{opacity:.48;text-decoration:line-through}
#ytvf-panel .ytvf-srow.is-muted input[type="range"],#ytvf-panel .ytvf-srow.is-muted .ytvf-sval{opacity:.42}
#ytvf-panel .ytvf-sname{width:auto;min-height:24px;padding:0;font-size:13px;cursor:pointer;user-select:none}
#ytvf-panel .ytvf-srow input[type="range"]{width:100%;margin:0;accent-color:var(--yt-spec-call-to-action,#3ea6ff)}
#ytvf-panel .ytvf-sval{width:auto;min-height:24px;padding:0;justify-content:flex-end;font-size:12px;color:var(--yt-spec-text-secondary,#606060);font-variant-numeric:tabular-nums;cursor:text}
#ytvf-panel .ytvf-snum{width:52px;padding:2px 4px;border-radius:4px;border:1px solid var(--yt-spec-call-to-action,#3ea6ff);background:var(--yt-spec-base-background,#181818);color:inherit;font:inherit;font-size:12px;text-align:right;font-variant-numeric:tabular-nums}
#ytvf-panel .ytvf-srst{width:24px;min-height:24px;padding:0;justify-content:center;border-radius:50%;font-size:13px;color:var(--yt-spec-text-secondary,#606060)}
#ytvf-panel .ytvf-srst:disabled{opacity:.25;cursor:default}
#ytvf-panel .ytvf-vbar{display:flex;gap:8px;padding:8px 16px 6px}
#ytvf-panel .ytvf-vbar .ytvf-search{flex:1 1 auto;min-width:0}
#ytvf-panel .ytvf-vbar .ytvf-select{flex:0 0 auto;max-width:136px}
#ytvf-panel .ytvf-vitem{display:flex;align-items:center;gap:8px;padding:8px 16px;border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.14))}
#ytvf-panel .ytvf-vinfo{flex:1 1 auto;min-width:0}
#ytvf-panel .ytvf-vtitle{font-size:13px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytvf-panel .ytvf-vmeta{font-size:11.5px;color:var(--yt-spec-text-secondary,#606060);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytvf-panel .ytvf-vrm{width:auto;min-height:30px;padding:0 10px;border-radius:8px;font-size:12px;color:#e05a52}
#ytvf-panel .ytp-ra-body{flex:1 1 auto;overflow-y:auto;overscroll-behavior:contain;padding:14px 16px 16px;display:flex;flex-direction:column;gap:14px}
#ytvf-panel .ytp-ra-banner{display:flex;align-items:flex-start;gap:10px;padding:11px 13px;border-radius:10px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.22));background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.08))}
#ytvf-panel .ytp-ra-banner.is-applied{border-color:rgba(43,166,64,.35);background:rgba(43,166,64,.12)}
#ytvf-panel .ytp-ra-banner.is-disabled{border-color:rgba(62,166,255,.3);background:rgba(62,166,255,.1)}
#ytvf-panel .ytp-ra-icon{width:18px;height:18px;margin-top:2px;flex:0 0 auto;color:var(--yt-spec-call-to-action,#3ea6ff)}
#ytvf-panel .ytp-ra-banner.is-applied .ytp-ra-icon{color:#2ba640}
html:not([dark]) #ytvf-panel .ytp-ra-banner.is-applied .ytp-ra-icon{color:#137333}
#ytvf-panel .ytp-ra-btitle{margin:0;font-size:13.5px;font-weight:600;line-height:1.35}
#ytvf-panel .ytp-ra-bmeta{margin:2px 0 0;font-size:12px;color:var(--yt-spec-text-secondary,#606060);font-variant-numeric:tabular-nums}
#ytvf-panel .ytp-ra-sec{display:flex;flex-direction:column;gap:6px}
#ytvf-panel .ytp-ra-label{margin:0;font-size:12.5px;font-weight:600;color:var(--yt-spec-text-secondary,#606060)}
#ytvf-panel .ytp-ra-copy{margin:0;font-size:13px;line-height:1.5}
#ytvf-panel .ytp-ra-card{border-radius:10px;background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.08));border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.2));overflow:hidden}
#ytvf-panel .ytp-ra-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 12px;font-size:13px;border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.16))}
#ytvf-panel .ytp-ra-row:last-child{border-bottom:0}
#ytvf-panel .ytp-ra-name{font-weight:500}
#ytvf-panel .ytp-ra-val{font-size:12.5px;color:var(--yt-spec-text-secondary,#606060);text-align:right;font-variant-numeric:tabular-nums}
#ytvf-panel .ytp-ra-empty{margin:0;padding:11px 12px;font-size:13px;color:var(--yt-spec-text-secondary,#606060)}
#ytvf-panel .ytp-ra-how{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:7px}
#ytvf-panel .ytp-ra-how li{display:flex;align-items:flex-start;gap:9px;font-size:12.5px;line-height:1.48;color:var(--yt-spec-text-secondary,#606060)}
#ytvf-panel .ytp-ra-how strong{color:var(--yt-spec-text-primary,inherit);font-weight:600}
#ytvf-panel .ytp-ra-hicon{width:15px;height:15px;margin-top:2px;flex:0 0 auto;color:var(--yt-spec-text-secondary,#606060)}
#ytvf-panel .ytp-ra-foot{flex:0 0 auto;display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:10px 14px;border-top:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.2))}
#ytvf-panel .ytp-ra-btn{width:auto;min-height:44px;padding:0 18px;border-radius:999px;font-size:13.5px;font-weight:600;justify-content:center;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.28));background:transparent;color:inherit}
#ytvf-panel .ytp-ra-btn:hover{background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.12))}
#ytvf-panel .ytp-ra-btn:active{background:var(--yt-spec-10-percent-layer,rgba(128,128,128,.22))}
#ytvf-panel .ytp-ra-btn.is-primary{min-width:120px;border:0;background:var(--yt-spec-call-to-action,#3ea6ff);color:var(--yt-spec-text-primary-inverse,#0f0f0f)}
#ytvf-panel .ytp-ra-btn.is-primary:hover{opacity:.92}
#ytvf-panel .ytp-ra-btn.is-primary:active{opacity:.82}
`;

  const RA_FLOAT_CSS = `
#ytvf-ra-float,#ytvf-ra-float *{box-sizing:border-box}
#ytvf-ra-float{position:fixed;right:18px;bottom:18px;z-index:2147483647;width:min(320px,calc(100vw - 24px));border-radius:12px;background:var(--yt-spec-base-background,#181818);color:var(--yt-spec-text-primary,#f1f1f1);border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.24));box-shadow:0 12px 30px rgba(0,0,0,.44);font-family:Roboto,Arial,sans-serif;overflow:hidden;animation:ytvfRaPop 150ms cubic-bezier(.2,.8,.2,1)}
@media (max-width:520px){#ytvf-ra-float{left:12px;right:12px;bottom:12px;width:auto}}
@keyframes ytvfRaPop{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}
@media (prefers-reduced-motion:reduce){#ytvf-ra-float{animation:none}}
#ytvf-ra-float .ytp-raf-head{display:flex;align-items:center;gap:9px;padding:10px 10px 9px 12px;background:rgba(43,166,64,.12);border-bottom:1px solid rgba(43,166,64,.28)}
#ytvf-ra-float .ytp-raf-head.is-disabled{background:rgba(62,166,255,.1);border-bottom-color:rgba(62,166,255,.28)}
#ytvf-ra-float .ytp-raf-icon{width:16px;height:16px;flex:0 0 auto;color:#2ba640}
html:not([dark]) #ytvf-ra-float .ytp-raf-icon{color:#137333}
#ytvf-ra-float .ytp-raf-head.is-disabled .ytp-raf-icon{color:var(--yt-spec-call-to-action,#3ea6ff)}
#ytvf-ra-float .ytp-raf-text{flex:1 1 auto;min-width:0}
#ytvf-ra-float .ytp-raf-title{margin:0;font-size:13px;font-weight:600;line-height:1.3}
#ytvf-ra-float .ytp-raf-meta{margin:1px 0 0;font-size:11px;color:var(--yt-spec-text-secondary,#aaa);font-variant-numeric:tabular-nums}
#ytvf-ra-float .ytp-raf-close{width:44px;height:44px;margin:-7px -6px -7px 0;padding:0;border:0;border-radius:50%;background:transparent;color:inherit;font:inherit;font-size:18px;line-height:1;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;flex:0 0 auto}
#ytvf-ra-float .ytp-raf-close:hover{background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.14))}
#ytvf-ra-float .ytp-raf-close:active{background:var(--yt-spec-10-percent-layer,rgba(128,128,128,.24))}
#ytvf-ra-float .ytp-raf-close:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#3ea6ff);outline-offset:-2px}
#ytvf-ra-float .ytp-raf-list{padding:6px 12px 8px;display:flex;flex-direction:column}
#ytvf-ra-float .ytp-raf-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:5px 0;font-size:12px;border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.16))}
#ytvf-ra-float .ytp-raf-row:last-child{border-bottom:0}
#ytvf-ra-float .ytp-raf-name{font-weight:500}
#ytvf-ra-float .ytp-raf-val{color:var(--yt-spec-text-secondary,#aaa);text-align:right;font-variant-numeric:tabular-nums}
#ytvf-ra-float .ytp-raf-off{padding:5px 0 2px;font-size:11px;color:var(--yt-spec-text-secondary,#aaa)}
`;

  const panelState = { view: 'home', resetArmed: false, query: '', sort: 'newest', backupSub: null, openedFrom: 'settings', reapplied: false, reappliedAt: '' };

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
    panelState.resetArmed = false;
    panelState.backupSub = null;
    document.removeEventListener('keydown', onPanelKey, true);
    const backdrop = document.getElementById('ytvf-backdrop');
    if (backdrop) {
      backdrop.remove();
      unlockPageScroll();
    }
    document.getElementById('ytvf-panel-style')?.remove();
  }

  function onPanelKey(e) {
    if (e.key === 'Escape') {
      if (document.activeElement?.classList.contains('ytvf-snum')) return;
      e.stopPropagation();
      const active = document.activeElement;
      if (active && active.id === 'ytvf-backup' && active.value.trim()) {
        document.querySelector('#ytvf-panel [aria-label="Close"]')?.focus();
        return;
      }
      panelState.resetArmed = false;
      if (panelState.view === 'reapply') {
        if (panelState.openedFrom === 'settings') {
          panelState.view = 'home';
          renderPanel();
        } else {
          closePanel();
        }
      } else if (panelState.view === 'backup' && panelState.backupSub) {
        panelState.backupSub = null;
        renderPanel();
      } else if (panelState.view !== 'home') {
        panelState.view = 'home';
        panelState.backupSub = null;
        renderPanel();
      } else {
        closePanel();
      }
      return;
    }
    if (e.key !== 'Tab') return;
    const panel = document.getElementById('ytvf-panel');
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

  function makeHeader(titleText, crumbText, backFn) {
    const head = document.createElement('div');
    head.className = 'ytp-head';
    if (backFn) {
      const back = document.createElement('button');
      back.type = 'button';
      back.className = 'ytp-icon';
      back.setAttribute('aria-label', 'Back');
      back.textContent = '‹';
      back.addEventListener('click', backFn);
      head.append(back);
    } else {
      const sp = document.createElement('span');
      sp.className = 'ytp-spacer';
      head.append(sp);
    }
    const wrap = document.createElement('div');
    wrap.className = 'ytp-title-wrap';
    if (crumbText) {
      const crumb = document.createElement('span');
      crumb.className = 'ytp-crumb';
      crumb.textContent = crumbText;
      wrap.append(crumb);
    }
    const h2 = document.createElement('h2');
    h2.textContent = titleText;
    wrap.append(h2);
    head.append(wrap);

    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'ytp-icon';
    close.setAttribute('aria-label', 'Close');
    close.textContent = '×';
    close.addEventListener('click', closePanel);
    head.append(close);
    return head;
  }

  function renderPanel() {
    const panel = document.getElementById('ytvf-panel');
    if (!panel) return;
    panel.textContent = '';

    if (panelState.view === 'home') {
      panel.append(makeHeader('Video Filter', '', null));
      const body = document.createElement('div');
      body.className = 'ytp-body';

      const onBtn = document.createElement('button');
      onBtn.type = 'button';
      const onLab = document.createElement('span');
      onLab.textContent = 'Enabled';
      const onVal = document.createElement('span');
      onVal.className = 'ytp-val';
      onVal.textContent = enabled() ? 'On' : 'Off';
      onBtn.append(onLab, onVal);
      onBtn.addEventListener('click', () => {
        panelState.resetArmed = false;
        put('on', !enabled());
        syncAll();
        renderPanel();
      });
      body.append(onBtn, document.createElement('hr'));

      const group = document.createElement('div');
      group.className = enabled() ? 'ytp-group' : 'ytp-group is-disabled';

      const glob = readGlobal();
      const globBtn = document.createElement('button');
      globBtn.type = 'button';
      globBtn.disabled = !enabled();
      const gLab = document.createElement('span');
      gLab.textContent = 'Global Default';
      const gVal = document.createElement('span');
      gVal.className = 'ytp-val';
      gVal.textContent = isNeutral(glob) ? 'Neutral' : 'Custom';
      const gChev = document.createElement('span');
      gChev.className = 'ytp-chev';
      gChev.textContent = '›';
      globBtn.append(gLab, gVal, gChev);
      globBtn.addEventListener('click', () => {
        panelState.resetArmed = false;
        panelState.view = 'global';
        renderPanel();
      });

      const vids = readVideos();
      const vCount = Object.keys(vids).length;
      const vidBtn = document.createElement('button');
      vidBtn.type = 'button';
      vidBtn.disabled = !enabled();
      const vLab = document.createElement('span');
      vLab.textContent = 'Saved Videos';
      const vVal = document.createElement('span');
      vVal.className = 'ytp-val';
      vVal.textContent = `${vCount}/${VIDEO_LIMIT}`;
      const vChev = document.createElement('span');
      vChev.className = 'ytp-chev';
      vChev.textContent = '›';
      vidBtn.append(vLab, vVal, vChev);
      vidBtn.addEventListener('click', () => {
        panelState.resetArmed = false;
        panelState.view = 'videos';
        renderPanel();
      });

      group.append(globBtn, vidBtn);
      body.append(group, document.createElement('hr'));

      const backupBtn = document.createElement('button');
      backupBtn.type = 'button';
      const backupLab = document.createElement('span');
      backupLab.textContent = 'Backup';
      const backupChev = document.createElement('span');
      backupChev.className = 'ytp-chev';
      backupChev.style.marginLeft = 'auto';
      backupChev.textContent = '›';
      backupBtn.append(backupLab, backupChev);
      backupBtn.addEventListener('click', () => {
        panelState.resetArmed = false;
        panelState.view = 'backup';
        panelState.backupSub = null;
        renderPanel();
      });
      body.append(backupBtn);

      const reapplyBtn = document.createElement('button');
      reapplyBtn.type = 'button';
      const raLab = document.createElement('span');
      raLab.textContent = 'Reapply Settings';
      const raVal = document.createElement('span');
      raVal.className = 'ytp-val';
      raVal.textContent = 'Checkpoint';
      const raChev = document.createElement('span');
      raChev.className = 'ytp-chev';
      raChev.textContent = '\u203a';
      reapplyBtn.append(raLab, raVal, raChev);
      reapplyBtn.addEventListener('click', () => {
        panelState.resetArmed = false;
        panelState.view = 'reapply';
        panelState.openedFrom = 'settings';
        panelState.reapplied = false;
        panelState.reappliedAt = '';
        renderPanel();
      });
      body.append(reapplyBtn);

      const reset = document.createElement('button');
      reset.type = 'button';
      reset.className = panelState.resetArmed ? 'ytp-reset is-armed' : 'ytp-reset';
      reset.textContent = panelState.resetArmed ? 'Click again to reset all settings' : 'Reset all to defaults';
      reset.addEventListener('click', () => {
        if (!panelState.resetArmed) {
          panelState.resetArmed = true;
          renderPanel();
          return;
        }
        panelState.resetArmed = false;
        GM_deleteValue('ytvf.on');
        GM_deleteValue('ytvf.global');
        GM_deleteValue('ytvf.videos');
        loadLiveForCurrentVideo();
        syncAll();
        renderPanel();
      });
      body.append(reset);
      panel.append(body);
      return;
    }

    if (panelState.view === 'reapply') {
      closeReapplyFloat();
      const fromSettings = panelState.openedFrom === 'settings';
      const applied = panelState.reapplied === true;
      const snap = reapplySnapshot();
      panel.append(makeHeader('Reapply Settings', fromSettings ? 'Video Filter' : '', fromSettings ? () => { panelState.view = 'home'; renderPanel(); } : null));
      const rBody = document.createElement('div');
      rBody.className = 'ytp-ra-body';
      rBody.append(...buildReapplySections(snap, applied, panelState.reappliedAt));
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
        panelState.reapplied = true;
        panelState.reappliedAt = raNowTime();
        renderPanel();
      });
      foot.append(pBtn);
      panel.append(rBody, foot);
      pBtn.focus();
      return;
    }

    if (panelState.view === 'backup') {
      const GROUPS = [
        { id: 'module', label: 'Module Toggle', keys: ['on'] },
        { id: 'global', label: 'Global Default', keys: ['global'] },
        { id: 'videos', label: 'Saved Videos', keys: ['videos'] },
      ];
      const validFilterObj = (v) => {
        if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
        if ('disabled' in v && (!Array.isArray(v.disabled) || !v.disabled.every((k) => PARAM_KEYS.has(k)))) return false;
        for (const p of PARAMS) {
          if (v[p.key] !== undefined && (typeof v[p.key] !== 'number' || !Number.isFinite(v[p.key]) || v[p.key] < p.min || v[p.key] > p.max)) return false;
        }
        return true;
      };
      const validVal = (k, v) => {
        if (k === 'on') return typeof v === 'boolean';
        if (k === 'global') return validFilterObj(v);
        if (k === 'videos') {
          if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
          const entries = Object.entries(v);
          if (entries.length > VIDEO_LIMIT) return false;
          return entries.every(([id, entry]) =>
            VIDEO_ID.test(id) &&
            validFilterObj(entry) &&
            (!('at' in entry) || (typeof entry.at === 'number' && Number.isFinite(entry.at))) &&
            (!('title' in entry) || (typeof entry.title === 'string' && entry.title.length <= 120))
          );
        }
        return false;
      };
      const normalizeVideosMap = (v) => {
        const out = {};
        for (const [id, entry] of Object.entries(v)) {
          out[id] = {
            ...normalizeFilter(entry),
            at: typeof entry.at === 'number' && Number.isFinite(entry.at) ? entry.at : 0,
            title: typeof entry.title === 'string' ? entry.title.slice(0, 120) : '',
          };
        }
        return out;
      };
      const fmtVal = (k, v) => (k === 'on' ? (v ? 'On' : 'Off') : k === 'global' ? summarizeFilter(normalizeFilter(v)) : `${Object.keys(v || {}).length} videos`);
      const storedGroups = () => GROUPS.map((g) => ({
        ...g,
        entries: g.keys.map((k) => [k, GM_getValue(`ytvf.${k}`)]).filter(([, v]) => v !== undefined),
      }));
      const scriptVer = (typeof GM_info === 'object' && GM_info && GM_info.script && GM_info.script.version) ? String(GM_info.script.version) : '1.11';
      const buildExport = (selIds, fmt) => {
        const gs = storedGroups().filter((g) => selIds.has(g.id));
        if (fmt === 'txt') {
          const lines = [`youtube-video-filter backup (${scriptVer})`, `Exported: ${new Date().toISOString()}`, ''];
          for (const g of gs) {
            lines.push(`[${g.label}]`);
            if (!g.entries.length) lines.push('  (defaults only)');
            else for (const [k, v] of g.entries) lines.push(`  ${k}: ${fmtVal(k, v)}`);
            lines.push('');
          }
          return lines.join('\n').trimEnd() + '\n';
        }
        const settings = {};
        for (const g of gs) for (const [k, v] of g.entries) settings[k] = v;
        const payload = { script: 'youtube-video-filter', version: scriptVer, format: 1, exportedAt: new Date().toISOString(), settings };
        return fmt === 'compact' ? JSON.stringify(payload) : JSON.stringify(payload, null, 2);
      };
      const parseBackup = (text) => {
        let data;
        try { data = JSON.parse(text); } catch { return { error: 'That is not valid JSON.' }; }
        const settings = data && data.settings;
        if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return { error: 'That JSON has no settings object.' };
        const src = typeof data.script === 'string' ? data.script.trim() : '';
        const fromCol = src === 'youtube-custom-collection';
        if (src && src !== 'youtube-video-filter' && !fromCol) return { error: `This export belongs to "${src}".` };
        const valid = []; const skipped = [];
        for (const [rk, v] of Object.entries(settings)) {
          const k = fromCol ? (rk === 'videoFilterOn' ? 'on' : rk === 'vfGlobal' ? 'global' : rk === 'vfVideos' ? 'videos' : '') : rk;
          if (k && validVal(k, v)) valid.push([k, k === 'global' ? normalizeFilter(v) : k === 'videos' ? normalizeVideosMap(v) : v]);
          else if (!fromCol || k) skipped.push(rk);
        }
        return { valid, skipped };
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
          const cnt = document.createElement('span'); cnt.className = 'ytp-bk-cnt'; cnt.textContent = g.entries.length ? `${g.entries.length} key` : 'Default';
          lab.append(cb, nm, cnt);
          const det = document.createElement('div'); det.className = 'ytp-bk-det'; det.hidden = true;
          det.textContent = g.entries.length ? g.entries.map(([k, v]) => `${k}: ${fmtVal(k, v)}`).join(' · ') : 'Using default value';
          const exp = document.createElement('button'); exp.type = 'button'; exp.className = 'ytp-bk-exp'; exp.setAttribute('aria-expanded', 'false'); exp.setAttribute('aria-label', `Details for ${g.label}`); exp.textContent = '\u25b8';
          exp.addEventListener('click', () => { const open = det.hidden; det.hidden = !open; exp.setAttribute('aria-expanded', String(open)); exp.textContent = open ? '\u25be' : '\u25b8'; });
          irow.append(lab, exp); item.append(irow, det); list.append(item);
        }
        return list;
      };
      const navItem = (label, valText, onClick) => {
        const b = document.createElement('button'); b.type = 'button';
        const l = document.createElement('span'); l.textContent = label;
        const v = document.createElement('span'); v.className = 'ytp-val'; v.textContent = valText;
        const c = document.createElement('span'); c.className = 'ytp-chev'; c.textContent = '\u203a';
        b.append(l, v, c); b.addEventListener('click', onClick); return b;
      };
      const body = document.createElement('div'); body.className = 'ytp-body';

      if (panelState.backupSub === 'export') {
        panel.append(makeHeader('Export', 'Video Filter \u203a Backup', () => { panelState.backupSub = null; renderPanel(); }), body);
        const gs = storedGroups(); const sel = new Set(gs.map((g) => g.id));
        const card = document.createElement('div'); card.className = 'ytp-bk-card';
        const fmtField = document.createElement('div'); fmtField.className = 'ytp-bk-field';
        const fmtLab = document.createElement('label'); fmtLab.htmlFor = 'ytvf-export-format'; fmtLab.textContent = 'Format';
        const fmtSel = document.createElement('select'); fmtSel.id = 'ytvf-export-format'; fmtSel.className = 'ytp-bk-select';
        for (const [v, t] of [['json', 'JSON (Formatted)'], ['compact', 'JSON (Compact)'], ['txt', 'Plain text summary (.txt)']]) { const o = document.createElement('option'); o.value = v; o.textContent = t; fmtSel.append(o); }
        fmtField.append(fmtLab, fmtSel);
        const hd = document.createElement('div'); hd.className = 'ytp-bk-head';
        const ti = document.createElement('span'); ti.className = 'ytp-bk-title'; ti.textContent = 'Select sections';
        const tg = document.createElement('button'); tg.type = 'button'; tg.className = 'ytp-bk-link'; tg.textContent = 'Deselect all';
        hd.append(ti, tg);
        const acts = document.createElement('div'); acts.className = 'ytp-bk-actions';
        const copyBtn = document.createElement('button'); copyBtn.id = 'ytvf-export-copy'; copyBtn.type = 'button'; copyBtn.className = 'ytp-bk-btn'; copyBtn.textContent = 'Copy';
        const dlBtn = document.createElement('button'); dlBtn.id = 'ytvf-export-download'; dlBtn.type = 'button'; dlBtn.className = 'ytp-bk-btn is-primary'; dlBtn.textContent = 'Download .json';
        acts.append(copyBtn, dlBtn);
        const status = document.createElement('p'); status.className = 'ytp-status'; status.setAttribute('role', 'status');
        const sync = () => { tg.textContent = sel.size === gs.length ? 'Deselect all' : 'Select all'; copyBtn.disabled = sel.size === 0; dlBtn.disabled = sel.size === 0; dlBtn.textContent = fmtSel.value === 'txt' ? 'Download .txt' : 'Download .json'; };
        const listEl = makeList(gs, sel, sync, 'ytvf-exp');
        tg.addEventListener('click', () => { const all = sel.size !== gs.length; sel.clear(); if (all) for (const g of gs) sel.add(g.id); for (const cb of listEl.querySelectorAll('input[type="checkbox"]')) cb.checked = all; sync(); });
        fmtSel.addEventListener('change', sync);
        let ct = 0;
        copyBtn.addEventListener('click', async () => { clearTimeout(ct); try { await navigator.clipboard.writeText(buildExport(sel, fmtSel.value)); copyBtn.textContent = 'Copied'; status.textContent = ''; ct = setTimeout(() => { if (copyBtn.isConnected) copyBtn.textContent = 'Copy'; }, 1500); } catch { status.textContent = 'Clipboard blocked. Use Download instead.'; } });
        let dt = 0;
        dlBtn.addEventListener('click', () => { clearTimeout(dt); const ext = fmtSel.value === 'txt' ? 'txt' : 'json'; const blob = new Blob([buildExport(sel, fmtSel.value)], { type: ext === 'txt' ? 'text/plain' : 'application/json' }); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `youtube-video-filter-${new Date().toISOString().slice(0, 10)}.${ext}`; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); dlBtn.textContent = 'Downloaded'; dt = setTimeout(() => { if (dlBtn.isConnected) sync(); }, 1500); });
        card.append(fmtField, hd, listEl, acts); body.append(card, status); sync(); fmtSel.focus(); return;
      }

      if (panelState.backupSub === 'import') {
        panel.append(makeHeader('Import', 'Video Filter \u203a Backup', () => { panelState.backupSub = null; renderPanel(); }), body);
        const warn = document.createElement('div'); warn.className = 'ytp-bk-warn'; warn.textContent = 'Importing will replace the settings you check below. Unchecked sections stay untouched.';
        const srcCard = document.createElement('div'); srcCard.className = 'ytp-bk-card';
        const srcTitle = document.createElement('p'); srcTitle.className = 'ytp-bk-title'; srcTitle.textContent = 'Choose a backup source';
        const fileIn = document.createElement('input'); fileIn.id = 'ytvf-backup-file'; fileIn.type = 'file'; fileIn.accept = '.json,application/json'; fileIn.hidden = true; fileIn.style.display = 'none';
        const fRow = document.createElement('div'); fRow.className = 'ytp-bk-src';
        const fBtn = document.createElement('button'); fBtn.id = 'ytvf-backup-file-btn'; fBtn.type = 'button'; fBtn.className = 'ytp-bk-btn'; fBtn.textContent = 'Select .json file';
        const fName = document.createElement('span'); fName.className = 'ytp-bk-file-name';
        const fClr = document.createElement('button'); fClr.type = 'button'; fClr.className = 'ytp-bk-link'; fClr.textContent = 'Clear'; fClr.hidden = true;
        fRow.append(fBtn, fName, fClr);
        const pHead = document.createElement('div'); pHead.className = 'ytp-bk-head';
        const pLab = document.createElement('label'); pLab.htmlFor = 'ytvf-backup'; pLab.style.fontSize = '12px'; pLab.textContent = 'Or paste JSON';
        const pClr = document.createElement('button'); pClr.type = 'button'; pClr.className = 'ytp-bk-link'; pClr.textContent = 'Clear'; pClr.hidden = true;
        pHead.append(pLab, pClr);
        const box = document.createElement('textarea'); box.id = 'ytvf-backup'; box.className = 'ytp-textarea ytp-bk-ta'; box.spellcheck = false; box.placeholder = 'Paste exported JSON here';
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
          const imp = document.createElement('button'); imp.id = 'ytvf-import'; imp.type = 'button'; imp.className = 'ytp-bk-btn is-primary';
          const syncImp = () => { const c = gs.filter((g) => checked.has(g.id)).reduce((s, g) => s + g.entries.length, 0); ptg.textContent = checked.size === gs.length ? 'Deselect all' : 'Select all'; imp.disabled = checked.size === 0; imp.textContent = c ? `Apply ${c} checked setting${c === 1 ? '' : 's'}` : 'Select at least one section'; };
          const listEl = makeList(gs, checked, syncImp, 'ytvf-imp');
          ptg.addEventListener('click', () => { const all = checked.size !== gs.length; checked.clear(); if (all) for (const g of gs) checked.add(g.id); for (const cb of listEl.querySelectorAll('input[type="checkbox"]')) cb.checked = all; syncImp(); });
          imp.addEventListener('click', () => {
            if (!checked.size) return;
            const chosen = gs.filter((g) => checked.has(g.id));
            if (typeof GM_deleteValue === 'function') for (const g of chosen) for (const k of g.keys) GM_deleteValue(`ytvf.${k}`);
            let applied = 0;
            for (const g of chosen) for (const [k, v] of g.entries) { put(k, v); applied++; }
            loadLiveForCurrentVideo(); syncAll();
            status.textContent = p.skipped.length ? `Imported ${applied}, skipped ${p.skipped.length} unknown or invalid: ${p.skipped.slice(0, 5).join(', ')}${p.skipped.length > 5 ? ` and ${p.skipped.length - 5} more` : ''}.` : `Imported ${applied} setting${applied === 1 ? '' : 's'}.`;
          });
          pc.append(ph, listEl);
          if (p.skipped.length) { const sk = document.createElement('p'); sk.className = 'ytp-bk-hint'; sk.textContent = `${p.skipped.length} unknown or invalid key${p.skipped.length === 1 ? '' : 's'} will be skipped.`; pc.append(sk); }
          pc.append(imp); pWrap.append(pc); syncImp();
        };
        fBtn.addEventListener('click', () => fileIn.click());
        fileIn.addEventListener('change', async () => { const f = fileIn.files && fileIn.files[0]; fileIn.value = ''; if (!f) return; if (f.size > 2 * 1024 * 1024) { status.textContent = 'File is too large (max 2 MB).'; return; } try { fText = await f.text(); fLoaded = f.name; status.textContent = ''; renderPrev(); } catch { status.textContent = 'Could not read that file.'; } });
        fClr.addEventListener('click', () => { fText = ''; fLoaded = ''; status.textContent = ''; renderPrev(); });
        pClr.addEventListener('click', () => { box.value = ''; status.textContent = ''; renderPrev(); });
        box.addEventListener('input', () => { status.textContent = ''; renderPrev(); });
        renderPrev(); fBtn.focus(); return;
      }

      panel.append(makeHeader('Backup', 'Video Filter', () => { panelState.view = 'home'; panelState.backupSub = null; renderPanel(); }), body);
      const desc = document.createElement('p'); desc.className = 'ytp-desc'; desc.textContent = 'Export selected sections or preview and import a backup file or JSON text.';
      body.append(desc, document.createElement('hr'));
      const total = storedGroups().reduce((s, g) => s + g.entries.length, 0);
      body.append(
        navItem('Export', total ? `${total} keys` : 'Defaults only', () => { panelState.backupSub = 'export'; renderPanel(); }),
        navItem('Import', 'File or JSON', () => { panelState.backupSub = 'import'; renderPanel(); })
      );
      return;
    }

    if (panelState.view === 'global') {
      panel.append(makeHeader('Global Default', 'Video Filter', () => { panelState.view = 'home'; renderPanel(); }));
      const body = document.createElement('div');
      body.className = 'ytp-body';
      const desc = document.createElement('p');
      desc.className = 'ytp-desc';
      desc.textContent = 'Applies to every watch page unless that video has a saved override.';
      body.append(desc);

      const box = document.createElement('div');
      box.className = 'ytvf-box';

      let glob = readGlobal();
      const commitGlobal = (next) => {
        glob = normalizeFilter(next);
        writeGlobal(glob);
        const id = videoIdFromUrl();
        if (id && !readVideos()[id] && !live.dirty) {
          live.values = { ...glob };
        }
        applyFilter();
        if (document.getElementById('ytvf-popover')) renderPopover();
      };

      const modeRow = document.createElement('div');
      modeRow.className = 'ytvf-mode-row';
      const modeLab = document.createElement('label');
      modeLab.htmlFor = 'ytvf-g-mode';
      modeLab.textContent = 'Mode';
      const modeSelect = document.createElement('select');
      modeSelect.id = 'ytvf-g-mode';
      modeSelect.className = 'ytvf-select';
      modeSelect.setAttribute('aria-label', 'Global filter mode');
      for (const [val, label] of [...PRESETS.map((pr) => [pr.id, pr.label]), ['custom', 'Custom']]) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = label;
        modeSelect.append(opt);
      }
      modeSelect.value = detectMode(glob, false);
      modeSelect.addEventListener('change', () => {
        if (modeSelect.value === 'custom') return;
        const preset = PRESETS.find((pr) => pr.id === modeSelect.value);
        if (!preset) return;
        commitGlobal({ ...NEUTRAL, ...preset.values });
        renderPanel();
      });
      modeRow.append(modeLab, modeSelect);
      box.append(modeRow);

      for (const p of PARAMS) {
        const off = isParamOff(glob, p.key);
        const row = document.createElement('div');
        row.className = off ? 'ytvf-srow is-muted' : 'ytvf-srow';
        const nameBtn = document.createElement('button');
        nameBtn.type = 'button';
        nameBtn.className = 'ytvf-sname';
        nameBtn.setAttribute('aria-pressed', String(!off));
        nameBtn.title = `Click to toggle ${p.label}`;
        nameBtn.textContent = p.label;
        const input = document.createElement('input');
        input.type = 'range';
        input.id = `ytvf-g-${p.key}`;
        input.min = String(p.min);
        input.max = String(p.max);
        input.step = String(p.step);
        input.value = String(glob[p.key]);
        input.setAttribute('aria-label', p.label);
        const valBtn = document.createElement('button');
        valBtn.type = 'button';
        valBtn.className = 'ytvf-sval';
        valBtn.title = `Click to type ${p.label}`;
        valBtn.textContent = formatValue(p, glob[p.key]);
        const rstBtn = document.createElement('button');
        rstBtn.type = 'button';
        rstBtn.className = 'ytvf-srst';
        rstBtn.setAttribute('aria-label', `Reset ${p.label}`);
        rstBtn.title = `Reset ${p.label}`;
        rstBtn.textContent = '↺';
        rstBtn.disabled = !off && glob[p.key] === p.def;
        const syncGlobalRow = () => {
          const muted = isParamOff(glob, p.key);
          row.className = muted ? 'ytvf-srow is-muted' : 'ytvf-srow';
          nameBtn.setAttribute('aria-pressed', String(!muted));
          input.value = String(glob[p.key]);
          valBtn.textContent = formatValue(p, glob[p.key]);
          rstBtn.disabled = !muted && glob[p.key] === p.def;
          modeSelect.value = detectMode(glob, false);
        };
        const update = (v) => {
          const nextDisabled = (glob.disabled || []).filter((k) => k !== p.key);
          commitGlobal({ ...glob, [p.key]: v, disabled: nextDisabled });
          syncGlobalRow();
        };
        nameBtn.addEventListener('click', () => {
          const nextDisabled = new Set(glob.disabled || []);
          if (nextDisabled.has(p.key)) nextDisabled.delete(p.key);
          else nextDisabled.add(p.key);
          commitGlobal({ ...glob, disabled: [...nextDisabled] });
          syncGlobalRow();
        });
        input.addEventListener('input', () => update(Number(input.value)));
        valBtn.addEventListener('click', () => {
          const numIn = document.createElement('input');
          numIn.type = 'number';
          numIn.className = 'ytvf-snum';
          numIn.min = String(p.min);
          numIn.max = String(p.max);
          numIn.step = String(p.step);
          numIn.value = String(glob[p.key]);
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
        box.append(row);
      }

      body.append(box);
      panel.append(body);
      return;
    }

    if (panelState.view === 'videos') {
      panel.append(makeHeader('Saved Videos', 'Video Filter', () => { panelState.view = 'home'; renderPanel(); }));
      const body = document.createElement('div');
      body.className = 'ytp-body';
      const vids = readVideos();
      const allEntries = Object.entries(vids);
      if (!allEntries.length) {
        const empty = document.createElement('p');
        empty.className = 'ytp-desc';
        empty.textContent = 'No per-video filters saved yet. Use the Video Filter button in the player to save one.';
        body.append(empty);
      } else {
        const bar = document.createElement('div');
        bar.className = 'ytvf-vbar';
        const search = document.createElement('input');
        search.type = 'search';
        search.id = 'ytvf-vsearch';
        search.className = 'ytvf-search';
        search.placeholder = 'Search title, ID, or filter...';
        search.setAttribute('aria-label', 'Search saved videos');
        search.value = panelState.query;

        const sortSel = document.createElement('select');
        sortSel.id = 'ytvf-vsort';
        sortSel.className = 'ytvf-select';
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
        sortSel.value = panelState.sort;
        bar.append(search, sortSel);
        body.append(bar);

        const listBox = document.createElement('div');
        listBox.id = 'ytvf-vlist';
        body.append(listBox);

        const drawList = () => {
          listBox.textContent = '';
          const q = panelState.query.trim().toLowerCase();
          let filtered = Object.entries(readVideos());
          if (q) {
            filtered = filtered.filter(([id, entry]) =>
              id.toLowerCase().includes(q) ||
              (entry.title || '').toLowerCase().includes(q) ||
              summarizeFilter(entry).toLowerCase().includes(q)
            );
          }
          filtered.sort((a, b) => {
            if (panelState.sort === 'oldest') return (a[1].at || 0) - (b[1].at || 0);
            if (panelState.sort === 'az') return (a[1].title || a[0]).localeCompare(b[1].title || b[0], 'en', { sensitivity: 'base' });
            if (panelState.sort === 'za') return (b[1].title || b[0]).localeCompare(a[1].title || a[0], 'en', { sensitivity: 'base' });
            return (b[1].at || 0) - (a[1].at || 0);
          });
          if (!filtered.length) {
            const none = document.createElement('p');
            none.className = 'ytp-desc';
            none.textContent = 'No matching saved videos.';
            listBox.append(none);
            return;
          }
          for (const [id, entry] of filtered) {
            const item = document.createElement('div');
            item.className = 'ytvf-vitem';
            const info = document.createElement('div');
            info.className = 'ytvf-vinfo';
            const t = document.createElement('div');
            t.className = 'ytvf-vtitle';
            t.textContent = entry.title || id;
            const m = document.createElement('div');
            m.className = 'ytvf-vmeta';
            m.textContent = `${id} · ${summarizeFilter(entry)}`;
            info.append(t, m);
            const rm = document.createElement('button');
            rm.type = 'button';
            rm.className = 'ytvf-vrm';
            rm.textContent = 'Remove';
            rm.addEventListener('click', () => {
              deleteVideo(id);
              if (id === videoIdFromUrl()) {
                loadLiveForCurrentVideo();
                applyFilter();
                if (document.getElementById('ytvf-popover')) renderPopover();
              }
              if (!Object.keys(readVideos()).length) renderPanel();
              else drawList();
            });
            item.append(info, rm);
            listBox.append(item);
          }
        };

        search.addEventListener('input', () => {
          panelState.query = search.value;
          drawList();
        });
        sortSel.addEventListener('change', () => {
          panelState.sort = sortSel.value;
          drawList();
        });
        drawList();

        body.append(document.createElement('hr'));
        const clearAll = document.createElement('button');
        clearAll.type = 'button';
        clearAll.className = 'ytp-reset is-armed';
        clearAll.textContent = 'Clear all saved videos';
        clearAll.addEventListener('click', () => {
          writeVideos({});
          panelState.query = '';
          loadLiveForCurrentVideo();
          applyFilter();
          if (document.getElementById('ytvf-popover')) renderPopover();
          renderPanel();
        });
        body.append(clearAll);
      }
      panel.append(body);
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
    const glob = readGlobal();
    const vCount = Object.keys(readVideos()).length;
    return {
      active: true,
      items: [
        ['Global Default', isNeutral(glob) ? 'Neutral' : 'Custom'],
        ['Saved Videos', `${vCount}/${VIDEO_LIMIT}`],
      ],
    };
  }

  function reapplyAll() {
    observedPlayer = null;
    live.dirty = false;
    loadLiveForCurrentVideo();
    syncAll();
    if (document.getElementById('ytvf-popover')) renderPopover();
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
      const stEl = document.createElement('strong'); stEl.textContent = lead;
      sp.append(stEl, document.createTextNode(rest));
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
    document.getElementById('ytvf-ra-float')?.remove();
    document.getElementById('ytvf-ra-float-style')?.remove();
  }
  function raFloatKey(e) {
    if (e.key !== 'Escape' || document.getElementById('ytvf-backdrop')) return;
    closeReapplyFloat();
  }
  function openReapplyFloat() {
    if (document.getElementById('ytvf-backdrop')) closePanel();
    reapplyAll();
    closeReapplyFloat();
    const style = document.createElement('style'); style.id = 'ytvf-ra-float-style'; style.textContent = RA_FLOAT_CSS; document.head.append(style);
    const snap = reapplySnapshot();
    const box = document.createElement('aside'); box.id = 'ytvf-ra-float'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite');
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

  function openPanel(initialView = 'home', openedFrom = 'settings') {
    if (document.getElementById('ytvf-backdrop')) closePanel();
    closeReapplyFloat();
    panelState.view = initialView;
    panelState.resetArmed = false;
    panelState.backupSub = null;
    panelState.openedFrom = openedFrom;
    panelState.reapplied = false;
    panelState.reappliedAt = '';
    const style = document.createElement('style');
    style.id = 'ytvf-panel-style';
    style.textContent = PANEL_CSS;
    document.head.append(style);

    const backdrop = document.createElement('div');
    backdrop.id = 'ytvf-backdrop';
    backdrop.addEventListener('mousedown', (e) => {
      if (e.target === backdrop) closePanel();
    });
    const panel = document.createElement('div');
    panel.id = 'ytvf-panel';
    panel.tabIndex = -1;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', 'YouTube: Video Filter');
    backdrop.append(panel);
    document.body.append(backdrop);
    lockPageScroll();
    renderPanel();
    document.addEventListener('keydown', onPanelKey, true);
    if (!panel.contains(document.activeElement)) {
      panel.focus({ preventScroll: true });
    }
  }

  // ---------- menu & lifecycle ----------

  let menuIds = [];
  function drawMenu() {
    for (const id of menuIds) {
      try { GM_unregisterMenuCommand(id); } catch {}
    }
    menuIds = [
      GM_registerMenuCommand('Settings', () => openPanel('home', 'settings')),
      GM_registerMenuCommand('Reapply Settings', () => openPanel('reapply', 'menu')),
      GM_registerMenuCommand('Reapply Settings Now', () => openReapplyFloat()),
    ];
  }

  let adObserver = null;
  let observedPlayer = null;
  function attachAdObserver() {
    const player = playerEl();
    if (!player || player === observedPlayer) return;
    if (adObserver) adObserver.disconnect();
    observedPlayer = player;
    adObserver = new MutationObserver(() => applyFilter());
    adObserver.observe(player, { attributes: true, attributeFilter: ['class'] });
  }

  function syncAll() {
    attachAdObserver();
    syncButton();
    applyFilter();
  }

  document.addEventListener('yt-navigate-finish', () => {
    closePopover();
    loadLiveForCurrentVideo();
    syncAll();
    setTimeout(syncAll, 1000);
  });

  drawMenu();
  loadLiveForCurrentVideo();
  syncAll();
  setTimeout(syncAll, 800);
})();
