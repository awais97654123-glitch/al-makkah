import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Barcode,
  Plus,
  Printer,
  Download,
  Pencil,
  Trash2,
  X,
  Search,
  Check,
  RefreshCw,
  LayoutGrid,
  List,
} from 'lucide-react';
import { useShop } from '../context/ShopContext';
import type {
  InventoryItem,
  ShopBarcodeCategory,
  ShopBarcodeItem,
  TehzabProductType,
} from '../types/pos';
import {
  BARCODE_CATEGORY_META,
  encodeCode128B,
  renderBarcodeStickerPng,
  suggestBarcodeCode,
} from '../utils/barcode128';
import { formatCurrency, sanitizeBarcodeCode } from '../utils/validation';
import { InventorySuggestInput } from './InventorySuggestInput';

const CATEGORY_TABS: { id: ShopBarcodeCategory; label: string }[] = [
  { id: 'charging', label: 'Charging' },
  { id: 'tehzab', label: 'Tehzab' },
  { id: 'terminal', label: 'Terminal' },
  { id: 'selling', label: 'Battery Sale' },
];

const CHARGING_SIZE_PRESETS = ['50 Ah', '75 Ah', '100 Ah', '120 Ah', '150 Ah', '180 Ah', '200 Ah', '230 Ah', '250 Ah'];
const TEHZAB_LITER_PRESETS = [
  { label: '0.5L', num: 0.5 },
  { label: '1L', num: 1 },
  { label: '1.5L', num: 1.5 },
  { label: '2L', num: 2 },
  { label: '3L', num: 3 },
  { label: '5L', num: 5 },
  { label: '10L', num: 10 },
  { label: '20L', num: 20 },
];
const TERMINAL_SPEC_PRESETS = ['Pair', 'Piece', 'Set', 'Heavy Pair'];
const WARRANTY_PRESETS = ['No Warranty', '6 Months', '12 Months', '18 Months', '24 Months'];

const BARCODE_SHEET_STYLE_ID = 'al-makka-barcode-sheet-page-style';

export const Code128Svg = React.memo(function Code128Svg({
  code,
  height = 46,
  className = 'w-full',
}: {
  code: string;
  height?: number;
  className?: string;
}) {
  const encoded = useMemo(() => encodeCode128B(code), [code]);
  return (
    <svg
      viewBox={`0 0 ${encoded.totalModules} ${height}`}
      preserveAspectRatio="none"
      className={className}
      style={{ height: `${height}px` }}
      role="img"
      aria-label={`Barcode ${code}`}
    >
      <rect x={0} y={0} width={encoded.totalModules} height={height} fill="#FFFFFF" />
      {encoded.bars.map((bar, idx) => (
        <rect key={idx} x={bar.x} y={0} width={bar.w} height={height} fill="#000000" />
      ))}
    </svg>
  );
});

