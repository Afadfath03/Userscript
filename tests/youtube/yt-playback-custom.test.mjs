import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const COLLECTION = readFileSync(scriptPath('youtube-custom-collection.user.js'), 'utf8');

const FIXTURE = `<!doctype html><html><body>
  <div id="movie_player"><video id="v" muted playsinline></video></div>
  <div id="description-inline-expander"><button id="expand" onclick="this.hidden=true">...more</button></div>
</body></html>`;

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

async function setup(script, store = {}) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(`no page error (${e.message})`, false));
  await page.addInitScript((initStore) => {
    window.__store = { ...initStore };
    window.__menu = [];
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = v; };
    window.GM_deleteValue = (k) => { delete window.__store[k]; };
    window.GM_listValues = () => Object.keys(window.__store);
    window.GM_registerMenuCommand = (name, cb) => { window.__menu.push({ name, cb }); return window.__menu.length; };
    window.GM_unregisterMenuCommand = () => {};
    window.GM_info = { script: { version: '5.0' } };
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
  }, store);
  await page.goto(`${base}/watch?v=abc12345`);
  await page.addScriptTag({ content: script });
  await page.waitForTimeout(150);
  return { ctx, page };
}

// Collection Playback Custom
{
  const { ctx, page } = await setup(COLLECTION, { 'ytc.speed': 1.25 });
  check('collection: auto-expands description and applies speed',
    await page.evaluate(() => document.getElementById('expand').hidden === true && document.getElementById('v').playbackRate === 1.25));
  check('collection: Video Bookmark menu hidden when bookmarksOn is false',
    await page.evaluate(() => !window.__menu.some((m) => m.name === 'Video Bookmark')));
  await page.evaluate(() => window.__menu[0].cb());
  await page.waitForTimeout(60);
  await page.getByRole('button', { name: /Playback Custom/ }).click();
  await page.waitForTimeout(60);
  const subs = await page.locator('#ytc-panel .ytc-group button span:first-child').allTextContents();
  check('collection: Playback Custom has 9 split sub-sections',
    JSON.stringify(subs) === JSON.stringify(['Video & Audio', 'Autoplay', 'Section Loop', 'Player Extras', 'Watch Page', 'Mini Player', 'Video Bookmarks', 'Buffer Recovery', 'Video Screenshot']));
  await page.getByRole('button', { name: /^Video Bookmarks/ }).click();
  await page.waitForTimeout(60);
  await page.getByRole('button', { name: /^Show video bookmarks/ }).click();
  await page.waitForTimeout(60);
  check('collection: bookmark list shows Bookmarks header and breadcrumb',
    (await page.locator('#ytc-panel h2').textContent()) === 'Bookmarks' &&
    (await page.locator('#ytc-panel .ytc-crumb').textContent()) === 'Playback Custom \u203a Video Bookmarks');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.waitForTimeout(60);
  check('collection: back from bookmark list returns to Video Bookmarks',
    (await page.locator('#ytc-panel h2').textContent()) === 'Video Bookmarks');
  await ctx.close();
}

await browser.close();
server.close();
console.log(failures ? `\n${failures} failure(s)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
