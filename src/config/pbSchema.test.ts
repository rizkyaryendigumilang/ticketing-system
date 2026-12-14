import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COLLECTIONS,
  FIELD_MAP,
  fromPbRecord,
  pbRecordId,
  reconcileCollectionSchema,
  toPbRecord,
} from './pbSchema.ts';

test('pbSchema: all 14 collections map cleanly between TS models and PocketBase records', () => {
  assert.equal(COLLECTIONS.length, 14);
  assert.ok(COLLECTIONS.some((c) => c.name === 'agents' && c.type === 'auth'));
  assert.ok(COLLECTIONS.some((c) => c.name === 'kb_articles' && c.listRule === ''));
  assert.ok(COLLECTIONS.some((c) => c.name === 'ticket_presence'));
  assert.ok(COLLECTIONS.some((c) => c.name === 'public_config' && c.listRule === '' && c.viewRule === ''));
  const sysCol = COLLECTIONS.find((c) => c.name === 'system_settings')!;
  assert.ok(String(sysCol.listRule).includes('_superusers'));
  assert.ok(String(sysCol.viewRule).includes('agents'));

  const ticketSchema = COLLECTIONS.find((c) => c.name === 'tickets')!;
  assert.ok(ticketSchema.createRule?.includes('requester_id.app_slug = @request.body.app_id'));
  assert.ok(ticketSchema.updateRule?.includes('@request.body.created_at:isset = false'));

  const pubPayload = toPbRecord('public_config', {
    id: 'global_public_config',
    enforceHandoffSignatures: true,
    handoffExpiryMinutes: 10,
    allowedOrigins: ['https://example.com'],
    maintenanceNoticeEnabled: true,
    maintenanceNoticeTitle: 'Pemeliharaan',
  });
  assert.equal(pubPayload.id, pbRecordId('public_config', 'global_public_config'));
  assert.equal(pubPayload.enforce_handoff_signatures, true);
  assert.equal(pubPayload.handoff_expiry_minutes, 10);
  const restoredPub = fromPbRecord('public_config', pubPayload);
  assert.equal(restoredPub.id, 'global_public_config');
  assert.equal(restoredPub.enforceHandoffSignatures, true);
  const ticketPayload = toPbRecord('tickets', {
    id: 'abc123456789012',
    ticketNumber: 'SNK-050',
    tags: ['VIP', 'Urgent'],
    satisfactionRating: 5,
  });
  assert.deepEqual(ticketPayload.tags, ['VIP', 'Urgent']);
  assert.equal(ticketPayload.satisfaction_rating, 5);

  const restoredTicket = fromPbRecord('tickets', ticketPayload);
  assert.deepEqual(restoredTicket.tags, ['VIP', 'Urgent']);
  assert.equal(restoredTicket.satisfactionRating, 5);

  const logPayload = toPbRecord('audit_logs', {
    id: 'log-1731140000-x1y2z',
    timestamp: '2026-12-03 08:00:00.000Z',
    actorId: 'admin',
    actorName: 'Superadmin',
    actorRole: 'superadmin',
    action: 'settings_change',
    target: 'system',
    details: 'Updated SLA threshold',
  });
  assert.equal(logPayload.id, pbRecordId('audit_logs', 'log-1731140000-x1y2z'));
  assert.match(String(logPayload.id), /^[a-z0-9]{15}$/);
  assert.equal(logPayload.client_id, 'log-1731140000-x1y2z');

  const restoredLog = fromPbRecord('audit_logs', logPayload);
  assert.equal(restoredLog.id, 'log-1731140000-x1y2z');
  assert.equal(restoredLog.timestamp, '2026-12-03T08:00:00.000Z');
  assert.ok('allowedOrigins' in FIELD_MAP.system_settings);
  assert.ok('outboundWebhookSecret' in FIELD_MAP.system_settings);
  assert.ok('slaBusinessHoursOnly' in FIELD_MAP.public_config);

  const kbPayload = toPbRecord('kb_articles', {
    id: 'kb-test-01',
    appId: 'snackloop',
    title: 'Cara Reset Printer',
    summary: 'Panduan cepat',
    steps: ['Langkah 1'],
  });
  assert.equal(kbPayload.client_id, 'kb-test-01');
  assert.equal(fromPbRecord('kb_articles', kbPayload).id, 'kb-test-01');
});

test('pbSchema: reconcileCollectionSchema resolves relations and updates existing legacy collections safely', () => {
  const idMap = new Map<string, string>([
    ['apps', 'pbc_apps_0001'],
    ['crm_users', 'pbc_users_002'],
    ['tickets', 'pbc_tkts_0003'],
  ]);

  const msgSchema = COLLECTIONS.find((c) => c.name === 'ticket_messages')!;
  const fresh = reconcileCollectionSchema(msgSchema, idMap);
  assert.equal(fresh.changed, true);
  assert.equal(fresh.warnings.length, 0);
  const freshFields = fresh.payload.fields as Array<Record<string, unknown>>;
  const ticketIdField = freshFields.find((f) => f.name === 'ticket_id')!;
  assert.equal(ticketIdField.type, 'relation');
  assert.equal(ticketIdField.collectionId, 'pbc_tkts_0003');
  assert.equal('targetCollection' in ticketIdField, false);

  // Legacy collection missing tags + index on tickets updates safely while preserving field IDs
  const ticketSchema = COLLECTIONS.find((c) => c.name === 'tickets')!;
  const migratedTickets = reconcileCollectionSchema(ticketSchema, idMap, {
    id: 'pbc_tkts_0003',
    name: 'tickets',
    listRule: '',
    viewRule: '',
    createRule: '',
    updateRule: '',
    deleteRule: null,
    fields: [
      { id: 'sys_id', name: 'id', type: 'text', system: true },
      { id: 'fld_req', name: 'requester_id', type: 'text' },
      { id: 'fld_rate', name: 'satisfaction_rating', type: 'number' },
    ],
    indexes: ['CREATE UNIQUE INDEX idx_tickets_number ON tickets (ticket_number)'],
  });

  assert.equal(migratedTickets.changed, true);
  assert.equal(migratedTickets.warnings.length, 1);
  const migratedFields = migratedTickets.payload.fields as Array<Record<string, unknown>>;
  assert.ok(migratedFields.some((f) => f.name === 'tags' && f.type === 'json'));
  assert.equal(String(migratedTickets.payload.createRule).includes('requester_id.app_slug'), false);
  const ratingField = migratedFields.find((f) => f.name === 'satisfaction_rating')!;
  assert.equal(ratingField.id, 'fld_rate');
  assert.equal(ratingField.min, 1);
  assert.equal(ratingField.max, 5);
  assert.equal(ratingField.onlyInt, true);
});
