import { useMemo, useState } from 'react';
import {
  BookOpen,
  Search,
  Plus,
  CheckCircle2,
  Banknote,
  Printer,
  Copy,
  Trash2,
  ChevronDown,
  ChevronRight,
  X,
  Phone,
  FileText,
  ArrowUpRight,
  Calendar,
  RefreshCw,
} from 'lucide-react';
import { useShop } from '../context/ShopContext';
import type {
  KhataEntry,
  KhataPaymentMethod,
  KhataSourceType,
  KhataStatus,
  NavPage,
} from '../types/pos';
import {
  formatCurrency,
  formatDateDisplay,
  getTodayDateString,
  exportRowsToCsv,
} from '../utils/validation';
import { FeatureUpdateDemo } from '../components/FeatureUpdateDemo';

interface KhataPageProps {
  onNavigate?: (page: NavPage) => void;
}

interface CustomerGroup {
  key: string;
  customerName: string;
  mobileNumber: string;
  bills: KhataEntry[];
  totalAmount: number;
  paidAmount: number;
  remainingAmount: number;
  openCount: number;
  clearedCount: number;
  lastDate: string;
}

const SOURCE_LABELS: Record<KhataSourceType, string> = {
  battery: 'Battery Sale',
  tehzab: 'Tehzab',
  charging: 'Charging',
  manual: 'Manual Khata',
};

const METHOD_LABELS: Record<KhataPaymentMethod, string> = {
  cash: 'Cash',
  bank: 'Bank',
  scrap: 'Scrap',
  other: 'Other',
};

function makeCustomerKey(entry: Pick<KhataEntry, 'customerName' | 'mobileNumber'>): string {
  return `${String(entry.customerName || '').trim().toLowerCase().replace(/\s+/g, ' ')}|${String(entry.mobileNumber || '').replace(/\D/g, '')}`;
}

