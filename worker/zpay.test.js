import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { signingText,sign,verifySignature,parseNotification,amountToCents,checkMerchant,CHANNELS,PID,validatePaidNotification,buildCheckout } from './zpay.js';
const md5=async data=>createHash('md5').update(data).digest();
test('canonical ASCII sorting and raw values',()=>assert.equal(signingText({z:'你好 & x',a:'1',empty:'',sign:'skip',sign_type:'MD5',b:'0'}),'a=1&b=0&z=你好 & x'));
test('signature generation and tampering',async()=>{
 const p={b:'2',a:'1',sign_type:'MD5'};
 const key='fixture-secret';
 p.sign=await sign(p,key,md5);
 assert.equal(p.sign,createHash('md5').update('a=1&b=2'+key).digest('hex'));
 assert.equal(await verifySignature(p,key,md5),true);
 assert.equal(await verifySignature({...p,b:'3'},key,md5),false);
});
test('reject duplicate callback fields',()=>assert.throws(()=>parseNotification('https://example.com/?money=1&money=2')));
test('amount cents exact',()=>{assert.equal(amountToCents('5.67'),567);assert.equal(amountToCents('0.01'),1);for(const v of ['0','1.001','1e2','-2','NaN'])assert.throws(()=>amountToCents(v));});
test('fixed channel ids',()=>assert.deepEqual(Object.values(CHANNELS).map(c=>c.cid),['25824','27251','27730']));
test('merchant query no secret returned',async()=>{
 const r=await checkMerchant('fixture-key',async(url,opts)=>{
  assert.equal(url.origin,'https://zpayz.cn');
  assert.equal(url.searchParams.get('act'),'balance');
  assert.equal(url.searchParams.get('pid'),PID);
  assert.equal(opts.redirect,'manual');
  return Response.json({code:1,balance:'4.33',key:'fixture-key'});
 });
 assert.deepEqual(r,{ok:true});
 assert.deepEqual(await checkMerchant(''),{ok:false,reason:'KEY_NOT_CONFIGURED'});
 assert.deepEqual(await checkMerchant('fixture-key',async()=>Response.json({code:0,msg:'private'})),{ok:false,reason:'GATEWAY_REJECTED'});
});

test('safe gateway error classification',async()=>{
 for(const [status,expected] of [[302,'GATEWAY_REDIRECT'],[403,'GATEWAY_HTTP_403'],[503,'GATEWAY_HTTP_503']]) assert.deepEqual(await checkMerchant('fixture-key',async()=>new Response('private',{status})),{ok:false,reason:expected});
 assert.deepEqual(await checkMerchant('fixture-key',async()=>new Response('<html>blocked</html>')),{ok:false,reason:'GATEWAY_HTML_RESPONSE'});
 assert.deepEqual(await checkMerchant('fixture-key',async()=>{throw Error('private fixture-key')}),{ok:false,reason:'GATEWAY_NETWORK_ERROR'});
});

test('paid callback must match trusted order, amount, merchant, type and transaction',async()=>{
 const key='fixture-secret';
 const attempt={channel:'alipay1',orderNo:'ZH123',amount:'10.00',tradeNo:'fixture-trade'};
 const fields={pid:PID,type:'alipay',cid:'25824',out_trade_no:'ZH123',trade_no:'fixture-trade',trade_status:'TRADE_SUCCESS',money:'10.00',sign_type:'MD5'};
 fields.sign=await sign(fields,key,md5);
 assert.equal(await validatePaidNotification(fields,attempt,key,md5),true);
 for(const patch of [{money:'0.01'},{pid:'other'},{out_trade_no:'other'},{trade_no:'other'},{type:'wxpay'},{cid:'27251'},{trade_status:'WAIT_BUYER_PAY'}]){
  const changed={...fields,...patch};changed.sign=await sign(changed,key,md5);
  assert.equal(await validatePaidNotification(changed,attempt,key,md5),false);
 }
 assert.equal(await validatePaidNotification({...fields,sign:'0'.repeat(32)},attempt,key,md5),false);
});

