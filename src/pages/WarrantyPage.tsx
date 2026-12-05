import React, { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  Search,
  QrCode,
  Eye,
  Printer,
  X,
  Clock,
  ArrowRight,
  MessageCircle,
} from 'lucide-react';
import { useShop } from '../context/ShopContext';
import type { BatterySale, NavPage, WarrantyClaimAction } from '../types/pos';
import { formatCurrency, formatDateDisplay } from '../utils/validation';
import {
  COMMON_WARRANTY_FAULTS,
  evaluateBatteryWarranty,
  type ComputedWarrantyState,
} from '../utils/warranty';

interface WarrantyPageProps {
  onOpenScanner: () => void;
  onNavigate: (page: NavPage) => void;
}

type WarrantyFilterTab = 'all' | 'active' | 'expired' | 'warranty_out' | 'no_warranty';

const WARRANTY_PAGE_SIZE = 50;

export const WarrantyPage = React.memo(function WarrantyPage({
  onOpenScanner,
  onNavigate,
}: WarrantyPageProps) {
  const { sales, shopProfile, markBatteryWarrantyOut, setActiveReceipt } = useShop();
  const currency = shopProfile?.currency || 'Rs.';

  const [searchQuery, setSearchQuery] = useState('');
  const [filterTab, setFilterTab] = useState<WarrantyFilterTab>('all');
  const [visibleLimit, setVisibleLimit] = useState(WARRANTY_PAGE_SIZE);

  // Warranty Out Modal State (Mandatory Fault / Reason)
  const [selectedSale, setSelectedSale] = useState<BatterySale | null>(null);
  const [faultReason, setFaultReason] = useState('');
  const [claimAction, setClaimAction] = useState<WarrantyClaimAction>('company_claim');
  const [oldSerial, setOldSerial] = useState('');
  const [replacementSerial, setReplacementSerial] = useState('');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const deferredSearch = useDeferredValue(searchQuery);
  const q = deferredSearch.trim().toLowerCase();

  const evaluatedSales = useMemo(
    () =>
      sales.map((sale) => ({
        sale,
        warranty: evaluateBatteryWarranty(sale),
      })),
    [sales]
  );

  const counts = useMemo(() => {
    let active = 0;
    let expiringSoon = 0;
    let expired = 0;
    let warrantyOut = 0;
    let noWarranty = 0;

    for (const item of evaluatedSales) {
      if (item.warranty.state === 'active') {
        active++;
        if (item.warranty.isExpiringSoon) expiringSoon++;
      } else if (item.warranty.state === 'expired') {
        expired++;
      } else if (item.warranty.state === 'warranty_out') {
        warrantyOut++;
      } else {
        noWarranty++;
      }
    }

    return {
      all: evaluatedSales.length,
      active,
      expiringSoon,
      expired,
      warrantyOut,
      noWarranty,
    };
  }, [evaluatedSales]);

  const filteredItems = useMemo(() => {
    return evaluatedSales.filter(({ sale, warranty }) => {
      if (filterTab !== 'all' && warranty.state !== filterTab) return false;
      if (!q) return true;
      return (
        sale.receiptNo.toLowerCase().includes(q) ||
        sale.customerName.toLowerCase().includes(q) ||
        sale.mobileNumber.toLowerCase().includes(q) ||
        sale.batteryName.toLowerCase().includes(q) ||
        sale.capacityAh.toLowerCase().includes(q) ||
        sale.warranty.toLowerCase().includes(q) ||
        (sale.warrantyClaimReason || '').toLowerCase().includes(q)
      );
    });
  }, [evaluatedSales, filterTab, q]);

  useEffect(() => {
    setVisibleLimit(WARRANTY_PAGE_SIZE);
  }, [filterTab, q]);

  const visibleItems = useMemo(
    () => filteredItems.slice(0, visibleLimit),
    [filteredItems, visibleLimit]
  );

  const handleLoadMore = useCallback(() => {
    setVisibleLimit((prev) => prev + WARRANTY_PAGE_SIZE);
  }, []);

  const openWarrantyOutModal = useCallback((sale: BatterySale) => {
    setSelectedSale(sale);
    setFaultReason('');
    setClaimAction('company_claim');
    setOldSerial('');
    setReplacementSerial('');
    setNotes('');
    setFormError('');
  }, []);

  const closeWarrantyOutModal = useCallback(() => {
    setSelectedSale(null);
    setFaultReason('');
    setFormError('');
  }, []);

  const handleSubmitWarrantyOut = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!selectedSale) return;
      const cleanedReason = faultReason.trim();
      if (!cleanedReason) {
        setFormError('Fault / reason is required before marking Warranty Out.');
        return;
      }

      setSubmitting(true);
      setFormError('');
      try {
        await markBatteryWarrantyOut({
          saleId: selectedSale.id,
          diagnosticFault: cleanedReason,
          claimAction,
          oldBatterySerial: oldSerial.trim(),
          replacementSerial: replacementSerial.trim(),
          notes: notes.trim(),
        });
        closeWarrantyOutModal();
      } catch (err) {
        setFormError(err instanceof Error ? err.message : 'Could not process Warranty Out.');
      } finally {
        setSubmitting(false);
      }
    },
    [
      selectedSale,
      faultReason,
      claimAction,
      oldSerial,
      replacementSerial,
      notes,
      markBatteryWarrantyOut,
      closeWarrantyOutModal,
    ]
  );

  const renderStatusBadge = (
    state: ComputedWarrantyState,
    expiryDate: string | null,
    daysRemaining: number | null,
    daysExpired: number | null,
    claimedDate: string
  ) => {
    if (state === 'warranty_out') {
      return (
        <div className="space-y-0.5">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 border-2 border-red-700 text-red-700 bg-red-50 text-[10px] font-black uppercase tracking-wider rounded -rotate-1">
            <ShieldAlert className="w-3 h-3 shrink-0" />
            WARRANTY OUT
          </span>
          {claimedDate && (
            <p className="text-[10px] font-mono-num font-semibold text-red-800">
              {formatDateDisplay(claimedDate)}
            </p>
          )}
        </div>
      );
    }

    if (state === 'expired') {
      return (
        <div className="space-y-0.5">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 border border-amber-400 text-amber-900 bg-amber-50 text-[10px] font-extrabold uppercase tracking-wider rounded">
            <AlertTriangle className="w-3 h-3 shrink-0" />
            EXPIRED
          </span>
          {expiryDate && (
            <p className="text-[10px] font-mono-num text-amber-800">
              Ended {formatDateDisplay(expiryDate)}
              {daysExpired !== null ? ` (${daysExpired}d ago)` : ''}
            </p>
          )}
        </div>
      );
    }

    if (state === 'active') {
      return (
        <div className="space-y-0.5">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 border border-emerald-300 text-emerald-800 bg-emerald-50 text-[10px] font-extrabold uppercase tracking-wider rounded">
            <ShieldCheck className="w-3 h-3 shrink-0" />
            IN WARRANTY
          </span>
          {expiryDate && (
            <p className="text-[10px] font-mono-num font-semibold text-emerald-700">
              Until {formatDateDisplay(expiryDate)}
              {daysRemaining !== null ? ` (${daysRemaining}d left)` : ''}
            </p>
          )}
        </div>
      );
    }

    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 border border-slate-200 text-slate-500 bg-slate-50 text-[10px] font-bold uppercase tracking-wider rounded">
        No Warranty
      </span>
    );
  };

  const TABS: { id: WarrantyFilterTab; label: string; count: number }[] = [
    { id: 'all', label: 'All Bills', count: counts.all },
    { id: 'active', label: 'In Warranty', count: counts.active },
    { id: 'expired', label: 'Expired', count: counts.expired },
    { id: 'warranty_out', label: 'Warranty Out', count: counts.warrantyOut },
  ];

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Top Action Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 font-display flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-blue-700 shrink-0" />
            <span>Battery Warranty Verification</span>
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Scan any customer receipt to check live warranty date, mark defective batteries{' '}
            <strong className="text-red-700">WARRANTY OUT</strong>, and forward to Claims.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenScanner}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 h-11 sm:h-10 px-4 text-xs sm:text-sm font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
          >
            <QrCode className="w-4 h-4" />
            Scan Receipt QR
          </button>
          <button
            type="button"
            onClick={() => onNavigate('claims')}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 h-11 sm:h-10 px-3.5 text-xs font-bold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg transition-colors cursor-pointer"
          >
            View Claims ({counts.warrantyOut})
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* 4 Compact KPI Summary Tiles */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              In Warranty
            </span>
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="text-xl sm:text-2xl font-extrabold font-mono-num text-emerald-700 mt-1">
            {counts.active}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">Active valid coverage</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Expiring ≤ 30d
            </span>
            <Clock className="w-4 h-4 text-blue-600" />
          </div>
          <p className="text-xl sm:text-2xl font-extrabold font-mono-num text-slate-900 mt-1">
            {counts.expiringSoon}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">Ending within 30 days</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Expired
            </span>
            <AlertTriangle className="w-4 h-4 text-amber-600" />
          </div>
          <p className="text-xl sm:text-2xl font-extrabold font-mono-num text-amber-800 mt-1">
            {counts.expired}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">Warranty date passed</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Warranty Out
            </span>
            <ShieldAlert className="w-4 h-4 text-red-600" />
          </div>
          <p className="text-xl sm:text-2xl font-extrabold font-mono-num text-red-700 mt-1">
            {counts.warrantyOut}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">Stamped &amp; sent to Claims</p>
        </div>
      </div>

      {/* Filter Tabs + Search Input */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterTab(tab.id)}
                className={`px-3 py-2 sm:py-1.5 text-xs font-bold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  filterTab === tab.id
                    ? tab.id === 'warranty_out'
                      ? 'bg-red-600 text-white shadow-xs'
                      : tab.id === 'active'
                      ? 'bg-emerald-700 text-white shadow-xs'
                      : 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}{' '}
                <span className="font-mono-num text-[11px] opacity-80 ml-0.5">({tab.count})</span>
              </button>
            ))}
          </div>

          <div className="relative w-full lg:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search bill #, customer, mobile, battery..."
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
      </div>

      {/* Warranty Records List (Desktop Table + Mobile Cards) */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filteredItems.length === 0 ? (
          <div className="p-10 text-center">
            <ShieldCheck className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            <p className="text-sm font-bold text-slate-900">No battery warranty bills found</p>
            <p className="text-xs text-slate-500 mt-1">
              Battery sales created on the Selling page automatically appear here with live expiry
              tracking.
            </p>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                    <th className="py-3 px-4">Bill # &amp; Date</th>
                    <th className="py-3 px-4">Customer</th>
                    <th className="py-3 px-4">Battery &amp; Specs</th>
                    <th className="py-3 px-4">Warranty</th>
                    <th className="py-3 px-4">Live Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {visibleItems.map(({ sale, warranty }) => (
                    <tr
                      key={sale.id}
                      className={
                        warranty.state === 'warranty_out'
                          ? 'bg-red-50/30 hover:bg-red-50/50'
                          : 'hover:bg-slate-50/70'
                      }
                    >
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <p className="font-mono-num text-xs font-bold text-blue-700">
                          {sale.receiptNo}
                        </p>
                        <p className="font-mono-num text-[11px] text-slate-500 mt-0.5">
                          {formatDateDisplay(sale.saleDate)}
                        </p>
                      </td>
                      <td className="py-3.5 px-4">
                        <p className="font-semibold text-slate-900 text-xs">{sale.customerName}</p>
                        {sale.mobileNumber && (
                          <p className="font-mono-num text-[11px] text-slate-500">
                            {sale.mobileNumber}
                          </p>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-xs">
                        <p className="font-semibold text-slate-900">{sale.batteryName}</p>
                        <p className="text-[11px] text-slate-500 font-mono-num">
                          {sale.capacityAh} Ah × {sale.quantity} ·{' '}
                          {formatCurrency(sale.totalAmount, currency)}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 text-xs font-semibold text-slate-700 whitespace-nowrap">
                        {warranty.warrantyLabel}
                      </td>
                      <td className="py-3.5 px-4">
                        {renderStatusBadge(
                          warranty.state,
                          warranty.expiryDate,
                          warranty.daysRemaining,
                          warranty.daysExpired,
                          warranty.claimedDate
                        )}
                        {warranty.state === 'warranty_out' && warranty.claimReason && (
                          <p className="text-[11px] text-red-700 font-medium mt-1 max-w-[220px] truncate">
                            Reason: {warranty.claimReason}
                          </p>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {warranty.state === 'active' && (
                            <button
                              type="button"
                              onClick={() => openWarrantyOutModal(sale)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-extrabold text-white bg-red-600 hover:bg-red-700 rounded-md cursor-pointer"
                            >
                              <ShieldAlert className="w-3.5 h-3.5" />
                              Warranty Out
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setActiveReceipt({ kind: 'battery', data: sale }, false)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            See
                          </button>
                          <button
                            type="button"
                            onClick={() => setActiveReceipt({ kind: 'battery', data: sale }, true)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md cursor-pointer"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            Print
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setActiveReceipt({ kind: 'battery', data: sale }, false, 'whatsapp')
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-md cursor-pointer"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            WhatsApp
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Touch Card View */}
            <div className="md:hidden divide-y divide-slate-200">
              {visibleItems.map(({ sale, warranty }) => (
                <div
                  key={sale.id}
                  className={`p-4 space-y-3 ${
                    warranty.state === 'warranty_out' ? 'bg-red-50/35' : 'bg-white'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-mono-num text-xs font-bold text-blue-700">
                        {sale.receiptNo}
                      </p>
                      <p className="text-sm font-extrabold text-slate-900 truncate mt-0.5">
                        {sale.customerName}
                      </p>
                      {sale.mobileNumber && (
                        <p className="text-xs font-mono-num text-slate-500">{sale.mobileNumber}</p>
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      {renderStatusBadge(
                        warranty.state,
                        warranty.expiryDate,
                        warranty.daysRemaining,
                        warranty.daysExpired,
                        warranty.claimedDate
                      )}
                    </div>
                  </div>

                  <div className="bg-slate-50 border border-slate-200/80 rounded-lg p-2.5 text-xs space-y-1">
                    <div className="flex justify-between gap-2">
                      <span className="font-bold text-slate-900 truncate">{sale.batteryName}</span>
                      <span className="font-mono-num font-bold text-slate-800 shrink-0">
                        {sale.capacityAh} Ah × {sale.quantity}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2 text-[11px] text-slate-600">
                      <span>
                        Sale: <strong className="font-mono-num">{formatDateDisplay(sale.saleDate)}</strong>
                      </span>
                      <span>
                        Warranty: <strong>{warranty.warrantyLabel}</strong>
                      </span>
                    </div>
                    {warranty.state === 'warranty_out' && warranty.claimReason && (
                      <p className="text-[11px] font-bold text-red-700 pt-1 border-t border-slate-200">
                        Fault / Reason: {warranty.claimReason}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {warranty.state === 'active' && (
                      <button
                        type="button"
                        onClick={() => openWarrantyOutModal(sale)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 h-10 px-3 text-xs font-extrabold text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer"
                      >
                        <ShieldAlert className="w-4 h-4" />
                        Warranty Out
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setActiveReceipt({ kind: 'battery', data: sale }, false)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 h-10 px-3 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      See Bill
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveReceipt({ kind: 'battery', data: sale }, true)}
                      className="inline-flex items-center justify-center gap-1.5 h-10 px-3.5 text-xs font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Print
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setActiveReceipt({ kind: 'battery', data: sale }, false, 'whatsapp')
                      }
                      className="inline-flex items-center justify-center gap-1.5 h-10 px-3.5 text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-lg cursor-pointer"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      WhatsApp
                    </button>
                  </div>
                </div>
              ))}
            </div>
            {filteredItems.length > visibleLimit && (
              <div className="px-4 py-3.5 border-t border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row items-center justify-between gap-2">
                <p className="text-xs text-slate-500 font-mono-num">
                  Showing {Math.min(visibleLimit, filteredItems.length)} of {filteredItems.length}{' '}
                  bills
                </p>
                <button
                  type="button"
                  onClick={handleLoadMore}
                  className="px-4 py-2 text-xs font-bold text-blue-700 bg-white border border-blue-200 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer"
                >
                  Show {Math.min(WARRANTY_PAGE_SIZE, filteredItems.length - visibleLimit)} more (
                  {filteredItems.length - visibleLimit} remaining)
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Dedicated Warranty Out Modal (Mandatory Fault Reason + Auto Claim Move) */}
      {selectedSale && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Mark Battery Warranty Out"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg shadow-2xl overflow-hidden my-auto">
            <div className="px-4 sm:px-5 py-3.5 border-b border-red-200 bg-red-50 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-red-600 text-white flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm sm:text-base font-extrabold text-red-900 font-display truncate">
                    Mark Warranty Out · {selectedSale.receiptNo}
                  </h2>
                  <p className="text-[11px] text-red-700 truncate">
                    Stamps bill red WARRANTY OUT &amp; moves old battery to Claim page
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeWarrantyOutModal}
                aria-label="Close modal"
                className="p-1.5 text-red-700 hover:bg-red-100 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitWarrantyOut} className="p-4 sm:p-5 space-y-4">
              {/* Battery Summary Strip */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-1">
                <div className="flex justify-between gap-2">
                  <span className="font-extrabold text-slate-900">{selectedSale.customerName}</span>
                  <span className="font-mono-num text-slate-500">
                    {formatDateDisplay(selectedSale.saleDate)}
                  </span>
                </div>
                <p className="text-slate-700">
                  <strong>{selectedSale.batteryName}</strong> ({selectedSale.capacityAh} Ah) ·{' '}
                  Warranty: <strong>{selectedSale.warranty}</strong>
                </p>
              </div>

              {/* Quick Fault Chips */}
              <div>
                <p className="text-[11px] font-bold text-slate-700 mb-1.5">
                  Select Common Fault or Type Reason Below *
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {COMMON_WARRANTY_FAULTS.map((fault) => (
                    <button
                      key={fault}
                      type="button"
                      onClick={() => {
                        setFaultReason(fault);
                        setFormError('');
                      }}
                      className={`px-2.5 py-1.5 text-[11px] font-bold rounded-md border transition-colors cursor-pointer ${
                        faultReason === fault
                          ? 'bg-red-600 text-white border-red-600'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-red-50 hover:border-red-200'
                      }`}
                    >
                      {fault}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-800 mb-1">
                  Old Battery Fault / Reason (Required) *
                </label>
                <input
                  type="text"
                  required
                  maxLength={100}
                  value={faultReason}
                  onChange={(e) => {
                    setFaultReason(e.target.value);
                    if (formError) setFormError('');
                  }}
                  placeholder="Describe exact fault in old battery (e.g. Dead cell, not charging)..."
                  className="w-full h-11 px-3 text-base sm:text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-600/20 focus:border-red-600"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Claim Action
                  </label>
                  <select
                    value={claimAction}
                    onChange={(e) => setClaimAction(e.target.value as WarrantyClaimAction)}
                    className="w-full h-11 sm:h-10 px-3 text-base sm:text-xs font-semibold bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-red-600"
                  >
                    <option value="company_claim">Company Claim (Old Battery)</option>
                    <option value="replaced_removed">Replaced &amp; Warranty Out</option>
                    <option value="voided_removed">Voided / Warranty Out</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Old Battery Serial # (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={60}
                    value={oldSerial}
                    onChange={(e) => setOldSerial(e.target.value)}
                    placeholder="Serial on old battery"
                    className="w-full h-11 sm:h-10 px-3 text-base sm:text-xs font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-red-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Replacement Serial # (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={60}
                    value={replacementSerial}
                    onChange={(e) => setReplacementSerial(e.target.value)}
                    placeholder="New battery S/N if given"
                    className="w-full h-11 sm:h-10 px-3 text-base sm:text-xs font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-red-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Extra Remarks (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={300}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Any extra shop notes..."
                    className="w-full h-11 sm:h-10 px-3 text-base sm:text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-red-600"
                  />
                </div>
              </div>

              {formError && (
                <p className="text-xs font-bold text-red-700 bg-red-50 border border-red-200 px-3 py-2 rounded-lg">
                  {formError}
                </p>
              )}

              <div className="pt-2 border-t border-slate-200 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={closeWarrantyOutModal}
                  className="h-11 sm:h-10 px-4 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="h-11 sm:h-10 inline-flex items-center justify-center gap-2 px-5 text-xs sm:text-sm font-extrabold text-white bg-red-600 hover:bg-red-700 rounded-lg disabled:opacity-60 cursor-pointer"
                >
                  <ShieldAlert className="w-4 h-4" />
                  {submitting ? 'Stamping WARRANTY OUT...' : 'Confirm WARRANTY OUT'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
});
