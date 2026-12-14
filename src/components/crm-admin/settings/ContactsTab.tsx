import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Copy, ExternalLink, KeyRound, Search, Users, Check } from 'lucide-react';
import { VPS_APPS } from '../../../config/vpsAppsConfig';
import { useCrm } from '../../../context/CrmContext';
import { createHandoffSignature } from '../../../services/crmLogic';
import { AppBadge } from '../../common/AppBadge';
import { useToast } from '../../../context/ToastContext';

export function ContactsTab() {
  const { data, settings, formatRelTime } = useCrm();
  const toast = useToast();
  const [selectedApp, setSelectedApp] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const contacts = data.users.filter((u) => u.systemRole === 'requester');

  const q = search.trim().toLowerCase();
  const filtered = contacts.filter(
    (c) =>
      (selectedApp === 'all' || c.appId === selectedApp) &&
      (!q ||
        c.name.toLowerCase().includes(q) ||
        c.externalUid.toLowerCase().includes(q) ||
        c.compositeKey.toLowerCase().includes(q) ||
        c.appRole.toLowerCase().includes(q)),
  );

  const totalUserTickets = data.tickets.filter((t) => t.requesterRole !== 'system').length;
  const contactsWithOpenTickets = contacts.filter((c) =>
    data.tickets.some(
      (t) =>
        t.status === 'open' &&
        (t.requesterId === c.id || (t.appId === c.appId && t.requesterUid === c.externalUid)),
    ),
  ).length;

  const handleCopyKey = (key: string) => {
    navigator.clipboard.writeText(key);
    setCopiedId(key);
    toast.success(`ID Komposit disalin: ${key}`);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleOpenPortal = async (c: (typeof contacts)[number]) => {
    const popup = window.open('about:blank', '_blank');
    if (popup) popup.opener = null;

    const qs = new URLSearchParams({
      app: c.appId,
      uid: c.externalUid,
      name: c.name,
      role: c.appRole,
      ...(c.lastSeenUrl ? { from_url: c.lastSeenUrl } : {}),
    });

    if (settings.enforceHandoffSignatures && settings.handoffSecret) {
      const ts = Math.floor(Date.now() / 1000);
      const sig = await createHandoffSignature(c.appId, c.externalUid, ts, settings.handoffSecret);
      qs.set('ts', String(ts));
      qs.set('sig', sig);
    }

    const base = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '');
    const targetUrl = `${base}/handoff?${qs.toString()}`;
    if (popup) {
      popup.location.href = targetUrl;
    } else {
      window.location.href = targetUrl;
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-ink">Kontak Pelapor</h2>
          <p className="text-xs text-ink-muted mt-0.5">
            Daftar seluruh identitas pengguna yang terdaftar secara otomatis via SSO Handoff dari 7 aplikasi VPS.
          </p>
        </div>
      </div>

      {/* KPI Stats Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-line bg-panel p-4 shadow-card hover:border-line-strong transition-all duration-150">
          <div className="flex items-center justify-between text-xs text-ink-muted">
            <span>Total Pelapor Terdaftar</span>
            <Users className="h-4 w-4 text-ink-muted" />
          </div>
          <div className="mt-1 text-2xl font-bold tracking-tight text-ink tabular-nums">
            {contacts.length}
          </div>
        </div>

        <div className="rounded-xl border border-line bg-panel p-4 shadow-card hover:border-line-strong transition-all duration-150">
          <div className="flex items-center justify-between text-xs text-ink-muted">
            <span>Total Tiket Terhubung</span>
            <KeyRound className="h-4 w-4 text-ink-muted" />
          </div>
          <div className="mt-1 text-2xl font-bold tracking-tight text-ink tabular-nums">
            {totalUserTickets}
          </div>
        </div>

        <div className="rounded-xl border border-line bg-panel p-4 shadow-card hover:border-line-strong transition-all duration-150">
          <div className="flex items-center justify-between text-xs text-ink-muted">
            <span>Pelapor Bertiket Baru</span>
            <span className="h-2 w-2 rounded-full bg-red-500" />
          </div>
          <div className="mt-1 text-2xl font-bold tracking-tight text-red-500 tabular-nums">
            {contactsWithOpenTickets}
          </div>
        </div>
      </div>

      {/* Filter and Search */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nama, UID eksternal, ID komposit, peran..."
            className="w-full rounded-lg border border-line bg-panel py-1.5 pl-9 pr-3 text-xs text-ink placeholder:text-ink-faint focus:border-ink focus:outline-none transition-colors"
          />
        </div>

        <select
          value={selectedApp}
          onChange={(e) => setSelectedApp(e.target.value)}
          className="rounded-lg border border-line bg-panel px-3 py-1.5 text-xs text-ink focus:border-ink focus:outline-none transition-colors"
        >
          <option value="all">Semua Aplikasi ({contacts.length})</option>
          {VPS_APPS.map((a) => {
            const count = contacts.filter((c) => c.appId === a.id).length;
            return (
              <option key={a.id} value={a.id}>
                {a.name} ({count})
              </option>
            );
          })}
        </select>
      </div>

      {/* Contacts Table */}
      <div className="overflow-x-auto rounded-xl border border-line bg-panel shadow-card">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-line bg-subtle/50 text-[11px] font-semibold text-ink-muted">
            <tr>
              <th className="px-4 py-3">Pelapor</th>
              <th className="px-4 py-3">Aplikasi Asal</th>
              <th className="px-4 py-3">ID Komposit</th>
              <th className="px-4 py-3">Peran Aplikasi</th>
              <th className="px-4 py-3">Aktivitas Terakhir</th>
              <th className="px-4 py-3 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line/60">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-xs text-ink-muted">
                  Tidak ada kontak pelapor yang sesuai filter.
                </td>
              </tr>
            ) : (
              filtered.map((c) => {
                const userTickets = data.tickets.filter(
                  (t) =>
                    t.requesterId === c.id ||
                    (t.appId === c.appId && t.requesterUid === c.externalUid),
                );
                const openCount = userTickets.filter((t) => t.status === 'open').length;

                return (
                  <tr key={c.id} className="hover:bg-subtle/30 transition-colors">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-ink">{c.name}</div>
                      <div className="font-mono text-[11px] text-ink-muted">
                        UID: {c.externalUid}
                      </div>
                    </td>

                    <td className="px-4 py-3">
                      <AppBadge appId={c.appId} />
                    </td>

                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => handleCopyKey(c.compositeKey)}
                        className="group inline-flex items-center gap-1.5 rounded-md bg-subtle px-2 py-1 font-mono text-[11px] text-ink hover:bg-line transition-all active:scale-95"
                        title="Klik untuk menyalin"
                      >
                        <span className="truncate max-w-[150px]">{c.compositeKey}</span>
                        {copiedId === c.compositeKey ? (
                          <Check className="h-3 w-3 text-emerald-600 shrink-0" />
                        ) : (
                          <Copy className="h-3 w-3 text-ink-muted group-hover:text-ink shrink-0" />
                        )}
                      </button>
                    </td>

                    <td className="px-4 py-3 text-ink-muted">
                      {c.appRole}
                    </td>

                    <td className="px-4 py-3 text-[11px] text-ink-muted tabular-nums">
                      {formatRelTime(c.lastActiveAt)}
                    </td>

                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-2">
                        {openCount > 0 && (
                          <span className="rounded-full bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20 px-2 py-0.5 text-[10px] font-semibold tabular-nums shadow-xs">
                            {openCount} baru
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleOpenPortal(c)}
                          className="inline-flex items-center gap-1 rounded-md border border-line bg-subtle px-2 py-1 text-[11px] font-semibold text-ink hover:bg-line transition-all active:scale-95"
                          title="Buka portal sebagai pelapor ini"
                        >
                          <span>Portal</span>
                          <ExternalLink className="h-3 w-3" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
