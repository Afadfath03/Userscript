import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const SCRIPT = readFileSync(scriptPath('youtube-custom-collection.user.js'), 'utf8');

// Same policy as youtube.com, so any innerHTML in the new controls throws here too
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html', 'content-security-policy': "require-trusted-types-for 'script'" });
  res.end('<!doctype html><html><body><div id="movie_player"><video></video></div></body></html>');
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ headless: true });
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${ok || !detail ? '' : ` (${detail})`}`);
  if (!ok) failures++;
};

async function open({ store = {}, size = { width: 1280, height: 720 }, dark = true } = {}) {
  const ctx = await browser.newContext({ viewport: size });
  await ctx.addInitScript((seed) => {
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
    window.__store = seed;
    window.__writes = [];
    window.__menu = [];
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = v; window.__writes.push(k); };
    window.GM_deleteValue = (k) => { delete window.__store[k]; };
    window.GM_listValues = () => Object.keys(window.__store);
    window.GM_registerMenuCommand = (name, cb) => { window.__menu.push({ name, cb }); return window.__menu.length; };
    window.GM_unregisterMenuCommand = () => {};
    window.GM_info = { script: { version: '8.0' } };
  }, store);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(`no page error (${e.message})`, false));
  await page.goto(`${base}/watch?v=abcdefghijk`);
  if (dark) await page.evaluate(() => document.documentElement.setAttribute('dark', ''));
  await page.evaluate(SCRIPT);
  await page.evaluate(() => window.__menu[0].cb());
  return page;
}
const panel = (page) => page.locator('#ytc-panel');
const row = (page, name) => panel(page).getByRole('button', { name }).first().click();
const goto = async (page, module, sub) => { await row(page, module); await row(page, sub); };
const stored = (page, key) => page.evaluate((k) => window.__store[`ytc.${k}`], key);

const VIEWS = {
  'General Custom': ['Video Grid', 'Shorts Grid', 'Share Link'],
  'Playback Custom': ['Video & Audio', 'Autoplay', 'Watch Page', 'Video Bookmarks', 'Buffer Recovery'],
  'Playlist Tools': ['Watch Later (WL)', 'Normal Playlists', 'Liked Videos (LL)', 'Watch Page'],
  'Quiet Page': ['Playback', 'Feed & Cards', 'Watch Page', 'Shorts', 'Channel & Player', 'Sidebar'],
  'Shorts Custom': ['Open in Watch', 'Layout', 'Player Bar & Overlay', 'Playback & Hotkeys'],
  'Video Filter': ['Global Default', 'Saved Videos', 'Presets', 'Backup'],
};

// 1. Every sub-view keeps the panel size, fits its width, names its controls and never moves a row
for (const [width, height] of [[360, 740], [390, 844], [1440, 900]]) {
  for (const dark of [true, false]) {
    const page = await open({ size: { width, height }, dark });
    const hub = await panel(page).boundingBox();
    const bad = [];
    for (const [module, subs] of Object.entries(VIEWS)) {
      await row(page, module);
      for (const sub of subs) {
        await page.locator('#ytc-panel .ytc-group button', { hasText: sub }).first().click();
        const box = await panel(page).boundingBox();
        if (box.width !== hub.width || box.height !== hub.height) bad.push(`${module}/${sub}: size`);
        const found = await page.evaluate(async () => {
          const p = document.getElementById('ytc-panel');
          const out = [];
          if (p.scrollWidth > p.clientWidth) out.push('overflow');
          for (const seg of p.querySelectorAll('[role="radio"]')) {
            if (seg.getClientRects().length && seg.scrollWidth > seg.clientWidth) out.push(`clipped ${seg.textContent}`);
          }
          for (const el of p.querySelectorAll('select, input')) {
            if (!el.labels?.length && !el.getAttribute('aria-label')) out.push(`unlabelled ${el.id}`);
          }
          for (const el of p.querySelectorAll('[role="radiogroup"], [role="group"]')) {
            if (!document.getElementById(el.getAttribute('aria-labelledby'))?.textContent) out.push(`unnamed ${el.id}`);
          }
          // Every stepper is 116px; every dropdown is as wide as its longest option (at most 168px)
          // and keeps that width whatever is selected
          const first = new Map();
          const sizes = () => {
            for (const el of p.querySelectorAll('.ytc-ctl-select, .ytc-step')) {
              const r = el.getBoundingClientRect();
              const w = Math.round(r.width);
              if (Math.round(r.height) !== 36) out.push(`${el.id} is ${r.width}x${r.height}`);
              if (el.matches('.ytc-step')) {
                if (w !== 116) out.push(`${el.id} is ${r.width}px wide`);
              } else {
                if (w > 168) out.push(`${el.id} is ${r.width}px wide`);
                if (!first.has(el.id)) first.set(el.id, w);
                else if (first.get(el.id) !== w) out.push(`${el.id} changed width ${first.get(el.id)} -> ${w}`);
              }
            }
          };
          sizes();
          // Try every option, then every toggle: the bottom of the content must not move
          const bottom = () => Math.round(p.lastElementChild.getBoundingClientRect().bottom + p.scrollTop);
          const tall = bottom();
          const ids = [...p.querySelectorAll('select')].map((el) => el.id);
          for (const id of ids) {
            for (const { value } of [...document.getElementById(id).options]) {
              const sel = document.getElementById(id);
              if (sel.disabled) break;
              sel.value = value;
              sel.dispatchEvent(new Event('change', { bubbles: true }));
              // A re-rendered dropdown gets its width in a microtask, always before the next paint
              await new Promise((r) => setTimeout(r, 0));
              sizes();
              if (bottom() !== tall) out.push(`${id}=${value} moved ${bottom() - tall}px`);
            }
          }
          const count = p.querySelectorAll('button[aria-pressed], [role="radio"]').length;
          for (let i = 0; i < count; i++) {
            const el = p.querySelectorAll('button[aria-pressed], [role="radio"]')[i];
            if (el.disabled) continue;
            el.click();
            await new Promise((r) => setTimeout(r, 0));
            sizes();
            if (bottom() !== tall) out.push(`${el.textContent} moved ${bottom() - tall}px`);
          }
          return out;
        });
        bad.push(...found.map((f) => `${module}/${sub}: ${f}`));
        // Walking the toggles may have disabled later sub-views (Open in Watch), so start clean
        await page.evaluate(() => { for (const k of Object.keys(window.__store)) delete window.__store[k]; });
        await page.locator('#ytc-panel .ytc-back').click();
      }
      await page.locator('#ytc-panel .ytc-back').click();
    }
    check(`${width}px ${dark ? 'dark' : 'light'}: all sub-views keep size, width, labels and row positions`, bad.length === 0, bad.join('; '));
    await page.context().close();
  }
}

// Video Grid off dims everything that depends on it, in place
{
  const page = await open({ store: { 'ytc.gridOn': false } });
  await goto(page, 'General Custom', 'Video Grid');
  const channel = panel(page).getByRole('button', { name: 'Channel pages' });
  check('grid pages are disabled while the grid is off', await channel.isDisabled());
  await row(page, 'Enable Video Grid');
  check('turning the grid on enables them', await channel.isEnabled());
  await page.context().close();
}

// Shorts Grid off dims everything that depends on it, in place
{
  const page = await open({ store: { 'ytc.shortsGridOn': false } });
  await goto(page, 'General Custom', 'Shorts Grid');
  const search = panel(page).getByRole('button', { name: 'Search results' });
  check('shorts grid pages are disabled while Shorts Grid is off', await search.isDisabled());
  await row(page, 'Enable Shorts Grid');
  check('turning Shorts Grid on enables them', await search.isEnabled());
  await page.context().close();
}

// Hub headings, the same order in every playlist view, and a hover that can be seen in both themes
{
  for (const dark of [true, false]) {
    const page = await open({ dark });
    check('the Hub has a heading above both groups', (await page.locator('#ytc-panel .ytc-section').allTextContents()).join() === 'Features,Tools');
    // The fixture defines no --yt-spec-* colors, like youtube.com today
    const colors = await panel(page).evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color].join(' '));
    check(`${dark ? 'dark' : 'light'}: the panel follows the theme without YouTube's color tokens`, colors === (dark ? 'rgb(15, 15, 15) rgb(241, 241, 241)' : 'rgb(255, 255, 255) rgb(15, 15, 15)'), colors);
    const lum = (sel) => page.locator(sel).first().evaluate((el) => {
      const c = getComputedStyle(el).backgroundColor.match(/[\d.]+/g).map(Number);
      const under = getComputedStyle(document.getElementById('ytc-panel')).backgroundColor.match(/[\d.]+/g).map(Number)[0];
      return Math.abs((c[3] ?? 1) * (c[0] - under));
    });
    await page.locator('#ytc-panel > button').first().hover();
    const hub = await lum('#ytc-panel > button');
    await goto(page, 'Playback Custom', 'Video & Audio');
    await page.locator('#ytc-panel .ytc-ctl-text').first().hover();
    const ctl = await lum('#ytc-panel .ytc-ctl');
    check(`${dark ? 'dark' : 'light'}: a hovered row stands out`, hub > 25 && ctl > 25, `${hub} ${ctl}`);
    await page.context().close();
  }
  const page = await open();
  await row(page, 'Playlist Tools');
  const lists = [];
  for (const sub of ['Watch Later', 'Normal Playlists', 'Liked Videos']) {
    await row(page, sub);
    lists.push(await panel(page).locator('.ytc-ctl-text > span:first-child, button[aria-pressed] > span:first-child').allTextContents());
    await page.locator('#ytc-panel .ytc-back').click();
  }
  const inOrder = lists.every((a) => lists.every((b) => a.filter((x) => b.includes(x)).join() === b.filter((x) => a.includes(x)).join()));
  check('shared playlist settings keep one order', inOrder && lists.every((l) => l.length >= 5), JSON.stringify(lists));
  await page.context().close();
}

