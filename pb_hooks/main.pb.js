/// <reference path="../pb_data/types.d.ts" />
/**
 * PocketBase v0.23+ Server-Side Hooks for VPS Helpdesk CRM.
 * Deploy this directory (`pb_hooks/`) alongside the PocketBase binary on the VPS.
 */

const VALID_CATEGORIES = ['bug_error', 'account_login', 'data_transaction', 'feature_question', 'other'];
const VALID_PRIORITIES = ['low', 'medium', 'high', 'urgent'];
const VALID_STATUSES = ['open', 'in_progress', 'waiting_on_user', 'solved', 'closed'];
const WEEKDAY_INDEX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const rateBuckets = {};

function stripControlChars(input) {
  if (typeof input !== 'string') return '';
  return input.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim();
}

function getClientIp(e) {
  try {
    const fwd = String((e.request && e.request.header && e.request.header.get('X-Forwarded-For')) || '')
      .split(',')[0]
      .trim();
    if (fwd) return fwd;
    if (typeof e.realIP === 'function') return String(e.realIP() || 'unknown');
  } catch {
    // Ignore header access issue
  }
  return 'unknown';
}

function checkRateLimit(e, scope, limit, windowMs) {
  const now = Date.now();
  const keys = Object.keys(rateBuckets);
  if (keys.length > 5000) {
    for (const k of keys) {
      if (rateBuckets[k].resetAt <= now) delete rateBuckets[k];
    }
  }
  const key = `${scope}:${getClientIp(e)}`;
  let entry = rateBuckets[key];
  if (!entry || now >= entry.resetAt) {
    entry = { count: 0, resetAt: now + windowMs };
    rateBuckets[key] = entry;
  }
  entry.count += 1;
  if (entry.count > limit) {
    return Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
  }
  return 0;
}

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

function readSecurityPolicy() {
  const settings = readHelpdeskSettings();
  const pub = readPublicConfig();
  const enforce = settings
    ? Boolean(settings.getBool('enforce_handoff_signatures'))
    : Boolean(pub && pub.getBool('enforce_handoff_signatures'));
  const expiryMinutes =
    Number(
      (settings && settings.getInt('handoff_expiry_minutes')) ||
        (pub && pub.getInt('handoff_expiry_minutes')) ||
        15,
    ) || 15;
  const allowedOrigins = (settings && settings.get('allowed_origins')) || (pub && pub.get('allowed_origins')) || [];
  const secret = (settings && settings.getString('handoff_secret')) || '';
  return { enforce, expiryMinutes, allowedOrigins, secret };
}

function safeHttpUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = stripControlChars(raw);
  if (trimmed.length > 2048 || trimmed.includes('\\')) return '';
  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) return '';
  if (/^https?:\/\/[^/@]+@/.test(trimmed)) return '';
  return trimmed;
}

/** Rejects loopback, private RFC1918, and link-local hosts for server-side HTTP calls (SSRF protection). */
function safePublicWebhookUrl(raw) {
  const safe = safeHttpUrl(raw);
  if (!safe) return '';
  const hostMatch = /^https?:\/\/(\[[^\]]+\]|[^:/?#]+)/i.exec(safe);
  const host = hostMatch ? hostMatch[1].toLowerCase().replace(/^\[|\]$/g, '') : '';
  if (!host || !host.includes('.')) return '';
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.localhost') ||
    host.endsWith('.internal') ||
    host === '::1' ||
    host.startsWith('fe80:') ||
    host.startsWith('fc') ||
    host.startsWith('fd')
  ) {
    return '';
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) {
      return '';
    }
  }
  return safe;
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

function mintRequesterToken(appId, uid, secret, expiryMinutes) {
  if (!secret || !appId || !uid) return '';
  const sessionTtl = Math.max(12 * 3600, Math.max(1, expiryMinutes) * 60);
  const exp = Math.floor(Date.now() / 1000) + sessionTtl;
  const sig = $security.hs256(`${appId}:${uid}:${exp}`, secret);
  return `${exp}.${sig}`;
}

function verifyRequesterToken(token, appId, uid, secret) {
  if (!token || !secret || !appId || !uid) return false;
  const dot = String(token).indexOf('.');
  if (dot <= 0) return false;
  const exp = Number(String(token).slice(0, dot));
  const sig = String(token).slice(dot + 1);
  if (isNaN(exp) || exp < Math.floor(Date.now() / 1000) || !sig) return false;
  const expected = $security.hs256(`${appId}:${uid}:${exp}`, secret);
  return $security.equal(sig.toLowerCase(), expected.toLowerCase());
}

function isStaffAuth(e) {
  if (e.hasSuperuserAuth && e.hasSuperuserAuth()) return true;
  try {
    const auth = e.auth || (typeof e.requestInfo === 'function' && e.requestInfo().auth) || null;
    if (!auth) return false;
    const colName =
      typeof auth.collection === 'function' ? auth.collection().name : auth.collectionName;
    return colName === 'agents' && auth.getString('status') === 'active';
  } catch {
    return false;
  }
}

