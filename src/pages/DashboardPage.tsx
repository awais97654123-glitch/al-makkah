import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Printer,
  ArrowUpRight,
  ShoppingCart,
  BatteryCharging,
  Droplets,
  Package,
  Cable,
  Wallet,
  RotateCcw,
  History,
  TrendingUp,
  Layers,
} from 'lucide-react';
import { useShop } from '../context/ShopContext';
import type { NavPage } from '../types/pos';
import { formatCurrency, formatDateDisplay, getTodayDateString } from '../utils/validation';
import { resolveSaleFinancials } from '../utils/profit';
import { lazyWithRetry } from '../utils/lazyRetry';
import { DashboardUniversalSearch } from '../components/DashboardUniversalSearch';
import { DashboardStatementPrintPortal } from '../components/DashboardStatementPrintPortal';
import type { OverallProfitChartDatum } from '../components/OverallProfitLineChart';

const OverallProfitLineChart = lazyWithRetry(() =>
  import('../components/OverallProfitLineChart').then((m) => ({
    default: m.OverallProfitLineChart,
  }))
);

interface DashboardPageProps {
  onNavigate: (page: NavPage) => void;
  onOpenScanner: () => void;
  onOpenBillInScanner: (receiptNo: string) => void;
}

type DatePreset = 'daily' | 'weekly' | 'monthly' | 'custom';
type ProfitStreamFocus = 'all' | 'selling' | 'tehzab' | 'charging' | 'other';

