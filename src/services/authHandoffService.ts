// Sessions and SSO handoff. The Superadmin session and the requester session are stored separately,
// so the simulation bar can switch between both views with one click.
import { DEMO_ADMIN, getApp } from '../config/vpsAppsConfig.ts';
import { compositeKeyOf, userIdFor } from './crmLogic.ts';
import { getConnection, pb, resync, saveRecord, setRequesterToken, startSync } from './pbClient.ts';
import { clearAdminSecretsFromSettings, getData } from './storageService.ts';
import { clearApiKeysLocal } from './apiKeyService.ts';
import { clearAuditLogs } from './auditLogService.ts';
import { clearNotifications } from './notificationService.ts';
import { resetTeamToInitial } from './teamService.ts';
import type { CrmUser, HandoffParams } from '../types/crm';

const ADMIN_KEY = 'vps-crm:admin-session';
const REQUESTER_KEY = 'vps-crm:requester-id';

export interface AdminSession {
  id: string;
  name: string;
  email: string;
  role: 'superadmin' | 'supervisor' | 'agent';
  assignedApps: string[];
  authCollection: '_superusers' | 'agents' | 'demo';
  /** 'demo' = signed in while PocketBase was offline; admin changes wait until a real login. */
  mode: 'pocketbase' | 'demo';
}

export function isLocalDemoAllowed(): boolean {
  if (typeof window === 'undefined') return true;
  const host = window.location.hostname;
  return Boolean(
    (typeof import.meta !== 'undefined' && import.meta.env?.DEV) ||
      host === 'localhost' ||
      host === '127.0.0.1',
  );
}

export function getAdminSession(): AdminSession | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(ADMIN_KEY) ?? 'null') as Partial<AdminSession> | null;
    if (!parsed || !parsed.email) return null;
    return {
      id: parsed.id || 'system:admin',
      name: parsed.name || 'Superadmin',
      email: parsed.email,
      role: parsed.role || 'superadmin',
      assignedApps: Array.isArray(parsed.assignedApps) && parsed.assignedApps.length ? parsed.assignedApps : ['all'],
      authCollection: parsed.authCollection || (parsed.mode === 'demo' ? 'demo' : '_superusers'),
      mode: parsed.mode || 'pocketbase',
    };
  } catch {
    return null;
  }
}

export const getRequesterId = () => localStorage.getItem(REQUESTER_KEY);

export async function loginAdmin(email: string, password: string): Promise<AdminSession> {
  await startSync();
  const cleanEmail = email.trim().toLowerCase();
  let session: AdminSession;
  if (getConnection() === 'online') {
    try {
      const auth = await pb.collection('_superusers').authWithPassword(cleanEmail, password);
      session = {
        id: auth.record?.id || 'system:admin',
        name: String(auth.record?.name || 'Superadmin'),
        email: cleanEmail,
        role: 'superadmin',
        assignedApps: ['all'],
        authCollection: '_superusers',
        mode: 'pocketbase',
      };
    } catch {
      try {
        const agentAuth = await pb.collection('agents').authWithPassword(cleanEmail, password);
        const rec = agentAuth.record;
        if (rec?.status === 'suspended') {
          pb.authStore.clear();
          throw new Error('Akun agen Anda sedang dinonaktifkan (suspended). Hubungi Superadmin.');
        }
        const role = rec?.role === 'superadmin' || rec?.role === 'supervisor' ? rec.role : 'agent';
        const apps = Array.isArray(rec?.assigned_apps) && rec.assigned_apps.length ? rec.assigned_apps : ['all'];
        session = {
          id: rec.id,
          name: String(rec.name || cleanEmail),
          email: cleanEmail,
          role,
          assignedApps: apps,
          authCollection: 'agents',
          mode: 'pocketbase',
        };
      } catch (agentErr) {
        if (agentErr instanceof Error && agentErr.message.includes('suspended')) throw agentErr;
        throw new Error('Email atau kata sandi akun tim/superuser PocketBase salah.');
      }
    }
  } else {
    if (!isLocalDemoAllowed()) {
      throw new Error('Server PocketBase tidak terjangkau. Login offline dinonaktifkan pada lingkungan produksi.');
    }
    if (cleanEmail !== DEMO_ADMIN.email || password !== DEMO_ADMIN.password) {
      throw new Error(`PocketBase belum aktif. Mode demo hanya menerima ${DEMO_ADMIN.email} dengan kata sandi demo.`);
    }
    session = {
      id: 'system:admin',
      name: 'Superadmin',
      email: cleanEmail,
      role: 'superadmin',
      assignedApps: ['all'],
      authCollection: 'demo',
      mode: 'demo',
    };
  }
  localStorage.setItem(ADMIN_KEY, JSON.stringify(session));
  return session;
}

