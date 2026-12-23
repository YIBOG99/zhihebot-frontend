import { useEffect } from 'react';
import { useSiteSettings } from '@/lib/queries';
import { brandIconUrl, defaultBrowserTitle } from '@/lib/branding';

export function FaviconSync() {
  const { data: settings } = useSiteSettings();
  const brand = settings?.branding;

  useEffect(() => {
    if (!settings) return;
    let icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!icon) {
      icon = document.createElement('link');
      icon.rel = 'icon';
      document.head.appendChild(icon);
    }
    const href = brandIconUrl(brand ?? {});
    if (icon.href !== href) icon.href = href;
    const touch = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
    if (touch) touch.href = href === brandIconUrl({}) ? "/apple-touch-icon.png?v=whale-2" : href;
    document.title = brand?.browser_title?.trim() || defaultBrowserTitle;
  }, [brand, settings]);

  return null;
}
