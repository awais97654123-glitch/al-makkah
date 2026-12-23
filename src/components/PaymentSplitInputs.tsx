import React from 'react';
import { Banknote, Building2, Recycle, PenLine } from 'lucide-react';
import { formatCurrency } from '../utils/validation';

interface PaymentSplitInputsProps {
  totalAmount: number;
  currency: string;
  paidScrap: string;
  paidBank: string;
  paidCash: string;
  onChangeScrap: (val: string) => void;
  onChangeBank: (val: string) => void;
  onChangeCash: (val: string) => void;
  compact?: boolean;
  khataEnabled?: boolean;
  onFullKhata?: () => void;
}

/**
 * Manual payment breakdown for Scrap (old battery exchange), Bank transfer, and Cash.
 * Leaving fields blank prints clean pen-writable dashes (__________) on the thermal bill.
 */
export const PaymentSplitInputs = React.memo(function PaymentSplitInputs({
  totalAmount,
  currency,
  paidScrap,
  paidBank,
  paidCash,
  onChangeScrap,
  onChangeBank,
  onChangeCash,
  compact = false,
  khataEnabled = false,
  onFullKhata,
}: PaymentSplitInputsProps) {
  const numScrap = Math.max(0, Number(paidScrap) || 0);
  const numBank = Math.max(0, Number(paidBank) || 0);
  const numCash = Math.max(0, Number(paidCash) || 0);
  const totalPaid = numScrap + numBank + numCash;
  const hasAnyPayment = totalPaid > 0;
  const difference = totalPaid - totalAmount;

  const isBlankMode = !paidScrap && !paidBank && !paidCash;
  const isFullCash =
    totalAmount > 0 && numCash === totalAmount && numBank === 0 && numScrap === 0;
  const isFullBank =
    totalAmount > 0 && numBank === totalAmount && numCash === 0 && numScrap === 0;

  const handleBlankPenMode = () => {
    onChangeScrap('');
    onChangeBank('');
    onChangeCash('');
  };

  const handleFullCash = () => {
    onChangeScrap('');
    onChangeBank('');
    onChangeCash(totalAmount > 0 ? String(totalAmount) : '');
  };

  const handleFullBank = () => {
    onChangeScrap('');
    onChangeCash('');
    onChangeBank(totalAmount > 0 ? String(totalAmount) : '');
  };

  const handleAutoBalanceCash = () => {
    const remaining = Math.max(0, totalAmount - numScrap - numBank);
    onChangeCash(remaining > 0 ? String(remaining) : '');
  };

  const inputCls = compact
    ? 'w-full h-9 px-2.5 text-xs font-mono-num font-semibold text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600'
    : 'w-full h-10 px-3 text-sm font-mono-num font-semibold text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600';

  return (
    <div
      className={`rounded-xl border border-slate-200 bg-slate-50/75 ${
        compact ? 'p-3 space-y-2.5' : 'p-3.5 sm:p-4 space-y-3'
      }`}
    >
      {/* Header + Quick Payment Mode Buttons */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-bold text-slate-900">
            Payment Breakdown (Scrap · Bank · Cash)
          </p>
          <p className="text-[11px] text-slate-500">
            Enter amounts manually or leave blank to print dashes for writing on bill
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleBlankPenMode}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md border transition-colors cursor-pointer ${
              isBlankMode
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
            }`}
          >
            <PenLine className="w-3 h-3" />
            Blank (Pen)
          </button>
          <button
            type="button"
            onClick={handleFullCash}
            disabled={totalAmount <= 0}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md border transition-colors cursor-pointer disabled:opacity-40 ${
              isFullCash
                ? 'bg-emerald-700 text-white border-emerald-700'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
            }`}
          >
            <Banknote className="w-3 h-3" />
            Full Cash
          </button>
          <button
            type="button"
            onClick={handleFullBank}
            disabled={totalAmount <= 0}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md border transition-colors cursor-pointer disabled:opacity-40 ${
              isFullBank
                ? 'bg-blue-700 text-white border-blue-700'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
            }`}
          >
            <Building2 className="w-3 h-3" />
            Full Bank
          </button>
          {onFullKhata && (
            <button
              type="button"
              onClick={onFullKhata}
              disabled={totalAmount <= 0}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md border transition-colors cursor-pointer disabled:opacity-40 ${
                khataEnabled && !hasAnyPayment
                  ? 'bg-rose-700 text-white border-rose-700'
                  : 'bg-white text-rose-700 border-rose-200 hover:bg-rose-50'
              }`}
            >
              Full Udhar (Khata)
            </button>
          )}
        </div>
      </div>

      {/* 3 Manual Inputs: Scrap, Bank, Cash */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <div>
          <label className="flex items-center gap-1 text-[11px] font-semibold text-slate-700 mb-1">
            <Recycle className="w-3 h-3 text-amber-700" />
            Scrap ({currency})
          </label>
          <input
            type="number"
            min={0}
            step="any"
            value={paidScrap}
            onChange={(e) => onChangeScrap(e.target.value)}
            placeholder="Blank = ______"
            className={inputCls}
          />
        </div>

        <div>
          <label className="flex items-center gap-1 text-[11px] font-semibold text-slate-700 mb-1">
            <Building2 className="w-3 h-3 text-blue-700" />
            Bank ({currency})
          </label>
          <input
            type="number"
            min={0}
            step="any"
            value={paidBank}
            onChange={(e) => onChangeBank(e.target.value)}
            placeholder="Blank = ______"
            className={inputCls}
          />
        </div>

        <div>
          <div className="flex items-center justify-between gap-1 mb-1">
            <label className="flex items-center gap-1 text-[11px] font-semibold text-slate-700">
              <Banknote className="w-3 h-3 text-emerald-700" />
              Cash ({currency})
            </label>
            {(numScrap > 0 || numBank > 0) && totalAmount > numScrap + numBank && (
              <button
                type="button"
                onClick={handleAutoBalanceCash}
                className="text-[10px] font-bold text-blue-700 hover:underline cursor-pointer"
              >
                Fill Rest
              </button>
            )}
          </div>
          <input
            type="number"
            min={0}
            step="any"
            value={paidCash}
            onChange={(e) => onChangeCash(e.target.value)}
            placeholder="Blank = ______"
            className={inputCls}
          />
        </div>
      </div>

      {/* Live Payment Deduction Summary Strip */}
      {hasAnyPayment ? (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/80 text-xs">
          <span className="text-slate-600">
            Deducted (Scrap + Bank + Cash):{' '}
            <strong className="font-mono-num text-slate-900">
              - {formatCurrency(totalPaid, currency)}
            </strong>
          </span>
          {difference === 0 ? (
            <span className="font-mono-num font-bold text-emerald-700">
              Remaining: {formatCurrency(0, currency)} (PAID)
            </span>
          ) : difference > 0 ? (
            <span className="font-mono-num font-bold text-emerald-700">
              Change Return: {formatCurrency(difference, currency)}
            </span>
          ) : (
            <span className="font-mono-num font-bold text-rose-700">
              Remaining Amount: {formatCurrency(Math.abs(difference), currency)}
              {khataEnabled ? ' → Will save to Khata' : ''}
            </span>
          )}
        </div>
      ) : khataEnabled && totalAmount > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-rose-200/80 text-xs">
          <span className="text-rose-700 font-semibold">
            Full Udhar Mode — Rs. 0 paid now
          </span>
          <span className="font-mono-num font-bold text-rose-700">
            Due to Khata: {formatCurrency(totalAmount, currency)}
          </span>
        </div>
      ) : (
        <p className="text-[11px] text-slate-500 pt-1">
          Bill will print <span className="font-mono-num font-semibold text-slate-700">Scrap / Bank / Cash</span> with blank dashes (<span className="font-mono-num">____________</span>) so you can write deductions manually on the receipt.
        </p>
      )}
    </div>
  );
});
