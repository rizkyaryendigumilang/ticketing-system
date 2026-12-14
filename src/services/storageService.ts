// Local store: the UI always reads from here. PocketBase sync lives in pbClient.ts.
import { buildSeed, SEED_APPS, VPS_ORIGIN } from '../config/seedData.ts';
import { CANNED_RESPONSES } from '../config/vpsAppsConfig.ts';
import type { AdminMetaCollectionName, CollectionName } from '../config/pbSchema.ts';
import { saveAttachment, loadAttachment, deleteAttachment, saveSnapshot, loadSnapshot } from './attachmentStore.ts';
import type { AppSource, CannedResponse, CrmUser, Ticket, TicketMessage, TicketPriority } from '../types/crm';

export interface SystemSettings {
  handoffSecret: string;
  handoffExpiryMinutes: number;
  enforceHandoffSignatures?: boolean;
  allowedOrigins: string[];
  telegramEnabled: boolean;
  telegramBotToken: string;
  telegramChatId: string;
  notifyOnUrgentOnly: boolean;
  desktopNotificationSound: boolean;
  outboundWebhookEnabled: boolean;
  outboundWebhookUrl: string;
  outboundWebhookSecret?: string;
  emailNotificationsEnabled?: boolean;
  slaHours?: Partial<Record<TicketPriority, number>>;
  slaBusinessHoursOnly?: boolean;
  slaWorkStartHour?: number;
  slaWorkEndHour?: number;
  slaWorkDays?: number[];
  autoCloseDays: number;
  autoCloseEnabled: boolean;
  autoEscalateSla?: boolean;
  language: 'id' | 'en';
  timezone: string;
  uiDensity: 'comfortable' | 'compact';
  defaultView: 'dashboard' | 'tickets';
  theme: 'light' | 'dark' | 'system';
  maintenanceNoticeEnabled?: boolean;
  maintenanceNoticeTitle?: string;
  maintenanceNoticeMessage?: string;
  maintenanceNoticeAppId?: string;
}

export const DEFAULT_SLA_HOURS: Record<TicketPriority, number> = {
  urgent: 2,
  high: 6,
  medium: 24,
  low: 48,
};

export const DEFAULT_SETTINGS: SystemSettings = {
  handoffSecret: '',
  handoffExpiryMinutes: 15,
  allowedOrigins: [VPS_ORIGIN, 'http://localhost:5173'],
  telegramEnabled: false,
  telegramBotToken: '',
  telegramChatId: '',
  notifyOnUrgentOnly: false,
  desktopNotificationSound: true,
  outboundWebhookEnabled: false,
  outboundWebhookUrl: '',
  outboundWebhookSecret: '',
  emailNotificationsEnabled: false,
  slaHours: { ...DEFAULT_SLA_HOURS },
  slaBusinessHoursOnly: false,
  slaWorkStartHour: 9,
  slaWorkEndHour: 17,
  slaWorkDays: [1, 2, 3, 4, 5],
  autoCloseDays: 7,
  autoCloseEnabled: true,
  autoEscalateSla: true,
  language: 'id',
  timezone: 'Asia/Jakarta',
  uiDensity: 'comfortable',
  defaultView: 'dashboard',
  theme: 'light',
  maintenanceNoticeEnabled: false,
  maintenanceNoticeTitle: '',
  maintenanceNoticeMessage: '',
  maintenanceNoticeAppId: 'all',
};

export interface CrmData {
  apps: AppSource[];
  users: CrmUser[];
  tickets: Ticket[];
  messages: TicketMessage[];
}

export type CoreCollection = 'crm_users' | 'tickets' | 'ticket_messages';
export type Collection = CollectionName;
export type Item = { id: string };
type CoreItem = CrmUser | Ticket | TicketMessage;

const LIST: Record<CoreCollection, 'users' | 'tickets' | 'messages'> = {
  crm_users: 'users',
  tickets: 'tickets',
  ticket_messages: 'messages',
};

export const SYSTEM_SETTINGS_ID = 'global_settings';
export const PUBLIC_CONFIG_ID = 'global_public_config';

