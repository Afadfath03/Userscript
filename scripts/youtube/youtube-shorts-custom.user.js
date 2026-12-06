// ==UserScript==
// @name         YouTube: Shorts Custom
// @namespace    https://github.com/Afadfath03/Userscript
// @version      1.0
// @description  Enhance YouTube Shorts with desktop layout presets, custom player bar, loop, auto-advance, speed, seek hotkeys, and Watch page redirect
// @author       Afadfath03
// @homepageURL  https://github.com/Afadfath03/Userscript
// @supportURL   https://github.com/Afadfath03/Userscript/issues
// @downloadURL  https://raw.githubusercontent.com/Afadfath03/Userscript/main/scripts/youtube/youtube-shorts-custom.user.js
// @updateURL    https://raw.githubusercontent.com/Afadfath03/Userscript/main/scripts/youtube/youtube-shorts-custom.user.js
// @icon         https://raw.githubusercontent.com/Afadfath03/Userscript/main/assets/icons/youtube/youtube-shorts-custom.png
// @license      MIT
// @match        https://www.youtube.com/*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @grant        GM_setClipboard
// ==/UserScript==

(() => {
  // Embeds and live chat frames do not carry the page-level UI this script adjusts
  if (window.self !== window.top) return;

  const PFX = 'ytsc.';
  const NS = 'ytsc';
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const LAYOUT_OPTIONS = [
    ['off', 'Leave as is'],
    ['video', 'Video only'],
    ['description', 'Video + Description'],
    ['comments', 'Video + Comments'],
    ['three-col', '3-Column'],
  ];
  const CONTROLS_STYLES = [
    ['floating', 'Floating pill'],
    ['watch-bar', 'Watch-like bar'],
  ];
  const PROGRESS_POSITIONS = [
    ['bottom', 'Default (bottom)'],
    ['below', 'Below video'],
    ['top', 'Top inside'],
    ['hidden', 'Hidden'],
  ];
  const OVERLAY_POSITIONS = [
    ['top-right', 'Top right'],
    ['top-left', 'Top left'],
    ['top-center', 'Top center'],
    ['bottom-right', 'Bottom right'],
    ['bottom-left', 'Bottom left'],
    ['bottom-center', 'Bottom center'],
  ];
  const ADVANCE_DELAYS = [
    [0, 'Instant (0s)'],
    [1, '1s'],
    [3, '3s'],
    [5, '5s'],
    [10, '10s'],
  ];
  const SPEEDS = [
    [0.5, '0.5x'],
    [0.75, '0.75x'],
    [1, '1x'],
    [1.25, '1.25x'],
    [1.5, '1.5x'],
    [1.75, '1.75x'],
    [2, '2x'],
  ];
  const CYCLE_SPEEDS = [1, 1.25, 1.5, 2];
  const SEEK_STEPS = [
    [1, '1s'],
    [3, '3s'],
    [5, '5s'],
    [10, '10s'],
    [15, '15s'],
  ];

  const DEFAULTS = {
    on: true,
    shortsToWatch: false,
    shortsWatchBtn: true,
    shortsLayout: 'off',
    shortsDescBtn: false,
    shortsCommentLabel: false,
    shortsHideVideoMeta: false,
    shortsNoAmbient: false,
    shortsNavBesideVideo: false,
    shortsLoop: true,
    shortsAutoAdvance: false,
    shortsAutoAdvanceDelay: 3,
    shortsPauseAdvanceComments: true,
    shortsSpeedHotkeys: true,
    shortsSpeed: 1,
    shortsControlsStyle: 'floating',
    shortsProgressPos: 'bottom',
    shortsOverlayPos: 'top-right',
    shortsTimestamp: true,
    shortsSpeedBadge: true,
    shortsLoopBtn: true,
    shortsSeekHotkeys: true,
    shortsSeekStep: 5,
  };

  const VALID_CHOICES = {
    shortsLayout: LAYOUT_OPTIONS.map(([v]) => v),
    shortsControlsStyle: CONTROLS_STYLES.map(([v]) => v),
    shortsProgressPos: PROGRESS_POSITIONS.map(([v]) => v),
    shortsOverlayPos: OVERLAY_POSITIONS.map(([v]) => v),
    shortsAutoAdvanceDelay: ADVANCE_DELAYS.map(([v]) => v),
    shortsSpeed: SPEEDS.map(([v]) => v),
    shortsSeekStep: SEEK_STEPS.map(([v]) => v),
  };

  const get = (key, fallback = DEFAULTS[key]) => {
    const v = GM_getValue(`${PFX}${key}`, fallback);
    return v === undefined || v === null ? fallback : v;
  };
  const put = (key, value) => GM_setValue(`${PFX}${key}`, value);
  const bool = (key) => get(key, DEFAULTS[key]) === true;
  const choice = (key) => {
    const v = get(key, DEFAULTS[key]);
    const list = VALID_CHOICES[key];
    return list && list.includes(v) ? v : DEFAULTS[key];
  };
  const enabled = () => bool('on');
  const redirectOn = () => enabled() && bool('shortsToWatch');
  const playerActive = () => enabled() && !bool('shortsToWatch');

  const SUBSECTIONS = [
    {
      id: 'watch',
      title: 'Open in Watch',
      desc: 'Redirect all Shorts to the normal watch player or add a quick watch-page button on each Short.',
      keys: ['shortsToWatch', 'shortsWatchBtn'],
      summary: () => (bool('shortsToWatch') ? 'Auto-redirect' : (bool('shortsWatchBtn') ? 'Quick button' : 'Off')),
    },
    {
      id: 'layout',
      title: 'Layout',
      desc: 'Choose how Shorts panels are arranged on desktop and where Next/Prev buttons sit.',
      keys: ['shortsLayout', 'shortsDescBtn', 'shortsCommentLabel', 'shortsHideVideoMeta', 'shortsNoAmbient', 'shortsNavBesideVideo'],
      summary: () => {
        if (bool('shortsToWatch')) return 'Redirected';
        const l = choice('shortsLayout');
        if (l === 'three-col') return '3-Column';
        if (l === 'comments') return 'Video + Comments';
        if (l === 'description') return 'Video + Desc';
        if (l === 'video') return 'Video only';
        if (bool('shortsNavBesideVideo')) return 'Nav beside';
        return 'Leave as is';
      },
    },
    {
      id: 'controls',
      title: 'Player Bar & Overlay',
      desc: 'Customize the progress bar style, overlay position, and visible player indicators.',
      keys: ['shortsTimestamp', 'shortsSpeedBadge', 'shortsLoopBtn', 'shortsControlsStyle', 'shortsProgressPos', 'shortsOverlayPos'],
      summary: () => {
        if (bool('shortsToWatch')) return 'Redirected';
        if (choice('shortsControlsStyle') === 'watch-bar') return 'Watch bar';
        const t = bool('shortsTimestamp');
        const s = bool('shortsSpeedBadge');
        const l = bool('shortsLoopBtn');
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
      id: 'playback',
      title: 'Playback & Hotkeys',
      desc: 'Control loop, auto-advance, default playback speed, and keyboard shortcuts on Shorts.',
      keys: ['shortsLoop', 'shortsAutoAdvance', 'shortsAutoAdvanceDelay', 'shortsPauseAdvanceComments', 'shortsSpeed', 'shortsSpeedHotkeys', 'shortsSeekHotkeys', 'shortsSeekStep'],
      summary: () => {
        if (bool('shortsToWatch')) return 'Redirected';
        const sp = `${choice('shortsSpeed')}x`;
        if (bool('shortsLoop')) return `Loop, ${sp}`;
        if (bool('shortsAutoAdvance')) return `Auto-next (${choice('shortsAutoAdvanceDelay')}s), ${sp}`;
        return `Stop at end, ${sp}`;
      },
    },
  ];

  // ---------- helpers & icons ----------

  function makeSvg(paths, cls, viewBox = '0 0 24 24') {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', viewBox);
    svg.setAttribute('aria-hidden', 'true');
    if (cls) svg.setAttribute('class', cls);
    for (const [tag, attrs] of paths) {
      const node = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
      svg.append(node);
    }
    return svg;
  }

  const ICONS = {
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
    play: [
      ['path', { d: 'M7 5.5l11 6.5-11 6.5z', fill: 'currentColor' }],
    ],
    pause: [
      ['rect', { x: '6', y: '5', width: '4', height: '14', rx: '1', fill: 'currentColor' }],
      ['rect', { x: '14', y: '5', width: '4', height: '14', rx: '1', fill: 'currentColor' }],
    ],
    up: [
      ['path', { d: 'M12 19V5M6 11l6-6 6 6', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }],
    ],
    down: [
      ['path', { d: 'M12 5v14M6 13l6 6 6-6', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }],
    ],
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

  function fmtTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '--:--';
    const s = Math.floor(sec);
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${r < 10 ? '0' : ''}${r}`;
  }

  let quickToastTimer = 0;
  function quickToast(text) {
    document.getElementById(`${NS}-toast`)?.remove();
    clearTimeout(quickToastTimer);
    const box = document.createElement('div');
    box.id = `${NS}-toast`;
    box.setAttribute('role', 'status');
    box.setAttribute('aria-live', 'polite');
    box.textContent = text;
    box.style.cssText =
      'position:fixed;left:24px;bottom:24px;z-index:2147483647;padding:10px 14px;border-radius:8px;background:#0f0f0f;color:#f1f1f1;font:13.5px Roboto,Arial,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.38);pointer-events:none';
    document.body.append(box);
    quickToastTimer = setTimeout(() => box.remove(), 2000);
  }

  async function copyText(text) {
    try {
      if (typeof GM_setClipboard === 'function') {
        GM_setClipboard(text, 'text');
        return true;
      }
    } catch {
      // fall through
    }
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // blocked
    }
    return false;
  }

  // ---------- open shorts in watch page ----------

  const SHORTS_RE = /^\/shorts\/([A-Za-z0-9_-]{6,})/;
  const SHORTS_ORIG_ATTR = `data-${NS}-shorts-href`;

  function shortIdFromPath(pathname = location.pathname) {
    const m = SHORTS_RE.exec(pathname);
    return m ? m[1] : null;
  }

  function toWatchUrl(raw) {
    let url;
    try {
      url = new URL(raw, location.origin);
    } catch {
      return null;
    }
    if (url.origin !== location.origin) return null;
    const match = SHORTS_RE.exec(url.pathname);
    if (!match) return null;
    const next = new URL(`/watch?v=${match[1]}`, location.origin);
    const time = url.searchParams.get('t');
    if (time) next.searchParams.set('t', time);
    return next;
  }

  function rewriteShortsLinks(root = document) {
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

  function restoreShortsLinks() {
    for (const link of document.querySelectorAll(`a[${SHORTS_ORIG_ATTR}]`)) {
      const orig = link.getAttribute(SHORTS_ORIG_ATTR);
      if (orig) link.setAttribute('href', orig);
      link.removeAttribute(SHORTS_ORIG_ATTR);
    }
  }

  function rewriteShortsPage() {
    if (!redirectOn()) return false;
    const match = SHORTS_RE.exec(location.pathname);
    if (!match) return false;
    const url = toWatchUrl(location.pathname + location.search);
    if (!url) return false;
    location.replace(url.toString());
    return true;
  }

  // ---------- shorts player runtime styles ----------

  const PLAYER_CSS = `
html.${NS}-no-ambient #cinematics,
html.${NS}-no-ambient #cinematics-container,
html.${NS}-no-ambient .ytp-cinematics-container,
html.${NS}-no-ambient ytd-shorts canvas.ytp-cinematics-canvas{display:none!important}
html.${NS}-hide-meta ytd-reel-video-renderer[is-active] ytd-reel-player-overlay-renderer #overlay,
html.${NS}-hide-meta ytd-reel-video-renderer[is-active] .metadata-container,
html.${NS}-hide-meta ytd-reel-video-renderer[is-active] .ytReelMetapanelViewModelHost,
html.${NS}-hide-meta ytd-reel-video-renderer[is-active] [data-shorts-meta]{display:none!important}
html.${NS}-watch-bar-on:not(.${NS}-hide-meta) ytd-reel-video-renderer[is-active] ytd-reel-player-overlay-renderer #overlay,
html.${NS}-watch-bar-on:not(.${NS}-hide-meta) ytd-reel-video-renderer[is-active] .metadata-container,
html.${NS}-watch-bar-on:not(.${NS}-hide-meta) ytd-reel-video-renderer[is-active] [data-shorts-meta]{margin-bottom:58px!important;padding-bottom:8px!important}
html.${NS}-hide-native-progress ytd-reel-video-renderer[is-active] #scrubber,
html.${NS}-hide-native-progress ytd-reel-video-renderer[is-active] ytd-reel-player-overlay-renderer #progress-bar,
html.${NS}-hide-native-progress ytd-reel-video-renderer[is-active] .ytProgressBarLineProgressBarLine,
html.${NS}-hide-native-progress ytd-reel-video-renderer[is-active] [data-native-progress]{display:none!important}
html.${NS}-nav-beside #navigation-button-up,
html.${NS}-nav-beside #navigation-button-down{display:none!important}
html.${NS}-layout-three-col ytd-shorts,
html.${NS}-layout-three-col [data-shorts-shell]{padding:16px 24px!important;box-sizing:border-box}
@media (min-width:1280px){
  html.${NS}-layout-three-col ytd-shorts #shorts-inner-container,
  html.${NS}-layout-three-col [data-shorts-shell]{display:flex!important;flex-direction:row!important;align-items:center!important;justify-content:center!important;gap:24px!important}
  html.${NS}-layout-three-col ytd-engagement-panel-section-list-renderer[visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED"],
  html.${NS}-layout-three-col [data-comments-panel]{width:clamp(300px,25vw,360px)!important;border-radius:12px!important}
  html.${NS}-layout-three-col ytd-engagement-panel-section-list-renderer[visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED"] #visibility-button,
  html.${NS}-layout-three-col [data-comments-panel] [data-close-comments]{display:none!important}
}
@media (max-width:1279px){
  .${NS}-desc-card{display:none!important}
}
.${NS}-desc-card{width:clamp(300px,25vw,360px);max-height:min(82vh,640px);border-radius:12px;border:1px solid var(--yt-spec-10-percent-layer,rgba(255,255,255,.14));background:var(--yt-spec-base-background,#181818);color:var(--yt-spec-text-primary,#f1f1f1);display:flex;flex-direction:column;overflow:hidden;font-family:Roboto,Arial,sans-serif;flex-shrink:0;box-sizing:border-box}
.${NS}-desc-head{padding:14px 16px;border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(255,255,255,.12));font-size:14px;font-weight:600;display:flex;align-items:center;gap:8px}
.${NS}-desc-body{padding:14px 16px;overflow-y:auto;overscroll-behavior:contain;display:flex;flex-direction:column;gap:12px;font-size:13px;line-height:1.48}
.${NS}-desc-title{margin:0;font-size:15px;font-weight:700;line-height:1.35}
.${NS}-desc-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;padding:10px 0;border-top:1px solid var(--yt-spec-10-percent-layer,rgba(255,255,255,.12));border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(255,255,255,.12));text-align:center;font-variant-numeric:tabular-nums}
.${NS}-desc-stat-val{font-size:14px;font-weight:700}
.${NS}-desc-stat-lbl{font-size:11px;color:var(--yt-spec-text-secondary,#aaa)}
.${NS}-desc-text{margin:0;white-space:pre-wrap;word-break:break-word}
.${NS}-pill{position:absolute;z-index:30;display:inline-flex;align-items:center;border-radius:8px;background:rgba(15,15,15,.78);color:#f1f1f1;font-family:Roboto,Arial,sans-serif;font-size:12px;line-height:1;box-shadow:0 2px 10px rgba(0,0,0,.35);pointer-events:auto;backdrop-filter:blur(4px)}
.${NS}-pill.pos-top-right{top:48px;right:12px}
.${NS}-pill.pos-top-left{top:48px;left:12px}
.${NS}-pill.pos-top-center{top:48px;left:50%;transform:translateX(-50%)}
.${NS}-pill.pos-bottom-right{bottom:72px;right:12px}
.${NS}-pill.pos-bottom-left{bottom:72px;left:12px}
.${NS}-pill.pos-bottom-center{bottom:72px;left:50%;transform:translateX(-50%)}
html.${NS}-hide-meta .${NS}-pill.pos-bottom-right,
html.${NS}-hide-meta .${NS}-pill.pos-bottom-left,
html.${NS}-hide-meta .${NS}-pill.pos-bottom-center{bottom:18px}
.${NS}-pill-seg{display:inline-flex;align-items:center;justify-content:center;height:28px;border:0;background:transparent;color:#f1f1f1;font:inherit;padding:0;margin:0;position:relative}
.${NS}-pill-seg+.${NS}-pill-seg{border-left:1px solid rgba(255,255,255,.18)}
.${NS}-time{width:92px;font-variant-numeric:tabular-nums;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;pointer-events:none;user-select:none}
.${NS}-speed-btn{width:52px;cursor:pointer;font-weight:600;font-variant-numeric:tabular-nums}
.${NS}-speed-btn::before{content:'';position:absolute;left:-4px;right:-4px;top:-8px;bottom:-8px}
.${NS}-speed-btn.is-active{color:#3ea6ff}
.${NS}-loop-btn{width:34px;cursor:pointer}
.${NS}-loop-btn::before{content:'';position:absolute;left:-5px;right:-5px;top:-8px;bottom:-8px}
.${NS}-loop-btn svg{width:15px;height:15px}
.${NS}-loop-btn[aria-pressed="true"]{color:#3ea6ff}
.${NS}-speed-btn:focus-visible,.${NS}-loop-btn:focus-visible,.${NS}-watch-btn:focus-visible,.${NS}-desc-btn:focus-visible,.${NS}-nav-btn:focus-visible,.${NS}-wb-play:focus-visible{outline:2px solid #3ea6ff;outline-offset:1px;box-shadow:0 0 0 3px rgba(0,0,0,.65);border-radius:6px}
.${NS}-progress-wrap{position:absolute;left:0;right:0;z-index:28;height:12px;display:flex;align-items:center;cursor:pointer;touch-action:none}
.${NS}-progress-wrap.pos-top{top:0}
.${NS}-progress-wrap.pos-below{bottom:-12px}
.${NS}-progress-track{width:100%;height:4px;background:rgba(255,255,255,.28);border-radius:2px;overflow:hidden;position:relative}
.${NS}-progress-fill{height:100%;width:0%;background:#ff0033;pointer-events:none}
.${NS}-watch-bar{position:absolute;left:0;right:0;bottom:0;z-index:32;display:flex;flex-direction:column;background:linear-gradient(transparent,rgba(15,15,15,.88) 28%);padding:4px 10px 6px;box-sizing:border-box;font-family:Roboto,Arial,sans-serif;color:#f1f1f1}
.${NS}-wb-scrub{width:100%;height:12px;display:flex;align-items:center;cursor:pointer;touch-action:none}
.${NS}-wb-row{display:flex;align-items:center;gap:8px;min-height:32px}
.${NS}-wb-play{width:32px;height:32px;border:0;background:transparent;color:#f1f1f1;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0}
.${NS}-wb-play svg{width:18px;height:18px}
.${NS}-wb-spacer{flex:1 1 auto}
.${NS}-hud{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:35;padding:8px 14px;border-radius:10px;background:rgba(15,15,15,.82);color:#f1f1f1;font:600 14px/1.2 Roboto,Arial,sans-serif;font-variant-numeric:tabular-nums;pointer-events:none;opacity:1;transition:opacity 140ms ease,transform 140ms ease}
.${NS}-hud.is-hiding{opacity:0;transition-duration:90ms}
@media (prefers-reduced-motion:reduce){.${NS}-hud{transition:none!important}}
.${NS}-action-wrap{display:flex;flex-direction:column;align-items:center;gap:4px;margin:4px 0}
.${NS}-action-btn{width:44px;height:44px;border-radius:50%;border:0;background:rgba(255,255,255,.12);color:var(--yt-spec-text-primary,#f1f1f1);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;transition:background 140ms ease,color 140ms ease}
html:not([dark]) .${NS}-action-btn{background:rgba(0,0,0,.06);color:#0f0f0f}
.${NS}-action-btn:hover:not(:disabled){background:rgba(62,166,255,.22);color:#3ea6ff}
.${NS}-action-btn[aria-pressed="true"]{background:rgba(62,166,255,.24);color:#3ea6ff}
.${NS}-action-btn:disabled{opacity:.72;cursor:default}
.${NS}-action-btn svg{width:20px;height:20px}
.${NS}-action-lbl{font-size:11px;line-height:1.2;color:var(--yt-spec-text-primary,#f1f1f1);font-family:Roboto,Arial,sans-serif;text-align:center}
html:not([dark]) .${NS}-action-lbl{color:#0f0f0f}
.${NS}-nav-group{display:flex;flex-direction:column;align-items:center;gap:6px;padding-bottom:8px;margin-bottom:6px;border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(255,255,255,.16))}
`;

  function ensurePlayerStyle() {
    if (document.getElementById(`${NS}-player-style`)) return;
    const style = document.createElement('style');
    style.id = `${NS}-player-style`;
    style.textContent = PLAYER_CSS;
    document.head.append(style);
  }

  // ---------- shorts player state & controller ----------

  let attachedVideo = null;
  let attachedReel = null;
  let attachedShortId = null;
  let videoLoopObserver = null;
  let reelObserver = null;
  let settingLoopInternally = false;
  let settingRateInternally = false;
  let lastAdvanceAt = 0;
  let advanceCountdownTimer = 0;
  let advanceRemaining = 0;
  let hudTimer = 0;
  let hudFadeTimer = 0;
  let layoutAppliedSession = false;
  let lastAppliedLayoutPreset = null;
  let manualPanelState = null; // null | 'none' | 'description' | 'comments'

  function isOnShorts() {
    return Boolean(shortIdFromPath(location.pathname));
  }

  function getActiveReel() {
    return (
      document.querySelector('ytd-reel-video-renderer[is-active]') ||
      document.querySelector('ytd-reel-video-renderer') ||
      document.querySelector('#shorts-player') ||
      null
    );
  }

  function getActiveVideo(reel = getActiveReel()) {
    if (reel) {
      const v = reel.querySelector('video');
      if (v) return v;
    }
    return document.querySelector('#shorts-player video') || document.querySelector('ytd-shorts video') || null;
  }

  function getOverlayHost(reel = getActiveReel()) {
    if (!reel) return null;
    return (
      reel.querySelector('#player-container') ||
      reel.querySelector('.html5-video-player') ||
      reel.querySelector('#shorts-player') ||
      reel
    );
  }

  function isAdShowing(reel = getActiveReel()) {
    if (!isOnShorts()) return true;
    const player = document.querySelector('#shorts-player, .html5-video-player');
    if (player && player.classList.contains('ad-showing')) return true;
    if (reel) {
      if (reel.classList.contains('ad-showing') || reel.hasAttribute('is-ad')) return true;
      if (reel.querySelector('ytd-ad-slot-renderer, .ad-showing')) return true;
    }
    return false;
  }

  function isCommentsOpen() {
    if (choice('shortsLayout') === 'three-col' && window.innerWidth >= 1280) return true;
    const panel = document.querySelector(
      'ytd-engagement-panel-section-list-renderer[visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED"], [data-comments-panel][data-open="true"]'
    );
    return Boolean(panel);
  }

  function isModalOpen() {
    if (document.getElementById(`${NS}-backdrop`)) return true;
    if (document.getElementById('ytc-backdrop')) return true;
    const dlg = document.querySelector('tp-yt-paper-dialog[opened], [role="dialog"][aria-modal="true"]');
    return Boolean(dlg);
  }

  function isEditableTarget(el) {
    let cur = el;
    while (cur) {
      if (cur instanceof Element) {
        const tag = cur.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
        if (cur.isContentEditable || cur.getAttribute('contenteditable') === 'true') return true;
      }
      if (cur && cur.shadowRoot && cur.shadowRoot.activeElement) {
        cur = cur.shadowRoot.activeElement;
        continue;
      }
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
    clearTimeout(hudTimer);
    clearTimeout(hudFadeTimer);
    hudTimer = 0;
    hudFadeTimer = 0;
    for (const el of document.querySelectorAll(`[data-${NS}-hud]`)) el.remove();
  }

  function cancelAdvanceCountdown() {
    if (advanceCountdownTimer) {
      clearInterval(advanceCountdownTimer);
      advanceCountdownTimer = 0;
    }
    if (advanceRemaining > 0) {
      advanceRemaining = 0;
      clearHud();
    }
  }

  function triggerNextShort() {
    const btn =
      document.querySelector('#navigation-button-down button') ||
      document.querySelector('#navigation-button-down [aria-label*="Next" i]');
    if (btn && typeof btn.click === 'function') {
      btn.click();
      return;
    }
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', bubbles: true }));
  }

  function triggerPrevShort() {
    const btn =
      document.querySelector('#navigation-button-up button') ||
      document.querySelector('#navigation-button-up [aria-label*="Previous" i]');
    if (btn && typeof btn.click === 'function') {
      btn.click();
      return;
    }
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', code: 'ArrowUp', bubbles: true }));
  }

  function applyLoopState(video = attachedVideo) {
    if (!video || !playerActive() || isAdShowing()) return;
    const wantLoop = bool('shortsLoop');
    settingLoopInternally = true;
    try {
      video.loop = wantLoop;
    } finally {
      settingLoopInternally = false;
    }
    if (wantLoop) cancelAdvanceCountdown();
    updateLoopButtons();
  }

  function applySpeedState(video = attachedVideo) {
    if (!video || !playerActive() || isAdShowing()) return;
    const wantSpeed = choice('shortsSpeed');
    if (video.playbackRate !== wantSpeed) {
      settingRateInternally = true;
      try {
        video.playbackRate = wantSpeed;
      } finally {
        settingRateInternally = false;
      }
    }
    updateSpeedButtons();
  }

  function updateLoopButtons() {
    const on = bool('shortsLoop');
    for (const btn of document.querySelectorAll(`[data-${NS}-loop-btn]`)) {
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      btn.title = on ? 'Loop: On' : 'Loop: Off';
    }
  }

  function updateSpeedButtons() {
    const sp = choice('shortsSpeed');
    const label = `${sp}x`;
    for (const btn of document.querySelectorAll(`[data-${NS}-speed-btn]`)) {
      btn.textContent = label;
      btn.classList.toggle('is-active', sp !== 1);
    }
  }

  function updateTimeAndProgress(video = attachedVideo) {
    if (!video) return;
    const hasDur = Number.isFinite(video.duration) && video.duration > 0;
    const txt = hasDur ? `${fmtTime(video.currentTime)} / ${fmtTime(video.duration)}` : '0:00 / --:--';
    for (const el of document.querySelectorAll(`[data-${NS}-time]`)) el.textContent = txt;
    const pct = hasDur ? Math.max(0, Math.min(100, (video.currentTime / video.duration) * 100)) : 0;
    for (const fill of document.querySelectorAll(`[data-${NS}-progress-fill]`)) {
      fill.style.width = `${pct}%`;
    }
    for (const btn of document.querySelectorAll(`[data-${NS}-wb-play]`)) {
      btn.textContent = '';
      btn.append(makeSvg(video.paused ? ICONS.play : ICONS.pause));
      btn.setAttribute('aria-label', video.paused ? 'Play' : 'Pause');
    }
  }

  function toggleLoopFromUi() {
    const next = !bool('shortsLoop');
    put('shortsLoop', next);
    applyLoopState();
    const msg = next
      ? 'Loop ON'
      : (bool('shortsAutoAdvance') ? 'Loop OFF (Auto-next)' : 'Loop OFF (Stop at end)');
    showHud(msg, 900);
    if (document.getElementById(`${NS}-panel`)) render();
  }

  function cycleSpeedFromUi(backward = false) {
    const cur = choice('shortsSpeed');
    let next;
    if (backward) {
      const full = SPEEDS.map(([v]) => v);
      const idx = full.indexOf(cur);
      next = full[idx > 0 ? idx - 1 : full.length - 1];
    } else {
      const idx = CYCLE_SPEEDS.indexOf(cur);
      next = CYCLE_SPEEDS[(idx + 1) % CYCLE_SPEEDS.length];
    }
    put('shortsSpeed', next);
    applySpeedState();
    showHud(`${next}x`, 700);
    if (document.getElementById(`${NS}-panel`)) render();
  }

  function stepSpeed(delta) {
    const full = SPEEDS.map(([v]) => v);
    const cur = choice('shortsSpeed');
    const idx = Math.max(0, full.indexOf(cur));
    const nextIdx = Math.max(0, Math.min(full.length - 1, idx + delta));
    const next = full[nextIdx];
    put('shortsSpeed', next);
    applySpeedState();
    showHud(`${next}x`, 700);
    if (document.getElementById(`${NS}-panel`)) render();
  }

  function makeScrubber(cls) {
    const wrap = document.createElement('div');
    wrap.className = cls;
    wrap.setAttribute(`data-${NS}-progress`, '');
    const track = document.createElement('div');
    track.className = `${NS}-progress-track`;
    const fill = document.createElement('div');
    fill.className = `${NS}-progress-fill`;
    fill.setAttribute(`data-${NS}-progress-fill`, '');
    track.append(fill);
    wrap.append(track);
    const seekAt = (clientX) => {
      const v = attachedVideo;
      if (!v || !Number.isFinite(v.duration) || v.duration <= 0) return;
      const rect = track.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      cancelAdvanceCountdown();
      v.currentTime = ratio * v.duration;
      updateTimeAndProgress(v);
    };
    wrap.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      seekAt(e.clientX);
    });
    return wrap;
  }

  function buildSpeedButton() {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `${NS}-pill-seg ${NS}-speed-btn`;
    btn.setAttribute(`data-${NS}-speed-btn`, '');
    btn.setAttribute('aria-label', 'Shorts playback speed');
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      cycleSpeedFromUi(e.shiftKey);
    });
    return btn;
  }

  function buildLoopButton() {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `${NS}-pill-seg ${NS}-loop-btn`;
    btn.setAttribute(`data-${NS}-loop-btn`, '');
    btn.setAttribute('aria-label', 'Toggle Short loop');
    btn.setAttribute('aria-pressed', bool('shortsLoop') ? 'true' : 'false');
    btn.append(makeSvg(ICONS.loop));
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleLoopFromUi();
    });
    return btn;
  }

  function buildTimeSpan() {
    const span = document.createElement('span');
    span.className = `${NS}-pill-seg ${NS}-time`;
    span.setAttribute(`data-${NS}-time`, '');
    span.textContent = '0:00 / --:--';
    return span;
  }

  function removePlayerOverlays() {
    for (const sel of [
      `[data-${NS}-pill]`,
      `[data-${NS}-progress]`,
      `[data-${NS}-watch-bar]`,
      `[data-${NS}-watch-btn]`,
      `[data-${NS}-desc-btn]`,
      `[data-${NS}-nav-beside]`,
      `[data-${NS}-desc-card]`,
    ]) {
      for (const el of document.querySelectorAll(sel)) el.remove();
    }
    restoreCommentLabels();
  }

  function restoreCommentLabels() {
    for (const el of document.querySelectorAll(`[data-${NS}-orig-comment]`)) {
      el.textContent = el.getAttribute(`data-${NS}-orig-comment`) || '';
      el.removeAttribute(`data-${NS}-orig-comment`);
    }
  }

  function syncPlayerOverlays() {
    removePlayerOverlays();
    if (!playerActive() || !isOnShorts() || isAdShowing()) return;
    const reel = getActiveReel();
    const host = getOverlayHost(reel);
    if (!host) return;
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';

    const styleMode = choice('shortsControlsStyle');
    const progPos = choice('shortsProgressPos');
    const showTime = bool('shortsTimestamp');
    const showSpeed = bool('shortsSpeedBadge');
    const showLoop = bool('shortsLoopBtn');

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
      playBtn.setAttribute('aria-label', 'Play or Pause');
      playBtn.append(makeSvg(attachedVideo && !attachedVideo.paused ? ICONS.pause : ICONS.play));
      playBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!attachedVideo) return;
        cancelAdvanceCountdown();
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
        pill.className = `${NS}-pill pos-${choice('shortsOverlayPos')}`;
        pill.setAttribute(`data-${NS}-pill`, '');
        if (showTime) pill.append(buildTimeSpan());
        if (showSpeed) pill.append(buildSpeedButton());
        if (showLoop) pill.append(buildLoopButton());
        host.append(pill);
      }
      if (progPos === 'top' || progPos === 'below') {
        host.append(makeScrubber(`${NS}-progress-wrap pos-${progPos}`));
      }
    }

    syncActionBarButtons(reel, host);
    syncThreeColDescCard(reel);
    syncCommentLabel(reel);
    updateSpeedButtons();
    updateLoopButtons();
    updateTimeAndProgress();
  }

  function syncActionBarButtons(reel, host) {
    const actions = reel && reel.querySelector('#actions');
    if (bool('shortsNavBesideVideo') && actions) {
      const group = document.createElement('div');
      group.className = `${NS}-nav-group`;
      group.setAttribute(`data-${NS}-nav-beside`, '');
      const up = document.createElement('button');
      up.type = 'button';
      up.className = `${NS}-action-btn ${NS}-nav-btn`;
      up.setAttribute('aria-label', 'Previous Short');
      up.title = 'Previous Short';
      up.append(makeSvg(ICONS.up));
      up.addEventListener('click', (e) => { e.stopPropagation(); cancelAdvanceCountdown(); triggerPrevShort(); });
      const dn = document.createElement('button');
      dn.type = 'button';
      dn.className = `${NS}-action-btn ${NS}-nav-btn`;
      dn.setAttribute('aria-label', 'Next Short');
      dn.title = 'Next Short';
      dn.append(makeSvg(ICONS.down));
      dn.addEventListener('click', (e) => { e.stopPropagation(); cancelAdvanceCountdown(); triggerNextShort(); });
      group.append(up, dn);
      actions.prepend(group);
    }

    const layout = choice('shortsLayout');
    const showDescAction = bool('shortsDescBtn') || (layout === 'comments');
    if (showDescAction && actions) {
      const wrap = document.createElement('div');
      wrap.className = `${NS}-action-wrap`;
      wrap.setAttribute(`data-${NS}-desc-btn`, '');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `${NS}-action-btn ${NS}-desc-btn`;
      btn.setAttribute('aria-label', 'Description');
      btn.title = 'Description';
      const lockedThreeCol = layout === 'three-col' && window.innerWidth >= 1280;
      const activeDesc = lockedThreeCol || manualPanelState === 'description';
      btn.setAttribute('aria-pressed', activeDesc ? 'true' : 'false');
      if (lockedThreeCol) btn.disabled = true;
      btn.append(makeSvg(ICONS.desc));
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (lockedThreeCol) return;
        if (manualPanelState === 'description') {
          manualPanelState = layout === 'comments' ? 'comments' : 'none';
        } else {
          manualPanelState = 'description';
        }
        applyPanelVisibility(manualPanelState);
        btn.setAttribute('aria-pressed', manualPanelState === 'description' ? 'true' : 'false');
      });
      const lbl = document.createElement('span');
      lbl.className = `${NS}-action-lbl`;
      lbl.textContent = 'Desc';
      wrap.append(btn, lbl);
      actions.append(wrap);
    }

    if (bool('shortsWatchBtn')) {
      const id = shortIdFromPath();
      if (!id) return;
      const wrap = document.createElement('div');
      wrap.className = `${NS}-action-wrap`;
      wrap.setAttribute(`data-${NS}-watch-btn`, '');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `${NS}-action-btn ${NS}-watch-btn`;
      btn.setAttribute('aria-label', 'Open in Watch Page');
      btn.title = 'Open in Watch Page';
      btn.append(makeSvg(ICONS.watch));
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        cancelAdvanceCountdown();
        const v = attachedVideo;
        const sec = v && Number.isFinite(v.currentTime) ? Math.floor(v.currentTime) : 0;
        if (v && typeof v.pause === 'function') v.pause();
        const target = sec >= 1 ? `/watch?v=${id}&t=${sec}s` : `/watch?v=${id}`;
        location.assign(target);
      });
      const lbl = document.createElement('span');
      lbl.className = `${NS}-action-lbl`;
      lbl.textContent = 'Watch';
      wrap.append(btn, lbl);
      if (actions) actions.append(wrap);
      else if (host) {
        wrap.style.cssText = 'position:absolute;top:12px;right:12px;z-index:31';
        host.append(wrap);
      }
    }
  }

  function syncCommentLabel(reel) {
    if (!bool('shortsCommentLabel') || !reel) return;
    const labelEl = reel.querySelector('#comments-button .yt-spec-button-shape-with-label__label, #comments-button [data-comment-count]');
    if (!labelEl) return;
    if (!labelEl.hasAttribute(`data-${NS}-orig-comment`)) {
      labelEl.setAttribute(`data-${NS}-orig-comment`, labelEl.textContent || '');
    }
    labelEl.textContent = 'Comment';
  }

  function syncThreeColDescCard(reel) {
    if (choice('shortsLayout') !== 'three-col' || window.innerWidth < 1280) return;
    const shell = document.querySelector('ytd-shorts #shorts-inner-container, [data-shorts-shell]');
    if (!shell) return;
    const card = document.createElement('aside');
    card.className = `${NS}-desc-card`;
    card.setAttribute(`data-${NS}-desc-card`, '');
    card.setAttribute('aria-label', 'Short description');

    const chName = (reel && reel.querySelector('[data-short-channel], ytd-channel-name a, #channel-name a')?.textContent || '').trim() || 'Channel';
    const titleTxt = (reel && reel.querySelector('[data-short-title], h2.title, .title')?.textContent || '').trim() || document.title.replace(/ - YouTube$/, '') || 'YouTube Short';
    const likesTxt = (reel && reel.querySelector('[data-short-likes], #like-button .yt-spec-button-shape-with-label__label')?.textContent || '').trim() || '-';
    const viewsTxt = (reel && reel.querySelector('[data-short-views]')?.textContent || '').trim() || '-';
    const dateTxt = (reel && reel.querySelector('[data-short-date]')?.textContent || '').trim() || '-';
    const descTxt = (reel && reel.querySelector('[data-short-desc]')?.textContent || '').trim() || 'No description available.';

    const head = document.createElement('div');
    head.className = `${NS}-desc-head`;
    head.textContent = chName;

    const body = document.createElement('div');
    body.className = `${NS}-desc-body`;
    const h3 = document.createElement('h3');
    h3.className = `${NS}-desc-title`;
    h3.textContent = titleTxt;

    const stats = document.createElement('div');
    stats.className = `${NS}-desc-stats`;
    for (const [val, lbl] of [[likesTxt, 'Likes'], [viewsTxt, 'Views'], [dateTxt, 'Date']]) {
      const box = document.createElement('div');
      const v = document.createElement('div'); v.className = `${NS}-desc-stat-val`; v.textContent = val;
      const l = document.createElement('div'); l.className = `${NS}-desc-stat-lbl`; l.textContent = lbl;
      box.append(v, l);
      stats.append(box);
    }
    const p = document.createElement('p');
    p.className = `${NS}-desc-text`;
    p.textContent = descTxt;

    body.append(h3, stats, p);
    card.append(head, body);
    shell.prepend(card);
  }

  function applyPanelVisibility(mode) {
    const commentsPanel = document.querySelector('ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-comments-section"], [data-comments-panel]');
    const descPanel = document.querySelector('ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-structured-description"], [data-desc-panel]');
    const setOpen = (el, open) => {
      if (!el) return;
      el.setAttribute('visibility', open ? 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED' : 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
      el.setAttribute('data-open', open ? 'true' : 'false');
    };
    if (mode === 'none') {
      setOpen(commentsPanel, false);
      setOpen(descPanel, false);
    } else if (mode === 'comments') {
      setOpen(commentsPanel, true);
      setOpen(descPanel, false);
    } else if (mode === 'description') {
      setOpen(commentsPanel, false);
      setOpen(descPanel, true);
    } else if (mode === 'three-col') {
      setOpen(commentsPanel, true);
      setOpen(descPanel, false);
    }
  }

  function applyRootClasses(forcePreset = false) {
    const root = document.documentElement;
    const active = playerActive() && isOnShorts();
    const layout = active ? choice('shortsLayout') : 'off';
    const styleMode = active ? choice('shortsControlsStyle') : 'floating';
    const progPos = active ? choice('shortsProgressPos') : 'bottom';

    root.classList.toggle(`${NS}-no-ambient`, active && bool('shortsNoAmbient'));
    root.classList.toggle(`${NS}-hide-meta`, active && bool('shortsHideVideoMeta'));
    root.classList.toggle(`${NS}-nav-beside`, active && bool('shortsNavBesideVideo'));
    root.classList.toggle(`${NS}-watch-bar-on`, active && styleMode === 'watch-bar');
    root.classList.toggle(`${NS}-hide-native-progress`, active && (styleMode === 'watch-bar' || progPos !== 'bottom'));
    root.classList.toggle(`${NS}-layout-video`, active && layout === 'video');
    root.classList.toggle(`${NS}-layout-description`, active && layout === 'description');
    root.classList.toggle(`${NS}-layout-comments`, active && layout === 'comments');
    root.classList.toggle(`${NS}-layout-three-col`, active && layout === 'three-col');

    if (!active) {
      layoutAppliedSession = false;
      lastAppliedLayoutPreset = null;
      manualPanelState = null;
      return;
    }

    if (forcePreset || !layoutAppliedSession || lastAppliedLayoutPreset !== layout) {
      layoutAppliedSession = true;
      lastAppliedLayoutPreset = layout;
      if (layout === 'video') {
        manualPanelState = 'none';
        applyPanelVisibility('none');
      } else if (layout === 'description') {
        manualPanelState = 'description';
        applyPanelVisibility('description');
      } else if (layout === 'comments') {
        manualPanelState = 'comments';
        applyPanelVisibility('comments');
      } else if (layout === 'three-col') {
        manualPanelState = 'three-col';
        applyPanelVisibility('three-col');
      } else {
        manualPanelState = null;
      }
    }
  }

  function onVideoEnded() {
    if (!playerActive() || !isOnShorts() || isAdShowing()) return;
    if (bool('shortsLoop')) {
      applyLoopState();
      return;
    }
    if (!bool('shortsAutoAdvance')) {
      applyLoopState();
      return;
    }
    if (document.hidden) return;
    if (bool('shortsPauseAdvanceComments') && isCommentsOpen()) return;
    const now = Date.now();
    if (now - lastAdvanceAt < 800) return;
    lastAdvanceAt = now;

    const delay = choice('shortsAutoAdvanceDelay');
    if (delay <= 0) {
      triggerNextShort();
      return;
    }
    cancelAdvanceCountdown();
    advanceRemaining = delay;
    showHud(`Next in ${advanceRemaining}s`, 0);
    advanceCountdownTimer = setInterval(() => {
      if (!playerActive() || !isOnShorts() || bool('shortsLoop') || !bool('shortsAutoAdvance') || document.hidden || isAdShowing() || (bool('shortsPauseAdvanceComments') && isCommentsOpen())) {
        cancelAdvanceCountdown();
        return;
      }
      advanceRemaining--;
      if (advanceRemaining <= 0) {
        cancelAdvanceCountdown();
        triggerNextShort();
      } else {
        showHud(`Next in ${advanceRemaining}s`, 0);
      }
    }, 1000);
  }

  function onVideoMetaOrPlay() {
    if (!playerActive() || !isOnShorts() || isAdShowing()) return;
    cancelAdvanceCountdown();
    applyLoopState();
    applySpeedState();
    updateTimeAndProgress();
  }

  function onVideoRateChange() {
    if (settingRateInternally || !playerActive() || !isOnShorts() || isAdShowing()) return;
    const want = choice('shortsSpeed');
    if (attachedVideo && attachedVideo.playbackRate !== want && attachedVideo.playbackRate === 1) {
      applySpeedState();
    }
  }

  function onVideoTimeUpdate() {
    updateTimeAndProgress();
  }

  function onVideoSeeking() {
    cancelAdvanceCountdown();
    updateTimeAndProgress();
  }

  function detachVideo(restoreDefaults = false) {
    cancelAdvanceCountdown();
    if (videoLoopObserver) {
      videoLoopObserver.disconnect();
      videoLoopObserver = null;
    }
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
        settingLoopInternally = true;
        settingRateInternally = true;
        try {
          attachedVideo.loop = true;
          attachedVideo.playbackRate = 1;
        } finally {
          settingLoopInternally = false;
          settingRateInternally = false;
        }
      }
      attachedVideo = null;
    }
    attachedReel = null;
    attachedShortId = null;
  }

  function attachActiveShort(forcePreset = false) {
    if (!playerActive() || !isOnShorts()) {
      detachVideo(!playerActive());
      removePlayerOverlays();
      clearHud();
      applyRootClasses(false);
      return;
    }
    ensurePlayerStyle();
    applyRootClasses(forcePreset);

    const reel = getActiveReel();
    const video = getActiveVideo(reel);
    const id = shortIdFromPath();

    if (video !== attachedVideo || reel !== attachedReel || id !== attachedShortId) {
      detachVideo(false);
      attachedReel = reel;
      attachedVideo = video;
      attachedShortId = id;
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
          const curLoop = Boolean(video.loop);
          if (curLoop !== bool('shortsLoop')) {
            put('shortsLoop', curLoop);
            if (curLoop) cancelAdvanceCountdown();
            updateLoopButtons();
            if (document.getElementById(`${NS}-panel`)) render();
          }
        });
        videoLoopObserver.observe(video, { attributes: true, attributeFilter: ['loop'] });
      }
    }

    if (!isAdShowing()) {
      applyLoopState();
      applySpeedState();
    }
    syncPlayerOverlays();
  }

  function onGlobalKeyDown(e) {
    if (!playerActive() || !isOnShorts() || isAdShowing()) return;
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (isModalOpen()) return;
    if (isEditableTarget(e.target) || isEditableTarget(document.activeElement)) return;
    const video = attachedVideo || getActiveVideo();
    if (!video) return;

    if (bool('shortsSpeedHotkeys')) {
      if (e.key === '<') {
        e.preventDefault();
        e.stopImmediatePropagation();
        stepSpeed(-1);
        return;
      }
      if (e.key === '>') {
        e.preventDefault();
        e.stopImmediatePropagation();
        stepSpeed(1);
        return;
      }
    }

    if (bool('shortsSeekHotkeys')) {
      const dur = video.duration;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopImmediatePropagation();
        const step = choice('shortsSeekStep');
        const delta = e.key === 'ArrowLeft' ? -step : step;
        cancelAdvanceCountdown();
        if (Number.isFinite(dur) && dur > 0) {
          video.currentTime = Math.max(0, Math.min(dur, video.currentTime + delta));
        } else {
          video.currentTime = Math.max(0, video.currentTime + delta);
        }
        updateTimeAndProgress(video);
        showHud(`${delta > 0 ? '+' : ''}${delta}s`, 700);
        return;
      }
      if (e.key >= '0' && e.key <= '9' && !e.shiftKey) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const d = Number(e.key);
        cancelAdvanceCountdown();
        if (Number.isFinite(dur) && dur > 0) {
          video.currentTime = (d / 10) * dur;
        }
        updateTimeAndProgress(video);
        showHud(`${d * 10}%`, 700);
      }
    }
  }

  document.addEventListener('keydown', onGlobalKeyDown, true);

  function syncAll(forcePreset = false) {
    if (redirectOn()) {
      detachVideo(true);
      removePlayerOverlays();
      clearHud();
      applyRootClasses(false);
      if (rewriteShortsPage()) return;
      rewriteShortsLinks();
      return;
    }
    restoreShortsLinks();
    attachActiveShort(forcePreset);
  }

  // SPA navigation & DOM recycling observers
  let mutRaf = 0;
  const linkQueue = new Set();
  reelObserver = new MutationObserver((list) => {
    const watchRedirect = redirectOn();
    const watchPlayer = playerActive() && isOnShorts();
    if (!watchRedirect && !watchPlayer) return;
    let shouldSyncPlayer = false;
    for (const m of list) {
      if (m.type === 'attributes' && m.attributeName === 'is-active' && watchPlayer) {
        shouldSyncPlayer = true;
      }
      if (m.type === 'childList') {
        for (const n of m.addedNodes) {
          if (n.nodeType !== 1) continue;
          if (watchRedirect) linkQueue.add(n);
          if (watchPlayer && (n.matches?.('ytd-reel-video-renderer, video, #actions') || n.querySelector?.('ytd-reel-video-renderer, video'))) {
            shouldSyncPlayer = true;
          }
        }
      }
    }
    if (!linkQueue.size && !shouldSyncPlayer) return;
    if (mutRaf) return;
    mutRaf = requestAnimationFrame(() => {
      mutRaf = 0;
      if (linkQueue.size) {
        const batch = [...linkQueue];
        linkQueue.clear();
        for (const node of batch) rewriteShortsLinks(node);
      }
      if (shouldSyncPlayer && playerActive() && isOnShorts()) {
        attachActiveShort(false);
      }
    });
  });
  reelObserver.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['is-active'] });

  document.addEventListener('yt-navigate-start', () => {
    if (redirectOn()) {
      rewriteShortsPage();
      return;
    }
    if (!isOnShorts()) {
      detachVideo(false);
      removePlayerOverlays();
      clearHud();
      applyRootClasses(false);
    }
  });
  document.addEventListener('yt-navigate-finish', () => syncAll(false));
  window.addEventListener('popstate', () => syncAll(false));
  window.addEventListener('resize', () => {
    if (playerActive() && isOnShorts() && choice('shortsLayout') === 'three-col') {
      syncPlayerOverlays();
    }
  });

  // ---------- panel CSS ----------

  const PANEL_CSS = `
#${NS}-backdrop{position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.55);overscroll-behavior:contain}
#${NS}-panel,#${NS}-panel *{box-sizing:border-box}
#${NS}-panel{position:relative;width:clamp(320px,88vw,420px);height:calc(100vh - 24px);height:min(76dvh,560px);display:flex;flex-direction:column;overflow:hidden;border-radius:14px;background:var(--yt-spec-base-background,#181818);color:var(--yt-spec-text-primary,#f1f1f1);box-shadow:0 16px 40px rgba(0,0,0,.45);font-family:Roboto,Arial,sans-serif;font-size:14px}
html:not([dark]) #${NS}-panel{background:var(--yt-spec-base-background,#fff);color:var(--yt-spec-text-primary,#0f0f0f)}
#${NS}-panel:focus{outline:none}
#${NS}-panel .ytp-head{position:sticky;top:0;z-index:2;flex:0 0 auto;display:grid;grid-template-columns:44px 1fr 44px;align-items:center;gap:4px;padding:6px 8px;background:inherit;border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.24))}
#${NS}-panel .ytp-title-wrap{min-width:0;text-align:center}
#${NS}-panel .ytp-crumb{display:block;font-size:11px;line-height:1.25;color:var(--yt-spec-text-secondary,#aaa);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
html:not([dark]) #${NS}-panel .ytp-crumb{color:var(--yt-spec-text-secondary,#606060)}
#${NS}-panel h2{margin:0;font-size:15px;font-weight:600;line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#${NS}-panel .ytp-spacer{width:44px;height:44px}
#${NS}-panel .ytp-icon{width:44px;height:44px;min-height:44px;padding:0;justify-content:center;border-radius:50%;font-size:18px;line-height:1}
#${NS}-panel .ytp-body{flex:1 1 auto;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;padding:8px 0 14px}
#${NS}-panel .ytp-desc{margin:4px 16px 8px;font-size:12.5px;line-height:1.45;color:var(--yt-spec-text-secondary,#aaa)}
html:not([dark]) #${NS}-panel .ytp-desc{color:var(--yt-spec-text-secondary,#606060)}
#${NS}-panel .ytp-section{padding:10px 16px 4px;font-size:12px;font-weight:600;color:var(--yt-spec-text-secondary,#aaa);text-transform:uppercase;letter-spacing:.03em}
html:not([dark]) #${NS}-panel .ytp-section{color:var(--yt-spec-text-secondary,#606060)}
#${NS}-panel hr{margin:6px 0;border:0;border-top:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.22))}
#${NS}-panel button{display:flex;align-items:center;gap:10px;width:100%;min-height:44px;padding:8px 16px;border:0;background:none;color:inherit;font:inherit;font-size:14px;text-align:left;cursor:pointer}
#${NS}-panel button:hover:not(:disabled){background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.1))}
#${NS}-panel button:focus-visible,#${NS}-panel select:focus-visible,#${NS}-panel textarea:focus-visible,#${NS}-panel input:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#3ea6ff);outline-offset:-2px}
html:not([dark]) #${NS}-panel button:focus-visible,html:not([dark]) #${NS}-panel select:focus-visible,html:not([dark]) #${NS}-panel textarea:focus-visible{outline-color:#065fd4}
#${NS}-panel .ytp-group.is-disabled,#${NS}-panel .ytp-row.is-disabled{opacity:.42;pointer-events:none;user-select:none}
#${NS}-panel .ytp-row-text{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:2px}
#${NS}-panel .ytp-row-lbl{font-size:14px;line-height:1.3}
#${NS}-panel .ytp-sub{display:block;font-size:11.5px;line-height:1.35;min-height:15.5px;color:var(--yt-spec-text-secondary,#aaa);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
html:not([dark]) #${NS}-panel .ytp-sub{color:var(--yt-spec-text-secondary,#606060)}
#${NS}-panel .ytp-val{margin-left:auto;font-size:13px;color:var(--yt-spec-text-secondary,#aaa);white-space:nowrap}
html:not([dark]) #${NS}-panel .ytp-val{color:var(--yt-spec-text-secondary,#606060)}
#${NS}-panel .ytp-chev{font-size:17px;opacity:.65;flex-shrink:0}
#${NS}-panel .ytp-switch{flex:0 0 36px;width:36px;height:20px;border-radius:999px;background:rgba(128,128,128,.45);position:relative;transition:background 140ms ease}
#${NS}-panel .ytp-switch::after{content:'';position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;transition:transform 140ms ease}
#${NS}-panel button[aria-pressed="true"] .ytp-switch{background:var(--yt-spec-call-to-action,#3ea6ff)}
html:not([dark]) #${NS}-panel button[aria-pressed="true"] .ytp-switch{background:#065fd4}
#${NS}-panel button[aria-pressed="true"] .ytp-switch::after{transform:translateX(16px)}
@media (prefers-reduced-motion:reduce){#${NS}-panel .ytp-switch,#${NS}-panel .ytp-switch::after{transition:none}}
#${NS}-panel .ytp-sel-row{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:44px;padding:6px 16px}
#${NS}-panel .ytp-sel-row label{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:2px;font-size:14px;cursor:pointer}
#${NS}-panel .ytp-select{flex:0 0 auto;min-height:34px;padding:4px 8px;border-radius:8px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.34));background:var(--yt-spec-base-background,#181818);color:inherit;font:inherit;font-size:13px;cursor:pointer}
html:not([dark]) #${NS}-panel .ytp-select{background:#fff;color:#0f0f0f}
#${NS}-panel .ytp-select.is-uniform{width:154px}
#${NS}-panel .ytp-select:disabled{cursor:not-allowed}
#${NS}-panel .ytp-reset{color:var(--yt-spec-text-secondary,#aaa);font-size:13px}
html:not([dark]) #${NS}-panel .ytp-reset{color:#606060}
#${NS}-panel .ytp-reset.is-armed{color:#e05a52;font-weight:600}
html:not([dark]) #${NS}-panel .ytp-reset.is-armed{color:#c62828}
#${NS}-panel .ytp-preview-box{margin:6px 16px 4px;height:98px;border-radius:10px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.24));background:rgba(128,128,128,.08);display:flex;align-items:center;justify-content:center;gap:8px;padding:8px;position:relative;overflow:hidden}
#${NS}-panel .ytp-pv-panel{width:54px;height:78px;border-radius:6px;background:rgba(128,128,128,.2);border:1px solid rgba(128,128,128,.3);display:flex;flex-direction:column;gap:4px;padding:6px 5px;font-size:9px;color:var(--yt-spec-text-secondary,#aaa)}
#${NS}-panel .ytp-pv-line{height:4px;border-radius:2px;background:rgba(128,128,128,.45)}
#${NS}-panel .ytp-pv-video{width:52px;height:82px;border-radius:7px;background:#111;border:1px solid rgba(255,255,255,.18);position:relative;overflow:hidden;display:flex;flex-direction:column;justify-content:flex-end;flex-shrink:0}
#${NS}-panel .ytp-pv-video.is-ambient{box-shadow:0 0 14px rgba(62,166,255,.45)}
#${NS}-panel .ytp-pv-meta{height:10px;margin:0 4px 5px;border-radius:2px;background:rgba(255,255,255,.32)}
#${NS}-panel .ytp-pv-acts{display:flex;flex-direction:column;gap:3px;align-items:center}
#${NS}-panel .ytp-pv-dot{width:8px;height:8px;border-radius:50%;background:rgba(128,128,128,.55)}
#${NS}-panel .ytp-pv-dot.is-accent{background:#3ea6ff}
#${NS}-panel .ytp-pv-bar{position:absolute;left:3px;right:3px;height:3px;border-radius:2px;background:#ff0033}
#${NS}-panel .ytp-pv-pill{position:absolute;padding:1px 4px;border-radius:4px;background:rgba(15,15,15,.85);color:#fff;font-size:8px;line-height:1.2;white-space:nowrap}
#${NS}-panel .ytp-pv-wb{position:absolute;left:0;right:0;bottom:0;height:14px;background:rgba(15,15,15,.85);border-top:2px solid #ff0033;display:flex;align-items:center;justify-content:space-between;padding:0 3px;font-size:7px;color:#fff}
#${NS}-panel .ytp-diag-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:7px 16px;font-size:13px;border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.14))}
#${NS}-panel .ytp-diag-val{font-size:12.5px;color:var(--yt-spec-text-secondary,#aaa);font-variant-numeric:tabular-nums;text-align:right}
html:not([dark]) #${NS}-panel .ytp-diag-val{color:#606060}
#${NS}-panel .ytp-textarea{display:block;width:100%;min-height:104px;margin:0;padding:8px 10px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.32));border-radius:8px;background:transparent;color:inherit;font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;resize:vertical}
#${NS}-panel .ytp-status{margin:4px 16px 10px;min-height:16px;font-size:12px;color:var(--yt-spec-text-secondary,#aaa)}
#${NS}-panel .ytp-bk-card{margin:10px 14px;padding:12px 14px;border-radius:12px;background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.08));border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.18));display:flex;flex-direction:column;gap:10px}
#${NS}-panel .ytp-bk-title{margin:0;font-size:13.5px;font-weight:600}
#${NS}-panel .ytp-bk-warn{margin:10px 14px 2px;padding:10px 12px;border-radius:8px;border-left:3px solid #f9ab00;background:rgba(249,171,0,.12);font-size:12.5px;line-height:1.45}
#${NS}-panel .ytp-bk-field{display:flex;flex-direction:column;gap:4px}
#${NS}-panel .ytp-bk-field label{font-size:12px;color:var(--yt-spec-text-secondary,#aaa)}
#${NS}-panel .ytp-bk-select{width:100%;min-height:36px;padding:6px 10px;border-radius:8px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.32));background:var(--yt-spec-base-background,#181818);color:inherit;font:inherit;font-size:13px;cursor:pointer}
html:not([dark]) #${NS}-panel .ytp-bk-select{background:#fff;color:#0f0f0f}
#${NS}-panel .ytp-bk-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
#${NS}-panel .ytp-bk-link{width:auto;min-height:28px;padding:0 8px;border-radius:6px;font-size:12px;color:var(--yt-spec-call-to-action,#3ea6ff)}
#${NS}-panel button[hidden]{display:none}
#${NS}-panel .ytp-bk-list{display:flex;flex-direction:column;gap:4px}
#${NS}-panel .ytp-bk-item{border-radius:8px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.16));background:var(--yt-spec-base-background,rgba(0,0,0,.12))}
#${NS}-panel .ytp-bk-irow{display:flex;align-items:center;gap:8px;padding:6px 10px}
#${NS}-panel .ytp-bk-ilabel{flex:1 1 auto;min-width:0;display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer}
#${NS}-panel input[type="checkbox"].ytp-bk-cb{display:inline-block;flex:0 0 auto;width:16px;height:16px;margin:0;accent-color:var(--yt-spec-call-to-action,#3ea6ff);cursor:pointer}
#${NS}-panel .ytp-bk-cnt{margin-left:auto;font-size:12px;color:var(--yt-spec-text-secondary,#aaa);font-variant-numeric:tabular-nums}
#${NS}-panel .ytp-bk-exp{width:28px;min-height:28px;padding:0;justify-content:center;border-radius:6px;font-size:13px;color:var(--yt-spec-text-secondary,#aaa)}
#${NS}-panel .ytp-bk-det{padding:6px 12px 8px 34px;border-top:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.12));font-size:12px;line-height:1.45;color:var(--yt-spec-text-secondary,#aaa);word-break:break-word}
#${NS}-panel .ytp-bk-det[hidden]{display:none}
#${NS}-panel .ytp-bk-actions{display:flex;gap:8px}
#${NS}-panel .ytp-bk-btn{flex:1 1 0;min-height:38px;padding:0 14px;border-radius:20px;justify-content:center;font-size:13px;font-weight:500;background:var(--yt-spec-10-percent-layer,rgba(128,128,128,.18))}
#${NS}-panel .ytp-bk-btn.is-primary{background:var(--yt-spec-call-to-action,#3ea6ff);color:#0f0f0f}
#${NS}-panel .ytp-bk-btn:disabled{opacity:.45;cursor:not-allowed}
#${NS}-panel .ytp-bk-src{display:flex;align-items:center;gap:8px}
#${NS}-panel .ytp-bk-file-name{flex:1 1 auto;min-width:0;font-size:12px;color:var(--yt-spec-text-secondary,#aaa);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#${NS}-panel .ytp-bk-ta:disabled{opacity:.45;cursor:not-allowed}
#${NS}-panel .ytp-bk-hint{margin:0;font-size:12px;color:var(--yt-spec-text-secondary,#aaa)}
#${NS}-panel .ytp-bk-err{margin:0;font-size:12px;color:#e05a52}
#${NS}-panel .ytp-ra-body{flex:1 1 auto;overflow-y:auto;overscroll-behavior:contain;padding:14px 16px 16px;display:flex;flex-direction:column;gap:14px}
#${NS}-panel .ytp-ra-banner{display:flex;align-items:flex-start;gap:10px;padding:11px 13px;border-radius:10px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.22));background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.08))}
#${NS}-panel .ytp-ra-banner.is-applied{border-color:rgba(43,166,64,.35);background:rgba(43,166,64,.12)}
#${NS}-panel .ytp-ra-banner.is-disabled{border-color:rgba(62,166,255,.3);background:rgba(62,166,255,.1)}
#${NS}-panel .ytp-ra-icon{width:18px;height:18px;margin-top:2px;flex:0 0 auto;color:var(--yt-spec-call-to-action,#3ea6ff)}
#${NS}-panel .ytp-ra-banner.is-applied .ytp-ra-icon{color:#2ba640}
html:not([dark]) #${NS}-panel .ytp-ra-banner.is-applied .ytp-ra-icon{color:#137333}
#${NS}-panel .ytp-ra-btitle{margin:0;font-size:13.5px;font-weight:600;line-height:1.35}
#${NS}-panel .ytp-ra-bmeta{margin:2px 0 0;font-size:12px;color:var(--yt-spec-text-secondary,#aaa);font-variant-numeric:tabular-nums}
#${NS}-panel .ytp-ra-sec{display:flex;flex-direction:column;gap:6px}
#${NS}-panel .ytp-ra-label{margin:0;font-size:12.5px;font-weight:600;color:var(--yt-spec-text-secondary,#aaa)}
#${NS}-panel .ytp-ra-copy{margin:0;font-size:13px;line-height:1.5}
#${NS}-panel .ytp-ra-card{border-radius:10px;background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.08));border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.2));overflow:hidden}
#${NS}-panel .ytp-ra-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 12px;font-size:13px;border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.16))}
#${NS}-panel .ytp-ra-row:last-child{border-bottom:0}
#${NS}-panel .ytp-ra-name{font-weight:500}
#${NS}-panel .ytp-ra-val{font-size:12.5px;color:var(--yt-spec-text-secondary,#aaa);text-align:right;font-variant-numeric:tabular-nums}
#${NS}-panel .ytp-ra-empty{margin:0;padding:11px 12px;font-size:13px;color:var(--yt-spec-text-secondary,#aaa)}
#${NS}-panel .ytp-ra-how{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:7px}
#${NS}-panel .ytp-ra-how li{display:flex;align-items:flex-start;gap:9px;font-size:12.5px;line-height:1.48;color:var(--yt-spec-text-secondary,#aaa)}
#${NS}-panel .ytp-ra-how strong{color:var(--yt-spec-text-primary,inherit);font-weight:600}
#${NS}-panel .ytp-ra-hicon{width:15px;height:15px;margin-top:2px;flex:0 0 auto;color:var(--yt-spec-text-secondary,#aaa)}
#${NS}-panel .ytp-ra-foot{flex:0 0 auto;display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:10px 14px;border-top:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.2))}
#${NS}-panel .ytp-ra-btn{width:auto;min-height:44px;padding:0 18px;border-radius:999px;font-size:13.5px;font-weight:600;justify-content:center;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.28));background:transparent;color:inherit}
#${NS}-panel .ytp-ra-btn:hover{background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.12))}
#${NS}-panel .ytp-ra-btn.is-primary{min-width:120px;border:0;background:var(--yt-spec-call-to-action,#3ea6ff);color:#0f0f0f}
`;

  const RA_FLOAT_CSS = `
#${NS}-ra-float,#${NS}-ra-float *{box-sizing:border-box}
#${NS}-ra-float{position:fixed;right:18px;bottom:18px;z-index:2147483647;width:min(320px,calc(100vw - 24px));border-radius:12px;background:var(--yt-spec-base-background,#181818);color:var(--yt-spec-text-primary,#f1f1f1);border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.24));box-shadow:0 12px 30px rgba(0,0,0,.44);font-family:Roboto,Arial,sans-serif;overflow:hidden;animation:${NS}RaPop 150ms cubic-bezier(.2,.8,.2,1)}
@media (max-width:520px){#${NS}-ra-float{left:12px;right:12px;bottom:12px;width:auto}}
@keyframes ${NS}RaPop{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}
@media (prefers-reduced-motion:reduce){#${NS}-ra-float{animation:none}}
#${NS}-ra-float .ytp-raf-head{display:flex;align-items:center;gap:9px;padding:10px 10px 9px 12px;background:rgba(43,166,64,.12);border-bottom:1px solid rgba(43,166,64,.28)}
#${NS}-ra-float .ytp-raf-head.is-disabled{background:rgba(62,166,255,.1);border-bottom-color:rgba(62,166,255,.28)}
#${NS}-ra-float .ytp-raf-icon{width:16px;height:16px;flex:0 0 auto;color:#2ba640}
html:not([dark]) #${NS}-ra-float .ytp-raf-icon{color:#137333}
#${NS}-ra-float .ytp-raf-head.is-disabled .ytp-raf-icon{color:var(--yt-spec-call-to-action,#3ea6ff)}
#${NS}-ra-float .ytp-raf-text{flex:1 1 auto;min-width:0}
#${NS}-ra-float .ytp-raf-title{margin:0;font-size:13px;font-weight:600;line-height:1.3}
#${NS}-ra-float .ytp-raf-meta{margin:1px 0 0;font-size:11px;color:var(--yt-spec-text-secondary,#aaa);font-variant-numeric:tabular-nums}
#${NS}-ra-float .ytp-raf-close{width:44px;height:44px;margin:-7px -6px -7px 0;padding:0;border:0;border-radius:50%;background:transparent;color:inherit;font:inherit;font-size:18px;line-height:1;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;flex:0 0 auto}
#${NS}-ra-float .ytp-raf-close:hover{background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.14))}
#${NS}-ra-float .ytp-raf-close:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#3ea6ff);outline-offset:-2px}
#${NS}-ra-float .ytp-raf-list{padding:6px 12px 8px;display:flex;flex-direction:column}
#${NS}-ra-float .ytp-raf-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:5px 0;font-size:12px;border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.16))}
#${NS}-panel .ytp-raf-row:last-child,#${NS}-ra-float .ytp-raf-row:last-child{border-bottom:0}
#${NS}-ra-float .ytp-raf-name{font-weight:500}
#${NS}-ra-float .ytp-raf-val{color:var(--yt-spec-text-secondary,#aaa);text-align:right;font-variant-numeric:tabular-nums}
#${NS}-ra-float .ytp-raf-off{padding:5px 0 2px;font-size:11px;color:var(--yt-spec-text-secondary,#aaa)}
`;

  // ---------- modal scroll lock & panel state ----------

  const state = {
    view: 'home',
    sub: null,
    resetArmed: false,
    backupSub: null,
    openedFrom: 'settings',
    reapplied: false,
    reappliedAt: '',
  };

  let scrollLockCount = 0;
  let savedScrollStyle = null;
  let priorFocus = null;
  let backdropMouseDown = false;
  let lastRenderKey = '';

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
    document.removeEventListener('keydown', onPanelKey, true);
    const backdrop = document.getElementById(`${NS}-backdrop`);
    if (backdrop) {
      backdrop.remove();
      unlockPageScroll();
    }
    document.getElementById(`${NS}-style`)?.remove();
    if (priorFocus && typeof priorFocus.focus === 'function' && priorFocus.isConnected) {
      priorFocus.focus({ preventScroll: true });
    }
    priorFocus = null;
  }

  function onPanelKey(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      state.resetArmed = false;
      const active = document.activeElement;
      if (active && (active.tagName === 'TEXTAREA' || (active.tagName === 'INPUT' && active.type !== 'checkbox' && active.type !== 'file'))) {
        document.querySelector(`#${NS}-panel [aria-label="Close"]`)?.focus();
        return;
      }
      if (state.view === 'reapply') {
        if (state.openedFrom === 'settings') { state.view = 'home'; render(true); }
        else closePanel();
      } else if (state.view === 'backup' && state.backupSub) {
        state.backupSub = null;
        render(true);
      } else if (state.view === 'sub' || state.view === 'backup' || state.view === 'diagnostics') {
        state.view = 'home';
        state.backupSub = null;
        render(true);
      } else {
        closePanel();
      }
      return;
    }
    if (e.key !== 'Tab') return;
    const panel = document.getElementById(`${NS}-panel`);
    if (!panel) return;
    const items = [...panel.querySelectorAll('button:not([hidden]):not(:disabled), input:not([hidden]):not(:disabled), select:not([hidden]):not(:disabled), textarea:not([hidden]):not(:disabled)')].filter((el) => !el.closest('[inert]'));
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (!items.includes(document.activeElement)) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
    } else if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  // ---------- panel UI builders ----------

  function header(titleText, onBack, crumb) {
    const head = document.createElement('div');
    head.className = 'ytp-head';
    if (onBack) {
      const back = document.createElement('button');
      back.type = 'button';
      back.className = 'ytp-icon';
      back.setAttribute('aria-label', 'Back');
      back.textContent = '\u2190';
      back.addEventListener('click', () => { state.resetArmed = false; onBack(); });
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

  function navRow(label, val, onClick, opts = {}) {
    const btn = document.createElement('button');
    btn.type = 'button';
    if (opts.disabled) {
      btn.disabled = true;
      btn.className = 'ytp-row is-disabled';
    }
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
    btn.addEventListener('click', () => {
      if (!opts.keepArmed) state.resetArmed = false;
      onClick();
    });
    return btn;
  }

  function toggleRow(label, pressed, onClick, opts = {}) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('aria-pressed', pressed ? 'true' : 'false');
    if (opts.disabled) {
      btn.disabled = true;
      btn.className = 'ytp-row is-disabled';
    }
    const wrap = document.createElement('span');
    wrap.className = 'ytp-row-text';
    const lbl = document.createElement('span');
    lbl.className = 'ytp-row-lbl';
    lbl.textContent = label;
    wrap.append(lbl);
    if (opts.sub !== undefined) {
      const sub = document.createElement('span');
      sub.className = 'ytp-sub';
      sub.textContent = opts.sub;
      wrap.append(sub);
    }
    const sw = document.createElement('span');
    sw.className = 'ytp-switch';
    sw.setAttribute('aria-hidden', 'true');
    btn.append(wrap, sw);
    btn.addEventListener('click', () => {
      state.resetArmed = false;
      onClick();
    });
    return btn;
  }

  function selectRow(id, label, value, options, onChange, opts = {}) {
    const row = document.createElement('div');
    row.className = `ytp-sel-row ytp-row${opts.disabled ? ' is-disabled' : ''}`;
    if (opts.disabled) row.setAttribute('inert', '');
    const lab = document.createElement('label');
    lab.htmlFor = id;
    const lbl = document.createElement('span');
    lbl.className = 'ytp-row-lbl';
    lbl.textContent = label;
    lab.append(lbl);
    if (opts.sub !== undefined) {
      const sub = document.createElement('span');
      sub.className = 'ytp-sub';
      sub.textContent = opts.sub;
      lab.append(sub);
    }
    const sel = document.createElement('select');
    sel.id = id;
    sel.className = `ytp-select${opts.uniform ? ' is-uniform' : ''}`;
    if (opts.disabled) sel.disabled = true;
    for (const [v, text] of options) {
      const o = document.createElement('option');
      o.value = String(v);
      o.textContent = text;
      if (v === value) o.selected = true;
      sel.append(o);
    }
    sel.addEventListener('change', () => {
      state.resetArmed = false;
      const hit = options.find(([v]) => String(v) === sel.value);
      if (hit) onChange(hit[0]);
    });
    row.append(lab, sel);
    return row;
  }

  function buildLayoutPreview() {
    const box = document.createElement('div');
    box.className = 'ytp-preview-box';
    box.setAttribute('aria-hidden', 'true');
    const layout = choice('shortsLayout');
    const hideMeta = bool('shortsHideVideoMeta');
    const noAmbient = bool('shortsNoAmbient');
    const navBeside = bool('shortsNavBesideVideo');
    const descBtn = bool('shortsDescBtn');

    const makePanel = (title) => {
      const p = document.createElement('div');
      p.className = 'ytp-pv-panel';
      const t = document.createElement('span');
      t.textContent = title;
      const l1 = document.createElement('span'); l1.className = 'ytp-pv-line';
      const l2 = document.createElement('span'); l2.className = 'ytp-pv-line'; l2.style.width = '75%';
      p.append(t, l1, l2);
      return p;
    };

    if (layout === 'three-col') box.append(makePanel('Desc'));

    const video = document.createElement('div');
    video.className = `ytp-pv-video${noAmbient ? '' : ' is-ambient'}`;
    if (!hideMeta) {
      const meta = document.createElement('div');
      meta.className = 'ytp-pv-meta';
      video.append(meta);
    }
    box.append(video);

    const acts = document.createElement('div');
    acts.className = 'ytp-pv-acts';
    if (navBeside) {
      const u = document.createElement('span'); u.className = 'ytp-pv-dot is-accent';
      const d = document.createElement('span'); d.className = 'ytp-pv-dot is-accent';
      acts.append(u, d);
    }
    for (let i = 0; i < 3; i++) {
      const dot = document.createElement('span');
      dot.className = `ytp-pv-dot${(i === 1 && (descBtn || layout === 'comments' || layout === 'three-col')) ? ' is-accent' : ''}`;
      acts.append(dot);
    }
    box.append(acts);

    if (layout === 'description') box.append(makePanel('Desc'));
    if (layout === 'comments' || layout === 'three-col') box.append(makePanel('Comm'));
    return box;
  }

  function buildControlsPreview() {
    const box = document.createElement('div');
    box.className = 'ytp-preview-box';
    box.setAttribute('aria-hidden', 'true');
    const styleMode = choice('shortsControlsStyle');
    const progPos = choice('shortsProgressPos');
    const ovPos = choice('shortsOverlayPos');
    const showTime = bool('shortsTimestamp');
    const showSpeed = bool('shortsSpeedBadge');
    const showLoop = bool('shortsLoopBtn');

    const video = document.createElement('div');
    video.className = 'ytp-pv-video';
    video.style.width = '112px';

    if (styleMode === 'watch-bar') {
      const wb = document.createElement('div');
      wb.className = 'ytp-pv-wb';
      const left = document.createElement('span');
      left.textContent = showTime ? '\u25b6 0:12' : '\u25b6';
      const right = document.createElement('span');
      right.textContent = [showSpeed ? '1x' : '', showLoop ? '\u21bb' : ''].filter(Boolean).join(' ');
      wb.append(left, right);
      video.append(wb);
    } else {
      const segs = [showTime ? '0:12' : '', showSpeed ? '1x' : '', showLoop ? '\u21bb' : ''].filter(Boolean);
      if (segs.length) {
        const pill = document.createElement('span');
        pill.className = 'ytp-pv-pill';
        pill.textContent = segs.join(' | ');
        if (ovPos.startsWith('top')) pill.style.top = '10px';
        else pill.style.bottom = '14px';
        if (ovPos.endsWith('right')) pill.style.right = '4px';
        else if (ovPos.endsWith('left')) pill.style.left = '4px';
        else { pill.style.left = '50%'; pill.style.transform = 'translateX(-50%)'; }
        video.append(pill);
      }
      if (progPos !== 'hidden') {
        const bar = document.createElement('span');
        bar.className = 'ytp-pv-bar';
        if (progPos === 'top') bar.style.top = '2px';
        else if (progPos === 'below') { bar.style.bottom = '-6px'; video.style.overflow = 'visible'; }
        else bar.style.bottom = '3px';
        video.append(bar);
      }
    }
    box.append(video);
    return box;
  }

  // ---------- backup helpers ----------

  const ALL_KEYS = Object.keys(DEFAULTS);
  const BACKUP_GROUPS = [
    { id: 'script', label: 'Module Toggle', keys: ['on'] },
    ...SUBSECTIONS.map((s) => ({ id: s.id, label: s.title, keys: s.keys })),
  ];

  function validBackupVal(k, v) {
    if (!(k in DEFAULTS)) return false;
    if (k in VALID_CHOICES) return VALID_CHOICES[k].includes(v);
    return typeof v === 'boolean';
  }

  function fmtBackupVal(v) {
    return typeof v === 'boolean' ? (v ? 'On' : 'Off') : String(v);
  }

  function scriptVersion() {
    return (typeof GM_info === 'object' && GM_info && GM_info.script && GM_info.script.version)
      ? String(GM_info.script.version)
      : '1.0';
  }

  function storedBackupGroups() {
    return BACKUP_GROUPS.map((g) => ({
      ...g,
      entries: g.keys.map((k) => [k, GM_getValue(`${PFX}${k}`)]).filter(([, v]) => v !== undefined),
    }));
  }

  function buildBackupExport(selIds, fmt) {
    const gs = storedBackupGroups().filter((g) => selIds.has(g.id));
    const ver = scriptVersion();
    if (fmt === 'txt') {
      const lines = [`youtube-shorts-custom backup (${ver})`, `Exported: ${new Date().toISOString()}`, ''];
      for (const g of gs) {
        lines.push(`[${g.label}]`);
        if (!g.entries.length) lines.push('  (defaults only)');
        else for (const [k, v] of g.entries) lines.push(`  ${k}: ${fmtBackupVal(v)}`);
        lines.push('');
      }
      return lines.join('\n').trimEnd() + '\n';
    }
    const settings = {};
    for (const g of gs) for (const [k, v] of g.entries) settings[k] = v;
    const payload = { script: 'youtube-shorts-custom', version: ver, format: 1, exportedAt: new Date().toISOString(), settings };
    return fmt === 'compact' ? JSON.stringify(payload) : JSON.stringify(payload, null, 2);
  }

  function parseBackupPayload(text) {
    let data;
    try { data = JSON.parse(text); } catch { return { error: 'That is not valid JSON.' }; }
    const settings = data && data.settings;
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return { error: 'That JSON has no settings object.' };
    const src = typeof data.script === 'string' ? data.script.trim() : '';
    const fromCol = src === 'youtube-custom-collection';
    if (src && src !== 'youtube-shorts-custom' && !fromCol) return { error: `This export belongs to "${src}".` };
    const valid = [];
    const skipped = [];
    for (const [rk, v] of Object.entries(settings)) {
      const k = fromCol ? (rk === 'shortsOn' ? 'on' : rk) : rk;
      if (validBackupVal(k, v)) valid.push([k, v]);
      else if (!fromCol || k in DEFAULTS) skipped.push(rk);
    }
    return { valid, skipped };
  }

  // ---------- reapply helpers ----------

  function raNowTime() { return new Date().toTimeString().slice(0, 8); }

  function reapplySnapshot() {
    if (!enabled()) return { active: false, items: [] };
    return { active: true, items: SUBSECTIONS.map((s) => [s.title, s.summary()]) };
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
    banner.append(makeSvg(!snap.active ? ICONS.info : (applied ? ICONS.check : ICONS.sync), 'ytp-ra-icon'), bText);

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
    pWhy.textContent = 'YouTube recycles Shorts player nodes and resets playback rate or loop state during navigation. Reapply re-syncs overlays, layout, speed, and loop without reloading.';
    secWhy.append(lWhy, pWhy);

    const secHow = document.createElement('div'); secHow.className = 'ytp-ra-sec';
    const lHow = document.createElement('h3'); lHow.className = 'ytp-ra-label'; lHow.textContent = 'How Reapply works';
    const howList = document.createElement('ul'); howList.className = 'ytp-ra-how';
    for (const [icon, lead, rest] of [
      [ICONS.sync, 'Re-syncs in place: ', 'Re-applies overlays, layout preset, playback speed, and loop state without reloading or restarting the active Short.'],
      [ICONS.shield, 'Non-destructive: ', 'Never mutates saved settings or seeks the current video.'],
      [ICONS.reload, 'When to reload instead: ', 'If the script menu entry was missing on this tab, reload once.'],
    ]) {
      const li = document.createElement('li');
      const sp = document.createElement('span');
      const st = document.createElement('strong'); st.textContent = lead;
      sp.append(st, document.createTextNode(rest));
      li.append(makeSvg(icon, 'ytp-ra-hicon'), sp);
      howList.append(li);
    }
    secHow.append(lHow, howList);
    return [banner, secWhat, secWhy, secHow];
  }

  let raFloatTimer = 0;
  function closeReapplyFloat() {
    clearTimeout(raFloatTimer);
    raFloatTimer = 0;
    document.removeEventListener('keydown', raFloatKey, true);
    document.getElementById(`${NS}-ra-float`)?.remove();
    document.getElementById(`${NS}-ra-float-style`)?.remove();
  }
  function raFloatKey(e) {
    if (e.key !== 'Escape' || document.getElementById(`${NS}-backdrop`)) return;
    closeReapplyFloat();
  }
  function openReapplyFloat() {
    if (document.getElementById(`${NS}-backdrop`)) closePanel();
    syncAll(true);
    drawMenu();
    closeReapplyFloat();
    const style = document.createElement('style');
    style.id = `${NS}-ra-float-style`;
    style.textContent = RA_FLOAT_CSS;
    document.head.append(style);
    const snap = reapplySnapshot();
    const box = document.createElement('aside');
    box.id = `${NS}-ra-float`;
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', 'Reapply Settings');
    const head = document.createElement('div');
    head.className = `ytp-raf-head${snap.active ? '' : ' is-disabled'}`;
    const tw = document.createElement('div');
    tw.className = 'ytp-raf-text';
    tw.setAttribute('role', 'status');
    tw.setAttribute('aria-live', 'polite');
    const ti = document.createElement('p');
    ti.className = 'ytp-raf-title';
    ti.textContent = snap.active ? 'Settings applied' : 'Script is disabled';
    const mt = document.createElement('p');
    mt.className = 'ytp-raf-meta';
    mt.textContent = `Page: ${location.pathname} \u00b7 ${raNowTime()}`;
    tw.append(ti, mt);
    const cb = document.createElement('button');
    cb.type = 'button';
    cb.className = 'ytp-raf-close';
    cb.setAttribute('aria-label', 'Close');
    cb.textContent = '\u00d7';
    cb.addEventListener('click', closeReapplyFloat);
    head.append(makeSvg(snap.active ? ICONS.check : ICONS.info, 'ytp-raf-icon'), tw, cb);
    const list = document.createElement('div');
    list.className = 'ytp-raf-list';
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

  // ---------- main panel renderer ----------

  function render(focusContainer = false) {
    const panel = document.getElementById(`${NS}-panel`);
    if (!panel) return;
    const prevBody = panel.querySelector('.ytp-body');
    const renderKey = `${state.view}:${state.sub || ''}:${state.backupSub || ''}`;
    const scrollTop = prevBody && renderKey === lastRenderKey ? prevBody.scrollTop : 0;
    const viewChanged = renderKey !== lastRenderKey;
    lastRenderKey = renderKey;
    panel.textContent = '';

    const body = document.createElement('div');
    body.className = 'ytp-body';

    const finish = (ariaTitle) => {
      panel.setAttribute('aria-label', ariaTitle);
      body.scrollTop = scrollTop;
      if (focusContainer || viewChanged) panel.focus({ preventScroll: true });
    };

    if (state.view === 'home') {
      panel.append(header('YouTube: Shorts Custom'), body);
      const desc = document.createElement('p');
      desc.className = 'ytp-desc';
      desc.textContent = 'Redirect Shorts to Watch or enhance the native Shorts player with layout, bar, loop, and hotkey controls.';
      body.append(desc, document.createElement('hr'));
      const on = enabled();
      const redirected = bool('shortsToWatch');
      body.append(toggleRow('Enabled', on, () => {
        put('on', !on);
        syncAll(true);
        drawMenu();
        render();
      }));

      const group = document.createElement('div');
      group.className = on ? 'ytp-group' : 'ytp-group is-disabled';
      if (!on) group.setAttribute('inert', '');
      const sec = document.createElement('div');
      sec.className = 'ytp-section';
      sec.textContent = 'Sub-sections';
      group.append(sec);
      for (const s of SUBSECTIONS) {
        const subDisabled = !on || (redirected && s.id !== 'watch');
        group.append(navRow(s.title, s.summary(), () => {
          state.view = 'sub';
          state.sub = s.id;
          render(true);
        }, { chevron: true, disabled: subDisabled }));
      }
      body.append(group, document.createElement('hr'));
      body.append(navRow('Diagnostics', scriptVersion(), () => {
        state.view = 'diagnostics';
        render(true);
      }, { chevron: true }));
      body.append(navRow('Backup', undefined, () => {
        state.view = 'backup';
        state.backupSub = null;
        render(true);
      }, { chevron: true }));
      body.append(navRow('Reapply Settings', 'Checkpoint', () => {
        state.view = 'reapply';
        state.openedFrom = 'settings';
        state.reapplied = false;
        state.reappliedAt = '';
        render(true);
      }, { chevron: true }));

      const reset = navRow(
        state.resetArmed ? 'Click again to reset Shorts Custom' : 'Reset Shorts Custom',
        undefined,
        () => {
          if (!state.resetArmed) {
            state.resetArmed = true;
            render();
            return;
          }
          state.resetArmed = false;
          if (typeof GM_deleteValue === 'function') {
            for (const k of ALL_KEYS) GM_deleteValue(`${PFX}${k}`);
          } else {
            for (const k of ALL_KEYS) put(k, DEFAULTS[k]);
          }
          syncAll(true);
          drawMenu();
          render();
        },
        { keepArmed: true }
      );
      reset.className = state.resetArmed ? 'ytp-reset is-armed' : 'ytp-reset';
      body.append(reset);
      finish('YouTube: Shorts Custom');
      return;
    }

    if (state.view === 'diagnostics') {
      panel.append(header('Diagnostics', () => { state.view = 'home'; render(true); }, 'Shorts Custom'), body);
      const rows = [
        ['Script version', scriptVersion()],
        ['Status', enabled() ? (redirectOn() ? 'Auto-redirect' : 'Active') : 'Disabled'],
        ['Current path', location.pathname],
        ['Shorts route', isOnShorts() ? `Yes (${shortIdFromPath()})` : 'No'],
        ['Active video', attachedVideo ? `${attachedVideo.playbackRate}x · loop=${attachedVideo.loop}` : 'None'],
        ['Layout preset', choice('shortsLayout')],
        ['Controls style', choice('shortsControlsStyle')],
      ];
      for (const [k, v] of rows) {
        const r = document.createElement('div');
        r.className = 'ytp-diag-row';
        const a = document.createElement('span'); a.textContent = k;
        const b = document.createElement('span'); b.className = 'ytp-diag-val'; b.textContent = v;
        r.append(a, b);
        body.append(r);
      }
      finish('Diagnostics');
      return;
    }

    if (state.view === 'reapply') {
      closeReapplyFloat();
      const fromSettings = state.openedFrom === 'settings';
      const applied = state.reapplied === true;
      const snap = reapplySnapshot();
      panel.append(header('Reapply Settings', fromSettings ? () => { state.view = 'home'; render(true); } : null, fromSettings ? 'Shorts Custom' : ''));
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
        syncAll(true);
        drawMenu();
        state.reapplied = true;
        state.reappliedAt = raNowTime();
        render();
      });
      foot.append(pBtn);
      panel.append(rBody, foot);
      panel.setAttribute('aria-label', 'Reapply Settings');
      if (focusContainer || viewChanged) panel.focus({ preventScroll: true });
      return;
    }

    if (state.view === 'backup') {
      const makeList = (gs, sel, onToggle, pfx) => {
        const list = document.createElement('div');
        list.className = 'ytp-bk-list';
        for (const g of gs) {
          const item = document.createElement('div'); item.className = 'ytp-bk-item';
          const irow = document.createElement('div'); irow.className = 'ytp-bk-irow';
          const lab = document.createElement('label'); lab.className = 'ytp-bk-ilabel';
          const cb = document.createElement('input');
          cb.type = 'checkbox'; cb.className = 'ytp-bk-cb'; cb.id = `${pfx}-${g.id}`; cb.checked = sel.has(g.id);
          cb.addEventListener('change', () => { if (cb.checked) sel.add(g.id); else sel.delete(g.id); onToggle(); });
          const nm = document.createElement('span'); nm.textContent = g.label;
          const cnt = document.createElement('span'); cnt.className = 'ytp-bk-cnt';
          cnt.textContent = g.entries.length ? `${g.entries.length} key${g.entries.length === 1 ? '' : 's'}` : 'Defaults';
          lab.append(cb, nm, cnt);
          const det = document.createElement('div'); det.className = 'ytp-bk-det'; det.hidden = true;
          det.textContent = g.entries.length ? g.entries.map(([k, v]) => `${k}: ${fmtBackupVal(v)}`).join(' · ') : 'Using default values';
          const exp = document.createElement('button');
          exp.type = 'button'; exp.className = 'ytp-bk-exp'; exp.setAttribute('aria-expanded', 'false'); exp.setAttribute('aria-label', `Details for ${g.label}`); exp.textContent = '\u25b8';
          exp.addEventListener('click', () => {
            const open = det.hidden;
            det.hidden = !open;
            exp.setAttribute('aria-expanded', String(open));
            exp.textContent = open ? '\u25be' : '\u25b8';
          });
          irow.append(lab, exp);
          item.append(irow, det);
          list.append(item);
        }
        return list;
      };

      if (state.backupSub === 'export') {
        panel.append(header('Export', () => { state.backupSub = null; render(true); }, 'Shorts Custom \u203a Backup'), body);
        const gs = storedBackupGroups();
        const sel = new Set(gs.map((g) => g.id));
        const card = document.createElement('div'); card.className = 'ytp-bk-card';
        const fmtField = document.createElement('div'); fmtField.className = 'ytp-bk-field';
        const fmtLab = document.createElement('label'); fmtLab.htmlFor = `${NS}-export-format`; fmtLab.textContent = 'Format';
        const fmtSel = document.createElement('select'); fmtSel.id = `${NS}-export-format`; fmtSel.className = 'ytp-bk-select';
        for (const [v, t] of [['json', 'JSON (Formatted)'], ['compact', 'JSON (Compact)'], ['txt', 'Plain text summary (.txt)']]) {
          const o = document.createElement('option'); o.value = v; o.textContent = t; fmtSel.append(o);
        }
        fmtField.append(fmtLab, fmtSel);
        const hd = document.createElement('div'); hd.className = 'ytp-bk-head';
        const ti = document.createElement('span'); ti.className = 'ytp-bk-title'; ti.textContent = 'Select sections';
        const tg = document.createElement('button'); tg.type = 'button'; tg.className = 'ytp-bk-link'; tg.textContent = 'Deselect all';
        hd.append(ti, tg);
        const acts = document.createElement('div'); acts.className = 'ytp-bk-actions';
        const copyBtn = document.createElement('button'); copyBtn.id = `${NS}-export-copy`; copyBtn.type = 'button'; copyBtn.className = 'ytp-bk-btn'; copyBtn.textContent = 'Copy';
        const dlBtn = document.createElement('button'); dlBtn.id = `${NS}-export-download`; dlBtn.type = 'button'; dlBtn.className = 'ytp-bk-btn is-primary'; dlBtn.textContent = 'Download .json';
        acts.append(copyBtn, dlBtn);
        const status = document.createElement('p'); status.className = 'ytp-status'; status.setAttribute('role', 'status');
        const sync = () => {
          tg.textContent = sel.size === gs.length ? 'Deselect all' : 'Select all';
          copyBtn.disabled = sel.size === 0;
          dlBtn.disabled = sel.size === 0;
          dlBtn.textContent = fmtSel.value === 'txt' ? 'Download .txt' : 'Download .json';
        };
        const listEl = makeList(gs, sel, sync, `${NS}-exp`);
        tg.addEventListener('click', () => {
          const all = sel.size !== gs.length;
          sel.clear();
          if (all) for (const g of gs) sel.add(g.id);
          for (const cb of listEl.querySelectorAll('input[type="checkbox"]')) cb.checked = all;
          sync();
        });
        fmtSel.addEventListener('change', sync);
        let ct = 0;
        copyBtn.addEventListener('click', async () => {
          clearTimeout(ct);
          const ok = await copyText(buildBackupExport(sel, fmtSel.value));
          if (ok) {
            copyBtn.textContent = 'Copied';
            status.textContent = '';
            ct = setTimeout(() => { if (copyBtn.isConnected) copyBtn.textContent = 'Copy'; }, 1500);
          } else {
            status.textContent = 'Clipboard blocked. Use Download instead.';
            quickToast('Clipboard blocked');
          }
        });
        let dt = 0;
        dlBtn.addEventListener('click', () => {
          clearTimeout(dt);
          const ext = fmtSel.value === 'txt' ? 'txt' : 'json';
          const blob = new Blob([buildBackupExport(sel, fmtSel.value)], { type: ext === 'txt' ? 'text/plain' : 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a'); a.href = url; a.download = `youtube-shorts-custom-${new Date().toISOString().slice(0, 10)}.${ext}`;
          document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
          dlBtn.textContent = 'Downloaded'; dt = setTimeout(() => { if (dlBtn.isConnected) sync(); }, 1500);
        });
        card.append(fmtField, hd, listEl, acts);
        body.append(card, status);
        sync();
        finish('Backup Export');
        return;
      }

      if (state.backupSub === 'import') {
        panel.append(header('Import', () => { state.backupSub = null; render(true); }, 'Shorts Custom \u203a Backup'), body);
        const warn = document.createElement('div');
        warn.className = 'ytp-bk-warn';
        warn.textContent = 'Importing will replace the settings you check below. Unchecked sections stay untouched.';
        const srcCard = document.createElement('div'); srcCard.className = 'ytp-bk-card';
        const srcTitle = document.createElement('p'); srcTitle.className = 'ytp-bk-title'; srcTitle.textContent = 'Choose a backup source';
        const fileIn = document.createElement('input'); fileIn.id = `${NS}-backup-file`; fileIn.type = 'file'; fileIn.accept = '.json,application/json'; fileIn.hidden = true; fileIn.style.display = 'none';
        const fRow = document.createElement('div'); fRow.className = 'ytp-bk-src';
        const fBtn = document.createElement('button'); fBtn.id = `${NS}-backup-file-btn`; fBtn.type = 'button'; fBtn.className = 'ytp-bk-btn'; fBtn.textContent = 'Select .json file';
        const fName = document.createElement('span'); fName.className = 'ytp-bk-file-name';
        const fClr = document.createElement('button'); fClr.type = 'button'; fClr.className = 'ytp-bk-link'; fClr.textContent = 'Clear'; fClr.hidden = true;
        fRow.append(fBtn, fName, fClr);
        const pHead = document.createElement('div'); pHead.className = 'ytp-bk-head';
        const pLab = document.createElement('label'); pLab.htmlFor = `${NS}-backup`; pLab.style.fontSize = '12px'; pLab.textContent = 'Or paste JSON';
        const pClr = document.createElement('button'); pClr.type = 'button'; pClr.className = 'ytp-bk-link'; pClr.textContent = 'Clear'; pClr.hidden = true;
        pHead.append(pLab, pClr);
        const box = document.createElement('textarea'); box.id = `${NS}-backup`; box.className = 'ytp-textarea ytp-bk-ta'; box.spellcheck = false; box.placeholder = 'Paste exported JSON here';
        const hint = document.createElement('p'); hint.className = 'ytp-bk-hint';
        srcCard.append(srcTitle, fRow, fileIn, pHead, box, hint);
        const pWrap = document.createElement('div');
        const status = document.createElement('p'); status.className = 'ytp-status'; status.setAttribute('role', 'status');
        body.append(warn, srcCard, pWrap, status);

        let fText = '';
        let fLoaded = '';
        const renderPrev = () => {
          pWrap.textContent = '';
          const hasF = Boolean(fLoaded);
          const hasP = Boolean(box.value.trim());
          fBtn.disabled = hasP; fClr.hidden = !hasF; fName.textContent = fLoaded;
          box.disabled = hasF; pClr.hidden = !hasP;
          hint.textContent = hasF ? 'Clear the selected file to paste JSON instead.' : hasP ? 'Clear the pasted JSON to select a file instead.' : 'Also accepts YouTube: Custom Collection backups.';
          const raw = hasF ? fText : box.value;
          if (!raw.trim()) return;
          const p = parseBackupPayload(raw);
          if (p.error) { const ec = document.createElement('div'); ec.className = 'ytp-bk-card'; const ep = document.createElement('p'); ep.className = 'ytp-bk-err'; ep.textContent = p.error; ec.append(ep); pWrap.append(ec); return; }
          const gs = BACKUP_GROUPS.map((g) => ({ ...g, entries: p.valid.filter(([k]) => g.keys.includes(k)) })).filter((g) => g.entries.length);
          if (!gs.length) { const ec = document.createElement('div'); ec.className = 'ytp-bk-card'; const ep = document.createElement('p'); ep.className = 'ytp-bk-err'; ep.textContent = 'No recognised settings found in this backup.'; ec.append(ep); pWrap.append(ec); return; }
          const checked = new Set(gs.map((g) => g.id));
          const pc = document.createElement('div'); pc.className = 'ytp-bk-card';
          const ph = document.createElement('div'); ph.className = 'ytp-bk-head';
          const pt = document.createElement('span'); pt.className = 'ytp-bk-title'; pt.textContent = 'Import preview (not applied yet)';
          const ptg = document.createElement('button'); ptg.type = 'button'; ptg.className = 'ytp-bk-link'; ptg.textContent = 'Deselect all';
          ph.append(pt, ptg);
          const imp = document.createElement('button'); imp.id = `${NS}-import`; imp.type = 'button'; imp.className = 'ytp-bk-btn is-primary';
          const syncImp = () => {
            const c = gs.filter((g) => checked.has(g.id)).reduce((s, g) => s + g.entries.length, 0);
            ptg.textContent = checked.size === gs.length ? 'Deselect all' : 'Select all';
            imp.disabled = checked.size === 0;
            imp.textContent = c ? `Apply ${c} checked setting${c === 1 ? '' : 's'}` : 'Select at least one section';
          };
          const listEl = makeList(gs, checked, syncImp, `${NS}-imp`);
          ptg.addEventListener('click', () => {
            const all = checked.size !== gs.length;
            checked.clear();
            if (all) for (const g of gs) checked.add(g.id);
            for (const cb of listEl.querySelectorAll('input[type="checkbox"]')) cb.checked = all;
            syncImp();
          });
          imp.addEventListener('click', () => {
            if (!checked.size) return;
            const chosen = gs.filter((g) => checked.has(g.id));
            if (typeof GM_deleteValue === 'function') for (const g of chosen) for (const k of g.keys) GM_deleteValue(`${PFX}${k}`);
            let applied = 0;
            for (const g of chosen) for (const [k, v] of g.entries) { put(k, v); applied++; }
            syncAll(true);
            drawMenu();
            status.textContent = p.skipped.length
              ? `Imported ${applied}, skipped ${p.skipped.length} unknown or invalid: ${p.skipped.slice(0, 5).join(', ')}${p.skipped.length > 5 ? ` and ${p.skipped.length - 5} more` : ''}.`
              : `Imported ${applied} setting${applied === 1 ? '' : 's'}.`;
          });
          pc.append(ph, listEl);
          if (p.skipped.length) {
            const sk = document.createElement('p'); sk.className = 'ytp-bk-hint';
            sk.textContent = `${p.skipped.length} unknown or invalid key${p.skipped.length === 1 ? '' : 's'} will be skipped.`;
            pc.append(sk);
          }
          pc.append(imp);
          pWrap.append(pc);
          syncImp();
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
        renderPrev();
        finish('Backup Import');
        return;
      }

      panel.append(header('Backup', () => { state.view = 'home'; state.backupSub = null; render(true); }, 'Shorts Custom'), body);
      const desc = document.createElement('p');
      desc.className = 'ytp-desc';
      desc.textContent = 'Export selected sections or preview and import a backup file or JSON text.';
      body.append(desc, document.createElement('hr'));
      const total = storedBackupGroups().reduce((s, g) => s + g.entries.length, 0);
      body.append(
        navRow('Export', total ? `${total} keys` : 'Defaults only', () => { state.backupSub = 'export'; render(true); }, { chevron: true }),
        navRow('Import', 'File or JSON', () => { state.backupSub = 'import'; render(true); }, { chevron: true })
      );
      finish('Backup');
      return;
    }

    // Subsection views
    const sub = SUBSECTIONS.find((s) => s.id === state.sub);
    if (!sub) { state.view = 'home'; render(true); return; }

    panel.append(header(sub.title, () => { state.view = 'home'; render(true); }, 'Shorts Custom'), body);
    const desc = document.createElement('p');
    desc.className = 'ytp-desc';
    desc.textContent = sub.desc;
    body.append(desc, document.createElement('hr'));

    if (sub.id === 'watch') {
      const toWatch = bool('shortsToWatch');
      body.append(
        toggleRow('Open Shorts in Watch Page', toWatch, () => {
          put('shortsToWatch', !toWatch);
          syncAll(true);
          render();
        }, { sub: 'Redirects all Shorts to /watch and pauses all Shorts player settings.' }),
        toggleRow('Quick "Open in Watch" button', bool('shortsWatchBtn'), () => {
          put('shortsWatchBtn', !bool('shortsWatchBtn'));
          syncAll(false);
          render();
        }, { disabled: toWatch })
      );
    } else if (sub.id === 'layout') {
      const curLayout = choice('shortsLayout');
      const layoutSubs = {
        off: 'Keeps YouTube Shorts default layout.',
        video: 'Starts with side panels closed on /shorts/.',
        description: 'Starts with Description open on the right.',
        comments: 'Starts with Comments open on the right.',
        'three-col': 'Description left, Video center, Comments right (>= 1280px).',
      };
      body.append(
        selectRow(`${NS}-layout-sel`, 'Shorts layout', curLayout, LAYOUT_OPTIONS, (v) => {
          put('shortsLayout', v);
          syncAll(true);
          render();
        }, { sub: layoutSubs[curLayout] })
      );
      const sec = document.createElement('div');
      sec.className = 'ytp-section';
      sec.textContent = 'Player & Action Bar';
      body.append(
        sec,
        toggleRow('Show Description button in action bar', bool('shortsDescBtn'), () => {
          put('shortsDescBtn', !bool('shortsDescBtn'));
          syncAll(false);
          render();
        }, { sub: curLayout === 'three-col' ? 'Locked active in 3-Column layout.' : 'Shows Desc and Comments side by side.' }),
        toggleRow('Replace comment count with "Comment"', bool('shortsCommentLabel'), () => {
          put('shortsCommentLabel', !bool('shortsCommentLabel'));
          syncAll(false);
          render();
        }),
        toggleRow('Hide video info overlay', bool('shortsHideVideoMeta'), () => {
          put('shortsHideVideoMeta', !bool('shortsHideVideoMeta'));
          syncAll(false);
          render();
        }, { sub: 'Hide channel & title shown at the bottom of the video.' }),
        toggleRow('Disable Ambient mode', bool('shortsNoAmbient'), () => {
          put('shortsNoAmbient', !bool('shortsNoAmbient'));
          syncAll(false);
          render();
        }, { sub: 'Remove colored glow behind the Shorts player.' }),
        toggleRow('Move Next/Prev buttons beside video', bool('shortsNavBesideVideo'), () => {
          put('shortsNavBesideVideo', !bool('shortsNavBesideVideo'));
          syncAll(false);
          render();
        })
      );
      const pSec = document.createElement('div');
      pSec.className = 'ytp-section';
      pSec.textContent = 'Preview below';
      body.append(pSec, buildLayoutPreview());
    } else if (sub.id === 'controls') {
      const styleMode = choice('shortsControlsStyle');
      const showTime = bool('shortsTimestamp');
      const showSpeed = bool('shortsSpeedBadge');
      const showLoop = bool('shortsLoopBtn');
      const sec1 = document.createElement('div');
      sec1.className = 'ytp-section';
      sec1.textContent = 'Visible Elements';
      body.append(
        sec1,
        toggleRow('Show timestamp (current / duration)', showTime, () => {
          put('shortsTimestamp', !showTime);
          syncAll(false);
          render();
        }),
        toggleRow('Show speed badge', showSpeed, () => {
          put('shortsSpeedBadge', !showSpeed);
          syncAll(false);
          render();
        }),
        toggleRow('Show loop button', showLoop, () => {
          put('shortsLoopBtn', !showLoop);
          syncAll(false);
          render();
        }, { sub: 'Synced with YouTube loop (priority over Auto-Advance).' })
      );
      const sec2 = document.createElement('div');
      sec2.className = 'ytp-section';
      sec2.textContent = 'Style & Position';
      const isWatchBar = styleMode === 'watch-bar';
      const overlayDisabled = isWatchBar || (!showTime && !showSpeed && !showLoop);
      body.append(
        sec2,
        selectRow(`${NS}-style-sel`, 'Controls style', styleMode, CONTROLS_STYLES, (v) => {
          put('shortsControlsStyle', v);
          syncAll(false);
          render();
        }, { uniform: true, sub: isWatchBar ? 'Docks a Watch-style control bar at the bottom.' : 'Compact translucent pill over the video.' }),
        selectRow(`${NS}-prog-sel`, 'Progress bar position', choice('shortsProgressPos'), PROGRESS_POSITIONS, (v) => {
          put('shortsProgressPos', v);
          syncAll(false);
          render();
        }, { uniform: true, disabled: isWatchBar }),
        selectRow(`${NS}-ov-sel`, 'Overlay pill position', choice('shortsOverlayPos'), OVERLAY_POSITIONS, (v) => {
          put('shortsOverlayPos', v);
          syncAll(false);
          render();
        }, { uniform: true, disabled: overlayDisabled })
      );
      const pSec = document.createElement('div');
      pSec.className = 'ytp-section';
      pSec.textContent = 'Preview below';
      body.append(pSec, buildControlsPreview());
    } else if (sub.id === 'playback') {
      const loopOn = bool('shortsLoop');
      const autoOn = bool('shortsAutoAdvance');
      const pauseComm = bool('shortsPauseAdvanceComments');
      const autoSub = !autoOn
        ? 'Advance automatically when a Short ends.'
        : loopOn
          ? 'Paused while Loop is ON (Loop takes priority).'
          : (pauseComm && isCommentsOpen() ? 'Paused while comments are open.' : 'Active when Loop is OFF.');
      const sec1 = document.createElement('div');
      sec1.className = 'ytp-section';
      sec1.textContent = 'Loop & Auto-Advance';
      body.append(
        sec1,
        toggleRow('Loop Short', loopOn, () => {
          put('shortsLoop', !loopOn);
          syncAll(false);
          render();
        }, { sub: 'Priority over Auto-Advance; when both off, video stops at end.' }),
        toggleRow('Auto-advance to next Short', autoOn, () => {
          put('shortsAutoAdvance', !autoOn);
          syncAll(false);
          render();
        }, { sub: autoSub }),
        selectRow(`${NS}-delay-sel`, 'Auto-advance delay', choice('shortsAutoAdvanceDelay'), ADVANCE_DELAYS, (v) => {
          put('shortsAutoAdvanceDelay', v);
          syncAll(false);
          render();
        }, { disabled: !autoOn }),
        toggleRow('Pause while comments open', pauseComm, () => {
          put('shortsPauseAdvanceComments', !pauseComm);
          syncAll(false);
          render();
        }, { disabled: !autoOn, sub: 'Includes Video + Comments and 3-Column layouts; turn off to override.' })
      );
      const sec2 = document.createElement('div');
      sec2.className = 'ytp-section';
      sec2.textContent = 'Speed & Seek';
      const seekOn = bool('shortsSeekHotkeys');
      body.append(
        sec2,
        selectRow(`${NS}-speed-sel`, 'Default Shorts speed', choice('shortsSpeed'), SPEEDS, (v) => {
          put('shortsSpeed', v);
          syncAll(false);
          render();
        }),
        toggleRow('Enable speed hotkeys (< / >)', bool('shortsSpeedHotkeys'), () => {
          put('shortsSpeedHotkeys', !bool('shortsSpeedHotkeys'));
          render();
        }),
        toggleRow('Enable seek hotkeys (Left/Right, 0-9)', seekOn, () => {
          put('shortsSeekHotkeys', !seekOn);
          render();
        }),
        selectRow(`${NS}-seek-sel`, 'Arrow key seek step', choice('shortsSeekStep'), SEEK_STEPS, (v) => {
          put('shortsSeekStep', v);
          render();
        }, { disabled: !seekOn })
      );
    }

    finish(sub.title);
  }

  function openPanel(initialView = 'home', openedFrom = 'settings') {
    if (document.getElementById(`${NS}-backdrop`)) closePanel();
    closeReapplyFloat();
    priorFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    state.view = initialView;
    state.sub = null;
    state.resetArmed = false;
    state.backupSub = null;
    state.openedFrom = openedFrom;
    state.reapplied = false;
    state.reappliedAt = '';

    const style = document.createElement('style');
    style.id = `${NS}-style`;
    style.textContent = PANEL_CSS;
    document.head.append(style);

    const backdrop = document.createElement('div');
    backdrop.id = `${NS}-backdrop`;
    backdrop.addEventListener('mousedown', (e) => {
      if (e.target === backdrop) closePanel();
    });

    const panel = document.createElement('div');
    panel.id = `${NS}-panel`;
    panel.tabIndex = -1;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', 'YouTube: Shorts Custom');

    backdrop.append(panel);
    document.body.append(backdrop);
    lockPageScroll();
    document.addEventListener('keydown', onPanelKey, true);
    render(true);
  }

  // ---------- menu ----------

  let menuIds = [];
  let menuRegistered = false;
  function drawMenu() {
    if (typeof GM_registerMenuCommand !== 'function') return;
    if (typeof GM_unregisterMenuCommand === 'function') {
      for (const id of menuIds) GM_unregisterMenuCommand(id);
      menuIds = [];
    } else if (menuRegistered) {
      return;
    }
    menuRegistered = true;
    menuIds = [
      GM_registerMenuCommand('Settings', () => openPanel('home', 'settings')),
      GM_registerMenuCommand('Reapply Settings', () => openPanel('reapply', 'menu')),
      GM_registerMenuCommand('Reapply Settings Now', () => openReapplyFloat()),
    ];
  }

  syncAll(true);
  drawMenu();
})();
