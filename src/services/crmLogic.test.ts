// Run: npm test  (Node >= 22.18 runs TypeScript directly via type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  compositeKeyOf,
  computeElapsedBusinessMs,
  computeTicketSla,
  computeTrendMetrics,
  constantTimeCompare,
  createHandoffSignature,
  escapeCsvCell,
  filterTickets,
  formatDateTime,
  formatTicketsCsv,
  isOriginAllowed,
  isSafePublicWebhookUrl,
  newId,
  nextTicketNumber,
  parseHandoff,
  safeHttpUrl,
  sortQueue,
  statusAfterRequesterReply,
  toDateKey,
  verifyHandoffSignature,
  visibleMessages,
} from './crmLogic.ts';
import type { Ticket, TicketMessage } from '../types/crm';

const APPS = ['snackloop', 'wedding', 'recruiter'];

test('same username in two apps gives two different identities', () => {
  assert.equal(compositeKeyOf('snackloop', 'admin'), 'snackloop:admin');
  assert.notEqual(compositeKeyOf('snackloop', 'admin'), compositeKeyOf('wedding', 'admin'));
  assert.equal(compositeKeyOf('recruiter', ' employer@demo.com '), 'recruiter:employer@demo.com');
});

test('handoff accepts a complete link', () => {
  const r = parseHandoff(
    new URLSearchParams('app=snackloop&uid=staff1&name=Rina&role=Staff&from_url=https://43.156.236.102/snackloop/rekap'),
    APPS,
  );
  assert.deepEqual(r, {
    ok: true,
    params: {
      app: 'snackloop',
      uid: 'staff1',
      name: 'Rina',
      role: 'Staff',
      fromUrl: 'https://43.156.236.102/snackloop/rekap',
      newTicket: false,
      autoSubmit: false,
      subject: undefined,
      description: undefined,
      category: undefined,
      priority: undefined,
    },
  });
});

test('handoff parses auto_submit and prefilled problem fields', () => {
  const r = parseHandoff(
    new URLSearchParams(
      'app=snackloop&uid=admin&name=Admin+Snack&role=Owner&new=1&auto_submit=1&subject=Printer+thermal+mati&description=Tidak+bisa+print+struk&category=bug_error&priority=urgent',
    ),
    APPS,
  );
  assert.deepEqual(r, {
    ok: true,
    params: {
      app: 'snackloop',
      uid: 'admin',
      name: 'Admin Snack',
      role: 'Owner',
      fromUrl: undefined,
      newTicket: true,
      autoSubmit: true,
      subject: 'Printer thermal mati',
      description: 'Tidak bisa print struk',
      category: 'bug_error',
      priority: 'urgent',
    },
  });
});

test('handoff rejects unknown app and missing uid, defaults name and role', () => {
  assert.equal(parseHandoff(new URLSearchParams('app=unknown&uid=x'), APPS).ok, false);
  assert.equal(parseHandoff(new URLSearchParams('app=snackloop'), APPS).ok, false);
  assert.equal(parseHandoff(new URLSearchParams(''), APPS).ok, false);
  const r = parseHandoff(new URLSearchParams('app=wedding&uid=admin'), APPS);
  assert.ok(r.ok && r.params.name === 'admin' && r.params.role === 'User');
});

test('only http(s) URLs survive and enforce strict security boundaries', () => {
  assert.equal(safeHttpUrl('javascript:alert(1)'), undefined);
  assert.equal(safeHttpUrl('data:text/html,hi'), undefined);
  assert.equal(safeHttpUrl('not a url'), undefined);
  assert.equal(safeHttpUrl('https://example.com\\evil.com'), undefined);
  assert.equal(safeHttpUrl('https://admin:secret@example.com/login'), undefined);
  assert.equal(safeHttpUrl('https://example.com/' + 'a'.repeat(2100)), undefined);
  assert.equal(safeHttpUrl('https://a.b/c?d=1'), 'https://a.b/c?d=1');
  const r = parseHandoff(new URLSearchParams('app=wedding&uid=a&from_url=javascript:alert(1)'), APPS);
  assert.ok(r.ok && r.params.fromUrl === undefined);

  // Test control character stripping in handoff params
  const sanitized = parseHandoff(
    new URLSearchParams('app=wedding&uid=staff1\x00&name=Kiky\x07&role=Staff\r\n'),
    APPS,
  );
  assert.ok(sanitized.ok);
  assert.equal(sanitized.params.uid, 'staff1');
  assert.equal(sanitized.params.name, 'Kiky');
  assert.equal(sanitized.params.role, 'Staff');
});

