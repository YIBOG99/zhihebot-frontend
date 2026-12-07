import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase, type CustomerSummary } from '@/supabase/client';
import { formatYuan } from '@/lib/utils';
import { orderStatusLabel } from '@/lib/order-status';

const pageSize = 30;
const panel = 'min-w-0 space-y-4 rounded-xl border border-border bg-card p-4 sm:p-6';
const row = 'min-w-0 rounded-lg border border-border bg-surface-2/50 p-3 [overflow-wrap:anywhere]';
const button = 'rounded-lg border border-border px-3 py-2 text-sm hover:border-primary disabled:opacity-50';
const input = 'w-full min-w-0 rounded-lg border border-border bg-input px-3 py-2 text-sm';
const formatTime = (value: string | null) => value
  ? new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '—';

function Paging({ page, setPage, more }: { page: number; setPage: (page: number) => void; more: boolean }) {
  return <div className="flex flex-wrap items-center gap-3 text-sm">
    <button className={button} disabled={page === 0} onClick={() => setPage(page - 1)}>上一页</button>
    <span>第 {page + 1} 页</span>
    <button className={button} disabled={!more} onClick={() => setPage(page + 1)}>下一页</button>
  </div>;
}

function AccessToggle({ blockId, userId }: { blockId?: string | null; userId?: string }) {
  const [armedUntil, setArmedUntil] = useState(0);
  const [busy, setBusy] = useState(false);
  const query = useQueryClient();
  const label = blockId ? '解除拉黑' : '拉黑账号';
  async function apply() {
    if (Date.now() >= armedUntil) {
      const expiry = Date.now() + 3000;
      setArmedUntil(expiry);
      window.setTimeout(() => setArmedUntil(current => current === expiry ? 0 : current), 3000);
      return;
    }
    setArmedUntil(0);
    setBusy(true);
    try {
      const { error } = blockId
        ? await supabase.from('store_access_blocks').delete().eq('id', blockId)
        : await supabase.from('store_access_blocks').insert({ user_id: userId, reason: '后台手动拉黑' });
      if (error) throw error;
      await Promise.all([query.invalidateQueries({ queryKey: ['admin-customers'] }),
        query.invalidateQueries({ queryKey: ['admin-ip-blocks'] })]);
      toast.success(blockId ? '已解除拉黑' : '已拉黑账号');
    } catch {
      toast.error('更新失败，请刷新后重试');
    } finally {
      setBusy(false);
    }
  }
  return <button type="button" className={button + ' text-danger'} disabled={busy} onClick={apply}>
    {busy ? '处理中…' : armedUntil ? '再次点击确认' + label : label}
  </button>;
}

export function IpBlockPanel() {
  const [address, setAddress] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(0);
  const blocks = useQuery({
    queryKey: ['admin-ip-blocks', page],
    queryFn: async () => {
      const { data, error } = await supabase.from('store_access_blocks').select('*').not('ip', 'is', null)
        .order('created_at', { ascending: false }).order('id').range(page * pageSize, (page + 1) * pageSize);
      if (error) throw error;
      return data;
    },
  });
  async function add(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    const ip = address.trim();
    if (!/^[\da-f:.]+$/i.test(ip)) { toast.error('请输入单个 IPv4 或 IPv6 地址'); return; }
    setBusy(true);
    try {
      const { error } = await supabase.from('store_access_blocks').insert({ ip, reason: reason.trim() });
      if (error) {
        toast.error(error.code === '23505' ? '该 IP 已在黑名单' : error.code === '22P02' ? 'IP 地址格式无效' : '添加失败，请重试');
        return;
      }
      setAddress('');
      setReason('');
      setPage(0);
      await blocks.refetch();
      toast.success('IP 已拉黑');
    } finally {
      setBusy(false);
    }
  }
  return <section className={panel}>
    <h3 className="font-semibold">IP 黑名单</h3>
    <p className="text-sm text-muted-foreground">支持单个 IPv4 或 IPv6。生效后，该 IP 无法通过商城下单、发起付款、充值或自助查单。</p>
    <form onSubmit={add} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
      <input className={input} aria-label="IP 地址" placeholder="IPv4 或 IPv6 地址" required maxLength={45} value={address} onChange={e => setAddress(e.target.value)} />
      <input className={input} aria-label="拉黑原因" placeholder="原因（选填）" maxLength={300} value={reason} onChange={e => setReason(e.target.value)} />
      <button className={button} disabled={busy}>拉黑 IP</button>
    </form>
    {blocks.isLoading && <p>加载中…</p>}
    {blocks.isError && <button className={button} onClick={() => blocks.refetch()}>加载失败，点击重试</button>}
    {blocks.data?.length === 0 && <p className="text-sm text-muted-foreground">暂无记录</p>}
    {blocks.data?.slice(0, pageSize).map(item => <article key={item.id} className={row + ' flex flex-wrap items-center justify-between gap-3'}>
      <div><div className="font-mono">{item.ip}</div><small className="text-muted-foreground">{item.reason || '未填写原因'} · {formatTime(item.created_at)}</small></div>
      <AccessToggle blockId={item.id} />
    </article>)}
    <Paging page={page} setPage={setPage} more={(blocks.data?.length ?? 0) > pageSize} />
  </section>;
}

