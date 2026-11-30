import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Barcode,
  Camera,
  CheckCircle2,
  Minus,
  Plus,
  Printer,
  Save,
  ScanLine,
  Trash2,
  X,
} from 'lucide-react';
import { useShop } from '../context/ShopContext';
import type {
  PaymentStatus,
  ShopBarcodeCategory,
  ShopBarcodeItem,
  TehzabProductType,
} from '../types/pos';
import { BARCODE_CATEGORY_META, playScanBeep } from '../utils/barcode128';
import { extractReceiptNoFromScan } from '../utils/qrBill';
import { formatCurrency, getTodayDateString, sanitizeBarcodeCode } from '../utils/validation';
import { ChargingScannerModal } from './ChargingScannerModal';

interface QuickBillLine {
  uid: string;
  barcodeCode: string;
  category: ShopBarcodeCategory;
  label: string;
  spec: string;
  quantity: number;
  unitPrice: number;
  litersNumeric: number;
  tehzabProductType: TehzabProductType;
  warranty: string;
  inventoryItemId: string;
  unitCost: number;
}

interface BarcodeQuickBillModalProps {
  onOpenBillScan?: (rawCode: string) => void;
}

export const BarcodeQuickBillModal = React.memo(function BarcodeQuickBillModal({
  onOpenBillScan,
}: BarcodeQuickBillModalProps) {
  const {
    shopProfile,
    barcodeItems,
    pendingScannedBarcodes,
    consumePendingBarcodeScans,
    findBarcodeByCode,
    createCombinedBill,
    notify,
  } = useShop();

  const currency = shopProfile?.currency || 'Rs.';

  const [open, setOpen] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [items, setItems] = useState<QuickBillLine[]>([]);
  const [customerName, setCustomerName] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [discount, setDiscount] = useState('');
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>('paid');
  const [addBarcodeInput, setAddBarcodeInput] = useState('');
  const [lastScannedNote, setLastScannedNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const customerNameRef = useRef<HTMLInputElement | null>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const cameraOpenRef = useRef(cameraOpen);
  cameraOpenRef.current = cameraOpen;

  const appendBarcodeItem = useCallback(
    (item: ShopBarcodeItem, sourceLabel?: string) => {
      playScanBeep('ok');
      const wasClosed = !openRef.current;
      setItems((prev) => {
        const existingIdx = prev.findIndex(
          (line) => line.barcodeCode === item.code && line.category === item.category
        );
        if (existingIdx >= 0) {
          return prev.map((line, idx) =>
            idx === existingIdx ? { ...line, quantity: Math.min(999, line.quantity + 1) } : line
          );
        }
        return [
          ...prev,
          {
            uid: `${item.id}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
            barcodeCode: item.code,
            category: item.category,
            label: item.label,
            spec: item.spec,
            quantity: 1,
            unitPrice: item.price,
            litersNumeric: item.litersNumeric || 1,
            tehzabProductType: item.tehzabProductType || 'tehzab',
            warranty: item.warranty || '',
            inventoryItemId: item.inventoryItemId || '',
            unitCost: item.unitCost || 0,
          },
        ];
      });
      setOpen(true);
      setLastScannedNote(
        sourceLabel
          ? `Added ${item.label} (${formatCurrency(item.price, currency)}) via ${sourceLabel}`
          : `Added ${item.label} (${formatCurrency(item.price, currency)})`
      );
      if (wasClosed) {
        requestAnimationFrame(() => {
          customerNameRef.current?.focus();
        });
      }
    },
    [currency]
  );

  // Auto-clear flash feedback after 2.6s
  useEffect(() => {
    if (!lastScannedNote) return;
    const timer = window.setTimeout(() => setLastScannedNote(null), 2600);
    return () => window.clearTimeout(timer);
  }, [lastScannedNote]);

  // Drain any shop barcodes scanned via Wireless Mobile Phone or Universal Scanner
  useEffect(() => {
    if (pendingScannedBarcodes.length === 0) return;
    const incoming = consumePendingBarcodeScans();
    for (const item of incoming) {
      appendBarcodeItem(item, 'Barcode Scanner');
    }
  }, [pendingScannedBarcodes, consumePendingBarcodeScans, appendBarcodeItem]);

  // Global Physical USB / Handheld Barcode Scanner Listener (Works on EVERY POS Page!)
  // Opens this modal ONLY when a shop barcode is scanned; appends live even while typing customer name.
  useEffect(() => {
    let buffer = '';
    let lastKeyTime = 0;
    let totalDelta = 0;
    let keySteps = 0;

    const resetBurst = () => {
      buffer = '';
      totalDelta = 0;
      keySteps = 0;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.key || typeof e.key !== 'string') return;

      if (e.key === 'Escape' && openRef.current && !cameraOpenRef.current) {
        e.preventDefault();
        setOpen(false);
        return;
      }

      if (cameraOpenRef.current) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const target = e.target as HTMLElement | null;
      const isEditable = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
      );

      const now = Date.now();
      const delta = lastKeyTime > 0 ? now - lastKeyTime : 0;
      if (delta > 85) {
        resetBurst();
      } else if (buffer.length > 0) {
        totalDelta += delta;
        keySteps += 1;
      }
      lastKeyTime = now;

      if (e.key === 'Enter') {
        const scanned = buffer.trim();
        const avgGap = keySteps > 0 ? totalDelta / keySteps : 999;
        resetBurst();
        if (scanned.length < 4) return;

        // When focused inside a text input, only treat as USB barcode scan if typed at scanner speed (<= 48ms/char)
        if (isEditable && avgGap > 48) return;

        // 1. Check Shop Barcode Catalog first
        const matchedItem = findBarcodeByCode(scanned);
        if (matchedItem) {
          e.preventDefault();
          e.stopPropagation();

          if (isEditable && target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
            const inputEl = target as HTMLInputElement;
            const id = inputEl.id;
            const stripSuffix = (val: string) => {
              if (val.toLowerCase().endsWith(scanned.toLowerCase())) {
                return val.slice(0, val.length - scanned.length);
              }
              return val;
            };
            if (id === 'quick-bill-customer') {
              setCustomerName((prev) => stripSuffix(prev));
            } else if (id === 'quick-bill-mobile') {
              setMobileNumber((prev) => stripSuffix(prev));
            } else if (id === 'quick-bill-discount') {
              setDiscount((prev) => stripSuffix(prev));
            }
          }

          appendBarcodeItem(matchedItem, 'USB Scanner');
          return;
        }

        // 2. If not editable and scanned a printed bill QR (POS- / AMB- / CHG- / RET- / TZB- / WRN-), route to Bill Scanner
        if (!isEditable && onOpenBillScan) {
          const billRef = extractReceiptNoFromScan(scanned);
          if (billRef) {
            e.preventDefault();
            e.stopPropagation();
            onOpenBillScan(scanned);
          }
        }
        return;
      }

      if (e.key.length === 1) {
        buffer += e.key;
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [findBarcodeByCode, appendBarcodeItem, onOpenBillScan]);

  const handleManualCodeAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = sanitizeBarcodeCode(addBarcodeInput);
    if (!cleaned) return;
    const found = findBarcodeByCode(cleaned);
    if (found) {
      appendBarcodeItem(found);
      setAddBarcodeInput('');
    } else {
      playScanBeep('err');
      notify('error', `No shop barcode found for "${cleaned}".`);
    }
  };

  const handleCameraDetect = useCallback(
    (rawValue: string) => {
      const cleaned = rawValue.trim();
      if (!cleaned) return;
      const found = findBarcodeByCode(cleaned);
      if (found) {
        setCameraOpen(false);
        appendBarcodeItem(found, '1D Barcode');
      } else {
        const billRef = extractReceiptNoFromScan(cleaned);
        if (billRef && onOpenBillScan) {
          setCameraOpen(false);
          setOpen(false);
          onOpenBillScan(cleaned);
          return;
        }
        playScanBeep('err');
        notify('error', `No shop barcode found for "${cleaned}".`);
      }
    },
    [findBarcodeByCode, appendBarcodeItem, onOpenBillScan, notify]
  );

  const updateLineQty = (uid: string, delta: number) => {
    setItems((prev) =>
      prev
        .map((line) => (line.uid === uid ? { ...line, quantity: line.quantity + delta } : line))
        .filter((line) => line.quantity > 0)
    );
  };

  const updateLinePrice = (uid: string, value: string) => {
    const parsed = Math.max(0, Number(value) || 0);
    setItems((prev) =>
      prev.map((line) => (line.uid === uid ? { ...line, unitPrice: parsed } : line))
    );
  };

  const removeLine = (uid: string) => {
    setItems((prev) => {
      const next = prev.filter((line) => line.uid !== uid);
      if (next.length === 0) {
        setOpen(false);
      }
      return next;
    });
  };

  const handleResetAndClose = () => {
    setItems([]);
    setCustomerName('');
    setMobileNumber('');
    setDiscount('');
    setPaymentStatus('paid');
    setAddBarcodeInput('');
    setLastScannedNote(null);
    setCameraOpen(false);
    setOpen(false);
  };

  const subtotal = useMemo(
    () => items.reduce((sum, it) => sum + it.unitPrice * it.quantity, 0),
    [items]
  );
  const totalQty = useMemo(() => items.reduce((sum, it) => sum + it.quantity, 0), [items]);
  const numericDiscount = Math.min(subtotal, Math.max(0, Number(discount) || 0));
  const netTotal = Math.max(0, subtotal - numericDiscount);

  const syncedPagesLabel = useMemo(() => {
    const set = new Set<string>();
    for (const it of items) {
      if (it.category === 'selling') set.add('Selling');
      else if (it.category === 'charging') set.add('Charging');
      else if (it.category === 'tehzab') set.add('Tehzab');
      else set.add('Terminal');
    }
    set.add('History');
    return Array.from(set).join(' · ');
  }, [items]);

  // Smart Shop Print Rule:
  // - Tehzab-only / Terminal-only / Tehzab + Terminal => Save to History WITHOUT printing!
  // - Charging OR Battery Sale (alone OR combined with Tehzab / Terminal) => Save & Print Combined Bill!
  const hasChargingInBill = useMemo(
    () => items.some((it) => it.category === 'charging'),
    [items]
  );
  const hasBatterySaleInBill = useMemo(
    () => items.some((it) => it.category === 'selling'),
    [items]
  );
  const requiresPrint = hasChargingInBill || hasBatterySaleInBill;

  const quickSuggestions = useMemo(() => {
    const q = addBarcodeInput.trim().toLowerCase();
    if (!q) return [];
    return barcodeItems
      .filter(
        (b) =>
          b.code.toLowerCase().includes(q) ||
          b.label.toLowerCase().includes(q) ||
          b.spec.toLowerCase().includes(q)
      )
      .slice(0, 6);
  }, [barcodeItems, addBarcodeInput]);

  const handleSaveBill = async (shouldDirectPrint: boolean) => {
    if (items.length === 0) {
      notify('error', 'Scan at least one barcode item first.');
      return;
    }

    // Enforce Customer Name for Charging & Battery Sale (warranty / battery receiving);
    // Allow fast Walk-in Customer for small Tehzab / Terminal-only bills!
    if (requiresPrint && !customerName.trim()) {
      notify('error', 'Please enter Customer Name before printing the bill.');
      customerNameRef.current?.focus();
      return;
    }

    const effectiveCustomer = customerName.trim() || 'Walk-in Customer';
    // Never auto-print Tehzab/Terminal-only small sales
    const finalPrint = requiresPrint && shouldDirectPrint;

    setSaving(true);
    try {
      await createCombinedBill({
        billDate: getTodayDateString(),
        customerName: effectiveCustomer,
        mobileNumber: mobileNumber.trim(),
        items: items.map((it) => ({
          barcodeCode: it.barcodeCode,
          category: it.category,
          label: it.label,
          spec: it.spec,
          quantity: it.quantity,
          unitPrice: it.unitPrice,
          litersNumeric: it.litersNumeric,
          tehzabProductType: it.tehzabProductType,
          warranty: it.warranty,
          inventoryItemId: it.inventoryItemId,
          unitCost: it.unitCost,
        })),
        discount: numericDiscount,
        paymentStatus,
        notes: '',
        openReceipt: finalPrint,
        autoPrint: finalPrint,
      });
      handleResetAndClose();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Could not save combined bill.');
    } finally {
      setSaving(false);
    }
  };

  if (!open && !cameraOpen) return null;

  const inputCls =
    'w-full h-12 px-4 text-base text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 transition-colors';

  return (
    <>
      {open && !cameraOpen && (
        <div
          className="no-print fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Barcode Billing"
        >
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-3xl shadow-2xl overflow-hidden my-auto max-h-[94vh] flex flex-col">
            {/* Spacious Modal Header */}
            <div className="px-6 sm:px-7 py-5 border-b border-slate-200 bg-white flex items-center justify-between gap-4 shrink-0">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-11 h-11 rounded-xl bg-blue-700 text-white flex items-center justify-center shrink-0">
                  <Barcode className="w-6 h-6" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-lg sm:text-xl font-bold text-slate-900 font-display leading-tight truncate">
                    Barcode Billing
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-500 mt-0.5 truncate">
                    {items.length} item{items.length === 1 ? '' : 's'} · {totalQty} qty · Syncs to{' '}
                    {syncedPagesLabel}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setCameraOpen(true)}
                  className="inline-flex items-center gap-2 h-10 px-4 text-xs sm:text-sm font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-xl whitespace-nowrap transition-colors cursor-pointer"
                >
                  <Camera className="w-4 h-4" />
                  <span>Scan Barcode</span>
                </button>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close barcode bill form"
                  className="w-10 h-10 flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Spacious Body */}
            <div className="overflow-y-auto flex-1 px-6 sm:px-7 py-6 space-y-6">
              {/* Live Scan Confirmation Strip */}
              {lastScannedNote && (
                <div className="px-4 py-3 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center gap-2.5 text-sm font-semibold text-emerald-900">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span className="truncate">{lastScannedNote}</span>
                </div>
              )}

              {/* 1. CUSTOMER DETAILS & PAYMENT (Spacious 2-Column Layout) */}
              <div className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div>
                    <label
                      htmlFor="quick-bill-customer"
                      className="block text-sm font-semibold text-slate-800 mb-2"
                    >
                      Customer Name{' '}
                      {requiresPrint ? (
                        <span className="text-red-600">*</span>
                      ) : (
                        <span className="text-xs font-normal text-slate-400">(optional)</span>
                      )}
                    </label>
                    <input
                      ref={customerNameRef}
                      id="quick-bill-customer"
                      type="text"
                      required={requiresPrint}
                      maxLength={100}
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && items.length > 0 && !saving) {
                          if (!requiresPrint || customerName.trim()) {
                            e.preventDefault();
                            void handleSaveBill(requiresPrint);
                          }
                        }
                      }}
                      placeholder={
                        requiresPrint ? 'Enter customer name' : 'Walk-in Customer (optional)'
                      }
                      className={inputCls}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="quick-bill-mobile"
                      className="block text-sm font-semibold text-slate-800 mb-2"
                    >
                      Mobile Number{' '}
                      <span className="text-xs font-normal text-slate-400">(optional)</span>
                    </label>
                    <input
                      id="quick-bill-mobile"
                      type="tel"
                      maxLength={30}
                      value={mobileNumber}
                      onChange={(e) => setMobileNumber(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && items.length > 0 && !saving) {
                          if (!requiresPrint || customerName.trim()) {
                            e.preventDefault();
                            void handleSaveBill(requiresPrint);
                          }
                        }
                      }}
                      placeholder="0300-1234567"
                      className={`${inputCls} font-mono-num`}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div>
                    <span className="block text-sm font-semibold text-slate-800 mb-2">
                      Payment Status
                    </span>
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => setPaymentStatus('paid')}
                        className={`h-12 text-sm font-semibold rounded-xl border transition-colors whitespace-nowrap cursor-pointer ${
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
                        className={`h-12 text-sm font-semibold rounded-xl border transition-colors whitespace-nowrap cursor-pointer ${
                          paymentStatus === 'pending'
                            ? 'bg-amber-600 text-white border-amber-600'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        Pay on Pickup
                      </button>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="quick-bill-discount"
                      className="block text-sm font-semibold text-slate-800 mb-2"
                    >
                      Discount ({currency})
                    </label>
                    <input
                      id="quick-bill-discount"
                      type="number"
                      min={0}
                      step="any"
                      value={discount}
                      onChange={(e) => setDiscount(e.target.value)}
                      placeholder="0"
                      className={`${inputCls} font-mono-num`}
                    />
                  </div>
                </div>
              </div>

              {/* 2. SCANNED ITEMS LIST (Clean, Spacious Rows) */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
                  <span className="text-sm font-bold text-slate-900">
                    Scanned Items ({items.length})
                  </span>
                  <span className="text-xs text-slate-500">
                    Scan more barcodes anytime to add to this bill
                  </span>
                </div>

                <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                  {items.map((line) => (
                    <div
                      key={line.uid}
                      className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 bg-white"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-base font-bold text-slate-900 leading-snug truncate">
                          {line.label}
                        </p>
                        <p className="text-xs text-slate-500 mt-1">
                          <span
                            className={`font-semibold ${BARCODE_CATEGORY_META[line.category].toneText}`}
                          >
                            {BARCODE_CATEGORY_META[line.category].shortLabel}
                          </span>
                          {line.spec ? ` · ${line.spec}` : ''} ·{' '}
                          <span className="font-mono-num text-slate-600">{line.barcodeCode}</span>
                        </p>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                        {/* Qty Stepper */}
                        <div className="inline-flex items-center border border-slate-300 rounded-xl overflow-hidden bg-slate-50">
                          <button
                            type="button"
                            onClick={() => updateLineQty(line.uid, -1)}
                            aria-label="Decrease quantity"
                            className="w-9 h-10 flex items-center justify-center text-slate-700 hover:bg-slate-200 cursor-pointer"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="w-9 text-center text-sm font-mono-num font-bold text-slate-900">
                            {line.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => updateLineQty(line.uid, 1)}
                            aria-label="Increase quantity"
                            className="w-9 h-10 flex items-center justify-center text-slate-700 hover:bg-slate-200 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {/* Editable Unit Price */}
                        <input
                          type="number"
                          min={0}
                          step="any"
                          aria-label={`Unit price for ${line.label}`}
                          value={line.unitPrice}
                          onChange={(e) => updateLinePrice(line.uid, e.target.value)}
                          className="w-28 h-10 px-3 text-right text-sm font-mono-num font-bold text-slate-900 bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-blue-600"
                        />

                        {/* Line Total */}
                        <span className="w-24 text-right text-sm font-mono-num font-extrabold text-slate-950 whitespace-nowrap">
                          {formatCurrency(line.unitPrice * line.quantity, currency)}
                        </span>

                        <button
                          type="button"
                          onClick={() => removeLine(line.uid)}
                          aria-label={`Remove ${line.label}`}
                          className="w-9 h-9 flex items-center justify-center text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* 3. QUICK ADD ANOTHER BARCODE */}
              <div className="space-y-2">
                <form onSubmit={handleManualCodeAdd} className="flex gap-2.5">
                  <div className="relative flex-1">
                    <ScanLine className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={addBarcodeInput}
                      onChange={(e) => setAddBarcodeInput(e.target.value)}
                      placeholder="Add another item by barcode or name (e.g. Tehzab, Terminal, Charging)..."
                      className="w-full h-11 pl-10 pr-4 text-sm font-mono-num bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:border-blue-600"
                    />
                  </div>
                  <button
                    type="submit"
                    className="px-4 h-11 text-sm font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-xl whitespace-nowrap cursor-pointer"
                  >
                    Add Item
                  </button>
                </form>

                {quickSuggestions.length > 0 && (
                  <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 bg-white shadow-sm overflow-hidden">
                    {quickSuggestions.map((b) => (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => {
                          appendBarcodeItem(b);
                          setAddBarcodeInput('');
                        }}
                        className="w-full px-4 py-2.5 text-left text-sm hover:bg-blue-50 flex items-center justify-between gap-3 cursor-pointer"
                      >
                        <span className="font-semibold text-slate-900 truncate">
                          {b.label}{' '}
                          <span className="text-xs text-slate-400 font-mono-num">({b.code})</span>
                        </span>
                        <span className="font-mono-num font-bold text-blue-700 shrink-0">
                          {formatCurrency(b.price, currency)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* 4. SMART WORKFLOW STATUS NOTE */}
              {requiresPrint ? (
                <div className="px-4 py-3 bg-blue-50/70 border border-blue-200 rounded-xl text-xs sm:text-sm text-blue-900 leading-relaxed">
                  <strong>Print Enabled:</strong>{' '}
                  {hasChargingInBill && hasBatterySaleInBill
                    ? 'Battery Sale & Charging included — saves & prints one combined receipt (scanning later opens Battery Receiving first).'
                    : hasChargingInBill
                    ? 'Charging included — saves & prints full receipt (with any Tehzab/Terminal items). Scanning later opens Battery Receiving first.'
                    : 'Battery Sale included — saves & prints full combined receipt (with any Tehzab/Terminal items).'}
                </div>
              ) : (
                <div className="px-4 py-3 bg-emerald-50/70 border border-emerald-200 rounded-xl text-xs sm:text-sm text-emerald-900 leading-relaxed">
                  <strong>Save Only (No Paper Print):</strong> Tehzab &amp; Terminal small sales
                  save directly to History without printing. You can print anytime from History — or
                  scan a Charging / Battery barcode to print together.
                </div>
              )}
            </div>

            {/* 5. SPACIOUS TOTAL & SMART ACTION FOOTER */}
            <div className="px-6 sm:px-7 py-5 border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 shrink-0">
              <div>
                <p className="text-xs font-semibold text-slate-500">Grand Total</p>
                <div className="flex items-baseline gap-2.5 mt-0.5">
                  <span className="text-2xl font-black font-mono-num text-slate-950">
                    {formatCurrency(netTotal, currency)}
                  </span>
                  {numericDiscount > 0 && (
                    <span className="text-xs font-mono-num font-semibold text-emerald-700">
                      (-{formatCurrency(numericDiscount, currency)})
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleResetAndClose}
                  className="h-11 px-4 text-sm font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-xl whitespace-nowrap cursor-pointer"
                >
                  Clear
                </button>

                {requiresPrint ? (
                  <>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSaveBill(false)}
                      className="inline-flex items-center gap-2 h-11 px-4 text-sm font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-xl whitespace-nowrap disabled:opacity-60 cursor-pointer"
                    >
                      <Save className="w-4 h-4" />
                      Save Only
                    </button>

                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSaveBill(true)}
                      className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 h-11 px-6 text-sm font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-xl transition-colors whitespace-nowrap disabled:opacity-60 cursor-pointer"
                    >
                      <Printer className="w-4 h-4" />
                      {saving ? 'Printing...' : 'Save & Print Bill'}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveBill(false)}
                    className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 h-11 px-6 text-sm font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl transition-colors whitespace-nowrap disabled:opacity-60 cursor-pointer"
                  >
                    <Save className="w-4 h-4" />
                    {saving ? 'Saving...' : 'Save Bill'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <ChargingScannerModal
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onDetected={handleCameraDetect}
        onSwitchToPhysical={() => setCameraOpen(false)}
        scanMode="barcode_only"
        title="Scan 1D Shop Barcode"
        subtitle="Hold 1D barcode sticker horizontally across the green guide line"
      />
    </>
  );
});
