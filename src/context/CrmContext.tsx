import React, { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { getApp, HELPDESK_URL } from '../config/vpsAppsConfig';
import {
  getAdminSession,
  getRequesterId,
  handoff as runHandoff,
  loginAdmin as runLoginAdmin,
  logoutAdmin as runLogoutAdmin,
  logoutRequester as runLogoutRequester,
  updateAdminProfileName as runUpdateAdminProfileName,
  type AdminSession,
} from '../services/authHandoffService';
import { getConnection, hasServerHooks, isRootAdmin, onSyncError, startSync, subscribeConnection, type Connection } from '../services/pbClient';
import { computeTicketSla, isSafePublicWebhookUrl, timeAgo, type SlaInfo, type SlaPolicy } from '../services/crmLogic';

function playNotificationChime() {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(587.33, ctx.currentTime);
    osc.frequency.setValueAtTime(880, ctx.currentTime + 0.08);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.26);
    setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 350);
  } catch {
    // Audio playback blocked before user gesture or unsupported
  }
}
import {
  getCannedList,
  getData,
  getOutbox,
  getSettings,
  resetToSeed,
  saveCannedList,
  saveSettings,
  subscribeStore,
  type CrmData,
  type SystemSettings,
} from '../services/storageService';
import { useToast } from './ToastContext';
import { escapeHtml } from '../services/sanitizer';
const ADMIN_SENDER_ID = 'system:admin';
import { runSlaAutomation } from '../services/slaEscalationService';
import type { Actor } from '../services/ticketCrmService';
import type { AppSource, CannedResponse, CrmUser, HandoffParams, Ticket, TicketCategory, TicketPriority, TicketStatus } from '../types/crm';
import {
  translate,
  type TranslationKey,
  type Language,
  getLocalizedStatus,
  getLocalizedPriority,
  getLocalizedCategory,
} from '../i18n/translations';

interface CrmContextValue {
  data: CrmData;
  connection: Connection;
  /** Admin changes waiting for a PocketBase superuser login. */
  pendingAdminChanges: number;
  admin: AdminSession | null;
  adminActor: Actor;
  requester: CrmUser | null;
  requesterActor: Actor | null;
  settings: SystemSettings;
  updateSettings: (next: SystemSettings) => void;
  lang: Language;
  setLanguage: (lang: Language) => void;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
  statusLabel: (status: TicketStatus) => string;
  priorityLabel: (priority: TicketPriority) => string;
  categoryLabel: (category: TicketCategory) => string;
  formatRelTime: (iso: string) => string;
  ticketSla: (ticket: Ticket) => SlaInfo;
  findApp: (appId?: string) => AppSource | undefined;
  isSuperadminRole: boolean;
  cannedResponses: CannedResponse[];
  updateCannedResponses: (next: CannedResponse[]) => void;
  loginAdmin: (email: string, password: string) => Promise<void>;
  logoutAdmin: () => void;
  updateAdminName: (name: string) => void;
  handoff: (params: HandoffParams, requesterToken?: string) => Promise<CrmUser>;
  logoutRequester: () => void;
  resetDemo: () => void;
  notify: (message: string) => void;
  requestDesktopNotification: () => Promise<NotificationPermission | null>;
}

const CrmContext = createContext<CrmContextValue | null>(null);