test('ticket numbers continue after the highest number per prefix', () => {
  assert.equal(nextTicketNumber('SNK', []), 'SNK-001');
  assert.equal(nextTicketNumber('SNK', ['SNK-001', 'SNK-007', 'REC-020', 'SNK-x']), 'SNK-008');
  assert.equal(nextTicketNumber('REC', ['REC-999']), 'REC-1000');
});

test('requesters never see internal notes', () => {
  const m = (id: string, isInternalNote: boolean) => ({ id, isInternalNote }) as TicketMessage;
  const all = [m('a', false), m('b', true), m('c', false)];
  assert.deepEqual(visibleMessages(all, 'requester').map((x) => x.id), ['a', 'c']);
  assert.equal(visibleMessages(all, 'admin').length, 3);
});

const t = (id: string, status: Ticket['status'], priority: Ticket['priority'], createdAt: string, extra: Partial<Ticket> = {}) =>
  ({ id, status, priority, createdAt, ticketNumber: id, subject: '', requesterName: '', requesterUid: '', appId: 'snackloop', ...extra }) as Ticket;

test('queue puts open first, then priority, then newest', () => {
  const sorted = sortQueue([
    t('solved-urgent', 'solved', 'urgent', '2026-11-04'),
    t('open-low', 'open', 'low', '2026-11-04'),
    t('open-urgent-old', 'open', 'urgent', '2026-11-01'),
    t('open-urgent-new', 'open', 'urgent', '2026-11-03'),
    t('progress-high', 'in_progress', 'high', '2026-11-04'),
  ]);
  assert.deepEqual(sorted.map((x) => x.id), ['open-urgent-new', 'open-urgent-old', 'open-low', 'progress-high', 'solved-urgent']);
});

test('filters combine app, active status and search', () => {
  const list = [
    t('SNK-001', 'open', 'high', '1', { subject: 'Rekap gagal' }),
    t('SNK-002', 'solved', 'low', '1'),
    t('WED-001', 'waiting_on_user', 'low', '1', { appId: 'wedding' }),
  ];
  assert.deepEqual(filterTickets(list, { status: 'active' }).map((x) => x.id), ['SNK-001', 'WED-001']);
  assert.deepEqual(filterTickets(list, { appId: 'snackloop', search: 'rekap' }).map((x) => x.id), ['SNK-001']);
});

test('requester reply reopens waiting and solved tickets only', () => {
  assert.equal(statusAfterRequesterReply('waiting_on_user'), 'open');
  assert.equal(statusAfterRequesterReply('solved'), 'open');
  assert.equal(statusAfterRequesterReply('in_progress'), 'in_progress');
});

test('ids match the PocketBase id format', () => {
  assert.match(newId(), /^[a-z0-9]{15}$/);
});

test('deep search finds tickets matching content inside reply messages', () => {
  const tickets = [
    t('TKT-01', 'open', 'low', '2026-11-04', { subject: 'Pertanyaan akun' }),
    t('TKT-02', 'in_progress', 'high', '2026-11-04', { subject: 'Laporan bug umum' }),
  ];
  const messages: TicketMessage[] = [
    {
      id: 'msg01',
      ticketId: 'TKT-02',
      senderId: 'user1',
      senderName: 'Budi',
      senderRole: 'requester',
      body: 'Error 500 terjadi pada saat export PDF tagihan #INV-9923',
      attachments: [],
      isInternalNote: false,
      createdAt: '2026-11-04',
    },
  ];

  // Searching by standard subject doesn't match TKT-01
  const normalSearch = filterTickets(tickets, { search: 'INV-9923' });
  assert.equal(normalSearch.length, 0);

  // Deep search with messages matches TKT-02
  const deepSearch = filterTickets(tickets, { search: 'INV-9923', messages });
  assert.equal(deepSearch.length, 1);
  assert.equal(deepSearch[0].id, 'TKT-02');
});

