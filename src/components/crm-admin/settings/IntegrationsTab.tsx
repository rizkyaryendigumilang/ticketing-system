import React, { useState } from 'react';
import { Send, TerminalSquare } from 'lucide-react';
import { useCrm } from '../../../context/CrmContext';
import { useToast } from '../../../context/ToastContext';
import { IntegrationTabContent } from '../../../pages/admin/AdminIntegrationPage';
import { testWebhookRemote } from '../../../services/pbClient';
import { safeHttpUrl } from '../../../services/crmLogic';

export function IntegrationsTab() {
  const { settings, updateSettings, t } = useCrm();
  const toast = useToast();

  const [outboundWebhookEnabled, setOutboundWebhookEnabled] = useState(
    settings.outboundWebhookEnabled,
  );
  const [outboundWebhookUrl, setOutboundWebhookUrl] = useState(
    settings.outboundWebhookUrl,
  );
  const [testingWebhook, setTestingWebhook] = useState(false);

  const handleSaveWebhook = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleanUrl = outboundWebhookUrl.trim();
    if (outboundWebhookEnabled && !safeHttpUrl(cleanUrl)) {
      toast.error('URL webhook harus diawali http:// atau https://.');
      return;
    }
    updateSettings({
      ...settings,
      outboundWebhookEnabled,
      outboundWebhookUrl: cleanUrl ? safeHttpUrl(cleanUrl) || '' : '',
    });
    toast.success(t('settings.saved'));
  };

  const handleTestWebhook = async () => {
    const cleanUrl = safeHttpUrl(outboundWebhookUrl.trim());
    if (!cleanUrl) {
      toast.error('Masukkan URL webhook http(s):// yang valid terlebih dahulu.');
      return;
    }
    setTestingWebhook(true);
    try {
      const res = await testWebhookRemote(cleanUrl);
      if (res.ok) {
        toast.success(`Uji webhook berhasil (HTTP ${res.status ?? 200}).`);
      } else {
        toast.error(res.message || `Webhook merespons HTTP ${res.status ?? 'gagal'}.`);
      }
    } catch {
      toast.error('Gagal menghubungi URL webhook (periksa endpoint / CORS).');
    } finally {
      setTestingWebhook(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Embedded Interactive Code Generator */}
      <IntegrationTabContent embedded />

      {/* Outbound Webhook Section */}
      <div className="rounded-lg border border-line bg-panel p-5 shadow-xs text-xs">
        <div className="flex items-center gap-2 border-b border-line pb-3">
          <TerminalSquare className="h-4 w-4 text-ink" />
          <h2 className="text-sm font-semibold text-ink">Outbound Webhook</h2>
        </div>
        <p className="mt-2 text-ink-muted">
          Kirimkan payload HTTP POST JSON saat tiket dibuat atau diselesaikan ke endpoint eksternal.
        </p>

        <form onSubmit={handleSaveWebhook} className="mt-4 space-y-3 max-w-lg">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={outboundWebhookEnabled}
              onChange={(e) => setOutboundWebhookEnabled(e.target.checked)}
              className="h-4 w-4 rounded border-line text-ink"
            />
            <span className="font-semibold text-ink">Aktifkan Outbound Webhook</span>
          </label>

          <div>
            <label className="block font-medium text-ink">Target Webhook URL</label>
            <input
              type="url"
              value={outboundWebhookUrl}
              onChange={(e) => setOutboundWebhookUrl(e.target.value)}
              placeholder="https://api.domain.com/webhooks/helpdesk"
              className="mt-1 w-full rounded border border-line bg-canvas px-3 py-2 font-mono text-xs text-ink focus:border-ink focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              className="rounded bg-ink px-4 py-2 font-semibold text-canvas shadow-xs hover:opacity-90 active:scale-95 transition-all"
            >
              {t('settings.saveChanges')}
            </button>
            <button
              type="button"
              disabled={testingWebhook}
              onClick={handleTestWebhook}
              className="inline-flex items-center gap-1.5 rounded border border-line bg-subtle px-3 py-2 font-medium text-ink hover:border-line-strong active:scale-95 transition-all disabled:opacity-50"
            >
              <Send className="h-3 w-3" />
              <span>{testingWebhook ? 'Mengirim...' : 'Uji Webhook'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
