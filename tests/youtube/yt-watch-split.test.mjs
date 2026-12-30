import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const SCRIPT = readFileSync(scriptPath('youtube-custom-collection.user.js'), 'utf8');

// A stand-in for YouTube's two-column watch page: same ids, classes and attributes, and the same
// kind of width rules (a capped row, a height-capped video side and player, a fixed sidebar). As on
// YouTube the player takes its shape from the two ratio variables, the page shows through its bars,
// and its control bar is 59px high
const FIXTURE = `<!doctype html><html><head><style>
  * { box-sizing: border-box; }
  html { background: #fff; }
  html[dark] { background: #0f0f0f; }
  body { margin: 0; }
  ytd-watch-flexy {
    display: block;
    --ytd-watch-flexy-width-ratio: 16;
    --ytd-watch-flexy-height-ratio: 9;
    --ytd-watch-flexy-max-player-height: calc(100vh - 116px);
  }
  #columns.ytd-watch-flexy { display: flex; justify-content: center; margin: 0 auto; min-width: 1008px; max-width: 1500px; }
  #primary.ytd-watch-flexy { box-sizing: content-box; flex: 1 1 0; min-width: 640px; max-width: 800px; margin-left: 16px; padding-right: 16px; }
  #secondary.ytd-watch-flexy { box-sizing: content-box; flex: 0 1 auto; width: 402px; min-width: 320px; padding-right: 16px; }
  #player-container-outer.ytd-watch-flexy { min-width: 640px; max-width: 800px; margin: 0 auto; }
  #player-container-inner.ytd-watch-flexy { position: relative; padding-top: calc(var(--ytd-watch-flexy-height-ratio) / var(--ytd-watch-flexy-width-ratio) * 100%); }
  #player-container.ytd-watch-flexy { position: absolute; inset: 0; }
  #movie_player { position: relative; width: 100%; height: 100%; overflow: hidden; }
  #movie_player video { position: absolute; left: 50%; top: 0; width: 640px; height: 360px; transform: translateX(-50%); }
  .ytp-chrome-bottom { position: absolute; left: 0; right: 0; bottom: 0; height: 59px; }
  ytd-watch-flexy:not([is-two-columns_]) #columns.ytd-watch-flexy { flex-direction: column; min-width: 0; }
  ytd-watch-flexy:not([is-two-columns_]) #secondary.ytd-watch-flexy { width: auto; }
</style></head><body>
  <ytd-watch-flexy flexy is-two-columns_>
    <div id="columns" class="style-scope ytd-watch-flexy">
      <div id="primary" class="style-scope ytd-watch-flexy">
        <div id="player" class="style-scope ytd-watch-flexy">
          <div id="player-container-outer" class="style-scope ytd-watch-flexy">
            <div id="player-container-inner" class="style-scope ytd-watch-flexy">
              <div id="player-container" class="style-scope ytd-watch-flexy">
                <div id="movie_player" class="html5-video-player">
                  <video></video>
                  <div class="ytp-chrome-bottom"><div class="ytp-right-controls"><button class="ytp-button ytp-settings-button"></button></div></div>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div id="below">Title and description</div>
      </div>
      <div id="secondary" class="style-scope ytd-watch-flexy">Sidebar</div>
    </div>
  </ytd-watch-flexy>
</body></html>`;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(FIXTURE);
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ headless: true });
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${ok || !detail ? '' : ` (${detail})`}`);
  if (!ok) failures++;
};

async function setup({ width = 1700, height = 900, store = {}, attrs = {}, path = '/watch?v=abc12345678' } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', (e) => check(`no page error (${e.message})`, false));
  await page.addInitScript((seed) => {
    window.__store = { ...seed };
    window.__menu = [];
    window.__resizes = 0;
    window.addEventListener('resize', () => { window.__resizes++; });
    window.__writes = [];
    // Listeners for resize that are still there: a view that is left must not leave its own behind
    const listeners = new Set();
    window.__listeners = () => listeners.size;
    for (const [name, change] of [['addEventListener', 'add'], ['removeEventListener', 'delete']]) {
      const own = window[name].bind(window);
      window[name] = (type, fn, ...rest) => {
        if (type === 'resize') listeners[change](fn);
        return own(type, fn, ...rest);
      };
    }
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = v; window.__writes.push([k, v]); };
    window.GM_deleteValue = (k) => { delete window.__store[k]; };
    window.GM_listValues = () => Object.keys(window.__store);
    window.GM_setClipboard = () => {};
    window.GM_registerMenuCommand = (name, cb) => { window.__menu.push({ name, cb }); return window.__menu.length; };
    window.GM_unregisterMenuCommand = () => {};
    window.GM_info = { script: { version: '0.0' } };
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
  }, store);
  await page.goto(`${base}${path}`);
  await page.evaluate((a) => {
    const flexy = document.querySelector('ytd-watch-flexy');
    for (const [name, on] of Object.entries(a)) flexy.toggleAttribute(name, on);
  }, attrs);
  await page.addScriptTag({ content: SCRIPT });
  await page.waitForTimeout(150);
  return { ctx, page };
}

const layout = (page) => page.evaluate(() => {
  const rect = (sel) => document.querySelector(sel).getBoundingClientRect();
  const root = document.documentElement;
  const mp = rect('#movie_player');
  const vid = rect('#movie_player video');
  return {
    row: rect('#columns').width,
    primary: rect('#primary').width,
    side: rect('#secondary').width,
    player: rect('#player-container-outer').width,
    playerHeight: mp.height,
    videoWidth: vid.width,
    videoHeight: vid.height,
    overflow: root.scrollWidth - root.clientWidth,
    split: root.classList.contains('ytc-watch-split'),
    fill: root.classList.contains('ytc-watch-fill'),
    fillWidth: root.classList.contains('ytc-watch-fill-width'),
    fillHeight: root.classList.contains('ytc-watch-fill-height'),
    stretch: root.classList.contains('ytc-watch-video-stretch'),
    blur: root.classList.contains('ytc-watch-video-blur'),
    bgEl: Boolean(document.getElementById('ytc-watch-bg')),
    prop: root.style.getPropertyValue('--ytc-watch-split'),
    fixed: [...root.classList].filter((c) => c.startsWith('ytc-watch-fixed')).join(' '),
    fixedProp: root.style.getPropertyValue('--ytc-watch-player-h'),
  };
});
const near = (a, b) => Math.abs(a - b) <= 1.5;
const show = (l) => JSON.stringify(l);

async function openWatchPage(page) {
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Settings').cb());
  await page.waitForTimeout(60);
  await page.locator('#ytc-panel button', { hasText: 'Playback Custom' }).first().click();
  await page.waitForTimeout(60);
  await page.locator('#ytc-panel button', { hasText: 'Watch Page' }).first().click();
  await page.waitForTimeout(60);
}
const ON = { 'ytc.watchSplitOn': true };
// The user's window and split
const U = { width: 1517, height: 727 };
const SPLIT = { ...ON, 'ytc.watchSplit': 75 };
const own = (settings) => Object.fromEntries(Object.entries(settings).map(([k, v]) => [`ytc.${k}`, v]));

async function openAdvanced(page) {
  await openWatchPage(page);
  await page.locator('#ytc-panel button', { hasText: 'Advanced' }).click();
}
// Changes settings the way the panel does: stored, then announced to the page
const set = (page, settings) => page.evaluate((s) => {
  Object.assign(window.__store, s);
  document.dispatchEvent(new Event('ytc-change'));
}, own(settings));
// YouTube writes the shape of a video that is not 16:9 on the element itself
const SHAPES = { '2.4:1': [2.4, 1], '16:9': [16, 9], '4:3': [4, 3], '9:16': [9, 16] };
const setShape = (page, name) => page.evaluate(([w, h]) => {
  const flexy = document.querySelector('ytd-watch-flexy');
  flexy.style.setProperty('--ytd-watch-flexy-width-ratio', String(w));
  flexy.style.setProperty('--ytd-watch-flexy-height-ratio', String(h));
}, SHAPES[name]);
// The page hears about a new window size a frame later
async function resizeTo(page, size) {
  const heard = await page.evaluate(() => window.__resizes);
  await page.setViewportSize(size);
  await page.waitForFunction((n) => window.__resizes > n, heard);
}
const playerSize = (page) => page.evaluate(() => {
  const { width, height } = document.getElementById('movie_player').getBoundingClientRect();
  return `${Math.round(width)}x${Math.round(height)}`;
});

const sections = [];

// Off by default: nothing is added and YouTube's own widths stay
sections.push(async () => {
  const { ctx, page } = await setup();
  const l = await layout(page);
  check('off by default: no class, no property', !l.split && !l.fill && !l.fillWidth && !l.fillHeight && !l.stretch && !l.blur && !l.bgEl && l.prop === '', show(l));
  check('off by default: the page keeps its own widths', near(l.row, 1500) && near(l.side, 418) && near(l.player, 800), show(l));
  check('off by default: no resize event is sent', (await page.evaluate(() => window.__resizes)) === 0);

  await openWatchPage(page);
  const panel = page.locator('#ytc-panel');
  const toggle = panel.locator('button', { hasText: 'Custom column widths' });
  const playerSel = panel.locator('#ytc-ctl-watchPlayer');
  const advanced = panel.locator('button', { hasText: 'Advanced' });
  const stepper = panel.locator('#ytc-ctl-watchSplit');
  const note = panel.locator('#ytc-split-note');
  check('Watch Page: the Columns rows follow Auto expand description',
    (await panel.locator('button[aria-pressed], .ytc-ctl, button:has(.ytc-chevron)').evaluateAll((els) => els.map((el) => (el.querySelector('.ytc-ctl-text > span') || el.querySelector('span')).textContent))).join('|') ===
      'Auto expand description|Custom column widths|Video side width|Player size|Advanced|Expand More (...) menu|Expanded button style|Newest comments first');
  check('Watch Page: off greys out the stepper, Player size and Advanced in place',
    (await toggle.getAttribute('aria-pressed')) === 'false' &&
    (await stepper.evaluate((el) => el.closest('.ytc-ctl').classList.contains('is-disabled') && el.closest('.ytc-ctl').hasAttribute('inert'))) &&
    (await playerSel.isDisabled()) &&
    (await advanced.isDisabled()));
  check('Watch Page: the preview is decorative and the status line says the feature is off',
    (await panel.locator('.ytc-preview-box.is-split').getAttribute('aria-hidden')) === 'true' &&
    (await note.textContent()) === 'Off. YouTube sets the widths.');

  // Turning it on starts at Auto: YouTube's own widths, so nothing on the page moves
  await panel.evaluate((el) => { el.scrollTop = 40; });
  const before = await panel.evaluate((el) => ({ top: el.scrollTop, height: el.scrollHeight, rect: JSON.stringify(el.getBoundingClientRect()) }));
  await toggle.click();
  await page.waitForTimeout(60);
  const after = await panel.evaluate((el) => ({ top: el.scrollTop, height: el.scrollHeight, rect: JSON.stringify(el.getBoundingClientRect()) }));
  check('turning it on keeps the panel size, its content height and its scroll position',
    before.top === after.top && before.height === after.height && before.rect === after.rect, `${show(before)} ${show(after)}`);
  let on = await layout(page);
  const less = page.getByRole('button', { name: 'Decrease video side width' });
  const more = page.getByRole('button', { name: 'Increase video side width' });
  check('on: starts at Auto and the page does not move',
    (await stepper.locator('output').textContent()) === 'Auto' && !on.split && on.prop === '' &&
    near(on.row, 1500) && near(on.side, 418) && near(on.player, 800), show(on));
  check('on at Auto: stores the switch, sends no resize event, and both stepper buttons work',
    (await page.evaluate(() => window.__store['ytc.watchSplitOn'])) === true && (await page.evaluate(() => window.__resizes)) === 0 &&
    !(await less.isDisabled()) && !(await more.isDisabled()));
  check('on at Auto: the status line names YouTube\'s own split', (await note.textContent()) === 'YouTube\'s own widths, 72:28 here.', await note.textContent());
  check('on at Auto: Player size and Advanced stay greyed out', (await playerSel.isDisabled()) && (await advanced.isDisabled()));

  // One step up from Auto is 75:25, one step down is 70:30
  await more.click();
  await page.waitForTimeout(60);
  on = await layout(page);
  check('plus from Auto: 75:25 over the whole row', on.split && on.prop === '75' && near(on.row, 1700) && near(on.side, 425), show(on));
  check('a chosen split sends one resize event so the player measures again, and frees Player size and Advanced',
    (await page.evaluate(() => window.__resizes)) === 1 && !(await playerSel.isDisabled()) && !(await advanced.isDisabled()));
  check('a chosen split: the status line names the split in use', (await note.textContent()) === 'Using 75:25 in this window.');
  check('a chosen split: the player keeps its fit-the-window cap and no sideways scroll appears', near(on.player, 800) && on.overflow === 0, show(on));
  await less.click();
  await page.waitForTimeout(60);
  on = await layout(page);
  check('back to Auto: YouTube\'s widths return, nothing is left on the page, and the player measures again',
    !on.split && on.prop === '' && near(on.side, 418) && near(on.player, 800) && (await page.evaluate(() => window.__resizes)) === 2, show(on));
  await less.click();
  await page.waitForTimeout(60);
  on = await layout(page);
  check('minus from Auto: 70:30', on.split && on.prop === '70' && near(on.side, 510), show(on));

  // Every stepper value gives that share of the row
  for (let i = 0; i < 4; i++) await less.click();
  check('stepper: stops at 50:50 with the minus button disabled',
    (await stepper.locator('output').textContent()) === '50:50' && (await less.isDisabled()) && !(await more.isDisabled()));
  const seen = [];
  const labels = [];
  for (const left of [50, 55, 60, 65, 70, 'auto', 75, 80]) {
    const l2 = await layout(page);
    labels.push(await stepper.locator('output').textContent());
    seen.push(left === 'auto'
      ? !l2.split && near(l2.side, 418)
      : near(l2.side, (1700 * (100 - left)) / 100) && near(l2.primary, 1700 - l2.side - 16) && l2.prop === String(left) && l2.overflow === 0);
    if (left !== 80) await more.click();
    await page.waitForTimeout(30);
  }
  check('stepper: Auto sits between 70:30 and 75:25', labels.join() === '50:50,55:45,60:40,65:35,70:30,Auto,75:25,80:20', labels.join());
  check('stepper: every stop sets the sidebar to its share of the row, and Auto leaves it alone', seen.every(Boolean), seen.join());
  check('stepper: stops at 80:20 with the plus button disabled',
    (await stepper.locator('output').textContent()) === '80:20' && (await more.isDisabled()) &&
    (await page.evaluate(() => window.__store['ytc.watchSplit'])) === 80);
  const gaps = await stepper.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el.querySelector('output'));
    const text = range.getBoundingClientRect();
    const [minus, plus] = [...el.querySelectorAll('button')].map((b) => b.getBoundingClientRect());
    return { width: Math.round(el.getBoundingClientRect().width), left: text.left - minus.right, right: plus.left - text.right };
  });
  check('stepper: the ratio fits the standard 116px stepper, clear of both buttons', gaps.width === 116 && gaps.left >= 1 && gaps.right >= 1, show(gaps));

  // No choice moves the rows below it, on either page
  const height = () => panel.evaluate((el) => el.scrollHeight);
  const watchH = await height();
  for (const mode of ['low', 'medium', 'high', 'extra', 'custom', 'default']) {
    await playerSel.selectOption(mode);
    check(`zero layout shift on Player size = ${mode}`, (await height()) === watchH);
  }
  on = await layout(page);
  check('Player size = YouTube default: the player is capped again', near(on.player, 800) && on.fixed === '', show(on));

  await playerSel.selectOption('custom');
  await advanced.click();
  const sizeSel = panel.locator('#ytc-ctl-watchSplitFill');
  const spaceSel = panel.locator('#ytc-ctl-watchSplitVideoFill');
  const advH = await height();
  for (const [sel, name, modes] of [[sizeSel, 'Size', ['full', 'width', 'height', 'px']], [spaceSel, 'Extra space', ['stretch', 'blur', 'off']]]) {
    for (const mode of modes) {
      await sel.selectOption(mode);
      check(`zero layout shift on ${name} = ${mode}`, (await height()) === advH);
    }
  }
  await sizeSel.selectOption('full');
  on = await layout(page);
  check('Size = Full size: the player is as wide as the video side', on.fill && near(on.player, on.primary - 16), show(on));
  await sizeSel.selectOption('width');
  await spaceSel.selectOption('blur');

  // The row value two levels up
  await panel.locator('.ytc-back').click();
  await panel.locator('.ytc-back').click();
  check('Playback Custom: the Watch Page row shows the chosen split and fill tags',
    (await panel.locator('button', { hasText: 'Watch Page' }).first().locator('.ytc-value').textContent()) === 'Expand on, 80:20 (Width, Blur)');

  // Module off and on
  const master = panel.locator('button[aria-pressed]').first();
  await master.click();
  await page.waitForTimeout(60);
  let l3 = await layout(page);
  check('Playback Custom off: YouTube\'s widths are back and nothing is left on the page',
    !l3.split && !l3.fill && !l3.fillWidth && !l3.blur && !l3.bgEl && l3.prop === '' && near(l3.row, 1500) && near(l3.side, 418) && near(l3.player, 800), show(l3));
  await master.click();
  await page.waitForTimeout(60);
  l3 = await layout(page);
  check('Playback Custom on again: the stored split, Width only, and Blurred bg return',
    l3.split && l3.fillWidth && l3.blur && l3.bgEl && near(l3.side, 340), show(l3));

  // Reapply sets the same state again and writes nothing
  const stored = await page.evaluate(() => JSON.stringify(window.__store));
  const sent = await page.evaluate(() => window.__resizes);
  await panel.locator('.ytc-close').click();
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Reapply Settings Now').cb());
  await page.waitForTimeout(120);
  l3 = await layout(page);
  check('Reapply: keeps the split, writes no setting and sends one more resize event',
    l3.split && l3.fillWidth && l3.blur && near(l3.side, 340) && (await page.evaluate(() => JSON.stringify(window.__store))) === stored &&
    (await page.evaluate(() => window.__resizes)) === sent + 1);

  // Reset clears all 6 keys
  await page.evaluate(() => { window.__store['ytc.watchPlayerHeight'] = 520; });
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Settings').cb());
  await page.waitForTimeout(60);
  await panel.locator('button', { hasText: 'Playback Custom' }).first().click();
  await page.getByRole('button', { name: 'Reset Playback Custom' }).click();
  await page.getByRole('button', { name: /Click again to reset Playback Custom/ }).click();
  await page.waitForTimeout(80);
  l3 = await layout(page);
  check('Reset Playback Custom: clears all 6 settings and restores the page',
    (await page.evaluate(() => ['watchSplitOn', 'watchSplit', 'watchPlayer', 'watchPlayerHeight', 'watchSplitFill', 'watchSplitVideoFill'].every((k) => !(`ytc.${k}` in window.__store)))) &&
    !l3.split && !l3.fillWidth && !l3.blur && !l3.bgEl && l3.prop === '' && near(l3.side, 418), show(l3));
  await ctx.close();
});

// Wide viewport (1680x780 @ 80:20): Off, Full size, Width only, Height only, stored the way 8.31 did
sections.push(async () => {
  const dims = {};
  for (const mode of ['off', 'full', 'width', 'height']) {
    const { ctx, page } = await setup({ width: 1680, height: 780, store: { ...ON, 'ytc.watchSplit': 80, 'ytc.watchSplitFill': mode } });
    dims[mode] = await layout(page);
    await ctx.close();
  }
  check('wide 1680x780 @ 80:20 Full size: fills column width and exceeds 780-116px height',
    near(dims.full.player, dims.full.primary - 16) && dims.full.playerHeight > 700, show(dims.full));
  check('wide 1680x780 @ 80:20 Width only: fills column width while keeping YouTube 664px height cap',
    near(dims.width.player, dims.width.primary - 16) && near(dims.width.playerHeight, 780 - 116) && dims.width.overflow === 0, show(dims.width));
  check('wide 1680x780 @ 80:20 Height only: fills 700px usable height at 16:9 width inside column',
    near(dims.height.playerHeight, 780 - 80) && near(dims.height.player, (780 - 80) * (16 / 9)) && dims.height.overflow === 0, show(dims.height));
});

// Narrow 50:50 Height only: fills usable height without overflowing column width
sections.push(async () => {
  const { ctx, page } = await setup({ width: 1440, height: 900, store: { ...ON, 'ytc.watchSplit': 50, 'ytc.watchSplitFill': 'height' } });
  const l = await layout(page);
  check('narrow 50:50 Height only: stays inside column width while filling usable height',
    near(l.player, l.primary - 16) && near(l.playerHeight, 900 - 80) && l.overflow === 0, show(l));
  await ctx.close();
});

// Extra space modes, ad-showing guard, and legacy boolean migration
sections.push(async () => {
  const { ctx: ctxMig, page: pMig } = await setup({ width: 1680, height: 780, store: { ...ON, 'ytc.watchSplit': 80, 'ytc.watchSplitFill': true } });
  const lMig = await layout(pMig);
  check('legacy boolean true migrates to Full size behavior', lMig.fill && near(lMig.player, lMig.primary - 16), show(lMig));
  await ctxMig.close();

  const { ctx: ctxStr, page: pStr } = await setup({ width: 1680, height: 780, store: { ...ON, 'ytc.watchSplit': 80, 'ytc.watchSplitFill': 'width', 'ytc.watchSplitVideoFill': 'stretch' } });
  let lStr = await layout(pStr);
  check('Stretched: video expands to 100% x 100% of player box',
    lStr.stretch && near(lStr.videoWidth, lStr.player) && near(lStr.videoHeight, lStr.playerHeight), show(lStr));
  await pStr.evaluate(() => document.getElementById('movie_player').classList.add('ad-showing'));
  await pStr.waitForTimeout(40);
  lStr = await layout(pStr);
  check('Stretched ad-showing guard: video stops stretching during ads',
    lStr.videoWidth < lStr.player - 50, show(lStr));
  await ctxStr.close();

  const { ctx: ctxBlur, page: pBlur } = await setup({ width: 1680, height: 780, store: { ...ON, 'ytc.watchSplit': 80, 'ytc.watchSplitFill': 'width', 'ytc.watchSplitVideoFill': 'blur' } });
  const lBlur = await layout(pBlur);
  const bgBeforeVideo = await pBlur.evaluate(() => {
    const mp = document.getElementById('movie_player');
    const bg = document.getElementById('ytc-watch-bg');
    return Boolean(mp && bg && mp.firstElementChild === bg && bg.nextElementSibling?.tagName === 'VIDEO');
  });
  check('Blurred bg: canvas prepended inside #movie_player before video', lBlur.blur && lBlur.bgEl && bgBeforeVideo, show(lBlur));
  await pBlur.evaluate(() => document.getElementById('movie_player').classList.add('ad-showing'));
  await pBlur.waitForTimeout(40);
  check('Blurred bg ad-showing guard: hides canvas during ads',
    await pBlur.evaluate(() => getComputedStyle(document.getElementById('ytc-watch-bg')).display === 'none'));
  await pBlur.evaluate(() => {
    document.getElementById('movie_player').classList.remove('ad-showing');
    document.querySelector('ytd-watch-flexy').setAttribute('theater', '');
  });
  await pBlur.waitForTimeout(40);
  check('Blurred bg theater guard: hides canvas in theater mode',
    await pBlur.evaluate(() => getComputedStyle(document.getElementById('ytc-watch-bg')).display === 'none'));
  await ctxBlur.close();
});

// Switched on with no split picked (the 8.10 default was 70:30): now Auto, so the page is YouTube's own
sections.push(async () => {
  const { ctx, page } = await setup({ store: { ...ON, 'ytc.watchSplitFill': true } });
  const l = await layout(page);
  check('on with no split stored: Auto, the page keeps its own widths and no resize event is sent',
    !l.split && !l.fill && l.prop === '' && near(l.row, 1500) && near(l.side, 418) && (await page.evaluate(() => window.__resizes)) === 0, show(l));
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Settings').cb());
  await page.waitForTimeout(60);
  await page.locator('#ytc-panel button', { hasText: 'Playback Custom' }).first().click();
  await page.waitForTimeout(60);
  check('Playback Custom: the Watch Page row shows Auto',
    (await page.locator('#ytc-panel button', { hasText: 'Watch Page' }).first().locator('.ytc-value').textContent()) === 'Expand on, Auto');
  await ctx.close();
});

// A window too narrow for the chosen split: the sidebar stops at YouTube's own minimum
sections.push(async () => {
  const { ctx, page } = await setup({ width: 1366, height: 654, store: { ...ON, 'ytc.watchSplit': 80 } });
  const l = await layout(page);
  check('limit: the sidebar never goes under 336px', near(l.side, 336) && near(l.primary, 1366 - 336 - 16) && l.overflow === 0, show(l));
  check('on at load: one resize event', (await page.evaluate(() => window.__resizes)) === 1);
  await openWatchPage(page);
  const note = page.locator('#ytc-split-note');
  check('limit: the status line names the split in use and the one that did not fit',
    (await note.textContent()) === 'Using 75:25. This window is too narrow for 80:20.');
  await resizeTo(page, { width: 1700, height: 900 });
  check('limit: the status line follows the window width', (await note.textContent()) === 'Using 80:20 in this window.');
  await ctx.close();
});

// A narrow video side: the player shrinks with it instead of sticking out
sections.push(async () => {
  const { ctx, page } = await setup({ width: 1100, height: 700, store: { ...ON, 'ytc.watchSplit': 50 } });
  const l = await layout(page);
  check('50:50 in a small window: the player shrinks below YouTube\'s minimum and stays inside its column',
    near(l.side, 550) && near(l.player, l.primary - 16) && l.player < 640 && l.overflow === 0, show(l));
  await ctx.close();
});

// Theater mode: the columns below the player are split, the player container is left alone
sections.push(async () => {
  const { ctx, page } = await setup({ store: { ...ON, 'ytc.watchSplit': 60, 'ytc.watchSplitFill': 'full' }, attrs: { theater: true } });
  const l = await layout(page);
  const outer = await page.evaluate(() => {
    const c = getComputedStyle(document.getElementById('player-container-outer'));
    return `${c.minWidth} ${c.maxWidth}`;
  });
  check('theater: the two columns still get the split', near(l.side, 680), show(l));
  check('theater: the player container keeps YouTube\'s own limits', outer === '640px 800px', outer);
  await ctx.close();
});

// Fullscreen and one column: nothing changes
sections.push(async () => {
  const { ctx, page } = await setup({ store: { ...ON, 'ytc.watchSplit': 60 }, attrs: { fullscreen: true } });
  const l = await layout(page);
  check('fullscreen: the page keeps its own widths', near(l.row, 1500) && near(l.side, 418), show(l));
  await ctx.close();
});
sections.push(async () => {
  const { ctx, page } = await setup({ width: 900, height: 700, store: { ...ON, 'ytc.watchSplit': 60 }, attrs: { 'is-two-columns_': false } });
  const native = await page.evaluate(() => document.getElementById('secondary').getBoundingClientRect().width);
  check('one column: the sidebar is not resized', near(native, 900), String(native));
  await openWatchPage(page);
  check('one column: the status line says the split is not used',
    (await page.locator('#ytc-split-note').textContent()) === 'Not used. This window shows one column.');
  await ctx.close();
});

// Off the watch page: no resize event, and the status line still works from the window width
sections.push(async () => {
  const { ctx, page } = await setup({ store: { ...ON, 'ytc.watchSplit': 60 }, path: '/' });
  check('off /watch: no resize event is sent', (await page.evaluate(() => window.__resizes)) === 0);
  await openWatchPage(page);
  check('off /watch: the status line is worked out from the window width',
    (await page.locator('#ytc-split-note').textContent()) === 'Using 60:40 in this window.');
  await ctx.close();
});

// Auto off the watch page: no ratio to name
sections.push(async () => {
  const { ctx, page } = await setup({ store: { ...ON }, path: '/' });
  await openWatchPage(page);
  check('off /watch at Auto: the status line only says the widths are YouTube\'s',
    (await page.locator('#ytc-split-note').textContent()) === 'YouTube\'s own widths.');
  await ctx.close();
});

// Backup: the settings are exported and imported, legacy booleans migrate, and invalid values are skipped
sections.push(async () => {
  const { ctx, page } = await setup({ store: { ...ON, 'ytc.watchSplit': 65, 'ytc.watchPlayer': 'custom', 'ytc.watchPlayerHeight': 520, 'ytc.watchSplitFill': 'width', 'ytc.watchSplitVideoFill': 'blur' } });
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Settings').cb());
  await page.waitForTimeout(60);
  await page.locator('#ytc-panel button', { hasText: 'Backup' }).first().click();
  await page.waitForTimeout(60);
  await page.getByRole('button', { name: /^Export/ }).click();
  await page.waitForTimeout(80);
  await page.click('#ytc-export-copy');
  await page.waitForTimeout(80);
  const exported = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
  check('Backup Export: contains the watchSplit and watchPlayer settings',
    exported.settings.watchSplitOn === true && exported.settings.watchSplit === 65 &&
    exported.settings.watchPlayer === 'custom' && exported.settings.watchPlayerHeight === 520 &&
    exported.settings.watchSplitFill === 'width' && exported.settings.watchSplitVideoFill === 'blur', show(exported.settings));

  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.waitForTimeout(60);
  await page.getByRole('button', { name: /^Import/ }).click();
  await page.waitForTimeout(80);
  await page.locator('#ytc-backup').fill(JSON.stringify({
    script: 'youtube-custom-collection',
    format: 1,
    settings: { watchSplitOn: true, watchSplit: 62, watchPlayerHeight: 240, watchSplitFill: true, watchSplitVideoFill: 'bogus' },
  }));
  await page.locator('#ytc-import').click();
  await page.waitForTimeout(80);
  const store = await page.evaluate(() => window.__store);
  check('Backup Import: migrates legacy boolean true -> Custom and full, and skips invalid split/videoFill/height',
    store['ytc.watchSplitOn'] === true && store['ytc.watchPlayer'] === 'custom' && store['ytc.watchSplitFill'] === 'full' &&
    !('ytc.watchSplit' in store) && !('ytc.watchSplitVideoFill' in store) && !('ytc.watchPlayerHeight' in store), show(store));
  await page.locator('#ytc-backup').fill(JSON.stringify({ script: 'youtube-custom-collection', format: 1, settings: { watchSplit: 'auto', watchSplitFill: 'height', watchSplitVideoFill: 'stretch' } }));
  await page.locator('#ytc-import').click();
  await page.waitForTimeout(80);
  check('Backup Import: accepts Auto, height, and stretch',
    (await page.evaluate(() => window.__store['ytc.watchSplit'] === 'auto' && window.__store['ytc.watchSplitFill'] === 'height' && window.__store['ytc.watchSplitVideoFill'] === 'stretch')));
  // The limits of a stored height do not follow the window (900px high here)
  const importNow = async (settings) => {
    await page.locator('#ytc-backup').fill(JSON.stringify({ script: 'youtube-custom-collection', format: 1, version: '8.32', settings: { watchSplitOn: true, ...settings } }));
    await page.locator('#ytc-import').click();
    return page.evaluate(() => [window.__store['ytc.watchPlayer'], window.__store['ytc.watchPlayerHeight']]);
  };
  const imported = [];
  for (const height of [360, 4000, 359, 4001, 520.5, '520']) imported.push((await importNow({ watchPlayer: 'low', watchPlayerHeight: height }))[1]);
  check('Backup Import: a height from 360 to 4000 comes in, anything else is skipped', show(imported) === show([360, 4000, undefined, undefined, undefined, undefined]), show(imported));
  check('Backup Import: an unknown Player size is skipped', (await importNow({ watchPlayer: 'huge' }))[0] === undefined);
  await ctx.close();
});

// ---------- a player of one size for every video ----------

// The heights of the four ready-made sizes, worked out by hand: High is 16:9 of the player's width up to the
// window minus 116px, Low and Medium are 65% and 80% of it but at least 360px or High, and Extra high is 4:3 of
// the width up to the window minus 80px
for (const [width, height, split, player, heights] of [
  [1517, 727, 75, 1106, [397, 489, 611, 647]],
  [1366, 625, 75, 993, [360, 407, 509, 545]],
  [2560, 1300, 75, 1888, [690, 850, 1062, 1220]],
  [1010, 1300, 75, 642, [360, 360, 361, 482]],
  [1440, 2400, 75, 1048, [383, 472, 590, 786]],
  [1280, 650, 50, 608, [342, 342, 342, 456]],
  [1300, 420, 75, 932, [304, 304, 304, 340]],
]) {
  sections.push(async () => {
    // Saved values of Custom must not leak into the ready-made sizes
    const { ctx, page } = await setup({ width, height, store: { ...SPLIT, ...own({ watchSplit: split, watchPlayer: 'low', watchPlayerHeight: 500, watchSplitFill: 'full' }) } });
    for (const [i, mode] of ['low', 'medium', 'high', 'extra'].entries()) {
      await set(page, { watchPlayer: mode });
      const got = [];
      for (const shape of Object.keys(SHAPES)) {
        await setShape(page, shape);
        got.push(await playerSize(page));
      }
      check(`${width}x${height} at ${split}:${100 - split}, ${mode}: ${player}x${heights[i]} for all four shapes of video`,
        got.every((size) => size === `${player}x${heights[i]}`) && (await layout(page)).overflow === 0, got.join());
    }
    await ctx.close();
  });
}

sections.push(async () => {
  const { ctx, page } = await setup({ ...U, store: { ...SPLIT, ...own({ watchPlayer: 'custom' }) } });
  const got = [await playerSize(page)];
  for (const watchPlayerHeight of [360, 520, 900, 4000]) {
    await set(page, { watchPlayerHeight });
    got.push(await playerSize(page));
  }
  check('Custom height: 480px until one is chosen, then that height, and never more than the window minus 80px',
    got.join() === '1106x480,1106x360,1106x520,1106x647,1106x647', got.join());
  await ctx.close();
  for (const [height, saved, want] of [[2400, 2100, 2100], [420, 360, 340], [300, 360, 240]]) {
    const w = await setup({ width: 1440, height, store: { ...SPLIT, ...own({ watchPlayer: 'custom', watchPlayerHeight: saved }) } });
    check(`Custom height: ${saved}px in a ${height}px high window gives ${want}px`, (await playerSize(w.page)) === `1048x${want}`, await playerSize(w.page));
    await w.ctx.close();
  }
});

// The sizes that follow the video, as 8.31 drew them on this page
sections.push(async () => {
  const { ctx, page } = await setup({ ...U, store: SPLIT });
  for (const [name, settings, want] of [
    ['YouTube default', { watchPlayer: 'default', watchSplitFill: 'full' }, '800x333,800x450,800x600,800x1422'],
    ['Full size', { watchPlayer: 'custom', watchSplitFill: 'full' }, '1106x461,1106x622,1106x829,1106x1966'],
    ['Width only', { watchPlayer: 'custom', watchSplitFill: 'width' }, '1106x461,1106x611,1106x611,1106x611'],
    ['Height only', { watchPlayer: 'custom', watchSplitFill: 'height' }, '1106x647,1106x647,863x647,364x647'],
  ]) {
    await set(page, { watchPlayer: 'custom', watchSplitFill: 'px', watchPlayerHeight: 520 });
    await set(page, settings);
    const got = [];
    for (const shape of Object.keys(SHAPES)) {
      await setShape(page, shape);
      got.push(await playerSize(page));
    }
    const l = await layout(page);
    check(`${name}: follows each video as in 8.31, with nothing of a fixed height left on the page`, got.join() === want && l.fixed === '' && l.fixedProp === '', `${got.join()} ${show(l)}`);
  }
  await ctx.close();
});

// YouTube's player measures its video again on a resize event, so every change needs one, and only one
sections.push(async () => {
  const { ctx, page } = await setup({ ...U, store: SPLIT });
  const sent = [];
  for (const settings of [{ watchPlayer: 'high' }, { watchPlayer: 'high' }, { watchPlayer: 'custom', watchPlayerHeight: 520 }, { watchPlayerHeight: 540 }, { watchPlayerHeight: 540 }, { watchPlayer: 'default' }]) {
    await page.evaluate(() => { window.__resizes = 0; });
    await set(page, settings);
    sent.push(await page.evaluate(() => window.__resizes));
  }
  check('one resize event per change of the size, also from one custom height to another, and none without a change', sent.join() === '1,0,1,1,0,1', sent.join());
  await ctx.close();
});

// The space around the video
sections.push(async () => {
  const { ctx, page } = await setup({ ...U, store: { ...SPLIT, ...own({ watchPlayer: 'high' }) } });
  const color = async (dark) => {
    await page.evaluate((d) => document.documentElement.toggleAttribute('dark', d), dark);
    return page.evaluate(() => getComputedStyle(document.getElementById('movie_player')).backgroundColor);
  };
  const fixed = [await color(false), await color(true)];
  await set(page, { watchPlayer: 'default' });
  const free = [await color(false), await color(true)];
  check('the bars are black in both themes with a fixed height, and stay as they are today without one',
    fixed.join('|') === 'rgb(0, 0, 0)|rgb(0, 0, 0)' && free.join('|') === 'rgba(0, 0, 0, 0)|rgba(0, 0, 0, 0)', `${fixed.join('|')} ${free.join('|')}`);
  await setShape(page, '2.4:1');
  const ads = (show) => page.evaluate((on) => document.getElementById('movie_player').classList.toggle('ad-showing', on), show);
  for (const settings of [{ watchPlayer: 'default' }, { watchPlayer: 'low' }, { watchPlayer: 'medium' }, { watchPlayer: 'high' }, { watchPlayer: 'extra' }, { watchPlayer: 'custom', watchSplitFill: 'px' }]) {
    const name = settings.watchPlayer;
    await set(page, { ...settings, watchSplitVideoFill: 'stretch' });
    const l = await layout(page);
    await ads(true);
    const ad = await layout(page);
    check(`Stretched with ${name}: fills the player, not during ads, and the player keeps its size`,
      near(l.videoWidth, l.player) && near(l.videoHeight, l.playerHeight) && near(ad.videoWidth, 640) && ad.player === l.player && ad.playerHeight === l.playerHeight, `${show(l)} ${show(ad)}`);
    await ads(false);
    await set(page, { watchSplitVideoFill: 'blur' });
    const blur = () => page.evaluate(() => getComputedStyle(document.getElementById('ytc-watch-bg')).display);
    const shown = await blur();
    await ads(true);
    check(`Blurred bg with ${name}: behind the video, not during ads`, shown === 'block' && (await blur()) === 'none', shown);
    await ads(false);
  }
  await ctx.close();
});

// The Video Filter popover opens inside the player: 360px is the lowest player that has room for it
sections.push(async () => {
  const { ctx, page } = await setup({ ...U, store: { ...SPLIT, ...own({ watchPlayer: 'custom', watchPlayerHeight: 360 }) } });
  await page.locator('#ytc-vf-btn').click();
  const m = await page.evaluate(() => {
    const top = (sel) => document.querySelector(sel).getBoundingClientRect().top;
    return { player: top('#movie_player'), popover: top('#ytc-vf-popover'), close: top('#ytc-vf-popover .ytc-vf-close') };
  });
  check('a 360px player shows the whole Video Filter popover above a 59px control bar', (await playerSize(page)) === '1106x360' && m.popover >= m.player && m.close >= m.player, show(m));
  await ctx.close();
});

// Views in which YouTube decides about the player, until the user leaves them
for (const [name, attr, there] of [['theater', 'theater', true], ['fullscreen', 'fullscreen', true], ['one column', 'is-two-columns_', false]]) {
  sections.push(async () => {
    const attrs = { [attr]: there };
    const off = await setup({ ...U, attrs });
    const on = await setup({ ...U, attrs, store: { ...SPLIT, ...own({ watchPlayer: 'low' }) } });
    const [want, got] = [await playerSize(off.page), await playerSize(on.page)];
    check(`${name}: a fixed height does nothing`, got === want, `${got}, want ${want}`);
    await on.page.evaluate(([a, was]) => document.querySelector('ytd-watch-flexy').toggleAttribute(a, !was), [attr, there]);
    const after = await playerSize(on.page);
    check(`${name}: leaving it brings the fixed height back`, after === '1106x397', after);
    await off.ctx.close();
    await on.ctx.close();
  });
}

// The value of the Watch Page row on Playback Custom
sections.push(async () => {
  const { ctx, page } = await setup({ ...U });
  for (const [settings, want] of [
    [{}, '75:25'],
    [{ watchSplitVideoFill: 'blur' }, '75:25 (Blur)'],
    [{ watchPlayer: 'high' }, '75:25 (High)'],
    [{ watchPlayer: 'extra', watchSplitVideoFill: 'stretch' }, '75:25 (Extra high, Stretch)'],
    [{ watchPlayer: 'custom', watchPlayerHeight: 520, watchSplitVideoFill: 'blur' }, '75:25 (520px, Blur)'],
    [{ watchPlayer: 'custom', watchSplitFill: 'width' }, '75:25 (Width)'],
  ]) {
    await page.evaluate((s) => { window.__store = s; }, { ...SPLIT, ...own({ expandDesc: false, ...settings }) });
    await page.evaluate(() => window.__menu.find((m) => m.name === 'Settings').cb());
    await page.locator('#ytc-panel button', { hasText: 'Playback Custom' }).first().click();
    const got = await page.locator('#ytc-panel button', { hasText: 'Watch Page' }).locator('.ytc-value').textContent();
    check(`Playback Custom: the Watch Page row reads ${want}`, got === want, got);
    await page.locator('#ytc-panel .ytc-close').click();
  }
  await ctx.close();
});

// The mini preview: High is drawn like Width only, a lower player in proportion, and one at the window's limit fills it
sections.push(async () => {
  const { ctx, page } = await setup({ ...U, store: { ...SPLIT, ...own({ watchPlayer: 'custom', watchSplitFill: 'width', watchPlayerHeight: 4000 }) } });
  await openWatchPage(page);
  const drawn = () => page.evaluate(() => ['.ytc-pv-player', '.is-split'].map((sel) => Math.round(document.querySelector(`#ytc-panel ${sel}`).getBoundingClientRect().height)));
  const got = { width: await drawn() };
  for (const mode of ['low', 'medium', 'high', 'extra']) {
    await page.locator('#ytc-ctl-watchPlayer').selectOption(mode);
    got[mode] = await drawn();
  }
  await set(page, { watchSplitFill: 'px' });
  await page.locator('#ytc-ctl-watchPlayer').selectOption('custom');
  got.limit = await drawn();
  check('mini preview: the drawn player follows the height, the preview itself never changes size',
    show(got) === show({ width: [40, 98], low: [26, 98], medium: [32, 98], high: [40, 98], extra: [62, 98], limit: [62, 98] }), show(got));
  await ctx.close();
});

