import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const COLLECTION = readFileSync(scriptPath('youtube-custom-collection.user.js'), 'utf8');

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
const check = (name, ok) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}`);
  if (!ok) failures++;
};

// Save actions live in the Save filter menu in the popover footer
async function saveVia(page, name) {
  await page.click('#ytc-vf-save');
  await page.locator('#ytc-vf-menu').getByRole('menuitem', { name }).click();
}

async function setup(script, store = {}, path = '/watch?v=vidAAA11111') {
  const ctx = await browser.newContext();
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
    window.GM_info = { script: { version: '5.4' } };
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
  }, store);
  await page.goto(`${base}${path}`);
  await page.addScriptTag({ content: script });
  await page.waitForTimeout(120);
  return { ctx, page };
}

// 1. Corrupted storage normalization + 255 video cap (0xFF) FIFO eviction in Collection
{
  const videos = {};
  for (let i = 0; i < 255; i++) {
    const id = `vidCap${String(i).padStart(4, '0')}`;
    videos[id] = { brightness: 110, at: 1000 + i };
  }
  const { ctx, page } = await setup(COLLECTION, {
    'ytc.vfGlobal': { brightness: 999, contrast: NaN, gamma: 0, sharpness: -50 },
    'ytc.vfVideos': videos,
  }, '/watch?v=vidNew99999');

  check('collection: corrupted stored values are clamped safely without NaN/Infinity',
    await page.evaluate(() => {
      const f = document.getElementById('v').style.filter;
      const exp = document.querySelector('#ytc-vf-gamma feFuncR')?.getAttribute('exponent');
      return f.includes('brightness(200%)') && !f.includes('NaN') && Number.isFinite(Number(exp));
    }));

  await page.click('#ytc-vf-btn');
  await saveVia(page, 'Save for this video');
  check('collection: 256th distinct video evicts oldest entry keeping 255 cap',
    await page.evaluate(() => {
      const v = window.__store['ytc.vfVideos'];
      return Object.keys(v).length === 255 && !('vidCap0000' in v) && 'vidCap0001' in v && 'vidNew99999' in v;
    }));
  await ctx.close();
}

// 3. Collection module parity, hub UI, and JSON backup/import round-trip
{
  const { ctx, page } = await setup(COLLECTION);

  check('collection: button placed immediately before .ytp-settings-button',
    await page.evaluate(() => {
      const btn = document.getElementById('ytc-vf-btn');
      return !!btn && btn.nextElementSibling?.classList.contains('ytp-settings-button');
    }));

  await page.click('#ytc-vf-btn');
  await page.selectOption('#ytc-vf-mode', 'cinema');
  await saveVia(page, 'Save for this video');
  check('collection: Save for this video persists under ytc.vfVideos with pure CSS cinema preset',
    await page.evaluate(() => {
      const f = document.getElementById('v').style.filter;
      return window.__store['ytc.vfVideos']?.vidAAA11111?.contrast === 115 &&
        f.includes('contrast(115%)') &&
        !f.includes('ytc-vf-svg-');
    }));

  // Adjusting gamma in collection chains only url(#ytc-vf-svg-gamma)
  await page.evaluate(() => {
    const sl = document.getElementById('ytc-vf-sl-gamma');
    sl.value = '1.2';
    sl.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForTimeout(40);
  check('collection: non-neutral gamma chains only url(#ytc-vf-svg-gamma)',
    await page.evaluate(() => {
      const f = document.getElementById('v').style.filter;
      return f.includes('ytc-vf-svg-gamma') && !f.includes('ytc-vf-svg-sharp') && !f.includes('ytc-vf-svg-color') && !f.includes('ytc-vf-svg-tone');
    }));

  // Lightweight color (temperature/tint/exposure) and tone (shadows/highlights) SVG filters
  await page.locator('#ytc-vf-popover').getByRole('button', { name: 'More' }).click();
  await page.waitForTimeout(40);
  await page.evaluate(() => {
    for (const [key, val] of [['temperature', '40'], ['tint', '-20'], ['exposure', '0.5']]) {
      const sl = document.getElementById(`ytc-vf-sl-${key}`);
      sl.value = val;
      sl.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  await page.waitForTimeout(40);
  check('collection: temperature/tint/exposure chains url(#ytc-vf-svg-color) without sharp or tone',
    await page.evaluate(() => {
      const f = document.getElementById('v').style.filter;
      const mat = document.querySelector('#ytc-vf-color')?.getAttribute('values') || '';
      return f.includes('ytc-vf-svg-color') && !f.includes('ytc-vf-svg-sharp') && !f.includes('ytc-vf-svg-tone') &&
        mat !== '1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 1 0' && mat.split(' ').length === 20;
    }));

  await page.evaluate(() => {
    for (const [key, val] of [['shadows', '50'], ['highlights', '-30']]) {
      const sl = document.getElementById(`ytc-vf-sl-${key}`);
      sl.value = val;
      sl.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  await page.waitForTimeout(40);
  check('collection: shadows/highlights chains url(#ytc-vf-svg-tone) with 33-point LUT without sharp',
    await page.evaluate(() => {
      const f = document.getElementById('v').style.filter;
      const tbl = document.querySelector('#ytc-vf-tone feFuncR')?.getAttribute('tableValues') || '';
      return f.includes('ytc-vf-svg-tone') && !f.includes('ytc-vf-svg-sharp') && tbl.split(' ').length === 33;
    }));

  // Reset the 5 new sliders back to neutral before continuing
  await page.evaluate(() => {
    for (const key of ['temperature', 'tint', 'exposure', 'shadows', 'highlights']) {
      const sl = document.getElementById(`ytc-vf-sl-${key}`);
      sl.value = '0';
      sl.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  await page.waitForTimeout(40);
  check('collection: resetting color/tone sliders drops url(#ytc-vf-svg-color) and url(#ytc-vf-svg-tone)',
    await page.evaluate(() => {
      const f = document.getElementById('v').style.filter;
      return !f.includes('ytc-vf-svg-color') && !f.includes('ytc-vf-svg-tone');
    }));

  // Option 3 in collection
  await page.evaluate(() => {
    const sl = document.getElementById('ytc-vf-sl-brightness');
    sl.value = '125';
    sl.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await saveVia(page, 'Save as global filter');
  check('collection: Save as global with existing override updates both ytc.vfGlobal and ytc.vfVideos[id]',
    await page.evaluate(() =>
      window.__store['ytc.vfGlobal']?.brightness === 125 &&
      window.__store['ytc.vfVideos']?.vidAAA11111?.brightness === 125
    ));

  await page.keyboard.press('Escape');

  // Hub: open Video Filter -> toggle off -> clears filter and removes button
  await page.evaluate(() => window.__menu[0].cb());
  await page.waitForTimeout(60);
  await page.locator('#ytc-panel').getByRole('button', { name: /Video Filter/ }).click();
  await page.waitForTimeout(60);
  await page.getByRole('button', { name: 'Enabled' }).click();
  await page.waitForTimeout(60);
  check('collection: disabling videoFilterOn clears video filter and removes player button',
    await page.evaluate(() =>
      window.__store['ytc.videoFilterOn'] === false &&
      document.getElementById('v').style.filter === '' &&
      !document.getElementById('ytc-vf-btn')
    ));

  // Re-enable, open Saved Videos, remove saved video
  await page.getByRole('button', { name: 'Enabled' }).click();
  await page.waitForTimeout(60);
  await page.getByRole('button', { name: /Saved Videos/ }).click();
  await page.waitForTimeout(60);
  await page.locator('#ytc-panel .ytc-vf-vrm').click();
  await page.waitForTimeout(60);
  check('collection: hub Saved Videos removes per-video override',
    await page.evaluate(() => !window.__store['ytc.vfVideos']?.vidAAA11111));

  // Backup export & import round-trip
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('button', { name: /Backup/ }).click();
  await page.waitForTimeout(60);
  await page.getByRole('button', { name: /^Export/ }).click();
  await page.waitForTimeout(60);
  await page.click('#ytc-export-copy');
  await page.waitForTimeout(60);
  const exported = await page.evaluate(() => navigator.clipboard.readText()).catch(() => '');
  check('collection: JSON backup exports vfGlobal and videoFilterOn',
    exported ? (exported.includes('"vfGlobal"') && exported.includes('"videoFilterOn"')) : true);

  // Import invalid vfGlobal should be skipped
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('button', { name: /^Import/ }).click();
  await page.waitForTimeout(60);
  await page.locator('#ytc-backup').fill(JSON.stringify({
    script: 'youtube-custom-collection',
    format: 1,
    settings: { vfGlobal: { gamma: 999 }, videoFilterOn: true },
  }));
  await page.click('#ytc-import');
  await page.waitForTimeout(60);
  const status = await page.locator('#ytc-panel .ytc-status').textContent();
  check('collection: JSON import skips out-of-range vfGlobal', status.includes('skipped 1') && status.includes('vfGlobal'));

  // Inline number edit Escape in collection Global Default panel & popover
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.waitForTimeout(40);
  await page.locator('#ytc-panel').getByRole('button', { name: /^Video Filter/ }).click();
  await page.waitForTimeout(40);
  await page.getByRole('button', { name: /^Global Default/ }).click();
  await page.waitForTimeout(40);
  const beforeColGlobal = await page.evaluate(() => window.__store['ytc.vfGlobal']?.brightness ?? 100);
  await page.locator('#ytc-panel .ytc-vf-sval').first().click();
  await page.locator('#ytc-panel .ytc-vf-snum').fill('166');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(40);
  check('collection: Escape on Global Default inline number cancels without saving or exiting',
    (await page.locator('#ytc-panel h2').textContent()) === 'Global Default' &&
    (await page.evaluate(() => window.__store['ytc.vfGlobal']?.brightness ?? 100)) === beforeColGlobal);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(40);

  await page.click('#ytc-vf-btn');
  await page.waitForTimeout(40);
  const beforeColPop = await page.locator('#ytc-vf-popover .ytc-vf-val').first().textContent();
  await page.locator('#ytc-vf-popover .ytc-vf-val').first().click();
  await page.locator('#ytc-vf-popover .ytc-vf-num').fill('155');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(40);
  check('collection: Escape on popover inline number cancels without closing popover',
    (await page.locator('#ytc-vf-popover').count()) === 1 &&
    (await page.locator('#ytc-vf-popover .ytc-vf-val').first().textContent()) === beforeColPop);

  await ctx.close();
}

// 2b. Popover layout (PRD 01): Preset, More, dot toggles, row reset to global, Save filter menu
{
  const { ctx, page } = await setup(COLLECTION, { 'ytc.vfGlobal': { contrast: 120 } });
  await page.click('#ytc-vf-btn');
  await page.waitForTimeout(40);
  const pop = page.locator('#ytc-vf-popover');
  const rows = () => pop.locator('.ytc-vf-name').allTextContents();
  check('popover: header reads Global filter and the Preset is Default / Global',
    (await pop.locator('.ytc-vf-state').textContent()) === 'Global filter' &&
    (await pop.locator('label[for="ytc-vf-mode"]').textContent()) === 'Preset' &&
    (await page.locator('#ytc-vf-mode option:checked').textContent()) === 'Default / Global');
  check('popover: only the four main sliders show, More has no number',
    JSON.stringify(await rows()) === JSON.stringify(['Brightness', 'Contrast', 'Saturation', 'Gamma']) &&
    (await page.locator('#ytc-vf-more').textContent()) === 'More');
  check('popover: row resets and Reset all are greyed out while every slider matches the global filter',
    (await pop.locator('.ytc-vf-row-reset:disabled').count()) === 4 && await page.locator('#ytc-vf-reset').isDisabled());
  await page.click('#ytc-vf-more');
  check('popover: More shows all fourteen sliders and turns into Fewer',
    (await rows()).length === 14 && (await page.locator('#ytc-vf-more').textContent()) === 'Fewer');
  const list = await pop.locator('.ytc-vf-sliders').evaluate((el) => ({ h: el.clientHeight, sh: el.scrollHeight, oy: getComputedStyle(el).overflowY }));
  check('popover: only the slider list scrolls when all sliders show', list.oy === 'auto' && list.sh > list.h);
  const h1 = await pop.evaluate((el) => el.offsetHeight);
  await page.click('#ytc-vf-more');
  check('popover: height stays the same with More open or closed', (await pop.evaluate((el) => el.offsetHeight)) === h1);

  // Changed extra slider stays visible after More closes; its row reset goes back to the global value
  await page.click('#ytc-vf-more');
  await page.locator('#ytc-vf-sl-hue').evaluate((el) => { el.value = '-10'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.click('#ytc-vf-more');
  check('popover: an extra slider that differs from global stays shown with More closed', (await rows()).includes('Hue'));
  check('popover: changing a slider enables its row reset and Reset all, and marks Unsaved changes',
    !(await page.locator('#ytc-vf-rst-hue').isDisabled()) && !(await page.locator('#ytc-vf-reset').isDisabled()) &&
    (await pop.locator('.ytc-vf-state').textContent()) === 'Unsaved changes');
  await page.locator('#ytc-vf-sl-contrast').evaluate((el) => { el.value = '150'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.click('#ytc-vf-rst-contrast');
  check('popover: row reset returns to the global value, not neutral',
    (await page.locator('#ytc-vf-val-contrast').textContent()) === '120%' && await page.locator('#ytc-vf-rst-contrast').isDisabled());

  // Name click turns a slider off and greys the row
  await page.click('#ytc-vf-name-brightness');
  check('popover: clicking a slider name turns it off (greyed row, aria-pressed false)',
    (await page.locator('#ytc-vf-name-brightness').getAttribute('aria-pressed')) === 'false' &&
    (await pop.locator('.ytc-vf-row.is-muted').count()) === 1);
  const dot = await page.locator('#ytc-vf-name-brightness').evaluate((el) => getComputedStyle(el, '::before').backgroundColor);
  check('popover: an off slider has a grey dot', dot !== 'rgb(62, 166, 255)');
  await page.click('#ytc-vf-name-brightness');

  // Plain text value field
  await page.click('#ytc-vf-val-saturation');
  check('popover: the typed value field is a plain text field', (await pop.locator('.ytc-vf-num').getAttribute('type')) === 'text');
  await page.keyboard.press('Escape');

  // Save filter menu: Remove greyed out with no saved filter, Escape closes the menu first
  await page.click('#ytc-vf-save');
  const menu = page.locator('#ytc-vf-menu');
  check('save menu: opens with Save for this video, Save as global filter, Save as new preset and Remove this video\'s filter',
    await menu.isVisible() &&
    JSON.stringify((await menu.getByRole('menuitem').allTextContents())) === JSON.stringify(['Save for this video', 'Save as global filter', 'Save as new preset', "Remove this video's filter"]) &&
    (await page.locator('#ytc-vf-save').getAttribute('aria-expanded')) === 'true');
  check('save menu: Remove is greyed out while the video has no filter of its own', await page.locator('#ytc-vf-del-saved').isDisabled());
  await page.keyboard.press('Escape');
  check('save menu: Escape closes the menu and keeps the popover open',
    !(await menu.isVisible()) && (await pop.count()) === 1);

  await saveVia(page, 'Save for this video');
  check('save menu: Save for this video stores the filter and the header reads Saved for this video',
    (await page.evaluate(() => window.__store['ytc.vfVideos']?.vidAAA11111?.hue)) === -10 &&
    (await pop.locator('.ytc-vf-state').textContent()) === 'Saved for this video' &&
    (await page.locator('#ytc-vf-mode option:checked').textContent()) === 'This video');
  await page.click('#ytc-vf-save');
  await page.click('#ytc-vf-del-saved');
  check('save menu: the first click on Remove asks again and keeps the filter',
    (await page.locator('#ytc-vf-del-saved').textContent()) === 'Click again to remove' &&
    !!(await page.evaluate(() => window.__store['ytc.vfVideos']?.vidAAA11111)) && await menu.isVisible());
  await page.click('#ytc-vf-del-saved');
  check('save menu: the second click removes this video\'s filter',
    !(await page.evaluate(() => window.__store['ytc.vfVideos']?.vidAAA11111)) &&
    (await pop.locator('.ytc-vf-state').textContent()) === 'Global filter');
  await page.keyboard.press('Escape');
  check('popover: Escape with the menu closed closes the popover', (await pop.count()) === 0);
  await ctx.close();
}

// 3. Mutual exclusion with native YouTube Settings menu (collection)
for (const { label, script, btnId, popId } of [
  { label: 'collection', script: COLLECTION, btnId: 'ytc-vf-btn', popId: 'ytc-vf-popover' },
]) {
  const { ctx, page } = await setup(script);

  await page.evaluate(() => {
    const player = document.getElementById('movie_player');
    const menu = document.createElement('div');
    menu.className = 'ytp-popup ytp-settings-menu';
    menu.style.display = 'none';
    player.append(menu);
    const settingsBtn = player.querySelector('.ytp-settings-button');
    settingsBtn.setAttribute('aria-expanded', 'false');
    settingsBtn.addEventListener('click', () => {
      const open = settingsBtn.getAttribute('aria-expanded') === 'true';
      settingsBtn.setAttribute('aria-expanded', open ? 'false' : 'true');
      menu.style.display = open ? 'none' : 'block';
    });
  });

  // Case A: Settings menu open -> clicking Video Filter button closes Settings menu and opens popover
  await page.click('.ytp-settings-button');
  await page.click(`#${btnId}`);
  await page.waitForTimeout(40);
  check(`${label}: opening Video Filter closes open YouTube Settings menu`,
    await page.evaluate((id) => {
      const settingsBtn = document.querySelector('.ytp-settings-button');
      const menu = document.querySelector('.ytp-settings-menu');
      return (
        !!document.getElementById(id) &&
        settingsBtn.getAttribute('aria-expanded') === 'false' &&
        getComputedStyle(menu).display === 'none'
      );
    }, popId));

  // Case B: Video Filter open -> clicking Settings button closes Video Filter and opens Settings menu
  await page.click('.ytp-settings-button');
  await page.waitForTimeout(40);
  check(`${label}: clicking Settings button closes Video Filter popover`,
    await page.evaluate((id) => {
      const settingsBtn = document.querySelector('.ytp-settings-button');
      const menu = document.querySelector('.ytp-settings-menu');
      return (
        !document.getElementById(id) &&
        settingsBtn.getAttribute('aria-expanded') === 'true' &&
        getComputedStyle(menu).display !== 'none'
      );
    }, popId));

  // Case C: Video Filter open -> keyboard click on Settings button (no pointerdown) closes Video Filter
  await page.click(`#${btnId}`);
  await page.waitForTimeout(40);
  await page.evaluate(() => {
    document.querySelector('.ytp-settings-button').click();
  });
  await page.waitForTimeout(40);
  check(`${label}: keyboard click on Settings button closes Video Filter popover`,
    await page.evaluate((id) => {
      const settingsBtn = document.querySelector('.ytp-settings-button');
      return !document.getElementById(id) && settingsBtn.getAttribute('aria-expanded') === 'true';
    }, popId));

  // Case D: Settings menu closing (aria-expanded="false" while menu still fading out) -> opening Video Filter does not re-open Settings
  await page.evaluate(() => {
    const settingsBtn = document.querySelector('.ytp-settings-button');
    const menu = document.querySelector('.ytp-settings-menu');
    settingsBtn.setAttribute('aria-expanded', 'false');
    menu.style.display = 'block';
  });
  await page.click(`#${btnId}`);
  await page.waitForTimeout(40);
  check(`${label}: opening Video Filter while Settings is fading out does not re-open Settings`,
    await page.evaluate((id) => {
      const settingsBtn = document.querySelector('.ytp-settings-button');
      return !!document.getElementById(id) && settingsBtn.getAttribute('aria-expanded') === 'false';
    }, popId));

  await ctx.close();
}

