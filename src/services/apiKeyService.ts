import { logAuditEvent } from './auditLogService.ts';
import { enqueueAdminSync, getOutbox, type Item } from './storageService.ts';

export type ApiScope = 'tickets:read' | 'tickets:write' | 'kb:read' | 'stats:read';

export interface ApiKeyRecord {
  id: string;
  name: string;
  prefix: string; // First 12 chars: 'vps_live_xxxx'
  maskedKey: string; // 'vps_live_xxxx************************'
  keyHash: string; // Simple hash / stored token for verification
  appId?: string; // If restricted to specific app source
  scopes: ApiScope[];
  createdAt: string;
  lastUsedAt?: string;
  revokedAt?: string;
  isRevoked: boolean;
}

const STORAGE_KEY = 'vps_helpdesk_api_keys';

function hasLocalStorage(): boolean {
  try {
    return typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function';
  } catch {
    return false;
  }
}

let memoryKeys: ApiKeyRecord[] = [];
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

export function subscribeApiKeys(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function getApiKeys(): ApiKeyRecord[] {
  if (hasLocalStorage()) {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return memoryKeys;
    }
  }
  return memoryKeys;
}

function saveApiKeys(keys: ApiKeyRecord[]): void {
  memoryKeys = keys;
  if (hasLocalStorage()) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(keys));
    } catch {
      // Ignore
    }
  }
  notify();
}

export function clearApiKeysLocal(): void {
  memoryKeys = [];
  if (hasLocalStorage()) {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore
    }
  }
  notify();
}

export function applyRemoteApiKeys(remote: ApiKeyRecord[]): void {
  let list = [...remote];
  for (const op of getOutbox()) {
    if (op.collection !== 'api_keys') continue;
    if (op.action === 'delete') list = list.filter((k) => k.id !== op.item.id);
    else list = [...list.filter((k) => k.id !== op.item.id), op.item as unknown as ApiKeyRecord];
  }
  saveApiKeys(list);
}

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

/** Synchronous FIPS 180-4 SHA-256 hex digest so raw API keys are never persisted in plaintext. */
function hashApiKey(rawKey: string): string {
  const bytes = new TextEncoder().encode(rawKey);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    const next = [a, b, c, d, e, f, g, hh];
    for (let i = 0; i < 8; i++) h[i] = (h[i] + next[i]) >>> 0;
  }
  return 'sha256:' + h.map((v) => v.toString(16).padStart(8, '0')).join('');
}

function generateRandomToken(length = 32): string {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let str = '';
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const arr = new Uint8Array(length);
    crypto.getRandomValues(arr);
    for (let i = 0; i < length; i++) {
      str += chars[arr[i] % chars.length];
    }
  } else {
    for (let i = 0; i < length; i++) {
      str += chars[Math.floor(Math.random() * chars.length)];
    }
  }
  return str;
}

export function createApiKey(input: {
  name: string;
  appId?: string;
  scopes: ApiScope[];
  actorName: string;
}): { record: ApiKeyRecord; rawKey: string } {
  const secret = generateRandomToken(32);
  const rawKey = `vps_live_${secret}`;
  const prefix = rawKey.slice(0, 13);
  const maskedKey = `${prefix}${'*'.repeat(24)}`;

  const record: ApiKeyRecord = {
    id: `key_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: input.name.trim() || 'API Key',
    prefix,
    maskedKey,
    keyHash: hashApiKey(rawKey), // Securely stored hash, never plaintext
    appId: input.appId || undefined,
    scopes: input.scopes.length > 0 ? input.scopes : ['tickets:read'],
    createdAt: new Date().toISOString(),
    isRevoked: false,
  };

  const existing = getApiKeys();
  saveApiKeys([record, ...existing]);
  enqueueAdminSync('api_keys', record as unknown as Item);

  logAuditEvent({
    action: 'api_key_created',
    actorId: 'admin',
    actorName: input.actorName,
    actorRole: 'admin',
    target: record.name,
    details: `Kunci API "${record.name}" (${record.prefix}...) berhasil dibuat dengan izin: ${record.scopes.join(', ')}.`,
  });

  return { record, rawKey };
}

export function revokeApiKey(id: string, actorName: string): boolean {
  const keys = getApiKeys();
  const target = keys.find((k) => k.id === id);
  if (!target || target.isRevoked) return false;

  const updatedTarget: ApiKeyRecord = {
    ...target,
    isRevoked: true,
    revokedAt: new Date().toISOString(),
  };
  saveApiKeys(keys.map((k) => (k.id === id ? updatedTarget : k)));
  enqueueAdminSync('api_keys', updatedTarget as unknown as Item, 'upsert', {
    isRevoked: true,
    revokedAt: updatedTarget.revokedAt,
  });

  logAuditEvent({
    action: 'api_key_revoked',
    actorId: 'admin',
    actorName,
    actorRole: 'admin',
    target: target.name,
    details: `Kunci API "${target.name}" (${target.prefix}...) dicabut aksesnya secara permanen.`,
  });

  return true;
}

export function validateApiKey(rawKey: string): { valid: boolean; keyRecord?: ApiKeyRecord } {
  if (!rawKey || !rawKey.startsWith('vps_live_')) return { valid: false };
  const keys = getApiKeys();
  const hashed = hashApiKey(rawKey);
  const found = keys.find((k) => (k.keyHash === hashed || k.keyHash === rawKey) && !k.isRevoked);
  if (!found) return { valid: false };

  found.lastUsedAt = new Date().toISOString();
  saveApiKeys([...keys]);
  return { valid: true, keyRecord: found };
}
