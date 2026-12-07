import { useState, useEffect } from 'react';
import { useLocation } from '@tanstack/react-router';
import { Bell, MessageSquare, Send, AtSign, Mail, Phone, Users, Globe, ShieldCheck, TriangleAlert, ChevronRight, X, Check, ExternalLink, Link2, QrCode, type LucideIcon } from 'lucide-react';
import { toast } from 'sonner';
import { useSiteSettings } from '@/lib/queries';
import { BrandLogo } from '@/components/BrandLogo';
import { ChannelQrOverlay } from '@/components/ChannelQrOverlay';
import { announcementContacts } from '@/lib/announcement-contacts';
import { isSnoozed, setSnooze } from '@/lib/announcement-snooze';
import { getQQShareUrl, getWebUrl, isMobileDevice, launchChannel } from '@/lib/channel-launch';
import type { AnnouncementConfig, AnnouncementLink, LinkAction } from '@/lib/types';

/** 渠道按钮可选图标（白名单，避免任意字符串映射组件） */
const ICON_MAP: Record<string, LucideIcon> = {
  bell: Bell, chat: MessageSquare, telegram: Send, qq: Users, x: AtSign,
  mail: Mail, phone: Phone, globe: Globe, link: Link2, discord: MessageSquare,
};

/** 未选图标时按动作类型给个贴切的默认图标 */
const ACTION_ICON: Record<LinkAction, LucideIcon> = {
  url: ExternalLink, qq_group: Users, wechat: MessageSquare, tel: Phone, mailto: Mail, qrcode: QrCode,
};

function iconOf(link: AnnouncementLink): LucideIcon {
  const name = link.icon;
  if (name && ICON_MAP[name]) return ICON_MAP[name];
  return ACTION_ICON[link.action ?? 'url'];
}

/** 后台未配置时的兜底文案（取自站点品牌设置） */
function withDefaults(cfg: AnnouncementConfig | undefined, brandName?: string): Required<Pick<AnnouncementConfig, 'title' | 'subtitle'>> & AnnouncementConfig {
  return {
    ...cfg,
    title: cfg?.title?.trim() || brandName || '智核商城',
    subtitle: cfg?.subtitle?.trim() || '请认准官方网址，谨防假冒。',
  };
}

function LinkButton({ link, onQr }: { link: AnnouncementLink; onQr: (l: AnnouncementLink) => void }) {
  const Icon = iconOf(link);
  const action = link.action ?? 'url';
  const share = action === 'qq_group' ? getQQShareUrl(link.url) : null;
  const waiting = (action === 'wechat' || action === 'qq_group') && !share && !link.account_id?.trim() && !link.qr_url?.trim();
  const label = (
    <>
      <span className="announcement-tile"><Icon size={19} /></span>
      <span className="min-w-0 flex-1">
        <span className="block break-words text-sm font-semibold text-foreground">{link.label}</span>
        {link.description && <span className="mt-1 block break-words text-xs leading-relaxed text-muted-foreground">{link.description}</span>}
      </span>
      {waiting ? <span className="shrink-0 text-xs text-muted-foreground">待配置</span> : <ChevronRight size={16} className="shrink-0 text-muted-foreground" />}
    </>
  );
  const showExtraQr = Boolean(link.qr_url && (share || (action === 'qq_group' && link.join_key) || action === 'url' || action === 'tel' || action === 'mailto'));
  return (
    <div className="announcement-channel">
      {share ? <a href={share} target={isMobileDevice() ? '_self' : '_blank'} rel="noopener noreferrer"
        className="announcement-channel-action">{label}</a>
        : <button type="button" disabled={waiting} className="announcement-channel-action disabled:cursor-default" onClick={() => {
          const result = launchChannel(link);
          if (result.notice) toast(result.notice, { duration: 2400 });
          if (!result.handled && (link.qr_url || link.account_id)) onQr(link);
        }}>{label}</button>}
      {showExtraQr && <button type="button" className="announcement-qr" aria-label={`打开${link.label}二维码`} title="查看二维码"
        onClick={() => onQr(link)}><QrCode size={17} /></button>}
    </div>
  );
}

/** 全站首页公告弹窗：内容全部来自 site_settings.announcement，店主后台可随时改 */
export function AnnouncementDialog() {
  const { pathname, href } = useLocation();
  return pathname === '/' ? <HomeAnnouncement key={href.split('#', 1)[0]} /> : null;
}

const ANNOUNCEMENT_CACHE = 'zh_home_announcement';
type CachedAnnouncement = { announcement: AnnouncementConfig | null; brandName?: string };

