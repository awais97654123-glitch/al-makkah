import type {
  BatteryReturn,
  BatterySale,
  ChargingTicket,
  InventoryItem,
  ShopProfile,
  TehzabSale,
} from '../types/pos';
import { getChargingTicketPaymentStatus, isChargingTicketDelivered } from './charging';

export interface DiagnosticIncident {
  id: string;
  timestamp: string;
  severity: 'error' | 'warning' | 'info';
  source: 'firestore' | 'auth' | 'runtime' | 'backup' | 'boundary';
  operation?: string;
  path?: string | null;
  message: string;
  stack?: string;
}

export interface IntegrityCheckItem {
  id: string;
  label: string;
  status: 'pass' | 'warning';
  detail: string;
}

export interface IntegrityAuditResult {
  checkedAt: string;
  totalRecords: number;
  passed: boolean;
  checks: IntegrityCheckItem[];
}

const MAX_INCIDENTS = 80;
const INCIDENTS_KEY_PREFIX = 'al_makka_diag_v1_';

function getStorageKey(uid?: string | null): string {
  const safeUid = (uid || 'global').replace(/[^a-zA-Z0-9_-]/g, '');
  return `${INCIDENTS_KEY_PREFIX}${safeUid}`;
}

export function getIncidents(uid?: string | null): DiagnosticIncident[] {
  try {
    const raw = localStorage.getItem(getStorageKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DiagnosticIncident[]) : [];
  } catch {
    return [];
  }
}

