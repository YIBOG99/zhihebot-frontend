import { brandLogoUrl, defaultBrowserTitle } from "../shared/brand-logo.js";
import { guestDeviceTag } from "../shared/guest-device.js";

async function refreshMetadata(key, cache, origin, publishableKey, readJson) {
  const result = await readJson(origin + "/rest/v1/site_settings?select=key,value&key=in.(branding,announcement,brand,home_metrics)", {
    headers: { apikey: publishableKey }, timeout: 2000,
  });
  if (!result.ok) return null;
  const settings = Object.fromEntries(result.data.map(row => [row.key, row.value]));
  const branding = settings.branding ?? {};
  const metadata = {
    logo: brandLogoUrl(branding, new URL(key.url).origin),
    title: branding.browser_title?.trim().slice(0,100) || defaultBrowserTitle,
    home: { announcement: settings.announcement ?? null, brandName: settings.brand?.name,
      motion: settings.home_metrics?.horizon_motion !== false },
    updated: Date.now(),
  };
  await cache?.put(key, Response.json(metadata, { headers: { "Cache-Control": "public, max-age=300" } })).catch(() => {});
  return metadata;
}

export async function readBrand(request, ctx, origin, publishableKey, readJson) {
  const cache = globalThis.caches?.default;
  const key = new Request(new URL("/api/zpay/_store_document_v2",request.url));
  const cached = await cache?.match(key).catch(() => null);
  const metadata = cached && await cached.json();
  if (metadata && Date.now() - metadata.updated < 20000) return metadata;
  const refresh = refreshMetadata(key, cache, origin, publishableKey, readJson).catch(() => null);
  ctx.waitUntil(refresh);
  return metadata || refresh;
}

function escapeAttribute(value) {
  return value.replace(/[&"<>]/g, character => ({ "&":"&amp;", '"':"&quot;", "<":"&lt;", ">":"&gt;" })[character]);
}

export async function brandDocument(request,env,ctx,origin,publishableKey,readJson,homeBrand,guest) {
  const assetRequest = guest ? new Request(request) : request;
  if (guest) {
    for (const name of ['If-Modified-Since', 'If-None-Match', 'Range']) assetRequest.headers.delete(name);
  }
  const [asset,brand,tag] = await Promise.all([
    env.ASSETS.fetch(assetRequest),
    // The home metadata request has already run in parallel with the access check.
    Promise.race([homeBrand ?? readBrand(request,ctx,origin,publishableKey,readJson).catch(() => null),
      new Promise(resolve => setTimeout(() => resolve(null), homeBrand ? 50 : 160))]),
    guest && guestDeviceTag(guest.existing ?? guest.seed),
  ]);
  if (!asset.headers.get("Content-Type")?.includes("text/html")) return asset;
  const home = new URL(request.url).pathname === "/";
  const rewriter = new HTMLRewriter();
  if (brand) rewriter.on("title",{element(element){ element.setInnerContent(brand.title); }});
  const response = rewriter.on("head",{element(element){
    let tags = '<link rel="preconnect" crossorigin href="'+origin+'">';
    if (tag) tags += '<meta name="store-guest" content="'+tag+'"'+
      (guest.seed ? ' data-seed="'+guest.seed+'"' : '')+'>';
    if (home) tags += '<link rel="preload" as="image" href="/visuals/event-horizon.webp">' +
      '<link rel="preload" as="fetch" crossorigin href="/api/zpay/storefront/catalog" fetchpriority="low">' +
      '<link rel="preload" as="fetch" crossorigin href="/api/zpay/storefront/categories" fetchpriority="low">';
    if (brand) {
      const logo = escapeAttribute(brand.logo);
      tags += '<link rel="preload" as="image" data-brand fetchpriority="high" href="'+logo+'"><link rel="icon" href="'+logo+'">';
      if (home) tags += '<script type="application/json" id="store-home-bootstrap">' +
        JSON.stringify(brand.home).replace(/</g, '\\u003c') + '</script>';
    }
    element.prepend(tags,{html:true});
  }}).transform(asset);
  response.headers.set("Strict-Transport-Security", "max-age=2592000");
  if (guest || /^\/admin\/?$/.test(new URL(request.url).pathname)) {
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.delete("ETag");
    response.headers.delete("Last-Modified");
  }
  return response;
}
