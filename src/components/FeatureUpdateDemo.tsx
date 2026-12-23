import React, { useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Play,
  Pause,
  ChevronLeft,
  ChevronRight,
  Check,
  X,
  ArrowRight,
  BookOpen,
  Package,
  BarChart3,
} from 'lucide-react';

export type FeatureDemoId = 'khata_ledger_v2' | 'inventory_fast_stock_v2' | 'dashboard_live_summary_v2';

const DEMO_SEEN_PREFIX = 'al_makka_demo_seen_v1_';
const SCENE_DURATION_MS = 4200;

function getDemoStorageKey(uid: string | null | undefined, featureId: FeatureDemoId): string {
  const safeUid = (uid || 'local').replace(/[^a-zA-Z0-9_-]/g, '');
  return `${DEMO_SEEN_PREFIX}${safeUid}_${featureId}`;
}

export function isFeatureDemoSeen(uid: string | null | undefined, featureId: FeatureDemoId): boolean {
  try {
    return localStorage.getItem(getDemoStorageKey(uid, featureId)) === '1';
  } catch {
    return false;
  }
}

export function markFeatureDemoSeen(uid: string | null | undefined, featureId: FeatureDemoId): void {
  try {
    localStorage.setItem(getDemoStorageKey(uid, featureId), '1');
  } catch {
    // Ignore storage errors silently
  }
}

export function resetAllFeatureDemos(): number {
  let cleared = 0;
  try {
    const keys = Object.keys(localStorage).filter((k) => k.startsWith(DEMO_SEEN_PREFIX));
    for (const key of keys) {
      localStorage.removeItem(key);
      cleared += 1;
    }
  } catch {
    // Ignore storage errors silently
  }
  return cleared;
}

interface DemoScene {
  id: string;
  stepLabel: string;
  title: string;
  caption: string;
  visual: React.ReactNode;
}

