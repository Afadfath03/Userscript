import { chromium, scriptPath } from '../harness.mjs';
import { readFileSync } from 'node:fs';
import http from 'node:http';

const SCRIPT = readFileSync(scriptPath('youtube-custom-collection.user.js'), 'utf8');

// YouTube uses the same section for a game, an album and a podcast; only the badge tells them apart
const heroCard = (id, badge, title) => `<ytd-item-section-renderer id="${id}" section-identifier="hero-card"><div id="contents"><yt-card-view-model>
  <yt-hero-card-body-view-model><yt-thumbnail-badge-view-model class="ytHeroCardBodyViewModelBadge"><badge-shape><div class="ytBadgeShapeText">${badge}</div></badge-shape></yt-thumbnail-badge-view-model>
  <yt-content-metadata-view-model><span>${title}</span></yt-content-metadata-view-model></yt-hero-card-body-view-model></yt-card-view-model></div></ytd-item-section-renderer>`;

const FIXTURE = `<!doctype html><html><body>
  <ytd-thumbnail id="thumb"><video id="preview" muted playsinline></video></ytd-thumbnail>
  <div id="movie_player"><video id="main" muted playsinline></video></div>
  <div class="ytp-ce-element" id="card">end screen card</div>
  <button class="ytp-button ytp-cards-button" id="info-button">i</button>
  <div class="ytp-cards-teaser" id="info-teaser">teaser</div>
  <div class="iv-drawer" id="info-drawer">cards</div>
  <button class="ytp-button ytp-settings-button" id="player-settings">settings</button>
  <ytd-watch-flexy id="flexy">
    <div id="chat-container">chat</div>
    <ytd-playlist-panel-renderer id="side-playlist">playlist</ytd-playlist-panel-renderer>
    <div id="donation-shelf">donation</div>
    <div id="related"><ytd-watch-next-secondary-results-renderer><a href="/watch?v=rel12345678">related</a></ytd-watch-next-secondary-results-renderer></div>
  </ytd-watch-flexy>
  <div id="outside"><div id="related">YouTube keeps a second element with this id outside the watch page</div></div>
  <div id="cinematics">ambient glow</div>
  <ytd-reel-shelf-renderer id="shelf">shorts</ytd-reel-shelf-renderer>
  <ytd-rich-section-renderer id="section"><ytd-reel-shelf-renderer>shorts</ytd-reel-shelf-renderer></ytd-rich-section-renderer>
  <grid-shelf-view-model id="search-shorts-grid"><ytm-shorts-lockup-view-model-v2><a href="/shorts/abc12345678">short</a></ytm-shorts-lockup-view-model-v2></grid-shelf-view-model>
  <grid-shelf-view-model id="search-regular-grid"><yt-lockup-view-model><a href="/watch?v=reg12345678">video</a></yt-lockup-view-model></grid-shelf-view-model>
  <ytd-rich-section-renderer id="games-section"><div id="content"><ytd-rich-shelf-renderer id="games-shelf"><a href="/gaming/games"><span id="title">Top live games</span></a></ytd-rich-shelf-renderer></div></ytd-rich-section-renderer>
  <ytd-rich-section-renderer id="news-section"><div id="content"><ytd-rich-shelf-renderer id="news-shelf"><div id="rich-shelf-header"><span id="title">Breaking news</span></div></ytd-rich-shelf-renderer></div></ytd-rich-section-renderer>
  <ytd-rich-section-renderer id="news-link-section"><div id="content"><ytd-rich-shelf-renderer><a href="/feed/news_destination"><span id="title">Local headlines</span></a></ytd-rich-shelf-renderer></div></ytd-rich-section-renderer>
  <ytd-rich-section-renderer id="video-titled-news"><div id="content"><ytd-rich-shelf-renderer><div id="contents"><ytd-rich-item-renderer><a id="video-title" href="/watch?v=999">Breaking news</a></ytd-rich-item-renderer></div></ytd-rich-shelf-renderer></div></ytd-rich-section-renderer>
  <ytd-rich-section-renderer id="regular-section"><div id="content"><ytd-rich-shelf-renderer><a href="/watch?v=123"><span id="title">Recommended</span></a></ytd-rich-shelf-renderer></div></ytd-rich-section-renderer>
  <ytd-comments id="comments">comments</ytd-comments>
  <ytd-live-chat-frame id="chat">chat</ytd-live-chat-frame>
  <ytd-mealbar-promo-renderer id="promo">promo</ytd-mealbar-promo-renderer>
  <div id="merch-shelf">merch</div>
  <div id="ticket-shelf"><ytd-ticket-shelf-renderer id="tickets">Event Tickets</ytd-ticket-shelf-renderer></div>
  <ytd-guide-renderer id="sidebar">
    <ytd-guide-section-renderer id="sec-primary">
      <ytd-guide-entry-renderer id="guide-home"><a href="/">Home</a></ytd-guide-entry-renderer>
      <ytd-guide-entry-renderer id="guide"><a href="/shorts/">Shorts</a></ytd-guide-entry-renderer>
    </ytd-guide-section-renderer>
    <ytd-guide-section-renderer id="sec-you">
      <ytd-guide-entry-renderer><a href="/feed/history">History</a></ytd-guide-entry-renderer>
      <ytd-guide-entry-renderer><a href="https://studio.youtube.com/channel/UC123/videos">Your videos</a></ytd-guide-entry-renderer>
    </ytd-guide-section-renderer>
    <ytd-guide-collapsible-section-entry-renderer id="sec-you-collapsible">
      <a href="/feed/you">You</a>
    </ytd-guide-collapsible-section-entry-renderer>
    <ytd-guide-section-renderer id="sec-subs">
      <ytd-guide-entry-renderer><a href="/feed/channels">Subscriptions</a></ytd-guide-entry-renderer>
    </ytd-guide-section-renderer>
    <ytd-guide-section-renderer id="sec-more">
      <ytd-guide-entry-renderer><a href="/premium">YouTube Premium</a></ytd-guide-entry-renderer>
      <ytd-guide-entry-renderer><a href="https://music.youtube.com/">YouTube Music</a></ytd-guide-entry-renderer>
      <ytd-guide-entry-renderer><a href="https://www.youtubekids.com/">YouTube Kids</a></ytd-guide-entry-renderer>
      <ytd-guide-entry-renderer><a href="/new">YouTube Labs</a></ytd-guide-entry-renderer>
    </ytd-guide-section-renderer>
    <ytd-guide-section-renderer id="sec-explore">
      <ytd-guide-entry-renderer><a href="/channel/UC-9-kyTW8ZkZNDHQJ6FgpwQ">Music</a></ytd-guide-entry-renderer>
      <ytd-guide-entry-renderer><a href="/feed/storefront?bp=ogUCKAI%3D">Movies</a></ytd-guide-entry-renderer>
      <ytd-guide-entry-renderer><a href="/gaming">Gaming</a></ytd-guide-entry-renderer>
    </ytd-guide-section-renderer>
    <div id="footer">About Copyright</div>
  </ytd-guide-renderer>
  <ytd-donation-shelf-renderer id="donation">donation</ytd-donation-shelf-renderer>
  <ytd-feed-filter-chip-bar-renderer id="chips">chips</ytd-feed-filter-chip-bar-renderer>
  <ytd-rich-item-renderer id="postcard"><ytd-post-renderer>post</ytd-post-renderer></ytd-rich-item-renderer>
  <ytd-clarification-renderer id="clarification">info</ytd-clarification-renderer>
  <ytd-playlist-panel-renderer id="playlist">playlist</ytd-playlist-panel-renderer>
  <ytd-feed-nudge-renderer id="nudge">nudge</ytd-feed-nudge-renderer>
  <ytd-channel-video-player-renderer id="chvideo">featured</ytd-channel-video-player-renderer>
  <div class="ytp-suggested-action" id="suggested">bubble</div>
  <ytd-info-panel-container-renderer id="bigpanel">panel</ytd-info-panel-container-renderer>
  <ytd-miniplayer id="miniplayer">mini</ytd-miniplayer>
  <ytd-watch-metadata id="watch-meta">
    <div id="actions">
      <div id="top-level-buttons-computed">
        <segmented-like-dislike-button-view-model id="action-like"><button aria-label="like this video">Like</button></segmented-like-dislike-button-view-model>
        <yt-button-view-model id="action-share"><button aria-label="Share">Share</button></yt-button-view-model>
      </div>
      <div id="flexible-item-buttons">
        <yt-button-view-model id="action-ask"><button aria-label="Ask">Ask</button></yt-button-view-model>
        <ytd-download-button-renderer id="action-download"><button aria-label="Download">Download</button></ytd-download-button-renderer>
        <yt-button-view-model id="action-clip"><button aria-label="Clip">Clip</button></yt-button-view-model>
        <yt-button-view-model id="action-thanks"><button aria-label="Thanks">Thanks</button></yt-button-view-model>
      </div>
    </div>
    <div id="description">
      <ytd-expandable-metadata-renderer id="desc-summary" has-video-summary><video-summary-content-view-model>Summary</video-summary-content-view-model></ytd-expandable-metadata-renderer>
      <ytd-structured-description-content-renderer id="structured-description">
        <div id="items">
          <ytd-item-section-renderer id="desc-ask" section-identifier="youchat-section"><button aria-label="Ask questions">Ask questions</button></ytd-item-section-renderer>
          <ytd-video-description-transcript-section-renderer id="desc-transcript">Transcript</ytd-video-description-transcript-section-renderer>
          <ytd-video-description-infocards-section-renderer id="desc-channel-card">Channel card</ytd-video-description-infocards-section-renderer>
          <ytd-item-section-renderer id="desc-video-details" section-identifier="video-details-section">Video details</ytd-item-section-renderer>
          <yt-video-attributes-section-view-model id="desc-people"><div class="videoAttributesSectionViewModelHost"><h3 class="videoAttributesSectionViewModelTitle">People mentioned</h3><span class="videoAttributesSectionViewModelSubtitle">2 people</span></div></yt-video-attributes-section-view-model>
          <yt-video-attributes-section-view-model id="desc-places"><div class="videoAttributesSectionViewModelHost"><h3 class="videoAttributesSectionViewModelTitle">Places mentioned</h3></div></yt-video-attributes-section-view-model>
          <ytd-horizontal-card-list-renderer id="desc-music" has-video-attribute-view-models>Music 1 song</ytd-horizontal-card-list-renderer>
          <ytd-horizontal-card-list-renderer id="desc-cards">Another card list</ytd-horizontal-card-list-renderer>
          ${heroCard('desc-game', 'Game', 'Minecraft')}
          ${heroCard('desc-album', 'Album', 'Game')}
          ${heroCard('desc-podcast', 'Podcast', 'The Game Show')}
        </div>
      </ytd-structured-description-content-renderer>
    </div>
  </ytd-watch-metadata>
  <ytd-shorts id="shorts-page">
    <div class="navigation-container" id="shorts-nav-container">
      <div id="navigation-button-up"><button aria-label="Previous video">Up</button></div>
      <div id="navigation-button-down"><button aria-label="Next video">Down</button></div>
    </div>
    <reel-action-bar-view-model id="shorts-bar">
      <like-button-view-model id="shorts-like"><button aria-label="like this video">54K</button></like-button-view-model>
      <dislike-button-view-model id="shorts-dislike"><button aria-label="Dislike this video">Dislike</button></dislike-button-view-model>
      <button-view-model id="shorts-comment"><button aria-label="View 396 comments">396</button></button-view-model>
      <toggle-button-view-model id="shorts-save"><a aria-label="Save">Save</a></toggle-button-view-model>
      <button-view-model id="shorts-share"><button aria-label="Share">Share</button></button-view-model>
      <button-view-model id="shorts-remix"><button aria-label="Remix">Remix</button></button-view-model>
      <pivot-button-view-model id="shorts-sound"><a aria-label="See more videos using this sound">Sound</a></pivot-button-view-model>
    </reel-action-bar-view-model>
  </ytd-shorts>
</body></html>`;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(FIXTURE);
});
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext();
const page = await ctx.newPage();
let failures = 0;
const check = (name, ok) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}`);
  if (!ok) failures++;
};
page.on('pageerror', (e) => check(`no page error (${e.message})`, false));

await page.addInitScript(() => {
  window.__store = {};
  window.__menu = [];
  window.__paused = [];
  window.GM_getValue = (k, d) => (k in window.__store ? window.__store[k] : d);
  window.GM_setValue = (k, v) => { window.__store[k] = v; };
  window.GM_deleteValue = (k) => { delete window.__store[k]; };
  window.GM_registerMenuCommand = (name, cb) => { window.__menu.push({ name, cb }); return window.__menu.length; };
  window.GM_unregisterMenuCommand = () => {};
  window.GM_info = { script: { version: '2.2' } };
  window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16);
  window.arm = (id) => {
    document.getElementById(id).pause = () => { window.__paused.push(id); };
  };
  window.firePlaying = (id) => document.getElementById(id).dispatchEvent(new Event('playing'));
  window.wasPaused = (id) => window.__paused.includes(id);
});

await page.goto(`${base}/watch?v=abc`);
await page.addScriptTag({ content: SCRIPT });
await page.waitForTimeout(150);

const display = (selector) =>
  page.evaluate((sel) => getComputedStyle(document.querySelector(sel)).display, selector);
const set = (key, value) =>
  page.evaluate(([k, v]) => {
    window.__store[k] = v;
    document.dispatchEvent(new Event('ytc-change'));
  }, [key, value]);

await page.evaluate(() => window.__menu[0].cb());
await page.waitForTimeout(80);
await page.getByRole('button', { name: /Quiet Page/ }).click();
await page.waitForTimeout(80);
const subs = await page.locator('#ytc-panel .ytc-group button span:first-child').allTextContents();
check('panel lists 7 sub-sections (Playback, Feed & Cards, Watch Page, Shorts, Channel & Player, Sidebar, Header)',
  JSON.stringify(subs) === JSON.stringify(['Playback', 'Feed & Cards', 'Watch Page', 'Shorts', 'Channel & Player', 'Sidebar', 'Header']));
await page.getByRole('button', { name: /Feed & Cards/ }).click();
await page.waitForTimeout(60);
const featuredRowDefaultOff = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('#ytc-panel button')].find((b) => b.textContent.includes('Hide YouTube featured'));
  return !!btn && btn.getAttribute('aria-pressed') === 'false';
});
check('Feed & Cards has Hide YouTube featured toggle off by default', featuredRowDefaultOff);
await page.getByRole('button', { name: 'Back', exact: true }).click();
await page.waitForTimeout(60);
await page.getByRole('button', { name: /^Shorts/ }).click();
await page.waitForTimeout(60);
const infoDisabledOff = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('#ytc-panel button')].find((b) => b.textContent.includes('Hide Info button'));
  return !!btn && btn.disabled && btn.classList.contains('is-disabled');
});
check('Hide Info button is rendered and greyed out while Show Description button is off', infoDisabledOff);
await page.getByRole('button', { name: 'Back', exact: true }).click();
await page.waitForTimeout(60);
await page.getByRole('button', { name: /Playback/ }).click();
await page.waitForTimeout(60);
const infoCardsRow = page.locator('#ytc-panel button', { hasText: 'Hide info cards' });
check('Playback sub-section has Hide info cards off by default', (await infoCardsRow.getAttribute('aria-pressed')) === 'false');
check('Playback sub-section has 3 toggles on plus Dismiss paused prompt',
  (await page.locator('#ytc-panel button[aria-pressed="true"]').count()) === 3 &&
  (await page.getByLabel('Dismiss paused prompt').inputValue()) === 'yes');
await infoCardsRow.click();
await page.getByRole('button', { name: 'Back', exact: true }).click();
await page.waitForTimeout(60);
check('Playback counts Hide info cards: 5 of 5 on', (await page.getByRole('button', { name: /^Playback/ }).textContent()).includes('5 of 5 on'));
await set('ytc.quietInfoCards', false);
await page.getByRole('button', { name: /^Watch Page/ }).click();
await page.waitForTimeout(60);
check('Watch Page has Hide related videos right after Hide live chat, off by default', await page.evaluate(() => {
  const rows = [...document.querySelectorAll('#ytc-panel button[aria-pressed]')];
  const at = rows.findIndex((b) => b.textContent.includes('Hide related videos'));
  return at > 0 && rows[at].getAttribute('aria-pressed') === 'false' && rows[at - 1].textContent.includes('Hide live chat');
}));
await page.getByRole('button', { name: 'Close' }).click();

// Defaults: playback levers on, every section visible
await page.evaluate(() => { window.arm('preview'); window.arm('main'); window.firePlaying('preview'); window.firePlaying('main'); });
check('previews are still paused by default', await page.evaluate(() => window.wasPaused('preview')));
check('main player is untouched', (await page.evaluate(() => window.wasPaused('main'))) === false);
check('end screen hidden by default', (await display('#card')) === 'none');
check('ambient hidden by default', (await display('#cinematics')) === 'none');

const sections = ['#info-button', '#info-teaser', '#info-drawer', '#flexy #related', '#shelf', '#section', '#search-shorts-grid', '#search-regular-grid', '#games-section', '#news-section', '#news-link-section', '#video-titled-news', '#regular-section', '#comments', '#chat', '#promo', '#merch-shelf', '#ticket-shelf', '#guide',
  '#sec-primary', '#sec-you', '#sec-you-collapsible', '#sec-subs', '#sec-more', '#sec-explore', '#footer',
  '#donation', '#chips', '#postcard', '#clarification', '#playlist', '#nudge', '#chvideo',
  '#suggested', '#bigpanel', '#miniplayer',
  '#action-like', '#action-ask', '#action-download', '#action-share', '#action-clip', '#action-thanks',
  '#desc-summary', '#desc-ask', '#desc-transcript', '#desc-channel-card', '#desc-video-details', '#desc-places', '#desc-music', '#desc-cards', '#desc-game', '#desc-album', '#desc-podcast',
  '#shorts-nav-container', '#shorts-like', '#shorts-dislike',
  '#shorts-comment', '#shorts-save', '#shorts-share', '#shorts-remix', '#shorts-sound'];
const visible = [];
for (const sel of sections) visible.push([sel, await display(sel)]);
check('every section is visible by default', visible.every(([, d]) => d !== 'none'));

// Hide People Mentioned (on by default) also covers the People mentioned section of the description
check('People mentioned description section is hidden by default', (await display('#desc-people')) === 'none');
await page.evaluate(() => {
  const el = document.createElement('yt-video-attributes-section-view-model');
  el.id = 'desc-people-id';
  const title = document.createElement('h3');
  title.className = 'videoAttributesSectionViewModelTitle';
  title.textContent = 'Orang-orang menyebut';
  el.append(title);
  document.querySelector('#structured-description #items').append(el);
});
await page.waitForTimeout(120);
check('a People mentioned section added later is hidden too, in Indonesian as well', (await display('#desc-people-id')) === 'none');
check('another attributes section with a different title stays visible', (await display('#desc-places')) !== 'none');
await set('ytc.quietPeopleMentioned', false);
await page.waitForTimeout(80);
check('People mentioned comes back when Hide People Mentioned is off',
  (await display('#desc-people')) !== 'none' && (await display('#desc-people-id')) !== 'none');
await set('ytc.quietPeopleMentioned', true);
await page.waitForTimeout(80);
check('and hides again when it is back on', (await display('#desc-people')) === 'none');

// Music section and event tickets: two switches, off by default
await set('ytc.quietDescMusic', true);
await page.waitForTimeout(80);
check('Music section hides when switched on, other card lists stay',
  (await display('#desc-music')) === 'none' && (await display('#desc-cards')) !== 'none' && (await display('#ticket-shelf')) !== 'none');
await set('ytc.quietTickets', true);
await page.waitForTimeout(80);
check('event tickets hide when switched on', (await display('#ticket-shelf')) === 'none' && (await display('#merch-shelf')) !== 'none');
await set('ytc.quietDescMusic', false);
await set('ytc.quietTickets', false);
await page.waitForTimeout(80);
check('Music section and event tickets come back when switched off',
  (await display('#desc-music')) !== 'none' && (await display('#ticket-shelf')) !== 'none');

// Game section: the album and podcast cards share its element, so only the badge decides
const setBadge = (id, text) =>
  page.evaluate(([i, t]) => { document.querySelector(`#${i} .ytBadgeShapeText`).firstChild.data = t; }, [id, text]);
