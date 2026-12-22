import { ProductDetailBlockEditor } from '@/components/ProductDetailBlockEditor';
import { productDetailSections } from '@/lib/product-detail-blocks';
// 商品编辑/新增抽屉：分组覆盖 products 全部可编辑字段，保存走 RLS admins_write_products
import { useEffect, useState } from 'react';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription,
} from '@/components/ui/sheet';
import { ImageUploadField } from '@/components/ImageUploadField';
import {
  saveProductDelivery, useAdminProductOrderUnits, validateProductDraft,
} from '@/lib/queries';
import { supabase } from '@/supabase/client';
import type { Category, Product, ProductDraft } from '@/lib/types';

const PAYMENT_OPTIONS = [
  { value: 'alipay', label: '支付宝1' },
  { value: 'alipay_qr', label: '支付宝2' },
  { value: 'alipay5', label: '支付宝 5' },
  { value: 'alipay_backup', label: '支付宝（备用）' },
  { value: 'wechat', label: '微信支付' },
  { value: 'usdt', label: 'USDT（Polygon / TRON）' },
] as const;

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** null = 新增模式 */
  initial: ProductDraft | null;
  categories: Category[];
  products: Product[];
  isNew: boolean;
  onSaved: (draft: ProductDraft, isNew: boolean) => Promise<void> | void;
}

/** 统一小控件样式（避免默认 shadcn 观感，贴合深色后台密度） */
const fieldCls = 'w-full rounded-lg border border-border bg-input px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none transition-colors';
const labelCls = 'mb-1.5 block text-xs font-medium text-muted-foreground';
const errCls = 'mt-1 text-[11px] text-danger';

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 border-t border-border pt-5 first:border-0 first:pt-0">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-primary">{title}</h3>
      {children}
    </section>
  );
}

