import test from 'node:test';
import assert from 'node:assert/strict';
import { getAdminSession, getRequesterId, handoff, loginAdmin, logoutAdmin, logoutRequester } from './authHandoffService.ts';
import { getRequesterToken, pb, retryConnectionNow, setRequesterToken } from './pbClient.ts';
import { getData, resetToSeed, setOutbox } from './storageService.ts';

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

test('authHandoffService: handoff isolates tenants, persists token, triggers resync, and logout clears session', async () => {
  const origLocal = (globalThis as Record<string, unknown>).localStorage;
  const origSession = (globalThis as Record<string, unknown>).sessionStorage;
  const origFetch = globalThis.fetch;
  const origCollection = pb.collection.bind(pb);
  const origUnsubscribe = pb.realtime.unsubscribe.bind(pb.realtime);

  (globalThis as Record<string, unknown>).localStorage = makeStorage();
  (globalThis as Record<string, unknown>).sessionStorage = makeStorage();
  pb.realtime.unsubscribe = async () => {};
  resetToSeed();
  setOutbox([]);

  const ticketQueries: Array<Record<string, unknown> | undefined> = [];
  pb.collection = ((name: string) =>
    ({
      getList: async () => ({ page: 1, perPage: 1, totalItems: 0, totalPages: 1, items: [] }),
      getFullList: async (opts?: { query?: Record<string, unknown> }) => {
        if (name === 'tickets') ticketQueries.push(opts?.query);
        return [];
      },
      subscribe: async () => async () => {},
      create: async (body: Record<string, unknown>) => ({ id: String(body.id ?? 'rec1') }),
      update: async () => ({ id: 'rec1' }),
    }) as never) as typeof pb.collection;

  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ ok: true }), { status: 200 })) as typeof fetch;

  try {
    await retryConnectionNow();

    // 1. Provision SnackLoop requester with signed token
    const snackUser = await handoff(
      { app: 'snackloop', uid: 'kasir1', name: 'Rina Kasir', role: 'Kasir' },
      '1700009999.snack_hmac',
    );
    assert.equal(snackUser.compositeKey, 'snackloop:kasir1');
    assert.equal(getRequesterId(), snackUser.id);
    assert.equal(getRequesterToken(), '1700009999.snack_hmac');
    assert.ok(
      ticketQueries.some(
        (q) => q?.app_id === 'snackloop' && q?.requester_uid === 'kasir1' && q?.rt === '1700009999.snack_hmac',
      ),
      'handoff must immediately pull scoped tickets using requesterToken',
    );

    // 2. Identical uid on Wedding creates distinct multi-tenant identity
    const weddingUser = await handoff(
      { app: 'wedding', uid: 'kasir1', name: 'Budi Admin', role: 'Admin' },
      '1700009999.wedding_hmac',
    );
    assert.equal(weddingUser.compositeKey, 'wedding:kasir1');
    assert.notEqual(weddingUser.id, snackUser.id);

    // 3. Repeating handoff patches existing user in place without duplicating
    const updatedWeddingUser = await handoff(
      { app: 'wedding', uid: 'kasir1', name: 'Budi Revised', role: 'Owner' },
      '1700009999.wedding_hmac2',
    );
    assert.equal(updatedWeddingUser.id, weddingUser.id);
    const weddingUsers = getData().users.filter((u) => u.compositeKey === 'wedding:kasir1');
    assert.equal(weddingUsers.length, 1);

    // 4. logoutRequester clears both requester-id and requesterToken
    logoutRequester();
    assert.equal(getRequesterId(), null);
    assert.equal(getRequesterToken(), null);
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

test('authHandoffService: loginAdmin falls back to PocketBase agents collection and rejects suspended agents', async () => {
  const origLocal = (globalThis as Record<string, unknown>).localStorage;
  const origSession = (globalThis as Record<string, unknown>).sessionStorage;
  const origFetch = globalThis.fetch;
  const origCollection = pb.collection.bind(pb);
  const origUnsubscribe = pb.realtime.unsubscribe.bind(pb.realtime);

  (globalThis as Record<string, unknown>).localStorage = makeStorage();
  (globalThis as Record<string, unknown>).sessionStorage = makeStorage();
  pb.realtime.unsubscribe = async () => {};

  let agentStatus: 'active' | 'suspended' = 'active';
  pb.collection = ((name: string) =>
    ({
      getList: async () => ({ page: 1, perPage: 1, totalItems: 0, totalPages: 1, items: [] }),
      getFullList: async () => [],
      subscribe: async () => async () => {},
      authWithPassword: async (email: string) => {
        if (name === '_superusers') {
          throw new Error('Not a root superuser');
        }
        return {
          token: 'agent-jwt',
          record: {
            id: 'ag_pos_01',
            collectionName: 'agents',
            name: 'Ahmad Support',
            email,
            role: 'agent',
            assigned_apps: ['snackloop'],
            status: agentStatus,
          },
        };
      },
    }) as never) as typeof pb.collection;
  globalThis.fetch = (async () => new Response('{}', { status: 200 })) as typeof fetch;

  try {
    await retryConnectionNow();
    const session = await loginAdmin('ahmad@crm.local', 'Password123');
    assert.equal(session.authCollection, 'agents');
    assert.equal(session.role, 'agent');
    assert.equal(session.id, 'ag_pos_01');
    assert.equal(getAdminSession()?.name, 'Ahmad Support');

    agentStatus = 'suspended';
    await assert.rejects(() => loginAdmin('ahmad@crm.local', 'Password123'), /suspended/);
  } finally {
    logoutAdmin();
    await new Promise((r) => setTimeout(r, 10));
    pb.collection = origCollection;
    pb.realtime.unsubscribe = origUnsubscribe;
    globalThis.fetch = origFetch;
    (globalThis as Record<string, unknown>).localStorage = origLocal;
    (globalThis as Record<string, unknown>).sessionStorage = origSession;
  }
});
