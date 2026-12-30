// When a video opens, and Pause other YouTube tabs with real pages that message each other
import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const COLLECTION = readFileSync(scriptPath('youtube-custom-collection.user.js'), 'utf8');
const FIXTURE = `<!doctype html><html><body>
  <div id="movie_player"><video></video><div class="ytp-right-controls"></div></div>
  <div id="inline-preview-player"><video></video></div>
  <a id="link" href="/watch?v=other000001">other</a>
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

// A video that only remembers whether it plays; its events are the ones a browser sends
async function open(ctx, store = {}, { path = '/watch?v=first000001', hidden = false, playing = false } = {}) {
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(`no page error (${e.message})`, false));
  await page.addInitScript(stubs, store);
  await page.addInitScript((h) => {
    window.__hidden = h;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__hidden });
  }, hidden);
  await page.goto(base + path);
  await page.evaluate((already) => {
    for (const v of document.querySelectorAll('video')) {
      const s = { paused: true, at: 0, ended: false, pauses: 0 };
      v.__s = s;
      Object.defineProperty(v, 'paused', { get: () => s.paused });
      Object.defineProperty(v, 'ended', { get: () => s.ended });
      Object.defineProperty(v, 'duration', { get: () => 100 });
      Object.defineProperty(v, 'currentTime', { get: () => s.at, set: (x) => { s.at = x; } });
      v.play = () => { s.paused = false; s.ended = false; v.dispatchEvent(new Event('play')); v.dispatchEvent(new Event('playing')); return Promise.resolve(); };
      v.pause = () => { if (s.paused) return; s.paused = true; s.pauses++; v.dispatchEvent(new Event('pause')); };
    }
    window.__v = document.querySelector('#movie_player video');
    document.addEventListener('click', (e) => { if (e.target.closest('a')) e.preventDefault(); });
    window.__to = (id) => { history.pushState({}, '', `/watch?v=${id}`); document.dispatchEvent(new Event('yt-navigate-finish')); window.__v.__s.at = 0; window.__v.play(); };
    window.__end = () => { const s = window.__v.__s; s.at = 100; s.paused = true; window.__v.dispatchEvent(new Event('pause')); s.ended = true; window.__v.dispatchEvent(new Event('ended')); };
    if (already) window.__v.__s.paused = false;
  }, playing);
  await page.addScriptTag({ content: COLLECTION });
  await page.waitForTimeout(100);
  return page;
}
const paused = (page) => page.evaluate(() => window.__v.paused);
const play = (page) => page.evaluate(() => { window.__v.play(); });
const go = (page, id) => page.evaluate((x) => window.__to(x), id);

const tests = {
  async 'opens: default'() {
    const ctx = await browser.newContext();
    const page = await open(ctx);
    await play(page);
    check('opens: Leave as-is does not pause', !(await paused(page)));
    await change(page, 'ytc.openPause', 'always');
    await play(page);
    check('opens: choosing Always pause leaves the video being watched alone', !(await paused(page)));
    await go(page, 'second00001');
    check('opens: and pauses the next one that is opened', await paused(page));
    await ctx.close();
  },
  async 'opens: always'() {
    const ctx = await browser.newContext();
    const page = await open(ctx, { 'ytc.openPause': 'always' });
    await play(page);
    check('always: the video is paused', await paused(page));
    await play(page);
    check('always: play works after that', !(await paused(page)));
    await page.evaluate(() => { window.__v.pause(); document.dispatchEvent(new CustomEvent('ytc-buffer-recovered')); window.__v.play(); });
    check('always: not paused again after Buffer Recovery', !(await paused(page)));
    await page.evaluate(() => window.__end());
    await go(page, 'second00001');
    check('always: a video that follows the end of the last one plays', !(await paused(page)));
    await page.evaluate(() => { window.__v.__s.at = 99; window.__v.pause(); });
    await go(page, 'third000001');
    check('always: also when the last one was paused just before its end', !(await paused(page)));
    await page.evaluate(() => { window.__v.__s.at = 40; window.__v.pause(); });
    await go(page, 'fourth00001');
    check('always: a video opened in the middle of another one is paused', await paused(page));
    await play(page);
    await page.evaluate(() => window.__end());
    await page.locator('#link').click();
    await go(page, 'other000001');
    check('always: a link clicked after the end is opening a video', await paused(page));
    await page.evaluate(() => { history.pushState({}, '', '/'); window.__v.dispatchEvent(new Event('emptied')); });
    await go(page, 'other000001');
    check('always: the same video opened again from Home is paused', await paused(page));
    await page.evaluate(() => { document.getElementById('movie_player').classList.add('ad-showing'); window.__v.__s.at = 99; window.__v.__s.paused = false; window.__v.pause(); document.getElementById('movie_player').classList.remove('ad-showing'); });
    await go(page, 'fifth000001');
    check('always: the end of an ad is not the end of a video', await paused(page));
    await ctx.close();
  },
  async 'opens: already playing'() {
    const ctx = await browser.newContext();
    const page = await open(ctx, { 'ytc.openPause': 'always' }, { playing: true });
    check('always: a video that played before the script started is paused', await paused(page));
    const off = await open(ctx, { 'ytc.openPause': 'always', 'ytc.playbackOn': false }, { playing: true });
    check('always: nothing with Playback Custom off', !(await paused(off)));
    await ctx.close();
  },
  async 'opens: background'() {
    const ctx = await browser.newContext();
    const back = await open(ctx, { 'ytc.openPause': 'background' }, { hidden: true });
    await back.evaluate(() => { window.__hidden = false; });
    await play(back);
    check('background: a tab opened in the background is paused when first shown', await paused(back));
    await play(back);
    check('background: play works after that', !(await paused(back)));
    await go(back, 'second00001');
    check('background: the next video of that tab plays', !(await paused(back)));
    const front = await open(ctx, { 'ytc.openPause': 'background' });
    await play(front);
    check('background: a tab opened in front plays', !(await paused(front)));
    const home = await open(ctx, { 'ytc.openPause': 'background' }, { hidden: true, path: '/' });
    await home.evaluate(() => { window.__hidden = false; });
    await go(home, 'second00001');
    check('background: Home opened in the background does not pause a video chosen there', !(await paused(home)));
    await ctx.close();
  },
  async 'other tabs'() {
    const ctx = await browser.newContext();
    const on = { 'ytc.pauseOthers': true };
    const a = await open(ctx, on);
    const b = await open(ctx, on);
    const off = await open(ctx);
    const settle = () => a.waitForTimeout(120);
    await play(off);
    await play(a);
    await settle();
    await play(b);
    await settle();
    check('tabs: the tab that starts pauses the other one', (await paused(a)) && !(await paused(b)));
    check('tabs: a tab with the switch off is left alone', !(await paused(off)));
    await play(a);
    await settle();
    check('tabs: and back, without a ping-pong', !(await paused(a)) && (await paused(b)) && (await a.evaluate(() => window.__v.__s.pauses)) === 1);
    await b.evaluate(() => { window.__hidden = true; window.__v.play(); });
    await settle();
    check('tabs: a hidden tab never pauses the one in view', !(await paused(a)));
    await b.evaluate(() => { window.__hidden = false; window.__v.pause(); window.__v.muted = true; window.__v.play(); });
    await settle();
    check('tabs: a muted video does not count', !(await paused(a)));
    await b.evaluate(() => document.querySelector('#inline-preview-player video').play());
    await settle();
    check('tabs: a preview does not count', !(await paused(a)));
    await change(a, 'ytc.pauseOthers', false);
    await b.evaluate(() => { window.__v.muted = false; window.__v.pause(); window.__v.play(); });
    await settle();
    check('tabs: switched off, this tab keeps playing', !(await paused(a)));
    await change(a, 'ytc.pauseOthers', true);
    await change(a, 'ytc.playbackOn', false);
    await b.evaluate(() => { window.__v.pause(); window.__v.play(); });
    await settle();
    check('tabs: with Playback Custom off, it keeps playing too', !(await paused(a)));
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
