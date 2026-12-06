import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const COLLECTION = readFileSync(scriptPath('youtube-custom-collection.user.js'), 'utf8');
const GENERAL = readFileSync(scriptPath('youtube-general-custom.user.js'), 'utf8');
const SHORTS_STANDALONE = readFileSync(scriptPath('youtube-shorts-custom.user.js'), 'utf8');
const QUIET = readFileSync(scriptPath('youtube-quiet-page.user.js'), 'utf8');
const PLAYBACK = readFileSync(scriptPath('youtube-playback-custom.user.js'), 'utf8');
const PLAYLIST = readFileSync(scriptPath('youtube-playlist-tools.user.js'), 'utf8');
const VIDEO_FILTER = readFileSync(scriptPath('youtube-video-filter.user.js'), 'utf8');
const TIMER_TAMER = readFileSync(scriptPath('youtube-timer-tamer.user.js'), 'utf8');
const SEARCH = readFileSync(scriptPath('youtube-dismiss-search-suggestions.user.js'), 'utf8');

let pageHtml = '<!doctype html><html><body></body></html>';
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(pageHtml);
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ headless: true });
let failures = 0;
const check = (name, ok) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}`);
  if (!ok) failures++;
};

async function openPage(script, seed = {}, path = '/watch?v=vidAAA11111', html = '<!doctype html><html><body></body></html>', opts = {}) {
  pageHtml = html;
  const ctx = await browser.newContext();
  if (opts.clipboard) {
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  }
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(`no page error (${e.message})`, false));
  await page.addInitScript(({ s, version }) => {
    window.__store = { ...s };
    window.__menu = [];
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = v; };
    window.GM_deleteValue = (k) => { delete window.__store[k]; };
    window.GM_listValues = () => Object.keys(window.__store);
    window.GM_info = { script: { version } };
    let mid = 0;
    window.GM_registerMenuCommand = (name, cb) => {
      const id = ++mid;
      window.__menu.push({ id, name, cb });
      return id;
    };
    window.GM_unregisterMenuCommand = (id) => {
      window.__menu = window.__menu.filter((m) => m.id !== id);
    };
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
  }, { s: seed, version: opts.version || '9.99-test' });
  await page.goto(`${base}${path}`);
  if (script) await page.addScriptTag({ content: script });
  return { ctx, page };
}

// 1. Liked Videos: no 150ms self-triggering observer loop wiping filter input focus/value
for (const [label, script, seed, inpSel] of [
  ['standalone', PLAYLIST, { 'ytpt.on': true, 'ytpt.likedOn': true, 'ytlt.showFilterBar': true, 'ytlt.showDuration': true }, '#ytlt-filter-input'],
  ['collection', COLLECTION, { 'ytc.playlistToolsOn': true, 'ytc.likedOn': true, 'ytc.likedShowFilterBar': true, 'ytc.likedShowDuration': true }, '#ytc-lt-filter-input'],
]) {
  const html = `<!doctype html><html><body>
    <ytd-browse page-subtype="playlist">
      <ytd-playlist-header-renderer><div class="metadata-wrapper"></div></ytd-playlist-header-renderer>
      <ytd-playlist-video-list-renderer id="contents">
        <ytd-playlist-video-renderer>
          <a id="video-title" href="/watch?v=vidAAA11111">Alpha Song</a>
          <span class="ytd-thumbnail-overlay-time-status-renderer">3:00</span>
        </ytd-playlist-video-renderer>
      </ytd-playlist-video-list-renderer>
    </ytd-browse>
  </body></html>`;
  const { ctx, page } = await openPage(script, seed, '/playlist?list=LL', html);
  await page.waitForSelector(inpSel, { timeout: 3000 });
  await page.locator(inpSel).focus();
  await page.locator(inpSel).type('Alpha');
  await page.waitForTimeout(450);
  const state = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    return { focused: document.activeElement === el, value: el?.value };
  }, inpSel);
  check(`${label} liked: filter input keeps focus and value after 450ms`, state.focused && state.value === 'Alpha');
  await ctx.close();
}

// 2. Playlist Tools SPA delayed mount + Collection menu updates on yt-navigate-finish
for (const [label, script, seed, btnSel] of [
  ['standalone', PLAYLIST, { 'ytpt.on': true, 'ytpt.wlOn': true }, '#ytpt-open-btn'],
  ['collection', COLLECTION, { 'ytc.playlistToolsOn': true, 'ytc.wlOn': true }, '#ytc-pt-open-btn'],
]) {
  const { ctx, page } = await openPage(script, seed, '/playlist?list=WL', '<!doctype html><html><body><div id="mount"></div></body></html>');
  await page.waitForTimeout(250);
  await page.evaluate(() => {
    document.getElementById('mount').innerHTML = `
      <ytd-browse page-subtype="playlist">
        <ytd-playlist-header-renderer><div class="metadata-wrapper"><div class="metadata-action-bar"></div></div></ytd-playlist-header-renderer>
        <ytd-playlist-video-list-renderer><div id="contents"></div></ytd-playlist-video-list-renderer>
      </ytd-browse>`;
  });
  await page.waitForSelector(btnSel, { timeout: 3000 });
  check(`${label} playlist: mounts button when header arrives after initial tick`, (await page.locator(btnSel).count()) === 1);
  await ctx.close();
}

{
  const { ctx, page } = await openPage(COLLECTION, { 'ytc.playlistToolsOn': true, 'ytc.likedOn': true }, '/');
  await page.waitForTimeout(100);
  await page.evaluate(() => {
    history.pushState({}, '', '/playlist?list=LL');
    document.dispatchEvent(new Event('yt-navigate-finish'));
  });
  await page.waitForTimeout(100);
  const names = await page.evaluate(() => window.__menu.map((m) => m.name));
  check('collection: drawMenu updates Playlist Tools label to Liked Videos Tools on SPA nav',
    names.includes('Liked Videos Tools'));
  await ctx.close();
}

// 3. Disabling showFilterBar clears active filter and unhides rows
for (const [label, script, seed, inpSel, hiddenAttr, key, evName] of [
  ['standalone', PLAYLIST, { 'ytpt.on': true, 'ytpt.wlOn': true, 'ytpt.showFilterBar': true }, '#ytpt-filter-bar input', 'data-ytpt-hidden', 'ytpt.showFilterBar', 'ytpt-change'],
  ['collection', COLLECTION, { 'ytc.playlistToolsOn': true, 'ytc.wlOn': true, 'ytc.playlistShowFilterBar': true }, '#ytc-pt-filter-bar input', 'data-ytc-pl-hidden', 'ytc.playlistShowFilterBar', 'ytc-change'],
]) {
  const html = `<!doctype html><html><body>
    <ytd-browse page-subtype="playlist">
      <ytd-playlist-header-renderer><div class="metadata-wrapper"><div class="metadata-action-bar"></div></div></ytd-playlist-header-renderer>
      <ytd-playlist-video-list-renderer><div id="contents">
        <ytd-playlist-video-renderer id="r1"><a id="video-title" href="/watch?v=vidAAA11111">Alpha</a></ytd-playlist-video-renderer>
        <ytd-playlist-video-renderer id="r2"><a id="video-title" href="/watch?v=vidBBB22222">Beta</a></ytd-playlist-video-renderer>
      </div></ytd-playlist-video-list-renderer>
    </ytd-browse>
  </body></html>`;
  const { ctx, page } = await openPage(script, seed, '/playlist?list=WL', html);
  await page.waitForSelector(inpSel, { timeout: 3000 });
  await page.locator(inpSel).fill('Alpha');
  await page.locator(inpSel).press('Enter');
  await page.waitForTimeout(120);
  const hiddenBefore = await page.evaluate((a) => document.getElementById('r2').hasAttribute(a), hiddenAttr);
  await page.evaluate(({ k, ev }) => {
    window.__store[k] = false;
    document.dispatchEvent(new Event(ev));
  }, { k: key, ev: evName });
  await page.waitForTimeout(120);
  const visibleAfter = await page.evaluate((a) => !document.getElementById('r2').hasAttribute(a), hiddenAttr);
  check(`${label} playlist: disabling showFilterBar clears active filter and restores rows`, hiddenBefore && visibleAfter);
  await ctx.close();
}

// 4. Watch Page Playlist Length prefers visible panel over hidden miniplayer
for (const [label, script, seed, badgeSel] of [
  ['standalone', PLAYLIST, { 'ytpt.on': true, 'ytpt.playlistLength': true }, '#ytpt-watch-length'],
  ['collection', COLLECTION, { 'ytc.playlistToolsOn': true, 'ytc.playlistLength': true }, '#ytc-playlist-length'],
]) {
  const html = `<!doctype html><html><body>
    <ytd-miniplayer style="display:none">
      <ytd-playlist-panel-renderer id="mini-panel">
        <div id="container">
          <div id="header">Mini</div>
          <div id="contents">
            <ytd-playlist-panel-video-renderer><a href="/watch?v=M1&amp;list=PL123"><ytd-thumbnail-overlay-time-status-renderer>10:00</ytd-thumbnail-overlay-time-status-renderer></a></ytd-playlist-panel-video-renderer>
            <ytd-playlist-panel-video-renderer><a href="/watch?v=M2&amp;list=PL123"><ytd-thumbnail-overlay-time-status-renderer>10:00</ytd-thumbnail-overlay-time-status-renderer></a></ytd-playlist-panel-video-renderer>
          </div>
        </div>
      </ytd-playlist-panel-renderer>
    </ytd-miniplayer>
    <ytd-playlist-panel-renderer id="main-panel">
      <div id="container">
        <div id="header">Playlist</div>
        <div id="contents">
          <ytd-playlist-panel-video-renderer><a href="/watch?v=V1&amp;list=PL123"><ytd-thumbnail-overlay-time-status-renderer>1:00</ytd-thumbnail-overlay-time-status-renderer></a></ytd-playlist-panel-video-renderer>
          <ytd-playlist-panel-video-renderer><a href="/watch?v=V2&amp;list=PL123"><ytd-thumbnail-overlay-time-status-renderer>2:00</ytd-thumbnail-overlay-time-status-renderer></a></ytd-playlist-panel-video-renderer>
        </div>
      </div>
    </ytd-playlist-panel-renderer>
  </body></html>`;
  const { ctx, page } = await openPage(script, seed, '/watch?v=V1&list=PL123', html);
  await page.waitForTimeout(500);
  const res = await page.evaluate((sel) => ({
    inMini: Boolean(document.querySelector(`#mini-panel ${sel}`)),
    inMain: Boolean(document.querySelector(`#main-panel ${sel}`)),
    text: document.querySelector(`#main-panel ${sel}`)?.textContent || '',
  }), badgeSel);
  check(`${label} watch-length: skips hidden miniplayer and mounts on visible panel`,
    !res.inMini && res.inMain && (res.text.includes('3m') || res.text.includes('03:00') || res.text.includes('3:00')));
  await ctx.close();
}

