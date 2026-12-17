import { useState, useEffect } from 'react';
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
    <p className="text-sm text-warning">修改仅影响新报价。已有报价仍按原地址核账，请保留原钱包的访问权限。</p>
    {config.data?.networks && <dl className="grid gap-2 lg:grid-cols-2">
      {usdtNetworkIds.map(network => {
        const address = config.data?.networks?.[network];
        return <div key={network + address} className="min-w-0 space-y-2 rounded-lg border border-border p-3">
          <dt className="text-sm font-semibold">{usdtNetworkNames[network]}</dt>
          <dd className="select-all break-all font-mono text-xs">{address ?? '未配置地址'}</dd>
          {address && <button type="button" className="text-xs text-primary" onClick={async () => {
            try { await navigator.clipboard.writeText(address); toast.success('收款地址已复制'); }
            catch { toast.error('请选中地址手动复制'); }
          }}>复制地址</button>}
          {address && <WalletEditor network={network} previous={address} refresh={config.refetch} />}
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

function WalletEditor({ network, previous, refresh }: {
  network: UsdtNetwork; previous: string; refresh: () => Promise<unknown>;
}) {
  const name = usdtNetworkNames[network];
  const [address, setAddress] = useState(previous);
  const [busy, setBusy] = useState(false);
  const [qr, setQr] = useState<{ address: string; url: string }>();
  const valid = network === 'polygon' ? /^0x[0-9a-fA-F]{40}$/.test(address) : /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address);
  useEffect(() => {
    if (!valid) return;
    let active = true;
    void import('qrcode').then(({ default: code }) => code.toDataURL(address, { width: 188, margin: 2 }))
      .then(url => { if (active) setQr({ address, url }); })
      .catch(() => { if (active) toast.error('二维码生成失败'); });
    return () => { active = false; };
  }, [address, valid]);

  async function save() {
    if (!valid || busy || address === previous || !window.confirm(`确认更换 ${name} 收款地址？请核对完整地址并确认钱包归属。\n\n${address}`)) return;
    setBusy(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('请重新登录管理员账号');
      const response = await fetch('/api/zpay/admin/usdt/wallet', {
        method: 'POST', headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ network, previous, address }), signal: AbortSignal.timeout(15000),
      });
      const data = await response.json();
      if (!response.ok || data.networks?.[network] !== address) throw new Error(data.message || '保存失败');
      await refresh();
      toast.success(name + ' 收款地址已更新');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败，请刷新核对');
    } finally { setBusy(false); }
  }

  return <dd className="space-y-3 text-sm">
    <label className="block">收款地址
      <textarea rows={2} disabled={busy} value={address} aria-label={name + ' 收款地址'} spellCheck={false}
        onChange={event => setAddress(event.target.value.trim())}
        className="mt-1 w-full break-all rounded-lg border border-border bg-input p-2 font-mono" />
    </label>
    {!valid && <p role="alert" className="text-warning">请填写完整的 {name} 地址</p>}
    {qr?.address === address && <img src={qr.url} alt={name + ' 收款码预览'} className="w-36 rounded-lg" />}
    <label className="block">从二维码导入地址
      <input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} className="mt-1 block w-full text-xs"
        onChange={async event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (!file) return;
          if (file.size > 5 * 1024 * 1024) return void toast.error('图片不能超过 5 MB');
          setBusy(true);
          try {
            const { decodeQrFromImage } = await import('@/lib/qr-decode');
            const value = (await decodeQrFromImage(file))?.trim();
            if (!value) throw new Error();
            setAddress(value);
          } catch { toast.error('未识别到地址，请上传清晰的收款码或粘贴地址'); }
          finally { setBusy(false); }
        }} />
    </label>
    <p className="text-xs text-muted-foreground">仅识别纯地址二维码。付款页根据保存的地址自动生成收款码。</p>
    <button type="button" disabled={busy || !valid || address === previous || qr?.address !== address} onClick={save}
      className="rounded-lg bg-primary px-3 py-2 text-primary-foreground disabled:opacity-50">保存 {name} 地址</button>
  </dd>;
}