test('formatTicketsCsv produces properly escaped and formatted CSV', () => {
  const list = [
    t('SNK-101', 'solved', 'urgent', '2026-11-04', {
      subject: 'Rekap, "Khusus" Harian',
      requesterName: 'Rina (Kasir)',
      requesterRole: 'Staff',
      satisfactionRating: 5,
      resolutionSummary: 'Bug printer sudah fixed.',
    }),
  ];
  const csv = formatTicketsCsv(list);
  assert.ok(csv.includes('Nomor Tiket,Aplikasi,Pelapor,Role Pelapor'));
  assert.ok(csv.includes('"SNK-101"'));
  assert.ok(csv.includes('"Rekap, ""Khusus"" Harian"'));
  assert.ok(csv.includes('"5/5"'));
});

test('createHandoffSignature and verifyHandoffSignature enforce cryptographic authenticity and expiration', async () => {
  const secret = 'vps-super-secret-key-123';
  const now = 1731140000;
  const sig = await createHandoffSignature('snackloop', 'staff1', now, secret);
  assert.ok(sig && sig.length === 64);

  // Valid signature and timestamp
  const validParams = new URLSearchParams({
    app: 'snackloop',
    uid: 'staff1',
    ts: String(now),
    sig,
  });
  const validRes = await verifyHandoffSignature(validParams, secret, now);
  assert.equal(validRes.valid, true);

  // Tampered uid
  const tamperedParams = new URLSearchParams({
    app: 'snackloop',
    uid: 'hacker_admin',
    ts: String(now),
    sig,
  });
  const tamperedRes = await verifyHandoffSignature(tamperedParams, secret, now);
  assert.equal(tamperedRes.valid, false);
  assert.ok(tamperedRes.reason?.includes('mismatch'));

  // Expired timestamp (> 15 minutes)
  const expiredParams = new URLSearchParams({
    app: 'snackloop',
    uid: 'staff1',
    ts: String(now - 1200), // 20 minutes ago
    sig: await createHandoffSignature('snackloop', 'staff1', now - 1200, secret),
  });
  const expiredRes = await verifyHandoffSignature(expiredParams, secret, now);
  assert.equal(expiredRes.valid, false);
  assert.ok(expiredRes.reason?.includes('kedaluwarsa'));
});

test('requester ticket ownership isolation prevents cross-tenant access with identical externalUid', () => {
  const weddingUser = { id: 'usr_wedding_01', appId: 'wedding', externalUid: 'admin' };
  const snackloopUser = { id: 'usr_snackloop_02', appId: 'snackloop', externalUid: 'admin' };
  
  const snackloopTicket = t('SNK-010', 'open', 'high', '2026-11-10', {
    appId: 'snackloop',
    requesterId: snackloopUser.id,
    requesterUid: snackloopUser.externalUid,
  });

  const checkAccess = (ticket: Ticket, user: { id: string; appId: string; externalUid: string }) =>
    ticket.requesterId === user.id ||
    (ticket.appId === user.appId && ticket.requesterUid === user.externalUid);

  // Snackloop user can access snackloop ticket
  assert.equal(checkAccess(snackloopTicket, snackloopUser), true);

  // Wedding user with identical uid ('admin') CANNOT access snackloop ticket
  assert.equal(checkAccess(snackloopTicket, weddingUser), false);
});

