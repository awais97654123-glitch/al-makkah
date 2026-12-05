import type { ReceiptData, ShopProfile } from '../types/pos';
import { formatDateDisplay, getTerminalReceiptNo } from './validation';
import { evaluateBatteryWarranty } from './warranty';
import {
  getChargingHandoverSummary,
  getChargingTicketPaymentStatus,
  resolveChargingBatteries,
} from './charging';

export type PublicBillKind = 'm' | 'b' | 'c' | 'r' | 't' | 'w' | 'x';

export interface PublicBillItemRow {
  n: string; // name
  q: number; // qty
  up: number; // unitPrice
  am: number; // lineTotal
  w?: string; // compact warranty label
  sn?: string; // battery serial number
  hs?: 'pending' | 'received'; // charging handover status
  ps?: 'paid' | 'pending'; // charging payment status
}

export interface PublicBillPayload {
  v: 1;
  k: PublicBillKind;
  s: string; // shopName
  p?: string; // phone (Tel)
  mb?: string; // mobileNumber
  em?: string; // shop email
  pr?: string; // proprietor / owner name
  sb?: string; // servedBy line
  a?: string; // address
  c?: string; // currency (defaults to 'Rs.')
  no: string; // receiptNo
  d: string; // date
  ts?: string; // timestamp string (DD/MM/YYYY HH:MM:SS)
  cn: string; // customerName
  m?: string; // customer mobileNumber
  bn: string; // battery/item name (summary for multi-item)
  it?: PublicBillItemRow[]; // multi-item rows for combined bills
  sp?: string; // specs (e.g. "150 Ah" or "3L")
  q?: number; // qty
  w?: string; // warranty
  ws?: 'out' | 'expired'; // warranty terminal stamp / expired flag
  wd?: string; // warranty out date
  wr?: string; // warranty fault / reason
  we?: string; // warranty expiry date
  up?: number; // unitPrice
  dc?: number; // discount
  tot: number; // totalAmount / fee / refund
  pc?: number; // paidCash (battery selling only)
  pb?: number; // paidBank (battery selling only)
  pscr?: number; // paidScrap (battery selling only)
  st?: 'charging' | 'ready' | 'partial' | 'received'; // charging status
  rc?: number; // charging batteries received
  bc?: number; // charging battery count
  dd?: string; // delivered/received date
  ps?: 'paid' | 'pending'; // paymentStatus
  rt?: string; // returnType or claimAction label
  or?: string; // originalReceiptNo
  nt?: string; // notes
  ft?: string; // footer / terms & conditions
}

export const DEFAULT_SHOP_FULL_NAME = 'Al-Makkah Battery & Solar System';
export const DEFAULT_SERVED_BY = 'Served by Al-Makkah';

export const DEFAULT_RECEIPT_CONDITIONS: string[] = [
  'Please collect your warranty card at the time of purchase; the shop will not be responsible afterwards.',
  'We have no other branch.',
  'Warranty is valid only with the original receipt and warranty card. Physical damage, burnt terminals, or broken seal voids warranty.',
  'New & second-hand battery and solar system repair & installation are available.',
];

export const DEFAULT_RECEIPT_STATEMENT = DEFAULT_RECEIPT_CONDITIONS.join('\n');

export function resolveReceiptShopName(shopName?: string): string {
  const trimmed = (shopName || '').trim();
  if (!trimmed || trimmed.toLowerCase() === 'al makka battery') {
    return DEFAULT_SHOP_FULL_NAME;
  }
  return trimmed;
}

export function resolveReceiptServedBy(servedBy?: string): string {
  const trimmed = (servedBy || '').trim();
  return trimmed || DEFAULT_SERVED_BY;
}

export function resolveReceiptConditions(footer?: string): string[] {
  const trimmed = (footer || '').trim();
  if (
    !trimmed ||
    trimmed.toLowerCase().startsWith('warranty valid with original receipt')
  ) {
    return DEFAULT_RECEIPT_CONDITIONS;
  }
  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.replace(/^[\s•\-*]+/, '').trim())
    .filter(Boolean);
  return lines.length > 0 ? lines : DEFAULT_RECEIPT_CONDITIONS;
}

export function resolveReceiptStatement(footer?: string): string {
  return resolveReceiptConditions(footer).join('\n');
}

export function formatCompactWarranty(warranty?: string): string {
  const raw = (warranty || '').trim();
  if (!raw || /^(no|none|no warranty|n\/a|-|0)$/i.test(raw)) {
    return '—';
  }
  const monthMatch = raw.match(/^(\d+)\s*(?:month|months|mo|m)\b/i);
  if (monthMatch) return `${monthMatch[1]}M`;
  const yearMatch = raw.match(/^(\d+)\s*(?:year|years|yr|yrs|y)\b/i);
  if (yearMatch) return `${yearMatch[1]}Y`;
  const dayMatch = raw.match(/^(\d+)\s*(?:day|days|d)\b/i);
  if (dayMatch) return `${dayMatch[1]}D`;
  return raw.length > 10 ? raw.slice(0, 10) : raw;
}

