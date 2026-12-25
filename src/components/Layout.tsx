import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutDashboard,
  ShoppingCart,
  Package,
  BatteryCharging,
  RotateCcw,
  Droplets,
  History,
  Settings,
  LogOut,
  Menu,
  X,
  CheckCircle2,
  AlertCircle,
  Info,
  QrCode,
  Smartphone,
  ChevronDown,
  ScanLine,
  User,
  Bell,
  Lock,
  Printer,
  Search,
  Pencil,
  Trash2,
  ShieldCheck,
  ShieldAlert,
  ClipboardCheck,
  Cable,
  Wallet,
  RefreshCw,
  BookOpen,
} from 'lucide-react';
import { useActivityLogs, useShop, useToasts } from '../context/ShopContext';
import type { NavPage, ShopActivityLog } from '../types/pos';
import { resolveReceiptShopName } from '../utils/qrBill';
import { isChargingTicketDelivered } from '../utils/charging';
import { ShopBrandLogo } from './ShopBrandLogo';
import { OfflineIndicator, PWAInstallButton } from './PWAInstallButton';

interface LayoutProps {
  activePage: NavPage;
  onNavigate: (page: NavPage) => void;
  onPrefetchPage?: (page: NavPage) => void;
  onOpenScanner: () => void;
  onOpenMobilePair: () => void;
  mobileScannerConnected: boolean;
  isNavigating?: boolean;
  children: React.ReactNode;
}

const PRIMARY_NAV_ITEMS: {
  id: NavPage;
  label: string;
  shortcut: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'dashboard', label: 'Dashboard', shortcut: 'Alt+1', icon: LayoutDashboard },
  { id: 'selling', label: 'Selling', shortcut: 'Alt+2', icon: ShoppingCart },
  { id: 'inventory', label: 'Inventory', shortcut: 'Alt+3', icon: Package },
  { id: 'charging', label: 'Charging', shortcut: 'Alt+4', icon: BatteryCharging },
  { id: 'returns', label: 'Returns', shortcut: 'Alt+5', icon: RotateCcw },
  { id: 'tehzab', label: 'Tehzab', shortcut: 'Alt+6', icon: Droplets },
  { id: 'terminal', label: 'Terminal', shortcut: 'Alt+7', icon: Cable },
  { id: 'expenses', label: 'Kharcha', shortcut: 'Menu', icon: Wallet },
  { id: 'khata', label: 'Khata', shortcut: 'Menu', icon: BookOpen },
  { id: 'warranty', label: 'Warranty', shortcut: 'Alt+8', icon: ShieldCheck },
  { id: 'claims', label: 'Claim', shortcut: 'Alt+9', icon: ClipboardCheck },
];

const PROFILE_NAV_ITEMS: {
  id: NavPage;
  label: string;
  description: string;
  shortcut: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    id: 'history',
    label: 'History & Statements',
    description: 'Sales, charging, kharcha & A4 print',
    shortcut: 'Alt+0',
    icon: History,
  },
  {
    id: 'settings',
    label: 'Settings',
    description: 'Barcodes, profile, backup & restore',
    shortcut: 'Menu',
    icon: Settings,
  },
];

