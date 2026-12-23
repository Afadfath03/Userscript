// Video Filter backup: Export and Import of the global filter, the saved videos and the user's presets.
import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const SCRIPT = readFileSync(scriptPath('youtube-custom-collection.user.js'), 'utf8');

const FIXTURE = `<!doctype html><html><head><title>Sample Video - YouTube</title></head><body>
  <div id="movie_player">
    <video id="v" muted playsinline></video>
    <div class="ytp-chrome-bottom">
      <div class="ytp-right-controls">
        <button class="ytp-button ytp-settings-button" aria-label="Settings"></button>
      </div>
    </div>
  </div>
  <ytd-watch-metadata><h1>Sample Video</h1></ytd-watch-metadata>
</body></html>`;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(FIXTURE);
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ headless: true });
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${ok || !detail ? '' : `  [${detail}]`}`);
  if (!ok) failures++;
};
const show = (v) => JSON.stringify(v);

const NEUTRAL = { brightness: 100, contrast: 100, saturation: 100, hue: 0, sepia: 0, grayscale: 0, invert: 0, gamma: 1, sharpness: 0, temperature: 0, tint: 0, exposure: 0, shadows: 0, highlights: 0, disabled: [] };
const preset = (id, name, values, at = 1000) => ({ ...NEUTRAL, ...values, id, name, at });
const video = (title, values, at) => ({ ...NEUTRAL, ...values, at, title });
const MINE = [
  preset('pdefault1', 'My default', { brightness: 105, contrast: 110, saturation: 125 }, 1),
  preset('pnight001', 'Night anime', { brightness: 90, contrast: 105, gamma: 1.1 }, 2),
  preset('pdark0001', 'Dark room, late night', { brightness: 82, contrast: 94, saturation: 88, sepia: 18, gamma: 1.15 }, 3),
];
const STORE = {
  'ytc.vfPresets': MINE,
  'ytc.vfGlobal': { ...NEUTRAL, contrast: 104, saturation: 110 },
  'ytc.vfVideos': {
    vidAAA11111: video('Night city walk in the rain', { brightness: 120 }, 10),
    vidBBB22222: video('Old cartoon, episode 4', { contrast: 95, gamma: 1.3 }, 20),
  },
};
// What another browser exported: a global filter, five videos (one saved here too) and three presets
const INCOMING = {
  script: 'youtube-custom-collection',
  feature: 'videoFilter',
  format: 1,
  global: { ...NEUTRAL, brightness: 95, saturation: 120 },
  videos: {
    vidAAA11111: video('Night city walk in the rain', { sepia: 50 }, 5),
    vidNEW00001: video('Rainy forest', { hue: 20 }, 30),
    vidNEW00002: video('Late show clip', { invert: 5 }, 40),
    vidNEW00003: video('Concert, part 2', { grayscale: 30 }, 50),
    vidNEW00004: video('Train ride', { sharpness: 40 }, 60),
  },
  presets: [
    { ...NEUTRAL, name: 'Old film', brightness: 96, contrast: 108, saturation: 70, sepia: 40 },
    { ...NEUTRAL, name: 'Night anime', brightness: 85, contrast: 110, gamma: 1.2 },
    { ...NEUTRAL, name: 'My default', brightness: 105, contrast: 110, saturation: 125 },
  ],
};

async function setup(store = STORE, size = { width: 1280, height: 800 }) {
  const ctx = await browser.newContext({ viewport: size, permissions: ['clipboard-read', 'clipboard-write'], acceptDownloads: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(`no page error (${e.message})`, false));
  await page.addInitScript((initStore) => {
    window.__store = JSON.parse(JSON.stringify(initStore));
    window.__menu = [];
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = v; };
    window.GM_deleteValue = (k) => { delete window.__store[k]; };
    window.GM_listValues = () => Object.keys(window.__store);
    window.GM_registerMenuCommand = (name, cb) => { window.__menu.push({ name, cb }); return window.__menu.length; };
    window.GM_unregisterMenuCommand = () => {};
    window.GM_info = { script: { version: '8.12' } };
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
  }, store);
  await page.goto(`${base}/watch?v=vidZZZ99999`);
  await page.addScriptTag({ content: SCRIPT });
  await page.waitForTimeout(120);
  return { ctx, page };
}

const stored = (page, key) => page.evaluate((k) => window.__store[k], key);
const title = (page) => page.locator('#ytc-panel h2').textContent();
const rect = (page) => page.locator('#ytc-panel').evaluate((el) => { const r = el.getBoundingClientRect(); return `${r.width}x${r.height}`; });
const rowButton = (page, name) => page.locator('#ytc-panel button', { hasText: name }).first();
const clipboard = (page) => page.evaluate(() => navigator.clipboard.readText());
// Checklist as text: "[x] name | right text", "[-]" cannot be checked, "[~]" partly checked, "# heading",
// "<on>"/"<off>" for a replace toggle (its own row, or at the end of the row it sits in)
const listText = (page, card) => page.locator(`${card} .ytc-bk-list`).evaluate((list) => [...list.children].map((c) => {
  const sw = (b) => `<${b.getAttribute('aria-pressed') === 'true' ? 'on' : 'off'}>`;
  if (c.classList.contains('ytc-bk-sub')) return `# ${c.textContent}`;
  if (c.classList.contains('ytc-vf-iopt')) return `${sw(c.querySelector('button'))} ${c.textContent}`;
  const cb = c.querySelector('.ytc-bk-irow input');
  const mark = cb.disabled ? '-' : cb.indeterminate ? '~' : cb.checked ? 'x' : ' ';
  const inner = c.querySelector(':scope > .ytc-vf-itoggle');
  return `[${mark}] ${c.querySelector('.ytc-bk-name').textContent} | ${c.querySelector('.ytc-bk-cnt').textContent}${inner ? ` ${sw(inner)}` : ''}`;
}));
const item = (page, card, name) => page.locator(`${card} .ytc-bk-item`).filter({ has: page.locator('.ytc-bk-name', { hasText: new RegExp(`^${name.replace(/[()]/g, '\\$&')}$`) }) }).first();
const tick = (page, card, name) => item(page, card, name).locator('.ytc-bk-irow input').click();
// The details of a row, one entry per line
const lines = async (page, card, name) => {
  const row = item(page, card, name);
  if ((await row.locator('.ytc-bk-exp').getAttribute('aria-expanded')) !== 'true') await row.locator('.ytc-bk-exp').click();
  return row.locator('.ytc-bk-det > div').allTextContents();
};
// The per-video list inside Saved videos: "[x] title | status"
const videoRows = (page) => page.locator('#ytc-vf-import-preview .ytc-vf-iv').evaluateAll((rows) => rows.map((r) => {
  const cb = r.querySelector('input');
  return `[${cb.disabled ? '-' : cb.checked ? 'x' : ' '}] ${r.querySelector('.ytc-vf-iv-title').textContent} | ${r.querySelector('.ytc-vf-iv-st').textContent}`;
}));
const importText = (page) => page.locator('#ytc-vf-import').textContent();

