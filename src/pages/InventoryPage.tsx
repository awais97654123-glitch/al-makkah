import React, { useDeferredValue, useMemo, useState } from 'react';
import {
  Plus,
  Search,
  Pencil,
  Trash2,
  X,
  PackagePlus,
  BatteryCharging,
  FlaskConical,
  Cable,
  Package,
  ArrowLeft,
  ChevronRight,
  TrendingUp,
  Scale,
  AlertTriangle,
  Check,
} from 'lucide-react';
import { useShop } from '../context/ShopContext';
import type { InventoryItem } from '../types/pos';
import { formatCurrency } from '../utils/validation';
import { CategorySuggestInput, InventorySuggestInput } from '../components/InventorySuggestInput';
import { FeatureUpdateDemo } from '../components/FeatureUpdateDemo';

type InventoryEntryType = 'battery' | 'tehzab' | 'terminal' | 'other';

const BATTERY_VOLTAGE_OPTIONS = ['12V', '6V', '24V', '48V'];
const BATTERY_CAPACITY_PRESETS = ['50', '65', '100', '120', '150', '180', '200', '220'];
const TEHZAB_LITER_PRESETS = ['0.5L', '1L', '1.5L', '2L', '3L', '5L', '10L', '20L'];
const TERMINAL_UNIT_PRESETS = ['Pair', 'Piece', 'Set', 'Box'];

const ENTRY_TYPE_CARDS: {
  id: InventoryEntryType;
  title: string;
  subtitle: string;
  accentBg: string;
  accentText: string;
  accentBorder: string;
  activeTab: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    id: 'battery',
    title: 'Battery',
    subtitle: 'Capacity (Ah), Voltage, Warranty & Stock',
    accentBg: 'bg-blue-50',
    accentText: 'text-blue-700',
    accentBorder: 'hover:border-blue-500 hover:bg-blue-50/40',
    activeTab: 'bg-blue-700 text-white border-blue-700',
    icon: BatteryCharging,
  },
  {
    id: 'tehzab',
    title: 'Tehzab / Acid',
    subtitle: 'Liter Pack Size (1.5L, 5L...), Cost & Price',
    accentBg: 'bg-emerald-50',
    accentText: 'text-emerald-700',
    accentBorder: 'hover:border-emerald-500 hover:bg-emerald-50/40',
    activeTab: 'bg-emerald-600 text-white border-emerald-600',
    icon: FlaskConical,
  },
  {
    id: 'terminal',
    title: 'Terminal',
    subtitle: 'Terminal Name, Pair/Piece Pack & Rate',
    accentBg: 'bg-indigo-50',
    accentText: 'text-indigo-700',
    accentBorder: 'hover:border-indigo-500 hover:bg-indigo-50/40',
    activeTab: 'bg-indigo-600 text-white border-indigo-600',
    icon: Cable,
  },
  {
    id: 'other',
    title: 'Other Shop Item',
    subtitle: 'Cables, Clamps, Chargers or Any Item',
    accentBg: 'bg-slate-100',
    accentText: 'text-slate-700',
    accentBorder: 'hover:border-slate-500 hover:bg-slate-50',
    activeTab: 'bg-slate-900 text-white border-slate-900',
    icon: Package,
  },
];

function detectEntryType(item: InventoryItem): InventoryEntryType {
  const nameLower = String(item.batteryName || '').toLowerCase();
  const brandLower = String(item.brand || '').toLowerCase();
  const specLower = String(item.capacityAh || '').trim().toLowerCase();
  const voltageClean = String(item.voltage || '').trim();

  if (
    /^\d+(\.\d+)?\s*(l|ltr|liter|liters|ml)$/.test(specLower) ||
    nameLower.includes('tehzab') ||
    nameLower.includes('acid') ||
    nameLower.includes('water') ||
    brandLower.includes('tehzab')
  ) {
    return 'tehzab';
  }
  if (
    nameLower.includes('terminal') ||
    brandLower.includes('terminal') ||
    ['pair', 'piece', 'set', 'box'].includes(specLower)
  ) {
    return 'terminal';
  }
  if (
    (voltageClean && voltageClean !== '-') ||
    /^\d+(\.\d+)?$/.test(specLower) ||
    specLower.includes('ah')
  ) {
    return 'battery';
  }
  return 'other';
}

function formatItemSpec(capacityAh: string, voltage: string): string {
  const parts: string[] = [];
  const cleanSpec = String(capacityAh || '').trim();
  if (cleanSpec && cleanSpec !== '-') {
    parts.push(/^\d+(\.\d+)?$/.test(cleanSpec) ? `${cleanSpec} Ah` : cleanSpec);
  }
  const cleanVoltage = String(voltage || '').trim();
  if (cleanVoltage && cleanVoltage !== '-') {
    parts.push(cleanVoltage);
  }
  return parts.length > 0 ? parts.join(' · ') : '—';
}

interface UnitMarginMetrics {
  profit: number;
  marginPct: number;
  markupPct: number;
  costSharePct: number;
  profitSharePct: number;
  status: 'loss' | 'low' | 'good' | 'strong';
  statusLabel: string;
}

function computeUnitMargin(purchasePrice: number, sellingPrice: number): UnitMarginMetrics {
  const cost = Math.max(0, Number(purchasePrice) || 0);
  const sell = Math.max(0, Number(sellingPrice) || 0);
  const profit = sell - cost;
  const marginPct = sell > 0 ? (profit / sell) * 100 : cost > 0 ? -100 : 0;
  const markupPct = cost > 0 ? (profit / cost) * 100 : sell > 0 ? 100 : 0;

  let costSharePct = 0;
  let profitSharePct = 0;
  if (sell > 0 && profit >= 0) {
    costSharePct = Math.min(100, Math.max(0, (cost / sell) * 100));
    profitSharePct = Math.max(0, 100 - costSharePct);
  } else if (cost > 0) {
    costSharePct = 100;
    profitSharePct = 0;
  }

  let status: UnitMarginMetrics['status'] = 'good';
  let statusLabel = 'Healthy';
  if (profit < 0) {
    status = 'loss';
    statusLabel = 'Loss';
  } else if (profit === 0) {
    status = 'low';
    statusLabel = 'Break-even';
  } else if (marginPct < 10) {
    status = 'low';
    statusLabel = 'Low';
  } else if (marginPct >= 20) {
    status = 'strong';
    statusLabel = 'Strong';
  }

  return {
    profit,
    marginPct,
    markupPct,
    costSharePct,
    profitSharePct,
    status,
    statusLabel,
  };
}

type MarginSortKey = 'margin_desc' | 'margin_asc' | 'profit_desc' | 'stock_profit_desc';
type MarginTypeFilter = 'all' | 'battery' | 'tehzab' | 'terminal' | 'low_margin';

const TARGET_MARGIN_PRESETS = [10, 15, 20, 25];