function assertEnforcedRequesterAccess(e, colName, isCreateBody) {
  if (isStaffAuth(e)) return;
  const policy = readSecurityPolicy();
  if (!policy.enforce) return;
  if (!policy.secret) {
    throw new ForbiddenError('Kunci rahasia HMAC belum dikonfigurasi pada server.');
  }

  const query = e.request.url.query();
  const rt = query.get('rt') || e.request.header.get('X-Helpdesk-Session') || '';
  let app = query.get('app_id') || query.get('app_slug') || '';
  let uid = query.get('requester_uid') || query.get('external_uid') || '';

  if ((!app || !uid) && isCreateBody) {
    const body = e.requestInfo().body || {};
    if (colName === 'crm_users') {
      app = String(body.app_slug || app);
      uid = String(body.external_uid || uid);
    } else if (colName === 'tickets') {
      app = String(body.app_id || app);
      uid = String(body.requester_uid || uid);
    }
  }

  if (!verifyRequesterToken(rt, app.trim(), uid.trim(), policy.secret)) {
    throw new ForbiddenError('Sesi pelapor tidak valid atau sudah kedaluwarsa.');
  }
}

function nextAvailableTicketNumber(appId, prefixHint) {
  let prefix = prefixHint || 'TKT';
  if (!prefixHint) {
    try {
      const appRec = $app.findFirstRecordByFilter('apps', 'slug = {:s}', { s: appId });
      prefix = appRec.getString('prefix') || 'TKT';
    } catch {
      // Unknown app slug fallback prefix
    }
  }
  let maxNum = 0;
  let offset = 0;
  for (let page = 0; page < 20; page++) {
    const batch = $app.findRecordsByFilter('tickets', 'app_id = {:a}', '', 200, offset, { a: appId });
    for (const t of batch) {
      const m = new RegExp(`^${prefix}-(\\d+)$`).exec(t.getString('ticket_number'));
      if (m) maxNum = Math.max(maxNum, Number(m[1]));
    }
    if (batch.length < 200) break;
    offset += 200;
  }
  return `${prefix}-${String(maxNum + 1).padStart(3, '0')}`;
}

function forEachMatchingRecord(collection, filter, params, fn) {
  let offset = 0;
  for (let page = 0; page < 50; page++) {
    const rows = $app.findRecordsByFilter(collection, filter, '', 200, offset, params || {});
    if (rows.length === 0) break;
    let mutatedMatchingFilter = 0;
    for (const rec of rows) {
      if (fn(rec) === true) mutatedMatchingFilter++;
    }
    if (rows.length < 200) break;
    offset += Math.max(0, rows.length - mutatedMatchingFilter);
  }
}

function computeElapsedBusinessMs(startMs, endMs, slaCfg) {
  if (endMs <= startMs) return 0;
  if (!slaCfg || !slaCfg.businessHoursOnly) return endMs - startMs;

  const workStart = Math.max(0, Math.min(23, Number(slaCfg.workStartHour || 9)));
  const workEnd = Math.max(workStart + 1, Math.min(24, Number(slaCfg.workEndHour || 17)));
  const daysArr = Array.isArray(slaCfg.workDays) && slaCfg.workDays.length ? slaCfg.workDays : [1, 2, 3, 4, 5];
  const workDays = {};
  for (const d of daysArr) workDays[Number(d)] = true;
  const tz = slaCfg.timeZone || 'Asia/Jakarta';
  let dtf;
  try {
    dtf = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    return endMs - startMs;
  }

  let cursor = startMs;
  let elapsed = 0;
  const startSec = workStart * 3600;
  const endSec = workEnd * 3600;
  for (let iter = 0; iter < 4000 && cursor < endMs; iter++) {
    const parts = dtf.formatToParts(new Date(cursor));
    const partVal = (t) => {
      for (const p of parts) if (p.type === t) return p.value;
      return '';
    };
    const wd = WEEKDAY_INDEX[partVal('weekday')] ?? 1;
    const hr = Number(partVal('hour')) % 24;
    const mn = Number(partVal('minute'));
    const sc = Number(partVal('second'));
    const secOfDay = hr * 3600 + mn * 60 + sc;
    const msPastSec = cursor % 1000;
    const toMidnightMs = Math.max(1000, (86400 - secOfDay) * 1000 - msPastSec);

    if (!workDays[wd] || secOfDay >= endSec) {
      cursor = Math.min(endMs, cursor + toMidnightMs);
      continue;
    }
    if (secOfDay < startSec) {
      const toStartMs = Math.max(1000, (startSec - secOfDay) * 1000 - msPastSec);
      cursor = Math.min(endMs, cursor + toStartMs);
      continue;
    }
    const toEndMs = Math.max(1000, (endSec - secOfDay) * 1000 - msPastSec);
    const step = Math.min(endMs - cursor, toEndMs);
    elapsed += step;
    cursor += step;
  }
  return elapsed;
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

function recordServerAudit(action, target, details) {
  try {
    const col = $app.findCollectionByNameOrId('audit_logs');
    const rec = new Record(col);
    const nowMs = Date.now();
    rec.set('client_id', `srv-${action}-${nowMs}-${Math.floor(Math.random() * 1000)}`);
    rec.set('timestamp', new Date(nowMs).toISOString());
    rec.set('actor_id', 'system-server-hook');
    rec.set('actor_name', 'PocketBase Server Hook');
    rec.set('actor_role', 'system');
    rec.set('action', action);
    rec.set('target', String(target || '').slice(0, 200));
    rec.set('details', String(details || '').slice(0, 4000));
    $app.save(rec);
  } catch {
    // Ignore when audit_logs collection does not exist yet
  }
}

function sendOutboundWebhook(eventName, ticketRecord) {
  const settings = readHelpdeskSettings();
  if (!settings || !settings.getBool('outbound_webhook_enabled')) return;
  const targetUrl = safePublicWebhookUrl(settings.getString('outbound_webhook_url'));
  if (!targetUrl) return;

  const payload = JSON.stringify({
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
  });
  const secret = settings.getString('outbound_webhook_secret') || settings.getString('handoff_secret') || '';
  const ts = Math.floor(Date.now() / 1000);
  const headers = {
    'Content-Type': 'application/json',
    'X-Helpdesk-Event': eventName,
    'X-Helpdesk-Timestamp': String(ts),
  };
  if (secret) {
    headers['X-Helpdesk-Signature'] = 'sha256=' + $security.hs256(`${ts}.${payload}`, secret);
  }

  let lastErr = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = $http.send({
        url: targetUrl,
        method: 'POST',
        headers,
        body: payload,
        timeout: 8,
      });
      if (res.statusCode >= 200 && res.statusCode < 300) return;
      lastErr = `HTTP ${res.statusCode}`;
    } catch (err) {
      lastErr = String(err);
    }
  }
  recordServerAudit(
    'system_sync',
    `Webhook ${eventName}`,
    `Pengiriman webhook ke ${targetUrl} gagal setelah 2 percobaan (${lastErr}).`,
  );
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

