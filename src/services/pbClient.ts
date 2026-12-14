// PocketBase adapter with offline fallback.
// Writes land in the local store + outbox first; when PocketBase answers, the outbox is sent,
// fresh data is pulled, and realtime events keep the store current.
import PocketBase, { ClientResponseError, type RecordModel } from 'pocketbase';
import {
  fromPbRecord,
  pbRecordId,
  toPbRecord,
  type AdminMetaCollectionName,
  type CollectionName,
} from '../config/pbSchema.ts';
import { nextTicketNumber } from './crmLogic.ts';
import { loadAttachment, deleteAttachment } from './attachmentStore.ts';
import {
  applyRemoteCannedList,
  applyRemotePublicConfig,
  applyRemoteSettings,
  enqueue,
  getData,
  getOutbox,
  registerFlushHandler,
  removeLocal,
  replaceAll,
  setOutbox,
  upsertLocal,
  type Collection,
  type CoreCollection,
  type OutboxOp,
  type PublicConfig,
  type SystemSettings,
} from './storageService.ts';
import { applyRemoteApiKeys, type ApiKeyRecord } from './apiKeyService.ts';
import { applyRemoteAuditLogs, type AuditLogEntry } from './auditLogService.ts';
import { applyRemoteNotifications } from './notificationService.ts';
import { applyRemoteTeamMembers } from './teamService.ts';
import { applyRemoteKbArticles } from './kbService.ts';
import {
  applyRemotePresence,
  upsertRemotePresence,
  removeRemotePresence,
  registerPresenceTransport,
} from './presenceService.ts';
import { mergeIncremental } from './storageService.ts';
import type { AppSource, CannedResponse, CrmUser, KbArticle, Ticket, TicketMessage, TicketPresenceRecord } from '../types/crm';
import type { AppNotification } from '../types/notification';
import type { TeamMember } from '../types/team';

function resolvePbUrl(): string {
  const raw = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_PB_URL)?.trim();
  if (raw) {
    if (raw.startsWith('/') && typeof window !== 'undefined') {
      return `${window.location.origin}${raw}`;
    }
    return raw;
  }
  if (
    typeof window !== 'undefined' &&
    window.location.hostname !== 'localhost' &&
    window.location.hostname !== '127.0.0.1'
  ) {
    return `${window.location.origin}/helpdesk-pb`;
  }
  return 'http://127.0.0.1:8090';
}

export const PB_URL = resolvePbUrl();
export const pb = new PocketBase(PB_URL);
pb.autoCancellation(false);

export type Connection = 'checking' | 'online' | 'reconnecting' | 'offline';
let connection: Connection = 'checking';
let reconnectAttempt = 0;
let lastSyncAt: number | null = null;
const connectionListeners = new Set<() => void>();

export type SyncErrorHandler = (message: string, op: OutboxOp) => void;
const syncErrorListeners = new Set<SyncErrorHandler>();

export function onSyncError(fn: SyncErrorHandler) {
  syncErrorListeners.add(fn);
  return () => {
    syncErrorListeners.delete(fn);
  };
}

export const getConnection = () => connection;
export const getDetailedConnection = () => ({
  status: connection,
  attempt: reconnectAttempt,
  lastSyncAt,
});

export function subscribeConnection(fn: () => void) {
  connectionListeners.add(fn);
  return () => {
    connectionListeners.delete(fn);
  };
}

function setConnection(next: Connection) {
  if (next === connection) return;
  connection = next;
  connectionListeners.forEach((fn) => fn());
}

export const isSuperuser = () =>
  pb.authStore.isValid && (pb.authStore.isSuperuser || pb.authStore.record?.collectionName === 'agents');

export const isRootAdmin = () =>
  pb.authStore.isValid &&
  (pb.authStore.isSuperuser ||
    (pb.authStore.record?.collectionName === 'agents' && pb.authStore.record?.role === 'superadmin'));

let lastDeltaPullIso: string | null = null;

let superuserFileToken: string | null = null;
let serverHooksActive: boolean | null = null;
const REQUESTER_TOKEN_KEY = 'vps-crm:requester-token';
let requesterTokenCache: string | null = (() => {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(REQUESTER_TOKEN_KEY) : null;
  } catch {
    return null;
  }
})();

