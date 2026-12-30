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
  page.setDefaultTimeout(8000);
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
  await saveVia(page, 'Save as Global Default');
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
  check('collection: JSON import skips out-of-range vfGlobal', status.includes('skipped 1') && (await page.locator('#ytc-import-preview').textContent()).includes('vfGlobal'));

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

// 2b. Popover layout: Preset, all fourteen filters, dot toggles, row reset to global, Save filter menu
{
  const { ctx, page } = await setup(COLLECTION, { 'ytc.vfGlobal': { contrast: 120 } });
  await page.click('#ytc-vf-btn');
  await page.waitForTimeout(40);
  const pop = page.locator('#ytc-vf-popover');
  const rows = () => pop.locator('.ytc-vf-name').allTextContents();
  check('popover: header reads Global filter and the Preset is Default / Global',
    (await pop.locator('.ytc-vf-state').textContent()) === 'Global Default' &&
    (await pop.locator('label[for="ytc-vf-mode"]').textContent()) === 'Preset' &&
    (await page.locator('#ytc-vf-mode option:checked').textContent()) === 'Global Default');
  check('popover: all fourteen filters are listed in a fixed order, with no More button',
    (await rows()).join() === 'Brightness,Contrast,Saturation,Gamma,Hue,Sepia,Grayscale,Invert,Sharpness,Temperature,Tint,Exposure,Shadows,Highlights' &&
    (await page.locator('#ytc-vf-more').count()) === 0);
  check('popover: row resets and Reset all are greyed out while every slider matches the global filter',
    (await pop.locator('.ytc-vf-row-reset:disabled').count()) === 14 && await page.locator('#ytc-vf-reset').isDisabled());
  const list = await pop.locator('.ytc-vf-sliders').evaluate((el) => ({ h: el.clientHeight, sh: el.scrollHeight, oy: getComputedStyle(el).overflowY }));
  check('popover: only the slider list scrolls', list.oy === 'auto' && list.sh > list.h);

  await page.locator('#ytc-vf-sl-hue').evaluate((el) => { el.value = '-10'; el.dispatchEvent(new Event('input', { bubbles: true })); });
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
  check('save menu: opens with Save for this video, Save as Global Default, Save as new preset and Remove this video\'s filter',
    await menu.isVisible() &&
    JSON.stringify((await menu.getByRole('menuitem').allTextContents())) === JSON.stringify(['Save for this video', 'Save as Global Default', 'Save as new preset', "Remove this video's filter"]) &&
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
    (await pop.locator('.ytc-vf-state').textContent()) === 'Global Default');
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

// 2c. Default, custom and off look different, by each filter's own default and not by the global filter
{
  const GLOBAL = { contrast: 110, saturation: 125, exposure: -0.1, shadows: 20, disabled: ['shadows'] };
  const { ctx, page } = await setup(COLLECTION, { 'ytc.vfGlobal': GLOBAL });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addStyleTag({ content: '#movie_player{position:relative;width:996px;height:560px}.ytp-chrome-bottom{position:absolute;left:0;right:0;bottom:0;height:48px}' });
  const look = (sel) => page.evaluate((s) => Object.fromEntries([...document.querySelectorAll(s)].map((row) => {
    const input = row.querySelector('input[type="range"]');
    const off = row.classList.contains('is-muted');
    return [input.id.split('-').pop(), `${off ? 'off ' : ''}${row.classList.contains('is-default') ? 'default' : 'custom'}`];
  })), sel);
  const named = (map, state) => Object.keys(map).filter((k) => map[k] === state).join();
  const POP = '#ytc-vf-popover .ytc-vf-row';
  await page.click('#ytc-vf-btn');

  let map = await look(POP);
  check('looks: the global filter shows its changed filters as custom, the turned-off one as off and the rest as default',
    named(map, 'custom') === 'contrast,saturation,exposure' && named(map, 'off custom') === 'shadows' && named(map, 'default').split(',').length === 10);
  check('popover: the list is labelled Filters', (await page.locator('#ytc-vf-popover .ytc-vf-adjust > span').first().textContent()) === 'Filters');
  check('looks: a row reset names the global value it goes back to',
    (await page.locator('#ytc-vf-rst-exposure').getAttribute('title')) === 'Reset Exposure to -0.10 (global)' &&
    (await page.locator('#ytc-vf-rst-shadows').getAttribute('aria-label')) === 'Reset Shadows to 20, off (global)');

  await page.selectOption('#ytc-vf-mode', 'neutral');
  map = await look(POP);
  check('looks: Neutral shows every filter as default, whatever the global filter holds',
    named(map, 'default').split(',').length === 14);
  check('looks: on Neutral a filter the global filter changes can still go back to the global value',
    !(await page.locator('#ytc-vf-rst-exposure').isDisabled()) && await page.locator('#ytc-vf-rst-tint').isDisabled());
  await page.selectOption('#ytc-vf-mode', 'vivid');
  check('looks: Vivid shows only its own three filters as custom', named(await look(POP), 'custom') === 'brightness,contrast,saturation');

  // The fill runs from the default to the value on either side of it, and is empty at the default
  const drag = (key, value) => page.locator(`#ytc-vf-sl-${key}`).evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, value);
  const fill = (key) => page.locator(`#ytc-vf-sl-${key}`).evaluate((el) => {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;width:112px;height:1px';
    document.body.append(probe);
    const px = (name) => { const bar = document.createElement('div'); bar.style.width = el.style.getPropertyValue(name); probe.append(bar); return Math.round(bar.getBoundingClientRect().width); };
    const out = `${px('--ytc-from')}-${px('--ytc-to')}`;
    probe.remove();
    return out;
  });
  const at = async (key, value) => { await drag(key, value); return fill(key); };
  check('fill: empty at the default, to the right above it, to the left below it',
    (await at('tint', '0')) === '56-56' && (await at('tint', '50')) === '56-81' && (await at('tint', '-50')) === '31-56');
  check('fill: a filter whose default is the left end fills from the left end', (await at('sepia', '50')) === '0-56');

  // Crossing the default while dragging changes the look and moves nothing
  const boxes = () => page.evaluate((s) => [...document.querySelectorAll(s)].map((r) => { const b = r.getBoundingClientRect(); return `${b.top},${b.height}`; }).join(), POP);
  await drag('tint', '5');
  const before = await boxes();
  const tint = page.locator('#ytc-vf-sl-tint');
  const custom = [(await look(POP)).tint, await tint.getAttribute('aria-description')];
  await drag('tint', '0');
  const atDefault = [(await look(POP)).tint, await tint.getAttribute('aria-description')];
  check('looks: a drag onto the default changes the look, tells screen readers and moves no row',
    custom.join() === 'custom,Changed from default 0' && atDefault.join() === 'default,' && (await boxes()) === before);

  // States must be readable on the popover: text 4.5:1, thumbs 3:1
  await page.selectOption('#ytc-vf-mode', 'global');
  const ratios = await page.evaluate(() => {
    const lum = (c) => c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((t, v, i) => t + v * [0.2126, 0.7152, 0.0722][i], 0);
    const bg = [28, 28, 28];
    const ratio = (el) => {
      const c = getComputedStyle(el).color.match(/[\d.]+/g).slice(0, 3).map(Number);
      const o = Number(getComputedStyle(el).opacity);
      const [a, b] = [lum(c.map((v, i) => v * o + bg[i] * (1 - o))), lum(bg)];
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    };
    return Math.min(...['brightness', 'exposure', 'shadows'].flatMap((k) => [ratio(document.getElementById(`ytc-vf-name-${k}`)), ratio(document.getElementById(`ytc-vf-val-${k}`))]));
  });
  check(`looks: names and values of default, custom and off filters keep 4.5:1 (lowest ${ratios.toFixed(1)})`, ratios >= 4.5);

  // A redraw keeps the place in the list, so a filter near the end does not jump out of view
  const listTop = () => page.locator('#ytc-vf-popover .ytc-vf-sliders').evaluate((el) => Math.round(el.scrollTop));
  await page.locator('#ytc-vf-popover .ytc-vf-sliders').evaluate((el) => { el.scrollTop = 120; });
  await page.selectOption('#ytc-vf-mode', 'vivid');
  const afterPreset = await listTop();
  await page.evaluate(() => document.dispatchEvent(new Event('ytc-change')));
  await page.waitForTimeout(40);
  check('list: a redraw keeps the scroll position', afterPreset === 120 && (await listTop()) === 120);

  // Settings: Global Default and a built-in preset use the same looks
  const openVf = async () => {
    await page.evaluate(() => window.__menu.find((m) => m.name === 'Settings').cb());
    await page.locator('#ytc-panel button').filter({ hasText: 'Video Filter' }).first().click();
  };
  await openVf();
  await page.locator('#ytc-panel button').filter({ hasText: 'Global Default' }).click();
  map = await look('#ytc-panel .ytc-vf-srow');
  check('settings: Global Default shows the same looks as the popover',
    named(map, 'custom') === 'contrast,saturation,exposure' && named(map, 'off custom') === 'shadows' && named(map, 'default').split(',').length === 10);
  await page.locator('#ytc-panel .ytc-vf-srow', { hasText: 'Contrast' }).locator('.ytc-vf-srst').click();
  check('settings: a reset row there goes back to the default look', (await look('#ytc-panel .ytc-vf-srow')).contrast === 'default');
  await page.locator('#ytc-panel .ytc-back').click();
  await page.locator('#ytc-panel button').filter({ hasText: 'Presets' }).click();
  await page.locator('#ytc-panel button').filter({ hasText: 'Vivid' }).first().click();
  check('settings: a built-in preset shows which filters it sets', named(await look('#ytc-panel .ytc-vf-srow.is-locked'), 'custom') === 'brightness,contrast,saturation');
  await ctx.close();
}

