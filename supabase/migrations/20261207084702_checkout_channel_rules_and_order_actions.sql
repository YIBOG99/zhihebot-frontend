insert into public.site_settings(key,value)
select 'checkout_channels',jsonb_build_object(
  'alipay',jsonb_build_object('enabled',true,'rate',rate),
  'alipay_qr',jsonb_build_object('enabled',true,'rate',rate),
  'wechat',jsonb_build_object('enabled',true,'rate',0))
from (select case when value->>'fee_enabled'='false' then 0
  when coalesce(value->>'alipay_fee_rate','') ~ '^[0-9]{1,2}(\.[0-9]{1,2})?$'
   and (value->>'alipay_fee_rate')::numeric<=20 then (value->>'alipay_fee_rate')::numeric
  else 4.6 end as rate
  from (select (select value from public.site_settings where key='billing') as value) cfg) old
on conflict (key) do nothing;

alter table public.orders add column customer_messages jsonb not null default '[]'::jsonb;
create function public.admin_add_order_message(_order_id text,_body text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if not public.has_role(auth.uid(),'admin') then raise exception 'admin required' using errcode='42501'; end if;
  if coalesce(length(btrim(_body)),0) not between 1 and 2000 then raise exception '留言须为 1–2000 字'; end if;
  update public.orders set customer_messages=customer_messages || jsonb_build_array(jsonb_build_object('body',btrim(_body),'at',now()))
    where id=_order_id and jsonb_array_length(customer_messages)<100;
  if not found then raise exception '订单不存在或已达到留言上限'; end if;
end;
$$;
create function public.admin_deliver_order_text(_order_id text,_body text) returns void
language plpgsql security definer set search_path='' as $$
declare o public.orders%rowtype; t public.zpay_transactions%rowtype;
begin
  if not public.has_role(auth.uid(),'admin') then raise exception 'admin required' using errcode='42501'; end if;
  if coalesce(length(btrim(_body)),0) not between 1 and 6000 then raise exception '发货文本须为 1–6000 字'; end if;
  select * into t from public.zpay_transactions where order_id=_order_id for update;
  select * into o from public.orders where id=_order_id for update;
  if not found then raise exception '订单不存在'; end if;
  if o.status='completed' and o.delivery_text=btrim(_body) then return; end if;
  if o.status is distinct from 'paid_pending_delivery' or o.payment_status is distinct from 'confirmed'
    or o.card_secret is not null or o.is_recharge
    or (t.order_id is not null and (t.state is distinct from 'paid' or t.provider_trade_no is distinct from o.payment_ref or t.amount is distinct from o.amount))
  then raise exception '仅已确认到账且未交付的商品订单可以文本发货'; end if;
  update public.orders set status='completed',delivery_text=btrim(_body),updated_at=now(),
    timeline=coalesce(timeline,'[]'::jsonb)||jsonb_build_array(jsonb_build_object('at',now(),'label','管理员文本发货'))
    where id=o.id;
  update public.zpay_transactions set state='settled',settled_at=now() where provider_order_no=t.provider_order_no;
end;
$$;
revoke execute on function public.admin_add_order_message(text,text),public.admin_deliver_order_text(text,text) from public,anon;
grant execute on function public.admin_add_order_message(text,text),public.admin_deliver_order_text(text,text) to authenticated;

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
  methods text[];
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
    if not coalesce(channel_key=any(methods),false) then return jsonb_build_object('error','CHANNEL_HIDDEN'); end if;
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

create or replace function public.zpay_start_hosted_checkout(_order_id text,_channel text,_user_id uuid,_lookup_hash text)
returns jsonb language sql set search_path='' as $$
  select public.zpay_start_hosted_checkout(_order_id,_channel,_user_id,_lookup_hash,null::numeric);
$$;
revoke execute on function public.zpay_start_hosted_checkout(text,text,uuid,text,numeric) from public,anon,authenticated;
grant execute on function public.zpay_start_hosted_checkout(text,text,uuid,text,numeric) to service_role;


CREATE OR REPLACE FUNCTION public.fresh_order_lookup(_order_id text, _contact text, _password_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  o public.orders%rowtype;
begin
  select * into o from public.orders where id=_order_id for update;
  if not found then return null; end if;
  if o.lookup_locked_until>now() then return null; end if;
  if _contact is null or btrim(_contact)='' or
     (o.contact_email is distinct from lower(btrim(_contact)) and o.contact_phone is distinct from btrim(_contact))
     or _password_hash is null or o.lookup_password_hash is distinct from _password_hash then
    update public.orders set
      lookup_fail_count=case when lookup_fail_count>=4 then 0 else lookup_fail_count+1 end,
      lookup_locked_until=case when lookup_fail_count>=4 then now()+interval '10 minutes' else null end
      where id=o.id;
    return null;
  end if;
  update public.orders set lookup_fail_count=0, lookup_locked_until=null where id=o.id;
  return jsonb_build_object('id',o.id,'product_snapshot',o.product_snapshot,'quantity',o.quantity,
    'amount',o.amount,'status',o.status,'card_secret',case when o.status='completed' then o.card_secret end,
    'delivery_text',case when o.status='completed' then o.delivery_text end,'customer_messages',o.customer_messages,'timeline',o.timeline,'created_at',o.created_at,'expires_at',o.expires_at,'close_reason',o.close_reason);
end;
$function$;

CREATE OR REPLACE FUNCTION public.create_order_from_worker(_buyer uuid, _id text, _product_id text, _quantity integer, _email text, _phone text, _lookup_hash text, _note text, _amount numeric, _coupon text, _ip inet, _country text, _region text, _city text)
 RETURNS TABLE(ok boolean, order_id text, message text, discount numeric, channel_fee numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r record; existing public.orders%rowtype;
begin
  if length(coalesce(btrim(_email),'')) not between 3 and 254
    or btrim(_email) !~ '^[A-Za-z0-9_+%''-]+(\.[A-Za-z0-9_+%''-]+)*@([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$'
  then return query select false,null::text,'请填写有效的邮箱地址',0::numeric,0::numeric; return; end if;
  if _id ~ '^ZH[0-9]{8}[A-Z0-9]{6}$' then
    perform pg_advisory_xact_lock(hashtextextended(_id, 1));
    select * into existing from public.orders where id=_id;
    if found then
      if existing.user_id is not distinct from _buyer
        and existing.lookup_password_hash is not null and existing.lookup_password_hash=_lookup_hash
        and existing.product_id=_product_id and existing.quantity=_quantity and existing.goods_amount=_amount
        and existing.contact_email is not distinct from nullif(lower(btrim(_email)),'')
        and existing.contact_phone is not distinct from nullif(btrim(_phone),'')
        and existing.note is not distinct from left(_note,1000)
        and _coupon is null and existing.status='pending_payment'
        and existing.payment_method is null and existing.expires_at>now() then
        return query select true,_id,null::text,0::numeric,0::numeric;
      else
        return query select false,null::text,'该下单请求已处理或已失效，请先查看订单',0::numeric,0::numeric;
      end if;
      return;
    end if;
  end if;
  perform set_config('request.jwt.claim.sub',coalesce(_buyer::text,''),true);
  perform set_config('request.jwt.claims',case when _buyer is null then '{}' else
    jsonb_build_object('sub',_buyer)::text end,true);
  select * into r from public.order_create(_id,_product_id,'{}'::jsonb,_quantity,
    _email,_phone,_lookup_hash,_note,_amount,_coupon);
  if r.ok then
    insert into public.order_client_meta(order_id,ip,country,region,city)
    values(r.order_id,_ip,left(nullif(_country,''),2),left(nullif(_region,''),128),left(nullif(_city,''),128));
  end if;
  return query select r.ok,r.order_id,r.message,r.discount,r.channel_fee;
exception when sqlstate 'ZP001' or sqlstate 'ZP002' then
  return query select false,null::text,sqlerrm,0::numeric,0::numeric;
end;
$function$;
