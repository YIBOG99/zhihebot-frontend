import { CHANNELS, PID, amountToCents, buildHostedCheckout, parseNotification, queryPayment, validatePaidNotification, verifySignature } from "./zpay.js";

export function ready(env) {
  return Boolean(env.ZPAY_KEY?.trim() && env.SUPABASE_SERVICE_ROLE_KEY?.trim());
}

export function active(env) {
  return ready(env) && env.ZPAY_ENABLED === "true";
}

export function matchQuery(data, attempt) {
  const channel = CHANNELS[attempt.channel];
  if (!channel || !data || data.param !== (attempt.param ?? attempt.channel) || String(data.code) !== "1" || String(data.status) !== "1" ||
      String(data.pid) !== PID || data.type !== channel.type ||
      data.out_trade_no !== attempt.provider_order_no ||
      typeof data.trade_no !== "string" || !data.trade_no || data.trade_no.length > 128 ||
      (data.cid != null && String(data.cid) !== channel.cid) ||
      (attempt.provider_trade_no && data.trade_no !== attempt.provider_trade_no)) return false;
  try {
    return amountToCents(String(data.money)) === amountToCents(String(attempt.amount));
  } catch {
    return false;
  }
}

export function paymentRuntime({ db, userId, digest, query = queryPayment }) {
  async function fulfill(attempt) {
    return db("rpc/zpay_fulfill_verified_checkout", { _provider_order_no: attempt.provider_order_no });
  }

  async function settle(attempt, tradeNo) {
    const state = await db("rpc/zpay_record_verified_payment", {
      _provider_order_no: attempt.provider_order_no,
      _trade_no: tradeNo,
      _amount: attempt.amount,
    });
    if (state === "paid") await fulfill(attempt);
    return ["settled", "paid", "review"].includes(state);
  }

  async function find(orderNo) {
    if (!/^[0-9]{32}$/.test(orderNo ?? "")) return null;
    const rows = await db("zpay_transactions?select=provider_order_no,provider_trade_no,channel,amount,state&provider_order_no=eq." + orderNo);
    return rows[0] ?? null;
  }

  return {
    async start(request, key, pilot = false) {
      if (Number(request.headers.get("Content-Length")) > 2048) return null;
      const content = await request.text();
      if (content.length > 2048) return null;
      const { channel, orderNo, passwordHash } = JSON.parse(content) ?? {};
      if (!Object.hasOwn(CHANNELS, channel) || typeof orderNo !== "string" ||
          !/^ZH[0-9]{8}[A-Z0-9]{6}$/.test(orderNo)) return null;
      const user = await userId(request);
      if (pilot && !user) return null;
      const result = await db("rpc/zpay_start_hosted_checkout", {
        _order_id: orderNo,
        _channel: channel,
        _user_id: user,
        _lookup_hash: !pilot && typeof passwordHash === "string" && /^[a-f0-9]{64}$/.test(passwordHash) ? passwordHash : null,
      });
      if (!result?.provider_order_no) return result ?? null;
      return buildHostedCheckout({
        channel: result.channel,
        orderNo: result.provider_order_no,
        amount: String(result.amount),
        name: result.name,
      }, key, digest);
    },

    async notify(url, key) {
      let fields;
      try {
        if (url.length > 4096) return false;
        fields = parseNotification(url);
      } catch {
        return false;
      }
      if (fields.pid !== PID || fields.trade_status !== "TRADE_SUCCESS" ||
          !await verifySignature(fields, key, digest)) return false;
      const attempt = await find(fields.out_trade_no);
      if (!attempt || fields.param !== attempt.channel || !await validatePaidNotification(fields, {
        channel: attempt.channel,
        orderNo: attempt.provider_order_no,
        amount: String(attempt.amount),
        tradeNo: attempt.provider_trade_no,
      }, key, digest)) return false;
      if (["settled", "paid", "review"].includes(attempt.state) &&
          attempt.provider_trade_no === fields.trade_no) return true;
      const data = await query(attempt.provider_order_no, key);
      if (!matchQuery(data, attempt) || data.trade_no !== fields.trade_no) return false;
      return settle(attempt, fields.trade_no);
    },

    async status(orderNo) {
      const attempt = await find(orderNo);
      return attempt?.state ?? null;
    },

    async sweep(key) {
      const attempts = await db("rpc/zpay_pick_reconciliation", {});
      await Promise.all(attempts.map(async attempt => {
        try {
          if (attempt.state === "paid") {
            await fulfill(attempt);
          } else {
            const data = await query(attempt.provider_order_no, key);
            if (matchQuery(data, attempt)) await settle(attempt, data.trade_no);
          }
        } catch {
          console.warn("ZPAY reconciliation will retry", attempt.provider_order_no);
        }
      }));
    },
  };
}
