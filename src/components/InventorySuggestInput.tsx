import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Package } from 'lucide-react';
import type { InventoryItem } from '../types/pos';
import { formatCurrency } from '../utils/validation';

interface InventorySuggestInputProps {
  id?: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  value: string;
  onChange: (value: string) => void;
  inventory: InventoryItem[];
  currency?: string;
  selectedId?: string;
  onSelectItem: (item: InventoryItem) => void;
  placeholder?: string;
  required?: boolean;
  autoFocus?: boolean;
  maxLength?: number;
  className?: string;
  showPrice?: boolean;
  showStock?: boolean;
}

/**
 * Universal Inventory Auto-Suggest Input:
 * Strictly suggests ONLY items present in the shopkeeper's own Inventory.
 * Zero hardcoded or pre-existing product/category names.
 */
export const InventorySuggestInput = React.memo(function InventorySuggestInput({
  id,
  inputRef,
  value,
  onChange,
  inventory,
  currency = 'Rs.',
  selectedId = '',
  onSelectItem,
  placeholder = 'Type item name...',
  required = false,
  autoFocus = false,
  maxLength = 120,
  className = '',
  showPrice = true,
  showStock = true,
}: InventorySuggestInputProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const deferredValue = useDeferredValue(value);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const suggestions = useMemo(() => {
    if (inventory.length === 0) return [];
    const q = deferredValue.trim().toLowerCase();
    if (!q) return inventory.slice(0, 8);
    return inventory
      .filter((item) => {
        const name = String(item.batteryName || '').toLowerCase();
        const itemBrand = String(item.brand || '').toLowerCase();
        const cap = String(item.capacityAh || '');
        return (
          name.includes(q) ||
          itemBrand.includes(q) ||
          (cap !== '-' && cap.toLowerCase().includes(q))
        );
      })
      .slice(0, 8);
  }, [inventory, deferredValue]);

  useEffect(() => {
    setActiveIndex(-1);
  }, [deferredValue, open]);

  const handlePick = (item: InventoryItem) => {
    onSelectItem(item);
    setOpen(false);
    setActiveIndex(-1);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open || suggestions.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
    } else if (e.key === 'Enter' && activeIndex >= 0 && activeIndex < suggestions.length) {
      e.preventDefault();
      handlePick(suggestions[activeIndex]);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  const formatItemMeta = (item: InventoryItem) => {
    const parts: string[] = [];
    const brandText = String(item.brand || '').trim();
    if (brandText) parts.push(brandText);
    const cleanSpec = String(item.capacityAh || '').trim();
    if (cleanSpec && cleanSpec !== '-') {
      parts.push(/^\d+(\.\d+)?$/.test(cleanSpec) ? `${cleanSpec} Ah` : cleanSpec);
    }
    if (showStock) parts.push(`Stock: ${Number(item.quantity) || 0}`);
    const warrantyText = String(item.warrantyDefault || '').trim();
    if (warrantyText) parts.push(warrantyText);
    return parts.join(' · ');
  };

  return (
    <div className="relative" ref={boxRef}>
      <input
        ref={inputRef}
        id={id}
        type="text"
        required={required}
        autoFocus={autoFocus}
        autoComplete="off"
        maxLength={maxLength}
        value={value}
        onFocus={() => {
          if (inventory.length > 0) setOpen(true);
        }}
        onChange={(e) => {
          onChange(e.target.value);
          if (inventory.length > 0) setOpen(true);
        }}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        className={className}
      />

      {open && suggestions.length > 0 && (
        <div className="absolute left-0 right-0 top-[calc(100%+4px)] z-30 bg-white border border-slate-200 rounded-lg shadow-lg max-h-56 overflow-y-auto divide-y divide-slate-100">
          <div className="px-3 py-1.5 bg-slate-50 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-500">
            <span className="inline-flex items-center gap-1">
              <Package className="w-3 h-3 text-blue-600" />
              From Your Inventory
            </span>
            <span className="font-mono-num">{suggestions.length}</span>
          </div>
          {suggestions.map((item, idx) => {
            const isPicked = selectedId === item.id;
            const isHighlighted = idx === activeIndex;
            const metaLine = formatItemMeta(item);
            return (
              <button
                key={item.id}
                type="button"
                onMouseDown={(ev) => {
                  ev.preventDefault();
                  handlePick(item);
                }}
                className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                  isHighlighted
                    ? 'bg-blue-50'
                    : isPicked
                    ? 'bg-blue-50/70'
                    : 'hover:bg-slate-50'
                }`}
              >
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-900 truncate flex items-center gap-1.5">
                    {isPicked && <Check className="w-3.5 h-3.5 text-blue-700 shrink-0" />}
                    <span>{item.batteryName}</span>
                  </p>
                  {metaLine && (
                    <p className="text-[11px] text-slate-500 truncate">{metaLine}</p>
                  )}
                </div>
                {showPrice && item.sellingPrice > 0 && (
                  <span className="text-xs font-mono-num font-bold text-blue-700 whitespace-nowrap shrink-0">
                    {formatCurrency(item.sellingPrice, currency)}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
});

interface CategorySuggestInputProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  categories: string[];
  placeholder?: string;
  maxLength?: number;
  className?: string;
}

/**
 * Dynamic Shop-Only Category/Brand Auto-Suggest Input:
 * Suggests ONLY categories/brands previously added by the shopkeeper in Inventory.
 * Never displays hardcoded or pre-existing categories.
 */
export const CategorySuggestInput = React.memo(function CategorySuggestInput({
  id,
  value,
  onChange,
  categories,
  placeholder = 'Enter brand or category',
  maxLength = 80,
  className = '',
}: CategorySuggestInputProps) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const matches = useMemo(() => {
    if (categories.length === 0) return [];
    const q = value.trim().toLowerCase();
    if (!q) return categories.slice(0, 8);
    return categories
      .filter((c) => c.toLowerCase().includes(q) && c.toLowerCase() !== q)
      .slice(0, 8);
  }, [categories, value]);

  return (
    <div className="relative" ref={boxRef}>
      <input
        id={id}
        type="text"
        autoComplete="off"
        maxLength={maxLength}
        value={value}
        onFocus={() => {
          if (categories.length > 0) setOpen(true);
        }}
        onChange={(e) => {
          onChange(e.target.value);
          if (categories.length > 0) setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false);
        }}
        placeholder={placeholder}
        className={className}
      />

      {open && matches.length > 0 && (
        <div className="absolute left-0 right-0 top-[calc(100%+4px)] z-30 bg-white border border-slate-200 rounded-lg shadow-lg max-h-44 overflow-y-auto divide-y divide-slate-100">
          {matches.map((cat) => (
            <button
              key={cat}
              type="button"
              onMouseDown={(ev) => {
                ev.preventDefault();
                onChange(cat);
                setOpen(false);
              }}
              className="w-full px-3 py-2 text-left text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
            >
              {cat}
            </button>
          ))}
        </div>
      )}
    </div>
  );
});
