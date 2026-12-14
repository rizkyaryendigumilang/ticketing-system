// Ticket actions. Each one writes to the local store immediately and queues the change for PocketBase.
import { getApp, STATUS_LABEL, PRIORITY_LABEL } from '../config/vpsAppsConfig.ts';
import { describeDevice, newId, nextTicketNumber, safeHttpUrl, statusAfterRequesterReply } from './crmLogic.ts';
import { sanitizeTicketInput } from './sanitizer.ts';
import { logAuditEvent } from './auditLogService.ts';
import { saveRecord } from './pbClient.ts';
import { getData } from './storageService.ts';
import type { CrmUser, Ticket, TicketCategory, TicketMessage, TicketPriority, TicketStatus } from '../types/crm';

/** Who performs an action. Admin actions need a PocketBase superuser session to sync. */
export interface Actor {
  id: string;
  name: string;
  role: 'admin' | 'requester';
}

const now = () => new Date().toISOString();

function postMessage(
  ticketId: string,
  actor: Actor | 'system',
  body: string,
  extra: Partial<TicketMessage> = {},
  asAdminOverride?: boolean,
) {
  const sender =
    actor === 'system'
      ? { senderId: 'system', senderName: 'Sistem', senderRole: 'system' as const }
      : { senderId: actor.id, senderName: actor.name, senderRole: actor.role };
  const cleanBody = sanitizeTicketInput(body);
  const resolvedBody = cleanBody || ((extra.attachments?.length ?? 0) > 0 ? '[Lampiran]' : '');
  const asAdmin = asAdminOverride ?? (actor !== 'system' && actor.role === 'admin');
  const message: TicketMessage = {
    id: newId(),
    ticketId,
    ...sender,
    body: resolvedBody,
    attachments: [],
    isInternalNote: false,
    createdAt: now(),
    ...extra,
  };
  saveRecord('ticket_messages', message, undefined, asAdmin);
}

function patchTicket(ticket: Ticket, patch: Partial<Ticket>, actor: Actor) {
  const current = getData().tickets.find((t) => t.id === ticket.id) ?? ticket;
  const full = { ...patch, updatedAt: now() };
  saveRecord('tickets', { ...current, ...full }, full, actor.role === 'admin');
}

export interface NewTicketInput {
  subject: string;
  description: string;
  category: TicketCategory;
  priority: TicketPriority;
  sourcePageUrl?: string;
  attachments: string[];
}

export function createTicket(user: CrmUser, input: NewTicketInput): Ticket {
  const dynamicApp = getData().apps.find((a) => a.id === user.appId);
  const prefix = dynamicApp?.prefix ?? getApp(user.appId)?.prefix ?? 'TKT';
  const ts = now();
  const ticket: Ticket = {
    id: newId(),
    ticketNumber: nextTicketNumber(prefix, getData().tickets.map((t) => t.ticketNumber)),
    appId: user.appId,
    requesterId: user.id,
    requesterName: user.name,
    requesterUid: user.externalUid,
    requesterRole: user.appRole,
    subject: sanitizeTicketInput(input.subject || 'Laporan Kendala Baru'),
    description: sanitizeTicketInput(input.description || input.subject || 'Tidak ada deskripsi tambahan.'),
    category: input.category,
    priority: input.priority,
    status: 'open',
    sourcePageUrl: safeHttpUrl(input.sourcePageUrl),
    deviceInfo: typeof navigator !== 'undefined' && navigator.userAgent ? describeDevice(navigator.userAgent) : undefined,
    attachments: input.attachments,
    createdAt: ts,
    updatedAt: ts,
  };
  saveRecord('tickets', ticket);
  return ticket;
}