export function CrmProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    void startSync();
  }, []);

  const data = useSyncExternalStore(subscribeStore, getData);
  const outbox = useSyncExternalStore(subscribeStore, getOutbox);
  const connection = useSyncExternalStore(subscribeConnection, getConnection);
  const settings = useSyncExternalStore(subscribeStore, getSettings);
  const cannedResponses = useSyncExternalStore(subscribeStore, getCannedList);
  const [admin, setAdmin] = useState(getAdminSession);
  const [requesterId, setRequesterId] = useState(getRequesterId);
  const [minuteTick, setMinuteTick] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setMinuteTick(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  const toast = useToast();

  // Apply UI density preference globally on <html>
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.density = settings.uiDensity || 'comfortable';
    }
  }, [settings.uiDensity]);

  const updateSettings = useCallback((next: SystemSettings) => {
    saveSettings(next);
  }, []);

  const updateCannedResponses = useCallback((next: CannedResponse[]) => {
    saveCannedList(next);
  }, []);

  const notify = useCallback(
    (message: string) => {
      toast.info(message);
    },
    [toast],
  );

  // Hook sync errors from PocketBase client into toast notifications
  useEffect(() => {
    return onSyncError((errMsg) => {
      toast.error(errMsg);
    });
  }, [toast]);

  // Tell the Superadmin when a ticket arrives that was not in the store before (realtime or another tab).
  const knownTickets = useRef<Set<string> | null>(null);
  useEffect(() => {
    const ids = new Set(data.tickets.map((t) => t.id));
    if (knownTickets.current && admin) {
      const fresh = data.tickets.find((t) => !knownTickets.current!.has(t.id) && t.status === 'open');
      if (fresh) {
        const appName = getApp(fresh.appId)?.name ?? fresh.appId;
        notify(`Tiket baru ${fresh.ticketNumber} dari ${appName}: ${fresh.subject}`);
        if (settings.desktopNotificationSound) {
          playNotificationChime();
        }
        if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
          try {
            new Notification(`Tiket Baru ${fresh.ticketNumber} [${appName}]`, {
              body: `${fresh.subject}\nPrioritas: ${fresh.priority.toUpperCase()}`,
            });
          } catch {
            // Notification failed or blocked in non-secure context
          }
        }

        // Browser fallback when pb_hooks server dispatch is not active
        if (!hasServerHooks()) {
          if (settings.telegramEnabled && settings.telegramBotToken && settings.telegramChatId) {
            const isUrgent = fresh.priority === 'urgent' || fresh.priority === 'high';
            if (!settings.notifyOnUrgentOnly || isUrgent) {
              const text = `🚨 <b>TIKET BARU #${escapeHtml(fresh.ticketNumber)}</b>\n` +
                `📱 <b>Aplikasi:</b> ${escapeHtml(appName)}\n` +
                `👤 <b>Pelapor:</b> ${escapeHtml(fresh.requesterName)} (${escapeHtml(fresh.requesterUid)})\n` +
                `⚡ <b>Prioritas:</b> ${escapeHtml(fresh.priority.toUpperCase())}\n` +
                `📝 <b>Subjek:</b> ${escapeHtml(fresh.subject)}\n` +
                `🔗 <a href="${HELPDESK_URL}/admin/tickets/${escapeHtml(fresh.id)}">Buka Meja Kerja CRM</a>`;
              void fetch(`https://api.telegram.org/bot${settings.telegramBotToken}/sendMessage`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ chat_id: settings.telegramChatId, text, parse_mode: 'HTML' }),
              }).catch(() => {});
            }
          }

          const webhookUrl = settings.outboundWebhookEnabled ? isSafePublicWebhookUrl(settings.outboundWebhookUrl) : undefined;
          if (webhookUrl) {
            void fetch(webhookUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                event: 'ticket.created',
                timestamp: new Date().toISOString(),
                ticket: {
                  id: fresh.id,
                  ticketNumber: fresh.ticketNumber,
                  appId: fresh.appId,
                  requesterUid: fresh.requesterUid,
                  requesterName: fresh.requesterName,
                  subject: fresh.subject,
                  priority: fresh.priority,
                  status: fresh.status,
                },
              }),
            }).catch(() => {});
          }
        }
      }
    }
    knownTickets.current = ids;
  }, [data.tickets, admin, notify, settings]);

  // Keep live references in refs to keep 60s interval stable without recreating on every ticket change
  const ticketsRef = useRef(data.tickets);
  ticketsRef.current = data.tickets;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  // SLA Escalation & Auto-close Daemon
  useEffect(() => {
    if (!admin) return;

    const checkAutomation = () => {
      const curSettings = settingsRef.current;
      const autoEscalate = curSettings.autoEscalateSla !== false;
      const autoClose = Boolean(curSettings.autoCloseEnabled);
      if (autoEscalate || autoClose) {
        const thresholdMs = (curSettings.autoCloseDays || 7) * 24 * 60 * 60 * 1000;
        const policy: SlaPolicy = {
          hours: curSettings.slaHours,
          businessHoursOnly: Boolean(curSettings.slaBusinessHoursOnly),
          workStartHour: curSettings.slaWorkStartHour,
          workEndHour: curSettings.slaWorkEndHour,
          workDays: curSettings.slaWorkDays,
          timeZone: curSettings.timezone || 'Asia/Jakarta',
        };
        const result = runSlaAutomation(ticketsRef.current, Date.now(), thresholdMs, {
          autoEscalate,
          autoClose,
          policy,
        });
        if (result.escalatedTicketIds.length > 0) {
          notify(`🚨 ${result.escalatedTicketIds.length} tiket otomatis dieskalasi ke Darurat karena melewati batas SLA.`);
        }
      }
    };

    checkAutomation();
    const interval = setInterval(checkAutomation, 60_000);
    return () => clearInterval(interval);
  }, [admin, notify]);

  const requestDesktopNotification = useCallback(async (): Promise<NotificationPermission | null> => {
    if (typeof window === 'undefined' || !('Notification' in window)) return null;
    try {
      const perm = await Notification.requestPermission();
      if (perm === 'granted') {
        toast.success('Notifikasi desktop aktif untuk tiket baru.');
      }
      return perm;
    } catch {
      return null;
    }
  }, [toast]);

  const requester = data.users.find((u) => u.id === requesterId) ?? null;

  const lang: Language = settings.language ?? 'id';
  const setLanguage = useCallback((nextLang: Language) => {
    saveSettings({ ...settings, language: nextLang });
  }, [settings]);

  const t = useCallback(
    (key: TranslationKey, params?: Record<string, string | number>) => translate(lang, key, params),
    [lang],
  );
  const statusLabel = useCallback((status: TicketStatus) => getLocalizedStatus(lang, status), [lang]);
  const priorityLabel = useCallback((priority: TicketPriority) => getLocalizedPriority(lang, priority), [lang]);
  const categoryLabel = useCallback((category: TicketCategory) => getLocalizedCategory(lang, category), [lang]);
  const formatRelTime = useCallback(
    (iso: string) => timeAgo(iso, minuteTick, settings.timezone || 'Asia/Jakarta', lang === 'en' ? 'en-US' : 'id-ID'),
    [minuteTick, settings.timezone, lang],
  );
  const ticketSla = useCallback(
    (ticket: Ticket) =>
      computeTicketSla(ticket, minuteTick, {
        hours: settings.slaHours,
        businessHoursOnly: Boolean(settings.slaBusinessHoursOnly),
        workStartHour: settings.slaWorkStartHour,
        workEndHour: settings.slaWorkEndHour,
        workDays: settings.slaWorkDays,
        timeZone: settings.timezone || 'Asia/Jakarta',
      }),
    [minuteTick, settings],
  );
  const findApp = useCallback(
    (appId?: string) => (appId ? data.apps.find((a) => a.id === appId) ?? getApp(appId) : undefined),
    [data.apps],
  );

  const isSuperadminRole = admin?.role === 'superadmin' || isRootAdmin();

  const value: CrmContextValue = {
    data,
    connection,
    pendingAdminChanges: outbox.filter((op) => op.asAdmin).length,
    admin,
    adminActor: { id: admin?.id || ADMIN_SENDER_ID, name: admin?.name ?? 'Superadmin', role: 'admin' },
    requester,
    requesterActor: requester ? { id: requester.id, name: requester.name, role: 'requester' } : null,
    settings,
    updateSettings,
    lang,
    setLanguage,
    t,
    statusLabel,
    priorityLabel,
    categoryLabel,
    formatRelTime,
    ticketSla,
    findApp,
    isSuperadminRole,
    cannedResponses,
    updateCannedResponses,
    loginAdmin: useCallback(async (email: string, password: string) => {
      const s = await runLoginAdmin(email, password);
      setAdmin(s);
      if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'default') {
        void Notification.requestPermission();
      }
    }, []),
    logoutAdmin: useCallback(() => {
      runLogoutAdmin();
      setAdmin(null);
    }, []),
    updateAdminName: useCallback((name: string) => {
      const updated = runUpdateAdminProfileName(name);
      if (updated) setAdmin(updated);
    }, []),
    handoff: useCallback(async (params: HandoffParams, requesterToken?: string) => {
      const user = await runHandoff(params, requesterToken);
      setRequesterId(user.id);
      return user;
    }, []),
    logoutRequester: useCallback(() => {
      runLogoutRequester();
      setRequesterId(null);
    }, []),
    resetDemo: useCallback(() => {
      resetToSeed();
      notify('Data demo dikembalikan ke seed awal.');
    }, [notify]),
    notify,
    requestDesktopNotification,
  };

  return (
    <CrmContext.Provider value={value}>
      {children}
    </CrmContext.Provider>
  );
}

export function useCrm(): CrmContextValue {
  const ctx = useContext(CrmContext);
  if (!ctx) throw new Error('useCrm must be used inside CrmProvider');
  return ctx;
}
