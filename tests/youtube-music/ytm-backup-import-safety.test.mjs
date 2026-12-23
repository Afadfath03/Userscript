// Import never loses the keyword list and says in plain words what it does. Backups from 1.1 on keep working.
import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const SCRIPT = readFileSync(scriptPath('youtube-music-custom-collection.user.js'), 'utf8');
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
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const file = (settings, extra = {}) => ({ script: 'youtube-music-custom-collection', version: '3.0', format: 1, settings, ...extra });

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
  await page.goto(base);
  await page.addScriptTag({ content: SCRIPT });
  await page.waitForTimeout(80);
  await page.evaluate(() => window.__menu[0].cb());
  await page.getByRole('button', { name: /^Backup/ }).click();
  if (sub) await page.getByRole('button', { name: new RegExp(`^${sub}`) }).click();
  const text = async (sel) => ((await page.locator(sel).count()) ? (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ').trim() : null);
  return {
    page,
    text,
    paste: async (data) => { await page.locator('#ytmc-backup').fill(JSON.stringify(data)); await page.waitForTimeout(40); },
    button: () => text('#ytmc-import'),
    click: async () => { await page.locator('#ytmc-import').click(); await page.waitForTimeout(40); },
    preview: () => text('#ytmc-import-preview'),
    status: () => text('#ytmc-panel .ytmc-status'),
    stored: (key) => page.evaluate((k) => window.__store[k], `ytmc.${key}`),
    close: () => ctx.close(),
  };
}
async function importInto(store, data) {
  const p = await openBackup(store, 'Import');
  await p.paste(data);
  const preview = await p.preview();
  await p.click();
  const armed = /^Press again/.test(await p.button());
  if (armed) await p.click();
  return { ...p, preview, armed, message: await p.status() };
}
const mine = { 'ytmc.skipWords': ['remix', 'cover'], 'ytmc.skipOn': false };
const sections = [];

sections.push(async () => {
  const r = await importInto(mine, file({ skipOn: true, skipWords: ['live', 5] }));
  check('one broken keyword: the good one comes in', same(await r.stored('skipWords'), ['live']) && (await r.stored('skipOn')) === true, JSON.stringify(await r.stored('skipWords')));
  check('the broken one is counted in words', r.preview.includes('1 broken keyword will be skipped.'), r.preview);
  check('the status counts both', r.message === 'Imported 2 settings, skipped 1.', r.message);
  await r.close();
});
sections.push(async () => {
  for (const [name, skipWords] of [['only broken entries', [5, null]], ['an empty list', []], ['only blank entries', ['  ']], ['a value of the wrong kind', 'live']]) {
    const r = await importInto(mine, file({ skipOn: true, skipWords }));
    check(`${name}: the user's keywords stay, in one click`, same(await r.stored('skipWords'), mine['ytmc.skipWords']) && (await r.stored('skipOn')) === true && !r.armed && !/your \d/.test(r.preview), r.preview);
    await r.close();
  }
  const r = await importInto(mine, file({ skipOn: true }));
  check('a list missing from the file stays', same(await r.stored('skipWords'), mine['ytmc.skipWords']) && !r.armed);
  await r.close();
});
sections.push(async () => {
  const words = Array.from({ length: 103 }, (_, i) => `word ${i}`);
  const r = await importInto({}, file({ skipWords: ['  word 0 ', 'WORD 0', '', ...words] }));
  const kept = await r.stored('skipWords');
  check('over the limit: the first 100 come in', kept.length === 100 && kept[99] === 'word 99');
  check('over the limit: the rest is counted, blank and repeated ones are not', r.preview.includes('3 keywords over the limit will be skipped.'), r.preview);
  await r.close();
});
sections.push(async () => {
  const p = await openBackup(mine, 'Import', 390);
  await p.paste(file({ promos: false, skipWords: ['live'], bogusOn: true }));
  check('the preview says what is replaced', (await p.preview()).includes('Replaces your 2 keywords'), await p.preview());
  const top = () => p.page.locator('#ytmc-import').evaluate((el) => el.offsetTop);
  const before = await top();
  await p.page.locator('#ytmc-imp-skip').uncheck();
  check('checking a section moves nothing', (await top()) === before);
  check('an unchecked section keeps the list and says so', (await p.preview()).includes('Keeps your 2 keywords'));
  await p.click();
  check('without a list to replace one press is enough', (await p.stored('promos')) === false && same(await p.stored('skipWords'), mine['ytmc.skipWords']));
  await p.page.locator('#ytmc-imp-skip').check();
  await p.click();
  check('the first press only asks', (await p.button()) === 'Press again to replace 2 keywords' && same(await p.stored('skipWords'), mine['ytmc.skipWords']), await p.button());
  await p.page.keyboard.press('Escape');
  check('Escape stands the button down and stays on the page', /^Apply 2 /.test(await p.button()) && (await p.page.locator('#ytmc-panel h2').textContent()) === 'Import');
  await p.click();
  await p.page.locator('#ytmc-panel .ytmc-close').focus();
  check('leaving the button stands it down', /^Apply 2 /.test(await p.button()));
  const height = await p.page.locator('#ytmc-import-preview').evaluate((el) => el.offsetHeight);
  await p.click();
  await p.click();
  check('the second press replaces', same(await p.stored('skipWords'), ['live']));
  check('the preview then says it is done, at the same height', (await p.preview()).includes('(already applied)') && (await p.preview()).includes('Replaced your 2 keywords') && (await p.page.locator('#ytmc-import-preview').evaluate((el) => el.offsetHeight)) === height);
  check('skipped settings are counted without their internal names', (await p.preview()).includes('1 unknown or invalid setting will be skipped.') && !(await p.preview()).includes('bogusOn'), await p.preview());
  await p.page.getByRole('button', { name: 'Names of the skipped settings' }).click();
  check('the arrow shows the internal names', (await p.preview()).includes('bogusOn'));
  await p.page.getByRole('button', { name: 'Details for Skip by Keyword' }).click();
  await p.page.getByRole('button', { name: 'Details for Quiet Page' }).click();
  check('details use the names of Settings', (await p.preview()).includes('Keywords: 1') && (await p.preview()).includes('Hide promo banners: Off'), await p.preview());
  await p.close();
});
sections.push(async () => {
  const p = await openBackup(mine, 'Import');
  const hint = p.page.locator('#ytmc-panel .ytmc-bk-ta + .ytmc-bk-hint');
  const height = () => hint.evaluate((el) => el.getBoundingClientRect().height);
  const idle = await height();
  check('the wrong sentence is gone', (await hint.innerText()).trim() === '');
  await p.paste({ script: 'youtube-music-skip-by-keyword', format: 1, settings: { words: ['live'] } });
  check('the line under the box keeps its height', idle > 0 && (await height()) === idle);
  check('a Skip by Keyword file is still refused', (await p.text('.ytmc-bk-err')) === 'This export belongs to "youtube-music-skip-by-keyword".');
  await p.close();
  const b = await openBackup({ ...mine, 'ytmc.hideToggle': true });
  check('Backup counts settings', /^Export 3 settings/.test(await b.text('#ytmc-panel button:has-text("Export")')), await b.text('#ytmc-panel button:has-text("Export")'));
  await b.page.getByRole('button', { name: /^Export/ }).click();
  await b.page.evaluate(() => { navigator.clipboard.writeText = (t) => { window.__copied = t; return Promise.resolve(); }; });
  await b.page.getByRole('radio', { name: 'TXT' }).click();
  await b.page.locator('#ytmc-export-copy').click();
  const txt = await b.page.evaluate(() => window.__copied);
  check('TXT uses the same names', ['  Skip by Keyword: Off', '  Keywords: 2', '  Hide Song/Video toggle: On'].every((t) => txt.includes(t)), txt);
  await b.close();
});
// Backups of earlier versions: 1.1 had no version in the file, 2.0 and 3.0 do
sections.push(async () => {
  for (const [v, data] of [
    ['1.1', { script: 'youtube-music-custom-collection', format: 1, settings: { songOn: false, hideToggle: false, quietOn: true, promos: false, shorts: true } }],
    ['2.0', file({ songOn: false, pausedOn: false, skipOn: true, skipArtist: true, skipWords: ['live'] }, { version: '2.0' })],
    ['3.0', file({ songOn: true, quietOn: false, skipOn: true, skipWords: ['live', 'remix'] })],
  ]) {
    const r = await importInto({}, data);
    const got = Object.fromEntries(await Promise.all(Object.keys(data.settings).map(async (k) => [k, await r.stored(k)])));
    check(`${v}: every value comes in`, same(got, data.settings) && !r.preview.includes('skipped') && !r.armed, JSON.stringify(got));
    await r.close();
  }
});

const queue = sections.slice();
await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) await queue.shift()().catch((e) => check(`section finished (${e.message.split('\n')[0]})`, false)); }));
await browser.close();
server.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
