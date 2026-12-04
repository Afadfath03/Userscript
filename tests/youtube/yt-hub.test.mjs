import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const SCRIPT = readFileSync(scriptPath('youtube-custom-collection.user.js'), 'utf8');

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end('<!doctype html><html><body></body></html>');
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
  window.__store = {};
  window.__menu = [];
  window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
  window.GM_setValue = (k, v) => { window.__store[k] = v; };
  window.GM_deleteValue = (k) => { delete window.__store[k]; };
  let nextMenuId = 0;
  window.GM_registerMenuCommand = (name, cb) => {
    const id = ++nextMenuId;
    window.__menu.push({ id, name, cb });
    return id;
  };
  window.GM_unregisterMenuCommand = (id) => {
    window.__menu = window.__menu.filter((m) => m.id !== id);
  };
  window.GM_info = { script: { version: '5.0' } };
  window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
});

await page.goto(`${base}/watch?v=abc`);
await page.addScriptTag({ content: SCRIPT });
await page.waitForTimeout(150);

const title = () => page.locator('#ytc-panel h2').first().textContent();
const openHub = () => page.evaluate(() => window.__menu[0].cb());
const back = () => page.getByRole('button', { name: 'Back', exact: true }).click();

const menu = await page.evaluate(() => window.__menu.map((m) => m.name));
check('menu has Settings, Video Bookmark, Playlist Tools, Refresh Buffer, Reapply Settings, and Reapply Settings Now',
  menu.length === 6 && menu[0] === 'Settings' && menu[1] === 'Video Bookmark' && menu[2] === 'Playlist Tools' && menu[3] === 'Refresh Buffer' && menu[4] === 'Reapply Settings' && menu[5] === 'Reapply Settings Now');

await openHub();
await page.waitForTimeout(80);
check('hub opens from its entry', (await title()) === 'YouTube: Custom Collection');
check('hub lists 5 consolidated modules plus backup, diagnostics, reapply, reset and close', (await page.locator('#ytc-panel button').count()) === 10);
check('hub rows carry chevrons', (await page.locator('#ytc-panel .ytc-chevron').count()) === 8);

await page.getByRole('button', { name: /Playback Custom/ }).click();
await page.waitForTimeout(80);
check('module panel opens with centered title and breadcrumb', (await title()) === 'Playback Custom');
check('module panel has 5 split sub-sections', (await page.locator('#ytc-panel .ytc-group button').count()) === 5);

await page.getByRole('button', { name: 'Enabled' }).click();
await page.waitForTimeout(80);
check('toggling Enabled off disables sub-sections and writes ytc.playbackOn',
  (await page.evaluate(() => window.__store['ytc.playbackOn'] === false)) &&
  (await page.evaluate(() => [...document.querySelectorAll('#ytc-panel .ytc-group button')].every((b) => b.disabled))));

await back();
await page.waitForTimeout(80);
check('back returns to hub and reflects Off', (await title()) === 'YouTube: Custom Collection' &&
  (await page.getByRole('button', { name: /Playback Custom/ }).textContent()).includes('Off'));

await page.evaluate(() => { window.__store['ytc.speed'] = 1.5; });
await page.getByRole('button', { name: 'Reset all settings' }).click();
await page.waitForTimeout(60);
check('reset asks for a second click', (await page.getByRole('button', { name: 'Click again to reset all settings' }).count()) === 1);
await page.getByRole('button', { name: 'Click again to reset all settings' }).click();
await page.waitForTimeout(80);
check('second click clears every key', (await page.evaluate(() => Object.keys(window.__store).length)) === 0);

await page.getByRole('button', { name: 'Diagnostics' }).click();
await page.waitForTimeout(80);
const info = await page.locator('#ytc-panel .ytc-info').allTextContents();
check('diagnostics shows 5 of 5 enabled modules', info.some((t) => t.includes('Enabled features 5 of 5')));

// Dynamic playlist menu label adapts to WL, LL, and other pages
await page.evaluate(() => {
  history.replaceState(null, '', '/playlist?list=WL');
  document.dispatchEvent(new CustomEvent('yt-navigate-finish'));
});
check('menu switches to Watch Later Tools on list=WL',
  (await page.evaluate(() => window.__menu.map((m) => m.name))).includes('Watch Later Tools'));

await page.evaluate(() => {
  history.replaceState(null, '', '/playlist?list=LL');
  document.dispatchEvent(new CustomEvent('yt-navigate-finish'));
});
check('menu switches to Liked Videos Tools on list=LL',
  (await page.evaluate(() => window.__menu.map((m) => m.name))).includes('Liked Videos Tools'));

await page.evaluate(() => {
  history.replaceState(null, '', '/playlist?list=PL123');
  window.dispatchEvent(new PopStateEvent('popstate'));
});
check('menu switches back to Playlist Tools on normal playlists',
  (await page.evaluate(() => window.__menu.map((m) => m.name))).includes('Playlist Tools'));

await browser.close();
server.close();
console.log(failures ? `\n${failures} failure(s)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
