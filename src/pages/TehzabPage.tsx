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
  } = useShop();

  const currency = shopProfile?.currency || 'Rs.';
  const ratePerLiter = shopProfile?.defaultTehzabRatePerLiter ?? 120;
  const today = getTodayDateString();
  const currentMonth = today.slice(0, 7);

  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const priceInputRef = useRef<HTMLInputElement | null>(null);

  // Fast Terminal-Style Entry Form: Select Liter + Name (Inventory-suggested) + Price (Saves directly — NO printing)
  const [litersNumeric, setLitersNumeric] = useState('1.5');
  const [litersLabel, setLitersLabel] = useState('1.5L');
  const [itemName, setItemName] = useState('');
  const [price, setPrice] = useState(String(Math.round(1.5 * ratePerLiter)));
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
  const [editPrice, setEditPrice] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const handleSelectLiter = (label: string, liters: number) => {
    setLitersLabel(label);
    setLitersNumeric(String(liters));
    setPrice(String(Math.round(liters * ratePerLiter)));
    if (formError) setFormError('');
  };

  const handleCustomLiterChange = (val: string) => {
    setLitersNumeric(val);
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
        sale.litersLabel.toLowerCase().includes(q) ||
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

    if (!Number.isFinite(numLiters) || numLiters <= 0) {
      setFormError('Select or enter a valid liter quantity.');
      return;
    }
    if (!cleanName) {
      setFormError('Enter tehzab or item name.');
      nameInputRef.current?.focus();
      return;
    }
    if (!price.trim() || !Number.isFinite(parsedPrice) || parsedPrice <= 0) {
      setFormError('Enter a valid selling price.');
      priceInputRef.current?.focus();
      return;
    }

    setFormError('');
    setSubmitting(true);
    try {
      await createTehzabSale({
        saleDate: getTodayDateString(),
        customerName: cleanName,
        mobileNumber: '',
        productType: 'tehzab',
        litersLabel: litersLabel.trim() || `${numLiters}L`,
        litersNumeric: numLiters,
        quantity: 1,
        unitPrice: parsedPrice,
        totalAmount: parsedPrice,
        notes: '',
      });
      setItemName('');
      setPrice(String(Math.round(numLiters * ratePerLiter)));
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
    setEditPrice(String(sale.totalAmount));
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditName('');
    setEditLiters('');
    setEditPrice('');
  };

  const saveEdit = async (sale: TehzabSale) => {
    const cleanName = editName.trim();
    const parsedLiters = Number(editLiters);
    const parsedPrice = Number(editPrice);
    if (
      !cleanName ||
      !Number.isFinite(parsedLiters) ||
      parsedLiters <= 0 ||
      !Number.isFinite(parsedPrice) ||
      parsedPrice < 0
    ) {
      return;
    }

    await updateTehzabSale(sale.id, {
      customerName: cleanName,
      litersLabel: `${parsedLiters}L`,
      litersNumeric: parsedLiters,
      unitPrice: parsedPrice,
      totalAmount: parsedPrice,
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
                Select liter, enter name &amp; price — saves directly without printing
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
              <div className="grid grid-cols-4 gap-1.5 mb-2">
                {LITER_OPTIONS.map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => handleSelectLiter(opt.label, opt.liters)}
                    className={`h-9 text-xs font-mono-num font-bold rounded-lg border transition-colors cursor-pointer ${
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
                  if (detectedLiters) {
                    setLitersNumeric(String(detectedLiters));
                    setLitersLabel(`${detectedLiters}L`);
                  }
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
                Selling Price ({currency})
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
              {submitting ? 'Saving...' : 'Save Tehzab Sale'}
            </button>

            <div className="flex items-center gap-2 text-[11px] text-slate-500 pt-1">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>Saves instantly to Dashboard &amp; cloud — no receipt print dialog.</span>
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
                      <th className="py-3 px-4 text-right">Price</th>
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
                              <input
                                type="number"
                                step="0.1"
                                min="0.1"
                                value={editLiters}
                                onChange={(e) => setEditLiters(e.target.value)}
                                className="w-20 h-9 px-2 text-sm font-mono-num border border-emerald-300 rounded-md focus:outline-none focus:border-emerald-600"
                              />
                            ) : (
                              sale.litersLabel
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
                              inputMode="decimal"
                              min="0"
                              step="any"
                              value={editPrice}
                              onChange={(e) => setEditPrice(e.target.value)}
                              placeholder="Price"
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
