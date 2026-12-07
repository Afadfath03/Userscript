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
    hasStyleSel: Boolean(document.getElementById('ytc-sh-style-sel')),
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

// 6. Layout presets: Video + Description card (avatar/how-made), Video + Comments hides #comments-button + restore on off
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
    const card = document.querySelector('[data-ytc-shorts-desc-card]');
    return {
      descCard: Boolean(card),
      isRight: Boolean(card?.classList.contains('is-right')),
      hasAvatar: Boolean(card?.querySelector('img[src*="avatar.jpg"]')),
      hasHowMade: Boolean(card?.textContent?.includes('Altered or synthetic content')),
      watchBar: document.querySelectorAll('[data-ytc-shorts-watch-bar]').length,
      navBeside: document.querySelectorAll('[data-ytc-shorts-nav-beside]').length,
      commentLbl: document.querySelector('[data-comment-count]')?.textContent,
      hideMeta: document.documentElement.classList.contains('ytc-shorts-hide-meta'),
      noAmbient: document.documentElement.classList.contains('ytc-shorts-no-ambient'),
      hideNativeProg: document.documentElement.classList.contains('ytc-shorts-hide-native-progress'),
      hasBreakpointCss: [...document.querySelectorAll('style')].some((s) => s.textContent?.includes('max-width:959px')),
    };
  });
  check('Video + Description renders right-side Description Card with avatar & How-this-was-made, Watch bar, and <960px breakpoint CSS',
    colState.descCard && colState.isRight && colState.hasAvatar && colState.hasHowMade &&
    colState.watchBar === 1 && colState.navBeside === 1 &&
    colState.commentLbl === 'Comment' &&
    colState.hideMeta && colState.noAmbient && colState.hideNativeProg && colState.hasBreakpointCss);

  // Switch to 'comments' layout -> hides native #comments-button when Desc button active
  await page.evaluate(() => {
    window.__store['ytc.shortsLayout'] = 'comments';
    document.dispatchEvent(new CustomEvent('ytc-change'));
  });
  await page.waitForTimeout(80);
  check('Video + Comments layout hides native #comments-button when Desc is active',
    await page.evaluate(() => getComputedStyle(document.getElementById('comments-button')).display === 'none'));

  // Switch back to 'off' -> restores native #comments-button visibility and clears aria-disabled
  await page.evaluate(() => {
    window.__store['ytc.shortsLayout'] = 'off';
    document.dispatchEvent(new CustomEvent('ytc-change'));
  });
  await page.waitForTimeout(80);
  check('switching layout back to off restores #comments-button visibility and interactivity',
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
    const card = document.querySelector('[data-ytc-shorts-desc-card]');
    const pRect = document.querySelector('#reel-0 #player-container').getBoundingClientRect();
    const cRect = card.getBoundingClientRect();
    const meta = document.querySelector('#reel-0 .ytReelMetapanelViewModelHost');
    const nativeCtrl = document.querySelector('#reel-0 desktop-shorts-player-controls');
    const wbPlay = document.querySelector('[data-ytc-shorts-wb-play]');
    const svg1 = wbPlay.querySelector('svg');
    document.getElementById('short-video').dispatchEvent(new Event('timeupdate'));
    const svg2 = wbPlay.querySelector('svg');
    return {
      flexDir: getComputedStyle(inner).flexDirection,
      cardOutsideInner: !inner.contains(card),
      noOverlap: cRect.left >= pRect.right,
      chName: card.querySelector('.ytc-shorts-desc-head')?.textContent?.trim(),
      stats: card.querySelector('.ytc-shorts-desc-stats')?.textContent,
      desc: card.querySelector('.ytc-shorts-desc-text')?.textContent,
      metaOffset: getComputedStyle(meta).marginBottom,
      nativeHidden: getComputedStyle(nativeCtrl).display === 'none',
      svgCached: svg1 && svg1 === svg2,
      upDisabled: document.querySelector('[data-ytc-shorts-nav-beside] button[aria-label="Previous Short"]')?.disabled,
    };
  });
  check('Video + Description keeps #shorts-inner-container vertical and anchors Description Card to the right with zero overlap at 1280px',
    rState.flexDir === 'column' && rState.cardOutsideInner && rState.noOverlap);
  check('Description Card deduplicates channel and reads player response stats/description',
    rState.chName === '@Farfa' && rState.stats.includes('9.7K') && rState.stats.includes('248.5K') && rState.stats.includes('2026-11-18') && rState.desc.includes('Real description'));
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

