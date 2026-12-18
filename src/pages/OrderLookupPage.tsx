import { UsdtPayment, useUsdtEnabled } from '@/components/UsdtPayment';
import { useState, useEffect, useRef } from 'react';
import { Link, useSearch } from '@tanstack/react-router';
import { Search, Loader2, KeyRound, Headset, AlertCircle, ArrowUpRight, Clipboard, PackageCheck, Activity, MessagesSquare } from 'lucide-react';
import { toast } from 'sonner';
import { customerOperation } from '@/lib/customer-operation';
import { OrderDelivery } from '@/components/OrderDelivery';
import { copyDeliveryText } from '@/components/DeliveryPanel';
import { PAYMENT_LABEL } from '@/lib/pay-channels';
import { PayCountdownBar } from '@/components/PayCountdownBar';
import { customerCanCancel, orderCloseReasonLabel, isAwaitingPayment, isDelivered, isPaymentConfirmed, orderStatusLabel } from '@/lib/order-status';
import { loadBuyerInfo, hashPassword } from '@/lib/buyer-vault';

const orderTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
});
function formatOrderTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : orderTime.format(date);
}

interface OrderView {
  payment_status?: string | null;
  payment_method?: string | null;
  paid_at?: string | null;
  confirmed_at?: string | null;
  closed_from_status?: string | null;
  customer_messages?: { at: string; body: string }[];
  id: string; product_snapshot: Record<string, unknown>; quantity: number;
  amount: number; status: string; card_secret: string | null; delivery_text?: string | null;
  timeline: { at: string; label: string }[]; created_at: string;
  /** 支付截止时刻；NULL = 本功能上线前的老订单，不显示倒计时 */
  expires_at?: string | null;
  /** 关闭来源；NULL = 历史遗留，按管理员手动关闭兜底展示 */
  close_reason?: import('@/lib/order-status').OrderCloseReason | null;
}

