// Single source of truth for the PocketBase schema and field mapping.
// Imported by the web app (src/services/pbClient.ts) and by scripts/init-pocketbase.mjs.
import { userIdFor } from '../services/crmLogic.ts';

export type CoreCollectionName = 'apps' | 'crm_users' | 'tickets' | 'ticket_messages';
export type AdminMetaCollectionName =
  | 'system_settings'
  | 'public_config'
  | 'canned_responses'
  | 'team_members'
  | 'agents'
  | 'api_keys'
  | 'audit_logs'
  | 'notifications'
  | 'kb_articles'
  | 'ticket_presence';
export type CollectionName = CoreCollectionName | AdminMetaCollectionName;

const PB_ID_RE = /^[a-z0-9]{15}$/;

/** Returns a deterministic 15-char PocketBase record ID when a local entity uses custom IDs (e.g. `log-...`, `key_...`). */
export function pbRecordId(collection: CollectionName, rawId: string): string {
  return PB_ID_RE.test(rawId) ? rawId : userIdFor(`${collection}:${rawId}`);
}

/** camelCase app field -> snake_case PocketBase field */
export const FIELD_MAP: Record<CollectionName, Record<string, string>> = {
  apps: {
    id: 'slug', name: 'name', prefix: 'prefix', appUrl: 'app_url', adminDbUrl: 'admin_db_url',
    color: 'color', description: 'description',
  },
  crm_users: {
    id: 'id', compositeKey: 'composite_key', appId: 'app_slug', externalUid: 'external_uid', name: 'name',
    email: 'email', appRole: 'app_role', systemRole: 'system_role', lastSeenUrl: 'last_seen_url',
    createdAt: 'created_at', lastActiveAt: 'last_active_at',
  },
  tickets: {
    id: 'id', ticketNumber: 'ticket_number', appId: 'app_id', requesterId: 'requester_id',
    requesterName: 'requester_name', requesterUid: 'requester_uid', requesterRole: 'requester_role',
    subject: 'subject', description: 'description', category: 'category', priority: 'priority', status: 'status',
    assignedTo: 'assigned_to', assignedToName: 'assigned_to_name', assignedToRole: 'assigned_to_role',
    sourcePageUrl: 'source_page_url', deviceInfo: 'device_info', attachments: 'attachments', tags: 'tags',
    resolutionSummary: 'resolution_summary', satisfactionRating: 'satisfaction_rating', satisfactionComment: 'satisfaction_comment',
    createdAt: 'created_at', updatedAt: 'updated_at', solvedAt: 'solved_at',
  },
  ticket_messages: {
    id: 'id', ticketId: 'ticket_id', senderId: 'sender_id', senderName: 'sender_name', senderRole: 'sender_role',
    body: 'body', attachments: 'attachments', isInternalNote: 'is_internal_note', createdAt: 'created_at',
  },
  system_settings: {
    handoffSecret: 'handoff_secret', handoffExpiryMinutes: 'handoff_expiry_minutes',
    enforceHandoffSignatures: 'enforce_handoff_signatures', allowedOrigins: 'allowed_origins',
    telegramEnabled: 'telegram_enabled', telegramBotToken: 'telegram_bot_token', telegramChatId: 'telegram_chat_id',
    notifyOnUrgentOnly: 'notify_on_urgent_only', desktopNotificationSound: 'desktop_notification_sound',
    outboundWebhookEnabled: 'outbound_webhook_enabled', outboundWebhookUrl: 'outbound_webhook_url',
    outboundWebhookSecret: 'outbound_webhook_secret', emailNotificationsEnabled: 'email_notifications_enabled',
    slaHours: 'sla_hours', slaBusinessHoursOnly: 'sla_business_hours_only',
    slaWorkStartHour: 'sla_work_start_hour', slaWorkEndHour: 'sla_work_end_hour', slaWorkDays: 'sla_work_days',
    autoCloseDays: 'auto_close_days', autoCloseEnabled: 'auto_close_enabled', autoEscalateSla: 'auto_escalate_sla',
    language: 'language', timezone: 'timezone', uiDensity: 'ui_density', defaultView: 'default_view', theme: 'theme',
    maintenanceNoticeEnabled: 'maintenance_notice_enabled', maintenanceNoticeTitle: 'maintenance_notice_title',
    maintenanceNoticeMessage: 'maintenance_notice_message', maintenanceNoticeAppId: 'maintenance_notice_app_id',
  },
  public_config: {
    id: 'client_id',
    enforceHandoffSignatures: 'enforce_handoff_signatures',
    handoffExpiryMinutes: 'handoff_expiry_minutes',
    allowedOrigins: 'allowed_origins',
    slaHours: 'sla_hours',
    slaBusinessHoursOnly: 'sla_business_hours_only',
    slaWorkStartHour: 'sla_work_start_hour',
    slaWorkEndHour: 'sla_work_end_hour',
    slaWorkDays: 'sla_work_days',
    maintenanceNoticeEnabled: 'maintenance_notice_enabled',
    maintenanceNoticeTitle: 'maintenance_notice_title',
    maintenanceNoticeMessage: 'maintenance_notice_message',
    maintenanceNoticeAppId: 'maintenance_notice_app_id',
  },
  canned_responses: {
    id: 'client_id', title: 'title', content: 'content', category: 'category',
  },
  team_members: {
    id: 'client_id', name: 'name', email: 'email', role: 'role',
    assignedApps: 'assigned_apps', status: 'status', lastActiveAt: 'last_active_at',
  },
  agents: {
    id: 'id', name: 'name', email: 'email', role: 'role',
    assignedApps: 'assigned_apps', status: 'status', lastActiveAt: 'last_active_at',
  },
  api_keys: {
    id: 'client_id', name: 'name', prefix: 'prefix', maskedKey: 'masked_key', keyHash: 'key_hash',
    appId: 'app_id', scopes: 'scopes', createdAt: 'created_at', lastUsedAt: 'last_used_at',
    revokedAt: 'revoked_at', isRevoked: 'is_revoked',
  },
  audit_logs: {
    id: 'client_id', timestamp: 'timestamp', actorId: 'actor_id', actorName: 'actor_name',
    actorRole: 'actor_role', action: 'action', target: 'target', details: 'details', metadata: 'metadata',
  },
  notifications: {
    id: 'client_id', type: 'type', title: 'title', message: 'message', ticketId: 'ticket_id',
    appId: 'app_id', read: 'read', createdAt: 'created_at', actionUrl: 'action_url', severity: 'severity',
  },
  kb_articles: {
    id: 'client_id', appId: 'app_id', title: 'title', summary: 'summary', steps: 'steps', updatedAt: 'updated_at',
  },
  ticket_presence: {
    id: 'client_id', ticketId: 'ticket_id', actorId: 'actor_id', actorName: 'actor_name',
    isTyping: 'is_typing', lastPingAt: 'last_ping_at',
  },
};

