import { answerStoreQuestion } from "./store-assistant.js";
import { readChpayKey, verifyChpayMerchant } from "./chpay.js";
import { walletHex, checkUsdtSources, usdtConfiguration, recordUsdt, reviewUsdtTransfer, sweepUsdt, txHash, usdtNetworks, usdtRate } from "./usdt.js";
import { deviceDigest, purchaseDevice } from "./device-fingerprint.js";
import { brandDocument, readBrand, safariHomeRedirect } from "./brand-document.js";
import { publicAsset, publicAssetType } from "./public-assets.js";
import { storefrontPublic } from "./storefront-public.js";
import { deliveryEmail } from "./delivery-email.js";
import { quickPayment } from "./quick-payment.js";
import {CHANNELS,checkMerchant} from "./zpay.js";
import { active, ready, paymentRuntime } from "./zpay-runtime.js";
const SUPABASE_URL="https://unnhilwpomxssywtsarw.supabase.co";
const PUBLIC_KEY="sb_publishable_1HtH7Bb4v-xrgZRsh_E40g_9ZenGg3q";
const json=(body,status=200,extra={})=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff",...extra}});
async function readJson(url,options) {
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),options.timeout ?? 15000);
 try {
  const response=await fetch(url,{...options,redirect:"manual",signal:controller.signal});
  return {status:response.status,ok:response.ok,data:response.ok?await response.json():null};
 } finally {clearTimeout(timer);}
}
async function isAdmin(request) {
 const authorization=request.headers.get("Authorization");
 if(!authorization||!/^Bearer [^\s]+$/.test(authorization))return "AUTH_REQUIRED";
 const headers={apikey:PUBLIC_KEY,Authorization:authorization};
 try {
  const result=await readJson(SUPABASE_URL+"/rest/v1/user_roles?select=role&role=eq.admin&limit=1",{headers});
  if(result.status===401)return "SESSION_REJECTED";
  if(result.status===403)return "ROLE_DENIED";
  if(!result.ok)return "EDGE_AUTH_HTTP_"+result.status;
  return Array.isArray(result.data)&&result.data[0]?.role==="admin"?"OK":"ROLE_DENIED";
 }catch(e){return e?.name==="AbortError"?"EDGE_AUTH_TIMEOUT":"EDGE_AUTH_SERVICE_UNREACHABLE";}
}
function database(env,timeout) {
 const key=env.SUPABASE_SERVICE_ROLE_KEY?.trim();
 const headers={apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"};
 return async (path,body) => {
  const result=await readJson(SUPABASE_URL+"/rest/v1/"+path,{
   method:body===undefined?"GET":"POST",headers,body:body===undefined?undefined:JSON.stringify(body),timeout,
  });
  if(!result.ok)throw new Error("STORE_DB_"+result.status);
  return result.data;
 };
}

async function userId(request) {
 const authorization=request.headers.get("Authorization");
 if(!authorization)return null;
 const result=await readJson(SUPABASE_URL+"/auth/v1/user",{headers:{apikey:PUBLIC_KEY,Authorization:authorization}});
 return result.ok?result.data.id:null;
}

function deviceCookie(request) {
 return request.headers.get("Cookie")?.match(/(?:^|;\s*)zhihe_purchase_device=([a-f0-9]{64})(?:;|$)/)?.[1];
}

// Short, isolate-local cache coalesces parallel checks without sharing HTTP responses.
const siteDecisions = new Map();
const publicPage = /^\/(?:(?:product|category|content)\/[\w-]{1,100}|orders\/lookup|faq|guides|tutorials|blog|policies)?\/?$/;

async function denySiteRequest(request, env, newDevice) {
 const ip=request.cf ? request.headers.get("CF-Connecting-IP") : null;
 const cookie=deviceCookie(request) ?? newDevice;
 const header=request.headers.get("X-Purchase-Device");
 const buyer=await userId(request);
 if(request.headers.has("Authorization") && !buyer && new URL(request.url).pathname==="/api/zpay/site-access")
  throw new Error("SESSION_UNAVAILABLE");
 const devices=[...new Set([cookie,header].filter(value=>/^[a-f0-9]{64}$/.test(value??"")))];
 if(!devices.length)devices.push(null);
 for(const value of devices){
  const key=JSON.stringify([ip,value,buyer]);
  let entry=siteDecisions.get(key);
  if(!entry || entry.expires<=Date.now()){
   const check=async()=>{
    const params={_ip:ip,_device:await deviceDigest(value,env.SUPABASE_SERVICE_ROLE_KEY?.trim()),_buyer:buyer};
    const path=new URL(request.url).pathname;
    const initialLoad=request.method==="GET" && (publicPage.test(path) || path.startsWith("/assets/"));
    const db=database(env,initialLoad || path==="/api/zpay/site-access" ? 3500 : undefined);
    try {
     return await db("rpc/worker_site_denied",params);
    } catch(error) {
     // Only retry the read-only check needed to start the page, never a payment or a denial.
     if(!initialLoad || /^STORE_DB_4/.test(error.message))throw error;
     await new Promise(resolve=>setTimeout(resolve,150));
     return db("rpc/worker_site_denied",params);
    }
   };
   entry={expires:Date.now()+5000,result:check()};
   if(siteDecisions.size>=2048)siteDecisions.delete(siteDecisions.keys().next().value);
   siteDecisions.set(key,entry);
  }
  try {
   const denied=await entry.result;
   if(typeof denied!=="boolean")throw new Error("INVALID_ACCESS_DECISION");
   if(denied)return true;
  } catch(error) {
   // A failed lookup is not a decision. Allow the next request to retry immediately.
   if(siteDecisions.get(key)===entry)siteDecisions.delete(key);
   throw error;
  }
 }
 return false;
}

async function pushWecomOrders(db,orderId=null) {
 await db("rpc/wecom_dispatch_orders",{_order_id:orderId});
}

function deliveryMailReady(env) {
 return Boolean(env.RESEND_API_KEY?.trim() && env.RESEND_FROM?.trim());
}

async function sendDeliveryEmails(db,env) {
 const rows=await db("rpc/claim_delivery_emails_v3",{});
 await Promise.all(rows.map(async (job)=>{
  let providerId=null;
  let failure="SEND_ERROR";
  try {
   const suffix=job.generation ? "/resend-"+job.generation : "";
   const response=await readJson("https://api.resend.com/emails",{
    method:"POST",
    headers:{Authorization:"Bearer "+env.RESEND_API_KEY.trim(),"Content-Type":"application/json","Idempotency-Key":"order-delivery/"+job.order_id+suffix},
    body:JSON.stringify({
     from:env.RESEND_FROM.trim(),to:[job.recipient],...deliveryEmail(job),
    }),
   });
   if(response.ok && typeof response.data?.id==="string")providerId=response.data.id;
   else failure=response.ok?"INVALID_RESPONSE":"HTTP_"+response.status;
  }catch(error) {
   if(error?.name==="AbortError")failure="TIMEOUT";
  }
  await db("rpc/complete_delivery_email_v3",{_order_id:job.order_id,_lease:job.lease,
    _generation:job.generation,_provider_id:providerId,_error:providerId?null:failure});
 }));
}

async function readBody(request,limit) {
 const reader=request.body?.getReader();
 if(!reader)throw new SyntaxError();
 const decoder=new TextDecoder();
 let size=0;
 let input="";
 for(;;){
  const {value,done}=await reader.read();
  if(done)break;
  size+=value.byteLength;
  if(size>limit){await reader.cancel();throw new RangeError();}
  input+=decoder.decode(value,{stream:true});
 }
 return JSON.parse(input+decoder.decode());
}

function clientIp(request) {
 return request.cf ? request.headers.get("CF-Connecting-IP") : null;
}

async function blockedRequest(request,db,buyer) {
 const ip=clientIp(request);
 return !ip || await db("rpc/worker_store_access_blocked",{_ip:ip,_buyer:buyer});
}

async function customerOperation(request,env,operation) {
 if(request.method!=="POST")return json({message:"请求方式无效"},405,{Allow:"POST"});
 if(request.headers.get("Origin")!==new URL(request.url).origin)return json({message:"请求来源无效"},403);
 try {
  const input=await readBody(request,2048);
  if(!input || typeof input!=="object")return json({message:"请检查请求信息"},400);
  const validOrder=typeof input._order_id==="string" && input._order_id.length>0 && input._order_id.length<=80;
  if((operation==="lookup" || operation==="cancel") && (!validOrder || typeof input._contact!=="string" || input._contact.length>254 ||
   typeof input._password_hash!=="string" || !/^[a-f0-9]{64}$/.test(input._password_hash)))
   return json({message:"请检查查询信息"},400);
  if((operation==="balance" || operation==="wechat-backup" || (operation==="orders" && input._order_id!=null)) && !validOrder)return json({message:"请检查订单号"},400);
  if(operation==="recharge" && (typeof input._amount!=="number" || input._amount<1 || input._amount>9999))
   return json({message:"请检查充值金额"},400);
  const buyer=await userId(request);
  if(!buyer && (!["lookup","cancel","wechat-backup"].includes(operation) || request.headers.has("Authorization")))
   return json({message:"请重新登录"},401);
  const db=database(env);
  if(operation==="cancel"){
   if(await blockedRequest(request,db,buyer))return json({message:"当前访问暂不可用，请联系客服"},403);
   const error=await db("rpc/worker_customer_cancel",{
    _order_id:input._order_id,_buyer:buyer,_contact:input._contact,_hash:input._password_hash,
   });
   return error?json({message:error},422):json({data:null});
  }
  if(operation==="balance" || operation==="recharge" || operation==="wechat-backup"){
   const device=await purchaseDevice(request,env.SUPABASE_SERVICE_ROLE_KEY?.trim());
   if(!device)return json({message:"请刷新页面后重试"},400);
   if(await db("rpc/worker_purchase_blocked",{_ip:clientIp(request),_buyer:buyer,_device:device,_order_id:input._order_id??null}))
    return json({message:"当前设备或账号暂时无法购买，请联系客服"},403);
  }
  if(operation==="wechat-backup"){
   const data=await db("rpc/worker_open_wechat_backup",{
    _order_id:input._order_id,_buyer:buyer,_hash:typeof input._password_hash==="string"?input._password_hash:null,
   });
   return data?json({data}):json({message:"当前订单无法使用微信备用通道，请核对订单状态"},422);
  }
  const result=await db("rpc/worker_customer_operation",{
   _operation:operation,_ip:clientIp(request),_buyer:buyer,_input:input,
  });
  if(result?.blocked)return json({message:"当前访问暂不可用，请联系客服"},403);
  if(result?.error)return json({message:result.error},422);
  return json(result);
 }catch(error){
  if(error instanceof SyntaxError || error instanceof RangeError)return json({message:"请检查请求信息"},400);
  return json({message:"服务暂不可用，请稍后重试"},503);
 }
}

async function createOrder(request,env,ctx) {
 if(request.method!=="POST")return json({message:"请求方式无效"},405,{Allow:"POST"});
 if(request.headers.get("Origin")!==new URL(request.url).origin)return json({message:"请求来源无效"},403);
 if(!env.SUPABASE_SERVICE_ROLE_KEY?.trim())return json({message:"下单服务暂不可用"},503);
 try {
  const body=await readBody(request,8192);
  const textFields=["_id","_product_id","_email","_phone","_lookup_hash","_note","_coupon"];
  if(!body||!Number.isInteger(body._quantity)||!Number.isFinite(body._amount)||
    textFields.some((field)=>body[field]!=null&&typeof body[field]!=="string")){
   return json({message:"请检查下单信息"},400);
  }
  const buyer=await userId(request);
  if(request.headers.has("Authorization")&&!buyer)return json({message:"登录已过期，请重新登录"},401);
  const db=database(env);
  const device=await purchaseDevice(request,env.SUPABASE_SERVICE_ROLE_KEY.trim());
  if(!device)return json({message:"请刷新页面后重新下单"},400);
  const [order]=await db("rpc/worker_create_order_with_device",{
   _device:device,
   ...Object.fromEntries(textFields.map((field)=>[field,body[field]??null])),
   _quantity:body._quantity,_amount:body._amount,_buyer:buyer,
   _ip:request.cf?request.headers.get("CF-Connecting-IP"):null,
   _country:request.cf?.country??null,_region:request.cf?.region??null,_city:request.cf?.city??null,
  });
  if(order?.ok)ctx.waitUntil(pushWecomOrders(db,order.order_id).catch(()=>console.warn("Order notification deferred")));
  return json(order??{message:"下单服务暂不可用"},order?.ok?200:422);
 }catch(error){
  if(error instanceof SyntaxError)return json({message:"请检查下单信息"},400);
  if(error instanceof RangeError)return json({message:"下单信息过长"},413);
  console.warn("Order service could not complete");
  return json({message:"下单服务暂不可用，请稍后重试"},503);
 }
}

async function adminUsdtDelivery(request,env,deliver) {
 if(request.method!=="POST" || request.headers.get("Origin")!==new URL(request.url).origin)
   return json({message:"请求方式或来源无效"},403);
 try{
  const actor=await userId(request);
  if(!actor || await isAdmin(request)!=="OK")return json({message:"请重新登录管理员账户"},403);
  const input=await readBody(request,deliver ? 30000 : 800);
  const order=input?.order;
  const txid=typeof input?.txid==="string" ? input.txid.trim().toLowerCase().replace(/^0x/,"") : "";
  const body=typeof input?.body==="string" ? input.body.trim() : "";
  if(typeof order!=="string" || !/^ZH[0-9]{8}[A-Z0-9]{6}$/.test(order) ||
    ((deliver || input.txid!=null) && !txHash.test(txid)))return json({message:"请检查订单号和交易哈希"},400);
  if(deliver && (input.confirmed!==true || !body || body.length>6000))
    return json({message:"请确认到账并填写发货内容"},400);
  const db=database(env);
  const quote=await db("rpc/worker_admin_usdt_receipt",{_actor:actor,_order:order});
  if(!quote)return json({message:"没有可核对的报价或订单状态已变更，请刷新订单"},409);
  if(!txid)return json(quote);

  // Re-read the chain on confirmation. Never trust a browser-supplied amount.
  const receipt=quote.checked_at ? quote : await reviewUsdtTransfer(readJson,quote,txid);
  if(!receipt || receipt.txid!==txid)
    return json({message:"未找到这笔订单支付时段内唯一且已确认的 USDT 入账，请检查网络、收款地址和交易哈希"},422);
  if(!deliver)return json({...quote,...receipt});
  if(input.received_units!==receipt.received_units || input.amount_units!==quote.amount_units ||
    input.amount_cny!==quote.amount_cny || input.network!==quote.network || input.recipient!==quote.recipient)
    return json({message:"核对信息已变化，请重新查验交易"},409);
  const result=await db("rpc/worker_admin_usdt_text_delivery",{
    _actor:actor,_order:order,_body:body,_txid:txid,_network:quote.network,_recipient:quote.recipient,
    _amount_cny:quote.amount_cny,_quoted_units:quote.amount_units,_received_units:receipt.received_units,
    _mined:receipt.mined_at,
  });
  if(result==="delivered")return json({delivered:true});
  return json({message:result==="claimed" ? "这笔转账已入账，不能重复使用" :
    result==="conflict" ? "这笔转账匹配另一笔订单的应收金额，请核对订单归属" :
    "订单状态或收款记录有变化，请刷新后核对"},409);
 }catch(error){
  if(error instanceof SyntaxError || error instanceof RangeError)return json({message:"请求格式有误"},400);
  return json({message:deliver ? "暂时无法确认发货结果，请先刷新订单核对状态" : "暂时无法查询到账记录，请稍后再试"},503);
 }
}

async function handleUsdt(request,env,ctx) {
 if(request.method!=="POST" || request.headers.get("Origin")!==new URL(request.url).origin)
   return json({message:"请求方式或来源无效"},403);
 if(!usdtConfiguration(env).enabled)
   return json({message:"USDT 支付暂不可用"},503);
 try{
  const {order,passwordHash,network,txid,readOnly}=await readBody(request,1600)??{};
  if(!/^ZH[0-9]{8}[A-Z0-9]{6}$/.test(order??"") || !Object.hasOwn(usdtNetworks,network) ||
    (txid!=null && (typeof txid!=="string" || !txHash.test(txid))))
    return json({message:"请检查订单编号、链和交易哈希"},400);
  const buyer=await userId(request);
  if(!buyer && request.headers.has("Authorization"))return json({message:"请重新登录"},401);
  const db=database(env);
  const device=await purchaseDevice(request,env.SUPABASE_SERVICE_ROLE_KEY.trim());
  if(!device || await db("rpc/worker_purchase_blocked",{_ip:clientIp(request),_buyer:buyer,_device:device,_order_id:order}))
    return json({message:"当前设备无法使用此支付方式"},403);
  const args={_order:order,_network:network,_buyer:buyer,_hash:typeof passwordHash==="string"?passwordHash:null,
    _recipient:null};
  let quote=await db("rpc/usdt_open_quote",{...args,_rate:null});
  if(!quote && !txid && readOnly!==true){
    const rate=await usdtRate(env,readJson);
    const recipient=(await db("rpc/worker_usdt_wallets",{}))[network];
    if(!await walletHex(network,recipient))throw new Error("INVALID_WALLET");
    quote=await db("rpc/usdt_open_quote",{...args,_recipient:recipient,_rate:rate});
  }
  if(!quote)return json({message:"无法为该订单生成或读取 USDT 报价"},409);
  if(txid && !quote.verified_at){
   const confirmed=await recordUsdt(db,readJson,quote,txid);
   if(confirmed){
    ctx.waitUntil(pushWecomOrders(db,order).catch(()=>console.warn("USDT payment notification deferred")));
    quote.verified_at=new Date().toISOString();
   }
  }
  return json(quote);
 }catch(error){
  if(error instanceof SyntaxError || error instanceof RangeError)return json({message:"请求格式有误"},400);
  return json({message:"链上查询或报价暂不可用，请稍后再试"},503);
 }
}

export default {
 async scheduled(_event,env) {
  const db=database(env);
  const jobs=[];
  if(usdtConfiguration(env).enabled)
   jobs.push(sweepUsdt(db,readJson,order=>pushWecomOrders(db,order)));
  if(env.SUPABASE_SERVICE_ROLE_KEY?.trim())jobs.push(paymentRuntime({db,userId}).sweep(env.ZPAY_KEY));
  if(env.SUPABASE_SERVICE_ROLE_KEY?.trim()){
   jobs.push(db("rpc/worker_close_expired_orders",{}));
   jobs.push(pushWecomOrders(db));
  }
  if(deliveryMailReady(env)&&env.SUPABASE_SERVICE_ROLE_KEY?.trim())jobs.push(sendDeliveryEmails(db,env));
  await Promise.allSettled(jobs);
 },
 async fetch(request,env,ctx) {
  const url=new URL(request.url);
  const path=url.pathname;
  // Upgrade before loading any storefront code or attempting a device check.
  if(url.protocol==="http:" && ["zhihebot.shop","www.zhihebot.shop"].includes(url.hostname)){
   url.protocol="https:";
   return Response.redirect(url.href,308);
  }
  const assetType=publicAssetType(path);
  if(assetType && (request.method==="GET" || request.method==="HEAD"))return publicAsset(request,env,assetType);
  const appPath=!/^\/(?:api|assets|visuals|catalog-preview|payment-codes)(?:\/|$)/.test(path) && !/\.[a-z0-9]{1,8}$/i.test(path);
  const documentRequest=appPath && request.method==="GET" && request.headers.get("Accept")?.includes("text/html");
  // First visit: check a fresh random device together with the IP. The client
  // always prefers its existing local device and rechecks any mismatch.
  const guestPage=publicPage.test(path) && documentRequest && !request.headers.has("Authorization") && !request.headers.has("X-Purchase-Device");
  const existing=guestPage ? deviceCookie(request) : undefined;
  const homeRedirect=guestPage && safariHomeRedirect(request,url);
  const seed=guestPage && !existing ? Array.from(crypto.getRandomValues(new Uint8Array(32)),byte=>byte.toString(16).padStart(2,"0")).join("") : undefined;
  // Fetch only public branding in parallel. The document still requires access approval.
  const pageBrand=!homeRedirect && publicPage.test(path) && documentRequest
   ? readBrand(request,ctx,SUPABASE_URL,PUBLIC_KEY,readJson).catch(()=>null) : undefined;
  const accessStarted=Date.now();
  if(!["/api/zpay/notify","/api/chpay/notify","/api/zpay/quick/notify"].includes(path)){
   try{
    if(await denySiteRequest(request,env,seed)){
     return path.startsWith("/api/") ? json({message:"当前访问已被限制"},403)
      : new Response("当前访问已被限制",{status:403,headers:{"Content-Type":"text/plain; charset=utf-8","Cache-Control":"no-store"}});
    }
   }catch{
    if(documentRequest && !path.startsWith("/api/") && !path.startsWith("/pay/")){
     return new Response('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="5"><title>智核商店</title><body style="background:#080c17;color:#cbd5e1;text-align:center;padding-top:40vh">网络连接暂时中断，正在自动重连…</body></html>',
      {status:503,headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Retry-After":"5"}});
    }
    return json({message:"访问校验暂时不可用，请稍后重试"},503);
   }
  }
  if(homeRedirect)return homeRedirect;
  const accessTiming="store_access;dur="+(Date.now()-accessStarted);
  if(path==="/api/zpay/assistant"){
   if(request.method!=="POST")return json({message:"请求方式无效"},405);
   if(request.headers.get("Origin")!==new URL(request.url).origin)return json({message:"请求来源无效"},403);
   try {
    const body=await readBody(request,4096);
    const question=typeof body?.question==="string"?body.question.trim():"";
    if(!question || question.length>600)return json({message:"请输入 1 至 600 字的问题"},400);
    const quota=await env.CHAT_LIMIT.limit({key:request.headers.get("CF-Connecting-IP") || "unknown"});
    if(!quota.success)return json({message:"咨询过于频繁，请稍后再试"},429);
    return json({answer:await answerStoreQuestion(env,question,SUPABASE_URL,PUBLIC_KEY,readJson)},200);
   }catch{return json({message:"AI 客服暂时未能回复，可稍后重试或联系人工客服"},503);}
  }
  if(path==="/api/zpay/site-access")return json({ok:true},200,{"Server-Timing":accessTiming});
  if(path.startsWith("/api/zpay/storefront/"))return storefrontPublic(request,ctx,SUPABASE_URL,PUBLIC_KEY,readJson);
  if(path==="/pay/zpay-return"&&request.method==="GET"&&ready(env)&&new URL(request.url).searchParams.has("sign")){
   const payment=paymentRuntime({db:database(env),userId});
   ctx.waitUntil(payment.notify(request.url,env.ZPAY_KEY).catch(()=>console.warn("ZPAY signed return could not complete")));
  }
  const operation=/^\/api\/zpay\/customer\/(lookup|cancel|recharge|balance|orders|wechat-backup)$/.exec(path)?.[1];
  if(operation)return customerOperation(request,env,operation);
  if(path==="/api/zpay/admin/usdt/receipt" || path==="/api/zpay/admin/usdt/deliver")
    return adminUsdtDelivery(request,env,path.endsWith("/deliver"));
  if(path==="/api/zpay/usdt/config" || path==="/api/zpay/admin/usdt/wallet"){
   const write=path.endsWith("/wallet");
   if(request.method!==(write?"POST":"GET"))return json({message:"请求方式无效"},405);
   try{
    const params={};
    if(write){
     if(request.headers.get("Origin")!==new URL(request.url).origin || await isAdmin(request)!=="OK")
      return json({message:"仅管理员可修改"},403);
     const {network,address,previous}=await request.json();
     const target=await walletHex(network,address);
     if(!target || target===usdtNetworks[network].contract.replace(/^0x/,""))
      return json({message:"地址无效，请核对网络和收款地址"},400);
     Object.assign(params,{_network:network,_address:address,_previous:previous});
    }
    const networks=await database(env)("rpc/worker_usdt_wallets",params);
    if(!networks)return json({message:"地址已变化，请刷新后重新核对"},409);
    return json({...usdtConfiguration(env),networks});
   }catch{return json({message:"暂时无法读写收款地址"},503);}
  }
  if(path==="/api/zpay/usdt/order")return handleUsdt(request,env,ctx);
  if(path==="/api/zpay/order")return createOrder(request,env,ctx);
  if(path==="/pay/quick"){
   if(request.method==="GET")return Response.redirect(new URL("/",request.url),302);
   return json({error:"USE_PRODUCT_CHECKOUT"},410);
  }
  if(["/pay/quick/return","/api/zpay/quick/notify"].includes(path)){
   return quickPayment(request,env.ZPAY_KEY);
  }
  if(path==="/api/zpay/health"){
   if(!["GET","HEAD"].includes(request.method))return new Response(null,{status:405,headers:{Allow:"GET, HEAD"}});
   const response=json({service:"zpay",runtime:true,keyConfigured:typeof env.ZPAY_KEY==="string"&&env.ZPAY_KEY.trim().length>0,acceptingPayments:active(env),quickPayments:Boolean(env.ZPAY_KEY?.trim()),deliveryEmailConfigured:deliveryMailReady(env),revision:"close-pending-fresh-usdt-v1"});
   return request.method==="HEAD"?new Response(null,{headers:response.headers}):response;
  }
  const legacyPaths=["/pay/alipay-manual","/pay/alipay-qr","/pay/wechat"];
  if(active(env)&&legacyPaths.includes(path.replace(/\/$/,""))){
   const lookup=new URL("/orders/lookup",request.url);
   const order=new URL(request.url).searchParams.get("order");
   if(/^ZH[0-9]{8}[A-Z0-9]{6}$/.test(order??""))lookup.searchParams.set("order",order);
   return new Response(null,{status:302,headers:{Location:lookup.href,"Cache-Control":"no-store"}});
  }
  if(path==="/api/chpay/admin/config"){
   if(!["GET","POST"].includes(request.method))return json({error:"METHOD_NOT_ALLOWED"},405);
   if(request.method==="POST" && request.headers.get("Origin")!==new URL(request.url).origin)return json({error:"ORIGIN_REJECTED"},403);
   try {
    const actor=await userId(request);
    if(!actor || await isAdmin(request)!=="OK")return json({error:"ROLE_DENIED"},403);
    const db=database(env);
    if(request.method==="GET")return json({configured:await db("rpc/worker_chpay_configured",{})});
    const input=await readBody(request,512);
    const parsed=readChpayKey(input?.key);
    if(!parsed.key)return json({message:parsed.message},422);
    const check=await verifyChpayMerchant(parsed.key);
    if(check.status!==200)return json({message:check.message},check.status);
    if(!await db("rpc/worker_save_chpay_key",{_actor:actor,_key:parsed.key}))
     return json({message:"密钥已通过验证，当前账户无权保存。请重新登录管理员账户。"},403);
    return json({configured:true});
   } catch {return json({message:"商城暂时无法读取或保存商户配置，请稍后重试。"},503);}
  }
  if(path==="/api/chpay/notify"){
   if(request.method!=="GET")return new Response("fail",{status:405});
   try {
    const ok=await paymentRuntime({db:database(env),userId}).chpayNotify(request.url);
    return new Response(ok?"success":"fail",{status:ok?200:400,headers:{"Cache-Control":"no-store"}});
   } catch {return new Response("fail",{status:503});}
  }
  if(path==="/api/zpay/channels"){
   if(request.method!=="GET")return json({error:"METHOD_NOT_ALLOWED"},405,{Allow:"GET"});
   const pilot=ready(env)&&env.ZPAY_PILOT==="true"&&
    request.headers.has("Authorization")&&await isAdmin(request)==="OK";
   return json({enabled:active(env)||pilot,channels:CHANNELS});
  }
  if(path==="/api/zpay/admin/usdt/check"){
   if(request.method!=="POST")return json({error:"METHOD_NOT_ALLOWED"},405,{Allow:"POST"});
   if(request.headers.get("Origin")!==new URL(request.url).origin || await isAdmin(request)!=="OK")
    return json({error:"ROLE_DENIED"},403);
   return json(await checkUsdtSources(env,readJson));
  }
  if(path==="/api/zpay/admin/reconcile"){
   if(request.method!=="POST")return json({error:"METHOD_NOT_ALLOWED"},405,{Allow:"POST"});
   if(request.headers.get("Origin")!==new URL(request.url).origin || await isAdmin(request)!=="OK")
    return json({error:"ROLE_DENIED"},403);
   if(!env.SUPABASE_SERVICE_ROLE_KEY?.trim())return json({error:"PAYMENT_NOT_ENABLED"},503);
   try{
    const {order,tradeNo}=await readBody(request,1200)??{};
    if(typeof order!=="string" || (tradeNo!=null && (typeof tradeNo!=="string" || !/^[A-Za-z0-9_-]{1,128}$/.test(tradeNo))))
     return json({error:"INVALID_REQUEST"},400);
    const outcome=await paymentRuntime({db:database(env),userId}).adminCheck(order,env.ZPAY_KEY,tradeNo);
    return outcome?json(outcome):json({error:"NOT_FOUND"},404);
   }catch(error){
    if(error instanceof SyntaxError || error instanceof RangeError)return json({error:"INVALID_REQUEST"},400);
    return json({error:"PAYMENT_TEMPORARILY_UNAVAILABLE"},503);
   }
  }
  if(path==="/api/zpay/admin/check"){
   if(request.method!=="POST")return json({error:"METHOD_NOT_ALLOWED"},405,{Allow:"POST"});
   if(request.headers.get("Origin")!=="https://zhihebot.shop")return json({error:"ORIGIN_REJECTED"},403);
   const authResult=await isAdmin(request);
   if(authResult!=="OK")return json({error:authResult},/SERVICE|TIMEOUT|HTTP_|INVALID/.test(authResult)?502:403);
   return json(await checkMerchant(env.ZPAY_KEY));
  }
  if (path.startsWith("/api/zpay/") || path==="/api/chpay/start") {
   const backupStart=path==="/api/chpay/start";
   const notify=path==="/api/zpay/notify";
   const start=path==="/api/zpay/start" || backupStart;
   const status=path==="/api/zpay/status";
   if (!notify&&!start&&!status) return json({error:"NOT_FOUND"},404);
   const method=start?"POST":"GET";
   if(request.method!==method)return json({error:"METHOD_NOT_ALLOWED"},405,{Allow:method});
   if(start&&request.headers.get("Origin")!==new URL(request.url).origin)return json({error:"ORIGIN_REJECTED"},403);
   const pilot=start&&!active(env)&&ready(env)&&env.ZPAY_PILOT==="true"&&await isAdmin(request)==="OK";
   if(!env.SUPABASE_SERVICE_ROLE_KEY?.trim() || (notify&&!ready(env)) || (start&&!backupStart&&!active(env)&&!pilot))return json({error:"PAYMENT_NOT_ENABLED"},503);
   try {
    const payment=paymentRuntime({db:database(env),userId});
    if(notify){
     const ok=await payment.notify(request.url,env.ZPAY_KEY);
     return new Response(ok?"success":"fail",{status:ok?200:400,headers:{"Cache-Control":"no-store","Content-Type":"text/plain"}});
    }
    const buyer=await userId(request);
    if(!buyer && request.headers.has("Authorization"))return json({error:"AUTH_REQUIRED"},401);
    if(status){
     if(await blockedRequest(request,database(env),buyer))return json({error:"ACCESS_BLOCKED"},403);
     const state=await payment.status(new URL(request.url).searchParams.get("out_trade_no"),env.ZPAY_KEY);
     return state?json(state):json({error:"NOT_FOUND"},404);
    }
    const device=await purchaseDevice(request,env.SUPABASE_SERVICE_ROLE_KEY.trim());
    if(!device)return json({error:"DEVICE_REQUIRED"},400);
    const body=await readBody(request,2048);
    if(backupStart !== (["alipay_backup","alipay5"].includes(body?.channel)))return json({error:"INVALID_CHANNEL"},400);
    const orderId=typeof body?.orderNo==="string" && body.orderNo.length<=80 ? body.orderNo : null;
    if(await database(env)("rpc/worker_purchase_blocked",{_ip:clientIp(request),_buyer:buyer,_device:device,_order_id:orderId}))
     return json({error:"ACCESS_BLOCKED"},403);
    const checkout=await payment.start(new Request(request,{body:JSON.stringify(body)}),env.ZPAY_KEY,pilot);
    return checkout?.action?json(checkout):json({error:checkout?.error??"ORDER_UNAVAILABLE"},409);
   }catch(error){
    if(error instanceof SyntaxError || error instanceof RangeError)return json({error:"INVALID_REQUEST"},400);
    if (["WECHAT_H5_UNAVAILABLE","WECHAT_CREATE_REJECTED"].includes(error.message)) return json({error:error.message},502);
    console.warn("ZPAY request could not complete",path);
    return json({error:"PAYMENT_TEMPORARILY_UNAVAILABLE"},503);
   }
  }
  if(documentRequest){
   return brandDocument(request,env,ctx,SUPABASE_URL,PUBLIC_KEY,readJson,pageBrand,guestPage ? {existing,seed} : undefined,accessTiming);
  }
  if(appPath && (request.method==="GET" || request.method==="HEAD")){
   return env.ASSETS.fetch(new Request(new URL("/",request.url),request));
  }
  return env.ASSETS.fetch(request);
 }
};
