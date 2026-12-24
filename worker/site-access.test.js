import assert from 'node:assert/strict';
import test from 'node:test';
import worker from './index.js';

const env = {
  SUPABASE_SERVICE_ROLE_KEY: 'test-only',
  ASSETS: { fetch: () => new Response('fixture') },
};

function request(path, ip) {
  const req = new Request('https://zhihebot.shop' + path, {
    headers: { 'CF-Connecting-IP': ip, 'X-Purchase-Device': 'a'.repeat(64) },
  });
  req.cf = {};
  return req;
}

test('HTTP upgrades to HTTPS before accessing the store, preserving the route', async () => {
  const url = 'http://zhihebot.shop/product/abc?ref=example%2B1';
  const result = await worker.fetch(new Request(url), {}, {});
  assert.equal(result.status, 308);
  assert.equal(result.headers.get('location'), url.replace('http:', 'https:'));
});

test('access check errors are not cached, and only explicit permission succeeds', async t => {
  const results = [new Response('', {status: 503}), Response.json(null), Response.json(false)];
  const db = t.mock.method(globalThis, 'fetch', async () => results.shift());
  const check = () => worker.fetch(request('/api/zpay/site-access', '192.0.2.51'), env, {});
  assert.equal((await check()).status, 503);
  assert.equal((await check()).status, 503);
  assert.deepEqual(await (await check()).json(), {ok: true});
  assert.equal((await check()).status, 200);
  assert.equal(db.mock.callCount(), 3);
});

test('a transient check on a non-public asset retries once and still honors a denial', async t => {
  const results = [new Response('', {status: 503}), Response.json(true)];
  const db = t.mock.method(globalThis, 'fetch', async () => results.shift());
  const asset = () => worker.fetch(request('/assets/entry.js', '192.0.2.52'), env, {});
  assert.equal((await asset()).status, 403);
  assert.equal((await asset()).status, 403);
  assert.equal(db.mock.callCount(), 2);
  results.push(new Response('', {status: 503}), Response.json(false));
  const allowed = await worker.fetch(request('/assets/entry.js', '192.0.2.53'), env, {});
  assert.equal(await allowed.text(), 'fixture');
  assert.equal(db.mock.callCount(), 4);
});

test('an authenticated check still requires a verified account even after an anonymous visit', async t => {
  const req = request('/api/zpay/site-access', '192.0.2.59');
  let verified = false;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.endsWith('/auth/v1/user')) return verified ? Response.json({id:'test-buyer'}) : new Response('',{status:503});
    return Response.json(JSON.parse(init.body)._buyer === 'test-buyer');
  });
  assert.equal((await worker.fetch(req,env,{})).status,200);
  req.headers.set('Authorization','Bearer fixture');
  assert.equal((await worker.fetch(req,env,{})).status,503);
  verified = true;
  assert.equal((await worker.fetch(req,env,{})).status,403);
});

test('public built assets need no database, but unknown and private paths stay guarded', async t => {
  const db = t.mock.method(globalThis, 'fetch', async () => Response.json(true));
  for (const [path, mime] of [
    ['/assets/index-BS4rf8bC.js','application/javascript; charset=utf-8'],
    ['/assets/index-G3PjCsTz.css','text/css'],
    ['/catalog-preview/868a04859b12ba4a8f7b1a7e-640.webp','image/webp'],
    ['/visuals/event-horizon.webp','image/webp'],
    ['/brand-shop-192.webp','image/webp'],
    ['/favicon-48x48.png','image/png'],
    ['/whale-tab-v1.png','image/png'],
    ['/favicon-whale-v2.png','image/png'],
    ['/apple-touch-icon.png','image/png'],
    ['/apple-touch-icon-180x180.png','image/png'],
    ['/apple-touch-icon-precomposed.png','image/png'],
    ['/apple-touch-icon-180x180-precomposed.png','image/png'],
    ['/favicon.ico','image/x-icon'],
  ]) {
    const assets = {ASSETS:{fetch:()=>new Response('public', {headers:{'Content-Type':mime}})}};
    assert.equal(await (await worker.fetch(request(path,'192.0.2.54'),assets,{})).text(), 'public');
    assets.ASSETS.fetch = () => new Response('app shell', {headers:{'Content-Type':'text/html'}});
    assert.equal((await worker.fetch(request(path,'192.0.2.54'),assets,{})).status, 404);
  }
  assert.equal(db.mock.callCount(), 0);
  for (const path of ['/', '/admin', '/assets/index.js', '/api/zpay/site-access', '/api/zpay/storefront/catalog',
    '/payment-codes/example.webp', '/catalog-preview/other.webp', '/assets/admin-BS4rf8bC.js/index.html']) {
    assert.equal((await worker.fetch(request(path,'192.0.2.54'),env,{})).status, 403);
  }
});