function getDateParts(dateStr: string) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function formatYMD(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getWeekStart(endStr: string): string {
  const end = getDateParts(endStr);
  const start = new Date(end);
  start.setDate(end.getDate() - 6);
  return formatYMD(start);
}

function getMonthBounds(dateStr: string): { start: string; end: string; label: string } {
  const [y, m] = dateStr.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const last = new Date(y, m, 0);
  return {
    start: formatYMD(first),
    end: formatYMD(last),
    label: first.toLocaleDateString('en-US', { month: 'short', year: 'numeric' }),
  };
}

export const DashboardPage = React.memo(function DashboardPage({
  onNavigate,
  onOpenScanner,
  onOpenBillInScanner,
}: DashboardPageProps) {
  const {
    shopProfile,
    inventory,
    sales,
    chargingTickets,
    returns,
    tehzabSales,
    terminalSales,
    expenses,
    logActivity,
  } = useShop();

  const todayStr = getTodayDateString();

  const [preset, setPreset] = useState<DatePreset>('daily');
  const [startDate, setStartDate] = useState<string>(todayStr);
  const [endDate, setEndDate] = useState<string>(todayStr);
  const [activeStream, setActiveStream] = useState<ProfitStreamFocus>('all');
  const [chartMode, setChartMode] = useState<'trend' | 'comparison'>('trend');
  const [printingStatement, setPrintingStatement] = useState(false);

  const currency = shopProfile?.currency || 'Rs.';

  // Normalize range so start <= end always holds
  const { rangeStart, rangeEnd } = useMemo(() => {
    if (startDate <= endDate) return { rangeStart: startDate, rangeEnd: endDate };
    return { rangeStart: endDate, rangeEnd: startDate };
  }, [startDate, endDate]);

  const handleSelectPreset = useCallback(
    (next: Exclude<DatePreset, 'custom'>) => {
      const anchor = getTodayDateString();
      setPreset(next);
      if (next === 'daily') {
        setStartDate(anchor);
        setEndDate(anchor);
        return;
      }
      if (next === 'weekly') {
        setStartDate(getWeekStart(anchor));
        setEndDate(anchor);
        return;
      }
      const bounds = getMonthBounds(anchor);
      setStartDate(bounds.start);
      setEndDate(bounds.end);
    },
    []
  );

  const handleStartDateChange = useCallback((value: string) => {
    if (!value) return;
    setStartDate(value);
    setPreset('custom');
    setEndDate((prev) => (value > prev ? value : prev));
  }, []);

  const handleEndDateChange = useCallback((value: string) => {
    if (!value) return;
    setEndDate(value);
    setPreset('custom');
    setStartDate((prev) => (value < prev ? value : prev));
  }, []);

  const computeRangeFinancials = useCallback(
    (from: string, to: string) => {
      let batteryRevenue = 0;
      let batteryCost = 0;
      let batteryProfit = 0;
      let batteryUnitsSold = 0;
      let batteryCount = 0;
      for (const s of sales) {
        if (s.saleDate >= from && s.saleDate <= to) {
          const fin = resolveSaleFinancials(s, inventory);
          batteryRevenue += s.totalAmount;
          batteryCost += fin.totalCost;
          batteryProfit += fin.profit;
          batteryUnitsSold += s.quantity;
          batteryCount += 1;
        }
      }

      let chargingIncome = 0;
      let chargingCount = 0;
      for (const c of chargingTickets) {
        if (c.dropDate >= from && c.dropDate <= to) {
          chargingIncome += c.amount;
          chargingCount += 1;
        }
      }

      let tehzabIncome = 0;
      let tehzabLiters = 0;
      let tehzabCount = 0;
      for (const t of tehzabSales) {
        if (t.saleDate >= from && t.saleDate <= to) {
          tehzabIncome += t.totalAmount;
          tehzabLiters += t.litersNumeric * t.quantity;
          tehzabCount += 1;
        }
      }

      let terminalIncome = 0;
      let terminalCount = 0;
      for (const trm of terminalSales) {
        if (trm.saleDate >= from && trm.saleDate <= to) {
          terminalIncome += trm.price;
          terminalCount += 1;
        }
      }

      let totalRefunds = 0;
      let returnsCount = 0;
      for (const r of returns) {
        if (r.returnDate >= from && r.returnDate <= to) {
          totalRefunds += r.refundAmount;
          returnsCount += 1;
        }
      }

      let totalExpenses = 0;
      let expensesCount = 0;
      for (const exp of expenses) {
        if (exp.expenseDate >= from && exp.expenseDate <= to) {
          totalExpenses += exp.amount;
          expensesCount += 1;
        }
      }

      const grossRevenue = batteryRevenue + chargingIncome + tehzabIncome + terminalIncome;
      const otherNet = terminalIncome - totalExpenses - totalRefunds;
      const otherCount = terminalCount + expensesCount + returnsCount;
      const netCashflow = grossRevenue - totalRefunds - totalExpenses;
      const overallNetProfit =
        batteryProfit + chargingIncome + tehzabIncome + terminalIncome - totalRefunds - totalExpenses;
      const totalOrdersCount = batteryCount + chargingCount + tehzabCount + terminalCount;

      return {
        batteryRevenue,
        batteryCost,
        batteryProfit,
        batteryUnitsSold,
        batteryCount,
        chargingIncome,
        chargingCount,
        tehzabIncome,
        tehzabLiters,
        tehzabCount,
        terminalIncome,
        terminalCount,
        totalRefunds,
        returnsCount,
        totalExpenses,
        expensesCount,
        otherNet,
        otherCount,
        grossRevenue,
        netCashflow,
        overallNetProfit,
        totalOrdersCount,
      };
    },
    [sales, inventory, chargingTickets, tehzabSales, terminalSales, returns, expenses]
  );

  // Quick Benchmarks (Today, Last 7 Days, This Month)
  const benchmarks = useMemo(() => {
    const weekStart = getWeekStart(todayStr);
    const month = getMonthBounds(todayStr);
    return {
      today: computeRangeFinancials(todayStr, todayStr),
      weekly: computeRangeFinancials(weekStart, todayStr),
      monthly: computeRangeFinancials(month.start, month.end),
      weekStart,
      monthStart: month.start,
      monthEnd: month.end,
      monthLabel: month.label,
    };
  }, [computeRangeFinancials, todayStr]);

  // Active Date Range Financials + Live Inventory / Charging counts
  const stats = useMemo(() => {
    const fin = computeRangeFinancials(rangeStart, rangeEnd);

    let totalStockUnits = 0;
    let inventoryCostValue = 0;
    let inventoryRetailValue = 0;
    let lowStockItems = 0;
    for (const item of inventory) {
      totalStockUnits += item.quantity;
      inventoryCostValue += item.purchasePrice * item.quantity;
      inventoryRetailValue += item.sellingPrice * item.quantity;
      if (item.quantity <= item.minStockAlert) lowStockItems += 1;
    }

    let activeChargingCount = 0;
    let readyChargingCount = 0;
    for (const c of chargingTickets) {
      if (c.status !== 'delivered') activeChargingCount += 1;
      if (c.status === 'ready') readyChargingCount += 1;
    }

    return {
      ...fin,
      totalStockUnits,
      inventoryCostValue,
      inventoryRetailValue,
      lowStockItems,
      activeChargingCount,
      readyChargingCount,
    };
  }, [computeRangeFinancials, rangeStart, rangeEnd, inventory, chargingTickets]);

  // Pick metric & color for the single Net Profit Graph based on active category box
  const streamMeta = useMemo(() => {
    switch (activeStream) {
      case 'selling':
        return {
          title: 'Selling Net Profit & Bills Graph',
          metricLabel: 'Selling Net Profit',
          color: '#2563EB',
          subtitle: 'Battery selling net profit (Sales − Purchase Cost) & bills count',
        };
      case 'tehzab':
        return {
          title: 'Tehzab Sales & Bills Graph',
          metricLabel: 'Tehzab Sales',
          color: '#0891B2',
          subtitle: 'Tehzab & battery water sales revenue & bills count',
        };
      case 'charging':
        return {
          title: 'Charging Income & Jobs Graph',
          metricLabel: 'Charging Income',
          color: '#D97706',
          subtitle: 'Battery charging revenue & total jobs count',
        };
      case 'other':
        return {
          title: 'Other (Terminal − Kharcha & Refunds) Graph',
          metricLabel: 'Other Net',
          color: '#E11D48',
          subtitle: 'Terminal sales minus Daily Kharcha & Returns + entries count',
        };
      default:
        return {
          title: 'Net Profit & Bills Graph',
          metricLabel: 'Net Profit',
          color: '#059669',
          subtitle: 'Selling Profit + Tehzab + Charging + Terminal minus Kharcha & Refunds',
        };
    }
  }, [activeStream]);

  // Build day-by-day timeline for the selected range (if single day selected, plot 7-day trend ending on that day so the graph shows meaningful context!)
  const timelineSeries = useMemo(() => {
    const isSingleDay = rangeStart === rangeEnd;
    const trendStart = isSingleDay ? getWeekStart(rangeEnd) : rangeStart;
    const trendEnd = rangeEnd;

    const startObj = getDateParts(trendStart);
    const endObj = getDateParts(trendEnd);
    const diffDays = Math.max(
      1,
      Math.round((endObj.getTime() - startObj.getTime()) / (1000 * 60 * 60 * 24)) + 1
    );

    // Guard against huge multi-year custom spans by bucketing into days up to 90 days, else monthly buckets
    if (diffDays > 92) {
      const monthMap = new Map<
        string,
        {
          key: string;
          label: string;
          fullLabel: string;
          batteryRevenue: number;
          batteryProfit: number;
          batteryCount: number;
          chargingIncome: number;
          chargingCount: number;
          tehzabIncome: number;
          tehzabCount: number;
          terminalIncome: number;
          terminalCount: number;
          refunds: number;
          returnsCount: number;
          expenses: number;
          expensesCount: number;
        }
      >();

      const cursor = new Date(startObj.getFullYear(), startObj.getMonth(), 1);
      const endMonth = new Date(endObj.getFullYear(), endObj.getMonth(), 1);
      while (cursor <= endMonth) {
        const key = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}`;
        const lbl = cursor.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
        monthMap.set(key, {
          key,
          label: lbl,
          fullLabel: cursor.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
          batteryRevenue: 0,
          batteryProfit: 0,
          batteryCount: 0,
          chargingIncome: 0,
          chargingCount: 0,
          tehzabIncome: 0,
          tehzabCount: 0,
          terminalIncome: 0,
          terminalCount: 0,
          refunds: 0,
          returnsCount: 0,
          expenses: 0,
          expensesCount: 0,
        });
        cursor.setMonth(cursor.getMonth() + 1);
      }

      for (const s of sales) {
        if (s.saleDate >= trendStart && s.saleDate <= trendEnd) {
          const row = monthMap.get(s.saleDate.slice(0, 7));
          if (row) {
            const fin = resolveSaleFinancials(s, inventory);
            row.batteryRevenue += s.totalAmount;
            row.batteryProfit += fin.profit;
            row.batteryCount += 1;
          }
        }
      }
      for (const c of chargingTickets) {
        if (c.dropDate >= trendStart && c.dropDate <= trendEnd) {
          const row = monthMap.get(c.dropDate.slice(0, 7));
          if (row) {
            row.chargingIncome += c.amount;
            row.chargingCount += 1;
          }
        }
      }
      for (const t of tehzabSales) {
        if (t.saleDate >= trendStart && t.saleDate <= trendEnd) {
          const row = monthMap.get(t.saleDate.slice(0, 7));
          if (row) {
            row.tehzabIncome += t.totalAmount;
            row.tehzabCount += 1;
          }
        }
      }
      for (const trm of terminalSales) {
        if (trm.saleDate >= trendStart && trm.saleDate <= trendEnd) {
          const row = monthMap.get(trm.saleDate.slice(0, 7));
          if (row) {
            row.terminalIncome += trm.price;
            row.terminalCount += 1;
          }
        }
      }
      for (const r of returns) {
        if (r.returnDate >= trendStart && r.returnDate <= trendEnd) {
          const row = monthMap.get(r.returnDate.slice(0, 7));
          if (row) {
            row.refunds += r.refundAmount;
            row.returnsCount += 1;
          }
        }
      }
      for (const exp of expenses) {
        if (exp.expenseDate >= trendStart && exp.expenseDate <= trendEnd) {
          const row = monthMap.get(exp.expenseDate.slice(0, 7));
          if (row) {
            row.expenses += exp.amount;
            row.expensesCount += 1;
          }
        }
      }

      return Array.from(monthMap.values());
    }

    const days: {
      key: string;
      label: string;
      fullLabel: string;
      batteryRevenue: number;
      batteryProfit: number;
      batteryCount: number;
      chargingIncome: number;
      chargingCount: number;
      tehzabIncome: number;
      tehzabCount: number;
      terminalIncome: number;
      terminalCount: number;
      refunds: number;
      returnsCount: number;
      expenses: number;
      expensesCount: number;
    }[] = [];

    const cursor = getDateParts(trendStart);
    while (cursor <= endObj) {
      const key = formatYMD(cursor);
      const label =
        diffDays > 14
          ? cursor.toLocaleDateString('en-US', { day: 'numeric', month: 'short' })
          : cursor.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric' });
      days.push({
        key,
        label,
        fullLabel: formatDateDisplay(key),
        batteryRevenue: 0,
        batteryProfit: 0,
        batteryCount: 0,
        chargingIncome: 0,
        chargingCount: 0,
        tehzabIncome: 0,
        tehzabCount: 0,
        terminalIncome: 0,
        terminalCount: 0,
        refunds: 0,
        returnsCount: 0,
        expenses: 0,
        expensesCount: 0,
      });
      cursor.setDate(cursor.getDate() + 1);
    }

    const map = new Map(days.map((d) => [d.key, d]));

    for (const s of sales) {
      if (s.saleDate >= trendStart && s.saleDate <= trendEnd) {
        const row = map.get(s.saleDate);
        if (row) {
          const fin = resolveSaleFinancials(s, inventory);
          row.batteryRevenue += s.totalAmount;
          row.batteryProfit += fin.profit;
          row.batteryCount += 1;
        }
      }
    }
    for (const c of chargingTickets) {
      if (c.dropDate >= trendStart && c.dropDate <= trendEnd) {
        const row = map.get(c.dropDate);
        if (row) {
          row.chargingIncome += c.amount;
          row.chargingCount += 1;
        }
      }
    }
    for (const t of tehzabSales) {
      if (t.saleDate >= trendStart && t.saleDate <= trendEnd) {
        const row = map.get(t.saleDate);
        if (row) {
          row.tehzabIncome += t.totalAmount;
          row.tehzabCount += 1;
        }
      }
    }
    for (const trm of terminalSales) {
      if (trm.saleDate >= trendStart && trm.saleDate <= trendEnd) {
        const row = map.get(trm.saleDate);
        if (row) {
          row.terminalIncome += trm.price;
          row.terminalCount += 1;
        }
      }
    }
    for (const r of returns) {
      if (r.returnDate >= trendStart && r.returnDate <= trendEnd) {
        const row = map.get(r.returnDate);
        if (row) {
          row.refunds += r.refundAmount;
          row.returnsCount += 1;
        }
      }
    }
    for (const exp of expenses) {
      if (exp.expenseDate >= trendStart && exp.expenseDate <= trendEnd) {
        const row = map.get(exp.expenseDate);
        if (row) {
          row.expenses += exp.amount;
          row.expensesCount += 1;
        }
      }
    }

    return days;
  }, [
    rangeStart,
    rangeEnd,
    sales,
    inventory,
    chargingTickets,
    tehzabSales,
    terminalSales,
    returns,
    expenses,
  ]);

  const pickStreamValues = useCallback(
    (row: {
      overallNetProfit: number;
      batteryProfit: number;
      batteryCount: number;
      tehzabIncome: number;
      tehzabCount: number;
      chargingIncome: number;
      chargingCount: number;
      terminalIncome: number;
      terminalCount: number;
      totalRefunds: number;
      returnsCount: number;
      totalExpenses: number;
      expensesCount: number;
      totalOrdersCount: number;
    }) => {
      if (activeStream === 'selling') {
        return { primaryValue: row.batteryProfit, totalCount: row.batteryCount };
      }
      if (activeStream === 'tehzab') {
        return { primaryValue: row.tehzabIncome, totalCount: row.tehzabCount };
      }
      if (activeStream === 'charging') {
        return { primaryValue: row.chargingIncome, totalCount: row.chargingCount };
      }
      if (activeStream === 'other') {
        return {
          primaryValue: row.terminalIncome - row.totalExpenses - row.totalRefunds,
          totalCount: row.terminalCount + row.expensesCount + row.returnsCount,
        };
      }
      return { primaryValue: row.overallNetProfit, totalCount: row.totalOrdersCount };
    },
    [activeStream]
  );

  // Single Net Profit & Count Chart Data
  const profitChartData = useMemo<OverallProfitChartDatum[]>(() => {
    if (chartMode === 'comparison') {
      const items = [
        {
          label: 'Today',
          fullLabel: `Today (${formatDateDisplay(todayStr)})`,
          fin: benchmarks.today,
        },
        {
          label: 'Last 7 Days',
          fullLabel: `Weekly (${formatDateDisplay(benchmarks.weekStart)} – ${formatDateDisplay(todayStr)})`,
          fin: benchmarks.weekly,
        },
        {
          label: benchmarks.monthLabel,
          fullLabel: `Monthly (${benchmarks.monthLabel})`,
          fin: benchmarks.monthly,
        },
      ];
      return items.map(({ label, fullLabel, fin }) => {
        const picked = pickStreamValues(fin);
        return {
          label,
          fullLabel,
          primaryValue: picked.primaryValue,
          totalCount: picked.totalCount,
          overallProfit: fin.overallNetProfit,
          batteryProfit: fin.batteryProfit,
          batteryCount: fin.batteryCount,
          chargingIncome: fin.chargingIncome,
          chargingCount: fin.chargingCount,
          tehzabIncome: fin.tehzabIncome,
          tehzabCount: fin.tehzabCount,
          terminalIncome: fin.terminalIncome,
          terminalCount: fin.terminalCount,
          refunds: fin.totalRefunds,
          returnsCount: fin.returnsCount,
          expenses: fin.totalExpenses,
          expensesCount: fin.expensesCount,
          grossRevenue: fin.grossRevenue,
        };
      });
    }

    return timelineSeries.map((d) => {
      const grossRevenue =
        d.batteryRevenue + d.chargingIncome + d.tehzabIncome + d.terminalIncome;
      const overallNetProfit =
        d.batteryProfit +
        d.chargingIncome +
        d.tehzabIncome +
        d.terminalIncome -
        d.refunds -
        d.expenses;
      const totalOrdersCount =
        d.batteryCount + d.chargingCount + d.tehzabCount + d.terminalCount;
      const picked = pickStreamValues({
        overallNetProfit,
        batteryProfit: d.batteryProfit,
        batteryCount: d.batteryCount,
        tehzabIncome: d.tehzabIncome,
        tehzabCount: d.tehzabCount,
        chargingIncome: d.chargingIncome,
        chargingCount: d.chargingCount,
        terminalIncome: d.terminalIncome,
        terminalCount: d.terminalCount,
        totalRefunds: d.refunds,
        returnsCount: d.returnsCount,
        totalExpenses: d.expenses,
        expensesCount: d.expensesCount,
        totalOrdersCount,
      });

      return {
        label: d.label,
        fullLabel: d.fullLabel,
        primaryValue: picked.primaryValue,
        totalCount: picked.totalCount,
        overallProfit: overallNetProfit,
        batteryProfit: d.batteryProfit,
        batteryCount: d.batteryCount,
        chargingIncome: d.chargingIncome,
        chargingCount: d.chargingCount,
        tehzabIncome: d.tehzabIncome,
        tehzabCount: d.tehzabCount,
        terminalIncome: d.terminalIncome,
        terminalCount: d.terminalCount,
        refunds: d.refunds,
        returnsCount: d.returnsCount,
        expenses: d.expenses,
        expensesCount: d.expensesCount,
        grossRevenue,
      };
    });
  }, [chartMode, benchmarks, todayStr, timelineSeries, pickStreamValues]);

  const activeRangeLabel = useMemo(() => {
    if (rangeStart === rangeEnd) {
      return rangeStart === todayStr
        ? `Today · ${formatDateDisplay(rangeStart)}`
        : formatDateDisplay(rangeStart);
    }
    return `${formatDateDisplay(rangeStart)} – ${formatDateDisplay(rangeEnd)}`;
  }, [rangeStart, rangeEnd, todayStr]);

  const trendWindowLabel = useMemo(() => {
    if (rangeStart === rangeEnd) {
      return `Last 7 Days Ending ${formatDateDisplay(rangeEnd)}`;
    }
    return `${formatDateDisplay(rangeStart)} – ${formatDateDisplay(rangeEnd)}`;
  }, [rangeStart, rangeEnd]);

  useEffect(() => {
    if (!printingStatement) return;
    const handleAfterPrint = () => {
      setPrintingStatement(false);
    };
    window.addEventListener('afterprint', handleAfterPrint);
    const safetyTimer = window.setTimeout(() => {
      setPrintingStatement(false);
    }, 60000);
    return () => {
      window.removeEventListener('afterprint', handleAfterPrint);
      window.clearTimeout(safetyTimer);
    };
  }, [printingStatement]);

  const handlePrintReport = useCallback(() => {
    void logActivity({
      category: 'print',
      action: 'bill_print',
      title: 'Financial Statement Printed',
      detail: `Profit Statement (${activeRangeLabel}) printed from Dashboard.`,
    });
    setPrintingStatement(true);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.print();
      });
    });
  }, [logActivity, activeRangeLabel]);

  return (
    <div className="space-y-5">
      {/* 1. Universal Manual Bill Search + QR Scan Bar */}
      <DashboardUniversalSearch
        onNavigate={onNavigate}
        onOpenScanner={onOpenScanner}
        onOpenBillInScanner={onOpenBillInScanner}
      />

      {/* 2. Statement Period & Start-to-End Date Control Bar */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-lg font-extrabold tracking-tight text-slate-900 font-display">
              Net Profit Statement
            </h1>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <span className="text-xs font-mono-num font-semibold text-blue-700 tabular-nums">
              {activeRangeLabel}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            Gross Sales{' '}
            <span className="font-mono-num font-semibold text-slate-800">
              {formatCurrency(stats.grossRevenue, currency)}
            </span>{' '}
            · Cost{' '}
            <span className="font-mono-num font-semibold text-slate-700">
              {formatCurrency(stats.batteryCost, currency)}
            </span>{' '}
            · Kharcha{' '}
            <span className="font-mono-num font-semibold text-rose-700">
              −{formatCurrency(stats.totalExpenses, currency)}
            </span>{' '}
            · Refunds{' '}
            <span className="font-mono-num font-semibold text-red-700">
              −{formatCurrency(stats.totalRefunds, currency)}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Quick Period Presets */}
          <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg">
            {(
              [
                { id: 'daily', label: 'Today' },
                { id: 'weekly', label: 'Weekly' },
                { id: 'monthly', label: 'Monthly' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectPreset(item.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  preset === item.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {/* Start Date -> End Date Pickers */}
          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1">
            <label className="text-[11px] font-semibold text-slate-500 pl-1" htmlFor="dash-start">
              From
            </label>
            <input
              id="dash-start"
              type="date"
              value={startDate}
              onChange={(e) => handleStartDateChange(e.target.value)}
              aria-label="Start date"
              className="bg-white border border-slate-200 rounded-md px-2 py-1 text-xs font-mono-num text-slate-800 focus:outline-none focus:border-blue-600"
            />
            <label className="text-[11px] font-semibold text-slate-500 px-0.5" htmlFor="dash-end">
              To
            </label>
            <input
              id="dash-end"
              type="date"
              value={endDate}
              onChange={(e) => handleEndDateChange(e.target.value)}
              aria-label="End date"
              className="bg-white border border-slate-200 rounded-md px-2 py-1 text-xs font-mono-num text-slate-800 focus:outline-none focus:border-blue-600"
            />
          </div>

          <button
            type="button"
            onClick={handlePrintReport}
            className="no-print inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 hover:border-slate-300 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5 text-slate-500" />
            Print
          </button>
        </div>
      </section>

      {/* 3. Above-Graph Profit Statement Boxes: All, Selling, Tehzab, Charging, Other */}
      <section aria-label="Profit statement breakdown">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
          {/* Box 1: ALL — Total Remaining Net Profit */}
          <button
            type="button"
            onClick={() => setActiveStream('all')}
            className={`text-left rounded-xl p-4 sm:p-5 border transition-all cursor-pointer ${
              activeStream === 'all'
                ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                : 'bg-white text-slate-900 border-slate-200 hover:border-slate-300'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className={`text-xs font-semibold ${
                  activeStream === 'all' ? 'text-slate-300' : 'text-slate-500'
                }`}
              >
                All · Net Profit
              </span>
              <TrendingUp
                className={`w-4 h-4 shrink-0 ${
                  activeStream === 'all' ? 'text-emerald-400' : 'text-emerald-600'
                }`}
              />
            </div>
            <p
              className={`text-2xl font-extrabold font-mono-num mt-2 tabular-nums ${
                stats.overallNetProfit < 0
                  ? activeStream === 'all'
                    ? 'text-red-300'
                    : 'text-red-700'
                  : activeStream === 'all'
                    ? 'text-emerald-400'
                    : 'text-emerald-700'
              }`}
            >
              {formatCurrency(stats.overallNetProfit, currency)}
            </p>
            <p
              className={`text-[11px] mt-2 tabular-nums ${
                activeStream === 'all' ? 'text-slate-300' : 'text-slate-500'
              }`}
            >
              {stats.totalOrdersCount} bills · After Kharcha &amp; Refunds
            </p>
          </button>

          {/* Box 2: SELLING — Battery Selling Net Profit */}
          <button
            type="button"
            onClick={() => setActiveStream('selling')}
            className={`text-left rounded-xl p-4 sm:p-5 border transition-all cursor-pointer ${
              activeStream === 'selling'
                ? 'bg-blue-50/70 border-blue-600 ring-1 ring-blue-600/20'
                : 'bg-white border-slate-200 hover:border-blue-300'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-500">Selling Net</span>
              <ShoppingCart className="w-4 h-4 text-blue-600 shrink-0" />
            </div>
            <p
              className={`text-2xl font-extrabold font-mono-num mt-2 tabular-nums ${
                stats.batteryProfit < 0 ? 'text-red-700' : 'text-slate-900'
              }`}
            >
              {formatCurrency(stats.batteryProfit, currency)}
            </p>
            <p className="text-[11px] text-slate-500 mt-2 tabular-nums">
              Sales {formatCurrency(stats.batteryRevenue, currency)} · {stats.batteryCount} bills
            </p>
          </button>

          {/* Box 3: TEHZAB */}
          <button
            type="button"
            onClick={() => setActiveStream('tehzab')}
            className={`text-left rounded-xl p-4 sm:p-5 border transition-all cursor-pointer ${
              activeStream === 'tehzab'
                ? 'bg-cyan-50/70 border-cyan-600 ring-1 ring-cyan-600/20'
                : 'bg-white border-slate-200 hover:border-cyan-300'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-500">Tehzab</span>
              <Droplets className="w-4 h-4 text-cyan-600 shrink-0" />
            </div>
            <p className="text-2xl font-extrabold font-mono-num text-slate-900 mt-2 tabular-nums">
              {formatCurrency(stats.tehzabIncome, currency)}
            </p>
            <p className="text-[11px] text-slate-500 mt-2 tabular-nums">
              {stats.tehzabLiters.toFixed(1)}L sold · {stats.tehzabCount} bills
            </p>
          </button>

          {/* Box 4: CHARGING */}
          <button
            type="button"
            onClick={() => setActiveStream('charging')}
            className={`text-left rounded-xl p-4 sm:p-5 border transition-all cursor-pointer ${
              activeStream === 'charging'
                ? 'bg-amber-50/70 border-amber-500 ring-1 ring-amber-500/20'
                : 'bg-white border-slate-200 hover:border-amber-300'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-500">Charging</span>
              <BatteryCharging className="w-4 h-4 text-amber-600 shrink-0" />
            </div>
            <p className="text-2xl font-extrabold font-mono-num text-slate-900 mt-2 tabular-nums">
              {formatCurrency(stats.chargingIncome, currency)}
            </p>
            <p className="text-[11px] text-slate-500 mt-2 tabular-nums">
              {stats.chargingCount} jobs · {stats.activeChargingCount} in shop
            </p>
          </button>

          {/* Box 5: OTHER (Terminal, Kharcha & Refunds) */}
          <button
            type="button"
            onClick={() => setActiveStream('other')}
            className={`text-left rounded-xl p-4 sm:p-5 border transition-all cursor-pointer ${
              activeStream === 'other'
                ? 'bg-rose-50/70 border-rose-500 ring-1 ring-rose-500/20'
                : 'bg-white border-slate-200 hover:border-rose-300'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-500">Other &amp; Kharcha</span>
              <Layers className="w-4 h-4 text-rose-600 shrink-0" />
            </div>
            <p
              className={`text-2xl font-extrabold font-mono-num mt-2 tabular-nums ${
                stats.otherNet < 0 ? 'text-rose-700' : 'text-slate-900'
              }`}
            >
              {formatCurrency(stats.otherNet, currency)}
            </p>
            <p className="text-[11px] text-slate-500 mt-2 tabular-nums truncate">
              Trm {formatCurrency(stats.terminalIncome, currency)} · Exp −
              {formatCurrency(stats.totalExpenses, currency)}
            </p>
          </button>
        </div>
      </section>

      {/* 4. Single Focused Graph: Net Profit + Bills/Orders Count */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4 mb-4 border-b border-slate-100">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-base font-extrabold text-slate-900 font-display">
                {streamMeta.title}
              </h2>
              <span className="text-xs font-mono-num font-bold text-slate-600 tabular-nums">
                ·{' '}
                {activeStream === 'all'
                  ? `${stats.totalOrdersCount} bills`
                  : activeStream === 'selling'
                    ? `${stats.batteryCount} bills`
                    : activeStream === 'tehzab'
                      ? `${stats.tehzabCount} bills`
                      : activeStream === 'charging'
                        ? `${stats.chargingCount} jobs`
                        : `${stats.otherCount} entries`}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">{streamMeta.subtitle}</p>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            {/* Clickable Today / 7 Days / This Month Net Profit Benchmarks */}
            <div className="flex items-center gap-5 text-xs">
              {(
                [
                  {
                    id: 'daily' as const,
                    label: 'Today Net',
                    value: benchmarks.today.overallNetProfit,
                    count: benchmarks.today.totalOrdersCount,
                  },
                  {
                    id: 'weekly' as const,
                    label: '7 Days Net',
                    value: benchmarks.weekly.overallNetProfit,
                    count: benchmarks.weekly.totalOrdersCount,
                  },
                  {
                    id: 'monthly' as const,
                    label: benchmarks.monthLabel,
                    value: benchmarks.monthly.overallNetProfit,
                    count: benchmarks.monthly.totalOrdersCount,
                  },
                ]
              ).map((item) => {
                const isActive = preset === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectPreset(item.id)}
                    className={`text-left pb-0.5 border-b-2 transition-colors cursor-pointer ${
                      isActive ? 'border-emerald-600' : 'border-transparent hover:border-slate-300'
                    }`}
                  >
                    <span className="block text-[11px] text-slate-500 whitespace-nowrap">
                      {item.label}{' '}
                      <span className="font-mono-num text-slate-400">({item.count})</span>
                    </span>
                    <span
                      className={`font-mono-num font-extrabold tabular-nums whitespace-nowrap ${
                        item.value < 0
                          ? 'text-red-700'
                          : isActive
                            ? 'text-emerald-700'
                            : 'text-slate-900'
                      }`}
                    >
                      {formatCurrency(item.value, currency)}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Chart Mode Toggle */}
            <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg shrink-0">
              <button
                type="button"
                onClick={() => setChartMode('trend')}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  chartMode === 'trend'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Day-by-Day
              </button>
              <button
                type="button"
                onClick={() => setChartMode('comparison')}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  chartMode === 'comparison'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Daily / Weekly / Monthly
              </button>
            </div>
          </div>
        </div>

        <div className="h-80 min-h-[300px] w-full min-w-0">
          <Suspense
            fallback={
              <div className="h-full w-full rounded-lg bg-slate-50 border border-slate-100 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
                <div className="w-5 h-5 border-2 border-emerald-600 border-t-transparent rounded-full animate-spin" />
                <span>Loading net profit graph...</span>
              </div>
            }
          >
            <OverallProfitLineChart
              data={profitChartData}
              currency={currency}
              metricLabel={streamMeta.metricLabel}
              strokeColor={streamMeta.color}
            />
          </Suspense>
        </div>
      </section>

      {/* 5. Below-Graph Shop Department & Operations Summary Boxes */}
      <section aria-label="Shop operations breakdown" className="space-y-3">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <h2 className="text-sm font-bold text-slate-900 font-display">
            Shop Operations &amp; Category Breakdown
          </h2>
          <span className="text-xs text-slate-500 tabular-nums">{activeRangeLabel}</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Selling Details Box */}
          <button
            type="button"
            onClick={() => onNavigate('selling')}
            className="group bg-white border border-slate-200 hover:border-blue-300 rounded-xl p-5 text-left transition-colors cursor-pointer flex flex-col justify-between gap-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700 inline-flex items-center gap-2">
                <ShoppingCart className="w-4 h-4 text-blue-600 shrink-0" />
                Battery Selling
              </span>
              <ArrowUpRight className="w-4 h-4 text-slate-400 group-hover:text-blue-600 transition-colors shrink-0" />
            </div>
            <div>
              <p className="text-xl font-extrabold font-mono-num text-slate-900 tabular-nums">
                {formatCurrency(stats.batteryRevenue, currency)}
              </p>
              <p className="text-xs text-slate-500 mt-1 tabular-nums">
                Net Profit{' '}
                <span
                  className={`font-mono-num font-bold ${
                    stats.batteryProfit < 0 ? 'text-red-700' : 'text-emerald-700'
                  }`}
                >
                  {formatCurrency(stats.batteryProfit, currency)}
                </span>{' '}
                · {stats.batteryUnitsSold} units · {stats.batteryCount} bills
              </p>
            </div>
          </button>

          {/* Tehzab Details Box */}
          <button
            type="button"
            onClick={() => onNavigate('tehzab')}
            className="group bg-white border border-slate-200 hover:border-cyan-300 rounded-xl p-5 text-left transition-colors cursor-pointer flex flex-col justify-between gap-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700 inline-flex items-center gap-2">
                <Droplets className="w-4 h-4 text-cyan-600 shrink-0" />
                Tehzab &amp; Acid
              </span>
              <ArrowUpRight className="w-4 h-4 text-slate-400 group-hover:text-cyan-600 transition-colors shrink-0" />
            </div>
            <div>
              <p className="text-xl font-extrabold font-mono-num text-slate-900 tabular-nums">
                {formatCurrency(stats.tehzabIncome, currency)}
              </p>
              <p className="text-xs text-slate-500 mt-1 tabular-nums">
                {stats.tehzabLiters.toFixed(1)}L sold · {stats.tehzabCount} bills
              </p>
            </div>
          </button>

          {/* Charging Details Box */}
          <button
            type="button"
            onClick={() => onNavigate('charging')}
            className="group bg-white border border-slate-200 hover:border-amber-300 rounded-xl p-5 text-left transition-colors cursor-pointer flex flex-col justify-between gap-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700 inline-flex items-center gap-2">
                <BatteryCharging className="w-4 h-4 text-amber-600 shrink-0" />
                Battery Charging
              </span>
              <ArrowUpRight className="w-4 h-4 text-slate-400 group-hover:text-amber-600 transition-colors shrink-0" />
            </div>
            <div>
              <p className="text-xl font-extrabold font-mono-num text-slate-900 tabular-nums">
                {formatCurrency(stats.chargingIncome, currency)}
              </p>
              <p className="text-xs text-slate-500 mt-1 tabular-nums">
                {stats.chargingCount} jobs · {stats.activeChargingCount} active ·{' '}
                {stats.readyChargingCount} ready
              </p>
            </div>
          </button>

          {/* Terminal Details Box */}
          <button
            type="button"
            onClick={() => onNavigate('terminal')}
            className="group bg-white border border-slate-200 hover:border-indigo-300 rounded-xl p-5 text-left transition-colors cursor-pointer flex flex-col justify-between gap-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700 inline-flex items-center gap-2">
                <Cable className="w-4 h-4 text-indigo-600 shrink-0" />
                Terminal Sales
              </span>
              <ArrowUpRight className="w-4 h-4 text-slate-400 group-hover:text-indigo-600 transition-colors shrink-0" />
            </div>
            <div>
              <p className="text-xl font-extrabold font-mono-num text-slate-900 tabular-nums">
                {formatCurrency(stats.terminalIncome, currency)}
              </p>
              <p className="text-xs text-slate-500 mt-1 tabular-nums">
                {stats.terminalCount} {stats.terminalCount === 1 ? 'terminal' : 'terminals'} sold
              </p>
            </div>
          </button>

          {/* Daily Kharcha Box */}
          <button
            type="button"
            onClick={() => onNavigate('expenses')}
            className="group bg-white border border-slate-200 hover:border-rose-300 rounded-xl p-5 text-left transition-colors cursor-pointer flex flex-col justify-between gap-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700 inline-flex items-center gap-2">
                <Wallet className="w-4 h-4 text-rose-600 shrink-0" />
                Daily Kharcha
              </span>
              <ArrowUpRight className="w-4 h-4 text-slate-400 group-hover:text-rose-600 transition-colors shrink-0" />
            </div>
            <div>
              <p className="text-xl font-extrabold font-mono-num text-rose-700 tabular-nums">
                {formatCurrency(stats.totalExpenses, currency)}
              </p>
              <p className="text-xs text-slate-500 mt-1 tabular-nums">
                {stats.expensesCount} {stats.expensesCount === 1 ? 'entry' : 'entries'} deducted
              </p>
            </div>
          </button>

          {/* Returns & Refunds Box */}
          <button
            type="button"
            onClick={() => onNavigate('returns')}
            className="group bg-white border border-slate-200 hover:border-red-300 rounded-xl p-5 text-left transition-colors cursor-pointer flex flex-col justify-between gap-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700 inline-flex items-center gap-2">
                <RotateCcw className="w-4 h-4 text-red-600 shrink-0" />
                Returns &amp; Refunds
              </span>
              <ArrowUpRight className="w-4 h-4 text-slate-400 group-hover:text-red-600 transition-colors shrink-0" />
            </div>
            <div>
              <p className="text-xl font-extrabold font-mono-num text-red-700 tabular-nums">
                {formatCurrency(stats.totalRefunds, currency)}
              </p>
              <p className="text-xs text-slate-500 mt-1 tabular-nums">
                {stats.returnsCount} {stats.returnsCount === 1 ? 'return' : 'returns'} processed
              </p>
            </div>
          </button>

          {/* Shop Stock / Inventory Box */}
          <button
            type="button"
            onClick={() => onNavigate('inventory')}
            className="group bg-white border border-slate-200 hover:border-slate-300 rounded-xl p-5 text-left transition-colors cursor-pointer flex flex-col justify-between gap-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700 inline-flex items-center gap-2">
                <Package className="w-4 h-4 text-slate-700 shrink-0" />
                Shop Stock Value
              </span>
              <ArrowUpRight className="w-4 h-4 text-slate-400 group-hover:text-slate-800 transition-colors shrink-0" />
            </div>
            <div>
              <p className="text-xl font-extrabold font-mono-num text-slate-900 tabular-nums">
                {formatCurrency(stats.inventoryCostValue, currency)}
              </p>
              <p className="text-xs text-slate-500 mt-1 tabular-nums">
                {stats.totalStockUnits} units · Retail{' '}
                {formatCurrency(stats.inventoryRetailValue, currency)}
                {stats.lowStockItems > 0 ? ` · ${stats.lowStockItems} low` : ''}
              </p>
            </div>
          </button>

          {/* History & Full Ledger Box */}
          <button
            type="button"
            onClick={() => onNavigate('history')}
            className="group bg-white border border-slate-200 hover:border-blue-300 rounded-xl p-5 text-left transition-colors cursor-pointer flex flex-col justify-between gap-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700 inline-flex items-center gap-2">
                <History className="w-4 h-4 text-blue-700 shrink-0" />
                Full Ledger &amp; History
              </span>
              <ArrowUpRight className="w-4 h-4 text-slate-400 group-hover:text-blue-700 transition-colors shrink-0" />
            </div>
            <div>
              <p className="text-xl font-extrabold font-mono-num text-slate-900 tabular-nums">
                {formatCurrency(stats.netCashflow, currency)}
              </p>
              <p className="text-xs text-slate-500 mt-1 tabular-nums">
                Net cashflow · {stats.totalOrdersCount} total bills
              </p>
            </div>
          </button>
        </div>
      </section>

      {printingStatement && (
        <DashboardStatementPrintPortal
          shopProfile={shopProfile}
          currency={currency}
          periodLabel={activeRangeLabel}
          trendWindowLabel={trendWindowLabel}
          stats={stats}
          benchmarks={benchmarks}
          timelineSeries={timelineSeries}
        />
      )}
    </div>
  );
});