test('hosted checkout signs fixed channel and amount without exposing key',async()=>{
 for(const channel of ['alipay1','alipay2']){
 const r=await buildCheckout({channel,orderNo:'202612070001',name:'AI会员订阅',amount:'12.34'},'fixture-secret',null,md5);
 assert.equal(r.action,'https://zpayz.cn/submit.php');assert.equal(r.method,'POST');assert.equal(r.fields.cid,CHANNELS[channel].cid);assert.equal(r.fields.money,'12.34');assert.equal(await verifySignature(r.fields,'fixture-secret',md5),true);assert.equal(JSON.stringify(r).includes('fixture-secret'),false);
 }
 await assert.rejects(buildCheckout({channel:'other',orderNo:'123',name:'商品',amount:'1.00'},'fixture-secret',null,md5));
});

test('hosted payment binds only database amounts and accepts authenticated callbacks and rejects unsigned evidence', async () => {
 const { paymentRuntime } = await import('./zpay-runtime.js');
 const key = 'fixture-secret';
 const orderNo = '20261207000123456789012345678901';
 const attempt = { provider_order_no: orderNo, channel: 'alipay2', amount: '12.34', state: 'created' };
 const evidence = { code: 1, status: 1, pid: PID, type: 'alipay', param: 'alipay2', out_trade_no: orderNo, trade_no: 'fixture-trade', money: '12.34' };
 const writes = [];
 let answer = { ...evidence, status: 0 };
 let reads = 0;
 const runtime = paymentRuntime({
  digest: md5,
  userId: async () => 'verified-user',
  query: async () => answer,
  db: async (path, body) => {
   if (path.startsWith('zpay_transactions?')) { reads++; return [attempt]; }
   if (path.endsWith('start_hosted_checkout')) {
    assert.deepEqual(body, { _order_id: 'ZH20261207ABCDEF', _channel: 'alipay2', _user_id: 'verified-user', _lookup_hash: null });
    return { ...attempt, name: '测试商品' };
   }
   writes.push([path, body]);
   if (path.endsWith('record_verified_payment')) {
    attempt.state = 'paid';
    attempt.provider_trade_no = body._trade_no;
    return 'paid';
   }
   if (path.endsWith('fulfill_verified_checkout')) {
    attempt.state = 'settled';
    return 'settled';
   }
   throw Error(path);
  },
 });
 const checkout = await runtime.start(new Request('https://zhihebot.shop/api/zpay/start', {
  method: 'POST',
  body: JSON.stringify({ channel: 'alipay2', orderNo: 'ZH20261207ABCDEF', amount: '0.01', cid: '25824' }),
 }), key);
 assert.equal(checkout.fields.money, '12.34');
 assert.equal(checkout.fields.cid, '27251');
 assert.equal(checkout.fields.param, 'alipay2');

 const callback = { ...evidence, trade_status: 'TRADE_SUCCESS', sign_type: 'MD5' };
 delete callback.code;
 delete callback.status;
 callback.sign = await sign(callback, key, md5);
 const url = 'https://zhihebot.shop/api/zpay/notify?' + new URLSearchParams(callback);
 assert.equal(await runtime.notify(url + '&money=0.01', key), false);
 assert.equal(await runtime.notify(url.replace(callback.sign, '0'.repeat(32)), key), false);
 assert.equal(reads, 0);
 assert.equal(await runtime.notify(url, key), false);
 assert.deepEqual(writes, []);
 answer = { ...evidence, trade_no: 'different-trade' };
 assert.equal(await runtime.notify(url, key), false);
 assert.deepEqual(writes, []);
 answer = evidence;
 assert.equal(await runtime.notify(url, key), true);
 assert.equal((await runtime.status(orderNo)).state, 'settled');
 assert.equal(await runtime.notify(url, key), true);
 assert.deepEqual(writes.map(([path]) => path), ['rpc/zpay_record_verified_payment', 'rpc/zpay_fulfill_verified_checkout']);
});

