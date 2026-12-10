import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const COLLECTION = readFileSync(scriptPath('youtube-custom-collection.user.js'), 'utf8');

const FIXTURE = `<!doctype html><html><body>
  <div id="movie_player">
    <video id="v" muted playsinline></video>
    <div class="ytp-chrome-bottom">
      <div class="ytp-chrome-controls">
        <div class="ytp-right-controls">
          <button class="ytp-subtitles-button ytp-button"></button>
          <button class="ytp-settings-button ytp-button"></button>
        </div>
      </div>
    </div>
  </div>
</body></html>`;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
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

async function setup(script, store = {}, urlPath = '/watch?v=abc12345') {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(`no page error (${e.message})`, false));
  await page.addInitScript((initStore) => {
    window.__store = { ...initStore };
    window.__menu = [];
    window.__calls = [];
    window.__isLive = false;
    window.__paused = false;
    window.__currentTime = 125.75;
    window.__online = true;
    window.__nowOffset = 0;
    const origNow = Date.now.bind(Date);
    Date.now = () => origNow() + window.__nowOffset;
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => window.__online });
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = v; };
    window.GM_deleteValue = (k) => { delete window.__store[k]; };
    window.GM_listValues = () => Object.keys(window.__store);
    window.GM_registerMenuCommand = (name, cb) => { window.__menu.push({ name, cb }); return window.__menu.length; };
    window.GM_unregisterMenuCommand = () => {};
    window.GM_info = { script: { version: '5.13' } };
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
  }, store);
  await page.goto(`${base}${urlPath}`);
  await page.evaluate(() => {
    const el = document.getElementById('movie_player');
    const v = document.getElementById('v');
    const patchVideo = (vid) => {
      Object.defineProperty(vid, 'paused', { configurable: true, get: () => window.__paused });
      Object.defineProperty(vid, 'ended', { configurable: true, get: () => false });
      Object.defineProperty(vid, 'currentTime', {
        configurable: true,
        get: () => window.__currentTime,
        set: (val) => { window.__currentTime = val; },
      });
    };
    window.__patchVideo = patchVideo;
    patchVideo(v);
    el.seekTo = (t, allow) => { window.__calls.push({ fn: 'seekTo', arg: { t, allow } }); };
    el.playVideo = () => { window.__calls.push({ fn: 'playVideo' }); };
    el.loadVideoById = (arg) => { window.__calls.push({ fn: 'loadVideoById', arg }); };
    el.cueVideoById = (arg) => { window.__calls.push({ fn: 'cueVideoById', arg }); };
    el.getCurrentTime = () => window.__currentTime;
    el.getVideoData = () => ({ isLive: window.__isLive });
    el.getAvailableQualityLevels = () => ['hd1080', 'hd720'];
    el.getPlaybackQuality = () => 'hd1080';
    el.getPlaybackQualityLabel = () => '1080p';
    el.setPlaybackQualityRange = (q) => { window.__calls.push({ fn: 'setPlaybackQualityRange', arg: q }); };
    el.setPlaybackQuality = (q) => { window.__calls.push({ fn: 'setPlaybackQuality', arg: q }); };
  });
  await page.addScriptTag({ content: script });
  await page.waitForTimeout(150);
  return { ctx, page };
}