export function ProductEditSheet({ open, onOpenChange, initial, categories, products, isNew, onSaved }: Props) {
  const { data: orderUnits } = useAdminProductOrderUnits(open && !isNew ? initial?.id : undefined);
  const [d, setD] = useState<ProductDraft | null>(initial);
  const [uploading, setUploading] = useState<Record<string, boolean>>({});
  const [children, setChildren] = useState<string[] | null>(null);
  const [productSearch, setProductSearch] = useState('');
  const [salesInput, setSalesInput] = useState<string | null>(null);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [deliveryText, setDeliveryText] = useState('');
  const [deliveryLoad, setDeliveryLoad] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    if (!open || !initial) return;
    setD(initial);
    setSalesInput(null);
    setChildren(null);
    setUploading({});
    setProductSearch('');
    setErrs({});
    setDeliveryText('');
    if (isNew) { setDeliveryLoad('ready'); return; }
    let active = true;
    setDeliveryLoad('loading');
    void supabase.rpc('admin_product_delivery', { _product_id: initial.id }).then(({ data, error }) => {
      if (!active) return;
      setDeliveryText(data ?? '');
      setDeliveryLoad(error ? 'error' : 'ready');
    });
    return () => { active = false; };
  }, [open, initial, isNew]);

  if (!d) return null;
  const editedProduct = products.find((product) => product.id === initial?.id);
  const selected = children ?? products.filter((product) => product.parent_code === d.id).map((product) => product.id);
  const parentIds = new Set(products.map((product) => product.parent_code).filter(Boolean));
  const options = products.filter((product) => product.id !== d.id
    && (selected.includes(product.id) || (!product.parent_code && !parentIds.has(product.id)
      && `${product.title} ${product.id}`.toLowerCase().includes(productSearch.trim().toLowerCase()))));
  const imageUploadInProgress = Object.values(uploading).some(Boolean);
  const automaticSales = isNew ? 0 : orderUnits;
  const set = <K extends keyof ProductDraft>(k: K, v: ProductDraft[K]) => setD((p) => (p ? { ...p, [k]: v } : p));
  const err = (k: string) => errs[k] ? <p className={errCls}>{errs[k]}</p> : null;

  async function submit() {
    if (!d || deliveryLoad !== 'ready' || imageUploadInProgress) return;
    const savedDraft = { ...d };
    if (salesInput !== null && automaticSales !== undefined) {
      savedDraft.sold_base = String(Number(salesInput) - automaticSales);
    }
    const e = validateProductDraft(savedDraft);
    if (salesInput !== null && (!/^\d+$/.test(salesInput) || e.sold_base)) {
      e.sold_base = '请输入不低于下单累计件数的整数';
    }
    if (d.fulfillment_mode === 'text' && !deliveryText.trim()) e.delivery_text = '请填写付款后交付的文本';
    if (d.fulfillment_mode === 'card' && d.redeem_url.trim() && !/^https?:\/\/[^\s]+$/i.test(d.redeem_url.trim())) e.redeem_url = '请输入以 https:// 或 http:// 开头的兑换地址';
    setErrs(e);
    if (Object.keys(e).length > 0) {
      toast.error(`还有 ${Object.keys(e).length} 处需要修正`);
      return;
    }
    setSaving(true);
    try {
      await saveProductDelivery(savedDraft, deliveryText, isNew, children);
      toast.success(isNew ? '商品已创建' : '商品已保存');
      await onSaved(savedDraft, isNew);
      onOpenChange(false);
    } catch (e2) {
      toast.error(e2 instanceof Error ? e2.message : '保存失败，请重试');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet open={open} onOpenChange={(v) => { if (!saving && !imageUploadInProgress) onOpenChange(v); }}>
      <SheetContent side="right" className="w-full gap-0 overflow-y-auto border-border bg-surface p-0 sm:max-w-xl">
        <SheetHeader className="sticky top-0 z-10 border-b border-border bg-surface/95 px-6 py-4 backdrop-blur">
          <SheetTitle className="text-base text-foreground">{isNew ? '新增商品' : `编辑 · ${d.title || d.id}`}</SheetTitle>
          <SheetDescription className="text-xs">改动立即对前台生效，历史订单展示不受影响。</SheetDescription>
        </SheetHeader>

        <div className="space-y-6 px-6 py-6">
          <Group title="基础信息">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className={labelCls}>商品 ID{!isNew && '（不可修改）'}</label>
                <input className={fieldCls} value={d.id} disabled={!isNew} onChange={(e) => set('id', e.target.value)} />
                {err('id')}
              </div>
              <div>
                <label className={labelCls}>所属分类</label>
                <select className={fieldCls} value={d.category_slug} onChange={(e) => set('category_slug', e.target.value)}>
                  <option value="">未分类</option>
                  {categories.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
                </select>
              </div>
            </div>
            <div>
              <label className={labelCls}>商品名称 *</label>
              <input className={fieldCls} value={d.title} onChange={(e) => set('title', e.target.value)} placeholder="如 ChatGPT Plus 月卡" />
              {err('title')}
            </div>
            <div>
              <label className={labelCls}>副标题</label>
              <input className={fieldCls} value={d.subtitle} onChange={(e) => set('subtitle', e.target.value)} placeholder="一句话卖点" />
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div>
                <label className={labelCls}>售价 ¥ *</label>
                <input className={fieldCls} inputMode="decimal" value={d.price} onChange={(e) => set('price', e.target.value)} />
                {err('price')}
              </div>
              <div>
                <label className={labelCls}>原价 ¥</label>
                <input className={fieldCls} inputMode="decimal" value={d.original_price} onChange={(e) => set('original_price', e.target.value)} placeholder="留空不显示" />
                {err('original_price')}
              </div>
              <div>
                <label className={labelCls} htmlFor="product-display-sales">展示销量</label>
                <input id="product-display-sales" className={fieldCls} inputMode="numeric"
                  disabled={automaticSales === undefined}
                  value={salesInput ?? (automaticSales === undefined ? '' : String(Number(d.sold_base) + automaticSales))}
                  onChange={(e) => setSalesInput(e.target.value)} />
                {err('sold_base')}
                <p className="mt-1.5 text-xs text-muted-foreground">
                  下单累计 {automaticSales?.toLocaleString('zh-CN') ?? '—'} 件。保存后，新订单会继续增加展示销量。
                </p>
              </div>
              <div>
                <label className={labelCls}>排序值</label>
                <input className={fieldCls} inputMode="numeric" value={d.sort_order} onChange={(e) => set('sort_order', e.target.value)} />
                {err('sort_order')}
              </div>
            </div>
          </Group>

          <Group title="商品交付">
            <label className={labelCls}>交付方式
              <select className={fieldCls} value={d.fulfillment_mode} onChange={(e) => set('fulfillment_mode', e.target.value as ProductDraft['fulfillment_mode'])}>
                <option value="card">卡密交付</option>
                <option value="text">文本交付</option>
              </select>
            </label>
            {d.fulfillment_mode === 'card' ? <label className={labelCls}>卡密兑换地址
              <input className={fieldCls} value={d.redeem_url} onChange={(e) => set('redeem_url', e.target.value)} placeholder="https://…" />
              {err('redeem_url')}
            </label> : <label className={labelCls}>付款后交付的文本
              <textarea className={fieldCls} rows={5} maxLength={6000} value={deliveryText} onChange={(e) => setDeliveryText(e.target.value)} disabled={deliveryLoad !== 'ready'} />
              {err('delivery_text')}
            </label>}
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={d.email_delivery} onChange={(e) => set('email_delivery', e.target.checked)} />
              交付后发送邮件
            </label>
            {deliveryLoad === 'error' && <p role="alert" className={errCls}>交付配置读取失败，请重新打开编辑页。</p>}
          </Group>

          <Group title="展示与状态">
            <div>
              <label className={labelCls}>详情图 / 封面图</label>
              <ImageUploadField purpose="cover" value={d.cover_url} onUploadingChange={(pending) => setUploading((previous) => ({ ...previous, cover: pending }))} onChange={(url) => set('cover_url', url)} />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className={labelCls}>角标文案</label>
                <input className={fieldCls} value={d.badge} onChange={(e) => set('badge', e.target.value)} placeholder="如 本周爆款" />
              </div>
              <label className={labelCls}>前台库存状态
                <select className={fieldCls} value={d.stock_level} onChange={(e) => set('stock_level', e.target.value as ProductDraft['stock_level'])}>
                  <option value="many">充足</option>
                  <option value="few">少量</option>
                  <option value="some">紧缺</option>
                </select>
              </label>
            </div>
            <div className="flex flex-wrap gap-5 pt-1">
              <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
                <input type="checkbox" checked={d.is_active} onChange={(e) => set('is_active', e.target.checked)} className="h-4 w-4 accent-primary" />
                上架销售
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
                <input type="checkbox" checked={d.is_hot} onChange={(e) => set('is_hot', e.target.checked)} className="h-4 w-4 accent-primary" />
                在首页「本周爆款」展示
              </label>
            </div>
          </Group>

          <Group title="支付方式">
            <div className="flex flex-wrap gap-4">
              {PAYMENT_OPTIONS.map((o) => {
                const on = d.payment_methods.includes(o.value);
                return (
                  <label key={o.value} className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
                    <input type="checkbox" checked={on} className="h-4 w-4 accent-primary"
                      onChange={(e) => set('payment_methods', e.target.checked
                        ? [...d.payment_methods, o.value]
                        : d.payment_methods.filter((x) => x !== o.value))} />
                    {o.label}
                  </label>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground">客户只会看到在全站支付设置中也已开启的通道。</p>
            {d.payment_methods.length === 0 && <p className={errCls}>此商品未开放支付通道</p>}
          </Group>

          <Group title="父子商品规格">
            {editedProduct?.parent_code ? (
              <p className="text-sm text-muted-foreground">此商品已挂载。请在父商品「{products.find((item) => item.id === editedProduct.parent_code)?.title ?? editedProduct.parent_code}」的编辑页取消勾选。</p>
            ) : (
              <>
                <input className={fieldCls} value={productSearch} onChange={(event) => setProductSearch(event.target.value)}
                  aria-label="查找可挂载商品" placeholder="搜索可挂载商品" />
                <div className="max-h-56 space-y-1 overflow-y-auto">
                  {options.map((option) => (
                    <label key={option.id} className="flex items-center gap-2 rounded-lg border border-border p-2 text-sm">
                      <input type="checkbox" checked={selected.includes(option.id)} onChange={(event) => {
                        setChildren(event.target.checked ? [...selected, option.id] : selected.filter((id) => id !== option.id));
                      }} />
                      <span>{option.title}{!option.is_active && '（已下架）'}</span>
                    </label>
                  ))}
                  {!options.length && <p className="text-xs text-muted-foreground">没有可挂载的商品</p>}
                </div>
                <p className="text-xs text-muted-foreground">已选 {selected.length} 个。保存后，子商品只作为规格显示，取消勾选后恢复独立展示。</p>
              </>
            )}
          </Group>

          <Group title="详情页图文">
            {productDetailSections.map(([section, label]) => (
              <div key={section} className="space-y-2 border-b border-border/60 pb-4 last:border-0 last:pb-0">
                <label className={labelCls} htmlFor={`product-detail-${section}`}>{label}标题</label>
                <input id={`product-detail-${section}`} className={fieldCls} value={d[`${section}_title`]}
                  onChange={event => set(`${section}_title`, event.target.value)} />
                <ProductDetailBlockEditor label={label} blocks={d.detail_blocks[section]} uploading={uploading}
                  onUploadingChange={(id, pending) => setUploading(previous => ({ ...previous, [id]: pending }))}
                  onChange={update => setD(previous => previous && ({
                    ...previous, detail_blocks: { ...previous.detail_blocks, [section]: update(previous.detail_blocks[section]) },
                  }))} />
                {err(`detail_${section}`)}
              </div>
            ))}
          </Group>

          <Group title="消费返佣">
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border bg-card px-4 py-3">
              <input type="checkbox" checked={d.commission_enabled} onChange={(e) => set('commission_enabled', e.target.checked)} className="h-4 w-4 accent-primary" />
              <span className="text-sm text-foreground">该商品参与好友消费返佣</span>
              <span className="text-[11px] text-muted-foreground">不勾选则好友买它不产生任何返佣</span>
            </label>
            {d.commission_enabled && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className={labelCls}>返佣方式</label>
                  <select className={fieldCls} value={d.commission_mode} onChange={(e) => set('commission_mode', e.target.value === 'fixed' ? 'fixed' : 'rate')}>
                    <option value="rate">按实付金额比例</option>
                    <option value="fixed">固定金额券</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>{d.commission_mode === 'rate' ? '比例（%）' : '券面额（元）'}</label>
                  <input className={fieldCls} inputMode="decimal" value={d.commission_value} onChange={(e) => set('commission_value', e.target.value)} placeholder="8" />
                  {err('commission_value')}
                </div>
                <div>
                  <label className={labelCls}>单笔封顶（元）</label>
                  <input className={fieldCls} inputMode="decimal" value={d.commission_cap} onChange={(e) => set('commission_cap', e.target.value)} placeholder="50" />
                  {err('commission_cap')}
                </div>
              </div>
            )}
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              说明：仅当邀请人在后台开启了返佣计佣、且下单好友是其邀请的新客户时才生效；返佣以奖励券形式自动发放给邀请人。
            </p>
          </Group>

          <Group title="商品问答 FAQ">
            {d.faq.length === 0 && <p className="text-xs text-muted-foreground">暂无问答，点下方按钮添加。</p>}
            {d.faq.map((f, i) => (
              <div key={i} className="space-y-1.5 rounded-xl border border-border bg-card p-3">
                <div className="flex items-start gap-2">
                  <input className={fieldCls} value={f.q} placeholder={`第 ${i + 1} 问`}
                    onChange={(e) => set('faq', d.faq.map((x, j) => (j === i ? { ...x, q: e.target.value } : x)))} />
                  <button type="button" onClick={() => set('faq', d.faq.filter((_, j) => j !== i))}
                    className="mt-2 shrink-0 text-muted-foreground transition-colors hover:text-danger" aria-label="删除该问答">
                    <Trash2 size={15} />
                  </button>
                </div>
                <textarea rows={2} className={`${fieldCls} resize-none`} value={f.a} placeholder="答案"
                  onChange={(e) => set('faq', d.faq.map((x, j) => (j === i ? { ...x, a: e.target.value } : x)))} />
                {err(`faq_${i}`)}
              </div>
            ))}
            <button type="button" onClick={() => set('faq', [...d.faq, { q: '', a: '' }])}
              className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-border px-3 py-2 text-xs text-muted-foreground transition-colors hover:border-primary hover:text-primary">
              <Plus size={13} /> 添加一条问答
            </button>
          </Group>
        </div>

        {/* 底部操作条：移动端常驻可见 */}
        <div className="sticky bottom-0 flex items-center justify-end gap-3 border-t border-border bg-surface/95 px-6 py-4 backdrop-blur">
          <button type="button" disabled={saving || imageUploadInProgress} onClick={() => onOpenChange(false)}
            className="rounded-lg border border-border px-5 py-2 text-sm text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50">
            取消
          </button>
          <button type="button" onClick={submit} disabled={saving || deliveryLoad !== 'ready' || imageUploadInProgress}
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-6 py-2 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-60">
            {saving && <Loader2 size={14} className="animate-spin" />}
            {saving ? '保存中…' : isNew ? '创建商品' : '保存修改'}
          </button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
