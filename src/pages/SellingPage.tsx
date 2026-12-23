import React, { useCallback, useDeferredValue, useMemo, useRef, useState } from 'react';
import {
  Printer,
  Eye,
  Pencil,
  Trash2,
  X,
  Search,
  QrCode,
  RotateCcw,
  Stamp,
  MessageCircle,
} from 'lucide-react';
import { useShop } from '../context/ShopContext';
import type { BatterySale, InventoryItem } from '../types/pos';
import { formatCurrency, getTodayDateString } from '../utils/validation';
import { evaluateBatteryWarranty } from '../utils/warranty';
import { findMatchingInventoryItem } from '../utils/profit';
import { InventorySuggestInput } from '../components/InventorySuggestInput';
import { PaymentSplitInputs } from '../components/PaymentSplitInputs';

const CAPACITY_PRESETS = ['50', '65', '75', '100', '120', '150', '180', '200', '230', '250'];
const WARRANTY_PRESETS = ['No Warranty', '6 Months', '12 Months', '18 Months', '24 Months'];

export const SellingPage = React.memo(function SellingPage() {
  const {
    shopProfile,
    inventory,
    sales,
    createBatterySale,
    updateBatterySale,
    deleteBatterySale,
    khataEntries,
    createKhataEntry,
    updateKhataEntry,
    setActiveReceipt,
    notify,
  } = useShop();

  const currency = shopProfile?.currency || 'Rs.';

  // Edit mode state
  const [editingSale, setEditingSale] = useState<BatterySale | null>(null);

  // Clean POS Form State (Voltage removed from UI; stored internally as '12V')
  const [saleDate, setSaleDate] = useState(getTodayDateString());
  const [customerName, setCustomerName] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [selectedInventoryId, setSelectedInventoryId] = useState('');
  const [batteryName, setBatteryName] = useState('');
  const [capacityAh, setCapacityAh] = useState('150');
  const [quantity, setQuantity] = useState(1);
  const [warranty, setWarranty] = useState('12 Months');
  const [unitPrice, setUnitPrice] = useState('');
  const [unitCost, setUnitCost] = useState(0);
  const [discount, setDiscount] = useState('');
  const [paidScrap, setPaidScrap] = useState('');
  const [paidBank, setPaidBank] = useState('');
  const [paidCash, setPaidCash] = useState('');
  const [addToKhata, setAddToKhata] = useState(false);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const customerNameRef = useRef<HTMLInputElement | null>(null);

  // Today's Sales search & delete confirmation
  const [todayFilter, setTodayFilter] = useState('');
  const deferredTodayFilter = useDeferredValue(todayFilter);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const selectedInvItem = useMemo(
    () => inventory.find((i) => i.id === selectedInventoryId) || null,
    [inventory, selectedInventoryId]
  );

  const handlePickSuggestion = useCallback((item: InventoryItem) => {
    setSelectedInventoryId(item.id);
    setBatteryName(item.batteryName);
    setCapacityAh(item.capacityAh === '-' ? '-' : item.capacityAh);
    setUnitPrice(String(item.sellingPrice));
    setUnitCost(item.purchasePrice);
    if (item.warrantyDefault) {
      setWarranty(item.warrantyDefault);
    }
  }, []);

  const resetForm = useCallback((focusCustomer = false) => {
    setEditingSale(null);
    setSaleDate(getTodayDateString());
    setCustomerName('');
    setMobileNumber('');
    setSelectedInventoryId('');
    setBatteryName('');
    setCapacityAh('150');
    setQuantity(1);
    setWarranty('12 Months');
    setUnitPrice('');
    setUnitCost(0);
    setDiscount('');
    setPaidScrap('');
    setPaidBank('');
    setPaidCash('');
    setAddToKhata(false);
    setNotes('');
    if (focusCustomer) {
      requestAnimationFrame(() => customerNameRef.current?.focus());
    }
  }, []);

  const handleStartEdit = useCallback(
    (sale: BatterySale) => {
      if (sale.warrantyStatus === 'claimed' || sale.warrantyStatus === 'voided') {
        notify('error', 'This bill is marked WARRANTY OUT and cannot be edited.');
        return;
      }
      setEditingSale(sale);
      setSaleDate(sale.saleDate);
      setCustomerName(sale.customerName);
      setMobileNumber(sale.mobileNumber);
      setSelectedInventoryId(sale.inventoryItemId || '');
      setBatteryName(sale.batteryName);
      setCapacityAh(sale.capacityAh);
      setQuantity(sale.quantity);
      setWarranty(sale.warranty || 'No Warranty');
      setUnitPrice(String(sale.unitPrice));
      setUnitCost(sale.unitCost || 0);
      setDiscount(sale.discount > 0 ? String(sale.discount) : '');
      setPaidScrap(sale.paidScrap && sale.paidScrap > 0 ? String(sale.paidScrap) : '');
      setPaidBank(sale.paidBank && sale.paidBank > 0 ? String(sale.paidBank) : '');
      setPaidCash(sale.paidCash && sale.paidCash > 0 ? String(sale.paidCash) : '');
      setNotes(sale.notes || '');
    },
    [notify]
  );

  const numericUnitPrice = Math.max(0, Number(unitPrice) || 0);
  const numericDiscount = Math.max(0, Number(discount) || 0);
  const subtotal = numericUnitPrice * Math.max(1, quantity);
  const finalAmount = Math.max(0, subtotal - numericDiscount);
  const estimatedProfit =
    unitCost > 0 ? finalAmount - unitCost * Math.max(1, quantity) : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerName.trim()) {
      notify('error', 'Please enter customer name.');
      return;
    }
    if (!batteryName.trim()) {
      notify('error', 'Please enter or select a battery name.');
      return;
    }
    if (numericUnitPrice <= 0) {
      notify('error', 'Please enter the battery rate / selling amount.');
      return;
    }

    const parsedScrap = paidScrap.trim() ? Math.max(0, Number(paidScrap) || 0) : undefined;
    const parsedBank = paidBank.trim() ? Math.max(0, Number(paidBank) || 0) : undefined;
    const parsedCash = paidCash.trim() ? Math.max(0, Number(paidCash) || 0) : undefined;

    setSubmitting(true);
    try {
      if (editingSale) {
        await updateBatterySale(editingSale.id, {
          saleDate,
          customerName: customerName.trim(),
          mobileNumber: mobileNumber.trim(),
          batteryName: batteryName.trim(),
          capacityAh: capacityAh.trim() || '150',
          quantity: Math.max(1, quantity),
          warranty: warranty.trim() || 'No Warranty',
          unitPrice: numericUnitPrice,
          unitCost,
          discount: numericDiscount,
          totalAmount: finalAmount,
          paidCash: parsedCash ?? 0,
          paidBank: parsedBank ?? 0,
          paidScrap: parsedScrap ?? 0,
          notes: notes.trim(),
        });
        const totalPaidNow = (parsedCash || 0) + (parsedBank || 0) + (parsedScrap || 0);
        const remainingDue = Math.max(0, finalAmount - totalPaidNow);
        const existingKhata = khataEntries.find(
          (k) =>
            k.linkedDocId === editingSale.id ||
            (k.linkedReceiptNo === editingSale.receiptNo && k.sourceType === 'battery')
        );
        if (existingKhata) {
          await updateKhataEntry(existingKhata.id, {
            billDate: saleDate,
            customerName: customerName.trim(),
            mobileNumber: mobileNumber.trim(),
            itemSummary: `${batteryName.trim()} (${capacityAh.trim() || '150'}Ah × ${Math.max(1, quantity)})`,
            totalAmount: finalAmount,
            paidAmount: totalPaidNow,
            notes: notes.trim(),
          });
        } else if (remainingDue > 0 && (addToKhata || totalPaidNow > 0)) {
          await createKhataEntry({
            billDate: saleDate,
            customerName: customerName.trim(),
            mobileNumber: mobileNumber.trim(),
            sourceType: 'battery',
            linkedDocId: editingSale.id,
            linkedReceiptNo: editingSale.receiptNo,
            itemSummary: `${batteryName.trim()} (${capacityAh.trim() || '150'}Ah × ${Math.max(1, quantity)})`,
            totalAmount: finalAmount,
            paidAmount: totalPaidNow,
            initialMethod:
              (parsedCash || 0) >= (parsedBank || 0) && (parsedCash || 0) >= (parsedScrap || 0)
                ? 'cash'
                : (parsedBank || 0) >= (parsedScrap || 0)
                  ? 'bank'
                  : 'scrap',
            notes: notes.trim(),
          });
          notify(
            'info',
            `Remaining ${formatCurrency(remainingDue, currency)} saved to ${customerName.trim()}'s Khata.`
          );
        }
        resetForm();
      } else {
        const createdSale = await createBatterySale({
          saleDate,
          customerName: customerName.trim(),
          mobileNumber: mobileNumber.trim(),
          inventoryItemId: selectedInventoryId,
          batteryName: batteryName.trim(),
          capacityAh: capacityAh.trim() || '150',
          voltage: selectedInvItem?.voltage || '12V',
          quantity: Math.max(1, quantity),
          warranty: warranty.trim() || 'No Warranty',
          unitPrice: numericUnitPrice,
          unitCost,
          discount: numericDiscount,
          totalAmount: finalAmount,
          paidCash: parsedCash,
          paidBank: parsedBank,
          paidScrap: parsedScrap,
          notes: notes.trim(),
        });

        const totalPaidNow = (parsedCash || 0) + (parsedBank || 0) + (parsedScrap || 0);
        const remainingDue = Math.max(0, finalAmount - totalPaidNow);
        const shouldSendToKhata =
          remainingDue > 0 && (addToKhata || totalPaidNow > 0);
        if (shouldSendToKhata) {
          await createKhataEntry({
            billDate: saleDate,
            customerName: customerName.trim(),
            mobileNumber: mobileNumber.trim(),
            sourceType: 'battery',
            linkedDocId: createdSale.id,
            linkedReceiptNo: createdSale.receiptNo,
            itemSummary: `${batteryName.trim()} (${capacityAh.trim() || '150'}Ah × ${Math.max(1, quantity)})`,
            totalAmount: finalAmount,
            paidAmount: totalPaidNow,
            initialMethod:
              (parsedCash || 0) >= (parsedBank || 0) && (parsedCash || 0) >= (parsedScrap || 0)
                ? 'cash'
                : (parsedBank || 0) >= (parsedScrap || 0)
                  ? 'bank'
                  : 'scrap',
            notes: notes.trim(),
          });
          notify(
            'info',
            `Remaining ${formatCurrency(remainingDue, currency)} saved to ${customerName.trim()}'s Khata.`
          );
        }
        resetForm();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const todayDate = getTodayDateString();
  const todayAllSales = useMemo(
    () => sales.filter((s) => s.saleDate === todayDate),
    [sales, todayDate]
  );

  const todaySales = useMemo(() => {
    const q = deferredTodayFilter.trim().toLowerCase();
    if (!q) return todayAllSales;
    return todayAllSales.filter(
      (s) =>
        s.receiptNo.toLowerCase().includes(q) ||
        s.customerName.toLowerCase().includes(q) ||
        s.mobileNumber.toLowerCase().includes(q) ||
        s.batteryName.toLowerCase().includes(q)
    );
  }, [todayAllSales, deferredTodayFilter]);

  const todayAllCount = todayAllSales.length;

  const { todayTotalRevenue, todayUnitsSold } = useMemo(() => {
    let revenue = 0;
    let units = 0;
    for (const s of todayAllSales) {
      revenue += s.totalAmount;
      units += s.quantity;
    }
    return { todayTotalRevenue: revenue, todayUnitsSold: units };
  }, [todayAllSales]);

  const inputBase =
    'w-full h-11 sm:h-10 px-3.5 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 transition-colors';

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
          {/* LEFT PANEL: Zero-Scroll Clean White POS Billing Form */}
          <form
            onSubmit={handleSubmit}
            className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-4 sm:p-6 flex flex-col justify-between gap-5"
          >
        <div className="space-y-4">
          {/* Header Row */}
          <div className="flex items-center justify-between gap-3 pb-3.5 border-b border-slate-200">
            <div>
              <h2 className="text-base sm:text-lg font-extrabold text-slate-900 font-display">
                {editingSale ? `Edit Bill · ${editingSale.receiptNo}` : 'Battery Sale POS'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {editingSale
                  ? 'Modify customer or battery details and save changes'
                  : 'Enter customer & battery details — receipt number and QR code generate automatically'}
              </p>
            </div>

            {editingSale ? (
              <button
                type="button"
                onClick={() => resetForm(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                Cancel Edit
              </button>
            ) : (
              <div className="hidden sm:flex items-center gap-1.5 text-xs text-slate-500 font-mono-num shrink-0">
                <QrCode className="w-3.5 h-3.5 text-blue-700" />
                <span>Auto Receipt + QR</span>
              </div>
            )}
          </div>

          {/* Row 1: Customer Name, Mobile Number, Date */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
            <div className="sm:col-span-5">
              <label
                htmlFor="pos-customer-name"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Customer Name <span className="text-red-600">*</span>
              </label>
              <input
                ref={customerNameRef}
                id="pos-customer-name"
                type="text"
                required
                autoFocus
                maxLength={100}
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Enter customer full name"
                className={inputBase}
              />
            </div>

            <div className="sm:col-span-4">
              <label
                htmlFor="pos-mobile"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Mobile Number
              </label>
              <input
                id="pos-mobile"
                type="tel"
                maxLength={30}
                value={mobileNumber}
                onChange={(e) => setMobileNumber(e.target.value)}
                placeholder="0300-1234567"
                className={`${inputBase} font-mono-num`}
              />
            </div>

            <div className="sm:col-span-3">
              <label
                htmlFor="pos-date"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Bill Date
              </label>
              <input
                id="pos-date"
                type="date"
                required
                value={saleDate}
                onChange={(e) => setSaleDate(e.target.value)}
                className={`${inputBase} font-mono-num`}
              />
            </div>
          </div>

          {/* Row 2: Battery Name (with Live Inventory Auto-Suggest) + Quantity */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
            <div className="sm:col-span-9">
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="pos-battery-name"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Battery Name / Model <span className="text-red-600">*</span>
                </label>
                {selectedInvItem && !editingSale && (
                  <span className="text-[11px] font-medium text-emerald-700">
                    In stock: {selectedInvItem.quantity} units
                  </span>
                )}
              </div>

              <InventorySuggestInput
                id="pos-battery-name"
                required
                value={batteryName}
                onChange={(val) => {
                  setBatteryName(val);
                  const matched = findMatchingInventoryItem(inventory, {
                    batteryName: val,
                    capacityAh,
                  });
                  if (matched) {
                    setSelectedInventoryId(matched.id);
                    setUnitCost(matched.purchasePrice);
                  } else {
                    setSelectedInventoryId('');
                    setUnitCost(0);
                  }
                }}
                inventory={inventory}
                currency={currency}
                selectedId={selectedInventoryId}
                onSelectItem={handlePickSuggestion}
                placeholder="Type battery or item name..."
                className={inputBase}
              />
            </div>

            <div className="sm:col-span-3">
              <label
                htmlFor="pos-qty"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Quantity <span className="text-red-600">*</span>
              </label>
              <input
                id="pos-qty"
                type="number"
                min={1}
                max={10000}
                required
                value={quantity}
                onChange={(e) => setQuantity(Math.max(1, Number(e.target.value) || 1))}
                placeholder="1"
                className={`${inputBase} font-mono-num`}
              />
            </div>
          </div>

          {/* Row 3: Battery Size / Capacity (Ah) & Warranty Side by Side for Compact Zero-Scroll Fit */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 pt-1">
            <div className="md:col-span-7">
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="pos-capacity"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Battery Size (Ah / Type) <span className="text-red-600">*</span>
                </label>
                <span className="text-[11px] text-slate-400">Select or type</span>
              </div>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {CAPACITY_PRESETS.map((cap) => (
                  <button
                    key={cap}
                    type="button"
                    onClick={() => setCapacityAh(cap)}
                    className={`px-2.5 py-1 text-xs font-mono-num font-semibold rounded-md border transition-colors cursor-pointer ${
                      capacityAh === cap
                        ? 'bg-blue-700 text-white border-blue-700'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-400 hover:bg-white'
                    }`}
                  >
                    {cap}
                  </button>
                ))}
              </div>
              <input
                id="pos-capacity"
                type="text"
                required
                maxLength={30}
                value={capacityAh}
                onChange={(e) => setCapacityAh(e.target.value)}
                placeholder="e.g. 100, 150, 200 Ah"
                className={`${inputBase} font-mono-num`}
              />
            </div>

            <div className="md:col-span-5">
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="pos-warranty"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Warranty Period
                </label>
                <span className="text-[11px] text-slate-400">Quick pick</span>
              </div>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {WARRANTY_PRESETS.map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setWarranty(w)}
                    className={`px-2 py-1 text-[11px] font-semibold rounded-md border transition-colors cursor-pointer ${
                      warranty === w
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-400 hover:bg-white'
                    }`}
                  >
                    {w === 'No Warranty' ? 'None' : w.replace(' Months', 'M')}
                  </button>
                ))}
              </div>
              <input
                id="pos-warranty"
                type="text"
                maxLength={60}
                value={warranty}
                onChange={(e) => setWarranty(e.target.value)}
                placeholder="e.g. 12 Months Card"
                className={inputBase}
              />
            </div>
          </div>

          {/* Row 4: Selling Rate, Discount / Old Battery Deduction, Notes */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 pt-1">
            <div className="sm:col-span-4">
              <label
                htmlFor="pos-rate"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Battery Price ({currency}) <span className="text-red-600">*</span>
              </label>
              <input
                id="pos-rate"
                type="number"
                min={0}
                step="any"
                required
                value={unitPrice}
                onChange={(e) => setUnitPrice(e.target.value)}
                placeholder="e.g. 28500"
                className={`${inputBase} font-mono-num font-semibold`}
              />
            </div>

            <div className="sm:col-span-4">
              <label
                htmlFor="pos-discount"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Discount ({currency})
              </label>
              <input
                id="pos-discount"
                type="number"
                min={0}
                step="any"
                value={discount}
                onChange={(e) => setDiscount(e.target.value)}
                placeholder="0 (optional)"
                className={`${inputBase} font-mono-num`}
              />
            </div>

            <div className="sm:col-span-4">
              <label
                htmlFor="pos-notes"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Warranty Card # / Note
              </label>
              <input
                id="pos-notes"
                type="text"
                maxLength={300}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional note or card #"
                className={inputBase}
              />
            </div>
          </div>

          {/* Row 5: Manual Payment Split (Scrap / Bank / Cash) */}
          <PaymentSplitInputs
            totalAmount={finalAmount}
            currency={currency}
            paidScrap={paidScrap}
            paidBank={paidBank}
            paidCash={paidCash}
            onChangeScrap={(val) => {
              setPaidScrap(val);
              const total = (Number(val) || 0) + (Number(paidBank) || 0) + (Number(paidCash) || 0);
              if (total > 0 && total < finalAmount) setAddToKhata(true);
            }}
            onChangeBank={(val) => {
              setPaidBank(val);
              const total = (Number(paidScrap) || 0) + (Number(val) || 0) + (Number(paidCash) || 0);
              if (total > 0 && total < finalAmount) setAddToKhata(true);
            }}
            onChangeCash={(val) => {
              setPaidCash(val);
              const total = (Number(paidScrap) || 0) + (Number(paidBank) || 0) + (Number(val) || 0);
              if (total > 0 && total < finalAmount) setAddToKhata(true);
            }}
            khataEnabled={
              !editingSale &&
              (addToKhata ||
                ((Number(paidCash) || 0) + (Number(paidBank) || 0) + (Number(paidScrap) || 0) > 0 &&
                  (Number(paidCash) || 0) + (Number(paidBank) || 0) + (Number(paidScrap) || 0) < finalAmount))
            }
            onFullKhata={
              !editingSale
                ? () => {
                    setPaidScrap('');
                    setPaidBank('');
                    setPaidCash('');
                    setAddToKhata(true);
                  }
                : undefined
            }
          />
          {!editingSale && finalAmount > 0 && (
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={addToKhata}
                onChange={(e) => setAddToKhata(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-rose-700 focus:ring-rose-600"
              />
              <span>
                Send unpaid / remaining balance to <strong className="text-slate-900">Khata Ledger (Udhar)</strong>
              </span>
            </label>
          )}
        </div>

        {/* Bottom Checkout Action Bar */}
        <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-slate-500">Total Bill Amount</p>
            <div className="flex items-baseline gap-3">
              <span className="text-2xl font-extrabold font-mono-num text-slate-900">
                {formatCurrency(finalAmount, currency)}
              </span>
              {estimatedProfit !== null && (
                <span className="text-xs font-mono-num font-semibold text-emerald-700">
                  Profit: {formatCurrency(estimatedProfit, currency)}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {!editingSale && (
              <button
                type="button"
                onClick={() => resetForm(true)}
                title="Clear Form"
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Clear
              </button>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              {submitting
                ? 'Saving...'
                : editingSale
                ? 'Save Bill Changes'
                : 'Save Bill & Print Receipt'}
            </button>
          </div>
        </div>
      </form>

      {/* RIGHT PANEL: Today's Battery Sales with View, Print, Edit, Delete Actions */}
      <div className="xl:col-span-5 bg-white border border-slate-200 rounded-xl flex flex-col overflow-hidden xl:max-h-[calc(100vh-5.75rem)]">
        {/* Top Summary Header */}
        <div className="p-4 sm:p-5 border-b border-slate-200 space-y-3 shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-extrabold text-slate-900 font-display">
                Today&apos;s Battery Sales
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {todayAllCount} bills · {todayUnitsSold} units sold today
              </p>
            </div>
            <div className="text-right">
              <p className="text-[11px] font-medium text-slate-500">Today&apos;s Cash</p>
              <p className="text-lg font-extrabold font-mono-num text-emerald-700">
                {formatCurrency(todayTotalRevenue, currency)}
              </p>
            </div>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={todayFilter}
              onChange={(e) => setTodayFilter(e.target.value)}
              placeholder="Filter today's bills by receipt #, customer, or battery..."
              className="w-full h-10 sm:h-9 pl-9 pr-3 text-base sm:text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:border-blue-600"
            />
          </div>
        </div>

        {/* Scrollable Bills List */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {todaySales.length === 0 ? (
            <div className="p-10 text-center">
              <p className="text-sm font-bold text-slate-800">
                {todayAllCount === 0
                  ? 'No battery sales yet today'
                  : 'No matching bills found'}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                {todayAllCount === 0
                  ? 'Completed bills will appear here instantly with View, Print, Edit, and Delete controls.'
                  : 'Try another search term.'}
              </p>
            </div>
          ) : (
            todaySales.map((sale) => {
              const isEditingThis = editingSale?.id === sale.id;
              const warrantyEval = evaluateBatteryWarranty(sale);
              const isWarrantyOut = warrantyEval.state === 'warranty_out';
              const isExpired = warrantyEval.state === 'expired';
              return (
                <div
                  key={sale.id}
                  className={`p-4 transition-colors ${
                    isEditingThis
                      ? 'bg-blue-50/70'
                      : isWarrantyOut
                      ? 'bg-red-50/35 hover:bg-red-50/55'
                      : 'hover:bg-slate-50/80'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center flex-wrap gap-1.5 text-xs">
                        <span className="font-mono-num font-bold text-blue-700">
                          {sale.receiptNo}
                        </span>
                        <span className="text-slate-300">·</span>
                        <span className="font-semibold text-slate-900 truncate">
                          {sale.customerName}
                        </span>
                        {isWarrantyOut && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 border border-red-700 bg-red-50 text-red-700 text-[9px] font-black uppercase tracking-wider rounded -rotate-1">
                            <Stamp className="w-2.5 h-2.5" />
                            WARRANTY OUT
                          </span>
                        )}
                        {isExpired && (
                          <span className="inline-flex items-center px-1.5 py-0.5 border border-amber-300 bg-amber-50 text-amber-800 text-[9px] font-extrabold uppercase tracking-wider rounded">
                            EXPIRED
                          </span>
                        )}
                      </div>

                      <p className="text-xs text-slate-700 mt-1 font-medium truncate">
                        {sale.batteryName} ·{' '}
                        <span className="font-mono-num">{sale.capacityAh} Ah</span> ×{' '}
                        <span className="font-mono-num">{sale.quantity}</span>
                      </p>

                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {sale.mobileNumber ? `${sale.mobileNumber} · ` : ''}
                        Warranty: {sale.warranty || 'None'}
                      </p>
                    </div>

                    <div className="text-right shrink-0">
                      <p className="text-sm font-extrabold font-mono-num text-slate-900">
                        {formatCurrency(sale.totalAmount, currency)}
                      </p>
                      {sale.discount > 0 && (
                        <p className="text-[10px] font-mono-num text-slate-500">
                          Disc -{formatCurrency(sale.discount, currency)}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Clear Icon Action Bar: See / Print / Edit / Delete */}
                  <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
                    {confirmDeleteId === sale.id ? (
                      <div className="w-full flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-red-700">
                          Delete {sale.receiptNo}?
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={async () => {
                              if (editingSale?.id === sale.id) resetForm();
                              await deleteBatterySale(sale.id);
                              setConfirmDeleteId(null);
                            }}
                            className="px-2.5 py-1 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded-md cursor-pointer"
                          >
                            Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2.5 py-1 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <span className="text-[11px] text-slate-400 font-mono-num">
                          {isWarrantyOut ? 'Warranty Claimed' : 'QR Enabled'}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setActiveReceipt({ kind: 'battery', data: sale }, false)}
                            title="View Receipt"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:text-slate-950 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>See</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setActiveReceipt({ kind: 'battery', data: sale }, true)}
                            title="Print Receipt"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md transition-colors cursor-pointer"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>Print</span>
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              setActiveReceipt({ kind: 'battery', data: sale }, false, 'whatsapp')
                            }
                            title="Send Bill via WhatsApp"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-md transition-colors cursor-pointer"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            <span>WhatsApp</span>
                          </button>

                          {!isWarrantyOut && (
                            <button
                              type="button"
                              onClick={() => handleStartEdit(sale)}
                              title="Edit Bill"
                              aria-label="Edit Bill"
                              className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded-md transition-colors cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(sale.id)}
                            title="Delete Bill"
                            aria-label="Delete Bill"
                            className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
});
