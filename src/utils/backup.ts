import type {
  ShopActivityLog,
  BatteryReturn,
  BatterySale,
  ChargingTicket,
  CombinedBill,
  InventoryItem,
  KhataEntry,
  ShopBarcodeItem,
  ShopExpense,
  ShopProfile,
  TehzabSale,
  TerminalSale,
  WarrantyClaim,
} from '../types/pos';

export const BACKUP_SCHEMA_VERSION = 4;

export interface ShopBackupCollections {
  inventory: InventoryItem[];
  sales: BatterySale[];
  charging: ChargingTicket[];
  returns: BatteryReturn[];
  tehzabSales: TehzabSale[];
  terminalSales?: TerminalSale[];
  expenses?: ShopExpense[];
  barcodeItems?: ShopBarcodeItem[];
  combinedBills?: CombinedBill[];
  warrantyClaims?: WarrantyClaim[];
  khataEntries?: KhataEntry[];
  activityLogs?: ShopActivityLog[];
}

export interface ShopBackupFile {
  backupSchemaVersion: number;
  appName: 'Al Makka Battery POS';
  exportedAt: string;
  ownerUid: string;
  shopName: string;
  checksumSha256: string;
  recordCounts: {
    inventory: number;
    sales: number;
    charging: number;
    returns: number;
    tehzabSales: number;
    terminalSales?: number;
    expenses?: number;
    barcodeItems?: number;
    combinedBills?: number;
    warrantyClaims?: number;
    khataEntries?: number;
    activityLogs?: number;
    total: number;
  };
  shopProfile: ShopProfile;
  collections: ShopBackupCollections;
}

export interface VerifiedBackupResult {
  valid: boolean;
  checksumVerified: boolean;
  warning?: string;
  error?: string;
  backup?: ShopBackupFile;
}

export interface RestoreScopeSelection {
  inventory: boolean;
  sales: boolean;
  charging: boolean;
  tehzabSales: boolean;
  terminalSales: boolean;
  combinedBills: boolean;
  returns: boolean;
  expenses: boolean;
  warrantyClaims: boolean;
  khataEntries?: boolean;
  barcodeItems: boolean;
  shopProfile: boolean;
}

export const ALL_RESTORE_SCOPE: RestoreScopeSelection = {
  inventory: true,
  sales: true,
  charging: true,
  tehzabSales: true,
  terminalSales: true,
  combinedBills: true,
  returns: true,
  expenses: true,
  warrantyClaims: true,
  khataEntries: true,
  barcodeItems: true,
  shopProfile: true,
};

export const INVENTORY_ONLY_RESTORE_SCOPE: RestoreScopeSelection = {
  inventory: true,
  sales: false,
  charging: false,
  tehzabSales: false,
  terminalSales: false,
  combinedBills: false,
  returns: false,
  expenses: false,
  warrantyClaims: false,
  khataEntries: false,
  barcodeItems: false,
  shopProfile: false,
};

export const HISTORY_ONLY_RESTORE_SCOPE: RestoreScopeSelection = {
  inventory: false,
  sales: true,
  charging: true,
  tehzabSales: true,
  terminalSales: true,
  combinedBills: true,
  returns: true,
  expenses: true,
  warrantyClaims: true,
  khataEntries: true,
  barcodeItems: false,
  shopProfile: false,
};

const ROLLING_SNAPSHOT_PREFIX = 'al_makka_recovery_snap_v1_';

