// Import never loses the user's lists (bookmarks, titles, saved videos, presets) and says in plain words what it does.
// Every file here also holds a valid setting of the same section: without one that section is not imported at all.
import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const SCRIPT = readFileSync(scriptPath('youtube-custom-collection.user.js'), 'utf8');
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end('<!doctype html><html dark><body></body></html>');
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true });
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${ok || !detail ? '' : `  [${detail}]`}`);
  if (!ok) failures++;
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const file = (settings, extra = {}) => ({ script: 'youtube-custom-collection', version: '8.28', format: 1, settings, ...extra });

async function openBackup(store, sub, width = 1280) {
  const ctx = await browser.newContext({ viewport: { width, height: 844 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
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
  }, structuredClone(store));
  await page.goto(`${base}/feed`);
  await page.addScriptTag({ content: SCRIPT });
  await page.waitForTimeout(100);
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Settings').cb());
  await page.locator('#ytc-panel button', { hasText: 'Backup' }).first().click();
  if (sub) await page.getByRole('button', { name: new RegExp(`^${sub}`) }).click();
  const text = async (sel) => ((await page.locator(sel).count()) ? (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ').trim() : null);
  return {
    page,
    text,
    paste: async (data) => { await page.locator('#ytc-backup').fill(JSON.stringify(data)); await page.waitForTimeout(40); },
    button: () => text('#ytc-import'),
    click: async () => { await page.locator('#ytc-import').click(); await page.waitForTimeout(40); },
    preview: () => text('#ytc-import-preview'),
    status: () => text('#ytc-panel .ytc-status'),
    stored: (key) => page.evaluate((k) => window.__store[k], `ytc.${key}`),
    close: () => ctx.close(),
  };
}
// Applies a backup, with the second click when it is asked for
async function importInto(store, data) {
  const p = await openBackup(store, 'Import');
  await p.paste(data);
  const preview = await p.preview();
  await p.click();
  const armed = /^Click again/.test(await p.button());
  if (armed) await p.click();
  return { ...p, preview, armed, message: await p.status() };
}

const mark = (t, n = '') => ({ t, n, at: 1 });
const title = (t) => ({ title: t, updatedAt: 1 });
const mine = {
  'ytc.speed': 2,
  'ytc.bookmarks': { aaaaaaaaaaa: [mark(1, 'a'), mark(2, 'b')], bbbbbbbbbbb: [mark(3, 'c')] },
  'ytc.bookmarkMeta': { aaaaaaaaaaa: title('Mine A'), bbbbbbbbbbb: title('Mine B') },
  'ytc.vfVideos': { aaaaaaaaaaa: { contrast: 80, at: 1 } },
  'ytc.vfPresets': [{ id: 'pabc12345', name: 'Mine', at: 1, contrast: 120 }],
};
const sections = [];

// ---------- problem 1: saved data is safe ----------
sections.push(async () => {
  const r = await importInto(mine, file({ speed: 1.5, bookmarks: { ccccccccccc: [mark(1, 'x'), { t: -1, n: 'bad', at: 1 }], 'no!': [] } }));
  check('one broken bookmark: the good ones come in', same(await r.stored('bookmarks'), { ccccccccccc: [mark(1, 'x')] }), JSON.stringify(await r.stored('bookmarks')));
  check('broken bookmarks are counted in words', r.preview.includes('2 broken bookmarks will be skipped.'), r.preview);
  check('the setting beside them comes in too', (await r.stored('speed')) === 1.5);
  check('the status counts both', r.message === 'Imported 2 settings, skipped 2.', r.message);
  await r.close();
});
sections.push(async () => {
  for (const [name, bookmarks] of [['only broken entries', { ccccccccccc: [{ t: -1, n: '', at: 1 }] }], ['an empty list', {}], ['a video without bookmarks', { ccccccccccc: [] }], ['a value of the wrong kind', [1]]]) {
    const r = await importInto(mine, file({ speed: 1.5, bookmarks }));
    check(`${name}: the user's bookmarks stay, in one click`, same(await r.stored('bookmarks'), mine['ytc.bookmarks']) && !r.armed && !/your \d+ bookmark/.test(r.preview), r.preview);
    await r.close();
  }
});
sections.push(async () => {
  const r = await importInto(mine, file({ vfGlobal: { contrast: 110 }, vfVideos: { ccccccccccc: { contrast: 999 } }, vfPresets: [{ id: 'pxyz12345', name: '', contrast: 90 }] }));
  check('nothing usable: saved videos and presets stay', same(await r.stored('vfVideos'), mine['ytc.vfVideos']) && same(await r.stored('vfPresets'), mine['ytc.vfPresets']));
  check('nothing usable: Global Default still comes in', (await r.stored('vfGlobal')).contrast === 110);
  check('nothing usable: both are named', r.preview.includes('1 broken saved video and 1 broken preset will be skipped.'), r.preview);
  await r.close();
  const e = await importInto(mine, file({ vfGlobal: { contrast: 110 }, vfVideos: {}, vfPresets: [] }));
  check('empty saved videos and presets replace nothing', same(await e.stored('vfVideos'), mine['ytc.vfVideos']) && same(await e.stored('vfPresets'), mine['ytc.vfPresets']) && !e.armed);
  await e.close();
});
sections.push(async () => {
  const r = await importInto(mine, file({ vfGlobal: { contrast: 110 }, vfVideos: { ccccccccccc: { contrast: 90, at: 5 }, ddddddddddd: { contrast: 999 } }, vfPresets: [{ id: 'pxyz12345', name: 'File', contrast: 90 }, { id: 'pxyz12345', name: 'Twice', contrast: 91 }] }));
  check('one broken saved video or preset: the good ones come in', same(Object.keys(await r.stored('vfVideos')), ['ccccccccccc']) && same((await r.stored('vfPresets')).map((p) => p.name), ['File']));
  await r.close();
});
sections.push(async () => {
  const r = await importInto(mine, file({ speed: 1.5 }));
  check('a list missing from the file stays, in one click', same(await r.stored('bookmarks'), mine['ytc.bookmarks']) && same(await r.stored('bookmarkMeta'), mine['ytc.bookmarkMeta']) && !r.armed);
  await r.close();
});

