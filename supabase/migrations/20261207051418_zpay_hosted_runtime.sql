-- Extends the existing production zpay_transactions ledger and verification RPCs.
alter table public.zpay_transactions add column if not exists last_checked_at timestamptz;

create or replace function public.zpay_start_hosted_checkout(
  _order_id text, _channel text, _user_id uuid, _lookup_hash text
) returns jsonb
language plpgsql set search_path = ''
as $$
declare
  o public.orders%rowtype;
  t public.zpay_transactions%rowtype;
  method text;
  rate numeric := 4.6;
  billing jsonb;
  base numeric;
  fee numeric := 0;
  provider_no text;
  payment_name text;
begin
  method := case _channel when 'alipay1' then 'zpay_alipay1'
    when 'alipay2' then 'zpay_alipay2' when 'wechat' then 'zpay_wechat' end;
  if method is null then return jsonb_build_object('error', 'ORDER_UNAVAILABLE'); end if;

  select * into o from public.orders where id = _order_id for update;
  if not found or (o.user_id is not null and o.user_id is distinct from _user_id)
    or (o.user_id is null and (_lookup_hash is null or o.lookup_password_hash is distinct from _lookup_hash))
    or o.status is distinct from 'pending_payment' or o.expires_at is null or o.expires_at <= now()
    or o.card_secret is not null or o.paid_at is not null then
    return jsonb_build_object('error', 'ORDER_UNAVAILABLE');
  end if;

  if o.is_recharge then
    payment_name := '智核商城余额充值';
  else
    select left(regexp_replace(title, '[&=[:cntrl:]]', ' ', 'g'), 100)
      into payment_name from public.products where id = o.product_id;
    if nullif(btrim(payment_name),'') is null then return jsonb_build_object('error', 'ORDER_UNAVAILABLE'); end if;
  end if;

  select * into t from public.zpay_transactions where order_id = o.id
    order by created_at desc, provider_order_no desc limit 1;
  if found then
    if t.state = 'created' and t.channel = _channel and o.payment_method = method and t.amount = o.amount then
      return jsonb_build_object('provider_order_no', t.provider_order_no, 'channel', t.channel, 'amount', t.amount, 'name', payment_name);
    end if;
    return jsonb_build_object('error', 'PAYMENT_CHANNEL_LOCKED');
  end if;

  if o.payment_method is not null or o.payment_ref is not null then
    return jsonb_build_object('error', 'ORDER_UNAVAILABLE');
  end if;
  base := o.goods_amount - coalesce(o.discount_amount, 0);
  if base is null or base <= 0 or o.amount <> base then
    return jsonb_build_object('error', 'ORDER_UNAVAILABLE');
  end if;

  if _channel in ('alipay1','alipay2') then
    select value into billing from public.site_settings where key = 'billing';
    if coalesce(billing->>'alipay_fee_rate','') ~ '^[0-9]{1,2}(\.[0-9]{1,8})?$' then
      rate := (billing->>'alipay_fee_rate')::numeric;
      if rate > 20 then rate := 4.6; end if;
    end if;
    if billing->>'fee_enabled' is distinct from 'false' then fee := round(base * rate / 100, 2); end if;
  end if;

  -- 32 numeric digits from a random UUID, with the ledger primary key enforcing uniqueness.
  provider_no := translate(replace(gen_random_uuid()::text, '-', ''), 'abcdef', '012345');
  insert into public.zpay_transactions(provider_order_no, order_id, channel, amount)
    values (provider_no, o.id, _channel, base + fee);
  update public.orders set payment_method = method, channel_fee = fee, amount = base + fee, updated_at = now()
    where id = o.id;
  return jsonb_build_object('provider_order_no', provider_no, 'channel', _channel, 'amount', base + fee, 'name', payment_name);
end;
$$;