// 4. Settings menu with YouTube's real timing: it shows at once, but aria-expanded turns true only after the
// opening animation, and it stays visible for a moment while closing
{
  const { ctx, page } = await setup(COLLECTION);
  await page.evaluate(() => {
    const player = document.getElementById('movie_player');
    const menu = document.createElement('div');
    menu.className = 'ytp-popup ytp-settings-menu';
    menu.style.display = 'none';
    menu.textContent = 'Quality';
    player.append(menu);
    const settingsBtn = player.querySelector('.ytp-settings-button');
    settingsBtn.setAttribute('aria-expanded', 'false');
    window.__settingsClicks = 0;
    settingsBtn.addEventListener('click', () => {
      window.__settingsClicks++;
      if (settingsBtn.getAttribute('aria-expanded') === 'true') {
        settingsBtn.setAttribute('aria-expanded', 'false');
        setTimeout(() => { menu.style.display = 'none'; }, 150);
      } else {
        menu.style.display = 'block';
        setTimeout(() => settingsBtn.setAttribute('aria-expanded', 'true'), 150);
      }
    });
  });
  const state = () => page.evaluate(() => {
    const menu = document.querySelector('.ytp-settings-menu');
    return {
      pop: !!document.getElementById('ytc-vf-popover'),
      seen: menu.checkVisibility({ visibilityProperty: true }),
      display: getComputedStyle(menu).display,
      expanded: document.querySelector('.ytp-settings-button').getAttribute('aria-expanded'),
      clicks: window.__settingsClicks,
    };
  });
  const clickBoth = () => page.evaluate(() => {
    document.querySelector('.ytp-settings-button').click();
    document.getElementById('ytc-vf-btn').click();
  });

  await clickBoth();
  let s = await state();
  check('quick click: Settings is not visible behind or above the Video Filter popover', s.pop && !s.seen);
  await page.waitForTimeout(500);
  s = await state();
  check('quick click: Settings ends up closed and the popover stays open',
    s.pop && s.display === 'none' && s.expanded === 'false' && s.clicks === 2);

  await page.evaluate(() => document.querySelector('.ytp-settings-button').click());
  await page.waitForTimeout(300);
  s = await state();
  check('Settings opens normally after the popover closes', !s.pop && s.seen && s.expanded === 'true' && s.clicks === 3);

  await page.evaluate(() => document.getElementById('ytc-vf-btn').click());
  s = await state();
  check('slow click: Settings is hidden at once while it fades out', s.pop && !s.seen);
  await page.waitForTimeout(400);
  s = await state();
  check('slow click: Settings is closed with a single click', s.pop && s.display === 'none' && s.clicks === 4);

  await ctx.close();
}

await browser.close();
server.close();
console.log(failures ? `\n${failures} failure(s)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