// 2. Stepper and Mini Grid Preview (Video Grid & Shorts Grid)
{
  const page = await open({ store: { 'ytc.gridColumns': 7 } });
  await goto(page, 'General Custom', 'Video Grid');
  const more = page.getByRole('button', { name: 'Increase videos per row' });
  const less = page.getByRole('button', { name: 'Decrease videos per row' });
  const columns = () => page.evaluate(() => getComputedStyle(document.getElementById('ytc-grid-preview')).gridTemplateColumns.split(' ').length);
  check('preview starts at the stored column count', (await columns()) === 7);
  await more.click();
  check('stepper stores a number and redraws the preview', (await stored(page, 'gridColumns')) === 8 && (await columns()) === 8);
  check('the increase button stops at 8 and hands focus over', (await more.isDisabled()) && (await less.evaluate((el) => el === document.activeElement)));
  for (let i = 0; i < 6; i++) await less.click();
  check('the decrease button stops at 2', (await stored(page, 'gridColumns')) === 2 && (await less.isDisabled()) && !(await more.isDisabled()));
  check('the preview is hidden from assistive tech', (await page.locator('#ytc-grid-preview').getAttribute('aria-hidden')) === 'true');
  await page.context().close();
}
{
  const page = await open({ store: { 'ytc.shortsGridColumns': 9 } });
  await goto(page, 'General Custom', 'Shorts Grid');
  const more = page.getByRole('button', { name: 'Increase shorts per row' });
  const less = page.getByRole('button', { name: 'Decrease shorts per row' });
  const columns = () => page.locator('#ytc-shorts-grid-preview .ytc-pv-short-card').count();
  check('shorts preview starts at the stored column count', (await columns()) === 9);
  await more.click();
  check('shorts stepper stores 10 and redraws the preview', (await stored(page, 'shortsGridColumns')) === 10 && (await columns()) === 10);
  check('shorts increase stops at 10 and hands focus over', (await more.isDisabled()) && (await less.evaluate((el) => el === document.activeElement)));
  for (let i = 0; i < 7; i++) await less.click();
  check('shorts decrease stops at 3', (await stored(page, 'shortsGridColumns')) === 3 && (await less.isDisabled()) && !(await more.isDisabled()));
  check('shorts preview is hidden from assistive tech', (await page.locator('#ytc-shorts-grid-preview').getAttribute('aria-hidden')) === 'true');
  await page.context().close();
}

