import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class AppErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || 'Terjadi kesalahan antarmuka yang tidak terduga.' };
  }

  componentDidCatch(error: Error) {
    console.error('Unhandled UI Error:', error);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas p-6 text-ink">
        <div className="w-full max-w-md rounded-2xl border border-line bg-panel p-6 shadow-card space-y-4">
          <div className="flex items-center gap-2.5 text-rose-600">
            <AlertTriangle className="h-5 w-5 shrink-0" />
            <h1 className="text-base font-bold text-ink">Gangguan Render Aplikasi</h1>
          </div>
          <p className="text-xs leading-relaxed text-ink-muted">
            Sebagian komponen mengalami kendala saat ditampilkan. Data lokal Anda tetap aman.
          </p>
          <div className="rounded-lg border border-line bg-subtle p-3 font-mono text-[11px] text-ink-muted break-words">
            {this.state.message}
          </div>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center gap-2 rounded-lg bg-ink px-4 py-2 text-xs font-semibold text-canvas hover:opacity-90"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Muat Ulang Halaman
          </button>
        </div>
      </div>
    );
  }
}
