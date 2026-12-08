import { useState } from 'react';
import { toast } from 'sonner';
import { useUsdtConfig } from '@/components/UsdtPayment';
import { usdtNetworkIds, usdtNetworkNames, type UsdtNetwork } from '@/lib/pay-channels';
import { supabase } from '@/supabase/client';

type CheckResult = Record<UsdtNetwork, boolean> & { rate: number | null };

export function UsdtSettingsCard() {
  const config = useUsdtConfig();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CheckResult>();
  const [error, setError] = useState('');

  async function check() {
    if (busy) return;
    setBusy(true);
    setError('');
    setResult(undefined);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('请重新登录管理员账号。');
      const response = await fetch('/api/zpay/admin/usdt/check', {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}` },
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw new Error('暂时无法检测，请稍后重试。');
      setResult(await response.json());
      void config.refetch();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '检测失败。');
    } finally {
      setBusy(false);
    }
  }

  return <section className="space-y-4 rounded-xl border border-border bg-card p-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold">USDT 链上收款</h2>
      <span role="status" className={config.data?.enabled ? 'text-sm text-success' : 'text-sm text-muted-foreground'}>
        {config.data ? (config.data.enabled ? '已启用' : '未启用') : config.isError ? '状态读取失败' : '正在读取状态…'}
      </span>
    </div>
    <p className="text-sm text-muted-foreground">支持已勾选 USDT 的商品。系统每分钟巡查到账，核账成功后订单进入待交付。</p>
    {config.data && <p className="text-sm text-muted-foreground">报价方式 · {config.data.rateMode === 'fixed' ? '固定汇率' : 'USD/CNY 参考汇率'}，每笔订单锁定报价。</p>}
    {config.data?.networks && <dl className="grid gap-2 lg:grid-cols-2">
      {usdtNetworkIds.map(network => {
        const address = config.data?.networks?.[network];
        return <div key={network} className="min-w-0 space-y-2 rounded-lg border border-border p-3">
          <dt className="text-sm font-semibold">{usdtNetworkNames[network]}</dt>
          <dd className="select-all break-all font-mono text-xs">{address ?? '未配置地址'}</dd>
          {address && <button type="button" className="text-xs text-primary" onClick={async () => {
            try { await navigator.clipboard.writeText(address); toast.success('收款地址已复制'); }
            catch { toast.error('请选中地址手动复制'); }
          }}>复制地址</button>}
        </div>;
      })}
    </dl>}
    <button type="button" disabled={busy} onClick={() => void check()}
      className="rounded-lg border border-border px-3 py-2 text-sm disabled:opacity-50">{busy ? '正在检测…' : '检查链上节点和汇率'}</button>
    {result && <div role="status" className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {usdtNetworkIds.map(network => <span key={network} className={result[network] ? 'text-success' : 'text-warning'}>
        {usdtNetworkNames[network]} · {result[network] ? '节点可达' : '节点暂不可用'}
      </span>)}
      <span className={result.rate === null ? 'text-warning' : 'text-muted-foreground'}>
        {result.rate === null ? '汇率暂不可用' : `当前报价参考 ¥${result.rate}/USDT`}
      </span>
    </div>}
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
  </section>;
}
