import React, { createContext, useContext, useEffect, useState, useCallback, useMemo } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  updatePassword,
  reauthenticateWithCredential,
  EmailAuthProvider,
  updateProfile,
  signOut,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  limit,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  serverTimestamp,
  writeBatch,
  Timestamp,
} from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../firebase';
import type {
  ShopProfile,
  InventoryItem,
  BatterySale,
  ChargingTicket,
  BatteryReturn,
  TehzabSale,
  TerminalSale,
  ShopExpense,
  WarrantyClaim,
  WarrantyClaimAction,
  ShopBarcodeCategory,
  ShopBarcodeItem,
  CombinedBill,
  CombinedBillLineItem,
  ReceiptData,
  PaymentStatus,
  ReturnTypeOption,
  TehzabProductType,
  ActivityLogCategory,
  ActivityLogAction,
  ShopActivityLog,
} from '../types/pos';
import {
  FIELD_LIMITS,
  clampNumber,
  ensureValidDate,
  generateDocId,
  generateReceiptNo,
  getTodayDateString,
  sanitizeBarcodeCode,
  sanitizeId,
  sanitizeText,
} from '../utils/validation';
import { extractReceiptNoFromScan } from '../utils/qrBill';
import { findMatchingInventoryItem } from '../utils/profit';
import { installGlobalErrorCapture, logIncident } from '../utils/diagnostics';
import {
  ALL_RESTORE_SCOPE,
  createVerifiedShopBackup,
  parseAndVerifyBackupFile,
  saveRollingRecoverySnapshot,
  type RestoreScopeSelection,
  type ShopBackupFile,
} from '../utils/backup';
import { downloadOfflineReadableReport } from '../utils/offlineReport';
import {
  DEFAULT_LOCAL_FOLDER_CONFIG,
  LocalFolderSyncWorker,
  clearSavedDirectoryHandle,
  deleteLocalFolderBackupFile,
  getLocalFolderBackupConfig,
  getSavedDirectoryHandle,
  isLocalFolderBackupSupported,
  listLocalFolderBackupFiles,
  pickLocalBackupDirectory,
  queryDirectoryWritePermission,
  readLocalFolderFileText,
  requestDirectoryWritePermission,
  saveLocalFolderBackupConfig,
  saveSavedDirectoryHandle,
  syncBackupToLocalFolder,
  type DirectoryHandleLike,
  type LocalFolderBackupConfig,
  type LocalFolderFileSummary,
  type LocalFolderSyncReason,
} from '../utils/localFolderBackup';
import {
  DEFAULT_AUTO_BACKUP_CONFIG,
  deleteVaultBackup,
  downloadBackupFileObject,
  fetchFreshFirestoreShopBackup,
  getAutoBackupConfig,
  getVaultBackupFile,
  isAutoBackupDue,
  listVaultBackups,
  saveAutoBackupConfig,
  saveBackupToVault,
  type AutoBackupConfig,
  type BackupTriggerKind,
  type VaultBackupSummary,
} from '../utils/autoBackup';

interface PendingSignupMeta {
  shopName: string;
  username: string;
  phone: string;
  address: string;
}

interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  message: string;
}

interface WarmCacheSnapshot {
  uid: string;
  shopProfile: ShopProfile;
  inventory: InventoryItem[];
  sales: BatterySale[];
  chargingTickets: ChargingTicket[];
  returns: BatteryReturn[];
  tehzabSales: TehzabSale[];
  terminalSales?: TerminalSale[];
  expenses?: ShopExpense[];
  warrantyClaims?: WarrantyClaim[];
  barcodeItems?: ShopBarcodeItem[];
  combinedBills?: CombinedBill[];
}

const PENDING_SIGNUP_STORAGE_KEY = 'al_makka_pending_signup';
const LEGACY_WARM_CACHE_KEY = 'al_makka_pos_warm_v1';
const WARM_CACHE_PREFIX = 'al_makka_pos_warm_v2_';
const LAST_UID_KEY = 'al_makka_last_uid';
const INSTANT_PRINT_STORAGE_KEY = 'al_makka_instant_print_on_save';

