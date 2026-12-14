import React, { useState } from 'react';
import { Clock, ShieldAlert, Sparkles } from 'lucide-react';
import { useCrm } from '../../../context/CrmContext';
import { useToast } from '../../../context/ToastContext';
import { DEFAULT_SLA_HOURS } from '../../../services/storageService';
import type { TicketPriority } from '../../../types/crm';

const DAY_LABELS = [
  { id: 1, label: 'Sen' },
  { id: 2, label: 'Sel' },
  { id: 3, label: 'Rab' },
  { id: 4, label: 'Kam' },
  { id: 5, label: 'Jum' },
  { id: 6, label: 'Sab' },
  { id: 0, label: 'Min' },
];

export function AutomationsTab() {
  const { settings, updateSettings, t } = useCrm();
  const toast = useToast();

  const [autoCloseEnabled, setAutoCloseEnabled] = useState(settings.autoCloseEnabled ?? true);
  const [autoCloseDays, setAutoCloseDays] = useState(settings.autoCloseDays ?? 7);
  const [autoEscalateSla, setAutoEscalateSla] = useState(settings.autoEscalateSla ?? true);
  const [slaHours, setSlaHours] = useState<Record<TicketPriority, number>>({
    ...DEFAULT_SLA_HOURS,
    ...(settings.slaHours ?? {}),
  });
  const [businessHoursOnly, setBusinessHoursOnly] = useState(Boolean(settings.slaBusinessHoursOnly));
  const [workStartHour, setWorkStartHour] = useState(Number(settings.slaWorkStartHour ?? 9));
  const [workEndHour, setWorkEndHour] = useState(Number(settings.slaWorkEndHour ?? 17));
  const [workDays, setWorkDays] = useState<number[]>(
    settings.slaWorkDays?.length ? settings.slaWorkDays : [1, 2, 3, 4, 5],
  );

  const toggleWorkDay = (day: number) => {
    setWorkDays((prev) =>
      prev.includes(day) ? (prev.length > 1 ? prev.filter((d) => d !== day) : prev) : [...prev, day],
    );
  };

  const handleSaveAutomation = (e: React.FormEvent) => {
    e.preventDefault();
    const startH = Math.max(0, Math.min(22, Number(workStartHour) || 9));
    const endH = Math.max(startH + 1, Math.min(24, Number(workEndHour) || 17));
    updateSettings({
      ...settings,
      autoCloseEnabled,
      autoCloseDays: Number(autoCloseDays) || 7,
      autoEscalateSla,
      slaHours: {
        urgent: Math.max(1, Number(slaHours.urgent) || 2),
        high: Math.max(1, Number(slaHours.high) || 6),
        medium: Math.max(1, Number(slaHours.medium) || 24),
        low: Math.max(1, Number(slaHours.low) || 48),
      },
      slaBusinessHoursOnly: businessHoursOnly,
      slaWorkStartHour: startH,
      slaWorkEndHour: endH,
      slaWorkDays: workDays,
    });
    toast.success('Konfigurasi otomasi tiket & SLA berhasil disimpan.');
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-line/60 bg-panel/70 backdrop-blur-md p-6 shadow-xs">
        <div className="flex items-center gap-2 border-b border-line/60 pb-3">
          <Clock className="h-4 w-4 text-ink" />
          <h2 className="text-sm font-semibold text-ink">{t('settings.autoCloseTitle')}</h2>
        </div>
        <p className="mt-2 text-xs text-ink-muted">
          {t('settings.autoCloseDesc')}
        </p>

        <form onSubmit={handleSaveAutomation} className="mt-5 space-y-5 text-xs max-w-xl">
          <label className="flex items-start gap-3 cursor-pointer group">
            <input
              type="checkbox"
              checked={autoCloseEnabled}
              onChange={(e) => setAutoCloseEnabled(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-line text-ink focus:ring-accent"
            />
            <div>
              <span className="font-semibold text-ink group-hover:text-accent transition-colors">
                Aktifkan Penutupan Tiket Otomatis
              </span>
              <p className="text-[11px] text-ink-muted mt-0.5">
                Tiket dengan status Selesai akan otomatis diarsipkan menjadi Ditutup jika tidak ada tanggapan pelapor.
              </p>
            </div>
          </label>

          <div>
            <label className="block font-medium text-ink">{t('settings.autoCloseDaysLabel')}</label>
            <div className="mt-1 flex items-center gap-2">
              <input
                type="number"
                min={1}
                max={90}
                value={autoCloseDays}
                onChange={(e) => setAutoCloseDays(Number(e.target.value))}
                className="w-24 rounded-lg border border-line bg-canvas px-3 py-1.5 text-xs text-ink focus:border-ink focus:outline-none"
              />
              <span className="text-ink-muted">hari setelah ditandai Selesai</span>
            </div>
            <p className="mt-1 text-[11px] text-ink-muted">Rekomendasi standar: 3 - 7 hari.</p>
          </div>

          <div className="border-t border-line/50 pt-4 space-y-4">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-amber-500" />
              <h3 className="text-xs font-semibold text-ink">Target SLA &amp; Eskalasi Otomatis</h3>
            </div>
            <label className="flex items-start gap-3 cursor-pointer group">
              <input
                type="checkbox"
                checked={autoEscalateSla}
                onChange={(e) => setAutoEscalateSla(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-line text-ink focus:ring-accent"
              />
              <div>
                <span className="font-semibold text-ink group-hover:text-accent transition-colors">
                  Eskalasi Otomatis Tiket Melewati SLA ke Darurat (Urgent)
                </span>
                <p className="text-[11px] text-ink-muted mt-0.5">
                  Jika tiket aktif melampaui tenggat SLA sesuai target di bawah, prioritas ditingkatkan menjadi Darurat dan dicatat ke log audit.
                </p>
              </div>
            </label>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {([
                { k: 'urgent', label: 'Darurat (Jam)' },
                { k: 'high', label: 'Tinggi (Jam)' },
                { k: 'medium', label: 'Sedang (Jam)' },
                { k: 'low', label: 'Rendah (Jam)' },
              ] as const).map(({ k, label }) => (
                <div key={k}>
                  <label className="block text-[11px] font-medium text-ink-muted">{label}</label>
                  <input
                    type="number"
                    min={1}
                    max={720}
                    value={slaHours[k]}
                    onChange={(e) => setSlaHours((prev) => ({ ...prev, [k]: Number(e.target.value) }))}
                    className="mt-1 w-full rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-ink focus:outline-none"
                  />
                </div>
              ))}
            </div>

            <div className="rounded-xl border border-line bg-subtle/30 p-3.5 space-y-3">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={businessHoursOnly}
                  onChange={(e) => setBusinessHoursOnly(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-line text-ink"
                />
                <div>
                  <span className="font-semibold text-ink">Hitung SLA Hanya pada Jam Kerja (Business Hours)</span>
                  <p className="text-[11px] text-ink-muted">
                    Timer SLA dijeda di luar jam operasional &amp; akhir pekan (mengikuti zona waktu{' '}
                    <span className="font-mono">{settings.timezone || 'Asia/Jakarta'}</span>).
                  </p>
                </div>
              </label>

              {businessHoursOnly && (
                <div className="space-y-3 pt-1">
                  <div className="flex flex-wrap items-center gap-3">
                    <div>
                      <label className="block text-[11px] text-ink-muted">Jam Mulai</label>
                      <input
                        type="number"
                        min={0}
                        max={22}
                        value={workStartHour}
                        onChange={(e) => setWorkStartHour(Number(e.target.value))}
                        className="mt-1 w-20 rounded border border-line bg-canvas px-2 py-1 text-xs text-ink"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-ink-muted">Jam Selesai</label>
                      <input
                        type="number"
                        min={1}
                        max={24}
                        value={workEndHour}
                        onChange={(e) => setWorkEndHour(Number(e.target.value))}
                        className="mt-1 w-20 rounded border border-line bg-canvas px-2 py-1 text-xs text-ink"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {DAY_LABELS.map((d) => {
                      const active = workDays.includes(d.id);
                      return (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => toggleWorkDay(d.id)}
                          className={`rounded-md px-2.5 py-1 text-[11px] font-medium border ${
                            active
                              ? 'bg-ink text-canvas border-ink'
                              : 'bg-canvas text-ink-muted border-line hover:text-ink'
                          }`}
                        >
                          {d.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="pt-2">
            <button
              type="submit"
              className="inline-flex items-center gap-2 rounded-xl bg-ink px-4 py-2 text-xs font-medium text-canvas shadow-xs hover:bg-ink/90 active:scale-95 transition-all"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {t('settings.saveChanges')}
            </button>
          </div>
        </form>
      </div>

      {/* Status Cycle Rule Explanation */}
      <div className="rounded-2xl border border-line/60 bg-panel/50 p-5 shadow-xs text-xs space-y-2">
        <h3 className="font-semibold text-ink">Aturan Siklus &amp; Matriks SLA Tiket</h3>
        <ul className="list-disc pl-4 space-y-1.5 text-ink-muted">
          <li>
            <strong className="text-ink">Matriks SLA Aktif:</strong> Darurat ({slaHours.urgent}j), Tinggi ({slaHours.high}j), Sedang ({slaHours.medium}j), Rendah ({slaHours.low}j){businessHoursOnly ? ` · Jam Kerja ${workStartHour}:00-${workEndHour}:00` : ' · 24/7'}.
          </li>
          <li>
            Balasan dari pelapor pada tiket berstatus{' '}
            <strong className="text-ink">Menunggu Balasan</strong> atau{' '}
            <strong className="text-ink">Selesai</strong> otomatis membuka kembali tiket ke status{' '}
            <strong className="text-ink">Baru</strong>.
          </li>
          <li>
            Tiket dengan status <strong className="text-ink">Ditutup</strong> tidak menerima tanggapan
            balasan baru dan diarsipkan permanen.
          </li>
        </ul>
      </div>
    </div>
  );
}
