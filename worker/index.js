import {CHANNELS,checkMerchant} from "./zpay.js";
const SUPABASE_URL="https://aqoryvygjavngcgkmuom.supabase.co";
const PUBLIC_KEY="sb_publishable_xVXQUWepB1MQi-ycpIxsEg_G8eeh8cg";
const json=(body,status=200,extra={})=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff",...extra}});
async function isAdmin(request) {
 const authorization=request.headers.get("Authorization");
 if(!authorization||!/^Bearer [^\s]+$/.test(authorization))return false;
 const headers={apikey:PUBLIC_KEY,Authorization:authorization};
 try{
  const user=await fetch(SUPABASE_URL+"/auth/v1/user",{headers,redirect:"error",signal:AbortSignal.timeout(5000)});
  if(!user.ok)return false;
  const {id}=await user.json();
  if(typeof id!=="string"||!id)return false;
  const role=await fetch(SUPABASE_URL+"/rest/v1/rpc/has_role",{method:"POST",headers:{...headers,"Content-Type":"application/json"},body:JSON.stringify({_user_id:id,_role:"admin"}),redirect:"error",signal:AbortSignal.timeout(5000)});
  return role.ok&&(await role.json())===true;
 }catch{return false;}
}
export default {
 async fetch(request,env) {
  const path=new URL(request.url).pathname;
  if(path==="/api/zpay/health"){
   if(!["GET","HEAD"].includes(request.method))return new Response(null,{status:405,headers:{Allow:"GET, HEAD"}});
   const response=json({service:"zpay",runtime:true,keyConfigured:typeof env.ZPAY_KEY==="string"&&env.ZPAY_KEY.trim().length>0,acceptingPayments:false,revision:"gateway-diagnostics-v1"});
   return request.method==="HEAD"?new Response(null,{headers:response.headers}):response;
  }
  if(path==="/api/zpay/channels"){
   if(request.method!=="GET")return json({error:"METHOD_NOT_ALLOWED"},405,{Allow:"GET"});
   return json({enabled:false,channels:CHANNELS});
  }
  if(path==="/api/zpay/admin/check"){
   if(request.method!=="POST")return json({error:"METHOD_NOT_ALLOWED"},405,{Allow:"POST"});
   if(request.headers.get("Origin")!=="https://zhihebot.shop")return json({error:"FORBIDDEN"},403);
   if(!await isAdmin(request))return json({error:"FORBIDDEN"},403);
   return json(await checkMerchant(env.ZPAY_KEY));
  }
  // Actual payment routes remain closed until durable settlement is implemented.
  if(path==="/api/zpay"||path.startsWith("/api/zpay/"))return json({error:"PAYMENT_NOT_ENABLED"},503);
  return env.ASSETS.fetch(request);
 }
};
