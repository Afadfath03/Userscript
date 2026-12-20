import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const COLLECTION = readFileSync(scriptPath('youtube-custom-collection.user.js'), 'utf8');

const card = (id, attrs = '') =>
  `<ytd-rich-item-renderer id="${id}" ${attrs}><div id="content"><ytd-rich-grid-media>Video ${id}</ytd-rich-grid-media></div></ytd-rich-item-renderer>`;

const shortCard = (id, hidden = false, extra = '') =>
  `<ytd-rich-item-renderer id="${id}"${hidden ? ' hidden' : ''}><div id="content"><ytm-shorts-lockup-view-model-v2><a href="/shorts/${id}">Short ${id}</a>${extra}</ytm-shorts-lockup-view-model-v2></div></ytd-rich-item-renderer>`;

const FIXTURE = `<!doctype html><html><head><style>
  * { box-sizing: border-box; }
  body { margin: 0; }
  ytd-browse, ytd-search { display: block; width: 1000px; }
  ytd-rich-grid-renderer { display: block; width: 1000px; --ytd-rich-grid-items-per-row: 2; --ytd-rich-grid-slim-items-per-row: 5; --ytd-rich-grid-item-margin: 16px; }
  ytd-rich-grid-renderer > #contents { display: flex; flex-wrap: wrap; width: 1000px; }
  ytd-rich-grid-row, ytd-rich-grid-row > #contents { display: flex; width: 1000px; }
  ytd-rich-item-renderer { display: block; width: calc(100% / var(--ytd-rich-grid-items-per-row) - 16px); margin: 0 8px; height: 120px; }
  ytd-rich-item-renderer[hidden] { display: none; }
  ytd-rich-item-renderer[is-in-first-column] { margin-left: 0; }
  ytd-rich-section-renderer { display: block; width: 100%; min-height: 40px; }
  ytd-rich-shelf-renderer { display: block; width: 1000px; }
  ytd-rich-shelf-renderer > #contents { display: flex; flex-wrap: wrap; width: 1000px; }
  ytd-rich-shelf-renderer ytd-rich-item-renderer { width: calc(100% / var(--ytd-rich-grid-slim-items-per-row, 5) - 16px); }
  grid-shelf-view-model { display: block; width: 1000px; }
  .ytGridShelfViewModelGridShelfRow { display: flex; width: 1000px; }
  .ytGridShelfViewModelGridShelfItem { display: flex; width: 218px; margin-right: 8px; }
  .ytGridShelfViewModelGridShelfItem > ytm-shorts-lockup-view-model-v2 { display: block; width: 218px; height: 140px; }
  ytd-video-renderer { display: block; width: 1000px; height: 80px; }
  #secondary { width: 340px; }
  #secondary ytd-reel-shelf-renderer { display: block; width: 340px; }
</style></head><body>
  <ytd-browse id="home-browse" page-subtype="home"><ytd-rich-grid-renderer><div id="contents">
    <ytd-rich-grid-row><div id="contents">
      <ytd-rich-item-renderer id="h-ad"><div id="content"><ytd-ad-slot-renderer></ytd-ad-slot-renderer></div></ytd-rich-item-renderer>
      ${card('h1', 'is-in-first-column')}${card('h2')}
    </div></ytd-rich-grid-row>
    <ytd-rich-section-renderer id="h-empty-shelf" style="height: 0; min-height: 0"></ytd-rich-section-renderer>
    <ytd-rich-grid-row><div id="contents">${card('h3', 'is-in-first-column')}${card('h4')}</div></ytd-rich-grid-row>
    <ytd-rich-grid-row><div id="contents">
      ${card('h5', 'is-in-first-column')}${card('h6')}
      <ytd-rich-item-renderer id="h-mem"><div id="content"><yt-lockup-view-model id="h-mem-lockup"><a href="/watch?v=mem99999">x</a><badge-shape>Members only</badge-shape></yt-lockup-view-model></div></ytd-rich-item-renderer>
    </div></ytd-rich-grid-row>
    <ytd-rich-section-renderer id="h-shelf">Shelf</ytd-rich-section-renderer>
    <ytd-rich-section-renderer id="h-shorts-sec">
      <ytd-rich-shelf-renderer id="home-shorts-shelf" is-shorts>
        <div id="contents">
          ${shortCard('s1')}${shortCard('s2', false, '<badge-shape>Members only</badge-shape>')}${shortCard('s3')}${shortCard('s4')}${shortCard('s5')}
          ${shortCard('s6', true)}${shortCard('s7', true)}${shortCard('s8', true)}${shortCard('s9', true)}${shortCard('s10', true)}
        </div>
        <button type="button" id="more-button">Show more</button>
        <button type="button" id="less-button" hidden>Show less</button>
      </ytd-rich-shelf-renderer>
    </ytd-rich-section-renderer>
  </div></ytd-rich-grid-renderer></ytd-browse>

  <ytd-browse id="channel-browse" page-subtype="channels" style="display:none">
    <ytd-rich-grid-renderer id="channel-shorts-grid" is-shorts-grid>
      <div id="contents">
        <ytd-rich-grid-row><div id="contents">
          ${Array.from({ length: 10 }, (_, i) => shortCard(`cs${i + 1}`)).join('')}
        </div></ytd-rich-grid-row>
      </div>
    </ytd-rich-grid-renderer>
  </ytd-browse>

  <ytd-search id="search-page" style="display:none">
    <ytd-video-renderer id="search-regular-video">Regular Search Result</ytd-video-renderer>
    <grid-shelf-view-model id="search-shorts-shelf">
      <div class="ytGridShelfViewModelGridShelfRow">
        ${Array.from({ length: 8 }, (_, i) => `<div class="ytGridShelfViewModelGridShelfItem" id="ss-wrap-${i + 1}"><ytm-shorts-lockup-view-model-v2 id="ss${i + 1}"><a href="/shorts/ss${i + 1}">S${i + 1}</a></ytm-shorts-lockup-view-model-v2></div>`).join('')}
      </div>
      <button type="button" id="show-more-button">Show more</button>
      <button type="button" id="show-less-button" hidden>Show less</button>
    </grid-shelf-view-model>
  </ytd-search>

  <ytd-watch-flexy id="watch-page" style="display:none">
    <div id="secondary">
      <ytd-reel-shelf-renderer id="watch-sidebar-reels">
        <div id="contents">${shortCard('ws1')}${shortCard('ws2')}</div>
      </ytd-reel-shelf-renderer>
    </div>
  </ytd-watch-flexy>

  <a id="short-link" href="/shorts/abcdef12345?t=12">Short</a>
  <yt-copy-link-renderer>
    <input id="share-url" value="https://youtu.be/abcdef12345?si=track123&t=45" />
    <button id="copy-button" type="button">Copy</button>
  </yt-copy-link-renderer>
  <script>
    const shelf = document.getElementById('home-shorts-shelf');
    const more = document.getElementById('more-button');
    const less = document.getElementById('less-button');
    more.addEventListener('click', () => {
      shelf.setAttribute('is-expanded', '');
      for (const item of shelf.querySelectorAll('ytd-rich-item-renderer')) item.removeAttribute('hidden');
      more.hidden = true;
      less.hidden = false;
    });
    less.addEventListener('click', () => {
      shelf.removeAttribute('is-expanded');
      shelf.querySelectorAll('ytd-rich-item-renderer').forEach((item, idx) => {
        if (idx >= 5) item.setAttribute('hidden', '');
      });
      more.hidden = false;
      less.hidden = true;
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
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${ok ? '' : ` (${detail})`}`);
  if (!ok) failures++;
};