function dataUrlToFile(dataUrl: string, index: number): File | string {
  if (!dataUrl.startsWith('data:') || typeof File === 'undefined') return dataUrl;
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return dataUrl;
  const header = dataUrl.slice(0, commaIdx);
  const payload = dataUrl.slice(commaIdx + 1);
  if (!header.includes(';base64') || !payload) return dataUrl;
  const mime = header.match(/data:([^;]+)/)?.[1] ?? 'image/png';
  const ext = mime.split('/')[1]?.split('+')[0] ?? 'png';
  try {
    const binary = atob(payload);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new File([bytes], `screenshot-${index + 1}.${ext}`, { type: mime });
  } catch {
    return dataUrl;
  }
}

export function toPbRecord(collection: CollectionName, obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(FIELD_MAP[collection])) {
    const val = obj[key];
    if (val === undefined) continue;
    if (field === 'attachments' && Array.isArray(val)) {
      if (val.length === 0) continue;
      out[field] = val.map((item, i) => (typeof item === 'string' ? dataUrlToFile(item, i) : item));
    } else {
      out[field] = val;
    }
  }
  if (typeof obj.id === 'string' && obj.id && (FIELD_MAP[collection].id === 'client_id' || collection === 'apps')) {
    out.id = pbRecordId(collection, obj.id);
  }
  return out;
}

/** PocketBase returns "2026-11-04 10:00:00.000Z"; the app uses ISO strings. */
const normalizeDate = (v: unknown): string | undefined => {
  if (typeof v !== 'string' || !v) return undefined;
  const parsed = new Date(v.replace(' ', 'T'));
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
};

