import { useEffect } from 'react';
import { useSiteSettings } from '@/lib/queries';
import { brandIconUrl, defaultBrowserTitle, syncIconLink } from '@/lib/branding';

export function FaviconSync() {
  const { data: settings } = useSiteSettings();
  const brand = settings?.branding;

  useEffect(() => {
    if (!settings) return;
    const icon = brandIconUrl(brand ?? {});
    for (const rel of ['icon', 'apple-touch-icon']) {
      const link = document.head.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`) ?? document.createElement('link');
      if (!link.isConnected) link.rel = rel;
      syncIconLink(link, icon);
      if (!link.isConnected) document.head.appendChild(link);
    }
    const title = brand?.browser_title?.trim() || defaultBrowserTitle;
    if (document.title !== title) document.title = title;
  }, [brand, settings]);

  return null;
}