export function logoutAdmin() {
  const session = getAdminSession();
  pb.authStore.clear();
  localStorage.removeItem(ADMIN_KEY);
  clearAdminSecretsFromSettings();
  clearApiKeysLocal();
  if (session?.mode === 'pocketbase') {
    clearAuditLogs();
    clearNotifications();
    resetTeamToInitial();
  }
}

export function updateAdminProfileName(name: string): AdminSession | null {
  const current = getAdminSession();
  if (!current) return null;
  const trimmed = name.trim();
  if (!trimmed) return current;
  const next: AdminSession = { ...current, name: trimmed };
  localStorage.setItem(ADMIN_KEY, JSON.stringify(next));
  if (current.authCollection === 'agents' && current.mode === 'pocketbase' && pb.authStore.isValid && getConnection() === 'online') {
    void pb.collection('agents').update(current.id, { name: trimmed }).catch(() => {});
  }
  return next;
}

export async function changeAdminPassword(oldPassword: string, newPassword: string): Promise<void> {
  const session = getAdminSession();
  const recordId = pb.authStore.record?.id;
  if (!session || session.mode !== 'pocketbase' || !pb.authStore.isValid || !recordId || getConnection() !== 'online') {
    throw new Error('Kata sandi hanya dapat diubah saat terhubung ke server PocketBase.');
  }
  const targetCollection = session.authCollection === 'agents' ? 'agents' : '_superusers';
  await pb.collection(targetCollection).update(recordId, {
    oldPassword,
    password: newPassword,
    passwordConfirm: newPassword,
  });
}

/** Just-in-time provisioning: find the user by "{app}:{uid}", create it if missing, then sign in. */
export async function handoff(params: HandoffParams, requesterToken?: string): Promise<CrmUser> {
  if (requesterToken !== undefined) {
    setRequesterToken(requesterToken || null);
  }
  await startSync(); // load initial server state before checking or provisioning user
  const compositeKey = compositeKeyOf(params.app, params.uid);
  const existing = getData().users.find((u) => u.compositeKey === compositeKey);
  const lastSeenUrl = params.fromUrl ?? existing?.lastSeenUrl ?? getApp(params.app)?.appUrl;
  const ts = new Date().toISOString();

  let user: CrmUser;
  if (existing) {
    const patch = { name: params.name, appRole: params.role, lastSeenUrl, lastActiveAt: ts };
    user = { ...existing, ...patch };
    saveRecord('crm_users', user, patch);
  } else {
    user = {
      id: userIdFor(compositeKey),
      compositeKey,
      appId: params.app,
      externalUid: params.uid,
      name: params.name,
      email: params.uid.includes('@') ? params.uid : undefined,
      appRole: params.role,
      systemRole: 'requester',
      lastSeenUrl,
      createdAt: ts,
      lastActiveAt: ts,
    };
    saveRecord('crm_users', user);
  }
  localStorage.setItem(REQUESTER_KEY, user.id);
  if (getConnection() === 'online') {
    await resync();
  }
  return user;
}

export function logoutRequester() {
  setRequesterToken(null);
  localStorage.removeItem(REQUESTER_KEY);
}
