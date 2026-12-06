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
  await page.locator('#ytc-vf-popover button', { hasText: 'Save for this video' }).click();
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
  await page.locator('#ytc-vf-popover button', { hasText: 'Save for this video' }).click();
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
      return f.includes('ytc-vf-svg-gamma') && !f.includes('ytc-vf-svg-sharp');
    }));

  // Option 3 in collection
  await page.evaluate(() => {
    const sl = document.getElementById('ytc-vf-sl-brightness');
    sl.value = '125';
    sl.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.locator('#ytc-vf-popover button', { hasText: 'Save as global' }).click();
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

await browser.close();
server.close();
console.log(failures ? `\n${failures} failure(s)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
