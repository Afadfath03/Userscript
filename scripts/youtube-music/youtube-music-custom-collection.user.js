// ==UserScript==
// @name         YouTube Music: Custom Collection
// @namespace    https://github.com/Afadfath03/Userscript
// @version      3.1
// @description  Collection of YouTube Music userscripts made by me, bundled into one install with per-feature settings
// @author       Afadfath03
// @homepageURL  https://github.com/Afadfath03/Userscript
// @supportURL   https://github.com/Afadfath03/Userscript/issues
// @downloadURL  https://raw.githubusercontent.com/Afadfath03/Userscript/main/scripts/youtube-music/youtube-music-custom-collection.user.js
// @updateURL    https://raw.githubusercontent.com/Afadfath03/Userscript/main/scripts/youtube-music/youtube-music-custom-collection.user.js
// @icon         https://raw.githubusercontent.com/Afadfath03/Userscript/main/assets/icons/youtube-music/youtube-music-custom-collection.png
// @license      MIT
// @match        https://music.youtube.com/*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @grant        GM_deleteValue
// @grant        GM_info
// @grant        GM_listValues
// ==/UserScript==

(() => {
  // Player frames carry neither the page sections nor the menu this bundle adds
  if (window.self !== window.top) return;

  const PREFIX = 'ytmc.';

  const get = (key, fallback) => {
    const v = GM_getValue(`${PREFIX}${key}`, fallback);
    return v === undefined || v === null ? fallback : v;
  };
  const put = (key, value) => GM_setValue(`${PREFIX}${key}`, value);

  const version = () =>
    typeof GM_info === 'object' && GM_info && GM_info.script ? GM_info.script.version || 'unknown' : 'unknown';

  const MAX_WORDS = 100;
  const MAX_WORD_LENGTH = 100;
  const squashSpace = (s) => s.replace(/\s+/g, ' ').trim();

  // Trimmed, deduplicated without regard to case, and capped, so a stored list stays small
  function cleanWords(list, max = MAX_WORDS) {
    const seen = new Set();
    const out = [];
    for (const item of list) {
      if (typeof item !== 'string') continue;
      const word = squashSpace(item).slice(0, MAX_WORD_LENGTH);
      const folded = word.toLowerCase();
      if (!word || seen.has(folded)) continue;
      seen.add(folded);
      out.push(word);
      if (out.length === max) break;
    }
    return out;
  }

  const parseWords = (text) => cleanWords(String(text).split(/[\n,]/));

  const FEATURES = [
    {
      id: 'song',
      def: true,
      title: 'YouTube Music: Prefer Song',
      short: 'Prefer Song',
      desc: 'Keeps playback on the song, not the music video.',
      rows: [{ key: 'hideToggle', label: 'Hide Song/Video toggle', type: 'toggle', def: true }],
    },
    {
      id: 'quiet',
      def: true,
      title: 'YouTube Music: Quiet Page',
      short: 'Quiet Page',
      desc: 'Hides Premium promos and Shorts shelves.',
      rows: [
        { key: 'promos', label: 'Hide promo banners', type: 'toggle', def: true },
        { key: 'shorts', label: 'Hide Shorts shelves', type: 'toggle', def: true },
      ],
    },
    {
      id: 'paused',
      def: true,
      title: 'YouTube Music: Dismiss Paused Prompt',
      short: 'Dismiss Paused Prompt',
      desc: 'Answers "Are you still listening?" for you, so the music keeps playing.',
      rows: [],
    },
    {
      id: 'skip',
      def: false,
      title: 'YouTube Music: Skip by Keyword',
      short: 'Skip by Keyword',
      desc: 'Skips tracks whose title has a word from your list. Whole words only, so "live" does not match "Alive".',
      rows: [
        { key: 'skipArtist', label: 'Match artist too', type: 'toggle', def: false },
        { key: 'skipWords', label: 'Keywords, one per line', type: 'words', def: [] },
      ],
    },
  ];

  const featureById = (id) => FEATURES.find((f) => f.id === id);

  // One place decides what a feature does when no value is stored yet
  const featureOn = (id) => {
    const feature = featureById(id);
    return get(`${id}On`, feature ? feature.def : true) === true;
  };

  const isOn = (feature) => featureOn(feature.id);

  const rowOf = (key) => {
    for (const feature of FEATURES) {
      for (const row of feature.rows) if (row.key === key) return row;
    }
    return null;
  };

  function read(row) {
    if (!row) return false;
    if (row.type === 'words') {
      const stored = get(row.key, row.def);
      return Array.isArray(stored) ? cleanWords(stored) : row.def;
    }
    return get(row.key, row.def) === true;
  }

  const valueLabel = (row) => (read(row) ? 'On' : 'Off');

  function featureSummary(feature) {
    if (feature.id === 'song') return read(rowOf('hideToggle')) ? 'Song only' : 'Toggle shown';
    // A feature without rows is a single switch, and "0 of 0" would read as broken
    if (!feature.rows.length) return 'On';
    if (feature.id === 'skip') {
      const n = read(rowOf('skipWords')).length;
      return n ? `${n} keyword${n === 1 ? '' : 's'}` : 'No keywords';
    }
    const on = feature.rows.filter((row) => read(row)).length;
    return `${on} of ${feature.rows.length}`;
  }

  const settingKeys = () => {
    const keys = new Set();
    for (const feature of FEATURES) {
      keys.add(`${feature.id}On`);
      for (const row of feature.rows) keys.add(row.key);
    }
    return keys;
  };

  const CSS = `
#ytmc-panel,#ytmc-panel *{box-sizing:border-box}
#ytmc-backdrop{position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.68);overscroll-behavior:contain}
#ytmc-panel{width:clamp(320px,88vw,420px);height:calc(100vh - 24px);height:min(76dvh,560px);overflow:auto;overscroll-behavior:contain;padding:0 0 10px;border-radius:14px;background:var(--ytmusic-background,#030303);color:var(--ytmusic-text-primary,#fff);box-shadow:0 16px 40px rgba(0,0,0,.45);font-family:Roboto,Arial,sans-serif;font-size:14px;scroll-padding-top:63px}
#ytmc-panel:focus{outline:none}
#ytmc-panel .ytmc-header{position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:8px;padding:6px 8px 6px 20px;background:var(--ytmusic-background,#030303);border-bottom:1px solid rgba(128,128,128,.35)}
#ytmc-panel .ytmc-header.with-back{padding-left:8px}
#ytmc-panel h2{flex:1;margin:0;padding:0;font-size:16px;font-weight:600;line-height:1.3}
#ytmc-panel .ytmc-close,#ytmc-panel .ytmc-back{width:44px;height:44px;min-height:44px;justify-content:center;padding:0;border-radius:50%;font-size:18px;line-height:1}
#ytmc-panel .ytmc-close{font-size:22px}
#ytmc-panel .ytmc-desc{margin:12px 0 0;padding:0 20px;font-size:13px;line-height:1.5;color:var(--ytmusic-text-secondary,#aaa)}
#ytmc-panel hr{margin:14px 20px 16px;border:0;border-top:1px solid rgba(128,128,128,.35)}
#ytmc-panel .ytmc-section{display:block;margin:0;padding:8px 20px 2px;font-size:12px;font-weight:500;color:var(--ytmusic-text-secondary,#aaa)}
#ytmc-panel button{display:flex;align-items:center;gap:10px;width:100%;min-height:44px;padding:0 20px;border:0;background:none;color:inherit;font:inherit;font-size:14px;line-height:1.4;text-align:left;cursor:pointer}
#ytmc-panel button:hover{background:rgba(128,128,128,.26)}
#ytmc-panel>button:hover:not(:disabled){box-shadow:inset 3px 0 0 #3ea6ff}
#ytmc-panel button:active{background:rgba(128,128,128,.38)}
#ytmc-panel button:disabled{opacity:.45;cursor:not-allowed}
#ytmc-panel button:disabled:hover{background:none}
#ytmc-panel button:focus-visible{outline:2px solid #065fd4;outline-offset:-2px}
html[dark] #ytmc-panel button:focus-visible{outline-color:#3ea6ff}
#ytmc-panel .ytmc-value{margin-left:auto;font-size:13px;color:var(--ytmusic-text-secondary,#aaa)}
#ytmc-panel .ytmc-chevron{padding-left:10px;font-size:18px;line-height:1;color:var(--ytmusic-text-secondary,#aaa)}
#ytmc-panel textarea{display:block;width:calc(100% - 40px);height:140px;margin:0 20px 10px;padding:8px 10px;border:1px solid rgba(128,128,128,.45);border-radius:8px;background:rgba(128,128,128,.12);color:inherit;font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;resize:vertical}
#ytmc-panel textarea:focus-visible{outline:2px solid #065fd4;outline-offset:-2px}
html[dark] #ytmc-panel textarea:focus-visible{outline-color:#3ea6ff}
#ytmc-panel .ytmc-status{min-height:calc(1.4em + 20px);margin:0;padding:8px 20px 12px;font-size:12px;line-height:1.4;color:var(--ytmusic-text-secondary,#aaa)}
#ytmc-panel .ytmc-info{display:flex;gap:10px;align-items:baseline;padding:6px 20px;font-size:13px;line-height:1.4}
#ytmc-panel .ytmc-label{display:block;padding:0 20px 6px;font-size:12px;line-height:1.4;color:var(--ytmusic-text-secondary,#aaa)}
#ytmc-panel .ytmc-switch{position:relative;flex:0 0 34px;width:34px;height:20px;margin-left:auto;border-radius:10px;background:rgba(128,128,128,.45);transition:background .15s}
#ytmc-panel .ytmc-switch::after{content:'';position:absolute;top:3px;left:3px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.3);transition:transform .15s}
#ytmc-panel button[aria-pressed="true"] .ytmc-switch{background:#ff0000}
#ytmc-panel button[aria-pressed="true"] .ytmc-switch::after{transform:translateX(14px)}
#ytmc-panel .ytmc-bk-card{margin:10px 16px;padding:12px 14px;border-radius:12px;background:rgba(128,128,128,.1);border:1px solid rgba(128,128,128,.24);display:flex;flex-direction:column;gap:10px}
#ytmc-panel .ytmc-bk-title{margin:0;font-size:13.5px;font-weight:600}
#ytmc-panel .ytmc-bk-warn{margin:10px 16px 2px;padding:10px 12px;border-radius:8px;border-left:3px solid #f9ab00;background:rgba(249,171,0,.14);font-size:12.5px;line-height:1.45}
#ytmc-panel .ytmc-bk-field{display:flex;flex-direction:column;gap:4px}
#ytmc-panel .ytmc-bk-field>span{font-size:12px;color:var(--ytmusic-text-secondary,#aaa)}
#ytmc-panel .ytmc-bk-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
#ytmc-panel .ytmc-bk-link{width:auto;min-height:28px;padding:0 8px;border-radius:6px;font-size:12px;color:#3ea6ff}
#ytmc-panel button[hidden]{display:none}
#ytmc-panel .ytmc-bk-head .ytmc-bk-link{flex:0 0 auto;min-width:7.5em;justify-content:flex-end;white-space:nowrap}
#ytmc-panel .ytmc-bk-list{display:flex;flex-direction:column;gap:4px}
#ytmc-panel .ytmc-bk-item:hover{border-color:#3ea6ff}
#ytmc-panel .ytmc-bk-item{border-radius:8px;border:1px solid rgba(128,128,128,.24);background:var(--ytmusic-background,#030303)}
#ytmc-panel .ytmc-bk-irow{display:flex;align-items:center;gap:8px;padding:6px 10px}
#ytmc-panel .ytmc-bk-ilabel{flex:1 1 auto;min-width:0;display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer}
#ytmc-panel input[type="checkbox"].ytmc-bk-cb{display:inline-block;flex:0 0 auto;width:16px;height:16px;min-height:16px;margin:0;padding:0;accent-color:#3ea6ff;cursor:pointer}
#ytmc-panel .ytmc-bk-cnt{margin-left:auto;font-size:12px;color:var(--ytmusic-text-secondary,#aaa);font-variant-numeric:tabular-nums}
#ytmc-panel .ytmc-bk-exp{width:28px;min-height:28px;padding:0;justify-content:center;border-radius:6px;font-size:18px;color:var(--ytmusic-text-secondary,#aaa);transition:transform .15s}
#ytmc-panel .ytmc-bk-exp[aria-expanded="true"]{transform:rotate(90deg)}
#ytmc-panel .ytmc-bk-det{padding:6px 12px 8px 34px;border-top:1px solid rgba(128,128,128,.18);font-size:12px;line-height:1.45;color:var(--ytmusic-text-secondary,#aaa);word-break:break-word}
#ytmc-panel .ytmc-bk-det[hidden]{display:none}
#ytmc-panel .ytmc-bk-note{margin:0;padding:0 10px 8px 34px;font-size:12px;line-height:1.4}
#ytmc-panel .ytmc-bk-irow>.ytmc-bk-hint{flex:1 1 auto;min-width:0}
#ytmc-panel .ytmc-bk-actions{display:flex;gap:8px}
#ytmc-panel .ytmc-bk-btn{flex:1 1 0;min-height:38px;padding:0 14px;border-radius:20px;justify-content:center;font-size:13px;font-weight:500;background:rgba(128,128,128,.24)}
#ytmc-panel .ytmc-bk-btn.is-primary{background:#3ea6ff;color:#0f0f0f}
#ytmc-panel .ytmc-bk-btn:hover:not(:disabled,.is-primary){background:rgba(128,128,128,.42)}
#ytmc-panel .ytmc-bk-btn.is-primary:hover:not(:disabled){filter:brightness(1.15)}
#ytmc-panel .ytmc-bk-btn.is-primary.is-armed{background:rgba(224,90,82,.14);color:#ff8a80;font-weight:600}
#ytmc-panel .ytmc-bk-btn.is-primary.is-armed:hover{background:rgba(224,90,82,.22);filter:none}
#ytmc-panel .ytmc-bk-src{display:flex;align-items:center;gap:8px}
#ytmc-panel .ytmc-bk-file-name{flex:1 1 auto;min-width:0;font-size:12px;color:var(--ytmusic-text-secondary,#aaa);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytmc-panel .ytmc-bk-ta{width:100%;height:110px;margin:0;padding:8px 10px;box-sizing:border-box}
#ytmc-panel .ytmc-bk-ta:disabled{opacity:.45;cursor:not-allowed}
#ytmc-panel .ytmc-bk-hint{margin:0;font-size:12px;color:var(--ytmusic-text-secondary,#aaa)}
#ytmc-panel .ytmc-bk-err{margin:0;font-size:12px;color:#ff6b6b}
#ytmc-panel .ytmc-title-group{flex:1;min-width:0;display:flex;flex-direction:column}
#ytmc-panel .ytmc-crumb{font-size:11px;line-height:1.2;color:var(--ytmusic-text-secondary,#aaa);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytmc-panel .ytmc-bk-fallback{display:flex;flex-direction:column;gap:4px}
#ytmc-panel .ytmc-bk-fallback[hidden]{display:none}
#ytmc-panel .ytmc-bk-fallback label{font-size:12px;color:var(--ytmusic-text-secondary,#aaa)}
#ytmc-panel .ytmc-bk-fallback textarea{width:100%;height:92px;margin:0;padding:8px 10px;box-sizing:border-box}
#ytmc-panel .ytmc-reset-armed{color:#e05a52;font-weight:500}
#ytmc-panel .ytmc-reset{color:var(--ytmusic-text-secondary,#aaa)}
#ytmc-panel .ytmc-reset svg{width:18px;height:18px;flex:0 0 auto;fill:none!important;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
#ytmc-panel .ytmc-reset.ytmc-reset-armed{color:#e05a52;font-weight:600}
#ytmc-panel input[type="checkbox"]:focus-visible{outline:2px solid #3ea6ff;outline-offset:2px}
#ytmc-panel .ytmc-seg{display:flex;gap:2px;padding:2px;border-radius:10px;background:rgba(128,128,128,.16)}
#ytmc-panel .ytmc-seg button{flex:1 1 0;width:auto;min-height:32px;padding:0 11px;border-radius:8px;justify-content:center;font-size:13px;white-space:nowrap;color:var(--ytmusic-text-secondary,#aaa)}
#ytmc-panel .ytmc-seg button[aria-checked="true"]{background:rgba(128,128,128,.38);color:var(--ytmusic-text-primary,#fff);font-weight:500}
#ytmc-panel .ytmc-seg button:focus-visible{outline-offset:2px}
#ytmc-panel .ytmc-whead{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:44px;padding:0 12px 0 20px;font-size:14px}
#ytmc-panel .ytmc-wbulk{width:auto;min-height:32px;padding:0 10px;border-radius:8px;font-size:13px;color:#3ea6ff}
#ytmc-panel .ytmc-wbody{display:flex;flex-direction:column;gap:8px;height:230px;padding:0 20px}
#ytmc-panel .ytmc-wbody .ytmc-label{padding:0}
#ytmc-panel .ytmc-wbody textarea{flex:1 1 auto;width:100%;height:auto;margin:0;resize:none}
#ytmc-panel .ytmc-wadd{display:flex;gap:8px}
#ytmc-panel .ytmc-wadd input{flex:1 1 auto;min-width:0;min-height:40px;padding:0 12px;border:1px solid rgba(128,128,128,.45);border-radius:8px;background:rgba(128,128,128,.12);color:inherit;font:inherit;font-size:14px}
#ytmc-panel .ytmc-wadd input:focus-visible{outline:2px solid #065fd4;outline-offset:-2px}
html[dark] #ytmc-panel .ytmc-wadd input:focus-visible{outline-color:#3ea6ff}
#ytmc-panel .ytmc-wbtn{flex:0 0 auto;width:auto;min-height:40px;padding:0 18px;border-radius:20px;justify-content:center;font-size:13px;font-weight:500;background:rgba(128,128,128,.24)}
#ytmc-panel .ytmc-wbtn:hover{background:rgba(128,128,128,.42)}
#ytmc-panel .ytmc-chips{flex:1 1 auto;display:flex;flex-wrap:wrap;align-content:flex-start;gap:6px;min-height:0;margin:0;padding:8px;overflow-y:auto;list-style:none;border:1px solid rgba(128,128,128,.35);border-radius:8px}
#ytmc-panel .ytmc-chip{display:flex;align-items:center;max-width:100%;padding-left:12px;border-radius:16px;background:rgba(128,128,128,.24);font-size:13px;line-height:1.3}
#ytmc-panel .ytmc-chip span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#ytmc-panel .ytmc-chip button{flex:0 0 32px;width:32px;min-height:32px;padding:0;justify-content:center;border-radius:50%;font-size:16px;line-height:1}
#ytmc-panel .ytmc-wstatus{flex:0 0 auto;height:1.4em;min-height:0;padding:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#ytmc-panel .ytmc-wempty{padding:4px;font-size:13px;color:var(--ytmusic-text-secondary,#aaa)}
@media (prefers-reduced-motion:reduce){#ytmc-panel .ytmc-switch,#ytmc-panel .ytmc-switch::after,#ytmc-panel .ytmc-bk-exp{transition:none}}
`;

  let panelState = null;
  let lastFocus = null;
  let resetArmed = false;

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
    document.removeEventListener('keydown', panelKey, true);
    const backdrop = document.getElementById('ytmc-backdrop');
    if (backdrop) {
      backdrop.remove();
      unlockPageScroll();
    }
    document.getElementById('ytmc-style')?.remove();
    panelState = null;
    resetArmed = false;
    if (lastFocus && lastFocus.isConnected) lastFocus.focus();
    lastFocus = null;
  }

  // Set while the Import button waits for its second press; Escape calls it to stand down
  let importDisarm = null;

  function panelKey(e) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      // An armed Import button goes back to its first step before anything closes
      if (importDisarm && document.activeElement?.id === 'ytmc-import') {
        importDisarm();
        return;
      }
      const box = document.getElementById('ytmc-backup');
      // A pasted export is worth one keystroke of protection
      if (box && document.activeElement === box && box.value.trim()) {
        document.querySelector('#ytmc-panel .ytmc-close')?.focus();
        return;
      }
      // Unsaved keywords get the same one keystroke of protection
      const words = document.getElementById('ytmc-words');
      const typed = document.getElementById('ytmc-word');
      if (
        (words && document.activeElement === words && !sameWords(words)) ||
        (typed && document.activeElement === typed && typed.value.trim())
      ) {
        document.querySelector('#ytmc-panel .ytmc-close')?.focus();
        return;
      }
      if (panelState && panelState.view === 'backup' && panelState.sub) {
        panelState.sub = null;
        render();
        return;
      }
      if (panelState && panelState.view !== 'hub') {
        backToHub();
        return;
      }
      closePanel();
      return;
    }
    if (e.key !== 'Tab') return;
    const panel = document.getElementById('ytmc-panel');
    if (!panel) return;
    const items = [...panel.querySelectorAll('button:not([hidden]):not(:disabled), input:not([hidden]):not(:disabled), select:not(:disabled), textarea:not(:disabled)')]
      // Unchecked radios are not Tab stops
      .filter((el) => el.tabIndex >= 0);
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

  function sameWords(box) {
    const row = rowOf(box.dataset.key);
    return JSON.stringify(parseWords(box.value)) === JSON.stringify(read(row));
  }

  function segmentedControl(id, options, value, onChange) {
    const group = document.createElement('div');
    group.id = id;
    group.className = 'ytmc-seg';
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

  // Chips for quick edits, one text box for pasting a whole list. Both fill the same fixed height
  function wordsEditor(row) {
    const wrap = document.createDocumentFragment();
    const head = document.createElement('div');
    head.className = 'ytmc-whead';
    const title = document.createElement('span');
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'ytmc-wbulk';
    head.append(title, toggle);
    const body = document.createElement('div');
    body.className = 'ytmc-wbody';
    const status = document.createElement('p');
    status.className = 'ytmc-status ytmc-wstatus';
    status.setAttribute('role', 'status');
    let bulk = false;
    let discardArmed = false;

    const countTitle = () => {
      title.textContent = `Keywords (${read(row).length})`;
    };
    const save = (list) => {
      put(row.key, list);
      countTitle();
      notifyChange();
    };
    const fieldLabel = (id, text) => {
      const label = document.createElement('label');
      label.className = 'ytmc-label';
      label.setAttribute('for', id);
      label.textContent = text;
      return label;
    };
    const action = (text, onClick) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ytmc-wbtn';
      button.textContent = text;
      button.addEventListener('click', onClick);
      return button;
    };

    function drawChips() {
      const input = document.createElement('input');
      input.id = 'ytmc-word';
      input.type = 'text';
      input.autocomplete = 'off';
      input.spellcheck = false;
      const list = document.createElement('ul');
      list.className = 'ytmc-chips';
      list.setAttribute('aria-label', 'Keywords');

      const drawList = () => {
        const words = read(row);
        list.textContent = '';
        if (!words.length) {
          const empty = document.createElement('li');
          empty.className = 'ytmc-wempty';
          empty.textContent = 'No keywords yet.';
          list.append(empty);
        }
        words.forEach((word, i) => {
          const chip = document.createElement('li');
          chip.className = 'ytmc-chip';
          const text = document.createElement('span');
          text.textContent = word;
          text.title = word;
          const remove = document.createElement('button');
          remove.type = 'button';
          remove.setAttribute('aria-label', `Remove ${word}`);
          remove.textContent = '\u00d7';
          remove.addEventListener('click', () => {
            save(read(row).filter((w) => w !== word));
            status.textContent = `Removed: "${word}"`;
            drawList();
            // Keeps a keyboard user in the list instead of back at the top of the panel
            const left = list.querySelectorAll('button');
            (left[Math.min(i, left.length - 1)] || input).focus();
          });
          chip.append(text, remove);
          list.append(chip);
        });
      };

      const add = () => {
        const words = read(row);
        const have = new Set(words.map((w) => w.toLowerCase()));
        const typed = parseWords(input.value);
        const fresh = typed.filter((w) => !have.has(w.toLowerCase()));
        input.focus();
        if (!typed.length) {
          status.textContent = 'Type a keyword first.';
          return;
        }
        if (!fresh.length) {
          status.textContent = typed.length === 1 ? `Already in the list: "${typed[0]}"` : 'Those keywords are already in the list.';
          input.select();
          return;
        }
        const next = cleanWords([...words, ...fresh]);
        const added = next.length - words.length;
        if (added < fresh.length) {
          // Nothing is dropped silently: what did not fit stays in the box
          input.value = fresh.slice(added).join(', ');
          status.textContent = `Added ${added}. The list is full (${MAX_WORDS} keywords).`;
        } else {
          input.value = '';
          status.textContent = added === 1 ? `Added: "${fresh[0]}"` : `Added ${added} keywords.`;
        }
        if (!added) return;
        save(next);
        drawList();
        list.scrollTop = list.scrollHeight;
      };

      input.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.isComposing) return;
        e.preventDefault();
        add();
      });
      const line = document.createElement('div');
      line.className = 'ytmc-wadd';
      line.append(input, action('Add', add));
      drawList();
      body.replaceChildren(fieldLabel(input.id, 'Add a keyword'), line, status, list);
    }

    function drawBulk() {
      const box = document.createElement('textarea');
      box.id = 'ytmc-words';
      box.dataset.key = row.key;
      box.spellcheck = false;
      box.placeholder = 'live\nremix\nsped up';
      box.value = read(row).join('\n');
      box.addEventListener('input', () => {
        discardArmed = false;
      });
      const saveButton = action('Save keywords', () => {
        const list = parseWords(box.value);
        save(list);
        box.value = list.join('\n');
        discardArmed = false;
        status.textContent = `Saved ${list.length} keyword${list.length === 1 ? '' : 's'}.`;
      });
      body.replaceChildren(fieldLabel(box.id, row.label), box, status, saveButton);
    }

    const draw = () => {
      toggle.textContent = bulk ? 'Back to list' : 'Bulk edit';
      if (bulk) drawBulk();
      else drawChips();
    };
    toggle.addEventListener('click', () => {
      const box = document.getElementById('ytmc-words');
      if (bulk && !discardArmed && !sameWords(box)) {
        discardArmed = true;
        status.textContent = 'Not saved. Press again to discard.';
        return;
      }
      // Text typed but not added yet moves into the bulk box
      const pending = bulk ? '' : document.getElementById('ytmc-word').value.trim();
      bulk = !bulk;
      discardArmed = false;
      status.textContent = '';
      draw();
      if (pending) {
        const next = document.getElementById('ytmc-words');
        next.value = [next.value, pending].filter(Boolean).join('\n');
      }
    });

    countTitle();
    draw();
    wrap.append(head, body);
    return wrap;
  }

  function settingRow(label, value, onClick, pressed) {
    const button = document.createElement('button');
    button.type = 'button';
    const name = document.createElement('span');
    name.textContent = label;
    button.append(name);
    if (typeof pressed === 'boolean') {
      button.setAttribute('aria-pressed', String(pressed));
      const toggle = document.createElement('span');
      toggle.className = 'ytmc-switch';
      toggle.setAttribute('aria-hidden', 'true');
      button.append(toggle);
      button.addEventListener('click', onClick);
      return button;
    }
    const current = document.createElement('span');
    current.className = 'ytmc-value';
    current.textContent = value;
    button.append(current);
    button.addEventListener('click', onClick);
    return button;
  }

  function panelHeader(titleText, onBack, crumbText) {
    const bar = document.createElement('div');
    bar.className = onBack ? 'ytmc-header with-back' : 'ytmc-header';
    if (onBack) {
      const back = document.createElement('button');
      back.type = 'button';
      back.className = 'ytmc-back';
      back.setAttribute('aria-label', 'Back');
      back.textContent = '\u2190';
      back.addEventListener('click', onBack);
      bar.append(back);
    }
    const title = document.createElement('h2');
    title.textContent = titleText;
    let titleSlot = title;
    if (crumbText) {
      const group = document.createElement('div');
      group.className = 'ytmc-title-group';
      const crumb = document.createElement('span');
      crumb.className = 'ytmc-crumb';
      crumb.textContent = crumbText;
      group.append(crumb, title);
      titleSlot = group;
    }
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'ytmc-close';
    close.setAttribute('aria-label', 'Close');
    close.textContent = '\u00d7';
    close.addEventListener('click', closePanel);
    bar.append(titleSlot, close);
    return bar;
  }

  // Reset rows: grey label with a reset icon, red and bold while waiting for the second click
  function resetButton(text, armed) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    for (const d of ['M3 12a9 9 0 1 0 3-6.7', 'M3 4v5h5']) {
      const path = document.createElementNS(ns, 'path');
      path.setAttribute('d', d);
      svg.append(path);
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.append(svg, document.createElement('span'));
    setResetButton(button, text, armed);
    return button;
  }
  function setResetButton(button, text, armed) {
    button.className = armed ? 'ytmc-reset ytmc-reset-armed' : 'ytmc-reset';
    button.lastChild.textContent = text;
  }

  function backToHub() {
    resetArmed = false;
    panelState.view = 'hub';
    render();
  }

  const chevron = () => {
    const mark = document.createElement('span');
    mark.className = 'ytmc-chevron';
    mark.setAttribute('aria-hidden', 'true');
    mark.textContent = '\u203a';
    return mark;
  };

  function infoRow(label, value) {
    const row = document.createElement('div');
    row.className = 'ytmc-info';
    const name = document.createElement('span');
    name.textContent = label;
    const val = document.createElement('span');
    val.className = 'ytmc-value';
    val.textContent = value;
    row.append(name, ' ', val);
    return row;
  }

  function notifyChange() {
    document.dispatchEvent(new Event('ytmc-change'));
  }

  function render() {
    const panel = document.getElementById('ytmc-panel');
    if (!panel || !panelState) return;
    if (panelState.view === 'hub') {
      renderHub(panel);
      return;
    }
    if (panelState.view === 'backup') {
      renderBackup(panel);
      return;
    }
    if (panelState.view === 'diagnostics') {
      renderDiagnostics(panel);
      return;
    }
    const feature = featureById(panelState.feature);
    if (!feature) {
      // Nothing valid to show: fall back to the hub rather than leaving stale rows
      panel.textContent = '';
      renderHub(panel);
      return;
    }
    renderFeature(panel, feature);
  }

  function renderFeature(panel, feature) {
    panel.textContent = '';
    const bar = panelHeader(feature.short, backToHub, 'YouTube Music');
    const desc = document.createElement('p');
    desc.className = 'ytmc-desc';
    desc.textContent = feature.desc;
    const section = document.createElement('p');
    section.className = 'ytmc-section';
    section.textContent = 'Settings';
    panel.append(bar, desc, document.createElement('hr'), section);
    panel.setAttribute('aria-label', feature.title);

    const rows = [{ key: `${feature.id}On`, label: 'Enabled', type: 'toggle', def: feature.def }, ...feature.rows];
    for (const row of rows) {
      if (row.type === 'words') {
        panel.append(wordsEditor(row));
        continue;
      }
      const button = settingRow(
        row.label,
        valueLabel(row),
        () => {
          put(row.key, !read(row));
          // Updating in place keeps the panel from rebuilding and scrolling to the top
          button.setAttribute('aria-pressed', String(read(row)));
          notifyChange();
        },
        read(row)
      );
      panel.append(button);
    }

    const armed = resetArmed === feature.id;
    const reset = resetButton(armed ? `Press again to reset ${feature.short}` : `Reset ${feature.short}`, armed);
    reset.addEventListener('click', () => {
      if (resetArmed !== feature.id) {
        resetArmed = feature.id;
        setResetButton(reset, `Press again to reset ${feature.short}`, true);
        return;
      }
      resetArmed = false;
      if (typeof GM_deleteValue === 'function') {
        GM_deleteValue(`${PREFIX}${feature.id}On`);
        for (const row of feature.rows) GM_deleteValue(`${PREFIX}${row.key}`);
      }
      notifyChange();
      drawMenu();
      render();
    });
    panel.append(document.createElement('hr'), reset);

    panel.focus({ preventScroll: true });
  }

  function renderHub(panel) {
    panel.textContent = '';

    const bar = panelHeader('YouTube Music: Custom Collection');
    const desc = document.createElement('p');
    desc.className = 'ytmc-desc';
    desc.textContent = 'Every feature in one place. Open one to change its settings.';
    panel.append(bar, desc, document.createElement('hr'));
    panel.setAttribute('aria-label', 'YouTube Music: Custom Collection');
    const heading = (text) => {
      const el = document.createElement('p');
      el.className = 'ytmc-section';
      el.textContent = text;
      panel.append(el);
    };

    heading('Features');
    const rows = [];
    // Alphabetical by the label shown here, so a new feature lands in place on its own
    const ordered = [...FEATURES].sort((a, b) => a.short.localeCompare(b.short, 'en', { sensitivity: 'base' }));
    for (const feature of ordered) {
      const button = settingRow(feature.short, isOn(feature) ? featureSummary(feature) : 'Off', () => {
        resetArmed = false;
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
    ]) {
      const button = settingRow(label, value, () => {
        resetArmed = false;
        panelState.view = view;
        render();
      });
      button.append(chevron());
      panel.append(button);
    }

    const reset = resetButton(resetArmed === true ? 'Press again to delete every setting' : 'Reset all settings', resetArmed === true);
    reset.addEventListener('click', () => {
      if (resetArmed !== true) {
        resetArmed = true;
        setResetButton(reset, 'Press again to delete every setting', true);
        return;
      }
      resetArmed = false;
      if (typeof GM_deleteValue === 'function') {
        for (const key of settingKeys()) GM_deleteValue(`${PREFIX}${key}`);
      }
      // Labels are refreshed in place so the list keeps its position
      for (const [feature, button] of rows) {
        const value = button.querySelector('.ytmc-value');
        if (value) value.textContent = isOn(feature) ? featureSummary(feature) : 'Off';
      }
      setResetButton(reset, 'Reset all settings', false);
      notifyChange();
      drawMenu();
    });
    panel.append(document.createElement('hr'), reset);

    panel.focus({ preventScroll: true });
  }

  function diagnosticsRows() {
    const stored = [...settingKeys()].filter((key) => GM_getValue(`${PREFIX}${key}`) !== undefined);
    return [
      ['Script', 'youtube-music-custom-collection'],
      ['Version', version()],
      ['Enabled features', `${FEATURES.filter(isOn).length} of ${FEATURES.length}`],
      ['Stored settings', `${stored.length} of ${settingKeys().size} keys`],
      ['Settings size', `${exportSettings().length} bytes`],
      ['Page', location.pathname],
    ];
  }

  function renderDiagnostics(panel) {
    panel.textContent = '';

    const bar = panelHeader('Diagnostics', backToHub, 'YouTube Music');
    const desc = document.createElement('p');
    desc.className = 'ytmc-desc';
    desc.textContent = 'What the script sees on this page. Useful when a feature does not seem to work.';
    panel.append(bar, desc, document.createElement('hr'));
    panel.setAttribute('aria-label', 'Diagnostics');

    for (const [label, value] of diagnosticsRows()) panel.append(infoRow(label, value));

    const copy = document.createElement('button');
    copy.type = 'button';
    copy.textContent = 'Copy report';
    copy.addEventListener('click', async () => {
      const report = diagnosticsRows()
        .map(([label, value]) => `${label}: ${value}`)
        .join('\n');
      try {
        await navigator.clipboard.writeText(report);
        copy.textContent = 'Copied';
      } catch {
        copy.textContent = 'Clipboard blocked';
      }
    });

    panel.append(document.createElement('hr'), copy);
    copy.focus();
  }

  function validValue(key, value) {
    if (key.endsWith('On')) return settingKeys().has(key) && typeof value === 'boolean';
    const row = rowOf(key);
    if (!row) return false;
    return typeof value === 'boolean';
  }

  // Keeps the good keywords of a backup and counts the rest: broken ones, and those over the limit. Blank and
  // repeated ones are tidied without being counted. null means the value is no list
  function pickWords(value) {
    if (!Array.isArray(value)) return null;
    const words = value.filter((w) => typeof w === 'string');
    const all = cleanWords(words, Infinity);
    return { value: all.slice(0, MAX_WORDS), broken: value.length - words.length, over: Math.max(0, all.length - MAX_WORDS) };
  }

  const BACKUP_MAX_BYTES = 2 * 1024 * 1024;

  function exportSettings() {
    const settings = {};
    const known = settingKeys();
    const keys =
      typeof GM_listValues === 'function'
        ? GM_listValues().filter((full) => full.startsWith(PREFIX) && known.has(full.slice(PREFIX.length)))
        : [...known].map((key) => `${PREFIX}${key}`);
    for (const full of keys) {
      const value = GM_getValue(full);
      if (value !== undefined) settings[full.slice(PREFIX.length)] = value;
    }
    return JSON.stringify(
      {
        script: 'youtube-music-custom-collection',
        version: version(),
        format: 1,
        exportedAt: new Date().toISOString(),
        settings,
      },
      null,
      2
    );
  }

  // The preview and the import read the same parse, so they cannot disagree
  function parseExport(text) {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return { error: 'That is not valid JSON.' };
    }
    const settings = data && data.settings;
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
      return { error: 'That JSON has no settings object.' };
    }
    const src = typeof data.script === 'string' ? data.script.trim() : '';
    if (src && src !== 'youtube-music-custom-collection') {
      return { error: `This export belongs to "${src}".` };
    }
    const valid = [];
    // Names of settings that cannot be used, and how many keywords stay out
    const skipped = [];
    const left = { broken: 0, over: 0 };
    for (const [key, value] of Object.entries(settings)) {
      if (rowOf(key)?.type === 'words') {
        const picked = pickWords(value);
        if (!picked) {
          skipped.push(key);
          continue;
        }
        // A list with nothing usable is left out, so it never takes the place of the user's own
        if (picked.value.length) valid.push([key, picked.value]);
        left.broken += picked.broken;
        left.over += picked.over;
      } else if (validValue(key, value)) valid.push([key, value]);
      // Keys and values outside the current features are ignored, not trusted
      else skipped.push(key);
    }
    return { valid, skipped, left };
  }

  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  // What stays out of an import: { count, text }, for example "2 broken keywords and 1 unknown or invalid setting"
  function skippedSummary({ skipped, left }) {
    const parts = [];
    if (left.broken) parts.push(plural(left.broken, 'broken keyword'));
    if (left.over) parts.push(`${plural(left.over, 'keyword')} over the limit`);
    if (skipped.length) parts.push(plural(skipped.length, 'unknown or invalid setting'));
    const text = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts.join('');
    return { count: left.broken + left.over + skipped.length, text };
  }

  // A setting by the name and value the panel shows
  function backupLine(feature, key, value) {
    if (key === `${feature.id}On`) return `${feature.short}: ${value === true ? 'On' : 'Off'}`;
    const row = rowOf(key);
    if (row.type === 'words') return `Keywords: ${pickWords(value)?.value.length || 'None'}`;
    return `${row.label}: ${value === true ? 'On' : 'Off'}`;
  }

  function featureKeysFor(f) {
    return new Set([`${f.id}On`, ...f.rows.map((r) => r.key)]);
  }

  function backupGroup(f, keys, entries) {
    const values = new Map(entries);
    // In the order of the panel
    const lines = [...keys].filter((k) => values.has(k)).map((k) => backupLine(f, k, values.get(k)));
    return { id: f.id, label: f.short, keys, entries, lines };
  }

  function storedGroupsForExport() {
    const stored = JSON.parse(exportSettings()).settings || {};
    return FEATURES.map((f) => {
      const keys = featureKeysFor(f);
      const entries = Object.entries(stored).filter(([k]) => keys.has(k));
      return backupGroup(f, keys, entries);
    });
  }

  function exportSelected(selectedIds, format) {
    const groups = storedGroupsForExport().filter((g) => selectedIds.has(g.id));
    if (format === 'txt') {
      const lines = [`youtube-music-custom-collection backup (${version()})`, `Exported: ${new Date().toISOString()}`, ''];
      for (const g of groups) {
        lines.push(`[${g.label}]`);
        if (!g.entries.length) lines.push('  (defaults only)');
        else for (const line of g.lines) lines.push(`  ${line}`);
        lines.push('');
      }
      return lines.join('\n').trimEnd() + '\n';
    }
    const settings = {};
    for (const g of groups) for (const [k, v] of g.entries) settings[k] = v;
    const payload = {
      script: 'youtube-music-custom-collection',
      version: version(),
      format: 1,
      exportedAt: new Date().toISOString(),
      settings,
    };
    return format === 'compact' ? JSON.stringify(payload) : JSON.stringify(payload, null, 2);
  }

  function groupParsedImport(parsed) {
    const out = [];
    for (const f of FEATURES) {
      const keys = featureKeysFor(f);
      const entries = parsed.valid.filter(([k]) => keys.has(k));
      if (entries.length) out.push(backupGroup(f, keys, entries));
    }
    return out;
  }

  // How many of the user's keywords a section of a backup takes the place of. The same list again replaces nothing
  function importReplaces(g) {
    const words = g.entries.find(([k]) => k === 'skipWords')?.[1];
    const mine = read(rowOf('skipWords'));
    return words && JSON.stringify(mine) !== JSON.stringify(words) ? mine.length : 0;
  }

  function applyCheckedImport(parsed, groups) {
    let applied = 0;
    for (const g of groups) {
      if (typeof GM_deleteValue === 'function') {
        // A setting the backup lacks goes back to its default. The user's keywords are only ever written over
        for (const key of g.keys) if (key !== 'skipWords') GM_deleteValue(`${PREFIX}${key}`);
      }
      for (const [key, value] of g.entries) put(key, value);
      applied += g.entries.length;
    }
    notifyChange();
    drawMenu();
    const { count } = skippedSummary(parsed);
    return `Imported ${plural(applied, 'setting')}${count ? `, skipped ${count}` : ''}.`;
  }

  // The arrow that shows and hides the details of a row
  function detailsArrow(det, name) {
    const exp = document.createElement('button');
    exp.type = 'button';
    exp.className = 'ytmc-bk-exp';
    exp.setAttribute('aria-expanded', 'false');
    exp.setAttribute('aria-label', name);
    exp.textContent = '\u203a';
    exp.addEventListener('click', () => {
      det.hidden = !det.hidden;
      exp.setAttribute('aria-expanded', String(!det.hidden));
    });
    return exp;
  }

  function renderChecklist(groups, selected, onToggle, idPrefix) {
    const list = document.createElement('div');
    list.className = 'ytmc-bk-list';
    for (const g of groups) {
      const item = document.createElement('div');
      item.className = 'ytmc-bk-item';
      const irow = document.createElement('div');
      irow.className = 'ytmc-bk-irow';
      const label = document.createElement('label');
      label.className = 'ytmc-bk-ilabel';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'ytmc-bk-cb';
      cb.id = `${idPrefix}-${g.id}`;
      cb.checked = selected.has(g.id);
      cb.addEventListener('change', () => {
        if (cb.checked) selected.add(g.id);
        else selected.delete(g.id);
        onToggle();
      });
      const name = document.createElement('span');
      name.textContent = g.label;
      const cnt = document.createElement('span');
      cnt.className = 'ytmc-bk-cnt';
      cnt.textContent = g.entries.length ? plural(g.entries.length, 'setting') : 'Defaults';
      label.append(cb, name, cnt);

      const det = document.createElement('div');
      det.className = 'ytmc-bk-det';
      det.hidden = true;
      det.textContent = g.lines.join(' \u00b7 ') || 'Using default values';

      irow.append(label, detailsArrow(det, `Details for ${g.label}`));
      item.append(irow);
      if (g.note) item.append(g.note);
      item.append(det);
      list.append(item);
    }
    return list;
  }

  function renderBackup(panel) {
    panel.textContent = '';

    if (panelState && panelState.sub === 'export') {
      const bar = panelHeader('Export', () => { panelState.sub = null; render(); }, 'YouTube Music \u203a Backup');
      panel.append(bar);
      panel.setAttribute('aria-label', 'Export');

      const groups = storedGroupsForExport();
      const selected = new Set(groups.map((g) => g.id));
      const card = document.createElement('div');
      card.className = 'ytmc-bk-card';

      const fmtField = document.createElement('div');
      fmtField.className = 'ytmc-bk-field';
      const fmtLab = document.createElement('span');
      fmtLab.id = 'ytmc-export-format-label';
      fmtLab.textContent = 'Format';
      let format = 'json';
      const fmtSeg = segmentedControl('ytmc-export-format', [['json', 'JSON'], ['compact', 'Compact'], ['txt', 'TXT']], format, (v) => {
        format = v;
        syncExport();
      });
      fmtSeg.setAttribute('aria-labelledby', fmtLab.id);
      fmtField.append(fmtLab, fmtSeg);

      const head = document.createElement('div');
      head.className = 'ytmc-bk-head';
      const incTitle = document.createElement('span');
      incTitle.className = 'ytmc-bk-title';
      incTitle.textContent = 'Select modules';
      const toggleAll = document.createElement('button');
      toggleAll.type = 'button';
      toggleAll.className = 'ytmc-bk-link';
      toggleAll.textContent = 'Deselect all';
      head.append(incTitle, toggleAll);

      const actions = document.createElement('div');
      actions.className = 'ytmc-bk-actions';
      const copyBtn = document.createElement('button');
      copyBtn.id = 'ytmc-export-copy';
      copyBtn.type = 'button';
      copyBtn.className = 'ytmc-bk-btn';
      copyBtn.textContent = 'Copy';
      const dlBtn = document.createElement('button');
      dlBtn.id = 'ytmc-export-download';
      dlBtn.type = 'button';
      dlBtn.className = 'ytmc-bk-btn is-primary';
      dlBtn.textContent = 'Download .json';
      actions.append(copyBtn, dlBtn);

      const status = document.createElement('p');
      status.className = 'ytmc-status';
      status.setAttribute('role', 'status');

      const fbWrap = document.createElement('div');
      fbWrap.className = 'ytmc-bk-fallback';
      fbWrap.hidden = true;
      const fbLab = document.createElement('label');
      fbLab.htmlFor = 'ytmc-export-fallback';
      fbLab.textContent = 'Select and copy backup';
      const fbBox = document.createElement('textarea');
      fbBox.id = 'ytmc-export-fallback';
      fbBox.readOnly = true;
      fbWrap.append(fbLab, fbBox);

      const hideFallback = () => {
        fbWrap.hidden = true;
        fbBox.value = '';
      };

      const syncExport = () => {
        toggleAll.textContent = selected.size === groups.length ? 'Deselect all' : 'Select all';
        const empty = selected.size === 0;
        copyBtn.disabled = empty;
        dlBtn.disabled = empty;
        dlBtn.textContent = format === 'txt' ? 'Download .txt' : 'Download .json';
        hideFallback();
      };

      const listEl = renderChecklist(groups, selected, syncExport, 'ytmc-exp');
      toggleAll.addEventListener('click', () => {
        const checkAll = selected.size !== groups.length;
        selected.clear();
        if (checkAll) for (const g of groups) selected.add(g.id);
        for (const cb of listEl.querySelectorAll('input[type="checkbox"]')) cb.checked = checkAll;
        syncExport();
      });

      let copyTimer = 0;
      copyBtn.addEventListener('click', async () => {
        clearTimeout(copyTimer);
        const payload = exportSelected(selected, format);
        try {
          await navigator.clipboard.writeText(payload);
          hideFallback();
          copyBtn.textContent = 'Copied';
          status.textContent = '';
          copyTimer = setTimeout(() => { if (copyBtn.isConnected) copyBtn.textContent = 'Copy'; }, 1500);
        } catch {
          status.textContent = 'Clipboard blocked. Select and copy below, or use Download.';
          fbBox.value = payload;
          fbWrap.hidden = false;
          fbBox.focus();
          fbBox.select();
        }
      });

      let dlTimer = 0;
      dlBtn.addEventListener('click', () => {
        clearTimeout(dlTimer);
        const ext = format === 'txt' ? 'txt' : 'json';
        const content = exportSelected(selected, format);
        const stamp = new Date().toISOString().slice(0, 10);
        const blob = new Blob([content], { type: ext === 'txt' ? 'text/plain' : 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `youtube-music-custom-collection-${stamp}.${ext}`;
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        dlBtn.textContent = 'Downloaded';
        dlTimer = setTimeout(() => { if (dlBtn.isConnected) syncExport(); }, 1500);
      });

      card.append(fmtField, head, listEl, actions, fbWrap);
      panel.append(card, status);
      syncExport();
      panel.focus({ preventScroll: true });
      return;
    }

    if (panelState && panelState.sub === 'import') {
      const bar = panelHeader('Import', () => { panelState.sub = null; render(); }, 'YouTube Music \u203a Backup');
      panel.append(bar);
      panel.setAttribute('aria-label', 'Import');

      const warn = document.createElement('div');
      warn.className = 'ytmc-bk-warn';
      warn.textContent = 'Importing will replace the settings you check below. Unchecked sections stay untouched.';
      panel.append(warn);

      const srcCard = document.createElement('div');
      srcCard.className = 'ytmc-bk-card';
      const srcTitle = document.createElement('p');
      srcTitle.className = 'ytmc-bk-title';
      srcTitle.textContent = 'Choose a backup source';

      const fileInput = document.createElement('input');
      fileInput.id = 'ytmc-backup-file';
      fileInput.type = 'file';
      fileInput.accept = '.json,application/json';
      fileInput.hidden = true;
      fileInput.style.display = 'none';

      const fileRow = document.createElement('div');
      fileRow.className = 'ytmc-bk-src';
      const fileBtn = document.createElement('button');
      fileBtn.id = 'ytmc-backup-file-btn';
      fileBtn.type = 'button';
      fileBtn.className = 'ytmc-bk-btn';
      fileBtn.textContent = 'Select .json file';
      const fileName = document.createElement('span');
      fileName.className = 'ytmc-bk-file-name';
      const clearFileBtn = document.createElement('button');
      clearFileBtn.id = 'ytmc-backup-file-clear';
      clearFileBtn.type = 'button';
      clearFileBtn.className = 'ytmc-bk-link';
      clearFileBtn.textContent = 'Clear';
      clearFileBtn.hidden = true;
      fileRow.append(fileBtn, fileName, clearFileBtn);

      const pasteHead = document.createElement('div');
      pasteHead.className = 'ytmc-bk-head';
      const pasteLab = document.createElement('label');
      pasteLab.htmlFor = 'ytmc-backup';
      pasteLab.style.fontSize = '12px';
      pasteLab.textContent = 'Or paste JSON';
      const clearPasteBtn = document.createElement('button');
      clearPasteBtn.id = 'ytmc-backup-paste-clear';
      clearPasteBtn.type = 'button';
      clearPasteBtn.className = 'ytmc-bk-link';
      clearPasteBtn.textContent = 'Clear';
      clearPasteBtn.hidden = true;
      pasteHead.append(pasteLab, clearPasteBtn);

      const box = document.createElement('textarea');
      box.id = 'ytmc-backup';
      box.className = 'ytmc-bk-ta';
      box.spellcheck = false;
      box.placeholder = 'Paste exported JSON here';

      const srcHint = document.createElement('p');
      srcHint.className = 'ytmc-bk-hint';

      srcCard.append(srcTitle, fileRow, fileInput, pasteHead, box, srcHint);
      panel.append(srcCard);

      const previewWrap = document.createElement('div');
      const status = document.createElement('p');
      status.className = 'ytmc-status';
      status.setAttribute('role', 'status');
      panel.append(previewWrap, status);

      let fileText = '';
      let loadedFileName = '';

      function renderPreview() {
        importDisarm = null;
        previewWrap.textContent = '';
        const hasFile = Boolean(loadedFileName);
        const hasPaste = Boolean(box.value.trim());

        fileBtn.disabled = hasPaste;
        clearFileBtn.hidden = !hasFile;
        fileName.textContent = loadedFileName;

        box.disabled = hasFile;
        clearPasteBtn.hidden = !hasPaste;

        if (hasFile) srcHint.textContent = 'Clear the selected file to paste JSON instead.';
        else if (hasPaste) srcHint.textContent = 'Clear the pasted JSON to select a file instead.';
        // Without a sentence the line keeps its height, so nothing below it moves
        else srcHint.textContent = '\u00a0';

        const raw = hasFile ? fileText : box.value;
        if (!raw.trim()) return;

        const parsed = parseExport(raw);
        if (parsed.error) {
          const errCard = document.createElement('div');
          errCard.className = 'ytmc-bk-card';
          const err = document.createElement('p');
          err.className = 'ytmc-bk-err';
          err.textContent = parsed.error;
          errCard.append(err);
          previewWrap.append(errCard);
          return;
        }

        const groups = groupParsedImport(parsed);
        if (!groups.length) {
          const errCard = document.createElement('div');
          errCard.className = 'ytmc-bk-card';
          const err = document.createElement('p');
          err.className = 'ytmc-bk-err';
          err.textContent = 'No recognised settings found in this backup.';
          errCard.append(err);
          previewWrap.append(errCard);
          return;
        }

        const checked = new Set(groups.map((g) => g.id));
        const pCard = document.createElement('div');
        pCard.className = 'ytmc-bk-card';
        pCard.id = 'ytmc-import-preview';

        const pHead = document.createElement('div');
        pHead.className = 'ytmc-bk-head';
        const pTitle = document.createElement('span');
        pTitle.className = 'ytmc-bk-title';
        const pToggle = document.createElement('button');
        pToggle.type = 'button';
        pToggle.className = 'ytmc-bk-link';
        pToggle.textContent = 'Deselect all';
        pHead.append(pTitle, pToggle);

        const applyBtn = document.createElement('button');
        applyBtn.id = 'ytmc-import';
        applyBtn.type = 'button';
        applyBtn.className = 'ytmc-bk-btn is-primary';

        let armed = false;

        // A section whose keywords take the place of the user's says so on a line of its own
        for (const g of groups) {
          g.replaces = importReplaces(g);
          if (!g.replaces) continue;
          g.note = document.createElement('p');
          g.note.className = 'ytmc-bk-note';
        }

        const syncApply = () => {
          armed = false;
          importDisarm = null;
          applyBtn.classList.remove('is-armed');
          for (const g of groups) {
            if (g.note) g.note.textContent = `${g.done ? 'Replaced' : checked.has(g.id) ? 'Replaces' : 'Keeps'} your ${plural(g.replaces, 'keyword')}`;
          }
          const picked = groups.filter((g) => checked.has(g.id));
          const count = picked.reduce((sum, g) => sum + g.entries.length, 0);
          pTitle.textContent = `Import preview (${count && picked.every((g) => g.done) ? 'already applied' : 'not applied yet'})`;
          pToggle.textContent = checked.size === groups.length ? 'Deselect all' : 'Select all';
          applyBtn.disabled = checked.size === 0;
          applyBtn.textContent = count
            ? `Apply ${count} checked setting${count === 1 ? '' : 's'}`
            : 'Select at least one section';
        };

        const listEl = renderChecklist(groups, checked, syncApply, 'ytmc-imp');
        pToggle.addEventListener('click', () => {
          const checkAll = checked.size !== groups.length;
          checked.clear();
          if (checkAll) for (const g of groups) checked.add(g.id);
          for (const cb of listEl.querySelectorAll('input[type="checkbox"]')) cb.checked = checkAll;
          syncApply();
        });

        applyBtn.addEventListener('click', () => {
          const picked = groups.filter((g) => checked.has(g.id));
          if (!picked.length) return;
          const lost = picked.find((g) => g.replaces && !g.done);
          if (lost && !armed) {
            armed = true;
            applyBtn.classList.add('is-armed');
            applyBtn.textContent = `Press again to replace ${plural(lost.replaces, 'keyword')}`;
            importDisarm = syncApply;
            return;
          }
          status.textContent = applyCheckedImport(parsed, picked);
          for (const g of picked) g.done = true;
          syncApply();
        });
        applyBtn.addEventListener('blur', () => { if (armed) syncApply(); });

        pCard.append(pHead, listEl);
        const { count: out, text } = skippedSummary(parsed);
        if (out) {
          const line = document.createElement('p');
          line.className = 'ytmc-bk-hint';
          line.textContent = `${text} will be skipped.`;
          if (parsed.skipped.length) {
            const item = document.createElement('div');
            item.className = 'ytmc-bk-item';
            const irow = document.createElement('div');
            irow.className = 'ytmc-bk-irow';
            const det = document.createElement('div');
            det.className = 'ytmc-bk-det';
            det.hidden = true;
            det.textContent = parsed.skipped.join(', ');
            irow.append(line, detailsArrow(det, 'Names of the skipped settings'));
            item.append(irow, det);
            pCard.append(item);
          } else pCard.append(line);
        }
        pCard.append(applyBtn);
        previewWrap.append(pCard);
        syncApply();
      }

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
          loadedFileName = file.name;
          status.textContent = '';
          renderPreview();
        } catch {
          status.textContent = 'Could not read that file.';
        }
      });
      clearFileBtn.addEventListener('click', () => { fileText = ''; loadedFileName = ''; status.textContent = ''; renderPreview(); });
      clearPasteBtn.addEventListener('click', () => { box.value = ''; status.textContent = ''; renderPreview(); });
      box.addEventListener('input', () => { status.textContent = ''; renderPreview(); });

      renderPreview();
      fileBtn.focus();
      return;
    }

    const bar = panelHeader('Backup', backToHub, 'YouTube Music');
    const desc = document.createElement('p');
    desc.className = 'ytmc-desc';
    desc.textContent = 'Save your settings to a file, or restore them from one.';
    panel.append(bar, desc, document.createElement('hr'));
    panel.setAttribute('aria-label', 'Backup');

    const storedCount = Object.keys(JSON.parse(exportSettings()).settings || {}).length;
    const mkNav = (label, value, fn) => {
      const btn = settingRow(label, value, fn);
      const chev = document.createElement('span');
      chev.className = 'ytmc-chevron';
      chev.setAttribute('aria-hidden', 'true');
      chev.textContent = '\u203a';
      btn.append(chev);
      return btn;
    };
    const expRow = mkNav('Export', storedCount ? plural(storedCount, 'setting') : 'Defaults only', () => {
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

  function openPanel(view) {
    if (document.getElementById('ytmc-backdrop')) closePanel();
    lastFocus = document.activeElement;
    const style = document.createElement('style');
    style.id = 'ytmc-style';
    style.textContent = CSS;
    document.head.append(style);

    const backdrop = document.createElement('div');
    backdrop.id = 'ytmc-backdrop';
    backdrop.addEventListener('mousedown', (e) => {
      if (e.target === backdrop) closePanel();
    });

    const panel = document.createElement('div');
    panel.id = 'ytmc-panel';
    panel.tabIndex = -1;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', 'YouTube Music: Custom Collection');

    backdrop.append(panel);
    document.body.append(backdrop);
    lockPageScroll();
    document.addEventListener('keydown', panelKey, true);
    panelState = { view: view || 'hub', feature: null };
    render();
  }

  // ---------- prefer song ----------

  {
    // The toggle also works when pressed early, but it can land on another track, so the first try waits
    const WARMUP = 2000;
    const MAX_TRIES = 3;
    const TICK = 1000;
    const HIDE = rowOf('hideToggle');

    const style = document.createElement('style');
    style.id = 'ytmc-song';
    (document.head || document.documentElement).append(style);

    let painted = '';
    function paint() {
      const css = featureOn('song') && read(HIDE) ? 'ytmusic-av-toggle { display: none !important; }' : '';
      if (css === painted) return;
      painted = css;
      style.textContent = css;
    }

    function currentId() {
      const fromUrl = new URLSearchParams(location.search).get('v');
      if (fromUrl) return fromUrl;
      const player = document.getElementById('movie_player');
      if (player && typeof player.getVideoData === 'function') {
        try {
          const vid = player.getVideoData()?.video_id;
          if (vid) return vid;
        } catch {}
      }
      const link = document.querySelector('ytmusic-player-bar a[href*="watch?v="], #movie_player a[href*="watch?v="]');
      if (link) {
        const m = (link.getAttribute('href') || '').match(/[?&]v=([^&]+)/);
        if (m) return m[1];
      }
      const bar = document.querySelector('ytmusic-player-bar');
      if (bar) {
        const title = (bar.querySelector('.title')?.textContent || '').trim();
        const byline = (bar.querySelector('.byline')?.textContent || '').trim();
        if (title) return `bar:${title}|${byline}`;
      }
      return '';
    }

    // The host attributes carry the mode, and the two buttons mirror it in aria-pressed
    function mode(toggle) {
      if (toggle.getAttribute('is-video-playback-mode-selected') === 'true') return 'video';
      if (toggle.getAttribute('is-audio-playback-mode-selected') === 'true') return 'song';
      const video = toggle.querySelector('.video-button');
      const song = toggle.querySelector('.song-button');
      if (video && video.getAttribute('aria-pressed') === 'true') return 'video';
      if (song && song.getAttribute('aria-pressed') === 'true') return 'song';
      return '';
    }

    let tries = 0;
    let lastId = '';
    let firstSeen = 0;

    function tick() {
      paint();
      if (!featureOn('song')) return;
      const id = currentId();
      if (id !== lastId) {
        lastId = id;
        tries = 0;
        firstSeen = 0;
      }
      if (!id) return;
      const toggle = document.querySelector('ytmusic-av-toggle');
      if (!toggle || mode(toggle) !== 'video') return;
      const button = toggle.querySelector('.song-button');
      if (!button) return;
      if (!firstSeen) firstSeen = Date.now();
      if (tries >= MAX_TRIES) return;
      if (Date.now() - firstSeen < WARMUP) return;
      const player = document.querySelector('video');
      if (player && player.currentTime < 1) return;
      tries++;
      button.click();
    }

    document.addEventListener('ytmc-change', () => {
      lastId = '';
      tries = 0;
      firstSeen = 0;
      tick();
    });
    document.addEventListener('yt-navigate-finish', tick);
    setInterval(tick, TICK);
    tick();
  }

  // ---------- quiet page ----------

  {
    const TICK = 1000;
    const PROMO_CSS = [
      'ytmusic-mealbar-promo-renderer',
      'ytmusic-statement-banner-renderer',
      'ytmusic-background-promo-renderer',
    ].join(', ');
    const SHELVES = 'ytmusic-carousel-shelf-renderer, ytmusic-shelf-renderer, ytmusic-item-section-renderer';
    // Add other UI languages here; case and spacing are normalized
    const SHORTS_TITLES = new Set(['shorts', 'shorts video']);
    const squash = (s) => s.replace(/\s+/g, ' ').trim().toLowerCase();

    const shortsOn = () => featureOn('quiet') && read(rowOf('shorts'));
    const promosOn = () => featureOn('quiet') && read(rowOf('promos'));

    const style = document.createElement('style');
    style.id = 'ytmc-quiet';
    (document.head || document.documentElement).append(style);

    let painted = '';
    function paint() {
      const rules = [];
      if (shortsOn()) rules.push('[data-ytmc-off="shorts"] { display: none !important; }');
      if (promosOn()) rules.push(`${PROMO_CSS}, [data-ytmc-off="promo"] { display: none !important; }`);
      const css = rules.join('\n');
      if (css === painted) return;
      painted = css;
      style.textContent = css;
    }

    function shelfTitle(shelf) {
      const header = shelf.querySelector(
        ':scope > #header, :scope > .header, :scope > ytmusic-carousel-shelf-basic-header-renderer, :scope > ytmusic-shelf-header-renderer'
      );
      if (header) return header.querySelector('#title, yt-formatted-string.title, .title');
      return shelf.querySelector(':scope > #title, :scope > yt-formatted-string.title, :scope > .title');
    }

    function hideShorts() {
      for (const shelf of document.querySelectorAll(SHELVES)) {
        const title = shelfTitle(shelf);
        const isShorts = Boolean(title && SHORTS_TITLES.has(squash(title.textContent)));
        if (isShorts) shelf.setAttribute('data-ytmc-off', 'shorts');
        else if (shelf.getAttribute('data-ytmc-off') === 'shorts') shelf.removeAttribute('data-ytmc-off');
      }
    }

    function hidePromos() {
      for (const entry of document.querySelectorAll('ytmusic-guide-entry-renderer')) {
        const premiumLink = entry.querySelector('a[href*="premium"]');
        const anyLink = entry.querySelector('a[href]');
        const text = squash(entry.textContent);
        // A playlist can be called Premium too, so an ordinary link without "premium" in its href is left alone
        const isPromo = Boolean(premiumLink || (!anyLink && text.includes('premium') && text.length <= 24));
        if (isPromo) entry.setAttribute('data-ytmc-off', 'promo');
        else if (entry.getAttribute('data-ytmc-off') === 'promo') entry.removeAttribute('data-ytmc-off');
      }
    }

    function scan() {
      paint();
      if (shortsOn()) hideShorts();
      if (promosOn()) hidePromos();
    }

    document.addEventListener('ytmc-change', scan);
    document.addEventListener('yt-navigate-finish', scan);
    setInterval(scan, TICK);
    scan();
  }

  // ---------- dismiss paused prompt ----------

  {
    const DONE = 'data-ytmc-paused-done';
    const TICK = 1000;
    // Closing the prompt does not always restart the track, so playback is checked once afterwards
    const RESUME_DELAY = 500;
    const squash = (s) => s.replace(/\s+/g, ' ').trim().toLowerCase();
    // Add other UI languages here; case and spacing are normalized
    const PHRASES = [
      'video paused. continue watching?',
      'video dijeda. lanjutkan menonton?',
      'are you still listening?',
      'apakah anda masih mendengarkan?',
      'are you still watching?',
      'apakah anda masih menonton?',
    ];
    const YES = new Set(['yes', 'ya', 'continue', 'lanjutkan', 'continue watching', 'lanjutkan menonton', 'resume']);
    const PROMPT = 'ytmusic-you-there-renderer';
    const DIALOG = `${PROMPT}, tp-yt-paper-dialog, yt-confirm-dialog-renderer`;
    const BUTTON = 'yt-button-renderer button, button, tp-yt-paper-button';

    const on = () => featureOn('paused');
    const visible = (el) => el.getClientRects().length > 0;

    function isPrompt(dialog) {
      // The renderer exists only for this prompt, so its tag is proof enough in any language
      if (dialog.matches(PROMPT) || dialog.querySelector(PROMPT)) return true;
      const text = squash(dialog.textContent || '');
      return PHRASES.some((p) => text.includes(p));
    }

    function resume() {
      const video = document.querySelector('video');
      if (!on() || !video || !video.paused) return;
      const played = video.play();
      if (played && typeof played.catch === 'function') played.catch(() => {});
    }

    function answer(dialog) {
      // The outer dialog speaks for the renderer inside it, so one appearance gets one click
      if (dialog.parentElement && dialog.parentElement.closest(DIALOG)) return false;
      if (dialog.hasAttribute(DONE) || !visible(dialog) || !isPrompt(dialog)) return false;
      const buttons = [...dialog.querySelectorAll(BUTTON)];
      let button = buttons.find((b) => YES.has(squash(b.textContent)));
      const renderer = dialog.matches(PROMPT) ? dialog : dialog.querySelector(PROMPT);
      // The renderer has a single confirming button, so an unknown label still points at it
      if (!button && renderer) button = renderer.querySelector(BUTTON);
      if (!button) return false;
      dialog.setAttribute(DONE, '');
      button.click();
      setTimeout(resume, RESUME_DELAY);
      return true;
    }

    function scan() {
      // A dialog that was hidden is shown again later as the same node
      for (const done of document.querySelectorAll(`[${DONE}]`)) {
        if (!visible(done)) done.removeAttribute(DONE);
      }
      if (!on()) return;
      for (const dialog of document.querySelectorAll(DIALOG)) answer(dialog);
    }

    let raf = 0;
    new MutationObserver((list) => {
      if (!on() || raf) return;
      if (!list.some((m) => m.addedNodes.length)) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        scan();
      });
    }).observe(document.documentElement, { childList: true, subtree: true });

    document.addEventListener('ytmc-change', scan);
    // Showing a hidden dialog again changes only its style, which the observer above does not watch
    setInterval(scan, TICK);
    // Content already present at document-idle never fires a mutation
    if (document.body) scan();
  }

  // ---------- skip by keyword ----------

  {
    // A queue where every track matches would otherwise be skipped to the end
    const MAX_STREAK = 5;
    const TICK = 1000;
    const NEXT = 'ytmusic-player-bar .next-button';
    const WORDS = rowOf('skipWords');
    const ARTIST = rowOf('skipArtist');

    // Whole words only, bounded by any letter or digit, so live leaves Alive and Deliver alone
    function matcher(list) {
      if (!list.length) return null;
      const parts = list.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'));
      const pattern = new RegExp(`(?:^|[^\\p{L}\\p{N}])(?:${parts.join('|')})(?:$|[^\\p{L}\\p{N}])`, 'iu');
      return (text) => pattern.test(text);
    }

    function readTrack() {
      const bar = document.querySelector('ytmusic-player-bar');
      if (!bar) return null;
      const title = squashSpace(bar.querySelector('.title')?.textContent || '');
      if (!title) return null;
      return { title, byline: squashSpace(bar.querySelector('.byline')?.textContent || '') };
    }

    const trackKey = (track) => `${track.title} | ${track.byline}`.toLowerCase();

    let lastKey = '';
    // Recent skips, so Previous can walk back over several of them
    const skipped = new Set();
    const MAX_REMEMBERED = 20;
    let streak = 0;

    function tick() {
      if (!featureOn('skip')) return;
      const track = readTrack();
      if (!track) return;
      const key = trackKey(track);
      if (key === lastKey) return;
      lastKey = key;
      const test = matcher(read(WORDS));
      const hit = !!test && (test(track.title) || (read(ARTIST) && test(track.byline)));
      if (!hit) {
        streak = 0;
        return;
      }
      // A track the user went back to after a skip is one they chose to hear
      if (skipped.has(key) || streak >= MAX_STREAK) return;
      const next = document.querySelector(NEXT);
      if (!next) {
        lastKey = '';
        return;
      }
      skipped.add(key);
    if (skipped.size > MAX_REMEMBERED) skipped.delete(skipped.values().next().value);
      streak++;
      next.click();
    }

    // A changed setting applies to the track that is playing now
    document.addEventListener('ytmc-change', () => {
      lastKey = '';
      streak = 0;
      tick();
    });
    // One tick per second costs less than watching every text change in the player bar
    setInterval(tick, TICK);
    tick();
  }

  // ---------- menu ----------

  const menuIds = [];

  function drawMenu() {
    if (typeof GM_registerMenuCommand !== 'function') return;
    if (menuIds.length) {
      if (typeof GM_unregisterMenuCommand !== 'function') return;
      for (const id of menuIds) GM_unregisterMenuCommand(id);
      menuIds.length = 0;
    }
    const id = GM_registerMenuCommand('YouTube Music: Custom Collection', () => openPanel('hub'));
    if (id !== undefined && id !== null) menuIds.push(id);
  }

  drawMenu();
})();
