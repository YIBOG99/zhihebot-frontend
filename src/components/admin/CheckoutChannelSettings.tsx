import { ImageUploadField } from '@/components/ImageUploadField';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { patchSiteSetting, readSiteSetting } from '@/lib/queries';
import type { CheckoutChannelRules, PaymentChannels } from '@/lib/types';
import { isPaymentVisible, MANAGED_PAYMENT_CHANNELS, type PaymentVisibilityKey } from '@/lib/pay-channels';
import { UsdtSettingsCard } from './UsdtSettingsCard';
import { ZpayDiagnosticCard } from './ZpayDiagnosticCard';

const channels = MANAGED_PAYMENT_CHANNELS;
type Draft = Partial<Record<PaymentVisibilityKey, { enabled: boolean; rate: string }>>;

export function CheckoutChannelSettings() {
  const query = useQuery({ queryKey: ['checkout-channel-settings'], queryFn: () => readSiteSetting<CheckoutChannelRules>('checkout_channels') });
  const payment = useQuery({ queryKey: ['wechat-backup-qr'], queryFn: () => readSiteSetting<PaymentChannels>('payment') });
  const client = useQueryClient();
  const [changes, setChanges] = useState<Draft>({});
  const [saving, setSaving] = useState(false);
  const rules = query.data ?? undefined;
  function value(id: PaymentVisibilityKey) {
    return changes[id] ?? { enabled: isPaymentVisible(id, rules), rate: String(rules?.[id]?.rate ?? 0) };
  }
  function update(id: PaymentVisibilityKey, patch: Partial<ReturnType<typeof value>>) {
    setChanges(current => ({ ...current, [id]: { ...value(id), ...patch } }));
  }
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!query.isSuccess || !Object.keys(changes).length || saving) return;
    if (channels.some(({ id, configurableFee }) => configurableFee && changes[id] && (!/^\d{1,3}(\.\d{1,2})?$/.test(value(id).rate) || Number(value(id).rate) > 100))) {
      toast.error('手续费率须为 0–100%，最多两位小数');
      return;
    }
    if (changes.wechat_backup?.enabled && !/^https:\/\/\S+$/.test(payment.data?.wechat_backup?.qr_url ?? '')) {
      toast.error('请先在下方「微信支付（备用）」模块上传并保存收款码');
      return;
    }
    const settings = Object.fromEntries(channels.filter(({ id }) => changes[id]).map(({ id, configurableFee }) => [id, { enabled: value(id).enabled, rate: configurableFee ? Number(value(id).rate) : 0 }]));
    setSaving(true);
    try {
      await patchSiteSetting('checkout_channels', settings);
      await Promise.all([query.refetch(), client.invalidateQueries({ queryKey: ['site-settings'] })]);
      setChanges({});
      toast.success('支付通道设置已保存');
    } catch { toast.error('保存失败，请重试'); }
    finally { setSaving(false); }
  }
  return (
    <div className="space-y-4">
      <section className="space-y-4 rounded-xl border border-border bg-card p-5">
        <h2 className="font-semibold">支付方式管理</h2>
        <p className="text-sm text-muted-foreground">统一控制新付款可用的支付方式。隐藏后，已发起的付款仍会继续核账。</p>
        {!query.isSuccess ? <button type="button" onClick={() => void query.refetch()} className="text-sm text-primary">{query.isError ? '读取失败，点击重试' : '正在读取支付方式…'}</button> :
          <form onSubmit={event => void save(event)} className="space-y-3">
            {channels.map(({ id, label, configurableFee }) => (
              <div key={id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" disabled={saving} checked={value(id).enabled}
                    onChange={event => update(id, { enabled: event.target.checked })} /> 显示{label}
                </label>
                {configurableFee && <label className="flex items-center gap-2 text-sm">手续费率
                  <input type="text" inputMode="decimal" maxLength={6} disabled={saving} value={value(id).rate}
                    onChange={event => update(id, { rate: event.target.value })}
                    className="w-20 rounded-lg border border-border bg-input px-2 py-1" />%
                </label>}
              </div>
            ))}
            <button type="submit" disabled={saving || !Object.keys(changes).length} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">{saving ? '保存中…' : '保存支付方式'}</button>
          </form>}
        <details className="rounded-lg border border-border p-3">
          <summary className="cursor-pointer text-sm">收款地址与通道检测</summary>
          <div className="mt-3 space-y-3"><UsdtSettingsCard /><ZpayDiagnosticCard /></div>
        </details>
      </section>
      <WechatBackupSettings />
    </div>
  );
}

function WechatBackupSettings() {
  const payment = useQuery({ queryKey: ['wechat-backup-qr'], queryFn: () => readSiteSetting<PaymentChannels>('payment') });
  const client = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [qrDraft, setQrDraft] = useState<string>();
  const [uploading, setUploading] = useState(false);
  const storedQr = payment.data?.wechat_backup?.qr_url ?? '';
  const qrUrl = qrDraft ?? storedQr;
  const qrChanged = qrDraft !== undefined && qrDraft.trim() !== storedQr;

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!payment.isSuccess || !qrChanged || saving || uploading) return;
    if (!/^https:\/\/\S+$/.test(qrUrl.trim())) {
      toast.error('请上传收款码或填写有效的 HTTPS 图片地址');
      return;
    }
    setSaving(true);
    try {
      await patchSiteSetting('payment', { wechat_backup: { qr_url: qrUrl.trim() } });
      await Promise.all([payment.refetch(), client.invalidateQueries({ queryKey: ['site-settings'] })]);
      setQrDraft(undefined);
      toast.success('微信备用收款码已保存');
    } catch {
      toast.error('收款码保存失败，请重试');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-4 rounded-xl border border-border bg-card p-5" aria-labelledby="wechat-backup-heading">
      <h2 id="wechat-backup-heading" className="font-semibold">微信支付（备用）</h2>
      <p className="text-sm text-muted-foreground">上传并保存收款码后，在上方「支付方式管理」勾选「显示微信支付（备用）」并保存。顾客用微信扫码付款，订单由管理员人工核账。</p>
      {payment.isSuccess ? (
        <form onSubmit={event => void save(event)} className="space-y-3">
          <fieldset disabled={saving} className="min-w-0 space-y-2">
            <legend className="text-sm font-medium">备用收款码</legend>
            <ImageUploadField purpose="qr" value={qrUrl} onChange={setQrDraft} onUploadingChange={setUploading} />
          </fieldset>
          <button type="submit" disabled={saving || uploading || !qrChanged || !qrUrl.trim()}
            className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
            {saving ? '保存中…' : '保存备用收款码'}
          </button>
        </form>
      ) : <button type="button" className="text-sm text-primary" onClick={() => void payment.refetch()}>
        {payment.isError ? '收款码读取失败，点击重试' : '正在读取收款码…'}
      </button>}
    </section>
  );
}
