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
function runtime(env) {
 const key=env.SUPABASE_SERVICE_ROLE_KEY?.trim();
 const headers={apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"};
 return paymentRuntime({
  async db(path,body) {
   const result=await readJson(SUPABASE_URL+"/rest/v1/"+path,{
    method:body===undefined?"GET":"POST",headers,body:body===undefined?undefined:JSON.stringify(body),
   });
   if(!result.ok)throw new Error("ZPAY_DB_"+result.status);
   return result.data;
  },
  async userId(request) {
   const authorization=request.headers.get("Authorization");
   if(!authorization)return null;
   const result=await readJson(SUPABASE_URL+"/auth/v1/user",{headers:{apikey:PUBLIC_KEY,Authorization:authorization}});
   return result.ok?result.data.id:null;
  },
 });
}

export default {
 async scheduled(_event,env) {
  if(ready(env))await runtime(env).sweep(env.ZPAY_KEY);
 },
 async fetch(request,env) {
  const path=new URL(request.url).pathname;
  if(path==="/pay/quick"){
   if(request.method==="GET")return Response.redirect(new URL("/",request.url),302);
   return json({error:"USE_PRODUCT_CHECKOUT"},410);
  }
  if(["/pay/quick/return","/api/zpay/quick/notify"].includes(path)){
   return quickPayment(request,env.ZPAY_KEY);
  }
  if(path==="/api/zpay/health"){
   if(!["GET","HEAD"].includes(request.method))return new Response(null,{status:405,headers:{Allow:"GET, HEAD"}});
   const response=json({service:"zpay",runtime:true,keyConfigured:typeof env.ZPAY_KEY==="string"&&env.ZPAY_KEY.trim().length>0,acceptingPayments:active(env),quickPayments:Boolean(env.ZPAY_KEY?.trim()),revision:"fresh-checkout-v1"});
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
    const payment=runtime(env);
    if(notify){
     const ok=await payment.notify(request.url,env.ZPAY_KEY);
     return new Response(ok?"success":"fail",{status:ok?200:400,headers:{"Cache-Control":"no-store","Content-Type":"text/plain"}});
    }
    if(status){
     const state=await payment.status(new URL(request.url).searchParams.get("out_trade_no"));
     return state?json({state}):json({error:"NOT_FOUND"},404);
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
