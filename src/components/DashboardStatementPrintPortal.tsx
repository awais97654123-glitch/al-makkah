import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { ShopProfile } from '../types/pos';
import { formatCurrency } from '../utils/validation';

const DASHBOARD_PAGE_STYLE_ID = 'dashboard-statement-page-style';

export interface DashboardStatementRangeMetrics {
  batteryRevenue: number;
  batteryCost: number;
  batteryProfit: number;
  batteryUnitsSold: number;
  batteryCount: number;
  chargingIncome: number;
  chargingCount: number;
  tehzabIncome: number;
  tehzabLiters: number;
  tehzabCount: number;
  terminalIncome: number;
  terminalCount: number;
  totalRefunds: number;
  returnsCount: number;
  totalExpenses: number;
  expensesCount: number;
  grossRevenue: number;
  netCashflow: number;
  overallNetProfit: number;
  totalOrdersCount: number;
}

export interface DashboardTimelineStatementRow {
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

interface DashboardStatementPrintPortalProps {
  shopProfile: ShopProfile | null;
  currency: string;
  periodLabel: string;
  trendWindowLabel: string;
  stats: DashboardStatementRangeMetrics & {
    totalStockUnits: number;
    inventoryCostValue: number;
    inventoryRetailValue: number;
    lowStockItems: number;
  };
  benchmarks: {
    today: DashboardStatementRangeMetrics;
    weekly: DashboardStatementRangeMetrics;
    monthly: DashboardStatementRangeMetrics;
    monthLabel: string;
  };
  timelineSeries: DashboardTimelineStatementRow[];
}

export const DashboardStatementPrintPortal = React.memo(function DashboardStatementPrintPortal({
  shopProfile,
  currency,
  periodLabel,
  trendWindowLabel,
  stats,
  benchmarks,
  timelineSeries,
}: DashboardStatementPrintPortalProps) {
  useEffect(() => {
    if (typeof document === 'undefined') return;
    let styleEl = document.getElementById(DASHBOARD_PAGE_STYLE_ID) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = DASHBOARD_PAGE_STYLE_ID;
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = `@media print { @page { size: A4 portrait; margin: 10mm; } }`;
    return () => {
      styleEl?.remove();
    };
  }, []);

  if (typeof document === 'undefined') return null;

  const shopName = shopProfile?.shopName || 'Al-Makkah Battery & Solar System';
  const contactLine = [shopProfile?.phone, shopProfile?.mobileNumber, shopProfile?.address]
    .filter((v) => Boolean(v && v.trim()))
    .join(' · ');

  const timelineTotals = timelineSeries.reduce(
    (acc, row) => {
      const rowNet =
        row.batteryProfit +
        row.chargingIncome +
        row.tehzabIncome +
        row.terminalIncome -
        row.expenses -
        row.refunds;
      acc.batteryProfit += row.batteryProfit;
      acc.chargingIncome += row.chargingIncome;
      acc.tehzabIncome += row.tehzabIncome;
      acc.terminalIncome += row.terminalIncome;
      acc.expenses += row.expenses;
      acc.refunds += row.refunds;
      acc.net += rowNet;
      return acc;
    },
    {
      batteryProfit: 0,
      chargingIncome: 0,
      tehzabIncome: 0,
      terminalIncome: 0,
      expenses: 0,
      refunds: 0,
      net: 0,
    }
  );

  return createPortal(
    <div id="dashboard-statement-print-portal" aria-hidden="true">
      {/* Header */}
      <div className="border-b-2 border-black pb-3 mb-4 flex items-start justify-between gap-4 statement-keep-together">
        <div>
          <h1 className="text-lg font-black uppercase tracking-wide">{shopName}</h1>
          {contactLine && <p className="text-[11px] mt-0.5">{contactLine}</p>}
          {shopProfile?.proprietorName && (
            <p className="text-[11px]">Proprietor: {shopProfile.proprietorName}</p>
          )}
        </div>
        <div className="text-right">
          <p className="text-sm font-black uppercase tracking-wider">
            PROFIT &amp; FINANCIAL STATEMENT
          </p>
          <p className="text-xs font-bold mt-0.5">Period: {periodLabel}</p>
          <p className="text-[10px] mt-0.5">Printed: {new Date().toLocaleString()}</p>
        </div>
      </div>

      {/* 1. Executive Net Profit Breakdown Table */}
      <div className="mb-4 statement-keep-together">
        <div className="flex items-center justify-between border-b border-black pb-1 mb-1.5">
          <h2 className="text-xs font-black uppercase tracking-wider">
            1. Financial Profit &amp; Loss Breakdown ({periodLabel})
          </h2>
          <span className="text-xs font-mono-num font-black">
            Net Profit: {formatCurrency(stats.overallNetProfit, currency)}
          </span>
        </div>

        <table className="w-full text-[11px] border-collapse border border-black">
          <thead>
            <tr className="border-b border-black">
              <th className="py-1.5 px-2.5 text-left border-r border-black">Revenue / Cost Stream</th>
              <th className="py-1.5 px-2.5 text-right border-r border-black">Volume</th>
              <th className="py-1.5 px-2.5 text-right border-r border-black">Gross Amount</th>
              <th className="py-1.5 px-2.5 text-right">Profit / Impact</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-black/40">
              <td className="py-1.5 px-2.5 border-r border-black/40 font-semibold">
                Battery Sales (Cost deducted: {formatCurrency(stats.batteryCost, currency)})
              </td>
              <td className="py-1.5 px-2.5 text-right font-mono-num border-r border-black/40">
                {stats.batteryCount} bills / {stats.batteryUnitsSold} units
              </td>
              <td className="py-1.5 px-2.5 text-right font-mono-num border-r border-black/40">
                {formatCurrency(stats.batteryRevenue, currency)}
              </td>
              <td className="py-1.5 px-2.5 text-right font-mono-num font-bold">
                + {formatCurrency(stats.batteryProfit, currency)}
              </td>
            </tr>
            <tr className="border-b border-black/40">
              <td className="py-1.5 px-2.5 border-r border-black/40 font-semibold">
                Battery Charging Service
              </td>
              <td className="py-1.5 px-2.5 text-right font-mono-num border-r border-black/40">
                {stats.chargingCount} tickets
              </td>
              <td className="py-1.5 px-2.5 text-right font-mono-num border-r border-black/40">
                {formatCurrency(stats.chargingIncome, currency)}
              </td>
              <td className="py-1.5 px-2.5 text-right font-mono-num font-bold">
                + {formatCurrency(stats.chargingIncome, currency)}
              </td>
            </tr>
            <tr className="border-b border-black/40">
              <td className="py-1.5 px-2.5 border-r border-black/40 font-semibold">
                Tehzab, Distilled Water &amp; Electrolyte
              </td>
              <td className="py-1.5 px-2.5 text-right font-mono-num border-r border-black/40">
                {stats.tehzabCount} bills ({stats.tehzabLiters.toFixed(1)} L)
              </td>
              <td className="py-1.5 px-2.5 text-right font-mono-num border-r border-black/40">
                {formatCurrency(stats.tehzabIncome, currency)}
              </td>
              <td className="py-1.5 px-2.5 text-right font-mono-num font-bold">
                + {formatCurrency(stats.tehzabIncome, currency)}
              </td>
            </tr>
            <tr className="border-b border-black/40">
              <td className="py-1.5 px-2.5 border-r border-black/40 font-semibold">
                Battery Terminals &amp; Fast Entries
              </td>
              <td className="py-1.5 px-2.5 text-right font-mono-num border-r border-black/40">
                {stats.terminalCount} entries
              </td>
              <td className="py-1.5 px-2.5 text-right font-mono-num border-r border-black/40">
                {formatCurrency(stats.terminalIncome, currency)}
              </td>
              <td className="py-1.5 px-2.5 text-right font-mono-num font-bold">
                + {formatCurrency(stats.terminalIncome, currency)}
              </td>
            </tr>
            <tr className="border-b border-black/40">
              <td className="py-1.5 px-2.5 border-r border-black/40 font-semibold">
                Less: Daily Shop Kharcha (Expenses)
              </td>
              <td className="py-1.5 px-2.5 text-right font-mono-num border-r border-black/40">
                {stats.expensesCount} entries
              </td>
              <td className="py-1.5 px-2.5 text-right font-mono-num border-r border-black/40">
                {formatCurrency(stats.totalExpenses, currency)}
              </td>
              <td className="py-1.5 px-2.5 text-right font-mono-num font-bold">
                - {formatCurrency(stats.totalExpenses, currency)}
              </td>
            </tr>
            <tr className="border-b border-black">
              <td className="py-1.5 px-2.5 border-r border-black/40 font-semibold">
                Less: Returns &amp; Cash Refunds
              </td>
              <td className="py-1.5 px-2.5 text-right font-mono-num border-r border-black/40">
                {stats.returnsCount} returns
              </td>
              <td className="py-1.5 px-2.5 text-right font-mono-num border-r border-black/40">
                {formatCurrency(stats.totalRefunds, currency)}
              </td>
              <td className="py-1.5 px-2.5 text-right font-mono-num font-bold">
                - {formatCurrency(stats.totalRefunds, currency)}
              </td>
            </tr>
            <tr className="border-b border-black font-black">
              <td className="py-2 px-2.5 border-r border-black uppercase">
                TOTALS ({stats.totalOrdersCount} bills · Net Cashflow {formatCurrency(stats.netCashflow, currency)})
              </td>
              <td className="py-2 px-2.5 text-right font-mono-num border-r border-black">
                {stats.totalOrdersCount} total
              </td>
              <td className="py-2 px-2.5 text-right font-mono-num border-r border-black">
                {formatCurrency(stats.grossRevenue, currency)}
              </td>
              <td className="py-2 px-2.5 text-right font-mono-num text-sm">
                {formatCurrency(stats.overallNetProfit, currency)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* 2. Quick Period Benchmarks & Stock Valuation */}
      <div className="grid grid-cols-12 gap-3 mb-4 statement-keep-together">
        <div className="col-span-8">
          <h2 className="text-xs font-black uppercase tracking-wider border-b border-black pb-1 mb-1.5">
            2. Period Benchmarks Comparison
          </h2>
          <table className="w-full text-[10px] border-collapse border border-black">
            <thead>
              <tr className="border-b border-black">
                <th className="py-1 px-2 text-left border-r border-black">Period</th>
                <th className="py-1 px-2 text-right border-r border-black">Gross Sales</th>
                <th className="py-1 px-2 text-right border-r border-black">Kharcha + Refunds</th>
                <th className="py-1 px-2 text-right border-r border-black">Bills</th>
                <th className="py-1 px-2 text-right">Net Profit</th>
              </tr>
            </thead>
            <tbody>
              {[
                { label: 'Today', data: benchmarks.today },
                { label: 'Last 7 Days', data: benchmarks.weekly },
                { label: benchmarks.monthLabel, data: benchmarks.monthly },
              ].map((row) => (
                <tr key={row.label} className="border-b border-black/40">
                  <td className="py-1 px-2 border-r border-black/40 font-bold">{row.label}</td>
                  <td className="py-1 px-2 text-right font-mono-num border-r border-black/40">
                    {formatCurrency(row.data.grossRevenue, currency)}
                  </td>
                  <td className="py-1 px-2 text-right font-mono-num border-r border-black/40">
                    {formatCurrency(row.data.totalExpenses + row.data.totalRefunds, currency)}
                  </td>
                  <td className="py-1 px-2 text-right font-mono-num border-r border-black/40">
                    {row.data.totalOrdersCount}
                  </td>
                  <td className="py-1 px-2 text-right font-mono-num font-bold">
                    {formatCurrency(row.data.overallNetProfit, currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="col-span-4">
          <h2 className="text-xs font-black uppercase tracking-wider border-b border-black pb-1 mb-1.5">
            3. Live Stock Valuation
          </h2>
          <div className="border border-black p-2 text-[10px] space-y-1">
            <div className="flex justify-between gap-2">
              <span>Total Stock Units:</span>
              <strong className="font-mono-num">{stats.totalStockUnits}</strong>
            </div>
            <div className="flex justify-between gap-2">
              <span>Stock Cost Value:</span>
              <strong className="font-mono-num">{formatCurrency(stats.inventoryCostValue, currency)}</strong>
            </div>
            <div className="flex justify-between gap-2">
              <span>Est. Retail Value:</span>
              <strong className="font-mono-num">{formatCurrency(stats.inventoryRetailValue, currency)}</strong>
            </div>
            <div className="flex justify-between gap-2">
              <span>Low Stock Alerts:</span>
              <strong className="font-mono-num">{stats.lowStockItems} items</strong>
            </div>
          </div>
        </div>
      </div>

      {/* 4. Breakdown Schedule (Day-by-Day or Month-by-Month) */}
      {timelineSeries.length > 0 && (
        <div className="mb-4">
          <div className="flex items-center justify-between border-b border-black pb-1 mb-1.5">
            <h2 className="text-xs font-black uppercase tracking-wider">
              4. Detailed Profit Breakdown ({trendWindowLabel})
            </h2>
            <span className="text-[10px] font-semibold">
              {timelineSeries.length} periods shown
            </span>
          </div>
          <table className="w-full text-[9.5px] border-collapse border border-black">
            <thead>
              <tr className="border-b border-black">
                <th className="py-1 px-1.5 text-left border-r border-black">Date / Month</th>
                <th className="py-1 px-1.5 text-right border-r border-black">Battery Margin</th>
                <th className="py-1 px-1.5 text-right border-r border-black">Charging</th>
                <th className="py-1 px-1.5 text-right border-r border-black">Tehzab</th>
                <th className="py-1 px-1.5 text-right border-r border-black">Terminal</th>
                <th className="py-1 px-1.5 text-right border-r border-black">Kharcha (-)</th>
                <th className="py-1 px-1.5 text-right border-r border-black">Refunds (-)</th>
                <th className="py-1 px-1.5 text-right">Net Profit</th>
              </tr>
            </thead>
            <tbody>
              {timelineSeries.map((row) => {
                const rowNet =
                  row.batteryProfit +
                  row.chargingIncome +
                  row.tehzabIncome +
                  row.terminalIncome -
                  row.expenses -
                  row.refunds;
                return (
                  <tr key={row.key} className="border-b border-black/35">
                    <td className="py-1 px-1.5 border-r border-black/35 font-semibold whitespace-nowrap">
                      {row.fullLabel}
                    </td>
                    <td className="py-1 px-1.5 text-right font-mono-num border-r border-black/35">
                      {formatCurrency(row.batteryProfit, currency)}
                    </td>
                    <td className="py-1 px-1.5 text-right font-mono-num border-r border-black/35">
                      {formatCurrency(row.chargingIncome, currency)}
                    </td>
                    <td className="py-1 px-1.5 text-right font-mono-num border-r border-black/35">
                      {formatCurrency(row.tehzabIncome, currency)}
                    </td>
                    <td className="py-1 px-1.5 text-right font-mono-num border-r border-black/35">
                      {formatCurrency(row.terminalIncome, currency)}
                    </td>
                    <td className="py-1 px-1.5 text-right font-mono-num border-r border-black/35">
                      {row.expenses > 0 ? `-${formatCurrency(row.expenses, currency)}` : '0'}
                    </td>
                    <td className="py-1 px-1.5 text-right font-mono-num border-r border-black/35">
                      {row.refunds > 0 ? `-${formatCurrency(row.refunds, currency)}` : '0'}
                    </td>
                    <td className="py-1 px-1.5 text-right font-mono-num font-bold whitespace-nowrap">
                      {formatCurrency(rowNet, currency)}
                    </td>
                  </tr>
                );
              })}
              <tr className="border-t border-black font-black">
                <td className="py-1.5 px-1.5 border-r border-black uppercase">Period Total</td>
                <td className="py-1.5 px-1.5 text-right font-mono-num border-r border-black">
                  {formatCurrency(timelineTotals.batteryProfit, currency)}
                </td>
                <td className="py-1.5 px-1.5 text-right font-mono-num border-r border-black">
                  {formatCurrency(timelineTotals.chargingIncome, currency)}
                </td>
                <td className="py-1.5 px-1.5 text-right font-mono-num border-r border-black">
                  {formatCurrency(timelineTotals.tehzabIncome, currency)}
                </td>
                <td className="py-1.5 px-1.5 text-right font-mono-num border-r border-black">
                  {formatCurrency(timelineTotals.terminalIncome, currency)}
                </td>
                <td className="py-1.5 px-1.5 text-right font-mono-num border-r border-black">
                  -{formatCurrency(timelineTotals.expenses, currency)}
                </td>
                <td className="py-1.5 px-1.5 text-right font-mono-num border-r border-black">
                  -{formatCurrency(timelineTotals.refunds, currency)}
                </td>
                <td className="py-1.5 px-1.5 text-right font-mono-num">
                  {formatCurrency(timelineTotals.net, currency)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {/* Footer Signature Line */}
      <div className="mt-5 pt-3 border-t border-black flex items-center justify-between text-[10px] statement-keep-together">
        <span>Generated by {shopName} POS Financial Statement</span>
        <span>Owner Signature: ________________________</span>
      </div>
    </div>,
    document.body
  );
});
