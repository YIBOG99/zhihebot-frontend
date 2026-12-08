import { Bar, CartesianGrid, ComposedChart, Line, XAxis, YAxis } from 'recharts';
import type { DashboardData } from '@/lib/types';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';

const chartConfig = {
  revenue: { label: '收款金额', color: 'var(--color-primary)' },
  visits: { label: '日活访客', color: 'var(--color-info)' },
} satisfies ChartConfig;

export default function RevenueTrend({ data }: { data: DashboardData }) {
  const series = (data.series ?? []).map((p) => ({
    day: p.day.slice(5), // MM-DD
    revenue: Number(p.revenue),
    visits: Number(p.visits),
  }));

  return (
    <div className="rounded-xl border border-border bg-card p-5">
      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-foreground">近 {series.length} 天收款与日活</h3>
        <span className="text-[11px] text-muted-foreground">柱：收款 ¥ · 线：独立访客</span>
      </div>
      <ChartContainer config={chartConfig} className="h-64 w-full sm:h-80">
        <ComposedChart data={series} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} strokeDasharray="3 3" />
          <XAxis dataKey="day" tickLine={false} axisLine={false} tick={{ fontSize: 10 }} interval={4} />
          <YAxis yAxisId="left" tickLine={false} axisLine={false} tick={{ fontSize: 10 }} width={56} tickFormatter={(v: number) => `¥${v}`} />
          <YAxis yAxisId="right" orientation="right" tickLine={false} axisLine={false} tick={{ fontSize: 10 }} width={32} allowDecimals={false} />
          <ChartTooltip content={<ChartTooltipContent />} />
          <Bar yAxisId="left" dataKey="revenue" fill="var(--color-revenue)" radius={[3, 3, 0, 0]} maxBarSize={18} />
          <Line yAxisId="right" dataKey="visits" type="monotone" stroke="var(--color-visits)" strokeWidth={2} dot={false} />
        </ComposedChart>
      </ChartContainer>
    </div>
  );
}