async function measureRow(page, ids) {
  return page.evaluate((list) => {
    const rects = list.map((id) => document.getElementById(id).getBoundingClientRect());
    const top = rects[0].top;
    const same = rects.filter((r) => Math.abs(r.top - top) < 1);
    const widths = same.map((r) => r.width);
    return { count: same.length, diff: Math.max(...widths) - Math.min(...widths) };
  }, ids);
}

async function visibleMetrics(page, ids) {
  return page.evaluate((list) => {
    const out = [];
    for (const id of list) {
      const el = document.getElementById(id);
      const st = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (st.display !== 'none' && r.width > 0 && r.height > 0) out.push({ id, top: r.top, width: r.width });
    }
    const tops = new Set(out.map((x) => Math.round(x.top)));
    const widths = out.map((x) => x.width);
    return {
      visibleIds: out.map((x) => x.id),
      rowCount: tops.size,
      widthDiff: widths.length ? Math.max(...widths) - Math.min(...widths) : 0,
      firstWidth: widths[0] || 0,
    };
  }, ids);
}

async function setup(script, seed = {}, url = `${base}/`) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(`no page error (${e.message})`, false));
  await page.addInitScript((s) => {
    window.__store = { ...s };
    window.__menu = [];
    window.__copied = '';
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = v; };
    window.GM_deleteValue = (k) => { delete window.__store[k]; };
    window.GM_listValues = () => Object.keys(window.__store);
    window.GM_setClipboard = (text) => { window.__copied = text; };
    window.GM_registerMenuCommand = (name, cb) => { window.__menu.push({ name, cb }); return window.__menu.length; };
    window.GM_unregisterMenuCommand = () => {};
    window.GM_info = { script: { version: '8.24' } };
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
  }, seed);
  await page.goto(url);
  await page.addScriptTag({ content: script });
  await page.waitForTimeout(140);
  return { ctx, page };
}