export function fromPbRecord(
  collection: CollectionName,
  rec: Record<string, unknown>,
  fileUrlResolver?: (rec: Record<string, unknown>, filename: string) => string,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(FIELD_MAP[collection])) {
    const v = rec[field];
    if (field.endsWith('_at') || field === 'timestamp') {
      out[key] = normalizeDate(v) ?? normalizeDate(rec[field === 'created_at' ? 'created' : 'updated']);
    } else if (field === 'attachments') {
      const list = Array.isArray(v) ? (v as string[]) : [];
      out[key] = list.map((f) =>
        f.startsWith('data:') || f.startsWith('http://') || f.startsWith('https://')
          ? f
          : fileUrlResolver
            ? fileUrlResolver(rec, f)
            : f,
      );
    } else if (v === '' || v === null) {
      out[key] = undefined;
    } else {
      out[key] = v;
    }
  }
  if (FIELD_MAP[collection].id === 'client_id' && !out.id && typeof rec.id === 'string') {
    out.id = rec.id;
  }
  return out;
}

const STATUS = ['open', 'in_progress', 'waiting_on_user', 'solved', 'closed'];
const PRIORITY = ['low', 'medium', 'high', 'urgent'];
const CATEGORY = ['bug_error', 'account_login', 'data_transaction', 'feature_question', 'other'];
const IMAGE_FILE = {
  type: 'file', maxSelect: 5, maxSize: 10 * 1024 * 1024,
  mimeTypes: [
    'image/png', 'image/jpeg', 'image/webp', 'image/gif',
    'application/pdf', 'text/plain', 'text/csv', 'application/json', 'application/zip',
    'video/mp4', 'video/webm',
  ],
};

const ROOT_SUPERUSER = '@request.auth.collectionName = "_superusers"';
const ACTIVE_AGENT = '(@request.auth.collectionName = "agents" && @request.auth.status = "active")';
const ADMIN_AGENT = '(@request.auth.collectionName = "agents" && @request.auth.role = "superadmin" && @request.auth.status = "active")';
const SUPERUSER = `(${ROOT_SUPERUSER} || ${ACTIVE_AGENT})`;
const ADMIN_ONLY = `(${ROOT_SUPERUSER} || ${ADMIN_AGENT})`;
const QUERY_TENANT_USER =
  '@request.query.app_slug:isset = true && @request.query.external_uid:isset = true && @request.query.external_uid != "" && app_slug = @request.query.app_slug && external_uid = @request.query.external_uid';
const QUERY_TENANT_TICKET =
  '@request.query.app_id:isset = true && @request.query.requester_uid:isset = true && @request.query.requester_uid != "" && app_id = @request.query.app_id && requester_uid = @request.query.requester_uid';

export interface SchemaFieldDef {
  name: string;
  type: string;
  targetCollection?: CollectionName;
  [key: string]: unknown;
}

export interface SchemaCollectionDef {
  name: CollectionName;
  type: 'base' | 'auth';
  listRule: string | null;
  viewRule: string | null;
  createRule: string | null;
  updateRule: string | null;
  deleteRule: string | null;
  fields: SchemaFieldDef[];
  indexes?: string[];
}