function sendRequesterEmailNotification(ticketRecord, subjectTitle, messageBody) {
  const settings = readHelpdeskSettings();
  if (!settings || !settings.getBool('email_notifications_enabled')) return;
  if (typeof MailerMessage === 'undefined' || typeof $app.newMailClient !== 'function') return;

  let toEmail = '';
  try {
    const reqUser = $app.findRecordById('crm_users', ticketRecord.getString('requester_id'));
    toEmail = stripControlChars(reqUser.getString('email') || '');
  } catch {
    const uid = stripControlChars(ticketRecord.getString('requester_uid') || '');
    if (uid.includes('@')) toEmail = uid;
  }
  if (!toEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail)) return;

  const esc = (s) =>
    String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  try {
    const meta = ($app.settings && $app.settings().meta) || {};
    const mail = new MailerMessage({
      from: {
        address: meta.senderAddress || 'helpdesk@localhost',
        name: meta.senderName || 'VPS Helpdesk CRM',
      },
      to: [{ address: toEmail, name: ticketRecord.getString('requester_name') || '' }],
      subject: `[#${ticketRecord.getString('ticket_number')}] ${subjectTitle}`,
      html:
        `<p>Halo <strong>${esc(ticketRecord.getString('requester_name'))}</strong>,</p>` +
        `<p>${esc(messageBody)}</p>` +
        `<p>Tiket: <strong>#${esc(ticketRecord.getString('ticket_number'))}</strong> &mdash; ${esc(ticketRecord.getString('subject'))}</p>` +
        `<p>Silakan buka portal bantuan pada aplikasi Anda untuk melihat rincian lengkap.</p>`,
    });
    $app.newMailClient().send(mail);
  } catch (err) {
    console.warn('Email notification failed:', err);
  }
}

// 0. Public capabilities probe so web client knows server hooks are active
routerAdd('GET', '/api/helpdesk/capabilities', (e) => {
  return e.json(200, {
    hooks: true,
    hmac: true,
    webhooks: true,
    webhookSigning: true,
    emailNotifications: true,
    inboundEmail: true,
    slaCron: true,
    apiKeys: true,
    multiAgentAuth: true,
  });
});

// 1. Server-side HMAC handoff verification & requester token minting (rate-limited)
routerAdd('POST', '/api/helpdesk/handoff/verify', (e) => {
  const retryAfter = checkRateLimit(e, 'handoff-verify', 40, 60_000);
  if (retryAfter > 0) {
    return e.json(429, { valid: false, reason: `Terlalu banyak permintaan. Coba lagi dalam ${retryAfter} detik.` });
  }

  const body = e.requestInfo().body || {};
  const policy = readSecurityPolicy();

  if (!isOriginPermitted(body.fromUrl, policy.allowedOrigins)) {
    return e.json(403, {
      valid: false,
      enforceSignatures: policy.enforce,
      reason: 'Domain asal handoff tidak terdaftar dalam allowedOrigins.',
    });
  }

  const app = stripControlChars(String(body.app || ''));
  const uid = stripControlChars(String(body.uid || ''));
  const sig = String(body.sig || '').trim();
  const tsRaw = String(body.ts || '').trim();

  if (!sig && !policy.enforce) {
    return e.json(200, {
      valid: true,
      enforceSignatures: false,
      requesterToken: mintRequesterToken(app, uid, policy.secret, policy.expiryMinutes),
    });
  }
  if (!sig || !tsRaw) {
    return e.json(400, {
      valid: false,
      enforceSignatures: policy.enforce,
      reason: 'Parameter sig atau ts tidak ada.',
    });
  }
  if (!policy.secret) {
    return e.json(500, {
      valid: false,
      enforceSignatures: policy.enforce,
      reason: 'Kunci rahasia handoff belum dikonfigurasi pada server.',
    });
  }

  const ts = Number(tsRaw);
  const nowSec = Math.floor(Date.now() / 1000);
  const maxAge = Math.max(1, policy.expiryMinutes) * 60;
  if (!app || !uid || isNaN(ts) || ts <= 0) {
    return e.json(400, {
      valid: false,
      enforceSignatures: policy.enforce,
      reason: 'Parameter app, uid, atau ts tidak valid.',
    });
  }
  if (Math.abs(nowSec - ts) > maxAge) {
    return e.json(401, {
      valid: false,
      enforceSignatures: policy.enforce,
      reason: `Tautan handoff sudah kedaluwarsa (> ${policy.expiryMinutes} menit).`,
    });
  }

  const expected = $security.hs256(`${app}:${uid}:${ts}`, policy.secret);
  if (!$security.equal(sig.toLowerCase(), expected.toLowerCase())) {
    return e.json(401, {
      valid: false,
      enforceSignatures: policy.enforce,
      reason: 'Tanda tangan digital sig tidak valid (mismatch).',
    });
  }

  return e.json(200, {
    valid: true,
    enforceSignatures: policy.enforce,
    requesterToken: mintRequesterToken(app, uid, policy.secret, policy.expiryMinutes),
  });
});

