import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const STANDALONE = readFileSync(scriptPath('youtube-shorts-custom.user.js'), 'utf8');
const COLLECTION = readFileSync(scriptPath('youtube-custom-collection.user.js'), 'utf8');
const GENERAL = readFileSync(scriptPath('youtube-general-custom.user.js'), 'utf8');

const SHORTS_HTML = `<!doctype html>
<html dark>
<head><style>
body{margin:0;height:2400px;background:#0f0f0f;color:#fff}
ytd-shorts{display:block;width:100%}
#shorts-inner-container{display:flex;justify-content:center;align-items:center}
ytd-reel-video-renderer{display:block;position:relative;width:360px;height:640px}
#player-container{position:relative;width:360px;height:640px}
video{width:100%;height:100%}
#actions{display:flex;flex-direction:column;gap:8px;position:relative}
</style></head>
<body>
  <div id="cinematics"></div>
  <a id="feed-short-link" href="/shorts/abcdefghijk?t=12">Short Link</a>
  <ytd-shorts>
    <div id="shorts-inner-container" data-shorts-shell>
      <ytd-reel-video-renderer is-active>
        <div id="player-container">
          <div id="shorts-player" class="html5-video-player">
            <video id="short-video"></video>
            <div id="scrubber" data-native-progress></div>
            <div class="metadata-container" data-shorts-meta>
              <a id="channel-name" data-short-channel>@Creator</a>
              <h2 class="title" data-short-title>Test Short Title</h2>
              <span data-short-likes>12K</span>
              <span data-short-views>150K</span>
              <span data-short-date>Jan 1</span>
              <p data-short-desc>Full description body text.</p>
            </div>
          </div>
        </div>
        <div id="actions">
          <div id="comments-button"><span data-comment-count>420</span></div>
        </div>
      </ytd-reel-video-renderer>
      <div data-comments-panel visibility="ENGAGEMENT_PANEL_VISIBILITY_HIDDEN" data-open="false">
        <button data-close-comments>x</button>
      </div>
      <div data-desc-panel visibility="ENGAGEMENT_PANEL_VISIBILITY_HIDDEN" data-open="false"></div>
    </div>
  </ytd-shorts>
  <div id="navigation-button-up"><button id="nav-up" aria-label="Previous video">Up</button></div>
  <div id="navigation-button-down"><button id="nav-down" aria-label="Next video">Down</button></div>
  <input id="comment-input" type="text" />
  <div id="editable-box" contenteditable="true"></div>
</body>
</html>`;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  if (req.url && req.url.startsWith('/iframe-host')) {
    res.end('<!doctype html><html><body><iframe id="f" src="/shorts/abcdefghijk"></iframe></body></html>');
    return;
  }
  res.end(SHORTS_HTML);
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ headless: true });
let failures = 0;
const check = (name, ok) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}`);
  if (!ok) failures++;
};

async function openFixture(source, store = {}, path = '/shorts/abcdefghijk', opts = {}) {
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 1360, height: 860 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(`no page error (${e.message})`, false));
  await page.addInitScript(({ initial, blockClipboard }) => {
    window.__store = { ...initial };
    window.__menu = [];
    window.__nextClicks = 0;
    window.__prevClicks = 0;
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = v; };
    window.GM_deleteValue = (k) => { delete window.__store[k]; };
    window.GM_listValues = () => Object.keys(window.__store);
    let nextId = 0;
    window.GM_registerMenuCommand = (name, cb) => { const id = ++nextId; window.__menu.push({ id, name, cb }); return id; };
    window.GM_unregisterMenuCommand = (id) => { window.__menu = window.__menu.filter((m) => m.id !== id); };
    window.GM_info = { script: { version: '1.0' } };
    if (blockClipboard) {
      window.GM_setClipboard = () => { throw new Error('blocked'); };
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: () => Promise.reject(new Error('blocked')) },
      });
    } else {
      window.__clipboard = '';
      window.GM_setClipboard = (t) => { window.__clipboard = t; };
    }
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
  }, { initial: store, blockClipboard: Boolean(opts.blockClipboard) });

  await page.goto(`${base}${path}`);
  await page.evaluate(() => {
    const v = document.getElementById('short-video');
    if (v) {
      let curTime = 10;
      let paused = false;
      Object.defineProperty(v, 'duration', { configurable: true, get: () => 40 });
      Object.defineProperty(v, 'currentTime', { configurable: true, get: () => curTime, set: (x) => { curTime = Number(x); } });
      Object.defineProperty(v, 'paused', { configurable: true, get: () => paused });
      v.pause = () => { paused = true; };
      v.play = () => { paused = false; return Promise.resolve(); };
    }
    document.getElementById('nav-down')?.addEventListener('click', () => { window.__nextClicks++; });
    document.getElementById('nav-up')?.addEventListener('click', () => { window.__prevClicks++; });
  });
  await page.addScriptTag({ content: source });
  await page.waitForTimeout(180);
  return { ctx, page };
}

// 0. Trusted Types static check (no innerHTML / outerHTML / insertAdjacentHTML)
check('standalone has zero innerHTML/outerHTML/insertAdjacentHTML', !/\b(innerHTML|outerHTML|insertAdjacentHTML)\b/.test(STANDALONE));

// 1. Independent Loop & Auto-Advance (Loop > Auto-Advance > Stop at end) + Delay + Comments override
{
  // Loop ON takes priority over Auto-Advance ON
  const { ctx, page } = await openFixture(STANDALONE, { 'ytsc.shortsLoop': true, 'ytsc.shortsAutoAdvance': true, 'ytsc.shortsAutoAdvanceDelay': 0 });
  const res = await page.evaluate(() => {
    const v = document.getElementById('short-video');
    v.dispatchEvent(new Event('ended'));
    return { loop: v.loop, next: window.__nextClicks };
  });
  check('Loop ON takes priority over Auto-Advance ON', res.loop === true && res.next === 0);
  await ctx.close();
}
{
  // Loop OFF + Auto-Advance ON (Instant 0s) advances immediately
  const { ctx, page } = await openFixture(STANDALONE, { 'ytsc.shortsLoop': false, 'ytsc.shortsAutoAdvance': true, 'ytsc.shortsAutoAdvanceDelay': 0 });
  const res = await page.evaluate(() => {
    const v = document.getElementById('short-video');
    v.dispatchEvent(new Event('ended'));
    return { loop: v.loop, next: window.__nextClicks };
  });
  check('Loop OFF + Auto-Advance ON (0s) advances immediately', res.loop === false && res.next === 1);
  await ctx.close();
}
{
  // Auto-Advance with delay shows countdown HUD and cancels on user seek
  const { ctx, page } = await openFixture(STANDALONE, { 'ytsc.shortsLoop': false, 'ytsc.shortsAutoAdvance': true, 'ytsc.shortsAutoAdvanceDelay': 3 });
  await page.evaluate(() => document.getElementById('short-video').dispatchEvent(new Event('ended')));
  await page.waitForTimeout(60);
  const hudText = await page.locator('[data-ytsc-hud]').textContent();
  await page.evaluate(() => document.getElementById('short-video').dispatchEvent(new Event('seeking')));
  await page.waitForTimeout(60);
  const hudAfterCancel = await page.locator('[data-ytsc-hud]').count();
  check('Auto-Advance delay shows Next in 3s HUD and cancels on seeking', hudText === 'Next in 3s' && hudAfterCancel === 0);
  await ctx.close();
}
{
  // Comments pause vs override in 3-Column layout
  const { ctx, page } = await openFixture(STANDALONE, {
    'ytsc.shortsLoop': false,
    'ytsc.shortsAutoAdvance': true,
    'ytsc.shortsAutoAdvanceDelay': 0,
    'ytsc.shortsLayout': 'three-col',
    'ytsc.shortsPauseAdvanceComments': true,
  });
  const pausedClicks = await page.evaluate(() => {
    document.getElementById('short-video').dispatchEvent(new Event('ended'));
    return window.__nextClicks;
  });
  check('Auto-Advance pauses in 3-Column when Pause while comments open is ON', pausedClicks === 0);
  await ctx.close();

  const { ctx: ctx2, page: page2 } = await openFixture(STANDALONE, {
    'ytsc.shortsLoop': false,
    'ytsc.shortsAutoAdvance': true,
    'ytsc.shortsAutoAdvanceDelay': 0,
    'ytsc.shortsLayout': 'three-col',
    'ytsc.shortsPauseAdvanceComments': false,
  });
  const overrideClicks = await page2.evaluate(() => {
    document.getElementById('short-video').dispatchEvent(new Event('ended'));
    return window.__nextClicks;
  });
  check('Auto-Advance overrides 3-Column when Pause while comments open is OFF', overrideClicks === 1);
  await ctx2.close();
}
{
  // Both Loop OFF and Auto-Advance OFF -> Stop at end
  const { ctx, page } = await openFixture(STANDALONE, { 'ytsc.shortsLoop': false, 'ytsc.shortsAutoAdvance': false });
  const res = await page.evaluate(() => {
    const v = document.getElementById('short-video');
    v.dispatchEvent(new Event('ended'));
    return { loop: v.loop, next: window.__nextClicks };
  });
  check('Loop OFF + Auto-Advance OFF stops cleanly at end', res.loop === false && res.next === 0);
  await ctx.close();
}

// 2 & 3 & 4. Timestamp, seek hotkeys, editable guard, speed control, and Watch button
{
  const { ctx, page } = await openFixture(STANDALONE, { 'ytsc.shortsSpeed': 1.25 });
  await page.evaluate(() => document.getElementById('short-video').dispatchEvent(new Event('timeupdate')));
  await page.waitForTimeout(40);
  const ts = await page.locator('[data-ytsc-time]').textContent();
  const rate = await page.evaluate(() => document.getElementById('short-video').playbackRate);
  check('timestamp renders 0:10 / 0:40 and saved speed 1.25x is applied', ts === '0:10 / 0:40' && rate === 1.25);

  // Seek ArrowRight (+5s -> 15s) and digit 5 (50% -> 20s)
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(40);
  const t1 = await page.evaluate(() => document.getElementById('short-video').currentTime);
  await page.keyboard.press('5');
  await page.waitForTimeout(40);
  const t2 = await page.evaluate(() => document.getElementById('short-video').currentTime);
  const hudCount = await page.locator('[data-ytsc-hud]').count();
  check('seek hotkeys update currentTime and keep single HUD instance', t1 === 15 && t2 === 20 && hudCount === 1);

  // Hotkeys ignored inside <input> and [contenteditable]
  await page.locator('#comment-input').focus();
  await page.keyboard.press('ArrowLeft');
  await page.locator('#editable-box').focus();
  await page.keyboard.press('ArrowLeft');
  const tAfterEditable = await page.evaluate(() => document.getElementById('short-video').currentTime);
  check('seek hotkeys are ignored inside input and contenteditable', tAfterEditable === 20);
  await page.evaluate(() => document.activeElement?.blur());

  // Speed hotkey '>' steps 1.25 -> 1.5 and persists
  await page.keyboard.press('>');
  await page.waitForTimeout(40);
  const spAfterKey = await page.evaluate(() => ({ rate: document.getElementById('short-video').playbackRate, saved: window.__store['ytsc.shortsSpeed'] }));
  check('speed hotkey > steps speed and persists to storage', spAfterKey.rate === 1.5 && spAfterKey.saved === 1.5);

  // Quick Watch button renders once in #actions and has no duplicate on re-sync
  const watchBtns = await page.locator('#actions [data-ytsc-watch-btn]').count();
  check('Quick Open in Watch button renders once in #actions', watchBtns === 1);
  await ctx.close();
}

// 5. shortsToWatch redirects /shorts/ to /watch, disables other groups, and is removed from General Custom
{
  const { ctx, page } = await openFixture(STANDALONE, { 'ytsc.shortsToWatch': true }, '/shorts/abcdefghijk?t=15');
  const url = new URL(page.url());
  check('standalone shortsToWatch redirects /shorts/ to /watch preserving t', url.pathname === '/watch' && url.searchParams.get('v') === 'abcdefghijk' && url.searchParams.get('t') === '15');

  await page.addScriptTag({ content: STANDALONE });
  await page.waitForTimeout(80);
  await page.evaluate(() => window.__menu[0].cb());
  await page.waitForTimeout(80);
  const layoutBtnDisabled = await page.locator('#ytsc-panel button', { hasText: 'Layout' }).isDisabled();
  const layoutText = await page.locator('#ytsc-panel button', { hasText: 'Layout' }).textContent();
  check('shortsToWatch disables Layout/Controls/Playback rows with Redirected summary', layoutBtnDisabled && layoutText.includes('Redirected'));
  await ctx.close();
}
{
  // General Custom no longer has Shorts subsection or shortsToWatch
  const { ctx, page } = await openFixture(GENERAL, {}, '/watch?v=abc');
  await page.evaluate(() => window.__menu[0].cb());
  await page.waitForTimeout(80);
  const hasShortsRow = await page.locator('#ytgc-panel button', { hasText: 'Shorts' }).count();
  check('YouTube: General Custom no longer contains Shorts subsection', hasShortsRow === 0);
  await ctx.close();
}

// 6 & 8. Cleanup on disable & Non-destructive Reapply Settings Now
{
  const { ctx, page } = await openFixture(STANDALONE, { 'ytsc.shortsLoop': false, 'ytsc.shortsSpeed': 1.5 });
  // Non-destructive Reapply Settings Now
  const beforeReapply = await page.evaluate(() => ({
    time: document.getElementById('short-video').currentTime,
    store: JSON.stringify(window.__store),
  }));
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Reapply Settings Now').cb());
  await page.waitForTimeout(80);
  const afterReapply = await page.evaluate(() => ({
    time: document.getElementById('short-video').currentTime,
    store: JSON.stringify(window.__store),
    floatVisible: Boolean(document.getElementById('ytsc-ra-float')),
  }));
  check('Reapply Settings Now is non-destructive and shows floating overlay',
    afterReapply.time === beforeReapply.time && afterReapply.store === beforeReapply.store && afterReapply.floatVisible);

  // Disable script via panel -> cleans up overlays and restores loop=true & playbackRate=1
  await page.evaluate(() => window.__menu[0].cb());
  await page.waitForTimeout(80);
  await page.locator('#ytsc-panel button', { hasText: 'Enabled' }).click();
  await page.waitForTimeout(80);
  const cleaned = await page.evaluate(() => ({
    pills: document.querySelectorAll('[data-ytsc-pill]').length,
    watchBtns: document.querySelectorAll('[data-ytsc-watch-btn]').length,
    loop: document.getElementById('short-video').loop,
    rate: document.getElementById('short-video').playbackRate,
  }));
  check('disabling script removes overlays and restores video.loop=true and playbackRate=1',
    cleaned.pills === 0 && cleaned.watchBtns === 0 && cleaned.loop === true && cleaned.rate === 1);
  await ctx.close();
}

// 7. Iframe guard
{
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${base}/iframe-host`);
  const frame = page.frames().find((f) => f.url().includes('/shorts/'));
  await frame.addScriptTag({ content: STANDALONE });
  await page.waitForTimeout(100);
  const injectedInFrame = await frame.evaluate(() => document.querySelectorAll('[data-ytsc-pill],[data-ytsc-watch-btn]').length);
  check('iframe guard prevents injection inside embedded frames', injectedInFrame === 0);
  await ctx.close();
}

