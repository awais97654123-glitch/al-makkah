import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { MonitorDown, Smartphone, WifiOff, X, CheckCircle2, ShieldCheck } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'header' | 'menu';
  onAction?: () => void;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'header',
  onAction,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) {
        onAction?.();
      }
      return;
    }
    setShowGuide(true);
  };

  const guideModal = showGuide
    ? createPortal(
        <div
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Install Desktop App"
        >
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
                  {isIOS ? (
                    <Smartphone className="w-4 h-4" />
                  ) : (
                    <MonitorDown className="w-4 h-4" />
                  )}
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900 font-display">
                    {isIOS
                      ? 'Install on iPhone / iPad'
                      : 'Install Al-Makkah POS on Shop PC'}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Standalone desktop app · Google Sign-In · All Firebase data synced
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close install guide"
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs text-slate-700 leading-relaxed">
              {isIOS ? (
                <ol className="space-y-2.5 list-decimal pl-4">
                  <li>
                    Tap the <strong className="text-slate-900">Share</strong> button in the
                    Safari toolbar.
                  </li>
                  <li>
                    Scroll down and tap{' '}
                    <strong className="text-slate-900">Add to Home Screen</strong>.
                  </li>
                  <li>
                    Sign in with your existing Google account to load all shop bills and
                    inventory automatically.
                  </li>
                </ol>
              ) : (
                <ol className="space-y-2.5 list-decimal pl-4">
                  <li>
                    Open your live app link directly in{' '}
                    <strong className="text-slate-900">Google Chrome</strong> or{' '}
                    <strong className="text-slate-900">Microsoft Edge</strong> on the shop PC
                    (outside the preview frame).
                  </li>
                  <li>
                    Click the <strong className="text-slate-900">Install App</strong> icon in
                    the browser address bar (or browser menu{' '}
                    <strong className="text-slate-900">⋮ → Cast, save, and share → Install page as app</strong>
                    ).
                  </li>
                  <li>
                    Windows will create a{' '}
                    <strong className="text-slate-900">Desktop &amp; Start Menu shortcut</strong>{' '}
                    that launches Al-Makkah POS in its own window without browser tabs.
                  </li>
                </ol>
              )}

              <div className="rounded-xl bg-emerald-50 border border-emerald-200/80 p-3 flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                <p className="text-[11.5px] text-emerald-900">
                  <strong>100% Data Safe:</strong> Signing in with the shopkeeper&apos;s
                  existing Google Account loads all old sales, stock, charging tickets, and
                  customer bills automatically from Firebase with offline caching built in.
                </p>
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="px-4 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-xl transition-colors cursor-pointer"
              >
                Got it
              </button>
            </div>
          </div>
        </div>,
        document.body
      )
    : null;

  if (variant === 'header') {
    // Keep top header ultra-clean: only show the 1-click header button when directly installable (or iOS)
    if (!isInstallable && !isIOS) {
      return null;
    }
    return (
      <>
        <button
          type="button"
          onClick={() => void handleClick()}
          title="Install Al-Makkah POS as a standalone Desktop App"
          className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold shadow-xs transition-colors whitespace-nowrap cursor-pointer"
        >
          <MonitorDown className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden sm:inline">
            {isIOS ? 'Install App' : 'Install Desktop App'}
          </span>
        </button>
        {guideModal}
      </>
    );
  }

  // Menu variant inside Profile dropdown: always available until installed
  return (
    <>
      <button
        type="button"
        role="menuitem"
        onClick={() => void handleClick()}
        className="w-full flex items-start gap-2.5 px-2.5 py-2 rounded-xl text-left hover:bg-blue-50/70 transition-colors cursor-pointer"
      >
        <div className="w-7 h-7 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0 mt-0.5">
          {isInstallable ? (
            <MonitorDown className="w-3.5 h-3.5" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-900">
              {isIOS ? 'Install on iPhone / iPad' : 'Install Desktop App (PC)'}
            </span>
            {isInstallable && (
              <span className="text-[10px] font-bold text-blue-700">1-Click</span>
            )}
          </div>
          <p className="text-[11px] text-slate-500 truncate">
            {isInstallable
              ? 'Add shortcut to Windows Desktop & Start Menu'
              : 'Desktop app setup guide for shop PC'}
          </p>
        </div>
      </button>
      {guideModal}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="no-print fixed bottom-[68px] lg:bottom-4 left-3 right-3 sm:right-auto z-50 flex items-center gap-2 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white shadow-lg"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>Offline Mode — Cached shop data active, will sync when online.</span>
    </div>
  );
};
