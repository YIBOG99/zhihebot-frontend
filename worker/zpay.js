import { isWechatH5Cashier } from "../shared/wechat-h5.js";

// ZPAY protocol adapter. Only call from trusted server code.
export const PID = "2026102318431248";
const GATEWAY = "https://zpayz.cn";
export const CHANNELS = Object.freeze({
 alipay1:Object.freeze({type:"alipay",cid:"25824"}),
 alipay2:Object.freeze({type:"alipay",cid:"27251"}),
 wechat:Object.freeze({type:"wxpay",cid:"27730"})
});
export function signingText(params) {
 return Object.keys(params).filter(k=>k!=="sign"&&k!=="sign_type"&&params[k]!=null&&String(params[k])!=="").sort().map(k=>k+"="+String(params[k])).join("&");
}
export async function sign(params,key,digest=(data)=>crypto.subtle.digest("MD5",data)) {
 if(typeof key!=="string"||!key.trim()) throw new Error("KEY_NOT_CONFIGURED");
 const bytes=await digest(new TextEncoder().encode(signingText(params)+key));
 return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
}
export async function verifySignature(params,key,digest) {
 if(params.sign_type!=="MD5"||typeof params.sign!=="string"||!/^[a-f0-9]{32}$/.test(params.sign)) return false;
 const expected=await sign(params,key,digest);
 let difference=0;
 for(let i=0;i<32;i++) difference|=expected.charCodeAt(i)^params.sign.charCodeAt(i);
 return difference===0;
}
export function parseNotification(url) {
 const fields=Object.create(null);
 for(const [k,v] of new URL(url).searchParams){
  if(Object.hasOwn(fields,k)) throw new Error("DUPLICATE_NOTIFICATION_PARAMETER");
  fields[k]=v;
 }
 return fields;
}
export function amountToCents(value) {
 if(typeof value!=="string"||!/^\d{1,10}(\.\d{1,2})?$/.test(value)) throw new Error("INVALID_AMOUNT");
 const [whole,fraction=""]=value.split(".");
 const n=Number(whole)*100+Number(fraction.padEnd(2,"0"));
 if(!Number.isSafeInteger(n)||n<=0) throw new Error("INVALID_AMOUNT");
 return n;
}
export async function requestJson(url,options={},fetcher=fetch) {
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),15000);
 try {
  let response;
  try {
   response=await fetcher(url,{...options,redirect:"manual",signal:controller.signal,headers:{Accept:"application/json",...(options.headers||{})}});
  } catch {throw new Error(controller.signal.aborted?"GATEWAY_TIMEOUT":"GATEWAY_NETWORK_ERROR");}
  if(response.status>=300&&response.status<400)throw new Error("GATEWAY_REDIRECT");
  if(!response.ok)throw new Error("GATEWAY_HTTP_"+response.status);
  let data;
  try {
   const raw=(await response.text()).trim();
   if(!raw)throw new Error("GATEWAY_EMPTY_RESPONSE");
   if(raw.startsWith("<"))throw new Error("GATEWAY_HTML_RESPONSE");
   data=JSON.parse(raw);
   if(typeof data==="string")data=JSON.parse(data);
  }catch(error){
   if(["GATEWAY_EMPTY_RESPONSE","GATEWAY_HTML_RESPONSE"].includes(error?.message))throw error;
   throw new Error(controller.signal.aborted?"GATEWAY_TIMEOUT":"GATEWAY_INVALID_RESPONSE");
  }
  if(!data||typeof data!=="object"||Array.isArray(data))throw new Error("GATEWAY_INVALID_RESPONSE");
  return data;
 } finally {clearTimeout(timer);}
}
// ZPAY documents merchant authentication using a GET query. Never log its URL or error body.
export async function checkMerchant(key,fetcher=fetch) {
 if(typeof key!=="string"||!key.trim()) return {ok:false,reason:"KEY_NOT_CONFIGURED"};
 try {
  const url=new URL("/api.php",GATEWAY);
  url.search=new URLSearchParams({act:"balance",pid:PID,key});
  const data=await requestJson(url,{},fetcher);
  return String(data.code)==="1" && /^\d+(\.\d{1,2})?$/.test(String(data.balance)) ? {ok:true} : {ok:false,reason:"GATEWAY_REJECTED"};
 } catch(e) {const reason=String(e?.message||"");return {ok:false,reason:/^GATEWAY_(TIMEOUT|NETWORK_ERROR|REDIRECT|INVALID_RESPONSE|HTML_RESPONSE|EMPTY_RESPONSE|HTTP_[1-5][0-9]{2})$/.test(reason)?reason:"GATEWAY_UNREACHABLE"};}
}
export async function queryPayment(orderNo,key,fetcher=fetch) {
 if(typeof orderNo!=="string"||!/^[A-Za-z0-9]{1,32}$/.test(orderNo)||!key)throw new Error("INVALID_QUERY");
 const url=new URL("/api.php",GATEWAY);
 url.search=new URLSearchParams({act:"order",pid:PID,key,out_trade_no:orderNo});
 return requestJson(url,{},fetcher);
}