async function openBackup(page, to) {
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Settings').cb());
  await page.waitForTimeout(60);
  await rowButton(page, 'Video Filter').click();
  await page.waitForTimeout(60);
  await page.locator('#ytc-panel button').filter({ has: page.getByText('Backup', { exact: true }) }).click();
  await page.waitForTimeout(60);
  if (to) {
    await rowButton(page, to).click();
    await page.waitForTimeout(60);
  }
}
async function paste(page, value) {
  await page.locator('#ytc-vf-backup').fill(typeof value === 'string' ? value : JSON.stringify(value));
  await page.waitForTimeout(80);
}
const IMPORT = '#ytc-vf-import-preview';

// 1. Where it opens from, the Backup page and the Escape stack
{
  const { ctx, page } = await setup();
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Settings').cb());
  await page.waitForTimeout(60);
  await rowButton(page, 'Video Filter').click();
  await page.waitForTimeout(60);
  const size = await rect(page);
  const rows = await page.locator('#ytc-panel button').evaluateAll((bs) => bs.map((b) => b.textContent));
  const at = (name) => rows.findIndex((t) => t.startsWith(name));
  check('module page: Backup sits under Saved Videos and above Reset',
    at('Saved Videos') > 0 && at('Backup') === at('Saved Videos') + 1 && at('Reset Video Filter') > at('Backup') && rows[at('Backup')].includes('File or JSON'), show(rows));
  check('module page: still fits without scrolling', await page.locator('#ytc-panel').evaluate((el) => el.scrollHeight <= el.clientHeight));
  await page.locator('#ytc-panel button').filter({ has: page.getByText('Backup', { exact: true }) }).click();
  await page.waitForTimeout(60);
  const home = await page.evaluate(() => ({
    crumb: document.querySelector('#ytc-panel .ytc-crumb').textContent,
    desc: document.querySelector('#ytc-panel .ytc-desc').textContent,
    rows: [...document.querySelectorAll('#ytc-panel button')].filter((b) => b.querySelector('.ytc-value')).map((b) => `${b.firstChild.textContent}|${b.querySelector('.ytc-value').textContent}`),
  }));
  check('Backup page: title, breadcrumb, note and its two rows',
    (await title(page)) === 'Backup' && home.crumb === 'Video Filter' && home.desc === 'Save your filters to a file, or add filters from one.' &&
    show(home.rows) === show(['Export|2 videos, 3 presets', 'Import|File or JSON']), show(home));
  check('Backup page: same panel size', (await rect(page)) === size);
  await rowButton(page, 'Export').click();
  await page.waitForTimeout(60);
  check('Export: title, breadcrumb and panel size',
    (await title(page)) === 'Export' && (await page.locator('#ytc-panel .ytc-crumb').textContent()) === 'Video Filter › Backup' && (await rect(page)) === size);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(60);
  check('Escape: from Export back to Backup', (await title(page)) === 'Backup');
  await rowButton(page, 'Import').click();
  await page.waitForTimeout(60);
  check('Import: title, breadcrumb, panel size and focus on the file button',
    (await title(page)) === 'Import' && (await page.locator('#ytc-panel .ytc-crumb').textContent()) === 'Video Filter › Backup' && (await rect(page)) === size &&
    (await page.evaluate(() => document.activeElement?.id)) === 'ytc-vf-backup-file-btn');
  await page.click('#ytc-panel .ytc-back');
  await page.waitForTimeout(60);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(60);
  check('Back then Escape: Backup, then Video Filter', (await title(page)) === 'Video Filter');
  await ctx.close();
  const { ctx: c2, page: p2 } = await setup({});
  await openBackup(p2);
  check('Backup page: with nothing saved the Export row names the global filter',
    (await rowButton(p2, 'Export').locator('.ytc-value').textContent()) === 'Global Default');
  await c2.close();
}

// 2. Export
{
  const { ctx, page } = await setup();
  await openBackup(page, 'Export');
  const EXPORT = '#ytc-panel .ytc-bk-card';
  const list = await listText(page, EXPORT);
  check('Export: Global Default, Shorts Default, saved videos, then the user\'s presets; no built-in preset',
    show(list) === show(['[x] Global Default | 2 changes', '[-] Shorts Default | None', '[x] Saved videos | 2 videos', '# Your presets', '[x] My default | 3 changes', '[x] Night anime | 3 changes', '[x] Dark room, late night | 5 changes']), show(list));
  check('Export: heading and the same three formats as the root Backup',
    (await page.locator(`${EXPORT} .ytc-bk-title`).textContent()) === 'Select what to export' &&
    show(await page.getByRole('radiogroup', { name: 'Format' }).getByRole('radio').allTextContents()) === show(['JSON', 'Compact', 'TXT']));
  check('Export: every checkbox has a label', await page.locator(`${EXPORT} input[type="checkbox"]`).evaluateAll((cbs) => cbs.every((cb) => cb.labels.length === 1)));
  const details = await page.locator(`${EXPORT} .ytc-bk-item`).evaluateAll((items) => items.map((i) => { i.querySelector('.ytc-bk-exp').click(); return i.querySelector('.ytc-bk-det').hidden ? 'hidden' : i.querySelector('.ytc-bk-det').textContent; }));
  check('Export: the arrow opens the values, or the video titles',
    details[0] === 'Contrast 104%, Saturation 110%' && details[1] === 'Shorts use Global Default' && details[2] === 'Night city walk in the rain · Old cartoon, episode 4' && details[4] === 'Brightness 90%, Contrast 105%, Gamma 1.10', show(details));

  await page.click('#ytc-vf-export-copy');
  await page.waitForTimeout(80);
  const all = JSON.parse(await clipboard(page));
  check('Export Copy: a Video Filter backup with the global filter, the videos and the presets',
    all.script === 'youtube-custom-collection' && all.feature === 'videoFilter' && all.format === 1 && typeof all.exportedAt === 'string' &&
    all.global.contrast === 104 && Object.keys(all.videos).length === 2 && all.videos.vidBBB22222.title === 'Old cartoon, episode 4' && all.presets.length === 3, show(Object.keys(all)));
  check('Export Copy: presets carry a name and values, not their id or creation time',
    all.presets.every((p) => !('id' in p) && !('at' in p)) && all.presets[1].name === 'Night anime' && all.presets[1].gamma === 1.1, show(all.presets[1]));
  check('Export Copy: the button says Copied', (await page.locator('#ytc-vf-export-copy').textContent()) === 'Copied');

  await tick(page, EXPORT, 'Global Default');
  await tick(page, EXPORT, 'Night anime');
  check('Export: with something unchecked the link offers Select all', (await page.locator('#ytc-vf-export-all').textContent()) === 'Select all');
  await page.click('#ytc-vf-export-copy');
  await page.waitForTimeout(80);
  const some = JSON.parse(await clipboard(page));
  check('Export Copy: only what is checked goes out',
    !('global' in some) && Object.keys(some.videos).length === 2 && show(some.presets.map((p) => p.name)) === show(['My default', 'Dark room, late night']), show(some.presets?.map((p) => p.name)));

  await page.getByRole('radio', { name: 'Compact' }).click();
  await page.click('#ytc-vf-export-copy');
  await page.waitForTimeout(80);
  const compact = await clipboard(page);
  check('Export Compact: one line of the same JSON', !compact.includes('\n') && JSON.parse(compact).presets.length === 2);
  await page.getByRole('radio', { name: 'TXT' }).click();
  check('Export TXT: the download button follows the format', (await page.locator('#ytc-vf-export-download').textContent()) === 'Download .txt');
  await page.click('#ytc-vf-export-copy');
  await page.waitForTimeout(80);
  const txt = await clipboard(page);
  check('Export TXT: a readable list of what is checked',
    txt.startsWith('youtube-custom-collection Video Filter backup (8.12)') && !txt.includes('[Global Default]') &&
    txt.includes('[Saved videos]\n  Night city walk in the rain (vidAAA11111): Brightness 120%') && txt.includes('[Presets]\n  My default: Brightness 105%, Contrast 110%, Saturation 125%'), txt);

  await page.getByRole('radio', { name: 'JSON' }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#ytc-vf-export-download')]);
  check('Export Download: a dated .json file named for the Video Filter',
    /^youtube-custom-collection-video-filter-\d{4}-\d{2}-\d{2}\.json$/.test(download.suggestedFilename()), download.suggestedFilename());
  check('Export Download: the button says Downloaded', (await page.locator('#ytc-vf-export-download').textContent()) === 'Downloaded');

  await page.click('#ytc-vf-export-all');
  await page.click('#ytc-vf-export-all');
  check('Export: Deselect all greys out Copy and Download',
    (await page.locator('#ytc-vf-export-copy').isDisabled()) && (await page.locator('#ytc-vf-export-download').isDisabled()) && (await page.locator('#ytc-vf-export-all').textContent()) === 'Select all');
  check('Export: nothing was written to storage', show(await stored(page, 'ytc.vfPresets')) === show(MINE));
  await ctx.close();

  // Nothing saved yet
  const { ctx: c2, page: p2 } = await setup({});
  await openBackup(p2, 'Export');
  const empty = await listText(p2, EXPORT);
  check('Export with nothing saved: the videos row cannot be checked and the presets heading says none',
    show(empty) === show(['[x] Global Default | No changes', '[-] Shorts Default | None', '[-] Saved videos | None', '# Your presets: none yet']), show(empty));
  check('Export with nothing saved: Deselect all then Select all skips the greyed out row', await (async () => {
    await p2.click('#ytc-vf-export-all');
    await p2.click('#ytc-vf-export-all');
    return show(await listText(p2, EXPORT)) === show(empty) && (await p2.locator('#ytc-vf-export-all').textContent()) === 'Deselect all';
  })());
  await c2.close();

  // Clipboard blocked: the text is offered for selecting by hand
  const { ctx: c3, page: p3 } = await setup();
  await p3.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('blocked')); });
  await openBackup(p3, 'Export');
  await p3.click('#ytc-vf-export-copy');
  await p3.waitForTimeout(80);
  check('Export with the clipboard blocked: the backup is selected in a labelled box',
    (await p3.locator('#ytc-vf-export-fallback').isVisible()) && JSON.parse(await p3.inputValue('#ytc-vf-export-fallback')).feature === 'videoFilter' &&
    (await p3.locator('label[for="ytc-vf-export-fallback"]').textContent()) === 'Select and copy backup' &&
    (await p3.locator('#ytc-panel .ytc-status').last().textContent()) === 'Clipboard blocked. Select and copy below, or use Download.');
  await c3.close();
}