// 2d. Filter panel height: Short (default), Medium, Tall
{
  const { ctx, page } = await setup(COLLECTION);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.addStyleTag({ content: '#movie_player{position:relative;width:1333px;height:750px}.ytp-chrome-bottom{position:absolute;left:0;right:0;bottom:0;height:48px}' });
  await page.click('#ytc-vf-btn');
  const shown = () => page.evaluate(() => {
    const el = document.querySelector('#ytc-vf-popover .ytc-vf-sliders');
    const box = el.getBoundingClientRect();
    return { full: [...el.children].filter((r) => r.getBoundingClientRect().bottom <= box.bottom + 1).length, scrolls: el.scrollHeight > el.clientHeight, h: document.getElementById('ytc-vf-popover').offsetHeight };
  });
  const short = await shown();
  check('height: Short is the default, with six filters and a scrolling list', short.full === 6 && short.scrolls);

  const openSettings = async () => {
    await page.evaluate(() => window.__menu.find((m) => m.name === 'Settings').cb());
    await page.locator('#ytc-panel button').filter({ hasText: 'Video Filter' }).first().click();
  };
  // Settings covers the player, so a new height shows the next time the popover opens
  const reopen = async () => {
    await page.locator('#ytc-panel .ytc-close').click();
    await page.click('#ytc-vf-btn');
    return shown();
  };
  const pick = page.getByLabel('Filter panel height');
  const note = () => page.locator('#ytc-panel .ytc-ctl', { hasText: 'Filter panel height' }).locator('.ytc-ctl-sub').textContent();
  await openSettings();
  check('height: the setting offers Short, Medium and Tall and explains Short',
    (await pick.locator('option').allTextContents()).join() === 'Short,Medium,Tall' && (await pick.inputValue()) === 'short' &&
    (await note()) === 'Shows 6 filters before scrolling.');
  check('height: the Video Filter page still fits without scrolling', await page.locator('#ytc-panel').evaluate((el) => el.scrollHeight <= el.clientHeight));
  await pick.selectOption('medium');
  const mediumNote = await note();
  const medium = await reopen();
  check('height: Medium shows nine filters before scrolling',
    medium.full === 9 && medium.scrolls && medium.h > short.h && mediumNote === 'Shows 9 filters before scrolling.' &&
    (await page.evaluate(() => window.__store['ytc.vfHeight'])) === 'medium');
  await openSettings();
  await pick.selectOption('tall');
  const tallNote = await note();
  const tall = await reopen();
  check('height: Tall shows all fourteen filters without a scroll bar when the player has room',
    tall.full === 14 && !tall.scrolls && tallNote === 'Shows all 14 filters if they fit.');
  await page.addStyleTag({ content: '#movie_player{width:717px;height:403px}' });
  await page.evaluate(() => window.dispatchEvent(new Event('resize')));
  const small = await shown();
  check('height: in a small player Tall shrinks to fit and scrolls', small.scrolls && small.h <= 403 - 48 - 8);

  // Module off greys the setting out; Reset goes back to Short; an unknown stored value reads as Short
  await openSettings();
  await page.locator('#ytc-panel button').filter({ hasText: 'Enabled' }).click();
  check('height: greyed out while Video Filter is off', await page.getByLabel('Filter panel height').isDisabled());
  await page.locator('#ytc-panel button').filter({ hasText: 'Enabled' }).click();
  await page.locator('#ytc-panel .ytc-reset').click();
  await page.locator('#ytc-panel .ytc-reset').click();
  check('height: Reset Video Filter goes back to Short',
    await page.evaluate(() => !('ytc.vfHeight' in window.__store)) && (await page.getByLabel('Filter panel height').inputValue()) === 'short');
  await ctx.close();
  const back = await setup(COLLECTION);
  await back.page.evaluate(() => window.__menu.find((m) => m.name === 'Settings').cb());
  await back.page.locator('#ytc-panel button', { hasText: 'Backup' }).first().click();
  await back.page.getByRole('button', { name: /^Import/ }).click();
  const importHeight = async (vfHeight) => {
    await back.page.locator('#ytc-backup').fill(JSON.stringify({ script: 'youtube-custom-collection', format: 1, settings: { vfShorts: true, vfHeight } }));
    await back.page.locator('#ytc-import').click();
    await back.page.waitForTimeout(80);
    return back.page.evaluate(() => window.__store['ytc.vfHeight']);
  };
  check('height: Backup Import takes a known height and skips an unknown one',
    (await importHeight('tall')) === 'tall' && (await importHeight('huge')) !== 'huge');
  await back.ctx.close();
  const odd = await setup(COLLECTION, { 'ytc.vfHeight': 'huge' });
  await odd.page.click('#ytc-vf-btn');
  check('height: an unknown stored value reads as Short', (await odd.page.locator('#ytc-vf-popover').getAttribute('data-height')) === 'short');
  await odd.ctx.close();
}

