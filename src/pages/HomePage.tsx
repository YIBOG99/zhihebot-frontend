import { homeBootstrap } from '@/lib/home-bootstrap';
import { EventHorizon } from '@/components/EventHorizon';
import { Link } from '@tanstack/react-router';
import { ArrowRight, ChevronRight, Search, Zap } from 'lucide-react';
import { useProducts, useContents, useCategories, useSiteSettings, useStoreMetrics } from '@/lib/queries';
import { useEffect, useRef, useState } from 'react';
import { productFamilyTitle } from '@/lib/product-family';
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

  const { data: categories = [] } = useCategories();

  const { data: metrics } = useStoreMetrics();
  const { data: settings } = useSiteSettings();
  const stock = settings?.home_metrics?.stock_status;
  const stockLabel = stock === '充足' || stock === '少量' || stock === '紧张' ? stock : '紧张';
  const stats = [
    { label: '上架商品', value: metrics?.active_products },
    { label: '可用库存', value: settings ? stockLabel : undefined },
    { label: '累计成交订单', value: metrics ? metrics.completed_orders + metrics.display_sales_base : undefined },
  ];

  const hot = products.filter((p) => p.is_hot);
  const [search, setSearch] = useState('');
  const [zone, setZone] = useState('');
  const term = search.trim().toLocaleLowerCase();
  const catalogZone = (product: (typeof products)[number]) =>
    product.title.trim() === '补差价链接' ? 'other' : product.category_slug ?? '';
  const allProducts = products.filter(p => {
    const name = productFamilyTitle(p.title, metrics?.product_group_titles?.[p.id]);
    return (!zone || catalogZone(p) === zone) && [name, p.title, p.subtitle].some(value => value?.toLocaleLowerCase().includes(term));
  });

  const groups = new Map(categories.map(c => [c.slug, { name: c.name, items: [] as typeof products }]));
  for (const product of allProducts) {
    const slug = catalogZone(product);
    const group = groups.get(slug) ?? { name: slug === 'other' ? '其他权益' : slug || '未分类', items: [] };
    group.items.push(product);
    groups.set(slug, group);
  }
  for (const group of groups.values()) {
    group.items.sort((a, b) => Number(a.title.trim() === '补差价链接') - Number(b.title.trim() === '补差价链接') || Number(a.price) - Number(b.price) || a.id.localeCompare(b.id));
  }

  return (
    <main className="quantum-home min-h-screen bg-background">
      <section className="quantum-hero relative overflow-hidden border-b border-border">
        <EventHorizon enabled={settings ? settings.home_metrics?.horizon_motion !== false : homeBootstrap?.motion === true} />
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
        </div>
        <dl className="home-stats relative mx-auto grid max-w-7xl grid-cols-3 gap-2 px-5 pb-8 sm:gap-4 sm:px-6 lg:px-8">
          {stats.map(({ label, value }) => (
            <div className="home-stat" key={label}>
              <dt>{label}</dt>
              <dd>{typeof value === 'number' ? value.toLocaleString('zh-CN') : value ?? '—'}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="zones-heading" className="home-zones mx-auto max-w-7xl px-5 py-10 sm:px-6 lg:px-8">
        <h2 id="zones-heading" className="text-xl font-bold text-foreground sm:text-2xl">商品专区</h2>
        <nav aria-labelledby="zones-heading" className="zone-links">
          {categories.map(c => (
            <Link key={c.slug} to="/category/$slug" params={{ slug: c.slug }}>
              <span className="zone-copy">
                <span>{c.name.replace(' 专区', '')}</span>
                {!loadingProducts && <small>{products.filter(p => catalogZone(p) === c.slug).length} 件商品</small>}
              </span>
              <span className="zone-spectrum" aria-hidden="true" />
              <ChevronRight size={16} aria-hidden="true" />
            </Link>
          ))}
        </nav>
      </section>

      {(loadingProducts || hot.length > 0) && <section className="mx-auto max-w-7xl px-5 pb-14 sm:px-6 lg:px-8">
        <div className="mb-6 flex items-end justify-between gap-4">
          <div>
            <h2 className="mt-2 text-2xl font-black tracking-tight text-foreground sm:text-3xl">本周爆款</h2>
          </div>
          <a href="#catalog" className="inline-flex min-h-11 shrink-0 items-center gap-1 text-sm font-semibold text-primary">全部商品 <ChevronRight size={15} /></a>
        </div>
        {loadingProducts ? <ProductSkeleton /> : <div className="quantum-cascade grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{hot.map((p, i) => <ProductCard priority={i === 0} key={p.id} product={p} metrics={metrics} />)}</div>}
      </section>}

      <section id="catalog" tabIndex={-1} aria-labelledby="catalog-title" className="mx-auto max-w-7xl px-5 pb-14 sm:px-6 lg:px-8">
        <div className="mb-6 flex items-end justify-between gap-4">
          <div>
            <h2 id="catalog-title" className="mt-2 text-2xl font-black tracking-tight text-foreground sm:text-3xl">全部商品</h2>
          </div>
          <Link to="/faq" className="inline-flex min-h-11 shrink-0 items-center gap-1 text-sm font-semibold text-primary">购买常见问题 <ChevronRight size={15} /></Link>
        </div>
        <div className="catalog-controls">
          <label className="catalog-search"><Search size={17} aria-hidden="true" /><input type="search" aria-label="搜索商品" placeholder="搜索商品名称或套餐" value={search} onChange={e => setSearch(e.target.value)} /></label>
          <select aria-label="筛选商品专区" value={zone} onChange={e => setZone(e.target.value)}>
            <option value="">全部专区</option>
            {categories.map(c => <option key={c.slug} value={c.slug}>{c.name}</option>)}
          </select>
        </div>
        {!loadingProducts && (search || zone) && <p className="mb-4 text-sm text-muted-foreground" role="status">找到 {allProducts.length} 件商品 · <button className="text-primary" onClick={() => { setSearch(''); setZone(''); }}>清除筛选</button></p>}
        {!loadingProducts && allProducts.length === 0 && <p className="catalog-empty">{term || zone ? '没有找到匹配的商品，请尝试其他关键词或专区。' : '暂无在售商品。'}</p>}
        {loadingProducts ? <ProductSkeleton /> : <div className="space-y-8">
          {Array.from(groups).sort(([a], [b]) => Number(a === 'other') - Number(b === 'other')).map(([slug, group]) => group.items.length > 0 && (
            <section key={slug} aria-label={group.name}>
              <h3 className="mb-3 border-b border-border pb-2 text-lg font-bold text-foreground">{group.name}</h3>
              <div className="home-catalog-grid grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {group.items.map(p => <ProductCard key={p.id} product={p} metrics={metrics} />)}
              </div>
            </section>
          ))}
        </div>}
      </section>

      <section className="border-t border-border bg-surface">
        <div className="mx-auto max-w-7xl px-5 py-14 sm:px-6 lg:px-8">
          <div className="mb-6 flex items-end justify-between gap-4">
            <div>
                <h2 className="mt-2 text-2xl font-black tracking-tight text-foreground sm:text-3xl">选购指南</h2>
              </div>
            <Link to="/guides" className="inline-flex min-h-11 shrink-0 items-center gap-1 text-sm font-semibold text-primary">更多文章 <ChevronRight size={15} /></Link>
          </div>
          <DeferredGuides />
        </div>
      </section>
    </main>
  );
}

function DeferredGuides() {
  const target = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!target.current || !('IntersectionObserver' in window)) {
      setReady(true);
      return;
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        setReady(true);
      }
    }, { rootMargin: '600px' });
    observer.observe(target.current);
    return () => observer.disconnect();
  }, []);
  return <div ref={target} className="min-h-40">{ready && <GuideCards />}</div>;
}

function GuideCards() {
  const { data: guides = [], isLoading: loadingGuides } = useContents('guide', 3);
  return loadingGuides ? <div role="status" className="py-6 text-sm text-muted-foreground">正在加载指南…</div> : (
    <div className="grid gap-4 md:grid-cols-3">
      {guides.slice(0, 3).map((g) => (
        <Link key={g.slug} to="/content/$slug" params={{ slug: g.slug }} className="guide-card">
          <div className="guide-icon"><Zap size={16} /></div>
          <div>
            <h3 className="text-sm font-bold leading-6 text-foreground">{g.title}</h3>
            {g.summary && <p className="mt-2 line-clamp-3 text-xs leading-5 text-muted-foreground">{g.summary}</p>}
          </div>
        </Link>
      ))}
    </div>
  );
}
