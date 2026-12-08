import { CHANNELS, amountToCents, buildCheckout, parseNotification, queryPayment, validatePaidNotification } from "./zpay.js";
import { matchQuery } from "./zpay-runtime.js";

const labels = { alipay1: "支付宝1", alipay2: "支付宝2", wechat: "微信支付" };
const headers = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Content-Type-Options": "nosniff",
};

function page(title, content, status = 200) {
  return new Response(`<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · 智核商城</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f4f7f8;color:#182624;font:16px/1.55 system-ui,sans-serif}
main{width:min(100% - 32px,460px);margin:48px auto;padding:28px;background:white;border:1px solid #dce5e3;border-radius:16px}
h1{line-height:1.2}a{color:#075d51}label{display:block;margin:16px 0}input,select,button{display:block;width:100%;padding:12px;margin-top:5px;border-radius:8px;border:1px solid #9db4af;font:inherit}
button{background:#08695c;color:white;cursor:pointer}small{color:#445d57}code{overflow-wrap:anywhere}
</style><main><a href="/">智核商城</a><h1>${title}</h1>${content}</main></html>`, {
    status,
    headers: {
      ...headers,
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://zpayz.cn; base-uri 'none'; frame-ancestors 'none'",
    },
  });
}

const form = `<form method="post">
<label>付款金额（元）<input name="amount" required inputmode="decimal" type="number" min="0.01" max="9999" step="0.01" placeholder="请输入约定金额"></label>
<label>支付方式<select name="channel">${Object.entries(labels).map(([id, label]) => `<option value="${id}">${label}</option>`).join("")}</select></label>
<button>确认付款金额</button></form>`;
const back = '<p><a href="/pay/quick">返回付款页面</a></p>';

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

async function paidEvidence(url, key) {
  let fields;
  try {
    if (url.length > 4096) return null;
    fields = parseNotification(url);
  } catch {
    return null;
  }
  if (!/^9[0-9]{31}$/.test(fields.out_trade_no ?? "") || !fields.param?.startsWith("quick:")) return null;
  const channel = fields.param.slice(6);
  const attempt = { channel, orderNo: fields.out_trade_no, amount: fields.money, tradeNo: fields.trade_no };
  return await validatePaidNotification(fields, attempt, key) ? { ...attempt, param: fields.param } : null;
}

export async function quickPayment(request, key) {
  const url = new URL(request.url);
  if (!key?.trim()) return page("付款服务暂不可用", "", 503);
  const notify = url.pathname === "/api/zpay/quick/notify";
  if (url.pathname !== "/pay/quick") {
    if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
    const evidence = await paidEvidence(request.url, key);
    if (notify) return new Response(evidence ? "success" : "fail", { status: evidence ? 200 : 400, headers });
    if (!evidence) return page("未能确认付款", "<p>请以支付平台的付款记录为准。</p>" + back, 400);
    try {
      const result = await queryPayment(evidence.orderNo, key);
      if (matchQuery(result, { ...evidence, provider_order_no: evidence.orderNo, provider_trade_no: evidence.tradeNo })) {
        return page("付款成功", `<p>已确认收款 ¥${(amountToCents(evidence.amount) / 100).toFixed(2)}。</p><p>付款单号 <code>${evidence.orderNo}</code></p><p><a href="/">返回商城</a></p>`);
      }
    } catch {
      // The gateway can be temporarily unavailable even when its browser return is signed.
    }
    return page("付款确认中", "<p>请保留支付凭证，稍后刷新此页。如果已付款，请勿重复支付。</p>");
  }
  if (request.method === "GET") return page("在线付款", form);
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "GET, POST" } });
  if (request.headers.get("Origin") !== url.origin) return page("请求来源无效", back, 403);
  if (!request.headers.get("Content-Type")?.startsWith("application/x-www-form-urlencoded") ||
      Number(request.headers.get("Content-Length")) > 512) return page("付款参数无效", back, 400);
  const body = await request.text();
  if (body.length > 512) return page("付款参数无效", back, 400);
  const params = new URLSearchParams(body);
  const channel = params.get("channel");
  let cents;
  try {
    cents = amountToCents(params.get("amount"));
  } catch {
    return page("请输入有效金额", form, 400);
  }
  if (!Object.hasOwn(CHANNELS, channel) || cents > 999900 ||
      params.getAll("amount").length !== 1 || params.getAll("channel").length !== 1) {
    return page("付款参数无效", form, 400);
  }
  const orderNo = "9" + Array.from(crypto.getRandomValues(new Uint32Array(31)), number => number % 10).join("");
  const amount = (cents / 100).toFixed(2);
  let checkout;
  try {
    checkout = await buildCheckout({ channel, orderNo, name: "智核商城在线付款", amount, quick: true }, key, request);
  } catch (error) {
    const message = error.message === "WECHAT_H5_UNAVAILABLE" ? "此微信通道暂未提供 H5 付款链接。" : "暂时无法打开支付页面，请稍后重试。";
    return page("付款页面暂不可用", "<p>" + message + "</p>" + back, 503);
  }
  if (checkout.method === "GET") {
    return new Response(null, {status: 303, headers: {...headers, Location: checkout.action}});
  }
  const fields = Object.entries(checkout.fields).map(([name, value]) =>
    `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`).join("");
  return page("确认付款", `<p>${labels[channel]} · <strong>¥${amount}</strong></p>
<form method="post" action="${checkout.action}">${fields}<button>前往 ZPAY 收银台</button></form>${back}`);
}
