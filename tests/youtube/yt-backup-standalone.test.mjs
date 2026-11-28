import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const SCRIPTS = {
  general: readFileSync(scriptPath('youtube-general-custom.user.js'), 'utf8'),
  playback: readFileSync(scriptPath('youtube-playback-custom.user.js'), 'utf8'),
  playlist: readFileSync(scriptPath('youtube-playlist-tools.user.js'), 'utf8'),
  quiet: readFileSync(scriptPath('youtube-quiet-page.user.js'), 'utf8'),
  filter: readFileSync(scriptPath('youtube-video-filter.user.js'), 'utf8'),
  ytmCol: readFileSync(scriptPath('youtube-music-custom-collection.user.js'), 'utf8'),
  ytmSkip: readFileSync(scriptPath('youtube-music-skip-by-keyword.user.js'), 'utf8'),
};

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end('<!doctype html><html><body><div id="movie_player"><video id="v"></video></div></body></html>');
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ headless: true });
let failures = 0;
const check = (name, ok) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}`);
  if (!ok) failures++;
};

async function open(script, seed = {}, path = '/watch?v=vidAAA11111') {
  const ctx = await browser.newContext();
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(`no page error (${e.message})`, false));
  await page.addInitScript((initial) => {
    window.__store = { ...initial };
    window.__menu = [];
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = v; };
    window.GM_deleteValue = (k) => { delete window.__store[k]; };
    window.GM_registerMenuCommand = (name, cb) => { window.__menu.push({ name, cb }); return window.__menu.length; };
    window.GM_unregisterMenuCommand = () => {};
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
  }, seed);
  await page.goto(`${base}${path}`);
  await page.addScriptTag({ content: script });
  await page.waitForTimeout(100);
  return { ctx, page };
}

// 1. General Custom: export sub-section + import cross-import with 1-click Apply
{
  const { ctx, page } = await open(SCRIPTS.general, { 'ytgc.gridColumns': 6, 'ytgc.shortsToWatch': true });
  await page.evaluate(() => window.__menu[0].cb());
  await page.getByRole('button', { name: 'Backup' }).click();
  await page.getByRole('button', { name: /^Export/ }).click();
  await page.click('#ytgc-export-copy');
  const exp = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
  check('general-custom: exports script name and stored keys', exp.script === 'youtube-general-custom' && exp.settings.gridColumns === 6);

  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('button', { name: /^Import/ }).click();
  await page.locator('#ytgc-backup').fill(JSON.stringify({
    script: 'youtube-custom-collection',
    format: 1,
    settings: { generalOn: true, gridColumns: 3, shareAddress: true, speed: 2 },
  }));
  await page.locator('#ytgc-import').click();
  const st = await page.evaluate(() => window.__store);
  check('general-custom: cross-imports checked sections and keeps unchecked Shorts intact',
    st['ytgc.gridColumns'] === 3 && st['ytgc.cleanAddress'] === true && st['ytgc.shortsToWatch'] === true);
  await ctx.close();
}

// 2. Playback Custom: cross-import from Collection
{
  const { ctx, page } = await open(SCRIPTS.playback, { 'ytpc.theater': 'theater' });
  await page.evaluate(() => window.__menu[0].cb());
  await page.getByRole('button', { name: 'Backup' }).click();
  await page.getByRole('button', { name: /^Import/ }).click();
  await page.locator('#ytpc-backup').fill(JSON.stringify({
    script: 'youtube-custom-collection',
    format: 1,
    settings: { playbackOn: true, speed: 1.5, bookmarksOn: true },
  }));
  await page.locator('#ytpc-import').click();
  const st = await page.evaluate(() => window.__store);
  check('playback-custom: cross-imports from collection and replaces checked Video & Audio section',
    st['ytpc.speed'] === 1.5 && st['ytpc.bookmarksOn'] === true && st['ytpc.theater'] === undefined);
  await ctx.close();
}

// 3. Playlist Tools: cross-import from Collection
{
  const { ctx, page } = await open(SCRIPTS.playlist, { 'ytpt.wlOn': false });
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Settings').cb());
  await page.getByRole('button', { name: 'Backup' }).click();
  await page.getByRole('button', { name: /^Import/ }).click();
  await page.locator('#ytpt-backup').fill(JSON.stringify({
    script: 'youtube-custom-collection',
    format: 1,
    settings: { playlistToolsOn: true, wlOn: true, likedExportFormat: 'txt' },
  }));
  await page.locator('#ytpt-import').click();
  const st = await page.evaluate(() => window.__store);
  check('playlist-tools: cross-imports from collection',
    st['ytpt.on'] === true && st['ytpt.wlOn'] === true && st['ytlt.exportFormat'] === 'txt');
  await ctx.close();
}

// 4. Quiet Page: cross-import from Collection
{
  const { ctx, page } = await open(SCRIPTS.quiet, { 'ytqp.comments': true });
  await page.evaluate(() => window.__menu[0].cb());
  await page.getByRole('button', { name: 'Backup' }).click();
  await page.getByRole('button', { name: /^Import/ }).click();
  await page.locator('#ytqp-backup').fill(JSON.stringify({
    script: 'youtube-custom-collection',
    format: 1,
    settings: { quietOn: true, quietShorts: true, answer: 'no' },
  }));
  await page.locator('#ytqp-import').click();
  const st = await page.evaluate(() => window.__store);
  check('quiet-page: cross-imports checked sections and keeps unchecked Watch & Channel intact',
    st['ytqp.shorts'] === true && st['ytqp.answer'] === 'no' && st['ytqp.comments'] === true);
  await ctx.close();
}

// 5. Video Filter: load file (disables paste) and cross-import from Collection
{
  const { ctx, page } = await open(SCRIPTS.filter, { 'ytvf.global': { brightness: 110 } });
  await page.evaluate(() => window.__menu[0].cb());
  await page.getByRole('button', { name: 'Backup' }).click();
  await page.getByRole('button', { name: /^Import/ }).click();
  await page.setInputFiles('#ytvf-backup-file', {
    name: 'col.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({
      script: 'youtube-custom-collection',
      format: 1,
      settings: { videoFilterOn: true, vfGlobal: { contrast: 120 } },
    })),
  });
  await page.waitForTimeout(60);
  check('video-filter: loading file disables paste textarea', await page.locator('#ytvf-backup').isDisabled());
  await page.locator('#ytvf-import').click();
  const st = await page.evaluate(() => window.__store);
  check('video-filter: loads file and cross-imports from collection',
    st['ytvf.on'] === true && st['ytvf.global']?.contrast === 120);
  await ctx.close();
}

// 6. YouTube Music: Skip by Keyword <-> Custom Collection cross-import
{
  const { ctx, page } = await open(SCRIPTS.ytmSkip, { 'ytsk.words': ['live'], 'ytsk.artist': true });
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Backup').cb());
  await page.getByRole('button', { name: /^Export/ }).click();
  await page.click('#ytsk-export-copy');
  const exp = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
  check('ytm-skip: exports own settings JSON', exp.script === 'youtube-music-skip-by-keyword' && exp.settings.words[0] === 'live');

  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('button', { name: /^Import/ }).click();
  await page.locator('#ytsk-backup').fill(JSON.stringify({
    script: 'youtube-music-custom-collection',
    format: 1,
    settings: { skipOn: true, skipWords: ['remix'], skipArtist: false },
  }));
  await page.locator('#ytsk-import').click();
  const st = await page.evaluate(() => window.__store);
  check('ytm-skip: cross-imports from YouTube Music collection',
    st['ytsk.words'][0] === 'remix' && st['ytsk.artist'] === false);
  await ctx.close();
}

{
  const { ctx, page } = await open(SCRIPTS.ytmCol, { 'ytmc.songOn': false, 'ytmc.skipWords': ['old'] });
  await page.evaluate(() => window.__menu[0].cb());
  await page.getByRole('button', { name: 'Backup' }).click();
  await page.getByRole('button', { name: /^Import/ }).click();
  await page.locator('#ytmc-backup').fill(JSON.stringify({
    script: 'youtube-music-skip-by-keyword',
    format: 1,
    settings: { on: true, words: ['sped up'], artist: true },
  }));
  await page.locator('#ytmc-import').click();
  const st = await page.evaluate(() => window.__store);
  check('ytm-collection: cross-imports Skip by Keyword without wiping other modules',
    st['ytmc.skipWords'][0] === 'sped up' && st['ytmc.skipArtist'] === true && st['ytmc.songOn'] === false);
  await ctx.close();
}

await browser.close();
server.close();
console.log(failures ? `\n${failures} failure(s)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
