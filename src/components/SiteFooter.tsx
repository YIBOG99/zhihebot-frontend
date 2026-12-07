import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { toast } from 'sonner';
import { BrandLogo, useBrandName } from '@/components/BrandLogo';
import { ChannelQrOverlay } from '@/components/ChannelQrOverlay';
import { launchChannel } from '@/lib/channel-launch';
import { announcementContacts } from '@/lib/announcement-contacts';
import { useCategories, useSiteSettings } from '@/lib/queries';
import type { AnnouncementLink } from '@/lib/types';

const FOOTER_LINKS = [
  {
    title: '购买指南',
    links: [
      { to: '/tutorials', label: 'AI 教程中心' },
      { to: '/content/chatgpt-recharge', label: 'ChatGPT 充值与代充指南' },
      { to: '/content/chatgpt-prices-stock', label: 'ChatGPT 套餐价格与库存' },
      { to: '/content/activate-chatgpt-plus', label: 'ChatGPT Plus 激活教程' },
      { to: '/content/chatgpt-pro-5x-20x-buying-guide', label: 'ChatGPT Pro 5X / 20X 怎么选' },
      { to: '/content/codex-subscription-guide', label: 'Codex 充值与订阅指南' },
      { to: '/content/claude-max-5x-20x-guide', label: 'Claude Max 5X / 20X 怎么选' },
      { to: '/content/ai-membership-auto-delivery-guide', label: '自动发货查收说明' },
      { to: '/content/recharge-not-received', label: '充值不到账怎么办' },
    ],
  },
  {
    title: '帮助中心',
    links: [
      { to: '/faq', label: '常见问题' },
      { to: '/content/troubleshooting', label: '自助排查中心' },
      { to: '/orders/lookup', label: '查单' },
      { to: '/account', label: '我的订单' },
    ],
  },
  {
    title: '网站信息',
    links: [
      { to: '/content/about-us', label: '关于智核商店' },
      { to: '/content/terms', label: '服务条款' },
      { to: '/content/privacy', label: '隐私政策' },
      { to: '/content/disclaimer', label: '第三方平台免责声明' },
    ],
  },
];

const linkClass = 'story-link text-sm text-muted-foreground transition-colors hover:text-foreground';

export function SiteFooter() {
  const brandName = useBrandName();
  const { data: categories = [] } = useCategories();
  const { data: settings } = useSiteSettings();
  const [qrLink, setQrLink] = useState<AnnouncementLink | null>(null);
  const contacts = announcementContacts(settings?.announcement?.links).filter((link) =>
    Boolean(link.url || link.account_id || link.qr_url || link.join_key));

  function contact(link: AnnouncementLink) {
    const result = launchChannel(link);
    if (result.notice) toast(result.notice);
    if (!result.handled && (link.qr_url || link.account_id)) setQrLink(link);
  }

  return (
    <footer className="store-footer mt-20 border-t border-border">
      <div className="hr-glow -mt-px" />
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
        <Link to="/" className="mb-7 inline-flex items-center gap-2 text-sm font-semibold">
          <BrandLogo size={30} rounded="full" /> {brandName}
        </Link>
        <nav aria-label="页脚导航" className="grid grid-cols-2 gap-x-4 gap-y-7 sm:gap-x-8 lg:grid-cols-[1fr_1.6fr_1fr_1fr]">
          <div>
            <h2 className="mb-3 text-sm font-semibold">商品分类</h2>
            <ul className="space-y-2">
              {categories.map((category) => (
                <li key={category.slug}><Link to="/category/$slug" params={{ slug: category.slug }} className={linkClass}>{category.name}</Link></li>
              ))}
              <li><Link to="/content/$slug" params={{ slug: 'api-relay' }} className={linkClass}>API / 中转说明</Link></li>
            </ul>
          </div>
          {FOOTER_LINKS.map((group) => (
            <div key={group.title}>
              <h2 className="mb-3 text-sm font-semibold">{group.title}</h2>
              <ul className="space-y-2">
                {group.links.map((link) => (
                  <li key={link.to}><Link to={link.to as never} className={linkClass}>{link.label}</Link></li>
                ))}
                {group.title === '帮助中心' && <li><a href="#store-support" className={linkClass}>联系客服</a></li>}
              </ul>
            </div>
          ))}
        </nav>
        <div id="store-support" className="experience-panel mt-8 scroll-mt-24">
          <h2 className="text-sm font-semibold">联系智核商店</h2>
          <p className="mt-2 text-xs text-muted-foreground">订单问题请准备商城订单号与问题描述。</p>
          {contacts.length > 0 ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {contacts.map((link) => <button type="button" className="spec-chip" key={link.label} onClick={() => contact(link)}>{link.label}</button>)}
            </div>
          ) : <Link to="/orders/lookup" className={linkClass}>先查看订单状态</Link>}
        </div>
        <p className="mt-7 text-xs text-muted-foreground">© 2026 智核商店</p>
      </div>
      {qrLink && <ChannelQrOverlay link={qrLink} onClose={() => setQrLink(null)} />}
    </footer>
  );
}
