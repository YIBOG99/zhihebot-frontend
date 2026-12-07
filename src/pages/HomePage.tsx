import { Link } from '@tanstack/react-router';
import { ArrowRight, ChevronRight, Sparkles, Zap } from 'lucide-react';
import { useProducts, useContents, useCategories, useSiteSettings, useStoreMetrics } from '@/lib/queries';
import { BrandLogo } from '@/components/BrandLogo';
import { ProductCard } from '@/components/ProductCard';

function GlitchLine({ text, gradient = false }: { text: string; gradient?: boolean }) {
  return (
    <span className={gradient ? "home-glitch-line home-glitch-line-accent" : "home-glitch-line"}>
      <span className={gradient ? 'home-glitch-core hero-gradient-text' : 'home-glitch-core'}>{text}</span>
      <span className="home-glitch-echo home-glitch-echo-cyan" aria-hidden="true">{text}</span>
      <span className="home-glitch-echo home-glitch-echo-violet" aria-hidden="true">{text}</span>
    </span>
  );
}

function ProductSkeleton() {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="overflow-hidden rounded-2xl border border-border bg-card">
          <div className="aspect-[1.62] animate-pulse bg-surface-2" />
          <div className="space-y-3 p-5">
            <div className="h-5 w-2/3 animate-pulse rounded bg-surface-2" />
            <div className="h-4 w-full animate-pulse rounded bg-surface-2" />
            <div className="h-7 w-1/3 animate-pulse rounded bg-surface-2" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function HomePage() {
  const { data: products = [], isLoading: loadingProducts } = useProducts();
  const { data: guides = [], isLoading: loadingGuides } = useContents('guide');
  const { data: categories = [] } = useCategories();

  const { data: metrics } = useStoreMetrics();
  const { data: settings } = useSiteSettings();
  const stock = settings?.home_metrics?.stock_status;
  const stockLabel = stock === '充足' || stock === '少量' || stock === '紧张' ? stock : '紧张';
  const stats = [
    { label: '上架商品', value: metrics?.active_products },
    { label: '可用库存', value: settings ? stockLabel : undefined },
    { label: '累计成交订单', value: metrics ? metrics.completed_orders + (metrics.display_sales_base ?? 0) : undefined,
      description: metrics?.display_sales_base ? '含展示销量基数' : undefined },
  ];

  const hot = products.filter((p) => p.is_hot).slice(0, 3);
  const allProducts = products;

  return (
    <main className="quantum-home min-h-screen bg-background">
      <section className="quantum-hero relative overflow-hidden border-b border-border">
        <div className="quantum-grid" aria-hidden="true"><div className="quantum-horizon" /><div className="quantum-floor" /></div>
        <div className="home-glow home-glow-a" />
        <div className="home-glow home-glow-b" />
        <div className="relative mx-auto grid max-w-7xl items-center gap-12 px-5 pb-16 pt-16 sm:px-6 sm:pb-20 sm:pt-20 lg:grid-cols-[1.08fr_.92fr] lg:px-8 lg:pb-24 lg:pt-24">
          <div className="relative z-10 max-w-4xl home-hero-copy">
            <div className="hero-kicker">
              <Zap size={14} aria-hidden="true" />
              海外 AI 订阅正规渠道
            </div>
            <h1 className="mt-5 max-w-4xl text-[clamp(2rem,8.8vw,2.75rem)] font-black leading-[1.08] tracking-[-0.045em] text-foreground sm:text-6xl lg:text-[76px]">
              <GlitchLine text="主流 AI 会员权益" />
              <br />
              <GlitchLine text="自助充值·秒级到账" gradient />
            </h1>
            <p className="mt-6 max-w-2xl text-base leading-8 text-muted-foreground sm:text-lg">
              浏览 AI 订阅与数字权益，查看价格、库存和交付说明。付款后可随时查单。
            </p>

            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <a href="#catalog" className="home-primary-btn">
                浏览全部商品 <ArrowRight size={18} />
              </a>
              <Link to="/orders/lookup" className="home-secondary-btn">
                查询订单
              </Link>
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
              <Link to="/guides" className="hover:text-foreground transition">购买说明</Link>
              <span>·</span>
              <Link to="/faq" className="hover:text-foreground transition">售后 FAQ</Link>
              <span>·</span>
              <Link to="/tutorials" className="hover:text-foreground transition">已有卡密？直接充值</Link>
            </div>
          </div>
          <div className="hero-orbit-scene relative mx-auto hidden w-full max-w-[520px] lg:block" aria-hidden="true">
            <div className="orbit-ring orbit-ring-outer" />
            <div className="orbit-ring orbit-ring-inner" />
            <div className="orbit-core store-orbit-core">
              <BrandLogo size={92} rounded="full" />
            </div>
          </div>
        </div>
        <dl className="home-stats relative mx-auto grid max-w-7xl grid-cols-3 gap-2 px-5 pb-8 sm:gap-4 sm:px-6 lg:px-8">
          {stats.map(({ label, value, description }) => (
            <div className="home-stat" key={label}>
              <dt>{label}</dt>
              <dd>{typeof value === 'number' ? value.toLocaleString('zh-CN') : value ?? '—'}</dd>
              {description && <dd className="home-stat-description">{description}</dd>}
            </div>
          ))}
        </dl>
      </section>

      <section className="mx-auto max-w-7xl px-5 py-14 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-4 rounded-3xl border border-border bg-card p-6 experience-surface sm:flex-row sm:items-center sm:justify-between sm:p-8">
          <div>
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.18em] text-primary"><Sparkles size={14} /> Smart Shopping</div>
            <h2 className="mt-2 text-xl font-bold text-foreground sm:text-2xl">先选方向，再挑档位</h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">ChatGPT 通用创作、Claude 长文与代码、Grok 实时资讯、Gemini 生态办公、Codex / Cursor AI 编程，一页看完。</p>
          </div>
          <div className="flex flex-wrap gap-2 sm:max-w-sm sm:justify-end">
            {categories.map((c) => (
              <Link key={c.slug} to="/category/$slug" params={{ slug: c.slug }} className="category-chip">{c.name.replace(' 专区', '')}</Link>
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-5 pb-14 sm:px-6 lg:px-8">
        <div className="mb-6 flex items-end justify-between gap-4">
          <div>
            <div className="eyebrow">Popular Picks</div>
            <h2 className="mt-2 text-2xl font-black tracking-tight text-foreground sm:text-3xl">本周爆款</h2>
            <p className="mt-1 text-sm text-muted-foreground">下单人数多、反馈稳定的几个档位</p>
          </div>
          <a href="#catalog" className="hidden items-center gap-1 text-sm font-semibold text-primary sm:flex">全部商品 <ChevronRight size={15} /></a>
        </div>
        {loadingProducts ? <ProductSkeleton /> : <div className="quantum-cascade grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{hot.map((p) => <ProductCard key={p.id} product={p} />)}</div>}
      </section>

      <section id="catalog" className="mx-auto max-w-7xl px-5 pb-14 sm:px-6 lg:px-8">
        <div className="mb-6 flex items-end justify-between gap-4">
          <div>
            <div className="eyebrow">All Products</div>
            <h2 className="mt-2 text-2xl font-black tracking-tight text-foreground sm:text-3xl">全部商品</h2>
          </div>
          <Link to="/faq" className="hidden items-center gap-1 text-sm font-semibold text-primary sm:flex">购买前先看 FAQ <ChevronRight size={15} /></Link>
        </div>
        {loadingProducts ? <ProductSkeleton /> : <div className="quantum-cascade grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{allProducts.map((p) => <ProductCard key={p.id} product={p} />)}</div>}
      </section>

      <section className="border-t border-border bg-surface">
        <div className="mx-auto max-w-7xl px-5 py-14 sm:px-6 lg:px-8">
          <div className="mb-6 flex items-end justify-between gap-4">
            <div>
              <div className="eyebrow">Guides</div>
              <h2 className="mt-2 text-2xl font-black tracking-tight text-foreground sm:text-3xl">选购指南</h2>
              <p className="mt-1 text-sm text-muted-foreground">先想清楚要什么，再决定买哪个</p>
            </div>
            <Link to="/guides" className="hidden items-center gap-1 text-sm font-semibold text-primary sm:flex">更多文章 <ChevronRight size={15} /></Link>
          </div>
          {loadingGuides ? <ProductSkeleton /> : (
            <div className="grid gap-4 md:grid-cols-3">
              {guides.slice(0, 3).map((g) => (
                <Link key={g.slug} to="/content/$slug" params={{ slug: g.slug }} className="guide-card">
                  <div className="guide-icon"><Zap size={16} /></div>
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">Guide</div>
                    <h3 className="mt-2 text-sm font-bold leading-6 text-foreground">{g.title}</h3>
                    {g.summary && <p className="mt-2 line-clamp-3 text-xs leading-5 text-muted-foreground">{g.summary}</p>}
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
