import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import vm from 'node:vm';

function loadHooksRuntime() {
  const routes = new Map();
  const crons = new Map();
  const httpCalls = [];
  const emailsSent = [];

  class MockRecord {
    constructor(colOrData = {}) {
      this._data = { id: 'rec_' + Math.random().toString(36).slice(2, 10) };
      if (colOrData && colOrData._name) {
        this._collection = colOrData._name;
      } else if (colOrData && typeof colOrData === 'object') {
        Object.assign(this._data, colOrData);
      }
      this.id = this._data.id;
    }
    set(k, v) {
      this._data[k] = v;
      if (k === 'id') this.id = v;
    }
    get(k) {
      return this._data[k];
    }
    getString(k) {
      const v = this._data[k];
      return v === undefined || v === null ? '' : String(v);
    }
    getBool(k) {
      return Boolean(this._data[k]);
    }
    getInt(k) {
      return Number(this._data[k] ?? 0) || 0;
    }
    collection() {
      return { name: this._collection || 'agents' };
    }
  }

  class ForbiddenError extends Error {}
  class MailerMessage {
    constructor(opts) {
      this.opts = opts;
    }
  }

  const secret = 'test-hmac-secret-at-least-16-chars';
  const apiRawKey = 'vps_live_testkey_123456';
  const apiHash = 'sha256:' + crypto.createHash('sha256').update(apiRawKey).digest('hex');

  const store = {
    apps: [new MockRecord({ id: 'app_1', slug: 'snackloop', prefix: 'SNK', name: 'Snackloop-ERP' })],
    system_settings: [
      new MockRecord({
        id: 'set_1',
        enforce_handoff_signatures: true,
        handoff_expiry_minutes: 15,
        handoff_secret: secret,
        allowed_origins: ['https://43.156.236.102'],
        outbound_webhook_enabled: true,
        outbound_webhook_url: 'https://hooks.example.com/events',
        outbound_webhook_secret: 'whsec_test_12345',
        email_notifications_enabled: true,
        auto_escalate_sla: true,
        auto_close_enabled: true,
        auto_close_days: 7,
        sla_hours: { urgent: 2, high: 4, medium: 24, low: 48 },
        sla_business_hours_only: false,
        timezone: 'Asia/Jakarta',
      }),
    ],
    public_config: [],
    api_keys: [
      new MockRecord({
        id: 'key_full',
        name: 'Full Test Key',
        key_hash: apiHash,
        is_revoked: false,
        app_id: '',
        scopes: ['tickets:read', 'tickets:write', 'kb:read', 'stats:read'],
      }),
    ],
    crm_users: [
      new MockRecord({
        id: 'usr_1',
        composite_key: 'snackloop:staff1',
        app_slug: 'snackloop',
        external_uid: 'staff1',
        name: 'Rina',
        email: 'rina@example.com',
        app_role: 'Kasir',
        system_role: 'requester',
      }),
    ],
    tickets: [
      new MockRecord({
        id: 'tkt_1',
        ticket_number: 'SNK-001',
        app_id: 'snackloop',
        requester_id: 'usr_1',
        requester_uid: 'staff1',
        requester_name: 'Rina',
        subject: 'Printer Mati',
        priority: 'medium',
        status: 'open',
        created_at: new Date(Date.now() - 30 * 3600_000).toISOString(),
        updated_at: new Date().toISOString(),
      }),
    ],
    ticket_messages: [],
    kb_articles: [
      new MockRecord({ id: 'kb_1', app_id: 'snackloop', title: 'Reset Printer', summary: 'Langkah reset', steps: ['Restart'] }),
    ],
    audit_logs: [],
  };

  const matchesFilter = (rec, filter, params = {}) => {
    if (!filter) return true;
    if (filter.includes('slug = {:s}')) return rec.getString('slug') === params.s;
    if (filter.includes('is_revoked = false && key_hash = {:hash}')) {
      return !rec.getBool('is_revoked') && rec.getString('key_hash') === params.hash;
    }
    if (filter.includes('composite_key = {:ck}')) return rec.getString('composite_key') === params.ck;
    if (filter.includes('ticket_number = {:n}')) return rec.getString('ticket_number') === params.n;
    if (filter.includes('app_id = {:a}')) return rec.getString('app_id') === params.a;
    if (filter.includes('status = "open" || status = "in_progress"')) {
      return (rec.getString('status') === 'open' || rec.getString('status') === 'in_progress') && rec.getString('priority') !== 'urgent';
    }
    if (filter === 'status = "solved"') return rec.getString('status') === 'solved';
    return true;
  };

  const context = {
    console,
    Date,
    Math,
    Object,
    Array,
    Number,
    String,
    Boolean,
    RegExp,
    JSON,
    Intl,
    encodeURIComponent,
    Record: MockRecord,
    ForbiddenError,
    MailerMessage,
    routerAdd: (method, path, handler) => routes.set(`${method} ${path}`, handler),
    cronAdd: (name, _expr, fn) => crons.set(name, fn),
    onRecordsListRequest: () => {},
    onRecordViewRequest: () => {},
    onRecordCreateRequest: () => {},
    onRecordUpdateRequest: () => {},
    onFileDownloadRequest: () => {},
    onRecordCreate: () => {},
    onRecordAfterCreateSuccess: () => {},
    onRecordAfterUpdateSuccess: () => {},
    $apis: { requireSuperuserAuth: () => () => {} },
    $security: {
      hs256: (msg, k) => crypto.createHmac('sha256', k).update(msg).digest('hex'),
      sha256: (msg) => crypto.createHash('sha256').update(msg).digest('hex'),
      equal: (a, b) => a === b,
    },
    $http: {
      send: (req) => {
        httpCalls.push(req);
        return { statusCode: 200 };
      },
    },
    $app: {
      findCollectionByNameOrId: (name) => ({ _name: name }),
      findRecordsByFilter: (col, filter = '', _sort = '', limit = 200, offset = 0, params = {}) =>
        (store[col] || []).filter((r) => matchesFilter(r, filter, params)).slice(offset, offset + limit),
      findFirstRecordByFilter: (col, filter, params = {}) => {
        const hit = (store[col] || []).find((r) => matchesFilter(r, filter, params));
        if (!hit) throw new Error('Not found');
        return hit;
      },
      findRecordById: (col, id) => {
        const hit = (store[col] || []).find((r) => r.id === id);
        if (!hit) throw new Error('Not found');
        return hit;
      },
      save: (rec) => {
        const col = rec._collection;
        if (col && store[col] && !store[col].some((r) => r.id === rec.id)) {
          store[col].push(rec);
        }
      },
      settings: () => ({ meta: { senderAddress: 'help@vps.local', senderName: 'Helpdesk' } }),
      newMailClient: () => ({ send: (m) => emailsSent.push(m) }),
    },
  };

  const src = fs.readFileSync(new URL('./main.pb.js', import.meta.url), 'utf8');
  vm.runInNewContext(src, context);

  const makeReq = ({ query = {}, headers = {}, body = {}, pathValues = {}, ip = '1.2.3.4' } = {}) => ({
    realIP: () => ip,
    requestInfo: () => ({ body }),
    request: {
      header: { get: (k) => headers[k] ?? headers[k.toLowerCase()] ?? '' },
      url: { query: () => ({ get: (k) => (query[k] !== undefined ? String(query[k]) : '') }) },
      pathValue: (k) => pathValues[k] || '',
    },
    json: (status, payload) => ({ status, payload }),
  });

  return { routes, crons, store, httpCalls, emailsSent, secret, apiRawKey, makeReq };
}

