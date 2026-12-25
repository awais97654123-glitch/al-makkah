import React, { useMemo, useRef, useState } from 'react';
import {
  FlaskConical,
  Plus,
  Search,
  Pencil,
  Trash2,
  Check,
  X,
  CheckCircle2,
  Calendar,
  Eye,
  MessageCircle,
} from 'lucide-react';
import { useShop } from '../context/ShopContext';
import type { TehzabSale } from '../types/pos';
import {
  formatCurrency,
  formatDateDisplay,
  getTodayDateString,
} from '../utils/validation';
import { InventorySuggestInput } from '../components/InventorySuggestInput';

type PeriodFilter = 'today' | 'month' | 'all';

const PAGE_STEP = 50;

const LITER_OPTIONS = [
  { label: '0.5L', liters: 0.5 },
  { label: '1L', liters: 1 },
  { label: '1.5L', liters: 1.5 },
  { label: '2L', liters: 2 },
  { label: '3L', liters: 3 },
  { label: '5L', liters: 5 },
  { label: '10L', liters: 10 },
  { label: '20L', liters: 20 },
];

function extractLitersFromSpec(spec: string): number | null {
  const match = spec.trim().match(/^(\d+(?:\.\d+)?)\s*(?:l|ltr|liter|liters)\b/i);
  if (!match) return null;
  const val = Number(match[1]);
  return Number.isFinite(val) && val > 0 ? val : null;
}

