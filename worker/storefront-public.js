const endpoints = {
  '/api/zpay/storefront/categories': { path: 'categories?select=*&order=sort_order', ttl: 60 },
  '/api/zpay/storefront/catalog': {
    path: 'products?select=*&is_active=eq.true&parent_code=is.null&order=sort_order',
    ttl: 20,
  },
  '/api/zpay/storefront/metrics': { path: 'rpc/store_public_metrics', ttl: 0, method: 'POST' },
};

export async function storefrontPublic(request, context, origin, publishableKey, readJson) {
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
  url.search = '';
  const cacheKey = new Request(url);
  const cache = route.ttl > 0 ? globalThis.caches?.default : undefined;
  const cached = await cache?.match(cacheKey).catch(() => undefined);
  if (cached) return cached;

  try {
    const upstream = await readJson(origin + '/rest/v1/' + route.path, {
      method: route.method ?? 'GET',
      headers: { apikey: publishableKey, ...(route.method ? { 'Content-Type': 'application/json' } : {}) },
      body: route.method ? '{}' : undefined,
    });
    if (!upstream.ok) throw new Error('Public store read failed');
    const response = Response.json(upstream.data, { headers: {
      'Cache-Control': route.ttl > 0 ? 'public, max-age=' + route.ttl : 'no-store',
      'X-Content-Type-Options': 'nosniff',
    } });
    if (cache) context.waitUntil(cache.put(cacheKey, response.clone()).catch(() => {}));
    return response;
  } catch {
    return Response.json({ message: '商城数据暂时不可用' }, {
      status: 503, headers: { 'Cache-Control': 'no-store' },
    });
  }
}
