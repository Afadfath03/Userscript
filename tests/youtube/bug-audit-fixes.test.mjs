import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const COLLECTION = readFileSync(scriptPath('youtube-custom-collection.user.js'), 'utf8');
const TIMER_TAMER = readFileSync(scriptPath('youtube-timer-tamer.user.js'), 'utf8');

let pageHtml = '<!doctype html><html><body></body></html>';
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(pageHtml);
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ headless: true });
let failures = 0;
const check = (name, ok) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}`);
  if (!ok) failures++;
};

async function openPage(script, seed = {}, path = '/watch?v=vidA', html = '<!doctype html><html><body></body></html>') {
  pageHtml = html;
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(`no page error (${e.message})`, false));
  await page.addInitScript((s) => {
    window.__store = { ...s };
    window.__menu = [];
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = v; };
    window.GM_deleteValue = (k) => { delete window.__store[k]; };
    window.GM_listValues = () => Object.keys(window.__store);
    window.GM_info = { script: { version: 'test' } };
    let mid = 0;
    window.GM_registerMenuCommand = (name, cb) => {
      const id = ++mid;
      window.__menu.push({ id, name, cb });
      return id;
    };
    window.GM_unregisterMenuCommand = (id) => {
      window.__menu = window.__menu.filter((m) => m.id !== id);
    };
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
  }, seed);
  await page.goto(`${base}${path}`);
  if (script) await page.addScriptTag({ content: script });
  return { ctx, page };
}

// 1. highest resolution ignores ['auto'] and waits for real levels
for (const [label, script, seed] of [
  ['collection', COLLECTION, { 'ytc.quality': 'highest' }],
]) {
  const { ctx, page } = await openPage(null, seed, '/watch?v=vidH', '<!doctype html><html><body><div id="movie_player"><video></video></div></body></html>');
  await page.evaluate(() => {
    window.__levels = ['auto'];
    window.__q = 'auto';
    window.__calls = [];
    const p = document.getElementById('movie_player');
    p.getAvailableQualityLevels = () => window.__levels;
    p.getPlaybackQuality = () => window.__q;
    p.setPlaybackQualityRange = (q) => { window.__q = q; window.__calls.push(q); };
    p.setPlaybackQuality = (q) => { window.__q = q; };
  });
  await page.addScriptTag({ content: script });
  await page.waitForTimeout(900);
  const earlyCalls = await page.evaluate(() => window.__calls.slice());
  await page.evaluate(() => { window.__levels = ['hd1080', 'hd720', 'auto']; });
  await page.waitForTimeout(600);
  const finalQ = await page.evaluate(() => window.__q);
  check(`${label}: highest ignores ['auto'] and applies hd1080 once loaded`, earlyCalls.length === 0 && finalQ === 'hd1080');
  await ctx.close();
}

// 2. Buffer Recovery resets retry count at <1x speed (0.18s per tick)
for (const [label, script, seed] of [
  ['collection', COLLECTION, { 'ytc.bufferAuto': true, 'ytc.bufferStallSec': 3 }],
]) {
  const { ctx, page } = await openPage(
    null,
    seed,
    '/watch?v=vidB',
    '<!doctype html><html><body><div id="movie_player"><video id="v"></video><div class="ytp-right-controls"><button class="ytp-settings-button"></button></div></div></body></html>'
  );
  await page.evaluate(() => {
    window.__seeks = 0;
    let cur = 10;
    const v = document.getElementById('v');
    Object.defineProperty(v, 'currentTime', { get: () => cur, set: (n) => { cur = n; } });
    Object.defineProperty(v, 'paused', { get: () => false });
    Object.defineProperty(v, 'ended', { get: () => false });
    window.__setCur = (n) => { cur = n; };
    const p = document.getElementById('movie_player');
    p.seekTo = (t) => { window.__seeks++; cur = t; };
    p.getCurrentTime = () => cur;
  });
  await page.addScriptTag({ content: script });
  await page.waitForTimeout(100);
  // Start stall timer, then advance in 0.18s increments (<0.25s each) to accumulate >0.25s
  await page.evaluate(() => {
    const v = document.getElementById('v');
    v.dispatchEvent(new Event('timeupdate')); // anchor at 10.00
    v.dispatchEvent(new Event('waiting'));
    window.__setCur(10.18);
    v.dispatchEvent(new Event('timeupdate'));
    window.__setCur(10.36);
    v.dispatchEvent(new Event('timeupdate'));
  });
  await page.waitForTimeout(3300);
  check(`${label}: buffer recovery cancels stall timer on <0.25s ticks (0.75x speed)`, (await page.evaluate(() => window.__seeks)) === 0);
  await ctx.close();
}

// 3. Autoplay endTimer cancels on Replay (play/seeking) and when switched to loop
for (const [label, script, seed, key] of [
  ['collection', COLLECTION, { 'ytc.behavior': 'wait', 'ytc.delay': 3 }, 'ytc.behavior'],
]) {
  const html = `<!doctype html><html><body>
    <div id="movie_player"><video id="v"></video><button class="ytp-autonav-toggle-button" aria-checked="true"></button></div>
    <div id="secondary"><ytd-compact-video-renderer><a id="thumbnail" href="/watch?v=nextVid">next</a></ytd-compact-video-renderer></div>
  </body></html>`;
  const { ctx, page } = await openPage(null, seed, '/watch?v=vidEnd', html);
  await page.evaluate(() => {
    window.__nextClicks = 0;
    document.getElementById('thumbnail').addEventListener('click', (e) => { e.preventDefault(); window.__nextClicks++; });
  });
  await page.addScriptTag({ content: script });
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    const v = document.getElementById('v');
    v.dispatchEvent(new Event('ended'));
    v.dispatchEvent(new Event('play'));
  });
  await page.waitForTimeout(3300);
  check(`${label}: autoplay endTimer cancels on Replay (play event)`, (await page.evaluate(() => window.__nextClicks)) === 0);

  await page.evaluate((k) => {
    const v = document.getElementById('v');
    v.dispatchEvent(new Event('ended'));
    window.__store[k] = 'loop';
  }, key);
  await page.waitForTimeout(3300);
  check(`${label}: autoplay endTimer ignores firing when switched to loop`, (await page.evaluate(() => window.__nextClicks)) === 0);
  await ctx.close();
}

// 4. Timer Tamer: cleared interval with >=2 queued ticks does not fire on flush
{
  const { ctx, page } = await openPage(null, {}, '/watch?v=tt', '<!doctype html><html><body><video id="v"></video></body></html>');
  await page.evaluate(() => {
    window.__realSetTimeout = window.setTimeout.bind(window);
    window.__rafQueue = [];
    window.requestAnimationFrame = (cb) => { window.__rafQueue.push(cb); return window.__rafQueue.length; };
    window.cancelAnimationFrame = () => {};
  });
  await page.addScriptTag({ content: TIMER_TAMER });
  await page.evaluate(async () => {
    window.__fired = 0;
    // Activate rAF batching (timer tamer stays passive until playback ticks)
    document.getElementById('v').dispatchEvent(new Event('timeupdate', { bubbles: true }));
    const id = setInterval(() => { window.__fired++; }, 10);
    await new Promise((r) => window.__realSetTimeout(r, 45));
    clearInterval(id);
    for (const cb of window.__rafQueue.splice(0)) cb(performance.now());
  });
  check('timer tamer: cleared interval with multiple queued ticks never fires',
    (await page.evaluate(() => window.__fired)) === 0);
  await ctx.close();
}

// 7. Collection Reset Video Filter clears vfGlobal/vfVideos; Reset Playback preserves bookmarks + bookmarkMeta
{
  const { ctx, page } = await openPage(
    COLLECTION,
    {
      'ytc.vfGlobal': { brightness: 130 },
      'ytc.vfVideos': { vid1: { brightness: 90 } },
      'ytc.speed': 1.5,
      'ytc.bookmarks': { vid1: [{ t: 10, n: 'Intro', at: 1 }] },
      'ytc.bookmarkMeta': { vid1: { title: 'Test', channel: 'Ch' } },
    },
    '/watch?v=vid1',
    '<!doctype html><html><body><div id="movie_player"><video></video><div class="ytp-right-controls"><button class="ytp-settings-button"></button></div></div></body></html>'
  );
  await page.evaluate(() => window.__menu[0].cb());
  await page.waitForTimeout(60);
  await page.locator('#ytc-panel').getByRole('button', { name: /Video Filter/ }).click();
  await page.getByRole('button', { name: 'Reset Video Filter' }).click();
  await page.getByRole('button', { name: /Click again to reset Video Filter/ }).click();
  await page.waitForTimeout(60);
  check('collection: Reset Video Filter deletes vfGlobal and vfVideos',
    await page.evaluate(() => window.__store['ytc.vfGlobal'] === undefined && window.__store['ytc.vfVideos'] === undefined));

  await page.locator('#ytc-panel .ytc-back').click();
  await page.getByRole('button', { name: /Playback Custom/ }).click();
  await page.getByRole('button', { name: 'Reset Playback Custom' }).click();
  await page.getByRole('button', { name: /Click again to reset Playback Custom/ }).click();
  await page.waitForTimeout(60);
  check('collection: Reset Playback Custom clears speed and preserves bookmarks + bookmarkMeta',
    await page.evaluate(() =>
      window.__store['ytc.speed'] === undefined &&
      Boolean(window.__store['ytc.bookmarks']?.vid1) &&
      Boolean(window.__store['ytc.bookmarkMeta']?.vid1)
    ));
  await ctx.close();
}

// 6. Collection Copy chapters clipboard-blocked fallback keeps #ytc-chapters in DOM
{
  const { ctx, page } = await openPage(
    null,
    {
      'ytc.bookmarksOn': true,
      'ytc.bookmarks': {
        vidC: [
          { t: 0, n: 'Start', at: 1 },
          { t: 20, n: 'Mid', at: 2 },
          { t: 45, n: 'End', at: 3 },
        ],
      },
    },
    '/watch?v=vidC',
    '<!doctype html><html><body><div id="movie_player"><video></video><div class="ytp-right-controls"></div></div></body></html>'
  );
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error('denied')) },
    });
  });
  await page.addScriptTag({ content: COLLECTION });
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Video Bookmark').cb());
  await page.waitForTimeout(60);
  await page.getByRole('button', { name: 'Copy chapters' }).click();
  await page.waitForTimeout(100);
  check('collection: Copy chapters clipboard fallback keeps #ytc-chapters rendered',
    (await page.locator('#ytc-chapters').count()) === 1 &&
    (await page.locator('#ytc-chapters').inputValue()).includes('0:00 Start'));
  await ctx.close();
}

// 10. Collection validValue rejects unknown *On key; Standalone Video Filter resets backupSub & uses mousedown backdrop
{
  const { ctx, page } = await openPage(COLLECTION, {}, '/watch?v=vidV', '<!doctype html><html><body></body></html>');
  await page.evaluate(() => window.__menu[0].cb());
  await page.getByRole('button', { name: 'Backup' }).click();
  await page.getByRole('button', { name: /^Import/ }).click();
  await page.locator('#ytc-backup').fill('{"script":"youtube-custom-collection","format":1,"settings":{"speed":1.5,"bogusOn":true}}');
  await page.waitForTimeout(60);
  await page.locator('#ytc-import').click();
  await page.waitForTimeout(60);
  check('collection: backup import reports unknown *On key as skipped',
    (await page.locator('#ytc-panel .ytc-status').textContent()).includes('skipped 1') &&
    (await page.locator('#ytc-panel .ytc-status').textContent()).includes('bogusOn'));
  await ctx.close();
}

await browser.close();
server.close();
console.log(failures ? `\n${failures} failure(s)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