test('standalone checkout uses dedicated callback and return URLs for Alipay', async () => {
 for (const channel of ['alipay1','alipay2']) {
  const config = CHANNELS[channel];
  const signed = await buildCheckout({
   channel, orderNo: '90123456789012345678901234567890', name: '智核商城在线付款', amount: '12.34', quick: true,
  }, 'fixture-secret', null, md5);
  assert.equal(signed.fields.cid, config.cid);
  assert.equal(signed.fields.param, 'quick:' + channel);
  assert.equal(signed.fields.notify_url, 'https://zhihebot.shop/api/zpay/quick/notify');
  assert.equal(signed.fields.return_url, 'https://zhihebot.shop/pay/quick/return');
  assert.equal(await verifySignature(signed.fields, 'fixture-secret', md5), true);
 }
});

test('standalone cashier rejects cross-site requests, invalid amounts and unsigned notifications', async () => {
 const { quickPayment } = await import('./quick-payment.js');
 const origin = 'https://zhihebot.shop';
 const key = 'fixture-secret';
 const page = await quickPayment(new Request(origin + '/pay/quick'), key);
 assert.equal(page.status, 200);
 assert.match(await page.text(), /支付宝1.*支付宝2.*微信支付/);
 const post = (body, source = origin) => quickPayment(new Request(origin + '/pay/quick', {
  method: 'POST', headers: { Origin: source, 'Content-Type': 'application/x-www-form-urlencoded' }, body,
 }), key);
 assert.equal((await post('channel=wechat&amount=1.00', 'https://external.invalid')).status, 403);
 for (const body of ['channel=wechat&amount=0', 'channel=wechat&amount=10000', 'channel=usdt&amount=1', 'channel=wechat&amount=1&amount=2']) {
  assert.equal((await post(body)).status, 400);
 }
 assert.equal((await quickPayment(new Request(origin + '/api/zpay/quick/notify'), key)).status, 400);
 assert.equal((await quickPayment(new Request(origin + '/pay/quick/return'), key)).status, 400);
});

test('merchant order query accepts omitted optional metadata and rejects mismatches', async () => {
 const { matchQuery } = await import('./zpay-runtime.js');
 const attempt = { provider_order_no: '9'.repeat(32), amount: '0.01', channel: 'alipay1' };
 const evidence = { code: 1, status: 1, type: 'alipay', out_trade_no: attempt.provider_order_no, trade_no: 'fixture', money: '0.01' };
 assert.equal(matchQuery(evidence, attempt), true);
 for (const patch of [{ pid: 'other' }, { param: 'alipay2' }, { cid: '27251' }, { money: '1.00' }, { status: 0 }, { out_trade_no: '8'.repeat(32) }]) {
  assert.equal(matchQuery({ ...evidence, ...patch }, attempt), false);
 }
});

test('purchase fingerprint is validated and stored as a server-keyed identifier', async () => {
 const { purchaseDevice } = await import('./device-fingerprint.js');
 const fingerprint = 'ab'.repeat(32);
 const request = new Request('https://example.com', { headers: { 'X-Purchase-Device': fingerprint } });
 const identifier = await purchaseDevice(request, 'fixture-key');
 assert.match(identifier, /^[a-f0-9]{64}$/);
 assert.notEqual(identifier, fingerprint);
 assert.equal(await purchaseDevice(request, 'fixture-key'), identifier);
 assert.notEqual(await purchaseDevice(request, 'other-key'), identifier);
 assert.equal(await purchaseDevice(new Request('https://example.com'), 'fixture-key'), null);
});

