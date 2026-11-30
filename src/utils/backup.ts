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

const FORBIDDEN_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizePlainValue<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizePlainValue(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (!FORBIDDEN_JSON_KEYS.has(k)) {
        out[k] = sanitizePlainValue(v);
      }
    }
    return out as T;
  }
  return value;
}

function serializePlain<T>(obj: T): T {
  return sanitizePlainValue(JSON.parse(JSON.stringify(obj)) as T);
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
    | 'warrantyClaims';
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

interface RollingSnapshotEnvelope {
  savedAt?: string;
  uid?: string;
  data?: {
    uid?: string;
    shopProfile?: ShopProfile;
    inventory?: InventoryItem[];
    sales?: BatterySale[];
    chargingTickets?: ChargingTicket[];
    charging?: ChargingTicket[];
    returns?: BatteryReturn[];
    tehzabSales?: TehzabSale[];
    terminalSales?: TerminalSale[];
    expenses?: ShopExpense[];
    barcodeItems?: ShopBarcodeItem[];
    combinedBills?: CombinedBill[];
    warrantyClaims?: WarrantyClaim[];
  };
}

function normalizeBackupCollections(
  rawCols: Partial<ShopBackupCollections>
): ShopBackupCollections {
  return {
    inventory: Array.isArray(rawCols.inventory) ? rawCols.inventory : [],
    sales: Array.isArray(rawCols.sales) ? rawCols.sales : [],
    charging: Array.isArray(rawCols.charging) ? rawCols.charging : [],
    returns: Array.isArray(rawCols.returns) ? rawCols.returns : [],
    tehzabSales: Array.isArray(rawCols.tehzabSales) ? rawCols.tehzabSales : [],
    terminalSales: Array.isArray(rawCols.terminalSales) ? rawCols.terminalSales : [],
    expenses: Array.isArray(rawCols.expenses) ? rawCols.expenses : [],
    barcodeItems: Array.isArray(rawCols.barcodeItems) ? rawCols.barcodeItems : [],
    combinedBills: Array.isArray(rawCols.combinedBills) ? rawCols.combinedBills : [],
    warrantyClaims: Array.isArray(rawCols.warrantyClaims) ? rawCols.warrantyClaims : [],
    activityLogs: Array.isArray(rawCols.activityLogs) ? rawCols.activityLogs : [],
  };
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

    const rawParsed = sanitizePlainValue(JSON.parse(cleaned) as Record<string, unknown>);

    // Support Rolling Emergency Recovery Snapshots seamlessly
    const maybeRolling = rawParsed as RollingSnapshotEnvelope;
    if (
      maybeRolling &&
      typeof maybeRolling === 'object' &&
      !('collections' in rawParsed) &&
      maybeRolling.data &&
      typeof maybeRolling.data === 'object' &&
      maybeRolling.data.shopProfile
    ) {
      const snapUid = maybeRolling.data.uid || maybeRolling.uid || currentUid;
      const converted = await createVerifiedShopBackup({
        uid: snapUid,
        shopProfile: maybeRolling.data.shopProfile,
        inventory: Array.isArray(maybeRolling.data.inventory) ? maybeRolling.data.inventory : [],
        sales: Array.isArray(maybeRolling.data.sales) ? maybeRolling.data.sales : [],
        chargingTickets: Array.isArray(maybeRolling.data.chargingTickets)
          ? maybeRolling.data.chargingTickets
          : Array.isArray(maybeRolling.data.charging)
          ? maybeRolling.data.charging
          : [],
        returns: Array.isArray(maybeRolling.data.returns) ? maybeRolling.data.returns : [],
        tehzabSales: Array.isArray(maybeRolling.data.tehzabSales) ? maybeRolling.data.tehzabSales : [],
        terminalSales: Array.isArray(maybeRolling.data.terminalSales) ? maybeRolling.data.terminalSales : [],
        expenses: Array.isArray(maybeRolling.data.expenses) ? maybeRolling.data.expenses : [],
        barcodeItems: Array.isArray(maybeRolling.data.barcodeItems) ? maybeRolling.data.barcodeItems : [],
        combinedBills: Array.isArray(maybeRolling.data.combinedBills) ? maybeRolling.data.combinedBills : [],
        warrantyClaims: Array.isArray(maybeRolling.data.warrantyClaims) ? maybeRolling.data.warrantyClaims : [],
      });

      const warning =
        snapUid !== currentUid
          ? 'Emergency recovery snapshot is from a different UID. Restoring will import all missing records safely into your active shop account.'
          : 'Emergency local recovery snapshot verified. Restoring will save all records permanently to Firebase.';

      return {
        valid: true,
        checksumVerified: true,
        warning,
        backup: converted,
      };
    }

    const parsed = rawParsed as Partial<ShopBackupFile>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      !parsed.collections ||
      typeof parsed.collections !== 'object' ||
      (!Array.isArray(parsed.collections.inventory) &&
        !Array.isArray(parsed.collections.sales) &&
        !Array.isArray(parsed.collections.charging) &&
        !Array.isArray(parsed.collections.returns) &&
        !Array.isArray(parsed.collections.tehzabSales) &&
        !Array.isArray(parsed.collections.combinedBills) &&
        !Array.isArray(parsed.collections.expenses) &&
        !Array.isArray(parsed.collections.barcodeItems))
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

    const normalizedCollections = normalizeBackupCollections(parsed.collections);
    const totalRecords =
      normalizedCollections.inventory.length +
      normalizedCollections.sales.length +
      normalizedCollections.charging.length +
      normalizedCollections.returns.length +
      normalizedCollections.tehzabSales.length +
      (normalizedCollections.terminalSales?.length || 0) +
      (normalizedCollections.expenses?.length || 0) +
      (normalizedCollections.barcodeItems?.length || 0) +
      (normalizedCollections.combinedBills?.length || 0) +
      (normalizedCollections.warrantyClaims?.length || 0);

    const normalizedBackup: ShopBackupFile = {
      backupSchemaVersion: parsed.backupSchemaVersion || BACKUP_SCHEMA_VERSION,
      appName: parsed.appName || 'Al Makka Battery POS',
      exportedAt: parsed.exportedAt || new Date().toISOString(),
      ownerUid: parsed.ownerUid || currentUid,
      shopName: parsed.shopName || parsed.shopProfile?.shopName || 'Al Makka Battery',
      checksumSha256: parsed.checksumSha256!,
      recordCounts: {
        inventory: normalizedCollections.inventory.length,
        sales: normalizedCollections.sales.length,
        charging: normalizedCollections.charging.length,
        returns: normalizedCollections.returns.length,
        tehzabSales: normalizedCollections.tehzabSales.length,
        terminalSales: normalizedCollections.terminalSales?.length || 0,
        expenses: normalizedCollections.expenses?.length || 0,
        barcodeItems: normalizedCollections.barcodeItems?.length || 0,
        combinedBills: normalizedCollections.combinedBills?.length || 0,
        warrantyClaims: normalizedCollections.warrantyClaims?.length || 0,
        activityLogs: normalizedCollections.activityLogs?.length || 0,
        total: totalRecords,
      },
      shopProfile: parsed.shopProfile as ShopProfile,
      collections: normalizedCollections,
    };

    const warning =
      parsed.ownerUid && parsed.ownerUid !== currentUid
        ? 'This backup was exported from a different account UID. Restoring will safely import missing records into your currently signed-in shop only.'
        : undefined;

    return {
      valid: true,
      checksumVerified: true,
      warning,
      backup: normalizedBackup,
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

export function saveRollingRecoverySnapshot(uid: string, snapshot: object): void {
  try {
    const safeUid = uid.replace(/[^a-zA-Z0-9_-]/g, '');
    const payload = {
      savedAt: new Date().toISOString(),
      uid,
      data: snapshot,
    };
    localStorage.setItem(`${ROLLING_SNAPSHOT_PREFIX}${safeUid}`, JSON.stringify(payload));
  } catch {
    // Ignore quota limits silently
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
    const filename = `al-makka-emergency-snapshot-${new Date().toISOString().slice(0, 10)}.json`;
    try {
      const parsed = sanitizePlainValue(JSON.parse(latestRaw) as RollingSnapshotEnvelope);
      if (parsed?.data?.shopProfile) {
        const uid = parsed.data.uid || parsed.uid || parsed.data.shopProfile.ownerId || '';
        void createVerifiedShopBackup({
          uid,
          shopProfile: parsed.data.shopProfile,
          inventory: parsed.data.inventory || [],
          sales: parsed.data.sales || [],
          chargingTickets: parsed.data.chargingTickets || parsed.data.charging || [],
          returns: parsed.data.returns || [],
          tehzabSales: parsed.data.tehzabSales || [],
          terminalSales: parsed.data.terminalSales || [],
          expenses: parsed.data.expenses || [],
          barcodeItems: parsed.data.barcodeItems || [],
          combinedBills: parsed.data.combinedBills || [],
          warrantyClaims: parsed.data.warrantyClaims || [],
        })
          .then((signed) => {
            triggerFileDownload(
              JSON.stringify(signed, null, 2),
              filename,
              'application/json;charset=utf-8'
            );
          })
          .catch(() => {
            triggerFileDownload(latestRaw!, filename, 'application/json;charset=utf-8');
          });
        return true;
      }
    } catch {
      // Fallback below
    }
    triggerFileDownload(latestRaw, filename, 'application/json;charset=utf-8');
    return true;
  } catch {
    return false;
  }
}
