import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(`<!doctype html><html><body>
    <div id="movie_player">
      <video></video>
      <div class="ytp-right-controls"><button class="ytp-settings-button"></button></div>
    </div>
    <div id="description-inline-expander"><button id="expand">more</button></div>
  </body></html>`);
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ headless: true });
let failures = 0;
const check = (name, ok) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}`);
  if (!ok) failures++;
};

async function makePage(initialStore = {}) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(`no page error (${e.message})`, false));
  await page.addInitScript((seed) => {
    window.__store = { ...seed };
    window.__menu = [];
    window.__quality = 'auto';
    window.__setQualityCalls = [];
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = v; };
    window.GM_deleteValue = (k) => { delete window.__store[k]; };
    window.GM_listValues = () => Object.keys(window.__store);
    let nextId = 0;
    window.GM_registerMenuCommand = (name, cb) => {
      const id = ++nextId;
      window.__menu.push({ id, name, cb });
      return id;
    };
    window.GM_unregisterMenuCommand = (id) => {
      window.__menu = window.__menu.filter((m) => m.id !== id);
    };
    window.GM_info = { script: { version: 'test' } };
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
  }, initialStore);
  await page.goto(`${base}/watch?v=dQw4w9WgXcQ`);
  await page.evaluate(() => {
    const p = document.getElementById('movie_player');
    p.getAvailableQualityLevels = () => ['hd1080', 'hd720', 'medium'];
    p.getPlaybackQuality = () => window.__quality;
    p.setPlaybackQualityRange = (q) => { window.__quality = q; window.__setQualityCalls.push(q); };
    p.setPlaybackQuality = (q) => { window.__quality = q; };
  });
  return { ctx, page };
}

// ---------- 1. youtube-custom-collection ----------
{
  const { ctx, page } = await makePage({ 'ytc.quality': 'hd1080' });
  await page.addScriptTag({ content: readFileSync(scriptPath('youtube-custom-collection.user.js'), 'utf8') });
  await page.waitForTimeout(950);

  const menu = await page.evaluate(() => window.__menu.map((m) => m.name));
  check('collection: menu ends with Reapply Settings and Reapply Settings Now',
    menu[menu.length - 2] === 'Reapply Settings' && menu[menu.length - 1] === 'Reapply Settings Now');

  // Simulate YouTube ABR drifting quality back to auto
  await page.evaluate(() => { window.__quality = 'auto'; });

  // Click Reapply Settings from menu -> should open full panel WITHOUT applying yet
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Reapply Settings').cb());
  await page.waitForTimeout(100);
  check('collection: Reapply Settings opens full panel with Why & How',
    (await page.locator('#ytc-panel h2').textContent()) === 'Reapply Settings' &&
    (await page.locator('#ytc-panel').textContent()).includes('Why settings can drift') &&
    (await page.locator('#ytc-panel').textContent()).includes('How Reapply works'));
  check('collection: Reapply Settings does NOT apply before clicking Reapply',
    (await page.evaluate(() => window.__quality)) === 'auto');
  check('collection: footer has only Reapply button before click (no Close, no Open Settings)',
    (await page.locator('#ytc-panel .ytc-ra-foot button').count()) === 1 &&
    (await page.locator('#ytc-panel .ytc-ra-foot button').first().textContent()) === 'Reapply');

  // Click Reapply inside panel -> applies and swaps footer to Close + Reapply again
  await page.locator('#ytc-panel .ytc-ra-btn.is-primary').click();
  await page.waitForTimeout(500);
  check('collection: clicking Reapply restores hd1080',
    (await page.evaluate(() => window.__quality)) === 'hd1080');
  const footBtns = await page.locator('#ytc-panel .ytc-ra-foot button').allTextContents();
  check('collection: footer swaps to Close + Reapply again after click',
    footBtns.length === 2 && footBtns[0] === 'Close' && footBtns[1] === 'Reapply again');
  check('collection: status banner updates to Settings applied',
    (await page.locator('#ytc-panel .ytc-ra-btitle').textContent()).includes('Settings applied'));

  // Close button closes panel
  await page.locator('#ytc-panel .ytc-ra-foot button', { hasText: 'Close' }).click();
  check('collection: Close button dismisses panel', (await page.locator('#ytc-panel').count()) === 0);

  // Open via Settings Hub -> Back arrow works
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Settings').cb());
  await page.waitForTimeout(80);
  await page.getByRole('button', { name: /Reapply Settings/ }).click();
  await page.waitForTimeout(80);
  check('collection: opening from Settings Hub shows Back button',
    (await page.locator('#ytc-panel .ytc-back').count()) === 1);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(80);
  check('collection: Escape from Settings sub-view returns to Hub',
    (await page.locator('#ytc-panel h2').textContent()) === 'YouTube: Custom Collection');
  await page.keyboard.press('Escape');

  // Reapply Settings Now -> immediate apply + compact floating overlay (no Why/How, no footer buttons)
  await page.evaluate(() => { window.__quality = 'auto'; });
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Reapply Settings Now').cb());
  await page.waitForTimeout(500);
  check('collection: Reapply Settings Now immediately restores hd1080',
    (await page.evaluate(() => window.__quality)) === 'hd1080');
  check('collection: Reapply Settings Now shows compact floating overlay without modal',
    (await page.locator('#ytc-ra-float').count()) === 1 &&
    (await page.locator('#ytc-panel').count()) === 0);
  const floatText = await page.locator('#ytc-ra-float').textContent();
  const floatRole = await page.locator('#ytc-ra-float').getAttribute('role');
  const floatAria = await page.locator('#ytc-ra-float').getAttribute('aria-label');
  check('collection: floating overlay uses role="region" and aria-label="Reapply Settings"',
    floatRole === 'region' && floatAria === 'Reapply Settings');
  check('collection: floating overlay has What list, page name and time without seconds, no Why/How, no footer buttons',
    floatText.includes('Settings applied') &&
    floatText.includes('Playback Custom') &&
    /Watch page \u00b7 \d\d:\d\d(?!:)/.test(floatText) && !floatText.includes('Page: ') &&
    !floatText.includes('Why settings can drift') &&
    (await page.locator('#ytc-ra-float button').count()) === 1);
  check('collection: floating overlay small lines are at least 12px', await page.evaluate(() =>
    [...document.querySelectorAll('#ytc-ra-float .ytc-raf-meta, #ytc-ra-float .ytc-raf-row')].every((e) => parseFloat(getComputedStyle(e).fontSize) >= 12)));
  await page.locator('#ytc-ra-float .ytc-raf-close').click();
  check('collection: floating overlay closes on x button', (await page.locator('#ytc-ra-float').count()) === 0);

  // Disabled state check
  await page.evaluate(() => {
    for (const k of ['generalOn', 'playbackOn', 'playlistToolsOn', 'quietOn', 'shortsOn', 'videoFilterOn']) {
      window.__store[`ytc.${k}`] = false;
    }
    window.__menu.find((m) => m.name === 'Reapply Settings Now').cb();
  });
  await page.waitForTimeout(100);
  check('collection: disabled state shows Custom Collection is off in float',
    (await page.locator('#ytc-ra-float').textContent()).includes('Custom Collection is off'));

  await ctx.close();
}

// ---------- 2. Lock quality out of Auto even when Auto already streams target resolution ----------
for (const tc of [
  { file: 'youtube-custom-collection.user.js', seed: { 'ytc.quality': 'hd720' } },
]) {
  const { ctx, page } = await makePage(tc.seed);
  // Auto (720p): getPlaybackQuality() already reports hd720 before any lock call
  await page.evaluate(() => { window.__quality = 'hd720'; window.__setQualityCalls = []; });
  await page.addScriptTag({ content: readFileSync(scriptPath(tc.file), 'utf8') });
  await page.waitForTimeout(550);
  check(`${tc.file}: locks hd720 on load even when Auto already streams hd720`,
    (await page.evaluate(() => window.__setQualityCalls.length)) === 1 &&
    (await page.evaluate(() => window.__setQualityCalls[0])) === 'hd720');

  await page.evaluate(() => { window.__setQualityCalls = []; });
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Reapply Settings Now').cb());
  await page.waitForTimeout(550);
  check(`${tc.file}: Reapply Settings Now locks hd720 even when Auto already streams hd720`,
    (await page.evaluate(() => window.__setQualityCalls.length)) === 1 &&
    (await page.evaluate(() => window.__setQualityCalls[0])) === 'hd720');

  await ctx.close();
}

await browser.close();
server.close();
console.log(failures ? `\n${failures} failure(s)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