export function setRequesterToken(token: string | null) {
  requesterTokenCache = token;
  try {
    if (typeof sessionStorage !== 'undefined') {
      if (token) sessionStorage.setItem(REQUESTER_TOKEN_KEY, token);
      else sessionStorage.removeItem(REQUESTER_TOKEN_KEY);
    }
  } catch {
    // Ignore storage restriction
  }
}

export const getRequesterToken = () => requesterTokenCache;
export const hasServerHooks = () => serverHooksActive === true;

async function detectServerHooks(): Promise<boolean> {
  if (serverHooksActive !== null) return serverHooksActive;
  try {
    const res = await fetch(`${PB_URL.replace(/\/$/, '')}/api/helpdesk/capabilities`, {
      signal: AbortSignal.timeout(2000),
    });
    serverHooksActive = res.ok;
  } catch {
    serverHooksActive = false;
  }
  return serverHooksActive;
}

function readRequesterId(): string | null {
  try {
    return typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function'
      ? localStorage.getItem('vps-crm:requester-id')
      : null;
  } catch {
    return null;
  }
}

function withToken(query: Record<string, string>): Record<string, string> {
  return requesterTokenCache ? { ...query, rt: requesterTokenCache } : query;
}

function fileQueryFor(
  collection: CollectionName,
  rec: Record<string, unknown>,
  tenantQuery?: Record<string, string>,
): Record<string, string> | undefined {
  if (isSuperuser()) {
    return superuserFileToken ? { token: superuserFileToken } : undefined;
  }
  if (rec.app_id && rec.requester_uid) {
    return withToken({ app_id: String(rec.app_id), requester_uid: String(rec.requester_uid) });
  }
  if (tenantQuery) return withToken(tenantQuery);
  const state = getData();
  if (collection === 'ticket_messages' && rec.ticket_id) {
    const ticket = state.tickets.find((t) => t.id === String(rec.ticket_id));
    if (ticket) return withToken({ app_id: ticket.appId, requester_uid: ticket.requesterUid });
  }
  const reqId = readRequesterId();
  const me = reqId ? state.users.find((u) => u.id === reqId) : undefined;
  return me ? withToken({ app_id: me.appId, requester_uid: me.externalUid }) : undefined;
}

const fromPb = <T>(collection: CollectionName, rec: RecordModel, tenantQuery?: Record<string, string>) =>
  fromPbRecord(collection, rec, (r, name) =>
    pb.files.getURL(r as RecordModel, name, fileQueryFor(collection, r, tenantQuery)),
  ) as T;

const statusOf = (e: unknown) => (e instanceof ClientResponseError ? e.status : 0);

/** Write locally, queue for PocketBase, try to send right away. */
export function saveRecord(collection: CoreCollection, item: OutboxOp['item'], patch?: Record<string, unknown>, asAdmin = false) {
  upsertLocal(collection, item as unknown as CrmUser | Ticket | TicketMessage);
  enqueue({ collection, item, patch, asAdmin });
  void flush();
}

function isCoreCollection(c: Collection): c is CoreCollection {
  return c === 'crm_users' || c === 'tickets' || c === 'ticket_messages';
}

function requesterQueryFor(op: OutboxOp): Record<string, string> | undefined {
  if (isSuperuser()) return undefined;
  const rec = op.item as unknown as Record<string, unknown>;
  if (op.collection === 'crm_users') {
    const appSlug = String(rec.appId ?? '');
    const externalUid = String(rec.externalUid ?? '');
    return appSlug && externalUid ? withToken({ app_slug: appSlug, external_uid: externalUid }) : undefined;
  }
  if (op.collection === 'tickets') {
    const appId = String(rec.appId ?? '');
    const requesterUid = String(rec.requesterUid ?? '');
    return appId && requesterUid ? withToken({ app_id: appId, requester_uid: requesterUid }) : undefined;
  }
  if (op.collection === 'ticket_messages') {
    const state = getData();
    const ticket = state.tickets.find((t) => t.id === rec.ticketId);
    if (ticket) {
      return withToken({ app_id: ticket.appId, requester_uid: ticket.requesterUid });
    }
    const requesterId = readRequesterId();
    const me = requesterId ? state.users.find((u) => u.id === requesterId) : undefined;
    return me ? withToken({ app_id: me.appId, requester_uid: me.externalUid }) : undefined;
  }
  return undefined;
}

