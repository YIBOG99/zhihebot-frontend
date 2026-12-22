import { PRODUCT_PLACEHOLDER } from '@/lib/assets';
import previews from './catalog-previews.json';

const optimized: Readonly<Record<string, { src: string; width: number; height: number }>> = previews;

function localPreview(source: string | null | undefined) {
  if (!source) return;
  try {
    const url = new URL(source);
    if (url.protocol === 'https:') return optimized[url.hostname + url.pathname];
  } catch { /* Relative and custom cover URLs use their original source. */ }
}

export function productCover(source: string | null | undefined) {
  return localPreview(source)?.src ?? (source || PRODUCT_PLACEHOLDER);
}

export function productImageSize(source: string | null | undefined) {
  const image = localPreview(source);
  if (image) return { width: image.width, height: image.height };
  if (!source) return { width: 640, height: 640 };
}

export function productCoverSet(source: string | null | undefined, full = false) {
  const image = localPreview(source);
  if (!image) return;
  const base = image.src.slice(0, -'.webp'.length);
  const thumbnails = `${base}-320.webp 320w, ${base}-640.webp 640w`;
  return full ? `${thumbnails}, ${image.src} ${image.width}w` : thumbnails;
}

export function recoverProductCover(image: HTMLImageElement, source: string | null | undefined) {
  image.removeAttribute('srcset');
  const current = image.getAttribute('src');
  if (current && source && current !== source && current !== PRODUCT_PLACEHOLDER) image.src = source;
  else if (current !== PRODUCT_PLACEHOLDER) image.src = PRODUCT_PLACEHOLDER;
}
