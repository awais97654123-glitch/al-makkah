import React, { Suspense, useCallback, useMemo, useState } from 'react';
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
  BookOpen,
  Clock,
  CalendarDays,
  AlertTriangle,
} from 'lucide-react';
import { useShop } from '../context/ShopContext';
import type { NavPage } from '../types/pos';
import { formatCurrency, formatDateDisplay, getTodayDateString } from '../utils/validation';
import { resolveSaleFinancials } from '../utils/profit';
import { isChargingTicketDelivered } from '../utils/charging';
import { lazyWithRetry } from '../utils/lazyRetry';
import { DashboardUniversalSearch } from '../components/DashboardUniversalSearch';
import { FeatureUpdateDemo } from '../components/FeatureUpdateDemo';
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

type DatePreset = 'daily' | 'weekly' | 'monthly' | 'all' | 'custom';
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

function extractTimestampMs(ts: unknown): number | null {
  if (!ts) return null;
  if (typeof ts === 'number' && Number.isFinite(ts)) return ts;
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (typeof ts === 'object') {
    const maybe = ts as { toMillis?: () => number; seconds?: number; nanoseconds?: number };
    if (typeof maybe.toMillis === 'function') {
      const ms = maybe.toMillis();
      return Number.isFinite(ms) ? ms : null;
    }
    if (typeof maybe.seconds === 'number' && Number.isFinite(maybe.seconds)) {
      return maybe.seconds * 1000 + Math.floor((maybe.nanoseconds || 0) / 1e6);
    }
  }
  return null;
}