test('WeChat H5 uses signed multipart checkout and only the provider H5 link', async () => {
 const request = new Request('https://zhihebot.shop/api/zpay/start', {
  headers: {'CF-Connecting-IP': '192.0.2.1', 'User-Agent': 'iPhone Mobile Safari'},
 });
 const order = {channel:'wechat', orderNo:'ZH20261208ABCDEF', amount:'12.34', name:'测试商品'};
 const key = 'fixture-secret';
 const h5 = 'https://wx.tenpay.com/cgi-bin/mmpayweb-bin/checkmweb?prepay_id=fixture-order';
 for (const quick of [false, true]) {
  const checkout = await buildCheckout({...order,quick}, key, request, md5, async (url, options) => {
   assert.equal(String(url), 'https://zpayz.cn/mapi.php');
   assert.equal(options.method, 'POST');
   const params = Object.fromEntries(options.body);
   assert.equal(params.type, 'wxpay');
   assert.equal(params.cid, '27730');
   assert.equal(params.money, order.amount);
   assert.equal(params.out_trade_no, order.orderNo);
   assert.equal(params.clientip, '192.0.2.1');
   assert.equal(params.device, 'mobile');
   assert.equal(params.param, quick ? 'quick:wechat' : 'wechat');
   assert.equal(params.notify_url, 'https://zhihebot.shop/api/zpay/' + (quick ? 'quick/' : '') + 'notify');
   assert.equal(await verifySignature(params,key,md5), true);
   return Response.json({code:1, payurl:'https://cashier.example/mini', payurl2:h5});
  });
  assert.deepEqual(checkout, {method:'GET',action:h5,orderNo:order.orderNo});
 }
 for (const payurl2 of [undefined, 'weixin://launch', 'javascript:void(0)', 'http://cashier.example/h5',
  'https://wxaurl.cn/fixture', 'https://cashier.example/mini', 'https://wx.tenpay.com/mini',
  'https://wx.tenpay.com/cgi-bin/mmpayweb-bin/checkmweb', 'https://wx.tenpay.com.example/pay/h5']) {
  await assert.rejects(buildCheckout(order, key, request, md5, async () =>
   Response.json({code:1, payurl:'https://cashier.example/mini', payurl2})), /WECHAT_H5_UNAVAILABLE/);
 }
});

test('WeChat checkout resolves verifiable gateway redirects and rejects opaque or mini-program pages', async () => {
 const order = {channel:'wechat', orderNo:'ZH20261208ABCDEF', amount:'0.01', name:'测试'};
 const request = new Request('https://zhihebot.shop', {headers:{'CF-Connecting-IP':'192.0.2.1'}});
 const wrapper = 'https://zpayz.cn/pay/wxpay/fixture';
 const h5 = 'https://wx.tenpay.com/cgi-bin/mmpayweb-bin/checkmweb?prepay_id=fixture';
 async function prepare(response) {
  return buildCheckout(order, 'fixture', request, md5, async (url, options) => {
   if (options.method === 'POST') return Response.json({code:1, payurl2:wrapper});
   assert.equal(options.method, 'HEAD');
   assert.equal(options.redirect, 'manual');
   assert.equal(url.href, wrapper);
   return response;
  });
 }
 assert.equal((await prepare(Response.redirect(h5, 302))).action, h5);
 await assert.rejects(prepare(Response.redirect('https://wxaurl.cn/example', 302)), /WECHAT_H5_UNAVAILABLE/);
 await assert.rejects(prepare(new Response('<html></html>')), /WECHAT_H5_UNAVAILABLE/);
 const direct = await buildCheckout(order, 'fixture', request, md5, async () =>
  Response.json({code:1, payurl2:'https://cashier.example/miniprogram', payurl:h5}));
 assert.equal(direct.action,h5);
});

