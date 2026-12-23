import { Suspense, useCallback, useEffect, useState, useTransition } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ShopProvider, useShop } from './context/ShopContext';
import { AuthScreen } from './components/AuthScreen';
import { Layout } from './components/Layout';
import { SellingPage } from './pages/SellingPage';
import { BarcodeQuickBillModal } from './components/BarcodeQuickBillModal';
import { ReceiptModal } from './components/ReceiptModal';
import { UniversalBillScannerModal } from './components/UniversalBillScannerModal';
import { PublicBillViewer } from './components/PublicBillViewer';
import { MobileRemoteScanner } from './components/MobileRemoteScanner';
import type { NavPage, ShopBarcodeItem } from './types/pos';
import { decodeBillFromUrlParam, type PublicBillPayload } from './utils/qrBill';
import { lazyWithRetry } from './utils/lazyRetry';
import {
  clearPhonePairParams,
  loadActivePcScannerSession,
  loadPhonePairParams,
  parsePairParamsFromUrl,
  savePhonePairParams,
  type RemotePairParams,
} from './utils/remoteScanner';

// Code-split secondary pages (Recharts/secondary workflows) for fast initial load,
// while core print/scanner/QR views stay statically bundled so Vercel updates never break Print or QR Scan.
const loadDashboardPage = () => import('./pages/DashboardPage');
const loadInventoryPage = () => import('./pages/InventoryPage');
const loadChargingPage = () => import('./pages/ChargingPage');
const loadReturnsPage = () => import('./pages/ReturnsPage');
const loadTehzabPage = () => import('./pages/TehzabPage');
const loadTerminalPage = () => import('./pages/TerminalPage');
const loadExpensesPage = () => import('./pages/ExpensesPage');
const loadWarrantyPage = () => import('./pages/WarrantyPage');
const loadClaimsPage = () => import('./pages/ClaimsPage');
const loadKhataPage = () => import('./pages/KhataPage');
const loadHistoryPage = () => import('./pages/HistoryPage');
const loadSettingsPage = () => import('./pages/SettingsPage');

const PAGE_PREFETCHERS: Partial<Record<NavPage, () => Promise<unknown>>> = {
  dashboard: loadDashboardPage,
  inventory: loadInventoryPage,
  charging: loadChargingPage,
  returns: loadReturnsPage,
  tehzab: loadTehzabPage,
  terminal: loadTerminalPage,
  expenses: loadExpensesPage,
  warranty: loadWarrantyPage,
  claims: loadClaimsPage,
  khata: loadKhataPage,
  history: loadHistoryPage,
  settings: loadSettingsPage,
};

const DashboardPage = lazyWithRetry(() =>
  loadDashboardPage().then((m) => ({ default: m.DashboardPage }))
);
const InventoryPage = lazyWithRetry(() =>
  loadInventoryPage().then((m) => ({ default: m.InventoryPage }))
);
const ChargingPage = lazyWithRetry(() =>
  loadChargingPage().then((m) => ({ default: m.ChargingPage }))
);
const ReturnsPage = lazyWithRetry(() =>
  loadReturnsPage().then((m) => ({ default: m.ReturnsPage }))
);
const TehzabPage = lazyWithRetry(() =>
  loadTehzabPage().then((m) => ({ default: m.TehzabPage }))
);
const TerminalPage = lazyWithRetry(() =>
  loadTerminalPage().then((m) => ({ default: m.TerminalPage }))
);
const ExpensesPage = lazyWithRetry(() =>
  loadExpensesPage().then((m) => ({ default: m.ExpensesPage }))
);
const WarrantyPage = lazyWithRetry(() =>
  loadWarrantyPage().then((m) => ({ default: m.WarrantyPage }))
);
const ClaimsPage = lazyWithRetry(() =>
  loadClaimsPage().then((m) => ({ default: m.ClaimsPage }))
);
const KhataPage = lazyWithRetry(() =>
  loadKhataPage().then((m) => ({ default: m.KhataPage }))
);
const HistoryPage = lazyWithRetry(() =>
  loadHistoryPage().then((m) => ({ default: m.HistoryPage }))
);
const SettingsPage = lazyWithRetry(() =>
  loadSettingsPage().then((m) => ({ default: m.SettingsPage }))
);

const PAGE_STORAGE_KEY = 'al_makka_active_page';

const SHORTCUT_PAGES: NavPage[] = [
  'dashboard',
  'selling',
  'inventory',
  'charging',
  'returns',
  'tehzab',
  'terminal',
  'warranty',
  'claims',
  'history',
];

const ALL_PAGES: NavPage[] = [...SHORTCUT_PAGES, 'khata', 'expenses', 'settings'];

function getInitialPage(): NavPage {
  try {
    const saved = sessionStorage.getItem(PAGE_STORAGE_KEY) as NavPage | null;
    if (saved && ALL_PAGES.includes(saved)) return saved;
  } catch {
    // Ignore storage access errors
  }
  return 'selling';
}

