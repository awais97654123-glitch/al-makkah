import React, { useMemo, useRef, useState } from 'react';
import {
  Search,
  X,
  ScanLine,
  Printer,
  SlidersHorizontal,
  ArrowUpRight,
  CheckCircle2,
  BatteryCharging,
  Calendar,
  Phone,
} from 'lucide-react';
import { useShop } from '../context/ShopContext';
import type { NavPage, ReceiptData } from '../types/pos';
import { formatCurrency, formatDateDisplay, getTerminalReceiptNo } from '../utils/validation';
import {
  getChargingHandoverSummary,
  getChargingTicketPaymentStatus,
  isChargingTicketDelivered,
  resolveChargingBatteries,
} from '../utils/charging';

interface DashboardUniversalSearchProps {
  onNavigate: (page: NavPage) => void;
  onOpenScanner: () => void;
  onOpenBillInScanner: (receiptNo: string) => void;
}

type SearchCategoryFilter =
  | 'all'
  | 'battery'
  | 'combined'
  | 'charging'
  | 'tehzab'
  | 'return'
  | 'warranty_claim'
  | 'other';

interface SearchEntry {
  id: string;
  category: Exclude<SearchCategoryFilter, 'all'>;
  categoryLabel: string;
  receiptNo: string;
  date: string;
  customerName: string;
  mobileNumber: string;
  itemSummary: string;
  statusNote: string;
  amount: number;
  amountTone: 'positive' | 'negative' | 'neutral';
  searchText: string;
  receipt?: ReceiptData;
  chargingId?: string;
  chargingStatus?: 'charging' | 'ready' | 'delivered';
  targetPage: NavPage;
}

const FILTER_TABS: { id: SearchCategoryFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'battery', label: 'Selling' },
  { id: 'combined', label: 'Combined' },
  { id: 'charging', label: 'Charging' },
  { id: 'tehzab', label: 'Tehzab' },
  { id: 'return', label: 'Returns' },
  { id: 'warranty_claim', label: 'Warranty' },
  { id: 'other', label: 'Other' },
];

