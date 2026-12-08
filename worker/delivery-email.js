const SITE_URL = "https://zhihebot.shop";
const channels = {
  alipay_backup: "支付宝（备用）", zpay_alipay1: "支付宝1", zpay_alipay2: "支付宝2", zpay_wechat: "微信支付",
  alipay: "支付宝1", alipay_qr: "支付宝2", alipay_manual: "支付宝3",
  wechat: "微信支付", usdt: "USDT（链上）", balance: "钱包余额",
};
const escapes = {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"};
const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => escapes[character]);

export function deliveryEmail(job) {
  const lookup = SITE_URL + "/orders/lookup?order=" + encodeURIComponent(job.order_id);
  const payment = channels[job.payment_method] || "以订单详情为准";
  const amount = "¥" + Number(job.amount).toFixed(2);
  const deliveryTime = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(new Date(job.delivered_at));
  const rows = [
    ["订单号", job.order_id], ["商品名称", job.title || "商品"], ["数量", "× " + job.quantity],
    ["支付渠道", payment], ["实付金额", amount], ["发货时间", deliveryTime],
  ];
  let redeem;
  try {
    const url = new URL(job.redeem_url);
    if (url.protocol === "https:" || url.protocol === "http:") redeem = url.href;
  } catch { /* Text deliveries may have no redemption link. */ }
  const table = rows.map(([label, value]) => `<tr>
    <td style="padding:11px 8px 11px 0;border-bottom:1px solid #392b4a;color:#bcb0ca;white-space:nowrap">${escape(label)}</td>
    <td align="right" style="padding:11px 0;border-bottom:1px solid #392b4a;font-weight:bold;color:${label === "实付金额" ? "#efa8ff" : "#fbf5ff"};overflow-wrap:anywhere">${escape(value)}</td>
  </tr>`).join("");
  const section = (title) => `<p style="color:#c397ff;font-size:12px;letter-spacing:2px;margin:24px 0 8px">${title}</p>`;
  const deliveryBody = escape(job.body).replace(/\r\n?|\n/g, "<br>");
  return {
    subject: "【智核商店】订单 " + job.order_id + " 已发货",
    text: ["您的订单已发货", ...rows.map(([label, value]) => label + " " + value),
      job.body, redeem && "兑换地址 " + redeem, "查单与客服联系 " + lookup].filter(Boolean).join("\n\n"),
    html: `<!doctype html><html lang="zh-CN"><body style="margin:0;background:#0d0a15;color:#fbf5ff;font:15px/1.65 Arial,sans-serif">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#0d0a15"><tr><td align="center" style="padding:16px 8px">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;border:1px solid #493568;border-radius:20px;background:#181422;overflow:hidden">
    <tr><td style="padding:20px;background:#7547d6;background-image:linear-gradient(110deg,#5a62ef,#a34de7,#d83b90);color:#fff">
    <img src="${SITE_URL}/brand-logo.svg" alt="" width="40" height="40" style="vertical-align:middle;border-radius:10px;margin-right:10px">
    <strong style="font-size:25px;vertical-align:middle">智核商店</strong>
    <div style="margin-top:10px;letter-spacing:1px;font-size:12px">交付完成 · DELIVERED</div>
    </td></tr><tr><td style="padding:20px">
    <h1 style="font-size:24px;margin:0 0 8px;color:#fff">您的订单已发货</h1>
    <p style="margin:0;color:#d5c9e4">请妥善保管交付内容，也可通过站内查单随时查看。</p>
    ${section("ORDER · 订单信息")}
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="box-sizing:border-box;padding:4px 12px;background:#20192c;border:1px solid #392b4a;border-radius:12px;table-layout:auto">${table}</table>
    ${section("DELIVERY · 交付内容")}
    <p style="color:#d5c9e4">在手机上可长按选中交付内容并复制。</p>
    <div style="padding:14px;background:#151020;border:1px dashed #7751a1;border-radius:12px;color:#efdeff;overflow-wrap:anywhere;word-break:break-word">${deliveryBody}</div>
    ${redeem ? `<p><a style="color:#d1acff" href="${escape(redeem)}">打开兑换地址</a></p>` : ""}
    <p style="text-align:center;margin:22px 0"><a href="${lookup}" style="display:inline-block;background:#974de2;color:#fff;padding:10px 18px;border-radius:10px;text-decoration:none;font-weight:bold">查询订单 · 回看交付</a></p>
    ${section("SUPPORT · 联系客服")}
    <p style="color:#d5c9e4;margin:0">遇到问题请携带订单号前往 <a href="${SITE_URL}/#store-support" style="color:#cfb0ff">智核商店客服入口</a>。请妥善保管查询密码与交付内容。</p>
    </td></tr><tr><td style="padding:14px 20px;border-top:1px solid #392b4a;color:#bcb0ca;font-size:12px">本邮件由智核商店自动发送，请勿直接回复。</td></tr>
    </table></td></tr></table></body></html>`,
  };
}
