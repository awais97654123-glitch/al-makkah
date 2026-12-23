import React, { useDeferredValue, useMemo, useState } from 'react';
import { Eye, MessageCircle, Printer, Search, RotateCcw } from 'lucide-react';
import { useShop } from '../context/ShopContext';
import type { ReturnTypeOption } from '../types/pos';
import { formatCurrency, formatDateDisplay, getTodayDateString } from '../utils/validation';
import { InventorySuggestInput } from '../components/InventorySuggestInput';

const RETURN_TYPES: { id: ReturnTypeOption; label: string }[] = [
  { id: 'warranty_claim', label: 'Warranty Claim / Replacement' },
  { id: 'cash_refund', label: 'Cash Refund' },
  { id: 'exchange', label: 'Exchange Battery' },
  { id: 'defective_return', label: 'Defective / Company Claim' },
];

export const ReturnsPage = React.memo(function ReturnsPage() {
  const {
    shopProfile,
    sales,
    returns,
    inventory,
    createBatteryReturn,
    setActiveReceipt,
    notify,
  } = useShop();

  const currency = shopProfile?.currency || 'Rs.';

  const [saleLookup, setSaleLookup] = useState('');
  const deferredSaleLookup = useDeferredValue(saleLookup);
  const [originalReceiptNo, setOriginalReceiptNo] = useState('');
  const [returnDate, setReturnDate] = useState(getTodayDateString());
  const [customerName, setCustomerName] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [batteryName, setBatteryName] = useState('');
  const [capacityAh, setCapacityAh] = useState('150');
  const [quantity, setQuantity] = useState(1);
  const [returnType, setReturnType] = useState<ReturnTypeOption>('warranty_claim');
  const [refundAmount, setRefundAmount] = useState('');
  const [inventoryItemId, setInventoryItemId] = useState('');
  const [restocked, setRestocked] = useState(false);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const matchedSales = useMemo(() => {
    const q = deferredSaleLookup.trim().toLowerCase();
    if (!q) return [];
    return sales
      .filter(
        (s) =>
          s.receiptNo.toLowerCase().includes(q) ||
          s.customerName.toLowerCase().includes(q) ||
          s.mobileNumber.toLowerCase().includes(q) ||
          s.batteryName.toLowerCase().includes(q)
      )
      .slice(0, 5);
  }, [sales, deferredSaleLookup]);

  const handleLinkSale = (saleId: string) => {
    const sale = sales.find((s) => s.id === saleId);
    if (!sale) return;
    setOriginalReceiptNo(sale.receiptNo);
    setCustomerName(sale.customerName);
    setMobileNumber(sale.mobileNumber);
    setBatteryName(sale.batteryName);
    setCapacityAh(sale.capacityAh);
    setQuantity(sale.quantity);
    setRefundAmount(String(sale.totalAmount));
    setInventoryItemId(sale.inventoryItemId || '');
    setSaleLookup('');
    notify('info', `Loaded original bill ${sale.receiptNo}.`);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerName.trim() || !batteryName.trim()) {
      notify('error', 'Please enter customer name and battery name.');
      return;
    }

    setSubmitting(true);
    try {
      await createBatteryReturn({
        originalReceiptNo: originalReceiptNo.trim(),
        returnDate,
        customerName: customerName.trim(),
        mobileNumber: mobileNumber.trim(),
        batteryName: batteryName.trim(),
        capacityAh: capacityAh.trim(),
        quantity: Math.max(1, quantity),
        returnType,
        refundAmount: Math.max(0, Number(refundAmount) || 0),
        restocked: Boolean(restocked && inventoryItemId),
        inventoryItemId,
        reason: reason.trim(),
      });

      setSaleLookup('');
      setOriginalReceiptNo('');
      setReturnDate(getTodayDateString());
      setCustomerName('');
      setMobileNumber('');
      setBatteryName('');
      setCapacityAh('150');
      setQuantity(1);
      setReturnType('warranty_claim');
      setRefundAmount('');
      setInventoryItemId('');
      setRestocked(false);
      setReason('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Return / Claim Form */}
      <div className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="pb-4 border-b border-slate-100">
          <h2 className="text-lg font-bold text-slate-900 font-display">
            Record Battery Return or Warranty Claim
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Link an original battery sale receipt or log a manual return, refund, or warranty claim
          </p>
        </div>

        {/* Optional Original Sale Lookup */}
        <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
          <label className="block text-xs font-semibold text-slate-700">
            Find Original Battery Sale Bill (Optional)
          </label>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={saleLookup}
              onChange={(e) => setSaleLookup(e.target.value)}
              placeholder="Search by original receipt #, customer name, or mobile..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
            />
          </div>
          {matchedSales.length > 0 && (
            <div className="divide-y divide-slate-200 bg-white border border-slate-200 rounded-lg overflow-hidden">
              {matchedSales.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => handleLinkSale(s.id)}
                  className="w-full px-3 py-2 text-left hover:bg-blue-50 transition-colors flex items-center justify-between gap-2 text-xs cursor-pointer"
                >
                  <div>
                    <span className="font-mono-num font-bold text-blue-700">{s.receiptNo}</span>
                    <span className="text-slate-400 mx-1.5">·</span>
                    <span className="font-semibold text-slate-900">{s.customerName}</span>
                    <span className="text-slate-500 ml-1.5">
                      ({s.batteryName} · {s.warranty})
                    </span>
                  </div>
                  <span className="font-mono-num font-semibold text-slate-800 whitespace-nowrap">
                    {formatCurrency(s.totalAmount, currency)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Return Date
              </label>
              <input
                type="date"
                required
                value={returnDate}
                onChange={(e) => setReturnDate(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono-num border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Original Receipt #
              </label>
              <input
                type="text"
                maxLength={40}
                value={originalReceiptNo}
                onChange={(e) => setOriginalReceiptNo(e.target.value)}
                placeholder="e.g. AMB-261119-1234"
                className="w-full px-3 py-2 text-sm font-mono-num border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Quantity
              </label>
              <input
                type="number"
                min={1}
                required
                value={quantity}
                onChange={(e) => setQuantity(Math.max(1, Number(e.target.value) || 1))}
                className="w-full px-3 py-2 text-sm font-mono-num border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Customer Name *
              </label>
              <input
                type="text"
                required
                maxLength={100}
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Customer full name"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Mobile Number
              </label>
              <input
                type="tel"
                maxLength={30}
                value={mobileNumber}
                onChange={(e) => setMobileNumber(e.target.value)}
                placeholder="0300-1234567"
                className="w-full px-3 py-2 text-sm font-mono-num border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Battery Name / Model *
              </label>
              <InventorySuggestInput
                required
                value={batteryName}
                onChange={setBatteryName}
                inventory={inventory}
                currency={currency}
                selectedId={inventoryItemId}
                onSelectItem={(item) => {
                  setBatteryName(item.batteryName);
                  if (item.capacityAh) setCapacityAh(item.capacityAh);
                  setInventoryItemId(item.id);
                }}
                placeholder="Type battery name..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Capacity (Ah)
              </label>
              <input
                type="text"
                maxLength={30}
                value={capacityAh}
                onChange={(e) => setCapacityAh(e.target.value)}
                placeholder="150"
                className="w-full px-3 py-2 text-sm font-mono-num border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              />
            </div>
          </div>

          {/* Return Type Selector */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Return / Claim Type
            </label>
            <div className="grid grid-cols-2 gap-2">
              {RETURN_TYPES.map((rt) => (
                <button
                  key={rt.id}
                  type="button"
                  onClick={() => setReturnType(rt.id)}
                  className={`px-3 py-2 text-xs font-semibold rounded-lg border text-left transition-colors cursor-pointer ${
                    returnType === rt.id
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                  }`}
                >
                  {rt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Refund / Cash Returned ({currency})
              </label>
              <input
                type="number"
                min={0}
                step="any"
                value={refundAmount}
                onChange={(e) => setRefundAmount(e.target.value)}
                placeholder="0 for straight replacement"
                className="w-full px-3 py-2 text-sm font-mono-num border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Link to Inventory (Optional Restock)
              </label>
              <select
                value={inventoryItemId}
                onChange={(e) => setInventoryItemId(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              >
                <option value="">-- Do not link to stock --</option>
                {inventory.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.batteryName} ({i.capacityAh} Ah · Stock: {i.quantity})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {inventoryItemId && (
            <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={restocked}
                onChange={(e) => setRestocked(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
              />
              <span>Add returned battery back to active shop inventory stock (+{quantity})</span>
            </label>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Return Reason / Fault Description
            </label>
            <input
              type="text"
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Dead cell under warranty, exchanged for higher Ah"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
            />
          </div>

          <div className="pt-3 border-t border-slate-100 flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              {submitting ? 'Saving Return...' : 'Save Return & Print Slip'}
            </button>
          </div>
        </form>
      </div>

      {/* Recent Returns List */}
      <div className="xl:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h3 className="text-sm font-bold text-slate-900">Recent Battery Returns</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {returns.length} total return &amp; claim records
          </p>
        </div>

        {returns.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-semibold text-slate-800">No returns recorded</p>
            <p className="text-xs text-slate-500 mt-1">
              Returned batteries and warranty claims will appear here and in History.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 max-h-[600px] overflow-y-auto">
            {returns.slice(0, 15).map((ret) => (
              <div
                key={ret.id}
                className="p-4 flex items-start justify-between gap-3 hover:bg-slate-50/70 transition-colors"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-mono-num font-bold text-slate-900">
                      {ret.receiptNo}
                    </span>
                    <span className="text-slate-300">·</span>
                    <span className="font-mono-num text-slate-500">
                      {formatDateDisplay(ret.returnDate)}
                    </span>
                  </div>
                  <p className="text-sm font-semibold text-slate-900 truncate">
                    {ret.customerName}
                  </p>
                  <p className="text-xs text-slate-600 truncate">
                    {ret.batteryName}
                    {ret.capacityAh ? ` (${ret.capacityAh} Ah)` : ''} × {ret.quantity}
                  </p>
                  {ret.reason && (
                    <p className="text-xs text-slate-500 truncate">{ret.reason}</p>
                  )}
                </div>

                <div className="text-right shrink-0">
                  <p className="text-xs font-mono-num font-bold text-red-700">
                    {ret.refundAmount > 0
                      ? `- ${formatCurrency(ret.refundAmount, currency)}`
                      : 'Replaced'}
                  </p>
                  <div className="mt-1 inline-flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setActiveReceipt({ kind: 'return', data: ret }, false)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-slate-900 hover:underline cursor-pointer"
                    >
                      <Eye className="w-3 h-3" />
                      See
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveReceipt({ kind: 'return', data: ret }, true)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                    >
                      <Printer className="w-3 h-3" />
                      Print
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setActiveReceipt({ kind: 'return', data: ret }, false, 'whatsapp')
                      }
                      className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
                    >
                      <MessageCircle className="w-3 h-3" />
                      WhatsApp
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
});