// ---------- over the limit ----------
sections.push(async () => {
  const videos = Object.fromEntries(Array.from({ length: 258 }, (_, i) => [`video${String(i).padStart(6, '0')}`, { contrast: 90, at: i }]));
  const presets = Array.from({ length: 18 }, (_, i) => ({ id: `pre${i + 100}`.replace('pre', 'p'), name: `P${i}`, contrast: 60 + i }));
  const r = await importInto({}, file({ vfVideos: videos, vfPresets: presets }));
  const kept = await r.stored('vfVideos');
  check('over the limit: the 255 newest saved videos come in', Object.keys(kept).length === 255 && !kept.video000002 && !!kept.video000003 && !!kept.video000257);
  check('over the limit: the first 16 presets come in', same((await r.stored('vfPresets')).map((p) => p.name), presets.slice(0, 16).map((p) => p.name)));
  check('over the limit: the rest is counted', r.preview.includes('3 saved videos over the limit and 2 presets over the limit will be skipped.'), r.preview.slice(-160));
  await r.close();
  const b = await importInto({}, file({ bookmarks: { ccccccccccc: Array.from({ length: 53 }, (_, i) => mark(i)) } }));
  check('over the limit: the first 50 bookmarks of a video come in', (await b.stored('bookmarks')).ccccccccccc.length === 50 && b.preview.includes('3 bookmarks over the limit will be skipped.'), b.preview);
  await b.close();
});

// ---------- bookmark titles ----------
sections.push(async () => {
  const r = await importInto(mine, file({
    bookmarks: { aaaaaaaaaaa: [mark(9)], ccccccccccc: [mark(1)] },
    bookmarkMeta: { aaaaaaaaaaa: { title: '' }, ccccccccccc: title('File C') },
  }));
  const titles = await r.stored('bookmarkMeta');
  check('a broken title is skipped on its own', !!(await r.stored('bookmarks')).ccccccccccc && titles.ccccccccccc?.title === 'File C' && r.preview.includes('1 broken bookmark title will be skipped.'), r.preview);
  check('the title the user has for that video stays', titles.aaaaaaaaaaa?.title === 'Mine A');
  check('a title without bookmarks goes', !('bbbbbbbbbbb' in titles));
  await r.close();
  const t = await importInto(mine, file({ bookmarks: {}, bookmarkMeta: { ccccccccccc: title('File C') } }));
  const after = await t.stored('bookmarkMeta');
  check('titles in the file never remove those of bookmarks that stay', after.aaaaaaaaaaa?.title === 'Mine A' && after.bbbbbbbbbbb?.title === 'Mine B');
  await t.close();
});