await set('ytc.quietDescGame', true);
await page.waitForTimeout(80);
check('Game section hides when switched on', (await display('#desc-game')) === 'none');
check('album and podcast cards stay, also when their title says Game',
  (await display('#desc-album')) !== 'none' && (await display('#desc-podcast')) !== 'none');
await setBadge('desc-game', 'Album');
await setBadge('desc-podcast', 'Game');
await page.waitForTimeout(120);
check('a section YouTube reuses for the next video follows its new badge',
  (await display('#desc-game')) !== 'none' && (await display('#desc-podcast')) === 'none');
await setBadge('desc-game', 'Game');
await setBadge('desc-podcast', 'Podcast');
await page.evaluate(() => {
  const late = document.getElementById('desc-game').cloneNode(true);
  late.id = 'desc-game-late';
  late.removeAttribute('data-ytc-quiet-game');
  document.querySelector('#structured-description #items').append(late);
});
await page.waitForTimeout(120);
check('a Game section added later is hidden too', (await display('#desc-game-late')) === 'none' && (await display('#desc-game')) === 'none');
await set('ytc.quietNews', true);
await set('ytc.quietNews', false);
await setBadge('desc-podcast', 'Game');
await page.waitForTimeout(120);
check('Hide Game section keeps working after Hide news shelves is switched off', (await display('#desc-podcast')) === 'none');
await setBadge('desc-podcast', 'Podcast');
await set('ytc.quietDescGame', false);
await page.waitForTimeout(80);
check('Game section comes back when switched off, with no marker left behind',
  (await display('#desc-game')) !== 'none' && (await page.locator('[data-ytc-quiet-game]').count()) === 0);
