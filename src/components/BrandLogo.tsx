import { useState } from 'react';
import { useBranding, useSiteSettings } from '@/lib/queries';
import { APP_ICON } from '@/lib/assets';
import { brandLogoUrl, initialLogo } from '@/lib/branding';

interface Props {
  size?: number;
  rounded?: 'lg' | 'full';
  className?: string;
}

const FALLBACK_NAME = '智核商店';
const whaleUrl = new URL(APP_ICON, location.origin).href;

export function BrandLogo(props: Props) {
  const { data: settings } = useSiteSettings();
  const imageUrl = settings ? brandLogoUrl(settings.branding ?? {}) : initialLogo;
  return <BrandImage {...props} imageUrl={imageUrl} label={settings?.branding?.name?.trim() || FALLBACK_NAME} />;
}

// Also used before guest access is resolved, without fetching any settings.
export function BrandImage({ size = 32, rounded = 'lg', className, imageUrl = initialLogo ?? whaleUrl, label = '' }:
  Props & { imageUrl?: string; label?: string }) {
  const [brokenUrl, setBrokenUrl] = useState<string>();
  const src = brokenUrl === imageUrl ? whaleUrl : imageUrl;
  const whale = src === whaleUrl;
  const radius = rounded === 'full' ? 'rounded-full' : 'rounded-xl';

  return (
    <img src={src} alt={label} width={whale ? Math.round(size * 192 / 117) : size} height={size}
      decoding="async" fetchPriority={size >= 40 ? 'high' : 'auto'}
      onError={() => setBrokenUrl(imageUrl)}
      style={whale ? undefined : { width: size, height: size }}
      className={['shrink-0 object-contain', whale ? 'brand-whale' : radius, className].filter(Boolean).join(' ')} />
  );
}

export function useBrandName(fallback = FALLBACK_NAME): string {
  const { name } = useBranding();
  const raw = name?.trim();
  if (!raw || raw === '智核' || raw === '知禾商城') return fallback;
  return raw;
}
