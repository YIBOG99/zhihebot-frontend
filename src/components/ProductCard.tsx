import { productFamilyTitle } from '@/lib/product-family';
import { Link } from '@tanstack/react-router';
import { Flame } from 'lucide-react';
import type { StoreMetrics } from '@/supabase/client';
import { useQueryClient } from '@tanstack/react-query';
import { productQuery } from '@/lib/queries';
import type { CatalogItem } from '@/lib/types';
import { productCover, productCoverSet, productImageSize, recoverProductCover } from '@/lib/product-cover';
import { formatYuan } from '@/lib/utils';

const STOCK_LABEL = { many: '充足', few: '少量', some: '紧缺' };

export function ProductCard({ product, metrics, priority = false }: { product: CatalogItem; metrics: StoreMetrics | undefined; priority?: boolean }) {
  const client = useQueryClient();
  const title = productFamilyTitle(product.title, metrics?.product_group_titles?.[product.id]);
  const sold = product.sold_base + (metrics?.product_sales[product.id] ?? 0);
  const discount = product.original_price && product.original_price > product.price
    ? Math.round((1 - product.price / product.original_price) * 100)
    : null;

  return (
    <Link to="/product/$id" params={{ id: product.id }} preload="intent"
      onClick={() => void client.prefetchQuery(productQuery(product.id))}
      className="product-card group min-w-0 flex flex-col overflow-hidden rounded-xl border border-border bg-card/80 backdrop-blur-sm">
      {/* Cover */}
      <div className="product-card-media relative overflow-hidden bg-surface-2">
        <img key={product.cover_url} {...productImageSize(product.cover_url)} src={productCover(product.cover_url)} srcSet={productCoverSet(product.cover_url)}
          sizes={`${priority ? '' : 'auto, '}(max-width: 639px) 92vw, (max-width: 1023px) 48vw, (max-width: 1280px) 32vw, 405px`} alt=""
          onError={(event) => recoverProductCover(event.currentTarget, product.cover_url)}
          onLoad={priority ? () => performance.mark('store:first-product-image') : undefined}
          className="block h-auto w-full" loading={priority ? 'eager' : 'lazy'} decoding="async" />
        <span className="cover-shine" aria-hidden />
        {product.is_hot && (
          <span className="badge-pulse absolute left-3 top-3 z-[2] inline-flex items-center gap-1 rounded-full bg-danger px-2.5 py-1 text-xs font-semibold text-white">
            <Flame size={11} /> 爆款
          </span>
        )}
        {discount && (
          <span className="absolute right-3 top-3 z-[2] rounded-full bg-gradient-to-r from-primary to-neon-cyan px-2.5 py-1 text-xs font-bold text-primary-foreground shadow-md shadow-primary/30">
            -{discount}%
          </span>
        )}
      </div>

      {/* Body */}
      <div className="product-card-body flex min-w-0 flex-1 flex-col p-4">
        <div className="product-card-heading mb-1 flex flex-wrap items-start gap-x-2 gap-y-1">
          <h3 className="text-sm font-semibold leading-snug text-foreground group-hover:text-primary transition-colors">
            {title}
          </h3>
          {product.badge && (
            <span className="shrink-0 rounded bg-surface-3 px-1.5 py-0.5 text-[10px] text-muted-foreground">{product.badge}</span>
          )}
        </div>
        {product.subtitle && (
          <p className="mb-3 line-clamp-2 text-xs leading-relaxed text-muted-foreground">{product.subtitle}</p>
        )}
        <div className="product-card-pricing mt-auto flex flex-wrap items-baseline justify-between gap-2">
          <div className="price-tag text-lg">
            <span className="currency">¥</span>
            <span>{formatYuan(product.price)}</span>
            {product.original_price && Number(product.original_price) > Number(product.price) && (
              <span className="original">¥{formatYuan(product.original_price)}</span>
            )}
          </div>
          <div className="product-card-availability">
            {sold > 0 && <span className="text-xs text-muted-foreground">已售 {sold.toLocaleString('zh-CN')}</span>}
            <span className={`stock-badge ${product.stock_level}`}>{STOCK_LABEL[product.stock_level]}</span>
          </div>
        </div>
      </div>
    </Link>
  );
}
