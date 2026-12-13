import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const COLLECTION = readFileSync(scriptPath('youtube-custom-collection.user.js'), 'utf8');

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
              <img id="img" class="yt-img-shadow" src="https://yt3.ggpht.com/avatar.jpg" />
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
          <div id="comments-button"><button type="button"><span data-comment-count>420</span></button></div>
        </div>
      </ytd-reel-video-renderer>
      <div data-comments-panel visibility="ENGAGEMENT_PANEL_VISIBILITY_HIDDEN" data-open="false">
        <button data-close-comments>x</button>
      </div>
      <div data-desc-panel visibility="ENGAGEMENT_PANEL_VISIBILITY_HIDDEN" data-open="false">
        <div data-short-how-made>Altered or synthetic content</div>
      </div>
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

async function openFixture(store = {}, path = '/shorts/abcdefghijk', opts = {}) {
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
    window.GM_info = { script: { version: '7.0' } };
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
  await page.addScriptTag({ content: COLLECTION });
  await page.waitForTimeout(180);
  return { ctx, page };
}

// 0. Trusted Types static check (no innerHTML / outerHTML / insertAdjacentHTML)
check('collection has zero innerHTML/outerHTML/insertAdjacentHTML', !/\b(innerHTML|outerHTML|insertAdjacentHTML)\b/.test(COLLECTION));

// 1. Independent Loop & Auto-Advance (Loop > Auto-Advance > Stop at end) + Delay + Comments override
{
  const { ctx, page } = await openFixture({ 'ytc.shortsLoop': true, 'ytc.shortsAutoAdvance': true, 'ytc.shortsAutoAdvanceDelay': 0 });
  const res = await page.evaluate(() => {
    const v = document.getElementById('short-video');
    v.dispatchEvent(new Event('ended'));
    return { loop: v.loop, next: window.__nextClicks };
  });
  check('Loop ON takes priority over Auto-Advance ON', res.loop === true && res.next === 0);
  await ctx.close();
}
{
  const { ctx, page } = await openFixture({ 'ytc.shortsLoop': false, 'ytc.shortsAutoAdvance': true, 'ytc.shortsAutoAdvanceDelay': 0 });
  const res = await page.evaluate(() => {
    const v = document.getElementById('short-video');
    v.dispatchEvent(new Event('ended'));
    return { loop: v.loop, next: window.__nextClicks };
  });
  check('Loop OFF + Auto-Advance ON (0s) advances immediately', res.loop === false && res.next === 1);
  await ctx.close();
}
{
  const { ctx, page } = await openFixture({ 'ytc.shortsLoop': false, 'ytc.shortsAutoAdvance': true, 'ytc.shortsAutoAdvanceDelay': 3 });
  await page.evaluate(() => document.getElementById('short-video').dispatchEvent(new Event('ended')));
  await page.waitForTimeout(60);
  const hudText = await page.locator('[data-ytc-shorts-hud]').textContent();
  await page.evaluate(() => document.getElementById('short-video').dispatchEvent(new Event('seeking')));
  await page.waitForTimeout(60);
  const hudAfterCancel = await page.locator('[data-ytc-shorts-hud]').count();
  check('Auto-Advance delay shows Next in 3s HUD and cancels on seeking', hudText === 'Next in 3s' && hudAfterCancel === 0);
  await ctx.close();
}
{
  const { ctx, page } = await openFixture({
    'ytc.shortsLoop': false,
    'ytc.shortsAutoAdvance': true,
    'ytc.shortsAutoAdvanceDelay': 0,
    'ytc.shortsLayout': 'comments',
    'ytc.shortsPauseAdvanceComments': true,
  });
  const pausedClicks = await page.evaluate(() => {
    document.getElementById('short-video').dispatchEvent(new Event('ended'));
    return window.__nextClicks;
  });
  check('Auto-Advance pauses in Video + Comments when Pause while comments open is ON', pausedClicks === 0);
  await ctx.close();

  const { ctx: ctx2, page: page2 } = await openFixture({
    'ytc.shortsLoop': false,
    'ytc.shortsAutoAdvance': true,
    'ytc.shortsAutoAdvanceDelay': 0,
    'ytc.shortsLayout': 'comments',
    'ytc.shortsPauseAdvanceComments': false,
  });
  const overrideClicks = await page2.evaluate(() => {
    document.getElementById('short-video').dispatchEvent(new Event('ended'));
    return window.__nextClicks;
  });
  check('Auto-Advance overrides Video + Comments when Pause while comments open is OFF', overrideClicks === 1);
  await ctx2.close();
}
{
  const { ctx, page } = await openFixture({ 'ytc.shortsLoop': false, 'ytc.shortsAutoAdvance': false });
  const res = await page.evaluate(() => {
    const v = document.getElementById('short-video');
    v.dispatchEvent(new Event('ended'));
    return { loop: v.loop, next: window.__nextClicks };
  });
  check('Loop OFF + Auto-Advance OFF stops cleanly at end', res.loop === false && res.next === 0);
  await ctx.close();
}

// 2. Timestamp, seek hotkeys, editable guard, speed control, Watch button & clearHud on disable
{
  const { ctx, page } = await openFixture({ 'ytc.shortsSpeed': 1.25 });
  await page.evaluate(() => document.getElementById('short-video').dispatchEvent(new Event('timeupdate')));
  await page.waitForTimeout(40);
  const ts = await page.locator('[data-ytc-shorts-time]').textContent();
  const rate = await page.evaluate(() => document.getElementById('short-video').playbackRate);
  check('timestamp renders 0:10 / 0:40 and saved speed 1.25x is applied', ts === '0:10 / 0:40' && rate === 1.25);

  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(40);
  const t1 = await page.evaluate(() => document.getElementById('short-video').currentTime);
  await page.keyboard.press('5');
  await page.waitForTimeout(40);
  const t2 = await page.evaluate(() => document.getElementById('short-video').currentTime);
  const hudCount = await page.locator('[data-ytc-shorts-hud]').count();
  check('seek hotkeys update currentTime and keep single HUD instance', t1 === 15 && t2 === 20 && hudCount === 1);

  // Disabling shortsSeekHotkeys calls clearHud() immediately
  await page.evaluate(() => {
    window.__store['ytc.shortsSeekHotkeys'] = false;
    document.dispatchEvent(new CustomEvent('ytc-change'));
  });
  await page.waitForTimeout(40);
  check('disabling shortsSeekHotkeys clears visible seek HUD immediately',
    (await page.locator('[data-ytc-shorts-hud]').count()) === 0);
  await page.evaluate(() => {
    window.__store['ytc.shortsSeekHotkeys'] = true;
    document.dispatchEvent(new CustomEvent('ytc-change'));
  });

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
  const spAfterKey = await page.evaluate(() => ({ rate: document.getElementById('short-video').playbackRate, saved: window.__store['ytc.shortsSpeed'] }));
  check('speed hotkey > steps speed and persists to storage', spAfterKey.rate === 1.5 && spAfterKey.saved === 1.5);

  // Quick Watch button renders once in #actions
  const watchBtns = await page.locator('#actions [data-ytc-shorts-watch-btn]').count();
  check('Quick Open in Watch button renders once in #actions', watchBtns === 1);
  await ctx.close();
}

// 3. shortsToWatch redirects /shorts/ to /watch & disables other groups
{
  const { ctx, page } = await openFixture({ 'ytc.shortsToWatch': true }, '/shorts/abcdefghijk?t=15');
  const url = new URL(page.url());
  check('shortsToWatch redirects /shorts/ to /watch preserving t', url.pathname === '/watch' && url.searchParams.get('v') === 'abcdefghijk' && url.searchParams.get('t') === '15');

  await page.addScriptTag({ content: COLLECTION });
  await page.waitForTimeout(80);
  await page.evaluate(() => window.__menu[0].cb());
  await page.waitForTimeout(80);
  await page.locator('#ytc-panel button', { hasText: 'Shorts Custom' }).click();
  await page.waitForTimeout(80);
  const layoutBtnDisabled = await page.locator('#ytc-panel button', { hasText: 'Layout' }).isDisabled();
  const layoutText = await page.locator('#ytc-panel button', { hasText: 'Layout' }).textContent();
  check('shortsToWatch disables Layout/Controls/Playback rows with Redirected summary', layoutBtnDisabled && layoutText.includes('Redirected'));
  await ctx.close();
}