// 8. Live-bug regressions: Comments opening hides Desc card (no overlap), Desc button toggles card,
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
    document.getElementById('close-comm').addEventListener('click', () => {
      document.getElementById('comm-panel').setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
    });
  });
  await page.addScriptTag({ content: COLLECTION });
  await page.waitForTimeout(160);

  const initial = await page.evaluate(() => {
    const card = document.querySelector('[data-ytc-shorts-desc-card]');
    const title = card?.querySelector('.ytc-shorts-desc-title')?.textContent || '';
    const stats = [...(card?.querySelectorAll('.ytc-shorts-desc-stat-val') || [])].map((el) => el.textContent);
    const commText = document.getElementById('modern-comm-count')?.textContent;
    const descBtnPressed = document.querySelector('[data-ytc-shorts-desc-btn] button')?.getAttribute('aria-pressed');
    const styleTxt = document.getElementById('ytc-shorts-style')?.textContent || '';
    return { hasCard: Boolean(card), title, stats, commText, descBtnPressed, hasSafeFlex: styleTxt.includes('safe flex-end') };
  });
  check('Desc card strips (3914) notification prefix from document.title and reads microformat viewCount',
    initial.hasCard && initial.title === 'Gothamchess makes coach go crazy' && initial.stats[0] === '111K' && initial.stats[1] === '1.4M' && initial.stats[2] === '2026-11-02');
  check('Replace comment count with "Comment" works on modern reel-action-bar-view-model',
    initial.commText === 'Comment' && initial.descBtnPressed === 'true');
  check('shortsNavBesideVideo CSS uses safe flex-end to prevent top clipping', initial.hasSafeFlex);

  // Opening native Comments panel immediately hides Desc card and unpresses Desc button
  await page.evaluate(() => {
    document.getElementById('comm-panel').setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED');
  });
  await page.waitForTimeout(80);
  const whenCommentsOpen = await page.evaluate(() => ({
    cardCount: document.querySelectorAll('[data-ytc-shorts-desc-card]').length,
    descBtnPressed: document.querySelector('[data-ytc-shorts-desc-btn] button')?.getAttribute('aria-pressed'),
  }));
  check('Opening native Comments panel hides Desc card and sets Desc button aria-pressed=false',
    whenCommentsOpen.cardCount === 0 && whenCommentsOpen.descBtnPressed === 'false');

  // Clicking Desc button while Comments is open closes Comments and re-opens Desc card
  await page.locator('[data-ytc-shorts-desc-btn] button').click();
  await page.waitForTimeout(80);
  const afterDescClick = await page.evaluate(() => ({
    commVis: document.getElementById('comm-panel').getAttribute('visibility'),
    cardCount: document.querySelectorAll('[data-ytc-shorts-desc-card]').length,
    descBtnPressed: document.querySelector('[data-ytc-shorts-desc-btn] button')?.getAttribute('aria-pressed'),
  }));
  check('Clicking Desc button closes Comments panel and shows Desc card',
    afterDescClick.commVis === 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN' && afterDescClick.cardCount === 1 && afterDescClick.descBtnPressed === 'true');

  // Clicking Desc button again hides Desc card cleanly
  await page.locator('[data-ytc-shorts-desc-btn] button').click();
  await page.waitForTimeout(80);
  const afterDescToggleOff = await page.evaluate(() => ({
    cardCount: document.querySelectorAll('[data-ytc-shorts-desc-card]').length,
    descBtnPressed: document.querySelector('[data-ytc-shorts-desc-btn] button')?.getAttribute('aria-pressed'),
  }));
  check('Clicking Desc button again hides Desc card cleanly',
    afterDescToggleOff.cardCount === 0 && afterDescToggleOff.descBtnPressed === 'false');

  // Disabling shortsCommentLabel restores original count on modern DOM
  await page.evaluate(() => {
    window.__store['ytc.shortsCommentLabel'] = false;
    document.dispatchEvent(new CustomEvent('ytc-change'));
  });
  await page.waitForTimeout(80);
  check('Disabling shortsCommentLabel restores original comment count on modern DOM',
    await page.evaluate(() => document.getElementById('modern-comm-count')?.textContent === '229'));

  await ctx.close();
  mServer.close();
}

await browser.close();
server.close();
console.log(failures ? `\n${failures} failure(s)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