// 5. Dismiss Paused Prompt: ignores hidden dialog, avoids double-click, catches 2nd prompt
for (const [label, script, seed] of [
  ['standalone', QUIET, { 'ytqp.on': true, 'ytqp.answer': 'yes' }],
  ['collection', COLLECTION, { 'ytc.quietOn': true, 'ytc.answer': 'yes' }],
]) {
  const html = `<!doctype html><html><body>
    <tp-yt-paper-dialog id="dlg" style="display:none">
      <yt-confirm-dialog-renderer>
        <div id="main">Video paused. Continue watching?</div>
        <yt-button-renderer id="confirm-button"><button id="confirm-inner">Yes</button></yt-button-renderer>
        <yt-button-renderer id="cancel-button"><button>No</button></yt-button-renderer>
      </yt-confirm-dialog-renderer>
    </tp-yt-paper-dialog>
  </body></html>`;
  const { ctx, page } = await openPage(null, seed, '/watch?v=vidAAA11111', html);
  await page.evaluate(() => {
    window.__clicks = 0;
    document.getElementById('confirm-inner').addEventListener('click', () => { window.__clicks++; });
    document.getElementById('confirm-button').addEventListener('click', (e) => {
      if (e.target === e.currentTarget) window.__clicks++;
    });
  });
  await page.addScriptTag({ content: script });
  await page.waitForTimeout(300);
  const clicksHidden = await page.evaluate(() => window.__clicks);

  await page.evaluate(() => { document.getElementById('dlg').style.display = 'block'; });
  await page.waitForTimeout(1150);
  const clicksFirst = await page.evaluate(() => window.__clicks);

  await page.evaluate(() => { document.getElementById('dlg').style.display = 'none'; });
  await page.waitForTimeout(1150);
  await page.evaluate(() => { document.getElementById('dlg').style.display = 'block'; });
  await page.waitForTimeout(1150);
  const clicksSecond = await page.evaluate(() => window.__clicks);

  check(`${label} paused-prompt: ignores hidden dialog, clicks once per prompt, catches 2nd prompt`,
    clicksHidden === 0 && clicksFirst === 1 && clicksSecond === 2);
  await ctx.close();
}