async function resolveAttachmentPayload(item: OutboxOp['item']): Promise<{ payloadItem: OutboxOp['item']; resolvedIds: string[] }> {
  const src = item as { attachments?: string[] };
  if (!Array.isArray(src.attachments) || !src.attachments.some((a) => typeof a === 'string' && a.startsWith('attachment:'))) {
    return { payloadItem: item, resolvedIds: [] };
  }
  const resolvedIds: string[] = [];
  const nextAttachments = await Promise.all(
    src.attachments.map(async (att) => {
      if (typeof att === 'string' && att.startsWith('attachment:')) {
        const id = att.slice('attachment:'.length);
        const resolved = await loadAttachment(id);
        if (resolved) {
          resolvedIds.push(id);
          return resolved;
        }
      }
      return att;
    }),
  );
  return { payloadItem: { ...item, attachments: nextAttachments } as OutboxOp['item'], resolvedIds };
}

async function send(op: OutboxOp) {
  const col = pb.collection(op.collection);
  const pbId = pbRecordId(op.collection, op.item.id);
  const query = requesterQueryFor(op);
  const opts = query ? { query } : undefined;

  // Hydrate any attachment tokens into a cloned payload so op.item keeps lightweight tokens if network fails
  const { payloadItem, resolvedIds } = await resolveAttachmentPayload(op.item);
  const cleanupAttachments = () => resolvedIds.forEach((id) => void deleteAttachment(id));

  if (op.action === 'delete') {
    try {
      await col.delete(pbId, opts);
    } catch (e) {
      if (statusOf(e) !== 404) throw e;
    }
    return;
  }

  if (op.patch) {
    await col.update(pbId, toPbRecord(op.collection, op.patch), opts);
    cleanupAttachments();
    return;
  }
  try {
    await col.create(toPbRecord(op.collection, payloadItem as never), opts);
    cleanupAttachments();
  } catch (e) {
    if (statusOf(e) !== 400) throw e;
    const fields = (e as ClientResponseError).response?.data ?? {};
    if (fields.id || fields.client_id) {
      // Same id already exists: retry as an update for idempotent records.
      if (op.collection === 'crm_users') {
        const { name, appRole, lastSeenUrl, lastActiveAt } = payloadItem as unknown as CrmUser;
        await col.update(pbId, toPbRecord('crm_users', { name, appRole, lastSeenUrl, lastActiveAt }), opts);
      } else if (!isCoreCollection(op.collection)) {
        await col.update(pbId, toPbRecord(op.collection, payloadItem as never), opts);
      }
      cleanupAttachments();
      return;
    }
    if (op.collection === 'tickets' && fields.ticket_number) {
      // Someone else took this number meanwhile: pick next free number or unique guest suffix and retry.
      const ticket = payloadItem as unknown as Ticket;
      const prefix = ticket.ticketNumber.split('-')[0];
      const taken = await col
        .getFullList({
          fields: 'ticket_number',
          filter: pb.filter('ticket_number ~ {:p}', { p: `${prefix}-` }),
          ...(opts ?? {}),
        })
        .catch(() => []);
      let candidate = nextTicketNumber(prefix, taken.map((r) => r.ticket_number as string));
      if (candidate === ticket.ticketNumber) {
        const suffix = Math.random().toString(36).slice(2, 5).toUpperCase();
        candidate = `${prefix}-${Date.now().toString(36).slice(-3).toUpperCase()}${suffix}`;
      }
      const fixed = { ...ticket, ticketNumber: candidate };
      upsertLocal('tickets', { ...(op.item as Ticket), ticketNumber: candidate });
      await col.create(toPbRecord('tickets', fixed as never), opts);
      cleanupAttachments();
      return;
    }
    throw e;
  }
}