test('pb_hooks/main.pb.js: REST API keys, SSRF guard, inbound email, rate limit, and SLA cron', () => {
  const env = loadHooksRuntime();

  // 1. Webhook SSRF test blocks localhost / metadata IPs
  const webhookTest = env.routes.get('POST /api/helpdesk/integrations/webhook-test');
  const ssrfRes = webhookTest(env.makeReq({ body: { url: 'http://169.254.169.254/latest/meta-data' } }));
  assert.equal(ssrfRes.status, 400);
  assert.equal(ssrfRes.payload.ok, false);

  const publicWebhookRes = webhookTest(env.makeReq({ body: { url: 'https://hooks.example.com/test' } }));
  assert.equal(publicWebhookRes.status, 200);
  assert.ok(env.httpCalls[0].headers['X-Helpdesk-Signature'].startsWith('sha256='));

  // 2. API key GET /tickets pagination & POST /tickets & PATCH & /messages & /kb & /stats
  const authHeaders = { Authorization: `Bearer ${env.apiRawKey}` };
  const getTickets = env.routes.get('GET /api/helpdesk/tickets');
  const listRes = getTickets(env.makeReq({ headers: authHeaders, query: { page: 1, perPage: 10 } }));
  assert.equal(listRes.status, 200);
  assert.equal(listRes.payload.totalItems, 1);

  const createTicketFn = env.routes.get('POST /api/helpdesk/tickets');
  const postRes = createTicketFn(
    env.makeReq({
      headers: authHeaders,
      body: { appId: 'snackloop', requesterUid: 'kasir9', subject: 'Barcode Scanner Offline' },
    }),
  );
  assert.equal(postRes.status, 201);
  assert.equal(postRes.payload.ticket.getString('ticket_number'), 'SNK-002');

  const patchTicketFn = env.routes.get('PATCH /api/helpdesk/tickets/{id}');
  const patchRes = patchTicketFn(
    env.makeReq({
      headers: authHeaders,
      pathValues: { id: 'tkt_1' },
      body: { status: 'in_progress', priority: 'high' },
    }),
  );
  assert.equal(patchRes.status, 200);
  assert.equal(env.store.tickets[0].getString('status'), 'in_progress');

  const kbRes = env.routes.get('GET /api/helpdesk/kb')(env.makeReq({ headers: authHeaders }));
  assert.equal(kbRes.status, 200);
  assert.equal(kbRes.payload.items.length, 1);

  const statsRes = env.routes.get('GET /api/helpdesk/stats')(env.makeReq({ headers: authHeaders }));
  assert.equal(statsRes.status, 200);
  assert.equal(statsRes.payload.totalTickets, 2);

  // 3. Inbound email bridge appends reply when [#SNK-001] present
  const inboundRes = env.routes.get('POST /api/helpdesk/inbound-email')(
    env.makeReq({
      headers: authHeaders,
      body: {
        fromEmail: 'rina@example.com',
        fromName: 'Rina',
        subject: 'Re: [#SNK-001] Update log terbaru',
        text: 'Saya lampirkan screenshot error baru.',
      },
    }),
  );
  assert.equal(inboundRes.status, 200);
  assert.equal(inboundRes.payload.mode, 'reply');
  assert.equal(env.store.ticket_messages.length, 1);

  // 4. Handoff verify mints token & triggers 429 rate limit past 40 calls from same IP
  const ts = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', env.secret).update(`snackloop:staff1:${ts}`).digest('hex');
  const verifyFn = env.routes.get('POST /api/helpdesk/handoff/verify');
  const vOk = verifyFn(
    env.makeReq({
      ip: '9.9.9.9',
      body: { app: 'snackloop', uid: 'staff1', ts: String(ts), sig, fromUrl: 'https://43.156.236.102/snackloop' },
    }),
  );
  assert.equal(vOk.status, 200);
  assert.ok(vOk.payload.requesterToken.includes('.'));

  let saw429 = false;
  for (let i = 0; i < 45; i++) {
    const res = verifyFn(env.makeReq({ ip: '8.8.8.8', body: { app: 'snackloop', uid: 'staff1', ts: String(ts), sig } }));
    if (res.status === 429) {
      saw429 = true;
      break;
    }
  }
  assert.equal(saw429, true);

  // 5. SLA Cron escalates breached tkt_1 (30h old vs 4h target -> urgent) & writes audit log
  env.crons.get('helpdesk-sla')();
  assert.equal(env.store.tickets[0].getString('priority'), 'urgent');
  assert.ok(env.store.audit_logs.some((l) => l.getString('action') === 'sla_breached'));
});
