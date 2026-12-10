// Panel polish from the UI audit: reset rows, disabled toggles, stepper and expander symbols, bookmark tab counts
import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const COLLECTION = readFileSync(scriptPath('youtube-custom-collection.user.js'), 'utf8');
const FIXTURE = '<!doctype html><html><body><div id="movie_player"><video id="v" muted playsinline></video></div></body></html>';

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(FIXTURE);
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ headless: true });
let failures = 0;
const check = (name, ok) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}`);
  if (!ok) failures++;
};

async function setup(store = {}, dark = false) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(`no page error (${e.message})`, false));
  await page.addInitScript(({ initStore, dark }) => {
    window.__store = { ...initStore };
    window.__menu = [];
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = v; };
    window.GM_deleteValue = (k) => { delete window.__store[k]; };
    window.GM_listValues = () => Object.keys(window.__store);
    window.GM_registerMenuCommand = (name, cb) => { window.__menu.push({ name, cb }); return window.__menu.length; };
    window.GM_unregisterMenuCommand = () => {};
    window.GM_info = { script: { version: '8.0' } };
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
    if (dark) document.addEventListener('DOMContentLoaded', () => document.documentElement.setAttribute('dark', ''));
  }, { initStore: store, dark });
  await page.goto(`${base}/watch?v=abc12345`);
  await page.addScriptTag({ content: COLLECTION });
  await page.waitForTimeout(150);
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Settings').cb());
  await page.waitForTimeout(100);
  return { ctx, page };
}
const go = async (page, ...names) => {
  for (const name of names) {
    await page.locator('#ytc-panel button', { hasText: name }).filter({ has: page.locator('.ytc-chevron') }).first().click();
    await page.waitForTimeout(80);
  }
};
const RED = ['rgb(204, 51, 41)', 'rgb(224, 90, 82)'];

// 1. Reset rows: red with an icon at rest, red and bold while armed, in both themes
for (const dark of [false, true]) {
  const theme = dark ? 'dark' : 'light';
  const { ctx, page } = await setup({}, dark);
  const hub = page.getByRole('button', { name: 'Reset all settings' });
  const rest = await hub.evaluate((el) => ({ icon: !!el.querySelector('svg[aria-hidden="true"]'), cls: el.className, color: getComputedStyle(el).color, text: el.textContent }));
  check(`${theme}: hub reset has a hidden icon and plain text`, rest.icon && rest.cls === 'ytc-reset' && rest.text === 'Reset all settings');
  check(`${theme}: hub reset is red at rest`, rest.color === (dark ? RED[1] : RED[0]));
  await hub.click();
  await page.waitForTimeout(60);
  const armed = await page.getByRole('button', { name: 'Click again to reset all settings' }).evaluate((el) => ({ icon: !!el.querySelector('svg'), color: getComputedStyle(el).color, weight: getComputedStyle(el).fontWeight }));
  check(`${theme}: armed hub reset keeps the icon, turns red and bold`, armed.icon && armed.color === (dark ? RED[1] : RED[0]) && Number(armed.weight) >= 600);
  await go(page, 'General Custom');
  const mod = await page.getByRole('button', { name: 'Reset General Custom' }).evaluate((el) => !!el.querySelector('svg') && el.classList.contains('ytc-reset'));
  check(`${theme}: module reset uses the same row`, mod);
  await ctx.close();
}

// 2. A disabled toggle that is on shows a grey track, the knob stays on
{
  const { ctx, page } = await setup({ 'ytc.shortsAutoAdvance': false, 'ytc.shortsPauseAdvanceComments': true });
  await go(page, 'Shorts Custom', 'Playback & Hotkeys');
  const row = page.locator('#ytc-panel button.is-disabled', { hasText: 'Pause while comments open' });
  const off = await row.evaluate((el) => ({ pressed: el.getAttribute('aria-pressed'), bg: getComputedStyle(el.querySelector('.ytc-switch')).backgroundColor }));
  const on = await page.getByRole('button', { name: /Loop Short/ }).evaluate((el) => getComputedStyle(el.querySelector('.ytc-switch')).backgroundColor);
  check('disabled toggle keeps its saved value', off.pressed === 'true');
  check('disabled toggle track is grey, not the on color', off.bg !== on && /128, 128, 128/.test(off.bg));
  await ctx.close();
}

// 3. Stepper and expander use allowed symbols, the expander rotates when open
{
  const { ctx, page } = await setup();
  await go(page, 'General Custom', 'Custom Grid');
  check('stepper decrease shows an ASCII hyphen', (await page.getByRole('button', { name: 'Decrease videos per row' }).textContent()) === '-');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.waitForTimeout(80);
  await go(page, 'Backup', 'Export');
  const exp = page.getByRole('button', { name: 'Details for General Custom' });
  check('expander shows the allowed chevron', (await exp.textContent()) === '›');
  const before = await exp.evaluate((el) => getComputedStyle(el).transform);
  await exp.click();
  await page.waitForTimeout(250);
  const after = await exp.evaluate((el) => ({ t: getComputedStyle(el).transform, e: el.getAttribute('aria-expanded'), text: el.textContent }));
  check('open expander rotates and keeps the same character', after.e === 'true' && after.t !== before && after.t !== 'none' && after.text === '›');
  await ctx.close();
}

// 4. Bookmark tabs show the count as a badge and keep a readable name
{
  const { ctx, page } = await setup({ 'ytc.bookmarksOn': true });
  await go(page, 'Playback Custom', 'Video Bookmarks', 'Show video bookmarks');
  const tabs = await page.evaluate(() => [...document.querySelectorAll('#ytc-panel .ytc-bm-tab')].map((t) => ({ name: t.getAttribute('aria-label'), badge: t.querySelector('.ytc-bm-tcnt')?.textContent, hidden: t.querySelector('.ytc-bm-tcnt')?.getAttribute('aria-hidden') })));
  check('tab badges show bare numbers', tabs.length === 2 && tabs.every((t) => t.badge === '0' && t.hidden === 'true'));
  check('tab names spell out the count', tabs[0]?.name === 'This video, 0 bookmarks' && tabs[1]?.name === 'All videos, 0 videos');
  check('tab is still found by its label', (await page.getByRole('tab', { name: /This video/ }).count()) === 1);
  await ctx.close();
}

// 5. The Shorts preview pill uses the allowed loop symbol
{
  const { ctx, page } = await setup();
  await go(page, 'Shorts Custom', 'Player Bar & Overlay');
  const text = await page.locator('#ytc-panel .ytc-pv-pill').first().textContent();
  check('preview pill uses the allowed loop symbol', text.includes('↺') && !text.includes('↻'));
  await ctx.close();
}

// 6. Row labels name their control and work it like a toggle label: hand cursor, a click opens or focuses the control, no text selection
{
  const { ctx, page } = await setup();
  await go(page, 'Playback Custom', 'Video & Audio');
  const lab = page.locator('#ytc-panel .ytc-ctl > label.ytc-ctl-text', { hasText: 'Quality' });
  const style = await lab.evaluate((el) => ({ label: getComputedStyle(el).cursor, text: getComputedStyle(el.firstChild).cursor, select: getComputedStyle(el).userSelect }));
  check('dropdown label uses the hand cursor and cannot be selected', style.label === 'pointer' && style.text === 'pointer' && style.select === 'none');
  await lab.click();
  await page.waitForTimeout(80);
  check('clicking a dropdown label moves focus to the dropdown', await page.evaluate(() => document.activeElement?.id === 'ytc-ctl-quality'));
  check('the dropdown keeps its label as its name', (await page.getByRole('combobox', { name: 'Quality' }).count()) === 1);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.waitForTimeout(80);
  const toggle = await page.getByRole('button', { name: /Video & Audio/ }).evaluate((el) => getComputedStyle(el).cursor);
  check('navigation and toggle rows keep the hand cursor', toggle === 'pointer');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.waitForTimeout(80);
  await go(page, 'General Custom', 'Custom Grid');
  check('stepper label uses the hand cursor', await page.locator('#ytc-panel .ytc-ctl > .ytc-ctl-text', { hasText: 'Videos per row' }).evaluate((el) => getComputedStyle(el.firstChild).cursor === 'pointer'));
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.waitForTimeout(80);
  await go(page, 'Video Filter', 'Global Default');
  const mode = page.locator('#ytc-panel .ytc-vf-mode-row > label');
  await mode.click();
  await page.waitForTimeout(80);
  check('Video Filter Mode label works its dropdown too', await mode.evaluate((el) => getComputedStyle(el).cursor === 'pointer' && document.activeElement?.id === 'ytc-vf-g-mode'));
  await ctx.close();
}

await browser.close();
server.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
