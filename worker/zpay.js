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
async function requestJson(url,options={},fetcher=fetch) {
 const response=await fetcher(url,{...options,redirect:"error",signal:AbortSignal.timeout(8000),headers:{Accept:"application/json",...(options.headers||{})}});
 if(!response.ok) throw new Error("GATEWAY_HTTP_ERROR");
 const data=await response.json();
 if(!data||typeof data!=="object"||Array.isArray(data)) throw new Error("GATEWAY_INVALID_RESPONSE");
 return data;
}
// ZPAY documents merchant authentication using a GET query. Never log its URL or error body.
export async function checkMerchant(key,fetcher=fetch) {
 if(typeof key!=="string"||!key.trim()) return {ok:false,reason:"KEY_NOT_CONFIGURED"};
 try {
  const url=new URL("/api.php",GATEWAY);
  url.search=new URLSearchParams({act:"balance",pid:PID,key});
  const data=await requestJson(url,{},fetcher);
  return String(data.code)==="1" && /^\d+(\.\d{1,2})?$/.test(String(data.balance)) ? {ok:true} : {ok:false,reason:"GATEWAY_REJECTED"};
 } catch {return {ok:false,reason:"GATEWAY_UNREACHABLE"};}
}
export async function createPayment({channel,orderNo,name,amount,clientip,device="pc"},key,fetcher=fetch) {
 if(!Object.hasOwn(CHANNELS,channel)||typeof orderNo!=="string"||!/^[A-Za-z0-9]{1,32}$/.test(orderNo)||typeof name!=="string"||!name.trim()||Array.from(name).length>100||!clientip) throw new Error("INVALID_PAYMENT_REQUEST");
 const cents=amountToCents(amount);
 const params={pid:PID,...CHANNELS[channel],out_trade_no:orderNo,notify_url:"https://zhihebot.shop/api/zpay/notify",name,money:(cents/100).toFixed(2),clientip,device};
 params.sign=await sign(params,key);params.sign_type="MD5";
 const form=new FormData();for(const [k,v] of Object.entries(params))form.set(k,v);
 const result=await requestJson(new URL("/mapi.php",GATEWAY),{method:"POST",body:form},fetcher);
 if(String(result.code)!=="1"||!result.trade_no) throw new Error("GATEWAY_CREATE_REJECTED");
 return result;
}
export async function queryPayment(orderNo,key,fetcher=fetch) {
 if(typeof orderNo!=="string"||!/^[A-Za-z0-9]{1,32}$/.test(orderNo)||!key)throw new Error("INVALID_QUERY");
 const url=new URL("/api.php",GATEWAY);
 url.search=new URLSearchParams({act:"order",pid:PID,key,out_trade_no:orderNo});
 return requestJson(url,{},fetcher);
}