let flushing: Promise<void> | null = null;

export function flush(): Promise<void> {
  if (connection !== 'online') return Promise.resolve();
  flushing ??= runFlush().finally(() => {
    flushing = null;
  });
  return flushing;
}
registerFlushHandler(() => {
  void flush();
});

async function runFlush() {
  const ops = getOutbox();
  const kept: OutboxOp[] = [];
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (op.asAdmin && !isSuperuser()) {
      kept.push(op); // waits until the Superadmin signs in to PocketBase
      continue;
    }
    try {
      await send(op);
    } catch (e) {
      if (statusOf(e) === 0) {
        // Network gone: keep this op and everything after it (including ops queued during the flush).
        setOutbox([...kept, ...getOutbox().slice(i)]);
        setConnection('offline');
        return;
      }
      console.warn('PocketBase menolak perubahan ini, dilewati:', op, e);
      // Revert newly created phantom item from local store to prevent ghost records
      if (!op.patch && op.action !== 'delete' && isCoreCollection(op.collection)) {
        removeLocal(op.collection, op.item.id);
      }
      const rawMsg =
        e instanceof ClientResponseError
          ? e.message || 'Perubahan ditolak server'
          : e instanceof Error
            ? e.message
            : 'Perubahan ditolak oleh server.';
      const errMsg = `Sinkronisasi gagal (${op.collection}): ${rawMsg}`;
      syncErrorListeners.forEach((fn) => fn(errMsg, op));
    }
  }
  setOutbox([...kept, ...getOutbox().slice(ops.length)]);
}

async function fetchCollectionPaged(
  col: CollectionName,
  sort: string,
  perPage = 200,
  maxPages = 25,
): Promise<RecordModel[]> {
  const rows: RecordModel[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const res = await pb.collection(col).getList(page, perPage, { sort });
    const items = Array.isArray(res?.items) ? res.items : [];
    rows.push(...items);
    if (!res?.totalPages || page >= res.totalPages || items.length < perPage) break;
  }
  return rows;
}

function toPbDateTime(iso: string): string {
  return iso.replace('T', ' ');
}

export async function provisionAgentAccount(input: {
  name: string;
  email: string;
  role: 'superadmin' | 'supervisor' | 'agent';
  assignedApps: string[];
  password: string;
}): Promise<{ id: string } | null> {
  if (connection !== 'online' || !isRootAdmin()) return null;
  const created = await pb.collection('agents').create({
    name: input.name.trim(),
    email: input.email.trim().toLowerCase(),
    password: input.password,
    passwordConfirm: input.password,
    role: input.role,
    assigned_apps: input.assignedApps.length ? input.assignedApps : ['all'],
    status: 'active',
    last_active_at: new Date().toISOString(),
  });
  return { id: created.id };
}

export async function syncAgentAccountByEmail(
  email: string,
  patch: { role?: string; status?: 'active' | 'suspended'; assignedApps?: string[] },
): Promise<void> {
  if (connection !== 'online' || !isRootAdmin()) return;
  try {
    const rec = await pb.collection('agents').getFirstListItem(pb.filter('email = {:e}', { e: email.toLowerCase() }));
    await pb.collection('agents').update(rec.id, {
      ...(patch.role !== undefined ? { role: patch.role } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.assignedApps !== undefined ? { assigned_apps: patch.assignedApps } : {}),
    });
  } catch {
    // Directory entry without separate agent login record
  }
}

export async function removeAgentAccountByEmail(email: string): Promise<void> {
  if (connection !== 'online' || !isRootAdmin()) return;
  try {
    const rec = await pb.collection('agents').getFirstListItem(pb.filter('email = {:e}', { e: email.toLowerCase() }));
    await pb.collection('agents').delete(rec.id);
  } catch {
    // Ignore when no auth record exists
  }
}

