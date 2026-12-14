import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, Copy, ExternalLink, HelpCircle, LifeBuoy, Play, Plus, Sparkles, Terminal, Trash2 } from 'lucide-react';
import { DEMO_ACCOUNTS, VPS_APPS, VPS_ORIGIN, getApp } from '../../config/vpsAppsConfig';
import { useToast } from '../../context/ToastContext';
import { useCrm } from '../../context/CrmContext';
import { FloatingHelpdeskWidget } from '../../components/widgets/FloatingHelpdeskWidget';
import { removeAppLocal, upsertAppLocal } from '../../services/storageService';

export function IntegrationTabContent({ embedded = false }: { embedded?: boolean }) {
  const navigate = useNavigate();
  const toast = useToast();
  const { data, settings, isSuperadminRole } = useCrm();
  const appsList = data.apps.length ? data.apps : VPS_APPS;
  const expiryMinutes = settings.handoffExpiryMinutes || 15;
  const requireSig = Boolean(settings.enforceHandoffSignatures);
  const [selectedAppId, setSelectedAppId] = useState<string>(appsList[1]?.id || appsList[0]?.id || 'snackloop');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showWidgetPreview, setShowWidgetPreview] = useState<boolean>(false);
  const [appFormOpen, setAppFormOpen] = useState(false);
  const [newAppId, setNewAppId] = useState('');
  const [newAppName, setNewAppName] = useState('');
  const [newAppPrefix, setNewAppPrefix] = useState('');
  const [newAppUrl, setNewAppUrl] = useState(VPS_ORIGIN);
  const [newAppColor, setNewAppColor] = useState('#0F766E');
  const [newAppDesc, setNewAppDesc] = useState('');

  // Custom JIT user tester
  const [customApp, setCustomApp] = useState<string>('snackloop');
  const [customUid, setCustomUid] = useState<string>('kasir_shift2');
  const [customName, setCustomName] = useState<string>('Budi (Kasir Shift 2)');
  const [customRole, setCustomRole] = useState<string>('Kasir Outlet');
  const [customUrl, setCustomUrl] = useState<string>(`${VPS_ORIGIN}/snackloop/pos`);

  const selectedApp = appsList.find((a) => a.id === selectedAppId) ?? getApp(selectedAppId) ?? appsList[0] ?? VPS_APPS[0];

  const handleCreateApp = (e: React.FormEvent) => {
    e.preventDefault();
    const slug = newAppId.trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
    const prefix = newAppPrefix.trim().toUpperCase().slice(0, 8);
    if (!slug || !newAppName.trim() || !prefix) {
      toast.error('Slug, Nama Aplikasi, dan Prefix tiket wajib diisi.');
      return;
    }
    upsertAppLocal({
      id: slug,
      name: newAppName.trim(),
      prefix,
      appUrl: newAppUrl.trim() || `${VPS_ORIGIN}/${slug}/`,
      color: newAppColor || '#0F766E',
      description: newAppDesc.trim() || 'Aplikasi Ekosistem VPS',
    });
    toast.success(`Aplikasi "${newAppName.trim()}" (${prefix}) disimpan & disinkronkan.`);
    setSelectedAppId(slug);
    setAppFormOpen(false);
    setNewAppId('');
    setNewAppName('');
    setNewAppPrefix('');
    setNewAppDesc('');
  };
  const origin =
    typeof window !== 'undefined'
      ? window.location.origin
      : 'http://localhost:5173';
  const basePath = (import.meta.env.BASE_URL || '/').replace(/\/$/, '');
  const handoffBaseUrl = `${origin}${basePath}/handoff`;

  const sampleAccounts = DEMO_ACCOUNTS.filter(
    (d) => d.app === selectedApp.id,
  );
  const sample = sampleAccounts[0] ?? {
    appId: selectedApp.id,
    uid: 'user_demo',
    name: 'User Demo',
    role: 'Member',
    fromUrl: selectedApp.appUrl,
  };

  const handoffUrlExample = `${handoffBaseUrl}?app=${encodeURIComponent(
    selectedApp.id,
  )}&uid=${encodeURIComponent(sample.uid)}&name=${encodeURIComponent(
    sample.name,
  )}&role=${encodeURIComponent(sample.role)}&from_url=${encodeURIComponent(
    sample.fromUrl ?? '',
  )}`;

  const htmlSnippet = `<!-- Tombol Help ${selectedApp.name} (${selectedApp.prefix}) -->
<a
  href="${handoffBaseUrl}?app=${selectedApp.id}&uid=${sample.uid}&name=${encodeURIComponent(
    sample.name,
  )}&role=${encodeURIComponent(sample.role)}&from_url=${encodeURIComponent(
    selectedApp.appUrl,
  )}"
  target="_blank"
  rel="noopener noreferrer"
  style="display:inline-flex;align-items:center;gap:6px;padding:8px 14px;border-radius:6px;background:${
    selectedApp.color
  };color:#fff;font:600 13px/1.2 sans-serif;text-decoration:none;"
>
  Butuh Bantuan / Lapor Kendala
</a>`;

  const jsSnippet = `// Pasang di navbar/sidebar ${selectedApp.name}
function openHelpdeskCRM(currentUser) {
  const params = new URLSearchParams({
    app: '${selectedApp.id}',
    uid: currentUser.usernameOrEmail, // contoh: '${sample.uid}'
    name: currentUser.displayName,    // contoh: '${sample.name}'
    role: currentUser.role,           // contoh: '${sample.role}'
    from_url: window.location.href,
  });
  window.open('${handoffBaseUrl}?' + params.toString(), '_blank', 'noopener');
}`;

  const quickReportSnippet = `// Laporkan langsung dari modal/popup di dalam aplikasi ${selectedApp.name}:
function submitIssueDirectly(currentUser, { subject, description, category = 'bug_error' }) {
  const params = new URLSearchParams({
    app: '${selectedApp.id}',
    uid: currentUser.usernameOrEmail,
    name: currentUser.displayName,
    role: currentUser.role,
    from_url: window.location.href,
    new: '1',
    auto_submit: '1', // Otomatis buat tiket & direct ke ruang percakapan helpdesk
    subject: subject,
    description: description,
    category: category,
  });
  window.open('${handoffBaseUrl}?' + params.toString(), '_blank', 'noopener');
}`;

  const hmacSnippet = `// Backend (Node.js / Express) pembuatan link bertanda tangan HMAC-SHA256 (Kedaluwarsa ${expiryMinutes} menit):
import crypto from 'node:crypto';

function generateSecureHandoffUrl(appId, uid, name, role, fromUrl, secret = process.env.HANDOFF_SECRET) {
  const ts = Math.floor(Date.now() / 1000);
  const payload = \`\${appId}:\${uid}:\${ts}\`;
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('hex');

  const params = new URLSearchParams({
    app: appId,
    uid,
    name,
    role,
    from_url: fromUrl,
    ts: String(ts),
    sig,
  });
  return \`${handoffBaseUrl}?\${params.toString()}\`;
}`;

  const widgetSnippet = `<!-- VPS Helpdesk Floating Widget Embed (In-Page Drawer + Fallback Tab) -->
<script 
  src="${origin}${basePath}/widget.js" 
  data-app="${selectedApp.id}"
  data-uid="user_123"
  data-name="Nama Pengguna"
  data-role="Staff"
  data-mode="drawer"${requireSig ? `\n  data-ts="<UNIX_TIMESTAMP>"\n  data-sig="<HMAC_SHA256_SIG>"` : ''}
  async>
</script>`;

  const copyText = (key: string, value: string, label: string) => {
    navigator.clipboard.writeText(value);
    setCopiedKey(key);
    toast.success(`${label} berhasil disalin ke clipboard`);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleSimulateDemo = (demo: (typeof DEMO_ACCOUNTS)[number]) => {
    const qs = new URLSearchParams({
      app: demo.app,
      uid: demo.uid,
      name: demo.name,
      role: demo.role,
      from_url: demo.fromUrl ?? '',
    });
    toast.info(`Menjalankan simulasi SSO handoff sebagai: ${demo.name}`);
    navigate(`/handoff?${qs.toString()}`);
  };

  const handleCustomHandoff = (e: React.FormEvent) => {
    e.preventDefault();
    const qs = new URLSearchParams({
      app: customApp,
      uid: customUid.trim(),
      name: customName.trim(),
      role: customRole.trim(),
      from_url: customUrl.trim(),
    });
    toast.info(`Mencoba JIT Provisioning untuk ${customApp}:${customUid.trim()}`);
    navigate(`/handoff?${qs.toString()}`);
  };

  return (
    <div className={embedded ? 'space-y-6' : 'space-y-6 p-5 sm:p-6'}>
      {!embedded && (
        <div className="border-b border-line pb-4">
          <h1 className="text-lg font-bold tracking-tight text-ink sm:text-xl">
            Generator Kode Tombol &ldquo;Help&rdquo; &amp; Simulator SSO Handoff (7 Aplikasi)
          </h1>
          <p className="mt-1 text-xs text-ink-muted">
            Pasang 1 tombol di setiap aplikasi eksternal. Saat diklik, rute{' '}
            <code className="rounded bg-subtle px-1 py-0.5 font-mono text-[11px] font-semibold text-ink">
              {basePath}/handoff
            </code>{' '}
            otomatis mengecek <code className="rounded bg-subtle px-1 py-0.5 font-mono text-[11px] font-semibold text-ink">compositeId = &quot;{'{app_slug}:{uid}'}&quot;</code>, membuatkan akun baru jika belum ada (Just-In-Time Provisioning), dan mengarahkan user ke Portal Bantuan aplikasinya.
          </p>
        </div>
      )}

      {/* Dynamic Ecosystem Apps Registry */}
      {isSuperadminRole && (
        <section className="rounded-lg border border-line bg-panel p-5 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
            <div>
              <h2 className="text-sm font-semibold text-ink">Daftar Aplikasi Ekosistem ({appsList.length})</h2>
              <p className="text-xs text-ink-muted">
                Kelola aplikasi VPS beserta prefix nomor tiket yang tersinkron ke PocketBase koleksi <code className="font-mono">apps</code>.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setAppFormOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded bg-ink px-3 py-1.5 text-xs font-semibold text-canvas hover:opacity-90"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{appFormOpen ? 'Tutup Form' : 'Tambah Aplikasi'}</span>
            </button>
          </div>

          {appFormOpen && (
            <form onSubmit={handleCreateApp} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 rounded-lg border border-line bg-canvas p-3 text-xs">
              <input
                type="text"
                required
                placeholder="Slug ID (mis: billing-pos)"
                value={newAppId}
                onChange={(e) => setNewAppId(e.target.value)}
                className="rounded border border-line bg-panel px-2.5 py-1.5 font-mono text-ink"
              />
              <input
                type="text"
                required
                placeholder="Nama Aplikasi"
                value={newAppName}
                onChange={(e) => setNewAppName(e.target.value)}
                className="rounded border border-line bg-panel px-2.5 py-1.5 text-ink"
              />
              <input
                type="text"
                required
                placeholder="Prefix (mis: BLG)"
                value={newAppPrefix}
                onChange={(e) => setNewAppPrefix(e.target.value)}
                className="rounded border border-line bg-panel px-2.5 py-1.5 font-mono uppercase text-ink"
              />
              <input
                type="url"
                required
                placeholder="URL Aplikasi"
                value={newAppUrl}
                onChange={(e) => setNewAppUrl(e.target.value)}
                className="rounded border border-line bg-panel px-2.5 py-1.5 font-mono text-ink sm:col-span-2"
              />
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={newAppColor}
                  onChange={(e) => setNewAppColor(e.target.value)}
                  className="h-8 w-10 cursor-pointer rounded border border-line bg-panel"
                  title="Warna Identitas"
                />
                <input
                  type="text"
                  placeholder="Deskripsi singkat"
                  value={newAppDesc}
                  onChange={(e) => setNewAppDesc(e.target.value)}
                  className="flex-1 rounded border border-line bg-panel px-2.5 py-1.5 text-ink"
                />
                <button type="submit" className="rounded bg-ink px-3 py-1.5 font-semibold text-canvas">
                  Simpan
                </button>
              </div>
            </form>
          )}

          <div className="flex flex-wrap gap-2">
            {appsList.map((app) => (
              <div
                key={app.id}
                className="inline-flex items-center gap-2 rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-xs"
              >
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: app.color }} />
                <span className="font-mono font-bold text-ink">{app.prefix}</span>
                <span className="text-ink-muted">{app.name}</span>
                {!VPS_APPS.some((seed) => seed.id === app.id) && (
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm(`Hapus aplikasi kustom "${app.name}"?`)) {
                        removeAppLocal(app.id);
                      }
                    }}
                    className="text-ink-muted hover:text-rose-600"
                    title="Hapus Aplikasi Kustom"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 1-Click Simulator Grid for All 7 Apps */}
      <section className="rounded-lg border border-line bg-panel p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
          <div>
            <h2 className="text-sm font-semibold text-ink">
              Simulasi 1-Klik Masuk Sebagai User dari 7 Aplikasi
            </h2>
            <p className="text-xs text-ink-muted">
              Klik salah satu tombol di bawah untuk menguji alur penuh Handoff &rarr; Auto-Create/Update User &rarr; Portal Bantuan Aplikasi.
            </p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {DEMO_ACCOUNTS.map((demo) => {
            const app = getApp(demo.app);
            return (
              <div
                key={`${demo.app}:${demo.uid}`}
                className="flex flex-col justify-between rounded-lg border border-line bg-canvas p-3.5 transition-shadow hover:shadow-sm"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="rounded px-1.5 py-0.5 font-mono text-[11px] font-bold"
                      style={{
                        backgroundColor: `${app?.color ?? '#141413'}18`,
                        color: app?.color ?? '#141413',
                      }}
                    >
                      [{app?.prefix}] {app?.name}
                    </span>
                    <span className="font-mono text-[10px] text-ink-muted">
                      {`${demo.app}:${demo.uid}`}
                    </span>
                  </div>
                  <div className="mt-2 text-xs font-semibold text-ink">
                    {demo.name}{' '}
                    <span className="font-mono font-normal text-ink-muted">
                      ({demo.uid})
                    </span>
                  </div>
                  <div className="text-[11px] text-ink-muted">
                    Role: {demo.role}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleSimulateDemo(demo)}
                  className="mt-3.5 inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-line-strong bg-panel px-3 py-1.5 text-xs font-semibold text-ink transition-colors hover:bg-ink hover:text-canvas"
                >
                  <Play className="h-3 w-3" />
                  Simulasi Klik Help ({demo.uid})
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Code Snippet Generator per App */}
      <section className="rounded-lg border border-line bg-panel p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3.5">
          <div>
            <h2 className="text-sm font-semibold text-ink">
              Potongan Kode HTML &amp; JavaScript Siap Copy-Paste
            </h2>
            <p className="text-xs text-ink-muted">
              Pilih aplikasi target untuk melihat live preview tombol dan menyalin kode integrasinya.
            </p>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {appsList.map((app) => (
              <button
                key={app.id}
                type="button"
                onClick={() => setSelectedAppId(app.id)}
                className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  selectedAppId === app.id
                    ? 'border border-ink bg-ink text-canvas font-semibold'
                    : 'border border-line bg-canvas text-ink-muted hover:text-ink'
                }`}
              >
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: app.color }}
                />
                <span>[{app.prefix}] {app.name}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Live Button Preview Card */}
        <div className="mt-4 rounded-lg border border-line bg-canvas p-4">
          <span className="text-[11px] font-medium text-ink-muted">
            Live Preview Tombol Bantuan ({selectedApp.name})
          </span>
          <div className="mt-2.5 flex items-center gap-3">
            <button
              type="button"
              onClick={() => handleSimulateDemo(sample as (typeof DEMO_ACCOUNTS)[number])}
              style={{ backgroundColor: selectedApp.color }}
              className="inline-flex items-center gap-2 rounded-md px-4 py-2 text-xs font-bold text-white shadow-sm transition-all hover:brightness-110 active:brightness-95"
            >
              <HelpCircle className="h-4 w-4" />
              <span>Butuh Bantuan / Lapor Kendala</span>
            </button>
            <span className="text-xs text-ink-muted">
              &larr; Klik untuk tes langsung membuka portal bantuan
            </span>
          </div>
        </div>

        <div className="mt-4 space-y-4">
          {/* Endpoint URL Preview */}
          <div>
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-ink">
                1. Endpoint Penerima Handoff ({selectedApp.name})
              </span>
              <button
                type="button"
                onClick={() => copyText('url', handoffUrlExample, 'Endpoint URL')}
                className="inline-flex items-center gap-1 text-xs font-medium text-ink hover:underline"
              >
                {copiedKey === 'url' ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-700" /> Disalin
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" /> Salin URL
                  </>
                )}
              </button>
            </div>
            <pre className="mt-1.5 overflow-x-auto rounded border border-line bg-subtle p-3 font-mono text-[11px] text-ink">
              {handoffUrlExample}
            </pre>
          </div>

          {/* HTML Snippet */}
          <div>
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-ink">
                2. Kode Tombol HTML Statis / Template Blade / Jinja
              </span>
              <button
                type="button"
                onClick={() => copyText('html', htmlSnippet, 'Kode HTML')}
                className="inline-flex items-center gap-1 text-xs font-medium text-ink hover:underline"
              >
                {copiedKey === 'html' ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-700" /> Disalin
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" /> Salin HTML
                  </>
                )}
              </button>
            </div>
            <pre className="mt-1.5 overflow-x-auto rounded border border-rail-line bg-rail p-3.5 font-mono text-[11px] leading-relaxed text-neutral-200">
              {htmlSnippet}
            </pre>
          </div>

          {/* JS Snippet */}
          <div>
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-ink">
                3. Fungsi Helper JavaScript / React (Dinamis sesuai sesi user login)
              </span>
              <button
                type="button"
                onClick={() => copyText('js', jsSnippet, 'Fungsi JavaScript')}
                className="inline-flex items-center gap-1 text-xs font-medium text-ink hover:underline"
              >
                {copiedKey === 'js' ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-700" /> Disalin
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" /> Salin JS
                  </>
                )}
              </button>
            </div>
            <pre className="mt-1.5 overflow-x-auto rounded border border-rail-line bg-rail p-3.5 font-mono text-[11px] leading-relaxed text-neutral-200">
              {jsSnippet}
            </pre>
          </div>

          {/* Quick Report Modal Snippet */}
          <div>
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-ink">
                4. Kirim Kendala Langsung dari Modal/Dialog Aplikasi Asal (Auto-Submit Langsung Direct ke Helpdesk)
              </span>
              <button
                type="button"
                onClick={() => copyText('quick', quickReportSnippet, 'Kode Quick Report')}
                className="inline-flex items-center gap-1 text-xs font-medium text-ink hover:underline"
              >
                {copiedKey === 'quick' ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-700" /> Disalin
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" /> Salin Kode Quick Report
                  </>
                )}
              </button>
            </div>
            <pre className="mt-1.5 overflow-x-auto rounded border border-rail-line bg-rail p-3.5 font-mono text-[11px] leading-relaxed text-neutral-200">
              {quickReportSnippet}
            </pre>
          </div>

          {/* Secure Signed Handoff Code Snippet */}
          <div>
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-ink">
                5. Keamanan Tambahan: HMAC-SHA256 Signed Link (Backend Node.js / Anti-Spoofing &amp; 15m Expiration)
              </span>
              <button
                type="button"
                onClick={() => copyText('hmac', hmacSnippet, 'Kode HMAC')}
                className="inline-flex items-center gap-1 text-xs font-medium text-ink hover:underline"
              >
                {copiedKey === 'hmac' ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-700" /> Disalin
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" /> Salin Kode HMAC
                  </>
                )}
              </button>
            </div>
            <pre className="mt-1.5 overflow-x-auto rounded border border-rail-line bg-rail p-3.5 font-mono text-[11px] leading-relaxed text-neutral-200">
              {hmacSnippet}
            </pre>
          </div>
        </div>
      </section>

      {/* Custom JIT User Provisioning Tester */}
      <section className="rounded-lg border border-line bg-panel p-5 shadow-sm">
        <div className="flex items-center gap-2 border-b border-line pb-3">
          <Sparkles className="h-4 w-4 text-ink" />
          <div>
            <h2 className="text-sm font-semibold text-ink">
              Uji Auto-Create User Baru (Just-In-Time Provisioning) &amp; Anti-Bentrok Username
            </h2>
            <p className="text-xs text-ink-muted">
              Coba masukkan username yang sama (misal <code className="font-mono">admin</code>) pada dua aplikasi berbeda untuk membuktikan pemisahan <code className="font-mono">{'{app_slug}:{uid}'}</code>.
            </p>
          </div>
        </div>

        <form
          onSubmit={handleCustomHandoff}
          className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5"
        >
          <div>
            <label className="block text-[11px] font-medium text-ink-muted">
              app (Slug Aplikasi)
            </label>
            <select
              value={customApp}
              onChange={(e) => {
                const nextApp = getApp(e.target.value);
                setCustomApp(e.target.value);
                if (nextApp) setCustomUrl(nextApp.appUrl);
              }}
              className="mt-1 w-full rounded border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-ink focus:outline-none"
            >
              {VPS_APPS.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.id} ({a.prefix})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-ink-muted">
              uid (Username / Email)
            </label>
            <input
              type="text"
              required
              value={customUid}
              onChange={(e) => setCustomUid(e.target.value)}
              className="mt-1 w-full rounded border border-line bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink focus:border-ink focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-ink-muted">
              name (Nama Tampilan)
            </label>
            <input
              type="text"
              required
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              className="mt-1 w-full rounded border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-ink focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-ink-muted">
              role (Role di Aplikasi)
            </label>
            <input
              type="text"
              required
              value={customRole}
              onChange={(e) => setCustomRole(e.target.value)}
              className="mt-1 w-full rounded border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink focus:border-ink focus:outline-none"
            />
          </div>

          <div className="flex flex-col justify-end">
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 rounded bg-ink px-3 py-1.5 text-xs font-semibold text-canvas hover:opacity-90 shadow-sm transition-opacity"
            >
              <Terminal className="h-3.5 w-3.5" />
              Jalankan Handoff
            </button>
          </div>
        </form>
      </section>

      {/* ═══ Section 4: Floating Helpdesk Widget Embed ═══ */}
      <section className="rounded-lg border border-line bg-panel p-5 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-line pb-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
              <LifeBuoy className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-ink">
                Widget Melayang (Floating Embed Widget) untuk 7 Aplikasi VPS
              </h2>
              <p className="text-xs text-ink-muted">
                Tombol bantuan interaktif di pojok kanan bawah aplikasi untuk kirim tiket, cek status, dan FAQ mandiri.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowWidgetPreview((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold shadow-2xs transition-all active:scale-95 ${
              showWidgetPreview
                ? 'bg-rose-600 text-white'
                : 'bg-ink text-canvas hover:opacity-90'
            }`}
          >
            <LifeBuoy className="h-3.5 w-3.5" />
            {showWidgetPreview ? 'Tutup Simulator Widget' : 'Uji Coba Widget Langsung'}
          </button>
        </div>

        <p className="text-xs text-ink-muted leading-relaxed">
          Salin kode berikut dan pasang di aplikasi ekosistem Anda (misal: sebelum tag <code className="font-mono text-ink">&lt;/body&gt;</code> di Snackloop, Recruiter, atau Kept). Widget otomatis mengadopsi warna brand aplikasi dan mengenali pengguna aktif:
        </p>

        {/* Snippet box */}
        <div className="relative rounded-lg border border-line bg-canvas p-4 font-mono text-xs text-ink overflow-x-auto">
          <button
            type="button"
            onClick={() =>
              copyText('snippet-widget', widgetSnippet, 'Snippet Widget Melayang')
            }
            className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 rounded border border-line bg-panel px-2 py-1 text-[11px] font-sans font-medium text-ink hover:bg-subtle transition-colors"
          >
            {copiedKey === 'snippet-widget' ? (
              <>
                <Check className="h-3 w-3 text-emerald-600" />
                <span>Tersalin</span>
              </>
            ) : (
              <>
                <Copy className="h-3 w-3 text-ink-muted" />
                <span>Salin Script</span>
              </>
            )}
          </button>
          <pre className="text-ink-muted leading-relaxed">
{widgetSnippet}
          </pre>
        </div>

        {/* Live Simulator feedback */}
        {showWidgetPreview && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/[0.04] p-3 text-xs text-emerald-900 dark:text-emerald-300 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
              <span>
                Simulator Widget aktif di pojok kanan bawah layar! Coba klik tombol bantuan melayang untuk mencoba formulir kirim tiket dan tab &ldquo;Tiket Saya&rdquo;.
              </span>
            </div>
            <FloatingHelpdeskWidget
              appId={selectedApp.id}
              externalUid="demo_simulator_staff"
              userName="Staff Kasir Simulator"
              userRole="Operator Outlet"
            />
          </div>
        )}
      </section>
    </div>
  );
}

export const AdminIntegrationPage = IntegrationTabContent;