export const COLLECTIONS: SchemaCollectionDef[] = [
  {
    name: 'apps',
    type: 'base',
    listRule: '', viewRule: '', createRule: ADMIN_ONLY, updateRule: ADMIN_ONLY, deleteRule: ADMIN_ONLY,
    fields: [
      { name: 'slug', type: 'text', required: true, max: 50 },
      { name: 'name', type: 'text', required: true, max: 100 },
      { name: 'prefix', type: 'text', required: true, max: 10 },
      { name: 'app_url', type: 'url', required: true },
      { name: 'admin_db_url', type: 'url' },
      { name: 'color', type: 'text', max: 20 },
      { name: 'description', type: 'text', max: 300 },
    ],
    indexes: ['CREATE UNIQUE INDEX idx_apps_slug ON apps (slug)'],
  },
  {
    name: 'agents',
    type: 'auth',
    listRule: SUPERUSER,
    viewRule: `${ADMIN_ONLY} || id = @request.auth.id`,
    createRule: ADMIN_ONLY,
    updateRule: `${ADMIN_ONLY} || (id = @request.auth.id && @request.body.role:isset = false && @request.body.status:isset = false)`,
    deleteRule: ADMIN_ONLY,
    fields: [
      { name: 'name', type: 'text', required: true, max: 120 },
      { name: 'role', type: 'select', required: true, maxSelect: 1, values: ['superadmin', 'supervisor', 'agent'] },
      { name: 'assigned_apps', type: 'json' },
      { name: 'status', type: 'select', required: true, maxSelect: 1, values: ['active', 'suspended'] },
      { name: 'last_active_at', type: 'date' },
    ],
  },
  {
    name: 'crm_users',
    type: 'base',
    listRule: `${SUPERUSER} || (${QUERY_TENANT_USER})`,
    viewRule: `${SUPERUSER} || (${QUERY_TENANT_USER})`,
    createRule: '@request.body.system_role = "requester" && @request.body.app_slug != "" && @request.body.external_uid != "" && @request.body.composite_key != ""',
    updateRule:
      `${SUPERUSER} || (${QUERY_TENANT_USER} && @request.body.system_role:isset = false && @request.body.composite_key:isset = false && @request.body.app_slug:isset = false && @request.body.external_uid:isset = false)`,
    deleteRule: null,
    fields: [
      { name: 'composite_key', type: 'text', required: true, max: 260 },
      { name: 'app_slug', type: 'text', required: true, max: 50 },
      { name: 'external_uid', type: 'text', required: true, max: 200 },
      { name: 'name', type: 'text', required: true, max: 120 },
      { name: 'email', type: 'text', max: 200 },
      { name: 'app_role', type: 'text', max: 120 },
      { name: 'system_role', type: 'select', required: true, maxSelect: 1, values: ['admin', 'requester'] },
      { name: 'last_seen_url', type: 'text', max: 2000 },
      { name: 'created_at', type: 'date', required: true },
      { name: 'last_active_at', type: 'date' },
    ],
    indexes: ['CREATE UNIQUE INDEX idx_crm_users_composite ON crm_users (composite_key)'],
  },
  {
    name: 'tickets',
    type: 'base',
    listRule: `${SUPERUSER} || (${QUERY_TENANT_TICKET})`,
    viewRule: `${SUPERUSER} || (${QUERY_TENANT_TICKET})`,
    createRule:
      `${SUPERUSER} || (@request.body.status = "open" && @request.body.app_id != "" && @request.body.requester_uid != "" && requester_id.app_slug = @request.body.app_id && requester_id.external_uid = @request.body.requester_uid && @request.body.assigned_to:isset = false && @request.body.assigned_to_name:isset = false && @request.body.assigned_to_role:isset = false && @request.body.resolution_summary:isset = false && @request.body.tags:isset = false && @request.body.solved_at:isset = false && @request.body.satisfaction_rating:isset = false && @request.body.satisfaction_comment:isset = false)`,
    updateRule:
      `${SUPERUSER} || (status != "closed" && ${QUERY_TENANT_TICKET} && ` +
      '(@request.body.status:isset = false || @request.body.status = "open" || @request.body.status = "solved") && ' +
      '((@request.body.status = "open" && @request.body.satisfaction_rating:isset = false && @request.body.satisfaction_comment:isset = false && @request.body.solved_at:isset = false) || ' +
      '@request.body.status = "solved" || ' +
      '(status = "solved" && @request.body.status:isset = false && @request.body.satisfaction_rating:isset = true)) && ' +
      '@request.body.priority:isset = false && @request.body.category:isset = false && ' +
      '@request.body.subject:isset = false && @request.body.description:isset = false && ' +
      '@request.body.attachments:isset = false && @request.body.tags:isset = false && ' +
      '@request.body.requester_id:isset = false && @request.body.requester_uid:isset = false && ' +
      '@request.body.requester_name:isset = false && @request.body.app_id:isset = false && ' +
      '@request.body.ticket_number:isset = false && @request.body.assigned_to:isset = false && ' +
      '@request.body.assigned_to_name:isset = false && @request.body.assigned_to_role:isset = false && ' +
      '@request.body.resolution_summary:isset = false && @request.body.source_page_url:isset = false && ' +
      '@request.body.created_at:isset = false)',
    deleteRule: null,
    fields: [
      { name: 'ticket_number', type: 'text', required: true, max: 20 },
      { name: 'app_id', type: 'text', required: true, max: 50 },
      { name: 'requester_id', type: 'relation', required: true, targetCollection: 'crm_users', maxSelect: 1, cascadeDelete: false },
      { name: 'requester_name', type: 'text', required: true, max: 120 },
      { name: 'requester_uid', type: 'text', required: true, max: 200 },
      { name: 'requester_role', type: 'text', max: 120 },
      { name: 'subject', type: 'text', required: true, max: 200 },
      { name: 'description', type: 'text', required: true, max: 20000 },
      { name: 'category', type: 'select', required: true, maxSelect: 1, values: CATEGORY },
      { name: 'priority', type: 'select', required: true, maxSelect: 1, values: PRIORITY },
      { name: 'status', type: 'select', required: true, maxSelect: 1, values: STATUS },
      { name: 'assigned_to', type: 'text', max: 50 },
      { name: 'assigned_to_name', type: 'text', max: 120 },
      { name: 'assigned_to_role', type: 'text', max: 120 },
      { name: 'source_page_url', type: 'text', max: 2000 },
      { name: 'device_info', type: 'text', max: 300 },
      { name: 'attachments', ...IMAGE_FILE },
      { name: 'tags', type: 'json' },
      { name: 'resolution_summary', type: 'text', max: 20000 },
      { name: 'satisfaction_rating', type: 'number', min: 1, max: 5, onlyInt: true },
      { name: 'satisfaction_comment', type: 'text', max: 2000 },
      { name: 'created_at', type: 'date', required: true },
      { name: 'updated_at', type: 'date' },
      { name: 'solved_at', type: 'date' },
    ],
    indexes: [
      'CREATE UNIQUE INDEX idx_tickets_number ON tickets (ticket_number)',
      'CREATE INDEX idx_tickets_app_status ON tickets (app_id, status)',
      'CREATE INDEX idx_tickets_app_requester ON tickets (app_id, requester_uid)',
      'CREATE INDEX idx_tickets_requester ON tickets (requester_id)',
      'CREATE INDEX idx_tickets_assigned ON tickets (assigned_to)',
    ],
  },
  {
    name: 'ticket_messages',
    type: 'base',
    listRule: `${SUPERUSER} || (is_internal_note = false && @request.query.app_id:isset = true && @request.query.requester_uid:isset = true && @request.query.requester_uid != "" && ticket_id.app_id = @request.query.app_id && ticket_id.requester_uid = @request.query.requester_uid)`,
    viewRule: `${SUPERUSER} || (is_internal_note = false && @request.query.app_id:isset = true && @request.query.requester_uid:isset = true && @request.query.requester_uid != "" && ticket_id.app_id = @request.query.app_id && ticket_id.requester_uid = @request.query.requester_uid)`,
    createRule:
      `${SUPERUSER} || (@request.body.is_internal_note != true && @request.body.sender_role != "admin" && @request.query.app_id:isset = true && @request.query.requester_uid:isset = true && ticket_id.app_id = @request.query.app_id && ticket_id.requester_uid = @request.query.requester_uid && ticket_id.status != "closed" && (@request.body.sender_role != "requester" || @request.body.sender_id = ticket_id.requester_id))`,
    updateRule: null, deleteRule: null,
    fields: [
      { name: 'ticket_id', type: 'relation', required: true, targetCollection: 'tickets', maxSelect: 1, cascadeDelete: true },
      { name: 'sender_id', type: 'text', required: true, max: 50 },
      { name: 'sender_name', type: 'text', required: true, max: 120 },
      { name: 'sender_role', type: 'select', required: true, maxSelect: 1, values: ['admin', 'requester', 'system'] },
      { name: 'body', type: 'text', required: true, max: 20000 },
      { name: 'attachments', ...IMAGE_FILE },
      { name: 'is_internal_note', type: 'bool' },
      { name: 'created_at', type: 'date', required: true },
    ],
    indexes: ['CREATE INDEX idx_messages_ticket ON ticket_messages (ticket_id, created_at)'],
  },
  {
    name: 'system_settings',
    type: 'base',
    listRule: ADMIN_ONLY, viewRule: ADMIN_ONLY, createRule: ADMIN_ONLY, updateRule: ADMIN_ONLY, deleteRule: null,
    fields: [
      { name: 'handoff_secret', type: 'text', max: 256 },
      { name: 'handoff_expiry_minutes', type: 'number', min: 1, max: 1440, onlyInt: true },
      { name: 'enforce_handoff_signatures', type: 'bool' },
      { name: 'allowed_origins', type: 'json' },
      { name: 'telegram_enabled', type: 'bool' },
      { name: 'telegram_bot_token', type: 'text', max: 256 },
      { name: 'telegram_chat_id', type: 'text', max: 100 },
      { name: 'notify_on_urgent_only', type: 'bool' },
      { name: 'desktop_notification_sound', type: 'bool' },
      { name: 'outbound_webhook_enabled', type: 'bool' },
      { name: 'outbound_webhook_url', type: 'text', max: 2000 },
      { name: 'outbound_webhook_secret', type: 'text', max: 256 },
      { name: 'email_notifications_enabled', type: 'bool' },
      { name: 'sla_hours', type: 'json' },
      { name: 'sla_business_hours_only', type: 'bool' },
      { name: 'sla_work_start_hour', type: 'number', min: 0, max: 23, onlyInt: true },
      { name: 'sla_work_end_hour', type: 'number', min: 1, max: 24, onlyInt: true },
      { name: 'sla_work_days', type: 'json' },
      { name: 'auto_close_days', type: 'number', min: 1, max: 365, onlyInt: true },
      { name: 'auto_close_enabled', type: 'bool' },
      { name: 'auto_escalate_sla', type: 'bool' },
      { name: 'language', type: 'select', maxSelect: 1, values: ['id', 'en'] },
      { name: 'timezone', type: 'text', max: 60 },
      { name: 'ui_density', type: 'select', maxSelect: 1, values: ['comfortable', 'compact'] },
      { name: 'default_view', type: 'select', maxSelect: 1, values: ['dashboard', 'tickets'] },
      { name: 'theme', type: 'select', maxSelect: 1, values: ['light', 'dark', 'system'] },
      { name: 'maintenance_notice_enabled', type: 'bool' },
      { name: 'maintenance_notice_title', type: 'text', max: 200 },
      { name: 'maintenance_notice_message', type: 'text', max: 2000 },
      { name: 'maintenance_notice_app_id', type: 'text', max: 50 },
    ],
  },
  {
    name: 'public_config',
    type: 'base',
    listRule: '', viewRule: '', createRule: ADMIN_ONLY, updateRule: ADMIN_ONLY, deleteRule: null,
    fields: [
      { name: 'client_id', type: 'text', required: true, max: 80 },
      { name: 'enforce_handoff_signatures', type: 'bool' },
      { name: 'handoff_expiry_minutes', type: 'number', min: 1, max: 1440, onlyInt: true },
      { name: 'allowed_origins', type: 'json' },
      { name: 'sla_hours', type: 'json' },
      { name: 'sla_business_hours_only', type: 'bool' },
      { name: 'sla_work_start_hour', type: 'number', min: 0, max: 23, onlyInt: true },
      { name: 'sla_work_end_hour', type: 'number', min: 1, max: 24, onlyInt: true },
      { name: 'sla_work_days', type: 'json' },
      { name: 'maintenance_notice_enabled', type: 'bool' },
      { name: 'maintenance_notice_title', type: 'text', max: 200 },
      { name: 'maintenance_notice_message', type: 'text', max: 2000 },
      { name: 'maintenance_notice_app_id', type: 'text', max: 50 },
    ],
    indexes: ['CREATE UNIQUE INDEX idx_public_config_client_id ON public_config (client_id)'],
  },
  {
    name: 'canned_responses',
    type: 'base',
    listRule: SUPERUSER, viewRule: SUPERUSER, createRule: SUPERUSER, updateRule: SUPERUSER, deleteRule: SUPERUSER,
    fields: [
      { name: 'client_id', type: 'text', required: true, max: 80 },
      { name: 'title', type: 'text', required: true, max: 160 },
      { name: 'content', type: 'text', required: true, max: 10000 },
      { name: 'category', type: 'text', max: 60 },
    ],
    indexes: ['CREATE UNIQUE INDEX idx_canned_client_id ON canned_responses (client_id)'],
  },
  {
    name: 'team_members',
    type: 'base',
    listRule: SUPERUSER, viewRule: SUPERUSER, createRule: ADMIN_ONLY, updateRule: ADMIN_ONLY, deleteRule: ADMIN_ONLY,
    fields: [
      { name: 'client_id', type: 'text', required: true, max: 80 },
      { name: 'name', type: 'text', required: true, max: 120 },
      { name: 'email', type: 'email', required: true },
      { name: 'role', type: 'select', required: true, maxSelect: 1, values: ['superadmin', 'agent', 'supervisor', 'requester'] },
      { name: 'assigned_apps', type: 'json' },
      { name: 'status', type: 'select', required: true, maxSelect: 1, values: ['active', 'invited', 'suspended'] },
      { name: 'last_active_at', type: 'date' },
    ],
    indexes: ['CREATE UNIQUE INDEX idx_team_client_id ON team_members (client_id)'],
  },
  {
    name: 'api_keys',
    type: 'base',
    listRule: ADMIN_ONLY, viewRule: ADMIN_ONLY, createRule: ADMIN_ONLY, updateRule: ADMIN_ONLY, deleteRule: ADMIN_ONLY,
    fields: [
      { name: 'client_id', type: 'text', required: true, max: 80 },
      { name: 'name', type: 'text', required: true, max: 120 },
      { name: 'prefix', type: 'text', required: true, max: 32 },
      { name: 'masked_key', type: 'text', required: true, max: 120 },
      { name: 'key_hash', type: 'text', required: true, max: 128 },
      { name: 'app_id', type: 'text', max: 50 },
      { name: 'scopes', type: 'json' },
      { name: 'created_at', type: 'date', required: true },
      { name: 'last_used_at', type: 'date' },
      { name: 'revoked_at', type: 'date' },
      { name: 'is_revoked', type: 'bool' },
    ],
    indexes: ['CREATE UNIQUE INDEX idx_api_keys_client_id ON api_keys (client_id)'],
  },
  {
    name: 'audit_logs',
    type: 'base',
    listRule: SUPERUSER, viewRule: SUPERUSER, createRule: SUPERUSER, updateRule: null, deleteRule: ADMIN_ONLY,
    fields: [
      { name: 'client_id', type: 'text', required: true, max: 80 },
      { name: 'timestamp', type: 'date', required: true },
      { name: 'actor_id', type: 'text', required: true, max: 80 },
      { name: 'actor_name', type: 'text', required: true, max: 120 },
      { name: 'actor_role', type: 'text', required: true, max: 60 },
      { name: 'action', type: 'text', required: true, max: 60 },
      { name: 'target', type: 'text', required: true, max: 200 },
      { name: 'details', type: 'text', required: true, max: 4000 },
      { name: 'metadata', type: 'json' },
    ],
    indexes: ['CREATE UNIQUE INDEX idx_audit_client_id ON audit_logs (client_id)'],
  },
  {
    name: 'notifications',
    type: 'base',
    listRule: SUPERUSER, viewRule: SUPERUSER, createRule: SUPERUSER, updateRule: SUPERUSER, deleteRule: SUPERUSER,
    fields: [
      { name: 'client_id', type: 'text', required: true, max: 80 },
      { name: 'type', type: 'select', required: true, maxSelect: 1, values: ['alert_urgent', 'sla_warning', 'ticket_reply', 'reminder_followup', 'system'] },
      { name: 'title', type: 'text', required: true, max: 200 },
      { name: 'message', type: 'text', required: true, max: 2000 },
      { name: 'ticket_id', type: 'text', max: 50 },
      { name: 'app_id', type: 'text', max: 50 },
      { name: 'read', type: 'bool' },
      { name: 'created_at', type: 'date', required: true },
      { name: 'action_url', type: 'text', max: 500 },
      { name: 'severity', type: 'select', required: true, maxSelect: 1, values: ['info', 'warning', 'critical'] },
    ],
    indexes: ['CREATE UNIQUE INDEX idx_notifications_client_id ON notifications (client_id)'],
  },
  {
    name: 'kb_articles',
    type: 'base',
    listRule: '', viewRule: '', createRule: ADMIN_ONLY, updateRule: ADMIN_ONLY, deleteRule: ADMIN_ONLY,
    fields: [
      { name: 'client_id', type: 'text', required: true, max: 80 },
      { name: 'app_id', type: 'text', required: true, max: 50 },
      { name: 'title', type: 'text', required: true, max: 240 },
      { name: 'summary', type: 'text', required: true, max: 1000 },
      { name: 'steps', type: 'json', required: true },
      { name: 'updated_at', type: 'date' },
    ],
    indexes: ['CREATE UNIQUE INDEX idx_kb_client_id ON kb_articles (client_id)'],
  },
  {
    name: 'ticket_presence',
    type: 'base',
    listRule: SUPERUSER, viewRule: SUPERUSER, createRule: SUPERUSER, updateRule: SUPERUSER, deleteRule: SUPERUSER,
    fields: [
      { name: 'client_id', type: 'text', required: true, max: 80 },
      { name: 'ticket_id', type: 'text', required: true, max: 50 },
      { name: 'actor_id', type: 'text', required: true, max: 80 },
      { name: 'actor_name', type: 'text', required: true, max: 120 },
      { name: 'is_typing', type: 'bool' },
      { name: 'last_ping_at', type: 'date', required: true },
    ],
    indexes: [
      'CREATE UNIQUE INDEX idx_presence_client_id ON ticket_presence (client_id)',
      'CREATE INDEX idx_presence_ticket ON ticket_presence (ticket_id, last_ping_at)',
    ],
  },
];

