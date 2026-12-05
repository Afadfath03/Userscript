import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const COLLECTION = readFileSync(scriptPath('youtube-music-custom-collection.user.js'), 'utf8');
const QUIET = readFileSync(scriptPath('youtube-music-quiet-page.user.js'), 'utf8');
const PREFER_SONG = readFileSync(scriptPath('youtube-music-prefer-song.user.js'), 'utf8');
const SKIP = readFileSync(scriptPath('youtube-music-skip-by-keyword.user.js'), 'utf8');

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

async function openPage(script, seed = {}, path = '/', html = '<!doctype html><html><body></body></html>') {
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
    window.GM_registerMenuCommand = (name, cb) => { window.__menu.push({ name, cb }); return window.__menu.length; };
    window.GM_unregisterMenuCommand = () => {};
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
  }, seed);
  await page.goto(`${base}${path}`);
  if (script) await page.addScriptTag({ content: script });
  return { ctx, page };
}

// 1. Quiet Page: promos/shorts independent + playlist named "Premium" & headerless shelf child "Shorts" untouched
for (const [label, script, seed] of [
  ['standalone', QUIET, { 'ytq.promos': true, 'ytq.shorts': false }],
  ['collection', COLLECTION, { 'ytmc.quietOn': true, 'ytmc.promos': true, 'ytmc.shorts': false }],
]) {
  const html = `<!doctype html><html><body>
    <ytmusic-guide-entry-renderer id="promo"><a href="/premium">Premium</a></ytmusic-guide-entry-renderer>
    <ytmusic-guide-entry-renderer id="user-pl"><a href="/playlist?list=PL1">Premium</a></ytmusic-guide-entry-renderer>
    <ytmusic-carousel-shelf-renderer id="shorts"><div id="title">Shorts</div></ytmusic-carousel-shelf-renderer>
    <ytmusic-shelf-renderer id="headerless"><div class="items"><yt-formatted-string class="title">Shorts</yt-formatted-string></div></ytmusic-shelf-renderer>
  </body></html>`;
  const { ctx, page } = await openPage(script, seed, '/', html);
  await page.waitForTimeout(200);
  const d = (sel) => page.evaluate((s) => getComputedStyle(document.querySelector(s)).display, sel);
  check(`${label} quiet: promos ON + shorts OFF hides Premium guide entry`, (await d('#promo')) === 'none');
  check(`${label} quiet: promos ON + shorts OFF keeps Shorts shelf visible`, (await d('#shorts')) !== 'none');
  check(`${label} quiet: user playlist named Premium stays visible`, (await d('#user-pl')) !== 'none');
  await ctx.close();

  const { ctx: ctx2, page: page2 } = await openPage(
    script,
    label === 'standalone' ? { 'ytq.promos': false, 'ytq.shorts': true } : { 'ytmc.quietOn': true, 'ytmc.promos': false, 'ytmc.shorts': true },
    '/',
    html
  );
  await page2.waitForTimeout(200);
  const d2 = (sel) => page2.evaluate((s) => getComputedStyle(document.querySelector(s)).display, sel);
  check(`${label} quiet: promos OFF + shorts ON keeps Premium guide entry visible`, (await d2('#promo')) !== 'none');
  check(`${label} quiet: headerless shelf with child item titled Shorts stays visible`, (await d2('#headerless')) !== 'none');
  await ctx2.close();
}

// 2. Prefer Song works on non-/watch pages (/library) via player bar fallback
for (const [label, script, seed] of [
  ['standalone', PREFER_SONG, { 'ytso.on': true }],
  ['collection', COLLECTION, { 'ytmc.songOn': true }],
]) {
  const html = `<!doctype html><html><body>
    <ytmusic-av-toggle is-audio-playback-mode-selected="false" is-video-playback-mode-selected="true">
      <button class="song-button" aria-pressed="false">Song</button>
      <button class="video-button" aria-pressed="true">Video</button>
    </ytmusic-av-toggle>
    <ytmusic-player-bar><span class="title">Track One</span><span class="byline">Artist A</span></ytmusic-player-bar>
    <video id="v"></video>
  </body></html>`;
  const { ctx, page } = await openPage(null, seed, '/library', html);
  await page.evaluate(() => {
    window.__clicks = 0;
    const v = document.getElementById('v');
    Object.defineProperty(v, 'currentTime', { value: 5, writable: true });
    const t = document.querySelector('ytmusic-av-toggle');
    t.querySelector('.song-button').addEventListener('click', () => {
      window.__clicks++;
      t.setAttribute('is-audio-playback-mode-selected', 'true');
      t.setAttribute('is-video-playback-mode-selected', 'false');
    });
  });
  await page.addScriptTag({ content: script });
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && (await page.evaluate(() => window.__clicks)) === 0) {
    await page.waitForTimeout(100);
  }
  check(`${label} prefer-song: switches to Song on /library without ?v=`, (await page.evaluate(() => window.__clicks)) === 1);
  await ctx.close();
}