async function computeSha256Hex(text: string): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const data = new TextEncoder().encode(text);
      const hashBuffer = await crypto.subtle.digest('SHA-256', data);
      const bytes = Array.from(new Uint8Array(hashBuffer));
      return bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    // Fallback below if WebCrypto unavailable
  }
  // Deterministic FNV-1a fallback
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `fnv1a_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function serializePlain<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj)) as T;
}

export async function createVerifiedShopBackup(params: {
  uid: string;
  shopProfile: ShopProfile;
  inventory: InventoryItem[];
  sales: BatterySale[];
  chargingTickets: ChargingTicket[];
  returns: BatteryReturn[];
  tehzabSales: TehzabSale[];
  terminalSales?: TerminalSale[];
  expenses?: ShopExpense[];
  barcodeItems?: ShopBarcodeItem[];
  combinedBills?: CombinedBill[];
  warrantyClaims?: WarrantyClaim[];
  khataEntries?: KhataEntry[];
  activityLogs?: ShopActivityLog[];
}): Promise<ShopBackupFile> {
  const collections: ShopBackupCollections = serializePlain({
    inventory: params.inventory,
    sales: params.sales,
    charging: params.chargingTickets,
    returns: params.returns,
    tehzabSales: params.tehzabSales,
    terminalSales: params.terminalSales || [],
    expenses: params.expenses || [],
    barcodeItems: params.barcodeItems || [],
    combinedBills: params.combinedBills || [],
    warrantyClaims: params.warrantyClaims || [],
    khataEntries: params.khataEntries || [],
    activityLogs: params.activityLogs || [],
  });

  const cleanProfile = serializePlain(params.shopProfile);
  const checksumPayload = JSON.stringify({
    shopProfile: cleanProfile,
    collections,
  });
  const checksumSha256 = await computeSha256Hex(checksumPayload);

  const terminalCount = collections.terminalSales?.length || 0;
  const expensesCount = collections.expenses?.length || 0;
  const barcodeCount = collections.barcodeItems?.length || 0;
  const combinedCount = collections.combinedBills?.length || 0;
  const warrantyCount = collections.warrantyClaims?.length || 0;
  const khataCount = collections.khataEntries?.length || 0;
  const activityCount = collections.activityLogs?.length || 0;
  const total =
    collections.inventory.length +
    collections.sales.length +
    collections.charging.length +
    collections.returns.length +
    collections.tehzabSales.length +
    terminalCount +
    expensesCount +
    barcodeCount +
    combinedCount +
    warrantyCount +
    khataCount +
    activityCount;

  return {
    backupSchemaVersion: BACKUP_SCHEMA_VERSION,
    appName: 'Al Makka Battery POS',
    exportedAt: new Date().toISOString(),
    ownerUid: params.uid,
    shopName: params.shopProfile.shopName || 'Al Makka Battery',
    checksumSha256,
    recordCounts: {
      inventory: collections.inventory.length,
      sales: collections.sales.length,
      charging: collections.charging.length,
      returns: collections.returns.length,
      tehzabSales: collections.tehzabSales.length,
      terminalSales: terminalCount,
      expenses: expensesCount,
      barcodeItems: barcodeCount,
      combinedBills: combinedCount,
      warrantyClaims: warrantyCount,
      khataEntries: khataCount,
      activityLogs: activityCount,
      total,
    },
    shopProfile: cleanProfile,
    collections,
  };
}

export function triggerFileDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadShopBackupJson(params: {
  uid: string;
  shopProfile: ShopProfile;
  inventory: InventoryItem[];
  sales: BatterySale[];
  chargingTickets: ChargingTicket[];
  returns: BatteryReturn[];
  tehzabSales: TehzabSale[];
  terminalSales?: TerminalSale[];
  expenses?: ShopExpense[];
  barcodeItems?: ShopBarcodeItem[];
  combinedBills?: CombinedBill[];
  warrantyClaims?: WarrantyClaim[];
  khataEntries?: KhataEntry[];
  activityLogs?: ShopActivityLog[];
}): Promise<ShopBackupFile> {
  const backup = await createVerifiedShopBackup(params);
  const safeShop = (backup.shopName || 'al-makka-battery')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const dateTag = new Date().toISOString().slice(0, 10);
  triggerFileDownload(
    JSON.stringify(backup, null, 2),
    `${safeShop}-backup-${dateTag}.json`,
    'application/json;charset=utf-8'
  );
  return backup;
}

export async function downloadCategoryBackupJson(params: {
  uid: string;
  shopProfile: ShopProfile;
  category:
    | 'inventory'
    | 'sales'
    | 'charging'
    | 'returns'
    | 'tehzabSales'
    | 'terminalSales'
    | 'expenses'
    | 'barcodeItems'
    | 'combinedBills'
    | 'warrantyClaims'
    | 'khataEntries';
  inventory?: InventoryItem[];
  sales?: BatterySale[];
  chargingTickets?: ChargingTicket[];
  returns?: BatteryReturn[];
  tehzabSales?: TehzabSale[];
  terminalSales?: TerminalSale[];
  expenses?: ShopExpense[];
  barcodeItems?: ShopBarcodeItem[];
  combinedBills?: CombinedBill[];
  warrantyClaims?: WarrantyClaim[];
  khataEntries?: KhataEntry[];
}): Promise<ShopBackupFile> {
  const backup = await createVerifiedShopBackup({
    uid: params.uid,
    shopProfile: params.shopProfile,
    inventory: params.category === 'inventory' ? params.inventory || [] : [],
    sales: params.category === 'sales' ? params.sales || [] : [],
    chargingTickets: params.category === 'charging' ? params.chargingTickets || [] : [],
    returns: params.category === 'returns' ? params.returns || [] : [],
    tehzabSales: params.category === 'tehzabSales' ? params.tehzabSales || [] : [],
    terminalSales: params.category === 'terminalSales' ? params.terminalSales || [] : [],
    expenses: params.category === 'expenses' ? params.expenses || [] : [],
    barcodeItems: params.category === 'barcodeItems' ? params.barcodeItems || [] : [],
    combinedBills: params.category === 'combinedBills' ? params.combinedBills || [] : [],
    warrantyClaims: params.category === 'warrantyClaims' ? params.warrantyClaims || [] : [],
    khataEntries: params.category === 'khataEntries' ? params.khataEntries || [] : [],
  });
  const safeShop = (backup.shopName || 'al-makka-battery')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const labelMap: Record<typeof params.category, string> = {
    inventory: 'inventory',
    sales: 'battery-sales',
    charging: 'charging',
    returns: 'returns',
    tehzabSales: 'tehzab-sales',
    terminalSales: 'terminal-sales',
    expenses: 'daily-kharcha',
    barcodeItems: 'shop-barcodes',
    combinedBills: 'combined-bills',
    warrantyClaims: 'warranty-claims',
    khataEntries: 'khata-ledger',
  };
  const dateTag = new Date().toISOString().slice(0, 10);
  triggerFileDownload(
    JSON.stringify(backup, null, 2),
    `${safeShop}-${labelMap[params.category]}-${dateTag}.json`,
    'application/json;charset=utf-8'
  );
  return backup;
}

export async function downloadHistoryBackupJson(params: {
  uid: string;
  shopProfile: ShopProfile;
  sales: BatterySale[];
  chargingTickets: ChargingTicket[];
  returns: BatteryReturn[];
  tehzabSales: TehzabSale[];
  terminalSales: TerminalSale[];
  expenses: ShopExpense[];
  combinedBills: CombinedBill[];
  warrantyClaims: WarrantyClaim[];
  khataEntries?: KhataEntry[];
}): Promise<ShopBackupFile> {
  const backup = await createVerifiedShopBackup({
    uid: params.uid,
    shopProfile: params.shopProfile,
    inventory: [],
    sales: params.sales,
    chargingTickets: params.chargingTickets,
    returns: params.returns,
    tehzabSales: params.tehzabSales,
    terminalSales: params.terminalSales,
    expenses: params.expenses,
    barcodeItems: [],
    combinedBills: params.combinedBills,
    warrantyClaims: params.warrantyClaims,
    khataEntries: params.khataEntries || [],
  });
  const safeShop = (backup.shopName || 'al-makkah-battery-solar')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const dateTag = new Date().toISOString().slice(0, 10);
  triggerFileDownload(
    JSON.stringify(backup, null, 2),
    `${safeShop}-all-history-${dateTag}.json`,
    'application/json;charset=utf-8'
  );
  return backup;
}

export async function parseAndVerifyBackupFile(
  rawJson: string,
  currentUid: string
): Promise<VerifiedBackupResult> {
  try {
    const cleaned = rawJson.replace(/^\uFEFF/, '').trim();
    if (!cleaned.startsWith('{')) {
      return {
        valid: false,
        checksumVerified: false,
        error:
          'This is not a JSON backup file (it looks like Excel/CSV or text). Please download your data as a .json file and restore that .json file.',
      };
    }
    const parsed = JSON.parse(cleaned) as Partial<ShopBackupFile>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      !parsed.collections ||
      typeof parsed.collections !== 'object' ||
      !Array.isArray(parsed.collections.inventory) ||
      !Array.isArray(parsed.collections.sales) ||
      !Array.isArray(parsed.collections.charging) ||
      !Array.isArray(parsed.collections.returns) ||
      !Array.isArray(parsed.collections.tehzabSales)
    ) {
      return {
        valid: false,
        checksumVerified: false,
        error: 'Invalid backup file structure. Please choose an official Al Makka Battery backup JSON file.',
      };
    }

    const checksumPayload = JSON.stringify({
      shopProfile: parsed.shopProfile,
      collections: parsed.collections,
    });
    const computed = await computeSha256Hex(checksumPayload);
    const checksumVerified =
      typeof parsed.checksumSha256 === 'string' && parsed.checksumSha256 === computed;

    if (!checksumVerified) {
      return {
        valid: false,
        checksumVerified: false,
        error:
          'Backup checksum verification failed. This file may have been edited or corrupted.',
      };
    }

    const warning =
      parsed.ownerUid && parsed.ownerUid !== currentUid
        ? 'This backup was exported from a different account UID. Restoring will safely import missing records into your currently signed-in shop only.'
        : undefined;

    return {
      valid: true,
      checksumVerified: true,
      warning,
      backup: parsed as ShopBackupFile,
    };
  } catch {
    return {
      valid: false,
      checksumVerified: false,
      error: 'Could not read backup file. Ensure it is a valid .json file.',
    };
  }
}

function escapeCsvCell(val: unknown): string {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function exportRowsToCsv(
  headers: string[],
  rows: (string | number | boolean | null | undefined)[][],
  filename: string
): void {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((r) => r.map(escapeCsvCell).join(',')),
  ];
  // UTF-8 BOM ensures Excel opens names/symbols cleanly
  triggerFileDownload('\uFEFF' + lines.join('\r\n'), filename, 'text/csv;charset=utf-8');
}

function countSnapshotCollectionItems(snap: unknown): number {
  if (!snap || typeof snap !== 'object') return 0;
  const s = snap as Record<string, unknown>;
  const keys = [
    'inventory',
    'sales',
    'chargingTickets',
    'charging',
    'returns',
    'tehzabSales',
    'terminalSales',
    'expenses',
    'warrantyClaims',
    'khataEntries',
    'barcodeItems',
    'combinedBills',
  ];
  return keys.reduce(
    (sum, k) => sum + (Array.isArray(s[k]) ? (s[k] as unknown[]).length : 0),
    0
  );
}

export function saveRollingRecoverySnapshot(uid: string, snapshot: object): void {
  try {
    const safeUid = uid.replace(/[^a-zA-Z0-9_-]/g, '');
    const key = `${ROLLING_SNAPSHOT_PREFIX}${safeUid}`;
    const newCount = countSnapshotCollectionItems(snapshot);
    if (newCount === 0) {
      const existingRaw = localStorage.getItem(key);
      if (existingRaw) {
        const existingParsed = JSON.parse(existingRaw) as { data?: unknown };
        if (countSnapshotCollectionItems(existingParsed?.data) > 0) {
          // Never overwrite a populated local recovery snapshot with an empty state
          return;
        }
      }
    }
    const payload = {
      savedAt: new Date().toISOString(),
      uid,
      data: snapshot,
    };
    localStorage.setItem(key, JSON.stringify(payload));
  } catch {
    // Ignore quota limits silently
  }
}

export function getRollingRecoverySnapshotData<T = unknown>(uid: string): T | null {
  try {
    const safeUid = uid.replace(/[^a-zA-Z0-9_-]/g, '');
    const raw = localStorage.getItem(`${ROLLING_SNAPSHOT_PREFIX}${safeUid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { uid?: string; data?: T };
    if (!parsed || (parsed.uid && parsed.uid !== uid) || !parsed.data) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

export function getRollingRecoverySnapshotMeta(uid: string): { savedAt: string } | null {
  try {
    const safeUid = uid.replace(/[^a-zA-Z0-9_-]/g, '');
    const raw = localStorage.getItem(`${ROLLING_SNAPSHOT_PREFIX}${safeUid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: string };
    return parsed?.savedAt ? { savedAt: parsed.savedAt } : null;
  } catch {
    return null;
  }
}

export function downloadLatestEmergencySnapshot(): boolean {
  try {
    const keys = Object.keys(localStorage).filter((k) => k.startsWith(ROLLING_SNAPSHOT_PREFIX));
    if (keys.length === 0) return false;
    let latestRaw: string | null = null;
    let latestTs = 0;
    for (const key of keys) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw) as { savedAt?: string };
        const ts = parsed.savedAt ? Date.parse(parsed.savedAt) : 0;
        if (ts >= latestTs) {
          latestTs = ts;
          latestRaw = raw;
        }
      } catch {
        // Ignore malformed snapshot
      }
    }
    if (!latestRaw) return false;
    triggerFileDownload(
      latestRaw,
      `al-makka-emergency-snapshot-${new Date().toISOString().slice(0, 10)}.json`,
      'application/json;charset=utf-8'
    );
    return true;
  } catch {
    return false;
  }
}
