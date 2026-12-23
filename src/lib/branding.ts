import { brandLogoUrl as resolveBrandLogo, brandIconUrl as resolveBrandIcon } from '../../shared/brand-logo.js';
import type { BrandingConfig } from '@/lib/types';

export { defaultBrowserTitle } from '../../shared/brand-logo.js';
export const initialLogo = document.querySelector<HTMLLinkElement>('link[rel="preload"][as="image"][data-brand]')?.href;

export function brandLogoUrl(brand: BrandingConfig): string {
  return new URL(resolveBrandLogo(brand, location.origin), location.origin).href;
}

export function brandIconUrl(brand: BrandingConfig): string {
  return new URL(resolveBrandIcon(brand, location.origin), location.origin).href;
}