await page.evaluate(() => document.getElementById('desc-game-late').remove());

// Info cards: the button, the pop-out and the opened list, but no other player button
const shown = async (...list) => (await Promise.all(list.map(display))).map((d) => d !== 'none').join();
await set('ytc.quietInfoCards', true);
await page.waitForTimeout(80);
check('info cards hide when switched on', (await shown('#info-button', '#info-teaser', '#info-drawer')) === 'false,false,false');
check('other player buttons and the related videos stay', (await shown('#player-settings', '#flexy #related')) === 'true,true');
await set('ytc.quietInfoCards', false);
await page.waitForTimeout(80);
check('info cards come back when switched off', (await shown('#info-button', '#info-teaser', '#info-drawer')) === 'true,true,true');

// Related videos: only the block on the watch page. Its links stay in the page for autoplay
await set('ytc.quietRelated', true);
await page.waitForTimeout(80);
check('related videos hide when switched on', (await display('#flexy #related')) === 'none');
check('chat, playlist, donation shelf and info cards stay', (await shown('#flexy #chat-container', '#side-playlist', '#flexy #donation-shelf', '#info-button')) === 'true,true,true,true');
check('the second element with the same id is not touched', (await display('#outside #related')) !== 'none');
check('links of the hidden related videos stay in the page', (await page.locator('#flexy #related a[href*="/watch?v="]').count()) === 1);
await set('ytc.quietOn', false);
await page.waitForTimeout(80);
check('related videos come back when Quiet Page is off', (await display('#flexy #related')) !== 'none');
await set('ytc.quietOn', true);
await set('ytc.quietRelated', false);
await page.waitForTimeout(80);
check('related videos come back when switched off', (await display('#flexy #related')) !== 'none');