function CustomerHistory({ customer }: { customer: CustomerSummary }) {
  const [page, setPage] = useState(0);
  const details = useQuery({
    queryKey: ['admin-customers', customer.id, page],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_customer_detail', { _id: customer.id, _offset: page * pageSize });
      if (error) throw error;
      return data;
    },
  });
  return <section className="space-y-3 border-t border-border pt-3">
    <dl className="grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
      <div><dt className="text-muted-foreground">账号 ID</dt><dd>{customer.id}</dd></div>
      <div><dt className="text-muted-foreground">注册时间</dt><dd>{formatTime(customer.created_at)}</dd></div>
      <div><dt className="text-muted-foreground">上次登录</dt><dd>{formatTime(customer.last_sign_in_at)}</dd></div>
      <div><dt className="text-muted-foreground">邮箱验证</dt><dd>{formatTime(customer.verified_at)}</dd></div>
      <div><dt className="text-muted-foreground">手机号</dt><dd>{customer.phone ?? '—'}</dd></div>
      <div><dt className="text-muted-foreground">可用余额</dt><dd>{formatYuan(customer.balance)}</dd></div>
      {details.data && <>
        <div><dt className="text-muted-foreground">累计充值</dt><dd>{formatYuan(details.data.recharged)}</dd></div>
        <div><dt className="text-muted-foreground">累计余额消费</dt><dd>{formatYuan(details.data.spent)}</dd></div>
      </>}
    </dl>
    <h4 className="font-semibold">历史订单</h4>
    {details.isLoading && <p>加载中…</p>}
    {details.isError && <button className={button} onClick={() => details.refetch()}>读取失败，点击重试</button>}
    {details.data?.orders.length === 0 && <p className="text-sm text-muted-foreground">暂无历史订单</p>}
    {details.data?.orders.slice(0,pageSize).map(order => <div className={row} key={order.id}>
      <div className="flex flex-wrap justify-between gap-2"><strong>{order.title || '商品'} × {order.quantity}</strong><span>{formatYuan(order.amount)} · {orderStatusLabel(order)}</span></div>
      <small className="text-muted-foreground">{order.id} · {formatTime(order.created_at)}{order.payment_method && ' · ' + (paymentNames[order.payment_method.replace(/^zpay_/, '')] || order.payment_method)}</small>
    </div>)}
    <Paging page={page} setPage={setPage} more={(details.data?.orders.length ?? 0) > pageSize} />
  </section>;
}

