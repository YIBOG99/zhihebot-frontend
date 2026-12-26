import { productDetailSections, readProductDetailBlocks } from '@/lib/product-detail-blocks';
import { QuantityInput } from '@/components/QuantityInput';
import { useRef, useState } from 'react';
import { productFamilyTitle } from '@/lib/product-family';
import { Link, useParams } from '@tanstack/react-router';
import { ChevronRight, ShoppingCart, MousePointerClick, ClipboardCheck, CreditCard, PackageCheck, ArrowRight } from 'lucide-react';
import { useProduct, useCategories, useProducts, useProductVariants, useStoreMetrics } from '@/lib/queries';
import { ClauseBlocks } from '@/components/ClauseBlocks';
import { ProductCard } from '@/components/ProductCard';
import { productCover, productCoverSet, productImageSize, recoverProductCover } from '@/lib/product-cover';
import type { StoreMetrics } from '@/supabase/client';
import { formatYuan } from '@/lib/utils';

const STOCK_LABEL = { many: '充足', few: '少量', some: '紧缺' };

export function ProductDetailPage() {
  const [quantity, setQuantity] = useState(1);
  const { id } = useParams({ strict: false }) as { id: string };
  const { data: product, isLoading } = useProduct(id);
  const { data: categories = [] } = useCategories();
  const groupId = product?.parent_code || product?.id;
  const { data: variants = [] } = useProductVariants(groupId);

  const { data: metrics } = useStoreMetrics();

  if (isLoading) return (
    <div className="min-h-screen bg-background" aria-busy="true" aria-label="正在加载商品">
      <div className="h-10 border-b border-border bg-surface/80" />
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
        <div className="product-detail-grid grid grid-cols-1 gap-5 lg:grid-cols-2 lg:gap-7">
          <div className="aspect-[1.62] animate-pulse rounded-xl bg-surface-2" />
          <div className="h-96 animate-pulse rounded-xl bg-surface-2" />
        </div>
      </div>
    </div>
  );
  if (!product) return (
    <div className="mx-auto max-w-7xl px-4 py-24 text-center text-muted-foreground">
      商品不存在或已下架。<Link to="/" className="text-primary underline ml-1">返回首页</Link>
    </div>
  );

  const groupTitles = metrics?.product_group_titles?.[groupId ?? ''];
  const title = productFamilyTitle(product.title, groupTitles ?? variants.slice()
    .sort((left, right) => Number(right.id === groupId) - Number(left.id === groupId))
    .map((variant) => variant.title));
  const details = productDetailSections.flatMap(([section]) => readProductDetailBlocks(product, section));
  const sold = product.sold_base + (metrics?.product_sales[product.id] ?? 0);

  const category = categories.find((c) => c.slug === product.category_slug);
  const discount = product.original_price && Number(product.original_price) > Number(product.price)
    ? Math.round((1 - Number(product.price) / Number(product.original_price)) * 100) : null;

  return (
    <div className="min-h-screen bg-background">
      {/* Breadcrumb */}
      <div className="border-b border-border bg-surface/80 backdrop-blur-sm">
        <div className="mx-auto flex max-w-7xl items-center gap-2 px-4 sm:px-6 lg:px-8 py-3 text-xs text-muted-foreground">
          <Link to="/" className="hover:text-foreground transition-colors">首页</Link>
          <ChevronRight size={12} />
          {category && (<>
            <Link to="/category/$slug" params={{ slug: category.slug }} className="hover:text-foreground transition-colors">{category.name}</Link>
            <ChevronRight size={12} />
          </>)}
          <span className="text-foreground truncate max-w-[200px]">{title}</span>
        </div>
      </div>

      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-10">
        <div className="product-detail-grid grid grid-cols-1 gap-5 lg:grid-cols-2 lg:gap-7">
          <div className="min-w-0">
            <div className="product-media product-cover">
              <img key={product.cover_url} {...productImageSize(product.cover_url)} src={productCover(product.cover_url)} srcSet={productCoverSet(product.cover_url, true)}
                sizes="(max-width: 1023px) 92vw, (max-width: 1280px) 48vw, 594px" alt={product.title} fetchPriority="high" decoding="async" className="block h-auto max-w-full"
                onLoad={() => performance.mark('store:detail-image')}
                onError={(event) => recoverProductCover(event.currentTarget, product.cover_url)} />
            </div>
            <OrderFlowPanel />
          </div>

          <div className="min-w-0">
            <section className="experience-panel product-purchase">
            {product.badge && (
              <span className="mb-3 inline-block rounded-full bg-surface-3 px-3 py-1 text-xs text-muted-foreground">{product.badge}</span>
            )}
            <h1 className="text-2xl sm:text-3xl font-bold leading-tight text-foreground">{title}</h1>
            {title !== product.title && <p className="mt-2 text-xs text-muted-foreground">当前规格 · {product.title}</p>}
            {product.subtitle && <p className="mt-2 text-sm text-muted-foreground leading-relaxed">{product.subtitle}</p>}

            {/* Price box */}
            <div className="product-price-box mt-5 rounded-xl border border-primary/20 p-4">
              <div className="flex items-end gap-3">
                <div className="price-tag experience-accent text-4xl">
                  <span className="currency">¥</span>
                  <span>{formatYuan(product.price)}</span>
                </div>
                {product.original_price && Number(product.original_price) > Number(product.price) && (
                  <span className="pb-1 text-base text-muted-foreground line-through">¥{formatYuan(product.original_price)}</span>
                )}
                {discount && (
                  <span className="mb-1 rounded-full bg-danger px-2 py-0.5 text-xs font-bold text-white">省 {discount}%</span>
                )}
              </div>
              <div className="mt-3 flex items-center gap-4 text-xs text-muted-foreground">
                <span className={`stock-badge ${product.stock_level}`}>{STOCK_LABEL[product.stock_level]}</span>
                {sold > 0 && <span>已售 {sold.toLocaleString('zh-CN')} 件</span>}
              </div>
            </div>

            {variants.length > 1 && (
              <section className="mt-5">
                <h2 className="text-sm font-semibold">商品规格</h2>
                <div className="mt-2 flex flex-wrap gap-2">
                  {variants.map(variant => (
                    <Link key={variant.id} to="/product/$id" params={{ id: variant.id }}
                      aria-current={variant.id === product.id ? 'page' : undefined}
                      className="spec-chip">
                      {variant.title} · ¥{formatYuan(variant.price)}
                    </Link>
                  ))}
                </div>
              </section>
            )}
            <div className="mt-5 flex items-center justify-between gap-3">
              <span className="text-sm font-medium">购买数量</span>
              <div className="product-stepper" role="group" aria-label="购买数量">
                <button type="button" aria-label="减少数量" disabled={quantity <= 1} onClick={() => setQuantity(quantity - 1)}>−</button>
                <QuantityInput value={quantity} onChange={setQuantity} />
                <button type="button" aria-label="增加数量" disabled={quantity >= 2147483647} onClick={() => setQuantity(quantity + 1)}>+</button>
              </div>
            </div>
            <div className="mt-4 flex items-baseline justify-between gap-2 border-t border-border pt-4 text-sm">
              <span className="text-muted-foreground">商品小计</span>
              <strong className="experience-accent text-xl">¥{formatYuan(Number(product.price) * quantity)}</strong>
            </div>
            <PurchaseActions key={JSON.stringify([product.id, details, product.faq])}
              productId={product.id} quantity={quantity} hasDetails={details.length > 0 || !!product.faq?.length} />

            </section>

            <div id="product-terms" tabIndex={-1} className="product-clauses mt-5 scroll-mt-24">
              <ClauseBlocks product={product} />
              {product.faq?.length > 0 && (
                <section className="mt-5 space-y-2">
                  <h2 className="text-sm font-semibold">商品常见问题</h2>
                  {product.faq.map(({ q, a }, i) => (
                    <details key={i} className="rounded-lg border border-border p-3 text-sm">
                      <summary className="cursor-pointer">{q}</summary>
                      <p className="mt-2 whitespace-pre-wrap text-muted-foreground">{a}</p>
                    </details>
                  ))}
                </section>
              )}
            </div>
          </div>
        </div>


        {/* Related products */}
        {category && (
          <section className="mt-16 border-t border-border pt-10">
            <h2 className="mb-6 text-lg font-bold text-foreground">同类推荐</h2>
            <RelatedProducts categorySlug={category.slug} excludeId={product.id} metrics={metrics} />
          </section>
        )}
      </div>
    </div>
  );
}

