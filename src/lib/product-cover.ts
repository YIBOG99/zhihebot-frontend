import { PRODUCT_PLACEHOLDER } from '@/lib/assets';
import previews from './catalog-previews.json';

const optimized: Readonly<Record<string, string>> = previews;

export function productCover(source: string | null | undefined) {
  if (!source) return PRODUCT_PLACEHOLDER;
  try {
    const url = new URL(source);
    return url.protocol === 'https:' ? optimized[url.hostname + url.pathname] ?? source : source;
  } catch {
    return source;
  }
}

export function recoverProductCover(image: HTMLImageElement, source: string | null | undefined) {
  const current = image.getAttribute('src');
  if (current && source && current !== source && current !== PRODUCT_PLACEHOLDER) image.src = source;
  else if (current !== PRODUCT_PLACEHOLDER) image.src = PRODUCT_PLACEHOLDER;
}