// Turning a section on hides only that section
await set('ytc.quietComments', true);
await page.waitForTimeout(80);
check('comments hide when switched on', (await display('#comments')) === 'none');
check('other sections stay visible', (await display('#chat')) !== 'none' && (await display('#shelf')) !== 'none');

await set('ytc.quietShorts', true);
await page.waitForTimeout(80);
check('shorts shelf hides when switched on', (await display('#shelf')) === 'none');
check('shorts wrapper hides too', (await display('#section')) === 'none');
check('search grid-shelf-view-model Shorts shelf hides when switched on', (await display('#search-shorts-grid')) === 'none');
check('regular grid-shelf-view-model stays visible when Hide Shorts is on', (await display('#search-regular-grid')) !== 'none');
check('Top live games stays visible when only Shorts is on', (await display('#games-section')) !== 'none');

await set('ytc.quietTopLiveGames', true);
await page.waitForTimeout(80);
check('Top live games section hides when switched on', (await display('#games-section')) === 'none');
check('Top live games shelf hides too', (await display('#games-shelf')) === 'none');
check('regular rich section stays visible', (await display('#regular-section')) !== 'none');
check('Explore sidebar Gaming link stays visible', (await display('#sec-explore')) !== 'none');

await set('ytc.quietTopLiveGames', false);
await page.waitForTimeout(80);
check('Top live games restores when switched off', (await display('#games-section')) !== 'none');