// 3. Dropdowns keep the stored value types
{
  const page = await open();
  await goto(page, 'Playback Custom', 'Video & Audio');
  await page.getByLabel('Quality').selectOption('hd1440');
  await page.getByLabel('Speed', { exact: true }).selectOption('1.25');
  await page.getByLabel('Volume').selectOption('0');
  check('select values keep their type', JSON.stringify([await stored(page, 'quality'), await stored(page, 'speed'), await stored(page, 'volume')]) === '["hd1440",1.25,0]');
  await page.getByLabel('Volume').selectOption('leave');
  check('a number can go back to leave', (await stored(page, 'volume')) === 'leave');

  await page.getByLabel('Theater mode').selectOption('on');
  await page.getByLabel('Subtitles').selectOption('off');
  check('Theater mode and Subtitles are dropdowns with the same stored values', (await stored(page, 'theater')) === 'on' && (await stored(page, 'subtitles')) === 'off');
  check('Audio track is gone', (await page.getByLabel('Audio track').count()) === 0 && !(await panel(page).textContent()).includes('audio track'));
  check('settings have no segmented controls left', (await panel(page).locator('[role="radiogroup"]').count()) === 0);

  await page.evaluate(() => { window.__leaked = 0; document.addEventListener('keydown', (e) => { if (e.key.startsWith('Arrow')) window.__leaked++; }); });
  await page.getByLabel('Quality').focus();
  await page.keyboard.press('ArrowDown');
  check('arrow keys in a control never reach the page', (await page.evaluate(() => window.__leaked)) === 0);

  await page.getByLabel('Subtitles').focus();
  await page.keyboard.press('Tab');
  check('Tab wraps from the last control to the first one', await page.evaluate(() => document.activeElement.classList.contains('ytc-back')));
  await page.keyboard.press('Shift+Tab');
  check('Shift+Tab wraps back', await page.evaluate(() => document.activeElement.id === 'ytc-ctl-subtitles'));
  await page.context().close();
}