function getUserInitials(name?: string, email?: string): string {
  const source = (name || email || 'U').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

type NotificationFilter = 'all' | 'changes' | 'prints' | 'searches' | 'operations';

const NOTIF_SEEN_PREFIX = 'al_makka_notif_seen_';

function getLogTimeMs(log: ShopActivityLog): number {
  const ts = log.createdAt;
  if (!ts) return 0;
  if (typeof ts.toMillis === 'function') return ts.toMillis();
  const raw = ts as unknown as { seconds?: number };
  return typeof raw.seconds === 'number' ? raw.seconds * 1000 : 0;
}

function formatActivityTime(ms: number): string {
  if (!ms) return 'Just now';
  const date = new Date(ms);
  return date.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function getActivityMeta(log: ShopActivityLog): {
  tag: string;
  toneClass: string;
  iconBgClass: string;
  icon: React.ComponentType<{ className?: string }>;
} {
  if (log.action.endsWith('_delete')) {
    return {
      tag: 'DELETED',
      toneClass: 'text-red-700',
      iconBgClass: 'bg-red-50 text-red-700',
      icon: Trash2,
    };
  }
  if (log.action.endsWith('_edit') || log.action === 'inventory_stock') {
    return {
      tag: 'EDITED',
      toneClass: 'text-amber-700',
      iconBgClass: 'bg-amber-50 text-amber-700',
      icon: Pencil,
    };
  }
  if (log.category === 'print') {
    return {
      tag: 'PRINTED',
      toneClass: 'text-blue-700',
      iconBgClass: 'bg-blue-50 text-blue-700',
      icon: Printer,
    };
  }
  if (log.category === 'search') {
    return {
      tag: 'SCANNED / SEARCHED',
      toneClass: 'text-indigo-700',
      iconBgClass: 'bg-indigo-50 text-indigo-700',
      icon: Search,
    };
  }
  if (log.category === 'security') {
    return {
      tag: 'SECURITY',
      toneClass: 'text-slate-700',
      iconBgClass: 'bg-slate-100 text-slate-700',
      icon: ShieldCheck,
    };
  }
  if (log.category === 'khata') {
    return {
      tag: 'KHATA',
      toneClass: 'text-rose-700',
      iconBgClass: 'bg-rose-50 text-rose-700',
      icon: BookOpen,
    };
  }
  if (log.category === 'charging') {
    return {
      tag: 'CHARGING',
      toneClass: 'text-amber-700',
      iconBgClass: 'bg-amber-50 text-amber-700',
      icon: BatteryCharging,
    };
  }
  if (log.category === 'tehzab') {
    return {
      tag: 'TEHZAB',
      toneClass: 'text-cyan-700',
      iconBgClass: 'bg-cyan-50 text-cyan-700',
      icon: Droplets,
    };
  }
  if (log.category === 'terminal') {
    return {
      tag: 'TERMINAL',
      toneClass: 'text-indigo-700',
      iconBgClass: 'bg-indigo-50 text-indigo-700',
      icon: Cable,
    };
  }
  if (log.category === 'expense') {
    return {
      tag: 'KHARCHA',
      toneClass: 'text-rose-700',
      iconBgClass: 'bg-rose-50 text-rose-700',
      icon: Wallet,
    };
  }
  if (log.category === 'warranty') {
    return {
      tag: 'WARRANTY OUT',
      toneClass: 'text-red-700',
      iconBgClass: 'bg-red-50 text-red-700',
      icon: ShieldAlert,
    };
  }
  if (log.category === 'return') {
    return {
      tag: 'RETURN',
      toneClass: 'text-red-700',
      iconBgClass: 'bg-red-50 text-red-700',
      icon: RotateCcw,
    };
  }
  if (log.category === 'inventory') {
    return {
      tag: 'STOCK',
      toneClass: 'text-slate-700',
      iconBgClass: 'bg-slate-100 text-slate-700',
      icon: Package,
    };
  }
  return {
    tag: 'SALE',
    toneClass: 'text-emerald-700',
    iconBgClass: 'bg-emerald-50 text-emerald-700',
    icon: ShoppingCart,
  };
}

/** Isolated Notification Bell component: subscribes to activityLogs without re-rendering Layout or active page */
const NotificationBellMenu = React.memo(function NotificationBellMenu({
  uidKey,
  open,
  onToggle,
  onClose,
}: {
  uidKey: string;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
}) {
  const activityLogs = useActivityLogs();
  const [notifFilter, setNotifFilter] = useState<NotificationFilter>('all');
  const [lastSeenMs, setLastSeenMs] = useState<number>(0);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!uidKey) {
      setLastSeenMs(0);
      return;
    }
    try {
      const saved = Number(localStorage.getItem(`${NOTIF_SEEN_PREFIX}${uidKey}`) || '0');
      setLastSeenMs(Number.isFinite(saved) ? saved : 0);
    } catch {
      setLastSeenMs(0);
    }
  }, [uidKey]);

  useEffect(() => {
    if (!open) return;
    const latestMs = activityLogs.reduce(
      (max, item) => Math.max(max, getLogTimeMs(item)),
      Date.now()
    );
    setLastSeenMs(latestMs);
    if (uidKey) {
      try {
        localStorage.setItem(`${NOTIF_SEEN_PREFIX}${uidKey}`, String(latestMs));
      } catch {
        // Ignore storage restrictions
      }
    }
  }, [open, activityLogs, uidKey]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onClose]);

  const unreadCount = useMemo(() => {
    if (!activityLogs.length) return 0;
    return activityLogs.filter((log) => getLogTimeMs(log) > lastSeenMs).length;
  }, [activityLogs, lastSeenMs]);

  const filteredNotifications = useMemo(() => {
    if (!open) return [];
    return activityLogs.filter((log) => {
      if (notifFilter === 'all') return true;
      if (notifFilter === 'changes') {
        return (
          log.action.endsWith('_edit') ||
          log.action.endsWith('_delete') ||
          log.action === 'inventory_stock' ||
          log.category === 'warranty' ||
          log.category === 'security'
        );
      }
      if (notifFilter === 'prints') return log.category === 'print';
      if (notifFilter === 'searches') return log.category === 'search';
      return (
        log.category === 'sale' ||
        log.category === 'charging' ||
        log.category === 'tehzab' ||
        log.category === 'terminal' ||
        log.category === 'expense' ||
        log.category === 'return' ||
        log.category === 'warranty' ||
        log.category === 'inventory'
      );
    });
  }, [open, activityLogs, notifFilter]);

  return (
    <div ref={menuRef} className="relative">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label="Shop activity notifications"
        title="Shop Activity Log (Prints, Searches, Edits & Sales — Non-Deletable)"
        className={`relative inline-flex items-center justify-center w-8 h-8 rounded-lg border transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
          open
            ? 'border-blue-300 bg-blue-50 text-blue-700'
            : 'border-slate-200/90 bg-white hover:bg-slate-50 text-slate-600 hover:text-slate-900'
        }`}
      >
        <Bell className="w-4 h-4 shrink-0" />
        {unreadCount > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[17px] h-[17px] px-1 rounded-full bg-red-600 text-white text-[9.5px] font-mono-num font-extrabold flex items-center justify-center leading-none border-2 border-white">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 mt-2.5 w-[340px] sm:w-[410px] max-w-[calc(100vw-1.5rem)] bg-white border border-slate-200 rounded-2xl shadow-xl ring-1 ring-slate-900/5 z-50 overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/80 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-xs font-extrabold text-slate-900 font-display">
                Shop Activity Notifications
              </h3>
              <p className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                <Lock className="w-3 h-3 text-slate-400 shrink-0" />
                <span>Protected audit log · Cannot be deleted</span>
              </p>
            </div>
            <span className="text-[11px] font-mono-num font-bold text-slate-600 shrink-0 tabular-nums">
              {activityLogs.length} total
            </span>
          </div>

          <div className="px-3 py-2 border-b border-slate-100 bg-white flex items-center gap-1 overflow-x-auto no-scrollbar">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'changes', label: 'Edits / Deletes' },
                { id: 'prints', label: 'Prints' },
                { id: 'searches', label: 'Searches' },
                { id: 'operations', label: 'Sales & Stock' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setNotifFilter(tab.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  notifFilter === tab.id
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="max-h-[380px] overflow-y-auto divide-y divide-slate-100">
            {filteredNotifications.length === 0 ? (
              <div className="px-5 py-10 text-center">
                <p className="text-xs font-bold text-slate-800">
                  No activity recorded in this category yet
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  Every bill print, scan, search, edit, deletion, sale, and stock change is
                  permanently logged here.
                </p>
              </div>
            ) : (
              filteredNotifications.slice(0, 80).map((log) => {
                const meta = getActivityMeta(log);
                const Icon = meta.icon;
                const timeMs = getLogTimeMs(log);
                return (
                  <div
                    key={log.id}
                    className="px-4 py-3 hover:bg-slate-50/70 transition-colors flex items-start gap-3"
                  >
                    <div
                      className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${meta.iconBgClass}`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className={`text-[10px] font-extrabold tracking-wide ${meta.toneClass}`}>
                          {meta.tag}
                        </span>
                        <span className="text-[10px] font-mono-num text-slate-400 whitespace-nowrap shrink-0 tabular-nums">
                          {formatActivityTime(timeMs)}
                        </span>
                      </div>
                      <p className="text-xs font-bold text-slate-900 mt-0.5 leading-snug">
                        {log.title}
                      </p>
                      {log.detail && (
                        <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed break-words">
                          {log.detail}
                        </p>
                      )}
                      <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 mt-1 text-[10px] text-slate-400">
                        {log.refNo && (
                          <span className="font-mono-num font-bold text-blue-700">{log.refNo}</span>
                        )}
                        {log.refNo && <span aria-hidden="true">·</span>}
                        <span className="truncate">{log.actorName || 'Shop Owner'}</span>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
});

const ToastStack = React.memo(function ToastStack() {
  const { toasts, dismissToast } = useToasts();
  if (toasts.length === 0) return null;

  return (
    <div className="no-print fixed bottom-[68px] lg:bottom-5 left-3 right-3 sm:left-auto sm:right-5 z-50 flex flex-col gap-2 sm:max-w-sm sm:w-full pointer-events-none">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className="pointer-events-auto bg-white border border-slate-200/90 shadow-lg ring-1 ring-slate-900/5 rounded-xl px-4 py-3 flex items-center justify-between gap-3 page-enter"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {toast.type === 'success' && (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            )}
            {toast.type === 'error' && <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />}
            {toast.type === 'info' && <Info className="w-4 h-4 text-blue-600 shrink-0" />}
            <p className="text-xs font-medium text-slate-800">{toast.message}</p>
          </div>
          <button
            type="button"
            onClick={() => dismissToast(toast.id)}
            className="text-slate-400 hover:text-slate-700 cursor-pointer"
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
});

export const Layout = React.memo(function Layout({
  activePage,
  onNavigate,
  onPrefetchPage,
  onOpenScanner,
  onOpenMobilePair,
  mobileScannerConnected,
  isNavigating = false,
  children,
}: LayoutProps) {
  const {
    user,
    shopProfile,
    chargingTickets,
    inventory,
    warrantyClaims,
    khataEntries,
    firestoreSyncStatus,
    firestoreSyncError,
    cloudDatabaseId,
    mergeInProgress,
    retryFirestoreSync,
    syncAndMergeAllData,
    logout,
  } = useShop();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifMenuOpen, setNotifMenuOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

  const profileMenuRef = useRef<HTMLDivElement | null>(null);
  const uidKey = user?.uid || shopProfile?.ownerId || '';

  const activeChargingCount = useMemo(
    () => chargingTickets.filter((t) => !isChargingTicketDelivered(t)).length,
    [chargingTickets]
  );
  const lowStockCount = useMemo(
    () => inventory.filter((i) => i.quantity <= i.minStockAlert).length,
    [inventory]
  );
  const totalClaimsCount = warrantyClaims.length;
  const openKhataCount = useMemo(
    () => khataEntries.filter((k) => k.remainingAmount > 0).length,
    [khataEntries]
  );

  const shopName = shopProfile?.shopName || 'Al Makka Battery';
  const displayName = shopProfile?.username || 'Shop Owner';
  const displayEmail = shopProfile?.email || '';
  const userInitials = getUserInitials(shopProfile?.username, shopProfile?.email);
  const isProfilePageActive = activePage === 'history' || activePage === 'settings';

  useEffect(() => {
    if (!profileMenuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(event.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setProfileMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [profileMenuOpen]);

  const handleSelectPage = useCallback(
    (page: NavPage) => {
      onNavigate(page);
      setMobileMenuOpen(false);
      setProfileMenuOpen(false);
      setNotifMenuOpen(false);
    },
    [onNavigate]
  );

  const handleToggleNotif = useCallback(() => {
    setProfileMenuOpen(false);
    setNotifMenuOpen((prev) => !prev);
  }, []);

  const handleCloseNotif = useCallback(() => {
    setNotifMenuOpen(false);
  }, []);

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col text-slate-900">
      {/* Sleek Translucent Sticky POS Header */}
      <header className="no-print sticky top-0 z-30 h-14 sm:h-[60px] bg-white/95 backdrop-blur-md border-b border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        {/* Ultra-thin transition indicator when switching lazy chunks */}
        {isNavigating && (
          <div
            aria-hidden="true"
            className="absolute top-0 left-0 right-0 h-[2px] bg-blue-600/80 animate-pulse"
          />
        )}

        <div className="max-w-[1680px] mx-auto h-full px-2.5 sm:px-4 flex items-center justify-between gap-2 xl:gap-3">
          {/* ZONE 1 (LEFT): Compact Brand Mark + 2-Line Shop Name */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden relative p-2 -ml-1 text-slate-700 hover:text-slate-950 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
            >
              <Menu className="w-5 h-5" />
              {mobileScannerConnected && (
                <span
                  aria-hidden="true"
                  className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-emerald-500 ring-2 ring-white"
                />
              )}
            </button>

            <button
              type="button"
              onClick={() => handleSelectPage('dashboard')}
              title={resolveReceiptShopName(shopName)}
              className="flex items-center gap-2 group cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded-lg py-0.5 pr-1"
            >
              <ShopBrandLogo
                variant="brand"
                iconOnly
                size="xs"
                className="transition-transform duration-150 group-hover:scale-[1.03]"
              />
              <span className="text-[11.5px] xl:text-[12.5px] font-extrabold tracking-tight text-slate-900 font-display leading-[1.15] line-clamp-2 max-w-[112px] sm:max-w-[126px] text-left">
                {resolveReceiptShopName(shopName)}
              </span>
            </button>
          </div>

          {/* ZONE 2 (CENTER): Full-Visibility Navigation Track (never clips left/right on overflow) */}
          <nav
            className="hidden lg:flex items-center min-w-0 flex-1 overflow-x-auto no-scrollbar"
            aria-label="Main navigation"
          >
            <div className="inline-flex items-center gap-0.5 p-1 rounded-xl bg-slate-100/85 border border-slate-200/70 mx-auto">
              {PRIMARY_NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = activePage === item.id;
                const countHint =
                  item.id === 'charging' && activeChargingCount > 0
                    ? activeChargingCount
                    : item.id === 'inventory' && lowStockCount > 0
                      ? lowStockCount
                      : item.id === 'claims' && totalClaimsCount > 0
                        ? totalClaimsCount
                        : item.id === 'khata' && openKhataCount > 0
                          ? openKhataCount
                          : null;

                return (
                  <button
                    key={item.id}
                    type="button"
                    title={`${item.label} (${item.shortcut})`}
                    onMouseEnter={() => onPrefetchPage?.(item.id)}
                    onFocus={() => onPrefetchPage?.(item.id)}
                    onPointerDown={() => onPrefetchPage?.(item.id)}
                    onTouchStart={() => onPrefetchPage?.(item.id)}
                    onClick={() => handleSelectPage(item.id)}
                    className={`inline-flex items-center gap-1 xl:gap-1.5 px-2 xl:px-2.5 2xl:px-3 py-1.5 rounded-lg text-[11.5px] xl:text-[12.5px] whitespace-nowrap shrink-0 transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                      isActive
                        ? 'bg-white text-blue-700 font-bold shadow-[0_1px_2px_rgba(15,23,42,0.08)] ring-1 ring-slate-200/90'
                        : 'text-slate-600 font-medium hover:text-slate-950 hover:bg-white/70'
                    }`}
                  >
                    <Icon
                      className={`w-3.5 h-3.5 shrink-0 transition-colors ${
                        isActive
                          ? 'text-blue-700'
                          : item.id === 'claims'
                            ? 'text-red-500/80'
                            : item.id === 'expenses'
                              ? 'text-rose-500/80'
                              : 'text-slate-400'
                      }`}
                    />
                    <span>{item.label}</span>
                    {countHint !== null && (
                      <span
                        className={`font-mono-num text-[10px] font-bold tabular-nums ${
                          isActive
                            ? 'text-blue-600'
                            : item.id === 'inventory'
                              ? 'text-amber-700'
                              : item.id === 'claims' || item.id === 'khata'
                                ? 'text-red-600'
                                : 'text-slate-500'
                        }`}
                      >
                        {countHint}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </nav>

          {/* ZONE 3 (RIGHT): Compact Notification Bell + Compact Profile Avatar Trigger */}
          <div className="flex items-center gap-1.5 shrink-0">
            <div
              role="status"
              aria-live="polite"
              aria-label={firestoreSyncError || `Cloud sync ${firestoreSyncStatus}`}
              title={firestoreSyncError || `Cloud sync: ${firestoreSyncStatus}`}
              className="inline-flex items-center gap-1.5 px-1.5 text-[10px] font-semibold text-slate-500"
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  firestoreSyncStatus === 'synced'
                    ? 'bg-emerald-500'
                    : firestoreSyncStatus === 'syncing'
                    ? 'bg-blue-500 animate-pulse'
                    : firestoreSyncStatus === 'offline'
                    ? 'bg-amber-500'
                    : firestoreSyncStatus === 'error'
                    ? 'bg-red-500'
                    : 'bg-slate-300'
                }`}
              />
              <span className="hidden sm:inline">
                {firestoreSyncStatus === 'synced'
                  ? 'Live'
                  : firestoreSyncStatus === 'syncing'
                  ? 'Syncing'
                  : firestoreSyncStatus === 'offline'
                  ? 'Offline'
                  : firestoreSyncStatus === 'error'
                  ? 'Sync issue'
                  : 'Cloud'}
              </span>
              {(firestoreSyncStatus === 'error' || firestoreSyncStatus === 'offline') && (
                <button
                  type="button"
                  onClick={() => void retryFirestoreSync()}
                  className="ml-0.5 text-[10px] font-bold text-blue-700 hover:text-blue-900 underline underline-offset-2"
                >
                  Retry
                </button>
              )}
            </div>
            <NotificationBellMenu
              uidKey={uidKey}
              open={notifMenuOpen}
              onToggle={handleToggleNotif}
              onClose={handleCloseNotif}
            />

            {/* Compact Profile Account Dropdown */}
            <div ref={profileMenuRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifMenuOpen(false);
                  setProfileMenuOpen((prev) => !prev);
                }}
                aria-expanded={profileMenuOpen}
                aria-haspopup="menu"
                aria-label="Account and scanner menu"
                title={`${displayName} · Scanner, History, Settings & Sign Out`}
                className={`relative inline-flex items-center gap-1 h-8 pl-1 pr-1.5 rounded-lg border transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                  profileMenuOpen || isProfilePageActive
                    ? 'border-blue-300 bg-blue-50/70 text-blue-800'
                    : 'border-slate-200/90 bg-white hover:bg-slate-50 text-slate-700'
                }`}
              >
                <span className="relative w-6 h-6 rounded-md bg-slate-900 text-white text-[10px] font-bold font-display flex items-center justify-center shrink-0">
                  {userInitials || <User className="w-3 h-3" />}
                  {mobileScannerConnected && (
                    <span
                      title="Phone Scanner Live"
                      className="absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full bg-emerald-500 ring-2 ring-white"
                    />
                  )}
                </span>
                <ChevronDown
                  className={`w-3 h-3 text-slate-500 transition-transform duration-150 ${
                    profileMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {profileMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-2.5 w-76 bg-white border border-slate-200 rounded-2xl shadow-xl ring-1 ring-slate-900/5 py-1.5 z-50"
                >
                  {/* Logged-In Identity */}
                  <div className="px-4 py-3 border-b border-slate-100">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-slate-900 text-white text-xs font-bold font-display flex items-center justify-center shrink-0">
                        {userInitials}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-extrabold text-slate-900 truncate">
                          {displayName}
                        </p>
                        {displayEmail && (
                          <p className="text-[11px] text-slate-500 truncate">{displayEmail}</p>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Scanner Tools */}
                  <div className="p-2 border-b border-slate-100 space-y-1">
                    <p className="px-2.5 pt-0.5 pb-1 text-[10px] font-bold tracking-wider uppercase text-slate-400">
                      Scanner Tools
                    </p>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        onOpenScanner();
                      }}
                      className="w-full flex items-start gap-2.5 px-2.5 py-2 rounded-xl text-left hover:bg-blue-50/70 transition-colors cursor-pointer"
                    >
                      <div className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0 mt-0.5">
                        <ScanLine className="w-3.5 h-3.5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-900">
                            Scan Barcode / Open Bill
                          </span>
                          <span className="text-[10px] font-mono-num font-semibold text-slate-400">
                            F2
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 truncate">
                          USB Scanner, PC Camera or Bill #
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        onOpenMobilePair();
                      }}
                      className={`w-full flex items-start gap-2.5 px-2.5 py-2 rounded-xl text-left transition-colors cursor-pointer ${
                        mobileScannerConnected
                          ? 'bg-emerald-50/70 hover:bg-emerald-50'
                          : 'hover:bg-slate-50'
                      }`}
                    >
                      <div
                        className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                          mobileScannerConnected
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        <Smartphone className="w-3.5 h-3.5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-900">
                            {mobileScannerConnected ? 'Phone Scanner Live' : 'Mobile Phone Camera'}
                          </span>
                          {mobileScannerConnected && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                              Live
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 truncate">
                          {mobileScannerConnected
                            ? 'Linked — click to manage or disconnect'
                            : 'Pair phone camera to scan wirelessly'}
                        </p>
                      </div>
                    </button>
                  </div>

                  {/* History & Settings Links */}
                  <div className="p-2 space-y-1">
                    {PROFILE_NAV_ITEMS.map((item) => {
                      const Icon = item.icon;
                      const isActive = activePage === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="menuitem"
                          onMouseEnter={() => onPrefetchPage?.(item.id)}
                          onFocus={() => onPrefetchPage?.(item.id)}
                          onPointerDown={() => onPrefetchPage?.(item.id)}
                          onTouchStart={() => onPrefetchPage?.(item.id)}
                          onClick={() => handleSelectPage(item.id)}
                          className={`w-full flex items-start gap-2.5 px-2.5 py-2 rounded-xl text-left transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-blue-50 text-blue-800'
                              : 'text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <Icon
                            className={`w-4 h-4 shrink-0 mt-0.5 ${
                              isActive ? 'text-blue-700' : 'text-slate-500'
                            }`}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={`text-xs ${
                                  isActive ? 'font-bold text-blue-800' : 'font-semibold text-slate-900'
                                }`}
                              >
                                {item.label}
                              </span>
                              <span className="text-[10px] font-mono-num text-slate-400">
                                {item.shortcut}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500 truncate">
                              {item.description}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      role="menuitem"
                      disabled={mergeInProgress}
                      onClick={() => {
                        setProfileMenuOpen(false);
                        void retryFirestoreSync();
                        void syncAndMergeAllData({ manual: true });
                      }}
                      className="w-full flex items-start gap-2.5 px-2.5 py-2 rounded-xl text-left hover:bg-blue-50/70 disabled:opacity-60 transition-colors cursor-pointer"
                    >
                      <RefreshCw
                        className={`w-4 h-4 shrink-0 mt-0.5 text-blue-700 ${
                          mergeInProgress ? 'animate-spin' : ''
                        }`}
                      />
                      <div className="min-w-0 flex-1">
                        <span className="block text-xs font-semibold text-slate-900">
                          {mergeInProgress ? 'Merging Cloud Data...' : 'Sync & Merge Cloud Data'}
                        </span>
                        <span className="block text-[10px] font-mono-num text-slate-500 truncate">
                          DB: {cloudDatabaseId}
                        </span>
                      </div>
                    </button>
                    <PWAInstallButton
                      variant="menu"
                      onAction={() => setProfileMenuOpen(false)}
                    />
                  </div>

                  {/* Sign Out */}
                  <div className="px-2 pt-1.5 mt-0.5 border-t border-slate-100">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        void logout();
                      }}
                      className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-semibold text-red-700 hover:bg-red-50 transition-colors cursor-pointer"
                    >
                      <LogOut className="w-4 h-4 shrink-0" />
                      <span>Sign Out</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-[2px]"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-white h-full flex flex-col shadow-2xl z-10">
            <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-blue-600 to-blue-700 text-white flex items-center justify-center shrink-0">
                  <BatteryCharging className="w-4 h-4" />
                </div>
                <span className="text-sm font-extrabold tracking-tight text-slate-900 font-display truncate">
                  {shopName}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation"
                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <nav className="flex-1 px-3 py-3 space-y-1 overflow-y-auto">
              <div className="pb-3 mb-2 border-b border-slate-200 space-y-1.5">
                <p className="px-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Scanner Tools
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onOpenScanner();
                  }}
                  className="w-full h-11 flex items-center gap-3 px-3 rounded-xl text-sm font-bold text-white bg-blue-700 hover:bg-blue-800 transition-colors cursor-pointer"
                >
                  <QrCode className="w-4 h-4 shrink-0" />
                  <span>Scan Barcode / Open Bill</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onOpenMobilePair();
                  }}
                  className={`w-full h-10 flex items-center justify-between gap-2 px-3 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                    mobileScannerConnected
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Smartphone className="w-4 h-4 shrink-0" />
                    <span>
                      {mobileScannerConnected ? 'Phone Scanner Live' : 'Pair Phone Camera'}
                    </span>
                  </span>
                  {mobileScannerConnected && (
                    <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                  )}
                </button>
              </div>

              <p className="px-2 pt-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Shop Pages
              </p>
              {PRIMARY_NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = activePage === item.id;
                const badgeCount =
                  item.id === 'charging' && activeChargingCount > 0
                    ? activeChargingCount
                    : item.id === 'inventory' && lowStockCount > 0
                      ? lowStockCount
                      : item.id === 'claims' && totalClaimsCount > 0
                        ? totalClaimsCount
                        : item.id === 'khata' && openKhataCount > 0
                          ? openKhataCount
                          : null;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onMouseEnter={() => onPrefetchPage?.(item.id)}
                    onFocus={() => onPrefetchPage?.(item.id)}
                    onPointerDown={() => onPrefetchPage?.(item.id)}
                    onTouchStart={() => onPrefetchPage?.(item.id)}
                    onClick={() => handleSelectPage(item.id)}
                    className={`w-full min-h-[44px] flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-blue-700 text-white'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span className="inline-flex items-center gap-3">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </span>
                    {badgeCount !== null && (
                      <span
                        className={`text-xs font-mono-num font-bold tabular-nums ${
                          isActive
                            ? 'text-blue-100'
                            : item.id === 'claims' || item.id === 'khata'
                              ? 'text-red-600'
                              : 'text-slate-500'
                        }`}
                      >
                        {badgeCount}
                      </span>
                    )}
                  </button>
                );
              })}

              <div className="pt-2 mt-2 border-t border-slate-200 space-y-1">
                {PROFILE_NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const isActive = activePage === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseEnter={() => onPrefetchPage?.(item.id)}
                      onFocus={() => onPrefetchPage?.(item.id)}
                      onPointerDown={() => onPrefetchPage?.(item.id)}
                      onTouchStart={() => onPrefetchPage?.(item.id)}
                      onClick={() => handleSelectPage(item.id)}
                      className={`w-full min-h-[44px] flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-blue-700 text-white'
                          : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </nav>

            <div className="p-4 border-t border-slate-200">
              <p className="text-xs font-bold text-slate-900 truncate">{displayName}</p>
              {displayEmail && (
                <p className="text-[11px] text-slate-500 truncate mb-3">{displayEmail}</p>
              )}
              <div className="mb-2">
                <PWAInstallButton
                  variant="menu"
                  onAction={() => setMobileMenuOpen(false)}
                />
              </div>
              <button
                type="button"
                disabled={mergeInProgress}
                onClick={() => {
                  setMobileMenuOpen(false);
                  void retryFirestoreSync();
                  void syncAndMergeAllData({ manual: true });
                }}
                className="w-full min-h-[44px] mb-2 flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 disabled:opacity-60 rounded-xl transition-colors cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${mergeInProgress ? 'animate-spin' : ''}`} />
                {mergeInProgress ? 'Merging...' : 'Sync & Merge Devices'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  void logout();
                }}
                className="w-full min-h-[42px] flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 rounded-xl transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                Sign Out
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Full-Width Page Viewport */}
      <main className="flex-1 px-3 sm:px-6 py-4 sm:py-6 pb-20 lg:pb-6 max-w-[1600px] w-full mx-auto">
        {firestoreSyncStatus === 'error' && (
          <div
            role="alert"
            className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800"
          >
            <span className="inline-flex min-w-0 items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="break-words">
                Cloud sync issue: {firestoreSyncError || 'Some Firestore data is not synchronized yet.'}
                {' '}Pending offline writes are retained and will retry.
              </span>
            </span>
            <button
              type="button"
              onClick={() => void retryFirestoreSync()}
              className="shrink-0 rounded-lg bg-white px-3 py-1.5 font-bold text-red-800 ring-1 ring-red-200 hover:bg-red-100"
            >
              Retry sync
            </button>
          </div>
        )}
        {children}
      </main>

      {/* Mobile Bottom Thumb Navigation Bar */}
      <nav
        aria-label="Mobile quick navigation"
        className="no-print lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200/90 pb-safe shadow-[0_-2px_10px_rgba(15,23,42,0.04)]"
      >
        <div className="grid grid-cols-5 items-center h-[56px]">
          {(
            [
              { id: 'selling' as const, label: 'Sell', icon: ShoppingCart, badge: 0 },
              { id: 'charging' as const, label: 'Charging', icon: BatteryCharging, badge: activeChargingCount },
              { id: 'khata' as const, label: 'Khata', icon: BookOpen, badge: openKhataCount },
              { id: 'inventory' as const, label: 'Stock', icon: Package, badge: lowStockCount },
            ]
          ).map((tab) => {
            const Icon = tab.icon;
            const isActive = activePage === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onTouchStart={() => onPrefetchPage?.(tab.id)}
                onClick={() => handleSelectPage(tab.id)}
                className={`relative flex flex-col items-center justify-center h-full gap-0.5 text-[10px] font-semibold transition-colors cursor-pointer ${
                  isActive ? 'text-blue-700' : 'text-slate-500 active:text-slate-900'
                }`}
              >
                <span className="relative">
                  <Icon className="w-[19px] h-[19px]" />
                  {tab.badge > 0 && (
                    <span
                      className={`absolute -top-1.5 -right-2.5 min-w-[15px] h-[15px] px-1 rounded-full text-[9px] font-mono-num font-bold flex items-center justify-center leading-none text-white ${
                        tab.id === 'khata'
                          ? 'bg-rose-600'
                          : tab.id === 'inventory'
                            ? 'bg-amber-600'
                            : 'bg-blue-600'
                      }`}
                    >
                      {tab.badge > 99 ? '99+' : tab.badge}
                    </span>
                  )}
                </span>
                <span className="leading-none truncate max-w-full px-0.5">{tab.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className={`relative flex flex-col items-center justify-center h-full gap-0.5 text-[10px] font-semibold transition-colors cursor-pointer ${
              mobileMenuOpen ? 'text-blue-700' : 'text-slate-500 active:text-slate-900'
            }`}
          >
            <Menu className="w-[19px] h-[19px]" />
            <span className="leading-none">More</span>
          </button>
        </div>
      </nav>

      {/* Isolated Toast Notification Stack & Offline Status Indicator */}
      <ToastStack />
      <OfflineIndicator />
    </div>
  );
});
