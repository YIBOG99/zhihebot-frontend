// 数据看板纯展示组件：6 指标卡 + 近 N 天收款/日活双轴趋势图。
// 数据由调用方传入（/admin 走 useAdminDashboard，/boss 走 useBossDashboard），本文件不取数。
import { lazy, Suspense } from 'react';
import { Activity, Banknote, Receipt, Timer, TrendingUp, Users } from 'lucide-react';
import type { DashboardData } from '@/lib/types';

const RevenueTrend = lazy(() => import('@/components/admin/RevenueTrend'));

export function fmtMoney(n: number): string {
  return `¥${n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function StatsSkeleton() {
  return <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-28 animate-pulse rounded-xl bg-surface-2" />)}</div>;
}

export function StatsError() {
  return <div className="rounded-xl border border-danger/30 bg-danger/5 p-6 text-sm text-muted-foreground">看板数据加载失败，请稍后刷新重试。</div>;
}

export function StatsBoard({ data }: { data: DashboardData }) {
  const today = data.today ?? {};
  const cards = [
    { label: '今日订单', value: String(today.order_count ?? 0), sub: `累计 ${data.total_orders} 单`, icon: Receipt, color: 'text-info' },
    { label: '今日收款', value: fmtMoney(Number(today.revenue ?? 0)), sub: '按已收款订单金额统计', icon: Banknote, color: 'text-primary' },
    { label: '累计收款', value: fmtMoney(Number(data.total_revenue ?? 0)), sub: '全部成交金额', icon: TrendingUp, color: 'text-success' },
    { label: '今日日活', value: String(today.visits ?? 0), sub: `登录用户 ${today.login_users ?? 0}`, icon: Users, color: 'text-foreground' },
    { label: '近 7 日日活', value: String(data.week_visits ?? 0), sub: '独立访客合计', icon: Activity, color: 'text-foreground' },
    { label: '待核账订单', value: String(data.pending_audit ?? 0), sub: '需人工确认收款', icon: Timer, color: 'text-warning' },
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        {cards.map(({ label, value, sub, icon: Icon, color }) => (
          <div key={label} className="stat-glow rounded-xl border border-border bg-card p-4 transition-colors hover:border-primary/40">
            <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><Icon size={12} className={color} />{label}</p>
            <p className={`mt-2 truncate text-xl font-bold tabular-nums sm:text-2xl ${color}`}>{value}</p>
            <p className="mt-1 text-[10px] text-muted-foreground">{sub}</p>
          </div>
        ))}
      </div>

      <Suspense fallback={<div role="status" className="grid h-80 place-items-center rounded-xl border border-border bg-card text-sm text-muted-foreground">正在加载趋势图…</div>}>
        <RevenueTrend data={data} />
      </Suspense>
    </div>
  );
}