async function runSuite(label, script, prefix, ids) {
  // 1. Manual button, paused cueVideoById, floating bottom-right overlay, panel action & defaults
  {
    const { ctx, page } = await setup(script, { [`${prefix}.speed`]: 1.25 });
    check(`${label}: refresh button renders in control bar by default`,
      (await page.locator(`#${ids.btn}`).count()) === 1);

    await page.locator(`#${ids.btn}`).click();
    await page.waitForTimeout(80);
    const afterPlayClick = await page.evaluate((floatId) => {
      const f = document.getElementById(floatId);
      const cs = f ? getComputedStyle(f) : null;
      return {
        calls: window.__calls.filter((c) => c.fn === 'seekTo' || c.fn === 'loadVideoById' || c.fn === 'cueVideoById'),
        hasFloat: Boolean(f),
        pos: cs?.position,
        right: cs?.right,
        bottom: cs?.bottom,
        role: f?.getAttribute('role'),
        text: f?.textContent || '',
      };
    }, ids.float);
    check(`${label}: first manual click uses soft seekTo with fractional precision`,
      afterPlayClick.calls.length === 1 &&
      afterPlayClick.calls[0].fn === 'seekTo' &&
      afterPlayClick.calls[0].arg.t === 125.75 &&
      afterPlayClick.calls[0].arg.allow === true);
    check(`${label}: bottom-right fixed floating notification appears with quality and speed metadata`,
      afterPlayClick.hasFloat &&
      afterPlayClick.pos === 'fixed' &&
      afterPlayClick.right === '18px' &&
      afterPlayClick.bottom === '18px' &&
      afterPlayClick.role === 'region' &&
      afterPlayClick.text.includes('2:05') &&
      afterPlayClick.text.includes('1080p') &&
      afterPlayClick.text.includes('1.25x'));
    check(`${label}: the status line reads At 2:05 in plain words (no reason code, no quality code) at 12px`,
      /At 2:05 \u00b7 1080p \u00b7 1\.25x/.test(afterPlayClick.text) && !afterPlayClick.text.includes('manual') && !afterPlayClick.text.includes('hd1080') &&
      (await page.evaluate((floatId) => getComputedStyle(document.querySelector(`#${floatId} .ytc-bf-meta`)).fontSize, ids.float)) === '12px');

    check(`${label}: player button mounts right before Video Filter or settings button`,
      await page.evaluate((id) => {
        const btn = document.getElementById(id);
        const next = btn?.nextElementSibling;
        return Boolean(btn) && Boolean(next) &&
          (next.id === 'ytc-vf-btn' || next.id === 'ytvf-btn' || next.classList.contains('ytp-settings-button'));
      }, ids.btn));

    // Rapid second manual click within 6s -> hard loadVideoById + URL t= safeguard + drift correction
    await page.evaluate(() => { window.__calls = []; });
    await page.locator(`#${ids.btn}`).click();
    await page.waitForTimeout(80);
    const afterHardClick = await page.evaluate(() => {
      const loadCalls = window.__calls.filter((c) => c.fn === 'loadVideoById');
      // Simulate keyframe snap backward to 121.0s then playing event
      window.__currentTime = 121.0;
      document.getElementById('v').dispatchEvent(new Event('playing'));
      const driftSeeks = window.__calls.filter((c) => c.fn === 'seekTo');
      return {
        loadCalls,
        driftSeeks,
        urlT: new URLSearchParams(location.search).get('t'),
      };
    });
    check(`${label}: second click within 6s escalates to loadVideoById and preserves URL t=`,
      afterHardClick.loadCalls.length === 1 &&
      afterHardClick.loadCalls[0].arg.videoId === 'abc12345' &&
      afterHardClick.loadCalls[0].arg.startSeconds === 125.75 &&
      afterHardClick.urlT === '125s');
    check(`${label}: post-reload drift > 1.5s triggers seekTo correction back to target`,
      afterHardClick.driftSeeks.length === 1 &&
      afterHardClick.driftSeeks[0].arg.t === 125.75);

    // Paused -> 1st click soft seekTo, 2nd click within 6s calls cueVideoById
    await page.evaluate(() => { window.__currentTime = 125.75; window.__paused = true; window.__calls = []; });
    await page.locator(`#${ids.btn}`).click();
    await page.waitForTimeout(60);
    await page.locator(`#${ids.btn}`).click();
    await page.waitForTimeout(80);
    const pausedCalls = await page.evaluate(() => window.__calls.filter((c) => c.fn === 'cueVideoById'));
    check(`${label}: second manual click while paused calls cueVideoById`,
      pausedCalls.length === 1 && pausedCalls[0].arg.startSeconds === 125.75);

    // Settings panel subsection, options [3,5,8,10,15,20], default 5s, toggle button off, panel action
    await page.evaluate(() => { window.__paused = false; window.__calls = []; window.__menu[0].cb(); });
    await page.waitForTimeout(60);
    if (prefix === 'ytc') {
      await page.getByRole('button', { name: /Playback Custom/ }).click();
      await page.waitForTimeout(60);
    }
    await page.getByRole('button', { name: /^Buffer Recovery/ }).click();
    await page.waitForTimeout(60);
    const subText = await page.locator(`#${ids.panel}`).textContent();
    check(`${label}: Buffer Recovery defaults to Auto Off, Stall 5s, Button On`,
      subText.includes('5s') && subText.includes('Reload Buffer'));

    const reloadNote = await page.locator('#ytc-buf-reload-note').textContent().catch(() => '');
    if (prefix === 'ytc') {
      check(`${label}: reload row says where the video restarts`, /^Restarts at \d+:\d\d\.$/.test(reloadNote), reloadNote);
    }

    const opts = await page.getByLabel('Stall timeout').locator('option').allTextContents();
    check(`${label}: Stall timeout options are 3s, 5s, 8s, 10s, 15s, 20s`,
      JSON.stringify(opts) === JSON.stringify(['3s', '5s', '8s', '10s', '15s', '20s']));

    await page.getByRole('button', { name: /Show reload button on player/ }).click();
    await page.waitForTimeout(60);
    check(`${label}: toggling bufferButton off removes player control bar button`,
      (await page.locator(`#${ids.btn}`).count()) === 0);

    await page.getByRole('button', { name: /Reload Buffer/ }).click();
    await page.waitForTimeout(80);
    const actionCalls = await page.evaluate(() => window.__calls.filter((c) => c.fn === 'seekTo'));
    check(`${label}: panel action Reload Buffer triggers soft seekTo`,
      actionCalls.length === 1 && actionCalls[0].arg.t === 125.75);

    // Menu command Reload Buffer sits right before Reapply Settings and triggers recovery
    const menuCheck = await page.evaluate(() => {
      window.__nowOffset += 10000;
      window.__calls = [];
      const names = window.__menu.map((m) => m.name);
      const idx = names.indexOf('Reload Buffer');
      const raIdx = names.indexOf('Reapply Settings');
      if (idx >= 0) window.__menu[idx].cb();
      return {
        beforeReapply: idx >= 0 && raIdx === idx + 1,
        seeks: window.__calls.filter((c) => c.fn === 'seekTo').length,
      };
    });
    check(`${label}: menu Reload Buffer sits right before Reapply Settings and triggers recovery`,
      menuCheck.beforeReapply && menuCheck.seeks === 1);

    await ctx.close();
  }

  // 1b. Soft seekTo auto-escalation to loadVideoById when stalled vs cancel when playing
  {
    const { ctx, page } = await setup(script);
    await page.locator(`#${ids.btn}`).click();
    // Simulate playback advancing -> escalation should cancel
    await page.waitForTimeout(400);
    await page.evaluate(() => {
      const v = document.getElementById('v');
      window.__currentTime = 126.0;
      v.dispatchEvent(new Event('timeupdate'));
      window.__currentTime = 126.6;
      v.dispatchEvent(new Event('timeupdate'));
    });
    await page.waitForTimeout(2400);
    check(`${label}: soft recovery does not escalate to loadVideoById when playback advances`,
      (await page.evaluate(() => window.__calls.filter((c) => c.fn === 'loadVideoById').length)) === 0);
    await ctx.close();
  }
  {
    const { ctx, page } = await setup(script);
    await page.locator(`#${ids.btn}`).click();
    // Leave currentTime stuck -> after 2.5s should escalate to loadVideoById + URL t=
    await page.waitForTimeout(2800);
    const escalated = await page.evaluate(() => ({
      loads: window.__calls.filter((c) => c.fn === 'loadVideoById'),
      urlT: new URLSearchParams(location.search).get('t'),
    }));
    check(`${label}: soft recovery escalates to loadVideoById after 2.5s if playback stays stuck`,
      escalated.loads.length === 1 &&
      escalated.loads[0].arg.startSeconds === 125.75 &&
      escalated.urlT === '125s');
    await ctx.close();
  }

  // 2. Network change auto-recovery (off vs on, no navigator.connection)
  {
    const { ctx, page } = await setup(script, { [`${prefix}.bufferAuto`]: false });
    await page.evaluate(() => { window.dispatchEvent(new Event('online')); });
    await page.waitForTimeout(1400);
    check(`${label}: online event ignored when bufferAuto is off`,
      (await page.evaluate(() => window.__calls.filter((c) => c.fn === 'seekTo' || c.fn === 'loadVideoById').length)) === 0);
    await ctx.close();
  }
  {
    const { ctx, page } = await setup(script, { [`${prefix}.bufferAuto`]: true });
    await page.evaluate(() => { window.dispatchEvent(new Event('online')); });
    await page.waitForTimeout(1400);
    check(`${label}: online event triggers soft seekTo after debounce when bufferAuto is on`,
      (await page.evaluate(() => window.__calls.filter((c) => c.fn === 'seekTo').length)) === 1);
    await ctx.close();
  }

  // 3. Stall detection + cancel before timeout + trigger after timeout
  {
    const { ctx, page } = await setup(script, { [`${prefix}.bufferAuto`]: true, [`${prefix}.bufferStallSec`]: 3 });
    await page.evaluate(() => { document.getElementById('v').dispatchEvent(new Event('waiting')); });
    await page.waitForTimeout(800);
    await page.evaluate(() => { document.getElementById('v').dispatchEvent(new Event('playing')); });
    await page.waitForTimeout(2600);
    check(`${label}: stall timer cancels cleanly when playing fires before timeout`,
      (await page.evaluate(() => window.__calls.filter((c) => c.fn === 'seekTo' || c.fn === 'loadVideoById').length)) === 0);

    await page.evaluate(() => { document.getElementById('v').dispatchEvent(new Event('waiting')); });
    await page.waitForTimeout(3300);
    check(`${label}: prolonged waiting triggers soft seekTo after bufferStallSec`,
      (await page.evaluate(() => window.__calls.filter((c) => c.fn === 'seekTo').length)) === 1);
    await ctx.close();
  }

  // 4. Guards: ad-showing, live stream, paused, offline, 15s cooldown, max 3 retries
  {
    const { ctx, page } = await setup(script, { [`${prefix}.bufferAuto`]: true });
    // Ad guard
    await page.evaluate(() => {
      document.getElementById('movie_player').classList.add('ad-showing');
      window.dispatchEvent(new Event('online'));
    });
    await page.waitForTimeout(1350);
    check(`${label}: skips auto-refresh during ad-showing`,
      (await page.evaluate(() => window.__calls.filter((c) => c.fn === 'seekTo' || c.fn === 'loadVideoById').length)) === 0);

    // Live guard
    await page.evaluate(() => {
      document.getElementById('movie_player').classList.remove('ad-showing');
      window.__isLive = true;
      window.dispatchEvent(new Event('online'));
    });
    await page.waitForTimeout(1350);
    check(`${label}: skips auto-refresh on live stream`,
      (await page.evaluate(() => window.__calls.filter((c) => c.fn === 'seekTo' || c.fn === 'loadVideoById').length)) === 0);

    // Offline guard
    await page.evaluate(() => {
      window.__isLive = false;
      window.__online = false;
      window.dispatchEvent(new Event('online'));
    });
    await page.waitForTimeout(1350);
    check(`${label}: skips auto-refresh while offline`,
      (await page.evaluate(() => window.__calls.filter((c) => c.fn === 'seekTo' || c.fn === 'loadVideoById').length)) === 0);

    // Cooldown + 3 retry cap
    await page.evaluate(() => { window.__online = true; window.dispatchEvent(new Event('online')); });
    await page.waitForTimeout(1350);
    // Immediate 2nd event within 15s cooldown should be blocked
    await page.evaluate(() => { window.dispatchEvent(new Event('online')); });
    await page.waitForTimeout(1350);
    const afterCooldown = await page.evaluate(() => window.__calls.filter((c) => c.fn === 'seekTo').length);
    check(`${label}: 15s cooldown blocks back-to-back auto-refresh`, afterCooldown === 1);

    // Advance past cooldown for retry 2, 3, and blocked 4th
    for (let i = 0; i < 3; i++) {
      await page.evaluate(() => { window.__nowOffset += 16000; window.dispatchEvent(new Event('online')); });
      await page.waitForTimeout(1350);
    }
    const afterCap = await page.evaluate(() => window.__calls.filter((c) => c.fn === 'seekTo').length);
    check(`${label}: consecutive auto-retry cap stops at 3`, afterCap === 3);

    await ctx.close();
  }

  // 5. SPA navigation & replaced <video> + Reapply Settings non-destructive sync
  {
    const { ctx, page } = await setup(script, { [`${prefix}.bufferAuto`]: true, [`${prefix}.bufferStallSec`]: 3 });
    // Remove button and trigger Reapply Settings Now (last menu command) -> restores button without seekTo/loadVideoById
    await page.evaluate((btnId) => {
      document.getElementById(btnId)?.remove();
      window.__calls = [];
      const reapplyNow = window.__menu.find((m) => m.name === 'Reapply Settings Now');
      if (reapplyNow) reapplyNow.cb();
    }, ids.btn);
    await page.waitForTimeout(120);
    const afterReapply = await page.evaluate((btnId) => ({
      hasBtn: Boolean(document.getElementById(btnId)),
      reloads: window.__calls.filter((c) => c.fn === 'seekTo' || c.fn === 'loadVideoById').length,
    }), ids.btn);
    check(`${label}: Reapply Settings Now restores removed refresh button without reloading stream`,
      afterReapply.hasBtn && afterReapply.reloads === 0);

    // Replace <video> on yt-navigate-finish -> stall listener binds to new video
    await page.evaluate(() => {
      const player = document.getElementById('movie_player');
      const oldV = document.getElementById('v');
      oldV.remove();
      const newV = document.createElement('video');
      newV.id = 'v';
      window.__patchVideo(newV);
      player.prepend(newV);
      document.dispatchEvent(new Event('yt-navigate-finish'));
    });
    await page.waitForTimeout(100);
    await page.evaluate(() => { document.getElementById('v').dispatchEvent(new Event('waiting')); });
    await page.waitForTimeout(3300);
    check(`${label}: replaced video after yt-navigate-finish still triggers stall recovery`,
      (await page.evaluate(() => window.__calls.filter((c) => c.fn === 'seekTo').length)) === 1);

    await ctx.close();
  }
}

await runSuite('collection', COLLECTION, 'ytc', { btn: 'ytc-buf-refresh', float: 'ytc-buf-float', panel: 'ytc-panel' });

await browser.close();
server.close();
console.log(failures ? `\n${failures} failure(s)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
