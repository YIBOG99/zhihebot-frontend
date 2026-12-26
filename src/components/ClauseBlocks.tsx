import { Info, AlertTriangle, ShieldAlert, Headphones } from 'lucide-react';
import { getWebUrl } from '@/lib/channel-launch';
import { readProductDetailBlocks } from '@/lib/product-detail-blocks';
import { productCover, productCoverSet, productImageSize, recoverProductCover } from '@/lib/product-cover';
import type { Product } from '@/lib/types';

const BLOCKS = [
  { key: 'tips',    icon: Info,          cls: 'tips',    titleKey: 'tips_title' as const },
  { key: 'risk',    icon: AlertTriangle, cls: 'risk',    titleKey: 'risk_title' as const },
  { key: 'official',icon: ShieldAlert,   cls: 'official',titleKey: 'official_title' as const },
  { key: 'support', icon: Headphones,    cls: 'support', titleKey: 'support_title' as const },
] as const;

export function ClauseBlocks({ product }: { product: Product }) {
  return (
    <div className="space-y-4">
      {BLOCKS.map(({ key, icon: Icon, cls, titleKey }) => {
        const blocks = readProductDetailBlocks(product, key).flatMap(block => {
          const value = block.kind === 'image' ? getWebUrl(block.value) : block.value.trim();
          return value ? [{ ...block, value }] : [];
        });
        if (!blocks.length) return null;
        return (
          <div key={cls} className={`clause-block ${cls}`}>
            <div className="mb-2 flex items-center gap-2.5">
              <span className="clause-icon-badge">
                <Icon size={14} strokeWidth={2.2} />
              </span>
              <span className="clause-title text-xs font-semibold uppercase tracking-wider">
                {product[titleKey]}
              </span>
            </div>
            <div className="space-y-3">
              {blocks.map(({ kind, value }, index) => kind === 'text'
                ? <p key={index} className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground/85">{value}</p>
                : <figure key={index} className="product-media">
                  <img key={value} {...productImageSize(value)} src={productCover(value)} srcSet={productCoverSet(value, true)}
                    sizes="auto, (max-width: 1023px) 92vw, 594px" onError={event => recoverProductCover(event.currentTarget, value)}
                    alt={`${product[titleKey] || '商品说明'}图片 ${index + 1}`} loading="lazy" decoding="async" className="block h-auto max-w-full" />
                </figure>)}
            </div>
          </div>
        );
      })}
    </div>
  );
}