// Advanced sits under Watch Page: its rows, what is greyed out, and the way back. In a window this low both pages scroll
sections.push(async () => {
  const { ctx, page } = await setup({ width: 1517, height: 480, store: { ...SPLIT, ...own({ watchSplitVideoFill: 'blur' }) } });
  await openWatchPage(page);
  const panel = page.locator('#ytc-panel');
  const player = page.locator('#ytc-ctl-watchPlayer');
  const advanced = panel.locator('button', { hasText: 'Advanced' });
  check('Watch Page: the Advanced row names the Extra space in use', (await advanced.locator('.ytc-value').textContent()) === 'Blurred bg');
  const place = () => panel.evaluate((el) => ({ name: el.getAttribute('aria-label'), top: el.scrollTop, focus: document.activeElement === el, box: JSON.stringify(el.getBoundingClientRect()) }));
  const left = await panel.evaluate((el) => { el.scrollTop = 250; return el.scrollTop; });
  const start = await place();
  for (const way of ['Back', 'Escape']) {
    await advanced.click();
    const inside = await place();
    check(`Advanced opens at its top, named and focused, in a panel of the same size (${way})`,
      inside.name === 'Advanced' && inside.top === 0 && inside.focus && inside.box === start.box, show(inside));
    if (way === 'Back') await panel.locator('.ytc-back').click();
    else await page.keyboard.press('Escape');
    const back = await place();
    check(`${way} on Advanced returns to Watch Page where the user left it`, left === 250 && back.name === 'Watch Page' && back.top === left, show(back));
  }
  await advanced.click();
  check('Advanced: the page above it is named in the header', (await panel.locator('.ytc-crumb').textContent()) === 'Watch Page');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  check('Escape on Watch Page still goes to Playback Custom, which does not list Advanced',
    (await panel.getAttribute('aria-label')).includes('Playback Custom') && (await advanced.count()) === 0);
  await panel.locator('button', { hasText: 'Watch Page' }).click();

  // Size needs Custom, Height also needs Custom height, Extra space always works
  const usable = async (mode, size) => {
    await player.selectOption(mode);
    await advanced.click();
    if (size) await page.locator('#ytc-ctl-watchSplitFill').selectOption(size);
    const got = await page.evaluate(() => ['watchSplitVideoFill', 'watchSplitFill', 'watchPlayerHeight'].map((k) => (document.getElementById(`ytc-ctl-${k}`).disabled ? 'off' : 'on')).join());
    await panel.locator('.ytc-back').click();
    return got;
  };
  const got = [await usable('high'), await usable('custom'), await usable('custom', 'full'), await usable('low')];
  check('Advanced: Size needs Custom, Height also needs Custom height, Extra space always works', got.join('|') === 'on,off,off|on,on,on|on,on,off|on,off,off', got.join('|'));
  check('changing Player size leaves the saved Size alone', (await page.evaluate(() => window.__store['ytc.watchSplitFill'])) === 'full');
  await ctx.close();
});