// 4. Collection Shorts Settings UI (inline <select>, fixed-height sub-notes, Mini Layout & Mini Controls previews, Seek (Ns) summary)
{
  const { ctx, page } = await openFixture({
    'ytc.shortsLoop': false,
    'ytc.shortsAutoAdvance': false,
    'ytc.shortsSpeed': 1,
    'ytc.shortsSeekHotkeys': true,
    'ytc.shortsSeekStep': 5,
  }, '/shorts/abcdefghijk', { viewport: { width: 390, height: 844 } });
  await page.evaluate(() => window.__menu[0].cb());
  await page.waitForTimeout(80);
  await page.locator('#ytc-panel button', { hasText: 'Shorts Custom' }).click();
  await page.waitForTimeout(80);

  const playbackSummary = await page.locator('#ytc-panel button', { hasText: 'Playback & Hotkeys' }).textContent();
  check('Playback & Hotkeys summary includes Seek (5s) when Loop/Auto-Advance off and speed 1x',
    playbackSummary.includes('Stop at end, Seek (5s)'));

  // Layout sub-view: inline <select> + Mini Layout wireframe preview + zero horizontal overflow at 390px
  await page.locator('#ytc-panel button', { hasText: /^Layout/ }).click();
  await page.waitForTimeout(60);
  const layoutUi = await page.evaluate(() => {
    const p = document.getElementById('ytc-panel');
    const sel = document.getElementById('ytc-sh-layout-sel');
    return {
      hasSelect: Boolean(sel && sel.tagName === 'SELECT'),
      hasLabel: Boolean(p.querySelector('label[for="ytc-sh-layout-sel"]')),
      hasPreview: Boolean(p.querySelector('[aria-hidden="true"].ytc-preview-box')),
      noOverflow: p.scrollWidth <= p.clientWidth,
    };
  });
  check('Shorts Layout sub-view renders inline <select>, label, Mini Layout preview with zero overflow at 390px',
    layoutUi.hasSelect && layoutUi.hasLabel && layoutUi.hasPreview && layoutUi.noOverflow);

  // Player Bar & Overlay sub-view: inline <select>s + Mini Controls wireframe preview
  await page.locator('#ytc-panel .ytc-back').click();
  await page.waitForTimeout(60);
  await page.locator('#ytc-panel button', { hasText: /^Player Bar & Overlay/ }).click();
  await page.waitForTimeout(60);
  const barUi = await page.evaluate(() => ({
    hasStyleSel: document.getElementById('ytc-sh-style-sel')?.tagName === 'SELECT',
    hasProgSel: Boolean(document.getElementById('ytc-sh-prog-sel')),
    hasOvSel: Boolean(document.getElementById('ytc-sh-ov-sel')),
    hasPreview: Boolean(document.querySelector('#ytc-panel .ytc-preview-box')),
  }));
  check('Shorts Player Bar & Overlay sub-view renders inline <select>s and Mini Controls preview',
    barUi.hasStyleSel && barUi.hasProgSel && barUi.hasOvSel && barUi.hasPreview);

  await ctx.close();
}

