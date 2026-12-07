import { useState } from 'react';
import { CheckCircle2, ChevronRight, FileSpreadsheet, Plus, Search, X } from 'lucide-react';
import { CATEGORY_LABEL } from '../../config/vpsAppsConfig';
import { timeAgo } from '../../services/crmLogic';
import type { Ticket } from '../../types/crm';
import { PriorityBadge } from '../common/PriorityBadge';
import { StatusBadge } from '../common/StatusBadge';
import { useCrm } from '../../context/CrmContext';
import { useToast } from '../../context/ToastContext';
import {
  generateLatestBackup,
  downloadBackupFile,
} from '../../services/backupSyncService';

interface Props {
  tickets: Ticket[];
  onTicketClick: (ticketId: string) => void;
  onCreateNew: () => void;
}

export function UserTicketList({
  tickets,
  onTicketClick,
  onCreateNew,
}: Props) {
  const toast = useToast();
  const { t, categoryLabel, requester } = useCrm();
  const [filter, setFilter] = useState<'all' | 'active' | 'solved'>('all');
  const [search, setSearch] = useState('');
  const [exporting, setExporting] = useState(false);

  const handleExportPersonalCsv = async () => {
    if (!requester) return;
    setExporting(true);
    try {
      const res = await generateLatestBackup({
        scope: 'personal',
        format: 'csv',
        requesterId: requester.externalUid,
        appId: requester.appId,
      });
      downloadBackupFile(res);
      toast.success(`Daftar ${res.count} tiket pribadi Anda berhasil diunduh (CSV).`);
    } catch {
      toast.error('Gagal mengekspor berkas tiket.');
    } finally {
      setExporting(false);
    }
  };

  const q = search.trim().toLowerCase();

  const visible = tickets.filter((t) => {
    // Status tab filter
    if (filter === 'active') {
      if (t.status !== 'open' && t.status !== 'in_progress' && t.status !== 'waiting_on_user') {
        return false;
      }
    } else if (filter === 'solved') {
      if (t.status !== 'solved' && t.status !== 'closed') {
        return false;
      }
    }

    // Search query filter
    if (q) {
      const matchNum = t.ticketNumber.toLowerCase().includes(q);
      const matchSub = t.subject.toLowerCase().includes(q);
      const matchDesc = t.description.toLowerCase().includes(q);
      const matchCat = (CATEGORY_LABEL[t.category] ?? '').toLowerCase().includes(q);
      if (!matchNum && !matchSub && !matchDesc && !matchCat) return false;
    }

    return true;
  });

  const activeCount = tickets.filter(
    (t) => t.status === 'open' || t.status === 'in_progress' || t.status === 'waiting_on_user',
  ).length;

  const solvedCount = tickets.filter(
    (t) => t.status === 'solved' || t.status === 'closed',
  ).length;

  return (
    <div className="space-y-3.5">
      {/* Search & Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-line bg-panel p-3 shadow-card">
        {/* Filter tabs */}
        <div className="inline-flex rounded-lg border border-line bg-subtle/80 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`rounded-md px-3 py-1 font-medium transition-all ${
              filter === 'all' ? 'bg-ink text-canvas font-semibold shadow-xs' : 'text-ink-muted hover:text-ink'
            }`}
          >
            {t('tickets.filterAllStatus')} ({tickets.length})
          </button>
          <button
            type="button"
            onClick={() => setFilter('active')}
            className={`rounded-md px-3 py-1 font-medium transition-all ${
              filter === 'active' ? 'bg-ink text-canvas font-semibold shadow-xs' : 'text-ink-muted hover:text-ink'
            }`}
          >
            {t('dash.inProgress')} ({activeCount})
          </button>
          <button
            type="button"
            onClick={() => setFilter('solved')}
            className={`rounded-md px-3 py-1 font-medium transition-all ${
              filter === 'solved' ? 'bg-ink text-canvas font-semibold shadow-xs' : 'text-ink-muted hover:text-ink'
            }`}
          >
            {t('status.solved')} ({solvedCount})
          </button>
        </div>

        {/* Search bar */}
        <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('tickets.searchPlaceholder')}
            className="w-full rounded-lg border border-line bg-panel py-1.5 pl-8 pr-7 text-xs text-ink placeholder:text-ink-faint shadow-xs focus:border-ink focus:ring-2 focus:ring-ink/5 focus:outline-none transition-all"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-faint hover:text-ink"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>

        {/* Personal CSV Export Button */}
        <button
          type="button"
          onClick={handleExportPersonalCsv}
          disabled={tickets.length === 0 || exporting}
          className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-panel px-3 py-1.5 text-xs font-medium text-ink shadow-xs hover:border-line-strong hover:bg-subtle active:scale-95 disabled:opacity-40 transition-all"
          title="Ekspor seluruh daftar tiket pribadi saya ke berkas CSV"
        >
          <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
          <span className="hidden sm:inline">Ekspor CSV Tiket Saya</span>
          <span className="sm:hidden">CSV</span>
        </button>
      </div>

      {/* Active Filter Chips Bar */}
      {(filter !== 'all' || search.trim() !== '') && (
        <div className="flex flex-wrap items-center gap-1.5 px-1 text-xs">
          <span className="text-[11px] font-medium text-ink-muted">Filter Aktif:</span>

          {search.trim() !== '' && (
            <span className="inline-flex items-center gap-1 rounded-full border border-line bg-panel px-2.5 py-0.5 text-[11px] font-medium text-ink shadow-xs">
              <span className="text-ink-muted">Pencarian:</span> "{search.trim()}"
              <button
                type="button"
                onClick={() => setSearch('')}
                className="ml-0.5 rounded-full p-0.5 text-ink-muted hover:bg-subtle hover:text-ink transition-colors"
                title="Hapus pencarian"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          )}

          {filter !== 'all' && (
            <span className="inline-flex items-center gap-1 rounded-full border border-line bg-panel px-2.5 py-0.5 text-[11px] font-medium text-ink shadow-xs">
              <span className="text-ink-muted">Status:</span>{' '}
              {filter === 'active' ? t('dash.inProgress') : t('status.solved')}
              <button
                type="button"
                onClick={() => setFilter('all')}
                className="ml-0.5 rounded-full p-0.5 text-ink-muted hover:bg-subtle hover:text-ink transition-colors"
                title="Tampilkan semua status"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          )}

          <button
            type="button"
            onClick={() => {
              setFilter('all');
              setSearch('');
            }}
            className="ml-auto text-[11px] font-medium text-rose-600 hover:text-rose-700 underline"
          >
            Reset Semua Filter
          </button>
        </div>
      )}

      {/* Ticket List Cards */}
      {visible.length === 0 ? (
        <div className="rounded-2xl border border-line bg-panel px-6 py-12 text-center shadow-card">
          <p className="text-sm font-semibold text-ink">
            {search || filter !== 'all'
              ? 'Tidak ada tiket yang cocok dengan filter aktif.'
              : 'Belum ada tiket laporan pada kategori ini.'}
          </p>
          <p className="mt-1 text-xs text-ink-muted">
            {search || filter !== 'all'
              ? 'Coba ganti kata kunci atau bersihkan filter pencarian.'
              : 'Ada kendala di aplikasi? Buat laporan tiket baru agar tim support dapat segera mengecek dan membantu penyelesaiannya.'}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            {(search || filter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setFilter('all');
                  setSearch('');
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-panel px-3.5 py-1.5 text-xs font-semibold text-ink shadow-xs hover:bg-subtle transition-all"
              >
                <X className="h-3 w-3" />
                Reset Filter
              </button>
            )}
            <button
              type="button"
              onClick={onCreateNew}
              className="inline-flex items-center gap-1.5 rounded-lg bg-ink px-4 py-2 text-xs font-semibold text-canvas shadow-xs hover:opacity-90 active:scale-95 transition-all"
            >
              <Plus className="h-3.5 w-3.5" />
              Buat Tiket Laporan Baru
            </button>
          </div>
        </div>
      ) : (
        <div className="divide-y divide-line/70 rounded-2xl border border-line bg-panel shadow-card overflow-hidden">
          {visible.map((ticket) => (
            <div
              key={ticket.id}
              onClick={() => onTicketClick(ticket.id)}
              className="content-auto flex flex-col sm:flex-row cursor-pointer items-start sm:items-center justify-between gap-3 sm:gap-4 p-4 sm:p-5 transition-colors hover:bg-subtle/50 active:bg-subtle"
            >
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold text-ink">
                    {ticket.ticketNumber}
                  </span>
                  <StatusBadge status={ticket.status} />
                  <PriorityBadge priority={ticket.priority} />
                  <span className="text-xs text-ink-muted">
                    · {categoryLabel(ticket.category)}
                  </span>
                </div>

                <h3 className="text-sm font-semibold text-ink">
                  {ticket.subject}
                </h3>

                <p className="line-clamp-2 text-xs text-ink-muted leading-relaxed font-sans">
                  {ticket.description}
                </p>

                {ticket.resolutionSummary && (
                  <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.04] px-3.5 py-2.5 text-xs text-ink shadow-xs">
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    <div>
                      <span className="font-semibold text-emerald-800 dark:text-emerald-300">Solusi Admin: </span>
                      {ticket.resolutionSummary}
                    </div>
                  </div>
                )}
              </div>

              <div className="flex w-full sm:w-auto items-center justify-between sm:justify-end sm:flex-col sm:items-end gap-2 text-right pt-2 sm:pt-0 border-t sm:border-t-0 border-line/40 shrink-0">
                <span className="text-[11px] sm:text-xs text-ink-muted tabular-nums">
                  {timeAgo(ticket.createdAt)}
                </span>
                <span className="inline-flex items-center gap-0.5 rounded-lg border border-line bg-subtle px-2.5 py-1 text-xs font-medium text-ink shadow-xs hover:border-line-strong hover:bg-panel transition-all active:scale-95">
                  Buka Detail
                  <ChevronRight className="h-3.5 w-3.5" />
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
