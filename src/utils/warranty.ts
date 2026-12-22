import type { BatterySale } from '../types/pos';
import { formatDateDisplay, getTodayDateString } from './validation';

export type ComputedWarrantyState =
  | 'warranty_out'
  | 'active'
  | 'expired'
  | 'no_warranty';

export interface WarrantyEvaluation {
  state: ComputedWarrantyState;
  hasWarranty: boolean;
  warrantyLabel: string;
  saleDate: string;
  expiryDate: string | null;
  daysRemaining: number | null;
  daysExpired: number | null;
  isExpiringSoon: boolean;
  headline: string;
  subline: string;
  claimedDate: string;
  claimReason: string;
}

export const COMMON_WARRANTY_FAULTS: readonly string[] = [
  'Dead Cell / Weak Cell',
  'Not Holding Charge',
  'Short Circuit / Internal Fault',
  'Swollen / Bulged Body',
  'Low Specific Gravity',
  'Plate Sulfation / Damage',
  'Terminal / Post Broken',
  'Zero Backup / Instant Drop',
];

function parseIsoDateUtc(dateStr: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(dt.getTime())) return null;
  return dt;
}

function formatUtcDateToIso(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addMonthsUtc(base: Date, months: number): Date {
  const targetYear = base.getUTCFullYear();
  const targetMonth = base.getUTCMonth() + months;
  const targetDay = base.getUTCDate();
  const firstOfTarget = new Date(Date.UTC(targetYear, targetMonth, 1));
  const lastDayOfMonth = new Date(
    Date.UTC(firstOfTarget.getUTCFullYear(), firstOfTarget.getUTCMonth() + 1, 0)
  ).getUTCDate();
  return new Date(
    Date.UTC(
      firstOfTarget.getUTCFullYear(),
      firstOfTarget.getUTCMonth(),
      Math.min(targetDay, lastDayOfMonth)
    )
  );
}

function addDaysUtc(base: Date, days: number): Date {
  const copy = new Date(base.getTime());
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

/**
 * Parses common battery warranty labels such as:
 * "6 Months", "12 Months", "18 Months", "1 Year", "1.5 Years", "90 Days", "6M", "2Y"
 */
export function parseWarrantyDuration(warrantyText: string): {
  months: number;
  days: number;
} | null {
  const raw = (warrantyText || '').trim().toLowerCase();
  if (!raw) return null;
  if (
    raw === 'none' ||
    raw === 'no' ||
    raw === 'no warranty' ||
    raw === 'n/a' ||
    raw === 'nil' ||
    raw === '0' ||
    raw === '-'
  ) {
    return null;
  }

  let totalMonths = 0;
  let totalDays = 0;

  const yearMatch = raw.match(/(\d+(?:\.\d+)?)\s*(?:years?|yrs?|y\b)/i);
  if (yearMatch) {
    const yrs = parseFloat(yearMatch[1]);
    if (Number.isFinite(yrs) && yrs > 0) {
      totalMonths += Math.round(yrs * 12);
    }
  }

  const monthMatch = raw.match(/(\d+(?:\.\d+)?)\s*(?:months?|mos?|m\b)/i);
  if (monthMatch) {
    const mos = parseFloat(monthMatch[1]);
    if (Number.isFinite(mos) && mos > 0) {
      totalMonths += Math.round(mos);
    }
  }

  const weekMatch = raw.match(/(\d+)\s*(?:weeks?|wks?|w\b)/i);
  if (weekMatch) {
    const wks = parseInt(weekMatch[1], 10);
    if (Number.isFinite(wks) && wks > 0) {
      totalDays += wks * 7;
    }
  }

  const dayMatch = raw.match(/(\d+)\s*(?:days?|d\b)/i);
  if (dayMatch) {
    const dys = parseInt(dayMatch[1], 10);
    if (Number.isFinite(dys) && dys > 0) {
      totalDays += dys;
    }
  }

  // Fallback: plain number like "12" or "6" is treated as months in battery shops
  if (totalMonths === 0 && totalDays === 0) {
    const bareNum = raw.match(/^(\d+)$/);
    if (bareNum) {
      const n = parseInt(bareNum[1], 10);
      if (n > 0 && n <= 120) {
        totalMonths = n;
      }
    }
  }

  if (totalMonths <= 0 && totalDays <= 0) return null;
  return { months: totalMonths, days: totalDays };
}

export function evaluateBatteryWarranty(
  sale: Pick<
    BatterySale,
    'saleDate' | 'warranty' | 'warrantyStatus' | 'warrantyClaimedDate' | 'warrantyClaimReason'
  >,
  referenceDateIso?: string
): WarrantyEvaluation {
  const todayIso = referenceDateIso || getTodayDateString();
  const warrantyLabel = (sale.warranty || '').trim() || 'No Warranty';
  const saleDateObj = parseIsoDateUtc(sale.saleDate);
  const todayObj = parseIsoDateUtc(todayIso);
  const duration = parseWarrantyDuration(sale.warranty);

  let expiryDateIso: string | null = null;
  let daysDiff: number | null = null;

  if (saleDateObj && duration) {
    let exp = saleDateObj;
    if (duration.months > 0) exp = addMonthsUtc(exp, duration.months);
    if (duration.days > 0) exp = addDaysUtc(exp, duration.days);
    expiryDateIso = formatUtcDateToIso(exp);

    if (todayObj) {
      const msPerDay = 86_400_000;
      daysDiff = Math.round((exp.getTime() - todayObj.getTime()) / msPerDay);
    }
  }

  // 1. Terminal Warranty Out (Claimed or Voided)
  if (sale.warrantyStatus === 'claimed' || sale.warrantyStatus === 'voided') {
    const claimedDate = sale.warrantyClaimedDate || '';
    const claimReason = sale.warrantyClaimReason || '';
    return {
      state: 'warranty_out',
      hasWarranty: true,
      warrantyLabel,
      saleDate: sale.saleDate,
      expiryDate: expiryDateIso,
      daysRemaining: 0,
      daysExpired: null,
      isExpiringSoon: false,
      headline: 'WARRANTY OUT',
      subline: claimedDate
        ? `Closed on ${formatDateDisplay(claimedDate)}${claimReason ? ` · ${claimReason}` : ''}`
        : claimReason || 'Warranty already used / closed',
      claimedDate,
      claimReason,
    };
  }

  // 2. No Warranty
  if (!duration || !expiryDateIso || daysDiff === null) {
    return {
      state: 'no_warranty',
      hasWarranty: false,
      warrantyLabel: 'No Warranty',
      saleDate: sale.saleDate,
      expiryDate: null,
      daysRemaining: null,
      daysExpired: null,
      isExpiringSoon: false,
      headline: 'NO WARRANTY',
      subline: 'Sold without warranty coverage',
      claimedDate: '',
      claimReason: '',
    };
  }

  // 3. Expired Warranty
  if (daysDiff < 0) {
    const overdue = Math.abs(daysDiff);
    return {
      state: 'expired',
      hasWarranty: true,
      warrantyLabel,
      saleDate: sale.saleDate,
      expiryDate: expiryDateIso,
      daysRemaining: 0,
      daysExpired: overdue,
      isExpiringSoon: false,
      headline: 'WARRANTY EXPIRED',
      subline: `Expired on ${formatDateDisplay(expiryDateIso)} (${overdue} ${
        overdue === 1 ? 'day' : 'days'
      } ago)`,
      claimedDate: '',
      claimReason: '',
    };
  }

  // 4. Active In-Warranty
  return {
    state: 'active',
    hasWarranty: true,
    warrantyLabel,
    saleDate: sale.saleDate,
    expiryDate: expiryDateIso,
    daysRemaining: daysDiff,
    daysExpired: null,
    isExpiringSoon: daysDiff <= 30,
    headline: 'IN WARRANTY',
    subline:
      daysDiff === 0
        ? `Expires today (${formatDateDisplay(expiryDateIso)})`
        : `Valid until ${formatDateDisplay(expiryDateIso)} (${daysDiff} ${
            daysDiff === 1 ? 'day' : 'days'
          } left)`,
    claimedDate: '',
    claimReason: '',
  };
}