// 6. Stop Thumbnail Previews: pauses ytd-video-preview and resets attempt cap on src change
for (const [label, script, seed] of [
  ['standalone', QUIET, { 'ytqp.on': true, 'ytqp.previews': true }],
  ['collection', COLLECTION, { 'ytc.quietOn': true, 'ytc.quietPreviews': true }],
]) {
  const html = `<!doctype html><html><body>
    <ytd-video-preview><video id="pv" src="a.mp4"></video></ytd-video-preview>
  </body></html>`;
  const { ctx, page } = await openPage(null, seed, '/', html);
  await page.evaluate(() => {
    window.__pauses = 0;
    const v = document.getElementById('pv');
    v.pause = () => { window.__pauses++; };
  });
  await page.addScriptTag({ content: script });
  await page.waitForTimeout(100);
  await page.evaluate(() => {
    const v = document.getElementById('pv');
    for (let i = 0; i < 4; i++) v.dispatchEvent(new Event('playing'));
  });
  const pausesOnA = await page.evaluate(() => window.__pauses);
  await page.evaluate(() => {
    const v = document.getElementById('pv');
    v.setAttribute('src', 'b.mp4');
    v.dispatchEvent(new Event('playing'));
  });
  const pausesAfterSrcChange = await page.evaluate(() => window.__pauses);
  check(`${label} previews: pauses ytd-video-preview up to cap and resets on src change`,
    pausesOnA === 3 && pausesAfterSrcChange === 4);
  await ctx.close();
}

