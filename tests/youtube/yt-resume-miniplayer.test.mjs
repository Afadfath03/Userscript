// Quiet Page > Channel & Player > Close "Continue watching" miniplayer: closes only the miniplayer YouTube opens by
// itself for an unfinished video. The fixture copies the order seen on the live site: that one becomes visible with an
// empty subtitle and gets its label later, one the user opens has its subtitle before it is visible.
import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const SCRIPT = readFileSync(scriptPath('youtube-custom-collection.user.js'), 'utf8');
const FIXTURE = `<!doctype html><html><body>
  <ytd-miniplayer class="ytdMiniplayerComponentHost" style="display:none"><div class="ytdMiniplayerComponentContent">
    <div id="player"></div>
    <ytd-miniplayer-info-bar><h1 class="ytdMiniplayerInfoBarTitle"></h1><div class="ytdMiniplayerInfoBarSubtitle"><h1></h1></div></ytd-miniplayer-info-bar>
  </div></ytd-miniplayer>
</body></html>`;
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(FIXTURE);
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true });
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${ok || !detail ? '' : `  [${detail}]`}`);
  if (!ok) failures++;
};

async function newPage(store = {}) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => check(`no page error (${e.message})`, false));
  await page.addInitScript((s) => {
    window.__store = s;
    window.__menu = [];
    window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
    window.GM_setValue = (k, v) => { window.__store[k] = v; };
    window.GM_deleteValue = (k) => { delete window.__store[k]; };
    window.GM_registerMenuCommand = (name, cb) => { window.__menu.push({ name, cb }); return window.__menu.length; };
    window.GM_unregisterMenuCommand = () => {};
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);

    window.closes = 0;
    const mini = () => document.querySelector('ytd-miniplayer');
    const subtitle = () => mini().querySelector('.ytdMiniplayerInfoBarSubtitle');
    window.setSubtitle = (text, index) => {
      const span = document.createElement('span');
      span.textContent = text;
      subtitle().querySelector('h1').replaceChildren(...(text ? [span] : []));
      subtitle().querySelector('.ytdMiniplayerInfoBarPlaylistIndex')?.remove();
      if (!index) return;
      const el = document.createElement('div');
      el.className = 'ytdMiniplayerInfoBarPlaylistIndex';
      el.textContent = index;
      subtitle().append(el);
    };
    window.show = () => { mini().style.display = 'flex'; };
    window.addClose = () => {
      const btn = document.createElement('button');
      btn.className = 'ytp-miniplayer-close-button';
      // YouTube clears the label a moment after the click, not at once
      btn.addEventListener('click', () => {
        window.closes++;
        setTimeout(() => { btn.remove(); window.setSubtitle(''); mini().style.display = 'none'; }, 70);
      });
      document.getElementById('player').replaceChildren(btn);
    };
    window.isOpen = () => mini().style.display !== 'none';
    // What the user would see: the box is there and nothing hides it
    window.isSeen = () => {
      const c = getComputedStyle(mini().querySelector('.ytdMiniplayerComponentContent'));
      return window.isOpen() && c.visibility === 'visible' && c.opacity === '1';
    };
    window.marked = () => document.querySelectorAll('[data-ytc-quiet-resume]').length;
  }, store);
  await page.goto(`${base}/`);
  await page.addScriptTag({ content: SCRIPT });
  await page.waitForTimeout(100);
  return page;
}
const ON = { 'ytc.quietResumeMini': true };
const read = (page) => page.evaluate(() => ({ open: isOpen(), seen: isSeen(), closes, marked: marked() }));
const set = (page, key, value) => page.evaluate(([k, v]) => {
  window.__store[k] = v;
  document.dispatchEvent(new Event('ytc-change'));
}, [key, value]);
const sections = [];

sections.push(async () => {
  const page = await newPage();
  await page.evaluate(() => { show(); addClose(); setSubtitle('Continue watching'); });
  await page.waitForTimeout(150);
  let r = await read(page);
  check('off by default: the Continue watching miniplayer stays', r.seen && r.closes === 0, JSON.stringify(r));

  await page.evaluate(() => window.__menu.find((m) => m.name === 'Settings').cb());
  await page.locator('#ytc-panel button', { hasText: 'Quiet Page' }).first().click();
  await page.locator('#ytc-panel button', { hasText: 'Channel & Player' }).first().click();
  const row = page.locator('#ytc-panel button', { hasText: 'Close "Continue watching" miniplayer' });
  check('the switch is in Channel & Player, off', (await row.getAttribute('aria-pressed')) === 'false');
  await row.click();
  await page.waitForTimeout(200);
  r = await read(page);
  check('switching it on closes the one that is open', !r.open && r.closes === 1 && r.marked === 0, JSON.stringify(r));
  check('the setting is stored', (await page.evaluate(() => window.__store['ytc.quietResumeMini'])) === true);
});

sections.push(async () => {
  const page = await newPage(ON);
  await page.evaluate(() => { show(); addClose(); });
  await page.waitForTimeout(60);
  let r = await read(page);
  check('it is never seen: hidden while its subtitle is still empty', r.open && !r.seen && r.closes === 0, JSON.stringify(r));
  await page.evaluate(() => setSubtitle('Continue watching'));
  await page.waitForTimeout(40);
  r = await read(page);
  check('still hidden while YouTube closes it', !r.seen && r.closes === 1, JSON.stringify(r));
  await page.evaluate(() => document.body.append(document.createElement('i')));
  await page.waitForTimeout(150);
  r = await read(page);
  check('closed with a single click', !r.open && r.closes === 1 && r.marked === 0, JSON.stringify(r));

  await page.evaluate(() => { show(); addClose(); setSubtitle('Teruskan menonton'); });
  await page.waitForTimeout(200);
  r = await read(page);
  check('a second one in the same tab closes too, in Indonesian as well', !r.open && r.closes === 2, JSON.stringify(r));

  await page.evaluate(() => { show(); setSubtitle('Continue watching'); });
  await page.waitForTimeout(80);
  r = await read(page);
  check('without a close button yet it waits, hidden', r.open && !r.seen && r.closes === 2, JSON.stringify(r));
  await page.evaluate(() => addClose());
  await page.waitForTimeout(200);
  r = await read(page);
  check('and closes once the button is there', !r.open && r.closes === 3, JSON.stringify(r));
});

sections.push(async () => {
  const page = await newPage(ON);
  await page.evaluate(() => { setSubtitle('Wifies'); addClose(); show(); });
  await page.waitForTimeout(20);
  let r = await read(page);
  check('a miniplayer the user opened shows at once', r.seen, JSON.stringify(r));
  await page.waitForTimeout(150);
  r = await read(page);
  check('and stays open', r.seen && r.closes === 0 && r.marked === 0, JSON.stringify(r));
  await page.evaluate(() => setSubtitle('Continue watching', '1 / 182'));
  await page.waitForTimeout(150);
  r = await read(page);
  check('a playlist named Continue watching stays open', r.seen && r.closes === 0, JSON.stringify(r));
});

sections.push(async () => {
  const page = await newPage({ ...ON, 'ytc.quietOn': false });
  await page.evaluate(() => { show(); addClose(); });
  await page.waitForTimeout(60);
  check('Quiet Page off: nothing is held back', (await read(page)).seen);
  await page.evaluate(() => setSubtitle('Continue watching'));
  await page.waitForTimeout(150);
  let r = await read(page);
  check('Quiet Page off: nothing is closed', r.seen && r.closes === 0, JSON.stringify(r));

  const other = await newPage(ON);
  await other.evaluate(() => { show(); setSubtitle('Continue watching'); });
  await other.waitForTimeout(80);
  await set(other, 'ytc.quietResumeMini', false);
  await other.waitForTimeout(80);
  r = await read(other);
  check('switching it off shows a waiting one again, with no marker left behind', r.seen && r.marked === 0, JSON.stringify(r));
});

// If YouTube never fills in the subtitle, the miniplayer must not stay invisible
sections.push(async () => {
  const page = await newPage(ON);
  await page.evaluate(() => { show(); addClose(); });
  await page.waitForTimeout(100);
  const before = (await read(page)).seen;
  await page.evaluate(() => document.getAnimations().forEach((a) => a.finish()));
  await page.waitForTimeout(50);
  check('hiding an empty one ends by itself', !before && (await read(page)).seen);
});

await Promise.all(sections.map((s) => s()));
await browser.close();
server.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
