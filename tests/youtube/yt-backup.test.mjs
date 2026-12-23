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
check('menu has Settings, Playlist Tools, Reload Buffer, Reapply Settings, and Reapply Settings Now (Video Bookmark hidden when bookmarksOn is off)',
  JSON.stringify(menuNames) === JSON.stringify(['Settings', 'Playlist Tools', 'Reload Buffer', 'Reapply Settings', 'Reapply Settings Now']));

await page.evaluate(() => window.__menu[0].cb());
await page.waitForTimeout(100);
const utilOrder = await page.evaluate(() => {
  const btns = [...document.querySelectorAll('#ytc-panel button')].map((b) => b.textContent.trim());
  const d = btns.findIndex((t) => t.startsWith('Diagnostics'));
  const bk = btns.findIndex((t) => t.startsWith('Backup'));
  const ra = btns.findIndex((t) => t.startsWith('Reapply Settings'));
  const rs = btns.findIndex((t) => t.startsWith('Reset all settings'));
  return { d, bk, ra, rs };
});
check('Hub utility rows ordered Diagnostics -> Backup -> Reapply Settings -> Reset',
  utilOrder.d >= 0 && utilOrder.d < utilOrder.bk && utilOrder.bk < utilOrder.ra && utilOrder.ra < utilOrder.rs);
await page.getByRole('button', { name: 'Backup' }).click();
await page.waitForTimeout(80);
check('panel opens on Backup home with Export and Import sub-sections',
  (await page.locator('#ytc-panel h2').textContent()) === 'Backup' &&
  (await page.getByRole('button', { name: /^Export/ }).count()) === 1 &&
  (await page.getByRole('button', { name: /^Import/ }).count()) === 1);

// Export sub-section: format selector, checkboxes, expandable details, Copy
await page.getByRole('button', { name: /^Export/ }).click();
await page.waitForTimeout(80);
check('Export view has format selector (JSON, Compact, TXT)',
  (await page.getByRole('radiogroup', { name: 'Format' }).getByRole('radio').allTextContents()).join() === 'JSON,Compact,TXT');

await page.click('#ytc-export-copy');
await page.waitForTimeout(80);
const exported = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
check('export wraps settings with script and format', exported.script === 'youtube-custom-collection' && exported.format === 1);
check('export includes known keys', exported.settings.speed === 1.5 && exported.settings.quality === 'hd1080' && exported.settings.quietOn === false);
check('export drops unknown keys', !('bogus' in exported.settings));

// Uncheck Quiet Page -> excluded from export
await page.uncheck('#ytc-exp-quiet');
await page.click('#ytc-export-copy');
await page.waitForTimeout(80);
const partial = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
check('unchecking a module excludes it from export', partial.settings.speed === 1.5 && partial.settings.quietOn === undefined);

// Plain text summary (.txt) format
await page.getByRole('radio', { name: 'TXT' }).click();
check('download button label updates to .txt', (await page.locator('#ytc-export-download').textContent()) === 'Download .txt');
await page.click('#ytc-export-copy');
await page.waitForTimeout(80);
const txtOut = await page.evaluate(() => navigator.clipboard.readText());
check('txt format outputs readable summary', txtOut.includes('[Playback Custom]') && txtOut.includes('Speed: 1.5x'));

// Navigate back to Backup home -> Import sub-section
await page.getByRole('button', { name: 'Back', exact: true }).click();
await page.waitForTimeout(60);
await page.getByRole('button', { name: /^Import/ }).click();
await page.waitForTimeout(80);
check('Import view shows top replace warning before inputs',
  (await page.locator('#ytc-panel .ytc-bk-warn').textContent()).includes('replace the settings you check'));

// Paste JSON -> disables file button, renders preview (not applied yet), selective checkbox replace
await page.evaluate(() => { window.__store = { 'ytc.theater': 'theater', 'ytc.quietComments': true }; });
await page.locator('#ytc-backup').fill(
  JSON.stringify({
    script: 'youtube-custom-collection',
    format: 1,
    settings: { speed: 2, quietOn: true, quality: 'ultra', audio: 'original', bogus: 5, jumpOn: 'yes' },
  })
);
check('pasting JSON disables Select .json file button', await page.locator('#ytc-backup-file-btn').isDisabled());
check('import preview appears before apply without mutating storage',
  (await page.locator('#ytc-import-preview').count()) === 1 &&
  (await page.evaluate(() => window.__store['ytc.speed'])) === undefined);
