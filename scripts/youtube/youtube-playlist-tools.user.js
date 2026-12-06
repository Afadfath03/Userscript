// ==UserScript==
// @name         YouTube: Playlist Tools
// @namespace    https://github.com/Afadfath03/Userscript
// @version      2.10
// @description  Unified Watch Later Tools, Playlist Tools, Liked Videos Tools, and Watch Page Playlist Length for YouTube
// @author       Afadfath03
// @homepageURL  https://github.com/Afadfath03/Userscript
// @supportURL   https://github.com/Afadfath03/Userscript/issues
// @downloadURL  https://raw.githubusercontent.com/Afadfath03/Userscript/main/scripts/youtube/youtube-playlist-tools.user.js
// @updateURL    https://raw.githubusercontent.com/Afadfath03/Userscript/main/scripts/youtube/youtube-playlist-tools.user.js
// @icon         https://raw.githubusercontent.com/Afadfath03/Userscript/main/assets/icons/youtube/youtube-playlist-tools.png
// @license      MIT
// @match        https://www.youtube.com/*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @grant        GM_setClipboard
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      findyoutubevideo.thetechrobo.ca
// ==/UserScript==

(() => {
  if (window.self !== window.top) return;

  const PREFIX = 'ytpt';
  const HIDDEN_ATTR = 'data-ytpt-hidden';
  const STYLE_ID = 'ytpt-style';
  const BTN_ID = 'ytpt-open-btn';
  const DURATION_ID = 'ytpt-duration-badge';
  const FILTER_ID = 'ytpt-filter-bar';
  const EMPTY_ID = 'ytpt-filter-empty';
  const BACKDROP_ID = 'ytpt-backdrop';
  const DIALOG_ID = 'ytpt-dialog';
  const TOAST_ID = 'ytpt-toast';
  const RESOLVE_URL = 'https://findyoutubevideo.thetechrobo.ca/api/v4/';
  const RESOLVE_CONCURRENCY = 3;
  const RESOLVE_TIMEOUT_MS = 22000;
  const IMPORT_DELAY_MS = 450;

  const DEFAULTS = {
    clearMode: 'unavailable-only',
    watchedThreshold: 80,
    exportScope: 'unavailable-all',
    exportFormat: 'md',
    resolveTitles: false,
    importSkipExisting: true,
    showFilterBar: true,
    showDuration: true,
  };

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

  const get = (key) => {
    const val = GM_getValue(`${PREFIX}.${key}`, DEFAULTS[key]);
    return val === undefined || val === null ? DEFAULTS[key] : val;
  };
  const put = (key, val) => GM_setValue(`${PREFIX}.${key}`, val);

  const currentListId = () => new URLSearchParams(location.search).get('list') || '';
  const isWatchLater = () => currentListId() === 'WL';
  const moduleEnabled = () => GM_getValue('ytpt.on', true) !== false;
  const onPlaylistPage = () => {
    if (!moduleEnabled() || location.pathname !== '/playlist') return false;
    const id = currentListId();
    if (!id || id === 'LL') return false;
    return id === 'WL' ? GM_getValue('ytpt.wlOn', true) !== false : GM_getValue('ytpt.normalOn', true) !== false;
  };
  const pageTitleLabel = () => (isWatchLater() ? 'Watch Later Tools' : 'Playlist Tools');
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
  let menuIds = [];

  const filterState = {
    query: '',
    chip: 'all',
    target: 'both',
  };

  function isHiddenByMembers(row) {
    return row.hasAttribute('data-ytc-off') || row.hasAttribute('data-ytmp-hidden') || row.hasAttribute('data-ytqp-member-off');
  }

  function isFilterActive() {
    return filterState.query.trim().length > 0 || filterState.chip !== 'all';
  }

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
    } else {
      status = 'other-unavailable';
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

  function getRows() {
    return [...activePlaylistRoot().querySelectorAll('ytd-playlist-video-renderer')];
  }

  function getAllItems() {
    return getRows().map(readRow);
  }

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

  // ---------- InnerTube API helper ----------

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
    if (!res.ok) {
      return { ok: false, authError: false, status: res.status, json };
    }
    const status = json?.status || '';
    if (status === 'STATUS_FAILED' || json?.error) {
      const code = json?.error?.code;
      return { ok: false, authError: code === 401 || code === 403, status: code || status, json };
    }
    return { ok: true, json };
  }

  // ---------- Styles ----------

  const CSS = `
#${BTN_ID}{display:inline-flex;align-items:center;justify-content:center;gap:8px;align-self:flex-start;width:auto;min-height:36px;margin-top:10px;padding:0 16px;border:0;border-radius:18px;background:#0f0f0f;color:#fff;font:500 14px/1 Roboto,Arial,sans-serif;cursor:pointer;transition:background .15s}
#${BTN_ID}:hover{background:#272727}
html[dark] #${BTN_ID}{background:#f1f1f1;color:#0f0f0f}
html[dark] #${BTN_ID}:hover{background:#d9d9d9}
#${BTN_ID} svg,#${DURATION_ID} svg,#${FILTER_ID} svg,#${DIALOG_ID} .ytpt-dhead svg{flex:0 0 auto;display:block}
#${BTN_ID}:focus-visible,#${DURATION_ID} button:focus-visible,#${FILTER_ID} button:focus-visible,#${FILTER_ID} input:focus-visible,#${DIALOG_ID} button:focus-visible,#${DIALOG_ID} input:focus-visible,#${DIALOG_ID} select:focus-visible,#${DIALOG_ID} textarea:focus-visible,#${TOAST_ID} button:focus-visible{outline:2px solid #065fd4;outline-offset:2px}
html[dark] #${BTN_ID}:focus-visible,html[dark] #${DURATION_ID} button:focus-visible,html[dark] #${FILTER_ID} button:focus-visible,html[dark] #${FILTER_ID} input:focus-visible,html[dark] #${DIALOG_ID} button:focus-visible,html[dark] #${DIALOG_ID} input:focus-visible,html[dark] #${DIALOG_ID} select:focus-visible,html[dark] #${DIALOG_ID} textarea:focus-visible,html[dark] #${TOAST_ID} button:focus-visible{outline-color:#3ea6ff}
#${DURATION_ID}{display:flex;flex-direction:column;gap:8px;width:100%;box-sizing:border-box;margin:10px 0 4px;padding:12px 14px;border:0;border-radius:12px;background:rgba(0,0,0,.05);color:#0f0f0f;font:400 13px/1.4 Roboto,Arial,sans-serif;font-variant-numeric:tabular-nums}
html[dark] #${DURATION_ID}{background:rgba(255,255,255,.08);color:#f1f1f1}
#${DURATION_ID} .ytpt-dur-top{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
#${DURATION_ID} .ytpt-dur-total{display:inline-flex;align-items:center;gap:6px;font-size:15px;font-weight:600;letter-spacing:-.01em}
#${DURATION_ID} .ytpt-dur-meta{margin-left:auto;font-size:12px;color:#606060}
html[dark] #${DURATION_ID} .ytpt-dur-meta{color:#aaa}
#${DURATION_ID} button{min-height:28px;padding:0 12px;border:0;border-radius:14px;background:rgba(0,0,0,.08);color:inherit;font:500 12px/1 Roboto,Arial,sans-serif;cursor:pointer;transition:background .15s}
#${DURATION_ID} button:hover{background:rgba(0,0,0,.14)}
html[dark] #${DURATION_ID} button{background:rgba(255,255,255,.14)}
html[dark] #${DURATION_ID} button:hover{background:rgba(255,255,255,.22)}
#${FILTER_ID}{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:0 0 10px;padding:4px 24px 8px;border:0;background:transparent;color:#0f0f0f;font:400 13px/1.4 Roboto,Arial,sans-serif;box-sizing:border-box;max-width:100%}
@media (max-width:600px){#${FILTER_ID}{padding:4px 12px 8px}}
html[dark] #${FILTER_ID}{color:#f1f1f1}
#${FILTER_ID} .ytpt-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
#${FILTER_ID} .ytpt-search-wrap{position:relative;display:flex;align-items:center;flex:1 1 200px;min-width:150px;max-width:280px;height:32px;padding:0 10px;border:1px solid rgba(0,0,0,.18);border-radius:8px;background:#fff;box-sizing:border-box;transition:border-color .15s,background .15s,box-shadow .15s}
html[dark] #${FILTER_ID} .ytpt-search-wrap{border-color:rgba(255,255,255,.16);background:#121212}
#${FILTER_ID} .ytpt-search-wrap:focus-within{border-color:#065fd4;box-shadow:0 0 0 1px #065fd4}
html[dark] #${FILTER_ID} .ytpt-search-wrap:focus-within{border-color:#3ea6ff;box-shadow:0 0 0 1px #3ea6ff}
#${FILTER_ID} .ytpt-search-wrap svg{color:#606060;margin-right:8px}
html[dark] #${FILTER_ID} .ytpt-search-wrap svg{color:#aaa}
#${FILTER_ID} input[type="search"]{flex:1;min-width:0;height:100%;border:0;background:transparent;color:inherit;font:inherit;outline:none}
#${FILTER_ID} input[type="search"]:focus-visible{outline:none}
#${FILTER_ID} .ytpt-chips{display:flex;flex-wrap:wrap;gap:6px}
#${FILTER_ID} .ytpt-chip{min-height:32px;padding:0 12px;border:0;border-radius:8px;background:rgba(0,0,0,.05);color:#0f0f0f;font:500 13px/1 Roboto,Arial,sans-serif;cursor:pointer;transition:background .15s,color .15s}
#${FILTER_ID} .ytpt-chip:hover{background:rgba(0,0,0,.1)}
html[dark] #${FILTER_ID} .ytpt-chip{background:rgba(255,255,255,.1);color:#f1f1f1}
html[dark] #${FILTER_ID} .ytpt-chip:hover{background:rgba(255,255,255,.18)}
#${FILTER_ID} .ytpt-chip[aria-pressed="true"]{background:#0f0f0f;color:#fff}
html[dark] #${FILTER_ID} .ytpt-chip[aria-pressed="true"]{background:#f1f1f1;color:#0f0f0f}
#${FILTER_ID} .ytpt-counter{font-size:12px;font-variant-numeric:tabular-nums;color:#606060;margin-left:auto;padding:0 4px}
html[dark] #${FILTER_ID} .ytpt-counter{color:#aaa}
#${FILTER_ID} .ytpt-fbtn{min-height:32px;padding:0 12px;border:0;border-radius:8px;background:rgba(0,0,0,.06);color:inherit;font:500 12px/1 Roboto,Arial,sans-serif;cursor:pointer;transition:background .15s}
#${FILTER_ID} .ytpt-fbtn:hover{background:rgba(0,0,0,.12)}
html[dark] #${FILTER_ID} .ytpt-fbtn{background:rgba(255,255,255,.12)}
html[dark] #${FILTER_ID} .ytpt-fbtn:hover{background:rgba(255,255,255,.2)}
#${FILTER_ID} .ytpt-fbtn:disabled,#${DIALOG_ID} button:disabled,#${TOAST_ID} button:disabled{opacity:.45;cursor:not-allowed}
#${EMPTY_ID}{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:12px;padding:24px 16px;margin:8px 24px;border:0;border-radius:12px;background:rgba(0,0,0,.04);color:#606060;font:400 13px/1.4 Roboto,Arial,sans-serif}
html[dark] #${EMPTY_ID}{background:rgba(255,255,255,.05);color:#aaa}
[${HIDDEN_ATTR}]{display:none!important}
#${BACKDROP_ID}{position:fixed;inset:0;z-index:2147483646;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.7);padding:16px;box-sizing:border-box}
#${DIALOG_ID},#${DIALOG_ID} *{box-sizing:border-box}
#${DIALOG_ID}{display:flex;flex-direction:column;width:100%;max-width:min(520px,calc(100vw - 32px));height:min(76vh,620px);height:min(76dvh,620px);max-height:calc(100vh - 32px);overflow:hidden;border-radius:16px;background:#fff;color:#0f0f0f;box-shadow:0 20px 48px rgba(0,0,0,.45);font:400 13px/1.45 Roboto,Arial,sans-serif}
html[dark] #${DIALOG_ID}{background:#212121;color:#f1f1f1;border:1px solid rgba(255,255,255,.08)}
#${DIALOG_ID} .ytpt-dhead{flex:0 0 auto;position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:10px;padding:14px 16px 14px 20px;background:#fff;border-bottom:1px solid rgba(0,0,0,.08)}
html[dark] #${DIALOG_ID} .ytpt-dhead{background:#212121;border-bottom-color:rgba(255,255,255,.1)}
#${DIALOG_ID} .ytpt-dhead h2{flex:1;margin:0;font-size:16px;font-weight:600}
#${DIALOG_ID} .ytpt-close{width:36px;height:36px;border:0;border-radius:50%;background:transparent;color:inherit;font-size:22px;line-height:1;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;transition:background .15s}
#${DIALOG_ID} .ytpt-close:hover{background:rgba(0,0,0,.06)}
html[dark] #${DIALOG_ID} .ytpt-close:hover{background:rgba(255,255,255,.1)}
#${DIALOG_ID} .ytpt-tabs{flex:0 0 auto;display:flex;background:#fff;border-bottom:1px solid rgba(0,0,0,.08);padding:0 16px;gap:4px}
html[dark] #${DIALOG_ID} .ytpt-tabs{background:#212121;border-bottom-color:rgba(255,255,255,.1)}
#${DIALOG_ID} .ytpt-tab{padding:11px 16px;border:0;border-bottom:2px solid transparent;background:transparent;color:#606060;font:500 13px/1 Roboto,Arial,sans-serif;cursor:pointer;transition:color .15s,border-color .15s}
#${DIALOG_ID} .ytpt-tab:hover{color:#0f0f0f}
html[dark] #${DIALOG_ID} .ytpt-tab{color:#aaa}
html[dark] #${DIALOG_ID} .ytpt-tab:hover{color:#f1f1f1}
#${DIALOG_ID} .ytpt-tab[aria-selected="true"]{color:#0f0f0f;border-bottom-color:#065fd4}
html[dark] #${DIALOG_ID} .ytpt-tab[aria-selected="true"]{color:#f1f1f1;border-bottom-color:#3ea6ff}
#${DIALOG_ID} .ytpt-body{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:16px 20px 20px;display:flex;flex-direction:column;gap:12px}
#${DIALOG_ID} .ytpt-card{padding:14px 16px;border:0;border-radius:12px;background:rgba(0,0,0,.035);display:flex;flex-direction:column;gap:10px}
html[dark] #${DIALOG_ID} .ytpt-card{background:rgba(255,255,255,.05)}
#${DIALOG_ID} .ytpt-card h3{margin:0;font-size:14px;font-weight:600}
#${DIALOG_ID} .ytpt-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
#${DIALOG_ID} label{font-size:12px;font-weight:500;color:#606060}
html[dark] #${DIALOG_ID} label{color:#aaa}
#${DIALOG_ID} select,#${DIALOG_ID} input[type="text"],#${DIALOG_ID} input[type="number"],#${DIALOG_ID} textarea{width:100%;min-height:36px;padding:7px 12px;border:1px solid rgba(0,0,0,.15);border-radius:8px;background:#fff;color:inherit;font:inherit;transition:border-color .15s}
html[dark] #${DIALOG_ID} select,html[dark] #${DIALOG_ID} input[type="text"],html[dark] #${DIALOG_ID} input[type="number"],html[dark] #${DIALOG_ID} textarea{border-color:rgba(255,255,255,.16);background:#121212}
#${DIALOG_ID} textarea{min-height:96px;font:12px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace;resize:vertical}
#${DIALOG_ID} .ytpt-btn{min-height:36px;padding:0 16px;border:0;border-radius:18px;background:rgba(0,0,0,.07);color:inherit;font:500 13px/1 Roboto,Arial,sans-serif;cursor:pointer;transition:background .15s}
#${DIALOG_ID} .ytpt-btn:hover{background:rgba(0,0,0,.12)}
html[dark] #${DIALOG_ID} .ytpt-btn{background:rgba(255,255,255,.12)}
html[dark] #${DIALOG_ID} .ytpt-btn:hover{background:rgba(255,255,255,.2)}
#${DIALOG_ID} .ytpt-btn.primary{background:#065fd4;color:#fff}
#${DIALOG_ID} .ytpt-btn.primary:hover{background:#0550b5}
html[dark] #${DIALOG_ID} .ytpt-btn.primary{background:#3ea6ff;color:#0f0f0f}
html[dark] #${DIALOG_ID} .ytpt-btn.primary:hover{background:#65b8ff}
#${DIALOG_ID} .ytpt-btn.danger{background:#c00;color:#fff}
#${DIALOG_ID} .ytpt-btn.danger:hover{background:#a30000}
html[dark] #${DIALOG_ID} .ytpt-btn.danger{background:#ff4e45;color:#0f0f0f}
html[dark] #${DIALOG_ID} .ytpt-btn.danger:hover{background:#ff6f68}
#${DIALOG_ID} .ytpt-note{margin:0;font-size:12px;color:#606060}
html[dark] #${DIALOG_ID} .ytpt-note{color:#aaa}
#${DIALOG_ID} .ytpt-warn{display:flex;align-items:flex-start;gap:8px;padding:10px 12px;border-radius:10px;background:rgba(217,119,6,.14);color:#92400e;font-size:12px;line-height:1.45}
html[dark] #${DIALOG_ID} .ytpt-warn{background:rgba(251,191,36,.14);color:#fde68a}
#${DIALOG_ID} .ytpt-confirm-wrap{min-height:220px;display:flex;flex-direction:column;justify-content:center}
#${DIALOG_ID} .ytpt-confirm{padding:20px;border:1px solid rgba(204,0,0,.28);border-radius:14px;background:rgba(204,0,0,.05);display:flex;flex-direction:column;gap:14px}
html[dark] #${DIALOG_ID} .ytpt-confirm{border-color:rgba(255,78,69,.32);background:rgba(255,78,69,.09)}
#${DIALOG_ID} .ytpt-confirm.info{border-color:rgba(6,95,212,.3);background:rgba(6,95,212,.06)}
html[dark] #${DIALOG_ID} .ytpt-confirm.info{border-color:rgba(62,166,255,.35);background:rgba(62,166,255,.1)}
#${DIALOG_ID} .ytpt-confirm-head{display:flex;align-items:center;gap:10px}
#${DIALOG_ID} .ytpt-confirm-ico{width:32px;height:32px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;flex:0 0 32px;background:rgba(204,0,0,.12);color:#c00}
html[dark] #${DIALOG_ID} .ytpt-confirm-ico{background:rgba(255,78,69,.18);color:#ff6f68}
#${DIALOG_ID} .ytpt-confirm.info .ytpt-confirm-ico{background:rgba(6,95,212,.12);color:#065fd4}
html[dark] #${DIALOG_ID} .ytpt-confirm.info .ytpt-confirm-ico{background:rgba(62,166,255,.18);color:#3ea6ff}
#${DIALOG_ID} .ytpt-confirm-title{font-size:15px;font-weight:600;color:inherit}
#${DIALOG_ID} .ytpt-confirm-msg{margin:0;font-size:13px;line-height:1.5;color:inherit}
#${DIALOG_ID} .ytpt-confirm-actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;padding-top:2px}
#${TOAST_ID}{position:fixed;right:24px;bottom:24px;left:auto;z-index:2147483647;max-width:calc(100vw - 32px);min-width:280px;padding:14px 16px;border-radius:14px;background:#fff;color:#0f0f0f;box-shadow:0 12px 32px rgba(0,0,0,.22);border:1px solid rgba(0,0,0,.08);font:400 13px/1.4 Roboto,Arial,sans-serif;font-variant-numeric:tabular-nums;display:flex;flex-direction:column;gap:10px;box-sizing:border-box}
html[dark] #${TOAST_ID}{background:#282828;color:#f1f1f1;box-shadow:0 12px 32px rgba(0,0,0,.55);border-color:rgba(255,255,255,.1)}
#${TOAST_ID} .ytpt-trow{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
#${TOAST_ID} .ytpt-spin{width:14px;height:14px;border:2px solid rgba(128,128,128,.3);border-top-color:#065fd4;border-radius:50%;animation:ytpt-rot .8s linear infinite}
html[dark] #${TOAST_ID} .ytpt-spin{border-top-color:#3ea6ff}
#${TOAST_ID} .ytpt-bar{width:100%;height:4px;border-radius:999px;background:rgba(0,0,0,.1);overflow:hidden}
html[dark] #${TOAST_ID} .ytpt-bar{background:rgba(255,255,255,.14)}
#${TOAST_ID} .ytpt-bar > span{display:block;height:100%;border-radius:999px;background:#065fd4;transition:width .18s ease}
html[dark] #${TOAST_ID} .ytpt-bar > span{background:#3ea6ff}
#${TOAST_ID} button{min-height:32px;padding:0 14px;border:0;border-radius:16px;background:rgba(0,0,0,.07);color:inherit;font:500 12px/1 Roboto,Arial,sans-serif;cursor:pointer;transition:background .15s}
#${TOAST_ID} button:hover{background:rgba(0,0,0,.13)}
html[dark] #${TOAST_ID} button{background:rgba(255,255,255,.12)}
html[dark] #${TOAST_ID} button:hover{background:rgba(255,255,255,.22)}
@keyframes ytpt-rot{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){#${TOAST_ID} .ytpt-spin{animation:none;display:none}#${TOAST_ID} .ytpt-bar > span,#${BTN_ID},#${FILTER_ID} .ytpt-chip,#${DIALOG_ID} .ytpt-btn{transition:none}}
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
  const ICON_CLOCK = 'M12 6v6l4 2m6-2a10 10 0 1 1-20 0 10 10 0 0 1 20 0z';
  const ICON_SEARCH = 'M21 21l-4.35-4.35M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z';
  const ICON_ALERT = 'M12 9v4m0 4h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z';

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
    document.head.append(style);
  }

  // ---------- Floating Toast ----------

  function clearToast() {
    document.getElementById(TOAST_ID)?.remove();
  }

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
    head.className = 'ytpt-trow';
    if (spinner) {
      const spin = document.createElement('span');
      spin.className = 'ytpt-spin';
      spin.setAttribute('aria-hidden', 'true');
      head.append(spin);
    }
    const msg = document.createElement('span');
    msg.textContent = text;
    head.append(msg);
    toast.append(head);

    if (typeof progress === 'number') {
      const bar = document.createElement('div');
      bar.className = 'ytpt-bar';
      const fill = document.createElement('span');
      fill.style.width = `${Math.max(0, Math.min(100, progress))}%`;
      bar.append(fill);
      toast.append(bar);
    }

    if (actions.length) {
      const row = document.createElement('div');
      row.className = 'ytpt-trow';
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
    for (const btn of document.querySelectorAll(`#${DIALOG_ID} button, #${FILTER_ID} .ytpt-fbtn, #${DURATION_ID} button`)) {
      if (btn.classList.contains('ytpt-close') || btn.classList.contains('ytpt-tab')) continue;
      if (busy) {
        if (!btn.disabled) {
          btn.dataset.ytptBusyDisabled = '1';
          btn.disabled = true;
        }
      } else if (btn.dataset.ytptBusyDisabled === '1') {
        delete btn.dataset.ytptBusyDisabled;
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

  // ---------- Auto-scroll loader ----------

  async function autoScrollPlaylist(task) {
    let lastCount = getRows().length;
    let stableRounds = 0;
    const updateToast = () => {
      const count = getRows().length;
      showToast({
        text: `Loading items... (${count} loaded)`,
        spinner: true,
        actions: [
          { label: 'Finish Now', onClick: () => { task.finishNow = true; } },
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

  // ---------- Removal Engine ----------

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
        text: 'This playlist cannot be modified.',
        actions: [{ label: 'Close', onClick: clearToast }],
      });
      return;
    }
    if (!targets.length) {
      showToast({
        text: 'No matching videos to remove.',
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
          text: `Removing ${i + 1} / ${total} (Skipped: ${skipped})`,
          progress: Math.round(((i + 1) / total) * 100),
          actions: [{ label: 'Stop', onClick: () => { task.stopped = true; } }],
        });
        if (!item.row.isConnected) {
          skipped++;
          continue;
        }
        const res = await removeSingleItem(item, listId, requireSetVideoId);
        if (res.ok) {
          removed++;
        } else if (res.readOnly) {
          readOnly = true;
          break;
        } else {
          skipped++;
        }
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
        text: 'Remove action is not available on this playlist (read-only).',
        actions: [{ label: 'Close', onClick: clearToast }],
      });
      return;
    }
    showToast({
      text: `Done: ${removed} removed, ${skipped} skipped`,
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
    if (!q) return false;
    if (item.status !== 'available') return false;
    const t = item.title.toLowerCase();
    const c = item.channel.toLowerCase();
    if (target === 'title') return t.includes(q);
    if (target === 'channel') return c.includes(q);
    return t.includes(q) || c.includes(q);
  }

  // ---------- Export & Auto-Resolve ----------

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
      const lines = items
        .filter((i) => i.videoId)
        .map((i) => `https://www.youtube.com/watch?v=${i.videoId}`);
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
      `- Scope: ${scope}`,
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

    const unavailSections = [
      ['Deleted', groups.deleted],
      ['Private', groups.private],
      ['Other Unavailable', groups['other-unavailable']],
    ];
    for (const [heading, list] of unavailSections) {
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
        text: 'No items match the selected export scope.',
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
          text: `Resolving titles ${done} / ${total} (Found: ${foundCount})`,
          progress: Math.round((done / total) * 100),
          actions: [
            { label: 'Finish Now', onClick: () => { task.finishNow = true; } },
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
      ? `Ready: ${items.length} items (${foundCount} titles resolved)`
      : `Ready: ${items.length} items`;

    const showReadyToast = (note = '') => {
      showToast({
        text: note ? `${summary} - ${note}` : summary,
        actions: [
          { label: 'Download', onClick: () => downloadText(filename, content, mime) },
          {
            label: 'Copy to Clipboard',
            onClick: async () => {
              try {
                const ok = await copyText(content);
                showReadyToast(ok ? 'Copied' : 'Clipboard failed; use Download');
              } catch {
                showReadyToast('Clipboard failed; use Download');
              }
            },
          },
          { label: 'Close', onClick: clearToast },
        ],
      });
    };
    showReadyToast();
  }

  // ---------- Import ----------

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
        text: 'Import is not supported on this playlist.',
        actions: [{ label: 'Close', onClick: clearToast }],
      });
      return;
    }
    if (!ids.length) {
      showToast({
        text: 'No valid video IDs to import.',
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
          text: `Importing ${i + 1} / ${queue.length} (Added: ${added}, Failed: ${failed.length})`,
          progress: Math.round(((i + 1) / queue.length) * 100),
          actions: [{ label: 'Stop', onClick: () => { task.stopped = true; } }],
        });
        const res = await editPlaylist(listId, [{ action: 'ACTION_ADD_VIDEO', addedVideoId: videoId }]);
        if (res.ok) {
          added++;
        } else if (res.authError) {
          authBlocked = true;
          break;
        } else {
          failed.push(videoId);
        }
        if (!task.stopped && !task.cancelled && i + 1 < queue.length) await sleep(IMPORT_DELAY_MS);
      }
      cancelled = task.cancelled;
    } finally {
      endTask(task);
    }

    if (cancelled || !onPlaylistPage()) return;

    if (authBlocked) {
      showToast({
        text: 'Import failed: playlist is read-only or you are not signed in.',
        actions: [{ label: 'Close', onClick: clearToast }],
      });
      return;
    }

    const note = partialDedupe ? ' (deduped against loaded items only)' : '';
    const actions = [];
    if (failed.length) {
      actions.push({
        label: 'Copy Failed IDs',
        onClick: async () => {
          try {
            await copyText(failed.join('\n'));
          } catch {
            // ignore clipboard failure
          }
        },
      });
    }
    actions.push({ label: 'Reload Page', onClick: () => location.reload() });
    actions.push({ label: 'Close', onClick: clearToast });

    showToast({
      text: `Done: ${added} added, ${skipped} skipped, ${failed.length} failed${note}`,
      actions,
    });
  }

  // ---------- F5: Search & Filter ----------

  function applyFilter() {
    if (!get('showFilterBar')) {
      for (const row of getRows()) row.removeAttribute(HIDDEN_ATTR);
      document.getElementById(EMPTY_ID)?.remove();
      updateDurationBadge();
      return;
    }
    const items = getAllItems();
    const q = filterState.query.trim().toLowerCase();
    const active = isFilterActive();
    let visible = 0;
    let totalVisiblePool = 0;

    for (const it of items) {
      if (isHiddenByMembers(it.row)) continue;
      totalVisiblePool++;
      let match = true;
      if (filterState.chip === 'available') match = it.status === 'available';
      else if (filterState.chip === 'unwatched') match = it.status === 'available' && it.watchedPct < get('watchedThreshold');
      else if (filterState.chip === 'watched') match = it.status === 'available' && it.watchedPct >= get('watchedThreshold');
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
    if (bar) {
      const counter = bar.querySelector('.ytpt-counter');
      if (counter) counter.textContent = `Showing ${visible} / ${totalVisiblePool}`;
      const exportBtn = bar.querySelector('[data-act="export-filtered"]');
      const removeBtn = bar.querySelector('[data-act="remove-filtered"]');
      const resetBtn = bar.querySelector('[data-act="reset-filter"]');
      if (exportBtn) exportBtn.style.display = active ? '' : 'none';
      if (removeBtn) removeBtn.style.display = active ? '' : 'none';
      if (resetBtn) resetBtn.style.display = active ? '' : 'none';
    }

    let empty = document.getElementById(EMPTY_ID);
    if (active && totalVisiblePool > 0 && visible === 0) {
      if (!empty && bar) {
        empty = document.createElement('div');
        empty.id = EMPTY_ID;
        const msg = document.createElement('span');
        msg.textContent = 'No videos match the current filter';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ytpt-fbtn';
        btn.textContent = 'Reset';
        btn.addEventListener('click', resetFilter);
        empty.append(msg, btn);
        bar.after(empty);
      }
    } else if (empty) {
      empty.remove();
    }

    updateDurationBadge();
  }

  function resetFilter() {
    filterState.query = '';
    filterState.chip = 'all';
    filterState.target = 'both';
    const bar = document.getElementById(FILTER_ID);
    if (bar) {
      const input = bar.querySelector('input[type="search"]');
      if (input) input.value = '';
      for (const chip of bar.querySelectorAll('.ytpt-chip')) {
        chip.setAttribute('aria-pressed', String(chip.dataset.chip === 'all'));
      }
    }
    applyFilter();
  }

  function mountFilterBar() {
    const existing = document.getElementById(FILTER_ID);
    if (!get('showFilterBar')) {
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
      const inp = existing.querySelector('#ytpt-filter-input');
      if (inp && document.activeElement !== inp && inp.value !== filterState.query) inp.value = filterState.query;
      for (const c of existing.querySelectorAll('.ytpt-chip')) {
        c.setAttribute('aria-pressed', String(c.dataset.chip === filterState.chip));
      }
      applyFilter();
      return;
    }

    ensureStyle();
    const bar = document.createElement('div');
    bar.id = FILTER_ID;
    bar.style.flexDirection = 'column';
    bar.style.alignItems = 'stretch';

    const topRow = document.createElement('div');
    topRow.style.cssText = 'display:flex;align-items:center;gap:6px;flex-wrap:wrap';
    const searchLabel = document.createElement('label');
    searchLabel.className = 'ytpt-sr';
    searchLabel.setAttribute('for', 'ytpt-filter-input');
    searchLabel.textContent = 'Filter playlist';
    const searchWrap = document.createElement('div');
    searchWrap.className = 'ytpt-search-wrap';
    const input = document.createElement('input');
    input.id = 'ytpt-filter-input';
    input.type = 'search';
    input.placeholder = 'Search title or channel...';
    input.value = filterState.query;
    const runSearch = () => {
      filterState.query = input.value;
      filterState.target = 'both';
      applyFilter();
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        runSearch();
      }
    });
    searchWrap.append(makeSvgIcon(ICON_SEARCH, 15), input);

    const searchBtn = document.createElement('button');
    searchBtn.type = 'button';
    searchBtn.className = 'ytpt-fbtn';
    searchBtn.dataset.act = 'search-filter';
    searchBtn.textContent = 'Search';
    searchBtn.addEventListener('click', runSearch);

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'ytpt-fbtn';
    resetBtn.dataset.act = 'reset-filter';
    resetBtn.textContent = 'Reset';
    resetBtn.addEventListener('click', resetFilter);

    const counter = document.createElement('span');
    counter.className = 'ytpt-counter';

    topRow.append(searchLabel, searchWrap, searchBtn, resetBtn, counter);

    const chips = document.createElement('div');
    chips.className = 'ytpt-chips';
    for (const [id, label] of [
      ['all', 'All'],
      ['available', 'Available'],
      ['unavailable', 'Unavailable'],
      ['watched', 'Watched'],
      ['unwatched', 'Unwatched'],
    ]) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'ytpt-chip';
      chip.dataset.chip = id;
      chip.textContent = label;
      chip.setAttribute('aria-pressed', String(filterState.chip === id));
      chip.addEventListener('click', () => {
        filterState.chip = id;
        for (const c of chips.querySelectorAll('.ytpt-chip')) {
          c.setAttribute('aria-pressed', String(c.dataset.chip === id));
        }
        applyFilter();
      });
      chips.append(chip);
    }

    bar.append(topRow, chips);
    listRoot.before(bar);
    applyFilter();
  }

  // ---------- F6: Total Duration Calculator ----------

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
    if (!onPlaylistPage() || !get('showDuration')) {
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

    badge.textContent = '';
    const top = document.createElement('div');
    top.className = 'ytpt-dur-top';
    const main = document.createElement('span');
    main.className = 'ytpt-dur-total';
    const s = shownSum.totalSec;
    const totalLabel = document.createElement('span');
    totalLabel.textContent = active
      ? `Filtered: ${formatDuration(s)} (of ${formatDuration(totalSum.totalSec)})`
      : formatDuration(s);
    main.append(makeSvgIcon(ICON_CLOCK, 15), totalLabel);

    const meta = document.createElement('span');
    meta.className = 'ytpt-dur-meta';
    meta.textContent =
      totalCount && all.length < totalCount
        ? `(${all.length}/${totalCount} loaded)`
        : `(${shownSum.timedCount}/${shownSum.count} timed)`;
    top.append(main, meta);

    if (totalCount && all.length < totalCount) {
      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.textContent = 'Load all';
      loadBtn.disabled = !!activeTask;
      loadBtn.addEventListener('click', async () => {
        const task = beginTask('load');
        if (!task) return;
        await autoScrollPlaylist(task);
        endTask(task);
        clearToast();
      });
      top.append(loadBtn);
    }

    badge.append(top);
  }

  function mountHeaderButton() {
    const anchor = findHeaderAnchor();
    if (!anchor) return;
    ensureStyle();
    const existing = document.getElementById(BTN_ID);
    const badge = document.getElementById(DURATION_ID);
    if (existing) {
      const label = pageTitleLabel();
      if (existing.lastChild && existing.lastChild.nodeType === 3) {
        if (existing.lastChild.textContent !== label) existing.lastChild.textContent = label;
      } else {
        existing.textContent = '';
        existing.append(makeSvgIcon(ICON_TOOLS, 16), document.createTextNode(label));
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
    btn.append(makeSvgIcon(ICON_TOOLS, 16), document.createTextNode(pageTitleLabel()));
    btn.addEventListener('click', () => openDialog('cleanup'));
    if (badge && badge.parentElement === anchor) anchor.insertBefore(btn, badge);
    else anchor.append(btn);
  }

  // ---------- Dialog ----------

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

  function closeDialog() {
    document.removeEventListener('keydown', onDialogKey, true);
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
      e.stopPropagation();
      closeDialog();
      return;
    }
    if (e.key !== 'Tab') return;
    const dlg = document.getElementById(DIALOG_ID);
    if (!dlg) return;
    const items = [...dlg.querySelectorAll('button:not([hidden]):not(:disabled), input:not([hidden]):not(:disabled), select:not([hidden]):not(:disabled), textarea:not([hidden]):not(:disabled)')].filter((el) => !el.closest('[hidden]'));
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

  function openDialog(initialTab = 'cleanup', pendingConfirm = null) {
    if (document.getElementById(BACKDROP_ID)) closeDialog();
    lastTrigger = document.activeElement;
    ensureStyle();

    let activeTab = initialTab;
    let confirmState = pendingConfirm;
    let kwQuery = '';
    let kwTarget = 'both';
    let dupKeep = 'first';
    let importText = '';

    const backdrop = document.createElement('div');
    backdrop.id = BACKDROP_ID;
    backdrop.addEventListener('mousedown', (e) => {
      if (e.target === backdrop) closeDialog();
    });

    const dialog = document.createElement('div');
    dialog.id = DIALOG_ID;
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', pageTitleLabel());

    const head = document.createElement('div');
    head.className = 'ytpt-dhead';
    const title = document.createElement('h2');
    title.textContent = pageTitleLabel();
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ytpt-close';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.textContent = '\u00d7';
    closeBtn.addEventListener('click', closeDialog);
    head.append(title, closeBtn);

    const tablist = document.createElement('div');
    tablist.className = 'ytpt-tabs';
    tablist.setAttribute('role', 'tablist');
    const tabDefs = [
      ['cleanup', 'Cleanup'],
      ['export', 'Export'],
      ['import', 'Import'],
    ];
    const tabBtns = [];
    for (const [id, label] of tabDefs) {
      const t = document.createElement('button');
      t.type = 'button';
      t.className = 'ytpt-tab';
      t.setAttribute('role', 'tab');
      t.dataset.tab = id;
      t.textContent = label;
      t.addEventListener('click', () => {
        activeTab = id;
        confirmState = null;
        renderBody();
      });
      t.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const idx = tabDefs.findIndex(([tid]) => tid === activeTab);
        const next = (idx + (e.key === 'ArrowRight' ? 1 : -1) + tabDefs.length) % tabDefs.length;
        activeTab = tabDefs[next][0];
        confirmState = null;
        renderBody();
        tabBtns[next].focus();
      });
      tabBtns.push(t);
      tablist.append(t);
    }

    const body = document.createElement('div');
    body.className = 'ytpt-body';
    dialog.append(head, tablist, body);
    backdrop.append(dialog);
    document.body.append(backdrop);
    lockPageScroll();
    document.addEventListener('keydown', onDialogKey, true);

    function loadedNote(items) {
      const total = getTotalPlaylistCount();
      return total && items.length < total ? ` (of ${items.length} loaded items)` : '';
    }

    function renderConfirmBox() {
      if (!confirmState) return null;
      const isInfo = confirmState.tone === 'info';
      const box = document.createElement('div');
      box.className = `ytpt-confirm${isInfo ? ' info' : ''}`;
      const head = document.createElement('div');
      head.className = 'ytpt-confirm-head';
      const ico = document.createElement('span');
      ico.className = 'ytpt-confirm-ico';
      ico.append(makeSvgIcon(isInfo ? ICON_TOOLS : ICON_ALERT, 16));
      const h = document.createElement('strong');
      h.className = 'ytpt-confirm-title';
      h.textContent = confirmState.title;
      head.append(ico, h);
      const p = document.createElement('p');
      p.className = 'ytpt-confirm-msg';
      p.textContent = confirmState.summary;
      box.append(head, p);
      if (confirmState.warning) {
        const w = document.createElement('div');
        w.className = 'ytpt-warn';
        w.append(makeSvgIcon(ICON_ALERT, 15), document.createTextNode(confirmState.warning));
        box.append(w);
      }
      const row = document.createElement('div');
      row.className = 'ytpt-confirm-actions';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ytpt-btn';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.addEventListener('click', () => {
        confirmState = null;
        renderBody();
      });
      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.className = `ytpt-btn ${isInfo ? 'primary' : 'danger'}`;
      okBtn.textContent = confirmState.confirmLabel || 'Confirm';
      okBtn.addEventListener('click', () => {
        const fn = confirmState.onConfirm;
        confirmState = null;
        closeDialog();
        fn();
      });
      row.append(cancelBtn, okBtn);
      box.append(row);
      return box;
    }

    function renderBody() {
      for (const btn of tabBtns) {
        const sel = btn.dataset.tab === activeTab;
        btn.setAttribute('aria-selected', String(sel));
        btn.tabIndex = sel ? 0 : -1;
      }
      body.textContent = '';
      const confirmBox = renderConfirmBox();
      if (confirmBox) {
        const wrap = document.createElement('div');
        wrap.className = 'ytpt-confirm-wrap';
        wrap.append(confirmBox);
        body.append(wrap);
        body.scrollTop = 0;
        setBusy(!!activeTask);
        confirmBox.querySelector('button')?.focus();
        return;
      }

      if (activeTab === 'cleanup') renderCleanupTab();
      else if (activeTab === 'export') renderExportTab();
      else renderImportTab();
      setBusy(!!activeTask);
    }

    function renderCleanupTab() {
      const items = getAllItems();
      const total = computeDurationSummary(items);
      const summary = document.createElement('p');
      summary.className = 'ytpt-note';
      summary.textContent = `Loaded: ${items.length} videos · Total duration: ${formatDuration(total.totalSec)}`;
      body.append(summary);

      // F1a Clear Playlist
      const clearCard = document.createElement('div');
      clearCard.className = 'ytpt-card';
      const clearH = document.createElement('h3');
      clearH.textContent = 'Clear Playlist';
      const clearLbl = document.createElement('label');
      clearLbl.setAttribute('for', 'ytpt-clear-mode');
      clearLbl.textContent = 'Clear mode';
      const clearSel = document.createElement('select');
      clearSel.id = 'ytpt-clear-mode';
      for (const [val, label] of CLEAR_MODES) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = label;
        if (val === get('clearMode')) opt.selected = true;
        clearSel.append(opt);
      }
      clearSel.addEventListener('change', () => put('clearMode', clearSel.value));
      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'ytpt-btn danger';
      clearBtn.textContent = 'Clear Playlist';
      clearBtn.addEventListener('click', () => {
        const mode = clearSel.value;
        const current = getAllItems();
        const { targets, skipped } = selectClearTargets(current, mode);
        const includesUnavail = mode !== 'skip-unavailable';
        const warning =
          includesUnavail && hasUnavailableHiddenBanner()
            ? 'Unavailable videos are currently hidden. Enable "Show unavailable videos" first to remove them.'
            : '';
        confirmState = {
          title: 'Clear Playlist',
          summary: `Mode: ${mode}. Remove ${targets.length} video(s), skip ${skipped}${loadedNote(current)}.`,
          warning,
          confirmLabel: 'Clear Playlist',
          onConfirm: () => runRemoval(targets, skipped),
        };
        renderBody();
      });
      clearCard.append(clearH, clearLbl, clearSel, clearBtn);
      body.append(clearCard);

      // F1b Remove Watched
      const watchCard = document.createElement('div');
      watchCard.className = 'ytpt-card';
      const watchH = document.createElement('h3');
      watchH.textContent = 'Remove Watched';
      const watchLbl = document.createElement('label');
      watchLbl.setAttribute('for', 'ytpt-threshold');
      watchLbl.textContent = 'Watched threshold';
      const sliderRow = document.createElement('div');
      sliderRow.style.cssText = 'display:flex;align-items:center;gap:10px;margin:4px 0 8px';
      const watchIn = document.createElement('input');
      watchIn.id = 'ytpt-threshold';
      watchIn.type = 'range';
      watchIn.min = '10';
      watchIn.max = '100';
      watchIn.step = '5';
      watchIn.style.cssText = 'flex:1;accent-color:var(--yt-spec-call-to-action,#3ea6ff);cursor:pointer';
      watchIn.value = String(get('watchedThreshold'));
      const watchVal = document.createElement('span');
      watchVal.style.cssText = 'min-width:40px;text-align:right;font-size:13px;font-weight:600';
      watchVal.textContent = `${watchIn.value}%`;
      watchIn.addEventListener('input', () => {
        watchVal.textContent = `${watchIn.value}%`;
      });
      watchIn.addEventListener('change', () => {
        const n = Math.min(100, Math.max(10, Math.round(Number(watchIn.value) || 80)));
        watchIn.value = String(n);
        watchVal.textContent = `${n}%`;
        put('watchedThreshold', n);
      });
      sliderRow.append(watchIn, watchVal);
      const watchBtn = document.createElement('button');
      watchBtn.type = 'button';
      watchBtn.className = 'ytpt-btn';
      watchBtn.textContent = 'Remove Watched';
      watchBtn.addEventListener('click', () => {
        const th = Math.min(100, Math.max(10, Math.round(Number(watchIn.value) || 80)));
        put('watchedThreshold', th);
        const current = getAllItems();
        const targets = current.filter((i) => i.status === 'available' && i.watchedPct >= th);
        confirmState = {
          title: 'Remove Watched',
          summary: `Remove ${targets.length} video(s) with watched progress >= ${th}%${loadedNote(current)}.`,
          confirmLabel: 'Remove Watched',
          onConfirm: () => runRemoval(targets, current.length - targets.length),
        };
        renderBody();
      });
      watchCard.append(watchH, watchLbl, sliderRow, watchBtn);
      body.append(watchCard);

      // F1c Remove Duplicates
      const dupCard = document.createElement('div');
      dupCard.className = 'ytpt-card';
      const dupH = document.createElement('h3');
      dupH.textContent = 'Remove Duplicates';
      const dupLbl = document.createElement('label');
      dupLbl.setAttribute('for', 'ytpt-dup-keep');
      dupLbl.textContent = 'Keep copy';
      const dupSel = document.createElement('select');
      dupSel.id = 'ytpt-dup-keep';
      for (const [val, label] of [
        ['first', 'Keep first'],
        ['last', 'Keep last'],
      ]) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = label;
        if (val === dupKeep) opt.selected = true;
        dupSel.append(opt);
      }
      dupSel.addEventListener('change', () => { dupKeep = dupSel.value; });
      const dupBtn = document.createElement('button');
      dupBtn.type = 'button';
      dupBtn.className = 'ytpt-btn';
      dupBtn.textContent = 'Remove Duplicates';
      dupBtn.addEventListener('click', async () => {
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
        const current = getAllItems();
        const targets = selectDuplicateTargets(current, dupKeep);
        if (!targets.length) {
          showToast({
            text: 'No duplicate videos found.',
            actions: [{ label: 'Close', onClick: clearToast }],
          });
          return;
        }
        const nextConfirm = {
          title: 'Remove Duplicates',
          summary: `Found ${targets.length} duplicate copy(s) (${dupKeep === 'last' ? 'Keep last' : 'Keep first'}). Remove them?`,
          confirmLabel: 'Remove Duplicates',
          onConfirm: () => runRemoval(targets, current.length - targets.length, { requireSetVideoId: true }),
        };
        if (!dialog.isConnected) {
          openDialog('cleanup', nextConfirm);
          return;
        }
        confirmState = nextConfirm;
        renderBody();
      });
      dupCard.append(dupH, dupLbl, dupSel, dupBtn);
      body.append(dupCard);

      // F1d Remove by Channel / Keyword
      const kwCard = document.createElement('div');
      kwCard.className = 'ytpt-card';
      const kwH = document.createElement('h3');
      kwH.textContent = 'Remove by Channel / Keyword';
      const kwLbl = document.createElement('label');
      kwLbl.setAttribute('for', 'ytpt-kw-input');
      kwLbl.textContent = 'Keyword';
      const kwIn = document.createElement('input');
      kwIn.id = 'ytpt-kw-input';
      kwIn.type = 'text';
      kwIn.value = kwQuery;
      kwIn.placeholder = 'Enter title or channel keyword...';

      const tgtLbl = document.createElement('label');
      tgtLbl.setAttribute('for', 'ytpt-kw-target');
      tgtLbl.textContent = 'Match target';
      const tgtSel = document.createElement('select');
      tgtSel.id = 'ytpt-kw-target';
      for (const [val, label] of [
        ['both', 'Title & Channel'],
        ['title', 'Title'],
        ['channel', 'Channel'],
      ]) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = label;
        if (val === kwTarget) opt.selected = true;
        tgtSel.append(opt);
      }

      const kwPreview = document.createElement('p');
      kwPreview.className = 'ytpt-note';
      const updateKwPreview = () => {
        const current = getAllItems();
        const matches = current.filter((i) => matchKeywordItem(i, kwQuery, kwTarget));
        if (!kwQuery.trim()) {
          kwPreview.textContent = 'Type a keyword to preview matches.';
          return;
        }
        const sample = matches.slice(0, 3).map((m) => m.title).join(', ');
        kwPreview.textContent = matches.length
          ? `${matches.length} match(es): ${sample}`
          : '0 matches found.';
      };
      updateKwPreview();
      kwIn.addEventListener('input', () => {
        kwQuery = kwIn.value;
        updateKwPreview();
      });
      tgtSel.addEventListener('change', () => {
        kwTarget = tgtSel.value;
        updateKwPreview();
      });

      const kwRow = document.createElement('div');
      kwRow.className = 'ytpt-row';
      const prevBtn = document.createElement('button');
      prevBtn.type = 'button';
      prevBtn.className = 'ytpt-btn';
      prevBtn.textContent = 'Preview in list';
      prevBtn.addEventListener('click', () => {
        if (!get('showFilterBar')) put('showFilterBar', true);
        filterState.query = kwQuery;
        filterState.target = kwTarget;
        filterState.chip = 'all';
        mountFilterBar();
        const bar = document.getElementById(FILTER_ID);
        if (bar) {
          const inp = bar.querySelector('input[type="search"]');
          if (inp) inp.value = kwQuery;
          for (const c of bar.querySelectorAll('.ytpt-chip')) {
            c.setAttribute('aria-pressed', String(c.dataset.chip === 'all'));
          }
        }
        applyFilter();
        closeDialog();
      });

      const remKwBtn = document.createElement('button');
      remKwBtn.type = 'button';
      remKwBtn.className = 'ytpt-btn danger';
      remKwBtn.textContent = 'Remove Matching';
      remKwBtn.addEventListener('click', () => {
        const current = getAllItems();
        const targets = current.filter((i) => matchKeywordItem(i, kwQuery, kwTarget));
        if (!targets.length) {
          showToast({
            text: 'No videos match that keyword.',
            actions: [{ label: 'Close', onClick: clearToast }],
          });
          return;
        }
        confirmState = {
          title: 'Remove Matching',
          summary: `Remove ${targets.length} video(s) matching "${kwQuery.trim()}"${loadedNote(current)}.`,
          confirmLabel: 'Remove Matching',
          onConfirm: () => runRemoval(targets, current.length - targets.length),
        };
        renderBody();
      });
      kwRow.append(prevBtn, remKwBtn);
      kwCard.append(kwH, kwLbl, kwIn, tgtLbl, tgtSel, kwPreview, kwRow);
      body.append(kwCard);

      // UI toggles
      const uiCard = document.createElement('div');
      uiCard.className = 'ytpt-card';
      const uiH = document.createElement('h3');
      uiH.textContent = 'Display Settings';
      const makeToggle = (id, label, key, onChange) => {
        const wrap = document.createElement('label');
        wrap.className = 'ytpt-row';
        wrap.setAttribute('for', id);
        const cb = document.createElement('input');
        cb.id = id;
        cb.type = 'checkbox';
        cb.checked = !!get(key);
        cb.addEventListener('change', () => {
          put(key, cb.checked);
          onChange();
        });
        const span = document.createElement('span');
        span.textContent = label;
        wrap.append(cb, span);
        return wrap;
      };
      uiCard.append(
        uiH,
        makeToggle('ytpt-show-filter', 'Show in-playlist search & filter bar', 'showFilterBar', mountFilterBar),
        makeToggle('ytpt-show-dur', 'Show total duration calculator badge', 'showDuration', updateDurationBadge)
      );
      body.append(uiCard);
    }

    function renderExportTab() {
      const card = document.createElement('div');
      card.className = 'ytpt-card';
      const h = document.createElement('h3');
      h.textContent = 'Export Playlist';

      const scopeLbl = document.createElement('label');
      scopeLbl.setAttribute('for', 'ytpt-export-scope');
      scopeLbl.textContent = 'Scope';
      const scopeSel = document.createElement('select');
      scopeSel.id = 'ytpt-export-scope';
      const storedScope = get('exportScope');
      for (const [val, label] of EXPORT_SCOPES) {
        if (val === 'filtered' && !isFilterActive()) continue;
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = label;
        if (val === storedScope) opt.selected = true;
        scopeSel.append(opt);
      }
      scopeSel.addEventListener('change', () => {
        if (scopeSel.value !== 'filtered') put('exportScope', scopeSel.value);
      });

      const fmtLbl = document.createElement('label');
      fmtLbl.setAttribute('for', 'ytpt-export-fmt');
      fmtLbl.textContent = 'Format';
      const fmtSel = document.createElement('select');
      fmtSel.id = 'ytpt-export-fmt';
      for (const [val, label] of [
        ['md', 'Markdown (.md)'],
        ['txt', 'Plain URLs (.txt)'],
      ]) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = label;
        if (val === get('exportFormat')) opt.selected = true;
        fmtSel.append(opt);
      }
      fmtSel.addEventListener('change', () => put('exportFormat', fmtSel.value));

      const resWrap = document.createElement('label');
      resWrap.className = 'ytpt-row';
      resWrap.setAttribute('for', 'ytpt-resolve-titles');
      const resCb = document.createElement('input');
      resCb.id = 'ytpt-resolve-titles';
      resCb.type = 'checkbox';
      resCb.checked = !!get('resolveTitles');
      resCb.addEventListener('change', () => put('resolveTitles', resCb.checked));
      const resText = document.createElement('span');
      resText.textContent = 'Resolve unavailable titles (Markdown only)';
      resWrap.append(resCb, resText);

      const warnBox = document.createElement('div');
      warnBox.className = 'ytpt-warn';
      const updateWarn = () => {
        const includesUnavail = scopeSel.value !== 'available';
        if (includesUnavail && hasUnavailableHiddenBanner()) {
          warnBox.textContent = 'Unavailable videos are hidden. Enable "Show unavailable videos" first to include them.';
          warnBox.style.display = '';
        } else {
          warnBox.style.display = 'none';
        }
      };
      updateWarn();
      scopeSel.addEventListener('change', updateWarn);

      const expBtn = document.createElement('button');
      expBtn.type = 'button';
      expBtn.className = 'ytpt-btn primary';
      expBtn.textContent = 'Export';
      expBtn.addEventListener('click', () => {
        const sc = scopeSel.value;
        const fm = fmtSel.value;
        const rv = resCb.checked;
        closeDialog();
        runExport(sc, fm, rv);
      });

      card.append(h, scopeLbl, scopeSel, fmtLbl, fmtSel, resWrap, warnBox, expBtn);
      body.append(card);
    }

    function renderImportTab() {
      const card = document.createElement('div');
      card.className = 'ytpt-card';
      const h = document.createElement('h3');
      h.textContent = 'Import Playlist';

      const fileLbl = document.createElement('label');
      fileLbl.setAttribute('for', 'ytpt-import-file');
      fileLbl.textContent = 'Load .md or .txt file';
      const fileIn = document.createElement('input');
      fileIn.id = 'ytpt-import-file';
      fileIn.type = 'file';
      fileIn.accept = '.md,.txt,text/plain,text/markdown';

      const taLbl = document.createElement('label');
      taLbl.setAttribute('for', 'ytpt-import-text');
      taLbl.textContent = 'Or paste URLs / Markdown / video IDs';
      const ta = document.createElement('textarea');
      ta.id = 'ytpt-import-text';
      ta.value = importText;
      ta.placeholder = 'https://www.youtube.com/watch?v=...';

      const skipWrap = document.createElement('label');
      skipWrap.className = 'ytpt-row';
      skipWrap.setAttribute('for', 'ytpt-import-skip');
      const skipCb = document.createElement('input');
      skipCb.id = 'ytpt-import-skip';
      skipCb.type = 'checkbox';
      skipCb.checked = !!get('importSkipExisting');
      skipCb.addEventListener('change', () => {
        put('importSkipExisting', skipCb.checked);
        updatePreview();
      });
      const skipText = document.createElement('span');
      skipText.textContent = 'Skip videos already in playlist';
      skipWrap.append(skipCb, skipText);

      const preview = document.createElement('p');
      preview.className = 'ytpt-note';

      const impBtn = document.createElement('button');
      impBtn.type = 'button';
      impBtn.className = 'ytpt-btn primary';
      impBtn.textContent = 'Import';

      const updatePreview = () => {
        const ids = extractVideoIdsFromText(importText);
        if (!ids.length) {
          preview.textContent = 'No valid video IDs detected yet.';
          impBtn.disabled = true;
          return;
        }
        const existing = new Set(getAllItems().map((i) => i.videoId).filter(Boolean));
        const inList = ids.filter((id) => existing.has(id)).length;
        const toAdd = skipCb.checked ? ids.length - inList : ids.length;
        preview.textContent = `Detected ${ids.length} unique ID(s): ${inList} already loaded in playlist, ${toAdd} to import.`;
        impBtn.disabled = !!activeTask || toAdd === 0;
      };

      fileIn.addEventListener('change', async () => {
        const f = fileIn.files?.[0];
        if (!f) return;
        importText = await f.text();
        ta.value = importText;
        updatePreview();
      });
      ta.addEventListener('input', () => {
        importText = ta.value;
        updatePreview();
      });
      impBtn.addEventListener('click', () => {
        const ids = extractVideoIdsFromText(importText);
        if (!ids.length) return;
        const skip = skipCb.checked;
        confirmState = {
          title: 'Import Playlist',
          summary: `Import up to ${ids.length} video(s) into playlist ${currentListId()}?`,
          confirmLabel: 'Import',
          tone: 'info',
          onConfirm: () => runImport(ids, skip),
        };
        renderBody();
      });

      updatePreview();
      card.append(h, fileLbl, fileIn, taLbl, ta, skipWrap, preview, impBtn);
      body.append(card);
    }

    renderBody();
    if (!confirmState) {
      const firstTab = tabBtns.find((b) => b.dataset.tab === activeTab);
      (firstTab || closeBtn).focus();
    }
  }

  // ---------- Lifecycle & Menu ----------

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
        if (!onPlaylistPage()) return;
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
    if (!onPlaylistPage()) {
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

  document.addEventListener('ytpt-open-playlist-tools', () => {
    if (!onPlaylistPage()) {
      showToast({
        text: 'Open a YouTube playlist page (/playlist?list=...) to use Playlist Tools.',
        actions: [{ label: 'Close', onClick: clearToast }],
      });
      return;
    }
    openDialog('cleanup');
  });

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
  document.addEventListener('ytpt-change', () => { retryTries = 0; syncPage(); });
  syncPage();
})();


