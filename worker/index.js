// ZPAY runtime bootstrap. Payment creation and order mutation stay disabled.
const CHANNELS = Object.freeze({
  alipay1: Object.freeze({type:"alipay",cid:"25824"}),
  alipay2: Object.freeze({type:"alipay",cid:"27251"}),
  wechat: Object.freeze({type:"wxpay",cid:"27730"})
});
const PID = "2026102318431248";
const GATEWAY = "https://zpayz.cn";
const json = (body,status=200,extra={}) => new Response(JSON.stringify(body),{
 status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff",...extra}
});
export default {
 async fetch(request, env) {
  const path = new URL(request.url).pathname;
  if (path === "/api/zpay/health") {
   if (!["GET","HEAD"].includes(request.method)) return new Response(null,{status:405,headers:{Allow:"GET, HEAD"}});
   const response = json({service:"zpay",runtime:true,keyConfigured:typeof env.ZPAY_KEY==="string" && env.ZPAY_KEY.trim().length>0,acceptingPayments:false});
   return request.method==="HEAD" ? new Response(null,{headers:response.headers}) : response;
  }
  if (path === "/api/zpay/channels") {
   if (request.method!=="GET") return json({error:"METHOD_NOT_ALLOWED"},405,{Allow:"GET"});
   return json({enabled:false,channels:CHANNELS});
  }
  // No public credential-bearing upstream requests. Administrative authentication,
  // durable payment-attempt records and atomic settlement must be added before enabling.
  if (path === "/api/zpay" || path.startsWith("/api/zpay/")) return json({error:"PAYMENT_NOT_ENABLED"},503);
  return env.ASSETS.fetch(request);
 }
};
