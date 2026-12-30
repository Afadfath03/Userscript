// Video Filter on Shorts: the Filter button, the Short looping while the popover is open, where the popover opens,
// Shorts Default in the popover, in Settings and in both backups.
import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const COLLECTION = readFileSync(scriptPath('youtube-custom-collection.user.js'), 'utf8');

// 0.6s of silence as a real clip (8 kHz, 8 bit WAV), so playing, ending and looping are the browser's own
const WAV = Buffer.alloc(44 + 4800, 128);
WAV.write('RIFF', 0);
WAV.writeUInt32LE(36 + 4800, 4);
WAV.write('WAVEfmt ', 8);
WAV.writeUInt32LE(16, 16);
WAV.writeUInt16LE(1, 20);
WAV.writeUInt16LE(1, 22);
WAV.writeUInt32LE(8000, 24);
WAV.writeUInt32LE(8000, 28);
WAV.writeUInt16LE(1, 32);
WAV.writeUInt16LE(8, 34);
WAV.write('data', 36);
WAV.writeUInt32LE(4800, 40);
const CLIP = `data:audio/wav;base64,${WAV.toString('base64')}`;

const reel = (n, active) => `<ytd-reel-video-renderer id="r${n}" ${active ? 'is-active' : ''}>
  <div id="player-container"><div class="html5-video-player" ${active ? 'id="shorts-player"' : ''}><video id="s${n}" src="${CLIP}" muted playsinline></video></div></div>
  <div id="actions"><button class="yt">Like</button><button class="yt">Share</button></div>
</ytd-reel-video-renderer>`;
const SHORTS = `<!doctype html><html dark><head><style>
  body{margin:0;background:#0f0f0f}
  ytd-shorts,ytd-reel-video-renderer{display:block}
  ytd-reel-video-renderer:not([is-active]){display:none}
  #player-container{position:absolute;left:var(--sl,840px);top:64px;width:480px;height:calc(100vh - 96px);background:#345}
  #player-container video{width:100%;height:100%}
  #actions{position:absolute;left:calc(var(--sl,840px) + 492px);bottom:32px;width:56px;display:flex;flex-direction:column;align-items:center;gap:8px}
  .yt{width:44px;height:44px}
  ytd-engagement-panel-section-list-renderer{display:none;position:absolute;left:calc(var(--sl,840px) + 560px);top:64px;width:400px;height:calc(100vh - 96px)}
  ytd-engagement-panel-section-list-renderer[visibility$="EXPANDED"]{display:block}
  #navigation-button-down{position:fixed;right:20px;top:50%;width:44px;height:44px}
</style></head><body>
  <ytd-shorts>${reel(0, true)}${reel(1, false)}
    <ytd-engagement-panel-section-list-renderer target-id="engagement-panel-comments-section" visibility="ENGAGEMENT_PANEL_VISIBILITY_HIDDEN"></ytd-engagement-panel-section-list-renderer>
  </ytd-shorts>
  <div id="navigation-button-down"><button aria-label="Next video">Next</button></div>
  <button id="elsewhere" style="position:fixed;left:4px;top:4px">Elsewhere</button>
</body></html>`;
const WATCH = `<!doctype html><html dark><body>
  <div id="movie_player" class="html5-video-player" style="position:relative;width:960px;height:540px"><video muted playsinline></video>
    <div class="ytp-chrome-bottom"><div class="ytp-right-controls"><button class="ytp-button ytp-settings-button" aria-label="Settings"></button></div></div></div>
</body></html>`;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(req.url.startsWith('/shorts/') ? SHORTS : WATCH);
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true });
let failures = 0;
const show = (v) => JSON.stringify(v);
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${ok || !detail ? '' : `  [${detail}]`}`);
  if (!ok) failures++;
};

async function setup(store = {}, { path = '/shorts/abcdefghij0', width = 1920, height = 950 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => check(`no page error (${e.message})`, false));
  await page.addInitScript((initStore) => {
    window.__store = JSON.parse(JSON.stringify(initStore));
    window.__menu = [];
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = JSON.parse(JSON.stringify(v)); };
    window.GM_deleteValue = (k) => { delete window.__store[k]; };
    window.GM_listValues = () => Object.keys(window.__store);
    window.GM_registerMenuCommand = (name, cb) => { window.__menu.push({ name, cb }); return window.__menu.length; };
    window.GM_unregisterMenuCommand = () => {};
    window.GM_info = { script: { version: '8.27' } };
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
    // What the clip does: ended events, and seeks (the browser goes back to the start of a looping clip with one)
    window.__seen = { ended: 0, seeking: 0, play: 0 };
    for (const t of Object.keys(window.__seen)) document.addEventListener(t, () => { window.__seen[t]++; }, true);
  }, store);
  await page.goto(base + path);
  await page.addScriptTag({ content: COLLECTION });
  await page.waitForTimeout(250);
  return { ctx, page };
}
const ON = { 'ytc.vfShorts': true };
const GLOBAL = { 'ytc.vfGlobal': { contrast: 110 } };
const btn = (page) => page.locator('#ytc-vf-shorts-btn');
const pop = (page) => page.locator('#ytc-vf-popover');
const paused = (page, id = 's0') => page.evaluate((i) => document.getElementById(i).paused, id);
const filterOf = (page, id = 's0') => page.evaluate((i) => document.getElementById(i).style.filter, id);
const stored = (page, key) => page.evaluate((k) => window.__store[k], key);
const playing = (page, id = 's0') => page.evaluate((i) => { document.getElementById(i).play(); }, id);
const open = async (page) => { await btn(page).click(); await pop(page).waitFor(); };
const close = (page) => page.locator('.ytc-vf-close').click();
// True once the page gets there, false after 4s
const until = (page, fn, arg) => page.waitForFunction(fn, arg, { timeout: 4000, polling: 50 }).then(() => true, () => false);
const stops = (page) => until(page, () => { const v = document.getElementById('s0'); return v.ended && v.paused; });
// From now on the clip goes back to its start n times and never ends
const loops = async (page, n = 2) => {
  await page.evaluate(() => { window.__seen.ended = window.__seen.seeking = 0; });
  return (await until(page, (k) => window.__seen.seeking >= k, n)) && (await page.evaluate(() => window.__seen.ended)) === 0;
};
const slide = (page, id, value) => page.evaluate(([i, v]) => {
  const el = document.getElementById(i);
  el.value = String(v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}, [id, value]);
const swipe = async (page) => {
  await page.evaluate(() => {
    history.pushState({}, '', '/shorts/abcdefghij1');
    document.getElementById('r0').removeAttribute('is-active');
    document.getElementById('r1').setAttribute('is-active', '');
  });
  await page.waitForTimeout(150);
};
const saveVia = async (page, name) => { await page.click('#ytc-vf-save'); await page.getByRole('menuitem', { name }).click(); };
const settings = async (page, ...names) => {
  await page.evaluate(() => window.__menu.find((m) => m.name === 'Settings').cb());
  for (const name of names) {
    await page.locator('#ytc-panel button', { hasText: name }).filter({ has: page.locator('.ytc-chevron') }).first().click();
    await page.waitForTimeout(60);
  }
};

const sections = [];

// 1. The button
sections.push(async () => {
  let { ctx, page } = await setup(GLOBAL);
  check('off by default: no Filter button on Shorts', (await btn(page).count()) === 0);
  await page.evaluate(() => { window.__store['ytc.vfShorts'] = true; document.dispatchEvent(new Event('ytc-change')); });
  await page.waitForTimeout(150);
  check('turning Use filter in Shorts on adds one button', (await btn(page).count()) === 1);
  const look = await page.evaluate(() => {
    const b = document.getElementById('ytc-vf-shorts-btn');
    const watch = document.querySelector('.ytc-shorts-watch-btn');
    const css = (el) => { const c = getComputedStyle(el); return [c.width, c.height, c.borderRadius, c.backgroundColor, c.color].join(); };
    return { same: css(b) === css(watch), last: b.getBoundingClientRect().top > watch.getBoundingClientRect().top, inBar: !!b.closest('#r0 #actions'), label: b.parentElement.textContent, name: b.getAttribute('aria-label'), expanded: b.getAttribute('aria-expanded'), dot: !b.querySelector('.ytc-vf-dot').hidden };
  });
  check('it looks like the Watch button and comes last in the active Short\'s column', look.same && look.last && look.inBar && look.label === 'Filter', show(look));
  check('it has a name, says it is closed, and its dot shows a filter is active', look.name === 'Video Filter (Global Default)' && look.expanded === 'false' && look.dot, show(look));
  await swipe(page);
  check('swipe: the one button moves to the new Short', (await btn(page).count()) === 1 && (await page.evaluate(() => !!document.querySelector('#r1 #ytc-vf-shorts-btn'))));
  await page.evaluate(() => { window.__store['ytc.vfShorts'] = false; document.dispatchEvent(new Event('ytc-change')); });
  await page.waitForTimeout(80);
  check('turning it off removes the button', (await btn(page).count()) === 0);
  await ctx.close();

  ({ ctx, page } = await setup({ ...ON, 'ytc.shortsOn': false }));
  check('with Shorts Custom off the button is still there, with the same look',
    (await btn(page).evaluate((b) => { const c = getComputedStyle(b); return `${c.width} ${c.borderRadius}`; })) === '44px 50%' && (await btn(page).locator('.ytc-vf-dot').isHidden()));
  await ctx.close();
});

// 2. The popover leaves the Short playing or paused, as it was
sections.push(async () => {
  const { ctx, page } = await setup({ ...ON, ...GLOBAL });
  await playing(page);
  await open(page);
  check('opening keeps the Short playing', !(await paused(page)));
  check('opening moves the focus into the popover and marks the button as open',
    (await page.evaluate(() => document.activeElement.id)) === 'ytc-vf-popover' && (await btn(page).getAttribute('aria-expanded')) === 'true');
  await slide(page, 'ytc-vf-sl-saturation', 140);
  check('a slider changes the playing Short at once', (await filterOf(page)).includes('saturate(140%)') && !(await paused(page)));
  await close(page);
  check('closing keeps it playing', !(await paused(page)) && (await pop(page).count()) === 0);

  await open(page);
  await page.keyboard.press('Escape');
  check('Escape closes and gives the focus back to the button', !(await paused(page)) && (await page.evaluate(() => document.activeElement.id)) === 'ytc-vf-shorts-btn');

  await open(page);
  await page.locator('#elsewhere').click();
  check('a click elsewhere closes', !(await paused(page)) && (await pop(page).count()) === 0);

  await open(page);
  await page.mouse.click(1000, 300);
  check('a click on the Short keeps the popover open', (await pop(page).count()) === 1);
  await page.evaluate(() => document.getElementById('s0').pause());
  await close(page);
  check('paused by the user while open: closing leaves it paused', await paused(page));

  await open(page);
  check('paused before opening: it stays paused', await paused(page));
  await btn(page).click();
  check('the button closes it too, still paused', (await paused(page)) && (await pop(page).count()) === 0);

  await playing(page);
  await open(page);
  await slide(page, 'ytc-vf-sl-saturation', 180);
  const plays = () => page.evaluate(() => window.__seen.play);
  const before = await plays();
  await swipe(page);
  const closed = await until(page, () => !document.getElementById('ytc-vf-popover'));
  check('swipe while open: the popover closes and plays nothing by itself', closed && (await plays()) === before);
  check('swipe while open: unsaved changes stay behind', (await filterOf(page, 's1')) === 'contrast(110%)' && (await filterOf(page)) === '', await filterOf(page, 's1'));
  await ctx.close();
});

// 3. Where it opens
sections.push(async () => {
  const rects = (page) => page.evaluate(() => {
    const r = (el) => { const q = el.getBoundingClientRect(); return { l: Math.round(q.left), r: Math.round(q.right), t: Math.round(q.top), b: Math.round(q.bottom) }; };
    return { pop: r(document.getElementById('ytc-vf-popover')), btn: r(document.getElementById('ytc-vf-shorts-btn')), short: r(document.querySelector('[is-active] #player-container')), vw: innerWidth, vh: innerHeight };
  });
  let { ctx, page } = await setup(ON);
  await open(page);
  let r = await rects(page);
  check('room on the right: beside the buttons, level with the Short\'s bottom', r.pop.l === r.btn.r + 12 && r.pop.b === r.short.b, show(r));
  await page.locator('.ytc-vf-close').click();
  await page.evaluate(() => document.querySelector('ytd-engagement-panel-section-list-renderer').setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED'));
  await open(page);
  r = await rects(page);
  check('Comments open: left of the Short', r.pop.r === r.short.l - 12, show(r));
  await ctx.close();

  ({ ctx, page } = await setup({ ...ON, 'ytc.vfHeight': 'tall' }, { width: 1440, height: 900 }));
  await page.evaluate(() => document.documentElement.style.setProperty('--sl', '600px'));
  await open(page);
  r = await rects(page);
  check('no room on the right: left of the Short', r.pop.r === r.short.l - 12, show(r));
  check('Filter panel height counts on Shorts too', r.pop.b - r.pop.t > 500, show(r));
  await ctx.close();

  ({ ctx, page } = await setup(ON, { width: 620, height: 700 }));
  await page.evaluate(() => document.documentElement.style.setProperty('--sl', '40px'));
  await open(page);
  r = await rects(page);
  check('narrow window: over the Short and inside the window', r.pop.l >= r.short.l && r.pop.r <= r.short.r && r.pop.b === r.short.b - 12 && r.pop.t >= 0, show(r));
  await ctx.close();
});

// 4. Saving from the popover
sections.push(async () => {
  const { ctx, page } = await setup({ ...ON, ...GLOBAL, 'ytc.vfVideos': { abcdefghij0: { brightness: 50, at: 1 } } });
  const state = () => pop(page).locator('.ytc-vf-state').textContent();
  const preset = () => page.locator('#ytc-vf-mode option:checked').textContent();
  await open(page);
  check('nothing saved for Shorts: Global Default, and a filter saved for that video id is ignored', (await state()) === 'Global Default' && (await preset()) === 'Global Default' && (await filterOf(page)) === 'contrast(110%)');
  await page.click('#ytc-vf-save');
  check('Save filter names both defaults, a preset and the reset', show(await page.getByRole('menuitem').allTextContents()) === show(['Save as Shorts Default', 'Save as Global Default', 'Save as new preset', 'Reset Shorts Default']));
  check('Reset Shorts Default is greyed out with nothing to reset', await page.getByRole('menuitem', { name: 'Reset Shorts Default' }).isDisabled());
  await page.click('#ytc-vf-save');
  await slide(page, 'ytc-vf-sl-saturation', 140);
  check('a change reads as unsaved', (await state()) === 'Unsaved changes');
  await saveVia(page, 'Save as Shorts Default');
  const own = await stored(page, 'ytc.vfShortsFilter');
  check('Save as Shorts Default stores it apart from Global Default', own.saturation === 140 && own.contrast === 110 && (await stored(page, 'ytc.vfGlobal')).saturation === undefined, show(own));
  check('header and Preset read Shorts Default', (await state()) === 'Shorts Default' && (await preset()) === 'Shorts Default');
  await page.locator('#ytc-vf-mode').selectOption('neutral');
  await page.locator('#ytc-vf-mode').selectOption('shorts');
  check('Shorts Default can be picked again in Preset', (await filterOf(page)).includes('saturate(140%)') && (await state()) === 'Shorts Default');
  await swipe(page);
  check('the next Short uses it', (await filterOf(page, 's1')).includes('saturate(140%)'));
  await btn(page).click();
  await slide(page, 'ytc-vf-sl-contrast', 130);
  await saveVia(page, 'Save as Global Default');
  check('Save as Global Default also updates an own Shorts Default, so the Short keeps its look',
    (await stored(page, 'ytc.vfGlobal')).contrast === 130 && (await stored(page, 'ytc.vfShortsFilter')).contrast === 130);
  await slide(page, 'ytc-vf-sl-contrast', 90);
  await saveVia(page, 'Save as Shorts Default');
  await page.click('#ytc-vf-save');
  await page.getByRole('menuitem', { name: 'Reset Shorts Default' }).click();
  check('Reset Shorts Default needs a second click', (await stored(page, 'ytc.vfShortsFilter')).contrast === 90 && (await page.getByRole('menuitem', { name: 'Click again to reset' }).count()) === 1);
  await page.keyboard.press('Escape');
  await page.click('#ytc-vf-save');
  check('Escape stands it down', (await page.getByRole('menuitem', { name: 'Reset Shorts Default' }).count()) === 1);
  await page.getByRole('menuitem', { name: 'Reset Shorts Default' }).click();
  await page.getByRole('menuitem', { name: 'Click again to reset' }).click();
  check('after it, Shorts use Global Default again', (await stored(page, 'ytc.vfShortsFilter')) === undefined && (await filterOf(page, 's1')).includes('contrast(130%)') && (await preset()) === 'Global Default');
  await ctx.close();

  const watch = await setup({ ...ON, ...GLOBAL, 'ytc.vfShortsFilter': { contrast: 60 } }, { path: '/watch?v=abcdefghij0' });
  check('videos do not use Shorts Default', (await watch.page.evaluate(() => document.querySelector('#movie_player video').style.filter)) === 'contrast(110%)' && (await btn(watch.page).count()) === 0);
  await watch.ctx.close();
});

// 5. Keys and the wheel in the popover do not reach YouTube
sections.push(async () => {
  const { ctx, page } = await setup(ON);
  await page.evaluate(() => { window.__got = []; for (const t of ['keydown', 'wheel']) document.addEventListener(t, (e) => window.__got.push(e.key || t)); });
  await open(page);
  await page.locator('#ytc-vf-sl-brightness').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  check('arrow keys move the slider, not the Short', (await page.locator('#ytc-vf-sl-brightness').inputValue()) === '101' && show(await page.evaluate(() => window.__got)) === '[]');
  await page.locator('.ytc-vf-sliders').hover();
  await page.mouse.wheel(0, 2000);
  await page.waitForTimeout(150);
  check('the wheel scrolls the list and does not go on to the next Short', (await page.evaluate(() => document.querySelector('.ytc-vf-sliders').scrollTop)) > 100 && show(await page.evaluate(() => window.__got)) === '[]');
  await ctx.close();
});

// 6. The Short loops while the popover is open, whatever Loop Short and Auto-advance say
sections.push(async () => {
  const OFF = { ...ON, 'ytc.shortsLoop': false };
  let { ctx, page } = await setup(OFF);
  await playing(page);
  check('Loop Short off: the Short stops at its end', await stops(page));
  await open(page);
  check('opening then plays it again, and it loops', await loops(page));
  await page.evaluate(() => { document.getElementById('s0').loop = false; });
  check('it still loops when YouTube turns the loop off', await loops(page));
  check('Loop Short itself stays off', (await stored(page, 'ytc.shortsLoop')) === false && (await page.locator('[data-ytc-shorts-loop-btn]').first().getAttribute('aria-pressed')) === 'false');
  await close(page);
  check('after closing it stops at its end again', await stops(page));
  await ctx.close();

  ({ ctx, page } = await setup(OFF));
  await open(page);
  await page.waitForTimeout(300);
  check('Loop Short off: a paused Short is not played', await paused(page));
  await playing(page);
  check('and loops once the user plays it', await loops(page));
  await ctx.close();

  ({ ctx, page } = await setup({ ...OFF, 'ytc.shortsAutoAdvance': true, 'ytc.shortsAutoAdvanceDelay': 1 }));
  await page.evaluate(() => {
    window.__next = 0;
    document.querySelector('#navigation-button-down button').addEventListener('click', () => { window.__next++; });
    // Opened from inside the page, so a slow run cannot miss the countdown of one second
    document.getElementById('s0').addEventListener('ended', () => setTimeout(() => document.getElementById('ytc-vf-shorts-btn').click(), 100), { once: true });
  });
  await playing(page);
  await pop(page).waitFor();
  check('auto-advance: opening during the countdown stops it, and the Short loops', (await loops(page, 3)) && (await page.evaluate(() => window.__next)) === 0);
  await close(page);
  check('after closing it ends and goes on to the next Short', await until(page, () => window.__next === 1));
  await ctx.close();

  // YouTube loops every Short itself
  ({ ctx, page } = await setup({ ...ON, 'ytc.shortsOn': false }));
  await page.evaluate(() => { document.getElementById('s0').loop = true; });
  await playing(page);
  await open(page);
  check('Shorts Custom off: the Short goes on looping', await loops(page));
  await close(page);
  check('and after closing too', await loops(page));
  await ctx.close();
});

// 7. Settings
sections.push(async () => {
  const { ctx, page } = await setup(GLOBAL);
  const row = () => page.locator('#ytc-panel button', { hasText: /^Shorts Default/ }).locator('.ytc-value').textContent();
  const mode = () => page.locator('#ytc-vf-s-mode option:checked').textContent();
  const back = async () => { await page.locator('#ytc-panel .ytc-back').click(); await page.waitForTimeout(60); };
  await settings(page, 'Video Filter');
  check('the module page has no toggle for Shorts and does not scroll', (await page.getByRole('button', { name: /Use filter in Shorts/ }).count()) === 0 && (await page.locator('#ytc-panel').evaluate((el) => el.scrollHeight <= el.clientHeight)));
  check('Shorts Default reads Off at first', (await row()) === 'Off');
  await page.locator('#ytc-panel button', { hasText: /^Shorts Default/ }).click();
  const toggle = page.getByRole('button', { name: /Use filter in Shorts/ });
  const aligned = await page.evaluate(() => {
    const x = (el) => Math.round(el.getBoundingClientRect().left);
    const t = document.querySelector('#ytc-panel .ytc-ctl-text');
    const p = document.querySelector('#ytc-panel label[for="ytc-vf-s-mode"]');
    return [x(t), x(p), t.getBoundingClientRect().top < p.getBoundingClientRect().top];
  });
  check('Use filter in Shorts is on top, in line with Preset', aligned[0] === aligned[1] && aligned[2], show(aligned));
  check('off: Preset and every slider are disabled', (await toggle.getAttribute('aria-pressed')) === 'false' && (await page.locator('#ytc-vf-s-mode').isDisabled()) &&
    (await page.locator('#ytc-panel .ytc-vf-box input[type="range"]').evaluateAll((els) => els.length === 14 && els.every((el) => el.disabled))) && (await page.locator('#ytc-panel .ytc-vf-box').evaluate((el) => el.inert)));
  await toggle.click();
  check('on: they work, and Preset starts at Use Global Default with its values', (await page.locator('#ytc-vf-s-mode').isEnabled()) && (await mode()) === 'Use Global Default' && (await page.locator('#ytc-vf-s-contrast').inputValue()) === '110');
  check('Use Global Default is the first choice and is not cut off', (await page.locator('#ytc-vf-s-mode option').first().textContent()) === 'Use Global Default' &&
    (await page.locator('#ytc-vf-s-mode').evaluate((el) => { const c = document.createElement('canvas').getContext('2d'); const s = getComputedStyle(el); c.font = s.font; return c.measureText('Use Global Default').width <= el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) + 1; })));
  check('the Short behind follows', (await filterOf(page)) === 'contrast(110%)');
  await back();
  check('the row reads Use Global Default', (await row()) === 'Use Global Default');
  await page.locator('#ytc-panel button', { hasText: /^Global Default/ }).click();
  await slide(page, 'ytc-vf-g-contrast', 120);
  check('a Global Default change reaches Shorts that follow it', (await filterOf(page)) === 'contrast(120%)');
  await back();
  await page.locator('#ytc-panel button', { hasText: /^Shorts Default/ }).click();
  await page.evaluate(() => { const el = document.getElementById('ytc-vf-s-saturation'); el.value = '150'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  check('dragging shows on the Short and turns Preset to Custom before it is stored', (await filterOf(page)).includes('saturate(150%)') && (await mode()) === 'Custom' && (await stored(page, 'ytc.vfShortsFilter')) === undefined);
  await slide(page, 'ytc-vf-s-saturation', 150);
  check('letting go stores Shorts Default, Global Default stays', (await stored(page, 'ytc.vfShortsFilter')).saturation === 150 && (await stored(page, 'ytc.vfGlobal')).saturation === 100);
  await back();
  check('the row reads Custom', (await row()) === 'Custom');
  await page.locator('#ytc-panel button', { hasText: /^Global Default/ }).click();
  await slide(page, 'ytc-vf-g-contrast', 80);
  check('a Global Default change leaves Shorts with their own filter alone', (await filterOf(page)).includes('contrast(120%)'));
  await back();
  await page.locator('#ytc-panel button', { hasText: /^Shorts Default/ }).click();
  await page.locator('#ytc-vf-s-mode').selectOption('vivid');
  check('a preset can be picked', (await mode()) === 'Vivid' && (await stored(page, 'ytc.vfShortsFilter')).contrast === 112);
  await toggle.click();
  check('turning the toggle off keeps the filter for later', (await stored(page, 'ytc.vfShortsFilter')).contrast === 112 && (await filterOf(page)) === '' && (await mode()) === 'Vivid');
  await toggle.click();
  await page.locator('#ytc-vf-s-mode').selectOption('global');
  check('Use Global Default drops the own filter', (await stored(page, 'ytc.vfShortsFilter')) === undefined && (await filterOf(page)) === 'contrast(80%)' && (await mode()) === 'Use Global Default');
  await page.locator('#ytc-vf-s-mode').selectOption('cool');
  await back();
  await page.getByRole('button', { name: 'Reset Video Filter' }).click();
  await page.getByRole('button', { name: 'Click again to reset Video Filter' }).click();
  check('Reset Video Filter clears it', (await stored(page, 'ytc.vfShortsFilter')) === undefined && (await stored(page, 'ytc.vfShorts')) === undefined && (await row()) === 'Off');
  await ctx.close();
});

// 8. Backups
sections.push(async () => {
  const OWN = { contrast: 90, saturation: 130 };
  const { ctx, page } = await setup({ ...GLOBAL, 'ytc.vfShortsFilter': OWN });
  await settings(page, 'Video Filter', 'Backup', 'Export');
  const row = page.locator('.ytc-bk-item', { hasText: 'Shorts Default' });
  check('Export lists Shorts Default, checked', (await row.locator('input').isChecked()) && (await row.locator('.ytc-bk-cnt').textContent()) === '2 changes');
  await ctx.close();

  const importing = async (store, data, rowName = 'Shorts Default') => {
    const s = await setup(store);
    await settings(s.page, 'Video Filter', 'Backup', 'Import');
    await s.page.locator('#ytc-panel textarea').first().fill(JSON.stringify(data));
    await s.page.locator('#ytc-vf-import').waitFor();
    const it = s.page.locator('#ytc-vf-import-preview .ytc-bk-item', { hasText: rowName });
    return { ...s, it, count: await it.locator('.ytc-bk-cnt').textContent() };
  };
  const file = { script: 'youtube-custom-collection', feature: 'videoFilter', format: 1, shorts: OWN };
  let s = await importing(GLOBAL, file);
  check('Import, no own Shorts Default yet: New', s.count === 'New', s.count);
  await s.page.click('#ytc-vf-import');
  check('Import sets it on one click and says so', (await stored(s.page, 'ytc.vfShortsFilter')).saturation === 130 && (await s.page.locator('#ytc-panel .ytc-status').last().textContent()) === 'Set your Shorts Default.');
  await s.ctx.close();
  s = await importing({ 'ytc.vfShortsFilter': { contrast: 70 } }, { ...file, global: { brightness: 90 } });
  check('Import over an own Shorts Default: Replaces yours', s.count === 'Replaces yours', s.count);
  await s.page.click('#ytc-vf-import');
  check('Import asks for a second click for both defaults', (await s.page.locator('#ytc-vf-import').textContent()) === 'Click again to replace 2 of yours' && (await stored(s.page, 'ytc.vfShortsFilter')).contrast === 70);
  await s.page.click('#ytc-vf-import');
  check('and then replaces both', (await stored(s.page, 'ytc.vfShortsFilter')).contrast === 90 && (await stored(s.page, 'ytc.vfGlobal')).brightness === 90 && (await s.page.locator('#ytc-panel .ytc-status').last().textContent()) === 'Replaced your Global Default and Shorts Default.');
  await s.ctx.close();
  s = await importing({ 'ytc.vfShortsFilter': OWN }, { script: 'youtube-custom-collection', format: 1, settings: { vfShortsFilter: OWN } });
  check('Import from a full backup reads it too: Same as yours', s.count === 'Same as yours', s.count);
  await s.ctx.close();

  // The root Backup takes it like any other setting
  const root = await setup(GLOBAL);
  await root.page.evaluate(() => window.__menu.find((m) => m.name === 'Settings').cb());
  await root.page.locator('#ytc-panel button', { hasText: 'Backup' }).first().click();
  await root.page.getByRole('button', { name: /^Import/ }).click();
  const rootImport = async (vfShortsFilter) => {
    await root.page.locator('#ytc-backup').fill(JSON.stringify({ script: 'youtube-custom-collection', format: 1, settings: { vfShorts: true, vfShortsFilter } }));
    await root.page.locator('#ytc-import').click();
    await root.page.waitForTimeout(80);
    return stored(root.page, 'ytc.vfShortsFilter');
  };
  check('the root Backup imports it and skips a broken one', (await rootImport(OWN))?.saturation === 130 && (await rootImport({ contrast: 9999 }))?.contrast !== 9999);
  await root.ctx.close();
});

// 9. Preset names
sections.push(async () => {
  const kept = { id: 'pold00001', name: 'Shorts Default', at: 1, contrast: 77 };
  const { ctx, page } = await setup({ ...ON, 'ytc.vfPresets': [kept] });
  await open(page);
  check('a preset saved earlier as "Shorts Default" still loads', (await page.locator('#ytc-vf-mode option[value="pold00001"]').count()) === 1);
  await slide(page, 'ytc-vf-sl-contrast', 66);
  await saveVia(page, 'Save as new preset');
  await page.fill('#ytc-vf-pop-name', 'global default');
  check('a new preset cannot take the name Global Default', await page.locator('#ytc-vf-pop-save').isDisabled());
  await ctx.close();
});

const queue = [...sections];
await Promise.all([1, 2, 3].map(async () => { for (let s; (s = queue.shift());) await s(); }));
await browser.close();
server.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
