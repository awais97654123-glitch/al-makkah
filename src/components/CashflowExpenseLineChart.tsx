import React from 'react';
import {
  ComposedChart,
  Area,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import { formatCurrency } from '../utils/validation';

export interface CashflowExpenseDatum {
  label: string;
  fullLabel: string;
  GrossIncome: number;
  KharchaAndRefunds: number;
  NetCashflow: number;
}

interface CashflowExpenseLineChartProps {
  data: CashflowExpenseDatum[];
  currency: string;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: CashflowExpenseDatum }>;
  currency: string;
}

const CashflowTooltip = React.memo(function CashflowTooltip({
  active,
  payload,
  currency,
}: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0].payload;

  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-lg px-3.5 py-2.5 text-xs min-w-[205px]">
      <p className="font-bold text-slate-900 pb-1.5 mb-1.5 border-b border-slate-100">
        {item.fullLabel}
      </p>
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-500">Gross Income</span>
          <span className="font-mono-num font-bold text-blue-700 tabular-nums">
            {formatCurrency(item.GrossIncome, currency)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-500">Kharcha &amp; Refunds</span>
          <span className="font-mono-num font-semibold text-rose-700 tabular-nums">
            {formatCurrency(item.KharchaAndRefunds, currency)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4 pt-1 mt-1 border-t border-slate-100">
          <span className="font-semibold text-slate-700">Net Cashflow</span>
          <span
            className={`font-mono-num font-extrabold tabular-nums ${
              item.NetCashflow < 0 ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            {formatCurrency(item.NetCashflow, currency)}
          </span>
        </div>
      </div>
    </div>
  );
});

export const CashflowExpenseLineChart = React.memo(function CashflowExpenseLineChart({
  data,
  currency,
}: CashflowExpenseLineChartProps) {
  return (
    <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={260}>
      <ComposedChart data={data} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id="grossIncomeFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#1D4ED8" stopOpacity={0.16} />
            <stop offset="95%" stopColor="#1D4ED8" stopOpacity={0.01} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
        <XAxis
          dataKey="label"
          tick={{ fontSize: 11, fill: '#64748B' }}
          axisLine={{ stroke: '#CBD5E1' }}
          tickLine={false}
          dy={4}
        />
        <YAxis
          tick={{ fontSize: 11, fill: '#64748B' }}
          axisLine={false}
          tickLine={false}
          width={62}
        />
        <Tooltip content={<CashflowTooltip currency={currency} />} />
        <Legend
          wrapperStyle={{ fontSize: '12px', paddingTop: '6px' }}
          iconType="circle"
          iconSize={8}
        />
        <Area
          type="monotone"
          dataKey="GrossIncome"
          name="Gross Income"
          stroke="#1D4ED8"
          strokeWidth={2.25}
          fill="url(#grossIncomeFill)"
          dot={{ r: 3, fill: '#1D4ED8', strokeWidth: 0 }}
          activeDot={{ r: 5, fill: '#1E40AF', stroke: '#FFFFFF', strokeWidth: 2 }}
          isAnimationActive={false}
        />
        <Line
          type="monotone"
          dataKey="KharchaAndRefunds"
          name="Kharcha & Refunds"
          stroke="#E11D48"
          strokeWidth={2}
          dot={{ r: 3, fill: '#E11D48', strokeWidth: 0 }}
          activeDot={{ r: 5, fill: '#BE123C', stroke: '#FFFFFF', strokeWidth: 2 }}
          isAnimationActive={false}
        />
      </ComposedChart>
    </ResponsiveContainer>
  );
});