// A default value on an enabled row reads like a changed one (only disabled rows are dimmed)
for (const dark of [true, false]) {
  const theme = dark ? 'dark' : 'light';
  const page = await open({ dark, store: { 'ytc.speed': 1.5 } });
  await goto(page, 'Playback Custom', 'Video & Audio');
  const look = (label) => page.getByLabel(label, { exact: true }).evaluate((el) => {
    const c = getComputedStyle(el);
    const rgb = (v) => v.match(/[\d.]+/g).slice(0, 3).map(Number);
    const lum = (v) => rgb(v).map((x) => x / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((sum, x, i) => sum + x * [0.2126, 0.7152, 0.0722][i], 0);
    const [hi, lo] = [lum(c.color), lum(getComputedStyle(document.getElementById('ytc-panel')).backgroundColor)].sort((a, b) => b - a);
    return { color: c.color, weight: c.fontWeight, border: c.borderTopWidth, ratio: (hi + 0.05) / (lo + 0.05) };
  });
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const changed = await look('Speed');
  const plain = await look('Volume');
  check(`${theme}: a default value reads like a changed one`, same(changed, plain), JSON.stringify([changed, plain]));
  check(`${theme}: values have no box and stay readable`, plain.border === '0px' && plain.ratio >= 4.5 && changed.ratio >= 4.5, JSON.stringify(plain));
  await page.getByLabel('Volume').selectOption('50');
  await page.getByLabel('Speed', { exact: true }).selectOption('leave');
  check(`${theme}: the emphasis follows the value`, same(await look('Volume'), changed) && same(await look('Speed'), plain));
  await page.context().close();
}
{
  const page = await open({ store: { 'ytc.gridColumns': 5 } });
  const on = (sel) => page.locator(sel).evaluate((el) => el.classList.contains('is-changed'));
  await goto(page, 'General Custom', 'Video Grid');
  const before = await on('#ytc-ctl-gridColumns output');
  await page.getByRole('button', { name: 'Decrease videos per row' }).click();
  check('the stepper value is emphasized only when changed', before && !(await on('#ytc-ctl-gridColumns output')));
  await page.locator('#ytc-panel .ytc-back').click();
  await page.locator('#ytc-panel .ytc-back').click();
  await goto(page, 'Shorts Custom', 'Playback & Hotkeys');
  const shorts = [await on('#ytc-sh-speed-sel')];
  await page.locator('#ytc-sh-speed-sel').selectOption('2');
  shorts.push(await on('#ytc-sh-speed-sel'));
  check('Shorts dropdowns follow the same rule', shorts.join() === 'false,true', shorts.join());
  await page.locator('#ytc-panel .ytc-back').click();
  await page.locator('#ytc-panel .ytc-back').click();
  await goto(page, 'Video Filter', 'Global Default');
  const mode = [await on('#ytc-vf-g-mode')];
  await page.locator('#ytc-vf-g-contrast').evaluate((el) => { el.value = '130'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  mode.push(await on('#ytc-vf-g-mode'));
  check('Video Filter Mode follows the sliders', mode.join() === 'false,true', mode.join());
  await page.context().close();
}

// 4. Dependent controls are disabled in place
{
  const page = await open();
  await goto(page, 'Playback Custom', 'Autoplay');
  const state = async () => [await page.getByLabel('Delay').isDisabled(), await page.getByLabel('Video limit').isDisabled()].join();
  check('Delay and limit are off when YouTube decides', (await state()) === 'true,true');
  await page.getByLabel('When a video ends').selectOption('next');
  check('Next immediately enables only the limit', (await state()) === 'true,false');
  await page.getByLabel('When a video ends').selectOption('wait');
  check('Wait then next enables both', (await state()) === 'false,false');
  await page.getByLabel('When a video ends').selectOption('loop');
  check('Loop disables both again', (await state()) === 'true,true');
  await page.locator('#ytc-panel .ytc-back').click();
  await row(page, 'Buffer Recovery');
  check('Stall timeout waits for auto-recover', await page.getByLabel('Stall timeout').isDisabled());
  await row(page, /Auto-recover/);
  check('Auto-recover enables Stall timeout', !(await page.getByLabel('Stall timeout').isDisabled()));
  await page.context().close();
}

// 5. Threshold slider: live badge, one write on release, shared between WL and Normal
{
  const page = await open();
  await goto(page, 'Playlist Tools', 'Watch Later');
  const slider = page.getByRole('slider', { name: 'Counts as watched at' });
  const typed = page.getByRole('spinbutton', { name: 'Counts as watched at' });
  const drag = (value, type) => slider.evaluate((el, [v, t]) => { el.value = v; el.dispatchEvent(new Event(t, { bubbles: true })); }, [value, type]);
  await page.evaluate(() => { window.__writes = []; });
  for (const v of ['60', '61', '62']) await drag(v, 'input');
  check('dragging updates the badge without writing', (await typed.inputValue()) === '62' && (await page.evaluate(() => window.__writes.length)) === 0);
  await drag('62', 'change');
  check('release stores one number', (await stored(page, 'playlistWatchedThreshold')) === 62 && (await page.evaluate(() => window.__writes.length)) === 1);
  await page.locator('#ytc-panel .ytc-back').click();
  await row(page, 'Normal Playlists');
  check('Normal Playlists shows the shared threshold', (await slider.inputValue()) === '62' && (await typed.inputValue()) === '62');
  await typed.fill('37');
  await page.keyboard.press('Enter');
  check('a typed value is stored and moves the slider', (await stored(page, 'playlistWatchedThreshold')) === 37 && (await slider.inputValue()) === '37');
  await typed.fill('250');
  await page.keyboard.press('Tab');
  check('a typed value is kept inside 10-100', (await stored(page, 'playlistWatchedThreshold')) === 100 && (await typed.inputValue()) === '100');
  await typed.fill('');
  await page.keyboard.press('Enter');
  check('an empty box goes back to the saved value', (await stored(page, 'playlistWatchedThreshold')) === 100 && (await typed.inputValue()) === '100');
  await typed.fill('55');
  await page.keyboard.press('Escape');
  check('Escape undoes the typing and stays in the view', (await stored(page, 'playlistWatchedThreshold')) === 100 && (await typed.inputValue()) === '100' && (await slider.isVisible()));
  await page.getByLabel('Default export scope').selectOption('all');
  await page.getByLabel('Default export format').selectOption('txt');
  check('export defaults are inline', (await stored(page, 'playlistExportScope')) === 'all' && (await stored(page, 'playlistExportFormat')) === 'txt');
  await page.locator('#ytc-panel .ytc-back').click();
  await row(page, 'Liked Videos');
  check('Liked Videos keeps its own threshold', (await slider.inputValue()) === '80');
  await typed.fill('45');
  await page.keyboard.press('Enter');
  check('Liked Videos takes a typed value too', (await stored(page, 'likedWatchedThreshold')) === 45 && (await stored(page, 'playlistWatchedThreshold')) === 100);
  await page.context().close();
}

// 6. Video Filter global slider applies while dragging and stores on release
{
  const page = await open();
  await goto(page, 'Video Filter', 'Global Default');
  const set = (type) => page.locator('#ytc-vf-g-contrast').evaluate((el, t) => { el.value = '130'; el.dispatchEvent(new Event(t, { bubbles: true })); }, type);
  await set('input');
  check('drag previews on the video without a write', (await stored(page, 'vfGlobal')) === undefined && (await page.evaluate(() => document.querySelector('video').style.filter)).includes('contrast(130%)'));
  await set('change');
  check('release stores the filter', (await stored(page, 'vfGlobal'))?.contrast === 130);
  await page.context().close();
}

// 7. Clearing every saved video takes two clicks, and leaving the view disarms it
{
  const saved = { abcdefghijk: { brightness: 120, title: 'One', at: 1 }, bbbbbbbbbbb: { contrast: 120, title: 'Two', at: 2 } };
  const page = await open({ store: { 'ytc.vfVideos': saved } });
  const count = async () => Object.keys((await stored(page, 'vfVideos')) || {}).length;
  await goto(page, 'Video Filter', 'Saved Videos');
  await row(page, 'Clear all saved videos');
  check('the first click only arms Clear all', (await count()) === 2 && (await page.getByRole('button', { name: 'Click again to clear all saved videos' }).count()) === 1);
  await page.locator('#ytc-panel .ytc-back').click();
  await row(page, 'Saved Videos');
  check('leaving the view disarms it', (await page.getByRole('button', { name: 'Clear all saved videos', exact: true }).count()) === 1);
  await row(page, 'Clear all saved videos');
  await row(page, 'Click again to clear all saved videos');
  check('the second click clears the list', (await count()) === 0 && (await panel(page).textContent()).includes('No per-video filters saved yet'));
  await page.context().close();
}

// 8. Backup Export at full height: the 44px rows may make it scroll, but Copy and Download are in view
{
  const page = await open({ size: { width: 1440, height: 900 } });
  await goto(page, 'Backup', 'Export');
  check('Export: Copy and Download are in view without scrolling', await panel(page).evaluate((el) => {
    const p = el.getBoundingClientRect();
    return el.scrollTop === 0 && ['ytc-export-copy', 'ytc-export-download'].every((id) => {
      const r = document.getElementById(id).getBoundingClientRect();
      return r.top >= p.top && r.bottom <= p.bottom;
    });
  }));
  await page.context().close();
}

// 9. Shorts views redraw on change but keep the focus and the scroll position
{
  const page = await open({ store: { 'ytc.shortsLayout': 'three-col' } });
  await goto(page, 'Shorts Custom', 'Layout');
  check('a saved 3-Column layout falls back to Leave as-is', (await page.getByLabel('Shorts layout').inputValue()) === 'off' && !(await page.getByLabel('Shorts layout').textContent()).includes('3-Column'));
  check('and is not shown as changed', !(await page.getByLabel('Shorts layout').evaluate((el) => el.classList.contains('is-changed'))));
  await page.locator('#ytc-panel .ytc-back').click();
  await row(page, 'Player Bar & Overlay');
  await page.evaluate(() => { document.getElementById('ytc-panel').scrollTop = 60; });
  const top = await page.evaluate(() => document.getElementById('ytc-panel').scrollTop);
  await page.getByLabel('Controls style').evaluate((el) => {
    el.focus({ preventScroll: true });
    el.value = 'watch-bar';
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  check('Controls style stores watch-bar and disables the positions', (await stored(page, 'shortsControlsStyle')) === 'watch-bar' && (await page.getByLabel('Progress bar position').isDisabled()));
  check('focus stays on Controls style', await page.evaluate(() => document.activeElement.id === 'ytc-sh-style-sel'));
  check('scroll position is kept', (await page.evaluate(() => document.getElementById('ytc-panel').scrollTop)) === top, String(top));
  await page.context().close();
}

// A click on a setting's label works its control, like a toggle row's label
{
  const page = await open({ store: { 'ytc.behavior': 'wait' } });
  await page.evaluate(() => {
    window.__picked = [];
    HTMLSelectElement.prototype.showPicker = function () { window.__picked.push(this.id); };
  });
  await goto(page, 'Playback Custom', 'Autoplay');
  const label = page.locator('#ytc-panel .ytc-ctl label', { hasText: 'Video limit' });
  check('a setting label shows the hand cursor', (await label.evaluate((el) => getComputedStyle(el).cursor)) === 'pointer');
  await label.click();
  const picked = await page.evaluate(() => ({ list: window.__picked, focus: document.activeElement?.id }));
  check('clicking a dropdown label opens that dropdown', picked.list.length === 1 && picked.list[0] === picked.focus && picked.focus === 'ytc-ctl-limit', JSON.stringify(picked));
  await page.getByLabel('When a video ends').selectOption('leave');
  await page.waitForTimeout(80);
  await page.locator('#ytc-panel .ytc-ctl label', { hasText: 'Delay' }).evaluate((el) => el.click());
  check('a disabled row label does nothing', (await page.evaluate(() => window.__picked.length)) === 1);
  await page.locator('#ytc-panel .ytc-back').click();
  await page.locator('#ytc-panel .ytc-back').click();
  await goto(page, 'General Custom', 'Video Grid');
  await page.locator('#ytc-panel .ytc-ctl span', { hasText: 'Videos per row' }).first().click();
  check('clicking a stepper label focuses the stepper', await page.evaluate(() => !!document.activeElement?.closest('.ytc-step')));
  await page.locator('#ytc-panel .ytc-back').click();
  await page.locator('#ytc-panel .ytc-back').click();
  await goto(page, 'Playlist Tools', 'Watch Later (WL)');
  await page.locator('#ytc-panel .ytc-ctl label', { hasText: 'Counts as watched at' }).first().click();
  check('clicking a slider label focuses the slider', await page.evaluate(() => document.activeElement?.type === 'range'));
  await page.context().close();
}

await browser.close();
server.close();
console.log(failures ? `\n${failures} failure(s)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
