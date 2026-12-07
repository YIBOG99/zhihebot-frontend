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
 const headers={apikey:PUBLIC_KEY,Authorization:authorization,"OneDay-App-Id":"zhihe-preview"};
 let user;
 try {user=await readJson(SUPABASE_URL+"/auth/v1/user",{headers});}
 catch(e){return e?.name==="AbortError"?"AUTH_TIMEOUT":"AUTH_SERVICE_UNREACHABLE";}
 if(!user.ok)return user.status===401||user.status===403?"SESSION_REJECTED":"AUTH_HTTP_"+user.status;
 const id=user.data?.id;
 if(typeof id!=="string"||!id)return "SESSION_REJECTED";
 let role;
 try {role=await readJson(SUPABASE_URL+"/rest/v1/rpc/has_role",{method:"POST",headers:{...headers,"Content-Type":"application/json"},body:JSON.stringify({_user_id:id,_role:"admin"})});}
 catch(e){return e?.name==="AbortError"?"ROLE_TIMEOUT":"ROLE_SERVICE_UNREACHABLE";}
 if(!role.ok)return "ROLE_HTTP_"+role.status;
 return role.data===true?"OK":"ROLE_DENIED";
}
export default {
 async fetch(request,env) {
  const path=new URL(request.url).pathname;
  if(path==="/api/zpay/health"){
   if(!["GET","HEAD"].includes(request.method))return new Response(null,{status:405,headers:{Allow:"GET, HEAD"}});
   const response=json({service:"zpay",runtime:true,keyConfigured:typeof env.ZPAY_KEY==="string"&&env.ZPAY_KEY.trim().length>0,acceptingPayments:false,revision:"gateway-diagnostics-v3"});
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
   if(authResult!=="OK")return json({error:authResult},/SERVICE|TIMEOUT|HTTP_/.test(authResult)?502:403);
   return json(await checkMerchant(env.ZPAY_KEY));
  }
  // Actual payment routes remain closed until durable settlement is implemented.
  if(path==="/api/zpay"||path.startsWith("/api/zpay/"))return json({error:"PAYMENT_NOT_ENABLED"},503);
  return env.ASSETS.fetch(request);
 }
};