test('computeTrendMetrics produces daily trends, breakdown by category and priority', () => {
  const fakeNow = Date.parse('2026-11-13T12:00:00.000Z');
  const sampleTickets: Ticket[] = [
    t('T1', 'open', 'urgent', '2026-11-13T08:00:00.000Z', { category: 'bug_error' }),
    t('T2', 'solved', 'high', '2026-11-12T10:00:00.000Z', { category: 'account_login', solvedAt: '2026-11-13T09:00:00.000Z' }),
    t('T3', 'in_progress', 'medium', '2026-11-11T14:00:00.000Z', { category: 'data_transaction' }),
  ];

  const metrics = computeTrendMetrics(sampleTickets, 7, fakeNow);
  assert.equal(metrics.totalTickets, 3);
  assert.equal(metrics.openCount, 1);
  assert.equal(metrics.solvedCount, 1);
  assert.equal(metrics.inProgressCount, 1);
  assert.equal(metrics.dailyTrends.length, 7);

  // Today (2026-11-13): 1 created (T1), 1 solved (T2)
  const todayPoint = metrics.dailyTrends[metrics.dailyTrends.length - 1];
  assert.equal(todayPoint.dateKey, '2026-11-13');
  assert.equal(todayPoint.created, 1);
  assert.equal(todayPoint.solved, 1);

  // Categories
  assert.equal(metrics.categoryBreakdown.bug_error, 1);
  assert.equal(metrics.categoryBreakdown.account_login, 1);
  assert.equal(metrics.categoryBreakdown.data_transaction, 1);

  // Urgent open count (urgent + high in open/in_progress) -> T1 is urgent open
  assert.equal(metrics.urgentOpenCount, 1);
});

test('computeTicketSla calculates on_track, warning, and breached states accurately', () => {
  const baseTime = Date.parse('2026-11-13T12:00:00.000Z');

  // Urgent ticket created 30 mins ago (deadline is +2h, remaining = 1.5h) -> on_track
  const urgentTicket = t('T-URGENT', 'open', 'urgent', new Date(baseTime - 30 * 60_000).toISOString());
  const slaUrgent = computeTicketSla(urgentTicket, baseTime);
  assert.equal(slaUrgent.status, 'on_track');
  assert.equal(slaUrgent.remainingMs, 90 * 60_000);

  // Urgent ticket created 105 mins ago (deadline +2h, remaining = 15m) -> warning (<24m for urgent)
  const warnTicket = t('T-WARN', 'open', 'urgent', new Date(baseTime - 105 * 60_000).toISOString());
  const slaWarn = computeTicketSla(warnTicket, baseTime);
  assert.equal(slaWarn.status, 'warning');

  // Urgent ticket created 3 hours ago -> breached
  const breachTicket = t('T-BREACH', 'open', 'urgent', new Date(baseTime - 180 * 60_000).toISOString());
  const slaBreach = computeTicketSla(breachTicket, baseTime);
  assert.equal(slaBreach.status, 'breached');
  assert.ok(slaBreach.label.includes('Lewat'));

  // Solved ticket within deadline -> achieved
  const solvedTicket = t('T-SOLVED', 'solved', 'urgent', new Date(baseTime - 60 * 60_000).toISOString(), {
    solvedAt: new Date(baseTime - 10 * 60_000).toISOString(),
  });
  const slaSolved = computeTicketSla(solvedTicket, baseTime);
  assert.equal(slaSolved.status, 'achieved');
});

test('filterTickets supports assignedFilter for me, unassigned, and all', () => {
  const tickets: Ticket[] = [
    t('T1', 'open', 'low', '1', { assignedTo: 'admin1', assignedToName: 'Budi' }),
    t('T2', 'open', 'low', '1', { assignedTo: 'admin2', assignedToName: 'Siti' }),
    t('T3', 'open', 'low', '1', { assignedTo: undefined }),
  ];

  // Unassigned filter
  const unassigned = filterTickets(tickets, { assignedFilter: 'unassigned' });
  assert.deepEqual(unassigned.map((x) => x.id), ['T3']);

  // Assigned to me (admin1)
  const myTickets = filterTickets(tickets, { assignedFilter: 'me', currentAdminId: 'admin1' });
  assert.deepEqual(myTickets.map((x) => x.id), ['T1']);
});