export function formatReceiptNumber(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return safe.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatReceiptTimestamp(dateStr: string, createdAt?: unknown): string {
  let dt: Date | null = null;
  if (createdAt && typeof createdAt === 'object') {
    const maybe = createdAt as { toDate?: () => Date; seconds?: number };
    if (typeof maybe.toDate === 'function') {
      dt = maybe.toDate();
    } else if (typeof maybe.seconds === 'number') {
      dt = new Date(maybe.seconds * 1000);
    }
  }
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const parts = (dateStr || '').split('-');
  const datePart =
    parts.length === 3
      ? `${parts[2]}/${parts[1]}/${parts[0]}`
      : dt
      ? `${pad2(dt.getDate())}/${pad2(dt.getMonth() + 1)}/${dt.getFullYear()}`
      : dateStr;
  if (dt && !Number.isNaN(dt.getTime())) {
    return `${datePart} ${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`;
  }
  return datePart;
}

const RETURN_LABELS: Record<string, string> = {
  warranty_claim: 'Warranty Replacement',
  cash_refund: 'Cash Refund',
  exchange: 'Battery Exchange',
  defective_return: 'Defective Return',
};

const CLAIM_ACTION_LABELS: Record<string, string> = {
  company_claim: 'Sent to Company Claim',
  replaced_removed: 'Replaced & Warranty Out',
  voided_removed: 'Warranty Out (Voided)',
};

const TEHZAB_LABELS: Record<string, string> = {
  tehzab: 'Battery Acid (Tehzab)',
  distilled_water: 'Distilled Battery Water',
  electrolyte: 'Gravity Electrolyte',
};

function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(b64url: string): string {
  let b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4 !== 0) b64 += '=';
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function buildPublicBillPayload(
  receipt: ReceiptData,
  shop: ShopProfile
): PublicBillPayload {
  const resolvedShopName = resolveReceiptShopName(shop.shopName);
  const resolvedFooter = resolveReceiptStatement(shop.receiptFooter);
  const shopEmail = (shop.shopEmail || shop.email || '').trim();
  const proprietorName = (shop.proprietorName || shop.username || '').trim();
  const servedBy = resolveReceiptServedBy(shop.servedBy);

  const base: Pick<
    PublicBillPayload,
    'v' | 's' | 'p' | 'mb' | 'em' | 'pr' | 'sb' | 'a' | 'c' | 'ft'
  > = {
    v: 1,
    s: resolvedShopName.slice(0, 80),
    ...(shop.phone ? { p: shop.phone.slice(0, 28) } : {}),
    ...(shop.mobileNumber ? { mb: shop.mobileNumber.slice(0, 28) } : {}),
    ...(shopEmail ? { em: shopEmail.slice(0, 90) } : {}),
    ...(proprietorName ? { pr: proprietorName.slice(0, 70) } : {}),
    ...(servedBy ? { sb: servedBy.slice(0, 70) } : {}),
    ...(shop.address ? { a: shop.address.slice(0, 120) } : {}),
    ...(shop.currency && shop.currency !== 'Rs.' ? { c: shop.currency.slice(0, 8) } : {}),
    ...(resolvedFooter ? { ft: resolvedFooter.slice(0, 480) } : {}),
  };

  if (receipt.kind === 'combined') {
    const b = receipt.data;
    const warrantyLines = b.items
      .filter((it) => it.category === 'selling' && it.warranty && it.warranty !== 'No Warranty')
      .map((it) => it.warranty);
    return {
      ...base,
      k: 'm',
      no: b.receiptNo,
      d: b.billDate,
      ts: formatReceiptTimestamp(b.billDate, b.createdAt),
      cn: b.customerName.slice(0, 60),
      ...(b.mobileNumber ? { m: b.mobileNumber.slice(0, 25) } : {}),
      bn: b.items.map((i) => i.label).join(', ').slice(0, 80) || 'POS Bill',
      it: b.items.slice(0, 20).map((item) => ({
        n: `${item.label}${item.spec && !item.label.toLowerCase().includes(item.spec.toLowerCase()) ? ` ${item.spec}` : ''}`.slice(0, 56),
        q: item.quantity,
        up: item.unitPrice,
        am: item.lineTotal,
        ...(item.warranty ? { w: formatCompactWarranty(item.warranty) } : {}),
      })),
      ...(warrantyLines.length > 0 ? { w: warrantyLines[0].slice(0, 40) } : {}),
      ...(b.discount > 0 ? { dc: b.discount } : {}),
      ps: b.paymentStatus,
      tot: b.totalAmount,
      ...(b.notes ? { nt: b.notes.slice(0, 80) } : {}),
    };
  }

  if (receipt.kind === 'battery') {
    const s = receipt.data;
    const evalW = evaluateBatteryWarranty(s);
    return {
      ...base,
      k: 'b',
      no: s.receiptNo,
      d: s.saleDate,
      ts: formatReceiptTimestamp(s.saleDate, s.createdAt),
      cn: s.customerName.slice(0, 60),
      ...(s.mobileNumber ? { m: s.mobileNumber.slice(0, 25) } : {}),
      bn: s.batteryName.slice(0, 80),
      sp: s.capacityAh && s.capacityAh !== '-' ? `${s.capacityAh} Ah` : '',
      ...(s.quantity > 1 ? { q: s.quantity } : {}),
      ...(s.warranty ? { w: s.warranty.slice(0, 40) } : {}),
      ...(evalW.state === 'warranty_out'
        ? {
            ws: 'out' as const,
            ...(s.warrantyClaimedDate ? { wd: s.warrantyClaimedDate } : {}),
            ...(s.warrantyClaimReason ? { wr: s.warrantyClaimReason.slice(0, 80) } : {}),
          }
        : evalW.state === 'expired'
        ? {
            ws: 'expired' as const,
            ...(evalW.expiryDate ? { we: evalW.expiryDate } : {}),
          }
        : evalW.expiryDate
        ? { we: evalW.expiryDate }
        : {}),
      ...(s.unitPrice !== s.totalAmount ? { up: s.unitPrice } : {}),
      ...(s.discount > 0 ? { dc: s.discount } : {}),
      tot: s.totalAmount,
      // Scrap / Bank / Cash exclusively in Battery Selling
      ...(s.paidCash && s.paidCash > 0 ? { pc: s.paidCash } : {}),
      ...(s.paidBank && s.paidBank > 0 ? { pb: s.paidBank } : {}),
      ...(s.paidScrap && s.paidScrap > 0 ? { pscr: s.paidScrap } : {}),
      ...(s.notes ? { nt: s.notes.slice(0, 80) } : {}),
    };
  }

  if (receipt.kind === 'warranty_claim') {
    const w = receipt.data;
    return {
      ...base,
      k: 'w',
      no: w.receiptNo,
      d: w.claimDate,
      ts: formatReceiptTimestamp(w.claimDate, w.createdAt),
      cn: w.customerName.slice(0, 60),
      ...(w.mobileNumber ? { m: w.mobileNumber.slice(0, 25) } : {}),
      bn: w.batteryName.slice(0, 80),
      ...(w.capacityAh ? { sp: `${w.capacityAh} Ah` } : {}),
      ...(w.warrantyPeriod ? { w: w.warrantyPeriod.slice(0, 40) } : {}),
      ws: 'out',
      wd: w.claimDate,
      wr: w.diagnosticFault.slice(0, 80),
      rt: CLAIM_ACTION_LABELS[w.claimAction] || w.claimAction,
      or: w.originalReceiptNo,
      tot: 0,
      ...(w.notes ? { nt: w.notes.slice(0, 80) } : {}),
    };
  }

  if (receipt.kind === 'charging') {
    const c = receipt.data;
    const batteries = resolveChargingBatteries(c).slice(0, 20);
    const handover = getChargingHandoverSummary(c);
    return {
      ...base,
      k: 'c',
      no: c.receiptNo,
      d: c.dropDate,
      ts: formatReceiptTimestamp(c.dropDate, c.createdAt),
      cn: c.customerName.slice(0, 60),
      ...(c.mobileNumber ? { m: c.mobileNumber.slice(0, 25) } : {}),
      bn: (batteries.length > 1 ? `${batteries.length} Batteries` : c.batteryName).slice(0, 80),
      it: batteries.map((battery) => ({
        n: `${battery.batteryName}${battery.voltage ? ` ${battery.voltage}` : ''}`.slice(0, 56),
        q: 1,
        up: battery.amount,
        am: battery.amount,
        ...(battery.serialNumber ? { sn: battery.serialNumber.slice(0, 80) } : {}),
        hs: battery.handoverStatus,
        ps: battery.paymentStatus,
      })),
      sp: c.voltage.slice(0, 30),
      tot: c.amount,
      st: handover.isComplete
        ? 'received'
        : handover.receivedCount > 0
          ? 'partial'
          : c.status === 'delivered'
            ? 'received'
            : c.status,
      rc: handover.receivedCount,
      bc: handover.totalCount,
      ...(c.deliveredDate ? { dd: c.deliveredDate } : {}),
      ps: getChargingTicketPaymentStatus(c),
      ...(c.notes ? { nt: c.notes.slice(0, 80) } : {}),
    };
  }

  if (receipt.kind === 'return') {
    const r = receipt.data;
    return {
      ...base,
      k: 'r',
      no: r.receiptNo,
      d: r.returnDate,
      ts: formatReceiptTimestamp(r.returnDate, r.createdAt),
      cn: r.customerName.slice(0, 60),
      ...(r.mobileNumber ? { m: r.mobileNumber.slice(0, 25) } : {}),
      bn: r.batteryName.slice(0, 80),
      ...(r.capacityAh ? { sp: `${r.capacityAh} Ah` } : {}),
      ...(r.quantity > 1 ? { q: r.quantity } : {}),
      rt: RETURN_LABELS[r.returnType] || r.returnType,
      ...(r.originalReceiptNo ? { or: r.originalReceiptNo } : {}),
      tot: r.refundAmount,
      ...(r.reason ? { nt: r.reason.slice(0, 80) } : {}),
    };
  }

  if (receipt.kind === 'terminal') {
    const terminal = receipt.data;
    const quantity = Math.max(1, terminal.quantity || 1);
    const unitPrice = terminal.unitPrice ?? terminal.price / quantity;
    return {
      ...base,
      k: 'x',
      no: terminal.receiptNo || getTerminalReceiptNo(terminal),
      d: terminal.saleDate,
      ts: formatReceiptTimestamp(terminal.saleDate, terminal.createdAt),
      cn: terminal.customerName || 'Walk-in Customer',
      ...(terminal.mobileNumber ? { m: terminal.mobileNumber.slice(0, 25) } : {}),
      bn: terminal.terminalName.slice(0, 80),
      q: quantity,
      up: unitPrice,
      it: [{
        n: terminal.terminalName.slice(0, 56),
        q: quantity,
        up: unitPrice,
        am: terminal.price,
      }],
      tot: terminal.price,
      ...(terminal.notes ? { nt: terminal.notes.slice(0, 80) } : {}),
    };
  }

  const t = receipt.data;
  return {
    ...base,
    k: 't',
    no: t.receiptNo,
    d: t.saleDate,
    ts: formatReceiptTimestamp(t.saleDate, t.createdAt),
    cn: t.customerName.slice(0, 60),
    ...(t.mobileNumber ? { m: t.mobileNumber.slice(0, 25) } : {}),
    bn: TEHZAB_LABELS[t.productType] || 'Battery Acid (Tehzab)',
    sp: t.litersLabel.slice(0, 30),
    ...(t.quantity > 1 ? { q: t.quantity } : {}),
    ...(t.unitPrice !== t.totalAmount ? { up: t.unitPrice } : {}),
    tot: t.totalAmount,
    ...(t.notes ? { nt: t.notes.slice(0, 80) } : {}),
  };
}

export function encodeBillToUrl(receipt: ReceiptData, shop: ShopProfile): string {
  const payload = buildPublicBillPayload(receipt, shop);
  const encoded = toBase64Url(JSON.stringify(payload));
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://al-makka-battery.app';
  return `${origin}/?bill=${encoded}`;
}

export function normalizeWhatsAppPhone(phone: string): string {
  let digits = (phone || '').replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (/^03\d{9}$/.test(digits)) digits = `92${digits.slice(1)}`;
  else if (/^3\d{9}$/.test(digits)) digits = `92${digits}`;
  return digits.length >= 8 && digits.length <= 15 ? digits : '';
}

export function buildWhatsAppShareUrl(phone: string, message = ''): string {
  const recipient = normalizeWhatsAppPhone(phone);
  const params = new URLSearchParams();
  if (recipient) params.set('phone', recipient);
  if (message.trim()) params.set('text', message);
  const qs = params.toString();
  return qs ? `whatsapp://send?${qs}` : 'whatsapp://send';
}

export function buildWhatsAppWebUrl(phone: string, message = ''): string {
  const recipient = normalizeWhatsAppPhone(phone);
  const cleanMsg = message.trim();
  if (recipient) {
    return cleanMsg
      ? `https://wa.me/${recipient}?text=${encodeURIComponent(cleanMsg)}`
      : `https://wa.me/${recipient}`;
  }
  return cleanMsg
    ? `https://api.whatsapp.com/send?text=${encodeURIComponent(cleanMsg)}`
    : 'https://web.whatsapp.com/';
}

export function buildWhatsAppBillMessage(
  receipt: ReceiptData,
  shop: ShopProfile,
  billUrl = ''
): string {
  const payload = buildPublicBillPayload(receipt, shop);
  const currency = payload.c || 'Rs.';
  const lines: string[] = [];

  lines.push(`*${payload.s}*`);
  const shopPhones = [payload.p, payload.mb].filter(Boolean).join(' / ');
  if (shopPhones) lines.push(`Tel: ${shopPhones}`);
  if (payload.a) lines.push(payload.a);
  lines.push('------------------------');
  lines.push(`*Bill No:* ${payload.no}`);
  lines.push(`*Date:* ${payload.ts || formatDateDisplay(payload.d)}`);
  lines.push(`*Customer:* ${payload.cn}`);
  if (payload.m) lines.push(`*Mobile:* ${payload.m}`);

  if (payload.it && payload.it.length > 0) {
    lines.push('');
    lines.push('*Items:*');
    payload.it.forEach((item, idx) => {
      const metaParts = [
        item.w && item.w !== '—' ? `Warr: ${item.w}` : '',
        item.sn ? `S/N: ${item.sn}` : '',
        item.hs === 'received' ? 'Received' : item.hs === 'pending' ? 'Charging' : '',
      ].filter(Boolean);
      const meta = metaParts.length > 0 ? ` (${metaParts.join(', ')})` : '';
      lines.push(
        `${idx + 1}. ${item.n} × ${item.q}${meta} — ${currency} ${formatReceiptNumber(item.am)}`
      );
    });
  } else {
    const specText = payload.sp ? ` (${payload.sp})` : '';
    const qtyText = payload.q && payload.q > 1 ? ` × ${payload.q}` : '';
    lines.push(`*Item:* ${payload.bn}${specText}${qtyText}`);
    if (payload.w && !/^(no|none|no warranty|n\/a|-|0)$/i.test(payload.w.trim())) {
      lines.push(`*Warranty:* ${payload.w}`);
    }
  }

  lines.push('------------------------');
  if (payload.dc && payload.dc > 0) {
    lines.push(`Discount: - ${currency} ${formatReceiptNumber(payload.dc)}`);
  }
  if (payload.pscr && payload.pscr > 0) {
    lines.push(`Old Battery / Scrap: ${currency} ${formatReceiptNumber(payload.pscr)}`);
  }
  if (payload.pb && payload.pb > 0) {
    lines.push(`Bank Transfer: ${currency} ${formatReceiptNumber(payload.pb)}`);
  }
  if (payload.pc && payload.pc > 0) {
    lines.push(`Cash Paid: ${currency} ${formatReceiptNumber(payload.pc)}`);
  }

  const totalLabel = payload.k === 'r' ? 'Refund Amount' : 'Total Amount';
  lines.push(`*${totalLabel}: ${currency} ${formatReceiptNumber(payload.tot)}*`);

  if (payload.ws === 'out') {
    lines.push('*Warranty Status:* WARRANTY OUT (Claimed)');
  } else if (payload.ws === 'expired') {
    lines.push('*Warranty Status:* Expired');
  }
  if (payload.ps) {
    lines.push(`*Payment:* ${payload.ps === 'paid' ? 'Paid' : 'Pending'}`);
  }
  if (payload.st) {
    const statusText =
      payload.st === 'received'
        ? 'All Batteries Received'
        : payload.st === 'partial'
        ? `Partial (${payload.rc || 0}/${payload.bc || 0} received)`
        : payload.st === 'ready'
        ? 'Ready for Pickup'
        : 'On Charging';
    lines.push(`*Status:* ${statusText}`);
  }
  if (payload.nt) {
    lines.push(`Note: ${payload.nt}`);
  }

  if (billUrl && !isLocalBillUrl(billUrl)) {
    lines.push('');
    lines.push(`Digital Bill: ${billUrl}`);
  }

  lines.push('');
  lines.push('Thank you for your business!');
  return lines.join('\n');
}

export async function renderBillToPngBlob(
  payload: PublicBillPayload,
  qrCanvas: HTMLCanvasElement | null
): Promise<Blob | null> {
  const dataUrl = renderBillToPngDataUrl(payload, qrCanvas);
  if (!dataUrl) return null;
  try {
    const res = await fetch(dataUrl);
    return await res.blob();
  } catch {
    return null;
  }
}

export function isLocalBillUrl(url: string): boolean {
  try {
    const hostname = new URL(url).hostname;
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
  } catch {
    return false;
  }
}

export function decodeBillFromUrlParam(param: string): PublicBillPayload | null {
  try {
    const clean = param.trim();
    if (!clean || clean.length > 4000) return null;
    const json = fromBase64Url(clean);
    const parsed = JSON.parse(json) as Partial<PublicBillPayload>;
    if (
      !parsed ||
      parsed.v !== 1 ||
      !parsed.no ||
      !parsed.s ||
      !parsed.cn ||
      !parsed.bn ||
      typeof parsed.tot !== 'number'
    ) {
      return null;
    }
    return parsed as PublicBillPayload;
  } catch {
    return null;
  }
}

/**
 * Extracts a receipt number (e.g. CHG-261119-1234, BAT-..., POS-..., AMB-...) from ANY scanned QR value:
 * 1. Full Digital Bill URL (?bill=...) — old bills
 * 2. Legacy multiline QR payload (BILL:CHG-...) — old bills
 * 3. Direct receipt code string (POS-, AMB-, CHG-, BAT-, RET-, TZB-, TRM-, WRN-) — old & new bills
 * 4. "Order <code...>" prefix or clean single alphanumeric token
 */
export function extractReceiptNoFromScan(rawScan: string): string | null {
  const trimmed = rawScan.trim();
  if (!trimmed) return null;

  // 1. Check if it's a ?bill=... URL or contains bill=<token>
  const billMatch = trimmed.match(/[?&#]bill=([A-Za-z0-9_-]+)/);
  if (billMatch && billMatch[1]) {
    const decoded = decodeBillFromUrlParam(billMatch[1]);
    if (decoded?.no) return decoded.no.trim();
  }

  // 2. Check legacy BILL:<receiptNo> line
  const legacyMatch = trimmed.match(/BILL:\s*([A-Za-z0-9_-]+)/i);
  if (legacyMatch && legacyMatch[1]) {
    return legacyMatch[1].trim();
  }

  // 3. Direct receipt prefix match
  const codeMatch = trimmed.match(/\b((?:POS|AMB|CHG|BAT|RET|TZB|TRM|WRN)-[A-Za-z0-9_-]+)\b/i);
  if (codeMatch && codeMatch[1]) {
    return codeMatch[1].toUpperCase();
  }

  // 4. Optional "Order <code...>" label strip
  const orderMatch = trimmed.match(/^order\s+([A-Za-z0-9_-]{4,40})$/i);
  if (orderMatch && orderMatch[1]) {
    return orderMatch[1].trim().toUpperCase();
  }

  // 5. Fallback: clean single token
  if (/^[A-Za-z0-9_-]{4,40}$/.test(trimmed)) {
    return trimmed;
  }

  return null;
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [''];
}

/**
 * Draws the monochrome Al-Makkah rising-sun + battery logo ICON ONLY (no duplicate shop name text).
 */
function drawThermalLogoIconOnCanvas(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  topY: number
) {
  ctx.save();
  const scale = 1.08;
  ctx.translate(centerX - 60 * scale, topY);
  ctx.scale(scale, scale);

  const rays: [number, number, number, number, number, number][] = [
    [60, 2, 57.3, 16, 62.7, 16],
    [48, 4, 49, 17.5, 53.8, 16.5],
    [36.5, 9.5, 41.2, 21.5, 45.4, 19],
    [27, 18, 35.5, 27, 38.6, 23.5],
    [20.5, 29, 31.8, 34, 33.7, 29.8],
    [17.5, 41, 29.8, 41.8, 30.2, 37.4],
    [72, 4, 66.2, 16.5, 71, 17.5],
    [83.5, 9.5, 74.6, 19, 78.8, 21.5],
    [93, 18, 81.4, 23.5, 84.5, 27],
    [99.5, 29, 86.3, 29.8, 88.2, 34],
    [102.5, 41, 89.8, 37.4, 90.2, 41.8],
  ];
  ctx.fillStyle = '#000000';
  for (const [x1, y1, x2, y2, x3, y3] of rays) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.lineTo(x3, y3);
    ctx.closePath();
    ctx.fill();
  }

  ctx.beginPath();
  ctx.arc(60, 44, 24, Math.PI, 0, false);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(60, 44, 20.5, Math.PI, 0, false);
  ctx.stroke();

  ctx.fillStyle = '#000000';
  ctx.fillRect(40.5, 29, 8, 6);
  ctx.fillRect(71.5, 29, 8, 6);

  ctx.fillStyle = '#FFFFFF';
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 3.4;
  ctx.fillRect(34, 34.5, 52, 31);
  ctx.strokeRect(34, 34.5, 52, 31);
  ctx.fillStyle = '#000000';
  ctx.fillRect(34, 34.5, 52, 7);

  ctx.fillRect(40, 48.2, 7.5, 2.4);
  ctx.fillRect(72.5, 48.2, 7.5, 2.4);
  ctx.fillRect(75.1, 45.6, 2.4, 7.6);

  ctx.beginPath();
  ctx.moveTo(62.2, 41.5);
  ctx.lineTo(53.5, 52.2);
  ctx.lineTo(59.5, 52.2);
  ctx.lineTo(57.6, 62);
  ctx.lineTo(66.8, 50.5);
  ctx.lineTo(60.8, 50.5);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(20, 71);
  ctx.quadraticCurveTo(60, 63, 100, 71);
  ctx.stroke();

  ctx.restore();
}

/**
 * Draws 4 crisp scanner-style L-bracket corners around a QR code box.
 */
function drawQrCornerBrackets(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  arm = 24,
  thickness = 5
) {
  ctx.save();
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = thickness;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Top-left
  ctx.beginPath();
  ctx.moveTo(x, y + arm);
  ctx.lineTo(x, y);
  ctx.lineTo(x + arm, y);
  ctx.stroke();

  // Top-right
  ctx.beginPath();
  ctx.moveTo(x + size - arm, y);
  ctx.lineTo(x + size, y);
  ctx.lineTo(x + size, y + arm);
  ctx.stroke();

  // Bottom-left
  ctx.beginPath();
  ctx.moveTo(x, y + size - arm);
  ctx.lineTo(x, y + size);
  ctx.lineTo(x + arm, y + size);
  ctx.stroke();

  // Bottom-right
  ctx.beginPath();
  ctx.moveTo(x + size - arm, y + size);
  ctx.lineTo(x + size, y + size);
  ctx.lineTo(x + size, y + size - arm);
  ctx.stroke();

  ctx.restore();
}

/**
 * Renders a crisp, print-grade 2x Retina PNG image of any Al-Makkah Battery & Solar System bill,
 * matching the structured thermal receipt layout:
 * - Logo Icon ONLY + Single Shop Name + Phone / Mobile / Email / Proprietor / Served By
 * - Bordered Customer Details Table
 * - Dark-Header Product Details Table (Product / Battery | Qty | Warr or Serial | Amount)
 * - Exact Deduction Summary (Discount; and Scrap / Bank / Cash / Remaining ONLY for Battery Selling)
 * - English Terms & Conditions
 * - Compact Corner-Bracket Framed Direct-Bill QR Code and Shop Address at the bottom
 */
export function renderBillToPngDataUrl(
  payload: PublicBillPayload,
  qrCanvas?: HTMLCanvasElement | null
): string {
  const currency = payload.c || 'Rs.';
  const width = 620;
  const pad = 34;
  const contentW = width - pad * 2;

  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d');
  if (!mCtx) return '';

  const shopFullName = resolveReceiptShopName(payload.s);
  const servedBy = resolveReceiptServedBy(payload.sb);
  const conditions = resolveReceiptConditions(payload.ft);

  const headerLines: { text: string; bold?: boolean }[] = [];
  if (payload.p) headerLines.push({ text: `Phone: ${payload.p}` });
  if (payload.mb) headerLines.push({ text: `Mobile: ${payload.mb}` });
  if (payload.em) headerLines.push({ text: `Email: ${payload.em}` });
  if (payload.pr) headerLines.push({ text: `Proprietor: ${payload.pr}` });
  headerLines.push({ text: servedBy, bold: true });

  // Customer details table rows
  const customerRows: [string, string][] = [
    ['Bill No.', payload.no],
    ['Customer Name', payload.cn || 'Walk-in Customer'],
    ['Date', payload.ts || formatDateDisplay(payload.d)],
    ['Customer No.', payload.m || '—'],
  ];
  if (payload.k === 'b' || payload.k === 'm') {
    const wText =
      payload.w && !/^(no|none|no warranty|n\/a|-|0)$/i.test(payload.w.trim())
        ? payload.w
        : 'No Warranty';
    customerRows.push(['Warranty', wText]);
  } else if (payload.k === 'c') {
    customerRows.push(['Status', payload.ps === 'paid' ? 'Paid' : 'Pay on Pickup']);
    if (payload.it && payload.it.length > 1) {
      customerRows.push(['Batteries', String(payload.it.length)]);
    }
  } else if (payload.k === 'r' && payload.rt) {
    customerRows.push(['Return Type', payload.rt]);
  } else if (payload.k === 'w' && payload.or) {
    customerRows.push(['Original Bill', payload.or]);
  }

  // Product table rows
  const qty = payload.q && payload.q > 0 ? payload.q : 1;
  const unitPriceNum =
    typeof payload.up === 'number'
      ? payload.up
      : payload.k === 'b' && payload.dc
      ? Math.round((payload.tot + payload.dc) / qty)
      : qty > 1
      ? Math.round(payload.tot / qty)
      : payload.tot;
  const lineAmountNum = payload.k === 'b' ? unitPriceNum * qty : payload.tot;

  const itemDisplayName = (() => {
    const cleanSp = payload.sp ? payload.sp.trim() : '';
    if (payload.k === 'c') {
      return `${payload.bn}${cleanSp ? ` ${cleanSp}` : ''} (Charging)`;
    }
    return `${payload.bn}${cleanSp ? ` ${cleanSp}` : ''}`;
  })();

  const productRows: { name: string; sub?: string; qty: string; warr: string; amount: string }[] =
    (payload.k === 'm' || payload.k === 'c' || payload.k === 'x') &&
    Array.isArray(payload.it) &&
    payload.it.length > 0
      ? payload.it.map((row) => ({
          name: row.n,
          sub:
            payload.k === 'c' && row.hs
              ? `${row.hs === 'received' ? 'Received' : 'Not received'} · ${
                  row.ps === 'paid' ? 'Paid' : 'Payment pending'
                }`
              : row.q > 1
                ? `@ ${formatReceiptNumber(row.up)}`
                : undefined,
          qty: String(row.q),
          warr: payload.k === 'c' ? row.sn || '—' : payload.k === 'x' ? 'pcs' : row.w || '—',
          amount: formatReceiptNumber(row.am),
        }))
      : [
          {
            name: itemDisplayName,
            sub: qty > 1 ? `@ ${formatReceiptNumber(unitPriceNum)}` : undefined,
            qty: String(qty),
            warr: payload.k === 'b' ? formatCompactWarranty(payload.w) : '—',
            amount: formatReceiptNumber(lineAmountNum),
          },
        ];

  const isBatterySale = payload.k === 'b';
  const grossSubtotal =
    payload.k === 'm' && Array.isArray(payload.it) && payload.it.length > 0
      ? payload.it.reduce((s, r) => s + r.am, 0)
      : lineAmountNum;
  const discount = Math.max(0, Number(payload.dc) || 0);
  const paidScrap = isBatterySale ? Math.max(0, Number(payload.pscr) || 0) : 0;
  const paidBank = isBatterySale ? Math.max(0, Number(payload.pb) || 0) : 0;
  const paidCash = isBatterySale ? Math.max(0, Number(payload.pc) || 0) : 0;
  const hasAnyPayment = paidScrap > 0 || paidBank > 0 || paidCash > 0;
  const totalDeducted = paidScrap + paidBank + paidCash;
  const rawRemaining = payload.tot - totalDeducted;

  // Column widths for product table
  const colQtyW = 54;
  const colWarrW = 74;
  const colAmtW = 136;
  const colNameW = contentW - colQtyW - colWarrW - colAmtW;

  mCtx.font = '600 17px "DM Sans", -apple-system, BlinkMacSystemFont, sans-serif';
  const wrappedProducts = productRows.map((row) => ({
    ...row,
    nameLines: wrapCanvasText(mCtx, row.name, colNameW - 18),
  }));

  mCtx.font = '500 14.5px "DM Sans", -apple-system, BlinkMacSystemFont, sans-serif';
  const wrappedConditions = conditions.map((line) =>
    wrapCanvasText(mCtx, `• ${line}`, contentW - 24)
  );
  const addressLines = payload.a
    ? wrapCanvasText(mCtx, payload.a, contentW - 24)
    : [];

  const hasChargingStamp = payload.k === 'c' && payload.st === 'received';
  const hasChargingPartialStamp = payload.k === 'c' && payload.st === 'partial';
  const hasWarrantyOutStamp = (payload.k === 'b' || payload.k === 'w') && payload.ws === 'out';
  const hasWarrantyExpiredStamp = payload.k === 'b' && payload.ws === 'expired';

  // Calculate exact dynamic height
  const logoH = 98;
  const shopNameH = 34;
  const headerLinesH = headerLines.length * 23 + 16;
  const custRowH = 31;
  const custTableH = customerRows.length * custRowH + 14;
  const prodHeaderH = 36;
  const prodBodyH = wrappedProducts.reduce(
    (sum, r) => sum + Math.max(34, r.nameLines.length * 22 + (r.sub ? 18 : 0) + 14),
    0
  );
  const prodTableH = prodHeaderH + prodBodyH + 14;

  let summaryRowsCount = 0;
  if (payload.k === 'b') {
    summaryRowsCount = 7; // Subtotal, Discount, Net Bill Total, Scrap, Bank, Cash, Remaining
  } else if (payload.k === 'w') {
    summaryRowsCount = 0;
  } else if (payload.k === 'm' && discount > 0) {
    summaryRowsCount = 3; // Subtotal, Discount, Total
  } else {
    summaryRowsCount = 1; // Total / Refund
  }
  const summaryH = summaryRowsCount > 0 ? summaryRowsCount * 33 + 22 : 8;
  const stampH =
    hasChargingStamp || hasChargingPartialStamp || hasWarrantyOutStamp || hasWarrantyExpiredStamp
      ? 92
      : 0;
  const condLinesTotal = wrappedConditions.reduce((s, lines) => s + lines.length, 0);
  const conditionsH = 30 + condLinesTotal * 20 + 20;
  const qrBoxSize = 152;
  const qrH = qrCanvas ? qrBoxSize + 64 : 38;
  const addressH = addressLines.length > 0 ? addressLines.length * 20 + 12 : 0;
  const bottomPad = 24;

  const height =
    logoH +
    shopNameH +
    headerLinesH +
    custTableH +
    prodTableH +
    summaryH +
    stampH +
    conditionsH +
    qrH +
    addressH +
    bottomPad;

  const canvas = document.createElement('canvas');
  const dpr = 2;
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.scale(dpr, dpr);

  // Pure white paper background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  // 1. TOP CENTER LOGO ICON ONLY (No duplicate shop name!)
  drawThermalLogoIconOnCanvas(ctx, width / 2, 16);

  // 2. SINGLE SHOP NAME + EDITABLE SHOP CONTACT DETAILS
  let y = logoH + 22;
  ctx.fillStyle = '#000000';
  ctx.textAlign = 'center';
  ctx.font = '800 22px "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillText(shopFullName, width / 2, y);
  y += 26;

  headerLines.forEach((line) => {
    ctx.font = line.bold
      ? '700 16px "DM Sans", -apple-system, BlinkMacSystemFont, sans-serif'
      : '500 15.5px "DM Sans", -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText(line.text, width / 2, y);
    y += 23;
  });

  y += 6;

  // 3. BORDERED CUSTOMER DETAILS TABLE
  const custLabelW = 185;
  const custTableTop = y;
  const custTotalH = customerRows.length * custRowH;
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 1.4;
  ctx.strokeRect(pad, custTableTop, contentW, custTotalH);

  // Vertical divider
  ctx.beginPath();
  ctx.moveTo(pad + custLabelW, custTableTop);
  ctx.lineTo(pad + custLabelW, custTableTop + custTotalH);
  ctx.stroke();

  customerRows.forEach(([label, val], idx) => {
    const rowY = custTableTop + idx * custRowH;
    if (idx > 0) {
      ctx.beginPath();
      ctx.moveTo(pad, rowY);
      ctx.lineTo(pad + contentW, rowY);
      ctx.stroke();
    }
    ctx.fillStyle = '#000000';
    ctx.textAlign = 'left';
    ctx.font = '700 15px "DM Sans", -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText(label, pad + 10, rowY + 21);

    ctx.font =
      idx === 0 || idx === 2 || idx === 3
        ? '600 15px "JetBrains Mono", ui-monospace, monospace'
        : '600 15.5px "DM Sans", -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText(val.slice(0, 42), pad + custLabelW + 10, rowY + 21);
  });

  y = custTableTop + custTotalH + 14;

  // 4. PRODUCT DETAILS TABLE (DARK SOLID BLACK HEADER)
  const prodTop = y;
  ctx.fillStyle = '#000000';
  ctx.fillRect(pad, prodTop, contentW, prodHeaderH);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 15px "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('Product / Battery', pad + 10, prodTop + 23);
  ctx.textAlign = 'center';
  ctx.fillText('Qty', pad + colNameW + colQtyW / 2, prodTop + 23);
  ctx.fillText(
    payload.k === 'c' ? 'Serial' : payload.k === 'x' ? 'Unit' : 'Warr',
    pad + colNameW + colQtyW + colWarrW / 2,
    prodTop + 23
  );
  ctx.textAlign = 'right';
  ctx.fillText('Amount', pad + contentW - 10, prodTop + 23);

  let curRowY = prodTop + prodHeaderH;
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 1.4;

  wrappedProducts.forEach((row, idx) => {
    const rowH = Math.max(34, row.nameLines.length * 22 + (row.sub ? 18 : 0) + 14);
    if (idx > 0) {
      ctx.beginPath();
      ctx.moveTo(pad, curRowY);
      ctx.lineTo(pad + contentW, curRowY);
      ctx.stroke();
    }
    ctx.fillStyle = '#000000';
    ctx.textAlign = 'left';
    ctx.font = '600 16.5px "DM Sans", -apple-system, BlinkMacSystemFont, sans-serif';
    row.nameLines.forEach((line, lIdx) => {
      ctx.fillText(line, pad + 10, curRowY + 22 + lIdx * 22);
    });
    if (row.sub) {
      ctx.font = '500 13.5px "JetBrains Mono", ui-monospace, monospace';
      ctx.fillStyle = '#334155';
      ctx.fillText(row.sub, pad + 10, curRowY + 22 + row.nameLines.length * 22 - 2);
      ctx.fillStyle = '#000000';
    }

    ctx.textAlign = 'center';
    ctx.font = '600 16px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(row.qty, pad + colNameW + colQtyW / 2, curRowY + 23);
    ctx.fillText(row.warr, pad + colNameW + colQtyW + colWarrW / 2, curRowY + 23);

    ctx.textAlign = 'right';
    ctx.font = '700 16px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(row.amount, pad + contentW - 10, curRowY + 23);

    curRowY += rowH;
  });

  // Outer border & column lines for product table
  const prodTotalH = curRowY - prodTop;
  ctx.strokeRect(pad, prodTop, contentW, prodTotalH);
  const colX1 = pad + colNameW;
  const colX2 = colX1 + colQtyW;
  const colX3 = colX2 + colWarrW;
  for (const cx of [colX1, colX2, colX3]) {
    ctx.beginPath();
    ctx.moveTo(cx, prodTop + prodHeaderH);
    ctx.lineTo(cx, curRowY);
    ctx.stroke();
  }

  y = curRowY + 12;

  // 5. FINANCIAL SUMMARY & DEDUCTIONS (Scrap/Bank/Cash ONLY for Battery Selling)
  if (payload.k !== 'w') {
    const penDashes = '______________';
    type SummaryLine = {
      label: string;
      value: string;
      bold?: boolean;
      highlight?: boolean;
      topRule?: boolean;
    };
    const summaryLines: SummaryLine[] = [];

    if (isBatterySale) {
      summaryLines.push({
        label: 'Subtotal',
        value: formatReceiptNumber(grossSubtotal),
      });
      summaryLines.push({
        label: 'Discount (-)',
        value: discount > 0 ? `-${formatReceiptNumber(discount)}` : '0.00',
      });
      summaryLines.push({
        label: 'Net Bill Total',
        value: `${formatReceiptNumber(payload.tot)} ${currency}`,
        bold: true,
        topRule: true,
      });
      summaryLines.push({
        label: 'Scrap (-)',
        value: paidScrap > 0 ? `-${formatReceiptNumber(paidScrap)}` : penDashes,
      });
      summaryLines.push({
        label: 'Bank (-)',
        value: paidBank > 0 ? `-${formatReceiptNumber(paidBank)}` : penDashes,
      });
      summaryLines.push({
        label: 'Cash (-)',
        value: paidCash > 0 ? `-${formatReceiptNumber(paidCash)}` : penDashes,
      });
      if (!hasAnyPayment) {
        summaryLines.push({
          label: 'REMAINING AMOUNT',
          value: penDashes,
          bold: true,
          highlight: true,
          topRule: true,
        });
      } else if (rawRemaining > 0) {
        summaryLines.push({
          label: 'REMAINING AMOUNT',
          value: `${formatReceiptNumber(rawRemaining)} ${currency}`,
          bold: true,
          highlight: true,
          topRule: true,
        });
      } else if (rawRemaining === 0) {
        summaryLines.push({
          label: 'REMAINING AMOUNT',
          value: `0.00 ${currency} (PAID)`,
          bold: true,
          highlight: true,
          topRule: true,
        });
      } else {
        summaryLines.push({
          label: 'CHANGE RETURN',
          value: `${formatReceiptNumber(Math.abs(rawRemaining))} ${currency}`,
          bold: true,
          highlight: true,
          topRule: true,
        });
      }
    } else if (payload.k === 'm' && discount > 0) {
      summaryLines.push({
        label: 'Subtotal',
        value: formatReceiptNumber(grossSubtotal),
      });
      summaryLines.push({
        label: 'Discount (-)',
        value: `-${formatReceiptNumber(discount)}`,
      });
      summaryLines.push({
        label: 'TOTAL AMOUNT',
        value: `${formatReceiptNumber(payload.tot)} ${currency}`,
        bold: true,
        highlight: true,
        topRule: true,
      });
    } else {
      summaryLines.push({
        label: payload.k === 'r' ? 'REFUND AMOUNT' : 'TOTAL AMOUNT',
        value: `${formatReceiptNumber(payload.tot)} ${currency}`,
        bold: true,
        highlight: true,
      });
    }

    const sumRowH = 33;
    const sumTop = y;
    const sumTotalH = summaryLines.length * sumRowH;
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 1.4;
    ctx.strokeRect(pad, sumTop, contentW, sumTotalH);

    summaryLines.forEach((sl, idx) => {
      const rY = sumTop + idx * sumRowH;
      if (sl.highlight) {
        ctx.fillStyle = '#000000';
        ctx.fillRect(pad, rY, contentW, sumRowH);
      } else if (idx > 0) {
        ctx.beginPath();
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = sl.topRule ? 1.8 : 1;
        ctx.moveTo(pad, rY);
        ctx.lineTo(pad + contentW, rY);
        ctx.stroke();
      }

      ctx.fillStyle = sl.highlight ? '#FFFFFF' : '#000000';
      ctx.textAlign = 'left';
      ctx.font = sl.bold
        ? '800 16.5px "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif'
        : '600 15.5px "DM Sans", -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.fillText(sl.label, pad + 10, rY + 22);

      ctx.textAlign = 'right';
      ctx.font = sl.bold
        ? '800 16.5px "JetBrains Mono", ui-monospace, monospace'
        : '600 15.5px "JetBrains Mono", ui-monospace, monospace';
      ctx.fillText(sl.value, pad + contentW - 10, rY + 22);
    });

    y = sumTop + sumTotalH + 14;
  }

  // 6. CONDITIONAL STAMPS
  if (hasWarrantyOutStamp) {
    ctx.save();
    ctx.fillStyle = '#FEF2F2';
    ctx.strokeStyle = '#B91C1C';
    ctx.lineWidth = 2.6;
    ctx.fillRect(pad + 44, y + 6, contentW - 88, 66);
    ctx.strokeRect(pad + 44, y + 6, contentW - 88, 66);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#B91C1C';
    ctx.font = '900 22px "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText('WARRANTY OUT', width / 2, y + 36);
    ctx.font = '700 13px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(
      `${payload.wd ? formatDateDisplay(payload.wd) : 'CLAIMED'}${
        payload.wr ? ` · ${payload.wr.slice(0, 28).toUpperCase()}` : ''
      }`,
      width / 2,
      y + 58
    );
    ctx.restore();
    y += stampH;
  } else if (hasWarrantyExpiredStamp) {
    ctx.save();
    ctx.fillStyle = '#FFFBEB';
    ctx.strokeStyle = '#B45309';
    ctx.lineWidth = 2.2;
    ctx.fillRect(pad + 44, y + 10, contentW - 88, 58);
    ctx.strokeRect(pad + 44, y + 10, contentW - 88, 58);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#92400E';
    ctx.font = '900 20px "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText('WARRANTY EXPIRED', width / 2, y + 36);
    ctx.font = '700 13px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(
      payload.we ? `ENDED ${formatDateDisplay(payload.we)}` : 'WARRANTY ENDED',
      width / 2,
      y + 56
    );
    ctx.restore();
    y += stampH;
  } else if (hasChargingPartialStamp) {
    ctx.save();
    ctx.fillStyle = '#FFFBEB';
    ctx.strokeStyle = '#B45309';
    ctx.lineWidth = 2.6;
    ctx.fillRect(pad + 44, y + 6, contentW - 88, 66);
    ctx.strokeRect(pad + 44, y + 6, contentW - 88, 66);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#92400E';
    ctx.font = '900 20px "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText('PARTIALLY RECEIVED', width / 2, y + 36);
    ctx.font = '700 13px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(
      `${payload.rc || 0}/${payload.bc || 0} BATTERIES RECEIVED`,
      width / 2,
      y + 58
    );
    ctx.restore();
    y += stampH;
  } else if (hasChargingStamp) {
    ctx.save();
    ctx.fillStyle = '#ECFDF5';
    ctx.strokeStyle = '#047857';
    ctx.lineWidth = 2.6;
    ctx.fillRect(pad + 44, y + 6, contentW - 88, 66);
    ctx.strokeRect(pad + 44, y + 6, contentW - 88, 66);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#047857';
    ctx.font = '900 22px "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText('RECEIVED', width / 2, y + 36);
    ctx.font = '700 13px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText(
      payload.dd ? formatDateDisplay(payload.dd) : 'HANDED OVER',
      width / 2,
      y + 58
    );
    ctx.restore();
    y += stampH;
  }

  // 7. ENGLISH SHOP TERMS & CONDITIONS
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 1.2;
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.moveTo(pad, y);
  ctx.lineTo(pad + contentW, y);
  ctx.stroke();
  ctx.setLineDash([]);

  y += 22;
  ctx.fillStyle = '#000000';
  ctx.textAlign = 'left';
  ctx.font = '800 14px "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillText('TERMS & CONDITIONS:', pad + 4, y);
  y += 20;

  ctx.font = '500 14px "DM Sans", -apple-system, BlinkMacSystemFont, sans-serif';
  for (const lines of wrappedConditions) {
    for (const ln of lines) {
      ctx.fillText(ln, pad + 6, y);
      y += 20;
    }
  }

  y += 12;

  // 8. COMPACT CORNER-BRACKET FRAMED SCANNABLE QR CODE
  if (qrCanvas) {
    const qrInner = 128;
    const framePad = (qrBoxSize - qrInner) / 2;
    const frameX = (width - qrBoxSize) / 2;
    const frameY = y;

    // Pure white quiet-zone box
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(frameX, frameY, qrBoxSize, qrBoxSize);

    // Draw crisp corner L-brackets matching reference style
    drawQrCornerBrackets(ctx, frameX, frameY, qrBoxSize, 22, 4.5);

    // Draw QR centered inside quiet zone
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(qrCanvas, frameX + framePad, frameY + framePad, qrInner, qrInner);
    ctx.restore();

    y += qrBoxSize + 22;
  }

  ctx.fillStyle = '#000000';
  ctx.textAlign = 'center';
  ctx.font = '700 14.5px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(`Order ${payload.no}`, width / 2, y);
  y += 18;
  ctx.font = '500 12.5px "DM Sans", -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillText('Scan QR to verify bill record', width / 2, y);
  y += 22;
  if (addressLines.length > 0) {
    ctx.strokeStyle = '#94A3B8';
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(pad, y - 10);
    ctx.lineTo(pad + contentW, y - 10);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#334155';
    ctx.textAlign = 'center';
    ctx.font = '500 13px "DM Sans", -apple-system, BlinkMacSystemFont, sans-serif';
    for (const line of addressLines) {
      ctx.fillText(line, width / 2, y);
      y += 18;
    }
  }

  return canvas.toDataURL('image/png');
}
