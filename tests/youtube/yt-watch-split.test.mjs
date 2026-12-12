import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const SCRIPT = readFileSync(scriptPath('youtube-custom-collection.user.js'), 'utf8');

// A stand-in for YouTube's two-column watch page: same ids, classes and attributes, and the same
// kind of width rules (a capped row, a height-capped video side and player, a fixed sidebar)
const FIXTURE = `<!doctype html><html><head><style>
  * { box-sizing: border-box; }
  body { margin: 0; }
  ytd-watch-flexy { display: block; }
  #columns.ytd-watch-flexy { display: flex; justify-content: center; margin: 0 auto; min-width: 1008px; max-width: 1500px; }
  #primary.ytd-watch-flexy { box-sizing: content-box; flex: 1 1 0; min-width: 640px; max-width: 800px; margin-left: 16px; padding-right: 16px; }
  #secondary.ytd-watch-flexy { box-sizing: content-box; flex: 0 1 auto; width: 402px; min-width: 320px; padding-right: 16px; }
  #player-container-outer.ytd-watch-flexy { min-width: 640px; max-width: 800px; margin: 0 auto; }
  #player-container-inner.ytd-watch-flexy { position: relative; padding-top: 56.25%; }
  #movie_player { position: absolute; inset: 0; background: #000; }
  ytd-watch-flexy:not([is-two-columns_]) #columns.ytd-watch-flexy { flex-direction: column; min-width: 0; }
  ytd-watch-flexy:not([is-two-columns_]) #secondary.ytd-watch-flexy { width: auto; }
</style></head><body>
  <ytd-watch-flexy flexy is-two-columns_>
    <div id="columns" class="style-scope ytd-watch-flexy">
      <div id="primary" class="style-scope ytd-watch-flexy">
        <div id="player" class="style-scope ytd-watch-flexy">
          <div id="player-container-outer" class="style-scope ytd-watch-flexy">
            <div id="player-container-inner" class="style-scope ytd-watch-flexy">
              <div id="movie_player" class="html5-video-player"><video></video></div>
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
  page.on('pageerror', (e) => check(`no page error (${e.message})`, false));
  await page.addInitScript((seed) => {
    window.__store = { ...seed };
    window.__menu = [];
    window.__resizes = 0;
    window.addEventListener('resize', () => { window.__resizes++; });
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = v; };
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
  const width = (sel) => document.querySelector(sel).getBoundingClientRect().width;
  const root = document.documentElement;
  return {
    row: width('#columns'),
    primary: width('#primary'),
    side: width('#secondary'),
    player: width('#player-container-outer'),
    overflow: root.scrollWidth - root.clientWidth,
    split: root.classList.contains('ytc-watch-split'),
    fill: root.classList.contains('ytc-watch-fill'),
    prop: root.style.getPropertyValue('--ytc-watch-split'),
  };
});
const near = (a, b) => Math.abs(a - b) <= 1;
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

// Off by default: nothing is added and YouTube's own widths stay
{
  const { ctx, page } = await setup();
  const l = await layout(page);
  check('off by default: no class, no property', !l.split && !l.fill && l.prop === '', show(l));
  check('off by default: the page keeps its own widths', near(l.row, 1500) && near(l.side, 418) && near(l.player, 800), show(l));
  check('off by default: no resize event is sent', (await page.evaluate(() => window.__resizes)) === 0);

  await openWatchPage(page);
  const panel = page.locator('#ytc-panel');
  const toggle = panel.locator('button', { hasText: 'Custom column widths' });
  const fill = panel.locator('button', { hasText: 'Player fills the video side' });
  const stepper = panel.locator('#ytc-ctl-watchSplit');
  const note = panel.locator('#ytc-split-note');
  check('Watch Page: the Columns rows follow Auto expand description',
    (await panel.locator('button[aria-pressed], .ytc-ctl').evaluateAll((els) => els.map((el) => (el.querySelector('.ytc-ctl-text > span') || el.querySelector('span')).textContent))).join('|') ===
      'Auto expand description|Custom column widths|Video side width|Player fills the video side|Expand More (...) menu|Expanded button style');
  check('Watch Page: off greys out the stepper and the player switch in place',
    (await toggle.getAttribute('aria-pressed')) === 'false' &&
    (await stepper.evaluate((el) => el.closest('.ytc-ctl').classList.contains('is-disabled') && el.closest('.ytc-ctl').hasAttribute('inert'))) &&
    (await fill.isDisabled()));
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
  check('on at Auto: the player switch stays greyed out', await fill.isDisabled());

  // One step up from Auto is 75:25, one step down is 70:30
  await more.click();
  await page.waitForTimeout(60);
  on = await layout(page);
  check('plus from Auto: 75:25 over the whole row', on.split && on.prop === '75' && near(on.row, 1700) && near(on.side, 425), show(on));
  check('a chosen split sends one resize event so the player measures again, and frees the player switch',
    (await page.evaluate(() => window.__resizes)) === 1 && !(await fill.isDisabled()));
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

  // The player switch
  await fill.click();
  await page.waitForTimeout(60);
  on = await layout(page);
  check('Player fills the video side: the player is as wide as the video side', on.fill && near(on.player, on.primary - 16), show(on));
  await fill.click();
  await page.waitForTimeout(60);
  on = await layout(page);
  check('Player fills the video side off: the player is capped again', !on.fill && near(on.player, 800), show(on));
  await fill.click();

  // The row value one level up
  await panel.locator('.ytc-back').click();
  await page.waitForTimeout(60);
  check('Playback Custom: the Watch Page row shows the chosen split',
    (await panel.locator('button', { hasText: 'Watch Page' }).first().locator('.ytc-value').textContent()) === 'Expand on, 80:20');

  // Module off and on
  const master = panel.locator('button[aria-pressed]').first();
  await master.click();
  await page.waitForTimeout(60);
  let l3 = await layout(page);
  check('Playback Custom off: YouTube\'s widths are back and nothing is left on the page',
    !l3.split && !l3.fill && l3.prop === '' && near(l3.row, 1500) && near(l3.side, 418) && near(l3.player, 800), show(l3));
  await master.click();
  await page.waitForTimeout(60);
  l3 = await layout(page);
  check('Playback Custom on again: the stored split and player switch return', l3.split && l3.fill && near(l3.side, 340), show(l3));

  // Reapply sets the same state again and writes nothing
  const stored = await page.evaluate(() => JSON.stringify(window.__store));
  const sent = await page.evaluate(() => window.__resizes);
  await panel.locator('.ytc-close').click();
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Reapply Settings Now').cb());
  await page.waitForTimeout(120);
  l3 = await layout(page);
  check('Reapply: keeps the split, writes no setting and sends one more resize event',
    l3.split && l3.fill && near(l3.side, 340) && (await page.evaluate(() => JSON.stringify(window.__store))) === stored &&
    (await page.evaluate(() => window.__resizes)) === sent + 1);

  // Reset clears all three keys
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Settings').cb());
  await page.waitForTimeout(60);
  await panel.locator('button', { hasText: 'Playback Custom' }).first().click();
  await page.getByRole('button', { name: 'Reset Playback Custom' }).click();
  await page.getByRole('button', { name: /Click again to reset Playback Custom/ }).click();
  await page.waitForTimeout(80);
  l3 = await layout(page);
  check('Reset Playback Custom: clears the three settings and restores the page',
    (await page.evaluate(() => ['watchSplitOn', 'watchSplit', 'watchSplitFill'].every((k) => !(`ytc.${k}` in window.__store)))) &&
    !l3.split && l3.prop === '' && near(l3.side, 418), show(l3));
  await ctx.close();
}

// Switched on with no split picked (the 8.10 default was 70:30): now Auto, so the page is YouTube's own
{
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
}

// A window too narrow for the chosen split: the sidebar stops at YouTube's own minimum
{
  const { ctx, page } = await setup({ width: 1366, height: 654, store: { ...ON, 'ytc.watchSplit': 80 } });
  const l = await layout(page);
  check('limit: the sidebar never goes under 336px', near(l.side, 336) && near(l.primary, 1366 - 336 - 16) && l.overflow === 0, show(l));
  check('on at load: one resize event', (await page.evaluate(() => window.__resizes)) === 1);
  await openWatchPage(page);
  const note = page.locator('#ytc-split-note');
  check('limit: the status line names the split in use and the one that did not fit',
    (await note.textContent()) === 'Using 75:25. This window is too narrow for 80:20.');
  await page.setViewportSize({ width: 1700, height: 900 });
  await page.waitForTimeout(80);
  check('limit: the status line follows the window width', (await note.textContent()) === 'Using 80:20 in this window.');
  await ctx.close();
}

// A narrow video side: the player shrinks with it instead of sticking out
{
  const { ctx, page } = await setup({ width: 1100, height: 700, store: { ...ON, 'ytc.watchSplit': 50 } });
  const l = await layout(page);
  check('50:50 in a small window: the player shrinks below YouTube\'s minimum and stays inside its column',
    near(l.side, 550) && near(l.player, l.primary - 16) && l.player < 640 && l.overflow === 0, show(l));
  await ctx.close();
}

// Theater mode: the columns below the player are split, the player container is left alone
{
  const { ctx, page } = await setup({ store: { ...ON, 'ytc.watchSplit': 60, 'ytc.watchSplitFill': true }, attrs: { theater: true } });
  const l = await layout(page);
  const outer = await page.evaluate(() => {
    const c = getComputedStyle(document.getElementById('player-container-outer'));
    return `${c.minWidth} ${c.maxWidth}`;
  });
  check('theater: the two columns still get the split', near(l.side, 680), show(l));
  check('theater: the player container keeps YouTube\'s own limits', outer === '640px 800px', outer);
  await ctx.close();
}

// Fullscreen and one column: nothing changes
{
  const { ctx, page } = await setup({ store: { ...ON, 'ytc.watchSplit': 60 }, attrs: { fullscreen: true } });
  const l = await layout(page);
  check('fullscreen: the page keeps its own widths', near(l.row, 1500) && near(l.side, 418), show(l));
  await ctx.close();
}
{
  const { ctx, page } = await setup({ width: 900, height: 700, store: { ...ON, 'ytc.watchSplit': 60 }, attrs: { 'is-two-columns_': false } });
  const native = await page.evaluate(() => document.getElementById('secondary').getBoundingClientRect().width);
  check('one column: the sidebar is not resized', near(native, 900), String(native));
  await openWatchPage(page);
  check('one column: the status line says the split is not used',
    (await page.locator('#ytc-split-note').textContent()) === 'Not used. This window shows one column.');
  await ctx.close();
}

// Off the watch page: no resize event, and the status line still works from the window width
{
  const { ctx, page } = await setup({ store: { ...ON, 'ytc.watchSplit': 60 }, path: '/' });
  check('off /watch: no resize event is sent', (await page.evaluate(() => window.__resizes)) === 0);
  await openWatchPage(page);
  check('off /watch: the status line is worked out from the window width',
    (await page.locator('#ytc-split-note').textContent()) === 'Using 60:40 in this window.');
  await ctx.close();
}

// Auto off the watch page: no ratio to name
{
  const { ctx, page } = await setup({ store: { ...ON }, path: '/' });
  await openWatchPage(page);
  check('off /watch at Auto: the status line only says the widths are YouTube\'s',
    (await page.locator('#ytc-split-note').textContent()) === 'YouTube\'s own widths.');
  await ctx.close();
}

// Backup: the three settings are exported and imported, and a value outside the list is skipped
{
  const { ctx, page } = await setup({ store: { ...ON, 'ytc.watchSplit': 65, 'ytc.watchSplitFill': true } });
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Settings').cb());
  await page.waitForTimeout(60);
  await page.locator('#ytc-panel button', { hasText: 'Backup' }).first().click();
  await page.waitForTimeout(60);
  await page.getByRole('button', { name: /^Export/ }).click();
  await page.waitForTimeout(80);
  await page.click('#ytc-export-copy');
  await page.waitForTimeout(80);
  const exported = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
  check('Backup Export: contains the three settings',
    exported.settings.watchSplitOn === true && exported.settings.watchSplit === 65 && exported.settings.watchSplitFill === true, show(exported.settings));

  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.waitForTimeout(60);
  await page.getByRole('button', { name: /^Import/ }).click();
  await page.waitForTimeout(80);
  await page.locator('#ytc-backup').fill(JSON.stringify({
    script: 'youtube-custom-collection',
    format: 1,
    settings: { watchSplitOn: true, watchSplit: 62, watchSplitFill: false },
  }));
  await page.locator('#ytc-import').click();
  await page.waitForTimeout(80);
  const store = await page.evaluate(() => window.__store);
  check('Backup Import: applies the switches and skips a split that is not one of the steps',
    store['ytc.watchSplitOn'] === true && store['ytc.watchSplitFill'] === false && store['ytc.watchSplit'] !== 62, show(store));
  await page.locator('#ytc-backup').fill(JSON.stringify({ script: 'youtube-custom-collection', format: 1, settings: { watchSplit: 'auto' } }));
  await page.locator('#ytc-import').click();
  await page.waitForTimeout(80);
  check('Backup Import: accepts Auto', (await page.evaluate(() => window.__store['ytc.watchSplit'])) === 'auto');
  await ctx.close();
}

await browser.close();
server.close();
console.log(failures ? `\n${failures} failure(s)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
