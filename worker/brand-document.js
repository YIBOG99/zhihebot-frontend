import { brandLogoUrl, defaultBrowserTitle } from "../shared/brand-logo.js";

async function readBrand(request, ctx, origin, publishableKey, readJson) {
  const cache = globalThis.caches?.default;
  const key = new Request(new URL("/api/zpay/_brand_metadata",request.url));
  const cached = await cache?.match(key).catch(() => null);
  if (cached) return cached.json();

  const result = await readJson(origin + "/rest/v1/site_settings?select=value&key=eq.branding&limit=1", {
    headers: { apikey: publishableKey },
    timeout: 650,
  });
  if (!result.ok) return null;
  const brand = result.data[0]?.value ?? {};
  const logo = brandLogoUrl(brand,new URL(request.url).origin);
  const title = typeof brand.browser_title === "string" && brand.browser_title.trim()
    ? brand.browser_title.trim().slice(0,100) : defaultBrowserTitle;
  const metadata = { logo,title };
  if (cache) ctx.waitUntil(cache.put(key,Response.json(metadata,{
    headers: { "Cache-Control": "public, max-age=20" },
  })).catch(() => {}));
  return metadata;
}

function escapeAttribute(value) {
  return value.replace(/[&"<>]/g, character => ({ "&":"&amp;", '"':"&quot;", "<":"&lt;", ">":"&gt;" })[character]);
}

export async function brandDocument(request,env,ctx,origin,publishableKey,readJson) {
  const [asset,brand] = await Promise.all([
    env.ASSETS.fetch(request),
    readBrand(request,ctx,origin,publishableKey,readJson).catch(() => null),
  ]);
  if (!brand || !asset.headers.get("Content-Type")?.includes("text/html")) return asset;
  const logo = escapeAttribute(brand.logo);
  return new HTMLRewriter()
    .on("title",{element(element){ element.setInnerContent(brand.title); }})
    .on("head",{element(element){
      element.prepend('<link rel="preload" as="image" data-brand fetchpriority="high" href="'+logo+'"><link rel="icon" href="'+logo+'">',{html:true});
    }})
    .transform(asset);
}