// 9. Panel a11y, focus, zero horizontal overflow, two-step Reset, and scroll lock
{
  const { ctx, page } = await openFixture(STANDALONE, { 'ytsc.shortsSpeed': 1.5 }, '/shorts/abcdefghijk', { viewport: { width: 390, height: 844 } });
  const preOverflow = await page.evaluate(() => document.documentElement.style.overflow);
  check('non-blocking Shorts overlays do not lock host page scroll', preOverflow === '');

  await page.evaluate(() => window.__menu[0].cb());
  await page.waitForTimeout(80);
  const panelInfo = await page.evaluate(() => {
    const p = document.getElementById('ytsc-panel');
    const b = p.querySelector('.ytp-body');
    return {
      activeId: document.activeElement?.id,
      locked: document.documentElement.style.overflow === 'hidden',
      noHorizOverflow: b.scrollWidth <= b.clientWidth,
      ariaLabel: p.getAttribute('aria-label'),
    };
  });
  check('panel focuses container, locks scroll, has dynamic aria-label, and zero horizontal overflow at 390px',
    panelInfo.activeId === 'ytsc-panel' && panelInfo.locked && panelInfo.noHorizOverflow && panelInfo.ariaLabel === 'YouTube: Shorts Custom');

  // Two-step Reset confirmation
  await page.locator('#ytsc-panel button', { hasText: 'Reset Shorts Custom' }).click();
  await page.waitForTimeout(40);
  const armed = await page.locator('#ytsc-panel button', { hasText: 'Click again to reset Shorts Custom' }).count();
  const stillSaved = await page.evaluate(() => window.__store['ytsc.shortsSpeed'] === 1.5);
  await page.locator('#ytsc-panel button', { hasText: 'Click again to reset Shorts Custom' }).click();
  await page.waitForTimeout(40);
  const cleared = await page.evaluate(() => !('ytsc.shortsSpeed' in window.__store));
  check('two-step Reset arms without mutating, then clears on second click', armed === 1 && stillSaved && cleared);

  // Escape closes panel and unlocks host scroll
  await page.keyboard.press('Escape');
  await page.waitForTimeout(60);
  const unlocked = await page.evaluate(() => !document.getElementById('ytsc-backdrop') && document.documentElement.style.overflow === '');
  check('Escape closes panel and restores host scroll', unlocked);
  await ctx.close();
}