export function CustomerRelationsPanel() {
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string>();
  const customers = useQuery({
    queryKey: ['admin-customers', search, page],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('admin_customers', { _search: search, _offset: page * pageSize });
      if (error) throw error;
      return data;
    },
  });
  return <section className={panel}>
    <h2 className="text-lg font-semibold">客户关系</h2>
    <form className="flex gap-2" onSubmit={e => { e.preventDefault(); setPage(0); setSelected(undefined); setSearch(draft.trim()); }}>
      <input className={input} aria-label="搜索客户" placeholder="搜索昵称、邮箱、手机号或账号 ID" maxLength={150} value={draft} onChange={e => setDraft(e.target.value)} />
      <button className={button + ' shrink-0'}>搜索</button>
    </form>
    {customers.isLoading && <p>加载中…</p>}
    {customers.isError && <button className={button} onClick={() => customers.refetch()}>加载失败，点击重试</button>}
    {customers.data?.length === 0 && <p className="text-sm text-muted-foreground">暂无匹配客户</p>}
    {customers.data?.slice(0, pageSize).map(customer => <article key={customer.id} className={row + ' space-y-3'}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" aria-expanded={selected === customer.id} className="min-w-0 text-left" onClick={() => setSelected(selected === customer.id ? undefined : customer.id)}>
          <strong>{customer.username || '未设置昵称'}</strong>{customer.block_id && <span className="ml-2 text-sm text-danger">已拉黑</span>}
          <span className="block text-sm text-muted-foreground">{customer.email ?? '无邮箱'} · 查看详情</span>
        </button>
        {!customer.is_admin && <AccessToggle blockId={customer.block_id} userId={customer.id} />}
      </div>
      {selected === customer.id && <CustomerHistory customer={customer} />}
    </article>)}
    <Paging page={page} setPage={setPage} more={(customers.data?.length ?? 0) > pageSize} />
  </section>;
}

const paymentStates: Record<string, string> = { created: '待核账', paid: '已核验 · 待交付', settled: '已处理', review: '需人工复核' };
const paymentNames: Record<string, string> = { alipay1: '支付宝 1', alipay2: '支付宝 2', wechat: '微信支付', balance: '余额支付' };

export function ReconciliationPanel() {
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(0);
  const ledger = useQuery({
    queryKey: ['admin-reconciliation', filter, page],
    refetchInterval: 30_000,
    queryFn: async () => {
      let query = supabase.from('zpay_transactions').select('order_id,provider_order_no,provider_trade_no,amount,channel,state,paid_at,settled_at,last_checked_at');
      if (filter) query = query.eq('state', filter);
      const { data, error } = await query.order('created_at', { ascending: false }).order('provider_order_no')
        .range(page * pageSize, (page + 1) * pageSize);
      if (error) throw error;
      return data;
    },
  });
  return <section className={panel}>
    <h2 className="text-lg font-semibold">资金巡账</h2>
    <p className="text-sm text-muted-foreground">ZPAY 巡账每分钟调度。已核验表示支付网关确认付款。实际结算到银行的金额以网关结算单与银行流水为准。</p>
    <div className="flex flex-wrap gap-2">
      <select className={input + ' sm:w-auto'} aria-label="巡账状态" value={filter} onChange={e => { setFilter(e.target.value); setPage(0); }}>
        <option value="">所有状态</option>
        {Object.entries(paymentStates).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <button className={button} disabled={ledger.isFetching} onClick={() => ledger.refetch()}>{ledger.isFetching ? '读取中…' : '刷新流水'}</button>
    </div>
    {ledger.isError && <p className="text-danger">流水读取失败，请重试。</p>}
    {ledger.data?.length === 0 && <p className="text-sm text-muted-foreground">暂无相关流水</p>}
    {ledger.data?.slice(0, pageSize).map(tx => <article key={tx.provider_order_no} className={row}>
      <div className="mb-2 flex flex-wrap justify-between gap-2"><strong>{tx.order_id}</strong><span>{formatYuan(tx.amount)} · {paymentNames[tx.channel] ?? tx.channel} · <span className={tx.state === 'review' ? 'text-warning' : 'text-foreground'}>{paymentStates[tx.state]}</span></span></div>
      <dl className="grid gap-2 text-xs sm:grid-cols-2 lg:grid-cols-3">
        <div><dt className="text-muted-foreground">商户单号</dt><dd>{tx.provider_order_no}</dd></div>
        <div><dt className="text-muted-foreground">网关交易号</dt><dd>{tx.provider_trade_no ?? '—'}</dd></div>
        <div><dt className="text-muted-foreground">最近主动查询</dt><dd>{formatTime(tx.last_checked_at)}</dd></div>
        <div><dt className="text-muted-foreground">支付核验时间</dt><dd>{formatTime(tx.paid_at)}</dd></div>
        <div><dt className="text-muted-foreground">处理完成时间</dt><dd>{formatTime(tx.settled_at)}</dd></div>
      </dl>
    </article>)}
    <Paging page={page} setPage={setPage} more={(ledger.data?.length ?? 0) > pageSize} />
  </section>;
}
