// Video Filter presets: the Presets page, one preset, both Preset dropdowns, Save as new preset in the
// player popover, storage rules, Backup and Reset.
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
        <button class="ytp-button ytp-fullscreen-button" aria-label="Full screen"></button>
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
const MINE = preset('pmine001', 'Mine', { brightness: 90 });
const NIGHT = preset('pnight01', 'Dark room, late night', { brightness: 82, contrast: 94, saturation: 88, sepia: 18, gamma: 1.15 }, 2000);

async function setup(store = {}, path = '/watch?v=vidAAA11111') {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] });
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
  await page.goto(`${base}${path}`);
  await page.addScriptTag({ content: SCRIPT });
  await page.waitForTimeout(120);
  return { ctx, page };
}

const stored = (page, key = 'ytc.vfPresets') => page.evaluate((k) => window.__store[k], key);
const title = (page) => page.locator('#ytc-panel h2').textContent();
const rect = (page) => page.locator('#ytc-panel').evaluate((el) => { const r = el.getBoundingClientRect(); return `${r.width}x${r.height}`; });
const note = (page) => page.locator('#ytc-vf-pr-note').textContent();
const rowButton = (page, name) => page.locator('#ytc-panel button', { hasText: name }).first();
// A preset row by its exact name ("Night" must not find "Warm / Night")
const presetRow = (page, name) => page.locator('#ytc-panel .ytc-vf-prow').filter({ has: page.getByText(name, { exact: true }) });
// Finds the slider and moves it in one step in the page: a locator can resolve a slider that the
// popover's timed redraw replaces before the events are sent, and that move would never show
const setRange = (page, id, value) => page.evaluate(([sliderId, v]) => {
  const el = document.getElementById(sliderId);
  el.value = String(v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}, [id, value]);

async function openVideoFilter(page) {
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Settings').cb());
  await page.waitForTimeout(60);
  await rowButton(page, 'Video Filter').click();
  await page.waitForTimeout(60);
}
async function openPresets(page) {
  await openVideoFilter(page);
  await rowButton(page, 'Presets').click();
  await page.waitForTimeout(60);
}
const listRows = (page) => page.locator('#ytc-panel .ytc-vf-prow').evaluateAll((rows) => rows.map((r) => `${r.children[0].textContent}|${r.children[1].textContent}`));

// 1. Video Filter page and the Presets list, with none of the user's presets
{
  const { ctx, page } = await setup();
  await openVideoFilter(page);
  const moduleRect = await rect(page);
  const rows = await page.locator('#ytc-panel button').evaluateAll((bs) => bs.map((b) => b.textContent));
  const at = (name) => rows.findIndex((t) => t.startsWith(name));
  check('module page: Presets sits between Global Default and Saved Videos',
    at('Global Default') >= 0 && at('Global Default') < at('Shorts Default') && at('Shorts Default') < at('Presets') && at('Presets') < at('Saved Videos'), show(rows));
  check('module page: Presets counts the built-in presets, Global Default names the preset in use',
    (await rowButton(page, 'Presets').locator('.ytc-value').textContent()) === '5 built-in' &&
    (await rowButton(page, 'Global Default').locator('.ytc-value').textContent()) === 'Neutral');

  await rowButton(page, 'Presets').click();
  await page.waitForTimeout(60);
  const list = await listRows(page);
  check('list: the five built-in presets with short codes',
    show(list) === show(['Neutral|No changes', 'Vivid|Bri +3 · Con +12 · Sat +25', 'Cinema|Bri -4 · Con +15 · Sat -8', 'Warm / Night|Bri -12 · Con -5 · Sat -10 · Sep +25', 'Cool|Bri +2 · Con +8 · Sat -6 · Hue -10']), show(list));
  check('list: counter, empty note and New preset',
    (await page.locator('#ytc-vf-pcount').textContent()) === 'Your presets · 0 of 16' &&
    (await page.locator('#ytc-panel .ytc-empty').textContent()) === 'None yet. Make one here, or with Save filter in the player.' &&
    !(await page.locator('#ytc-vf-pnew').isDisabled()));
  check('list: a row carries the full values as its tooltip',
    (await rowButton(page, 'Vivid').getAttribute('title')) === 'Brightness 103%, Contrast 112%, Saturation 125%');
  check('list: same panel size as the module page, no sideways scroll',
    (await rect(page)) === moduleRect && (await page.locator('#ytc-panel').evaluate((el) => el.scrollWidth === el.clientWidth)));
  check('list: dialog is named Presets', (await page.locator('#ytc-panel').getAttribute('aria-label')) === 'Presets');

  // A built-in preset can be read, not changed
  await rowButton(page, 'Vivid').click();
  await page.waitForTimeout(60);
  const locked = await page.evaluate(() => ({
    name: document.getElementById('ytc-vf-pr-name').value,
    nameOff: document.getElementById('ytc-vf-pr-name').disabled,
    ranges: [...document.querySelectorAll('#ytc-panel .ytc-vf-srow input[type="range"]')].map((r) => `${r.id.replace('ytc-vf-pr-', '')}=${r.value}${r.disabled ? '' : '!'}`).join(),
    values: [...document.querySelectorAll('#ytc-panel .ytc-vf-sval')].slice(0, 3).map((b) => b.textContent).join(),
    resets: [...document.querySelectorAll('#ytc-panel .ytc-vf-srst')].every((b) => getComputedStyle(b).visibility === 'hidden'),
    buttons: [...document.querySelectorAll('#ytc-panel .ytc-acts button')].map((b) => b.textContent).join(),
    crumb: document.querySelector('#ytc-panel .ytc-crumb').textContent,
    desc: document.querySelector('#ytc-panel .ytc-desc').textContent,
  }));
  check('built-in: title, breadcrumb and note', (await title(page)) === 'Vivid' && locked.crumb === 'Video Filter › Presets' && locked.desc === 'Built-in preset. It cannot be changed.', show(locked));
  check('built-in: name and all fourteen sliders are shown and disabled',
    locked.name === 'Vivid' && locked.nameOff && locked.ranges === 'brightness=103,contrast=112,saturation=125,hue=0,sepia=0,grayscale=0,invert=0,gamma=1,sharpness=0,temperature=0,tint=0,exposure=0,shadows=0,highlights=0', show(locked));
  check('built-in: values stay readable, reset arrows are hidden, only Copy is offered',
    locked.values === '103%,112%,125%' && locked.resets && locked.buttons === 'Copy to a new preset', show(locked));
  check('built-in: same panel size, nothing stored', (await rect(page)) === moduleRect && (await stored(page)) === undefined);

  // Copy starts a new preset that cannot be saved until it differs
  await page.click('#ytc-vf-pr-copy');
  await page.waitForTimeout(60);
  check('copy: opens New preset with the name and values of the built-in one',
    (await title(page)) === 'New preset' && (await page.inputValue('#ytc-vf-pr-name')) === 'Vivid copy' && (await page.inputValue('#ytc-vf-pr-saturation')) === '125');
  check('copy: Save is off and the reason shows next to it',
    (await page.locator('#ytc-vf-pr-save').isDisabled()) && (await note(page)) === 'Same values as Vivid.');

  // Escape steps back one level at a time
  await page.keyboard.press('Escape');
  await page.waitForTimeout(60);
  check('Escape: from a preset back to the list', (await title(page)) === 'Presets');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(60);
  check('Escape: from the list back to Video Filter', (await title(page)) === 'Video Filter');
  await ctx.close();
}

// 2. Make, change and delete a preset
{
  const { ctx, page } = await setup();
  await openPresets(page);
  const size = await rect(page);
  await page.click('#ytc-vf-pnew');
  await page.waitForTimeout(60);
  const save = page.locator('#ytc-vf-pr-save');
  check('new: no name yet, so Save is off without a message',
    (await title(page)) === 'New preset' && (await save.isDisabled()) && (await note(page)) === '' && (await page.locator('#ytc-vf-pr-del').count()) === 0);
  await page.fill('#ytc-vf-pr-name', 'Night anime');
  check('new: neutral sliders are the same as Neutral', (await save.isDisabled()) && (await note(page)) === 'Same values as Neutral.');
  await setRange(page, 'ytc-vf-pr-brightness', 90);
  check('new: a name and its own values free Save', !(await save.isDisabled()) && (await note(page)) === '');
  check('new: nothing is stored before Save', (await stored(page)) === undefined);
  for (const taken of ['vivid', 'Custom', 'default / global', 'This video']) {
    await page.fill('#ytc-vf-pr-name', taken);
    check(`new: the name "${taken}" is refused`, (await save.isDisabled()) && (await note(page)) === 'That name is already used.');
  }
  check('new: the name field is limited to 24 characters', (await page.getAttribute('#ytc-vf-pr-name', 'maxlength')) === '24');
  await page.fill('#ytc-vf-pr-name', '  Night   anime ');
  await save.click();
  await page.waitForTimeout(80);
  let list = await stored(page);
  check('save: stores one preset with a clean name, the values and an id',
    list.length === 1 && list[0].name === 'Night anime' && list[0].brightness === 90 && list[0].contrast === 100 && /^p[a-z0-9]{3,15}$/.test(list[0].id) && list[0].at > 0, show(list));
  check('save: the view stays, says Saved, takes the name as its title and offers Delete',
    (await title(page)) === 'Night anime' && (await note(page)) === 'Saved.' && (await save.isDisabled()) && (await page.locator('#ytc-vf-pr-del').textContent()) === 'Delete preset');
  check('save: panel size is unchanged and nothing scrolls sideways',
    (await rect(page)) === size && (await page.locator('#ytc-panel').evaluate((el) => el.scrollWidth === el.clientWidth)));
  check('save: the whole action row is visible without scrolling',
    await page.evaluate(() => document.querySelector('#ytc-panel .ytc-vf-pacts').getBoundingClientRect().bottom <= document.getElementById('ytc-panel').getBoundingClientRect().bottom));
  const firstId = list[0].id;
  const firstAt = list[0].at;

  // Escape inside the name field only leaves the field
  await page.fill('#ytc-vf-pr-name', 'Night');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(40);
  check('Escape in the name field: focus moves to Close and the text is kept',
    (await title(page)) === 'Night anime' && (await page.inputValue('#ytc-vf-pr-name')) === 'Night' && (await page.evaluate(() => document.activeElement.classList.contains('ytc-close'))));

  // Change it: Enter in the name field saves
  await setRange(page, 'ytc-vf-pr-contrast', 105);
  check('change: Save is free again and Saved is gone', !(await save.isDisabled()) && (await note(page)) === '');
  await page.focus('#ytc-vf-pr-name');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(80);
  list = await stored(page);
  check('change: same preset, new name and values, creation time kept',
    list.length === 1 && list[0].id === firstId && list[0].at === firstAt && list[0].name === 'Night' && list[0].contrast === 105, show(list));
  check('change: values of another preset are refused', await (async () => {
    await setRange(page, 'ytc-vf-pr-brightness', 103);
    await setRange(page, 'ytc-vf-pr-contrast', 112);
    await setRange(page, 'ytc-vf-pr-saturation', 125);
    return (await save.isDisabled()) && (await note(page)) === 'Same values as Vivid.';
  })());
  // Leaving without saving drops the change
  await page.click('#ytc-panel .ytc-back');
  await page.waitForTimeout(60);
  check('list: shows the saved preset, its codes and the counter',
    (await listRows(page)).at(-1) === 'Night|Bri -10 · Con +5' && (await page.locator('#ytc-vf-pcount').textContent()) === 'Your presets · 1 of 16' && (await page.locator('#ytc-panel .ytc-empty').count()) === 0,
    show(await listRows(page)));
  check('leaving without Save drops the change', (await stored(page))[0].brightness === 90);
  await page.click('#ytc-panel .ytc-back');
  await page.waitForTimeout(60);
  check('module page: Presets counts the user\'s preset', (await rowButton(page, 'Presets').locator('.ytc-value').textContent()) === '5 built-in, 1 yours');

  // Delete needs a second click
  await rowButton(page, 'Presets').click();
  await page.waitForTimeout(60);
  await presetRow(page, 'Night').click();
  await page.waitForTimeout(60);
  const del = page.locator('#ytc-vf-pr-del');
  await del.click();
  check('delete: the first click only arms the button',
    (await del.textContent()) === 'Click again to delete' && (await stored(page)).length === 1 && (await rect(page)) === size);
  await page.click('#ytc-panel .ytc-back');
  await page.waitForTimeout(60);
  await presetRow(page, 'Night').click();
  await page.waitForTimeout(60);
  check('delete: leaving the view disarms it', (await del.textContent()) === 'Delete preset');
  await del.click();
  await del.click();
  await page.waitForTimeout(80);
  check('delete: the second click removes the preset and returns to the list',
    (await title(page)) === 'Presets' && (await stored(page)).length === 0 && (await page.locator('#ytc-vf-pcount').textContent()) === 'Your presets · 0 of 16');
  await ctx.close();
}

// 3. Long names and many changes: the name is kept, the codes end in an ellipsis
{
  const { ctx, page } = await setup({ 'ytc.vfPresets': [MINE, NIGHT] });
  await openPresets(page);
  const fit = await rowButton(page, 'Dark room, late night').evaluate((row) => {
    const [name, codes] = row.children;
    return { nameCut: name.scrollWidth > name.clientWidth, codesCut: codes.scrollWidth > codes.clientWidth, half: name.getBoundingClientRect().width <= row.getBoundingClientRect().width / 2, text: codes.textContent };
  });
  check('long preset: the name is whole and within half the row, the codes are cut at the right',
    !fit.nameCut && fit.half && fit.codesCut && fit.text === 'Bri -18 · Con -6 · Sat -12 · Sep +18 · Gam 1.15', show(fit));
  check('long preset: no sideways scroll', await page.locator('#ytc-panel').evaluate((el) => el.scrollWidth === el.clientWidth));
  await ctx.close();
}

// 4. The limit of 16
{
  const full = Array.from({ length: 16 }, (_, i) => preset(`pfull${String(i).padStart(3, '0')}`, `Look ${i + 1}`, { brightness: 60 + i }, i));
  const { ctx, page } = await setup({ 'ytc.vfPresets': full });
  await openPresets(page);
  check('limit: counter reads 16 of 16 and New preset is off with its reason',
    (await page.locator('#ytc-vf-pcount').textContent()) === 'Your presets · 16 of 16' && (await page.locator('#ytc-vf-pnew').isDisabled()) &&
    (await page.getAttribute('#ytc-vf-pnew', 'title')) === '16 presets reached');
  await rowButton(page, 'Cool').click();
  await page.waitForTimeout(60);
  check('limit: Copy to a new preset is off too', await page.locator('#ytc-vf-pr-copy').isDisabled());
  await page.keyboard.press('Escape');
  await rowButton(page, 'Look 3').click();
  await page.waitForTimeout(60);
  await setRange(page, 'ytc-vf-pr-hue', 20);
  check('limit: an existing preset can still be changed', !(await page.locator('#ytc-vf-pr-save').isDisabled()));
  await page.locator('#ytc-panel .ytc-close').click();
  await page.click('#ytc-vf-btn');
  await page.waitForTimeout(80);
  await setRange(page, 'ytc-vf-sl-contrast', 133);
  await page.waitForTimeout(80);
  await page.click('#ytc-vf-save');
  check('limit: Save as new preset in the player is off with its reason',
    (await page.locator('#ytc-vf-save-preset').isDisabled()) && (await page.getAttribute('#ytc-vf-save-preset', 'title')) === '16 presets reached');
  check('limit: a stored list longer than 16 is cut on read', await (async () => {
    const { ctx: c2, page: p2 } = await setup({ 'ytc.vfPresets': [...full, preset('pextra01', 'Extra', { sepia: 50 })] });
    await openPresets(p2);
    const rows = await listRows(p2);
    await c2.close();
    return rows.length === 21 && !rows.some((r) => r.startsWith('Extra'));
  })());
  await ctx.close();
}

// 5. Global Default: Preset, not Mode
{
  const { ctx, page } = await setup();
  await openVideoFilter(page);
  await rowButton(page, 'Global Default').click();
  await page.waitForTimeout(60);
  const plain = await page.evaluate(() => {
    const sel = document.getElementById('ytc-vf-g-mode');
    return { label: document.querySelector('label[for="ytc-vf-g-mode"]').textContent, aria: sel.getAttribute('aria-label'), groups: sel.querySelectorAll('optgroup').length, options: [...sel.options].map((o) => o.textContent).join() };
  });
  check('Global Default: the dropdown is called Preset',
    plain.label === 'Preset' && plain.aria === 'Global Default preset', show(plain));
  check('Global Default: with no presets of the user the list is as before, without headings',
    plain.groups === 0 && plain.options === 'Neutral,Vivid,Cinema,Warm / Night,Cool,Custom', show(plain));
  await ctx.close();
}
{
  const { ctx, page } = await setup({ 'ytc.vfPresets': [MINE, NIGHT] });
  await openVideoFilter(page);
  await rowButton(page, 'Global Default').click();
  await page.waitForTimeout(60);
  const grouped = await page.locator('#ytc-vf-g-mode').evaluate((sel) => [...sel.children].map((c) => (c.tagName === 'OPTGROUP' ? `${c.label}: ${[...c.children].map((o) => o.textContent).join('/')}` : c.textContent)).join(' | '));
  check('Global Default: built-in and the user\'s presets under headings, then Custom',
    grouped === 'Built-in: Neutral/Vivid/Cinema/Warm / Night/Cool | Your presets: Mine/Dark room, late night | Custom', grouped);
  await page.selectOption('#ytc-vf-g-mode', 'pnight01');
  await page.waitForTimeout(80);
  const glob = await stored(page, 'ytc.vfGlobal');
  check('Global Default: picking one of the user\'s presets copies its values into the global filter',
    glob.brightness === 82 && glob.sepia === 18 && glob.gamma === 1.15 && (await page.inputValue('#ytc-vf-g-mode')) === 'pnight01' &&
    (await page.evaluate(() => document.getElementById('v').style.filter)).includes('brightness(82%)'), show(glob));
  check('Global Default: the dropdown keeps one width', await page.locator('#ytc-vf-g-mode').evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await setRange(page, 'ytc-vf-g-hue', 15);
  check('Global Default: moving a slider afterwards shows Custom', (await page.inputValue('#ytc-vf-g-mode')) === 'custom');
  await page.selectOption('#ytc-vf-g-mode', 'pmine001');
  await page.waitForTimeout(80);
  await page.click('#ytc-panel .ytc-back');
  await page.waitForTimeout(60);
  check('module page: Global Default names the user\'s preset', (await rowButton(page, 'Global Default').locator('.ytc-value').textContent()) === 'Mine');

  // Changing or deleting the preset later does not touch the global filter
  await rowButton(page, 'Presets').click();
  await page.waitForTimeout(60);
  await rowButton(page, 'Mine').click();
  await page.waitForTimeout(60);
  await page.click('#ytc-vf-pr-del');
  await page.click('#ytc-vf-pr-del');
  await page.waitForTimeout(80);
  await page.click('#ytc-panel .ytc-back');
  await page.waitForTimeout(60);
  check('deleting a preset leaves the global filter as it was, now shown as Custom',
    (await stored(page, 'ytc.vfGlobal')).brightness === 90 && (await rowButton(page, 'Global Default').locator('.ytc-value').textContent()) === 'Custom');
  await ctx.close();
}

// 6. Player popover: pick a preset, save a new one
{
  const { ctx, page } = await setup({ 'ytc.vfPresets': [MINE] });
  await page.evaluate(() => {
    window.__keys = 0;
    document.getElementById('movie_player').addEventListener('keydown', () => { window.__keys++; });
  });
  await page.click('#ytc-vf-btn');
  await page.waitForTimeout(80);
  const pop = page.locator('#ytc-vf-popover');
  const options = await page.locator('#ytc-vf-mode').evaluate((sel) => [...sel.children].map((c) => (c.tagName === 'OPTGROUP' ? `${c.label}: ${[...c.children].map((o) => o.textContent).join('/')}` : c.textContent)).join(' | '));
  check('popover: Preset lists the user\'s presets under their own heading',
    options === 'Global Default | Built-in: Neutral/Vivid/Cinema/Warm / Night/Cool | Your presets: Mine | Custom', options);
  await page.selectOption('#ytc-vf-mode', 'pmine001');
  await page.waitForTimeout(80);
  check('popover: picking a preset applies it to the video without saving anything',
    (await page.evaluate(() => document.getElementById('v').style.filter)).includes('brightness(90%)') &&
    (await stored(page, 'ytc.vfVideos')) === undefined && (await stored(page, 'ytc.vfGlobal')) === undefined &&
    (await page.inputValue('#ytc-vf-mode')) === 'pmine001' && (await pop.locator('.ytc-vf-state').textContent()) === 'Unsaved changes');
  await page.click('#ytc-vf-save');
  check('popover: values that are already a preset cannot be saved as a new one',
    (await page.locator('#ytc-vf-save-preset').isDisabled()) && (await page.getAttribute('#ytc-vf-save-preset', 'title')) === 'Already saved as Mine');
  const items = await page.locator('#ytc-vf-menu [role="menuitem"]').allTextContents();
  check('popover: the menu keeps its three saves apart from each other',
    show(items) === show(['Save for this video', 'Save as Global Default', 'Save as new preset', "Remove this video's filter"]), show(items));
  // The popover redraws itself now and then (1.5 s after start, after a page change, on a setting change);
  // an open Save filter menu stays open and keeps the focused item
  await page.keyboard.press('ArrowDown');
  await page.evaluate(() => document.dispatchEvent(new Event('ytc-change')));
  await page.waitForTimeout(80);
  const kept = await page.evaluate(() => ({
    hidden: document.getElementById('ytc-vf-menu')?.hidden,
    expanded: document.getElementById('ytc-vf-save')?.getAttribute('aria-expanded'),
    focus: document.activeElement?.textContent,
  }));
  check('popover: a redraw keeps the Save filter menu open and the focus on the same item',
    kept.hidden === false && kept.expanded === 'true' && kept.focus === 'Save as Global Default', show(kept));
  await page.keyboard.press('Tab');
  await page.evaluate(() => document.dispatchEvent(new Event('ytc-change')));
  await page.waitForTimeout(80);
  const keptBtn = await page.evaluate(() => ({ hidden: document.getElementById('ytc-vf-menu')?.hidden, focus: document.activeElement?.id }));
  check('popover: a redraw with the focus on Save filter keeps the menu open and the focus there',
    keptBtn.hidden === false && keptBtn.focus === 'ytc-vf-save', show(keptBtn));
  await page.keyboard.press('Escape');

  await setRange(page, 'ytc-vf-sl-saturation', 140);
  await page.waitForTimeout(80);
  const height = await pop.evaluate((el) => el.getBoundingClientRect().height);
  await page.click('#ytc-vf-save');
  await page.click('#ytc-vf-save-preset');
  await page.waitForTimeout(80);
  const naming = await page.evaluate(() => ({
    label: document.querySelector('label[for="ytc-vf-pop-name"]')?.textContent,
    focus: document.activeElement?.id,
    saveOff: document.getElementById('ytc-vf-pop-save').disabled,
    menu: !!document.getElementById('ytc-vf-save'),
    height: document.getElementById('ytc-vf-popover').getBoundingClientRect().height,
  }));
  check('name row: replaces Save filter, focuses the labelled field, Save waits for a name',
    naming.label === 'Preset name' && naming.focus === 'ytc-vf-pop-name' && naming.saveOff && !naming.menu, show(naming));
  check('name row: the popover keeps its height', naming.height === height, `${naming.height} vs ${height}`);
  await page.keyboard.type('mine');
  check('name row: a taken name is refused and the reason shows in the header',
    (await page.locator('#ytc-vf-pop-save').isDisabled()) && (await pop.locator('.ytc-vf-state').textContent()) === 'That name is already used.' &&
    (await pop.evaluate((el) => el.getBoundingClientRect().height)) === height);
  await page.fill('#ytc-vf-pop-name', 'Bright colors');
  check('name row: a free name restores the header and frees Save',
    !(await page.locator('#ytc-vf-pop-save').isDisabled()) && (await pop.locator('.ytc-vf-state').textContent()) === 'Unsaved changes');
  check('name row: typing does not reach the player', (await page.evaluate(() => window.__keys)) === 0);
  // The popover redraws itself now and then; the name being typed survives that
  await page.evaluate(() => document.dispatchEvent(new Event('ytc-change')));
  await page.waitForTimeout(80);
  check('name row: a redraw keeps the name and the focus',
    (await page.inputValue('#ytc-vf-pop-name')) === 'Bright colors' && (await page.evaluate(() => document.activeElement?.id)) === 'ytc-vf-pop-name');
  // Text selected to be typed over stays selected, so a redraw mid-edit cannot turn a replace into an append
  await page.evaluate(() => document.getElementById('ytc-vf-pop-name').setSelectionRange(0, 6));
  await page.evaluate(() => document.dispatchEvent(new Event('ytc-change')));
  await page.waitForTimeout(60);
  const sel = await page.evaluate(() => { const el = document.getElementById('ytc-vf-pop-name'); return [el.selectionStart, el.selectionEnd, document.activeElement === el]; });
  check('name row: a redraw keeps the selected text selected', show(sel) === show([0, 6, true]), show(sel));
  await page.evaluate(() => { const el = document.getElementById('ytc-vf-pop-name'); el.setSelectionRange(el.value.length, el.value.length); });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(80);
  const list = await stored(page);
  check('name row: Enter saves the preset with the live values',
    list.length === 2 && list[1].name === 'Bright colors' && list[1].brightness === 90 && list[1].saturation === 140, show(list));
  check('name row: saving a preset saves nothing for the video or as the global filter',
    (await stored(page, 'ytc.vfVideos')) === undefined && (await stored(page, 'ytc.vfGlobal')) === undefined && (await pop.locator('.ytc-vf-state').textContent()) === 'Unsaved changes');
  check('name row: the footer is back, focus is on Save filter and Preset shows the new name',
    (await page.evaluate(() => document.activeElement?.id)) === 'ytc-vf-save' && (await page.locator('#ytc-vf-mode option:checked').textContent()) === 'Bright colors');
  // A redraw nobody asked for keeps the focus on the control that had it, with the menu closed too
  const focusAfterRedraw = async (id) => {
    await page.focus(`#${id}`);
    await page.evaluate(() => document.dispatchEvent(new Event('ytc-change')));
    await page.waitForTimeout(60);
    return page.evaluate(() => document.activeElement?.id);
  };
  const kept2 = [await focusAfterRedraw('ytc-vf-save'), await focusAfterRedraw('ytc-vf-sl-contrast'), await focusAfterRedraw('ytc-vf-mode')];
  check('popover: a redraw keeps the focus on Save filter, a slider or the Preset menu',
    show(kept2) === show(['ytc-vf-save', 'ytc-vf-sl-contrast', 'ytc-vf-mode']), show(kept2));
  // A value being typed survives a redraw: the field stays open with its text and caret, nothing applied yet
  await page.click('#ytc-vf-val-contrast');
  await page.keyboard.type('1');
  await page.evaluate(() => document.dispatchEvent(new Event('ytc-change')));
  await page.waitForTimeout(60);
  const typing = await page.evaluate(() => {
    const el = document.querySelector('#ytc-vf-popover .ytc-vf-num');
    return el && [el.value, el.selectionStart, document.activeElement === el, document.getElementById('ytc-vf-sl-contrast').value];
  });
  await page.keyboard.type('15');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(60);
  check('popover: a redraw keeps a typed value open, and Enter then applies the whole number',
    show(typing) === show(['1', 1, true, '100']) && (await page.inputValue('#ytc-vf-sl-contrast')) === '115', show(typing));

  // Escape leaves the name row first, then closes the popover
  await setRange(page, 'ytc-vf-sl-contrast', 120);
  await page.waitForTimeout(80);
  await page.click('#ytc-vf-save');
  await page.click('#ytc-vf-save-preset');
  await page.keyboard.type('Draft');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(60);
  check('Escape in the name row: cancels the name, keeps the popover open, stores nothing',
    (await pop.count()) === 1 && (await page.locator('#ytc-vf-pop-name').count()) === 0 && (await stored(page)).length === 2);
  await page.click('#ytc-vf-save');
  await page.click('#ytc-vf-save-preset');
  await page.click('#ytc-vf-pop-cancel');
  check('Cancel: back to Save filter with nothing stored', (await page.locator('#ytc-vf-save').count()) === 1 && (await stored(page)).length === 2);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(60);
  check('Escape again closes the popover', (await pop.count()) === 0);
  await page.click('#ytc-vf-btn');
  await page.waitForTimeout(80);
  check('reopening the popover starts without the name row', (await page.locator('#ytc-vf-pop-name').count()) === 0);

  // Save for this video stays a per-video filter and never becomes a preset
  await page.click('#ytc-vf-save');
  await page.locator('#ytc-vf-menu').getByRole('menuitem', { name: 'Save for this video' }).click();
  await page.waitForTimeout(80);
  check('Save for this video goes to Saved Videos, not to the preset list',
    Object.keys(await stored(page, 'ytc.vfVideos')).length === 1 && (await stored(page)).length === 2);
  const afterSave = await page.evaluate(() => ({ hidden: document.getElementById('ytc-vf-menu')?.hidden, focus: document.activeElement?.id }));
  check('a save from the menu closes the menu and leaves the focus on Save filter',
    afterSave.hidden === true && afterSave.focus === 'ytc-vf-save', show(afterSave));
  // A redraw nobody asked for does not disarm Remove: only the user stands it down
  await page.click('#ytc-vf-save');
  await page.click('#ytc-vf-del-saved');
  await page.evaluate(() => document.dispatchEvent(new Event('ytc-change')));
  await page.waitForTimeout(60);
  const armed = await page.evaluate(() => ({
    text: document.getElementById('ytc-vf-del-saved')?.textContent, hidden: document.getElementById('ytc-vf-menu')?.hidden, focus: document.activeElement?.id,
  }));
  await page.click('#ytc-vf-del-saved');
  check('a redraw keeps Remove armed, and the second click removes the video filter',
    armed.text === 'Click again to remove' && armed.hidden === false && armed.focus === 'ytc-vf-del-saved' &&
    Object.keys((await stored(page, 'ytc.vfVideos')) || {}).length === 0, show(armed));
  await ctx.close();
}

// 7. Broken stored lists never throw and never show bad entries
{
  const broken = [
    MINE,
    null,
    'text',
    { ...MINE },
    preset('BADID', 'Bad id', { sepia: 5 }),
    preset('pname001', 'Vivid', { sepia: 6 }),
    preset('pname002', '   ', { sepia: 7 }),
    preset('pname003', 'custom', { sepia: 8 }),
    { id: 'pclamp01', name: 'Clamped', brightness: 999, gamma: 'x', at: 'y' },
  ];
  const { ctx, page } = await setup({ 'ytc.vfPresets': broken });
  await openPresets(page);
  const rows = (await listRows(page)).slice(5);
  check('broken list: only sound entries show, out-of-range values are clamped',
    show(rows) === show(['Mine|Bri -10', 'Clamped|Bri +100']), show(rows));
  await ctx.close();
  const { ctx: c2, page: p2 } = await setup({ 'ytc.vfPresets': 'not a list' });
  await openPresets(p2);
  check('broken list: a value that is not a list reads as no presets', (await p2.locator('#ytc-vf-pcount').textContent()) === 'Your presets · 0 of 16');
  await c2.close();
}

// 8. Backup and Reset
{
  const { ctx, page } = await setup({ 'ytc.vfPresets': [MINE, NIGHT], 'ytc.vfGlobal': { ...NEUTRAL, contrast: 120 } });
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Settings').cb());
  await page.waitForTimeout(60);
  await page.locator('#ytc-panel button', { hasText: 'Backup' }).first().click();
  await page.waitForTimeout(60);
  await page.getByRole('button', { name: /^Export/ }).click();
  await page.waitForTimeout(80);
  await page.click('#ytc-export-copy');
  await page.waitForTimeout(80);
  const exported = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
  check('Backup Export: contains the presets', exported.settings.vfPresets?.length === 2 && exported.settings.vfPresets[1].name === 'Dark room, late night', show(Object.keys(exported.settings)));

  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.waitForTimeout(60);
  await page.getByRole('button', { name: /^Import/ }).click();
  await page.waitForTimeout(80);
  const importing = async (settings) => {
    await page.locator('#ytc-backup').fill(JSON.stringify({ script: 'youtube-custom-collection', format: 1, settings }));
    await page.locator('#ytc-import').click();
    // Replacing the presets asks for a second click
    if (/^Click again/.test(await page.locator('#ytc-import').textContent())) await page.locator('#ytc-import').click();
    await page.waitForTimeout(80);
    return stored(page);
  };
  check('Backup Import: a backup without presets keeps the ones already here',
    (await importing({ vfShorts: true })).length === 2 && (await stored(page, 'ytc.vfShorts')) === true);
  // Each list breaks a rule: what is sound in it comes in, and a list with nothing sound leaves the user's presets.
  // vfShorts rides along so there is something to import; a backup with nothing valid offers no Import button
  const kept = ['Mine', 'Dark room, late night'];
  const many = Array.from({ length: 17 }, (_, i) => preset(`pmany${String(i).padStart(3, '0')}`, `Many ${i}`, { hue: i + 1 }));
  const broken = [
    ['the name of a built-in preset', [{ ...MINE, name: 'Vivid' }], kept],
    ['an id of the wrong kind', [{ ...MINE, id: 'nope' }], kept],
    ['the same id twice', [MINE, { ...NIGHT, id: MINE.id }], ['Mine']],
    ['the same name twice', [MINE, { ...NIGHT, name: 'mine' }], ['Mine']],
    ['a value out of range', [{ ...MINE, brightness: 999 }], kept],
    ['a name with spaces around it', [{ ...MINE, name: ' Mine ' }], kept],
    ['one preset too many', many, many.slice(0, 16).map((p) => p.name)],
    ['no list', { not: 'a list' }, kept],
  ];
  for (const [what, list, want] of broken) {
    await page.evaluate((v) => window.GM_setValue('ytc.vfPresets', v), [MINE, NIGHT]);
    const names = ((await importing({ vfShorts: true, vfPresets: list })) || []).map((p) => p.name);
    check(`Backup Import: ${what}`, JSON.stringify(names) === JSON.stringify(want), show(names));
  }
  const replaced = await importing({ vfPresets: [preset('pnew00001', 'Imported', { invert: 10 })] });
  check('Backup Import: a sound list replaces the presets', replaced.length === 1 && replaced[0].name === 'Imported', show(replaced));

  // Reset Video Filter clears the presets with the rest of the module
  await page.locator('#ytc-panel .ytc-close').click();
  await openVideoFilter(page);
  const reset = page.locator('#ytc-panel button', { hasText: 'Reset Video Filter' });
  await reset.click();
  check('Reset Video Filter: the first click only arms', (await stored(page)).length === 1);
  await page.locator('#ytc-panel button', { hasText: 'Click again to reset Video Filter' }).click();
  await page.waitForTimeout(80);
  check('Reset Video Filter: the second click deletes the presets and the global filter',
    (await stored(page)) === undefined && (await stored(page, 'ytc.vfGlobal')) === undefined &&
    (await rowButton(page, 'Presets').locator('.ytc-value').textContent()) === '5 built-in');
  await ctx.close();
}

await browser.close();
server.close();
console.log(failures ? `\n${failures} failure(s)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
