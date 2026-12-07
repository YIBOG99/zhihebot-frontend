import {CHANNELS,checkMerchant} from "./zpay.js";
const SUPABASE_URL="https://aqoryvygjavngcgkmuom.supabase.co";
const PUBLIC_KEY="sb_publishable_xVXQUWepB1MQi-ycpIxsEg_G8eeh8cg";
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
 const headers={apikey:PUBLIC_KEY,Authorization:authorization,"Content-Type":"application/json"};
 try {
  const result=await readJson(SUPABASE_URL+"/functions/v1/zpay-admin-auth",{method:"POST",headers,body:"{}"});
  if(result.status===401)return "SESSION_REJECTED";
  if(result.status===403)return "ROLE_DENIED";
  if(!result.ok)return "EDGE_AUTH_HTTP_"+result.status;
  return result.data?.ok===true?"OK":"EDGE_AUTH_INVALID";
 }catch(e){return e?.name==="AbortError"?"EDGE_AUTH_TIMEOUT":"EDGE_AUTH_SERVICE_UNREACHABLE";}
}
export default {
 async fetch(request,env) {
  const path=new URL(request.url).pathname;
  if(path==="/api/zpay/health"){
   if(!["GET","HEAD"].includes(request.method))return new Response(null,{status:405,headers:{Allow:"GET, HEAD"}});
   const response=json({service:"zpay",runtime:true,keyConfigured:typeof env.ZPAY_KEY==="string"&&env.ZPAY_KEY.trim().length>0,acceptingPayments:false,revision:"gateway-diagnostics-v4"});
   return request.method==="HEAD"?new Response(null,{headers:response.headers}):response;
  }
  if(path==="/api/zpay/channels"){
   if(request.method!=="GET")return json({error:"METHOD_NOT_ALLOWED"},405,{Allow:"GET"});
   return json({enabled:false,channels:CHANNELS});
  }
  if(path==="/api/zpay/admin/check"){
   if(request.method!=="POST")return json({error:"METHOD_NOT_ALLOWED"},405,{Allow:"POST"});
   if(request.headers.get("Origin")!=="https://zhihebot.shop")return json({error:"ORIGIN_REJECTED"},403);
   const authResult=await isAdmin(request);
   if(authResult!=="OK")return json({error:authResult},/SERVICE|TIMEOUT|HTTP_|INVALID/.test(authResult)?502:403);
   return json(await checkMerchant(env.ZPAY_KEY));
  }
  // Actual payment routes remain closed until durable settlement is implemented.
  if(path==="/api/zpay"||path.startsWith("/api/zpay/"))return json({error:"PAYMENT_NOT_ENABLED"},503);
  return env.ASSETS.fetch(request);
 }
};
