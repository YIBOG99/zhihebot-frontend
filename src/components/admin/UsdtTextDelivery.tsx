import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { usdtNetworkNames, type UsdtNetwork } from '@/lib/pay-channels';
import type { OrderRow } from '@/lib/types';
import { supabase } from '@/supabase/client';

interface Receipt {
  network: UsdtNetwork;
  recipient: string;
  amount_cny: number;
  amount_units: number;
  txid: string;
  received_units: number;
  difference_units: number;
  mined_at: string;
  checked_at: string | null;
}

async function requestUsdt(operation: 'receipt' | 'deliver', payload: Record<string, unknown>) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('请重新登录管理员账户');
  const response = await fetch('/api/zpay/admin/usdt/' + operation, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.access_token },
    body: JSON.stringify(payload),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || '暂时无法核对到账记录');
  return result;
}

const tokens = (units: number) => (units / 1_000_000).toFixed(6);
const shanghai = (time: string) => new Date(time).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });

function ReceiptSummary({ receipt }: { receipt: Receipt }) {
  const difference = receipt.difference_units;
  return <section className="space-y-2 rounded-lg bg-surface-2 p-3 text-xs" aria-label="USDT 到账明细">
    <p className="font-semibold">{usdtNetworkNames[receipt.network]} · USDT</p>
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 tabular-nums [&_dd]:text-right">
      <dt>应收</dt><dd>{tokens(receipt.amount_units)}</dd>
      <dt>实际到账</dt><dd className="font-semibold text-success">{tokens(receipt.received_units)}</dd>
      <dt>差额</dt><dd className={difference ? 'font-semibold text-warning' : ''}>
        {difference > 0 ? '少收 ' : difference < 0 ? '多收 ' : ''}{tokens(Math.abs(difference))}
      </dd>
    </dl>
    <p className="border-t border-border pt-2 text-muted-foreground">链上到账时间 {shanghai(receipt.mined_at)}（北京时间）</p>
    <p className="break-all text-muted-foreground">收款地址 {receipt.recipient}</p>
    <p className="break-all text-muted-foreground">交易哈希 <span className="select-all font-mono">{receipt.txid}</span></p>
    <p className="font-semibold">{receipt.checked_at ? shanghai(receipt.checked_at) + ' 已入账' : '确认发货后，今日收款将计入'} ¥{receipt.amount_cny.toFixed(2)}</p>
  </section>;
}

export function SavedUsdtReceipt({ orderId }: { orderId: string }) {
  const query = useQuery<Receipt>({
    queryKey: ['admin-usdt-receipt', orderId],
    queryFn: () => requestUsdt('receipt', { order: orderId }),
    retry: false,
  });
  if (query.isLoading) return <p role="status" className="text-xs">正在读取核账记录…</p>;
  if (!query.data?.checked_at) return <button type="button" className="text-xs text-warning" onClick={() => void query.refetch()}>读取失败，点击重试</button>;
  return <ReceiptSummary receipt={query.data} />;
}

type Props = {
  order: OrderRow;
  saving: boolean;
  setSaving: (value: boolean) => void;
  close: () => void;
  reload: () => Promise<void>;
};

export function UsdtTextDelivery({ order, saving, setSaving, close, reload }: Props) {
  const cache = useQueryClient();
  const [hash, setHash] = useState('');
  const [receipt, setReceipt] = useState<Receipt>();
  const [checking, setChecking] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const txid = hash.trim().toLowerCase().replace(/^0x/, '');
  const validHash = /^[0-9a-f]{64}$/.test(txid);
  const ready = receipt && receipt.txid === txid && receipt.amount_cny === Number(order.amount) && confirmed && !!body.trim();

  async function check() {
    if (!validHash || checking || saving) return;
    setChecking(true);
    setError('');
    setConfirmed(false);
    setReceipt(undefined);
    try {
      const result: Receipt = await requestUsdt('receipt', { order: order.id, txid });
      if (result.checked_at || result.amount_cny !== Number(order.amount)) throw new Error('订单已变化，请刷新后查看');
      setReceipt(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : '无法查询这笔转账');
    } finally { setChecking(false); }
  }

  async function deliver() {
    if (!ready || !receipt || saving || checking) return;
    setSaving(true);
    setError('');
    try {
      const { network, recipient, amount_units, received_units, amount_cny } = receipt;
      const result = await requestUsdt('deliver', {
        order: order.id, txid, body: body.trim(), confirmed, network, recipient, amount_units, received_units, amount_cny,
      });
      if (!result.delivered) throw new Error('请刷新订单核对发货结果');
      close();
      toast.success('文本已发货，今日收款已计入 ¥' + amount_cny.toFixed(2));
      for (const key of ['admin-dashboard', 'admin-store-report', 'admin-order-funnel']) {
        void cache.invalidateQueries({ queryKey: [key] });
      }
      await reload();
    } catch (e) {
      setConfirmed(false);
      setError(e instanceof Error ? e.message : '请刷新订单核对发货结果');
    } finally { setSaving(false); }
  }

  return <fieldset disabled={saving} className="min-w-0 space-y-3 rounded-xl border border-border p-3">
    <legend className="px-1 text-sm font-semibold">USDT 人工核账与发货</legend>
    <label className="block text-xs">交易哈希（TxID）
      <input value={hash} disabled={checking} autoCapitalize="none" autoComplete="off" spellCheck={false}
        placeholder="粘贴客户提供的交易哈希"
        onChange={event => { setHash(event.target.value); setConfirmed(false); setReceipt(undefined); setError(''); }}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void check(); } }}
        className="mt-1.5 block w-full rounded-lg border border-border bg-input p-2.5 font-mono text-base sm:text-sm" />
    </label>
    <button type="button" disabled={checking || !validHash} onClick={() => void check()}
      className="rounded-lg border border-border px-3 py-2 text-xs disabled:opacity-50">{checking ? '正在查询…' : '查询链上到账'}</button>
    {hash.trim() && !validHash && <p className="text-xs text-warning">请输入 64 位交易哈希，可含 0x 前缀。</p>}
    {receipt && <ReceiptSummary receipt={receipt} />}
    <label className="block text-sm">粘贴要交付给客户的文本
      <textarea value={body} onChange={event => setBody(event.target.value)} maxLength={6000} rows={4}
        className="mt-2 block w-full rounded-lg border border-border bg-input p-2 text-base sm:text-sm" />
    </label>
    {receipt && <label className="flex items-start gap-2 text-xs leading-5">
      <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
      我已核实这笔转账属于本订单，{receipt.difference_units !== 0 && '接受上述差额，'}确认按订单金额 ¥{receipt.amount_cny.toFixed(2)} 入账并发货。
    </label>}
    {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <button type="button" onClick={() => void deliver()} disabled={!ready || checking || saving}
        className="rounded-lg bg-primary px-3 py-2.5 text-xs text-primary-foreground disabled:opacity-50">
        {saving ? '提交中…' : '确认到账并发货'}
      </button>
      <button type="button" onClick={close} className="px-3 text-xs text-muted-foreground">取消</button>
    </div>
  </fieldset>;
}