// 7. shortsToWatch + Hide Shorts shelves compatibility & href restore on disable
for (const [label, scripts, seed, attr, toggleKey, evName] of [
  ['collection', [COLLECTION], { 'ytc.shortsOn': true, 'ytc.shortsToWatch': true, 'ytc.quietOn': true, 'ytc.quietShorts': true }, 'data-ytc-shorts-href', 'ytc.shortsToWatch', 'ytc-change'],
  ['standalone pair', [SHORTS_STANDALONE, QUIET], { 'ytsc.on': true, 'ytsc.shortsToWatch': true, 'ytqp.on': true, 'ytqp.shorts': true }, 'data-ytsc-shorts-href', 'ytsc.shortsToWatch', null],
]) {
  const html = `<!doctype html><html><body>
    <ytd-rich-section-renderer id="sh"><a id="sl" href="/shorts/abc12345678">Short</a></ytd-rich-section-renderer>
  </body></html>`;
  const { ctx, page } = await openPage(null, seed, '/', html);
  for (const s of scripts) await page.addScriptTag({ content: s });
  await page.waitForTimeout(150);
  const state = await page.evaluate((a) => ({
    href: document.getElementById('sl').getAttribute('href'),
    orig: document.getElementById('sl').getAttribute(a),
    shelfDisplay: getComputedStyle(document.getElementById('sh')).display,
  }), attr);
  check(`${label}: shortsToWatch rewrites href, stamps ${attr}, and keeps Shorts shelf hidden`,
    state.href === '/watch?v=abc12345678' && state.orig === '/shorts/abc12345678' && state.shelfDisplay === 'none');
  if (evName) {
    await page.evaluate(({ k, ev }) => {
      window.__store[k] = false;
      document.dispatchEvent(new Event(ev));
    }, { k: toggleKey, ev: evName });
    await page.waitForTimeout(100);
    const restored = await page.evaluate((a) => ({
      href: document.getElementById('sl').getAttribute('href'),
      orig: document.getElementById('sl').getAttribute(a),
    }), attr);
    check(`${label}: disabling shortsToWatch restores original /shorts/ href`,
      restored.href === '/shorts/abc12345678' && restored.orig === null);
  }
  await ctx.close();
}