// 5. Cleanup on disable & iframe guard
{
  const { ctx, page } = await openFixture({ 'ytc.shortsLoop': false, 'ytc.shortsSpeed': 1.5 });
  await page.evaluate(() => window.__menu[0].cb());
  await page.waitForTimeout(80);
  await page.locator('#ytc-panel button', { hasText: 'Shorts Custom' }).click();
  await page.waitForTimeout(80);
  await page.locator('#ytc-panel button', { hasText: 'Enabled' }).click();
  await page.waitForTimeout(80);
  const cleaned = await page.evaluate(() => ({
    pills: document.querySelectorAll('[data-ytc-shorts-pill]').length,
    watchBtns: document.querySelectorAll('[data-ytc-shorts-watch-btn]').length,
    loop: document.getElementById('short-video').loop,
    rate: document.getElementById('short-video').playbackRate,
  }));
  check('disabling Shorts Custom removes overlays and restores video.loop=true and playbackRate=1',
    cleaned.pills === 0 && cleaned.watchBtns === 0 && cleaned.loop === true && cleaned.rate === 1);
  await ctx.close();
}
{
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${base}/iframe-host`);
  const frame = page.frames().find((f) => f.url().includes('/shorts/'));
  await frame.addScriptTag({ content: COLLECTION });
  await page.waitForTimeout(100);
  const injectedInFrame = await frame.evaluate(() => document.querySelectorAll('[data-ytc-shorts-pill],[data-ytc-shorts-watch-btn]').length);
  check('iframe guard prevents Shorts injection inside embedded frames', injectedInFrame === 0);
  await ctx.close();
}

// 6. Layout presets: Video + Description opens YouTube's own description panel (no card of our own), Video + Comments keeps #comments-button visible and interactive
{
  const { ctx, page } = await openFixture({
    'ytc.shortsLayout': 'description',
    'ytc.shortsDescBtn': true,
    'ytc.shortsCommentLabel': true,
    'ytc.shortsHideVideoMeta': true,
    'ytc.shortsNoAmbient': true,
    'ytc.shortsNavBesideVideo': true,
    'ytc.shortsControlsStyle': 'watch-bar',
    'ytc.shortsLoop': true,
    'ytc.shortsAutoAdvance': true,
  });
  const colState = await page.evaluate(() => {
    return {
      noCard: !document.querySelector('[data-ytc-shorts-desc-card], .ytc-shorts-desc-card'),
      descPanelOpen: document.querySelector('[data-desc-panel]')?.getAttribute('data-open') === 'true',
      infoLabel: document.querySelector('[data-ytc-shorts-desc-btn] .ytc-shorts-action-lbl')?.textContent,
      watchBar: document.querySelectorAll('[data-ytc-shorts-watch-bar]').length,
      navBeside: document.querySelectorAll('[data-ytc-shorts-nav-beside]').length,
      commentLbl: document.querySelector('[data-comment-count]')?.textContent,
      hideMeta: document.documentElement.classList.contains('ytc-shorts-hide-meta'),
      noAmbient: document.documentElement.classList.contains('ytc-shorts-no-ambient'),
      hideNativeProg: document.documentElement.classList.contains('ytc-shorts-hide-native-progress'),
      noCardCss: ![...document.querySelectorAll('style')].some((s) => s.textContent?.includes('ytc-shorts-desc-card')),
    };
  });
  check('Video + Description opens YouTube\'s own description panel, draws no card of its own, labels the button Info, and keeps the Watch bar',
    colState.noCard && colState.noCardCss && colState.descPanelOpen && colState.infoLabel === 'Info' &&
    colState.watchBar === 1 && colState.navBeside === 1 &&
    colState.commentLbl === 'Comment' &&
    colState.hideMeta && colState.noAmbient && colState.hideNativeProg);

  // Switch to 'comments' layout -> keeps native #comments-button visible and interactive
  await page.evaluate(() => {
    window.__store['ytc.shortsLayout'] = 'comments';
    document.dispatchEvent(new CustomEvent('ytc-change'));
  });
  await page.waitForTimeout(80);
  check('Video + Comments layout keeps native #comments-button visible and interactive',
    await page.evaluate(() => {
      const c = document.getElementById('comments-button');
      return getComputedStyle(c).display !== 'none' && c.getAttribute('aria-disabled') !== 'true';
    }));

  // Switch back to 'off' -> #comments-button stays visible and interactive
  await page.evaluate(() => {
    window.__store['ytc.shortsLayout'] = 'off';
    document.dispatchEvent(new CustomEvent('ytc-change'));
  });
  await page.waitForTimeout(80);
  check('switching layout back to off keeps #comments-button visible and interactive',
    await page.evaluate(() => {
      const c = document.getElementById('comments-button');
      return getComputedStyle(c).display !== 'none' && c.getAttribute('aria-disabled') !== 'true';
    }));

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

// 7. PRD 02 live-DOM regressions: multi-reel vertical queue, metadata extraction, delayed #actions,
//    drag scrub, Below-video non-clipping, Stop-at-end hardening, scoped isCommentsOpen, SVG cache, nav boundary
{
  const REALISTIC_HTML = `<!doctype html>
<html dark><head><style>
body{margin:0;background:#0f0f0f;color:#fff}
ytd-shorts{display:flex;justify-content:center;align-items:flex-start;width:100%;padding:16px 24px;gap:20px;box-sizing:border-box}
#shorts-inner-container{display:flex;flex-direction:column;align-items:center;gap:24px}
ytd-reel-video-renderer{display:flex;align-items:flex-end;gap:12px;position:relative}
#player-container{position:relative;width:360px;height:640px;overflow:hidden}
#shorts-player{position:relative;width:100%;height:100%}
video{width:100%;height:100%}
#actions{display:flex;flex-direction:column;gap:8px;width:56px}
.ytReelMetapanelViewModelHost{position:absolute;left:12px;right:12px;bottom:18px}
desktop-shorts-player-controls{position:absolute;left:0;right:0;bottom:0}
</style></head><body>
<ytd-shorts>
  <div id="shorts-inner-container">
    <ytd-reel-video-renderer id="reel-0" is-active>
      <div id="player-container">
        <div id="shorts-player" class="html5-video-player">
          <video id="short-video"></video>
          <div class="ytReelMetapanelViewModelHost">
            <yt-reel-channel-bar-view-model>
              <ytd-channel-name id="channel-name"><div id="text-container"><a href="/@Farfa">@Farfa</a></div><tp-yt-paper-tooltip>@Farfa</tp-yt-paper-tooltip></ytd-channel-name>
            </yt-reel-channel-bar-view-model>
            <yt-shorts-video-title-view-model><h2>Live Shorts Title</h2></yt-shorts-video-title-view-model>
          </div>
          <desktop-shorts-player-controls><div class="ytPlayerProgressBarHost"><div class="ytp-tooltip">0:27</div></div></desktop-shorts-player-controls>
        </div>
      </div>
      <ytd-reel-player-overlay-renderer id="overlay-0">
        <div id="actions">
          <div id="like-button"><like-button-view-model><div class="yt-spec-button-shape-with-label__label">9.7K</div></like-button-view-model></div>
          <div id="comments-button"><button type="button"><span class="yt-spec-button-shape-with-label__label">163</span></button></div>
        </div>
      </ytd-reel-player-overlay-renderer>
    </ytd-reel-video-renderer>
    <ytd-reel-video-renderer id="reel-1"><div id="player-container"><video id="short-video-1"></video></div></ytd-reel-video-renderer>
  </div>
  <ytd-engagement-panel-section-list-renderer target-id="engagement-panel-comments-section" visibility="ENGAGEMENT_PANEL_VISIBILITY_HIDDEN"></ytd-engagement-panel-section-list-renderer>
  <ytd-engagement-panel-section-list-renderer target-id="engagement-panel-structured-description" visibility="ENGAGEMENT_PANEL_VISIBILITY_HIDDEN"></ytd-engagement-panel-section-list-renderer>
</ytd-shorts>
<div id="navigation-button-up"><button id="nav-up" disabled aria-label="Previous video">Up</button></div>
<div id="navigation-button-down"><button id="nav-down" aria-label="Next video">Dn</button></div>
</body></html>`;

  const rServer = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(REALISTIC_HTML);
  });
  await new Promise((r) => rServer.listen(0, r));
  const rBase = `http://127.0.0.1:${rServer.address().port}`;

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(`realistic fixture no page error (${e.message})`, false));
  await page.addInitScript(() => {
    window.__store = {
      'ytc.shortsOn': true,
      'ytc.shortsLayout': 'description',
      'ytc.shortsControlsStyle': 'watch-bar',
      'ytc.shortsNavBesideVideo': true,
      'ytc.shortsWatchBtn': true,
    };
    window.__menu = [];
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = v; };
    window.GM_deleteValue = (k) => { delete window.__store[k]; };
    window.GM_listValues = () => Object.keys(window.__store);
    let id = 0;
    window.GM_registerMenuCommand = (n, cb) => { window.__menu.push({ id: ++id, n, cb }); return id; };
    window.GM_unregisterMenuCommand = () => {};
    window.GM_setClipboard = () => {};
    window.GM_info = { script: { version: '7.2' } };
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
    window.ytInitialPlayerResponse = {
      videoDetails: { videoId: 'KdutPs5V6Kk', title: 'Live Shorts Title', author: 'Farfa', viewCount: '248500', shortDescription: 'Real description from player response.' },
      microformat: { playerMicroformatRenderer: { publishDate: '2026-11-18' } },
    };
  });
  await page.goto(`${rBase}/shorts/KdutPs5V6Kk`);
  await page.evaluate(() => {
    const v = document.getElementById('short-video');
    let cur = 10; let paused = false;
    Object.defineProperty(v, 'duration', { configurable: true, get: () => 34 });
    Object.defineProperty(v, 'currentTime', { configurable: true, get: () => cur, set: (x) => { cur = Math.max(0, Math.min(34, Number(x) || 0)); } });
    Object.defineProperty(v, 'paused', { configurable: true, get: () => paused });
    v.pause = () => { paused = true; v.dispatchEvent(new Event('pause')); };
    v.play = () => { paused = false; v.dispatchEvent(new Event('play')); return Promise.resolve(); };
  });
  await page.addScriptTag({ content: COLLECTION });
  await page.waitForTimeout(200);

  const rState = await page.evaluate(() => {
    const inner = document.getElementById('shorts-inner-container');
    const meta = document.querySelector('#reel-0 .ytReelMetapanelViewModelHost');
    const nativeCtrl = document.querySelector('#reel-0 desktop-shorts-player-controls');
    const wbPlay = document.querySelector('[data-ytc-shorts-wb-play]');
    const svg1 = wbPlay.querySelector('svg');
    document.getElementById('short-video').dispatchEvent(new Event('timeupdate'));
    const svg2 = wbPlay.querySelector('svg');
    return {
      flexDir: getComputedStyle(inner).flexDirection,
      noCard: !document.querySelector('[data-ytc-shorts-desc-card], .ytc-shorts-desc-card'),
      descVis: document.querySelector('ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-structured-description"]').getAttribute('visibility'),
      timeFont: getComputedStyle(document.querySelector('[data-ytc-shorts-watch-bar] .ytc-shorts-time')).fontFamily,
      timeSize: getComputedStyle(document.querySelector('[data-ytc-shorts-watch-bar] .ytc-shorts-time')).fontSize,
      speedSize: getComputedStyle(document.querySelector('[data-ytc-shorts-watch-bar] .ytc-shorts-speed-btn')).fontSize,
      metaOffset: getComputedStyle(meta).marginBottom,
      nativeHidden: getComputedStyle(nativeCtrl).display === 'none',
      svgCached: svg1 && svg1 === svg2,
      upDisabled: document.querySelector('[data-ytc-shorts-nav-beside] button[aria-label="Previous Short"]')?.disabled,
    };
  });
  check('Video + Description keeps #shorts-inner-container vertical and opens YouTube\'s description panel with no card of its own',
    rState.flexDir === 'column' && rState.noCard && rState.descVis === 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED');
  check('Watch-like bar shows time in Roboto (not a code font) and time and speed at 13px',
    /Roboto/.test(rState.timeFont) && !/mono/i.test(rState.timeFont) && rState.timeSize === '13px' && rState.speedSize === '13px');
  check('Watch-like bar shifts .ytReelMetapanelViewModelHost, hides native scrubber, and caches play SVG',
    rState.metaOffset === '58px' && rState.nativeHidden && rState.svgCached);
  check('shortsNavBesideVideo syncs disabled boundary state from #navigation-button-up', rState.upDisabled === true);

  // Delayed #actions hydration re-attaches Watch button inside #actions
  await page.evaluate(() => {
    const ov = document.getElementById('overlay-0');
    const p = ov.parentElement;
    const cl = ov.cloneNode(true);
    ov.remove();
    document.dispatchEvent(new CustomEvent('ytc-change'));
    setTimeout(() => p.append(cl), 120);
  });
  await page.waitForTimeout(300);
  check('delayed #actions hydration attaches Watch button inside #actions with no fallback left behind',
    (await page.locator('#reel-0 #actions [data-ytc-shorts-watch-btn]').count()) === 1 &&
    (await page.locator('.ytc-shorts-watch-fallback').count()) === 0);

  // Floating pill top offset (64px) + Below video progress bar non-clipped + pointer-drag scrub
  await page.evaluate(() => {
    window.__store['ytc.shortsControlsStyle'] = 'floating';
    window.__store['ytc.shortsProgressPos'] = 'below';
    document.dispatchEvent(new CustomEvent('ytc-change'));
  });
  await page.waitForTimeout(80);
  const floatState = await page.evaluate(() => {
    const p = document.querySelector('[data-ytc-shorts-progress]').getBoundingClientRect();
    const h = document.querySelector('#reel-0 #player-container').getBoundingClientRect();
    return {
      pillTop: getComputedStyle(document.querySelector('[data-ytc-shorts-pill]')).top,
      belowNotClipped: p.bottom <= h.bottom + 1 && p.top >= h.top,
    };
  });
  check('Floating pill clears top native controls (64px) and Below-video bar is not clipped',
    floatState.pillTop === '64px' && floatState.belowNotClipped);

  const sBox = await page.locator('[data-ytc-shorts-progress]').boundingBox();
  await page.mouse.move(sBox.x + sBox.width * 0.2, sBox.y + sBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(sBox.x + sBox.width * 0.75, sBox.y + sBox.height / 2);
  await page.mouse.up();
  await page.waitForTimeout(40);
  const draggedT = await page.evaluate(() => document.getElementById('short-video').currentTime);
  check('makeScrubber supports pointer drag scrubbing', draggedT > 23 && draggedT < 28);

  // Stop-at-end resists YT JS loop restart & loop attribute mutation without overwriting ytc.shortsLoop
  const stopState = await page.evaluate(() => {
    window.__store['ytc.shortsLoop'] = false;
    window.__store['ytc.shortsAutoAdvance'] = false;
    document.dispatchEvent(new CustomEvent('ytc-change'));
    const v = document.getElementById('short-video');
    v.setAttribute('loop', '');
    v.dispatchEvent(new Event('ended'));
    v.currentTime = 0.1;
    v.play();
    return { savedLoop: window.__store['ytc.shortsLoop'], paused: v.paused, loopProp: v.loop };
  });
  check('Stop-at-end blocks YT JS loop restart and preserves ytc.shortsLoop=false',
    stopState.savedLoop === false && stopState.paused === true && stopState.loopProp === false);

  // Description panel expanded does NOT false-pause Auto-Advance
  const descAdv = await page.evaluate(() => {
    window.__store['ytc.shortsLayout'] = 'description';
    window.__store['ytc.shortsLoop'] = false;
    window.__store['ytc.shortsAutoAdvance'] = true;
    window.__store['ytc.shortsAutoAdvanceDelay'] = 0;
    window.__store['ytc.shortsPauseAdvanceComments'] = true;
    document.dispatchEvent(new CustomEvent('ytc-change'));
    let clicks = 0;
    document.getElementById('nav-down').addEventListener('click', () => { clicks++; }, { once: true });
    document.getElementById('short-video').dispatchEvent(new Event('ended'));
    return clicks;
  });
  check('isCommentsOpen ignores expanded Description panel so Auto-Advance still triggers', descAdv === 1);

  await ctx.close();
  rServer.close();
}

// 8. Live-bug regressions: the Info button opens and closes YouTube's own description panel (through the title and its Close button) and follows the panels,
//    modern reel-action-bar-view-model comment label replacement, notification prefix strip + microformat viewCount,
//    and nav-beside safe flex-end non-clipping CSS
{
  const MODERN_HTML = `<!doctype html>
<html dark><head><title>(3914) Gothamchess makes coach go crazy - YouTube</title><style>
body{margin:0;background:#0f0f0f;color:#fff}
ytd-shorts{display:flex;justify-content:center;align-items:flex-start;width:100%;padding:16px 24px;gap:20px;box-sizing:border-box}
#player-container{position:relative;width:360px;height:640px;overflow:hidden}
#shorts-player{position:relative;width:100%;height:100%}
video{width:100%;height:100%}
reel-action-bar-view-model{display:flex;flex-direction:column;gap:8px;width:56px}
</style></head><body>
<ytd-shorts>
  <div id="shorts-inner-container">
    <ytd-reel-video-renderer id="reel-0" is-active>
      <div id="player-container">
        <div id="shorts-player" class="html5-video-player"><video id="short-video"></video></div>
      </div>
      <reel-action-bar-view-model>
        <yt-shorts-video-title-view-model id="short-title"><h2>Gothamchess makes coach go crazy</h2></yt-shorts-video-title-view-model>
        <like-button-view-model><div class="ytSpecButtonShapeWithLabelLabel"><span role="text">111K</span></div></like-button-view-model>
        <button-view-model>
          <label class="ytSpecButtonShapeWithLabel">
            <button id="modern-comm-btn" type="button" aria-label="View 229 comments">C</button>
            <div class="ytSpecButtonShapeWithLabelLabel"><span id="modern-comm-count" role="text">229</span></div>
          </label>
        </button-view-model>
      </reel-action-bar-view-model>
    </ytd-reel-video-renderer>
  </div>
  <ytd-engagement-panel-section-list-renderer id="comm-panel" target-id="engagement-panel-comments-section" visibility="ENGAGEMENT_PANEL_VISIBILITY_HIDDEN">
    <div id="visibility-button"><button id="close-comm" type="button">X</button></div>
  </ytd-engagement-panel-section-list-renderer>
  <ytd-engagement-panel-section-list-renderer id="desc-panel" target-id="engagement-panel-structured-description" visibility="ENGAGEMENT_PANEL_VISIBILITY_HIDDEN">
    <yt-video-title-header-view-model><button-view-model><button id="close-desc" type="button" aria-label="Close">X</button></button-view-model></yt-video-title-header-view-model>
  </ytd-engagement-panel-section-list-renderer>
</ytd-shorts>
<div id="navigation-button-up"><button id="nav-up" aria-label="Previous video">Up</button></div>
<div id="navigation-button-down"><button id="nav-down" aria-label="Next video">Dn</button></div>
</body></html>`;

  const mServer = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(MODERN_HTML);
  });
  await new Promise((r) => mServer.listen(0, r));
  const mBase = `http://127.0.0.1:${mServer.address().port}`;

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(`modern fixture no page error (${e.message})`, false));
  await page.addInitScript(() => {
    window.__store = {
      'ytc.shortsOn': true,
      'ytc.shortsLayout': 'description',
      'ytc.shortsDescBtn': true,
      'ytc.shortsCommentLabel': true,
      'ytc.shortsNavBesideVideo': true,
      'ytc.shortsWatchBtn': true,
    };
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = v; };
    window.GM_deleteValue = (k) => { delete window.__store[k]; };
    window.GM_listValues = () => Object.keys(window.__store);
    window.GM_registerMenuCommand = () => 1;
    window.GM_unregisterMenuCommand = () => {};
    window.GM_setClipboard = () => {};
    window.GM_info = { script: { version: '7.2' } };
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
    window.ytInitialPlayerResponse = {
      videoDetails: { videoId: 'cIKk57dfHgw', author: '@Max_Motivationz', shortDescription: '#chess #gothamchess' },
      microformat: { playerMicroformatRenderer: { viewCount: '1420000', publishDate: '2026-11-02T00:00:00Z' } },
    };
  });
  await page.goto(`${mBase}/shorts/cIKk57dfHgw`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => {
    // Behaves like YouTube: the title opens the description panel, each panel's Close button hides it
    window.__titleClicks = 0;
    window.__descCloses = 0;
    const set = (id, open) => document.getElementById(id).setAttribute('visibility', open ? 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED' : 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
    document.getElementById('close-comm').addEventListener('click', () => set('comm-panel', false));
    document.getElementById('short-title').addEventListener('click', () => { window.__titleClicks++; set('desc-panel', true); });
    document.getElementById('close-desc').addEventListener('click', () => { window.__descCloses++; set('desc-panel', false); });
  });
  await page.addScriptTag({ content: COLLECTION });
  await page.waitForTimeout(160);

  const state = () => page.evaluate(() => ({
    desc: document.getElementById('desc-panel').getAttribute('visibility').replace('ENGAGEMENT_PANEL_VISIBILITY_', ''),
    comm: document.getElementById('comm-panel').getAttribute('visibility').replace('ENGAGEMENT_PANEL_VISIBILITY_', ''),
    pressed: document.querySelector('[data-ytc-shorts-desc-btn] button')?.getAttribute('aria-pressed'),
    titleClicks: window.__titleClicks,
    descCloses: window.__descCloses,
    cards: document.querySelectorAll('[data-ytc-shorts-desc-card], .ytc-shorts-desc-card').length,
  }));
  const initial = await page.evaluate(() => ({
    commText: document.getElementById('modern-comm-count')?.textContent,
    hasSafeFlex: (document.getElementById('ytc-shorts-style')?.textContent || '').includes('safe flex-end'),
  }));
  let st = await state();
  check('Video + Description opens YouTube\'s description panel by clicking the Short\'s title, with no card of its own',
    st.desc === 'EXPANDED' && st.titleClicks === 1 && st.cards === 0 && st.pressed === 'true');
  check('Replace comment count with "Comment" works on modern reel-action-bar-view-model', initial.commText === 'Comment');
  check('shortsNavBesideVideo CSS uses safe flex-end to prevent top clipping', initial.hasSafeFlex);
  // The scrolling button column gives labels 6px more room each side, so "Comment" is not cut to "Commen"
  const navRoom = await page.evaluate(() => {
    const bar = document.querySelector('reel-action-bar-view-model');
    const cs = getComputedStyle(bar);
    const info = document.querySelector('[data-ytc-shorts-desc-btn] button');
    return { pad: cs.paddingLeft + '/' + cs.paddingRight, margin: cs.marginLeft + '/' + cs.marginRight, infoName: info?.getAttribute('aria-label'), infoTip: info?.title };
  });
  check('Navigation beside video gives the button column 6px each side without moving the buttons', navRoom.pad === '6px/6px' && navRoom.margin === '-6px/-6px');
  check('Info button is read as Info, with the tooltip Show description', navRoom.infoName === 'Info' && navRoom.infoTip === 'Show description');

  // Opening YouTube's Comments panel unpresses Info
  await page.evaluate(() => document.getElementById('comm-panel').setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED'));
  await page.waitForTimeout(80);
  st = await state();
  check('Opening the Comments panel sets the Info button aria-pressed=false', st.pressed === 'false');

  // Info while Comments is open closes Comments and opens the description through the title
  await page.locator('[data-ytc-shorts-desc-btn] button').click();
  await page.waitForTimeout(80);
  st = await state();
  check('Clicking Info closes the Comments panel and opens YouTube\'s description panel',
    st.comm === 'HIDDEN' && st.desc === 'EXPANDED' && st.pressed === 'true' && st.cards === 0);

  // Info again closes the panel through YouTube's own Close button
  await page.locator('[data-ytc-shorts-desc-btn] button').click();
  await page.waitForTimeout(80);
  st = await state();
  check('Clicking Info again closes the description panel with its own Close button',
    st.desc === 'HIDDEN' && st.descCloses === 1 && st.pressed === 'false');

  // YouTube's own controls: the title opens it, its X closes it, and Info follows both
  await page.locator('#short-title').click();
  await page.waitForTimeout(80);
  st = await state();
  check('Opening the description from the title presses Info', st.desc === 'EXPANDED' && st.pressed === 'true');
  // Light theme: the pressed Info must still look pressed, not lose to the light-theme button rule
  await page.evaluate(() => { document.documentElement.removeAttribute('dark'); document.querySelector('[data-ytc-shorts-desc-btn] button').blur(); });
  await page.waitForTimeout(250);
  const lightPressed = await page.evaluate(() => getComputedStyle(document.querySelector('[data-ytc-shorts-desc-btn] button')).color);
  await page.evaluate(() => document.documentElement.setAttribute('dark', ''));
  check('Pressed Info shows blue in the light theme', lightPressed === 'rgb(6, 95, 212)');
  await page.locator('#close-desc').click();
  await page.waitForTimeout(80);
  st = await state();
  check('Closing the description with YouTube\'s X unpresses Info', st.desc === 'HIDDEN' && st.pressed === 'false');

  // Disabling shortsCommentLabel restores original count on modern DOM
  await page.evaluate(() => {
    window.__store['ytc.shortsCommentLabel'] = false;
    document.dispatchEvent(new CustomEvent('ytc-change'));
  });
  await page.waitForTimeout(80);
  check('Disabling shortsCommentLabel restores original comment count on modern DOM',
    await page.evaluate(() => document.getElementById('modern-comm-count')?.textContent === '229'));

  await ctx.close();

  // Slow load: YouTube ignores the first title click and puts the panel back; the layout tries once more
  {
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const p2 = await ctx2.newPage();
    p2.on('pageerror', (e) => check(`slow-load fixture no page error (${e.message})`, false));
    await p2.addInitScript(() => {
      window.__store = { 'ytc.shortsOn': true, 'ytc.shortsLayout': 'description', 'ytc.shortsDescBtn': true };
      window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
      window.GM_setValue = (k, v) => { window.__store[k] = v; };
      window.GM_deleteValue = (k) => { delete window.__store[k]; };
      window.GM_listValues = () => Object.keys(window.__store);
      window.GM_registerMenuCommand = () => 1;
      window.GM_unregisterMenuCommand = () => {};
      window.GM_info = { script: { version: '7.2' } };
      window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
    });
    await p2.goto(`${mBase}/shorts/cIKk57dfHgw`, { waitUntil: 'domcontentloaded' });
    await p2.evaluate(() => {
      window.__titleClicks = 0;
      const panel = document.getElementById('desc-panel');
      document.getElementById('short-title').addEventListener('click', () => {
        window.__titleClicks++;
        if (window.__titleClicks === 1) setTimeout(() => panel.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN'), 50);
        else panel.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED');
      });
    });
    await p2.addScriptTag({ content: COLLECTION });
    await p2.waitForTimeout(2000);
    const slow = await p2.evaluate(() => ({
      clicks: window.__titleClicks,
      vis: document.getElementById('desc-panel').getAttribute('visibility'),
      pressed: document.querySelector('[data-ytc-shorts-desc-btn] button')?.getAttribute('aria-pressed'),
    }));
    check('Video + Description retries the title once when YouTube is not ready yet',
      slow.clicks === 2 && slow.vis === 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED' && slow.pressed === 'true');
    await ctx2.close();
  }
  mServer.close();
}

// 9. Live bug: after a watch page, ytd-watch-flexy keeps its own (hidden) comments and description panels in the page.
//    Comment and Info must keep working on the Short's panels and never touch the watch page's ones
{
  const PANEL = (id, target, close) => `<ytd-engagement-panel-section-list-renderer id="${id}" target-id="${target}" visibility="ENGAGEMENT_PANEL_VISIBILITY_HIDDEN">${close}</ytd-engagement-panel-section-list-renderer>`;
  const HTML = `<!doctype html>
<html dark><head><style>
body{margin:0;background:#0f0f0f;color:#fff}
ytd-watch-flexy[hidden]{display:none}
ytd-shorts{display:flex;gap:20px}
#player-container{position:relative;width:360px;height:640px}
#shorts-player{position:relative;width:100%;height:100%}
video{width:100%;height:100%}
reel-action-bar-view-model{display:flex;flex-direction:column;gap:8px;width:56px}
ytd-engagement-panel-section-list-renderer{display:block;width:480px}
ytd-engagement-panel-section-list-renderer[visibility="ENGAGEMENT_PANEL_VISIBILITY_HIDDEN"]{display:none}
</style></head><body>
<ytd-watch-flexy hidden>
  ${PANEL('w-comm', 'engagement-panel-comments-section', '<div id="visibility-button"><button type="button">X</button></div>')}
  ${PANEL('w-desc', 'engagement-panel-structured-description', '<yt-video-title-header-view-model><button-view-model><button type="button">X</button></button-view-model></yt-video-title-header-view-model>')}
</ytd-watch-flexy>
<ytd-shorts>
  <ytd-reel-video-renderer id="reel-0" is-active>
    <div id="player-container"><div id="shorts-player" class="html5-video-player"><video id="short-video"></video></div></div>
    <reel-action-bar-view-model>
      <yt-shorts-video-title-view-model id="s-title"><h2>A Short</h2></yt-shorts-video-title-view-model>
      <button-view-model><label><button id="s-comm-btn" type="button" aria-label="View 12 comments">C</button></label></button-view-model>
    </reel-action-bar-view-model>
  </ytd-reel-video-renderer>
  ${PANEL('s-comm', 'engagement-panel-comments-section', '<div id="visibility-button"><button id="s-close-comm" type="button">X</button></div>')}
  ${PANEL('s-desc', 'engagement-panel-structured-description', '<yt-video-title-header-view-model><button-view-model><button id="s-close-desc" type="button">X</button></button-view-model></yt-video-title-header-view-model>')}
</ytd-shorts>
</body></html>`;
  const wServer = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(HTML);
  });
  await new Promise((r) => wServer.listen(0, r));
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(`watch-panels fixture no page error (${e.message})`, false));
  await page.addInitScript(() => {
    window.__store = { 'ytc.shortsOn': true, 'ytc.shortsLayout': 'video', 'ytc.shortsDescBtn': true };
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = v; };
    window.GM_deleteValue = (k) => { delete window.__store[k]; };
    window.GM_listValues = () => Object.keys(window.__store);
    window.GM_registerMenuCommand = () => 1;
    window.GM_unregisterMenuCommand = () => {};
    window.GM_info = { script: { version: '8.2' } };
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
  });
  await page.goto(`http://127.0.0.1:${wServer.address().port}/shorts/abcdefghijk`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => {
    // Behaves like YouTube on the Short: one side panel at a time, each panel's X hides it
    const set = (id, open) => document.getElementById(id).setAttribute('visibility', open ? 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED' : 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
    document.getElementById('s-comm-btn').addEventListener('click', () => { set('s-desc', false); set('s-comm', true); });
    document.getElementById('s-title').addEventListener('click', () => { set('s-comm', false); set('s-desc', true); });
    document.getElementById('s-close-comm').addEventListener('click', () => set('s-comm', false));
    document.getElementById('s-close-desc').addEventListener('click', () => set('s-desc', false));
  });
  await page.addScriptTag({ content: COLLECTION });
  await page.waitForTimeout(200);
  const vis = (id) => page.evaluate((i) => document.getElementById(i).getAttribute('visibility').replace('ENGAGEMENT_PANEL_VISIBILITY_', ''), id);
  const watchUntouched = () => page.evaluate(() => ['w-comm', 'w-desc'].every((id) => {
    const el = document.getElementById(id);
    return el.getAttribute('visibility') === 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN' && !el.hasAttribute('data-open');
  }));
  let ok = true;
  const trail = [];
  for (let round = 1; round <= 5; round++) {
    await page.click('#s-comm-btn');
    await page.waitForTimeout(80);
    const afterComm = [await vis('s-comm'), await vis('s-desc')];
    await page.locator('[data-ytc-shorts-desc-btn] button').click();
    await page.waitForTimeout(80);
    const afterInfo = [await vis('s-comm'), await vis('s-desc')];
    trail.push(`${round}: comm=${afterComm} info=${afterInfo}`);
    if (afterComm.join() !== 'EXPANDED,HIDDEN' || afterInfo.join() !== 'HIDDEN,EXPANDED') ok = false;
  }
  check(`after a watch page, Comment and Info keep switching the Short's panels for 5 rounds (${trail.join(' | ')})`, ok);
  check('the watch page\'s hidden panels are never touched', await watchUntouched());
  check('Info reads pressed while the Short\'s description is open', (await page.locator('[data-ytc-shorts-desc-btn] button').getAttribute('aria-pressed')) === 'true');
  await page.locator('[data-ytc-shorts-desc-btn] button').click();
  await page.waitForTimeout(80);
  check('a second Info click closes the Short\'s description', (await vis('s-desc')) === 'HIDDEN');
  await ctx.close();
  wServer.close();
}