function getInitialPublicBill(): PublicBillPayload | null {
  if (typeof window === 'undefined') return null;
  const param = new URLSearchParams(window.location.search).get('bill');
  return param ? decodeBillFromUrlParam(param) : null;
}

function getInitialPairParams(): RemotePairParams | null {
  if (typeof window === 'undefined') return null;
  const fromUrl = parsePairParamsFromUrl(window.location.search);
  if (fromUrl) {
    savePhonePairParams(fromUrl);
    return fromUrl;
  }
  if (new URLSearchParams(window.location.search).get('scanner') === '1') {
    return loadPhonePairParams();
  }
  return null;
}

function PageFallback() {
  return (
    <div className="space-y-5 animate-pulse" aria-label="Loading view">
      <div className="h-20 bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between">
        <div className="space-y-2">
          <div className="h-4 w-44 bg-slate-200 rounded" />
          <div className="h-3 w-64 bg-slate-100 rounded" />
        </div>
        <div className="h-8 w-40 bg-slate-100 rounded-lg hidden sm:block" />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-28 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="h-3 w-24 bg-slate-100 rounded" />
            <div className="h-6 w-32 bg-slate-200 rounded" />
            <div className="h-2.5 w-28 bg-slate-100 rounded" />
          </div>
        ))}
      </div>
      <div className="h-72 bg-white border border-slate-200 rounded-xl p-5" />
    </div>
  );
}

