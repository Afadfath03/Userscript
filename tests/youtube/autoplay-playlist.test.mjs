import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const PAGE = (items, selected, related = 'RELATED001') => `<!doctype html><html><body>
  <div id="movie_player"><video></video><div class="ytp-right-controls"></div></div>
  <div id="secondary">
    <ytd-playlist-panel-renderer>
      ${items
        .map(
          (id, index) =>
            `<ytd-playlist-panel-video-renderer${index === selected ? ' selected' : ''}${
              id.hidden ? ' data-ytc-off="1"' : ''
            }><a id="link-${index}" href="/watch?v=${id.id}&amp;list=PLtest">${id.id}</a></ytd-playlist-panel-video-renderer>`
        )
        .join('')}
    </ytd-playlist-panel-renderer>
    <ytd-watch-next-secondary-results-renderer>
      <ytd-compact-video-renderer><a id="thumbnail" href="/watch?v=${related}">related</a></ytd-compact-video-renderer>
    </ytd-watch-next-secondary-results-renderer>
  </div>
</body></html>`;

const scripts = {
  collection: readFileSync(scriptPath('youtube-custom-collection.user.js'), 'utf8'),
  standalone: readFileSync(scriptPath('youtube-playback-custom.user.js'), 'utf8'),
};

const browser = await chromium.launch({ headless: true });
let failures = 0;
const check = (name, ok) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}`);
  if (!ok) failures++;
};

async function run({ which, items, selected, store, wait = 120, advance = null }) {
  const html = PAGE(items, selected);
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(html);
  });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;

  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(`no page error (${e.message})`, false));
  await page.goto(`${base}/watch?v=AAA2&list=PLtest`);
  await page.evaluate((seed) => {
    const video = document.querySelector('video');
    Object.defineProperty(video, 'duration', { get: () => 600, configurable: true });
    Object.defineProperty(video, 'paused', { get: () => true, configurable: true });
    Object.defineProperty(video, 'currentTime', { get: () => 0, set: () => {}, configurable: true });

    // Clicks would leave the fixture, so record where they pointed instead
    window.__clicked = null;
    document.addEventListener(
      'click',
      (e) => {
        const link = e.target.closest('a');
        if (!link) return;
        e.preventDefault();
        window.__clicked = link.href;
      },
      true
    );

    window.__store = { ...seed };
    window.__menu = [];
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = v; };
    window.GM_deleteValue = (k) => { delete window.__store[k]; };
    window.GM_listValues = () => Object.keys(window.__store);
    window.GM_registerMenuCommand = (name, cb) => { window.__menu.push({ name, cb }); return window.__menu.length; };
    window.GM_unregisterMenuCommand = () => {};
    window.GM_info = { script: { version: '3.5' } };
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
  }, store);

  await page.addScriptTag({ content: scripts[which] });
  await page.waitForTimeout(200);
  await page.evaluate(() => document.querySelector('#movie_player video').dispatchEvent(new Event('ended')));
  if (advance !== null) {
    // YouTube's own advance: the panel selection moves and the URL follows
    await page.waitForTimeout(150);
    await page.evaluate((index) => {
      const rows = [...document.querySelectorAll('ytd-playlist-panel-video-renderer')];
      rows.forEach((row, i) => row.toggleAttribute('selected', i === index));
      const id = rows[index].querySelector('a').getAttribute('href').split('/watch?v=')[1].split('&')[0];
      history.pushState({}, '', `/watch?v=${id}&list=PLtest`);
      document.dispatchEvent(new Event('yt-navigate-finish'));
    }, advance);
  }
  await page.waitForTimeout(wait);
  const clicked = await page.evaluate(() => window.__clicked);
  await ctx.close();
  server.close();
  return clicked || '';
}

const three = [{ id: 'AAA1' }, { id: 'AAA2' }, { id: 'AAA3' }];

const collectionNext = await run({ which: 'collection', items: three, selected: 1, store: { 'ytc.behavior': 'next' } });
check('collection follows the playlist instead of the sidebar', collectionNext.includes('/watch?v=AAA3') && collectionNext.includes('list=PLtest'));
check('collection does not fall through to a related video', !collectionNext.includes('RELATED001'));

const standaloneNext = await run({ which: 'standalone', items: three, selected: 1, store: { 'ytpc.behavior': 'next' } });
check('standalone follows the playlist too', standaloneNext.includes('/watch?v=AAA3') && standaloneNext.includes('list=PLtest'));

const withHidden = await run({
  which: 'collection',
  items: [{ id: 'AAA1' }, { id: 'AAA2' }, { id: 'AAA3', hidden: true }, { id: 'AAA4' }],
  selected: 1,
  store: { 'ytc.behavior': 'next', 'ytc.membersOn': true },
});
check('a hidden playlist item is skipped', withHidden.includes('/watch?v=AAA4'));

const atEnd = await run({ which: 'collection', items: three, selected: 2, store: { 'ytc.behavior': 'next' } });
check('the end of a playlist falls back to related, like YouTube', atEnd.includes('/watch?v=RELATED001'));

const standaloneEnd = await run({ which: 'standalone', items: three, selected: 2, store: { 'ytpc.behavior': 'next' } });
check('standalone end of playlist falls back as well', standaloneEnd.includes('/watch?v=RELATED001'));

const waitMode = await run({
  which: 'collection',
  items: [{ id: 'AAA1' }, { id: 'AAA2' }, { id: 'AAA3' }, { id: 'AAA4' }],
  selected: 1,
  store: { 'ytc.behavior': 'wait', 'ytc.delay': 3 },
  wait: 3500,
});
check('wait mode still targets the playlist item', waitMode.includes('/watch?v=AAA3'));

const four = [{ id: 'AAA1' }, { id: 'AAA2' }, { id: 'AAA3' }, { id: 'AAA4' }];

const staleWait = await run({
  which: 'collection',
  items: four,
  selected: 1,
  store: { 'ytc.behavior': 'wait', 'ytc.delay': 3 },
  advance: 2,
  wait: 3500,
});
check('collection drops a wait the page already overtook', staleWait === '');

const staleWaitStandalone = await run({
  which: 'standalone',
  items: four,
  selected: 1,
  store: { 'ytpc.behavior': 'wait', 'ytpc.delay': 3 },
  advance: 2,
  wait: 3500,
});
check('standalone drops a wait the page already overtook', staleWaitStandalone === '');

// --- Mix / Playlist pre-end pause interception (prevents YouTube immediate auto-advance) ---

async function runTimeUpdate({
  which,
  url = '/watch?v=AAA2&list=RDtestmix',
  items = three,
  selected = 1,
  store,
  adShowing = false,
  nextButtonHref = '',
  startTime = 206.8,
  duration = 207,
  playerDuration = null,
  advanceTime = false,
  wait = 3400,
}) {
  const html = `<!doctype html><html><body>
    <div id="movie_player"${adShowing ? ' class="ad-showing"' : ''}>
      <video></video>
      <div class="ytp-left-controls">${nextButtonHref ? `<a class="ytp-next-button" href="${nextButtonHref}">next</a>` : ''}</div>
      <div class="ytp-right-controls"></div>
    </div>
    <div id="secondary">
      ${
        items.length
          ? `<ytd-playlist-panel-renderer>
              ${items
                .map(
                  (id, index) =>
                    `<ytd-playlist-panel-video-renderer${index === selected ? ' selected' : ''}>
                      <a id="link-${index}" href="/watch?v=${id.id}&amp;list=RDtestmix">${id.id}</a>
                    </ytd-playlist-panel-video-renderer>`
                )
                .join('')}
            </ytd-playlist-panel-renderer>`
          : ''
      }
      <ytd-watch-next-secondary-results-renderer>
        <ytd-compact-video-renderer><a id="thumbnail" href="/watch?v=RELATED001">related</a></ytd-compact-video-renderer>
      </ytd-watch-next-secondary-results-renderer>
    </div>
  </body></html>`;

  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(html);
  });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;

  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(`no page error (${e.message})`, false));
  await page.goto(`${base}${url}`);
  await page.evaluate(({ seed, startTime, duration, playerDuration, advanceTime }) => {
    const player = document.getElementById('movie_player');
    const video = document.querySelector('video');
    window.__time = startTime;
    window.__paused = false;
    window.__pauseCount = 0;
    window.__playCount = 0;
    window.__t0 = 0;
    Object.defineProperty(video, 'duration', { get: () => duration, configurable: true });
    Object.defineProperty(video, 'currentTime', {
      get: () => (advanceTime && window.__t0 && !window.__paused ? startTime + (performance.now() - window.__t0) / 1000 : window.__time),
      set: (v) => { window.__time = v; },
      configurable: true,
    });
    if (playerDuration !== null) {
      player.getDuration = () => playerDuration;
    }
    player.pauseVideo = () => { window.__paused = true; window.__pauseCount++; };
    Object.defineProperty(video, 'paused', { get: () => window.__paused, configurable: true });
    Object.defineProperty(video, 'ended', { get: () => false, configurable: true });
    Object.defineProperty(video, 'seeking', { get: () => false, configurable: true });
    Object.defineProperty(video, 'playbackRate', { get: () => 1, configurable: true });
    video.pause = () => { window.__paused = true; window.__pauseCount++; };
    video.play = () => { window.__paused = false; window.__playCount++; return Promise.resolve(); };

    window.__clicked = null;
    document.addEventListener(
      'click',
      (e) => {
        const link = e.target.closest('a');
        if (!link) return;
        e.preventDefault();
        window.__clicked = link.href;
      },
      true
    );

    window.__store = { ...seed };
    window.__menu = [];
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = v; };
    window.GM_deleteValue = (k) => { delete window.__store[k]; };
    window.GM_listValues = () => Object.keys(window.__store);
    window.GM_registerMenuCommand = (name, cb) => { window.__menu.push({ name, cb }); return window.__menu.length; };
    window.GM_unregisterMenuCommand = () => {};
    window.GM_info = { script: { version: '5.18' } };
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
  }, { seed: store, startTime, duration, playerDuration, advanceTime });

  await page.addScriptTag({ content: scripts[which] });
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    window.__t0 = performance.now();
    document.querySelector('#movie_player video').dispatchEvent(new Event('timeupdate'));
  });
  await page.waitForTimeout(200);
  const early = await page.evaluate(() => ({
    paused: window.__paused,
    pauseCount: window.__pauseCount,
    playCount: window.__playCount,
    time: window.__time,
    clicked: window.__clicked || '',
  }));
  await page.waitForTimeout(wait);
  const late = await page.evaluate(() => ({
    paused: window.__paused,
    pauseCount: window.__pauseCount,
    playCount: window.__playCount,
    time: window.__time,
    clicked: window.__clicked || '',
  }));
  await ctx.close();
  server.close();
  return { early, late };
}

for (const [which, prefix] of [['collection', 'ytc'], ['standalone', 'ytpc']]) {
  const mixWait = await runTimeUpdate({
    which,
    store: { [`${prefix}.behavior`]: 'wait', [`${prefix}.delay`]: 3 },
  });
  check(`${which} Mix wait pauses before ended and holds`, mixWait.early.paused && mixWait.early.clicked === '');
  check(`${which} Mix wait advances after 3s delay`, mixWait.late.clicked.includes('/watch?v=AAA3'));

  const mixStop = await runTimeUpdate({
    which,
    store: { [`${prefix}.behavior`]: 'stop' },
    wait: 300,
  });
  check(`${which} Mix stop pauses before ended and stays stopped`, mixStop.early.paused && mixStop.late.clicked === '');

  const mixLoop = await runTimeUpdate({
    which,
    store: { [`${prefix}.behavior`]: 'loop' },
    wait: 300,
  });
  check(`${which} Mix loop rewinds and replays without advancing`, mixLoop.early.time === 0 && mixLoop.early.playCount > 0 && mixLoop.late.clicked === '');

  const mixAd = await runTimeUpdate({
    which,
    adShowing: true,
    store: { [`${prefix}.behavior`]: 'wait', [`${prefix}.delay`]: 3 },
    wait: 300,
  });
  check(`${which} ignores timeupdate while an ad is showing`, !mixAd.early.paused && mixAd.late.clicked === '');

  const collapsedPanel = await runTimeUpdate({
    which,
    items: [],
    nextButtonHref: '/watch?v=MIXNEXT&list=RDtestmix',
    store: { [`${prefix}.behavior`]: 'next' },
    wait: 300,
  });
  check(`${which} falls back to player next button when playlist panel is collapsed`, collapsedPanel.late.clicked.includes('/watch?v=MIXNEXT'));

  const singleVideo = await runTimeUpdate({
    which,
    url: '/watch?v=SINGLE1',
    items: [],
    store: { [`${prefix}.behavior`]: 'wait', [`${prefix}.delay`]: 3 },
    wait: 300,
  });
  check(`${which} does not pause early on standalone videos`, !singleVideo.early.paused && singleVideo.early.pauseCount === 0);

  const sparseTimer = await runTimeUpdate({
    which,
    startTime: 198.5,
    duration: 201,
    playerDuration: 200,
    advanceTime: true,
    store: { [`${prefix}.behavior`]: 'wait', [`${prefix}.delay`]: 3 },
    wait: 4400,
  });
  check(`${which} arms precision pre-end timer when timeupdate is sparse and player duration is shorter`, !sparseTimer.early.paused && sparseTimer.late.paused && sparseTimer.late.clicked.includes('/watch?v=AAA3'));
}

await browser.close();
console.log(failures ? `\n${failures} failure(s)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
