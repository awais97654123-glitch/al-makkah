import React from 'react';
import {
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import { formatCurrency } from '../utils/validation';

export interface RevenueChartDatum {
  label: string;
  Battery: number;
  Charging: number;
  Tehzab: number;
  Terminal: number;
}

interface RevenueBreakdownChartProps {
  data: RevenueChartDatum[];
  currency: string;
  chartType?: 'line' | 'bar';
}

export const RevenueBreakdownChart = React.memo(function RevenueBreakdownChart({
  data,
  currency,
  chartType = 'line',
}: RevenueBreakdownChartProps) {
  if (chartType === 'bar') {
    return (
      <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={260}>
        <BarChart data={data} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
          <XAxis
            dataKey="label"
            tick={{ fontSize: 11, fill: '#64748B' }}
            axisLine={{ stroke: '#CBD5E1' }}
            tickLine={false}
          />
          <YAxis
            tick={{ fontSize: 11, fill: '#64748B' }}
            axisLine={false}
            tickLine={false}
            width={62}
          />
          <Tooltip
            formatter={(value) => formatCurrency(Number(value ?? 0), currency)}
            contentStyle={{
              borderRadius: '10px',
              border: '1px solid #E2E8F0',
              fontSize: '12px',
              boxShadow: '0 4px 12px rgba(15, 23, 42, 0.08)',
            }}
          />
          <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '6px' }} iconType="circle" iconSize={8} />
          <Bar dataKey="Battery" fill="#1D4ED8" radius={[4, 4, 0, 0]} maxBarSize={32} isAnimationActive={false} />
          <Bar dataKey="Charging" fill="#D97706" radius={[4, 4, 0, 0]} maxBarSize={32} isAnimationActive={false} />
          <Bar dataKey="Tehzab" fill="#16A34A" radius={[4, 4, 0, 0]} maxBarSize={32} isAnimationActive={false} />
          <Bar dataKey="Terminal" fill="#4F46E5" radius={[4, 4, 0, 0]} maxBarSize={32} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    );
  }

  return (
    <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={260}>
      <LineChart data={data} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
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
        <Tooltip
          formatter={(value) => formatCurrency(Number(value ?? 0), currency)}
          contentStyle={{
            borderRadius: '10px',
            border: '1px solid #E2E8F0',
            fontSize: '12px',
            boxShadow: '0 4px 12px rgba(15, 23, 42, 0.08)',
          }}
        />
        <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '6px' }} iconType="circle" iconSize={8} />
        <Line
          type="monotone"
          dataKey="Battery"
          stroke="#1D4ED8"
          strokeWidth={2.25}
          dot={{ r: 3, fill: '#1D4ED8', strokeWidth: 0 }}
          activeDot={{ r: 5, stroke: '#FFFFFF', strokeWidth: 2 }}
          isAnimationActive={false}
        />
        <Line
          type="monotone"
          dataKey="Charging"
          stroke="#D97706"
          strokeWidth={2}
          dot={{ r: 3, fill: '#D97706', strokeWidth: 0 }}
          activeDot={{ r: 5, stroke: '#FFFFFF', strokeWidth: 2 }}
          isAnimationActive={false}
        />
        <Line
          type="monotone"
          dataKey="Tehzab"
          stroke="#16A34A"
          strokeWidth={2}
          dot={{ r: 3, fill: '#16A34A', strokeWidth: 0 }}
          activeDot={{ r: 5, stroke: '#FFFFFF', strokeWidth: 2 }}
          isAnimationActive={false}
        />
        <Line
          type="monotone"
          dataKey="Terminal"
          stroke="#4F46E5"
          strokeWidth={2}
          dot={{ r: 3, fill: '#4F46E5', strokeWidth: 0 }}
          activeDot={{ r: 5, stroke: '#FFFFFF', strokeWidth: 2 }}
          isAnimationActive={false}
        />
      </LineChart>
    </ResponsiveContainer>
  );
});