// 10. YouTube sizes the Shorts description panel as if it had the comments header, leaving an empty strip
//     at the bottom of its frame; the panel fills the frame while the module runs, and is left alone when it is off
{
  const HTML = `<!doctype html>
<html dark><head><style>
body{margin:0;background:#0f0f0f}
#player-container{position:relative;width:360px;height:640px}
#shorts-player{position:relative;width:100%;height:100%}
video{width:100%;height:100%}
#anchored-panel{height:665px;border:1px solid #333}
ytd-engagement-panel-section-list-renderer{display:flex;flex-direction:column;height:608px}
#content{flex:1 1 auto;background:#212121}
</style></head><body>
<ytd-shorts>
  <ytd-reel-video-renderer is-active>
    <div id="player-container"><div id="shorts-player" class="html5-video-player"><video></video></div></div>
    <reel-action-bar-view-model></reel-action-bar-view-model>
  </ytd-reel-video-renderer>
  <div id="anchored-panel">
    <ytd-engagement-panel-section-list-renderer id="s-desc" target-id="engagement-panel-structured-description" visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED"><div id="content"></div></ytd-engagement-panel-section-list-renderer>
    <ytd-engagement-panel-section-list-renderer id="s-comm" target-id="engagement-panel-comments-section" visibility="ENGAGEMENT_PANEL_VISIBILITY_HIDDEN"><div id="content"></div></ytd-engagement-panel-section-list-renderer>
  </div>
</ytd-shorts>
</body></html>`;
  const fServer = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(HTML);
  });
  await new Promise((r) => fServer.listen(0, r));
  for (const on of [true, false]) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 760 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => check(`fill fixture no page error (${e.message})`, false));
    await page.addInitScript((shortsOn) => {
      window.__store = { 'ytc.shortsOn': shortsOn };
      window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
      window.GM_setValue = (k, v) => { window.__store[k] = v; };
      window.GM_deleteValue = (k) => { delete window.__store[k]; };
      window.GM_listValues = () => Object.keys(window.__store);
      window.GM_registerMenuCommand = () => 1;
      window.GM_unregisterMenuCommand = () => {};
      window.GM_info = { script: { version: '8.3' } };
      window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
    }, on);
    await page.goto(`http://127.0.0.1:${fServer.address().port}/shorts/abcdefghijk`, { waitUntil: 'domcontentloaded' });
    await page.addScriptTag({ content: COLLECTION });
    await page.waitForTimeout(200);
    const h = await page.evaluate(() => Math.round(document.getElementById('s-desc').getBoundingClientRect().height));
    if (on) check(`the Shorts description panel fills its frame (${h}px of 665px)`, h === 665);
    else check(`with the module off the description panel keeps YouTube's height (${h}px)`, h === 608);
    await ctx.close();
  }
  fServer.close();
}