await set('ytc.quietNews', true);
await page.waitForTimeout(80);
check('Breaking news shelf hides when switched on', (await display('#news-section')) === 'none');
check('news destination link shelf hides when switched on', (await display('#news-link-section')) === 'none');
check('headerless shelf with video titled Breaking news stays visible', (await display('#video-titled-news')) !== 'none');
check('regular rich section stays visible when news is on', (await display('#regular-section')) !== 'none');

await set('ytc.quietNews', false);
await page.waitForTimeout(80);
check('Breaking news shelf restores when switched off', (await display('#news-section')) !== 'none');

// Watch page action bar and description sections toggle independently (including both Ask toggles)
await set('ytc.quietActionAsk', true);
await page.waitForTimeout(80);
check('Ask action button hides when switched on', (await display('#action-ask')) === 'none');
check('Ask description section stays visible when only Ask action button is on', (await display('#desc-ask')) !== 'none');
check('Like button stays visible', (await display('#action-like')) !== 'none');

await set('ytc.quietDescAsk', true);
await set('ytc.quietActionDownload', true);
await set('ytc.quietActionShare', true);
await set('ytc.quietActionClip', true);
await set('ytc.quietActionThanks', true);
await set('ytc.quietDescSummary', true);
await set('ytc.quietDescTranscript', true);
await set('ytc.quietDescChannelCard', true);
await set('ytc.quietDescVideoDetails', true);
await page.waitForTimeout(80);
check('all watch action bar toggles hide their buttons',
  (await display('#action-download')) === 'none' &&
  (await display('#action-share')) === 'none' &&
  (await display('#action-clip')) === 'none' &&
  (await display('#action-thanks')) === 'none' &&
  (await display('#action-like')) !== 'none');
