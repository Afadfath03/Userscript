// Player Extras: volume booster, cinema mode and the Picture-in-Picture key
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
  window.__menu = [];
  window.GM_registerMenuCommand = (name, cb) => window.__menu.push(cb);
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
const slide = async (page, value) => { await page.locator('#ytc-boost-pop input').fill(String(value)); await settle(page); };
const route = (page) => page.evaluate(() => window.__audio && { to: window.__audio.source.to.name, gain: window.__audio.gain.gain.value });
const toast = (page) => page.evaluate(() => document.getElementById('ytc-extras-toast')?.textContent || '');
const ALL = { 'ytc.boostOn': true, 'ytc.cinemaOn': true, 'ytc.pipHotkey': true };
const pressed = (page) => page.locator('#ytc-cinema-btn').getAttribute('aria-pressed');

const tests = {
  async 'off and order'() {
    const { ctx, page } = await open();
    check('off by default: no buttons, no style', !(await has(page, '#ytc-boost-btn, #ytc-cinema-btn, #ytc-extras-style')));
    for (const key of ['boostOn', 'cinemaOn', 'loopOn', 'screenshotOn', 'bookmarksOn']) await change(page, `ytc.${key}`, true);
    await change(page, 'ytc.loopHotkey', true);
    const order = () => page.evaluate(() => [...document.querySelectorAll('.ytp-right-controls > *')].map((b) => b.id).filter(Boolean).join());
    const first = await order();
    await change(page, 'ytc.loopHotkey', false);
    check('buttons: every Collection button is there once, and the order stays', first === (await order()) && new Set(first.split(',')).size === 8 && first.includes('ytc-cinema-btn,ytc-boost-btn'), first);
    await change(page, 'ytc.playbackOn', false);
    check('Playback Custom off: the buttons are gone', !(await has(page, '#ytc-boost-btn, #ytc-cinema-btn')));
    await ctx.close();
  },
  async 'booster'() {
    const { ctx, page } = await open({ ...ALL, 'ytc.loopOn': true });
    await page.locator('#ytc-boost-btn').click();
    check('booster: opening it does not touch the sound', (await route(page)) === null && (await page.locator('#ytc-boost-pop output').textContent()) === '100%');
    await slide(page, 220);
    check('booster: 220% goes through the gain', JSON.stringify(await route(page)) === '{"to":"gain","gain":2.2}', JSON.stringify(await route(page)));
    check('booster: the button says so', (await page.locator('#ytc-boost-btn').getAttribute('aria-label')) === 'Volume booster, 220%');
    await ad(page, true);
    await settle(page);
    check('booster: an ad plays at its own volume', (await route(page)).to === 'out');
    await ad(page, false);
    await settle(page);
    check('booster: and the boost comes back after it', (await route(page)).to === 'gain');
    await page.getByRole('button', { name: 'Reset' }).click();
    check('booster: Reset sends the sound straight out', (await route(page)).to === 'out' && (await page.locator('#ytc-boost-pop input').inputValue()) === '100');
    await slide(page, 400);
    await page.evaluate(() => window.__to('/watch?v=second00001'));
    await settle(page);
    check('booster: the next video starts at 100%', (await route(page)).to === 'out' && (await page.locator('#ytc-boost-pop output').textContent()) === '100%');
    await page.locator('#ytc-loop-btn').click();
    check('panels: Section Loop replaces the booster', (await has(page, '#ytc-loop-pop')) && !(await has(page, '#ytc-boost-pop')));
    await page.locator('#ytc-boost-btn').click();
    check('panels: and the booster replaces it', !(await has(page, '#ytc-loop-pop')) && (await has(page, '#ytc-boost-pop')));
    await page.keyboard.press('Escape');
    check('panels: Escape closes it and returns to the button', !(await has(page, '#ytc-boost-pop')) && (await page.evaluate(() => document.activeElement.id)) === 'ytc-boost-btn');
    await page.locator('#ytc-boost-btn').click();
    await page.evaluate(() => document.getElementById('below').click());
    check('panels: a click made by a script keeps it open', await has(page, '#ytc-boost-pop'));
    await slide(page, 200);
    await change(page, 'ytc.boostOn', false);
    check('booster: switched off, the sound is normal and the button gone', (await route(page)).to === 'out' && !(await has(page, '#ytc-boost-btn, #ytc-boost-pop')));
    await ctx.close();
    const taken = await open(ALL, { audio: 'taken' });
    await taken.page.locator('#ytc-boost-btn').click();
    await slide(taken.page, 200);
    check('booster: sound taken by another extension is explained', (await toast(taken.page)).startsWith('Another extension') && (await taken.page.locator('#ytc-boost-pop output').textContent()) === '100%');
    await taken.ctx.close();
  },
  async 'cinema'() {
    const { ctx, page } = await open(ALL);
    const dark = (x, y) => page.evaluate(([a, b]) => document.elementFromPoint(a, b)?.id === 'ytc-cinema', [x, y]);
    await page.locator('#ytc-cinema-btn').click();
    check('cinema: the page is covered and the player is not', (await dark(1000, 300)) && !(await dark(400, 200)) && (await pressed(page)) === 'true');
    check('cinema: 80% dark by default', (await page.evaluate(() => document.getElementById('ytc-cinema').style.background)).includes('0.8'));
    await change(page, 'ytc.cinemaDark', 60);
    check('cinema: a new darkness shows at once', (await page.evaluate(() => document.getElementById('ytc-cinema').style.background)).includes('0.6'));
    await page.evaluate(() => window.scrollTo(0, 300));
    await settle(page);
    check('cinema: the hole follows scrolling', (await dark(400, 260)) && !(await dark(400, 100)));
    await page.evaluate(() => { document.getElementById('player-container').style.height = '700px'; });
    await settle(page, 150);
    check('cinema: and a new player size', !(await dark(400, 260)));
    await page.evaluate(() => window.__to('/watch?v=second00001'));
    check('cinema: stays for the next video', await has(page, '#ytc-cinema'));
    await page.mouse.click(1000, 300);
    check('cinema: a click on the dark part ends it', !(await has(page, '#ytc-cinema')) && (await pressed(page)) === 'false');
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator('#ytc-cinema-btn').click();
    await page.keyboard.press('Escape');
    check('cinema: Escape ends it', !(await has(page, '#ytc-cinema')));
    await page.locator('#ytc-cinema-btn').click();
    await page.locator('#ytc-cinema-btn').click();
    check('cinema: the button ends it', !(await has(page, '#ytc-cinema')));
    await page.locator('#ytc-cinema-btn').click();
    await page.evaluate(() => window.__to('/'));
    check('cinema: ends when the watch page is left', !(await has(page, '#ytc-cinema, #ytc-cinema-btn')));
    await ctx.close();
  },
  async 'settings'() {
    const { ctx, page } = await open();
    await page.evaluate(() => window.__menu[0]());
    for (const name of ['Playback Custom', 'Player Extras']) {
      await page.locator('#ytc-panel button', { hasText: name }).first().click();
      await settle(page);
    }
    const text = await page.locator('#ytc-panel').innerText();
    check('settings: every note is a sentence, not code', text.includes('Darkens the page around the video.') && /Press again to close it\.|This browser does not let scripts open it\./.test(text) && !text.includes('=>'), text.slice(-200));
    await ctx.close();
  },
  async 'picture-in-picture'() {
    const { ctx, page } = await open(ALL);
    await page.evaluate(() => {
      window.__pip = [];
      let current = null;
      Object.defineProperty(document, 'pictureInPictureEnabled', { configurable: true, get: () => true });
      Object.defineProperty(document, 'pictureInPictureElement', { configurable: true, get: () => current });
      const v = document.querySelector('video');
      v.requestPictureInPicture = async () => { if (window.__refuse) throw new Error('no'); current = v; window.__pip.push('open'); };
      document.exitPictureInPicture = async () => { current = null; window.__pip.push('close'); };
    });
    await page.keyboard.press('Shift+I');
    await page.keyboard.press('Shift+I');
    check('key: opens, then closes, and YouTube does not get it', (await page.evaluate(() => window.__pip.join())) === 'open,close' && (await page.evaluate(() => window.__keys)) === 0);
    await page.keyboard.press('i');
    check('key: a plain i still reaches YouTube', (await page.evaluate(() => window.__keys)) === 1);
    await page.locator('#field').focus();
    await page.keyboard.press('Shift+I');
    check('key: ignored while typing', (await page.evaluate(() => window.__pip.length)) === 2);
    await page.evaluate(() => { document.activeElement.blur(); window.__refuse = true; });
    await page.keyboard.press('Shift+I');
    await settle(page);
    check('key: a refusal is explained', (await toast(page)).startsWith("Picture-in-Picture can't"));
    await change(page, 'ytc.pipHotkey', false);
    await page.keyboard.press('Shift+I');
    check('key: off with its switch', (await page.evaluate(() => window.__pip.length)) === 2);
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
