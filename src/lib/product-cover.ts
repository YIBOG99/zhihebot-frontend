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

/** A -cover file is published only after its small companion was uploaded. */
export function productThumbnail(source: string) {
  const preview = localPreview(source);
  if (preview) return preview.src.replace(/\.webp$/, '-320.webp');
  const uploaded = /^(https:\/\/[a-z0-9]+\.supabase\.co\/storage\/v1\/object\/public\/product-images\/products\/\d+-[a-z0-9]+)-cover-(webp|png)\.\w+$/;
  return source.replace(uploaded, '$1-320.$2');
}

// Try another local resolution before going back to a potentially retired host.
// Do not turn a failed admin preview into an apparently valid default cover.
export function recoverProductCover(image: HTMLImageElement, source: string | null | undefined, admin = false) {
  const preview = localPreview(source);
  const current = image.currentSrc || image.src;
  const alternatives = new Set<string>();
  if (preview) {
    alternatives.add(preview.src);
    alternatives.add(preview.src.replace(/\.webp$/, '-640.webp'));
    alternatives.add(preview.src.replace(/\.webp$/, '-320.webp'));
  }
  if (source) alternatives.add(source);
  if (!admin) alternatives.add(PRODUCT_PLACEHOLDER);
  const first = image.dataset.initialCover ??= current;
  let index = 0;
  for (const url of alternatives) {
    if (++index <= Number(image.dataset.coverAttempt || 0)) continue;
    let resolved: URL;
    try { resolved = new URL(url, document.baseURI); } catch { continue; }
    if (resolved.href === first || resolved.href === current) continue;
    if (preview && url === source && resolved.origin === location.origin && resolved.pathname === preview.src) continue;
    image.dataset.coverAttempt = String(index);
    image.removeAttribute('srcset');
    image.src = url;
    return true;
  }
  return false;
}