// 3. Import: preview, then apply
{
  const { ctx, page } = await setup();
  await openBackup(page, 'Import');
  const size = await rect(page);
  check('Import: the note says what is added and when a second click is asked',
    (await page.locator('#ytc-panel .ytc-bk-warn').textContent()) === 'Import adds what is new. Where the preview says "Replaces yours", Import asks for a second click first.');
  check('Import: empty source card with its hint and a labelled box',
    (await page.locator('#ytc-panel .ytc-bk-hint').first().textContent()) === 'Also reads the filters inside a full Custom Collection backup.' &&
    (await page.locator('label[for="ytc-vf-backup"]').textContent()) === 'Or paste JSON' && (await page.locator(IMPORT).count()) === 0);

  await paste(page, INCOMING);
  const rows = await listText(page, IMPORT);
  check('Import preview: one row per kind, with what would happen; both replace toggles start off',
    show(rows) === show(['[x] Global Default | Replaces yours', '[x] Saved videos | 4 new, 1 already saved <off>', '# Presets', '<off> Replace your presets that have the same name',
      '[x] Old film | New', '[x] Night anime | As "Night anime (imported)"', '[-] My default | Already here']), show(rows));
  check('Import preview: button counts the checked rows; nothing is stored yet',
    (await importText(page)) === 'Import 4 checked items' && show(await stored(page, 'ytc.vfPresets')) === show(MINE) && (await stored(page, 'ytc.vfGlobal')).contrast === 104);
  check('Import preview: pasted text locks the file button and offers Clear',
    (await page.locator('#ytc-vf-backup-file-btn').isDisabled()) && (await page.locator('#ytc-vf-backup-paste-clear').isVisible()));
  const why = {
    global: await lines(page, IMPORT, 'Global Default'),
    old: await lines(page, IMPORT, 'Old film'),
    night: await lines(page, IMPORT, 'Night anime'),
    mine: await lines(page, IMPORT, 'My default'),
  };
  check('Import preview: a row says why, then the values in the file; a row left out says only why',
    show(why.global) === show(['Replaces your Global Default.', 'Brightness 95%, Saturation 120%']) &&
    show(why.old) === show(['Not in your presets yet.', 'Brightness 96%, Contrast 108%, Saturation 70%, Sepia 40%']) &&
    show(why.night) === show(['You already have "Night anime" with other values, so this one is saved as "Night anime (imported)".', 'Brightness 85%, Contrast 110%, Gamma 1.20']) &&
    show(why.mine) === show(['You already have this preset.']), show(why));
  await item(page, IMPORT, 'Saved videos').locator('.ytc-bk-exp').click();
  check('Import preview: Saved videos opens its videos, new ones first and newest first',
    show(await videoRows(page)) === show(['[x] Train ride | New', '[x] Concert, part 2 | New', '[x] Late show clip | New', '[x] Rainy forest | New', '[-] Night city walk in the rain | Already saved']) &&
    (await page.locator(`${IMPORT} .ytc-vf-icount`).textContent()) === '4 new videos checked, 253 places free.' && (await page.locator('#ytc-vf-import-search').count()) === 0,
    show(await videoRows(page)));
  check('Import preview: same panel size, no sideways scroll',
    (await rect(page)) === size && (await page.locator('#ytc-panel').evaluate((el) => el.scrollWidth === el.clientWidth)));

  // Escape in the box with text only leaves the box
  await page.focus('#ytc-vf-backup');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(40);
  check('Escape in the filled box: focus moves to Close and the text stays',
    (await title(page)) === 'Import' && (await page.inputValue('#ytc-vf-backup')).length > 50 && (await page.evaluate(() => document.activeElement.classList.contains('ytc-close'))));

  // Unchecked, the global filter keeps the user's own; with nothing replaced Import runs on one click
  await tick(page, IMPORT, 'Global Default');
  check('Import preview: an unchecked global filter is kept, and the button follows',
    (await importText(page)) === 'Import 3 checked items' && (await item(page, IMPORT, 'Global Default').locator('.ytc-bk-cnt').textContent()) === 'Keeps yours' &&
    show(await lines(page, IMPORT, 'Global Default')) === show(['Your Global Default is kept.']));
  await page.click('#ytc-vf-import');
  await page.waitForTimeout(100);
  const presets = await stored(page, 'ytc.vfPresets');
  const videos = await stored(page, 'ytc.vfVideos');
  check('Import: presets are added after the user\'s own; the clashing name is marked (imported)',
    show(presets.map((p) => p.name)) === show(['My default', 'Night anime', 'Dark room, late night', 'Old film', 'Night anime (imported)']) &&
    presets[4].brightness === 85 && presets[1].brightness === 90 && presets.slice(3).every((p) => /^p[a-z0-9]{3,15}$/.test(p.id)) && new Set(presets.map((p) => p.id)).size === 5, show(presets.map((p) => p.name)));
  check('Import: new videos are added; a video saved here keeps its own filter',
    Object.keys(videos).length === 6 && videos.vidAAA11111.brightness === 120 && videos.vidAAA11111.sepia === 0 && videos.vidNEW00004.sharpness === 40 && videos.vidNEW00004.title === 'Train ride', show(Object.keys(videos)));
  check('Import: the unchecked global filter is left alone', (await stored(page, 'ytc.vfGlobal')).contrast === 104);
  check('Import: the status line says what came in', (await page.locator('#ytc-panel .ytc-status').last().textContent()) === 'Imported 4 videos and 2 presets.');
  const after = await listText(page, IMPORT);
  check('Import: the preview is drawn again from what is stored now',
    show(after) === show(['[x] Global Default | Replaces yours', '[-] Saved videos | 5 already saved <off>', '# Presets', '[-] Old film | Already here',
      '[-] Night anime | Already here as "Night anime (imported)"', '[-] My default | Already here']), show(after));
  check('Import: a preset left out because its values are taken names the one that has them',
    show(await lines(page, IMPORT, 'Night anime')) === show(['Preset "Night anime (imported)" already has these values.']));
  check('Import: panel size is unchanged', (await rect(page)) === size);

  // Replacing the global filter takes a second click
  await page.click('#ytc-vf-import');
  await page.waitForTimeout(60);
  const armed = await page.locator('#ytc-vf-import').evaluate((b) => ({ armed: b.classList.contains('is-armed'), color: getComputedStyle(b).color, weight: getComputedStyle(b).fontWeight }));
  check('Import: replacing something of yours arms the button first; nothing is stored yet',
    (await importText(page)) === 'Click again to replace 1 of yours' && armed.armed && (await stored(page, 'ytc.vfGlobal')).contrast === 104, show(armed));
  check('Import armed: dark red bold text on the red tint (4.99:1 in the light theme)', armed.color === 'rgb(179, 38, 30)' && Number(armed.weight) >= 600, show(armed));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(40);
  check('Import armed: Escape stands it down and stays on Import',
    (await importText(page)) === 'Import 1 checked item' && (await title(page)) === 'Import' && (await stored(page, 'ytc.vfGlobal')).contrast === 104);
  await page.click('#ytc-vf-import');
  await page.click('#ytc-vf-import');
  await page.waitForTimeout(150);
  check('Import: the second click replaces the global filter and it reaches the video',
    (await stored(page, 'ytc.vfGlobal')).brightness === 95 && (await stored(page, 'ytc.vfGlobal')).contrast === 100 &&
    (await page.evaluate(() => document.getElementById('v').style.filter)).includes('brightness(95%)') &&
    (await page.locator('#ytc-panel .ytc-status').last().textContent()) === 'Replaced your Global Default.');

  // The saved video with other values comes in only with its toggle on
  await page.click('#ytc-vf-import-rv');
  await page.waitForTimeout(60);
  check('Replace videos: on, the saved video with other values is checked and replaces yours; focus stays on the toggle',
    (await listText(page, IMPORT))[1] === '[x] Saved videos | 1 replaced <on>' && (await page.evaluate(() => document.activeElement?.id)) === 'ytc-vf-import-rv' &&
    (await importText(page)) === 'Import 1 checked item', show(await listText(page, IMPORT)));
  await item(page, IMPORT, 'Saved videos').locator('.ytc-bk-exp').click();
  check('Replace videos: the list says which one replaces yours',
    (await videoRows(page))[0] === '[x] Night city walk in the rain | Replaces yours' && (await videoRows(page))[1] === '[-] Train ride | Same as yours', show(await videoRows(page)));
  await page.click('#ytc-vf-import');
  check('Replace videos: Import asks for a second click', (await importText(page)) === 'Click again to replace 1 of yours');
  await page.click('#ytc-vf-import');
  await page.waitForTimeout(100);
  check('Replace videos: the video takes the values in the file and keeps its title',
    (await stored(page, 'ytc.vfVideos')).vidAAA11111.sepia === 50 && (await stored(page, 'ytc.vfVideos')).vidAAA11111.brightness === 100 &&
    (await stored(page, 'ytc.vfVideos')).vidAAA11111.title === 'Night city walk in the rain' &&
    (await page.locator('#ytc-panel .ytc-status').last().textContent()) === 'Imported 1 video (1 replaced).');
  check('Import: with nothing left the button is off and says so, and the toggle is gone',
    (await page.locator('#ytc-vf-import').isDisabled()) && (await importText(page)) === 'Nothing new to import' &&
    (await listText(page, IMPORT))[0] === '[-] Global Default | Same as yours' && (await page.locator('#ytc-vf-import-all').isDisabled()) &&
    (await page.locator('#ytc-vf-import-rv').count()) === 0);

  await page.click('#ytc-vf-backup-paste-clear');
  check('Import: Clear empties the box and removes the preview',
    (await page.inputValue('#ytc-vf-backup')) === '' && (await page.locator(IMPORT).count()) === 0 && !(await page.locator('#ytc-vf-backup-file-btn').isDisabled()));

  // The imported presets are ordinary presets
  await page.click('#ytc-panel .ytc-back');
  await page.waitForTimeout(60);
  await page.click('#ytc-panel .ytc-back');
  await page.waitForTimeout(60);
  check('module page: the counts follow the import',
    (await rowButton(page, 'Presets').locator('.ytc-value').textContent()) === '5 built-in, 5 yours' && (await rowButton(page, 'Saved Videos').locator('.ytc-value').textContent()) === '6/255');
  await ctx.close();
}

