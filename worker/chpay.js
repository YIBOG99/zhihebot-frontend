// CHPAY V1 uses the same form-signing algorithm as ZPAY, with separate credentials.
import { amountToCents, requestJson, sign } from "./zpay.js";

export const CHPAY_PID = "1486";
export const isChpay = channel => channel === 'alipay_backup' || channel === 'alipay5';
export const chpayPid = channel => channel === 'alipay5' ? '1593' : CHPAY_PID;
const origin = "https://www.chpay.cc";

export async function chpayCheckout(attempt, key, digest) {
  const fields = {
    pid: chpayPid(attempt.channel), type: "alipay", param: attempt.channel ?? "alipay_backup",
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

export function queryChpay(orderNo, key, fetcher = fetch, channel = "alipay_backup") {
  const url = new URL("/api.php", origin);
  url.search = new URLSearchParams({ act: "order", pid: chpayPid(channel), key, out_trade_no: orderNo });
  return requestJson(url, {}, fetcher);
}

export function matchesChpay(data, attempt) {
  if (!isChpay(attempt.channel) || String(data?.code) !== "1" ||
      String(data.status) !== "1" || String(data.pid) !== chpayPid(attempt.channel) || data.type !== "alipay" ||
      data.out_trade_no !== attempt.provider_order_no || (data.param && data.param !== attempt.channel) ||
      typeof data.trade_no !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(data.trade_no) ||
      (attempt.provider_trade_no && attempt.provider_trade_no !== data.trade_no)) return false;
  try { return amountToCents(String(data.money)) === amountToCents(String(attempt.amount)); }
  catch { return false; }
}

// The V1 document specifies a 32-character string. Copying from the mobile
// dashboard can also copy line breaks or invisible separators between characters.
export function readChpayKey(input) {
  const key = typeof input === "string" ? input.replace(/[\s\u200B-\u200D\u2060]+/gu, "") : "";
  if (key.length !== 32) {
    return { message: `当前输入为 ${key.length} 位，需要 32 位。请在易支付后台点击 V1「MD5 密钥」旁的复制按钮，再粘贴到这里。` };
  }
  if (!/^[!-~]{32}$/.test(key)) return { message: "密钥含有非英文字符，请从易支付后台重新复制完整的 V1 MD5 密钥。" };
  return { key };
}

export async function verifyChpayMerchant(key, fetcher = fetch) {
  const url = new URL("/api.php", origin);
  url.search = new URLSearchParams({ act: "query", pid: CHPAY_PID, key });
  let merchant;
  try {
    merchant = await requestJson(url, {}, fetcher);
  } catch {
    return { status: 502, message: "暂时无法从易支付取得商户验证结果，请稍后再试。" };
  }
  if (String(merchant.code) !== "1") {
    const code = /^-?\d{1,5}$/.test(String(merchant.code)) ? `（代码 ${merchant.code}）` : "";
    // Merchant responses may contain the secret itself. Expose only known categories.
    const reason = String(merchant.msg ?? "");
    if (/密钥.{0,6}(错误|不正确|不匹配|无效)/.test(reason))
      return { status: 422, message: `易支付返回「商户密钥错误」${code}。请确认复制的是商户 1486 当前的 V1 MD5 密钥。` };
    if (/白名单|IP.{0,6}(限制|禁止|不允许)/i.test(reason))
      return { status: 422, message: `易支付限制了商户查询接口的访问${code}。请联系服务商核对接口访问权限。` };
    return { status: 422, message: `易支付拒绝了商户查询${code}。请向服务商核对商户 1486 的 V1 查询权限。` };
  }
  if (String(merchant.pid) !== CHPAY_PID)
    return { status: 502, message: "易支付返回的商户编号与 1486 不一致，请联系服务商核对。" };
  if (String(merchant.active) === "0")
    return { status: 422, message: "密钥已通过易支付验证，但商户 1486 当前被停用，请联系服务商恢复。" };
  if (String(merchant.active) !== "1")
    return { status: 502, message: "易支付已确认商户编号，但未返回可识别的商户状态，请联系服务商核对。" };
  return { status: 200 };
}
