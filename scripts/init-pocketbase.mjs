/**
 * Creates or reconciles helpdesk collections in PocketBase and seeds initial data.
 * Usage: npm run pb:init
 *
 * Needs PocketBase >= 0.23 running and a superuser account. Create one with:
 *   ./pocketbase superuser upsert admin@crm.local "Admin@CRM123!"
 * Credentials are read from .env (PB_SUPERUSER_EMAIL / PB_SUPERUSER_PASSWORD).
 */
import crypto from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import PocketBase from 'pocketbase';
import { COLLECTIONS, reconcileCollectionSchema, toPbRecord } from '../src/config/pbSchema.ts';
import { SEED_APPS, buildSeed } from '../src/config/seedData.ts';
import { KB_ARTICLES } from '../src/config/knowledgeBaseData.ts';
import { CANNED_RESPONSES } from '../src/config/vpsAppsConfig.ts';
import { DEFAULT_SETTINGS, PUBLIC_CONFIG_ID, SYSTEM_SETTINGS_ID, extractPublicConfig } from '../src/services/storageService.ts';

const envFile = fileURLToPath(new URL('../.env', import.meta.url));
const env = { ...process.env };
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && env[m[1]] === undefined) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const PB_URL = env.VITE_PB_URL || 'http://127.0.0.1:8090';
const EMAIL = env.PB_SUPERUSER_EMAIL || 'admin@crm.local';
const PASSWORD = env.PB_SUPERUSER_PASSWORD || 'Admin@CRM123!';

const pb = new PocketBase(PB_URL);
pb.autoCancellation(false);

function fail(message, hint) {
  console.error(`\n✗ ${message}`);
  if (hint) console.error(`  ${hint}`);
  process.exit(1);
}

console.log(`PocketBase: ${PB_URL}`);

try {
  await pb.health.check();
} catch {
  fail(`PocketBase tidak bisa dihubungi di ${PB_URL}.`, 'Jalankan dulu: ./pocketbase serve');
}

try {
  await pb.collection('_superusers').authWithPassword(EMAIL, PASSWORD);
  console.log(`✓ Login superuser ${EMAIL}`);
} catch (e) {
  fail(
    `Login superuser ${EMAIL} gagal (${e.status || 'network'}).`,
    `Buat akunnya: ./pocketbase superuser upsert ${EMAIL} "<password>" lalu isi PB_SUPERUSER_EMAIL / PB_SUPERUSER_PASSWORD di .env`,
  );
}

const collectionIds = new Map();

for (const schema of COLLECTIONS) {
  let existing = null;
  try {
    existing = await pb.collections.getOne(schema.name);
    collectionIds.set(schema.name, existing.id);
  } catch (e) {
    if (e.status !== 404) fail(`Gagal mengecek collection ${schema.name}: ${e.message}`);
  }

  const { changed, warnings, payload } = reconcileCollectionSchema(schema, collectionIds, existing ?? undefined);
  for (const warn of warnings) console.warn(`  ! ${warn}`);

  if (!existing) {
    try {
      const created = await pb.collections.create(payload);
      collectionIds.set(schema.name, created.id);
      console.log(`✓ Collection ${schema.name} dibuat`);
    } catch (err) {
      fail(`Gagal membuat collection ${schema.name}: ${JSON.stringify(err.response?.data ?? err.message)}`);
    }
  } else if (changed) {
    try {
      await pb.collections.update(existing.id, payload);
      console.log(`✓ Collection ${schema.name} dimigrasi / diperbarui`);
    } catch (err) {
      fail(`Gagal memperbarui collection ${schema.name}: ${JSON.stringify(err.response?.data ?? err.message)}`);
    }
  } else {
    console.log(`· Collection ${schema.name} sudah mutakhir, dilewati`);
  }
}

async function seedIfEmpty(collection, items, label) {
  const existing = await pb.collection(collection).getList(1, 1);
  if (existing.totalItems > 0) {
    console.log(`· ${collection} sudah berisi ${existing.totalItems} data, seed dilewati`);
    return;
  }
  for (const item of items) {
    try {
      await pb.collection(collection).create(toPbRecord(collection, item));
    } catch (err) {
      console.warn(`  ! ${label(item)}: ${JSON.stringify(err.response?.data ?? err.message)}`);
    }
  }
  console.log(`✓ ${items.length} ${collection} di-seed`);
}

const seed = buildSeed();
const generatedHandoffSecret = env.PB_HANDOFF_SECRET || crypto.randomBytes(32).toString('hex');
const enforceSignatures = env.PB_ENFORCE_HANDOFF === 'true';
const initialSettings = {
  ...DEFAULT_SETTINGS,
  handoffSecret: generatedHandoffSecret,
  enforceHandoffSignatures: enforceSignatures,
};
await seedIfEmpty('apps', SEED_APPS, (a) => a.id);
await seedIfEmpty('system_settings', [{ id: SYSTEM_SETTINGS_ID, ...initialSettings }], () => SYSTEM_SETTINGS_ID);
await seedIfEmpty('public_config', [{ id: PUBLIC_CONFIG_ID, ...extractPublicConfig(initialSettings) }], (c) => c.id);
await seedIfEmpty('canned_responses', CANNED_RESPONSES, (c) => c.id);
await seedIfEmpty('kb_articles', KB_ARTICLES, (k) => k.id);
await seedIfEmpty('crm_users', seed.users, (u) => u.compositeKey);
await seedIfEmpty('tickets', seed.tickets, (t) => t.ticketNumber);
await seedIfEmpty('ticket_messages', seed.messages, (m) => m.id);

console.log('\nSelesai. Opsional: salin pb_hooks/ ke direktori PocketBase VPS untuk webhook, verifikasi HMAC server-side, API key REST, dan cron SLA.');
console.log('Jalankan aplikasi lokal: npm run dev');