export const ShopBarcodeManager = React.memo(function ShopBarcodeManager() {
  const {
    shopProfile,
    inventory,
    barcodeItems,
    createBarcodeItem,
    updateBarcodeItem,
    deleteBarcodeItem,
    notify,
  } = useShop();

  const shopName = shopProfile?.shopName || 'Al Makka Battery';
  const currency = shopProfile?.currency || 'Rs.';

  // Collapsible generator form (auto-open only if no barcodes exist yet)
  const [formOpen, setFormOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'cards' | 'list'>('cards');
  const formPanelRef = useRef<HTMLFormElement | null>(null);

  // Generator Form State
  const [editingId, setEditingId] = useState<string | null>(null);
  const [category, setCategory] = useState<ShopBarcodeCategory>('charging');
  const [label, setLabel] = useState('');
  const [spec, setSpec] = useState('200 Ah');
  const [price, setPrice] = useState('');
  const [code, setCode] = useState('');
  const [codeManuallyEdited, setCodeManuallyEdited] = useState(false);
  const [litersNumeric, setLitersNumeric] = useState(1.5);
  const [tehzabProductType, setTehzabProductType] = useState<TehzabProductType>('tehzab');
  const [warranty, setWarranty] = useState('12 Months');
  const [inventoryItemId, setInventoryItemId] = useState('');
  const [unitCost, setUnitCost] = useState(0);
  const [saving, setSaving] = useState(false);

  // Saved Catalog Filter & Actions
  const [filterCat, setFilterCat] = useState<'all' | ShopBarcodeCategory>('all');
  const [searchText, setSearchText] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Printable Sheet State
  const [printSheetItems, setPrintSheetItems] = useState<ShopBarcodeItem[] | null>(null);

  const existingCodes = useMemo(() => barcodeItems.map((b) => b.code), [barcodeItems]);
  const isGeneratorVisible = formOpen || editingId !== null || barcodeItems.length === 0;

  // Auto-suggest crisp unique barcode code whenever user enters item details (unless manually edited)
  useEffect(() => {
    if (editingId || codeManuallyEdited) return;
    const suggested = suggestBarcodeCode(category, label, spec, existingCodes);
    setCode(suggested);
  }, [category, label, spec, editingId, codeManuallyEdited, existingCodes]);

  const switchCategory = useCallback((nextCat: ShopBarcodeCategory) => {
    setCategory(nextCat);
    setEditingId(null);
    setCodeManuallyEdited(false);
    setInventoryItemId('');
    setUnitCost(0);
    setLabel('');
    setPrice('');
    if (nextCat === 'charging') {
      setSpec('200 Ah');
    } else if (nextCat === 'tehzab') {
      setSpec('1.5L');
      setLitersNumeric(1.5);
      setTehzabProductType('tehzab');
    } else if (nextCat === 'terminal') {
      setSpec('Pair');
    } else {
      setSpec('150 Ah');
      setWarranty('12 Months');
    }
  }, []);

  const resetForm = useCallback(
    (closeAfter = false) => {
      setEditingId(null);
      setCodeManuallyEdited(false);
      setLabel('');
      setPrice('');
      setInventoryItemId('');
      setUnitCost(0);
      if (category === 'charging') setSpec('200 Ah');
      else if (category === 'tehzab') {
        setSpec('1.5L');
        setLitersNumeric(1.5);
      } else if (category === 'terminal') setSpec('Pair');
      else {
        setSpec('150 Ah');
        setWarranty('12 Months');
      }
      if (closeAfter) setFormOpen(false);
    },
    [category]
  );

  const handlePickInventory = useCallback(
    (item: InventoryItem) => {
      setInventoryItemId(item.id);
      setLabel(item.batteryName);
      if (item.capacityAh && item.capacityAh !== '-') {
        const capText = /^\d+(\.\d+)?$/.test(item.capacityAh.trim())
          ? `${item.capacityAh.trim()} Ah`
          : item.capacityAh.trim();
        setSpec(capText);
        if (category === 'tehzab') {
          const parsed = Number(item.capacityAh.replace(/[^0-9.]/g, ''));
          if (parsed > 0) setLitersNumeric(parsed);
        }
      }
      if (item.sellingPrice > 0) {
        setPrice(String(item.sellingPrice));
      }
      setUnitCost(item.purchasePrice || 0);
      if (item.warrantyDefault) {
        setWarranty(item.warrantyDefault);
      }
    },
    [category]
  );

  const handleStartEdit = useCallback((item: ShopBarcodeItem) => {
    setEditingId(item.id);
    setFormOpen(true);
    setCategory(item.category);
    setLabel(item.label);
    setSpec(item.spec);
    setPrice(String(item.price));
    setCode(item.code);
    setCodeManuallyEdited(true);
    setLitersNumeric(item.litersNumeric || 1);
    setTehzabProductType(item.tehzabProductType || 'tehzab');
    setWarranty(item.warranty || 'No Warranty');
    setInventoryItemId(item.inventoryItemId || '');
    setUnitCost(item.unitCost || 0);
    requestAnimationFrame(() => {
      formPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }, []);

  const handleSaveBarcode = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanLabel = label.trim();
    const numericPrice = Math.max(0, Number(price) || 0);
    const cleanCode = sanitizeBarcodeCode(code);

    if (!cleanLabel) {
      notify('error', 'Please enter a name for this barcode item.');
      return;
    }
    if (cleanCode.length < 2) {
      notify('error', 'Barcode code must be at least 2 letters or numbers.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        code: cleanCode,
        category,
        label: cleanLabel,
        price: numericPrice,
        spec: spec.trim(),
        litersNumeric: category === 'tehzab' ? litersNumeric : 0,
        tehzabProductType: category === 'tehzab' ? tehzabProductType : ('tehzab' as TehzabProductType),
        warranty: category === 'selling' ? warranty.trim() : '',
        inventoryItemId: category === 'selling' ? inventoryItemId : '',
        unitCost: category === 'selling' ? unitCost : 0,
      };
      if (editingId) {
        await updateBarcodeItem(editingId, payload);
        resetForm(true);
      } else {
        await createBarcodeItem(payload);
        resetForm(false);
      }
    } catch {
      // Error toast already shown in ShopContext
    } finally {
      setSaving(false);
    }
  };

  // Instant 1D Barcode PNG Sticker Download
  const handleDownloadStickerPng = useCallback(
    (item: ShopBarcodeItem) => {
      const dataUrl = renderBarcodeStickerPng(item, shopName, currency);
      if (dataUrl) {
        const link = document.createElement('a');
        link.href = dataUrl;
        link.download = `${item.code}-${item.label.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        notify('success', `Downloaded 1D barcode sticker PNG for ${item.label}.`);
      }
    },
    [shopName, currency, notify]
  );

  // Clean Printable Sticker Sheet via dedicated portal (no window.open)
  const triggerPrintSheet = useCallback((itemsToPrint: ShopBarcodeItem[]) => {
    if (itemsToPrint.length === 0) return;
    let styleEl = document.getElementById(BARCODE_SHEET_STYLE_ID) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = BARCODE_SHEET_STYLE_ID;
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = `@media print { @page { size: A4 portrait; margin: 8mm; } }`;
    setPrintSheetItems(itemsToPrint);
  }, []);

  useEffect(() => {
    if (!printSheetItems || printSheetItems.length === 0) return;
    let cleanedUp = false;
    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      setPrintSheetItems(null);
      document.getElementById(BARCODE_SHEET_STYLE_ID)?.remove();
    };
    const raf = requestAnimationFrame(() => {
      window.addEventListener('afterprint', cleanup, { once: true });
      window.print();
      window.setTimeout(cleanup, 60000);
    });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('afterprint', cleanup);
    };
  }, [printSheetItems]);

  const filteredBarcodes = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return barcodeItems.filter((item) => {
      if (filterCat !== 'all' && item.category !== filterCat) return false;
      if (!q) return true;
      return (
        item.code.toLowerCase().includes(q) ||
        item.label.toLowerCase().includes(q) ||
        item.spec.toLowerCase().includes(q)
      );
    });
  }, [barcodeItems, filterCat, searchText]);

  const countsByCategory = useMemo(() => {
    const counts = { all: barcodeItems.length, charging: 0, tehzab: 0, terminal: 0, selling: 0 };
    for (const item of barcodeItems) {
      counts[item.category] += 1;
    }
    return counts;
  }, [barcodeItems]);

  const previewCode = sanitizeBarcodeCode(code) || 'BC-PREVIEW';
  const previewPrice = Math.max(0, Number(price) || 0);
  const inputCls =
    'w-full h-10 px-3 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600';

  return (
    <div className="space-y-5">
      {/* Clean Top Bar */}
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
            <Barcode className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h3 className="text-base font-bold text-slate-900 font-display leading-tight">
              Shop Barcodes
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 font-mono-num">
              {barcodeItems.length === 0
                ? 'Create stickers for Charging, Tehzab, Terminals & Batteries'
                : `${barcodeItems.length} saved barcode${barcodeItems.length === 1 ? '' : 's'} ready to scan & print`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {barcodeItems.length > 0 && (
            <button
              type="button"
              onClick={() =>
                triggerPrintSheet(filteredBarcodes.length > 0 ? filteredBarcodes : barcodeItems)
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Sheet ({filteredBarcodes.length})
            </button>
          )}

          {barcodeItems.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (isGeneratorVisible) {
                  resetForm(true);
                } else {
                  setFormOpen(true);
                }
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                isGeneratorVisible
                  ? 'text-slate-700 bg-slate-100 hover:bg-slate-200'
                  : 'text-white bg-blue-700 hover:bg-blue-800'
              }`}
            >
              {isGeneratorVisible ? (
                <>
                  <X className="w-3.5 h-3.5" />
                  Close Form
                </>
              ) : (
                <>
                  <Plus className="w-3.5 h-3.5" />
                  New Barcode
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Collapsible Clean Generator Form */}
      {isGeneratorVisible && (
        <form
          ref={formPanelRef}
          onSubmit={handleSaveBarcode}
          className="bg-white border border-slate-200 rounded-xl p-5 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-slate-100">
            <div>
              <h4 className="text-sm font-bold text-slate-900">
                {editingId ? `Edit Barcode · ${code}` : 'Create New Barcode'}
              </h4>
              <p className="text-xs text-slate-500 mt-0.5">
                Choose a category, enter item name &amp; rate, then save.
              </p>
            </div>

            {/* Clean Segmented Category Tabs */}
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {CATEGORY_TABS.map((tab) => {
                const active = category === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => switchCategory(tab.id)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-white text-blue-700 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Form Fields */}
            <div className="lg:col-span-7 space-y-4">
              {/* Quick Size Presets */}
              {category === 'charging' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                    Quick Battery Size
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {CHARGING_SIZE_PRESETS.map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => {
                          setSpec(sz);
                          if (!label.trim() || label.endsWith('Charging')) {
                            setLabel(`${sz} Battery Charging`);
                          }
                        }}
                        className={`px-2.5 py-1 text-xs font-mono-num font-semibold rounded-md border transition-colors cursor-pointer ${
                          spec === sz
                            ? 'bg-blue-700 text-white border-blue-700'
                            : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        {sz}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {category === 'tehzab' && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                      Bottle Size
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {TEHZAB_LITER_PRESETS.map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => {
                            setSpec(preset.label);
                            setLitersNumeric(preset.num);
                            if (
                              !label.trim() ||
                              /^(0\.5|1|1\.5|2|3|5|10|20)L\s/i.test(label)
                            ) {
                              const typeName =
                                tehzabProductType === 'distilled_water'
                                  ? 'Distilled Water'
                                  : tehzabProductType === 'electrolyte'
                                  ? 'Electrolyte'
                                  : 'Tehzab';
                              setLabel(`${preset.label} ${typeName}`);
                            }
                          }}
                          className={`px-2.5 py-1 text-xs font-mono-num font-semibold rounded-md border transition-colors cursor-pointer ${
                            spec === preset.label
                              ? 'bg-blue-700 text-white border-blue-700'
                              : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                    {(
                      [
                        { id: 'tehzab', label: 'Tehzab' },
                        { id: 'distilled_water', label: 'Distilled Water' },
                        { id: 'electrolyte', label: 'Electrolyte' },
                      ] as const
                    ).map((pt) => (
                      <button
                        key={pt.id}
                        type="button"
                        onClick={() => setTehzabProductType(pt.id)}
                        className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                          tehzabProductType === pt.id
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {pt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {category === 'terminal' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                    Unit Type
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {TERMINAL_SPEC_PRESETS.map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setSpec(p)}
                        className={`px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors cursor-pointer ${
                          spec === p
                            ? 'bg-blue-700 text-white border-blue-700'
                            : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* 4 Essential Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
                <div className="sm:col-span-7">
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Item Name *
                  </label>
                  {category === 'charging' ? (
                    <input
                      type="text"
                      required
                      maxLength={120}
                      value={label}
                      onChange={(e) => setLabel(e.target.value)}
                      placeholder="e.g. 200 Ah Battery Charging"
                      className={inputCls}
                    />
                  ) : (
                    <InventorySuggestInput
                      required
                      value={label}
                      onChange={(val) => {
                        setLabel(val);
                        if (category === 'selling') {
                          setInventoryItemId('');
                          setUnitCost(0);
                        }
                      }}
                      inventory={inventory}
                      currency={currency}
                      selectedId={inventoryItemId}
                      onSelectItem={handlePickInventory}
                      placeholder={
                        category === 'tehzab'
                          ? 'e.g. 1.5L Tehzab'
                          : category === 'terminal'
                          ? 'e.g. Brass Heavy Terminal'
                          : 'Search battery from inventory...'
                      }
                      className={inputCls}
                    />
                  )}
                </div>

                <div className="sm:col-span-5">
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Price ({currency}) *
                  </label>
                  <input
                    type="number"
                    required
                    min={0}
                    step="any"
                    value={price}
                    onChange={(e) => setPrice(e.target.value)}
                    placeholder={category === 'charging' ? '500' : '200'}
                    className={`${inputCls} font-mono-num font-bold`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
                <div className="sm:col-span-4">
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    {category === 'tehzab'
                      ? 'Liters'
                      : category === 'terminal'
                      ? 'Unit'
                      : 'Size (Ah)'}
                  </label>
                  <input
                    type="text"
                    maxLength={40}
                    value={spec}
                    onChange={(e) => {
                      setSpec(e.target.value);
                      if (category === 'tehzab') {
                        const parsed = Number(e.target.value.replace(/[^0-9.]/g, ''));
                        if (parsed > 0) setLitersNumeric(parsed);
                      }
                    }}
                    placeholder={category === 'tehzab' ? '1.5L' : '200 Ah'}
                    className={`${inputCls} font-mono-num`}
                  />
                </div>

                <div className="sm:col-span-8">
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-semibold text-slate-700">
                      Barcode Code *
                    </label>
                    {!editingId && (
                      <button
                        type="button"
                        onClick={() => {
                          setCodeManuallyEdited(false);
                          setCode(suggestBarcodeCode(category, label, spec, existingCodes));
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" />
                        Auto
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    required
                    maxLength={40}
                    value={code}
                    onChange={(e) => {
                      setCodeManuallyEdited(true);
                      setCode(sanitizeBarcodeCode(e.target.value));
                    }}
                    placeholder="BC-CHG-200AH"
                    className={`${inputCls} font-mono-num font-bold uppercase`}
                  />
                </div>
              </div>

              {category === 'selling' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                    Warranty
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {WARRANTY_PRESETS.map((w) => (
                      <button
                        key={w}
                        type="button"
                        onClick={() => setWarranty(w)}
                        className={`px-2.5 py-1 text-xs font-semibold rounded-md border cursor-pointer ${
                          warranty === w
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        {w}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="pt-1 flex items-center gap-2.5">
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap cursor-pointer"
                >
                  {editingId ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                  {saving ? 'Saving...' : editingId ? 'Update Barcode' : 'Save Barcode'}
                </button>
                {(editingId || barcodeItems.length > 0) && (
                  <button
                    type="button"
                    onClick={() => resetForm(true)}
                    className="px-4 py-2.5 text-xs font-semibold text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </div>

            {/* Clean Pure 1D Barcode Sticker Preview */}
            <div className="lg:col-span-5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-2">
                1D Barcode Sticker Preview
              </p>
              <div className="bg-white border-2 border-slate-900 rounded-xl p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] font-semibold text-slate-500 truncate">
                      {shopName} · {BARCODE_CATEGORY_META[category].shortLabel}
                    </p>
                    <p className="text-base font-bold text-slate-950 mt-0.5 break-words leading-snug">
                      {label.trim() || 'Item Name'}
                    </p>
                    {spec.trim() && (
                      <p className="text-xs font-mono-num font-semibold text-slate-600 mt-0.5">
                        {spec.trim()}
                      </p>
                    )}
                  </div>
                  <p className="text-lg font-extrabold font-mono-num text-slate-950 whitespace-nowrap shrink-0">
                    {formatCurrency(previewPrice, currency)}
                  </p>
                </div>

                <div className="pt-3 border-t border-slate-200">
                  <Code128Svg code={previewCode} height={56} />
                  <p className="text-center font-mono-num font-bold text-xs text-slate-900 mt-1.5 tracking-widest">
                    {previewCode}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </form>
      )}

      {/* Clean Saved Barcodes Section */}
      {barcodeItems.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          {/* Simple Single-Row Filter & Search Toolbar */}
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
              {(
                [
                  { id: 'all', label: 'All', count: countsByCategory.all },
                  { id: 'charging', label: 'Charging', count: countsByCategory.charging },
                  { id: 'tehzab', label: 'Tehzab', count: countsByCategory.tehzab },
                  { id: 'terminal', label: 'Terminal', count: countsByCategory.terminal },
                  { id: 'selling', label: 'Battery', count: countsByCategory.selling },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterCat(tab.id)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    filterCat === tab.id
                      ? 'bg-white text-blue-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}{' '}
                  <span className="font-mono-num text-[11px] opacity-70">{tab.count}</span>
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <div className="relative flex-1 sm:w-60">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="Search item or code..."
                  className="w-full h-9 pl-9 pr-3 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
                />
              </div>

              <div
                className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg shrink-0"
                role="group"
                aria-label="View layout"
              >
                <button
                  type="button"
                  onClick={() => setViewMode('cards')}
                  aria-label="Card view"
                  className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                    viewMode === 'cards'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <LayoutGrid className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  aria-label="List view"
                  className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                    viewMode === 'list'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <List className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          {filteredBarcodes.length === 0 ? (
            <div className="py-10 border border-dashed border-slate-200 rounded-xl text-center">
              <p className="text-sm font-semibold text-slate-700">No barcodes match this filter</p>
              <button
                type="button"
                onClick={() => {
                  setFilterCat('all');
                  setSearchText('');
                }}
                className="mt-2 text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
              >
                Show all barcodes
              </button>
            </div>
          ) : viewMode === 'cards' ? (
            /* Clean Spacious Cards View */
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredBarcodes.map((item) => {
                const meta = BARCODE_CATEGORY_META[item.category];
                return (
                  <div
                    key={item.id}
                    className="border border-slate-200 rounded-xl p-4 bg-white hover:border-slate-300 transition-colors flex flex-col justify-between gap-3.5"
                  >
                    {/* Top: Item Name + Category/Spec on left, Price prominently on right */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h4 className="text-base font-bold text-slate-900 leading-snug truncate">
                          {item.label}
                        </h4>
                        <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5">
                          <span className={`font-semibold ${meta.toneText}`}>
                            {meta.shortLabel}
                          </span>
                          {item.spec && (
                            <>
                              <span className="text-slate-300">·</span>
                              <span className="font-mono-num text-slate-600">{item.spec}</span>
                            </>
                          )}
                        </p>
                      </div>
                      <p className="text-lg font-extrabold font-mono-num text-slate-950 whitespace-nowrap shrink-0">
                        {formatCurrency(item.price, currency)}
                      </p>
                    </div>

                    {/* Middle: Crisp Full-Width 1D Barcode Strip (Camera & USB Laser Ready) */}
                    <div className="border border-slate-200 rounded-lg px-3.5 py-3 bg-white">
                      <Code128Svg code={item.code} height={54} />
                      <p className="text-center font-mono-num text-xs font-bold text-slate-900 mt-1.5 tracking-widest truncate">
                        {item.code}
                      </p>
                    </div>

                    {/* Footer: Clean Single-Line Actions */}
                    <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                      {confirmDeleteId === item.id ? (
                        <div className="w-full flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-red-700">
                            Delete this barcode?
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={async () => {
                                await deleteBarcodeItem(item.id);
                                setConfirmDeleteId(null);
                              }}
                              className="px-2.5 py-1 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded-md whitespace-nowrap cursor-pointer"
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2.5 py-1 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => triggerPrintSheet([item])}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                            >
                              <Printer className="w-3.5 h-3.5" />
                              Print
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownloadStickerPng(item)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" />
                              PNG
                            </button>
                          </div>

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleStartEdit(item)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:text-blue-700 hover:bg-blue-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(item.id)}
                              aria-label="Delete barcode"
                              className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            /* Ultra-Clean Compact List View */
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    <th className="py-2.5 px-3.5">Item</th>
                    <th className="py-2.5 px-3">Size</th>
                    <th className="py-2.5 px-3 text-right">Price</th>
                    <th className="py-2.5 px-3">Barcode</th>
                    <th className="py-2.5 px-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredBarcodes.map((item) => {
                    const meta = BARCODE_CATEGORY_META[item.category];
                    return (
                      <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3 px-3.5">
                          <p className="font-bold text-slate-900 leading-snug">{item.label}</p>
                          <p className={`text-[11px] font-semibold mt-0.5 ${meta.toneText}`}>
                            {meta.shortLabel}
                          </p>
                        </td>
                        <td className="py-3 px-3 font-mono-num text-xs text-slate-600 whitespace-nowrap">
                          {item.spec || '—'}
                        </td>
                        <td className="py-3 px-3 text-right font-mono-num font-bold text-slate-950 whitespace-nowrap">
                          {formatCurrency(item.price, currency)}
                        </td>
                        <td className="py-3 px-3">
                          <div className="w-36">
                            <Code128Svg code={item.code} height={24} />
                            <p className="text-[11px] font-mono-num font-semibold text-slate-700 mt-0.5 truncate">
                              {item.code}
                            </p>
                          </div>
                        </td>
                        <td className="py-3 px-3.5 text-right whitespace-nowrap">
                          {confirmDeleteId === item.id ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={async () => {
                                  await deleteBarcodeItem(item.id);
                                  setConfirmDeleteId(null);
                                }}
                                className="px-2.5 py-1 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded-md cursor-pointer"
                              >
                                Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-2 py-1 text-xs font-semibold text-slate-600 bg-slate-100 rounded-md cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => triggerPrintSheet([item])}
                                title="Print sticker"
                                className="p-1.5 text-blue-700 hover:bg-blue-50 rounded-md cursor-pointer"
                              >
                                <Printer className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDownloadStickerPng(item)}
                                title="Download PNG"
                                className="p-1.5 text-slate-600 hover:bg-slate-100 rounded-md cursor-pointer"
                              >
                                <Download className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleStartEdit(item)}
                                title="Edit barcode"
                                className="p-1.5 text-slate-600 hover:text-blue-700 hover:bg-blue-50 rounded-md cursor-pointer"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(item.id)}
                                title="Delete barcode"
                                className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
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
          )}
        </div>
      )}

      {/* Dedicated A4 Printable Pure 1D Barcode Sticker Sheet Portal */}
      {printSheetItems &&
        printSheetItems.length > 0 &&
        createPortal(
          <div id="barcode-sheet-print-portal" aria-hidden="true">
            <div className="mb-3 pb-2 border-b-2 border-black flex items-baseline justify-between">
              <h1 className="text-lg font-black uppercase tracking-wide">{shopName} — SHOP BARCODES</h1>
              <span className="text-xs font-mono-num font-bold">
                {printSheetItems.length} Label{printSheetItems.length === 1 ? '' : 's'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-3.5">
              {printSheetItems.map((item) => (
                <div
                  key={item.id}
                  className="barcode-sticker-card border-2 border-black p-3.5 bg-white flex flex-col justify-between gap-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-[9px] font-bold uppercase tracking-wider">
                        {shopName} · {BARCODE_CATEGORY_META[item.category].shortLabel}
                      </p>
                      <p className="text-sm font-black leading-tight mt-0.5 break-words">
                        {item.label}
                      </p>
                      {item.spec && (
                        <p className="text-xs font-mono-num font-bold mt-0.5">{item.spec}</p>
                      )}
                    </div>
                    <p className="text-base font-black font-mono-num whitespace-nowrap shrink-0">
                      {formatCurrency(item.price, currency)}
                    </p>
                  </div>
                  <div className="pt-2 border-t border-black">
                    <Code128Svg code={item.code} height={56} />
                    <p className="text-center font-mono-num font-bold text-xs mt-1.5 tracking-widest">
                      {item.code}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
});
