// Section Loop: setting, typing, swapping and clearing a loop, the jump itself, and its order with autoplay
import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const COLLECTION = readFileSync(scriptPath('youtube-custom-collection.user.js'), 'utf8');
const FIXTURE = `<!doctype html><html><head><style>
  body{margin:0} #movie_player{position:relative;width:900px;height:500px}
  .ytp-progress-bar-container{position:absolute;left:12px;right:12px;bottom:48px;height:6px}
  .ytp-progress-bar{position:absolute;inset:0}
  .ytp-chrome-bottom{position:absolute;left:12px;right:12px;bottom:0;height:48px}
  .ytp-right-controls{position:absolute;right:0;height:48px;display:flex}
</style></head><body>
  <input id="search-box" type="text">
  <div id="movie_player"><video id="v"></video>
    <div class="ytp-chrome-bottom"><div class="ytp-right-controls">
      <button class="ytp-button ytp-settings-button">Settings</button></div></div>
    <div class="ytp-progress-bar-container"><div class="ytp-progress-bar"></div></div>
  </div>
  <ytd-playlist-panel-renderer>
    <ytd-playlist-panel-video-renderer selected><a href="/watch?v=vidLOOP0001&list=PLx">1</a></ytd-playlist-panel-video-renderer>
    <ytd-playlist-panel-video-renderer><a href="/watch?v=vidLOOP0002&list=PLx">2</a></ytd-playlist-panel-video-renderer>
  </ytd-playlist-panel-renderer>
  <button id="outside">outside</button>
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
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${extra !== '' ? ` (${extra})` : ''}`);
  if (!ok) failures++;
};

async function setup(store = {}, { query = '?v=vidLOOP0001', duration = 100 } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 700 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(`no page error (${e.message})`, false));
  await page.addInitScript((seed) => {
    window.__store = { ...seed };
    window.__menu = [];
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = v; };
    window.GM_deleteValue = (k) => { delete window.__store[k]; };
    window.GM_listValues = () => Object.keys(window.__store);
    window.GM_registerMenuCommand = (name, cb) => { window.__menu.push({ name, cb }); return window.__menu.length; };
    window.GM_unregisterMenuCommand = () => {};
    window.GM_info = { script: { version: '8.34' } };
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
  }, store);
  await page.goto(`${base}/watch${query}`);
  // A video with a real clock: it plays, seeks, ends and reports its time four times a second
  await page.evaluate((length) => {
    const v = document.getElementById('v');
    const s = { at: 0, since: 0, paused: true, rate: 1, ended: false, max: 0, jumps: [], length };
    window.__v = s;
    const now = () => (s.paused ? s.at : Math.min(s.length, s.at + ((performance.now() - s.since) / 1000) * s.rate));
    const fire = (type) => v.dispatchEvent(new Event(type));
    const def = (key, get, set) => Object.defineProperty(v, key, { configurable: true, get, set });
    def('duration', () => s.length);
    def('paused', () => s.paused);
    def('ended', () => s.ended);
    def('seeking', () => false);
    def('playbackRate', () => s.rate, (x) => { s.at = now(); s.since = performance.now(); s.rate = x; fire('ratechange'); });
    def('currentTime', now, (x) => {
      s.jumps.push([Number(now().toFixed(3)), x]);
      s.at = Math.max(0, Math.min(s.length, x));
      s.since = performance.now();
      s.ended = false;
      fire('seeking');
      setTimeout(() => fire('seeked'), 0);
    });
    v.play = () => { s.at = now(); s.since = performance.now(); s.paused = false; s.ended = false; fire('play'); fire('playing'); return Promise.resolve(); };
    v.pause = () => { s.at = now(); s.paused = true; fire('pause'); };
    setInterval(() => {
      if (s.paused) return;
      fire('timeupdate');
      if (now() >= s.length) {
        s.at = s.length;
        s.paused = true;
        s.ended = true;
        fire('pause');
        fire('ended');
      }
    }, 250);
    window.__clicked = [];
    document.addEventListener('click', (e) => {
      const link = e.target.closest('a');
      if (!link) return;
      e.preventDefault();
      window.__clicked.push(link.getAttribute('href'));
    }, true);
    window.__hostKeys = 0;
    document.addEventListener('keydown', (e) => { if (e.key !== 'Shift') window.__hostKeys++; });
    window.__go = (at, play = true) => {
      v.pause();
      v.currentTime = at;
      s.jumps.length = 0;
      if (play) v.play();
    };
  }, duration);
  await page.addScriptTag({ content: COLLECTION });
  await page.waitForTimeout(150);
  return { ctx, page };
}