// ---------- Liked Videos Tools (/playlist?list=LL) ----------
(() => {
  if (window.self !== window.top) return;

  const STYLE_ID = 'ytlt-style';
  const BTN_ID = 'ytlt-open-btn';
  const DURATION_ID = 'ytlt-duration-badge';
  const FILTER_ID = 'ytlt-filter-bar';
  const EMPTY_ID = 'ytlt-empty-state';
  const BACKDROP_ID = 'ytlt-backdrop';
  const DIALOG_ID = 'ytlt-dialog';
  const TOAST_ID = 'ytlt-toast';
  const HIDDEN_ATTR = 'data-ytlt-hidden';

  const UNLIKE_DELAY_MS = 350;
  const COPY_DELAY_MS = 400;
  const RESOLVE_CONCURRENCY = 3;
  const RESOLVE_TIMEOUT_MS = 22000;
  const SCROLL_STALL_ROUNDS = 4;
  const SCROLL_WAIT_MS = 650;

  const DEFAULTS = {
    clearMode: 'unavailable-only',
    watchedThreshold: 80,
    exportFormat: 'md',
    resolveTitles: false,
    showDuration: true,
    showFilterBar: true,
  };

  const CLEAR_MODES = [
    ['unavailable-only', 'Unlike unavailable only'],
    ['unavailable-deleted', 'Unlike deleted only'],
    ['unavailable-private', 'Unlike private only'],
    ['skip-unavailable', 'Skip unavailable (unlike available)'],
    ['skip-deleted', 'Skip deleted'],
    ['skip-private', 'Skip private'],
    ['none', 'Unlike all'],
  ];

  const get = (key) => {
    const v = GM_getValue(`ytlt.${key}`, DEFAULTS[key]);
    return v === undefined || v === null ? DEFAULTS[key] : v;
  };
  const put = (key, value) => GM_setValue(`ytlt.${key}`, value);

  const onLikedPage = () =>
    location.pathname === '/playlist' && new URLSearchParams(location.search).get('list') === 'LL';

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const cleanText = (s) => (s || '').replace(/\s+/g, ' ').trim();

  const resolvedTitleCache = new Map();
  let activeTask = null;
  let lastTrigger = null;
  let filterState = { query: '', chip: 'all', target: 'both' };
  let pageObserver = null;
  let mountTimer = 0;

  // ---------- Icons (inline SVG) ----------

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const ICON_HEART = 'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z';
  const ICON_CLOCK = 'M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm0 18a8 8 0 1 1 8-8 8 8 0 0 1-8 8zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67z';
  const ICON_SEARCH = 'M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z';
  const ICON_CLOSE = 'M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z';
  const ICON_WARN = 'M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z';

  function makeSvgIcon(pathD, size = 16) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', pathD);
    svg.append(path);
    return svg;
  }

  // ---------- DOM Helpers ----------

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

  function isHiddenByMembers(row) {
    return row.hasAttribute('data-ytc-off') || row.hasAttribute('data-ytmp-hidden') || row.hasAttribute('data-ytqp-member-off');
  }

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

  // ---------- InnerTube API (Unlike & Copy to Playlist) ----------

  function getYtCfg() {
    const win = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    const cfg = win?.ytcfg;
    if (!cfg) return {};
    const read = (k) => (typeof cfg.get === 'function' ? cfg.get(k) : cfg.data_?.[k]);
    return {
      apiKey: read('INNERTUBE_API_KEY') || '',
      context: read('INNERTUBE_CONTEXT') || null,
      clientName: read('INNERTUBE_CLIENT_NAME') || '1',
      clientVersion: read('INNERTUBE_CLIENT_VERSION') || '',
      sessionIndex: read('SESSION_INDEX'),
      pageId: read('DELEGATED_SESSION_ID') || '',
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

  // ---------- Styles ----------

  const CSS = `
#${BTN_ID}{display:inline-flex;align-items:center;justify-content:center;gap:8px;align-self:flex-start;width:auto;min-height:36px;margin-top:10px;padding:0 16px;border:0;border-radius:18px;background:#0f0f0f;color:#fff;font:500 14px/1 Roboto,Arial,sans-serif;cursor:pointer;transition:background .15s}
#${BTN_ID}:hover{background:#272727}
html[dark] #${BTN_ID}{background:#f1f1f1;color:#0f0f0f}
html[dark] #${BTN_ID}:hover{background:#d9d9d9}
#${BTN_ID} svg,#${DURATION_ID} svg,#${FILTER_ID} svg,#${DIALOG_ID} .ytlt-dhead svg{flex:0 0 auto;display:block}
#${BTN_ID}:focus-visible,#${DURATION_ID} button:focus-visible,#${FILTER_ID} button:focus-visible,#${FILTER_ID} input:focus-visible,#${DIALOG_ID} button:focus-visible,#${DIALOG_ID} input:focus-visible,#${DIALOG_ID} select:focus-visible,#${TOAST_ID} button:focus-visible{outline:2px solid #065fd4;outline-offset:2px}
html[dark] #${BTN_ID}:focus-visible,html[dark] #${DURATION_ID} button:focus-visible,html[dark] #${FILTER_ID} button:focus-visible,html[dark] #${FILTER_ID} input:focus-visible,html[dark] #${DIALOG_ID} button:focus-visible,html[dark] #${DIALOG_ID} input:focus-visible,html[dark] #${DIALOG_ID} select:focus-visible,html[dark] #${TOAST_ID} button:focus-visible{outline-color:#3ea6ff}
#${DURATION_ID}{display:flex;flex-direction:column;gap:8px;width:100%;box-sizing:border-box;margin:10px 0 4px;padding:12px 14px;border:0;border-radius:12px;background:rgba(0,0,0,.05);color:#0f0f0f;font:400 13px/1.4 Roboto,Arial,sans-serif;font-variant-numeric:tabular-nums}
html[dark] #${DURATION_ID}{background:rgba(255,255,255,.08);color:#f1f1f1}
#${DURATION_ID} .ytlt-dur-top{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
#${DURATION_ID} .ytlt-dur-total{display:inline-flex;align-items:center;gap:6px;font-size:15px;font-weight:600;letter-spacing:-.01em}
#${DURATION_ID} .ytlt-dur-meta{margin-left:auto;font-size:12px;color:#606060}
html[dark] #${DURATION_ID} .ytlt-dur-meta{color:#aaa}
#${DURATION_ID} button{min-height:28px;padding:0 12px;border:0;border-radius:14px;background:rgba(0,0,0,.08);color:inherit;font:500 12px/1 Roboto,Arial,sans-serif;cursor:pointer;transition:background .15s}
#${DURATION_ID} button:hover{background:rgba(0,0,0,.14)}
html[dark] #${DURATION_ID} button{background:rgba(255,255,255,.14)}
html[dark] #${DURATION_ID} button:hover{background:rgba(255,255,255,.22)}
#${FILTER_ID}{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:0 0 10px;padding:4px 24px 8px;border:0;background:transparent;color:#0f0f0f;font:400 13px/1.4 Roboto,Arial,sans-serif;box-sizing:border-box;max-width:100%}
@media (max-width:600px){#${FILTER_ID}{padding:4px 12px 8px}}
html[dark] #${FILTER_ID}{color:#f1f1f1}
#${FILTER_ID} .ytlt-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
#${FILTER_ID} .ytlt-search-wrap{position:relative;display:flex;align-items:center;flex:1 1 200px;min-width:150px;max-width:280px;height:32px;padding:0 10px;border:1px solid rgba(0,0,0,.18);border-radius:8px;background:#fff;box-sizing:border-box;transition:border-color .15s,background .15s,box-shadow .15s}
html[dark] #${FILTER_ID} .ytlt-search-wrap{border-color:rgba(255,255,255,.16);background:#121212}
#${FILTER_ID} .ytlt-search-wrap:focus-within{border-color:#065fd4;box-shadow:0 0 0 1px #065fd4}
html[dark] #${FILTER_ID} .ytlt-search-wrap:focus-within{border-color:#3ea6ff;box-shadow:0 0 0 1px #3ea6ff}
#${FILTER_ID} .ytlt-search-wrap svg{color:#606060;margin-right:8px}
html[dark] #${FILTER_ID} .ytlt-search-wrap svg{color:#aaa}
#${FILTER_ID} input[type="search"]{flex:1;min-width:0;height:100%;border:0;background:transparent;color:inherit;font:inherit;outline:none}
#${FILTER_ID} input[type="search"]:focus-visible{outline:none}
#${FILTER_ID} .ytlt-chips{display:flex;flex-wrap:wrap;gap:6px}
#${FILTER_ID} .ytlt-chip{min-height:32px;padding:0 12px;border:0;border-radius:8px;background:rgba(0,0,0,.05);color:#0f0f0f;font:500 13px/1 Roboto,Arial,sans-serif;cursor:pointer;transition:background .15s,color .15s}
#${FILTER_ID} .ytlt-chip:hover{background:rgba(0,0,0,.1)}
html[dark] #${FILTER_ID} .ytlt-chip{background:rgba(255,255,255,.1);color:#f1f1f1}
html[dark] #${FILTER_ID} .ytlt-chip:hover{background:rgba(255,255,255,.18)}
#${FILTER_ID} .ytlt-chip[aria-pressed="true"]{background:#0f0f0f;color:#fff}
html[dark] #${FILTER_ID} .ytlt-chip[aria-pressed="true"]{background:#f1f1f1;color:#0f0f0f}
#${FILTER_ID} .ytlt-counter{font-size:12px;font-variant-numeric:tabular-nums;color:#606060;margin-left:auto;padding:0 4px}
html[dark] #${FILTER_ID} .ytlt-counter{color:#aaa}
#${FILTER_ID} .ytlt-fbtn{min-height:32px;padding:0 12px;border:0;border-radius:8px;background:rgba(0,0,0,.06);color:inherit;font:500 12px/1 Roboto,Arial,sans-serif;cursor:pointer;transition:background .15s}
#${FILTER_ID} .ytlt-fbtn:hover{background:rgba(0,0,0,.12)}
html[dark] #${FILTER_ID} .ytlt-fbtn{background:rgba(255,255,255,.12)}
html[dark] #${FILTER_ID} .ytlt-fbtn:hover{background:rgba(255,255,255,.2)}
#${EMPTY_ID}{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:12px;padding:24px 16px;margin:8px 24px;border:0;border-radius:12px;background:rgba(0,0,0,.04);color:#606060;font:400 13px/1.4 Roboto,Arial,sans-serif}
html[dark] #${EMPTY_ID}{background:rgba(255,255,255,.05);color:#aaa}
[${HIDDEN_ATTR}]{display:none!important}
#${BACKDROP_ID}{position:fixed;inset:0;z-index:2147483646;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.7);padding:16px;box-sizing:border-box}
#${DIALOG_ID},#${DIALOG_ID} *{box-sizing:border-box}
#${DIALOG_ID}{display:flex;flex-direction:column;width:100%;max-width:min(520px,calc(100vw - 32px));height:min(76vh,620px);height:min(76dvh,620px);max-height:calc(100vh - 32px);overflow:hidden;border-radius:16px;background:#fff;color:#0f0f0f;box-shadow:0 20px 48px rgba(0,0,0,.45);font:400 13px/1.45 Roboto,Arial,sans-serif}
html[dark] #${DIALOG_ID}{background:#212121;color:#f1f1f1;border:1px solid rgba(255,255,255,.08)}
#${DIALOG_ID} .ytlt-dhead{flex:0 0 auto;position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:10px;padding:14px 16px 14px 20px;background:#fff;border-bottom:1px solid rgba(0,0,0,.08)}
html[dark] #${DIALOG_ID} .ytlt-dhead{background:#212121;border-bottom-color:rgba(255,255,255,.1)}
#${DIALOG_ID} .ytlt-dhead h2{flex:1;margin:0;font-size:16px;font-weight:600}
#${DIALOG_ID} .ytlt-close{width:36px;height:36px;border:0;border-radius:50%;background:transparent;color:inherit;font-size:22px;line-height:1;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;transition:background .15s}
#${DIALOG_ID} .ytlt-close:hover{background:rgba(0,0,0,.06)}
html[dark] #${DIALOG_ID} .ytlt-close:hover{background:rgba(255,255,255,.1)}
#${DIALOG_ID} .ytlt-tabs{flex:0 0 auto;display:flex;background:#fff;border-bottom:1px solid rgba(0,0,0,.08);padding:0 16px;gap:4px}
html[dark] #${DIALOG_ID} .ytlt-tabs{background:#212121;border-bottom-color:rgba(255,255,255,.1)}
#${DIALOG_ID} .ytlt-tab{padding:11px 16px;border:0;border-bottom:2px solid transparent;background:transparent;color:#606060;font:500 13px/1 Roboto,Arial,sans-serif;cursor:pointer;transition:color .15s,border-color .15s}
#${DIALOG_ID} .ytlt-tab:hover{color:#0f0f0f}
html[dark] #${DIALOG_ID} .ytlt-tab{color:#aaa}
html[dark] #${DIALOG_ID} .ytlt-tab:hover{color:#f1f1f1}
#${DIALOG_ID} .ytlt-tab[aria-selected="true"]{color:#0f0f0f;border-bottom-color:#065fd4}
html[dark] #${DIALOG_ID} .ytlt-tab[aria-selected="true"]{color:#f1f1f1;border-bottom-color:#3ea6ff}
#${DIALOG_ID} .ytlt-body{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:16px 20px 20px;display:flex;flex-direction:column;gap:12px}
#${DIALOG_ID} .ytlt-card{padding:14px 16px;border:0;border-radius:12px;background:rgba(0,0,0,.035);display:flex;flex-direction:column;gap:10px}
html[dark] #${DIALOG_ID} .ytlt-card{background:rgba(255,255,255,.05)}
#${DIALOG_ID} .ytlt-card h3{margin:0;font-size:14px;font-weight:600}
#${DIALOG_ID} .ytlt-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
#${DIALOG_ID} label{font-size:12px;color:#606060}
html[dark] #${DIALOG_ID} label{color:#aaa}
#${DIALOG_ID} select,#${DIALOG_ID} input[type="text"],#${DIALOG_ID} input[type="number"]{min-height:34px;padding:6px 10px;border:1px solid rgba(0,0,0,.18);border-radius:8px;background:#fff;color:inherit;font:inherit;transition:border-color .15s}
html[dark] #${DIALOG_ID} select,html[dark] #${DIALOG_ID} input[type="text"],html[dark] #${DIALOG_ID} input[type="number"]{background:#121212;border-color:rgba(255,255,255,.16)}
#${DIALOG_ID} .ytlt-btn{min-height:36px;padding:0 16px;border:0;border-radius:18px;background:rgba(0,0,0,.06);color:inherit;font:500 13px/1 Roboto,Arial,sans-serif;cursor:pointer;transition:background .15s}
#${DIALOG_ID} .ytlt-btn:hover{background:rgba(0,0,0,.12)}
html[dark] #${DIALOG_ID} .ytlt-btn{background:rgba(255,255,255,.1)}
html[dark] #${DIALOG_ID} .ytlt-btn:hover{background:rgba(255,255,255,.18)}
#${DIALOG_ID} .ytlt-btn.primary{background:#0f0f0f;color:#fff}
#${DIALOG_ID} .ytlt-btn.primary:hover{background:#272727}
html[dark] #${DIALOG_ID} .ytlt-btn.primary{background:#f1f1f1;color:#0f0f0f}
html[dark] #${DIALOG_ID} .ytlt-btn.primary:hover{background:#d9d9d9}
#${DIALOG_ID} .ytlt-btn.danger{background:#c00;color:#fff}
#${DIALOG_ID} .ytlt-btn.danger:hover{background:#a30000}
html[dark] #${DIALOG_ID} .ytlt-btn.danger{background:#d93025;color:#fff}
#${DIALOG_ID} .ytlt-note{font-size:12px;color:#606060;margin:0}
html[dark] #${DIALOG_ID} .ytlt-note{color:#aaa}
#${DIALOG_ID} .ytlt-warn{display:flex;align-items:flex-start;gap:8px;padding:10px 12px;border-radius:10px;background:rgba(217,119,6,.14);color:#92400e;font-size:12px;line-height:1.45}
html[dark] #${DIALOG_ID} .ytlt-warn{background:rgba(251,191,36,.14);color:#fde68a}
#${DIALOG_ID} .ytlt-check{display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px;color:inherit}
#${DIALOG_ID} .ytlt-confirm-box{display:flex;flex-direction:column;gap:14px;padding:4px 0}
#${DIALOG_ID} .ytlt-confirm-head{display:flex;align-items:center;gap:10px;color:#c00;font-size:15px;font-weight:600}
html[dark] #${DIALOG_ID} .ytlt-confirm-head{color:#ff6b6b}
#${DIALOG_ID} .ytlt-confirm-list{margin:0;padding:10px 14px 10px 28px;border-radius:10px;background:rgba(0,0,0,.04);font-size:12px;color:#606060;display:flex;flex-direction:column;gap:4px}
html[dark] #${DIALOG_ID} .ytlt-confirm-list{background:rgba(255,255,255,.05);color:#ccc}
#${DIALOG_ID} .ytlt-confirm-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:4px}
#${TOAST_ID}{position:fixed;right:24px;bottom:24px;z-index:2147483647;max-width:min(380px,calc(100vw - 32px));padding:14px 16px;border-radius:12px;background:#212121;color:#f1f1f1;box-shadow:0 12px 32px rgba(0,0,0,.45);border:1px solid rgba(255,255,255,.1);font:400 13px/1.4 Roboto,Arial,sans-serif;display:flex;flex-direction:column;gap:10px}
#${TOAST_ID} .ytlt-tbar{height:4px;border-radius:2px;background:rgba(255,255,255,.16);overflow:hidden}
#${TOAST_ID} .ytlt-tbar > span{display:block;height:100%;background:#3ea6ff;transition:width .2s}
#${TOAST_ID} .ytlt-tactions{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end}
#${TOAST_ID} button{min-height:30px;padding:0 12px;border:0;border-radius:15px;background:rgba(255,255,255,.14);color:#f1f1f1;font:500 12px/1 Roboto,Arial,sans-serif;cursor:pointer}
#${TOAST_ID} button:hover{background:rgba(255,255,255,.24)}
`;

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
    (document.head || document.documentElement).append(style);
  }

  // ---------- Toast & Tasks ----------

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
      bar.className = 'ytlt-tbar';
      const fill = document.createElement('span');
      fill.style.width = `${Math.min(100, Math.max(0, progress))}%`;
      bar.append(fill);
      toast.append(bar);
    }
    if (actions.length) {
      const row = document.createElement('div');
      row.className = 'ytlt-tactions';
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
      if (btn.classList.contains('ytlt-close') || btn.classList.contains('ytlt-tab')) continue;
      if (busy) {
        if (!btn.disabled) {
          btn.dataset.ytltBusyDisabled = '1';
          btn.disabled = true;
        }
      } else if (btn.dataset.ytltBusyDisabled === '1') {
        delete btn.dataset.ytltBusyDisabled;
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

  // ---------- Auto-Scroll Loader ----------

  async function autoScrollLiked(task) {
    let prevCount = getRows().length;
    let stall = 0;
    while (!task.stopped && !task.cancelled && stall < SCROLL_STALL_ROUNDS) {
      window.scrollTo(0, document.documentElement.scrollHeight);
      showToast({
        text: `Loading liked videos... (${prevCount} loaded)`,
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

  // ---------- Bulk Unlike ----------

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
      showToast({ text: `No matching liked videos found for ${label}.`, actions: [{ label: 'Close', onClick: clearToast }] });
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
          text: `Unliking ${i + 1} / ${total}... (${done} removed, ${failed} failed)`,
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
        text: 'Unlike failed: sign in to YouTube and refresh the page.',
        actions: [{ label: 'Close', onClick: clearToast }],
      });
      return;
    }
    showToast({
      text: `${task.stopped ? 'Stopped' : 'Done'}: ${done} unliked${failed ? `, ${failed} failed` : ''}.`,
      actions: [{ label: 'Close', onClick: clearToast }],
    });
  }

  // ---------- Export ----------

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

  function escapeMd(s) {
    return String(s || '').replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\[/g, '\\[').replace(/\]/g, '\\]');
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
      showToast({ text: 'No matching liked videos to export.', actions: [{ label: 'Close', onClick: clearToast }] });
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
                text: `Resolving titles ${done} / ${total} (${foundCount} found)...`,
                progress: total ? Math.round((done / total) * 100) : 100,
                actions: [{ label: 'Finish Now', onClick: () => { task.stopped = true; } }],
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
        `- Scope: ${scope}`,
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
        ['Other Unavailable', groups.unavailable],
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
      ? `Ready: ${items.length} liked videos (${foundCount} titles resolved)`
      : `Ready: ${items.length} liked videos`;

    const showReady = (note = '') => {
      showToast({
        text: note ? `${summary} - ${note}` : summary,
        actions: [
          { label: 'Download', onClick: () => downloadText(filename, content, mime) },
          {
            label: 'Copy to Clipboard',
            onClick: async () => {
              const ok = await copyText(content).catch(() => false);
              showReady(ok ? 'Copied' : 'Clipboard failed; use Download');
            },
          },
          { label: 'Close', onClick: clearToast },
        ],
      });
    };
    showReady();
  }

  // ---------- Copy to Playlist ----------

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
        text: targetId === 'LL' ? 'Choose a destination playlist other than Liked Videos (LL).' : 'Enter a valid playlist URL or playlist ID.',
        actions: [{ label: 'Close', onClick: clearToast }],
      });
      return;
    }
    const items = selectScopeItems(scope).filter((i) => i.videoId);
    if (!items.length) {
      showToast({ text: 'No matching liked videos to copy.', actions: [{ label: 'Close', onClick: clearToast }] });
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
          text: `Copying ${i + 1} / ${items.length} to ${targetId}... (${added} added, ${failed} failed)`,
          progress: Math.round(((i + 1) / items.length) * 100),
          actions: [{ label: 'Stop', onClick: () => { task.stopped = true; } }],
        });
        const res = await addVideoToPlaylist(targetId, items[i].videoId);
        if (res.ok) {
          added++;
        } else if (res.authError) {
          authBlocked = true;
          break;
        } else {
          failed++;
        }
        if (!task.stopped && !task.cancelled && i + 1 < items.length) await sleep(COPY_DELAY_MS);
      }
    } finally {
      endTask(task);
    }

    if (task.cancelled || !onLikedPage()) return;
    if (authBlocked) {
      showToast({
        text: 'Copy failed: destination playlist is read-only or you are not signed in.',
        actions: [{ label: 'Close', onClick: clearToast }],
      });
      return;
    }
    showToast({
      text: `${task.stopped ? 'Stopped' : 'Done'}: ${added} added to ${targetId}${failed ? `, ${failed} failed` : ''}.`,
      actions: [{ label: 'Close', onClick: clearToast }],
    });
  }

  // ---------- Search & Filter Bar ----------

  const isFilterActive = () => filterState.query.trim() !== '' || filterState.chip !== 'all';

  function matchesFilter(item) {
    const chip = filterState.chip;
    const threshold = Number(get('watchedThreshold')) || 80;
    if (chip === 'available' && item.status !== 'available') return false;
    if (chip === 'unwatched' && (item.status !== 'available' || item.watchedPct >= threshold)) return false;
    if (chip === 'watched' && (item.status !== 'available' || item.watchedPct < threshold)) return false;
    if (chip === 'shorts' && !item.isShort) return false;
    if (chip === 'unavailable' && item.status === 'available') return false;

    const q = filterState.query.trim().toLowerCase();
    if (!q) return true;
    if (filterState.target === 'title') return `${item.title} ${item.rawTitle}`.toLowerCase().includes(q);
    if (filterState.target === 'channel') return item.channel.toLowerCase().includes(q);
    const hay = `${item.title} ${item.rawTitle} ${item.channel}`.toLowerCase();
    return hay.includes(q);
  }

  function applyFilter() {
    if (!get('showFilterBar')) {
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
    if (bar) {
      const counter = bar.querySelector('.ytlt-counter');
      if (counter) counter.textContent = `Showing ${shown} / ${totalVisible}`;
      for (const act of ['export-filtered', 'unlike-filtered', 'reset-filter']) {
        const b = bar.querySelector(`[data-act="${act}"]`);
        if (b) b.hidden = !active;
      }
    }

    const empty = document.getElementById(EMPTY_ID);
    if (active && totalVisible > 0 && shown === 0) {
      if (!empty && bar) {
        const box = document.createElement('div');
        box.id = EMPTY_ID;
        const msg = document.createElement('span');
        msg.textContent = 'No liked videos match the current filter.';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ytlt-fbtn';
        btn.textContent = 'Reset filter';
        btn.addEventListener('click', resetFilter);
        box.append(msg, btn);
        bar.after(box);
      }
    } else {
      empty?.remove();
    }
    updateDurationBadge();
  }

  function resetFilter() {
    filterState = { query: '', chip: 'all', target: 'both' };
    const bar = document.getElementById(FILTER_ID);
    if (bar) {
      const input = bar.querySelector('input[type="search"]');
      if (input) input.value = '';
      for (const c of bar.querySelectorAll('.ytlt-chip')) {
        c.setAttribute('aria-pressed', String(c.dataset.chip === 'all'));
      }
    }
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
    if (!get('showFilterBar')) {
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
      const inp = existing.querySelector('#ytlt-filter-input');
      if (inp && document.activeElement !== inp && inp.value !== filterState.query) inp.value = filterState.query;
      for (const c of existing.querySelectorAll('.ytlt-chip')) {
        c.setAttribute('aria-pressed', String(c.dataset.chip === filterState.chip));
      }
      applyFilter();
      return;
    }

    ensureStyle();
    const bar = document.createElement('div');
    bar.id = FILTER_ID;
    bar.style.flexDirection = 'column';
    bar.style.alignItems = 'stretch';

    const topRow = document.createElement('div');
    topRow.style.cssText = 'display:flex;align-items:center;gap:6px;flex-wrap:wrap';
    const searchLabel = document.createElement('label');
    searchLabel.className = 'ytlt-sr';
    searchLabel.setAttribute('for', 'ytlt-filter-input');
    searchLabel.textContent = 'Filter liked videos';
    const searchWrap = document.createElement('div');
    searchWrap.className = 'ytlt-search-wrap';
    const input = document.createElement('input');
    input.id = 'ytlt-filter-input';
    input.type = 'search';
    input.placeholder = 'Search title or channel...';
    input.value = filterState.query;
    const runSearch = () => {
      filterState.query = input.value;
      filterState.target = 'both';
      applyFilter();
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        runSearch();
      }
    });
    searchWrap.append(makeSvgIcon(ICON_SEARCH, 15), input);

    const searchBtn = document.createElement('button');
    searchBtn.type = 'button';
    searchBtn.className = 'ytlt-fbtn';
    searchBtn.dataset.act = 'search-filter';
    searchBtn.textContent = 'Search';
    searchBtn.addEventListener('click', runSearch);

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'ytlt-fbtn';
    resetBtn.dataset.act = 'reset-filter';
    resetBtn.textContent = 'Reset';
    resetBtn.hidden = !isFilterActive();
    resetBtn.addEventListener('click', resetFilter);

    const counter = document.createElement('span');
    counter.className = 'ytlt-counter';

    topRow.append(searchLabel, searchWrap, searchBtn, resetBtn, counter);

    const chips = document.createElement('div');
    chips.className = 'ytlt-chips';
    for (const [id, label] of [
      ['all', 'All'],
      ['available', 'Available'],
      ['unavailable', 'Unavailable'],
      ['watched', 'Watched'],
      ['unwatched', 'Unwatched'],
      ['shorts', 'Shorts'],
    ]) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'ytlt-chip';
      chip.dataset.chip = id;
      chip.textContent = label;
      chip.setAttribute('aria-pressed', String(filterState.chip === id));
      chip.addEventListener('click', () => {
        filterState.chip = id;
        for (const c of chips.querySelectorAll('.ytlt-chip')) {
          c.setAttribute('aria-pressed', String(c.dataset.chip === id));
        }
        applyFilter();
      });
      chips.append(chip);
    }

    bar.append(topRow, chips);
    listRoot.before(bar);
    applyFilter();
  }

  // ---------- Header Button & Duration Card ----------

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
    if (!onLikedPage() || !get('showDuration')) {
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

    const s = shownSum.totalSec;
    const totalText = active
      ? `Filtered: ${formatDuration(s)} (of ${formatDuration(totalSum.totalSec)})`
      : formatDuration(s);
    const showLoad = Boolean(totalCount && all.length < totalCount);
    const metaText = showLoad
      ? `(${all.length}/${totalCount} loaded)`
      : `(${shownSum.timedCount}/${shownSum.count} timed)`;
    const sig = `${totalText}|${metaText}|${showLoad}|${!!activeTask}`;
    if (sig === lastDurationSig && badge.childElementCount > 0) return;
    lastDurationSig = sig;

    badge.textContent = '';
    const top = document.createElement('div');
    top.className = 'ytlt-dur-top';
    const main = document.createElement('span');
    main.className = 'ytlt-dur-total';
    const totalLabel = document.createElement('span');
    totalLabel.textContent = totalText;
    main.append(makeSvgIcon(ICON_CLOCK, 15), totalLabel);

    const meta = document.createElement('span');
    meta.className = 'ytlt-dur-meta';
    meta.textContent = metaText;
    top.append(main, meta);

    if (showLoad) {
      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.textContent = 'Load all';
      loadBtn.disabled = !!activeTask;
      loadBtn.addEventListener('click', async () => {
        const task = beginTask('load');
        if (!task) return;
        try {
          await autoScrollLiked(task);
        } finally {
          endTask(task);
          if (!task.cancelled) clearToast();
        }
      });
      top.append(loadBtn);
    }

    badge.append(top);
  }

  function mountHeaderButton() {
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
    btn.append(makeSvgIcon(ICON_HEART, 15), document.createTextNode('Liked Videos Tools'));
    btn.addEventListener('click', () => openDialog('unlike'));
    if (badge && badge.parentElement === anchor) anchor.insertBefore(btn, badge);
    else anchor.append(btn);
  }

  // ---------- Dialog ----------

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

  function closeDialog() {
    document.removeEventListener('keydown', onDialogKey, true);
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
      e.stopPropagation();
      closeDialog();
      return;
    }
    if (e.key !== 'Tab') return;
    const dlg = document.getElementById(DIALOG_ID);
    if (!dlg) return;
    const items = [...dlg.querySelectorAll('button:not([hidden]):not(:disabled), input:not([hidden]):not(:disabled), select:not([hidden]):not(:disabled), textarea:not([hidden]):not(:disabled)')].filter((el) => !el.closest('[hidden]'));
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

  function openDialog(initialTab = 'unlike', pendingConfirm = null) {
    if (document.getElementById(BACKDROP_ID)) closeDialog();
    ensureStyle();
    lastTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;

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

    const head = document.createElement('div');
    head.className = 'ytlt-dhead';
    const title = document.createElement('h2');
    title.textContent = 'Liked Videos Tools';
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'ytlt-close';
    close.setAttribute('aria-label', 'Close');
    close.append(makeSvgIcon(ICON_CLOSE, 20));
    close.addEventListener('click', closeDialog);
    head.append(makeSvgIcon(ICON_HEART, 18), title, close);

    const tabs = document.createElement('div');
    tabs.className = 'ytlt-tabs';
    tabs.setAttribute('role', 'tablist');
    const body = document.createElement('div');
    body.className = 'ytlt-body';

    let currentTab = initialTab;
    let kwQuery = '';
    let kwTarget = 'both';
    const tabButtons = [];
    for (const [id, label] of [
      ['unlike', 'Bulk Unlike'],
      ['export', 'Export'],
      ['copy', 'Copy to Playlist'],
    ]) {
      const t = document.createElement('button');
      t.type = 'button';
      t.className = 'ytlt-tab';
      t.setAttribute('role', 'tab');
      t.dataset.tab = id;
      t.textContent = label;
      t.addEventListener('click', () => {
        currentTab = id;
        renderBody(null);
      });
      tabs.append(t);
      tabButtons.push(t);
    }

    tabs.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const idx = tabButtons.findIndex((b) => b.dataset.tab === currentTab);
      const next = (idx + (e.key === 'ArrowRight' ? 1 : -1) + tabButtons.length) % tabButtons.length;
      currentTab = tabButtons[next].dataset.tab;
      renderBody(null);
      tabButtons[next].focus();
    });

    const makeCard = (heading) => {
      const card = document.createElement('div');
      card.className = 'ytlt-card';
      const h = document.createElement('h3');
      h.textContent = heading;
      card.append(h);
      return card;
    };

    function askConfirm(label, items, { warning = '' } = {}) {
      if (!items.length) {
        showToast({ text: `No loaded liked videos match "${label}".`, actions: [{ label: 'Close', onClick: clearToast }] });
        return;
      }
      renderBody({ label, items, warning });
    }

    function renderBody(confirmState) {
      for (const b of tabButtons) {
        const sel = !confirmState && b.dataset.tab === currentTab;
        b.setAttribute('aria-selected', String(sel));
        b.tabIndex = sel ? 0 : -1;
      }
      tabs.hidden = !!confirmState;
      body.textContent = '';

      if (confirmState) {
        const box = document.createElement('div');
        box.className = 'ytlt-confirm-box';
        const ch = document.createElement('div');
        ch.className = 'ytlt-confirm-head';
        ch.append(makeSvgIcon(ICON_WARN, 20), document.createTextNode(`Confirm: ${confirmState.label}`));
        const summary = document.createElement('p');
        summary.className = 'ytlt-note';
        summary.textContent = `This will unlike ${confirmState.items.length} video(s) from your Liked Videos using YouTube's unlike API.`;
        box.append(ch, summary);
        if (confirmState.warning) {
          const warn = document.createElement('div');
          warn.className = 'ytlt-warn';
          warn.append(makeSvgIcon(ICON_WARN, 16), document.createTextNode(confirmState.warning));
          box.append(warn);
        }
        const list = document.createElement('ul');
        list.className = 'ytlt-confirm-list';
        for (const item of confirmState.items.slice(0, 5)) {
          const li = document.createElement('li');
          li.textContent = item.title || item.rawTitle || `[${item.status}] ${item.videoId}`;
          list.append(li);
        }
        if (confirmState.items.length > 5) {
          const more = document.createElement('li');
          more.textContent = `...and ${confirmState.items.length - 5} more`;
          list.append(more);
        }
        const actions = document.createElement('div');
        actions.className = 'ytlt-confirm-actions';
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'ytlt-btn';
        cancel.textContent = 'Cancel';
        cancel.addEventListener('click', () => renderBody(null));
        const confirm = document.createElement('button');
        confirm.type = 'button';
        confirm.className = 'ytlt-btn danger';
        confirm.textContent = `Unlike ${confirmState.items.length} video(s)`;
        confirm.addEventListener('click', () => runBulkUnlike(confirmState.items, confirmState.label));
        actions.append(cancel, confirm);
        box.append(list, actions);
        body.append(box);
        cancel.focus();
        return;
      }

      if (currentTab === 'unlike') {
        const all = getAllItems();
        const clearCard = makeCard('Clear Liked Videos');
        const clearRow = document.createElement('div');
        clearRow.className = 'ytlt-row';
        const clearSel = document.createElement('select');
        clearSel.id = 'ytlt-clear-mode';
        for (const [val, txt] of CLEAR_MODES) {
          const o = document.createElement('option');
          o.value = val;
          o.textContent = txt;
          if (val === get('clearMode')) o.selected = true;
          clearSel.append(o);
        }
        clearSel.addEventListener('change', () => put('clearMode', clearSel.value));
        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'ytlt-btn danger';
        clearBtn.textContent = 'Unlike';
        clearBtn.addEventListener('click', () => {
          const mode = clearSel.value;
          const { targets } = selectClearTargets(getAllItems(), mode);
          const includesUnavail = mode !== 'skip-unavailable';
          const warning =
            includesUnavail && hasUnavailableHiddenBanner()
              ? 'Unavailable videos are currently hidden. Enable "Show unavailable videos" first to unlike them.'
              : '';
          askConfirm(clearSel.options[clearSel.selectedIndex].textContent, targets, { warning });
        });
        clearRow.append(clearSel, clearBtn);
        clearCard.append(clearRow);

        const watchedCard = makeCard('Unlike watched videos');
        const sliderRow = document.createElement('div');
        sliderRow.style.cssText = 'display:flex;align-items:center;gap:10px;margin:4px 0 8px';
        const thInput = document.createElement('input');
        thInput.type = 'range';
        thInput.min = '10';
        thInput.max = '100';
        thInput.step = '5';
        thInput.value = String(get('watchedThreshold'));
        thInput.style.cssText = 'flex:1;accent-color:var(--yt-spec-call-to-action,#3ea6ff);cursor:pointer';
        const thVal = document.createElement('span');
        thVal.style.cssText = 'min-width:40px;text-align:right;font-size:13px;font-weight:600';
        thVal.textContent = `${thInput.value}%`;
        thInput.addEventListener('input', () => {
          thVal.textContent = `${thInput.value}%`;
        });
        thInput.addEventListener('change', () => {
          const n = Math.min(100, Math.max(10, Number.parseInt(thInput.value, 10) || 80));
          thInput.value = String(n);
          thVal.textContent = `${n}%`;
          put('watchedThreshold', n);
        });
        sliderRow.append(thInput, thVal);
        const watchedRow = document.createElement('div');
        watchedRow.className = 'ytlt-row';
        const watchedBtn = document.createElement('button');
        watchedBtn.type = 'button';
        watchedBtn.className = 'ytlt-btn danger';
        watchedBtn.textContent = 'Unlike watched';
        watchedBtn.addEventListener('click', () => {
          const th = Math.min(100, Math.max(10, Number.parseInt(thInput.value, 10) || 80));
          put('watchedThreshold', th);
          askConfirm(`Watched >= ${th}%`, getAllItems().filter((i) => i.watchedPct >= th));
        });
        watchedRow.append(watchedBtn);
        watchedCard.append(sliderRow, watchedRow);

        const quickCard = makeCard('Unlike by keyword, Shorts or filter');
        const kwRow = document.createElement('div');
        kwRow.className = 'ytlt-row';
        const kwInput = document.createElement('input');
        kwInput.id = 'ytlt-kw-input';
        kwInput.type = 'text';
        kwInput.value = kwQuery;
        kwInput.placeholder = 'Title or channel keyword...';
        kwInput.style.flex = '1';
        const tgtSel = document.createElement('select');
        tgtSel.id = 'ytlt-kw-target';
        for (const [val, txt] of [
          ['both', 'Title & Channel'],
          ['title', 'Title'],
          ['channel', 'Channel'],
        ]) {
          const o = document.createElement('option');
          o.value = val;
          o.textContent = txt;
          if (val === kwTarget) o.selected = true;
          tgtSel.append(o);
        }
        kwRow.append(kwInput, tgtSel);

        const kwPreview = document.createElement('p');
        kwPreview.className = 'ytlt-note';
        const updateKwPreview = () => {
          const matches = getAllItems().filter((i) => matchKeywordItem(i, kwQuery, kwTarget));
          if (!kwQuery.trim()) {
            kwPreview.textContent = 'Type a keyword to preview matches.';
            return;
          }
          const sample = matches.slice(0, 3).map((m) => m.title).join(', ');
          kwPreview.textContent = matches.length ? `${matches.length} match(es): ${sample}` : '0 matches found.';
        };
        updateKwPreview();
        kwInput.addEventListener('input', () => {
          kwQuery = kwInput.value;
          updateKwPreview();
        });
        tgtSel.addEventListener('change', () => {
          kwTarget = tgtSel.value;
          updateKwPreview();
        });

        const kwActRow = document.createElement('div');
        kwActRow.className = 'ytlt-row';
        const prevBtn = document.createElement('button');
        prevBtn.type = 'button';
        prevBtn.className = 'ytlt-btn';
        prevBtn.textContent = 'Preview in list';
        prevBtn.addEventListener('click', () => {
          if (!get('showFilterBar')) put('showFilterBar', true);
          filterState.query = kwQuery;
          filterState.target = kwTarget;
          filterState.chip = 'all';
          mountFilterBar();
          const bar = document.getElementById(FILTER_ID);
          if (bar) {
            const inp = bar.querySelector('input[type="search"]');
            if (inp) inp.value = kwQuery;
            for (const c of bar.querySelectorAll('.ytlt-chip')) {
              c.setAttribute('aria-pressed', String(c.dataset.chip === 'all'));
            }
          }
          applyFilter();
          closeDialog();
        });
        const kwBtn = document.createElement('button');
        kwBtn.type = 'button';
        kwBtn.className = 'ytlt-btn danger';
        kwBtn.textContent = 'Unlike matching';
        kwBtn.addEventListener('click', () => {
          if (!kwQuery.trim()) return;
          const matched = getAllItems().filter((i) => matchKeywordItem(i, kwQuery, kwTarget));
          askConfirm(`Keyword "${kwQuery.trim()}"`, matched);
        });
        kwActRow.append(prevBtn, kwBtn);

        const extraRow = document.createElement('div');
        extraRow.className = 'ytlt-row';
        const shortsBtn = document.createElement('button');
        shortsBtn.type = 'button';
        shortsBtn.className = 'ytlt-btn';
        shortsBtn.textContent = `Unlike Shorts (${all.filter((i) => i.isShort).length})`;
        shortsBtn.addEventListener('click', () => askConfirm('Liked Shorts', selectScopeItems('shorts')));
        const filteredBtn = document.createElement('button');
        filteredBtn.type = 'button';
        filteredBtn.className = 'ytlt-btn';
        filteredBtn.textContent = 'Unlike currently filtered';
        filteredBtn.addEventListener('click', () => askConfirm('Filtered liked videos', selectScopeItems('filtered')));
        extraRow.append(shortsBtn, filteredBtn);
        quickCard.append(kwRow, kwPreview, kwActRow, extraRow);

        const uiCard = makeCard('Display Settings');
        const makeToggle = (id, label, key, onChange) => {
          const wrap = document.createElement('label');
          wrap.className = 'ytlt-check';
          wrap.setAttribute('for', id);
          const cb = document.createElement('input');
          cb.id = id;
          cb.type = 'checkbox';
          cb.checked = get(key) === true;
          cb.addEventListener('change', () => {
            put(key, cb.checked);
            onChange();
          });
          wrap.append(cb, document.createTextNode(label));
          return wrap;
        };
        uiCard.append(
          makeToggle('ytlt-show-filter', 'Show in-page search & filter bar', 'showFilterBar', mountFilterBar),
          makeToggle('ytlt-show-dur', 'Show total duration calculator badge', 'showDuration', updateDurationBadge)
        );

        body.append(clearCard, watchedCard, quickCard, uiCard);
        return;
      }

      if (currentTab === 'export') {
        const card = makeCard('Export liked videos');
        const row1 = document.createElement('div');
        row1.className = 'ytlt-row';
        const scopeSel = document.createElement('select');
        for (const [val, txt] of [
          ['all', 'All loaded'],
          ['filtered', 'Currently filtered'],
          ['available', 'Available only'],
          ['shorts', 'Shorts only'],
          ['unavailable-all', 'Unavailable: All'],
          ['unavailable-deleted', 'Unavailable: Deleted'],
          ['unavailable-private', 'Unavailable: Private'],
        ]) {
          const o = document.createElement('option');
          o.value = val;
          o.textContent = txt;
          scopeSel.append(o);
        }
        const fmtSel = document.createElement('select');
        for (const [val, txt] of [
          ['md', 'Markdown (.md)'],
          ['txt', 'Plain URLs (.txt)'],
        ]) {
          const o = document.createElement('option');
          o.value = val;
          o.textContent = txt;
          fmtSel.append(o);
        }
        fmtSel.value = get('exportFormat');
        fmtSel.addEventListener('change', () => put('exportFormat', fmtSel.value));
        row1.append(scopeSel, fmtSel);

        const resolveLabel = document.createElement('label');
        resolveLabel.className = 'ytlt-check';
        const resolveCb = document.createElement('input');
        resolveCb.type = 'checkbox';
        resolveCb.checked = get('resolveTitles') === true;
        resolveCb.addEventListener('change', () => put('resolveTitles', resolveCb.checked));
        resolveLabel.append(resolveCb, document.createTextNode('Resolve unavailable video titles (via findyoutubevideo)'));

        const warnBox = document.createElement('div');
        warnBox.className = 'ytlt-warn';
        const updateWarn = () => {
          const includesUnavail = scopeSel.value !== 'available' && scopeSel.value !== 'shorts';
          if (includesUnavail && hasUnavailableHiddenBanner()) {
            warnBox.textContent = '';
            warnBox.append(
              makeSvgIcon(ICON_WARN, 16),
              document.createTextNode('Unavailable videos are hidden. Enable "Show unavailable videos" first to include them.')
            );
            warnBox.style.display = '';
          } else {
            warnBox.style.display = 'none';
          }
        };
        updateWarn();
        scopeSel.addEventListener('change', updateWarn);

        const goBtn = document.createElement('button');
        goBtn.type = 'button';
        goBtn.className = 'ytlt-btn primary';
        goBtn.textContent = 'Export';
        goBtn.addEventListener('click', () => runExport(scopeSel.value, fmtSel.value, resolveCb.checked));
        card.append(row1, resolveLabel, warnBox, goBtn);
        body.append(card);
        return;
      }

      if (currentTab === 'copy') {
        const card = makeCard('Copy liked videos to another playlist');
        const note = document.createElement('p');
        note.className = 'ytlt-note';
        note.textContent = 'Paste a destination playlist URL or ID (for example WL or PL...).';
        const targetInput = document.createElement('input');
        targetInput.type = 'text';
        targetInput.placeholder = 'https://www.youtube.com/playlist?list=PL... or WL';
        targetInput.style.width = '100%';

        const row = document.createElement('div');
        row.className = 'ytlt-row';
        const scopeSel = document.createElement('select');
        for (const [val, txt] of [
          ['filtered', 'Currently filtered'],
          ['all', 'All loaded'],
          ['available', 'Available only'],
          ['shorts', 'Shorts only'],
        ]) {
          const o = document.createElement('option');
          o.value = val;
          o.textContent = txt;
          scopeSel.append(o);
        }
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'ytlt-btn primary';
        copyBtn.textContent = 'Copy to Playlist';
        copyBtn.addEventListener('click', () => runCopyToPlaylist(targetInput.value, scopeSel.value));
        row.append(scopeSel, copyBtn);
        card.append(note, targetInput, row);
        body.append(card);
      }
    }

    dialog.append(head, tabs, body);
    backdrop.append(dialog);
    document.body.append(backdrop);
    lockPageScroll();
    document.addEventListener('keydown', onDialogKey, true);
    renderBody(pendingConfirm);
    setBusy(!!activeTask);
    if (pendingConfirm) body.querySelector('button')?.focus();
    else tabButtons[0]?.focus();
  }

  // ---------- Mount & Lifecycle ----------

  function cancelActiveTask() {
    if (activeTask) {
      activeTask.cancelled = true;
      activeTask.stopped = true;
      activeTask = null;
    }
    setBusy(false);
    clearToast();
  }

  function unmountAll() {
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
      if (!onLikedPage()) return;
      mountHeaderButton();
      mountFilterBar();
      updateDurationBadge();
    }, 150);
  }

  const likedEnabled = () => GM_getValue('ytpt.on', true) !== false && GM_getValue('ytpt.likedOn', true) !== false;

  function syncPage() {
    if (!likedEnabled() || !onLikedPage()) {
      unmountAll();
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

  document.addEventListener('ytpt-open-liked-tools', () => {
    if (!likedEnabled()) return;
    if (!onLikedPage()) {
      showToast({
        text: 'Open YouTube Liked Videos (/playlist?list=LL) to use Liked Videos Tools.',
        actions: [{ label: 'Close', onClick: clearToast }],
      });
      return;
    }
    openDialog('unlike');
  });

  document.addEventListener('yt-navigate-finish', () => {
    cancelActiveTask();
    closeDialog();
    filterState = { query: '', chip: 'all', target: 'both' };
    syncPage();
  });
  document.addEventListener('ytpt-change', syncPage);
  window.addEventListener('popstate', syncPage);
  syncPage();
})();


