import type { ShopProfile } from '../types/pos';
import type { ShopBackupFile } from './backup';
import { fetchFreshFirestoreShopBackup } from './autoBackup';
import { buildOfflineReadableHtmlReport } from './offlineReport';
import { logIncident } from './diagnostics';

export type LocalFolderIntervalMinutes = 15 | 30 | 60 | 360 | 1440;

export const LOCAL_FOLDER_INTERVAL_OPTIONS: Array<{
  value: LocalFolderIntervalMinutes;
  label: string;
}> = [
  { value: 15, label: 'Every 15 Minutes' },
  { value: 30, label: 'Every 30 Minutes' },
  { value: 60, label: 'Every 1 Hour' },
  { value: 360, label: 'Every 6 Hours' },
  { value: 1440, label: 'Daily (Every 24 Hours)' },
];

export interface LocalFolderBackupConfig {
  enabled: boolean;
  folderName: string | null;
  intervalMinutes: LocalFolderIntervalMinutes;
  syncOnDataChange: boolean;
  createPeriodicSnapshots: boolean;
  includeHtmlReport: boolean;
  lastSyncAt: string | null;
  lastPeriodicSyncAt: string | null;
  lastSyncedRecordCount: number;
  totalSyncs: number;
  lastSyncError: string | null;
}

export interface LocalFolderFileSummary {
  name: string;
  size: number;
  modifiedTime: string;
  kind: 'json' | 'html';
}

export const LIVE_JSON_FILENAME = 'Al-Makka-Battery-Live-Backup.json';
export const LIVE_HTML_FILENAME = 'Al-Makka-Battery-Readable-Report.html';

export const DEFAULT_LOCAL_FOLDER_CONFIG: LocalFolderBackupConfig = {
  enabled: false,
  folderName: null,
  intervalMinutes: 60,
  syncOnDataChange: true,
  createPeriodicSnapshots: true,
  includeHtmlReport: true,
  lastSyncAt: null,
  lastPeriodicSyncAt: null,
  lastSyncedRecordCount: 0,
  totalSyncs: 0,
  lastSyncError: null,
};

const FOLDER_CFG_PREFIX = 'al_makka_free_folder_cfg_v1_';
const HANDLE_DB_NAME = 'al_makka_free_folder_handles_v1';
const HANDLE_STORE_NAME = 'handles';

// Minimal TypeScript typings for the File System Access API
interface WritableFileStreamLike {
  write: (data: string | Blob | BufferSource) => Promise<void>;
  close: () => Promise<void>;
}

interface FileHandleLike {
  kind: 'file';
  name: string;
  getFile: () => Promise<File>;
  createWritable: () => Promise<WritableFileStreamLike>;
}

export interface DirectoryHandleLike {
  kind: 'directory';
  name: string;
  queryPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<FileHandleLike>;
  removeEntry: (name: string) => Promise<void>;
  values?: () => AsyncIterable<FileHandleLike | { kind: 'directory'; name: string }>;
}

interface WindowWithDirectoryPicker extends Window {
  showDirectoryPicker?: (options?: {
    id?: string;
    mode?: 'read' | 'readwrite';
    startIn?: 'desktop' | 'documents' | 'downloads';
  }) => Promise<DirectoryHandleLike>;
}

export function isLocalFolderBackupSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return typeof (window as WindowWithDirectoryPicker).showDirectoryPicker === 'function';
}

function safeUidKey(uid: string): string {
  return uid.replace(/[^a-zA-Z0-9_-]/g, '');
}

function normalizeIntervalMinutes(val: unknown): LocalFolderIntervalMinutes {
  if (val === 15 || val === 30 || val === 60 || val === 360 || val === 1440) {
    return val;
  }
  return 60;
}

export function getLocalFolderBackupConfig(uid: string): LocalFolderBackupConfig {
  try {
    const raw = localStorage.getItem(`${FOLDER_CFG_PREFIX}${safeUidKey(uid)}`);
    if (!raw) return { ...DEFAULT_LOCAL_FOLDER_CONFIG };
    const parsed = JSON.parse(raw) as Partial<LocalFolderBackupConfig>;
    return {
      enabled: Boolean(parsed.enabled),
      folderName: typeof parsed.folderName === 'string' ? parsed.folderName : null,
      intervalMinutes: normalizeIntervalMinutes(parsed.intervalMinutes),
      syncOnDataChange:
        typeof parsed.syncOnDataChange === 'boolean' ? parsed.syncOnDataChange : true,
      createPeriodicSnapshots:
        typeof parsed.createPeriodicSnapshots === 'boolean'
          ? parsed.createPeriodicSnapshots
          : true,
      includeHtmlReport:
        typeof parsed.includeHtmlReport === 'boolean' ? parsed.includeHtmlReport : true,
      lastSyncAt: typeof parsed.lastSyncAt === 'string' ? parsed.lastSyncAt : null,
      lastPeriodicSyncAt:
        typeof parsed.lastPeriodicSyncAt === 'string' ? parsed.lastPeriodicSyncAt : null,
      lastSyncedRecordCount:
        typeof parsed.lastSyncedRecordCount === 'number' ? parsed.lastSyncedRecordCount : 0,
      totalSyncs: typeof parsed.totalSyncs === 'number' ? parsed.totalSyncs : 0,
      lastSyncError: typeof parsed.lastSyncError === 'string' ? parsed.lastSyncError : null,
    };
  } catch {
    return { ...DEFAULT_LOCAL_FOLDER_CONFIG };
  }
}

