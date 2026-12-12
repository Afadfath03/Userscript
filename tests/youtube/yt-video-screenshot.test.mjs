import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const COLLECTION = readFileSync(scriptPath('youtube-custom-collection.user.js'), 'utf8');

const FIXTURE = `<!doctype html><html><head><title>Sample: Video / Test? - YouTube</title></head><body>
  <ytd-watch-metadata><h1><yt-formatted-string>Sample: Video / Test?</yt-formatted-string></h1></ytd-watch-metadata>
  <input id="search-box" type="text">
  <div id="movie_player">
    <video id="v" class="html5-main-video" muted playsinline></video>
    <div class="ytp-chrome-bottom">
      <div class="ytp-right-controls">
        <button class="ytp-button ytp-settings-button">Settings</button>
      </div>
    </div>
  </div>
</body></html>`;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(FIXTURE);
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ headless: true });
let failures = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${extra ? ` (${extra})` : ''}`);
  if (!ok) failures++;
};

async function setup(store = {}) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(`no page error (${e.message})`, false));
  await page.addInitScript((initStore) => {
    window.__store = { ...initStore };
    window.__menu = [];
    window.__downloads = [];
    window.__clipWrites = [];
    window.__clipBlock = false;
    window.__ctxFilters = [];
    window.__lastBlob = null;
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = v; };
    window.GM_deleteValue = (k) => { delete window.__store[k]; };
    window.GM_listValues = () => Object.keys(window.__store);
    window.GM_registerMenuCommand = (name, cb) => { window.__menu.push({ name, cb }); return window.__menu.length; };
    window.GM_unregisterMenuCommand = () => {};
    window.GM_info = { script: { version: '8.14' } };
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);

    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.download) {
        window.__downloads.push({ download: this.download, href: this.href });
        return;
      }
      return origClick.call(this);
    };

    const origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type) {
      const c = origGetContext.call(this, type);
      if (type === '2d' && c) {
        const origDraw = c.drawImage.bind(c);
        c.drawImage = function (...args) {
          window.__ctxFilters.push(c.filter);
          // Mock video element has no real stream; skip native drawImage so canvas stays untainted
          if (args[0] && args[0].tagName === 'VIDEO') return;
          return origDraw(...args);
        };
      }
      return c;
    };

    HTMLCanvasElement.prototype.toBlob = function (cb, mime = 'image/png', quality) {
      window.__lastBlob = { mime, quality, width: this.width, height: this.height };
      cb(new Blob(['fake-img'], { type: mime }));
    };

    window.ClipboardItem = function (items) { this.items = items; };
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        write: async (items) => {
          if (window.__clipBlock) throw new Error('blocked');
          window.__clipWrites.push(items);
        },
      },
    });
  }, store);
  await page.goto(`${base}/watch?v=vidSHOT1234`);
  await page.evaluate(() => {
    const v = document.getElementById('v');
    Object.defineProperty(v, 'readyState', { configurable: true, get: () => 4 });
    Object.defineProperty(v, 'videoWidth', { configurable: true, get: () => 1920 });
    Object.defineProperty(v, 'videoHeight', { configurable: true, get: () => 1080 });
    Object.defineProperty(v, 'currentTime', { configurable: true, get: () => 83.4 });
  });
  await page.addScriptTag({ content: COLLECTION });
  await page.waitForTimeout(150);
  return { ctx, page };
}

try {
  // 1. Default off state: no button, dependent settings disabled in place
  const { ctx, page } = await setup();
  check('default off: no screenshot button in player controls',
    await page.evaluate(() => !document.getElementById('ytc-shot-btn')));

  await page.evaluate(() => window.__menu[0].cb());
  await page.waitForTimeout(60);
  await page.locator('#ytc-panel').getByRole('button', { name: /Playback Custom/ }).click();
  await page.waitForTimeout(60);
  const rowText = await page.locator('#ytc-panel').getByRole('button', { name: /Video Screenshot/ }).textContent();
  check('default off: Playback Custom row summary reads Off', rowText.includes('Off'), rowText);

  await page.locator('#ytc-panel').getByRole('button', { name: /Video Screenshot/ }).click();
  await page.waitForTimeout(60);
  const disabledWhileOff = await page.evaluate(() => {
    const panel = document.getElementById('ytc-panel');
    const selects = [...panel.querySelectorAll('select')];
    const toggles = [...panel.querySelectorAll('button[aria-pressed]')].slice(1);
    return selects.length === 2 && selects.every((s) => s.disabled) && toggles.length === 3 && toggles.every((b) => b.disabled);
  });
  check('default off: Action, Format, button, shortcut, and filter controls are disabled in place', disabledWhileOff);

  // 2. Enable Video Screenshot: button mounts before Reload Buffer / Video Filter / Settings
  await page.locator('#ytc-panel button[aria-pressed]').first().click();
  await page.waitForTimeout(80);
  const mounted = await page.evaluate(() => {
    const btn = document.getElementById('ytc-shot-btn');
    const right = document.querySelector('#movie_player .ytp-right-controls');
    const idxShot = [...right.children].indexOf(btn);
    const idxSet = [...right.children].indexOf(right.querySelector('.ytp-settings-button'));
    return Boolean(btn) && idxShot >= 0 && idxShot < idxSet;
  });
  check('enabled: screenshot button mounts in player controls before Settings', mounted);

  // Close panel and click player button -> downloads PNG with sanitized filename
  await page.keyboard.press('Escape');
  await page.waitForTimeout(40);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(40);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(60);

  await page.click('#ytc-shot-btn');
  await page.waitForTimeout(60);
  const pngState = await page.evaluate(() => ({
    dl: window.__downloads.at(-1),
    blob: window.__lastBlob,
    toast: document.getElementById('ytc-shot-toast')?.textContent,
    filter: window.__ctxFilters.at(-1),
  }));
  check('download PNG: saves full-res PNG with sanitized filename and shows toast',
    pngState.dl?.download === 'Sample_Video_Test_01-23.png' &&
    pngState.blob?.mime === 'image/png' &&
    pngState.blob?.width === 1920 && pngState.blob?.height === 1080 &&
    pngState.toast === 'Screenshot saved' &&
    pngState.filter === 'none', JSON.stringify(pngState));

  // 3. Switch Format to WebP and JPEG
  await page.evaluate(() => { window.__store['ytc.screenshotFormat'] = 'webp'; });
  await page.click('#ytc-shot-btn');
  await page.waitForTimeout(60);
  const webpState = await page.evaluate(() => ({ dl: window.__downloads.at(-1), blob: window.__lastBlob }));
  check('download WebP: uses image/webp @ 0.92 and .webp extension',
    webpState.dl?.download === 'Sample_Video_Test_01-23.webp' && webpState.blob?.mime === 'image/webp' && webpState.blob?.quality === 0.92,
    JSON.stringify(webpState));

  await page.evaluate(() => { window.__store['ytc.screenshotFormat'] = 'jpeg'; });
  await page.click('#ytc-shot-btn');
  await page.waitForTimeout(60);
  const jpegState = await page.evaluate(() => ({ dl: window.__downloads.at(-1), blob: window.__lastBlob }));
  check('download JPEG: uses image/jpeg @ 0.92 and .jpg extension',
    jpegState.dl?.download === 'Sample_Video_Test_01-23.jpg' && jpegState.blob?.mime === 'image/jpeg' && jpegState.blob?.quality === 0.92,
    JSON.stringify(jpegState));

  // 4. Copy to clipboard + fallback when blocked
  await page.evaluate(() => { window.__store['ytc.screenshotAction'] = 'copy'; });
  await page.click('#ytc-shot-btn');
  await page.waitForTimeout(60);
  const copyOk = await page.evaluate(() => ({
    writes: window.__clipWrites.length,
    mime: window.__lastBlob?.mime,
    toast: document.getElementById('ytc-shot-toast')?.textContent,
  }));
  check('copy to clipboard: writes image/png and shows Screenshot copied toast',
    copyOk.writes === 1 && copyOk.mime === 'image/png' && copyOk.toast === 'Screenshot copied', JSON.stringify(copyOk));

  await page.evaluate(() => { window.__clipBlock = true; });
  const dlBefore = await page.evaluate(() => window.__downloads.length);
  await page.click('#ytc-shot-btn');
  await page.waitForTimeout(60);
  const copyFallback = await page.evaluate(() => ({
    count: window.__downloads.length,
    dl: window.__downloads.at(-1)?.download,
    toast: document.getElementById('ytc-shot-toast')?.textContent,
  }));
  check('copy fallback: downloads PNG when clipboard is blocked',
    copyFallback.count === dlBefore + 1 && copyFallback.dl === 'Sample_Video_Test_01-23.png' &&
    copyFallback.toast === 'Clipboard blocked, downloaded PNG', JSON.stringify(copyFallback));

  // 5. Include Video Filter passes active Video Filter (video.style.filter) to ctx.filter
  await page.evaluate(() => {
    window.__store['ytc.screenshotAction'] = 'download';
    window.__store['ytc.screenshotFormat'] = 'png';
    window.__store['ytc.screenshotFilter'] = true;
    window.__store['ytc.vfGlobal'] = { contrast: 120, saturation: 130 };
    document.dispatchEvent(new Event('ytc-change'));
  });
  await page.waitForTimeout(60);
  await page.click('#ytc-shot-btn');
  await page.waitForTimeout(60);
  const filterUsed = await page.evaluate(() => window.__ctxFilters.at(-1));
  check('include video filter: applies active Video Filter to canvas context',
    filterUsed.includes('contrast') && filterUsed.includes('saturate'), filterUsed);

  // 6. Shift+S hotkey captures frame and ignores editable inputs
  const beforeHot = await page.evaluate(() => window.__downloads.length);
  await page.keyboard.press('Shift+S');
  await page.waitForTimeout(60);
  const afterHot = await page.evaluate(() => window.__downloads.length);
  check('hotkey Shift+S: triggers capture on /watch', afterHot === beforeHot + 1);

  await page.focus('#search-box');
  await page.keyboard.press('Shift+S');
  await page.waitForTimeout(60);
  const afterInput = await page.evaluate(() => window.__downloads.length);
  check('hotkey Shift+S: ignored when typing inside input', afterInput === afterHot);

  // 7. Ad guard refuses capture during .ad-showing
  await page.evaluate(() => {
    document.getElementById('search-box').blur();
    document.getElementById('movie_player').classList.add('ad-showing');
  });
  await page.click('#ytc-shot-btn');
  await page.waitForTimeout(60);
  const adState = await page.evaluate(() => ({
    count: window.__downloads.length,
    toast: document.getElementById('ytc-shot-toast')?.textContent,
  }));
  check('ad guard: blocks capture during .ad-showing with toast',
    adState.count === afterInput && adState.toast === 'Screenshot unavailable during ads', JSON.stringify(adState));

  // 8. Disabling screenshotOn removes button
  await page.evaluate(() => {
    window.__store['ytc.screenshotOn'] = false;
    document.dispatchEvent(new Event('ytc-change'));
  });
  await page.waitForTimeout(60);
  check('disable: removes screenshot button from player controls',
    await page.evaluate(() => !document.getElementById('ytc-shot-btn')));

  await ctx.close();
} finally {
  await browser.close();
  server.close();
}

if (failures) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log('\nall checks passed');