// 1. Video Grid, empty collapse, Share Link, and Video Grid UI
{
  const { ctx, page } = await setup(COLLECTION);
  const row4 = await measureRow(page, ['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
  check('collection: Video Grid defaults to 4 per row uniformly', row4.count === 4 && row4.diff < 1);
  check('collection: collapses ad-slot wrapper, zero-height section, and nested Members-only lockup outer card',
    await page.evaluate(() =>
      getComputedStyle(document.getElementById('h-ad')).display === 'none' &&
      getComputedStyle(document.getElementById('h-empty-shelf')).display === 'none' &&
      getComputedStyle(document.getElementById('h-shelf')).display !== 'none' &&
      getComputedStyle(document.getElementById('h-mem')).display === 'none' &&
      !document.getElementById('h-mem-lockup').hasAttribute('data-ytc-off')
    ));
  check('collection: share url strips si parameter',
    (await page.locator('#share-url').inputValue()) === 'https://youtu.be/abcdef12345?t=45');
  await page.click('#copy-button');
  await page.waitForTimeout(60);
  check('collection: copy button copies clean share url', (await page.evaluate(() => window.__copied)) === 'https://youtu.be/abcdef12345?t=45');

  await page.evaluate(() => window.__menu[0].cb());
  await page.waitForTimeout(60);
  const homeRect = await page.locator('#ytc-panel').boundingBox();
  await page.getByRole('button', { name: /General Custom/ }).click();
  await page.waitForTimeout(60);
  const subRect = await page.locator('#ytc-panel').boundingBox();
  check('collection: panel keeps identical fixed size across views',
    Math.round(homeRect.width) === Math.round(subRect.width) && Math.round(homeRect.height) === Math.round(subRect.height));

  await page.getByRole('button', { name: /Video Grid/ }).click();
  await page.waitForTimeout(60);
  await page.getByRole('button', { name: 'Decrease videos per row' }).click();
  await page.waitForTimeout(60);
  const row3 = await measureRow(page, ['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
  check('collection: changing Video Grid columns to 3 updates grid uniformly', row3.count === 3 && row3.diff < 1);
  await ctx.close();
}

// 2. Video Grid isolation when Shorts Grid is disabled (no 4/row leak onto ytm-shorts-lockup-view-model-v2)
{
  const { ctx, page } = await setup(COLLECTION, { 'ytc.shortsGridOn': false, 'ytc.quietMembersOnly': false });
  const shorts = await visibleMetrics(page, ['s1', 's2', 's3', 's4', 's5', 's6']);
  check('collection: Video Grid never leaks 4/row onto Shorts shelf when Shorts Grid is off',
    shorts.visibleIds.length === 5 && shorts.rowCount === 1 && Math.abs(shorts.firstWidth - 184) < 2,
    JSON.stringify(shorts));
  await ctx.close();
}

// 3. Shorts Grid default 6/row, 1-row lock, Quiet Page [data-ytc-off] backfill, Show more / Show less
{
  const { ctx, page } = await setup(COLLECTION, { 'ytc.quietMembersOnly': false });
  const m1 = await visibleMetrics(page, ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10']);
  check('collection: Shorts Grid defaults to 6/row locked to 1 row',
    m1.visibleIds.join(',') === 's1,s2,s3,s4,s5,s6' && m1.rowCount === 1 && m1.widthDiff < 1,
    JSON.stringify(m1));
  check('collection: 1-row lock preserves native [hidden] attribute on s6',
    await page.evaluate(() =>
      document.getElementById('s6').hasAttribute('hidden') &&
      document.getElementById('s6').hasAttribute('data-ytc-shorts-unhide') &&
      document.getElementById('s7').hasAttribute('data-ytc-shorts-overflow')
    ));

  await page.evaluate(() => {
    window.GM_setValue('ytc.quietMembersOnly', true);
    document.dispatchEvent(new CustomEvent('ytc-change'));
  });
  await page.waitForTimeout(140);
  const mQuiet = await visibleMetrics(page, ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10']);
  check('collection: Quiet Page hiding s2 advances slot count so s7 fills row 1 to 6 cards',
    mQuiet.visibleIds.join(',') === 's1,s3,s4,s5,s6,s7' && mQuiet.rowCount === 1,
    JSON.stringify(mQuiet));

  await page.click('#more-button');
  await page.waitForTimeout(120);
  const mExp = await visibleMetrics(page, ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10']);
  check('collection: Show more expands Shorts shelf across 2 rows of 6',
    mExp.visibleIds.length === 9 && mExp.rowCount === 2 && mExp.widthDiff < 1,
    JSON.stringify(mExp));

  await page.click('#less-button');
  await page.waitForTimeout(120);
  const mCol = await visibleMetrics(page, ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10']);
  check('collection: Show less restores 1-row lock', mCol.visibleIds.join(',') === 's1,s3,s4,s5,s6,s7' && mCol.rowCount === 1);
  await ctx.close();
}

// 4. Channel /shorts multi-row, Search grid-shelf-view-model 1-row lock, Watch #secondary untouched
{
  const { ctx, page } = await setup(COLLECTION, { 'ytc.gridChannel': false, 'ytc.shortsGridChannel': true });
  await page.evaluate(() => {
    document.getElementById('home-browse').style.display = 'none';
    document.getElementById('channel-browse').style.display = 'block';
    document.getElementById('search-page').style.display = 'block';
    document.getElementById('watch-page').style.display = 'block';
  });
  await page.waitForTimeout(100);
  const ch = await visibleMetrics(page, Array.from({ length: 10 }, (_, i) => `cs${i + 1}`));
  check('collection: Channel /shorts grid renders multi-row 6/row even with Video Grid Channel off',
    ch.visibleIds.length === 10 && ch.rowCount === 2 && ch.widthDiff < 1,
    JSON.stringify(ch));

  const sr = await visibleMetrics(page, Array.from({ length: 8 }, (_, i) => `ss${i + 1}`));
  const srGapOk = await page.evaluate(() => {
    const r1 = document.getElementById('ss1').getBoundingClientRect();
    const r2 = document.getElementById('ss2').getBoundingClientRect();
    return r2.left - r1.right >= 7;
  });
  check('collection: Search grid-shelf-view-model locks to 1 row of 6 Shorts without overlap',
    sr.visibleIds.join(',') === 'ss1,ss2,ss3,ss4,ss5,ss6' && sr.rowCount === 1 && sr.widthDiff < 1 && sr.firstWidth < 170 && srGapOk,
    JSON.stringify({ ...sr, srGapOk }));
  const searchVideoWidth = await page.locator('#search-regular-video').evaluate((el) => el.getBoundingClientRect().width);
  check('collection: Search regular 1-column video result stays untouched', Math.abs(searchVideoWidth - 1000) < 1);
  check('collection: Watch #secondary reel shelf is untouched',
    await page.evaluate(() => !document.getElementById('ws1').hasAttribute('data-ytc-shorts-overflow')));
  await ctx.close();
}

await browser.close();
server.close();
console.log(failures ? `\n${failures} failure(s)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
