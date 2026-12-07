import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/supabase/client';

const control = 'rounded-xl border border-border bg-input px-3 py-2 text-sm';
const pageSize = 25;
const time = (value: string) => new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });

export function DeviceBlockPanel() {
  const [order, setOrder] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [device, setDevice] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState('');
  const cache = useQueryClient();
  const devices = useQuery({
    queryKey: ['order-device-observations', search],
    queryFn: async () => {
      let query = supabase.from('store_order_devices').select('*').order('created_at', { ascending: false }).limit(15);
      if (search) query = query.eq('order_id', search);
      const { data, error } = await query;
      if (error) throw error;
      return data;
    },
  });
  const blocks = useQuery({
    queryKey: ['device-blocks', page],
    queryFn: async () => {
      const { data, error } = await supabase.from('store_device_blocks').select('*')
        .order('created_at', { ascending: false }).order('device_hash').range(page * pageSize, (page + 1) * pageSize);
      if (error) throw error;
      return data;
    },
  });
  async function update(fingerprint: string, remove: boolean) {
    if (busy) return;
    if (!/^[0-9a-f]{64}$/.test(fingerprint)) { toast.error('请选择已采集的设备或填写完整指纹'); return; }
    setBusy(true);
    setConfirm('');
    try {
      const { error } = remove
        ? await supabase.from('store_device_blocks').delete().eq('device_hash', fingerprint)
        : await supabase.from('store_device_blocks').insert({ device_hash: fingerprint, reason: reason.trim() });
      if (error) {
        toast.error(error.code === '23505' ? '该设备已在黑名单里' : '操作失败，请刷新后重试');
        return;
      }
      if (!remove) { setDevice(''); setReason(''); setPage(0); }
      await cache.invalidateQueries({ queryKey: ['device-blocks'] });
      toast.success(remove ? '已解除设备拉黑' : '已拉黑设备');
    } catch {
      toast.error('网络异常，请重试');
    } finally {
      setBusy(false);
    }
  }

  return <section className="space-y-4 rounded-xl border border-border bg-card p-4 sm:p-6">
    <h3 className="font-semibold">设备黑名单</h3>
    <p className="text-sm text-muted-foreground">新订单会记录浏览器指纹。可按订单号找到设备并拉黑，阻止该浏览器继续下单及发起付款。</p>
    <form className="flex min-w-0 flex-wrap gap-2" onSubmit={event => { event.preventDefault(); setSearch(order.trim().toUpperCase()); }}>
      <input aria-label="订单号" className={control + ' min-w-0 flex-1'} placeholder="订单号，留空显示最近记录" value={order} maxLength={80} onChange={event => setOrder(event.target.value)} />
      <button className={control}>查找设备</button>
      <button className={control} type="button" onClick={() => void devices.refetch()}>刷新</button>
    </form>
    <div className="grid gap-2 sm:grid-cols-2">
      {devices.data?.map(row => <button type="button" key={row.order_id} onClick={() => { setDevice(row.device_hash); setConfirm(''); }}
        aria-pressed={device === row.device_hash} className={control + ' min-w-0 text-left aria-pressed:border-primary'}>
        <span className="block break-all">{row.order_id}</span>
        <span className="block truncate font-mono text-xs text-muted-foreground">{row.device_hash}</span>
        <span className="block text-xs text-muted-foreground">{time(row.created_at)}</span>
      </button>)}
    </div>
    {devices.isError && <p className="text-sm text-danger">读取设备失败，请刷新。</p>}
    {devices.data?.length === 0 && <p className="text-sm text-muted-foreground">暂无设备记录。上线前的旧订单没有设备指纹。</p>}
    <form className="grid gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]" onSubmit={event => {
      event.preventDefault();
      const key = device.trim().toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(key)) { toast.error('请选择设备或填写完整指纹'); return; }
      if (confirm === 'add:' + key) void update(key, false);
      else { const value = 'add:' + key; setConfirm(value); window.setTimeout(() => setConfirm(current => current === value ? '' : current), 3000); }
    }}>
      <input aria-label="设备指纹" className={control + ' min-w-0 font-mono'} placeholder="设备指纹" maxLength={64} required value={device} onChange={event => { setDevice(event.target.value); setConfirm(''); }} />
      <input aria-label="设备拉黑原因" className={control + ' min-w-0'} placeholder="原因（选填）" maxLength={300} value={reason} onChange={event => setReason(event.target.value)} />
      <button disabled={busy} className={control + ' text-danger'}>{confirm.startsWith('add:') ? '再次点击确认拉黑' : '拉黑设备'}</button>
    </form>
    <h4 className="text-sm font-semibold">生效中的设备黑名单</h4>
    {blocks.isError && <button className={control} onClick={() => void blocks.refetch()}>名单读取失败，点击重试</button>}
    {blocks.data?.length === 0 && <p className="text-sm text-muted-foreground">暂无拉黑记录</p>}
    {blocks.data?.slice(0, pageSize).map(row => <div key={row.device_hash} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3">
      <div className="min-w-0">
        <div className="break-all font-mono text-xs">{row.device_hash}</div>
        <div className="break-words text-xs text-muted-foreground">{row.reason || '未填写原因'} · {time(row.created_at)}</div>
      </div>
      <button className={control} disabled={busy} onClick={() => {
        if (confirm === row.device_hash) void update(row.device_hash, true);
        else { setConfirm(row.device_hash); window.setTimeout(() => setConfirm(current => current === row.device_hash ? '' : current), 3000); }
      }}>{confirm === row.device_hash ? '再次点击确认解除' : '解除拉黑'}</button>
    </div>)}
    <div className="flex items-center gap-3 text-sm">
      <button className={control} disabled={!page} onClick={() => setPage(page - 1)}>上一页</button>
      <span>第 {page + 1} 页</span>
      <button className={control} disabled={(blocks.data?.length ?? 0) <= pageSize} onClick={() => setPage(page + 1)}>下一页</button>
    </div>
  </section>;
}
