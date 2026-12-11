import { UsdtPayment, useUsdtEnabled } from '@/components/UsdtPayment';
import { WechatBackupPayment } from '@/components/WechatBackupPayment';
import { openWechatBackup, ownOrder, type WechatBackupQuote } from '@/lib/customer-operation';
import { payWithBalance, useMyWallet } from '@/lib/wallet';
import { useState } from 'react';
import { Link, useParams } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useAuthSession } from '@/hooks/use-auth-session';
import { availableCheckoutChannels, checkoutChannelFee, checkZpayStatus, lockedZpayChannel, openZpay, useZpayEnabled } from '@/lib/zpay';
import { isChannelConfigured, isPaymentVisible, PAY_CHANNELS } from '@/lib/pay-channels';
import { callOrderRpc, useSiteSettings, useProduct } from '@/lib/queries';
import type { CheckoutChannel, OrderRow } from '@/lib/types';
import { customerCanCancel, orderCloseReasonLabel, isAwaitingPayment, isDelivered } from '@/lib/order-status';
import { PayCountdownBar } from '@/components/PayCountdownBar';

export function PayResumePage() {
  const { id } = useParams({ strict: false }) as { id: string };
  const { user, loading } = useAuthSession();
  const enabled = useZpayEnabled();
  const usdtEnabled = useUsdtEnabled();
  const [backupQuote, setBackupQuote] = useState<WechatBackupQuote | null>(null);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [expired, setExpired] = useState(false);
  const [cancelArmed, setCancelArmed] = useState(false);
  const orderQuery = useQuery({
    queryKey: ['resume-order', user?.id, id],
    enabled: !!user && !!id,
    queryFn: ({ signal }) => ownOrder<OrderRow>(id, signal),
  });

  const { data: wallet } = useMyWallet(Boolean(user));
  const [balanceArmed, setBalanceArmed] = useState(false);
  const order = orderQuery.data;
  const { data: product } = useProduct(order?.product_id ?? '');
  const { data: settings, refetch: refreshSettings } = useSiteSettings();
  const attempt = order?.zpay_transactions;
  const bound = lockedZpayChannel(order?.payment_method);
  const pending = !!order && isAwaitingPayment(order);
  const timedOut = expired || (!!order?.expires_at && Date.parse(order.expires_at) <= Date.now());
  const backupBound = order?.payment_method === 'wechat_backup';
  const canPay = pending && !timedOut && !backupBound && !backupQuote;
  const rules = settings?.checkout_channels;
  const canOpenBackup = order && pending && !timedOut && !order.is_recharge && !attempt &&
    isChannelConfigured('wechat_backup', settings?.payment) &&
    (backupBound || (!order.payment_method && isPaymentVisible('wechat_backup', rules)));
  const channels = availableCheckoutChannels(PAY_CHANNELS, rules, order?.is_recharge ? ['alipay', 'alipay_qr', 'wechat', 'alipay_backup', 'alipay5'] : product?.payment_methods ?? [], enabled)
    .filter(({ id: channel }) => order?.payment_method !== 'usdt' && (!bound || channel === bound));
  const fee = (channel: CheckoutChannel | 'balance' | 'wechat_backup') => (bound || backupBound) ? Number(order?.channel_fee ?? 0)
    : checkoutChannelFee(Number(order?.amount ?? 0), rules?.[channel]?.rate ?? 0);
  const payable = (channel: CheckoutChannel | 'balance' | 'wechat_backup') => Number((Number(order?.amount ?? 0) + ((bound || backupBound) ? 0 : fee(channel))).toFixed(2));

  async function check() {
    if (!attempt || checking) return;
    setChecking(true);
    try {
      const payment = await checkZpayStatus(attempt.provider_order_no);
      await orderQuery.refetch();
      if (payment.state === 'settled') toast.success('已确认付款，订单已完成');
      else if (payment.state === 'paid') toast.success('已确认付款，等待交付');
      else if (payment.state === 'review') toast.info('订单需要人工复核，请保留付款凭证。');
      else toast.info('暂未核实到账。如果已经付款，请勿重复支付。');
    } catch {
      toast.error('暂时无法查询，稍后可再次刷新。');
    } finally {
      setChecking(false);
    }
  }

  return (
    <section className="mx-auto max-w-2xl px-4 py-8">
      <Link to="/account" className="mb-4 inline-block text-sm text-primary">← 返回个人中心</Link>
      <article className="rounded-2xl border border-border bg-card p-5 sm:p-7">
        <h1 className="text-lg font-bold">{order?.is_recharge ? '钱包充值' : '订单付款'}</h1>
        {loading || (user && orderQuery.isPending) ? <p className="mt-3 text-sm">正在读取订单…</p>
          : !user ? <Link to="/login" className="mt-3 inline-block text-primary">登录下单时使用的账号</Link>
          : orderQuery.isError ? <button className="mt-3 text-primary" onClick={() => void orderQuery.refetch()}>订单读取失败，点击重试</button>
          : !order ? <Link to="/orders/lookup" search={{ order: id } as never} className="mt-3 inline-block text-primary">在查单页核实订单</Link>
          : <>
              <p className="mt-3">{String(order.product_snapshot?.title ?? order.product_id ?? '商品')} × {order.quantity}</p>
              <p className="mt-1 break-all font-mono text-xs text-muted-foreground">{order.id}</p>
              <p className="mt-2 font-semibold">¥{Number(order.amount).toFixed(2)}</p>
              {pending && !timedOut && <PayCountdownBar expiresAt={order.expires_at} onExpired={() => setExpired(true)} />}
              <p className="mt-4 text-sm text-muted-foreground">
                {order.status === 'closed' ? orderCloseReasonLabel(order.close_reason) + '。'
                  : isDelivered(order) ? (order.is_recharge ? '充值已到账，可在个人中心查看余额与流水。' : '订单已交付，可在个人中心查看交付内容。')
                  : order.status === 'paid_pending_delivery' ? (order.is_recharge ? '已确认收款，正在入账。' : '已确认收款，正在等待交付。')
                  : attempt ? '暂未核实到账。如果已经付款，请先查询结果。'
                  : timedOut ? '已超过支付时限。如需购买，可返回商品页重新下单。'
                  : (channels.length === 0) && !canOpenBackup ? '暂无可用支付方式，订单已保留。'
                  : '请选择支付方式，无需重新下单。'}
              </p>
              <div className="mt-4 flex flex-wrap gap-3 text-sm">
                {pending && !timedOut && backupQuote && <WechatBackupPayment quote={backupQuote} order={order.id} />}
                {canOpenBackup && !backupQuote && <button type="button" disabled={busy || checking}
                  className="rounded-lg border border-border px-4 py-2 disabled:opacity-60"
                  onClick={async () => {
                    setBusy(true);
                    try { setBackupQuote(await openWechatBackup(order.id)); }
                    catch (error) { toast.error(error instanceof Error ? error.message : '暂时无法打开收款码'); }
                    finally { setBusy(false); void orderQuery.refetch(); }
                  }}>微信支付（备用） · 手续费 ¥{fee('wechat_backup').toFixed(2)} · 应付 ¥{payable('wechat_backup').toFixed(2)}</button>}
                {attempt && pending && <button type="button" onClick={() => void check()} disabled={busy || checking}
                  className="rounded-lg bg-primary px-4 py-2 font-semibold text-primary-foreground disabled:opacity-60">
                  {checking ? '正在查询…' : '查询付款结果'}
                </button>}
                {canPay && isPaymentVisible('balance', rules) && !attempt && !bound && !order.is_recharge && channels.length > 0 && Number(wallet?.available ?? 0) >= payable('balance') && (
                  <button type="button" className="spec-chip" disabled={busy || checking} onClick={async () => {
                    if (!balanceArmed) { setBalanceArmed(true); return; }
                    setBusy(true);
                    try {
                      const result = await payWithBalance(order.id, payable('balance'));
                      if (!result.ok) { toast.error(result.message); return; }
                      toast.success('余额支付成功');
                      await orderQuery.refetch();
                    } catch { toast.error('余额支付暂不可用，请重试'); }
                    finally { setBusy(false); setBalanceArmed(false); }
                  }}>{balanceArmed ? '确认余额支付' : '使用钱包余额'} · 手续费 ¥{fee('balance').toFixed(2)} · 应付 ¥{payable('balance').toFixed(2)}</button>
                )}
                {usdtEnabled && (pending || ['timeout_auto','customer_cancel'].includes(order.close_reason ?? '')) && !order.is_recharge && (order.payment_method === 'usdt' ||
                  (!timedOut && isPaymentVisible('usdt', rules) && !order.payment_method && product?.payment_methods?.includes('usdt'))) && (
                  <UsdtPayment baseAmount={Number(order.amount)} order={order.id} orderClosed={order.status === 'closed'} canCreate={!timedOut && order.payment_method !== 'usdt'}
                    onVerified={() => void orderQuery.refetch()} />
                )}
                {canPay && channels.map((channel) => (
                  <button key={channel.id} type="button" disabled={busy || checking}
                    className="rounded-lg border border-border px-4 py-2 disabled:opacity-60"
                    onClick={async () => {
                      if (busy) return;
                      setBusy(true);
                      try { await openZpay(channel.id, order.id, null, payable(channel.id as CheckoutChannel)); }
                      catch (error) { toast.error(error instanceof Error ? error.message : '暂时无法打开支付页面'); }
                      finally { setBusy(false); void orderQuery.refetch(); void refreshSettings(); }
                    }}>{busy ? '正在打开…' : attempt ? `继续${channel.label}（尚未付款）` : channel.label}<span className="block text-xs text-muted-foreground">手续费 ¥{fee(channel.id as CheckoutChannel).toFixed(2)} · 应付 ¥{payable(channel.id as CheckoutChannel).toFixed(2)}</span></button>
                ))}
                {pending && customerCanCancel(order) && <button type="button" disabled={busy}
                  className="rounded-lg border border-border px-4 py-2"
                  onClick={async () => {
                    if (!cancelArmed) { setCancelArmed(true); return; }
                    setBusy(true);
                    try {
                      const result = await callOrderRpc('order_customer_cancel', order.id);
                      if (result.ok) toast.success('订单已取消');
                      else toast.error(result.message);
                      await orderQuery.refetch();
                    } catch { toast.error('取消请求暂时无法完成，请刷新查看订单。'); }
                    finally { setBusy(false); setCancelArmed(false); }
                  }}>{cancelArmed ? '确认取消' : '取消订单'}</button>}
              </div>
            </>}
      </article>
    </section>
  );
}