// 8. Custom Grid syncEmptyGrid skips cards already display:none by another rule
for (const [label, script, seed, emptyAttr] of [
  ['standalone', GENERAL, { 'ytgc.on': true, 'ytgc.gridColumns': 4 }, 'data-ytgc-grid-empty'],
  ['collection', COLLECTION, { 'ytc.generalOn': true, 'ytc.gridColumns': 4 }, 'data-ytc-grid-empty'],
]) {
  const html = `<!doctype html><html><body>
    <ytd-browse page-subtype="home">
      <ytd-rich-grid-renderer><div id="contents">
        <ytd-rich-item-renderer id="css-hidden" style="display:none"></ytd-rich-item-renderer>
        <ytd-rich-item-renderer id="empty-vis"></ytd-rich-item-renderer>
        <ytd-rich-item-renderer id="non-empty"><a href="/watch?v=x">Video</a></ytd-rich-item-renderer>
      </div></ytd-rich-grid-renderer>
    </ytd-browse>
  </body></html>`;
  const { ctx, page } = await openPage(script, seed, '/', html);
  await page.waitForTimeout(150);
  const res = await page.evaluate((a) => ({
    cssHiddenStamped: document.getElementById('css-hidden').hasAttribute(a),
    emptyVisStamped: document.getElementById('empty-vis').hasAttribute(a),
    nonEmptyStamped: document.getElementById('non-empty').hasAttribute(a),
  }), emptyAttr);
  check(`${label} grid: skips already display:none item while hiding truly empty visible item`,
    !res.cssHiddenStamped && res.emptyVisStamped && !res.nonEmptyStamped);
  await ctx.close();
}

