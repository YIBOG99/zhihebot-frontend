import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { readSiteSetting, patchSiteSetting, useInvalidateSettings } from '@/lib/queries';

interface RateLimitConfig {
  max_orders?: number;
  cap_window_seconds?: number;
  cap_window_unit?: 'seconds' | 'minutes';
}

export function CaptchaConfigCard() {
  const invalidate = useInvalidateSettings();
  const [maxOrders, setMaxOrders] = useState('8');
  const [duration, setDuration] = useState('5');
  const [unit, setUnit] = useState<'seconds' | 'minutes'>('minutes');
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let mounted = true;
    void readSiteSetting<RateLimitConfig>('captcha').then(config => {
      if (!mounted) return;
      if (config?.max_orders != null) setMaxOrders(String(config.max_orders));
      if (config?.cap_window_seconds != null) setDuration(String(config.cap_window_seconds));
      if (config?.cap_window_unit != null) setUnit(config.cap_window_unit);
      setReady(true);
    }).catch(() => { if (mounted) setFailed(true); });
    return () => { mounted = false; };
  }, []);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const orders = Number(maxOrders);
    const windowLength = Number(duration);
    if (!Number.isInteger(orders) || orders < 1 || orders > 100 ||
        !Number.isInteger(windowLength) || windowLength < 1 || windowLength > (unit === 'minutes' ? 60 : 3600)) {
      toast.error('请输入有效的下单上限和时间窗口');
      return;
    }
    setSaving(true);
    try {
      await patchSiteSetting('captcha', { max_orders: orders, cap_window_seconds: windowLength, cap_window_unit: unit });
      invalidate();
      toast.success('下单频控已保存');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败，请稍后重试');
    } finally {
      setSaving(false);
    }
  }

  const field = 'mt-1 w-full rounded-lg border border-border bg-input px-3 py-2 text-sm text-foreground';
  return (
    <form onSubmit={save} className="space-y-4 rounded-xl border border-border bg-card p-5">
      <h2 className="font-semibold text-foreground">下单频控</h2>
      {failed ? <p className="text-sm text-danger">配置读取失败，请刷新后重试。</p> : (
        <>
          <p className="text-xs text-muted-foreground">同一个邮箱或手机号在设定时间内可以提交的订单数。白名单可在「频控」页管理。</p>
          <fieldset disabled={!ready || saving} className="grid gap-3 sm:grid-cols-3">
            <label className="text-xs text-muted-foreground">订单上限
              <input type="number" min={1} max={100} required value={maxOrders} onChange={event => setMaxOrders(event.target.value)} className={field} />
            </label>
            <label className="text-xs text-muted-foreground">时间窗口
              <input type="number" min={1} max={unit === 'minutes' ? 60 : 3600} required value={duration} onChange={event => setDuration(event.target.value)} className={field} />
            </label>
            <label className="text-xs text-muted-foreground">时间单位
              <select value={unit} onChange={event => setUnit(event.target.value === 'minutes' ? 'minutes' : 'seconds')} className={field}>
                <option value="minutes">分钟</option>
                <option value="seconds">秒</option>
              </select>
            </label>
          </fieldset>
          <button disabled={!ready || saving} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
            {saving ? '保存中…' : '保存频控'}
          </button>
        </>
      )}
    </form>
  );
}