// 11. Short-to-Short navigation preserves the active panel (Description or closed) when YouTube flips to Comments
{
  const NAV_HTML = `<!doctype html>
<html dark><body>
<ytd-shorts>
  <ytd-reel-video-renderer id="reel-a" is-active>
    <div id="player-container"><div id="shorts-player" class="html5-video-player"><video id="vid-a"></video></div></div>
    <yt-shorts-video-title-view-model id="title-a">Short A</yt-shorts-video-title-view-model>
    <reel-action-bar-view-model>
      <button-view-model><button id="comm-btn-a" aria-label="View 10 comments">10</button></button-view-model>
    </reel-action-bar-view-model>
  </ytd-reel-video-renderer>
  <ytd-reel-video-renderer id="reel-b">
    <div id="player-container"><div id="shorts-player-b" class="html5-video-player"><video id="vid-b"></video></div></div>
    <yt-shorts-video-title-view-model id="title-b">Short B</yt-shorts-video-title-view-model>
    <reel-action-bar-view-model>
      <button-view-model><button id="comm-btn-b" aria-label="View 20 comments">20</button></button-view-model>
    </reel-action-bar-view-model>
  </ytd-reel-video-renderer>
  <div id="anchored-panel">
    <ytd-engagement-panel-section-list-renderer id="s-comm" target-id="engagement-panel-comments-section" visibility="ENGAGEMENT_PANEL_VISIBILITY_HIDDEN">
      <div id="visibility-button"><button id="close-comm">x</button></div>
    </ytd-engagement-panel-section-list-renderer>
    <ytd-engagement-panel-section-list-renderer id="s-desc" target-id="engagement-panel-structured-description" visibility="ENGAGEMENT_PANEL_VISIBILITY_HIDDEN">
      <yt-video-title-header-view-model><button-view-model><button id="close-desc">x</button></button-view-model></yt-video-title-header-view-model>
    </ytd-engagement-panel-section-list-renderer>
  </div>
</ytd-shorts>
</body></html>`;
  const nServer = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(NAV_HTML);
  });
  await new Promise((r) => nServer.listen(0, r));
  for (const layout of ['off', 'video', 'description']) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 760 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => check(`nav preserve (${layout}) no page error (${e.message})`, false));
    await page.addInitScript((ly) => {
      window.__store = { 'ytc.shortsOn': true, 'ytc.shortsLayout': ly, 'ytc.shortsDescBtn': true };
      window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
      window.GM_setValue = (k, v) => { window.__store[k] = v; };
      window.GM_deleteValue = (k) => { delete window.__store[k]; };
      window.GM_listValues = () => Object.keys(window.__store);
      window.GM_registerMenuCommand = () => 1;
      window.GM_unregisterMenuCommand = () => {};
      window.GM_info = { script: { version: '8.8' } };
      window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
    }, layout);
    await page.goto(`http://127.0.0.1:${nServer.address().port}/shorts/shortA12345`, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => {
      const set = (id, open) => document.getElementById(id).setAttribute('visibility', open ? 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED' : 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
      for (const id of ['comm-btn-a', 'comm-btn-b']) document.getElementById(id).addEventListener('click', () => { set('s-desc', false); set('s-comm', true); });
      for (const id of ['title-a', 'title-b']) document.getElementById(id).addEventListener('click', () => { set('s-comm', false); set('s-desc', true); });
      document.getElementById('close-comm').addEventListener('click', () => set('s-comm', false));
      document.getElementById('close-desc').addEventListener('click', () => set('s-desc', false));
    });
    await page.addScriptTag({ content: COLLECTION });
    await page.waitForTimeout(200);
    if (layout !== 'description') {
      await page.locator('[data-ytc-shorts-desc-btn] button').click();
      await page.waitForTimeout(80);
    }
    // Simulate Short A -> Short B where YouTube flips Description to Comments
    await page.evaluate(() => {
      document.dispatchEvent(new Event('yt-navigate-start'));
      history.pushState({}, '', '/shorts/shortB67890');
      document.getElementById('reel-a').removeAttribute('is-active');
      document.getElementById('reel-b').setAttribute('is-active', '');
      document.getElementById('s-desc').setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
      document.getElementById('s-comm').setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED');
      document.dispatchEvent(new Event('yt-navigate-finish'));
    });
    await page.waitForTimeout(350);
    const afterNav = await page.evaluate(() => ({
      comm: document.getElementById('s-comm').getAttribute('visibility'),
      desc: document.getElementById('s-desc').getAttribute('visibility'),
      pressed: document.querySelector('[data-ytc-shorts-desc-btn] button')?.getAttribute('aria-pressed'),
    }));
    check(`next Short preserves Description panel when shortsLayout=${layout}`,
      afterNav.comm === 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN' &&
      afterNav.desc === 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED' &&
      afterNav.pressed === 'true');

    // Explicit click on Comments right after navigation cancels preservation
    if (layout === 'off') {
      await page.click('#comm-btn-b');
      await page.waitForTimeout(250);
      const afterManual = await page.evaluate(() => ({
        comm: document.getElementById('s-comm').getAttribute('visibility'),
        desc: document.getElementById('s-desc').getAttribute('visibility'),
        pressed: document.querySelector('[data-ytc-shorts-desc-btn] button')?.getAttribute('aria-pressed'),
      }));
      check('explicit Comments click after next Short overrides preservation',
        afterManual.comm === 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED' &&
        afterManual.desc === 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN' &&
        afterManual.pressed === 'false');
    }
    await ctx.close();
  }
  nServer.close();
}