// 10. Backup cross-import (ytsc -> ytc), clipboard fallback
{
  const { ctx, page } = await openFixture(STANDALONE, { 'ytsc.shortsSpeed': 1.75, 'ytsc.shortsLayout': 'three-col' }, '/shorts/abcdefghijk', { blockClipboard: true });
  await page.evaluate(() => window.__menu[0].cb());
  await page.waitForTimeout(60);
  await page.locator('#ytsc-panel button', { hasText: 'Backup' }).click();
  await page.locator('#ytsc-panel button', { hasText: 'Export' }).click();
  await page.locator('#ytsc-export-copy').click();
  await page.waitForTimeout(60);
  const toastText = await page.locator('#ytsc-toast').textContent();
  check('clipboard failure shows Clipboard blocked quick feedback toast', toastText === 'Clipboard blocked');
  await ctx.close();

  // Cross-import standalone payload into Custom Collection
  const { ctx: cCtx, page: cPage } = await openFixture(COLLECTION, {}, '/watch?v=abc');
  const payload = JSON.stringify({
    script: 'youtube-shorts-custom',
    version: '1.0',
    format: 1,
    settings: { on: true, shortsSpeed: 1.75, shortsLayout: 'three-col', bogusKey: 999 },
  });
  await cPage.evaluate(() => window.__menu[0].cb());
  await cPage.waitForTimeout(60);
  await cPage.locator('#ytc-panel button', { hasText: 'Backup' }).click();
  await cPage.locator('#ytc-panel button', { hasText: 'Import' }).click();
  await cPage.locator('#ytc-backup').fill(payload);
  await cPage.waitForTimeout(80);
  await cPage.locator('#ytc-import').click();
  await cPage.waitForTimeout(80);
  const imported = await cPage.evaluate(() => ({
    on: window.__store['ytc.shortsOn'],
    speed: window.__store['ytc.shortsSpeed'],
    layout: window.__store['ytc.shortsLayout'],
    bogus: 'ytc.bogusKey' in window.__store,
  }));
  check('Collection cross-imports youtube-shorts-custom settings and skips bogus keys',
    imported.on === true && imported.speed === 1.75 && imported.layout === 'three-col' && !imported.bogus);
  await cCtx.close();
}