export function saveLocalFolderBackupConfig(uid: string, cfg: LocalFolderBackupConfig): void {
  try {
    localStorage.setItem(`${FOLDER_CFG_PREFIX}${safeUidKey(uid)}`, JSON.stringify(cfg));
  } catch {
    // Ignore storage quota errors
  }
}

export function getNextLocalFolderSyncDate(cfg: LocalFolderBackupConfig): Date | null {
  if (!cfg.enabled) return null;
  const intervalMs = cfg.intervalMinutes * 60 * 1000;
  const anchorIso = cfg.lastPeriodicSyncAt || cfg.lastSyncAt;
  if (!anchorIso) return new Date(Date.now() + intervalMs);
  const anchorMs = new Date(anchorIso).getTime();
  if (!Number.isFinite(anchorMs)) return new Date(Date.now() + intervalMs);
  return new Date(anchorMs + intervalMs);
}

export function isLocalFolderPeriodicSyncDue(
  cfg: LocalFolderBackupConfig,
  nowMs = Date.now()
): boolean {
  if (!cfg.enabled) return false;
  const anchorIso = cfg.lastPeriodicSyncAt || cfg.lastSyncAt;
  if (!anchorIso) return true;
  const anchorMs = new Date(anchorIso).getTime();
  if (!Number.isFinite(anchorMs)) return true;
  return nowMs - anchorMs >= cfg.intervalMinutes * 60 * 1000;
}

// =========================================================================
// IndexedDB Persistence for Directory Handle (100% Free, Local Browser Only)
// =========================================================================
function openHandleDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(HANDLE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(HANDLE_STORE_NAME)) {
        db.createObjectStore(HANDLE_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Could not open local folder database.'));
  });
}

export async function saveSavedDirectoryHandle(
  uid: string,
  handle: DirectoryHandleLike
): Promise<void> {
  try {
    const db = await openHandleDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(HANDLE_STORE_NAME, 'readwrite');
      tx.objectStore(HANDLE_STORE_NAME).put(handle, safeUidKey(uid));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Non-fatal if IndexedDB cannot persist handles
  }
}

export async function getSavedDirectoryHandle(uid: string): Promise<DirectoryHandleLike | null> {
  try {
    const db = await openHandleDb();
    const handle = await new Promise<DirectoryHandleLike | null>((resolve) => {
      const tx = db.transaction(HANDLE_STORE_NAME, 'readonly');
      const req = tx.objectStore(HANDLE_STORE_NAME).get(safeUidKey(uid));
      req.onsuccess = () => resolve((req.result as DirectoryHandleLike) || null);
      req.onerror = () => resolve(null);
    });
    db.close();
    return handle;
  } catch {
    return null;
  }
}

export async function clearSavedDirectoryHandle(uid: string): Promise<void> {
  try {
    const db = await openHandleDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(HANDLE_STORE_NAME, 'readwrite');
      tx.objectStore(HANDLE_STORE_NAME).delete(safeUidKey(uid));
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    // Ignore
  }
}

export async function queryDirectoryWritePermission(
  handle: DirectoryHandleLike
): Promise<'granted' | 'denied' | 'prompt'> {
  if (typeof handle.queryPermission === 'function') {
    return handle.queryPermission({ mode: 'readwrite' });
  }
  return 'granted';
}

export async function requestDirectoryWritePermission(
  handle: DirectoryHandleLike
): Promise<boolean> {
  if (typeof handle.requestPermission === 'function') {
    const state = await handle.requestPermission({ mode: 'readwrite' });
    return state === 'granted';
  }
  return true;
}

