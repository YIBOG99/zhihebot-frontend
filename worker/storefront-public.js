const endpoints = {
  '/api/zpay/storefront/categories': { path: 'categories?select=*&order=sort_order', ttl: 60 },
  '/api/zpay/storefront/catalog': {
    path: 'products?select=*&is_active=eq.true&parent_code=is.null&order=sort_order',
    ttl: 20,
  },
  '/api/zpay/storefront/metrics': { path: 'rpc/store_public_metrics', ttl: 15, method: 'POST' },
};

export async function storefrontPublic(request, context, origin, publishableKey) {
  const url = new URL(request.url);
  const route = endpoints[url.pathname];
  if (!Object.hasOwn(endpoints, url.pathname)) return new Response(null, { status: 404 });
  if (request.method !== 'GET') return new Response(null, { status: 405, headers: { Allow: 'GET' } });
  url.search = '';
  const cacheKey = new Request(url);
  const cache = globalThis.caches?.default;
  const cached = await cache?.match(cacheKey).catch(() => undefined);
  if (cached) return cached;

  try {
    const upstream = await fetch(origin + '/rest/v1/' + route.path, {
      method: route.method ?? 'GET',
      headers: { apikey: publishableKey, ...(route.method ? { 'Content-Type': 'application/json' } : {}) },
      body: route.method ? '{}' : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(4500),
    });
    if (!upstream.ok) throw new Error('Public store read failed');
    const response = Response.json(await upstream.json(), { headers: {
      'Cache-Control': 'public, max-age=' + route.ttl,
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
