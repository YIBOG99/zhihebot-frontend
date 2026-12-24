const originalShopLogo = "https://unnhilwpomxssywtsarw.supabase.co/storage/v1/object/public/product-images/products/1796627338890-rsnk2c.png";
export const defaultLogo = "/brand-shop-192.webp?v=whale-1";
export const defaultFavicon = "/favicon-48x48.png";
export const defaultBrowserTitle = "智核商店 · 精选数字商品与数字权益";

/** @param {{logo_url?: string, logo_version?: string}} brand @param {string} origin */
export function brandLogoUrl(brand, origin) {
  const raw = brand.logo_url?.trim();
  if (!raw) return defaultLogo;
  try {
    const url = new URL(raw, origin);
    if (url.protocol !== "https:" && !(raw.startsWith("/") && url.origin === origin)) return defaultLogo;
    // Old saved logo URLs can include a cache version or fragment.
    if (url.origin + url.pathname === originalShopLogo ||
        (url.origin === origin && url.pathname === "/brand-shop-192.webp")) return defaultLogo;
    if (brand.logo_version) url.searchParams.set("_brand_v", brand.logo_version);
    return url.href;
  } catch {
    return defaultLogo;
  }
}

/** @param {{logo_url?: string, logo_version?: string}} brand @param {string} origin */
export function brandIconUrl(brand, origin) {
  const logo = brandLogoUrl(brand, origin);
  return logo === defaultLogo ? defaultFavicon : logo;
}

// The edge HTMLRewriter and the client must agree. Avoid rewriting an already
// correct href on hydration or on each settings refresh.
export function syncIconLink(link, icon) {
  const whale = icon === defaultFavicon;
  const touch = link.getAttribute('rel') === 'apple-touch-icon';
  const attrs = {
    type: whale ? 'image/png' : null,
    sizes: whale ? (touch ? '180x180' : '48x48') : null,
    href: whale && touch ? '/apple-touch-icon-180x180.png' : icon,
  };
  for (const [name, value] of Object.entries(attrs)) {
    if (link.getAttribute(name) === value) continue;
    if (value === null) link.removeAttribute(name);
    else link.setAttribute(name, value);
  }
}
