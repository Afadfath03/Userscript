// ==UserScript==
// @name         YouTube Music: Quiet Page
// @namespace    https://github.com/Afadfath03/Userscript
// @version      1.1
// @description  Hides the Premium promos and the Shorts shelves on YouTube Music
// @author       Afadfath03
// @homepageURL  https://github.com/Afadfath03/Userscript
// @supportURL   https://github.com/Afadfath03/Userscript/issues
// @downloadURL  https://raw.githubusercontent.com/Afadfath03/Userscript/main/scripts/youtube-music/youtube-music-quiet-page.user.js
// @updateURL    https://raw.githubusercontent.com/Afadfath03/Userscript/main/scripts/youtube-music/youtube-music-quiet-page.user.js
// @icon         https://raw.githubusercontent.com/Afadfath03/Userscript/main/assets/icons/youtube-music/youtube-music-quiet-page.png
// @license      MIT
// @match        https://music.youtube.com/*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// ==/UserScript==

(() => {
  // The promos and shelves live on the page, not in a player frame
  if (window.self !== window.top) return;

  const PROMOS = 'ytq.promos';
  const SHORTS = 'ytq.shorts';
  const TICK = 1000;

  const on = (key) => GM_getValue(key, true) === true;
  const squash = (s) => s.replace(/\s+/g, ' ').trim().toLowerCase();

  const style = document.createElement('style');
  style.id = 'ytq-style';
  (document.head || document.documentElement).append(style);

  const PROMO_CSS = [
    'ytmusic-mealbar-promo-renderer',
    'ytmusic-statement-banner-renderer',
    'ytmusic-background-promo-renderer',
  ].join(', ');

  let painted = '';
  function paint() {
    const rules = [];
    if (on(SHORTS)) rules.push('[data-ytq-off="shorts"] { display: none !important; }');
    if (on(PROMOS)) rules.push(`${PROMO_CSS}, [data-ytq-off="promo"] { display: none !important; }`);
    const css = rules.join('\n');
    if (css === painted) return;
    painted = css;
    style.textContent = css;
  }

  const SHELVES = 'ytmusic-carousel-shelf-renderer, ytmusic-shelf-renderer, ytmusic-item-section-renderer';
  // Add other UI languages here; case and spacing are normalized
  const SHORTS_TITLES = new Set(['shorts', 'shorts video']);

  function shelfTitle(shelf) {
    const header = shelf.querySelector(
      ':scope > #header, :scope > .header, :scope > ytmusic-carousel-shelf-basic-header-renderer, :scope > ytmusic-shelf-header-renderer'
    );
    if (header) return header.querySelector('#title, yt-formatted-string.title, .title');
    return shelf.querySelector(':scope > #title, :scope > yt-formatted-string.title, :scope > .title');
  }

  function hideShorts() {
    for (const shelf of document.querySelectorAll(SHELVES)) {
      const title = shelfTitle(shelf);
      const isShorts = Boolean(title && SHORTS_TITLES.has(squash(title.textContent)));
      if (isShorts) shelf.setAttribute('data-ytq-off', 'shorts');
      else if (shelf.getAttribute('data-ytq-off') === 'shorts') shelf.removeAttribute('data-ytq-off');
    }
  }

  function hidePromos() {
    for (const entry of document.querySelectorAll('ytmusic-guide-entry-renderer')) {
      const premiumLink = entry.querySelector('a[href*="premium"]');
      const anyLink = entry.querySelector('a[href]');
      const text = squash(entry.textContent);
      // A playlist can be called Premium too, so an ordinary link without "premium" in its href is left alone
      const isPromo = Boolean(premiumLink || (!anyLink && text.includes('premium') && text.length <= 24));
      if (isPromo) entry.setAttribute('data-ytq-off', 'promo');
      else if (entry.getAttribute('data-ytq-off') === 'promo') entry.removeAttribute('data-ytq-off');
    }
  }

  function tick() {
    paint();
    if (on(SHORTS)) hideShorts();
    if (on(PROMOS)) hidePromos();
  }

  let menuIds = [];
  function drawMenu() {
    if (typeof GM_registerMenuCommand !== 'function') return;
    if (typeof GM_unregisterMenuCommand === 'function') {
      for (const id of menuIds) GM_unregisterMenuCommand(id);
    }
    const flip = (key) => () => {
      GM_setValue(key, !on(key));
      drawMenu();
      tick();
    };
    menuIds = [
      GM_registerMenuCommand(`${on(PROMOS) ? 'Show' : 'Hide'} promo banners`, flip(PROMOS)),
      GM_registerMenuCommand(`${on(SHORTS) ? 'Show' : 'Hide'} Shorts shelves`, flip(SHORTS)),
    ];
  }

  // A tick per second catches shelves the page adds long after it finished loading
  setInterval(tick, TICK);
  document.addEventListener('yt-navigate-finish', tick);
  drawMenu();
  tick();
})();
