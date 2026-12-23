import previews from '../src/lib/catalog-previews.json' with { type: 'json' };

// Keep this hint in the same cache entry as the catalog. Never emit an
// arbitrary URL from the database into a response header.
function firstCover(path, rows) {
  if (!Array.isArray(rows)) return;
  const product = (path.endsWith('/catalog') || path.endsWith('/cards')) ? rows.find(p => p.is_hot)
    : path.includes('/product/') ? rows[0] : null;
  if (!product?.cover_url) return;
  try {
    const url = new URL(product.cover_url);
    if (url.protocol === 'https:') return previews[url.hostname + url.pathname];
  } catch { /* No optimization for custom or missing cover URLs. */ }
}

// Cloudflare can override the client TTL on a cache match. Only store the
// public data at the edge and build a separate browser response on both paths.
function clientResponse(response, cacheState, started) {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Server-Timing': 'store_data;dur=' + (Date.now() - started) + ';desc="' + cacheState + '"',
  });
  const hint = response.headers.get('X-Store-Cover');
  if (hint) headers.set('X-Store-Cover', hint);
  return new Response(response.body, { headers });
}

const endpoints = {
  '/api/zpay/storefront/categories': { path: 'categories?select=*&order=sort_order', ttl: 60 },
  '/api/zpay/storefront/cards': {
    path: 'products?select=id,category_slug,badge,title,subtitle,price,original_price,cover_url,stock_level,sold_base,is_hot,commission&is_active=eq.true&parent_code=is.null&order=sort_order',
    ttl: 20,
  },
  // Keep the previous endpoint compatible with browsers running the older bundle.
  '/api/zpay/storefront/catalog': {
    path: 'products?select=*&is_active=eq.true&parent_code=is.null&order=sort_order',
    ttl: 20,
  },
  '/api/zpay/storefront/metrics': { path: 'rpc/store_public_metrics', ttl: 0, method: 'POST' },
};

async function freshEntry(cache, key, ttl) {
  const cached = await cache?.match(key).catch(() => undefined);
  const stored = Number(cached?.headers.get('X-Store-Time'));
  if (cached && stored > 0 && Date.now() - stored < ttl * 1000) return cached;
}

// On a cache hit the public catalog can travel with the already approved
// homepage. Never wait for the database or inline arbitrarily large catalogs.
export async function cachedHomeCatalog(request) {
  const path = '/api/zpay/storefront/cards';
  const key = new Request(new URL(path + '?snapshot=2', request.url));
  const cached = await freshEntry(globalThis.caches?.default, key, endpoints[path].ttl);
  if (!cached) return;
  const bytes = await cached.arrayBuffer();
  if (bytes.byteLength > 192 * 1024) return;
  const text = new TextDecoder().decode(bytes);
  if (!text.startsWith('[')) return;
  return { json: text.replace(/</g, '\\u003c'), cover: cached.headers.get('X-Store-Cover') };
}

export async function storefrontPublic(request, context, origin, publishableKey, readJson) {
  const started = Date.now();
  const url = new URL(request.url);
  const productRoute = /^\/api\/zpay\/storefront\/(product|variants)\/([a-zA-Z0-9_-]{1,100})$/.exec(url.pathname);
  const route = Object.hasOwn(endpoints, url.pathname) ? endpoints[url.pathname]
    : productRoute && {
      path: productRoute[1] === 'product'
        ? 'products?select=*&is_active=eq.true&id=eq.' + productRoute[2] + '&limit=1'
        : 'products?select=id,title,price,parent_code&is_active=eq.true&or=(id.eq.' + productRoute[2] +
          ',parent_code.eq.' + productRoute[2] + ')&order=price,id',
      ttl: 20,
    };
  if (!route) return new Response(null, { status: 404 });
  if (request.method !== 'GET') return new Response(null, { status: 405, headers: { Allow: 'GET' } });
  url.search = '?snapshot=2';
  const cacheKey = new Request(url);
  const cache = route.ttl > 0 ? globalThis.caches?.default : undefined;
  const cached = await freshEntry(cache, cacheKey, route.ttl);
  if (cached) return clientResponse(cached, 'hit', started);

  try {
    const upstream = await readJson(origin + '/rest/v1/' + route.path, {
      method: route.method ?? 'GET',
      headers: { apikey: publishableKey, ...(route.method ? { 'Content-Type': 'application/json' } : {}) },
      body: route.method ? '{}' : undefined,
    });
    if (!upstream.ok) throw new Error('Public store read failed');
    const cover = firstCover(url.pathname, upstream.data);
    const response = Response.json(upstream.data, { headers: {
      'X-Store-Time': String(Date.now()),
      ...(cover ? { 'X-Store-Cover': cover.src.slice('/catalog-preview/'.length,-5) + ',' + cover.width } : {}),
      'Cache-Control': route.ttl > 0 ? 'public, max-age=' + route.ttl : 'no-store',
      'X-Content-Type-Options': 'nosniff',
    } });
    if (cache) context.waitUntil(cache.put(cacheKey, response.clone()).catch(() => {}));
    return clientResponse(response, cache ? 'miss' : 'live', started);
  } catch {
    return Response.json({ message: '商城数据暂时不可用' }, {
      status: 503, headers: { 'Cache-Control': 'no-store' },
    });
  }
}
