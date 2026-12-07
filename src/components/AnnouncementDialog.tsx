import { useState, useEffect } from 'react';
import { useLocation } from '@tanstack/react-router';
import { Bell, MessageSquare, Send, AtSign, Mail, Phone, Users, Globe, ShieldCheck, Lock, Info, Check, ExternalLink, Link2, QrCode, type LucideIcon } from 'lucide-react';
import { toast } from 'sonner';
import { useSiteSettings, useBranding } from '@/lib/queries';
import { BrandLogo } from '@/components/BrandLogo';
import { ChannelQrOverlay } from '@/components/ChannelQrOverlay';
import { isSnoozed, setSnooze } from '@/lib/announcement-snooze';
import { isMobileDevice, launchChannel } from '@/lib/channel-launch';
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
    title: cfg?.title?.trim() || brandName || '欢迎光临',
    subtitle: cfg?.subtitle?.trim() || '请认准官方网址，谨防假冒。',
    ...cfg,
  };
}

function LinkButton({ link, onQr }: { link: AnnouncementLink; onQr: (l: AnnouncementLink) => void }) {
  const Icon = iconOf(link);
  const action = link.action ?? 'url';
  const cls = 'quantum-notice-link group flex min-h-11 w-full flex-wrap items-center justify-center gap-2 rounded-xl px-3 py-2 text-center text-sm font-semibold text-foreground transition-colors active:scale-[0.99]';

  // 未配置的外链仍显示为入口卡片，点击时明确提示缺少链接。
  if (action === 'url' && !link.url.trim()) {
    return (
      <button type="button" onClick={() => toast(link.description || '该渠道链接尚未配置')} className={cls}>
        <span className="quantum-notice-icon">
          <Icon size={16} />
        </span>
        <span className="break-words">{link.label}</span>
        {link.description && <span className="basis-full text-[11px] font-normal leading-4 text-muted-foreground">{link.description}</span>}
      </button>
    );
  }

  // QQ 官方 universal-share 必须由真实用户手势直接点击链接，避免 JS 跳转被 iOS Universal Links 拦截。
  if (action === 'qq_group' && link.url.trim().startsWith('https://qun.qq.com/universal-share/')) {
    return (
      <a href={link.url} target={isMobileDevice() ? '_self' : '_blank'} rel="noopener noreferrer" className={cls}>
        <span className="quantum-notice-icon">
          <Icon size={16} />
        </span>
        <span className="break-words">{link.label}</span>
        {link.description && <span className="basis-full text-[11px] font-normal leading-4 text-muted-foreground">{link.description}</span>}
      </a>
    );
  }

  function click() {
    const r = launchChannel(link);
    if (r.notice) toast(r.notice, { duration: 2600 });
    // handled=false → 展示二维码兜底浮层（qrcode 动作、微信、桌面端 QQ 都走这里）
    if (!r.handled) onQr(link);
  }

  return (
    <button type="button" onClick={click} className={cls}>
      <span className="quantum-notice-icon">
        <Icon size={16} />
      </span>
      <span className="break-words">{link.label}</span>
      {link.description && <span className="basis-full text-[11px] font-normal leading-4 text-muted-foreground">{link.description}</span>}
    </button>
  );
}