export type PublicConfig = Pick<
  SystemSettings,
  | 'enforceHandoffSignatures'
  | 'handoffExpiryMinutes'
  | 'allowedOrigins'
  | 'slaHours'
  | 'slaBusinessHoursOnly'
  | 'slaWorkStartHour'
  | 'slaWorkEndHour'
  | 'slaWorkDays'
  | 'maintenanceNoticeEnabled'
  | 'maintenanceNoticeTitle'
  | 'maintenanceNoticeMessage'
  | 'maintenanceNoticeAppId'
>;

export function extractPublicConfig(s: SystemSettings): PublicConfig {
  return {
    enforceHandoffSignatures: Boolean(s.enforceHandoffSignatures),
    handoffExpiryMinutes: Number(s.handoffExpiryMinutes) || 15,
    allowedOrigins: Array.isArray(s.allowedOrigins) && s.allowedOrigins.length > 0 ? s.allowedOrigins : [VPS_ORIGIN],
    slaHours: s.slaHours ?? { ...DEFAULT_SLA_HOURS },
    slaBusinessHoursOnly: Boolean(s.slaBusinessHoursOnly),
    slaWorkStartHour: Number(s.slaWorkStartHour ?? 9),
    slaWorkEndHour: Number(s.slaWorkEndHour ?? 17),
    slaWorkDays: Array.isArray(s.slaWorkDays) && s.slaWorkDays.length ? s.slaWorkDays : [1, 2, 3, 4, 5],
    maintenanceNoticeEnabled: Boolean(s.maintenanceNoticeEnabled),
    maintenanceNoticeTitle: s.maintenanceNoticeTitle ?? '',
    maintenanceNoticeMessage: s.maintenanceNoticeMessage ?? '',
    maintenanceNoticeAppId: s.maintenanceNoticeAppId ?? 'all',
  };
}

/** A change made locally that PocketBase has not confirmed yet. */
export interface OutboxOp {
  collection: Collection;
  item: Item; // full record after the change
  patch?: Record<string, unknown>; // present for updates: only the changed fields
  action?: 'upsert' | 'delete';
  asAdmin: boolean; // needs a PocketBase superuser session to be accepted
}

const DATA_KEY = 'vps-crm:data:v4';
const OUTBOX_KEY = 'vps-crm:outbox:v4';
const SETTINGS_KEY = 'vps-crm:settings:v1';
const CANNED_KEY = 'vps-crm:canned:v1';

function hasLocalStorage(): boolean {
  try {
    return typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function';
  } catch {
    return false;
  }
}

function read<T>(key: string, fallback: () => T): T {
  try {
    const raw = hasLocalStorage() ? localStorage.getItem(key) : null;
    return raw ? (JSON.parse(raw) as T) : fallback();
  } catch {
    return fallback();
  }
}

function offloadItemAttachments<T extends Item>(item: T): T {
  const withAttachments = item as T & { attachments?: string[] };
  if (!Array.isArray(withAttachments.attachments) || withAttachments.attachments.length === 0) {
    return item;
  }
  let changed = false;
  const nextAttachments = withAttachments.attachments.map((att, idx) => {
    if (typeof att === 'string' && att.startsWith('data:') && att.length > 500) {
      const attId = `att_${item.id}_${idx}`;
      void saveAttachment(attId, att);
      changed = true;
      return `attachment:${attId}`;
    }
    return att;
  });
  return changed ? ({ ...item, attachments: nextAttachments } as T) : item;
}