export async function queryPaymentByTrade(tradeNo,key,fetcher=fetch) {
 if(typeof tradeNo!=="string"||!/^[A-Za-z0-9_-]{1,128}$/.test(tradeNo)||!key)throw new Error("INVALID_QUERY");
 const url=new URL("/api.php",GATEWAY);
 url.search=new URLSearchParams({act:"order",pid:PID,key,trade_no:tradeNo});
 return requestJson(url,{},fetcher);
}

// Validate callback evidence against a server-owned payment attempt. No database mutation here.
export async function validatePaidNotification(fields,attempt,key,digest) {
 if(!fields||!attempt||!Object.hasOwn(CHANNELS,attempt.channel))return false;
 const channel=CHANNELS[attempt.channel];
 if(fields.pid!==PID||fields.trade_status!=="TRADE_SUCCESS"||fields.type!==channel.type)return false;
 if(fields.out_trade_no!==attempt.orderNo||typeof fields.trade_no!=="string"||!fields.trade_no||fields.trade_no.length>128)return false;
 if(attempt.tradeNo&&fields.trade_no!==attempt.tradeNo)return false;
 if(fields.cid!==undefined&&fields.cid!==channel.cid)return false;
 try {if(amountToCents(fields.money)!==amountToCents(attempt.amount))return false;
 return await verifySignature(fields,key,digest);
 }catch{return false;}
}

// Do not navigate the buyer to an opaque cashier page. An HTTPS page can launch a mini program via JS.
async function wechatH5Destination(result, fetcher) {
 for (const link of [result.payurl2, result.payurl]) {
  if (isWechatH5Cashier(link)) return link;
 }
 let link = result.payurl2;
 const signal = AbortSignal.timeout(3500);
 for (let hop = 0; hop < 2; hop++) {
  if (typeof link !== "string" || !URL.canParse(link)) break;
  const url = new URL(link);
  if (![GATEWAY, "https://z-pay.cn"].includes(url.origin) || url.username || url.password ||
      !url.pathname.startsWith("/pay/wxpay/")) break;
  try {
   const response = await fetcher(url, {method: "HEAD", redirect: "manual", signal});
   const location = response.headers.get("Location");
   if (![301, 302, 303, 307, 308].includes(response.status) || !location) break;
   link = new URL(location, url).href;
   if (isWechatH5Cashier(link)) return link;
  } catch { break; }
 }
 throw new Error("WECHAT_H5_UNAVAILABLE");
}

// Alipay uses the hosted form. WeChat requires the H5-specific API result.
export async function buildCheckout({channel,orderNo,name,amount,quick=false},key,request,digest,fetcher=fetch) {
 if(!Object.hasOwn(CHANNELS,channel)||typeof orderNo!=="string"||!/^(?:[0-9]{1,32}|ZH[0-9]{8}[A-Z0-9]{6})$/.test(orderNo)||typeof name!=="string"||!name.trim()||Array.from(name).length>100)throw new Error("INVALID_PAYMENT_REQUEST");
 const cents=amountToCents(amount);
 const params={pid:PID,...CHANNELS[channel],out_trade_no:orderNo,name,param:channel,money:(cents/100).toFixed(2),notify_url:"https://zhihebot.shop/api/zpay/notify",return_url:"https://zhihebot.shop/pay/zpay-return"};
 if(quick){
  params.param="quick:"+channel;
  params.notify_url="https://zhihebot.shop/api/zpay/quick/notify";
  params.return_url="https://zhihebot.shop/pay/quick/return";
 }
 if (channel === "wechat") {
  const clientIp = request.headers.get("CF-Connecting-IP");
  if (!clientIp) throw new Error("WECHAT_CLIENT_IP_MISSING");
  params.clientip = clientIp;
  const ua = request.headers.get("User-Agent") ?? "";
  params.device = /MicroMessenger/i.test(ua) ? "wechat" : /Android|iPhone|iPad|Mobile/i.test(ua) ? "mobile" : "pc";
  delete params.return_url; // mapi.php documents asynchronous notification only.
  params.sign = await sign(params, key, digest);
  params.sign_type = "MD5";
  const form = new FormData();
  for (const [name, value] of Object.entries(params)) form.set(name, value);
  const result = await requestJson(new URL("/mapi.php", GATEWAY), {method: "POST", body: form}, fetcher);
  if (String(result.code) !== "1") throw new Error("WECHAT_CREATE_REJECTED");
  const action = await wechatH5Destination(result, fetcher);
  return {method: "GET", action, orderNo};
 }
 params.sign=await sign(params,key,digest);params.sign_type="MD5";
 return {action:GATEWAY+"/submit.php",method:"POST",fields:params};
}
