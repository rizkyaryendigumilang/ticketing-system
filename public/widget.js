/**
 * VPS Helpdesk Floating Widget Embed
 * Attributes: data-app, data-uid, data-name, data-role, data-color, data-label, data-ts, data-sig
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

  var baseUrl = '';
  try {
    var parsed = new URL(script.src, window.location.href);
    baseUrl = parsed.origin + parsed.pathname.replace(/\/widget\.js.*$/, '');
  } catch (e) {
    baseUrl = window.location.origin;
  }

  function buildHandoffUrl(newTicket) {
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
      ':host{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;}',
      '.wrap{display:flex;flex-direction:column;align-items:flex-end;gap:10px;}',
      '.card{display:none;width:270px;background:#ffffff;color:#0f172a;border:1px solid #e2e8f0;border-radius:14px;padding:14px;box-shadow:0 16px 36px rgba(15,23,42,.16);}',
      '.card.open{display:block;}',
      '.title{font-size:13px;font-weight:700;margin:0 0 4px;}',
      '.desc{font-size:12px;color:#475569;margin:0 0 12px;line-height:1.45;}',
      '.actions{display:flex;flex-direction:column;gap:8px;}',
      '.link{display:block;text-align:center;text-decoration:none;font-size:12px;font-weight:600;padding:8px 12px;border-radius:8px;background:#0f172a;color:#ffffff;}',
      '.link.secondary{background:#f1f5f9;color:#0f172a;border:1px solid #cbd5e1;}',
      '.trigger{display:inline-flex;align-items:center;gap:8px;border:none;border-radius:9999px;padding:10px 16px;font-size:13px;font-weight:600;color:#ffffff;cursor:pointer;box-shadow:0 10px 24px rgba(15,23,42,.22);}',
      '.trigger:focus-visible{outline:2px solid #0f172a;outline-offset:2px;}',
    ].join('');

    var wrap = document.createElement('div');
    wrap.className = 'wrap';

    var card = document.createElement('div');
    card.className = 'card';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', 'Helpdesk Support');

    var title = document.createElement('p');
    title.className = 'title';
    title.textContent = 'Pusat Bantuan (' + appId + ')';

    var desc = document.createElement('p');
    desc.className = 'desc';
    desc.textContent = 'Halo ' + userName + ', laporkan kendala atau pantau status tiket Anda.';

    var actions = document.createElement('div');
    actions.className = 'actions';

    var newLink = document.createElement('a');
    newLink.className = 'link';
    newLink.style.backgroundColor = accent;
    newLink.href = buildHandoffUrl(true);
    newLink.target = '_blank';
    newLink.rel = 'noopener noreferrer';
    newLink.textContent = 'Buat Tiket Baru';

    var portalLink = document.createElement('a');
    portalLink.className = 'link secondary';
    portalLink.href = buildHandoffUrl(false);
    portalLink.target = '_blank';
    portalLink.rel = 'noopener noreferrer';
    portalLink.textContent = 'Lihat Tiket Saya';

    actions.appendChild(newLink);
    actions.appendChild(portalLink);
    card.appendChild(title);
    card.appendChild(desc);
    card.appendChild(actions);

    var trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'trigger';
    trigger.style.backgroundColor = accent;
    trigger.setAttribute('aria-expanded', 'false');
    trigger.textContent = '?  ' + label;
    trigger.addEventListener('click', function () {
      var isOpen = card.classList.toggle('open');
      trigger.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      newLink.href = buildHandoffUrl(true);
      portalLink.href = buildHandoffUrl(false);
    });

    wrap.appendChild(card);
    wrap.appendChild(trigger);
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