function RelatedProducts({ categorySlug, excludeId, metrics }: { categorySlug: string; excludeId: string; metrics: StoreMetrics | undefined }) {
  const { data: all = [] } = useProducts(categorySlug);
  const related = all.filter((p) => p.id !== excludeId).slice(0, 3);
  if (related.length === 0) return null;
  return (
    <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
      {related.map((p) => (
        <ProductCard key={p.id} product={p} metrics={metrics} />
      ))}
    </div>
  );
}

function OrderFlowPanel() {
  const steps = [
    { icon: MousePointerClick, number: '01', title: '选择商品', detail: '确认商品与价格' },
    { icon: ClipboardCheck, number: '02', title: '提交订单', detail: '填写必要信息' },
    { icon: CreditCard, number: '03', title: '完成支付', detail: '选择可用支付方式' },
    { icon: PackageCheck, number: '04', title: '获取商品', detail: '按商品说明交付' },
  ];
  return (
    <section className="order-flow-panel mt-5 rounded-2xl border border-primary/25 p-4 sm:p-5" aria-label="下单流程">
      <div className="order-flow-orbit" aria-hidden="true" />
      <div className="relative z-10">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-base font-bold text-foreground sm:text-lg">下单流程</h2>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-2.5">
          {steps.map(({ icon: Icon, number, title, detail }, index) => (
            <div className="order-flow-step group relative rounded-xl border border-white/[.07] bg-white/[.025] p-3" key={number} style={{ animationDelay: String(index * 90) + 'ms' }}>
              <div className="mb-3 flex items-center justify-between"><span className="order-flow-icon flex h-9 w-9 items-center justify-center rounded-xl border border-primary/25 bg-primary/10 text-primary"><Icon size={17} strokeWidth={1.8} /></span><span className="font-mono text-[10px] tracking-widest text-primary/65">{number}</span></div>
              <div className="text-sm font-semibold text-foreground">{title}</div><div className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{detail}</div>
              {index < steps.length - 1 && <ArrowRight className="order-flow-arrow absolute -right-[9px] top-7 z-20 hidden text-primary/60 sm:block" size={16} />}
            </div>
          ))}
        </div>
        <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">请在提交前核对商品说明；实际交付时间与售后范围以商品详情和订单状态为准。</p>
      </div>
    </section>
  );
}
function PurchaseActions({ productId, quantity, hasDetails }: {
  productId: string;
  quantity: number;
  hasDetails: boolean;
}) {
  const [accepted, setAccepted] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const checkbox = useRef<HTMLInputElement>(null);
  return (
    <>
      <div className="mt-4 text-sm leading-relaxed text-muted-foreground">
        {showHint && (
          <p id="terms-hint" role="alert" className="mb-2 text-sm font-medium text-amber-300">
            请先阅读全部规则与条款，勾选下方确认框后再下单。
          </p>
        )}
        <label className="flex cursor-pointer items-start gap-2">
          <input type="checkbox" required autoComplete="off" checked={accepted}
            ref={checkbox} aria-describedby={showHint ? 'terms-hint' : undefined}
            onChange={event => {
              setAccepted(event.currentTarget.checked);
              setShowHint(false);
            }}
            className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer accent-primary" />
          <span>我已阅读并同意本商品的全部规则与条款</span>
        </label>
        {hasDetails && (
          <button type="button" className="ml-7 py-1 text-primary underline underline-offset-4"
            onClick={() => document.getElementById('product-terms')?.scrollIntoView({ block: 'start' })}>
            查看全部规则与条款
          </button>
        )}
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {accepted ? <Link preload="intent" to="/checkout/$id" params={{ id: productId }} search={{ qty: quantity }}
          className="btn-sheen inline-flex justify-center items-center gap-2 rounded-xl bg-primary px-8 py-3.5 text-sm font-bold text-primary-foreground shadow-lg shadow-primary/20 transition-all hover:bg-primary-hover hover:shadow-primary/40 active:scale-[0.98]">
          <ShoppingCart size={16} /> 立即下单
        </Link> : (
          <button type="button" aria-disabled="true"
            onClick={() => {
              setShowHint(true);
              checkbox.current?.focus();
            }}
            className="inline-flex cursor-not-allowed items-center justify-center gap-2 rounded-xl bg-primary px-8 py-3.5 text-sm font-bold text-primary-foreground opacity-50">
            <ShoppingCart size={16} /> 立即下单
          </button>
        )}
        <Link to="/orders/lookup"
          className="inline-flex justify-center items-center gap-2 rounded-xl border border-border px-6 py-3.5 text-sm text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground">
          查询订单
        </Link>
      </div>
    </>
  );
}