registerPresenceTransport({
  upsert: (entry) => {
    if (connection !== 'online' || !isSuperuser()) return;
    const id = `${entry.ticketId}:${entry.actorId}`;
    const pbId = pbRecordId('ticket_presence', id);
    const payload = toPbRecord('ticket_presence', {
      id,
      ticketId: entry.ticketId,
      actorId: entry.actorId,
      actorName: entry.actorName,
      isTyping: entry.isTyping,
      lastPingAt: new Date(entry.lastPing).toISOString(),
    });
    void pb
      .collection('ticket_presence')
      .update(pbId, payload)
      .catch(() => pb.collection('ticket_presence').create(payload).catch(() => {}));
  },
  remove: (ticketId, actorId) => {
    if (connection !== 'online' || !isSuperuser()) return;
    const pbId = pbRecordId('ticket_presence', `${ticketId}:${actorId}`);
    void pb.collection('ticket_presence').delete(pbId).catch(() => {});
  },
});

async function safeGetAll(col: AdminMetaCollectionName, options: Record<string, unknown>): Promise<RecordModel[] | null> {
  try {
    return await pb.collection(col).getFullList(options);
  } catch {
    return null;
  }
}

async function pull() {
  if (isSuperuser()) {
    superuserFileToken = await pb.files.getToken().catch(() => null);
    const syncStartedIso = new Date(Date.now() - 5000).toISOString();
    const isDelta = Boolean(lastDeltaPullIso);

    if (isDelta && lastDeltaPullIso) {
      const since = toPbDateTime(lastDeltaPullIso);
      const [apps, users, tickets, messages, pbLogs] = await Promise.all([
        pb.collection('apps').getFullList({ batch: 200 }),
        pb.collection('crm_users').getFullList({ batch: 200, filter: pb.filter('updated >= {:s}', { s: since }) }),
        pb.collection('tickets').getFullList({ batch: 200, filter: pb.filter('updated >= {:s}', { s: since }) }),
        pb.collection('ticket_messages').getFullList({ batch: 500, filter: pb.filter('updated >= {:s}', { s: since }) }),
        safeGetAll('audit_logs', { batch: 200, filter: pb.filter('updated >= {:s}', { s: since }) }),
      ]);
      mergeIncremental({
        apps: apps.map((r) => fromPb<AppSource>('apps', r)),
        users: users.map((r) => fromPb<CrmUser>('crm_users', r)),
        tickets: tickets.map((r) => fromPb<Ticket>('tickets', r)),
        messages: messages.map((r) => fromPb<TicketMessage>('ticket_messages', r)),
      });
      if (pbLogs && pbLogs.length > 0) {
        applyRemoteAuditLogs(pbLogs.map((r) => fromPb<AuditLogEntry>('audit_logs', r)));
      }
      lastDeltaPullIso = syncStartedIso;
      return;
    }

    const [apps, users, tickets, messages, pbSettings, pbPublicConfig, pbCanned, pbTeam, pbKeys, pbLogs, pbNotifs, pbKb, pbPresence] = await Promise.all([
      pb.collection('apps').getFullList({ batch: 200 }),
      fetchCollectionPaged('crm_users', '-created_at', 200, 20),
      fetchCollectionPaged('tickets', '-created_at', 200, 25),
      fetchCollectionPaged('ticket_messages', 'created_at', 250, 25),
      isRootAdmin() ? safeGetAll('system_settings', { batch: 10 }) : Promise.resolve(null),
      safeGetAll('public_config', { batch: 5 }),
      safeGetAll('canned_responses', { batch: 200 }),
      safeGetAll('team_members', { batch: 200 }),
      isRootAdmin() ? safeGetAll('api_keys', { batch: 200, sort: '-created_at' }) : Promise.resolve(null),
      safeGetAll('audit_logs', { batch: 500, sort: '-timestamp' }),
      safeGetAll('notifications', { batch: 100, sort: '-created_at' }),
      safeGetAll('kb_articles', { batch: 200 }),
      safeGetAll('ticket_presence', { batch: 100 }),
      detectServerHooks(),
    ]);
    replaceAll({
      apps: apps.map((r) => fromPb<AppSource>('apps', r)),
      users: users.map((r) => fromPb<CrmUser>('crm_users', r)),
      tickets: tickets.map((r) => fromPb<Ticket>('tickets', r)),
      messages: messages.map((r) => fromPb<TicketMessage>('ticket_messages', r)),
    });
    if (pbPublicConfig && pbPublicConfig.length > 0) {
      applyRemotePublicConfig(fromPb<Partial<PublicConfig>>('public_config', pbPublicConfig[0]));
    }
    if (pbSettings && pbSettings.length > 0) {
      applyRemoteSettings(fromPb<Partial<SystemSettings>>('system_settings', pbSettings[0]));
    }
    if (pbCanned && pbCanned.length > 0) {
      applyRemoteCannedList(pbCanned.map((r) => fromPb<CannedResponse>('canned_responses', r)));
    }
    if (pbTeam && pbTeam.length > 0) {
      applyRemoteTeamMembers(pbTeam.map((r) => fromPb<TeamMember>('team_members', r)));
    }
    if (pbKeys) {
      applyRemoteApiKeys(pbKeys.map((r) => fromPb<ApiKeyRecord>('api_keys', r)));
    }
    if (pbLogs) {
      applyRemoteAuditLogs(pbLogs.map((r) => fromPb<AuditLogEntry>('audit_logs', r)));
    }
    if (pbNotifs) {
      applyRemoteNotifications(pbNotifs.map((r) => fromPb<AppNotification>('notifications', r)));
    }
    if (pbKb && pbKb.length > 0) {
      applyRemoteKbArticles(pbKb.map((r) => fromPb<KbArticle>('kb_articles', r)));
    }
    if (pbPresence) {
      applyRemotePresence(
        pbPresence.map((r) => {
          const item = fromPb<TicketPresenceRecord>('ticket_presence', r);
          return {
            ticketId: item.ticketId,
            actorId: item.actorId,
            actorName: item.actorName,
            isTyping: Boolean(item.isTyping),
            lastPing: Date.parse(item.lastPingAt) || Date.now(),
          };
        }),
      );
    }
    lastDeltaPullIso = syncStartedIso;
    return;
  }

  lastDeltaPullIso = null;
  superuserFileToken = null;
  // Non-superuser (requester / visitor): scoped pull to prevent tenant data leakage
  try {
    const [apps, pbPublicConfig, pbKb] = await Promise.all([
      pb.collection('apps').getFullList({ batch: 200 }),
      safeGetAll('public_config', { batch: 5 }),
      safeGetAll('kb_articles', { batch: 200 }),
      detectServerHooks(),
    ]);
    if (pbKb && pbKb.length > 0) {
      applyRemoteKbArticles(pbKb.map((r) => fromPb<KbArticle>('kb_articles', r)));
    }
    if (pbPublicConfig && pbPublicConfig.length > 0) {
      applyRemotePublicConfig(fromPb<Partial<PublicConfig>>('public_config', pbPublicConfig[0]));
    }
    const requesterId = readRequesterId();
    let scopedTickets: Ticket[] = [];
    let scopedMessages: TicketMessage[] = [];

    let activeUser: CrmUser | undefined;
    if (requesterId) {
      const me = getData().users.find((u: CrmUser) => u.id === requesterId);
      if (me) {
        activeUser = me;
        const tenantQuery = withToken({ app_id: me.appId, requester_uid: me.externalUid });
        const pbTickets = await pb.collection('tickets').getFullList({
          batch: 200,
          filter: pb.filter('app_id = {:appId} && requester_uid = {:uid}', {
            appId: me.appId,
            uid: me.externalUid,
          }),
          query: tenantQuery,
          sort: '-created_at',
        });
        scopedTickets = pbTickets.map((r) => fromPb<Ticket>('tickets', r, tenantQuery));

        if (scopedTickets.length > 0) {
          const ticketIds = scopedTickets.map((t) => t.id);
          const chunkSize = 25;
          const msgPromises: Promise<RecordModel[]>[] = [];
          for (let i = 0; i < ticketIds.length; i += chunkSize) {
            const chunk = ticketIds.slice(i, i + chunkSize);
            const params = Object.fromEntries(chunk.map((id, idx) => [`id${idx}`, id]));
            const filterExpr = chunk.map((_, idx) => `ticket_id = {:id${idx}}`).join(' || ');
            msgPromises.push(
              pb.collection('ticket_messages').getFullList({
                batch: 500,
                filter: pb.filter(filterExpr, params),
                query: tenantQuery,
                sort: 'created_at',
              }),
            );
          }
          const allMsgRecords = (await Promise.all(msgPromises)).flat();
          scopedMessages = allMsgRecords.map((r) => fromPb<TicketMessage>('ticket_messages', r, tenantQuery));
        }
      }
    }

    replaceAll({
      apps: apps.map((r) => fromPb<AppSource>('apps', r)),
      users: activeUser ? [activeUser] : [],
      tickets: scopedTickets,
      messages: scopedMessages,
    });
  } catch (err) {
    console.warn('Scoped sync bypassed:', err);
  }
}

