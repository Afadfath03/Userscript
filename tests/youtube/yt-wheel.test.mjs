// Speed and volume with the wheel, the speed step and limit, and the value shown on the player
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
// One wheel event on the player; returns whether the page was kept from scrolling
const wheel = async (page, deltaY, { ctrl = false, on = 'video', mode = 0, times = 1, gap = 45, ...keys } = {}) => {
  let blocked = false;
  for (let i = 0; i < times; i++) {
    blocked = await page.evaluate(([d, c, sel, m, k]) => {
      const e = new WheelEvent('wheel', { deltaY: d, deltaMode: m, ctrlKey: c, bubbles: true, cancelable: true, ...k });
      document.querySelector(sel).dispatchEvent(e);
      return e.defaultPrevented;
    }, [deltaY, ctrl, on, mode, keys]);
    await page.waitForTimeout(gap);
  }
  return blocked;
};
const shown = (page) => page.evaluate(() => { const b = document.getElementById('ytc-value')?.firstChild; return b && b.style.visibility === 'visible' ? b.textContent : ''; });
const BOTH = { 'ytc.wheelSpeed': true, 'ytc.wheelVolume': true };

const tests = {
  async 'off'() {
    const { ctx, page } = await open();
    check('off by default: the wheel scrolls the page', !(await wheel(page, -100)) && !(await wheel(page, -100, { ctrl: true })) && (await s(page)).rate === 1 && (await s(page)).level === 50);
    await change(page, 'ytc.wheelVolume', true);
    check('volume only: Ctrl + wheel still zooms the browser', (await wheel(page, -100)) && !(await wheel(page, -100, { ctrl: true })));
    await change(page, 'ytc.playbackOn', false);
    check('Playback Custom off: the wheel is free again', !(await wheel(page, -100)));
    await ctx.close();
  },
  async 'speed'() {
    const { ctx, page } = await open({ ...BOTH, 'ytc.speedStep': 0.05 });
    check('speed: one notch is one step, and the browser does not zoom', (await wheel(page, -100, { ctrl: true })) && (await s(page)).rate === 1.05);
    check('speed: the value is shown', (await shown(page)) === '1.05x');
    await wheel(page, -100, { ctrl: true, times: 6 });
    check('speed: 1.35x in seven notches', (await s(page)).rate === 1.35, (await s(page)).rate);
    await settle(page, 500);
    check('speed: read out once at the end', (await page.evaluate(() => document.querySelector('#ytc-value [role="status"]').textContent)) === '1.35x');
    await settle(page, 600);
    check('speed: the value goes away', (await shown(page)) === '');
    await wheel(page, 100, { ctrl: true });
    check('speed: down is slower', (await s(page)).rate === 1.3);
    await change(page, 'ytc.speedStep', 0.25);
    await wheel(page, -100, { ctrl: true, times: 5 });
    check('speed: ends at 2x by default', (await s(page)).rate === 2);
    await change(page, 'ytc.speedMax', 4);
    await wheel(page, -100, { ctrl: true, times: 12 });
    check('speed: up to 4x when chosen', (await s(page)).rate === 4);
    await change(page, 'ytc.speedMax', 2);
    await wheel(page, -100, { ctrl: true });
    check('speed: going faster above the limit does not slow down', (await s(page)).rate === 4);
    await wheel(page, 100, { ctrl: true });
    check('speed: going slower comes back under it', (await s(page)).rate === 2);
    await wheel(page, 100, { ctrl: true, times: 12 });
    check('speed: ends at 0.25x', (await s(page)).rate === 0.25);
    await ad(page, true);
    check('speed: not during ads, and still no zoom', (await wheel(page, -100, { ctrl: true })) && (await s(page)).rate === 0.25);
    await ctx.close();
  },
  async 'keys'() {
    const { ctx, page } = await open({ 'ytc.hotkeys': true });
    await page.keyboard.press(']');
    check('keys: 0.25x steps as before, now with the value', (await s(page)).rate === 1.25 && (await shown(page)) === '1.25x');
    await change(page, 'ytc.speedStep', 0.1);
    await page.keyboard.press(']');
    check('keys: use the chosen step', (await s(page)).rate === 1.4, (await s(page)).rate);
    await page.keyboard.press('[');
    await page.keyboard.press('[');
    check('keys: and back', (await s(page)).rate === 1.2);
    await page.keyboard.press('0');
    check('keys: 0 is 1x', (await s(page)).rate === 1 && (await shown(page)) === '1x');
    await ctx.close();
  },
  async 'volume'() {
    const { ctx, page } = await open(BOTH);
    check('volume: 5% per notch, through the player', (await wheel(page, -100)) && (await s(page)).level === 55 && (await s(page)).own === 1 && (await shown(page)) === 'Volume 55%');
    await wheel(page, 3, { mode: 1 });
    check('volume: a wheel that counts in lines', (await s(page)).level === 50);
    await wheel(page, -10, { times: 5, gap: 10 });
    check('volume: a short touchpad move is not a step yet', (await s(page)).level === 50);
    await wheel(page, -10, { gap: 10 });
    check('volume: small moves add up to one', (await s(page)).level === 55);
    await page.evaluate(() => { window.__s.muted = true; });
    await wheel(page, 100);
    check('volume: down while muted stays muted', (await s(page)).muted === true);
    await wheel(page, -100);
    check('volume: up while muted turns the sound on', (await s(page)).muted === false);
    await page.evaluate(() => { window.__s.level = 98; });
    await wheel(page, -100, { times: 2 });
    check('volume: ends at 100%', (await s(page)).level === 100);
    await ad(page, true);
    await wheel(page, 100);
    check('volume: works during ads', (await s(page)).level === 95);
    check('volume: menus in the player scroll', !(await wheel(page, 100, { on: '.ytp-popup' })) && (await s(page)).level === 95);
    check('volume: other keys and the rest of the page are left alone', !(await wheel(page, 100, { shiftKey: true })) && !(await wheel(page, 100, { on: '#below' })) && (await s(page)).level === 95);
    await page.locator('#ytc-vf-btn').click();
    check('volume: the Video Filter list scrolls', !(await wheel(page, 100, { on: '#ytc-vf-popover' })) && (await s(page)).level === 95);
    await page.evaluate(() => window.__to('/'));
    check('volume: only on the watch page', !(await wheel(page, 100)) && (await s(page)).level === 95);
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
