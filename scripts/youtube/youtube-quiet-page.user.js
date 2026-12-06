// ==UserScript==
// @name         YouTube: Quiet Page
// @namespace    https://github.com/Afadfath03/Userscript
// @version      2.11
// @description  Stops previews and paused prompts, hides Members-only/Premium cards, People Mentioned, and page/sidebar clutter on YouTube
// @author       Afadfath03
// @homepageURL  https://github.com/Afadfath03/Userscript
// @supportURL   https://github.com/Afadfath03/Userscript/issues
// @downloadURL  https://raw.githubusercontent.com/Afadfath03/Userscript/main/scripts/youtube/youtube-quiet-page.user.js
// @updateURL    https://raw.githubusercontent.com/Afadfath03/Userscript/main/scripts/youtube/youtube-quiet-page.user.js
// @icon         https://raw.githubusercontent.com/Afadfath03/Userscript/main/assets/icons/youtube/youtube-quiet-page.png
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
  // Embeds and live chat frames do not carry the page-level UI this script cleans up
  if (window.self !== window.top) return;

  const PROMPTS = [['yes', 'Yes'], ['no', 'No'], ['leave', 'Leave as-is']];
  const SUBSECTIONS = [
    {
      id: 'playback',
      title: 'Playback',
      desc: 'Stops thumbnail previews, end-screen overlays, ambient glow, and "Continue watching?" prompts.',
      rows: [
        { key: 'previews', label: 'Stop thumbnail previews', type: 'toggle', def: true },
        { key: 'endScreen', label: 'Hide end screen', type: 'toggle', def: true, cls: 'ytqp-end' },
        { key: 'ambient', label: 'Disable ambient mode', type: 'toggle', def: true, cls: 'ytqp-ambient' },
        { key: 'answer', label: 'Dismiss paused prompt', type: 'choice', def: 'yes', options: PROMPTS },
      ],
    },
    {
      id: 'feed',
      title: 'Feed & Cards',
      desc: 'Hides Members-only/Premium cards, People Mentioned, Shorts shelves, and feed clutter.',
      rows: [
        { key: 'membersOnly', label: 'Hide Members-only & Premium', type: 'toggle', def: true },
        { key: 'peopleMentioned', label: 'Hide People Mentioned', type: 'toggle', def: true },
        { key: 'shorts', label: 'Hide Shorts shelves', type: 'toggle', def: false, cls: 'ytqp-shorts' },
        { key: 'chips', label: 'Hide filter chips', type: 'toggle', def: false, cls: 'ytqp-chips' },
        { key: 'posts', label: 'Hide community posts', type: 'toggle', def: false, cls: 'ytqp-posts' },
        { key: 'nudges', label: 'Hide feed nudges', type: 'toggle', def: false, cls: 'ytqp-nudges' },
        { key: 'promos', label: 'Hide promo banners', type: 'toggle', def: false, cls: 'ytqp-promos' },
      ],
    },
    {
      id: 'watch',
      title: 'Watch & Channel',
      desc: 'Hides optional panels on watch and channel pages.',
      rows: [
        { key: 'comments', label: 'Hide comments', type: 'toggle', def: false, cls: 'ytqp-comments' },
        { key: 'chat', label: 'Hide live chat', type: 'toggle', def: false, cls: 'ytqp-chat' },
        { key: 'merch', label: 'Hide merch shelf', type: 'toggle', def: false, cls: 'ytqp-merch' },
        { key: 'donation', label: 'Hide donation shelves', type: 'toggle', def: false, cls: 'ytqp-donation' },
        { key: 'clarification', label: 'Hide info panels', type: 'toggle', def: false, cls: 'ytqp-clarification' },
        { key: 'infoPanels', label: 'Hide large info panels', type: 'toggle', def: false, cls: 'ytqp-info-panels' },
        { key: 'playlist', label: 'Hide playlist panel', type: 'toggle', def: false, cls: 'ytqp-playlist' },
        { key: 'channelVideo', label: 'Hide channel featured video', type: 'toggle', def: false, cls: 'ytqp-channel-video' },
        { key: 'suggested', label: 'Hide player suggestion bubble', type: 'toggle', def: false, cls: 'ytqp-suggested' },
        { key: 'miniplayer', label: 'Hide miniplayer', type: 'toggle', def: false, cls: 'ytqp-miniplayer' },
      ],
    },
    {
      id: 'sidebar',
      title: 'Sidebar',
      desc: 'Hides individual sections in the left navigation drawer.',
      rows: [
        { key: 'shortsEntry', label: 'Hide Shorts entry', type: 'toggle', def: false, cls: 'ytqp-shorts-entry' },
        { key: 'sidebarYou', label: 'Hide You section', type: 'toggle', def: false, cls: 'ytqp-sidebar-you' },
        { key: 'sidebarSubscriptions', label: 'Hide Subscriptions section', type: 'toggle', def: false, cls: 'ytqp-sidebar-subs' },
        { key: 'sidebarExplore', label: 'Hide Explore section', type: 'toggle', def: false, cls: 'ytqp-sidebar-explore' },
        { key: 'sidebarMore', label: 'Hide More from YouTube', type: 'toggle', def: false, cls: 'ytqp-sidebar-more' },
        { key: 'sidebarFooter', label: 'Hide sidebar footer', type: 'toggle', def: false, cls: 'ytqp-sidebar-footer' },
      ],
    },
  ];

  const ALL_ROWS = SUBSECTIONS.flatMap((s) => s.rows);
  const DEFAULTS = new Map(ALL_ROWS.map((row) => [row.key, row.def]));
  const get = (key, fallback) => {
    const v = GM_getValue(`ytqp.${key}`, fallback);
    return v === undefined || v === null ? fallback : v;
  };
  const put = (key, value) => GM_setValue(`ytqp.${key}`, value);
  const enabled = () => get('on', true) === true;
  const flag = (key) => enabled() && get(key, DEFAULTS.get(key) === true) === true;
  const promptMode = () => {
    const v = get('answer', 'yes');
    return PROMPTS.some(([val]) => val === v) ? v : 'yes';
  };
  const isRowActive = (r) =>
    r.type === 'choice' ? promptMode() !== 'leave' : get(r.key, r.def) === true;
  const subSummary = (sub) => `${sub.rows.filter(isRowActive).length} of ${sub.rows.length} on`;
  const squash = (s) => s.replace(/\s+/g, ' ').trim().toLowerCase();

  // ---------- CSS rules ----------

  const MEMBER_MARK = 'data-ytqp-member-off';
  const PEOPLE_MARK = 'data-ytqp-people-off';
  const pageStyle = document.createElement('style');
  pageStyle.id = 'ytqp-quiet';
  pageStyle.textContent =
    `[${MEMBER_MARK}],[${PEOPLE_MARK}]{display:none!important}` +
    'html.ytqp-end .ytp-ce-element,html.ytqp-end .ytp-videowall-still,html.ytqp-end .ytp-endscreen-content{display:none!important}' +
    'html.ytqp-ambient #cinematics{display:none!important}' +
    'html.ytqp-shorts ytd-reel-shelf-renderer,' +
    'html.ytqp-shorts ytd-rich-section-renderer:has(ytd-reel-shelf-renderer),' +
    'html.ytqp-shorts ytd-rich-section-renderer:has(a[href*="/shorts/"],a[data-ytc-shorts-href],a[data-ytgc-shorts-href],a[data-ytsc-shorts-href]){display:none!important}' +
    'html.ytqp-comments ytd-comments#comments{display:none!important}' +
    'html.ytqp-chat ytd-live-chat-frame#chat{display:none!important}' +
    'html.ytqp-promos ytd-mealbar-promo-renderer,' +
    'html.ytqp-promos ytd-statement-banner-renderer,' +
    'html.ytqp-promos ytd-banner-promo-renderer{display:none!important}' +
    'html.ytqp-merch #merch-shelf,html.ytqp-merch ytd-merch-shelf-renderer{display:none!important}' +
    'html.ytqp-shorts-entry ytd-guide-entry-renderer:has(a[href="/shorts/"]),' +
    'html.ytqp-shorts-entry ytd-mini-guide-entry-renderer:has(a[href="/shorts/"]){display:none!important}' +
    'html.ytqp-donation ytd-donation-shelf-renderer{display:none!important}' +
    'html.ytqp-chips ytd-feed-filter-chip-bar-renderer{display:none!important}' +
    'html.ytqp-posts ytd-post-renderer,' +
    'html.ytqp-posts ytd-rich-item-renderer:has(ytd-post-renderer){display:none!important}' +
    'html.ytqp-clarification ytd-clarification-renderer{display:none!important}' +
    'html.ytqp-playlist ytd-playlist-panel-renderer{display:none!important}' +
    'html.ytqp-nudges ytd-feed-nudge-renderer{display:none!important}' +
    'html.ytqp-channel-video ytd-channel-video-player-renderer{display:none!important}' +
    'html.ytqp-suggested .ytp-suggested-action{display:none!important}' +
    'html.ytqp-info-panels ytd-info-panel-container-renderer{display:none!important}' +
    'html.ytqp-miniplayer ytd-miniplayer{display:none!important}' +
    'html.ytqp-sidebar-you ytd-guide-collapsible-section-entry-renderer:has(a[href="/feed/you"],a[href="/feed/history"]),' +
    'html.ytqp-sidebar-you ytd-guide-section-renderer:not(:has(a[href="/"])):has(a[href="/feed/history"],a[href="/feed/playlists"]){display:none!important}' +
    'html.ytqp-sidebar-subs ytd-guide-collapsible-section-entry-renderer:has(a[href="/feed/subscriptions"]),' +
    'html.ytqp-sidebar-subs ytd-guide-section-renderer:not(:has(a[href="/"])):has(a[href="/feed/channels"],a[href="/feed/subscriptions"]){display:none!important}' +
    'html.ytqp-sidebar-explore ytd-guide-section-renderer:has(a[href^="/feed/storefront"],a[href="/gaming"],a[href="/feed/trending"],a[href="/feed/explore"],a[href="/channel/UC-9-kyTW8ZkZNDHQJ6FgpwQ"],a[href="/podcasts"],a[href="/feed/courses_destination"]){display:none!important}' +
    'html.ytqp-sidebar-more ytd-guide-section-renderer:has(a[href^="/premium"],a[href*="music.youtube.com"],a[href*="youtubekids.com"],a[href*="tv.youtube.com"],a[href="/new"]){display:none!important}' +
    'html.ytqp-sidebar-footer ytd-guide-renderer #footer{display:none!important}';
  document.documentElement.append(pageStyle);

  // ---------- thumbnail previews ----------

  let paused = new WeakMap();
  document.addEventListener(
    'playing',
    (event) => {
      if (!flag('previews')) return;
      const video = event.target;
      if (!(video instanceof HTMLVideoElement)) return;
      if (!video.closest('ytd-thumbnail, yt-thumbnail-view-model, ytd-playlist-thumbnail, ytd-video-preview, #inline-preview-player')) return;
      const src = video.getAttribute('src') || video.currentSrc || video.src || '';
      const now = Date.now();
      const prev = paused.get(video);
      const attempts = prev && prev.src === src && now - prev.at < 2000 ? prev.count : 0;
      if (attempts >= 3) return;
      paused.set(video, { count: attempts + 1, src, at: now });
      video.pause();
    },
    true
  );

  // ---------- members-only & premium ----------

  const MEMBER_LABELS = new Set(['members only', 'premium', 'khusus anggota', 'youtube featured']);
  const BADGE = 'yt-badge-shape, badge-shape, ytd-badge-supported-renderer';
  const OUTER_CARD = [
    'ytd-rich-item-renderer',
    'ytd-video-renderer',
    'ytd-compact-video-renderer',
    'ytd-grid-video-renderer',
    'ytd-playlist-video-renderer',
    'ytd-playlist-panel-video-renderer',
  ].join(',');
  // Home feed wraps yt-lockup-view-model inside ytd-rich-item-renderer; prefer the outer wrapper so the grid slot collapses too
  const cardOf = (el) => el.closest(OUTER_CARD) || el.closest('yt-lockup-view-model');
  const hiddenCards = new Map();

  function videoIdOf(card) {
    const link = card.querySelector('a[href*="/watch?"], a[href*="/shorts/"]');
    if (!link) return '';
    const url = link.getAttribute('href') || '';
    if (url.includes('/shorts/')) return url.split('/shorts/')[1].split(/[?&/]/)[0];
    const match = url.match(/[?&]v=([^&]+)/);
    return match ? match[1] : '';
  }

  function unhideCard(card) {
    card.removeAttribute(MEMBER_MARK);
    hiddenCards.delete(card);
  }

  function clearMemberCards() {
    for (const card of [...hiddenCards.keys()]) unhideCard(card);
  }

  function judgeCard(card) {
    if (!flag('membersOnly')) {
      unhideCard(card);
      return;
    }
    const shouldHide = [...card.querySelectorAll(BADGE)].some((b) => MEMBER_LABELS.has(squash(b.textContent)));
    const id = videoIdOf(card);
    if (shouldHide) {
      card.setAttribute(MEMBER_MARK, id);
      hiddenCards.set(card, id);
    } else {
      unhideCard(card);
    }
  }

  function resyncCards() {
    for (const [card, id] of [...hiddenCards]) {
      if (!card.isConnected) {
        hiddenCards.delete(card);
        continue;
      }
      if (videoIdOf(card) !== id) judgeCard(card);
    }
  }

  function scanMembers(root) {
    if (!flag('membersOnly') || !root || !root.isConnected) return;
    const cards = new Set();
    for (const badge of root.querySelectorAll(BADGE)) {
      const card = cardOf(badge);
      if (card) cards.add(card);
    }
    if (root.matches && root.matches(BADGE)) {
      const card = cardOf(root);
      if (card) cards.add(card);
    }
    for (const card of cards) judgeCard(card);
  }

  // ---------- people mentioned ----------

  const PEOPLE_PHRASES = [
    'these people are mentioned in the video',
    'orang-orang ini disebutkan dalam video',
  ].map(squash);
  const STOP_TAGS = new Set(['BODY', 'YTD-APP', 'YTD-WATCH-FLEXY', 'YTD-WATCH-GRID']);
  const STOP_IDS = new Set(['below', 'primary', 'columns']);
  const hiddenPeople = new Set();

  function clearPeople() {
    for (const node of [...hiddenPeople]) node.removeAttribute(PEOPLE_MARK);
    hiddenPeople.clear();
  }

  function hidePeopleFrom(start) {
    const own = squash(start.textContent).length;
    let node = start;
    while (node.parentElement) {
      const p = node.parentElement;
      if (STOP_TAGS.has(p.tagName) || STOP_IDS.has(p.id)) break;
      if (squash(p.textContent).length > own + 400) break;
      node = p;
    }
    node.setAttribute(PEOPLE_MARK, '');
    hiddenPeople.add(node);
  }

  function locatePeople(root) {
    let all;
    try { all = squash(root.textContent || ''); } catch { return null; }
    if (!PEOPLE_PHRASES.some((p) => all.includes(p))) return null;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      if (PEOPLE_PHRASES.some((p) => squash(n.nodeValue || '').includes(p))) return n.parentElement;
    }
    return null;
  }

  function scanPeople(root) {
    if (!flag('peopleMentioned') || location.pathname !== '/watch' || !root || !root.isConnected) return;
    const target = locatePeople(root);
    if (target) hidePeopleFrom(target);
  }

  // ---------- dismiss paused prompt ----------

  const PROMPT_PHRASES = [
    'video paused. continue watching?',
    'video dijeda. lanjutkan menonton?',
    'are you still watching?',
    'apakah anda masih menonton?',
  ];
  const YES_LABELS = new Set(['yes', 'ya', 'continue watching', 'lanjutkan menonton', 'resume']);
  const NO_LABELS = new Set(['no', 'tidak', 'not now', 'bukan sekarang']);
  const DIALOG = 'yt-confirm-dialog-renderer, yt-confirm-dialog-view-model, tp-yt-paper-dialog';
  const DIALOG_BTN = 'yt-button-renderer button, button, tp-yt-paper-button';
  const PROMPT_DONE = 'data-ytqp-paused-done';
  const isPromptVisible = (el) => el.getClientRects().length > 0;

  function answerDialog(dialog) {
    if (!enabled()) return;
    if (dialog.parentElement && dialog.parentElement.closest(DIALOG)) return;
    if (dialog.hasAttribute(PROMPT_DONE) || !isPromptVisible(dialog)) return;
    const choice = promptMode();
    if (choice === 'leave') return;
    const text = squash(dialog.textContent || '');
    if (!PROMPT_PHRASES.some((p) => text.includes(p))) return;
    const wanted = choice === 'yes' ? YES_LABELS : NO_LABELS;
    let btn = [...dialog.querySelectorAll(DIALOG_BTN)].find((b) => wanted.has(squash(b.textContent)));
    if (!btn) btn = [...dialog.querySelectorAll('yt-button-renderer')].find((b) => wanted.has(squash(b.textContent)));
    if (!btn) return;
    dialog.setAttribute(PROMPT_DONE, '');
    btn.click();
  }

  function scanPrompts(root = document) {
    for (const done of document.querySelectorAll(`[${PROMPT_DONE}]`)) {
      if (!isPromptVisible(done)) done.removeAttribute(PROMPT_DONE);
    }
    if (!enabled() || promptMode() === 'leave' || location.pathname !== '/watch') return;
    if (root.matches && root.matches(DIALOG)) answerDialog(root);
    if (typeof root.querySelectorAll === 'function') {
      for (const dialog of root.querySelectorAll(DIALOG)) answerDialog(dialog);
    }
  }

  // ---------- shared observer ----------

  const queue = new Set();
  let raf = 0;

  function flush() {
    raf = 0;
    const batch = [...queue];
    queue.clear();
    if (flag('membersOnly')) resyncCards();
    for (const node of batch) {
      if (!node.isConnected) continue;
      if (flag('membersOnly')) scanMembers(node);
      if (flag('peopleMentioned')) scanPeople(node);
      if (enabled() && promptMode() !== 'leave') scanPrompts(node);
    }
  }

  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'childList') {
        for (const n of m.addedNodes) if (n.nodeType === 1) queue.add(n);
      } else if (m.type === 'characterData') {
        const el = m.target.parentElement;
        if (el && el.closest(BADGE)) {
          const c = cardOf(el);
          if (c) queue.add(c);
        }
      } else if (m.type === 'attributes' && m.attributeName === 'href') {
        const c = m.target instanceof Element ? cardOf(m.target) : null;
        if (c) queue.add(c);
      }
    }
    if (queue.size && !raf) raf = requestAnimationFrame(flush);
  }).observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['href'] });

  setInterval(() => {
    if (document.body) scanPrompts(document.body);
  }, 1000);

  function apply() {
    paused = new WeakMap();
    const root = document.documentElement;
    for (const row of ALL_ROWS) {
      if (row.cls) root.classList.toggle(row.cls, flag(row.key));
    }
    if (flag('membersOnly')) {
      resyncCards();
      if (document.body) scanMembers(document.body);
    } else {
      clearMemberCards();
    }
    clearPeople();
    if (flag('peopleMentioned')) {
      if (document.body) scanPeople(document.body);
    }
    if (document.body) scanPrompts(document.body);
  }

  document.addEventListener('yt-navigate-finish', () => {
    paused = new WeakMap();
    if (flag('membersOnly')) {
      resyncCards();
      if (document.body) scanMembers(document.body);
    }
    clearPeople();
    if (flag('peopleMentioned') && document.body) scanPeople(document.body);
  });

  // ---------- panel ----------

  const PANEL_CSS = `
#ytqp-backdrop{position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.5)}
#ytqp-panel,#ytqp-panel *{box-sizing:border-box}
#ytqp-panel{width:clamp(320px,88vw,420px);height:min(76dvh,560px);display:flex;flex-direction:column;overflow:hidden;border-radius:14px;background:var(--yt-spec-base-background,#fff);color:var(--yt-spec-text-primary,#0f0f0f);box-shadow:0 16px 40px rgba(0,0,0,.45);font-family:Roboto,Arial,sans-serif}
#ytqp-panel:focus{outline:none}
#ytqp-panel .ytp-head{flex:0 0 auto;display:grid;grid-template-columns:36px 1fr 36px;align-items:center;gap:6px;padding:10px 12px 8px;border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.2))}
#ytqp-panel .ytp-title-wrap{min-width:0;text-align:center}
#ytqp-panel .ytp-crumb{display:block;font-size:11px;line-height:1.25;color:var(--yt-spec-text-secondary,#606060);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytqp-panel h2{margin:0;font-size:15px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytqp-panel .ytp-spacer{width:36px;height:36px}
#ytqp-panel .ytp-icon{width:36px;height:36px;min-height:36px;padding:0;justify-content:center;border-radius:50%;font-size:18px}
#ytqp-panel .ytp-body{flex:1 1 auto;overflow-y:auto;overscroll-behavior:contain;padding:8px 0 12px}
#ytqp-panel .ytp-desc{margin:4px 16px 8px;font-size:12.5px;line-height:1.45;color:var(--yt-spec-text-secondary,#606060)}
#ytqp-panel .ytp-section{padding:10px 16px 4px;font-size:12px;font-weight:600;color:var(--yt-spec-text-secondary,#606060);text-transform:uppercase;letter-spacing:.03em}
#ytqp-panel hr{margin:6px 0;border:0;border-top:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.2))}
#ytqp-panel button{display:flex;align-items:center;gap:10px;width:100%;min-height:44px;padding:0 16px;border:0;background:none;color:inherit;font:inherit;font-size:14px;text-align:left;cursor:pointer}
#ytqp-panel button:hover:not(:disabled){background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.1))}
#ytqp-panel button:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#065fd4);outline-offset:-2px}
#ytqp-panel .ytp-group.is-disabled{opacity:.42;pointer-events:none;user-select:none}
#ytqp-panel .ytp-val{margin-left:auto;font-size:13px;color:var(--yt-spec-text-secondary,#606060)}
#ytqp-panel .ytp-chev{font-size:16px;opacity:.6}
#ytqp-panel .ytp-check{margin-left:auto;font-weight:700;color:var(--yt-spec-call-to-action,#3ea6ff)}
#ytqp-panel .ytp-reset{color:var(--yt-spec-text-secondary,#606060);font-size:13px}
#ytqp-panel .ytp-reset.is-armed{color:#e05a52;font-weight:500}
#ytqp-panel .ytp-label{display:block;margin:8px 16px 4px;font-size:12px;color:var(--yt-spec-text-secondary,#606060)}
#ytqp-panel .ytp-textarea{display:block;width:calc(100% - 32px);min-height:110px;margin:0 16px 8px;padding:8px 10px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.32));border-radius:8px;background:transparent;color:inherit;font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;resize:vertical;box-sizing:border-box}
#ytqp-panel .ytp-textarea:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#065fd4);outline-offset:-1px}
#ytqp-panel .ytp-import{display:block;width:calc(100% - 32px);margin:4px 16px 6px;padding:9px 14px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.32));border-radius:8px;background:transparent;color:inherit;font:inherit;text-align:center;cursor:pointer}
#ytqp-panel .ytp-import:hover:not(:disabled){background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.1))}
#ytqp-panel .ytp-import:disabled{opacity:.45;cursor:not-allowed}
#ytqp-panel .ytp-status{margin:4px 16px 10px;min-height:16px;font-size:12px;color:var(--yt-spec-text-secondary,#606060)}
#ytqp-panel .ytp-bk-card{margin:10px 14px;padding:12px 14px;border-radius:12px;background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.08));border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.18));display:flex;flex-direction:column;gap:10px}
#ytqp-panel .ytp-bk-title{margin:0;font-size:13.5px;font-weight:600}
#ytqp-panel .ytp-bk-warn{margin:10px 14px 2px;padding:10px 12px;border-radius:8px;border-left:3px solid #f9ab00;background:rgba(249,171,0,.12);font-size:12.5px;line-height:1.45}
#ytqp-panel .ytp-bk-field{display:flex;flex-direction:column;gap:4px}
#ytqp-panel .ytp-bk-field label{font-size:12px;color:var(--yt-spec-text-secondary,#606060)}
#ytqp-panel .ytp-bk-select{width:100%;min-height:36px;padding:6px 10px;border-radius:8px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.32));background:var(--yt-spec-base-background,#121212);color:inherit;font:inherit;font-size:13px;cursor:pointer}
#ytqp-panel .ytp-bk-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
#ytqp-panel .ytp-bk-link{width:auto;min-height:28px;padding:0 8px;border-radius:6px;font-size:12px;color:var(--yt-spec-call-to-action,#3ea6ff)}
#ytqp-panel button[hidden]{display:none}
#ytqp-panel .ytp-bk-list{display:flex;flex-direction:column;gap:4px}
#ytqp-panel .ytp-bk-item{border-radius:8px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.16));background:var(--yt-spec-base-background,rgba(0,0,0,.12))}
#ytqp-panel .ytp-bk-irow{display:flex;align-items:center;gap:8px;padding:6px 10px}
#ytqp-panel .ytp-bk-ilabel{flex:1 1 auto;min-width:0;display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer}
#ytqp-panel input[type="checkbox"].ytp-bk-cb{display:inline-block;flex:0 0 auto;width:16px;height:16px;margin:0;accent-color:var(--yt-spec-call-to-action,#3ea6ff);cursor:pointer}
#ytqp-panel .ytp-bk-cnt{margin-left:auto;font-size:12px;color:var(--yt-spec-text-secondary,#606060);font-variant-numeric:tabular-nums}
#ytqp-panel .ytp-bk-exp{width:28px;min-height:28px;padding:0;justify-content:center;border-radius:6px;font-size:13px;color:var(--yt-spec-text-secondary,#606060)}
#ytqp-panel .ytp-bk-det{padding:6px 12px 8px 34px;border-top:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.12));font-size:12px;line-height:1.45;color:var(--yt-spec-text-secondary,#606060);word-break:break-word}
#ytqp-panel .ytp-bk-det[hidden]{display:none}
#ytqp-panel .ytp-bk-actions{display:flex;gap:8px}
#ytqp-panel .ytp-bk-btn{flex:1 1 0;min-height:38px;padding:0 14px;border-radius:20px;justify-content:center;font-size:13px;font-weight:500;background:var(--yt-spec-10-percent-layer,rgba(128,128,128,.18))}
#ytqp-panel .ytp-bk-btn.is-primary{background:var(--yt-spec-call-to-action,#3ea6ff);color:#0f0f0f}
#ytqp-panel .ytp-bk-btn:disabled{opacity:.45;cursor:not-allowed}
#ytqp-panel .ytp-bk-src{display:flex;align-items:center;gap:8px}
#ytqp-panel .ytp-bk-file-name{flex:1 1 auto;min-width:0;font-size:12px;color:var(--yt-spec-text-secondary,#606060);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytqp-panel .ytp-bk-ta{width:100%;margin:0}
#ytqp-panel .ytp-bk-ta:disabled{opacity:.45;cursor:not-allowed}
#ytqp-panel .ytp-bk-hint{margin:0;font-size:12px;color:var(--yt-spec-text-secondary,#606060)}
#ytqp-panel .ytp-bk-err{margin:0;font-size:12px;color:#e05a52}
#ytqp-panel .ytp-ra-body{flex:1 1 auto;overflow-y:auto;overscroll-behavior:contain;padding:14px 16px 16px;display:flex;flex-direction:column;gap:14px}
#ytqp-panel .ytp-ra-banner{display:flex;align-items:flex-start;gap:10px;padding:11px 13px;border-radius:10px;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.22));background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.08))}
#ytqp-panel .ytp-ra-banner.is-applied{border-color:rgba(43,166,64,.35);background:rgba(43,166,64,.12)}
#ytqp-panel .ytp-ra-banner.is-disabled{border-color:rgba(62,166,255,.3);background:rgba(62,166,255,.1)}
#ytqp-panel .ytp-ra-icon{width:18px;height:18px;margin-top:2px;flex:0 0 auto;color:var(--yt-spec-call-to-action,#3ea6ff)}
#ytqp-panel .ytp-ra-banner.is-applied .ytp-ra-icon{color:#2ba640}
html:not([dark]) #ytqp-panel .ytp-ra-banner.is-applied .ytp-ra-icon{color:#137333}
#ytqp-panel .ytp-ra-btitle{margin:0;font-size:13.5px;font-weight:600;line-height:1.35}
#ytqp-panel .ytp-ra-bmeta{margin:2px 0 0;font-size:12px;color:var(--yt-spec-text-secondary,#606060);font-variant-numeric:tabular-nums}
#ytqp-panel .ytp-ra-sec{display:flex;flex-direction:column;gap:6px}
#ytqp-panel .ytp-ra-label{margin:0;font-size:12.5px;font-weight:600;color:var(--yt-spec-text-secondary,#606060)}
#ytqp-panel .ytp-ra-copy{margin:0;font-size:13px;line-height:1.5}
#ytqp-panel .ytp-ra-card{border-radius:10px;background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.08));border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.2));overflow:hidden}
#ytqp-panel .ytp-ra-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 12px;font-size:13px;border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.16))}
#ytqp-panel .ytp-ra-row:last-child{border-bottom:0}
#ytqp-panel .ytp-ra-name{font-weight:500}
#ytqp-panel .ytp-ra-val{font-size:12.5px;color:var(--yt-spec-text-secondary,#606060);text-align:right;font-variant-numeric:tabular-nums}
#ytqp-panel .ytp-ra-empty{margin:0;padding:11px 12px;font-size:13px;color:var(--yt-spec-text-secondary,#606060)}
#ytqp-panel .ytp-ra-how{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:7px}
#ytqp-panel .ytp-ra-how li{display:flex;align-items:flex-start;gap:9px;font-size:12.5px;line-height:1.48;color:var(--yt-spec-text-secondary,#606060)}
#ytqp-panel .ytp-ra-how strong{color:var(--yt-spec-text-primary,inherit);font-weight:600}
#ytqp-panel .ytp-ra-hicon{width:15px;height:15px;margin-top:2px;flex:0 0 auto;color:var(--yt-spec-text-secondary,#606060)}
#ytqp-panel .ytp-ra-foot{flex:0 0 auto;display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:10px 14px;border-top:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.2))}
#ytqp-panel .ytp-ra-btn{width:auto;min-height:44px;padding:0 18px;border-radius:999px;font-size:13.5px;font-weight:600;justify-content:center;border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.28));background:transparent;color:inherit}
#ytqp-panel .ytp-ra-btn:hover{background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.12))}
#ytqp-panel .ytp-ra-btn:active{background:var(--yt-spec-10-percent-layer,rgba(128,128,128,.22))}
#ytqp-panel .ytp-ra-btn.is-primary{min-width:120px;border:0;background:var(--yt-spec-call-to-action,#3ea6ff);color:var(--yt-spec-text-primary-inverse,#0f0f0f)}
#ytqp-panel .ytp-ra-btn.is-primary:hover{opacity:.92}
#ytqp-panel .ytp-ra-btn.is-primary:active{opacity:.82}
`;

  const RA_FLOAT_CSS = `
#ytqp-ra-float,#ytqp-ra-float *{box-sizing:border-box}
#ytqp-ra-float{position:fixed;right:18px;bottom:18px;z-index:2147483647;width:min(320px,calc(100vw - 24px));border-radius:12px;background:var(--yt-spec-base-background,#181818);color:var(--yt-spec-text-primary,#f1f1f1);border:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.24));box-shadow:0 12px 30px rgba(0,0,0,.44);font-family:Roboto,Arial,sans-serif;overflow:hidden;animation:ytqpRaPop 150ms cubic-bezier(.2,.8,.2,1)}
@media (max-width:520px){#ytqp-ra-float{left:12px;right:12px;bottom:12px;width:auto}}
@keyframes ytqpRaPop{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:translateY(0)}}
@media (prefers-reduced-motion:reduce){#ytqp-ra-float{animation:none}}
#ytqp-ra-float .ytp-raf-head{display:flex;align-items:center;gap:9px;padding:10px 10px 9px 12px;background:rgba(43,166,64,.12);border-bottom:1px solid rgba(43,166,64,.28)}
#ytqp-ra-float .ytp-raf-head.is-disabled{background:rgba(62,166,255,.1);border-bottom-color:rgba(62,166,255,.28)}
#ytqp-ra-float .ytp-raf-icon{width:16px;height:16px;flex:0 0 auto;color:#2ba640}
html:not([dark]) #ytqp-ra-float .ytp-raf-icon{color:#137333}
#ytqp-ra-float .ytp-raf-head.is-disabled .ytp-raf-icon{color:var(--yt-spec-call-to-action,#3ea6ff)}
#ytqp-ra-float .ytp-raf-text{flex:1 1 auto;min-width:0}
#ytqp-ra-float .ytp-raf-title{margin:0;font-size:13px;font-weight:600;line-height:1.3}
#ytqp-ra-float .ytp-raf-meta{margin:1px 0 0;font-size:11px;color:var(--yt-spec-text-secondary,#aaa);font-variant-numeric:tabular-nums}
#ytqp-ra-float .ytp-raf-close{width:44px;height:44px;margin:-7px -6px -7px 0;padding:0;border:0;border-radius:50%;background:transparent;color:inherit;font:inherit;font-size:18px;line-height:1;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;flex:0 0 auto}
#ytqp-ra-float .ytp-raf-close:hover{background:var(--yt-spec-badge-chip-background,rgba(128,128,128,.14))}
#ytqp-ra-float .ytp-raf-close:active{background:var(--yt-spec-10-percent-layer,rgba(128,128,128,.24))}
#ytqp-ra-float .ytp-raf-close:focus-visible{outline:2px solid var(--yt-spec-call-to-action,#3ea6ff);outline-offset:-2px}
#ytqp-ra-float .ytp-raf-list{padding:6px 12px 8px;display:flex;flex-direction:column}
#ytqp-ra-float .ytp-raf-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:5px 0;font-size:12px;border-bottom:1px solid var(--yt-spec-10-percent-layer,rgba(128,128,128,.16))}
#ytqp-ra-float .ytp-raf-row:last-child{border-bottom:0}
#ytqp-ra-float .ytp-raf-name{font-weight:500}
#ytqp-ra-float .ytp-raf-val{color:var(--yt-spec-text-secondary,#aaa);text-align:right;font-variant-numeric:tabular-nums}
#ytqp-ra-float .ytp-raf-off{padding:5px 0 2px;font-size:11px;color:var(--yt-spec-text-secondary,#aaa)}
`;

  const state = { view: 'home', sub: null, rowKey: null, resetArmed: false, backupSub: null, openedFrom: 'settings', reapplied: false, reappliedAt: '' };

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
    document.removeEventListener('keydown', onKey, true);
    const backdrop = document.getElementById('ytqp-backdrop');
    if (backdrop) {
      backdrop.remove();
      unlockPageScroll();
    }
    document.getElementById('ytqp-style')?.remove();
  }

  function onKey(e) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      state.resetArmed = false;
      const active = document.activeElement;
      if (active && active.id === 'ytqp-backup' && active.value.trim()) {
        document.querySelector('#ytqp-panel [aria-label="Close"]')?.focus();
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
    const panel = document.getElementById('ytqp-panel');
    if (!panel) return;
    const items = [...panel.querySelectorAll('button:not([hidden]):not(:disabled), input:not([hidden]):not(:disabled), select:not([hidden]):not(:disabled), textarea:not([hidden]):not(:disabled)')];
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

  let lastRenderKey = '';

  function render() {
    const panel = document.getElementById('ytqp-panel');
    if (!panel) return;
    const prevBody = panel.querySelector('.ytp-body');
    const renderKey = `${state.view}:${state.sub || ''}:${state.backupSub || ''}`;
    const scrollTop = prevBody && renderKey === lastRenderKey ? prevBody.scrollTop : 0;
    lastRenderKey = renderKey;
    panel.textContent = '';

    const body = document.createElement('div');
    body.className = 'ytp-body';

    if (state.view === 'home') {
      panel.append(header('YouTube: Quiet Page'), body);
      const desc = document.createElement('p');
      desc.className = 'ytp-desc';
      desc.textContent = 'Hide previews, paused prompts, Members-only cards, People Mentioned, page clutter, and sidebar sections.';
      body.append(desc, document.createElement('hr'));
      const on = enabled();
      body.append(rowBtn('Enabled', on ? 'On' : 'Off', () => {
        put('on', !on);
        apply();
        drawMenu();
        render();
      }, { pressed: on }));

      const group = document.createElement('div');
      group.className = on ? 'ytp-group' : 'ytp-group is-disabled';
      const sec = document.createElement('div');
      sec.className = 'ytp-section';
      sec.textContent = 'Sub-sections';
      group.append(sec);
      for (const s of SUBSECTIONS) {
        group.append(rowBtn(s.title, subSummary(s), () => {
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
        state.resetArmed ? 'Click again to reset Quiet Page' : 'Reset Quiet Page',
        undefined,
        () => {
          if (!state.resetArmed) {
            state.resetArmed = true;
            render();
            return;
          }
          state.resetArmed = false;
          if (typeof GM_deleteValue === 'function') {
            GM_deleteValue('ytqp.on');
            for (const r of ALL_ROWS) GM_deleteValue(`ytqp.${r.key}`);
          } else {
            put('on', true);
            for (const r of ALL_ROWS) put(r.key, r.def);
          }
          apply();
          drawMenu();
          render();
        },
        { keepArmed: true }
      );
      reset.className = state.resetArmed ? 'ytp-reset is-armed' : 'ytp-reset';
      body.append(reset);
      body.scrollTop = scrollTop;
      return;
    }

    if (state.view === 'reapply') {
      closeReapplyFloat();
      const fromSettings = state.openedFrom === 'settings';
      const applied = state.reapplied === true;
      const snap = reapplySnapshot();
      panel.append(header('Reapply Settings', fromSettings ? () => { state.view = 'home'; render(); } : null, fromSettings ? 'Quiet Page' : ''));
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
        apply();
        drawMenu();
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
        ...SUBSECTIONS.map((s) => ({ id: s.id, label: s.title, keys: s.rows.map((r) => r.key) })),
      ];
      const VALID_ROWS = new Map(ALL_ROWS.map((r) => [r.key, r]));
      const fmtVal = (v) => (typeof v === 'boolean' ? (v ? 'On' : 'Off') : String(v));
      const fromColKey = (rk) => {
        if (rk === 'quietOn') return 'on';
        if (rk === 'answer') return 'answer';
        if (rk.startsWith('quiet') && rk.length > 5) return rk[5].toLowerCase() + rk.slice(6);
        return '';
      };
      const validVal = (k, v) => {
        if (k === 'on') return typeof v === 'boolean';
        const r = VALID_ROWS.get(k);
        if (!r) return false;
        if (r.type === 'toggle') return typeof v === 'boolean';
        if (r.type === 'choice') return r.options.some(([opt]) => opt === v);
        return false;
      };
      const storedGroups = () => GROUPS.map((g) => ({
        ...g,
        entries: g.keys.map((k) => [k, GM_getValue(`ytqp.${k}`)]).filter(([, v]) => v !== undefined),
      }));
      const scriptVer = (typeof GM_info === 'object' && GM_info && GM_info.script && GM_info.script.version) ? String(GM_info.script.version) : '2.8';
      const buildExport = (selIds, fmt) => {
        const gs = storedGroups().filter((g) => selIds.has(g.id));
        if (fmt === 'txt') {
          const lines = [`youtube-quiet-page backup (${scriptVer})`, `Exported: ${new Date().toISOString()}`, ''];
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
        const payload = { script: 'youtube-quiet-page', version: scriptVer, format: 1, exportedAt: new Date().toISOString(), settings };
        return fmt === 'compact' ? JSON.stringify(payload) : JSON.stringify(payload, null, 2);
      };
      const isOwnKey = (k) => k === 'on' || VALID_ROWS.has(k);
      const parseBackup = (text) => {
        let data;
        try { data = JSON.parse(text); } catch { return { error: 'That is not valid JSON.' }; }
        const settings = data && data.settings;
        if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return { error: 'That JSON has no settings object.' };
        const src = typeof data.script === 'string' ? data.script.trim() : '';
        const fromCol = src === 'youtube-custom-collection';
        if (src && src !== 'youtube-quiet-page' && !fromCol) return { error: `This export belongs to "${src}".` };
        const valid = [];
        const skipped = [];
        for (const [rk, v] of Object.entries(settings)) {
          const k = fromCol ? fromColKey(rk) : rk;
          if (k && validVal(k, v)) valid.push([k, v]);
          else if (!fromCol || isOwnKey(k)) skipped.push(rk);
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

      if (state.backupSub === 'export') {
        panel.append(header('Export', () => { state.backupSub = null; render(); }, 'Quiet Page \u203a Backup'), body);
        const gs = storedGroups();
        const sel = new Set(gs.map((g) => g.id));
        const card = document.createElement('div'); card.className = 'ytp-bk-card';
        const fmtField = document.createElement('div'); fmtField.className = 'ytp-bk-field';
        const fmtLab = document.createElement('label'); fmtLab.htmlFor = 'ytqp-export-format'; fmtLab.textContent = 'Format';
        const fmtSel = document.createElement('select'); fmtSel.id = 'ytqp-export-format'; fmtSel.className = 'ytp-bk-select';
        for (const [v, t] of [['json', 'JSON (Formatted)'], ['compact', 'JSON (Compact)'], ['txt', 'Plain text summary (.txt)']]) {
          const o = document.createElement('option'); o.value = v; o.textContent = t; fmtSel.append(o);
        }
        fmtField.append(fmtLab, fmtSel);
        const hd = document.createElement('div'); hd.className = 'ytp-bk-head';
        const ti = document.createElement('span'); ti.className = 'ytp-bk-title'; ti.textContent = 'Select sections';
        const tg = document.createElement('button'); tg.type = 'button'; tg.className = 'ytp-bk-link'; tg.textContent = 'Deselect all';
        hd.append(ti, tg);
        const acts = document.createElement('div'); acts.className = 'ytp-bk-actions';
        const copyBtn = document.createElement('button'); copyBtn.id = 'ytqp-export-copy'; copyBtn.type = 'button'; copyBtn.className = 'ytp-bk-btn'; copyBtn.textContent = 'Copy';
        const dlBtn = document.createElement('button'); dlBtn.id = 'ytqp-export-download'; dlBtn.type = 'button'; dlBtn.className = 'ytp-bk-btn is-primary'; dlBtn.textContent = 'Download .json';
        acts.append(copyBtn, dlBtn);
        const status = document.createElement('p'); status.className = 'ytp-status'; status.setAttribute('role', 'status');
        const sync = () => { tg.textContent = sel.size === gs.length ? 'Deselect all' : 'Select all'; copyBtn.disabled = sel.size === 0; dlBtn.disabled = sel.size === 0; dlBtn.textContent = fmtSel.value === 'txt' ? 'Download .txt' : 'Download .json'; };
        const listEl = makeList(gs, sel, sync, 'ytqp-exp');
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
          const a = document.createElement('a'); a.href = url; a.download = `youtube-quiet-page-${new Date().toISOString().slice(0, 10)}.${ext}`;
          document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
          dlBtn.textContent = 'Downloaded'; dt = setTimeout(() => { if (dlBtn.isConnected) sync(); }, 1500);
        });
        card.append(fmtField, hd, listEl, acts); body.append(card, status); sync(); fmtSel.focus(); return;
      }

      if (state.backupSub === 'import') {
        panel.append(header('Import', () => { state.backupSub = null; render(); }, 'Quiet Page \u203a Backup'), body);
        const warn = document.createElement('div'); warn.className = 'ytp-bk-warn'; warn.textContent = 'Importing will replace the settings you check below. Unchecked sections stay untouched.';
        const srcCard = document.createElement('div'); srcCard.className = 'ytp-bk-card';
        const srcTitle = document.createElement('p'); srcTitle.className = 'ytp-bk-title'; srcTitle.textContent = 'Choose a backup source';
        const fileIn = document.createElement('input'); fileIn.id = 'ytqp-backup-file'; fileIn.type = 'file'; fileIn.accept = '.json,application/json'; fileIn.hidden = true; fileIn.style.display = 'none';
        const fRow = document.createElement('div'); fRow.className = 'ytp-bk-src';
        const fBtn = document.createElement('button'); fBtn.id = 'ytqp-backup-file-btn'; fBtn.type = 'button'; fBtn.className = 'ytp-bk-btn'; fBtn.textContent = 'Select .json file';
        const fName = document.createElement('span'); fName.className = 'ytp-bk-file-name';
        const fClr = document.createElement('button'); fClr.type = 'button'; fClr.className = 'ytp-bk-link'; fClr.textContent = 'Clear'; fClr.hidden = true;
        fRow.append(fBtn, fName, fClr);
        const pHead = document.createElement('div'); pHead.className = 'ytp-bk-head';
        const pLab = document.createElement('label'); pLab.htmlFor = 'ytqp-backup'; pLab.style.fontSize = '12px'; pLab.textContent = 'Or paste JSON';
        const pClr = document.createElement('button'); pClr.type = 'button'; pClr.className = 'ytp-bk-link'; pClr.textContent = 'Clear'; pClr.hidden = true;
        pHead.append(pLab, pClr);
        const box = document.createElement('textarea'); box.id = 'ytqp-backup'; box.className = 'ytp-textarea ytp-bk-ta'; box.spellcheck = false; box.placeholder = 'Paste exported JSON here';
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
          const imp = document.createElement('button'); imp.id = 'ytqp-import'; imp.type = 'button'; imp.className = 'ytp-bk-btn is-primary';
          const syncImp = () => { const c = gs.filter((g) => checked.has(g.id)).reduce((s, g) => s + g.entries.length, 0); ptg.textContent = checked.size === gs.length ? 'Deselect all' : 'Select all'; imp.disabled = checked.size === 0; imp.textContent = c ? `Apply ${c} checked setting${c === 1 ? '' : 's'}` : 'Select at least one section'; };
          const listEl = makeList(gs, checked, syncImp, 'ytqp-imp');
          ptg.addEventListener('click', () => { const all = checked.size !== gs.length; checked.clear(); if (all) for (const g of gs) checked.add(g.id); for (const cb of listEl.querySelectorAll('input[type="checkbox"]')) cb.checked = all; syncImp(); });
          imp.addEventListener('click', () => {
            if (!checked.size) return;
            const chosen = gs.filter((g) => checked.has(g.id));
            if (typeof GM_deleteValue === 'function') for (const g of chosen) for (const k of g.keys) GM_deleteValue(`ytqp.${k}`);
            let applied = 0;
            for (const g of chosen) for (const [k, v] of g.entries) { put(k, v); applied++; }
            apply(); drawMenu();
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

      panel.append(header('Backup', () => { state.view = 'home'; state.backupSub = null; render(); }, 'Quiet Page'), body);
      const desc = document.createElement('p'); desc.className = 'ytp-desc'; desc.textContent = 'Export selected sections or preview and import a backup file or JSON text.';
      body.append(desc, document.createElement('hr'));
      const total = storedGroups().reduce((s, g) => s + g.entries.length, 0);
      body.append(
        rowBtn('Export', total ? `${total} keys` : 'Defaults only', () => { state.backupSub = 'export'; render(); }, { chevron: true }),
        rowBtn('Import', 'File or JSON', () => { state.backupSub = 'import'; render(); }, { chevron: true })
      );
      return;
    }

    const sub = SUBSECTIONS.find((s) => s.id === state.sub);
    if (!sub) { state.view = 'home'; render(); return; }

    if (state.view === 'sub') {
      panel.append(header(sub.title, () => { state.view = 'home'; render(); }, 'Quiet Page'), body);
      const desc = document.createElement('p');
      desc.className = 'ytp-desc';
      desc.textContent = sub.desc;
      body.append(desc, document.createElement('hr'));
      for (const r of sub.rows) {
        if (r.type === 'choice') {
          const cur = promptMode();
          const hit = r.options.find(([v]) => v === cur);
          body.append(rowBtn(r.label, hit ? hit[1] : String(cur), () => {
            state.view = 'options';
            state.rowKey = r.key;
            render();
          }, { chevron: true }));
        } else {
          const on = get(r.key, r.def) === true;
          body.append(rowBtn(r.label, on ? 'On' : 'Off', () => {
            put(r.key, !on);
            apply();
            drawMenu();
            render();
          }, { pressed: on }));
        }
      }
      body.scrollTop = scrollTop;
      return;
    }

    const row = sub.rows.find((r) => r.key === state.rowKey);
    if (!row) { state.view = 'sub'; render(); return; }
    panel.append(header(row.label, () => { state.view = 'sub'; render(); }, `Quiet Page \u203a ${sub.title}`), body);
    const cur = promptMode();
    for (const [val, label] of row.options) {
      body.append(rowBtn(label, undefined, () => {
        put(row.key, val);
        apply();
        drawMenu();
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
    return { active: true, items: SUBSECTIONS.map((s) => [s.title, subSummary(s)]) };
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
    document.getElementById('ytqp-ra-float')?.remove();
    document.getElementById('ytqp-ra-float-style')?.remove();
  }
  function raFloatKey(e) {
    if (e.key !== 'Escape' || document.getElementById('ytqp-backdrop')) return;
    closeReapplyFloat();
  }
  function openReapplyFloat() {
    if (document.getElementById('ytqp-backdrop')) closePanel();
    apply();
    drawMenu();
    closeReapplyFloat();
    const style = document.createElement('style'); style.id = 'ytqp-ra-float-style'; style.textContent = RA_FLOAT_CSS; document.head.append(style);
    const snap = reapplySnapshot();
    const box = document.createElement('aside'); box.id = 'ytqp-ra-float'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite');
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
    if (document.getElementById('ytqp-backdrop')) closePanel();
    closeReapplyFloat();
    state.view = initialView;
    state.sub = null;
    state.rowKey = null;
    state.resetArmed = false;
    state.backupSub = null;
    state.openedFrom = openedFrom;
    state.reapplied = false;
    state.reappliedAt = '';
    const style = document.createElement('style');
    style.id = 'ytqp-style';
    style.textContent = PANEL_CSS;
    document.head.append(style);

    const backdrop = document.createElement('div');
    backdrop.id = 'ytqp-backdrop';
    backdrop.addEventListener('mousedown', (e) => {
      if (e.target === backdrop) closePanel();
    });

    const panel = document.createElement('div');
    panel.id = 'ytqp-panel';
    panel.tabIndex = -1;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', 'YouTube: Quiet Page');

    backdrop.append(panel);
    document.body.append(backdrop);
    lockPageScroll();
    document.addEventListener('keydown', onKey, true);
    render();
    panel.focus({ preventScroll: true });
  }

  let menuIds = [];
  function drawMenu() {
    if (typeof GM_registerMenuCommand !== 'function') return;
    if (typeof GM_unregisterMenuCommand === 'function') {
      for (const id of menuIds) GM_unregisterMenuCommand(id);
    }
    menuIds = [
      GM_registerMenuCommand('Settings', () => openPanel('home', 'settings')),
      GM_registerMenuCommand('Reapply Settings', () => openPanel('reapply', 'menu')),
      GM_registerMenuCommand('Reapply Settings Now', () => openReapplyFloat()),
    ];
  }

  apply();
  drawMenu();
})();
