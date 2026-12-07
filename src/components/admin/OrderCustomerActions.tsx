import { useState } from 'react';
import { toast } from 'sonner';
import { supabase } from '@/supabase/client';
import type { OrderRow } from '@/lib/types';

export function OrderCustomerActions({ order, reload }: { order: OrderRow; reload: () => Promise<void> }) {
  const [action, setAction] = useState<'delivery' | 'message'>();
  const [body, setBody] = useState('');
  const [saving, setSaving] = useState(false);
  const canDeliver = order.status === 'paid_pending_delivery' && order.payment_status === 'confirmed' && !order.is_recharge;
  const delivery = action === 'delivery';

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!action || !body.trim() || (delivery && !canDeliver) || saving) return;
    setSaving(true);
    try {
      const { error } = await supabase.rpc(delivery ? 'admin_deliver_order_text' : 'admin_add_order_message', {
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
        <button type="button" disabled={!canDeliver || saving} title={!canDeliver ? '仅已到账、待交付的商品订单可发货' : undefined}
          onClick={() => { setAction('delivery'); setBody(''); }}
          className="rounded-lg border border-border px-3 py-1.5 text-xs disabled:opacity-40">文本发货</button>
        <button type="button" disabled={saving} onClick={() => { setAction('message'); setBody(''); }}
          className="rounded-lg border border-border px-3 py-1.5 text-xs disabled:opacity-40">给客户留言</button>
      </div>
      {action && <form onSubmit={(event) => void submit(event)} className="space-y-2 rounded-lg border border-border p-3">
        <label className="block text-sm">{delivery ? '粘贴要交付给客户的文本' : '留言会在客户通过订单验证后显示'}
          <textarea value={body} onChange={(event) => setBody(event.target.value)} maxLength={delivery ? 6000 : 2000}
            rows={4} className="mt-2 block w-full rounded-lg border border-border bg-input p-2 text-sm" />
        </label>
        <div className="flex gap-2">
          <button type="submit" disabled={!body.trim() || saving} className="rounded-lg bg-primary px-3 py-2 text-xs text-primary-foreground disabled:opacity-50">
            {saving ? '提交中…' : delivery ? '确认发货' : '发布留言'}
          </button>
          <button type="button" disabled={saving} onClick={() => setAction(undefined)} className="px-3 text-xs text-muted-foreground">取消</button>
        </div>
      </form>}
      {order.delivery_text && <details className="text-sm"><summary>已交付文本</summary><p className="whitespace-pre-wrap break-words">{order.delivery_text}</p></details>}
      {!!order.customer_messages?.length && <details className="text-sm"><summary>客户留言（{order.customer_messages.length}）</summary>
        {order.customer_messages.map((message, i) => <p key={i} className="mt-1 whitespace-pre-wrap break-words">{message.body}</p>)}
      </details>}
    </div>
  );
}