// ---------- problem 2: replacing asks first ----------
sections.push(async () => {
  const p = await openBackup(mine, 'Import', 390);
  const data = file({ speed: 1.5, bookmarks: { ccccccccccc: [mark(1)] }, vfGlobal: { contrast: 110 } });
  await p.paste(data);
  check('the preview says what is replaced', (await p.preview()).includes('Replaces your 3 bookmarks'), await p.preview());
  const top = () => p.page.locator('#ytc-import').evaluate((el) => el.offsetTop);
  const before = await top();
  await p.page.locator('#ytc-imp-playback').uncheck();
  check('an unchecked section keeps the list and says so', (await p.preview()).includes('Keeps your 3 bookmarks'));
  check('checking a section moves nothing', (await top()) === before);
  await p.click();
  check('without a list to replace one click is enough', (await p.stored('vfGlobal'))?.contrast === 110 && same(await p.stored('bookmarks'), mine['ytc.bookmarks']) && (await p.stored('speed')) === 2);
  await p.page.locator('#ytc-imp-playback').check();
  await p.click();
  check('the first click only asks', (await p.button()) === 'Click again to replace 3 bookmarks' && same(await p.stored('bookmarks'), mine['ytc.bookmarks']), await p.button());
  await p.page.keyboard.press('Escape');
  check('Escape stands the button down and stays on the page', /^Apply \d/.test(await p.button()) && (await p.page.locator('#ytc-panel h2').textContent()) === 'Import');
  await p.click();
  await p.page.locator('#ytc-imp-videoFilter').uncheck();
  check('a change stands the button down', /^Apply 2 /.test(await p.button()), await p.button());
  await p.click();
  await p.page.locator('#ytc-panel .ytc-close').focus();
  check('leaving the button stands it down', /^Apply 2 /.test(await p.button()));
  const height = await p.page.locator('#ytc-import-preview').evaluate((el) => el.offsetHeight);
  await p.click();
  await p.click();
  check('the second click replaces', same(await p.stored('bookmarks'), { ccccccccccc: [mark(1)] }) && (await p.stored('speed')) === 1.5);
  check('the preview then says it is done, at the same height', (await p.preview()).includes('(already applied)') && (await p.preview()).includes('Replaced your 3 bookmarks') && (await p.page.locator('#ytc-import-preview').evaluate((el) => el.offsetHeight)) === height, await p.preview());
  await p.click();
  check('the same list again does not ask', /^Apply 2 /.test(await p.button()));
  await p.close();
});
sections.push(async () => {
  const p = await openBackup(mine, 'Import');
  await p.paste(file({ vfVideos: { ccccccccccc: { contrast: 90, at: 5 } }, vfPresets: [{ id: 'pxyz12345', name: 'File', contrast: 90 }] }));
  check('two lists of one section are named together', (await p.preview()).includes('Replaces your 1 saved video and 1 preset'), await p.preview());
  await p.click();
  check('two lists: the button stays short', (await p.button()) === 'Click again to replace your data', await p.button());
  await p.close();
  const own = file(Object.fromEntries(Object.entries(mine).map(([k, v]) => [k.slice(4), v])));
  const q = await openBackup(mine, 'Import');
  await q.paste(own);
  check('the user\'s own backup replaces nothing', !/your \d/.test(await q.preview()), await q.preview());
  await q.close();
});