export function OrderLookupPage() {
  const search = useSearch({ strict: false }) as { order?: string };
  const [orderNo, setOrderNo] = useState('');
  const [contact, setContact] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<string>();
  const [cancelling, setCancelling] = useState(false);
  const usdtEnabled = useUsdtEnabled();
  const [verifiedLookup, setVerifiedLookup] = useState<{ _order_id: string; _contact: string; _password_hash: string } | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const [order, setOrder] = useState<OrderView | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** 本机记住的查询密码摘要（掩码态时直接用它比对，免手输） */
  const [savedHash, setSavedHash] = useState<string | null>(null);

  // 从微信收款页等处带订单号跳转过来时预填；同时回填本机记住的联系方式与密码
  useEffect(() => {
    if (search.order) setOrderNo(search.order);
    const v = loadBuyerInfo();
    if (!v) return;
    setSavedHash(v.pwHash);
    setPassword('••••••••');
    if (v.email || v.phone) setContact(v.email || v.phone);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search.order]);

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!orderNo.trim()) { toast.error('请输入订单号'); return; }
    const masked = savedHash && password === '••••••••';
    if (!contact.trim()) { toast.error('请输入下单时的邮箱或手机号'); return; }
    if (!password) { toast.error('请输入查询密码'); return; }
    setLoading(true);
    setError(null);
    setOrder(null);
    setVerifiedLookup(null);
    setCancelTarget(undefined);
    try {
      const hash = masked ? savedHash! : await hashPassword(password);
      const credentials = { _order_id: orderNo.trim(), _contact: contact.trim(), _password_hash: hash };
      const data = await customerOperation<OrderView | null>('lookup', credentials);
      if (!data) { setError('订单号、联系方式或查询密码不正确，或尝试次数过多'); return; }
      setOrder(data as unknown as OrderView);
      setVerifiedLookup(credentials);
    } catch (error) {
      setError(error instanceof Error ? error.message : '查询失败，请稍后重试');
    } finally {
      setLoading(false);
    }
  }

  const awaitingPayment = order ? isAwaitingPayment(order) : false;
  const awaitingDelivery = order?.status === 'paid_pending_delivery' ||
    (order?.status !== 'closed' && !!order && isPaymentConfirmed(order) && !isDelivered(order));

  useEffect(() => {
    if (!verifiedLookup || (!awaitingPayment && !awaitingDelivery)) return;
    let active = true;
    let timer: number | undefined;
    const stopAt = Date.now() + 5 * 60_000;
    async function refresh() {
      if (!active || document.visibilityState !== 'visible') return;
      const data = await customerOperation<OrderView | null>('lookup', verifiedLookup!);
      if (active && data) setOrder(data as unknown as OrderView);
    }
    async function schedule() {
      try { await refresh(); } catch { /* Allow another poll after an intermittent failure. */ }
      if (active && Date.now() < stopAt) timer = window.setTimeout(schedule, 12_000);
    }
    timer = window.setTimeout(schedule, 12_000);
    return () => { active = false; window.clearTimeout(timer); };
  }, [verifiedLookup, awaitingPayment, awaitingDelivery]);

  useEffect(() => {
    if (!order?.id || !window.matchMedia('(max-width: 767px)').matches) return;
    const frame = requestAnimationFrame(() => resultRef.current?.scrollIntoView({
      block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    }));
    return () => cancelAnimationFrame(frame);
  }, [order?.id]);

  const snapshot = order?.product_snapshot;
  const unitPrice = typeof snapshot?.price === 'number' && Number.isFinite(snapshot.price) ? snapshot.price : null;
  const channel = order?.payment_method;
  const verifiedContact = verifiedLookup?._contact;

  async function copyValue(value: string, label: string) {
    if (await copyDeliveryText(value)) toast.success(`${label}已复制`);
    else toast.error('复制失败，请选中文字手动复制');
  }

  return (
    <main className="order-experience">
      <div className="order-workspace">
        <div className="order-query-rail">
          <nav aria-label="当前位置" className="experience-breadcrumb">
            <Link to="/">首页</Link><span aria-hidden="true">/</span><span>订单查询</span>
          </nav>
          <div className="order-intro">
            <span className="order-intro-icon"><KeyRound size={21} /></span>
            <h1>自助查单<span className="experience-accent">与取货</span></h1>
            <p>使用下单资料验证订单，查看付款、交付与商家留言。</p>
          </div>

          <div role="note" aria-label="温馨提示" className="mb-4 rounded-xl border border-neon-cyan/25 bg-neon-cyan/5 px-4 py-3">
            <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Headset size={16} aria-hidden="true" className="shrink-0 text-neon-cyan" />
              <span>QQ 群客服每日 <strong className="whitespace-nowrap tabular-nums text-neon-cyan">10:00–00:00</strong> 在线</span>
            </p>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
              如果暂时没收到回复，请别着急。客服上线后会尽快处理您的留言。
            </p>
          </div>

          <form onSubmit={handleSearch} className="experience-panel order-query" aria-busy={loading}>
            {[
              { id: 'lookup-order', label: '订单号', value: orderNo, onChange: setOrderNo, placeholder: 'ZH20260920XXXXXX', type: 'text', autoComplete: 'off' },
              { id: 'lookup-contact', label: '下单邮箱或手机号', value: contact, onChange: setContact, placeholder: 'you@example.com', type: 'text', autoComplete: 'off' },
              { id: 'lookup-password', label: '查询密码', value: password, onChange: setPassword, placeholder: '输入查询密码', type: 'password', autoComplete: 'off' },
            ].map(({ id, label, value, onChange, placeholder, type, autoComplete }) => (
              <div key={id} className="experience-field">
                <label htmlFor={id}>{label}</label>
                <input id={id} type={type} value={value} onChange={(e) => onChange(e.target.value)} required
                  autoComplete={autoComplete} placeholder={placeholder} />
              </div>
            ))}
            <button type="submit" disabled={loading} className="experience-primary order-query-submit">
              {loading ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />}
              {loading ? '正在查询…' : '查询订单'}
            </button>
            {error && <p role="alert" className="experience-alert"><AlertCircle size={15} />{error}</p>}
          </form>
        </div>

        <div ref={resultRef} className="order-results" aria-label="订单查询结果">
          {order ? (
            <>
              <article className="experience-panel order-receipt" aria-label="订单详情">
                <header className="order-receipt-header">
                  <div className="min-w-0">
                    <h2 className="experience-accent text-sm font-semibold">订单详情</h2>
                    <p className="delivery-data mt-2 break-all text-xl font-semibold text-foreground">{order.id}</p>
                  </div>
                  <span className="order-state" data-status={order.status}>{orderStatusLabel(order)}</span>
                </header>
                <dl className="order-receipt-meta">
                  <div><dt>商品</dt><dd>{String(snapshot?.title ?? '—')}</dd></div>
                  <div><dt>{unitPrice === null ? '数量' : '数量 × 单价'}</dt>
                    <dd className="delivery-data">{order.quantity}{unitPrice !== null && ` × ¥${unitPrice.toFixed(2)}`}</dd></div>
                  <div><dt>支付方式</dt><dd>{channel ? PAYMENT_LABEL[channel] ?? channel : '尚未选择'}</dd></div>
                  <div><dt>订单金额</dt><dd className="order-amount delivery-data">¥{Number(order.amount).toFixed(2)}</dd></div>
                  {verifiedContact && <div><dt>下单联系方式</dt><dd className="break-all">{verifiedContact}</dd></div>}
                  <div><dt>下单时间</dt><dd className="delivery-data">{formatOrderTime(order.created_at)}</dd></div>
                  {order.confirmed_at && <div><dt>到账时间</dt><dd className="delivery-data">{formatOrderTime(order.confirmed_at)}</dd></div>}
                </dl>
                <footer className="order-receipt-actions">
                  <button type="button" className="experience-quiet" onClick={() => void copyValue(order.id, '订单号')}><Clipboard size={14} />复制订单号</button>
                  <Link to="/faq" className="experience-quiet">售后帮助 <ArrowUpRight size={14} /></Link>
                </footer>
              </article>

              {usdtEnabled && (awaitingPayment || ['timeout_auto','customer_cancel'].includes(order.close_reason ?? '')) && order.payment_method === 'usdt' && verifiedLookup && (
                <UsdtPayment baseAmount={Number(order.amount)} order={order.id} passwordHash={verifiedLookup._password_hash} canCreate={false} orderClosed={order.status === 'closed'}
                  onVerified={() => void customerOperation<OrderView>('lookup', verifiedLookup).then(setOrder).catch(() => {})} />
              )}
              {awaitingPayment && <div className="experience-panel order-progress">
                <p>{order.payment_method ? '暂未核实到账。如果已经付款，请勿重复支付。' : '订单正在等待付款。'}</p>
                {order.expires_at && <PayCountdownBar expiresAt={order.expires_at} />}
                {verifiedLookup && customerCanCancel(order) && (
                  <button type="button" className="experience-quiet mt-3" disabled={cancelling} onClick={async () => {
                    if (cancelTarget !== order.id) { setCancelTarget(order.id); return; }
                    setCancelling(true);
                    try {
                      await customerOperation('cancel', verifiedLookup);
                      setOrder(current => current?.id === order.id
                        ? { ...current, status: 'closed', close_reason: 'customer_cancel' } : current);
                      toast.success('订单已取消');
                    } catch (error) {
                      toast.error(error instanceof Error ? error.message : '取消失败，请重试');
                    } finally { setCancelling(false); setCancelTarget(undefined); }
                  }}>{cancelling ? '取消中…' : cancelTarget === order.id ? '确认取消订单' : '取消订单'}</button>
                )}
              </div>}
              {awaitingDelivery && <p className="experience-panel order-progress">付款已确认。完成交付后，内容会显示在这里。</p>}
              {order.status === 'closed' && <p className="experience-panel order-progress">{orderCloseReasonLabel(order.close_reason)}</p>}

              {isDelivered(order) && <OrderDelivery key={order.id} orderId={order.id} text={order.delivery_text}
                card={order.card_secret} redeemUrl={typeof snapshot?.redeem_url === 'string' ? snapshot.redeem_url : null} />}

              {!!order.customer_messages?.length && <section className="experience-panel">
                <h2 className="experience-title"><MessagesSquare size={17} />商家留言</h2>
                <ul className="mt-3 space-y-3">
                  {order.customer_messages.map((message, i) => (
                    <li key={i} className="order-message">
                      <time className="delivery-data text-xs text-muted-foreground">{formatOrderTime(message.at)}</time>
                      <p className="mt-1 whitespace-pre-wrap break-words text-sm">{message.body}</p>
                    </li>
                  ))}
                </ul>
              </section>}

              {!!order.timeline?.length && <section className="experience-panel">
                <h2 className="experience-title"><Activity size={17} />订单轨迹</h2>
                <ol className="order-timeline">
                  {order.timeline.map((event, i) => (
                    <li key={`${event.at}-${i}`}>
                      <span className="order-timeline-node" aria-hidden="true" />
                      <p>{event.label.includes('ZPAY')
                        ? (event.label.includes('核账') ? '核账' : event.label.replace(/ZPAY\s*/g, ''))
                        : event.label}</p>
                      <time className="delivery-data">{formatOrderTime(event.at)}</time>
                    </li>
                  ))}
                </ol>
              </section>}
            </>
          ) : (
            <aside className="experience-panel order-query-empty">
              <PackageCheck size={34} aria-hidden="true" />
              <h2>订单详情</h2>
              <p>验证成功后，这里会显示订单状态、交付内容和订单轨迹。</p>
            </aside>
          )}
        </div>
      </div>
    </main>
  );
}
