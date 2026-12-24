import { cachedHomeCatalog } from "./storefront-public.js";
import { brandLogoUrl, brandIconUrl, syncIconLink, defaultLogo, defaultBrowserTitle } from "../shared/brand-logo.js";
import { guestDeviceTag } from "../shared/guest-device.js";

// Some iPhone tab overviews keep the icon associated with the original page
// URL. Only opt-in browsers use the fresh URL; sharing it never opts anyone in.
export function safariHomeRedirect(request, url) {
  if (url.pathname !== '/' || url.protocol !== 'https:') return;
  const enable = url.search === '?safari-icon=enable';
  const reset = url.search === '?safari-icon=reset';
  if (!enable && !reset && url.search) return;
  const headers = request.headers;
  const cookie = '__Host-zh_tab_icon';
  if (!enable && !reset && !headers.get('Cookie')?.split(';').some(c => c.trim() === cookie + '=whale48')) return;
  if (!/\biPhone\b.*\bVersion\/.*\bMobile\/.*\bSafari\//.test(headers.get('User-Agent') ?? '')) return;
  if ((headers.get('Sec-Fetch-Dest') ?? 'document') !== 'document' ||
      /prefetch/i.test(headers.get('Sec-Purpose') || headers.get('Purpose') || '')) return;

  const response = new Response(null, {status: 302, headers: {
    Location: reset ? '/' : '/?icon=whale48',
    'Cache-Control': 'private, no-store',
    'Vary': 'Cookie, User-Agent',
  }});
  if (enable || reset) {
    const value = reset ? '; Max-Age=0' : 'whale48; Max-Age=2592000';
    response.headers.set('Set-Cookie', cookie + '=' + value + '; Path=/; Secure; HttpOnly; SameSite=Lax');
  }
  return response;
}

async function refreshMetadata(key, cache, origin, publishableKey, readJson) {
  const themeRead = readJson(origin + "/rest/v1/rpc/read_store_theme", {
    method: "POST", headers: { apikey: publishableKey, "Content-Type": "application/json" }, body: "{}", timeout: 1500,
  }).catch(() => null);
  const result = await readJson(origin + "/rest/v1/site_settings?select=key,value&key=in.(branding,announcement,brand,home_metrics)", {
    headers: { apikey: publishableKey }, timeout: 2000,
  });
  if (!result.ok) return null;
  const settings = Object.fromEntries(result.data.map(row => [row.key, row.value]));
  const branding = settings.branding ?? {};
  const siteOrigin = new URL(key.url).origin;
  // Theme is public. Never delay the announcement waiting for a slow theme read.
  const theme = await Promise.race([themeRead, new Promise(resolve => setTimeout(resolve, 15))]);
  const schedule = theme?.ok && theme.data;
  const metadata = {
    theme: schedule?.mode ? { mode:schedule.mode, start:schedule.start, end:schedule.end } : undefined,
    logo: brandLogoUrl(branding, siteOrigin),
    icon: brandIconUrl(branding, siteOrigin),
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
  const key = new Request(new URL("/api/zpay/_store_document_v6",request.url));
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

// Start same-origin reads while the application bundles are downloading.
// Only fixed route names and a validated product ID can enter the script.
export function earlyReads(path, catalog) {
  const product = /^\/product\/([\w-]{1,100})\/?$/.exec(path);
  if (path !== '/' && !product) return '';
  const cachedCover = /^([a-f0-9]{24},[0-9]{3,4})$/.exec(catalog?.cover)?.[1] ?? '';
  const resource = product ? 'product/' + product[1] : 'cards';
  return `<script>(function(){
    var reads=window.__storeReads={},item="${resource}",detail=item!=="cards";
    function preload(hint){
      var match=/^([a-f0-9]{24}),([0-9]{3,4})$/.exec(hint);
      if(match){
        var base="/catalog-preview/"+match[1],link=document.createElement("link");
        link.rel="preload";link.as="image";link.fetchPriority=detail?"high":"low";
        link.imageSizes=detail?"(max-width: 1023px) 92vw, (max-width: 1280px) 48vw, 594px":"(max-width: 639px) 92vw, (max-width: 1023px) 48vw, (max-width: 1280px) 32vw, 405px";
        link.imageSrcset=base+"-320.webp 320w, "+base+"-640.webp 640w"+(detail?", "+base+".webp "+match[2]+"w":"");
        link.href=base+(detail?".webp":"-640.webp");
        document.head.appendChild(link);
      }
    }
    function read(key){
      var controller=new AbortController(),timer=setTimeout(function(){controller.abort()},5500);
      reads[key]=fetch("/api/zpay/storefront/"+key+"?v=2",{cache:"no-store",signal:controller.signal})
        .then(function(r){
          if(!r.ok||!(r.headers.get("Content-Type")||"").includes("application/json"))return;
          if(key===item)preload(r.headers.get("X-Store-Cover"));
          return r.json();
        }).then(function(rows){
          if(!Array.isArray(rows))return;
          if(detail&&key===item&&rows[0]){
            var group=rows[0].parent_code||rows[0].id;
            if(/^[a-zA-Z0-9_-]{1,100}$/.test(group))read("variants/"+group);
          }
          return rows;
        }).catch(function(){}).finally(function(){clearTimeout(timer)});
    }
    ${catalog ? 'preload("' + cachedCover + '");' : 'read(item);'}
    read("categories");
  })()</script>`;
}

export async function brandDocument(request,env,ctx,origin,publishableKey,readJson,pageBrand,guest,accessTiming) {
  // SPA fallback is explicit so a missing static file never returns an HTML document.
  const assetRequest = new Request(new URL('/',request.url), { headers:request.headers });
  for (const name of ['If-Modified-Since', 'If-None-Match', 'Range']) assetRequest.headers.delete(name);
  const home = new URL(request.url).pathname === '/';
  const [asset,brand,tag,catalog] = await Promise.all([
    env.ASSETS.fetch(assetRequest),
    // The public metadata request has already run in parallel with the access check.
    Promise.race([pageBrand ?? readBrand(request,ctx,origin,publishableKey,readJson).catch(() => null),
      new Promise(resolve => setTimeout(() => resolve(null), pageBrand ? 50 : 160))]),
    guest && guestDeviceTag(guest.existing ?? guest.seed),
    home && Promise.race([cachedHomeCatalog(request).catch(() => null),
      new Promise(resolve => setTimeout(() => resolve(null), 25))]),
  ]);
  if (!asset.headers.get("Content-Type")?.includes("text/html")) return asset;
  const rewriter = new HTMLRewriter();
  if (catalog) rewriter.on("body",{element(element){
    element.append('<script type="application/json" id="store-catalog">' + catalog.json + '</script>', {html:true});
  }});
  if (brand?.icon) {
    for (const rel of ['icon', 'apple-touch-icon']) {
      rewriter.on('link[rel="' + rel + '"]', {element(link) { syncIconLink(link, brand.icon); }});
    }
  }
  // Keep the charset, tab icons and title ahead of scripts and variable-length
  // bootstrap data, including on cached catalog responses.
  const response = rewriter.on("title",{element(element){
    if (brand) element.setInnerContent(brand.title);
    let tags = '<link rel="preconnect" crossorigin href="'+origin+'">';
    if (guest && brand?.theme && Date.now() - brand.updated < 20000) {
      tags += '<script type="application/json" id="store-schedule">' +
        JSON.stringify({ ...brand.theme, now: Date.now() }).replace(/</g, '\\u003c') + '</script>';
    }
    if (tag) tags += '<meta name="store-guest" content="'+tag+'"'+
      (guest.seed ? ' data-seed="'+guest.seed+'"' : '')+'>';
    if (home) tags += '<link rel="preload" as="image" href="/visuals/event-horizon.webp">';
    tags += earlyReads(new URL(request.url).pathname, catalog);
    const logo = escapeAttribute(brand?.logo ?? defaultLogo);
    tags += '<link rel="preload" as="image" data-brand fetchpriority="high" href="'+logo+'">';
    if (home && brand) {
      tags += '<script type="application/json" id="store-home-bootstrap">' +
        JSON.stringify(brand.home).replace(/</g, '\\u003c') + '</script>';
    }
    element.after(tags,{html:true});
  }}).transform(asset);
  response.headers.set("Strict-Transport-Security", "max-age=2592000");
  if (catalog) response.headers.append("Server-Timing", 'store_catalog;desc="inline"');
  if (accessTiming) response.headers.append("Server-Timing", accessTiming);
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.delete("ETag");
  response.headers.delete("Last-Modified");
  return response;
}
