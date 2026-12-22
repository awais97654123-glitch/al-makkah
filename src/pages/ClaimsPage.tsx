import React, { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  ClipboardCheck,
  ShieldAlert,
  Search,
  Eye,
  Printer,
  FileText,
  X,
  Calendar,
  AlertCircle,
  ArrowLeft,
  MessageCircle,
} from 'lucide-react';
import { useShop } from '../context/ShopContext';
import type { NavPage, WarrantyClaimAction } from '../types/pos';
import { formatDateDisplay, getTodayDateString } from '../utils/validation';

interface ClaimsPageProps {
  onNavigate: (page: NavPage) => void;
}

const ACTION_LABELS: Record<WarrantyClaimAction, string> = {
  company_claim: 'Company Claim',
  replaced_removed: 'Replaced & Out',
  voided_removed: 'Voided / Out',
};

const CLAIMS_PAGE_SIZE = 50;

export const ClaimsPage = React.memo(function ClaimsPage({ onNavigate }: ClaimsPageProps) {
  const { warrantyClaims, sales, setActiveReceipt } = useShop();

  const [searchQuery, setSearchQuery] = useState('');
  const [actionFilter, setActionFilter] = useState<'all' | WarrantyClaimAction>('all');
  const [visibleLimit, setVisibleLimit] = useState(CLAIMS_PAGE_SIZE);

  const deferredSearch = useDeferredValue(searchQuery);
  const q = deferredSearch.trim().toLowerCase();
  const thisMonth = getTodayDateString().slice(0, 7);

  const stats = useMemo(() => {
    let monthCount = 0;
    let companyCount = 0;
    let replacedCount = 0;

    for (const c of warrantyClaims) {
      if (c.claimDate.startsWith(thisMonth)) monthCount++;
      if (c.claimAction === 'company_claim') companyCount++;
      if (c.claimAction === 'replaced_removed') replacedCount++;
    }

    return {
      total: warrantyClaims.length,
      monthCount,
      companyCount,
      replacedCount,
    };
  }, [warrantyClaims, thisMonth]);

  const filteredClaims = useMemo(() => {
    return warrantyClaims.filter((c) => {
      if (actionFilter !== 'all' && c.claimAction !== actionFilter) return false;
      if (!q) return true;
      return (
        c.receiptNo.toLowerCase().includes(q) ||
        c.originalReceiptNo.toLowerCase().includes(q) ||
        c.customerName.toLowerCase().includes(q) ||
        c.mobileNumber.toLowerCase().includes(q) ||
        c.batteryName.toLowerCase().includes(q) ||
        c.diagnosticFault.toLowerCase().includes(q) ||
        c.oldBatterySerial.toLowerCase().includes(q) ||
        c.replacementSerial.toLowerCase().includes(q)
      );
    });
  }, [warrantyClaims, actionFilter, q]);

  // O(1) lookup indices for linking claims back to original sale bills
  const { salesById, salesByReceiptNo } = useMemo(() => {
    const byId = new Map<string, (typeof sales)[number]>();
    const byReceipt = new Map<string, (typeof sales)[number]>();
    for (const s of sales) {
      byId.set(s.id, s);
      byReceipt.set(s.receiptNo.toLowerCase(), s);
    }
    return { salesById: byId, salesByReceiptNo: byReceipt };
  }, [sales]);

  useEffect(() => {
    setVisibleLimit(CLAIMS_PAGE_SIZE);
  }, [actionFilter, q]);

  const visibleClaims = useMemo(
    () => filteredClaims.slice(0, visibleLimit),
    [filteredClaims, visibleLimit]
  );

  const handleLoadMore = useCallback(() => {
    setVisibleLimit((prev) => prev + CLAIMS_PAGE_SIZE);
  }, []);

  const openOriginalSaleBill = useCallback(
    (saleId: string, originalReceiptNo: string, autoPrint = false) => {
      const matched =
        salesById.get(saleId) || salesByReceiptNo.get(originalReceiptNo.toLowerCase());
      if (matched) {
        setActiveReceipt({ kind: 'battery', data: matched }, autoPrint);
      }
    },
    [salesById, salesByReceiptNo, setActiveReceipt]
  );

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Page Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 font-display flex items-center gap-2">
            <ClipboardCheck className="w-5 h-5 text-red-700 shrink-0" />
            <span>Warranty Claims &amp; Old Batteries</span>
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Every defective battery marked <strong className="text-red-700">WARRANTY OUT</strong> is
            permanently logged here with its exact fault reason and original sale bill.
          </p>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('warranty')}
          className="inline-flex items-center justify-center gap-1.5 h-11 sm:h-10 px-4 text-xs sm:text-sm font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          Check Warranty / New Claim
        </button>
      </div>

      {/* 4 Compact Claim KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Total Old Claims
          </p>
          <p className="text-xl sm:text-2xl font-extrabold font-mono-num text-red-700 mt-1">
            {stats.total}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">Protected non-deletable log</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            This Month
          </p>
          <p className="text-xl sm:text-2xl font-extrabold font-mono-num text-slate-900 mt-1">
            {stats.monthCount}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">Claims logged this month</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Company Claims
          </p>
          <p className="text-xl sm:text-2xl font-extrabold font-mono-num text-blue-700 mt-1">
            {stats.companyCount}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">Old batteries for company</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Replaced &amp; Out
          </p>
          <p className="text-xl sm:text-2xl font-extrabold font-mono-num text-emerald-700 mt-1">
            {stats.replacedCount}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">Customer replaced on spot</p>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {(
            [
              { id: 'all', label: `All (${warrantyClaims.length})` },
              { id: 'company_claim', label: 'Company Claim' },
              { id: 'replaced_removed', label: 'Replaced & Out' },
              { id: 'voided_removed', label: 'Voided' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActionFilter(tab.id)}
              className={`px-3 py-2 sm:py-1.5 text-xs font-bold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                actionFilter === tab.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full lg:w-96">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search claim #, bill #, customer, battery, fault..."
            className="w-full h-11 sm:h-10 pl-9 pr-8 text-base sm:text-sm bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:border-blue-600"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Claims List */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filteredClaims.length === 0 ? (
          <div className="p-10 text-center">
            <ClipboardCheck className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            <p className="text-sm font-bold text-slate-900">No warranty claims recorded yet</p>
            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
              When you scan an in-warranty battery bill or click <strong>Warranty Out</strong> on
              the Warranty page, the old battery and its fault reason automatically appear here.
            </p>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                    <th className="py-3 px-4">Claim # &amp; Orig. Bill</th>
                    <th className="py-3 px-4">Claim / Sale Date</th>
                    <th className="py-3 px-4">Customer</th>
                    <th className="py-3 px-4">Old Battery Details</th>
                    <th className="py-3 px-4">Fault / Problem Reason</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {visibleClaims.map((claim) => {
                    const hasOrigSale =
                      salesById.has(claim.saleId) ||
                      salesByReceiptNo.has(claim.originalReceiptNo.toLowerCase());
                    return (
                      <tr key={claim.id} className="hover:bg-red-50/25">
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 border border-red-300 bg-red-50 text-red-700 text-[10px] font-black uppercase tracking-wider rounded">
                            <ShieldAlert className="w-3 h-3" />
                            {claim.receiptNo}
                          </span>
                          <p className="text-[11px] font-mono-num text-blue-700 font-semibold mt-1">
                            Orig: {claim.originalReceiptNo}
                          </p>
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap text-xs">
                          <p className="font-mono-num font-bold text-slate-900">
                            {formatDateDisplay(claim.claimDate)}
                          </p>
                          <p className="font-mono-num text-[11px] text-slate-500 mt-0.5">
                            Sold {formatDateDisplay(claim.originalSaleDate)}
                          </p>
                        </td>
                        <td className="py-3.5 px-4">
                          <p className="text-xs font-bold text-slate-900">{claim.customerName}</p>
                          {claim.mobileNumber && (
                            <p className="text-[11px] font-mono-num text-slate-500">
                              {claim.mobileNumber}
                            </p>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-xs">
                          <p className="font-bold text-slate-900">
                            {claim.batteryName}
                            {claim.capacityAh ? ` (${claim.capacityAh} Ah)` : ''}
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {claim.warrantyPeriod} ·{' '}
                            <span className="font-semibold text-slate-700">
                              {ACTION_LABELS[claim.claimAction] || claim.claimAction}
                            </span>
                          </p>
                          {(claim.oldBatterySerial || claim.replacementSerial) && (
                            <p className="text-[10px] font-mono-num text-slate-500 mt-0.5">
                              {claim.oldBatterySerial ? `Old S/N: ${claim.oldBatterySerial}` : ''}
                              {claim.oldBatterySerial && claim.replacementSerial ? ' · ' : ''}
                              {claim.replacementSerial ? `New S/N: ${claim.replacementSerial}` : ''}
                            </p>
                          )}
                        </td>
                        <td className="py-3.5 px-4 max-w-[260px]">
                          <div className="inline-flex items-start gap-1.5 px-2.5 py-1.5 bg-red-50 border border-red-200 rounded-lg text-xs font-bold text-red-800">
                            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-600" />
                            <span className="break-words">{claim.diagnosticFault}</span>
                          </div>
                          {claim.notes && (
                            <p className="text-[11px] text-slate-500 mt-1 break-words">
                              Note: {claim.notes}
                            </p>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {hasOrigSale && (
                              <button
                                type="button"
                                onClick={() =>
                                  openOriginalSaleBill(claim.saleId, claim.originalReceiptNo, false)
                                }
                                title="View Original Bill with Red WARRANTY OUT Stamp"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
                              >
                                <FileText className="w-3.5 h-3.5" />
                                Orig. Bill
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setActiveReceipt({ kind: 'warranty_claim', data: claim }, false)
                              }
                              title="View Claim Slip"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              Slip
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setActiveReceipt({ kind: 'warranty_claim', data: claim }, true)
                              }
                              title="Print Claim Slip"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md cursor-pointer"
                            >
                              <Printer className="w-3.5 h-3.5" />
                              Print
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setActiveReceipt(
                                  { kind: 'warranty_claim', data: claim },
                                  false,
                                  'whatsapp'
                                )
                              }
                              title="Send Claim Slip via WhatsApp"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-md cursor-pointer"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              WhatsApp
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card Layout */}
            <div className="md:hidden divide-y divide-slate-200">
              {visibleClaims.map((claim) => {
                const hasOrigSale =
                  salesById.has(claim.saleId) ||
                  salesByReceiptNo.has(claim.originalReceiptNo.toLowerCase());
                return (
                  <div key={claim.id} className="p-4 space-y-3 bg-white">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 border-2 border-red-700 bg-red-50 text-red-700 text-[10px] font-black uppercase tracking-wider rounded">
                          <ShieldAlert className="w-3 h-3" />
                          {claim.receiptNo}
                        </span>
                        <p className="text-sm font-extrabold text-slate-900 mt-1">
                          {claim.customerName}
                        </p>
                        {claim.mobileNumber && (
                          <p className="text-xs font-mono-num text-slate-500">
                            {claim.mobileNumber}
                          </p>
                        )}
                      </div>
                      <div className="text-right text-[11px] font-mono-num text-slate-500 shrink-0">
                        <p className="font-bold text-slate-800 flex items-center justify-end gap-1">
                          <Calendar className="w-3 h-3" />
                          {formatDateDisplay(claim.claimDate)}
                        </p>
                        <p className="text-blue-700 font-semibold mt-0.5">
                          Orig: {claim.originalReceiptNo}
                        </p>
                      </div>
                    </div>

                    <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg text-xs">
                      <p className="text-[10px] font-extrabold uppercase tracking-wider text-red-600">
                        Old Battery Fault / Reason
                      </p>
                      <p className="font-extrabold text-red-900 mt-0.5">{claim.diagnosticFault}</p>
                      {claim.notes && (
                        <p className="text-[11px] text-red-800/80 mt-0.5">Note: {claim.notes}</p>
                      )}
                    </div>

                    <div className="p-2.5 bg-slate-50 border border-slate-200/80 rounded-lg text-xs space-y-1">
                      <div className="flex justify-between gap-2">
                        <span className="font-bold text-slate-900">{claim.batteryName}</span>
                        <span className="font-mono-num font-semibold text-slate-700">
                          {claim.capacityAh ? `${claim.capacityAh} Ah` : ''}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2 text-[11px] text-slate-600">
                        <span>Sold {formatDateDisplay(claim.originalSaleDate)}</span>
                        <span className="font-semibold text-slate-800">
                          {ACTION_LABELS[claim.claimAction] || claim.claimAction}
                        </span>
                      </div>
                      {(claim.oldBatterySerial || claim.replacementSerial) && (
                        <p className="text-[10px] font-mono-num text-slate-500 pt-1 border-t border-slate-200">
                          {claim.oldBatterySerial ? `Old S/N: ${claim.oldBatterySerial}` : ''}
                          {claim.oldBatterySerial && claim.replacementSerial ? ' · ' : ''}
                          {claim.replacementSerial ? `New S/N: ${claim.replacementSerial}` : ''}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {hasOrigSale && (
                        <button
                          type="button"
                          onClick={() =>
                            openOriginalSaleBill(claim.saleId, claim.originalReceiptNo, false)
                          }
                          className="flex-1 inline-flex items-center justify-center gap-1.5 h-10 px-3 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          Orig. Bill
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setActiveReceipt({ kind: 'warranty_claim', data: claim }, false)
                        }
                        className="flex-1 inline-flex items-center justify-center gap-1.5 h-10 px-3 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Claim Slip
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setActiveReceipt({ kind: 'warranty_claim', data: claim }, true)
                        }
                        className="inline-flex items-center justify-center gap-1.5 h-10 px-3.5 text-xs font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        Print
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setActiveReceipt(
                            { kind: 'warranty_claim', data: claim },
                            false,
                            'whatsapp'
                          )
                        }
                        className="inline-flex items-center justify-center gap-1.5 h-10 px-3.5 text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-lg cursor-pointer"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        WhatsApp
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
            {filteredClaims.length > visibleLimit && (
              <div className="px-4 py-3.5 border-t border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row items-center justify-between gap-2">
                <p className="text-xs text-slate-500 font-mono-num">
                  Showing {Math.min(visibleLimit, filteredClaims.length)} of {filteredClaims.length}{' '}
                  claims
                </p>
                <button
                  type="button"
                  onClick={handleLoadMore}
                  className="px-4 py-2 text-xs font-bold text-blue-700 bg-white border border-blue-200 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer"
                >
                  Show {Math.min(CLAIMS_PAGE_SIZE, filteredClaims.length - visibleLimit)} more (
                  {filteredClaims.length - visibleLimit} remaining)
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
});
