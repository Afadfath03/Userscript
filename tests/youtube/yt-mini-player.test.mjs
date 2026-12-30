// Mini Player: the playing video moves to a corner while scrolling, and everything is put back
import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const COLLECTION = readFileSync(scriptPath('youtube-custom-collection.user.js'), 'utf8');

const FIXTURE = `<!doctype html><html><head><style>
  body{margin:0;height:4000px} #player-container{width:900px;height:500px} #movie_player{position:relative;width:100%;height:100%;border-radius:12px;overflow:hidden}
  .ytp-progress-bar-container{position:absolute;left:12px;right:12px;bottom:48px;height:6px}
  .ytp-chrome-bottom{position:absolute;left:12px;right:12px;bottom:0;height:48px} .ytp-right-controls{position:absolute;right:0;height:48px;display:flex}
</style></head><body>
  <input id="field"><div id="place"><div id="player-container"><div id="movie_player"><video></video>
    <div class="ytp-popup" style="position:absolute;top:0;left:0;width:60px;height:60px"></div>
    <div class="ytp-progress-bar-container"><div class="ytp-progress-bar"></div></div>
    <div class="ytp-chrome-bottom"><div class="ytp-right-controls"><button class="ytp-button ytp-settings-button">Settings</button></div></div>
  </div></div></div><a id="below" href="#x">below</a>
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
const stubs = (seed) => {
  window.__store = { ...seed };
  window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
  window.GM_setValue = (k, v) => { window.__store[k] = v; };
  window.GM_deleteValue = (k) => { delete window.__store[k]; };
  window.GM_listValues = () => Object.keys(window.__store);
  window.GM_registerMenuCommand = () => 1;
  window.GM_unregisterMenuCommand = () => {};
  window.GM_info = { script: { version: '8' } };
  window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
};
const change = (page, key, value) => page.evaluate(([k, v]) => {
  window.__store[k] = v;
  document.dispatchEvent(new CustomEvent('ytc-change'));
}, [key, value]);

async function open(store = {}, { path = '/watch?v=first000001', size = [1200, 800], audio = 'ok' } = {}) {
  const ctx = await browser.newContext({ viewport: { width: size[0], height: size[1] } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(`no page error (${e.message})`, false));
  await page.addInitScript(stubs, store);
  await page.goto(base + path);
  await page.evaluate((audioMode) => {
    const v = document.querySelector('video');
    const player = document.getElementById('movie_player');
    const s = { paused: false, rate: 1, level: 50, muted: false, own: 0 };
    window.__s = s;
    Object.defineProperty(v, 'paused', { get: () => s.paused });
    Object.defineProperty(v, 'playbackRate', { get: () => s.rate, set: (x) => { s.rate = x; } });
    v.play = () => { s.paused = false; v.dispatchEvent(new Event('playing')); return Promise.resolve(); };
    v.pause = () => { s.paused = true; v.dispatchEvent(new Event('pause')); };
    // The live player hides the browser's own two behind its player functions
    Object.assign(player, { addEventListener: () => {}, removeEventListener: () => {}, getVolume: () => s.level, setVolume: (x) => { s.level = x; s.own++; }, isMuted: () => s.muted, unMute: () => { s.muted = false; } });
    // Remembers how the sound is routed instead of making any
    const node = (name) => ({ name, to: null, connect(x) { this.to = x; return x; }, disconnect() { this.to = null; } });
    window.__audio = null;
    window.AudioContext = class {
      constructor() { this.state = 'running'; this.destination = node('out'); }
      resume() { this.state = 'running'; return Promise.resolve(); }
      close() {}
      createMediaElementSource() { if (audioMode === 'taken') throw new DOMException('taken', 'InvalidStateError'); window.__audio = { source: node('source') }; return window.__audio.source; }
      createGain() { window.__audio.gain = Object.assign(node('gain'), { gain: { value: 1 } }); return window.__audio.gain; }
      createDynamicsCompressor() { return Object.assign(node('limiter'), Object.fromEntries(['threshold', 'knee', 'ratio', 'attack', 'release'].map((k) => [k, { value: 0 }]))); }
    };
    window.__keys = 0;
    document.addEventListener('keydown', (e) => { if (e.key !== 'Shift') window.__keys++; });
    window.__to = (path) => { document.dispatchEvent(new Event('yt-navigate-start')); history.pushState({}, '', path); document.dispatchEvent(new Event('yt-navigate-finish')); };
  }, audio);
  await page.addScriptTag({ content: COLLECTION });
  await page.waitForTimeout(100);
  return { ctx, page };
}
const has = (page, sel) => page.evaluate((s) => Boolean(document.querySelector(s)), sel);
const s = (page) => page.evaluate(() => window.__s);
const ad = (page, on) => page.evaluate((x) => { document.getElementById('movie_player').classList.toggle('ad-showing', x); }, on);
const settle = (page, ms = 80) => page.waitForTimeout(ms);
const ON = { 'ytc.miniOn': true };
const mini = (page) => has(page, '[data-ytc-mini]');
const scroll = async (page, y) => { await page.evaluate((v) => window.scrollTo(0, v), y); await settle(page, 200); };
const rect = (page, sel = '#movie_player') => page.evaluate((q) => { const r = document.querySelector(q).getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), left: Math.round(r.left), right: Math.round(innerWidth - r.right), bottom: Math.round(innerHeight - r.bottom) }; }, sel);
const height = (page) => page.evaluate(() => document.documentElement.scrollHeight + ' ' + document.getElementById('below').offsetTop);

const tests = {
  async 'layers'() {
    const { ctx, page } = await open(ON);
    // Theater mode on the live page: the player is in a layer of its own, and the sidebar comes after it
    await page.evaluate(() => {
      document.getElementById('place').style.cssText = 'position:relative;z-index:0';
      const side = document.createElement('div');
      side.id = 'side';
      side.style.cssText = 'position:absolute;inset:0;top:600px;height:3000px;z-index:0;background:#fff';
      document.body.append(side);
    });
    await scroll(page, 1200);
    check('theater mode: the sidebar does not cover it', await page.evaluate(() => { const r = document.querySelector('[data-ytc-mini]').getBoundingClientRect(); return Boolean(document.elementFromPoint(r.left + 150, r.top + 150).closest('#movie_player')); }));
    await scroll(page, 0);
    await page.evaluate(() => {
      document.getElementById('place').style.cssText = 'position:relative;view-transition-name:player';
      document.getElementById('side').style.cssText += ';z-index:auto;view-transition-name:side';
    });
    await scroll(page, 1200);
    check('theater mode: nor when the layers come from view transition names', await page.evaluate(() => { const r = document.querySelector('[data-ytc-mini]').getBoundingClientRect(); return Boolean(document.elementFromPoint(r.left + 150, r.top + 150).closest('#movie_player')); }));
    await scroll(page, 0);
    await page.evaluate(() => { document.getElementById('place').style.cssText = 'position:relative;z-index:0'; });
    check('theater mode: the layer is put back', !(await has(page, '[data-ytc-mini-up]')) && (await page.evaluate(() => getComputedStyle(document.getElementById('place')).zIndex)) === '0');
    await ctx.close();
  },
  async 'off'() {
    const { ctx, page } = await open();
    await scroll(page, 1200);
    check('off by default', !(await mini(page)));
    await change(page, 'ytc.miniOn', true);
    check('switched on while scrolled down: it appears', await mini(page));
    await change(page, 'ytc.miniOn', false);
    check('switched off: everything is put back', !(await mini(page)) && !(await has(page, '#ytc-mini-bar, #ytc-mini-style, [data-ytc-mini-place]')));
    await ctx.close();
  },
  async 'there and back'() {
    const { ctx, page } = await open(ON);
    const start = JSON.stringify(await rect(page));
    const markup = await page.evaluate(() => ['place', 'player-container'].map((id) => document.getElementById(id).getAttribute('style') || '').join('|'));
    const page0 = await height(page);
    await page.evaluate(() => { window.__resizes = 0; window.addEventListener('resize', () => { window.__resizes++; }); });
    await scroll(page, 300);
    check('half out of view: nothing yet', !(await mini(page)));
    await scroll(page, 1200);
    const r = await rect(page);
    check('out of view: 400x225 in the bottom right corner', (await mini(page)) && r.w === 400 && r.h === 225 && r.right === 16 && r.bottom === 16, JSON.stringify(r));
    check('the page keeps its height, and the player hears about its size', (await height(page)) === page0 && (await page.evaluate(() => window.__resizes)) >= 1);
    check('the right controls are hidden', await page.evaluate(() => getComputedStyle(document.querySelector('.ytp-right-controls')).display === 'none'));
    await page.evaluate(() => document.querySelector('video').pause());
    await scroll(page, 1300);
    check('paused in the corner: it stays', await mini(page));
    await scroll(page, 0);
    check('scrolled up: the player is exactly as it was', !(await mini(page)) && JSON.stringify(await rect(page)) === start && (await height(page)) === page0 && (await page.evaluate(() => ['place', 'player-container'].map((id) => document.getElementById(id).getAttribute('style') || '').join('|'))) === markup);
    await scroll(page, 1200);
    check('paused before scrolling: it does not appear', !(await mini(page)));
    await page.evaluate(() => document.querySelector('video').play());
    await settle(page, 200);
    check('started while scrolled down: it appears', await mini(page));
    await ctx.close();
  },
  async 'buttons'() {
    const { ctx, page } = await open(ON);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await scroll(page, 1200);
    await page.getByRole('button', { name: 'Back to video' }).click();
    await settle(page, 200);
    check('Back to video scrolls up', (await page.evaluate(() => scrollY)) === 0 && !(await mini(page)));
    await scroll(page, 1200);
    await page.getByRole('button', { name: 'Close mini player' }).click();
    await scroll(page, 0);
    await scroll(page, 1200);
    check('Close keeps it away for this video', !(await mini(page)));
    await page.evaluate(() => window.__to('/watch?v=second00001'));
    await scroll(page, 1300);
    check('the next video has it again', await mini(page));
    await page.evaluate(() => window.__to('/'));
    check('another page: put back before the player moves', !(await mini(page)) && !(await has(page, '#ytc-mini-bar')));
    await ctx.close();
  },
  async 'sizes'() {
    const { ctx, page } = await open({ ...ON, 'ytc.miniSize': 'small', 'ytc.miniCorner': 'left' });
    await scroll(page, 1200);
    let r = await rect(page);
    check('Small, bottom left', r.w === 320 && r.h === 180 && r.left === 16);
    await change(page, 'ytc.miniSize', 'large');
    r = await rect(page);
    check('Large at once', r.w === 480 && r.h === 270);
    await page.setViewportSize({ width: 700, height: 800 });
    await settle(page, 200);
    r = await rect(page);
    check('never wider than 45% of the window', r.w === 315, r.w);
    await scroll(page, 0);
    await page.evaluate(() => { const v = document.querySelector('video'); Object.defineProperty(v, 'videoWidth', { get: () => 1080 }); Object.defineProperty(v, 'videoHeight', { get: () => 1920 }); });
    await page.setViewportSize({ width: 1200, height: 800 });
    await change(page, 'ytc.miniSize', 'medium');
    await scroll(page, 1200);
    r = await rect(page);
    check('a tall video keeps its shape', r.w === 225 && r.h === 400, JSON.stringify(r));
    await ctx.close();
  },
  async 'with the rest'() {
    const { ctx, page } = await open({ ...ON, 'ytc.loopOn': true, 'ytc.boostOn': true, 'ytc.cinemaOn': true });
    await page.locator('#ytc-loop-btn').click();
    await scroll(page, 1200);
    check('an open Section Loop panel closes', (await mini(page)) && !(await has(page, '#ytc-loop-pop')));
    await scroll(page, 0);
    await page.locator('#ytc-vf-btn').click();
    await scroll(page, 1200);
    check('Video Filter closes', !(await has(page, '#ytc-vf-popover')));
    await scroll(page, 0);
    await page.locator('#ytc-boost-btn').click();
    await scroll(page, 1200);
    check('the booster panel closes', !(await has(page, '#ytc-boost-pop')));
    await scroll(page, 0);
    await page.locator('#ytc-cinema-btn').click();
    await scroll(page, 1200);
    check('cinema mode ends', (await mini(page)) && !(await has(page, '#ytc-cinema')));
    await page.evaluate(() => { const other = document.createElement('div'); document.body.prepend(other); other.append(document.getElementById('player-container')); });
    await scroll(page, 1210);
    check('a player that YouTube moves to another layout is followed', await page.evaluate(() => document.querySelectorAll('#ytc-mini-bar').length <= 1 && document.querySelectorAll('[data-ytc-mini-place]').length <= 1));
    await ctx.close();
  },
};

await Promise.all(Object.entries(tests).map(async ([name, run]) => {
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
