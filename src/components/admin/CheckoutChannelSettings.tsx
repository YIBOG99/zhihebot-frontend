import { ImageUploadField } from '@/components/ImageUploadField';
import { supabase } from '@/supabase/client';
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
  const chpay = useQuery({ queryKey: ['chpay-merchant'], queryFn: () => merchantConfig() });
  const [merchantError, setMerchantError] = useState('');
  const [verifying, setVerifying] = useState(false);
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
    if (channels.some(({ id }) => changes[id] && value(id).rate !== '' && (!/^\d{1,3}(\.\d{1,2})?$/.test(value(id).rate) || Number(value(id).rate) > 100))) {
      toast.error('手续费率须为 0–100%，最多两位小数');
      return;
    }
    if (changes.alipay_backup?.enabled && !chpay.data?.configured) {
      toast.error('请先验证并保存备用支付宝商户密钥');
      return;
    }
    if (changes.wechat_backup?.enabled && !/^https:\/\/\S+$/.test(payment.data?.wechat_backup?.qr_url ?? '')) {
      toast.error('请先在下方「微信支付（备用）」模块上传并保存收款码');
      return;
    }
    const settings = Object.fromEntries(channels.filter(({ id }) => changes[id]).map(({ id }) => [id, { enabled: value(id).enabled, rate: Number(value(id).rate) }]));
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
        <p className="text-sm text-muted-foreground">费率留空或填 0 即免手续费。隐藏后，已发起的付款仍会继续核账。</p>
        {!query.isSuccess ? <button type="button" onClick={() => void query.refetch()} className="text-sm text-primary">{query.isError ? '读取失败，点击重试' : '正在读取支付方式…'}</button> :
          <form onSubmit={event => void save(event)} className="space-y-3">
            {channels.map(({ id, label }) => (
              <div key={id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" disabled={saving} checked={value(id).enabled}
                    onChange={event => update(id, { enabled: event.target.checked })} /> 显示{label}
                </label>
                <label className="flex items-center gap-2 text-sm">手续费率
                  <input type="text" inputMode="decimal" maxLength={6} placeholder="0" aria-label={label + '手续费率'} disabled={saving} value={value(id).rate}
                    onChange={event => update(id, { rate: event.target.value })}
                    className="w-20 rounded-lg border border-border bg-input px-2 py-1" />%
                </label>
              </div>
            ))}
            <button type="submit" disabled={saving || !Object.keys(changes).length} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">{saving ? '保存中…' : '保存支付方式'}</button>
          </form>}
        <details className="rounded-lg border border-border p-3">
          <summary className="cursor-pointer text-sm">ZPAY 通道检测</summary>
          <div className="mt-3 space-y-3"><ZpayDiagnosticCard /></div>
        </details>
      </section>
      <UsdtSettingsCard />
      <section className="space-y-3 rounded-xl border border-border bg-card p-5">
        <h2 className="font-semibold">支付宝（备用）</h2>
        <p className="text-sm text-muted-foreground">景诺彩虹易支付 · 商户 1486 · {chpay.isError ? '暂时无法读取配置' : chpay.isLoading ? '正在读取' : chpay.data?.configured ? '已配置密钥' : '待配置密钥'}</p>
        <form className="space-y-3" onSubmit={async event => {
          event.preventDefault();
          if (verifying) return;
          const form = event.currentTarget;
          const key = String(new FormData(form).get('merchantKey') ?? '');
          setMerchantError('');
          setVerifying(true);
          try {
            await merchantConfig(key);
            form.reset();
            await chpay.refetch();
            toast.success('验证通过，密钥已保存。可在支付方式管理中启用。');
          } catch (error) { setMerchantError(error instanceof Error ? error.message : '验证失败，请重试'); }
          finally { setVerifying(false); }
        }}>
          <label className="block text-sm">V1 商户密钥
            <input type="password" name="merchantKey" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} required readOnly={verifying}
              aria-invalid={Boolean(merchantError)} aria-describedby={merchantError ? "chpay-key-error" : undefined} onInput={() => setMerchantError('')}
              placeholder={chpay.data?.configured ? '粘贴新密钥以更换' : '从服务商后台复制 MD5 密钥'}
              className="mt-1 w-full rounded-lg border border-border bg-input px-3 py-2" />
          </label>
          {merchantError && <p id="chpay-key-error" role="alert" className="text-sm text-danger">{merchantError}</p>}
          <button disabled={verifying} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">{verifying ? '验证中…' : '验证并保存密钥'}</button>
        </form>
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

async function merchantConfig(key?: string): Promise<{configured: boolean}> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('请先登录管理员账号');
  const response = await fetch('/api/chpay/admin/config', {
    method: key === undefined ? 'GET' : 'POST',
    headers: { Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
    body: key === undefined ? undefined : JSON.stringify({key}),
    cache: 'no-store',
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || '读取或保存商户配置失败');
  return result;
}
