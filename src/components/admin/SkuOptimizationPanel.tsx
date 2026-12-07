import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/supabase/client';
import { useInvalidateShop } from '@/lib/queries';

export function SkuOptimizationPanel() {
  const categories = useQuery({
    queryKey: ['admin-sku-categories'],
    queryFn: async () => {
      const { data, error } = await supabase.from('categories').select('slug,name').order('sort_order').order('slug');
      if (error) throw error;
      return data;
    },
  });
  const [category, setCategory] = useState('');
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState<number>();
  const invalidate = useInvalidateShop();

  async function optimize(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setChanged(undefined);
    try {
      const { data, error } = await supabase.rpc('admin_optimize_sku', { _category: category || null });
      if (error) throw error;
      setChanged(data);
      invalidate();
      toast.success(data ? `已更新 ${data} 个 SKU 的排序` : '商品排序已是最新');
    } catch {
      toast.error('优化失败，请稍后重试');
    } finally {
      setBusy(false);
    }
  }

  return <section className="space-y-4 rounded-xl border border-border bg-card p-4 sm:p-6">
    <h2 className="text-lg font-semibold">SKU 优化</h2>
    <p className="text-sm text-muted-foreground">按各专区内的价格从低到高重排 SKU。此操作只更新排序值。</p>
    <form className="flex flex-wrap items-end gap-3" onSubmit={optimize}>
      <label className="grid min-w-0 gap-1.5 text-sm">商品专区
        <select className="max-w-full rounded-xl border border-border bg-input px-3 py-2" disabled={busy}
          value={category} onChange={event => { setCategory(event.target.value); setChanged(undefined); }}>
          <option value="">全部专区</option>
          {categories.data?.map(item => <option key={item.slug} value={item.slug}>{item.name}</option>)}
        </select>
      </label>
      <button className="rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60"
        disabled={busy}>{busy ? '正在优化…' : '一键优化 SKU'}</button>
    </form>
    {categories.isError && <button className="text-sm text-danger" onClick={() => void categories.refetch()}>专区加载失败，点击重试</button>}
    {changed !== undefined && <p role="status" className="text-sm text-muted-foreground">{changed ? `已更新 ${changed} 个 SKU` : '排序已是最新'}。</p>}
  </section>;
}