function write(key: string, value: unknown) {
  try {
    if (hasLocalStorage()) {
      localStorage.setItem(key, JSON.stringify(value));
    }
  } catch (e) {
    // If browser localStorage quota is exceeded, offload large base64 attachments to IndexedDB and retry
    try {
      if (key === DATA_KEY && value && typeof value === 'object') {
        const payload = value as CrmData;
        const lightweightData: CrmData = {
          ...payload,
          tickets: payload.tickets.map(offloadItemAttachments),
          messages: payload.messages.map(offloadItemAttachments),
        };
        try {
          localStorage.setItem(key, JSON.stringify(lightweightData));
          return;
        } catch {
          // If raw text still hits the 5MB quota, trim oldest closed history from persisted copy only
          const cutoff = Date.now() - 30 * 86_400_000;
          const keptTickets = lightweightData.tickets.filter(
            (t) =>
              (t.status !== 'closed' && t.status !== 'solved') ||
              Date.parse(t.updatedAt || t.createdAt) >= cutoff ||
              outbox.some((op) => op.item.id === t.id),
          );
          const keptIds = new Set(keptTickets.map((t) => t.id));
          localStorage.setItem(
            key,
            JSON.stringify({
              ...lightweightData,
              tickets: keptTickets,
              messages: lightweightData.messages.filter((m) => keptIds.has(m.ticketId)),
            }),
          );
          return;
        }
      }
      if (key === OUTBOX_KEY && Array.isArray(value)) {
        const lightweightOutbox = (value as OutboxOp[]).map((op) => ({
          ...op,
          item: offloadItemAttachments(op.item),
        }));
        localStorage.setItem(key, JSON.stringify(lightweightOutbox));
        return;
      }
    } catch {
      console.warn('Penyimpanan browser penuh, perubahan hanya ada di memori sampai PocketBase aktif.', e);
    }
  }
}

async function hydrateAttachmentsAsync(crmData: CrmData) {
  if (typeof window === 'undefined') return;
  const targets: Array<{ listKey: 'tickets' | 'messages'; id: string; idx: number; attId: string }> = [];
  for (const t of crmData.tickets) {
    t.attachments?.forEach((att, idx) => {
      if (typeof att === 'string' && att.startsWith('attachment:')) {
        targets.push({ listKey: 'tickets', id: t.id, idx, attId: att.slice('attachment:'.length) });
      }
    });
  }
  for (const m of crmData.messages) {
    m.attachments?.forEach((att, idx) => {
      if (typeof att === 'string' && att.startsWith('attachment:')) {
        targets.push({ listKey: 'messages', id: m.id, idx, attId: att.slice('attachment:'.length) });
      }
    });
  }
  if (targets.length === 0) return;

  await Promise.all(
    targets.map(async (target) => {
      const resolved = await loadAttachment(target.attId);
      if (!resolved) return;
      const list = data[target.listKey] as Array<Ticket | TicketMessage>;
      let changed = false;
      const nextList = list.map((item) => {
        if (item.id !== target.id || !item.attachments) return item;
        if (item.attachments[target.idx] !== `attachment:${target.attId}`) return item;
        changed = true;
        const nextAttachments = [...item.attachments];
        nextAttachments[target.idx] = resolved;
        return { ...item, attachments: nextAttachments };
      });
      if (changed) {
        data = { ...data, [target.listKey]: nextList };
        notify();
      }
    }),
  );
}

const seed = (): CrmData => ({ apps: SEED_APPS, ...buildSeed() });

let data = read<CrmData>(DATA_KEY, seed);
hydrateAttachmentsAsync(data);
let outbox = read<OutboxOp[]>(OUTBOX_KEY, () => []);

async function hydrateSnapshotAsync() {
  if (typeof window === 'undefined') return;
  const snap = await loadSnapshot<CrmData>();
  if (!snap || !Array.isArray(snap.tickets)) return;
  if (snap.tickets.length > data.tickets.length || snap.messages.length > data.messages.length) {
    const ticketById = new Map(snap.tickets.map((t) => [t.id, t]));
    for (const t of data.tickets) ticketById.set(t.id, t);
    const msgById = new Map(snap.messages.map((m) => [m.id, m]));
    for (const m of data.messages) msgById.set(m.id, m);
    const userById = new Map(snap.users.map((u) => [u.id, u]));
    for (const u of data.users) userById.set(u.id, u);
    data = {
      apps: data.apps.length ? data.apps : snap.apps,
      users: Array.from(userById.values()),
      tickets: Array.from(ticketById.values()),
      messages: Array.from(msgById.values()),
    };
    hydrateAttachmentsAsync(data);
    notify();
  }
}
void hydrateSnapshotAsync();

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

