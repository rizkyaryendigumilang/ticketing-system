import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyRemotePresence,
  getTicketViewers,
  leavePresence,
  pingPresence,
  registerPresenceTransport,
  removeRemotePresence,
  upsertRemotePresence,
} from './presenceService.ts';

test('presenceService tracks cross-device remote viewers alongside local heartbeat', () => {
  const sent: Array<{ type: string; actorId: string }> = [];
  registerPresenceTransport({
    upsert: (e) => sent.push({ type: 'upsert', actorId: e.actorId }),
    remove: (_tid, actorId) => sent.push({ type: 'remove', actorId }),
  });

  const ticketId = 'tkt_presence_01';
  pingPresence(ticketId, { id: 'me_admin', name: 'Superadmin' }, false);
  assert.ok(sent.some((s) => s.type === 'upsert' && s.actorId === 'me_admin'));

  // Other agent on another device enters via PocketBase realtime
  upsertRemotePresence({
    ticketId,
    actorId: 'remote_agent_2',
    actorName: 'Dewi Supervisor',
    isTyping: true,
    lastPing: Date.now(),
  });

  const viewers = getTicketViewers(ticketId, 'me_admin');
  assert.equal(viewers.length, 1);
  assert.equal(viewers[0].actorName, 'Dewi Supervisor');
  assert.equal(viewers[0].isTyping, true);

  // Remote agent leaves
  removeRemotePresence(ticketId, 'remote_agent_2');
  assert.equal(getTicketViewers(ticketId, 'me_admin').length, 0);

  // Stale remote records (>15s) are excluded
  applyRemotePresence([
    {
      ticketId,
      actorId: 'stale_agent',
      actorName: 'Old Session',
      isTyping: false,
      lastPing: Date.now() - 30_000,
    },
  ]);
  assert.equal(getTicketViewers(ticketId, 'me_admin').length, 0);

  leavePresence(ticketId, 'me_admin');
  assert.ok(sent.some((s) => s.type === 'remove' && s.actorId === 'me_admin'));
  registerPresenceTransport({});
});