/** Admin edits from the properties panel, the inbox table, Kanban board, and quick peek drawer. */
export function changeTicket(
  ticket: Ticket,
  patch: Partial<Pick<Ticket, 'status' | 'priority' | 'category' | 'tags'>>,
  actor: Actor,
  options: { skipAuditLog?: boolean } = {},
) {
  const statusChanged = patch.status && patch.status !== ticket.status;
  const priorityChanged = patch.priority && patch.priority !== ticket.priority;
  const isAdmin = actor.role === 'admin';
  patchTicket(ticket, statusChanged && patch.status === 'solved' ? { ...patch, solvedAt: now() } : patch, actor);

  if (statusChanged && priorityChanged) {
    postMessage(
      ticket.id,
      'system',
      `${actor.name} mengubah status ke ${STATUS_LABEL[patch.status!]} dan prioritas ke ${PRIORITY_LABEL[patch.priority!]}.`,
      {},
      isAdmin,
    );
    if (isAdmin && !options.skipAuditLog) {
      logAuditEvent({
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        action: 'ticket_status_change',
        target: ticket.ticketNumber,
        details: `${actor.name} mengubah status ${ticket.ticketNumber} ke ${STATUS_LABEL[patch.status!]} dan prioritas ke ${PRIORITY_LABEL[patch.priority!]}.`,
      });
    }
  } else if (statusChanged) {
    postMessage(ticket.id, 'system', `${actor.name} mengubah status ke ${STATUS_LABEL[patch.status!]}.`, {}, isAdmin);
    if (isAdmin && !options.skipAuditLog) {
      logAuditEvent({
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        action: 'ticket_status_change',
        target: ticket.ticketNumber,
        details: `${actor.name} mengubah status ${ticket.ticketNumber} ke ${STATUS_LABEL[patch.status!]}.`,
      });
    }
  } else if (priorityChanged) {
    postMessage(ticket.id, 'system', `${actor.name} mengubah prioritas ke ${PRIORITY_LABEL[patch.priority!]}.`, {}, isAdmin);
    if (isAdmin && !options.skipAuditLog) {
      logAuditEvent({
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        action: 'ticket_priority_change',
        target: ticket.ticketNumber,
        details: `${actor.name} mengubah prioritas ${ticket.ticketNumber} ke ${PRIORITY_LABEL[patch.priority!]}.`,
      });
    }
  }
}

/** Assigns or reassigns a ticket to a support agent. */
export function assignTicket(
  ticket: Ticket,
  assignee: { id?: string; name?: string; role?: string } | null,
  actor: Actor,
) {
  const patch = {
    assignedTo: assignee?.id || undefined,
    assignedToName: assignee?.name || undefined,
    assignedToRole: assignee?.role || undefined,
  };
  patchTicket(ticket, patch, actor);
  const logMsg = assignee?.name
    ? `${actor.name} menugaskan tiket ke ${assignee.name}.`
    : `${actor.name} membatalkan penugasan tiket.`;
  postMessage(ticket.id, 'system', logMsg, {}, actor.role === 'admin');
  if (actor.role === 'admin') {
    logAuditEvent({
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      action: 'ticket_assignment',
      target: ticket.ticketNumber,
      details: assignee?.name
        ? `${actor.name} menugaskan tiket ${ticket.ticketNumber} ke ${assignee.name}.`
        : `${actor.name} membatalkan penugasan tiket ${ticket.ticketNumber}.`,
    });
  }
}

export function replyToTicket(
  ticket: Ticket,
  actor: Actor,
  body: string,
  options: { internal?: boolean; attachments?: string[]; nextStatus?: TicketStatus } = {},
) {
  const internal = actor.role === 'admin' && Boolean(options.internal);
  postMessage(ticket.id, actor, body, { isInternalNote: internal, attachments: options.attachments ?? [] });
  if (internal) return;

  if (actor.role === 'requester') {
    // Guests may only touch a ticket's status, so send an update only when the reply reopens it.
    const status = statusAfterRequesterReply(ticket.status);
    if (status !== ticket.status) patchTicket(ticket, { status }, actor);
    return;
  }
  const status = options.nextStatus ?? ticket.status;
  patchTicket(ticket, status === ticket.status ? {} : { status }, actor);
}

