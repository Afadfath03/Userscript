import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';


const SCRIPTS = [
  { file: 'youtube-custom-collection.user.js', bundle: true, attr: 'data-ytc-off' },
];

const FIXTURE = `<!doctype html><html><body><div id="feed">
  <ytd-rich-item-renderer id="a"><a href="/watch?v=aaa">A</a><yt-badge-shape>Members only</yt-badge-shape></ytd-rich-item-renderer>
  <ytd-rich-item-renderer id="b"><a href="/watch?v=bbb">B</a><yt-badge-shape>4K</yt-badge-shape></ytd-rich-item-renderer>
  <ytd-rich-item-renderer id="c"><a href="/watch?v=ccc">C</a><yt-badge-shape>Members only</yt-badge-shape><yt-badge-shape>4K</yt-badge-shape></ytd-rich-item-renderer>
  <ytd-rich-item-renderer id="d"><yt-badge-shape>Members only</yt-badge-shape><span>no link</span></ytd-rich-item-renderer>
  <ytd-rich-item-renderer id="e"><a href="/watch?v=eee">E</a><yt-badge-shape>YouTube featured</yt-badge-shape></ytd-rich-item-renderer>
  <ytd-rich-item-renderer id="f"><a href="/watch?v=fff">F</a><yt-badge-shape>Featured</yt-badge-shape></ytd-rich-item-renderer>
</div>
<ytd-rich-grid-renderer>
  <div id="contents">
    <ytd-rich-section-renderer id="featured-section">
      <div id="content">
        <ytd-rich-shelf-renderer id="featured-shelf">
          <div id="rich-shelf-header">
            <span id="title">Top hyped videos this week</span>
            <yt-badge-shape id="featured-badge">YouTube featured</yt-badge-shape>
          </div>
          <div id="contents">
            <ytd-rich-item-renderer id="featured-card"><a href="/watch?v=hyped1">Hyped 1</a><yt-badge-shape>#26 hyped</yt-badge-shape></ytd-rich-item-renderer>
          </div>
        </ytd-rich-shelf-renderer>
      </div>
    </ytd-rich-section-renderer>
    <ytd-rich-section-renderer id="regular-section">
      <div id="content">
        <ytd-rich-shelf-renderer id="regular-shelf">
          <div id="rich-shelf-header"><span id="title">Recommended</span></div>
          <div id="contents">
            <ytd-rich-item-renderer id="shelf-mem-card"><a href="/watch?v=smem">SM</a><yt-badge-shape>Members only</yt-badge-shape></ytd-rich-item-renderer>
            <ytd-rich-item-renderer id="shelf-free-card"><a href="/watch?v=sfree">SF</a></ytd-rich-item-renderer>
          </div>
        </ytd-rich-shelf-renderer>
      </div>
    </ytd-rich-section-renderer>
    <ytd-shelf-renderer id="vm-shelf">
      <div id="title-container"><yt-badge-view-model><badge-shape>YouTube featured</badge-shape></yt-badge-view-model></div>
      <div id="items"><ytd-video-renderer><a href="/watch?v=vms1">VMS</a></ytd-video-renderer></div>
    </ytd-shelf-renderer>
    <ytd-rich-section-renderer id="late-section">
      <div id="content">
        <ytd-rich-shelf-renderer>
          <div id="rich-shelf-header"><yt-badge-shape id="late-badge"></yt-badge-shape></div>
          <div id="contents"><ytd-rich-item-renderer><a href="/watch?v=late1">Late</a></ytd-rich-item-renderer></div>
        </ytd-rich-shelf-renderer>
      </div>
    </ytd-rich-section-renderer>
    <ytd-rich-section-renderer id="brand-featured-section">
      <div class="ytdRichSectionRendererContent">
        <ytd-brand-video-shelf-renderer id="brand-featured-shelf">
          <div id="section-header-container">
            <yt-section-header-view-model>
              <h2>Top hyped videos this week</h2>
              <span class="ytSectionHeaderViewModelBadges">
                <badge-shape class="ytBadgeShapeHost"><div class="ytBadgeShapeText">YouTube featured</div></badge-shape>
              </span>
            </yt-section-header-view-model>
          </div>
          <div id="visible-video-container">
            <yt-lockup-view-model id="brand-hyped-card"><a href="/watch?v=bhyped1">BH1</a><badge-shape>#46 hyped</badge-shape></yt-lockup-view-model>
          </div>
        </ytd-brand-video-shelf-renderer>
      </div>
    </ytd-rich-section-renderer>
    <ytd-rich-section-renderer id="brand-regular-section">
      <div class="ytdRichSectionRendererContent">
        <ytd-brand-video-shelf-renderer id="brand-regular-shelf">
          <div id="section-header-container"><yt-section-header-view-model><h2>Recommended shelf</h2></yt-section-header-view-model></div>
          <div id="visible-video-container">
            <yt-lockup-view-model id="brand-mem-card"><a href="/watch?v=bmem1">BM</a><badge-shape>Members only</badge-shape></yt-lockup-view-model>
            <yt-lockup-view-model id="brand-free-card"><a href="/watch?v=bfree1">BF</a></yt-lockup-view-model>
          </div>
        </ytd-brand-video-shelf-renderer>
      </div>
    </ytd-rich-section-renderer>
  </div>
</ytd-rich-grid-renderer>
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

for (const spec of SCRIPTS) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check(`${spec.file}: no page error (${e.message})`, false));

  if (spec.bundle) {
    await page.addInitScript(() => {
      window.__store = {};
      window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
      window.GM_setValue = (k, v) => { window.__store[k] = v; };
      window.GM_deleteValue = (k) => { delete window.__store[k]; };
      window.GM_registerMenuCommand = () => 1;
      window.GM_unregisterMenuCommand = () => {};
      window.GM_info = { script: { version: '1.6' } };
      window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
    });
  }

  await page.goto(`${base}/watch?v=aaa`);
  await page.addScriptTag({ content: readFileSync(scriptPath(spec.file), 'utf8') });
  await page.waitForTimeout(150);

  const state = () =>
    page.evaluate((attr) => {
      const read = (id) => {
        const el = document.getElementById(id);
        return {
          hidden: getComputedStyle(el).display === 'none' || el.hasAttribute(attr),
          attr: el.getAttribute(attr),
        };
      };
      return {
        a: read('a'), b: read('b'), c: read('c'), d: read('d'), e: read('e'), f: read('f'),
        featuredSection: read('featured-section'),
        regularSection: read('regular-section'),
        shelfMemCard: read('shelf-mem-card'),
        shelfFreeCard: read('shelf-free-card'),
        vmShelf: read('vm-shelf'),
        lateSection: read('late-section'),
        brandFeaturedSection: read('brand-featured-section'),
        brandRegularSection: read('brand-regular-section'),
        brandMemCard: read('brand-mem-card'),
        brandFreeCard: read('brand-free-card'),
      };
    }, spec.attr);

  let s = await state();
  check(`${spec.file}: members card hidden with its video id`, s.a.hidden && s.a.attr === 'aaa');
  check(`${spec.file}: ordinary badge card kept`, s.b.hidden === false);
  check(`${spec.file}: two-badge members card hidden`, s.c.hidden && s.c.attr === 'ccc');
  check(`${spec.file}: card without a link still hidden`, s.d.hidden && s.d.attr === '');
  check(`${spec.file}: youtube featured promo visible by default while quietFeatured is off`, s.e.hidden === false);
  check(`${spec.file}: youtube featured shelves visible by default while quietFeatured is off`,
    s.featuredSection.hidden === false && s.vmShelf.hidden === false && s.brandFeaturedSection.hidden === false);
  check(`${spec.file}: regular shelf stays visible when only inner card is members-only`,
    s.regularSection.hidden === false && s.shelfMemCard.hidden && s.shelfFreeCard.hidden === false);
  check(`${spec.file}: brand shelf stays visible when only inner lockup card is members-only`,
    s.brandRegularSection.hidden === false && s.brandMemCard.hidden && s.brandFreeCard.hidden === false);

  // Enabling quietFeatured hides featured promo cards and all shelf variants (including brand-video-shelf)
  await page.evaluate(() => {
    window.__store['ytc.quietFeatured'] = true;
    document.dispatchEvent(new Event('ytc-change'));
  });
  await page.waitForTimeout(100);
  s = await state();
  check(`${spec.file}: youtube featured promo hidden when quietFeatured is on`, s.e.hidden && s.e.attr === 'eee');
  check(`${spec.file}: other featured badge kept`, s.f.hidden === false);
  check(`${spec.file}: youtube featured shelf header hides section`, s.featuredSection.hidden && s.featuredSection.attr === 'hyped1');
  check(`${spec.file}: yt-badge-view-model shelf header hides ytd-shelf-renderer`, s.vmShelf.hidden && s.vmShelf.attr === 'vms1');
  check(`${spec.file}: brand-video-shelf with yt-section-header-view-model featured badge hides section`,
    s.brandFeaturedSection.hidden && s.brandFeaturedSection.attr === 'bhyped1');
  check(`${spec.file}: empty shelf badge stays visible before text arrives`, s.lateSection.hidden === false);

  // Late text inserted into an already-mounted empty badge hides the shelf
  await page.evaluate(() => {
    document.getElementById('late-badge').textContent = 'YouTube featured';
  });
  await page.waitForTimeout(200);
  s = await state();
  check(`${spec.file}: late text on shelf badge hides section`, s.lateSection.hidden && s.lateSection.attr === 'late1');

  // Removing the shelf header badge restores the shelf even if an inner card is members-only
  await page.evaluate(() => {
    const sec = document.getElementById('featured-section');
    document.getElementById('featured-badge').remove();
    const card = document.getElementById('featured-card');
    const b = document.createElement('yt-badge-shape');
    b.textContent = 'Members only';
    card.append(b);
    sec.dataset.tick = '1';
  });
  await page.waitForTimeout(200);
  s = await state();
  check(`${spec.file}: removing shelf badge unhides shelf despite inner members card`, s.featuredSection.hidden === false && s.featuredSection.attr === null);

  // Disabling quietMembersOnly keeps quietFeatured hidden independently
  await page.evaluate(() => {
    window.__store['ytc.quietMembersOnly'] = false;
    document.dispatchEvent(new Event('ytc-change'));
  });
  await page.waitForTimeout(100);
  s = await state();
  check(`${spec.file}: disabling quietMembersOnly unhides members cards while keeping featured hidden`,
    s.a.hidden === false && s.brandMemCard.hidden === false && s.e.hidden && s.vmShelf.hidden && s.brandFeaturedSection.hidden);

  // Re-enabling quietMembersOnly and disabling quietFeatured restores featured items while hiding members
  await page.evaluate(() => {
    delete window.__store['ytc.quietMembersOnly'];
    window.__store['ytc.quietFeatured'] = false;
    document.dispatchEvent(new Event('ytc-change'));
  });
  await page.waitForTimeout(100);
  s = await state();
  check(`${spec.file}: disabling quietFeatured restores featured cards and shelves while keeping members hidden`,
    s.a.hidden && s.brandMemCard.hidden && s.e.hidden === false && s.vmShelf.hidden === false && s.lateSection.hidden === false && s.brandFeaturedSection.hidden === false);

  // Recycle: the hidden card now holds an unrelated, free video
  await page.evaluate(() => {
    const card = document.getElementById('a');
    card.querySelector('a').setAttribute('href', '/watch?v=zzz');
    card.querySelector('yt-badge-shape').textContent = '4K';
    card.append(document.createElement('span'));
  });
  await page.waitForTimeout(200);
  s = await state();
  check(`${spec.file}: recycled card is visible again`, s.a.hidden === false && s.a.attr === null);

  // Recycle into another members-only video: stays hidden, with the new id
  await page.evaluate(() => {
    const card = document.getElementById('c');
    card.querySelector('a').setAttribute('href', '/watch?v=ccc2&list=x');
    card.append(document.createElement('span'));
  });
  await page.waitForTimeout(200);
  s = await state();
  check(`${spec.file}: members card keeps hiding after recycle`, s.c.hidden && s.c.attr === 'ccc2');

  // A card that gains a link keeps hiding, now bound to that id
  await page.evaluate(() => {
    const card = document.getElementById('d');
    const link = document.createElement('a');
    link.setAttribute('href', '/watch?v=yyy');
    link.textContent = 'D';
    card.append(link);
  });
  await page.waitForTimeout(200);
  s = await state();
  check(`${spec.file}: link added later binds the id`, s.d.hidden === true);

  await ctx.close();
}

await browser.close();
server.close();
console.log(failures ? `\n${failures} failure(s)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
