import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { storefrontPublic, cachedHomeCatalog } from './storefront-public.js';
import { earlyReads } from './brand-document.js';
import previews from '../src/lib/catalog-previews.json' with { type: 'json' };

test('every product preview includes full, list and thumbnail WebP assets', () => {
  for (const [source, { src, width, height }] of Object.entries(previews)) {
    assert.match(src, /^\/catalog-preview\/[a-f0-9]{24}\.webp$/);
    assert.ok(width > 640 && height > 0, source);
    for (const suffix of ['-320', '-640', '']) {
      const path = src.replace('.webp', suffix + '.webp');
      const bytes = readFileSync(new URL('../public' + path, import.meta.url));
      assert.equal(bytes.toString('ascii', 0, 4), 'RIFF', path);
      assert.equal(bytes.toString('ascii', 8, 12), 'WEBP', path);
      assert.equal(bytes.readUInt32LE(4) + 8, bytes.length, path);
    }
  }
});

test('catalog freshness is independent of browser and CDN TTL overrides', async t => {
  const original = globalThis.caches;
  t.after(() => { globalThis.caches = original; });
  const entries = new Map();
  globalThis.caches = { default: {
    async put(key, response) {
      assert.equal(response.headers.get('Cache-Control'), 'public, max-age=20');
      response.headers.set('Cache-Control', 'public, max-age=14400');
      entries.set(key.url, response);
    },
    async match(key) { return entries.get(key.url)?.clone(); },
  }};
  const [url, image] = Object.entries(previews)[0];
  let calls = 0;
  const read = query => storefrontPublic(new Request('https://store.test/api/zpay/storefront/cards?' + query),
    { waitUntil() {} }, 'https://database.test', 'public', async () => ({
      ok: true, data: [{ is_hot: true, cover_url: 'https://' + url, title: '</script><b>', price: ++calls }],
    }));
  for (const state of ['miss', 'hit']) {
    const response = await read(state);
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
    assert.match(response.headers.get('Server-Timing'), new RegExp(state));
    assert.equal(response.headers.get('X-Store-Cover'), image.src.split('/').pop().slice(0,-5) + ',' + image.width);
    assert.equal((await response.json())[0].price, 1);
  }
  assert.equal(entries.size, 1);
  const home = new Request('https://store.test/');
  const snapshot = await cachedHomeCatalog(home);
  assert.equal(snapshot.json.includes('<'), false);
  assert.equal(JSON.parse(snapshot.json)[0].title, '</script><b>');
  assert.doesNotMatch(earlyReads('/', snapshot), /read\(item\)/);
  assert.match(earlyReads('/', snapshot), /preload\("[a-f0-9]{24},/);
  entries.values().next().value.headers.set('X-Store-Time', String(Date.now() - 21000));
  assert.equal(await cachedHomeCatalog(home), undefined);
  assert.equal((await (await read('stale')).json())[0].price, 2);
});

test('only known public resources and images are eligible for early reads', async () => {
  assert.match(earlyReads('/'), /item="cards"/);
  assert.match(earlyReads('/product/item_1-2'), /item="product\/item_1-2"/);
  for (const path of ['/admin','/pay/return','/product/foo%22','/product/foo/bar','/account']) {
    assert.equal(earlyReads(path), '');
  }
  const response = await storefrontPublic(new Request('https://store.test/api/zpay/storefront/product/abc'),
    { waitUntil() {} }, 'https://database.test', 'public', async () => ({
      ok: true, data: [{ cover_url: 'https://unknown.test/image.png' }],
    }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.has('X-Store-Cover'), false);
});

test('cards request only list fields, individual product still reads the full record', async () => {
  const requests = [];
  for (const path of ['cards','product/abc']) {
    const response = await storefrontPublic(new Request('https://store.test/api/zpay/storefront/' + path),
      { waitUntil() {} }, 'https://database.test', 'public', async url => {
        requests.push(new URL(url).searchParams);
        return { ok:true, data:[] };
      });
    assert.equal(response.status,200);
  }
  assert.equal(requests[0].get('is_active'),'eq.true');
  assert.equal(requests[0].get('parent_code'),'is.null');
  assert.match(requests[0].get('select'),/cover_url/);
  assert.doesNotMatch(requests[0].get('select'),/\*|body|detail_images|payment_methods|redeem_url/);
  assert.equal(requests[1].get('select'),'*');
  assert.equal(requests[1].get('id'),'eq.abc');
});