export const InventoryPage = React.memo(function InventoryPage() {
  const {
    shopProfile,
    inventory,
    addInventoryItem,
    updateInventoryItem,
    adjustInventoryStock,
    deleteInventoryItem,
    notify,
  } = useShop();

  const currency = shopProfile?.currency || 'Rs.';

  // Two-step entry flow: null = closed, 'choose' = select type, 'battery'|'tehzab'|'terminal'|'other' = tailored form
  const [entryStep, setEntryStep] = useState<'closed' | 'choose' | InventoryEntryType>('closed');
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearch = useDeferredValue(searchQuery);
  const [stockFilter, setStockFilter] = useState<'all' | 'low' | 'out'>('all');
  const [viewMode, setViewMode] = useState<'stock' | 'comparison'>('stock');
  const [marginTypeFilter, setMarginTypeFilter] = useState<MarginTypeFilter>('all');
  const [marginSort, setMarginSort] = useState<MarginSortKey>('margin_desc');
  const [simItemId, setSimItemId] = useState<string>('');
  const [simCost, setSimCost] = useState<string>('');
  const [simSell, setSimSell] = useState<string>('');
  const [simSaving, setSimSaving] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [restockTarget, setRestockTarget] = useState<InventoryItem | null>(null);
  const [restockDelta, setRestockDelta] = useState('5');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Shared form fields tailored dynamically by selected entry type
  const [itemName, setItemName] = useState('');
  const [brand, setBrand] = useState('');
  const [specValue, setSpecValue] = useState('');
  const [voltage, setVoltage] = useState('12V');
  const [purchasePrice, setPurchasePrice] = useState('');
  const [sellingPrice, setSellingPrice] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [minStockAlert, setMinStockAlert] = useState('3');
  const [warrantyDefault, setWarrantyDefault] = useState('');
  const [notes, setNotes] = useState('');

  const resetFormFields = (type: InventoryEntryType) => {
    setItemName('');
    setBrand('');
    setPurchasePrice('');
    setSellingPrice('');
    setQuantity('1');
    setMinStockAlert('3');
    setNotes('');

    if (type === 'battery') {
      setSpecValue('150');
      setVoltage('12V');
      setWarrantyDefault('12 Months');
    } else if (type === 'tehzab') {
      setSpecValue('1.5L');
      setVoltage('-');
      setWarrantyDefault('');
    } else if (type === 'terminal') {
      setSpecValue('Pair');
      setVoltage('-');
      setWarrantyDefault('');
    } else {
      setSpecValue('');
      setVoltage('-');
      setWarrantyDefault('');
    }
  };

  const openTypeChooser = () => {
    setEditingItem(null);
    setEntryStep('choose');
  };

  const selectEntryType = (type: InventoryEntryType) => {
    if (!editingItem) {
      resetFormFields(type);
    } else {
      if (type === 'battery' && voltage === '-') {
        setVoltage('12V');
      }
      if (type !== 'battery') {
        setVoltage('-');
      }
    }
    setEntryStep(type);
  };

  const closeEntryPanel = () => {
    setEditingItem(null);
    setEntryStep('closed');
  };

  const openEditForm = (item: InventoryItem) => {
    const detected = detectEntryType(item);
    setEditingItem(item);
    setItemName(item.batteryName);
    setBrand(item.brand);
    setSpecValue(item.capacityAh === '-' ? '' : item.capacityAh);
    setVoltage(
      detected === 'battery'
        ? item.voltage && item.voltage !== '-'
          ? item.voltage
          : '12V'
        : '-'
    );
    setPurchasePrice(String(item.purchasePrice));
    setSellingPrice(String(item.sellingPrice));
    setQuantity(String(item.quantity));
    setMinStockAlert(String(item.minStockAlert));
    setWarrantyDefault(item.warrantyDefault);
    setNotes(item.notes);
    setEntryStep(detected);
  };

  const activeEntryType: InventoryEntryType | null =
    entryStep === 'closed' || entryStep === 'choose' ? null : entryStep;

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEntryType) return;

    if (!itemName.trim()) {
      notify('error', 'Please enter the item name.');
      return;
    }

    setSubmitting(true);
    try {
      const normalizedSpec =
        activeEntryType === 'tehzab' &&
        specValue.trim() &&
        /^\d+(\.\d+)?$/.test(specValue.trim())
          ? `${specValue.trim()}L`
          : specValue.trim() || '-';

      const payload = {
        batteryName: itemName.trim(),
        brand: brand.trim(),
        capacityAh: normalizedSpec,
        voltage: activeEntryType === 'battery' ? voltage.trim() || '12V' : '-',
        purchasePrice: Math.max(0, Number(purchasePrice) || 0),
        sellingPrice: Math.max(0, Number(sellingPrice) || 0),
        quantity: Math.max(0, Math.round(Number(quantity) || 0)),
        minStockAlert: Math.max(0, Math.round(Number(minStockAlert) || 0)),
        warrantyDefault:
          activeEntryType === 'battery' || activeEntryType === 'other'
            ? warrantyDefault.trim()
            : '',
        notes: notes.trim(),
      };

      if (editingItem) {
        await updateInventoryItem(editingItem.id, payload);
      } else {
        await addInventoryItem(payload);
        // Ensure newly added product is immediately visible at the top of Stock List
        setSearchQuery('');
        setStockFilter('all');
        setCategoryFilter('');
        setViewMode('stock');
      }
      closeEntryPanel();
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickRestock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restockTarget) return;
    const addQty = Math.round(Number(restockDelta) || 0);
    if (addQty <= 0) {
      notify('error', 'Enter a positive quantity to add.');
      return;
    }
    await adjustInventoryStock(restockTarget.id, restockTarget.quantity + addQty);
    setRestockTarget(null);
    setRestockDelta('5');
  };

  // Strictly unique categories/brands actually added by the shopkeeper (zero pre-existing defaults)
  const savedCategories = useMemo(() => {
    const seen = new Map<string, string>();
    for (const item of inventory) {
      const clean = String(item.brand || '').trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (!seen.has(key)) seen.set(key, clean);
    }
    return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
  }, [inventory]);

  const activeCategoryFilter = useMemo(() => {
    if (!categoryFilter) return '';
    return savedCategories.some((c) => c.toLowerCase() === categoryFilter.toLowerCase())
      ? categoryFilter
      : '';
  }, [categoryFilter, savedCategories]);

  const hasActiveStockFilters =
    Boolean(searchQuery.trim()) || stockFilter !== 'all' || Boolean(activeCategoryFilter);

  const clearAllStockFilters = () => {
    setSearchQuery('');
    setStockFilter('all');
    setCategoryFilter('');
  };

  const filteredItems = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    const catNeedle = activeCategoryFilter.toLowerCase();
    return inventory.filter((item) => {
      const qty = Number(item.quantity) || 0;
      const minAlert = Number(item.minStockAlert) || 0;
      const name = String(item.batteryName || '');
      const itemBrand = String(item.brand || '');
      const cap = String(item.capacityAh || '');
      const volt = String(item.voltage || '');
      if (stockFilter === 'low' && qty > minAlert) return false;
      if (stockFilter === 'out' && qty > 0) return false;
      if (catNeedle && itemBrand.trim().toLowerCase() !== catNeedle) return false;
      if (!q) return true;
      return (
        name.toLowerCase().includes(q) ||
        itemBrand.toLowerCase().includes(q) ||
        (cap !== '-' && cap.toLowerCase().includes(q)) ||
        (volt !== '-' && volt.toLowerCase().includes(q))
      );
    });
  }, [inventory, deferredSearch, stockFilter, activeCategoryFilter]);

  const summary = useMemo(() => {
    const totalUnits = inventory.reduce((a, i) => a + i.quantity, 0);
    const totalPurchaseValue = inventory.reduce((a, i) => a + i.purchasePrice * i.quantity, 0);
    const totalSellingValue = inventory.reduce((a, i) => a + i.sellingPrice * i.quantity, 0);
    const lowCount = inventory.filter((i) => i.quantity <= i.minStockAlert).length;
    const weightedMarginPct =
      totalSellingValue > 0
        ? ((totalSellingValue - totalPurchaseValue) / totalSellingValue) * 100
        : 0;
    return { totalUnits, totalPurchaseValue, totalSellingValue, lowCount, weightedMarginPct };
  }, [inventory]);

  // Live profit margin metrics for the Add/Edit form
  const formMargin = useMemo(
    () => computeUnitMargin(Number(purchasePrice) || 0, Number(sellingPrice) || 0),
    [purchasePrice, sellingPrice]
  );
  const formQtyNum = Math.max(0, Math.round(Number(quantity) || 0));

  const applyFormTargetMargin = (targetPct: number) => {
    const cost = Math.max(0, Number(purchasePrice) || 0);
    if (cost <= 0) {
      notify('error', 'Enter Purchase Cost first to calculate selling price.');
      return;
    }
    const targetSell = Math.round(cost / (1 - targetPct / 100));
    setSellingPrice(String(targetSell));
  };

  // Enriched Cost vs Selling comparison rows
  const comparisonRows = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    const catNeedle = activeCategoryFilter.toLowerCase();

    const rows = inventory
      .map((item) => {
        const entryType = detectEntryType(item);
        const metrics = computeUnitMargin(item.purchasePrice, item.sellingPrice);
        const stockProfit = metrics.profit * item.quantity;
        return { item, entryType, metrics, stockProfit };
      })
      .filter(({ item, entryType, metrics }) => {
        const name = String(item.batteryName || '');
        const itemBrand = String(item.brand || '');
        const cap = String(item.capacityAh || '');
        const volt = String(item.voltage || '');
        if (catNeedle && itemBrand.trim().toLowerCase() !== catNeedle) return false;
        if (marginTypeFilter === 'battery' && entryType !== 'battery') return false;
        if (marginTypeFilter === 'tehzab' && entryType !== 'tehzab') return false;
        if (marginTypeFilter === 'terminal' && entryType !== 'terminal') return false;
        if (marginTypeFilter === 'low_margin' && metrics.marginPct >= 15) return false;
        if (!q) return true;
        return (
          name.toLowerCase().includes(q) ||
          itemBrand.toLowerCase().includes(q) ||
          (cap !== '-' && cap.toLowerCase().includes(q)) ||
          (volt !== '-' && volt.toLowerCase().includes(q))
        );
      });

    rows.sort((a, b) => {
      if (marginSort === 'margin_asc') return a.metrics.marginPct - b.metrics.marginPct;
      if (marginSort === 'profit_desc') return b.metrics.profit - a.metrics.profit;
      if (marginSort === 'stock_profit_desc') return b.stockProfit - a.stockProfit;
      return b.metrics.marginPct - a.metrics.marginPct;
    });

    return rows;
  }, [inventory, deferredSearch, activeCategoryFilter, marginTypeFilter, marginSort]);

  const comparisonStats = useMemo(() => {
    if (comparisonRows.length === 0) {
      return {
        avgMarginPct: 0,
        best: null as (typeof comparisonRows)[number] | null,
        lowest: null as (typeof comparisonRows)[number] | null,
        thinOrLossCount: 0,
        totalStockProfit: 0,
      };
    }
    const avgMarginPct =
      comparisonRows.reduce((acc, r) => acc + r.metrics.marginPct, 0) / comparisonRows.length;
    let best = comparisonRows[0];
    let lowest = comparisonRows[0];
    let thinOrLossCount = 0;
    let totalStockProfit = 0;

    for (const row of comparisonRows) {
      if (row.metrics.marginPct > best.metrics.marginPct) best = row;
      if (row.metrics.marginPct < lowest.metrics.marginPct) lowest = row;
      if (row.metrics.profit <= 0 || row.metrics.marginPct < 10) thinOrLossCount += 1;
      totalStockProfit += row.stockProfit;
    }

    return { avgMarginPct, best, lowest, thinOrLossCount, totalStockProfit };
  }, [comparisonRows]);

  const simTargetItem = useMemo(
    () => inventory.find((i) => i.id === simItemId) || null,
    [inventory, simItemId]
  );

  const simMetrics = useMemo(
    () => computeUnitMargin(Number(simCost) || 0, Number(simSell) || 0),
    [simCost, simSell]
  );

  const loadItemIntoSimulator = (item: InventoryItem) => {
    setSimItemId(item.id);
    setSimCost(String(item.purchasePrice));
    setSimSell(String(item.sellingPrice));
  };

  const applySimulatorPriceToItem = async () => {
    if (!simTargetItem) return;
    const nextCost = Math.max(0, Number(simCost) || 0);
    const nextSell = Math.max(0, Number(simSell) || 0);
    setSimSaving(true);
    try {
      await updateInventoryItem(simTargetItem.id, {
        batteryName: simTargetItem.batteryName,
        brand: simTargetItem.brand,
        capacityAh: simTargetItem.capacityAh,
        voltage: simTargetItem.voltage,
        purchasePrice: nextCost,
        sellingPrice: nextSell,
        quantity: simTargetItem.quantity,
        minStockAlert: simTargetItem.minStockAlert,
        warrantyDefault: simTargetItem.warrantyDefault,
        notes: simTargetItem.notes,
      });
    } finally {
      setSimSaving(false);
    }
  };

  const activeCardMeta = ENTRY_TYPE_CARDS.find((c) => c.id === activeEntryType) || null;

  return (
    <div className="space-y-6">
      <FeatureUpdateDemo uid={shopProfile?.ownerId} featureId="inventory_fast_stock_v2" />
      {/* Inventory Valuation Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Total Items in Stock</p>
          <p className="text-2xl font-extrabold font-mono-num text-slate-900 mt-1">
            {summary.totalUnits}
          </p>
          <p className="text-xs text-slate-500 mt-1">{inventory.length} shop items tracked</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Purchase Cost Valuation</p>
          <p className="text-2xl font-extrabold font-mono-num text-slate-900 mt-1">
            {formatCurrency(summary.totalPurchaseValue, currency)}
          </p>
          <p className="text-xs text-slate-500 mt-1">Total invested stock cost</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Expected Retail Value</p>
          <p className="text-2xl font-extrabold font-mono-num text-emerald-700 mt-1">
            {formatCurrency(summary.totalSellingValue, currency)}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Profit{' '}
            <span className="font-mono-num font-semibold text-emerald-700">
              {formatCurrency(summary.totalSellingValue - summary.totalPurchaseValue, currency)}
            </span>{' '}
            ·{' '}
            <span className="font-mono-num font-semibold text-slate-700">
              {summary.weightedMarginPct.toFixed(1)}% avg margin
            </span>
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Low / Out of Stock</p>
          <p className="text-2xl font-extrabold font-mono-num text-amber-700 mt-1">
            {summary.lowCount}
          </p>
          <p className="text-xs text-slate-500 mt-1">Items needing restock</p>
        </div>
      </div>

      {/* STEP 1: Choose What Type of Inventory Item to Add (Battery / Tehzab / Terminal / Other) */}
      {entryStep === 'choose' && (
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between gap-4 pb-3 border-b border-slate-100">
            <div>
              <h2 className="text-base font-extrabold text-slate-900 font-display">
                Select What You Want to Add to Inventory
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Choose Battery, Tehzab, Terminal, or Other Shop Item — the dedicated entry form will
                open automatically
              </p>
            </div>
            <button
              type="button"
              onClick={closeEntryPanel}
              className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
              aria-label="Close item selector"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {ENTRY_TYPE_CARDS.map((card) => {
              const Icon = card.icon;
              return (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => selectEntryType(card.id)}
                  className={`group text-left p-4 rounded-xl border border-slate-200 bg-white transition-all cursor-pointer flex flex-col justify-between gap-3 ${card.accentBorder}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div
                      className={`w-10 h-10 rounded-lg ${card.accentBg} ${card.accentText} flex items-center justify-center`}
                    >
                      <Icon className="w-5 h-5" />
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-slate-700 group-hover:translate-x-0.5 transition-all" />
                  </div>
                  <div>
                    <p className="text-sm font-extrabold text-slate-900 font-display">
                      {card.title}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                      {card.subtitle}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* STEP 2: Dedicated Tailored Entry Form for Selected Type */}
      {activeEntryType && activeCardMeta && (
        <form
          onSubmit={handleFormSubmit}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
            <div className="flex items-center gap-3 min-w-0">
              {!editingItem && (
                <button
                  type="button"
                  onClick={() => setEntryStep('choose')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Change Type
                </button>
              )}
              <div
                className={`w-9 h-9 rounded-lg ${activeCardMeta.accentBg} ${activeCardMeta.accentText} flex items-center justify-center shrink-0`}
              >
                <activeCardMeta.icon className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h2 className="text-base font-extrabold text-slate-900 font-display truncate">
                  {editingItem
                    ? `Edit ${activeCardMeta.title} Stock`
                    : `Add ${activeCardMeta.title} to Inventory`}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">{activeCardMeta.subtitle}</p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <div className="hidden md:inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {ENTRY_TYPE_CARDS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => selectEntryType(t.id)}
                    className={`px-2.5 py-1 text-[11px] font-bold rounded-md border transition-colors cursor-pointer ${
                      activeEntryType === t.id
                        ? t.activeTab
                        : 'border-transparent text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {t.title}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={closeEntryPanel}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
                aria-label="Close form"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* =============================================================== */}
          {/* BATTERY DEDICATED ENTRY FORM                                    */}
          {/* =============================================================== */}
          {activeEntryType === 'battery' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="lg:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Battery Model / Name *
                  </label>
                  <InventorySuggestInput
                    required
                    autoFocus
                    value={itemName}
                    onChange={setItemName}
                    inventory={inventory}
                    currency={currency}
                    onSelectItem={(item) => {
                      setItemName(item.batteryName);
                      if (!brand && item.brand) setBrand(item.brand);
                      if (item.capacityAh && item.capacityAh !== '-') setSpecValue(item.capacityAh);
                      if (item.voltage && item.voltage !== '-') setVoltage(item.voltage);
                    }}
                    placeholder="e.g. Phoenix XP-150, AGS GL-110, Osaka CR-185"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Brand / Category <span className="text-slate-400 font-normal">(Optional)</span>
                  </label>
                  <CategorySuggestInput
                    value={brand}
                    onChange={setBrand}
                    categories={savedCategories}
                    placeholder="Type brand or category"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Voltage *
                  </label>
                  <select
                    value={voltage}
                    onChange={(e) => setVoltage(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                  >
                    {BATTERY_VOLTAGE_OPTIONS.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Quick Ah Selector */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Capacity (Ah / Plates) *
                </label>
                <div className="flex flex-wrap items-center gap-1.5 mb-2">
                  {BATTERY_CAPACITY_PRESETS.map((ah) => (
                    <button
                      key={ah}
                      type="button"
                      onClick={() => setSpecValue(ah)}
                      className={`px-3 py-1.5 text-xs font-mono-num font-bold rounded-lg border transition-colors cursor-pointer ${
                        specValue === ah
                          ? 'bg-blue-700 text-white border-blue-700'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                      }`}
                    >
                      {ah} Ah
                    </button>
                  ))}
                  <input
                    type="text"
                    required
                    maxLength={30}
                    value={specValue}
                    onChange={(e) => setSpecValue(e.target.value)}
                    placeholder="Custom Ah"
                    className="w-32 px-3 py-1.5 text-xs font-mono-num bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Purchase Cost / Battery ({currency}) *
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    required
                    value={purchasePrice}
                    onChange={(e) => setPurchasePrice(e.target.value)}
                    placeholder="Ketni per aya"
                    className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Selling Price / Battery ({currency}) *
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    required
                    value={sellingPrice}
                    onChange={(e) => setSellingPrice(e.target.value)}
                    placeholder="Selling rate"
                    className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Quantity in Stock *
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Low Stock Alert Level
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={minStockAlert}
                    onChange={(e) => setMinStockAlert(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Default Warranty
                  </label>
                  <input
                    type="text"
                    maxLength={60}
                    value={warrantyDefault}
                    onChange={(e) => setWarrantyDefault(e.target.value)}
                    placeholder="e.g. 12 Months"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                  />
                </div>

                <div className="sm:col-span-3">
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Supplier / Batch Notes
                  </label>
                  <input
                    type="text"
                    maxLength={300}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Supplier name or batch note (optional)"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                  />
                </div>
              </div>
            </div>
          )}

          {/* =============================================================== */}
          {/* TEHZAB / ACID DEDICATED ENTRY FORM                              */}
          {/* =============================================================== */}
          {activeEntryType === 'tehzab' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div className="lg:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Tehzab / Battery Water Name *
                  </label>
                  <InventorySuggestInput
                    required
                    autoFocus
                    value={itemName}
                    onChange={setItemName}
                    inventory={inventory}
                    currency={currency}
                    onSelectItem={(item) => {
                      setItemName(item.batteryName);
                      if (!brand && item.brand) setBrand(item.brand);
                      if (item.capacityAh && item.capacityAh !== '-') setSpecValue(item.capacityAh);
                    }}
                    placeholder="e.g. Battery Acid (Tehzab), Distilled Water, Gravity Electrolyte"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Category / Brand <span className="text-slate-400 font-normal">(Optional)</span>
                  </label>
                  <CategorySuggestInput
                    value={brand}
                    onChange={setBrand}
                    categories={savedCategories}
                    placeholder="Type category or brand"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-600"
                  />
                </div>
              </div>

              {/* Quick Liter Pack Size Selector */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Bottle / Can Pack Size (Liters) *
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  {TEHZAB_LITER_PRESETS.map((ltr) => (
                    <button
                      key={ltr}
                      type="button"
                      onClick={() => setSpecValue(ltr)}
                      className={`px-3 py-1.5 text-xs font-mono-num font-bold rounded-lg border transition-colors cursor-pointer ${
                        specValue.toLowerCase() === ltr.toLowerCase()
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                      }`}
                    >
                      {ltr}
                    </button>
                  ))}
                  <input
                    type="text"
                    required
                    maxLength={30}
                    value={specValue}
                    onChange={(e) => setSpecValue(e.target.value)}
                    placeholder="e.g. 1.5L, 5L"
                    className="w-32 px-3 py-1.5 text-xs font-mono-num bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:border-emerald-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Purchase Cost / Pack ({currency}) *
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    required
                    value={purchasePrice}
                    onChange={(e) => setPurchasePrice(e.target.value)}
                    placeholder="Ketni per aya"
                    className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Selling Price / Pack ({currency}) *
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    required
                    value={sellingPrice}
                    onChange={(e) => setSellingPrice(e.target.value)}
                    placeholder="Selling rate"
                    className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Bottles / Cans in Stock *
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Low Stock Alert Level
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={minStockAlert}
                    onChange={(e) => setMinStockAlert(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Supplier / Gravity Notes <span className="text-slate-400 font-normal">(Optional)</span>
                </label>
                <input
                  type="text"
                  maxLength={300}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g. Specific gravity 1250, supplier name"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-600"
                />
              </div>
            </div>
          )}

          {/* =============================================================== */}
          {/* TERMINAL DEDICATED ENTRY FORM                                   */}
          {/* =============================================================== */}
          {activeEntryType === 'terminal' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div className="lg:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Terminal Name *
                  </label>
                  <InventorySuggestInput
                    required
                    autoFocus
                    value={itemName}
                    onChange={setItemName}
                    inventory={inventory}
                    currency={currency}
                    onSelectItem={(item) => {
                      setItemName(item.batteryName);
                      if (!brand && item.brand) setBrand(item.brand);
                      if (item.capacityAh && item.capacityAh !== '-') setSpecValue(item.capacityAh);
                    }}
                    placeholder="e.g. Heavy Brass Terminal, Lead Terminal Clamp, Car Terminal Pair"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Category / Brand <span className="text-slate-400 font-normal">(Optional)</span>
                  </label>
                  <CategorySuggestInput
                    value={brand}
                    onChange={setBrand}
                    categories={savedCategories}
                    placeholder="Type category or brand"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                  />
                </div>
              </div>

              {/* Quick Terminal Unit / Pack Selector */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Unit / Pack Type <span className="text-slate-400 font-normal">(Optional)</span>
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  {TERMINAL_UNIT_PRESETS.map((unit) => (
                    <button
                      key={unit}
                      type="button"
                      onClick={() => setSpecValue(unit)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                        specValue.toLowerCase() === unit.toLowerCase()
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                      }`}
                    >
                      {unit}
                    </button>
                  ))}
                  <input
                    type="text"
                    maxLength={30}
                    value={specValue}
                    onChange={(e) => setSpecValue(e.target.value)}
                    placeholder="Custom unit"
                    className="w-36 px-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:border-indigo-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Purchase Cost ({currency}) *
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    required
                    value={purchasePrice}
                    onChange={(e) => setPurchasePrice(e.target.value)}
                    placeholder="Ketni per aya"
                    className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Selling Price ({currency}) *
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    required
                    value={sellingPrice}
                    onChange={(e) => setSellingPrice(e.target.value)}
                    placeholder="Selling rate"
                    className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Quantity in Stock *
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Low Stock Alert Level
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={minStockAlert}
                    onChange={(e) => setMinStockAlert(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Supplier / Notes <span className="text-slate-400 font-normal">(Optional)</span>
                </label>
                <input
                  type="text"
                  maxLength={300}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Supplier or size note (optional)"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                />
              </div>
            </div>
          )}

          {/* =============================================================== */}
          {/* OTHER GENERAL SHOP ITEM FORM                                    */}
          {/* =============================================================== */}
          {activeEntryType === 'other' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="lg:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Shop Item Name *
                </label>
                <InventorySuggestInput
                  required
                  autoFocus
                  value={itemName}
                  onChange={setItemName}
                  inventory={inventory}
                  currency={currency}
                  onSelectItem={(item) => {
                    setItemName(item.batteryName);
                    if (!brand && item.brand) setBrand(item.brand);
                    if (item.capacityAh && item.capacityAh !== '-') setSpecValue(item.capacityAh);
                  }}
                  placeholder="e.g. Copper Cable, Battery Charger, Inverter Wire, Clamp..."
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Category / Brand <span className="text-slate-400 font-normal">(Optional)</span>
                </label>
                <CategorySuggestInput
                  value={brand}
                  onChange={setBrand}
                  categories={savedCategories}
                  placeholder="Type category or brand"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Size / Spec / Unit <span className="text-slate-400 font-normal">(Optional)</span>
                </label>
                <input
                  type="text"
                  maxLength={30}
                  value={specValue}
                  onChange={(e) => setSpecValue(e.target.value)}
                  placeholder="e.g. Meter, Pcs, 10A"
                  className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Purchase Cost / Unit ({currency}) *
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  required
                  value={purchasePrice}
                  onChange={(e) => setPurchasePrice(e.target.value)}
                  placeholder="Ketni per aya"
                  className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Selling Price / Unit ({currency}) *
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  required
                  value={sellingPrice}
                  onChange={(e) => setSellingPrice(e.target.value)}
                  placeholder="Selling rate"
                  className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Quantity in Stock *
                </label>
                <input
                  type="number"
                  min={0}
                  required
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Low Stock Alert Level
                </label>
                <input
                  type="number"
                  min={0}
                  value={minStockAlert}
                  onChange={(e) => setMinStockAlert(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Warranty <span className="text-slate-400 font-normal">(Optional)</span>
                </label>
                <input
                  type="text"
                  maxLength={60}
                  value={warrantyDefault}
                  onChange={(e) => setWarrantyDefault(e.target.value)}
                  placeholder="Optional"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                />
              </div>

              <div className="sm:col-span-3">
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Supplier / Notes <span className="text-slate-400 font-normal">(Optional)</span>
                </label>
                <input
                  type="text"
                  maxLength={300}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Supplier name or item note"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                />
              </div>
            </div>
          )}

          {/* Live Cost vs. Selling Profit Margin Analyzer */}
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-blue-700" />
                <span className="text-xs font-bold text-slate-900">
                  Cost vs. Selling Profit Margin
                </span>
                <span
                  className={`text-[11px] font-bold ${
                    formMargin.status === 'loss'
                      ? 'text-red-700'
                      : formMargin.status === 'low'
                      ? 'text-amber-700'
                      : 'text-emerald-700'
                  }`}
                >
                  · {formMargin.statusLabel}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-slate-500">Quick set margin:</span>
                {TARGET_MARGIN_PRESETS.map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => applyFormTargetMargin(pct)}
                    className="px-2 py-1 text-[11px] font-mono-num font-semibold bg-white text-slate-700 border border-slate-200 hover:border-blue-500 hover:text-blue-700 rounded-md cursor-pointer transition-colors"
                  >
                    +{pct}%
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <p className="text-slate-500">Profit / Unit</p>
                <p
                  className={`font-mono-num text-sm font-extrabold mt-0.5 ${
                    formMargin.profit < 0
                      ? 'text-red-700'
                      : formMargin.profit === 0
                      ? 'text-slate-700'
                      : 'text-emerald-700'
                  }`}
                >
                  {formMargin.profit > 0 ? '+' : ''}
                  {formatCurrency(formMargin.profit, currency)}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Profit Margin</p>
                <p
                  className={`font-mono-num text-sm font-extrabold mt-0.5 ${
                    formMargin.status === 'loss'
                      ? 'text-red-700'
                      : formMargin.status === 'low'
                      ? 'text-amber-700'
                      : 'text-emerald-700'
                  }`}
                >
                  {formMargin.marginPct.toFixed(1)}%
                </p>
              </div>
              <div>
                <p className="text-slate-500">Markup on Cost</p>
                <p className="font-mono-num text-sm font-bold text-slate-800 mt-0.5">
                  {formMargin.markupPct.toFixed(1)}%
                </p>
              </div>
              <div>
                <p className="text-slate-500">Total Stock Profit ({formQtyNum} qty)</p>
                <p
                  className={`font-mono-num text-sm font-bold mt-0.5 ${
                    formMargin.profit < 0 ? 'text-red-700' : 'text-slate-900'
                  }`}
                >
                  {formatCurrency(formMargin.profit * formQtyNum, currency)}
                </p>
              </div>
            </div>

            {/* Proportional Cost vs Profit Bar */}
            {(Number(purchasePrice) > 0 || Number(sellingPrice) > 0) && (
              <div className="space-y-1">
                <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden flex">
                  {formMargin.profit < 0 ? (
                    <div className="h-full w-full bg-red-500" />
                  ) : (
                    <>
                      <div
                        className="h-full bg-slate-500 transition-all"
                        style={{ width: `${formMargin.costSharePct}%` }}
                      />
                      <div
                        className="h-full bg-emerald-600 transition-all"
                        style={{ width: `${formMargin.profitSharePct}%` }}
                      />
                    </>
                  )}
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono-num">
                  <span>Cost {formMargin.costSharePct.toFixed(0)}%</span>
                  <span>
                    {formMargin.profit < 0
                      ? 'Selling price is below purchase cost'
                      : `Profit ${formMargin.profitSharePct.toFixed(0)}%`}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Form Footer */}
          <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={closeEntryPanel}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className={`px-5 py-2 text-xs font-bold text-white rounded-lg disabled:opacity-60 cursor-pointer ${
                activeEntryType === 'tehzab'
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : activeEntryType === 'terminal'
                  ? 'bg-indigo-600 hover:bg-indigo-700'
                  : 'bg-blue-700 hover:bg-blue-800'
              }`}
            >
              {submitting
                ? 'Saving...'
                : editingItem
                ? `Update ${activeCardMeta.title}`
                : `Save ${activeCardMeta.title} to Inventory`}
            </button>
          </div>
        </form>
      )}

      {/* Search & Filter Toolbar + View Mode Switcher (Stock List | Cost vs. Selling Comparison) */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            {/* Primary View Switcher */}
            <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg self-start">
              <button
                type="button"
                onClick={() => setViewMode('stock')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  viewMode === 'stock'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Package className="w-3.5 h-3.5" />
                Stock List ({inventory.length})
              </button>
              <button
                type="button"
                onClick={() => setViewMode('comparison')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  viewMode === 'comparison'
                    ? 'bg-white text-blue-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Scale className="w-3.5 h-3.5" />
                Cost vs. Selling Margin
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 flex-1 lg:justify-end">
              <div className="relative flex-1 min-w-[200px] max-w-sm">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  name="inventory-search-filter"
                  autoComplete="off"
                  spellCheck={false}
                  aria-label="Search inventory"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search item name, brand, Ah, or liter..."
                  className="w-full pl-9 pr-8 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:border-blue-600"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                    className="p-1 text-slate-400 hover:text-slate-700 absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {viewMode === 'stock' && (
                <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg">
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'low', label: 'Low Stock' },
                      { id: 'out', label: 'Out' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setStockFilter(tab.id)}
                      className={`px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        stockFilter === tab.id
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              )}

              <button
                type="button"
                onClick={openTypeChooser}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Add Shop Item
              </button>
            </div>
          </div>

          {/* Dynamic Category Filters — Shown ONLY for categories added by the shopkeeper */}
          {savedCategories.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => setCategoryFilter('')}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors cursor-pointer ${
                  !activeCategoryFilter
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-white'
                }`}
              >
                All Brands
              </button>
              {savedCategories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() =>
                    setCategoryFilter((prev) =>
                      prev.toLowerCase() === cat.toLowerCase() ? '' : cat
                    )
                  }
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors cursor-pointer ${
                    activeCategoryFilter.toLowerCase() === cat.toLowerCase()
                      ? 'bg-blue-700 text-white border-blue-700'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-white'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* ================================================================= */}
        {/* VIEW 1: STANDARD STOCK LIST WITH PROFIT & MARGIN % COLUMN         */}
        {/* ================================================================= */}
        {viewMode === 'stock' ? (
          filteredItems.length === 0 ? (
            <div className="p-12 text-center">
              <p className="text-sm font-bold text-slate-900">
                {inventory.length === 0 ? 'Your shop inventory is empty' : 'No matching items found'}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                {inventory.length === 0
                  ? 'Choose Battery, Tehzab, Terminal, or Other Item to add your first stock record.'
                  : 'Try clearing your search filter.'}
              </p>
              {inventory.length === 0 ? (
                <button
                  type="button"
                  onClick={openTypeChooser}
                  className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add First Shop Item
                </button>
              ) : (
                hasActiveStockFilters && (
                  <button
                    type="button"
                    onClick={clearAllStockFilters}
                    className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    Show All Items ({inventory.length})
                  </button>
                )
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                    <th className="py-3 px-5">Item / Category</th>
                    <th className="py-3 px-4">Size / Spec</th>
                    <th className="py-3 px-4 text-right">Purchase Cost</th>
                    <th className="py-3 px-4 text-right">Selling Price</th>
                    <th className="py-3 px-4 text-right">Profit &amp; Margin</th>
                    <th className="py-3 px-4 text-right">Qty in Stock</th>
                    <th className="py-3 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredItems.map((item) => {
                    const m = computeUnitMargin(item.purchasePrice, item.sellingPrice);
                    const isLow = item.quantity <= item.minStockAlert;
                    const metaParts = [
                      String(item.brand || '').trim(),
                      String(item.warrantyDefault || '').trim(),
                    ].filter(Boolean);
                    return (
                      <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3.5 px-5">
                          <p className="font-semibold text-slate-900">{item.batteryName}</p>
                          {metaParts.length > 0 && (
                            <p className="text-xs text-slate-500">{metaParts.join(' · ')}</p>
                          )}
                        </td>
                        <td className="py-3.5 px-4 font-mono-num text-xs text-slate-700 whitespace-nowrap">
                          {formatItemSpec(item.capacityAh, item.voltage)}
                        </td>
                        <td className="py-3.5 px-4 font-mono-num text-xs text-slate-700 text-right whitespace-nowrap">
                          {formatCurrency(item.purchasePrice, currency)}
                        </td>
                        <td className="py-3.5 px-4 font-mono-num text-xs font-semibold text-slate-900 text-right whitespace-nowrap">
                          {formatCurrency(item.sellingPrice, currency)}
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <p
                            className={`font-mono-num text-xs font-bold ${
                              m.status === 'loss'
                                ? 'text-red-700'
                                : m.status === 'low'
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                            }`}
                          >
                            {m.profit > 0 ? '+' : ''}
                            {formatCurrency(m.profit, currency)}
                          </p>
                          <p
                            className={`font-mono-num text-[11px] font-medium ${
                              m.status === 'loss'
                                ? 'text-red-600'
                                : m.status === 'low'
                                ? 'text-amber-600'
                                : 'text-slate-500'
                            }`}
                          >
                            {m.marginPct.toFixed(1)}% · {m.statusLabel}
                          </p>
                        </td>
                        <td className="py-3.5 px-4 font-mono-num text-xs font-bold text-right whitespace-nowrap">
                          <span
                            className={
                              item.quantity === 0
                                ? 'text-red-700'
                                : isLow
                                ? 'text-amber-700'
                                : 'text-slate-900'
                            }
                          >
                            {item.quantity}
                            {item.quantity === 0
                              ? ' · Out'
                              : isLow
                              ? ' · Low'
                              : ''}
                          </span>
                        </td>
                        <td className="py-3.5 px-5 text-right whitespace-nowrap">
                          {confirmDeleteId === item.id ? (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={async () => {
                                  await deleteInventoryItem(item.id);
                                  setConfirmDeleteId(null);
                                }}
                                className="text-xs font-semibold text-red-700 hover:underline cursor-pointer"
                              >
                                Confirm Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setRestockTarget(item);
                                  setRestockDelta('5');
                                }}
                                title="Add Stock"
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md transition-colors cursor-pointer"
                              >
                                <PackagePlus className="w-3.5 h-3.5" />
                                Restock
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditForm(item)}
                                title="Edit"
                                aria-label="Edit inventory item"
                                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(item.id)}
                                title="Delete"
                                aria-label="Delete inventory item"
                                className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md cursor-pointer"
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
          )
        ) : (
          /* ================================================================= */
          /* VIEW 2: COST VS. SELLING PRICE COMPARISON & PROFIT MARGIN TOOL    */
          /* ================================================================= */
          <div className="p-4 sm:p-5 space-y-5">
            {/* Comparison Summary Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                <p className="text-xs font-medium text-slate-500">Average Profit Margin</p>
                <p className="text-xl font-extrabold font-mono-num text-slate-900 mt-1">
                  {comparisonStats.avgMarginPct.toFixed(1)}%
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Across {comparisonRows.length} compared item{comparisonRows.length === 1 ? '' : 's'}
                </p>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                <p className="text-xs font-medium text-slate-500">Highest Margin Unit</p>
                {comparisonStats.best ? (
                  <>
                    <p className="text-xl font-extrabold font-mono-num text-emerald-700 mt-1">
                      {comparisonStats.best.metrics.marginPct.toFixed(1)}%
                    </p>
                    <p className="text-xs text-slate-600 mt-0.5 truncate">
                      {comparisonStats.best.item.batteryName} (+
                      {formatCurrency(comparisonStats.best.metrics.profit, currency)})
                    </p>
                  </>
                ) : (
                  <p className="text-sm font-semibold text-slate-400 mt-1">—</p>
                )}
              </div>

              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                <p className="text-xs font-medium text-slate-500">Lowest Margin Unit</p>
                {comparisonStats.lowest ? (
                  <>
                    <p
                      className={`text-xl font-extrabold font-mono-num mt-1 ${
                        comparisonStats.lowest.metrics.profit <= 0
                          ? 'text-red-700'
                          : comparisonStats.lowest.metrics.marginPct < 10
                          ? 'text-amber-700'
                          : 'text-slate-900'
                      }`}
                    >
                      {comparisonStats.lowest.metrics.marginPct.toFixed(1)}%
                    </p>
                    <p className="text-xs text-slate-600 mt-0.5 truncate">
                      {comparisonStats.lowest.item.batteryName} (
                      {formatCurrency(comparisonStats.lowest.metrics.profit, currency)})
                    </p>
                  </>
                ) : (
                  <p className="text-sm font-semibold text-slate-400 mt-1">—</p>
                )}
              </div>

              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                <p className="text-xs font-medium text-slate-500">Low Margin / Loss Items</p>
                <p
                  className={`text-xl font-extrabold font-mono-num mt-1 flex items-center gap-1.5 ${
                    comparisonStats.thinOrLossCount > 0 ? 'text-amber-700' : 'text-emerald-700'
                  }`}
                >
                  {comparisonStats.thinOrLossCount > 0 && <AlertTriangle className="w-4 h-4" />}
                  {comparisonStats.thinOrLossCount}
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Stock profit{' '}
                  <span className="font-mono-num font-semibold text-slate-700">
                    {formatCurrency(comparisonStats.totalStockProfit, currency)}
                  </span>
                </p>
              </div>
            </div>

            {/* Interactive Price & Margin What-If Simulator */}
            <div className="p-4 sm:p-5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 font-display">
                    Quick Price &amp; Margin Calculator
                  </h3>
                  <p className="text-xs text-slate-500">
                    Select any battery unit (or type custom prices) to test selling rate and apply it directly
                  </p>
                </div>
                {simTargetItem && (
                  <button
                    type="button"
                    onClick={() => {
                      setSimItemId('');
                      setSimCost('');
                      setSimSell('');
                    }}
                    className="text-xs font-semibold text-slate-500 hover:text-slate-900 cursor-pointer"
                  >
                    Clear Selection
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                <div className="md:col-span-4">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Pick Inventory Unit (Optional)
                  </label>
                  <select
                    value={simItemId}
                    onChange={(e) => {
                      const chosen = inventory.find((i) => i.id === e.target.value);
                      if (chosen) {
                        loadItemIntoSimulator(chosen);
                      } else {
                        setSimItemId('');
                      }
                    }}
                    className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                  >
                    <option value="">Custom Cost / Selling Calculation</option>
                    {inventory.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.batteryName} ({formatItemSpec(i.capacityAh, i.voltage)})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-3">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Purchase Cost ({currency})
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={simCost}
                    onChange={(e) => setSimCost(e.target.value)}
                    placeholder="e.g. 24000"
                    className="w-full h-10 px-3 text-sm font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                  />
                </div>

                <div className="md:col-span-3">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Selling Price ({currency})
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={simSell}
                    onChange={(e) => setSimSell(e.target.value)}
                    placeholder="e.g. 28500"
                    className="w-full h-10 px-3 text-sm font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                  />
                </div>

                <div className="md:col-span-2">
                  {simTargetItem ? (
                    <button
                      type="button"
                      disabled={simSaving}
                      onClick={() => void applySimulatorPriceToItem()}
                      className="w-full h-10 inline-flex items-center justify-center gap-1.5 px-3 text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-60 whitespace-nowrap cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      {simSaving ? 'Saving...' : 'Apply Price'}
                    </button>
                  ) : (
                    <div className="flex items-center gap-1">
                      {[15, 20].map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          onClick={() => {
                            const c = Math.max(0, Number(simCost) || 0);
                            if (c > 0) setSimSell(String(Math.round(c / (1 - pct / 100))));
                          }}
                          className="flex-1 h-10 text-xs font-mono-num font-bold bg-white text-slate-700 border border-slate-300 hover:border-blue-600 hover:text-blue-700 rounded-lg cursor-pointer"
                        >
                          +{pct}%
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {(Number(simCost) > 0 || Number(simSell) > 0) && (
                <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-4 text-xs">
                  <div className="flex flex-wrap items-center gap-5">
                    <div>
                      <span className="text-slate-500">Profit / Unit: </span>
                      <span
                        className={`font-mono-num font-extrabold ${
                          simMetrics.profit < 0 ? 'text-red-700' : 'text-emerald-700'
                        }`}
                      >
                        {simMetrics.profit > 0 ? '+' : ''}
                        {formatCurrency(simMetrics.profit, currency)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500">Margin: </span>
                      <span
                        className={`font-mono-num font-extrabold ${
                          simMetrics.status === 'loss'
                            ? 'text-red-700'
                            : simMetrics.status === 'low'
                            ? 'text-amber-700'
                            : 'text-emerald-700'
                        }`}
                      >
                        {simMetrics.marginPct.toFixed(1)}% ({simMetrics.statusLabel})
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500">Markup: </span>
                      <span className="font-mono-num font-bold text-slate-800">
                        {simMetrics.markupPct.toFixed(1)}%
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className="text-slate-500">Set target:</span>
                    {[10, 15, 20, 25, 30].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => {
                          const c = Math.max(0, Number(simCost) || 0);
                          if (c > 0) setSimSell(String(Math.round(c / (1 - pct / 100))));
                        }}
                        className="px-2 py-1 font-mono-num font-semibold bg-white text-slate-700 border border-slate-200 hover:border-blue-500 hover:text-blue-700 rounded-md cursor-pointer"
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Filter & Sort Bar for Comparison Table */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'battery', label: 'Batteries Only' },
                    { id: 'all', label: 'All Shop Items' },
                    { id: 'tehzab', label: 'Tehzab' },
                    { id: 'terminal', label: 'Terminals' },
                    { id: 'low_margin', label: 'Low Margin (<15%)' },
                  ] as { id: MarginTypeFilter; label: string }[]
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setMarginTypeFilter(f.id)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                      marginTypeFilter === f.id
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <label className="text-xs font-medium text-slate-500 whitespace-nowrap">
                  Sort by:
                </label>
                <select
                  value={marginSort}
                  onChange={(e) => setMarginSort(e.target.value as MarginSortKey)}
                  className="h-9 px-2.5 text-xs font-semibold bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                >
                  <option value="margin_desc">Highest Margin %</option>
                  <option value="margin_asc">Lowest Margin %</option>
                  <option value="profit_desc">Highest Profit / Unit</option>
                  <option value="stock_profit_desc">Highest Total Stock Profit</option>
                </select>
              </div>
            </div>

            {/* Comparison Table */}
            {comparisonRows.length === 0 ? (
              <div className="p-10 text-center border border-slate-200 rounded-xl bg-slate-50/50">
                <p className="text-sm font-bold text-slate-900">
                  No items match this comparison filter
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  Switch to All Shop Items or add new battery stock to compare purchase cost vs. selling price.
                </p>
                {inventory.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setMarginTypeFilter('all');
                      clearAllStockFilters();
                    }}
                    className="mt-3 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    Show All Items ({inventory.length})
                  </button>
                )}
              </div>
            ) : (
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">
                        <th className="py-3 px-4">Battery / Item</th>
                        <th className="py-3 px-3 text-right">Purchase Cost</th>
                        <th className="py-3 px-3 text-right">Selling Price</th>
                        <th className="py-3 px-4 min-w-[150px]">Cost vs. Profit</th>
                        <th className="py-3 px-3 text-right">Profit / Unit</th>
                        <th className="py-3 px-3 text-right">Margin %</th>
                        <th className="py-3 px-3 text-right">Markup %</th>
                        <th className="py-3 px-3 text-right">Stock Profit</th>
                        <th className="py-3 px-4 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {comparisonRows.map(({ item, metrics, stockProfit }) => (
                        <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                          <td className="py-3 px-4">
                            <p className="font-semibold text-slate-900">{item.batteryName}</p>
                            <p className="text-xs text-slate-500 font-mono-num">
                              {formatItemSpec(item.capacityAh, item.voltage)}
                              {item.brand.trim() ? ` · ${item.brand.trim()}` : ''} · {item.quantity}{' '}
                              in stock
                            </p>
                          </td>
                          <td className="py-3 px-3 font-mono-num text-xs text-slate-700 text-right whitespace-nowrap">
                            {formatCurrency(item.purchasePrice, currency)}
                          </td>
                          <td className="py-3 px-3 font-mono-num text-xs font-bold text-slate-900 text-right whitespace-nowrap">
                            {formatCurrency(item.sellingPrice, currency)}
                          </td>
                          <td className="py-3 px-4">
                            <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden flex">
                              {metrics.profit < 0 ? (
                                <div className="h-full w-full bg-red-500" />
                              ) : (
                                <>
                                  <div
                                    className="h-full bg-slate-400"
                                    style={{ width: `${metrics.costSharePct}%` }}
                                  />
                                  <div
                                    className={`h-full ${
                                      metrics.status === 'low' ? 'bg-amber-500' : 'bg-emerald-600'
                                    }`}
                                    style={{ width: `${metrics.profitSharePct}%` }}
                                  />
                                </>
                              )}
                            </div>
                            <p className="text-[10px] font-mono-num text-slate-500 mt-1">
                              {metrics.profit < 0
                                ? 'Selling below cost'
                                : `Cost ${metrics.costSharePct.toFixed(0)}% · Profit ${metrics.profitSharePct.toFixed(0)}%`}
                            </p>
                          </td>
                          <td
                            className={`py-3 px-3 font-mono-num text-xs font-bold text-right whitespace-nowrap ${
                              metrics.status === 'loss'
                                ? 'text-red-700'
                                : metrics.status === 'low'
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                            }`}
                          >
                            {metrics.profit > 0 ? '+' : ''}
                            {formatCurrency(metrics.profit, currency)}
                          </td>
                          <td className="py-3 px-3 text-right whitespace-nowrap">
                            <span
                              className={`font-mono-num text-xs font-extrabold ${
                                metrics.status === 'loss'
                                  ? 'text-red-700'
                                  : metrics.status === 'low'
                                  ? 'text-amber-700'
                                  : 'text-emerald-700'
                              }`}
                            >
                              {metrics.marginPct.toFixed(1)}%
                            </span>
                            <p className="text-[10px] text-slate-500">{metrics.statusLabel}</p>
                          </td>
                          <td className="py-3 px-3 font-mono-num text-xs text-slate-700 text-right whitespace-nowrap">
                            {metrics.markupPct.toFixed(1)}%
                          </td>
                          <td
                            className={`py-3 px-3 font-mono-num text-xs font-bold text-right whitespace-nowrap ${
                              stockProfit < 0 ? 'text-red-700' : 'text-slate-900'
                            }`}
                          >
                            {formatCurrency(stockProfit, currency)}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => loadItemIntoSimulator(item)}
                              className="px-2.5 py-1 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md transition-colors cursor-pointer"
                            >
                              Adjust Price
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Quick Restock Modal */}
      {restockTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleQuickRestock}
            className="bg-white border border-slate-200 rounded-xl max-w-sm w-full p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Add New Stock</h3>
              <button
                type="button"
                onClick={() => setRestockTarget(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              <span className="font-semibold text-slate-900">{restockTarget.batteryName}</span>{' '}
              currently has <span className="font-mono-num font-bold">{restockTarget.quantity}</span>{' '}
              units in stock.
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Units Received (+)
              </label>
              <input
                type="number"
                min={1}
                required
                autoFocus
                value={restockDelta}
                onChange={(e) => setRestockDelta(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono-num border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRestockTarget(null)}
                className="px-3.5 py-2 text-xs font-semibold text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
              >
                Add to Stock
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
});
