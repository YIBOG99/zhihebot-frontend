import { useEffect, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { ChevronDown } from 'lucide-react';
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

  const footerNav = useRef<HTMLElement>(null);
  useEffect(() => {
    const wide = matchMedia('(min-width: 768px)');
    const syncGroups = () => {
      footerNav.current?.querySelectorAll('details').forEach(group => { group.open = wide.matches; });
    };
    syncGroups();
    wide.addEventListener('change', syncGroups);
    return () => wide.removeEventListener('change', syncGroups);
  }, []);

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
        <nav ref={footerNav} aria-label="页脚导航" className="footer-directory">
          <details>
            <summary>商品分类<ChevronDown size={16} aria-hidden="true" /></summary>
            <ul>
              {categories.map(category => (
                <li key={category.slug}><Link to="/category/$slug" params={{ slug: category.slug }} className={linkClass}>{category.name}</Link></li>
              ))}
              <li><Link to="/content/$slug" params={{ slug: 'api-relay' }} className={linkClass}>API / 中转说明</Link></li>
            </ul>
          </details>
          {FOOTER_LINKS.map(group => (
            <details key={group.title}>
              <summary>{group.title}<ChevronDown size={16} aria-hidden="true" /></summary>
              <ul>
                {group.links.map(link => (
                  <li key={link.to}><Link to={link.to as never} className={linkClass}>{link.label}</Link></li>
                ))}
                {group.title === '帮助中心' && <li><a href="#store-support" className={linkClass}>联系客服</a></li>}
              </ul>
            </details>
          ))}
        </nav>
        <section id="store-support" tabIndex={-1} aria-labelledby="store-support-title" className="experience-panel mt-8 scroll-mt-24">
          <h2 id="store-support-title" className="text-sm font-semibold">联系智核商店</h2>
          <p className="mt-2 text-xs text-muted-foreground">订单问题请准备商城订单号与问题描述。</p>
          {contacts.length > 0 ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {contacts.map((link) => <button type="button" className="spec-chip" key={link.label} onClick={() => contact(link)}>{link.label}</button>)}
            </div>
          ) : <Link to="/orders/lookup" className={linkClass}>先查看订单状态</Link>}
        </section>
        <p className="mt-7 text-xs text-muted-foreground">© 2026 智核商店</p>
      </div>
      {qrLink && <ChannelQrOverlay link={qrLink} onClose={() => setQrLink(null)} />}
    </footer>
  );
}