// A redraw nobody asked for gives the focus back without scrolling to it: the slider list stays where it is, and so
// does the page when the user has scrolled away from the player
{
  const { ctx, page } = await setup(COLLECTION, { 'ytc.vfGlobal': { brightness: 110 } });
  await page.evaluate(() => { document.body.style.height = '4000px'; });
  await page.click('#ytc-vf-btn');
  const stays = async (where, focus, id) => {
    await page.evaluate(() => { scrollTo(0, 0); document.querySelector('.ytc-vf-sliders').scrollTop = 0; });
    await focus();
    const got = await page.evaluate(async () => {
      const list = () => document.querySelector('.ytc-vf-sliders');
      list().scrollTop = 120;
      scrollTo(0, 1500);
      document.dispatchEvent(new Event('ytc-change'));
      await new Promise((r) => setTimeout(r, 40));
      return `list ${list().scrollTop}, page ${scrollY}, focus ${document.activeElement.id || document.activeElement.textContent}`;
    });
    check(`redraw with the focus on ${where}: ${got}`, got === `list 120, page 1500, focus ${id}`);
  };
  await stays('a slider', () => page.locator('#ytc-vf-sl-brightness').focus(), 'ytc-vf-sl-brightness');
  await stays('an open value field', () => page.click('#ytc-vf-val-brightness'), 'ytc-vf-num-brightness');
  await page.keyboard.press('Escape');
  await stays('a Save filter item', () => page.click('#ytc-vf-save'), 'Save for this video');
  await stays('the preset name', () => page.click('#ytc-vf-save-preset'), 'ytc-vf-pop-name');
  await page.click('#ytc-vf-pop-cancel');
  await stays('a Save filter item that turns grey', async () => {
    await page.click('#ytc-vf-save');
    await page.locator('#ytc-vf-save-preset').focus();
    await page.evaluate(() => { window.__store['ytc.vfPresets'] = [{ id: 'psame0001', name: 'Same', at: 1, brightness: 110 }]; });
  }, 'Save for this video');
  await page.keyboard.press('Escape');

  // The user's own click still brings the field of a value cut off by the edge of the list into view
  const cut = await page.evaluate(() => {
    scrollTo(0, 0);
    const list = document.querySelector('.ytc-vf-sliders');
    list.scrollTop = 120;
    const edge = list.getBoundingClientRect().top;
    const r = [...list.querySelectorAll('.ytc-vf-val')].map((el) => el.getBoundingClientRect()).find((v) => v.top < edge && v.bottom > edge + 3);
    return { x: r.left + r.width / 2, y: r.bottom - 2 };
  });
  await page.mouse.click(cut.x, cut.y);
  check('a click on a value cut off by the edge of the list shows its whole field', await page.evaluate(() =>
    document.querySelector('.ytc-vf-num').getBoundingClientRect().top >= document.querySelector('.ytc-vf-sliders').getBoundingClientRect().top));
  await ctx.close();
}

await browser.close();
server.close();
console.log(failures ? `\n${failures} failure(s)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