// 4. Import from a file, from a full Custom Collection backup, and what is refused
{
  const { ctx, page } = await setup();
  await openBackup(page, 'Import');
  await page.setInputFiles('#ytc-vf-backup-file', { name: 'filters.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(INCOMING)) });
  await page.waitForTimeout(120);
  check('Import from a file: the name shows, the box is locked, the preview appears',
    (await page.locator('#ytc-panel .ytc-bk-file-name').textContent()) === 'filters.json' && (await page.locator('#ytc-vf-backup').isDisabled()) &&
    (await importText(page)) === 'Import 4 checked items' &&
    (await page.locator('#ytc-panel .ytc-bk-hint').first().textContent()) === 'Clear the selected file to paste JSON instead.');
  await page.click('#ytc-vf-backup-file-clear');
  check('Import from a file: Clear removes the file and the preview',
    (await page.locator(IMPORT).count()) === 0 && !(await page.locator('#ytc-vf-backup').isDisabled()));

  // A full backup: only its filters are read
  await paste(page, { script: 'youtube-custom-collection', format: 1, settings: { quietOn: true, gridColumns: 5, vfShorts: true, vfGlobal: INCOMING.global, vfPresets: [preset('pfull0001', 'From full backup', { hue: 33 })] } });
  const full = await listText(page, IMPORT);
  check('Import from a full backup: its global filter and presets are offered',
    show(full) === show(['[x] Global Default | Replaces yours', '# Presets', '[x] From full backup | New']), show(full));
  await page.click('#ytc-vf-import');
  await page.click('#ytc-vf-import');
  await page.waitForTimeout(100);
  check('Import from a full backup: other settings in it are ignored',
    (await stored(page, 'ytc.quietOn')) === undefined && (await stored(page, 'ytc.gridColumns')) === undefined && (await stored(page, 'ytc.vfShorts')) === undefined &&
    (await stored(page, 'ytc.vfPresets')).at(-1).name === 'From full backup' && (await stored(page, 'ytc.vfGlobal')).brightness === 95 &&
    (await page.locator('#ytc-panel .ytc-status').last().textContent()) === 'Imported 1 preset, and replaced your Global Default.');

  const error = async (value) => {
    await paste(page, value);
    return (await page.locator(IMPORT).count()) === 0 ? page.locator('#ytc-panel .ytc-bk-err').textContent() : 'preview shown';
  };
  check('Import: text that is not JSON', (await error('hello')) === 'That is not valid JSON.');
  check('Import: JSON without filters', (await error({ hello: 1 })) === 'No filters found in this text.' && (await error([1, 2])) === 'No filters found in this text.');
  check('Import: a full backup without filters', (await error({ script: 'youtube-custom-collection', settings: { quietOn: true } })) === 'No filters found in this text.');
  check('Import: an export of another script', (await error({ script: 'youtube-music-custom-collection', presets: INCOMING.presets })) === 'This export belongs to "youtube-music-custom-collection".');

  // Broken entries are left out and counted; the sound ones still come in
  await paste(page, {
    script: 'youtube-custom-collection',
    feature: 'videoFilter',
    global: { brightness: 999 },
    videos: { 'bad id!': video('x', {}, 1), vidGOOD0001: video('Good one', { hue: 5 }, 2), vidBAD00001: { contrast: 'high' } },
    presets: [{ name: '   ', hue: 1 }, { hue: 2 }, { name: 'Broken', gamma: 9 }, 'text', { name: '  Fine   one  ', hue: 44 }, { name: 'Custom', hue: 45 }, { name: 'Fine one', hue: 46 }],
  });
  const mixed = await listText(page, IMPORT);
  check('Import: broken entries are left out, names are cleaned, reserved and repeated names are marked (imported)',
    show(mixed) === show(['[x] Saved videos | 1 new', '# Presets', '[x] Fine one | New', '[x] Custom | As "Custom (imported)"', '[x] Fine one | As "Fine one (imported)"']), show(mixed));
  check('Import: a name the Preset menu uses says so',
    show(await lines(page, IMPORT, 'Custom')) === show(['"Custom" is a name the Preset menu uses, so this one is saved as "Custom (imported)".', 'Hue 45deg']));
  check('Import: the hint counts what will be skipped', (await page.locator('#ytc-vf-import-hint').textContent()) === '7 invalid entries will be skipped.');
  await page.click('#ytc-vf-import');
  await page.waitForTimeout(100);
  check('Import: only the sound entries are stored, on one click since nothing is replaced',
    show((await stored(page, 'ytc.vfPresets')).slice(-3).map((p) => p.name)) === show(['Fine one', 'Custom (imported)', 'Fine one (imported)']) && 'vidGOOD0001' in (await stored(page, 'ytc.vfVideos')) &&
    !('vidBAD00001' in (await stored(page, 'ytc.vfVideos'))) && (await stored(page, 'ytc.vfGlobal')).brightness === 95);

  // Two presets in one file with the same values: the second is already here once the first is placed
  await paste(page, { presets: [{ name: 'Twin A', invert: 12 }, { name: 'Twin B', invert: 12 }] });
  check('Import: a preset repeated inside the file is offered once',
    show(await listText(page, IMPORT)) === show(['# Presets', '[x] Twin A | New', '[-] Twin B | Already here as "Twin A"']), show(await listText(page, IMPORT)));
  await ctx.close();
}

// 5. Preset names: replace keeps the name and the place, built-in presets are never replaced, (imported 2), names cut to fit
{
  const store = { ...STORE, 'ytc.vfPresets': [...MINE, preset('pcoolimp1', 'Cool (imported)', { hue: -30 }, 4)] };
  const { ctx, page } = await setup(store);
  await openBackup(page, 'Import');
  await paste(page, { presets: [
    { name: 'Night anime', brightness: 85, contrast: 110, gamma: 1.2 },
    { name: 'Cool', brightness: 98, contrast: 112, saturation: 85 },
    { name: 'Dark room, late night', hue: 7 },
  ] });
  check('preset names: off, a taken name is marked (imported), then (imported 2), cut to 24 characters',
    show(await listText(page, IMPORT)) === show(['# Presets', '<off> Replace your presets that have the same name', '[x] Night anime | As "Night anime (imported)"',
      '[x] Cool | As "Cool (imported 2)"', '[x] Dark room, late night | As "Dark room, la (imported)"']), show(await listText(page, IMPORT)));
  check('preset names: a built-in name says it cannot be changed',
    show(await lines(page, IMPORT, 'Cool')) === show(['"Cool" is a built-in preset and cannot be changed, so this one is saved as "Cool (imported 2)".', 'Brightness 98%, Contrast 112%, Saturation 85%']));
  check('preset names: the switch track is #8f8f8f while off', (await page.locator('.ytc-vf-iopt .ytc-switch').evaluate((s) => getComputedStyle(s).backgroundColor)) === 'rgb(143, 143, 143)');
  await page.click('#ytc-vf-import-rp');
  await page.waitForTimeout(60);
  check('preset names: on, a preset with the name of one of yours replaces its values; a built-in still does not',
    show(await listText(page, IMPORT)) === show(['# Presets', '<on> Replace your presets that have the same name', '[x] Night anime | Replaces yours',
      '[x] Cool | As "Cool (imported 2)"', '[x] Dark room, late night | Replaces yours']) && (await page.evaluate(() => document.activeElement?.id)) === 'ytc-vf-import-rp',
    show(await listText(page, IMPORT)));
  check('preset names: the details name the preset that changes',
    show(await lines(page, IMPORT, 'Night anime')) === show(['Replaces the values of your "Night anime".', 'Brightness 85%, Contrast 110%, Gamma 1.20']));
  await page.click('#ytc-vf-import');
  check('two steps: the button counts what would be replaced', (await importText(page)) === 'Click again to replace 2 of yours');
  await tick(page, IMPORT, 'Dark room, late night');
  check('two steps: changing a checkbox stands the button down', (await importText(page)) === 'Import 2 checked items' && !(await page.locator('#ytc-vf-import').evaluate((b) => b.classList.contains('is-armed'))));
  await page.click('#ytc-vf-import');
  check('two steps: armed again for the one left', (await importText(page)) === 'Click again to replace 1 of yours');
  await page.keyboard.press('Tab');
  await page.waitForTimeout(40);
  check('two steps: leaving the button stands it down', (await importText(page)) === 'Import 2 checked items');
  await page.click('#ytc-vf-import');
  await page.click('#ytc-vf-import');
  await page.waitForTimeout(100);
  const list = await stored(page, 'ytc.vfPresets');
  check('preset names: the replaced preset keeps its id, name and place; the unchecked one is untouched',
    show(list.map((p) => `${p.id}:${p.name}`)) === show(['pdefault1:My default', 'pnight001:Night anime', 'pdark0001:Dark room, late night', 'pcoolimp1:Cool (imported)', `${list[4]?.id}:Cool (imported 2)`]) &&
    list[1].brightness === 85 && list[1].gamma === 1.2 && list[2].brightness === 82 && list[3].hue === -30, show(list.map((p) => p.name)));
  check('preset names: the status line counts the replaced preset', (await page.locator('#ytc-panel .ytc-status').last().textContent()) === 'Imported 2 presets (1 replaced).');
  await ctx.close();
}

// 6. Limits: 16 presets, 255 videos
{
  const many = Array.from({ length: 15 }, (_, i) => preset(`pfull${String(i).padStart(3, '0')}`, `Look ${i + 1}`, { brightness: 60 + i }, i));
  const { ctx, page } = await setup({ 'ytc.vfPresets': many });
  await openBackup(page, 'Import');
  const three = { presets: [{ name: 'One', hue: 1 }, { name: 'Two', hue: 2 }, { name: 'Three', hue: 3 }] };
  await paste(page, three);
  check('preset limit: only as many presets are checked as there are free places',
    show(await listText(page, IMPORT)) === show(['# Presets', '[x] One | New', '[ ] Two | New', '[ ] Three | New']) &&
    (await importText(page)) === 'Import 1 checked item' && !(await page.locator('#ytc-vf-import').isDisabled()), show(await listText(page, IMPORT)));
  const height = await page.locator(IMPORT).evaluate((el) => el.getBoundingClientRect().height);
  await tick(page, IMPORT, 'Two');
  await tick(page, IMPORT, 'Three');
  check('preset limit: checking more than fits greys out Import and says why',
    (await page.locator('#ytc-vf-import').isDisabled()) && (await page.locator('#ytc-vf-import-hint').textContent()) === 'Only 1 of 16 preset places is free. Uncheck 2 presets.');
  check('preset limit: the reason does not move the card', (await page.locator(IMPORT).evaluate((el) => el.getBoundingClientRect().height)) === height);
  await tick(page, IMPORT, 'One');
  await tick(page, IMPORT, 'Two');
  check('preset limit: back within the limit Import works again',
    !(await page.locator('#ytc-vf-import').isDisabled()) && (await page.locator('#ytc-vf-import-hint').textContent()) === '');
  await page.click('#ytc-vf-import');
  await page.waitForTimeout(100);
  const list = await stored(page, 'ytc.vfPresets');
  check('preset limit: the checked preset fills the last place', list.length === 16 && list[15].name === 'Three');
  check('preset limit: at 16 nothing is checked and checking one is refused', await (async () => {
    const rows = await listText(page, IMPORT);
    await tick(page, IMPORT, 'One');
    return show(rows) === show(['# Presets', '[ ] One | New', '[ ] Two | New', '[-] Three | Already here']) && (await page.locator('#ytc-vf-import').isDisabled()) &&
      (await page.locator('#ytc-vf-import-hint').textContent()) === 'All 16 preset places are taken. Uncheck 1 preset.';
  })());
  await ctx.close();

  const videos = {};
  for (let i = 0; i < 254; i++) videos[`vidCap${String(i).padStart(4, '0')}`] = video(`Video ${i}`, { brightness: 110 }, 1000 + i);
  const { ctx: c2, page: p2 } = await setup({ 'ytc.vfVideos': videos });
  await openBackup(p2, 'Import');
  await paste(p2, { videos: { vidOLD00001: video('Older', { hue: 1 }, 5), vidNEWEST01: video('Newest', { hue: 2 }, 9000), vidMID00001: video('Middle', { hue: 3 }, 50) } });
  await item(p2, IMPORT, 'Saved videos').locator('.ytc-bk-exp').click();
  check('video limit: the newest videos are checked as far as free places go',
    show(await listText(p2, IMPORT)) === show(['[~] Saved videos | 1 of 3 new']) &&
    show(await videoRows(p2)) === show(['[x] Newest | New', '[ ] Middle | New', '[ ] Older | New']) &&
    (await p2.locator(`${IMPORT} .ytc-vf-icount`).textContent()) === '1 new video checked, 1 place free.', show(await listText(p2, IMPORT)));
  await p2.click('#ytc-vf-import');
  await p2.waitForTimeout(100);
  const map = await stored(p2, 'ytc.vfVideos');
  check('video limit: nothing saved here is pushed out',
    Object.keys(map).length === 255 && 'vidNEWEST01' in map && 'vidCap0000' in map && !('vidOLD00001' in map) &&
    show(await listText(p2, IMPORT)) === show(['[ ] Saved videos | 0 of 2 new, 1 already saved']), show(await listText(p2, IMPORT)));
  await item(p2, IMPORT, 'Saved videos').locator('.ytc-bk-exp').click();
  await p2.click('#ytc-vfimp-v-vidMID00001');
  check('video limit: with no place free a checked video is refused and the line says so',
    (await p2.locator('#ytc-vf-import').isDisabled()) && (await p2.locator('#ytc-vf-import-hint').textContent()) === 'All 255 video places are taken. Uncheck 1 video.' &&
    (await p2.locator(`${IMPORT} .ytc-vf-icount`).textContent()) === '1 new video checked, 0 places free. Uncheck 1.');
  await c2.close();
}

// 7. Many videos: picking one by one, the box that checks what fits, search, and a second click before replacing
{
  const pad = (n) => String(n).padStart(7, '0');
  const mine = {};
  for (let i = 0; i < 100; i++) mine[`vidS${pad(i)}`] = video(`Saved ${i}`, { brightness: 110 }, i);
  const file = {};
  for (let i = 0; i < 175; i++) file[`vidN${pad(i)}`] = video(`Clip ${i}`, { hue: 4 }, 1000 + i);
  for (let i = 0; i < 37; i++) file[`vidS${pad(i)}`] = video(`Saved ${i}`, { hue: 9 }, 500 + i);
  for (let i = 37; i < 39; i++) file[`vidS${pad(i)}`] = video(`Saved ${i}`, { brightness: 110 }, 500 + i);
  const { ctx, page } = await setup({ 'ytc.vfVideos': mine });
  await openBackup(page, 'Import');
  await paste(page, { videos: file });
  check('many videos: the box is partly checked and the row counts what is checked',
    show(await listText(page, IMPORT)) === show(['[~] Saved videos | 155 of 175 new, 39 already saved <off>']) && (await importText(page)) === 'Import 1 checked item',
    show(await listText(page, IMPORT)));
  await item(page, IMPORT, 'Saved videos').locator('.ytc-bk-exp').click();
  const rows = await videoRows(page);
  check('many videos: newest new videos are checked up to the free places, then saved ones, then the same ones',
    rows.length === 214 && rows[0] === '[x] Clip 174 | New' && rows[154] === '[x] Clip 20 | New' && rows[155] === '[ ] Clip 19 | New' &&
    rows[175] === '[-] Saved 36 | Already saved' && rows.at(-1) === '[-] Saved 37 | Same as yours' &&
    (await page.locator(`${IMPORT} .ytc-vf-icount`).textContent()) === '155 new videos checked, 155 places free.', show([rows[0], rows[154], rows[155], rows[175], rows.at(-1)]));
  const geo = await page.evaluate(() => {
    const box = document.querySelector('#ytc-vf-import-preview .ytc-vf-ilist');
    const on = document.querySelector('.ytc-vf-iv:not(.is-off)');
    const off = document.querySelector('.ytc-vf-iv.is-off');
    const h = (el) => Math.round(el.getBoundingClientRect().height);
    return {
      box: h(box), over: getComputedStyle(box).overscrollBehaviorY, row: h(on), toggle: h(document.getElementById('ytc-vf-import-rv')),
      irow: h(document.querySelector('#ytc-vf-import-preview .ytc-bk-irow')), title: on.title,
      cursors: [getComputedStyle(on).cursor, getComputedStyle(off).cursor, getComputedStyle(off.querySelector('input')).cursor].join(','),
      label: document.querySelector('label[for="ytc-vf-import-search"]')?.textContent, placeholder: document.getElementById('ytc-vf-import-search')?.placeholder,
    };
  });
  check('many videos: a 44px row, a five-row box that does not hand its scroll to the panel, full titles on hover',
    geo.box === 220 && geo.over === 'auto' && geo.row === 44 && geo.toggle === 44 && geo.irow === 44 && geo.title === 'Clip 174', show(geo));
  check('many videos: rows that can be checked point, the others say not allowed',
    geo.cursors === 'pointer,not-allowed,not-allowed', geo.cursors);
  check('many videos: a labelled search field over the list', geo.label === 'Search' && geo.placeholder === 'Title or video ID', show(geo));

  const cardHeight = await page.locator(IMPORT).evaluate((el) => el.getBoundingClientRect().height);
  await page.click('#ytc-vfimp-v-vidN0000019');
  const warn = await page.locator(`${IMPORT} .ytc-vf-icount`).evaluate((el) => ({ text: el.textContent, color: getComputedStyle(el).color }));
  check('many videos: one more than fits warns above the list and greys out Import',
    warn.text === '156 new videos checked, 155 places free. Uncheck 1.' && warn.color === 'rgb(161, 92, 0)' &&
    (await page.locator('#ytc-vf-import-hint').textContent()) === 'Only 155 video places are free. Uncheck 1 video.' && (await page.locator('#ytc-vf-import').isDisabled()), show(warn));
  check('many videos: the warning does not move the card', (await page.locator(IMPORT).evaluate((el) => el.getBoundingClientRect().height)) === cardHeight);
  await tick(page, IMPORT, 'Saved videos');
  check('many videos: the partly checked box goes back to what fits',
    show(await listText(page, IMPORT)) === show(['[~] Saved videos | 155 of 175 new, 39 already saved <off>']) && !(await page.isChecked('#ytc-vfimp-v-vidN0000019')));
  await tick(page, IMPORT, 'Saved videos');
  check('many videos: clicked again it unchecks every video',
    show(await listText(page, IMPORT)) === show(['[ ] Saved videos | 0 of 175 new, 39 already saved <off>']) && (await importText(page)) === 'Select at least one item' &&
    (await page.locator('#ytc-vf-import-all').textContent()) === 'Select all');
  await tick(page, IMPORT, 'Saved videos');
  check('many videos: and once more checks what fits', show(await listText(page, IMPORT)) === show(['[~] Saved videos | 155 of 175 new, 39 already saved <off>']));

  await page.fill('#ytc-vf-import-search', 'Clip 42');
  check('search: narrows the list by title; the counts still cover every video',
    show(await videoRows(page)) === show(['[x] Clip 42 | New']) && (await page.locator(`${IMPORT} .ytc-vf-icount`).textContent()) === '155 new videos checked, 155 places free.' &&
    (await page.locator(`${IMPORT} .ytc-vf-ilist`).evaluate((el) => Math.round(el.getBoundingClientRect().height))) === 220);
  await page.fill('#ytc-vf-import-search', 'vidN0000100');
  check('search: and by video ID', show(await videoRows(page)) === show(['[x] Clip 100 | New']), show(await videoRows(page)));
  await page.fill('#ytc-vf-import-search', 'zzz');
  check('search: no match says so', (await page.locator(`${IMPORT} .ytc-vf-inone`).textContent()) === 'No videos match "zzz".');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(40);
  check('search: Escape with text moves to Close and keeps the text',
    (await title(page)) === 'Import' && (await page.inputValue('#ytc-vf-import-search')) === 'zzz' && (await page.evaluate(() => document.activeElement.classList.contains('ytc-close'))));
  await page.fill('#ytc-vf-import-search', 'Saved 3');

  await page.click('#ytc-vf-import-rv');
  await page.waitForTimeout(60);
  const replaced = await videoRows(page);
  check('replace toggle: saved videos with other values are checked and replace yours; the same ones stay out',
    show(await listText(page, IMPORT)) === show(['[~] Saved videos | 155 of 175 new, 37 replaced <on>']) &&
    replaced.includes('[x] Saved 3 | Replaces yours') && replaced.includes('[-] Saved 37 | Same as yours'), show(replaced));
  check('replace toggle: the redraw keeps the open list, the search and the focus',
    (await item(page, IMPORT, 'Saved videos').locator('.ytc-bk-exp').getAttribute('aria-expanded')) === 'true' && (await page.inputValue('#ytc-vf-import-search')) === 'Saved 3' &&
    (await page.evaluate(() => document.activeElement?.id)) === 'ytc-vf-import-rv');
  await page.click('#ytc-vf-import');
  check('two steps: replacing 37 videos asks first', (await importText(page)) === 'Click again to replace 37 of yours');
  await page.click('#ytc-vfimp-v-vidS0000003');
  check('two steps: a changed video checkbox stands the button down', (await importText(page)) === 'Import 1 checked item');
  await page.click('#ytc-vfimp-v-vidS0000003');
  await page.click('#ytc-vf-import');
  await page.click('#ytc-vf-import');
  await page.waitForTimeout(150);
  const map = await stored(page, 'ytc.vfVideos');
  check('many videos: what fits comes in, the replaced ones take the values in the file',
    Object.keys(map).length === 255 && map.vidS0000003.hue === 9 && map.vidS0000003.brightness === 100 && map.vidS0000037.brightness === 110 && 'vidN0000174' in map && !('vidN0000019' in map) &&
    (await page.locator('#ytc-panel .ytc-status').last().textContent()) === 'Imported 192 videos (37 replaced).');
  await ctx.close();
}

// 8. Narrow panel with long names: nothing scrolls sideways, the status goes under the name, slots keep their height
{
  const { ctx, page } = await setup(STORE, { width: 360, height: 740 });
  await openBackup(page, 'Export');
  check('narrow Export: no sideways scroll', await page.locator('#ytc-panel').evaluate((el) => el.scrollWidth === el.clientWidth));
  await page.click('#ytc-panel .ytc-back');
  await page.waitForTimeout(60);
  await rowButton(page, 'Import').click();
  await page.waitForTimeout(60);
  await paste(page, { presets: [{ name: 'Dark room, late night', hue: 7 }, { name: 'A name of 24 characters!', hue: 8 }] });
  const fit = await page.evaluate(() => {
    const p = document.getElementById('ytc-panel');
    const rows = [...p.querySelectorAll('#ytc-vf-import-preview .ytc-bk-irow')];
    const name = rows[0].querySelector('.ytc-bk-name').getBoundingClientRect();
    const cnt = rows[0].querySelector('.ytc-bk-cnt').getBoundingClientRect();
    return {
      sideways: p.scrollWidth - p.clientWidth, inside: rows.every((r) => r.scrollWidth <= r.clientWidth), text: rows[0].textContent,
      under: cnt.top >= name.bottom - 1 && Math.abs(cnt.left - name.left) < 2, cut: rows.every((r) => { const n = r.querySelector('.ytc-bk-name'); return n.scrollWidth <= n.clientWidth; }),
    };
  });
  check('narrow Import: the status sits under the full name and stays inside its row',
    fit.sideways === 0 && fit.inside && fit.under && fit.cut && fit.text.includes('As "Dark room, la (imported)"'), show(fit));
  await ctx.close();

  const videos = {};
  for (let i = 0; i < 254; i++) videos[`vidCap${String(i).padStart(4, '0')}`] = video(`Video ${i}`, { brightness: 110 }, 1000 + i);
  const { ctx: c2, page: p2 } = await setup({ 'ytc.vfVideos': videos }, { width: 360, height: 740 });
  await openBackup(p2, 'Import');
  await paste(p2, { videos: { vidOLD00001: video('Older', { hue: 1 }, 5), vidNEWEST01: video('Newest', { hue: 2 }, 9000), vidMID00001: video('Middle', { hue: 3 }, 50) } });
  await item(p2, IMPORT, 'Saved videos').locator('.ytc-bk-exp').click();
  const slots = () => p2.evaluate(() => [document.querySelector('.ytc-vf-icount'), document.getElementById('ytc-vf-import-hint')].map((el) => Math.round(el.getBoundingClientRect().height)).join(','));
  const before = await slots();
  await p2.click('#ytc-vfimp-v-vidMID00001');
  check('narrow Import: the line above the list and the hint keep two lines, warning or not', (await slots()) === before && before === '49,35', `${before} -> ${await slots()}`);
  await c2.close();
}

// 9. Saved Videos page: visible Search and Sort labels, field edges that can be seen
{
  for (const size of [{ width: 1280, height: 800 }, { width: 360, height: 740 }]) {
    const { ctx, page } = await setup(STORE, size);
    await page.evaluate(() => window.__menu.find((m) => m.name === 'Settings').cb());
    await page.waitForTimeout(60);
    await rowButton(page, 'Video Filter').click();
    await page.waitForTimeout(60);
    await rowButton(page, 'Saved Videos').click();
    await page.waitForTimeout(60);
    const bar = await page.evaluate(() => {
      const s = document.getElementById('ytc-vf-vsearch');
      const o = document.getElementById('ytc-vf-vsort');
      return {
        labels: [...document.querySelectorAll('#ytc-panel .ytc-vf-vbar label')].map((l) => `${l.htmlFor}:${l.textContent}`).join(','),
        placeholder: s.placeholder, edge: getComputedStyle(s).borderTopColor, sortEdge: getComputedStyle(o).borderTopColor,
        below: o.getBoundingClientRect().top >= s.getBoundingClientRect().bottom, width: Math.round(s.getBoundingClientRect().width),
        sideways: document.getElementById('ytc-panel').scrollWidth - document.getElementById('ytc-panel').clientWidth,
      };
    });
    const narrow = size.width < 400;
    check(`Saved Videos${narrow ? ' (320px panel)' : ''}: visible Search and Sort labels, a shorter placeholder and #8a8a8a edges`,
      bar.labels === 'ytc-vf-vsearch:Search,ytc-vf-vsort:Sort' && bar.placeholder === 'Title, ID, or filter' && bar.edge === 'rgb(138, 138, 138)' && bar.sortEdge === 'rgb(138, 138, 138)' &&
      bar.sideways === 0 && bar.below === narrow && (!narrow || bar.width >= 180), show(bar));
    const rm = await page.evaluate(() => [...document.querySelectorAll('#ytc-panel .ytc-vf-vitem')].map((row) => {
      const b = row.querySelector('.ytc-vf-vrm');
      return `${Math.round(row.getBoundingClientRect().height)}/${Math.round(b.getBoundingClientRect().height)}/${getComputedStyle(b).color}`;
    }));
    check(`Saved Videos${narrow ? ' (320px panel)' : ''}: Remove is a 44px target in #cc3329 (5.16:1) and the 47px rows do not grow`,
      rm.length === 2 && rm.every((r) => r === '47/44/rgb(204, 51, 41)'), show(rm));
    await ctx.close();
  }
}

// 10. Root Backup Export: with 44px rows it may scroll, but Copy and Download stay in view
{
  const { ctx, page } = await setup(STORE, { width: 1440, height: 900 });
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Settings').cb());
  await page.waitForTimeout(60);
  await rowButton(page, 'Backup').click();
  await page.waitForTimeout(60);
  await rowButton(page, 'Export').click();
  await page.waitForTimeout(60);
  const view = await page.evaluate(() => {
    const p = document.getElementById('ytc-panel').getBoundingClientRect();
    const inside = (id) => { const r = document.getElementById(id).getBoundingClientRect(); return r.top >= p.top && r.bottom <= p.bottom; };
    return {
      rows: [...document.querySelectorAll('#ytc-panel .ytc-bk-irow')].map((r) => Math.round(r.getBoundingClientRect().height)).join(','),
      copy: inside('ytc-export-copy'), download: inside('ytc-export-download'), top: document.getElementById('ytc-panel').scrollTop,
    };
  });
  check('root Backup Export: 44px rows, and Copy and Download are in view without scrolling',
    view.rows.split(',').every((h) => h === '44') && view.copy && view.download && view.top === 0, show(view));
  await ctx.close();
}

await browser.close();
server.close();
console.log(failures ? `\n${failures} failure(s)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
