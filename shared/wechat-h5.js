// WeChat Pay's H5 order API returns this cashier endpoint and a transaction-specific prepay_id.
export function isWechatH5Cashier(value) {
  if (typeof value !== "string" || value.length > 8192) return false;
  let url;
  try { url = new URL(value); } catch { return false; }
  return url.origin === "https://wx.tenpay.com" && !url.username && !url.password &&
    url.pathname === "/cgi-bin/mmpayweb-bin/checkmweb" && Boolean(url.searchParams.get("prepay_id")?.trim());
}
