import React from 'react';
import { AlertTriangle, RotateCcw, Copy, Check, Download, Trash2 } from 'lucide-react';
import { logIncident } from '../utils/diagnostics';
import { downloadLatestEmergencySnapshot } from '../utils/backup';

interface State {
  hasError: boolean;
  errorMessage: string;
  rawDetails: string;
  copied: boolean;
  backupDownloaded: boolean;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
      rawDetails: '',
      copied: false,
      backupDownloaded: false,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<State> {
    let readable = error.message || 'An unexpected error occurred.';
    let rawDetails = error.stack || error.message || '';
    try {
      const parsed = JSON.parse(error.message);
      if (parsed && typeof parsed.error === 'string') {
        readable = `Database permission or sync issue (${parsed.operationType} on ${parsed.path || 'record'}): ${parsed.error}`;
        rawDetails = JSON.stringify(parsed, null, 2);
      }
    } catch {
      // Keep raw error message
    }
    return { hasError: true, errorMessage: readable, rawDetails };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('Application ErrorBoundary caught:', error, info);
    logIncident({
      severity: 'error',
      source: 'boundary',
      message: error.message || 'React ErrorBoundary crash',
      stack: `${error.stack || ''}\n${info.componentStack || ''}`,
    });
  }

  handleCopyDetails = () => {
    const payload = `Al Makka Battery POS Error Report\nTime: ${new Date().toISOString()}\nMessage: ${this.state.errorMessage}\n\nDetails:\n${this.state.rawDetails}`;
    navigator.clipboard
      ?.writeText(payload)
      .then(() => {
        this.setState({ copied: true });
        setTimeout(() => this.setState({ copied: false }), 2500);
      })
      .catch(() => {
        // Ignore clipboard denial
      });
  };

  handleEmergencyBackup = () => {
    const ok = downloadLatestEmergencySnapshot();
    if (ok) {
      this.setState({ backupDownloaded: true });
    }
  };

  handleResetCacheAndReload = () => {
    try {
      const keysToClear = Object.keys(localStorage).filter(
        (k) => k.startsWith('al_makka_pos_warm_') || k === 'al_makka_last_uid'
      );
      keysToClear.forEach((k) => localStorage.removeItem(k));
    } catch {
      // Ignore storage restrictions
    }
    const finalizeReload = () => window.location.reload();
    try {
      const tasks: Promise<unknown>[] = [];
      if (typeof caches !== 'undefined') {
        tasks.push(caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k)))));
      }
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        tasks.push(
          navigator.serviceWorker
            .getRegistrations()
            .then((regs) => Promise.all(regs.map((r) => r.unregister())))
        );
      }
      if (tasks.length > 0) {
        void Promise.allSettled(tasks).finally(finalizeReload);
        return;
      }
    } catch {
      // Fallback to direct reload
    }
    finalizeReload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
          <div className="max-w-xl w-full bg-white border border-slate-200 rounded-xl p-7 shadow-sm space-y-5">
            <div className="flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-lg bg-red-50 text-red-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-lg font-extrabold text-slate-900 font-display">
                  Application Recovery Mode
                </h1>
                <p className="text-xs text-slate-500 mt-0.5">
                  Your cloud database records remain safe. Use the recovery tools below to resume or export diagnostics.
                </p>
              </div>
            </div>

            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 font-mono-num break-words max-h-40 overflow-y-auto">
              {this.state.errorMessage}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                Reload Application
              </button>

              <button
                type="button"
                onClick={this.handleResetCacheAndReload}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear Cache &amp; Resync
              </button>

              <button
                type="button"
                onClick={this.handleCopyDetails}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
              >
                {this.state.copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    Copied Report
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy Error Report
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={this.handleEmergencyBackup}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                {this.state.backupDownloaded ? 'Snapshot Downloaded' : 'Emergency Backup'}
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
