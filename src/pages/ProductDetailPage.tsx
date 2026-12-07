import { Link, useParams } from '@tanstack/react-router';
import { ChevronRight, ShoppingCart, ShieldCheck, Clock, Zap, MousePointerClick, ClipboardCheck, CreditCard, PackageCheck, ArrowRight } from 'lucide-react';
import { useProduct, useCategories, useProducts } from '@/lib/queries';
import { ClauseBlocks } from '@/components/ClauseBlocks';
import { ProductCard } from '@/components/ProductCard';
import { PRODUCT_PLACEHOLDER } from '@/lib/assets';
import { formatYuan } from '@/lib/utils';

const STOCK_LABEL: Record<string, string> = { many: '库存充足，可立即发货', some: '库存紧张，建议尽快下单', few: '仅剩少量，售完即止', out: '暂时缺货' };

export function ProductDetailPage() {
  const { id } = useParams({ strict: false }) as { id: string };
  const { data: product, isLoading } = useProduct(id);
  const { data: categories = [] } = useCategories();
  const { data: catalog = [] } = useProducts(product?.category_slug ?? undefined);

  if (isLoading) return (
    <div className="mx-auto max-w-7xl px-4 py-20">
      <div className="h-64 animate-pulse rounded-xl bg-surface-2" />
    </div>
  );
  if (!product) return (
    <div className="mx-auto max-w-7xl px-4 py-24 text-center text-muted-foreground">
      商品不存在或已下架。<Link to="/" className="text-primary underline ml-1">返回首页</Link>
    </div>
  );

  const groupId = product.parent_code || product.id;
  const variants = catalog.filter(item => item.id === groupId || item.parent_code === groupId);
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
          <span className="text-foreground truncate max-w-[200px]">{product.title}</span>
        </div>
      </div>

      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-10">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-2">
          {/* Left: cover */}
          <div className="reveal-left">
            <div className="glow-frame overflow-hidden rounded-2xl border border-border bg-surface-2">
              <img src={product.cover_url || PRODUCT_PLACEHOLDER} alt={product.title} fetchPriority="high" decoding="async" className="w-full aspect-[16/9] object-cover" />
            </div>
            <OrderFlowPanel />
            {/* Trust strip */}
            <div className="mt-4 grid grid-cols-3 gap-3">
              {[
                { icon: ShieldCheck, label: '正规渠道凭证' },
                { icon: Zap, label: '核账后自动发卡' },
                { icon: Clock, label: '全程时间线留痕' },
              ].map(({ icon: Icon, label }) => (
                <div key={label} className="flex flex-col items-center gap-1.5 rounded-lg border border-border bg-card p-3 text-center">
                  <Icon size={16} className="text-primary" />
                  <span className="text-[11px] text-muted-foreground leading-tight">{label}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Right: info + CTA */}
          <div className="reveal-right">
            {product.badge && (
              <span className="mb-3 inline-block rounded-full bg-surface-3 px-3 py-1 text-xs text-muted-foreground">{product.badge}</span>
            )}
            <h1 className="text-2xl sm:text-3xl font-bold leading-tight text-foreground">{product.title}</h1>
            {product.subtitle && <p className="mt-2 text-sm text-muted-foreground leading-relaxed">{product.subtitle}</p>}

            {/* Price box */}
            <div className="mt-6 rounded-xl border border-primary/20 bg-primary/5 p-5">
              <div className="flex items-end gap-3">
                <div className="price-tag text-4xl">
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
                {product.sold_base > 0 && <span>已售 {product.sold_base.toLocaleString()}+ 单</span>}
              </div>
            </div>

            {variants.length > 1 && (
              <section className="mt-5">
                <h2 className="text-sm font-semibold">商品规格</h2>
                <div className="mt-2 flex flex-wrap gap-2">
                  {variants.map(variant => (
                    <Link key={variant.id} to="/product/$id" params={{ id: variant.id }}
                      aria-current={variant.id === product.id ? 'page' : undefined}
                      className="rounded-lg border border-border px-3 py-2 text-xs aria-[current=page]:border-primary">
                      {variant.title} · ¥{formatYuan(variant.price)}
                    </Link>
                  ))}
                </div>
              </section>
            )}
            {/* CTA */}
            <div className="mt-8 flex flex-wrap gap-3">
              {product.stock_level === 'out' ? (
                <button type="button" disabled className="rounded-xl border border-border px-8 py-3.5 text-sm text-muted-foreground">暂时缺货</button>
              ) : <Link to="/checkout/$id" params={{ id: product.id }}
                className="btn-sheen inline-flex items-center gap-2 rounded-xl bg-primary px-8 py-3.5 text-sm font-bold text-primary-foreground shadow-lg shadow-primary/20 transition-all hover:bg-primary-hover hover:shadow-primary/40 active:scale-[0.98]">
                <ShoppingCart size={16} /> 立即下单
              </Link>}
              <Link to="/tutorials"
                className="inline-flex items-center gap-2 rounded-xl border border-border px-6 py-3.5 text-sm text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground">
                查看激活教程
              </Link>
            </div>

            {/* Clause blocks */}
            <div className="mt-10">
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
            <RelatedProducts categorySlug={category.slug} excludeId={product.id} />
          </section>
        )}
      </div>
    </div>
  );
}

function RelatedProducts({ categorySlug, excludeId }: { categorySlug: string; excludeId: string }) {
  const { data: all = [] } = useProducts(categorySlug);
  const related = all.filter((p) => p.id !== excludeId).slice(0, 3);
  if (related.length === 0) return null;
  return (
    <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
      {related.map((p) => (
        <ProductCard key={p.id} product={p} />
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
          <div><div className="order-flow-kicker mb-1 text-[10px] font-bold uppercase tracking-[.24em]">ZHIHE // ORDER PROTOCOL</div>
          <h2 className="text-base font-bold text-foreground sm:text-lg">下单流程 <span className="text-primary">·</span> 简单四步</h2></div>
          <span className="order-flow-live inline-flex items-center gap-2 rounded-full border border-primary/25 px-2.5 py-1 text-[10px] text-primary"><span className="order-flow-live-dot" /> 流程指引</span>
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