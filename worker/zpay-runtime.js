import { CHPAY_PID, isChpay, chpayCheckout, matchesChpay, queryChpay } from "./chpay.js";
import { CHANNELS, PID, amountToCents, buildCheckout, parseNotification, queryPayment, queryPaymentByTrade, validatePaidNotification, verifySignature } from "./zpay.js";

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

function issue(error) {
  const message=error?.message??"";
  return /^(GATEWAY_(HTTP_[1-5][0-9]{2}|NETWORK_ERROR|TIMEOUT|REDIRECT|INVALID_RESPONSE|HTML_RESPONSE|EMPTY_RESPONSE)|STORE_DB_[1-5][0-9]{2})$/.test(message)
    ? message.toLowerCase() : "temporarily_unavailable";
}

export function paymentRuntime({ db, userId, digest, query = queryPayment, queryTrade = queryPaymentByTrade, chpayQuery = queryChpay }) {
  const keys = new Map();
  const chpayKey = channel => {
    if (!keys.has(channel)) keys.set(channel, db(channel === "alipay5" ? "rpc/worker_chpay5_secret" : "rpc/worker_chpay_secret", {}));
    return keys.get(channel);
  };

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
    const rows = await db("zpay_transactions?select=provider_order_no,provider_trade_no,channel,amount,state,order_id,last_checked_at,last_check_result&provider_order_no=eq." + orderNo);
    return rows[0] ?? null;
  }

  async function reconcile(attempt, key, tradeNo) {
    if (attempt.state === "paid") {
      return await fulfill(attempt);
    } else if (isChpay(attempt.channel)) {
      const key = await chpayKey(attempt.channel);
      if (!key) return "temporarily_unavailable";
      const evidence = await chpayQuery(attempt.provider_order_no, key, undefined, attempt.channel);
      if (matchesChpay(evidence, attempt) && (!tradeNo || tradeNo === evidence.trade_no))
        return await settle(attempt, evidence.trade_no) ? "confirmed" : "record_rejected";
      return "gateway_unconfirmed";
    } else {
      const data = tradeNo ? await queryTrade(tradeNo,key) : await query(attempt.provider_order_no, key);
      if (matchQuery(data, attempt) && (!tradeNo || data.trade_no===tradeNo)) {
        return await settle(attempt, data.trade_no) ? "confirmed" : "record_rejected";
      }
      if (String(data.code) !== "1") return "gateway_rejected";
      if (String(data.status) === "0" && matchQuery({ ...data, status: "1", trade_no: data.trade_no || "unpaid" }, attempt))
        return "gateway_unpaid_verified";
      if (String(data.status) !== "1") return "gateway_unconfirmed";
      if (data.type !== CHANNELS[attempt.channel]?.type) return "gateway_type_mismatch";
      if (data.param && data.param !== attempt.channel) return "gateway_param_mismatch";
      if (data.out_trade_no !== attempt.provider_order_no) return "gateway_order_mismatch";
      return "gateway_evidence_mismatch";
    }
  }

  async function checkAttempt(attempt,key,tradeNo) {
    let result;
    try { result=await reconcile(attempt,key,tradeNo); }
    catch(error) { result=issue(error); }
    await db("rpc/zpay_save_check_result",{_provider_order_no:attempt.provider_order_no,_result:result});
    return result;
  }

  return {
    async start(request, key, pilot = false) {
      if (Number(request.headers.get("Content-Length")) > 2048) return null;
      const content = await request.text();
      if (content.length > 2048) return null;
      const { channel, orderNo, passwordHash, expectedAmount } = JSON.parse(content) ?? {};
      if ((!Object.hasOwn(CHANNELS, channel) && !isChpay(channel)) || typeof orderNo !== "string" ||
          !/^ZH[0-9]{8}[A-Z0-9]{6}$/.test(orderNo)) return null;
      if (expectedAmount !== undefined && (typeof expectedAmount !== "number" || !Number.isFinite(expectedAmount) || expectedAmount <= 0)) return null;
      const user = await userId(request);
      if (pilot && !user) return null;
      const backupKey = isChpay(channel) ? await chpayKey(channel) : null;
      if (isChpay(channel) && !backupKey) return { error: "CHANNEL_HIDDEN" };
      const result = await db("rpc/zpay_start_hosted_checkout", {
        _order_id: orderNo,
        _channel: channel,
        _user_id: user,
        ...(expectedAmount === undefined ? {} : { _expected_amount: expectedAmount }),
        _lookup_hash: !pilot && typeof passwordHash === "string" && /^[a-f0-9]{64}$/.test(passwordHash) ? passwordHash : null,
      });
      if (!result?.provider_order_no) return result ?? null;
      if (result.channel !== channel) return null;
      if (isChpay(channel)) return chpayCheckout({...result, order_id: orderNo}, backupKey, digest);
      return buildCheckout({
        channel: result.channel,
        orderNo: result.provider_order_no,
        amount: String(result.amount),
        name: Array.from(result.name).slice(0, 81).join("") + " " + orderNo,
      }, key, request, digest);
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
      let evidence;
      try { evidence=await query(attempt.provider_order_no,key); } catch { /* Retry by signed provider trade ID. */ }
      if (!evidence || String(evidence.code)!=="1") {
        try { evidence=await queryTrade(fields.trade_no,key); } catch { return false; }
      }
      if (!matchQuery(evidence, attempt) || evidence.trade_no !== fields.trade_no) return false;
      return settle(attempt, evidence.trade_no);
    },

    async chpayNotify(url) {
      if (url.length > 4096) return false;
      const fields = parseNotification(url);
      if (![CHPAY_PID,"1593"].includes(fields.pid) || fields.trade_status !== "TRADE_SUCCESS" || fields.type !== "alipay") return false;
      const key = await chpayKey(fields.pid === "1593" ? "alipay5" : "alipay_backup");
      if (!key || !await verifySignature(fields, key, digest)) return false;
      const attempt = await find(fields.out_trade_no);
      if (!attempt || !matchesChpay({ ...fields, status: 1, code: 1 }, attempt)) return false;
      if (["paid","settled","review"].includes(attempt.state) && attempt.provider_trade_no === fields.trade_no) return true;
      const evidence = await chpayQuery(attempt.provider_order_no, key, undefined, attempt.channel);
      return matchesChpay(evidence, attempt) && evidence.trade_no === fields.trade_no && settle(attempt, evidence.trade_no);
    },

    async status(orderNo, key) {
      let attempt = await find(orderNo);
      if (!attempt) return null;
      let check;
      if ((key || isChpay(attempt.channel)) && attempt.state === "created" &&
          (!attempt.last_checked_at || Date.now() - Date.parse(attempt.last_checked_at) >= 30000)) {
        const claimed = await db("rpc/zpay_claim_return_check", { _provider_order_no: orderNo });
        if (claimed) {
          check=await checkAttempt(attempt,key);
          attempt=await find(orderNo)??attempt;
        }
      }
      return { state: attempt.state, order: attempt.order_id, check:check??attempt.last_check_result };
    },

    async adminCheck(orderNo,key,tradeNo) {
      let attempt=await find(orderNo);
      if(!attempt)return null;
      let check=attempt.last_check_result;
      if(attempt.state==="created" || attempt.state==="paid"){
        // The same database claim used by automatic polling prevents parallel rechecks.
        if(attempt.state==="paid" || await db("rpc/zpay_claim_return_check",{_provider_order_no:orderNo})){
          check=await checkAttempt(attempt,key,tradeNo);
          attempt=await find(orderNo)??attempt;
        }
      }
      return {state:attempt.state,check};
    },

    async sweep(key) {
      const attempts = await db("rpc/zpay_pick_reconciliation", {});
      await Promise.all(attempts.map(async attempt => {
        try {
          await checkAttempt(attempt, key);
        } catch {
          console.warn("ZPAY reconciliation will retry", attempt.provider_order_no);
        }
      }));
    },
  };
}
