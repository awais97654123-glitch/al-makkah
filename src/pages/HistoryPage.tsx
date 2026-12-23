import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Printer,
  Download,
  Trash2,
  Eye,
  CheckCircle2,
  Stamp,
  Clock,
  Wallet,
  TrendingUp,
  TrendingDown,
  FileText,
  MessageCircle,
} from 'lucide-react';
import { useShop } from '../context/ShopContext';
import type { HistoryCategory } from '../types/pos';
import {
  formatCurrency,
  formatDateDisplay,
  getTodayDateString,
} from '../utils/validation';
import { downloadCategoryBackupJson } from '../utils/backup';
import { evaluateBatteryWarranty } from '../utils/warranty';
import { BARCODE_CATEGORY_META } from '../utils/barcode128';
import { resolveSaleFinancials } from '../utils/profit';
import {
  getChargingHandoverSummary,
  isChargingTicketDelivered,
  resolveChargingBatteries,
} from '../utils/charging';
import {
  HistoryStatementPrintPortal,
  type HistoryFinancialSummary,
} from '../components/HistoryStatementPrintPortal';

const HISTORY_PAGE_SIZE = 50;

function formatPaymentSplitSummary(
  paidScrap?: number,
  paidBank?: number,
  paidCash?: number,
  currency = 'Rs.'
): string {
  const parts: string[] = [];
  if (paidScrap && paidScrap > 0) parts.push(`Scrap ${formatCurrency(paidScrap, currency)}`);
  if (paidBank && paidBank > 0) parts.push(`Bank ${formatCurrency(paidBank, currency)}`);
  if (paidCash && paidCash > 0) parts.push(`Cash ${formatCurrency(paidCash, currency)}`);
  return parts.join(' · ');
}

