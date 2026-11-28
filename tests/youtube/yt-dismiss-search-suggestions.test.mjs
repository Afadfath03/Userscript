import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const SCRIPT = readFileSync(scriptPath('youtube-dismiss-search-suggestions.user.js'), 'utf8');

const FIXTURE = `<!doctype html><html><body>
  <yt-searchbox id="sb">
    <form id="search-form" onsubmit="event.preventDefault()">
      <input name="search_query" class="ytSearchboxComponentInput" value="onogami megatera zero" />
      <button type="submit">Search</button>
    </form>
    <div id="suggestions" class="ytSearchboxComponentSuggestionsContainer" role="listbox" style="height:240px;display:block">
      <div>onogami megatera zero</div>
    </div>
  </yt-searchbox>
  <main id="results" tabindex="-1" style="height:400px">Results</main>
  <script>
    // Simulate YouTube's yt-searchbox: only closes when Escape or blur fires while the input is focused
    const input = document.querySelector('input[name="search_query"]');
    const panel = document.getElementById('suggestions');
    let focused = false;
    window.__events = [];
    input.addEventListener('focus', () => { focused = true; window.__events.push('focus'); });
    input.addEventListener('keydown', (e) => {
      window.__events.push('keydown:' + e.key);
      if (focused && e.key === 'Escape') panel.style.display = 'none';
    });
    input.addEventListener('blur', () => {
      window.__events.push('blur');
      if (focused) panel.style.display = 'none';
      focused = false;
    });
  </script>
</body></html>`;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  if (req.url.startsWith('/top')) {
    res.end('<!doctype html><html><body><iframe id="frame" src="/results?search_query=test" width="400" height="300"></iframe></body></html>');
    return;
  }
  res.end(FIXTURE);
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ headless: true });
let failures = 0;
const check = (name, ok) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}`);
  if (!ok) failures++;
};

async function open(path = '/results?search_query=test', seed = {}) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(`no page error (${e.message})`, false));
  await page.addInitScript((initial) => {
    window.__store = { ...initial };
    window.__menu = [];
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = v; };
    window.GM_registerMenuCommand = (name, cb) => { window.__menu.push({ name, cb }); return window.__menu.length; };
    window.GM_unregisterMenuCommand = () => {};
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
  }, seed);
  await page.goto(`${base}${path}`);
  await page.addScriptTag({ content: SCRIPT });
  await page.waitForTimeout(50);
  return { ctx, page };
}

const isPanelOpen = (page) => page.evaluate(() => getComputedStyle(document.getElementById('suggestions')).display !== 'none');

// 1. Stuck panel (input NOT focused) closes on yt-navigate-finish to /results
{
  const { ctx, page } = await open('/results?search_query=test');
  await page.evaluate(() => {
    document.dispatchEvent(new CustomEvent('yt-navigate-finish'));
  });
  await page.waitForTimeout(50);
  check('dismisses stuck panel on yt-navigate-finish even when input is unfocused', (await isPanelOpen(page)) === false);
  const events = await page.evaluate(() => window.__events);
  check('re-focuses, sends Escape, and blurs input', events.includes('focus') && events.includes('keydown:Escape') && events.includes('blur'));
  await ctx.close();
}

// 2. Late-reappearing suggestion panel after navigation is dismissed by follow-up timer
{
  const { ctx, page } = await open('/results?search_query=test');
  await page.evaluate(() => {
    const panel = document.getElementById('suggestions');
    panel.style.display = 'none';
    document.dispatchEvent(new CustomEvent('yt-navigate-finish'));
    setTimeout(() => { panel.style.display = 'block'; }, 200);
  });
  await page.waitForTimeout(550);
  check('dismisses panel that reappears shortly after navigation', (await isPanelOpen(page)) === false);
  await ctx.close();
}

// 3. Clicking into search bar cancels pending follow-up dismissal so typing stays open
{
  const { ctx, page } = await open('/results?search_query=test');
  await page.evaluate(() => {
    const panel = document.getElementById('suggestions');
    const input = document.querySelector('input[name="search_query"]');
    document.dispatchEvent(new CustomEvent('yt-navigate-finish'));
    setTimeout(() => {
      input.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      input.focus();
      panel.style.display = 'block';
    }, 50);
  });
  await page.waitForTimeout(600);
  check('does not dismiss suggestions once user interacts with search bar', (await isPanelOpen(page)) === true);
  await ctx.close();
}

// 4. Clicking outside dismisses a stuck unfocused panel after the short fallback delay
{
  const { ctx, page } = await open('/watch?v=abc');
  await page.evaluate(() => {
    document.getElementById('results').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  });
  await page.waitForTimeout(100);
  check('clicking outside dismisses stuck unfocused panel', (await isPanelOpen(page)) === false);
  await ctx.close();
}

// 5. Pressing Escape dismisses a stuck unfocused panel
{
  const { ctx, page } = await open('/watch?v=abc');
  await page.evaluate(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  await page.waitForTimeout(100);
  check('pressing Escape dismisses stuck unfocused panel', (await isPanelOpen(page)) === false);
  await ctx.close();
}

// 6. Disabling via menu command leaves the panel untouched
{
  const { ctx, page } = await open('/results?search_query=test');
  await page.evaluate(() => {
    window.__menu.at(-1).cb();
    document.dispatchEvent(new CustomEvent('yt-navigate-finish'));
  });
  await page.waitForTimeout(100);
  check('disabled script leaves panel alone', (await isPanelOpen(page)) === true);
  await ctx.close();
}

// 7. Does not run inside an iframe
{
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    window.__store = {};
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = v; };
    window.GM_registerMenuCommand = () => 1;
    window.GM_unregisterMenuCommand = () => {};
  });
  await page.goto(`${base}/top`);
  await page.waitForTimeout(150);
  const frame = page.frames().find((f) => f.url().includes('/results'));
  await frame.addScriptTag({ content: SCRIPT });
  await frame.evaluate(() => {
    document.dispatchEvent(new CustomEvent('yt-navigate-finish'));
  });
  await page.waitForTimeout(100);
  const frameOpen = await frame.evaluate(() => getComputedStyle(document.getElementById('suggestions')).display !== 'none');
  check('does not run inside an iframe', frameOpen === true);
  await ctx.close();
}

await browser.close();
server.close();
console.log(failures ? `\n${failures} failure(s)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