// Phone widths and the longest values
for (const width of [360, 390]) {
  sections.push(async () => {
    const { ctx, page } = await setup({ width, height: 844, store: { ...SPLIT, ...own({ watchPlayer: 'low', watchSplitVideoFill: 'stretch', watchExpandActions: true }) } });
    await openWatchPage(page);
    const panel = page.locator('#ytc-panel');
    const seen = [];
    const measure = () => panel.evaluate((el) => {
      const lines = [...el.querySelectorAll('.ytc-ctl-sub')].map((n) => {
        const range = document.createRange();
        range.selectNodeContents(n);
        return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
      });
      return { over: el.scrollWidth - el.clientWidth, lines: Math.max(...lines) };
    });
    for (const mode of ['default', 'low', 'medium', 'high', 'custom', 'extra']) {
      await page.locator('#ytc-ctl-watchPlayer').selectOption(mode);
      seen.push(await measure());
    }
    await panel.locator('button', { hasText: 'Advanced' }).click();
    seen.push(await measure());
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    const list = await panel.evaluate((el) => el.scrollWidth - el.clientWidth);
    check(`${width}px: every note fits its two lines and nothing scrolls sideways`, seen.every((m) => m.over === 0 && m.lines <= 2) && list === 0, `${show(seen)} ${list}`);
    await ctx.close();
  });
}