const ON = { 'ytc.loopOn': true };
const has = (page, sel) => page.evaluate((s) => Boolean(document.querySelector(s)), sel);
const jumps = (page) => page.evaluate(() => window.__v.jumps);
const time = (page) => page.evaluate(() => document.getElementById('v').currentTime);
const toast = (page) => page.evaluate(() => document.getElementById('ytc-loop-toast')?.textContent || '');
const state = (page) => page.locator('.ytc-loop-state').textContent();
const box = (page, side) => page.locator(`#ytc-loop-${side}`);
async function type(page, side, text) {
  await box(page, side).fill(text);
  await box(page, side).press('Enter');
}
const go = (page, at, play) => page.evaluate(([a, p]) => window.__go(a, p), [at, play]);
const open = (page) => page.locator('#ytc-loop-btn').click();
const change = (page, key, value) => page.evaluate(([k, v]) => {
  window.__store[k] = v;
  document.dispatchEvent(new CustomEvent('ytc-change'));
}, [key, value]);

const tests = {
  async 'default off'() {
    const { ctx, page } = await setup();
    check('off by default: no button and no style', !(await has(page, '#ytc-loop-btn, #ytc-loop-style')));
    await page.keyboard.press('Shift+L');
    check('off by default: the shortcut does nothing', (await toast(page)) === '' && (await page.evaluate(() => window.__hostKeys)) > 0);
    await page.evaluate(() => window.__menu[0].cb());
    const panel = page.locator('#ytc-panel');
    await panel.getByRole('button', { name: /Playback Custom/ }).click();
    const row = panel.getByRole('button', { name: /Section Loop/ });
    check('settings: the row reads Off', (await row.textContent()).includes('Off'));
    await row.click();
    const switches = panel.locator('button[aria-pressed]');
    check('settings: three switches, the last two greyed out', (await switches.count()) === 3 && (await switches.nth(1).isDisabled()) && (await switches.nth(2).isDisabled()));
    await switches.first().click();
    await page.waitForTimeout(80);
    check('settings: turning it on adds the button and frees the switches', (await has(page, '#ytc-loop-btn')) && (await switches.nth(1).isEnabled()));
    await ctx.close();
  },

  async 'panel'() {
    const { ctx, page } = await setup({ ...ON, 'ytc.screenshotOn': true });
    check('button: left of the screenshot button', await page.evaluate(() => document.getElementById('ytc-loop-btn').nextElementSibling?.id === 'ytc-shot-btn'));
    check('button: name and tooltip', await page.evaluate(() => {
      const b = document.getElementById('ytc-loop-btn');
      return b.getAttribute('aria-label') === 'Section Loop' && b.title === 'Loop a section (Shift+L)' && b.getAttribute('aria-expanded') === 'false';
    }));
    await go(page, 30, false);
    await open(page);
    check('panel: opens inside the player, state Off, Clear disabled', (await state(page)) === 'Off' && (await page.locator('.ytc-loop-clear').isDisabled()) &&
      await page.evaluate(() => {
        const p = document.getElementById('ytc-loop-pop').getBoundingClientRect();
        const m = document.getElementById('movie_player').getBoundingClientRect();
        const bar = document.querySelector('.ytp-progress-bar-container').getBoundingClientRect();
        return p.left >= m.left && p.right <= m.right && p.top >= m.top && p.bottom <= bar.top;
      }));
    await type(page, 'start', '0:20');
    check('panel: only the start is set, state Set end', (await state(page)) === 'Set end' && !(await page.evaluate(() => document.getElementById('ytc-loop-btn').classList.contains('is-on'))));
    await type(page, 'end', '40');
    check('panel: both set, the loop is on', (await state(page)) === 'On' && (await box(page, 'end').inputValue()) === '0:40');
    check('marks: a band and two ticks, no clicks taken', await page.evaluate(() => {
      const m = document.getElementById('ytc-loop-marks');
      const band = m.querySelector('.ytc-loop-band');
      return m.querySelectorAll('.ytc-loop-tick').length === 2 && band.style.left === '20%' && band.style.width === '20%' && getComputedStyle(m).pointerEvents === 'none';
    }));
    check('button: says it is on', (await page.locator('#ytc-loop-btn').getAttribute('aria-label')) === 'Section Loop, on from 0:20 to 0:40');
    check('panel: a time inside the part does not move the video', (await time(page)) === 30);
    await type(page, 'end', '10');
    check('panel: an end before the start swaps them', (await box(page, 'start').inputValue()) === '0:10' && (await box(page, 'end').inputValue()) === '0:20');
    await type(page, 'end', '10');
    check('panel: less than a second apart is refused with a message', (await box(page, 'end').inputValue()) === '0:20' && (await toast(page)).includes('1 second'));
    await type(page, 'end', 'abc');
    check('panel: unreadable text brings the old time back', (await box(page, 'end').inputValue()) === '0:20');
    await type(page, 'end', '9:00');
    check('panel: past the end of the video becomes its end', (await box(page, 'end').inputValue()) === '1:40');
    const before = await page.evaluate(() => window.__hostKeys);
    await box(page, 'start').press('k');
    check('panel: keys do not reach the page', (await page.evaluate(() => window.__hostKeys)) === before);
    await page.locator('.ytc-loop-clear').click();
    check('panel: Clear empties both and removes the marks', (await state(page)) === 'Off' && (await box(page, 'start').inputValue()) === '' && !(await has(page, '#ytc-loop-marks')));
    await go(page, 12.3, false);
    await page.getByRole('button', { name: 'Set to now: start' }).click();
    check('panel: Set to now uses the current time', (await box(page, 'start').inputValue()) === '0:12');
    await page.locator('#v').click({ force: true, position: { x: 5, y: 5 } }).catch(() => {});
    check('panel: a press on the player keeps it open', await has(page, '#ytc-loop-pop'));
    await page.locator('.ytc-loop-close').focus();
    await page.keyboard.press('Escape');
    check('panel: Escape closes it and returns to the button', !(await has(page, '#ytc-loop-pop')) && (await page.evaluate(() => document.activeElement.id)) === 'ytc-loop-btn');
    await open(page);
    await page.evaluate(() => document.getElementById('outside').click());
    check('panel: a click made by a script keeps it open', await has(page, '#ytc-loop-pop'));
    await page.locator('#outside').click();
    check('panel: a press outside the player closes it', !(await has(page, '#ytc-loop-pop')));
    await open(page);
    await page.locator('#ytc-vf-btn').click();
    check('panel: Video Filter replaces it', !(await has(page, '#ytc-loop-pop')) && (await has(page, '#ytc-vf-popover')));
    await open(page);
    check('panel: it replaces Video Filter', (await has(page, '#ytc-loop-pop')) && !(await has(page, '#ytc-vf-popover')));
    await ctx.close();
  },

  async 'long video'() {
    const { ctx, page } = await setup(ON, { duration: 7200 });
    await go(page, 5, false);
    await open(page);
    await type(page, 'start', '1:02:03');
    check('long video: hours are read and shown', (await box(page, 'start').inputValue()) === '1:02:03');
    await ctx.close();
  },

  ...Object.fromEntries([0.5, 1, 2].map((rate) => [`jump at ${rate}x`, async () => {
    const { ctx, page } = await setup(ON);
    await go(page, 20, false);
    await open(page);
    await type(page, 'start', '20');
    await type(page, 'end', '22');
    await page.evaluate((r) => { document.getElementById('v').playbackRate = r; }, rate);
    await go(page, 21, true);
    await page.waitForTimeout(1000 / rate + 500);
    const [first] = await jumps(page);
    check(`jump: at ${rate}x it returns to the start within 0.15s of the end`, Boolean(first) && first[1] === 20 && first[0] >= 21.97 && first[0] <= 22.15, JSON.stringify(first));
    check(`jump: at ${rate}x it keeps playing at the same speed`, await page.evaluate((r) => !window.__v.paused && window.__v.rate === r, rate));
    await ctx.close();
  }])),

  async 'seek outside'() {
    const { ctx, page } = await setup(ON);
    await go(page, 20, false);
    await open(page);
    await type(page, 'start', '20');
    await type(page, 'end', '22');
    await go(page, 50, true);
    await page.waitForTimeout(900);
    check('seek past the end: the video plays on', (await jumps(page)).length === 0 && (await time(page)) > 50.5);
    await go(page, 21.5, true);
    await page.waitForTimeout(900);
    check('back inside the part: the loop works again', (await jumps(page))[0]?.[1] === 20);
    await go(page, 99, true);
    await page.waitForTimeout(1300);
    check('played on to the end of the video: back to the start', (await jumps(page))[0]?.[1] === 20 && (await page.evaluate(() => !window.__v.paused)));
    await ctx.close();
  },

  async 'shortcut'() {
    const { ctx, page } = await setup(ON);
    await go(page, 10, false);
    const keys = await page.evaluate(() => window.__hostKeys);
    await page.keyboard.press('Shift+L');
    check('shortcut: first press sets the start', (await toast(page)) === 'Loop start 0:10');
    await go(page, 15, true);
    await page.keyboard.press('Shift+L');
    check('shortcut: second press starts the loop', (await toast(page)) === 'Looping 0:10 to 0:15');
    await page.waitForTimeout(50);
    check('shortcut: and goes back to the start', (await time(page)) < 11);
    await page.keyboard.press('Shift+L');
    check('shortcut: third press clears', (await toast(page)) === 'Loop cleared' && !(await has(page, '#ytc-loop-marks')));
    check('shortcut: the page does not get the key', (await page.evaluate(() => window.__hostKeys)) === keys);
    await page.keyboard.press('l');
    check('shortcut: a plain l still reaches the page', (await page.evaluate(() => window.__hostKeys)) === keys + 1);
    await page.waitForTimeout(2100);
    await page.locator('#search-box').focus();
    await page.keyboard.press('Shift+L');
    check('shortcut: ignored while typing', (await toast(page)) === '' && (await page.locator('#search-box').inputValue()) === 'L');
    await page.evaluate(() => document.activeElement.blur());
    await change(page, 'ytc.loopHotkey', false);
    await page.keyboard.press('Shift+L');
    check('shortcut: off with its own switch, the button stays', (await toast(page)) === '' && (await has(page, '#ytc-loop-btn')));
    await change(page, 'ytc.loopHotkey', true);
    await change(page, 'ytc.loopButton', false);
    check('button: off with its own switch', !(await has(page, '#ytc-loop-btn')));
    await page.keyboard.press('Shift+L');
    check('shortcut: works without the button', (await toast(page)).startsWith('Loop start'));
    await ctx.close();
  },

  async 'other video, ads, live, off'() {
    const { ctx, page } = await setup(ON);
    const loopOn = async () => {
      await go(page, 20, false);
      if (!(await has(page, '#ytc-loop-pop'))) await open(page);
      await type(page, 'start', '20');
      await type(page, 'end', '22');
    };
    await loopOn();
    await page.evaluate(() => document.getElementById('movie_player').classList.add('ad-showing'));
    await go(page, 21.5, true);
    await page.waitForTimeout(900);
    check('ad: nothing jumps, Set to now is disabled, no marks', (await jumps(page)).length === 0 && (await page.getByRole('button', { name: 'Set to now: end' }).isDisabled()) && !(await has(page, '#ytc-loop-marks')));
    await page.evaluate(() => document.getElementById('movie_player').classList.remove('ad-showing'));
    await go(page, 21.5, true);
    await page.waitForTimeout(900);
    check('after the ad: the loop goes on', (await jumps(page))[0]?.[1] === 20 && (await has(page, '#ytc-loop-marks')));

    await page.evaluate(() => document.dispatchEvent(new CustomEvent('ytc-buffer-recovered')));
    check('Buffer Recovery of the same video keeps the loop', (await state(page)) === 'On');

    await page.evaluate(() => {
      history.pushState({}, '', '/watch?v=vidLOOP0002');
      document.dispatchEvent(new Event('yt-navigate-finish'));
    });
    check('another video: the loop is cleared', (await state(page)) === 'Off' && !(await has(page, '#ytc-loop-marks')));
    await go(page, 21.5, true);
    await page.waitForTimeout(700);
    check('another video: nothing jumps', (await jumps(page)).length === 0);

    await loopOn();
    await change(page, 'ytc.playbackOn', false);
    check('module off: button, panel, marks and style are gone', !(await has(page, '#ytc-loop-btn, #ytc-loop-pop, #ytc-loop-marks, #ytc-loop-style')));
    await go(page, 21.5, true);
    await page.waitForTimeout(700);
    check('module off: nothing jumps', (await jumps(page)).length === 0);
    await change(page, 'ytc.playbackOn', true);
    check('module on again: the button is back, without the old loop', (await has(page, '#ytc-loop-btn')) && !(await has(page, '#ytc-loop-marks')));

    await loopOn();
    await page.evaluate(() => {
      history.pushState({}, '', '/');
      document.dispatchEvent(new Event('yt-navigate-finish'));
    });
    check('watch page left: everything is gone', !(await has(page, '#ytc-loop-btn, #ytc-loop-pop, #ytc-loop-marks')));

    await page.evaluate(() => {
      history.pushState({}, '', '/watch?v=vidLIVE0001');
      const live = document.createElement('div');
      live.className = 'ytp-live';
      document.getElementById('movie_player').append(live);
      document.dispatchEvent(new Event('yt-navigate-finish'));
    });
    check('live stream: no button', !(await has(page, '#ytc-loop-btn')));
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('Shift+L');
    check('live stream: the shortcut says why', (await toast(page)).includes('Live streams'));
    await ctx.close();
  },

  ...Object.fromEntries([['a single video', '?v=vidLOOP0001'], ['a playlist', '?v=vidLOOP0001&list=PLx']].map(([name, query]) => [`autoplay in ${name}`, async () => {
    const { ctx, page } = await setup({ ...ON, 'ytc.behavior': 'next' }, { query });
    await go(page, 90, false);
    await open(page);
    await type(page, 'start', '97');
    await type(page, 'end', '100');
    await go(page, 98.5, true);
    await page.waitForTimeout(2300);
    const seen = await page.evaluate(() => ({ jumps: window.__v.jumps, clicked: window.__clicked, paused: window.__v.paused }));
    check(`autoplay in ${name}: a part at the very end loops instead of Next immediately`, seen.jumps[0]?.[1] === 97 && seen.clicked.length === 0 && !seen.paused, JSON.stringify(seen));
    // A late timer can still let the video end
    await page.evaluate(() => {
      const v = document.getElementById('v');
      window.__v.jumps.length = 0;
      v.pause();
      window.__v.at = 100;
      window.__v.ended = true;
      v.dispatchEvent(new Event('ended'));
    });
    await page.waitForTimeout(150);
    const late = await page.evaluate(() => ({ jumps: window.__v.jumps, clicked: window.__clicked, paused: window.__v.paused }));
    check(`autoplay in ${name}: an ended video goes back to the start and plays`, late.jumps.length === 1 && late.jumps[0][1] === 97 && late.clicked.length === 0 && !late.paused, JSON.stringify(late));
    if (query.includes('list')) {
      await page.locator('.ytc-loop-clear').click();
      await go(page, 98.5, true);
      await page.waitForTimeout(2000);
      check(`autoplay in ${name}: after Clear, Next immediately works as before`, (await page.evaluate(() => window.__clicked.join())).includes('vidLOOP0002'));
    }
    await ctx.close();
  }])),
};

const wanted = process.argv[2];
await Promise.all(Object.entries(tests).filter(([name]) => !wanted || name.includes(wanted)).map(async ([name, run]) => {
  try {
    await run();
  } catch (e) {
    check(`${name}: ran to the end (${e.message.split('\n')[0]})`, false);
  }
}));
await browser.close();
server.close();
console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
