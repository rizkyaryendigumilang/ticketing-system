import React, { useState, useEffect, useRef } from 'react';
import { Eye, FileDown, FileJson, Printer, Search, SlidersHorizontal, Tag, X } from 'lucide-react';
import {
  CATEGORY_LABEL,
  PRIORITY_LABEL,
  PRIORITY_ORDER,
  STATUS_LABEL,
  STATUS_ORDER,
  VPS_APPS,
} from '../../config/vpsAppsConfig';
import { downloadTicketsCsv, filterTickets, sortQueue } from '../../services/crmLogic';
import { bulkUpdateTickets } from '../../services/ticketCrmService';
import { getTeamMembers } from '../../services/teamService';
import type { Ticket, TicketCategory, TicketMessage, TicketPriority, TicketStatus } from '../../types/crm';
import { AppBadge } from '../common/AppBadge';
import { PriorityBadge } from '../common/PriorityBadge';
import { StatusBadge } from '../common/StatusBadge';
import { SlaBadge } from '../common/SlaBadge';
import { EmptyState } from '../common/EmptyState';
import { TicketPeekDrawer } from './TicketPeekDrawer';
import { useCrm } from '../../context/CrmContext';
import { useToast } from '../../context/ToastContext';

interface Props {
  tickets: Ticket[];
  messages?: TicketMessage[];
  selectedApp: string;
  selectedStatus: TicketStatus | 'active' | 'all';
  selectedPriority: TicketPriority | 'all';
  selectedCategory?: TicketCategory | 'all';
  searchQuery: string;
  assignedFilter?: string;
  onAssignedFilterChange?: (filter: string) => void;
  onAppChange: (appId: string) => void;
  onStatusChange: (status: TicketStatus | 'active' | 'all') => void;
  onPriorityChange: (priority: TicketPriority | 'all') => void;
  onCategoryChange?: (category: TicketCategory | 'all') => void;
  onSearchChange: (q: string) => void;
  onTicketClick: (ticketId: string) => void;
  onQuickStatusChange?: (ticketId: string, status: TicketStatus) => void;
}

