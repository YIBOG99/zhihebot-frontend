import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { signingText,sign,verifySignature,parseNotification,amountToCents,checkMerchant,CHANNELS,PID,validatePaidNotification,buildHostedCheckout } from './zpay.js';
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
 assert.deepEqual(await checkMerchant('fixture-key',async()=>new Response('<html>blocked</html>')),{ok:false,reason:'GATEWAY_INVALID_RESPONSE'});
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
 for(const channel of Object.keys(CHANNELS)){
 const r=await buildHostedCheckout({channel,orderNo:'202612070001',name:'AI会员订阅',amount:'12.34'},'fixture-secret',md5);
 assert.equal(r.action,'https://zpayz.cn/submit.php');assert.equal(r.method,'POST');assert.equal(r.fields.cid,CHANNELS[channel].cid);assert.equal(r.fields.money,'12.34');assert.equal(await verifySignature(r.fields,'fixture-secret',md5),true);assert.equal(JSON.stringify(r).includes('fixture-secret'),false);
 }
 await assert.rejects(buildHostedCheckout({channel:'other',orderNo:'123',name:'商品',amount:'1.00'},'fixture-secret',md5));
});