// 11 & 12. Layout presets, Watch-like bar, Loop button bidirectional sync, and Collection parity
{
  const { ctx, page } = await openFixture(COLLECTION, {
    'ytc.shortsLayout': 'three-col',
    'ytc.shortsDescBtn': true,
    'ytc.shortsCommentLabel': true,
    'ytc.shortsHideVideoMeta': true,
    'ytc.shortsNoAmbient': true,
    'ytc.shortsNavBesideVideo': true,
    'ytc.shortsControlsStyle': 'watch-bar',
    'ytc.shortsLoop': true,
    'ytc.shortsAutoAdvance': true,
  });
  const colState = await page.evaluate(() => ({
    descCard: document.querySelectorAll('[data-ytc-shorts-desc-card]').length,
    watchBar: document.querySelectorAll('[data-ytc-shorts-watch-bar]').length,
    navBeside: document.querySelectorAll('[data-ytc-shorts-nav-beside]').length,
    descBtnDisabled: document.querySelector('[data-ytc-shorts-desc-btn] button')?.disabled,
    commentLbl: document.querySelector('[data-comment-count]')?.textContent,
    hideMeta: document.documentElement.classList.contains('ytc-shorts-hide-meta'),
    noAmbient: document.documentElement.classList.contains('ytc-shorts-no-ambient'),
    hideNativeProg: document.documentElement.classList.contains('ytc-shorts-hide-native-progress'),
  }));
  check('Collection Shorts module renders 3-Column, Watch-like bar, beside nav, locked Desc btn, Comment label, and root classes',
    colState.descCard === 1 && colState.watchBar === 1 && colState.navBeside === 1 &&
    colState.descBtnDisabled === true && colState.commentLbl === 'Comment' &&
    colState.hideMeta && colState.noAmbient && colState.hideNativeProg);

  // Clicking Loop button toggles shortsLoop without mutating shortsAutoAdvance
  await page.locator('[data-ytc-shorts-loop-btn]').click();
  await page.waitForTimeout(50);
  const afterLoopClick = await page.evaluate(() => ({
    loop: window.__store['ytc.shortsLoop'],
    autoAdv: window.__store['ytc.shortsAutoAdvance'],
    videoLoop: document.getElementById('short-video').loop,
  }));
  check('Loop button toggles shortsLoop and video.loop without mutating shortsAutoAdvance',
    afterLoopClick.loop === false && afterLoopClick.autoAdv === true && afterLoopClick.videoLoop === false);
  await ctx.close();
}

await browser.close();
server.close();
console.log(failures ? `\n${failures} failure(s)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
