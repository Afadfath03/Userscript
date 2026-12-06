// ==UserScript==
// @name         YouTube Music: Skip by Keyword
// @namespace    https://github.com/Afadfath03/Userscript
// @version      1.5
// @description  Skips tracks whose title, and optionally artist, contains a word from your list, such as live, remix or sped up
// @author       Afadfath03
// @homepageURL  https://github.com/Afadfath03/Userscript
// @supportURL   https://github.com/Afadfath03/Userscript/issues
// @downloadURL  https://raw.githubusercontent.com/Afadfath03/Userscript/main/scripts/youtube-music/youtube-music-skip-by-keyword.user.js
// @updateURL    https://raw.githubusercontent.com/Afadfath03/Userscript/main/scripts/youtube-music/youtube-music-skip-by-keyword.user.js
// @icon         https://raw.githubusercontent.com/Afadfath03/Userscript/main/assets/icons/youtube-music/youtube-music-skip-by-keyword.png
// @license      MIT
// @match        https://music.youtube.com/*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// ==/UserScript==

(() => {
  // Player pages in a frame carry no player bar of their own
  if (window.self !== window.top) return;

  const ON = 'ytsk.on';
  const WORDS = 'ytsk.words';
  const ARTIST = 'ytsk.artist';
  const MAX_WORDS = 100;
  const MAX_LENGTH = 100;
  // A queue where every track matches would otherwise be skipped to the end
  const MAX_STREAK = 5;
  const TICK = 1000;
  const NEXT = 'ytmusic-player-bar .next-button';

  const squash = (s) => s.replace(/\s+/g, ' ').trim();
  const on = () => GM_getValue(ON, true) === true;
  const artistOn = () => GM_getValue(ARTIST, false) === true;

  function cleanList(list) {
    const seen = new Set();
    const out = [];
    for (const item of list) {
      if (typeof item !== 'string') continue;
      const word = squash(item).slice(0, MAX_LENGTH);
      const folded = word.toLowerCase();
      if (!word || seen.has(folded)) continue;
      seen.add(folded);
      out.push(word);
      if (out.length === MAX_WORDS) break;
    }
    return out;
  }

  const parseWords = (text) => cleanList(String(text).split(/[\n,]/));

  const words = () => {
    const stored = GM_getValue(WORDS, []);
    return Array.isArray(stored) ? cleanList(stored) : [];
  };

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
    const title = squash(bar.querySelector('.title')?.textContent || '');
    if (!title) return null;
    return { title, byline: squash(bar.querySelector('.byline')?.textContent || '') };
  }

  const trackKey = (track) => `${track.title} | ${track.byline}`.toLowerCase();

  let lastKey = '';
  // Recent skips, so Previous can walk back over several of them
  const skipped = new Set();
  const MAX_REMEMBERED = 20;
  let streak = 0;

  function tick() {
    if (!on()) return;
    const track = readTrack();
    if (!track) return;
    const key = trackKey(track);
    if (key === lastKey) return;
    lastKey = key;
    const test = matcher(words());
    const hit = !!test && (test(track.title) || (artistOn() && test(track.byline)));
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
  function recheck() {
    lastKey = '';
    streak = 0;
    drawMenu();
    tick();
  }

  const BACKUP_CSS = `
#ytsk-backdrop{position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.6)}
#ytsk-panel,#ytsk-panel *{box-sizing:border-box}
#ytsk-panel{width:clamp(320px,88vw,420px);max-height:min(80dvh,560px);display:flex;flex-direction:column;overflow:hidden;border-radius:14px;background:#212121;color:#fff;box-shadow:0 16px 40px rgba(0,0,0,.6);font-family:Roboto,Arial,sans-serif}
#ytsk-panel .ytp-head{display:grid;grid-template-columns:36px 1fr 36px;align-items:center;padding:10px 12px 8px;border-bottom:1px solid rgba(255,255,255,.12)}
#ytsk-panel h2{margin:0;text-align:center;font-size:15px;font-weight:600}
#ytsk-panel .ytp-body{flex:1 1 auto;overflow-y:auto;overscroll-behavior:contain;padding:8px 0 12px}
#ytsk-panel .ytp-desc{margin:4px 16px 8px;font-size:12.5px;line-height:1.45;color:#aaa}
#ytsk-panel hr{margin:6px 0;border:0;border-top:1px solid rgba(255,255,255,.12)}
#ytsk-panel button{display:flex;align-items:center;gap:10px;width:100%;min-height:44px;padding:0 16px;border:0;background:none;color:inherit;font:inherit;font-size:14px;text-align:left;cursor:pointer}
#ytsk-panel button:hover:not(:disabled){background:rgba(255,255,255,.08)}
#ytsk-panel button:focus-visible{outline:2px solid #3ea6ff;outline-offset:-2px}
#ytsk-panel .ytp-icon{width:36px;height:36px;min-height:36px;padding:0;justify-content:center;border-radius:50%;font-size:18px}
#ytsk-panel .ytp-val{margin-left:auto;font-size:13px;color:#aaa}
#ytsk-panel .ytp-chev{font-size:16px;opacity:.6}
#ytsk-panel .ytp-status{margin:4px 16px 10px;min-height:16px;font-size:12px;color:#aaa}
#ytsk-panel .ytp-bk-card{margin:10px 14px;padding:12px 14px;border-radius:12px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.14);display:flex;flex-direction:column;gap:10px}
#ytsk-panel .ytp-bk-title{margin:0;font-size:13.5px;font-weight:600}
#ytsk-panel .ytp-bk-warn{margin:10px 14px 2px;padding:10px 12px;border-radius:8px;border-left:3px solid #f9ab00;background:rgba(249,171,0,.14);font-size:12.5px;line-height:1.45}
#ytsk-panel .ytp-bk-field{display:flex;flex-direction:column;gap:4px}
#ytsk-panel .ytp-bk-field label{font-size:12px;color:#aaa}
#ytsk-panel .ytp-bk-select{width:100%;min-height:36px;padding:6px 10px;border-radius:8px;border:1px solid rgba(255,255,255,.22);background:#121212;color:inherit;font:inherit;font-size:13px;cursor:pointer}
#ytsk-panel .ytp-bk-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
#ytsk-panel .ytp-bk-link{width:auto;min-height:28px;padding:0 8px;border-radius:6px;font-size:12px;color:#3ea6ff}
#ytsk-panel button[hidden]{display:none}
#ytsk-panel .ytp-bk-list{display:flex;flex-direction:column;gap:4px}
#ytsk-panel .ytp-bk-item{border-radius:8px;border:1px solid rgba(255,255,255,.14);background:rgba(0,0,0,.22)}
#ytsk-panel .ytp-bk-irow{display:flex;align-items:center;gap:8px;padding:6px 10px}
#ytsk-panel .ytp-bk-ilabel{flex:1 1 auto;min-width:0;display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer}
#ytsk-panel input[type="checkbox"].ytp-bk-cb{display:inline-block;flex:0 0 auto;width:16px;height:16px;margin:0;accent-color:#3ea6ff;cursor:pointer}
#ytsk-panel .ytp-bk-cnt{margin-left:auto;font-size:12px;color:#aaa;font-variant-numeric:tabular-nums}
#ytsk-panel .ytp-bk-exp{width:28px;min-height:28px;padding:0;justify-content:center;border-radius:6px;font-size:13px;color:#aaa}
#ytsk-panel .ytp-bk-det{padding:6px 12px 8px 34px;border-top:1px solid rgba(255,255,255,.1);font-size:12px;line-height:1.45;color:#aaa;word-break:break-word}
#ytsk-panel .ytp-bk-det[hidden]{display:none}
#ytsk-panel .ytp-bk-actions{display:flex;gap:8px}
#ytsk-panel .ytp-bk-btn{flex:1 1 0;min-height:38px;padding:0 14px;border-radius:20px;justify-content:center;font-size:13px;font-weight:500;background:rgba(255,255,255,.12)}
#ytsk-panel .ytp-bk-btn.is-primary{background:#3ea6ff;color:#0f0f0f}
#ytsk-panel .ytp-bk-btn:disabled{opacity:.45;cursor:not-allowed}
#ytsk-panel .ytp-bk-src{display:flex;align-items:center;gap:8px}
#ytsk-panel .ytp-bk-file-name{flex:1 1 auto;min-width:0;font-size:12px;color:#aaa;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ytsk-panel .ytp-bk-ta{display:block;width:100%;min-height:110px;padding:8px 10px;border:1px solid rgba(255,255,255,.22);border-radius:8px;background:transparent;color:inherit;font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;resize:vertical}
#ytsk-panel .ytp-bk-ta:disabled{opacity:.45;cursor:not-allowed}
#ytsk-panel .ytp-bk-hint{margin:0;font-size:12px;color:#aaa}
#ytsk-panel .ytp-bk-err{margin:0;font-size:12px;color:#ff6b6b}
`;

  let bkSub = null;
  let lastBackupTrigger = null;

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

  function closeBackup() {
    bkSub = null;
    document.removeEventListener('keydown', onBackupKey, true);
    const backdrop = document.getElementById('ytsk-backdrop');
    if (backdrop) {
      backdrop.remove();
      unlockPageScroll();
    }
    document.getElementById('ytsk-style')?.remove();
    if (lastBackupTrigger && lastBackupTrigger.isConnected) lastBackupTrigger.focus?.();
    lastBackupTrigger = null;
  }

  function onBackupKey(e) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      const active = document.activeElement;
      if (active && active.id === 'ytsk-backup' && active.value.trim()) {
        document.querySelector('#ytsk-panel [aria-label="Close"]')?.focus();
        return;
      }
      if (bkSub) {
        bkSub = null;
        renderBackupPanel();
        return;
      }
      closeBackup();
      return;
    }
    if (e.key !== 'Tab') return;
    const panel = document.getElementById('ytsk-panel');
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

  function renderBackupPanel() {
    const panel = document.getElementById('ytsk-panel');
    if (!panel) return;
    panel.textContent = '';

    const GROUPS = [
      { id: 'general', label: 'General', keys: [['on', ON], ['artist', ARTIST]] },
      { id: 'words', label: 'Keywords', keys: [['words', WORDS]] },
    ];
    const fmtVal = (v) => (typeof v === 'boolean' ? (v ? 'On' : 'Off') : Array.isArray(v) ? `${v.length} item${v.length === 1 ? '' : 's'}` : String(v));
    const storedGroups = () => GROUPS.map((g) => ({
      ...g,
      entries: g.keys.map(([k, full]) => [k, GM_getValue(full)]).filter(([, v]) => v !== undefined),
    }));
    const scriptVer = (typeof GM_info === 'object' && GM_info && GM_info.script && GM_info.script.version) ? String(GM_info.script.version) : '1.4';
    const buildExport = (selIds, fmt) => {
      const gs = storedGroups().filter((g) => selIds.has(g.id));
      if (fmt === 'txt') {
        const lines = [`youtube-music-skip-by-keyword backup (${scriptVer})`, `Exported: ${new Date().toISOString()}`, ''];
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
      const payload = { script: 'youtube-music-skip-by-keyword', version: scriptVer, format: 1, exportedAt: new Date().toISOString(), settings };
      return fmt === 'compact' ? JSON.stringify(payload) : JSON.stringify(payload, null, 2);
    };
    const parseBackup = (text) => {
      let data;
      try { data = JSON.parse(text); } catch { return { error: 'That is not valid JSON.' }; }
      const settings = data && data.settings;
      if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return { error: 'That JSON has no settings object.' };
      const src = typeof data.script === 'string' ? data.script.trim() : '';
      const fromCol = src === 'youtube-music-custom-collection';
      if (src && src !== 'youtube-music-skip-by-keyword' && !fromCol) return { error: `This export belongs to "${src}".` };
      const valid = []; const skipped = [];
      for (const [rk, v] of Object.entries(settings)) {
        const k = fromCol ? (rk === 'skipOn' ? 'on' : rk === 'skipWords' ? 'words' : rk === 'skipArtist' ? 'artist' : '') : rk;
        if ((k === 'on' || k === 'artist') && typeof v === 'boolean') valid.push([k, v]);
        else if (k === 'words' && Array.isArray(v) && v.every((w) => typeof w === 'string')) valid.push([k, cleanList(v)]);
        else if (!fromCol || k) skipped.push(rk);
      }
      return { valid, skipped };
    };
    const makeHead = (title, onBack) => {
      const h = document.createElement('div'); h.className = 'ytp-head';
      if (onBack) {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'ytp-icon'; b.setAttribute('aria-label', 'Back'); b.textContent = '\u2190';
        b.addEventListener('click', onBack); h.append(b);
      } else h.append(document.createElement('span'));
      const h2 = document.createElement('h2'); h2.textContent = title;
      const x = document.createElement('button'); x.type = 'button'; x.className = 'ytp-icon'; x.setAttribute('aria-label', 'Close'); x.textContent = '\u00d7';
      x.addEventListener('click', closeBackup);
      h.append(h2, x); return h;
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

    const body = document.createElement('div'); body.className = 'ytp-body';

    if (bkSub === 'export') {
      panel.append(makeHead('Export', () => { bkSub = null; renderBackupPanel(); }), body);
      const gs = storedGroups(); const sel = new Set(gs.map((g) => g.id));
      const card = document.createElement('div'); card.className = 'ytp-bk-card';
      const fmtField = document.createElement('div'); fmtField.className = 'ytp-bk-field';
      const fmtLab = document.createElement('label'); fmtLab.htmlFor = 'ytsk-export-format'; fmtLab.textContent = 'Format';
      const fmtSel = document.createElement('select'); fmtSel.id = 'ytsk-export-format'; fmtSel.className = 'ytp-bk-select';
      for (const [v, t] of [['json', 'JSON (Formatted)'], ['compact', 'JSON (Compact)'], ['txt', 'Plain text summary (.txt)']]) { const o = document.createElement('option'); o.value = v; o.textContent = t; fmtSel.append(o); }
      fmtField.append(fmtLab, fmtSel);
      const hd = document.createElement('div'); hd.className = 'ytp-bk-head';
      const ti = document.createElement('span'); ti.className = 'ytp-bk-title'; ti.textContent = 'Select sections';
      const tg = document.createElement('button'); tg.type = 'button'; tg.className = 'ytp-bk-link'; tg.textContent = 'Deselect all';
      hd.append(ti, tg);
      const acts = document.createElement('div'); acts.className = 'ytp-bk-actions';
      const copyBtn = document.createElement('button'); copyBtn.id = 'ytsk-export-copy'; copyBtn.type = 'button'; copyBtn.className = 'ytp-bk-btn'; copyBtn.textContent = 'Copy';
      const dlBtn = document.createElement('button'); dlBtn.id = 'ytsk-export-download'; dlBtn.type = 'button'; dlBtn.className = 'ytp-bk-btn is-primary'; dlBtn.textContent = 'Download .json';
      acts.append(copyBtn, dlBtn);
      const status = document.createElement('p'); status.className = 'ytp-status'; status.setAttribute('role', 'status');
      const sync = () => { tg.textContent = sel.size === gs.length ? 'Deselect all' : 'Select all'; copyBtn.disabled = sel.size === 0; dlBtn.disabled = sel.size === 0; dlBtn.textContent = fmtSel.value === 'txt' ? 'Download .txt' : 'Download .json'; };
      const listEl = makeList(gs, sel, sync, 'ytsk-exp');
      tg.addEventListener('click', () => { const all = sel.size !== gs.length; sel.clear(); if (all) for (const g of gs) sel.add(g.id); for (const cb of listEl.querySelectorAll('input[type="checkbox"]')) cb.checked = all; sync(); });
      fmtSel.addEventListener('change', sync);
      let ct = 0;
      copyBtn.addEventListener('click', async () => { clearTimeout(ct); try { await navigator.clipboard.writeText(buildExport(sel, fmtSel.value)); copyBtn.textContent = 'Copied'; status.textContent = ''; ct = setTimeout(() => { if (copyBtn.isConnected) copyBtn.textContent = 'Copy'; }, 1500); } catch { status.textContent = 'Clipboard blocked. Use Download instead.'; } });
      let dt = 0;
      dlBtn.addEventListener('click', () => { clearTimeout(dt); const ext = fmtSel.value === 'txt' ? 'txt' : 'json'; const blob = new Blob([buildExport(sel, fmtSel.value)], { type: ext === 'txt' ? 'text/plain' : 'application/json' }); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `youtube-music-skip-by-keyword-${new Date().toISOString().slice(0, 10)}.${ext}`; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); dlBtn.textContent = 'Downloaded'; dt = setTimeout(() => { if (dlBtn.isConnected) sync(); }, 1500); });
      card.append(fmtField, hd, listEl, acts); body.append(card, status); sync(); fmtSel.focus(); return;
    }

    if (bkSub === 'import') {
      panel.append(makeHead('Import', () => { bkSub = null; renderBackupPanel(); }), body);
      const warn = document.createElement('div'); warn.className = 'ytp-bk-warn'; warn.textContent = 'Importing will replace the settings you check below. Unchecked sections stay untouched.';
      const srcCard = document.createElement('div'); srcCard.className = 'ytp-bk-card';
      const srcTitle = document.createElement('p'); srcTitle.className = 'ytp-bk-title'; srcTitle.textContent = 'Choose a backup source';
      const fileIn = document.createElement('input'); fileIn.id = 'ytsk-backup-file'; fileIn.type = 'file'; fileIn.accept = '.json,application/json'; fileIn.hidden = true; fileIn.style.display = 'none';
      const fRow = document.createElement('div'); fRow.className = 'ytp-bk-src';
      const fBtn = document.createElement('button'); fBtn.id = 'ytsk-backup-file-btn'; fBtn.type = 'button'; fBtn.className = 'ytp-bk-btn'; fBtn.textContent = 'Select .json file';
      const fName = document.createElement('span'); fName.className = 'ytp-bk-file-name';
      const fClr = document.createElement('button'); fClr.type = 'button'; fClr.className = 'ytp-bk-link'; fClr.textContent = 'Clear'; fClr.hidden = true;
      fRow.append(fBtn, fName, fClr);
      const pHead = document.createElement('div'); pHead.className = 'ytp-bk-head';
      const pLab = document.createElement('label'); pLab.htmlFor = 'ytsk-backup'; pLab.style.fontSize = '12px'; pLab.textContent = 'Or paste JSON';
      const pClr = document.createElement('button'); pClr.type = 'button'; pClr.className = 'ytp-bk-link'; pClr.textContent = 'Clear'; pClr.hidden = true;
      pHead.append(pLab, pClr);
      const box = document.createElement('textarea'); box.id = 'ytsk-backup'; box.className = 'ytp-bk-ta'; box.spellcheck = false; box.placeholder = 'Paste exported JSON here';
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
        hint.textContent = hasF ? 'Clear the selected file to paste JSON instead.' : hasP ? 'Clear the pasted JSON to select a file instead.' : 'Also accepts YouTube Music: Custom Collection backups.';
        const raw = hasF ? fText : box.value;
        if (!raw.trim()) return;
        const p = parseBackup(raw);
        if (p.error) { const ec = document.createElement('div'); ec.className = 'ytp-bk-card'; const ep = document.createElement('p'); ep.className = 'ytp-bk-err'; ep.textContent = p.error; ec.append(ep); pWrap.append(ec); return; }
        const gs = GROUPS.map((g) => ({ ...g, entries: p.valid.filter(([k]) => g.keys.some(([gk]) => gk === k)) })).filter((g) => g.entries.length);
        if (!gs.length) { const ec = document.createElement('div'); ec.className = 'ytp-bk-card'; const ep = document.createElement('p'); ep.className = 'ytp-bk-err'; ep.textContent = 'No recognised settings found in this backup.'; ec.append(ep); pWrap.append(ec); return; }
        const checked = new Set(gs.map((g) => g.id));
        const pc = document.createElement('div'); pc.className = 'ytp-bk-card';
        const ph = document.createElement('div'); ph.className = 'ytp-bk-head';
        const pt = document.createElement('span'); pt.className = 'ytp-bk-title'; pt.textContent = 'Import preview (not applied yet)';
        const ptg = document.createElement('button'); ptg.type = 'button'; ptg.className = 'ytp-bk-link'; ptg.textContent = 'Deselect all';
        ph.append(pt, ptg);
        const imp = document.createElement('button'); imp.id = 'ytsk-import'; imp.type = 'button'; imp.className = 'ytp-bk-btn is-primary';
        const syncImp = () => { const c = gs.filter((g) => checked.has(g.id)).reduce((s, g) => s + g.entries.length, 0); ptg.textContent = checked.size === gs.length ? 'Deselect all' : 'Select all'; imp.disabled = checked.size === 0; imp.textContent = c ? `Apply ${c} checked setting${c === 1 ? '' : 's'}` : 'Select at least one section'; };
        const listEl = makeList(gs, checked, syncImp, 'ytsk-imp');
        ptg.addEventListener('click', () => { const all = checked.size !== gs.length; checked.clear(); if (all) for (const g of gs) checked.add(g.id); for (const cb of listEl.querySelectorAll('input[type="checkbox"]')) cb.checked = all; syncImp(); });
        imp.addEventListener('click', () => {
          if (!checked.size) return;
          const chosen = gs.filter((g) => checked.has(g.id));
          if (typeof GM_deleteValue === 'function') for (const g of chosen) for (const [, full] of g.keys) GM_deleteValue(full);
          let applied = 0;
          for (const g of chosen) for (const [k, v] of g.entries) { GM_setValue(k === 'on' ? ON : k === 'words' ? WORDS : ARTIST, v); applied++; }
          recheck();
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

    const nav = (label, valText, onClick) => {
      const b = document.createElement('button'); b.type = 'button';
      const l = document.createElement('span'); l.textContent = label;
      const v = document.createElement('span'); v.className = 'ytp-val'; v.textContent = valText;
      const c = document.createElement('span'); c.className = 'ytp-chev'; c.textContent = '\u203a';
      b.append(l, v, c); b.addEventListener('click', onClick); return b;
    };
    panel.append(makeHead('Backup'), body);
    const desc = document.createElement('p'); desc.className = 'ytp-desc'; desc.textContent = 'Export selected sections or preview and import a backup file or JSON text.';
    const total = storedGroups().reduce((s, g) => s + g.entries.length, 0);
    body.append(desc, document.createElement('hr'),
      nav('Export', total ? `${total} keys` : 'Defaults only', () => { bkSub = 'export'; renderBackupPanel(); }),
      nav('Import', 'File or JSON', () => { bkSub = 'import'; renderBackupPanel(); })
    );
  }

  function openBackup() {
    if (document.getElementById('ytsk-backdrop')) return;
    lastBackupTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    bkSub = null;
    const style = document.createElement('style'); style.id = 'ytsk-style'; style.textContent = BACKUP_CSS; document.head.append(style);
    const backdrop = document.createElement('div'); backdrop.id = 'ytsk-backdrop';
    backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) closeBackup(); });
    const panel = document.createElement('div'); panel.id = 'ytsk-panel';
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-label', 'Backup');
    backdrop.append(panel); document.body.append(backdrop);
    lockPageScroll();
    document.addEventListener('keydown', onBackupKey, true);
    renderBackupPanel();
    if (!panel.contains(document.activeElement)) {
      panel.querySelector('.ytp-body button:not([hidden]):not(:disabled), .ytp-head button')?.focus();
    }
  }

  let menuIds = [];
  function drawMenu() {
    if (typeof GM_registerMenuCommand !== 'function') return;
    if (typeof GM_unregisterMenuCommand === 'function') {
      for (const id of menuIds) GM_unregisterMenuCommand(id);
    }
    menuIds = [
      GM_registerMenuCommand(`${on() ? 'Disable' : 'Enable'} Skip by Keyword`, () => {
        GM_setValue(ON, !on());
        recheck();
      }),
      GM_registerMenuCommand(`Edit keywords (${words().length})`, () => {
        const answer = window.prompt('Keywords to skip, separated by commas', words().join(', '));
        if (answer === null) return;
        GM_setValue(WORDS, parseWords(answer));
        recheck();
      }),
      GM_registerMenuCommand(`Match artist too: ${artistOn() ? 'On' : 'Off'}`, () => {
        GM_setValue(ARTIST, !artistOn());
        recheck();
      }),
      GM_registerMenuCommand('Backup', openBackup),
    ];
  }

  // One tick per second costs less than watching every text change in the player bar
  setInterval(tick, TICK);
  drawMenu();
  tick();
})();
