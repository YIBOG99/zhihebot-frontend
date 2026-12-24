// Only fingerprinted build output, public previews and site artwork. In SPA
// mode ASSETS can return index.html for a missing file, so check the response too.
export function publicAssetType(path) {
  const bundle = /^\/assets\/[\w.$-]+-[\w-]{8}\.(js|css)$/.exec(path);
  if (bundle) return bundle[1] === 'js' ? /^(?:text|application)\/javascript$/ : /^text\/css$/;
  if (/^\/catalog-preview\/[a-f0-9]{24}(?:-320|-640)?\.webp$/.test(path) ||
      path === '/brand-shop-192.webp' || path === '/visuals/event-horizon.webp') return /^image\/webp$/;
  if (path === '/brand-logo.svg' || path === '/visuals/day-orbits.svg') return /^image\/svg\+xml$/;
  if ([
    '/favicon-48x48.png', '/whale-tab-v1.png', '/favicon-whale-v2.png',
    '/apple-touch-icon.png', '/apple-touch-icon-180x180.png',
    '/apple-touch-icon-precomposed.png', '/apple-touch-icon-180x180-precomposed.png'
  ].includes(path)) return /^image\/png$/;
  if (path === '/favicon.ico') return /^image\/(?:x-icon|vnd\.microsoft\.icon)$/;
}

export async function publicAsset(request, env, type) {
  const asset = await env.ASSETS.fetch(request);
  if (asset.status === 304 || type.test(asset.headers.get('Content-Type')?.split(';')[0].trim() ?? '')) return asset;
  return new Response(null, {status: 404, headers: {'Cache-Control': 'no-store'}});
}
