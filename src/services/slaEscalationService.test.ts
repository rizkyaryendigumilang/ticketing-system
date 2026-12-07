import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runSlaAutomation } from './slaEscalationService.ts';
import { clearAuditLogs, getAuditLogs } from './auditLogService.ts';
import type { Ticket } from '../types/crm.ts';

test('runSlaAutomation auto-escalates breached open tickets to urgent priority', () => {
  const now = Date.now();
  // high SLA is 6 hours; created 7 hours ago -> breached
  const breachedTicket: Ticket = {
    id: 'tkt_breached_1',
    ticketNumber: 101,
    prefix: 'IT',
    appId: 'app1',
    requesterId: 'req1',
    subject: 'Server CPU 100%',
    status: 'open',
    priority: 'high',
    category: 'teknis',
    messages: [],
    createdAt: new Date(now - 7 * 60 * 60 * 1000).toISOString(),
    updatedAt: new Date(now - 7 * 60 * 60 * 1000).toISOString(),
  };

  // medium SLA is 24 hours; created 1 hour ago -> on-track
  const onTrackTicket: Ticket = {
    id: 'tkt_ontrack_2',
    ticketNumber: 102,
    prefix: 'IT',
    appId: 'app1',
    requesterId: 'req2',
    subject: 'Request mouse',
    status: 'open',
    priority: 'medium',
    category: 'permintaan',
    messages: [],
    createdAt: new Date(now - 1 * 60 * 60 * 1000).toISOString(),
    updatedAt: new Date(now - 1 * 60 * 60 * 1000).toISOString(),
  };

  const result = runSlaAutomation([breachedTicket, onTrackTicket], now);
  assert.equal(result.escalatedTicketIds.includes('tkt_breached_1'), true);
  assert.equal(result.escalatedTicketIds.includes('tkt_ontrack_2'), false);
  assert.equal(breachedTicket.priority, 'urgent');
});

test('runSlaAutomation auto-closes solved tickets inactive for > 72 hours', () => {
  const now = Date.now();
  const fourDaysAgo = new Date(now - 4 * 24 * 60 * 60 * 1000).toISOString();
  const oneDayAgo = new Date(now - 1 * 24 * 60 * 60 * 1000).toISOString();

  const oldSolvedTicket: Ticket = {
    id: 'tkt_solved_old',
    ticketNumber: 103,
    prefix: 'IT',
    appId: 'app1',
    requesterId: 'req3',
    subject: 'Printer network',
    status: 'solved',
    priority: 'medium',
    category: 'teknis',
    messages: [],
    createdAt: fourDaysAgo,
    updatedAt: fourDaysAgo,
    solvedAt: fourDaysAgo,
  };

  const recentSolvedTicket: Ticket = {
    id: 'tkt_solved_recent',
    ticketNumber: 104,
    prefix: 'IT',
    appId: 'app1',
    requesterId: 'req4',
    subject: 'Monitor cable',
    status: 'solved',
    priority: 'medium',
    category: 'teknis',
    messages: [],
    createdAt: oneDayAgo,
    updatedAt: oneDayAgo,
    solvedAt: oneDayAgo,
  };

  const result = runSlaAutomation([oldSolvedTicket, recentSolvedTicket], now);
  assert.equal(result.autoClosedTicketIds.includes('tkt_solved_old'), true);
  assert.equal(result.autoClosedTicketIds.includes('tkt_solved_recent'), false);
  assert.equal(oldSolvedTicket.status, 'closed');
  assert.equal(recentSolvedTicket.status, 'solved');
});

test('runSlaAutomation respects autoEscalate/autoClose toggles and emits single audit log with day count', () => {
  clearAuditLogs();
  const now = Date.now();
  const tenHoursAgo = new Date(now - 10 * 3600_000).toISOString();
  const eightDaysAgo = new Date(now - 8 * 86_400_000).toISOString();

  const breached = {
    id: 'tkt_flag_1',
    ticketNumber: 'SNK-201',
    appId: 'snackloop',
    requesterId: 'req_f1',
    requesterName: 'Andi',
    requesterUid: 'andi',
    requesterRole: 'Kasir',
    subject: 'Printer hang',
    description: 'Tidak cetak',
    category: 'bug_error',
    status: 'open',
    priority: 'high',
    createdAt: tenHoursAgo,
    updatedAt: tenHoursAgo,
  } as Ticket;

  const solved = {
    id: 'tkt_flag_2',
    ticketNumber: 'SNK-202',
    appId: 'snackloop',
    requesterId: 'req_f2',
    requesterName: 'Budi',
    requesterUid: 'budi',
    requesterRole: 'Kasir',
    subject: 'Solved item',
    description: 'Sudah selesai',
    category: 'bug_error',
    status: 'solved',
    priority: 'medium',
    createdAt: eightDaysAgo,
    updatedAt: eightDaysAgo,
    solvedAt: eightDaysAgo,
  } as Ticket;

  const sevenDaysMs = 7 * 86_400_000;
  const res = runSlaAutomation([breached, solved], now, sevenDaysMs, {
    autoEscalate: false,
    autoClose: true,
  });

  assert.deepEqual(res.escalatedTicketIds, []);
  assert.equal(breached.priority, 'high');
  assert.deepEqual(res.autoClosedTicketIds, ['tkt_flag_2']);
  assert.equal(solved.status, 'closed');

  const logs = getAuditLogs();
  assert.equal(logs.length, 1);
  assert.equal(logs[0].action, 'auto_closed');
  assert.ok(logs[0].details.includes('7 hari'));
  clearAuditLogs();
});
