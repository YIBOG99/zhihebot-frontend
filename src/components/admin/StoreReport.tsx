import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, ChartNoAxesCombined } from 'lucide-react';
import { supabase } from '@/supabase/client';
import { PAYMENT_LABEL } from '@/lib/pay-channels';
import { formatYuan } from '@/lib/utils';

function chinaDate(daysAgo = 0) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(Date.now() - daysAgo * 86_400_000));
}

export function StoreReport() {
  const [start, setStart] = useState(() => chinaDate(6));
  const [end, setEnd] = useState(chinaDate);
  const [metric, setMetric] = useState<'amount' | 'visits'>('amount');
  const duration = (Date.parse(end) - Date.parse(start)) / 86_400_000;
  const valid = duration >= 0 && duration <= 365;
  const report = useQuery({
    queryKey: ['admin-store-report', start, end],
    enabled: valid,
    refetchInterval: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_store_report', { _start: start, _end: end });
      if (error) throw new Error(error.message);
      return data;
    },
  });
  const funnelQuery = useQuery({
    queryKey: ['admin-order-funnel', start, end],
    enabled: valid,
    refetchInterval: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_order_funnel', { _start: start, _end: end });
      if (error) throw error;
      return data;
    },
  });
  const funnel = funnelQuery.data;
  const data = valid ? report.data : undefined;
  const days = data?.days ?? [];
  const channels = data?.channels ?? [];
  const peak = Math.max(1, ...days.map((day) => day[metric]));
  const totalVisits = days.reduce((sum, day) => sum + day.visits, 0);
  const totalAmount = days.reduce((sum, day) => sum + day.amount, 0);
  const totalOrders = channels.reduce((sum, channel) => sum + channel.orders, 0);
  const metricLabel = metric === 'amount' ? '营业额' : '访客';
  const dateClass = 'min-w-0 rounded-lg border border-border bg-input px-2 py-2 text-sm text-foreground';
  const points = days.map((day, i) => `${days.length === 1 ? 300 : 600 * i / (days.length - 1)},${125 - 110 * day[metric] / peak}`).join(' ');

  return (
    <section className="experience-panel space-y-4">
      <h2 className="experience-title"><ChartNoAxesCombined size={18} />区间经营统计</h2>
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-xs text-muted-foreground">开始日期<input className={dateClass} type="date" value={start} max={end || undefined} onChange={(e) => setStart(e.target.value)} /></label>
        <label className="grid gap-1 text-xs text-muted-foreground">结束日期<input className={dateClass} type="date" value={end} min={start || undefined} onChange={(e) => setEnd(e.target.value)} /></label>
        <span className="flex items-center gap-1 text-xs text-muted-foreground"><CalendarDays size={13} />北京时间</span>
      </div>
      {!valid ? <p role="status" className="text-sm text-warning">请选择不超过 366 天的有效区间。</p>
        : report.isError ? <p role="alert" className="text-sm text-danger">统计加载失败 <button type="button" className="underline" onClick={() => void report.refetch()}>重试</button></p>
        : !data ? <p role="status" className="text-sm text-muted-foreground">加载统计中…</p> : <>
          <dl className="grid grid-cols-3 gap-2">
            {[['营业额', `¥${formatYuan(totalAmount)}`], ['累计日访客', totalVisits.toLocaleString('zh-CN')], ['成交订单', totalOrders.toLocaleString('zh-CN')]].map(([label, value]) => (
              <div className="home-stat" key={label}><dt>{label}</dt><dd>{value}</dd></div>
            ))}
          </dl>
          <section className="rounded-2xl border border-border bg-input/60 p-4">
            <h3 className="text-sm font-semibold">订单漏斗</h3>
            {funnel ? <>
              <dl className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
                {[
                  ['下单', funnel.created], ['确认收款', funnel.paid], ['完成交付', funnel.fulfilled], ['未付款关闭', funnel.closed_unpaid],
                ].map(([label, value]) => <div key={label} className="home-stat"><dt>{label}</dt><dd>{value}</dd></div>)}
              </dl>
              <dl className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
                {[
                  ['下单付款率', funnel.created ? `${(100 * funnel.paid / funnel.created).toFixed(1)}%` : '—'],
                  ['付款交付率', funnel.paid ? `${(100 * funnel.fulfilled / funnel.paid).toFixed(1)}%` : '—'],
                  ['平均实付', funnel.average_ticket === null ? '—' : `¥${formatYuan(funnel.average_ticket)}`],
                  ['付款耗时中位数', funnel.median_payment_seconds === null ? '—' : `${(funnel.median_payment_seconds / 60).toFixed(1)} 分钟`],
                ].map(([label, value]) => <div key={label} className="home-stat"><dt>{label}</dt><dd>{value}</dd></div>)}
              </dl>
              <p className="mt-3 text-xs text-muted-foreground">按下单日期统计该批订单的当前进度，排除钱包充值。</p>
            </> : <p className="mt-2 text-xs text-muted-foreground">{funnelQuery.isError ? '订单漏斗暂时无法加载。' : '正在统计订单漏斗…'}</p>}
          </section>
          <div className="flex gap-2">
            {(['amount', 'visits'] as const).map((type) => <button key={type} type="button" aria-pressed={metric === type}
              className="spec-chip aria-pressed:border-primary" onClick={() => setMetric(type)}>{type === 'amount' ? '营业额趋势' : '访客趋势'}</button>)}
          </div>
          <svg viewBox="0 0 600 140" className="w-full rounded-lg border border-border bg-input" role="img" aria-label={`${start} 至 ${end} ${metricLabel}趋势`}>
            <path d="M0 15H600 M0 70H600 M0 125H600" stroke="var(--border)" fill="none" />
            {days.length === 1
              ? <circle cx="300" cy={125 - 110 * days[0][metric] / peak} r="5" fill="var(--neon-cyan)" />
              : <polyline points={points} fill="none" stroke="var(--neon-cyan)" strokeWidth="3" vectorEffect="non-scaling-stroke" />}
          </svg>
          <details className="rounded-lg border border-border px-3 py-2 text-sm">
            <summary className="cursor-pointer">查看每日明细</summary>
            <div className="mt-2 max-h-60 overflow-auto">
              <table className="w-full text-left text-xs tabular-nums">
                <thead><tr><th scope="col">日期</th><th scope="col">营业额</th><th scope="col">访客</th></tr></thead>
                <tbody>{days.map((day) => <tr key={day.day}><td>{day.day}</td><td>¥{formatYuan(day.amount)}</td><td>{day.visits}</td></tr>)}</tbody>
              </table>
            </div>
          </details>
          <h3 className="text-sm font-semibold">支付方式分布</h3>
          {!channels.length ? <p className="text-sm text-muted-foreground">所选日期内暂无确认收款订单。</p> : (
            <ul className="space-y-3">
              {channels.map(({ channel, orders, amount }) => (
                <li key={channel} className="space-y-1 text-xs">
                  <div className="flex justify-between gap-2">
                    <span>{PAYMENT_LABEL[channel] || '未记录渠道'}</span><span>{orders} 单 · ¥{formatYuan(amount)}</span>
                  </div>
                  <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-input"><div className="h-full rounded-full bg-linear-to-r from-primary to-neon-cyan" style={{ width: `${100 * orders / totalOrders}%` }} /></div>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-muted-foreground">营业额按商品确认收款统计，未扣退款。访客按同一浏览器每日去重，区间累计为各日访客数之和。</p>
        </>}
    </section>
  );
}
