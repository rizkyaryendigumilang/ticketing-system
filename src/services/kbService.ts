import { KB_ARTICLES } from '../config/knowledgeBaseData.ts';
import type { KbArticle } from '../types/crm';
import { newId } from './crmLogic.ts';
import { logAuditEvent } from './auditLogService.ts';
import { enqueueAdminSync, getOutbox, type Item } from './storageService.ts';

const KB_KEY = 'vps-crm:kb_articles:v1';

function hasLocalStorage(): boolean {
  try {
    return typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function';
  } catch {
    return false;
  }
}

function readKb(): KbArticle[] {
  try {
    if (!hasLocalStorage()) return [...KB_ARTICLES];
    const raw = localStorage.getItem(KB_KEY);
    if (!raw) return [...KB_ARTICLES];
    const parsed = JSON.parse(raw) as KbArticle[];
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : [...KB_ARTICLES];
  } catch {
    return [...KB_ARTICLES];
  }
}

function writeKb(list: KbArticle[]): void {
  try {
    if (hasLocalStorage()) {
      localStorage.setItem(KB_KEY, JSON.stringify(list));
    }
  } catch {
    // Ignore storage quota errors
  }
}

let kbCache: KbArticle[] = readKb();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

export function getKbArticles(): KbArticle[] {
  return kbCache;
}

export function subscribeKb(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function upsertKbArticle(
  input: Omit<KbArticle, 'id' | 'updatedAt'> & { id?: string },
  actor?: { id: string; name: string },
): KbArticle {
  const cleanSteps = input.steps.map((s) => s.trim()).filter(Boolean);
  const article: KbArticle = {
    id: input.id || `kb-${newId()}`,
    appId: input.appId.trim() || 'global',
    title: input.title.trim(),
    summary: input.summary.trim(),
    steps: cleanSteps.length ? cleanSteps : ['Hubungi tim support jika kendala berlanjut.'],
    updatedAt: new Date().toISOString(),
  };

  const exists = kbCache.some((a) => a.id === article.id);
  kbCache = exists ? kbCache.map((a) => (a.id === article.id ? article : a)) : [article, ...kbCache];
  writeKb(kbCache);
  enqueueAdminSync('kb_articles', article as unknown as Item);

  logAuditEvent({
    actorId: actor?.id ?? 'admin',
    actorName: actor?.name ?? 'Superadmin',
    actorRole: 'admin',
    action: 'settings_change',
    target: article.title,
    details: `${exists ? 'Memperbarui' : 'Menambahkan'} artikel Knowledge Base (${article.appId}): "${article.title}".`,
  });

  notify();
  return article;
}

export function deleteKbArticle(id: string, actor?: { id: string; name: string }): boolean {
  const existing = kbCache.find((a) => a.id === id);
  if (!existing) return false;
  kbCache = kbCache.filter((a) => a.id !== id);
  writeKb(kbCache);
  enqueueAdminSync('kb_articles', { id }, 'delete');

  logAuditEvent({
    actorId: actor?.id ?? 'admin',
    actorName: actor?.name ?? 'Superadmin',
    actorRole: 'admin',
    action: 'settings_change',
    target: existing.title,
    details: `Menghapus artikel Knowledge Base "${existing.title}".`,
  });

  notify();
  return true;
}

export function applyRemoteKbArticles(remote: KbArticle[]): void {
  let list = [...remote];
  for (const op of getOutbox()) {
    if (op.collection !== 'kb_articles') continue;
    if (op.action === 'delete') list = list.filter((a) => a.id !== op.item.id);
    else list = [...list.filter((a) => a.id !== op.item.id), op.item as unknown as KbArticle];
  }
  kbCache = list.length > 0 ? list : [...KB_ARTICLES];
  writeKb(kbCache);
  notify();
}
