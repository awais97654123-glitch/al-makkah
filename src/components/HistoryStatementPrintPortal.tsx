import React from 'react';
import { createPortal } from 'react-dom';
import type {
  BatteryReturn,
  BatterySale,
  ChargingTicket,
  InventoryItem,
  ShopExpense,
  ShopProfile,
  TehzabSale,
  TerminalSale,
} from '../types/pos';
import { formatCurrency, formatDateDisplay } from '../utils/validation';
import { resolveSaleFinancials } from '../utils/profit';

export interface HistoryFinancialSummary {
  batteryRevenue: number;
  batteryProfit: number;
  batteryUnits: number;
  batteryCount: number;
  chargingIncome: number;
  chargingCount: number;
  tehzabIncome: number;
  tehzabLiters: number;
  tehzabCount: number;
  terminalIncome: number;
  terminalCount: number;
  returnsRefund: number;
  returnsCount: number;
  totalExpenses: number;
  expensesCount: number;
  grossRevenue: number;
  netProfit: number;
}

interface HistoryStatementPrintPortalProps {
  shopProfile: ShopProfile | null;
  currency: string;
  periodLabel: string;
  summary: HistoryFinancialSummary;
  batterySales: BatterySale[];
  chargingTickets: ChargingTicket[];
  tehzabSales: TehzabSale[];
  terminalSales: TerminalSale[];
  returns: BatteryReturn[];
  expenses: ShopExpense[];
  inventory: InventoryItem[];
}

