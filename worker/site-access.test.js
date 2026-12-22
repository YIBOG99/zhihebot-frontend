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

test('a transient asset check is retried once, but a blocked visitor never gets the asset', async t => {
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