// 2. Superuser / Superadmin webhook endpoint tester with SSRF protection
routerAdd(
  'POST',
  '/api/helpdesk/integrations/webhook-test',
  (e) => {
    const body = e.requestInfo().body || {};
    const targetUrl = safePublicWebhookUrl(body.url);
    if (!targetUrl) {
      return e.json(400, {
        ok: false,
        error: 'URL webhook harus berupa domain publik http(s):// yang valid (host privat/localhost ditolak).',
      });
    }
    try {
      const settings = readHelpdeskSettings();
      const secret =
        (settings && (settings.getString('outbound_webhook_secret') || settings.getString('handoff_secret'))) || '';
      const payload = JSON.stringify({
        event: 'webhook.test',
        source: 'vps-helpdesk-crm',
        timestamp: new Date().toISOString(),
      });
      const ts = Math.floor(Date.now() / 1000);
      const headers = {
        'Content-Type': 'application/json',
        'X-Helpdesk-Event': 'webhook.test',
        'X-Helpdesk-Timestamp': String(ts),
      };
      if (secret) {
        headers['X-Helpdesk-Signature'] = 'sha256=' + $security.hs256(`${ts}.${payload}`, secret);
      }
      const res = $http.send({
        url: targetUrl,
        method: 'POST',
        headers,
        body: payload,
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

// 3. API Key authenticated REST endpoints (`vps_live_*`) across all 4 scopes
routerAdd('GET', '/api/helpdesk/tickets', (e) => {
  const retryAfter = checkRateLimit(e, 'api-tickets-read', 120, 60_000);
  if (retryAfter > 0) return e.json(429, { error: 'Rate limit terlampaui.' });

  const keyRec = resolveApiKey(e);
  if (!keyRec) return e.json(401, { error: 'Kunci API tidak valid atau telah dicabut.' });

  const scopes = keyRec.get('scopes') || [];
  if (!Array.isArray(scopes) || !scopes.includes('tickets:read')) {
    return e.json(403, { error: 'Kunci API tidak memiliki izin tickets:read.' });
  }

  const query = e.request.url.query();
  const scopedApp = keyRec.getString('app_id');
  const queryApp = stripControlChars(query.get('app_id') || '');
  const effectiveApp = scopedApp || queryApp;
  const statusFilter = stripControlChars(query.get('status') || '');
  const priorityFilter = stripControlChars(query.get('priority') || '');
  const q = stripControlChars(query.get('q') || '').toLowerCase();
  const page = Math.max(1, Number(query.get('page') || 1) || 1);
  const perPage = Math.max(1, Math.min(100, Number(query.get('perPage') || 50) || 50));

  const conds = [];
  const params = {};
  if (effectiveApp) {
    conds.push('app_id = {:app}');
    params.app = effectiveApp;
  }
  if (VALID_STATUSES.includes(statusFilter)) {
    conds.push('status = {:st}');
    params.st = statusFilter;
  }
  if (VALID_PRIORITIES.includes(priorityFilter)) {
    conds.push('priority = {:pr}');
    params.pr = priorityFilter;
  }
  const filter = conds.join(' && ');
  const allRows = $app.findRecordsByFilter('tickets', filter, '-created_at', 500, 0, params);
  const matched = q
    ? allRows.filter((r) => {
        const s = `${r.getString('ticket_number')} ${r.getString('subject')} ${r.getString('requester_name')} ${r.getString('requester_uid')}`.toLowerCase();
        return s.includes(q);
      })
    : allRows;

  const totalItems = matched.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / perPage));
  const start = (page - 1) * perPage;
  return e.json(200, {
    page,
    perPage,
    totalItems,
    totalPages,
    items: matched.slice(start, start + perPage),
  });
});

function createApiTicketWithUser(appId, uid, reqName, reqRole, email, subject, description, category, priority, sourcePageUrl) {
  let appPrefix = '';
  const appRec = $app.findFirstRecordByFilter('apps', 'slug = {:s}', { s: appId });
  appPrefix = appRec.getString('prefix') || 'TKT';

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
    requesterRec.set('name', reqName);
    if (email) requesterRec.set('email', email);
    requesterRec.set('app_role', reqRole);
    requesterRec.set('system_role', 'requester');
    requesterRec.set('created_at', nowIso);
    requesterRec.set('last_active_at', nowIso);
    $app.save(requesterRec);
  }

  const ticketsCol = $app.findCollectionByNameOrId('tickets');
  const ticketRec = new Record(ticketsCol);
  ticketRec.set('ticket_number', nextAvailableTicketNumber(appId, appPrefix));
  ticketRec.set('app_id', appId);
  ticketRec.set('requester_id', requesterRec.id);
  ticketRec.set('requester_name', requesterRec.getString('name'));
  ticketRec.set('requester_uid', uid);
  ticketRec.set('requester_role', requesterRec.getString('app_role'));
  ticketRec.set('subject', subject);
  ticketRec.set('description', description || subject);
  ticketRec.set('category', category);
  ticketRec.set('priority', priority);
  ticketRec.set('status', 'open');
  if (sourcePageUrl) ticketRec.set('source_page_url', sourcePageUrl);
  ticketRec.set('created_at', nowIso);
  ticketRec.set('updated_at', nowIso);
  $app.save(ticketRec);
  return ticketRec;
}

routerAdd('POST', '/api/helpdesk/tickets', (e) => {
  const retryAfter = checkRateLimit(e, 'api-tickets-write', 60, 60_000);
  if (retryAfter > 0) return e.json(429, { error: 'Rate limit terlampaui.' });

  const keyRec = resolveApiKey(e);
  if (!keyRec) return e.json(401, { error: 'Kunci API tidak valid atau telah dicabut.' });

  const scopes = keyRec.get('scopes') || [];
  if (!Array.isArray(scopes) || !scopes.includes('tickets:write')) {
    return e.json(403, { error: 'Kunci API tidak memiliki izin tickets:write.' });
  }

  const body = e.requestInfo().body || {};
  const scopedApp = keyRec.getString('app_id');
  const appId = scopedApp || stripControlChars(String(body.appId || body.app_id || ''));
  const uid = stripControlChars(String(body.requesterUid || body.requester_uid || ''));
  const subject = stripControlChars(String(body.subject || '')).slice(0, 200);
  const description = stripControlChars(String(body.description || subject)).slice(0, 20000);
  if (!appId || !uid || !subject) {
    return e.json(400, { error: 'appId, requesterUid, dan subject wajib diisi.' });
  }

  const category = body.category ? stripControlChars(String(body.category)) : 'other';
  const priority = body.priority ? stripControlChars(String(body.priority)) : 'medium';
  if (!VALID_CATEGORIES.includes(category)) {
    return e.json(400, { error: `Kategori tidak valid. Pilih: ${VALID_CATEGORIES.join(', ')}` });
  }
  if (!VALID_PRIORITIES.includes(priority)) {
    return e.json(400, { error: `Prioritas tidak valid. Pilih: ${VALID_PRIORITIES.join(', ')}` });
  }

  const reqName = stripControlChars(String(body.requesterName || uid)).slice(0, 120) || uid.slice(0, 120);
  const reqRole = stripControlChars(String(body.requesterRole || 'API User')).slice(0, 120) || 'API User';
  const reqEmail = stripControlChars(String(body.requesterEmail || (uid.includes('@') ? uid : ''))).slice(0, 200);
  const sourcePageUrl = safeHttpUrl(body.sourcePageUrl || body.source_page_url);

  try {
    const ticketRec = createApiTicketWithUser(
      appId,
      uid,
      reqName,
      reqRole,
      reqEmail,
      subject,
      description,
      category,
      priority,
      sourcePageUrl,
    );
    return e.json(201, { ticket: ticketRec });
  } catch {
    return e.json(400, { error: `Aplikasi "${appId}" tidak terdaftar di sistem.` });
  }
});

routerAdd('PATCH', '/api/helpdesk/tickets/{id}', (e) => {
  const keyRec = resolveApiKey(e);
  if (!keyRec) return e.json(401, { error: 'Kunci API tidak valid atau telah dicabut.' });
  const scopes = keyRec.get('scopes') || [];
  if (!Array.isArray(scopes) || !scopes.includes('tickets:write')) {
    return e.json(403, { error: 'Kunci API tidak memiliki izin tickets:write.' });
  }

  const ticketId = stripControlChars(String((e.request.pathValue && e.request.pathValue('id')) || ''));
  let ticketRec = null;
  try {
    ticketRec = $app.findRecordById('tickets', ticketId);
  } catch {
    return e.json(404, { error: 'Tiket tidak ditemukan.' });
  }
  const scopedApp = keyRec.getString('app_id');
  if (scopedApp && ticketRec.getString('app_id') !== scopedApp) {
    return e.json(403, { error: 'Kunci API terbatas pada aplikasi lain.' });
  }

  const body = e.requestInfo().body || {};
  const nowIso = new Date().toISOString();
  if (body.status) {
    const nextStatus = stripControlChars(String(body.status));
    if (!VALID_STATUSES.includes(nextStatus)) return e.json(400, { error: 'Status tiket tidak valid.' });
    ticketRec.set('status', nextStatus);
    if (nextStatus === 'solved' && !ticketRec.getString('solved_at')) {
      ticketRec.set('solved_at', nowIso);
    }
  }
  if (body.priority) {
    const nextPriority = stripControlChars(String(body.priority));
    if (!VALID_PRIORITIES.includes(nextPriority)) return e.json(400, { error: 'Prioritas tiket tidak valid.' });
    ticketRec.set('priority', nextPriority);
  }
  if (body.resolutionSummary !== undefined) {
    ticketRec.set('resolution_summary', stripControlChars(String(body.resolutionSummary)).slice(0, 20000));
  }
  if (Array.isArray(body.tags)) {
    ticketRec.set('tags', body.tags.map((t) => stripControlChars(String(t)).slice(0, 40)).filter(Boolean));
  }
  ticketRec.set('updated_at', nowIso);
  $app.save(ticketRec);
  return e.json(200, { ticket: ticketRec });
});

routerAdd('POST', '/api/helpdesk/tickets/{id}/messages', (e) => {
  const keyRec = resolveApiKey(e);
  if (!keyRec) return e.json(401, { error: 'Kunci API tidak valid atau telah dicabut.' });
  const scopes = keyRec.get('scopes') || [];
  if (!Array.isArray(scopes) || !scopes.includes('tickets:write')) {
    return e.json(403, { error: 'Kunci API tidak memiliki izin tickets:write.' });
  }

  const ticketId = stripControlChars(String((e.request.pathValue && e.request.pathValue('id')) || ''));
  let ticketRec = null;
  try {
    ticketRec = $app.findRecordById('tickets', ticketId);
  } catch {
    return e.json(404, { error: 'Tiket tidak ditemukan.' });
  }
  const scopedApp = keyRec.getString('app_id');
  if (scopedApp && ticketRec.getString('app_id') !== scopedApp) {
    return e.json(403, { error: 'Kunci API terbatas pada aplikasi lain.' });
  }

  const body = e.requestInfo().body || {};
  const text = stripControlChars(String(body.body || '')).slice(0, 20000);
  if (!text) return e.json(400, { error: 'Isi pesan wajib diisi.' });
  const senderRole = body.senderRole === 'requester' ? 'requester' : 'admin';
  const senderName = stripControlChars(String(body.senderName || (senderRole === 'admin' ? 'API Bot' : ticketRec.getString('requester_name')))).slice(0, 120);
  const nowIso = new Date().toISOString();

  const msgsCol = $app.findCollectionByNameOrId('ticket_messages');
  const msgRec = new Record(msgsCol);
  msgRec.set('ticket_id', ticketRec.id);
  msgRec.set('sender_id', senderRole === 'admin' ? `api:${keyRec.id}` : ticketRec.getString('requester_id'));
  msgRec.set('sender_name', senderName);
  msgRec.set('sender_role', senderRole);
  msgRec.set('body', text);
  msgRec.set('is_internal_note', senderRole === 'admin' && Boolean(body.isInternalNote));
  msgRec.set('created_at', nowIso);
  $app.save(msgRec);

  ticketRec.set('updated_at', nowIso);
  if (senderRole === 'requester' && (ticketRec.getString('status') === 'waiting_on_user' || ticketRec.getString('status') === 'solved')) {
    ticketRec.set('status', 'open');
  }
  $app.save(ticketRec);
  return e.json(201, { message: msgRec });
});

routerAdd('GET', '/api/helpdesk/kb', (e) => {
  const keyRec = resolveApiKey(e);
  if (!keyRec) return e.json(401, { error: 'Kunci API tidak valid atau telah dicabut.' });
  const scopes = keyRec.get('scopes') || [];
  if (!Array.isArray(scopes) || !scopes.includes('kb:read')) {
    return e.json(403, { error: 'Kunci API tidak memiliki izin kb:read.' });
  }

  const query = e.request.url.query();
  const scopedApp = keyRec.getString('app_id');
  const queryApp = stripControlChars(query.get('app_id') || '');
  const effectiveApp = scopedApp || queryApp;
  const q = stripControlChars(query.get('q') || '').toLowerCase();

  let items = [];
  try {
    items = $app.findRecordsByFilter(
      'kb_articles',
      effectiveApp ? 'app_id = {:app} || app_id = "global"' : '',
      '-updated_at',
      200,
      0,
      effectiveApp ? { app: effectiveApp } : {},
    );
  } catch {
    items = [];
  }
  if (q) {
    items = items.filter((r) => `${r.getString('title')} ${r.getString('summary')}`.toLowerCase().includes(q));
  }
  return e.json(200, { items });
});

routerAdd('GET', '/api/helpdesk/stats', (e) => {
  const keyRec = resolveApiKey(e);
  if (!keyRec) return e.json(401, { error: 'Kunci API tidak valid atau telah dicabut.' });
  const scopes = keyRec.get('scopes') || [];
  if (!Array.isArray(scopes) || !scopes.includes('stats:read')) {
    return e.json(403, { error: 'Kunci API tidak memiliki izin stats:read.' });
  }

  const scopedApp = keyRec.getString('app_id');
  const queryApp = stripControlChars(e.request.url.query().get('app_id') || '');
  const effectiveApp = scopedApp || queryApp;

  const byStatus = { open: 0, in_progress: 0, waiting_on_user: 0, solved: 0, closed: 0 };
  const byPriority = { urgent: 0, high: 0, medium: 0, low: 0 };
  let total = 0;
  let csatSum = 0;
  let csatCount = 0;

  forEachMatchingRecord('tickets', effectiveApp ? 'app_id = {:app}' : '', effectiveApp ? { app: effectiveApp } : {}, (r) => {
    total += 1;
    const st = r.getString('status');
    const pr = r.getString('priority');
    if (byStatus[st] !== undefined) byStatus[st] += 1;
    if (byPriority[pr] !== undefined) byPriority[pr] += 1;
    const rating = Number(r.getInt ? r.getInt('satisfaction_rating') : r.get('satisfaction_rating'));
    if (rating > 0) {
      csatSum += rating;
      csatCount += 1;
    }
    return false;
  });

  return e.json(200, {
    appId: effectiveApp || 'all',
    totalTickets: total,
    activeTickets: byStatus.open + byStatus.in_progress + byStatus.waiting_on_user,
    byStatus,
    byPriority,
    avgCsat: csatCount > 0 ? Number((csatSum / csatCount).toFixed(2)) : 0,
    totalRated: csatCount,
  });
});

// Inbound email-to-ticket bridge (creates ticket or appends reply if subject contains [#PREFIX-123])
routerAdd('POST', '/api/helpdesk/inbound-email', (e) => {
  const retryAfter = checkRateLimit(e, 'api-inbound-email', 60, 60_000);
  if (retryAfter > 0) return e.json(429, { error: 'Rate limit terlampaui.' });

  const keyRec = resolveApiKey(e);
  if (!keyRec) return e.json(401, { error: 'Kunci API tidak valid atau telah dicabut.' });
  const scopes = keyRec.get('scopes') || [];
  if (!Array.isArray(scopes) || !scopes.includes('tickets:write')) {
    return e.json(403, { error: 'Kunci API tidak memiliki izin tickets:write.' });
  }

  const body = e.requestInfo().body || {};
  const scopedApp = keyRec.getString('app_id');
  const appId = scopedApp || stripControlChars(String(body.appId || ''));
  const fromEmail = stripControlChars(String(body.fromEmail || body.from || '')).toLowerCase();
  const fromName = stripControlChars(String(body.fromName || fromEmail.split('@')[0] || 'Pelapor Email')).slice(0, 120);
  const subject = stripControlChars(String(body.subject || '')).slice(0, 200);
  const textBody = stripControlChars(String(body.text || body.body || '')).slice(0, 20000);
  if (!fromEmail || !subject) {
    return e.json(400, { error: 'fromEmail dan subject wajib diisi.' });
  }

  const ticketNumMatch = /\[#([A-Z]+-\d+)\]/i.exec(subject);
  if (ticketNumMatch) {
    const ticketNum = ticketNumMatch[1].toUpperCase();
    try {
      const existing = $app.findFirstRecordByFilter('tickets', 'ticket_number = {:n}', { n: ticketNum });
      if (scopedApp && existing.getString('app_id') !== scopedApp) {
        return e.json(403, { error: 'Tiket berada di luar cakupan appId kunci API.' });
      }
      if (existing.getString('status') === 'closed') {
        return e.json(409, { error: `Tiket #${ticketNum} sudah ditutup permanen.` });
      }
      const nowIso = new Date().toISOString();
      const msgsCol = $app.findCollectionByNameOrId('ticket_messages');
      const msgRec = new Record(msgsCol);
      msgRec.set('ticket_id', existing.id);
      msgRec.set('sender_id', existing.getString('requester_id'));
      msgRec.set('sender_name', fromName);
      msgRec.set('sender_role', 'requester');
      msgRec.set('body', textBody || subject);
      msgRec.set('is_internal_note', false);
      msgRec.set('created_at', nowIso);
      $app.save(msgRec);

      if (existing.getString('status') === 'waiting_on_user' || existing.getString('status') === 'solved') {
        existing.set('status', 'open');
      }
      existing.set('updated_at', nowIso);
      $app.save(existing);
      return e.json(200, { mode: 'reply', ticket: existing, message: msgRec });
    } catch {
      // Fall through to creating a new ticket if referenced number does not exist
    }
  }

  if (!appId) return e.json(400, { error: 'appId wajib diisi untuk membuat tiket baru dari email.' });
  try {
    const ticketRec = createApiTicketWithUser(
      appId,
      fromEmail,
      fromName,
      'Pelapor Email',
      fromEmail,
      subject,
      textBody || subject,
      'other',
      'medium',
      '',
    );
    return e.json(201, { mode: 'created', ticket: ticketRec });
  } catch {
    return e.json(400, { error: `Aplikasi "${appId}" tidak terdaftar di sistem.` });
  }
});

// 4. Enforce signed requester token across REST & File endpoints when enforce_handoff_signatures is ON
onRecordsListRequest((e) => {
  assertEnforcedRequesterAccess(e, e.collection.name, false);
  e.next();
}, 'crm_users', 'tickets', 'ticket_messages');

onRecordViewRequest((e) => {
  assertEnforcedRequesterAccess(e, e.collection.name, false);
  e.next();
}, 'crm_users', 'tickets', 'ticket_messages');

onRecordCreateRequest((e) => {
  assertEnforcedRequesterAccess(e, e.collection.name, true);
  e.next();
}, 'crm_users', 'tickets', 'ticket_messages');

onRecordUpdateRequest((e) => {
  assertEnforcedRequesterAccess(e, e.collection.name, false);
  e.next();
}, 'crm_users', 'tickets');

onFileDownloadRequest((e) => {
  const colName = e.collection && e.collection.name;
  if (colName === 'tickets' || colName === 'ticket_messages') {
    const fileToken = e.request.url.query().get('token') || '';
    if (!isStaffAuth(e) && !fileToken) {
      assertEnforcedRequesterAccess(e, colName, false);
    }
  }
  e.next();
});

// 5. Server-side collision safeguard for ticket numbers & notifications (webhook, Telegram, Email)
onRecordCreate((e) => {
  const rec = e.record;
  const appId = rec.getString('app_id');
  const currentNum = rec.getString('ticket_number');
  let taken = false;
  if (currentNum) {
    try {
      $app.findFirstRecordByFilter('tickets', 'ticket_number = {:n}', { n: currentNum });
      taken = true;
    } catch {
      taken = false;
    }
  }
  if (!currentNum || taken) {
    rec.set('ticket_number', nextAvailableTicketNumber(appId, ''));
  }
  e.next();
}, 'tickets');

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
  if (status === 'solved') {
    sendRequesterEmailNotification(
      e.record,
      'Tiket Diselesaikan',
      e.record.getString('resolution_summary') || 'Kendala Anda telah ditandai selesai oleh tim Helpdesk.',
    );
  }
  e.next();
}, 'tickets');

onRecordAfterCreateSuccess((e) => {
  const rec = e.record;
  if (!rec.getBool('is_internal_note') && rec.getString('sender_role') === 'admin') {
    try {
      const ticketRec = $app.findRecordById('tickets', rec.getString('ticket_id'));
      sendRequesterEmailNotification(ticketRec, 'Balasan Baru dari Helpdesk', rec.getString('body'));
    } catch {
      // Ignore if ticket lookup fails
    }
  }
  e.next();
}, 'ticket_messages');

// 6. Background SLA escalation & auto-close cron (every 15 minutes, paginated, respects business hours)
cronAdd('helpdesk-sla', '*/15 * * * *', () => {
  const settings = readHelpdeskSettings();
  const autoEscalate = !settings || settings.getBool('auto_escalate_sla') !== false;
  const autoClose = settings ? settings.getBool('auto_close_enabled') : true;
  const closeDays = Number((settings && settings.getInt('auto_close_days')) || 7) || 7;
  const slaHours = (settings && settings.get('sla_hours')) || { urgent: 2, high: 6, medium: 24, low: 48 };
  const slaCfg = {
    businessHoursOnly: Boolean(settings && settings.getBool('sla_business_hours_only')),
    workStartHour: (settings && settings.getInt('sla_work_start_hour')) || 9,
    workEndHour: (settings && settings.getInt('sla_work_end_hour')) || 17,
    workDays: (settings && settings.get('sla_work_days')) || [1, 2, 3, 4, 5],
    timeZone: (settings && settings.getString('timezone')) || 'Asia/Jakarta',
  };
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  if (autoEscalate) {
    forEachMatchingRecord(
      'tickets',
      '(status = "open" || status = "in_progress") && priority != "urgent"',
      {},
      (t) => {
        const p = t.getString('priority') || 'medium';
        const createdMs = Date.parse(String(t.getString('created_at') || t.getString('created')).replace(' ', 'T'));
        const hoursLimit = Number(slaHours[p]) || ({ urgent: 2, high: 6, medium: 24, low: 48 }[p] || 24);
        if (isNaN(createdMs)) return false;
        const elapsedMs = computeElapsedBusinessMs(createdMs, nowMs, slaCfg);
        if (elapsedMs < hoursLimit * 3600000) return false;

        t.set('priority', 'urgent');
        t.set('updated_at', nowIso);
        $app.save(t);
        recordServerAudit(
          'sla_breached',
          `Tiket #${t.getString('ticket_number')}`,
          `Tiket #${t.getString('ticket_number')} dieskalasi ke Darurat oleh server cron SLA.`,
        );
        return true;
      },
    );
  }

  if (autoClose) {
    const closeMsThreshold = Math.max(1, closeDays) * 86400000;
    forEachMatchingRecord('tickets', 'status = "solved"', {}, (t) => {
      const refStr = t.getString('solved_at') || t.getString('updated_at') || t.getString('created_at');
      const refMs = Date.parse(String(refStr).replace(' ', 'T'));
      if (isNaN(refMs) || nowMs - refMs < closeMsThreshold) return false;
      t.set('status', 'closed');
      t.set('updated_at', nowIso);
      $app.save(t);
      recordServerAudit(
        'auto_closed',
        `Tiket #${t.getString('ticket_number')}`,
        `Tiket #${t.getString('ticket_number')} ditutup otomatis setelah ${closeDays} hari selesai.`,
      );
      return true;
    });
  }
});
