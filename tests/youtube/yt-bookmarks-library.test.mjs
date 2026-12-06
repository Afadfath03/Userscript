import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const COLLECTION = readFileSync(scriptPath('youtube-custom-collection.user.js'), 'utf8');

const WATCH_HTML = `<!doctype html><html><head><title>Synth Tutorial - YouTube</title></head><body>
  <div id="movie_player">
    <video id="v"></video>
    <div class="ytp-right-controls"><button class="ytp-button">CC</button></div>
  </div>
  <ytd-watch-metadata><h1>Build a Synthesizer from Scratch</h1></ytd-watch-metadata>
  <div id="owner"><ytd-channel-name><a href="/@audiolab">Audio Lab</a></ytd-channel-name></div>
</body></html>`;

const HOME_HTML = `<!doctype html><html><head><title>YouTube</title></head><body><div id="feed"></div></body></html>`;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(req.url.startsWith('/watch') ? WATCH_HTML : HOME_HTML);
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ headless: true });
let failures = 0;
const check = (name, ok) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}`);
  if (!ok) failures++;
};

async function openPage(script, path, seed = {}) {
  const ctx = await browser.newContext();
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(`no page error (${e.message})`, false));
  await page.addInitScript((init) => {
    window.__store = { ...init };
    window.__menu = [];
    window.__downloads = [];
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = v; };
    window.GM_deleteValue = (k) => { delete window.__store[k]; };
    window.GM_listValues = () => Object.keys(window.__store);
    window.GM_registerMenuCommand = (name, cb) => { window.__menu.push({ name, cb }); return window.__menu.length; };
    window.GM_unregisterMenuCommand = () => {};
    window.GM_info = { script: { version: '5.11' } };
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.download) {
        window.__downloads.push({ download: this.download, href: this.href });
        return;
      }
      return origClick.call(this);
    };
  }, seed);
  await page.goto(`${base}${path}`);
  await page.evaluate(() => {
    const v = document.querySelector('#movie_player video');
    if (!v) return;
    window.__video = { t: 258, paused: false, duration: 3600 };
    Object.defineProperty(v, 'currentTime', {
      get: () => window.__video.t,
      set: (val) => { window.__video.t = val; },
      configurable: true,
    });
    Object.defineProperty(v, 'paused', { get: () => window.__video.paused, configurable: true });
    Object.defineProperty(v, 'duration', { get: () => window.__video.duration, configurable: true });
    v.play = () => { window.__video.paused = false; return Promise.resolve(); };
    v.pause = () => { window.__video.paused = true; };
  });
  await page.addScriptTag({ content: script });
  await page.waitForTimeout(120);
  return { ctx, page };
}

const SEED_MARKS = {
  syn88k2Pq1A: [
    { t: 0, n: 'Intro', at: 1000 },
    { t: 42, n: 'Oscillator wiring', at: 2000 },
    { t: 255, n: 'Filter sweep', at: 3000 },
  ],
  k9Lm3xQv2Zw: [
    { t: 0, n: 'Opening riff', at: 4000 },
    { t: 148, n: 'Chorus progression', at: 5000 },
    { t: 290, n: 'Guitar solo', at: 6000 },
  ],
  dQw4w9WgXcQ: [
    { t: 54, n: 'Legacy mark', at: 500 },
  ],
};

const SEED_META = {
  k9Lm3xQv2Zw: { title: 'Live Studio Session', channel: 'North Sound', updatedAt: 6000 },
};

async function runSuite(label, script, prefix, marksKey, metaKey, panelSel) {
  // 1. Watch page: backfill legacy meta, tabs, scoped drill-down, search, sort, download, edit, delete, clear
  {
    const seed = {
      [`${prefix}.bookmarksOn`]: true,
      [`${prefix}.${marksKey}`]: SEED_MARKS,
      [`${prefix}.${metaKey}`]: SEED_META,
    };
    const { ctx, page } = await openPage(script, '/watch?v=syn88k2Pq1A', seed);

    // Silent backfill of current video metadata
    const meta = await page.evaluate((k) => window.__store[k], `${prefix}.${metaKey}`);
    check(`${label}: backfills current watch video title and channel`,
      meta?.syn88k2Pq1A?.title === 'Build a Synthesizer from Scratch' && meta?.syn88k2Pq1A?.channel === 'Audio Lab');

    // Open via menu -> no Back button, no breadcrumb, defaults to This video tab
    await page.evaluate(() => window.__menu.find((m) => m.name === 'Video Bookmark').cb());
    await page.waitForTimeout(80);
    check(`${label}: menu open has no Back button or Settings breadcrumb`,
      (await page.locator(`${panelSel} [aria-label="Back"]`).count()) === 0 &&
      (await page.locator(`${panelSel} .ytc-crumb, ${panelSel} .ytp-crumb`).count()) === 0);
    check(`${label}: /watch opens on This video tab with All videos tab visible`,
      (await page.locator(`${panelSel} [role="tab"]`).count()) === 2 &&
      (await page.locator(`${panelSel} [role="tab"]`).first().getAttribute('aria-selected')) === 'true');

    // Per-video search & sort
    await page.locator(`${panelSel} input[aria-label="Search bookmarks in this video"]`).fill('filter');
    await page.waitForTimeout(50);
    check(`${label}: per-video search filters bookmarks`,
      (await page.locator(`${panelSel} .ytc-row, ${panelSel} .ytp-bm-mrow`).count()) === 1);
    await page.locator(`${panelSel} [aria-label="Clear bookmark search"]`).click();
    await page.waitForTimeout(50);
    await page.locator(`${panelSel} select[aria-label="Sort bookmarks"]`).selectOption('timeDesc');
    await page.waitForTimeout(50);
    const firstTimeDesc = await page.locator(`${panelSel} .ytc-time, ${panelSel} .ytp-bm-time`).first().textContent();
    check(`${label}: per-video sort Time desc reorders rows`, firstTimeDesc === '4:15');

    // Download .txt downloads in chronological order regardless of sort
    await page.getByRole('button', { name: 'Download .txt' }).click();
    await page.waitForTimeout(50);
    const dl = await page.evaluate(() => window.__downloads[0]);
    check(`${label}: Download .txt uses safe video title filename`,
      dl?.download === 'build-a-synthesizer-from-scratch-chapters.txt');
    check(`${label}: Download .txt swaps label to Downloaded without layout shift`,
      (await page.getByRole('button', { name: 'Downloaded' }).count()) === 1);

    // Switch to All videos tab
    await page.locator(`${panelSel} [role="tab"]`).nth(1).click();
    await page.waitForTimeout(60);
    check(`${label}: All videos lists all 3 videos including legacy fallback`,
      await page.evaluate((sel) => {
        const txt = document.querySelector(sel).innerText;
        return txt.includes('Build a Synthesizer from Scratch') &&
          txt.includes('Live Studio Session') &&
          txt.includes('Video dQw4w9WgXcQ');
      }, panelSel));

    // Search in All videos matches inner bookmark label
    await page.locator(`${panelSel} input[aria-label="Search videos or bookmarks"]`).fill('guitar solo');
    await page.waitForTimeout(50);
    check(`${label}: All videos search matches inner bookmark labels`,
      (await page.locator(`${panelSel} .ytc-bm-vrow, ${panelSel} .ytp-bm-vrow`).count()) === 1);

    // Click video -> scoped detail keeps header & tab bar visible
    await page.locator(`${panelSel} .ytc-bm-vrow, ${panelSel} .ytp-bm-vrow`).first().click();
    await page.waitForTimeout(60);
    check(`${label}: selecting video keeps tab bar visible and renders inline Back chip`,
      (await page.locator(`${panelSel} [role="tab"]`).count()) === 2 &&
      (await page.getByRole('button', { name: '\u2190 All' }).count()) === 1);
    check(`${label}: non-current video bookmarks are real watch?v=&t= links`,
      await page.evaluate((sel) => {
        const link = document.querySelector(`${sel} a[href*="watch?v=k9Lm3xQv2Zw&t=148s"]`);
        return !!link;
      }, panelSel));

    // Copy chapters on non-current video works
    await page.getByRole('button', { name: 'Copy chapters' }).click();
    await page.waitForTimeout(60);
    check(`${label}: Copy chapters works on non-current video`,
      (await page.evaluate(() => navigator.clipboard.readText())) === '0:00 Opening riff\n2:28 Chorus progression\n4:50 Guitar solo');

    // Inline Edit on non-current video keeps tab bar visible
    await page.getByRole('button', { name: 'Edit Guitar solo' }).click();
    await page.waitForTimeout(60);
    check(`${label}: inline Edit form keeps tab bar visible`,
      (await page.locator(`${panelSel} [role="tab"]`).count()) === 2);
    await page.locator(`${panelSel} input[id$="-edit-name"]`).fill('Epic solo');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.waitForTimeout(60);
    check(`${label}: saving inline Edit updates non-current video mark`,
      await page.evaluate(({ k }) => window.__store[k].k9Lm3xQv2Zw.some((m) => m.n === 'Epic solo'), { k: `${prefix}.${marksKey}` }));

    // Clicking All videos tab returns to video list with search preserved
    await page.locator(`${panelSel} [role="tab"]`).nth(1).click();
    await page.waitForTimeout(60);
    check(`${label}: clicking All videos tab returns to list with search preserved`,
      (await page.locator(`${panelSel} input[aria-label="Search videos or bookmarks"]`).inputValue()) === 'guitar solo');

    // Clear search, open legacy video, delete its last bookmark -> prunes entry & returns to All videos
    await page.locator(`${panelSel} [aria-label="Clear search"]`).click();
    await page.waitForTimeout(50);
    await page.getByRole('button', { name: /Video dQw4w9WgXcQ/ }).click();
    await page.waitForTimeout(60);
    await page.getByRole('button', { name: 'Delete Legacy mark' }).click();
    await page.waitForTimeout(50);
    await page.getByRole('button', { name: 'Delete Legacy mark' }).click();
    await page.waitForTimeout(60);
    const pruned = await page.evaluate(({ mk, mtk }) =>
      !(('dQw4w9WgXcQ') in window.__store[mk]) && !(('dQw4w9WgXcQ') in (window.__store[mtk] || {})),
      { mk: `${prefix}.${marksKey}`, mtk: `${prefix}.${metaKey}` });
    check(`${label}: deleting last bookmark prunes video and returns to All videos list`,
      pruned && (await page.locator(`${panelSel} .ytc-bm-vrow, ${panelSel} .ytp-bm-vrow`).count()) === 2);

    await ctx.close();
  }

  // 2. Non-watch page (/): menu registered when bookmarksOn, opens All videos directly without tab bar
  {
    const seed = {
      [`${prefix}.bookmarksOn`]: true,
      [`${prefix}.${marksKey}`]: SEED_MARKS,
      [`${prefix}.${metaKey}`]: SEED_META,
    };
    const { ctx, page } = await openPage(script, '/', seed);
    const hasMenu = await page.evaluate(() => window.__menu.some((m) => m.name === 'Video Bookmark'));
    check(`${label}: Video Bookmark menu is registered on / (non-watch page)`, hasMenu);
    await page.evaluate(() => window.__menu.find((m) => m.name === 'Video Bookmark').cb());
    await page.waitForTimeout(80);
    check(`${label}: on / tab bar is hidden and All videos list opens directly`,
      (await page.locator(`${panelSel} [role="tab"]`).count()) === 0 &&
      (await page.locator(`${panelSel} .ytc-bm-vrow, ${panelSel} .ytp-bm-vrow`).count()) === 3);
    await ctx.close();
  }
}

await runSuite('collection', COLLECTION, 'ytc', 'bookmarks', 'bookmarkMeta', '#ytc-panel');

// 3. Same-script Backup round-trip preserves bookmarks & bookmarkMeta; foreign standalone payload rejected
{
  const { ctx, page } = await openPage(COLLECTION, '/watch?v=syn88k2Pq1A', {
    'ytc.bookmarksOn': true,
    'ytc.bookmarks': { k9Lm3xQv2Zw: [{ t: 15, n: 'Riff', at: 1 }] },
    'ytc.bookmarkMeta': { k9Lm3xQv2Zw: { title: 'Live Studio Session', channel: 'North Sound', updatedAt: 1 } },
  });
  await page.evaluate(() => window.__menu[0].cb());
  await page.getByRole('button', { name: 'Backup' }).click();
  await page.getByRole('button', { name: /^Export/ }).click();
  await page.click('#ytc-export-copy');
  await page.waitForTimeout(60);
  const exported = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
  check('collection backup exports bookmarks and bookmarkMeta',
    !!exported.settings.bookmarks?.k9Lm3xQv2Zw && exported.settings.bookmarkMeta?.k9Lm3xQv2Zw?.title === 'Live Studio Session');
  await ctx.close();

  const col = await openPage(COLLECTION, '/watch?v=syn88k2Pq1A', {});
  await col.page.evaluate(() => window.__menu[0].cb());
  await col.page.getByRole('button', { name: 'Backup' }).click();
  await col.page.getByRole('button', { name: /^Import/ }).click();
  await col.page.locator('#ytc-backup').fill(JSON.stringify(exported));
  await col.page.waitForTimeout(60);
  await col.page.locator('#ytc-import').click();
  await col.page.waitForTimeout(60);
  const colStore = await col.page.evaluate(() => window.__store);
  check('collection backup import restores bookmarks and bookmarkMeta',
    colStore['ytc.bookmarks']?.k9Lm3xQv2Zw?.[0]?.n === 'Riff' &&
    colStore['ytc.bookmarkMeta']?.k9Lm3xQv2Zw?.title === 'Live Studio Session');

  await col.page.locator('#ytc-backup').fill(JSON.stringify({
    script: 'youtube-playback-custom',
    format: 1,
    settings: { bookmarksOn: true },
  }));
  await col.page.waitForTimeout(60);
  const foreignErr = await col.page.locator('#ytc-panel .ytc-bk-err').textContent();
  check('collection rejects legacy standalone youtube-playback-custom backup',
    (foreignErr || '').includes('This export belongs to "youtube-playback-custom".'));
  await col.ctx.close();
}

await browser.close();
server.close();
console.log(failures ? `\n${failures} failure(s)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
