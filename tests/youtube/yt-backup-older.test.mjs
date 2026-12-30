// Backups written by earlier versions keep working: settings the file has are kept or converted, settings it does
// not have use the default, and data it does not have (bookmarks, saved videos, presets) stays.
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
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${ok || !detail ? '' : `  [${detail}]`}`);
  if (!ok) failures++;
};

// Pastes a backup into Backup > Import, applies every section, and returns what the page said and stored
async function importBackup(backup, store = {}) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => check(`no page error (${e.message})`, false));
  await page.addInitScript((s) => {
    window.__store = s;
    window.__menu = [];
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = v; };
    window.GM_deleteValue = (k) => { delete window.__store[k]; };
    window.GM_listValues = () => Object.keys(window.__store);
    window.GM_registerMenuCommand = (name, cb) => { window.__menu.push({ name, cb }); return window.__menu.length; };
    window.GM_unregisterMenuCommand = () => {};
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
  }, store);
  await page.goto(`${base}/feed`);
  await page.addScriptTag({ content: SCRIPT });
  await page.waitForTimeout(100);
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Settings').cb());
  await page.locator('#ytc-panel button', { hasText: 'Backup' }).first().click();
  await page.getByRole('button', { name: /^Import/ }).click();
  await page.locator('#ytc-backup').fill(JSON.stringify(backup));
  await page.locator('#ytc-import').waitFor();
  const preview = await page.locator('#ytc-import-preview').textContent();
  await page.locator('#ytc-import').click();
  await page.waitForTimeout(80);
  const after = await page.evaluate(() => window.__store);
  await ctx.close();
  return { preview, get: (key) => after[`ytc.${key}`] };
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const old = (settings) => ({ script: 'youtube-custom-collection', format: 1, settings });

const sections = [];

// 1. Up to 4.9: one switch per feature, no version in the file
sections.push(async () => {
  const r = await importBackup(old({
    peopleOn: false, membersOn: false, expandOn: false, shareOn: false, playlistOn: false, likedToolsOn: false,
    resolutionOn: false, quality: 'hd1080', autoplayOn: false, behavior: 'next', delay: 10, pausedOn: false, answer: 'no',
    shortsOn: true, speed: 1.5,
  }));
  const keys = { quietPeopleMentioned: false, quietMembersOnly: false, expandDesc: false, cleanShare: false, playlistLength: false, likedOn: false, shortsToWatch: true };
  const got = Object.fromEntries(Object.keys(keys).map((k) => [k, r.get(k)]));
  check('4.9: each old switch sets the setting that does the same today', same(got, keys), JSON.stringify(got));
  check('4.9: a feature turned off that has no switch today gets the choice that does nothing', r.get('quality') === 'auto' && r.get('behavior') === 'leave' && r.get('answer') === 'leave', [r.get('quality'), r.get('behavior'), r.get('answer')].join());
  check('4.9: the other values are kept', r.get('speed') === 1.5 && r.get('delay') === 10);
  check('4.9: shortsOn meant Shorts to Watch and does not touch the Shorts Custom module', r.get('shortsOn') === undefined);
  check('4.9: no old switch is stored or reported as skipped', ['peopleOn', 'autoplayOn', 'shareOn'].every((k) => r.get(k) === undefined) && !r.preview.includes('skipped'), r.preview.slice(-120));
});
sections.push(async () => {
  const r = await importBackup(old({ membersOn: true, resolutionOn: true, quality: 'hd1080', autoplayOn: true, behavior: 'next', pausedOn: true, answer: 'no', shortsOn: false, hiddenPause: true }));
  check('4.9: features left on keep their values', r.get('quietMembersOnly') === true && r.get('quality') === 'hd1080' && r.get('behavior') === 'next' && r.get('answer') === 'no');
  check('4.9: Shorts to Watch off stays off with Shorts Custom on', r.get('shortsToWatch') === false && r.get('shortsOn') === undefined);
  check('4.9: the second Pause when tab hidden joins the one there is today', r.get('pauseHidden') === true && !r.preview.includes('skipped'));
});
sections.push(async () => {
  const r = await importBackup(old({ autoplayOn: false, hiddenPause: true, peopleOn: 'yes', audio: 'original', speed: 2 }));
  check('4.9: a value that was never valid and a removed setting are skipped, the rest still comes in',
    r.get('speed') === 2 && r.get('quietPeopleMentioned') === undefined && r.get('audio') === undefined && r.preview.includes('2 unknown or invalid settings'), r.preview.slice(-120));
  check('4.9: Pause when tab hidden of a feature that was off stays off', r.get('pauseHidden') === undefined);
});

// 2. A file with a version: shortsOn is the Shorts Custom module
sections.push(async () => {
  const r = await importBackup({ ...old({ shortsOn: false, shortsToWatch: true, watchSplitFill: true }), version: '8.24' });
  check('8.24: shortsOn stays the module switch', r.get('shortsOn') === false && r.get('shortsToWatch') === true);
  check('8.24: Player fills the video side reads as Custom with Full size', r.get('watchPlayer') === 'custom' && r.get('watchSplitFill') === 'full');
});

// 3. The last released version, 8.25 and 8.27: what the file lacks uses the default, user data stays
sections.push(async () => {
  const preset = { id: 'pabc12345', name: 'Shorts Default', at: 1, contrast: 120 };
  const mine = { 'ytc.vfHeight': 'tall', 'ytc.vfShortsFilter': { contrast: 70 }, 'ytc.vfVideos': { abcdefghijk: { contrast: 80, at: 1 } }, 'ytc.vfPresets': [preset], 'ytc.quietComments': true };
  let r = await importBackup({ ...old({ vfGlobal: { contrast: 110 }, vfShorts: true }), version: '8.25' }, mine);
  check('8.25: the filter comes in, settings added later use the default', r.get('vfGlobal').contrast === 110 && r.get('vfShorts') === true && r.get('vfHeight') === undefined && r.get('vfShortsFilter') === undefined);
  check('8.25: saved videos and presets the file lacks stay, and so does a module it lacks', r.get('vfVideos')?.abcdefghijk?.contrast === 80 && r.get('vfPresets')?.length === 1 && r.get('quietComments') === true);
  r = await importBackup({ ...old({ vfPresets: [preset] }), version: '8.25' });
  check('8.25: a preset whose name was reserved later still comes in', r.get('vfPresets')?.[0]?.name === 'Shorts Default');
  r = await importBackup({ ...old({ vfGlobal: { contrast: 110 }, vfShorts: true, vfShortsFilter: { contrast: 90 }, vfHeight: 'medium', watchSplitFill: 'width', shortsOn: true }), version: '8.27' });
  check('8.27: every value comes in', r.get('vfShortsFilter').contrast === 90 && r.get('vfHeight') === 'medium' && r.get('watchPlayer') === 'custom' && r.get('watchSplitFill') === 'width' && r.get('shortsOn') === true && !r.preview.includes('skipped'), r.preview.slice(-120));
});

// 4. 8.29 has no Hide Game section: it stays off, and the switches next to it come in
sections.push(async () => {
  const r = await importBackup({ ...old({ quietDescMusic: true, quietDescVideoDetails: true, quietDescChannelCard: false }), version: '8.29' });
  check('8.29: the description switches come in and Hide Game section uses its default',
    r.get('quietDescMusic') === true && r.get('quietDescVideoDetails') === true && r.get('quietDescChannelCard') === false && r.get('quietDescGame') === undefined && !r.preview.includes('skipped'), r.preview.slice(-120));
  const next = await importBackup({ ...old({ quietDescGame: true }), version: '8.30' });
  check('8.30: Hide Game section comes in', next.get('quietDescGame') === true && !next.preview.includes('skipped'), next.preview.slice(-120));
});

// 5. 8.30 has no Close "Continue watching" miniplayer: it stays off, and Hide miniplayer comes in
sections.push(async () => {
  const r = await importBackup({ ...old({ quietMiniplayer: true, quietSuggested: false }), version: '8.30' });
  check('8.30: the player switches come in and Close "Continue watching" miniplayer uses its default',
    r.get('quietMiniplayer') === true && r.get('quietSuggested') === false && r.get('quietResumeMini') === undefined && !r.preview.includes('skipped'), r.preview.slice(-120));
  const next = await importBackup({ ...old({ quietResumeMini: true }), version: '8.31' });
  check('8.31: Close "Continue watching" miniplayer comes in', next.get('quietResumeMini') === true && !next.preview.includes('skipped'), next.preview.slice(-120));
});

// 6. 8.31 and earlier kept the player size in watchSplitFill alone. It takes the place of the size in use now
sections.push(async () => {
  const mine = { 'ytc.watchSplitOn': true, 'ytc.watchSplit': 60, 'ytc.watchPlayer': 'high', 'ytc.watchPlayerHeight': 700, 'ytc.watchSplitFill': 'height' };
  const split = { watchSplitOn: true, watchSplit: 75 };
  const size = (r) => [r.get('watchPlayer'), r.get('watchSplitFill'), r.get('watchSplitVideoFill'), r.get('watchPlayerHeight')].join();
  let r = await importBackup({ ...old({ ...split, watchSplitFill: 'width', watchSplitVideoFill: 'blur' }), version: '8.31' }, mine);
  check('8.31: Width only with Blurred bg comes in as Custom with both', size(r) === 'custom,width,blur,' && !r.preview.includes('skipped'), size(r));
  for (const [name, fill] of [['Off', 'off'], ['the older false', false]]) {
    r = await importBackup({ ...old({ ...split, watchSplitFill: fill }), version: '8.31' }, mine);
    check(`8.31: ${name} comes in as YouTube default, with nothing skipped`, r.get('watchPlayer') === 'default' && r.get('watchSplitVideoFill') === undefined && !r.preview.includes('skipped'), `${size(r)} ${r.preview.slice(-120)}`);
  }
  r = await importBackup({ ...old(split), version: '8.31' }, mine);
  check('8.31: a file without a player size gives the default', size(r) === ',,,' && r.get('watchSplit') === 75, size(r));
  // A broken value is not a player size: it is skipped and brings no setting of its own along
  r = await importBackup({ ...old({ ...split, watchSplitFill: 'bogus' }), version: '8.31' }, mine);
  check('8.31: a broken player size is skipped and nothing is made up for it', size(r) === ',,,' && r.preview.includes('1 unknown or invalid setting '), `${size(r)} ${r.preview.slice(-120)}`);
  r = await importBackup({ ...old({ ...split, watchPlayer: 'low', watchPlayerHeight: 520, watchSplitFill: 'width' }), version: '8.32' }, mine);
  check('8.32: a file that names its Player size is taken as it is', size(r) === 'low,width,,520' && !r.preview.includes('skipped'), size(r));
});

// 8.32 has no Hide related videos and Hide info cards: both stay off, and the switches next to them come in
sections.push(async () => {
  const r = await importBackup({ ...old({ quietChat: true, quietEndScreen: false }), version: '8.32' });
  check('8.32: the switches come in, and Hide related videos and Hide info cards use their default',
    r.get('quietChat') === true && r.get('quietEndScreen') === false && r.get('quietRelated') === undefined && r.get('quietInfoCards') === undefined && !r.preview.includes('skipped'), r.preview.slice(-120));
  const next = await importBackup({ ...old({ quietRelated: true, quietInfoCards: true }), version: '8.33' });
  check('8.33: Hide related videos and Hide info cards come in',
    next.get('quietRelated') === true && next.get('quietInfoCards') === true && !next.preview.includes('skipped'), next.preview.slice(-120));
});

// 8.33 has no Section Loop: it stays off, and its two switches keep their default
sections.push(async () => {
  const r = await importBackup({ ...old({ quietRelated: true }), version: '8.33' });
  check('8.33: Section Loop uses its defaults',
    r.get('quietRelated') === true && ['loopOn', 'loopButton', 'loopHotkey'].every((k) => r.get(k) === undefined) && !r.preview.includes('skipped'), r.preview.slice(-120));
  const next = await importBackup({ ...old({ loopOn: true, loopButton: false, loopHotkey: false }), version: '8.34' });
  check('8.34: the Section Loop settings come in',
    next.get('loopOn') === true && next.get('loopButton') === false && next.get('loopHotkey') === false && !next.preview.includes('skipped'), next.preview.slice(-120));
});

// 8.34 has no When a video opens and Pause other YouTube tabs: the default is used
sections.push(async () => {
  const r = await importBackup({ ...old({ quietRelated: true }), version: '8.34' });
  check('8.34: When a video opens and Pause other YouTube tabs uses its default', r.get('quietRelated') === true && ['openPause', 'pauseOthers'].every((k) => r.get(k) === undefined) && !r.preview.includes('skipped'), r.preview.slice(-120));
  const next = await importBackup({ ...old({ openPause: 'always', pauseOthers: true }), version: '8.35' });
  check('8.35: When a video opens and Pause other YouTube tabs comes in', Object.entries({ openPause: 'always', pauseOthers: true }).every(([k, v]) => next.get(k) === v) && !next.preview.includes('skipped'), next.preview.slice(-120));
});

// 8.35 has no Newest comments first: the default is used
sections.push(async () => {
  const r = await importBackup({ ...old({ quietRelated: true }), version: '8.35' });
  check('8.35: Newest comments first uses its default', r.get('quietRelated') === true && ['commentsNewest'].every((k) => r.get(k) === undefined) && !r.preview.includes('skipped'), r.preview.slice(-120));
  const next = await importBackup({ ...old({ commentsNewest: true }), version: '8.36' });
  check('8.36: Newest comments first comes in', Object.entries({ commentsNewest: true }).every(([k, v]) => next.get(k) === v) && !next.preview.includes('skipped'), next.preview.slice(-120));
});

// 8.36 has no Wheel and Speed: the defaults are used
sections.push(async () => {
  const r = await importBackup({ ...old({ quietRelated: true }), version: '8.36' });
  check('8.36: Wheel and Speed uses its defaults', r.get('quietRelated') === true && ['wheelSpeed', 'wheelVolume', 'speedStep', 'speedMax', 'speed'].every((k) => r.get(k) === undefined) && !r.preview.includes('skipped'), r.preview.slice(-120));
  const next = await importBackup({ ...old({ wheelSpeed: true, wheelVolume: true, speedStep: 0.05, speedMax: 4, speed: 3 }), version: '8.37' });
  check('8.37: the Wheel and Speed settings come in', Object.entries({ wheelSpeed: true, wheelVolume: true, speedStep: 0.05, speedMax: 4, speed: 3 }).every(([k, v]) => next.get(k) === v) && !next.preview.includes('skipped'), next.preview.slice(-120));
});

// 8.37 has no Player Extras: the defaults are used
sections.push(async () => {
  const r = await importBackup({ ...old({ quietRelated: true }), version: '8.37' });
  check('8.37: Player Extras uses its defaults', r.get('quietRelated') === true && ['boostOn', 'cinemaOn', 'cinemaDark', 'pipHotkey'].every((k) => r.get(k) === undefined) && !r.preview.includes('skipped'), r.preview.slice(-120));
  const next = await importBackup({ ...old({ boostOn: true, cinemaOn: true, cinemaDark: 65, pipHotkey: true }), version: '8.38' });
  check('8.38: the Player Extras settings come in', Object.entries({ boostOn: true, cinemaOn: true, cinemaDark: 65, pipHotkey: true }).every(([k, v]) => next.get(k) === v) && !next.preview.includes('skipped'), next.preview.slice(-120));
});

// 8.38 has no Mini Player: the defaults are used
sections.push(async () => {
  const r = await importBackup({ ...old({ quietRelated: true }), version: '8.38' });
  check('8.38: Mini Player uses its defaults', r.get('quietRelated') === true && ['miniOn', 'miniSize', 'miniCorner'].every((k) => r.get(k) === undefined) && !r.preview.includes('skipped'), r.preview.slice(-120));
  const next = await importBackup({ ...old({ miniOn: true, miniSize: 'large', miniCorner: 'left' }), version: '8.39' });
  check('8.39: the Mini Player settings come in', Object.entries({ miniOn: true, miniSize: 'large', miniCorner: 'left' }).every(([k, v]) => next.get(k) === v) && !next.preview.includes('skipped'), next.preview.slice(-120));
});

await Promise.all(sections.map((s) => s()));
await browser.close();
server.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
