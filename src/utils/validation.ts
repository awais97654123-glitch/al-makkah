// Validation limits synchronized verbatim with firebase-blueprint.json

export const FIELD_LIMITS = {
  shopName: 100,
  username: 60,
  email: 120,
  phone: 30,
  proprietorName: 80,
  servedBy: 80,
  address: 250,
  currency: 10,
  receiptFooter: 500,
  batteryName: 120,
  brand: 80,
  capacityAh: 30,
  voltage: 20,
  chargingVoltage: 30,
  warranty: 60,
  warrantyCardNo: 60,
  serialNumber: 80,
  diagnosticFault: 200,
  customerName: 100,
  mobileNumber: 30,
  receiptNo: 40,
  litersLabel: 30,
  terminalName: 120,
  expenseName: 120,
  barcodeCode: 40,
  barcodeLabel: 120,
  barcodeSpec: 40,
  notes: 300,
  reason: 300,
  id: 128,
  logAction: 40,
  logTitle: 120,
  logDetail: 300,
  logRefNo: 60,
  actorName: 80,
} as const;

export const ID_REGEX = /^[a-zA-Z0-9_-]+$/;
export const DATE_REGEX = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

export function sanitizeText(value: string, maxLen: number): string {
  return value.trim().slice(0, maxLen);
}

export function sanitizeId(value: string, maxLen: number = FIELD_LIMITS.id): string {
  const cleaned = value.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  return cleaned.slice(0, maxLen);
}

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function getTodayDateString(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function ensureValidDate(dateStr: string): string {
  const trimmed = dateStr.trim();
  if (DATE_REGEX.test(trimmed)) return trimmed;
  return getTodayDateString();
}

export function sanitizeBarcodeCode(value: string): string {
  return value
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '-')
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, FIELD_LIMITS.barcodeCode);
}

export function generateReceiptNo(prefix: 'POS' | 'AMB' | 'CHG' | 'RET' | 'TZB' | 'WRN' | 'KHT'): string {
  const now = new Date();
  const yy = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  let rand = Math.floor(10000 + Math.random() * 90000);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    rand = 10000 + (buf[0] % 90000);
  }
  return `${prefix}-${yy}${mm}${dd}-${rand}`;
}

export function getTerminalReceiptNo(record: { id: string }): string {
  return `TRM-${sanitizeId(record.id)}`;
}

export function generateDocId(prefix: string): string {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 8);
  return sanitizeId(`${prefix}_${ts}_${rand}`);
}

export function formatCurrency(amount: number, currency = 'Rs.'): string {
  const formatted = new Intl.NumberFormat('en-PK', {
    maximumFractionDigits: 2,
    minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
  }).format(amount || 0);
  return `${currency} ${formatted}`;
}

export function formatDateDisplay(dateStr: string): string {
  if (!dateStr || !DATE_REGEX.test(dateStr)) return dateStr || '-';
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return date.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function exportRowsToCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  const escapeCell = (val: string | number) => {
    const str = String(val ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csvContent = [
    headers.map(escapeCell).join(','),
    ...rows.map((r) => r.map(escapeCell).join(',')),
  ].join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