export const getData = () => data;
export const getOutbox = () => outbox;

export function subscribeStore(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function commit(next: CrmData) {
  data = next;
  write(DATA_KEY, data);
  if (typeof window !== 'undefined') {
    void saveSnapshot(data);
  }
  notify();
}

let flushTrigger: (() => void) | null = null;
export function registerFlushHandler(fn: () => void) {
  flushTrigger = fn;
}

function isCoreCollection(collection: Collection): collection is CoreCollection {
  return collection === 'crm_users' || collection === 'tickets' || collection === 'ticket_messages';
}

export function upsertLocal(collection: CoreCollection, item: CoreItem, isServerRealtime = false) {
  // If this update comes from server realtime, do not overwrite optimistic mutations pending in outbox
  if (isServerRealtime) {
    const hasPendingOutbox = outbox.some((op) => op.collection === collection && op.item.id === item.id);
    if (hasPendingOutbox) return;
  }

  const key = LIST[collection];
  const list = data[key] as CoreItem[];
  const exists = list.some((x) => x.id === item.id);
  commit({ ...data, [key]: exists ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item] });
}

export function removeLocal(collection: CoreCollection, id: string) {
  const key = LIST[collection];
  commit({ ...data, [key]: (data[key] as CoreItem[]).filter((x) => x.id !== id) });
}

/** Replace everything with what PocketBase returned, then re-apply changes it has not accepted yet. */
export function replaceAll(next: CrmData) {
  const merged = { ...next, apps: next.apps.length ? next.apps : data.apps };
  for (const op of outbox) {
    if (op.collection === 'apps') {
      merged.apps =
        op.action === 'delete'
          ? merged.apps.filter((a) => a.id !== op.item.id)
          : [...merged.apps.filter((a) => a.id !== op.item.id), op.item as AppSource];
      continue;
    }
    if (!isCoreCollection(op.collection)) continue;
    const key = LIST[op.collection];
    const list = merged[key] as CoreItem[];
    merged[key] =
      op.action === 'delete'
        ? (list.filter((x) => x.id !== op.item.id) as never)
        : ([...list.filter((x) => x.id !== op.item.id), op.item as unknown as CoreItem] as never);
  }
  commit(merged);
  hydrateAttachmentsAsync(merged);
}

/** Merges incremental updated records without wiping existing cached history. */
export function mergeIncremental(partial: Partial<CrmData>) {
  const userMap = new Map(data.users.map((u) => [u.id, u]));
  for (const u of partial.users ?? []) userMap.set(u.id, u);
  const ticketMap = new Map(data.tickets.map((t) => [t.id, t]));
  for (const t of partial.tickets ?? []) ticketMap.set(t.id, t);
  const msgMap = new Map(data.messages.map((m) => [m.id, m]));
  for (const m of partial.messages ?? []) msgMap.set(m.id, m);

  const merged: CrmData = {
    apps: partial.apps?.length ? partial.apps : data.apps,
    users: Array.from(userMap.values()),
    tickets: Array.from(ticketMap.values()),
    messages: Array.from(msgMap.values()),
  };
  for (const op of outbox) {
    if (!isCoreCollection(op.collection)) continue;
    const key = LIST[op.collection];
    const list = merged[key] as CoreItem[];
    merged[key] =
      op.action === 'delete'
        ? (list.filter((x) => x.id !== op.item.id) as never)
        : ([...list.filter((x) => x.id !== op.item.id), op.item as unknown as CoreItem] as never);
  }
  commit(merged);
  hydrateAttachmentsAsync(merged);
}

export function upsertAppLocal(app: AppSource) {
  const exists = data.apps.some((a) => a.id === app.id);
  const nextApps = exists ? data.apps.map((a) => (a.id === app.id ? app : a)) : [...data.apps, app];
  commit({ ...data, apps: nextApps });
  enqueueAdminSync('apps' as never, app as unknown as Item);
}