check('all watch description toggles hide their sections',
  (await display('#desc-summary')) === 'none' &&
  (await display('#desc-ask')) === 'none' &&
  (await display('#desc-transcript')) === 'none' &&
  (await display('#desc-channel-card')) === 'none' &&
  (await display('#desc-video-details')) === 'none');

await set('ytc.quietActionAsk', false);
await page.waitForTimeout(80);
check('Ask action button restores while Ask description section stays hidden',
  (await display('#action-ask')) !== 'none' && (await display('#desc-ask')) === 'none');

// Shorts action bar & navigation toggles + Info button gated by shortsDescBtn
const mountShortsCustomEls = () => page.evaluate(() => {
  const bar = document.getElementById('shorts-bar');
  if (!document.getElementById('shorts-info')) {
    const info = document.createElement('div');
    info.id = 'shorts-info';
    info.setAttribute('data-ytc-shorts-desc-btn', '');
    info.textContent = 'Info';
    bar.append(info);
  }
  if (!document.getElementById('shorts-nav-beside')) {
    const nav = document.createElement('div');
    nav.id = 'shorts-nav-beside';
    nav.setAttribute('data-ytc-shorts-nav-beside', '');
    nav.textContent = 'Nav';
    bar.prepend(nav);
  }
});

await set('ytc.quietShortsInfo', true);
await page.waitForTimeout(80);
await mountShortsCustomEls();
check('Shorts Info stays visible while Show Description button is off', (await display('#shorts-info')) !== 'none');

