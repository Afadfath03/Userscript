import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const SCRIPT = readFileSync(scriptPath('youtube-custom-collection.user.js'), 'utf8');

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end('<!doctype html><html><body><div id="feed"></div></body></html>');
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ headless: true });
let failures = 0;
const check = (name, ok) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}`);
  if (!ok) failures++;
};

const ctx = await browser.newContext();
await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
const page = await ctx.newPage();
page.on('pageerror', (e) => check(`no page error (${e.message})`, false));

await page.addInitScript(() => {
  window.__store = {
    'ytc.speed': 1.5,
    'ytc.quality': 'hd1080',
    'ytc.quietOn': false,
    'ytc.bogus': 1,
  };
  window.__menu = [];
  window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
  window.GM_setValue = (k, v) => { window.__store[k] = v; };
  window.GM_deleteValue = (k) => { delete window.__store[k]; };
  window.GM_registerMenuCommand = (name, cb) => { window.__menu.push({ name, cb }); return window.__menu.length; };
  window.GM_unregisterMenuCommand = () => {};
  window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
});

await page.goto(`${base}/watch?v=abc`);
await page.addScriptTag({ content: SCRIPT });
await page.waitForTimeout(150);

const menuNames = await page.evaluate(() => window.__menu.map((m) => m.name));
check('menu has Settings, Video Bookmark, and Playlist Tools', menuNames.length === 3);

await page.evaluate(() => window.__menu[0].cb());
await page.waitForTimeout(100);
await page.getByRole('button', { name: 'Backup' }).click();
await page.waitForTimeout(100);
check('panel opens on the backup view', (await page.locator('#ytc-panel h2').textContent()) === 'Backup');
check('panel has a textarea', (await page.locator('#ytc-panel textarea').count()) === 1);
check('the box starts empty', (await page.locator('#ytc-backup').inputValue()) === '');
check('the import button starts disabled', await page.locator('#ytc-import').isDisabled());

await page.getByRole('button', { name: /^Copy settings JSON/ }).click();
await page.waitForTimeout(100);
const exported = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
check('copy leaves the import box empty', (await page.locator('#ytc-backup').inputValue()) === '');
check('export wraps settings', exported.script === 'youtube-custom-collection' && exported.format === 1);
check('export includes known keys', exported.settings.speed === 1.5 && exported.settings.quality === 'hd1080' && exported.settings.quietOn === false);
check('export drops unknown keys', !('bogus' in exported.settings));
const clip = await page.evaluate(() => navigator.clipboard.readText());
check('clipboard holds the JSON', clip === JSON.stringify(exported, null, 2));
check('copy button reports the copy', (await page.getByRole('button', { name: /^Copy settings JSON/ }).textContent()).includes('Copied'));
check('copy leaves the status line empty', (await page.locator('#ytc-panel .ytc-status').textContent()) === '');
await page.waitForTimeout(1700);
check('the copy confirmation reverts to the key count', (await page.getByRole('button', { name: /^Copy settings JSON/ }).textContent()).includes('keys'));

await page.evaluate(() => { window.__store = { 'ytc.theater': 'theater' }; });
await page.locator('#ytc-panel textarea').fill(
  JSON.stringify({
    script: 'youtube-custom-collection',
    format: 1,
    settings: { speed: 2, quietOn: true, quality: 'ultra', bogus: 5, jumpOn: 'yes' },
  })
);
check('the panel is split into export and import sections', (await page.locator('#ytc-panel .ytc-section').allTextContents()).join(',') === 'Export,Import');
check('the import button previews replace count', (await page.locator('#ytc-import').textContent()) === 'Replace with 2 settings');
check('the preview warns about skipped keys', (await page.locator('#ytc-panel .ytc-status').textContent()) === '3 keys will be skipped.');
await page.locator('#ytc-import').click();
await page.waitForTimeout(80);
check('the first click asks for replace confirmation', (await page.locator('#ytc-import').textContent()) === 'Press again to replace all settings (2)');
check('nothing imported yet', (await page.evaluate(() => window.__store['ytc.speed'])) === undefined);
await page.locator('#ytc-import').click();
await page.waitForTimeout(100);
const store = await page.evaluate(() => window.__store);
check('import applies valid keys and replaces old keys', store['ytc.speed'] === 2 && store['ytc.quietOn'] === true && store['ytc.theater'] === undefined);
check('import skips invalid values', store['ytc.quality'] === undefined);
check('import skips unknown keys', store['ytc.bogus'] === undefined && store['ytc.jumpOn'] === undefined);
check('the export count refreshes after import', (await page.getByRole('button', { name: /^Copy settings JSON/ }).textContent()).includes('2 keys'));
check(
  'status names the applied count and the skipped keys',
  (await page.locator('#ytc-panel .ytc-status').textContent()) ===
    'Imported 2, skipped 3 unknown or invalid: quality, bogus, jumpOn.'
);

// Cross-import standalone Video Filter backup into Collection replaces only Video Filter keys
await page.locator('#ytc-panel textarea').fill(
  JSON.stringify({
    script: 'youtube-video-filter',
    format: 1,
    settings: { on: true, global: { brightness: 115 } },
  })
);
check('cross-import previews module-scoped replace', (await page.locator('#ytc-import').textContent()) === 'Replace Video Filter (2 settings)');
await page.locator('#ytc-import').click();
await page.locator('#ytc-import').click();
await page.waitForTimeout(80);
const afterCross = await page.evaluate(() => window.__store);
check('cross-import maps Video Filter keys and keeps other modules intact',
  afterCross['ytc.videoFilterOn'] === true &&
  afterCross['ytc.vfGlobal']?.brightness === 115 &&
  afterCross['ytc.speed'] === 2);

// Load JSON file populates textarea
await page.setInputFiles('#ytc-backup-file', {
  name: 'backup.json',
  mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify({ script: 'youtube-custom-collection', format: 1, settings: { speed: 1.25 } })),
});
await page.waitForTimeout(80);
check('load JSON file populates textarea and enables import', (await page.locator('#ytc-import').textContent()) === 'Replace with 1 setting');

// Wrong script is rejected and button stays disabled
await page.locator('#ytc-panel textarea').fill('{"script":"other-script","settings":{"speed":1.5}}');
check('wrong script is reported and disables import',
  (await page.locator('#ytc-panel .ytc-status').textContent()) === 'This export belongs to "other-script".' &&
  (await page.locator('#ytc-import').isDisabled()));

await page.locator('#ytc-panel textarea').fill('{ not json');
check('broken JSON is reported', (await page.locator('#ytc-panel .ytc-status').textContent()) === 'That is not valid JSON.');

await page.locator('#ytc-panel textarea').fill('{"script":"youtube-custom-collection"}');
check('missing settings object is reported', (await page.locator('#ytc-panel .ytc-status').textContent()) === 'That JSON has no settings object.');

// Fill valid JSON so import button is enabled for Tab test
await page.locator('#ytc-panel textarea').fill('{"script":"youtube-custom-collection","settings":{"speed":1.5}}');
await page.locator('#ytc-panel textarea').focus();
await page.keyboard.press('Tab');
check('Tab moves from the textarea to the import button', await page.evaluate(() => document.activeElement.id === 'ytc-import'));

await page.keyboard.press('Escape');
await page.waitForTimeout(50);
check('Escape closes the panel', (await page.locator('#ytc-panel').count()) === 0);

await browser.close();
server.close();
console.log(failures ? `\n${failures} failure(s)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
