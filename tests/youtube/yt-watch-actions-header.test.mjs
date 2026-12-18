import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const COLLECTION = readFileSync(scriptPath('youtube-custom-collection.user.js'), 'utf8');

const FIXTURE = `<!doctype html><html dark><head><title>Test Video - YouTube</title><style>[hidden]{display:none!important}</style></head><body>
  <ytd-masthead>
    <ytd-topbar-logo-renderer id="logo-wrap">
      <a id="logo" href="/">
        <div id="static-logo-wrap" hidden><ytd-logo id="static-logo">YouTube</ytd-logo></div>
        <ytd-yoodle-renderer id="yoodle"><picture><img alt="Yoodle" src="about:blank"></picture><ytd-logo hidden>YouTube</ytd-logo></ytd-yoodle-renderer>
      </a>
      <span id="country-code">ID</span>
    </ytd-topbar-logo-renderer>
    <div id="center">
      <div class="ytSearchboxComponentInputBox" style="border-radius:40px 0 0 40px">Search</div>
      <button type="button" class="ytSearchboxComponentSearchButton" aria-label="Search">Q</button>
      <div id="voice-search-button"><button type="button" aria-label="Search with your voice">Mic</button></div>
    </div>
    <div id="buttons">
      <yt-button-view-model id="create-wrap"><button type="button" aria-label="Create">+ Create</button></yt-button-view-model>
      <ytd-notification-topbar-button-renderer id="notif-wrap">
        <button type="button" aria-label="Notifications">Bell</button>
        <span class="yt-spec-icon-badge-shape__badge">9+</span>
      </ytd-notification-topbar-button-renderer>
    </div>
  </ytd-masthead>
  <ytd-watch-metadata>
    <div id="actions">
      <ytd-menu-renderer id="watch-menu" data-ytc-more-items='[{"label":"Watch ad-free","icon":"YOUTUBE_PREMIUM"},{"label":"Save","icon":"BOOKMARK"},{"label":"Thanks","icon":"THANKS"},{"label":"Report","icon":"FLAG"}]'>
        <div id="top-level-buttons-computed">
          <yt-button-view-model><button type="button" aria-label="Like">Like</button></yt-button-view-model>
          <yt-button-view-model><button type="button" aria-label="Share">Share</button></yt-button-view-model>
        </div>
        <yt-button-shape id="button-shape"><button type="button" id="native-more" aria-label="More actions">...</button></yt-button-shape>
      </ytd-menu-renderer>
    </div>
  </ytd-watch-metadata>
  <ytd-popup-container id="popup-host"></ytd-popup-container>
  <script>
    window.__popupClicks = [];
    document.getElementById('native-more').addEventListener('click', () => {
      const host = document.getElementById('popup-host');
      host.textContent = '';
      const dd = document.createElement('tp-yt-iron-dropdown');
      for (const label of ['Save', 'Thanks', 'Report']) {
        const item = document.createElement('ytd-menu-service-item-renderer');
        const inner = document.createElement('tp-yt-paper-item');
        const txt = document.createElement('yt-formatted-string');
        txt.textContent = label;
        inner.append(txt);
        inner.addEventListener('click', () => {
          window.__popupClicks.push(label);
          host.textContent = '';
        });
        item.append(inner);
        dd.append(item);
      }
      host.append(dd);
    });
  </script>
</body></html>`;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(FIXTURE);
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ headless: true });
let failures = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${extra ? ` (${extra})` : ''}`);
  if (!ok) failures++;
};

async function setup(store = {}) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(`no page error (${e.message})`, false));
  await page.addInitScript((initStore) => {
    window.__store = { ...initStore };
    window.__menu = [];
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = v; };
    window.GM_deleteValue = (k) => { delete window.__store[k]; };
    window.GM_listValues = () => Object.keys(window.__store);
    window.GM_registerMenuCommand = (name, cb) => { window.__menu.push({ name, cb }); return window.__menu.length; };
    window.GM_unregisterMenuCommand = () => {};
    window.GM_info = { script: { version: '8.15' } };
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
  }, store);
  await page.goto(`${base}/watch?v=vidACT12345`);
  await page.addScriptTag({ content: COLLECTION });
  await page.waitForTimeout(150);
  return { ctx, page };
}

try {
  // 1. Default off: native ... button visible, no expanded buttons
  const { ctx, page } = await setup();
  check('default off: native More button stays visible and no #ytc-watch-more-btns',
    await page.evaluate(() =>
      getComputedStyle(document.getElementById('button-shape')).display !== 'none' &&
      !document.getElementById('ytc-watch-more-btns')));

  // 2. Quiet Page popup filtering: Hide Thanks + Hide Report hides them inside ... popup
  await page.evaluate(() => {
    window.__store['ytc.quietActionThanks'] = true;
    window.__store['ytc.quietActionReport'] = true;
    document.dispatchEvent(new Event('ytc-change'));
  });
  await page.click('#native-more');
  await page.waitForTimeout(160);
  const popupHidden = await page.evaluate(() => {
    const items = [...document.querySelectorAll('#popup-host ytd-menu-service-item-renderer')];
    return items.map((el) => ({
      text: el.textContent.trim(),
      hidden: getComputedStyle(el).display === 'none',
    }));
  });
  check('quiet popup filter: Thanks and Report are hidden in ... popup while Save stays visible',
    popupHidden.length === 3 &&
    popupHidden.find((i) => i.text === 'Save')?.hidden === false &&
    popupHidden.find((i) => i.text === 'Thanks')?.hidden === true &&
    popupHidden.find((i) => i.text === 'Report')?.hidden === true, JSON.stringify(popupHidden));

  // 3. Quiet Page Hide More (...) hides the ... button when expand is off
  await page.evaluate(() => {
    window.__store['ytc.quietActionMore'] = true;
    document.dispatchEvent(new Event('ytc-change'));
  });
  await page.waitForTimeout(60);
  check('quietActionMore: hides native ... button when expand is off',
    await page.evaluate(() => getComputedStyle(document.getElementById('button-shape')).display === 'none'));

  // 4. Enable Expand More (...) menu: expands buttons inline, hides ..., respects Quiet Page hides, proxies click
  await page.evaluate(() => {
    window.__store['ytc.quietActionMore'] = false;
    window.__store['ytc.quietActionThanks'] = true;
    window.__store['ytc.quietActionReport'] = false;
    window.__store['ytc.watchExpandActions'] = true;
    window.__store['ytc.watchExpandActionsStyle'] = 'label';
    document.dispatchEvent(new Event('ytc-change'));
  });
  await page.waitForTimeout(100);
  const expanded = await page.evaluate(() => {
    const btns = [...document.querySelectorAll('#ytc-watch-more-btns .ytc-watch-more-btn')];
    return {
      moreHidden: getComputedStyle(document.getElementById('button-shape')).display === 'none',
      btns: btns.map((b) => ({
        label: b.getAttribute('aria-label'),
        hidden: getComputedStyle(b).display === 'none',
        labelHidden: getComputedStyle(b.querySelector('.ytc-watch-more-label')).display === 'none',
      })),
    };
  });
  check('expand More (Icon + text): hides ... button, skips Watch ad-free promo, shows Save & Report with labels, keeps Thanks hidden',
    expanded.moreHidden &&
    !expanded.btns.some((b) => /ad-?free/i.test(b.label || '')) &&
    expanded.btns.find((b) => b.label === 'Save')?.hidden === false &&
    expanded.btns.find((b) => b.label === 'Save')?.labelHidden === false &&
    expanded.btns.find((b) => b.label === 'Thanks')?.hidden === true &&
    expanded.btns.find((b) => b.label === 'Report')?.hidden === false, JSON.stringify(expanded));

  // Clicking expanded Save proxies to native popup Save item
  await page.click('#ytc-watch-more-btns button[aria-label="Save"]');
  await page.waitForTimeout(100);
  check('expand More click: proxies Save button click to native menu item',
    await page.evaluate(() => window.__popupClicks.includes('Save') && !document.documentElement.classList.contains('ytc-more-proxy')));

  // 5. Switch to Icon only style
  await page.evaluate(() => {
    window.__store['ytc.watchExpandActionsStyle'] = 'icon';
    document.dispatchEvent(new Event('ytc-change'));
  });
  await page.waitForTimeout(60);
  check('expand More (Icon only): hides text label and renders 36px circular button',
    await page.evaluate(() => {
      const btn = document.querySelector('#ytc-watch-more-btns button[aria-label="Save"]');
      return getComputedStyle(btn.querySelector('.ytc-watch-more-label')).display === 'none' &&
        getComputedStyle(btn).width === '36px';
    }));

  // 6. Quiet Page > Watch Page auto-disables Hide More (...) button while Expand More is on
  await page.evaluate(() => window.__menu[0].cb());
  await page.waitForTimeout(60);
  await page.locator('#ytc-panel').getByRole('button', { name: /Quiet Page/ }).click();
  await page.waitForTimeout(60);
  await page.locator('#ytc-panel').getByRole('button', { name: /Watch Page/ }).click();
  await page.waitForTimeout(60);
  check('quietActionMore: automatically disabled in place while Expand More is active',
    await page.locator('#ytc-panel').getByRole('button', { name: /Hide More \(\.\.\.\) button/ }).isDisabled());

  // 7. Quiet Page > Header: all 6 toggles work and Hide notification badge disables when Hide notifications is on
  await page.keyboard.press('Escape');
  await page.waitForTimeout(40);
  await page.locator('#ytc-panel').getByRole('button', { name: /Header/ }).click();
  await page.waitForTimeout(60);
  await page.locator('#ytc-panel').getByRole('button', { name: /Hide country code/ }).click();
  await page.locator('#ytc-panel').getByRole('button', { name: /Hide search button/ }).click();
  await page.locator('#ytc-panel').getByRole('button', { name: /Hide voice search/ }).click();
  await page.locator('#ytc-panel').getByRole('button', { name: /Hide Create button/ }).click();
  await page.locator('#ytc-panel').getByRole('button', { name: /Hide notification badge/ }).click();
  await page.waitForTimeout(60);
  const headerState = await page.evaluate(() => ({
    country: getComputedStyle(document.getElementById('country-code')).display,
    searchBtn: getComputedStyle(document.querySelector('.ytSearchboxComponentSearchButton')).display,
    searchBoxRadius: getComputedStyle(document.querySelector('.ytSearchboxComponentInputBox')).borderRadius,
    voice: getComputedStyle(document.getElementById('voice-search-button')).display,
    create: getComputedStyle(document.getElementById('create-wrap')).display,
    notif: getComputedStyle(document.getElementById('notif-wrap')).display,
    badge: getComputedStyle(document.querySelector('.yt-spec-icon-badge-shape__badge')).display,
  }));
  check('quiet header: hides country, search button (rounds box), voice, Create, and badge while keeping bell',
    headerState.country === 'none' &&
    headerState.searchBtn === 'none' &&
    headerState.searchBoxRadius === '40px' &&
    headerState.voice === 'none' &&
    headerState.create === 'none' &&
    headerState.notif !== 'none' &&
    headerState.badge === 'none', JSON.stringify(headerState));

  await page.locator('#ytc-panel').getByRole('button', { name: /Hide notifications/ }).click();
  await page.waitForTimeout(60);
  check('quiet header: Hide notifications hides bell and disables Hide notification badge in place',
    (await page.evaluate(() => getComputedStyle(document.getElementById('notif-wrap')).display === 'none')) &&
    (await page.locator('#ytc-panel').getByRole('button', { name: /Hide notification badge/ }).isDisabled()));

  // 7b. Quiet Page > Header > YouTube logo: Show default, Show static, Hidden
  check('quiet header logo: defaults to Show default with Yoodle visible and static wrapper hidden',
    (await page.getByLabel('YouTube logo').inputValue()) === 'default' &&
    (await page.evaluate(() =>
      getComputedStyle(document.getElementById('yoodle')).display !== 'none' &&
      getComputedStyle(document.getElementById('static-logo-wrap')).display === 'none')));

  await page.getByLabel('YouTube logo').selectOption('static');
  await page.waitForTimeout(60);
  check('quiet header logo (Show static): hides Yoodle, forces static logo visible, keeps country toggle enabled',
    (await page.evaluate(() =>
      getComputedStyle(document.getElementById('yoodle')).display === 'none' &&
      getComputedStyle(document.getElementById('static-logo-wrap')).display !== 'none' &&
      getComputedStyle(document.getElementById('static-logo')).display !== 'none')) &&
    !(await page.locator('#ytc-panel').getByRole('button', { name: /Hide country code/ }).isDisabled()));

  await page.getByLabel('YouTube logo').selectOption('hidden');
  await page.waitForTimeout(60);
  check('quiet header logo (Hidden): hides logo + country code and disables Hide country code in place',
    (await page.evaluate(() => getComputedStyle(document.getElementById('logo-wrap')).display === 'none')) &&
    (await page.locator('#ytc-panel').getByRole('button', { name: /Hide country code/ }).isDisabled()));

  await page.getByLabel('YouTube logo').selectOption('default');
  await page.waitForTimeout(60);
  check('quiet header logo (back to Show default): restores Yoodle and re-enables Hide country code',
    (await page.evaluate(() =>
      getComputedStyle(document.getElementById('logo-wrap')).display !== 'none' &&
      getComputedStyle(document.getElementById('yoodle')).display !== 'none')) &&
    !(await page.locator('#ytc-panel').getByRole('button', { name: /Hide country code/ }).isDisabled()));

  // 8. Disabling Expand More cleans up #ytc-watch-more-btns and restores native ... button
  await page.evaluate(() => {
    window.__store['ytc.watchExpandActions'] = false;
    document.dispatchEvent(new Event('ytc-change'));
  });
  await page.waitForTimeout(60);
  check('disable Expand More: removes #ytc-watch-more-btns and restores native ... button',
    await page.evaluate(() =>
      !document.getElementById('ytc-watch-more-btns') &&
      getComputedStyle(document.getElementById('button-shape')).display !== 'none'));

  // 9. Modern Watch action bar (ytSpecButtonShapeNextSizeM + icon-only Save to playlist): skips duplicate Save and uses 40px buttons
  await page.evaluate(() => {
    const flex = document.createElement('div');
    flex.id = 'flexible-item-buttons';
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'ytSpecButtonShapeNextHost ytSpecButtonShapeNextSizeM ytSpecButtonShapeNextIconButton';
    saveBtn.setAttribute('aria-label', 'Save to playlist');
    flex.append(saveBtn);
    document.getElementById('watch-menu').insertBefore(flex, document.getElementById('button-shape'));
    window.__store['ytc.quietActionThanks'] = false;
    window.__store['ytc.watchExpandActions'] = true;
    window.__store['ytc.watchExpandActionsStyle'] = 'label';
    document.dispatchEvent(new Event('ytc-change'));
  });
  await page.waitForTimeout(80);
  check('modern action bar: inline Save to playlist suppresses duplicate Save and matches 40px pill height',
    await page.evaluate(() => {
      const btns = [...document.querySelectorAll('#ytc-watch-more-btns .ytc-watch-more-btn')];
      const labels = btns.map((b) => b.getAttribute('aria-label'));
      const report = btns.find((b) => b.getAttribute('aria-label') === 'Report');
      return !labels.includes('Save') && labels.includes('Report') && getComputedStyle(report).height === '40px';
    }));

  await page.evaluate(() => {
    window.__store['ytc.watchExpandActionsStyle'] = 'icon';
    document.dispatchEvent(new Event('ytc-change'));
  });
  await page.waitForTimeout(60);
  check('modern action bar (Icon only): renders 40px circular button',
    await page.evaluate(() => {
      const report = document.querySelector('#ytc-watch-more-btns button[aria-label="Report"]');
      return getComputedStyle(report).width === '40px' && getComputedStyle(report).height === '40px';
    }));

  await ctx.close();
} finally {
  await browser.close();
  server.close();
}

if (failures) {
  console.error(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log('\nall checks passed');
