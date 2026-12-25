import React, { createContext, useContext, useEffect, useState, useCallback, useMemo } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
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
  getDocsFromServer,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  serverTimestamp,
  writeBatch,
  runTransaction,
  increment,
  Timestamp,
} from 'firebase/firestore';
import type { SnapshotMetadata } from 'firebase/firestore';
import {
  auth,
  db,
  flushPendingFirestoreWrites,
  getSecondaryFirestoreDb,
  googleProvider,
  handleFirestoreError,
  isFirestoreInternalAssertionError,
  OperationType,
  PRIMARY_FIRESTORE_DATABASE_ID,
  purgeFirestoreLocalCache,
  reconnectFirestoreNetwork,
  recoverFromFirestoreAssertion,
} from '../firebase';
import type {
  ShopProfile,
  InventoryItem,
  BatterySale,
  ChargingBatteryItem,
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
  KhataEntry,
  KhataSourceType,
  KhataStatus,
  KhataPaymentMethod,
  KhataPaymentRecord,
} from '../types/pos';
import {
  FIELD_LIMITS,
  clampNumber,
  ensureValidDate,
  generateDocId,
  generateReceiptNo,
  getTerminalReceiptNo,
  getTodayDateString,
  sanitizeBarcodeCode,
  sanitizeId,
  sanitizeText,
} from '../utils/validation';
import { extractReceiptNoFromScan } from '../utils/qrBill';
import { findMatchingInventoryItem } from '../utils/profit';
import {
  getChargingHandoverSummary,
  getChargingTicketPaymentStatus,
  normalizeChargingTicket,
  resolveChargingBatteries,
} from '../utils/charging';
import { installGlobalErrorCapture, logIncident } from '../utils/diagnostics';
import {
  ALL_RESTORE_SCOPE,
  createVerifiedShopBackup,
  getRollingRecoverySnapshotData,
  parseAndVerifyBackupFile,
  saveRollingRecoverySnapshot,
  type RestoreScopeSelection,
  type ShopBackupFile,
} from '../utils/backup';
import {
  buildSafeProfilePayload,
  countSnapshotRecords,
  mergeAllSourcesIntoPrimaryCloud,
  probeSecondaryShopProfile,
  type CloudMergeResult,
  type MergeableCollectionsSnapshot,
} from '../utils/cloudMerge';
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
  readAllVaultSnapshotsForMerge,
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

type FirestoreSyncStatus = 'idle' | 'syncing' | 'synced' | 'offline' | 'error';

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
  khataEntries?: KhataEntry[];
  emailVerified?: boolean;
}

