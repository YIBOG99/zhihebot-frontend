import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/supabase/client';
import { useSiteSettings } from '@/lib/queries';
import type { CheckoutChannel, CheckoutChannelRules } from '@/lib/types';

const channels = [['alipay', '支付宝1'], ['alipay_qr', '支付宝2'], ['wechat', '微信支付']] as const;
type Draft = Record<CheckoutChannel, { enabled: boolean; rate: string }>;

export function CheckoutChannelSettings() {
  const query = useSiteSettings();
  const client = useQueryClient();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const rules = query.data?.checkout_channels;
  useEffect(() => {
    if (!rules) return;
    setDraft(Object.fromEntries(channels.map(([id]) => [id, { enabled: rules[id].enabled, rate: String(rules[id].rate) }])) as Draft);
  }, [rules]);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!draft || saving) return;
    if (channels.some(([id]) => !/^\d{1,3}(\.\d{1,2})?$/.test(draft[id].rate) || Number(draft[id].rate) > 100)) {
      toast.error('手续费率须为 0–100%，最多两位小数');
      return;
    }
    const value = Object.fromEntries(channels.map(([id]) => [id, { enabled: draft[id].enabled, rate: Number(draft[id].rate) }])) as CheckoutChannelRules;
    setSaving(true);
    try {
      const { error } = await supabase.from('site_settings').upsert({ key: 'checkout_channels', value, updated_at: new Date().toISOString() });
      if (error) throw error;
      await client.invalidateQueries({ queryKey: ['site-settings'] });
      toast.success('支付通道设置已保存');
    } catch { toast.error('保存失败，请重试'); }
    finally { setSaving(false); }
  }
  return (
    <form onSubmit={(event) => void save(event)} className="space-y-4 rounded-xl border border-border bg-card p-5">
      <h2 className="font-semibold">ZPAY 通道与手续费</h2>
      <p className="text-sm text-muted-foreground">全站隐藏优先于商品设置。费率按商品金额计算，四舍五入到分。</p>
      {!draft ? <button type="button" onClick={() => void query.refetch()} className="text-sm text-primary">加载通道设置</button> :
        <>
          {channels.map(([id, label]) => (
            <div key={id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft[id].enabled}
                onChange={(e) => setDraft({ ...draft, [id]: { ...draft[id], enabled: e.target.checked } })} /> 显示{label}</label>
              <label className="flex items-center gap-2 text-sm">手续费率
                <input type="text" inputMode="decimal" maxLength={6} value={draft[id].rate}
                  onChange={(e) => setDraft({ ...draft, [id]: { ...draft[id], rate: e.target.value } })}
                  className="w-20 rounded-lg border border-border bg-input px-2 py-1" />%
              </label>
            </div>
          ))}
          <button type="submit" disabled={saving} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">{saving ? '保存中…' : '保存支付设置'}</button>
        </>}
    </form>
  );
}
