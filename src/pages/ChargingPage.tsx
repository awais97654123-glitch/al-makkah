import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Printer,
  CheckCircle2,
  BatteryCharging,
  ScanLine,
  Camera,
  Eye,
  X,
  Phone,
  Calendar,
  Zap,
  QrCode,
  Stamp,
  Edit3,
  Save,
  Trash2,
  AlertTriangle,
  Clock,
  Smartphone,
  Plus,
  MessageCircle,
} from 'lucide-react';
import { useShop } from '../context/ShopContext';
import type { ChargingBatteryItem, ChargingTicket, PaymentStatus } from '../types/pos';
import {
  formatCurrency,
  formatDateDisplay,
  generateDocId,
  getTodayDateString,
} from '../utils/validation';
import { extractReceiptNoFromScan } from '../utils/qrBill';
import {
  getChargingHandoverSummary,
  getChargingTicketPaymentStatus,
  resolveChargingBatteries,
} from '../utils/charging';
import { ChargingScannerModal } from '../components/ChargingScannerModal';
import { InventorySuggestInput } from '../components/InventorySuggestInput';

interface ChargingPageProps {
  onOpenMobilePair?: () => void;
  mobileScannerConnected?: boolean;
}

const BATTERY_SIZE_PRESETS = ['50', '65', '75', '100', '120', '150', '180', '200', '230', '250'];

interface ChargingBatteryDraft {
  id: string;
  batteryName: string;
  voltage: string;
  serialNumber: string;
  amount: string;
}

function createChargingBatteryDraft(): ChargingBatteryDraft {
  return {
    id: generateDocId('charge_item'),
    batteryName: '',
    voltage: '150',
    serialNumber: '',
    amount: '',
  };
}

function formatBatterySize(val: string): string {
  const clean = val.trim();
  if (!clean) return '150 Ah';
  if (/^\d+$/.test(clean)) return `${clean} Ah`;
  return clean;
}