function buildScenes(featureId: FeatureDemoId): {
  heading: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  accentClass: string;
  barClass: string;
  scenes: DemoScene[];
} {
  if (featureId === 'khata_ledger_v2') {
    return {
      heading: 'New Update: Customer Khata Ledger',
      subtitle: 'Quick 12-second guide · Shown once for this update',
      icon: BookOpen,
      accentClass: 'text-blue-700 bg-blue-50',
      barClass: 'bg-blue-700',
      scenes: [
        {
          id: 'khata-1',
          stepLabel: 'Step 1 of 3',
          title: 'Remaining bill amount saves to Khata automatically',
          caption: 'Enter a partial payment on any Battery, Tehzab, or Charging bill. The unpaid balance is routed straight into the customer ledger.',
          visual: (
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between text-slate-500">
                <span>Battery Sale Bill</span>
                <span className="font-mono tabular-nums">Rs. 20,000</span>
              </div>
              <div className="flex items-center justify-between text-emerald-700 font-semibold">
                <span>Received Now</span>
                <span className="font-mono tabular-nums">Rs. 15,000</span>
              </div>
              <div className="h-px bg-slate-200" />
              <motion.div
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
                className="flex items-center justify-between font-bold text-amber-700"
              >
                <span className="inline-flex items-center gap-1.5">
                  Auto-added to Khata
                  <ArrowRight className="w-3.5 h-3.5" />
                </span>
                <span className="font-mono tabular-nums">Rs. 5,000 Due</span>
              </motion.div>
            </div>
          ),
        },
        {
          id: 'khata-2',
          stepLabel: 'Step 2 of 3',
          title: 'Every customer’s pending bills stay grouped together',
          caption: 'Open the Customers tab to see each person’s combined balance, mobile number, and full bill-by-bill breakdown in one place.',
          visual: (
            <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 text-xs">
              <div className="px-4 py-2.5 flex items-center justify-between">
                <div>
                  <p className="font-bold text-slate-900">Muhammad Ali</p>
                  <p className="text-[11px] text-slate-500">2 open bills · Battery &amp; Tehzab</p>
                </div>
                <span className="font-mono tabular-nums font-bold text-amber-700">Rs. 5,600</span>
              </div>
              <motion.div
                initial={{ opacity: 0, x: -8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.35, delay: 0.15, ease: [0.16, 1, 0.3, 1] }}
                className="px-4 py-2 bg-slate-50 flex items-center justify-between text-[11px] text-slate-600"
              >
                <span>Phoenix XP-150 · Remaining</span>
                <span className="font-mono tabular-nums font-semibold">Rs. 5,000</span>
              </motion.div>
              <motion.div
                initial={{ opacity: 0, x: -8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.35, delay: 0.3, ease: [0.16, 1, 0.3, 1] }}
                className="px-4 py-2 bg-slate-50 flex items-center justify-between text-[11px] text-slate-600"
              >
                <span>Acid 1.5L · Remaining</span>
                <span className="font-mono tabular-nums font-semibold">Rs. 600</span>
              </motion.div>
            </div>
          ),
        },
        {
          id: 'khata-3',
          stepLabel: 'Step 3 of 3',
          title: 'Receive partial payments or clear bills in one click',
          caption: 'When the customer pays later, open their entry, record cash/bank/scrap payment, and the bill status switches to Cleared automatically.',
          visual: (
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-700">Payment Received</span>
                <span className="font-mono tabular-nums font-bold text-slate-900">Rs. 5,000 · Cash</span>
              </div>
              <motion.div
                initial={{ scale: 0.96, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ duration: 0.35, delay: 0.15, ease: [0.16, 1, 0.3, 1] }}
                className="flex items-center justify-between bg-emerald-50 text-emerald-800 rounded-md px-3 py-2 font-bold"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5" />
                  Bill Cleared
                </span>
                <span className="font-mono tabular-nums">Remaining: Rs. 0</span>
              </motion.div>
            </div>
          ),
        },
      ],
    };
  }

  if (featureId === 'inventory_fast_stock_v2') {
    return {
      heading: 'New Update: Faster Inventory & Instant Top Sorting',
      subtitle: 'Quick 12-second guide · Shown once for this update',
      icon: Package,
      accentClass: 'text-emerald-700 bg-emerald-50',
      barClass: 'bg-emerald-600',
      scenes: [
        {
          id: 'inv-1',
          stepLabel: 'Step 1 of 3',
          title: 'Dedicated forms for Battery, Tehzab, Terminal & Other items',
          caption: 'Choose the stock category first, enter purchase cost and selling rate, and check live profit margin before saving.',
          visual: (
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div className="bg-slate-50 rounded-md px-3 py-2">
                  <p className="text-[11px] text-slate-500">Purchase Cost</p>
                  <p className="font-mono tabular-nums font-bold text-slate-900">Rs. 24,000</p>
                </div>
                <div className="bg-slate-50 rounded-md px-3 py-2">
                  <p className="text-[11px] text-slate-500">Selling Price</p>
                  <p className="font-mono tabular-nums font-bold text-emerald-700">Rs. 28,500</p>
                </div>
              </div>
              <motion.div
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.35 }}
                className="flex items-center justify-between pt-1 text-[11px] font-semibold text-emerald-700"
              >
                <span>Profit per unit</span>
                <span className="font-mono tabular-nums">+Rs. 4,500 · 15.8% Margin</span>
              </motion.div>
            </div>
          ),
        },
        {
          id: 'inv-2',
          stepLabel: 'Step 2 of 3',
          title: 'New items stay pinned at the top after refresh',
          caption: 'Active filters auto-reset when adding new stock, and items save directly to local cache and cloud so refreshes never hide them.',
          visual: (
            <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 text-xs">
              <motion.div
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.35 }}
                className="px-4 py-2.5 bg-blue-50/60 flex items-center justify-between"
              >
                <div>
                  <p className="font-bold text-slate-900">Phoenix XP-150</p>
                  <p className="text-[11px] text-blue-700">Just added · Pinned at top</p>
                </div>
                <span className="font-mono tabular-nums font-bold text-slate-900">Qty: 8</span>
              </motion.div>
              <div className="px-4 py-2 flex items-center justify-between text-slate-500">
                <span>AGS GL-110</span>
                <span className="font-mono tabular-nums">Qty: 5</span>
              </div>
            </div>
          ),
        },
        {
          id: 'inv-3',
          stepLabel: 'Step 3 of 3',
          title: 'Compare cost vs. selling margin across every item',
          caption: 'Switch to the Margin tab to see all Batteries, Tehzab, Terminals, and Accessories together and adjust selling rates directly.',
          visual: (
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-600 font-medium">All Shop Items Compared</span>
                <span className="font-mono tabular-nums font-bold text-slate-900">Avg 18.4%</span>
              </div>
              <div className="h-2.5 rounded-full bg-slate-200 overflow-hidden flex">
                <motion.div
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
                  style={{ originX: 0, width: '81.6%' }}
                  className="bg-slate-500 h-full"
                />
                <motion.div
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  transition={{ duration: 0.5, delay: 0.15, ease: [0.16, 1, 0.3, 1] }}
                  style={{ originX: 0, width: '18.4%' }}
                  className="bg-emerald-600 h-full"
                />
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono tabular-nums">
                <span>Cost 81.6%</span>
                <span className="text-emerald-700 font-semibold">Profit 18.4%</span>
              </div>
            </div>
          ),
        },
      ],
    };
  }

  return {
    heading: 'New Update: Complete Shop Summary Dashboard',
    subtitle: 'Quick 12-second guide · Shown once for this update',
    icon: BarChart3,
    accentClass: 'text-indigo-700 bg-indigo-50',
    barClass: 'bg-indigo-600',
    scenes: [
      {
        id: 'dash-1',
        stepLabel: 'Step 1 of 3',
        title: 'Switch between Daily, Weekly, Monthly, and Custom dates',
        caption: 'Review exact revenue, net profit, expenses, and customer Khata balance for any single day or date range.',
        visual: (
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3 text-xs">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
              <span className="px-2.5 py-1 bg-white rounded text-slate-900 font-semibold">Daily</span>
              <span className="px-2.5 py-1 text-slate-500">Weekly</span>
              <span className="px-2.5 py-1 text-slate-500">Monthly</span>
            </div>
            <motion.div
              initial={{ opacity: 0, y: 5 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35 }}
              className="grid grid-cols-3 gap-2"
            >
              <div className="bg-slate-50 rounded p-2">
                <p className="text-[10px] text-slate-500">Sales</p>
                <p className="font-mono tabular-nums font-bold text-slate-900">Rs. 84,500</p>
              </div>
              <div className="bg-slate-50 rounded p-2">
                <p className="text-[10px] text-slate-500">Profit</p>
                <p className="font-mono tabular-nums font-bold text-emerald-700">Rs. 14,200</p>
              </div>
              <div className="bg-slate-50 rounded p-2">
                <p className="text-[10px] text-slate-500">Khata Due</p>
                <p className="font-mono tabular-nums font-bold text-amber-700">Rs. 5,000</p>
              </div>
            </motion.div>
          </div>
        ),
      },
      {
        id: 'dash-2',
        stepLabel: 'Step 2 of 3',
        title: 'Track every shop stream in one unified breakdown',
        caption: 'Battery sales, Tehzab, Charging tickets, Terminals, Returns, and Expenses all update live from one database.',
        visual: (
          <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 text-xs">
            <div className="px-4 py-2 flex items-center justify-between">
              <span className="text-slate-700 font-medium">Battery Sales</span>
              <span className="font-mono tabular-nums font-bold text-slate-900">68%</span>
            </div>
            <div className="px-4 py-2 flex items-center justify-between">
              <span className="text-slate-700 font-medium">Charging &amp; Tehzab</span>
              <span className="font-mono tabular-nums font-bold text-slate-900">24%</span>
            </div>
            <div className="px-4 py-2 flex items-center justify-between">
              <span className="text-slate-700 font-medium">Terminals &amp; Other</span>
              <span className="font-mono tabular-nums font-bold text-slate-900">8%</span>
            </div>
          </div>
        ),
      },
      {
        id: 'dash-3',
        stepLabel: 'Step 3 of 3',
        title: 'Inspect day-by-day and hourly activity logs',
        caption: 'Spot peak billing hours and jump straight to any bill, customer ledger, or low-stock item with a single click.',
        visual: (
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2 text-xs">
            <p className="font-semibold text-slate-800">Today’s Activity Timeline</p>
            <div className="flex items-end gap-2 h-12 pt-1">
              {[35, 65, 90, 55, 80, 45].map((h, i) => (
                <motion.div
                  key={i}
                  initial={{ scaleY: 0 }}
                  animate={{ scaleY: 1 }}
                  transition={{ duration: 0.35, delay: i * 0.06, ease: [0.16, 1, 0.3, 1] }}
                  style={{ originY: 1, height: `${h}%` }}
                  className="flex-1 bg-indigo-600/85 rounded-t"
                />
              ))}
            </div>
            <div className="flex justify-between text-[10px] text-slate-500 font-mono tabular-nums">
              <span>9 AM</span>
              <span>12 PM</span>
              <span>3 PM</span>
              <span>6 PM</span>
            </div>
          </div>
        ),
      },
    ],
  };
}