function HomeAnnouncement() {
  const { data } = useSiteSettings();
  const [cached] = useState<CachedAnnouncement | null>(() => {
    try {
      return JSON.parse(localStorage.getItem(ANNOUNCEMENT_CACHE) ?? 'null') as CachedAnnouncement | null;
    } catch { return null; }
  });
  const [dismissed, setDismissed] = useState(isSnoozed);
  const [mute, setMute] = useState(false);
  const [qrLink, setQrLink] = useState<AnnouncementLink | null>(null);
  const announcement = data ? data.announcement : cached?.announcement;
  const brandName = data ? data.brand?.name : cached?.brandName;
  const open = Boolean(announcement && announcement.enabled !== false && !dismissed);

  useEffect(() => {
    if (!data) return;
    try {
      localStorage.setItem(ANNOUNCEMENT_CACHE, JSON.stringify({
        announcement: data.announcement ?? null, brandName: data.brand?.name,
      }));
    } catch { /* Announcement remains available without storage. */ }
  }, [data]);

  useEffect(() => {
    function onPageShow(event: PageTransitionEvent) {
      if (!event.persisted) return;
      setDismissed(isSnoozed());
      setMute(false);
      setQrLink(null);
    }
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);

  // 自绘遮罩没有 Radix 的 RemoveScroll，必须自己锁背景：
  // 否则顾客在弹窗里滑动会滚到公告背后的页面，关掉后停在莫名位置。
  useEffect(() => {
    if (!open && !qrLink) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open, qrLink]);

  if (!announcement) return null;
  const cfg = withDefaults(announcement, brandName);
  const links = announcementContacts(cfg.links).filter((l) => l.label.trim());
  const official = cfg.official_url ?? 'zhihebot.shop';
  const logo = data ? getWebUrl(cfg.logo_url) : undefined;

  function confirm() {
    if (mute) setSnooze(24);
    setDismissed(true);
  }

  return (
    <>
      {open && (
        <div className="announcement-backdrop fixed inset-0 z-[100] grid place-items-center bg-[#080b16]/85 p-3 sm:p-6" role="dialog" aria-modal="true" aria-labelledby="home-announcement-title">
          <div className="quantum-notice announcement-panel notice-refraction" tabIndex={-1}>
            <header className="announcement-header">
              <div className="announcement-logo">
                {logo ? <img src={logo} alt="" className="h-12 w-12 rounded-xl object-contain" /> : <BrandLogo size={48} rounded="lg" />}
              </div>
              <div className="min-w-0">
                <h2 id="home-announcement-title" className="break-words text-xl font-bold leading-tight text-foreground">{cfg.title}</h2>
                <p className="mt-1.5 break-words text-xs leading-relaxed text-muted-foreground sm:text-sm">{cfg.subtitle}</p>
              </div>
              <button type="button" onClick={() => setDismissed(true)} className="announcement-close" aria-label="关闭本次公告"><X size={18} /></button>
            </header>

            <div className="announcement-body">
              {(official.trim() || cfg.security_note?.trim() || cfg.warning_note?.trim()) && (
                <div className="announcement-notes">
                  {official.trim() && <div className="announcement-note">
                    <span className="announcement-tile"><Globe size={17} /></span>
                    <p className="min-w-0 break-words text-sm"><span className="block text-xs text-muted-foreground">官方网址</span>{official}</p>
                  </div>}
                  {cfg.security_note?.trim() && <div className="announcement-note">
                    <span className="announcement-tile"><ShieldCheck size={17} /></span>
                    <p className="min-w-0 break-words text-sm leading-relaxed">{cfg.security_note}</p>
                  </div>}
                  {cfg.warning_note?.trim() && <div className="announcement-note announcement-note-warning">
                    <span className="announcement-tile"><TriangleAlert size={17} /></span>
                    <p className="min-w-0 break-words text-sm leading-relaxed">{cfg.warning_note}</p>
                  </div>}
                </div>
              )}
              {links.length > 0 && <section className="announcement-channels" aria-label="联系方式">
                <h3 className="text-xs font-semibold text-muted-foreground">联系方式</h3>
                {links.map((link, i) => <LinkButton key={`${link.label}-${i}`} link={link} onQr={setQrLink} />)}
              </section>}
            </div>

            <footer className="announcement-footer">
              <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                <input type="checkbox" checked={mute} onChange={(event) => setMute(event.target.checked)} />
                24 小时不显示
              </label>
              <button type="button" onClick={confirm} className="quantum-notice-confirm inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-4 text-sm font-semibold">
                <Check size={15} /> {cfg.cta_label?.trim() || '我知道了'}
              </button>
            </footer>
          </div>
        </div>
      )}
      {qrLink && <ChannelQrOverlay link={qrLink} onClose={() => setQrLink(null)} />}
    </>
  );
}