// ---------- Watch Page Playlist Length ----------
(() => {
  if (window.self !== window.top) return;
  const enabled = () => GM_getValue('ytpt.on', true) !== false && GM_getValue('ytpt.playlistLength', true) !== false;
  const TIME = /^(?:(\d+):)?([0-5]?\d):([0-5]\d)$/;
  const parse = (text) => {
    const m = TIME.exec(String(text || '').trim());
    return m ? (m[1] ? Number(m[1]) : 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
  };
  const fmt = (sec) => {
    const t = Math.max(0, Math.floor(sec));
    const h = Math.floor(t / 3600);
    const m = Math.floor((t % 3600) / 60);
    const s = t % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  };
  function visiblePanel() {
    for (const p of document.querySelectorAll('ytd-playlist-panel-renderer')) {
      if (!p.closest('[hidden]') && p.getClientRects().length > 0 && getComputedStyle(p).display !== 'none') return p;
    }
    return document.querySelector('ytd-playlist-panel-renderer');
  }
  function update() {
    const old = document.getElementById('ytpt-watch-length');
    if (!enabled() || location.pathname !== '/watch') { old?.remove(); return; }
    const panel = visiblePanel();
    if (!panel) { old?.remove(); return; }
    const items = [...panel.querySelectorAll('ytd-playlist-panel-video-renderer')];
    if (!items.length) { old?.remove(); return; }
    let total = 0, left = 0, seenSelected = false, counted = 0;
    for (const item of items) {
      if (item.hasAttribute('selected') || item.getAttribute('aria-current') === 'true') seenSelected = true;
      let sec = null;
      for (const t of item.querySelectorAll('ytd-thumbnail-overlay-time-status-renderer, badge-shape, .yt-badge-shape__text, .badge-shape-wiz__text')) {
        const parsed = parse(t.textContent);
        if (parsed !== null) { sec = parsed; break; }
      }
      if (sec !== null) {
        total += sec;
        counted++;
        if (seenSelected) left += sec;
      }
    }
    if (!counted) { old?.remove(); return; }
    const host = panel.querySelector('.header, #header-contents') || panel;
    const el = old || document.createElement('div');
    el.id = 'ytpt-watch-length';
    el.style.cssText = 'padding:4px 16px 8px;font-size:12px;color:var(--yt-spec-text-secondary,#aaa)';
    const text = seenSelected
      ? `${counted} videos · Total ${fmt(total)} · Left ${fmt(left)}`
      : `${counted} videos · Total ${fmt(total)}`;
    if (el.textContent !== text) el.textContent = text;
    if (!el.isConnected) host.append(el);
  }
  let raf = 0;
  const schedule = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; update(); }); };
  new MutationObserver(schedule).observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['selected', 'aria-current'],
  });
  document.addEventListener('yt-navigate-finish', schedule);
  document.addEventListener('ytpt-change', update);
  update();
})();

