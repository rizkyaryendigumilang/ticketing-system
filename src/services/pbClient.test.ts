import test from 'node:test';
import assert from 'node:assert/strict';
import { ClientResponseError } from 'pocketbase';
import {
  flush,
  getConnection,
  getRequesterToken,
  pb,
  retryConnectionNow,
  setRequesterToken,
  verifyHandoffRemote,
} from './pbClient.ts';
import { getData, getOutbox, resetToSeed, setOutbox } from './storageService.ts';
import type { Ticket } from '../types/crm';

function makeStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(k: string) {
      return map.has(k) ? map.get(k)! : null;
    },
    key(i: number) {
      return Array.from(map.keys())[i] ?? null;
    },
    removeItem(k: string) {
      map.delete(k);
    },
    setItem(k: string, v: string) {
      map.set(k, String(v));
    },
  };
}

test('pbClient: setRequesterToken persists and clears token cleanly', () => {
  const origSession = (globalThis as Record<string, unknown>).sessionStorage;
  const mem = makeStorage();
  (globalThis as Record<string, unknown>).sessionStorage = mem;
  try {
    setRequesterToken('1700001000.abcdef1234');
    assert.equal(getRequesterToken(), '1700001000.abcdef1234');

    setRequesterToken(null);
    assert.equal(getRequesterToken(), null);
  } finally {
    setRequesterToken(null);
    (globalThis as Record<string, unknown>).sessionStorage = origSession;
  }
});

test('pbClient: verifyHandoffRemote, collision retry fallback, and outbox attachment preservation', async () => {
  const origLocal = (globalThis as Record<string, unknown>).localStorage;
  const origSession = (globalThis as Record<string, unknown>).sessionStorage;
  const origFetch = globalThis.fetch;
  const origCollection = pb.collection.bind(pb);
  const origUnsubscribe = pb.realtime.unsubscribe.bind(pb.realtime);

  (globalThis as Record<string, unknown>).localStorage = makeStorage();
  (globalThis as Record<string, unknown>).sessionStorage = makeStorage();
  pb.realtime.unsubscribe = async () => {};

  let ticketCreateCalls = 0;
  let lastCreatePayload: Record<string, unknown> | null = null;
  let lastCreateQuery: Record<string, unknown> | undefined;
  let simulateCollision = false;
  let simulateOfflineError = false;

  pb.collection = ((name: string) =>
    ({
      getList: async () => ({ page: 1, perPage: 1, totalItems: 0, totalPages: 1, items: [] }),
      getFullList: async () => [],
      subscribe: async () => async () => {},
      update: async () => ({ id: 'updated' }),
      delete: async () => true,
      create: async (body: Record<string, unknown>, opts?: { query?: Record<string, unknown> }) => {
        if (name === 'tickets') {
          ticketCreateCalls++;
          if (simulateOfflineError) {
            throw new ClientResponseError({ status: 0, message: 'Network down' });
          }
          if (simulateCollision && ticketCreateCalls === 1) {
            throw new ClientResponseError({
              status: 400,
              response: { data: { ticket_number: { code: 'validation_not_unique' } } },
            });
          }
          lastCreatePayload = body;
          lastCreateQuery = opts?.query;
        }
        return { id: String(body.id ?? 'newrec') };
      },
    }) as never) as typeof pb.collection;

  let verifyStatus = 200;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('/api/helpdesk/capabilities')) {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    if (url.includes('/api/helpdesk/handoff/verify')) {
      if (verifyStatus === 404) {
        return new Response('Not found', { status: 404 });
      }
      return new Response(
        JSON.stringify({ valid: true, requesterToken: '1700009999.signedtoken' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  try {
    // 1. Offline verifyHandoffRemote must return handled:false
    const offlineVerify = await verifyHandoffRemote(new URLSearchParams('app=snackloop&uid=u1&ts=1&sig=s'));
    assert.equal(offlineVerify.handled, false);

    // 2. Bring connection online via mocked probe
    await retryConnectionNow();
    assert.equal(getConnection(), 'online');

    // 3. Online verifyHandoffRemote returns requesterToken
    const onlineVerify = await verifyHandoffRemote(
      new URLSearchParams('app=snackloop&uid=u1&ts=1700009000&sig=abc'),
      'https://43.156.236.102/snackloop',
    );
    assert.deepEqual(onlineVerify, {
      handled: true,
      valid: true,
      reason: undefined,
      requesterToken: '1700009999.signedtoken',
    });

    verifyStatus = 404;
    const notFoundVerify = await verifyHandoffRemote(new URLSearchParams('app=snackloop&uid=u1'));
    assert.equal(notFoundVerify.handled, false);

    // 4. Ticket number collision fallback when guest getFullList returns []
    setRequesterToken('1700009999.signedtoken');
    const collidedTicket: Ticket = {
      id: 'tkt_collide_001',
      ticketNumber: 'SNK-001',
      appId: 'snackloop',
      requesterId: 'usr_snack_1',
      requesterUid: 'u1',
      requesterName: 'Rina',
      requesterRole: 'Staff',
      subject: 'Printer offline',
      description: 'Error',
      category: 'bug_error',
      priority: 'high',
      status: 'open',
      attachments: ['attachment:att_demo_1'],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    setOutbox([{ collection: 'tickets', item: collidedTicket, asAdmin: false }]);
    simulateCollision = true;
    await flush();

    assert.equal(ticketCreateCalls, 2);
    assert.notEqual(lastCreatePayload?.ticket_number, 'SNK-001');
    assert.match(String(lastCreatePayload?.ticket_number), /^SNK-/);
    assert.equal(lastCreateQuery?.rt, '1700009999.signedtoken');
    assert.equal(getOutbox().length, 0);
    const localAfterRetry = getData().tickets.find((t) => t.id === 'tkt_collide_001');
    assert.ok(localAfterRetry && localAfterRetry.ticketNumber !== 'SNK-001');

    // 5. Network failure preserves lightweight attachment token in outbox op.item
    simulateCollision = false;
    simulateOfflineError = true;
    setOutbox([{ collection: 'tickets', item: collidedTicket, asAdmin: false }]);
    await flush();
    const pending = getOutbox();
    assert.equal(pending.length, 1);
    assert.deepEqual((pending[0].item as Ticket).attachments, ['attachment:att_demo_1']);
  } finally {
    setOutbox([]);
    setRequesterToken(null);
    resetToSeed();
    pb.collection = origCollection;
    pb.realtime.unsubscribe = origUnsubscribe;
    globalThis.fetch = origFetch;
    (globalThis as Record<string, unknown>).localStorage = origLocal;
    (globalThis as Record<string, unknown>).sessionStorage = origSession;
  }
});