// 3. YTM Collection backup: empty cross-import refuses without wiping, sanitizes skipWords, rejects unknown *On
{
  const { ctx, page } = await openPage(COLLECTION, { 'ytmc.skipOn': true, 'ytmc.skipWords': ['live'] }, '/');
  await page.evaluate(() => window.__menu[0].cb());
  await page.getByRole('button', { name: /^Backup/ }).click();
  await page.getByRole('button', { name: /^Import/ }).click();

  await page.locator('#ytmc-backup').fill('{"script":"youtube-music-skip-by-keyword","version":"1.3","format":1,"settings":{}}');
  await page.waitForTimeout(60);
  check('ytm collection: empty cross-import shows error and does not wipe Skip settings',
    (await page.locator('#ytmc-import').count()) === 0 &&
    (await page.evaluate(() => window.__store['ytmc.skipWords']?.[0])) === 'live');

  await page.locator('#ytmc-backup').fill('{"script":"youtube-music-custom-collection","format":1,"settings":{"skipWords":["  live  ","LIVE",""],"bogusOn":true}}');
  await page.waitForTimeout(60);
  await page.locator('#ytmc-import').click();
  await page.waitForTimeout(60);
  check('ytm collection: import sanitizes skipWords and reports bogusOn as skipped',
    JSON.stringify(await page.evaluate(() => window.__store['ytmc.skipWords'])) === '["live"]' &&
    (await page.locator('#ytmc-panel .ytmc-status').textContent()).includes('skipped 1'));
  await ctx.close();
}

// 4. Standalone Skip by Keyword: reports malformed collection skipWords under skipped
{
  const { ctx, page } = await openPage(SKIP, {}, '/');
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Backup').cb());
  await page.getByRole('button', { name: /^Import/ }).click();
  await page.locator('#ytsk-backup').fill('{"script":"youtube-music-custom-collection","format":1,"settings":{"skipWords":["a",5],"skipArtist":true,"quietOn":false}}');
  await page.waitForTimeout(60);
  await page.locator('#ytsk-import').click();
  await page.waitForTimeout(60);
  const status = await page.locator('#ytsk-panel .ytp-status').textContent();
  check('ytm standalone skip: reports malformed skipWords in skipped while ignoring quietOn',
    status.includes('Imported 1') && status.includes('skipped 1') && status.includes('skipWords'));
  await ctx.close();
}

// 5. YTM Collection: partial cross-import from standalone Skip (General only) preserves existing skipWords
{
  const { ctx, page } = await openPage(COLLECTION, { 'ytmc.skipOn': true, 'ytmc.skipWords': ['live', 'remix'], 'ytmc.skipArtist': false }, '/');
  await page.evaluate(() => window.__menu[0].cb());
  await page.getByRole('button', { name: /^Backup/ }).click();
  await page.getByRole('button', { name: /^Import/ }).click();
  await page.locator('#ytmc-backup').fill('{"script":"youtube-music-skip-by-keyword","format":1,"settings":{"on":true,"artist":true}}');
  await page.waitForTimeout(60);
  await page.locator('#ytmc-import').click();
  await page.waitForTimeout(60);
  const res = await page.evaluate(() => ({ words: window.__store['ytmc.skipWords'], artist: window.__store['ytmc.skipArtist'] }));
  check('ytm collection: partial General-only cross-import preserves existing skipWords',
    JSON.stringify(res.words) === '["live","remix"]' && res.artist === true);
  await ctx.close();
}

// 6. Standalone Skip by Keyword: Backup dialog focus trap, trigger focus restore, dynamic export version
{
  const html = '<!doctype html><html><body><button id="opener">Open</button></body></html>';
  const { ctx, page } = await openPage(SKIP, { 'ytsk.words': ['live'] }, '/', html);
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  await page.locator('#opener').focus();
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Backup').cb());
  await page.waitForTimeout(50);
  check('ytm standalone skip: opening Backup focuses inside dialog',
    await page.evaluate(() => Boolean(document.getElementById('ytsk-panel')?.contains(document.activeElement))));
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  check('ytm standalone skip: Tab stays trapped inside Backup dialog',
    await page.evaluate(() => Boolean(document.getElementById('ytsk-panel')?.contains(document.activeElement))));
  await page.getByRole('button', { name: /^Export/ }).click();
  await page.click('#ytsk-export-copy');
  await page.waitForTimeout(60);
  const exp = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
  check('ytm standalone skip: export uses dynamic GM_info script version', exp.version === 'test');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(50);
  check('ytm standalone skip: closing Backup restores trigger focus',
    await page.evaluate(() => document.activeElement?.id === 'opener'));
  await ctx.close();
}

await browser.close();
server.close();
console.log(failures ? `\n${failures} failure(s)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
