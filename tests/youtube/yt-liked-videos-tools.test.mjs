import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const COLLECTION = readFileSync(scriptPath('youtube-custom-collection.user.js'), 'utf8');

function likedFixtureHtml({ listTotal = 4028, hiddenBanner = false } = {}) {
  return `<!doctype html><html dark><body>
  <ytd-browse page-subtype="playlist">
    <ytd-playlist-header-renderer>
      <div class="metadata-wrapper">
        <div class="metadata-stats">${listTotal} videos</div>
        <div class="metadata-action-bar" id="ll-header-bar"></div>
      </div>
    </ytd-playlist-header-renderer>
    ${hiddenBanner ? '<div id="alerts"><ytd-alert-with-button-renderer>Unavailable videos are hidden</ytd-alert-with-button-renderer></div>' : ''}
    <ytd-item-section-renderer>
      <div id="contents">
        <yt-lockup-view-model id="ll-row-1">
          <a href="/watch?v=LIKED000001&amp;list=LL">
            <badge-shape><div class="badge-shape-wiz__text">4:19</div></badge-shape>
            <yt-thumbnail-overlay-progress-bar-view-model>
              <div class="ytThumbnailOverlayProgressBarHostWatchedProgressBarSegment" style="width: 92%"></div>
            </yt-thumbnail-overlay-progress-bar-view-model>
          </a>
          <h3><a class="yt-lockup-metadata-view-model__title" href="/watch?v=LIKED000001&amp;list=LL">Union MAD Hero</a></h3>
          <yt-content-metadata-view-model><a href="/@hero">Hero Channel</a></yt-content-metadata-view-model>
          <ytd-menu-renderer><button type="button" aria-label="Action menu">...</button></ytd-menu-renderer>
        </yt-lockup-view-model>
        <yt-lockup-view-model id="ll-row-2">
          <a href="/watch?v=LIKED000002&amp;list=LL">
            <badge-shape><div class="badge-shape-wiz__text">25:38</div></badge-shape>
            <yt-thumbnail-overlay-progress-bar-view-model>
              <div class="ytThumbnailOverlayProgressBarHostWatchedProgressBarSegment" style="width: 15%"></div>
            </yt-thumbnail-overlay-progress-bar-view-model>
          </a>
          <h3><a class="yt-lockup-metadata-view-model__title" href="/watch?v=LIKED000002&amp;list=LL">Manifold Garden Guide</a></h3>
          <yt-content-metadata-view-model><a href="/@guide">Guide Channel</a></yt-content-metadata-view-model>
          <ytd-menu-renderer><button type="button" aria-label="Action menu">...</button></ytd-menu-renderer>
        </yt-lockup-view-model>
        <ytm-shorts-lockup-view-model id="ll-row-3">
          <a href="/shorts/SHORT000003">Short Clip</a>
          <h3><a href="/shorts/SHORT000003">Quick Short Clip</a></h3>
          <ytd-channel-name><a href="/@shorty">Shorty</a></ytd-channel-name>
          <ytd-menu-renderer><button type="button" aria-label="Action menu">...</button></ytd-menu-renderer>
        </ytm-shorts-lockup-view-model>
        <ytd-playlist-video-renderer id="ll-row-4">
          <a id="thumbnail" href="/watch?v=DEL00000004&amp;list=LL"></a>
          <a id="video-title" href="/watch?v=DEL00000004&amp;list=LL">[Deleted video]</a>
          <ytd-menu-renderer><button type="button" aria-label="Action menu">...</button></ytd-menu-renderer>
        </ytd-playlist-video-renderer>
      </div>
    </ytd-item-section-renderer>
  </ytd-browse>
</body></html>`;
}

let htmlPayload = likedFixtureHtml();
let unlikeCalls = [];
let copyCalls = [];
let failUnlikeApi = false;

