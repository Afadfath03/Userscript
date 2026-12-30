// Newest comments first: once per video, by position, and never against the user's own choice
import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const COLLECTION = readFileSync(scriptPath('youtube-custom-collection.user.js'), 'utf8');
const FIXTURE = '<!doctype html><html><body><div id="movie_player"><video></video></div><ytd-comments id="comments"></ytd-comments><input id="field"></body></html>';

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

async function open(store = {}, query = '?v=first000001') {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(`no page error (${e.message})`, false));
  await page.addInitScript(stubs, { 'ytc.commentsNewest': true, ...store });
  await page.goto(`${base}/watch${query}`);
  await page.evaluate(() => {
    window.__clicks = [];
    // The parts of YouTube's comments that the script reads, with a sort menu that marks what was chosen
    window.__comments = (id, { names = ['Teratas', 'Terbaru'], threads = 2 } = {}) => {
      const root = document.getElementById('comments');
      root.innerHTML = `<ytd-comments-header-renderer><yt-sort-filter-sub-menu-renderer><tp-yt-paper-listbox>${names.map((n, i) => `<a aria-selected="${i === 0}">${n}</a>`).join('')}</tp-yt-paper-listbox></yt-sort-filter-sub-menu-renderer></ytd-comments-header-renderer>` +
        `<ytd-comment-thread-renderer><span id="published-time-text"><a href="/watch?v=${id}&lc=x">1 day ago</a></span></ytd-comment-thread-renderer>`.repeat(threads);
      const all = [...root.querySelectorAll('tp-yt-paper-listbox a')];
      all.forEach((a, i) => a.addEventListener('click', () => { window.__clicks.push(`${id}:${i}`); all.forEach((x, k) => x.setAttribute('aria-selected', String(k === i))); }));
    };
    window.__to = (query) => { history.pushState({}, '', `/watch${query}`); document.dispatchEvent(new Event('yt-navigate-finish')); };
  });
  await page.addScriptTag({ content: COLLECTION });
  await page.waitForTimeout(100);
  return { ctx, page };
}
const load = async (page, ...args) => {
  await page.evaluate((a) => window.__comments(...a), args);
  await page.waitForTimeout(350);
};
const clicks = (page) => page.evaluate(() => window.__clicks.join());

const tests = {
  async 'once per video'() {
    const { ctx, page } = await open();
    await page.locator('#field').focus();
    await load(page, 'first000001');
    check('sorts by the second choice, in any language', (await clicks(page)) === 'first000001:1');
    check('the focus stays where it was', (await page.evaluate(() => document.activeElement.id)) === 'field');
    await page.evaluate(() => document.querySelector('tp-yt-paper-listbox a').click());
    await page.evaluate(() => document.getElementById('comments').append(document.createElement('div')));
    await page.waitForTimeout(350);
    check('Top chosen by the user stays', (await clicks(page)) === 'first000001:1,first000001:0');
    await page.evaluate(() => window.__to('?v=second00001'));
    await page.waitForTimeout(400);
    check('next video: comments left over from the last one are not touched', (await clicks(page)) === 'first000001:1,first000001:0');
    await load(page, 'second00001');
    check('next video: sorted once its own comments are there', (await clicks(page)).endsWith(',second00001:1'));
    await ctx.close();
  },
  async 'left alone'() {
    for (const [name, store, query, args] of [
      ['a linked comment', {}, '?v=first000001&lc=x', ['first000001']],
      ['a menu with three choices', {}, undefined, ['first000001', { names: ['A', 'B', 'C'] }]],
      ['a menu with one choice', {}, undefined, ['first000001', { names: ['A'] }]],
      ['no comments', {}, undefined, ['first000001', { threads: 0 }]],
      ['Hide comments on', { 'ytc.quietComments': true }, undefined, ['first000001']],
      ['Playback Custom off', { 'ytc.playbackOn': false }, undefined, ['first000001']],
      ['the switch off (default)', { 'ytc.commentsNewest': undefined }, undefined, ['first000001']],
    ]) {
      const { ctx, page } = await open(store, query);
      await load(page, ...args);
      check(`left alone: ${name}`, (await clicks(page)) === '');
      await ctx.close();
    }
  },
  async 'switching'() {
    const { ctx, page } = await open({ 'ytc.commentsNewest': false });
    await load(page, 'first000001');
    await change(page, 'ytc.commentsNewest', true);
    await page.waitForTimeout(350);
    check('switched on while reading: these comments keep their order', (await clicks(page)) === '');
    await page.evaluate(() => window.__to('?v=second00001'));
    await load(page, 'second00001');
    check('switched on while reading: the next video is sorted', (await clicks(page)) === 'second00001:1');
    await change(page, 'ytc.commentsNewest', false);
    await page.evaluate(() => window.__to('?v=third000001'));
    await load(page, 'third000001');
    check('switched off: the next video is not', (await clicks(page)) === 'second00001:1');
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