export async function pickLocalBackupDirectory(): Promise<DirectoryHandleLike> {
  const picker = (window as WindowWithDirectoryPicker).showDirectoryPicker;
  if (typeof picker !== 'function') {
    throw new Error(
      'Direct folder sync requires Chrome, Edge, or Brave on desktop. Use the free Backup Vault or Offline Report (.html) below instead.'
    );
  }
  try {
    return await picker({
      id: 'al-makka-battery-backups',
      mode: 'readwrite',
      startIn: 'documents',
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'SecurityError') {
      throw new Error(
        'Open the app in a standalone browser tab to connect a PC/USB folder directly, or use the free Backup Vault & Auto-Download below.'
      );
    }
    throw err;
  }
}

// =========================================================================
// Free Local Folder Read / Write / List Helpers
// =========================================================================
async function writeTextFileToDirectory(
  dir: DirectoryHandleLike,
  fileName: string,
  content: string
): Promise<void> {
  const fileHandle = await dir.getFileHandle(fileName, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(content);
  await writable.close();
}

export async function listLocalFolderBackupFiles(
  dir: DirectoryHandleLike
): Promise<LocalFolderFileSummary[]> {
  if (typeof dir.values !== 'function') return [];
  const results: LocalFolderFileSummary[] = [];
  for await (const entry of dir.values()) {
    if (entry.kind !== 'file') continue;
    const lower = entry.name.toLowerCase();
    if (!lower.endsWith('.json') && !lower.endsWith('.html')) continue;
    if (!lower.startsWith('al-makka')) continue;
    try {
      const file = await entry.getFile();
      results.push({
        name: entry.name,
        size: file.size,
        modifiedTime: new Date(file.lastModified || Date.now()).toISOString(),
        kind: lower.endsWith('.json') ? 'json' : 'html',
      });
    } catch {
      // Skip unreadable file entries
    }
  }
  return results.sort((a, b) => b.modifiedTime.localeCompare(a.modifiedTime));
}

export async function readLocalFolderFileText(
  dir: DirectoryHandleLike,
  fileName: string
): Promise<string> {
  const handle = await dir.getFileHandle(fileName);
  const file = await handle.getFile();
  return file.text();
}

export async function deleteLocalFolderBackupFile(
  dir: DirectoryHandleLike,
  fileName: string
): Promise<void> {
  await dir.removeEntry(fileName);
}

export type LocalFolderSyncReason = 'manual' | 'periodic' | 'change';

export interface LocalFolderSyncResult {
  success: boolean;
  reason: LocalFolderSyncReason;
  backup?: ShopBackupFile;
  updatedConfig?: LocalFolderBackupConfig;
  files?: LocalFolderFileSummary[];
  needsPermission?: boolean;
  error?: string;
}

export async function syncBackupToLocalFolder(params: {
  uid: string;
  dir: DirectoryHandleLike;
  reason: LocalFolderSyncReason;
  fallbackProfile: ShopProfile | null;
  buildInMemoryBackup: (uid: string) => Promise<ShopBackupFile | null>;
  createSnapshot?: boolean;
}): Promise<LocalFolderSyncResult> {
  try {
    const perm = await queryDirectoryWritePermission(params.dir);
    if (perm !== 'granted') {
      return {
        success: false,
        reason: params.reason,
        needsPermission: true,
        error: 'Click "Reconnect Folder" once to resume automatic local folder backups.',
      };
    }

    let backup: ShopBackupFile | null = null;
    if (params.reason === 'change') {
      backup = await params.buildInMemoryBackup(params.uid);
    } else {
      try {
        backup = await fetchFreshFirestoreShopBackup(params.uid, params.fallbackProfile);
      } catch {
        backup = await params.buildInMemoryBackup(params.uid);
      }
    }

    if (!backup) {
      return {
        success: false,
        reason: params.reason,
        error: 'Shop data is still loading.',
      };
    }

    const existingCfg = getLocalFolderBackupConfig(params.uid);
    const jsonContent = JSON.stringify(backup, null, 2);

    // 1. Always write live SHA-256 verified JSON backup
    await writeTextFileToDirectory(params.dir, LIVE_JSON_FILENAME, jsonContent);

    // 2. Write standalone offline-readable HTML report (works offline in any browser without this app)
    if (existingCfg.includeHtmlReport) {
      const htmlContent = buildOfflineReadableHtmlReport(backup);
      await writeTextFileToDirectory(params.dir, LIVE_HTML_FILENAME, htmlContent);
    }

    // 3. Optionally write a timestamped point-in-time JSON snapshot
    const shouldCreateSnapshot =
      typeof params.createSnapshot === 'boolean'
        ? params.createSnapshot
        : params.reason === 'periodic' && existingCfg.createPeriodicSnapshots;

    if (shouldCreateSnapshot) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      await writeTextFileToDirectory(
        params.dir,
        `Al-Makka-Snapshot-${stamp}.json`,
        jsonContent
      );
    }

    const nowIso = new Date().toISOString();
    const updatedConfig: LocalFolderBackupConfig = {
      ...existingCfg,
      folderName: params.dir.name,
      lastSyncAt: nowIso,
      lastPeriodicSyncAt:
        params.reason === 'periodic' ? nowIso : existingCfg.lastPeriodicSyncAt,
      lastSyncedRecordCount: backup.recordCounts.total,
      totalSyncs: (existingCfg.totalSyncs || 0) + 1,
      lastSyncError: null,
    };
    saveLocalFolderBackupConfig(params.uid, updatedConfig);

    const files = await listLocalFolderBackupFiles(params.dir);

    logIncident(
      {
        severity: 'info',
        source: 'backup',
        operation: `local_folder_sync_${params.reason}`,
        path: `folder/${params.dir.name}`,
        message: `Local folder backup (${params.reason}) saved ${backup.recordCounts.total} records to "${params.dir.name}".`,
      },
      params.uid
    );

    return {
      success: true,
      reason: params.reason,
      backup,
      updatedConfig,
      files,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Local folder backup failed.';
    const currentCfg = getLocalFolderBackupConfig(params.uid);
    const errCfg: LocalFolderBackupConfig = { ...currentCfg, lastSyncError: message };
    saveLocalFolderBackupConfig(params.uid, errCfg);

    logIncident(
      {
        severity: 'error',
        source: 'backup',
        operation: `local_folder_sync_${params.reason}`,
        path: `folder/${params.dir.name}`,
        message,
      },
      params.uid
    );

    return {
      success: false,
      reason: params.reason,
      updatedConfig: errCfg,
      error: message,
    };
  }
}

// =========================================================================
// Automated Free Local Folder Periodic Worker
// =========================================================================
export interface LocalFolderSyncWorkerCallbacks {
  getDirectoryHandle: () => DirectoryHandleLike | null;
  getFallbackProfile: () => ShopProfile | null;
  buildInMemoryBackup: (uid: string) => Promise<ShopBackupFile | null>;
  onSyncStart?: (reason: LocalFolderSyncReason) => void;
  onSyncComplete?: (result: LocalFolderSyncResult) => void;
}

const WORKER_HEARTBEAT_MS = 60_000;

export class LocalFolderSyncWorker {
  private readonly uid: string;
  private readonly callbacks: LocalFolderSyncWorkerCallbacks;
  private intervalId: number | null = null;
  private initialCheckId: number | null = null;
  private inFlight = false;
  private running = false;
  private boundVisibilityHandler: (() => void) | null = null;

  constructor(uid: string, callbacks: LocalFolderSyncWorkerCallbacks) {
    this.uid = uid;
    this.callbacks = callbacks;
  }

  public start(): void {
    if (this.running) return;
    this.running = true;

    this.initialCheckId = window.setTimeout(() => {
      void this.tickIfDue();
    }, 8_000);

    this.intervalId = window.setInterval(() => {
      void this.tickIfDue();
    }, WORKER_HEARTBEAT_MS);

    this.boundVisibilityHandler = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void this.tickIfDue();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.boundVisibilityHandler);
    }
  }

  public stop(): void {
    this.running = false;
    if (this.initialCheckId !== null) {
      window.clearTimeout(this.initialCheckId);
      this.initialCheckId = null;
    }
    if (this.intervalId !== null) {
      window.clearInterval(this.intervalId);
      this.intervalId = null;
    }
    if (this.boundVisibilityHandler && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.boundVisibilityHandler);
      this.boundVisibilityHandler = null;
    }
  }

  public isBusy(): boolean {
    return this.inFlight;
  }

  public async tickIfDue(): Promise<LocalFolderSyncResult | null> {
    if (!this.running || this.inFlight) return null;
    const dir = this.callbacks.getDirectoryHandle();
    if (!dir) return null;
    const cfg = getLocalFolderBackupConfig(this.uid);
    if (!cfg.enabled || !isLocalFolderPeriodicSyncDue(cfg)) {
      return null;
    }
    return this.execute('periodic');
  }

  public async execute(
    reason: LocalFolderSyncReason,
    options?: { createSnapshot?: boolean }
  ): Promise<LocalFolderSyncResult> {
    const dir = this.callbacks.getDirectoryHandle();
    if (!dir) {
      return {
        success: false,
        reason,
        error: 'No local backup folder connected.',
      };
    }
    if (this.inFlight) {
      return {
        success: false,
        reason,
        error: 'A local folder sync is already in progress.',
      };
    }

    this.inFlight = true;
    this.callbacks.onSyncStart?.(reason);
    try {
      const result = await syncBackupToLocalFolder({
        uid: this.uid,
        dir,
        reason,
        fallbackProfile: this.callbacks.getFallbackProfile(),
        buildInMemoryBackup: this.callbacks.buildInMemoryBackup,
        createSnapshot: options?.createSnapshot,
      });
      this.callbacks.onSyncComplete?.(result);
      return result;
    } finally {
      this.inFlight = false;
    }
  }
}