// ---------- problems 3, 4 and 5: clear words ----------
sections.push(async () => {
  const p = await openBackup(mine, 'Import');
  const hint = p.page.locator('#ytc-panel .ytc-bk-ta + .ytc-bk-hint');
  const height = () => hint.evaluate((el) => el.getBoundingClientRect().height);
  const idle = await height();
  check('the wrong sentence is gone', (await hint.innerText()).trim() === '');
  await p.paste({ script: 'youtube-custom-collection', feature: 'bookmarks', format: 1, marks: {}, meta: {} });
  check('the line under the box keeps its height', idle > 0 && (await height()) === idle && (await hint.innerText()).includes('Clear the pasted JSON'), `${idle} ${await height()}`);
  check('a bookmarks file says where it belongs', (await p.text('.ytc-bk-err')) === 'This is a Video Bookmarks backup. Import it in Playback Custom > Video Bookmarks > Backup.', await p.text('.ytc-bk-err'));
  await p.paste({ feature: 'bookmarks', marks: {} });
  check('so does one from before exports named their script', (await p.text('.ytc-bk-err'))?.startsWith('This is a Video Bookmarks backup.'));
  await p.paste({ script: 'youtube-custom-collection', feature: 'videoFilter', format: 1, videos: {} });
  check('a filters file says where it belongs', (await p.text('.ytc-bk-err')) === 'This is a Video Filter backup. Import it in Video Filter > Backup.');
  await p.paste(file({ speed: 1.5 }, { script: 'youtube-playback-custom' }));
  check('a standalone file is still refused', (await p.text('.ytc-bk-err')) === 'This export belongs to "youtube-playback-custom".');
  await p.close();
});
sections.push(async () => {
  const p = await openBackup(mine, 'Import');
  await p.paste(file({ speed: 1.5, watchSplitFill: true, watchPlayerHeight: 520, watchSplitVideoFill: 'blur', bookmarks: { ccccccccccc: [mark(1), mark(2)] }, gridHome: false, shortsGridHome: true, bogus: 1, quality: 'ultra' }));
  const all = await p.preview();
  check('the preview counts settings, not keys', all.includes('6 settings') && !/\bkeys?\b/.test(all), all);
  check('skipped settings are counted without their internal names', all.includes('2 unknown or invalid settings will be skipped.') && !all.includes('bogus'), all);
  await p.page.getByRole('button', { name: 'Names of the skipped settings' }).click();
  check('the arrow shows the internal names', (await p.preview()).includes('bogus, quality'), await p.preview());
  await p.page.getByRole('button', { name: 'Details for Playback Custom' }).click();
  const play = await p.preview();
  check('details use the names and values of Settings', ['Speed: 1.5x', 'Player size: Custom', 'Size: Full size', 'Height: 520px', 'Bookmarks: 2 in 1 video'].every((t) => play.includes(t)), play);
  check('details name the page under a page', /Watch Page Player size: Custom/.test(play) && /Watch Page > Advanced Extra space: Blurred bg/.test(play), play);
  await p.page.getByRole('button', { name: 'Details for General Custom' }).click();
  const general = await p.preview();
  check('settings with the same name are told apart by their page', general.includes('Video Grid Home: Off') && general.includes('Shorts Grid Home: On'), general);
  await p.close();
});
sections.push(async () => {
  const p = await openBackup({ ...mine, 'ytc.vfGlobal': { contrast: 110 }, 'ytc.playlistWatchedThreshold': 70 });
  check('Backup counts settings', /^Export 7 settings/.test(await p.text('#ytc-panel button:has-text("Export")')), await p.text('#ytc-panel button:has-text("Export")'));
  await p.page.getByRole('button', { name: /^Export/ }).click();
  const list = await p.text('.ytc-bk-list');
  check('Export counts settings', list.includes('3 settings') && !/\bkeys?\b/.test(list), list);
  await p.page.evaluate(() => { navigator.clipboard.writeText = (t) => { window.__copied = t; return Promise.resolve(); }; });
  await p.page.getByRole('radio', { name: 'TXT' }).click();
  await p.page.locator('#ytc-export-copy').click();
  const txt = await p.page.evaluate(() => window.__copied);
  check('TXT uses the same names', ['[Playback Custom]', '  Video & Audio\n    Speed: 2x', '    Bookmarks: 3 in 2 videos', '  Global Default: Contrast 110%', '  Saved videos: 1', '  Presets: 1', '    Counts as watched at: 70%'].every((t) => txt.includes(t)), txt);
  await p.page.getByRole('radio', { name: 'JSON' }).click();
  await p.page.locator('#ytc-export-copy').click();
  const json = JSON.parse(await p.page.evaluate(() => window.__copied));
  check('JSON keeps the format and the internal names', json.format === 1 && json.settings.speed === 2 && same(json.settings.bookmarks, mine['ytc.bookmarks']));
  await p.close();
});

const queue = sections.slice();
await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) await queue.shift()().catch((e) => check(`section finished (${e.message.split('\n')[0]})`, false)); }));
await browser.close();
server.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