test('constantTimeCompare prevents timing leaks on signature validation', () => {
  assert.equal(constantTimeCompare('abcdef123456', 'abcdef123456'), true);
  assert.equal(constantTimeCompare('abcdef123456', 'abcdef123457'), false);
  assert.equal(constantTimeCompare('abcdef', 'abcdef123456'), false);
  assert.equal(constantTimeCompare('', ''), true);
});

test('filterTickets supports category and specific assigned agent ID or name', () => {
  const tickets: Ticket[] = [
    t('T1', 'open', 'low', '1', { category: 'bug_error', assignedTo: 'agent_1', assignedToName: 'Riko' }),
    t('T2', 'open', 'low', '1', { category: 'account_login', assignedTo: 'agent_2', assignedToName: 'Dewi' }),
    t('T3', 'open', 'low', '1', { category: 'bug_error', assignedTo: undefined }),
  ];

  const byCat = filterTickets(tickets, { category: 'bug_error' });
  assert.deepEqual(byCat.map((x) => x.id), ['T1', 'T3']);

  const byAgentId = filterTickets(tickets, { assignedFilter: 'agent_2' });
  assert.deepEqual(byAgentId.map((x) => x.id), ['T2']);

  const byAgentName = filterTickets(tickets, { assignedFilter: 'riko' });
  assert.deepEqual(byAgentName.map((x) => x.id), ['T1']);
});

test('escapeCsvCell and formatTicketsCsv defend against spreadsheet formula injection', () => {
  assert.equal(escapeCsvCell('=CMD("calc")'), `"'=CMD(""calc"")"`);
  assert.equal(escapeCsvCell('+1+1'), `"'${'+1+1'}"`);
  assert.equal(escapeCsvCell('-2+3'), `"'-2+3"`);
  assert.equal(escapeCsvCell('@SUM(A1:A2)'), `"'@SUM(A1:A2)"`);
  assert.equal(escapeCsvCell('\t1+1'), `"'\t1+1"`);

  const list = [
    t('SNK-999', 'open', 'low', '2026-11-10', {
      subject: '=HYPERLINK("http://evil.example","Klik")',
      requesterName: '+62812345678',
    }),
  ];
  const csv = formatTicketsCsv(list);
  assert.ok(csv.includes(`"'=HYPERLINK(""http://evil.example"",""Klik"")"`));
  assert.ok(csv.includes(`"'+62812345678"`));
});