interface FeatureUpdateDemoProps {
  uid: string | null | undefined;
  featureId: FeatureDemoId;
}

export function FeatureUpdateDemo({ uid, featureId }: FeatureUpdateDemoProps) {
  const [dismissed, setDismissed] = useState<boolean>(() => isFeatureDemoSeen(uid, featureId));
  const [activeIndex, setActiveIndex] = useState(0);
  const [playing, setPlaying] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
    return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  const config = useMemo(() => buildScenes(featureId), [featureId]);
  const scenes = config.scenes;
  const Icon = config.icon;

  // Keep seen-state synced when switching account UID
  useEffect(() => {
    setDismissed(isFeatureDemoSeen(uid, featureId));
  }, [uid, featureId]);

  useEffect(() => {
    if (dismissed || !playing) return;
    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % scenes.length);
    }, SCENE_DURATION_MS);
    return () => window.clearInterval(timer);
  }, [dismissed, playing, scenes.length]);

  if (dismissed) return null;

  const scene = scenes[activeIndex] || scenes[0];

  const handleDismiss = () => {
    markFeatureDemoSeen(uid, featureId);
    setDismissed(true);
  };

  return (
    <section
      aria-label={config.heading}
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Clean top bar */}
      <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className={`w-9 h-9 rounded-lg ${config.accentClass} flex items-center justify-center shrink-0`}>
            <Icon className="w-4.5 h-4.5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900 font-display truncate">
              {config.heading}
            </h2>
            <p className="text-xs text-slate-500 truncate">{config.subtitle}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Close update walkthrough"
          className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Animated video-like demo stage */}
      <div className="p-5 bg-slate-50/70 grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
        <div className="lg:col-span-6 space-y-2">
          <p className="text-xs font-semibold text-slate-500">
            {scene.stepLabel}
          </p>
          <AnimatePresence mode="wait">
            <motion.div
              key={scene.id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2 }}
              className="space-y-1.5"
            >
              <h3 className="text-base font-extrabold text-slate-900 font-display">
                {scene.title}
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed max-w-xl">
                {scene.caption}
              </p>
            </motion.div>
          </AnimatePresence>
        </div>

        <div className="lg:col-span-6">
          <AnimatePresence mode="wait">
            <motion.div
              key={scene.id}
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.98 }}
              transition={{ duration: 0.22 }}
            >
              {scene.visual}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      {/* Playback controls + clickable step progress bar */}
      <div className="px-5 py-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPlaying((p) => !p)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {playing ? 'Pause' : 'Play'}
          </button>

          <button
            type="button"
            onClick={() => setActiveIndex((prev) => (prev - 1 + scenes.length) % scenes.length)}
            aria-label="Previous step"
            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-1.5">
            {scenes.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setActiveIndex(idx)}
                aria-label={`Go to step ${idx + 1}`}
                className={`h-1.5 rounded-full transition-all cursor-pointer ${
                  idx === activeIndex ? `w-7 ${config.barClass}` : 'w-2.5 bg-slate-300 hover:bg-slate-400'
                }`}
              />
            ))}
          </div>

          <button
            type="button"
            onClick={() => setActiveIndex((prev) => (prev + 1) % scenes.length)}
            aria-label="Next step"
            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <button
          type="button"
          onClick={handleDismiss}
          className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap cursor-pointer"
        >
          <Check className="w-3.5 h-3.5" />
          Got It
        </button>
      </div>
    </section>
  );
}