export function removeAppLocal(appId: string) {
  commit({ ...data, apps: data.apps.filter((a) => a.id !== appId) });
  enqueueAdminSync('apps' as never, { id: appId }, 'delete');
}

export function setOutbox(next: OutboxOp[]) {
  outbox = next;
  write(OUTBOX_KEY, outbox);
  notify();
}

export function enqueue(op: OutboxOp) {
  const idx = outbox.findIndex((o) => o.collection === op.collection && o.item.id === op.item.id);
  if (idx === -1) {
    setOutbox([...outbox, op]);
    return;
  }
  const existing = outbox[idx];
  const mergedOp: OutboxOp =
    op.action === 'delete'
      ? { ...op }
      : {
          collection: op.collection,
          item: op.item,
          action: op.action ?? existing.action,
          patch: !existing.patch ? undefined : op.patch ? { ...existing.patch, ...op.patch } : undefined,
          asAdmin: existing.asAdmin || op.asAdmin,
        };
  const next = [...outbox];
  next[idx] = mergedOp;
  setOutbox(next);
}

/** Queues an admin metadata mutation (settings, team, canned responses, keys, logs, notifications) and triggers sync. */
export function enqueueAdminSync(
  collection: AdminMetaCollectionName,
  item: Item,
  action: 'upsert' | 'delete' = 'upsert',
  patch?: Record<string, unknown>,
) {
  enqueue({ collection, item, action, patch, asAdmin: true });
  flushTrigger?.();
}

export function resetToSeed() {
  setOutbox([]);
  commit(seed());
}

/**
 * Prunes closed tickets older than maxDays from local memory to save browser storage.
 * Returns count of pruned tickets.
 */
export function pruneOldClosedTickets(maxDays = 60): number {
  const cutoff = Date.now() - maxDays * 86_400_000;
  const toKeep: Ticket[] = [];
  const removedIds = new Set<string>();

  for (const t of data.tickets) {
    const isOldClosed =
      (t.status === 'closed' || t.status === 'solved') &&
      Date.parse(t.updatedAt || t.createdAt) < cutoff;
    const isPendingOutbox = outbox.some((op) => op.item.id === t.id);

    if (isOldClosed && !isPendingOutbox) {
      removedIds.add(t.id);
    } else {
      toKeep.push(t);
    }
  }

  if (removedIds.size === 0) return 0;

  const keptMessages = data.messages.filter((m) => !removedIds.has(m.ticketId));
  for (const t of data.tickets) {
    if (!removedIds.has(t.id)) continue;
    for (const att of t.attachments ?? []) {
      if (typeof att === 'string' && att.startsWith('attachment:')) {
        void deleteAttachment(att.slice('attachment:'.length));
      }
    }
  }
  for (const m of data.messages) {
    if (!removedIds.has(m.ticketId)) continue;
    for (const att of m.attachments ?? []) {
      if (typeof att === 'string' && att.startsWith('attachment:')) {
        void deleteAttachment(att.slice('attachment:'.length));
      }
    }
  }
  commit({
    ...data,
    tickets: toKeep,
    messages: keptMessages,
  });

  return removedIds.size;
}

let settings = read<SystemSettings>(SETTINGS_KEY, () => DEFAULT_SETTINGS);
export const getSettings = () => settings;
export function saveSettings(next: SystemSettings) {
  settings = next;
  write(SETTINGS_KEY, settings);
  enqueueAdminSync('system_settings', { id: SYSTEM_SETTINGS_ID, ...settings });
  enqueueAdminSync('public_config', { id: PUBLIC_CONFIG_ID, ...extractPublicConfig(settings) });
  notify();
}

export function applyRemoteSettings(remote: Partial<SystemSettings>) {
  const pending = outbox.find((op) => op.collection === 'system_settings' && op.item.id === SYSTEM_SETTINGS_ID);
  const merged = pending ? (pending.item as unknown as SystemSettings) : { ...settings, ...remote };
  settings = { ...DEFAULT_SETTINGS, ...merged };
  write(SETTINGS_KEY, settings);
  notify();
}