// Height: a slider with a number box, in px, that ends where the window does
sections.push(async () => {
  const { ctx, page } = await setup({ ...U, store: { ...SPLIT, ...own({ watchPlayer: 'custom', watchPlayerHeight: 900 }) } });
  await openWatchPage(page);
  const before = await page.evaluate(() => window.__listeners());
  await page.locator('#ytc-panel button', { hasText: 'Advanced' }).click();
  const range = page.locator('#ytc-ctl-watchPlayerHeight');
  const num = page.locator('#ytc-panel .ytc-num');
  const state = () => page.evaluate(() => {
    const r = document.getElementById('ytc-ctl-watchPlayerHeight');
    const n = document.querySelector('#ytc-panel .ytc-num');
    return `${r.min}-${r.max} at ${r.value}, box ${n.value} up to ${n.max}, ${r.getAttribute('aria-valuetext')}: ${r.closest('.ytc-ctl').querySelector('.ytc-ctl-sub').textContent}`;
  });
  const writes = () => page.evaluate(() => window.__writes.splice(0).filter(([k]) => k === 'ytc.watchPlayerHeight').map(([, v]) => v).join());
  check('Height: 900px saved in a 727px window is kept and shown, with the slider at its end',
    (await state()) === '360-647 at 647, box 900 up to 647, 900px: Limited to 647px by this window.', await state());
  await num.focus();
  await page.keyboard.press('Enter');
  await num.focus();
  await page.locator('#ytc-ctl-watchSplitVideoFill').focus();
  check('Height: leaving the number box without a change stores nothing', (await writes()) === '');

  const growth = [];
  for (const height of [1100, 440, 420, 4300, 727]) {
    await resizeTo(page, { width: 1517, height });
    growth.push(await state());
  }
  check('Height: the slider, the number box and the note follow the window, the saved height stays', show(growth) === show([
    '360-1020 at 900, box 900 up to 1020, 900px: Up to 1020px in this window.',
    '360-360 at 360, box 900 up to 360, 900px: Limited to 360px by this window.',
    '360-360 at 360, box 900 up to 360, 900px: Limited to 340px by this window.',
    '360-4000 at 900, box 900 up to 4000, 900px: Up to 4000px in this window.',
    '360-647 at 647, box 900 up to 647, 900px: Limited to 647px by this window.',
  ]) && (await writes()) === '', growth.join('\n      '));

  const typed = [];
  for (const text of ['520', '100', '1200', '', '520.4']) {
    await num.fill(text);
    await page.keyboard.press('Enter');
    typed.push(await writes());
  }
  check('Height: a typed number is stored within the slider\'s ends, an empty box goes back', typed.join('|') === '520|360|647||520', typed.join('|'));
  await num.fill('600');
  await page.keyboard.press('Escape');
  check('Height: Escape in the number box brings the saved height back and keeps the page open',
    (await num.inputValue()) === '520' && (await writes()) === '' && (await range.evaluate((el) => document.activeElement === el)));
  await page.keyboard.press('ArrowRight');
  check('Height: an arrow key moves the slider by 1px', (await writes()) === '521' && (await playerSize(page)) === '1106x521', await playerSize(page));
  const box = await range.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  for (const part of [0.6, 0.8, 1]) await page.mouse.move(box.x + box.width * part, box.y + box.height / 2);
  const during = await writes();
  await page.mouse.up();
  check('Height: a drag is stored once, on release', during === '' && (await writes()) === '647', during);

  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await resizeTo(page, { width: 1517, height: 800 });
  check('Advanced leaves no resize listener behind', (await page.evaluate(() => window.__listeners())) <= before, String(before));
  await ctx.close();
});
sections.push(async () => {
  const { ctx, page } = await setup({ width: 1517, height: 4300, store: { ...SPLIT, ...own({ watchPlayer: 'custom', watchPlayerHeight: 4000 }) } });
  await openAdvanced(page);
  const room = await page.locator('#ytc-panel .ytc-num').evaluate((el) => ({ value: el.value, room: el.clientWidth, needs: el.scrollWidth }));
  check('Height: four digits fit the number box', room.value === '4000' && room.needs <= room.room, show(room));
  await ctx.close();
});