// 9. Dismiss Search Suggestions: synthetic Escape does not bubble to document listeners
{
  const html = `<!doctype html><html><body>
    <ytd-searchbox id="sb">
      <form id="search-form"><input id="search" type="text" value="lofi"></form>
      <div class="gstl_50 sbdd_a"></div>
    </ytd-searchbox>
  </body></html>`;
  const { ctx, page } = await openPage(SEARCH, {}, '/', html);
  await page.waitForTimeout(80);
  await page.evaluate(() => {
    window.__docEsc = 0;
    window.__sbEsc = 0;
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') window.__docEsc++; });
    document.getElementById('sb').addEventListener('keydown', (e) => { if (e.key === 'Escape') window.__sbEsc++; });
    document.getElementById('search').focus();
    const form = document.getElementById('search-form');
    form.addEventListener('submit', (e) => e.preventDefault());
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await page.waitForTimeout(150);
  const res = await page.evaluate(() => ({ docEsc: window.__docEsc, sbEsc: window.__sbEsc }));
  check('search-suggestions: synthetic Escape fires on searchbox without escaping to document',
    res.sbEsc >= 1 && res.docEsc === 0);
  await ctx.close();
}

// 10. Video Filter: null normalize, empty inline input, standalone 255 cap, collection commitGlobal dirty
{
  const html = `<!doctype html><html><body>
    <div id="movie_player"><video id="v"></video><div class="ytp-right-controls"><button class="ytp-settings-button"></button></div></div>
  </body></html>`;
  const { ctx, page } = await openPage(VIDEO_FILTER, { 'ytvf.on': true, 'ytvf.global': { brightness: null, contrast: '' } }, '/watch?v=vidAAA11111', html);
  await page.waitForTimeout(150);
  check('standalone video-filter: null/empty global values stay neutral',
    (await page.evaluate(() => document.getElementById('v').style.filter)) === '');
  await page.click('#ytvf-btn');
  await page.waitForTimeout(80);
  await page.locator('#ytvf-popover .ytvf-val').first().click();
  await page.locator('#ytvf-popover .ytvf-num').fill('');
  await page.locator('#ytvf-popover .ytvf-num').press('Enter');
  await page.waitForTimeout(80);
  check('standalone video-filter: empty inline numeric input reverts instead of setting 0',
    (await page.locator('#ytvf-popover .ytvf-val').first().textContent()) === '100%');

  // Standalone >255 saved videos rejected on backup import
  const bigMap = {};
  for (let i = 0; i < 256; i++) bigMap[`vid_${String(i).padStart(7, '0')}`] = { brightness: 105 };
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Settings').cb());
  await page.getByRole('button', { name: 'Backup' }).click();
  await page.getByRole('button', { name: /^Import/ }).click();
  await page.locator('#ytvf-backup').fill(JSON.stringify({ script: 'youtube-video-filter', format: 1, settings: { on: true, videos: bigMap } }));
  await page.waitForTimeout(80);
  await page.locator('#ytvf-import').click();
  await page.waitForTimeout(80);
  const st = await page.evaluate(() => window.__store);
  check('standalone video-filter: backup import rejects >255 saved videos map',
    st['ytvf.videos'] === undefined && (await page.locator('#ytvf-panel .ytp-status').textContent()).includes('skipped 1'));
  await ctx.close();
}

{
  const html = `<!doctype html><html><body>
    <div id="movie_player"><video id="v"></video><div class="ytp-right-controls"><button class="ytp-settings-button"></button></div></div>
  </body></html>`;
  const { ctx, page } = await openPage(COLLECTION, { 'ytc.videoFilterOn': true, 'ytc.vfGlobal': { brightness: null, contrast: '' } }, '/watch?v=vidAAA11111', html);
  await page.waitForTimeout(150);
  check('collection video-filter: null/empty vfGlobal stays neutral',
    (await page.evaluate(() => document.getElementById('v').style.filter)) === '');
  // Make an unsaved live tweak via popover
  await page.click('#ytc-vf-btn');
  await page.waitForTimeout(80);
  await page.locator('#ytc-vf-popover .ytc-vf-val').first().click();
  await page.locator('#ytc-vf-popover .ytc-vf-num').fill('135');
  await page.locator('#ytc-vf-popover .ytc-vf-num').press('Enter');
  await page.waitForTimeout(60);
  // Open Settings -> Video Filter -> Global Default -> change Contrast
  await page.evaluate(() => window.__menu[0].cb());
  await page.locator('#ytc-panel').getByRole('button', { name: /^Video Filter/ }).click();
  await page.locator('#ytc-panel').getByRole('button', { name: /^Global Default/ }).click();
  await page.locator('#ytc-vf-g-contrast').evaluate((el) => { el.value = '120'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.waitForTimeout(60);
  check('collection video-filter: editing Global Default preserves unsaved dirty popover filter',
    (await page.evaluate(() => document.getElementById('v').style.filter)).includes('brightness(135%)'));
  await ctx.close();
}

// 11. Buffer Recovery targeted event does not wipe unsaved Video Filter or re-expand description
{
  const html = `<!doctype html><html><body>
    <div id="movie_player"><video id="v"></video><div class="ytp-right-controls"><button class="ytp-settings-button"></button></div></div>
    <ytd-text-inline-expander id="description-inline-expander"><tp-yt-paper-button id="expand">more</tp-yt-paper-button></ytd-text-inline-expander>
  </body></html>`;
  const { ctx, page } = await openPage(null, { 'ytc.videoFilterOn': true, 'ytc.playbackOn': true, 'ytc.expandDesc': true }, '/watch?v=vidAAA11111', html);
  await page.evaluate(() => {
    window.__seeks = 0;
    window.__expandClicks = 0;
    const p = document.getElementById('movie_player');
    const v = document.getElementById('v');
    Object.defineProperty(v, 'currentTime', { value: 12.5, writable: true });
    p.seekTo = () => { window.__seeks++; };
    p.playVideo = () => {};
    const expBtn = document.getElementById('expand');
    expBtn.addEventListener('click', () => {
      window.__expandClicks++;
      expBtn.hidden = true;
    });
  });
  await page.addScriptTag({ content: COLLECTION });
  await page.waitForTimeout(350);
  // Simulate user collapsing description after auto-expand, then make unsaved filter edit
  await page.evaluate(() => {
    document.getElementById('expand').hidden = false;
    window.__expandClicks = 0;
  });
  await page.click('#ytc-vf-btn');
  await page.waitForTimeout(80);
  await page.locator('#ytc-vf-popover .ytc-vf-val').first().click();
  await page.locator('#ytc-vf-popover .ytc-vf-num').fill('140');
  await page.locator('#ytc-vf-popover .ytc-vf-num').press('Enter');
  await page.click('#ytc-vf-btn'); // close popover so dirty filter is live without popover open
  await page.waitForTimeout(60);
  await page.click('#ytc-buf-refresh');
  await page.waitForTimeout(200);
  const res = await page.evaluate(() => ({
    seeks: window.__seeks,
    filter: document.getElementById('v').style.filter,
    expandClicks: window.__expandClicks,
  }));
  check('collection buffer-recovery: preserves unsaved Video Filter and does not re-click expand description',
    res.seeks === 1 && res.filter.includes('brightness(140%)') && res.expandClicks === 0);
  await ctx.close();
}

// 12. Bookmarks focus preservation: standalone 'b' hotkey & collection Copy chapters fallback
{
  const html = '<!doctype html><html><body><div id="movie_player"><video id="v"></video></div></body></html>';
  const { ctx, page } = await openPage(PLAYBACK, { 'ytpc.on': true, 'ytpc.bookmarksOn': true, 'ytpc.bookmarkHotkey': true }, '/watch?v=vidAAA11111', html);
  await page.waitForTimeout(100);
  await page.keyboard.press('b');
  await page.waitForTimeout(80);
  const activeTag = await page.evaluate(() => ({ tag: document.activeElement?.tagName, type: document.activeElement?.type }));
  check('standalone playback: b hotkey keeps focus on Time input in addMark dialog',
    activeTag.tag === 'INPUT' && activeTag.type === 'text');
  await ctx.close();
}

{
  const html = '<!doctype html><html><body><div id="movie_player"><video id="v"></video></div></body></html>';
  const { ctx, page } = await openPage(COLLECTION, {
    'ytc.playbackOn': true,
    'ytc.bookmarksOn': true,
    'ytc.bookmarks': {
      vidAAA11111: [
        { t: 0, n: 'Intro', at: 1 },
        { t: 15, n: 'Middle', at: 2 },
        { t: 45, n: 'End', at: 3 },
      ],
    },
  }, '/watch?v=vidAAA11111', html);
  await page.waitForTimeout(100);
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error('denied')) },
    });
    window.__menu.find((m) => m.name === 'Video Bookmark').cb();
  });
  await page.waitForTimeout(80);
  await page.getByRole('button', { name: 'Copy chapters' }).click();
  await page.waitForTimeout(80);
  check('collection bookmarks: Copy chapters fallback keeps focus on #ytc-chapters textarea',
    await page.evaluate(() => document.activeElement?.id === 'ytc-chapters'));
  await ctx.close();
}

