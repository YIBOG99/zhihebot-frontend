// CHPAY V1 uses the same form-signing algorithm as ZPAY, with separate credentials.
import { amountToCents, requestJson, sign } from "./zpay.js";

export const CHPAY_PID = "1486";
const origin = "https://www.chpay.cc";

export async function chpayCheckout(attempt, key, digest) {
  const fields = {
    pid: CHPAY_PID, type: "alipay", param: "alipay_backup",
    out_trade_no: attempt.provider_order_no,
    name: "智核商店订单 " + attempt.order_id,
    money: (amountToCents(String(attempt.amount)) / 100).toFixed(2),
    notify_url: "https://zhihebot.shop/api/chpay/notify",
    return_url: "https://zhihebot.shop/pay/zpay-return",
  };
  fields.sign = await sign(fields, key, digest);
  fields.sign_type = "MD5";
  return { method: "POST", action: origin + "/submit.php", fields };
}

export function queryChpay(orderNo, key, fetcher = fetch) {
  const url = new URL("/api.php", origin);
  url.search = new URLSearchParams({ act: "order", pid: CHPAY_PID, key, out_trade_no: orderNo });
  return requestJson(url, {}, fetcher);
}

export function matchesChpay(data, attempt) {
  if (attempt.channel !== "alipay_backup" || String(data?.code) !== "1" ||
      String(data.status) !== "1" || String(data.pid) !== CHPAY_PID || data.type !== "alipay" ||
      data.out_trade_no !== attempt.provider_order_no || (data.param && data.param !== attempt.channel) ||
      typeof data.trade_no !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(data.trade_no) ||
      (attempt.provider_trade_no && attempt.provider_trade_no !== data.trade_no)) return false;
  try { return amountToCents(String(data.money)) === amountToCents(String(attempt.amount)); }
  catch { return false; }
}

export async function verifyChpayMerchant(key, fetcher = fetch) {
  const url = new URL("/api.php", origin);
  url.search = new URLSearchParams({ act: "query", pid: CHPAY_PID, key });
  const merchant = await requestJson(url, {}, fetcher);
  return String(merchant.code) === "1" && String(merchant.pid) === CHPAY_PID && String(merchant.active) === "1";
}