// The percent sliders of other pages share the control
sections.push(async () => {
  const { ctx, page } = await setup({ ...U, store: own({ playlistWatchedThreshold: 70 }) });
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Settings').cb());
  await page.locator('#ytc-panel button', { hasText: 'Playlist Tools' }).first().click();
  await page.locator('#ytc-panel button', { hasText: 'Watch Later' }).first().click();
  const range = page.locator('#ytc-ctl-playlistWatchedThreshold');
  const text = async () => `${await range.getAttribute('aria-valuetext')} ${await page.locator('#ytc-panel .ytc-badge').textContent()}`;
  const first = await text();
  await page.locator('#ytc-panel .ytc-num').fill('900');
  await page.keyboard.press('Enter');
  check('the percent sliders still show % and end at 100', first === '70% %' && (await text()) === '100% %', `${first} ${await text()}`);
  await ctx.close();
});

// The first run after the update: the page is the one 8.31 showed, and the panel says so
for (const [fill, player, size, box] of [
  ['full', 'custom', 'full', '1106x622'],
  ['width', 'custom', 'width', '1106x611'],
  ['height', 'custom', 'height', '1106x647'],
  [true, 'custom', 'full', '1106x622'],
  ['off', 'default', 'px', '800x450'],
  [false, 'default', 'px', '800x450'],
  [undefined, 'default', 'px', '800x450'],
]) {
  sections.push(async () => {
    const { ctx, page } = await setup({ ...U, store: { ...SPLIT, ...(fill === undefined ? {} : own({ watchSplitFill: fill })) } });
    const first = await playerSize(page);
    await openWatchPage(page);
    const chosen = await page.locator('#ytc-ctl-watchPlayer').inputValue();
    await page.locator('#ytc-panel button', { hasText: 'Advanced' }).click();
    const sizeSel = page.locator('#ytc-ctl-watchSplitFill');
    check(`first run with ${JSON.stringify(fill)} stored by 8.31: same page, Player size ${player}, Size ${size}`,
      first === box && chosen === player && (await sizeSel.inputValue()) === size, `${first} ${chosen} ${await sizeSel.inputValue()}`);
    if (fill === 'width') {
      await sizeSel.selectOption('px');
      const now = await playerSize(page);
      await page.keyboard.press('Escape');
      check('first run: from Width only, Custom height works at once and Player size stays on Custom',
        now === '1106x480' && (await page.locator('#ytc-ctl-watchPlayer').inputValue()) === 'custom', now);
    }
    await ctx.close();
  });
}
sections.push(async () => {
  const { ctx, page } = await setup({ ...U, store: { ...SPLIT, ...own({ watchPlayer: 'low', watchSplitFill: 'width' }) } });
  check('a Player size that was chosen is never converted again', (await page.evaluate(() => window.__store['ytc.watchPlayer'])) === 'low' && (await playerSize(page)) === '1106x397');
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Settings').cb());
  await page.locator('#ytc-panel button', { hasText: 'Diagnostics' }).first().click();
  const text = await page.locator('#ytc-panel').innerText();
  check('Diagnostics: every setting is counted, and the Advanced row is not one', text.includes('4 of 182 keys'), /\d+ of \d+ keys/.exec(text)?.[0]);
  await ctx.close();
});

// At most 4 pages at once. A section that breaks off is a failure of its own and does not hide the others
await Promise.all(Array.from({ length: 4 }, async () => {
  while (sections.length) await sections.shift()().catch((e) => check(`section broke off: ${e.message.split('\n').slice(0, 3).join(' ')}`, false));
}));

await browser.close();
server.close();
console.log(failures ? `\n${failures} failure(s)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