export const ChargingPage = React.memo(function ChargingPage({
  onOpenMobilePair,
  mobileScannerConnected = false,
}: ChargingPageProps = {}) {
  const {
    shopProfile,
    inventory,
    chargingTickets,
    createChargingTicket,
    markChargingReady,
    deliverChargingTicket,
    undoChargingBatteryHandover,
    updateChargingPayment,
    deleteChargingTicket,
    createKhataEntry,
    setActiveReceipt,
    notify,
    logActivity,
  } = useShop();

  const currency = shopProfile?.currency || 'Rs.';

  // Top Search Bar & Filter (Not Received vs Received vs Ready vs All)
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearch = useDeferredValue(searchQuery);
  const [statusFilter, setStatusFilter] = useState<'not_received' | 'received' | 'ready' | 'all'>('not_received');

  // Dual Scanner Controls: Physical USB Scanner vs PC Camera
  const [scannerMode, setScannerMode] = useState<'physical' | 'camera'>('physical');
  const [physicalScanOpen, setPhysicalScanOpen] = useState(false);
  const [physicalScanInput, setPhysicalScanInput] = useState('');
  const [cameraScannerOpen, setCameraScannerOpen] = useState(false);
  const physicalInputRef = useRef<HTMLInputElement | null>(null);

  // Scanned / Opened Charging Bill Detail Modal
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [isEditingTicket, setIsEditingTicket] = useState(false);
  const [editAmount, setEditAmount] = useState('');
  const [editPaymentStatus, setEditPaymentStatus] = useState<PaymentStatus>('pending');
  const [editNotes, setEditNotes] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [confirmDeleteTicket, setConfirmDeleteTicket] = useState(false);
  const [deletingTicket, setDeletingTicket] = useState(false);
  const [batteryPaymentChoices, setBatteryPaymentChoices] = useState<Record<string, PaymentStatus>>(
    {}
  );
  const [undoingHandoverBatteryId, setUndoingHandoverBatteryId] = useState<string | null>(null);
  const undoHandoverLockRef = useRef(false);
  const [receivingBatteryId, setReceivingBatteryId] = useState<string | null>(null);
  const receivingLockRef = useRef(false);

  // Manual Charging Drop-off Entry Form
  const [dropDate, setDropDate] = useState(getTodayDateString());
  const [customerName, setCustomerName] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [batteryRows, setBatteryRows] = useState<ChargingBatteryDraft[]>(() => [
    createChargingBatteryDraft(),
  ]);
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>('pending');
  const [paidNow, setPaidNow] = useState('');
  const [addToKhata, setAddToKhata] = useState(false);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const selectedTicket: ChargingTicket | null = useMemo(() => {
    if (!selectedTicketId) return null;
    return chargingTickets.find((t) => t.id === selectedTicketId) || null;
  }, [chargingTickets, selectedTicketId]);
  const selectedBatteries = useMemo(
    () => (selectedTicket ? resolveChargingBatteries(selectedTicket) : []),
    [selectedTicket]
  );
  const selectedHandover = useMemo(
    () => (selectedTicket ? getChargingHandoverSummary(selectedTicket) : null),
    [selectedTicket]
  );

  useEffect(() => {
    setIsEditingTicket(false);
    setConfirmDeleteTicket(false);
    if (selectedTicket) {
      setEditAmount(String(selectedTicket.amount));
      setEditPaymentStatus(selectedTicket.paymentStatus);
      setEditNotes(selectedTicket.notes || '');
      setBatteryPaymentChoices(
        Object.fromEntries(
          resolveChargingBatteries(selectedTicket).map((battery) => [
            battery.id,
            battery.paymentStatus,
          ])
        )
      );
    }
  }, [selectedTicket?.id]);

  const handleOpenEditTicket = () => {
    if (!selectedTicket || selectedHandover?.isComplete) return;
    setEditAmount(String(selectedTicket.amount));
    setEditPaymentStatus(selectedTicket.paymentStatus);
    setEditNotes(selectedTicket.notes || '');
    setConfirmDeleteTicket(false);
    setIsEditingTicket(true);
  };

  const handleSaveTicketEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicket || savingEdit) return;
    const parsedAmt = Number(editAmount);
    if (!Number.isFinite(parsedAmt) || parsedAmt < 0) {
      notify('error', 'Enter a valid charging fee.');
      return;
    }
    setSavingEdit(true);
    try {
      await updateChargingPayment(
        selectedTicket.id,
        editPaymentStatus,
        parsedAmt,
        editNotes.trim()
      );
      setIsEditingTicket(false);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteSelectedTicket = async () => {
    if (!selectedTicket || deletingTicket) return;
    setDeletingTicket(true);
    try {
      await deleteChargingTicket(selectedTicket.id);
      setSelectedTicketId(null);
      setConfirmDeleteTicket(false);
    } finally {
      setDeletingTicket(false);
    }
  };

  const handleUndoReceivedBattery = async (ticketId: string, batteryId: string) => {
    if (undoHandoverLockRef.current) return;
    if (
      !window.confirm(
        'Are you sure you want to mark this battery as Unreceived? Its previous handover status will be reversed.'
      )
    ) {
      return;
    }

    undoHandoverLockRef.current = true;
    setUndoingHandoverBatteryId(batteryId);
    try {
      await undoChargingBatteryHandover(ticketId, batteryId);
    } finally {
      undoHandoverLockRef.current = false;
      setUndoingHandoverBatteryId(null);
    }
  };

  const handleDeliverBattery = async (
    ticketId: string,
    batteryId: string,
    status: PaymentStatus
  ) => {
    if (receivingLockRef.current) return;
    receivingLockRef.current = true;
    setReceivingBatteryId(batteryId);
    try {
      await deliverChargingTicket(ticketId, batteryId, status);
    } finally {
      receivingLockRef.current = false;
      setReceivingBatteryId(null);
    }
  };

  // Process any scanned QR string (from Physical USB Scanner OR PC Camera)
  const handleQrScanValue = useCallback(
    (rawValue: string) => {
      const cleaned = rawValue.trim();
      if (!cleaned) return;

      const extractedReceipt = extractReceiptNoFromScan(cleaned);
      const needle = (extractedReceipt || cleaned).toLowerCase();

      const matched = chargingTickets.find(
        (t) =>
          t.receiptNo.toLowerCase() === needle ||
          t.receiptNo.toLowerCase().includes(needle)
      );

      if (matched) {
        const summary = getChargingHandoverSummary(matched);
        setSelectedTicketId(matched.id);
        setCameraScannerOpen(false);
        setPhysicalScanInput('');
        notify(
          summary.isComplete ? 'info' : 'success',
          summary.isComplete
            ? `Bill ${matched.receiptNo} opened — all ${summary.totalCount} batteries already received.`
            : `Bill ${matched.receiptNo} scanned — ${summary.receivedCount}/${summary.totalCount} batteries received.`
        );
        void logActivity({
          category: 'search',
          action: 'bill_search',
          title: 'Charging Bill Scanned',
          detail: `Opened charging ticket for ${matched.customerName} (${matched.batteryName}).`,
          refNo: matched.receiptNo,
        });
      } else {
        setSearchQuery(extractedReceipt || cleaned);
        setCameraScannerOpen(false);
        setPhysicalScanInput('');
        notify(
          'error',
          `No charging bill found for "${extractedReceipt || cleaned}". Check the receipt number.`
        );
      }
    },
    [chargingTickets, notify, logActivity]
  );

  // Note: Global handheld USB QR scans when not typing in an input are handled app-wide
  // by UniversalBillScannerModal (works for Charging, Battery Sales, Returns & Tehzab).
  // The dedicated Physical Scanner bar below also accepts direct USB scanner input.

  // Focus physical scanner box when toggled open
  useEffect(() => {
    if (physicalScanOpen) {
      requestAnimationFrame(() => physicalInputRef.current?.focus());
    }
  }, [physicalScanOpen]);

  const handlePhysicalFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!physicalScanInput.trim()) return;
    handleQrScanValue(physicalScanInput);
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // If shopkeeper scans directly into the top Search bar with a USB scanner, auto-open the bill!
    if (e.key === 'Enter' && searchQuery.trim()) {
      const extracted = extractReceiptNoFromScan(searchQuery);
      if (extracted) {
        const match = chargingTickets.find(
          (t) => t.receiptNo.toLowerCase() === extracted.toLowerCase()
        );
        if (match) {
          e.preventDefault();
          setSelectedTicketId(match.id);
          setSearchQuery('');
          void logActivity({
            category: 'search',
            action: 'bill_search',
            title: 'Charging Bill Searched',
            detail: `Opened charging ticket for ${match.customerName} (${match.batteryName}).`,
            refNo: match.receiptNo,
          });
        }
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerName.trim()) {
      notify('error', 'Please enter the customer name.');
      return;
    }
    if (
      batteryRows.length === 0 ||
      batteryRows.length > 20 ||
      batteryRows.some(
        (battery) =>
          !battery.batteryName.trim() ||
          !Number.isFinite(Number(battery.amount)) ||
          Number(battery.amount) < 0 ||
          Number(battery.amount) > 1000000
      ) ||
      batteryRows.reduce((total, battery) => total + (Number(battery.amount) || 0), 0) >
        1000000
    ) {
      notify('error', 'Enter a battery name and valid charging fee for each battery.');
      return;
    }

    const batteries: ChargingBatteryItem[] = batteryRows.map((battery) => ({
      batteryName: battery.batteryName.trim(),
      voltage: formatBatterySize(battery.voltage),
      serialNumber: battery.serialNumber.trim(),
      amount: Number(battery.amount),
    }));

    const totalAmt = batteries.reduce((total, battery) => total + battery.amount, 0);
    const paidNum = paidNow.trim()
      ? Math.max(0, Math.min(totalAmt, Number(paidNow) || 0))
      : paymentStatus === 'paid' && !addToKhata
        ? totalAmt
        : 0;
    const remainingDue = Math.max(0, totalAmt - paidNum);

    setSubmitting(true);
    try {
      const createdTicket = await createChargingTicket({
        dropDate,
        customerName: customerName.trim(),
        mobileNumber: mobileNumber.trim(),
        batteryName: batteries[0].batteryName,
        voltage: batteries[0].voltage,
        serialNumber: batteries[0].serialNumber,
        batteries,
        amount: totalAmt,
        paymentStatus: remainingDue <= 0 ? 'paid' : 'pending',
        paidCash: paidNow.trim() || addToKhata ? paidNum : undefined,
        notes: notes.trim(),
      });
      if (remainingDue > 0 && (addToKhata || paidNow.trim() !== '')) {
        await createKhataEntry({
          billDate: dropDate,
          customerName: customerName.trim(),
          mobileNumber: mobileNumber.trim(),
          sourceType: 'charging',
          linkedDocId: createdTicket.id,
          linkedReceiptNo: createdTicket.receiptNo,
          itemSummary: batteries.map((b) => `${b.batteryName} (${b.voltage})`).join(', ').slice(0, 280),
          totalAmount: totalAmt,
          paidAmount: paidNum,
          initialMethod: 'cash',
          notes: notes.trim(),
        });
        notify(
          'info',
          `Remaining ${formatCurrency(remainingDue, currency)} saved to ${customerName.trim()}'s Khata.`
        );
      }
      setDropDate(getTodayDateString());
      setCustomerName('');
      setMobileNumber('');
      setBatteryRows([createChargingBatteryDraft()]);
      setPaymentStatus('pending');
      setPaidNow('');
      setAddToKhata(false);
      setNotes('');
    } finally {
      setSubmitting(false);
    }
  };

  const searchMatchedTickets = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    if (!q) return chargingTickets;
    return chargingTickets.filter(
      (ticket) =>
        ticket.receiptNo.toLowerCase().includes(q) ||
        ticket.customerName.toLowerCase().includes(q) ||
        ticket.mobileNumber.toLowerCase().includes(q) ||
        ticket.batteryName.toLowerCase().includes(q) ||
        ticket.voltage.toLowerCase().includes(q) ||
        (ticket.batteries || []).some(
          (battery) =>
            battery.batteryName.toLowerCase().includes(q) ||
            battery.voltage.toLowerCase().includes(q) ||
            battery.serialNumber.toLowerCase().includes(q)
        )
    );
  }, [chargingTickets, deferredSearch]);

  const filteredTickets = useMemo(() => {
    return searchMatchedTickets.filter((ticket) => {
      const handover = getChargingHandoverSummary(ticket);
      if (statusFilter === 'not_received' && handover.isComplete) return false;
      if (statusFilter === 'ready' && (ticket.status !== 'ready' || handover.isComplete)) return false;
      if (statusFilter === 'received' && !handover.isComplete) return false;
      return true;
    });
  }, [searchMatchedTickets, statusFilter]);

  const counts = useMemo(() => {
    const source = searchMatchedTickets;
    return {
      notReceived: source.filter((t) => !getChargingHandoverSummary(t).isComplete).length,
      ready: source.filter(
        (t) => t.status === 'ready' && !getChargingHandoverSummary(t).isComplete
      ).length,
      charging: source.filter(
        (t) => t.status === 'charging' && !getChargingHandoverSummary(t).isComplete
      ).length,
      received: source.filter((t) => getChargingHandoverSummary(t).isComplete).length,
      all: source.length,
    };
  }, [searchMatchedTickets]);

  const inputBase =
    'w-full h-10 px-3.5 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 transition-colors';
  const totalChargingFee = batteryRows.reduce(
    (total, battery) => total + (Number(battery.amount) || 0),
    0
  );

  return (
    <div className="space-y-5">
      {/* TOP BAR: Customer Search + Dual QR Scanner (Physical USB Scanner + PC Camera) */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-col lg:flex-row lg:items-center gap-3.5">
          {/* Customer / Receipt Search Input */}
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder="Search charging bill by customer name, mobile #, battery, or CHG receipt #..."
              className="w-full h-11 pl-10 pr-9 text-sm bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* 2 Scanner Options: Physical USB Scanner & PC Camera */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setScannerMode('physical');
                setPhysicalScanOpen((prev) => !prev);
                setCameraScannerOpen(false);
              }}
              className={`inline-flex items-center gap-2 h-11 px-4 text-xs sm:text-sm font-bold rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                physicalScanOpen || scannerMode === 'physical'
                  ? 'bg-blue-700 text-white border-blue-700 hover:bg-blue-800'
                  : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
              }`}
            >
              <ScanLine className="w-4 h-4 shrink-0" />
              <span>Physical Scanner</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setScannerMode('camera');
                setPhysicalScanOpen(false);
                setCameraScannerOpen(true);
              }}
              className="inline-flex items-center gap-2 h-11 px-4 text-xs sm:text-sm font-bold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <Camera className="w-4 h-4 text-blue-700 shrink-0" />
              <span>PC Camera</span>
            </button>

            {onOpenMobilePair && (
              <button
                type="button"
                onClick={onOpenMobilePair}
                className={`inline-flex items-center gap-2 h-11 px-4 text-xs sm:text-sm font-bold rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                  mobileScannerConnected
                    ? 'bg-emerald-700 text-white border-emerald-700 hover:bg-emerald-800'
                    : 'bg-emerald-50 text-emerald-900 border-emerald-300 hover:bg-emerald-100'
                }`}
              >
                <Smartphone className="w-4 h-4 shrink-0" />
                <span>{mobileScannerConnected ? 'Mobile Cam Live' : 'Mobile Camera'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Dedicated Physical USB / Handheld QR Scanner Input Bar */}
        {physicalScanOpen && (
          <form
            onSubmit={handlePhysicalFormSubmit}
            className="p-3.5 bg-blue-50/80 border border-blue-200 rounded-lg flex flex-col sm:flex-row sm:items-center gap-3"
          >
            <div className="flex items-center gap-2 text-xs font-bold text-blue-900 shrink-0">
              <QrCode className="w-4 h-4 text-blue-700 shrink-0" />
              <span>USB Scanner Ready:</span>
            </div>
            <input
              ref={physicalInputRef}
              type="text"
              value={physicalScanInput}
              onChange={(e) => setPhysicalScanInput(e.target.value)}
              placeholder="Point physical USB QR scanner at customer's receipt & pull trigger (auto-opens bill)..."
              className="flex-1 h-9 px-3 text-xs sm:text-sm font-mono-num bg-white border border-blue-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/25 focus:border-blue-600"
            />
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="submit"
                className="px-3.5 h-9 text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
              >
                Open Bill
              </button>
              <button
                type="button"
                onClick={() => setPhysicalScanOpen(false)}
                className="p-2 text-slate-500 hover:text-slate-800 rounded-md cursor-pointer"
                aria-label="Close scanner bar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </form>
        )}
      </div>

      {/* MAIN TWO-COLUMN WORKSPACE */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* LEFT PANEL: Manual Battery Charging Entry Form */}
        <form
          onSubmit={handleSubmit}
          className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4"
        >
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200">
            <div>
              <h2 className="text-base font-extrabold text-slate-900 font-display">
                New Battery Charging Entry
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Manually log customer&apos;s battery &amp; print receipt with QR code
              </p>
            </div>
            <div className="hidden sm:flex items-center gap-1 text-[11px] font-mono-num text-blue-700 font-semibold">
              <QrCode className="w-3.5 h-3.5" />
              <span>QR Slip</span>
            </div>
          </div>

          {/* Customer Name & Mobile */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label
                htmlFor="chg-customer"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Customer Name <span className="text-red-600">*</span>
              </label>
              <input
                id="chg-customer"
                type="text"
                required
                maxLength={100}
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Enter customer name"
                className={inputBase}
              />
            </div>

            <div>
              <label
                htmlFor="chg-mobile"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Mobile Number
              </label>
              <input
                id="chg-mobile"
                type="tel"
                maxLength={30}
                value={mobileNumber}
                onChange={(e) => setMobileNumber(e.target.value)}
                placeholder="0300-1234567"
                className={`${inputBase} font-mono-num`}
              />
            </div>
          </div>

          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold text-slate-800">Batteries on this bill</h3>
                <p className="text-[11px] text-slate-500">One customer and one QR bill for all batteries</p>
              </div>
              <button
                type="button"
                disabled={batteryRows.length >= 20}
                onClick={() => setBatteryRows((rows) => [...rows, createChargingBatteryDraft()])}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg disabled:opacity-50 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Battery
              </button>
            </div>

            {batteryRows.map((battery, index) => (
              <div
                key={battery.id}
                className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-slate-700">Battery {index + 1}</p>
                  {batteryRows.length > 1 && (
                    <button
                      type="button"
                      aria-label={`Remove battery ${index + 1}`}
                      onClick={() =>
                        setBatteryRows((rows) => rows.filter((row) => row.id !== battery.id))
                      }
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50 rounded-md cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      Remove
                    </button>
                  )}
                </div>

                <div>
                  <label
                    htmlFor={`chg-battery-${battery.id}`}
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    Battery Name / Model <span className="text-red-600">*</span>
                  </label>
                  <InventorySuggestInput
                    id={`chg-battery-${battery.id}`}
                    required
                    value={battery.batteryName}
                    onChange={(value) =>
                      setBatteryRows((rows) =>
                        rows.map((row) =>
                          row.id === battery.id ? { ...row, batteryName: value } : row
                        )
                      )
                    }
                    inventory={inventory}
                    currency={currency}
                    showPrice={false}
                    onSelectItem={(item) =>
                      setBatteryRows((rows) =>
                        rows.map((row) =>
                          row.id === battery.id
                            ? {
                                ...row,
                                batteryName: item.batteryName,
                                voltage: item.capacityAh || row.voltage,
                              }
                            : row
                        )
                      )
                    }
                    placeholder="Type battery name..."
                    className={inputBase}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor={`chg-size-${battery.id}`}
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Size / Type
                    </label>
                    <div className="flex flex-wrap gap-1 mb-1.5">
                      {BATTERY_SIZE_PRESETS.map((size) => (
                        <button
                          key={size}
                          type="button"
                          onClick={() =>
                            setBatteryRows((rows) =>
                              rows.map((row) =>
                                row.id === battery.id ? { ...row, voltage: size } : row
                              )
                            )
                          }
                          className={`px-1.5 py-0.5 text-[10px] font-mono-num font-semibold rounded border cursor-pointer ${
                            battery.voltage === size
                              ? 'bg-blue-700 text-white border-blue-700'
                              : 'bg-white text-slate-600 border-slate-200'
                          }`}
                        >
                          {size}
                        </button>
                      ))}
                    </div>
                    <input
                      id={`chg-size-${battery.id}`}
                      type="text"
                      required
                      maxLength={30}
                      value={battery.voltage}
                      onChange={(event) =>
                        setBatteryRows((rows) =>
                          rows.map((row) =>
                            row.id === battery.id ? { ...row, voltage: event.target.value } : row
                          )
                        )
                      }
                      placeholder="e.g. 150 Ah"
                      className={`${inputBase} font-mono-num`}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor={`chg-serial-${battery.id}`}
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Serial Number <span className="text-slate-400">(optional)</span>
                    </label>
                    <input
                      id={`chg-serial-${battery.id}`}
                      type="text"
                      maxLength={80}
                      value={battery.serialNumber}
                      onChange={(event) =>
                        setBatteryRows((rows) =>
                          rows.map((row) =>
                            row.id === battery.id
                              ? { ...row, serialNumber: event.target.value }
                              : row
                          )
                        )
                      }
                      placeholder="Battery serial"
                      className={`${inputBase} font-mono-num`}
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor={`chg-fee-${battery.id}`}
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    Charging Fee ({currency}) <span className="text-red-600">*</span>
                  </label>
                  <input
                    id={`chg-fee-${battery.id}`}
                    type="number"
                    min={0}
                    max={1000000}
                    step="any"
                    required
                    value={battery.amount}
                    placeholder="300"
                    onChange={(event) =>
                      setBatteryRows((rows) =>
                        rows.map((row) =>
                          row.id === battery.id ? { ...row, amount: event.target.value } : row
                        )
                      )
                    }
                    className={`${inputBase} font-mono-num font-semibold`}
                  />
                </div>
              </div>
            ))}
          </section>

          <div>
            <label
              htmlFor="chg-date"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Drop-off Date
            </label>
            <input
              id="chg-date"
              type="date"
              required
              value={dropDate}
              onChange={(e) => setDropDate(e.target.value)}
              className={`${inputBase} font-mono-num`}
            />
          </div>

          {/* Charging Fee & Payment Status */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
            <div className="sm:col-span-5 p-3 rounded-lg bg-blue-50 border border-blue-100">
              <p className="text-xs font-semibold text-blue-900">One Bill Total</p>
              <p className="mt-1 text-lg font-extrabold font-mono-num text-blue-950">
                {formatCurrency(totalChargingFee, currency)}
              </p>
              <p className="text-[11px] text-blue-700">
                Total for {batteryRows.length === 1 ? '1 battery' : `${batteryRows.length} batteries`}
              </p>
            </div>

            <div className="sm:col-span-7">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Payment Status
              </label>
              <div className="grid grid-cols-2 gap-2 h-10">
                <button
                  type="button"
                  onClick={() => setPaymentStatus('paid')}
                  className={`text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                    paymentStatus === 'paid'
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  Paid Now
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentStatus('pending')}
                  className={`text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                    paymentStatus === 'pending'
                      ? 'bg-amber-600 text-white border-amber-600'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  Pay on Pickup
                </button>
              </div>
            </div>
          </div>

          {/* Optional Khata (Udhar) & Partial Payment */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={addToKhata}
                  onChange={(e) => setAddToKhata(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-rose-700 focus:ring-rose-600"
                />
                <span>Send unpaid balance to Khata Ledger (Udhar)</span>
              </label>
              <button
                type="button"
                onClick={() => {
                  setPaymentStatus('pending');
                  setPaidNow('0');
                  setAddToKhata(true);
                }}
                className="text-[11px] font-semibold text-rose-700 hover:underline cursor-pointer"
              >
                Full Udhar
              </button>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min="0"
                max={totalChargingFee || undefined}
                step="any"
                value={paidNow}
                onChange={(e) => {
                  setPaidNow(e.target.value);
                  const num = Number(e.target.value);
                  if (e.target.value.trim() && Number.isFinite(num) && num < totalChargingFee) {
                    setAddToKhata(true);
                    setPaymentStatus('pending');
                  } else if (totalChargingFee > 0 && num >= totalChargingFee) {
                    setPaymentStatus('paid');
                    setAddToKhata(false);
                  }
                }}
                placeholder={`Paid now (${currency}) — optional`}
                className="flex-1 h-9 px-3 text-xs font-mono-num font-semibold bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              />
              {addToKhata && totalChargingFee > 0 && (
                <span className="text-xs font-mono-num font-bold text-rose-700 whitespace-nowrap">
                  Due: {formatCurrency(Math.max(0, totalChargingFee - (Number(paidNow) || 0)), currency)}
                </span>
              )}
            </div>
          </div>

          {/* Notes */}
          <div>
            <label
              htmlFor="chg-notes"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Battery Condition / Note
            </label>
            <input
              id="chg-notes"
              type="text"
              maxLength={300}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Low gravity, water topped up, terminal mark"
              className={inputBase}
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full h-11 inline-flex items-center justify-center gap-2 px-5 text-sm font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            {submitting ? 'Creating Slip...' : 'Save & Print Charging Receipt (with QR)'}
          </button>
        </form>

        {/* RIGHT PANEL: Charging Bills List with Clear RECEIVED vs NOT RECEIVED Tracking */}
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-200 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 font-display">
                  {searchQuery.trim() ? 'Matching Charging Bills' : 'Shop Charging Bills'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Track which customers have received their battery and which batteries are still in shop
                </p>
              </div>
              <span className="text-xs font-mono-num font-bold text-slate-600">
                Total: {counts.all}
              </span>
            </div>

            {/* Quick Clickable Summary Cards: NOT RECEIVED vs RECEIVED */}
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setStatusFilter('not_received')}
                className={`p-3 rounded-xl border-2 text-left transition-all cursor-pointer ${
                  statusFilter === 'not_received'
                    ? 'border-red-500 bg-red-50/70'
                    : 'border-slate-200 bg-slate-50/60 hover:border-red-300 hover:bg-red-50/30'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-red-700">
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                    Not Received
                  </span>
                  <span className="text-lg font-black font-mono-num text-red-700">
                    {counts.notReceived}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  {counts.charging} charging · {counts.ready} ready in shop
                </p>
              </button>

              <button
                type="button"
                onClick={() => setStatusFilter('received')}
                className={`p-3 rounded-xl border-2 text-left transition-all cursor-pointer ${
                  statusFilter === 'received'
                    ? 'border-emerald-600 bg-emerald-50/80'
                    : 'border-slate-200 bg-slate-50/60 hover:border-emerald-300 hover:bg-emerald-50/30'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-emerald-800">
                    <Stamp className="w-3.5 h-3.5 shrink-0" />
                    Received
                  </span>
                  <span className="text-lg font-black font-mono-num text-emerald-800">
                    {counts.received}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  Handed over with RECEIVED stamp
                </p>
              </button>
            </div>

            {/* Filter Tabs Row (Always Available Even While Searching) */}
            <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'not_received', label: `Not Received (${counts.notReceived})` },
                  { id: 'received', label: `Received (${counts.received})` },
                  { id: 'ready', label: `Ready (${counts.ready})` },
                  { id: 'all', label: `All (${counts.all})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`flex-1 min-w-fit px-3 py-1.5 text-xs font-bold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    statusFilter === tab.id
                      ? tab.id === 'received'
                        ? 'bg-emerald-700 text-white shadow-xs'
                        : tab.id === 'not_received'
                        ? 'bg-red-600 text-white shadow-xs'
                        : 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {filteredTickets.length === 0 ? (
            <div className="p-12 text-center space-y-2">
              <p className="text-sm font-bold text-slate-800">
                {searchQuery.trim()
                  ? `No ${
                      statusFilter === 'received'
                        ? 'Received'
                        : statusFilter === 'not_received'
                        ? 'Not Received'
                        : statusFilter === 'ready'
                        ? 'Ready'
                        : ''
                    } charging bill matched "${searchQuery.trim()}"`
                  : statusFilter === 'received'
                  ? 'No batteries marked Received yet'
                  : statusFilter === 'not_received'
                  ? 'All customer batteries have been Received!'
                  : 'No charging bills in this list'}
              </p>
              <p className="text-xs text-slate-500">
                {searchQuery.trim() && counts.all > 0
                  ? `${counts.all} matching bill(s) exist in another tab.`
                  : 'Enter a customer battery on the left to generate a charging receipt with QR code.'}
              </p>
              {statusFilter !== 'all' && counts.all > 0 && (
                <button
                  type="button"
                  onClick={() => setStatusFilter('all')}
                  className="mt-2 inline-flex items-center px-3.5 py-1.5 text-xs font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg cursor-pointer"
                >
                  Show All ({counts.all})
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[calc(100vh-17rem)] overflow-y-auto">
              {filteredTickets.map((ticket) => {
                const handover = getChargingHandoverSummary(ticket);
                const isReceived = handover.isComplete;
                const isPartiallyReceived = handover.receivedCount > 0 && !isReceived;
                const batteries = resolveChargingBatteries(ticket);
                return (
                  <div
                    key={ticket.id}
                    className={`p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 transition-colors ${
                      isReceived ? 'bg-emerald-50/30 hover:bg-emerald-50/55' : 'hover:bg-slate-50/80'
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono-num font-bold text-blue-700">
                          {ticket.receiptNo}
                        </span>
                        <span className="text-slate-300">·</span>
                        <span className="font-mono-num text-slate-500">
                          {formatDateDisplay(ticket.dropDate)}
                        </span>
                        <span className="text-slate-300">·</span>
                        {isReceived ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 border-2 border-emerald-700 text-emerald-800 bg-emerald-50 text-[10px] font-black uppercase tracking-wider rounded -rotate-1">
                            <Stamp className="w-3 h-3" />
                            RECEIVED {ticket.deliveredDate ? `· ${formatDateDisplay(ticket.deliveredDate)}` : ''}
                          </span>
                        ) : isPartiallyReceived ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 border border-amber-400 text-amber-800 bg-amber-50 text-[10px] font-extrabold uppercase tracking-wider rounded">
                            PARTIAL · {handover.receivedCount}/{handover.totalCount} RECEIVED
                          </span>
                        ) : (
                          <>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 border border-red-300 text-red-700 bg-red-50 text-[10px] font-extrabold uppercase tracking-wider rounded">
                              <Clock className="w-3 h-3" />
                              NOT RECEIVED
                            </span>
                            <span
                              className={`text-[11px] font-bold ${
                                ticket.status === 'ready' ? 'text-blue-700' : 'text-amber-700'
                              }`}
                            >
                              {ticket.status === 'ready' ? 'Ready for Pickup' : 'Charging'}
                            </span>
                          </>
                        )}
                      </div>

                      <p className="text-sm font-bold text-slate-900">
                        {ticket.customerName}
                        {ticket.mobileNumber && (
                          <span className="font-mono-num font-normal text-xs text-slate-500 ml-2">
                            {ticket.mobileNumber}
                          </span>
                        )}
                      </p>

                      <p className="text-xs text-slate-700">
                        <span className="font-semibold text-slate-900">
                          {batteries
                            .map((battery) => {
                              const receivedLabel =
                                battery.handoverStatus === 'received' ? ' · RECEIVED' : '';
                              return `${battery.batteryName} ${battery.voltage}${
                                battery.serialNumber ? ` · SN ${battery.serialNumber}` : ''
                              }${receivedLabel}`;
                            })
                            .join(' / ')}
                        </span>{' '}
                        ·{' '}
                        <span className="font-mono-num font-bold text-slate-900">
                          {formatCurrency(ticket.amount, currency)}
                        </span>{' '}
                        <span className="text-slate-500">
                          ({getChargingTicketPaymentStatus(ticket) === 'paid' ? 'Paid' : 'Payment pending'})
                        </span>
                      </p>

                      {ticket.notes && (
                        <p className="text-xs text-slate-500 truncate">{ticket.notes}</p>
                      )}
                    </div>

                    {/* Ticket Actions */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setSelectedTicketId(ticket.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Open Bill
                      </button>

                      <button
                        type="button"
                        onClick={() => setActiveReceipt({ kind: 'charging', data: ticket }, false)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg whitespace-nowrap cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        Print
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setActiveReceipt({ kind: 'charging', data: ticket }, false, 'whatsapp')
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-lg whitespace-nowrap cursor-pointer"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        WhatsApp
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* SCANNED / OPENED CHARGING BILL MODAL (Battery Info + Receive Handover + RECEIVED Stamp Symbol) */}
      {selectedTicket && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Charging Bill Details"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg shadow-2xl overflow-hidden my-auto">
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-blue-700">
                  Charging Bill Verification
                </p>
                <h3 className="text-lg font-extrabold font-mono-num text-slate-900">
                  {selectedTicket.receiptNo}
                </h3>
              </div>
              <div className="flex items-center gap-1.5">
                {!selectedHandover?.isComplete && (
                  <button
                    type="button"
                    onClick={() =>
                      isEditingTicket ? setIsEditingTicket(false) : handleOpenEditTicket()
                    }
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg border transition-colors cursor-pointer ${
                      isEditingTicket
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    {isEditingTicket ? 'Cancel Edit' : 'Edit Bill'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedTicketId(null)}
                  aria-label="Close bill details"
                  className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Modal Body */}
            <div className="p-5 sm:p-6 space-y-5 relative">
              {/* BOLD RECEIVED RUBBER STAMP OR NOT RECEIVED BANNER */}
              {selectedHandover?.isComplete ? (
                <div className="flex justify-center py-2">
                  <div className="border-4 border-emerald-700 rounded-xl p-1 -rotate-2 bg-emerald-50/90 shadow-xs">
                    <div className="border-2 border-emerald-700 rounded-lg px-6 py-2.5 text-center">
                      <div className="flex items-center justify-center gap-2 text-emerald-800">
                        <Stamp className="w-5 h-5" />
                        <span className="text-xl font-black tracking-widest uppercase font-display">
                          RECEIVED
                        </span>
                      </div>
                      <p className="text-[11px] font-mono-num font-bold text-emerald-800 mt-0.5 uppercase">
                        All {selectedHandover.totalCount} Batteries Handed Over
                        {selectedTicket.deliveredDate
                          ? ` · ${formatDateDisplay(selectedTicket.deliveredDate)}`
                          : ''}
                      </p>
                    </div>
                  </div>
                </div>
              ) : selectedHandover && selectedHandover.receivedCount > 0 ? (
                <div className="px-4 py-2.5 bg-amber-50 border border-amber-300 rounded-xl flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold uppercase tracking-wider text-amber-800">
                    PARTIALLY RECEIVED
                  </span>
                  <span className="text-[11px] font-bold text-amber-900">
                    {selectedHandover.receivedCount} of {selectedHandover.totalCount} batteries handed over
                  </span>
                </div>
              ) : (
                <div className="px-4 py-2.5 bg-red-50 border border-red-200 rounded-xl flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-red-700">
                    <Clock className="w-4 h-4 shrink-0" />
                    NOT RECEIVED — Battery Still in Shop
                  </span>
                  <span className="text-[11px] font-bold text-slate-700">
                    {selectedTicket.status === 'ready' ? 'Ready for Pickup' : 'Charging'}
                  </span>
                </div>
              )}

              {isEditingTicket && !selectedHandover?.isComplete ? (
                <form
                  onSubmit={handleSaveTicketEdit}
                  className="p-4 bg-blue-50/60 border border-blue-200 rounded-xl space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-extrabold uppercase tracking-wider text-blue-800">
                      Edit Charging Bill
                    </p>
                    <span className="text-[11px] text-slate-500">
                      {selectedTicket.customerName} · {selectedTicket.batteryName}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Charging Fee ({currency})
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        required
                        value={editAmount}
                        onChange={(e) => setEditAmount(e.target.value)}
                        className="w-full h-10 px-3 text-sm font-mono-num font-bold bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Payment Status
                      </label>
                      <select
                        value={editPaymentStatus}
                        onChange={(e) => setEditPaymentStatus(e.target.value as PaymentStatus)}
                        className="w-full h-10 px-3 text-sm font-semibold bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                      >
                        <option value="pending">Pay on Pickup</option>
                        <option value="paid">Paid</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Condition / Notes
                    </label>
                    <input
                      type="text"
                      value={editNotes}
                      onChange={(e) => setEditNotes(e.target.value)}
                      placeholder="Battery condition, terminal note, etc."
                      className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                    />
                  </div>
                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setIsEditingTicket(false)}
                      className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={savingEdit}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      {savingEdit ? 'Saving...' : 'Save Changes'}
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  {/* Customer & Battery Info Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 bg-slate-50 border border-slate-200 rounded-xl p-4">
                    <div>
                      <p className="text-[11px] font-semibold text-slate-500">Customer Name</p>
                      <p className="text-sm font-extrabold text-slate-900 mt-0.5">
                        {selectedTicket.customerName}
                      </p>
                    </div>

                    <div>
                      <p className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                        <Phone className="w-3 h-3" /> Mobile Number
                      </p>
                      <p className="text-sm font-mono-num font-bold text-slate-900 mt-0.5">
                        {selectedTicket.mobileNumber || 'Not provided'}
                      </p>
                    </div>

                    <div className="sm:col-span-2">
                      <p className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                        <Zap className="w-3 h-3" /> Batteries on this bill
                      </p>
                      <div className="mt-1 space-y-1">
                        {selectedBatteries.map((battery, index) => (
                          <div
                            key={battery.id}
                            className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 rounded-lg border border-slate-200 bg-white p-3"
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-slate-900">
                                {index + 1}. {battery.batteryName}{' '}
                                <span className="font-mono-num text-blue-700">({battery.voltage})</span>
                              </p>
                              {battery.serialNumber && (
                                <p className="font-mono-num text-xs text-slate-500">
                                  Serial: {battery.serialNumber}
                                </p>
                              )}
                              <p className="mt-0.5 text-xs font-bold text-slate-700">
                                {formatCurrency(battery.amount, currency)} ·{' '}
                                {battery.paymentStatus === 'paid' ? 'PAID' : 'PAYMENT PENDING'}
                              </p>
                            </div>
                            {battery.handoverStatus === 'received' ? (
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="shrink-0 rounded-md bg-emerald-100 px-2.5 py-1 text-[11px] font-extrabold text-emerald-800">
                                  RECEIVED
                                  {battery.deliveredDate
                                    ? ` · ${formatDateDisplay(battery.deliveredDate)}`
                                    : ''}
                                </span>
                                <button
                                  type="button"
                                  disabled={undoingHandoverBatteryId !== null}
                                  onClick={() =>
                                    void handleUndoReceivedBattery(
                                      selectedTicket.id,
                                      battery.id
                                    )
                                  }
                                  className="inline-flex min-h-[44px] sm:min-h-0 sm:h-9 items-center rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-bold text-amber-900 hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-60"
                                >
                                  {undoingHandoverBatteryId === battery.id
                                    ? 'Updating…'
                                    : 'Undo Received'}
                                </button>
                              </div>
                            ) : (
                              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                                <select
                                  aria-label={`Payment status for battery ${index + 1}`}
                                  value={batteryPaymentChoices[battery.id] ?? battery.paymentStatus}
                                  onChange={(event) =>
                                    setBatteryPaymentChoices((current) => ({
                                      ...current,
                                      [battery.id]: event.target.value as PaymentStatus,
                                    }))
                                  }
                                  className="flex-1 sm:flex-none min-h-[44px] sm:min-h-0 sm:h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold"
                                >
                                  <option value="paid">Fee Paid</option>
                                  <option value="pending">Fee Pending</option>
                                </select>
                                <button
                                  type="button"
                                  disabled={receivingBatteryId !== null || undoingHandoverBatteryId !== null}
                                  onClick={() =>
                                    void handleDeliverBattery(
                                      selectedTicket.id,
                                      battery.id,
                                      batteryPaymentChoices[battery.id] ?? battery.paymentStatus
                                    )
                                  }
                                  className="flex-1 sm:flex-none justify-center inline-flex min-h-[44px] sm:min-h-0 sm:h-9 items-center gap-1.5 rounded-lg bg-emerald-700 px-3 text-xs font-bold text-white hover:bg-emerald-800 cursor-pointer disabled:cursor-not-allowed disabled:opacity-60"
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  {receivingBatteryId === battery.id ? 'Syncing…' : 'Mark Received'}
                                </button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>

                    <div>
                      <p className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                        <Calendar className="w-3 h-3" /> Drop-off Date
                      </p>
                      <p className="text-sm font-mono-num font-bold text-slate-900 mt-0.5">
                        {formatDateDisplay(selectedTicket.dropDate)}
                      </p>
                    </div>

                    <div>
                      <p className="text-[11px] font-semibold text-slate-500">Charging Fee</p>
                      <p className="text-base font-extrabold font-mono-num text-slate-950 mt-0.5">
                        {formatCurrency(selectedTicket.amount, currency)}
                      </p>
                    </div>

                    <div>
                      <p className="text-[11px] font-semibold text-slate-500">Payment &amp; Shop Status</p>
                      <p className="text-xs font-bold mt-1">
                        <span
                          className={
                            getChargingTicketPaymentStatus(selectedTicket) === 'paid'
                              ? 'text-emerald-700'
                              : 'text-amber-700'
                          }
                        >
                          {getChargingTicketPaymentStatus(selectedTicket) === 'paid'
                            ? 'PAID'
                            : 'PAYMENT PENDING'}
                        </span>
                        <span className="text-slate-400"> · </span>
                        <span
                          className={
                            selectedHandover?.isComplete
                              ? 'text-emerald-800'
                              : selectedTicket.status === 'ready'
                              ? 'text-blue-700'
                              : 'text-amber-700'
                          }
                        >
                          {selectedHandover?.isComplete
                            ? 'RECEIVED (OUT OF SHOP)'
                            : selectedHandover && selectedHandover.receivedCount > 0
                            ? `PARTIALLY RECEIVED (${selectedHandover.receivedCount}/${selectedHandover.totalCount})`
                            : selectedTicket.status === 'ready'
                            ? 'READY IN SHOP'
                            : 'CHARGING IN SHOP'}
                        </span>
                      </p>
                    </div>
                  </div>

                  {selectedTicket.notes && (
                    <div className="px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                      <p className="text-[11px] font-semibold text-slate-500">Condition / Note</p>
                      <p className="text-xs font-medium text-slate-800 mt-0.5">{selectedTicket.notes}</p>
                    </div>
                  )}

                  {/* Primary Action: Mark Battery Received (Hand Over to Customer) */}
                  {!selectedHandover?.isComplete ? (
                    <div className="space-y-2.5 pt-1">
                      {selectedTicket.status === 'charging' && (
                        <button
                          type="button"
                          onClick={() => void markChargingReady(selectedTicket.id)}
                          className="w-full h-10 inline-flex items-center justify-center gap-2 px-4 text-xs font-bold text-blue-800 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors cursor-pointer"
                        >
                          <BatteryCharging className="w-4 h-4" />
                          Mark Charging Complete (Ready for Pickup)
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-center">
                      <p className="text-xs font-semibold text-emerald-900">
                        All batteries on this bill have been handed over. Each battery’s payment status is recorded separately.
                      </p>
                    </div>
                  )}
                </>
              )}

              {confirmDeleteTicket && (
                <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-red-900">
                    <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                    <span>Permanently delete bill {selectedTicket.receiptNo}?</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteTicket(false)}
                      className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg cursor-pointer"
                    >
                      Keep
                    </button>
                    <button
                      type="button"
                      disabled={deletingTicket}
                      onClick={() => void handleDeleteSelectedTicket()}
                      className="px-3 py-1.5 text-xs font-bold text-white bg-red-600 hover:bg-red-700 disabled:opacity-60 rounded-lg cursor-pointer"
                    >
                      {deletingTicket ? 'Deleting...' : 'Confirm Delete'}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setActiveReceipt({ kind: 'charging', data: selectedTicket }, false);
                    setSelectedTicketId(null);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-blue-700 bg-white border border-blue-200 hover:bg-blue-50 rounded-lg cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print Bill
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveReceipt({ kind: 'charging', data: selectedTicket }, false, 'whatsapp');
                    setSelectedTicketId(null);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg cursor-pointer"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  WhatsApp
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsEditingTicket(false);
                    setConfirmDeleteTicket((prev) => !prev);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-lg cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete
                </button>
              </div>

              <button
                type="button"
                onClick={() => setSelectedTicketId(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PC CAMERA QR SCANNER MODAL */}
      <ChargingScannerModal
        open={cameraScannerOpen}
        onClose={() => setCameraScannerOpen(false)}
        onDetected={handleQrScanValue}
        onSwitchToPhysical={() => {
          setCameraScannerOpen(false);
          setScannerMode('physical');
          setPhysicalScanOpen(true);
        }}
      />
    </div>
  );
});
