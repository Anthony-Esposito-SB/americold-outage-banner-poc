/*!
 * ServiceNow outage banner for Staffbase (or any page).
 *
 * Usage (simplest):
 *   <script src="https://<owner>.github.io/<repo>/banner.js" async></script>
 *
 * Options, as data-* attributes on the script tag or as window.OutageBannerConfig
 * (set before the script loads; required if the code is pasted inline instead of loaded by src):
 *   data-feed          / feedUrl       URL of outages.json (default: next to banner.js)
 *   data-status-url    / statusUrl     "View status" link (default: index.html next to banner.js)
 *   data-mount         / mount         CSS selector to render inside (default: top of <body>)
 *   data-paths         / paths         Regex on location.pathname; show only where it matches
 *                                      (e.g. "^/?$" for the homepage only). Default: every page.
 *   data-poll          / poll          Seconds between refreshes (default 120)
 *   data-dismissible   / dismissible   "false" to hide the close button (default true)
 *   data-sticky        / sticky        "true" to pin the banner to the top of the viewport
 */
(function () {
  'use strict';
  if (window.__outageBanner) return;

  var script = document.currentScript;
  var ds = (script && script.dataset) || {};
  var base = script && script.src ? script.src : location.href;
  var user = window.OutageBannerConfig || {};

  function opt(key, dsKey, fallback) {
    if (user[key] != null) return user[key];
    if (ds[dsKey] != null && ds[dsKey] !== '') return ds[dsKey];
    return fallback;
  }

  var cfg = {
    feedUrl: opt('feedUrl', 'feed', new URL('outages.json', base).href),
    statusUrl: opt('statusUrl', 'statusUrl', new URL('./', base).href),
    mount: opt('mount', 'mount', ''),
    paths: opt('paths', 'paths', ''),
    poll: Math.max(30, Number(opt('poll', 'poll', 120)) || 120),
    dismissible: String(opt('dismissible', 'dismissible', 'true')) !== 'false',
    sticky: String(opt('sticky', 'sticky', 'false')) === 'true',
  };

  var STORAGE_KEY = 'outageBanner.dismissed';
  var MAX_SHOWN = 3;
  var outages = [];
  var host = null;
  var lastHref = '';

  var css =
    ':host{all:initial;display:block;font-family:inherit;}' +
    '.wrap{font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;' +
    'background:#FEF3F2;color:#3B0B07;border-bottom:1px solid #F4C7C2;border-left:4px solid #D92D20;' +
    'padding:10px 44px 10px 14px;position:relative;box-sizing:border-box;}' +
    '.item{display:flex;gap:10px;align-items:flex-start;}' +
    '.item+.item{margin-top:8px;padding-top:8px;border-top:1px solid #F4C7C2;}' +
    '.icon{flex:none;width:18px;height:18px;margin-top:1px;color:#D92D20;}' +
    '.title{font-weight:600;}' +
    '.meta{color:#7A271A;font-size:13px;}' +
    '.details{margin-top:2px;white-space:pre-line;}' +
    '.more{margin-top:8px;font-size:13px;}' +
    'a{color:#B42318;font-weight:600;}' +
    '.close{position:absolute;top:6px;right:6px;width:32px;height:32px;border:0;background:transparent;' +
    'color:#7A271A;font-size:20px;line-height:1;cursor:pointer;border-radius:6px;}' +
    '.close:hover,.close:focus-visible{background:#FDE3E0;outline:none;}';

  var ICON =
    '<svg class="icon" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">' +
    '<path fill-rule="evenodd" d="M8.26 3.1c.77-1.33 2.7-1.33 3.47 0l6.03 10.45c.77 1.33-.2 3-1.73 3H3.97c-1.54 0-2.5-1.67-1.73-3L8.26 3.1ZM10 7a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 10 7Zm0 7.5a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z" clip-rule="evenodd"/></svg>';

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function fmtTime(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d)) return '';
    try {
      return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(d);
    } catch (e) {
      return d.toLocaleString();
    }
  }

  function signature(list) {
    return list.map(function (o) { return o.id + '@' + (o.updated || ''); }).join('|');
  }

  function storage(fn) {
    try { return fn(window.sessionStorage); } catch (e) { return null; }
  }

  function pathAllowed() {
    if (!cfg.paths) return true;
    try { return new RegExp(cfg.paths).test(location.pathname); } catch (e) { return true; }
  }

  function remove() {
    if (host && host.parentNode) host.parentNode.removeChild(host);
  }

  function render() {
    var sig = signature(outages);
    var dismissed = storage(function (s) { return s.getItem(STORAGE_KEY); });
    if (!outages.length || !pathAllowed() || (cfg.dismissible && dismissed === sig)) {
      remove();
      return;
    }

    var target = cfg.mount ? document.querySelector(cfg.mount) : document.body;
    if (!target) { remove(); return; } // mount point not on this view (yet)

    if (!host) {
      host = document.createElement('div');
      host.id = 'outage-banner';
      host.attachShadow({ mode: 'open' });
    }
    if (cfg.sticky) host.style.cssText = 'position:sticky;top:0;z-index:2147483000;';
    if (host.parentNode !== target) target.insertBefore(host, target.firstChild);

    var root = host.shadowRoot;
    root.innerHTML = '';
    var style = el('style');
    style.textContent = css;
    root.appendChild(style);

    var wrap = el('div', 'wrap');
    wrap.setAttribute('role', 'region');
    wrap.setAttribute('aria-label', 'Service outage notice');
    wrap.setAttribute('aria-live', 'polite');

    outages.slice(0, MAX_SHOWN).forEach(function (o) {
      var item = el('div', 'item');
      item.insertAdjacentHTML('afterbegin', ICON);
      var body = el('div');
      var line = el('div');
      line.appendChild(el('span', 'title', o.title || 'Service outage'));
      if (o.service) line.appendChild(document.createTextNode(' \u2014 ' + o.service));
      body.appendChild(line);
      var since = fmtTime(o.begin);
      if (since) body.appendChild(el('div', 'meta', 'Ongoing since ' + since + (o.id ? ' \u00b7 ' + o.id : '')));
      if (o.details) body.appendChild(el('div', 'details', o.details));
      item.appendChild(body);
      wrap.appendChild(item);
    });

    var extra = outages.length - MAX_SHOWN;
    var more = el('div', 'more');
    if (extra > 0) more.appendChild(document.createTextNode('+' + extra + ' more active outage' + (extra > 1 ? 's' : '') + '. '));
    if (cfg.statusUrl) {
      var a = el('a', null, 'View service status');
      a.href = cfg.statusUrl;
      a.target = '_blank';
      a.rel = 'noopener';
      more.appendChild(a);
    }
    if (more.childNodes.length) wrap.appendChild(more);

    if (cfg.dismissible) {
      var btn = el('button', 'close', '\u00d7');
      btn.type = 'button';
      btn.setAttribute('aria-label', 'Dismiss outage notice');
      btn.addEventListener('click', function () {
        storage(function (s) { s.setItem(STORAGE_KEY, sig); });
        remove();
      });
      wrap.appendChild(btn);
    }

    root.appendChild(wrap);
  }

  function refresh() {
    var sep = cfg.feedUrl.indexOf('?') === -1 ? '?' : '&';
    fetch(cfg.feedUrl + sep + '_=' + Math.floor(Date.now() / 60000), { cache: 'no-store', credentials: 'omit' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (feed) {
        outages = (feed && Array.isArray(feed.outages) ? feed.outages : []).filter(function (o) { return !o.end; });
        render();
      })
      .catch(function (e) {
        if (window.console) console.warn('[outage-banner] could not load feed:', e && e.message);
      });
  }

  // Single-page apps (like Staffbase) swap views without reloading, so
  // re-check the route and re-attach if the mount point was replaced.
  function watch() {
    if (location.href !== lastHref || (outages.length && (!host || !host.isConnected))) {
      lastHref = location.href;
      render();
    }
  }

  function start() {
    refresh();
    setInterval(refresh, cfg.poll * 1000);
    setInterval(watch, 1000);
  }

  window.__outageBanner = { config: cfg, refresh: refresh };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