function shouldAutoPrintNewBill(): boolean {
  try {
    return localStorage.getItem(INSTANT_PRINT_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function getWarmCacheKeyForUid(uid: string): string {
  return `${WARM_CACHE_PREFIX}${uid.replace(/[^a-zA-Z0-9_-]/g, '')}`;
}

function clearAllWarmCaches() {
  try {
    localStorage.removeItem(LEGACY_WARM_CACHE_KEY);
    localStorage.removeItem(LAST_UID_KEY);
    const keys = Object.keys(localStorage).filter((k) => k.startsWith(WARM_CACHE_PREFIX));
    keys.forEach((k) => localStorage.removeItem(k));
  } catch {
    // Ignore storage errors
  }
}

function readWarmCache(): WarmCacheSnapshot | null {
  try {
    localStorage.removeItem(LEGACY_WARM_CACHE_KEY);
    const lastUid = localStorage.getItem(LAST_UID_KEY);
    if (!lastUid) return null;
    const raw = localStorage.getItem(getWarmCacheKeyForUid(lastUid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WarmCacheSnapshot;
    if (!parsed || parsed.uid !== lastUid || !parsed.shopProfile) {
      return null;
    }
    const normalizedProfile: ShopProfile = {
      ...parsed.shopProfile,
      ownerId: parsed.shopProfile.ownerId || lastUid,
    };
    if (normalizedProfile.ownerId !== lastUid) {
      return null;
    }
    return {
      ...parsed,
      shopProfile: normalizedProfile,
    };
  } catch {
    return null;
  }
}

type ReceiptPrefix = 'AMB' | 'CHG' | 'POS' | 'RET' | 'TZB' | 'WRN';

function sanitizeReceiptNo(raw: unknown, prefix: ReceiptPrefix): string {
  const cleaned = sanitizeId(typeof raw === 'string' ? raw : '').slice(0, FIELD_LIMITS.receiptNo);
  return cleaned || generateReceiptNo(prefix);
}

const DEFAULT_RECEIPT_FOOTER_TEXT =
  'We have no other branch. New and second-hand battery & solar system repair work is done satisfactorily. Solar system installation is available.';

function buildDefaultShopProfilePayload(
  activeUser: User,
  pending?: Partial<PendingSignupMeta> | null
) {
  const emailFallbackName = activeUser.email ? activeUser.email.split('@')[0] : '';
  return {
    ownerId: activeUser.uid,
    shopName:
      sanitizeText(pending?.shopName || 'Al-Makkah Battery & Solar System', FIELD_LIMITS.shopName) ||
      'Al-Makkah Battery & Solar System',
    username:
      sanitizeText(
        pending?.username || activeUser.displayName || emailFallbackName || 'Shop Owner',
        FIELD_LIMITS.username
      ) || 'Shop Owner',
    email: sanitizeText(activeUser.email || 'owner@almakkabattery.com', FIELD_LIMITS.email),
    phone: sanitizeText(pending?.phone || '', FIELD_LIMITS.phone),
    address: sanitizeText(pending?.address || '', FIELD_LIMITS.address),
    currency: 'Rs.',
    receiptFooter: DEFAULT_RECEIPT_FOOTER_TEXT,
    defaultTehzabRatePerLiter: 120,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function writeWarmCache(snapshot: WarmCacheSnapshot | null) {
  try {
    if (!snapshot) {
      clearAllWarmCaches();
      return;
    }
    localStorage.setItem(LAST_UID_KEY, snapshot.uid);
    localStorage.setItem(getWarmCacheKeyForUid(snapshot.uid), JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota issues silently
  }
}

function sortByCreatedAtDesc<T extends { createdAt?: Timestamp }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const aMs =
      typeof a.createdAt?.toMillis === 'function'
        ? a.createdAt.toMillis()
        : (a.createdAt as unknown as { seconds?: number })?.seconds
        ? ((a.createdAt as unknown as { seconds: number }).seconds * 1000)
        : 0;
    const bMs =
      typeof b.createdAt?.toMillis === 'function'
        ? b.createdAt.toMillis()
        : (b.createdAt as unknown as { seconds?: number })?.seconds
        ? ((b.createdAt as unknown as { seconds: number }).seconds * 1000)
        : 0;
    return bMs - aMs;
  });
}

interface ShopContextValue {
  user: User | null;
  isHydratedSession: boolean;
  authLoading: boolean;
  profileLoading: boolean;
  dataLoading: boolean;
  shopProfile: ShopProfile | null;
  lastCloudSyncAt: string;
  ensureShopProfileReady: () => Promise<string>;
  syncNowFromCloud: () => Promise<{ ok: boolean; syncedDocs: number; error?: string }>;
  inventory: InventoryItem[];
  sales: BatterySale[];
  chargingTickets: ChargingTicket[];
  returns: BatteryReturn[];
  tehzabSales: TehzabSale[];
  terminalSales: TerminalSale[];
  expenses: ShopExpense[];
  warrantyClaims: WarrantyClaim[];
  barcodeItems: ShopBarcodeItem[];
  combinedBills: CombinedBill[];
  pendingScannedBarcodes: ShopBarcodeItem[];
  enqueueBarcodeScan: (item: ShopBarcodeItem) => void;
  consumePendingBarcodeScans: () => ShopBarcodeItem[];
  logActivity: (entry: {
    category: ActivityLogCategory;
    action: ActivityLogAction;
    title: string;
    detail: string;
    refNo?: string;
  }) => Promise<void>;
  activeReceipt: ReceiptData | null;
  autoPrintReceipt: boolean;
  setActiveReceipt: (r: ReceiptData | null, autoPrint?: boolean) => void;
  clearAutoPrint: () => void;
  notify: (type: ToastMessage['type'], message: string) => void;
  dismissToast: (id: string) => void;
  // Auth
  loginWithGoogle: () => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (
    email: string,
    password: string,
    meta: PendingSignupMeta
  ) => Promise<void>;
  resendVerification: () => Promise<void>;
  refreshUserVerification: () => Promise<boolean>;
  sendPasswordReset: (email: string) => Promise<void>;
  changeUserPassword: (currentPassword: string, newPassword: string) => Promise<void>;
  logout: () => Promise<void>;
  // Shop Profile
  createShopProfile: (data: {
    shopName: string;
    username: string;
    phone: string;
    address: string;
    currency?: string;
  }) => Promise<void>;
  updateShopProfile: (data: {
    shopName: string;
    username: string;
    phone: string;
    mobileNumber?: string;
    shopEmail?: string;
    proprietorName?: string;
    servedBy?: string;
    address: string;
    currency: string;
    receiptFooter: string;
    defaultTehzabRatePerLiter: number;
  }) => Promise<void>;
  // Inventory
  addInventoryItem: (input: {
    batteryName: string;
    brand: string;
    capacityAh: string;
    voltage: string;
    purchasePrice: number;
    sellingPrice: number;
    quantity: number;
    minStockAlert: number;
    warrantyDefault: string;
    notes: string;
  }) => Promise<void>;
  updateInventoryItem: (
    id: string,
    input: {
      batteryName: string;
      brand: string;
      capacityAh: string;
      voltage: string;
      purchasePrice: number;
      sellingPrice: number;
      quantity: number;
      minStockAlert: number;
      warrantyDefault: string;
      notes: string;
    }
  ) => Promise<void>;
  adjustInventoryStock: (id: string, newQuantity: number) => Promise<void>;
  deleteInventoryItem: (id: string) => Promise<void>;
  // Battery Sales
  createBatterySale: (input: {
    saleDate: string;
    customerName: string;
    mobileNumber: string;
    inventoryItemId: string;
    batteryName: string;
    capacityAh: string;
    voltage: string;
    quantity: number;
    warranty: string;
    unitPrice: number;
    unitCost: number;
    discount: number;
    totalAmount: number;
    paidCash?: number;
    paidBank?: number;
    paidScrap?: number;
    notes: string;
  }) => Promise<BatterySale>;
  updateBatterySale: (
    id: string,
    input: {
      saleDate: string;
      customerName: string;
      mobileNumber: string;
      batteryName: string;
      capacityAh: string;
      quantity: number;
      warranty: string;
      unitPrice: number;
      unitCost: number;
      discount: number;
      totalAmount: number;
      paidCash?: number;
      paidBank?: number;
      paidScrap?: number;
      notes: string;
    }
  ) => Promise<void>;
  deleteBatterySale: (id: string) => Promise<void>;
  // Charging
  createChargingTicket: (input: {
    dropDate: string;
    customerName: string;
    mobileNumber: string;
    batteryName: string;
    voltage: string;
    amount: number;
    paymentStatus: PaymentStatus;
    paidCash?: number;
    paidBank?: number;
    paidScrap?: number;
    notes: string;
  }) => Promise<ChargingTicket>;
  markChargingReady: (id: string) => Promise<void>;
  deliverChargingTicket: (id: string) => Promise<void>;
  updateChargingPayment: (
    id: string,
    paymentStatus: PaymentStatus,
    amount: number,
    notes: string
  ) => Promise<void>;
  deleteChargingTicket: (id: string) => Promise<void>;
  // Returns
  createBatteryReturn: (input: {
    originalReceiptNo: string;
    returnDate: string;
    customerName: string;
    mobileNumber: string;
    batteryName: string;
    capacityAh: string;
    quantity: number;
    returnType: ReturnTypeOption;
    refundAmount: number;
    restocked: boolean;
    inventoryItemId: string;
    reason: string;
  }) => Promise<BatteryReturn>;
  updateBatteryReturnReason: (id: string, reason: string) => Promise<void>;
  deleteBatteryReturn: (id: string) => Promise<void>;
  // Tehzab
  createTehzabSale: (input: {
    saleDate: string;
    customerName: string;
    mobileNumber: string;
    productType: TehzabProductType;
    litersLabel: string;
    litersNumeric: number;
    quantity: number;
    unitPrice: number;
    totalAmount: number;
    paidCash?: number;
    paidBank?: number;
    paidScrap?: number;
    notes: string;
  }) => Promise<TehzabSale>;
  updateTehzabSale: (
    id: string,
    input: {
      customerName: string;
      litersLabel: string;
      litersNumeric: number;
      unitPrice: number;
      totalAmount: number;
      notes?: string;
    }
  ) => Promise<void>;
  updateTehzabSaleNotes: (id: string, notes: string) => Promise<void>;
  deleteTehzabSale: (id: string) => Promise<void>;
  // Terminal Sales (Fast Entry — No Receipt Printing)
  createTerminalSale: (input: {
    terminalName: string;
    price: number;
    saleDate?: string;
  }) => Promise<TerminalSale>;
  updateTerminalSale: (
    id: string,
    input: {
      terminalName: string;
      price: number;
      saleDate?: string;
    }
  ) => Promise<void>;
  deleteTerminalSale: (id: string) => Promise<void>;
  // Daily Shop Expenses / Rozana Kharcha (Save-Only — NEVER Triggers Receipt Print)
  createExpense: (input: {
    expenseName: string;
    amount: number;
    expenseDate?: string;
    notes?: string;
  }) => Promise<ShopExpense>;
  createExpensesBatch: (input: {
    expenseDate: string;
    items: {
      expenseName: string;
      amount: number;
      notes?: string;
    }[];
  }) => Promise<ShopExpense[]>;
  updateExpense: (
    id: string,
    input: {
      expenseName: string;
      amount: number;
      expenseDate?: string;
      notes?: string;
    }
  ) => Promise<void>;
  deleteExpense: (id: string) => Promise<void>;
  // Warranty Out & Claims
  markBatteryWarrantyOut: (input: {
    saleId: string;
    diagnosticFault: string;
    claimAction?: WarrantyClaimAction;
    oldBatterySerial?: string;
    replacementSerial?: string;
    warrantyCardNo?: string;
    notes?: string;
  }) => Promise<WarrantyClaim>;
  // Shop Barcode Catalog (Generate & Manage Printable 1D + QR Barcodes)
  createBarcodeItem: (input: {
    code: string;
    category: ShopBarcodeCategory;
    label: string;
    price: number;
    spec: string;
    litersNumeric?: number;
    tehzabProductType?: TehzabProductType;
    warranty?: string;
    inventoryItemId?: string;
    unitCost?: number;
  }) => Promise<ShopBarcodeItem>;
  updateBarcodeItem: (
    id: string,
    input: {
      code: string;
      category: ShopBarcodeCategory;
      label: string;
      price: number;
      spec: string;
      litersNumeric?: number;
      tehzabProductType?: TehzabProductType;
      warranty?: string;
      inventoryItemId?: string;
      unitCost?: number;
    }
  ) => Promise<void>;
  deleteBarcodeItem: (id: string) => Promise<void>;
  findBarcodeByCode: (rawScan: string) => ShopBarcodeItem | null;
  // Unified Multi-Item Barcode POS Billing (Atomic Multi-Page Sync)
  createCombinedBill: (input: {
    billDate: string;
    customerName: string;
    mobileNumber: string;
    items: {
      barcodeCode: string;
      category: ShopBarcodeCategory;
      label: string;
      spec: string;
      quantity: number;
      unitPrice: number;
      litersNumeric?: number;
      tehzabProductType?: TehzabProductType;
      warranty?: string;
      inventoryItemId?: string;
      unitCost?: number;
    }[];
    discount: number;
    paymentStatus: PaymentStatus;
    paidCash?: number;
    paidBank?: number;
    paidScrap?: number;
    notes: string;
    openReceipt?: boolean;
    autoPrint?: boolean;
  }) => Promise<CombinedBill>;
  deleteCombinedBill: (id: string) => Promise<void>;
  deliverCombinedBillCharging: (combinedBillId: string, ticketIds?: string[]) => Promise<void>;
  // Universal QR Bill Lookup & Maintenance / Backup Restore
  findBillByScan: (rawScan: string) => ReceiptData | null;
  restoreShopBackup: (
    backup: ShopBackupFile,
    scope?: Partial<RestoreScopeSelection>
  ) => Promise<{ restoredCount: number; skippedCount: number; profileRestored?: boolean }>;
  clearLocalCacheAndResync: () => void;
  // Automated & Manual Firestore Backups
  autoBackupConfig: AutoBackupConfig;
  vaultBackups: VaultBackupSummary[];
  backupRunning: boolean;
  updateAutoBackupConfig: (partial: Partial<AutoBackupConfig>) => void;
  runManualFirestoreBackup: (options?: { downloadFile?: boolean }) => Promise<ShopBackupFile | null>;
  downloadVaultBackupById: (id: string) => Promise<void>;
  loadVaultBackupForRestore: (id: string) => Promise<ShopBackupFile | null>;
  deleteVaultBackupById: (id: string) => Promise<void>;
  // 100% Free Local Folder Auto-Backup (PC / USB / Desktop Sync Folder) & Offline Report
  localFolderSupported: boolean;
  localFolderConnected: boolean;
  localFolderNeedsPermission: boolean;
  localFolderSyncing: boolean;
  localFolderConfig: LocalFolderBackupConfig;
  localFolderFiles: LocalFolderFileSummary[];
  selectLocalBackupFolder: () => Promise<boolean>;
  reconnectLocalBackupFolder: () => Promise<boolean>;
  disconnectLocalBackupFolder: () => Promise<void>;
  updateLocalFolderConfig: (partial: Partial<LocalFolderBackupConfig>) => void;
  syncNowToLocalFolder: (options?: {
    createSnapshot?: boolean;
    silent?: boolean;
    reason?: LocalFolderSyncReason;
  }) => Promise<boolean>;
  refreshLocalFolderFiles: () => Promise<void>;
  loadLocalFolderBackupForRestore: (
    fileName: string
  ) => Promise<{ backup: ShopBackupFile; warning?: string } | null>;
  deleteLocalFolderFileByName: (fileName: string) => Promise<void>;
  downloadOfflineHtmlReportNow: () => Promise<void>;
}

const ShopContext = createContext<ShopContextValue | null>(null);
const ToastContext = createContext<{
  toasts: ToastMessage[];
  dismissToast: (id: string) => void;
} | null>(null);
const ActivityLogsContext = createContext<ShopActivityLog[]>([]);

const WARM_CACHE_MAX_ITEMS = 120;

export function ShopProvider({ children }: { children: React.ReactNode }) {
  const initialWarm = useMemo(() => readWarmCache(), []);

  const [user, setUser] = useState<User | null>(null);
  const [authRefreshTick, setAuthRefreshTick] = useState(0);
  const [authLoading, setAuthLoading] = useState(true);
  const [profileLoading, setProfileLoading] = useState(false);
  const [dataLoading, setDataLoading] = useState(false);

  // Instant frame-0 hydration from previous verified session cache (cleared strictly on sign-out / UID switch)
  const [shopProfile, setShopProfile] = useState<ShopProfile | null>(
    initialWarm?.shopProfile ?? null
  );
  const [inventory, setInventory] = useState<InventoryItem[]>(
    initialWarm?.inventory ?? []
  );
  const [sales, setSales] = useState<BatterySale[]>(initialWarm?.sales ?? []);
  const [chargingTickets, setChargingTickets] = useState<ChargingTicket[]>(
    initialWarm?.chargingTickets ?? []
  );
  const [returns, setReturns] = useState<BatteryReturn[]>(initialWarm?.returns ?? []);
  const [tehzabSales, setTehzabSales] = useState<TehzabSale[]>(
    initialWarm?.tehzabSales ?? []
  );
  const [terminalSales, setTerminalSales] = useState<TerminalSale[]>(
    initialWarm?.terminalSales ?? []
  );
  const [expenses, setExpenses] = useState<ShopExpense[]>(
    initialWarm?.expenses ?? []
  );
  const [warrantyClaims, setWarrantyClaims] = useState<WarrantyClaim[]>(
    initialWarm?.warrantyClaims ?? []
  );
  const [barcodeItems, setBarcodeItems] = useState<ShopBarcodeItem[]>(
    initialWarm?.barcodeItems ?? []
  );
  const [combinedBills, setCombinedBills] = useState<CombinedBill[]>(
    initialWarm?.combinedBills ?? []
  );
  const [pendingScannedBarcodes, setPendingScannedBarcodes] = useState<ShopBarcodeItem[]>([]);
  const pendingScannedRef = React.useRef<ShopBarcodeItem[]>([]);
  const [activityLogs, setActivityLogs] = useState<ShopActivityLog[]>([]);
  const lastLogDedupRef = React.useRef<{ key: string; ts: number }>({ key: '', ts: 0 });

  const [activeReceipt, setActiveReceiptState] = useState<ReceiptData | null>(null);
  const [autoPrintReceipt, setAutoPrintReceipt] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [fatalError, setFatalError] = useState<Error | null>(null);
  const [lastCloudSyncAt, setLastCloudSyncAt] = useState<string>('');

  // Automated Firestore Backup state & per-UID Vault history
  const [autoBackupConfig, setAutoBackupConfig] = useState<AutoBackupConfig>(
    () => (initialWarm?.uid ? getAutoBackupConfig(initialWarm.uid) : { ...DEFAULT_AUTO_BACKUP_CONFIG })
  );
  const [vaultBackups, setVaultBackups] = useState<VaultBackupSummary[]>([]);
  const [backupRunning, setBackupRunning] = useState(false);
  const backupInFlightRef = React.useRef(false);
  const shopProfileRef = React.useRef<ShopProfile | null>(shopProfile);
  shopProfileRef.current = shopProfile;

  // 100% Free Local Folder Auto-Backup state (zero cloud cost, native browser File System Access)
  const localFolderSupported = useMemo(() => isLocalFolderBackupSupported(), []);
  const [localFolderConnected, setLocalFolderConnected] = useState(false);
  const [localFolderNeedsPermission, setLocalFolderNeedsPermission] = useState(false);
  const [localFolderSyncing, setLocalFolderSyncing] = useState(false);
  const [localFolderConfig, setLocalFolderConfig] = useState<LocalFolderBackupConfig>(() =>
    initialWarm?.uid
      ? getLocalFolderBackupConfig(initialWarm.uid)
      : { ...DEFAULT_LOCAL_FOLDER_CONFIG }
  );
  const [localFolderFiles, setLocalFolderFiles] = useState<LocalFolderFileSummary[]>([]);
  const localDirHandleRef = React.useRef<DirectoryHandleLike | null>(null);
  const localFolderSyncInFlightRef = React.useRef(false);
  const localFolderWorkerRef = React.useRef<LocalFolderSyncWorker | null>(null);
  const lastLocalFolderSyncedSignatureRef = React.useRef<string>('');

  if (fatalError) {
    throw fatalError;
  }

  const isHydratedSession = Boolean(initialWarm && authLoading && shopProfile);

  const captureFirestoreError = useCallback(
    (error: unknown, operationType: OperationType, path: string | null) => {
      const rawMsg = error instanceof Error ? error.message : String(error);
      const lower = rawMsg.toLowerCase();
      const isBrowserOffline =
        typeof navigator !== 'undefined' && navigator.onLine === false;
      const isTransientOffline =
        isBrowserOffline ||
        lower.includes('client is offline') ||
        lower.includes('unavailable') ||
        lower.includes('deadline-exceeded') ||
        lower.includes('deadline exceeded') ||
        lower.includes('timeout') ||
        lower.includes('network') ||
        lower.includes('failed to fetch') ||
        lower.includes('aborted') ||
        lower.includes('could not reach cloud firestore') ||
        lower.includes('failed to get document because the client is offline');

      logIncident(
        {
          severity: isTransientOffline ? 'warning' : 'error',
          source: 'firestore',
          operation: operationType,
          path,
          message: rawMsg,
          stack: error instanceof Error ? error.stack : undefined,
        },
        auth.currentUser?.uid ?? null
      );

      if (isTransientOffline) {
        console.warn(`Firestore offline/retry (${operationType} ${path ?? ''}): ${rawMsg}`);
        const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        setToasts((prev) => [
          ...prev.slice(-2),
          {
            id,
            type: 'info',
            message:
              'Offline mode active — data is served from cache and will sync automatically when online.',
          },
        ]);
        setTimeout(() => {
          setToasts((prev) => prev.filter((t) => t.id !== id));
        }, 4500);
        return;
      }

      try {
        handleFirestoreError(error, operationType, path);
      } catch (wrapped) {
        const errObj = wrapped instanceof Error ? wrapped : new Error(String(wrapped));
        const isPermissionOrQuota =
          lower.includes('permission') ||
          lower.includes('insufficient') ||
          lower.includes('quota') ||
          lower.includes('unauthenticated');
        const isFatal =
          isPermissionOrQuota &&
          (lower.includes('quota') ||
            operationType === OperationType.LIST ||
            operationType === OperationType.GET);

        if (isFatal) {
          setFatalError(errObj);
        } else {
          // Non-destructive recovery for single mutation errors
          const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          setToasts((prev) => [
            ...prev.slice(-2),
            {
              id,
              type: 'error',
              message: `Sync error (${operationType}): ${rawMsg.slice(0, 120)}`,
            },
          ]);
          setTimeout(() => {
            setToasts((prev) => prev.filter((t) => t.id !== id));
          }, 5000);
        }
      }
    },
    []
  );

  // Install global uncaught runtime error capture & auto-refresh auth token when network recovers
  useEffect(() => {
    installGlobalErrorCapture(() => auth.currentUser?.uid ?? null);

    const handleOnlineRecovery = () => {
      if (auth.currentUser) {
        void auth.currentUser.getIdToken(true).catch(() => {
          // Silently retry on next Firestore call
        });
      }
    };

    window.addEventListener('online', handleOnlineRecovery);
    return () => {
      window.removeEventListener('online', handleOnlineRecovery);
    };
  }, []);

  const resolveActiveUser = useCallback(async (): Promise<User> => {
    if (user) return user;
    if (auth.currentUser) return auth.currentUser;
    await auth.authStateReady();
    if (auth.currentUser) return auth.currentUser;
    throw new Error('Not authenticated');
  }, [user]);

  const setActiveReceipt = useCallback((r: ReceiptData | null, autoPrint = false) => {
    setActiveReceiptState(r);
    setAutoPrintReceipt(Boolean(r && autoPrint));
  }, []);

  const clearAutoPrint = useCallback(() => {
    setAutoPrintReceipt(false);
  }, []);

  const notify = useCallback((type: ToastMessage['type'], message: string) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-2), { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Persist warm cache + rolling recovery snapshot strictly scoped to current verified UID
  // Capped to newest 120 records per collection (IndexedDB caches 100% natively) + debounced/idle-scheduled so UI never stutters
  useEffect(() => {
    if (!user || !user.emailVerified || !shopProfile) return;
    if (shopProfile.ownerId !== user.uid) return;
    const uid = user.uid;
    let idleId: number | null = null;
    const timer = window.setTimeout(() => {
      const flush = () => {
        const snap: WarmCacheSnapshot = {
          uid,
          shopProfile,
          inventory: inventory.slice(0, WARM_CACHE_MAX_ITEMS),
          sales: sales.slice(0, WARM_CACHE_MAX_ITEMS),
          chargingTickets: chargingTickets.slice(0, WARM_CACHE_MAX_ITEMS),
          returns: returns.slice(0, WARM_CACHE_MAX_ITEMS),
          tehzabSales: tehzabSales.slice(0, WARM_CACHE_MAX_ITEMS),
          terminalSales: terminalSales.slice(0, WARM_CACHE_MAX_ITEMS),
          expenses: expenses.slice(0, WARM_CACHE_MAX_ITEMS),
          warrantyClaims: warrantyClaims.slice(0, WARM_CACHE_MAX_ITEMS),
          barcodeItems: barcodeItems.slice(0, WARM_CACHE_MAX_ITEMS),
          combinedBills: combinedBills.slice(0, WARM_CACHE_MAX_ITEMS),
        };
        writeWarmCache(snap);
        saveRollingRecoverySnapshot(uid, snap);
      };
      if (typeof window.requestIdleCallback === 'function') {
        idleId = window.requestIdleCallback(flush, { timeout: 4000 });
      } else {
        flush();
      }
    }, 2500);
    return () => {
      window.clearTimeout(timer);
      if (idleId !== null && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleId);
      }
    };
  }, [
    user,
    authRefreshTick,
    shopProfile,
    inventory,
    sales,
    chargingTickets,
    returns,
    tehzabSales,
    terminalSales,
    expenses,
    warrantyClaims,
    barcodeItems,
    combinedBills,
  ]);

  // 1. Auth state observer
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthLoading(false);
      if (!firebaseUser) {
        localDirHandleRef.current = null;
        setLocalFolderConnected(false);
        setLocalFolderNeedsPermission(false);
        setLocalFolderFiles([]);
        setLocalFolderConfig({ ...DEFAULT_LOCAL_FOLDER_CONFIG });
        writeWarmCache(null);
        setShopProfile(null);
        setInventory([]);
        setSales([]);
        setChargingTickets([]);
        setReturns([]);
        setTehzabSales([]);
        setTerminalSales([]);
        setExpenses([]);
        setWarrantyClaims([]);
        setBarcodeItems([]);
        setCombinedBills([]);
        setActivityLogs([]);
      } else {
        setLocalFolderConfig(getLocalFolderBackupConfig(firebaseUser.uid));
        // Strict tenant guard: if cached UID does not match signed-in UID, wipe immediately
        const cached = readWarmCache();
        if (cached && cached.uid !== firebaseUser.uid) {
          localDirHandleRef.current = null;
          setLocalFolderConnected(false);
          setLocalFolderNeedsPermission(false);
          setLocalFolderFiles([]);
          writeWarmCache(null);
          setShopProfile(null);
          setInventory([]);
          setSales([]);
          setChargingTickets([]);
          setReturns([]);
          setTehzabSales([]);
          setTerminalSales([]);
          setExpenses([]);
          setWarrantyClaims([]);
          setBarcodeItems([]);
          setCombinedBills([]);
          setActivityLogs([]);
        }
      }
    });
    return () => unsub();
  }, []);

  const normalizeShopProfile = useCallback((raw: Partial<ShopProfile> | null | undefined, uid: string): ShopProfile | null => {
    if (!raw || typeof raw !== 'object') return null;
    return {
      ...raw,
      ownerId: raw.ownerId || uid,
      shopName: raw.shopName || 'Al-Makkah Battery & Solar System',
      username: raw.username || 'Shop Owner',
      email: raw.email || '',
      phone: raw.phone || '',
      address: raw.address || '',
      currency: raw.currency || 'Rs.',
      receiptFooter: raw.receiptFooter || DEFAULT_RECEIPT_FOOTER_TEXT,
      defaultTehzabRatePerLiter:
        typeof raw.defaultTehzabRatePerLiter === 'number' && Number.isFinite(raw.defaultTehzabRatePerLiter)
          ? raw.defaultTehzabRatePerLiter
          : 120,
    } as ShopProfile;
  }, []);

  const ensureShopProfileReady = useCallback(async (): Promise<string> => {
    await auth.authStateReady();
    const activeUser = auth.currentUser;
    if (!activeUser) {
      throw new Error('Please sign in first to continue.');
    }
    if (!activeUser.emailVerified) {
      throw new Error('Please verify your email address before connecting or syncing.');
    }
    const uid = activeUser.uid;
    const profileRef = doc(db, 'shops', uid);

    try {
      const serverSnap = await getDocFromServer(profileRef);
      if (serverSnap.exists()) {
        const normalized = normalizeShopProfile(serverSnap.data() as Partial<ShopProfile>, uid);
        if (normalized) {
          setShopProfile(normalized);
          return uid;
        }
      }
    } catch {
      const cachedSnap = await getDoc(profileRef).catch(() => null);
      if (cachedSnap?.exists()) {
        const normalized = normalizeShopProfile(cachedSnap.data() as Partial<ShopProfile>, uid);
        if (normalized) {
          setShopProfile(normalized);
          return uid;
        }
      }
    }

    const rawPending = localStorage.getItem(PENDING_SIGNUP_STORAGE_KEY);
    let pending: PendingSignupMeta | null = null;
    if (rawPending) {
      try {
        const parsed = JSON.parse(rawPending) as PendingSignupMeta & { uid?: string };
        if (!parsed.uid || parsed.uid === uid) {
          pending = parsed;
        }
      } catch {
        // Ignore malformed pending signup data
      }
    }

    const payload = buildDefaultShopProfilePayload(activeUser, pending);
    await setDoc(profileRef, payload);
    localStorage.removeItem(PENDING_SIGNUP_STORAGE_KEY);
    setShopProfile({
      ...payload,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    });
    return uid;
  }, [normalizeShopProfile]);

  const syncNowFromCloud = useCallback(async (): Promise<{
    ok: boolean;
    syncedDocs: number;
    error?: string;
  }> => {
    try {
      const uid = await ensureShopProfileReady();
      const mapDocs = <T extends { id: string }>(snap: { docs: { id: string; data: () => unknown }[] }) =>
        snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<T, 'id'>) })) as T[];

      const fetchCollection = async <T extends { id: string }>(path: string): Promise<T[]> => {
        const q = query(collection(db, path), where('ownerId', '==', uid));
        try {
          return mapDocs<T>(await getDocsFromServer(q));
        } catch {
          return mapDocs<T>(await getDocs(q));
        }
      };

      const profileRef = doc(db, 'shops', uid);
      const [
        profileSnap,
        invDocs,
        salesDocs,
        chgDocs,
        retDocs,
        tzbDocs,
        termDocs,
        expDocs,
        claimDocs,
        barcodeDocs,
        combinedDocs,
        logDocs,
      ] = await Promise.all([
        getDocFromServer(profileRef).catch(() => getDoc(profileRef)),
        fetchCollection<InventoryItem>(`shops/${uid}/inventory`),
        fetchCollection<BatterySale>(`shops/${uid}/sales`),
        fetchCollection<ChargingTicket>(`shops/${uid}/charging`),
        fetchCollection<BatteryReturn>(`shops/${uid}/returns`),
        fetchCollection<TehzabSale>(`shops/${uid}/tehzabSales`),
        fetchCollection<TerminalSale>(`shops/${uid}/terminalSales`),
        fetchCollection<ShopExpense>(`shops/${uid}/expenses`),
        fetchCollection<WarrantyClaim>(`shops/${uid}/warrantyClaims`),
        fetchCollection<ShopBarcodeItem>(`shops/${uid}/barcodeItems`),
        fetchCollection<CombinedBill>(`shops/${uid}/combinedBills`),
        fetchCollection<ShopActivityLog>(`shops/${uid}/activityLogs`).catch(() => [] as ShopActivityLog[]),
      ]);

      const nextProfile = profileSnap.exists()
        ? normalizeShopProfile(profileSnap.data() as Partial<ShopProfile>, uid)
        : shopProfileRef.current;

      const sortedInv = sortByCreatedAtDesc(invDocs);
      const sortedSales = sortByCreatedAtDesc(salesDocs);
      const sortedChg = sortByCreatedAtDesc(chgDocs);
      const sortedRet = sortByCreatedAtDesc(retDocs);
      const sortedTzb = sortByCreatedAtDesc(tzbDocs);
      const sortedTerm = sortByCreatedAtDesc(termDocs);
      const sortedExp = sortByCreatedAtDesc(expDocs);
      const sortedClaims = sortByCreatedAtDesc(claimDocs);
      const sortedBarcodes = sortByCreatedAtDesc(barcodeDocs);
      const sortedCombined = sortByCreatedAtDesc(combinedDocs);

      if (nextProfile) setShopProfile(nextProfile);
      setInventory(sortedInv);
      setSales(sortedSales);
      setChargingTickets(sortedChg);
      setReturns(sortedRet);
      setTehzabSales(sortedTzb);
      setTerminalSales(sortedTerm);
      setExpenses(sortedExp);
      setWarrantyClaims(sortedClaims);
      setBarcodeItems(sortedBarcodes);
      setCombinedBills(sortedCombined);
      setActivityLogs(sortByCreatedAtDesc(logDocs).slice(0, 150));

      const syncedAt = new Date().toISOString();
      setLastCloudSyncAt(syncedAt);

      if (nextProfile) {
        const snap: WarmCacheSnapshot = {
          uid,
          shopProfile: nextProfile,
          inventory: sortedInv.slice(0, WARM_CACHE_MAX_ITEMS),
          sales: sortedSales.slice(0, WARM_CACHE_MAX_ITEMS),
          chargingTickets: sortedChg.slice(0, WARM_CACHE_MAX_ITEMS),
          returns: sortedRet.slice(0, WARM_CACHE_MAX_ITEMS),
          tehzabSales: sortedTzb.slice(0, WARM_CACHE_MAX_ITEMS),
          terminalSales: sortedTerm.slice(0, WARM_CACHE_MAX_ITEMS),
          expenses: sortedExp.slice(0, WARM_CACHE_MAX_ITEMS),
          warrantyClaims: sortedClaims.slice(0, WARM_CACHE_MAX_ITEMS),
          barcodeItems: sortedBarcodes.slice(0, WARM_CACHE_MAX_ITEMS),
          combinedBills: sortedCombined.slice(0, WARM_CACHE_MAX_ITEMS),
        };
        writeWarmCache(snap);
        saveRollingRecoverySnapshot(uid, snap);
      }

      const syncedDocs =
        sortedInv.length +
        sortedSales.length +
        sortedChg.length +
        sortedRet.length +
        sortedTzb.length +
        sortedTerm.length +
        sortedExp.length +
        sortedClaims.length +
        sortedBarcodes.length +
        sortedCombined.length;

      return { ok: true, syncedDocs };
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Cloud sync failed.';
      return { ok: false, syncedDocs: 0, error: msg };
    }
  }, [ensureShopProfileReady, normalizeShopProfile]);

  // 2. Load shop profile when user is authenticated & verified (non-blocking if already warm)
  useEffect(() => {
    if (!user || !user.emailVerified) {
      setProfileLoading(false);
      return;
    }

    let cancelled = false;
    let fallbackUnsub: (() => void) | null = null;
    const hasWarmForUid = shopProfile && shopProfile.ownerId === user.uid;
    if (!hasWarmForUid) {
      setProfileLoading(true);
    }

    const profilePath = `shops/${user.uid}`;
    const profileRef = doc(db, 'shops', user.uid);

    const hasExistingSubcollectionData = async (): Promise<boolean> => {
      const probeCollections = ['sales', 'inventory', 'combinedBills', 'charging', 'tehzabSales'];
      for (const colName of probeCollections) {
        try {
          const q = query(collection(db, `shops/${user.uid}/${colName}`), where('ownerId', '==', user.uid), limit(1));
          const res = await getDocsFromServer(q).catch(() => getDocs(q));
          if (!res.empty) return true;
        } catch {
          // Probe continues to next collection
        }
      }
      return false;
    };

    const handleMissingProfile = async () => {
      const rawPending = localStorage.getItem(PENDING_SIGNUP_STORAGE_KEY);
      if (rawPending) {
        try {
          const parsed = JSON.parse(rawPending) as PendingSignupMeta & { uid?: string };
          if (!parsed.uid || parsed.uid === user.uid) {
            const newProfile = buildDefaultShopProfilePayload(user, parsed);
            await setDoc(profileRef, newProfile);
            localStorage.removeItem(PENDING_SIGNUP_STORAGE_KEY);
            const fresh = await getDocFromServer(profileRef).catch(() => getDoc(profileRef));
            if (!cancelled && fresh.exists()) {
              setShopProfile(normalizeShopProfile(fresh.data() as Partial<ShopProfile>, user.uid));
            }
            if (!cancelled) setProfileLoading(false);
            return;
          }
        } catch {
          localStorage.removeItem(PENDING_SIGNUP_STORAGE_KEY);
        }
      }

      // If previous POS records already exist in Firebase under this UID, auto-provision the
      // root shop profile document so historical data loads immediately instead of staying hidden.
      const existingDataFound = await hasExistingSubcollectionData();
      if (existingDataFound && !cancelled) {
        try {
          const recoveredProfile = buildDefaultShopProfilePayload(user);
          await setDoc(profileRef, recoveredProfile);
          const fresh = await getDocFromServer(profileRef).catch(() => getDoc(profileRef));
          if (!cancelled && fresh.exists()) {
            setShopProfile(normalizeShopProfile(fresh.data() as Partial<ShopProfile>, user.uid));
          } else if (!cancelled) {
            setShopProfile({
              ...recoveredProfile,
              createdAt: Timestamp.now(),
              updatedAt: Timestamp.now(),
            });
          }
          if (!cancelled) setProfileLoading(false);
          return;
        } catch {
          // Fall through if unable to create right now
        }
      }

      if (!cancelled) setShopProfile(null);
    };

    const loadOrAutoCreateProfile = async () => {
      try {
        let snap;
        try {
          snap = await getDocFromServer(profileRef);
        } catch {
          snap = await getDoc(profileRef);
        }
        if (cancelled) return;
        if (snap.exists()) {
          setShopProfile(normalizeShopProfile(snap.data() as Partial<ShopProfile>, user.uid));
          setLastCloudSyncAt(new Date().toISOString());
        } else {
          await handleMissingProfile();
        }
        if (!cancelled) setProfileLoading(false);
      } catch (error) {
        if (cancelled) return;
        const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
        const isOfflineError =
          msg.includes('client is offline') ||
          msg.includes('unavailable') ||
          msg.includes('network') ||
          msg.includes('failed to fetch');

        if (isOfflineError) {
          fallbackUnsub = onSnapshot(
            profileRef,
            (snap) => {
              if (cancelled) return;
              if (snap.exists()) {
                setShopProfile(normalizeShopProfile(snap.data() as Partial<ShopProfile>, user.uid));
                setProfileLoading(false);
                if (fallbackUnsub) {
                  fallbackUnsub();
                  fallbackUnsub = null;
                }
              } else if (!snap.metadata.fromCache) {
                void handleMissingProfile().finally(() => {
                  if (!cancelled) setProfileLoading(false);
                });
                if (fallbackUnsub) {
                  fallbackUnsub();
                  fallbackUnsub = null;
                }
              }
            },
            (snapErr) => {
              if (!cancelled) {
                captureFirestoreError(snapErr, OperationType.GET, profilePath);
                setProfileLoading(false);
              }
            }
          );
          if (hasWarmForUid) {
            setProfileLoading(false);
          }
          return;
        }

        captureFirestoreError(error, OperationType.GET, profilePath);
        if (!cancelled) setProfileLoading(false);
      }
    };

    void loadOrAutoCreateProfile();
    return () => {
      cancelled = true;
      if (fallbackUnsub) {
        fallbackUnsub();
      }
    };
  }, [user, authRefreshTick, captureFirestoreError, normalizeShopProfile]);

  // 3. Real-time Firestore subscriptions (served instantly from IndexedDB persistent cache + live sync)
  useEffect(() => {
    const effectiveOwnerId = shopProfile?.ownerId || user?.uid;
    if (!user || !user.emailVerified || !shopProfile || effectiveOwnerId !== user.uid) {
      setDataLoading(false);
      return;
    }

    const uid = user.uid;
    const hasWarm = Boolean(initialWarm && initialWarm.uid === uid);
    if (!hasWarm) {
      setDataLoading(true);
    }
    const hydratedSet = new Set<string>();
    const markHydrated = (key: string, fromCache: boolean) => {
      hydratedSet.add(key);
      if (hydratedSet.size >= 4) {
        setDataLoading(false);
      }
      if (!fromCache) {
        setLastCloudSyncAt(new Date().toISOString());
      }
    };
    const dataLoadingCapTimer = window.setTimeout(() => {
      setDataLoading(false);
    }, 2500);

    const invPath = `shops/${uid}/inventory`;
    const salesPath = `shops/${uid}/sales`;
    const chgPath = `shops/${uid}/charging`;
    const retPath = `shops/${uid}/returns`;
    const tzbPath = `shops/${uid}/tehzabSales`;
    const termPath = `shops/${uid}/terminalSales`;
    const expPath = `shops/${uid}/expenses`;
    const claimsPath = `shops/${uid}/warrantyClaims`;
    const barcodesPath = `shops/${uid}/barcodeItems`;
    const combinedPath = `shops/${uid}/combinedBills`;
    const logsPath = `shops/${uid}/activityLogs`;

    const unsubProfile = onSnapshot(
      doc(db, 'shops', uid),
      (snap) => {
        if (snap.exists()) {
          setShopProfile(normalizeShopProfile(snap.data() as Partial<ShopProfile>, uid));
        }
      },
      (error) => captureFirestoreError(error, OperationType.GET, `shops/${uid}`)
    );

    const unsubInv = onSnapshot(
      query(collection(db, invPath), where('ownerId', '==', uid)),
      (snapshot) => {
        const items = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<InventoryItem, 'id'>),
        }));
        setInventory(sortByCreatedAtDesc(items));
        markHydrated('inventory', snapshot.metadata.fromCache);
      },
      (error) => captureFirestoreError(error, OperationType.LIST, invPath)
    );

    const unsubSales = onSnapshot(
      query(collection(db, salesPath), where('ownerId', '==', uid)),
      (snapshot) => {
        const items = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<BatterySale, 'id'>),
        }));
        setSales(sortByCreatedAtDesc(items));
        markHydrated('sales', snapshot.metadata.fromCache);
      },
      (error) => captureFirestoreError(error, OperationType.LIST, salesPath)
    );

    const unsubChg = onSnapshot(
      query(collection(db, chgPath), where('ownerId', '==', uid)),
      (snapshot) => {
        const items = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ChargingTicket, 'id'>),
        }));
        setChargingTickets(sortByCreatedAtDesc(items));
        markHydrated('charging', snapshot.metadata.fromCache);
      },
      (error) => captureFirestoreError(error, OperationType.LIST, chgPath)
    );

    const unsubRet = onSnapshot(
      query(collection(db, retPath), where('ownerId', '==', uid)),
      (snapshot) => {
        const items = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<BatteryReturn, 'id'>),
        }));
        setReturns(sortByCreatedAtDesc(items));
        markHydrated('returns', snapshot.metadata.fromCache);
      },
      (error) => captureFirestoreError(error, OperationType.LIST, retPath)
    );

    const unsubTzb = onSnapshot(
      query(collection(db, tzbPath), where('ownerId', '==', uid)),
      (snapshot) => {
        const items = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<TehzabSale, 'id'>),
        }));
        setTehzabSales(sortByCreatedAtDesc(items));
        markHydrated('tehzabSales', snapshot.metadata.fromCache);
      },
      (error) => captureFirestoreError(error, OperationType.LIST, tzbPath)
    );

    const unsubTerm = onSnapshot(
      query(collection(db, termPath), where('ownerId', '==', uid)),
      (snapshot) => {
        const items = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<TerminalSale, 'id'>),
        }));
        setTerminalSales(sortByCreatedAtDesc(items));
        markHydrated('terminalSales', snapshot.metadata.fromCache);
      },
      (error) => captureFirestoreError(error, OperationType.LIST, termPath)
    );

    const unsubExp = onSnapshot(
      query(collection(db, expPath), where('ownerId', '==', uid)),
      (snapshot) => {
        const items = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ShopExpense, 'id'>),
        }));
        setExpenses(sortByCreatedAtDesc(items));
        markHydrated('expenses', snapshot.metadata.fromCache);
      },
      (error) => captureFirestoreError(error, OperationType.LIST, expPath)
    );

    const unsubClaims = onSnapshot(
      query(collection(db, claimsPath), where('ownerId', '==', uid)),
      (snapshot) => {
        const items = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<WarrantyClaim, 'id'>),
        }));
        setWarrantyClaims(sortByCreatedAtDesc(items));
        markHydrated('warrantyClaims', snapshot.metadata.fromCache);
      },
      (error) => captureFirestoreError(error, OperationType.LIST, claimsPath)
    );

    const unsubBarcodes = onSnapshot(
      query(collection(db, barcodesPath), where('ownerId', '==', uid)),
      (snapshot) => {
        const items = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ShopBarcodeItem, 'id'>),
        }));
        setBarcodeItems(sortByCreatedAtDesc(items));
        markHydrated('barcodeItems', snapshot.metadata.fromCache);
      },
      (error) => captureFirestoreError(error, OperationType.LIST, barcodesPath)
    );

    const unsubCombined = onSnapshot(
      query(collection(db, combinedPath), where('ownerId', '==', uid)),
      (snapshot) => {
        const items = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<CombinedBill, 'id'>),
        }));
        setCombinedBills(sortByCreatedAtDesc(items));
        markHydrated('combinedBills', snapshot.metadata.fromCache);
      },
      (error) => captureFirestoreError(error, OperationType.LIST, combinedPath)
    );

    // Defer non-critical audit log subscription slightly so core POS collections hydrate first
    let unsubLogs: (() => void) | null = null;
    const logsTimer = window.setTimeout(() => {
      unsubLogs = onSnapshot(
        query(collection(db, logsPath), where('ownerId', '==', uid)),
        (snapshot) => {
          const items = snapshot.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<ShopActivityLog, 'id'>),
          }));
          setActivityLogs(sortByCreatedAtDesc(items).slice(0, 150));
        },
        (error) => {
          // Non-fatal: audit log access must never block core POS workspace operations
          logIncident(
            {
              severity: 'warning',
              source: 'firestore',
              operation: OperationType.LIST,
              path: logsPath,
              message: error instanceof Error ? error.message : String(error),
            },
            uid
          );
        }
      );
    }, 350);

    return () => {
      window.clearTimeout(dataLoadingCapTimer);
      window.clearTimeout(logsTimer);
      unsubProfile();
      unsubInv();
      unsubSales();
      unsubChg();
      unsubRet();
      unsubTzb();
      unsubTerm();
      unsubExp();
      unsubClaims();
      unsubBarcodes();
      unsubCombined();
      unsubLogs?.();
    };
  }, [user, shopProfile?.ownerId, authRefreshTick, captureFirestoreError, normalizeShopProfile]);

  // =========================================================================
  // Tamper-Proof Activity Notification Logger (Append-Only — Non-Deletable)
  // =========================================================================

  const logActivity: ShopContextValue['logActivity'] = useCallback(
    async (entry) => {
      const activeUser = user || auth.currentUser;
      if (!activeUser || !activeUser.emailVerified) return;

      const cleanAction = entry.action.replace(/[^a-z_]/g, '').slice(0, FIELD_LIMITS.logAction) || 'bill_search';
      const cleanTitle = sanitizeText(entry.title, FIELD_LIMITS.logTitle) || 'Shop Activity';
      const cleanDetail = sanitizeText(entry.detail, FIELD_LIMITS.logDetail);
      const cleanRefNo = sanitizeText(entry.refNo || '', FIELD_LIMITS.logRefNo);

      // Prevent accidental duplicate bursts (e.g. rapid double-click on print/search) within 1.5s
      const dedupKey = `${cleanAction}|${cleanRefNo}|${cleanDetail}`;
      const nowMs = Date.now();
      if (
        lastLogDedupRef.current.key === dedupKey &&
        nowMs - lastLogDedupRef.current.ts < 1500
      ) {
        return;
      }
      lastLogDedupRef.current = { key: dedupKey, ts: nowMs };

      const id = generateDocId('log');
      const actorName =
        sanitizeText(
          shopProfile?.username || activeUser.displayName || 'Shop Owner',
          FIELD_LIMITS.actorName
        ) || 'Shop Owner';
      const actorEmail = sanitizeText(activeUser.email || shopProfile?.email || '', FIELD_LIMITS.email);

      const payload = {
        ownerId: activeUser.uid,
        category: entry.category,
        action: cleanAction as ActivityLogAction,
        title: cleanTitle,
        detail: cleanDetail,
        refNo: cleanRefNo,
        actorName,
        actorEmail,
        createdAt: serverTimestamp(),
      };

      const optimistic: ShopActivityLog = {
        id,
        ...payload,
        createdAt: Timestamp.now(),
      };
      setActivityLogs((prev) => [optimistic, ...prev.filter((l) => l.id !== id)]);

      try {
        await setDoc(doc(db, `shops/${activeUser.uid}/activityLogs`, id), payload);
      } catch (error) {
        logIncident(
          {
            severity: 'warning',
            source: 'firestore',
            operation: OperationType.CREATE,
            path: `shops/${activeUser.uid}/activityLogs/${id}`,
            message: error instanceof Error ? error.message : String(error),
          },
          activeUser.uid
        );
      }
    },
    [user, shopProfile?.username, shopProfile?.email]
  );

  // =========================================================================
  // Auth Methods
  // =========================================================================

  const loginWithGoogle = async () => {
    await signInWithPopup(auth, googleProvider);
  };

  const loginWithEmail = async (email: string, password: string) => {
    await signInWithEmailAndPassword(auth, email.trim(), password);
  };

  const registerWithEmail = async (
    email: string,
    password: string,
    meta: PendingSignupMeta
  ) => {
    const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
    if (meta.username.trim()) {
      await updateProfile(cred.user, {
        displayName: sanitizeText(meta.username, FIELD_LIMITS.username),
      });
    }
    localStorage.setItem(
      PENDING_SIGNUP_STORAGE_KEY,
      JSON.stringify({ ...meta, uid: cred.user.uid })
    );
    await sendEmailVerification(cred.user);
  };

  const resendVerification = async () => {
    if (!auth.currentUser) return;
    await sendEmailVerification(auth.currentUser);
    notify('info', 'Verification email sent.');
  };

  const refreshUserVerification = async (): Promise<boolean> => {
    if (!auth.currentUser) return false;
    await auth.currentUser.reload();
    const updatedUser = auth.currentUser;
    if (updatedUser.emailVerified) {
      await updatedUser.getIdToken(true);
      // Keep the real Firebase User class instance intact (never spread into a plain object)
      setUser(updatedUser);
      setAuthRefreshTick((tick) => tick + 1);
      return true;
    }
    return false;
  };

  const sendPasswordReset = async (email: string) => {
    const cleaned = email.trim();
    if (!cleaned) {
      throw new Error('Please enter your email address.');
    }
    await sendPasswordResetEmail(auth, cleaned);
  };

  const changeUserPassword = async (currentPassword: string, newPassword: string) => {
    const activeUser = auth.currentUser;
    if (!activeUser || !activeUser.email) {
      throw new Error('You must be signed in to change your password.');
    }
    if (newPassword.length < 6) {
      throw new Error('New password must be at least 6 characters long.');
    }
    const credential = EmailAuthProvider.credential(activeUser.email, currentPassword);
    await reauthenticateWithCredential(activeUser, credential);
    await updatePassword(activeUser, newPassword);
    notify('success', 'Password updated successfully.');
    void logActivity({
      category: 'security',
      action: 'password_change',
      title: 'Account Password Changed',
      detail: `Password was updated for ${activeUser.email}.`,
    });
  };

  const logout = async () => {
    localDirHandleRef.current = null;
    setLocalFolderConnected(false);
    setLocalFolderNeedsPermission(false);
    setLocalFolderFiles([]);
    writeWarmCache(null);
    await signOut(auth);
    setShopProfile(null);
    setActiveReceipt(null);
  };

  // =========================================================================
  // Shop Profile Mutations
  // =========================================================================

  const createShopProfile: ShopContextValue['createShopProfile'] = async (data) => {
    const activeUser = await resolveActiveUser();
    const path = `shops/${activeUser.uid}`;
    const payload = {
      ownerId: activeUser.uid,
      shopName:
        sanitizeText(
          data.shopName || 'Al-Makkah Battery & Solar System',
          FIELD_LIMITS.shopName
        ) || 'Al-Makkah Battery & Solar System',
      username:
        sanitizeText(data.username || activeUser.displayName || 'Shop Owner', FIELD_LIMITS.username) ||
        'Shop Owner',
      email: sanitizeText(activeUser.email || 'owner@almakkabattery.com', FIELD_LIMITS.email),
      phone: sanitizeText(data.phone || '', FIELD_LIMITS.phone),
      address: sanitizeText(data.address || '', FIELD_LIMITS.address),
      currency: sanitizeText(data.currency || 'Rs.', FIELD_LIMITS.currency) || 'Rs.',
      receiptFooter:
        'We have no other branch. New and second-hand battery & solar system repair work is done satisfactorily. Solar system installation is available.',
      defaultTehzabRatePerLiter: 120,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    try {
      await setDoc(doc(db, 'shops', activeUser.uid), payload);
      setShopProfile({
        ...payload,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
      notify('success', `${payload.shopName} workspace is ready.`);
    } catch (error) {
      captureFirestoreError(error, OperationType.CREATE, path);
    }
  };

  const updateShopProfile: ShopContextValue['updateShopProfile'] = async (data) => {
    const activeUser = await resolveActiveUser();
    const path = `shops/${activeUser.uid}`;
    const updates = {
      shopName:
        sanitizeText(data.shopName, FIELD_LIMITS.shopName) ||
        'Al-Makkah Battery & Solar System',
      username: sanitizeText(data.username, FIELD_LIMITS.username) || 'Shop Owner',
      phone: sanitizeText(data.phone, FIELD_LIMITS.phone),
      mobileNumber: sanitizeText(data.mobileNumber || '', FIELD_LIMITS.mobileNumber),
      shopEmail: sanitizeText(data.shopEmail || '', FIELD_LIMITS.email),
      proprietorName: sanitizeText(data.proprietorName || '', FIELD_LIMITS.proprietorName),
      servedBy: sanitizeText(data.servedBy || '', FIELD_LIMITS.servedBy),
      address: sanitizeText(data.address, FIELD_LIMITS.address),
      currency: sanitizeText(data.currency, FIELD_LIMITS.currency) || 'Rs.',
      receiptFooter: sanitizeText(data.receiptFooter, FIELD_LIMITS.receiptFooter),
      defaultTehzabRatePerLiter: clampNumber(Number(data.defaultTehzabRatePerLiter), 0, 1000000),
      updatedAt: serverTimestamp(),
    };
    // Instant local update
    setShopProfile((prev) =>
      prev
        ? {
            ...prev,
            ...updates,
            updatedAt: Timestamp.now(),
          }
        : prev
    );
    notify('success', 'Shop settings saved.');
    void logActivity({
      category: 'security',
      action: 'settings_update',
      title: 'Shop Settings Updated',
      detail: `${updates.shopName} · Proprietor: ${updates.proprietorName || updates.username} · Currency: ${updates.currency}`,
    });
    updateDoc(doc(db, 'shops', activeUser.uid), updates).catch((error) => {
      captureFirestoreError(error, OperationType.UPDATE, path);
    });
  };

  // =========================================================================
  // Inventory Mutations (Instant Optimistic)
  // =========================================================================

  const addInventoryItem: ShopContextValue['addInventoryItem'] = async (input) => {
    const activeUser = await resolveActiveUser();
    const id = generateDocId('inv');
    const path = `shops/${activeUser.uid}/inventory/${id}`;
    const cleanCapacity = sanitizeText(input.capacityAh, FIELD_LIMITS.capacityAh) || '-';
    const cleanVoltage = sanitizeText(input.voltage, FIELD_LIMITS.voltage) || '-';
    const payload = {
      ownerId: activeUser.uid,
      batteryName: sanitizeText(input.batteryName, FIELD_LIMITS.batteryName) || 'Shop Item',
      brand: sanitizeText(input.brand, FIELD_LIMITS.brand),
      capacityAh: cleanCapacity,
      voltage: cleanVoltage,
      purchasePrice: clampNumber(Number(input.purchasePrice), 0, 10000000),
      sellingPrice: clampNumber(Number(input.sellingPrice), 0, 10000000),
      quantity: clampNumber(Math.round(Number(input.quantity)), 0, 1000000),
      minStockAlert: clampNumber(Math.round(Number(input.minStockAlert)), 0, 100000),
      warrantyDefault: sanitizeText(input.warrantyDefault, FIELD_LIMITS.warranty),
      notes: sanitizeText(input.notes, FIELD_LIMITS.notes),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    const optimistic: InventoryItem = {
      id,
      ...payload,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };
    setInventory((prev) => [optimistic, ...prev.filter((i) => i.id !== id)]);
    notify('success', `Added ${payload.batteryName} to inventory.`);
    const specLabel = cleanCapacity !== '-' ? ` (${cleanCapacity})` : '';
    void logActivity({
      category: 'inventory',
      action: 'inventory_create',
      title: 'New Shop Stock Added',
      detail: `${payload.batteryName}${specLabel} · Qty: ${payload.quantity} · Buy: ${payload.purchasePrice} / Sell: ${payload.sellingPrice}`,
    });
    setDoc(doc(db, `shops/${activeUser.uid}/inventory`, id), payload).catch((error) => {
      captureFirestoreError(error, OperationType.CREATE, path);
    });
  };

  const updateInventoryItem: ShopContextValue['updateInventoryItem'] = async (id, input) => {
    const activeUser = await resolveActiveUser();
    const cleanId = sanitizeId(id);
    const path = `shops/${activeUser.uid}/inventory/${cleanId}`;
    const cleanCapacity = sanitizeText(input.capacityAh, FIELD_LIMITS.capacityAh) || '-';
    const cleanVoltage = sanitizeText(input.voltage, FIELD_LIMITS.voltage) || '-';
    const updates = {
      batteryName: sanitizeText(input.batteryName, FIELD_LIMITS.batteryName) || 'Shop Item',
      brand: sanitizeText(input.brand, FIELD_LIMITS.brand),
      capacityAh: cleanCapacity,
      voltage: cleanVoltage,
      purchasePrice: clampNumber(Number(input.purchasePrice), 0, 10000000),
      sellingPrice: clampNumber(Number(input.sellingPrice), 0, 10000000),
      quantity: clampNumber(Math.round(Number(input.quantity)), 0, 1000000),
      minStockAlert: clampNumber(Math.round(Number(input.minStockAlert)), 0, 100000),
      warrantyDefault: sanitizeText(input.warrantyDefault, FIELD_LIMITS.warranty),
      notes: sanitizeText(input.notes, FIELD_LIMITS.notes),
      updatedAt: serverTimestamp(),
    };
    setInventory((prev) =>
      prev.map((item) =>
        item.id === cleanId ? { ...item, ...updates, updatedAt: Timestamp.now() } : item
      )
    );
    notify('success', `Updated ${updates.batteryName}.`);
    const specLabel = cleanCapacity !== '-' ? ` (${cleanCapacity})` : '';
    void logActivity({
      category: 'inventory',
      action: 'inventory_edit',
      title: 'Shop Stock Edited',
      detail: `${updates.batteryName}${specLabel} · Qty: ${updates.quantity} · Buy: ${updates.purchasePrice} / Sell: ${updates.sellingPrice}`,
    });
    updateDoc(doc(db, `shops/${activeUser.uid}/inventory`, cleanId), updates).catch((error) => {
      captureFirestoreError(error, OperationType.UPDATE, path);
    });
  };

  const adjustInventoryStock: ShopContextValue['adjustInventoryStock'] = async (
    id,
    newQuantity
  ) => {
    const activeUser = await resolveActiveUser();
    const cleanId = sanitizeId(id);
    const path = `shops/${activeUser.uid}/inventory/${cleanId}`;
    const safeQty = clampNumber(Math.round(Number(newQuantity)), 0, 1000000);
    const targetItem = inventory.find((item) => item.id === cleanId);
    setInventory((prev) =>
      prev.map((item) =>
        item.id === cleanId ? { ...item, quantity: safeQty, updatedAt: Timestamp.now() } : item
      )
    );
    notify('success', 'Stock updated.');
    void logActivity({
      category: 'inventory',
      action: 'inventory_stock',
      title: 'Stock Quantity Adjusted',
      detail: `${targetItem?.batteryName || 'Battery item'} quantity changed from ${targetItem?.quantity ?? '?'} to ${safeQty}.`,
    });
    updateDoc(doc(db, `shops/${activeUser.uid}/inventory`, cleanId), {
      quantity: safeQty,
      updatedAt: serverTimestamp(),
    }).catch((error) => {
      captureFirestoreError(error, OperationType.UPDATE, path);
    });
  };

  const deleteInventoryItem: ShopContextValue['deleteInventoryItem'] = async (id) => {
    const activeUser = await resolveActiveUser();
    const cleanId = sanitizeId(id);
    const path = `shops/${activeUser.uid}/inventory/${cleanId}`;
    const removedItem = inventory.find((item) => item.id === cleanId);
    setInventory((prev) => prev.filter((item) => item.id !== cleanId));
    notify('info', 'Inventory item removed.');
    void logActivity({
      category: 'inventory',
      action: 'inventory_delete',
      title: 'Inventory Item Deleted',
      detail: `${removedItem?.batteryName || 'Battery item'}${removedItem ? ` (${removedItem.capacityAh} Ah · Qty ${removedItem.quantity})` : ''} was removed from stock.`,
    });
    deleteDoc(doc(db, `shops/${activeUser.uid}/inventory`, cleanId)).catch((error) => {
      captureFirestoreError(error, OperationType.DELETE, path);
    });
  };

  // =========================================================================
  // Battery Sales Mutations (Zero-Wait Optimistic + Atomic Stock Deduction)
  // =========================================================================

  const createBatterySale: ShopContextValue['createBatterySale'] = async (input) => {
    const activeUser = await resolveActiveUser();
    const id = generateDocId('sale');
    const receiptNo = generateReceiptNo('AMB');
    const path = `shops/${activeUser.uid}/sales/${id}`;

    const quantity = clampNumber(Math.round(Number(input.quantity)), 1, 10000);
    const unitPrice = clampNumber(Number(input.unitPrice), 0, 10000000);
    const invIdInput = sanitizeId(input.inventoryItemId || '');
    const matchedInv = findMatchingInventoryItem(inventory, {
      inventoryItemId: invIdInput,
      batteryName: input.batteryName,
      capacityAh: input.capacityAh,
    });
    const invId = matchedInv ? matchedInv.id : invIdInput;
    const rawUnitCost = Number(input.unitCost);
    const resolvedUnitCost =
      Number.isFinite(rawUnitCost) && rawUnitCost > 0
        ? rawUnitCost
        : matchedInv && matchedInv.purchasePrice > 0
        ? matchedInv.purchasePrice
        : 0;
    const unitCost = clampNumber(resolvedUnitCost, 0, 10000000);
    const discount = clampNumber(Number(input.discount), 0, 10000000);
    const totalAmount = clampNumber(Number(input.totalAmount), 0, 100000000);
    const profit = clampNumber(totalAmount - unitCost * quantity, -100000000, 100000000);

    const cleanWarranty = sanitizeText(input.warranty, FIELD_LIMITS.warranty);
    const paymentSplitFields: { paidCash?: number; paidBank?: number; paidScrap?: number } = {};
    if (input.paidCash !== undefined && Number.isFinite(Number(input.paidCash)) && Number(input.paidCash) > 0) {
      paymentSplitFields.paidCash = clampNumber(Number(input.paidCash), 0, 100000000);
    }
    if (input.paidBank !== undefined && Number.isFinite(Number(input.paidBank)) && Number(input.paidBank) > 0) {
      paymentSplitFields.paidBank = clampNumber(Number(input.paidBank), 0, 100000000);
    }
    if (input.paidScrap !== undefined && Number.isFinite(Number(input.paidScrap)) && Number(input.paidScrap) > 0) {
      paymentSplitFields.paidScrap = clampNumber(Number(input.paidScrap), 0, 100000000);
    }

    const payload = {
      ownerId: activeUser.uid,
      receiptNo,
      saleDate: ensureValidDate(input.saleDate),
      customerName: sanitizeText(input.customerName, FIELD_LIMITS.customerName) || 'Customer',
      mobileNumber: sanitizeText(input.mobileNumber, FIELD_LIMITS.mobileNumber),
      inventoryItemId: invId,
      batteryName: sanitizeText(input.batteryName, FIELD_LIMITS.batteryName) || 'Battery',
      capacityAh: sanitizeText(input.capacityAh, FIELD_LIMITS.capacityAh) || '100',
      voltage: sanitizeText(input.voltage || '12V', FIELD_LIMITS.voltage) || '12V',
      quantity,
      warranty: cleanWarranty,
      unitPrice,
      unitCost,
      discount,
      totalAmount,
      profit,
      ...paymentSplitFields,
      notes: sanitizeText(input.notes, FIELD_LIMITS.notes),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const createdRecord: BatterySale = {
      id,
      ...payload,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };

    // 1. Instant UI update + open Receipt immediately (0ms wait!)
    setSales((prev) => [createdRecord, ...prev.filter((s) => s.id !== id)]);
    const remainingStock = matchedInv ? Math.max(0, matchedInv.quantity - quantity) : null;
    if (matchedInv && remainingStock !== null) {
      setInventory((prev) =>
        prev.map((item) =>
          item.id === invId ? { ...item, quantity: remainingStock, updatedAt: Timestamp.now() } : item
        )
      );
    }
    setActiveReceipt({ kind: 'battery', data: createdRecord }, shouldAutoPrintNewBill());
    notify('success', `Bill ${receiptNo} saved.`);
    void logActivity({
      category: 'sale',
      action: 'sale_create',
      title: 'Battery Sale Created',
      detail: `${payload.customerName} · ${payload.batteryName} (${payload.capacityAh} Ah × ${quantity}) · Total ${totalAmount}`,
      refNo: receiptNo,
    });

    // 2. Atomic Firestore write in background
    const batch = writeBatch(db);
    batch.set(doc(db, `shops/${activeUser.uid}/sales`, id), payload);
    if (matchedInv && remainingStock !== null) {
      batch.update(doc(db, `shops/${activeUser.uid}/inventory`, invId), {
        quantity: remainingStock,
        updatedAt: serverTimestamp(),
      });
    }
    batch.commit().catch((error) => {
      captureFirestoreError(error, OperationType.CREATE, path);
    });

    return createdRecord;
  };

  const updateBatterySale: ShopContextValue['updateBatterySale'] = async (id, input) => {
    const activeUser = await resolveActiveUser();
    const cleanId = sanitizeId(id);
    const path = `shops/${activeUser.uid}/sales/${cleanId}`;
    const existingSale = sales.find((s) => s.id === cleanId);
    if (
      existingSale &&
      (existingSale.warrantyStatus === 'claimed' || existingSale.warrantyStatus === 'voided')
    ) {
      notify('error', 'This bill is locked as WARRANTY OUT and cannot be edited.');
      return;
    }

    const quantity = clampNumber(Math.round(Number(input.quantity)), 1, 10000);
    const unitPrice = clampNumber(Number(input.unitPrice), 0, 10000000);
    const rawEditCost = Number(input.unitCost);
    const editInvMatch =
      !Number.isFinite(rawEditCost) || rawEditCost <= 0
        ? findMatchingInventoryItem(inventory, {
            inventoryItemId: existingSale?.inventoryItemId,
            batteryName: input.batteryName,
            capacityAh: input.capacityAh,
          })
        : undefined;
    const unitCost = clampNumber(
      Number.isFinite(rawEditCost) && rawEditCost > 0
        ? rawEditCost
        : editInvMatch?.purchasePrice || 0,
      0,
      10000000
    );
    const discount = clampNumber(Number(input.discount), 0, 10000000);
    const totalAmount = clampNumber(Number(input.totalAmount), 0, 100000000);
    const profit = clampNumber(totalAmount - unitCost * quantity, -100000000, 100000000);
    const cleanWarranty = sanitizeText(input.warranty, FIELD_LIMITS.warranty);

    const editPaymentSplit: { paidCash?: number; paidBank?: number; paidScrap?: number } = {};
    if (input.paidCash !== undefined && Number.isFinite(Number(input.paidCash)) && Number(input.paidCash) >= 0) {
      editPaymentSplit.paidCash = clampNumber(Number(input.paidCash), 0, 100000000);
    }
    if (input.paidBank !== undefined && Number.isFinite(Number(input.paidBank)) && Number(input.paidBank) >= 0) {
      editPaymentSplit.paidBank = clampNumber(Number(input.paidBank), 0, 100000000);
    }
    if (input.paidScrap !== undefined && Number.isFinite(Number(input.paidScrap)) && Number(input.paidScrap) >= 0) {
      editPaymentSplit.paidScrap = clampNumber(Number(input.paidScrap), 0, 100000000);
    }

    const updates = {
      saleDate: ensureValidDate(input.saleDate),
      customerName: sanitizeText(input.customerName, FIELD_LIMITS.customerName) || 'Customer',
      mobileNumber: sanitizeText(input.mobileNumber, FIELD_LIMITS.mobileNumber),
      batteryName: sanitizeText(input.batteryName, FIELD_LIMITS.batteryName) || 'Battery',
      capacityAh: sanitizeText(input.capacityAh, FIELD_LIMITS.capacityAh) || '100',
      quantity,
      warranty: cleanWarranty,
      unitPrice,
      unitCost,
      discount,
      totalAmount,
      profit,
      ...editPaymentSplit,
      notes: sanitizeText(input.notes, FIELD_LIMITS.notes),
      updatedAt: serverTimestamp(),
    };

    // Instant local update
    setSales((prev) =>
      prev.map((s) => (s.id === cleanId ? { ...s, ...updates, updatedAt: Timestamp.now() } : s))
    );

    const matchedInv =
      existingSale && existingSale.inventoryItemId && existingSale.quantity !== quantity
        ? inventory.find((item) => item.id === existingSale.inventoryItemId)
        : undefined;
    const updatedStock =
      matchedInv && existingSale
        ? clampNumber(matchedInv.quantity + (existingSale.quantity - quantity), 0, 1000000)
        : null;

    if (matchedInv && updatedStock !== null) {
      setInventory((prev) =>
        prev.map((item) =>
          item.id === matchedInv.id
            ? { ...item, quantity: updatedStock, updatedAt: Timestamp.now() }
            : item
        )
      );
    }

    notify('success', `Bill ${existingSale?.receiptNo || ''} updated.`);
    void logActivity({
      category: 'sale',
      action: 'sale_edit',
      title: 'Battery Bill Edited',
      detail: `${updates.customerName} · ${updates.batteryName} (Qty ${quantity}) · Total ${totalAmount}${existingSale && existingSale.totalAmount !== totalAmount ? ` (was ${existingSale.totalAmount})` : ''}`,
      refNo: existingSale?.receiptNo || '',
    });

    const batch = writeBatch(db);
    batch.update(doc(db, `shops/${activeUser.uid}/sales`, cleanId), updates);
    if (matchedInv && updatedStock !== null) {
      batch.update(doc(db, `shops/${activeUser.uid}/inventory`, matchedInv.id), {
        quantity: updatedStock,
        updatedAt: serverTimestamp(),
      });
    }
    batch.commit().catch((error) => {
      captureFirestoreError(error, OperationType.UPDATE, path);
    });
  };

  const deleteBatterySale: ShopContextValue['deleteBatterySale'] = async (id) => {
    const activeUser = await resolveActiveUser();
    const cleanId = sanitizeId(id);
    const path = `shops/${activeUser.uid}/sales/${cleanId}`;
    const removedSale = sales.find((s) => s.id === cleanId);
    setSales((prev) => prev.filter((s) => s.id !== cleanId));
    notify('info', 'Battery sale bill deleted.');
    void logActivity({
      category: 'sale',
      action: 'sale_delete',
      title: 'Battery Bill Deleted',
      detail: removedSale
        ? `${removedSale.customerName} · ${removedSale.batteryName} · Amount ${removedSale.totalAmount} was deleted.`
        : 'A battery sale bill was deleted.',
      refNo: removedSale?.receiptNo || '',
    });
    deleteDoc(doc(db, `shops/${activeUser.uid}/sales`, cleanId)).catch((error) => {
      captureFirestoreError(error, OperationType.DELETE, path);
    });
  };

  // =========================================================================
  // Charging Station Mutations (Instant Optimistic)
  // =========================================================================

  const createChargingTicket: ShopContextValue['createChargingTicket'] = async (input) => {
    const activeUser = await resolveActiveUser();
    const id = generateDocId('chg');
    const receiptNo = generateReceiptNo('CHG');
    const path = `shops/${activeUser.uid}/charging/${id}`;

    const chgPaymentSplit: { paidCash?: number; paidBank?: number; paidScrap?: number } = {};
    if (input.paidCash !== undefined && Number.isFinite(Number(input.paidCash)) && Number(input.paidCash) > 0) {
      chgPaymentSplit.paidCash = clampNumber(Number(input.paidCash), 0, 100000000);
    }
    if (input.paidBank !== undefined && Number.isFinite(Number(input.paidBank)) && Number(input.paidBank) > 0) {
      chgPaymentSplit.paidBank = clampNumber(Number(input.paidBank), 0, 100000000);
    }
    if (input.paidScrap !== undefined && Number.isFinite(Number(input.paidScrap)) && Number(input.paidScrap) > 0) {
      chgPaymentSplit.paidScrap = clampNumber(Number(input.paidScrap), 0, 100000000);
    }

    const payload = {
      ownerId: activeUser.uid,
      receiptNo,
      dropDate: ensureValidDate(input.dropDate),
      customerName: sanitizeText(input.customerName, FIELD_LIMITS.customerName) || 'Customer',
      mobileNumber: sanitizeText(input.mobileNumber, FIELD_LIMITS.mobileNumber),
      batteryName: sanitizeText(input.batteryName, FIELD_LIMITS.batteryName) || 'Battery',
      voltage: sanitizeText(input.voltage || '12V', FIELD_LIMITS.chargingVoltage) || '12V',
      amount: clampNumber(Number(input.amount), 0, 1000000),
      paymentStatus: input.paymentStatus,
      status: 'charging' as const,
      deliveredDate: '',
      ...chgPaymentSplit,
      notes: sanitizeText(input.notes, FIELD_LIMITS.notes),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const createdRecord: ChargingTicket = {
      id,
      ...payload,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };

    setChargingTickets((prev) => [createdRecord, ...prev.filter((c) => c.id !== id)]);
    setActiveReceipt({ kind: 'charging', data: createdRecord }, shouldAutoPrintNewBill());
    notify('success', `Charging receipt ${receiptNo} generated.`);
    void logActivity({
      category: 'charging',
      action: 'charging_create',
      title: 'Charging Bill Created',
      detail: `${payload.customerName} · ${payload.batteryName} (${payload.voltage}) · Fee ${payload.amount} (${payload.paymentStatus})`,
      refNo: receiptNo,
    });

    setDoc(doc(db, `shops/${activeUser.uid}/charging`, id), payload).catch((error) => {
      captureFirestoreError(error, OperationType.CREATE, path);
    });

    return createdRecord;
  };

  const markChargingReady: ShopContextValue['markChargingReady'] = async (id) => {
    const activeUser = await resolveActiveUser();
    const cleanId = sanitizeId(id);
    const path = `shops/${activeUser.uid}/charging/${cleanId}`;
    const ticket = chargingTickets.find((t) => t.id === cleanId);
    setChargingTickets((prev) =>
      prev.map((t) =>
        t.id === cleanId ? { ...t, status: 'ready', updatedAt: Timestamp.now() } : t
      )
    );
    notify('success', 'Marked ready for pickup.');
    void logActivity({
      category: 'charging',
      action: 'charging_ready',
      title: 'Charging Marked Ready',
      detail: ticket
        ? `${ticket.customerName} · ${ticket.batteryName} marked Ready for Pickup.`
        : 'Charging ticket marked ready.',
      refNo: ticket?.receiptNo || '',
    });
    updateDoc(doc(db, `shops/${activeUser.uid}/charging`, cleanId), {
      status: 'ready',
      updatedAt: serverTimestamp(),
    }).catch((error) => {
      captureFirestoreError(error, OperationType.UPDATE, path);
    });
  };

  const deliverChargingTicket: ShopContextValue['deliverChargingTicket'] = async (id) => {
    const activeUser = await resolveActiveUser();
    const cleanId = sanitizeId(id);
    const path = `shops/${activeUser.uid}/charging/${cleanId}`;
    const today = getTodayDateString();
    const ticket = chargingTickets.find((t) => t.id === cleanId);
    setChargingTickets((prev) =>
      prev.map((t) =>
        t.id === cleanId
          ? {
              ...t,
              status: 'delivered',
              paymentStatus: 'paid',
              deliveredDate: today,
              updatedAt: Timestamp.now(),
            }
          : t
      )
    );
    notify('success', 'Battery handed over & marked Paid.');
    void logActivity({
      category: 'charging',
      action: 'charging_deliver',
      title: 'Charging Battery Handed Over',
      detail: ticket
        ? `${ticket.customerName} · ${ticket.batteryName} marked RECEIVED & Paid (${ticket.amount}).`
        : 'Charging battery marked received & paid.',
      refNo: ticket?.receiptNo || '',
    });
    const batch = writeBatch(db);
    batch.update(doc(db, `shops/${activeUser.uid}/charging`, cleanId), {
      status: 'delivered',
      paymentStatus: 'paid',
      deliveredDate: today,
      updatedAt: serverTimestamp(),
    });

    // If this charging ticket belongs to a combined bill whose payment was pending and all its charging items are now delivered, mark combined bill Paid too
    const parentCombined = combinedBills.find((b) =>
      b.items.some(
        (it) =>
          it.category === 'charging' &&
          (it.linkedDocId === cleanId ||
            (ticket && it.linkedReceiptNo && it.linkedReceiptNo === ticket.receiptNo))
      )
    );
    if (parentCombined && parentCombined.paymentStatus === 'pending') {
      const otherPending = parentCombined.items.some((it) => {
        if (it.category !== 'charging') return false;
        if (it.linkedDocId === cleanId) return false;
        const linked = chargingTickets.find(
          (t) =>
            (it.linkedDocId && t.id === it.linkedDocId) ||
            (it.linkedReceiptNo && t.receiptNo === it.linkedReceiptNo)
        );
        return linked ? linked.status !== 'delivered' : false;
      });
      if (!otherPending) {
        setCombinedBills((prev) =>
          prev.map((b) =>
            b.id === parentCombined.id
              ? { ...b, paymentStatus: 'paid', updatedAt: Timestamp.now() }
              : b
          )
        );
        batch.update(doc(db, `shops/${activeUser.uid}/combinedBills`, parentCombined.id), {
          paymentStatus: 'paid',
          updatedAt: serverTimestamp(),
        });
      }
    }

    batch.commit().catch((error) => {
      captureFirestoreError(error, OperationType.UPDATE, path);
    });
  };

  const updateChargingPayment: ShopContextValue['updateChargingPayment'] = async (
    id,
    paymentStatus,
    amount,
    notes
  ) => {
    const activeUser = await resolveActiveUser();
    const cleanId = sanitizeId(id);
    const path = `shops/${activeUser.uid}/charging/${cleanId}`;
    const safeAmount = clampNumber(Number(amount), 0, 1000000);
    const safeNotes = sanitizeText(notes, FIELD_LIMITS.notes);
    const ticket = chargingTickets.find((t) => t.id === cleanId);
    setChargingTickets((prev) =>
      prev.map((t) =>
        t.id === cleanId
          ? { ...t, paymentStatus, amount: safeAmount, notes: safeNotes, updatedAt: Timestamp.now() }
          : t
      )
    );
    notify('success', 'Charging receipt updated.');
    void logActivity({
      category: 'charging',
      action: 'charging_edit',
      title: 'Charging Bill Edited',
      detail: `${ticket?.customerName || 'Customer'} · Amount ${safeAmount} · Payment: ${paymentStatus}${ticket && ticket.amount !== safeAmount ? ` (was ${ticket.amount})` : ''}`,
      refNo: ticket?.receiptNo || '',
    });
    updateDoc(doc(db, `shops/${activeUser.uid}/charging`, cleanId), {
      paymentStatus,
      amount: safeAmount,
      notes: safeNotes,
      updatedAt: serverTimestamp(),
    }).catch((error) => {
      captureFirestoreError(error, OperationType.UPDATE, path);
    });
  };

  const deleteChargingTicket: ShopContextValue['deleteChargingTicket'] = async (id) => {
    const activeUser = await resolveActiveUser();
    const cleanId = sanitizeId(id);
    const path = `shops/${activeUser.uid}/charging/${cleanId}`;
    const removed = chargingTickets.find((t) => t.id === cleanId);
    setChargingTickets((prev) => prev.filter((t) => t.id !== cleanId));
    notify('info', 'Charging receipt deleted.');
    void logActivity({
      category: 'charging',
      action: 'charging_delete',
      title: 'Charging Bill Deleted',
      detail: removed
        ? `${removed.customerName} · ${removed.batteryName} · Amount ${removed.amount} was deleted.`
        : 'A charging receipt was deleted.',
      refNo: removed?.receiptNo || '',
    });
    deleteDoc(doc(db, `shops/${activeUser.uid}/charging`, cleanId)).catch((error) => {
      captureFirestoreError(error, OperationType.DELETE, path);
    });
  };

  // =========================================================================
  // Returns Mutations (Instant Optimistic + Atomic Restock)
  // =========================================================================

  const createBatteryReturn: ShopContextValue['createBatteryReturn'] = async (input) => {
    const activeUser = await resolveActiveUser();
    const id = generateDocId('ret');
    const receiptNo = generateReceiptNo('RET');
    const path = `shops/${activeUser.uid}/returns/${id}`;

    const quantity = clampNumber(Math.round(Number(input.quantity)), 1, 10000);
    const invId = sanitizeId(input.inventoryItemId || '');

    const payload = {
      ownerId: activeUser.uid,
      receiptNo,
      originalReceiptNo: sanitizeText(input.originalReceiptNo, FIELD_LIMITS.receiptNo),
      returnDate: ensureValidDate(input.returnDate),
      customerName: sanitizeText(input.customerName, FIELD_LIMITS.customerName) || 'Customer',
      mobileNumber: sanitizeText(input.mobileNumber, FIELD_LIMITS.mobileNumber),
      batteryName: sanitizeText(input.batteryName, FIELD_LIMITS.batteryName) || 'Battery',
      capacityAh: sanitizeText(input.capacityAh, FIELD_LIMITS.capacityAh),
      quantity,
      returnType: input.returnType,
      refundAmount: clampNumber(Number(input.refundAmount), 0, 100000000),
      restocked: Boolean(input.restocked && invId),
      inventoryItemId: invId,
      reason: sanitizeText(input.reason, FIELD_LIMITS.reason),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const createdRecord: BatteryReturn = {
      id,
      ...payload,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };

    setReturns((prev) => [createdRecord, ...prev.filter((r) => r.id !== id)]);

    const matchedInv =
      payload.restocked && invId ? inventory.find((item) => item.id === invId) : undefined;
    const newQty = matchedInv ? clampNumber(matchedInv.quantity + quantity, 0, 1000000) : null;
    if (matchedInv && newQty !== null) {
      setInventory((prev) =>
        prev.map((item) =>
          item.id === invId ? { ...item, quantity: newQty, updatedAt: Timestamp.now() } : item
        )
      );
    }

    setActiveReceipt({ kind: 'return', data: createdRecord }, shouldAutoPrintNewBill());
    notify('success', `Return record ${receiptNo} saved.`);
    void logActivity({
      category: 'return',
      action: 'return_create',
      title: 'Battery Return Recorded',
      detail: `${payload.customerName} · ${payload.batteryName} (${payload.returnType}) · Refund ${payload.refundAmount}`,
      refNo: receiptNo,
    });

    const batch = writeBatch(db);
    batch.set(doc(db, `shops/${activeUser.uid}/returns`, id), payload);
    if (matchedInv && newQty !== null) {
      batch.update(doc(db, `shops/${activeUser.uid}/inventory`, invId), {
        quantity: newQty,
        updatedAt: serverTimestamp(),
      });
    }
    batch.commit().catch((error) => {
      captureFirestoreError(error, OperationType.CREATE, path);
    });

    return createdRecord;
  };

  const updateBatteryReturnReason: ShopContextValue['updateBatteryReturnReason'] = async (
    id,
    reason
  ) => {
    const activeUser = await resolveActiveUser();
    const cleanId = sanitizeId(id);
    const path = `shops/${activeUser.uid}/returns/${cleanId}`;
    const safeReason = sanitizeText(reason, FIELD_LIMITS.reason);
    const existingRet = returns.find((r) => r.id === cleanId);
    setReturns((prev) =>
      prev.map((r) =>
        r.id === cleanId ? { ...r, reason: safeReason, updatedAt: Timestamp.now() } : r
      )
    );
    notify('success', 'Return record updated.');
    void logActivity({
      category: 'return',
      action: 'return_edit',
      title: 'Return Bill Edited',
      detail: `${existingRet?.customerName || 'Customer'} · Updated reason: ${safeReason || 'Cleared'}`,
      refNo: existingRet?.receiptNo || '',
    });
    updateDoc(doc(db, `shops/${activeUser.uid}/returns`, cleanId), {
      reason: safeReason,
      updatedAt: serverTimestamp(),
    }).catch((error) => {
      captureFirestoreError(error, OperationType.UPDATE, path);
    });
  };

  const deleteBatteryReturn: ShopContextValue['deleteBatteryReturn'] = async (id) => {
    const activeUser = await resolveActiveUser();
    const cleanId = sanitizeId(id);
    const path = `shops/${activeUser.uid}/returns/${cleanId}`;
    const removed = returns.find((r) => r.id === cleanId);
    setReturns((prev) => prev.filter((r) => r.id !== cleanId));
    notify('info', 'Return record deleted.');
    void logActivity({
      category: 'return',
      action: 'return_delete',
      title: 'Return Bill Deleted',
      detail: removed
        ? `${removed.customerName} · ${removed.batteryName} · Refund ${removed.refundAmount} was deleted.`
        : 'A return record was deleted.',
      refNo: removed?.receiptNo || '',
    });
    deleteDoc(doc(db, `shops/${activeUser.uid}/returns`, cleanId)).catch((error) => {
      captureFirestoreError(error, OperationType.DELETE, path);
    });
  };

  // =========================================================================
  // Tehzab (Battery Acid) Selling Mutations (Instant Optimistic)
  // =========================================================================

  const createTehzabSale: ShopContextValue['createTehzabSale'] = async (input) => {
    const activeUser = await resolveActiveUser();
    const id = generateDocId('tzb');
    const receiptNo = generateReceiptNo('TZB');
    const path = `shops/${activeUser.uid}/tehzabSales/${id}`;

    const quantity = clampNumber(Math.round(Number(input.quantity)), 1, 10000);
    const litersNumeric = clampNumber(Number(input.litersNumeric), 0.1, 100000);
    const unitPrice = clampNumber(Number(input.unitPrice), 0, 1000000);
    const totalAmount = clampNumber(Number(input.totalAmount), 0, 100000000);

    const tzbPaymentSplit: { paidCash?: number; paidBank?: number; paidScrap?: number } = {};
    if (input.paidCash !== undefined && Number.isFinite(Number(input.paidCash)) && Number(input.paidCash) > 0) {
      tzbPaymentSplit.paidCash = clampNumber(Number(input.paidCash), 0, 100000000);
    }
    if (input.paidBank !== undefined && Number.isFinite(Number(input.paidBank)) && Number(input.paidBank) > 0) {
      tzbPaymentSplit.paidBank = clampNumber(Number(input.paidBank), 0, 100000000);
    }
    if (input.paidScrap !== undefined && Number.isFinite(Number(input.paidScrap)) && Number(input.paidScrap) > 0) {
      tzbPaymentSplit.paidScrap = clampNumber(Number(input.paidScrap), 0, 100000000);
    }

    const payload = {
      ownerId: activeUser.uid,
      receiptNo,
      saleDate: ensureValidDate(input.saleDate),
      customerName:
        sanitizeText(input.customerName || 'Walk-in Customer', FIELD_LIMITS.customerName) ||
        'Walk-in Customer',
      mobileNumber: sanitizeText(input.mobileNumber, FIELD_LIMITS.mobileNumber),
      productType: input.productType,
      litersLabel: sanitizeText(input.litersLabel, FIELD_LIMITS.litersLabel) || `${litersNumeric}L`,
      litersNumeric,
      quantity,
      unitPrice,
      totalAmount,
      ...tzbPaymentSplit,
      notes: sanitizeText(input.notes, FIELD_LIMITS.notes),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const createdRecord: TehzabSale = {
      id,
      ...payload,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };

    // Instant local save — explicitly NO receipt modal / NO printing (Terminal-style fast entry)
    setTehzabSales((prev) => [createdRecord, ...prev.filter((t) => t.id !== id)]);
    notify(
      'success',
      `Tehzab sale saved: ${payload.customerName} (${payload.litersLabel} · ${shopProfile?.currency || 'Rs.'} ${totalAmount.toLocaleString()})`
    );
    void logActivity({
      category: 'tehzab',
      action: 'tehzab_create',
      title: 'Tehzab Sold',
      detail: `${payload.customerName} · ${payload.litersLabel} · Amount ${totalAmount}`,
      refNo: receiptNo,
    });

    setDoc(doc(db, `shops/${activeUser.uid}/tehzabSales`, id), payload).catch((error) => {
      captureFirestoreError(error, OperationType.CREATE, path);
    });

    return createdRecord;
  };

  const updateTehzabSale: ShopContextValue['updateTehzabSale'] = async (id, input) => {
    const activeUser = await resolveActiveUser();
    const cleanId = sanitizeId(id);
    const path = `shops/${activeUser.uid}/tehzabSales/${cleanId}`;
    const existingTzb = tehzabSales.find((t) => t.id === cleanId);
    const cleanName = sanitizeText(input.customerName, FIELD_LIMITS.customerName);
    if (!cleanName) {
      throw new Error('Please enter a name.');
    }
    const litersNumeric = clampNumber(Number(input.litersNumeric), 0.1, 100000);
    const litersLabel = sanitizeText(input.litersLabel, FIELD_LIMITS.litersLabel) || `${litersNumeric}L`;
    const unitPrice = clampNumber(Number(input.unitPrice), 0, 1000000);
    const totalAmount = clampNumber(Number(input.totalAmount), 0, 100000000);
    const safeNotes =
      input.notes !== undefined
        ? sanitizeText(input.notes, FIELD_LIMITS.notes)
        : existingTzb?.notes ?? '';

    const updates = {
      customerName: cleanName,
      litersLabel,
      litersNumeric,
      unitPrice,
      totalAmount,
      notes: safeNotes,
      updatedAt: serverTimestamp(),
    };

    setTehzabSales((prev) =>
      prev.map((t) =>
        t.id === cleanId
          ? {
              ...t,
              customerName: cleanName,
              litersLabel,
              litersNumeric,
              unitPrice,
              totalAmount,
              notes: safeNotes,
              updatedAt: Timestamp.now(),
            }
          : t
      )
    );
    notify('success', `Tehzab sale updated: ${cleanName} (${litersLabel}).`);
    void logActivity({
      category: 'tehzab',
      action: 'tehzab_edit',
      title: 'Tehzab Sale Edited',
      detail: `${cleanName} · ${litersLabel} · Amount ${totalAmount}`,
      refNo: existingTzb?.receiptNo || '',
    });
    updateDoc(doc(db, `shops/${activeUser.uid}/tehzabSales`, cleanId), updates).catch((error) => {
      captureFirestoreError(error, OperationType.UPDATE, path);
    });
  };

  const updateTehzabSaleNotes: ShopContextValue['updateTehzabSaleNotes'] = async (
    id,
    notes
  ) => {
    const activeUser = await resolveActiveUser();
    const cleanId = sanitizeId(id);
    const path = `shops/${activeUser.uid}/tehzabSales/${cleanId}`;
    const safeNotes = sanitizeText(notes, FIELD_LIMITS.notes);
    const existingTzb = tehzabSales.find((t) => t.id === cleanId);
    setTehzabSales((prev) =>
      prev.map((t) =>
        t.id === cleanId ? { ...t, notes: safeNotes, updatedAt: Timestamp.now() } : t
      )
    );
    notify('success', 'Tehzab bill updated.');
    void logActivity({
      category: 'tehzab',
      action: 'tehzab_edit',
      title: 'Tehzab Bill Edited',
      detail: `${existingTzb?.customerName || 'Customer'} · Updated notes: ${safeNotes || 'Cleared'}`,
      refNo: existingTzb?.receiptNo || '',
    });
    updateDoc(doc(db, `shops/${activeUser.uid}/tehzabSales`, cleanId), {
      notes: safeNotes,
      updatedAt: serverTimestamp(),
    }).catch((error) => {
      captureFirestoreError(error, OperationType.UPDATE, path);
    });
  };

  const deleteTehzabSale: ShopContextValue['deleteTehzabSale'] = async (id) => {
    const activeUser = await resolveActiveUser();
    const cleanId = sanitizeId(id);
    const path = `shops/${activeUser.uid}/tehzabSales/${cleanId}`;
    const removed = tehzabSales.find((t) => t.id === cleanId);
    setTehzabSales((prev) => prev.filter((t) => t.id !== cleanId));
    notify('info', 'Tehzab bill deleted.');
    void logActivity({
      category: 'tehzab',
      action: 'tehzab_delete',
      title: 'Tehzab Bill Deleted',
      detail: removed
        ? `${removed.customerName} · ${removed.litersLabel} · Amount ${removed.totalAmount} was deleted.`
        : 'A tehzab bill was deleted.',
      refNo: removed?.receiptNo || '',
    });
    deleteDoc(doc(db, `shops/${activeUser.uid}/tehzabSales`, cleanId)).catch((error) => {
      captureFirestoreError(error, OperationType.DELETE, path);
    });
  };

  // =========================================================================
  // Terminal Sales Mutations (Fast Name + Price Entry — NEVER Triggers Print)
  // =========================================================================

  const createTerminalSale: ShopContextValue['createTerminalSale'] = async (input) => {
    const activeUser = await resolveActiveUser();
    const id = generateDocId('trm');
    const path = `shops/${activeUser.uid}/terminalSales/${id}`;

    const cleanName = sanitizeText(input.terminalName, FIELD_LIMITS.terminalName);
    if (!cleanName) {
      throw new Error('Please enter the terminal name.');
    }
    const price = clampNumber(Number(input.price), 0, 10000000);
    const saleDate = ensureValidDate(input.saleDate || getTodayDateString());

    const payload = {
      ownerId: activeUser.uid,
      saleDate,
      terminalName: cleanName,
      price,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const createdRecord: TerminalSale = {
      id,
      ...payload,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };

    // Instant local save — explicitly NO receipt modal / NO printing!
    setTerminalSales((prev) => [createdRecord, ...prev.filter((t) => t.id !== id)]);
    notify('success', `Terminal sale saved: ${cleanName} (${shopProfile?.currency || 'Rs.'} ${price.toLocaleString()})`);
    void logActivity({
      category: 'terminal',
      action: 'terminal_create',
      title: 'Terminal Sold',
      detail: `${cleanName} · Amount ${price}`,
    });

    setDoc(doc(db, `shops/${activeUser.uid}/terminalSales`, id), payload).catch((error) => {
      captureFirestoreError(error, OperationType.CREATE, path);
    });

    return createdRecord;
  };

  const updateTerminalSale: ShopContextValue['updateTerminalSale'] = async (id, input) => {
    const activeUser = await resolveActiveUser();
    const cleanId = sanitizeId(id);
    const path = `shops/${activeUser.uid}/terminalSales/${cleanId}`;

    const cleanName = sanitizeText(input.terminalName, FIELD_LIMITS.terminalName) || 'Terminal';
    const price = clampNumber(Number(input.price), 0, 10000000);
    const existing = terminalSales.find((t) => t.id === cleanId);
    const saleDate = ensureValidDate(input.saleDate || existing?.saleDate || getTodayDateString());

    const updates = {
      terminalName: cleanName,
      price,
      saleDate,
      updatedAt: serverTimestamp(),
    };

    setTerminalSales((prev) =>
      prev.map((t) =>
        t.id === cleanId ? { ...t, ...updates, updatedAt: Timestamp.now() } : t
      )
    );
    notify('success', `Updated terminal entry: ${cleanName}.`);
    void logActivity({
      category: 'terminal',
      action: 'terminal_edit',
      title: 'Terminal Sale Edited',
      detail: `${cleanName} · Updated price to ${price}`,
    });

    updateDoc(doc(db, `shops/${activeUser.uid}/terminalSales`, cleanId), updates).catch((error) => {
      captureFirestoreError(error, OperationType.UPDATE, path);
    });
  };

  const deleteTerminalSale: ShopContextValue['deleteTerminalSale'] = async (id) => {
    const activeUser = await resolveActiveUser();
    const cleanId = sanitizeId(id);
    const path = `shops/${activeUser.uid}/terminalSales/${cleanId}`;
    const removed = terminalSales.find((t) => t.id === cleanId);
    setTerminalSales((prev) => prev.filter((t) => t.id !== cleanId));
    notify('info', 'Terminal sale removed.');
    void logActivity({
      category: 'terminal',
      action: 'terminal_delete',
      title: 'Terminal Sale Deleted',
      detail: removed
        ? `${removed.terminalName} · Price ${removed.price} was deleted.`
        : 'A terminal sale entry was deleted.',
    });
    deleteDoc(doc(db, `shops/${activeUser.uid}/terminalSales`, cleanId)).catch((error) => {
      captureFirestoreError(error, OperationType.DELETE, path);
    });
  };

  // =========================================================================
  // Daily Shop Expenses / Rozana Kharcha (Save-Only — NEVER Triggers Print)
  // =========================================================================

  const createExpense: ShopContextValue['createExpense'] = async (input) => {
    const activeUser = await resolveActiveUser();
    const id = generateDocId('exp');
    const path = `shops/${activeUser.uid}/expenses/${id}`;

    const cleanName = sanitizeText(input.expenseName, FIELD_LIMITS.expenseName);
    if (!cleanName) {
      throw new Error('Please enter the expense name / what was bought.');
    }
    const amount = clampNumber(Number(input.amount), 0, 10000000);
    const expenseDate = ensureValidDate(input.expenseDate || getTodayDateString());
    const notes = sanitizeText(input.notes || '', FIELD_LIMITS.notes);

    const payload = {
      ownerId: activeUser.uid,
      expenseDate,
      expenseName: cleanName,
      amount,
      notes,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const createdRecord: ShopExpense = {
      id,
      ...payload,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };

    // Instant local save — explicitly NO receipt modal / NO printing!
    setExpenses((prev) => [createdRecord, ...prev.filter((e) => e.id !== id)]);
    notify(
      'success',
      `Kharcha saved: ${cleanName} (${shopProfile?.currency || 'Rs.'} ${amount.toLocaleString()})`
    );
    void logActivity({
      category: 'expense',
      action: 'expense_create',
      title: 'Shop Expense Recorded',
      detail: `${cleanName} · Amount ${amount} (${expenseDate})`,
    });

    setDoc(doc(db, `shops/${activeUser.uid}/expenses`, id), payload).catch((error) => {
      captureFirestoreError(error, OperationType.CREATE, path);
    });

    return createdRecord;
  };

  const createExpensesBatch: ShopContextValue['createExpensesBatch'] = async (input) => {
    const activeUser = await resolveActiveUser();
    const uid = activeUser.uid;
    const expenseDate = ensureValidDate(input.expenseDate || getTodayDateString());

    const cleanedItems = input.items
      .map((item) => ({
        expenseName: sanitizeText(item.expenseName || '', FIELD_LIMITS.expenseName),
        amount: clampNumber(Number(item.amount), 0, 10000000),
        notes: sanitizeText(item.notes || '', FIELD_LIMITS.notes),
      }))
      .filter((item) => item.expenseName.length > 0 && item.amount > 0);

    if (cleanedItems.length === 0) {
      throw new Error('Please add at least one expense with name and valid price.');
    }

    const batch = writeBatch(db);
    const createdRecords: ShopExpense[] = [];
    const nowTs = Timestamp.now();

    for (let i = 0; i < cleanedItems.length; i++) {
      const item = cleanedItems[i];
      const id = generateDocId(`exp${i}`);
      const payload = {
        ownerId: uid,
        expenseDate,
        expenseName: item.expenseName,
        amount: item.amount,
        notes: item.notes,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      batch.set(doc(db, `shops/${uid}/expenses`, id), payload);
      createdRecords.push({
        id,
        ownerId: uid,
        expenseDate,
        expenseName: item.expenseName,
        amount: item.amount,
        notes: item.notes,
        createdAt: nowTs,
        updatedAt: nowTs,
      });
    }

    const batchTotal = createdRecords.reduce((sum, r) => sum + r.amount, 0);
    const newIds = new Set(createdRecords.map((r) => r.id));

    // Optimistic state update — save-only, zero print dialog
    setExpenses((prev) => [...createdRecords.reverse(), ...prev.filter((e) => !newIds.has(e.id))]);
    notify(
      'success',
      createdRecords.length === 1
        ? `Kharcha saved: ${createdRecords[0].expenseName} (${shopProfile?.currency || 'Rs.'} ${batchTotal.toLocaleString()})`
        : `${createdRecords.length} expenses saved (${shopProfile?.currency || 'Rs.'} ${batchTotal.toLocaleString()})`
    );
    void logActivity({
      category: 'expense',
      action: 'expense_create',
      title:
        createdRecords.length === 1
          ? 'Shop Expense Recorded'
          : `${createdRecords.length} Shop Expenses Recorded`,
      detail: `${createdRecords.map((r) => r.expenseName).slice(0, 3).join(', ')} · Total ${batchTotal} (${expenseDate})`,
    });

    batch.commit().catch((error) => {
      captureFirestoreError(error, OperationType.WRITE, `shops/${uid}/expenses`);
    });

    return createdRecords;
  };

  const updateExpense: ShopContextValue['updateExpense'] = async (id, input) => {
    const activeUser = await resolveActiveUser();
    const cleanId = sanitizeId(id);
    const path = `shops/${activeUser.uid}/expenses/${cleanId}`;

    const cleanName = sanitizeText(input.expenseName, FIELD_LIMITS.expenseName) || 'Shop Expense';
    const amount = clampNumber(Number(input.amount), 0, 10000000);
    const existing = expenses.find((e) => e.id === cleanId);
    const expenseDate = ensureValidDate(input.expenseDate || existing?.expenseDate || getTodayDateString());
    const notes = sanitizeText(
      input.notes !== undefined ? input.notes : existing?.notes || '',
      FIELD_LIMITS.notes
    );

    const updates = {
      expenseDate,
      expenseName: cleanName,
      amount,
      notes,
      updatedAt: serverTimestamp(),
    };

    setExpenses((prev) =>
      prev.map((e) =>
        e.id === cleanId ? { ...e, ...updates, updatedAt: Timestamp.now() } : e
      )
    );
    notify('success', `Updated kharcha: ${cleanName}.`);
    void logActivity({
      category: 'expense',
      action: 'expense_edit',
      title: 'Shop Expense Edited',
      detail: `${cleanName} · Updated amount to ${amount} (${expenseDate})`,
    });

    updateDoc(doc(db, `shops/${activeUser.uid}/expenses`, cleanId), updates).catch((error) => {
      captureFirestoreError(error, OperationType.UPDATE, path);
    });
  };

  const deleteExpense: ShopContextValue['deleteExpense'] = async (id) => {
    const activeUser = await resolveActiveUser();
    const cleanId = sanitizeId(id);
    const path = `shops/${activeUser.uid}/expenses/${cleanId}`;
    const removed = expenses.find((e) => e.id === cleanId);
    setExpenses((prev) => prev.filter((e) => e.id !== cleanId));
    notify('info', 'Expense entry removed.');
    void logActivity({
      category: 'expense',
      action: 'expense_delete',
      title: 'Shop Expense Deleted',
      detail: removed
        ? `${removed.expenseName} · Amount ${removed.amount} (${removed.expenseDate}) was deleted.`
        : 'An expense entry was deleted.',
    });
    deleteDoc(doc(db, `shops/${activeUser.uid}/expenses`, cleanId)).catch((error) => {
      captureFirestoreError(error, OperationType.DELETE, path);
    });
  };

  // =========================================================================
  // Warranty Out -> Atomic Claim Creation + Red Stamp Terminal Lock
  // =========================================================================

  const markBatteryWarrantyOut: ShopContextValue['markBatteryWarrantyOut'] = async (input) => {
    const activeUser = await resolveActiveUser();
    const cleanSaleId = sanitizeId(input.saleId);
    const sale = sales.find((s) => s.id === cleanSaleId);
    if (!sale) {
      throw new Error('Battery sale record not found.');
    }
    if (sale.warrantyStatus === 'claimed' || sale.warrantyStatus === 'voided') {
      throw new Error('This battery bill is already marked WARRANTY OUT.');
    }

    const cleanFault = sanitizeText(input.diagnosticFault || '', FIELD_LIMITS.diagnosticFault);
    if (!cleanFault) {
      throw new Error('Please enter the battery fault / reason before marking Warranty Out.');
    }

    const claimAction: WarrantyClaimAction =
      input.claimAction === 'replaced_removed' ||
      input.claimAction === 'voided_removed' ||
      input.claimAction === 'company_claim'
        ? input.claimAction
        : 'company_claim';

    const cleanOldSerial = sanitizeText(input.oldBatterySerial || '', FIELD_LIMITS.warrantyCardNo);
    const cleanRepSerial = sanitizeText(input.replacementSerial || '', FIELD_LIMITS.warrantyCardNo);
    const cleanCardNo = sanitizeText(
      input.warrantyCardNo || sale.warrantyCardNo || '',
      FIELD_LIMITS.warrantyCardNo
    );
    const cleanNotes = sanitizeText(input.notes || '', FIELD_LIMITS.notes);
    const claimDate = getTodayDateString();
    const claimId = generateDocId('wrn');
    const claimReceiptNo = generateReceiptNo('WRN');

    const combinedReason = sanitizeText(
      cleanNotes ? `${cleanFault} — ${cleanNotes}` : cleanFault,
      FIELD_LIMITS.reason
    );

    const nextWarrantyStatus: 'claimed' | 'voided' =
      claimAction === 'voided_removed' ? 'voided' : 'claimed';

    const claimPayload = {
      ownerId: activeUser.uid,
      receiptNo: claimReceiptNo,
      saleId: sale.id,
      originalReceiptNo: sanitizeText(sale.receiptNo, FIELD_LIMITS.receiptNo) || 'BILL',
      claimDate,
      originalSaleDate: ensureValidDate(sale.saleDate),
      customerName: sanitizeText(sale.customerName, FIELD_LIMITS.customerName) || 'Customer',
      mobileNumber: sanitizeText(sale.mobileNumber || '', FIELD_LIMITS.mobileNumber),
      batteryName: sanitizeText(sale.batteryName, FIELD_LIMITS.batteryName) || 'Battery',
      capacityAh: sanitizeText(sale.capacityAh || '', FIELD_LIMITS.capacityAh),
      warrantyPeriod: sanitizeText(sale.warranty || 'Warranty', FIELD_LIMITS.warranty),
      warrantyCardNo: cleanCardNo,
      oldBatterySerial: cleanOldSerial,
      replacementSerial: cleanRepSerial,
      claimAction,
      diagnosticFault: cleanFault,
      notes: cleanNotes,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const saleUpdates = {
      warrantyStatus: nextWarrantyStatus,
      warrantyClaimedDate: claimDate,
      warrantyClaimReason: combinedReason,
      warrantyReplacementSerial: cleanRepSerial,
      warrantyClaimId: claimId,
      warrantyCardNo: cleanCardNo,
      updatedAt: serverTimestamp(),
    };

    const optimisticClaim: WarrantyClaim = {
      id: claimId,
      ...claimPayload,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };

    const previousSaleSnapshot = sale;

    // 1. Instant local update so Red "WARRANTY OUT" stamp and Claim record appear immediately
    setWarrantyClaims((prev) => [optimisticClaim, ...prev.filter((c) => c.id !== claimId)]);
    setSales((prev) =>
      prev.map((s) =>
        s.id === sale.id
          ? {
              ...s,
              ...saleUpdates,
              updatedAt: Timestamp.now(),
            }
          : s
      )
    );

    const claimPath = `shops/${activeUser.uid}/warrantyClaims/${claimId}`;
    const salePath = `shops/${activeUser.uid}/sales/${sale.id}`;

    // 2. Verified 2-step Firestore write (Step 1 creates immutable Claim doc -> Step 2 locks Sale doc)
    try {
      await setDoc(doc(db, `shops/${activeUser.uid}/warrantyClaims`, claimId), claimPayload);
    } catch (error) {
      // Rollback optimistic state cleanly if claim write is rejected
      setWarrantyClaims((prev) => prev.filter((c) => c.id !== claimId));
      setSales((prev) => prev.map((s) => (s.id === sale.id ? previousSaleSnapshot : s)));
      captureFirestoreError(error, OperationType.CREATE, claimPath);
      throw error;
    }

    try {
      await updateDoc(doc(db, `shops/${activeUser.uid}/sales`, sale.id), saleUpdates);
    } catch (error) {
      // Claim record already exists; revert only the sale lock UI state & report clearly
      setSales((prev) => prev.map((s) => (s.id === sale.id ? previousSaleSnapshot : s)));
      captureFirestoreError(error, OperationType.UPDATE, salePath);
      throw error;
    }

    notify('success', `Bill ${sale.receiptNo} stamped WARRANTY OUT · Added to Claims (${claimReceiptNo}).`);
    void logActivity({
      category: 'warranty',
      action: 'warranty_out',
      title: 'Warranty Out & Claim Created',
      detail: `${sale.customerName} · ${sale.batteryName} (${sale.capacityAh} Ah) · Reason: ${cleanFault} · Claim ${claimReceiptNo}`,
      refNo: sale.receiptNo,
    });

    return optimisticClaim;
  };

  // =========================================================================
  // Shop Barcode Catalog CRUD + Pending Wireless Scan Queue
  // =========================================================================

  const enqueueBarcodeScan = useCallback((item: ShopBarcodeItem) => {
    pendingScannedRef.current = [...pendingScannedRef.current, item];
    setPendingScannedBarcodes(pendingScannedRef.current);
  }, []);

  const consumePendingBarcodeScans = useCallback((): ShopBarcodeItem[] => {
    const items = pendingScannedRef.current;
    if (items.length === 0) return [];
    pendingScannedRef.current = [];
    setPendingScannedBarcodes([]);
    return items;
  }, []);

  const findBarcodeByCode = useCallback(
    (rawScan: string): ShopBarcodeItem | null => {
      const cleaned = sanitizeBarcodeCode(rawScan);
      if (!cleaned || cleaned.length < 2) return null;
      return barcodeItems.find((b) => b.code.toUpperCase() === cleaned) || null;
    },
    [barcodeItems]
  );

  const createBarcodeItem: ShopContextValue['createBarcodeItem'] = async (input) => {
    const activeUser = await resolveActiveUser();
    const cleanCode = sanitizeBarcodeCode(input.code);
    if (cleanCode.length < 2) {
      notify('error', 'Barcode code must be at least 2 letters/numbers (e.g. BC-CHG-200).');
      throw new Error('Invalid barcode code');
    }
    const dup = barcodeItems.find((b) => b.code.toUpperCase() === cleanCode);
    if (dup) {
      notify('error', `Barcode "${cleanCode}" already exists for ${dup.label}.`);
      throw new Error('Duplicate barcode code');
    }

    const id = generateDocId('bc');
    const path = `shops/${activeUser.uid}/barcodeItems/${id}`;
    const safeProductType: TehzabProductType =
      input.tehzabProductType === 'distilled_water' || input.tehzabProductType === 'electrolyte'
        ? input.tehzabProductType
        : 'tehzab';

    const payload = {
      ownerId: activeUser.uid,
      code: cleanCode,
      category: input.category,
      label: sanitizeText(input.label, FIELD_LIMITS.barcodeLabel) || 'Shop Item',
      price: clampNumber(Number(input.price), 0, 10000000),
      spec: sanitizeText(input.spec || '', FIELD_LIMITS.barcodeSpec),
      litersNumeric: clampNumber(Number(input.litersNumeric) || 0, 0, 100000),
      tehzabProductType: safeProductType,
      warranty: sanitizeText(input.warranty || '', FIELD_LIMITS.warranty),
      inventoryItemId: sanitizeId(input.inventoryItemId || ''),
      unitCost: clampNumber(Number(input.unitCost) || 0, 0, 10000000),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const optimistic: ShopBarcodeItem = {
      id,
      ...payload,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };
    setBarcodeItems((prev) => [optimistic, ...prev.filter((b) => b.id !== id)]);
    notify('success', `Barcode ${cleanCode} created for ${payload.label}.`);
    void logActivity({
      category: 'barcode',
      action: 'barcode_create',
      title: 'Shop Barcode Generated',
      detail: `${payload.label} (${payload.category}) · Price: ${payload.price}`,
      refNo: cleanCode,
    });

    setDoc(doc(db, `shops/${activeUser.uid}/barcodeItems`, id), payload).catch((error) => {
      captureFirestoreError(error, OperationType.CREATE, path);
    });
    return optimistic;
  };

  const updateBarcodeItem: ShopContextValue['updateBarcodeItem'] = async (id, input) => {
    const activeUser = await resolveActiveUser();
    const cleanId = sanitizeId(id);
    const cleanCode = sanitizeBarcodeCode(input.code);
    if (cleanCode.length < 2) {
      notify('error', 'Barcode code must be at least 2 characters.');
      throw new Error('Invalid barcode code');
    }
    const dup = barcodeItems.find((b) => b.id !== cleanId && b.code.toUpperCase() === cleanCode);
    if (dup) {
      notify('error', `Barcode "${cleanCode}" is already used by ${dup.label}.`);
      throw new Error('Duplicate barcode code');
    }

    const path = `shops/${activeUser.uid}/barcodeItems/${cleanId}`;
    const safeProductType: TehzabProductType =
      input.tehzabProductType === 'distilled_water' || input.tehzabProductType === 'electrolyte'
        ? input.tehzabProductType
        : 'tehzab';

    const updates = {
      code: cleanCode,
      category: input.category,
      label: sanitizeText(input.label, FIELD_LIMITS.barcodeLabel) || 'Shop Item',
      price: clampNumber(Number(input.price), 0, 10000000),
      spec: sanitizeText(input.spec || '', FIELD_LIMITS.barcodeSpec),
      litersNumeric: clampNumber(Number(input.litersNumeric) || 0, 0, 100000),
      tehzabProductType: safeProductType,
      warranty: sanitizeText(input.warranty || '', FIELD_LIMITS.warranty),
      inventoryItemId: sanitizeId(input.inventoryItemId || ''),
      unitCost: clampNumber(Number(input.unitCost) || 0, 0, 10000000),
      updatedAt: serverTimestamp(),
    };

    setBarcodeItems((prev) =>
      prev.map((b) => (b.id === cleanId ? { ...b, ...updates, updatedAt: Timestamp.now() } : b))
    );
    notify('success', `Updated barcode ${cleanCode}.`);
    void logActivity({
      category: 'barcode',
      action: 'barcode_edit',
      title: 'Shop Barcode Updated',
      detail: `${updates.label} (${updates.category}) · Price: ${updates.price}`,
      refNo: cleanCode,
    });

    updateDoc(doc(db, `shops/${activeUser.uid}/barcodeItems`, cleanId), updates).catch((error) => {
      captureFirestoreError(error, OperationType.UPDATE, path);
    });
  };

  const deleteBarcodeItem: ShopContextValue['deleteBarcodeItem'] = async (id) => {
    const activeUser = await resolveActiveUser();
    const cleanId = sanitizeId(id);
    const removed = barcodeItems.find((b) => b.id === cleanId);
    const path = `shops/${activeUser.uid}/barcodeItems/${cleanId}`;
    setBarcodeItems((prev) => prev.filter((b) => b.id !== cleanId));
    notify('info', 'Barcode deleted.');
    void logActivity({
      category: 'barcode',
      action: 'barcode_delete',
      title: 'Shop Barcode Deleted',
      detail: `${removed?.label || 'Barcode item'} removed from shop catalog.`,
      refNo: removed?.code || cleanId,
    });
    deleteDoc(doc(db, `shops/${activeUser.uid}/barcodeItems`, cleanId)).catch((error) => {
      captureFirestoreError(error, OperationType.DELETE, path);
    });
  };

  // =========================================================================
  // Unified Multi-Item Barcode POS Billing (Atomic Write -> 1 Bill + All Pages)
  // =========================================================================

  const createCombinedBill: ShopContextValue['createCombinedBill'] = async (input) => {
    const activeUser = await resolveActiveUser();
    const uid = activeUser.uid;
    if (!input.items || input.items.length === 0) {
      notify('error', 'Scan or add at least one item before saving the bill.');
      throw new Error('No items in bill');
    }

    const billId = generateDocId('pos');
    const receiptNo = generateReceiptNo('POS');
    const billDate = ensureValidDate(input.billDate);
    const customerName =
      sanitizeText(input.customerName, FIELD_LIMITS.customerName) || 'Walk-in Customer';
    const mobileNumber = sanitizeText(input.mobileNumber || '', FIELD_LIMITS.mobileNumber);
    const userNotes = sanitizeText(input.notes || '', FIELD_LIMITS.notes);
    const paymentStatus: PaymentStatus = input.paymentStatus === 'pending' ? 'pending' : 'paid';

    const cappedItems = input.items.slice(0, 30);
    const subtotal = clampNumber(
      cappedItems.reduce(
        (sum, it) =>
          sum + clampNumber(Number(it.unitPrice) || 0, 0, 10000000) * clampNumber(Math.round(Number(it.quantity) || 1), 1, 1000),
        0
      ),
      0,
      100000000
    );
    const discount = clampNumber(Number(input.discount) || 0, 0, subtotal);
    const totalAmount = clampNumber(subtotal - discount, 0, 100000000);
    const itemCount = clampNumber(
      cappedItems.reduce((sum, it) => sum + clampNumber(Math.round(Number(it.quantity) || 1), 1, 1000), 0),
      1,
      1000
    );

    // Allocate bill-level discount across child page entries so Dashboard sums match exact cash collected
    let remainingDiscount = discount;
    const batch = writeBatch(db);
    const combinedLineItems: CombinedBillLineItem[] = [];

    const newSales: BatterySale[] = [];
    const newCharging: ChargingTicket[] = [];
    const newTehzab: TehzabSale[] = [];
    const newTerminal: TerminalSale[] = [];
    const inventoryDeductions = new Map<string, number>();

    const linkedNote = sanitizeText(
      userNotes ? `Combined Bill ${receiptNo} · ${userNotes}` : `Combined Bill ${receiptNo}`,
      FIELD_LIMITS.notes
    );

    for (const rawItem of cappedItems) {
      const qty = clampNumber(Math.round(Number(rawItem.quantity) || 1), 1, 1000);
      const unitPrice = clampNumber(Number(rawItem.unitPrice) || 0, 0, 10000000);
      const grossLine = clampNumber(unitPrice * qty, 0, 100000000);
      const itemDisc = Math.min(remainingDiscount, grossLine);
      remainingDiscount = Math.max(0, remainingDiscount - itemDisc);
      const netLine = clampNumber(grossLine - itemDisc, 0, 100000000);

      const cleanLabel = sanitizeText(rawItem.label, FIELD_LIMITS.barcodeLabel) || 'Shop Item';
      const cleanSpec = sanitizeText(rawItem.spec || '', FIELD_LIMITS.barcodeSpec);
      const cleanCode = sanitizeBarcodeCode(rawItem.barcodeCode || '') || 'MANUAL';
      const cleanWarranty = sanitizeText(rawItem.warranty || '', FIELD_LIMITS.warranty);

      if (rawItem.category === 'selling') {
        const saleId = generateDocId('sale');
        const saleReceiptNo = generateReceiptNo('AMB');
        const cleanInvId = sanitizeId(rawItem.inventoryItemId || '');
        const invMatch = findMatchingInventoryItem(inventory, {
          inventoryItemId: cleanInvId,
          batteryName: cleanLabel,
          capacityAh: cleanSpec,
        });
        const rawCost = Number(rawItem.unitCost);
        const unitCost = clampNumber(
          Number.isFinite(rawCost) && rawCost > 0
            ? rawCost
            : invMatch && invMatch.purchasePrice > 0
            ? invMatch.purchasePrice
            : 0,
          0,
          10000000
        );
        const profit = clampNumber(netLine - unitCost * qty, -100000000, 100000000);
        const capAh = sanitizeText(cleanSpec || invMatch?.capacityAh || '-', FIELD_LIMITS.capacityAh) || '-';
        const hasWarranty =
          cleanWarranty.length > 0 && !/^(no|none|n\/a|-|0)$/i.test(cleanWarranty.trim());

        const salePayload = {
          ownerId: uid,
          receiptNo: saleReceiptNo,
          saleDate: billDate,
          customerName,
          mobileNumber,
          inventoryItemId: invMatch ? invMatch.id : '',
          batteryName: sanitizeText(cleanLabel, FIELD_LIMITS.batteryName) || 'Battery',
          capacityAh: capAh,
          voltage: sanitizeText(invMatch?.voltage || '12V', FIELD_LIMITS.voltage) || '12V',
          quantity: qty,
          warranty: cleanWarranty || 'No Warranty',
          warrantyStatus: (hasWarranty ? 'active' : 'none') as 'active' | 'none',
          unitPrice,
          unitCost,
          discount: itemDisc,
          totalAmount: netLine,
          profit,
          notes: linkedNote,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };

        batch.set(doc(db, `shops/${uid}/sales`, saleId), salePayload);
        if (invMatch) {
          inventoryDeductions.set(invMatch.id, (inventoryDeductions.get(invMatch.id) || 0) + qty);
        }

        newSales.push({
          id: saleId,
          ...salePayload,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        });

        combinedLineItems.push({
          barcodeCode: cleanCode,
          category: 'selling',
          label: cleanLabel,
          spec: cleanSpec,
          quantity: qty,
          unitPrice,
          lineTotal: grossLine,
          warranty: cleanWarranty,
          linkedDocId: saleId,
          linkedReceiptNo: saleReceiptNo,
        });
      } else if (rawItem.category === 'charging') {
        const chgId = generateDocId('chg');
        const chgReceiptNo = generateReceiptNo('CHG');
        const chgPayload = {
          ownerId: uid,
          receiptNo: chgReceiptNo,
          dropDate: billDate,
          customerName,
          mobileNumber,
          batteryName: sanitizeText(cleanLabel, FIELD_LIMITS.batteryName) || 'Battery',
          voltage: sanitizeText(cleanSpec || '150 Ah', FIELD_LIMITS.chargingVoltage) || '150 Ah',
          amount: clampNumber(netLine, 0, 1000000),
          paymentStatus,
          status: 'charging' as const,
          deliveredDate: '',
          notes: linkedNote,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };

        batch.set(doc(db, `shops/${uid}/charging`, chgId), chgPayload);
        newCharging.push({
          id: chgId,
          ...chgPayload,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        });

        combinedLineItems.push({
          barcodeCode: cleanCode,
          category: 'charging',
          label: cleanLabel,
          spec: cleanSpec,
          quantity: qty,
          unitPrice,
          lineTotal: grossLine,
          warranty: '',
          linkedDocId: chgId,
          linkedReceiptNo: chgReceiptNo,
        });
      } else if (rawItem.category === 'tehzab') {
        const tzbId = generateDocId('tzb');
        const tzbReceiptNo = generateReceiptNo('TZB');
        const safeProd: TehzabProductType =
          rawItem.tehzabProductType === 'distilled_water' ||
          rawItem.tehzabProductType === 'electrolyte'
            ? rawItem.tehzabProductType
            : 'tehzab';
        const litersLabel = sanitizeText(cleanSpec || '1L', FIELD_LIMITS.litersLabel) || '1L';
        const parsedLiters =
          Number(rawItem.litersNumeric) > 0
            ? Number(rawItem.litersNumeric)
            : Number(litersLabel.replace(/[^0-9.]/g, '')) || 1;
        const tzbPayload = {
          ownerId: uid,
          receiptNo: tzbReceiptNo,
          saleDate: billDate,
          customerName,
          mobileNumber,
          productType: safeProd,
          litersLabel,
          litersNumeric: clampNumber(parsedLiters, 0.1, 100000),
          quantity: qty,
          unitPrice: clampNumber(unitPrice, 0, 1000000),
          totalAmount: netLine,
          notes: linkedNote,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };

        batch.set(doc(db, `shops/${uid}/tehzabSales`, tzbId), tzbPayload);
        newTehzab.push({
          id: tzbId,
          ...tzbPayload,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        });

        combinedLineItems.push({
          barcodeCode: cleanCode,
          category: 'tehzab',
          label: cleanLabel,
          spec: litersLabel,
          quantity: qty,
          unitPrice,
          lineTotal: grossLine,
          warranty: '',
          linkedDocId: tzbId,
          linkedReceiptNo: tzbReceiptNo,
        });
      } else {
        // Terminal sale
        const trmId = generateDocId('trm');
        const trmName = sanitizeText(
          qty > 1 ? `${cleanLabel} ×${qty}` : cleanLabel,
          FIELD_LIMITS.terminalName
        ) || 'Battery Terminal';
        const trmPayload = {
          ownerId: uid,
          saleDate: billDate,
          terminalName: trmName,
          price: clampNumber(netLine, 0, 10000000),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };

        batch.set(doc(db, `shops/${uid}/terminalSales`, trmId), trmPayload);
        newTerminal.push({
          id: trmId,
          ...trmPayload,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        });

        combinedLineItems.push({
          barcodeCode: cleanCode,
          category: 'terminal',
          label: cleanLabel,
          spec: cleanSpec,
          quantity: qty,
          unitPrice,
          lineTotal: grossLine,
          warranty: '',
          linkedDocId: trmId,
          linkedReceiptNo: receiptNo,
        });
      }
    }

    // Apply atomic inventory stock deductions for linked battery sales
    for (const [invId, deductQty] of inventoryDeductions.entries()) {
      const targetInv = inventory.find((i) => i.id === invId);
      if (targetInv) {
        const nextQty = Math.max(0, targetInv.quantity - deductQty);
        batch.update(doc(db, `shops/${uid}/inventory`, invId), {
          quantity: nextQty,
          updatedAt: serverTimestamp(),
        });
      }
    }

    const combinedPaymentSplit: { paidCash?: number; paidBank?: number; paidScrap?: number } = {};
    if (input.paidCash !== undefined && Number.isFinite(Number(input.paidCash)) && Number(input.paidCash) > 0) {
      combinedPaymentSplit.paidCash = clampNumber(Number(input.paidCash), 0, 100000000);
    }
    if (input.paidBank !== undefined && Number.isFinite(Number(input.paidBank)) && Number(input.paidBank) > 0) {
      combinedPaymentSplit.paidBank = clampNumber(Number(input.paidBank), 0, 100000000);
    }
    if (input.paidScrap !== undefined && Number.isFinite(Number(input.paidScrap)) && Number(input.paidScrap) > 0) {
      combinedPaymentSplit.paidScrap = clampNumber(Number(input.paidScrap), 0, 100000000);
    }

    const combinedPayload = {
      ownerId: uid,
      receiptNo,
      billDate,
      customerName,
      mobileNumber,
      items: combinedLineItems,
      itemCount,
      subtotal,
      discount,
      totalAmount,
      paymentStatus,
      ...combinedPaymentSplit,
      notes: userNotes,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    batch.set(doc(db, `shops/${uid}/combinedBills`, billId), combinedPayload);

    const optimisticBill: CombinedBill = {
      id: billId,
      ...combinedPayload,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };

    // Instant optimistic UI update across EVERY affected page + unified combined history
    setCombinedBills((prev) => [optimisticBill, ...prev.filter((b) => b.id !== billId)]);
    if (newSales.length > 0) {
      setSales((prev) => [...newSales, ...prev]);
    }
    if (inventoryDeductions.size > 0) {
      setInventory((prev) =>
        prev.map((inv) => {
          const d = inventoryDeductions.get(inv.id);
          return d ? { ...inv, quantity: Math.max(0, inv.quantity - d), updatedAt: Timestamp.now() } : inv;
        })
      );
    }
    if (newCharging.length > 0) {
      setChargingTickets((prev) => [...newCharging, ...prev]);
    }
    if (newTehzab.length > 0) {
      setTehzabSales((prev) => [...newTehzab, ...prev]);
    }
    if (newTerminal.length > 0) {
      setTerminalSales((prev) => [...newTerminal, ...prev]);
    }

    if (input.openReceipt !== false) {
      const shouldPrint =
        input.autoPrint !== undefined ? input.autoPrint : shouldAutoPrintNewBill();
      setActiveReceipt({ kind: 'combined', data: optimisticBill }, shouldPrint);
    }

    const syncedPages: string[] = [];
    if (newSales.length > 0) syncedPages.push('Selling');
    if (newCharging.length > 0) syncedPages.push('Charging');
    if (newTehzab.length > 0) syncedPages.push('Tehzab');
    if (newTerminal.length > 0) syncedPages.push('Terminal');

    notify(
      'success',
      `Bill ${receiptNo} saved (${itemCount} item${itemCount === 1 ? '' : 's'}) · Synced to ${syncedPages.join(', ')}.`
    );

    void logActivity({
      category: 'sale',
      action: 'combined_bill_create',
      title: `Combined Bill (${itemCount} Items)`,
      detail: `${customerName} · ${combinedLineItems.map((i) => `${i.label} ×${i.quantity}`).join(', ').slice(0, 180)} · Total: ${totalAmount}`,
      refNo: receiptNo,
    });

    batch.commit().catch((error) => {
      captureFirestoreError(error, OperationType.WRITE, `shops/${uid}/combinedBills/${billId}`);
    });

    return optimisticBill;
  };

  const deleteCombinedBill: ShopContextValue['deleteCombinedBill'] = async (id) => {
    const activeUser = await resolveActiveUser();
    const uid = activeUser.uid;
    const cleanId = sanitizeId(id);
    const target = combinedBills.find((b) => b.id === cleanId);
    const path = `shops/${uid}/combinedBills/${cleanId}`;

    setCombinedBills((prev) => prev.filter((b) => b.id !== cleanId));
    notify('info', `Combined bill ${target?.receiptNo || ''} deleted.`);
    void logActivity({
      category: 'sale',
      action: 'combined_bill_delete',
      title: 'Combined Bill Deleted',
      detail: `${target?.customerName || 'Customer'} · Total: ${target?.totalAmount ?? 0}`,
      refNo: target?.receiptNo || cleanId,
    });
    deleteDoc(doc(db, `shops/${uid}/combinedBills`, cleanId)).catch((error) => {
      captureFirestoreError(error, OperationType.DELETE, path);
    });
  };

  const deliverCombinedBillCharging: ShopContextValue['deliverCombinedBillCharging'] = async (
    combinedBillId,
    ticketIds
  ) => {
    const activeUser = await resolveActiveUser();
    const uid = activeUser.uid;
    const cleanBillId = sanitizeId(combinedBillId);
    const targetBill = combinedBills.find((b) => b.id === cleanBillId);
    if (!targetBill) return;

    const linkedChargingItems = targetBill.items.filter((it) => it.category === 'charging');
    const resolvedTickets = linkedChargingItems
      .map(
        (it) =>
          chargingTickets.find((t) => it.linkedDocId && t.id === it.linkedDocId) ||
          chargingTickets.find(
            (t) =>
              it.linkedReceiptNo &&
              t.receiptNo.toLowerCase() === it.linkedReceiptNo.toLowerCase()
          )
      )
      .filter((t): t is ChargingTicket => Boolean(t));

    const targetTicketIdSet = new Set(
      ticketIds && ticketIds.length > 0
        ? ticketIds.map((x) => sanitizeId(x))
        : resolvedTickets.filter((t) => t.status !== 'delivered').map((t) => t.id)
    );

    const ticketsToDeliver = resolvedTickets.filter(
      (t) => targetTicketIdSet.has(t.id) && t.status !== 'delivered'
    );
    if (ticketsToDeliver.length === 0) return;

    const today = getTodayDateString();
    const deliverIds = new Set(ticketsToDeliver.map((t) => t.id));
    const allWillBeDelivered = resolvedTickets.every(
      (t) => t.status === 'delivered' || deliverIds.has(t.id)
    );

    // Optimistic state update so UI transitions instantaneously to Full Overall Bill + RECEIVED stamp
    setChargingTickets((prev) =>
      prev.map((t) =>
        deliverIds.has(t.id)
          ? {
              ...t,
              status: 'delivered',
              paymentStatus: 'paid',
              deliveredDate: today,
              updatedAt: Timestamp.now(),
            }
          : t
      )
    );

    const batch = writeBatch(db);
    for (const ticket of ticketsToDeliver) {
      batch.update(doc(db, `shops/${uid}/charging`, ticket.id), {
        status: 'delivered',
        paymentStatus: 'paid',
        deliveredDate: today,
        updatedAt: serverTimestamp(),
      });
    }

    if (allWillBeDelivered && targetBill.paymentStatus === 'pending') {
      setCombinedBills((prev) =>
        prev.map((b) =>
          b.id === cleanBillId
            ? { ...b, paymentStatus: 'paid', updatedAt: Timestamp.now() }
            : b
        )
      );
      batch.update(doc(db, `shops/${uid}/combinedBills`, cleanBillId), {
        paymentStatus: 'paid',
        updatedAt: serverTimestamp(),
      });
    }

    notify(
      'success',
      ticketsToDeliver.length === 1
        ? `Battery marked RECEIVED for ${targetBill.customerName}. Full bill is now unlocked.`
        : `${ticketsToDeliver.length} batteries marked RECEIVED for ${targetBill.customerName}.`
    );

    void logActivity({
      category: 'charging',
      action: 'charging_deliver',
      title: 'Combined Bill Battery Received',
      detail: `${targetBill.customerName} · ${ticketsToDeliver
        .map((t) => t.batteryName)
        .join(', ')} marked RECEIVED & Paid.`,
      refNo: targetBill.receiptNo,
    });

    batch.commit().catch((error) => {
      captureFirestoreError(error, OperationType.UPDATE, `shops/${uid}/combinedBills/${cleanBillId}`);
    });
  };

  // =========================================================================
  // Universal QR Bill Lookup (Combined Bills, Battery Sales, Charging, Returns, Tehzab, Claims)
  // =========================================================================

  const findBillByScan = useCallback(
    (rawScan: string): ReceiptData | null => {
      const cleaned = rawScan.trim();
      if (!cleaned) return null;

      const extracted = extractReceiptNoFromScan(cleaned);
      const needle = (extracted || cleaned).toLowerCase();

      // Exact receiptNo match across all 6 bill collections first (Combined POS bills first)
      const exactCombined = combinedBills.find((b) => b.receiptNo.toLowerCase() === needle);
      if (exactCombined) return { kind: 'combined', data: exactCombined };

      const exactSale = sales.find((s) => s.receiptNo.toLowerCase() === needle);
      if (exactSale) return { kind: 'battery', data: exactSale };

      const exactChg = chargingTickets.find((c) => c.receiptNo.toLowerCase() === needle);
      if (exactChg) return { kind: 'charging', data: exactChg };

      const exactRet = returns.find((r) => r.receiptNo.toLowerCase() === needle);
      if (exactRet) return { kind: 'return', data: exactRet };

      const exactTzb = tehzabSales.find((t) => t.receiptNo.toLowerCase() === needle);
      if (exactTzb) return { kind: 'tehzab', data: exactTzb };

      const exactClaim = warrantyClaims.find((w) => w.receiptNo.toLowerCase() === needle);
      if (exactClaim) return { kind: 'warranty_claim', data: exactClaim };

      // Partial receiptNo fallback
      const partCombined = combinedBills.find((b) => b.receiptNo.toLowerCase().includes(needle));
      if (partCombined) return { kind: 'combined', data: partCombined };

      const partSale = sales.find((s) => s.receiptNo.toLowerCase().includes(needle));
      if (partSale) return { kind: 'battery', data: partSale };

      const partChg = chargingTickets.find((c) => c.receiptNo.toLowerCase().includes(needle));
      if (partChg) return { kind: 'charging', data: partChg };

      const partRet = returns.find((r) => r.receiptNo.toLowerCase().includes(needle));
      if (partRet) return { kind: 'return', data: partRet };

      const partTzb = tehzabSales.find((t) => t.receiptNo.toLowerCase().includes(needle));
      if (partTzb) return { kind: 'tehzab', data: partTzb };

      const partClaim = warrantyClaims.find((w) => w.receiptNo.toLowerCase().includes(needle));
      if (partClaim) return { kind: 'warranty_claim', data: partClaim };

      return null;
    },
    [combinedBills, sales, chargingTickets, returns, tehzabSales, warrantyClaims]
  );

  // =========================================================================
  // Verified Non-Destructive Backup Restore (Strict Per-UID Isolation + Batched)
  // =========================================================================

  const restoreShopBackup: ShopContextValue['restoreShopBackup'] = async (backup, scope) => {
    const uid = await ensureShopProfileReady();
    const effectiveScope: RestoreScopeSelection = {
      ...ALL_RESTORE_SCOPE,
      ...(scope || {}),
    };

    const totalCandidateCount =
      (backup.collections.inventory?.length || 0) +
      (backup.collections.sales?.length || 0) +
      (backup.collections.charging?.length || 0) +
      (backup.collections.returns?.length || 0) +
      (backup.collections.tehzabSales?.length || 0) +
      (backup.collections.terminalSales?.length || 0) +
      (backup.collections.expenses?.length || 0) +
      (backup.collections.barcodeItems?.length || 0) +
      (backup.collections.combinedBills?.length || 0) +
      (backup.collections.warrantyClaims?.length || 0);

    if (totalCandidateCount > 50000) {
      throw new Error('Backup exceeds maximum safety limit (50,000 records per restore).');
    }

    // Read existing doc IDs from Firestore/cache as well as React state so fresh browsers
    // do not fail batch writes with already-exists / permission-denied conflicts.
    const loadExistingIds = async (subCol: string, stateIds: string[]): Promise<Set<string>> => {
      const ids = new Set(stateIds);
      try {
        const snap = await getDocs(
          query(collection(db, `shops/${uid}/${subCol}`), where('ownerId', '==', uid))
        );
        snap.docs.forEach((d) => ids.add(d.id));
      } catch {
        // Fallback safely to in-memory state IDs
      }
      return ids;
    };

    const [
      existingInvIds,
      existingSaleIds,
      existingChgIds,
      existingRetIds,
      existingTzbIds,
      existingTermIds,
      existingExpIds,
      existingBarcodeIds,
      existingCombinedIds,
      existingClaimIds,
    ] = await Promise.all([
      effectiveScope.inventory ? loadExistingIds('inventory', inventory.map((i) => i.id)) : Promise.resolve(new Set<string>()),
      effectiveScope.sales || effectiveScope.warrantyClaims ? loadExistingIds('sales', sales.map((s) => s.id)) : Promise.resolve(new Set<string>()),
      effectiveScope.charging ? loadExistingIds('charging', chargingTickets.map((c) => c.id)) : Promise.resolve(new Set<string>()),
      effectiveScope.returns ? loadExistingIds('returns', returns.map((r) => r.id)) : Promise.resolve(new Set<string>()),
      effectiveScope.tehzabSales ? loadExistingIds('tehzabSales', tehzabSales.map((t) => t.id)) : Promise.resolve(new Set<string>()),
      effectiveScope.terminalSales ? loadExistingIds('terminalSales', terminalSales.map((t) => t.id)) : Promise.resolve(new Set<string>()),
      effectiveScope.expenses ? loadExistingIds('expenses', expenses.map((e) => e.id)) : Promise.resolve(new Set<string>()),
      effectiveScope.barcodeItems ? loadExistingIds('barcodeItems', barcodeItems.map((b) => b.id)) : Promise.resolve(new Set<string>()),
      effectiveScope.combinedBills ? loadExistingIds('combinedBills', combinedBills.map((b) => b.id)) : Promise.resolve(new Set<string>()),
      effectiveScope.warrantyClaims ? loadExistingIds('warrantyClaims', warrantyClaims.map((w) => w.id)) : Promise.resolve(new Set<string>()),
    ]);

    const buildPaymentRestoreFields = (rec: {
      paidCash?: number;
      paidBank?: number;
      paidScrap?: number;
    }): Record<string, number> => {
      const out: Record<string, number> = {};
      if (typeof rec.paidCash === 'number' && Number.isFinite(rec.paidCash) && rec.paidCash >= 0) {
        out.paidCash = clampNumber(rec.paidCash, 0, 100000000);
      }
      if (typeof rec.paidBank === 'number' && Number.isFinite(rec.paidBank) && rec.paidBank >= 0) {
        out.paidBank = clampNumber(rec.paidBank, 0, 100000000);
      }
      if (typeof rec.paidScrap === 'number' && Number.isFinite(rec.paidScrap) && rec.paidScrap >= 0) {
        out.paidScrap = clampNumber(rec.paidScrap, 0, 100000000);
      }
      return out;
    };

    const createOps: { refPath: string; id: string; data: Record<string, unknown> }[] = [];
    const claimCreateOps: { refPath: string; id: string; data: Record<string, unknown> }[] = [];
    const claimParentUpdates: { saleId: string; data: Record<string, unknown> }[] = [];
    const chargingPostUpdates: {
      id: string;
      status: 'ready' | 'delivered';
      deliveredDate: string;
    }[] = [];
    const restoredSaleIdSet = new Set<string>(existingSaleIds);

    let skippedCount = 0;

    // 1. Inventory
    if (effectiveScope.inventory) {
      for (const item of backup.collections.inventory || []) {
        const cleanId = sanitizeId(item.id || '') || generateDocId('inv');
        if (existingInvIds.has(cleanId)) {
          skippedCount++;
          continue;
        }
        existingInvIds.add(cleanId);
        createOps.push({
          refPath: `shops/${uid}/inventory`,
          id: cleanId,
          data: {
            ownerId: uid,
            batteryName: sanitizeText(item.batteryName || 'Battery', FIELD_LIMITS.batteryName) || 'Battery',
            brand: sanitizeText(item.brand || '', FIELD_LIMITS.brand),
            capacityAh: sanitizeText(item.capacityAh || '100', FIELD_LIMITS.capacityAh) || '100',
            voltage: sanitizeText(item.voltage || '12V', FIELD_LIMITS.voltage) || '12V',
            purchasePrice: clampNumber(Number(item.purchasePrice) || 0, 0, 10000000),
            sellingPrice: clampNumber(Number(item.sellingPrice) || 0, 0, 10000000),
            quantity: clampNumber(Math.round(Number(item.quantity) || 0), 0, 1000000),
            minStockAlert: clampNumber(Math.round(Number(item.minStockAlert) || 0), 0, 100000),
            warrantyDefault: sanitizeText(item.warrantyDefault || '', FIELD_LIMITS.warranty),
            notes: sanitizeText(item.notes || '', FIELD_LIMITS.notes),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
      }
    }

    // 2. Battery Sales
    if (effectiveScope.sales) {
      for (const sale of backup.collections.sales || []) {
        const cleanId = sanitizeId(sale.id || '') || generateDocId('sale');
        if (existingSaleIds.has(cleanId)) {
          skippedCount++;
          continue;
        }
        existingSaleIds.add(cleanId);
        const receiptNo = sanitizeReceiptNo(sale.receiptNo, 'AMB');
        const safeWarrantyStatus =
          sale.warrantyStatus === 'active' || sale.warrantyStatus === 'none'
            ? { warrantyStatus: sale.warrantyStatus }
            : {};
        const safeWarrantyCard =
          typeof sale.warrantyCardNo === 'string' && sale.warrantyCardNo.trim()
            ? { warrantyCardNo: sanitizeText(sale.warrantyCardNo, FIELD_LIMITS.warranty) }
            : {};
        restoredSaleIdSet.add(cleanId);
        createOps.push({
          refPath: `shops/${uid}/sales`,
          id: cleanId,
          data: {
            ownerId: uid,
            receiptNo,
            saleDate: ensureValidDate(sale.saleDate),
            customerName: sanitizeText(sale.customerName || 'Customer', FIELD_LIMITS.customerName) || 'Customer',
            mobileNumber: sanitizeText(sale.mobileNumber || '', FIELD_LIMITS.mobileNumber),
            inventoryItemId: sanitizeId(sale.inventoryItemId || ''),
            batteryName: sanitizeText(sale.batteryName || 'Battery', FIELD_LIMITS.batteryName) || 'Battery',
            capacityAh: sanitizeText(sale.capacityAh || '100', FIELD_LIMITS.capacityAh) || '100',
            voltage: sanitizeText(sale.voltage || '12V', FIELD_LIMITS.voltage),
            quantity: clampNumber(Math.round(Number(sale.quantity) || 1), 1, 10000),
            warranty: sanitizeText(sale.warranty || '', FIELD_LIMITS.warranty),
            unitPrice: clampNumber(Number(sale.unitPrice) || 0, 0, 10000000),
            unitCost: clampNumber(Number(sale.unitCost) || 0, 0, 10000000),
            discount: clampNumber(Number(sale.discount) || 0, 0, 10000000),
            totalAmount: clampNumber(Number(sale.totalAmount) || 0, 0, 100000000),
            profit: clampNumber(Number(sale.profit) || 0, -100000000, 100000000),
            ...buildPaymentRestoreFields(sale),
            ...safeWarrantyStatus,
            ...safeWarrantyCard,
            notes: sanitizeText(sale.notes || '', FIELD_LIMITS.notes),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
      }
    }

    // 3. Charging Tickets (Respects Firestore Rules state-machine: create as 'charging', then transition if ready/delivered)
    if (effectiveScope.charging) {
      for (const chg of backup.collections.charging || []) {
        const cleanId = sanitizeId(chg.id || '') || generateDocId('chg');
        if (existingChgIds.has(cleanId)) {
          skippedCount++;
          continue;
        }
        existingChgIds.add(cleanId);
        const receiptNo = sanitizeReceiptNo(chg.receiptNo, 'CHG');
        const paymentStatus: PaymentStatus =
          chg.paymentStatus === 'paid' ? 'paid' : 'pending';
        createOps.push({
          refPath: `shops/${uid}/charging`,
          id: cleanId,
          data: {
            ownerId: uid,
            receiptNo,
            dropDate: ensureValidDate(chg.dropDate),
            customerName: sanitizeText(chg.customerName || 'Customer', FIELD_LIMITS.customerName) || 'Customer',
            mobileNumber: sanitizeText(chg.mobileNumber || '', FIELD_LIMITS.mobileNumber),
            batteryName: sanitizeText(chg.batteryName || 'Battery', FIELD_LIMITS.batteryName) || 'Battery',
            voltage: sanitizeText(chg.voltage || '150 Ah', FIELD_LIMITS.chargingVoltage) || '150 Ah',
            amount: clampNumber(Number(chg.amount) || 0, 0, 1000000),
            paymentStatus,
            status: 'charging',
            deliveredDate: '',
            ...buildPaymentRestoreFields(chg),
            notes: sanitizeText(chg.notes || '', FIELD_LIMITS.notes),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
        if (chg.status === 'ready' || chg.status === 'delivered') {
          chargingPostUpdates.push({
            id: cleanId,
            status: chg.status,
            deliveredDate: ensureValidDate(chg.deliveredDate || getTodayDateString()),
          });
        }
      }
    }

    // 4. Returns
    if (effectiveScope.returns) {
      for (const ret of backup.collections.returns || []) {
        const cleanId = sanitizeId(ret.id || '') || generateDocId('ret');
        if (existingRetIds.has(cleanId)) {
          skippedCount++;
          continue;
        }
        existingRetIds.add(cleanId);
        const receiptNo = sanitizeReceiptNo(ret.receiptNo, 'RET');
        const validReturnTypes: ReturnTypeOption[] = [
          'warranty_claim',
          'cash_refund',
          'exchange',
          'defective_return',
        ];
        const safeType = validReturnTypes.includes(ret.returnType)
          ? ret.returnType
          : 'cash_refund';
        createOps.push({
          refPath: `shops/${uid}/returns`,
          id: cleanId,
          data: {
            ownerId: uid,
            receiptNo,
            originalReceiptNo: sanitizeText(ret.originalReceiptNo || '', FIELD_LIMITS.receiptNo),
            returnDate: ensureValidDate(ret.returnDate),
            customerName: sanitizeText(ret.customerName || 'Customer', FIELD_LIMITS.customerName) || 'Customer',
            mobileNumber: sanitizeText(ret.mobileNumber || '', FIELD_LIMITS.mobileNumber),
            batteryName: sanitizeText(ret.batteryName || 'Battery', FIELD_LIMITS.batteryName) || 'Battery',
            capacityAh: sanitizeText(ret.capacityAh || '', FIELD_LIMITS.capacityAh),
            quantity: clampNumber(Math.round(Number(ret.quantity) || 1), 1, 10000),
            returnType: safeType,
            refundAmount: clampNumber(Number(ret.refundAmount) || 0, 0, 100000000),
            restocked: Boolean(ret.restocked),
            inventoryItemId: sanitizeId(ret.inventoryItemId || ''),
            reason: sanitizeText(ret.reason || '', FIELD_LIMITS.reason),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
      }
    }

    // 5. Tehzab Sales
    if (effectiveScope.tehzabSales) {
      for (const tzb of backup.collections.tehzabSales || []) {
        const cleanId = sanitizeId(tzb.id || '') || generateDocId('tzb');
        if (existingTzbIds.has(cleanId)) {
          skippedCount++;
          continue;
        }
        existingTzbIds.add(cleanId);
        const receiptNo = sanitizeReceiptNo(tzb.receiptNo, 'TZB');
        const validProductTypes: TehzabProductType[] = [
          'tehzab',
          'distilled_water',
          'electrolyte',
        ];
        const safeProd = validProductTypes.includes(tzb.productType)
          ? tzb.productType
          : 'tehzab';
        createOps.push({
          refPath: `shops/${uid}/tehzabSales`,
          id: cleanId,
          data: {
            ownerId: uid,
            receiptNo,
            saleDate: ensureValidDate(tzb.saleDate),
            customerName: sanitizeText(tzb.customerName || 'Walk-in Customer', FIELD_LIMITS.customerName) || 'Walk-in Customer',
            mobileNumber: sanitizeText(tzb.mobileNumber || '', FIELD_LIMITS.mobileNumber),
            productType: safeProd,
            litersLabel: sanitizeText(tzb.litersLabel || '1L', FIELD_LIMITS.litersLabel) || '1L',
            litersNumeric: clampNumber(Number(tzb.litersNumeric) || 1, 0.1, 100000),
            quantity: clampNumber(Math.round(Number(tzb.quantity) || 1), 1, 10000),
            unitPrice: clampNumber(Number(tzb.unitPrice) || 0, 0, 1000000),
            totalAmount: clampNumber(Number(tzb.totalAmount) || 0, 0, 100000000),
            ...buildPaymentRestoreFields(tzb),
            notes: sanitizeText(tzb.notes || '', FIELD_LIMITS.notes),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
      }
    }

    // 6. Terminal Sales
    if (effectiveScope.terminalSales) {
      for (const trm of backup.collections.terminalSales || []) {
        const cleanId = sanitizeId(trm.id || '') || generateDocId('trm');
        if (existingTermIds.has(cleanId)) {
          skippedCount++;
          continue;
        }
        existingTermIds.add(cleanId);
        createOps.push({
          refPath: `shops/${uid}/terminalSales`,
          id: cleanId,
          data: {
            ownerId: uid,
            saleDate: ensureValidDate(trm.saleDate),
            terminalName:
              sanitizeText(trm.terminalName || 'Battery Terminal', FIELD_LIMITS.terminalName) ||
              'Battery Terminal',
            price: clampNumber(Number(trm.price) || 0, 0, 10000000),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
      }
    }

    // 6B. Daily Shop Expenses (Kharcha)
    if (effectiveScope.expenses) {
      for (const exp of backup.collections.expenses || []) {
        const cleanId = sanitizeId(exp.id || '') || generateDocId('exp');
        if (existingExpIds.has(cleanId)) {
          skippedCount++;
          continue;
        }
        existingExpIds.add(cleanId);
        createOps.push({
          refPath: `shops/${uid}/expenses`,
          id: cleanId,
          data: {
            ownerId: uid,
            expenseDate: ensureValidDate(exp.expenseDate),
            expenseName:
              sanitizeText(exp.expenseName || 'Shop Expense', FIELD_LIMITS.expenseName) ||
              'Shop Expense',
            amount: clampNumber(Number(exp.amount) || 0, 0, 10000000),
            notes: sanitizeText(exp.notes || '', FIELD_LIMITS.notes),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
      }
    }

    // 7. Shop Barcode Catalog Items
    if (effectiveScope.barcodeItems) {
      for (const bc of backup.collections.barcodeItems || []) {
        const cleanId = sanitizeId(bc.id || '') || generateDocId('bc');
        if (existingBarcodeIds.has(cleanId)) {
          skippedCount++;
          continue;
        }
        existingBarcodeIds.add(cleanId);
        const cleanCode = sanitizeBarcodeCode(bc.code || '') || `BC-${cleanId.slice(-4).toUpperCase()}`;
        const validCats: ShopBarcodeCategory[] = ['selling', 'charging', 'tehzab', 'terminal'];
        const safeCat: ShopBarcodeCategory = validCats.includes(bc.category) ? bc.category : 'selling';
        const validTzb: TehzabProductType[] = ['tehzab', 'distilled_water', 'electrolyte'];
        const safeTzb: TehzabProductType = validTzb.includes(bc.tehzabProductType)
          ? bc.tehzabProductType
          : 'tehzab';
        createOps.push({
          refPath: `shops/${uid}/barcodeItems`,
          id: cleanId,
          data: {
            ownerId: uid,
            code: cleanCode,
            category: safeCat,
            label: sanitizeText(bc.label || 'Shop Item', FIELD_LIMITS.barcodeLabel) || 'Shop Item',
            price: clampNumber(Number(bc.price) || 0, 0, 10000000),
            spec: sanitizeText(bc.spec || '', FIELD_LIMITS.barcodeSpec),
            litersNumeric: clampNumber(Number(bc.litersNumeric) || 0, 0, 100000),
            tehzabProductType: safeTzb,
            warranty: sanitizeText(bc.warranty || '', FIELD_LIMITS.warranty),
            inventoryItemId: sanitizeId(bc.inventoryItemId || ''),
            unitCost: clampNumber(Number(bc.unitCost) || 0, 0, 10000000),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
      }
    }

    // 8. Combined Multi-Item Bills (sanitize every line item strictly to avoid undefined field errors)
    if (effectiveScope.combinedBills) {
      for (const cb of backup.collections.combinedBills || []) {
        const cleanId = sanitizeId(cb.id || '') || generateDocId('pos');
        if (existingCombinedIds.has(cleanId)) {
          skippedCount++;
          continue;
        }
        if (!Array.isArray(cb.items) || cb.items.length === 0) continue;
        existingCombinedIds.add(cleanId);
        const receiptNo = sanitizeReceiptNo(cb.receiptNo, 'POS');
        const safeItems: CombinedBillLineItem[] = cb.items.slice(0, 30).map((it) => {
          const qty = clampNumber(Math.round(Number(it.quantity) || 1), 1, 10000);
          const unitPrice = clampNumber(Number(it.unitPrice) || 0, 0, 10000000);
          return {
            barcodeCode: sanitizeBarcodeCode(it.barcodeCode || '') || 'ITEM',
            category: (['selling', 'charging', 'tehzab', 'terminal'].includes(it.category)
              ? it.category
              : 'selling') as ShopBarcodeCategory,
            label: sanitizeText(it.label || 'Shop Item', FIELD_LIMITS.barcodeLabel) || 'Shop Item',
            spec: sanitizeText(it.spec || '-', FIELD_LIMITS.barcodeSpec) || '-',
            quantity: qty,
            unitPrice,
            lineTotal: clampNumber(Number(it.lineTotal) || qty * unitPrice, 0, 100000000),
            warranty: sanitizeText(it.warranty || '', FIELD_LIMITS.warranty),
            linkedDocId: sanitizeId(it.linkedDocId || ''),
            linkedReceiptNo: sanitizeText(it.linkedReceiptNo || '', FIELD_LIMITS.receiptNo),
          };
        });

        createOps.push({
          refPath: `shops/${uid}/combinedBills`,
          id: cleanId,
          data: {
            ownerId: uid,
            receiptNo,
            billDate: ensureValidDate(cb.billDate),
            customerName:
              sanitizeText(cb.customerName || 'Walk-in Customer', FIELD_LIMITS.customerName) ||
              'Walk-in Customer',
            mobileNumber: sanitizeText(cb.mobileNumber || '', FIELD_LIMITS.mobileNumber),
            items: safeItems,
            itemCount: clampNumber(Math.round(Number(cb.itemCount) || safeItems.length), 1, 1000),
            subtotal: clampNumber(Number(cb.subtotal) || 0, 0, 100000000),
            discount: clampNumber(Number(cb.discount) || 0, 0, 10000000),
            totalAmount: clampNumber(Number(cb.totalAmount) || 0, 0, 100000000),
            paymentStatus: cb.paymentStatus === 'pending' ? 'pending' : 'paid',
            ...buildPaymentRestoreFields(cb),
            notes: sanitizeText(cb.notes || '', FIELD_LIMITS.notes),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
      }
    }

    // 9. Warranty Claims (restored in pass 2 after parent BatterySale docs exist, then link parent sale in pass 3)
    if (effectiveScope.warrantyClaims) {
      for (const wc of backup.collections.warrantyClaims || []) {
        const cleanId = sanitizeId(wc.id || '') || generateDocId('wrn');
        const cleanSaleId = sanitizeId(wc.saleId || '');
        if (existingClaimIds.has(cleanId)) {
          skippedCount++;
          continue;
        }
        if (!cleanSaleId || !restoredSaleIdSet.has(cleanSaleId)) {
          skippedCount++;
          continue;
        }
        const existingParent = sales.find((s) => s.id === cleanSaleId);
        if (
          existingParent &&
          (existingParent.warrantyStatus === 'claimed' || existingParent.warrantyStatus === 'voided')
        ) {
          skippedCount++;
          continue;
        }
        existingClaimIds.add(cleanId);
        const receiptNo = sanitizeReceiptNo(wc.receiptNo, 'WRN');
        const validActions: WarrantyClaimAction[] = [
          'replaced_removed',
          'voided_removed',
          'company_claim',
        ];
        const safeAction: WarrantyClaimAction = validActions.includes(wc.claimAction)
          ? wc.claimAction
          : 'replaced_removed';
        const claimDate = ensureValidDate(wc.claimDate);
        const diagFault =
          sanitizeText(wc.diagnosticFault || 'Warranty Claim', 200) || 'Warranty Claim';
        const replacementSerial = sanitizeText(wc.replacementSerial || '', FIELD_LIMITS.warranty);
        const warrantyCardNo = sanitizeText(wc.warrantyCardNo || '', FIELD_LIMITS.warranty);

        claimCreateOps.push({
          refPath: `shops/${uid}/warrantyClaims`,
          id: cleanId,
          data: {
            ownerId: uid,
            receiptNo,
            saleId: cleanSaleId,
            originalReceiptNo:
              sanitizeText(wc.originalReceiptNo || receiptNo, FIELD_LIMITS.receiptNo) || receiptNo,
            claimDate,
            originalSaleDate: ensureValidDate(wc.originalSaleDate),
            customerName:
              sanitizeText(wc.customerName || 'Customer', FIELD_LIMITS.customerName) || 'Customer',
            mobileNumber: sanitizeText(wc.mobileNumber || '', FIELD_LIMITS.mobileNumber),
            batteryName:
              sanitizeText(wc.batteryName || 'Battery', FIELD_LIMITS.batteryName) || 'Battery',
            capacityAh: sanitizeText(wc.capacityAh || '', FIELD_LIMITS.capacityAh),
            warrantyPeriod: sanitizeText(wc.warrantyPeriod || '', FIELD_LIMITS.warranty),
            warrantyCardNo,
            oldBatterySerial: sanitizeText(wc.oldBatterySerial || '', FIELD_LIMITS.warranty),
            replacementSerial,
            claimAction: safeAction,
            diagnosticFault: diagFault,
            notes: sanitizeText(wc.notes || '', FIELD_LIMITS.notes),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });

        claimParentUpdates.push({
          saleId: cleanSaleId,
          data: {
            warrantyStatus: safeAction === 'voided_removed' ? 'voided' : 'claimed',
            warrantyClaimedDate: claimDate,
            warrantyClaimReason: sanitizeText(diagFault, 300),
            warrantyReplacementSerial: replacementSerial,
            warrantyClaimId: cleanId,
            warrantyCardNo,
            updatedAt: serverTimestamp(),
          },
        });
      }
    }

    const commitCreateOpsWithFallback = async (
      ops: { refPath: string; id: string; data: Record<string, unknown> }[]
    ): Promise<{ committed: number; skippedOrFailed: number }> => {
      let committed = 0;
      let skippedOrFailed = 0;
      const CHUNK_SIZE = 350;

      for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
        const chunk = ops.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);
        for (const op of chunk) {
          batch.set(doc(db, op.refPath, op.id), op.data);
        }
        try {
          await batch.commit();
          committed += chunk.length;
        } catch {
          // Per-record fallback ensures a single legacy/conflicting document never aborts the entire restore
          for (const op of chunk) {
            try {
              await setDoc(doc(db, op.refPath, op.id), op.data);
              committed++;
            } catch {
              skippedOrFailed++;
            }
          }
        }
      }
      return { committed, skippedOrFailed };
    };

    try {
      const pass1 = await commitCreateOpsWithFallback(createOps);
      const pass2 = await commitCreateOpsWithFallback(claimCreateOps);

      const CHUNK_SIZE = 350;
      for (let i = 0; i < chargingPostUpdates.length; i += CHUNK_SIZE) {
        const chunk = chargingPostUpdates.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);
        for (const upd of chunk) {
          if (upd.status === 'ready') {
            batch.update(doc(db, `shops/${uid}/charging`, upd.id), {
              status: 'ready',
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.update(doc(db, `shops/${uid}/charging`, upd.id), {
              status: 'delivered',
              paymentStatus: 'paid',
              deliveredDate: sanitizeText(upd.deliveredDate, 30),
              updatedAt: serverTimestamp(),
            });
          }
        }
        try {
          await batch.commit();
        } catch {
          for (const upd of chunk) {
            try {
              await updateDoc(
                doc(db, `shops/${uid}/charging`, upd.id),
                upd.status === 'ready'
                  ? { status: 'ready', updatedAt: serverTimestamp() }
                  : {
                      status: 'delivered',
                      paymentStatus: 'paid',
                      deliveredDate: sanitizeText(upd.deliveredDate, 30),
                      updatedAt: serverTimestamp(),
                    }
              );
            } catch {
              // Skip if ticket transition not allowed
            }
          }
        }
      }

      // Pass 3: Lock warranty status on parent sales for restored warranty claims
      for (const parentUpd of claimParentUpdates) {
        try {
          await updateDoc(doc(db, `shops/${uid}/sales`, parentUpd.saleId), parentUpd.data);
        } catch {
          // Skip if parent sale already locked or missing
        }
      }

      // 10. Optional Shop Profile settings restore
      let profileRestored = false;
      const baseProfile = shopProfileRef.current;
      if (effectiveScope.shopProfile && backup.shopProfile && baseProfile) {
        const bp = backup.shopProfile;
        const parsedRate = Number(
          bp.defaultTehzabRatePerLiter ?? baseProfile.defaultTehzabRatePerLiter
        );
        const safeRate =
          Number.isFinite(parsedRate) && parsedRate >= 0
            ? clampNumber(parsedRate, 0, 100000)
            : 120;

        await updateDoc(doc(db, 'shops', uid), {
          shopName:
            sanitizeText(bp.shopName || baseProfile.shopName, FIELD_LIMITS.shopName) ||
            baseProfile.shopName,
          username:
            sanitizeText(bp.username || baseProfile.username, FIELD_LIMITS.username) ||
            baseProfile.username,
          phone: sanitizeText(bp.phone ?? baseProfile.phone, FIELD_LIMITS.phone),
          mobileNumber: sanitizeText(
            bp.mobileNumber ?? baseProfile.mobileNumber ?? '',
            FIELD_LIMITS.mobileNumber
          ),
          shopEmail: sanitizeText(
            bp.shopEmail ?? baseProfile.shopEmail ?? '',
            FIELD_LIMITS.email
          ),
          proprietorName: sanitizeText(
            bp.proprietorName ?? baseProfile.proprietorName ?? '',
            FIELD_LIMITS.proprietorName
          ),
          servedBy: sanitizeText(
            bp.servedBy ?? baseProfile.servedBy ?? '',
            FIELD_LIMITS.servedBy
          ),
          address: sanitizeText(bp.address ?? baseProfile.address, FIELD_LIMITS.address),
          currency:
            sanitizeText(bp.currency || baseProfile.currency, FIELD_LIMITS.currency) ||
            baseProfile.currency,
          receiptFooter: sanitizeText(
            bp.receiptFooter ?? baseProfile.receiptFooter,
            FIELD_LIMITS.receiptFooter
          ),
          defaultTehzabRatePerLiter: safeRate,
          updatedAt: serverTimestamp(),
        });
        profileRestored = true;
      }

      const totalRestored = pass1.committed + pass2.committed;
      const totalSkipped = skippedCount + pass1.skippedOrFailed + pass2.skippedOrFailed;

      // Immediately refresh state from Firebase server & flush warm/emergency caches so
      // restored data is 100% visible immediately and persists across page reloads cleanly.
      await syncNowFromCloud();

      logIncident(
        {
          severity: 'info',
          source: 'backup',
          message: `Restored ${totalRestored} missing record(s)${profileRestored ? ' + Shop Profile' : ''}; skipped ${totalSkipped} existing/invalid record(s).`,
        },
        uid
      );

      notify(
        'success',
        `Backup permanently restored: ${totalRestored} record(s) saved to cloud${profileRestored ? ' + Shop Profile updated' : ''}${totalSkipped > 0 ? `, ${totalSkipped} already present` : ''}.`
      );
      void logActivity({
        category: 'security',
        action: 'backup_restore',
        title: 'JSON Backup Restored Permanently',
        detail: `Restored ${totalRestored} record(s)${profileRestored ? ' & Shop Profile' : ''}; skipped ${totalSkipped} record(s).`,
      });
      return { restoredCount: totalRestored, skippedCount: totalSkipped, profileRestored };
    } catch (error) {
      captureFirestoreError(error, OperationType.WRITE, `shops/${uid}`);
      throw error;
    }
  };

  const clearLocalCacheAndResync = useCallback(() => {
    clearAllWarmCaches();
    notify('info', 'Local warm cache cleared. Syncing fresh records from Firebase server...');
    void syncNowFromCloud().then((res) => {
      if (res.ok) {
        notify('success', `Synced ${res.syncedDocs} cloud record(s) from Firebase.`);
      } else {
        setTimeout(() => {
          window.location.reload();
        }, 350);
      }
    });
  }, [notify, syncNowFromCloud]);

  // =========================================================================
  // Automated & Manual Firestore Backup Engine (Per-UID Vault + JSON Export)
  // =========================================================================

  const executeFirestoreBackup = useCallback(
    async (
      uid: string,
      trigger: BackupTriggerKind,
      downloadFile: boolean
    ): Promise<ShopBackupFile | null> => {
      if (backupInFlightRef.current) return null;
      backupInFlightRef.current = true;
      setBackupRunning(true);

      try {
        const currentCfg = getAutoBackupConfig(uid);
        const backup = await fetchFreshFirestoreShopBackup(uid, shopProfileRef.current);
        await saveBackupToVault(uid, trigger, backup, currentCfg.maxSnapshots);

        const nextConfig: AutoBackupConfig = {
          ...currentCfg,
          lastBackupAt: backup.exportedAt,
          lastBackupTrigger: trigger,
        };
        saveAutoBackupConfig(uid, nextConfig);
        setAutoBackupConfig(nextConfig);

        const updatedVault = await listVaultBackups(uid);
        setVaultBackups(updatedVault);

        if (downloadFile) {
          downloadBackupFileObject(backup, trigger);
        }

        logIncident(
          {
            severity: 'info',
            source: 'backup',
            message: `${trigger === 'auto' ? 'Automated' : 'Manual'} Firestore backup completed (${backup.recordCounts.total} records${downloadFile ? ', JSON exported' : ''}).`,
          },
          uid
        );

        return backup;
      } catch (error) {
        logIncident(
          {
            severity: 'error',
            source: 'backup',
            message:
              error instanceof Error ? error.message : 'Firestore backup failed unexpectedly.',
          },
          uid
        );
        if (trigger === 'manual') {
          notify('error', 'Manual Firestore backup failed. Check your connection and try again.');
        }
        return null;
      } finally {
        backupInFlightRef.current = false;
        setBackupRunning(false);
      }
    },
    [notify]
  );

  // Load per-UID auto-backup config & Vault history, and run automated schedule timer
  useEffect(() => {
    if (!user || !user.emailVerified || !shopProfile || shopProfile.ownerId !== user.uid) {
      setVaultBackups([]);
      setAutoBackupConfig({ ...DEFAULT_AUTO_BACKUP_CONFIG });
      return;
    }

    const uid = user.uid;
    let cancelled = false;

    const loadedCfg = getAutoBackupConfig(uid);
    setAutoBackupConfig(loadedCfg);

    // Defer IndexedDB vault scan so first paint and live Firestore hydration stay unblocked
    const vaultTimer = window.setTimeout(() => {
      void listVaultBackups(uid).then((list) => {
        if (!cancelled) setVaultBackups(list);
      });
    }, 800);

    const checkAndRunIfDue = () => {
      if (cancelled) return;
      const latestCfg = getAutoBackupConfig(uid);
      if (latestCfg.enabled && isAutoBackupDue(latestCfg)) {
        void executeFirestoreBackup(uid, 'auto', latestCfg.autoDownloadJson);
      }
    };

    // Wait 12 seconds after workspace mount so initial render stays instant, then check every 5 minutes
    const initialTimer = window.setTimeout(checkAndRunIfDue, 12000);
    const intervalId = window.setInterval(checkAndRunIfDue, 5 * 60 * 1000);

    return () => {
      cancelled = true;
      window.clearTimeout(vaultTimer);
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
    };
  }, [user, shopProfile?.ownerId, authRefreshTick, executeFirestoreBackup]);

  const updateAutoBackupConfig = useCallback(
    (partial: Partial<AutoBackupConfig>) => {
      const uid = user?.uid || auth.currentUser?.uid;
      if (!uid) return;
      const next: AutoBackupConfig = {
        ...getAutoBackupConfig(uid),
        ...partial,
      };
      saveAutoBackupConfig(uid, next);
      setAutoBackupConfig(next);
      notify('success', 'Automated backup schedule updated.');
    },
    [user, notify]
  );

  const runManualFirestoreBackup: ShopContextValue['runManualFirestoreBackup'] = useCallback(
    async (options) => {
      const activeUser = await resolveActiveUser();
      const shouldDownload = options?.downloadFile !== false;
      const backup = await executeFirestoreBackup(activeUser.uid, 'manual', shouldDownload);
      if (backup) {
        notify(
          'success',
          shouldDownload
            ? `Manual Firestore backup exported (${backup.recordCounts.total} records).`
            : `Firestore snapshot saved to Backup Vault (${backup.recordCounts.total} records).`
        );
      }
      return backup;
    },
    [resolveActiveUser, executeFirestoreBackup, notify]
  );

  const downloadVaultBackupById = useCallback(
    async (id: string) => {
      const activeUser = await resolveActiveUser();
      const found = await getVaultBackupFile(activeUser.uid, id);
      if (!found) {
        notify('error', 'Backup snapshot could not be found in vault.');
        return;
      }
      downloadBackupFileObject(found.backup, found.summary.trigger);
      notify('success', `Exported backup JSON (${found.summary.totalRecords} records).`);
    },
    [resolveActiveUser, notify]
  );

  const loadVaultBackupForRestore = useCallback(
    async (id: string): Promise<ShopBackupFile | null> => {
      const activeUser = await resolveActiveUser();
      const found = await getVaultBackupFile(activeUser.uid, id);
      if (!found) {
        notify('error', 'Backup snapshot could not be loaded.');
        return null;
      }
      return found.backup;
    },
    [resolveActiveUser, notify]
  );

  const deleteVaultBackupById = useCallback(
    async (id: string) => {
      const activeUser = await resolveActiveUser();
      await deleteVaultBackup(activeUser.uid, id);
      const updated = await listVaultBackups(activeUser.uid);
      setVaultBackups(updated);
      notify('info', 'Backup snapshot removed from local vault.');
    },
    [resolveActiveUser, notify]
  );

  // =========================================================================
  // Continuous Google Drive Off-Site Backup & Standalone Offline Report
  // =========================================================================

  const liveDataRef = React.useRef({
    shopProfile,
    inventory,
    sales,
    chargingTickets,
    returns,
    tehzabSales,
    terminalSales,
    expenses,
    barcodeItems,
    combinedBills,
    warrantyClaims,
    activityLogs,
  });
  liveDataRef.current = {
    shopProfile,
    inventory,
    sales,
    chargingTickets,
    returns,
    tehzabSales,
    terminalSales,
    expenses,
    barcodeItems,
    combinedBills,
    warrantyClaims,
    activityLogs,
  };

  const buildLiveVerifiedBackup = useCallback(async (uid: string): Promise<ShopBackupFile | null> => {
    const cur = liveDataRef.current;
    if (!cur.shopProfile) return null;
    return createVerifiedShopBackup({
      uid,
      shopProfile: cur.shopProfile,
      inventory: cur.inventory,
      sales: cur.sales,
      chargingTickets: cur.chargingTickets,
      returns: cur.returns,
      tehzabSales: cur.tehzabSales,
      terminalSales: cur.terminalSales,
      expenses: cur.expenses,
      barcodeItems: cur.barcodeItems,
      combinedBills: cur.combinedBills,
      warrantyClaims: cur.warrantyClaims,
      activityLogs: cur.activityLogs,
    });
  }, []);

  const refreshLocalFolderFiles = useCallback(async () => {
    const dir = localDirHandleRef.current;
    if (!dir) return;
    try {
      const perm = await queryDirectoryWritePermission(dir);
      if (perm !== 'granted') {
        setLocalFolderConnected(false);
        setLocalFolderNeedsPermission(true);
        return;
      }
      const files = await listLocalFolderBackupFiles(dir);
      setLocalFolderFiles(files);
      setLocalFolderConnected(true);
      setLocalFolderNeedsPermission(false);
    } catch {
      // Ignore transient folder read errors
    }
  }, []);

  const updateLocalFolderConfig = useCallback(
    (partial: Partial<LocalFolderBackupConfig>) => {
      const uid = user?.uid || auth.currentUser?.uid;
      if (!uid) return;
      const next: LocalFolderBackupConfig = {
        ...getLocalFolderBackupConfig(uid),
        ...partial,
      };
      saveLocalFolderBackupConfig(uid, next);
      setLocalFolderConfig(next);
    },
    [user?.uid]
  );

  const syncNowToLocalFolder = useCallback(
    async (options?: {
      createSnapshot?: boolean;
      silent?: boolean;
      reason?: LocalFolderSyncReason;
    }): Promise<boolean> => {
      if (localFolderSyncInFlightRef.current || localFolderWorkerRef.current?.isBusy()) {
        return false;
      }
      const uid = user?.uid || auth.currentUser?.uid;
      const dir = localDirHandleRef.current;
      if (!uid || !dir) {
        if (!options?.silent) {
          notify('info', 'Please choose a local backup folder on your computer first.');
        }
        return false;
      }

      const reason: LocalFolderSyncReason = options?.reason ?? 'manual';
      localFolderSyncInFlightRef.current = true;
      setLocalFolderSyncing(true);
      try {
        const result = await syncBackupToLocalFolder({
          uid,
          dir,
          reason,
          fallbackProfile: shopProfileRef.current,
          buildInMemoryBackup: buildLiveVerifiedBackup,
          createSnapshot: options?.createSnapshot,
        });

        if (result.needsPermission) {
          setLocalFolderConnected(false);
          setLocalFolderNeedsPermission(true);
          if (!options?.silent) {
            notify('info', result.error || 'Click "Reconnect Folder" to grant folder access.');
          }
          return false;
        }

        if (result.updatedConfig) {
          setLocalFolderConfig(result.updatedConfig);
        }
        if (result.files) {
          setLocalFolderFiles(result.files);
        }

        if (!result.success) {
          if (!options?.silent) {
            notify('error', result.error || 'Local folder backup failed.');
          }
          return false;
        }

        setLocalFolderConnected(true);
        setLocalFolderNeedsPermission(false);
        if (!options?.silent && result.backup) {
          notify(
            'success',
            options?.createSnapshot
              ? `Saved timestamped snapshot + live backup to "${dir.name}" (${result.backup.recordCounts.total} records).`
              : `Synced live backup & offline report to "${dir.name}" (${result.backup.recordCounts.total} records).`
          );
        }
        return true;
      } finally {
        localFolderSyncInFlightRef.current = false;
        setLocalFolderSyncing(false);
      }
    },
    [user?.uid, buildLiveVerifiedBackup, notify]
  );

  const selectLocalBackupFolder = useCallback(async (): Promise<boolean> => {
    const uid = user?.uid || auth.currentUser?.uid;
    if (!uid) return false;
    try {
      const dir = await pickLocalBackupDirectory();
      const granted = await requestDirectoryWritePermission(dir);
      if (!granted) {
        notify('error', 'Folder write permission was denied.');
        return false;
      }
      localDirHandleRef.current = dir;
      await saveSavedDirectoryHandle(uid, dir);
      const nextCfg: LocalFolderBackupConfig = {
        ...getLocalFolderBackupConfig(uid),
        enabled: true,
        folderName: dir.name,
        lastSyncError: null,
      };
      saveLocalFolderBackupConfig(uid, nextCfg);
      setLocalFolderConfig(nextCfg);
      setLocalFolderConnected(true);
      setLocalFolderNeedsPermission(false);
      await syncNowToLocalFolder({ createSnapshot: false, reason: 'manual' });
      return true;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return false;
      }
      notify(
        'error',
        err instanceof Error ? err.message : 'Could not select local backup folder.'
      );
      return false;
    }
  }, [user?.uid, notify, syncNowToLocalFolder]);

  const reconnectLocalBackupFolder = useCallback(async (): Promise<boolean> => {
    const uid = user?.uid || auth.currentUser?.uid;
    if (!uid) return false;
    const saved = localDirHandleRef.current || (await getSavedDirectoryHandle(uid));
    if (!saved) {
      return selectLocalBackupFolder();
    }
    try {
      const granted = await requestDirectoryWritePermission(saved);
      if (!granted) {
        notify('error', 'Folder permission was not granted.');
        return false;
      }
      localDirHandleRef.current = saved;
      setLocalFolderConnected(true);
      setLocalFolderNeedsPermission(false);
      await refreshLocalFolderFiles();
      notify('success', `Reconnected backup folder "${saved.name}".`);
      return true;
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? err.message : 'Could not reconnect folder. Try choosing it again.'
      );
      return false;
    }
  }, [user?.uid, notify, refreshLocalFolderFiles, selectLocalBackupFolder]);

  const disconnectLocalBackupFolder = useCallback(async (): Promise<void> => {
    const uid = user?.uid || auth.currentUser?.uid;
    localFolderWorkerRef.current?.stop();
    localFolderWorkerRef.current = null;
    localDirHandleRef.current = null;
    setLocalFolderConnected(false);
    setLocalFolderNeedsPermission(false);
    setLocalFolderFiles([]);
    if (uid) {
      await clearSavedDirectoryHandle(uid);
      const nextCfg: LocalFolderBackupConfig = {
        ...getLocalFolderBackupConfig(uid),
        enabled: false,
        folderName: null,
        lastSyncError: null,
      };
      saveLocalFolderBackupConfig(uid, nextCfg);
      setLocalFolderConfig(nextCfg);
    }
    notify('info', 'Local backup folder disconnected. Your saved files remain untouched on disk.');
  }, [user?.uid, notify]);

  const loadLocalFolderBackupForRestore = useCallback(
    async (fileName: string): Promise<{ backup: ShopBackupFile; warning?: string } | null> => {
      const uid = user?.uid || auth.currentUser?.uid;
      const dir = localDirHandleRef.current;
      if (!uid || !dir) {
        notify('info', 'Please connect your local backup folder first.');
        return null;
      }
      try {
        const rawText = await readLocalFolderFileText(dir, fileName);
        const verified = await parseAndVerifyBackupFile(rawText, uid);
        if (!verified.valid || !verified.backup) {
          notify('error', verified.error || 'Backup file could not be verified.');
          return null;
        }
        return { backup: verified.backup, warning: verified.warning };
      } catch (err) {
        notify('error', err instanceof Error ? err.message : 'Failed to read backup file.');
        return null;
      }
    },
    [user?.uid, notify]
  );

  const deleteLocalFolderFileByName = useCallback(
    async (fileName: string): Promise<void> => {
      const dir = localDirHandleRef.current;
      if (!dir) return;
      try {
        await deleteLocalFolderBackupFile(dir, fileName);
        setLocalFolderFiles((prev) => prev.filter((f) => f.name !== fileName));
        notify('info', `Removed "${fileName}" from backup folder.`);
      } catch (err) {
        notify('error', err instanceof Error ? err.message : 'Could not delete file from folder.');
      }
    },
    [notify]
  );

  const downloadOfflineHtmlReportNow = useCallback(async () => {
    const activeUser = await resolveActiveUser();
    const backup = await buildLiveVerifiedBackup(activeUser.uid);
    if (!backup) {
      notify('error', 'Shop data is still loading.');
      return;
    }
    downloadOfflineReadableReport(backup);
    notify(
      'success',
      `Downloaded Offline Readable Report (.html) with ${backup.recordCounts.total} records.`
    );
  }, [resolveActiveUser, buildLiveVerifiedBackup, notify]);

  // Restore saved local folder handle from IndexedDB when user signs in
  useEffect(() => {
    if (!user || !user.emailVerified || !localFolderSupported) return;
    let cancelled = false;
    void getSavedDirectoryHandle(user.uid).then(async (saved) => {
      if (cancelled || !saved) return;
      localDirHandleRef.current = saved;
      const perm = await queryDirectoryWritePermission(saved);
      if (cancelled) return;
      if (perm === 'granted') {
        setLocalFolderConnected(true);
        setLocalFolderNeedsPermission(false);
        const files = await listLocalFolderBackupFiles(saved);
        if (!cancelled) setLocalFolderFiles(files);
      } else {
        setLocalFolderConnected(false);
        setLocalFolderNeedsPermission(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [user, localFolderSupported]);

  // Data change signature for debounced 15s free local folder sync
  const localFolderSyncSignature = useMemo(() => {
    if (!shopProfile) return '';
    return [
      shopProfile.shopName,
      shopProfile.phone,
      shopProfile.address,
      inventory.length,
      sales.length,
      chargingTickets.length,
      returns.length,
      tehzabSales.length,
      terminalSales.length,
      expenses.length,
      barcodeItems.length,
      combinedBills.length,
      warrantyClaims.length,
      inventory[0]?.id ?? '',
      sales[0]?.id ?? '',
      chargingTickets[0]?.id ?? '',
      chargingTickets[0]?.status ?? '',
      expenses[0]?.id ?? '',
      tehzabSales[0]?.id ?? '',
      terminalSales[0]?.id ?? '',
      combinedBills[0]?.id ?? '',
    ].join('|');
  }, [
    shopProfile,
    inventory,
    sales,
    chargingTickets,
    returns,
    tehzabSales,
    terminalSales,
    expenses,
    barcodeItems,
    combinedBills,
    warrantyClaims,
  ]);

  // Automated Free Periodic LocalFolderSyncWorker
  useEffect(() => {
    if (
      !user ||
      !user.emailVerified ||
      !shopProfile ||
      shopProfile.ownerId !== user.uid ||
      !localFolderConnected ||
      !localFolderConfig.enabled
    ) {
      localFolderWorkerRef.current?.stop();
      localFolderWorkerRef.current = null;
      return;
    }

    const worker = new LocalFolderSyncWorker(user.uid, {
      getDirectoryHandle: () => localDirHandleRef.current,
      getFallbackProfile: () => shopProfileRef.current,
      buildInMemoryBackup: buildLiveVerifiedBackup,
      onSyncStart: () => {
        setLocalFolderSyncing(true);
      },
      onSyncComplete: (result) => {
        setLocalFolderSyncing(false);
        if (result.needsPermission) {
          setLocalFolderConnected(false);
          setLocalFolderNeedsPermission(true);
          return;
        }
        if (result.updatedConfig) {
          setLocalFolderConfig(result.updatedConfig);
        }
        if (result.files) {
          setLocalFolderFiles(result.files);
        }
      },
    });

    localFolderWorkerRef.current = worker;
    worker.start();

    return () => {
      worker.stop();
      if (localFolderWorkerRef.current === worker) {
        localFolderWorkerRef.current = null;
      }
    };
  }, [
    user,
    shopProfile?.ownerId,
    localFolderConnected,
    localFolderConfig.enabled,
    localFolderConfig.intervalMinutes,
    buildLiveVerifiedBackup,
  ]);

  // Continuous Change-Triggered Local Folder Sync: debounced 15s after any shop edit
  useEffect(() => {
    if (
      !user ||
      !user.emailVerified ||
      !shopProfile ||
      !localFolderConnected ||
      !localFolderConfig.enabled ||
      !localFolderConfig.syncOnDataChange ||
      !localFolderSyncSignature
    ) {
      return;
    }
    if (lastLocalFolderSyncedSignatureRef.current === localFolderSyncSignature) return;

    const timer = window.setTimeout(() => {
      void syncNowToLocalFolder({ silent: true, reason: 'change' }).then((ok) => {
        if (ok) {
          lastLocalFolderSyncedSignatureRef.current = localFolderSyncSignature;
        }
      });
    }, 15000);

    return () => window.clearTimeout(timer);
  }, [
    user,
    shopProfile,
    localFolderConnected,
    localFolderConfig.enabled,
    localFolderConfig.syncOnDataChange,
    localFolderSyncSignature,
    syncNowToLocalFolder,
  ]);

  const toastContextValue = useMemo(
    () => ({ toasts, dismissToast }),
    [toasts, dismissToast]
  );

  const contextValue = useMemo<ShopContextValue>(
    () => ({
      user,
      isHydratedSession,
      authLoading,
      profileLoading,
      dataLoading,
      shopProfile,
      lastCloudSyncAt,
      ensureShopProfileReady,
      syncNowFromCloud,
      inventory,
      sales,
      chargingTickets,
      returns,
      tehzabSales,
      terminalSales,
      expenses,
      warrantyClaims,
      barcodeItems,
      combinedBills,
      pendingScannedBarcodes,
      enqueueBarcodeScan,
      consumePendingBarcodeScans,
      logActivity,
      activeReceipt,
      autoPrintReceipt,
      setActiveReceipt,
      clearAutoPrint,
      notify,
      dismissToast,
      loginWithGoogle,
      loginWithEmail,
      registerWithEmail,
      resendVerification,
      refreshUserVerification,
      sendPasswordReset,
      changeUserPassword,
      logout,
      createShopProfile,
      updateShopProfile,
      addInventoryItem,
      updateInventoryItem,
      adjustInventoryStock,
      deleteInventoryItem,
      createBatterySale,
      updateBatterySale,
      deleteBatterySale,
      createChargingTicket,
      markChargingReady,
      deliverChargingTicket,
      updateChargingPayment,
      deleteChargingTicket,
      createBatteryReturn,
      updateBatteryReturnReason,
      deleteBatteryReturn,
      createTehzabSale,
      updateTehzabSale,
      updateTehzabSaleNotes,
      deleteTehzabSale,
      createTerminalSale,
      updateTerminalSale,
      deleteTerminalSale,
      createExpense,
      createExpensesBatch,
      updateExpense,
      deleteExpense,
      markBatteryWarrantyOut,
      createBarcodeItem,
      updateBarcodeItem,
      deleteBarcodeItem,
      findBarcodeByCode,
      createCombinedBill,
      deleteCombinedBill,
      deliverCombinedBillCharging,
      findBillByScan,
      restoreShopBackup,
      clearLocalCacheAndResync,
      autoBackupConfig,
      vaultBackups,
      backupRunning,
      updateAutoBackupConfig,
      runManualFirestoreBackup,
      downloadVaultBackupById,
      loadVaultBackupForRestore,
      deleteVaultBackupById,
      localFolderSupported,
      localFolderConnected,
      localFolderNeedsPermission,
      localFolderSyncing,
      localFolderConfig,
      localFolderFiles,
      selectLocalBackupFolder,
      reconnectLocalBackupFolder,
      disconnectLocalBackupFolder,
      updateLocalFolderConfig,
      syncNowToLocalFolder,
      refreshLocalFolderFiles,
      loadLocalFolderBackupForRestore,
      deleteLocalFolderFileByName,
      downloadOfflineHtmlReportNow,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      user,
      authRefreshTick,
      isHydratedSession,
      authLoading,
      profileLoading,
      dataLoading,
      shopProfile,
      lastCloudSyncAt,
      ensureShopProfileReady,
      syncNowFromCloud,
      inventory,
      sales,
      chargingTickets,
      returns,
      tehzabSales,
      terminalSales,
      expenses,
      warrantyClaims,
      barcodeItems,
      combinedBills,
      pendingScannedBarcodes,
      activeReceipt,
      autoPrintReceipt,
      autoBackupConfig,
      vaultBackups,
      backupRunning,
      localFolderSupported,
      localFolderConnected,
      localFolderNeedsPermission,
      localFolderSyncing,
      localFolderConfig,
      localFolderFiles,
      enqueueBarcodeScan,
      consumePendingBarcodeScans,
      logActivity,
      setActiveReceipt,
      clearAutoPrint,
      notify,
      dismissToast,
      findBarcodeByCode,
      findBillByScan,
      clearLocalCacheAndResync,
      updateAutoBackupConfig,
      runManualFirestoreBackup,
      downloadVaultBackupById,
      loadVaultBackupForRestore,
      deleteVaultBackupById,
      selectLocalBackupFolder,
      reconnectLocalBackupFolder,
      disconnectLocalBackupFolder,
      updateLocalFolderConfig,
      syncNowToLocalFolder,
      refreshLocalFolderFiles,
      loadLocalFolderBackupForRestore,
      deleteLocalFolderFileByName,
      downloadOfflineHtmlReportNow,
    ]
  );

  return (
    <ShopContext.Provider value={contextValue}>
      <ActivityLogsContext.Provider value={activityLogs}>
        <ToastContext.Provider value={toastContextValue}>{children}</ToastContext.Provider>
      </ActivityLogsContext.Provider>
    </ShopContext.Provider>
  );
}

export function useShop() {
  const ctx = useContext(ShopContext);
  if (!ctx) throw new Error('useShop must be used within ShopProvider');
  return ctx;
}

export function useToasts() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToasts must be used within ShopProvider');
  return ctx;
}

export function useActivityLogs() {
  return useContext(ActivityLogsContext);
}
