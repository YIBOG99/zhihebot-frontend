CREATE OR REPLACE FUNCTION public.zpay_start_hosted_checkout(_order_id text, _channel text, _user_id uuid, _lookup_hash text, _expected_amount numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  o public.orders%rowtype;
  t public.zpay_transactions%rowtype;
  method text;
  rate numeric;
  config jsonb;
  channel_key text;
  methods jsonb;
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

  channel_key := case _channel when 'alipay1' then 'alipay' when 'alipay2' then 'alipay_qr' else 'wechat' end;
  select value->channel_key into config from public.site_settings where key='checkout_channels';
  if config->>'enabled' is distinct from 'true' then return jsonb_build_object('error','CHANNEL_HIDDEN'); end if;
  if o.is_recharge then
    payment_name := '智核商城余额充值';
  else
    select left(regexp_replace(title, '[&=[:cntrl:]]', ' ', 'g'), 100)
      ,payment_methods into payment_name,methods from public.products where id = o.product_id;
    if not coalesce(methods ? channel_key,false) then return jsonb_build_object('error','CHANNEL_HIDDEN'); end if;
    if nullif(btrim(payment_name),'') is null then return jsonb_build_object('error', 'ORDER_UNAVAILABLE'); end if;
  end if;

  select * into t from public.zpay_transactions where order_id = o.id
    order by created_at desc, provider_order_no desc limit 1;
  if found then
    if t.state = 'created' and t.channel = _channel and o.payment_method = method and t.amount = o.amount then
      if _expected_amount is not null and _expected_amount<>t.amount then
        return jsonb_build_object('error','QUOTE_CHANGED','amount',t.amount);
      end if;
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

  if coalesce(config->>'rate','') !~ '^[0-9]{1,3}(\.[0-9]{1,2})?$' then
    return jsonb_build_object('error','CHANNEL_HIDDEN');
  end if;
  rate := (config->>'rate')::numeric;
  if rate>100 then return jsonb_build_object('error','CHANNEL_HIDDEN'); end if;
  fee := round(base * rate / 100,2);
  if _expected_amount is not null and _expected_amount<>(base+fee) then
    return jsonb_build_object('error','QUOTE_CHANGED','amount',base+fee);
  end if;

  provider_no := o.id;
  insert into public.zpay_transactions(provider_order_no, order_id, channel, amount)
    values (provider_no, o.id, _channel, base + fee);
  update public.orders set payment_method = method, channel_fee = fee, amount = base + fee, updated_at = now()
    where id = o.id;
  return jsonb_build_object('provider_order_no', provider_no, 'channel', _channel, 'amount', base + fee, 'name', payment_name);
end;
$function$;