const server = http.createServer(async (req, res) => {
  if (req.url.startsWith('/youtubei/v1/like/removelike')) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    unlikeCalls.push({ headers: req.headers, body: JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') });
    if (failUnlikeApi) {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 500 } }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'STATUS_SUCCEEDED' }));
    return;
  }
  if (req.url.startsWith('/youtubei/v1/browse/edit_playlist')) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    copyCalls.push({ headers: req.headers, body: JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'STATUS_SUCCEEDED' }));
    return;
  }
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(htmlPayload);
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ headless: true });
let failures = 0;
const check = (name, ok) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}`);
  if (!ok) failures++;
};

async function openTab(scriptSource, urlPath, { store = {} } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 700 } });
  const tab = await ctx.newPage();
  tab.on('pageerror', (e) => check(`no page error (${e.message})`, false));
  await tab.addInitScript(({ initialStore }) => {
    window.__store = { ...initialStore };
    window.__menu = [];
    window.__clips = [];
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = v; };
    window.GM_deleteValue = (k) => { delete window.__store[k]; };
    window.GM_registerMenuCommand = (name, cb) => { window.__menu.push({ name, cb }); return window.__menu.length; };
    window.GM_unregisterMenuCommand = () => {};
    window.GM_info = { script: { version: '4.6' } };
    window.GM_setClipboard = (text) => { window.__clips.push(text); };
    window.GM_xmlhttpRequest = ({ url, onload }) => {
      if (url.includes('DEL00000004')) {
        onload({ status: 200, responseText: JSON.stringify({ keys: [{ rawdata: { title: 'Recovered Liked Video' } }] }) });
      } else {
        onload({ status: 404, responseText: '' });
      }
    };
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
    document.cookie = 'SAPISID=test_sapisid_ll; path=/';
    window.ytcfg = {
      get: (k) => ({
        INNERTUBE_API_KEY: 'TEST_KEY',
        INNERTUBE_CONTEXT: { client: { clientName: 'WEB', clientVersion: '2.20260101' } },
        INNERTUBE_CLIENT_NAME: '1',
        INNERTUBE_CLIENT_VERSION: '2.20260101',
        SESSION_INDEX: '0',
      })[k],
    };
  }, { initialStore: store });

  await tab.goto(`${base}${urlPath}`);
  await tab.addScriptTag({ content: scriptSource });
  await tab.waitForTimeout(250);
  return { ctx, tab };
}

for (const [name, script, ids] of [
  ['collection', COLLECTION, {
    btn: '#ytc-lt-open-btn',
    dur: '#ytc-lt-duration-badge',
    filter: '#ytc-lt-filter-bar',
    dialog: '#ytc-lt-dialog',
    toast: '#ytc-lt-toast',
    hiddenAttr: 'data-ytc-lt-hidden',
    clearMode: '#ytc-lt-clear-mode',
    kwInput: '#ytc-lt-kw-input',
    kwTarget: '#ytc-lt-kw-target',
    showFilter: '#ytc-lt-show-filter',
    showDur: '#ytc-lt-show-dur',
    warn: '.ytc-bk-warn',
  }],
]) {
  htmlPayload = likedFixtureHtml({ listTotal: 4028, hiddenBanner: true });
  unlikeCalls = [];
  copyCalls = [];
  failUnlikeApi = false;

  const { ctx, tab } = await openTab(script, '/playlist?list=LL');

  // 1. Header button, duration badge & filter bar mount on modern LL DOM
  const durText = await tab.locator(ids.dur).textContent();
  check(`${name}: mounts Liked Videos Tools button on /playlist?list=LL`, (await tab.locator(ids.btn).count()) === 1);
  check(`${name}: Liked Videos Tools button has a line heart, like the other Tools icons`,
    (await tab.locator(`${ids.btn} svg path`).getAttribute('d')).startsWith('M12 20s') &&
    (await tab.evaluate((sel) => getComputedStyle(document.querySelector(`${sel} svg`)).fill, ids.btn)) === 'none');
  check(`${name}: duration reads badge-shape times (29m 57s) and loaded/total (4 of 4028)`,
    durText.includes('29m 57s') && durText.includes('4 of 4028 loaded') && (await tab.locator(`${ids.dur} button`, { hasText: 'Load all' }).count()) === 1);
  check(`${name}: duration shows 1.25x/1.5x/2x speed estimates`,
    durText.includes('1.25x ') && durText.includes('1.5x ') && durText.includes('2x '));
  check(`${name}: filter bar mounts above item-section contents`, (await tab.locator(ids.filter).count()) === 1);

  // 2. Filter bar: same design as Playlist Tools, live search, filter-only buttons
  check(`${name}: filter bar has no Search button and hides its filter buttons while no filter is on`,
    (await tab.locator(`${ids.filter} button`, { hasText: /^Search$/ }).count()) === 0 &&
    !(await tab.locator(`${ids.filter} [data-act="export-filtered"]`).isVisible()) &&
    !(await tab.locator(`${ids.filter} [data-act="unlike-filtered"]`).isVisible()) &&
    (await tab.locator(`${ids.filter} .ytc-lt-counter`).textContent()) === '4 videos');
  await tab.locator(`${ids.filter} input[type="search"]`).fill('Manifold');
  await tab.waitForTimeout(260);
  check(`${name}: typing alone does not filter liked videos`,
    (await tab.locator(`${ids.filter} .ytc-lt-counter`).textContent()) === '4 videos');
  await tab.locator(`${ids.filter} input[type="search"]`).press('Enter');
  check(`${name}: Enter runs the liked search`,
    (await tab.locator(`${ids.filter} .ytc-lt-counter`).textContent()) === '1 of 4 shown' &&
    (await tab.locator(`#ll-row-1[${ids.hiddenAttr}]`).count()) === 1);
  check(`${name}: Clear filter, Export these and Unlike these appear when filtered`,
    (await tab.locator(`${ids.filter} [data-act="reset-filter"]`).isVisible()) &&
    (await tab.locator(`${ids.filter} [data-act="export-filtered"]`).textContent()) === 'Export these' &&
    (await tab.locator(`${ids.filter} [data-act="unlike-filtered"]`).textContent()) === 'Unlike these');
  await tab.locator(`${ids.filter} [data-act="unlike-filtered"]`).click();
  check(`${name}: Unlike these opens the Unlike filtered page`,
    (await tab.locator(`${ids.dialog} .ytc-back`).count()) === 1 &&
    (await tab.locator(`${ids.dialog} .ytc-foot`).textContent()).includes('1 video'));
  await tab.keyboard.press('Escape');
  await tab.keyboard.press('Escape');
  await tab.locator(`${ids.filter} [data-act="export-filtered"]`).click();
  check(`${name}: Export these opens Export with the Filtered scope`,
    (await tab.locator('#ytc-lt-export-scope').inputValue()) === 'filtered');
  await tab.keyboard.press('Escape');
  await tab.locator(`${ids.filter} input[type="search"]`).fill('zzzz-none');
  await tab.locator(`${ids.filter} input[type="search"]`).press('Enter');
  check(`${name}: no match shows the empty box`,
    (await tab.locator('#ytc-lt-empty-state').textContent()).includes('No liked videos match this filter.'));
  await tab.locator('#ytc-lt-empty-state button', { hasText: 'Clear filter' }).click();
  check(`${name}: Clear filter in the empty box resets the search`,
    (await tab.locator(`${ids.filter} input[type="search"]`).inputValue()) === '' &&
    (await tab.locator(`${ids.filter} .ytc-lt-counter`).textContent()) === '4 videos');

  await tab.locator(`${ids.filter} button`, { hasText: 'Shorts' }).click();
  await tab.waitForTimeout(60);
  check(`${name}: Shorts chip shows only ll-row-3`,
    (await tab.locator(`#ll-row-3[${ids.hiddenAttr}]`).count()) === 0 &&
    (await tab.locator(`#ll-row-1[${ids.hiddenAttr}]`).count()) === 1);

  await tab.locator(`${ids.filter} [data-chip="available"]`).click();
  await tab.waitForTimeout(60);
  check(`${name}: Available chip hides unavailable ll-row-4 and keeps ll-row-1`,
    (await tab.locator(`#ll-row-4[${ids.hiddenAttr}]`).count()) === 1 &&
    (await tab.locator(`#ll-row-1[${ids.hiddenAttr}]`).count()) === 0);

  await tab.locator(`${ids.filter} button`, { hasText: 'Unavailable' }).click();
  await tab.waitForTimeout(60);
  check(`${name}: Unavailable chip shows only ll-row-4`,
    (await tab.locator(`#ll-row-4[${ids.hiddenAttr}]`).count()) === 0 &&
    (await tab.locator(`#ll-row-2[${ids.hiddenAttr}]`).count()) === 1);

  await tab.locator(`${ids.filter} button`, { hasText: 'All' }).click();
  await tab.waitForTimeout(60);

  const foot = `${ids.dialog} .ytc-foot`;
  const footBtn = `${foot} .ytc-pill`;

  // 3. Export with title lookup, grouped Markdown, Video ID, Wayback Machine & hidden banner warning
  await tab.locator(ids.btn).click();
  check(`${name}: dialog opens on the Unlike tab with the shared tab design`,
    (await tab.locator(`${ids.dialog} [role="tab"]`, { hasText: 'Unlike' }).getAttribute('aria-selected')) === 'true' &&
    (await tab.locator(`${ids.dialog} [role="tablist"].ytc-seg`).count()) === 1);
  check(`${name}: partly loaded liked list shows the Load all row`,
    (await tab.locator(ids.dialog).textContent()).includes('4 of 4028 videos loaded'));
  await tab.locator(`${ids.dialog} [role="tab"]`, { hasText: 'Export' }).click();
  check(`${name}: Export tab warns when unavailable videos are hidden`,
    await tab.locator(`${ids.dialog} ${ids.warn}`).isVisible());
  check(`${name}: every Export control has a name`,
    await tab.evaluate((sel) => [...document.querySelectorAll(`${sel} select, ${sel} input:not([type=hidden]):not([hidden])`)]
      .every((el) => el.labels?.length || el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')), ids.dialog));
  await tab.locator('#ytc-lt-resolve-titles').click();
  await tab.locator(footBtn).click();
  await tab.waitForTimeout(250);
  await tab.locator(`${ids.toast} button`, { hasText: /^Copy$/ }).click();
  await tab.waitForTimeout(80);
  const clip = await tab.evaluate(() => window.__clips[window.__clips.length - 1] || '');
  check(`${name}: the liked export file names the videos and uses sentence case headings`, clip.includes('- Videos: ') && !clip.includes('- Scope:') && !clip.includes('Other Unavailable'));
  check(`${name}: export produces grouped Markdown with Video ID, resolved title, Shorts link and Wayback Machine`,
    clip.includes('## Available') &&
    clip.includes('## Deleted') &&
    clip.includes('`DEL00000004`') &&
    clip.includes('Recovered Liked Video') &&
    clip.includes('https://www.youtube.com/shorts/SHORT000003') &&
    clip.includes('https://web.archive.org/web/*/https://www.youtube.com/watch?v=DEL00000004'));

  // 4. Copy to Playlist (rejects LL, accepts PL target)
  await tab.locator(ids.btn).click();
  await tab.locator(`${ids.dialog} [role="tab"]`, { hasText: 'Copy' }).click();
  check(`${name}: Copy waits for a destination`, await tab.locator(footBtn).isDisabled());
  await tab.locator('#ytc-lt-copy-target').fill('LL');
  check(`${name}: Copy refuses Liked videos as the destination`,
    (await tab.locator(footBtn).isDisabled()) && (await tab.locator(foot).textContent()).includes('other than Liked videos'));
  await tab.locator('#ytc-lt-copy-target').fill('https://www.youtube.com/playlist?list=PLDEST123');
  await tab.locator('#ytc-lt-copy-scope').selectOption('shorts');
  check(`${name}: Copy footer names the destination`, (await tab.locator(foot).textContent()).includes('To PLDEST123'));
  await tab.locator(footBtn).click();
  await tab.waitForTimeout(300);
  check(`${name}: Copy to Playlist sends edit_playlist ACTION_ADD_VIDEO to PLDEST123`,
    copyCalls.length === 1 &&
    copyCalls[0].body.playlistId === 'PLDEST123' &&
    copyCalls[0].body.actions[0].addedVideoId === 'SHORT000003');

  // 5. Advanced clear modes + hidden banner warning
  await tab.locator(ids.btn).click();
  await tab.locator(`${ids.dialog} [data-view="status"]`).click();
  await tab.locator(ids.clearMode).selectOption('skip-deleted');
  await tab.waitForTimeout(80);
  check(`${name}: skip-deleted targets 3 videos and shows unavailable hidden warning`,
    (await tab.locator(foot).textContent()).includes('3 videos') &&
    (await tab.locator(`${ids.dialog} ${ids.warn}`).isVisible()));
  await tab.locator(`${ids.dialog} .ytc-back`).click();

  // 6. Keyword target dropdown, live count & Highlight on page
  await tab.locator(`${ids.dialog} [data-view="keyword"]`).click();
  await tab.locator(ids.kwInput).fill('Guide Channel');
  await tab.locator(ids.kwTarget).selectOption('title');
  await tab.waitForTimeout(40);
  const titleOnly = await tab.locator(foot).textContent();
  await tab.locator(ids.kwTarget).selectOption('channel');
  await tab.waitForTimeout(40);
  const channelOnly = await tab.locator(foot).textContent();
  check(`${name}: keyword target distinguishes Title (no matches) vs Channel (1 video)`,
    titleOnly.includes('No matches') && channelOnly.includes('1 video'));
  check(`${name}: the keyword page lists no video titles`, !(await tab.locator(ids.dialog).textContent()).includes('Manifold Garden Guide'));
  await tab.locator(`${ids.dialog} button`, { hasText: 'Highlight on page' }).click();
  await tab.waitForTimeout(60);
  check(`${name}: Highlight on page filters rows by selected target`,
    (await tab.locator(`#ll-row-2[${ids.hiddenAttr}]`).count()) === 0 &&
    (await tab.locator(`#ll-row-1[${ids.hiddenAttr}]`).count()) === 1);
  await tab.locator(`${ids.filter} [data-act="reset-filter"]`).click();

  // 7. On this page switches in dialog
  await tab.locator(ids.btn).click();
  await tab.locator(ids.showFilter).click();
  await tab.locator(ids.showDur).click();
  await tab.waitForTimeout(60);
  check(`${name}: On this page switches hide filter bar and duration badge`,
    (await tab.locator(ids.filter).count()) === 0 &&
    (await tab.locator(ids.dur).count()) === 0 &&
    (await tab.locator(ids.showFilter).getAttribute('aria-pressed')) === 'false');
  await tab.locator(ids.showFilter).click();
  await tab.locator(ids.showDur).click();
  await tab.waitForTimeout(60);
  check(`${name}: On this page switches restore filter bar and duration badge`,
    (await tab.locator(ids.filter).count()) === 1 &&
    (await tab.locator(ids.dur).count()) === 1);

  // 8. Bulk Unlike (watched >= 80% -> unlikes ll-row-1 via like/removelike)
  await tab.locator(`${ids.dialog} [data-view="watched"]`).click();
  await tab.locator(footBtn).click();
  check(`${name}: first click asks for a second click before bulk unlike`,
    (await tab.locator(foot).textContent()).includes('Click again to unlike 1 video') && unlikeCalls.length === 0);
  await tab.locator(footBtn).click();
  await tab.waitForTimeout(450);
  check(`${name}: Bulk Unlike calls /youtubei/v1/like/removelike with SAPISIDHASH and removes row`,
    unlikeCalls.length === 1 &&
    unlikeCalls[0].body.target?.videoId === 'LIKED000001' &&
    String(unlikeCalls[0].headers.authorization || '').startsWith('SAPISIDHASH ') &&
    (await tab.locator('#ll-row-1').count()) === 0);

  // 9. DOM fallback when InnerTube API fails
  failUnlikeApi = true;
  await tab.evaluate(() => {
    const row = document.getElementById('ll-row-2');
    const menuBtn = row.querySelector('ytd-menu-renderer button');
    menuBtn.addEventListener('click', () => {
      document.querySelector('ytd-menu-popup-renderer')?.remove();
      const popup = document.createElement('ytd-menu-popup-renderer');
      const item = document.createElement('ytd-menu-service-item-renderer');
      item.textContent = 'Remove from Liked videos';
      item.addEventListener('click', () => {
        row.remove();
        popup.remove();
      });
      popup.append(item);
      document.body.append(popup);
    });
  });
  await tab.locator(ids.btn).click();
  await tab.locator(`${ids.dialog} [data-view="keyword"]`).click();
  await tab.locator(ids.kwInput).fill('Manifold');
  await tab.locator(footBtn).click();
  await tab.locator(footBtn).click();
  await tab.waitForTimeout(450);
  check(`${name}: DOM fallback removes row via menu when InnerTube API fails`,
    (await tab.locator('#ll-row-2').count()) === 0);

  await ctx.close();

  // 6. Zero Liked Videos Tools UI on regular playlists (/playlist?list=WL)
  const { ctx: wlCtx, tab: wlTab } = await openTab(script, '/playlist?list=WL');
  check(`${name}: zero liked-videos-tools UI on /playlist?list=WL`,
    (await wlTab.locator(`${ids.btn}, ${ids.dur}, ${ids.filter}`).count()) === 0);
  await wlCtx.close();
}

await browser.close();
server.close();
console.log(failures ? `\n${failures} failure(s)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