test('CHPAY hosted checkout, signed notification and reconciliation are bound to the backup merchant', async () => {
 const { paymentRuntime } = await import('./zpay-runtime.js');
 const { matchesChpay, queryChpay, verifyChpayMerchant } = await import('./chpay.js');
 const order = 'ZH20261208ABCDEF';
 const key = 'separate-fixture-key';
 const attempt = { provider_order_no: order, order_id: order, channel: 'alipay_backup', amount: '12.34', state: 'created' };
 const receipt = { pid: '1486', type: 'alipay', out_trade_no: order, trade_no: 'ch123', money: '12.34', param: 'alipay_backup' };
 const db = async path => {
   if (path === 'rpc/worker_chpay_secret') return key;
   if (path === 'rpc/zpay_start_hosted_checkout') return attempt;
   if (path.startsWith('zpay_transactions?')) return [attempt];
   if (path === 'rpc/zpay_record_verified_payment') {
     assert.equal(attempt.state, 'created');
     attempt.provider_trade_no = receipt.trade_no;
     return attempt.state = 'paid';
   }
   if (path === 'rpc/zpay_fulfill_verified_checkout') return attempt.state = 'settled';
   throw Error(path);
 };
 let paid = false;
 const runtime = paymentRuntime({db,userId:async()=>null,digest:md5,
   chpayQuery:async(no,credential)=>{assert.equal(credential,key);assert.equal(no,order);return {...receipt,code:1,status:Number(paid)};}});
 const form = await runtime.start(new Request('https://example.com/api/chpay/start',{method:'POST',
   body:JSON.stringify({channel:'alipay_backup',orderNo:order,expectedAmount:12.34})}), 'primary-fixture-key');
 assert.equal(form.action,'https://www.chpay.cc/submit.php');
 assert.equal(form.fields.pid,'1486'); assert.equal(form.fields.money,'12.34');
 assert.equal(form.fields.cid,undefined); assert.ok(await verifySignature(form.fields,key,md5));
 const fields = {...receipt,trade_status:'TRADE_SUCCESS',sign_type:'MD5'};
 fields.sign=await sign(fields,key,md5);
 const callback=form.fields.notify_url+'?'+new URLSearchParams(fields);
 assert.equal(await runtime.notify(callback,'primary-fixture-key'),false);
 assert.equal(await runtime.chpayNotify(callback),false);
 for(const mismatch of [{pid:'other'},{money:'1.00'},{type:'wxpay'},{out_trade_no:'another'}])
   assert.equal(matchesChpay({...receipt,code:1,status:1,...mismatch},attempt),false);
 paid=true;
 assert.equal(await runtime.chpayNotify(callback),true);
 assert.equal(await runtime.chpayNotify(callback),true);
 assert.equal(attempt.state,'settled');
 await queryChpay(order,key, async (url,opts)=>{
   assert.equal(url.origin,'https://www.chpay.cc');assert.equal(url.searchParams.get('act'),'order');assert.equal(opts.redirect,'manual');
   return Response.json({...receipt,code:1,status:1});
 });
 assert.deepEqual(await verifyChpayMerchant(key,async()=>Response.json({code:1,pid:'1486',active:1,key})),{status:200});
 assert.equal((await verifyChpayMerchant(key,async()=>Response.json({code:-3}))).status,422);
});

test('CHPAY distinguishes input, access, credentials and merchant status without echoing secrets', async () => {
 const {readChpayKey,verifyChpayMerchant} = await import('./chpay.js');
 const key = 'abCD98!+'.repeat(4);
 assert.deepEqual(readChpayKey(key.slice(0,16)+'\r\n\u200b'+key.slice(16)),{key});
 assert.match(readChpayKey(key.slice(0,13)).message,/13 位/);
 const result = body => verifyChpayMerchant(key,async()=>Response.json(body));
 for(const [body,expected] of [
   [{code:-3,msg:'商户密钥错误'},/商户密钥错误.*代码 -3/],
   [{code:-1,msg:'IP白名单'},/接口的访问/],
   [{code:1,pid:1486,active:0},/被停用/],
   [{code:1,pid:1486},/未返回可识别/],
   [{code:1,pid:1487,active:1},/编号与 1486 不一致/],
 ]) assert.match((await result(body)).message,expected);
 assert.ok(!JSON.stringify(await result({code:-1,msg:key,key})).includes(key));
 assert.equal((await verifyChpayMerchant(key,async()=>{throw Error('fixture timeout');})).status,502);
});

test('Alipay 5 binds the signed form and payment evidence to merchant 1593', async () => {
 const {chpayCheckout,matchesChpay} = await import('./chpay.js');
 const attempt={channel:'alipay5',order_id:'ZH20261211ABCDEF',provider_order_no:'ZH20261211ABCDEF',amount:'12.34'};
 const {fields}=await chpayCheckout(attempt,'fixture-1593',md5);
 assert.equal(fields.pid,'1593');
 assert.equal(fields.param,'alipay5');
 assert.ok(await verifySignature(fields,'fixture-1593',md5));
 const evidence={...fields,status:1,code:1,trade_no:'fixture-trade'};
 assert.ok(matchesChpay(evidence,attempt));
 assert.equal(matchesChpay({...evidence,pid:'1486'},attempt),false);
 assert.equal(matchesChpay({...evidence,money:'12.33'},attempt),false);
});
