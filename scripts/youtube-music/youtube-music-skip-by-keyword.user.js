// ==UserScript==
// @name         YouTube Music: Skip by Keyword
// @namespace    https://github.com/Afadfath03/Userscript
// @version      1.1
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
    drawMenu();
    tick();
  }

  const BACKUP_CSS = `
#ytsk-backdrop{position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.6)}
#ytsk-panel,#ytsk-panel *{box-sizing:border-box}
#ytsk-panel{width:clamp(320px,88vw,420px);max-height:min(80dvh,560px);display:flex;flex-direction:column;overflow:hidden;border-radius:14px;background:#212121;color:#fff;box-shadow:0 16px 40px rgba(0,0,0,.6);font-family:Roboto,Arial,sans-serif}
#ytsk-panel .ytp-head{display:grid;grid-template-columns:36px 1fr 36px;align-items:center;padding:10px 12px 8px;border-bottom:1px solid rgba(255,255,255,.12)}
#ytsk-panel h2{margin:0;text-align:center;font-size:15px;font-weight:600}
#ytsk-panel .ytp-body{flex:1 1 auto;overflow-y:auto;padding:8px 0 12px}
#ytsk-panel .ytp-desc{margin:4px 16px 8px;font-size:12.5px;line-height:1.45;color:#aaa}
#ytsk-panel .ytp-section{padding:10px 16px 4px;font-size:12px;font-weight:600;color:#aaa;text-transform:uppercase;letter-spacing:.03em}
#ytsk-panel hr{margin:6px 0;border:0;border-top:1px solid rgba(255,255,255,.12)}
#ytsk-panel button{display:flex;align-items:center;gap:10px;width:100%;min-height:44px;padding:0 16px;border:0;background:none;color:inherit;font:inherit;font-size:14px;text-align:left;cursor:pointer}
#ytsk-panel button:hover:not(:disabled){background:rgba(255,255,255,.08)}
#ytsk-panel button:focus-visible{outline:2px solid #3ea6ff;outline-offset:-2px}
#ytsk-panel .ytp-icon{width:36px;height:36px;min-height:36px;padding:0;justify-content:center;border-radius:50%;font-size:18px}
#ytsk-panel .ytp-val{margin-left:auto;font-size:13px;color:#aaa}
#ytsk-panel .ytp-label{display:block;margin:8px 16px 4px;font-size:12px;color:#aaa}
#ytsk-panel .ytp-textarea{display:block;width:calc(100% - 32px);min-height:110px;margin:0 16px 8px;padding:8px 10px;border:1px solid rgba(255,255,255,.22);border-radius:8px;background:transparent;color:inherit;font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;resize:vertical}
#ytsk-panel .ytp-textarea:focus-visible{outline:2px solid #3ea6ff;outline-offset:-1px}
#ytsk-panel .ytp-import{display:block;width:calc(100% - 32px);margin:4px 16px 6px;padding:9px 14px;border:1px solid rgba(255,255,255,.22);border-radius:8px;text-align:center}
#ytsk-panel .ytp-import:disabled{opacity:.45;cursor:not-allowed}
#ytsk-panel .ytp-status{margin:4px 16px 10px;min-height:16px;font-size:12px;color:#aaa}
`;

  function closeBackup() {
    document.removeEventListener('keydown', onBackupKey, true);
    document.getElementById('ytsk-backdrop')?.remove();
    document.getElementById('ytsk-style')?.remove();
  }

  function onBackupKey(e) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      const active = document.activeElement;
      if (active && active.id === 'ytsk-backup' && active.value.trim()) {
        document.querySelector('#ytsk-panel [aria-label="Close"]')?.focus();
        return;
      }
      closeBackup();
    }
  }

  function openBackup() {
    if (document.getElementById('ytsk-backdrop')) return;
    const style = document.createElement('style');
    style.id = 'ytsk-style';
    style.textContent = BACKUP_CSS;
    document.head.append(style);

    const exportJson = () => {
      const settings = {};
      for (const [k, full] of [['on', ON], ['words', WORDS], ['artist', ARTIST]]) {
        const v = GM_getValue(full);
        if (v !== undefined) settings[k] = v;
      }
      return JSON.stringify({ script: 'youtube-music-skip-by-keyword', version: '1.1', format: 1, exportedAt: new Date().toISOString(), settings }, null, 2);
    };
    const parseBackup = (text) => {
      let data;
      try { data = JSON.parse(text); } catch { return { error: 'That is not valid JSON.' }; }
      const settings = data && data.settings;
      if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return { error: 'That JSON has no settings object.' };
      const src = typeof data.script === 'string' ? data.script.trim() : '';
      const fromCol = src === 'youtube-music-custom-collection';
      if (src && src !== 'youtube-music-skip-by-keyword' && !fromCol) return { error: `This export belongs to "${src}".` };
      const valid = [];
      const skipped = [];
      for (const [rk, v] of Object.entries(settings)) {
        const k = fromCol ? (rk === 'skipOn' ? 'on' : rk === 'skipWords' ? 'words' : rk === 'skipArtist' ? 'artist' : '') : rk;
        if ((k === 'on' || k === 'artist') && typeof v === 'boolean') valid.push([k, v]);
        else if (k === 'words' && Array.isArray(v) && v.every((w) => typeof w === 'string')) valid.push([k, cleanList(v)]);
        else if (!fromCol) skipped.push(rk);
      }
      return { valid, skipped };
    };
    const countLabel = () => {
      const n = Object.keys(JSON.parse(exportJson()).settings).length;
      return n ? `${n} key${n === 1 ? '' : 's'}` : 'Defaults only';
    };
    const row = (label, valText, onClick) => {
      const b = document.createElement('button');
      b.type = 'button';
      const l = document.createElement('span');
      l.textContent = label;
      const v = document.createElement('span');
      v.className = 'ytp-val';
      v.textContent = valText;
      b.append(l, v);
      b.addEventListener('click', onClick);
      return b;
    };

    const backdrop = document.createElement('div');
    backdrop.id = 'ytsk-backdrop';
    backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) closeBackup(); });
    const panel = document.createElement('div');
    panel.id = 'ytsk-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', 'Backup');

    const head = document.createElement('div');
    head.className = 'ytp-head';
    const sp = document.createElement('span');
    const h2 = document.createElement('h2');
    h2.textContent = 'Backup';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ytp-icon';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.textContent = '\u00d7';
    closeBtn.addEventListener('click', closeBackup);
    head.append(sp, h2, closeBtn);

    const body = document.createElement('div');
    body.className = 'ytp-body';
    const desc = document.createElement('p');
    desc.className = 'ytp-desc';
    desc.textContent = 'Exports stored settings as JSON. Importing replaces all current settings.';
    const exTitle = document.createElement('div');
    exTitle.className = 'ytp-section';
    exTitle.textContent = 'Export';
    const status = document.createElement('p');
    status.className = 'ytp-status';
    status.setAttribute('role', 'status');

    let copyTimer = 0;
    const copyBtn = row('Copy settings JSON', countLabel(), async () => {
      const val = copyBtn.querySelector('.ytp-val');
      clearTimeout(copyTimer);
      try {
        await navigator.clipboard.writeText(exportJson());
        if (val) val.textContent = 'Copied';
        status.textContent = '';
        copyTimer = setTimeout(() => { if (val && val.isConnected) val.textContent = countLabel(); }, 1500);
      } catch {
        box.value = exportJson();
        box.select();
        if (val) val.textContent = 'Selected';
        status.textContent = 'Clipboard blocked, the JSON is selected in the box below.';
      }
    });
    let dlTimer = 0;
    const dlBtn = row('Download JSON file', '.json', () => {
      const val = dlBtn.querySelector('.ytp-val');
      clearTimeout(dlTimer);
      const blob = new Blob([exportJson()], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `youtube-music-skip-by-keyword-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (val) val.textContent = 'Downloaded';
      dlTimer = setTimeout(() => { if (val && val.isConnected) val.textContent = '.json'; }, 1500);
    });

    const imTitle = document.createElement('div');
    imTitle.className = 'ytp-section';
    imTitle.textContent = 'Import';
    const warn = document.createElement('p');
    warn.className = 'ytp-desc';
    warn.textContent = 'Importing replaces all current settings. Also accepts YouTube Music: Custom Collection backups.';
    const fileIn = document.createElement('input');
    fileIn.id = 'ytsk-backup-file';
    fileIn.type = 'file';
    fileIn.accept = '.json,application/json';
    fileIn.hidden = true;
    const loadFile = row('Load JSON file', '.json', () => fileIn.click());
    const lab = document.createElement('label');
    lab.className = 'ytp-label';
    lab.htmlFor = 'ytsk-backup';
    lab.textContent = 'Settings JSON';
    const box = document.createElement('textarea');
    box.id = 'ytsk-backup';
    box.className = 'ytp-textarea';
    box.spellcheck = false;
    box.placeholder = 'Paste an export here';
    const imp = document.createElement('button');
    imp.id = 'ytsk-import';
    imp.type = 'button';
    imp.className = 'ytp-import';
    imp.textContent = 'Import settings';
    imp.disabled = true;

    let armed = false;
    const labelFor = (p) => (p.error || !p.valid.length ? 'Nothing to import' : `Replace with ${p.valid.length} setting${p.valid.length === 1 ? '' : 's'}`);
    const preview = () => {
      armed = false;
      const text = box.value.trim();
      if (!text) { imp.disabled = true; imp.textContent = 'Import settings'; status.textContent = ''; return; }
      const p = parseBackup(box.value);
      imp.textContent = labelFor(p);
      if (p.error) { imp.disabled = true; status.textContent = p.error; return; }
      imp.disabled = p.valid.length === 0;
      status.textContent = p.skipped.length ? `${p.skipped.length} key${p.skipped.length === 1 ? '' : 's'} will be skipped.` : '';
    };
    fileIn.addEventListener('change', async () => {
      const f = fileIn.files && fileIn.files[0];
      fileIn.value = '';
      if (!f) return;
      if (f.size > 2 * 1024 * 1024) { status.textContent = 'File is too large (max 2 MB).'; return; }
      try { box.value = await f.text(); preview(); } catch { status.textContent = 'Could not read that file.'; }
    });
    box.addEventListener('input', preview);
    imp.addEventListener('click', () => {
      const p = parseBackup(box.value);
      if (p.error || !p.valid.length) return;
      if (!armed) {
        armed = true;
        imp.textContent = `Press again to replace all settings (${p.valid.length})`;
        return;
      }
      armed = false;
      if (typeof GM_deleteValue === 'function') {
        GM_deleteValue(ON);
        GM_deleteValue(WORDS);
        GM_deleteValue(ARTIST);
      }
      for (const [k, v] of p.valid) {
        GM_setValue(k === 'on' ? ON : k === 'words' ? WORDS : ARTIST, v);
      }
      recheck();
      const val = copyBtn.querySelector('.ytp-val');
      if (val) val.textContent = countLabel();
      imp.textContent = labelFor(p);
      status.textContent = p.skipped.length
        ? `Imported ${p.valid.length}, skipped ${p.skipped.length} unknown or invalid: ${p.skipped.slice(0, 5).join(', ')}${p.skipped.length > 5 ? ` and ${p.skipped.length - 5} more` : ''}.`
        : `Imported ${p.valid.length} setting${p.valid.length === 1 ? '' : 's'}.`;
    });

    body.append(desc, document.createElement('hr'), exTitle, copyBtn, dlBtn, document.createElement('hr'), imTitle, warn, loadFile, fileIn, lab, box, imp, status);
    panel.append(head, body);
    backdrop.append(panel);
    document.body.append(backdrop);
    document.addEventListener('keydown', onBackupKey, true);
    copyBtn.focus();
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