export function solveTicket(ticket: Ticket, actor: Actor, resolution: string, attachments: string[] = []) {
  const cleanRes = sanitizeTicketInput(resolution);
  postMessage(ticket.id, actor, cleanRes, { attachments });
  patchTicket(ticket, { status: 'solved', solvedAt: now(), resolutionSummary: cleanRes }, actor);
  postMessage(ticket.id, 'system', `${actor.name} menyelesaikan tiket ini.`, {}, actor.role === 'admin');
  if (actor.role === 'admin') {
    logAuditEvent({
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      action: 'ticket_resolution',
      target: ticket.ticketNumber,
      details: `${actor.name} menyelesaikan tiket ${ticket.ticketNumber}.`,
    });
  }
}

export function markSolvedByRequester(ticket: Ticket, actor: Actor) {
  patchTicket(ticket, { status: 'solved', solvedAt: now() }, actor);
  postMessage(ticket.id, 'system', `${actor.name} menandai masalah sudah selesai.`);
}

export function submitSatisfactionFeedback(ticket: Ticket, actor: Actor, rating: number, comment?: string) {
  const boundedRating = Math.max(1, Math.min(5, Math.round(rating)));
  const cleanComment = comment ? sanitizeTicketInput(comment) : '';
  patchTicket(
    ticket,
    {
      satisfactionRating: boundedRating,
      satisfactionComment: cleanComment || undefined,
    },
    actor,
  );
  postMessage(
    ticket.id,
    'system',
    `${actor.name} memberi penilaian kepuasan: ${boundedRating}/5 bintang${cleanComment ? ` ("${cleanComment}")` : ''}.`,
  );
}

/** Applies bulk status, priority, or assignee updates across selected tickets cleanly. */
export function bulkUpdateTickets(
  tickets: Ticket[],
  update: {
    status?: TicketStatus;
    priority?: TicketPriority;
    assignee?: { id?: string; name?: string; role?: string } | null;
  },
  actor: Actor,
): number {
  let updatedCount = 0;
  for (const ticket of tickets) {
    if (update.status !== undefined || update.priority !== undefined) {
      changeTicket(ticket, { status: update.status, priority: update.priority }, actor);
    }
    if (update.assignee !== undefined) {
      assignTicket(ticket, update.assignee, actor);
    }
    updatedCount++;
  }
  return updatedCount;
}

/** Merges a duplicate ticket's context & messages into the primary ticket and closes the duplicate. */
export function mergeTickets(
  primaryTicket: Ticket,
  duplicateTicket: Ticket,
  duplicateMessages: TicketMessage[],
  actor: Actor,
): void {
  if (primaryTicket.id === duplicateTicket.id) return;

  const historyLines = duplicateMessages
    .filter((m) => m.senderRole !== 'system')
    .map((m) => `[${m.senderName}]: ${m.body}`)
    .slice(0, 15);

  const summaryBody = [
    `Digabung dari tiket duplikat #${duplicateTicket.ticketNumber} (${duplicateTicket.subject}) oleh ${actor.name}.`,
    `Deskripsi awal: ${duplicateTicket.description}`,
    ...(historyLines.length ? ['Riwayat pesan:', ...historyLines] : []),
  ].join('\n');

  postMessage(primaryTicket.id, actor, summaryBody, {
    isInternalNote: true,
    attachments: duplicateTicket.attachments ?? [],
  });
  postMessage(
    primaryTicket.id,
    'system',
    `${actor.name} menggabungkan tiket duplikat #${duplicateTicket.ticketNumber} ke tiket ini.`,
    {},
    actor.role === 'admin',
  );

  patchTicket(
    duplicateTicket,
    {
      status: 'closed',
      resolutionSummary: `Tiket ditutup dan digabungkan ke #${primaryTicket.ticketNumber}.`,
    },
    actor,
  );
  postMessage(
    duplicateTicket.id,
    'system',
    `${actor.name} menutup & menggabungkan tiket ini ke #${primaryTicket.ticketNumber}.`,
    {},
    actor.role === 'admin',
  );

  if (actor.role === 'admin') {
    logAuditEvent({
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      action: 'ticket_status_change',
      target: duplicateTicket.ticketNumber,
      details: `${actor.name} menggabungkan tiket #${duplicateTicket.ticketNumber} ke #${primaryTicket.ticketNumber}.`,
    });
  }
}
