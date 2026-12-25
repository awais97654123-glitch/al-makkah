import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Printer,
  X,
  CheckCircle2,
  Download,
  ExternalLink,
  Stamp,
  Clock,
  Zap,
  ShieldAlert,
  AlertTriangle,
  MessageCircle,
  Check,
  Image as ImageIcon,
  Share2,
  Smartphone,
} from 'lucide-react';
import { QRCodeCanvas, QRCodeSVG } from 'qrcode.react';
import { useShop } from '../context/ShopContext';
import type { ReceiptData, ShopProfile } from '../types/pos';
import { formatDateDisplay, getTerminalReceiptNo } from '../utils/validation';
import { evaluateBatteryWarranty } from '../utils/warranty';
import {
  buildPublicBillPayload,
  buildWhatsAppShareUrl,
  buildWhatsAppWebUrl,
  encodeBillToUrl,
  formatCompactWarranty,
  formatReceiptNumber,
  formatReceiptTimestamp,
  normalizeWhatsAppPhone,
  renderBillToPngBlob,
  renderBillToPngDataUrl,
  resolveReceiptConditions,
  resolveReceiptServedBy,
  resolveReceiptShopName,
} from '../utils/qrBill';
import { ShopBrandLogo } from './ShopBrandLogo';
import {
  getChargingHandoverSummary,
  getChargingTicketPaymentStatus,
  isChargingTicketDelivered,
  resolveChargingBatteries,
} from '../utils/charging';

type PrintPaperSize = '58mm' | '80mm' | '88mm' | 'large';

const PRINT_SIZE_STORAGE_KEY = 'al_makka_print_paper_size';
const WHATSAPP_TARGET_STORAGE_KEY = 'al_makka_whatsapp_target';
export const INSTANT_PRINT_STORAGE_KEY = 'al_makka_instant_print_on_save';

function getSavedWhatsAppTarget(): 'web' | 'app' {
  try {
    return localStorage.getItem(WHATSAPP_TARGET_STORAGE_KEY) === 'app' ? 'app' : 'web';
  } catch {
    return 'web';
  }
}
const DYNAMIC_PAGE_STYLE_ID = 'al-makka-print-page-style';
const PX_TO_MM = 25.4 / 96;

function getReceiptNumber(receipt: ReceiptData): string {
  if (receipt.kind === 'terminal') {
    return receipt.data.receiptNo || getTerminalReceiptNo(receipt.data);
  }
  return receipt.data.receiptNo;
}

function getSavedPaperSize(): PrintPaperSize {
  try {
    const saved = localStorage.getItem(PRINT_SIZE_STORAGE_KEY);
    if (saved === '58mm' || saved === '80mm' || saved === '88mm' || saved === 'large') {
      return saved;
    }
  } catch {
    // Ignore storage restrictions
  }
  return '80mm';
}