test('guest approval on public documents matches the device actually checked and cannot be shared or replayed by HTTP cache', async t => {
  const {guestDeviceTag} = await import('../shared/guest-device.js');
  const {deviceDigest} = await import('./device-fingerprint.js');
  let checked, conditional;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.includes('/site_settings?')) return Response.json([]);
    if (url.endsWith('/read_store_theme')) return Response.json({mode:'auto', start:'08:00', end:'19:00'});
    checked = JSON.parse(init.body);
    return Response.json(false);
  });
  class Rewriter {
    on(tag, spec) {
      if (tag === 'title') spec.element({setInnerContent() {}, after: tags => {this.tags = tags;}});
      return this;
    }
    transform(asset) { return new Response(this.tags, {headers:asset.headers}); }
  }
  const original = globalThis.HTMLRewriter;
  t.after(() => { globalThis.HTMLRewriter = original; });
  globalThis.HTMLRewriter = Rewriter;
  const home = async (cookie, path = '/') => {
    const req = new Request('https://zhihebot.shop' + path, {headers: {
      Accept:'text/html', 'If-None-Match':'old', 'CF-Connecting-IP':'192.0.2.55',
      Cookie:cookie ? 'zhihe_purchase_device='+cookie : '',
    }});
    req.cf = {};
    const result = await worker.fetch(req,{...env, ASSETS:{fetch:r=>{
      assert.equal(new URL(r.url).pathname, '/');
      conditional = r.headers.has('If-None-Match');
      return new Response('', {headers:{'Content-Type':'text/html', ETag:'old'}});
    }}}, {waitUntil(){}});
    assert.equal(conditional, false);
    assert.match(result.headers.get('Server-Timing'), /store_access;dur=/);
    assert.equal(result.headers.get('Cache-Control'),'private, no-store');
    assert.equal(result.headers.has('ETag'),false);
    const html = await result.text();
    assert.match(html, /id="store-schedule"/);
    const seed = html.match(/data-seed="([a-f0-9]{64})"/)?.[1];
    const device = cookie ?? seed;
    assert.ok(device);
    assert.equal(checked._device,await deviceDigest(device,env.SUPABASE_SERVICE_ROLE_KEY));
    assert.equal(checked._ip,'192.0.2.55');
    assert.ok(html.includes('name="store-guest" content="'+await guestDeviceTag(device)+'"'));
    if (cookie) {
      assert.equal(seed,undefined);
      assert.ok(!html.includes(cookie));
    }
    return device;
  };
  const first = await home();
  assert.notEqual(await home(),first);
  await home('c'.repeat(64));
  await home(undefined, '/product/item-1');
  await home(undefined, '/orders/lookup');
});

test('only failed document reads reload, never a denial, API request or payment', async t => {
  let blocked = false;
  t.mock.method(globalThis, 'fetch', async () => Response.json(blocked ? true : null));
  const load = async path => {
    const req = request(path, '192.0.2.56');
    req.headers.set('Accept', 'text/html');
    return worker.fetch(req,env,{waitUntil(){}});
  };
  const failed = await load('/product/abc');
  assert.equal(failed.status,503);
  assert.match(await failed.text(),/http-equiv="refresh"/);
  for (const path of ['/api/zpay/site-access','/pay/zpay-return']) {
    const result = await load(path);
    assert.equal(result.status,503);
    assert.doesNotMatch(await result.text(),/refresh/);
  }
  blocked = true;
  const denied = await load('/');
  assert.equal(denied.status,403);
  assert.doesNotMatch(await denied.text(),/refresh|store-guest/);
});

test('the default whale uses its own tab icon while custom logos keep their version', async () => {
  const {brandIconUrl, brandLogoUrl, defaultFavicon, defaultLogo} = await import('../shared/brand-logo.js');
  const origin = 'https://zhihebot.shop';
  for (const logo_url of [undefined, defaultLogo, origin + defaultLogo, 'https://unnhilwpomxssywtsarw.supabase.co/storage/v1/object/public/product-images/products/1796627338890-rsnk2c.png']) {
    const brand = {logo_url, logo_version:'whale-1'};
    assert.equal(brandLogoUrl(brand, origin), defaultLogo);
    assert.equal(brandIconUrl(brand, origin), defaultFavicon);
  }
  assert.notEqual(defaultFavicon, defaultLogo);
  const custom = {logo_url:'/custom.png',logo_version:'next'};
  assert.equal(brandIconUrl(custom, origin), origin + '/custom.png?_brand_v=next');
});

