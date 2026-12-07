import { useState } from 'react';
import { cn } from '@/lib/utils';
import { useBranding, useSiteSettings } from '@/lib/queries';
import { APP_ICON } from '@/lib/assets';
import { brandLogoUrl, initialLogo } from '@/lib/branding';

interface Props {
  size?: number;
  rounded?: 'lg' | 'full';
  className?: string;
}

const FALLBACK_NAME = '智核商店';
export function BrandLogo({ size = 32, rounded = 'lg', className }: Props) {
  const { data: settings } = useSiteSettings();
  const name = settings?.branding?.name;
  const [brokenUrl, setBrokenUrl] = useState<string>();
  const label = (name || FALLBACK_NAME).trim();
  const radius = rounded === 'full' ? 'rounded-full' : 'rounded-xl';

  const imageUrl = settings ? brandLogoUrl(settings.branding ?? {}) : initialLogo;
  if (!imageUrl) return <span aria-hidden className="shrink-0" style={{ width: size, height: size }} />;

  return (
    <img src={brokenUrl === imageUrl ? APP_ICON : imageUrl} alt={label} width={size} height={size}
      decoding="async" fetchPriority={size >= 40 ? 'high' : 'auto'}
      onError={() => setBrokenUrl(imageUrl)}
      style={{ width: size, height: size }}
      className={cn('shrink-0 object-cover', radius, className)} />
  );
}

export function useBrandName(fallback = FALLBACK_NAME): string {
  const { name } = useBranding();
  const raw = name?.trim();
  if (!raw || raw === '智核' || raw === '知禾商城') return fallback;
  return raw;
}
