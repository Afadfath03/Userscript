import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const SCRIPT = readFileSync(scriptPath('youtube-timer-tamer.user.js'), 'utf8');
const GRID = 25;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end('<!doctype html><html><body><video id="v"></video><div id="page"></div></body></html>');
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ headless: true });
let failures = 0;
const check = (name, ok) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}`);
  if (!ok) failures++;
};

// A spy sits under the script and records every delay it asks the real setTimeout for,
// so the grid checks read the request itself and do not depend on when a timer fires
async function open(seed = {}) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    if (!seed.allowErrors) check(`no page error (${e.message})`, false);
  });
  await page.addInitScript((initial) => {
    const realST = window.setTimeout;
    window.__nativeST = realST.bind(window);
    window.__sleep = (ms) => new Promise((r) => window.__nativeST(r, ms));
    // Spin to just after a grid line, so timers made right after it are due in one known step
    window.__stepStart = (grid) => { while (performance.now() % grid > 1) { /* spin */ } };
    window.__calls = [];
    window.setTimeout = function (fn, delay, ...args) {
      window.__calls.push({ at: performance.now(), delay });
      return realST.call(window, fn, delay, ...args);
    };
    window.__spySource = String(window.setTimeout);
    window.__raf = 0;
    window.requestAnimationFrame = (cb) => {
      window.__raf++;
      return window.__nativeST(() => cb(performance.now()), 16);
    };
    if (initial.marker) window[initial.marker] = true;
  }, seed);
  await page.goto(`${base}/watch?v=test`);
  await page.addScriptTag({ content: SCRIPT });
  await page.waitForTimeout(100);
  return { ctx, page, errors };
}

// The tamer only aligns while a video is ticking
const tick = (page) => page.evaluate(() => {
  document.getElementById('v').dispatchEvent(new Event('timeupdate'));
});

// The moment a recorded request is due, and whether that moment is a grid line
const due = (call) => call.at + call.delay;
const onGrid = (call) => due(call) % GRID < 3;

// 1. The override is in place at all
{
  const { ctx, page } = await open();
  const state = await page.evaluate(() => ({
    wrapped: String(window.setTimeout) !== window.__spySource,
    marker: window.__yttm === true,
  }));
  check('the timer functions are replaced', state.wrapped);
  check('the script leaves its own marker', state.marker);
  await ctx.close();
}

// 2. While a video ticks, timeouts wake on the shared grid, late by less than one step
{
  const { ctx, page } = await open();
  await tick(page);
  const delays = [5, 12, 30, 61, 140];
  const out = await page.evaluate(async (list) => {
    window.__calls.length = 0;
    const ran = [];
    const start = performance.now();
    for (const d of list) setTimeout((tag) => ran.push({ tag, late: performance.now() - start - d }), d, d);
    const calls = window.__calls.slice();
    await window.__sleep(260);
    return { ran, calls };
  }, delays);
  check('every timeout ran with its argument', out.ran.map((r) => r.tag).join() === delays.join());
  check('no timeout ran early', out.ran.every((r) => r.late > -1));
  check('alignment adds less than one grid step', out.ran.every((r) => r.late < GRID + 20));
  check('every wake-up is due on a grid line', out.calls.length >= 1 && out.calls.length <= delays.length && out.calls.every(onGrid));
  await ctx.close();
}

// 2b. Timers due in one grid step share one wake-up and run in deadline order
{
  const { ctx, page } = await open();
  await tick(page);
  const out = await page.evaluate(async (grid) => {
    const order = [];
    window.__stepStart(grid);
    window.__calls.length = 0;
    setTimeout(() => order.push('late'), 20);
    setTimeout(() => order.push('early'), 5);
    setTimeout(() => order.push('mid'), 12);
    for (let i = 0; i < 5; i++) setTimeout(() => order.push(i), 8);
    const wakeups = window.__calls.length;
    await window.__sleep(120);
    return { order, wakeups };
  }, GRID);
  check('timers in one grid step share one wake-up', out.wakeups === 1);
  check('they run in deadline order, ties in creation order', out.order.join() === 'early,0,1,2,3,4,mid,late');
  await ctx.close();
}

// 2c. A callback that throws does not stop the others in its step, and the page sees the error
{
  const { ctx, page, errors } = await open({ allowErrors: true });
  await tick(page);
  const ran = await page.evaluate(async (grid) => {
    let after = 0;
    window.__stepStart(grid);
    setTimeout(() => { throw new Error('boom'); }, 5);
    setTimeout(() => { after = 1; }, 10);
    await window.__sleep(120);
    return after;
  }, GRID);
  await page.waitForTimeout(50);
  check('a throwing timeout does not stop the next one', ran === 1);
  check('the timeout error still reaches the page', errors.length === 1 && errors[0].includes('boom'));
  await ctx.close();
}

// 3. An interval as fast as the grid keeps its pace instead of slipping to every other line
{
  const { ctx, page } = await open();
  await tick(page);
  const out = await page.evaluate(async () => {
    window.__calls.length = 0;
    let n = 0;
    const id = setInterval(() => { n++; }, 25);
    await window.__sleep(520);
    clearInterval(id);
    const ran = n;
    const calls = window.__calls.slice();
    await window.__sleep(120);
    return { ran, after: n - ran, calls };
  });
  check('a 25 ms interval keeps its pace', out.ran >= 16 && out.ran <= 21);
  check('every interval wake-up is due on a grid line', out.calls.length >= 16 && out.calls.every(onGrid));
  check('a cleared interval stops', out.after === 0);
  await ctx.close();
}

// 4. A slower interval keeps its own period between grid lines
{
  const { ctx, page } = await open();
  await tick(page);
  const calls = await page.evaluate(async () => {
    window.__calls.length = 0;
    const id = setInterval(() => {}, 100);
    await window.__sleep(450);
    clearInterval(id);
    return window.__calls.slice();
  });
  const steps = calls.slice(1).map((c, i) => Math.round((due(c) - due(calls[i])) / GRID) * GRID);
  check('a 100 ms interval is rescheduled', steps.length >= 3);
  check('a 100 ms interval stays 100 ms apart', steps.every((s) => s === 100));
  await ctx.close();
}

// 5. A timeout shorter than 4 ms is a yield and keeps its own delay; nothing asks for a frame
{
  const { ctx, page } = await open();
  await tick(page);
  const out = await page.evaluate(async () => {
    window.__calls.length = 0;
    window.__raf = 0;
    let hit = 0;
    setTimeout(() => { hit++; }, 0);
    setTimeout(() => { hit++; }, 3);
    const calls = window.__calls.slice();
    setTimeout(() => { hit++; }, 40);
    const id = setInterval(() => { hit++; }, 30);
    await window.__sleep(150);
    clearInterval(id);
    return { calls, hit, raf: window.__raf };
  });
  check('the short timeouts and the rest all ran', out.hit >= 5);
  check('a timeout under 4 ms keeps its own delay', out.calls.length === 2 && out.calls[0].delay === 0 && out.calls[1].delay === 3);
  check('no animation frame is requested', out.raf === 0);
  await ctx.close();
}

// 6. Before any video ticks the page keeps its own timing
{
  const { ctx, page } = await open();
  const out = await page.evaluate(async () => {
    window.__calls.length = 0;
    let hit = 0;
    setTimeout(() => { hit++; }, 30);
    const calls = window.__calls.slice();
    let n = 0;
    const id = setInterval(() => { n++; }, 30);
    await window.__sleep(200);
    clearInterval(id);
    return { calls, hit, n };
  });
  check('a startup timeout keeps its own delay', out.calls.length === 1 && out.calls[0].delay === 30 && out.hit === 1);
  check('a startup interval runs at its own pace', out.n >= 5 && out.n <= 7);
  await ctx.close();
}

// 7. An interval made before playback joins the grid once the video ticks
{
  const { ctx, page } = await open();
  await page.evaluate(() => { window.__id = setInterval(() => { window.__n = (window.__n || 0) + 1; }, 40); });
  await page.waitForTimeout(100);
  await tick(page);
  const out = await page.evaluate(async () => {
    await window.__sleep(60); // the wake-up already pending was requested before the tick
    window.__calls.length = 0;
    const before = window.__n || 0;
    await window.__sleep(200);
    clearInterval(window.__id);
    return { calls: window.__calls.slice(), ran: (window.__n || 0) - before };
  });
  check('the earlier interval keeps running', out.ran >= 3);
  check('the earlier interval joins the grid', out.calls.length >= 3 && out.calls.every(onGrid));
  await ctx.close();
}

// 8. A hidden page keeps its own timing even while the video ticks
{
  const { ctx, page } = await open();
  await tick(page);
  const out = await page.evaluate(async () => {
    Object.defineProperty(document, 'hidden', { get: () => true, configurable: true });
    window.__calls.length = 0;
    let hit = 0;
    setTimeout(() => { hit++; }, 30);
    const calls = window.__calls.slice();
    await window.__sleep(120);
    return { calls, hit };
  });
  check('a hidden page keeps the timeout delay', out.calls.length === 1 && out.calls[0].delay === 30 && out.hit === 1);
  await ctx.close();
}

// 9. Once the video has stopped ticking the page gets its own timing back
{
  const { ctx, page } = await open();
  await tick(page);
  await page.waitForTimeout(1600);
  const out = await page.evaluate(async () => {
    window.__calls.length = 0;
    let hit = 0;
    setTimeout(() => { hit++; }, 30);
    const calls = window.__calls.slice();
    await window.__sleep(120);
    return { calls, hit };
  });
  check('a stopped video releases the timeout delay', out.calls.length === 1 && out.calls[0].delay === 30 && out.hit === 1);
  await ctx.close();
}

// 10. Clearing works for aligned ids, short timeouts, and ids from before the override
{
  const { ctx, page } = await open();
  await tick(page);
  const out = await page.evaluate(async (grid) => {
    let wrapped = 0;
    let kept = 0;
    let short = 0;
    let old = 0;
    window.__stepStart(grid);
    const id = setTimeout(() => { wrapped = 1; }, 10);
    setTimeout(() => { kept = 1; }, 10);
    clearTimeout(id);
    clearTimeout(setTimeout(() => { short = 1; }, 0));
    window.clearTimeout(window.__nativeST(() => { old = 1; }, 30));
    const interval = setInterval(() => {}, 50);
    clearInterval(interval);
    await window.__sleep(150);
    return { wrapped, kept, short, old, ids: [id, interval].every((n) => Number.isInteger(n) && n > 0 && n < 2 ** 31) };
  }, GRID);
  check('a cleared timeout never runs', out.wrapped === 0);
  check('its neighbour in the same step still runs', out.kept === 1);
  check('a cleared short timeout never runs', out.short === 0);
  check('a pre-override id is still cleared', out.old === 0);
  check('timer ids are positive 32-bit integers', out.ids);
  await ctx.close();
}

// 11. An interval stops for a string id, for clearTimeout, and from inside its own callback
{
  const { ctx, page } = await open();
  await tick(page);
  const out = await page.evaluate(async () => {
    let a = 0;
    let b = 0;
    let c = 0;
    const ia = setInterval(() => { a++; }, 25);
    const ib = setInterval(() => { b++; }, 25);
    const ic = setInterval(() => { c++; clearInterval(ic); }, 25);
    await window.__sleep(120);
    clearInterval(String(ia));
    clearTimeout(ib);
    const seen = [a, b];
    await window.__sleep(150);
    return { started: seen[0] > 1 && seen[1] > 1, moved: a - seen[0] + (b - seen[1]), c };
  });
  check('both intervals ticked before the clear', out.started);
  check('a string id and clearTimeout both stop an interval', out.moved === 0);
  check('an interval cleared inside its callback runs once', out.c === 1);
  await ctx.close();
}

// 12. Interval callbacks get their arguments and the window as this
{
  const { ctx, page } = await open();
  await tick(page);
  const got = await page.evaluate(async () => {
    let seen = null;
    const id = setInterval(function (x, y) { seen = [this === window, x, y]; }, 25, 'a', 'b');
    await window.__sleep(100);
    clearInterval(id);
    return seen;
  });
  check('an interval callback gets its arguments and this', got && got.join() === 'true,a,b');
  await ctx.close();
}

// 13. A throwing interval keeps ticking, and the page still sees the error like a native timer
{
  const { ctx, page, errors } = await open({ allowErrors: true });
  await tick(page);
  const n = await page.evaluate(async () => {
    let count = 0;
    const id = setInterval(() => { count++; throw new Error('boom'); }, 25);
    await window.__sleep(160);
    clearInterval(id);
    return count;
  });
  await page.waitForTimeout(50);
  check('a throwing interval keeps ticking', n >= 3);
  check('its error still reaches the page', errors.length === n && errors.every((m) => m.includes('boom')));
  await ctx.close();
}

// 14. A string handler is left to the real timers
{
  const { ctx, page } = await open();
  await tick(page);
  const hit = await page.evaluate(async () => {
    setTimeout('window.__hit = 7', 30);
    const id = setInterval('window.__ticks = (window.__ticks || 0) + 1', 30);
    await window.__sleep(150);
    clearInterval(id);
    return { hit: window.__hit, ticks: window.__ticks };
  });
  check('a string timeout still runs', hit.hit === 7);
  check('a string interval still runs', hit.ticks >= 2);
  await ctx.close();
}

// 15. Another timer tamer on the page wins, this one steps aside
{
  const { ctx, page } = await open({ marker: 'nzsxclvflluv' });
  const untouched = await page.evaluate(() => String(window.setTimeout) === window.__spySource);
  check('a foreign timer tamer is not wrapped again', untouched);
  await ctx.close();
}

await browser.close();
server.close();
console.log(failures ? `\n${failures} failure(s)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
