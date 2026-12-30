/*
 * BingeBang TV — TizenBrew site-modification module.
 *
 * TizenBrew re-evaluates this file on every execution context
 * (service-nextgen/service/utils/debugger.js), so it must be idempotent
 * and must not assume the body exists yet.
 */
(function () {
  'use strict';
  if (window.__bbtv) return;
  window.__bbtv = true;

  var HOST_ALT = {
    'bingebang.st': 'bingebang.sx',
    'www.bingebang.st': 'bingebang.sx',
    'bingebang.to': 'bingebang.sx',
    'www.bingebang.to': 'bingebang.sx',
    'bingebang.pw': 'bingebang.sx',
    'www.bingebang.pw': 'bingebang.sx',
    'bingebang.club': 'bingebang.sx',
    'www.bingebang.club': 'bingebang.sx',
    'www.bingebang.sx': 'bingebang.sx'
  };
  var MEDIA = { 10252: 'toggle', 415: 'play', 19: 'pause', 413: 'toggle', 417: 'ffwd', 412: 'rwnd' };
  var ARROWS = { 37: 'left', 38: 'up', 39: 'right', 40: 'down' };
  var SEL = 'a[href],button,[role="button"],[tabindex]:not([tabindex="-1"]),summary,select,input[type="search"],input[type="text"],input:not([type])';
  var GUARD_KEY = 'bbtv-fail';
  var BACK = { 27: 1, 8: 1, 10009: 1, 461: 1 };
  var isPlay = /^\/[^/]+\/play\//.test(location.pathname);

  /* The site's own "turn ads off for 24 hours" toggle is just the bb_adoff cookie.
     Renew it on every page load so the player's popup ad never arms. */
  (function keepAdsOff() {
    try {
      if (!/(^|\.)bingebang\.(sx|st|to|pw|club)$/i.test(location.hostname)) return;
      var until = Math.floor(Date.now() / 1000) + 86400;
      document.cookie = 'bb_adoff=' + until + ';path=/;max-age=86400;samesite=lax' + (location.protocol === 'https:' ? ';secure' : '');
    } catch (e) {}
  })();

  /* The new site ships its own TV UI. tvm-html = TVM screens, pl-tvmode = its
     TV player layer; our fallback layer must stay out of their way. */
  var nativeWatched = false;
  function nativeTV() {
    var r = document.documentElement;
    return !!r && (r.classList.contains('tvm-html') || r.classList.contains('pl-tvmode'));
  }
  function syncNative() {
    var r = document.documentElement;
    if (!r) return;
    if (nativeTV()) {
      if (r.classList.contains('bbtv-native')) return;
      r.classList.add('bbtv-native');
      r.classList.remove('bbtv-play');
      if (hudEl) hud('', 0);
    } else if (r.classList.contains('bbtv-native')) {
      r.classList.remove('bbtv-native');
    }
  }
  function watchNative() {
    if (!document.documentElement) return;
    syncNative();
    if (nativeWatched) return;
    nativeWatched = true;
    try {
      new MutationObserver(syncNative).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    } catch (e) {}
  }

  /* The play page's single popup ad opens a new window; never let it steal the TV screen. */
  if (isPlay) {
    try { window.open = function () { return null; }; } catch (e) {}

    function externalUrl(url) {
      try {
        var u = new URL(url, location.href);
        if (u.protocol === 'javascript:' || u.protocol === 'data:' || u.protocol === 'blob:') return true;
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
        return !/(^|\.)bingebang\.(sx|st|to|pw|club)$/i.test(u.hostname);
      } catch (e) { return false; }
    }
    /* Also stop ads that try to escape through target=_blank links or forms. */
    document.addEventListener('click', function (e) {
      var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
      if (!a) return;
      if ((a.getAttribute('target') || '') === '_blank' || externalUrl(a.href)) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    }, true);
    document.addEventListener('submit', function (e) {
      var f = e.target;
      if (!f) return;
      if ((f.getAttribute('target') || '') === '_blank' || externalUrl(f.action || '')) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    }, true);

    /* Back closes an unexpected ad layer before it ever reaches the player. */
    window.addEventListener('keydown', function (e) {
      if (!nativeTV()) return;
      var code = e.keyCode || e.which;
      if (!BACK[code] && code !== 413) return;
      var info = topOverlay();
      if (!info) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      dismissOverlay(info);
    }, true);
  }

  var CSS = [
    /* 10px root makes 15px body text; scale for a 10-foot view. Native TV surfaces keep their own scale. */
    'html:not(.tvm-html):not(.pl-tvmode){font-size:12.5px!important}',
    /* site styles focus with :focus-visible only, which Chromium 78 ignores */
    'html:not(.tvm-html):not(.pl-tvmode) a:focus,html:not(.tvm-html):not(.pl-tvmode) button:focus,html:not(.tvm-html):not(.pl-tvmode) [tabindex]:focus,html:not(.tvm-html):not(.pl-tvmode) [role="button"]:focus,html:not(.tvm-html):not(.pl-tvmode) input:focus,html:not(.tvm-html):not(.pl-tvmode) select:focus{',
    'outline:2px solid #a78bfa!important;outline-offset:2px!important;',
    'box-shadow:0 0 0 4px rgba(167,139,250,.30)!important;border-radius:6px;',
    'transform:scale(1.03);transition:transform .12s ease,box-shadow .12s ease;position:relative;z-index:5}',
    'html.bbtv-play:not(.tvm-html):not(.pl-tvmode) body{overflow:hidden!important}',
    'html.bbtv-play:not(.tvm-html):not(.pl-tvmode) video{width:100vw!important;height:100vh!important;object-fit:contain!important;background:#000}',
    /* cues are burned at native resolution; scale with the 12.5px root */
    'html:not(.tvm-html):not(.pl-tvmode) video::cue{background-color:rgba(0,0,0,.55);font-size:1.35em}'
  ].join('');

  /* TizenBrew evaluates this at executionContextCreated, where <html> may not exist yet. */
  function mountStyle() {
    if (document.getElementById('bbtv-style')) return true;
    var root = document.head || document.documentElement;
    if (!root) return false;
    var s = document.createElement('style');
    s.id = 'bbtv-style';
    s.textContent = CSS;
    root.appendChild(s);
    return true;
  }
  if (!mountStyle()) document.addEventListener('readystatechange', mountStyle);
  if (document.documentElement) watchNative();

  function onReady(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn, { once: true });
    else fn();
  }

  /* Retry budget that survives a reload — a per-document timer resets and loops. */
  function attempts() {
    try {
      return JSON.parse(sessionStorage.getItem(GUARD_KEY) || '{}')[location.pathname] || { n: 0, t: 0 };
    } catch (e) {
      return { n: 0, t: 0 };
    }
  }

  function allowAttempt() {
    var a = attempts();
    if (Date.now() - a.t < 20000) return false;
    return a.n < 2 || Date.now() - a.t > 300000;
  }

  function noteAttempt() {
    try {
      var all = JSON.parse(sessionStorage.getItem(GUARD_KEY) || '{}');
      all[location.pathname] = { n: attempts().n + 1, t: Date.now() };
      sessionStorage.setItem(GUARD_KEY, JSON.stringify(all));
    } catch (e) {}
  }

  function reloadThrottled() {
    if (!allowAttempt()) return;
    noteAttempt();
    location.reload();
  }

  function playThen(fn) {
    try { var p = fn(); if (p && p.catch) p.catch(function () {}); } catch (e) {}
  }

  /* ---------- D-pad cursor: the TV engine's spatial nav does not reach this page ---------- */
  var FOCUS_KEY = 'bbtv-focus';
  var prefX = null;      /* remembered column, so vertical moves do not drift */
  var scopeOrigin = null; /* element to refocus when a modal closes */
  var lastFocus = null;
  var keyed = false;
  var wakeAt = 0;
  var hudEl = null;
  var hudTimer = null;

  /* One rect read per element per move: geometry is the expensive part on a TV. */
  function visibleWithRect(el) {
    if (el.disabled || el.getAttribute('aria-hidden') === 'true') return null;
    var r = el.getBoundingClientRect();
    if (r.width * r.height < 600) return null;
    var cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || parseFloat(cs.opacity) <= 0.05) return null;
    return r;
  }

  function visible(el) {
    return !!visibleWithRect(el);
  }

  function candidates(root) {
    return Array.prototype.filter.call((root || document).querySelectorAll(SEL), visible);
  }

  function inView(el) {
    var r = el.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth;
  }

  /* The topmost visible modal is the navigation boundary. */
  function scope() {
    var list = document.querySelectorAll('[role="dialog"],dialog[open],[aria-modal="true"]');
    var best = null;
    var bestZ = -1;
    for (var i = 0; i < list.length; i++) {
      var r = visibleWithRect(list[i]);
      if (!r || r.width * r.height < innerWidth * innerHeight * 0.08) continue;
      var z = parseInt(getComputedStyle(list[i]).zIndex, 10);
      if (isNaN(z)) z = 0;
      if (z >= bestZ) { bestZ = z; best = list[i]; }
    }
    return best;
  }

  function closeScope(s) {
    /* inside the player's drawer, Back means one level up, not close everything */
    var btn = s.querySelector('button[aria-label*="back" i],[class*="back" i],button[aria-label*="close" i],[class*="close" i]');
    if (btn && visible(btn)) btn.click();
    else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }));
  }

  function focusEl(el) {
    try { el.focus({ preventScroll: true }); } catch (e) { el.focus(); }
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    var r = el.getBoundingClientRect();
    /* nearest can leave a tall card a few pixels clipped; recentre when it does */
    if (r.top < 8 || r.bottom > innerHeight - 8) el.scrollIntoView({ block: 'center', inline: 'nearest' });
  }

  function focusDefault() {
    var bound = scope();
    var all = candidates(bound);
    var cards = all.filter(function (el) {
      var r = el.getBoundingClientRect();
      return /\/watch\//.test(el.getAttribute('href') || '') && r.width * r.height > 8000 && inView(el);
    });
    var pick = cards[0] || all.filter(inView)[0] || all[0];
    prefX = null;
    if (pick) focusEl(pick);
  }

  /* Inside a drawer, land on something to choose, not on the dismiss control. */
  function focusInside(s) {
    var all = candidates(s);
    var pick = null;
    for (var i = 0; i < all.length && !pick; i++) {
      if (/^INPUT$/.test(all[i].tagName) && /text|search|""/.test(all[i].getAttribute('type') || '')) pick = all[i];
    }
    for (var j = 0; j < all.length && !pick; j++) {
      if (!/close|back|dismiss/i.test((all[j].getAttribute('aria-label') || '') + ' ' + (all[j].className || ''))) pick = all[j];
    }
    pick = pick || all[0];
    prefX = null;
    if (pick) focusEl(pick);
    return !!pick;
  }

  function move(dir) {
    var cur = document.activeElement;
    var bound = scope();
    var usable = cur && cur !== document.body && cur.matches(SEL) && visible(cur) && (!bound || bound.contains(cur));
    /* the player owns the remote on /play/: reach its own controls instead of doing nothing */
    if (!usable) return isPlay ? (bound ? focusInside(bound) : enterChrome()) : focusDefault();

    var cr = cur.getBoundingClientRect();
    var cx = cr.left + cr.width / 2;
    var cy = cr.top + cr.height / 2;
    var horizontal = dir === 'left' || dir === 'right';
    var px = prefX == null ? cx : prefX;
    var pool = [];

    Array.prototype.forEach.call((bound || document).querySelectorAll(SEL), function (el) {
      if (el === cur || el.contains(cur) || cur.contains(el)) return;
      var r = visibleWithRect(el);
      if (!r) return;
      var dx = r.left + r.width / 2 - cx;
      var dy = r.top + r.height / 2 - cy;
      var primary = dir === 'left' ? -dx : dir === 'right' ? dx : dir === 'up' ? -dy : dy;
      if (primary < 4) return;
      /* left/right stay inside the row so they never hop to another shelf */
      if (horizontal && Math.min(cr.bottom, r.bottom) - Math.max(cr.top, r.top) <= 0) return;
      pool.push({ el: el, r: r, dx: dx, dy: dy, primary: primary });
    });

    /* up/down only consider the nearest row, or a wide column offset can skip a shelf */
    if (!horizontal && pool.length) {
      var minP = Infinity;
      for (var i = 0; i < pool.length; i++) if (pool[i].primary < minP) minP = pool[i].primary;
      var limit = minP + Math.max(60, minP * 0.5);
      pool = pool.filter(function (c) { return c.primary <= limit; });
    }

    var best = null;
    var bestScore = Infinity;
    pool.forEach(function (c) {
      var score;
      if (horizontal) {
        score = c.primary + Math.abs(c.dy) * 0.5;
      } else {
        /* target the remembered column, not the nearest centre of a raggedy row */
        var hOverlap = Math.min(cr.right, c.r.right) - Math.max(cr.left, c.r.left);
        score = c.primary + Math.abs(c.r.left + c.r.width / 2 - px) * 2 - (hOverlap > 0 ? 30 : 0);
      }
      if (score < bestScore) { bestScore = score; best = c.el; }
    });

    if (best) {
      focusEl(best);
      /* remember where you ended up, so the next vertical move returns here */
      if (horizontal) prefX = best.getBoundingClientRect().left + best.getBoundingClientRect().width / 2;
    } else if (!horizontal) {
      /* a drawer is open: stop at its edge instead of dropping the cursor on the film */
      if (bound) return;
      /* leaving the control bar downwards hands the remote back to the film */
      if (isPlay) {
        lastFocus = null;
        if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      } else {
        window.scrollBy(0, dir === 'down' ? 320 : -320);
      }
    }
  }

  function activate() {
    var el = document.activeElement;
    if (!el || el === document.body) return focusDefault();
    remember();
    if (el.click) el.click();
  }

  function typing(e) {
    var t = e.target;
    return !!t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
  }

  /* ---------- remember the focused element per URL, so Back returns to it ---------- */
  function marker(el) {
    if (!el || !el.getAttribute) return null;
    var href = el.getAttribute('href');
    if (href) return 'a:' + href;
    var label = el.getAttribute('aria-label');
    if (label) return 'l:' + label;
    var t = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    return t ? 't:' + t : null;
  }

  function remember() {
    if (nativeTV()) return;
    var m = marker(document.activeElement);
    if (!m) return;
    try {
      var all = JSON.parse(sessionStorage.getItem(FOCUS_KEY) || '{}');
      all[location.pathname] = m;
      sessionStorage.setItem(FOCUS_KEY, JSON.stringify(all));
    } catch (e) {}
  }

  function restore() {
    var m = null;
    try { m = (JSON.parse(sessionStorage.getItem(FOCUS_KEY) || '{}'))[location.pathname]; } catch (e) {}
    if (!m) return false;

    var el = null;
    var val = m.slice(2).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    try {
      if (m.slice(0, 2) === 'a:') el = document.querySelector('a[href="' + val + '"]');
      else if (m.slice(0, 2) === 'l:') el = document.querySelector('[aria-label="' + val + '"]');
    } catch (e) {}
    if (!el) {
      var all = candidates();
      for (var i = 0; i < all.length; i++) {
        if (marker(all[i]) === m) { el = all[i]; break; }
      }
    }
    if (el && visible(el)) { prefX = null; focusEl(el); return true; }
    return false;
  }

  /* ---------- on-screen feedback for seek / buffering ---------- */
  function hud(text, ttl) {
    var root = document.body || document.documentElement;
    if (!root) return;
    if (!hudEl || !hudEl.parentNode) {
      hudEl = document.createElement('div');
      hudEl.id = 'bbtv-hud';
      hudEl.style.cssText = 'position:fixed;left:24px;bottom:24px;z-index:2147483000;padding:10px 18px;' +
        'border-radius:999px;background:rgba(12,12,18,.88);color:#fff;font:600 1.6rem/1.3 system-ui,sans-serif;' +
        'pointer-events:none;opacity:0;transition:opacity .15s';
      root.appendChild(hudEl);
    }
    hudEl.textContent = text || '';
    hudEl.style.opacity = text ? '1' : '0';
    clearTimeout(hudTimer);
    /* ttl 0 = sticky, leave it up until the next playing/canplay */
    if (text && ttl !== 0) hudTimer = setTimeout(function () { hud('', 0); }, ttl || 1200);
  }

  function controlFocused() {
    var a = document.activeElement;
    return !!a && a !== document.body && a.matches && a.matches(SEL);
  }

  function seek(delta) {
    var v = document.querySelector('video');
    if (!v || !isFinite(v.duration)) return false;
    v.currentTime = Math.max(0, Math.min(v.duration, v.currentTime + delta));
    hud((delta > 0 ? '\u00bb ' : '\u00ab ') + Math.abs(delta) + 's', 900);
    return true;
  }

  /* The player's controls are ordinary <button>s; nothing focuses them on a TV, and they
     are the only way to reach server, quality, subtitles and settings. */
  function enterChrome() {
    wake();
    var primary = document.querySelector('button[aria-label="Play"],button[aria-label="Pause"]');
    if (primary && visible(primary)) {
      focusEl(primary);
      return true;
    }
    var bar = Array.prototype.slice.call(document.querySelectorAll(SEL)).filter(function (el) {
      var r = visibleWithRect(el);
      return r && r.top > innerHeight * 0.6;
    });
    bar.sort(function (a, b) {
      return a.getBoundingClientRect().left - b.getBoundingClientRect().left;
    });
    if (!bar.length) return false;
    focusEl(bar[0]);
    return true;
  }

  /* ---------- unexpected ad layers: close them before the remote gets stuck ---------- */
  var AD_UI = '.pl-top,.pl-bottom,.pl-controls,.pl-tv-bar,.pl-tv-center,.pl-tv-pop,.pl-tv-tip,' +
    '.pl-gate,.pl-err,.pl-expired,.pl-nextcd,.pl-ctxmenu,.pl-tip,.pl-picker,.pl-help,.pl-cues,' +
    '.pl-pause-info,.pl-subp,.pl-chiprow,.pl-opt-tiles,.pl-font-list,.pl-lang-list,.pl-sub-tiles,' +
    '.share-overlay,.modal-overlay,.login-overlay,.search-overlay,.yt-modal,.tvm-dlg,.tvm-toast,' +
    '[data-player],#bbtv-hud,#bbtv-style';

  function nativeOwned(el) {
    if (!el || el.nodeType !== 1) return true;
    if (/^(SCRIPT|STYLE|LINK|META|VIDEO|AUDIO|SOURCE|TRACK|CANVAS|SVG|PATH|BR|HR|TEMPLATE|NOSCRIPT)$/.test(el.tagName)) return true;
    try { if (el.closest && el.closest(AD_UI)) return true; } catch (e) {}
    for (var n = el; n && n !== document.documentElement && n !== document.body; n = n.parentElement) {
      var cls = n.className;
      if (typeof cls === 'string' && /(^|\s)(pl-|tvm-)/.test(cls)) return true;
    }
    return false;
  }

  function overlayStyle(el) {
    try {
      /* never hide a container that holds the actual player video */
      if (el.querySelector && el.querySelector('video')) return null;
      var cs = getComputedStyle(el);
      if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.05) return null;
      var r = el.getBoundingClientRect();
      if (r.width < 40 || r.height < 40) return null;
      if (el.tagName === 'IFRAME' || el.tagName === 'INS') return { el: el };
      var fixed = cs.position === 'fixed';
      var abs = cs.position === 'absolute';
      var z = parseInt(cs.zIndex, 10);
      if (isNaN(z)) z = 0;
      if (!fixed && !(abs && z >= 100)) return null;
      var vp = Math.max(1, innerWidth * innerHeight);
      if (r.width * r.height < vp * 0.08 && !(fixed && z >= 1000)) return null;
      return { el: el };
    } catch (e) { return null; }
  }

  function overlayFrom(node) {
    if (!node || node.nodeType !== 1 || nativeOwned(node)) return null;
    var best = null;
    for (var n = node; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      if (nativeOwned(n)) break;
      var info = overlayStyle(n);
      if (info) best = info;
    }
    return best;
  }

  function restorePlayerFocus() {
    var v = document.querySelector('video');
    var a = document.activeElement;
    if (a && a !== document.body && !visible(a)) {
      try { a.blur(); } catch (e) {}
      a = null;
    }
    if (a && a !== document.body) return;
    var target = document.querySelector('.pl-tv-center button,.pl-controls button,.pl-tv-bar button') || v;
    if (target) {
      try { target.focus({ preventScroll: true }); } catch (e) { try { target.focus(); } catch (err) {} }
    }
  }

  function closeControlIn(el) {
    var list = el.querySelectorAll ? el.querySelectorAll('button,a,[role="button"],[tabindex]') : [];
    for (var i = 0; i < list.length; i++) {
      var b = list[i];
      if (!visible(b)) continue;
      var text = ((b.getAttribute('aria-label') || '') + ' ' + (b.getAttribute('title') || '') +
        ' ' + (b.className || '') + ' ' + (b.textContent || '')).replace(/\s+/g, ' ').trim();
      if (/(close|skip|dismiss|no thanks|not now|×|✕|(^|\s)x(\s|$))/i.test(text) ||
          b.hasAttribute('data-close') || b.hasAttribute('data-dismiss')) {
        try { b.click(); return true; } catch (e) {}
      }
    }
    return false;
  }

  function hideOverlay(el) {
    if (!el || !el.parentNode) return;
    try {
      if (el.tagName === 'IFRAME') {
        try { el.src = 'about:blank'; } catch (e) {}
      }
      var media = el.querySelectorAll ? el.querySelectorAll('iframe,video,audio') : [];
      for (var i = 0; i < media.length; i++) {
        try {
          if (media[i].tagName === 'IFRAME') media[i].src = 'about:blank';
          else { media[i].pause(); media[i].removeAttribute('src'); media[i].load(); }
        } catch (e) {}
      }
      el.setAttribute('data-bbtv-rescued', '1');
      el.style.setProperty('display', 'none', 'important');
    } catch (e) {
      try { el.parentNode.removeChild(el); } catch (err) {}
    }
    restorePlayerFocus();
    hud('Ad closed', 900);
  }

  function dismissOverlay(info) {
    var el = info && info.el;
    if (!el || !el.parentNode) return false;
    if (closeControlIn(el)) {
      setTimeout(function () {
        if (el.parentNode && visible(el)) hideOverlay(el);
        else restorePlayerFocus();
      }, 350);
    } else {
      hideOverlay(el);
    }
    return true;
  }

  function topOverlay() {
    var best = null;
    var bestZ = -1;
    function consider(el) {
      var info = overlayFrom(el);
      if (!info) return;
      var z = 0;
      try { z = parseInt(getComputedStyle(info.el).zIndex, 10) || 0; } catch (e) {}
      if (!best || z >= bestZ) { best = info; bestZ = z; }
    }
    var body = document.body;
    if (!body) return null;
    for (var i = 0; i < body.children.length; i++) consider(body.children[i]);
    var frames = body.querySelectorAll ? body.querySelectorAll('iframe') : [];
    for (var j = 0; j < frames.length; j++) consider(frames[j]);
    try {
      var pts = [
        [innerWidth / 2, innerHeight / 2],
        [innerWidth * 0.25, innerHeight * 0.25], [innerWidth * 0.75, innerHeight * 0.25],
        [innerWidth * 0.25, innerHeight * 0.75], [innerWidth * 0.75, innerHeight * 0.75],
        [innerWidth * 0.9, innerHeight * 0.1], [innerWidth * 0.1, innerHeight * 0.9]
      ];
      for (var k = 0; k < pts.length; k++) {
        var stack = document.elementsFromPoint(pts[k][0], pts[k][1]) || [];
        for (var l = 0; l < stack.length; l++) consider(stack[l]);
      }
    } catch (e) {}
    return best;
  }

  function startAdRescue() {
    if (!isPlay) return;
    var timer = null;

    function scanNode(node) {
      var info = overlayFrom(node);
      if (!info) return false;
      return dismissOverlay(info);
    }

    function scanAdded(root) {
      if (!root || root.nodeType !== 1 || nativeOwned(root)) return false;
      if (scanNode(root)) return true;
      var inner = root.querySelectorAll ? root.querySelectorAll('iframe,ins') : [];
      for (var i = 0; i < inner.length; i++) {
        if (scanNode(inner[i])) return true;
      }
      var boxes = root.querySelectorAll ? root.querySelectorAll('div,section,aside,form') : [];
      for (var j = 0; j < boxes.length && j < 500; j++) {
        if (nativeOwned(boxes[j])) continue;
        var cs; try { cs = getComputedStyle(boxes[j]); } catch (e) { continue; }
        if (cs && (cs.position === 'fixed' || cs.position === 'absolute') && scanNode(boxes[j])) return true;
      }
      return false;
    }

    try {
      new MutationObserver(function (muts) {
        var added = [];
        for (var i = 0; i < muts.length; i++) {
          for (var j = 0; j < muts[i].addedNodes.length; j++) {
            if (muts[i].addedNodes[j].nodeType === 1) added.push(muts[i].addedNodes[j]);
          }
        }
        if (!added.length) return;
        clearTimeout(timer);
        timer = setTimeout(function () {
          timer = null;
          for (var k = 0; k < added.length; k++) {
            if (scanAdded(added[k])) break;
          }
        }, 60);
      }).observe(document.body || document.documentElement, { childList: true, subtree: true });
    } catch (e) {}

    setTimeout(function () {
      var info = topOverlay();
      if (info) { dismissOverlay(info); return; }
      var els = document.querySelectorAll ? document.querySelectorAll('body div,body section,body aside') : [];
      for (var i = 0; i < els.length; i++) {
        if (nativeOwned(els[i])) continue;
        var cs; try { cs = getComputedStyle(els[i]); } catch (e) { continue; }
        if (cs && (cs.position === 'fixed' || cs.position === 'absolute') && scanNode(els[i])) break;
      }
    }, 1500);
  }

  function startBufferWatch() {
    var t1 = null;
    var t2 = null;
    function clear() {
      clearTimeout(t1);
      clearTimeout(t2);
      t1 = t2 = null;
      hud('', 0);
    }
    document.addEventListener('waiting', function (e) {
      if (nativeTV() || !e.target || e.target.tagName !== 'VIDEO') return;
      clearTimeout(t1);
      clearTimeout(t2);
      t1 = setTimeout(function () {
        if (nativeTV()) return;
        hud('Buffering\u2026', 0);
        t2 = setTimeout(function () { if (!nativeTV()) hud('Still buffering \u2014 Back, then pick another server', 0); }, 20000);
      }, 2000);
    }, true);
    ['playing', 'canplay'].forEach(function (name) {
      document.addEventListener(name, function (e) {
        if (!nativeTV() && e.target && e.target.tagName === 'VIDEO') clear();
      }, true);
    });
  }

  /* Players hide their OSD until they see a pointer; nudge them on every keypress. */
  function wake(force) {
    var now = Date.now();
    if (!force && now - wakeAt < 400) return;
    wakeAt = now;
    /* dispatch on the element under the point, not on document: the player listens on its own
       stage, and events fired at document never reach a descendant's listener */
    var x = innerWidth / 2;
    var y = innerHeight - 40;
    var target = document.elementFromPoint(x, y) || document.querySelector('.player') || document.body;
    target.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: x, clientY: y }));
  }

  function startNavObserver() {
    var timer = null;
    var ranAt = 0;
    var prevScope = null;

    function run() {
      timer = null;
      ranAt = Date.now();
      if (nativeTV()) return;
      var s = scope();
      if (s && s !== prevScope) {
        var a = document.activeElement;
        if (a && a !== document.body && !s.contains(a)) scopeOrigin = a;
        else if (lastFocus && !s.contains(lastFocus)) scopeOrigin = lastFocus;
        if (!s.contains(document.activeElement)) focusInside(s);
      } else if (!s && prevScope) {
        var o = scopeOrigin;
        scopeOrigin = null;
        if (isPlay) {
          /* finished choosing in a drawer: the bar comes back on Play/Pause */
          enterChrome();
          wake(true);
        } else if (o && o.isConnected && visible(o)) {
          focusEl(o);
        } else if (!controlFocused()) {
          focusDefault();
        }
      }
      prevScope = s;

      /* a re-render can drop the focused node; put the cursor back */
      if (keyed && (!document.activeElement || document.activeElement === document.body || !document.activeElement.isConnected)) {
        if (s) {
          /* a drawer swapped its panel: the old tile is gone, focus the new one */
          var f = candidates(s)[0];
          if (f) focusEl(f);
        } else if (lastFocus && lastFocus.isConnected && visible(lastFocus)) {
          focusEl(lastFocus);
        } else if (!isPlay) {
          focusDefault();
        }
      }
    }

    /* The player repaints its clock four times a second, so a debounce that restarts on
       every mutation never fires. Throttle instead: run once, then at most every 300 ms. */
    new MutationObserver(function () {
      if (timer) return;
      var wait = Math.max(0, 300 - (Date.now() - ranAt));
      timer = setTimeout(run, wait);
    }).observe(document.body || document.documentElement, { childList: true, subtree: true });

    document.addEventListener('focusin', function () { lastFocus = document.activeElement; });
  }

  document.addEventListener('focusin', function () { setTimeout(remember, 300); });

  window.addEventListener('keydown', function (e) {
    if (nativeTV()) return;
    var code = e.keyCode || e.which;
    keyed = true;

    /* Back: close a layer, then leave a text field, then leave the page. */
    if (code === 10009) {
      var s = scope();
      if (s) {
        e.preventDefault();
        closeScope(s);
        return;
      }
      if (typing(e)) {
        e.preventDefault();
        e.target.blur();
        return;
      }
      /* inside the player's controls, Back leaves the controls, not the film */
      if (isPlay && controlFocused()) {
        e.preventDefault();
        lastFocus = null;
        document.activeElement.blur();
        return;
      }
      if (history.length > 1) {
        e.preventDefault();
        history.back();
      }
      return;
    }
    if (typing(e)) {
      /* ↑/↓ leave a text field and walk into whatever it opened — search results */
      if (code !== 38 && code !== 40) return;
      if (!e.target.matches || !e.target.matches(SEL)) return;
      var field = document.activeElement;
      e.preventDefault();
      e.stopPropagation();
      wake();
      move(ARROWS[code]);
      if (document.activeElement === field) return;
      return;
    }
    wake();

    if (ARROWS[code]) {
      var dir = ARROWS[code];
      e.preventDefault();
      e.stopPropagation();
      if (isPlay && !controlFocused()) {
        /* left/right nudge the film; up/down reveal the control bar and take focus into it */
        if (dir === 'left' || dir === 'right') {
          seek(dir === 'right' ? 15 : -15);
        } else {
          enterChrome();
        }
        return;
      }
      move(dir);
      return;
    }
    if (code === 13) {
      e.preventDefault();
      e.stopPropagation();
      if (isPlay && !controlFocused()) {
        var v = document.querySelector('video');
        if (v) {
          v.paused ? playThen(function () { return v.play(); }) : v.pause();
          return;
        }
      }
      activate();
    }
  }, true);

  /* The site never binds media keys, so they die unless we take them. */
  window.addEventListener('keydown', function (e) {
    if (nativeTV()) return;
    var code = e.keyCode || e.which;
    var v = document.querySelector('video');

    wake();

    if (v && MEDIA[code]) {
      e.preventDefault();
      e.stopPropagation();
      var action = MEDIA[code];
      if (action === 'toggle') v.paused ? playThen(function () { return v.play(); }) : v.pause();
      else if (action === 'play') playThen(function () { return v.play(); });
      else if (action === 'pause') v.pause();
      else if (action === 'ffwd' && isFinite(v.duration)) v.currentTime = Math.min(v.duration, v.currentTime + 10);
      else if (action === 'rwnd') v.currentTime = Math.max(0, v.currentTime - 10);
      return;
    }

    if (code === 10009) {
      var fs = document.fullscreenElement || document.webkitFullscreenElement;
      if (fs) {
        e.preventDefault();
        (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      }
    }
  }, true);

  /* Native TV player binds its own remote keys; add only the Tizen media keys it misses. */
  window.addEventListener('keydown', function (e) {
    if (!nativeTV()) return;
    var code = e.keyCode || e.which;
    if (code !== 10252 && code !== 413) return;
    if (code === 413 && !isPlay) return;
    var v = document.querySelector('video');
    if (!v) return;
    e.preventDefault();
    e.stopPropagation();
    if (code === 10252) {
      v.paused ? playThen(function () { return v.play(); }) : v.pause();
      return;
    }
    if (!v.paused) v.pause();
    var back = document.querySelector('[data-back]');
    if (back) back.click();
    else if (history.length > 1) history.back();
  }, true);

  /* Documented failure modes: expired access pass / all servers failed. */
  function startWatchdog() {
    var debounce = null;

    /* A player page is not "failed" while something is playing or loading. */
    function broken() {
      var v = document.querySelector('video');
      return !!v && (!!v.error || v.readyState < 3 || v.paused);
    }

    function failed() {
      var err = document.querySelector('.pl-err');
      if (err && visible(err)) return true;
      if (!broken()) return false;
      /* innerText, not textContent: hidden menus and hints must not count */
      var t = document.body ? document.body.innerText || '' : '';
      return /(all )?servers? failed|no (working|available) servers?|access pass (has )?expired|session (has )?expired/i.test(t);
    }

    function recover() {
      var buttons = Array.prototype.slice.call(document.querySelectorAll('button,a,[role="button"]'));
      var retry = buttons.filter(function (el) {
        return /retry|try again|reload|refresh/i.test(el.textContent || '');
      })[0];
      if (!allowAttempt()) {
        hud('Stream failing \u2014 Back, then pick another server', 0);
        return;
      }
      noteAttempt();
      if (retry) retry.click();
      else if (attempts().n === 1) location.reload();
      else hud('Stream failing \u2014 Back, then pick another server', 0);
    }

    new MutationObserver(function () {
      clearTimeout(debounce);
      debounce = setTimeout(function () { if (!nativeTV() && failed()) recover(); }, 700);
    }).observe(document.body || document.documentElement, { childList: true, subtree: true });

    document.addEventListener('error', function (e) {
      if (!nativeTV() && e.target && e.target.tagName === 'VIDEO') reloadThrottled();
    }, true);
  }

  /* Recover from old/gateway hosts instead of showing a dead or empty screen. */
  function checkHostFallback() {
    var alt = HOST_ALT[location.hostname];
    if (!alt || alt === location.hostname) return;
    try { if (sessionStorage.getItem('bbtv-host-tried')) return; } catch (e) {}
    var gateway = /(^|\.)bingebang\.club$/.test(location.hostname);
    setTimeout(function () {
      var text = document.body ? (document.body.textContent || '').trim() : '';
      var dead = gateway || /just a moment|attention required|checking your browser/i.test(document.title + ' ' + text);
      if (!dead && text.length >= 120) return;
      try { sessionStorage.setItem('bbtv-host-tried', '1'); } catch (e) {}
      location.replace(location.protocol + '//' + alt + location.pathname + location.search);
    }, gateway ? 0 : 8000);
  }

  /* Release the decoder and its MSE buffers before the next document allocates a new pipeline.
     Tizen keeps a torn-down 4K pipeline alive until GC, so switching titles after a long 4K
     session can stack two decoders in memory. */
  window.addEventListener('pagehide', function (e) {
    if (e.persisted) return;
    var v = document.querySelector('video');
    if (!v) return;
    try {
      var src = v.currentSrc || v.src || '';
      v.pause();
      v.removeAttribute('src');
      v.load();
      if (src.slice(0, 5) === 'blob:') URL.revokeObjectURL(src);
    } catch (err) {}
  });

  onReady(function () {
    watchNative();
    checkHostFallback();
    if (isPlay) startAdRescue();
    if (nativeTV()) return;
    if (isPlay) document.documentElement.classList.add('bbtv-play');
    startWatchdog();
    startNavObserver();
    startBufferWatch();
    /* the player hides its bar after a few idle seconds; hold it up while the cursor is in it */
    if (isPlay) setInterval(function () {
      if (!nativeTV() && controlFocused()) wake(true);
    }, 2000);
    if (!isPlay) setTimeout(function () {
      if (nativeTV() || keyed) return;
      if (restore()) return;
      if (!document.activeElement || document.activeElement === document.body) focusDefault();
    }, 800);
  });
})();
