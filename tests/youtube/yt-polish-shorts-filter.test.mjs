// PRD 01. Panel Polish and Shorts Filter: value color, footer hover, red destructive rows,
// slider fill, popover above the progress bar, controls kept visible, and the global filter on Shorts.
import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const COLLECTION = readFileSync(scriptPath('youtube-custom-collection.user.js'), 'utf8');

const WATCH = `<!doctype html><html><head><style>
  body{margin:0}
  #movie_player{position:relative;width:960px;height:540px;background:#000}
  #movie_player video{width:100%;height:100%}
  .ytp-chrome-bottom{position:absolute;left:12px;right:12px;bottom:0;height:72px;transition:none}
  .ytp-progress-bar-container{position:absolute;left:0;right:0;top:0;height:16px}
  .ytp-right-controls{position:absolute;right:0;bottom:0;height:48px;display:flex}
  .ytp-button{width:48px;height:48px}
  .ytp-autohide .ytp-chrome-bottom,.ytp-autohide .ytp-gradient-bottom{opacity:0}
</style></head><body>
  <div id="movie_player" class="html5-video-player">
    <video id="v" muted playsinline></video>
    <div class="ytp-gradient-bottom"></div>
    <div class="ytp-chrome-bottom">
      <div class="ytp-progress-bar-container"></div>
      <div class="ytp-right-controls">
        <button class="ytp-button ytp-settings-button" aria-label="Settings"></button>
        <button class="ytp-button ytp-fullscreen-button" aria-label="Full screen"></button>
      </div>
    </div>
  </div>
</body></html>`;