/** Pulls public portal flags (maintenance banner, handoff security) and checks server hook capabilities. */
export async function pullPublicConfig(): Promise<void> {
  if (connection !== 'online') return;
  const [rows] = await Promise.all([safeGetAll('public_config', { batch: 5 }), detectServerHooks()]);
  if (rows && rows.length > 0) {
    applyRemotePublicConfig(fromPb<Partial<PublicConfig>>('public_config', rows[0]));
  }
}

/** Verifies handoff HMAC signature server-side via pb_hooks when available. */
export async function verifyHandoffRemote(
  params: URLSearchParams,
  originUrl?: string,
): Promise<{ handled: boolean; valid?: boolean; reason?: string; requesterToken?: string }> {
  if (connection !== 'online') return { handled: false };
  try {
    const res = await fetch(`${PB_URL.replace(/\/$/, '')}/api/helpdesk/handoff/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        app: params.get('app')?.trim() || '',
        uid: params.get('uid')?.trim() || '',
        ts: params.get('ts')?.trim() || '',
        sig: params.get('sig')?.trim() || '',
        fromUrl: originUrl || '',
      }),
      signal: AbortSignal.timeout(4000),
    });
    if (res.status === 404 || res.status === 405) return { handled: false };
    const data = (await res.json().catch(() => ({}))) as {
      valid?: boolean;
      reason?: string;
      requesterToken?: string;
    };
    return {
      handled: true,
      valid: Boolean(data.valid),
      reason: data.reason,
      requesterToken: data.requesterToken,
    };
  } catch {
    return { handled: false };
  }
}

/** Tests an outbound webhook URL via pb_hooks proxy (falls back to direct browser fetch). */
export async function testWebhookRemote(targetUrl: string): Promise<{ ok: boolean; status?: number; message?: string }> {
  const payload = {
    event: 'webhook.test',
    source: 'vps-helpdesk-crm',
    timestamp: new Date().toISOString(),
  };
  if (connection === 'online' && isSuperuser()) {
    try {
      const res = await fetch(`${PB_URL.replace(/\/$/, '')}/api/helpdesk/integrations/webhook-test`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: pb.authStore.token,
        },
        body: JSON.stringify({ url: targetUrl }),
        signal: AbortSignal.timeout(6000),
      });
      if (res.status !== 404 && res.status !== 405) {
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; status?: number; error?: string };
        return { ok: res.ok && Boolean(data.ok), status: data.status ?? res.status, message: data.error };
      }
    } catch {
      // Fallback to direct browser fetch if server hook is not installed
    }
  }
  const direct = await fetch(targetUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(6000),
  });
  return { ok: direct.ok, status: direct.status };
}

const REALTIME: CoreCollection[] = ['crm_users', 'tickets', 'ticket_messages'];

async function subscribeRealtime() {
  await pb.realtime.unsubscribe();
  try {
    await pb.collection('public_config').subscribe('*', (e) => {
      if (e.action !== 'delete') {
        applyRemotePublicConfig(fromPb<Partial<PublicConfig>>('public_config', e.record));
      }
    });
  } catch {
    // Optional realtime for public_config
  }

  if (isSuperuser()) {
    await Promise.all([
      ...REALTIME.map((c) =>
        pb.collection(c).subscribe('*', (e) => {
          if (e.action === 'delete') removeLocal(c, e.record.id);
          else upsertLocal(c, fromPb(c, e.record), true);
        }),
      ),
      pb.collection('ticket_presence').subscribe('*', (e) => {
        const rec = fromPb<TicketPresenceRecord>('ticket_presence', e.record);
        if (e.action === 'delete') {
          removeRemotePresence(rec.ticketId, rec.actorId);
        } else {
          upsertRemotePresence({
            ticketId: rec.ticketId,
            actorId: rec.actorId,
            actorName: rec.actorName,
            isTyping: Boolean(rec.isTyping),
            lastPing: Date.parse(rec.lastPingAt) || Date.now(),
          });
        }
      }).catch(() => {}),
    ]);
  } else {
    const requesterId = readRequesterId();
    const me = requesterId ? getData().users.find((u) => u.id === requesterId) : undefined;
    if (!me) return;
    const tenantQuery = withToken({ app_id: me.appId, requester_uid: me.externalUid });
    try {
      await Promise.all([
        pb.collection('tickets').subscribe(
          '*',
          (e) => {
            if (e.action === 'delete') removeLocal('tickets', e.record.id);
            else {
              const tkt = fromPb<Ticket>('tickets', e.record, tenantQuery);
              if (tkt.appId === me.appId && tkt.requesterUid === me.externalUid) {
                upsertLocal('tickets', tkt, true);
              }
            }
          },
          { query: tenantQuery },
        ),
        pb.collection('ticket_messages').subscribe(
          '*',
          (e) => {
            if (e.action === 'delete') removeLocal('ticket_messages', e.record.id);
            else {
              const msg = fromPb<TicketMessage>('ticket_messages', e.record, tenantQuery);
              if (!msg.isInternalNote && getData().tickets.some((t) => t.id === msg.ticketId)) {
                upsertLocal('ticket_messages', msg, true);
              }
            }
          },
          { query: tenantQuery },
        ),
      ]);
    } catch {
      // Optional realtime for portal guests
    }
  }
}

async function probe() {
  try {
    await pb.collection('apps').getList(1, 1, { skipTotal: true, signal: AbortSignal.timeout(2500) });
    return true;
  } catch {
    return false;
  }
}

/** Send queued changes, reload everything, (re)subscribe. Run on reconnect, after login/logout, and on handoff. */
export async function resync() {
  try {
    await flush();
    await pull();
    await subscribeRealtime();
  } catch (e) {
    console.warn('Sinkronisasi PocketBase gagal:', e);
  }
}

async function check() {
  const online = await probe();
  if (online) {
    const wasOffline = connection !== 'online';
    reconnectAttempt = 0;
    lastSyncAt = Date.now();
    setConnection('online');
    if (wasOffline) {
      await resync();
    }
  } else {
    reconnectAttempt++;
    pb.realtime.unsubscribe().catch(() => {});
    if (reconnectAttempt <= 3) {
      setConnection('reconnecting');
    } else {
      setConnection('offline');
    }
  }
}

export async function retryConnectionNow(): Promise<void> {
  setConnection('checking');
  await check();
}

let ready: Promise<void> | null = null;
let pollTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleNextCheck() {
  if (pollTimer) clearTimeout(pollTimer);
  let delay = 12_000;
  if (connection === 'reconnecting') {
    delay = Math.min(25_000, 2000 * Math.pow(1.5, reconnectAttempt));
  } else if (connection === 'offline') {
    delay = 20_000;
  }
  pollTimer = setTimeout(async () => {
    await check();
    scheduleNextCheck();
  }, delay);
  if (pollTimer && typeof pollTimer === 'object' && 'unref' in pollTimer) {
    (pollTimer as { unref: () => void }).unref();
  }
}

/** Starts the connection watcher once. Resolves after the first PocketBase check (max ~2.5 s). */
export function startSync(): Promise<void> {
  if (ready) return ready;
  ready = check().then(() => {
    scheduleNextCheck();
  });
  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => {
      void check();
    });
  }
  pb.authStore.onChange(() => {
    lastDeltaPullIso = null;
    if (connection === 'online') void resync();
  });
  return ready;
}