await set('ytc.shortsDescBtn', true);
await page.waitForTimeout(80);
await mountShortsCustomEls();
check('Shorts Info hides once Show Description button is on', (await display('#shorts-info')) === 'none');

await page.evaluate(() => window.__menu[0].cb());
await page.waitForTimeout(60);
await page.getByRole('button', { name: /Quiet Page/ }).click();
await page.waitForTimeout(60);
await page.getByRole('button', { name: /^Shorts/ }).click();
await page.waitForTimeout(60);
const infoEnabledOn = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('#ytc-panel button')].find((b) => b.textContent.includes('Hide Info button'));
  return !!btn && !btn.disabled && !btn.classList.contains('is-disabled');
});
check('Hide Info button becomes enabled when Show Description button is on', infoEnabledOn);
await page.getByRole('button', { name: 'Close' }).click();

await set('ytc.quietShortsLike', true);
await set('ytc.quietShortsDislike', true);
await set('ytc.quietShortsComment', true);
await set('ytc.quietShortsSave', true);
await set('ytc.quietShortsShare', true);
await set('ytc.quietShortsRemix', true);
await set('ytc.quietShortsSound', true);
await set('ytc.quietShortsNav', true);
await page.waitForTimeout(80);
await mountShortsCustomEls();
check('all Shorts action bar and navigation toggles hide their targets',
  (await display('#shorts-like')) === 'none' &&
  (await display('#shorts-dislike')) === 'none' &&
  (await display('#shorts-comment')) === 'none' &&
  (await display('#shorts-save')) === 'none' &&
  (await display('#shorts-share')) === 'none' &&
  (await display('#shorts-remix')) === 'none' &&
  (await display('#shorts-sound')) === 'none' &&
  (await display('#shorts-nav-container')) === 'none' &&
  (await display('#shorts-nav-beside')) === 'none');

await set('ytc.shortsDescBtn', false);
await page.waitForTimeout(80);
await mountShortsCustomEls();
check('turning Show Description button off stops hiding Shorts Info', (await display('#shorts-info')) !== 'none');

// Sidebar sections toggle independently without affecting Primary or You
await set('ytc.quietSidebarMore', true);
await page.waitForTimeout(80);
check('More from YouTube hides when switched on', (await display('#sec-more')) === 'none');
check('You section with studio link stays visible', (await display('#sec-you')) !== 'none');
check('Explore stays visible when only More is hidden', (await display('#sec-explore')) !== 'none');

await set('ytc.quietSidebarExplore', true);
await page.waitForTimeout(80);
check('Explore hides when switched on', (await display('#sec-explore')) === 'none');

await set('ytc.quietSidebarYou', true);
await set('ytc.quietSidebarSubscriptions', true);
await set('ytc.quietSidebarFooter', true);
await page.waitForTimeout(80);
check('You sections hide when switched on', (await display('#sec-you')) === 'none' && (await display('#sec-you-collapsible')) === 'none');
check('Subscriptions hides when switched on', (await display('#sec-subs')) === 'none');
check('sidebar footer hides when switched on', (await display('#footer')) === 'none');
check('Primary section stays visible', (await display('#sec-primary')) !== 'none');

await set('ytc.quietComments', false);
await page.waitForTimeout(80);
check('switching a section off restores it', (await display('#comments')) !== 'none');