export const HistoryPage = React.memo(function HistoryPage() {
  const {
    user,
    shopProfile,
    inventory,
    sales,
    tehzabSales,
    terminalSales,
    expenses,
    returns,
    chargingTickets,
    combinedBills,
    khataEntries,
    setActiveReceipt,
    deliverCombinedBillCharging,
    deleteBatterySale,
    deleteTehzabSale,
    deleteTerminalSale,
    deleteExpense,
    deleteBatteryReturn,
    deleteChargingTicket,
    deleteCombinedBill,
    clearKhataEntry,
    deleteKhataEntry,
    logActivity,
    notify,
  } = useShop();

  const currency = shopProfile?.currency || 'Rs.';

  // Top Bar Category Tabs: Combined Bills, Battery, Tehzab, Terminal, Return, Charging, Kharcha
  const [activeTab, setActiveTab] = useState<HistoryCategory>('combined');
  const [searchQuery, setSearchQuery] = useState('');
  const [dateFilter, setDateFilter] = useState<'all' | 'today' | 'month' | 'custom'>('all');
  const [customDate, setCustomDate] = useState(getTodayDateString());
  const [chargingStatusFilter, setChargingStatusFilter] = useState<
    'all' | 'not_received' | 'received'
  >('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(HISTORY_PAGE_SIZE);
  const [printingStatement, setPrintingStatement] = useState(false);
  const printCleanupTimerRef = useRef<number | null>(null);

  const today = getTodayDateString();
  const thisMonth = today.slice(0, 7);

  const periodLabel = useMemo(() => {
    if (dateFilter === 'today') return `Today (${formatDateDisplay(today)})`;
    if (dateFilter === 'month') {
      const [y, m] = thisMonth.split('-').map(Number);
      const monthName = new Date(y, m - 1, 1).toLocaleDateString('en-US', {
        month: 'long',
        year: 'numeric',
      });
      return `This Month (${monthName})`;
    }
    if (dateFilter === 'custom') return `Date: ${formatDateDisplay(customDate)}`;
    return 'All Dates (Complete History)';
  }, [dateFilter, today, thisMonth, customDate]);

  const matchesDate = useCallback(
    (dateStr: string) => {
      if (dateFilter === 'all') return true;
      if (dateFilter === 'today') return dateStr === today;
      if (dateFilter === 'month') return dateStr.startsWith(thisMonth);
      return dateStr === customDate;
    },
    [dateFilter, today, thisMonth, customDate]
  );

  const deferredSearch = useDeferredValue(searchQuery);
  const q = deferredSearch.trim().toLowerCase();

  useEffect(() => {
    setVisibleLimit(HISTORY_PAGE_SIZE);
  }, [activeTab, q, dateFilter, customDate, chargingStatusFilter]);

  const filteredCombined = useMemo(
    () =>
      combinedBills.filter((b) => {
        if (!matchesDate(b.billDate)) return false;
        if (!q) return true;
        return (
          b.receiptNo.toLowerCase().includes(q) ||
          b.customerName.toLowerCase().includes(q) ||
          b.mobileNumber.toLowerCase().includes(q) ||
          b.items.some(
            (it) =>
              it.label.toLowerCase().includes(q) ||
              it.barcodeCode.toLowerCase().includes(q) ||
              it.spec.toLowerCase().includes(q)
          )
        );
      }),
    [combinedBills, q, matchesDate]
  );

  const filteredBattery = useMemo(
    () =>
      sales.filter((s) => {
        if (!matchesDate(s.saleDate)) return false;
        if (!q) return true;
        return (
          s.receiptNo.toLowerCase().includes(q) ||
          s.customerName.toLowerCase().includes(q) ||
          s.mobileNumber.toLowerCase().includes(q) ||
          s.batteryName.toLowerCase().includes(q) ||
          s.capacityAh.toLowerCase().includes(q)
        );
      }),
    [sales, q, matchesDate]
  );

  const filteredTehzab = useMemo(
    () =>
      tehzabSales.filter((t) => {
        if (!matchesDate(t.saleDate)) return false;
        if (!q) return true;
        return (
          t.receiptNo.toLowerCase().includes(q) ||
          t.customerName.toLowerCase().includes(q) ||
          t.mobileNumber.toLowerCase().includes(q) ||
          t.litersLabel.toLowerCase().includes(q)
        );
      }),
    [tehzabSales, q, matchesDate]
  );

  const filteredTerminal = useMemo(
    () =>
      terminalSales.filter((trm) => {
        if (!matchesDate(trm.saleDate)) return false;
        if (!q) return true;
        return (
          trm.terminalName.toLowerCase().includes(q) ||
          trm.saleDate.toLowerCase().includes(q) ||
          String(trm.price).includes(q)
        );
      }),
    [terminalSales, q, matchesDate]
  );

  const filteredReturns = useMemo(
    () =>
      returns.filter((r) => {
        if (!matchesDate(r.returnDate)) return false;
        if (!q) return true;
        return (
          r.receiptNo.toLowerCase().includes(q) ||
          r.originalReceiptNo.toLowerCase().includes(q) ||
          r.customerName.toLowerCase().includes(q) ||
          r.mobileNumber.toLowerCase().includes(q) ||
          r.batteryName.toLowerCase().includes(q)
        );
      }),
    [returns, q, matchesDate]
  );

  const chargingSearchBase = useMemo(
    () =>
      chargingTickets.filter((c) => {
        if (!matchesDate(c.dropDate)) return false;
        if (!q) return true;
        return (
          c.receiptNo.toLowerCase().includes(q) ||
          c.customerName.toLowerCase().includes(q) ||
          c.mobileNumber.toLowerCase().includes(q) ||
          resolveChargingBatteries(c).some((battery) =>
            `${battery.batteryName} ${battery.voltage} ${battery.serialNumber}`
              .toLowerCase()
              .includes(q)
          )
        );
      }),
    [chargingTickets, q, matchesDate]
  );

  const chargingCounts = useMemo(
    () => ({
      all: chargingSearchBase.length,
      notReceived: chargingSearchBase.filter((c) => !isChargingTicketDelivered(c)).length,
      received: chargingSearchBase.filter((c) => isChargingTicketDelivered(c)).length,
    }),
    [chargingSearchBase]
  );

  const filteredCharging = useMemo(
    () =>
      chargingSearchBase.filter((c) => {
        if (chargingStatusFilter === 'received') return isChargingTicketDelivered(c);
        if (chargingStatusFilter === 'not_received') return !isChargingTicketDelivered(c);
        return true;
      }),
    [chargingSearchBase, chargingStatusFilter]
  );

  const filteredExpenses = useMemo(
    () =>
      expenses.filter((exp) => {
        if (!matchesDate(exp.expenseDate)) return false;
        if (!q) return true;
        return (
          exp.expenseName.toLowerCase().includes(q) ||
          exp.notes.toLowerCase().includes(q) ||
          exp.expenseDate.toLowerCase().includes(q) ||
          String(exp.amount).includes(q)
        );
      }),
    [expenses, q, matchesDate]
  );

  const filteredKhata = useMemo(
    () =>
      khataEntries.filter((k) => {
        if (!matchesDate(k.billDate)) return false;
        if (!q) return true;
        return (
          k.customerName.toLowerCase().includes(q) ||
          k.mobileNumber.toLowerCase().includes(q) ||
          k.receiptNo.toLowerCase().includes(q) ||
          k.linkedReceiptNo.toLowerCase().includes(q) ||
          k.itemSummary.toLowerCase().includes(q) ||
          k.notes.toLowerCase().includes(q)
        );
      }),
    [khataEntries, q, matchesDate]
  );

  const dateScopedKhataSummary = useMemo(() => {
    let remaining = 0;
    let openCount = 0;
    for (const k of khataEntries) {
      if (!matchesDate(k.billDate)) continue;
      if (k.remainingAmount > 0) {
        remaining += k.remainingAmount;
        openCount += 1;
      }
    }
    return { remaining, openCount };
  }, [khataEntries, matchesDate]);

  // Date-scoped datasets for the Financial Profit & Expense Dashboard and All-History Print Statement
  // (Strictly avoids double-counting combinedBills because combinedBills already sync into sales/charging/tehzab/terminal)
  const dateScopedBattery = useMemo(
    () => sales.filter((s) => matchesDate(s.saleDate)),
    [sales, matchesDate]
  );
  const dateScopedCharging = useMemo(
    () => chargingTickets.filter((c) => matchesDate(c.dropDate)),
    [chargingTickets, matchesDate]
  );
  const dateScopedTehzab = useMemo(
    () => tehzabSales.filter((t) => matchesDate(t.saleDate)),
    [tehzabSales, matchesDate]
  );
  const dateScopedTerminal = useMemo(
    () => terminalSales.filter((trm) => matchesDate(trm.saleDate)),
    [terminalSales, matchesDate]
  );
  const dateScopedReturns = useMemo(
    () => returns.filter((r) => matchesDate(r.returnDate)),
    [returns, matchesDate]
  );
  const dateScopedExpenses = useMemo(
    () => expenses.filter((exp) => matchesDate(exp.expenseDate)),
    [expenses, matchesDate]
  );

  const financialSummary = useMemo<HistoryFinancialSummary>(() => {
    let batteryRevenue = 0;
    let batteryProfit = 0;
    let batteryUnits = 0;
    for (const s of dateScopedBattery) {
      const fin = resolveSaleFinancials(s, inventory);
      batteryRevenue += s.totalAmount;
      batteryProfit += fin.profit;
      batteryUnits += s.quantity;
    }

    let chargingIncome = 0;
    for (const c of dateScopedCharging) {
      chargingIncome += c.amount;
    }

    let tehzabIncome = 0;
    let tehzabLiters = 0;
    for (const t of dateScopedTehzab) {
      tehzabIncome += t.totalAmount;
      tehzabLiters += t.litersNumeric * t.quantity;
    }

    let terminalIncome = 0;
    for (const trm of dateScopedTerminal) {
      terminalIncome += trm.price;
    }

    let returnsRefund = 0;
    for (const r of dateScopedReturns) {
      returnsRefund += r.refundAmount;
    }

    let totalExpenses = 0;
    for (const exp of dateScopedExpenses) {
      totalExpenses += exp.amount;
    }

    const grossRevenue = batteryRevenue + chargingIncome + tehzabIncome + terminalIncome;
    const netProfit =
      batteryProfit + chargingIncome + tehzabIncome + terminalIncome - returnsRefund - totalExpenses;

    return {
      batteryRevenue,
      batteryProfit,
      batteryUnits,
      batteryCount: dateScopedBattery.length,
      chargingIncome,
      chargingCount: dateScopedCharging.length,
      tehzabIncome,
      tehzabLiters,
      tehzabCount: dateScopedTehzab.length,
      terminalIncome,
      terminalCount: dateScopedTerminal.length,
      returnsRefund,
      returnsCount: dateScopedReturns.length,
      totalExpenses,
      expensesCount: dateScopedExpenses.length,
      grossRevenue,
      netProfit,
    };
  }, [
    dateScopedBattery,
    dateScopedCharging,
    dateScopedTehzab,
    dateScopedTerminal,
    dateScopedReturns,
    dateScopedExpenses,
    inventory,
  ]);

  const activeCategoryTotal = useMemo(() => {
    if (activeTab === 'combined') {
      return filteredCombined.reduce((acc, b) => acc + b.totalAmount, 0);
    }
    if (activeTab === 'battery') {
      return filteredBattery.reduce((acc, s) => acc + s.totalAmount, 0);
    }
    if (activeTab === 'tehzab') {
      return filteredTehzab.reduce((acc, t) => acc + t.totalAmount, 0);
    }
    if (activeTab === 'terminal') {
      return filteredTerminal.reduce((acc, trm) => acc + trm.price, 0);
    }
    if (activeTab === 'return') {
      return filteredReturns.reduce((acc, r) => acc + r.refundAmount, 0);
    }
    if (activeTab === 'expenses') {
      return filteredExpenses.reduce((acc, exp) => acc + exp.amount, 0);
    }
    if (activeTab === 'khata') {
      return filteredKhata.reduce((acc, k) => acc + Math.max(0, k.remainingAmount), 0);
    }
    return filteredCharging.reduce((acc, c) => acc + c.amount, 0);
  }, [
    activeTab,
    filteredCombined,
    filteredBattery,
    filteredTehzab,
    filteredTerminal,
    filteredReturns,
    filteredExpenses,
    filteredKhata,
    filteredCharging,
  ]);

  const activeCount =
    activeTab === 'combined'
      ? filteredCombined.length
      : activeTab === 'battery'
      ? filteredBattery.length
      : activeTab === 'tehzab'
      ? filteredTehzab.length
      : activeTab === 'terminal'
      ? filteredTerminal.length
      : activeTab === 'return'
      ? filteredReturns.length
      : activeTab === 'expenses'
      ? filteredExpenses.length
      : activeTab === 'khata'
      ? filteredKhata.length
      : filteredCharging.length;

  const visibleCombined = useMemo(
    () => filteredCombined.slice(0, visibleLimit),
    [filteredCombined, visibleLimit]
  );
  const visibleBattery = useMemo(
    () => filteredBattery.slice(0, visibleLimit),
    [filteredBattery, visibleLimit]
  );
  const visibleTehzab = useMemo(
    () => filteredTehzab.slice(0, visibleLimit),
    [filteredTehzab, visibleLimit]
  );
  const visibleTerminal = useMemo(
    () => filteredTerminal.slice(0, visibleLimit),
    [filteredTerminal, visibleLimit]
  );
  const visibleReturns = useMemo(
    () => filteredReturns.slice(0, visibleLimit),
    [filteredReturns, visibleLimit]
  );
  const visibleCharging = useMemo(
    () => filteredCharging.slice(0, visibleLimit),
    [filteredCharging, visibleLimit]
  );
  const visibleExpenses = useMemo(
    () => filteredExpenses.slice(0, visibleLimit),
    [filteredExpenses, visibleLimit]
  );
  const visibleKhata = useMemo(
    () => filteredKhata.slice(0, visibleLimit),
    [filteredKhata, visibleLimit]
  );

  const openTerminalReceipt = useCallback(
    (
      trm: (typeof terminalSales)[number],
      autoPrint: boolean,
      initialTab: 'preview' | 'whatsapp' = 'preview'
    ) => {
      // If this terminal sale was created from a Combined Bill, open that exact Combined Bill!
      const linkedCombined = combinedBills.find((b) =>
        b.items.some((it) => it.category === 'terminal' && it.linkedDocId === trm.id)
      );
      if (linkedCombined) {
        setActiveReceipt({ kind: 'combined', data: linkedCombined }, autoPrint, initialTab);
        return;
      }
      setActiveReceipt({ kind: 'terminal', data: trm }, autoPrint, initialTab);
    },
    [combinedBills, setActiveReceipt]
  );

  const batteryWarrantyMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof evaluateBatteryWarranty>>();
    for (const sale of visibleBattery) {
      map.set(sale.id, evaluateBatteryWarranty(sale));
    }
    return map;
  }, [visibleBattery]);

  const handleLoadMore = useCallback(() => {
    setVisibleLimit((prev) => prev + HISTORY_PAGE_SIZE);
  }, []);

  // Full History A4 Statement Print Lifecycle (Dedicated Portal — Zero window.open)
  useEffect(() => {
    if (!printingStatement) return;

    const styleId = 'al-makka-history-print-page-style';
    let styleEl = document.getElementById(styleId) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = styleId;
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = '@page { size: A4 portrait; margin: 10mm; }';

    const cleanup = () => {
      if (printCleanupTimerRef.current !== null) {
        window.clearTimeout(printCleanupTimerRef.current);
        printCleanupTimerRef.current = null;
      }
      document.getElementById(styleId)?.remove();
      setPrintingStatement(false);
    };

    const handleAfterPrint = () => cleanup();
    window.addEventListener('afterprint', handleAfterPrint);

    const rafId = requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.print();
        printCleanupTimerRef.current = window.setTimeout(cleanup, 12000);
      });
    });

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('afterprint', handleAfterPrint);
      if (printCleanupTimerRef.current !== null) {
        window.clearTimeout(printCleanupTimerRef.current);
        printCleanupTimerRef.current = null;
      }
      document.getElementById(styleId)?.remove();
    };
  }, [printingStatement]);

  const handlePrintAllHistory = useCallback(() => {
    void logActivity({
      category: 'print',
      action: 'bill_print',
      title: 'Full History Statement Printed',
      detail: `Printed complete history & profit statement for ${periodLabel}.`,
    });
    setPrintingStatement(true);
  }, [logActivity, periodLabel]);

  const handleExportJson = useCallback(async () => {
    if (!user || !shopProfile) return;

    if (activeTab === 'combined') {
      await downloadCategoryBackupJson({
        uid: user.uid,
        shopProfile,
        category: 'combinedBills',
        combinedBills: filteredCombined,
      });
      notify(
        'success',
        `Downloaded ${filteredCombined.length} Combined POS bills as .json (restorable).`
      );
    } else if (activeTab === 'battery') {
      await downloadCategoryBackupJson({
        uid: user.uid,
        shopProfile,
        category: 'sales',
        sales: filteredBattery,
      });
      notify('success', `Downloaded ${filteredBattery.length} Battery Sale bills as .json (restorable).`);
    } else if (activeTab === 'tehzab') {
      await downloadCategoryBackupJson({
        uid: user.uid,
        shopProfile,
        category: 'tehzabSales',
        tehzabSales: filteredTehzab,
      });
      notify('success', `Downloaded ${filteredTehzab.length} Tehzab bills as .json (restorable).`);
    } else if (activeTab === 'terminal') {
      await downloadCategoryBackupJson({
        uid: user.uid,
        shopProfile,
        category: 'terminalSales',
        terminalSales: filteredTerminal,
      });
      notify(
        'success',
        `Downloaded ${filteredTerminal.length} Terminal entries as .json (restorable).`
      );
    } else if (activeTab === 'return') {
      await downloadCategoryBackupJson({
        uid: user.uid,
        shopProfile,
        category: 'returns',
        returns: filteredReturns,
      });
      notify('success', `Downloaded ${filteredReturns.length} Return bills as .json (restorable).`);
    } else if (activeTab === 'expenses') {
      await downloadCategoryBackupJson({
        uid: user.uid,
        shopProfile,
        category: 'expenses',
        expenses: filteredExpenses,
      });
      notify('success', `Downloaded ${filteredExpenses.length} Daily Kharcha records as .json (restorable).`);
    } else if (activeTab === 'khata') {
      await downloadCategoryBackupJson({
        uid: user.uid,
        shopProfile,
        category: 'khataEntries',
        khataEntries: filteredKhata,
      });
      notify('success', `Downloaded ${filteredKhata.length} Khata ledger records as .json (restorable).`);
    } else {
      await downloadCategoryBackupJson({
        uid: user.uid,
        shopProfile,
        category: 'charging',
        chargingTickets: filteredCharging,
      });
      notify('success', `Downloaded ${filteredCharging.length} Charging bills as .json (restorable).`);
    }
  }, [
    user,
    shopProfile,
    activeTab,
    filteredCombined,
    filteredBattery,
    filteredTehzab,
    filteredTerminal,
    filteredReturns,
    filteredExpenses,
    filteredKhata,
    filteredCharging,
    notify,
  ]);

  const TABS: { id: HistoryCategory; label: string; count: number }[] = useMemo(
    () => [
      { id: 'combined', label: 'Combined Bills', count: combinedBills.length },
      { id: 'battery', label: 'Battery', count: sales.length },
      { id: 'tehzab', label: 'Tehzab', count: tehzabSales.length },
      { id: 'terminal', label: 'Terminal', count: terminalSales.length },
      { id: 'return', label: 'Return', count: returns.length },
      { id: 'charging', label: 'Charging', count: chargingTickets.length },
      { id: 'khata', label: 'Khata', count: khataEntries.length },
      { id: 'expenses', label: 'Kharcha', count: expenses.length },
    ],
    [
      combinedBills.length,
      sales.length,
      tehzabSales.length,
      terminalSales.length,
      returns.length,
      chargingTickets.length,
      khataEntries.length,
      expenses.length,
    ]
  );

  const totalPeriodRecords =
    financialSummary.batteryCount +
    financialSummary.chargingCount +
    financialSummary.tehzabCount +
    financialSummary.terminalCount +
    financialSummary.returnsCount +
    financialSummary.expensesCount;

  return (
    <div className="space-y-5">
      {/* HISTORY HEADER PROFIT & KHARCHA DASHBOARD (Synced Live With Date Filter) */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 pb-3 border-b border-slate-100">
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 font-display">
              Shop Profit, Kharcha &amp; History Dashboard
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Showing financial breakdown for{' '}
              <span className="font-semibold text-slate-800">{periodLabel}</span> ·{' '}
              <span className="font-mono-num">{totalPeriodRecords}</span> total records
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value as typeof dateFilter)}
              aria-label="Filter history dashboard by date range"
              className="h-10 px-3 text-xs font-semibold bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
            >
              <option value="all">All Dates</option>
              <option value="today">Today</option>
              <option value="month">This Month</option>
              <option value="custom">Specific Date</option>
            </select>

            {dateFilter === 'custom' && (
              <input
                type="date"
                value={customDate}
                onChange={(e) => setCustomDate(e.target.value)}
                className="h-10 px-3 text-xs font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              />
            )}

            <button
              type="button"
              onClick={handlePrintAllHistory}
              className="inline-flex items-center gap-1.5 h-10 px-4 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print All History Statement
            </button>
          </div>
        </div>

        {/* Row 1: Primary Headline KPIs (Gross Revenue, Net Profit, Total Kharcha, Returns) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
          <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/40">
            <p className="text-xs font-semibold text-slate-500">Total Gross Revenue</p>
            <p className="text-xl sm:text-2xl font-extrabold font-mono-num text-slate-900 mt-1 tabular-nums">
              {formatCurrency(financialSummary.grossRevenue, currency)}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">
              Battery + Charging + Tehzab + Terminal
            </p>
          </div>

          <div
            className={`border rounded-xl p-4 ${
              financialSummary.netProfit < 0
                ? 'border-red-200 bg-red-50/40'
                : 'border-emerald-200 bg-emerald-50/40'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-600">
                {financialSummary.netProfit < 0 ? 'Net Shop Loss' : 'Net Shop Profit'}
              </p>
              {financialSummary.netProfit < 0 ? (
                <TrendingDown className="w-4 h-4 text-red-600 shrink-0" />
              ) : (
                <TrendingUp className="w-4 h-4 text-emerald-600 shrink-0" />
              )}
            </div>
            <p
              className={`text-xl sm:text-2xl font-extrabold font-mono-num mt-1 tabular-nums ${
                financialSummary.netProfit < 0 ? 'text-red-700' : 'text-emerald-700'
              }`}
            >
              {formatCurrency(financialSummary.netProfit, currency)}
            </p>
            <p className="text-[11px] text-slate-600 mt-1">
              All Profits minus Refunds &amp; Daily Kharcha
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              setActiveTab('expenses');
              setConfirmDeleteId(null);
            }}
            className="border border-rose-200 bg-rose-50/40 hover:bg-rose-50/80 rounded-xl p-4 text-left transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-rose-700">Total Daily Kharcha</p>
              <Wallet className="w-4 h-4 text-rose-600 shrink-0" />
            </div>
            <p className="text-xl sm:text-2xl font-extrabold font-mono-num text-rose-700 mt-1 tabular-nums">
              {formatCurrency(financialSummary.totalExpenses, currency)}
            </p>
            <p className="text-[11px] text-rose-700/80 mt-1 font-mono-num">
              {financialSummary.expensesCount}{' '}
              {financialSummary.expensesCount === 1 ? 'expense' : 'expenses'} · Click to view
            </p>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('return');
              setConfirmDeleteId(null);
            }}
            className="border border-slate-200 hover:border-amber-300 bg-white rounded-xl p-4 text-left transition-colors cursor-pointer"
          >
            <p className="text-xs font-semibold text-slate-500">Returns &amp; Refunds</p>
            <p className="text-xl sm:text-2xl font-extrabold font-mono-num text-amber-700 mt-1 tabular-nums">
              {formatCurrency(financialSummary.returnsRefund, currency)}
            </p>
            <p className="text-[11px] text-slate-500 mt-1 font-mono-num">
              {financialSummary.returnsCount}{' '}
              {financialSummary.returnsCount === 1 ? 'return' : 'returns'} deducted
            </p>
          </button>
        </div>

        {/* Row 2: Separate Category-by-Category Profit & Income Breakdown */}
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2.5">
          <button
            type="button"
            onClick={() => {
              setActiveTab('battery');
              setConfirmDeleteId(null);
            }}
            className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
              activeTab === 'battery'
                ? 'border-blue-500 bg-blue-50/50'
                : 'border-slate-200 bg-white hover:border-slate-300'
            }`}
          >
            <p className="text-[11px] font-bold text-slate-500">Battery Sales</p>
            <p className="text-sm font-extrabold font-mono-num text-slate-900 mt-0.5 tabular-nums">
              {formatCurrency(financialSummary.batteryRevenue, currency)}
            </p>
            <p className="text-[11px] font-mono-num font-bold text-emerald-700 mt-0.5">
              Profit: {formatCurrency(financialSummary.batteryProfit, currency)}
            </p>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('charging');
              setConfirmDeleteId(null);
            }}
            className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
              activeTab === 'charging'
                ? 'border-amber-500 bg-amber-50/50'
                : 'border-slate-200 bg-white hover:border-slate-300'
            }`}
          >
            <p className="text-[11px] font-bold text-slate-500">Charging Income</p>
            <p className="text-sm font-extrabold font-mono-num text-amber-700 mt-0.5 tabular-nums">
              {formatCurrency(financialSummary.chargingIncome, currency)}
            </p>
            <p className="text-[11px] font-mono-num text-slate-500 mt-0.5">
              {financialSummary.chargingCount} jobs
            </p>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('tehzab');
              setConfirmDeleteId(null);
            }}
            className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
              activeTab === 'tehzab'
                ? 'border-cyan-500 bg-cyan-50/50'
                : 'border-slate-200 bg-white hover:border-slate-300'
            }`}
          >
            <p className="text-[11px] font-bold text-slate-500">Tehzab Income</p>
            <p className="text-sm font-extrabold font-mono-num text-cyan-800 mt-0.5 tabular-nums">
              {formatCurrency(financialSummary.tehzabIncome, currency)}
            </p>
            <p className="text-[11px] font-mono-num text-slate-500 mt-0.5">
              {financialSummary.tehzabLiters.toFixed(1)}L · {financialSummary.tehzabCount} bills
            </p>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('terminal');
              setConfirmDeleteId(null);
            }}
            className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
              activeTab === 'terminal'
                ? 'border-indigo-500 bg-indigo-50/50'
                : 'border-slate-200 bg-white hover:border-slate-300'
            }`}
          >
            <p className="text-[11px] font-bold text-slate-500">Terminal Income</p>
            <p className="text-sm font-extrabold font-mono-num text-indigo-700 mt-0.5 tabular-nums">
              {formatCurrency(financialSummary.terminalIncome, currency)}
            </p>
            <p className="text-[11px] font-mono-num text-slate-500 mt-0.5">
              {financialSummary.terminalCount} entries
            </p>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('return');
              setConfirmDeleteId(null);
            }}
            className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
              activeTab === 'return'
                ? 'border-red-500 bg-red-50/50'
                : 'border-slate-200 bg-white hover:border-slate-300'
            }`}
          >
            <p className="text-[11px] font-bold text-slate-500">Returns Refund</p>
            <p className="text-sm font-extrabold font-mono-num text-red-700 mt-0.5 tabular-nums">
              - {formatCurrency(financialSummary.returnsRefund, currency)}
            </p>
            <p className="text-[11px] font-mono-num text-slate-500 mt-0.5">
              {financialSummary.returnsCount} returns
            </p>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('expenses');
              setConfirmDeleteId(null);
            }}
            className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
              activeTab === 'expenses'
                ? 'border-rose-500 bg-rose-50/50'
                : 'border-slate-200 bg-white hover:border-slate-300'
            }`}
          >
            <p className="text-[11px] font-bold text-slate-500">Shop Kharcha</p>
            <p className="text-sm font-extrabold font-mono-num text-rose-700 mt-0.5 tabular-nums">
              - {formatCurrency(financialSummary.totalExpenses, currency)}
            </p>
            <p className="text-[11px] font-mono-num text-slate-500 mt-0.5">
              {financialSummary.expensesCount} entries
            </p>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('khata');
              setConfirmDeleteId(null);
            }}
            className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
              activeTab === 'khata'
                ? 'border-rose-500 bg-rose-50/50'
                : 'border-slate-200 bg-white hover:border-slate-300'
            }`}
          >
            <p className="text-[11px] font-bold text-slate-500">Khata Due</p>
            <p className="text-sm font-extrabold font-mono-num text-rose-700 mt-0.5 tabular-nums">
              {formatCurrency(dateScopedKhataSummary.remaining, currency)}
            </p>
            <p className="text-[11px] font-mono-num text-slate-500 mt-0.5">
              {dateScopedKhataSummary.openCount} pending
            </p>
          </button>
        </div>
      </section>

      {/* Top Category Tabs Bar (Combined | Battery | Tehzab | Terminal | Return | Charging | Kharcha) */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  setConfirmDeleteId(null);
                }}
                className={`px-3.5 py-2 text-xs font-bold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  activeTab === tab.id
                    ? tab.id === 'expenses'
                      ? 'bg-white text-rose-700 shadow-xs'
                      : 'bg-white text-blue-800 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}{' '}
                <span className="font-mono-num text-[11px] opacity-75 ml-1">
                  ({tab.count})
                </span>
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between lg:justify-end gap-4">
            <div className="text-left lg:text-right">
              <p className="text-[11px] text-slate-500">
                Filtered Total ({activeCount}{' '}
                {activeTab === 'expenses' ? 'expenses' : activeTab === 'khata' ? 'khata due' : 'bills'})
              </p>
              <p
                className={`text-base font-extrabold font-mono-num ${
                  activeTab === 'expenses' || activeTab === 'khata' ? 'text-rose-700' : 'text-slate-900'
                }`}
              >
                {formatCurrency(activeCategoryTotal, currency)}
              </p>
            </div>

            <button
              type="button"
              onClick={() => void handleExportJson()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-blue-800 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Download JSON
            </button>
          </div>
        </div>

        {/* Search & Date Filter Row */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-3 border-t border-slate-100">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={`Search ${activeTab} bills by receipt #, customer, mobile, or item...`}
              className="w-full h-11 sm:h-10 pl-9 pr-3 text-base sm:text-sm bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:border-blue-600"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value as typeof dateFilter)}
              aria-label="Filter by date range"
              className="h-11 sm:h-10 px-3 text-sm sm:text-xs font-semibold bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
            >
              <option value="all">All Dates</option>
              <option value="today">Today</option>
              <option value="month">This Month</option>
              <option value="custom">Specific Date</option>
            </select>

            {dateFilter === 'custom' && (
              <input
                type="date"
                value={customDate}
                onChange={(e) => setCustomDate(e.target.value)}
                className="h-11 sm:h-10 px-3 text-sm sm:text-xs font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              />
            )}

            {activeTab === 'charging' && (
              <div className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-lg">
                {(
                  [
                    { id: 'all', label: `All (${chargingCounts.all})` },
                    { id: 'not_received', label: `Not Received (${chargingCounts.notReceived})` },
                    { id: 'received', label: `Received (${chargingCounts.received})` },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setChargingStatusFilter(opt.id)}
                    className={`px-2.5 py-1.5 text-xs font-bold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      chargingStatusFilter === opt.id
                        ? opt.id === 'received'
                          ? 'bg-emerald-700 text-white'
                          : opt.id === 'not_received'
                          ? 'bg-red-600 text-white'
                          : 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Category Table Container */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {/* 0. COMBINED MULTI-ITEM POS BILLS */}
        {activeTab === 'combined' && (
          filteredCombined.length === 0 ? (
            <EmptyHistory label="combined multi-item" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                    <th className="py-3 px-5">Receipt No</th>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Customer</th>
                    <th className="py-3 px-4">Items &amp; Synced Pages</th>
                    <th className="py-3 px-4 text-right">Total</th>
                    <th className="py-3 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {visibleCombined.map((bill) => {
                    const totalQty = bill.items.reduce((acc, it) => acc + it.quantity, 0);
                    const linkedChgTickets = bill.items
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
                    const hasPendingChg = linkedChgTickets.some(
                      (t) => !isChargingTicketDelivered(t)
                    );
                    const allChgReceived = linkedChgTickets.length > 0 && !hasPendingChg;
                    const chgDeliveredDate = allChgReceived
                      ? linkedChgTickets
                          .map((t) => t.deliveredDate)
                          .filter(Boolean)
                          .sort()
                          .slice(-1)[0] || ''
                      : '';
                    return (
                      <tr
                        key={bill.id}
                        className={
                          allChgReceived
                            ? 'bg-emerald-50/25 hover:bg-emerald-50/50'
                            : hasPendingChg
                            ? 'bg-amber-50/25 hover:bg-amber-50/50'
                            : 'hover:bg-slate-50/70'
                        }
                      >
                        <td className="py-3.5 px-5 font-mono-num text-xs font-bold text-blue-800 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setActiveReceipt({ kind: 'combined', data: bill }, false)}
                            className="hover:underline cursor-pointer"
                          >
                            {bill.receiptNo}
                          </button>
                        </td>
                        <td className="py-3.5 px-4 font-mono-num text-xs text-slate-600 whitespace-nowrap">
                          {formatDateDisplay(bill.billDate)}
                        </td>
                        <td className="py-3.5 px-4">
                          <p className="font-semibold text-slate-900 text-xs">{bill.customerName}</p>
                          {bill.mobileNumber && (
                            <p className="font-mono-num text-[11px] text-slate-500">
                              {bill.mobileNumber}
                            </p>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-700">
                          <div className="space-y-0.5">
                            {bill.items.map((it, idx) => (
                              <p key={`${bill.id}_${idx}`} className="leading-snug">
                                <span className="font-semibold text-slate-900">{it.label}</span>
                                <span className="text-slate-500 font-mono-num">
                                  {' '}
                                  ×{it.quantity}
                                </span>
                                <span className="text-[10px] font-semibold text-slate-400 uppercase ml-1.5">
                                  [{BARCODE_CATEGORY_META[it.category].shortLabel}]
                                </span>
                              </p>
                            ))}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 mt-1">
                            <span className="text-[10px] text-slate-400 font-mono-num">
                              {bill.items.length} line{bill.items.length === 1 ? '' : 's'} ·{' '}
                              {totalQty} qty · {bill.paymentStatus === 'paid' ? 'Paid' : 'Pending'}
                            </span>
                            {hasPendingChg && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 border border-red-300 text-red-700 bg-red-50 text-[9.5px] font-extrabold uppercase tracking-wider rounded">
                                <Clock className="w-2.5 h-2.5" />
                                BATTERY NOT RECEIVED
                              </span>
                            )}
                            {allChgReceived && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 border-2 border-emerald-700 text-emerald-800 bg-emerald-50 text-[9.5px] font-black uppercase tracking-wider rounded -rotate-1">
                                <Stamp className="w-2.5 h-2.5" />
                                RECEIVED
                                {chgDeliveredDate ? ` · ${formatDateDisplay(chgDeliveredDate)}` : ''}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 font-mono-num text-xs font-bold text-slate-900 text-right whitespace-nowrap">
                          <div>{formatCurrency(bill.totalAmount, currency)}</div>
                          {bill.discount > 0 && (
                            <p className="text-[10px] font-medium text-emerald-700">
                              -{formatCurrency(bill.discount, currency)} disc
                            </p>
                          )}
                        </td>
                        <td className="py-3.5 px-5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {hasPendingChg && confirmDeleteId !== bill.id && (
                              <button
                                type="button"
                                onClick={() => void deliverCombinedBillCharging(bill.id)}
                                title="Mark Charging Battery Received"
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Receive
                              </button>
                            )}
                            <RowActions
                              id={bill.id}
                              confirmDeleteId={confirmDeleteId}
                              setConfirmDeleteId={setConfirmDeleteId}
                              onSee={() => setActiveReceipt({ kind: 'combined', data: bill }, false)}
                              onPrint={() => setActiveReceipt({ kind: 'combined', data: bill }, true)}
                              onWhatsApp={() =>
                                setActiveReceipt({ kind: 'combined', data: bill }, false, 'whatsapp')
                              }
                              onDelete={() => void deleteCombinedBill(bill.id)}
                            />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        )}

        {/* 1. BATTERY BILLS */}
        {activeTab === 'battery' && (
          filteredBattery.length === 0 ? (
            <EmptyHistory label="battery sale" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                    <th className="py-3 px-5">Receipt No</th>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Customer</th>
                    <th className="py-3 px-4">Battery &amp; Specs</th>
                    <th className="py-3 px-4">Warranty</th>
                    <th className="py-3 px-4 text-right">Amount</th>
                    <th className="py-3 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {visibleBattery.map((sale) => {
                    const warrantyEval =
                      batteryWarrantyMap.get(sale.id) ?? evaluateBatteryWarranty(sale);
                    const isWarrantyOut = warrantyEval.state === 'warranty_out';
                    return (
                      <tr
                        key={sale.id}
                        className={
                          isWarrantyOut
                            ? 'bg-red-50/30 hover:bg-red-50/55'
                            : 'hover:bg-slate-50/70'
                        }
                      >
                        <td className="py-3.5 px-5 font-mono-num text-xs font-bold text-blue-700 whitespace-nowrap">
                          {sale.receiptNo}
                        </td>
                        <td className="py-3.5 px-4 font-mono-num text-xs text-slate-600 whitespace-nowrap">
                          {formatDateDisplay(sale.saleDate)}
                        </td>
                        <td className="py-3.5 px-4">
                          <p className="font-semibold text-slate-900 text-xs">{sale.customerName}</p>
                          {sale.mobileNumber && (
                            <p className="font-mono-num text-[11px] text-slate-500">
                              {sale.mobileNumber}
                            </p>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-700">
                          <span className="font-semibold text-slate-900">{sale.batteryName}</span>{' '}
                          · {sale.capacityAh} Ah × {sale.quantity}
                        </td>
                        <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                          {isWarrantyOut ? (
                            <div className="space-y-0.5">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 border-2 border-red-700 text-red-700 bg-red-50 text-[10px] font-black uppercase tracking-wider rounded -rotate-1">
                                <Stamp className="w-3 h-3" />
                                WARRANTY OUT
                              </span>
                              {sale.warrantyClaimedDate && (
                                <p className="text-[10px] font-mono-num font-semibold text-red-700">
                                  {formatDateDisplay(sale.warrantyClaimedDate)}
                                </p>
                              )}
                            </div>
                          ) : warrantyEval.state === 'expired' ? (
                            <div className="space-y-0.5">
                              <span className="inline-flex items-center px-1.5 py-0.5 border border-amber-300 bg-amber-50 text-amber-800 text-[10px] font-extrabold uppercase tracking-wider rounded">
                                EXPIRED
                              </span>
                              <p className="text-[10px] text-slate-500">
                                {sale.warranty || '-'}
                              </p>
                            </div>
                          ) : warrantyEval.state === 'active' ? (
                            <div className="space-y-0.5">
                              <span className="inline-flex items-center px-1.5 py-0.5 border border-emerald-300 bg-emerald-50 text-emerald-800 text-[10px] font-extrabold uppercase tracking-wider rounded">
                                IN WARRANTY
                              </span>
                              <p className="text-[10px] font-mono-num text-slate-500">
                                {sale.warranty}
                              </p>
                            </div>
                          ) : (
                            <span className="text-slate-500">{sale.warranty || '-'}</span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 font-mono-num text-xs font-bold text-slate-900 text-right whitespace-nowrap">
                          <div>{formatCurrency(sale.totalAmount, currency)}</div>
                          {(sale.paidScrap || sale.paidBank || sale.paidCash) ? (
                            <p className="text-[10px] font-medium text-slate-500 mt-0.5">
                              {formatPaymentSplitSummary(sale.paidScrap, sale.paidBank, sale.paidCash, currency)}
                            </p>
                          ) : null}
                        </td>
                        <td className="py-3.5 px-5 text-right whitespace-nowrap">
                          <RowActions
                            id={sale.id}
                            confirmDeleteId={confirmDeleteId}
                            setConfirmDeleteId={setConfirmDeleteId}
                            onSee={() => setActiveReceipt({ kind: 'battery', data: sale }, false)}
                            onPrint={() => setActiveReceipt({ kind: 'battery', data: sale }, true)}
                            onWhatsApp={() =>
                              setActiveReceipt({ kind: 'battery', data: sale }, false, 'whatsapp')
                            }
                            onDelete={() => void deleteBatterySale(sale.id)}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        )}

        {/* 2. TEHZAB BILLS */}
        {activeTab === 'tehzab' && (
          filteredTehzab.length === 0 ? (
            <EmptyHistory label="tehzab" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                    <th className="py-3 px-5">Receipt No</th>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Customer</th>
                    <th className="py-3 px-4">Product &amp; Pack</th>
                    <th className="py-3 px-4 text-right">Qty</th>
                    <th className="py-3 px-4 text-right">Total</th>
                    <th className="py-3 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {visibleTehzab.map((tz) => (
                    <tr key={tz.id} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-5 font-mono-num text-xs font-bold text-emerald-700 whitespace-nowrap">
                        {tz.receiptNo}
                      </td>
                      <td className="py-3.5 px-4 font-mono-num text-xs text-slate-600 whitespace-nowrap">
                        {formatDateDisplay(tz.saleDate)}
                      </td>
                      <td className="py-3.5 px-4">
                        <p className="font-semibold text-slate-900 text-xs">{tz.customerName}</p>
                        {tz.mobileNumber && (
                          <p className="font-mono-num text-[11px] text-slate-500">
                            {tz.mobileNumber}
                          </p>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-700">
                        <span className="font-semibold text-slate-900">{tz.litersLabel}</span> ·{' '}
                        {tz.productType === 'distilled_water'
                          ? 'Distilled Water'
                          : tz.productType === 'electrolyte'
                          ? 'Electrolyte'
                          : 'Battery Acid (Tehzab)'}
                      </td>
                      <td className="py-3.5 px-4 font-mono-num text-xs text-slate-700 text-right">
                        {tz.quantity}
                      </td>
                      <td className="py-3.5 px-4 font-mono-num text-xs font-bold text-slate-900 text-right whitespace-nowrap">
                        {formatCurrency(tz.totalAmount, currency)}
                      </td>
                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        <RowActions
                          id={tz.id}
                          confirmDeleteId={confirmDeleteId}
                          setConfirmDeleteId={setConfirmDeleteId}
                          onSee={() => setActiveReceipt({ kind: 'tehzab', data: tz }, false)}
                          onPrint={() => setActiveReceipt({ kind: 'tehzab', data: tz }, true)}
                          onWhatsApp={() =>
                            setActiveReceipt({ kind: 'tehzab', data: tz }, false, 'whatsapp')
                          }
                          onDelete={() => void deleteTehzabSale(tz.id)}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}

        {/* 2B. TERMINAL BILLS (Saved without auto-print — Printable anytime on demand) */}
        {activeTab === 'terminal' && (
          filteredTerminal.length === 0 ? (
            <EmptyHistory label="terminal" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                    <th className="py-3 px-5">Date</th>
                    <th className="py-3 px-4">Terminal Item</th>
                    <th className="py-3 px-4 text-right">Amount</th>
                    <th className="py-3 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {visibleTerminal.map((trm) => (
                    <tr key={trm.id} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-5 font-mono-num text-xs text-slate-600 whitespace-nowrap">
                        {formatDateDisplay(trm.saleDate)}
                      </td>
                      <td className="py-3.5 px-4 text-xs font-semibold text-slate-900">
                        {trm.terminalName}
                      </td>
                      <td className="py-3.5 px-4 font-mono-num text-xs font-bold text-slate-900 text-right whitespace-nowrap">
                        {formatCurrency(trm.price, currency)}
                      </td>
                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        <RowActions
                          id={trm.id}
                          confirmDeleteId={confirmDeleteId}
                          setConfirmDeleteId={setConfirmDeleteId}
                          onSee={() => openTerminalReceipt(trm, false)}
                          onPrint={() => openTerminalReceipt(trm, true)}
                          onWhatsApp={() => openTerminalReceipt(trm, false, 'whatsapp')}
                          onDelete={() => void deleteTerminalSale(trm.id)}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}

        {/* 3. RETURN BILLS */}
        {activeTab === 'return' && (
          filteredReturns.length === 0 ? (
            <EmptyHistory label="return" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                    <th className="py-3 px-5">Return #</th>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Customer</th>
                    <th className="py-3 px-4">Battery &amp; Type</th>
                    <th className="py-3 px-4">Orig. Bill</th>
                    <th className="py-3 px-4 text-right">Refund</th>
                    <th className="py-3 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {visibleReturns.map((ret) => (
                    <tr key={ret.id} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-5 font-mono-num text-xs font-bold text-red-700 whitespace-nowrap">
                        {ret.receiptNo}
                      </td>
                      <td className="py-3.5 px-4 font-mono-num text-xs text-slate-600 whitespace-nowrap">
                        {formatDateDisplay(ret.returnDate)}
                      </td>
                      <td className="py-3.5 px-4">
                        <p className="font-semibold text-slate-900 text-xs">{ret.customerName}</p>
                        {ret.mobileNumber && (
                          <p className="font-mono-num text-[11px] text-slate-500">
                            {ret.mobileNumber}
                          </p>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-700">
                        <span className="font-semibold text-slate-900">{ret.batteryName}</span> ·{' '}
                        {ret.returnType.replace('_', ' ')}
                      </td>
                      <td className="py-3.5 px-4 font-mono-num text-xs text-slate-500 whitespace-nowrap">
                        {ret.originalReceiptNo || '-'}
                      </td>
                      <td className="py-3.5 px-4 font-mono-num text-xs font-bold text-red-700 text-right whitespace-nowrap">
                        {formatCurrency(ret.refundAmount, currency)}
                      </td>
                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        <RowActions
                          id={ret.id}
                          confirmDeleteId={confirmDeleteId}
                          setConfirmDeleteId={setConfirmDeleteId}
                          onSee={() => setActiveReceipt({ kind: 'return', data: ret }, false)}
                          onPrint={() => setActiveReceipt({ kind: 'return', data: ret }, true)}
                          onWhatsApp={() =>
                            setActiveReceipt({ kind: 'return', data: ret }, false, 'whatsapp')
                          }
                          onDelete={() => void deleteBatteryReturn(ret.id)}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}

        {/* 4. CHARGING BILLS */}
        {activeTab === 'charging' && (
          filteredCharging.length === 0 ? (
            <EmptyHistory label="charging" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                    <th className="py-3 px-5">Receipt No</th>
                    <th className="py-3 px-4">Drop Date</th>
                    <th className="py-3 px-4">Customer</th>
                    <th className="py-3 px-4">Battery &amp; Volts</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Fee</th>
                    <th className="py-3 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {visibleCharging.map((chg) => {
                    const handover = getChargingHandoverSummary(chg);
                    const isReceived = handover.isComplete;
                    return (
                      <tr
                        key={chg.id}
                        className={
                          isReceived
                            ? 'bg-emerald-50/25 hover:bg-emerald-50/50'
                            : 'hover:bg-slate-50/70'
                        }
                      >
                        <td className="py-3.5 px-5 font-mono-num text-xs font-bold text-amber-700 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setActiveReceipt({ kind: 'charging', data: chg }, false)}
                            className="hover:underline cursor-pointer"
                            title="Open bill with stamp"
                          >
                            {chg.receiptNo}
                          </button>
                        </td>
                        <td className="py-3.5 px-4 font-mono-num text-xs text-slate-600 whitespace-nowrap">
                          {formatDateDisplay(chg.dropDate)}
                        </td>
                        <td className="py-3.5 px-4">
                          <p className="font-semibold text-slate-900 text-xs">{chg.customerName}</p>
                          {chg.mobileNumber && (
                            <p className="font-mono-num text-[11px] text-slate-500">
                              {chg.mobileNumber}
                            </p>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-700">
                          {resolveChargingBatteries(chg).map((battery) => (
                            <span key={battery.id} className="block">
                              <span className="font-semibold text-slate-900">
                                {battery.batteryName}
                              </span>{' '}
                              <span className="font-mono-num">{battery.voltage}</span>
                            </span>
                          ))}
                        </td>
                        <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                          {isReceived ? (
                            <div className="space-y-0.5">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 border-2 border-emerald-700 text-emerald-800 bg-emerald-50 text-[10px] font-black uppercase tracking-wider rounded -rotate-1">
                                <Stamp className="w-3 h-3" />
                                RECEIVED
                              </span>
                              {chg.deliveredDate && (
                                <p className="text-[10px] font-mono-num font-semibold text-emerald-800">
                                  {formatDateDisplay(chg.deliveredDate)}
                                </p>
                              )}
                            </div>
                          ) : handover.receivedCount > 0 ? (
                            <div className="space-y-0.5">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 border border-amber-400 text-amber-800 bg-amber-50 text-[10px] font-extrabold uppercase tracking-wider rounded">
                                PARTIAL · {handover.receivedCount}/{handover.totalCount}
                              </span>
                              {chg.deliveredDate && (
                                <p className="text-[10px] font-mono-num font-semibold text-amber-800">
                                  {formatDateDisplay(chg.deliveredDate)}
                                </p>
                              )}
                            </div>
                          ) : (
                            <div className="space-y-0.5">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 border border-red-300 text-red-700 bg-red-50 text-[10px] font-extrabold uppercase tracking-wider rounded">
                                <Clock className="w-3 h-3" />
                                NOT RECEIVED
                              </span>
                              <p className="text-[10px] font-semibold text-slate-500">
                                {chg.status === 'ready' ? 'Ready' : 'Charging'} ·{' '}
                                {chg.paymentStatus === 'paid' ? 'Paid' : 'Pending'}
                              </p>
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 font-mono-num text-xs font-bold text-slate-900 text-right whitespace-nowrap">
                          {formatCurrency(chg.amount, currency)}
                        </td>
                        <td className="py-3.5 px-5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {!isReceived && confirmDeleteId !== chg.id && (
                              <button
                                type="button"
                                onClick={() => setActiveReceipt({ kind: 'charging', data: chg }, false)}
                                title="Open battery handover options"
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Receive
                              </button>
                            )}
                            <RowActions
                              id={chg.id}
                              confirmDeleteId={confirmDeleteId}
                              setConfirmDeleteId={setConfirmDeleteId}
                              onSee={() => setActiveReceipt({ kind: 'charging', data: chg }, false)}
                              onPrint={() => setActiveReceipt({ kind: 'charging', data: chg }, true)}
                              onWhatsApp={() =>
                                setActiveReceipt({ kind: 'charging', data: chg }, false, 'whatsapp')
                              }
                              onDelete={() => void deleteChargingTicket(chg.id)}
                            />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        )}

        {/* 5. DAILY SHOP KHARCHA / EXPENSES (Save-Only — No Individual Receipt Print) */}
        {activeTab === 'expenses' && (
          filteredExpenses.length === 0 ? (
            <EmptyHistory label="daily kharcha / expense" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                    <th className="py-3 px-5">Date</th>
                    <th className="py-3 px-4">Expense / Kya Aaya Tha</th>
                    <th className="py-3 px-4">Note</th>
                    <th className="py-3 px-4 text-right">Amount</th>
                    <th className="py-3 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {visibleExpenses.map((exp) => (
                    <tr key={exp.id} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-5 font-mono-num text-xs text-slate-600 whitespace-nowrap">
                        {formatDateDisplay(exp.expenseDate)}
                      </td>
                      <td className="py-3.5 px-4 text-xs font-semibold text-slate-900">
                        {exp.expenseName}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-500">
                        {exp.notes ? (
                          <span className="inline-flex items-center gap-1">
                            <FileText className="w-3 h-3 text-slate-400 shrink-0" />
                            <span>{exp.notes}</span>
                          </span>
                        ) : (
                          '-'
                        )}
                      </td>
                      <td className="py-3.5 px-4 font-mono-num text-xs font-bold text-rose-700 text-right whitespace-nowrap">
                        {formatCurrency(exp.amount, currency)}
                      </td>
                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        {confirmDeleteId === exp.id ? (
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                void deleteExpense(exp.id);
                                setConfirmDeleteId(null);
                              }}
                              className="text-xs font-semibold text-red-700 hover:underline cursor-pointer"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-2">
                            <span className="text-[11px] font-medium text-slate-400">
                              Saved only
                            </span>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(exp.id)}
                              aria-label="Delete expense"
                              className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}

        {activeTab === 'khata' && (
          filteredKhata.length === 0 ? (
            <EmptyHistory label="Khata" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    <th className="py-3 px-5">Ref #</th>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Customer</th>
                    <th className="py-3 px-4">Category &amp; Item</th>
                    <th className="py-3 px-4 text-right">Total</th>
                    <th className="py-3 px-4 text-right">Paid</th>
                    <th className="py-3 px-4 text-right">Remaining</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {visibleKhata.map((k) => (
                    <tr key={k.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3.5 px-5 font-mono-num font-bold text-blue-700 whitespace-nowrap">
                        {k.linkedReceiptNo || k.receiptNo}
                      </td>
                      <td className="py-3.5 px-4 font-mono-num text-slate-600 whitespace-nowrap">
                        {formatDateDisplay(k.billDate)}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-900">{k.customerName}</div>
                        {k.mobileNumber && (
                          <div className="text-[11px] text-slate-500 font-mono-num">{k.mobileNumber}</div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 max-w-[240px]">
                        <div className="font-medium text-slate-800 truncate">{k.itemSummary}</div>
                        <div className="text-[11px] text-slate-500 capitalize">{k.sourceType}</div>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-num tabular-nums text-slate-700 whitespace-nowrap">
                        {formatCurrency(k.totalAmount, currency)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-num tabular-nums text-emerald-700 whitespace-nowrap">
                        {formatCurrency(k.paidAmount, currency)}
                      </td>
                      <td
                        className={`py-3.5 px-4 text-right font-mono-num tabular-nums font-bold whitespace-nowrap ${
                          k.remainingAmount > 0 ? 'text-rose-700' : 'text-slate-400'
                        }`}
                      >
                        {formatCurrency(k.remainingAmount, currency)}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span
                          className={`font-semibold ${
                            k.status === 'cleared'
                              ? 'text-emerald-700'
                              : k.status === 'partial'
                                ? 'text-amber-700'
                                : 'text-rose-700'
                          }`}
                        >
                          {k.status === 'cleared' ? 'Cleared' : k.status === 'partial' ? 'Partial' : 'Pending'}
                        </span>
                      </td>
                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        {confirmDeleteId === k.id ? (
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                void deleteKhataEntry(k.id);
                                setConfirmDeleteId(null);
                              }}
                              className="text-xs font-semibold text-red-700 hover:underline cursor-pointer"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            {k.remainingAmount > 0 && (
                              <button
                                type="button"
                                onClick={() => void clearKhataEntry(k.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-700 hover:bg-emerald-800 text-white font-semibold cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Clear
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(k.id)}
                              aria-label="Delete khata entry"
                              className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}

        {activeCount > visibleLimit && (
          <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row items-center justify-between gap-2">
            <p className="text-xs text-slate-500 font-mono-num">
              Showing {Math.min(visibleLimit, activeCount)} of {activeCount}{' '}
              {activeTab === 'expenses' ? 'expenses' : 'bills'}
            </p>
            <button
              type="button"
              onClick={handleLoadMore}
              className="px-4 py-2 text-xs font-bold text-blue-700 bg-white border border-blue-200 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer"
            >
              Show {Math.min(HISTORY_PAGE_SIZE, activeCount - visibleLimit)} more (
              {activeCount - visibleLimit} remaining)
            </button>
          </div>
        )}
      </div>

      {/* Dedicated A4 All-History & Profit Statement Print Portal */}
      {printingStatement && (
        <HistoryStatementPrintPortal
          shopProfile={shopProfile}
          currency={currency}
          periodLabel={periodLabel}
          summary={financialSummary}
          batterySales={dateScopedBattery}
          chargingTickets={dateScopedCharging}
          tehzabSales={dateScopedTehzab}
          terminalSales={dateScopedTerminal}
          returns={dateScopedReturns}
          expenses={dateScopedExpenses}
          inventory={inventory}
        />
      )}
    </div>
  );
});

const EmptyHistory = React.memo(function EmptyHistory({ label }: { label: string }) {
  return (
    <div className="p-12 text-center">
      <p className="text-sm font-bold text-slate-900">No {label} bills found</p>
      <p className="text-xs text-slate-500 mt-1">
        New {label} receipts will automatically appear in this category tab.
      </p>
    </div>
  );
});

const RowActions = React.memo(function RowActions({
  id,
  confirmDeleteId,
  setConfirmDeleteId,
  onSee,
  onPrint,
  onWhatsApp,
  onDelete,
}: {
  id: string;
  confirmDeleteId: string | null;
  setConfirmDeleteId: (v: string | null) => void;
  onSee: () => void;
  onPrint: () => void;
  onWhatsApp: () => void;
  onDelete: () => void;
}) {
  if (confirmDeleteId === id) {
    return (
      <div className="inline-flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            onDelete();
            setConfirmDeleteId(null);
          }}
          className="text-xs font-semibold text-red-700 hover:underline cursor-pointer"
        >
          Confirm
        </button>
        <button
          type="button"
          onClick={() => setConfirmDeleteId(null)}
          className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
        >
          Cancel
        </button>
      </div>
    );
  }

  return (
    <div className="inline-flex items-center gap-1.5">
      <button
        type="button"
        onClick={onSee}
        title="View Receipt"
        className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
      >
        <Eye className="w-3.5 h-3.5" />
        See
      </button>
      <button
        type="button"
        onClick={onPrint}
        title="Print Receipt Now"
        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md cursor-pointer"
      >
        <Printer className="w-3.5 h-3.5" />
        Print
      </button>
      <button
        type="button"
        onClick={onWhatsApp}
        title="Send Bill via WhatsApp"
        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-md cursor-pointer"
      >
        <MessageCircle className="w-3.5 h-3.5" />
        WhatsApp
      </button>
      <button
        type="button"
        onClick={() => setConfirmDeleteId(id)}
        aria-label="Delete bill"
        className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md cursor-pointer"
      >
        <Trash2 className="w-3.5 h-3.5" />
      </button>
    </div>
  );
});
