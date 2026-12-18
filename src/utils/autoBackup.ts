import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  query,
  where,
  Timestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  ShopActivityLog,
  BatteryReturn,
  BatterySale,
  ChargingTicket,
  CombinedBill,
  InventoryItem,
  ShopBarcodeItem,
  ShopExpense,
  ShopProfile,
  TehzabSale,
  TerminalSale,
  WarrantyClaim,
} from '../types/pos';
import {
  createVerifiedShopBackup,
  triggerFileDownload,
  type ShopBackupFile,
} from './backup';

export type AutoBackupIntervalHours = 6 | 12 | 24 | 168;
export type BackupTriggerKind = 'auto' | 'manual';

export interface AutoBackupConfig {
  enabled: boolean;
  intervalHours: AutoBackupIntervalHours;
  autoDownloadJson: boolean;
  maxSnapshots: 5 | 10 | 20;
  lastBackupAt: string | null;
  lastBackupTrigger: BackupTriggerKind | null;
}

export interface VaultBackupSummary {
  id: string;
  ownerUid: string;
  createdAt: string;
  trigger: BackupTriggerKind;
  shopName: string;
  totalRecords: number;
  byteSize: number;
  checksumSha256: string;
  recordCounts: ShopBackupFile['recordCounts'];
}

interface VaultBackupRecord extends VaultBackupSummary {
  backupJson: string;
}

const CONFIG_KEY_PREFIX = 'al_makka_autobackup_cfg_v1_';
const FALLBACK_VAULT_PREFIX = 'al_makka_vault_fb_v1_';
const IDB_NAME = 'AlMakkaBackupVault';
const IDB_STORE = 'backups';
const IDB_VERSION = 1;

export const DEFAULT_AUTO_BACKUP_CONFIG: AutoBackupConfig = {
  enabled: true,
  intervalHours: 24,
  autoDownloadJson: false,
  maxSnapshots: 10,
  lastBackupAt: null,
  lastBackupTrigger: null,
};

function safeUidKey(uid: string): string {
  return uid.replace(/[^a-zA-Z0-9_-]/g, '');
}

export function getAutoBackupConfig(uid: string): AutoBackupConfig {
  try {
    const raw = localStorage.getItem(`${CONFIG_KEY_PREFIX}${safeUidKey(uid)}`);
    if (!raw) return { ...DEFAULT_AUTO_BACKUP_CONFIG };
    const parsed = JSON.parse(raw) as Partial<AutoBackupConfig>;
    const validIntervals: AutoBackupIntervalHours[] = [6, 12, 24, 168];
    const validMax: (5 | 10 | 20)[] = [5, 10, 20];
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
      intervalHours: validIntervals.includes(parsed.intervalHours as AutoBackupIntervalHours)
        ? (parsed.intervalHours as AutoBackupIntervalHours)
        : 24,
      autoDownloadJson: Boolean(parsed.autoDownloadJson),
      maxSnapshots: validMax.includes(parsed.maxSnapshots as 5 | 10 | 20)
        ? (parsed.maxSnapshots as 5 | 10 | 20)
        : 10,
      lastBackupAt: typeof parsed.lastBackupAt === 'string' ? parsed.lastBackupAt : null,
      lastBackupTrigger:
        parsed.lastBackupTrigger === 'auto' || parsed.lastBackupTrigger === 'manual'
          ? parsed.lastBackupTrigger
          : null,
    };
  } catch {
    return { ...DEFAULT_AUTO_BACKUP_CONFIG };
  }
}

export function saveAutoBackupConfig(uid: string, config: AutoBackupConfig): void {
  try {
    localStorage.setItem(`${CONFIG_KEY_PREFIX}${safeUidKey(uid)}`, JSON.stringify(config));
  } catch {
    // Ignore storage errors silently
  }
}

export function isAutoBackupDue(config: AutoBackupConfig, nowMs = Date.now()): boolean {
  if (!config.enabled) return false;
  if (!config.lastBackupAt) return true;
  const lastMs = Date.parse(config.lastBackupAt);
  if (Number.isNaN(lastMs)) return true;
  const intervalMs = config.intervalHours * 60 * 60 * 1000;
  return nowMs - lastMs >= intervalMs;
}