// 12. Delayed Shorts engagement panel mount (after script init) still auto-opens Video + Description and Video + Comments
{
  const LATE_HTML = `<!doctype html>
<html dark><body>
<ytd-shorts>
  <ytd-reel-video-renderer id="reel-late" is-active>
    <div id="player-container"><div id="shorts-player" class="html5-video-player"><video></video></div></div>
    <yt-shorts-video-title-view-model id="late-title">Late Short</yt-shorts-video-title-view-model>
    <reel-action-bar-view-model>
      <button-view-model><button id="late-comm-btn" aria-label="View 5 comments">5</button></button-view-model>
    </reel-action-bar-view-model>
  </ytd-reel-video-renderer>
  <div id="anchored-panel"></div>
</ytd-shorts>
</body></html>`;
  const lServer = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(LATE_HTML);
  });
  await new Promise((r) => lServer.listen(0, r));
  for (const [layout, targetId] of [
    ['description', 'engagement-panel-structured-description'],
    ['comments', 'engagement-panel-comments-section'],
  ]) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 760 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => check(`late mount (${layout}) no page error (${e.message})`, false));
    await page.addInitScript((ly) => {
      window.__store = { 'ytc.shortsOn': true, 'ytc.shortsLayout': ly, 'ytc.shortsDescBtn': true };
      window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
      window.GM_setValue = (k, v) => { window.__store[k] = v; };
      window.GM_deleteValue = (k) => { delete window.__store[k]; };
      window.GM_listValues = () => Object.keys(window.__store);
      window.GM_registerMenuCommand = () => 1;
      window.GM_unregisterMenuCommand = () => {};
      window.GM_info = { script: { version: '8.9' } };
      window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
    }, layout);
    await page.goto(`http://127.0.0.1:${lServer.address().port}/shorts/lateShort123`, { waitUntil: 'domcontentloaded' });
    await page.addScriptTag({ content: COLLECTION });
    await page.waitForTimeout(250);
    // Mount the engagement panel well after initial script startup (like slow YouTube hydration)
    await page.evaluate((tid) => {
      const panel = document.createElement('ytd-engagement-panel-section-list-renderer');
      panel.id = 'late-panel';
      panel.setAttribute('target-id', tid);
      panel.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
      document.getElementById('anchored-panel').append(panel);
    }, targetId);
    await page.waitForTimeout(200);
    const st = await page.evaluate(() => ({
      vis: document.getElementById('late-panel')?.getAttribute('visibility'),
      pressed: document.querySelector('[data-ytc-shorts-desc-btn] button')?.getAttribute('aria-pressed'),
    }));
    check(`late-mounted ${layout} panel still auto-opens when shortsLayout=${layout}`,
      st.vis === 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED' &&
      (layout !== 'description' || st.pressed === 'true'));
    await ctx.close();
  }
  lServer.close();
}

