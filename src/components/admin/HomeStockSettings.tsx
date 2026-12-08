import { useState } from 'react';
import { toast } from 'sonner';
import { patchSiteSetting, useInvalidateSettings, useSiteSettings } from '@/lib/queries';

const STOCK_OPTIONS = ['充足', '少量', '紧张'];

export function HomeStockSettings() {
  const { data: settings } = useSiteSettings();
  const invalidate = useInvalidateSettings();
  const [motionDraft, setMotionDraft] = useState<boolean>();
  const [draft, setDraft] = useState<string>();
  const [saving, setSaving] = useState(false);
  const saved = settings?.home_metrics?.stock_status;
  const stock = draft ?? (saved && STOCK_OPTIONS.includes(saved) ? saved : '紧张');

  const motion = motionDraft ?? settings?.home_metrics?.horizon_motion ?? true;

  async function save() {
    setSaving(true);
    try {
      await patchSiteSetting('home_metrics', { ...(draft !== undefined && { stock_status: stock }), ...(motionDraft !== undefined && { horizon_motion: motionDraft }) });
      await invalidate();
      setDraft(undefined);
      setMotionDraft(undefined);
      toast.success('首页展示设置已保存');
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
      <h2 className="font-semibold">首页展示</h2>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={motion} disabled={saving || !settings} onChange={e => setMotionDraft(e.target.checked)} />
        播放首页黑洞动画
      </label>
      <label htmlFor="home-stock-status" className="block text-sm font-semibold">首页可用库存</label>
      <div className="flex gap-2">
        <select id="home-stock-status" className="rounded-lg border border-border bg-input px-3 py-2 text-sm"
          value={stock} onChange={(event) => setDraft(event.target.value)} disabled={saving}>
          {STOCK_OPTIONS.map((option) => <option key={option}>{option}</option>)}
        </select>
        <button className="rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50"
          disabled={saving || (draft === undefined && motionDraft === undefined)}>保存</button>
      </div>
    </form>
  );
}
