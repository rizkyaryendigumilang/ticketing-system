/// <reference path="../pb_data/types.d.ts" />
/**
 * PocketBase v0.23+ Server-Side Hooks for VPS Helpdesk CRM.
 * Deploy this directory (`pb_hooks/`) alongside the PocketBase binary on the VPS.
 *
 * Features:
 * 1. POST /api/helpdesk/handoff/verify        -> Server-side HMAC & origin verification (keeps handoff_secret off client).
 * 2. POST /api/helpdesk/integrations/webhook-test -> Superuser webhook test proxy.
 * 3. GET|POST /api/helpdesk/tickets           -> API key (`vps_live_*`) authenticated endpoints updating `last_used_at`.
 * 4. Ticket create/update triggers            -> Server-side Outbound Webhook + Telegram dispatch.
 * 5. Cron `helpdesk-sla` (every 15m)          -> SLA escalation & auto-close + audit_logs.
 */

function readHelpdeskSettings() {
  try {
    const list = $app.findRecordsByFilter('system_settings', '', '', 1, 0);
    return list.length > 0 ? list[0] : null;
  } catch {
    return null;
  }
}

function readPublicConfig() {
  try {
    const list = $app.findRecordsByFilter('public_config', '', '', 1, 0);
    return list.length > 0 ? list[0] : null;
  } catch {
    return null;
  }
}

function safeHttpUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) return '';
  return trimmed;
}

function extractOrigin(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const m = /^(https?:\/\/[^/?#]+)/i.exec(rawUrl.trim());
  return m ? m[1].toLowerCase() : '';
}

function isOriginPermitted(fromUrl, allowedOrigins) {
  if (!Array.isArray(allowedOrigins) || allowedOrigins.length === 0) return true;
  if (!fromUrl) return true;
  const origin = extractOrigin(fromUrl);
  if (!origin) return false;
  return allowedOrigins.some((entry) => {
    const clean = String(entry || '').trim().toLowerCase().replace(/\/+$/, '');
    return clean === '*' || clean === origin;
  });
}

function resolveApiKey(e) {
  const rawAuth = e.request.header.get('Authorization') || '';
  const headerKey = e.request.header.get('X-API-Key') || '';
  const rawKey = rawAuth.startsWith('Bearer ') ? rawAuth.slice(7).trim() : headerKey.trim();
  if (!rawKey || !rawKey.startsWith('vps_live_')) return null;

  const expectedHash = 'sha256:' + $security.sha256(rawKey);
  try {
    const keyRec = $app.findFirstRecordByFilter(
      'api_keys',
      'is_revoked = false && key_hash = {:hash}',
      { hash: expectedHash },
    );
    keyRec.set('last_used_at', new Date().toISOString());
    $app.save(keyRec);
    return keyRec;
  } catch {
    return null;
  }
}

function sendOutboundWebhook(eventName, ticketRecord) {
  const settings = readHelpdeskSettings();
  if (!settings || !settings.getBool('outbound_webhook_enabled')) return;
  const targetUrl = safeHttpUrl(settings.getString('outbound_webhook_url'));
  if (!targetUrl) return;

  try {
    $http.send({
      url: targetUrl,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event: eventName,
        timestamp: new Date().toISOString(),
        ticket: {
          id: ticketRecord.id,
          ticketNumber: ticketRecord.getString('ticket_number'),
          appId: ticketRecord.getString('app_id'),
          requesterUid: ticketRecord.getString('requester_uid'),
          requesterName: ticketRecord.getString('requester_name'),
          subject: ticketRecord.getString('subject'),
          priority: ticketRecord.getString('priority'),
          status: ticketRecord.getString('status'),
        },
      }),
      timeout: 8,
    });
  } catch (err) {
    console.warn('Webhook dispatch failed:', err);
  }
}

