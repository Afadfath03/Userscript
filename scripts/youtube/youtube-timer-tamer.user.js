// ==UserScript==
// @name         YouTube: Timer Tamer
// @namespace    https://github.com/Afadfath03/Userscript
// @version      2.0
// @description  Lines the page's timers up on a shared 25 ms grid while a video plays, so they wake the page together; install it alone, a second timer tamer would stack delays
// @author       Afadfath03
// @homepageURL  https://github.com/Afadfath03/Userscript
// @supportURL   https://github.com/Afadfath03/Userscript/issues
// @downloadURL  https://raw.githubusercontent.com/Afadfath03/Userscript/main/scripts/youtube/youtube-timer-tamer.user.js
// @updateURL    https://raw.githubusercontent.com/Afadfath03/Userscript/main/scripts/youtube/youtube-timer-tamer.user.js
// @icon         https://raw.githubusercontent.com/Afadfath03/Userscript/main/assets/icons/youtube/youtube-timer-tamer.png
// @license      MIT
// @match        https://www.youtube.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

(() => {
  'use strict';

  // The page keeps the real timers; two wrappers would stack one delay on the other
  if (window.__yttm || window.nzsxclvflluv) return;
  window.__yttm = true;

  const native = {
    setTimeout: window.setTimeout.bind(window),
    setInterval: window.setInterval.bind(window),
    clearTimeout: window.clearTimeout.bind(window),
  };

  const GRID = 25;           // ms between shared wake-ups, the pace of the player's fastest interval
  const MIN_DELAY = 4;       // a shorter timeout is a yield and keeps its own timing
  const VIDEO_GRACE = 1500;  // align only while a video has ticked recently
  const FIRST_ID = 2 ** 30;  // own ids start far above any id the browser hands out

  let lastTick = -VIDEO_GRACE;
  let nextId = FIRST_ID;
  const tasks = new Map(); // id -> timer that has not been cleared or finished
  const lines = new Map(); // grid line -> tasks due on it, in creation order

  // timeupdate does not bubble, hence the capture phase
  document.addEventListener('timeupdate', () => { lastTick = performance.now(); }, true);

  // A hidden tab is left alone: the browser throttles it, or it plays audio and needs its timing
  const aligning = (now) => !document.hidden && now - lastTick <= VIDEO_GRACE;

  // Like an uncaught error in a native timer: the page's error handlers still see it
  const report = typeof window.reportError === 'function'
    ? (error) => window.reportError(error)
    : (error) => native.setTimeout(() => { throw error; }, 0);

  // One real timer per grid line wakes the page for every task due before that line
  function queue(task, now) {
    const line = Math.ceil(task.due / GRID) * GRID;
    let batch = lines.get(line);
    if (!batch) {
      batch = [];
      lines.set(line, batch);
      native.setTimeout(runLine, Math.ceil(line - now), line);
    }
    batch.push(task);
  }

  function runLine(line) {
    const batch = lines.get(line);
    lines.delete(line);
    // Deadline order, as the real timers would run them; the sort keeps creation order for ties
    if (batch.length > 1) batch.sort((a, b) => a.due - b.due);
    for (const task of batch) run(task);
  }

  function run(task) {
    if (!tasks.has(task.id)) return; // cleared while it waited
    // An interval is armed before its callback, so a clear from inside the callback stops it
    if (task.period < 0) tasks.delete(task.id);
    else arm(task);
    try {
      task.fn.apply(window, task.args);
    } catch (error) {
      report(error);
    }
  }

  // Schedules an interval's next tick, on the grid or on a real timer of its own
  function arm(task) {
    const now = performance.now();
    // Counted from the planned time, not the actual one, so a late tick does not slow the pace
    task.due = Math.max(task.due + task.period, now);
    if (aligning(now)) {
      task.timer = 0;
      queue(task, now);
    } else {
      task.timer = native.setTimeout(run, Math.ceil(task.due - now), task);
    }
  }

  window.setTimeout = function (fn, delay, ...args) {
    const ms = Number(delay) || 0;
    if (typeof fn === 'function' && ms >= MIN_DELAY) {
      const now = performance.now();
      if (aligning(now)) {
        const task = { id: nextId++, fn, args, due: now + ms, period: -1, timer: 0 };
        tasks.set(task.id, task);
        queue(task, now);
        return task.id;
      }
    }
    return native.setTimeout(fn, delay, ...args);
  };

  // Every interval is a task, so one made before playback can join the grid later
  window.setInterval = function (fn, delay, ...args) {
    if (typeof fn !== 'function') return native.setInterval(fn, delay, ...args);
    const period = Math.max(Number(delay) || 0, 0);
    const task = { id: nextId++, fn, args, due: performance.now(), period, timer: 0 };
    tasks.set(task.id, task);
    arm(task);
    return task.id;
  };

  // Timeouts and intervals share one id pool, so either clear stops either kind
  function clear(id) {
    const task = tasks.get(Number(id));
    if (!task) {
      native.clearTimeout(id);
      return;
    }
    tasks.delete(task.id);
    if (task.timer) native.clearTimeout(task.timer);
  }

  window.clearTimeout = clear;
  window.clearInterval = clear;
})();