test('icon links are correct before scripts, unchanged on hydration and reversible for custom branding', async () => {
  const {readFileSync} = await import('node:fs');
  const {brandIconUrl, defaultFavicon, syncIconLink} = await import('../shared/brand-logo.js');
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const origin = 'https://zhihebot.shop';
  const legacy = 'https://unnhilwpomxssywtsarw.supabase.co/storage/v1/object/public/product-images/products/1796627338890-rsnk2c.png?_brand_v=old';
  assert.equal(brandIconUrl({logo_url:legacy}, origin), defaultFavicon);
  for (const [rel, size] of [['icon',48], ['apple-touch-icon',180]]) {
    const tags = [...html.matchAll(/<link\s[^>]*>/g)].filter(m => m[0].includes('rel="' + rel + '"'));
    assert.equal(tags.length, 1);
    assert.ok(tags[0].index < html.indexOf('<title>') && tags[0].index < html.indexOf('<script'));
    const attrs = Object.fromEntries([...tags[0][0].matchAll(/(\w+)="([^"]+)"/g)].map(m => [m[1], m[2]]));
    const original = {...attrs};
    assert.equal(attrs.type, 'image/png');
    assert.equal(attrs.sizes, size + 'x' + size);
    const png = readFileSync(new URL('../public' + attrs.href, import.meta.url));
    assert.equal(png.readUInt32BE(16), size);
    assert.equal(png.readUInt32BE(20), size);
    assert.equal(png[25], 6); // PNG with alpha channel
    let writes = 0;
    const link = {
      getAttribute: name => attrs[name] ?? null,
      setAttribute(name, value) { writes++; attrs[name] = value; },
      removeAttribute(name) { writes++; delete attrs[name]; },
    };
    syncIconLink(link, defaultFavicon);
    assert.equal(writes, 0);
    syncIconLink(link, origin + '/custom.webp');
    assert.deepEqual(attrs, {rel, href:origin + '/custom.webp'});
    syncIconLink(link, defaultFavicon);
    assert.deepEqual(attrs, original);
  }
});

test('iPhone tab icon workaround is optional, reversible and limited to the bare home document', async t => {
  const ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 Version/26.0 Mobile/15E148 Safari/604.1';
  let denied = false;
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('/site_settings?')) return Response.json([]);
    if (url.endsWith('/read_store_theme')) return Response.json(null);
    return Response.json(denied);
  });
  function load(path, cookie = '', headers = {}) {
    const req = new Request('https://zhihebot.shop' + path, {headers: {
      'CF-Connecting-IP':'192.0.2.70', 'User-Agent':ua, Accept:'text/html', Cookie:cookie, ...headers,
    }});
    req.cf = {};
    return worker.fetch(req,env,{waitUntil(){}});
  }
  assert.equal((await load('/')).status,200);
  const enabled = await load('/?safari-icon=enable');
  assert.equal(enabled.status,302);
  assert.equal(enabled.headers.get('Cache-Control'),'private, no-store');
  assert.equal(enabled.headers.get('Location'),'/?icon=whale48');
  const set = enabled.headers.get('Set-Cookie');
  assert.match(set,/Max-Age=2592000; Path=\/; Secure; HttpOnly; SameSite=Lax/);
  const cookie = 'other=1; ' + set.split(';')[0];
  const repeat = await load('/',cookie);
  assert.equal(repeat.headers.get('Location'),'/?icon=whale48');
  assert.equal(repeat.headers.has('Set-Cookie'),false);
  for (const path of ['/?icon=whale48','/?ref=AB12','/?safari-icon=enable&code=abc','/product/test','/orders/lookup','/pay/return?order=1']) {
    const result = await load(path,cookie);
    assert.equal(result.status,200,path);
    assert.equal(result.headers.has('Set-Cookie'),false,path);
  }
  for (const headers of [
    {'User-Agent':ua.replaceAll('iPhone','iPad')}, {'User-Agent':ua.replace('Version/', 'CriOS/')},
    {'Sec-Purpose':'prefetch'}, {'Sec-Fetch-Dest':'iframe'}, {Accept:'application/json'},
  ]) assert.equal((await load('/',cookie,headers)).status,200);
  const reset = await load('/?safari-icon=reset',cookie);
  assert.equal(reset.headers.get('Location'),'/');
  assert.match(reset.headers.get('Set-Cookie'),/Max-Age=0;/);
  denied = true;
  const blocked = await load('/', cookie, {'CF-Connecting-IP': '192.0.2.71'});
  assert.equal(blocked.status,403);
  assert.equal(blocked.headers.has('Location'), false);
});
