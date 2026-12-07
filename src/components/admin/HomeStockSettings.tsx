import { useState } from 'react';
import { toast } from 'sonner';
import { patchSiteSetting, useInvalidateSettings, useSiteSettings } from '@/lib/queries';

const STOCK_OPTIONS = ['充足', '少量', '紧张'];

export function HomeStockSettings() {
  const { data: settings } = useSiteSettings();
  const invalidate = useInvalidateSettings();
  const [draft, setDraft] = useState<string>();
  const [saving, setSaving] = useState(false);
  const saved = settings?.home_metrics?.stock_status;
  const stock = draft ?? (saved && STOCK_OPTIONS.includes(saved) ? saved : '紧张');

  async function save() {
    setSaving(true);
    try {
      await patchSiteSetting('home_metrics', { stock_status: stock });
      await invalidate();
      setDraft(undefined);
      toast.success('首页库存状态已保存');
    } catch {
      toast.error('保存失败，请重试');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="space-y-3 rounded-xl border border-border bg-card p-5" onSubmit={(event) => {
      event.preventDefault();
      void save();
    }}>
      <label htmlFor="home-stock-status" className="block text-sm font-semibold">首页可用库存</label>
      <div className="flex gap-2">
        <select id="home-stock-status" className="rounded-lg border border-border bg-input px-3 py-2 text-sm"
          value={stock} onChange={(event) => setDraft(event.target.value)} disabled={saving}>
          {STOCK_OPTIONS.map((option) => <option key={option}>{option}</option>)}
        </select>
        <button className="rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50"
          disabled={saving || draft === undefined}>保存</button>
      </div>
    </form>
  );
}