check('apply button counts checked settings', (await page.locator('#ytc-import').textContent()) === 'Apply 2 checked settings');

// Uncheck Quiet Page in preview -> only Playback Custom replaced; Quiet Page untouched
await page.uncheck('#ytc-imp-quiet');
check('unchecking section updates apply count', (await page.locator('#ytc-import').textContent()) === 'Apply 1 checked setting');
await page.locator('#ytc-import').click();
await page.waitForTimeout(80);
const store = await page.evaluate(() => window.__store);
check('1-click apply replaces checked module and keeps unchecked module untouched',
  store['ytc.speed'] === 2 && store['ytc.theater'] === undefined && store['ytc.quietComments'] === true);
check('import skips invalid values and unknown keys',
  store['ytc.quality'] === undefined && store['ytc.bogus'] === undefined);
check('import skips the removed Audio track setting of an older backup', store['ytc.audio'] === undefined);

// Clear paste -> re-enables Select .json file button
await page.click('#ytc-backup-paste-clear');
check('clearing paste re-enables file button', !(await page.locator('#ytc-backup-file-btn').isDisabled()));

// Select .json file (same-script partial import) -> disables paste textarea
await page.setInputFiles('#ytc-backup-file', {
  name: 'vf-backup.json',
  mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify({
    script: 'youtube-custom-collection',
    format: 1,
    settings: { videoFilterOn: true, vfGlobal: { brightness: 115 } },
  })),
});
await page.waitForTimeout(80);
check('loading a file disables paste textarea', await page.locator('#ytc-backup').isDisabled());
check('file load renders partial import preview', (await page.locator('#ytc-import').textContent()) === 'Apply 2 checked settings');
await page.locator('#ytc-import').click();
await page.waitForTimeout(80);
const afterFile = await page.evaluate(() => window.__store);
check('file import applies Video Filter and keeps other modules intact',
  afterFile['ytc.videoFilterOn'] === true && afterFile['ytc.vfGlobal']?.brightness === 115 && afterFile['ytc.speed'] === 2);

// Clear file -> re-enables paste textarea
await page.click('#ytc-backup-file-clear');
check('clearing file re-enables paste textarea', !(await page.locator('#ytc-backup').isDisabled()));

// Clipboard-blocked Export Copy renders pre-selected fallback textarea
await page.getByRole('button', { name: 'Back', exact: true }).click();
await page.waitForTimeout(60);
await page.getByRole('button', { name: /^Export/ }).click();
await page.waitForTimeout(60);
await page.evaluate(() => {
  window.GM_setClipboard = () => { throw new Error('blocked'); };
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: () => Promise.reject(new Error('blocked')) },
  });
});
await page.click('#ytc-export-copy');
await page.waitForTimeout(80);
check('clipboard-blocked Export Copy renders pre-filled #ytc-export-fallback textarea',
  (await page.locator('#ytc-export-fallback').count()) === 1 &&
  (await page.locator('#ytc-export-fallback').inputValue()).includes('"youtube-custom-collection"'));
await page.getByRole('button', { name: 'Back', exact: true }).click();
await page.waitForTimeout(60);
await page.getByRole('button', { name: /^Import/ }).click();
await page.waitForTimeout(60);

// Wrong script and broken JSON show inline errors without apply button
await page.locator('#ytc-backup').fill('{"script":"other-script","settings":{"speed":1.5}}');
check('wrong script is reported', (await page.locator('#ytc-panel .ytc-bk-err').textContent()) === 'This export belongs to "other-script".');

await page.locator('#ytc-backup').fill('{ not json');
check('broken JSON is reported', (await page.locator('#ytc-panel .ytc-bk-err').textContent()) === 'That is not valid JSON.');

// Escape from non-empty textarea moves focus to Close, second Escape returns to Backup home, third closes
await page.locator('#ytc-backup').focus();
await page.keyboard.press('Escape');
check('first Escape from non-empty textarea moves focus to Close', await page.evaluate(() => document.activeElement.classList.contains('ytc-close')));
await page.keyboard.press('Escape');
check('second Escape returns to Backup home', (await page.locator('#ytc-panel h2').textContent()) === 'Backup');
await page.keyboard.press('Escape');
check('third Escape closes the panel', (await page.locator('#ytc-panel').count()) === 0);

await browser.close();
server.close();
console.log(failures ? `\n${failures} failure(s)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