export const DashboardUniversalSearch = React.memo(function DashboardUniversalSearch({
  onNavigate,
  onOpenScanner,
  onOpenBillInScanner,
}: DashboardUniversalSearchProps) {
  const {
    shopProfile,
    sales,
    combinedBills,
    chargingTickets,
    tehzabSales,
    returns,
    warrantyClaims,
    terminalSales,
    expenses,
    setActiveReceipt,
    markChargingReady,
    deliverChargingTicket,
    logActivity,
  } = useShop();

  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<SearchCategoryFilter>('all');
  const [isFocused, setIsFocused] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const currency = shopProfile?.currency || 'Rs.';
  const trimmedQuery = query.trim();

  // Build unified index across all shop bills & records
  const allEntries = useMemo<SearchEntry[]>(() => {
    const entries: SearchEntry[] = [];

    for (const s of sales) {
      const dateDisp = formatDateDisplay(s.saleDate);
      const spec = [s.capacityAh, s.voltage].filter(Boolean).join(' ');
      const itemSummary = `${s.batteryName}${spec ? ` (${spec})` : ''} · Qty ${s.quantity}`;
      const statusNote =
        s.warrantyStatus === 'claimed'
          ? 'Warranty Claimed'
          : s.warrantyStatus === 'voided'
            ? 'Warranty Voided'
            : s.warranty
              ? `Warr: ${s.warranty}`
              : '';
      entries.push({
        id: `battery_${s.id}`,
        category: 'battery',
        categoryLabel: 'Battery Sale',
        receiptNo: s.receiptNo,
        date: s.saleDate,
        customerName: s.customerName || 'Walk-in Customer',
        mobileNumber: s.mobileNumber || '',
        itemSummary,
        statusNote,
        amount: s.totalAmount,
        amountTone: 'positive',
        searchText: [
          s.receiptNo,
          s.customerName,
          s.mobileNumber,
          s.batteryName,
          s.capacityAh,
          s.voltage,
          s.saleDate,
          dateDisp,
          s.warranty,
          s.warrantyCardNo || '',
          s.notes,
          'battery sale selling',
        ]
          .join(' ')
          .toLowerCase(),
        receipt: { kind: 'battery', data: s },
        targetPage: 'selling',
      });
    }

    for (const b of combinedBills) {
      const dateDisp = formatDateDisplay(b.billDate);
      const labels = b.items.map((it) => it.label).join(', ');
      entries.push({
        id: `combined_${b.id}`,
        category: 'combined',
        categoryLabel: 'Combined Bill',
        receiptNo: b.receiptNo,
        date: b.billDate,
        customerName: b.customerName || 'Walk-in Customer',
        mobileNumber: b.mobileNumber || '',
        itemSummary: labels || `${b.itemCount} items`,
        statusNote: `${b.itemCount} ${b.itemCount === 1 ? 'item' : 'items'} · ${b.paymentStatus === 'paid' ? 'Paid' : 'Pending'}`,
        amount: b.totalAmount,
        amountTone: 'positive',
        searchText: [
          b.receiptNo,
          b.customerName,
          b.mobileNumber,
          labels,
          b.billDate,
          dateDisp,
          b.notes,
          'combined bill',
        ]
          .join(' ')
          .toLowerCase(),
        receipt: { kind: 'combined', data: b },
        targetPage: 'history',
      });
    }

    for (const c of chargingTickets) {
      const dateDisp = formatDateDisplay(c.dropDate);
      const handover = getChargingHandoverSummary(c);
      const statusLabel = isChargingTicketDelivered(c)
        ? 'Received'
        : handover.receivedCount > 0
          ? `Partial · ${handover.receivedCount}/${handover.totalCount} received`
          : c.status === 'ready'
            ? 'Ready for Pickup'
            : 'Charging';
      const chargingRows = resolveChargingBatteries(c);
      entries.push({
        id: `charging_${c.id}`,
        category: 'charging',
        categoryLabel: 'Charging',
        receiptNo: c.receiptNo,
        date: c.dropDate,
        customerName: c.customerName || 'Customer',
        mobileNumber: c.mobileNumber || '',
        itemSummary: chargingRows
          .map((battery) => `${battery.batteryName}${battery.voltage ? ` (${battery.voltage})` : ''}`)
          .join(' / '),
        statusNote: `${statusLabel} · ${getChargingTicketPaymentStatus(c) === 'paid' ? 'Paid' : 'Payment pending'}`,
        amount: c.amount,
        amountTone: 'positive',
        searchText: [
          c.receiptNo,
          c.customerName,
          c.mobileNumber,
          c.dropDate,
          dateDisp,
          c.status,
          c.paymentStatus,
          ...chargingRows.map(
            (battery) =>
              `${battery.batteryName} ${battery.voltage} ${battery.serialNumber}`
          ),
          c.notes,
          'charging',
        ]
          .join(' ')
          .toLowerCase(),
        receipt: { kind: 'charging', data: c },
        chargingId: c.id,
        chargingStatus: isChargingTicketDelivered(c) ? 'delivered' : c.status,
        targetPage: 'charging',
      });
    }

    for (const t of tehzabSales) {
      const dateDisp = formatDateDisplay(t.saleDate);
      const prodLabel =
        t.productType === 'distilled_water'
          ? 'Distilled Water'
          : t.productType === 'electrolyte'
            ? 'Electrolyte'
            : 'Tehzab (Acid)';
      entries.push({
        id: `tehzab_${t.id}`,
        category: 'tehzab',
        categoryLabel: 'Tehzab',
        receiptNo: t.receiptNo,
        date: t.saleDate,
        customerName: t.customerName || 'Walk-in Customer',
        mobileNumber: t.mobileNumber || '',
        itemSummary: `${prodLabel} · ${t.litersLabel} × ${t.quantity}`,
        statusNote: `${(t.litersNumeric * t.quantity).toFixed(1)}L`,
        amount: t.totalAmount,
        amountTone: 'positive',
        searchText: [
          t.receiptNo,
          t.customerName,
          t.mobileNumber,
          t.litersLabel,
          prodLabel,
          t.saleDate,
          dateDisp,
          t.notes,
          'tehzab acid water',
        ]
          .join(' ')
          .toLowerCase(),
        receipt: { kind: 'tehzab', data: t },
        targetPage: 'tehzab',
      });
    }

    for (const r of returns) {
      const dateDisp = formatDateDisplay(r.returnDate);
      entries.push({
        id: `return_${r.id}`,
        category: 'return',
        categoryLabel: 'Return',
        receiptNo: r.receiptNo,
        date: r.returnDate,
        customerName: r.customerName || 'Customer',
        mobileNumber: r.mobileNumber || '',
        itemSummary: `${r.batteryName}${r.capacityAh ? ` (${r.capacityAh})` : ''} · Qty ${r.quantity}`,
        statusNote: r.originalReceiptNo ? `Orig: ${r.originalReceiptNo}` : r.reason || 'Return',
        amount: r.refundAmount,
        amountTone: 'negative',
        searchText: [
          r.receiptNo,
          r.originalReceiptNo,
          r.customerName,
          r.mobileNumber,
          r.batteryName,
          r.returnDate,
          dateDisp,
          r.reason,
          'return refund',
        ]
          .join(' ')
          .toLowerCase(),
        receipt: { kind: 'return', data: r },
        targetPage: 'returns',
      });
    }

    for (const w of warrantyClaims) {
      const dateDisp = formatDateDisplay(w.claimDate);
      entries.push({
        id: `warranty_${w.id}`,
        category: 'warranty_claim',
        categoryLabel: 'Warranty Claim',
        receiptNo: w.receiptNo,
        date: w.claimDate,
        customerName: w.customerName || 'Customer',
        mobileNumber: w.mobileNumber || '',
        itemSummary: `${w.batteryName}${w.capacityAh ? ` (${w.capacityAh})` : ''}`,
        statusNote: [
          w.originalReceiptNo ? `Bill ${w.originalReceiptNo}` : '',
          w.diagnosticFault || '',
        ]
          .filter(Boolean)
          .join(' · '),
        amount: 0,
        amountTone: 'neutral',
        searchText: [
          w.receiptNo,
          w.originalReceiptNo,
          w.customerName,
          w.mobileNumber,
          w.batteryName,
          w.warrantyCardNo,
          w.claimDate,
          dateDisp,
          w.diagnosticFault,
          w.notes,
          'warranty claim',
        ]
          .join(' ')
          .toLowerCase(),
        receipt: { kind: 'warranty_claim', data: w },
        targetPage: 'claims',
      });
    }

    for (const trm of terminalSales) {
      const dateDisp = formatDateDisplay(trm.saleDate);
      const receiptNo = trm.receiptNo || getTerminalReceiptNo(trm);
      entries.push({
        id: `terminal_${trm.id}`,
        category: 'other',
        categoryLabel: 'Terminal',
        receiptNo,
        date: trm.saleDate,
        customerName: trm.customerName || 'Walk-in Customer',
        mobileNumber: trm.mobileNumber || '',
        itemSummary: `${trm.terminalName} × ${trm.quantity || 1}`,
        statusNote: 'Terminal sale',
        amount: trm.price,
        amountTone: 'positive',
        searchText: [receiptNo, trm.terminalName, trm.saleDate, dateDisp, 'terminal'].join(' ').toLowerCase(),
        receipt: { kind: 'terminal', data: trm },
        targetPage: 'terminal',
      });
    }

    for (const exp of expenses) {
      const dateDisp = formatDateDisplay(exp.expenseDate);
      entries.push({
        id: `expense_${exp.id}`,
        category: 'other',
        categoryLabel: 'Kharcha',
        receiptNo: 'KHARCHA',
        date: exp.expenseDate,
        customerName: exp.expenseName,
        mobileNumber: '',
        itemSummary: exp.notes || 'Daily shop expense',
        statusNote: 'Deducted from profit',
        amount: exp.amount,
        amountTone: 'negative',
        searchText: [exp.expenseName, exp.notes, exp.expenseDate, dateDisp, 'kharcha expense']
          .join(' ')
          .toLowerCase(),
        targetPage: 'expenses',
      });
    }

    return entries.sort((a, b) => (b.date > a.date ? 1 : b.date < a.date ? -1 : 0));
  }, [
    sales,
    combinedBills,
    chargingTickets,
    tehzabSales,
    returns,
    warrantyClaims,
    terminalSales,
    expenses,
  ]);

  const matchedEntries = useMemo(() => {
    const q = trimmedQuery.toLowerCase();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];

    const filtered = allEntries.filter((entry) => {
      if (categoryFilter !== 'all' && entry.category !== categoryFilter) {
        return false;
      }
      if (tokens.length === 0) return true;
      return tokens.every((tok) => entry.searchText.includes(tok));
    });

    if (!q) return filtered.slice(0, 8);

    // Boost exact receipt number or startsWith matches to the very top
    return filtered
      .sort((a, b) => {
        const aExact = a.receiptNo.toLowerCase() === q ? 2 : a.receiptNo.toLowerCase().startsWith(q) ? 1 : 0;
        const bExact = b.receiptNo.toLowerCase() === q ? 2 : b.receiptNo.toLowerCase().startsWith(q) ? 1 : 0;
        if (bExact !== aExact) return bExact - aExact;
        return b.date > a.date ? 1 : b.date < a.date ? -1 : 0;
      })
      .slice(0, 25);
  }, [allEntries, trimmedQuery, categoryFilter]);

  const showResultsPanel = trimmedQuery.length > 0 || categoryFilter !== 'all';

  const handlePrintEntry = (entry: SearchEntry) => {
    if (!entry.receipt) return;
    setActiveReceipt(entry.receipt);
    void logActivity({
      category: 'search',
      action: 'bill_search',
      title: `Bill Opened from Dashboard Search (${entry.receiptNo})`,
      detail: `${entry.categoryLabel} · ${entry.customerName} · ${entry.itemSummary}`,
      refNo: entry.receiptNo,
    });
  };

  const handleManageEntry = (entry: SearchEntry) => {
    if (entry.receipt && entry.receiptNo && entry.receiptNo !== 'NO-BILL' && entry.receiptNo !== 'KHARCHA') {
      onOpenBillInScanner(entry.receiptNo);
      return;
    }
    onNavigate(entry.targetPage);
  };

  const handleChargingQuickAction = async (entry: SearchEntry) => {
    if (!entry.chargingId || !entry.chargingStatus || entry.chargingStatus === 'delivered') return;
    setBusyId(entry.id);
    try {
      if (entry.chargingStatus === 'charging') {
        await markChargingReady(entry.chargingId);
      } else if (entry.chargingStatus === 'ready') {
        const ticket = chargingTickets.find((item) => item.id === entry.chargingId);
        if (!ticket) return;
        const pendingBatteries = resolveChargingBatteries(ticket).filter(
          (battery) => battery.handoverStatus !== 'received'
        );
        if (pendingBatteries.length > 1) {
          onOpenBillInScanner(entry.receiptNo);
          return;
        }
        const battery = pendingBatteries[0];
        if (battery) {
          await deliverChargingTicket(entry.chargingId, battery.id, battery.paymentStatus);
        }
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section
      aria-label="Universal manual bill search"
      className="no-print bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Top Search Input Row */}
      <div className="p-3 sm:p-3.5 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
        <div
          className={`flex-1 flex items-center gap-2.5 h-10 px-3 rounded-lg border transition-colors ${
            isFocused
              ? 'border-blue-600 bg-white ring-2 ring-blue-600/10'
              : 'border-slate-200 bg-slate-50/70 hover:bg-white hover:border-slate-300'
          }`}
        >
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onFocus={() => setIsFocused(true)}
            onBlur={() => setIsFocused(false)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setQuery('');
                setCategoryFilter('all');
                inputRef.current?.blur();
              }
            }}
            placeholder="Search any bill manually — Customer name, Mobile, Bill #, Battery, or Date (YYYY-MM-DD)..."
            aria-label="Universal manual bill search"
            className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
          {(trimmedQuery.length > 0 || categoryFilter !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setCategoryFilter('all');
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
              className="p-1 text-slate-400 hover:text-slate-700 rounded-md hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenScanner}
          className="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <ScanLine className="w-4 h-4 shrink-0" />
          <span>Scan QR / Barcode</span>
        </button>
      </div>

      {/* Category Filter Strip (Always reachable for quick manual lookup) */}
      <div className="px-3 sm:px-3.5 pb-2.5 flex items-center justify-between gap-3 flex-wrap">
        <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg overflow-x-auto no-scrollbar max-w-full">
          {FILTER_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCategoryFilter(tab.id)}
              className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                categoryFilter === tab.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <p className="text-[11px] text-slate-500 tabular-nums">
          {showResultsPanel ? (
            <>
              <span className="font-mono-num font-bold text-slate-800">{matchedEntries.length}</span>{' '}
              {matchedEntries.length === 1 ? 'record' : 'records'} found
            </>
          ) : (
            <span>
              <span className="font-mono-num font-semibold text-slate-700">{allEntries.length}</span>{' '}
              total shop records indexed · Type to search or pick a filter
            </span>
          )}
        </p>
      </div>

      {/* Live Search Results with Per-Bill Actions */}
      {showResultsPanel && (
        <div className="border-t border-slate-200 bg-slate-50/40">
          {matchedEntries.length === 0 ? (
            <div className="px-4 py-8 text-center">
              <p className="text-sm font-semibold text-slate-800">
                No matching bill found for &ldquo;{trimmedQuery || categoryFilter}&rdquo;
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Try searching by customer name, phone number, bill #, battery model, or date (e.g. 2026-11-30).
              </p>
            </div>
          ) : (
            <div className="max-h-[360px] overflow-y-auto divide-y divide-slate-200/80">
              {matchedEntries.map((entry) => (
                <div
                  key={entry.id}
                  className="px-3.5 sm:px-4 py-3 bg-white hover:bg-slate-50/80 transition-colors flex flex-col md:flex-row md:items-center md:justify-between gap-3"
                >
                  {/* Left: Bill Identity & Customer Metadata */}
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-xs">
                      <span className="font-mono-num font-bold text-blue-700 tabular-nums">
                        {entry.receiptNo}
                      </span>
                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-semibold text-slate-700">{entry.categoryLabel}</span>
                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <span className="inline-flex items-center gap-1 text-slate-500 font-mono-num tabular-nums">
                        <Calendar className="w-3 h-3 text-slate-400" />
                        {formatDateDisplay(entry.date)}
                      </span>
                      {entry.statusNote && (
                        <>
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <span className="text-slate-600">{entry.statusNote}</span>
                        </>
                      )}
                    </div>

                    <div className="flex items-center flex-wrap gap-x-2.5 gap-y-0.5">
                      <p className="text-sm font-bold text-slate-900 truncate">
                        {entry.customerName}
                      </p>
                      {entry.mobileNumber && (
                        <span className="inline-flex items-center gap-1 text-xs text-slate-500 font-mono-num tabular-nums">
                          <Phone className="w-3 h-3 text-slate-400" />
                          {entry.mobileNumber}
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-slate-600 truncate">{entry.itemSummary}</p>
                  </div>

                  {/* Right: Amount + Bill Action Buttons */}
                  <div className="flex items-center justify-between md:justify-end gap-3 shrink-0">
                    {entry.amount > 0 && (
                      <span
                        className={`text-sm font-extrabold font-mono-num tabular-nums whitespace-nowrap ${
                          entry.amountTone === 'negative'
                            ? 'text-rose-700'
                            : 'text-slate-900'
                        }`}
                      >
                        {entry.amountTone === 'negative' ? '−' : ''}
                        {formatCurrency(entry.amount, currency)}
                      </span>
                    )}

                    <div className="flex items-center gap-1.5 flex-wrap">
                      {entry.chargingId &&
                        entry.chargingStatus &&
                        entry.chargingStatus !== 'delivered' && (
                          <button
                            type="button"
                            disabled={busyId === entry.id}
                            onClick={() => void handleChargingQuickAction(entry)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 ${
                              entry.chargingStatus === 'charging'
                                ? 'bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100'
                                : 'bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100'
                            }`}
                          >
                            {entry.chargingStatus === 'charging' ? (
                              <>
                                <BatteryCharging className="w-3.5 h-3.5" />
                                Mark Ready
                              </>
                            ) : (
                              <>
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Deliver
                              </>
                            )}
                          </button>
                        )}

                      {entry.receipt ? (
                        <>
                          <button
                            type="button"
                            onClick={() => handlePrintEntry(entry)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
                          >
                            <Printer className="w-3.5 h-3.5 text-slate-500" />
                            Print Bill
                          </button>
                          <button
                            type="button"
                            onClick={() => handleManageEntry(entry)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 transition-colors whitespace-nowrap cursor-pointer"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                            Edit / Options
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onNavigate(entry.targetPage)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
                        >
                          Open Page
                          <ArrowUpRight className="w-3.5 h-3.5 text-slate-500" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
});