/** Merges publicly safe config flags (maintenance banner, signature enforcement, origins) into client state. */
export function applyRemotePublicConfig(remote: Partial<PublicConfig>) {
  const pending = outbox.find(
    (op) =>
      (op.collection === 'system_settings' && op.item.id === SYSTEM_SETTINGS_ID) ||
      (op.collection === 'public_config' && op.item.id === PUBLIC_CONFIG_ID),
  );
  if (pending) return;
  settings = {
    ...DEFAULT_SETTINGS,
    ...settings,
    ...(remote.enforceHandoffSignatures !== undefined ? { enforceHandoffSignatures: remote.enforceHandoffSignatures } : {}),
    ...(remote.handoffExpiryMinutes !== undefined ? { handoffExpiryMinutes: remote.handoffExpiryMinutes } : {}),
    ...(remote.allowedOrigins !== undefined ? { allowedOrigins: remote.allowedOrigins } : {}),
    ...(remote.slaHours !== undefined ? { slaHours: remote.slaHours } : {}),
    ...(remote.slaBusinessHoursOnly !== undefined ? { slaBusinessHoursOnly: remote.slaBusinessHoursOnly } : {}),
    ...(remote.slaWorkStartHour !== undefined ? { slaWorkStartHour: remote.slaWorkStartHour } : {}),
    ...(remote.slaWorkEndHour !== undefined ? { slaWorkEndHour: remote.slaWorkEndHour } : {}),
    ...(remote.slaWorkDays !== undefined ? { slaWorkDays: remote.slaWorkDays } : {}),
    ...(remote.maintenanceNoticeEnabled !== undefined ? { maintenanceNoticeEnabled: remote.maintenanceNoticeEnabled } : {}),
    ...(remote.maintenanceNoticeTitle !== undefined ? { maintenanceNoticeTitle: remote.maintenanceNoticeTitle } : {}),
    ...(remote.maintenanceNoticeMessage !== undefined ? { maintenanceNoticeMessage: remote.maintenanceNoticeMessage } : {}),
    ...(remote.maintenanceNoticeAppId !== undefined ? { maintenanceNoticeAppId: remote.maintenanceNoticeAppId } : {}),
  };
  write(SETTINGS_KEY, settings);
  notify();
}

/** Strips sensitive notification/webhook/HMAC secrets from client storage upon admin sign-out. */
export function clearAdminSecretsFromSettings() {
  settings = {
    ...settings,
    handoffSecret: '',
    telegramEnabled: false,
    telegramBotToken: '',
    telegramChatId: '',
    outboundWebhookEnabled: false,
    outboundWebhookUrl: '',
    outboundWebhookSecret: '',
  };
  write(SETTINGS_KEY, settings);
  notify();
}

let cannedList = read<CannedResponse[]>(CANNED_KEY, () => CANNED_RESPONSES);
export const getCannedList = () => cannedList;
export function saveCannedList(next: CannedResponse[]) {
  const prevById = new Map(cannedList.map((c) => [c.id, c]));
  const nextIds = new Set(next.map((c) => c.id));
  for (const item of next) {
    const old = prevById.get(item.id);
    if (!old || old.title !== item.title || old.content !== item.content || old.category !== item.category) {
      enqueueAdminSync('canned_responses', item as unknown as Item);
    }
  }
  for (const [oldId, oldItem] of prevById) {
    if (!nextIds.has(oldId)) {
      enqueueAdminSync('canned_responses', oldItem as unknown as Item, 'delete');
    }
  }
  cannedList = next;
  write(CANNED_KEY, cannedList);
  notify();
}

export function applyRemoteCannedList(remote: CannedResponse[]) {
  let list = [...remote];
  for (const op of outbox) {
    if (op.collection !== 'canned_responses') continue;
    if (op.action === 'delete') list = list.filter((c) => c.id !== op.item.id);
    else list = [...list.filter((c) => c.id !== op.item.id), op.item as unknown as CannedResponse];
  }
  cannedList = list;
  write(CANNED_KEY, cannedList);
  notify();
}
