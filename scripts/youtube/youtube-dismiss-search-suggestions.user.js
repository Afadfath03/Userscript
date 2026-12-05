// ==UserScript==
// @name         YouTube: Dismiss Search Suggestions
// @namespace    https://github.com/Afadfath03/Userscript
// @version      1.1
// @description  Dismisses stuck search suggestion dropdowns after submitting a search or clicking outside on YouTube
// @author       Afadfath03
// @homepageURL  https://github.com/Afadfath03/Userscript
// @supportURL   https://github.com/Afadfath03/Userscript/issues
// @downloadURL  https://raw.githubusercontent.com/Afadfath03/Userscript/main/scripts/youtube/youtube-dismiss-search-suggestions.user.js
// @updateURL    https://raw.githubusercontent.com/Afadfath03/Userscript/main/scripts/youtube/youtube-dismiss-search-suggestions.user.js
// @icon         https://raw.githubusercontent.com/Afadfath03/Userscript/main/assets/icons/youtube/youtube-dismiss-search-suggestions.png
// @license      MIT
// @match        https://www.youtube.com/*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// ==/UserScript==

(() => {
  'use strict';

  // Embeds and live chat frames do not carry the masthead search bar
  if (window.self !== window.top) return;

  const KEY = 'ytdss.on';
  const SEARCH_ROOT = 'yt-searchbox, ytd-searchbox';
  const SEARCH_INPUT = [
    'yt-searchbox input[name="search_query"]',
    'yt-searchbox input.ytSearchboxComponentInput',
    'ytd-searchbox input#search',
    'input[name="search_query"]',
  ].join(',');
  const SUGGESTIONS = [
    '.ytSearchboxComponentSuggestionsContainer',
    'yt-searchbox [role="listbox"]',
    '.gstl_50 .sbdd_b',
  ].join(',');
  const FOLLOW_UPS = [150, 450, 900];
  const FALLBACK_DELAY = 50;

  const on = () => GM_getValue(KEY, true) === true;

  let dismissing = false;
  let userFocusedSearch = false;
  let pendingTimers = [];
  let fallbackTimer = 0;

  function isVisible(el) {
    if (!el || !el.isConnected || el.getClientRects().length === 0) return false;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    return el.getBoundingClientRect().height > 0;
  }

  function getSearchInput() {
    return document.querySelector(SEARCH_INPUT);
  }

  function hasVisibleSuggestions() {
    for (const el of document.querySelectorAll(SUGGESTIONS)) {
      if (isVisible(el)) return true;
    }
    return false;
  }

  function isInsideSearch(target) {
    if (!(target instanceof Element)) return false;
    return Boolean(target.closest(SEARCH_ROOT) || target.closest(SUGGESTIONS));
  }

  function clearPending() {
    for (const id of pendingTimers) clearTimeout(id);
    pendingTimers = [];
    clearTimeout(fallbackTimer);
    fallbackTimer = 0;
  }

  function dismiss(force = false) {
    if (!on() || dismissing) return false;
    const input = getSearchInput();
    if (!input) return false;
    const active = document.activeElement;
    const panelOpen = hasVisibleSuggestions();
    if (!panelOpen && !(force && active === input)) return false;

    dismissing = true;
    const scope = input.closest(SEARCH_ROOT) || input;
    const containEscape = (ev) => {
      if (dismissing && ev.key === 'Escape') ev.stopPropagation();
    };
    scope.addEventListener('keydown', containEscape);
    try {
      const prev = active && active !== input && active !== document.body && active.isConnected ? active : null;
      // yt-searchbox can leave the dropdown open after losing focus, so re-focus briefly to trigger its close handler
      if (active !== input) input.focus({ preventScroll: true });
      input.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Escape',
        code: 'Escape',
        keyCode: 27,
        which: 27,
        bubbles: true,
        composed: true,
        cancelable: true,
      }));
      input.blur();
      if (prev && prev.isConnected && typeof prev.focus === 'function') {
        prev.focus({ preventScroll: true });
      }
      return true;
    } finally {
      scope.removeEventListener('keydown', containEscape);
      dismissing = false;
    }
  }

  function scheduleAfterSearch() {
    if (!on()) return;
    clearPending();
    dismiss(true);
    for (const delay of FOLLOW_UPS) {
      pendingTimers.push(setTimeout(() => dismiss(false), delay));
    }
  }

  document.addEventListener('submit', (e) => {
    if (!on()) return;
    const form = e.target;
    if (!(form instanceof Element)) return;
    if (!form.closest(SEARCH_ROOT) && !form.querySelector(SEARCH_INPUT)) return;
    userFocusedSearch = false;
    setTimeout(scheduleAfterSearch, 0);
  });

  document.addEventListener('pointerdown', (e) => {
    if (!on() || dismissing) return;
    if (isInsideSearch(e.target)) {
      userFocusedSearch = true;
      clearPending();
      return;
    }
    userFocusedSearch = false;
    if (!hasVisibleSuggestions()) return;
    clearTimeout(fallbackTimer);
    fallbackTimer = setTimeout(() => dismiss(false), FALLBACK_DELAY);
  }, true);

  document.addEventListener('input', (e) => {
    if (isInsideSearch(e.target)) {
      userFocusedSearch = true;
      clearPending();
    }
  }, true);

  document.addEventListener('keydown', (e) => {
    if (!on() || dismissing) return;
    if (e.key === 'Escape') {
      if (!hasVisibleSuggestions()) return;
      clearTimeout(fallbackTimer);
      fallbackTimer = setTimeout(() => dismiss(false), FALLBACK_DELAY);
      return;
    }
    if (e.key !== 'Enter' && isInsideSearch(e.target)) {
      userFocusedSearch = true;
      clearPending();
    }
  }, true);

  document.addEventListener('yt-navigate-start', () => {
    if (!on()) return;
    userFocusedSearch = false;
    const input = getSearchInput();
    if ((input && document.activeElement === input) || hasVisibleSuggestions()) {
      scheduleAfterSearch();
    }
  });

  document.addEventListener('yt-navigate-finish', () => {
    if (!on()) return;
    const input = getSearchInput();
    if (userFocusedSearch && input && document.activeElement === input) return;
    if (location.pathname === '/results' || hasVisibleSuggestions()) {
      scheduleAfterSearch();
    }
  });

  let menuId = null;
  function drawMenu() {
    if (typeof GM_registerMenuCommand !== 'function') return;
    if (menuId !== null && typeof GM_unregisterMenuCommand === 'function') GM_unregisterMenuCommand(menuId);
    menuId = GM_registerMenuCommand(`${on() ? 'Disable' : 'Enable'} Dismiss Search Suggestions`, () => {
      GM_setValue(KEY, !on());
      if (!on()) clearPending();
      drawMenu();
    });
  }

  drawMenu();
})();
