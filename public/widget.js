/**
 * VPS Helpdesk Floating Widget Embed
 * Attributes: data-app, data-uid, data-name, data-role, data-color, data-label, data-ts, data-sig, data-mode (drawer | link)
 */
(function () {
  var script = document.currentScript;
  if (!script || typeof document === 'undefined') return;

  var appId = (script.getAttribute('data-app') || '').trim();
  if (!appId) return;

  var uid = (script.getAttribute('data-uid') || 'guest').trim();
  var userName = (script.getAttribute('data-name') || 'Pengguna').trim();
  var userRole = (script.getAttribute('data-role') || 'User').trim();
  var accent = (script.getAttribute('data-color') || '#0F172A').trim();
  var label = (script.getAttribute('data-label') || 'Butuh Bantuan').trim();
  var ts = (script.getAttribute('data-ts') || '').trim();
  var sig = (script.getAttribute('data-sig') || '').trim();
  var mode = (script.getAttribute('data-mode') || 'drawer').trim();

  var baseUrl = '';
  try {
    var parsed = new URL(script.src, window.location.href);
    baseUrl = parsed.origin + parsed.pathname.replace(/\/widget\.js.*$/, '');
  } catch (e) {
    baseUrl = window.location.origin;
  }

  function buildHandoffUrl(newTicket, embed) {
    var params = new URLSearchParams({
      app: appId,
      uid: uid,
      name: userName,
      role: userRole,
      from_url: window.location.href,
    });
    if (newTicket) params.set('new', '1');
    if (ts) params.set('ts', ts);
    if (sig) params.set('sig', sig);
    if (embed) params.set('embed', '1');
    return baseUrl + '/handoff?' + params.toString();
  }

  function mount() {
    if (document.getElementById('vps-helpdesk-widget-host')) return;
    var host = document.createElement('div');
    host.id = 'vps-helpdesk-widget-host';
    host.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:2147483000;';
    var shadow = host.attachShadow({ mode: 'open' });

    var style = document.createElement('style');
    style.textContent = [
      '.wrap{position:relative;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;}',
      '.btn{display:inline-flex;align-items:center;gap:8px;padding:10px 16px;border:0;border-radius:999px;background:' + accent + ';color:#fff;font-size:13px;font-weight:600;cursor:pointer;box-shadow:0 10px 25px -5px rgba(0,0,0,0.3);transition:transform 0.15s ease,opacity 0.15s ease;}',
      '.btn:hover{transform:translateY(-2px);}',
      '.menu{position:absolute;right:0;bottom:52px;width:248px;background:#fff;color:#111;border:1px solid #e5e7eb;border-radius:12px;box-shadow:0 16px 32px rgba(0,0,0,0.16);padding:8px;display:none;flex-direction:column;gap:4px;}',
      '.menu.open{display:flex;}',
      '.menu-head{padding:8px 10px;border-bottom:1px solid #f3f4f6;margin-bottom:4px;}',
      '.menu-title{font-size:12px;font-weight:700;color:#111;}',
      '.menu-sub{font-size:11px;color:#6b7280;margin-top:2px;}',
      '.item{display:flex;align-items:center;justify-content:space-between;width:100%;box-sizing:border-box;text-align:left;padding:8px 10px;border:0;border-radius:8px;background:transparent;color:#111;font-size:12px;font-weight:500;cursor:pointer;text-decoration:none;}',
      '.item:hover{background:#f3f4f6;}',
      '.drawer{position:fixed;right:20px;bottom:76px;width:min(420px,calc(100vw - 24px));height:min(620px,calc(100vh - 108px));background:#fff;border:1px solid #e5e7eb;border-radius:14px;box-shadow:0 24px 48px rgba(0,0,0,0.22);display:none;flex-direction:column;overflow:hidden;z-index:2147483001;}',
      '.drawer.open{display:flex;}',
      '.drawer-bar{display:flex;align-items:center;justify-content:space-between;padding:10px 14px;background:' + accent + ';color:#fff;font-size:12px;font-weight:600;}',
      '.drawer-actions{display:flex;align-items:center;gap:6px;}',
      '.drawer-btn{border:1px solid rgba(255,255,255,0.25);background:rgba(255,255,255,0.12);color:#fff;border-radius:6px;padding:4px 8px;font-size:11px;cursor:pointer;text-decoration:none;}',
      '.drawer-frame{flex:1;width:100%;border:0;background:#f8fafc;}',
    ].join('');

    var wrap = document.createElement('div');
    wrap.className = 'wrap';

    var drawer = document.createElement('div');
    drawer.className = 'drawer';
    drawer.setAttribute('role', 'dialog');
    drawer.setAttribute('aria-label', 'Panel Bantuan');

    var drawerBar = document.createElement('div');
    drawerBar.className = 'drawer-bar';
    var drawerTitle = document.createElement('span');
    drawerTitle.textContent = label + ' (' + appId + ')';
    var drawerActions = document.createElement('div');
    drawerActions.className = 'drawer-actions';
    var extLink = document.createElement('a');
    extLink.className = 'drawer-btn';
    extLink.target = '_blank';
    extLink.rel = 'noopener noreferrer';
    extLink.href = buildHandoffUrl(false, false);
    extLink.textContent = 'Tab Baru';
    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'drawer-btn';
    closeBtn.textContent = 'Tutup';
    drawerActions.appendChild(extLink);
    drawerActions.appendChild(closeBtn);
    drawerBar.appendChild(drawerTitle);
    drawerBar.appendChild(drawerActions);

    var iframe = document.createElement('iframe');
    iframe.className = 'drawer-frame';
    iframe.title = 'Portal Bantuan Helpdesk';
    drawer.appendChild(drawerBar);
    drawer.appendChild(iframe);

    var menu = document.createElement('div');
    menu.className = 'menu';

    var head = document.createElement('div');
    head.className = 'menu-head';
    var headTitle = document.createElement('div');
    headTitle.className = 'menu-title';
    headTitle.textContent = 'Pusat Bantuan';
    var headSub = document.createElement('div');
    headSub.className = 'menu-sub';
    headSub.textContent = userName + ' (' + appId + ')';
    head.appendChild(headTitle);
    head.appendChild(headSub);
    menu.appendChild(head);

    function openAction(newTicket) {
      menu.classList.remove('open');
      if (mode === 'link') {
        window.open(buildHandoffUrl(newTicket, false), '_blank', 'noopener,noreferrer');
        return;
      }
      var targetUrl = buildHandoffUrl(newTicket, true);
      if (iframe.src !== targetUrl) iframe.src = targetUrl;
      extLink.href = buildHandoffUrl(newTicket, false);
      drawer.classList.add('open');
    }

    var newBtn = document.createElement('button');
    newBtn.type = 'button';
    newBtn.className = 'item';
    newBtn.textContent = '+ Laporkan Kendala Baru';
    newBtn.onclick = function () { openAction(true); };

    var listBtn = document.createElement('button');
    listBtn.type = 'button';
    listBtn.className = 'item';
    listBtn.textContent = 'Lihat Daftar Tiket Saya';
    listBtn.onclick = function () { openAction(false); };

    menu.appendChild(newBtn);
    menu.appendChild(listBtn);

    closeBtn.onclick = function () {
      drawer.classList.remove('open');
    };

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn';
    btn.setAttribute('aria-label', label);
    btn.textContent = label;
    btn.onclick = function (e) {
      e.stopPropagation();
      if (drawer.classList.contains('open')) {
        drawer.classList.remove('open');
        return;
      }
      menu.classList.toggle('open');
    };

    document.addEventListener('click', function () {
      menu.classList.remove('open');
    });

    wrap.appendChild(drawer);
    wrap.appendChild(menu);
    wrap.appendChild(btn);
    shadow.appendChild(style);
    shadow.appendChild(wrap);
    document.body.appendChild(host);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount);
  } else {
    mount();
  }
})();
