/**
 * Real-time agent presence and collision detection service.
 * Tracks which operators are currently viewing or drafting replies on the same ticket.
 * Combines local BroadcastChannel/localStorage with cross-device PocketBase sync callbacks.
 */

export interface AgentPresence {
  ticketId: string;
  actorId: string;
  actorName: string;
  isTyping: boolean;
  lastPing: number;
}

const PRESENCE_STORAGE_KEY = 'helpdesk_agent_presence_v1';
const HEARTBEAT_TTL_MS = 15_000; // Agent considered inactive after 15s without ping
const listeners = new Set<() => void>();
const remotePresence = new Map<string, AgentPresence>();
let presenceTransport: {
  upsert?: (entry: AgentPresence) => void;
  remove?: (ticketId: string, actorId: string) => void;
} = {};

export function registerPresenceTransport(transport: {
  upsert?: (entry: AgentPresence) => void;
  remove?: (ticketId: string, actorId: string) => void;
}) {
  presenceTransport = transport;
}

let channel: BroadcastChannel | null = null;
if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
  try {
    channel = new BroadcastChannel('crm_ticket_presence');
    channel.onmessage = () => {
      notify();
    };
  } catch {
    channel = null;
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === PRESENCE_STORAGE_KEY) {
      notify();
    }
  });
}

function notify() {
  listeners.forEach((fn) => {
    try {
      fn();
    } catch (e) {
      console.error('Error in presence listener', e);
    }
  });
}

function presenceKey(ticketId: string, actorId: string): string {
  return `${ticketId}:${actorId}`;
}

function getStoredPresence(): AgentPresence[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(PRESENCE_STORAGE_KEY);
    if (!raw) return [];
    const list: AgentPresence[] = JSON.parse(raw);
    const now = Date.now();
    return list.filter((p) => now - p.lastPing < HEARTBEAT_TTL_MS);
  } catch {
    return [];
  }
}

function saveStoredPresence(list: AgentPresence[]) {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(PRESENCE_STORAGE_KEY, JSON.stringify(list));
    channel?.postMessage({ type: 'presence_updated' });
    notify();
  } catch {
    // Ignore quota errors
  }
}

export function applyRemotePresence(entries: AgentPresence[]): void {
  const now = Date.now();
  remotePresence.clear();
  for (const entry of entries) {
    if (now - entry.lastPing < HEARTBEAT_TTL_MS) {
      remotePresence.set(presenceKey(entry.ticketId, entry.actorId), entry);
    }
  }
  notify();
}

export function upsertRemotePresence(entry: AgentPresence): void {
  if (Date.now() - entry.lastPing < HEARTBEAT_TTL_MS) {
    remotePresence.set(presenceKey(entry.ticketId, entry.actorId), entry);
  } else {
    remotePresence.delete(presenceKey(entry.ticketId, entry.actorId));
  }
  notify();
}

export function removeRemotePresence(ticketId: string, actorId: string): void {
  if (remotePresence.delete(presenceKey(ticketId, actorId))) {
    notify();
  }
}

export function pingPresence(
  ticketId: string,
  actor: { id: string; name: string },
  isTyping = false,
) {
  const entry: AgentPresence = {
    ticketId,
    actorId: actor.id,
    actorName: actor.name,
    isTyping,
    lastPing: Date.now(),
  };
  const current = getStoredPresence().filter(
    (p) => !(p.ticketId === ticketId && p.actorId === actor.id),
  );
  current.push(entry);
  saveStoredPresence(current);
  presenceTransport.upsert?.(entry);
}

export function leavePresence(ticketId: string, actorId: string) {
  const current = getStoredPresence().filter(
    (p) => !(p.ticketId === ticketId && p.actorId === actorId),
  );
  saveStoredPresence(current);
  remotePresence.delete(presenceKey(ticketId, actorId));
  presenceTransport.remove?.(ticketId, actorId);
}

export function getTicketViewers(
  ticketId: string,
  currentActorId: string,
): AgentPresence[] {
  const now = Date.now();
  const merged = new Map<string, AgentPresence>();
  for (const p of getStoredPresence()) {
    merged.set(presenceKey(p.ticketId, p.actorId), p);
  }
  for (const [k, p] of remotePresence.entries()) {
    if (now - p.lastPing < HEARTBEAT_TTL_MS) {
      const prev = merged.get(k);
      if (!prev || p.lastPing > prev.lastPing) merged.set(k, p);
    } else {
      remotePresence.delete(k);
    }
  }
  return Array.from(merged.values()).filter(
    (p) => p.ticketId === ticketId && p.actorId !== currentActorId && now - p.lastPing < HEARTBEAT_TTL_MS,
  );
}

export function subscribePresence(callback: () => void): () => void {
  listeners.add(callback);
  return () => {
    listeners.delete(callback);
  };
}