export function TicketInboxTable({
  tickets,
  messages,
  selectedApp,
  selectedStatus,
  selectedPriority,
  selectedCategory = 'all',
  searchQuery,
  assignedFilter = 'all',
  onAssignedFilterChange,
  onAppChange,
  onStatusChange,
  onPriorityChange,
  onCategoryChange,
  onSearchChange,
  onTicketClick,
  onQuickStatusChange,
}: Props) {
  const { data, t, statusLabel, priorityLabel, categoryLabel, adminActor, formatRelTime } = useCrm();
  const toast = useToast();
  const appsList = data.apps.length ? data.apps : VPS_APPS;

  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);
  const [peekingTicket, setPeekingTicket] = useState<Ticket | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const myCount = tickets.filter((t) => t.assignedTo === adminActor.id).length;
  const unassignedCount = tickets.filter((t) => !t.assignedTo).length;

  const filtered = sortQueue(
    filterTickets(tickets, {
      appId: selectedApp,
      status: selectedStatus,
      priority: selectedPriority,
      category: selectedCategory,
      search: searchQuery,
      assignedFilter,
      currentAdminId: adminActor.id,
      messages,
    }),
  );

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedTickets = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  useEffect(() => {
    setPage(1);
  }, [selectedApp, selectedStatus, selectedPriority, selectedCategory, searchQuery, assignedFilter, pageSize]);

  useEffect(() => {
    setHighlightedIndex((prev) => {
      if (pagedTickets.length === 0) return -1;
      if (prev >= pagedTickets.length) return pagedTickets.length - 1;
      return prev;
    });
  }, [pagedTickets.length]);

  const toggleSelectAllPage = () => {
    const pageIds = pagedTickets.map((t) => t.id);
    const allSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of pageIds) {
        if (allSelected) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  };

  const toggleRowSelection = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectedTickets = tickets.filter((tk) => selectedIds.has(tk.id));

  const applyBulkStatus = (status: TicketStatus) => {
    if (selectedTickets.length === 0) return;
    const count = bulkUpdateTickets(selectedTickets, { status }, adminActor);
    toast.success(`${count} tiket diubah statusnya menjadi ${statusLabel(status)}.`);
    setSelectedIds(new Set());
  };

  const applyBulkPriority = (priority: TicketPriority) => {
    if (selectedTickets.length === 0) return;
    const count = bulkUpdateTickets(selectedTickets, { priority }, adminActor);
    toast.success(`${count} tiket diubah prioritasnya menjadi ${priorityLabel(priority)}.`);
    setSelectedIds(new Set());
  };

  const applyBulkAssign = (assigneeId: string) => {
    if (selectedTickets.length === 0) return;
    if (assigneeId === '__unassign__') {
      const count = bulkUpdateTickets(selectedTickets, { assignee: null }, adminActor);
      toast.info(`Penugasan dilepas dari ${count} tiket.`);
      setSelectedIds(new Set());
      return;
    }
    if (assigneeId === adminActor.id) {
      const count = bulkUpdateTickets(
        selectedTickets,
        { assignee: { id: adminActor.id, name: adminActor.name, role: adminActor.role } },
        adminActor,
      );
      toast.success(`${count} tiket ditugaskan ke Anda.`);
      setSelectedIds(new Set());
      return;
    }
    const member = getTeamMembers().find((m) => m.id === assigneeId);
    if (!member) return;
    const count = bulkUpdateTickets(
      selectedTickets,
      { assignee: { id: member.id, name: member.name, role: member.role } },
      adminActor,
    );
    toast.success(`${count} tiket ditugaskan ke ${member.name}.`);
    setSelectedIds(new Set());
  };

  // Keyboard navigation shortcuts: j (down), k (up), Enter (open), / (search)
  useEffect(() => {
    const handleTableKeys = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
      if (
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        (e.target as HTMLElement)?.isContentEditable
      ) {
        return;
      }
      if (e.key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        setHighlightedIndex((prev) => Math.min(prev + 1, pagedTickets.length - 1));
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        setHighlightedIndex((prev) => Math.max(prev - 1, 0));
      } else if (
        e.key === 'Enter' &&
        highlightedIndex >= 0 &&
        highlightedIndex < pagedTickets.length
      ) {
        e.preventDefault();
        onTicketClick(pagedTickets[highlightedIndex].id);
      } else if (
        e.key === ' ' &&
        highlightedIndex >= 0 &&
        highlightedIndex < pagedTickets.length
      ) {
        e.preventDefault();
        setPeekingTicket(pagedTickets[highlightedIndex]);
      } else if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleTableKeys);
    return () => window.removeEventListener('keydown', handleTableKeys);
  }, [pagedTickets, highlightedIndex, onTicketClick]);

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(filtered, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const dlAnchor = document.createElement('a');
    dlAnchor.href = url;
    dlAnchor.download = `helpdesk-tickets-backup-${new Date().toISOString().slice(0, 10)}.json`;
    dlAnchor.click();
    URL.revokeObjectURL(url);
  };

  const handlePrintSummary = () => {
    window.print();
  };

  const hasCustomAssignedFilter = Boolean(
    assignedFilter && assignedFilter !== 'all' && assignedFilter !== 'me' && assignedFilter !== 'unassigned',
  );

  const hasActiveFilter =
    selectedApp !== 'all' ||
    selectedStatus !== 'all' ||
    selectedPriority !== 'all' ||
    selectedCategory !== 'all' ||
    searchQuery.trim() !== '' ||
    Boolean(assignedFilter && assignedFilter !== 'all');

  const resetFilters = () => {
    onAppChange('all');
    onStatusChange('all');
    onPriorityChange('all');
    if (onCategoryChange) onCategoryChange('all');
    onSearchChange('');
    if (onAssignedFilterChange) onAssignedFilterChange('all');
  };

  return (
    <div className="rounded border border-line bg-panel overflow-hidden">
      {/* Assignment Filter Tabs */}
      {onAssignedFilterChange && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-line bg-subtle/40 px-3 py-2 text-xs">
          <span className="font-semibold text-ink-muted text-[11px] mr-1">Penugasan:</span>
          <button
            type="button"
            onClick={() => onAssignedFilterChange('all')}
            className={`rounded px-2.5 py-1 font-medium transition-colors ${
              assignedFilter === 'all'
                ? 'bg-ink text-canvas shadow-xs'
                : 'text-ink-muted hover:text-ink hover:bg-subtle'
            }`}
          >
            Semua ({tickets.length})
          </button>
          <button
            type="button"
            onClick={() => onAssignedFilterChange('me')}
            className={`rounded px-2.5 py-1 font-medium transition-colors ${
              assignedFilter === 'me'
                ? 'bg-ink text-canvas shadow-xs'
                : 'text-ink-muted hover:text-ink hover:bg-subtle'
            }`}
          >
            Ditugaskan ke Saya ({myCount})
          </button>
          <button
            type="button"
            onClick={() => onAssignedFilterChange('unassigned')}
            className={`rounded px-2.5 py-1 font-medium transition-colors ${
              assignedFilter === 'unassigned'
                ? 'bg-ink text-canvas shadow-xs'
                : 'text-ink-muted hover:text-ink hover:bg-subtle'
            }`}
          >
            Belum Ditugaskan ({unassignedCount})
          </button>
          {hasCustomAssignedFilter && (
            <span className="inline-flex items-center gap-1 rounded bg-ink px-2.5 py-1 font-medium text-canvas shadow-xs">
              Agen: {tickets.find((tk) => tk.assignedTo === assignedFilter)?.assignedToName ?? assignedFilter}
              <button
                type="button"
                onClick={() => onAssignedFilterChange('all')}
                className="ml-0.5 rounded-full hover:opacity-75"
                title="Hapus filter agen"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          )}
        </div>
      )}

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-line p-3">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-faint" />
            <input
              ref={searchInputRef}
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={`${t('tickets.searchPlaceholder')} (Tekan /)`}
              className="w-full rounded border border-line bg-canvas py-1.5 pl-8 pr-3 text-xs text-ink placeholder:text-ink-faint focus:border-ink focus:bg-panel focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="hidden items-center gap-1 text-ink-muted sm:inline-flex">
              <SlidersHorizontal className="h-3.5 w-3.5" />
            </span>

            <select
              value={selectedApp}
              onChange={(e) => onAppChange(e.target.value)}
              className="rounded-lg border border-line bg-panel px-2.5 py-1.5 text-xs text-ink shadow-xs focus:border-ink focus:ring-2 focus:ring-ink/5 focus:outline-none transition-all"
            >
              <option value="all">{t('tickets.filterAllApps')} ({appsList.length})</option>
              {appsList.map((app) => (
                <option key={app.id} value={app.id}>
                  [{app.prefix}] {app.name}
                </option>
              ))}
            </select>

            <select
              value={selectedStatus}
              onChange={(e) =>
                onStatusChange(e.target.value as TicketStatus | 'active' | 'all')
              }
              className="rounded-lg border border-line bg-panel px-2.5 py-1.5 text-xs text-ink shadow-xs focus:border-ink focus:ring-2 focus:ring-ink/5 focus:outline-none transition-all"
            >
              <option value="all">{t('tickets.filterAllStatus')}</option>
              <option value="active">{t('tickets.filterActiveOnly')}</option>
              {STATUS_ORDER.map((st) => (
                <option key={st} value={st}>
                  {statusLabel(st)}
                </option>
              ))}
            </select>

            <select
              value={selectedPriority}
              onChange={(e) =>
                onPriorityChange(e.target.value as TicketPriority | 'all')
              }
              className="rounded-lg border border-line bg-panel px-2.5 py-1.5 text-xs text-ink shadow-xs focus:border-ink focus:ring-2 focus:ring-ink/5 focus:outline-none transition-all"
            >
              <option value="all">{t('tickets.filterAllPriority')}</option>
              {PRIORITY_ORDER.map((pr) => (
                <option key={pr} value={pr}>
                  {priorityLabel(pr)}
                </option>
              ))}
            </select>

            {onCategoryChange && (
              <select
                value={selectedCategory}
                onChange={(e) => onCategoryChange(e.target.value as TicketCategory | 'all')}
                className="rounded-lg border border-line bg-panel px-2.5 py-1.5 text-xs text-ink shadow-xs focus:border-ink focus:ring-2 focus:ring-ink/5 focus:outline-none transition-all"
              >
                <option value="all">Semua Kategori</option>
                {(Object.keys(CATEGORY_LABEL) as TicketCategory[]).map((cat) => (
                  <option key={cat} value={cat}>
                    {categoryLabel(cat)}
                  </option>
                ))}
              </select>
            )}

            {hasActiveFilter && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 rounded-lg border border-line bg-panel px-2.5 py-1.5 text-xs text-ink-muted shadow-xs hover:border-line-strong hover:text-ink active:scale-95 transition-all"
              >
                <X className="h-3 w-3" />
                Reset
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => downloadTicketsCsv(filtered)}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1 rounded-lg border border-line bg-panel px-2.5 py-1.5 text-xs font-medium text-ink shadow-xs hover:border-line-strong hover:bg-subtle active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
            title="Download CSV"
          >
            <FileDown className="h-3.5 w-3.5 text-ink-muted" />
            <span className="hidden sm:inline">CSV</span>
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1 rounded-lg border border-line bg-panel px-2.5 py-1.5 text-xs font-medium text-ink shadow-xs hover:border-line-strong hover:bg-subtle active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
            title="Ekspor Backup JSON"
          >
            <FileJson className="h-3.5 w-3.5 text-ink-muted" />
            <span className="hidden sm:inline">JSON</span>
          </button>
          <button
            type="button"
            onClick={handlePrintSummary}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1 rounded-lg border border-line bg-panel px-2.5 py-1.5 text-xs font-medium text-ink shadow-xs hover:border-line-strong hover:bg-subtle active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
            title="Cetak Ringkasan Tiket"
          >
            <Printer className="h-3.5 w-3.5 text-ink-muted" />
            <span className="hidden sm:inline">Cetak</span>
          </button>
          <div className="ml-1 text-xs font-medium text-ink-muted tabular-nums">
            {filtered.length} / {tickets.length}
          </div>
        </div>
      </div>

      {/* Active Filter Chips Bar */}
      {hasActiveFilter && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-line bg-subtle/30 px-3 py-2 text-xs">
          <span className="text-[11px] font-medium text-ink-muted">Filter Aktif:</span>

          {searchQuery.trim() !== '' && (
            <span className="inline-flex items-center gap-1 rounded-full border border-line bg-panel px-2.5 py-0.5 text-[11px] font-medium text-ink shadow-xs">
              <span className="text-ink-muted">Cari:</span> "{searchQuery.trim()}"
              <button
                type="button"
                onClick={() => onSearchChange('')}
                className="ml-0.5 rounded-full p-0.5 text-ink-muted hover:bg-subtle hover:text-ink transition-colors"
                title="Hapus filter pencarian"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          )}

          {selectedApp !== 'all' && (
            <span className="inline-flex items-center gap-1 rounded-full border border-line bg-panel px-2.5 py-0.5 text-[11px] font-medium text-ink shadow-xs">
              <span className="text-ink-muted">Aplikasi:</span>{' '}
              {VPS_APPS.find((a) => a.id === selectedApp)?.name ?? selectedApp}
              <button
                type="button"
                onClick={() => onAppChange('all')}
                className="ml-0.5 rounded-full p-0.5 text-ink-muted hover:bg-subtle hover:text-ink transition-colors"
                title="Hapus filter aplikasi"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          )}

          {selectedStatus !== 'all' && (
            <span className="inline-flex items-center gap-1 rounded-full border border-line bg-panel px-2.5 py-0.5 text-[11px] font-medium text-ink shadow-xs">
              <span className="text-ink-muted">Status:</span>{' '}
              {selectedStatus === 'active'
                ? t('tickets.filterActiveOnly')
                : statusLabel(selectedStatus)}
              <button
                type="button"
                onClick={() => onStatusChange('all')}
                className="ml-0.5 rounded-full p-0.5 text-ink-muted hover:bg-subtle hover:text-ink transition-colors"
                title="Hapus filter status"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          )}

          {selectedPriority !== 'all' && (
            <span className="inline-flex items-center gap-1 rounded-full border border-line bg-panel px-2.5 py-0.5 text-[11px] font-medium text-ink shadow-xs">
              <span className="text-ink-muted">Prioritas:</span>{' '}
              {priorityLabel(selectedPriority)}
              <button
                type="button"
                onClick={() => onPriorityChange('all')}
                className="ml-0.5 rounded-full p-0.5 text-ink-muted hover:bg-subtle hover:text-ink transition-colors"
                title="Hapus filter prioritas"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          )}

          {assignedFilter && assignedFilter !== 'all' && onAssignedFilterChange && (
            <span className="inline-flex items-center gap-1 rounded-full border border-line bg-panel px-2.5 py-0.5 text-[11px] font-medium text-ink shadow-xs">
              <span className="text-ink-muted">Penugasan:</span>{' '}
              {assignedFilter === 'me'
                ? 'Ditugaskan ke Saya'
                : 'Belum Ditugaskan'}
              <button
                type="button"
                onClick={() => onAssignedFilterChange('all')}
                className="ml-0.5 rounded-full p-0.5 text-ink-muted hover:bg-subtle hover:text-ink transition-colors"
                title="Hapus filter penugasan"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          )}

          <button
            type="button"
            onClick={resetFilters}
            className="ml-auto text-[11px] font-medium text-rose-600 hover:text-rose-700 underline"
          >
            Reset Semua Filter
          </button>
        </div>
      )}

      {/* Bulk Action Toolbar */}
      {selectedTickets.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line bg-ink/5 px-3 py-2 text-xs">
          <span className="font-semibold text-ink">{selectedTickets.length} tiket dipilih</span>
          <select
            aria-label="Ubah status massal"
            defaultValue=""
            onChange={(e) => {
              if (e.target.value) applyBulkStatus(e.target.value as TicketStatus);
              e.target.value = '';
            }}
            className="rounded border border-line bg-panel px-2 py-1 text-xs text-ink"
          >
            <option value="" disabled>Ubah Status Massal...</option>
            {STATUS_ORDER.map((st) => (
              <option key={st} value={st}>{statusLabel(st)}</option>
            ))}
          </select>
          <select
            aria-label="Ubah prioritas massal"
            defaultValue=""
            onChange={(e) => {
              if (e.target.value) applyBulkPriority(e.target.value as TicketPriority);
              e.target.value = '';
            }}
            className="rounded border border-line bg-panel px-2 py-1 text-xs text-ink"
          >
            <option value="" disabled>Ubah Prioritas Massal...</option>
            {PRIORITY_ORDER.map((pr) => (
              <option key={pr} value={pr}>{priorityLabel(pr)}</option>
            ))}
          </select>
          <select
            aria-label="Tugaskan PIC massal"
            defaultValue=""
            onChange={(e) => {
              if (e.target.value) applyBulkAssign(e.target.value);
              e.target.value = '';
            }}
            className="rounded border border-line bg-panel px-2 py-1 text-xs text-ink"
          >
            <option value="" disabled>Tugaskan PIC Massal...</option>
            <option value={adminActor.id}>Ke Saya ({adminActor.name})</option>
            {getTeamMembers()
              .filter((m) => m.status === 'active' && m.id !== adminActor.id)
              .map((m) => (
                <option key={m.id} value={m.id}>{m.name} ({m.role})</option>
              ))}
            <option value="__unassign__">Lepas Penugasan</option>
          </select>
          <button
            type="button"
            onClick={() => setSelectedIds(new Set())}
            className="ml-auto rounded border border-line bg-panel px-2 py-1 text-[11px] text-ink-muted hover:text-ink"
          >
            Batal Pilih
          </button>
        </div>
      )}

      {/* Table */}
      {filtered.length === 0 ? (
        <EmptyState
          title={hasActiveFilter ? 'Tidak ada tiket yang cocok dengan filter' : t('tickets.empty')}
          description={
            hasActiveFilter
              ? 'Coba ubah kata kunci pencarian, filter aplikasi, atau status tiket.'
              : 'Semua tiket telah ditangani atau belum ada tiket baru yang masuk.'
          }
          action={
            hasActiveFilter
              ? {
                  label: 'Reset Filter',
                  onClick: resetFilters,
                }
              : undefined
          }
        />
      ) : (
        <>
          {/* Mobile Card List (sm:hidden) - Apple / Linear grade mobile inbox */}
          <div className="divide-y divide-line/60 sm:hidden">
            {pagedTickets.map((ticket) => {
              const isOpen = ticket.status === 'open';
              return (
                <div
                  key={ticket.id}
                  onClick={() => onTicketClick(ticket.id)}
                  className={`content-auto p-4 space-y-2.5 active:bg-subtle/80 transition-colors cursor-pointer ${
                    isOpen ? 'bg-rose-500/[0.02]' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {isOpen && <span className="h-2 w-2 rounded-full bg-rose-500 shrink-0" />}
                      <span className="font-mono text-xs font-bold text-ink">#{ticket.ticketNumber}</span>
                      <AppBadge appId={ticket.appId} />
                    </div>
                    <SlaBadge ticket={ticket} />
                  </div>

                  <div>
                    <h3 className="text-xs font-semibold text-ink line-clamp-2 leading-snug">
                      {ticket.subject}
                    </h3>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-muted">
                      <span>{categoryLabel(ticket.category)}</span>
                      <span>·</span>
                      <span className="font-medium text-ink">{ticket.requesterName}</span>
                      <span className="text-[10px]">({ticket.requesterRole})</span>
                    </div>
                    {ticket.tags && ticket.tags.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-1.5">
                        {ticket.tags.map((tg) => (
                          <span
                            key={tg}
                            className="inline-flex items-center rounded-sm bg-line/60 px-1.5 py-0 text-[10px] font-medium text-ink"
                          >
                            #{tg}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between pt-1 border-t border-line/40 text-[11px]">
                    <div className="flex items-center gap-1.5">
                      <StatusBadge status={ticket.status} />
                      <PriorityBadge priority={ticket.priority} />
                    </div>
                    <span className="font-mono text-[10px] text-ink-muted tabular-nums">
                      {formatRelTime(ticket.createdAt)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Table View (hidden sm:block) */}
          <div className="hidden sm:block overflow-x-auto p-1">
            <table className="w-full border-collapse text-left text-xs table-hover-pill">
            <thead>
              <tr className="border-b border-line bg-subtle/70 text-[11px] font-semibold text-ink-muted">
                <th className="py-2.5 pl-3 pr-1 w-8">
                  <input
                    type="checkbox"
                    aria-label="Pilih semua tiket di halaman ini"
                    checked={pagedTickets.length > 0 && pagedTickets.every((t) => selectedIds.has(t.id))}
                    onChange={toggleSelectAllPage}
                    className="h-3.5 w-3.5 rounded border-line text-ink cursor-pointer"
                  />
                </th>
                <th className="py-2.5 pl-2 pr-2">{t('tickets.colTicket')}</th>
                <th className="px-2 py-2.5">{t('tickets.colApp')}</th>
                <th className="px-2 py-2.5">{t('tickets.colSubject')}</th>
                <th className="px-2 py-2.5">{t('tickets.colRequester')}</th>
                <th className="px-2 py-2.5">{t('tickets.colPriority')}</th>
                <th className="px-2 py-2.5">SLA</th>
                <th className="px-2 py-2.5">{t('tickets.colStatus')}</th>
                <th className="px-2 py-2.5">Petugas (PIC)</th>
                <th className="py-2.5 pl-2 pr-4 text-right">{t('tickets.colTime')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/70">
              {pagedTickets.map((ticket, idx) => {
                const isOpen = ticket.status === 'open';
                const isHighlighted = idx === highlightedIndex;
                return (
                  <tr
                    key={ticket.id}
                    onClick={() => onTicketClick(ticket.id)}
                    className={`group cursor-pointer transition-colors duration-150 ease-ignara ${
                      selectedIds.has(ticket.id)
                        ? 'bg-accent/5'
                        : isHighlighted
                        ? 'bg-ink/10 ring-1 ring-inset ring-ink/30'
                        : isOpen
                          ? 'bg-rose-500/[0.03] hover:bg-rose-500/[0.07]'
                          : 'hover:bg-subtle/60'
                    }`}
                  >
                    <td className="py-3 pl-3 pr-1" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={`Pilih ${ticket.ticketNumber}`}
                        checked={selectedIds.has(ticket.id)}
                        onChange={() => toggleRowSelection(ticket.id)}
                        className="h-3.5 w-3.5 rounded border-line text-ink cursor-pointer"
                      />
                    </td>
                    <td className="whitespace-nowrap py-3 pl-2 pr-2 font-mono font-semibold text-ink">
                      <div className="flex items-center gap-2">
                        {isOpen ? (
                          <span
                            className="h-1.5 w-1.5 rounded-full bg-rose-500 shrink-0"
                            title="Open"
                          />
                        ) : (
                          <span className="h-1.5 w-1.5 shrink-0" />
                        )}
                        <span>{ticket.ticketNumber}</span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPeekingTicket(ticket);
                          }}
                          className="opacity-0 group-hover:opacity-100 hover:opacity-100 p-1 rounded hover:bg-subtle text-ink-muted hover:text-ink transition-opacity"
                          title="Pratinjau Cepat (Spasi)"
                          aria-label={`Pratinjau cepat ${ticket.ticketNumber}`}
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>

                    <td className="whitespace-nowrap px-2 py-3">
                      <AppBadge appId={ticket.appId} />
                    </td>

                    <td className="max-w-md px-2 py-3">
                      <div className="font-medium text-ink line-clamp-1">
                        {ticket.subject}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-muted">
                        <span>{categoryLabel(ticket.category)}</span>
                        {ticket.sourcePageUrl && (
                          <>
                            <span>·</span>
                            <span className="truncate font-mono text-[10px] text-ink-faint max-w-[180px]">
                              {ticket.sourcePageUrl}
                            </span>
                          </>
                        )}
                        {ticket.tags && ticket.tags.length > 0 && (
                          <div className="flex flex-wrap gap-1 ml-1">
                            {ticket.tags.map((tg) => (
                              <span
                                key={tg}
                                className="inline-flex items-center rounded-sm bg-line/60 px-1.5 py-0 text-[10px] font-medium text-ink"
                              >
                                #{tg}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </td>

                    <td className="whitespace-nowrap px-2 py-3">
                      <div className="font-medium text-ink">
                        {ticket.requesterName}
                      </div>
                      <div className="font-mono text-[11px] text-ink-muted">
                        {ticket.requesterUid} · {ticket.requesterRole}
                      </div>
                    </td>

                    <td className="whitespace-nowrap px-2 py-3">
                      <PriorityBadge priority={ticket.priority} />
                    </td>

                    <td className="whitespace-nowrap px-2 py-3">
                      <SlaBadge ticket={ticket} />
                    </td>

                    <td
                      className="whitespace-nowrap px-2 py-3"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {onQuickStatusChange ? (
                        <div className="inline-flex items-center gap-1.5">
                          <StatusBadge status={ticket.status} />
                          <select
                            aria-label={`Ubah status ${ticket.ticketNumber}`}
                            value={ticket.status}
                            onChange={(e) =>
                              onQuickStatusChange(
                                ticket.id,
                                e.target.value as TicketStatus,
                              )
                            }
                            className="rounded border border-line bg-panel px-1.5 py-0.5 text-[11px] text-ink-muted hover:border-line-strong focus:outline-none"
                          >
                            {STATUS_ORDER.map((st) => (
                              <option key={st} value={st}>
                                {STATUS_LABEL[st]}
                              </option>
                            ))}
                          </select>
                        </div>
                      ) : (
                        <StatusBadge status={ticket.status} />
                      )}
                    </td>

                    <td className="whitespace-nowrap px-2 py-3">
                      {ticket.assignedToName ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-subtle px-2 py-0.5 text-[11px] font-medium text-ink">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
                          {ticket.assignedToName}
                        </span>
                      ) : (
                        <span className="text-[11px] text-ink-faint italic">Belum ditugaskan</span>
                      )}
                    </td>

                    <td className="whitespace-nowrap py-3 pl-2 pr-4 text-right font-mono text-[11px] text-ink-muted tabular-nums">
                      {formatRelTime(ticket.createdAt)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </>
    )}

      {/* Keyboard Shortcuts Hint Bar */}
      <div className="flex flex-wrap items-center justify-between border-t border-line bg-subtle/30 px-4 py-2 text-[11px] text-ink-muted">
        <div className="flex flex-wrap items-center gap-3">
          <span>
            <kbd className="rounded border border-line bg-panel px-1.5 py-0.5 font-mono text-[10px] text-ink shadow-2xs">j</kbd>
            {' / '}
            <kbd className="rounded border border-line bg-panel px-1.5 py-0.5 font-mono text-[10px] text-ink shadow-2xs">k</kbd> Navigasi baris
          </span>
          <span>
            <kbd className="rounded border border-line bg-panel px-1.5 py-0.5 font-mono text-[10px] text-ink shadow-2xs">Spasi</kbd> Pratinjau cepat
          </span>
          <span>
            <kbd className="rounded border border-line bg-panel px-1.5 py-0.5 font-mono text-[10px] text-ink shadow-2xs">Enter</kbd> Buka penuh
          </span>
          <span>
            <kbd className="rounded border border-line bg-panel px-1.5 py-0.5 font-mono text-[10px] text-ink shadow-2xs">/</kbd> Cari tiket
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-[11px]">
            <select
              aria-label="Baris per halaman"
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
              className="rounded border border-line bg-panel px-1.5 py-0.5 text-[11px] text-ink"
            >
              <option value={25}>25 / hal</option>
              <option value={50}>50 / hal</option>
              <option value={100}>100 / hal</option>
            </select>
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded border border-line bg-panel px-2 py-0.5 text-[11px] text-ink disabled:opacity-40"
            >
              Prev
            </button>
            <span className="font-mono text-[11px] text-ink">
              Hal {safePage}/{totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="rounded border border-line bg-panel px-2 py-0.5 text-[11px] text-ink disabled:opacity-40"
            >
              Next
            </button>
          </div>
          <span className="font-mono text-[10px] text-ink-faint">
            Pintasan Keyboard · {filtered.length} dari {tickets.length}
          </span>
        </div>
      </div>

      {/* Quick Peek Drawer */}
      {peekingTicket && (
        <TicketPeekDrawer
          ticket={peekingTicket}
          onClose={() => setPeekingTicket(null)}
        />
      )}
    </div>
  );
}