export const TehzabPage = React.memo(function TehzabPage() {
  const {
    shopProfile,
    inventory,
    tehzabSales,
    createTehzabSale,
    updateTehzabSale,
    deleteTehzabSale,
    createKhataEntry,
    setActiveReceipt,
    notify,
  } = useShop();

  const currency = shopProfile?.currency || 'Rs.';
  const ratePerLiter = shopProfile?.defaultTehzabRatePerLiter ?? 120;
  const today = getTodayDateString();
  const currentMonth = today.slice(0, 7);

  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const priceInputRef = useRef<HTMLInputElement | null>(null);

  // Fast entry supports carton and loose-piece counts for common pack sizes.
  const [litersNumeric, setLitersNumeric] = useState('1.5');
  const [litersLabel, setLitersLabel] = useState('1.5L');
  const [itemName, setItemName] = useState('');
  const [cartons, setCartons] = useState('0');
  const [loosePieces, setLoosePieces] = useState('1');
  const [price, setPrice] = useState('');
  const [customerMobile, setCustomerMobile] = useState('');
  const [paidNow, setPaidNow] = useState('');
  const [addToKhata, setAddToKhata] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  // Ledger Filtering & Pagination
  const [periodFilter, setPeriodFilter] = useState<PeriodFilter>('today');
  const [searchQuery, setSearchQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(PAGE_STEP);

  // Inline Edit & Two-Step Delete State
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editLiters, setEditLiters] = useState('');
  const [editQuantity, setEditQuantity] = useState('1');
  const [editPrice, setEditPrice] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const piecesPerCarton =
    Number(litersNumeric) === 1.5 ? 12 : Number(litersNumeric) === 3 ? 6 : 0;
  const quantity = Math.max(0, Math.round(Number(cartons) || 0)) * piecesPerCarton +
    Math.max(0, Math.round(Number(loosePieces) || 0));

  const handleSelectLiter = (label: string, liters: number) => {
    setLitersLabel(label);
    setLitersNumeric(String(liters));
    setCartons('0');
    setLoosePieces('1');
    setPrice(String(Math.round(liters * ratePerLiter)));
    if (formError) setFormError('');
  };

  const handleCustomLiterChange = (val: string) => {
    setLitersNumeric(val);
    setCartons('0');
    setLoosePieces('1');
    const num = Number(val);
    if (Number.isFinite(num) && num > 0) {
      setLitersLabel(`${val}L`);
      setPrice(String(Math.round(num * ratePerLiter)));
    }
    if (formError) setFormError('');
  };

  // Summary KPIs
  const summary = useMemo(() => {
    let todayAmount = 0;
    let todayLiters = 0;
    let todayCount = 0;
    let monthAmount = 0;
    let monthLiters = 0;
    let monthCount = 0;
    let allAmount = 0;
    let allLiters = 0;

    for (const sale of tehzabSales) {
      const liters = sale.litersNumeric * Math.max(1, sale.quantity || 1);
      allAmount += sale.totalAmount;
      allLiters += liters;

      if (sale.saleDate === today) {
        todayAmount += sale.totalAmount;
        todayLiters += liters;
        todayCount += 1;
      }
      if (sale.saleDate.startsWith(currentMonth)) {
        monthAmount += sale.totalAmount;
        monthLiters += liters;
        monthCount += 1;
      }
    }

    return {
      todayAmount,
      todayLiters,
      todayCount,
      monthAmount,
      monthLiters,
      monthCount,
      allAmount,
      allLiters,
      allCount: tehzabSales.length,
    };
  }, [tehzabSales, today, currentMonth]);

  // Filtered Ledger Rows
  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tehzabSales.filter((sale) => {
      if (periodFilter === 'today' && sale.saleDate !== today) return false;
      if (periodFilter === 'month' && !sale.saleDate.startsWith(currentMonth)) return false;
      if (!q) return true;
      return (
        sale.customerName.toLowerCase().includes(q) ||
        `${sale.litersLabel} × ${sale.quantity || 1} pcs`.toLowerCase().includes(q) ||
        sale.saleDate.toLowerCase().includes(q) ||
        String(sale.totalAmount).includes(q)
      );
    });
  }, [tehzabSales, periodFilter, searchQuery, today, currentMonth]);

  const filteredTotals = useMemo(
    () =>
      filteredRows.reduce(
        (acc, sale) => {
          acc.amount += sale.totalAmount;
          acc.liters += sale.litersNumeric * Math.max(1, sale.quantity || 1);
          return acc;
        },
        { amount: 0, liters: 0 }
      ),
    [filteredRows]
  );

  const visibleRows = useMemo(
    () => filteredRows.slice(0, visibleCount),
    [filteredRows, visibleCount]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const numLiters = Number(litersNumeric);
    const cleanName = itemName.trim();
    const parsedPrice = Number(price);
    const cartonCount = Number(cartons);
    const pieceCount = Number(loosePieces);
    const totalQuantity = cartonCount * piecesPerCarton + pieceCount;

    if (!Number.isFinite(numLiters) || numLiters <= 0) {
      setFormError('Select or enter a valid liter quantity.');
      return;
    }
    if (!cleanName) {
      setFormError('Enter tehzab or item name.');
      nameInputRef.current?.focus();
      return;
    }
    if (
      !Number.isInteger(cartonCount) ||
      cartonCount < 0 ||
      !Number.isInteger(pieceCount) ||
      pieceCount < 0 ||
      totalQuantity < 1 ||
      totalQuantity > 10000
    ) {
      setFormError('Enter between 1 and 10,000 pieces using whole cartons or loose pieces.');
      return;
    }
    if (parsedPrice * totalQuantity > 100000000) {
      setFormError('The bill total cannot exceed 100,000,000.');
      return;
    }
    if (
      !price.trim() ||
      !Number.isFinite(parsedPrice) ||
      parsedPrice <= 0 ||
      parsedPrice > 1000000
    ) {
      setFormError('Enter a unit price greater than 0 and at most 1,000,000.');
      priceInputRef.current?.focus();
      return;
    }

    const billTotal = parsedPrice * totalQuantity;
    const paidNum = paidNow.trim() ? Math.max(0, Number(paidNow) || 0) : addToKhata ? 0 : billTotal;
    if (paidNum > billTotal) {
      setFormError('Paid amount cannot exceed total bill amount.');
      return;
    }

    setFormError('');
    setSubmitting(true);
    try {
      const savedSale = await createTehzabSale({
        saleDate: getTodayDateString(),
        customerName: cleanName,
        mobileNumber: customerMobile.trim(),
        productType: 'tehzab',
        litersLabel: litersLabel.trim() || `${numLiters}L`,
        litersNumeric: numLiters,
        quantity: totalQuantity,
        unitPrice: parsedPrice,
        totalAmount: billTotal,
        paidCash: paidNow.trim() || addToKhata ? paidNum : undefined,
        notes: '',
      });
      const remainingDue = Math.max(0, billTotal - paidNum);
      if (remainingDue > 0 && (addToKhata || paidNow.trim() !== '')) {
        await createKhataEntry({
          billDate: getTodayDateString(),
          customerName: cleanName,
          mobileNumber: customerMobile.trim(),
          sourceType: 'tehzab',
          linkedDocId: savedSale.id,
          linkedReceiptNo: savedSale.receiptNo,
          itemSummary: `${litersLabel.trim() || `${numLiters}L`} Tehzab × ${totalQuantity} pcs`,
          totalAmount: billTotal,
          paidAmount: paidNum,
          initialMethod: 'cash',
          notes: '',
        });
        notify(
          'info',
          `Remaining ${formatCurrency(remainingDue, currency)} saved to ${cleanName}'s Khata.`
        );
      }
      setActiveReceipt({ kind: 'tehzab', data: savedSale }, false);
      setItemName('');
      setCustomerMobile('');
      setCartons('0');
      setLoosePieces('1');
      setPrice('');
      setPaidNow('');
      setAddToKhata(false);
      requestAnimationFrame(() => nameInputRef.current?.focus());
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save tehzab sale.');
    } finally {
      setSubmitting(false);
    }
  };

  const startEdit = (sale: TehzabSale) => {
    setConfirmDeleteId(null);
    setEditingId(sale.id);
    setEditName(sale.customerName);
    setEditLiters(String(sale.litersNumeric));
    setEditQuantity(String(sale.quantity || 1));
    setEditPrice(String(sale.unitPrice));
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditName('');
    setEditLiters('');
    setEditQuantity('1');
    setEditPrice('');
  };

  const saveEdit = async (sale: TehzabSale) => {
    const cleanName = editName.trim();
    const parsedLiters = Number(editLiters);
    const parsedQuantity = Number(editQuantity);
    const parsedPrice = Number(editPrice);
    if (
      !cleanName ||
      !Number.isFinite(parsedLiters) ||
      parsedLiters <= 0 ||
      !Number.isInteger(parsedQuantity) ||
      parsedQuantity < 1 ||
      !Number.isFinite(parsedPrice) ||
      parsedPrice < 0 ||
      parsedPrice > 1000000 ||
      parsedPrice * parsedQuantity > 100000000
    ) {
      return;
    }

    await updateTehzabSale(sale.id, {
      customerName: cleanName,
      litersLabel: `${parsedLiters}L`,
      litersNumeric: parsedLiters,
      quantity: parsedQuantity,
      unitPrice: parsedPrice,
      totalAmount: parsedPrice * parsedQuantity,
      notes: sale.notes,
    });
    cancelEdit();
  };

  const handleDelete = async (id: string) => {
    setConfirmDeleteId(null);
    await deleteTehzabSale(id);
  };

  return (
    <div className="space-y-5">
      {/* Page Header & KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Today&apos;s Tehzab Sales</p>
          <p className="text-2xl font-extrabold font-mono-num text-emerald-700 mt-1 tabular-nums">
            {formatCurrency(summary.todayAmount, currency)}
          </p>
          <p className="text-xs text-slate-500 mt-1.5">
            {summary.todayLiters.toFixed(1)}L · {summary.todayCount}{' '}
            {summary.todayCount === 1 ? 'sale' : 'sales'} today
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">This Month Total</p>
          <p className="text-2xl font-extrabold font-mono-num text-slate-900 mt-1 tabular-nums">
            {formatCurrency(summary.monthAmount, currency)}
          </p>
          <p className="text-xs text-slate-500 mt-1.5">
            {summary.monthLiters.toFixed(1)}L · {summary.monthCount}{' '}
            {summary.monthCount === 1 ? 'entry' : 'entries'} this month
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">All-Time Tehzab Sales</p>
          <p className="text-2xl font-extrabold font-mono-num text-slate-900 mt-1 tabular-nums">
            {formatCurrency(summary.allAmount, currency)}
          </p>
          <p className="text-xs text-slate-500 mt-1.5">
            {summary.allLiters.toFixed(1)}L · {summary.allCount} total saved records
          </p>
        </div>
      </div>

      {/* Main Workspace: Left Fast-Entry Card + Right Live Tehzab Ledger */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Fast Tehzab Entry Form (Select Liter + Name + Price — Direct Save, No Print) */}
        <section className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2.5 pb-3 border-b border-slate-100">
            <div className="w-9 h-9 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <FlaskConical className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-extrabold text-slate-900 font-display leading-tight">
                Tehzab Quick Sale
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Choose pack size and quantity, then open the saved bill
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Step 1: Select Liter */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label className="text-xs font-bold text-slate-700">Select Liter</label>
                <span className="text-[11px] font-mono-num text-slate-500">
                  Rate: {formatCurrency(ratePerLiter, currency)}/L
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-2">
                {LITER_OPTIONS.map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => handleSelectLiter(opt.label, opt.liters)}
                    className={`min-h-[42px] sm:h-9 text-xs font-mono-num font-bold rounded-lg border transition-colors cursor-pointer ${
                      Number(litersNumeric) === opt.liters && litersLabel === opt.label
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <div className="relative">
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  min="0.1"
                  value={litersNumeric}
                  onChange={(e) => handleCustomLiterChange(e.target.value)}
                  placeholder="Custom liter (e.g. 1.5)"
                  className="w-full h-10 pl-3.5 pr-14 text-sm font-mono-num font-bold text-slate-900 bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                />
                <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-500">
                  Liters
                </span>
              </div>
            </div>

            <div className="rounded-lg border border-emerald-100 bg-emerald-50/60 p-3 space-y-2.5">
              {piecesPerCarton > 0 ? (
                <>
                  <p className="text-xs font-bold text-emerald-900">
                    1 carton = {piecesPerCarton} pieces of {litersLabel}
                  </p>
                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="block text-xs font-semibold text-slate-700">
                      Cartons
                      <input
                        type="number"
                        inputMode="numeric"
                        min="0"
                        step="1"
                        value={cartons}
                        onChange={(event) => {
                          const nextCartons = event.target.value;
                          setCartons(nextCartons);
                          if (
                            Number(nextCartons) > 0 &&
                            Number(cartons) === 0 &&
                            loosePieces === '1'
                          ) {
                            setLoosePieces('0');
                          }
                        }}
                        className="mt-1 w-full h-10 px-3 text-sm font-mono-num border border-slate-300 rounded-lg bg-white"
                      />
                    </label>
                    <label className="block text-xs font-semibold text-slate-700">
                      Loose pieces
                      <input
                        type="number"
                        inputMode="numeric"
                        min="0"
                        step="1"
                        value={loosePieces}
                        onChange={(event) => setLoosePieces(event.target.value)}
                        className="mt-1 w-full h-10 px-3 text-sm font-mono-num border border-slate-300 rounded-lg bg-white"
                      />
                    </label>
                  </div>
                </>
              ) : (
                <label className="block text-xs font-semibold text-slate-700">
                  Quantity (pieces)
                  <input
                    type="number"
                    inputMode="numeric"
                    min="0"
                    step="1"
                    value={loosePieces}
                    onChange={(event) => setLoosePieces(event.target.value)}
                    className="mt-1 w-full h-10 px-3 text-sm font-mono-num border border-slate-300 rounded-lg bg-white"
                  />
                </label>
              )}
              <p className="text-xs text-slate-700">
                Total: <strong>{quantity} pieces</strong> · {(quantity * Number(litersNumeric || 0)).toFixed(1)}L
              </p>
            </div>

            {/* Step 2: Name (Strictly suggests ONLY from shop Inventory) */}
            <div>
              <label
                htmlFor="tehzab-name-input"
                className="block text-xs font-bold text-slate-700 mb-1.5"
              >
                Tehzab / Item Name
              </label>
              <InventorySuggestInput
                inputRef={nameInputRef}
                id="tehzab-name-input"
                autoFocus
                value={itemName}
                onChange={(val) => {
                  setItemName(val);
                  if (formError) setFormError('');
                }}
                inventory={inventory}
                currency={currency}
                onSelectItem={(item) => {
                  setItemName(item.batteryName);
                  const detectedLiters = extractLitersFromSpec(item.capacityAh);
                  if (detectedLiters) handleSelectLiter(`${detectedLiters}L`, detectedLiters);
                  if (item.sellingPrice > 0) {
                    setPrice(String(item.sellingPrice));
                  }
                  if (formError) setFormError('');
                  requestAnimationFrame(() => priceInputRef.current?.focus());
                }}
                placeholder="Enter tehzab or item name..."
                className="w-full h-11 px-3.5 text-base sm:text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
              />
            </div>

            {/* Step 3: Price */}
            <div>
              <label
                htmlFor="tehzab-price-input"
                className="block text-xs font-bold text-slate-700 mb-1.5"
              >
                Unit Price per Piece ({currency})
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-mono-num font-bold text-slate-500">
                  {currency}
                </span>
                <input
                  ref={priceInputRef}
                  id="tehzab-price-input"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  max="1000000"
                  step="any"
                  value={price}
                  onChange={(e) => {
                    setPrice(e.target.value);
                    if (formError) setFormError('');
                  }}
                  placeholder="0"
                  className="w-full h-11 pl-12 pr-3.5 text-base sm:text-sm font-mono-num font-bold text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                />
              </div>
              <p className="mt-1.5 text-xs text-slate-500">
                Bill total:{' '}
                <span className="font-bold text-slate-800">
                  {formatCurrency((Number(price) || 0) * quantity, currency)}
                </span>
              </p>
            </div>

            {/* Optional Customer Mobile & Khata (Udhar) */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={addToKhata}
                    onChange={(e) => setAddToKhata(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-rose-700 focus:ring-rose-600"
                  />
                  <span>Udhar / Khata (Partial or Full)</span>
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setAddToKhata(true);
                    setPaidNow('0');
                  }}
                  className="text-[11px] font-semibold text-rose-700 hover:underline cursor-pointer"
                >
                  Full Udhar
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="tel"
                  value={customerMobile}
                  onChange={(e) => setCustomerMobile(e.target.value)}
                  placeholder="Mobile (optional)"
                  className="h-9 px-2.5 text-xs font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-600"
                />
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={paidNow}
                  onChange={(e) => {
                    setPaidNow(e.target.value);
                    const total = (Number(price) || 0) * quantity;
                    const p = Number(e.target.value);
                    if (e.target.value.trim() && Number.isFinite(p) && p < total) {
                      setAddToKhata(true);
                    }
                  }}
                  placeholder={`Paid now (${currency})`}
                  className="h-9 px-2.5 text-xs font-mono-num font-semibold bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-600"
                />
              </div>
              {addToKhata && (Number(price) || 0) * quantity > 0 && (
                <div className="flex items-center justify-between text-[11px] text-rose-700 font-semibold">
                  <span>Will go to Khata Ledger:</span>
                  <span className="font-mono-num font-bold">
                    {formatCurrency(
                      Math.max(0, (Number(price) || 0) * quantity - (Number(paidNow) || 0)),
                      currency
                    )}
                  </span>
                </div>
              )}
            </div>

            {formError && (
              <p className="text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {formError}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-11 inline-flex items-center justify-center gap-2 px-4 text-sm font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              {submitting ? 'Saving...' : 'Save & Open Bill'}
            </button>

            <div className="flex items-center gap-2 text-[11px] text-slate-500 pt-1">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>After saving, print the receipt or share it on WhatsApp.</span>
            </div>
          </form>
        </section>

        {/* Live Tehzab Sales Ledger */}
        <section className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900 font-display">
                Tehzab Sales Ledger
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Showing {filteredRows.length} {filteredRows.length === 1 ? 'record' : 'records'} ·{' '}
                <span className="font-mono-num font-semibold text-slate-700">
                  {filteredTotals.liters.toFixed(1)}L
                </span>{' '}
                · Total{' '}
                <span className="font-mono-num font-bold text-emerald-700">
                  {formatCurrency(filteredTotals.amount, currency)}
                </span>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { id: 'today', label: 'Today' },
                    { id: 'month', label: 'This Month' },
                    { id: 'all', label: 'All' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setPeriodFilter(tab.id);
                      setVisibleCount(PAGE_STEP);
                    }}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      periodFilter === tab.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Search Input */}
          <div className="px-4 sm:px-5 py-3 border-b border-slate-100 bg-slate-50/50">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setVisibleCount(PAGE_STEP);
                }}
                placeholder="Search by name, liter, price, or date..."
                className="w-full h-10 pl-10 pr-9 text-base sm:text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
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
          </div>

          {filteredRows.length === 0 ? (
            <div className="p-10 text-center">
              <FlaskConical className="w-8 h-8 text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-bold text-slate-800">No tehzab sales found</p>
              <p className="text-xs text-slate-500 mt-1">
                {searchQuery
                  ? 'Try clearing your search filter or switching to All.'
                  : 'Select a liter size, enter name and price on the left to record your first sale.'}
              </p>
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                      <th className="py-3 px-5">Date</th>
                      <th className="py-3 px-4">Name</th>
                      <th className="py-3 px-4">Liter</th>
                      <th className="py-3 px-4 text-right">Total / Unit Price</th>
                      <th className="py-3 px-5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {visibleRows.map((sale) => {
                      const isEditing = editingId === sale.id;
                      const isConfirmingDelete = confirmDeleteId === sale.id;
                      return (
                        <tr key={sale.id} className="hover:bg-slate-50/70 transition-colors">
                          <td className="py-3 px-5 font-mono-num text-xs text-slate-600 whitespace-nowrap">
                            {formatDateDisplay(sale.saleDate)}
                          </td>
                          <td className="py-3 px-4 font-semibold text-slate-900">
                            {isEditing ? (
                              <input
                                type="text"
                                value={editName}
                                onChange={(e) => setEditName(e.target.value)}
                                className="w-full h-9 px-2.5 text-sm border border-emerald-300 rounded-md focus:outline-none focus:border-emerald-600"
                              />
                            ) : (
                              sale.customerName
                            )}
                          </td>
                          <td className="py-3 px-4 font-mono-num text-xs font-bold text-emerald-700 whitespace-nowrap">
                            {isEditing ? (
                              <div className="flex items-center gap-1">
                                <input
                                  type="number"
                                  step="0.1"
                                  min="0.1"
                                  aria-label="Liters per piece"
                                  value={editLiters}
                                  onChange={(e) => setEditLiters(e.target.value)}
                                  className="w-16 h-9 px-2 text-sm font-mono-num border border-emerald-300 rounded-md focus:outline-none focus:border-emerald-600"
                                />
                                <input
                                  type="number"
                                  min="1"
                                  step="1"
                                  aria-label="Quantity in pieces"
                                  value={editQuantity}
                                  onChange={(e) => setEditQuantity(e.target.value)}
                                  className="w-16 h-9 px-2 text-sm font-mono-num border border-emerald-300 rounded-md focus:outline-none focus:border-emerald-600"
                                />
                              </div>
                            ) : (
                              `${sale.litersLabel} × ${sale.quantity || 1} pcs`
                            )}
                          </td>
                          <td className="py-3 px-4 font-mono-num font-bold text-slate-950 text-right whitespace-nowrap">
                            {isEditing ? (
                              <input
                                type="number"
                                min="0"
                                step="any"
                                value={editPrice}
                                onChange={(e) => setEditPrice(e.target.value)}
                                aria-label="Unit price per piece"
                                className="w-28 h-9 px-2.5 text-sm text-right font-mono-num border border-emerald-300 rounded-md focus:outline-none focus:border-emerald-600"
                              />
                            ) : (
                              formatCurrency(sale.totalAmount, currency)
                            )}
                          </td>
                          <td className="py-3 px-5 text-right whitespace-nowrap">
                            {isEditing ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void saveEdit(sale)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md cursor-pointer"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={cancelEdit}
                                  className="px-2.5 py-1.5 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : isConfirmingDelete ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handleDelete(sale.id)}
                                  className="px-2.5 py-1.5 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded-md cursor-pointer"
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-2.5 py-1.5 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => setActiveReceipt({ kind: 'tehzab', data: sale }, false)}
                                  aria-label={`Open bill for ${sale.customerName}`}
                                  title="Print or View Bill"
                                  className="p-1.5 text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 rounded-md cursor-pointer"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setActiveReceipt({ kind: 'tehzab', data: sale }, false, 'whatsapp')
                                  }
                                  aria-label={`Send WhatsApp bill for ${sale.customerName}`}
                                  title="Send Bill via WhatsApp"
                                  className="p-1.5 text-emerald-700 hover:bg-emerald-50 rounded-md cursor-pointer"
                                >
                                  <MessageCircle className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => startEdit(sale)}
                                  aria-label={`Edit ${sale.customerName}`}
                                  className="p-1.5 text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 rounded-md cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingId(null);
                                    setConfirmDeleteId(sale.id);
                                  }}
                                  aria-label={`Delete ${sale.customerName}`}
                                  className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-md cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Card List */}
              <div className="sm:hidden divide-y divide-slate-100">
                {visibleRows.map((sale) => {
                  const isEditing = editingId === sale.id;
                  const isConfirmingDelete = confirmDeleteId === sale.id;
                  return (
                    <div key={sale.id} className="p-4 space-y-2.5">
                      {isEditing ? (
                        <div className="space-y-2.5">
                          <input
                            type="text"
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            placeholder="Name"
                            className="w-full h-11 px-3 text-base border border-emerald-300 rounded-lg"
                          />
                          <div className="grid grid-cols-2 gap-2">
                            <input
                              type="number"
                              inputMode="decimal"
                              step="0.1"
                              min="0.1"
                              value={editLiters}
                              onChange={(e) => setEditLiters(e.target.value)}
                              placeholder="Liters"
                              className="w-full h-11 px-3 text-base font-mono-num border border-emerald-300 rounded-lg"
                            />
                            <input
                              type="number"
                              inputMode="numeric"
                              min="1"
                              step="1"
                              aria-label="Quantity in pieces"
                              value={editQuantity}
                              onChange={(e) => setEditQuantity(e.target.value)}
                              className="w-full h-11 px-3 text-base font-mono-num border border-emerald-300 rounded-lg"
                            />
                            <input
                              type="number"
                              inputMode="decimal"
                              min="0"
                              step="any"
                              value={editPrice}
                              onChange={(e) => setEditPrice(e.target.value)}
                              placeholder="Unit price"
                              className="w-full h-11 px-3 text-base font-mono-num border border-emerald-300 rounded-lg"
                            />
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void saveEdit(sale)}
                              className="flex-1 h-10 text-xs font-bold text-white bg-emerald-600 rounded-lg cursor-pointer"
                            >
                              Save Changes
                            </button>
                            <button
                              type="button"
                              onClick={cancelEdit}
                              className="h-10 px-4 text-xs font-semibold text-slate-700 bg-slate-100 rounded-lg cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-sm font-bold text-slate-900 break-words">
                                {sale.customerName}
                              </p>
                              <p className="text-xs text-slate-500 font-mono-num flex items-center gap-1.5 mt-0.5">
                                <span className="font-bold text-emerald-700">
                                  {sale.litersLabel}
                                  {' × '}{sale.quantity || 1} pcs
                                </span>
                                <span className="text-slate-300">·</span>
                                <Calendar className="w-3 h-3" />
                                <span>{formatDateDisplay(sale.saleDate)}</span>
                              </p>
                            </div>
                            <span className="text-sm font-extrabold font-mono-num text-emerald-700 shrink-0">
                              {formatCurrency(sale.totalAmount, currency)}
                            </span>
                          </div>
                          <div className="flex items-center justify-end gap-2 pt-1">
                            {isConfirmingDelete ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setActiveReceipt({ kind: 'tehzab', data: sale }, false)}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 rounded-lg cursor-pointer"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  Bill
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleDelete(sale.id)}
                                  className="px-3 py-1.5 text-xs font-bold text-white bg-red-600 rounded-lg cursor-pointer"
                                >
                                  Confirm Delete
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 rounded-lg cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setActiveReceipt({ kind: 'tehzab', data: sale }, false)}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 rounded-lg cursor-pointer"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  Bill
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setActiveReceipt({ kind: 'tehzab', data: sale }, false, 'whatsapp')
                                  }
                                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 rounded-lg cursor-pointer"
                                >
                                  <MessageCircle className="w-3.5 h-3.5" />
                                  WhatsApp
                                </button>
                                <button
                                  type="button"
                                  onClick={() => startEdit(sale)}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 rounded-lg cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(sale.id)}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 rounded-lg cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  Delete
                                </button>
                              </>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>

              {visibleCount < filteredRows.length && (
                <div className="p-4 border-t border-slate-100 text-center">
                  <button
                    type="button"
                    onClick={() => setVisibleCount((n) => n + PAGE_STEP)}
                    className="px-4 py-2 text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-lg cursor-pointer"
                  >
                    Show {Math.min(PAGE_STEP, filteredRows.length - visibleCount)} More (
                    {filteredRows.length - visibleCount} remaining)
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
});