export const HistoryStatementPrintPortal = React.memo(function HistoryStatementPrintPortal({
  shopProfile,
  currency,
  periodLabel,
  summary,
  batterySales,
  chargingTickets,
  tehzabSales,
  terminalSales,
  returns,
  expenses,
  inventory,
}: HistoryStatementPrintPortalProps) {
  if (typeof document === 'undefined') return null;

  const shopName = shopProfile?.shopName || 'Al Makka Battery';
  const printedAt = new Date().toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });

  const totalBillsCount =
    batterySales.length +
    chargingTickets.length +
    tehzabSales.length +
    terminalSales.length +
    returns.length +
    expenses.length;

  return createPortal(
    <div id="history-statement-print-portal">
      {/* Statement Header */}
      <div className="border-b-2 border-black pb-3 mb-4 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-black uppercase tracking-tight">{shopName}</h1>
          {shopProfile?.address && <p className="text-[11px] mt-0.5">{shopProfile.address}</p>}
          {shopProfile?.phone && (
            <p className="text-[11px] font-mono-num">Tel: {shopProfile.phone}</p>
          )}
        </div>
        <div className="text-right">
          <p className="text-sm font-black uppercase tracking-wide">
            Complete History &amp; Profit Statement
          </p>
          <p className="text-[11px] font-bold mt-0.5">Period: {periodLabel}</p>
          <p className="text-[10px] font-mono-num mt-0.5">Printed: {printedAt}</p>
          <p className="text-[10px] font-mono-num">Total Records: {totalBillsCount}</p>
        </div>
      </div>

      {/* Section 0: Complete Profit & Kharcha Financial Summary */}
      <div className="mb-5 statement-keep-together">
        <h2 className="text-xs font-black uppercase tracking-wider border-b border-black pb-1 mb-2">
          Financial Summary (Category Profit &amp; Daily Kharcha)
        </h2>
        <table className="w-full text-[11px] border-collapse border border-black">
          <thead>
            <tr className="border-b border-black bg-slate-100">
              <th className="py-1.5 px-2.5 text-left font-bold border-r border-black">Category</th>
              <th className="py-1.5 px-2.5 text-right font-bold border-r border-black">Records</th>
              <th className="py-1.5 px-2.5 text-right font-bold border-r border-black">
                Gross Amount
              </th>
              <th className="py-1.5 px-2.5 text-right font-bold">Profit / Impact</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-black">
              <td className="py-1.5 px-2.5 border-r border-black font-semibold">
                Battery Sales ({summary.batteryUnits} units)
              </td>
              <td className="py-1.5 px-2.5 border-r border-black text-right font-mono-num">
                {summary.batteryCount}
              </td>
              <td className="py-1.5 px-2.5 border-r border-black text-right font-mono-num">
                {formatCurrency(summary.batteryRevenue, currency)}
              </td>
              <td className="py-1.5 px-2.5 text-right font-mono-num font-bold">
                + {formatCurrency(summary.batteryProfit, currency)}
              </td>
            </tr>
            <tr className="border-b border-black">
              <td className="py-1.5 px-2.5 border-r border-black font-semibold">
                Charging Services
              </td>
              <td className="py-1.5 px-2.5 border-r border-black text-right font-mono-num">
                {summary.chargingCount}
              </td>
              <td className="py-1.5 px-2.5 border-r border-black text-right font-mono-num">
                {formatCurrency(summary.chargingIncome, currency)}
              </td>
              <td className="py-1.5 px-2.5 text-right font-mono-num font-bold">
                + {formatCurrency(summary.chargingIncome, currency)}
              </td>
            </tr>
            <tr className="border-b border-black">
              <td className="py-1.5 px-2.5 border-r border-black font-semibold">
                Tehzab &amp; Water ({summary.tehzabLiters.toFixed(1)}L)
              </td>
              <td className="py-1.5 px-2.5 border-r border-black text-right font-mono-num">
                {summary.tehzabCount}
              </td>
              <td className="py-1.5 px-2.5 border-r border-black text-right font-mono-num">
                {formatCurrency(summary.tehzabIncome, currency)}
              </td>
              <td className="py-1.5 px-2.5 text-right font-mono-num font-bold">
                + {formatCurrency(summary.tehzabIncome, currency)}
              </td>
            </tr>
            <tr className="border-b border-black">
              <td className="py-1.5 px-2.5 border-r border-black font-semibold">
                Battery Terminals
              </td>
              <td className="py-1.5 px-2.5 border-r border-black text-right font-mono-num">
                {summary.terminalCount}
              </td>
              <td className="py-1.5 px-2.5 border-r border-black text-right font-mono-num">
                {formatCurrency(summary.terminalIncome, currency)}
              </td>
              <td className="py-1.5 px-2.5 text-right font-mono-num font-bold">
                + {formatCurrency(summary.terminalIncome, currency)}
              </td>
            </tr>
            <tr className="border-b border-black">
              <td className="py-1.5 px-2.5 border-r border-black font-semibold">
                Returns &amp; Refunds (Deducted)
              </td>
              <td className="py-1.5 px-2.5 border-r border-black text-right font-mono-num">
                {summary.returnsCount}
              </td>
              <td className="py-1.5 px-2.5 border-r border-black text-right font-mono-num">
                - {formatCurrency(summary.returnsRefund, currency)}
              </td>
              <td className="py-1.5 px-2.5 text-right font-mono-num font-bold">
                - {formatCurrency(summary.returnsRefund, currency)}
              </td>
            </tr>
            <tr className="border-b border-black">
              <td className="py-1.5 px-2.5 border-r border-black font-semibold">
                Daily Shop Kharcha / Expenses (Deducted)
              </td>
              <td className="py-1.5 px-2.5 border-r border-black text-right font-mono-num">
                {summary.expensesCount}
              </td>
              <td className="py-1.5 px-2.5 border-r border-black text-right font-mono-num">
                - {formatCurrency(summary.totalExpenses, currency)}
              </td>
              <td className="py-1.5 px-2.5 text-right font-mono-num font-bold">
                - {formatCurrency(summary.totalExpenses, currency)}
              </td>
            </tr>
            <tr className="bg-slate-100 font-black text-xs">
              <td className="py-2 px-2.5 border-r border-black uppercase">
                Total Gross Revenue / Net Shop Profit
              </td>
              <td className="py-2 px-2.5 border-r border-black text-right font-mono-num">
                {totalBillsCount}
              </td>
              <td className="py-2 px-2.5 border-r border-black text-right font-mono-num">
                {formatCurrency(summary.grossRevenue, currency)}
              </td>
              <td className="py-2 px-2.5 text-right font-mono-num">
                {formatCurrency(summary.netProfit, currency)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* 1. Battery Sales Table */}
      {batterySales.length > 0 && (
        <div className="mb-5">
          <div className="flex items-center justify-between border-b border-black pb-1 mb-1.5">
            <h3 className="text-xs font-black uppercase tracking-wider">
              1. Battery Sales ({batterySales.length})
            </h3>
            <span className="text-[11px] font-mono-num font-bold">
              Revenue: {formatCurrency(summary.batteryRevenue, currency)} · Profit:{' '}
              {formatCurrency(summary.batteryProfit, currency)}
            </span>
          </div>
          <table className="w-full text-[10px] border-collapse border border-black">
            <thead>
              <tr className="border-b border-black">
                <th className="py-1 px-2 text-left border-r border-black">Receipt #</th>
                <th className="py-1 px-2 text-left border-r border-black">Date</th>
                <th className="py-1 px-2 text-left border-r border-black">Customer</th>
                <th className="py-1 px-2 text-left border-r border-black">Battery &amp; Qty</th>
                <th className="py-1 px-2 text-right border-r border-black">Total</th>
                <th className="py-1 px-2 text-right">Profit</th>
              </tr>
            </thead>
            <tbody>
              {batterySales.map((s) => (
                <tr key={s.id} className="border-b border-black/40">
                  <td className="py-1 px-2 font-mono-num border-r border-black/40 whitespace-nowrap">
                    {s.receiptNo}
                  </td>
                  <td className="py-1 px-2 font-mono-num border-r border-black/40 whitespace-nowrap">
                    {formatDateDisplay(s.saleDate)}
                  </td>
                  <td className="py-1 px-2 border-r border-black/40">
                    {s.customerName}
                    {s.mobileNumber ? ` (${s.mobileNumber})` : ''}
                  </td>
                  <td className="py-1 px-2 border-r border-black/40">
                    {s.batteryName} · {s.capacityAh} Ah ×{s.quantity}
                  </td>
                  <td className="py-1 px-2 text-right font-mono-num font-bold border-r border-black/40 whitespace-nowrap">
                    {formatCurrency(s.totalAmount, currency)}
                  </td>
                  <td className="py-1 px-2 text-right font-mono-num whitespace-nowrap">
                    {formatCurrency(resolveSaleFinancials(s, inventory).profit, currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* 2. Charging Jobs Table */}
      {chargingTickets.length > 0 && (
        <div className="mb-5">
          <div className="flex items-center justify-between border-b border-black pb-1 mb-1.5">
            <h3 className="text-xs font-black uppercase tracking-wider">
              2. Charging Bills ({chargingTickets.length})
            </h3>
            <span className="text-[11px] font-mono-num font-bold">
              Total: {formatCurrency(summary.chargingIncome, currency)}
            </span>
          </div>
          <table className="w-full text-[10px] border-collapse border border-black">
            <thead>
              <tr className="border-b border-black">
                <th className="py-1 px-2 text-left border-r border-black">Receipt #</th>
                <th className="py-1 px-2 text-left border-r border-black">Date</th>
                <th className="py-1 px-2 text-left border-r border-black">Customer</th>
                <th className="py-1 px-2 text-left border-r border-black">Battery</th>
                <th className="py-1 px-2 text-left border-r border-black">Status</th>
                <th className="py-1 px-2 text-right">Fee</th>
              </tr>
            </thead>
            <tbody>
              {chargingTickets.map((c) => (
                <tr key={c.id} className="border-b border-black/40">
                  <td className="py-1 px-2 font-mono-num border-r border-black/40 whitespace-nowrap">
                    {c.receiptNo}
                  </td>
                  <td className="py-1 px-2 font-mono-num border-r border-black/40 whitespace-nowrap">
                    {formatDateDisplay(c.dropDate)}
                  </td>
                  <td className="py-1 px-2 border-r border-black/40">
                    {c.customerName}
                    {c.mobileNumber ? ` (${c.mobileNumber})` : ''}
                  </td>
                  <td className="py-1 px-2 border-r border-black/40">
                    {c.batteryName} ({c.voltage})
                  </td>
                  <td className="py-1 px-2 border-r border-black/40 whitespace-nowrap">
                    {c.status === 'delivered' ? 'Received' : 'Not Received'} ·{' '}
                    {c.paymentStatus === 'paid' ? 'Paid' : 'Pending'}
                  </td>
                  <td className="py-1 px-2 text-right font-mono-num font-bold whitespace-nowrap">
                    {formatCurrency(c.amount, currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* 3. Tehzab Sales Table */}
      {tehzabSales.length > 0 && (
        <div className="mb-5">
          <div className="flex items-center justify-between border-b border-black pb-1 mb-1.5">
            <h3 className="text-xs font-black uppercase tracking-wider">
              3. Tehzab Sales ({tehzabSales.length})
            </h3>
            <span className="text-[11px] font-mono-num font-bold">
              Total: {formatCurrency(summary.tehzabIncome, currency)} ({summary.tehzabLiters.toFixed(1)}L)
            </span>
          </div>
          <table className="w-full text-[10px] border-collapse border border-black">
            <thead>
              <tr className="border-b border-black">
                <th className="py-1 px-2 text-left border-r border-black">Receipt #</th>
                <th className="py-1 px-2 text-left border-r border-black">Date</th>
                <th className="py-1 px-2 text-left border-r border-black">Customer</th>
                <th className="py-1 px-2 text-left border-r border-black">Pack &amp; Type</th>
                <th className="py-1 px-2 text-right border-r border-black">Qty</th>
                <th className="py-1 px-2 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {tehzabSales.map((t) => (
                <tr key={t.id} className="border-b border-black/40">
                  <td className="py-1 px-2 font-mono-num border-r border-black/40 whitespace-nowrap">
                    {t.receiptNo}
                  </td>
                  <td className="py-1 px-2 font-mono-num border-r border-black/40 whitespace-nowrap">
                    {formatDateDisplay(t.saleDate)}
                  </td>
                  <td className="py-1 px-2 border-r border-black/40">{t.customerName}</td>
                  <td className="py-1 px-2 border-r border-black/40">
                    {t.litersLabel} ·{' '}
                    {t.productType === 'distilled_water'
                      ? 'Distilled Water'
                      : t.productType === 'electrolyte'
                      ? 'Electrolyte'
                      : 'Tehzab'}
                  </td>
                  <td className="py-1 px-2 text-right font-mono-num border-r border-black/40">
                    {t.quantity}
                  </td>
                  <td className="py-1 px-2 text-right font-mono-num font-bold whitespace-nowrap">
                    {formatCurrency(t.totalAmount, currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* 4. Terminal Sales Table */}
      {terminalSales.length > 0 && (
        <div className="mb-5">
          <div className="flex items-center justify-between border-b border-black pb-1 mb-1.5">
            <h3 className="text-xs font-black uppercase tracking-wider">
              4. Terminal Sales ({terminalSales.length})
            </h3>
            <span className="text-[11px] font-mono-num font-bold">
              Total: {formatCurrency(summary.terminalIncome, currency)}
            </span>
          </div>
          <table className="w-full text-[10px] border-collapse border border-black">
            <thead>
              <tr className="border-b border-black">
                <th className="py-1 px-2 text-left border-r border-black">Date</th>
                <th className="py-1 px-2 text-left border-r border-black">Terminal Name</th>
                <th className="py-1 px-2 text-right">Price</th>
              </tr>
            </thead>
            <tbody>
              {terminalSales.map((trm) => (
                <tr key={trm.id} className="border-b border-black/40">
                  <td className="py-1 px-2 font-mono-num border-r border-black/40 whitespace-nowrap">
                    {formatDateDisplay(trm.saleDate)}
                  </td>
                  <td className="py-1 px-2 border-r border-black/40">{trm.terminalName}</td>
                  <td className="py-1 px-2 text-right font-mono-num font-bold whitespace-nowrap">
                    {formatCurrency(trm.price, currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* 5. Returns & Refunds Table */}
      {returns.length > 0 && (
        <div className="mb-5">
          <div className="flex items-center justify-between border-b border-black pb-1 mb-1.5">
            <h3 className="text-xs font-black uppercase tracking-wider">
              5. Returns &amp; Refunds ({returns.length})
            </h3>
            <span className="text-[11px] font-mono-num font-bold">
              Total Refund: - {formatCurrency(summary.returnsRefund, currency)}
            </span>
          </div>
          <table className="w-full text-[10px] border-collapse border border-black">
            <thead>
              <tr className="border-b border-black">
                <th className="py-1 px-2 text-left border-r border-black">Return #</th>
                <th className="py-1 px-2 text-left border-r border-black">Date</th>
                <th className="py-1 px-2 text-left border-r border-black">Customer</th>
                <th className="py-1 px-2 text-left border-r border-black">Battery &amp; Type</th>
                <th className="py-1 px-2 text-right">Refund</th>
              </tr>
            </thead>
            <tbody>
              {returns.map((r) => (
                <tr key={r.id} className="border-b border-black/40">
                  <td className="py-1 px-2 font-mono-num border-r border-black/40 whitespace-nowrap">
                    {r.receiptNo}
                  </td>
                  <td className="py-1 px-2 font-mono-num border-r border-black/40 whitespace-nowrap">
                    {formatDateDisplay(r.returnDate)}
                  </td>
                  <td className="py-1 px-2 border-r border-black/40">{r.customerName}</td>
                  <td className="py-1 px-2 border-r border-black/40">
                    {r.batteryName} · {r.returnType.replace('_', ' ')}
                  </td>
                  <td className="py-1 px-2 text-right font-mono-num font-bold whitespace-nowrap">
                    - {formatCurrency(r.refundAmount, currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* 6. Daily Shop Kharcha / Expenses Table */}
      {expenses.length > 0 && (
        <div className="mb-5">
          <div className="flex items-center justify-between border-b border-black pb-1 mb-1.5">
            <h3 className="text-xs font-black uppercase tracking-wider">
              6. Daily Shop Kharcha / Expenses ({expenses.length})
            </h3>
            <span className="text-[11px] font-mono-num font-bold">
              Total Kharcha: - {formatCurrency(summary.totalExpenses, currency)}
            </span>
          </div>
          <table className="w-full text-[10px] border-collapse border border-black">
            <thead>
              <tr className="border-b border-black">
                <th className="py-1 px-2 text-left border-r border-black">Date</th>
                <th className="py-1 px-2 text-left border-r border-black">Expense / Item Name</th>
                <th className="py-1 px-2 text-left border-r border-black">Note</th>
                <th className="py-1 px-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {expenses.map((exp) => (
                <tr key={exp.id} className="border-b border-black/40">
                  <td className="py-1 px-2 font-mono-num border-r border-black/40 whitespace-nowrap">
                    {formatDateDisplay(exp.expenseDate)}
                  </td>
                  <td className="py-1 px-2 border-r border-black/40 font-semibold">
                    {exp.expenseName}
                  </td>
                  <td className="py-1 px-2 border-r border-black/40">{exp.notes || '-'}</td>
                  <td className="py-1 px-2 text-right font-mono-num font-bold whitespace-nowrap">
                    - {formatCurrency(exp.amount, currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {totalBillsCount === 0 && (
        <div className="border border-black p-6 text-center text-xs">
          No history records found for {periodLabel}.
        </div>
      )}

      {/* Footer Signature Line */}
      <div className="mt-6 pt-3 border-t border-black flex items-center justify-between text-[10px] statement-keep-together">
        <span>Generated by {shopName} POS System</span>
        <span>Owner Signature: ________________________</span>
      </div>
    </div>,
    document.body
  );
});