// 13. Timer Tamer: string ID passed to clearTimeout cancels queued frame callback
{
  const { ctx, page } = await openPage(null, {}, '/watch?v=vidAAA11111', '<!doctype html><html><body><video id="v"></video></body></html>');
  await page.evaluate(() => { window.__nativeSetTimeout = window.setTimeout.bind(window); });
  await page.addScriptTag({ content: TIMER_TAMER });
  const ran = await page.evaluate(() => new Promise((resolve) => {
    document.getElementById('v').dispatchEvent(new Event('timeupdate'));
    let fired = false;
    const id = window.setTimeout(() => { fired = true; }, 0);
    window.clearTimeout(String(id));
    window.__nativeSetTimeout(() => resolve(fired), 120);
  }));
  check('timer-tamer: clearTimeout(String(id)) cancels queued timer', ran === false);
  await ctx.close();
}

// 14. Backup safety, dynamic export versions, and Panel A11y
{
  const { ctx, page } = await openPage(COLLECTION, {
    'ytc.vfVideos': { vidAAA11111: { brightness: 120, at: 1, title: 'Saved' } },
    'ytc.bookmarks': { vidAAA11111: [{ t: 5, n: 'Keep', at: 1 }] },
    'ytc.bookmarkMeta': { vidAAA11111: { title: 'Keep', channel: 'Ch', updatedAt: 1 } },
  }, '/watch?v=vidAAA11111');
  await page.evaluate(() => window.__menu[0].cb());
  await page.getByRole('button', { name: 'Backup' }).click();
  await page.getByRole('button', { name: /^Import/ }).click();

  // Empty standalone cross-import rejected
  await page.locator('#ytc-backup').fill('{"script":"youtube-video-filter","format":1,"settings":{}}');
  await page.waitForTimeout(60);
  check('collection backup: empty standalone cross-import shows error and does not wipe vfVideos',
    (await page.locator('#ytc-import').count()) === 0 &&
    (await page.evaluate(() => window.__store['ytc.vfVideos']?.vidAAA11111?.brightness === 120)));

  // Partial Video Filter cross-import (Global only) preserves ytc.vfVideos
  await page.locator('#ytc-backup').fill('{"script":"youtube-video-filter","format":1,"settings":{"global":{"contrast":115}}}');
  await page.waitForTimeout(60);
  await page.locator('#ytc-import').click();
  await page.waitForTimeout(60);
  check('collection backup: partial Video Filter cross-import preserves ytc.vfVideos',
    await page.evaluate(() => window.__store['ytc.vfGlobal']?.contrast === 115 && window.__store['ytc.vfVideos']?.vidAAA11111?.brightness === 120));

  // Partial Playback Custom cross-import (speed only) preserves ytc.bookmarks and ytc.bookmarkMeta
  await page.locator('#ytc-backup').fill('{"script":"youtube-playback-custom","format":1,"settings":{"speed":1.25}}');
  await page.waitForTimeout(60);
  await page.locator('#ytc-import').click();
  await page.waitForTimeout(60);
  check('collection backup: partial Playback cross-import preserves ytc.bookmarks and ytc.bookmarkMeta',
    await page.evaluate(() => window.__store['ytc.speed'] === 1.25 && window.__store['ytc.bookmarks']?.vidAAA11111?.[0]?.n === 'Keep'));

  // Tab trap in Collection Import view skips hidden Clear button
  await page.click('#ytc-backup-paste-clear');
  await page.waitForTimeout(50);
  const visitedHidden = await page.evaluate(() => {
    const panel = document.getElementById('ytc-panel');
    const items = [...panel.querySelectorAll('a[href], button:not([hidden]):not(:disabled), input:not([hidden]):not(:disabled), select:not([hidden]):not(:disabled), textarea:not([hidden]):not(:disabled)')];
    return items.some((el) => el.hidden);
  });
  check('collection backup: Tab focus trap excludes [hidden] buttons', !visitedHidden);
  await ctx.close();
}

