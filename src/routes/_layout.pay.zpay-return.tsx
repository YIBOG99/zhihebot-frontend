import { createFileRoute, Link } from '@tanstack/react-router';
import { checkZpayStatus } from '@/lib/zpay';
import { useQuery } from '@tanstack/react-query';

export const Route = createFileRoute('/_layout/pay/zpay-return')({
  validateSearch: (search: Record<string, unknown>) => ({
    out_trade_no: typeof search.out_trade_no === 'string' && /^(?:[0-9]{32}|ZH[0-9]{8}[A-Z0-9]{6})$/.test(search.out_trade_no)
      ? search.out_trade_no : '',
  }),
  component: ZpayReturn,
});

function ZpayReturn() {
  const { out_trade_no: providerOrder } = Route.useSearch();
  const { data: payment, isError, isFetching, refetch } = useQuery({
    queryKey: ['zpay', 'status', providerOrder],
    enabled: !!providerOrder,
    queryFn: () => checkZpayStatus(providerOrder),
    retry: 1,
    refetchInterval: ({ state }) => state.data?.state === 'settled' || state.data?.state === 'review' ? false : 5000,
  });
  const state = payment?.state;
  let order = payment?.order;
  try { order ??= sessionStorage.getItem('zpay:' + providerOrder) ?? undefined; } catch { /* optional */ }
  const heading = !providerOrder ? '查询付款结果' : state === 'settled' ? '付款已完成'
    : state === 'paid' ? '已确认收款，等待交付' : state === 'review' ? '订单需要人工复核' : '核账中';
  return (
    <section className="mx-auto max-w-lg px-4 py-16">
      <div className="rounded-2xl border border-border bg-card p-8 text-center">
        <h1 className="text-xl font-bold">{heading}</h1>
        {order && <p className="mt-2 font-mono text-sm">{order}</p>}
        <p className="mt-3 text-sm text-muted-foreground">
          {state === 'settled' ? '付款已确认。商品交付可查看订单，钱包充值可返回个人中心查看余额。'
            : state === 'paid' ? '付款已确认，交付后可在订单详情领取。'
            : state === 'review' ? '请凭商城订单号联系客服核实。'
            : providerOrder ? '商城正在等待支付平台确认。如果已经付款，请勿重复支付。'
            : '请使用商城订单号查看付款和发货状态。'}
        </p>
        <Link to="/orders/lookup" search={{ order } as never}
          className="mt-6 inline-block rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground">
          查看订单
        </Link>
        {state === 'settled' && <Link to="/account" className="ml-3 mt-3 inline-block rounded-xl border border-border px-4 py-2 text-sm">返回个人中心</Link>}
        {providerOrder && state !== 'settled' && state !== 'review' && (
          <button type="button" disabled={isFetching} onClick={() => void refetch()}
            className="ml-3 mt-3 rounded-xl border border-border px-4 py-2 text-sm disabled:opacity-60">
            {isFetching ? '正在核实…' : isError ? '重试查询' : '刷新付款状态'}
          </button>
        )}
      </div>
    </section>
  );
}
