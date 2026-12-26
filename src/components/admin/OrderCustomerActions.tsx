import { useState } from 'react';
import { toast } from 'sonner';
import { supabase } from '@/supabase/client';
import type { OrderRow } from '@/lib/types';
import { SavedUsdtReceipt, UsdtTextDelivery } from './UsdtTextDelivery';

export function OrderCustomerActions({ order, reload }: { order: OrderRow; reload: () => Promise<void> }) {
  const [action, setAction] = useState<'delivery' | 'message' | 'usdt' | 'receipt'>();
  const [body, setBody] = useState('');
  const [saving, setSaving] = useState(false);
  const [reference, setReference] = useState('');
  const [amount, setAmount] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [rechecking, setRechecking] = useState(false);
  const [checkNote, setCheckNote] = useState('');
  const pending = (order.status === 'pending_payment' || order.status === 'pay_processing') && order.payment_status === 'pending';
  const timedOut = order.status === 'closed' && order.close_reason === 'timeout_auto' && order.payment_status === 'cancelled';
  const usdt = order.payment_method === 'usdt' && !order.is_recharge && (pending || timedOut) &&
    !order.payment_ref && !order.paid_at && !order.delivery_text && !order.card_secret;
  const hasReceipt = order.status === 'completed' && order.payment_method === 'usdt' && order.payment_audit_source === 'admin_verified';
  const manual = (pending || (order.payment_method === 'wechat_backup' && timedOut)) && !order.is_recharge &&
    !!order.payment_method && !['usdt', 'balance'].includes(order.payment_method);
  const providerOrder = order.zpay_transactions?.provider_order_no;

  async function reconcile() {
    if (!providerOrder || rechecking) return;
    setRechecking(true);
    setCheckNote('');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const candidate = reference.trim();
      const response = await fetch('/api/zpay/admin/reconcile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(session ? { Authorization: 'Bearer ' + session.access_token } : {}) },
        body: JSON.stringify({ order: providerOrder, tradeNo: /^[A-Za-z0-9_-]{1,128}$/.test(candidate) ? candidate : undefined }),
      });
      if (!response.ok) throw new Error('暂时无法查账');
      const result = await response.json();
      const checked = result.state === 'paid' || result.state === 'settled';
      setCheckNote(checked ? '已确认到账，订单状态已刷新。' : result.state === 'review' ? '网关已返回付款记录，请复核订单状态。'
        : ['gateway_unconfirmed', 'gateway_unpaid_verified'].includes(result.check) ? '网关仍显示未付款。'
        : result.check?.startsWith('gateway_') ? '网关尚未提供可核验的到账结果（' + result.check + '）。'
        : '核账正在进行或尚无结果，请稍后重查。');
      if (checked || result.state === 'review') await reload();
    } catch { setCheckNote('查账暂不可用，请稍后重试。'); }
    finally { setRechecking(false); }
  }

  const canDeliver = order.status === 'paid_pending_delivery' && order.payment_status === 'confirmed' && !order.is_recharge;
  const delivery = action === 'delivery';

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!action || !body.trim() || (delivery && !canDeliver && (!manual || !confirmed)) || saving) return;
    setSaving(true);
    try {
      if (delivery && manual && (!/^\d+(?:\.\d{1,2})?$/.test(amount.trim()) || Number(amount) !== Number(order.amount))) {
        toast.error('实收金额必须和订单金额一致');
        return;
      }
      const { error } = delivery && manual
        ? await supabase.rpc('admin_manual_paid_text_delivery', {
          _order_id: order.id, _body: body, _reference: reference.trim(), _amount: Number(amount),
        })
        : await supabase.rpc(delivery ? 'admin_deliver_order_text' : 'admin_add_order_message', {
          _order_id: order.id, _body: body,
        });
      if (error) throw error;
      setAction(undefined);
      setBody('');
      toast.success(delivery ? '文本已发货' : '留言已发布');
      await reload();
    } catch (error) {
      const message = (error as { message?: string })?.message;
      toast.error(message || '操作未完成，请重试');
    } finally { setSaving(false); }
  }

  return (
    <div className="mt-3 space-y-2">
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={(!canDeliver && !manual && !usdt) || saving}
          onClick={() => { setAction(usdt ? 'usdt' : 'delivery'); setBody(''); setConfirmed(false); }}
          className="rounded-lg border border-border px-3 py-1.5 text-xs disabled:opacity-40">文本发货</button>
        {hasReceipt && <button type="button" aria-expanded={action === 'receipt'}
          onClick={() => setAction(action === 'receipt' ? undefined : 'receipt')}
          className="rounded-lg border border-border px-3 py-1.5 text-xs">{action === 'receipt' ? '收起' : '查看'}核账记录</button>}
        <button type="button" disabled={saving} onClick={() => { setAction('message'); setBody(''); }}
          className="rounded-lg border border-border px-3 py-1.5 text-xs disabled:opacity-40">给客户留言</button>
        {providerOrder && manual && <button type="button" disabled={rechecking || saving} onClick={() => void reconcile()}
          className="rounded-lg border border-border px-3 py-1.5 text-xs">{rechecking ? '查账中…' : '主动核账'}</button>}
      </div>
      {checkNote && <p role="status" className="text-xs text-muted-foreground">{checkNote}</p>}
      {action === 'receipt' && hasReceipt && <SavedUsdtReceipt orderId={order.id} />}
      {action === 'usdt' && usdt && <UsdtTextDelivery order={order} saving={saving} setSaving={setSaving}
        close={() => setAction(undefined)} reload={reload} />}
      {(delivery || action === 'message') && <form onSubmit={(event) => void submit(event)} className="space-y-2 rounded-lg border border-border p-3">
        {delivery && manual && <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">人工确认到账</legend>
          <p className="text-xs text-muted-foreground">请在收款商户后台核对实收记录。填入 ZPAY 交易号也可点击上方「主动核账」。</p>
          <label className="block text-sm">收款流水号<input value={reference} required minLength={6} maxLength={128}
            onChange={event => { setReference(event.target.value); setConfirmed(false); }}
            className="mt-1 block w-full rounded-lg border border-border bg-input p-2 text-sm" /></label>
          <label className="block text-sm">实收金额（应收 ¥{Number(order.amount).toFixed(2)}）<input value={amount} required inputMode="decimal"
            onChange={event => { setAmount(event.target.value); setConfirmed(false); }}
            className="mt-1 block w-full rounded-lg border border-border bg-input p-2 text-sm" /></label>
          <label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={confirmed}
            onChange={event => setConfirmed(event.target.checked)} />我已在商户后台核实这笔款实际到账</label>
        </fieldset>}
        <label className="block text-sm">{delivery ? '粘贴要交付给客户的文本' : '留言会在客户通过订单验证后显示'}
          <textarea value={body} onChange={(event) => setBody(event.target.value)} maxLength={delivery ? 6000 : 2000}
            rows={4} className="mt-2 block w-full rounded-lg border border-border bg-input p-2 text-sm" />
        </label>
        <div className="flex gap-2">
          <button type="submit" disabled={!body.trim() || saving || (delivery && manual && (!confirmed || !reference.trim() || !amount.trim()))} className="rounded-lg bg-primary px-3 py-2 text-xs text-primary-foreground disabled:opacity-50">
            {saving ? '提交中…' : delivery ? (manual ? '确认到账并发货' : '确认发货') : '发布留言'}
          </button>
          <button type="button" disabled={saving} onClick={() => setAction(undefined)} className="px-3 text-xs text-muted-foreground">取消</button>
        </div>
      </form>}
      {!!order.customer_messages?.length && <details className="text-sm"><summary>客户留言（{order.customer_messages.length}）</summary>
        {order.customer_messages.map((message, i) => <p key={i} className="mt-1 whitespace-pre-wrap break-words">{message.body}</p>)}
      </details>}
    </div>
  );
}