function AppShell() {
  const {
    user,
    isHydratedSession,
    authLoading,
    shopProfile,
    activeReceipt,
    enqueueBarcodeScan,
  } = useShop();
  const [activePage, setActivePage] = useState<NavPage>(getInitialPage);
  const [isPending, startTransition] = useTransition();
  const [universalScannerOpen, setUniversalScannerOpen] = useState(false);
  const [scannerMounted, setScannerMounted] = useState(false);
  const [openMobilePairSignal, setOpenMobilePairSignal] = useState(0);
  const [mobileScannerConnected, setMobileScannerConnected] = useState(false);
  const [externalScanPayload, setExternalScanPayload] = useState<{
    code: string;
    seq: number;
  } | null>(null);

  const handleNavigate = useCallback((page: NavPage) => {
    startTransition(() => {
      setActivePage(page);
    });
    try {
      sessionStorage.setItem(PAGE_STORAGE_KEY, page);
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const handlePrefetchPage = useCallback((page: NavPage) => {
    const loader = PAGE_PREFETCHERS[page];
    if (loader) {
      void loader();
    }
  }, []);

  const handleOpenScanner = useCallback(() => {
    setScannerMounted(true);
    setUniversalScannerOpen(true);
  }, []);

  const handleCloseScanner = useCallback(() => {
    setUniversalScannerOpen(false);
  }, []);

  const handleOpenMobilePair = useCallback(() => {
    setScannerMounted(true);
    setUniversalScannerOpen(true);
    setOpenMobilePairSignal((n) => n + 1);
  }, []);

  const handleBarcodeScanned = useCallback(
    (item: ShopBarcodeItem) => {
      enqueueBarcodeScan(item);
    },
    [enqueueBarcodeScan]
  );

  const handleRouteExternalBillScan = useCallback((rawCode: string) => {
    setScannerMounted(true);
    setUniversalScannerOpen(true);
    setExternalScanPayload((prev) => ({ code: rawCode, seq: (prev?.seq || 0) + 1 }));
  }, []);

  // Instant Alt+1..9 / Alt+0 keyboard navigation across POS pages
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const idx = e.key === '0' ? 9 : Number(e.key) - 1;
      if (idx >= 0 && idx < SHORTCUT_PAGES.length) {
        e.preventDefault();
        handleNavigate(SHORTCUT_PAGES[idx]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleNavigate]);

  // Zero-preloader boot: if warm session exists OR user is verified with profile, open POS immediately
  const canEnterWorkspace =
    isHydratedSession ||
    Boolean(
      user &&
        user.emailVerified &&
        shopProfile &&
        shopProfile.ownerId === user.uid
    );

  // Auto-mount background scanner listener on PC boot whenever an all-day phone pairing session is active
  useEffect(() => {
    if (!canEnterWorkspace) return;
    const ownerId = user?.uid || shopProfile?.ownerId;
    if (!ownerId) return;
    const persisted = loadActivePcScannerSession(ownerId);
    if (persisted) {
      setScannerMounted(true);
    }
  }, [canEnterWorkspace, user?.uid, shopProfile?.ownerId]);

  // Preload all POS page chunks in two staggered idle batches so every navigation opens instantaneously
  useEffect(() => {
    if (!canEnterWorkspace) return;
    const warmPrimaryBatch = () => {
      void loadDashboardPage();
      void loadInventoryPage();
      void loadChargingPage();
      void loadTehzabPage();
      void loadTerminalPage();
      void loadExpensesPage();
    };
    const warmSecondaryBatch = () => {
      void loadReturnsPage();
      void loadWarrantyPage();
      void loadClaimsPage();
      void loadKhataPage();
      void loadHistoryPage();
      void loadSettingsPage();
    };
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    let idleId1: number | null = null;
    let idleId2: number | null = null;
    const timer1 = window.setTimeout(() => {
      if (typeof w.requestIdleCallback === 'function') {
        idleId1 = w.requestIdleCallback(warmPrimaryBatch, { timeout: 1500 });
      } else {
        warmPrimaryBatch();
      }
    }, 350);
    const timer2 = window.setTimeout(() => {
      if (typeof w.requestIdleCallback === 'function') {
        idleId2 = w.requestIdleCallback(warmSecondaryBatch, { timeout: 2500 });
      } else {
        warmSecondaryBatch();
      }
    }, 1200);
    return () => {
      window.clearTimeout(timer1);
      window.clearTimeout(timer2);
      if (idleId1 !== null && typeof w.cancelIdleCallback === 'function') {
        w.cancelIdleCallback(idleId1);
      }
      if (idleId2 !== null && typeof w.cancelIdleCallback === 'function') {
        w.cancelIdleCallback(idleId2);
      }
    };
  }, [canEnterWorkspace]);

  if (!canEnterWorkspace) {
    if (authLoading) {
      return (
        <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6">
          <div className="text-center space-y-2">
            <p className="text-lg font-extrabold tracking-tight text-slate-900 font-display">
              Al Makka Battery
            </p>
            <p className="text-xs font-medium text-slate-500">
              Restoring your shop session...
            </p>
          </div>
        </div>
      );
    }
    return <AuthScreen />;
  }

  return (
    <>
      <Layout
        activePage={activePage}
        onNavigate={handleNavigate}
        onPrefetchPage={handlePrefetchPage}
        onOpenScanner={handleOpenScanner}
        onOpenMobilePair={handleOpenMobilePair}
        mobileScannerConnected={mobileScannerConnected}
        isNavigating={isPending}
      >
        <div key={activePage} className="page-enter">
          <Suspense fallback={<PageFallback />}>
            {activePage === 'dashboard' && (
              <DashboardPage
                onNavigate={handleNavigate}
                onOpenScanner={handleOpenScanner}
                onOpenBillInScanner={handleRouteExternalBillScan}
              />
            )}
            {activePage === 'selling' && <SellingPage />}
            {activePage === 'inventory' && <InventoryPage />}
            {activePage === 'charging' && (
              <ChargingPage
                onOpenMobilePair={handleOpenMobilePair}
                mobileScannerConnected={mobileScannerConnected}
              />
            )}
            {activePage === 'returns' && <ReturnsPage />}
            {activePage === 'tehzab' && <TehzabPage />}
            {activePage === 'terminal' && <TerminalPage />}
            {activePage === 'expenses' && <ExpensesPage />}
            {activePage === 'warranty' && (
              <WarrantyPage onOpenScanner={handleOpenScanner} onNavigate={handleNavigate} />
            )}
            {activePage === 'claims' && <ClaimsPage onNavigate={handleNavigate} />}
            {activePage === 'khata' && <KhataPage onNavigate={handleNavigate} />}
            {activePage === 'history' && <HistoryPage />}
            {activePage === 'settings' && <SettingsPage />}
          </Suspense>
        </div>
      </Layout>

      {activeReceipt && <ReceiptModal />}

      <BarcodeQuickBillModal onOpenBillScan={handleRouteExternalBillScan} />

      {(scannerMounted || universalScannerOpen || mobileScannerConnected) && (
        <UniversalBillScannerModal
          open={universalScannerOpen}
          openMobilePairSignal={openMobilePairSignal}
          onOpen={handleOpenScanner}
          onClose={handleCloseScanner}
          onMobileConnectionChange={setMobileScannerConnected}
          onBarcodeScanned={handleBarcodeScanned}
          externalScanPayload={externalScanPayload}
        />
      )}
    </>
  );
}

export default function App() {
  const [publicBill, setPublicBill] = useState<PublicBillPayload | null>(getInitialPublicBill);
  const [pairParams, setPairParams] = useState<RemotePairParams | null>(getInitialPairParams);

  const handleExitRemoteScanner = useCallback(() => {
    clearPhonePairParams();
    try {
      window.history.replaceState({}, '', window.location.pathname);
    } catch {
      // Ignore history state restrictions
    }
    setPairParams(null);
  }, []);

  const handleExitPublicBill = useCallback(() => {
    try {
      window.history.replaceState({}, '', window.location.pathname);
    } catch {
      // Ignore history state restrictions
    }
    setPublicBill(null);
  }, []);

  // If opened on a mobile phone via PC's Pairing QR (?pair=...), launch the Mobile Camera Scanner immediately
  if (pairParams) {
    return <MobileRemoteScanner params={pairParams} onExit={handleExitRemoteScanner} />;
  }

  // If opened from ANY scanned QR code (?bill=...), immediately display the direct Digital Bill Image
  if (publicBill) {
    return <PublicBillViewer payload={publicBill} onExitToApp={handleExitPublicBill} />;
  }

  return (
    <ErrorBoundary>
      <ShopProvider>
        <AppShell />
      </ShopProvider>
    </ErrorBoundary>
  );
}