// ---------- Unified Playlist Tools Settings Panel ----------
(() => {
  if (window.self !== window.top) return;
  const CLEAR_MODES = [['unavailable-only', 'Clear unavailable only'], ['skip-unavailable', 'Skip unavailable'], ['skip-deleted', 'Skip deleted'], ['skip-private', 'Skip private'], ['none', 'Delete all']];
  const UNLIKE_MODES = [['unavailable-only', 'Unlike unavailable only'], ['unavailable-deleted', 'Unlike deleted only'], ['unavailable-private', 'Unlike private only'], ['skip-unavailable', 'Skip unavailable'], ['skip-deleted', 'Skip deleted'], ['skip-private', 'Skip private'], ['none', 'Unlike all']];
  const EXPORT_SCOPES = [['unavailable-all', 'Unavailable: All'], ['unavailable-deleted', 'Unavailable: Deleted'], ['unavailable-private', 'Unavailable: Private'], ['available', 'Available'], ['all', 'All']];
  const FORMATS = [['md', 'Markdown (.md)'], ['txt', 'Plain URLs (.txt)']];
  const THRESHOLDS = [[50, '50%'], [70, '70%'], [80, '80%'], [90, '90%'], [95, '95%']];
  const get = (k, d) => { const v = GM_getValue(k, d); return v === undefined || v === null ? d : v; };
  const put = (k, v) => { GM_setValue(k, v); document.dispatchEvent(new CustomEvent('ytpt-change')); };
  const enabled = () => get('ytpt.on', true) === true;

  const SUBSECTIONS = [
    { id: 'wl', title: 'Watch Later (WL)', desc: 'Settings for /playlist?list=WL.', summary: () => (get('ytpt.wlOn', true) ? 'On' : 'Off'), rows: [
      { key: 'ytpt.wlOn', label: 'Enable on Watch Later', type: 'toggle', def: true },
      { key: 'ytpt.clearMode', label: 'Default clear mode', type: 'choice', def: 'unavailable-only', options: CLEAR_MODES },
      { key: 'ytpt.watchedThreshold', label: 'Watched threshold', type: 'choice', def: 80, options: THRESHOLDS, min: 10, max: 100 },
      { key: 'ytpt.showFilterBar', label: 'Show search & filter bar', type: 'toggle', def: true },
      { key: 'ytpt.showDuration', label: 'Show total duration badge', type: 'toggle', def: true },
    ]},
    { id: 'normal', title: 'Normal Playlists', desc: 'Settings for regular /playlist?list=... pages.', summary: () => (get('ytpt.normalOn', true) ? 'On' : 'Off'), rows: [
      { key: 'ytpt.normalOn', label: 'Enable on Normal Playlists', type: 'toggle', def: true },
      { key: 'ytpt.exportScope', label: 'Default export scope', type: 'choice', def: 'unavailable-all', options: EXPORT_SCOPES },
      { key: 'ytpt.exportFormat', label: 'Default export format', type: 'choice', def: 'md', options: FORMATS },
      { key: 'ytpt.importSkipExisting', label: 'Skip existing on import', type: 'toggle', def: true },
      { key: 'ytpt.resolveTitles', label: 'Resolve unavailable titles', type: 'toggle', def: false },
    ]},
    { id: 'liked', title: 'Liked Videos (LL)', desc: 'Settings for /playlist?list=LL.', summary: () => (get('ytpt.likedOn', true) ? 'On' : 'Off'), rows: [
      { key: 'ytpt.likedOn', label: 'Enable on Liked Videos', type: 'toggle', def: true },
      { key: 'ytlt.clearMode', label: 'Default unlike mode', type: 'choice', def: 'unavailable-only', options: UNLIKE_MODES },
      { key: 'ytlt.watchedThreshold', label: 'Watched threshold', type: 'choice', def: 80, options: THRESHOLDS, min: 10, max: 100 },
      { key: 'ytlt.exportFormat', label: 'Default export format', type: 'choice', def: 'md', options: FORMATS },
      { key: 'ytlt.resolveTitles', label: 'Resolve unavailable titles', type: 'toggle', def: false },
      { key: 'ytlt.showFilterBar', label: 'Show search & filter bar', type: 'toggle', def: true },
      { key: 'ytlt.showDuration', label: 'Show total duration badge', type: 'toggle', def: true },
    ]},
    { id: 'watch', title: 'Watch Page', desc: 'Total and remaining duration inside the watch-page playlist panel.', summary: () => (get('ytpt.playlistLength', true) ? 'Length on' : 'Off'), rows: [
      { key: 'ytpt.playlistLength', label: 'Show Playlist Length on /watch', type: 'toggle', def: true },
    ]},
  ];

  const CSS = `
#ytpt-cfg-backdrop{position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.5)}
#ytpt-cfg-panel,#ytpt-cfg-panel *{box-sizing:border-box}
#ytpt-cfg-panel{width:clamp(320px,88vw,420px);height:min(76dvh,560px);display:flex;flex-direction:column;overflow:hidden;border-radius:14px;background:var(--yt-spec-base-background,#fff);color:var(--yt-spec-text-primary,#0f0f0f);box-shadow:0 16px 40px rgba(0,0,0,.45);font-family:Roboto,Arial,sans-serif}
#ytpt-cfg-panel .ytp-head{flex:0 0 auto;display:grid;grid-template-columns:36px 1fr 36px;align-items:center;gap:6px;padding:10px 12px 8px;border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.2))}
#ytpt-cfg-panel .ytp-title-wrap{min-width:0;text-align:center}
#ytpt-cfg-panel .ytp-crumb{display:block;font-size:11px;line-height:1.25;color:var(--yt-spec-text-secondary,#606060);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytpt-cfg-panel h2{margin:0;font-size:15px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytpt-cfg-panel .ytp-spacer{width:36px;height:36px}
#ytpt-cfg-panel .ytp-icon{width:36px;height:36px;min-height:36px;padding:0;justify-content:center;border-radius:50%;font-size:18px}
#ytpt-cfg-panel .ytp-body{flex:1 1 auto;overflow-y:auto;overscroll-behavior:contain;padding:8px 0 12px}
#ytpt-cfg-panel .ytp-desc{margin:4px 16px 8px;font-size:12.5px;line-height:1.45;color:var(--yt-spec-text-secondary,#606060)}
#ytpt-cfg-panel .ytp-section{padding:10px 16px 4px;font-size:12px;font-weight:600;color:var(--yt-spec-text-secondary,#606060);text-transform:uppercase;letter-spacing:.03em}
#ytpt-cfg-panel hr{margin:6px 0;border:0;border-top:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.2))}
#ytpt-cfg-panel button{display:flex;align-items:center;gap:10px;width:100%;min-height:44px;padding:0 16px;border:0;background:none;color:inherit;font:inherit;font-size:14px;text-align:left;cursor:pointer}
#ytpt-cfg-panel button:hover:not(:disabled){background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.1))}
#ytpt-cfg-panel .ytp-group.is-disabled{opacity:.42;pointer-events:none;user-select:none}
#ytpt-cfg-panel .ytp-val{margin-left:auto;font-size:13px;color:var(--yt-spec-text-secondary,#606060)}
#ytpt-cfg-panel .ytp-chev{font-size:16px;opacity:.6}
#ytpt-cfg-panel .ytp-check{margin-left:auto;font-weight:700;color:var(--yt-spec-call-to-action,#3ea6ff)}
#ytpt-cfg-panel .ytp-reset{color:var(--yt-spec-text-secondary,#606060);font-size:13px}
#ytpt-cfg-panel .ytp-reset.is-armed{color:#e05a52;font-weight:500}
#ytpt-cfg-panel .ytp-label{display:block;margin:8px 16px 4px;font-size:12px;color:var(--yt-spec-text-secondary,#606060)}
#ytpt-cfg-panel .ytp-textarea{display:block;width:calc(100% - 32px);min-height:110px;margin:0 16px 8px;padding:8px 10px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.32));border-radius:8px;background:transparent;color:inherit;font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;resize:vertical;box-sizing:border-box}
#ytpt-cfg-panel .ytp-textarea:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#065fd4);outline-offset:-1px}
#ytpt-cfg-panel .ytp-import{display:block;width:calc(100% - 32px);margin:4px 16px 6px;padding:9px 14px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.32));border-radius:8px;background:transparent;color:inherit;font:inherit;text-align:center;cursor:pointer}
#ytpt-cfg-panel .ytp-import:hover:not(:disabled){background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.1))}
#ytpt-cfg-panel .ytp-import:disabled{opacity:.45;cursor:not-allowed}
#ytpt-cfg-panel .ytp-status{margin:4px 16px 10px;min-height:16px;font-size:12px;color:var(--yt-spec-text-secondary,#606060)}
#ytpt-cfg-panel .ytp-bk-card{margin:10px 14px;padding:12px 14px;border-radius:12px;background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.08));border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.18));display:flex;flex-direction:column;gap:10px}
#ytpt-cfg-panel .ytp-bk-title{margin:0;font-size:13.5px;font-weight:600}
#ytpt-cfg-panel .ytp-bk-warn{margin:10px 14px 2px;padding:10px 12px;border-radius:8px;border-left:3px solid #f9ab00;background:rgba(249,171,0,.12);font-size:12.5px;line-height:1.45}
#ytpt-cfg-panel .ytp-bk-field{display:flex;flex-direction:column;gap:4px}
#ytpt-cfg-panel .ytp-bk-field label{font-size:12px;color:var(--yt-spec-text-secondary,#606060)}
#ytpt-cfg-panel .ytp-bk-select{width:100%;min-height:36px;padding:6px 10px;border-radius:8px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.32));background:var(--yt-spec-base-background,#121212);color:inherit;font:inherit;font-size:13px;cursor:pointer}
#ytpt-cfg-panel .ytp-bk-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
#ytpt-cfg-panel .ytp-bk-link{width:auto;min-height:28px;padding:0 8px;border-radius:6px;font-size:12px;color:var(--yt-spec-call-to-action,#3ea6ff)}
#ytpt-cfg-panel button[hidden]{display:none}
#ytpt-cfg-panel .ytp-bk-list{display:flex;flex-direction:column;gap:4px}
#ytpt-cfg-panel .ytp-bk-item{border-radius:8px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.16));background:var(--yt-spec-base-background,rgba(0,0,0,.12))}
#ytpt-cfg-panel .ytp-bk-irow{display:flex;align-items:center;gap:8px;padding:6px 10px}
#ytpt-cfg-panel .ytp-bk-ilabel{flex:1 1 auto;min-width:0;display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer}
#ytpt-cfg-panel input[type="checkbox"].ytp-bk-cb{display:inline-block;flex:0 0 auto;width:16px;height:16px;margin:0;accent-color:var(--yt-spec-call-to-action,#3ea6ff);cursor:pointer}
#ytpt-cfg-panel .ytp-bk-cnt{margin-left:auto;font-size:12px;color:var(--yt-spec-text-secondary,#606060);font-variant-numeric:tabular-nums}
#ytpt-cfg-panel .ytp-bk-exp{width:28px;min-height:28px;padding:0;justify-content:center;border-radius:6px;font-size:13px;color:var(--yt-spec-text-secondary,#606060)}
#ytpt-cfg-panel .ytp-bk-det{padding:6px 12px 8px 34px;border-top:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.12));font-size:12px;line-height:1.45;color:var(--yt-spec-text-secondary,#606060);word-break:break-word}
#ytpt-cfg-panel .ytp-bk-det[hidden]{display:none}
#ytpt-cfg-panel .ytp-bk-actions{display:flex;gap:8px}
#ytpt-cfg-panel .ytp-bk-btn{flex:1 1 0;min-height:38px;padding:0 14px;border-radius:20px;justify-content:center;font-size:13px;font-weight:500;background:var(--yt-spec-10-percent-layer,rgba(128,128,128,.18))}
#ytpt-cfg-panel .ytp-bk-btn.is-primary{background:var(--yt-spec-call-to-action,#3ea6ff);color:#0f0f0f}
#ytpt-cfg-panel .ytp-bk-btn:disabled{opacity:.45;cursor:not-allowed}
#ytpt-cfg-panel .ytp-bk-src{display:flex;align-items:center;gap:8px}
#ytpt-cfg-panel .ytp-bk-file-name{flex:1 1 auto;min-width:0;font-size:12px;color:var(--yt-spec-text-secondary,#606060);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytpt-cfg-panel .ytp-bk-ta{width:100%;margin:0}
#ytpt-cfg-panel .ytp-bk-ta:disabled{opacity:.45;cursor:not-allowed}
#ytpt-cfg-panel .ytp-bk-hint{margin:0;font-size:12px;color:var(--yt-spec-text-secondary,#606060)}
#ytpt-cfg-panel .ytp-bk-err{margin:0;font-size:12px;color:#e05a52}
#ytpt-cfg-panel .ytp-ra-body{flex:1 1 auto;overflow-y:auto;overscroll-behavior:contain;padding:14px 16px 16px;display:flex;flex-direction:column;gap:14px}
#ytpt-cfg-panel .ytp-ra-banner{display:flex;align-items:flex-start;gap:10px;padding:11px 13px;border-radius:10px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.22));background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.08))}
#ytpt-cfg-panel .ytp-ra-banner.is-applied{border-color:rgba(43,166,64,.35);background:rgba(43,166,64,.12)}
#ytpt-cfg-panel .ytp-ra-banner.is-disabled{border-color:rgba(62,166,255,.3);background:rgba(62,166,255,.1)}
#ytpt-cfg-panel .ytp-ra-icon{width:18px;height:18px;margin-top:2px;flex:0 0 auto;color:var(--yt-spec-call-to-action,#3ea6ff)}
#ytpt-cfg-panel .ytp-ra-banner.is-applied .ytp-ra-icon{color:#2ba640}
html:not([dark]) #ytpt-cfg-panel .ytp-ra-banner.is-applied .ytp-ra-icon{color:#137333}
#ytpt-cfg-panel .ytp-ra-btitle{margin:0;font-size:13.5px;font-weight:600;line-height:1.35}
#ytpt-cfg-panel .ytp-ra-bmeta{margin:2px 0 0;font-size:12px;color:var(--yt-spec-text-secondary,#606060);font-variant-numeric:tabular-nums}
#ytpt-cfg-panel .ytp-ra-sec{display:flex;flex-direction:column;gap:6px}
#ytpt-cfg-panel .ytp-ra-label{margin:0;font-size:12.5px;font-weight:600;color:var(--yt-spec-text-secondary,#606060)}
#ytpt-cfg-panel .ytp-ra-copy{margin:0;font-size:13px;line-height:1.5}
#ytpt-cfg-panel .ytp-ra-card{border-radius:10px;background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.08));border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.2));overflow:hidden}
#ytpt-cfg-panel .ytp-ra-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 12px;font-size:13px;border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.16))}
#ytpt-cfg-panel .ytp-ra-row:last-child{border-bottom:0}
#ytpt-cfg-panel .ytp-ra-name{font-weight:500}
#ytpt-cfg-panel .ytp-ra-val{font-size:12.5px;color:var(--yt-spec-text-secondary,#606060);text-align:right;font-variant-numeric:tabular-nums}
#ytpt-cfg-panel .ytp-ra-empty{margin:0;padding:11px 12px;font-size:13px;color:var(--yt-spec-text-secondary,#606060)}
#ytpt-cfg-panel .ytp-ra-how{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:7px}
#ytpt-cfg-panel .ytp-ra-how li{display:flex;align-items:flex-start;gap:9px;font-size:12.5px;line-height:1.48;color:var(--yt-spec-text-secondary,#606060)}
#ytpt-cfg-panel .ytp-ra-how strong{color:var(--yt-spec-text-primary,inherit);font-weight:600}
#ytpt-cfg-panel .ytp-ra-hicon{width:15px;height:15px;margin-top:2px;flex:0 0 auto;color:var(--yt-spec-text-secondary,#606060)}
#ytpt-cfg-panel .ytp-ra-foot{flex:0 0 auto;display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:10px 14px;border-top:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.2))}
#ytpt-cfg-panel .ytp-ra-btn{width:auto;min-height:44px;padding:0 18px;border-radius:999px;font-size:13.5px;font-weight:600;justify-content:center;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.28));background:transparent;color:inherit}
#ytpt-cfg-panel .ytp-ra-btn:hover{background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.12))}
#ytpt-cfg-panel .ytp-ra-btn:active{background:var(--yt-spec-10-percent-layer,rgba(128,128,128,.22))}
#ytpt-cfg-panel .ytp-ra-btn.is-primary{min-width:120px;border:0;background:var(--yt-spec-call-to-action,#3ea6ff);color:var(--yt-spec-text-primary-inverse,#0f0f0f)}
#ytpt-cfg-panel .ytp-ra-btn.is-primary:hover{opacity:.92}
#ytpt-cfg-panel .ytp-ra-btn.is-primary:active{opacity:.82}
`;

  const RA_FLOAT_CSS = `
#ytpt-ra-float,#ytpt-ra-float *{box-sizing:border-box}
#ytpt-ra-float{position:fixed;right:18px;bottom:18px;z-index:2147483647;width:min(320px,calc(100vw - 24px));border-radius:12px;background:var(--yt-spec-base-background,#181818);color:var(--yt-spec-text-primary,#f1f1f1);border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.24));box-shadow:0 12px 30px rgba(0,0,0,.44);font-family:Roboto,Arial,sans-serif;overflow:hidden;animation:ytptRaPop 150ms cubic-bezier(.2,.8,.2,1)}
@media (max-width:520px){#ytpt-ra-float{left:12px;right:12px;bottom:12px;width:auto}}
@keyframes ytptRaPop{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}
@media (prefers-reduced-motion:reduce){#ytpt-ra-float{animation:none}}
#ytpt-ra-float .ytp-raf-head{display:flex;align-items:center;gap:9px;padding:10px 10px 9px 12px;background:rgba(43,166,64,.12);border-bottom:1px solid rgba(43,166,64,.28)}
#ytpt-ra-float .ytp-raf-head.is-disabled{background:rgba(62,166,255,.1);border-bottom-color:rgba(62,166,255,.28)}
#ytpt-ra-float .ytp-raf-icon{width:16px;height:16px;flex:0 0 auto;color:#2ba640}
html:not([dark]) #ytpt-ra-float .ytp-raf-icon{color:#137333}
#ytpt-ra-float .ytp-raf-head.is-disabled .ytp-raf-icon{color:var(--yt-spec-call-to-action,#3ea6ff)}
#ytpt-ra-float .ytp-raf-text{flex:1 1 auto;min-width:0}
#ytpt-ra-float .ytp-raf-title{margin:0;font-size:13px;font-weight:600;line-height:1.3}
#ytpt-ra-float .ytp-raf-meta{margin:1px 0 0;font-size:11px;color:var(--yt-spec-text-secondary,#aaa);font-variant-numeric:tabular-nums}
#ytpt-ra-float .ytp-raf-close{width:44px;height:44px;margin:-7px -6px -7px 0;padding:0;border:0;border-radius:50%;background:transparent;color:inherit;font:inherit;font-size:18px;line-height:1;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;flex:0 0 auto}
#ytpt-ra-float .ytp-raf-close:hover{background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.14))}
#ytpt-ra-float .ytp-raf-close:active{background:var(--yt-spec-10-percent-layer,rgba(128,128,128,.24))}
#ytpt-ra-float .ytp-raf-close:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#3ea6ff);outline-offset:-2px}
#ytpt-ra-float .ytp-raf-list{padding:6px 12px 8px;display:flex;flex-direction:column}
#ytpt-ra-float .ytp-raf-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:5px 0;font-size:12px;border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.16))}
#ytpt-ra-float .ytp-raf-row:last-child{border-bottom:0}
#ytpt-ra-float .ytp-raf-name{font-weight:500}
#ytpt-ra-float .ytp-raf-val{color:var(--yt-spec-text-secondary,#aaa);text-align:right;font-variant-numeric:tabular-nums}
#ytpt-ra-float .ytp-raf-off{padding:5px 0 2px;font-size:11px;color:var(--yt-spec-text-secondary,#aaa)}
`;

  const st = { view: 'home', sub: null, rowKey: null, resetArmed: false, backupSub: null, openedFrom: 'settings', reapplied: false, reappliedAt: '' };
  let lastCfgTrigger = null;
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
  window.addEventListener('pagehide', () => { while (scrollLockCount > 0) unlockPageScroll(); });

  function closeCfg() {
    st.resetArmed = false;
    st.backupSub = null;
    document.removeEventListener('keydown', onKey, true);
    const backdrop = document.getElementById('ytpt-cfg-backdrop');
    if (backdrop) {
      backdrop.remove();
      unlockPageScroll();
    }
    document.getElementById('ytpt-cfg-style')?.remove();
    if (lastCfgTrigger && lastCfgTrigger.isConnected) lastCfgTrigger.focus?.();
    lastCfgTrigger = null;
  }
  function onKey(e) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      st.resetArmed = false;
      const active = document.activeElement;
      if (active && active.id === 'ytpt-backup' && active.value.trim()) {
        document.querySelector('#ytpt-cfg-panel [aria-label="Close"]')?.focus();
        return;
      }
      if (st.view === 'options') { st.view = 'sub'; render(); }
      else if (st.view === 'reapply') { if (st.openedFrom === 'settings') { st.view = 'home'; render(); } else closeCfg(); }
      else if (st.view === 'backup' && st.backupSub) { st.backupSub = null; render(); }
      else if (st.view === 'sub' || st.view === 'backup') { st.view = 'home'; st.backupSub = null; render(); }
      else closeCfg();
      return;
    }
    if (e.key !== 'Tab') return;
    const panel = document.getElementById('ytpt-cfg-panel');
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
  function hdr(title, onBack, crumb) {
    const h = document.createElement('div');
    h.className = 'ytp-head';
    if (onBack) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'ytp-icon'; b.setAttribute('aria-label', 'Back'); b.textContent = '\u2190';
      b.addEventListener('click', () => { st.resetArmed = false; onBack(); }); h.append(b);
    } else { const sp = document.createElement('span'); sp.className = 'ytp-spacer'; h.append(sp); }
    const w = document.createElement('div'); w.className = 'ytp-title-wrap';
    if (crumb) { const c = document.createElement('span'); c.className = 'ytp-crumb'; c.textContent = crumb; w.append(c); }
    const h2 = document.createElement('h2'); h2.textContent = title; w.append(h2);
    const x = document.createElement('button'); x.type = 'button'; x.className = 'ytp-icon'; x.setAttribute('aria-label', 'Close'); x.textContent = '\u00d7';
    x.addEventListener('click', closeCfg); h.append(w, x); return h;
  }
  function btnRow(label, val, onClick, opts = {}) {
    const b = document.createElement('button'); b.type = 'button';
    if (opts.disabled) b.disabled = true;
    if (opts.pressed !== undefined) b.setAttribute('aria-pressed', opts.pressed ? 'true' : 'false');
    const n = document.createElement('span'); n.textContent = label; b.append(n);
    if (val !== undefined) { const v = document.createElement('span'); v.className = 'ytp-val'; v.textContent = val; b.append(v); }
    if (opts.chevron) { const c = document.createElement('span'); c.className = 'ytp-chev'; c.textContent = '\u203a'; b.append(c); }
    if (opts.checked) { const ck = document.createElement('span'); ck.className = 'ytp-check'; ck.textContent = '\u2713'; b.append(ck); }
    b.addEventListener('click', () => { if (!opts.keepArmed) st.resetArmed = false; onClick(); });
    return b;
  }
  function render() {
    const panel = document.getElementById('ytpt-cfg-panel');
    if (!panel) return;
    panel.textContent = '';
    const body = document.createElement('div'); body.className = 'ytp-body';
    if (st.view === 'home') {
      panel.append(hdr('YouTube: Playlist Tools'), body);
      const d = document.createElement('p'); d.className = 'ytp-desc'; d.textContent = 'Manage Watch Later, Normal Playlists, Liked Videos, and Watch Page length.';
      body.append(d, document.createElement('hr'));
      const on = enabled();
      body.append(btnRow('Enabled', on ? 'On' : 'Off', () => { put('ytpt.on', !on); render(); }, { pressed: on }));
      const g = document.createElement('div'); g.className = on ? 'ytp-group' : 'ytp-group is-disabled';
      const s = document.createElement('div'); s.className = 'ytp-section'; s.textContent = 'Sub-sections'; g.append(s);
      for (const sub of SUBSECTIONS) g.append(btnRow(sub.title, sub.summary(), () => { st.view = 'sub'; st.sub = sub.id; render(); }, { chevron: true, disabled: !on }));
      body.append(g, document.createElement('hr'));
      body.append(btnRow('Backup', undefined, () => { st.view = 'backup'; st.backupSub = null; render(); }, { chevron: true }));
      body.append(btnRow('Reapply Settings', 'Checkpoint', () => { st.view = 'reapply'; st.openedFrom = 'settings'; st.reapplied = false; st.reappliedAt = ''; render(); }, { chevron: true }));
      const r = btnRow(st.resetArmed ? 'Click again to reset Playlist Tools' : 'Reset Playlist Tools', undefined, () => {
        if (!st.resetArmed) { st.resetArmed = true; render(); return; }
        st.resetArmed = false;
        if (typeof GM_deleteValue === 'function') {
          GM_deleteValue('ytpt.on');
          for (const sub of SUBSECTIONS) for (const row of sub.rows) GM_deleteValue(row.key);
        }
        document.dispatchEvent(new CustomEvent('ytpt-change'));
        render();
      }, { keepArmed: true });
      r.className = st.resetArmed ? 'ytp-reset is-armed' : 'ytp-reset';
      body.append(r); return;
    }
    if (st.view === 'reapply') {
      closeReapplyFloat();
      const fromSettings = st.openedFrom === 'settings';
      const applied = st.reapplied === true;
      const snap = reapplySnapshot();
      panel.append(hdr('Reapply Settings', fromSettings ? () => { st.view = 'home'; render(); } : null, fromSettings ? 'Playlist Tools' : ''));
      const rBody = document.createElement('div');
      rBody.className = 'ytp-ra-body';
      rBody.append(...buildReapplySections(snap, applied, st.reappliedAt));
      const foot = document.createElement('div');
      foot.className = 'ytp-ra-foot';
      if (applied) {
        const cBtn = document.createElement('button');
        cBtn.type = 'button'; cBtn.className = 'ytp-ra-btn'; cBtn.textContent = 'Close';
        cBtn.addEventListener('click', closeCfg);
        foot.append(cBtn);
      }
      const pBtn = document.createElement('button');
      pBtn.type = 'button'; pBtn.className = 'ytp-ra-btn is-primary';
      pBtn.textContent = applied ? 'Reapply again' : 'Reapply';
      pBtn.addEventListener('click', () => {
        document.dispatchEvent(new CustomEvent('ytpt-change'));
        st.reapplied = true;
        st.reappliedAt = raNowTime();
        render();
      });
      foot.append(pBtn);
      panel.append(rBody, foot);
      pBtn.focus();
      return;
    }
    if (st.view === 'backup') {
      const ALL_ROWS = SUBSECTIONS.flatMap((s) => s.rows);
      const GROUPS = [
        { id: 'module', label: 'Module Toggle', keys: ['ytpt.on'] },
        ...SUBSECTIONS.map((s) => ({ id: s.id, label: s.title, keys: s.rows.map((r) => r.key) })),
      ];
      const VALID_ROWS = new Map(ALL_ROWS.map((r) => [r.key, r]));
      const FROM_COL = {
        playlistToolsOn: 'ytpt.on', wlOn: 'ytpt.wlOn', normalOn: 'ytpt.normalOn', likedOn: 'ytpt.likedOn',
        playlistLength: 'ytpt.playlistLength', playlistClearMode: 'ytpt.clearMode', playlistWatchedThreshold: 'ytpt.watchedThreshold',
        playlistShowFilterBar: 'ytpt.showFilterBar', playlistShowDuration: 'ytpt.showDuration', playlistExportScope: 'ytpt.exportScope',
        playlistExportFormat: 'ytpt.exportFormat', playlistResolveTitles: 'ytpt.resolveTitles', playlistImportSkipExisting: 'ytpt.importSkipExisting',
        likedClearMode: 'ytlt.clearMode', likedWatchedThreshold: 'ytlt.watchedThreshold', likedExportFormat: 'ytlt.exportFormat',
        likedResolveTitles: 'ytlt.resolveTitles', likedShowDuration: 'ytlt.showDuration', likedShowFilterBar: 'ytlt.showFilterBar',
      };
      const fmtVal = (v) => (typeof v === 'boolean' ? (v ? 'On' : 'Off') : String(v));
      const validVal = (k, v) => {
        if (k === 'ytpt.on') return typeof v === 'boolean';
        const r = VALID_ROWS.get(k);
        if (!r) return false;
        if (r.type === 'toggle') return typeof v === 'boolean';
        if (typeof r.min === 'number' && typeof r.max === 'number') {
          return typeof v === 'number' && Number.isFinite(v) && v >= r.min && v <= r.max;
        }
        if (r.type === 'choice') return r.options.some(([opt]) => opt === v);
        return false;
      };
      const storedGroups = () => GROUPS.map((g) => ({
        ...g,
        entries: g.keys.map((k) => [k, GM_getValue(k)]).filter(([, v]) => v !== undefined),
      }));
      const scriptVer = (typeof GM_info === 'object' && GM_info && GM_info.script && GM_info.script.version) ? String(GM_info.script.version) : '2.9';
      const buildExport = (selIds, fmt) => {
        const gs = storedGroups().filter((g) => selIds.has(g.id));
        if (fmt === 'txt') {
          const lines = [`youtube-playlist-tools backup (${scriptVer})`, `Exported: ${new Date().toISOString()}`, ''];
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
        const payload = { script: 'youtube-playlist-tools', version: scriptVer, format: 1, exportedAt: new Date().toISOString(), settings };
        return fmt === 'compact' ? JSON.stringify(payload) : JSON.stringify(payload, null, 2);
      };
      const parseBackup = (text) => {
        let data;
        try { data = JSON.parse(text); } catch { return { error: 'That is not valid JSON.' }; }
        const settings = data && data.settings;
        if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return { error: 'That JSON has no settings object.' };
        const src = typeof data.script === 'string' ? data.script.trim() : '';
        const fromCol = src === 'youtube-custom-collection';
        if (src && src !== 'youtube-playlist-tools' && !fromCol) return { error: `This export belongs to "${src}".` };
        const valid = []; const skipped = [];
        for (const [rk, v] of Object.entries(settings)) {
          const k = fromCol ? (FROM_COL[rk] || '') : rk;
          if (k && validVal(k, v)) valid.push([k, v]);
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

      if (st.backupSub === 'export') {
        panel.append(hdr('Export', () => { st.backupSub = null; render(); }, 'Playlist Tools \u203a Backup'), body);
        const gs = storedGroups(); const sel = new Set(gs.map((g) => g.id));
        const card = document.createElement('div'); card.className = 'ytp-bk-card';
        const fmtField = document.createElement('div'); fmtField.className = 'ytp-bk-field';
        const fmtLab = document.createElement('label'); fmtLab.htmlFor = 'ytpt-export-format'; fmtLab.textContent = 'Format';
        const fmtSel = document.createElement('select'); fmtSel.id = 'ytpt-export-format'; fmtSel.className = 'ytp-bk-select';
        for (const [v, t] of [['json', 'JSON (Formatted)'], ['compact', 'JSON (Compact)'], ['txt', 'Plain text summary (.txt)']]) { const o = document.createElement('option'); o.value = v; o.textContent = t; fmtSel.append(o); }
        fmtField.append(fmtLab, fmtSel);
        const hd = document.createElement('div'); hd.className = 'ytp-bk-head';
        const ti = document.createElement('span'); ti.className = 'ytp-bk-title'; ti.textContent = 'Select sections';
        const tg = document.createElement('button'); tg.type = 'button'; tg.className = 'ytp-bk-link'; tg.textContent = 'Deselect all';
        hd.append(ti, tg);
        const acts = document.createElement('div'); acts.className = 'ytp-bk-actions';
        const copyBtn = document.createElement('button'); copyBtn.id = 'ytpt-export-copy'; copyBtn.type = 'button'; copyBtn.className = 'ytp-bk-btn'; copyBtn.textContent = 'Copy';
        const dlBtn = document.createElement('button'); dlBtn.id = 'ytpt-export-download'; dlBtn.type = 'button'; dlBtn.className = 'ytp-bk-btn is-primary'; dlBtn.textContent = 'Download .json';
        acts.append(copyBtn, dlBtn);
        const status = document.createElement('p'); status.className = 'ytp-status'; status.setAttribute('role', 'status');
        const sync = () => { tg.textContent = sel.size === gs.length ? 'Deselect all' : 'Select all'; copyBtn.disabled = sel.size === 0; dlBtn.disabled = sel.size === 0; dlBtn.textContent = fmtSel.value === 'txt' ? 'Download .txt' : 'Download .json'; };
        const listEl = makeList(gs, sel, sync, 'ytpt-exp');
        tg.addEventListener('click', () => { const all = sel.size !== gs.length; sel.clear(); if (all) for (const g of gs) sel.add(g.id); for (const cb of listEl.querySelectorAll('input[type="checkbox"]')) cb.checked = all; sync(); });
        fmtSel.addEventListener('change', sync);
        let ct = 0;
        copyBtn.addEventListener('click', async () => { clearTimeout(ct); try { await navigator.clipboard.writeText(buildExport(sel, fmtSel.value)); copyBtn.textContent = 'Copied'; status.textContent = ''; ct = setTimeout(() => { if (copyBtn.isConnected) copyBtn.textContent = 'Copy'; }, 1500); } catch { status.textContent = 'Clipboard blocked. Use Download instead.'; } });
        let dt = 0;
        dlBtn.addEventListener('click', () => { clearTimeout(dt); const ext = fmtSel.value === 'txt' ? 'txt' : 'json'; const blob = new Blob([buildExport(sel, fmtSel.value)], { type: ext === 'txt' ? 'text/plain' : 'application/json' }); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `youtube-playlist-tools-${new Date().toISOString().slice(0, 10)}.${ext}`; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); dlBtn.textContent = 'Downloaded'; dt = setTimeout(() => { if (dlBtn.isConnected) sync(); }, 1500); });
        card.append(fmtField, hd, listEl, acts); body.append(card, status); sync(); fmtSel.focus(); return;
      }

      if (st.backupSub === 'import') {
        panel.append(hdr('Import', () => { st.backupSub = null; render(); }, 'Playlist Tools \u203a Backup'), body);
        const warn = document.createElement('div'); warn.className = 'ytp-bk-warn'; warn.textContent = 'Importing will replace the settings you check below. Unchecked sections stay untouched.';
        const srcCard = document.createElement('div'); srcCard.className = 'ytp-bk-card';
        const srcTitle = document.createElement('p'); srcTitle.className = 'ytp-bk-title'; srcTitle.textContent = 'Choose a backup source';
        const fileIn = document.createElement('input'); fileIn.id = 'ytpt-backup-file'; fileIn.type = 'file'; fileIn.accept = '.json,application/json'; fileIn.hidden = true; fileIn.style.display = 'none';
        const fRow = document.createElement('div'); fRow.className = 'ytp-bk-src';
        const fBtn = document.createElement('button'); fBtn.id = 'ytpt-backup-file-btn'; fBtn.type = 'button'; fBtn.className = 'ytp-bk-btn'; fBtn.textContent = 'Select .json file';
        const fName = document.createElement('span'); fName.className = 'ytp-bk-file-name';
        const fClr = document.createElement('button'); fClr.type = 'button'; fClr.className = 'ytp-bk-link'; fClr.textContent = 'Clear'; fClr.hidden = true;
        fRow.append(fBtn, fName, fClr);
        const pHead = document.createElement('div'); pHead.className = 'ytp-bk-head';
        const pLab = document.createElement('label'); pLab.htmlFor = 'ytpt-backup'; pLab.style.fontSize = '12px'; pLab.textContent = 'Or paste JSON';
        const pClr = document.createElement('button'); pClr.type = 'button'; pClr.className = 'ytp-bk-link'; pClr.textContent = 'Clear'; pClr.hidden = true;
        pHead.append(pLab, pClr);
        const box = document.createElement('textarea'); box.id = 'ytpt-backup'; box.className = 'ytp-textarea ytp-bk-ta'; box.spellcheck = false; box.placeholder = 'Paste exported JSON here';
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
          const imp = document.createElement('button'); imp.id = 'ytpt-import'; imp.type = 'button'; imp.className = 'ytp-bk-btn is-primary';
          const syncImp = () => { const c = gs.filter((g) => checked.has(g.id)).reduce((s, g) => s + g.entries.length, 0); ptg.textContent = checked.size === gs.length ? 'Deselect all' : 'Select all'; imp.disabled = checked.size === 0; imp.textContent = c ? `Apply ${c} checked setting${c === 1 ? '' : 's'}` : 'Select at least one section'; };
          const listEl = makeList(gs, checked, syncImp, 'ytpt-imp');
          ptg.addEventListener('click', () => { const all = checked.size !== gs.length; checked.clear(); if (all) for (const g of gs) checked.add(g.id); for (const cb of listEl.querySelectorAll('input[type="checkbox"]')) cb.checked = all; syncImp(); });
          imp.addEventListener('click', () => {
            if (!checked.size) return;
            const chosen = gs.filter((g) => checked.has(g.id));
            if (typeof GM_deleteValue === 'function') for (const g of chosen) for (const k of g.keys) GM_deleteValue(k);
            let applied = 0;
            for (const g of chosen) for (const [k, v] of g.entries) { GM_setValue(k, v); applied++; }
            document.dispatchEvent(new CustomEvent('ytpt-change')); drawMenu();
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

      panel.append(hdr('Backup', () => { st.view = 'home'; st.backupSub = null; render(); }, 'Playlist Tools'), body);
      const desc = document.createElement('p'); desc.className = 'ytp-desc'; desc.textContent = 'Export selected sections or preview and import a backup file or JSON text.';
      body.append(desc, document.createElement('hr'));
      const total = storedGroups().reduce((s, g) => s + g.entries.length, 0);
      body.append(
        btnRow('Export', total ? `${total} keys` : 'Defaults only', () => { st.backupSub = 'export'; render(); }, { chevron: true }),
        btnRow('Import', 'File or JSON', () => { st.backupSub = 'import'; render(); }, { chevron: true })
      );
      return;
    }
    const sub = SUBSECTIONS.find((x) => x.id === st.sub);
    if (!sub) { st.view = 'home'; render(); return; }
    if (st.view === 'sub') {
      panel.append(hdr(sub.title, () => { st.view = 'home'; render(); }, 'Playlist Tools'), body);
      const d = document.createElement('p'); d.className = 'ytp-desc'; d.textContent = sub.desc;
      body.append(d, document.createElement('hr'));
      for (const row of sub.rows) {
        if (row.type === 'toggle') {
          const on = get(row.key, row.def) === true;
          body.append(btnRow(row.label, on ? 'On' : 'Off', () => { put(row.key, !on); render(); }, { pressed: on }));
        } else {
          const cur = get(row.key, row.def);
          const hit = row.options.find(([v]) => v === cur);
          body.append(btnRow(row.label, hit ? hit[1] : String(cur), () => { st.view = 'options'; st.rowKey = row.key; render(); }, { chevron: true }));
        }
      }
      return;
    }
    const row = sub.rows.find((x) => x.key === st.rowKey);
    if (!row) { st.view = 'sub'; render(); return; }
    panel.append(hdr(row.label, () => { st.view = 'sub'; render(); }, `Playlist Tools \u203a ${sub.title}`), body);
    const cur = get(row.key, row.def);
    for (const [val, lbl] of row.options) {
      body.append(btnRow(lbl, undefined, () => { put(row.key, val); st.view = 'sub'; render(); }, { checked: val === cur }));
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
    document.getElementById('ytpt-ra-float')?.remove();
    document.getElementById('ytpt-ra-float-style')?.remove();
  }
  function raFloatKey(e) {
    if (e.key !== 'Escape' || document.getElementById('ytpt-cfg-backdrop')) return;
    closeReapplyFloat();
  }
  function openReapplyFloat() {
    if (document.getElementById('ytpt-cfg-backdrop')) closeCfg();
    document.dispatchEvent(new CustomEvent('ytpt-change'));
    closeReapplyFloat();
    const style = document.createElement('style'); style.id = 'ytpt-ra-float-style'; style.textContent = RA_FLOAT_CSS; document.head.append(style);
    const snap = reapplySnapshot();
    const box = document.createElement('aside'); box.id = 'ytpt-ra-float'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite');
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

  function openCfg(initialView = 'home', openedFrom = 'settings') {
    if (document.getElementById('ytpt-cfg-backdrop')) closeCfg();
    closeReapplyFloat();
    lastCfgTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    st.view = initialView; st.sub = null; st.rowKey = null; st.resetArmed = false; st.backupSub = null; st.openedFrom = openedFrom; st.reapplied = false; st.reappliedAt = '';
    const s = document.createElement('style'); s.id = 'ytpt-cfg-style'; s.textContent = CSS; document.head.append(s);
    const bd = document.createElement('div'); bd.id = 'ytpt-cfg-backdrop'; bd.addEventListener('mousedown', (e) => { if (e.target === bd) closeCfg(); });
    const p = document.createElement('div'); p.id = 'ytpt-cfg-panel'; p.setAttribute('role', 'dialog'); p.setAttribute('aria-modal', 'true'); p.setAttribute('aria-label', 'YouTube: Playlist Tools');
    bd.append(p); document.body.append(bd); lockPageScroll(); document.addEventListener('keydown', onKey, true); render();
    if (!p.contains(document.activeElement)) {
      p.querySelector('.ytp-body button:not([hidden]):not(:disabled), .ytp-ra-btn.is-primary, .ytp-head button')?.focus();
    }
  }
  let menuIds = [];
  function drawMenu() {
    if (typeof GM_registerMenuCommand !== 'function') return;
    if (menuIds.length && typeof GM_unregisterMenuCommand === 'function') {
      for (const id of menuIds) GM_unregisterMenuCommand(id);
      menuIds = [];
    }
    const settingsId = GM_registerMenuCommand('Settings', () => openCfg('home', 'settings'));
    if (settingsId !== undefined && settingsId !== null) menuIds.push(settingsId);

    const list = location.pathname === '/playlist' ? new URLSearchParams(location.search).get('list') : null;
    const isLiked = list === 'LL';
    const isWl = list === 'WL';
    const toolActive = enabled() && (isLiked
      ? get('ytpt.likedOn', true) !== false
      : isWl
        ? get('ytpt.wlOn', true) !== false
        : get('ytpt.wlOn', true) !== false || get('ytpt.normalOn', true) !== false);
    if (toolActive) {
      const label = isLiked ? 'Liked Videos Tools' : isWl ? 'Watch Later Tools' : 'Playlist Tools';
      const toolId = GM_registerMenuCommand(label, () => {
        document.dispatchEvent(new CustomEvent(isLiked ? 'ytpt-open-liked-tools' : 'ytpt-open-playlist-tools'));
      });
      if (toolId !== undefined && toolId !== null) menuIds.push(toolId);
    }

    const raId = GM_registerMenuCommand('Reapply Settings', () => openCfg('reapply', 'menu'));
    if (raId !== undefined && raId !== null) menuIds.push(raId);
    const raNowId = GM_registerMenuCommand('Reapply Settings Now', () => openReapplyFloat());
    if (raNowId !== undefined && raNowId !== null) menuIds.push(raNowId);
  }
  document.addEventListener('yt-navigate-finish', drawMenu);
  window.addEventListener('popstate', drawMenu);
  document.addEventListener('ytpt-change', drawMenu);
  drawMenu();
})();
