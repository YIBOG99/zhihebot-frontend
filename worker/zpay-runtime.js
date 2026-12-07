import { CHANNELS, PID, amountToCents, buildHostedCheckout, parseNotification, queryPayment, validatePaidNotification, verifySignature } from "./zpay.js";

export function ready(env) {
  return Boolean(env.ZPAY_KEY?.trim() && env.SUPABASE_SERVICE_ROLE_KEY?.trim());
}

export function active(env) {
  return ready(env) && env.ZPAY_ENABLED === "true";
}

export function matchQuery(data, attempt) {
  const channel = CHANNELS[attempt.channel];
  if (!channel || !data || (data.param != null && data.param !== "" && data.param !== (attempt.param ?? attempt.channel)) || String(data.code) !== "1" || String(data.status) !== "1" ||
      (data.pid != null && data.pid !== "" && String(data.pid) !== PID) || data.type !== channel.type ||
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
    if (!/^(?:[0-9]{32}|ZH[0-9]{8}[A-Z0-9]{6})$/.test(orderNo ?? "")) return null;
    const rows = await db("zpay_transactions?select=provider_order_no,provider_trade_no,channel,amount,state,order_id,last_checked_at&provider_order_no=eq." + orderNo);
    return rows[0] ?? null;
  }

  async function reconcile(attempt, key) {
    if (attempt.state === "paid") {
      await fulfill(attempt);
    } else {
      const data = await query(attempt.provider_order_no, key);
      if (matchQuery(data, attempt)) {
        return await settle(attempt, data.trade_no) ? "confirmed" : "record_rejected";
      }
      if (String(data.code) !== "1") return "gateway_rejected";
      if (String(data.status) !== "1") return "gateway_unconfirmed";
      if (data.type !== CHANNELS[attempt.channel]?.type) return "gateway_type_mismatch";
      if (data.param && data.param !== attempt.channel) return "gateway_param_mismatch";
      if (data.out_trade_no !== attempt.provider_order_no) return "gateway_order_mismatch";
      return "gateway_evidence_mismatch";
    }
  }

  return {
    async start(request, key, pilot = false) {
      if (Number(request.headers.get("Content-Length")) > 2048) return null;
      const content = await request.text();
      if (content.length > 2048) return null;
      const { channel, orderNo, passwordHash, expectedAmount } = JSON.parse(content) ?? {};
      if (!Object.hasOwn(CHANNELS, channel) || typeof orderNo !== "string" ||
          !/^ZH[0-9]{8}[A-Z0-9]{6}$/.test(orderNo)) return null;
      if (expectedAmount !== undefined && (typeof expectedAmount !== "number" || !Number.isFinite(expectedAmount) || expectedAmount <= 0)) return null;
      const user = await userId(request);
      if (pilot && !user) return null;
      const result = await db("rpc/zpay_start_hosted_checkout", {
        _order_id: orderNo,
        _channel: channel,
        _user_id: user,
        ...(expectedAmount === undefined ? {} : { _expected_amount: expectedAmount }),
        _lookup_hash: !pilot && typeof passwordHash === "string" && /^[a-f0-9]{64}$/.test(passwordHash) ? passwordHash : null,
      });
      if (!result?.provider_order_no) return result ?? null;
      return buildHostedCheckout({
        channel: result.channel,
        orderNo: result.provider_order_no,
        amount: String(result.amount),
        name: Array.from(result.name).slice(0, 81).join("") + " " + orderNo,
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
      if (!attempt || (fields.param && fields.param !== attempt.channel) || !await validatePaidNotification(fields, {
        channel: attempt.channel,
        orderNo: attempt.provider_order_no,
        amount: String(attempt.amount),
        tradeNo: attempt.provider_trade_no,
      }, key, digest)) return false;
      if (["settled", "paid", "review"].includes(attempt.state) &&
          attempt.provider_trade_no === fields.trade_no) return true;
      const evidence = await query(attempt.provider_order_no, key);
      if (!matchQuery(evidence, attempt) || evidence.trade_no !== fields.trade_no) return false;
      return settle(attempt, evidence.trade_no);
    },

    async status(orderNo, key) {
      let attempt = await find(orderNo);
      if (!attempt) return null;
      let check;
      if (key && attempt.state === "created" &&
          (!attempt.last_checked_at || Date.now() - Date.parse(attempt.last_checked_at) >= 30000)) {
        const claimed = await db("rpc/zpay_claim_return_check", { _provider_order_no: orderNo });
        if (claimed) {
          try {
            check = await reconcile(attempt, key);
            attempt = await find(orderNo) ?? attempt;
          } catch (error) {
            const message = error?.message ?? "";
            check = /^(GATEWAY_(HTTP_[1-5][0-9]{2}|NETWORK_ERROR|TIMEOUT|REDIRECT|INVALID_RESPONSE)|STORE_DB_[1-5][0-9]{2})$/.test(message)
              ? message.toLowerCase() : "temporarily_unavailable";
          }
        }
      }
      return { state: attempt.state, order: attempt.order_id, check };
    },

    async sweep(key) {
      const attempts = await db("rpc/zpay_pick_reconciliation", {});
      await Promise.all(attempts.map(async attempt => {
        try {
          await reconcile(attempt, key);
        } catch {
          console.warn("ZPAY reconciliation will retry", attempt.provider_order_no);
        }
      }));
    },
  };
}