export function logIncident(
  incident: Omit<DiagnosticIncident, 'id' | 'timestamp'>,
  uid?: string | null
): DiagnosticIncident {
  const entry: DiagnosticIncident = {
    id: `inc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    ...incident,
    message: String(incident.message || 'Unknown error').slice(0, 600),
    stack: incident.stack ? String(incident.stack).slice(0, 1200) : undefined,
  };

  try {
    const existing = getIncidents(uid);
    const updated = [entry, ...existing].slice(0, MAX_INCIDENTS);
    localStorage.setItem(getStorageKey(uid), JSON.stringify(updated));
  } catch {
    // Never throw from diagnostics logger
  }

  return entry;
}

export function clearIncidents(uid?: string | null): void {
  try {
    localStorage.removeItem(getStorageKey(uid));
  } catch {
    // Ignore storage issues
  }
}

let globalHandlersInstalled = false;

export function installGlobalErrorCapture(getUid: () => string | null): void {
  if (globalHandlersInstalled || typeof window === 'undefined') return;
  globalHandlersInstalled = true;

  window.addEventListener('error', (event) => {
    // Ignore benign browser extension errors (e.g. chrome-extension://)
    if (event.filename && event.filename.startsWith('chrome-extension://')) return;
    logIncident(
      {
        severity: 'error',
        source: 'runtime',
        message: event.message || 'Unhandled runtime error',
        stack: event.error instanceof Error ? event.error.stack : undefined,
      },
      getUid()
    );
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const msg = reason instanceof Error ? reason.message : String(reason || 'Unhandled rejection');
    if (
      msg.includes('chrome-extension://') ||
      (reason instanceof DOMException && reason.name === 'AbortError') ||
      msg.includes('signal is aborted without reason')
    ) {
      return;
    }
    if (
      msg.includes('INTERNAL ASSERTION FAILED') &&
      (msg.includes('ca9') || msg.includes('b815'))
    ) {
      try {
        const lastTs = Number(window.sessionStorage.getItem('al_makka_fs_assertion_reload_ts') || '0');
        if (!lastTs || Date.now() - lastTs >= 60_000) {
          window.sessionStorage.setItem('al_makka_fs_assertion_reload_ts', String(Date.now()));
          window.setTimeout(() => window.location.reload(), 150);
        }
      } catch {
        // Ignore sessionStorage errors
      }
    }
    logIncident(
      {
        severity: 'error',
        source: 'runtime',
        message: msg,
        stack: reason instanceof Error ? reason.stack : undefined,
      },
      getUid()
    );
  });
}

export function runDataIntegrityAudit(params: {
  uid: string;
  shopProfile: ShopProfile | null;
  inventory: InventoryItem[];
  sales: BatterySale[];
  chargingTickets: ChargingTicket[];
  returns: BatteryReturn[];
  tehzabSales: TehzabSale[];
}): IntegrityAuditResult {
  const { uid, shopProfile, inventory, sales, chargingTickets, returns, tehzabSales } = params;
  const checks: IntegrityCheckItem[] = [];

  const totalRecords =
    inventory.length +
    sales.length +
    chargingTickets.length +
    returns.length +
    tehzabSales.length;

  // 1. Strict Tenant Ownership Isolation Check
  const foreignRecords = [
    ...inventory,
    ...sales,
    ...chargingTickets,
    ...returns,
    ...tehzabSales,
  ].filter((rec) => rec.ownerId !== uid);

  checks.push({
    id: 'tenant-isolation',
    label: 'Account & Shop Data Isolation',
    status: foreignRecords.length === 0 && shopProfile?.ownerId === uid ? 'pass' : 'warning',
    detail:
      foreignRecords.length === 0 && shopProfile?.ownerId === uid
        ? `All ${totalRecords} records are strictly scoped to your verified shop UID.`
        : `${foreignRecords.length} record(s) have unexpected ownership metadata.`,
  });

  // 2. Receipt Number Uniqueness Check
  const allReceipts = [
    ...sales.map((s) => s.receiptNo),
    ...chargingTickets.map((c) => c.receiptNo),
    ...returns.map((r) => r.receiptNo),
    ...tehzabSales.map((t) => t.receiptNo),
  ];
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const r of allReceipts) {
    if (seen.has(r)) duplicates.add(r);
    else seen.add(r);
  }
  checks.push({
    id: 'receipt-uniqueness',
    label: 'Unique Bill & Receipt Numbers',
    status: duplicates.size === 0 ? 'pass' : 'warning',
    detail:
      duplicates.size === 0
        ? `${allReceipts.length} bills verified with zero duplicate receipt numbers.`
        : `${duplicates.size} duplicate receipt number(s) found (${Array.from(duplicates).slice(0, 3).join(', ')}).`,
  });

  // 3. Inventory Stock & Pricing Sanity Check
  const invalidStock = inventory.filter(
    (item) => item.quantity < 0 || item.purchasePrice < 0 || item.sellingPrice < 0
  );
  checks.push({
    id: 'inventory-sanity',
    label: 'Inventory Stock & Price Validation',
    status: invalidStock.length === 0 ? 'pass' : 'warning',
    detail:
      invalidStock.length === 0
        ? `${inventory.length} inventory models verified with valid non-negative stock & prices.`
        : `${invalidStock.length} inventory item(s) have negative stock or pricing.`,
  });

  // 4. Charging Handover Integrity Check
  const badDelivered = chargingTickets.filter(
    (t) => isChargingTicketDelivered(t) && getChargingTicketPaymentStatus(t) !== 'paid'
  );
  checks.push({
    id: 'charging-integrity',
    label: 'Charging Handover & Payment Consistency',
    status: badDelivered.length === 0 ? 'pass' : 'warning',
    detail:
      badDelivered.length === 0
        ? `${chargingTickets.length} charging slips verified; all received batteries are reconciled.`
        : `${badDelivered.length} received battery ticket(s) show unpaid status.`,
  });

  // 5. Shop Profile Completeness for Receipts
  const hasAddress = Boolean(shopProfile?.address?.trim());
  const hasPhone = Boolean(shopProfile?.phone?.trim());
  checks.push({
    id: 'receipt-profile',
    label: 'Invoice Footer (Shop Address & Contact)',
    status: hasAddress && hasPhone ? 'pass' : 'warning',
    detail:
      hasAddress && hasPhone
        ? 'Shop name, address, and contact number are configured for printed bills.'
        : 'Add your Shop Address and Phone Number above so they appear cleanly on every printed bill.',
  });

  return {
    checkedAt: new Date().toISOString(),
    totalRecords,
    passed: checks.every((c) => c.status === 'pass'),
    checks,
  };
}

export function buildDiagnosticReportJson(params: {
  uid: string | null;
  shopName: string;
  email: string | null;
  recordCounts: {
    inventory: number;
    sales: number;
    charging: number;
    returns: number;
    tehzabSales: number;
  };
  audit?: IntegrityAuditResult | null;
}): string {
  const incidents = getIncidents(params.uid);
  const report = {
    reportVersion: 1,
    generatedAt: new Date().toISOString(),
    app: 'Al Makka Battery POS',
    environment: {
      online: typeof navigator !== 'undefined' ? navigator.onLine : true,
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
    account: {
      uid: params.uid,
      shopName: params.shopName,
      email: params.email,
    },
    recordCounts: params.recordCounts,
    integrityAudit: params.audit ?? null,
    recentIncidents: incidents,
  };
  return JSON.stringify(report, null, 2);
}

