import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft } from 'lucide-react';
import { VPS_APPS } from '../config/vpsAppsConfig';
import { isOriginAllowed, parseHandoff, verifyHandoffSignature } from '../services/crmLogic';
import { useCrm } from '../context/CrmContext';
import { createTicket } from '../services/ticketCrmService';
import { pullPublicConfig, verifyHandoffRemote } from '../services/pbClient';
import { getSettings } from '../services/storageService';

export function HandoffRedirectPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { handoff, settings } = useCrm();
  const [error, setError] = useState<string | null>(null);
  const processedRef = useRef<string | null>(null);

  useEffect(() => {
    const currentKey = searchParams.toString();
    if (processedRef.current === currentKey) return;

    const result = parseHandoff(searchParams, VPS_APPS.map((a) => a.id));
    if (!result.ok) {
      setError(result.error);
      return;
    }

    processedRef.current = currentKey;
    const openNewForm = searchParams.get('new') === '1';
    if (searchParams.get('embed') === '1') {
      try {
        sessionStorage.setItem('vps-crm:embed', '1');
      } catch {
        // ignore
      }
    } else if (searchParams.get('embed') === '0') {
      try {
        sessionStorage.removeItem('vps-crm:embed');
      } catch {
        // ignore
      }
    }
    let cancelled = false;

    const proceedHandoff = async (requesterToken?: string) => {
      try {
        const user = await handoff(result.params, requesterToken);

        // If auto_submit is 1 and problem details are given, create ticket immediately and direct to ticket view!
        if (result.params.autoSubmit && (result.params.subject || result.params.description)) {
          const created = createTicket(user, {
            subject: result.params.subject || `Kendala dari ${result.params.app}`,
            description:
              result.params.description ||
              result.params.subject ||
              'Tidak ada deskripsi kendala tambahan.',
            category: result.params.category || 'bug_error',
            priority: result.params.priority || 'medium',
            sourcePageUrl: result.params.fromUrl,
            attachments: [],
          });
          navigate(`/portal/ticket/${created.id}`, { replace: true });
          return;
        }

        // If new ticket, auto_submit fallback, or prefilled fields are present, route to portal/new with prefilled query
        if (openNewForm || result.params.newTicket || result.params.autoSubmit || result.params.subject) {
          const forwardParams = new URLSearchParams();
          if (result.params.subject) forwardParams.set('subject', result.params.subject);
          if (result.params.description) forwardParams.set('description', result.params.description);
          if (result.params.category) forwardParams.set('category', result.params.category);
          if (result.params.priority) forwardParams.set('priority', result.params.priority);
          const qs = forwardParams.toString();
          navigate(`/portal/new${qs ? `?${qs}` : ''}`, { replace: true });
        } else {
          navigate('/portal', { replace: true });
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Gagal memproses sesi handoff aplikasi.');
        }
      }
    };

    const runVerificationAndHandoff = async () => {
      await pullPublicConfig().catch(() => {});
      if (cancelled) return;

      const latestSettings = getSettings() || settings;
      const originCandidate =
        result.params.fromUrl ||
        (typeof document !== 'undefined' &&
        document.referrer &&
        new URL(document.referrer).origin !== window.location.origin
          ? document.referrer
          : undefined);
      const allowedList = [...(latestSettings.allowedOrigins ?? [])];
      if (typeof window !== 'undefined' && allowedList.length > 0 && !allowedList.includes(window.location.origin)) {
        allowedList.push(window.location.origin);
      }

      if (!isOriginAllowed(originCandidate, allowedList)) {
        setError('Domain asal handoff tidak diizinkan dalam daftar Allowed Origins.');
        return;
      }

      const sig = searchParams.get('sig');
      const enforceSig = Boolean(latestSettings?.enforceHandoffSignatures);

      if (sig || enforceSig) {
        const remote = await verifyHandoffRemote(searchParams, originCandidate);
        if (cancelled) return;
        if (remote.handled) {
          if (!remote.valid) {
            setError(remote.reason || 'Tanda tangan keamanan link bantuan tidak valid atau kedaluwarsa.');
            return;
          }
          await proceedHandoff(remote.requesterToken);
          return;
        }

        if (!sig) {
          setError('Keamanan handoff aktif: tautan bantuan wajib menyertakan tanda tangan digital (sig).');
          return;
        }

        const secret = latestSettings?.handoffSecret || '';
        if (!secret) {
          setError('Verifikasi tanda tangan HMAC memerlukan server hook aktif atau kunci handoff terkonfigurasi.');
          return;
        }
        const maxAgeSeconds = Math.max(1, Number(latestSettings?.handoffExpiryMinutes) || 15) * 60;
        const check = await verifyHandoffSignature(searchParams, secret, undefined, maxAgeSeconds);
        if (cancelled) return;
        if (!check.valid) {
          setError(check.reason || 'Tanda tangan keamanan link bantuan tidak valid atau kedaluwarsa.');
          return;
        }
      }

      await proceedHandoff();
    };

    void runVerificationAndHandoff();
    return () => {
      cancelled = true;
    };
  }, [searchParams, handoff, settings, navigate]);

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas p-4 text-ink">
        <div className="w-full max-w-md rounded border border-red-300 bg-panel p-6">
          <div className="flex items-center gap-2 text-sm font-semibold text-red-700">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            Link Handoff Tidak Valid
          </div>
          <p className="mt-2 text-xs leading-relaxed text-ink-muted">{error}</p>
          <div className="mt-4 rounded border border-line bg-subtle p-3 font-mono text-[11px] text-ink-muted">
            Contoh format URL yang benar:
            <div className="mt-1 break-all text-ink">
              /handoff?app=snackloop&amp;uid=staff1&amp;name=Staff&amp;role=Staff%20Rekap
            </div>
          </div>
          <div className="mt-4 flex justify-end">
            <Link
              to="/login"
              className="inline-flex items-center gap-1.5 rounded bg-ink px-3.5 py-2 text-xs font-semibold text-canvas hover:opacity-90"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Kembali ke Halaman Login
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas p-4 text-ink">
      <div className="rounded border border-line bg-panel px-6 py-5 text-center">
        <div className="font-mono text-xs font-semibold text-ink">
          Memverifikasi Identitas Aplikasi Asal...
        </div>
        <p className="mt-1 text-xs text-ink-muted">
          Menyiapkan sesi portal bantuan untuk{' '}
          <span className="font-mono text-ink">
            {searchParams.get('app')}:{searchParams.get('uid')}
          </span>
        </p>
      </div>
    </div>
  );
}
