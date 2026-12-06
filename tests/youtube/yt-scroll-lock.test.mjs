import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const CASES = [
  { file: 'youtube-custom-collection.user.js', menu: 'Settings', backdrop: '#ytc-backdrop', scroller: '#ytc-panel' },
  { file: 'youtube-general-custom.user.js', menu: 'Settings', backdrop: '#ytgc-backdrop', scroller: '#ytgc-panel .ytp-body' },
  { file: 'youtube-playback-custom.user.js', menu: 'Settings', backdrop: '#ytpc-backdrop', scroller: '#ytpc-panel .ytp-body' },
  { file: 'youtube-playlist-tools.user.js', menu: 'Settings', backdrop: '#ytpt-cfg-backdrop', scroller: '#ytpt-cfg-panel .ytp-body' },
  { file: 'youtube-quiet-page.user.js', menu: 'Settings', backdrop: '#ytqp-backdrop', scroller: '#ytqp-panel .ytp-body' },
  { file: 'youtube-shorts-custom.user.js', menu: 'Settings', backdrop: '#ytsc-backdrop', scroller: '#ytsc-panel .ytp-body' },
  { file: 'youtube-video-filter.user.js', menu: 'Settings', backdrop: '#ytvf-backdrop', scroller: '#ytvf-panel .ytp-body' },
];

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end('<!doctype html><html><body style="height:3000px"><button id="trigger">open</button></body></html>');
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ headless: true });
let failures = 0;
const check = (name, ok) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}`);
  if (!ok) failures++;
};

async function runCase(c) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(`${c.file}: no page error (${e.message})`, false));

  await page.addInitScript(() => {
    window.__store = {};
    window.__menu = [];
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = v; };
    window.GM_deleteValue = (k) => { delete window.__store[k]; };
    window.GM_registerMenuCommand = (name, cb) => { window.__menu.push({ name, cb }); return window.__menu.length; };
    window.GM_unregisterMenuCommand = () => {};
    window.GM_setClipboard = () => {};
    window.GM_info = { script: { version: 'test' } };
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
  });

  await page.goto(`${base}/watch?v=abc`);
  await page.evaluate(() => {
    document.documentElement.style.overflow = 'auto';
    document.body.style.overflow = 'auto';
  });
  await page.addScriptTag({ content: readFileSync(scriptPath(c.file), 'utf8') });
  await page.waitForTimeout(120);

  const openMenu = (label) => page.evaluate((name) => {
    const item = window.__menu.find((m) => m.name === name);
    if (!item) throw new Error(`Menu not found: ${name}`);
    item.cb();
  }, label);

  const scrollState = () => page.evaluate(() => ({
    rootOverflow: document.documentElement.style.overflow,
    bodyOverflow: document.body.style.overflow,
    rootPadRight: document.documentElement.style.paddingRight,
  }));

  await openMenu(c.menu);
  await page.waitForTimeout(80);
  const locked = await scrollState();
  check(`${c.file}: locks host scroll when modal opens`, locked.rootOverflow === 'hidden' && locked.bodyOverflow === 'hidden');
  const focusedContainer = await page.evaluate((sel) => {
    const panel = document.querySelector(sel)?.closest('[role="dialog"]');
    return Boolean(panel && document.activeElement === panel);
  }, c.scroller);
  check(`${c.file}: focuses dialog container without highlighting top button`, focusedContainer);

  const overscroll = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    return el ? getComputedStyle(el).overscrollBehaviorY : '';
  }, c.scroller);
  check(`${c.file}: scroller sets overscroll-behavior: contain`, overscroll === 'contain');

  await page.keyboard.press('Escape');
  await page.waitForTimeout(60);
  const afterEsc = await scrollState();
  check(`${c.file}: Escape restores prior inline overflow and padding`, afterEsc.rootOverflow === 'auto' && afterEsc.bodyOverflow === 'auto' && afterEsc.rootPadRight === '');

  // Re-open twice in a row (must stay balanced) and close via backdrop mousedown
  await openMenu(c.menu);
  await page.waitForTimeout(60);
  await openMenu(c.menu);
  await page.waitForTimeout(60);
  await page.evaluate((sel) => {
    const bd = document.querySelector(sel);
    bd.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  }, c.backdrop);
  await page.waitForTimeout(60);
  const afterBackdrop = await scrollState();
  check(`${c.file}: backdrop close after re-open restores scroll cleanly`, afterBackdrop.rootOverflow === 'auto' && afterBackdrop.bodyOverflow === 'auto' && afterBackdrop.rootPadRight === '');

  // Non-blocking Reapply Settings Now overlay must never lock page scroll
  const hasReapplyNow = await page.evaluate(() => window.__menu.some((m) => m.name === 'Reapply Settings Now'));
  if (hasReapplyNow) {
    await openMenu('Reapply Settings Now');
    await page.waitForTimeout(80);
    const duringOverlay = await scrollState();
    check(`${c.file}: Reapply Settings Now floating overlay does not lock page scroll`, duringOverlay.rootOverflow === 'auto' && duringOverlay.bodyOverflow === 'auto');
  }

  await ctx.close();
}

for (const c of CASES) {
  await runCase(c);
}

await browser.close();
server.close();
console.log(failures ? `\n${failures} failure(s)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
