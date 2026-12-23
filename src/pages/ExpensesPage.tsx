import React, { useMemo, useRef, useState } from 'react';
import {
  Wallet,
  Plus,
  Search,
  Pencil,
  Trash2,
  Check,
  X,
  CheckCircle2,
  Calendar,
  FileText,
} from 'lucide-react';
import { useShop } from '../context/ShopContext';
import type { ShopExpense } from '../types/pos';
import {
  formatCurrency,
  formatDateDisplay,
  getTodayDateString,
} from '../utils/validation';

type PeriodFilter = 'today' | 'month' | 'custom' | 'all';

interface DraftExpenseRow {
  rowId: string;
  expenseName: string;
  amount: string;
  notes: string;
}

const PAGE_STEP = 50;

const QUICK_EXPENSE_PRESETS = [
  'Tea / Nashta',
  'Staff Lunch',
  'Electricity Bill',
  'Transport / Rickshaw',
  'Shop Rent',
  'Tools / Wire',
];

function createEmptyRow(): DraftExpenseRow {
  return {
    rowId: `row_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    expenseName: '',
    amount: '',
    notes: '',
  };
}

export const ExpensesPage = React.memo(function ExpensesPage() {
  const {
    shopProfile,
    expenses,
    createExpensesBatch,
    updateExpense,
    deleteExpense,
  } = useShop();

  const currency = shopProfile?.currency || 'Rs.';
  const today = getTodayDateString();
  const currentMonth = today.slice(0, 7);

  const firstNameInputRef = useRef<HTMLInputElement | null>(null);

  // Multi-Row Daily Kharcha Entry State (1 or more expenses per day — Save-Only, No Print)
  const [expenseDate, setExpenseDate] = useState(today);
  const [rows, setRows] = useState<DraftExpenseRow[]>(() => [createEmptyRow()]);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  // Ledger Filtering & Pagination
  const [periodFilter, setPeriodFilter] = useState<PeriodFilter>('today');
  const [customDate, setCustomDate] = useState(today);
  const [searchQuery, setSearchQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(PAGE_STEP);

  // Inline Edit & Two-Step Delete State
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDate, setEditDate] = useState('');
  const [editName, setEditName] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Summary KPIs
  const summary = useMemo(() => {
    let todayAmount = 0;
    let todayCount = 0;
    let monthAmount = 0;
    let monthCount = 0;
    let allAmount = 0;

    for (const item of expenses) {
      allAmount += item.amount;
      if (item.expenseDate === today) {
        todayAmount += item.amount;
        todayCount += 1;
      }
      if (item.expenseDate.startsWith(currentMonth)) {
        monthAmount += item.amount;
        monthCount += 1;
      }
    }

    return {
      todayAmount,
      todayCount,
      monthAmount,
      monthCount,
      allAmount,
      allCount: expenses.length,
    };
  }, [expenses, today, currentMonth]);

  // Draft Batch Preview Total
  const draftStats = useMemo(() => {
    let total = 0;
    let validCount = 0;
    for (const r of rows) {
      const val = Number(r.amount);
      if (r.expenseName.trim() && Number.isFinite(val) && val > 0) {
        total += val;
        validCount += 1;
      }
    }
    return { total, validCount };
  }, [rows]);

  // Filtered Ledger Rows
  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return expenses.filter((item) => {
      if (periodFilter === 'today' && item.expenseDate !== today) return false;
      if (periodFilter === 'month' && !item.expenseDate.startsWith(currentMonth)) return false;
      if (periodFilter === 'custom' && item.expenseDate !== customDate) return false;
      if (!q) return true;
      return (
        item.expenseName.toLowerCase().includes(q) ||
        item.notes.toLowerCase().includes(q) ||
        item.expenseDate.toLowerCase().includes(q) ||
        String(item.amount).includes(q)
      );
    });
  }, [expenses, periodFilter, customDate, searchQuery, today, currentMonth]);

  const filteredTotal = useMemo(
    () => filteredRows.reduce((sum, item) => sum + item.amount, 0),
    [filteredRows]
  );

  const visibleRows = useMemo(
    () => filteredRows.slice(0, visibleCount),
    [filteredRows, visibleCount]
  );

  const updateRowField = (
    rowId: string,
    field: 'expenseName' | 'amount' | 'notes',
    value: string
  ) => {
    setRows((prev) =>
      prev.map((row) => (row.rowId === rowId ? { ...row, [field]: value } : row))
    );
    if (formError) setFormError('');
  };

  const addAnotherRow = () => {
    setRows((prev) => [...prev, createEmptyRow()]);
  };

  const removeRow = (rowId: string) => {
    setRows((prev) => {
      if (prev.length <= 1) return [createEmptyRow()];
      return prev.filter((r) => r.rowId !== rowId);
    });
  };

  const applyPreset = (label: string) => {
    setFormError('');
    setRows((prev) => {
      const emptyIdx = prev.findIndex((r) => !r.expenseName.trim());
      if (emptyIdx !== -1) {
        return prev.map((r, i) => (i === emptyIdx ? { ...r, expenseName: label } : r));
      }
      return [...prev, { ...createEmptyRow(), expenseName: label }];
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const validItems: { expenseName: string; amount: number; notes: string }[] = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const name = row.expenseName.trim();
      const amountText = row.amount.trim();
      // Skip completely blank trailing rows if at least one row is filled
      if (!name && !amountText && !row.notes.trim() && rows.length > 1) {
        continue;
      }
      const parsedAmount = Number(amountText);
      if (!name) {
        setFormError(`Row #${i + 1}: Enter expense name (what was bought / spent on).`);
        return;
      }
      if (!amountText || !Number.isFinite(parsedAmount) || parsedAmount <= 0) {
        setFormError(`Row #${i + 1}: Enter a valid price / amount greater than 0.`);
        return;
      }
      validItems.push({
        expenseName: name,
        amount: parsedAmount,
        notes: row.notes.trim(),
      });
    }

    if (validItems.length === 0) {
      setFormError('Add at least one expense name and price before saving.');
      firstNameInputRef.current?.focus();
      return;
    }

    setFormError('');
    setSubmitting(true);
    try {
      await createExpensesBatch({
        expenseDate,
        items: validItems,
      });
      setExpenseDate(getTodayDateString());
      setRows([createEmptyRow()]);
      requestAnimationFrame(() => firstNameInputRef.current?.focus());
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save kharcha.');
    } finally {
      setSubmitting(false);
    }
  };

  const startEdit = (item: ShopExpense) => {
    setConfirmDeleteId(null);
    setEditingId(item.id);
    setEditDate(item.expenseDate);
    setEditName(item.expenseName);
    setEditAmount(String(item.amount));
    setEditNotes(item.notes || '');
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditDate('');
    setEditName('');
    setEditAmount('');
    setEditNotes('');
  };

  const saveEdit = async (item: ShopExpense) => {
    const cleanName = editName.trim();
    const parsedAmount = Number(editAmount);
    if (!cleanName || !Number.isFinite(parsedAmount) || parsedAmount < 0) return;

    await updateExpense(item.id, {
      expenseDate: editDate || item.expenseDate,
      expenseName: cleanName,
      amount: parsedAmount,
      notes: editNotes.trim(),
    });
    cancelEdit();
  };

  const handleDelete = async (id: string) => {
    setConfirmDeleteId(null);
    await deleteExpense(id);
  };

  return (
    <div className="space-y-5">
      {/* KPI Strip: Today, This Month, All-Time Shop Kharcha */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Today&apos;s Shop Kharcha</p>
          <p className="text-2xl font-extrabold font-mono-num text-rose-700 mt-1 tabular-nums">
            {formatCurrency(summary.todayAmount, currency)}
          </p>
          <p className="text-xs text-slate-500 mt-1.5">
            {summary.todayCount} {summary.todayCount === 1 ? 'expense' : 'expenses'} recorded today
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">This Month Kharcha</p>
          <p className="text-2xl font-extrabold font-mono-num text-slate-900 mt-1 tabular-nums">
            {formatCurrency(summary.monthAmount, currency)}
          </p>
          <p className="text-xs text-slate-500 mt-1.5">
            {summary.monthCount} {summary.monthCount === 1 ? 'entry' : 'entries'} this month
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">All-Time Total Kharcha</p>
          <p className="text-2xl font-extrabold font-mono-num text-slate-900 mt-1 tabular-nums">
            {formatCurrency(summary.allAmount, currency)}
          </p>
          <p className="text-xs text-slate-500 mt-1.5">
            {summary.allCount} total saved records
          </p>
        </div>
      </div>

      {/* Main Workspace: Left Multi-Entry Kharcha Form + Right Live Daily Expense Ledger */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Daily Shop Kharcha Form (Supports 1 or Multiple Expenses in One Day — Save Only) */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2.5 pb-3 border-b border-slate-100">
            <div className="w-9 h-9 rounded-lg bg-rose-600 text-white flex items-center justify-center shrink-0">
              <Wallet className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-extrabold text-slate-900 font-display leading-tight">
                Add Daily Shop Kharcha
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Add 1 or multiple shop expenses for any day — saves directly, no receipt print
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Date Picker */}
            <div>
              <label
                htmlFor="expense-date-input"
                className="block text-xs font-bold text-slate-700 mb-1.5"
              >
                Date
              </label>
              <input
                id="expense-date-input"
                type="date"
                value={expenseDate}
                onChange={(e) => setExpenseDate(e.target.value)}
                className="w-full h-11 px-3.5 text-base sm:text-sm font-mono-num font-semibold text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-600/20 focus:border-rose-600"
              />
            </div>

            {/* Quick Presets */}
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                Quick Add Common Kharcha
              </p>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_EXPENSE_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => applyPreset(preset)}
                    className="px-2.5 py-1 text-xs font-semibold text-slate-700 bg-slate-50 hover:bg-rose-50 hover:text-rose-700 border border-slate-200 hover:border-rose-200 rounded-md transition-colors cursor-pointer"
                  >
                    + {preset}
                  </button>
                ))}
              </div>
            </div>

            {/* Dynamic Expense Rows */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-700">
                  Expense Items ({rows.length})
                </span>
                <button
                  type="button"
                  onClick={addAnotherRow}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Another Expense
                </button>
              </div>

              <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-0.5">
                {rows.map((row, index) => (
                  <div
                    key={row.rowId}
                    className="p-3 bg-slate-50/80 border border-slate-200 rounded-lg space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono-num font-bold text-slate-500">
                        Kharcha #{index + 1}
                      </span>
                      {rows.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeRow(row.rowId)}
                          aria-label={`Remove row ${index + 1}`}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-red-700 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                          Remove
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                      <div className="sm:col-span-7">
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Expense Name / Kya Aaya Tha
                        </label>
                        <input
                          ref={index === 0 ? firstNameInputRef : undefined}
                          type="text"
                          value={row.expenseName}
                          onChange={(e) =>
                            updateRowField(row.rowId, 'expenseName', e.target.value)
                          }
                          placeholder="e.g. Tea, Electricity, Rent, Wire..."
                          className="w-full h-10 px-3 text-base sm:text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-600/20 focus:border-rose-600"
                        />
                      </div>

                      <div className="sm:col-span-5">
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Price ({currency})
                        </label>
                        <div className="relative">
                          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[11px] font-mono-num font-bold text-slate-400">
                            {currency}
                          </span>
                          <input
                            type="number"
                            inputMode="decimal"
                            min="0"
                            step="any"
                            value={row.amount}
                            onChange={(e) =>
                              updateRowField(row.rowId, 'amount', e.target.value)
                            }
                            placeholder="0"
                            className="w-full h-10 pl-10 pr-3 text-base sm:text-sm font-mono-num font-bold text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-600/20 focus:border-rose-600"
                          />
                        </div>
                      </div>
                    </div>

                    <div>
                      <input
                        type="text"
                        value={row.notes}
                        onChange={(e) => updateRowField(row.rowId, 'notes', e.target.value)}
                        placeholder="Optional note / detail (e.g. paid to Ali, morning shift)..."
                        className="w-full h-9 px-3 text-sm sm:text-xs text-slate-700 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-rose-500"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Live Batch Total Banner */}
            <div className="flex items-center justify-between px-3.5 py-2.5 bg-slate-900 text-white rounded-lg">
              <span className="text-xs font-semibold text-slate-300">
                Total to Save ({draftStats.validCount}{' '}
                {draftStats.validCount === 1 ? 'item' : 'items'})
              </span>
              <span className="text-base font-extrabold font-mono-num tabular-nums">
                {formatCurrency(draftStats.total, currency)}
              </span>
            </div>

            {formError && (
              <p className="text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {formError}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-11 inline-flex items-center justify-center gap-2 px-4 text-sm font-bold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              {submitting
                ? 'Saving Kharcha...'
                : draftStats.validCount > 1
                ? `Save All ${draftStats.validCount} Expenses`
                : 'Save Kharcha'}
            </button>

            <div className="flex items-center gap-2 text-[11px] text-slate-500 pt-0.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>
                Saves directly to History &amp; Profit Dashboard — never triggers receipt printing.
              </span>
            </div>
          </form>
        </section>

        {/* Live Daily Kharcha Ledger */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900 font-display">
                Daily Shop Kharcha Ledger
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Showing {filteredRows.length}{' '}
                {filteredRows.length === 1 ? 'record' : 'records'} · Total{' '}
                <span className="font-mono-num font-bold text-rose-700">
                  {formatCurrency(filteredTotal, currency)}
                </span>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { id: 'today', label: 'Today' },
                    { id: 'month', label: 'This Month' },
                    { id: 'custom', label: 'By Date' },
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
                    className={`px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      periodFilter === tab.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              {periodFilter === 'custom' && (
                <input
                  type="date"
                  value={customDate}
                  onChange={(e) => {
                    setCustomDate(e.target.value);
                    setVisibleCount(PAGE_STEP);
                  }}
                  className="h-9 px-2.5 text-xs font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-rose-600"
                />
              )}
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
                placeholder="Search by expense name, note, price, or date..."
                className="w-full h-10 pl-10 pr-9 text-base sm:text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-600/20 focus:border-rose-600"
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
              <Wallet className="w-8 h-8 text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-bold text-slate-800">No shop expenses recorded</p>
              <p className="text-xs text-slate-500 mt-1">
                {searchQuery
                  ? 'Try clearing your search or switching the date filter to All.'
                  : 'Enter daily shop expenses on the left — you can add 1 or multiple rows per day.'}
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
                      <th className="py-3 px-4">Expense / Item</th>
                      <th className="py-3 px-4 text-right">Amount</th>
                      <th className="py-3 px-5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {visibleRows.map((item) => {
                      const isEditing = editingId === item.id;
                      const isConfirmingDelete = confirmDeleteId === item.id;
                      return (
                        <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                          <td className="py-3 px-5 font-mono-num text-xs text-slate-600 whitespace-nowrap align-top">
                            {isEditing ? (
                              <input
                                type="date"
                                value={editDate}
                                onChange={(e) => setEditDate(e.target.value)}
                                className="h-9 px-2 text-xs font-mono-num border border-rose-300 rounded-md focus:outline-none focus:border-rose-600"
                              />
                            ) : (
                              formatDateDisplay(item.expenseDate)
                            )}
                          </td>
                          <td className="py-3 px-4 align-top">
                            {isEditing ? (
                              <div className="space-y-1.5">
                                <input
                                  type="text"
                                  value={editName}
                                  onChange={(e) => setEditName(e.target.value)}
                                  className="w-full h-9 px-2.5 text-sm font-semibold border border-rose-300 rounded-md focus:outline-none focus:border-rose-600"
                                />
                                <input
                                  type="text"
                                  value={editNotes}
                                  onChange={(e) => setEditNotes(e.target.value)}
                                  placeholder="Optional note..."
                                  className="w-full h-8 px-2.5 text-xs border border-slate-200 rounded-md focus:outline-none focus:border-rose-500"
                                />
                              </div>
                            ) : (
                              <div>
                                <p className="font-semibold text-slate-900">{item.expenseName}</p>
                                {item.notes && (
                                  <p className="text-xs text-slate-500 flex items-center gap-1 mt-0.5">
                                    <FileText className="w-3 h-3 shrink-0 text-slate-400" />
                                    <span className="break-words">{item.notes}</span>
                                  </p>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 font-mono-num font-bold text-rose-700 text-right whitespace-nowrap align-top">
                            {isEditing ? (
                              <input
                                type="number"
                                min="0"
                                step="any"
                                value={editAmount}
                                onChange={(e) => setEditAmount(e.target.value)}
                                className="w-28 h-9 px-2.5 text-sm text-right font-mono-num border border-rose-300 rounded-md focus:outline-none focus:border-rose-600"
                              />
                            ) : (
                              formatCurrency(item.amount, currency)
                            )}
                          </td>
                          <td className="py-3 px-5 text-right whitespace-nowrap align-top">
                            {isEditing ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void saveEdit(item)}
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
                                  onClick={() => void handleDelete(item.id)}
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
                                  onClick={() => startEdit(item)}
                                  aria-label={`Edit ${item.expenseName}`}
                                  className="p-1.5 text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded-md cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingId(null);
                                    setConfirmDeleteId(item.id);
                                  }}
                                  aria-label={`Delete ${item.expenseName}`}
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
                {visibleRows.map((item) => {
                  const isEditing = editingId === item.id;
                  const isConfirmingDelete = confirmDeleteId === item.id;
                  return (
                    <div key={item.id} className="p-4 space-y-2.5">
                      {isEditing ? (
                        <div className="space-y-2.5">
                          <input
                            type="date"
                            value={editDate}
                            onChange={(e) => setEditDate(e.target.value)}
                            className="w-full h-11 px-3 text-base font-mono-num border border-rose-300 rounded-lg"
                          />
                          <input
                            type="text"
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            className="w-full h-11 px-3 text-base border border-rose-300 rounded-lg"
                          />
                          <input
                            type="number"
                            inputMode="decimal"
                            min="0"
                            step="any"
                            value={editAmount}
                            onChange={(e) => setEditAmount(e.target.value)}
                            className="w-full h-11 px-3 text-base font-mono-num border border-rose-300 rounded-lg"
                          />
                          <input
                            type="text"
                            value={editNotes}
                            onChange={(e) => setEditNotes(e.target.value)}
                            placeholder="Optional note..."
                            className="w-full h-10 px-3 text-sm border border-slate-200 rounded-lg"
                          />
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void saveEdit(item)}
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
                                {item.expenseName}
                              </p>
                              <p className="text-xs text-slate-500 font-mono-num flex items-center gap-1 mt-0.5">
                                <Calendar className="w-3 h-3" />
                                {formatDateDisplay(item.expenseDate)}
                              </p>
                              {item.notes && (
                                <p className="text-xs text-slate-500 mt-1 break-words">
                                  {item.notes}
                                </p>
                              )}
                            </div>
                            <span className="text-sm font-extrabold font-mono-num text-rose-700 shrink-0">
                              {formatCurrency(item.amount, currency)}
                            </span>
                          </div>
                          <div className="flex items-center justify-end gap-2 pt-1">
                            {isConfirmingDelete ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => void handleDelete(item.id)}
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
                                  onClick={() => startEdit(item)}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 rounded-lg cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(item.id)}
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
                    className="px-4 py-2 text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-lg cursor-pointer"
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
