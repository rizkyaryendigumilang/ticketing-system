import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApiKey, getApiKeys, hashApiKey, revokeApiKey } from './apiKeyService.ts';

test('createApiKey creates scoped API key with vps_live_ prefix and SHA-256 hash', () => {
  const result = createApiKey({
    name: 'Backend ERP Sync',
    appId: 'snackloop',
    scopes: ['tickets:read', 'tickets:write'],
    actorName: 'Super Admin',
  });

  assert.equal(result.rawKey.startsWith('vps_live_'), true);
  assert.match(result.record.keyHash, /^sha256:[0-9a-f]{64}$/);
  assert.equal(result.record.keyHash, hashApiKey(result.rawKey));
  assert.equal(result.record.name, 'Backend ERP Sync');
  assert.equal(result.record.appId, 'snackloop');
  assert.equal(result.record.scopes.includes('tickets:write'), true);
  assert.equal(result.record.isRevoked, false);

  const keys = getApiKeys();
  assert.equal(keys.some((k) => k.id === result.record.id), true);
});

test('hashApiKey produces deterministic SHA-256 digests and distinguishes inputs', () => {
  const h1 = hashApiKey('vps_live_demo_secret_123');
  const h2 = hashApiKey('vps_live_demo_secret_123');
  const h3 = hashApiKey('vps_live_demo_secret_456');

  assert.match(h1, /^sha256:[0-9a-f]{64}$/);
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
});

test('revokeApiKey revokes active key once and ignores already revoked keys', () => {
  const { record } = createApiKey({
    name: 'Recruiter Service',
    appId: 'recruiter',
    scopes: ['tickets:read'],
    actorName: 'Admin',
  });

  assert.equal(revokeApiKey(record.id, 'Admin'), true);
  const stored = getApiKeys().find((k) => k.id === record.id);
  assert.equal(stored?.isRevoked, true);
  assert.ok(stored?.revokedAt);

  // Second revocation must safely return false
  assert.equal(revokeApiKey(record.id, 'Admin'), false);
});