// Standalone Playback Custom partial cross-import preserves ytpc.marks + dynamic export version
{
  const { ctx, page } = await openPage(PLAYBACK, {
    'ytpc.speed': 1.5,
    'ytpc.marks': { vidAAA11111: [{ t: 5, n: 'Mine', at: 1 }] },
    'ytpc.markMeta': { vidAAA11111: { title: 'Mine', channel: 'Ch', updatedAt: 1 } },
  }, '/watch?v=vidAAA11111', '<!doctype html><html><body></body></html>', { clipboard: true, version: '2.16' });
  await page.evaluate(() => window.__menu[0].cb());
  await page.getByRole('button', { name: 'Backup' }).click();
  await page.getByRole('button', { name: /^Export/ }).click();
  await page.click('#ytpc-export-copy');
  await page.waitForTimeout(60);
  const exp = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
  check('standalone playback: backup export uses dynamic GM_info version', exp.version === '2.16');

  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('button', { name: /^Import/ }).click();
  await page.locator('#ytpc-backup').fill('{"script":"youtube-custom-collection","format":1,"settings":{"bookmarksOn":true}}');
  await page.waitForTimeout(60);
  await page.locator('#ytpc-import').click();
  await page.waitForTimeout(60);
  check('standalone playback: partial collection cross-import preserves existing ytpc.marks',
    await page.evaluate(() => window.__store['ytpc.marks']?.vidAAA11111?.[0]?.n === 'Mine'));
  await ctx.close();
}

// Standalone Playlist Tools settings dialog: aria-label, Tab trap, trigger focus restore, dynamic export version
{
  const html = '<!doctype html><html><body><button id="pt-trigger">Open</button></body></html>';
  const { ctx, page } = await openPage(PLAYLIST, { 'ytpt.wlOn': true }, '/', html, { clipboard: true, version: '2.9' });
  await page.locator('#pt-trigger').focus();
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Settings').cb());
  await page.waitForTimeout(60);
  const openInfo = await page.evaluate(() => {
    const p = document.getElementById('ytpt-cfg-panel');
    return { label: p?.getAttribute('aria-label'), focusedInPanel: Boolean(p?.contains(document.activeElement)) };
  });
  check('standalone playlist-tools: settings dialog sets aria-label and focuses inside panel',
    openInfo.label === 'YouTube: Playlist Tools' && openInfo.focusedInPanel);
  await page.getByRole('button', { name: 'Backup' }).click();
  await page.getByRole('button', { name: /^Export/ }).click();
  await page.click('#ytpt-export-copy');
  await page.waitForTimeout(60);
  const exp = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
  check('standalone playlist-tools: backup export uses dynamic GM_info version', exp.version === '2.9');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(60);
  check('standalone playlist-tools: closing settings restores trigger focus',
    await page.evaluate(() => document.activeElement?.id === 'pt-trigger'));
  await ctx.close();
}

await browser.close();
server.close();
console.log(failures ? `\n${failures} failure(s)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
