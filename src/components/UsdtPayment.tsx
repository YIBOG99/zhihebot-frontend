import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { purchaseDevice } from '@/lib/device-fingerprint';
import { supabase } from '@/supabase/client';
import { CHANNEL_CARD_BASE, isUsdtNetworkVisible, usdtNetworkIds, usdtNetworkNames, type UsdtNetwork } from '@/lib/pay-channels';
import { checkoutChannelFee } from '@/lib/zpay';
import { useSiteSettings } from '@/lib/queries';

type Quote = { network: UsdtNetwork; recipient: string; amount_units: number; cny_rate: number; expires_at: string; verified_at: string | null };

type UsdtConfig = { enabled: boolean; rateMode?: 'fixed' | 'reference'; networks?: Record<UsdtNetwork, string> };

export function useUsdtConfig() {
  return useQuery({
    queryKey: ['usdt-config'],
    queryFn: async ({ signal }): Promise<UsdtConfig> => {
      const response = await fetch('/api/zpay/usdt/config', { signal });
      if (!response.ok) throw new Error('读取 USDT 状态失败');
      const config: UsdtConfig = await response.json();
      if (typeof config.enabled !== 'boolean') throw new Error('USDT 状态响应无效');
      return config;
    },
    staleTime: 60_000,
  });
}

export function useUsdtEnabled() {
  return useUsdtConfig().data?.enabled === true;
}

export function UsdtPayment({ order, baseAmount, passwordHash, canCreate = true, orderClosed = false, onVerified }: {
  order: string; baseAmount: number; passwordHash?: string | null; canCreate?: boolean; orderClosed?: boolean; onVerified?: () => void;
}) {
  const rules = useSiteSettings().data?.checkout_channels;
  const networks = canCreate ? usdtNetworkIds.filter(network => isUsdtNetworkVisible(network, rules)) : usdtNetworkIds;
  const [quote, setQuote] = useState<Quote>();
  const [busy, setBusy] = useState(false);
  const [txid, setTxid] = useState('');
  const [error, setError] = useState('');
  const [qr, setQr] = useState<{ address: string; url: string }>();
  const recipient = quote?.recipient;
  useEffect(() => {
    if (!recipient) return;
    let active = true;
    void import('qrcode').then(({ default: QRCode }) => QRCode.toDataURL(recipient, { width: 188, margin: 2 }))
      .then(value => { if (active) setQr({ address: recipient, url: value }); }).catch(() => {});
    return () => { active = false; };
  }, [recipient]);
  const amount = quote ? (quote.amount_units / 1_000_000).toFixed(6) : '';
  const expired = quote ? Date.parse(quote.expires_at) <= Date.now() : false;
  const stopped = orderClosed || expired;

  async function check(network: UsdtNetwork, hash?: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const response = await fetch('/api/zpay/usdt/order', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Purchase-Device': await purchaseDevice(),
          ...(session ? { Authorization: 'Bearer ' + session.access_token } : {}),
        },
        body: JSON.stringify({ order, passwordHash, network, txid: hash, readOnly: !canCreate || Boolean(quote) }),
        signal: AbortSignal.timeout(25_000),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message ?? '暂时无法核账');
      setQuote(data);
      if (data.verified_at) onVerified?.();
      else if (hash) setError('尚未核实到账。请确认网络、币种、收款地址及实收金额，等待链上确认后再查。');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '暂时无法核账');
    } finally { setBusy(false); }
  }

  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); toast.success('已复制'); }
    catch { toast.error('请长按选中复制'); }
  }

  return <section className="space-y-3 rounded-xl border border-border bg-card p-4" aria-label="USDT 链上支付">
    <h3 className="font-semibold">USDT 链上支付</h3>
    {!quote ? <div className="flex flex-wrap gap-2">
      {networks.map(network => <button key={network} type="button" className={CHANNEL_CARD_BASE}
        disabled={busy} onClick={() => void check(network)}>{canCreate ? usdtNetworkNames[network] : `查看 ${usdtNetworkNames[network]} 报价`}{canCreate && <span className="text-xs text-muted-foreground">手续费 {rules?.[`usdt_${network}`]?.rate ?? 0}% · ¥{checkoutChannelFee(baseAmount, rules?.[`usdt_${network}`]?.rate ?? 0).toFixed(2)}</span>}</button>)}
      {networks.length === 0 && <p className="text-sm text-muted-foreground">当前没有开放的 USDT 网络。</p>}
    </div> : quote.verified_at ? <p className="text-sm text-success" role="status">链上到账已确认，可在订单详情查看交付进度。</p> : <>
      <div className="space-y-2 rounded-xl border border-primary/30 bg-primary/5 p-4">
        <p className="text-sm text-muted-foreground">{stopped ? '原应付金额' : '应付金额'} · {usdtNetworkNames[quote.network]}</p>
        <p className="break-all text-3xl font-bold tabular-nums text-foreground sm:text-4xl">{amount} <span className="text-xl">USDT</span></p>
        {!stopped && <button type="button" className="text-sm text-primary" onClick={() => void copy(amount)}>复制金额</button>}
      </div>
      {qr && qr.address === recipient && !stopped && <img src={qr.url} width={188} height={188} className="rounded-lg" alt={usdtNetworkNames[quote.network] + ' USDT 收款地址二维码'} />}
      <div className="space-y-1 text-sm"><span className="text-muted-foreground">收款地址</span>
        <p className="select-all break-all font-mono">{quote.recipient}</p>
        {!stopped && <button type="button" className="text-primary" onClick={() => void copy(quote.recipient)}>复制地址</button>}
      </div>
      <p className="text-xs text-muted-foreground">报价汇率 ¥{quote.cny_rate}/USDT · 截止 {new Date(quote.expires_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}（北京时间）</p>
      <p className="text-xs text-warning">{orderClosed ? '订单已关闭，请勿再转账。已转账可提交交易哈希查询。' : expired ? '报价已过期，请勿再转账。已转账可提交交易哈希查询。' : '仅转此网络的 USDT，实收金额须与报价完全一致。交易所手续费需另计。系统会自动核账，无需重复付款。'}</p>
      <div className="flex flex-wrap gap-2">
        <input aria-label="交易哈希" placeholder="交易哈希（可选）" value={txid} maxLength={66} onChange={e => setTxid(e.target.value)}
          className="min-w-0 flex-1 rounded-lg border border-border bg-input px-3 py-2 text-sm" />
        <button type="button" className="rounded-lg border border-border px-3 py-2 text-sm" disabled={busy} onClick={() => {
          const hash = txid.trim().toLowerCase().replace(/^0x/, '');
          if (hash && !/^[a-f0-9]{64}$/.test(hash)) { setError('请输入完整的交易哈希'); return; }
          void check(quote.network, hash || undefined);
        }}>{busy ? '核账中…' : '查询到账'}</button>
      </div>
    </>}
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
  </section>;
}