// 13. Replace comment count with "Comment" persists across Short switches, late action-bar hydration,
//     async count overwrites, inner span replacement, and late aria-label binding
{
  const COMM_SWITCH_HTML = `<!doctype html>
<html dark><body>
<ytd-shorts>
  <ytd-reel-video-renderer id="reel-1" is-active>
    <div id="player-container"><div id="shorts-player" class="html5-video-player"><video id="vid-1"></video></div></div>
    <reel-action-bar-view-model id="actions-1">
      <button-view-model>
        <label class="ytSpecButtonShapeWithLabel">
          <button type="button" aria-label="View 120 comments">C</button>
          <div class="ytSpecButtonShapeWithLabelLabel"><span id="count-1" role="text">120</span></div>
        </label>
      </button-view-model>
    </reel-action-bar-view-model>
  </ytd-reel-video-renderer>
  <ytd-reel-video-renderer id="reel-2">
    <div id="player-container"><div id="shorts-player-2" class="html5-video-player"><video id="vid-2"></video></div></div>
    <reel-action-bar-view-model id="actions-2"></reel-action-bar-view-model>
  </ytd-reel-video-renderer>
  <ytd-reel-video-renderer id="reel-3">
    <div id="player-container"><div id="shorts-player-3" class="html5-video-player"><video id="vid-3"></video></div></div>
    <reel-action-bar-view-model id="actions-3">
      <button-view-model>
        <label class="ytSpecButtonShapeWithLabel">
          <button id="btn-3" type="button">C</button>
          <div class="ytSpecButtonShapeWithLabelLabel"><span id="count-3" role="text">88</span></div>
        </label>
      </button-view-model>
    </reel-action-bar-view-model>
  </ytd-reel-video-renderer>
</ytd-shorts>
</body></html>`;
  const cServer = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(COMM_SWITCH_HTML);
  });
  await new Promise((r) => cServer.listen(0, r));
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 760 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(`comment label switch no page error (${e.message})`, false));
  await page.addInitScript(() => {
    window.__store = { 'ytc.shortsOn': true, 'ytc.shortsCommentLabel': true };
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = v; };
    window.GM_deleteValue = (k) => { delete window.__store[k]; };
    window.GM_listValues = () => Object.keys(window.__store);
    window.GM_registerMenuCommand = () => 1;
    window.GM_unregisterMenuCommand = () => {};
    window.GM_info = { script: { version: '8.17' } };
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
  });
  await page.goto(`http://127.0.0.1:${cServer.address().port}/shorts/commShort001`, { waitUntil: 'domcontentloaded' });
  await page.addScriptTag({ content: COLLECTION });
  await page.waitForTimeout(160);

  check('initial Short replaces comment count with "Comment"',
    await page.evaluate(() => document.getElementById('count-1')?.textContent === 'Comment'));

  // Switch to Short 2 whose action bar is empty at switch time; verify Short 1 is restored (not hijacked)
  await page.evaluate(() => {
    history.pushState({}, '', '/shorts/commShort002');
    document.getElementById('reel-1').removeAttribute('is-active');
    document.getElementById('reel-2').setAttribute('is-active', '');
    document.dispatchEvent(new Event('yt-navigate-finish'));
  });
  await page.waitForTimeout(320);
  check('switching to Short 2 restores Short 1 count and does not cross-target Short 1',
    await page.evaluate(() => document.getElementById('count-1')?.textContent === '120'));

  // Hydrate Short 2's comment button after transitionSyncTimer has already fired
  await page.evaluate(() => {
    const bar = document.getElementById('actions-2');
    const bvm = document.createElement('button-view-model');
    const lbl = document.createElement('label');
    lbl.className = 'ytSpecButtonShapeWithLabel';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('aria-label', 'View 450 comments');
    btn.textContent = 'C';
    const wrap = document.createElement('div');
    wrap.className = 'ytSpecButtonShapeWithLabelLabel';
    const sp = document.createElement('span');
    sp.id = 'count-2';
    sp.setAttribute('role', 'text');
    sp.textContent = '450';
    wrap.append(sp);
    lbl.append(btn, wrap);
    bvm.append(lbl);
    bar.append(bvm);
  });
  await page.waitForTimeout(80);
  check('late-mounted comment button on Short 2 is replaced with "Comment"',
    await page.evaluate(() => document.getElementById('count-2')?.textContent === 'Comment'));

  // Simulate YouTube overwriting the text node asynchronously (characterData mutation)
  await page.evaluate(() => {
    const sp = document.getElementById('count-2');
    sp.firstChild.nodeValue = '1.4K';
  });
  await page.waitForTimeout(80);
  check('async text-node overwrite by YouTube is immediately replaced back with "Comment"',
    await page.evaluate(() => document.getElementById('count-2')?.textContent === 'Comment'));

  // Simulate YouTube replacing the inner span with a fresh count node
  await page.evaluate(() => {
    const old = document.getElementById('count-2');
    const fresh = document.createElement('span');
    fresh.id = 'count-2';
    fresh.setAttribute('role', 'text');
    fresh.textContent = '1.5K';
    old.replaceWith(fresh);
  });
  await page.waitForTimeout(80);
  check('replaced inner span on Short 2 is immediately replaced with "Comment"',
    await page.evaluate(() => document.getElementById('count-2')?.textContent === 'Comment'));

  // Disabling shortsCommentLabel restores the latest real count (1.5K)
  await page.evaluate(() => {
    window.__store['ytc.shortsCommentLabel'] = false;
    document.dispatchEvent(new CustomEvent('ytc-change'));
  });
  await page.waitForTimeout(80);
  check('disabling shortsCommentLabel restores the latest count after async updates',
    await page.evaluate(() => document.getElementById('count-2')?.textContent === '1.5K'));

  // Re-enable and switch to Short 3 whose button receives aria-label asynchronously
  await page.evaluate(() => {
    window.__store['ytc.shortsCommentLabel'] = true;
    document.dispatchEvent(new CustomEvent('ytc-change'));
    history.pushState({}, '', '/shorts/commShort003');
    document.getElementById('reel-2').removeAttribute('is-active');
    document.getElementById('reel-3').setAttribute('is-active', '');
    document.dispatchEvent(new Event('yt-navigate-finish'));
  });
  await page.waitForTimeout(320);
  await page.evaluate(() => {
    document.getElementById('btn-3').setAttribute('aria-label', 'View 88 comments');
  });
  await page.waitForTimeout(80);
  check('late aria-label binding on Short 3 triggers comment label replacement',
    await page.evaluate(() => document.getElementById('count-3')?.textContent === 'Comment'));

  await ctx.close();
  cServer.close();
}

await browser.close();
server.close();
console.log(failures ? `\n${failures} failure(s)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
