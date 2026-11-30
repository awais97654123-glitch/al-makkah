import React from 'react';
import {
  ComposedChart,
  Area,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
  Legend,
} from 'recharts';
import { formatCurrency } from '../utils/validation';

export interface OverallProfitChartDatum {
  label: string;
  fullLabel: string;
  primaryValue: number;
  totalCount: number;
  overallProfit: number;
  batteryProfit: number;
  batteryCount: number;
  chargingIncome: number;
  chargingCount: number;
  tehzabIncome: number;
  tehzabCount: number;
  terminalIncome: number;
  terminalCount: number;
  refunds: number;
  returnsCount: number;
  expenses: number;
  expensesCount: number;
  grossRevenue: number;
}

interface OverallProfitLineChartProps {
  data: OverallProfitChartDatum[];
  currency: string;
  metricLabel?: string;
  strokeColor?: string;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: OverallProfitChartDatum }>;
  currency: string;
  metricLabel: string;
}

function formatCompactAxis(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(value / 1_000).toFixed(abs >= 10_000 ? 0 : 1)}k`;
  return String(Math.round(value));
}

const OverallProfitTooltip = React.memo(function OverallProfitTooltip({
  active,
  payload,
  currency,
  metricLabel,
}: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0].payload;

  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-lg px-4 py-3 text-xs min-w-[248px]">
      <div className="flex items-center justify-between gap-4 pb-2 mb-2 border-b border-slate-100">
        <div>
          <p className="font-bold text-slate-900">{item.fullLabel}</p>
          <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
            {item.totalCount} {item.totalCount === 1 ? 'bill / entry' : 'bills / entries'}
          </p>
        </div>
        <div className="text-right">
          <p className="text-[10px] font-medium text-slate-400">{metricLabel}</p>
          <p
            className={`font-mono-num text-sm font-extrabold tabular-nums ${
              item.primaryValue < 0 ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            {formatCurrency(item.primaryValue, currency)}
          </p>
        </div>
      </div>

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-500">
            + Selling Profit{' '}
            <span className="text-slate-400 font-mono-num">({item.batteryCount})</span>
          </span>
          <span className="font-mono-num font-semibold text-blue-700 tabular-nums">
            {formatCurrency(item.batteryProfit, currency)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-500">
            + Tehzab <span className="text-slate-400 font-mono-num">({item.tehzabCount})</span>
          </span>
          <span className="font-mono-num font-medium text-slate-700 tabular-nums">
            {formatCurrency(item.tehzabIncome, currency)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-500">
            + Charging <span className="text-slate-400 font-mono-num">({item.chargingCount})</span>
          </span>
          <span className="font-mono-num font-medium text-amber-700 tabular-nums">
            {formatCurrency(item.chargingIncome, currency)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-500">
            + Terminal <span className="text-slate-400 font-mono-num">({item.terminalCount})</span>
          </span>
          <span className="font-mono-num font-medium text-indigo-700 tabular-nums">
            {formatCurrency(item.terminalIncome, currency)}
          </span>
        </div>

        {(item.refunds > 0 || item.expenses > 0) && (
          <div className="pt-1.5 mt-1.5 border-t border-slate-100 space-y-1">
            {item.refunds > 0 && (
              <div className="flex items-center justify-between gap-4">
                <span className="text-slate-500">
                  − Refunds <span className="text-slate-400 font-mono-num">({item.returnsCount})</span>
                </span>
                <span className="font-mono-num font-semibold text-red-700 tabular-nums">
                  {formatCurrency(item.refunds, currency)}
                </span>
              </div>
            )}
            {item.expenses > 0 && (
              <div className="flex items-center justify-between gap-4">
                <span className="text-slate-500">
                  − Kharcha <span className="text-slate-400 font-mono-num">({item.expensesCount})</span>
                </span>
                <span className="font-mono-num font-semibold text-rose-700 tabular-nums">
                  {formatCurrency(item.expenses, currency)}
                </span>
              </div>
            )}
          </div>
        )}

        <div className="pt-1.5 mt-1.5 border-t border-slate-100 flex items-center justify-between gap-4">
          <span className="font-semibold text-slate-700">Overall Net Profit</span>
          <span
            className={`font-mono-num font-extrabold tabular-nums ${
              item.overallProfit < 0 ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            {formatCurrency(item.overallProfit, currency)}
          </span>
        </div>
      </div>
    </div>
  );
});

export const OverallProfitLineChart = React.memo(function OverallProfitLineChart({
  data,
  currency,
  metricLabel = 'Net Profit',
  strokeColor = '#059669',
}: OverallProfitLineChartProps) {
  const hasNegative = data.some((d) => d.primaryValue < 0);

  return (
    <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={290}>
      <ComposedChart data={data} margin={{ top: 12, right: 10, left: 4, bottom: 4 }}>
        <defs>
          <linearGradient id="netProfitPrimaryFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor={strokeColor} stopOpacity={0.2} />
            <stop offset="95%" stopColor={strokeColor} stopOpacity={0.01} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
        <XAxis
          dataKey="label"
          tick={{ fontSize: 11, fill: '#64748B', fontWeight: 500 }}
          axisLine={{ stroke: '#CBD5E1' }}
          tickLine={false}
          dy={6}
        />
        <YAxis
          yAxisId="profit"
          tickFormatter={formatCompactAxis}
          tick={{ fontSize: 11, fill: '#64748B' }}
          axisLine={false}
          tickLine={false}
          width={56}
        />
        <YAxis
          yAxisId="count"
          orientation="right"
          allowDecimals={false}
          tick={{ fontSize: 11, fill: '#94A3B8' }}
          axisLine={false}
          tickLine={false}
          width={34}
        />
        {hasNegative && (
          <ReferenceLine yAxisId="profit" y={0} stroke="#94A3B8" strokeDasharray="3 3" />
        )}
        <Tooltip
          content={<OverallProfitTooltip currency={currency} metricLabel={metricLabel} />}
        />
        <Legend
          wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }}
          iconType="circle"
          iconSize={8}
        />
        <Bar
          yAxisId="count"
          dataKey="totalCount"
          name="Bills / Count"
          fill="#CBD5E1"
          fillOpacity={0.7}
          radius={[4, 4, 0, 0]}
          barSize={18}
          isAnimationActive={false}
        />
        <Area
          yAxisId="profit"
          type="monotone"
          dataKey="primaryValue"
          name={metricLabel}
          stroke={strokeColor}
          strokeWidth={2.5}
          fill="url(#netProfitPrimaryFill)"
          dot={{ r: 3.5, fill: strokeColor, strokeWidth: 0 }}
          activeDot={{ r: 6, fill: strokeColor, stroke: '#FFFFFF', strokeWidth: 2 }}
          isAnimationActive={false}
        />
      </ComposedChart>
    </ResponsiveContainer>
  );
});
