import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Mail, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/supabase/client';

const statuses: Record<string, string> = {
  accepted: '发送成功 · 服务商已接收',
  failed: '最近一次发送失败',
  sending: '发送中',
  queued: '已入队',
  disabled: '商品未启用邮件发货',
  unavailable: '暂无可发送地址或订单已关闭',
  waiting: '等待商品交付',
};

export function DeliveryMailPanel() {
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const [sending, setSending] = useState<string | null>(null);
  const health = useQuery({
    queryKey: ['delivery-mail-health'],
    queryFn: async () => {
      const response = await fetch('/api/zpay/health', { cache: 'no-store' });
      if (!response.ok) throw new Error('发送服务状态不可用');
      return (await response.json()).deliveryEmailConfigured === true;
    },
    refetchInterval: 30_000,
  });
  const rows = useQuery({
    queryKey: ['admin-delivery-email', search],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_delivery_email_rows', { _search: search });
      if (error) throw error;
      return data ?? [];
    },
    refetchInterval: 12_000,
  });

  async function resend(id: string) {
    if (sending || health.data !== true) return;
    setSending(id);
    try {
      const { data, error } = await supabase.rpc('admin_requeue_delivery_email', { _order_id: id });
      if (error) throw error;
      if (data) toast.success('已加入发货队列');
      else toast.info('邮件正在处理，或此订单暂不能发送。');
      await rows.refetch();
    } catch {
      toast.error('重发失败，请重试');
    } finally {
      setSending(null);
    }
  }

  return (
    <section className="experience-panel space-y-4">
      <h1 className="experience-title"><Mail size={17} /> 邮件发货</h1>
      <p className="text-sm text-muted-foreground">
        {health.isLoading ? '正在检查发送服务…' : health.isError ? '暂时无法确认发送服务状态。'
          : health.data ? '发送服务已配置。成功状态表示邮件服务商已接收。' : 'Resend 尚未配置，队列会保留，配置后开始处理。'}
      </p>
      <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); setSearch(input.trim()); if (search === input.trim()) void rows.refetch(); }}>
        <input className="min-w-0 flex-1 rounded-xl border border-border bg-input px-3 py-2 text-sm" aria-label="搜索邮件发货订单" placeholder="输入商城订单号" value={input} onChange={(event) => setInput(event.target.value)} maxLength={64} />
        <button className="spec-chip">搜索</button>
      </form>
      {rows.isPending ? <p role="status">读取发货记录中…</p>
        : rows.isError ? <button type="button" className="spec-chip" onClick={() => void rows.refetch()}>重新加载记录</button>
        : rows.data?.length === 0 ? <p>没有相符的订单。</p> : (
          <ul className="grid gap-3">
            {rows.data?.map((row) => (
              <li key={row.order_id} className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-border bg-input/65 p-3">
                <div className="min-w-0 space-y-1 text-sm">
                  <strong className="break-all font-mono text-xs">{row.order_id}</strong>
                  <p className="break-words">{row.title ?? '商品订单'}</p>
                  <p className="break-all text-xs text-muted-foreground">{row.recipient ?? '未填写邮箱'}</p>
                  <p className={row.state === 'failed' ? 'text-danger' : row.state === 'accepted' ? 'text-success' : 'text-muted-foreground'}>
                    {statuses[row.state] ?? '未知状态'}{row.attempts > 0 && ` · 尝试 ${row.attempts} 次`}
                  </p>
                  {row.sent_at && <p className="text-xs text-muted-foreground">{new Date(row.sent_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}</p>}
                  {row.last_error && <p className="font-mono text-xs text-muted-foreground">{row.last_error}</p>}
                </div>
                {row.can_resend && <button type="button" disabled={!!sending || health.data !== true} className="spec-chip disabled:opacity-50" onClick={() => void resend(row.order_id)}>
                  <RefreshCw size={13} /> {sending === row.order_id ? '处理中…' : row.state === 'waiting' ? '发送邮件' : '重发邮件'}
                </button>}
              </li>
            ))}
          </ul>
        )}
    </section>
  );
}