const SHORTS = `<!doctype html><html><body>
  <ytd-shorts>
    <ytd-reel-video-renderer id="r0" is-active><div id="shorts-player" class="html5-video-player"><video id="s0" muted playsinline></video></div></ytd-reel-video-renderer>
    <ytd-reel-video-renderer id="r1"><div class="html5-video-player"><video id="s1" muted playsinline></video></div></ytd-reel-video-renderer>
  </ytd-shorts>
</body></html>`;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(req.url.startsWith('/shorts/') ? SHORTS : WATCH);
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ headless: true });
let failures = 0;
const check = (name, ok) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}`);
  if (!ok) failures++;
};

async function setup(store = {}, { path = '/watch?v=abc12345', dark = false, panel = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(`no page error (${e.message})`, false));
  await page.addInitScript(({ initStore, dark }) => {
    window.__store = JSON.parse(JSON.stringify(initStore));
    window.__menu = [];
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = v; };
    window.GM_deleteValue = (k) => { delete window.__store[k]; };
    window.GM_listValues = () => Object.keys(window.__store);
    window.GM_registerMenuCommand = (name, cb) => { window.__menu.push({ name, cb }); return window.__menu.length; };
    window.GM_unregisterMenuCommand = () => {};
    window.GM_info = { script: { version: '8.1' } };
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
    if (dark) document.addEventListener('DOMContentLoaded', () => document.documentElement.setAttribute('dark', ''));
  }, { initStore: store, dark });
  await page.goto(`${base}${path}`);
  await page.addScriptTag({ content: COLLECTION });
  await page.waitForTimeout(150);
  if (panel) {
    await page.evaluate(() => window.__menu.find((m) => m.name === 'Settings').cb());
    await page.waitForTimeout(100);
  }
  return { ctx, page };
}
const go = async (page, ...names) => {
  for (const name of names) {
    await page.locator('#ytc-panel button', { hasText: name }).filter({ has: page.locator('.ytc-chevron') }).first().click();
    await page.waitForTimeout(80);
  }
};
const style = (loc, prop) => loc.evaluate((el, p) => getComputedStyle(el)[p], prop);
const RED = { light: 'rgb(204, 51, 41)', dark: 'rgb(224, 90, 82)' };

// 1. A default value on an enabled row reads like a changed one; only disabled rows are dimmed
{
  const { ctx, page } = await setup({ 'ytc.behavior': 'wait' });
  await go(page, 'Playback Custom', 'Autoplay');
  const changed = page.getByLabel('When a video ends');
  const atDefault = page.getByLabel('Delay');
  check('default value is not shown as changed', !(await atDefault.evaluate((el) => el.classList.contains('is-changed'))));
  check('default and changed values share one color', (await style(changed, 'color')) === (await style(atDefault, 'color')));
  check('default and changed values share one weight', (await style(changed, 'fontWeight')) === (await style(atDefault, 'fontWeight')));
  await page.getByRole('button', { name: /Back/ }).first().click();
  await page.waitForTimeout(80);
  await go(page, 'Buffer Recovery');
  const stall = page.locator('#ytc-panel .ytc-ctl', { hasText: 'Stall timeout' });
  check('a disabled row is still dimmed', (await stall.evaluate((el) => el.classList.contains('is-disabled'))) && Number(await style(stall, 'opacity')) < 0.5);
  await ctx.close();
}

// 2. The footer action bar stays still when its button is hovered; other rows keep their hover
{
  const { ctx, page } = await setup();
  await go(page, 'Playback Custom', 'Buffer Recovery');
  const foot = page.locator('#ytc-panel .ytc-foot');
  const panelBg = await style(page.locator('#ytc-panel'), 'backgroundColor');
  await foot.locator('button').hover();
  await page.waitForTimeout(60);
  check('footer bar keeps the panel background while its button is hovered', (await style(foot, 'backgroundColor')) === panelBg);
  check('footer bar shows no accent edge', (await style(foot, 'boxShadow')) === 'none');
  const toggleRow = page.locator('#ytc-panel button[aria-pressed]').first();
  await toggleRow.hover();
  await page.waitForTimeout(60);
  check('a normal row still lights up on hover', (await style(toggleRow, 'backgroundColor')) !== 'rgba(0, 0, 0, 0)');
  check('a normal row still shows the accent edge', (await style(toggleRow, 'boxShadow')).includes('inset'));
  await ctx.close();
}

// 3. Destructive rows are red before the first click, with a stronger tint while armed
for (const dark of [false, true]) {
  const theme = dark ? 'dark' : 'light';
  const { ctx, page } = await setup({ 'ytc.vfVideos': { vidAAA11111: { brightness: 120, at: 1 } } }, { dark });
  const hub = page.getByRole('button', { name: 'Reset all settings' });
  check(`${theme}: Reset all settings is red at rest`, (await style(hub, 'color')) === RED[theme]);
  check(`${theme}: Reset all settings has no fill at rest`, (await style(hub, 'backgroundColor')) === 'rgba(0, 0, 0, 0)');
  await hub.click();
  await page.waitForTimeout(60);
  const armed = page.getByRole('button', { name: 'Click again to reset all settings' });
  check(`${theme}: armed reset keeps red, turns bold and tinted`,
    (await style(armed, 'color')) === RED[theme] && Number(await style(armed, 'fontWeight')) >= 600 && (await style(armed, 'backgroundColor')) !== 'rgba(0, 0, 0, 0)');
  await page.mouse.move(0, 0);
  await go(page, 'Shorts Custom');
  check(`${theme}: module reset is red at rest`, (await style(page.getByRole('button', { name: 'Reset Shorts Custom' }), 'color')) === RED[theme]);
  await page.getByRole('button', { name: /Back/ }).first().click();
  await page.waitForTimeout(80);
  await go(page, 'Video Filter', 'Saved Videos');
  const clear = page.getByRole('button', { name: 'Clear all saved videos' });
  check(`${theme}: Clear all saved videos is red at rest`, (await style(clear, 'color')) === RED[theme]);
  await clear.click();
  await page.waitForTimeout(60);
  check(`${theme}: Clear all saved videos is armed in place`, await page.getByRole('button', { name: 'Click again to clear all saved videos' }).evaluate((el) => el.classList.contains('ytc-reset-armed')));
  await ctx.close();
}

// 4. Sliders fill from their default (the middle for Brightness) to their value, in Settings and in the popover
{
  const { ctx, page } = await setup({ 'ytc.vfGlobal': { brightness: 150 } });
  await go(page, 'Video Filter', 'Global Default');
  const range = page.locator('#ytc-vf-g-brightness');
  // The share of the track where the fill starts and ends
  const fill = (loc) => loc.evaluate((el) => ['--ytc-from', '--ytc-to'].map((name) => /\* ([\d.]+)\)/.exec(el.style.getPropertyValue(name))?.[1]).join('-'));
  check('settings slider uses the custom look', (await style(range, 'appearance')) === 'none');
  check('settings slider fill matches its value', (await fill(range)) === '0.5-0.75');
  await range.evaluate((el) => { el.value = '50'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  check('settings slider fill follows dragging', (await fill(range)) === '0.25-0.5');
  // Letting go stores the value, so the popover shows it whatever redraws in between
  await range.evaluate((el) => el.dispatchEvent(new Event('change', { bubbles: true })));
  await page.click('#ytc-panel .ytc-close');
  await page.waitForTimeout(80);
  await page.click('#ytc-vf-btn');
  await page.waitForTimeout(120);
  const pop = page.locator('#ytc-vf-sl-brightness');
  check('popover slider uses the custom look', (await style(pop, 'appearance')) === 'none');
  check('popover slider fills the same way', (await fill(pop)) === '0.25-0.5');
  await ctx.close();
}

// 5. The popover clears the progress bar, and the controls stay visible while it is open
{
  const { ctx, page } = await setup({}, { panel: false });
  await page.click('#ytc-vf-btn');
  await page.waitForTimeout(120);
  const gap = await page.evaluate(() => {
    const pop = document.getElementById('ytc-vf-popover').getBoundingClientRect();
    const bar = document.querySelector('.ytp-progress-bar-container').getBoundingClientRect();
    return bar.top - pop.bottom;
  });
  check(`popover sits above the progress bar (gap ${gap}px)`, gap >= 6 && gap <= 10);
  await page.evaluate(() => document.getElementById('movie_player').classList.add('ytp-autohide'));
  await page.waitForTimeout(60);
  check('controls stay visible under autohide while the popover is open', (await style(page.locator('.ytp-chrome-bottom'), 'opacity')) === '1');
  check('bottom gradient stays visible too', (await style(page.locator('.ytp-gradient-bottom'), 'opacity')) === '1');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(80);
  check('autohide works again once the popover closes', (await style(page.locator('.ytp-chrome-bottom'), 'opacity')) === '0');
  await ctx.close();
}

// 6. Use filter in Shorts: off by default, Global Default until Shorts have their own, follows the active Short
{
  const store = { 'ytc.vfGlobal': { brightness: 120 }, 'ytc.vfVideos': { abc12345: { brightness: 50, at: 1 } } };
  const filterOf = (page, id) => page.evaluate((i) => document.getElementById(i).style.filter, id);

  let { ctx, page } = await setup(store, { path: '/shorts/abc12345', panel: false });
  check('off by default: the Short has no filter', (await filterOf(page, 's0')) === '');
  await ctx.close();

  ({ ctx, page } = await setup({ ...store, 'ytc.vfShorts': true }, { path: '/shorts/abc12345', panel: false }));
  check('on: the active Short gets the global filter', (await filterOf(page, 's0')).includes('brightness(120%)'));
  check('on: the per-video override is ignored on Shorts', !(await filterOf(page, 's0')).includes('brightness(50%)'));
  check('on: the next Short has no filter yet', (await filterOf(page, 's1')) === '');
  check('on: the player button of the watch page does not show on Shorts, and no popover opens by itself', await page.evaluate(() => !document.getElementById('ytc-vf-btn') && !document.getElementById('ytc-vf-popover')));
  await page.evaluate(() => { document.getElementById('r0').removeAttribute('is-active'); document.getElementById('r1').setAttribute('is-active', ''); });
  await page.waitForTimeout(150);
  check('swipe: the filter moves to the new active Short', (await filterOf(page, 's1')).includes('brightness(120%)') && (await filterOf(page, 's0')) === '');
  await page.evaluate(() => document.querySelector('#r1 .html5-video-player').classList.add('ad-showing'));
  await page.waitForTimeout(150);
  check('ad: the filter is suspended', (await filterOf(page, 's1')) === '');
  await page.evaluate(() => document.querySelector('#r1 .html5-video-player').classList.remove('ad-showing'));
  await page.waitForTimeout(150);
  check('ad over: the filter comes back', (await filterOf(page, 's1')).includes('brightness(120%)'));
  await page.evaluate(() => { window.__store['ytc.vfGlobal'] = { brightness: 140 }; document.dispatchEvent(new Event('ytc-change')); });
  await page.waitForTimeout(60);
  check('a Global Default change reaches the playing Short', (await filterOf(page, 's1')).includes('brightness(140%)'));
  await page.evaluate(() => { window.__store['ytc.vfShorts'] = false; document.dispatchEvent(new Event('ytc-change')); });
  await page.waitForTimeout(60);
  check('turning it off clears the filter', (await filterOf(page, 's1')) === '' && (await filterOf(page, 's0')) === '');
  await page.evaluate(() => { window.__store['ytc.vfShorts'] = true; window.__store['ytc.videoFilterOn'] = false; document.dispatchEvent(new Event('ytc-change')); });
  await page.waitForTimeout(60);
  check('module off clears the filter', (await filterOf(page, 's1')) === '');
  await ctx.close();
}

// 7. The toggle sits on the Shorts Default page, which follows Enabled, and Reset Video Filter clears it
{
  const { ctx, page } = await setup();
  await go(page, 'Video Filter');
  const order = await page.evaluate(() => [...document.querySelectorAll('#ytc-panel .ytc-group button')].map((b) => b.firstChild.textContent.trim().split('\n')[0]));
  check('Shorts Default comes right after Global Default', /^Global Default/.test(order[0]) && /^Shorts Default/.test(order[1]));
  await page.getByRole('button', { name: /^Shorts Default/ }).click();
  await page.waitForTimeout(60);
  const toggle = page.getByRole('button', { name: /Use filter in Shorts/ });
  check('toggle is off by default', (await toggle.getAttribute('aria-pressed')) === 'false');
  check('toggle has its sub-note', (await toggle.textContent()).includes('Adds a Filter button to Shorts.'));
  await toggle.click();
  await page.waitForTimeout(60);
  check('clicking stores ytc.vfShorts', (await page.evaluate(() => window.__store['ytc.vfShorts'])) === true);
  await page.getByRole('button', { name: /Back/ }).first().click();
  await page.waitForTimeout(60);
  await page.getByRole('button', { name: 'Enabled' }).click();
  await page.waitForTimeout(60);
  check('Shorts Default is disabled while the module is off', await page.getByRole('button', { name: /^Shorts Default/ }).isDisabled());
  await page.getByRole('button', { name: 'Enabled' }).click();
  await page.waitForTimeout(60);
  await page.getByRole('button', { name: 'Reset Video Filter' }).click();
  await page.getByRole('button', { name: 'Click again to reset Video Filter' }).click();
  await page.waitForTimeout(60);
  check('Reset Video Filter clears ytc.vfShorts', await page.evaluate(() => !('ytc.vfShorts' in window.__store)));
  await ctx.close();
}

await browser.close();
server.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
