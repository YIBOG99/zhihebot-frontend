import { quickPayment } from "./quick-payment.js";
import {CHANNELS,checkMerchant} from "./zpay.js";
import { active, ready, paymentRuntime } from "./zpay-runtime.js";
const SUPABASE_URL="https://unnhilwpomxssywtsarw.supabase.co";
const PUBLIC_KEY="sb_publishable_1HtH7Bb4v-xrgZRsh_E40g_9ZenGg3q";
const json=(body,status=200,extra={})=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff",...extra}});
async function readJson(url,options) {
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),15000);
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
function database(env) {
 const key=env.SUPABASE_SERVICE_ROLE_KEY?.trim();
 const headers={apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"};
 return async (path,body) => {
  const result=await readJson(SUPABASE_URL+"/rest/v1/"+path,{
   method:body===undefined?"GET":"POST",headers,body:body===undefined?undefined:JSON.stringify(body),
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

async function pushWecomOrders(db,orderId=null) {
 const rows=await db("rpc/wecom_claim_new_orders",{_order_id:orderId});
 await Promise.all(rows.map(async (order)=>{
  let delivered=false;
  try {
   const url=new URL(order.webhook);
   if(url.origin!=="https://qyapi.weixin.qq.com"||url.pathname!=="/cgi-bin/webhook/send"||
      !/^[0-9a-f-]{36}$/i.test(url.searchParams.get("key")??"")||url.username||url.password)throw new Error();
   const date=new Intl.DateTimeFormat("zh-CN",{timeZone:"Asia/Shanghai",dateStyle:"short",timeStyle:"medium"}).format(new Date(order.created_at));
   const response=await fetch(url,{
    method:"POST",redirect:"error",signal:AbortSignal.timeout(8000),headers:{"Content-Type":"application/json"},
    body:JSON.stringify({msgtype:"text",text:{content:[
     "智核商城 · 新订单",order.order_id,date,`${String(order.title??"").slice(0,200)} × ${order.quantity}`,
     `订单金额 ¥${Number(order.amount).toFixed(2)}`,
    ].join("\n")}}),
   });
   delivered=response.ok&&(await response.json()).errcode===0;
  }catch {
   console.warn("WeCom order notification will be retried");
  }
  await db("rpc/wecom_complete_order",{_order_id:order.order_id,_lease:order.lease,_delivered:delivered});
 }));
}

function deliveryMailReady(env) {
 return Boolean(env.RESEND_API_KEY?.trim() && env.RESEND_FROM?.trim());
}

async function sendDeliveryEmails(db,env) {
 const rows=await db("rpc/claim_delivery_emails",{});
 await Promise.all(rows.map(async (job)=>{
  let sent=false;
  try {
   const link=typeof job.redeem_url==="string" && /^https?:\/\//i.test(job.redeem_url) ? job.redeem_url : "";
   const response=await fetch("https://api.resend.com/emails",{
    method:"POST",redirect:"error",signal:AbortSignal.timeout(8000),
    headers:{Authorization:"Bearer "+env.RESEND_API_KEY.trim(),"Content-Type":"application/json","Idempotency-Key":"order-delivery/"+job.order_id},
    body:JSON.stringify({
     from:env.RESEND_FROM.trim(),to:[job.recipient],subject:"智核商城订单已交付 "+job.order_id,
     text:[job.title,job.body,link&&"兑换地址 "+link].filter(Boolean).join("\n\n"),
    }),
   });
   sent=response.ok && typeof (await response.json()).id==="string";
   if(!sent)console.warn("Resend delivery deferred",response.status);
  }catch {
   console.warn("Resend delivery deferred");
  }
  await db("rpc/complete_delivery_email",{_order_id:job.order_id,_lease:job.lease,_sent:sent});
 }));
}

async function createOrder(request,env,ctx) {
 if(request.method!=="POST")return json({message:"请求方式无效"},405,{Allow:"POST"});
 if(request.headers.get("Origin")!==new URL(request.url).origin)return json({message:"请求来源无效"},403);
 if(!env.SUPABASE_SERVICE_ROLE_KEY?.trim())return json({message:"下单服务暂不可用"},503);
 try {
  const reader=request.body?.getReader();
  let size=0;
  const decoder=new TextDecoder();
  let input="";
  if(!reader)return json({message:"请检查下单信息"},400);
  for(;;){
   const {value,done}=await reader.read();
   if(done)break;
   size+=value.byteLength;
   if(size>8192){await reader.cancel();return json({message:"下单信息过长"},413);}
   input+=decoder.decode(value,{stream:true});
  }
  const body=JSON.parse(input+decoder.decode());
  const textFields=["_id","_product_id","_email","_phone","_lookup_hash","_note","_coupon"];
  if(!body||!Number.isInteger(body._quantity)||!Number.isFinite(body._amount)||
    textFields.some((field)=>body[field]!=null&&typeof body[field]!=="string")){
   return json({message:"请检查下单信息"},400);
  }
  const buyer=await userId(request);
  if(request.headers.has("Authorization")&&!buyer)return json({message:"登录已过期，请重新登录"},401);
  const db=database(env);
  const [order]=await db("rpc/create_order_from_worker",{
   ...Object.fromEntries(textFields.map((field)=>[field,body[field]??null])),
   _quantity:body._quantity,_amount:body._amount,_buyer:buyer,
   _ip:request.cf?request.headers.get("CF-Connecting-IP"):null,
   _country:request.cf?.country??null,_region:request.cf?.region??null,_city:request.cf?.city??null,
  });
  if(order?.ok)ctx.waitUntil(pushWecomOrders(db,order.order_id).catch(()=>console.warn("Order notification deferred")));
  return json(order??{message:"下单服务暂不可用"},order?.ok?200:422);
 }catch(error){
  if(error instanceof SyntaxError)return json({message:"请检查下单信息"},400);
  console.warn("Order service could not complete");
  return json({message:"下单服务暂不可用，请稍后重试"},503);
 }
}

export default {
 async scheduled(_event,env) {
  const db=database(env);
  const jobs=[];
  if(ready(env))jobs.push(paymentRuntime({db,userId}).sweep(env.ZPAY_KEY));
  if(env.SUPABASE_SERVICE_ROLE_KEY?.trim())jobs.push(pushWecomOrders(db));
  if(deliveryMailReady(env)&&env.SUPABASE_SERVICE_ROLE_KEY?.trim())jobs.push(sendDeliveryEmails(db,env));
  await Promise.allSettled(jobs);
 },
 async fetch(request,env,ctx) {
  const path=new URL(request.url).pathname;
  if(path==="/pay/zpay-return"&&request.method==="GET"&&ready(env)&&new URL(request.url).searchParams.has("sign")){
   const payment=paymentRuntime({db:database(env),userId});
   ctx.waitUntil(payment.notify(request.url,env.ZPAY_KEY).catch(()=>console.warn("ZPAY signed return could not complete")));
  }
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
   const response=json({service:"zpay",runtime:true,keyConfigured:typeof env.ZPAY_KEY==="string"&&env.ZPAY_KEY.trim().length>0,acceptingPayments:active(env),quickPayments:Boolean(env.ZPAY_KEY?.trim()),deliveryEmailConfigured:deliveryMailReady(env),revision:"checkout-channel-rules-v1"});
   return request.method==="HEAD"?new Response(null,{headers:response.headers}):response;
  }
  const legacyPaths=["/pay/alipay-manual","/pay/alipay-qr","/pay/wechat"];
  if(active(env)&&legacyPaths.includes(path.replace(/\/$/,""))){
   const lookup=new URL("/orders/lookup",request.url);
   const order=new URL(request.url).searchParams.get("order");
   if(/^ZH[0-9]{8}[A-Z0-9]{6}$/.test(order??""))lookup.searchParams.set("order",order);
   return new Response(null,{status:302,headers:{Location:lookup.href,"Cache-Control":"no-store"}});
  }
  if(path==="/api/zpay/channels"){
   if(request.method!=="GET")return json({error:"METHOD_NOT_ALLOWED"},405,{Allow:"GET"});
   const pilot=ready(env)&&env.ZPAY_PILOT==="true"&&
    request.headers.has("Authorization")&&await isAdmin(request)==="OK";
   return json({enabled:active(env)||pilot,channels:CHANNELS});
  }
  if(path==="/api/zpay/admin/check"){
   if(request.method!=="POST")return json({error:"METHOD_NOT_ALLOWED"},405,{Allow:"POST"});
   if(request.headers.get("Origin")!=="https://zhihebot.shop")return json({error:"ORIGIN_REJECTED"},403);
   const authResult=await isAdmin(request);
   if(authResult!=="OK")return json({error:authResult},/SERVICE|TIMEOUT|HTTP_|INVALID/.test(authResult)?502:403);
   return json(await checkMerchant(env.ZPAY_KEY));
  }
  if (path.startsWith("/api/zpay/")) {
   const notify=path==="/api/zpay/notify";
   const start=path==="/api/zpay/start";
   const status=path==="/api/zpay/status";
   if (!notify&&!start&&!status) return json({error:"NOT_FOUND"},404);
   const method=start?"POST":"GET";
   if(request.method!==method)return json({error:"METHOD_NOT_ALLOWED"},405,{Allow:method});
   if(start&&request.headers.get("Origin")!==new URL(request.url).origin)return json({error:"ORIGIN_REJECTED"},403);
   const pilot=start&&!active(env)&&ready(env)&&env.ZPAY_PILOT==="true"&&await isAdmin(request)==="OK";
   if(!ready(env)||(start&&!active(env)&&!pilot))return json({error:"PAYMENT_NOT_ENABLED"},503);
   try {
    const payment=paymentRuntime({db:database(env),userId});
    if(notify){
     const ok=await payment.notify(request.url,env.ZPAY_KEY);
     return new Response(ok?"success":"fail",{status:ok?200:400,headers:{"Cache-Control":"no-store","Content-Type":"text/plain"}});
    }
    if(status){
     const state=await payment.status(new URL(request.url).searchParams.get("out_trade_no"),env.ZPAY_KEY);
     return state?json(state):json({error:"NOT_FOUND"},404);
    }
    const checkout=await payment.start(request,env.ZPAY_KEY,pilot);
    return checkout?.action?json(checkout):json({error:checkout?.error??"ORDER_UNAVAILABLE"},409);
   }catch(error){
    if(error instanceof SyntaxError)return json({error:"INVALID_REQUEST"},400);
    console.warn("ZPAY request could not complete",path);
    return json({error:"PAYMENT_TEMPORARILY_UNAVAILABLE"},503);
   }
  }
  return env.ASSETS.fetch(request);
 }
};
