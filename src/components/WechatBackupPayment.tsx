import { QrExpiryFrame } from '@/components/QrExpiryFrame';
import type { WechatBackupQuote } from '@/lib/customer-operation';

export function WechatBackupPayment({ quote, order }: { quote: WechatBackupQuote; order: string }) {
  return (
    <section className="mt-4 w-full space-y-3 rounded-xl border border-border bg-card p-4">
      <h2 className="font-semibold">微信支付（备用）</h2>
      <p className="text-2xl font-bold tabular-nums">应付 ¥{Number(quote.amount).toFixed(2)}</p>
      <QrExpiryFrame src={quote.qrUrl} alt="微信备用收款码" caption="请用微信扫一扫。手机端可保存图片后，从微信扫一扫的相册中选取。" />
      <p className="break-all text-sm text-muted-foreground">如可填写付款备注，请填写订单号 {order}。</p>
      <p className="text-sm text-muted-foreground">付款后请保留交易流水和凭证，等待人工核账与交付。请勿重复付款。</p>
    </section>
  );
}