export function KhataPage({ onNavigate }: KhataPageProps) {
  const {
    shopProfile,
    khataEntries,
    createKhataEntry,
    recordKhataPayment,
    clearKhataEntry,
    settleCustomerKhata,
    deleteKhataEntry,
    syncUnpaidBillsToKhata,
    notify,
  } = useShop();

  const currency = shopProfile?.currency || 'Rs.';
  const shopName = shopProfile?.shopName || 'Al Makka Battery';

  const [viewMode, setViewMode] = useState<'customers' | 'bills'>('customers');
  const [statusFilter, setStatusFilter] = useState<'open' | 'all' | KhataStatus>('open');
  const [sourceFilter, setSourceFilter] = useState<'all' | KhataSourceType>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedCustomer, setExpandedCustomer] = useState<string | null>(null);

  // Payment modal state (single bill OR customer bulk settle)
  const [payingBill, setPayingBill] = useState<KhataEntry | null>(null);
  const [settlingCustomer, setSettlingCustomer] = useState<CustomerGroup | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<KhataPaymentMethod>('cash');
  const [payDate, setPayDate] = useState(getTodayDateString());
  const [payNote, setPayNote] = useState('');
  const [paySubmitting, setPaySubmitting] = useState(false);

  // Selected bill detail modal
  const [detailBillId, setDetailBillId] = useState<string | null>(null);

  // Manual Khata modal state
  const [manualOpen, setManualOpen] = useState(false);
  const [mCustomer, setMCustomer] = useState('');
  const [mMobile, setMMobile] = useState('');
  const [mSource, setMSource] = useState<KhataSourceType>('manual');
  const [mSummary, setMSummary] = useState('');
  const [mTotal, setMTotal] = useState('');
  const [mPaid, setMPaid] = useState('');
  const [mMethod, setMMethod] = useState<KhataPaymentMethod>('cash');
  const [mDate, setMDate] = useState(getTodayDateString());
  const [mNotes, setMNotes] = useState('');
  const [mSaving, setMSaving] = useState(false);
  const [syncingBills, setSyncingBills] = useState(false);

  // Summary metrics (always from all real records)
  const summary = useMemo(() => {
    let totalDue = 0;
    let totalRecovered = 0;
    let totalBilled = 0;
    let openBills = 0;
    let clearedBills = 0;
    const pendingCustomerKeys = new Set<string>();

    for (const k of khataEntries) {
      totalBilled += Number(k.totalAmount) || 0;
      totalRecovered += Number(k.paidAmount) || 0;
      const rem = Math.max(0, Number(k.remainingAmount) || 0);
      totalDue += rem;
      if (rem > 0) {
        openBills += 1;
        pendingCustomerKeys.add(makeCustomerKey(k));
      } else {
        clearedBills += 1;
      }
    }
    return {
      totalDue,
      totalRecovered,
      totalBilled,
      openBills,
      clearedBills,
      pendingCustomers: pendingCustomerKeys.size,
      totalBills: khataEntries.length,
    };
  }, [khataEntries]);

  const filteredBills = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return khataEntries.filter((k) => {
      if (statusFilter === 'open' && k.remainingAmount <= 0) return false;
      if (
        statusFilter !== 'all' &&
        statusFilter !== 'open' &&
        k.status !== statusFilter
      ) {
        return false;
      }
      if (sourceFilter !== 'all' && k.sourceType !== sourceFilter) return false;
      if (q) {
        const hay = `${k.customerName} ${k.mobileNumber} ${k.receiptNo} ${k.linkedReceiptNo} ${k.itemSummary} ${k.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [khataEntries, statusFilter, sourceFilter, searchQuery]);

  const customerGroups = useMemo<CustomerGroup[]>(() => {
    const map = new Map<string, CustomerGroup>();
    for (const k of filteredBills) {
      const key = makeCustomerKey(k);
      const existing = map.get(key);
      if (existing) {
        existing.bills.push(k);
        existing.totalAmount += k.totalAmount;
        existing.paidAmount += k.paidAmount;
        existing.remainingAmount += Math.max(0, k.remainingAmount);
        if (k.remainingAmount > 0) existing.openCount += 1;
        else existing.clearedCount += 1;
        if (k.billDate > existing.lastDate) existing.lastDate = k.billDate;
        if (!existing.mobileNumber && k.mobileNumber) existing.mobileNumber = k.mobileNumber;
      } else {
        map.set(key, {
          key,
          customerName: k.customerName,
          mobileNumber: k.mobileNumber || '',
          bills: [k],
          totalAmount: k.totalAmount,
          paidAmount: k.paidAmount,
          remainingAmount: Math.max(0, k.remainingAmount),
          openCount: k.remainingAmount > 0 ? 1 : 0,
          clearedCount: k.remainingAmount > 0 ? 0 : 1,
          lastDate: k.billDate,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      if (b.remainingAmount !== a.remainingAmount) return b.remainingAmount - a.remainingAmount;
      return b.lastDate.localeCompare(a.lastDate);
    });
  }, [filteredBills]);

  const detailBill = useMemo(
    () => (detailBillId ? khataEntries.find((k) => k.id === detailBillId) || null : null),
    [detailBillId, khataEntries]
  );

  const openPayModalForBill = (bill: KhataEntry) => {
    setSettlingCustomer(null);
    setPayingBill(bill);
    setPayAmount(String(bill.remainingAmount));
    setPayMethod('cash');
    setPayDate(getTodayDateString());
    setPayNote('');
  };

  const openSettleModalForCustomer = (group: CustomerGroup) => {
    setPayingBill(null);
    setSettlingCustomer(group);
    setPayAmount(String(group.remainingAmount));
    setPayMethod('cash');
    setPayDate(getTodayDateString());
    setPayNote('');
  };

  const closePayModal = () => {
    setPayingBill(null);
    setSettlingCustomer(null);
    setPayAmount('');
    setPayNote('');
    setPayMethod('cash');
    setPayDate(getTodayDateString());
  };

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    const numeric = Number(payAmount);
    if (!Number.isFinite(numeric) || numeric <= 0) {
      notify('error', 'Please enter a valid payment amount.');
      return;
    }
    setPaySubmitting(true);
    try {
      if (payingBill) {
        const updated = await recordKhataPayment({
          khataId: payingBill.id,
          amount: numeric,
          method: payMethod,
          date: payDate,
          note: payNote,
        });
        if (updated && detailBillId === payingBill.id) {
          setDetailBillId(updated.id);
        }
      } else if (settlingCustomer) {
        await settleCustomerKhata({
          customerKey: settlingCustomer.key,
          amount: numeric,
          method: payMethod,
          date: payDate,
          note: payNote,
        });
      }
      closePayModal();
    } finally {
      setPaySubmitting(false);
    }
  };

  const resetManualForm = () => {
    setMCustomer('');
    setMMobile('');
    setMSource('manual');
    setMSummary('');
    setMTotal('');
    setMPaid('');
    setMMethod('cash');
    setMDate(getTodayDateString());
    setMNotes('');
  };

  const handleCreateManual = async (e: React.FormEvent) => {
    e.preventDefault();
    const totalNum = Number(mTotal);
    const paidNum = Number(mPaid) || 0;
    if (!mCustomer.trim()) {
      notify('error', 'Customer name is required.');
      return;
    }
    if (!mSummary.trim()) {
      notify('error', 'Item or bill details are required.');
      return;
    }
    if (!Number.isFinite(totalNum) || totalNum <= 0) {
      notify('error', 'Enter a valid total bill amount.');
      return;
    }
    if (paidNum < 0 || paidNum > totalNum) {
      notify('error', 'Paid amount cannot exceed total bill amount.');
      return;
    }
    setMSaving(true);
    try {
      await createKhataEntry({
        billDate: mDate,
        customerName: mCustomer.trim(),
        mobileNumber: mMobile.trim(),
        sourceType: mSource,
        itemSummary: mSummary.trim(),
        totalAmount: totalNum,
        paidAmount: paidNum,
        initialMethod: mMethod,
        notes: mNotes.trim(),
      });
      notify('success', `Khata bill saved for ${mCustomer.trim()}.`);
      resetManualForm();
      setManualOpen(false);
    } finally {
      setMSaving(false);
    }
  };

  const handleCopyReminder = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify('success', 'WhatsApp reminder message copied! Paste in WhatsApp.');
    } catch {
      notify('info', 'Copy not allowed by browser. Select and copy manually.');
    }
  };

  const buildBillMessage = (b: KhataEntry) =>
    [
      `*${shopName} — Khata Bill*`,
      `Customer: ${b.customerName}`,
      b.mobileNumber ? `Mobile: ${b.mobileNumber}` : null,
      `Bill #: ${b.linkedReceiptNo || b.receiptNo}`,
      `Date: ${formatDateDisplay(b.billDate)}`,
      `Category: ${SOURCE_LABELS[b.sourceType]}`,
      `Item: ${b.itemSummary}`,
      `Total: ${formatCurrency(b.totalAmount, currency)}`,
      `Paid: ${formatCurrency(b.paidAmount, currency)}`,
      `Remaining Due: ${formatCurrency(b.remainingAmount, currency)}`,
      `Status: ${b.remainingAmount <= 0 ? 'CLEARED' : 'PENDING'}`,
    ]
      .filter(Boolean)
      .join('\n');

  const buildCustomerMessage = (g: CustomerGroup) =>
    [
      `*${shopName} — Khata Statement*`,
      `Customer: ${g.customerName}`,
      g.mobileNumber ? `Mobile: ${g.mobileNumber}` : null,
      `Open Bills: ${g.openCount}`,
      `Total Billed: ${formatCurrency(g.totalAmount, currency)}`,
      `Total Paid: ${formatCurrency(g.paidAmount, currency)}`,
      `*Remaining Balance: ${formatCurrency(g.remainingAmount, currency)}*`,
      '',
      ...g.bills
        .filter((b) => b.remainingAmount > 0)
        .slice(0, 10)
        .map(
          (b) =>
            `• ${formatDateDisplay(b.billDate)} | ${b.itemSummary} | Due: ${formatCurrency(b.remainingAmount, currency)}`
        ),
    ]
      .filter((line) => line !== null)
      .join('\n');

  const handleExportCsv = () => {
    exportRowsToCsv(
      `khata-ledger-${getTodayDateString()}.csv`,
      [
        'Khata Receipt',
        'Linked Bill',
        'Date',
        'Customer',
        'Mobile',
        'Category',
        'Items',
        'Total',
        'Paid',
        'Remaining',
        'Status',
        'Cleared Date',
      ],
      filteredBills.map((k) => [
        k.receiptNo,
        k.linkedReceiptNo || '-',
        k.billDate,
        k.customerName,
        k.mobileNumber || '-',
        SOURCE_LABELS[k.sourceType],
        k.itemSummary,
        k.totalAmount,
        k.paidAmount,
        k.remainingAmount,
        k.status.toUpperCase(),
        k.clearedDate || '-',
      ])
    );
  };

  return (
    <div className="space-y-5">
      <FeatureUpdateDemo uid={shopProfile?.ownerId} featureId="khata_ledger_v2" />
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 tracking-tight flex items-center gap-2.5">
            <BookOpen className="w-6 h-6 text-blue-700" />
            <span>Khata Ledger</span>
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Customer udhar &amp; pending bill balances from Battery, Tehzab, and Charging — synced live across devices.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={syncingBills}
            onClick={async () => {
              setSyncingBills(true);
              try {
                await syncUnpaidBillsToKhata({ silent: false });
              } finally {
                setSyncingBills(false);
              }
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 text-xs font-semibold hover:bg-amber-100 transition-colors cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingBills ? 'animate-spin' : ''}`} />
            <span>{syncingBills ? 'Syncing...' : 'Sync Unpaid Bills'}</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 transition-colors cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 transition-colors cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print</span>
          </button>
          <button
            type="button"
            onClick={() => {
              resetManualForm();
              setManualOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>New Khata Entry</span>
          </button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Total Pending Udhar
          </p>
          <p className="font-mono-num tabular-nums text-2xl font-bold text-rose-700 mt-1.5">
            {formatCurrency(summary.totalDue, currency)}
          </p>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            {summary.openBills} open bill{summary.openBills === 1 ? '' : 's'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Total Recovered
          </p>
          <p className="font-mono-num tabular-nums text-2xl font-bold text-emerald-700 mt-1.5">
            {formatCurrency(summary.totalRecovered, currency)}
          </p>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            of {formatCurrency(summary.totalBilled, currency)} billed
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Pending Customers
          </p>
          <p className="font-mono-num tabular-nums text-2xl font-bold text-slate-900 mt-1.5">
            {summary.pendingCustomers}
          </p>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            accounts with balance due
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Cleared Bills
          </p>
          <p className="font-mono-num tabular-nums text-2xl font-bold text-slate-900 mt-1.5">
            {summary.clearedBills}
          </p>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            {summary.totalBills} total ledger bills
          </p>
        </div>
      </div>

      {/* Filters & Controls */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-col lg:flex-row lg:items-center gap-3">
        <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 border border-slate-200 self-start">
          <button
            type="button"
            onClick={() => setViewMode('customers')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
              viewMode === 'customers'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            By Customer
          </button>
          <button
            type="button"
            onClick={() => setViewMode('bills')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
              viewMode === 'bills'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            All Bills
          </button>
        </div>

        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search customer, mobile, bill #, or item..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'open' | 'all' | KhataStatus)}
            aria-label="Filter by payment status"
            className="px-3 py-2 text-xs font-semibold border border-slate-200 rounded-lg bg-white text-slate-700 focus:outline-none focus:border-blue-600"
          >
            <option value="open">Open / Pending Only</option>
            <option value="all">All Statuses</option>
            <option value="pending">Unpaid (Pending)</option>
            <option value="partial">Partial Paid</option>
            <option value="cleared">Cleared</option>
          </select>

          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value as 'all' | KhataSourceType)}
            aria-label="Filter by bill category"
            className="px-3 py-2 text-xs font-semibold border border-slate-200 rounded-lg bg-white text-slate-700 focus:outline-none focus:border-blue-600"
          >
            <option value="all">All Categories</option>
            <option value="battery">Battery Sales</option>
            <option value="tehzab">Tehzab</option>
            <option value="charging">Charging</option>
            <option value="manual">Manual Khata</option>
          </select>
        </div>
      </div>

      {/* Main Ledger View */}
      {filteredBills.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <BookOpen className="w-9 h-9 text-slate-300 mx-auto mb-2.5" />
          <p className="text-sm font-semibold text-slate-800">No Khata records found</p>
          <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
            {statusFilter === 'open' && khataEntries.length > 0
              ? 'All bills are cleared! Switch status filter to "All Statuses" to review cleared accounts.'
              : 'When a customer pays partially on Battery, Tehzab, or Charging, the remaining balance appears here automatically.'}
          </p>
          {onNavigate && (
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => onNavigate('selling')}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Battery Selling <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('tehzab')}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Tehzab <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('charging')}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Charging <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      ) : viewMode === 'customers' ? (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200 overflow-hidden">
          {customerGroups.map((group) => {
            const isExpanded = expandedCustomer === group.key;
            return (
              <div key={group.key}>
                <div className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors">
                  <button
                    type="button"
                    onClick={() => setExpandedCustomer(isExpanded ? null : group.key)}
                    className="flex items-start gap-3 text-left flex-1 min-w-0 cursor-pointer"
                  >
                    <span className="mt-1 text-slate-400 shrink-0">
                      {isExpanded ? (
                        <ChevronDown className="w-4 h-4" />
                      ) : (
                        <ChevronRight className="w-4 h-4" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                        <span className="font-display font-bold text-slate-900 text-base truncate">
                          {group.customerName}
                        </span>
                        {group.mobileNumber && (
                          <span className="text-xs text-slate-500 font-mono-num inline-flex items-center gap-1">
                            <Phone className="w-3 h-3" />
                            {group.mobileNumber}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {group.bills.length} bill{group.bills.length === 1 ? '' : 's'}
                        {' · '}
                        {group.openCount > 0 ? `${group.openCount} open` : 'All cleared'}
                        {' · '}
                        Last {formatDateDisplay(group.lastDate)}
                      </p>
                    </div>
                  </button>

                  <div className="flex flex-wrap items-center justify-between md:justify-end gap-4 pl-7 md:pl-0">
                    <div className="text-left md:text-right">
                      <p className="text-[11px] font-medium text-slate-500">
                        Paid {formatCurrency(group.paidAmount, currency)} / {formatCurrency(group.totalAmount, currency)}
                      </p>
                      <p
                        className={`font-mono-num tabular-nums text-base font-bold ${
                          group.remainingAmount > 0 ? 'text-rose-700' : 'text-emerald-700'
                        }`}
                      >
                        {group.remainingAmount > 0
                          ? `Due ${formatCurrency(group.remainingAmount, currency)}`
                          : 'Cleared'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 print:hidden">
                      <button
                        type="button"
                        onClick={() => handleCopyReminder(buildCustomerMessage(group))}
                        title="Copy WhatsApp Statement"
                        className="p-2 rounded-lg border border-slate-200 text-slate-600 hover:text-emerald-700 hover:border-emerald-200 hover:bg-emerald-50 transition-colors cursor-pointer"
                      >
                        <Copy className="w-4 h-4" />
                      </button>
                      {group.remainingAmount > 0 && (
                        <button
                          type="button"
                          onClick={() => openSettleModalForCustomer(group)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition-colors cursor-pointer"
                        >
                          <Banknote className="w-3.5 h-3.5" />
                          <span>Receive Pay</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {isExpanded && (
                  <div className="bg-slate-50/80 border-t border-slate-200 overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                          <th className="py-2.5 pl-11 pr-3 font-semibold">Bill # / Date</th>
                          <th className="py-2.5 px-3 font-semibold">Category &amp; Details</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Total</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Paid</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Remaining</th>
                          <th className="py-2.5 pl-3 pr-4 font-semibold text-right print:hidden">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/80">
                        {group.bills.map((bill) => (
                          <tr key={bill.id} className="hover:bg-white/80">
                            <td className="py-2.5 pl-11 pr-3 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => setDetailBillId(bill.id)}
                                className="font-mono-num font-semibold text-blue-700 hover:underline cursor-pointer"
                              >
                                {bill.linkedReceiptNo || bill.receiptNo}
                              </button>
                              <div className="text-[11px] text-slate-500">
                                {formatDateDisplay(bill.billDate)}
                              </div>
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-medium text-slate-800">{bill.itemSummary}</div>
                              <div className="text-[11px] text-slate-500">
                                {SOURCE_LABELS[bill.sourceType]}
                                {' · '}
                                {bill.status === 'cleared'
                                  ? `Cleared ${bill.clearedDate ? formatDateDisplay(bill.clearedDate) : ''}`
                                  : bill.status === 'partial'
                                    ? 'Partial Paid'
                                    : 'Unpaid'}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-num tabular-nums text-slate-700 whitespace-nowrap">
                              {formatCurrency(bill.totalAmount, currency)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-num tabular-nums text-emerald-700 whitespace-nowrap">
                              {formatCurrency(bill.paidAmount, currency)}
                            </td>
                            <td
                              className={`py-2.5 px-3 text-right font-mono-num tabular-nums font-bold whitespace-nowrap ${
                                bill.remainingAmount > 0 ? 'text-rose-700' : 'text-slate-400'
                              }`}
                            >
                              {formatCurrency(bill.remainingAmount, currency)}
                            </td>
                            <td className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap print:hidden">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setDetailBillId(bill.id)}
                                  className="px-2.5 py-1 rounded-md border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 cursor-pointer"
                                >
                                  Open Bill
                                </button>
                                {bill.remainingAmount > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => openPayModalForBill(bill)}
                                    className="px-2.5 py-1 rounded-md bg-emerald-700 text-white font-semibold hover:bg-emerald-800 cursor-pointer"
                                  >
                                    Pay
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4 font-semibold">Bill # / Date</th>
                <th className="py-3 px-3 font-semibold">Customer</th>
                <th className="py-3 px-3 font-semibold">Category &amp; Item</th>
                <th className="py-3 px-3 font-semibold text-right">Total</th>
                <th className="py-3 px-3 font-semibold text-right">Paid</th>
                <th className="py-3 px-3 font-semibold text-right">Remaining</th>
                <th className="py-3 px-3 font-semibold">Status</th>
                <th className="py-3 px-4 font-semibold text-right print:hidden">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredBills.map((bill) => (
                <tr key={bill.id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-4 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => setDetailBillId(bill.id)}
                      className="font-mono-num font-bold text-blue-700 hover:underline cursor-pointer"
                    >
                      {bill.linkedReceiptNo || bill.receiptNo}
                    </button>
                    <div className="text-[11px] text-slate-500">
                      {formatDateDisplay(bill.billDate)}
                    </div>
                  </td>
                  <td className="py-3 px-3">
                    <div className="font-semibold text-slate-900">{bill.customerName}</div>
                    {bill.mobileNumber && (
                      <div className="text-[11px] text-slate-500 font-mono-num">
                        {bill.mobileNumber}
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-3 max-w-[260px]">
                    <div className="font-medium text-slate-800 truncate">{bill.itemSummary}</div>
                    <div className="text-[11px] text-slate-500">
                      {SOURCE_LABELS[bill.sourceType]}
                    </div>
                  </td>
                  <td className="py-3 px-3 text-right font-mono-num tabular-nums whitespace-nowrap text-slate-700">
                    {formatCurrency(bill.totalAmount, currency)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono-num tabular-nums whitespace-nowrap text-emerald-700">
                    {formatCurrency(bill.paidAmount, currency)}
                  </td>
                  <td
                    className={`py-3 px-3 text-right font-mono-num tabular-nums whitespace-nowrap font-bold ${
                      bill.remainingAmount > 0 ? 'text-rose-700' : 'text-slate-400'
                    }`}
                  >
                    {formatCurrency(bill.remainingAmount, currency)}
                  </td>
                  <td className="py-3 px-3 whitespace-nowrap">
                    <span
                      className={`font-semibold ${
                        bill.status === 'cleared'
                          ? 'text-emerald-700'
                          : bill.status === 'partial'
                            ? 'text-amber-700'
                            : 'text-rose-700'
                      }`}
                    >
                      {bill.status === 'cleared'
                        ? 'Cleared'
                        : bill.status === 'partial'
                          ? 'Partial'
                          : 'Pending'}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap print:hidden">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setDetailBillId(bill.id)}
                        className="px-2.5 py-1 rounded-md border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 cursor-pointer"
                      >
                        Open
                      </button>
                      {bill.remainingAmount > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={() => openPayModalForBill(bill)}
                            className="px-2.5 py-1 rounded-md bg-emerald-700 text-white font-semibold hover:bg-emerald-800 cursor-pointer"
                          >
                            Pay
                          </button>
                          <button
                            type="button"
                            onClick={() => void clearKhataEntry(bill.id)}
                            title="Mark Full Remaining Paid"
                            className="p-1.5 rounded-md border border-emerald-200 text-emerald-700 hover:bg-emerald-50 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => handleCopyReminder(buildBillMessage(bill))}
                        title="Copy WhatsApp message"
                        className="p-1.5 rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteKhataEntry(bill.id)}
                        title="Delete Khata entry"
                        className="p-1.5 rounded-md border border-slate-200 text-slate-500 hover:text-rose-700 hover:border-rose-200 hover:bg-rose-50 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Formatted Khata Bill Detail Modal */}
      {detailBill && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto shadow-xl">
            <div className="flex items-start justify-between p-5 border-b border-slate-200">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  {shopName} · {SOURCE_LABELS[detailBill.sourceType]}
                </p>
                <h2 className="font-display text-lg font-bold text-slate-900 mt-0.5">
                  Bill {detailBill.linkedReceiptNo || detailBill.receiptNo}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Khata Ref {detailBill.receiptNo} · {formatDateDisplay(detailBill.billDate)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailBillId(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="flex items-center justify-between text-sm">
                <div>
                  <p className="font-bold text-slate-900">{detailBill.customerName}</p>
                  {detailBill.mobileNumber && (
                    <p className="text-xs text-slate-500 font-mono-num">{detailBill.mobileNumber}</p>
                  )}
                </div>
                <span
                  className={`text-xs font-bold uppercase tracking-wide ${
                    detailBill.status === 'cleared'
                      ? 'text-emerald-700'
                      : detailBill.status === 'partial'
                        ? 'text-amber-700'
                        : 'text-rose-700'
                  }`}
                >
                  {detailBill.status === 'cleared'
                    ? 'BILL CLEARED'
                    : detailBill.status === 'partial'
                      ? 'PARTIAL PAID'
                      : 'PAYMENT DUE'}
                </span>
              </div>

              <div className="border-t border-b border-slate-200 py-3">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                  Bill Item / Description
                </p>
                <p className="text-sm font-medium text-slate-900">{detailBill.itemSummary}</p>
                {detailBill.notes && (
                  <p className="text-xs text-slate-500 mt-1">{detailBill.notes}</p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-center bg-slate-50 border border-slate-200 rounded-xl p-3">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Total Bill
                  </p>
                  <p className="font-mono-num tabular-nums text-sm font-bold text-slate-900 mt-0.5">
                    {formatCurrency(detailBill.totalAmount, currency)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Total Paid
                  </p>
                  <p className="font-mono-num tabular-nums text-sm font-bold text-emerald-700 mt-0.5">
                    {formatCurrency(detailBill.paidAmount, currency)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Remaining
                  </p>
                  <p
                    className={`font-mono-num tabular-nums text-sm font-bold mt-0.5 ${
                      detailBill.remainingAmount > 0 ? 'text-rose-700' : 'text-emerald-700'
                    }`}
                  >
                    {formatCurrency(detailBill.remainingAmount, currency)}
                  </p>
                </div>
              </div>

              {/* Payment History */}
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 mb-2">
                  Payment History ({detailBill.payments?.length || 0})
                </h3>
                {!detailBill.payments || detailBill.payments.length === 0 ? (
                  <p className="text-xs text-slate-500 py-2">No payments recorded yet.</p>
                ) : (
                  <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
                    {detailBill.payments.map((p) => (
                      <div key={p.id} className="flex items-center justify-between px-3 py-2 text-xs bg-white">
                        <div>
                          <div className="font-semibold text-slate-800">
                            {METHOD_LABELS[p.method] || p.method}
                            {' · '}
                            {formatDateDisplay(p.date)}
                          </div>
                          {p.note && <div className="text-[11px] text-slate-500">{p.note}</div>}
                        </div>
                        <span className="font-mono-num tabular-nums font-bold text-emerald-700">
                          +{formatCurrency(p.amount, currency)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="p-4 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 print:hidden">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleCopyReminder(buildBillMessage(detailBill))}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy WhatsApp</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print</span>
                </button>
              </div>
              {detailBill.remainingAmount > 0 && (
                <button
                  type="button"
                  onClick={() => openPayModalForBill(detailBill)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer"
                >
                  <Banknote className="w-4 h-4" />
                  <span>Receive / Clear Payment</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Receive Payment / Clear Bill Modal */}
      {(payingBill || settlingCustomer) && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitPayment}
            className="bg-white border border-slate-200 rounded-2xl w-full max-w-md shadow-xl overflow-hidden"
          >
            <div className="flex items-start justify-between p-5 border-b border-slate-200">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  {payingBill ? 'Receive Bill Payment' : 'Settle Customer Khata'}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {payingBill
                    ? `${payingBill.customerName} · Due ${formatCurrency(payingBill.remainingAmount, currency)}`
                    : `${settlingCustomer?.customerName} · Total Due ${formatCurrency(settlingCustomer?.remainingAmount || 0, currency)}`}
                </p>
              </div>
              <button
                type="button"
                onClick={closePayModal}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {(() => {
                const maxDue = payingBill
                  ? payingBill.remainingAmount
                  : settlingCustomer?.remainingAmount || 0;
                return (
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-semibold text-slate-700">
                        Amount Received ({currency})
                      </label>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPayAmount(String(Math.round(maxDue / 2)))}
                          className="text-[11px] font-semibold text-slate-600 hover:text-blue-700 cursor-pointer"
                        >
                          Half
                        </button>
                        <span className="text-slate-300">·</span>
                        <button
                          type="button"
                          onClick={() => setPayAmount(String(maxDue))}
                          className="text-[11px] font-semibold text-emerald-700 hover:underline cursor-pointer"
                        >
                          Full ({formatCurrency(maxDue, currency)})
                        </button>
                      </div>
                    </div>
                    <input
                      type="number"
                      step="any"
                      min="1"
                      max={maxDue}
                      required
                      value={payAmount}
                      onChange={(e) => setPayAmount(e.target.value)}
                      className="w-full px-3.5 py-2.5 border border-slate-200 rounded-lg font-mono-num text-base font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                    />
                  </div>
                );
              })()}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Payment Method
                  </label>
                  <select
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value as KhataPaymentMethod)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white focus:outline-none focus:border-blue-600"
                  >
                    <option value="cash">Cash</option>
                    <option value="bank">Bank / JazzCash / EasyPaisa</option>
                    <option value="scrap">Scrap Battery</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Date
                  </label>
                  <input
                    type="date"
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Note (optional)
                </label>
                <input
                  type="text"
                  value={payNote}
                  onChange={(e) => setPayNote(e.target.value)}
                  placeholder="e.g. Received via Ali / EasyPaisa"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:border-blue-600"
                />
              </div>
            </div>

            <div className="p-4 border-t border-slate-200 bg-slate-50/70 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={closePayModal}
                className="px-4 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={paySubmitting}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{paySubmitting ? 'Saving...' : 'Save Payment'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Manual Khata Entry Modal */}
      {manualOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateManual}
            className="bg-white border border-slate-200 rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto shadow-xl"
          >
            <div className="flex items-start justify-between p-5 border-b border-slate-200">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Add Manual Khata Entry
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Record an old or manual customer udhar bill directly in the ledger.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setManualOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Customer Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={mCustomer}
                    onChange={(e) => setMCustomer(e.target.value)}
                    placeholder="e.g. Muhammad Usman"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Mobile Number
                  </label>
                  <input
                    type="tel"
                    value={mMobile}
                    onChange={(e) => setMMobile(e.target.value)}
                    placeholder="03XX-XXXXXXX"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm font-mono-num focus:outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Category
                  </label>
                  <select
                    value={mSource}
                    onChange={(e) => setMSource(e.target.value as KhataSourceType)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white focus:outline-none focus:border-blue-600"
                  >
                    <option value="manual">Manual Khata</option>
                    <option value="battery">Battery Sale</option>
                    <option value="tehzab">Tehzab</option>
                    <option value="charging">Charging</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-slate-400" />
                    Bill Date
                  </label>
                  <input
                    type="date"
                    value={mDate}
                    onChange={(e) => setMDate(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Item / Bill Description *
                </label>
                <input
                  type="text"
                  required
                  value={mSummary}
                  onChange={(e) => setMSummary(e.target.value)}
                  placeholder="e.g. AGS 100Ah Battery (Old Balance)"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:border-blue-600"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Total Bill ({currency}) *
                  </label>
                  <input
                    type="number"
                    required
                    min="1"
                    step="any"
                    value={mTotal}
                    onChange={(e) => setMTotal(e.target.value)}
                    placeholder="20000"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num text-sm font-semibold focus:outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Paid Now ({currency})
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={mPaid}
                    onChange={(e) => setMPaid(e.target.value)}
                    placeholder="0"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num text-sm font-semibold focus:outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Paid Via
                  </label>
                  <select
                    value={mMethod}
                    onChange={(e) => setMMethod(e.target.value as KhataPaymentMethod)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm bg-white focus:outline-none focus:border-blue-600"
                  >
                    <option value="cash">Cash</option>
                    <option value="bank">Bank</option>
                    <option value="scrap">Scrap</option>
                  </select>
                </div>
              </div>

              {Number(mTotal) > 0 && (
                <div className="flex items-center justify-between text-xs px-3 py-2 rounded-lg bg-slate-50 border border-slate-200">
                  <span className="text-slate-600">Remaining Khata Due:</span>
                  <span className="font-mono-num font-bold text-rose-700">
                    {formatCurrency(Math.max(0, (Number(mTotal) || 0) - (Number(mPaid) || 0)), currency)}
                  </span>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Notes (optional)
                </label>
                <input
                  type="text"
                  value={mNotes}
                  onChange={(e) => setMNotes(e.target.value)}
                  placeholder="Promise date or extra remarks"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:border-blue-600"
                />
              </div>
            </div>

            <div className="p-4 border-t border-slate-200 bg-slate-50/70 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setManualOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={mSaving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{mSaving ? 'Saving...' : 'Save Khata Bill'}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