// Unified sidebar layout (YouTube new guide: single section holding Home, Shorts, You, Subscriptions, and More collapsible)
await page.evaluate(() => {
  const sidebar = document.getElementById('sidebar');
  const unified = document.createElement('ytd-guide-section-renderer');
  unified.id = 'sec-unified';
  unified.innerHTML = '';
  const mkEntry = (id, href, label) => {
    const e = document.createElement('ytd-guide-entry-renderer');
    if (id) e.id = id;
    const a = document.createElement('a');
    a.setAttribute('href', href);
    a.textContent = label;
    e.append(a);
    return e;
  };
  const items = document.createElement('div');
  items.id = 'items';
  items.append(mkEntry('u-home', '/', 'Home'), mkEntry('u-shorts', '/shorts/', 'Shorts'));
  const you = document.createElement('ytd-guide-collapsible-section-entry-renderer');
  you.id = 'u-you';
  you.append(mkEntry('', '/feed/you', 'You'));
  const subs = document.createElement('ytd-guide-collapsible-section-entry-renderer');
  subs.id = 'u-subs';
  subs.append(mkEntry('', '/feed/subscriptions', 'Subscriptions'));
  const more = document.createElement('ytd-guide-collapsible-section-entry-renderer');
  more.id = 'u-more';
  const hdr = document.createElement('div');
  hdr.id = 'header';
  hdr.textContent = 'More';
  const wrap = document.createElement('div');
  wrap.id = 'section-items-wrapper';
  wrap.append(
    mkEntry('u-more-premium', '/premium', 'YouTube Premium'),
    mkEntry('u-more-labs', '/labs', 'YouTube Labs'),
    mkEntry('u-exp-gaming', '/gaming', 'Gaming'),
    mkEntry('u-exp-playables', '/playables', 'Playables'),
  );
  more.append(hdr, wrap);
  items.append(you, subs, more);
  unified.append(items);
  sidebar.append(unified);
});
await set('ytc.quietSidebarMore', false);
await set('ytc.quietSidebarExplore', false);
await set('ytc.quietSidebarYou', false);
await set('ytc.quietSidebarSubscriptions', false);
await set('ytc.quietSidebarExplore', true);
await page.waitForTimeout(80);
check('unified sidebar: Hide Explore keeps Home, Shorts, You, Subscriptions, More, and Premium visible while hiding Explore items',
  (await display('#sec-unified')) !== 'none' &&
  (await display('#u-home')) !== 'none' &&
  (await display('#u-shorts')) !== 'none' &&
  (await display('#u-you')) !== 'none' &&
  (await display('#u-subs')) !== 'none' &&
  (await display('#u-more')) !== 'none' &&
  (await display('#u-more-premium')) !== 'none' &&
  (await display('#u-exp-gaming')) === 'none' &&
  (await display('#u-exp-playables')) === 'none');

await set('ytc.quietSidebarExplore', false);
await set('ytc.quietSidebarMore', true);
await page.waitForTimeout(80);
check('unified sidebar: Hide More keeps Home, You, Subscriptions, and Explore items visible while hiding More items',
  (await display('#sec-unified')) !== 'none' &&
  (await display('#u-home')) !== 'none' &&
  (await display('#u-more')) !== 'none' &&
  (await display('#u-more-premium')) === 'none' &&
  (await display('#u-more-labs')) === 'none' &&
  (await display('#u-exp-gaming')) !== 'none');

await set('ytc.quietSidebarExplore', true);
await page.waitForTimeout(80);
check('unified sidebar: Hide Explore + Hide More hides the More collapsible while keeping Home, You, and Subscriptions visible',
  (await display('#sec-unified')) !== 'none' &&
  (await display('#u-home')) !== 'none' &&
  (await display('#u-you')) !== 'none' &&
  (await display('#u-subs')) !== 'none' &&
  (await display('#u-more')) === 'none');

// Feature off clears even the default-on levers
await set('ytc.quietOn', false);
await page.waitForTimeout(80);
check('feature off clears the playback classes', (await page.evaluate(() => [...document.documentElement.classList].filter((c) => c.startsWith('ytc-quiet-')).length)) === 0);
check('feature off restores the end screen', (await display('#card')) !== 'none');
await page.evaluate(() => { window.__paused = []; window.firePlaying('preview'); });
check('feature off leaves previews alone', (await page.evaluate(() => window.wasPaused('preview'))) === false);

await browser.close();
server.close();
console.log(failures ? `\n${failures} failure(s)` : '\nall checks passed');
process.exit(failures ? 1 : 0);