export function isInstantPrintEnabled(): boolean {
  try {
    return localStorage.getItem(INSTANT_PRINT_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

const RETURN_TYPE_LABELS: Record<string, string> = {
  warranty_claim: 'Warranty Replacement',
  cash_refund: 'Cash Refund',
  exchange: 'Battery Exchange',
  defective_return: 'Defective Company Return',
};

const TEHZAB_TYPE_LABELS: Record<string, string> = {
  tehzab: 'Battery Acid (Tehzab)',
  distilled_water: 'Distilled Battery Water',
  electrolyte: 'Gravity Electrolyte',
};

const ReceiptPaperBody = React.memo(function ReceiptPaperBody({
  receipt,
  shopProfile,
  paperSize,
  combinedChargingReceivedDate,
}: {
  receipt: ReceiptData;
  shopProfile: ShopProfile;
  paperSize: PrintPaperSize;
  combinedChargingReceivedDate?: string | null;
}) {
  const currency = shopProfile.currency || 'Rs.';
  const isLarge = paperSize === 'large';
  const is58 = paperSize === '58mm';

  const shopFullName = resolveReceiptShopName(shopProfile.shopName);
  const shopEmail = (shopProfile.shopEmail || shopProfile.email || '').trim();
  const proprietorName = (shopProfile.proprietorName || shopProfile.username || '').trim();
  const servedBy = resolveReceiptServedBy(shopProfile.servedBy);
  const receiptConditions = useMemo(
    () => resolveReceiptConditions(shopProfile.receiptFooter),
    [shopProfile.receiptFooter]
  );

  const receiptNo = getReceiptNumber(receipt);
  const qrValue = receiptNo.trim().toUpperCase();
  const qrLevel: 'L' | 'M' = qrValue.length <= 20 ? 'M' : 'L';
  const qrSize = isLarge ? 108 : is58 ? 78 : paperSize === '88mm' ? 100 : 92;

  const dateStr =
    receipt.kind === 'combined'
      ? receipt.data.billDate
      : receipt.kind === 'charging'
      ? receipt.data.dropDate
      : receipt.kind === 'return'
      ? receipt.data.returnDate
      : receipt.kind === 'warranty_claim'
      ? receipt.data.claimDate
      : receipt.data.saleDate;

  const orderTimestamp = useMemo(
    () => formatReceiptTimestamp(dateStr, receipt.data.createdAt),
    [dateStr, receipt.data.createdAt]
  );

  const batteryWarranty = useMemo(
    () => (receipt.kind === 'battery' ? evaluateBatteryWarranty(receipt.data) : null),
    [receipt]
  );

  const totalValue =
    receipt.kind === 'combined'
      ? receipt.data.totalAmount
      : receipt.kind === 'charging'
      ? receipt.data.amount
      : receipt.kind === 'terminal'
      ? receipt.data.price
      : receipt.kind === 'return'
      ? receipt.data.refundAmount
      : receipt.kind === 'warranty_claim'
      ? 0
      : receipt.data.totalAmount;

  const isBatterySale = receipt.kind === 'battery';

  // Scrap / Bank / Cash deduction breakdown EXCLUSIVELY for Battery Selling
  const { paidScrap, paidBank, paidCash } = useMemo(() => {
    if (receipt.kind === 'battery') {
      return {
        paidScrap: Math.max(0, Number(receipt.data.paidScrap) || 0),
        paidBank: Math.max(0, Number(receipt.data.paidBank) || 0),
        paidCash: Math.max(0, Number(receipt.data.paidCash) || 0),
      };
    }
    return { paidScrap: 0, paidBank: 0, paidCash: 0 };
  }, [receipt]);

  const hasAnyPayment = paidScrap > 0 || paidBank > 0 || paidCash > 0;
  const totalDeducted = paidScrap + paidBank + paidCash;
  const rawRemaining = totalValue - totalDeducted;

  // Structured Product Details rows: Product / Battery | Qty | Warr | Amount
  const productRows = useMemo(() => {
    if (receipt.kind === 'combined') {
      return receipt.data.items.map((it) => ({
        name:
          it.spec && !it.label.toLowerCase().includes(it.spec.toLowerCase())
            ? `${it.label} ${it.spec}`
            : it.label,
        sub: it.quantity > 1 ? `@ ${formatReceiptNumber(it.unitPrice)}` : undefined,
        qty: String(it.quantity),
        warr: formatCompactWarranty(it.warranty),
        amount: formatReceiptNumber(it.lineTotal),
        rawAmount: it.lineTotal,
      }));
    }
    if (receipt.kind === 'battery') {
      const s = receipt.data;
      const cleanSpec = s.capacityAh.trim();
      const specSuffix =
        cleanSpec && cleanSpec !== '-'
          ? ` ${/^\d+(\.\d+)?$/.test(cleanSpec) ? `${cleanSpec}Ah` : cleanSpec}`
          : '';
      const name = `${s.batteryName}${specSuffix}`;
      const lineAmount = s.unitPrice * s.quantity;
      return [
        {
          name,
          sub: s.quantity > 1 ? `@ ${formatReceiptNumber(s.unitPrice)}` : undefined,
          qty: String(s.quantity),
          warr: formatCompactWarranty(s.warranty),
          amount: formatReceiptNumber(lineAmount),
          rawAmount: lineAmount,
        },
      ];
    }
    if (receipt.kind === 'charging') {
      const c = receipt.data;
      return resolveChargingBatteries(c).map((battery) => ({
        name: `${battery.batteryName}${battery.voltage ? ` ${battery.voltage}` : ''} (Charging)`,
        sub: `${battery.handoverStatus === 'received' ? 'Received' : 'Not received'} · ${
          battery.paymentStatus === 'paid' ? 'Paid' : 'Payment pending'
        }`,
        qty: '1',
        warr: battery.serialNumber || '—',
        amount: formatReceiptNumber(battery.amount),
        rawAmount: battery.amount,
      }));
    }
    if (receipt.kind === 'terminal') {
      const terminal = receipt.data;
      const quantity = Math.max(1, terminal.quantity || 1);
      return [
        {
          name: terminal.terminalName,
          sub:
            quantity > 1
              ? `@ ${formatReceiptNumber(terminal.unitPrice ?? terminal.price / quantity)} each`
              : undefined,
          qty: String(quantity),
          warr: '—',
          amount: formatReceiptNumber(terminal.price),
          rawAmount: terminal.price,
        },
      ];
    }
    if (receipt.kind === 'tehzab') {
      const t = receipt.data;
      const label = TEHZAB_TYPE_LABELS[t.productType] || 'Tehzab';
      return [
        {
          name: `${label} ${t.litersLabel}`,
          sub: t.quantity > 1 ? `@ ${formatReceiptNumber(t.unitPrice)}` : undefined,
          qty: String(t.quantity),
          warr: '—',
          amount: formatReceiptNumber(t.totalAmount),
          rawAmount: t.totalAmount,
        },
      ];
    }
    if (receipt.kind === 'return') {
      const r = receipt.data;
      const name = `${r.batteryName}${r.capacityAh ? ` ${r.capacityAh}Ah` : ''}`;
      return [
        {
          name,
          sub: undefined,
          qty: String(r.quantity),
          warr: '—',
          amount: formatReceiptNumber(r.refundAmount),
          rawAmount: r.refundAmount,
        },
      ];
    }
    const w = receipt.data;
    const name = `${w.batteryName}${w.capacityAh ? ` ${w.capacityAh}Ah` : ''}`;
    return [
      {
        name,
        sub: undefined,
        qty: '1',
        warr: formatCompactWarranty(w.warrantyPeriod),
        amount: formatReceiptNumber(0),
        rawAmount: 0,
      },
    ];
  }, [receipt]);

  const grossSubtotal = useMemo(
    () => productRows.reduce((sum, r) => sum + r.rawAmount, 0),
    [productRows]
  );

  const combinedWarranties = useMemo(() => {
    if (receipt.kind !== 'combined') return '';
    const list = receipt.data.items
      .filter((it) => it.warranty && !/^(no|none|no warranty|n\/a|-|0)$/i.test(it.warranty.trim()))
      .map((it) => it.warranty);
    return Array.from(new Set(list)).join(', ');
  }, [receipt]);

  const discountAmount =
    receipt.kind === 'battery' || receipt.kind === 'combined'
      ? Math.max(0, receipt.data.discount || 0)
      : 0;

  const customerMobile =
    'mobileNumber' in receipt.data && receipt.data.mobileNumber
      ? receipt.data.mobileNumber
      : '—';

  const customerTableRows = useMemo(() => {
    const rows: { label: string; value: string; mono?: boolean }[] = [
      { label: 'Bill No.', value: receiptNo, mono: true },
      { label: 'Customer Name', value: receipt.data.customerName || 'Walk-in Customer' },
      { label: 'Date', value: orderTimestamp, mono: true },
      { label: 'Customer No.', value: customerMobile, mono: true },
    ];
    if (receipt.kind === 'battery') {
      const wVal =
        receipt.data.warranty &&
        !/^(no|none|no warranty|n\/a|-|0)$/i.test(receipt.data.warranty.trim())
          ? receipt.data.warranty
          : 'No Warranty';
      rows.push({ label: 'Warranty', value: wVal });
    } else if (receipt.kind === 'combined') {
      rows.push({
        label: 'Warranty',
        value: combinedWarranties || 'No Warranty',
      });
    } else if (receipt.kind === 'charging') {
      const handover = getChargingHandoverSummary(receipt.data);
      rows.push({
        label: 'Status',
        value: getChargingTicketPaymentStatus(receipt.data) === 'paid' ? 'Paid' : 'Payment Pending',
      });
      rows.push({
        label: 'Handover',
        value: handover.isComplete
          ? 'All received'
          : handover.receivedCount > 0
            ? `Partial · ${handover.receivedCount}/${handover.totalCount} received`
            : 'Not received',
      });
      if (receipt.data.batteries && receipt.data.batteries.length > 1) {
        rows.push({ label: 'Batteries', value: String(receipt.data.batteries.length) });
      }
    } else if (receipt.kind === 'return') {
      rows.push({
        label: 'Return Type',
        value: RETURN_TYPE_LABELS[receipt.data.returnType] || 'Return',
      });
    } else if (receipt.kind === 'warranty_claim') {
      rows.push({
        label: 'Original Bill',
        value: receipt.data.originalReceiptNo,
        mono: true,
      });
    }
    return rows;
  }, [receipt, receiptNo, orderTimestamp, customerMobile, combinedWarranties]);

  const showWarrantyOut =
    (receipt.kind === 'battery' && batteryWarranty?.state === 'warranty_out') ||
    receipt.kind === 'warranty_claim';
  const showWarrantyExpired =
    receipt.kind === 'battery' && batteryWarranty?.state === 'expired';
  const showChargingReceived =
    (receipt.kind === 'charging' && isChargingTicketDelivered(receipt.data)) ||
    (receipt.kind === 'combined' &&
      combinedChargingReceivedDate !== null &&
      combinedChargingReceivedDate !== undefined);

  const penDashText = isLarge ? '______________' : is58 ? '_________' : '___________';
  const cellPad = isLarge ? 'px-2.5 py-1.5' : is58 ? 'px-1 py-0.5' : 'px-1.5 py-1';
  const bracketArmClass = isLarge ? 'w-3.5 h-3.5' : is58 ? 'w-2.5 h-2.5' : 'w-3 h-3';

  return (
    <div
      className={`bg-white text-slate-950 font-sans w-full ${
        isLarge
          ? 'text-[13.5px] leading-snug'
          : is58
          ? 'text-[9.5px] leading-[1.3]'
          : 'text-[11.5px] leading-[1.35]'
      }`}
    >
      {/* 1. TOP CENTER LOGO ICON ONLY (No duplicate shop name) + EDITABLE SHOP HEADER */}
      <div
        className={`receipt-keep-together flex flex-col items-center text-center ${
          isLarge ? 'pb-3 space-y-0.5' : is58 ? 'pb-1.5 space-y-0.5' : 'pb-2 space-y-0.5'
        }`}
      >
        <ShopBrandLogo
          variant="thermal"
          iconOnly
          size={isLarge ? 'lg' : is58 ? 'sm' : 'md'}
          className="mb-0.5"
        />
        <p
          className={`font-extrabold text-slate-950 font-display tracking-tight break-words ${
            isLarge ? 'text-[19px]' : is58 ? 'text-[11.5px]' : 'text-[14px]'
          }`}
        >
          {shopFullName}
        </p>
        {shopProfile.phone && (
          <p className="font-mono-num font-medium text-slate-950">
            Phone: {shopProfile.phone}
          </p>
        )}
        {shopProfile.mobileNumber && (
          <p className="font-mono-num font-medium text-slate-950">
            Mobile: {shopProfile.mobileNumber}
          </p>
        )}
        {shopEmail && (
          <p className="font-medium text-slate-950 break-all">Email: {shopEmail}</p>
        )}
        {proprietorName && (
          <p className="font-medium text-slate-950">Proprietor: {proprietorName}</p>
        )}
        <p className="font-bold text-slate-950">{servedBy}</p>
      </div>

      {/* 2. BORDERED CUSTOMER DETAILS TABLE */}
      <div className={`receipt-keep-together ${isLarge ? 'mb-3' : is58 ? 'mb-1.5' : 'mb-2'}`}>
        <table className="w-full border-collapse border border-slate-950">
          <tbody>
            {customerTableRows.map((row, idx) => (
              <tr key={row.label} className={idx > 0 ? 'border-t border-slate-950' : ''}>
                <td
                  className={`${cellPad} font-bold text-slate-950 border-r border-slate-950 whitespace-nowrap w-[38%]`}
                >
                  {row.label}
                </td>
                <td
                  className={`${cellPad} font-semibold text-slate-950 break-words ${
                    row.mono ? 'font-mono-num' : ''
                  }`}
                >
                  {row.value}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* 3. PRODUCT DETAILS TABLE (SOLID DARK BLACK HEADER) */}
      <div className={`receipt-keep-together ${isLarge ? 'mb-2.5' : is58 ? 'mb-1.5' : 'mb-2'}`}>
        <table className="w-full border-collapse border border-slate-950">
          <thead>
            <tr className="receipt-dark-header bg-slate-950 text-white">
              <th
                className={`${cellPad} text-left font-bold border-r border-slate-950`}
              >
                {is58 ? 'Product' : 'Product / Battery'}
              </th>
              <th
                className={`${cellPad} text-center font-bold border-r border-slate-950 whitespace-nowrap w-[12%]`}
              >
                Qty
              </th>
              <th
                className={`${cellPad} text-center font-bold border-r border-slate-950 whitespace-nowrap w-[16%]`}
              >
                {receipt.kind === 'charging' ? 'Serial' : 'Warr'}
              </th>
              <th
                className={`${cellPad} text-right font-bold whitespace-nowrap w-[26%]`}
              >
                Amount
              </th>
            </tr>
          </thead>
          <tbody>
            {productRows.map((row, idx) => (
              <tr key={idx} className="border-t border-slate-950 align-top">
                <td className={`${cellPad} font-semibold text-slate-950 border-r border-slate-950 break-words`}>
                  <div>{row.name}</div>
                  {row.sub && (
                    <div className="font-mono-num text-[0.85em] font-medium text-slate-700 print:text-slate-950">
                      {row.sub}
                    </div>
                  )}
                </td>
                <td
                  className={`${cellPad} text-center font-mono-num font-semibold text-slate-950 border-r border-slate-950 whitespace-nowrap`}
                >
                  {row.qty}
                </td>
                <td
                  className={`${cellPad} text-center font-mono-num font-semibold text-slate-950 border-r border-slate-950 whitespace-nowrap`}
                >
                  {row.warr}
                </td>
                <td
                  className={`${cellPad} text-right font-mono-num font-bold text-slate-950 whitespace-nowrap`}
                >
                  {row.amount}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* 4. EXACT FINANCIAL DEDUCTION SUMMARY (Scrap/Bank/Cash EXCLUSIVELY for Battery Selling) */}
      {receipt.kind !== 'warranty_claim' && (
        <div className={`receipt-keep-together ${isLarge ? 'mb-3' : is58 ? 'mb-1.5' : 'mb-2'}`}>
          <table className="w-full border-collapse border border-slate-950">
            <tbody>
              {isBatterySale ? (
                <>
                  <tr>
                    <td className={`${cellPad} font-semibold text-slate-950`}>Subtotal</td>
                    <td
                      className={`${cellPad} text-right font-mono-num font-semibold text-slate-950 whitespace-nowrap`}
                    >
                      {formatReceiptNumber(grossSubtotal)}
                    </td>
                  </tr>
                  <tr className="border-t border-slate-950">
                    <td className={`${cellPad} font-semibold text-slate-950`}>Discount (-)</td>
                    <td
                      className={`${cellPad} text-right font-mono-num font-semibold text-slate-950 whitespace-nowrap`}
                    >
                      {discountAmount > 0 ? `-${formatReceiptNumber(discountAmount)}` : '0.00'}
                    </td>
                  </tr>
                  <tr className="border-t-2 border-slate-950">
                    <td className={`${cellPad} font-extrabold text-slate-950`}>Net Bill Total</td>
                    <td
                      className={`${cellPad} text-right font-mono-num font-extrabold text-slate-950 whitespace-nowrap`}
                    >
                      {formatReceiptNumber(totalValue)} {currency}
                    </td>
                  </tr>
                  <tr className="border-t border-slate-950">
                    <td className={`${cellPad} font-semibold text-slate-950`}>Scrap (-)</td>
                    <td
                      className={`${cellPad} text-right font-mono-num font-semibold text-slate-950 whitespace-nowrap`}
                    >
                      {paidScrap > 0 ? `-${formatReceiptNumber(paidScrap)}` : penDashText}
                    </td>
                  </tr>
                  <tr className="border-t border-slate-950">
                    <td className={`${cellPad} font-semibold text-slate-950`}>Bank (-)</td>
                    <td
                      className={`${cellPad} text-right font-mono-num font-semibold text-slate-950 whitespace-nowrap`}
                    >
                      {paidBank > 0 ? `-${formatReceiptNumber(paidBank)}` : penDashText}
                    </td>
                  </tr>
                  <tr className="border-t border-slate-950">
                    <td className={`${cellPad} font-semibold text-slate-950`}>Cash (-)</td>
                    <td
                      className={`${cellPad} text-right font-mono-num font-semibold text-slate-950 whitespace-nowrap`}
                    >
                      {paidCash > 0 ? `-${formatReceiptNumber(paidCash)}` : penDashText}
                    </td>
                  </tr>
                  <tr className="receipt-dark-header bg-slate-950 text-white border-t-2 border-slate-950">
                    <td className={`${cellPad} font-extrabold uppercase tracking-wide`}>
                      {hasAnyPayment && rawRemaining < 0 ? 'CHANGE RETURN' : 'REMAINING AMOUNT'}
                    </td>
                    <td
                      className={`${cellPad} text-right font-mono-num font-extrabold whitespace-nowrap`}
                    >
                      {!hasAnyPayment
                        ? penDashText
                        : rawRemaining > 0
                        ? `${formatReceiptNumber(rawRemaining)} ${currency}`
                        : rawRemaining === 0
                        ? `0.00 ${currency} (PAID)`
                        : `${formatReceiptNumber(Math.abs(rawRemaining))} ${currency}`}
                    </td>
                  </tr>
                </>
              ) : (
                <>
                  {receipt.kind === 'combined' && discountAmount > 0 && (
                    <>
                      <tr>
                        <td className={`${cellPad} font-semibold text-slate-950`}>Subtotal</td>
                        <td
                          className={`${cellPad} text-right font-mono-num font-semibold text-slate-950 whitespace-nowrap`}
                        >
                          {formatReceiptNumber(grossSubtotal)}
                        </td>
                      </tr>
                      <tr className="border-t border-slate-950">
                        <td className={`${cellPad} font-semibold text-slate-950`}>Discount (-)</td>
                        <td
                          className={`${cellPad} text-right font-mono-num font-semibold text-slate-950 whitespace-nowrap`}
                        >
                          -{formatReceiptNumber(discountAmount)}
                        </td>
                      </tr>
                    </>
                  )}
                  <tr className="receipt-dark-header bg-slate-950 text-white border-t border-slate-950">
                    <td className={`${cellPad} font-extrabold uppercase tracking-wide`}>
                      {receipt.kind === 'return' ? 'REFUND AMOUNT' : 'TOTAL AMOUNT'}
                    </td>
                    <td
                      className={`${cellPad} text-right font-mono-num font-extrabold whitespace-nowrap`}
                    >
                      {formatReceiptNumber(totalValue)} {currency}
                    </td>
                  </tr>
                </>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* 5. CONDITIONAL STAMPS (Only Shown When Active) */}
      {showWarrantyOut && (
        <div className="receipt-keep-together my-2 flex justify-center">
          <div className="border-2 border-red-700 print:border-slate-950 px-3 py-1 bg-red-50 print:bg-white text-center">
            <p
              className={`inline-flex items-center justify-center gap-1 font-black uppercase tracking-[0.14em] text-red-700 print:text-slate-950 font-display ${
                is58 ? 'text-[10.5px]' : 'text-xs'
              }`}
            >
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
              <span>WARRANTY OUT</span>
            </p>
            <p className="font-mono-num font-bold text-[9px] text-red-900 print:text-slate-950 uppercase break-words">
              {receipt.kind === 'warranty_claim'
                ? `${formatDateDisplay(receipt.data.claimDate)} · ${receipt.data.diagnosticFault}`
                : `${
                    receipt.data.warrantyClaimedDate
                      ? formatDateDisplay(receipt.data.warrantyClaimedDate)
                      : 'CLAIMED'
                  }${
                    receipt.data.warrantyClaimReason
                      ? ` · ${receipt.data.warrantyClaimReason}`
                      : ''
                  }`}
            </p>
          </div>
        </div>
      )}

      {showWarrantyExpired && (
        <div className="receipt-keep-together my-2 flex justify-center">
          <div className="border border-amber-700 print:border-slate-950 px-2.5 py-1 bg-amber-50 print:bg-white text-center">
            <p className="inline-flex items-center justify-center gap-1 text-[9.5px] font-black uppercase tracking-wider text-amber-900 print:text-slate-950">
              <AlertTriangle className="w-3 h-3 shrink-0" />
              <span>
                WARRANTY EXPIRED
                {batteryWarranty?.expiryDate
                  ? ` (${formatDateDisplay(batteryWarranty.expiryDate)})`
                  : ''}
              </span>
            </p>
          </div>
        </div>
      )}

      {showChargingReceived && (
        <div className="receipt-keep-together my-2 flex justify-center">
          <div className="border-2 border-emerald-700 print:border-slate-950 px-3 py-1 bg-emerald-50 print:bg-white text-center">
            <p
              className={`inline-flex items-center justify-center gap-1 font-black uppercase tracking-[0.14em] text-emerald-800 print:text-slate-950 font-display ${
                is58 ? 'text-[10.5px]' : 'text-xs'
              }`}
            >
              <Stamp className="w-3.5 h-3.5 shrink-0" />
              <span>RECEIVED</span>
            </p>
            {receipt.kind === 'charging' && receipt.data.deliveredDate && (
              <p className="font-mono-num font-bold text-[9px] text-emerald-900 print:text-slate-950 uppercase">
                {formatDateDisplay(receipt.data.deliveredDate)}
              </p>
            )}
            {receipt.kind === 'combined' && combinedChargingReceivedDate && (
              <p className="font-mono-num font-bold text-[9px] text-emerald-900 print:text-slate-950 uppercase">
                {formatDateDisplay(combinedChargingReceivedDate)}
              </p>
            )}
          </div>
        </div>
      )}

      {/* 6. ENGLISH SHOP TERMS & CONDITIONS */}
      <div
        className={`receipt-keep-together border-t border-dashed border-slate-950 ${
          isLarge
            ? 'pt-2.5 pb-2.5 text-[11.5px] leading-snug'
            : is58
            ? 'pt-1.5 pb-1.5 text-[8.2px] leading-[1.3]'
            : 'pt-2 pb-2 text-[9.8px] leading-[1.35]'
        }`}
      >
        <p className="font-extrabold uppercase tracking-wider text-slate-950 mb-1">
          Terms &amp; Conditions:
        </p>
        <ul className="space-y-0.5 text-slate-950 font-medium list-none p-0 m-0">
          {receiptConditions.map((cond, idx) => (
            <li key={idx} className="flex items-start gap-1 break-words">
              <span className="shrink-0 font-bold">•</span>
              <span>{cond}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* 7. COMPACT, CRISP, CORNER-BRACKET FRAMED SCANNABLE QR CODE */}
      <div
        className={`receipt-keep-together flex flex-col items-center justify-center ${
          isLarge ? 'pt-2 pb-1' : is58 ? 'pt-1.5 pb-0.5' : 'pt-2 pb-1'
        }`}
      >
        <div
          className={`relative inline-flex items-center justify-center bg-white ${
            isLarge ? 'p-2' : is58 ? 'p-1.5' : 'p-1.5'
          }`}
        >
          {/* 4 Sleek Scanner Corner L-Brackets */}
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute top-0 left-0 ${bracketArmClass} border-t-[2.5px] border-l-[2.5px] border-slate-950 rounded-tl-[2px]`}
          />
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute top-0 right-0 ${bracketArmClass} border-t-[2.5px] border-r-[2.5px] border-slate-950 rounded-tr-[2px]`}
          />
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute bottom-0 left-0 ${bracketArmClass} border-b-[2.5px] border-l-[2.5px] border-slate-950 rounded-bl-[2px]`}
          />
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute bottom-0 right-0 ${bracketArmClass} border-b-[2.5px] border-r-[2.5px] border-slate-950 rounded-br-[2px]`}
          />

          <QRCodeSVG
            value={qrValue}
            size={qrSize}
            level={qrLevel}
            marginSize={2}
            bgColor="#FFFFFF"
            fgColor="#000000"
            shapeRendering="crispEdges"
            className="block aspect-square"
          />
        </div>

        <p
          className={`font-mono-num font-bold text-slate-950 mt-1.5 ${
            isLarge ? 'text-[12px]' : is58 ? 'text-[8.5px]' : 'text-[10px]'
          }`}
        >
          Order {receiptNo}
        </p>
        <p
          className={`font-medium text-slate-700 print:text-slate-950 ${
            isLarge ? 'text-[10.5px]' : is58 ? 'text-[7.5px]' : 'text-[8.8px]'
          }`}
        >
          Scan QR to verify bill record
        </p>
      </div>
      {shopProfile.address && (
        <p
          className={`receipt-keep-together border-t border-dashed border-slate-400 pt-1.5 mt-1 text-center font-medium text-slate-700 print:text-slate-950 break-words ${
            isLarge ? 'text-[10.5px]' : is58 ? 'text-[7.5px]' : 'text-[8.8px]'
          }`}
        >
          {shopProfile.address}
        </p>
      )}
    </div>
  );
});

export function ReceiptModal() {
  const {
    activeReceipt,
    autoPrintReceipt,
    receiptInitialTab,
    setActiveReceipt,
    clearAutoPrint,
    clearReceiptInitialTab,
    shopProfile,
    sales,
    chargingTickets,
    combinedBills,
    deliverChargingTicket,
    undoChargingBatteryHandover,
    deliverCombinedBillCharging,
    notify,
    logActivity,
  } = useShop();

  const [paperSize, setPaperSize] = useState<PrintPaperSize>(getSavedPaperSize);
  const [instantPrintOnSave, setInstantPrintOnSave] = useState<boolean>(isInstantPrintEnabled);
  const [pendingPngExport, setPendingPngExport] = useState(false);
  const [whatsappOpen, setWhatsappOpen] = useState(false);
  const [whatsappPhone, setWhatsappPhone] = useState('');
  const [whatsappTarget, setWhatsappTarget] = useState<'web' | 'app'>(getSavedWhatsAppTarget);
  const [waPreviewDataUrl, setWaPreviewDataUrl] = useState('');
  const [waImageCopied, setWaImageCopied] = useState(false);
  const [waImageBusy, setWaImageBusy] = useState(false);
  const [chargingPaymentChoices, setChargingPaymentChoices] = useState<
    Record<string, 'paid' | 'pending'>
  >({});
  const [undoingBatteryId, setUndoingBatteryId] = useState<string | null>(null);
  const [receivingBatteryId, setReceivingBatteryId] = useState<string | null>(null);

  const hiddenQrCanvasRef = useRef<HTMLDivElement | null>(null);
  const printPortalRef = useRef<HTMLDivElement | null>(null);
  const printingLockRef = useRef(false);
  const lastAutoPrintedKeyRef = useRef<string | null>(null);
  const undoHandoverLockRef = useRef(false);
  const receiveHandoverLockRef = useRef(false);

  const handleSelectPaperSize = (size: PrintPaperSize) => {
    setPaperSize(size);
    try {
      localStorage.setItem(PRINT_SIZE_STORAGE_KEY, size);
    } catch {
      // Ignore storage errors
    }
  };

  const handleSelectWhatsAppTarget = (target: 'web' | 'app') => {
    setWhatsappTarget(target);
    try {
      localStorage.setItem(WHATSAPP_TARGET_STORAGE_KEY, target);
    } catch {
      // Ignore storage errors
    }
  };

  const handleToggleInstantPrint = () => {
    setInstantPrintOnSave((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(INSTANT_PRINT_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  // Always reflect live charging & battery warranty status (RECEIVED / WARRANTY OUT stamps) from Firestore
  const liveReceipt: ReceiptData | null = useMemo(() => {
    if (!activeReceipt) return null;
    if (activeReceipt.kind === 'combined') {
      const latest = combinedBills.find((b) => b.id === activeReceipt.data.id);
      if (latest) {
        return { kind: 'combined', data: latest };
      }
    }
    if (activeReceipt.kind === 'charging') {
      const latest = chargingTickets.find((t) => t.id === activeReceipt.data.id);
      if (latest) {
        return { kind: 'charging', data: latest };
      }
    }
    if (activeReceipt.kind === 'battery') {
      const latest = sales.find((s) => s.id === activeReceipt.data.id);
      if (latest) {
        return { kind: 'battery', data: latest };
      }
    }
    return activeReceipt;
  }, [activeReceipt, combinedBills, chargingTickets, sales]);

  const qrUrl = useMemo(() => {
    if (!liveReceipt || !shopProfile) return '';
    return encodeBillToUrl(liveReceipt, shopProfile);
  }, [liveReceipt, shopProfile]);

  const receiptIdentityKey = liveReceipt
    ? `${liveReceipt.kind}:${liveReceipt.data.id}`
    : '';

  useEffect(() => {
    if (!liveReceipt || !shopProfile) return;
    const customerPhone =
      'mobileNumber' in liveReceipt.data ? liveReceipt.data.mobileNumber || '' : '';
    setWhatsappPhone(customerPhone);
    setWhatsappOpen(receiptInitialTab === 'whatsapp');
    setWaImageCopied(false);
    setWaPreviewDataUrl('');
    if (receiptInitialTab === 'whatsapp') {
      clearReceiptInitialTab();
    }
  }, [receiptIdentityKey, receiptInitialTab, clearReceiptInitialTab, liveReceipt, shopProfile]);

  useEffect(() => {
    if (!whatsappOpen || !liveReceipt || !shopProfile) return;
    const raf = requestAnimationFrame(() => {
      const payload = buildPublicBillPayload(liveReceipt, shopProfile);
      const qrCanvas = hiddenQrCanvasRef.current?.querySelector('canvas') || null;
      const preview = renderBillToPngDataUrl(payload, qrCanvas);
      if (preview) setWaPreviewDataUrl(preview);
    });
    return () => cancelAnimationFrame(raf);
  }, [whatsappOpen, liveReceipt, shopProfile]);

  const liveReceiptNo = liveReceipt ? getReceiptNumber(liveReceipt) : '';

  const normalizedWaPhone = useMemo(
    () => normalizeWhatsAppPhone(whatsappPhone),
    [whatsappPhone]
  );

  const whatsappWebUrl = useMemo(
    () => buildWhatsAppWebUrl(whatsappPhone),
    [whatsappPhone]
  );
  const whatsappAppUrl = useMemo(
    () => buildWhatsAppShareUrl(whatsappPhone),
    [whatsappPhone]
  );
  const activeWhatsAppChatUrl = whatsappTarget === 'app' ? whatsappAppUrl : whatsappWebUrl;

  /**
   * Synchronize @page print dimensions synchronously from the exact measured height of the
   * off-screen thermal print portal. Guarantees continuous roll printers (58mm / 80mm) receive
   * ONE exact-length receipt without page breaks or paper waste.
   */
  const syncDynamicPrintPageStyle = useCallback((size: PrintPaperSize) => {
    if (typeof document === 'undefined') return;
    let styleEl = document.getElementById(DYNAMIC_PAGE_STYLE_ID) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = DYNAMIC_PAGE_STYLE_ID;
      document.head.appendChild(styleEl);
    }

    if (size === 'large') {
      const portalEl = printPortalRef.current;
      const measuredPx = portalEl
        ? Math.max(portalEl.scrollHeight, portalEl.getBoundingClientRect().height)
        : 0;
      const measuredHeightMm = measuredPx * PX_TO_MM;
      const fitScale = measuredHeightMm > 0 ? Math.min(1, 281 / measuredHeightMm) : 1;
      styleEl.textContent = `@media print { @page { size: A4 portrait; margin: 0mm; } #thermal-print-portal.thermal-large { zoom: ${fitScale}; } }`;
      return;
    }

    const rollWidthMm = size === '58mm' ? 58 : size === '88mm' ? 88 : 80;
    const portalEl = printPortalRef.current;
    const measuredPx = portalEl
      ? Math.max(portalEl.scrollHeight, portalEl.getBoundingClientRect().height)
      : 0;
    // Exact CSS px -> mm + 6mm bottom cutter margin so short compact bills waste zero paper
    const exactHeightMm =
      measuredPx > 0 ? Math.max(66, Math.ceil(measuredPx * PX_TO_MM) + 6) : 120;

    styleEl.textContent = `@media print { @page { size: ${rollWidthMm}mm ${exactHeightMm}mm; margin: 0mm; } }`;
  }, []);

  // Keep dynamic @page dimensions synced immediately before paint whenever content or size changes
  useLayoutEffect(() => {
    if (!liveReceipt || !shopProfile) return;
    syncDynamicPrintPageStyle(paperSize);
  }, [liveReceipt, shopProfile, paperSize, syncDynamicPrintPageStyle]);

  // Clean up dynamic @page style when ReceiptModal closes so other views print normally
  useEffect(() => {
    if (liveReceipt) return;
    lastAutoPrintedKeyRef.current = null;
    setPendingPngExport(false);
    const existing = document.getElementById(DYNAMIC_PAGE_STYLE_ID);
    if (existing) {
      existing.remove();
    }
  }, [liveReceipt]);

  useEffect(() => {
    return () => {
      const existing = document.getElementById(DYNAMIC_PAGE_STYLE_ID);
      if (existing) {
        existing.remove();
      }
    };
  }, []);

  // Zero-lag single-fire print helper: measures & invokes window.print() immediately
  const triggerPrintOnce = useCallback(() => {
    if (printingLockRef.current) return;
    printingLockRef.current = true;
    syncDynamicPrintPageStyle(paperSize);

    if (liveReceipt) {
      const kindLabel =
        liveReceipt.kind === 'combined'
          ? 'Combined POS'
          : liveReceipt.kind === 'battery'
          ? 'Battery Sale'
          : liveReceipt.kind === 'charging'
          ? 'Charging'
          : liveReceipt.kind === 'terminal'
          ? 'Terminal Sale'
          : liveReceipt.kind === 'return'
          ? 'Return'
          : liveReceipt.kind === 'warranty_claim'
          ? 'Warranty Claim'
          : 'Tehzab';
      const sizeLabel = paperSize === 'large' ? 'A4' : paperSize;
      void logActivity({
        category: 'print',
        action: 'bill_print',
        title: `Bill Printed (${sizeLabel})`,
        detail: `${kindLabel} bill for ${liveReceipt.data.customerName} printed on ${sizeLabel} layout.`,
        refNo: liveReceiptNo,
      });
    }

    const releaseLock = () => {
      printingLockRef.current = false;
    };

    window.addEventListener('afterprint', releaseLock, { once: true });
    window.setTimeout(releaseLock, 900);

    // Invoke browser print dialog directly with zero artificial animation-frame delay
    window.print();
  }, [paperSize, syncDynamicPrintPageStyle, liveReceipt, logActivity]);

  // Instant auto-print after single paint frame when triggered from Print buttons or Auto-Print mode
  useEffect(() => {
    if (!liveReceipt || !autoPrintReceipt) return;
    const printKey = `${liveReceipt.kind}:${liveReceipt.data.id}:${liveReceiptNo}`;
    if (lastAutoPrintedKeyRef.current === printKey) return;
    lastAutoPrintedKeyRef.current = printKey;

    const raf = requestAnimationFrame(() => {
      clearAutoPrint();
      triggerPrintOnce();
    });
    return () => cancelAnimationFrame(raf);
  }, [liveReceipt, autoPrintReceipt, clearAutoPrint, triggerPrintOnce]);

  // Lazy PNG bill export: only mounts the hidden 360px QRCodeCanvas when user clicks "Save Img"
  useEffect(() => {
    if (!pendingPngExport || !liveReceipt || !shopProfile) return;
    const raf = requestAnimationFrame(() => {
      try {
        const payload = buildPublicBillPayload(liveReceipt, shopProfile);
        const qrCanvas = hiddenQrCanvasRef.current?.querySelector('canvas') || null;
        const pngUrl = renderBillToPngDataUrl(payload, qrCanvas);
        if (pngUrl) {
          const link = document.createElement('a');
          link.href = pngUrl;
          link.download = `${(shopProfile.shopName || 'Al-Makka-Battery').replace(/[^a-z0-9]+/gi, '-')}-${liveReceiptNo}.png`;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
        }
      } finally {
        setPendingPngExport(false);
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [pendingPngExport, liveReceipt, shopProfile]);

  const logWhatsAppSend = useCallback(
    (channel: string) => {
      if (!liveReceipt) return;
      const rNo = getReceiptNumber(liveReceipt);
      void logActivity({
        category: 'print',
        action: 'bill_whatsapp',
        title: `Bill Shared via ${channel}`,
        detail: `Bill ${rNo} for ${liveReceipt.data.customerName}${
          normalizedWaPhone ? ` (+${normalizedWaPhone})` : ''
        } opened in ${channel}.`,
        refNo: rNo,
      });
    },
    [liveReceipt, normalizedWaPhone, logActivity]
  );

  const openWhatsAppChatTarget = useCallback(
    (url: string) => {
      if (whatsappTarget === 'app') {
        window.location.href = url;
      } else {
        window.open(url, '_blank', 'noopener,noreferrer');
      }
    },
    [whatsappTarget]
  );

  const triggerPngFileDownload = useCallback(
    (dataUrl: string, receiptNo: string, shopName?: string) => {
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `${(shopName || 'Al-Makka-Battery').replace(/[^a-z0-9]+/gi, '-')}-${receiptNo}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    },
    []
  );

  const handleSendImageOnWhatsApp = async () => {
    if (!liveReceipt || !shopProfile || waImageBusy) return;
    setWaImageBusy(true);
    try {
      const payload = buildPublicBillPayload(liveReceipt, shopProfile);
      const qrCanvas = hiddenQrCanvasRef.current?.querySelector('canvas') || null;
      const rNo = getReceiptNumber(liveReceipt);
      const blob = await renderBillToPngBlob(payload, qrCanvas);

      if (
        blob &&
        typeof ClipboardItem !== 'undefined' &&
        navigator.clipboard &&
        typeof navigator.clipboard.write === 'function'
      ) {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        setWaImageCopied(true);
        window.setTimeout(() => setWaImageCopied(false), 4000);
        notify(
          'success',
          'Bill image (with QR) copied! Paste (Ctrl+V) in the WhatsApp chat and press Enter.'
        );
      } else {
        const pngUrl = renderBillToPngDataUrl(payload, qrCanvas);
        if (pngUrl) triggerPngFileDownload(pngUrl, rNo, shopProfile.shopName);
        notify('info', 'Bill PNG image downloaded — attach it in the WhatsApp chat.');
      }

      logWhatsAppSend(whatsappTarget === 'app' ? 'WhatsApp App (Image)' : 'WhatsApp Web (Image)');
      openWhatsAppChatTarget(activeWhatsAppChatUrl);
    } catch {
      const payload = buildPublicBillPayload(liveReceipt, shopProfile);
      const qrCanvas = hiddenQrCanvasRef.current?.querySelector('canvas') || null;
      const pngUrl = renderBillToPngDataUrl(payload, qrCanvas);
      if (pngUrl) triggerPngFileDownload(pngUrl, getReceiptNumber(liveReceipt), shopProfile.shopName);
      notify('info', 'Bill PNG image downloaded — attach it in the WhatsApp chat.');
      logWhatsAppSend(whatsappTarget === 'app' ? 'WhatsApp App (PNG)' : 'WhatsApp Web (PNG)');
      openWhatsAppChatTarget(activeWhatsAppChatUrl);
    } finally {
      setWaImageBusy(false);
    }
  };

  const handleDownloadAndOpenWhatsApp = () => {
    if (!liveReceipt || !shopProfile) return;
    const payload = buildPublicBillPayload(liveReceipt, shopProfile);
    const qrCanvas = hiddenQrCanvasRef.current?.querySelector('canvas') || null;
    const pngUrl = renderBillToPngDataUrl(payload, qrCanvas);
    if (pngUrl) {
      triggerPngFileDownload(pngUrl, getReceiptNumber(liveReceipt), shopProfile.shopName);
      notify('success', 'Bill PNG downloaded — drag or attach the image in WhatsApp.');
    }
    logWhatsAppSend('WhatsApp PNG Download');
    openWhatsAppChatTarget(activeWhatsAppChatUrl);
  };

  const handleNativeShareBillImage = async () => {
    if (!liveReceipt || !shopProfile || waImageBusy) return;
    setWaImageBusy(true);
    try {
      const payload = buildPublicBillPayload(liveReceipt, shopProfile);
      const qrCanvas = hiddenQrCanvasRef.current?.querySelector('canvas') || null;
      const blob = await renderBillToPngBlob(payload, qrCanvas);
      const rNo = getReceiptNumber(liveReceipt);
      if (blob && typeof File !== 'undefined' && typeof navigator.share === 'function') {
        const file = new File(
          [blob],
          `${(shopProfile.shopName || 'Al-Makkah-Battery').replace(/[^a-z0-9]+/gi, '-')}-${rNo}.png`,
          { type: 'image/png' }
        );
        const navWithCanShare = navigator as Navigator & {
          canShare?: (data: ShareData) => boolean;
        };
        if (!navWithCanShare.canShare || navWithCanShare.canShare({ files: [file] })) {
          await navigator.share({
            title: `${resolveReceiptShopName(shopProfile.shopName)} — Bill ${rNo}`,
            files: [file],
          });
          logWhatsAppSend('Direct Image Share');
          return;
        }
      }
      await handleSendImageOnWhatsApp();
    } catch {
      // User cancelled share sheet
    } finally {
      setWaImageBusy(false);
    }
  };

  // Fast keyboard shortcuts: Enter = Print Immediately, Esc = Close
  useEffect(() => {
    if (!liveReceipt) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setActiveReceipt(null);
      } else if (e.key === 'Enter' && !e.shiftKey) {
        const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
        if (activeTag === 'BUTTON' || activeTag === 'A' || activeTag === 'INPUT') {
          return;
        }
        e.preventDefault();
        triggerPrintOnce();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [liveReceipt, setActiveReceipt, triggerPrintOnce]);

  const combinedLinkedCharging = useMemo(() => {
    if (!liveReceipt || liveReceipt.kind !== 'combined') return [];
    return liveReceipt.data.items
      .filter((it) => it.category === 'charging')
      .map(
        (it) =>
          chargingTickets.find((t) => it.linkedDocId && t.id === it.linkedDocId) ||
          chargingTickets.find(
            (t) =>
              it.linkedReceiptNo &&
              t.receiptNo.toLowerCase() === it.linkedReceiptNo.toLowerCase()
          )
      )
      .filter((t): t is NonNullable<typeof t> => Boolean(t));
  }, [liveReceipt, chargingTickets]);

  const combinedHasPendingCharging =
    liveReceipt?.kind === 'combined' &&
    combinedLinkedCharging.some((t) => !isChargingTicketDelivered(t));
  const combinedAllChargingReceived =
    liveReceipt?.kind === 'combined' &&
    combinedLinkedCharging.length > 0 &&
    !combinedHasPendingCharging;
  const combinedChargingReceivedDate = combinedAllChargingReceived
    ? combinedLinkedCharging
        .map((t) => t.deliveredDate)
        .filter(Boolean)
        .sort()
        .slice(-1)[0] || ''
    : null;

  const chargingTicketId =
    liveReceipt?.kind === 'charging' ? liveReceipt.data.id : '';
  useEffect(() => {
    if (liveReceipt?.kind !== 'charging') return;
    setChargingPaymentChoices(
      Object.fromEntries(
        resolveChargingBatteries(liveReceipt.data).map((battery) => [
          battery.id,
          battery.paymentStatus,
        ])
      )
    );
  }, [chargingTicketId]);

  if (!liveReceipt || !shopProfile) return null;

  const chargingHandover =
    liveReceipt.kind === 'charging' ? getChargingHandoverSummary(liveReceipt.data) : null;
  const isChargingReceived =
    (chargingHandover?.isComplete ?? false) || combinedAllChargingReceived;
  const isChargingPartial =
    !!chargingHandover &&
    chargingHandover.receivedCount > 0 &&
    !chargingHandover.isComplete;
  const hasPendingCharging =
    (!!chargingHandover && !chargingHandover.isComplete) || combinedHasPendingCharging;
  const isChargingNotReceived =
    (!!chargingHandover && chargingHandover.receivedCount === 0) || combinedHasPendingCharging;
  const chargingRows =
    liveReceipt.kind === 'charging' ? resolveChargingBatteries(liveReceipt.data) : [];
  const handleUndoReceivedBattery = async (batteryId: string) => {
    if (
      liveReceipt.kind !== 'charging' ||
      undoHandoverLockRef.current
    ) {
      return;
    }
    if (
      !window.confirm(
        'Are you sure you want to mark this battery as Unreceived? Its previous handover status will be reversed.'
      )
    ) {
      return;
    }

    undoHandoverLockRef.current = true;
    setUndoingBatteryId(batteryId);
    try {
      await undoChargingBatteryHandover(liveReceipt.data.id, batteryId);
    } finally {
      undoHandoverLockRef.current = false;
      setUndoingBatteryId(null);
    }
  };
  const handleReceiveBattery = async (batteryId: string, status: 'paid' | 'pending') => {
    if (liveReceipt.kind !== 'charging' || receiveHandoverLockRef.current) return;
    receiveHandoverLockRef.current = true;
    setReceivingBatteryId(batteryId);
    try {
      await deliverChargingTicket(liveReceipt.data.id, batteryId, status);
    } finally {
      receiveHandoverLockRef.current = false;
      setReceivingBatteryId(null);
    }
  };
  const liveBatteryWarranty =
    liveReceipt.kind === 'battery' ? evaluateBatteryWarranty(liveReceipt.data) : null;
  const isWarrantyOut =
    liveReceipt.kind === 'warranty_claim' || liveBatteryWarranty?.state === 'warranty_out';
  const isWarrantyExpired = liveBatteryWarranty?.state === 'expired';

  const portalSizeClass =
    paperSize === 'large'
      ? 'thermal-large'
      : paperSize === '58mm'
      ? 'thermal-58mm'
      : paperSize === '88mm'
      ? 'thermal-88mm'
      : 'thermal-80mm';

  return (
    <>
      {/* On-demand High-Res Ultra-Fast Version 1 QR Canvas (Mounted when WhatsApp panel or Save Img is active) */}
      {(pendingPngExport || whatsappOpen) && (
        <div ref={hiddenQrCanvasRef} className="hidden" aria-hidden="true">
          <QRCodeCanvas
            value={liveReceiptNo.trim().toUpperCase()}
            size={360}
            level={liveReceiptNo.trim().length <= 20 ? 'M' : 'L'}
            marginSize={2}
            bgColor="#FFFFFF"
            fgColor="#000000"
          />
        </div>
      )}

      {/* On-screen Interactive Preview Modal */}
      <div
        className="no-print fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
        role="dialog"
        aria-modal="true"
        aria-label="Customer Receipt"
      >
        <div className="bg-white border border-slate-200 rounded-xl w-full max-w-[600px] shadow-2xl overflow-hidden my-auto">
          {/* Top Action Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 py-2.5 sm:py-3 border-b border-slate-200 bg-slate-50">
            <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold text-slate-900">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                {paperSize === 'large'
                  ? 'Compact A4 Bill'
                  : `${paperSize} Compact Bill`}
              </span>
              {isChargingReceived && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 border-2 border-emerald-700 bg-emerald-50 text-emerald-800 text-[10px] font-black uppercase tracking-wider rounded">
                  <Stamp className="w-3 h-3" />
                  RECEIVED
                </span>
              )}
              {isChargingNotReceived && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 border border-red-300 bg-red-50 text-red-700 text-[10px] font-extrabold uppercase tracking-wider rounded">
                  <Clock className="w-3 h-3" />
                  NOT RECEIVED
                </span>
              )}
              {isChargingPartial && chargingHandover && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 border border-amber-400 bg-amber-50 text-amber-800 text-[10px] font-extrabold uppercase tracking-wider rounded">
                  PARTIAL · {chargingHandover.receivedCount}/{chargingHandover.totalCount}
                </span>
              )}
              {isWarrantyOut && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 border-2 border-red-700 bg-red-50 text-red-700 text-[10px] font-black uppercase tracking-wider rounded">
                  <ShieldAlert className="w-3 h-3" />
                  WARRANTY OUT
                </span>
              )}
              {isWarrantyExpired && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 border border-amber-500 bg-amber-50 text-amber-900 text-[10px] font-extrabold uppercase tracking-wider rounded">
                  <AlertTriangle className="w-3 h-3" />
                  EXPIRED
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <div
                className="inline-flex items-center p-0.5 bg-slate-200/80 rounded-md text-[11px]"
                role="group"
                aria-label="Paper size"
              >
                {(
                  [
                    { id: '58mm', label: '58mm' },
                    { id: '80mm', label: '80mm' },
                    { id: '88mm', label: '88mm' },
                    { id: 'large', label: 'A4' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleSelectPaperSize(opt.id)}
                    className={`px-2.5 py-1 rounded font-mono-num font-semibold transition-colors cursor-pointer ${
                      paperSize === opt.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={handleToggleInstantPrint}
                title="Automatically trigger print dialog immediately after saving any new bill"
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-bold border rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  instantPrintOnSave
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                    : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                }`}
              >
                <Zap className="w-3 h-3" />
                Auto-Print: {instantPrintOnSave ? 'ON' : 'OFF'}
              </button>

              <button
                type="button"
                disabled={pendingPngExport}
                onClick={() => setPendingPngExport(true)}
                title="Download Bill as PNG Image"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
              >
                <Download className="w-3.5 h-3.5" />
                Save Img
              </button>

              <button
                type="button"
                onClick={triggerPrintOnce}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Print Bill
              </button>

              <button
                type="button"
                onClick={() => setWhatsappOpen((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  whatsappOpen
                    ? 'bg-emerald-800 text-white ring-2 ring-emerald-300'
                    : 'bg-emerald-700 text-white hover:bg-emerald-800'
                }`}
              >
                <MessageCircle className="w-3.5 h-3.5" />
                Send WhatsApp
              </button>

              <button
                type="button"
                onClick={() => setActiveReceipt(null)}
                aria-label="Close receipt"
                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Interactive Image-Only WhatsApp Bill Sender Panel */}
          {whatsappOpen && (
            <div className="px-3 sm:px-4 py-3 bg-emerald-50/90 border-b border-emerald-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="w-7 h-7 rounded-lg bg-emerald-700 text-white flex items-center justify-center shrink-0">
                    <ImageIcon className="w-4 h-4" />
                  </span>
                  <div>
                    <p className="text-xs font-extrabold text-emerald-950">
                      Send Bill Image (with QR Code) on WhatsApp
                    </p>
                    <p className="text-[11px] text-emerald-800">
                      {normalizedWaPhone
                        ? `Chat: +${normalizedWaPhone} · No text bill, sends crisp PNG image`
                        : 'Enter customer WhatsApp number (or leave blank to pick contact)'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <div
                    className="inline-flex items-center p-0.5 bg-emerald-100 border border-emerald-200 rounded-md text-[11px]"
                    role="group"
                    aria-label="WhatsApp target"
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectWhatsAppTarget('web')}
                      className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                        whatsappTarget === 'web'
                          ? 'bg-white text-emerald-900 shadow-xs'
                          : 'text-emerald-800'
                      }`}
                    >
                      WhatsApp Web
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectWhatsAppTarget('app')}
                      className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                        whatsappTarget === 'app'
                          ? 'bg-white text-emerald-900 shadow-xs'
                          : 'text-emerald-800'
                      }`}
                    >
                      Desktop App
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setWhatsappOpen(false)}
                    className="text-[11px] font-semibold text-emerald-800 hover:text-emerald-950 px-2 py-1 rounded hover:bg-emerald-100 cursor-pointer"
                  >
                    Hide
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                <div className="sm:col-span-4 flex justify-center">
                  {waPreviewDataUrl ? (
                    <div className="bg-white border border-emerald-200 rounded-lg p-1.5 shadow-xs max-h-36 overflow-hidden">
                      <img
                        src={waPreviewDataUrl}
                        alt={`Bill ${liveReceiptNo} PNG Preview`}
                        className="h-32 w-auto object-contain mx-auto block"
                      />
                    </div>
                  ) : (
                    <div className="w-28 h-32 rounded-lg border border-dashed border-emerald-300 bg-white flex items-center justify-center text-[11px] text-emerald-700 text-center px-2">
                      Preparing PNG Image...
                    </div>
                  )}
                </div>

                <div className="sm:col-span-8 space-y-2.5">
                  <div>
                    <label className="block text-[10px] font-bold uppercase tracking-wider text-emerald-900 mb-1">
                      Customer WhatsApp No.
                    </label>
                    <div className="relative">
                      <Smartphone className="w-3.5 h-3.5 text-emerald-700 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="tel"
                        value={whatsappPhone}
                        onChange={(e) => setWhatsappPhone(e.target.value)}
                        placeholder="0300-1234567"
                        className="w-full h-9 pl-8 pr-2.5 text-xs font-mono-num font-semibold text-slate-900 bg-white border border-emerald-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/25"
                      />
                    </div>
                  </div>

                  <p className="text-[11px] text-emerald-900 leading-snug bg-white/80 border border-emerald-200 rounded-lg px-2.5 py-1.5">
                    Click below to copy the <strong>Bill PNG Image (with QR)</strong> and open the
                    customer&apos;s WhatsApp chat — then just press{' '}
                    <kbd className="px-1 py-0.5 bg-emerald-100 rounded font-mono-num font-bold">
                      Ctrl+V
                    </kbd>{' '}
                    &amp; Send!
                  </p>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={waImageBusy}
                      onClick={() => void handleSendImageOnWhatsApp()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
                    >
                      {waImageCopied ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <MessageCircle className="w-3.5 h-3.5" />
                      )}
                      {waImageCopied
                        ? 'Image Copied — Paste in Chat!'
                        : 'Send Bill Image on WhatsApp'}
                    </button>

                    <button
                      type="button"
                      onClick={handleDownloadAndOpenWhatsApp}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-emerald-900 bg-white border border-emerald-300 hover:bg-emerald-100 rounded-lg transition-colors cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download PNG &amp; Open Chat
                    </button>

                    {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
                      <button
                        type="button"
                        disabled={waImageBusy}
                        onClick={() => void handleNativeShareBillImage()}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-blue-800 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                        Share Image
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Paper Preview Area (Matches the selected thermal-roll or A4 paper width) */}
          <div className="p-3 sm:p-4 bg-slate-100/85 flex justify-center max-h-[68vh] sm:max-h-[74vh] overflow-y-auto">
            <div
              className={`bg-white border border-slate-300 shadow-sm ${
                paperSize === 'large'
                  ? 'w-full max-w-[490px] p-4 sm:p-5'
                  : paperSize === '58mm'
                  ? 'w-[220px] px-4 py-3'
                  : paperSize === '88mm'
                  ? 'w-[333px] max-w-full px-4 py-3.5'
                  : 'w-[302px] max-w-full px-4 py-3.5'
              }`}
            >
              <ReceiptPaperBody
                receipt={liveReceipt}
                shopProfile={shopProfile}
                paperSize={paperSize}
                combinedChargingReceivedDate={combinedChargingReceivedDate}
              />
            </div>
          </div>

          {/* Footer Close Bar */}
          <div className="px-3 sm:px-4 py-3 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <a
                href={qrUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:underline"
              >
                <ExternalLink className="w-3 h-3" />
                Preview QR Bill
              </a>
              <span className="hidden sm:inline text-[11px] text-slate-400">
                Press <kbd className="font-mono-num font-bold text-slate-600">Enter</kbd> to print ·{' '}
                <kbd className="font-mono-num font-bold text-slate-600">Esc</kbd> to close
              </span>
              {liveReceipt.kind === 'charging' && chargingRows.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  {chargingRows.map((battery) => (
                      <div
                        key={battery.id}
                        className="inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-1.5"
                      >
                        <span className="px-1 text-[11px] font-semibold text-slate-700">
                          {battery.batteryName} · {formatReceiptNumber(battery.amount)}
                        </span>
                        {battery.handoverStatus === 'received' ? (
                          <button
                            type="button"
                            disabled={undoingBatteryId !== null}
                            onClick={() => void handleUndoReceivedBattery(battery.id)}
                            className="inline-flex items-center rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-bold text-amber-900 hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            {undoingBatteryId === battery.id ? 'Updating…' : 'Undo Received'}
                          </button>
                        ) : (
                          <>
                            <select
                              aria-label={`Payment status for ${battery.batteryName}`}
                              value={chargingPaymentChoices[battery.id] ?? battery.paymentStatus}
                              onChange={(event) =>
                                setChargingPaymentChoices((current) => ({
                                  ...current,
                                  [battery.id]: event.target.value as 'paid' | 'pending',
                                }))
                              }
                              className="h-8 rounded-md border border-slate-300 bg-white px-2 text-[11px] font-semibold"
                            >
                              <option value="paid">Paid</option>
                              <option value="pending">Pending</option>
                            </select>
                            <button
                              type="button"
                              disabled={receivingBatteryId !== null || undoingBatteryId !== null}
                              onClick={() =>
                                void handleReceiveBattery(
                                  battery.id,
                                  chargingPaymentChoices[battery.id] ?? battery.paymentStatus
                                )
                              }
                              className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-2 sm:py-1.5 text-[11px] font-bold text-white hover:bg-emerald-800 cursor-pointer disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              {receivingBatteryId === battery.id ? 'Syncing…' : 'Receive'}
                            </button>
                          </>
                        )}
                      </div>
                    ))}
                </div>
              )}
              {hasPendingCharging && liveReceipt.kind === 'combined' && (
                <button
                  type="button"
                  onClick={() => void deliverCombinedBillCharging(liveReceipt.data.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Mark Battery Received
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={triggerPrintOnce}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 sm:py-1.5 text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Print
              </button>
              <button
                type="button"
                onClick={() => setWhatsappOpen((prev) => !prev)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 sm:py-1.5 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors cursor-pointer"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                WhatsApp
              </button>
              <button
                type="button"
                onClick={() => setActiveReceipt(null)}
                className="px-4 py-2 sm:py-1.5 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Dedicated Print Portal Mounted Directly on document.body (Measured for Continuous Roll Height) */}
      {createPortal(
        <div
          id="thermal-print-portal"
          ref={printPortalRef}
          className={portalSizeClass}
          aria-hidden="true"
        >
          <ReceiptPaperBody
            receipt={liveReceipt}
            shopProfile={shopProfile}
            paperSize={paperSize}
            combinedChargingReceivedDate={combinedChargingReceivedDate}
          />
        </div>,
        document.body
      )}
    </>
  );
}