export interface ExistingCollectionLike {
  id: string;
  name: string;
  listRule?: string | null;
  viewRule?: string | null;
  createRule?: string | null;
  updateRule?: string | null;
  deleteRule?: string | null;
  fields?: Array<Record<string, unknown>>;
  indexes?: string[];
}

export interface ReconcileResult {
  changed: boolean;
  warnings: string[];
  payload: Record<string, unknown>;
}

/**
 * Resolves relational `collectionId` targets and merges an existing PocketBase collection
 * schema idempotently so repeated runs add new fields, bounds, indexes, and rules safely.
 */
export function reconcileCollectionSchema(
  schema: SchemaCollectionDef,
  collectionIdByName: Map<string, string>,
  existing?: ExistingCollectionLike,
): ReconcileResult {
  const warnings: string[] = [];
  const incompatibleFields = new Set<string>();

  const resolvedFields = schema.fields.map((field) => {
    const { targetCollection, ...rest } = field;
    if (!targetCollection) return rest;
    const targetId = collectionIdByName.get(targetCollection);
    if (!targetId) {
      throw new Error(`Target collection "${targetCollection}" belum dibuat sebelum "${schema.name}.${field.name}".`);
    }
    return { ...rest, collectionId: targetId };
  });

  if (!existing) {
    return {
      changed: true,
      warnings,
      payload: {
        name: schema.name,
        type: schema.type,
        listRule: schema.listRule,
        viewRule: schema.viewRule,
        createRule: schema.createRule,
        updateRule: schema.updateRule,
        deleteRule: schema.deleteRule,
        fields: resolvedFields,
        indexes: schema.indexes ?? [],
      },
    };
  }

  const existingFields = existing.fields ?? [];
  const existingByName = new Map(existingFields.map((f) => [String(f.name), f]));
  const schemaNames = new Set(resolvedFields.map((f) => String(f.name)));

  const mergedFields: Array<Record<string, unknown>> = existingFields.filter(
    (f) => f.system === true || !schemaNames.has(String(f.name)),
  );

  for (const field of resolvedFields) {
    const cur = existingByName.get(String(field.name));
    if (!cur) {
      mergedFields.push(field);
    } else if (cur.type !== field.type) {
      incompatibleFields.add(String(field.name));
      warnings.push(
        `Field "${schema.name}.${field.name}" di server bertipe "${cur.type}" (diharapkan "${field.type}"); dipertahankan agar data lama tidak hilang.`,
      );
      mergedFields.push(cur);
    } else {
      mergedFields.push({ ...cur, ...field, id: cur.id });
    }
  }

  const legacyMsgRuleRisk = schema.name === 'ticket_messages' && incompatibleFields.has('ticket_id');
  const legacyTicketRuleRisk = schema.name === 'tickets' && incompatibleFields.has('requester_id');
  const safeTicketCreateRule =
    legacyTicketRuleRisk && schema.createRule
      ? schema.createRule.replace('requester_id.app_slug = @request.body.app_id && requester_id.external_uid = @request.body.requester_uid && ', '')
      : schema.createRule;
  const targetRules = {
    listRule: legacyMsgRuleRisk ? (existing.listRule ?? null) : schema.listRule,
    viewRule: legacyMsgRuleRisk ? (existing.viewRule ?? null) : schema.viewRule,
    createRule: legacyMsgRuleRisk ? (existing.createRule ?? null) : safeTicketCreateRule,
    updateRule: schema.updateRule,
    deleteRule: schema.deleteRule,
  };
  if (legacyMsgRuleRisk) {
    warnings.push(
      'Rule traversal ticket_messages.ticket_id dilewati karena kolom ticket_id di DB masih bertipe text.',
    );
  }

  const existingIndexes = existing.indexes ?? [];
  const mergedIndexes = [...existingIndexes];
  for (const idx of schema.indexes ?? []) {
    if (!mergedIndexes.includes(idx)) mergedIndexes.push(idx);
  }

  const rulesChanged =
    (existing.listRule ?? null) !== targetRules.listRule ||
    (existing.viewRule ?? null) !== targetRules.viewRule ||
    (existing.createRule ?? null) !== targetRules.createRule ||
    (existing.updateRule ?? null) !== targetRules.updateRule ||
    (existing.deleteRule ?? null) !== targetRules.deleteRule;

  const indexesChanged = mergedIndexes.length !== existingIndexes.length;

  const fieldsChanged = resolvedFields.some((target) => {
    const cur = existingByName.get(String(target.name));
    if (!cur) return true;
    if (cur.type !== target.type) return false;
    return Object.entries(target).some(
      ([k, v]) => JSON.stringify(cur[k]) !== JSON.stringify(v),
    );
  });

  return {
    changed: rulesChanged || indexesChanged || fieldsChanged,
    warnings,
    payload: {
      ...targetRules,
      fields: mergedFields,
      indexes: mergedIndexes,
    },
  };
}