/** 全站首页公告弹窗：内容全部来自 site_settings.announcement，店主后台可随时改 */
export function AnnouncementDialog() {
  const { pathname, href } = useLocation();
  return pathname === '/' ? <HomeAnnouncement key={href} /> : null;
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
  const links = (cfg.links ?? []).filter((l) => l.label.trim());
  const hasBlue = Boolean(cfg.official_url?.trim() || cfg.security_note?.trim());
  const hasWarn = Boolean(cfg.warning_note?.trim());

  function confirm() {
    if (mute) setSnooze(24);
    setDismissed(true);
  }

  return (
    <>
      {/* 自绘遮罩而非 shadcn Dialog：需要禁止点遮罩关闭，强制用户看清内容 */}
      {open && (
        <div className="quantum-notice-backdrop popup-holo-backdrop fixed inset-0 z-[100] flex items-center justify-center overflow-x-hidden overflow-y-auto overscroll-contain bg-[#02050d]/85 p-3 backdrop-blur-xl sm:p-6" role="dialog" aria-modal="true" aria-label={cfg.title}>
          <div className="quantum-notice popup-holo-panel relative my-auto max-h-[88dvh] w-[92vw] max-w-md shrink-0 overflow-x-hidden overflow-y-auto rounded-2xl border border-primary/30 bg-surface p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-[0_0_80px_rgba(168,85,247,.18),0_0_28px_rgba(192,132,252,.12)] sm:max-h-[92dvh] sm:w-full sm:rounded-3xl sm:p-6 sm:pb-[calc(1.5rem+env(safe-area-inset-bottom))]" tabIndex={-1}>
            {/* LOGO + 标题 */}
            <div className="flex flex-col items-center text-center">
              <div className="quantum-notice-brand relative mb-2 sm:mb-4">
                <span className="absolute -inset-3 rounded-full bg-gradient-to-tr from-primary/40 via-sky-500/30 to-fuchsia-500/40 blur-md" />
                <BrandLogo size={48} rounded="full" className="relative sm:hidden" />
                <BrandLogo size={64} rounded="full" className="relative hidden sm:block" />
              </div>
              <h2 className="quantum-notice-title text-xl font-bold tracking-tight sm:text-2xl">{cfg.title}</h2>
              <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground sm:mt-2 sm:text-sm">{cfg.subtitle}</p>
            </div>

            {/* 蓝色提示条：官方地址 + 防骗 */}
            {hasBlue && (
              <div className="quantum-notice-info mt-3 space-y-2 rounded-xl border-l-[3px] border-primary bg-primary/[0.06] p-3 sm:mt-6 sm:space-y-2.5 sm:rounded-2xl sm:p-4">
                {cfg.official_url?.trim() && (
                  <p className="flex items-start gap-2.5 text-sm leading-relaxed">
                    <ShieldCheck size={16} className="mt-0.5 shrink-0 text-primary" />
                    <span className="text-muted-foreground">官方地址：<span className="font-semibold text-primary">{cfg.official_url}</span></span>
                  </p>
                )}
                {cfg.security_note?.trim() && (
                  <p className="flex items-start gap-2.5 text-sm leading-relaxed">
                    <Lock size={16} className="mt-0.5 shrink-0 text-primary" />
                    <span className="font-medium text-foreground">{cfg.security_note}</span>
                  </p>
                )}
              </div>
            )}

            {/* 粉色警示条 */}
            {hasWarn && (
              <div className="quantum-notice-warning mt-3 rounded-xl border-l-[3px] border-danger bg-danger/[0.07] p-3 sm:mt-4 sm:rounded-2xl sm:p-4">
                <p className="flex items-start gap-2.5 text-sm font-medium leading-relaxed text-danger">
                  <Info size={16} className="mt-0.5 shrink-0" />
                  <span>{cfg.warning_note}</span>
                </p>
              </div>
            )}

            {/* 渠道按钮 */}
            {links.length > 0 && (
              <div className="quantum-notice-links mt-3 flex flex-col gap-2 sm:mt-5">
                {links.map((l, i) => <LinkButton key={`${l.label}-${i}`} link={l} onQr={setQrLink} />)}
              </div>
            )}

            <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
              <input type="checkbox" checked={mute} onChange={(event) => setMute(event.target.checked)} />
              24 小时不显示
            </label>
            <button onClick={confirm}
              className="quantum-notice-confirm mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition-all hover:bg-primary-hover active:scale-[0.98] sm:mt-6 sm:px-5 sm:py-3.5">
              <Check size={16} /> 我知道了
            </button>

          </div>
        </div>
      )}
      {/* 二维码兜底浮层：叠在公告弹窗之上 */}
      {qrLink && <ChannelQrOverlay link={qrLink} onClose={() => setQrLink(null)} />}
    </>
  );
}
