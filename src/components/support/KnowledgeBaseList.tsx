import React, { useEffect, useState } from 'react';
import { BookOpen, Search, ArrowRight, Plus, Pencil, Trash2 } from 'lucide-react';
import { VPS_APPS } from '../../config/vpsAppsConfig';
import type { KbArticle } from '../../types/crm';
import { deleteKbArticle, getKbArticles, subscribeKb, upsertKbArticle } from '../../services/kbService';
import { useCrm } from '../../context/CrmContext';
import { useToast } from '../../context/ToastContext';

export type { KbArticle };

export function KnowledgeBaseList({ editable = false }: { editable?: boolean }) {
  const { data, adminActor, findApp } = useCrm();
  const toast = useToast();
  const apps = data.apps.length ? data.apps : VPS_APPS;
  const [articles, setArticles] = useState<KbArticle[]>(getKbArticles);
  const [search, setSearch] = useState('');
  const [selectedArticle, setSelectedArticle] = useState<KbArticle | null>(null);
  const [editing, setEditing] = useState<{
    id?: string;
    appId: string;
    title: string;
    summary: string;
    stepsText: string;
  } | null>(null);

  useEffect(() => {
    setArticles(getKbArticles());
    return subscribeKb(() => setArticles(getKbArticles()));
  }, []);

  const filtered = articles.filter(
    (a) =>
      a.title.toLowerCase().includes(search.toLowerCase()) ||
      a.summary.toLowerCase().includes(search.toLowerCase()) ||
      a.appId.toLowerCase().includes(search.toLowerCase()),
  );

  const handleSaveArticle = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || !editing.title.trim() || !editing.summary.trim()) return;
    upsertKbArticle(
      {
        id: editing.id,
        appId: editing.appId,
        title: editing.title,
        summary: editing.summary,
        steps: editing.stepsText.split('\n'),
      },
      adminActor,
    );
    toast.success(editing.id ? 'Artikel panduan diperbarui.' : 'Artikel panduan baru ditambahkan.');
    setEditing(null);
  };

  const handleDeleteArticle = (art: KbArticle) => {
    if (!window.confirm(`Hapus artikel "${art.title}"?`)) return;
    deleteKbArticle(art.id, adminActor);
    toast.info('Artikel panduan dihapus.');
  };

  return (
    <div className="rounded-lg border border-line bg-panel p-5 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
        <div className="flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-ink" />
          <h3 className="text-sm font-semibold text-ink">Basis Pengetahuan &amp; Panduan Solusi (Knowledge Base)</h3>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <div className="relative flex-1 sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari artikel solusi..."
              className="w-full rounded border border-line bg-canvas py-1.5 pl-8 pr-3 text-xs text-ink focus:border-ink focus:outline-none"
            />
          </div>
          {editable && (
            <button
              type="button"
              onClick={() =>
                setEditing({
                  appId: apps[0]?.id ?? 'global',
                  title: '',
                  summary: '',
                  stepsText: '',
                })
              }
              className="inline-flex items-center gap-1 rounded bg-ink px-3 py-1.5 text-xs font-semibold text-canvas hover:opacity-90"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Artikel Baru</span>
            </button>
          )}
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-3">
        {filtered.map((art) => {
          const app = findApp(art.appId);
          return (
            <div
              key={art.id}
              onClick={() => setSelectedArticle(art)}
              className="rounded-lg border border-line bg-canvas p-4 text-xs flex flex-col justify-between hover:border-line-strong transition-all cursor-pointer group"
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2">
                    <span
                      className="rounded px-1.5 py-0.5 font-mono text-[10px] font-bold border"
                      style={{
                        backgroundColor: `${app?.color ?? '#888'}15`,
                        borderColor: `${app?.color ?? '#888'}40`,
                        color: app?.color ?? '#141413',
                      }}
                    >
                      {app?.prefix ?? art.appId.toUpperCase()}
                    </span>
                    <span className="text-[11px] font-mono text-ink-muted">{app?.name ?? 'Semua Aplikasi'}</span>
                  </div>
                  {editable && (
                    <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() =>
                          setEditing({
                            id: art.id,
                            appId: art.appId,
                            title: art.title,
                            summary: art.summary,
                            stepsText: art.steps.join('\n'),
                          })
                        }
                        className="rounded p-1 text-ink-muted hover:text-ink hover:bg-subtle"
                        title="Edit Artikel"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteArticle(art)}
                        className="rounded p-1 text-ink-muted hover:text-rose-600 hover:bg-subtle"
                        title="Hapus Artikel"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  )}
                </div>
                <h4 className="font-bold text-ink group-hover:underline leading-snug">
                  {art.title}
                </h4>
                <p className="mt-1.5 text-ink-muted text-[11px] leading-relaxed line-clamp-2">
                  {art.summary}
                </p>
              </div>

              <div className="mt-3 pt-2.5 border-t border-line/60 flex items-center justify-between text-[11px] text-ink font-semibold">
                <span>Baca Panduan Langkah</span>
                <ArrowRight className="h-3 w-3 group-hover:translate-x-0.5 transition-transform" />
              </div>
            </div>
          );
        })}
      </div>

      {/* Article Editor Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-lg rounded-xl border border-line bg-panel p-6 shadow-xl text-xs space-y-4">
            <h3 className="text-sm font-bold text-ink border-b border-line pb-2.5">
              {editing.id ? 'Edit Artikel Panduan' : 'Tambah Artikel Knowledge Base'}
            </h3>
            <form onSubmit={handleSaveArticle} className="space-y-3">
              <div>
                <label className="block font-medium text-ink">Aplikasi Terkait</label>
                <select
                  value={editing.appId}
                  onChange={(e) => setEditing({ ...editing, appId: e.target.value })}
                  className="mt-1 w-full rounded border border-line bg-canvas px-3 py-1.5 text-xs text-ink"
                >
                  <option value="global">Semua Aplikasi (Global)</option>
                  {apps.map((a) => (
                    <option key={a.id} value={a.id}>
                      [{a.prefix}] {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-ink">Judul Panduan</label>
                <input
                  type="text"
                  required
                  value={editing.title}
                  onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                  className="mt-1 w-full rounded border border-line bg-canvas px-3 py-1.5 text-xs text-ink"
                />
              </div>
              <div>
                <label className="block font-medium text-ink">Ringkasan Singkat</label>
                <input
                  type="text"
                  required
                  value={editing.summary}
                  onChange={(e) => setEditing({ ...editing, summary: e.target.value })}
                  className="mt-1 w-full rounded border border-line bg-canvas px-3 py-1.5 text-xs text-ink"
                />
              </div>
              <div>
                <label className="block font-medium text-ink">Langkah Penyelesaian (1 langkah per baris)</label>
                <textarea
                  rows={4}
                  required
                  value={editing.stepsText}
                  onChange={(e) => setEditing({ ...editing, stepsText: e.target.value })}
                  placeholder="Langkah 1&#10;Langkah 2&#10;Langkah 3"
                  className="mt-1 w-full rounded border border-line bg-canvas p-2.5 text-xs text-ink"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-line">
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="rounded border border-line px-3 py-1.5 text-xs text-ink-muted hover:text-ink"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="rounded bg-ink px-4 py-1.5 text-xs font-semibold text-canvas"
                >
                  Simpan Artikel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Article Detail Modal */}
      {selectedArticle && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-lg rounded-xl border border-line bg-panel p-6 shadow-xl text-xs space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-line pb-3">
              <div>
                <span className="rounded bg-subtle px-2 py-0.5 font-mono text-[10px] font-bold text-ink">
                  {selectedArticle.appId.toUpperCase()}
                </span>
                <h3 className="mt-1 text-sm font-bold text-ink leading-snug">
                  {selectedArticle.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedArticle(null)}
                className="rounded p-1 text-ink-muted hover:text-ink hover:bg-subtle"
              >
                ✕
              </button>
            </div>

            <p className="text-ink-muted leading-relaxed">{selectedArticle.summary}</p>

            <div className="space-y-2 border-t border-line pt-3">
              <p className="font-semibold text-ink">Instruksi Penyelesaian Langkah Demi Langkah:</p>
              <ol className="list-decimal pl-4 space-y-1.5 text-ink-muted">
                {selectedArticle.steps.map((st, idx) => (
                  <li key={idx} className="leading-relaxed">
                    {st}
                  </li>
                ))}
              </ol>
            </div>

            <div className="flex justify-end pt-3 border-t border-line">
              <button
                type="button"
                onClick={() => setSelectedArticle(null)}
                className="rounded bg-ink px-4 py-1.5 font-semibold text-canvas shadow-xs hover:opacity-90"
              >
                Tutup Panduan
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