function formatTime12h(ms: number | null): string {
  if (ms === null) return '--:--';
  const d = new Date(ms);
  return d.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

function formatHourShort(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  if (h === 0) return '12a';
  if (h < 12) return `${h}a`;
  if (h === 12) return '12p';
  return `${h - 12}p`;
}

function isValidYMD(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

interface DaySummaryRow {
  date: string;
  billsCount: number;
  batteryRevenue: number;
  batteryProfit: number;
  tehzabIncome: number;
  chargingIncome: number;
  terminalIncome: number;
  expenses: number;
  refunds: number;
  khataDue: number;
  khataRecovered: number;
  netProfit: number;
}

interface TimelineActivityItem {
  id: string;
  kind: 'battery' | 'tehzab' | 'charging' | 'terminal' | 'return' | 'expense' | 'khata_new' | 'khata_pay';
  label: string;
  title: string;
  subtitle: string;
  receiptNo: string;
  amount: number;
  sign: '+' | '-' | 'info';
  timestampMs: number | null;
  hour: number | null;
  canOpenInScanner: boolean;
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
    khataEntries,
    logActivity,
  } = useShop();

  const todayStr = getTodayDateString();

  const [preset, setPreset] = useState<DatePreset>('daily');
  const [startDate, setStartDate] = useState<string>(todayStr);
  const [endDate, setEndDate] = useState<string>(todayStr);
  const [activeStream, setActiveStream] = useState<ProfitStreamFocus>('all');
  const [chartMode, setChartMode] = useState<'trend' | 'comparison'>('trend');
  const [timelineDate, setTimelineDate] = useState<string>(todayStr);
  const [activeDaysOnly, setActiveDaysOnly] = useState<boolean>(true);
  const [showAllDayRows, setShowAllDayRows] = useState<boolean>(false);

  const currency = shopProfile?.currency || 'Rs.';

  // Compute true earliest and latest record dates for "All Time" view
  const allTimeBounds = useMemo(() => {
    let min = todayStr;
    let max = todayStr;
    const consider = (d: string) => {
      if (!isValidYMD(d)) return;
      if (d < min) min = d;
      if (d > max) max = d;
    };
    for (const s of sales) consider(s.saleDate);
    for (const c of chargingTickets) consider(c.dropDate);
    for (const t of tehzabSales) consider(t.saleDate);
    for (const trm of terminalSales) consider(trm.saleDate);
    for (const r of returns) consider(r.returnDate);
    for (const exp of expenses) consider(exp.expenseDate);
    for (const k of khataEntries) {
      consider(k.billDate);
      for (const p of k.payments || []) consider(p.date);
    }
    return { start: min, end: max };
  }, [sales, chargingTickets, tehzabSales, terminalSales, returns, expenses, khataEntries, todayStr]);

  // Normalize range so start <= end always holds
  const { rangeStart, rangeEnd } = useMemo(() => {
    if (preset === 'all') {
      return { rangeStart: allTimeBounds.start, rangeEnd: allTimeBounds.end };
    }
    if (startDate <= endDate) return { rangeStart: startDate, rangeEnd: endDate };
    return { rangeStart: endDate, rangeEnd: startDate };
  }, [preset, allTimeBounds, startDate, endDate]);

  const handleSelectPreset = useCallback(
    (next: Exclude<DatePreset, 'custom'>) => {
      const anchor = getTodayDateString();
      setPreset(next);
      setShowAllDayRows(false);
      if (next === 'daily') {
        setStartDate(anchor);
        setEndDate(anchor);
        setTimelineDate(anchor);
        return;
      }
      if (next === 'weekly') {
        setStartDate(getWeekStart(anchor));
        setEndDate(anchor);
        setTimelineDate(anchor);
        return;
      }
      if (next === 'all') {
        setStartDate(allTimeBounds.start);
        setEndDate(allTimeBounds.end);
        setTimelineDate(anchor);
        return;
      }
      const bounds = getMonthBounds(anchor);
      setStartDate(bounds.start);
      setEndDate(bounds.end);
      setTimelineDate(anchor <= bounds.end ? anchor : bounds.end);
    },
    [allTimeBounds]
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
    setTimelineDate(value);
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

      let khataIssued = 0;
      let khataDueInRange = 0;
      let khataCount = 0;
      let khataRecoveredInRange = 0;
      for (const k of khataEntries) {
        if (k.billDate >= from && k.billDate <= to) {
          khataIssued += k.totalAmount;
          khataDueInRange += Math.max(0, k.remainingAmount);
          khataCount += 1;
        }
        for (const p of k.payments || []) {
          if (p.date >= from && p.date <= to) {
            khataRecoveredInRange += p.amount;
          }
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
        khataIssued,
        khataDueInRange,
        khataRecoveredInRange,
        khataCount,
        otherNet,
        otherCount,
        grossRevenue,
        netCashflow,
        overallNetProfit,
        totalOrdersCount,
      };
    },
    [sales, inventory, chargingTickets, tehzabSales, terminalSales, returns, expenses, khataEntries]
  );

  // Quick Benchmarks (Today, Last 7 Days, This Month, All Time)
  const benchmarks = useMemo(() => {
    const weekStart = getWeekStart(todayStr);
    const month = getMonthBounds(todayStr);
    return {
      today: computeRangeFinancials(todayStr, todayStr),
      weekly: computeRangeFinancials(weekStart, todayStr),
      monthly: computeRangeFinancials(month.start, month.end),
      allTime: computeRangeFinancials(allTimeBounds.start, allTimeBounds.end),
      weekStart,
      monthStart: month.start,
      monthEnd: month.end,
      monthLabel: month.label,
    };
  }, [computeRangeFinancials, todayStr, allTimeBounds]);

  // Overall Live Khata / Market Udhar Health (independent of date filter)
  const khataHealth = useMemo(() => {
    let totalDue = 0;
    let totalRecovered = 0;
    let openBills = 0;
    let clearedBills = 0;
    const customerMap = new Map<
      string,
      { name: string; mobile: string; due: number; openCount: number; lastDate: string }
    >();

    for (const k of khataEntries) {
      totalRecovered += Math.max(0, k.paidAmount);
      if (k.status === 'cleared' || k.remainingAmount <= 0) {
        clearedBills += 1;
      } else {
        openBills += 1;
        totalDue += Math.max(0, k.remainingAmount);
        const key = (k.mobileNumber || k.customerName || 'Walk-in').trim().toLowerCase();
        const existing = customerMap.get(key);
        if (existing) {
          existing.due += Math.max(0, k.remainingAmount);
          existing.openCount += 1;
          if (k.billDate > existing.lastDate) existing.lastDate = k.billDate;
        } else {
          customerMap.set(key, {
            name: k.customerName || 'Walk-in Customer',
            mobile: k.mobileNumber || '',
            due: Math.max(0, k.remainingAmount),
            openCount: 1,
            lastDate: k.billDate,
          });
        }
      }
    }

    const topPending = Array.from(customerMap.values())
      .sort((a, b) => b.due - a.due)
      .slice(0, 5);

    return {
      totalDue,
      totalRecovered,
      openBills,
      clearedBills,
      pendingCustomersCount: customerMap.size,
      topPending,
    };
  }, [khataEntries]);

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
      if (!isChargingTicketDelivered(c)) activeChargingCount += 1;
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

  const lowStockList = useMemo(
    () =>
      inventory
        .filter((i) => i.quantity <= i.minStockAlert)
        .sort((a, b) => a.quantity - b.quantity)
        .slice(0, 6),
    [inventory]
  );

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

  // Build day-by-day timeline for the selected range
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

  // Day-by-Date Summary Table (always true daily rows, newest first, for rangeStart..rangeEnd)
  const dayByDateData = useMemo(() => {
    const map = new Map<string, DaySummaryRow>();
    const ensure = (date: string): DaySummaryRow => {
      let row = map.get(date);
      if (!row) {
        row = {
          date,
          billsCount: 0,
          batteryRevenue: 0,
          batteryProfit: 0,
          tehzabIncome: 0,
          chargingIncome: 0,
          terminalIncome: 0,
          expenses: 0,
          refunds: 0,
          khataDue: 0,
          khataRecovered: 0,
          netProfit: 0,
        };
        map.set(date, row);
      }
      return row;
    };

    // Fill blank days only when range <= 62 days and user toggled activeDaysOnly off
    const spanDays =
      Math.round((getDateParts(rangeEnd).getTime() - getDateParts(rangeStart).getTime()) / 86400000) + 1;
    if (!activeDaysOnly && spanDays <= 62) {
      const c = getDateParts(rangeStart);
      const endObj = getDateParts(rangeEnd);
      while (c <= endObj) {
        ensure(formatYMD(c));
        c.setDate(c.getDate() + 1);
      }
    }

    for (const s of sales) {
      if (s.saleDate >= rangeStart && s.saleDate <= rangeEnd && isValidYMD(s.saleDate)) {
        const fin = resolveSaleFinancials(s, inventory);
        const r = ensure(s.saleDate);
        r.billsCount += 1;
        r.batteryRevenue += s.totalAmount;
        r.batteryProfit += fin.profit;
      }
    }
    for (const t of tehzabSales) {
      if (t.saleDate >= rangeStart && t.saleDate <= rangeEnd && isValidYMD(t.saleDate)) {
        const r = ensure(t.saleDate);
        r.billsCount += 1;
        r.tehzabIncome += t.totalAmount;
      }
    }
    for (const c of chargingTickets) {
      if (c.dropDate >= rangeStart && c.dropDate <= rangeEnd && isValidYMD(c.dropDate)) {
        const r = ensure(c.dropDate);
        r.billsCount += 1;
        r.chargingIncome += c.amount;
      }
    }
    for (const trm of terminalSales) {
      if (trm.saleDate >= rangeStart && trm.saleDate <= rangeEnd && isValidYMD(trm.saleDate)) {
        const r = ensure(trm.saleDate);
        r.billsCount += 1;
        r.terminalIncome += trm.price;
      }
    }
    for (const exp of expenses) {
      if (exp.expenseDate >= rangeStart && exp.expenseDate <= rangeEnd && isValidYMD(exp.expenseDate)) {
        const r = ensure(exp.expenseDate);
        r.expenses += exp.amount;
      }
    }
    for (const ret of returns) {
      if (ret.returnDate >= rangeStart && ret.returnDate <= rangeEnd && isValidYMD(ret.returnDate)) {
        const r = ensure(ret.returnDate);
        r.refunds += ret.refundAmount;
      }
    }
    for (const k of khataEntries) {
      if (k.billDate >= rangeStart && k.billDate <= rangeEnd && isValidYMD(k.billDate)) {
        const r = ensure(k.billDate);
        r.khataDue += Math.max(0, k.remainingAmount);
      }
      for (const p of k.payments || []) {
        if (p.date >= rangeStart && p.date <= rangeEnd && isValidYMD(p.date)) {
          const r = ensure(p.date);
          r.khataRecovered += p.amount;
        }
      }
    }

    const rows = Array.from(map.values())
      .map((r) => ({
        ...r,
        netProfit:
          r.batteryProfit + r.tehzabIncome + r.chargingIncome + r.terminalIncome - r.expenses - r.refunds,
      }))
      .sort((a, b) => b.date.localeCompare(a.date));

    const totals = rows.reduce(
      (acc, r) => ({
        billsCount: acc.billsCount + r.billsCount,
        batteryRevenue: acc.batteryRevenue + r.batteryRevenue,
        batteryProfit: acc.batteryProfit + r.batteryProfit,
        tehzabIncome: acc.tehzabIncome + r.tehzabIncome,
        chargingIncome: acc.chargingIncome + r.chargingIncome,
        terminalIncome: acc.terminalIncome + r.terminalIncome,
        expenses: acc.expenses + r.expenses,
        refunds: acc.refunds + r.refunds,
        khataDue: acc.khataDue + r.khataDue,
        khataRecovered: acc.khataRecovered + r.khataRecovered,
        netProfit: acc.netProfit + r.netProfit,
      }),
      {
        billsCount: 0,
        batteryRevenue: 0,
        batteryProfit: 0,
        tehzabIncome: 0,
        chargingIncome: 0,
        terminalIncome: 0,
        expenses: 0,
        refunds: 0,
        khataDue: 0,
        khataRecovered: 0,
        netProfit: 0,
      }
    );

    return { rows, totals, spanDays };
  }, [
    rangeStart,
    rangeEnd,
    activeDaysOnly,
    sales,
    inventory,
    tehzabSales,
    chargingTickets,
    terminalSales,
    expenses,
    returns,
    khataEntries,
  ]);

  const visibleDayRows = showAllDayRows ? dayByDateData.rows : dayByDateData.rows.slice(0, 31);

  // Time-by-Time (Hourly breakdown + Chronological Activity Feed) for `timelineDate`
  const dayTimeline = useMemo(() => {
    const items: TimelineActivityItem[] = [];

    for (const s of sales) {
      if (s.saleDate !== timelineDate) continue;
      const ms = extractTimestampMs(s.createdAt);
      items.push({
        id: `sale-${s.id}`,
        kind: 'battery',
        label: 'Battery Sale',
        title: `${s.batteryName}${s.quantity > 1 ? ` × ${s.quantity}` : ''}`,
        subtitle: s.customerName || 'Walk-in Customer',
        receiptNo: s.receiptNo,
        amount: s.totalAmount,
        sign: '+',
        timestampMs: ms,
        hour: ms !== null ? new Date(ms).getHours() : null,
        canOpenInScanner: Boolean(s.receiptNo),
      });
    }

    for (const t of tehzabSales) {
      if (t.saleDate !== timelineDate) continue;
      const ms = extractTimestampMs(t.createdAt);
      items.push({
        id: `tehzab-${t.id}`,
        kind: 'tehzab',
        label: 'Tehzab',
        title: `${t.litersLabel || `${t.litersNumeric}L`} × ${t.quantity}`,
        subtitle: t.customerName || 'Walk-in Customer',
        receiptNo: t.receiptNo,
        amount: t.totalAmount,
        sign: '+',
        timestampMs: ms,
        hour: ms !== null ? new Date(ms).getHours() : null,
        canOpenInScanner: Boolean(t.receiptNo),
      });
    }

    for (const c of chargingTickets) {
      if (c.dropDate !== timelineDate) continue;
      const ms = extractTimestampMs(c.createdAt);
      items.push({
        id: `charging-${c.id}`,
        kind: 'charging',
        label: 'Charging',
        title: c.batteryName || 'Charging Job',
        subtitle: `${c.customerName || 'Customer'} · ${c.status}`,
        receiptNo: c.receiptNo,
        amount: c.amount,
        sign: '+',
        timestampMs: ms,
        hour: ms !== null ? new Date(ms).getHours() : null,
        canOpenInScanner: Boolean(c.receiptNo),
      });
    }

    for (const trm of terminalSales) {
      if (trm.saleDate !== timelineDate) continue;
      const ms = extractTimestampMs(trm.createdAt);
      items.push({
        id: `term-${trm.id}`,
        kind: 'terminal',
        label: 'Terminal',
        title: trm.terminalName,
        subtitle: trm.customerName || 'Walk-in Customer',
        receiptNo: trm.receiptNo || '',
        amount: trm.price,
        sign: '+',
        timestampMs: ms,
        hour: ms !== null ? new Date(ms).getHours() : null,
        canOpenInScanner: Boolean(trm.receiptNo),
      });
    }

    for (const ret of returns) {
      if (ret.returnDate !== timelineDate) continue;
      const ms = extractTimestampMs(ret.createdAt);
      items.push({
        id: `ret-${ret.id}`,
        kind: 'return',
        label: 'Return',
        title: ret.batteryName,
        subtitle: ret.customerName || 'Customer',
        receiptNo: ret.receiptNo,
        amount: ret.refundAmount,
        sign: '-',
        timestampMs: ms,
        hour: ms !== null ? new Date(ms).getHours() : null,
        canOpenInScanner: Boolean(ret.receiptNo),
      });
    }

    for (const exp of expenses) {
      if (exp.expenseDate !== timelineDate) continue;
      const ms = extractTimestampMs(exp.createdAt);
      items.push({
        id: `exp-${exp.id}`,
        kind: 'expense',
        label: 'Kharcha',
        title: exp.expenseName,
        subtitle: exp.notes || 'Daily expense',
        receiptNo: '',
        amount: exp.amount,
        sign: '-',
        timestampMs: ms,
        hour: ms !== null ? new Date(ms).getHours() : null,
        canOpenInScanner: false,
      });
    }

    for (const k of khataEntries) {
      if (k.billDate === timelineDate && k.remainingAmount > 0) {
        const ms = extractTimestampMs(k.createdAt);
        items.push({
          id: `khata-new-${k.id}`,
          kind: 'khata_new',
          label: 'Khata Due',
          title: k.itemSummary || 'Udhar Bill',
          subtitle: k.customerName,
          receiptNo: k.receiptNo,
          amount: k.remainingAmount,
          sign: 'info',
          timestampMs: ms,
          hour: ms !== null ? new Date(ms).getHours() : null,
          canOpenInScanner: false,
        });
      }
      for (const p of k.payments || []) {
        if (p.date !== timelineDate) continue;
        const ms = extractTimestampMs(p.recordedAt);
        items.push({
          id: `khata-pay-${k.id}-${p.id}`,
          kind: 'khata_pay',
          label: 'Khata Paid',
          title: `${k.customerName} (${p.method})`,
          subtitle: p.note || k.itemSummary || 'Payment received',
          receiptNo: k.receiptNo,
          amount: p.amount,
          sign: '+',
          timestampMs: ms,
          hour: ms !== null ? new Date(ms).getHours() : null,
          canOpenInScanner: false,
        });
      }
    }

    // Sort newest timestamp first; items without timestamp fall cleanly at the end
    items.sort((a, b) => {
      if (a.timestampMs !== null && b.timestampMs !== null) return b.timestampMs - a.timestampMs;
      if (a.timestampMs !== null) return -1;
      if (b.timestampMs !== null) return 1;
      return 0;
    });

    // Hourly buckets (default 8 AM – 10 PM, expanded if any activity occurred outside)
    const buckets = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      revenue: 0,
      count: 0,
      outflow: 0,
    }));

    let minActiveHour = 8;
    let maxActiveHour = 21;
    let totalDaySales = 0;
    let totalDayOut = 0;
    let peakHour: { hour: number; revenue: number } | null = null;

    for (const item of items) {
      if (item.sign === '+') {
        totalDaySales += item.amount;
      } else if (item.sign === '-') {
        totalDayOut += item.amount;
      }
      if (item.hour !== null) {
        const b = buckets[item.hour];
        b.count += 1;
        if (item.sign === '+') {
          b.revenue += item.amount;
        } else if (item.sign === '-') {
          b.outflow += item.amount;
        }
        if (item.hour < minActiveHour) minActiveHour = item.hour;
        if (item.hour > maxActiveHour) maxActiveHour = item.hour;
      }
    }

    const visibleHours = buckets.slice(minActiveHour, maxActiveHour + 1);
    const maxHourlyValue = Math.max(
      1,
      ...visibleHours.map((b) => Math.max(b.revenue, b.outflow))
    );

    for (const b of buckets) {
      if (b.revenue > 0 && (!peakHour || b.revenue > peakHour.revenue)) {
        peakHour = { hour: b.hour, revenue: b.revenue };
      }
    }

    return {
      items,
      visibleHours,
      maxHourlyValue,
      totalDaySales,
      totalDayOut,
      peakHour,
    };
  }, [
    timelineDate,
    sales,
    tehzabSales,
    chargingTickets,
    terminalSales,
    returns,
    expenses,
    khataEntries,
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
        {
          label: 'All Time',
          fullLabel: `All Time (${formatDateDisplay(allTimeBounds.start)} – ${formatDateDisplay(allTimeBounds.end)})`,
          fin: benchmarks.allTime,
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
  }, [chartMode, benchmarks, todayStr, allTimeBounds, timelineSeries, pickStreamValues]);

  const activeRangeLabel = useMemo(() => {
    if (preset === 'all') {
      return `All Time · ${formatDateDisplay(rangeStart)} – ${formatDateDisplay(rangeEnd)}`;
    }
    if (rangeStart === rangeEnd) {
      return rangeStart === todayStr
        ? `Today · ${formatDateDisplay(rangeStart)}`
        : formatDateDisplay(rangeStart);
    }
    return `${formatDateDisplay(rangeStart)} – ${formatDateDisplay(rangeEnd)}`;
  }, [preset, rangeStart, rangeEnd, todayStr]);

  const handlePrintReport = useCallback(() => {
    void logActivity({
      category: 'print',
      action: 'bill_print',
      title: 'Financial Statement Printed',
      detail: `Profit Statement (${activeRangeLabel}) printed from Dashboard.`,
    });
    window.print();
  }, [logActivity, activeRangeLabel]);

  const timelineKindMeta = (kind: TimelineActivityItem['kind']) => {
    switch (kind) {
      case 'battery':
        return { text: 'text-blue-700', dot: 'bg-blue-600' };
      case 'tehzab':
        return { text: 'text-cyan-700', dot: 'bg-cyan-600' };
      case 'charging':
        return { text: 'text-amber-700', dot: 'bg-amber-500' };
      case 'terminal':
        return { text: 'text-indigo-700', dot: 'bg-indigo-600' };
      case 'return':
        return { text: 'text-red-700', dot: 'bg-red-600' };
      case 'expense':
        return { text: 'text-rose-700', dot: 'bg-rose-600' };
      case 'khata_pay':
        return { text: 'text-emerald-700', dot: 'bg-emerald-600' };
      default:
        return { text: 'text-amber-700', dot: 'bg-amber-600' };
    }
  };

  return (
    <div className="space-y-5">
      <FeatureUpdateDemo uid={shopProfile?.ownerId} featureId="dashboard_live_summary_v2" />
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
              Complete Shop Dashboard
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
            </span>{' '}
            · Khata Pending{' '}
            <span className="font-mono-num font-semibold text-amber-700">
              {formatCurrency(khataHealth.totalDue, currency)}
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
                { id: 'all', label: 'All Time' },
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
              value={rangeStart}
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
              value={rangeEnd}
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
          {/* Box 1: ALL */}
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

          {/* Box 2: SELLING */}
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

          {/* Box 5: OTHER */}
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
            {/* Clickable Benchmarks */}
            <div className="flex flex-wrap items-center gap-5 text-xs">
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
                  {
                    id: 'all' as const,
                    label: 'All Time Net',
                    value: benchmarks.allTime.overallNetProfit,
                    count: benchmarks.allTime.totalOrdersCount,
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
                Period Compare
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

      {/* 5. Time-by-Time Hourly Activity & Chronological Log for Selected Day */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-5" aria-label="Time-by-time activity">
        {/* Left: Hourly Breakdown Bars */}
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-slate-100">
            <div>
              <h2 className="text-sm font-bold text-slate-900 font-display flex items-center gap-2">
                <Clock className="w-4 h-4 text-blue-600 shrink-0" />
                Time-by-Time Activity
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                {formatDateDisplay(timelineDate)} · In{' '}
                <span className="font-mono-num font-semibold text-emerald-700">
                  {formatCurrency(dayTimeline.totalDaySales, currency)}
                </span>{' '}
                · Out{' '}
                <span className="font-mono-num font-semibold text-rose-700">
                  {formatCurrency(dayTimeline.totalDayOut, currency)}
                </span>
                {dayTimeline.peakHour
                  ? ` · Peak ${formatHourShort(dayTimeline.peakHour.hour)}`
                  : ''}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setTimelineDate(todayStr)}
                className={`px-2.5 py-1.5 text-xs font-semibold rounded-md border transition-colors cursor-pointer ${
                  timelineDate === todayStr
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                Today
              </button>
              <input
                type="date"
                value={timelineDate}
                onChange={(e) => e.target.value && setTimelineDate(e.target.value)}
                aria-label="Select date for time-by-time activity"
                className="bg-slate-50 border border-slate-200 rounded-md px-2 py-1 text-xs font-mono-num text-slate-800 focus:outline-none focus:border-blue-600"
              />
            </div>
          </div>

          <div className="pt-2">
            <div className="flex items-end gap-1.5 sm:gap-2 h-44 px-1">
              {dayTimeline.visibleHours.map((b) => {
                const inPct = Math.round((b.revenue / dayTimeline.maxHourlyValue) * 100);
                const outPct = Math.round((b.outflow / dayTimeline.maxHourlyValue) * 100);
                const hasAny = b.revenue > 0 || b.outflow > 0 || b.count > 0;
                return (
                  <div
                    key={b.hour}
                    title={`${formatHourShort(b.hour)}: ${b.count} entries · In ${formatCurrency(b.revenue, currency)}${b.outflow > 0 ? ` · Out ${formatCurrency(b.outflow, currency)}` : ''}`}
                    className="flex-1 flex flex-col items-center justify-end h-full min-w-0 group"
                  >
                    <div className="w-full flex items-end justify-center gap-0.5 h-36">
                      {b.revenue > 0 ? (
                        <div
                          className="w-full max-w-[18px] bg-blue-600 group-hover:bg-blue-700 rounded-t-sm transition-all"
                          style={{ height: `${Math.max(8, inPct)}%` }}
                        />
                      ) : b.outflow === 0 ? (
                        <div className="w-full max-w-[18px] h-1 bg-slate-100 rounded-t-sm" />
                      ) : null}
                      {b.outflow > 0 && (
                        <div
                          className="w-full max-w-[10px] bg-rose-500 rounded-t-sm transition-all"
                          style={{ height: `${Math.max(8, outPct)}%` }}
                        />
                      )}
                    </div>
                    <span
                      className={`text-[10px] font-mono-num mt-1.5 tabular-nums ${
                        hasAny ? 'font-bold text-slate-800' : 'text-slate-400'
                      }`}
                    >
                      {formatHourShort(b.hour)}
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="flex items-center justify-between text-[11px] text-slate-500 mt-3 pt-2 border-t border-slate-100">
              <div className="flex items-center gap-4">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-blue-600" />
                  Cash In (Sales / Charging / Khata Paid)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-rose-500" />
                  Out (Kharcha / Refunds)
                </span>
              </div>
              <span className="font-mono-num tabular-nums">
                {dayTimeline.items.length} entries
              </span>
            </div>
          </div>
        </div>

        {/* Right: Chronological Timestamped Entries Feed */}
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-100">
            <h3 className="text-sm font-bold text-slate-900 font-display">
              Entries on {formatDateDisplay(timelineDate)}
            </h3>
            <span className="text-xs font-mono-num text-slate-500 tabular-nums">
              {dayTimeline.items.length} total
            </span>
          </div>

          {dayTimeline.items.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center py-10 text-center text-xs text-slate-400">
              No sales, charging, kharcha, or khata entries recorded on this date.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto pr-1">
              {dayTimeline.items.map((item) => {
                const meta = timelineKindMeta(item.kind);
                return (
                  <div
                    key={item.id}
                    className="py-2.5 flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span
                        className={`w-1.5 h-1.5 rounded-full mt-1.5 shrink-0 ${meta.dot}`}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono-num text-[11px] font-semibold text-slate-500 tabular-nums">
                            {formatTime12h(item.timestampMs)}
                          </span>
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <span className={`font-semibold ${meta.text}`}>{item.label}</span>
                          {item.canOpenInScanner && item.receiptNo && (
                            <button
                              type="button"
                              onClick={() => onOpenBillInScanner(item.receiptNo)}
                              className="font-mono-num text-[11px] text-blue-600 hover:underline cursor-pointer"
                            >
                              #{item.receiptNo}
                            </button>
                          )}
                        </div>
                        <p className="font-semibold text-slate-900 truncate mt-0.5">{item.title}</p>
                        <p className="text-[11px] text-slate-500 truncate">{item.subtitle}</p>
                      </div>
                    </div>
                    <span
                      className={`font-mono-num font-bold tabular-nums shrink-0 ${
                        item.sign === '-'
                          ? 'text-rose-700'
                          : item.sign === 'info'
                            ? 'text-amber-700'
                            : 'text-emerald-700'
                      }`}
                    >
                      {item.sign === '-' ? '−' : item.sign === '+' ? '+' : ''}
                      {formatCurrency(item.amount, currency)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* 6. Day-by-Date Summary Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden" aria-label="Day-by-date summary">
        <div className="p-4 sm:p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 font-display flex items-center gap-2">
              <CalendarDays className="w-4 h-4 text-slate-700 shrink-0" />
              Day-by-Date Summary Table
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Click any date row to view its exact time-by-time activity above.
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs">
            <label className="inline-flex items-center gap-1.5 text-slate-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={activeDaysOnly}
                onChange={(e) => setActiveDaysOnly(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              Active days only
            </label>
            <span className="font-mono-num text-slate-500 tabular-nums">
              {dayByDateData.rows.length} {dayByDateData.rows.length === 1 ? 'day' : 'days'}
            </span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold">
                <th className="text-left px-4 py-2.5 whitespace-nowrap">Date</th>
                <th className="text-right px-3 py-2.5 whitespace-nowrap">Bills</th>
                <th className="text-right px-3 py-2.5 whitespace-nowrap">Battery Sales</th>
                <th className="text-right px-3 py-2.5 whitespace-nowrap">Tehzab</th>
                <th className="text-right px-3 py-2.5 whitespace-nowrap">Charging</th>
                <th className="text-right px-3 py-2.5 whitespace-nowrap">Terminal</th>
                <th className="text-right px-3 py-2.5 whitespace-nowrap">Kharcha</th>
                <th className="text-right px-3 py-2.5 whitespace-nowrap">Refunds</th>
                <th className="text-right px-3 py-2.5 whitespace-nowrap">Khata Due</th>
                <th className="text-right px-4 py-2.5 whitespace-nowrap">Net Profit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleDayRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center text-slate-400">
                    No activity recorded in this date range.
                  </td>
                </tr>
              ) : (
                visibleDayRows.map((row) => {
                  const isSelected = row.date === timelineDate;
                  return (
                    <tr
                      key={row.date}
                      onClick={() => setTimelineDate(row.date)}
                      className={`cursor-pointer transition-colors ${
                        isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="px-4 py-2.5 whitespace-nowrap font-medium text-slate-900">
                        <span className="font-mono-num">{formatDateDisplay(row.date)}</span>
                        {row.date === todayStr && (
                          <span className="ml-1.5 text-[10px] font-bold text-blue-700">Today</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-num tabular-nums text-slate-600">
                        {row.billsCount}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-num tabular-nums text-slate-800">
                        {row.batteryRevenue > 0 ? formatCurrency(row.batteryRevenue, currency) : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-num tabular-nums text-slate-800">
                        {row.tehzabIncome > 0 ? formatCurrency(row.tehzabIncome, currency) : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-num tabular-nums text-slate-800">
                        {row.chargingIncome > 0 ? formatCurrency(row.chargingIncome, currency) : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-num tabular-nums text-slate-800">
                        {row.terminalIncome > 0 ? formatCurrency(row.terminalIncome, currency) : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-num tabular-nums text-rose-700">
                        {row.expenses > 0 ? `−${formatCurrency(row.expenses, currency)}` : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-num tabular-nums text-red-700">
                        {row.refunds > 0 ? `−${formatCurrency(row.refunds, currency)}` : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono-num tabular-nums text-amber-700">
                        {row.khataDue > 0 ? formatCurrency(row.khataDue, currency) : '—'}
                      </td>
                      <td
                        className={`px-4 py-2.5 text-right font-mono-num font-bold tabular-nums whitespace-nowrap ${
                          row.netProfit < 0 ? 'text-red-700' : 'text-emerald-700'
                        }`}
                      >
                        {formatCurrency(row.netProfit, currency)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            {dayByDateData.rows.length > 0 && (
              <tfoot>
                <tr className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
                  <td className="px-4 py-2.5 whitespace-nowrap">Range Totals</td>
                  <td className="px-3 py-2.5 text-right font-mono-num tabular-nums">
                    {dayByDateData.totals.billsCount}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono-num tabular-nums">
                    {formatCurrency(dayByDateData.totals.batteryRevenue, currency)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono-num tabular-nums">
                    {formatCurrency(dayByDateData.totals.tehzabIncome, currency)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono-num tabular-nums">
                    {formatCurrency(dayByDateData.totals.chargingIncome, currency)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono-num tabular-nums">
                    {formatCurrency(dayByDateData.totals.terminalIncome, currency)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono-num tabular-nums text-rose-700">
                    −{formatCurrency(dayByDateData.totals.expenses, currency)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono-num tabular-nums text-red-700">
                    −{formatCurrency(dayByDateData.totals.refunds, currency)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono-num tabular-nums text-amber-700">
                    {formatCurrency(dayByDateData.totals.khataDue, currency)}
                  </td>
                  <td
                    className={`px-4 py-2.5 text-right font-mono-num tabular-nums whitespace-nowrap ${
                      dayByDateData.totals.netProfit < 0 ? 'text-red-700' : 'text-emerald-700'
                    }`}
                  >
                    {formatCurrency(dayByDateData.totals.netProfit, currency)}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {dayByDateData.rows.length > 31 && (
          <div className="px-4 py-2.5 border-t border-slate-100 text-center">
            <button
              type="button"
              onClick={() => setShowAllDayRows((prev) => !prev)}
              className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
            >
              {showAllDayRows
                ? 'Show latest 31 days only'
                : `Show all ${dayByDateData.rows.length} days`}
            </button>
          </div>
        )}
      </section>

      {/* 7. Khata (Market Udhar) & Inventory Low-Stock Health */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-5" aria-label="Khata and stock health">
        {/* Khata Summary Panel */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 font-display flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-amber-600 shrink-0" />
                Khata · Market Udhar Summary
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                {khataHealth.pendingCustomersCount} pending{' '}
                {khataHealth.pendingCustomersCount === 1 ? 'customer' : 'customers'} ·{' '}
                {khataHealth.openBills} open · {khataHealth.clearedBills} cleared
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('khata')}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              Open Khata
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 border-y border-slate-100 py-3">
            <div>
              <p className="text-[11px] text-slate-500">Total Pending Due</p>
              <p className="text-lg font-extrabold font-mono-num text-amber-700 tabular-nums mt-0.5">
                {formatCurrency(khataHealth.totalDue, currency)}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-slate-500">Total Recovered</p>
              <p className="text-lg font-extrabold font-mono-num text-emerald-700 tabular-nums mt-0.5">
                {formatCurrency(khataHealth.totalRecovered, currency)}
              </p>
            </div>
            <div className="col-span-2 sm:col-span-1">
              <p className="text-[11px] text-slate-500">Recovered in Range</p>
              <p className="text-lg font-extrabold font-mono-num text-slate-900 tabular-nums mt-0.5">
                {formatCurrency(stats.khataRecoveredInRange, currency)}
              </p>
            </div>
          </div>

          {khataHealth.topPending.length === 0 ? (
            <p className="text-xs text-slate-400 py-3 text-center">
              Alhamdulillah — no pending customer udhar right now.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {khataHealth.topPending.map((c, idx) => (
                <button
                  key={`${c.name}-${c.mobile}-${idx}`}
                  type="button"
                  onClick={() => onNavigate('khata')}
                  className="w-full py-2 flex items-center justify-between gap-3 text-left text-xs hover:bg-slate-50 rounded-md px-1 -mx-1 transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 truncate">{c.name}</p>
                    <p className="text-[11px] text-slate-500 tabular-nums truncate">
                      {c.mobile ? `${c.mobile} · ` : ''}
                      {c.openCount} open {c.openCount === 1 ? 'bill' : 'bills'} · Last{' '}
                      {formatDateDisplay(c.lastDate)}
                    </p>
                  </div>
                  <span className="font-mono-num font-bold text-amber-700 tabular-nums shrink-0">
                    {formatCurrency(c.due, currency)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Inventory & Low-Stock Health Panel */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 font-display flex items-center gap-2">
                <Package className="w-4 h-4 text-slate-700 shrink-0" />
                Inventory &amp; Low-Stock Health
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                {inventory.length} models · {stats.totalStockUnits} total units ·{' '}
                {stats.lowStockItems} low stock
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('inventory')}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              Manage Stock
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 border-y border-slate-100 py-3">
            <div>
              <p className="text-[11px] text-slate-500">Stock Cost Value</p>
              <p className="text-lg font-extrabold font-mono-num text-slate-900 tabular-nums mt-0.5">
                {formatCurrency(stats.inventoryCostValue, currency)}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-slate-500">Retail Value</p>
              <p className="text-lg font-extrabold font-mono-num text-blue-700 tabular-nums mt-0.5">
                {formatCurrency(stats.inventoryRetailValue, currency)}
              </p>
            </div>
            <div className="col-span-2 sm:col-span-1">
              <p className="text-[11px] text-slate-500">Est. Stock Margin</p>
              <p className="text-lg font-extrabold font-mono-num text-emerald-700 tabular-nums mt-0.5">
                {formatCurrency(stats.inventoryRetailValue - stats.inventoryCostValue, currency)}
              </p>
            </div>
          </div>

          {lowStockList.length === 0 ? (
            <p className="text-xs text-slate-400 py-3 text-center">
              All inventory models are above their minimum stock alert levels.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {lowStockList.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate('inventory')}
                  className="w-full py-2 flex items-center justify-between gap-3 text-left text-xs hover:bg-slate-50 rounded-md px-1 -mx-1 transition-colors cursor-pointer"
                >
                  <div className="min-w-0 flex items-center gap-2">
                    <AlertTriangle
                      className={`w-3.5 h-3.5 shrink-0 ${
                        item.quantity <= 0 ? 'text-red-600' : 'text-amber-600'
                      }`}
                    />
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900 truncate">{item.batteryName}</p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {[item.brand, item.capacityAh, item.voltage].filter(Boolean).join(' · ') ||
                          'Stock item'}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`font-mono-num font-bold tabular-nums shrink-0 ${
                      item.quantity <= 0 ? 'text-red-700' : 'text-amber-700'
                    }`}
                  >
                    {item.quantity} / {item.minStockAlert}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 8. Shop Department & Operations Summary Boxes */}
      <section aria-label="Shop operations breakdown" className="space-y-3">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <h2 className="text-sm font-bold text-slate-900 font-display">
            Shop Operations &amp; Category Breakdown
          </h2>
          <span className="text-xs text-slate-500 tabular-nums">{activeRangeLabel}</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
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

          <button
            type="button"
            onClick={() => onNavigate('khata')}
            className="group bg-white border border-slate-200 hover:border-amber-300 rounded-xl p-5 text-left transition-colors cursor-pointer flex flex-col justify-between gap-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700 inline-flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-amber-600 shrink-0" />
                Khata Ledger
              </span>
              <ArrowUpRight className="w-4 h-4 text-slate-400 group-hover:text-amber-600 transition-colors shrink-0" />
            </div>
            <div>
              <p className="text-xl font-extrabold font-mono-num text-amber-700 tabular-nums">
                {formatCurrency(khataHealth.totalDue, currency)}
              </p>
              <p className="text-xs text-slate-500 mt-1 tabular-nums">
                {khataHealth.pendingCustomersCount} customers · {stats.khataCount} new in range
              </p>
            </div>
          </button>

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
    </div>
  );
});
