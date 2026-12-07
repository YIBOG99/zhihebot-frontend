import { useState } from 'react';
import { Check, Clipboard, FileText } from 'lucide-react';
import { toast } from 'sonner';
import { DeliveryPanel, copyDeliveryText } from '@/components/DeliveryPanel';

type Props = {
  orderId: string;
  text?: string | null;
  card?: string | null;
  redeemUrl?: string | null;
};

export function OrderDelivery({ orderId, text, card, redeemUrl }: Props) {
  const [copied, setCopied] = useState(false);
  if (!text && !card) return null;

  return (
    <div className="order-delivery">
      {text && (
        <section className="experience-panel delivery-panel" aria-label="文本交付">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="experience-title"><FileText size={17} /> 文本交付</h3>
            <button type="button" className="experience-quiet" onClick={async () => {
              if (await copyDeliveryText(text)) {
                setCopied(true);
                toast.success('交付文本已复制');
              } else toast.error('复制失败，请选中文字手动复制');
            }}>
              {copied ? <Check size={14} /> : <Clipboard size={14} />}
              {copied ? '已复制' : '复制文本'}
            </button>
          </div>
          <pre className="delivery-data delivery-text">{text}</pre>
        </section>
      )}
      {card && <DeliveryPanel orderId={orderId} cardSecret={card} redeemUrl={redeemUrl} />}
    </div>
  );
}