export function getNextScheduledBackupDate(config: AutoBackupConfig): Date | null {
  if (!config.enabled) return null;
  if (!config.lastBackupAt) return new Date();
  const lastMs = Date.parse(config.lastBackupAt);
  if (Number.isNaN(lastMs)) return new Date();
  return new Date(lastMs + config.intervalHours * 60 * 60 * 1000);
}

// =========================================================================
// Direct Live Firestore Reader for Authoritative Shop Data & History Export
// =========================================================================

function normalizeFirestoreValue(value: unknown): unknown {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (
    value &&
    typeof value === 'object' &&
    'seconds' in value &&
    'nanoseconds' in value &&
    typeof (value as { seconds: unknown }).seconds === 'number'
  ) {
    return new Date((value as { seconds: number }).seconds * 1000).toISOString();
  }
  if (Array.isArray(value)) {
    return value.map(normalizeFirestoreValue);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = normalizeFirestoreValue(v);
    }
    return out;
  }
  return value;
}

async function fetchOwnedCollection<T>(
  uid: string,
  subcollection: string
): Promise<T[]> {
  const path = `shops/${uid}/${subcollection}`;
  const ownedQuery = query(collection(db, path), where('ownerId', '==', uid));
  try {
    const snap =
      typeof navigator !== 'undefined' && navigator.onLine !== false
        ? await getDocsFromServer(ownedQuery).catch(() => getDocs(ownedQuery))
        : await getDocs(ownedQuery);
    return snap.docs.map((d) => {
      const normalized = normalizeFirestoreValue(d.data()) as Record<string, unknown>;
      return {
        id: d.id,
        ...normalized,
      } as T;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchFreshFirestoreShopBackup(
  uid: string,
  fallbackProfile?: ShopProfile | null
): Promise<ShopBackupFile> {
  const profilePath = `shops/${uid}`;
  let shopProfile: ShopProfile | null = fallbackProfile ?? null;

  try {
    const profileRef = doc(db, 'shops', uid);
    const profileSnap =
      typeof navigator !== 'undefined' && navigator.onLine !== false
        ? await getDocFromServer(profileRef).catch(() => getDoc(profileRef))
        : await getDoc(profileRef);
    if (profileSnap.exists()) {
      shopProfile = normalizeFirestoreValue(profileSnap.data()) as ShopProfile;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, profilePath);
  }

  if (!shopProfile) {
    throw new Error('Shop profile could not be loaded for Firestore backup.');
  }

  const [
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
  ] = await Promise.all([
    fetchOwnedCollection<InventoryItem>(uid, 'inventory'),
    fetchOwnedCollection<BatterySale>(uid, 'sales'),
    fetchOwnedCollection<ChargingTicket>(uid, 'charging'),
    fetchOwnedCollection<BatteryReturn>(uid, 'returns'),
    fetchOwnedCollection<TehzabSale>(uid, 'tehzabSales'),
    fetchOwnedCollection<TerminalSale>(uid, 'terminalSales'),
    fetchOwnedCollection<ShopExpense>(uid, 'expenses'),
    fetchOwnedCollection<ShopBarcodeItem>(uid, 'barcodeItems'),
    fetchOwnedCollection<CombinedBill>(uid, 'combinedBills'),
    fetchOwnedCollection<WarrantyClaim>(uid, 'warrantyClaims'),
    fetchOwnedCollection<ShopActivityLog>(uid, 'activityLogs'),
  ]);

  return createVerifiedShopBackup({
    uid,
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
}

export function buildBackupFilename(shopName: string, exportedAtIso: string, trigger: BackupTriggerKind): string {
  const safeShop = (shopName || 'al-makka-battery')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const stamp = exportedAtIso.replace(/[:.]/g, '-').slice(0, 19);
  return `${safeShop}-${trigger}-backup-${stamp}.json`;
}

export function downloadBackupFileObject(
  backup: ShopBackupFile,
  trigger: BackupTriggerKind
): void {
  const filename = buildBackupFilename(backup.shopName, backup.exportedAt, trigger);
  triggerFileDownload(
    JSON.stringify(backup, null, 2),
    filename,
    'application/json;charset=utf-8'
  );
}

// =========================================================================
// IndexedDB Persistent Backup Vault (Strictly Partitioned by ownerUid)
// =========================================================================

function openVaultDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const database = req.result;
        if (!database.objectStoreNames.contains(IDB_STORE)) {
          const store = database.createObjectStore(IDB_STORE, { keyPath: 'id' });
          store.createIndex('ownerUid', 'ownerUid', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function toSummary(rec: VaultBackupRecord): VaultBackupSummary {
  return {
    id: rec.id,
    ownerUid: rec.ownerUid,
    createdAt: rec.createdAt,
    trigger: rec.trigger,
    shopName: rec.shopName,
    totalRecords: rec.totalRecords,
    byteSize: rec.byteSize,
    checksumSha256: rec.checksumSha256,
    recordCounts: rec.recordCounts,
  };
}

function readFallbackVault(uid: string): VaultBackupRecord[] {
  try {
    const raw = localStorage.getItem(`${FALLBACK_VAULT_PREFIX}${safeUidKey(uid)}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as VaultBackupRecord[]) : [];
  } catch {
    return [];
  }
}

function writeFallbackVault(uid: string, records: VaultBackupRecord[]): void {
  try {
    // Keep only newest 3 in localStorage fallback to avoid 5MB quota pressure
    localStorage.setItem(
      `${FALLBACK_VAULT_PREFIX}${safeUidKey(uid)}`,
      JSON.stringify(records.slice(0, 3))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export async function listVaultBackups(ownerUid: string): Promise<VaultBackupSummary[]> {
  const database = await openVaultDb();
  if (!database) {
    return readFallbackVault(ownerUid)
      .filter((r) => r.ownerUid === ownerUid)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .map(toSummary);
  }

  return new Promise((resolve) => {
    try {
      const tx = database.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const index = store.index('ownerUid');
      const req = index.getAll(ownerUid);
      req.onsuccess = () => {
        const list = ((req.result || []) as VaultBackupRecord[])
          .filter((r) => r.ownerUid === ownerUid)
          .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
        resolve(list.map(toSummary));
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    } finally {
      database.close();
    }
  });
}

export async function getVaultBackupFile(
  ownerUid: string,
  id: string
): Promise<{ backup: ShopBackupFile; summary: VaultBackupSummary } | null> {
  const database = await openVaultDb();
  let rec: VaultBackupRecord | undefined;

  if (!database) {
    rec = readFallbackVault(ownerUid).find((r) => r.id === id && r.ownerUid === ownerUid);
  } else {
    rec = await new Promise<VaultBackupRecord | undefined>((resolve) => {
      try {
        const tx = database.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(id);
        req.onsuccess = () => {
          const found = req.result as VaultBackupRecord | undefined;
          resolve(found && found.ownerUid === ownerUid ? found : undefined);
        };
        req.onerror = () => resolve(undefined);
      } catch {
        resolve(undefined);
      } finally {
        database.close();
      }
    });
  }

  if (!rec) return null;
  try {
    const parsed = JSON.parse(rec.backupJson) as ShopBackupFile;
    return { backup: parsed, summary: toSummary(rec) };
  } catch {
    return null;
  }
}

export async function saveBackupToVault(
  ownerUid: string,
  trigger: BackupTriggerKind,
  backup: ShopBackupFile,
  maxSnapshots: number
): Promise<VaultBackupSummary> {
  const backupJson = JSON.stringify(backup, null, 2);
  const byteSize = new TextEncoder().encode(backupJson).length;
  const record: VaultBackupRecord = {
    id: `bkp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    ownerUid,
    createdAt: backup.exportedAt,
    trigger,
    shopName: backup.shopName,
    totalRecords: backup.recordCounts.total,
    byteSize,
    checksumSha256: backup.checksumSha256,
    recordCounts: backup.recordCounts,
    backupJson,
  };

  const database = await openVaultDb();
  if (!database) {
    const existing = readFallbackVault(ownerUid).filter((r) => r.ownerUid === ownerUid);
    const next = [record, ...existing].slice(0, Math.min(3, maxSnapshots));
    writeFallbackVault(ownerUid, next);
    return toSummary(record);
  }

  await new Promise<void>((resolve) => {
    try {
      const tx = database.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(record);
      const index = store.index('ownerUid');
      const allReq = index.getAll(ownerUid);
      allReq.onsuccess = () => {
        const owned = ((allReq.result || []) as VaultBackupRecord[])
          .filter((r) => r.ownerUid === ownerUid)
          .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
        const toPrune = owned.slice(maxSnapshots);
        for (const old of toPrune) {
          store.delete(old.id);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    } finally {
      database.close();
    }
  });

  return toSummary(record);
}

export async function deleteVaultBackup(ownerUid: string, id: string): Promise<void> {
  const database = await openVaultDb();
  if (!database) {
    const filtered = readFallbackVault(ownerUid).filter(
      (r) => !(r.id === id && r.ownerUid === ownerUid)
    );
    writeFallbackVault(ownerUid, filtered);
    return;
  }

  await new Promise<void>((resolve) => {
    try {
      const tx = database.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(id);
      req.onsuccess = () => {
        const found = req.result as VaultBackupRecord | undefined;
        if (found && found.ownerUid === ownerUid) {
          store.delete(id);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    } finally {
      database.close();
    }
  });
}

export async function readAllVaultSnapshotsForMerge(uid: string): Promise<
  Array<{
    shopProfile?: ShopProfile | null;
    inventory?: InventoryItem[];
    sales?: BatterySale[];
    chargingTickets?: ChargingTicket[];
    returns?: BatteryReturn[];
    tehzabSales?: TehzabSale[];
    terminalSales?: TerminalSale[];
    expenses?: ShopExpense[];
    warrantyClaims?: WarrantyClaim[];
    barcodeItems?: ShopBarcodeItem[];
    combinedBills?: CombinedBill[];
  }>
> {
  const results: Array<{
    shopProfile?: ShopProfile | null;
    inventory?: InventoryItem[];
    sales?: BatterySale[];
    chargingTickets?: ChargingTicket[];
    returns?: BatteryReturn[];
    tehzabSales?: TehzabSale[];
    terminalSales?: TerminalSale[];
    expenses?: ShopExpense[];
    warrantyClaims?: WarrantyClaim[];
    barcodeItems?: ShopBarcodeItem[];
    combinedBills?: CombinedBill[];
  }> = [];

  const toSnapshot = (backup: ShopBackupFile) => ({
    shopProfile: backup.shopProfile || null,
    inventory: backup.collections?.inventory || [],
    sales: backup.collections?.sales || [],
    chargingTickets: backup.collections?.charging || [],
    returns: backup.collections?.returns || [],
    tehzabSales: backup.collections?.tehzabSales || [],
    terminalSales: backup.collections?.terminalSales || [],
    expenses: backup.collections?.expenses || [],
    warrantyClaims: backup.collections?.warrantyClaims || [],
    barcodeItems: backup.collections?.barcodeItems || [],
    combinedBills: backup.collections?.combinedBills || [],
  });

  try {
    const summaries = await listVaultBackups(uid);
    for (const s of summaries) {
      const loaded = await getVaultBackupFile(uid, s.id);
      if (loaded?.backup && (!loaded.backup.ownerUid || loaded.backup.ownerUid === uid)) {
        results.push(toSnapshot(loaded.backup));
      }
    }
  } catch {
    // Ignore vault read failures silently
  }

  try {
    for (const fb of readFallbackVault(uid)) {
      if (fb.ownerUid !== uid) continue;
      const parsed = JSON.parse(fb.backupJson) as ShopBackupFile;
      if (parsed?.collections) {
        results.push(toSnapshot(parsed));
      }
    }
  } catch {
    // Ignore fallback vault errors silently
  }

  return results;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
