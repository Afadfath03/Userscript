import { createServer } from 'node:http';
import { readFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '../tests/harness.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = dirname(HERE);
const OUT = join(HERE, 'screenshots');

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const rel = url.pathname === '/' ? '/preview/index.html' : url.pathname;
  const full = join(REPO, rel);
  if (full.startsWith(REPO) && existsSync(full)) {
    const ext = extname(full);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(readFileSync(full));
    return;
  }
  res.writeHead(404);
  res.end('Not found');
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;

const browser = await chromium.launch({ headless: true });
// Each group below opens its own page, so groups can run side by side. At most 4 run at once
// (PREVIEW_JOBS=<n> changes that, PREVIEW_JOBS=1 runs them one by one).
const JOBS = Math.max(1, Number(process.env.PREVIEW_JOBS) || 4);
let captured = 0;

async function session(work) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 } });
  const page = await ctx.newPage();

  async function loadPreview(theme = 'dark') {
    await page.goto(`${base}/preview/index.html`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(150);
    if (theme === 'light') {
      await page.click('#toggle-theme');
      await page.waitForTimeout(80);
    }
  }

  async function clickIn(selector, textPattern) {
    const ok = await page.evaluate(({ sel, src }) => {
      const root = document.querySelector(sel);
      if (!root) return false;
      const re = new RegExp(src, 'i');
      const btns = [...root.querySelectorAll('button')];
      const hit = btns.find((b) => re.test((b.textContent || '').trim()));
      if (!hit) return false;
      hit.click();
      return true;
    }, { sel: selector, src: textPattern.source });
    if (!ok) throw new Error(`Button "${textPattern}" not found in ${selector}`);
    await page.waitForTimeout(70);
  }

  async function closeOverlays() {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(50);
    await page.evaluate(() => {
      for (const id of ['ytc-backdrop', 'ytc-pt-backdrop', 'ytc-lt-backdrop', 'ytmc-backdrop']) {
        document.getElementById(id)?.remove();
      }
      document.getElementById('pl-modal-backdrop')?.classList.remove('open');
      document.getElementById('lightbox')?.classList.remove('open');
    });
    await page.waitForTimeout(40);
  }

  async function snap(file) {
    await page.screenshot({ path: join(OUT, file) });
    captured++;
    console.log(`ok  ${file}`);
  }

  try {
    await work({ page, loadPreview, clickIn, closeOverlays, snap });
  } finally {
    await ctx.close();
  }
}

const BACK = /^Back$|^‹$|^←$/;