function sendTelegramTicketAlert(ticketRecord) {
  const settings = readHelpdeskSettings();
  if (!settings || !settings.getBool('telegram_enabled')) return;
  const botToken = settings.getString('telegram_bot_token');
  const chatId = settings.getString('telegram_chat_id');
  if (!botToken || !chatId) return;

  const priority = ticketRecord.getString('priority');
  if (settings.getBool('notify_on_urgent_only') && priority !== 'urgent' && priority !== 'high') return;

  const esc = (s) =>
    String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  const text =
    `<b>TIKET BARU #${esc(ticketRecord.getString('ticket_number'))}</b>\n` +
    `Aplikasi: ${esc(ticketRecord.getString('app_id'))}\n` +
    `Pelapor: ${esc(ticketRecord.getString('requester_name'))} (${esc(ticketRecord.getString('requester_uid'))})\n` +
    `Prioritas: ${esc(priority.toUpperCase())}\n` +
    `Subjek: ${esc(ticketRecord.getString('subject'))}`;

  try {
    $http.send({
      url: `https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML' }),
      timeout: 8,
    });
  } catch (err) {
    console.warn('Telegram server notification failed:', err);
  }
}

// 0. Public capabilities probe so web client knows server hooks are active
routerAdd('GET', '/api/helpdesk/capabilities', (e) => {
  return e.json(200, {
    hooks: true,
    hmac: true,
    webhooks: true,
    slaCron: true,
    apiKeys: true,
  });
});

// 1. Server-side HMAC handoff verification
routerAdd('POST', '/api/helpdesk/handoff/verify', (e) => {
  const body = e.requestInfo().body || {};
  const settings = readHelpdeskSettings();
  const pub = readPublicConfig();

  const enforce = Boolean(
    (settings && settings.getBool('enforce_handoff_signatures')) ||
      (pub && pub.getBool('enforce_handoff_signatures')),
  );
  const expiryMinutes =
    Number((settings && settings.getInt('handoff_expiry_minutes')) || (pub && pub.getInt('handoff_expiry_minutes')) || 15) ||
    15;
  const allowedOrigins = (settings && settings.get('allowed_origins')) || (pub && pub.get('allowed_origins')) || [];

  if (!isOriginPermitted(body.fromUrl, allowedOrigins)) {
    return e.json(403, { valid: false, enforceSignatures: enforce, reason: 'Domain asal handoff tidak terdaftar dalam allowedOrigins.' });
  }

  const sig = String(body.sig || '').trim();
  const tsRaw = String(body.ts || '').trim();
  if (!sig && !enforce) {
    return e.json(200, { valid: true, enforceSignatures: false });
  }
  if (!sig || !tsRaw) {
    return e.json(400, { valid: false, enforceSignatures: enforce, reason: 'Parameter sig atau ts tidak ada.' });
  }

  const app = String(body.app || '').trim();
  const uid = String(body.uid || '').trim();
  const ts = Number(tsRaw);
  const nowSec = Math.floor(Date.now() / 1000);
  const maxAge = Math.max(1, expiryMinutes) * 60;
  if (!app || !uid || isNaN(ts) || ts <= 0) {
    return e.json(400, { valid: false, enforceSignatures: enforce, reason: 'Parameter app, uid, atau ts tidak valid.' });
  }
  if (Math.abs(nowSec - ts) > maxAge) {
    return e.json(401, { valid: false, enforceSignatures: enforce, reason: `Tautan handoff sudah kedaluwarsa (> ${expiryMinutes} menit).` });
  }

  const secret = (settings && settings.getString('handoff_secret')) || 'vps-helpdesk-secret-key';
  const expected = $security.hs256(`${app}:${uid}:${ts}`, secret);
  if (!$security.equal(sig.toLowerCase(), expected.toLowerCase())) {
    return e.json(401, { valid: false, enforceSignatures: enforce, reason: 'Tanda tangan digital sig tidak valid (mismatch).' });
  }

  return e.json(200, { valid: true, enforceSignatures: enforce });
});

// 2. Superuser webhook endpoint tester
routerAdd(
  'POST',
  '/api/helpdesk/integrations/webhook-test',
  (e) => {
    const body = e.requestInfo().body || {};
    const targetUrl = safeHttpUrl(body.url);
    if (!targetUrl) {
      return e.json(400, { ok: false, error: 'URL webhook harus diawali http:// atau https://.' });
    }
    try {
      const res = $http.send({
        url: targetUrl,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event: 'webhook.test',
          source: 'vps-helpdesk-crm',
          timestamp: new Date().toISOString(),
        }),
        timeout: 8,
      });
      return e.json(res.statusCode >= 200 && res.statusCode < 300 ? 200 : 502, {
        ok: res.statusCode >= 200 && res.statusCode < 300,
        status: res.statusCode,
      });
    } catch (err) {
      return e.json(502, { ok: false, error: String(err) });
    }
  },
  $apis.requireSuperuserAuth(),
);

// 3. API Key authenticated ticket listing & creation (`vps_live_*`)
routerAdd('GET', '/api/helpdesk/tickets', (e) => {
  const keyRec = resolveApiKey(e);
  if (!keyRec) return e.json(401, { error: 'Kunci API tidak valid atau telah dicabut.' });

  const scopes = keyRec.get('scopes') || [];
  if (!Array.isArray(scopes) || !scopes.includes('tickets:read')) {
    return e.json(403, { error: 'Kunci API tidak memiliki izin tickets:read.' });
  }

  const scopedApp = keyRec.getString('app_id');
  const queryApp = (e.request.url.query().get('app_id') || '').trim();
  const effectiveApp = scopedApp || queryApp;
  const filter = effectiveApp ? 'app_id = {:app}' : '';
  const items = $app.findRecordsByFilter('tickets', filter, '-created_at', 100, 0, effectiveApp ? { app: effectiveApp } : {});

  return e.json(200, { items });
});

routerAdd('POST', '/api/helpdesk/tickets', (e) => {
  const keyRec = resolveApiKey(e);
  if (!keyRec) return e.json(401, { error: 'Kunci API tidak valid atau telah dicabut.' });

  const scopes = keyRec.get('scopes') || [];
  if (!Array.isArray(scopes) || !scopes.includes('tickets:write')) {
    return e.json(403, { error: 'Kunci API tidak memiliki izin tickets:write.' });
  }

  const body = e.requestInfo().body || {};
  const scopedApp = keyRec.getString('app_id');
  const appId = scopedApp || String(body.appId || body.app_id || '').trim();
  const uid = String(body.requesterUid || body.requester_uid || '').trim();
  const subject = String(body.subject || '').trim();
  const description = String(body.description || subject).trim();
  if (!appId || !uid || !subject) {
    return e.json(400, { error: 'appId, requesterUid, dan subject wajib diisi.' });
  }

  const nowIso = new Date().toISOString();
  const compositeKey = `${appId}:${uid}`;
  let requesterRec = null;
  try {
    requesterRec = $app.findFirstRecordByFilter('crm_users', 'composite_key = {:ck}', { ck: compositeKey });
  } catch {
    const usersCol = $app.findCollectionByNameOrId('crm_users');
    requesterRec = new Record(usersCol);
    requesterRec.set('composite_key', compositeKey);
    requesterRec.set('app_slug', appId);
    requesterRec.set('external_uid', uid);
    requesterRec.set('name', String(body.requesterName || uid));
    requesterRec.set('app_role', String(body.requesterRole || 'API User'));
    requesterRec.set('system_role', 'requester');
    requesterRec.set('created_at', nowIso);
    requesterRec.set('last_active_at', nowIso);
    $app.save(requesterRec);
  }

  let prefix = 'TKT';
  try {
    const appRec = $app.findFirstRecordByFilter('apps', 'slug = {:s}', { s: appId });
    prefix = appRec.getString('prefix') || 'TKT';
  } catch {
    // Unknown app slug fallback prefix
  }
  const existingTickets = $app.findRecordsByFilter('tickets', 'app_id = {:a}', '-created_at', 50, 0, { a: appId });
  let maxNum = 0;
  for (const t of existingTickets) {
    const m = /-(\d+)$/.exec(t.getString('ticket_number'));
    if (m) maxNum = Math.max(maxNum, Number(m[1]));
  }
  const ticketNumber = `${prefix}-${String(maxNum + 1).padStart(3, '0')}`;

  const ticketsCol = $app.findCollectionByNameOrId('tickets');
  const ticketRec = new Record(ticketsCol);
  ticketRec.set('ticket_number', ticketNumber);
  ticketRec.set('app_id', appId);
  ticketRec.set('requester_id', requesterRec.id);
  ticketRec.set('requester_name', requesterRec.getString('name'));
  ticketRec.set('requester_uid', uid);
  ticketRec.set('requester_role', requesterRec.getString('app_role'));
  ticketRec.set('subject', subject);
  ticketRec.set('description', description);
  ticketRec.set('category', String(body.category || 'other'));
  ticketRec.set('priority', String(body.priority || 'medium'));
  ticketRec.set('status', 'open');
  ticketRec.set('created_at', nowIso);
  ticketRec.set('updated_at', nowIso);
  $app.save(ticketRec);

  return e.json(201, { ticket: ticketRec });
});

// 4. Ticket lifecycle webhooks & Telegram notifications
onRecordAfterCreateSuccess((e) => {
  sendOutboundWebhook('ticket.created', e.record);
  sendTelegramTicketAlert(e.record);
  e.next();
}, 'tickets');

onRecordAfterUpdateSuccess((e) => {
  const status = e.record.getString('status');
  if (status === 'solved' || status === 'open') {
    sendOutboundWebhook(status === 'solved' ? 'ticket.solved' : 'ticket.updated', e.record);
  }
  e.next();
}, 'tickets');

// 5. Background SLA escalation & auto-close cron (every 15 minutes)
cronAdd('helpdesk-sla', '*/15 * * * *', () => {
  const settings = readHelpdeskSettings();
  const autoEscalate = !settings || settings.getBool('auto_escalate_sla') !== false;
  const autoClose = settings ? settings.getBool('auto_close_enabled') : true;
  const closeDays = Number((settings && settings.getInt('auto_close_days')) || 7) || 7;
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const slaHours = { urgent: 2, high: 6, medium: 24, low: 48 };
  const auditCol = (() => {
    try {
      return $app.findCollectionByNameOrId('audit_logs');
    } catch {
      return null;
    }
  })();

  if (autoEscalate) {
    const active = $app.findRecordsByFilter('tickets', 'status = "open" || status = "in_progress"', '', 200, 0);
    for (const t of active) {
      const p = t.getString('priority') || 'medium';
      if (p === 'urgent') continue;
      const createdMs = Date.parse(String(t.getString('created_at') || t.getString('created')).replace(' ', 'T'));
      const hoursLimit = slaHours[p] || 24;
      if (!isNaN(createdMs) && nowMs - createdMs >= hoursLimit * 3600000) {
        t.set('priority', 'urgent');
        t.set('updated_at', nowIso);
        $app.save(t);
        if (auditCol) {
          const logRec = new Record(auditCol);
          logRec.set('client_id', `srv-sla-${t.id}-${nowMs}`);
          logRec.set('timestamp', nowIso);
          logRec.set('actor_id', 'system-sla-cron');
          logRec.set('actor_name', 'PocketBase SLA Cron');
          logRec.set('actor_role', 'system');
          logRec.set('action', 'sla_breached');
          logRec.set('target', `Tiket #${t.getString('ticket_number')}`);
          logRec.set('details', `Tiket #${t.getString('ticket_number')} dieskalasi ke Darurat oleh server cron SLA.`);
          $app.save(logRec);
        }
      }
    }
  }

  if (autoClose) {
    const solved = $app.findRecordsByFilter('tickets', 'status = "solved"', '', 200, 0);
    const closeMsThreshold = Math.max(1, closeDays) * 86400000;
    for (const t of solved) {
      const refStr = t.getString('solved_at') || t.getString('updated_at') || t.getString('created_at');
      const refMs = Date.parse(String(refStr).replace(' ', 'T'));
      if (!isNaN(refMs) && nowMs - refMs >= closeMsThreshold) {
        t.set('status', 'closed');
        t.set('updated_at', nowIso);
        $app.save(t);
        if (auditCol) {
          const logRec = new Record(auditCol);
          logRec.set('client_id', `srv-close-${t.id}-${nowMs}`);
          logRec.set('timestamp', nowIso);
          logRec.set('actor_id', 'system-sla-cron');
          logRec.set('actor_name', 'PocketBase SLA Cron');
          logRec.set('actor_role', 'system');
          logRec.set('action', 'auto_closed');
          logRec.set('target', `Tiket #${t.getString('ticket_number')}`);
          logRec.set('details', `Tiket #${t.getString('ticket_number')} ditutup otomatis setelah ${closeDays} hari selesai.`);
          $app.save(logRec);
        }
      }
    }
  }
});