const PENDING_SIGNUP_STORAGE_KEY = 'al_makka_pending_signup';
const LEGACY_WARM_CACHE_KEY = 'al_makka_pos_warm_v1';
const WARM_CACHE_PREFIX = 'al_makka_pos_warm_v2_';
const LAST_UID_KEY = 'al_makka_last_uid';
const DEVICE_MERGE_DONE_PREFIX = 'al_makka_device_merged_v2_';
// Auto-print is disabled globally — saving a bill opens the Bill Screen with Print & WhatsApp buttons.
function shouldAutoPrintNewBill(): boolean {
  return false;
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

function readWarmCacheForUid(uid: string): WarmCacheSnapshot | null {
  try {
    const raw = localStorage.getItem(getWarmCacheKeyForUid(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WarmCacheSnapshot;
    if (!parsed || parsed.uid !== uid || !parsed.shopProfile || parsed.shopProfile.ownerId !== uid) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function readLegacyWarmCacheForUid(uid: string): WarmCacheSnapshot | null {
  try {
    const raw = localStorage.getItem(LEGACY_WARM_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WarmCacheSnapshot;
    if (!parsed || typeof parsed !== 'object') return null;
    const matchesUid = parsed.uid === uid || (!parsed.uid && parsed.shopProfile?.ownerId === uid);
    if (!matchesUid) return null;
    return parsed;
  } catch {
    return null;
  }
}

function readWarmCache(): WarmCacheSnapshot | null {
  try {
    const lastUid = localStorage.getItem(LAST_UID_KEY);
    if (!lastUid) return null;
    return readWarmCacheForUid(lastUid);
  } catch {
    return null;
  }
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

const KHATA_LOCAL_STORE_PREFIX = 'al_makka_khata_local_v1_';

function isPermissionDeniedError(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  if (code === 'permission-denied') return true;
  const msg = (error instanceof Error ? error.message : String(error || '')).toLowerCase();
  return (
    msg.includes('missing or insufficient permissions') ||
    msg.includes('permission-denied') ||
    msg.includes('permission denied')
  );
}

function reviveTimestamp(value: unknown): Timestamp | undefined {
  if (!value) return undefined;
  if (typeof (value as Timestamp).toMillis === 'function') return value as Timestamp;
  if (typeof value === 'object') {
    const raw = value as { seconds?: number; nanoseconds?: number };
    if (typeof raw.seconds === 'number' && Number.isFinite(raw.seconds)) {
      return new Timestamp(raw.seconds, Number(raw.nanoseconds) || 0);
    }
  }
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    if (Number.isFinite(ms)) return Timestamp.fromMillis(ms);
  }
  return undefined;
}

function readLocalKhataEntries(uid: string): KhataEntry[] {
  try {
    const raw = localStorage.getItem(`${KHATA_LOCAL_STORE_PREFIX}${uid.replace(/[^a-zA-Z0-9_-]/g, '')}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is KhataEntry => Boolean(item && typeof item === 'object' && 'id' in item))
      .filter((item) => !item.ownerId || item.ownerId === uid)
      .map((item) => ({
        ...item,
        ownerId: uid,
        payments: Array.isArray(item.payments) ? item.payments : [],
        createdAt: reviveTimestamp(item.createdAt),
        updatedAt: reviveTimestamp(item.updatedAt),
      }));
  } catch {
    return [];
  }
}

function writeLocalKhataEntries(uid: string, entries: KhataEntry[]) {
  try {
    localStorage.setItem(
      `${KHATA_LOCAL_STORE_PREFIX}${uid.replace(/[^a-zA-Z0-9_-]/g, '')}`,
      JSON.stringify(entries)
    );
  } catch {
    // Ignore storage quota errors silently
  }
}

const KHATA_DISMISSED_PREFIX = 'al_makka_khata_dismissed_v1_';

function readDismissedKhataBillIds(uid: string): Set<string> {
  try {
    const raw = localStorage.getItem(`${KHATA_DISMISSED_PREFIX}${uid.replace(/[^a-zA-Z0-9_-]/g, '')}`);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function addDismissedKhataBillId(uid: string, billId: string) {
  if (!billId) return;
  try {
    const set = readDismissedKhataBillIds(uid);
    set.add(billId);
    const trimmed = Array.from(set).slice(-500);
    localStorage.setItem(
      `${KHATA_DISMISSED_PREFIX}${uid.replace(/[^a-zA-Z0-9_-]/g, '')}`,
      JSON.stringify(trimmed)
    );
  } catch {
    // Ignore storage quota errors silently
  }
}

function removeDismissedKhataBillId(uid: string, billId: string) {
  if (!billId) return;
  try {
    const set = readDismissedKhataBillIds(uid);
    if (!set.delete(billId)) return;
    localStorage.setItem(
      `${KHATA_DISMISSED_PREFIX}${uid.replace(/[^a-zA-Z0-9_-]/g, '')}`,
      JSON.stringify(Array.from(set))
    );
  } catch {
    // Ignore storage quota errors silently
  }
}

function normalizeKhataCustomerKey(name: string, mobile: string): string {
  return `${String(name || '').trim().toLowerCase().replace(/\s+/g, ' ')}|${String(mobile || '').replace(/\D/g, '')}`;
}

function parseTimestampMs(value: unknown): number {
  if (!value) return 0;
  if (typeof (value as Timestamp).toMillis === 'function') {
    const ms = (value as Timestamp).toMillis();
    return Number.isFinite(ms) ? ms : 0;
  }
  if (typeof value === 'object') {
    const raw = value as { seconds?: number; nanoseconds?: number };
    if (typeof raw.seconds === 'number' && Number.isFinite(raw.seconds)) {
      return raw.seconds * 1000 + Math.floor((Number(raw.nanoseconds) || 0) / 1e6);
    }
  }
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : 0;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  return 0;
}

function parseDocIdTimestampMs(id?: string): number {
  if (!id || typeof id !== 'string') return 0;
  const parts = id.split('_');
  if (parts.length < 2) return 0;
  const rawTs = parts[1];
  if (!/^[a-z0-9]{6,12}$/i.test(rawTs)) return 0;
  const ms = parseInt(rawTs, 36);
  // Sanity-check between 2020-01-01 and 2100-01-01 so arbitrary IDs never masquerade as timestamps
  if (!Number.isFinite(ms) || ms < 1577836800000 || ms > 4102444800000) return 0;
  return ms;
}

function normalizeInventoryDoc(id: string, raw: Record<string, unknown>): InventoryItem {
  const num = (v: unknown, fallback = 0) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  };
  const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v : v == null ? fallback : String(v));
  return {
    id,
    ownerId: str(raw.ownerId),
    batteryName: str(raw.batteryName, 'Shop Item').trim() || 'Shop Item',
    brand: str(raw.brand),
    capacityAh: str(raw.capacityAh, '-').trim() || '-',
    voltage: str(raw.voltage, '-').trim() || '-',
    purchasePrice: Math.max(0, num(raw.purchasePrice, 0)),
    sellingPrice: Math.max(0, num(raw.sellingPrice, 0)),
    quantity: Math.max(0, Math.round(num(raw.quantity, 0))),
    minStockAlert: Math.max(0, Math.round(num(raw.minStockAlert, 0))),
    warrantyDefault: str(raw.warrantyDefault),
    notes: str(raw.notes),
    createdAt: (raw.createdAt as Timestamp | undefined) ?? undefined,
    updatedAt: (raw.updatedAt as Timestamp | undefined) ?? undefined,
  };
}

function sortByCreatedAtDesc<T extends { id?: string; createdAt?: Timestamp; updatedAt?: Timestamp }>(
  items: T[]
): T[] {
  return [...items].sort((a, b) => {
    const aMs =
      parseTimestampMs(a.createdAt) ||
      parseTimestampMs(a.updatedAt) ||
      parseDocIdTimestampMs(a.id);
    const bMs =
      parseTimestampMs(b.createdAt) ||
      parseTimestampMs(b.updatedAt) ||
      parseDocIdTimestampMs(b.id);
    return bMs - aMs;
  });
}

interface ShopContextValue {
  user: User | null;
  isHydratedSession: boolean;
  authLoading: boolean;
  profileLoading: boolean;
  dataLoading: boolean;
  firestoreSyncStatus: FirestoreSyncStatus;
  firestoreSyncError: string | null;
  cloudDatabaseId: string;
  lastCloudSyncAt: string | null;
  mergeInProgress: boolean;
  lastMergeSummary: string | null;
  retryFirestoreSync: () => Promise<void>;
  syncAndMergeAllData: (options?: { manual?: boolean }) => Promise<CloudMergeResult | null>;
  shopProfile: ShopProfile | null;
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
  khataEntries: KhataEntry[];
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
  receiptInitialTab: 'preview' | 'whatsapp';
  setActiveReceipt: (
    r: ReceiptData | null,
    autoPrint?: boolean,
    initialTab?: 'preview' | 'whatsapp'
  ) => void;
  clearAutoPrint: () => void;
  clearReceiptInitialTab: () => void;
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
    serialNumber?: string;
    batteries?: ChargingBatteryItem[];
    amount: number;
    paymentStatus: PaymentStatus;
    paidCash?: number;
    paidBank?: number;
    paidScrap?: number;
    notes: string;
  }) => Promise<ChargingTicket>;
  markChargingReady: (id: string) => Promise<void>;
  deliverChargingTicket: (
    id: string,
    batteryId?: string,
    batteryPaymentStatus?: PaymentStatus
  ) => Promise<void>;
  undoChargingBatteryHandover: (id: string, batteryId: string) => Promise<void>;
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
      quantity: number;
      unitPrice: number;
      totalAmount: number;
      notes?: string;
    }
  ) => Promise<void>;
  updateTehzabSaleNotes: (id: string, notes: string) => Promise<void>;
  deleteTehzabSale: (id: string) => Promise<void>;
  // Customer Khata (Credit / Udhar Ledger)
  createKhataEntry: (input: {
    billDate?: string;
    customerName: string;
    mobileNumber?: string;
    sourceType: KhataSourceType;
    linkedDocId?: string;
    linkedReceiptNo?: string;
    itemSummary: string;
    totalAmount: number;
    paidAmount?: number;
    initialMethod?: KhataPaymentMethod;
    notes?: string;
    receiptNo?: string;
    openReceipt?: boolean;
  }) => Promise<KhataEntry>;
  recordKhataPayment: (input: {
    khataId: string;
    amount: number;
    method?: KhataPaymentMethod;
    date?: string;
    note?: string;
  }) => Promise<KhataEntry | null>;
  clearKhataEntry: (khataId: string, options?: { method?: KhataPaymentMethod; date?: string; note?: string }) => Promise<void>;
  settleCustomerKhata: (input: {
    customerKey: string;
    amount: number;
    method?: KhataPaymentMethod;
    date?: string;
    note?: string;
  }) => Promise<{ settledCount: number; appliedAmount: number }>;
  updateKhataEntry: (
    khataId: string,
    input: {
      customerName?: string;
      mobileNumber?: string;
      itemSummary?: string;
      notes?: string;
      totalAmount?: number;
      paidAmount?: number;
      billDate?: string;
    }
  ) => Promise<void>;
  deleteKhataEntry: (khataId: string) => Promise<void>;
  syncUnpaidBillsToKhata: (options?: { silent?: boolean }) => Promise<number>;
  // Terminal Sales
  createTerminalSale: (input: {
    terminalName: string;
    price: number;
    quantity: number;
    saleDate?: string;
  }) => Promise<TerminalSale>;
  updateTerminalSale: (
    id: string,
    input: {
      terminalName: string;
      price: number;
      quantity: number;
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
  clearLocalCacheAndResync: () => Promise<void>;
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
const WARM_CACHE_MAX_INVENTORY = 1000;

export function ShopProvider({ children }: { children: React.ReactNode }) {
  const initialWarm = useMemo(() => readWarmCache(), []);

  const [user, setUser] = useState<User | null>(null);
  const [authRefreshTick, setAuthRefreshTick] = useState(0);
  const [authLoading, setAuthLoading] = useState(true);
  const [profileLoading, setProfileLoading] = useState(false);
  const [dataLoading, setDataLoading] = useState(false);
  const [firestoreSyncStatus, setFirestoreSyncStatus] = useState<FirestoreSyncStatus>('idle');
  const [firestoreSyncError, setFirestoreSyncError] = useState<string | null>(null);
  const [lastCloudSyncAt, setLastCloudSyncAt] = useState<string | null>(null);
  const [mergeInProgress, setMergeInProgress] = useState(false);
  const [lastMergeSummary, setLastMergeSummary] = useState<string | null>(null);
  const mergeInFlightRef = React.useRef(false);
  const preMergeLocalSnapRef = React.useRef<{ uid: string; snap: MergeableCollectionsSnapshot | null }>({
    uid: initialWarm?.uid ?? '',
    snap: initialWarm ?? null,
  });

  // Instant frame-0 hydration from previous verified session cache (cleared strictly on sign-out / UID switch)
  const [shopProfile, setShopProfile] = useState<ShopProfile | null>(
    initialWarm?.shopProfile ?? null
  );
  const [inventory, setInventory] = useState<InventoryItem[]>(() =>
    sortByCreatedAtDesc(
      (initialWarm?.inventory ?? []).map((item) =>
        normalizeInventoryDoc(item.id, item as unknown as Record<string, unknown>)
      )
    )
  );
  const [sales, setSales] = useState<BatterySale[]>(initialWarm?.sales ?? []);
  const [chargingTickets, setChargingTickets] = useState<ChargingTicket[]>(() =>
    sortByCreatedAtDesc(
      (initialWarm?.chargingTickets ?? []).map((item) =>
        normalizeChargingTicket(item.id, item as unknown as Record<string, unknown>)
      )
    )
  );
  const chargingTicketsRef = React.useRef<ChargingTicket[]>(chargingTickets);
  chargingTicketsRef.current = chargingTickets;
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
  const combinedBillsRef = React.useRef<CombinedBill[]>(combinedBills);
  combinedBillsRef.current = combinedBills;
  const [khataEntries, setKhataEntries] = useState<KhataEntry[]>(() => {
    const uid = initialWarm?.uid;
    const local = uid ? readLocalKhataEntries(uid) : [];
    const warm = initialWarm?.khataEntries ?? [];
    if (local.length === 0) return warm;
    const byId = new Map<string, KhataEntry>();
    for (const k of warm) byId.set(k.id, k);
    for (const k of local) byId.set(k.id, k);
    return sortByCreatedAtDesc(Array.from(byId.values()));
  });
  const khataEntriesRef = React.useRef<KhataEntry[]>(khataEntries);
  khataEntriesRef.current = khataEntries;
  const khataRulesWarnedRef = React.useRef(false);
  const khataCloudDeniedRef = React.useRef(false);
  const khataLocalUploadedRef = React.useRef<Set<string>>(new Set());
  const [pendingScannedBarcodes, setPendingScannedBarcodes] = useState<ShopBarcodeItem[]>([]);
  const pendingScannedRef = React.useRef<ShopBarcodeItem[]>([]);
  const [activityLogs, setActivityLogs] = useState<ShopActivityLog[]>([]);
  const lastLogDedupRef = React.useRef<{ key: string; ts: number }>({ key: '', ts: 0 });

  const [activeReceipt, setActiveReceiptState] = useState<ReceiptData | null>(null);
  const [autoPrintReceipt, setAutoPrintReceipt] = useState(false);
  const [receiptInitialTab, setReceiptInitialTab] = useState<'preview' | 'whatsapp'>('preview');
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [fatalError, setFatalError] = useState<Error | null>(null);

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
  const observedAuthUidRef = React.useRef<string | null>(initialWarm?.uid ?? null);
  const syncAndMergeRef = React.useRef<((options?: { manual?: boolean }) => Promise<CloudMergeResult | null>) | null>(null);
  const syncGenerationRef = React.useRef(0);
  const syncMetadataRef = React.useRef(
    new Map<string, { fromCache: boolean; hasPendingWrites: boolean }>()
  );
  const syncErrorsRef = React.useRef(new Map<string, string>());

  const clearAccountScopedState = useCallback((preserveWarmCaches = false) => {
    syncGenerationRef.current += 1;
    localFolderWorkerRef.current?.stop();
    localFolderWorkerRef.current = null;
    localDirHandleRef.current = null;
    pendingScannedRef.current = [];
    syncMetadataRef.current.clear();
    syncErrorsRef.current.clear();
    khataRulesWarnedRef.current = false;
    khataCloudDeniedRef.current = false;
    khataLocalUploadedRef.current.clear();
    if (!preserveWarmCaches) {
      writeWarmCache(null);
    }
    setLocalFolderConnected(false);
    setLocalFolderNeedsPermission(false);
    setLocalFolderSyncing(false);
    setLocalFolderFiles([]);
    setLocalFolderConfig({ ...DEFAULT_LOCAL_FOLDER_CONFIG });
    setAutoBackupConfig({ ...DEFAULT_AUTO_BACKUP_CONFIG });
    setVaultBackups([]);
    setBackupRunning(false);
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
    setKhataEntries([]);
    setActivityLogs([]);
    setPendingScannedBarcodes([]);
    setActiveReceiptState(null);
    setAutoPrintReceipt(false);
    setReceiptInitialTab('preview');
    setToasts([]);
    setFirestoreSyncStatus('idle');
    setFirestoreSyncError(null);
  }, []);

  const reportSyncSnapshot = useCallback(
    (key: string, metadata: SnapshotMetadata, generation: number) => {
      if (generation !== syncGenerationRef.current) return;
      syncMetadataRef.current.set(key, {
        fromCache: metadata.fromCache,
        hasPendingWrites: metadata.hasPendingWrites,
      });
      syncErrorsRef.current.delete(key);
      if (!metadata.fromCache) syncErrorsRef.current.delete('manual-retry');
      const errors = Array.from(syncErrorsRef.current.values());
      setFirestoreSyncError(errors.length > 0 ? errors.join(' · ') : null);
      if (errors.length > 0) {
        setFirestoreSyncStatus('error');
      } else if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setFirestoreSyncStatus('offline');
      } else {
        const snapshots = Array.from(syncMetadataRef.current.values());
        const syncedNow =
          snapshots.length >= 11 &&
          !snapshots.some((item) => item.fromCache || item.hasPendingWrites);
        setFirestoreSyncStatus(syncedNow ? 'synced' : 'syncing');
        if (syncedNow) {
          setLastCloudSyncAt(new Date().toISOString());
        }
      }
    },
    []
  );

  const reportSyncError = useCallback((key: string, error: unknown, generation: number) => {
    if (generation !== syncGenerationRef.current) return;
    syncErrorsRef.current.set(
      key,
      error instanceof Error ? error.message : String(error || 'Firestore sync failed.')
    );
    setFirestoreSyncError(Array.from(syncErrorsRef.current.values()).join(' · '));
    setFirestoreSyncStatus('error');
  }, []);

  const serverRefreshInFlightRef = React.useRef(false);
  const lastServerRefreshTsRef = React.useRef(0);

  const refreshLiveServerState = useCallback(async (force = false) => {
    const activeUser = auth.currentUser;
    if (!activeUser || !activeUser.emailVerified) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    if (serverRefreshInFlightRef.current) return;
    const now = Date.now();
    if (!force && now - lastServerRefreshTsRef.current < 10000) return;

    serverRefreshInFlightRef.current = true;
    lastServerRefreshTsRef.current = now;
    const uid = activeUser.uid;
    const gen = syncGenerationRef.current;

    try {
      const fetchSub = (name: string) =>
        getDocsFromServer(query(collection(db, `shops/${uid}/${name}`), where('ownerId', '==', uid)));

      const [chgRes, invRes, salesRes, tzbRes, trmRes, cbRes, retRes, expRes, wcRes, bcRes, khRes] =
        await Promise.allSettled([
          fetchSub('charging'),
          fetchSub('inventory'),
          fetchSub('sales'),
          fetchSub('tehzabSales'),
          fetchSub('terminalSales'),
          fetchSub('combinedBills'),
          fetchSub('returns'),
          fetchSub('expenses'),
          fetchSub('warrantyClaims'),
          fetchSub('barcodeItems'),
          khataCloudDeniedRef.current ? Promise.reject(new Error('skipped')) : fetchSub('khata'),
        ]);

      if (gen !== syncGenerationRef.current || auth.currentUser?.uid !== uid) return;

      if (chgRes.status === 'fulfilled') {
        setChargingTickets(
          sortByCreatedAtDesc(
            chgRes.value.docs.map((d) =>
              normalizeChargingTicket(d.id, d.data() as Record<string, unknown>)
            )
          )
        );
      }
      if (invRes.status === 'fulfilled') {
        setInventory(
          sortByCreatedAtDesc(
            invRes.value.docs.map((d) =>
              normalizeInventoryDoc(d.id, d.data() as Record<string, unknown>)
            )
          )
        );
      }
      if (salesRes.status === 'fulfilled') {
        setSales(
          sortByCreatedAtDesc(
            salesRes.value.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<BatterySale, 'id'>),
            }))
          )
        );
      }
      if (tzbRes.status === 'fulfilled') {
        setTehzabSales(
          sortByCreatedAtDesc(
            tzbRes.value.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<TehzabSale, 'id'>),
            }))
          )
        );
      }
      if (trmRes.status === 'fulfilled') {
        setTerminalSales(
          sortByCreatedAtDesc(
            trmRes.value.docs.map((d) => {
              const data = d.data() as Partial<TerminalSale>;
              const quantity = Math.max(1, Math.round(Number(data.quantity) || 1));
              return {
                id: d.id,
                ...data,
                ownerId: data.ownerId || uid,
                saleDate: data.saleDate || getTodayDateString(),
                terminalName: data.terminalName || 'Terminal',
                price: Number(data.price) || Number(data.unitPrice) * quantity || 0,
                receiptNo: data.receiptNo || getTerminalReceiptNo({ id: d.id }),
                quantity,
                unitPrice: Number(data.unitPrice) || Number(data.price) / quantity || 0,
                customerName: data.customerName || 'Walk-in Customer',
                mobileNumber: data.mobileNumber || '',
                notes: data.notes || '',
              };
            })
          )
        );
      }
      if (cbRes.status === 'fulfilled') {
        setCombinedBills(
          sortByCreatedAtDesc(
            cbRes.value.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<CombinedBill, 'id'>),
            }))
          )
        );
      }
      if (retRes.status === 'fulfilled') {
        setReturns(
          sortByCreatedAtDesc(
            retRes.value.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<BatteryReturn, 'id'>),
            }))
          )
        );
      }
      if (expRes.status === 'fulfilled') {
        setExpenses(
          sortByCreatedAtDesc(
            expRes.value.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<ShopExpense, 'id'>),
            }))
          )
        );
      }
      if (wcRes.status === 'fulfilled') {
        setWarrantyClaims(
          sortByCreatedAtDesc(
            wcRes.value.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<WarrantyClaim, 'id'>),
            }))
          )
        );
      }
      if (bcRes.status === 'fulfilled') {
        setBarcodeItems(
          sortByCreatedAtDesc(
            bcRes.value.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<ShopBarcodeItem, 'id'>),
            }))
          )
        );
      }
      if (khRes.status === 'fulfilled') {
        const cloudItems = khRes.value.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<KhataEntry, 'id'>),
        }));
        const cloudIds = new Set(cloudItems.map((k) => k.id));
        const unsyncedLocal = readLocalKhataEntries(uid).filter((k) => !cloudIds.has(k.id));
        const merged = sortByCreatedAtDesc([...cloudItems, ...unsyncedLocal]);
        setKhataEntries(merged);
        writeLocalKhataEntries(uid, merged);
      }

      if (chgRes.status === 'fulfilled') {
        setLastCloudSyncAt(new Date().toISOString());
        if (syncErrorsRef.current.size === 0) {
          setFirestoreSyncStatus('synced');
        }
      }
    } finally {
      serverRefreshInFlightRef.current = false;
    }
  }, []);

  const retryFirestoreSync = useCallback(async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setFirestoreSyncStatus('offline');
      setFirestoreSyncError('This device is offline. Pending writes will retry when internet returns.');
      return;
    }
    setFirestoreSyncStatus('syncing');
    try {
      await reconnectFirestoreNetwork();
      await flushPendingFirestoreWrites(5000).catch(() => {});
      await refreshLiveServerState(true);
      syncErrorsRef.current.delete('manual-retry');
      const errors = Array.from(syncErrorsRef.current.values());
      setFirestoreSyncError(errors.length > 0 ? errors.join(' · ') : null);
      setFirestoreSyncStatus(errors.length > 0 ? 'error' : 'synced');
    } catch (error) {
      reportSyncError('manual-retry', error, syncGenerationRef.current);
    }
  }, [reportSyncError, refreshLiveServerState]);

  if (fatalError) {
    throw fatalError;
  }

  // Trust verified warm cache while Firebase Auth restores IndexedDB session asynchronously,
  // preventing the Login/Auth screen from flashing on every page refresh.
  // Once authLoading finishes, if the user is signed out, AuthScreen is shown immediately.
  const isHydratedSession = Boolean(
    initialWarm &&
      authLoading &&
      shopProfile?.ownerId === initialWarm.uid &&
      initialWarm.emailVerified !== false
  );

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

      if (isFirestoreInternalAssertionError(error)) {
        const reloading = recoverFromFirestoreAssertion();
        console.warn('Firestore internal assertion detected; triggering clean recovery.', rawMsg);
        setFirestoreSyncStatus('syncing');
        if (!reloading) {
          const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          setToasts((prev) => [
            ...prev.slice(-2),
            {
              id,
              type: 'info',
              message: 'Database connection refresh zaroori hai — please page ko ek dafa reload karein.',
            },
          ]);
        }
        return;
      }

      if (isTransientOffline) {
        console.warn(`Firestore offline/retry (${operationType} ${path ?? ''}): ${rawMsg}`);
        setFirestoreSyncStatus(isBrowserOffline ? 'offline' : 'syncing');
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

      syncErrorsRef.current.set(`op_${operationType}`, rawMsg.slice(0, 140));
      setFirestoreSyncError(Array.from(syncErrorsRef.current.values()).join(' · '));
      setFirestoreSyncStatus('error');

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

  // Install global uncaught runtime error capture & auto-reconnect Firestore + refresh auth token
  // on network recovery and mobile PWA foreground resume (visibilitychange / pageshow)
  useEffect(() => {
    installGlobalErrorCapture(() => auth.currentUser?.uid ?? null);

    let lastReconnectTs = 0;
    const handleSyncResume = (forceTokenRefresh = false) => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const now = Date.now();
      if (!forceTokenRefresh && now - lastReconnectTs < 4000) return;
      lastReconnectTs = now;
      if (auth.currentUser) setFirestoreSyncStatus('syncing');

      void reconnectFirestoreNetwork()
        .then(() => flushPendingFirestoreWrites(5000).catch(() => {}))
        .then(() => {
          if (auth.currentUser && auth.currentUser.emailVerified) {
            void refreshLiveServerState(forceTokenRefresh);
            void syncAndMergeRef.current?.({ manual: false });
          }
        })
        .catch((error) => {
          console.warn('Firestore network recovery failed; writes will retry on reconnect.', error);
        });

      if (auth.currentUser) {
        void auth.currentUser.getIdToken(forceTokenRefresh).catch(() => {
          // Silently retry on next Firestore call
        });
      }
    };

    const handleOffline = () => setFirestoreSyncStatus('offline');
    const handleOnlineRecovery = () => handleSyncResume(true);
    const handleVisibilityRecovery = () => {
      if (document.visibilityState === 'visible') {
        handleSyncResume(false);
      }
    };
    const handlePageShow = (ev: PageTransitionEvent) => {
      if (ev.persisted) {
        handleSyncResume(true);
      }
    };

    window.addEventListener('online', handleOnlineRecovery);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibilityRecovery);
    window.addEventListener('pageshow', handlePageShow);
    return () => {
      window.removeEventListener('online', handleOnlineRecovery);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibilityRecovery);
      window.removeEventListener('pageshow', handlePageShow);
    };
  }, [refreshLiveServerState]);

  const resolveActiveUser = useCallback(async (): Promise<User> => {
    if (auth.currentUser) return auth.currentUser;
    await auth.authStateReady();
    if (auth.currentUser) return auth.currentUser;
    throw new Error('Not authenticated');
  }, []);

  const setActiveReceipt = useCallback(
    (
      r: ReceiptData | null,
      autoPrint = false,
      initialTab: 'preview' | 'whatsapp' = 'preview'
    ) => {
      setActiveReceiptState(r);
      setAutoPrintReceipt(Boolean(r && autoPrint));
      setReceiptInitialTab(r ? initialTab : 'preview');
    },
    []
  );

  const clearAutoPrint = useCallback(() => {
    setAutoPrintReceipt(false);
  }, []);

  const clearReceiptInitialTab = useCallback(() => {
    setReceiptInitialTab('preview');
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
  // Protected so an empty transient snapshot never overwrites populated recovery snapshots before merge completes.
  useEffect(() => {
    if (!user || !user.emailVerified || !shopProfile) return;
    if (shopProfile.ownerId !== user.uid) return;
    if (mergeInProgress) return;
    const uid = user.uid;
    let idleId: number | null = null;
    const timer = window.setTimeout(() => {
      const flush = () => {
        const snap: WarmCacheSnapshot = {
          uid,
          shopProfile,
          inventory: inventory.slice(0, WARM_CACHE_MAX_INVENTORY),
          sales: sales.slice(0, WARM_CACHE_MAX_ITEMS),
          chargingTickets: chargingTickets.slice(0, WARM_CACHE_MAX_ITEMS),
          returns: returns.slice(0, WARM_CACHE_MAX_ITEMS),
          tehzabSales: tehzabSales.slice(0, WARM_CACHE_MAX_ITEMS),
          terminalSales: terminalSales.slice(0, WARM_CACHE_MAX_ITEMS),
          expenses: expenses.slice(0, WARM_CACHE_MAX_ITEMS),
          warrantyClaims: warrantyClaims.slice(0, WARM_CACHE_MAX_ITEMS),
          barcodeItems: barcodeItems.slice(0, WARM_CACHE_MAX_ITEMS),
          combinedBills: combinedBills.slice(0, WARM_CACHE_MAX_ITEMS),
          khataEntries: khataEntries.slice(0, WARM_CACHE_MAX_ITEMS),
          emailVerified: true,
        };
        saveRollingRecoverySnapshot(uid, snap);
        const snapCount = countSnapshotRecords(snap);
        const existingWarm = readWarmCacheForUid(uid);
        const existingWarmCount = countSnapshotRecords(existingWarm);
        const pendingMergeFirstRun = (() => {
          try {
            return !localStorage.getItem(`${DEVICE_MERGE_DONE_PREFIX}${uid}`);
          } catch {
            return false;
          }
        })();
        if (snapCount > 0 || existingWarmCount === 0 || !pendingMergeFirstRun) {
          writeWarmCache(snap);
        }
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
    mergeInProgress,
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
    khataEntries,
  ]);

  // 1. Auth state observer + mobile PWA Google redirect completion
  useEffect(() => {
    void getRedirectResult(auth).catch((error) => {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code || '')
          : '';
      if (code && code !== 'auth/no-current-user') {
        console.warn('Google redirect sign-in notice:', code);
      }
    });

    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      const prevUid = observedAuthUidRef.current;
      const nextUid = firebaseUser?.uid ?? null;
      if (prevUid !== nextUid) {
        observedAuthUidRef.current = nextUid;
        if (nextUid) {
          // Capture any cached offline records from this device before listeners replace them
          const warm = readWarmCacheForUid(nextUid);
          const rolling = getRollingRecoverySnapshotData<MergeableCollectionsSnapshot>(nextUid);
          preMergeLocalSnapRef.current = {
            uid: nextUid,
            snap: warm || rolling || null,
          };
          // Only preserve warm cache if booting directly from cold state (prevUid === null)
          clearAccountScopedState(prevUid === null);
          if (warm) {
            setShopProfile(warm.shopProfile);
            setInventory(
              sortByCreatedAtDesc(
                (warm.inventory ?? []).map((item) =>
                  normalizeInventoryDoc(item.id, item as unknown as Record<string, unknown>)
                )
              )
            );
            setSales(warm.sales);
            setChargingTickets(
              sortByCreatedAtDesc(
                (warm.chargingTickets ?? []).map((item) =>
                  normalizeChargingTicket(item.id, item as unknown as Record<string, unknown>)
                )
              )
            );
            setReturns(warm.returns);
            setTehzabSales(warm.tehzabSales);
            setTerminalSales(warm.terminalSales ?? []);
            setExpenses(warm.expenses ?? []);
            setWarrantyClaims(warm.warrantyClaims ?? []);
            setBarcodeItems(warm.barcodeItems ?? []);
            setCombinedBills(warm.combinedBills ?? []);
            const localKhata = readLocalKhataEntries(nextUid);
            const mergedKhataMap = new Map<string, KhataEntry>();
            for (const k of warm.khataEntries ?? []) mergedKhataMap.set(k.id, k);
            for (const k of localKhata) mergedKhataMap.set(k.id, k);
            setKhataEntries(sortByCreatedAtDesc(Array.from(mergedKhataMap.values())));
          } else {
            const localKhata = readLocalKhataEntries(nextUid);
            if (localKhata.length > 0) {
              setKhataEntries(sortByCreatedAtDesc(localKhata));
            }
          }
        } else {
          preMergeLocalSnapRef.current = { uid: '', snap: null };
          clearAccountScopedState(false);
        }
      }
      setUser(firebaseUser);
      setAuthLoading(false);
      if (firebaseUser) {
        setLocalFolderConfig(getLocalFolderBackupConfig(firebaseUser.uid));
      }
    });
    return () => unsub();
  }, [clearAccountScopedState]);

  // 2. Load shop profile from authoritative server (auto-migrating from legacy DB if present)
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

    const handleMissingProfile = async () => {
      // Check secondary/legacy DB cache AND local warm/recovery/vault snapshots before showing setup screen
      const legacyProfile = await probeSecondaryShopProfile(
        getSecondaryFirestoreDb(),
        user.uid
      );
      const vaultProfiles = !legacyProfile
        ? await readAllVaultSnapshotsForMerge(user.uid).catch(() => [])
        : [];
      const fallbackRecoveredProfile =
        legacyProfile ||
        preMergeLocalSnapRef.current.snap?.shopProfile ||
        readWarmCacheForUid(user.uid)?.shopProfile ||
        getRollingRecoverySnapshotData<MergeableCollectionsSnapshot>(user.uid)?.shopProfile ||
        vaultProfiles.map((v) => v.shopProfile).find(Boolean) ||
        null;

      if (fallbackRecoveredProfile && (!fallbackRecoveredProfile.ownerId || fallbackRecoveredProfile.ownerId === user.uid)) {
        const migratedPayload = buildSafeProfilePayload(
          user.uid,
          fallbackRecoveredProfile,
          user.email || '',
          user.displayName || 'Shop Owner'
        );
        await setDoc(profileRef, migratedPayload);
        const freshMigrated = await getDocFromServer(profileRef).catch(() => getDoc(profileRef));
        if (!cancelled && freshMigrated.exists()) {
          setShopProfile(freshMigrated.data() as ShopProfile);
          setProfileLoading(false);
          return;
        }
      }

      const rawPending = localStorage.getItem(PENDING_SIGNUP_STORAGE_KEY);
      if (rawPending) {
        try {
          const parsed = JSON.parse(rawPending) as PendingSignupMeta & { uid?: string };
          if (!parsed.uid || parsed.uid === user.uid) {
            const newProfile = buildSafeProfilePayload(
              user.uid,
              {
                shopName: parsed.shopName || 'Al Makka Battery',
                username: parsed.username || user.displayName || 'Shop Owner',
                phone: parsed.phone || '',
                address: parsed.address || '',
              },
              user.email || '',
              user.displayName || 'Shop Owner'
            );
            await setDoc(profileRef, newProfile);
            localStorage.removeItem(PENDING_SIGNUP_STORAGE_KEY);
            const fresh = await getDoc(profileRef);
            if (!cancelled && fresh.exists()) {
              setShopProfile(fresh.data() as ShopProfile);
            }
            if (!cancelled) setProfileLoading(false);
            return;
          }
        } catch {
          localStorage.removeItem(PENDING_SIGNUP_STORAGE_KEY);
        }
      }
      if (!cancelled) setShopProfile(null);
    };

    const loadOrAutoCreateProfile = async () => {
      try {
        const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
        const snap = isOnline
          ? await getDocFromServer(profileRef).catch(() => getDoc(profileRef))
          : await getDoc(profileRef);
        if (cancelled) return;
        if (snap.exists()) {
          setShopProfile(snap.data() as ShopProfile);
        } else if (isOnline) {
          await handleMissingProfile();
        } else {
          // Offline without server response: fall back to warm profile if same UID
          if (!hasWarmForUid) {
            await handleMissingProfile();
          }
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
          // Attach a resilient live listener so the profile loads automatically as soon as
          // Firestore connects (or from IndexedDB cache), without throwing an offline crash.
          fallbackUnsub = onSnapshot(
            profileRef,
            (snap) => {
              if (cancelled) return;
              if (snap.exists()) {
                setShopProfile(snap.data() as ShopProfile);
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
  }, [user, authRefreshTick, captureFirestoreError]);

  // 3. Real-time Firestore subscriptions (served instantly from IndexedDB persistent cache + live sync)
  useEffect(() => {
    if (!user || !user.emailVerified || !shopProfile || shopProfile.ownerId !== user.uid) {
      setDataLoading(false);
      setFirestoreSyncStatus('idle');
      return;
    }

    setDataLoading(false);
    const uid = user.uid;
    const generation = ++syncGenerationRef.current;
    syncMetadataRef.current.clear();
    syncErrorsRef.current.clear();
    setFirestoreSyncError(null);
    setFirestoreSyncStatus(
      typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'syncing'
    );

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
    const khataPath = `shops/${uid}/khata`;
    const logsPath = `shops/${uid}/activityLogs`;

    const unsubProfile = onSnapshot(
      doc(db, 'shops', uid),
      { includeMetadataChanges: true },
      (snap) => {
        reportSyncSnapshot('profile', snap.metadata, generation);
        if (snap.exists()) {
          setShopProfile(snap.data() as ShopProfile);
        }
      },
      (error) => {
        reportSyncError('profile', error, generation);
        captureFirestoreError(error, OperationType.GET, `shops/${uid}`);
      }
    );

    const unsubInv = onSnapshot(
      query(collection(db, invPath), where('ownerId', '==', uid)),
      { includeMetadataChanges: true },
      (snapshot) => {
        reportSyncSnapshot('inventory', snapshot.metadata, generation);
        const items = snapshot.docs.map((d) =>
          normalizeInventoryDoc(d.id, d.data() as Record<string, unknown>)
        );
        setInventory(sortByCreatedAtDesc(items));
      },
      (error) => {
        reportSyncError('inventory', error, generation);
        captureFirestoreError(error, OperationType.LIST, invPath);
      }
    );

    const unsubSales = onSnapshot(
      query(collection(db, salesPath), where('ownerId', '==', uid)),
      { includeMetadataChanges: true },
      (snapshot) => {
        reportSyncSnapshot('sales', snapshot.metadata, generation);
        const items = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<BatterySale, 'id'>),
        }));
        setSales(sortByCreatedAtDesc(items));
      },
      (error) => {
        reportSyncError('sales', error, generation);
        captureFirestoreError(error, OperationType.LIST, salesPath);
      }
    );

    const unsubChg = onSnapshot(
      query(collection(db, chgPath), where('ownerId', '==', uid)),
      { includeMetadataChanges: true },
      (snapshot) => {
        reportSyncSnapshot('charging', snapshot.metadata, generation);
        const items = snapshot.docs.map((d) =>
          normalizeChargingTicket(d.id, d.data() as Record<string, unknown>)
        );
        setChargingTickets(sortByCreatedAtDesc(items));
      },
      (error) => {
        reportSyncError('charging', error, generation);
        captureFirestoreError(error, OperationType.LIST, chgPath);
      }
    );

    const unsubRet = onSnapshot(
      query(collection(db, retPath), where('ownerId', '==', uid)),
      { includeMetadataChanges: true },
      (snapshot) => {
        reportSyncSnapshot('returns', snapshot.metadata, generation);
        const items = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<BatteryReturn, 'id'>),
        }));
        setReturns(sortByCreatedAtDesc(items));
      },
      (error) => {
        reportSyncError('returns', error, generation);
        captureFirestoreError(error, OperationType.LIST, retPath);
      }
    );

    const unsubTzb = onSnapshot(
      query(collection(db, tzbPath), where('ownerId', '==', uid)),
      { includeMetadataChanges: true },
      (snapshot) => {
        reportSyncSnapshot('tehzab', snapshot.metadata, generation);
        const items = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<TehzabSale, 'id'>),
        }));
        setTehzabSales(sortByCreatedAtDesc(items));
      },
      (error) => {
        reportSyncError('tehzab', error, generation);
        captureFirestoreError(error, OperationType.LIST, tzbPath);
      }
    );

    const unsubTerm = onSnapshot(
      query(collection(db, termPath), where('ownerId', '==', uid)),
      { includeMetadataChanges: true },
      (snapshot) => {
        reportSyncSnapshot('terminal', snapshot.metadata, generation);
        const items = snapshot.docs.map((d) => {
          const data = d.data() as Partial<TerminalSale>;
          const quantity = Math.max(1, Math.round(Number(data.quantity) || 1));
          return {
            id: d.id,
            ...data,
            ownerId: data.ownerId || uid,
            saleDate: data.saleDate || getTodayDateString(),
            terminalName: data.terminalName || 'Terminal',
            price: Number(data.price) || Number(data.unitPrice) * quantity || 0,
            receiptNo: data.receiptNo || getTerminalReceiptNo({ id: d.id }),
            quantity,
            unitPrice: Number(data.unitPrice) || Number(data.price) / quantity || 0,
            customerName: data.customerName || 'Walk-in Customer',
            mobileNumber: data.mobileNumber || '',
            notes: data.notes || '',
          };
        });
        setTerminalSales(sortByCreatedAtDesc(items));
      },
      (error) => {
        reportSyncError('terminal', error, generation);
        captureFirestoreError(error, OperationType.LIST, termPath);
      }
    );

    const unsubExp = onSnapshot(
      query(collection(db, expPath), where('ownerId', '==', uid)),
      { includeMetadataChanges: true },
      (snapshot) => {
        reportSyncSnapshot('expenses', snapshot.metadata, generation);
        const items = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ShopExpense, 'id'>),
        }));
        setExpenses(sortByCreatedAtDesc(items));
      },
      (error) => {
        reportSyncError('expenses', error, generation);
        captureFirestoreError(error, OperationType.LIST, expPath);
      }
    );

    const unsubClaims = onSnapshot(
      query(collection(db, claimsPath), where('ownerId', '==', uid)),
      { includeMetadataChanges: true },
      (snapshot) => {
        reportSyncSnapshot('claims', snapshot.metadata, generation);
        const items = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<WarrantyClaim, 'id'>),
        }));
        setWarrantyClaims(sortByCreatedAtDesc(items));
      },
      (error) => {
        reportSyncError('claims', error, generation);
        captureFirestoreError(error, OperationType.LIST, claimsPath);
      }
    );

    const unsubBarcodes = onSnapshot(
      query(collection(db, barcodesPath), where('ownerId', '==', uid)),
      { includeMetadataChanges: true },
      (snapshot) => {
        reportSyncSnapshot('barcodes', snapshot.metadata, generation);
        const items = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ShopBarcodeItem, 'id'>),
        }));
        setBarcodeItems(sortByCreatedAtDesc(items));
      },
      (error) => {
        reportSyncError('barcodes', error, generation);
        captureFirestoreError(error, OperationType.LIST, barcodesPath);
      }
    );

    const unsubCombined = onSnapshot(
      query(collection(db, combinedPath), where('ownerId', '==', uid)),
      { includeMetadataChanges: true },
      (snapshot) => {
        reportSyncSnapshot('combinedBills', snapshot.metadata, generation);
        const items = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<CombinedBill, 'id'>),
        }));
        setCombinedBills(sortByCreatedAtDesc(items));
      },
      (error) => {
        reportSyncError('combinedBills', error, generation);
        captureFirestoreError(error, OperationType.LIST, combinedPath);
      }
    );

    const unsubKhata = onSnapshot(
      query(collection(db, khataPath), where('ownerId', '==', uid)),
      { includeMetadataChanges: true },
      (snapshot) => {
        khataCloudDeniedRef.current = false;
        reportSyncSnapshot('khata', snapshot.metadata, generation);
        const cloudItems = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<KhataEntry, 'id'>),
        }));
        const cloudIds = new Set(cloudItems.map((k) => k.id));
        const localSaved = readLocalKhataEntries(uid);

        // If any entries were saved locally while Firestore rules were pending deploy,
        // merge them visibly and auto-upload them once cloud access succeeds.
        const unsyncedLocal = localSaved.filter((k) => !cloudIds.has(k.id));
        if (unsyncedLocal.length > 0 && !snapshot.metadata.fromCache) {
          for (const localItem of unsyncedLocal) {
            if (khataLocalUploadedRef.current.has(localItem.id)) continue;
            khataLocalUploadedRef.current.add(localItem.id);
            setDoc(doc(db, khataPath, localItem.id), {
              ownerId: uid,
              receiptNo: localItem.receiptNo,
              billDate: localItem.billDate,
              customerName: localItem.customerName,
              mobileNumber: localItem.mobileNumber || '',
              sourceType: localItem.sourceType || 'manual',
              linkedDocId: localItem.linkedDocId || '',
              linkedReceiptNo: localItem.linkedReceiptNo || '',
              itemSummary: localItem.itemSummary || 'Credit Bill',
              totalAmount: localItem.totalAmount,
              paidAmount: localItem.paidAmount,
              remainingAmount: localItem.remainingAmount,
              status: localItem.status,
              payments: Array.isArray(localItem.payments) ? localItem.payments.slice(-50) : [],
              notes: localItem.notes || '',
              clearedDate: localItem.clearedDate || '',
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }).catch(() => {
              khataLocalUploadedRef.current.delete(localItem.id);
            });
          }
        }

        const merged = sortByCreatedAtDesc([...cloudItems, ...unsyncedLocal]);
        setKhataEntries(merged);
        writeLocalKhataEntries(uid, merged);
      },
      (error) => {
        if (isPermissionDeniedError(error)) {
          khataCloudDeniedRef.current = true;
          // Keep the entire POS app running cleanly even if firestore.rules for /khata
          // haven't been published yet in Firebase Console. Fall back to local Khata storage.
          console.warn(
            `Khata cloud sync waiting for published firestore.rules (${khataPath}): using local Khata storage.`
          );
          syncErrorsRef.current.delete('khata');
          reportSyncSnapshot(
            'khata',
            { fromCache: true, hasPendingWrites: false } as SnapshotMetadata,
            generation
          );
          const localOnly = readLocalKhataEntries(uid);
          if (localOnly.length > 0) {
            setKhataEntries(sortByCreatedAtDesc(localOnly));
          }
          if (!khataRulesWarnedRef.current) {
            khataRulesWarnedRef.current = true;
            notify(
              'info',
              'Khata filhaal is device par save ho raha hai. All-PC sync ke liye Firebase Console mein updated firestore.rules publish karein.'
            );
          }
          return;
        }
        reportSyncError('khata', error, generation);
        captureFirestoreError(error, OperationType.LIST, khataPath);
      }
    );

    // Defer non-critical audit log subscription slightly so core POS collections hydrate first
    let unsubLogs: (() => void) | null = null;
    const logsTimer = window.setTimeout(() => {
      unsubLogs = onSnapshot(
        query(collection(db, logsPath), where('ownerId', '==', uid)),
        { includeMetadataChanges: true },
        (snapshot) => {
          reportSyncSnapshot('activityLogs', snapshot.metadata, generation);
          const items = snapshot.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<ShopActivityLog, 'id'>),
          }));
          setActivityLogs(sortByCreatedAtDesc(items).slice(0, 150));
        },
        (error) => {
          reportSyncError('activityLogs', error, generation);
          captureFirestoreError(error, OperationType.LIST, logsPath);
        }
      );
    }, 350);

    return () => {
      if (generation === syncGenerationRef.current) {
        syncGenerationRef.current += 1;
        syncMetadataRef.current.clear();
        syncErrorsRef.current.clear();
        setFirestoreSyncStatus('idle');
      }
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
      unsubKhata();
      unsubLogs?.();
    };
  }, [
    user,
    shopProfile?.ownerId,
    authRefreshTick,
    captureFirestoreError,
    reportSyncError,
    reportSyncSnapshot,
  ]);

  // =========================================================================
  // Tamper-Proof Activity Notification Logger (Append-Only — Non-Deletable)
  // =========================================================================

  const logActivity: ShopContextValue['logActivity'] = useCallback(
    async (entry) => {
      const activeUser = auth.currentUser;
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
      const activeProfile =
        shopProfile?.ownerId === activeUser.uid ? shopProfile : null;
      const actorName =
        sanitizeText(
          activeProfile?.username || activeUser.displayName || 'Shop Owner',
          FIELD_LIMITS.actorName
        ) || 'Shop Owner';
      const actorEmail = sanitizeText(
        activeUser.email || activeProfile?.email || '',
        FIELD_LIMITS.email
      );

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
    [shopProfile]
  );

  // =========================================================================
  // Auth Methods
  // =========================================================================

  const loginWithGoogle = async () => {
    const isStandalonePwa =
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(display-mode: standalone)')?.matches ||
        Boolean((navigator as Navigator & { standalone?: boolean }).standalone));
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code || '')
          : '';
      const shouldRedirect =
        code === 'auth/popup-blocked' ||
        code === 'auth/operation-not-supported-in-this-environment' ||
        (isStandalonePwa && code !== 'auth/popup-closed-by-user');
      if (shouldRedirect) {
        await signInWithRedirect(auth, googleProvider);
        return;
      }
      throw error;
    }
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
    const activeUser = auth.currentUser;
    try {
      await flushPendingFirestoreWrites(10000);
    } catch (error) {
      notify(
        'error',
        `Sign out paused to protect unsynced data. Reconnect and retry: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return;
    }
    writeWarmCache(null);
    clearAccountScopedState();
    setUser(null);
    try {
      await signOut(auth);
    } catch (error) {
      if (activeUser) setUser(activeUser);
      notify(
        'error',
        error instanceof Error ? `Could not sign out: ${error.message}` : 'Could not sign out.'
      );
      throw error;
    }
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
    setInventory((prev) => {
      const next = sortByCreatedAtDesc([optimistic, ...prev.filter((i) => i.id !== id)]);
      const existingWarm = readWarmCacheForUid(activeUser.uid);
      if (existingWarm) {
        writeWarmCache({
          ...existingWarm,
          inventory: next.slice(0, WARM_CACHE_MAX_INVENTORY),
        });
      }
      return next;
    });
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
    const prevInvQty = matchedInv ? matchedInv.quantity : null;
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

    // 2. Atomic Firestore write in background (rollback UI if cloud rejects!)
    const batch = writeBatch(db);
    batch.set(doc(db, `shops/${activeUser.uid}/sales`, id), payload);
    if (matchedInv && remainingStock !== null) {
      batch.update(doc(db, `shops/${activeUser.uid}/inventory`, invId), {
        quantity: remainingStock,
        updatedAt: serverTimestamp(),
      });
    }
    batch.commit().catch((error) => {
      setSales((prev) => prev.filter((s) => s.id !== id));
      if (matchedInv && prevInvQty !== null) {
        setInventory((prev) =>
          prev.map((item) => (item.id === invId ? { ...item, quantity: prevInvQty } : item))
        );
      }
      notify('error', `Sale ${receiptNo} cloud mein save nahi hua — dobara try karein.`);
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

    const saleRef = doc(db, `shops/${activeUser.uid}/sales`, cleanId);
    const queueOfflineUpdate = () => {
      const batch = writeBatch(db);
      batch.update(saleRef, updates);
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

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      queueOfflineUpdate();
      return;
    }

    void runTransaction(db, async (transaction) => {
      const saleSnapshot = await transaction.get(saleRef);
      if (!saleSnapshot.exists()) {
        throw new Error('This battery sale no longer exists in Firestore.');
      }

      const currentSale = saleSnapshot.data() as BatterySale;
      if (currentSale.warrantyStatus === 'claimed' || currentSale.warrantyStatus === 'voided') {
        throw new Error('This bill is locked as WARRANTY OUT and cannot be edited.');
      }
      const currentInventoryId = sanitizeId(currentSale.inventoryItemId || '');
      if (currentInventoryId && currentSale.quantity !== quantity) {
        const inventoryRef = doc(db, `shops/${activeUser.uid}/inventory`, currentInventoryId);
        const inventorySnapshot = await transaction.get(inventoryRef);
        if (!inventorySnapshot.exists()) {
          throw new Error('The inventory item linked to this bill no longer exists.');
        }

        const currentStock = Number(inventorySnapshot.data().quantity);
        const nextStock = currentStock + currentSale.quantity - quantity;
        if (!Number.isFinite(currentStock) || nextStock < 0 || nextStock > 1000000) {
          throw new Error('Stock changed on another device. Refresh inventory and retry this edit.');
        }
        transaction.update(inventoryRef, {
          quantity: nextStock,
          updatedAt: serverTimestamp(),
        });
      }
      transaction.update(saleRef, updates);
    }).catch((error) => {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code || '').toLowerCase()
          : '';
      const message = error instanceof Error ? error.message.toLowerCase() : '';
      if (
        code.includes('unavailable') ||
        code.includes('deadline-exceeded') ||
        message.includes('client is offline') ||
        message.includes('could not reach cloud firestore')
      ) {
        queueOfflineUpdate();
        return;
      }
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

    const sanitizedBatteries: ChargingBatteryItem[] = Array.isArray(input.batteries)
      ? input.batteries
          .slice(0, 20)
          .map((item, index) => ({
            id: `${id}_b${index + 1}`,
            batteryName:
              sanitizeText(item.batteryName || 'Battery', FIELD_LIMITS.batteryName) || 'Battery',
            voltage:
              sanitizeText(item.voltage || '150 Ah', FIELD_LIMITS.chargingVoltage) || '150 Ah',
            serialNumber: sanitizeText(item.serialNumber || '', FIELD_LIMITS.serialNumber),
            amount: clampNumber(Number(item.amount) || 0, 0, 1000000),
          }))
          .filter((item) => item.batteryName.length > 0)
      : [];

    const batteryStates = Object.fromEntries(
      sanitizedBatteries.map((battery, index) => [
        battery.id || `${id}_b${index + 1}`,
        {
          handoverStatus: 'pending' as const,
          paymentStatus: input.paymentStatus,
          deliveredDate: '',
        },
      ])
    );

    const hasMulti = sanitizedBatteries.length > 1;
    const primaryItem = sanitizedBatteries[0];

    const resolvedBatteryName = hasMulti
      ? sanitizeText(
          `${primaryItem.batteryName} (+${sanitizedBatteries.length - 1} more)`,
          FIELD_LIMITS.batteryName
        ) || 'Battery'
      : sanitizeText(
          primaryItem?.batteryName || input.batteryName || 'Battery',
          FIELD_LIMITS.batteryName
        ) || 'Battery';

    const resolvedVoltage = hasMulti
      ? sanitizeText(`${sanitizedBatteries.length} Batteries`, FIELD_LIMITS.chargingVoltage)
      : sanitizeText(
          primaryItem?.voltage || input.voltage || '150 Ah',
          FIELD_LIMITS.chargingVoltage
        ) || '150 Ah';

    const resolvedSerial = sanitizeText(
      primaryItem?.serialNumber || input.serialNumber || '',
      FIELD_LIMITS.serialNumber
    );

    const resolvedAmount =
      sanitizedBatteries.length > 0
        ? clampNumber(
            sanitizedBatteries.reduce((sum, item) => sum + item.amount, 0),
            0,
            1000000
          )
        : clampNumber(Number(input.amount), 0, 1000000);

    const payload = {
      ownerId: activeUser.uid,
      receiptNo,
      dropDate: ensureValidDate(input.dropDate),
      customerName: sanitizeText(input.customerName, FIELD_LIMITS.customerName) || 'Customer',
      mobileNumber: sanitizeText(input.mobileNumber, FIELD_LIMITS.mobileNumber),
      batteryName: resolvedBatteryName,
      voltage: resolvedVoltage,
      ...(resolvedSerial ? { serialNumber: resolvedSerial } : {}),
      ...(sanitizedBatteries.length > 0 ? { batteries: sanitizedBatteries } : {}),
      ...(sanitizedBatteries.length > 0 ? { batteryStates } : {}),
      amount: resolvedAmount,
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
    setActiveReceipt({ kind: 'charging', data: createdRecord }, false);
    notify(
      'success',
      hasMulti
        ? `Charging bill ${receiptNo} saved (${sanitizedBatteries.length} batteries).`
        : `Charging receipt ${receiptNo} generated.`
    );
    void logActivity({
      category: 'charging',
      action: 'charging_create',
      title: hasMulti
        ? `Charging Bill Created (${sanitizedBatteries.length} Batteries)`
        : 'Charging Bill Created',
      detail: `${payload.customerName} · ${payload.batteryName} (${payload.voltage})${
        resolvedSerial ? ` · SN: ${resolvedSerial}` : ''
      } · Fee ${payload.amount} (${payload.paymentStatus})`,
      refNo: receiptNo,
    });

    setDoc(doc(db, `shops/${activeUser.uid}/charging`, id), payload).catch((error) => {
      setChargingTickets((prev) => prev.filter((c) => c.id !== id));
      notify('error', `Charging bill ${receiptNo} cloud mein save nahi hua — dobara try karein.`);
      captureFirestoreError(error, OperationType.CREATE, path);
    });

    return createdRecord;
  };

  const markChargingReady: ShopContextValue['markChargingReady'] = async (id) => {
    const activeUser = await resolveActiveUser();
    const cleanId = sanitizeId(id);
    const path = `shops/${activeUser.uid}/charging/${cleanId}`;
    const previousTicket = chargingTicketsRef.current.find((t) => t.id === cleanId);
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
      detail: previousTicket
        ? `${previousTicket.customerName} · ${previousTicket.batteryName} marked Ready for Pickup.`
        : 'Charging ticket marked ready.',
      refNo: previousTicket?.receiptNo || '',
    });
    updateDoc(doc(db, `shops/${activeUser.uid}/charging`, cleanId), {
      status: 'ready',
      updatedAt: serverTimestamp(),
    }).catch((error) => {
      if (previousTicket) {
        setChargingTickets((prev) => prev.map((t) => (t.id === cleanId ? previousTicket : t)));
      }
      notify('error', 'Ready status cloud mein save nahi hua — dobara try karein.');
      captureFirestoreError(error, OperationType.UPDATE, path);
    });
  };

  const deliverChargingTicket: ShopContextValue['deliverChargingTicket'] = async (
    id,
    batteryId,
    batteryPaymentStatus = 'paid'
  ) => {
    let path: string | null = null;
    try {
      const activeUser = await resolveActiveUser();
      const uid = activeUser.uid;
      const cleanId = sanitizeId(id);
      if (!cleanId) {
        notify('error', 'Charging bill ID invalid hai.');
        return;
      }
      path = `shops/${uid}/charging/${cleanId}`;
      const ticketRef = doc(db, path);
      const today = getTodayDateString();
      const previousTicket = chargingTicketsRef.current.find((t) => t.id === cleanId) || null;
      const previousCombinedBills = combinedBillsRef.current;

      const findParentCombined = (currentTicket: ChargingTicket) =>
        combinedBillsRef.current.find((b) =>
          b.items.some(
            (it) =>
              it.category === 'charging' &&
              (it.linkedDocId === cleanId ||
                Boolean(it.linkedReceiptNo && it.linkedReceiptNo === currentTicket.receiptNo))
          )
        );

      const computeDelivery = (currentTicket: ChargingTicket) => {
        const resolvedBatteries = resolveChargingBatteries(currentTicket);
        const targetSanitizedId = batteryId ? sanitizeId(batteryId) : '';

        if (batteryId) {
          const selectedBattery =
            resolvedBatteries.find((item) => item.id === batteryId) ||
            resolvedBatteries.find((item) => sanitizeId(item.id) === targetSanitizedId) ||
            (resolvedBatteries.length === 1 ? resolvedBatteries[0] : undefined);
          if (!selectedBattery) {
            throw new Error('Battery row was not found on this bill.');
          }
          if (selectedBattery.handoverStatus === 'received') {
            return { alreadyReceived: true as const, batteryName: selectedBattery.batteryName };
          }

          const nextBatteryStates = Object.fromEntries(
            resolvedBatteries.map((item) => [
              item.id,
              item.id === selectedBattery.id
                ? {
                    handoverStatus: 'received' as const,
                    paymentStatus: batteryPaymentStatus,
                    deliveredDate: today,
                  }
                : {
                    handoverStatus: item.handoverStatus,
                    paymentStatus: item.paymentStatus,
                    deliveredDate: item.deliveredDate || '',
                  },
            ])
          );

          const projectedTicket: ChargingTicket = {
            ...currentTicket,
            batteryStates: nextBatteryStates,
          };
          const handoverSummary = getChargingHandoverSummary(projectedTicket);
          const allPaid = resolveChargingBatteries(projectedTicket).every(
            (item) => item.paymentStatus === 'paid'
          );
          const nextPaymentStatus: PaymentStatus = allPaid ? 'paid' : 'pending';
          const shouldComplete = handoverSummary.isComplete && currentTicket.status !== 'delivered';

          const updatePayload: Record<string, unknown> = shouldComplete
            ? {
                batteryStates: nextBatteryStates,
                paymentStatus: nextPaymentStatus,
                status: 'delivered',
                deliveredDate: today,
                updatedAt: serverTimestamp(),
              }
            : {
                batteryStates: nextBatteryStates,
                paymentStatus: nextPaymentStatus,
                updatedAt: serverTimestamp(),
              };

          return {
            alreadyReceived: false as const,
            batteryName: selectedBattery.batteryName,
            completeBill: shouldComplete || currentTicket.status === 'delivered',
            updatePayload,
            nextTicket: normalizeChargingTicket(cleanId, {
              ...currentTicket,
              batteryStates: nextBatteryStates,
              paymentStatus: nextPaymentStatus,
              ...(shouldComplete ? { status: 'delivered' as const, deliveredDate: today } : {}),
              updatedAt: Timestamp.now(),
            } as unknown as Record<string, unknown>),
            activityDetail: `${currentTicket.customerName} · ${selectedBattery.batteryName} · ${
              batteryPaymentStatus === 'paid' ? 'Paid' : 'Payment pending'
            }${handoverSummary.isComplete ? ' · All batteries received' : ''}.`,
          };
        }

        // Full-ticket delivery
        const nextBatteryStates = Object.fromEntries(
          resolvedBatteries.map((battery) => [
            battery.id,
            {
              handoverStatus: 'received' as const,
              paymentStatus: 'paid' as const,
              deliveredDate: today,
            },
          ])
        );
        return {
          alreadyReceived: false as const,
          batteryName: currentTicket.batteryName,
          completeBill: true,
          updatePayload: {
            batteryStates: nextBatteryStates,
            status: 'delivered',
            paymentStatus: 'paid',
            deliveredDate: today,
            updatedAt: serverTimestamp(),
          } as Record<string, unknown>,
          nextTicket: normalizeChargingTicket(cleanId, {
            ...currentTicket,
            batteryStates: nextBatteryStates,
            status: 'delivered' as const,
            paymentStatus: 'paid' as const,
            deliveredDate: today,
            updatedAt: Timestamp.now(),
          } as unknown as Record<string, unknown>),
          activityDetail: `${currentTicket.customerName} · ${currentTicket.batteryName} marked RECEIVED & Paid (${currentTicket.amount}).`,
        };
      };

      const shouldUpdateCombined = (
        currentTicket: ChargingTicket,
        completeBill: boolean
      ): CombinedBill | null => {
        if (!completeBill) return null;
        const parentCombined = findParentCombined(currentTicket);
        if (!parentCombined || parentCombined.paymentStatus !== 'pending') return null;
        const otherPending = parentCombined.items.some((it) => {
          if (it.category !== 'charging') return false;
          if (it.linkedDocId === cleanId) return false;
          const linked = chargingTicketsRef.current.find(
            (t) =>
              (it.linkedDocId && t.id === it.linkedDocId) ||
              (it.linkedReceiptNo && t.receiptNo === it.linkedReceiptNo)
          );
          return linked ? linked.status !== 'delivered' : false;
        });
        return otherPending ? null : parentCombined;
      };

      // Optimistically apply update for instant UX, always capturing rollback snapshot
      let optimisticCombined: CombinedBill | null = null;
      if (previousTicket) {
        const optimisticResult = computeDelivery(previousTicket);
        if (optimisticResult.alreadyReceived) {
          notify('info', `${optimisticResult.batteryName} is already marked received.`);
          return;
        }
        const nextOptimisticTicket = optimisticResult.nextTicket;
        setChargingTickets((prev) =>
          prev.map((t) => (t.id === cleanId ? nextOptimisticTicket : t))
        );
        optimisticCombined = shouldUpdateCombined(previousTicket, optimisticResult.completeBill);
        if (optimisticCombined) {
          const combinedId = optimisticCombined.id;
          setCombinedBills((prev) =>
            prev.map((b) =>
              b.id === combinedId
                ? { ...b, paymentStatus: 'paid', updatedAt: Timestamp.now() }
                : b
            )
          );
        }
      }

      const rollbackOptimistic = () => {
        if (previousTicket) {
          setChargingTickets((prev) =>
            prev.map((t) => (t.id === cleanId ? previousTicket : t))
          );
        }
        if (optimisticCombined) {
          setCombinedBills(previousCombinedBills);
        }
      };

      const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
      const runBatchFallback = async () => {
        if (!previousTicket) {
          throw new Error('Charging bill is not available. Refresh the list and try again.');
        }
        const computed = computeDelivery(previousTicket);
        if (computed.alreadyReceived) return computed;
        const batch = writeBatch(db);
        batch.update(ticketRef, computed.updatePayload);
        const combinedToUpdate = shouldUpdateCombined(previousTicket, computed.completeBill);
        if (combinedToUpdate) {
          batch.update(doc(db, `shops/${uid}/combinedBills`, combinedToUpdate.id), {
            paymentStatus: 'paid',
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
        return computed;
      };

      let finalResult: ReturnType<typeof computeDelivery>;
      if (!isOnline) {
        try {
          finalResult = await runBatchFallback();
        } catch (err) {
          rollbackOptimistic();
          throw err;
        }
      } else {
        try {
          finalResult = await runTransaction(db, async (transaction) => {
            const snapshot = await transaction.get(ticketRef);
            if (!snapshot.exists()) {
              throw new Error('Charging bill cloud par nahi mila. Refresh karke dobara try karein.');
            }
            const authoritativeTicket = normalizeChargingTicket(
              cleanId,
              snapshot.data() as Record<string, unknown>
            );
            const computed = computeDelivery(authoritativeTicket);
            if (computed.alreadyReceived) return computed;

            transaction.update(ticketRef, computed.updatePayload);
            const combinedToUpdate = shouldUpdateCombined(
              authoritativeTicket,
              computed.completeBill
            );
            if (combinedToUpdate) {
              transaction.update(doc(db, `shops/${uid}/combinedBills`, combinedToUpdate.id), {
                paymentStatus: 'paid',
                updatedAt: serverTimestamp(),
              });
            }
            return computed;
          });
        } catch (txError) {
          const msg = (txError instanceof Error ? txError.message : String(txError)).toLowerCase();
          const code =
            typeof txError === 'object' && txError !== null && 'code' in txError
              ? String((txError as { code?: unknown }).code || '').toLowerCase()
              : '';
          const canFallbackToBatch =
            code.includes('unavailable') ||
            code.includes('deadline-exceeded') ||
            code.includes('aborted') ||
            msg.includes('client is offline') ||
            msg.includes('unavailable') ||
            msg.includes('failed to fetch') ||
            msg.includes('timeout') ||
            msg.includes('network');
          if (canFallbackToBatch) {
            try {
              finalResult = await runBatchFallback();
            } catch (fallbackErr) {
              rollbackOptimistic();
              throw fallbackErr;
            }
          } else {
            rollbackOptimistic();
            throw txError;
          }
        }
      }

      if (finalResult.alreadyReceived) {
        notify('info', `${finalResult.batteryName} pehle hi received mark ho chuki hai.`);
        return;
      }

      setChargingTickets((prev) =>
        prev.map((t) => (t.id === cleanId ? finalResult.nextTicket : t))
      );
      notify(
        'success',
        batteryId
          ? `${finalResult.batteryName} marked received and ${
              batteryPaymentStatus === 'paid' ? 'paid' : 'payment pending'
            }.`
          : 'Battery handed over & marked Paid.'
      );
      void logActivity({
        category: 'charging',
        action: 'charging_deliver',
        title: 'Charging Battery Handed Over',
        detail: finalResult.activityDetail,
        refNo: finalResult.nextTicket.receiptNo,
      });
    } catch (error) {
      captureFirestoreError(error, OperationType.UPDATE, path);
      notify(
        'error',
        `Pickup save nahi hua (cloud sync error): ${
          error instanceof Error ? error.message : 'Dobara try karein.'
        }`
      );
    }
  };

  const undoChargingBatteryHandover: ShopContextValue['undoChargingBatteryHandover'] = async (
    id,
    batteryId
  ) => {
    let path: string | null = null;
    try {
      const activeUser = await resolveActiveUser();
      const cleanId = sanitizeId(id);
      const cleanBatteryId = sanitizeId(batteryId);
      if (!cleanId || !cleanBatteryId) {
        notify('error', 'Charging bill or battery ID is invalid.');
        return;
      }

      path = `shops/${activeUser.uid}/charging/${cleanId}`;
      const ticketRef = doc(db, path);
      const activityRef = doc(
        db,
        `shops/${activeUser.uid}/activityLogs`,
        generateDocId('log')
      );
      const activeProfile =
        shopProfile?.ownerId === activeUser.uid ? shopProfile : null;
      const actorName =
        sanitizeText(
          activeProfile?.username || activeUser.displayName || 'Shop Owner',
          FIELD_LIMITS.actorName
        ) || 'Shop Owner';
      const actorEmail = sanitizeText(
        activeUser.email || activeProfile?.email || '',
        FIELD_LIMITS.email
      );

      const computeUndo = (currentTicket: ChargingTicket) => {
        const resolvedBatteries = resolveChargingBatteries(currentTicket);
        const selectedBattery =
          resolvedBatteries.find((battery) => battery.id === cleanBatteryId) ||
          (resolvedBatteries.length === 1 ? resolvedBatteries[0] : undefined);
        if (!selectedBattery) {
          throw new Error('Battery row was not found on this bill.');
        }
        if (selectedBattery.handoverStatus !== 'received') {
          return null;
        }

        const targetBatteryId = selectedBattery.id;
        const nextBatteryStates = Object.fromEntries(
          resolvedBatteries.map((battery) => [
            battery.id,
            {
              handoverStatus:
                battery.id === targetBatteryId ? ('pending' as const) : battery.handoverStatus,
              paymentStatus: battery.paymentStatus,
              deliveredDate:
                battery.id === targetBatteryId ? '' : battery.deliveredDate,
            },
          ])
        );
        const wasDelivered = currentTicket.status === 'delivered';
        const nextStatus = wasDelivered ? ('ready' as const) : currentTicket.status;
        const nextDeliveredDate = wasDelivered ? '' : currentTicket.deliveredDate;

        const updatePayload: Record<string, unknown> = wasDelivered
          ? {
              batteryStates: nextBatteryStates,
              status: 'ready',
              deliveredDate: '',
              updatedAt: serverTimestamp(),
            }
          : {
              batteryStates: nextBatteryStates,
              updatedAt: serverTimestamp(),
            };

        const activityPayload = {
          ownerId: activeUser.uid,
          category: 'charging',
          action: 'charging_handover_undo',
          title: 'Charging Battery Marked Unreceived',
          detail: sanitizeText(
            `${currentTicket.customerName} · ${selectedBattery.batteryName} · Received -> Pending; payment and fee unchanged.`,
            FIELD_LIMITS.logDetail
          ),
          refNo: sanitizeText(currentTicket.receiptNo || '', FIELD_LIMITS.logRefNo),
          actorName,
          actorEmail,
          createdAt: serverTimestamp(),
        };

        return {
          batteryName: selectedBattery.batteryName,
          updatePayload,
          activityPayload,
          ticket: {
            ...currentTicket,
            batteryStates: nextBatteryStates,
            status: nextStatus,
            deliveredDate: nextDeliveredDate,
            updatedAt: Timestamp.now(),
          } satisfies ChargingTicket,
        };
      };

      const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
      if (isOnline) {
        await flushPendingFirestoreWrites(3500).catch(() => {});
      }

      let result: ReturnType<typeof computeUndo> = null;
      const runBatchFallback = async () => {
        const localTicket = chargingTickets.find((t) => t.id === cleanId);
        if (!localTicket) {
          throw new Error('Charging bill was not found. Refresh the history and try again.');
        }
        const computed = computeUndo(localTicket);
        if (!computed) return null;
        const batch = writeBatch(db);
        batch.update(ticketRef, computed.updatePayload);
        batch.set(activityRef, computed.activityPayload);
        await batch.commit();
        return computed;
      };

      if (!isOnline) {
        result = await runBatchFallback();
      } else {
        try {
          result = await runTransaction(db, async (transaction) => {
            const snapshot = await transaction.get(ticketRef);
            if (!snapshot.exists()) {
              throw new Error('Charging bill was not found. Refresh the history and try again.');
            }
            const currentTicket = {
              ...snapshot.data(),
              id: cleanId,
            } as ChargingTicket;
            const computed = computeUndo(currentTicket);
            if (!computed) return null;

            transaction.update(ticketRef, computed.updatePayload);
            transaction.set(activityRef, computed.activityPayload);
            return computed;
          });
        } catch (txError) {
          const msg = (txError instanceof Error ? txError.message : String(txError)).toLowerCase();
          const code =
            typeof txError === 'object' && txError !== null && 'code' in txError
              ? String((txError as { code?: unknown }).code || '').toLowerCase()
              : '';
          const canFallbackToBatch =
            code.includes('unavailable') ||
            code.includes('deadline-exceeded') ||
            code.includes('aborted') ||
            code.includes('failed-precondition') ||
            msg.includes('client is offline') ||
            msg.includes('unavailable') ||
            msg.includes('failed to fetch') ||
            msg.includes('timeout') ||
            msg.includes('network');
          if (canFallbackToBatch) {
            result = await runBatchFallback();
          } else {
            throw txError;
          }
        }
      }

      if (!result) {
        notify('info', 'This battery is already unreceived. No changes were made.');
        return;
      }

      setChargingTickets((previous) =>
        previous.map((ticket) =>
          ticket.id === cleanId ? result.ticket : ticket
        )
      );
      notify(
        'success',
        `${result.batteryName} marked unreceived. Payment and fee were not changed.`
      );
    } catch (error) {
      captureFirestoreError(error, OperationType.UPDATE, path);
      notify(
        'error',
        error instanceof Error
          ? error.message
          : 'Could not undo the battery handover. Please retry.'
      );
    }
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
    const ticket = chargingTicketsRef.current.find((t) => t.id === cleanId);
    const existingBatteries = ticket?.batteries;
    const resolvedBatteries = ticket ? resolveChargingBatteries(ticket) : [];
    const updatedBatteries = existingBatteries?.length
      ? (() => {
          const originalTotal = existingBatteries.reduce(
            (sum, battery) => sum + battery.amount,
            0
          );
          let allocatedAmount = 0;

          return existingBatteries.map((battery, index) => {
            const batteryAmount =
              index === existingBatteries.length - 1
                ? safeAmount - allocatedAmount
                : originalTotal > 0
                  ? (safeAmount * battery.amount) / originalTotal
                  : index === 0
                    ? safeAmount
                    : 0;
            allocatedAmount += batteryAmount;
            return { ...battery, amount: batteryAmount };
          });
        })()
      : undefined;
    const updatedBatteryStates = updatedBatteries
      ? Object.fromEntries(
          updatedBatteries.map((battery, index) => {
            const existing = resolvedBatteries[index];
            return [
              existing.id,
              {
                handoverStatus: existing.handoverStatus,
                paymentStatus,
                deliveredDate: existing.deliveredDate,
              },
            ];
          })
        )
      : undefined;
    setChargingTickets((prev) =>
      prev.map((t) =>
        t.id === cleanId
          ? {
              ...t,
              paymentStatus,
              amount: safeAmount,
              ...(updatedBatteries ? { batteries: updatedBatteries } : {}),
              ...(updatedBatteryStates ? { batteryStates: updatedBatteryStates } : {}),
              notes: safeNotes,
              updatedAt: Timestamp.now(),
            }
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
    const isAlreadyDelivered = ticket?.status === 'delivered';
    updateDoc(doc(db, `shops/${activeUser.uid}/charging`, cleanId), {
      paymentStatus,
      ...(isAlreadyDelivered ? {} : { amount: safeAmount }),
      ...(!isAlreadyDelivered && updatedBatteries ? { batteries: updatedBatteries } : {}),
      ...(updatedBatteryStates ? { batteryStates: updatedBatteryStates } : {}),
      notes: safeNotes,
      updatedAt: serverTimestamp(),
    }).catch((error) => {
      if (ticket) {
        setChargingTickets((prev) => prev.map((t) => (t.id === cleanId ? ticket : t)));
      }
      notify('error', 'Charging update cloud mein save nahi hua — dobara try karein.');
      captureFirestoreError(error, OperationType.UPDATE, path);
    });
  };

  const deleteChargingTicket: ShopContextValue['deleteChargingTicket'] = async (id) => {
    const activeUser = await resolveActiveUser();
    const cleanId = sanitizeId(id);
    const path = `shops/${activeUser.uid}/charging/${cleanId}`;
    const removed = chargingTicketsRef.current.find((t) => t.id === cleanId);
    const prevSnapshot = chargingTicketsRef.current;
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
      if (removed) {
        setChargingTickets(prevSnapshot);
      }
      notify('error', 'Charging bill delete nahi hua (cloud error) — dobara try karein.');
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
        quantity: increment(quantity),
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

    // Save optimistically; the entry form opens the receipt after this mutation returns.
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
      setTehzabSales((prev) => prev.filter((t) => t.id !== id));
      notify('error', `Tehzab bill ${receiptNo} cloud mein save nahi hua — dobara try karein.`);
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
    const quantity = clampNumber(Math.round(Number(input.quantity)), 1, 10000);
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
      quantity,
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
              quantity,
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
  // Terminal Sales Mutations
  // =========================================================================

  const createTerminalSale: ShopContextValue['createTerminalSale'] = async (input) => {
    const activeUser = await resolveActiveUser();
    const id = generateDocId('trm');
    const path = `shops/${activeUser.uid}/terminalSales/${id}`;

    const cleanName = sanitizeText(input.terminalName, FIELD_LIMITS.terminalName);
    if (!cleanName) {
      throw new Error('Please enter the terminal name.');
    }
    const quantity = clampNumber(Math.round(Number(input.quantity)), 1, 10000);
    const unitPrice = clampNumber(Number(input.price), 0, 10000000);
    const price = unitPrice * quantity;
    if (price > 100000000) {
      throw new Error('Terminal sale total cannot exceed 100,000,000.');
    }
    const saleDate = ensureValidDate(input.saleDate || getTodayDateString());
    const receiptNo = getTerminalReceiptNo({ id });

    const payload = {
      ownerId: activeUser.uid,
      receiptNo,
      saleDate,
      terminalName: cleanName,
      quantity,
      unitPrice,
      price,
      customerName: 'Walk-in Customer',
      mobileNumber: '',
      notes: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const createdRecord: TerminalSale = {
      id,
      ...payload,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };

    setTerminalSales((prev) => [createdRecord, ...prev.filter((t) => t.id !== id)]);
    notify('success', `Terminal sale saved: ${quantity} × ${cleanName} (${shopProfile?.currency || 'Rs.'} ${price.toLocaleString()})`);
    void logActivity({
      category: 'terminal',
      action: 'terminal_create',
      title: 'Terminal Sold',
      detail: `${quantity} × ${cleanName} · Amount ${price}`,
      refNo: receiptNo,
    });

    setDoc(doc(db, `shops/${activeUser.uid}/terminalSales`, id), payload).catch((error) => {
      setTerminalSales((prev) => prev.filter((t) => t.id !== id));
      notify('error', `Terminal bill ${receiptNo} cloud mein save nahi hua — dobara try karein.`);
      captureFirestoreError(error, OperationType.CREATE, path);
    });

    return createdRecord;
  };

  const updateTerminalSale: ShopContextValue['updateTerminalSale'] = async (id, input) => {
    const activeUser = await resolveActiveUser();
    const cleanId = sanitizeId(id);
    const path = `shops/${activeUser.uid}/terminalSales/${cleanId}`;

    const cleanName = sanitizeText(input.terminalName, FIELD_LIMITS.terminalName) || 'Terminal';
    const quantity = clampNumber(Math.round(Number(input.quantity)), 1, 10000);
    const unitPrice = clampNumber(Number(input.price), 0, 10000000);
    const price = unitPrice * quantity;
    if (price > 100000000) {
      throw new Error('Terminal sale total cannot exceed 100,000,000.');
    }
    const existing = terminalSales.find((t) => t.id === cleanId);
    const saleDate = ensureValidDate(input.saleDate || existing?.saleDate || getTodayDateString());

    const updates = {
      terminalName: cleanName,
      quantity,
      unitPrice,
      price,
      saleDate,
      updatedAt: serverTimestamp(),
    };

    setTerminalSales((prev) =>
      prev.map((t) =>
        t.id === cleanId ? { ...t, ...updates, updatedAt: Timestamp.now() } : t
      )
    );
    notify('success', `Updated terminal entry: ${quantity} × ${cleanName}.`);
    void logActivity({
      category: 'terminal',
      action: 'terminal_edit',
      title: 'Terminal Sale Edited',
      detail: `${quantity} × ${cleanName} · Updated total to ${price}`,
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
          receiptNo: getTerminalReceiptNo({ id: trmId }),
          saleDate: billDate,
          terminalName: trmName,
          quantity: qty,
          unitPrice: clampNumber(netLine / qty, 0, 10000000),
          price: clampNumber(netLine, 0, 10000000),
          customerName,
          mobileNumber,
          notes: '',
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
      setActiveReceipt({ kind: 'combined', data: optimisticBill }, false);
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

    const deliveredStatesByTicketId = new Map<
      string,
      Record<string, { handoverStatus: 'received'; paymentStatus: 'paid'; deliveredDate: string }>
    >();
    for (const ticket of ticketsToDeliver) {
      deliveredStatesByTicketId.set(
        ticket.id,
        Object.fromEntries(
          resolveChargingBatteries(ticket).map((battery) => [
            battery.id,
            {
              handoverStatus: 'received' as const,
              paymentStatus: 'paid' as const,
              deliveredDate: today,
            },
          ])
        )
      );
    }

    // Optimistic state update so UI transitions instantaneously to Full Overall Bill + RECEIVED stamp
    setChargingTickets((prev) =>
      prev.map((t) =>
        deliverIds.has(t.id)
          ? {
              ...t,
              batteryStates: deliveredStatesByTicketId.get(t.id) || t.batteryStates,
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
      const nextBatteryStates = deliveredStatesByTicketId.get(ticket.id);
      batch.update(doc(db, `shops/${uid}/charging`, ticket.id), {
        ...(nextBatteryStates ? { batteryStates: nextBatteryStates } : {}),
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

    const prevChargingSnapshot = chargingTicketsRef.current;
    const prevCombinedSnapshot = combinedBillsRef.current;
    batch.commit().catch((error) => {
      setChargingTickets(prevChargingSnapshot);
      setCombinedBills(prevCombinedSnapshot);
      notify('error', 'Combined bill pickup cloud mein save nahi hua — dobara try karein.');
      captureFirestoreError(error, OperationType.UPDATE, `shops/${uid}/combinedBills/${cleanBillId}`);
    });
  };

  // =========================================================================
  // Customer Khata (Credit / Udhar Ledger) — Real-Time Synced
  // =========================================================================

  const createKhataEntry: ShopContextValue['createKhataEntry'] = async (input) => {
    const activeUser = await resolveActiveUser();
    const uid = activeUser.uid;
    const linkedDocId = sanitizeId(input.linkedDocId || '');
    const linkedReceiptNo = sanitizeText(input.linkedReceiptNo || '', FIELD_LIMITS.receiptNo);
    const deterministicId = linkedDocId
      ? sanitizeId(`kht_${input.sourceType}_${linkedDocId}`).slice(0, 120)
      : '';
    const khataId = deterministicId || generateDocId('kht');
    if (linkedDocId) {
      removeDismissedKhataBillId(uid, linkedDocId);
    }

    // Prevent duplicate entries for the same linked bill if one already exists
    if (linkedDocId || linkedReceiptNo) {
      const existingMatch = khataEntriesRef.current.find(
        (k) =>
          (linkedDocId && k.linkedDocId === linkedDocId) ||
          (linkedReceiptNo &&
            k.linkedReceiptNo === linkedReceiptNo &&
            k.sourceType === input.sourceType)
      );
      if (existingMatch) {
        return existingMatch;
      }
    }

    const billDate = ensureValidDate(input.billDate || getTodayDateString());
    const customerName =
      sanitizeText(input.customerName || 'Walk-in Customer', FIELD_LIMITS.customerName) ||
      'Walk-in Customer';
    const mobileNumber = sanitizeText(input.mobileNumber || '', FIELD_LIMITS.mobileNumber);
    const totalAmount = clampNumber(Math.round((Number(input.totalAmount) || 0) * 100) / 100, 0, 100000000);
    const paidAmount = clampNumber(Math.round((Number(input.paidAmount) || 0) * 100) / 100, 0, totalAmount);
    const remainingAmount = Math.max(0, Math.round((totalAmount - paidAmount) * 100) / 100);
    const status: KhataStatus =
      remainingAmount <= 0 ? 'cleared' : paidAmount > 0 ? 'partial' : 'pending';
    const receiptNo =
      sanitizeId(input.receiptNo || '', FIELD_LIMITS.receiptNo) || generateReceiptNo('KHT');
    const itemSummary =
      sanitizeText(input.itemSummary || 'Credit Bill', FIELD_LIMITS.notes) || 'Credit Bill';
    const notes = sanitizeText(input.notes || '', FIELD_LIMITS.notes);
    const clearedDate = status === 'cleared' ? billDate : '';

    const payments: KhataPaymentRecord[] =
      paidAmount > 0
        ? [
            {
              id: generateDocId('pay'),
              date: billDate,
              amount: paidAmount,
              method: input.initialMethod || 'cash',
              note: 'Initial payment at bill time',
              recordedAt: new Date().toISOString(),
            },
          ]
        : [];

    const payload = {
      ownerId: uid,
      receiptNo,
      billDate,
      customerName,
      mobileNumber,
      sourceType: input.sourceType,
      linkedDocId,
      linkedReceiptNo,
      itemSummary,
      totalAmount,
      paidAmount,
      remainingAmount,
      status,
      payments,
      notes,
      clearedDate,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const optimisticEntry: KhataEntry = {
      id: khataId,
      ...payload,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };

    setKhataEntries((prev) => {
      const next = [optimisticEntry, ...prev.filter((k) => k.id !== khataId)];
      writeLocalKhataEntries(uid, next);
      return next;
    });

    const path = `shops/${uid}/khata/${khataId}`;
    if (!khataCloudDeniedRef.current) {
      setDoc(doc(db, `shops/${uid}/khata`, khataId), payload).catch((error) => {
        if (isPermissionDeniedError(error)) {
          khataCloudDeniedRef.current = true;
          // Keep entry safely saved on this device until firestore.rules are published.
          if (!khataRulesWarnedRef.current) {
            khataRulesWarnedRef.current = true;
            notify(
              'info',
              'Khata entry is device par save ho gayi hai. All-PC cloud sync ke liye Firebase Console mein updated firestore.rules publish karein.'
            );
          }
          return;
        }
        setKhataEntries((prev) => {
          const next = prev.filter((k) => k.id !== khataId);
          writeLocalKhataEntries(uid, next);
          return next;
        });
        captureFirestoreError(error, OperationType.CREATE, path);
        notify('error', 'Failed to save Khata entry to cloud. Please check connection.');
      });
    }

    void logActivity({
      category: 'khata',
      action: 'khata_create',
      title: `Khata Added: ${customerName}`,
      detail: `${itemSummary} · Remaining ${remainingAmount} (Total ${totalAmount})`,
      refNo: linkedReceiptNo || receiptNo,
    });

    return optimisticEntry;
  };

  const recordKhataPayment: ShopContextValue['recordKhataPayment'] = async (input) => {
    const activeUser = await resolveActiveUser();
    const uid = activeUser.uid;
    const target = khataEntries.find((k) => k.id === input.khataId);
    if (!target) {
      notify('error', 'Khata bill not found.');
      return null;
    }
    const payAmt = clampNumber(
      Math.round((Number(input.amount) || 0) * 100) / 100,
      0,
      Math.max(0, target.remainingAmount)
    );
    if (payAmt <= 0) {
      notify('error', 'Enter a valid payment amount greater than zero.');
      return null;
    }
    const payDate = ensureValidDate(input.date || getTodayDateString());
    const newPayment: KhataPaymentRecord = {
      id: generateDocId('pay'),
      date: payDate,
      amount: payAmt,
      method: input.method || 'cash',
      note: sanitizeText(input.note || '', 160),
      recordedAt: new Date().toISOString(),
    };
    const nextPayments = [...(Array.isArray(target.payments) ? target.payments : []), newPayment].slice(-50);
    const nextPaid = Math.min(target.totalAmount, Math.round((target.paidAmount + payAmt) * 100) / 100);
    const nextRemaining = Math.max(0, Math.round((target.totalAmount - nextPaid) * 100) / 100);
    const nextStatus: KhataStatus =
      nextRemaining <= 0 ? 'cleared' : nextPaid > 0 ? 'partial' : 'pending';
    const nextClearedDate = nextStatus === 'cleared' ? payDate : '';

    const updatedEntry: KhataEntry = {
      ...target,
      paidAmount: nextPaid,
      remainingAmount: nextRemaining,
      status: nextStatus,
      payments: nextPayments,
      clearedDate: nextClearedDate,
      updatedAt: Timestamp.now(),
    };

    setKhataEntries((prev) => {
      const next = prev.map((k) => (k.id === target.id ? updatedEntry : k));
      writeLocalKhataEntries(uid, next);
      return next;
    });

    const path = `shops/${uid}/khata/${target.id}`;
    if (!khataCloudDeniedRef.current) {
      updateDoc(doc(db, `shops/${uid}/khata`, target.id), {
        paidAmount: nextPaid,
        remainingAmount: nextRemaining,
        status: nextStatus,
        payments: nextPayments,
        clearedDate: nextClearedDate,
        updatedAt: serverTimestamp(),
      }).catch((error) => {
        if (isPermissionDeniedError(error)) {
          khataCloudDeniedRef.current = true;
          return;
        }
        setKhataEntries((prev) => {
          const next = prev.map((k) => (k.id === target.id ? target : k));
          writeLocalKhataEntries(uid, next);
          return next;
        });
        captureFirestoreError(error, OperationType.UPDATE, path);
        notify('error', 'Failed to update Khata payment in cloud.');
      });
    }

    void logActivity({
      category: 'khata',
      action: nextStatus === 'cleared' ? 'khata_clear' : 'khata_payment',
      title:
        nextStatus === 'cleared'
          ? `Khata Cleared: ${target.customerName}`
          : `Khata Payment: ${target.customerName}`,
      detail: `Received ${payAmt} (${input.method || 'cash'}) · Remaining ${nextRemaining}`,
      refNo: target.linkedReceiptNo || target.receiptNo,
    });

    notify(
      'success',
      nextStatus === 'cleared'
        ? `${target.customerName} ka bill mukammal clear ho gaya!`
        : `${payAmt.toLocaleString()} wasool ho gaya. Baqi: ${nextRemaining.toLocaleString()}`
    );

    return updatedEntry;
  };

  const clearKhataEntry: ShopContextValue['clearKhataEntry'] = async (khataId, options) => {
    const target = khataEntries.find((k) => k.id === khataId);
    if (!target || target.remainingAmount <= 0) return;
    await recordKhataPayment({
      khataId,
      amount: target.remainingAmount,
      method: options?.method || 'cash',
      date: options?.date || getTodayDateString(),
      note: options?.note || 'Full bill cleared',
    });
  };

  const settleCustomerKhata: ShopContextValue['settleCustomerKhata'] = async (input) => {
    const activeUser = await resolveActiveUser();
    const uid = activeUser.uid;
    let remainingToApply = clampNumber(Math.round((Number(input.amount) || 0) * 100) / 100, 0, 100000000);
    if (remainingToApply <= 0) return { settledCount: 0, appliedAmount: 0 };

    const payDate = ensureValidDate(input.date || getTodayDateString());
    const openBills = khataEntries
      .filter((k) => {
        const key = normalizeKhataCustomerKey(k.customerName, k.mobileNumber);
        return key === input.customerKey && k.remainingAmount > 0;
      })
      .sort((a, b) => a.billDate.localeCompare(b.billDate));

    if (openBills.length === 0) return { settledCount: 0, appliedAmount: 0 };

    const batch = writeBatch(db);
    const updatedById = new Map<string, KhataEntry>();
    let appliedTotal = 0;

    for (const bill of openBills) {
      if (remainingToApply <= 0) break;
      const chunk = Math.min(bill.remainingAmount, remainingToApply);
      const roundedChunk = Math.round(chunk * 100) / 100;
      if (roundedChunk <= 0) continue;

      const newPay: KhataPaymentRecord = {
        id: generateDocId('pay'),
        date: payDate,
        amount: roundedChunk,
        method: input.method || 'cash',
        note: sanitizeText(input.note || 'Customer account payment', 160),
        recordedAt: new Date().toISOString(),
      };
      const nextPayments = [...(Array.isArray(bill.payments) ? bill.payments : []), newPay].slice(-50);
      const nextPaid = Math.min(bill.totalAmount, Math.round((bill.paidAmount + roundedChunk) * 100) / 100);
      const nextRemaining = Math.max(0, Math.round((bill.totalAmount - nextPaid) * 100) / 100);
      const nextStatus: KhataStatus =
        nextRemaining <= 0 ? 'cleared' : nextPaid > 0 ? 'partial' : 'pending';
      const nextClearedDate = nextStatus === 'cleared' ? payDate : '';

      const updated: KhataEntry = {
        ...bill,
        paidAmount: nextPaid,
        remainingAmount: nextRemaining,
        status: nextStatus,
        payments: nextPayments,
        clearedDate: nextClearedDate,
        updatedAt: Timestamp.now(),
      };
      updatedById.set(bill.id, updated);
      batch.update(doc(db, `shops/${uid}/khata`, bill.id), {
        paidAmount: nextPaid,
        remainingAmount: nextRemaining,
        status: nextStatus,
        payments: nextPayments,
        clearedDate: nextClearedDate,
        updatedAt: serverTimestamp(),
      });

      remainingToApply = Math.round((remainingToApply - roundedChunk) * 100) / 100;
      appliedTotal = Math.round((appliedTotal + roundedChunk) * 100) / 100;
    }

    if (updatedById.size === 0) return { settledCount: 0, appliedAmount: 0 };

    const previousSnapshot = khataEntriesRef.current;
    setKhataEntries((prev) => {
      const next = prev.map((k) => updatedById.get(k.id) || k);
      writeLocalKhataEntries(uid, next);
      return next;
    });

    if (!khataCloudDeniedRef.current) {
      batch.commit().catch((error) => {
        if (isPermissionDeniedError(error)) {
          khataCloudDeniedRef.current = true;
          return;
        }
        setKhataEntries(previousSnapshot);
        writeLocalKhataEntries(uid, previousSnapshot);
        captureFirestoreError(error, OperationType.WRITE, `shops/${uid}/khata`);
        notify('error', 'Failed to settle Khata bills in cloud.');
      });
    }

    const sampleName = openBills[0].customerName;
    void logActivity({
      category: 'khata',
      action: 'khata_payment',
      title: `Khata Settle: ${sampleName}`,
      detail: `Received ${appliedTotal} across ${updatedById.size} bill(s)`,
      refNo: openBills[0].receiptNo,
    });

    notify(
      'success',
      `${sampleName}: ${appliedTotal.toLocaleString()} wasool ho gaya (${updatedById.size} bill update hue).`
    );

    return { settledCount: updatedById.size, appliedAmount: appliedTotal };
  };

  const updateKhataEntry: ShopContextValue['updateKhataEntry'] = async (khataId, input) => {
    const activeUser = await resolveActiveUser();
    const uid = activeUser.uid;
    const target = khataEntriesRef.current.find((k) => k.id === khataId);
    if (!target) return;
    const nextCustomer =
      sanitizeText(input.customerName ?? target.customerName, FIELD_LIMITS.customerName) ||
      target.customerName;
    const nextMobile = sanitizeText(input.mobileNumber ?? target.mobileNumber, FIELD_LIMITS.mobileNumber);
    const nextSummary =
      sanitizeText(input.itemSummary ?? target.itemSummary, FIELD_LIMITS.notes) ||
      target.itemSummary;
    const nextNotes = sanitizeText(input.notes ?? target.notes, FIELD_LIMITS.notes);
    const nextBillDate = ensureValidDate(input.billDate ?? target.billDate);
    const nextTotal =
      input.totalAmount !== undefined
        ? clampNumber(Math.round((Number(input.totalAmount) || 0) * 100) / 100, 0, 100000000)
        : target.totalAmount;
    const nextPaid =
      input.paidAmount !== undefined
        ? clampNumber(Math.round((Number(input.paidAmount) || 0) * 100) / 100, 0, nextTotal)
        : Math.min(target.paidAmount, nextTotal);
    const nextRemaining = Math.max(0, Math.round((nextTotal - nextPaid) * 100) / 100);
    const nextStatus: KhataStatus =
      nextRemaining <= 0 ? 'cleared' : nextPaid > 0 ? 'partial' : 'pending';
    const nextClearedDate = nextStatus === 'cleared' ? target.clearedDate || nextBillDate : '';

    setKhataEntries((prev) => {
      const next = prev.map((k) =>
        k.id === khataId
          ? {
              ...k,
              billDate: nextBillDate,
              customerName: nextCustomer,
              mobileNumber: nextMobile,
              itemSummary: nextSummary,
              notes: nextNotes,
              totalAmount: nextTotal,
              paidAmount: nextPaid,
              remainingAmount: nextRemaining,
              status: nextStatus,
              clearedDate: nextClearedDate,
              updatedAt: Timestamp.now(),
            }
          : k
      );
      writeLocalKhataEntries(uid, next);
      return next;
    });

    if (!khataCloudDeniedRef.current) {
      updateDoc(doc(db, `shops/${uid}/khata`, khataId), {
        billDate: nextBillDate,
        customerName: nextCustomer,
        mobileNumber: nextMobile,
        itemSummary: nextSummary,
        notes: nextNotes,
        totalAmount: nextTotal,
        paidAmount: nextPaid,
        remainingAmount: nextRemaining,
        status: nextStatus,
        clearedDate: nextClearedDate,
        updatedAt: serverTimestamp(),
      }).catch((error) => {
        if (isPermissionDeniedError(error)) {
          khataCloudDeniedRef.current = true;
          return;
        }
        setKhataEntries((prev) => {
          const next = prev.map((k) => (k.id === khataId ? target : k));
          writeLocalKhataEntries(uid, next);
          return next;
        });
        captureFirestoreError(error, OperationType.UPDATE, `shops/${uid}/khata/${khataId}`);
        notify('error', 'Failed to update Khata entry.');
      });
    }

    void logActivity({
      category: 'khata',
      action: 'khata_edit',
      title: `Khata Edited: ${nextCustomer}`,
      detail: nextSummary,
      refNo: target.linkedReceiptNo || target.receiptNo,
    });
    notify('success', 'Khata entry updated.');
  };

  const deleteKhataEntry: ShopContextValue['deleteKhataEntry'] = async (khataId) => {
    const activeUser = await resolveActiveUser();
    const uid = activeUser.uid;
    const target = khataEntriesRef.current.find((k) => k.id === khataId);
    if (!target) return;
    if (target.linkedDocId) {
      addDismissedKhataBillId(uid, target.linkedDocId);
    }
    setKhataEntries((prev) => {
      const next = prev.filter((k) => k.id !== khataId);
      writeLocalKhataEntries(uid, next);
      return next;
    });

    if (!khataCloudDeniedRef.current) {
      deleteDoc(doc(db, `shops/${uid}/khata`, khataId)).catch((error) => {
        if (isPermissionDeniedError(error)) {
          khataCloudDeniedRef.current = true;
          return;
        }
        setKhataEntries((prev) => {
          const next = [target, ...prev];
          writeLocalKhataEntries(uid, next);
          return next;
        });
        captureFirestoreError(error, OperationType.DELETE, `shops/${uid}/khata/${khataId}`);
        notify('error', 'Failed to delete Khata entry.');
      });
    }

    void logActivity({
      category: 'khata',
      action: 'khata_delete',
      title: `Khata Deleted: ${target.customerName}`,
      detail: `${target.itemSummary} · Remaining ${target.remainingAmount}`,
      refNo: target.linkedReceiptNo || target.receiptNo,
    });
    notify('info', 'Khata entry deleted.');
  };

  // Automatically detect every bill across Battery, Tehzab, and Charging where a
  // partial payment leaves a remaining amount, and ensure it has a Khata entry.
  const syncUnpaidBillsToKhata = useCallback(
    async (options?: { silent?: boolean }): Promise<number> => {
      const activeUser = auth.currentUser;
      if (!activeUser || !activeUser.emailVerified) return 0;
      const uid = activeUser.uid;
      const currentKhata = khataEntriesRef.current;
      const dismissed = readDismissedKhataBillIds(uid);

      const hasExisting = (docId: string, receiptNo: string, source: KhataSourceType) => {
        const detId = sanitizeId(`kht_${source}_${docId}`).slice(0, 120);
        return currentKhata.some(
          (k) =>
            k.id === detId ||
            (docId && k.linkedDocId === docId) ||
            (receiptNo && k.linkedReceiptNo === receiptNo && k.sourceType === source)
        );
      };

      const toCreate: KhataEntry[] = [];
      const toWriteCloud: { id: string; payload: Record<string, unknown> }[] = [];

      const queueBill = (params: {
        sourceType: KhataSourceType;
        docId: string;
        receiptNo: string;
        billDate: string;
        customerName: string;
        mobileNumber: string;
        itemSummary: string;
        totalAmount: number;
        paidCash: number;
        paidBank: number;
        paidScrap: number;
        notes: string;
      }) => {
        const totalPaid =
          Math.max(0, params.paidCash) +
          Math.max(0, params.paidBank) +
          Math.max(0, params.paidScrap);
        const remaining = Math.round((params.totalAmount - totalPaid) * 100) / 100;
        if (params.totalAmount <= 0 || totalPaid <= 0 || remaining <= 0) return;
        if (!options?.silent) {
          // Manual sync re-imports any previously dismissed unpaid bill cleanly
        } else if (dismissed.has(params.docId)) {
          return;
        }
        if (hasExisting(params.docId, params.receiptNo, params.sourceType)) return;

        const khataId = sanitizeId(`kht_${params.sourceType}_${params.docId}`).slice(0, 120);
        if (toCreate.some((e) => e.id === khataId)) return;

        const billDate = ensureValidDate(params.billDate || getTodayDateString());
        const customerName =
          sanitizeText(params.customerName || 'Walk-in Customer', FIELD_LIMITS.customerName) ||
          'Walk-in Customer';
        const mobileNumber = sanitizeText(params.mobileNumber || '', FIELD_LIMITS.mobileNumber);
        const itemSummary =
          sanitizeText(params.itemSummary || 'Credit Bill', FIELD_LIMITS.notes) || 'Credit Bill';
        const notes = sanitizeText(params.notes || '', FIELD_LIMITS.notes);
        const initialMethod: KhataPaymentMethod =
          params.paidCash >= params.paidBank && params.paidCash >= params.paidScrap
            ? 'cash'
            : params.paidBank >= params.paidScrap
              ? 'bank'
              : 'scrap';
        const receiptNo = generateReceiptNo('KHT');
        const payments: KhataPaymentRecord[] = [
          {
            id: generateDocId('pay'),
            date: billDate,
            amount: totalPaid,
            method: initialMethod,
            note: 'Initial payment at bill time',
            recordedAt: new Date().toISOString(),
          },
        ];

        const base = {
          ownerId: uid,
          receiptNo,
          billDate,
          customerName,
          mobileNumber,
          sourceType: params.sourceType,
          linkedDocId: params.docId,
          linkedReceiptNo: sanitizeText(params.receiptNo || '', FIELD_LIMITS.receiptNo),
          itemSummary,
          totalAmount: Math.round(params.totalAmount * 100) / 100,
          paidAmount: Math.round(totalPaid * 100) / 100,
          remainingAmount: remaining,
          status: 'partial' as KhataStatus,
          payments,
          notes,
          clearedDate: '',
        };

        toCreate.push({
          id: khataId,
          ...base,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        });
        toWriteCloud.push({
          id: khataId,
          payload: {
            ...base,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
      };

      for (const s of sales) {
        queueBill({
          sourceType: 'battery',
          docId: s.id,
          receiptNo: s.receiptNo,
          billDate: s.saleDate,
          customerName: s.customerName,
          mobileNumber: s.mobileNumber,
          itemSummary: `${s.batteryName} (${s.capacityAh || '150'}Ah × ${s.quantity || 1})`,
          totalAmount: Number(s.totalAmount) || 0,
          paidCash: Number(s.paidCash) || 0,
          paidBank: Number(s.paidBank) || 0,
          paidScrap: Number(s.paidScrap) || 0,
          notes: s.notes || '',
        });
      }

      for (const t of tehzabSales) {
        queueBill({
          sourceType: 'tehzab',
          docId: t.id,
          receiptNo: t.receiptNo,
          billDate: t.saleDate,
          customerName: t.customerName,
          mobileNumber: t.mobileNumber,
          itemSummary: `${t.litersLabel || `${t.litersNumeric}L`} Tehzab × ${t.quantity || 1} pcs`,
          totalAmount: Number(t.totalAmount) || 0,
          paidCash: Number(t.paidCash) || 0,
          paidBank: Number(t.paidBank) || 0,
          paidScrap: Number(t.paidScrap) || 0,
          notes: t.notes || '',
        });
      }

      for (const c of chargingTickets) {
        queueBill({
          sourceType: 'charging',
          docId: c.id,
          receiptNo: c.receiptNo,
          billDate: c.dropDate,
          customerName: c.customerName,
          mobileNumber: c.mobileNumber,
          itemSummary: `${c.batteryName} (${c.voltage || '12V'})`,
          totalAmount: Number(c.amount) || 0,
          paidCash: Number(c.paidCash) || 0,
          paidBank: Number(c.paidBank) || 0,
          paidScrap: Number(c.paidScrap) || 0,
          notes: c.notes || '',
        });
      }

      if (toCreate.length === 0) {
        if (!options?.silent) {
          notify('info', 'Sab remaining amount wale bills already Khata mein maujood hain.');
        }
        return 0;
      }

      if (!options?.silent) {
        for (const item of toCreate) {
          if (item.linkedDocId) removeDismissedKhataBillId(uid, item.linkedDocId);
        }
      }

      setKhataEntries((prev) => {
        const existingIds = new Set(prev.map((k) => k.id));
        const additions = toCreate.filter((e) => !existingIds.has(e.id));
        if (additions.length === 0) return prev;
        const next = sortByCreatedAtDesc([...additions, ...prev]);
        writeLocalKhataEntries(uid, next);
        return next;
      });

      if (!khataCloudDeniedRef.current) {
        for (const w of toWriteCloud) {
          setDoc(doc(db, `shops/${uid}/khata`, w.id), w.payload).catch((err) => {
            if (isPermissionDeniedError(err)) {
              khataCloudDeniedRef.current = true;
            }
          });
        }
      }

      if (!options?.silent) {
        notify('success', `${toCreate.length} remaining bill${toCreate.length === 1 ? '' : 's'} Khata mein add ho gaye!`);
      }
      return toCreate.length;
    },
    [sales, tehzabSales, chargingTickets, notify]
  );

  // Run one lightweight auto-sync pass after bills hydrate so past/unlinked partial bills appear in Khata
  useEffect(() => {
    if (!user || !user.emailVerified || dataLoading) return;
    if (sales.length === 0 && tehzabSales.length === 0 && chargingTickets.length === 0) return;
    const timer = window.setTimeout(() => {
      void syncUnpaidBillsToKhata({ silent: true });
    }, 800);
    return () => window.clearTimeout(timer);
  }, [user, dataLoading, sales.length, tehzabSales.length, chargingTickets.length, syncUnpaidBillsToKhata]);

  // =========================================================================
  // Universal QR Bill Lookup (Combined Bills, Battery Sales, Charging, Returns, Tehzab, Claims, Khata)
  // =========================================================================

  const findBillByScan = useCallback(
    (rawScan: string): ReceiptData | null => {
      const cleaned = rawScan.trim();
      if (!cleaned) return null;

      const extracted = extractReceiptNoFromScan(cleaned);
      const needle = (extracted || cleaned).toLowerCase();

      // Exact receiptNo match across all bill collections first (Combined POS bills first)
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

      const exactTerm = terminalSales.find(
        (tr) => getTerminalReceiptNo(tr).toLowerCase() === needle
      );
      if (exactTerm) return { kind: 'terminal', data: exactTerm };

      // Exact serial number match on charging tickets (single or multi-battery)
      const exactChgSerial = chargingTickets.find(
        (c) =>
          (c.serialNumber && c.serialNumber.toLowerCase() === needle) ||
          (Array.isArray(c.batteries) &&
            c.batteries.some((b) => b.serialNumber && b.serialNumber.toLowerCase() === needle))
      );
      if (exactChgSerial) return { kind: 'charging', data: exactChgSerial };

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

      const partTerm = terminalSales.find((tr) =>
        getTerminalReceiptNo(tr).toLowerCase().includes(needle)
      );
      if (partTerm) return { kind: 'terminal', data: partTerm };

      return null;
    },
    [combinedBills, sales, chargingTickets, returns, tehzabSales, warrantyClaims, terminalSales]
  );

  // =========================================================================
  // Verified Non-Destructive Backup Restore (Strict Per-UID Isolation + Batched)
  // =========================================================================

  const restoreShopBackup: ShopContextValue['restoreShopBackup'] = async (backup, scope) => {
    const activeUser = await resolveActiveUser();
    const uid = activeUser.uid;
    const effectiveScope: RestoreScopeSelection = {
      ...ALL_RESTORE_SCOPE,
      ...(scope || {}),
    };

    const existingInvIds = new Set(inventory.map((i) => i.id));
    const existingSaleIds = new Set(sales.map((s) => s.id));
    const existingChgById = new Map(chargingTickets.map((c) => [c.id, c]));
    const existingRetIds = new Set(returns.map((r) => r.id));
    const existingTzbIds = new Set(tehzabSales.map((t) => t.id));
    const existingTermIds = new Set(terminalSales.map((t) => t.id));
    const existingExpIds = new Set(expenses.map((e) => e.id));
    const existingBarcodeIds = new Set(barcodeItems.map((b) => b.id));
    const existingCombinedIds = new Set(combinedBills.map((b) => b.id));
    const existingClaimIds = new Set(warrantyClaims.map((w) => w.id));
    const existingKhataIds = new Set(khataEntries.map((k) => k.id));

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
        const receiptNo =
          sanitizeId(sale.receiptNo || '') || generateReceiptNo('AMB');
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

    // 3. Charging Tickets (Atomic exact-status restore + automatic status upgrade for existing tickets!)
    if (effectiveScope.charging) {
      for (const chg of backup.collections.charging || []) {
        const cleanId = sanitizeId(chg.id || '') || generateDocId('chg');
        const targetStatus: 'charging' | 'ready' | 'delivered' =
          chg.status === 'delivered'
            ? 'delivered'
            : chg.status === 'ready'
            ? 'ready'
            : 'charging';
        const resolvedDeliveredDate =
          targetStatus === 'delivered'
            ? sanitizeText(chg.deliveredDate || chg.dropDate || getTodayDateString(), 30) ||
              getTodayDateString()
            : '';

        const existingChg = existingChgById.get(cleanId);
        if (existingChg) {
          // If backup has a MORE ADVANCED status (e.g. Received/Delivered) than local DB,
          // upgrade it instead of skipping! Fixes restored tickets staying "Not Received".
          if (
            existingChg.status !== 'delivered' &&
            (targetStatus === 'delivered' ||
              (targetStatus === 'ready' && existingChg.status === 'charging'))
          ) {
            chargingPostUpdates.push({
              id: cleanId,
              status: targetStatus,
              deliveredDate: resolvedDeliveredDate,
            });
          } else {
            skippedCount++;
          }
          continue;
        }

        const receiptNo =
          sanitizeId(chg.receiptNo || '') || generateReceiptNo('CHG');
        const paymentStatus: PaymentStatus =
          targetStatus === 'delivered' || chg.paymentStatus === 'paid' ? 'paid' : 'pending';

        const restoredBatteries: ChargingBatteryItem[] = Array.isArray(chg.batteries)
          ? chg.batteries
              .slice(0, 20)
              .map((b, index) => ({
                id: sanitizeId(b.id || '') || `${cleanId}_b${index + 1}`,
                batteryName:
                  sanitizeText(b.batteryName || 'Battery', FIELD_LIMITS.batteryName) || 'Battery',
                voltage:
                  sanitizeText(b.voltage || '150 Ah', FIELD_LIMITS.chargingVoltage) || '150 Ah',
                serialNumber: sanitizeText(b.serialNumber || '', FIELD_LIMITS.serialNumber),
                amount: clampNumber(Number(b.amount) || 0, 0, 1000000),
              }))
              .filter((b) => b.batteryName.length > 0)
          : [];
        const restoredBatteryStates = Object.fromEntries(
          restoredBatteries.map((battery, index) => [
            battery.id || `${cleanId}_b${index + 1}`,
            {
              handoverStatus: targetStatus === 'delivered' ? 'received' : 'pending',
              paymentStatus,
              deliveredDate: targetStatus === 'delivered' ? resolvedDeliveredDate : '',
            },
          ])
        );
        const restoredSerial = sanitizeText(chg.serialNumber || '', FIELD_LIMITS.serialNumber);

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
            ...(restoredSerial ? { serialNumber: restoredSerial } : {}),
            ...(restoredBatteries.length > 0 ? { batteries: restoredBatteries } : {}),
            ...(restoredBatteries.length > 0 ? { batteryStates: restoredBatteryStates } : {}),
            amount: clampNumber(Number(chg.amount) || 0, 0, 1000000),
            paymentStatus,
            status: targetStatus,
            deliveredDate: resolvedDeliveredDate,
            ...buildPaymentRestoreFields(chg),
            notes: sanitizeText(chg.notes || '', FIELD_LIMITS.notes),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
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
        const receiptNo =
          sanitizeId(ret.receiptNo || '') || generateReceiptNo('RET');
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
        const receiptNo =
          sanitizeId(tzb.receiptNo || '') || generateReceiptNo('TZB');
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
        const qty = clampNumber(Math.round(Number(trm.quantity) || 1), 1, 10000);
        const price = clampNumber(Number(trm.price) || 0, 0, 100000000);
        const unitPrice = clampNumber(
          Number(trm.unitPrice) > 0 ? Number(trm.unitPrice) : price / qty,
          0,
          10000000
        );
        const receiptNo =
          sanitizeId(trm.receiptNo || '', FIELD_LIMITS.receiptNo) ||
          getTerminalReceiptNo({ id: cleanId });
        createOps.push({
          refPath: `shops/${uid}/terminalSales`,
          id: cleanId,
          data: {
            ownerId: uid,
            receiptNo,
            saleDate: ensureValidDate(trm.saleDate),
            terminalName:
              sanitizeText(trm.terminalName || 'Battery Terminal', FIELD_LIMITS.terminalName) ||
              'Battery Terminal',
            quantity: qty,
            unitPrice,
            price,
            customerName: sanitizeText(
              trm.customerName || 'Walk-in Customer',
              FIELD_LIMITS.customerName
            ),
            mobileNumber: sanitizeText(trm.mobileNumber || '', FIELD_LIMITS.mobileNumber),
            notes: sanitizeText(trm.notes || '', FIELD_LIMITS.notes),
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

    // 8. Combined Multi-Item Bills
    if (effectiveScope.combinedBills) {
      for (const cb of backup.collections.combinedBills || []) {
        const cleanId = sanitizeId(cb.id || '') || generateDocId('pos');
        if (existingCombinedIds.has(cleanId)) {
          skippedCount++;
          continue;
        }
        if (!Array.isArray(cb.items) || cb.items.length === 0) continue;
        const receiptNo = sanitizeId(cb.receiptNo || '') || generateReceiptNo('POS');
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
            items: cb.items.slice(0, 30),
            itemCount: clampNumber(Math.round(Number(cb.itemCount) || cb.items.length), 1, 1000),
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

    // 8b. Customer Khata Entries
    if (effectiveScope.khataEntries !== false) {
      for (const kh of backup.collections.khataEntries || []) {
        const cleanId = sanitizeId(kh.id || '') || generateDocId('kht');
        if (existingKhataIds.has(cleanId)) {
          skippedCount++;
          continue;
        }
        const totalAmount = clampNumber(Number(kh.totalAmount) || 0, 0, 100000000);
        const paidAmount = clampNumber(Number(kh.paidAmount) || 0, 0, totalAmount);
        const remainingAmount = Math.max(0, Math.round((totalAmount - paidAmount) * 100) / 100);
        const status: KhataStatus =
          remainingAmount <= 0 ? 'cleared' : paidAmount > 0 ? 'partial' : 'pending';
        const billDate = ensureValidDate(kh.billDate);
        createOps.push({
          refPath: `shops/${uid}/khata`,
          id: cleanId,
          data: {
            ownerId: uid,
            receiptNo: sanitizeId(kh.receiptNo || '') || generateReceiptNo('KHT'),
            billDate,
            customerName: sanitizeText(kh.customerName || 'Customer', FIELD_LIMITS.customerName) || 'Customer',
            mobileNumber: sanitizeText(kh.mobileNumber || '', FIELD_LIMITS.mobileNumber),
            sourceType: (['battery', 'tehzab', 'charging', 'manual'].includes(kh.sourceType)
              ? kh.sourceType
              : 'manual') as KhataSourceType,
            linkedDocId: sanitizeId(kh.linkedDocId || ''),
            linkedReceiptNo: sanitizeText(kh.linkedReceiptNo || '', FIELD_LIMITS.receiptNo),
            itemSummary: sanitizeText(kh.itemSummary || 'Credit Bill', FIELD_LIMITS.notes) || 'Credit Bill',
            totalAmount,
            paidAmount,
            remainingAmount,
            status,
            payments: Array.isArray(kh.payments) ? kh.payments.slice(0, 50) : [],
            notes: sanitizeText(kh.notes || '', FIELD_LIMITS.notes),
            clearedDate: status === 'cleared' ? ensureValidDate(kh.clearedDate || billDate) : '',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
      }
    }

    // 9. Warranty Claims (restored in a second pass after parent BatterySale docs exist)
    if (effectiveScope.warrantyClaims) {
      for (const wc of backup.collections.warrantyClaims || []) {
        const cleanId = sanitizeId(wc.id || '') || generateDocId('wrn');
        const cleanSaleId = sanitizeId(wc.saleId || '');
        if (existingClaimIds.has(cleanId)) {
          skippedCount++;
          continue;
        }
        // Only create claim if parent sale exists or is being restored in this pass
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
        const receiptNo = sanitizeId(wc.receiptNo || '') || generateReceiptNo('WRN');
        const validActions: WarrantyClaimAction[] = [
          'replaced_removed',
          'voided_removed',
          'company_claim',
        ];
        const safeAction: WarrantyClaimAction = validActions.includes(wc.claimAction)
          ? wc.claimAction
          : 'replaced_removed';
        claimCreateOps.push({
          refPath: `shops/${uid}/warrantyClaims`,
          id: cleanId,
          data: {
            ownerId: uid,
            receiptNo,
            saleId: cleanSaleId,
            originalReceiptNo:
              sanitizeText(wc.originalReceiptNo || receiptNo, FIELD_LIMITS.receiptNo) || receiptNo,
            claimDate: ensureValidDate(wc.claimDate),
            originalSaleDate: ensureValidDate(wc.originalSaleDate),
            customerName:
              sanitizeText(wc.customerName || 'Customer', FIELD_LIMITS.customerName) || 'Customer',
            mobileNumber: sanitizeText(wc.mobileNumber || '', FIELD_LIMITS.mobileNumber),
            batteryName:
              sanitizeText(wc.batteryName || 'Battery', FIELD_LIMITS.batteryName) || 'Battery',
            capacityAh: sanitizeText(wc.capacityAh || '', FIELD_LIMITS.capacityAh),
            warrantyPeriod: sanitizeText(wc.warrantyPeriod || '', FIELD_LIMITS.warranty),
            warrantyCardNo: sanitizeText(wc.warrantyCardNo || '', FIELD_LIMITS.warranty),
            oldBatterySerial: sanitizeText(wc.oldBatterySerial || '', FIELD_LIMITS.warranty),
            replacementSerial: sanitizeText(wc.replacementSerial || '', FIELD_LIMITS.warranty),
            claimAction: safeAction,
            diagnosticFault:
              sanitizeText(wc.diagnosticFault || 'Warranty Claim', 200) || 'Warranty Claim',
            notes: sanitizeText(wc.notes || '', FIELD_LIMITS.notes),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
      }
    }

    try {
      // Commit primary creates in safe chunks of 400 (well under Firestore's 500 batch limit)
      const CHUNK_SIZE = 400;
      for (let i = 0; i < createOps.length; i += CHUNK_SIZE) {
        const chunk = createOps.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);
        for (const op of chunk) {
          batch.set(doc(db, op.refPath, op.id), op.data);
        }
        await batch.commit();
      }

      // Commit warranty claims in pass 2 (after parent sales docs are guaranteed committed)
      for (let i = 0; i < claimCreateOps.length; i += CHUNK_SIZE) {
        const chunk = claimCreateOps.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);
        for (const op of chunk) {
          batch.set(doc(db, op.refPath, op.id), op.data);
        }
        await batch.commit();
      }

      // Commit 2nd-step status transitions for ready/delivered charging tickets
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
        await batch.commit();
      }

      // 10. Optional Shop Profile settings restore
      let profileRestored = false;
      if (effectiveScope.shopProfile && backup.shopProfile && shopProfile) {
        const bp = backup.shopProfile;
        await updateDoc(doc(db, 'shops', uid), {
          shopName:
            sanitizeText(bp.shopName || shopProfile.shopName, FIELD_LIMITS.shopName) ||
            shopProfile.shopName,
          username:
            sanitizeText(bp.username || shopProfile.username, FIELD_LIMITS.username) ||
            shopProfile.username,
          phone: sanitizeText(bp.phone ?? shopProfile.phone, FIELD_LIMITS.phone),
          mobileNumber: sanitizeText(
            bp.mobileNumber ?? shopProfile.mobileNumber ?? '',
            FIELD_LIMITS.mobileNumber
          ),
          shopEmail: sanitizeText(
            bp.shopEmail ?? shopProfile.shopEmail ?? '',
            FIELD_LIMITS.email
          ),
          proprietorName: sanitizeText(
            bp.proprietorName ?? shopProfile.proprietorName ?? '',
            FIELD_LIMITS.proprietorName
          ),
          servedBy: sanitizeText(
            bp.servedBy ?? shopProfile.servedBy ?? '',
            FIELD_LIMITS.servedBy
          ),
          address: sanitizeText(bp.address ?? shopProfile.address, FIELD_LIMITS.address),
          currency:
            sanitizeText(bp.currency || shopProfile.currency, FIELD_LIMITS.currency) ||
            shopProfile.currency,
          receiptFooter: sanitizeText(
            bp.receiptFooter ?? shopProfile.receiptFooter,
            FIELD_LIMITS.receiptFooter
          ),
          defaultTehzabRatePerLiter: clampNumber(
            Number(bp.defaultTehzabRatePerLiter ?? shopProfile.defaultTehzabRatePerLiter) || 120,
            0,
            1000000
          ),
          updatedAt: serverTimestamp(),
        });
        profileRestored = true;
      }

      const totalRestored = createOps.length + claimCreateOps.length + chargingPostUpdates.length;

      logIncident(
        {
          severity: 'info',
          source: 'backup',
          message: `Restored ${createOps.length + claimCreateOps.length} record(s), upgraded ${chargingPostUpdates.length} charging status(es)${profileRestored ? ' + Shop Profile' : ''}; skipped ${skippedCount} existing record(s).`,
        },
        uid
      );

      notify(
        'success',
        `Backup restored: ${createOps.length + claimCreateOps.length} imported${
          chargingPostUpdates.length > 0
            ? `, ${chargingPostUpdates.length} charging status(es) updated to Received/Ready`
            : ''
        }${profileRestored ? ' + Shop Profile updated' : ''}, ${skippedCount} already up to date.`
      );
      void logActivity({
        category: 'security',
        action: 'backup_restore',
        title: 'JSON Backup Restored',
        detail: `Restored ${createOps.length + claimCreateOps.length} record(s), updated ${chargingPostUpdates.length} charging status(es)${profileRestored ? ' & Shop Profile' : ''}; skipped ${skippedCount} existing.`,
      });
      return { restoredCount: totalRestored, skippedCount, profileRestored };
    } catch (error) {
      captureFirestoreError(error, OperationType.WRITE, `shops/${uid}`);
      throw error;
    }
  };

  const syncAndMergeAllData: ShopContextValue['syncAndMergeAllData'] = useCallback(
    async (options) => {
      if (mergeInFlightRef.current) return null;
      const activeUser = auth.currentUser;
      if (!activeUser || !activeUser.emailVerified) {
        if (options?.manual) {
          notify('error', 'Please sign in with a verified account first.');
        }
        return null;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        if (options?.manual) {
          notify('error', 'Cannot merge cloud data while offline. Connect to the internet first.');
        }
        return null;
      }

      const uid = activeUser.uid;
      mergeInFlightRef.current = true;
      setMergeInProgress(true);
      try {
        if (options?.manual) {
          await reconnectFirestoreNetwork().catch(() => {});
        }
        await flushPendingFirestoreWrites(5000).catch(() => {});

        const localSources: MergeableCollectionsSnapshot[] = [];
        if (preMergeLocalSnapRef.current.uid === uid && preMergeLocalSnapRef.current.snap) {
          localSources.push(preMergeLocalSnapRef.current.snap);
        }
        const warmForUid = readWarmCacheForUid(uid);
        if (warmForUid) localSources.push(warmForUid);
        const legacyWarmForUid = readLegacyWarmCacheForUid(uid);
        if (legacyWarmForUid) localSources.push(legacyWarmForUid);
        const rolling = getRollingRecoverySnapshotData<MergeableCollectionsSnapshot>(uid);
        if (rolling) localSources.push(rolling);
        const vaultSnaps = await readAllVaultSnapshotsForMerge(uid).catch(() => []);
        if (vaultSnaps.length > 0) localSources.push(...vaultSnaps);

        const result = await mergeAllSourcesIntoPrimaryCloud({
          uid,
          primaryDb: db,
          secondaryDb: getSecondaryFirestoreDb(),
          fallbackEmail: activeUser.email || '',
          fallbackUsername: activeUser.displayName || 'Shop Owner',
          localSnapshots: localSources,
        });

        await flushPendingFirestoreWrites(8000).catch(() => {});
        if (result.failedCount === 0) {
          try {
            localStorage.setItem(`${DEVICE_MERGE_DONE_PREFIX}${uid}`, new Date().toISOString());
            if (legacyWarmForUid) {
              localStorage.removeItem(LEGACY_WARM_CACHE_KEY);
            }
          } catch {
            // Ignore storage errors
          }
        }
        setLastMergeSummary(result.summary);
        setLastCloudSyncAt(new Date().toISOString());

        if (result.importedCount > 0 || result.upgradedCount > 0 || result.profileMigrated) {
          logIncident(
            {
              severity: 'info',
              source: 'backup',
              message: result.summary,
            },
            uid
          );
          notify('success', result.summary);
        } else if (options?.manual) {
          notify('info', result.summary);
        }
        return result;
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        if (options?.manual) {
          notify('error', `Cloud sync merge failed: ${msg}`);
        }
        console.warn('Auto cross-device/database merge notice:', error);
        return null;
      } finally {
        mergeInFlightRef.current = false;
        setMergeInProgress(false);
      }
    },
    [notify]
  );

  syncAndMergeRef.current = syncAndMergeAllData;

  // Automatic safe add-only cross-DB & offline-cache merge when verified shop loads
  useEffect(() => {
    if (!user || !user.emailVerified || !shopProfile || shopProfile.ownerId !== user.uid) {
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

    // Run once per browser session after initial listeners settle to prevent
    // WatchChangeAggregator target contention on cold start.
    const sessionMergeKey = `al_makka_auto_merge_session_v1_${user.uid}`;
    try {
      if (window.sessionStorage.getItem(sessionMergeKey)) return;
    } catch {
      // Ignore sessionStorage errors
    }

    const timer = window.setTimeout(() => {
      try {
        window.sessionStorage.setItem(sessionMergeKey, '1');
      } catch {
        // Ignore sessionStorage errors
      }
      void syncAndMergeAllData({ manual: false });
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [user, shopProfile?.ownerId, syncAndMergeAllData]);

  const clearLocalCacheAndResync = useCallback(async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      notify('error', 'Cache was not cleared because this device is offline. Reconnect and retry.');
      return;
    }

    try {
      await flushPendingFirestoreWrites(10000);
    } catch (error) {
      notify(
        'error',
        `Cache was not cleared because Firestore writes are still pending: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return;
    }

    clearAllWarmCaches();
    notify('info', 'Clearing local cache & IndexedDB... resyncing fresh data from cloud.');
    try {
      await purgeFirestoreLocalCache();
    } catch (error) {
      captureFirestoreError(error, OperationType.WRITE, null);
      notify('error', 'Cache cleanup failed. Reload the page to reconnect to Firestore.');
      return;
    }
    window.setTimeout(() => {
      window.location.reload();
    }, 250);
  }, [notify, captureFirestoreError]);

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
        if (auth.currentUser?.uid !== uid || observedAuthUidRef.current !== uid) return null;
        const currentCfg = getAutoBackupConfig(uid);
        const activeProfile =
          shopProfileRef.current?.ownerId === uid ? shopProfileRef.current : null;
        const backup = await fetchFreshFirestoreShopBackup(uid, activeProfile);
        await saveBackupToVault(uid, trigger, backup, currentCfg.maxSnapshots);
        if (auth.currentUser?.uid !== uid || observedAuthUidRef.current !== uid) return null;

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
        if (trigger === 'manual' && auth.currentUser?.uid === uid) {
          notify('error', 'Manual Firestore backup failed. Check your connection and try again.');
        }
        return null;
      } finally {
        backupInFlightRef.current = false;
        if (auth.currentUser?.uid === uid) setBackupRunning(false);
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
    khataEntries,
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
    khataEntries,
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
      khataEntries: cur.khataEntries,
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
      khataEntries.length,
      warrantyClaims.length,
      inventory[0]?.id ?? '',
      sales[0]?.id ?? '',
      chargingTickets[0]?.id ?? '',
      chargingTickets[0]?.status ?? '',
      expenses[0]?.id ?? '',
      tehzabSales[0]?.id ?? '',
      terminalSales[0]?.id ?? '',
      combinedBills[0]?.id ?? '',
      khataEntries[0]?.id ?? '',
      khataEntries[0]?.remainingAmount ?? 0,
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
    khataEntries,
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
      firestoreSyncStatus,
      firestoreSyncError,
      cloudDatabaseId: PRIMARY_FIRESTORE_DATABASE_ID,
      lastCloudSyncAt,
      mergeInProgress,
      lastMergeSummary,
      retryFirestoreSync,
      syncAndMergeAllData,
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
      khataEntries,
      pendingScannedBarcodes,
      enqueueBarcodeScan,
      consumePendingBarcodeScans,
      logActivity,
      activeReceipt,
      autoPrintReceipt,
      receiptInitialTab,
      setActiveReceipt,
      clearAutoPrint,
      clearReceiptInitialTab,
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
      undoChargingBatteryHandover,
      updateChargingPayment,
      deleteChargingTicket,
      createBatteryReturn,
      updateBatteryReturnReason,
      deleteBatteryReturn,
      createTehzabSale,
      updateTehzabSale,
      updateTehzabSaleNotes,
      deleteTehzabSale,
      createKhataEntry,
      recordKhataPayment,
      clearKhataEntry,
      settleCustomerKhata,
      updateKhataEntry,
      deleteKhataEntry,
      syncUnpaidBillsToKhata,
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
      firestoreSyncStatus,
      firestoreSyncError,
      lastCloudSyncAt,
      mergeInProgress,
      lastMergeSummary,
      retryFirestoreSync,
      syncAndMergeAllData,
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
      khataEntries,
      pendingScannedBarcodes,
      activeReceipt,
      autoPrintReceipt,
      receiptInitialTab,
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
      clearReceiptInitialTab,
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
      syncUnpaidBillsToKhata,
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