const groups = [
  // 1. YouTube: Custom Collection (Dark + Light + sub-views)
  async ({ loadPreview, clickIn, snap }) => {
    await loadPreview('dark');
    await clickIn('#menu-yt-collection', /^Settings$/);
    await snap('01-yt-collection-hub-dark.png');

    await clickIn('#ytc-panel', /Playback Custom/);
    await snap('03-yt-collection-playback-dark.png');

    await clickIn('#ytc-panel', /^Video & Audio/);
    await snap('03b-yt-collection-video-audio-dark.png');

    await clickIn('#ytc-panel', BACK);
    await clickIn('#ytc-panel', /^Autoplay/);
    await snap('03c-yt-collection-autoplay-dark.png');

    await clickIn('#ytc-panel', BACK);
    await clickIn('#ytc-panel', BACK);
    await clickIn('#ytc-panel', /General Custom/);
    await clickIn('#ytc-panel', /^Video Grid/);
    await snap('03d-yt-collection-custom-grid-dark.png');
    await clickIn('#ytc-panel', BACK);
    await clickIn('#ytc-panel', /^Shorts Grid/);
    await snap('03h-yt-collection-shorts-grid-dark.png');
  },
  // Apart from the group above, because Player size and Advanced only work once other settings are changed
  async ({ page, loadPreview, clickIn, snap }) => {
    await loadPreview('dark');
    await clickIn('#menu-yt-collection', /^Settings$/);
    await clickIn('#ytc-panel', /Playback Custom/);
    await clickIn('#ytc-panel', /^Watch Page/);
    await clickIn('#ytc-panel', /^Custom column widths/);
    await clickIn('#ytc-panel', /^-$/);
    await page.selectOption('#ytc-ctl-watchPlayer', 'high');
    await page.waitForTimeout(80);
    await snap('03g-yt-collection-watch-page-dark.png');

    await page.selectOption('#ytc-ctl-watchPlayer', 'custom');
    await clickIn('#ytc-panel', /^Advanced/);
    await snap('03i-yt-collection-watch-advanced-dark.png');
  },
  async ({ page, loadPreview, clickIn, snap }) => {
    await loadPreview('dark');
    await clickIn('#menu-yt-collection', /^Settings$/);
    await clickIn('#ytc-panel', /Backup/);
    await clickIn('#ytc-panel', /^Export/);
    await snap('04-yt-collection-backup-dark.png');

    await clickIn('#ytc-panel', BACK);
    await clickIn('#ytc-panel', /^Import/);
    await page.locator('#ytc-backup').fill(JSON.stringify({
      script: 'youtube-custom-collection',
      format: 1,
      settings: { speed: 1.5, quality: 'hd1080', quietShorts: true, vfGlobal: { brightness: 105 } },
    }, null, 2));
    await page.waitForTimeout(80);
    await page.locator('#ytc-import-preview .ytc-bk-exp').first().click();
    await page.waitForTimeout(60);
    await snap('04b-yt-collection-backup-import-dark.png');

    await clickIn('#ytc-panel', BACK);
    await clickIn('#ytc-panel', BACK);
    await clickIn('#ytc-panel', /Diagnostics/);
    await snap('05-yt-collection-diagnostics-dark.png');
  },
  async ({ loadPreview, clickIn, snap }) => {
    await loadPreview('dark');
    await clickIn('#menu-yt-collection', /^Settings$/);
    await clickIn('#ytc-panel', /Shorts Custom/);
    await clickIn('#ytc-panel', /^Layout/);
    await snap('06-yt-collection-shorts-layout-dark.png');

    await clickIn('#ytc-panel', BACK);
    await clickIn('#ytc-panel', /^Player Bar & Overlay/);
    await snap('07-yt-collection-shorts-bar-dark.png');

    await clickIn('#ytc-panel', BACK);
    await clickIn('#ytc-panel', BACK);
    await clickIn('#ytc-panel', /Video Filter/);
    await snap('08-yt-collection-video-filter-dark.png');

    await clickIn('#ytc-panel', /^Presets/);
    await snap('08d-yt-collection-vf-presets-dark.png');

    await clickIn('#ytc-panel', BACK);
    await clickIn('#ytc-panel', /^Backup/);
    await clickIn('#ytc-panel', /^Export/);
    await snap('08e-yt-collection-vf-export-dark.png');

    for (let i = 0; i < 2; i++) await clickIn('#ytc-panel', BACK);
    await clickIn('#ytc-panel', /^Shorts Default/);
    await clickIn('#ytc-panel', /^Use filter in Shorts/);
    await snap('08f-yt-collection-vf-shorts-default-dark.png');
  },
  async ({ loadPreview, clickIn, snap }) => {
    await loadPreview('light');
    await clickIn('#menu-yt-collection', /^Settings$/);
    await snap('02-yt-collection-hub-light.png');
  },
  async ({ loadPreview, clickIn, snap }) => {
    await loadPreview('dark');
    await clickIn('#menu-yt-collection', /^Settings$/);
    await clickIn('#ytc-panel', /Playback Custom/);
    await clickIn('#ytc-panel', /^Video Bookmarks/);
    await snap('03e-yt-collection-bookmarks-dark.png');

    await clickIn('#ytc-panel', BACK);
    await clickIn('#ytc-panel', /^Buffer Recovery/);
    await snap('03f-yt-collection-buffer-recovery-dark.png');

    await clickIn('#ytc-panel', BACK);
    await clickIn('#ytc-panel', /^Section Loop/);
    await clickIn('#ytc-panel', /^Section Loop/);
    await snap('03j-yt-collection-section-loop-dark.png');

    await clickIn('#ytc-panel', BACK);
    await clickIn('#ytc-panel', /^Player Extras/);
    await clickIn('#ytc-panel', /^Volume booster button/);
    await clickIn('#ytc-panel', /^Cinema mode button/);
    await snap('03k-yt-collection-player-extras-dark.png');

    await clickIn('#ytc-panel', BACK);
    await clickIn('#ytc-panel', /^Mini Player/);
    await clickIn('#ytc-panel', /^Mini player/);
    await snap('03l-yt-collection-mini-player-dark.png');

    await clickIn('#ytc-panel', BACK);
    await clickIn('#ytc-panel', BACK);
    await clickIn('#ytc-panel', /^Reapply Settings/);
    await snap('05b-yt-collection-reapply-dark.png');
  },
  async ({ loadPreview, clickIn, snap }) => {
    await loadPreview('dark');
    await clickIn('#menu-yt-collection', /^Settings$/);
    await clickIn('#ytc-panel', /^Playlist Tools/);
    await snap('08b-yt-collection-playlist-tools-dark.png');

    await clickIn('#ytc-panel', BACK);
    await clickIn('#ytc-panel', /^Quiet Page/);
    await snap('08c-yt-collection-quiet-dark.png');
  },
  async ({ page, loadPreview, clickIn, snap }) => {
    await loadPreview('dark');
    await clickIn('#menu-yt-collection', /^Reapply Settings Now$/);
    await page.waitForTimeout(250);
    await snap('05c-yt-reapply-now-card-dark.png');
  },

  // 2. Video Filter Player Popover (Collection)
  async ({ page, loadPreview, snap }) => {
    await loadPreview('dark');
    await page.locator('#vf-stage').scrollIntoViewIfNeeded();
    await page.waitForTimeout(80);
    await page.click('#ytc-vf-btn');
    await page.waitForTimeout(80);
    await page.selectOption('#ytc-vf-mode', 'vivid');
    await page.waitForTimeout(80);
    await snap('09-yt-video-filter-popover-dark.png');
  },

  // 3. Playlist Tools In-Page Dialogs (Collection)
  async ({ page, loadPreview, closeOverlays, snap }) => {
    await loadPreview('dark');
    await page.locator('.stage-wide').first().scrollIntoViewIfNeeded();
    await page.waitForTimeout(60);
    await page.click('[data-pl-type="wl"]');
    await page.click('#pl-open-dialog');
    await page.waitForTimeout(70);
    await snap('10-yt-playlist-wl-dialog-dark.png');

    await closeOverlays();
    await page.click('[data-pl-type="normal"]');
    await page.click('#pl-open-dialog');
    await page.waitForTimeout(70);
    await snap('11-yt-playlist-normal-dialog-dark.png');

    await closeOverlays();
    await page.click('[data-pl-type="liked"]');
    await page.click('#pl-open-dialog');
    await page.waitForTimeout(70);
    await snap('12-yt-playlist-liked-dialog-dark.png');
  },

  // 4. YouTube Music: Custom Collection (Dark + Light)
  async ({ page, loadPreview, clickIn, snap }) => {
    await loadPreview('dark');
    await clickIn('#menu-ytm-collection', /^YouTube Music: Custom Collection$/);
    await snap('20-ytm-collection-hub-dark.png');

    await clickIn('#ytmc-panel', /Prefer Song/);
    await snap('22-ytm-collection-song-dark.png');

    await clickIn('#ytmc-panel', BACK);
    await clickIn('#ytmc-panel', /Quiet Page/);
    await snap('23-ytm-collection-quiet-dark.png');

    await clickIn('#ytmc-panel', BACK);
    await clickIn('#ytmc-panel', /Dismiss Paused Prompt/);
    await snap('24-ytm-collection-paused-dark.png');

    await clickIn('#ytmc-panel', BACK);
    await page.evaluate(() => window.GM_setValue('ytmc.skipWords', ['live', 'remix', 'sped up', 'karaoke']));
    await clickIn('#ytmc-panel', /Skip by Keyword/);
    await snap('25-ytm-collection-skip-dark.png');

    await clickIn('#ytmc-panel', BACK);
    await clickIn('#ytmc-panel', /Backup/);
    await clickIn('#ytmc-panel', /^Export/);
    await snap('26-ytm-collection-backup-dark.png');

    await clickIn('#ytmc-panel', BACK);
    await clickIn('#ytmc-panel', BACK);
    await clickIn('#ytmc-panel', /Diagnostics/);
    await snap('27-ytm-collection-diagnostics-dark.png');
  },
  async ({ loadPreview, clickIn, snap }) => {
    await loadPreview('light');
    await clickIn('#menu-ytm-collection', /^YouTube Music: Custom Collection$/);
    await snap('21-ytm-collection-hub-light.png');
  },
];

// 5. Preview Overview & Live Interactive Stage (captured after every group so all gallery thumbnails exist)
const overview = async ({ page, loadPreview, snap }) => {
  await loadPreview('dark');
  await snap('00-preview-overview-dark.png');

  await page.locator('.stage-wide').first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(80);
  await snap('00-preview-live-stage-dark.png');

  await loadPreview('light');
  await snap('00-preview-overview-light.png');
};

try {
  let next = 0;
  let failed = null;
  const worker = async () => {
    while (!failed && next < groups.length) {
      const group = groups[next++];
      try {
        await session(group);
      } catch (e) {
        failed ||= e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(JOBS, groups.length) }, worker));
  if (failed) throw failed;
  await session(overview);

  console.log(`\nCaptured ${captured} screenshots in ${OUT}`);
} finally {
  await browser.close();
  server.close();
}