-- Old checkout, cancellation and balance RPCs must not mutate a live hosted attempt.
create or replace function public.zpay_guard_inflight_order() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if current_user <> 'service_role'
    and old.payment_method in ('zpay_alipay1','zpay_alipay2','zpay_wechat')
    and old.status = 'pending_payment'
    and row(new.status, new.payment_method, new.payment_ref, new.amount, new.goods_amount,
            new.channel_fee, new.discount_amount, new.is_recharge, new.user_id,
            new.product_id, new.quantity, new.card_secret, new.paid_at)
      is distinct from row(old.status, old.payment_method, old.payment_ref, old.amount, old.goods_amount,
            old.channel_fee, old.discount_amount, old.is_recharge, old.user_id,
            old.product_id, old.quantity, old.card_secret, old.paid_at)
  then raise exception 'ZPAY 订单正在等待到账确认'; end if;
  return new;
end;
$$;

drop trigger if exists zpay_guard_inflight_order on public.orders;
create trigger zpay_guard_inflight_order before update on public.orders
  for each row execute function public.zpay_guard_inflight_order();

create or replace function public.zpay_pick_reconciliation()
returns setof public.zpay_transactions
language sql set search_path = ''
as $$
  with batch as (
    select provider_order_no from public.zpay_transactions
    where (state = 'paid' or (state = 'created' and created_at > now() - interval '7 days'))
      and (last_checked_at is null or last_checked_at < now() - interval '55 seconds')
    order by last_checked_at asc nulls first, created_at, provider_order_no
    limit 10 for update skip locked
  )
  update public.zpay_transactions t set last_checked_at = now()
    from batch where t.provider_order_no = batch.provider_order_no returning t.*;
$$;

-- Use the already-deployed atomic delivery RPC for products and the wallet ledger for recharges.
create or replace function public.zpay_fulfill_verified_checkout(_provider_order_no text)
returns text language plpgsql set search_path = ''
as $$
declare
  t public.zpay_transactions%rowtype;
  o public.orders%rowtype;
  result text;
begin
  select * into t from public.zpay_transactions where provider_order_no = _provider_order_no for update;
  if not found then return 'unknown'; end if;
  if t.state <> 'paid' then return t.state; end if;
  select * into o from public.orders where id = t.order_id for update;
  if not found then return 'unknown'; end if;
  if not coalesce(o.is_recharge, false) then
    result := public.zpay_fulfill_verified(_provider_order_no);
    if result = 'already_completed' and o.payment_ref = t.provider_trade_no and o.amount = t.amount then
      update public.zpay_transactions set state = 'settled', settled_at = now()
        where provider_order_no = t.provider_order_no;
      return 'settled';
    end if;
    if result = 'settled' and to_regprocedure('public.auto_whitelist_check(text)') is not null then
      perform public.auto_whitelist_check(o.id);
    end if;
    if result = 'review' then
      update public.zpay_transactions set state = 'review' where provider_order_no = t.provider_order_no;
    end if;
    return result;
  end if;
  if o.status is distinct from 'paid_pending_delivery' or o.user_id is null or
      o.payment_ref is distinct from t.provider_trade_no or o.amount is distinct from t.amount or
      o.goods_amount <= 0 or o.goods_amount + o.channel_fee <> t.amount then
    return 'review';
  end if;
  result := public.wallet_credit_recharge(o.id, o.goods_amount, t.provider_trade_no);
  if result is not null then raise exception 'ZPAY wallet credit failed'; end if;
  if not exists (select 1 from public.wallet_transactions
    where order_id = o.id and kind = 'recharge' and amount = o.goods_amount and ref = t.provider_trade_no) then
    raise exception 'ZPAY wallet ledger mismatch';
  end if;
  update public.zpay_transactions set state = 'settled', settled_at = now()
    where provider_order_no = t.provider_order_no;
  return 'settled';
end;
$$;

revoke execute on function public.zpay_start_hosted_checkout(text,text,uuid,text),
  public.zpay_pick_reconciliation(), public.zpay_fulfill_verified_checkout(text),
  public.zpay_guard_inflight_order(), public.wallet_credit_recharge(text,numeric,text)
  from public, anon, authenticated;
grant execute on function public.zpay_start_hosted_checkout(text,text,uuid,text),
  public.zpay_pick_reconciliation(), public.zpay_fulfill_verified_checkout(text),
  public.wallet_credit_recharge(text,numeric,text) to service_role;

-- Require the existing price-, coupon- and CAPTCHA-validating order_create RPC.
revoke insert on table public.orders from public, anon, authenticated;
