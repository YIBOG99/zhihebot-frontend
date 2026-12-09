import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/supabase/client';

export function SiteBlockPanel() {
  const [order, setOrder] = useState('');
  const [armed, setArmed] = useState('');
  const [busy, setBusy] = useState(false);
  const blocks = useQuery({queryKey: ['admin-site-blocks'], queryFn: async () => {
    const { data, error } = await supabase.rpc('admin_site_block_list', {});
    if (error) throw error;
    return data ?? [];
  }});
  async function apply(id: string, action: 'block' | 'release') {
    const key = action + id;
    if (armed !== key) { setArmed(key); return; }
    setBusy(true);
    try {
      const {data, error} = await supabase.rpc('admin_site_block', {_order:id, _action:action});
      if (error) throw error;
      toast.success(action === 'block' ? '封禁生效，共 ' + data + ' 项标识' : '已解除这笔订单发起的封禁');
      setOrder('');
      await blocks.refetch();
    } catch (error) { toast.error(error instanceof Error ? error.message : '操作失败，请检查订单号与管理员权限'); }
    finally { setBusy(false); setArmed(''); }
  }
  return <section className="space-y-3 rounded-xl border border-border bg-card p-4">
    <h3 className="font-semibold">最高级别 · 全站封禁</h3>
    <p className="text-sm text-muted-foreground">输入订单号，封禁已记录的账号、邮箱、手机号、设备和 IP。登录客户会一并关联该账号的历史订单。共享同一 IP 的访客也会被拦截。</p>
    <div className="flex flex-wrap gap-2"><input aria-label="封禁来源订单号" placeholder="订单号" value={order}
      onChange={e=>{setOrder(e.target.value.trim().toUpperCase());setArmed('');}} className="rounded-lg border border-border bg-input px-3 py-2"/>
      <button disabled={busy || !order} onClick={()=>apply(order,'block')} className="rounded-lg border border-danger px-3 text-danger">{armed==='block'+order?'确认全站封禁':'全站封禁'}</button></div>
    {blocks.isError && <p role="alert">封禁记录读取失败</p>}
    {blocks.data?.map(row=><div key={row.order_id} className="flex flex-wrap items-center gap-3 text-sm">
      <span>{row.order_id} · {row.identifiers} 项标识</span><button disabled={busy} onClick={()=>apply(row.order_id,'release')} className="text-primary">{armed==='release'+row.order_id?'确认解除':'解除封禁'}</button>
    </div>)}
  </section>;
}