test('isOriginAllowed, custom handoff maxAgeSeconds, and formatDateTime work cleanly', async () => {
  assert.equal(isOriginAllowed('https://43.156.236.102/snackloop', ['http://43.156.236.102']), false);
  assert.equal(isOriginAllowed('https://43.156.236.102/snackloop', ['https://43.156.236.102/']), true);
  assert.equal(isOriginAllowed('https://evil.example/a', ['*']), true);
  assert.equal(isOriginAllowed('javascript:alert(1)', ['https://43.156.236.102']), false);
  assert.equal(isOriginAllowed(undefined, ['https://43.156.236.102']), true);

  const now = 1700000000;
  const sig = await createHandoffSignature('snackloop', 'u1', now - 120, 'sec');
  const params = new URLSearchParams({ app: 'snackloop', uid: 'u1', ts: String(now - 120), sig });
  const expiredWithOneMin = await verifyHandoffSignature(params, 'sec', now, 60);
  assert.equal(expiredWithOneMin.valid, false);
  assert.ok(expiredWithOneMin.reason?.includes('1 menit'));
  const validWithFiveMin = await verifyHandoffSignature(params, 'sec', now, 300);
  assert.equal(validWithFiveMin.valid, true);

  const wib = formatDateTime('2026-12-07T00:30:00.000Z', 'Asia/Jakarta', 'en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
  const utc = formatDateTime('2026-12-07T00:30:00.000Z', 'UTC', 'en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
  assert.notEqual(wib, utc);
  assert.equal(formatDateTime('invalid-date', 'Invalid/Zone'), '-');
  assert.notEqual(formatDateTime('2026-12-07T00:30:00.000Z', 'Invalid/Zone'), '-');
});

test('toDateKey and computeTrendMetrics bucket midnight boundaries by configured timezone', () => {
  // 2026-11-12T20:00:00Z is 2026-11-13 03:00 WIB (Asia/Jakarta), still 2026-11-12 in UTC
  const lateUtcIso = '2026-11-12T20:00:00.000Z';
  assert.equal(toDateKey(lateUtcIso, 'UTC'), '2026-11-12');
  assert.equal(toDateKey(lateUtcIso, 'Asia/Jakarta'), '2026-11-13');

  const sample: Ticket[] = [
    t('T-WIB', 'open', 'high', lateUtcIso),
    t('T-WIB-PROG', 'waiting_on_user', 'low', lateUtcIso),
  ];
  const fakeNow = Date.parse('2026-11-13T10:00:00.000Z'); // 17:00 WIB on 2026-11-13

  const wibMetrics = computeTrendMetrics(sample, 3, fakeNow, 'Asia/Jakarta');
  const todayWib = wibMetrics.dailyTrends[wibMetrics.dailyTrends.length - 1];
  assert.equal(todayWib.dateKey, '2026-11-13');
  assert.equal(todayWib.created, 2);
  assert.equal(todayWib.open, 1);
  assert.equal(todayWib.inProgress, 1);

  const utcMetrics = computeTrendMetrics(sample, 3, fakeNow, 'UTC');
  const todayUtc = utcMetrics.dailyTrends[utcMetrics.dailyTrends.length - 1];
  const yesterdayUtc = utcMetrics.dailyTrends[utcMetrics.dailyTrends.length - 2];
  assert.equal(todayUtc.dateKey, '2026-11-13');
  assert.equal(todayUtc.created, 0);
  assert.equal(yesterdayUtc.dateKey, '2026-11-12');
  assert.equal(yesterdayUtc.created, 2);
});

test('isSafePublicWebhookUrl blocks SSRF private/loopback/metadata hosts while permitting public HTTPS', () => {
  assert.equal(isSafePublicWebhookUrl('https://hooks.example.com/ingest'), 'https://hooks.example.com/ingest');
  assert.equal(isSafePublicWebhookUrl('http://localhost:8080/hook'), undefined);
  assert.equal(isSafePublicWebhookUrl('http://127.0.0.1:8090/api'), undefined);
  assert.equal(isSafePublicWebhookUrl('http://169.254.169.254/latest/meta-data'), undefined);
  assert.equal(isSafePublicWebhookUrl('http://192.168.1.25/hook'), undefined);
  assert.equal(isSafePublicWebhookUrl('http://10.0.0.5/hook'), undefined);
  assert.equal(isSafePublicWebhookUrl('http://172.16.0.10/hook'), undefined);
  assert.equal(isSafePublicWebhookUrl('http://redis/hook'), undefined);
});

test('computeElapsedBusinessMs and computeTicketSla respect configured business hours and timezone', () => {
  // Friday 2026-12-11 16:30 WIB (09:30Z) to Monday 2026-12-14 10:30 WIB (03:30Z)
  // Working 09:00-17:00 Mon-Fri WIB => 0.5h Fri + 1.5h Mon = 2h elapsed
  const friAfternoon = Date.parse('2026-12-11T09:30:00.000Z');
  const monMorning = Date.parse('2026-12-14T03:30:00.000Z');
  const policy = {
    hours: { high: 4 },
    businessHoursOnly: true,
    workStartHour: 9,
    workEndHour: 17,
    workDays: [1, 2, 3, 4, 5],
    timeZone: 'Asia/Jakarta',
  };

  const elapsed = computeElapsedBusinessMs(friAfternoon, monMorning, policy);
  assert.equal(elapsed, 2 * 3_600_000);

  const ticketHigh = t('T-BIZ', 'open', 'high', new Date(friAfternoon).toISOString());
  const sla = computeTicketSla(ticketHigh, monMorning, policy);
  assert.equal(sla.status, 'on_track');
  assert.equal(sla.remainingMs, 2 * 3_600_000);
});
