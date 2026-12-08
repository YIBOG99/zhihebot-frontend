alter table public.zpay_transactions drop constraint zpay_transactions_channel_check,
 add constraint zpay_transactions_channel_check check (channel in ('alipay1','alipay2','wechat','alipay_backup'));

create unique index hosted_payment_provider_trade_uidx on public.zpay_transactions
 ((case when channel='alipay_backup' then 'chpay' else 'zpay' end),provider_trade_no) where provider_trade_no is not null;

alter table public.zpay_transactions drop constraint zpay_transactions_provider_trade_no_key;

create function public.worker_chpay_secret() returns text
language sql stable security definer set search_path='' as $$
 select decrypted_secret from vault.decrypted_secrets where name='chpay_v1_merchant_key'
$$;

revoke all on function public.worker_chpay_secret() from public,anon,authenticated;

grant execute on function public.worker_chpay_secret() to service_role;

create function private.checkout_fee(_channel text,_base numeric) returns numeric
language plpgsql stable set search_path='' as $$
declare rate numeric;
begin
 select coalesce(nullif(value->_channel->>'rate',''),'0')::numeric into rate
 from public.site_settings where key='checkout_channels';
 if rate not between 0 and 100 then raise exception '支付费率无效'; end if;
 return round(_base*coalesce(rate,0)/100,2);
end;
$$;

revoke all on function private.checkout_fee(text,numeric) from public,anon,authenticated;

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
    when 'alipay2' then 'zpay_alipay2' when 'wechat' then 'zpay_wechat' when 'alipay_backup' then 'alipay_backup' end;
  if method is null then return jsonb_build_object('error', 'ORDER_UNAVAILABLE'); end if;

  select * into o from public.orders where id = _order_id for update;
  if not found or (o.user_id is not null and o.user_id is distinct from _user_id)
    or (o.user_id is null and (_lookup_hash is null or o.lookup_password_hash is distinct from _lookup_hash))
    or o.status is distinct from 'pending_payment' or o.expires_at is null or o.expires_at <= now()
    or o.card_secret is not null or o.paid_at is not null then
    return jsonb_build_object('error', 'ORDER_UNAVAILABLE');
  end if;

  channel_key := case _channel when 'alipay1' then 'alipay' when 'alipay2' then 'alipay_qr' when 'alipay_backup' then 'alipay_backup' else 'wechat' end;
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

CREATE OR REPLACE FUNCTION public.zpay_guard_inflight_order()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.status='closed' and old.payment_status='pending' and (
    (new.close_reason='timeout_auto' and old.expires_at<=now()
      and current_user=(select pg_get_userbyid(proowner) from pg_proc where oid='public.worker_close_expired_orders()'::regprocedure))
    or (new.close_reason='customer_cancel'
      and current_user=(select pg_get_userbyid(proowner) from pg_proc where oid='public.worker_customer_cancel(text,uuid,text,text)'::regprocedure))
  )
    and new.closed_from_status is not distinct from old.status
    and row(new.payment_ref,new.payment_method,new.amount,new.goods_amount,new.channel_fee,new.discount_amount,
      new.is_recharge,new.user_id,new.product_id,new.quantity,new.card_secret,new.delivery_text,new.paid_at)
      is not distinct from row(old.payment_ref,old.payment_method,old.amount,old.goods_amount,old.channel_fee,
      old.discount_amount,old.is_recharge,old.user_id,old.product_id,old.quantity,old.card_secret,old.delivery_text,old.paid_at)
  then return new; end if;
  if current_user=(select pg_get_userbyid(proowner) from pg_proc where oid='public.admin_manual_paid_text_delivery(text,text,text,numeric)'::regprocedure)
    and new.status='completed' and new.payment_audit_source='admin_verified'
    and coalesce(public.has_role(auth.uid(),'admin'),false)
  then
    if exists (select 1 from private.admin_payment_evidence e where e.order_id=old.id
      and e.actor=auth.uid() and e.payment_ref=new.payment_ref and e.payment_method=new.payment_method and e.amount=new.amount)
    then return new; end if;
  end if;
  if current_user <> 'service_role'
    and not (
      current_user = (select pg_get_userbyid(proowner) from pg_proc where oid='public.order_close(text)'::regprocedure)
      and coalesce(public.has_role(auth.uid(),'admin'),false)
      and new.status is not distinct from 'closed'
      and new.close_reason is not distinct from 'manual_admin'
      and new.closed_from_status is not distinct from old.status
      and row(new.payment_ref,new.payment_method,new.amount,new.goods_amount,new.channel_fee,new.discount_amount,
        new.is_recharge,new.user_id,new.product_id,new.quantity,new.card_secret,new.delivery_text,new.paid_at)
        is not distinct from row(old.payment_ref,old.payment_method,old.amount,old.goods_amount,old.channel_fee,old.discount_amount,
        old.is_recharge,old.user_id,old.product_id,old.quantity,old.card_secret,old.delivery_text,old.paid_at)
    )
    and old.payment_method in ('zpay_alipay1','zpay_alipay2','zpay_wechat','alipay_backup')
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
$function$;

CREATE OR REPLACE FUNCTION public.zpay_record_verified_payment(_provider_order_no text, _trade_no text, _amount numeric)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  t public.zpay_transactions%rowtype;
  o public.orders%rowtype;
  method text;
begin
  if _trade_no is null or length(_trade_no) not between 1 and 128 or _amount is null then return 'invalid'; end if;
  select * into t from public.zpay_transactions where provider_order_no=_provider_order_no for update;
  if not found then return 'unknown'; end if;
  if t.amount<>_amount or (t.provider_trade_no is not null and t.provider_trade_no<>_trade_no) then return 'mismatch'; end if;
  if t.state<>'created' then return t.state; end if;
  select * into o from public.orders where id=t.order_id for update;
  method := case t.channel when 'alipay1' then 'zpay_alipay1' when 'alipay2' then 'zpay_alipay2' when 'alipay_backup' then 'alipay_backup' else 'zpay_wechat' end;
  if o.status='completed' and o.payment_audit_source='admin_verified' and o.payment_ref=_trade_no
     and o.payment_method=method and o.amount=t.amount then
    update public.zpay_transactions set state='settled',provider_trade_no=_trade_no,paid_at=now(),settled_at=now()
    where provider_order_no=t.provider_order_no;
    return 'settled';
  end if;
  if (o.status is distinct from 'pending_payment' and not (o.status='closed' and coalesce(o.close_reason,'') in ('timeout_auto','customer_cancel'))) or o.payment_method is distinct from method or o.amount is distinct from t.amount then
    update public.zpay_transactions set state='review',provider_trade_no=_trade_no,paid_at=now()
      where provider_order_no=t.provider_order_no;
    return 'review';
  end if;
  update public.orders set status='paid_pending_delivery',close_reason=null,closed_from_status=null,payment_ref=_trade_no,paid_at=now(),
    payment_status='confirmed',confirmed_at=now(),payment_audit_source=case when t.channel='alipay_backup' then 'chpay' else 'zpay' end,payment_audit_at=now(),updated_at=now(),
    timeline=coalesce(timeline,'[]'::jsonb)||jsonb_build_object('at',now(),'label',case when t.channel='alipay_backup' then '支付宝（备用）自动核账成功' else 'ZPAY 自动核账成功' end)
    where id=o.id;
  update public.zpay_transactions set state='paid',provider_trade_no=_trade_no,paid_at=now()
    where provider_order_no=t.provider_order_no;
  return 'paid';
end;
$function$;

CREATE OR REPLACE FUNCTION public.zpay_fulfill_verified_checkout(_provider_order_no text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  t public.zpay_transactions%rowtype;
  o public.orders%rowtype;
  ids uuid[];
  codes text;
  delivery_body text;
begin
  select * into t from public.zpay_transactions where provider_order_no=_provider_order_no for update;
  if not found then return 'unknown'; end if;
  if t.state<>'paid' then return t.state; end if;
  select * into o from public.orders where id=t.order_id for update;
  if o.status='closed' then
    update public.zpay_transactions set state='review' where provider_order_no=t.provider_order_no;
    return 'review';
  end if;
  if o.status is distinct from 'paid_pending_delivery' or o.payment_ref is distinct from t.provider_trade_no or o.amount<>t.amount then return 'review'; end if;
  if o.is_recharge then
    if not private.credit_verified_wallet_recharge(o.id,t.provider_trade_no) then
      update public.zpay_transactions set state='review' where provider_order_no=t.provider_order_no;
      return 'review';
    end if;
    update public.zpay_transactions set state='settled',settled_at=now() where provider_order_no=t.provider_order_no;
    return 'settled';
  end if;
  select text_to_deliver into delivery_body from private.order_delivery_config where order_id=o.id;
  if delivery_body is null then
  select array_agg(c.id), string_agg(c.code,E'\n' order by c.created_at,c.id) into ids,codes
    from (select id,code,created_at from public.card_secrets where product_id=o.product_id
      and status='unused' and order_id is null order by created_at,id limit o.quantity for update skip locked) c;
  if coalesce(cardinality(ids),0)<>o.quantity then return 'stock_pending'; end if;
  update public.card_secrets set status='used',order_id=o.id,used_at=now() where id=any(ids);
  end if;
  update public.orders set status='completed',card_secret=codes,delivery_text=delivery_body,updated_at=now(),
    timeline=coalesce(timeline,'[]'::jsonb)||jsonb_build_object('at',now(),'label',case when t.channel='alipay_backup' then '支付宝（备用）自动发货完成' else 'ZPAY 自动发货完成' end) where id=o.id;
  update public.zpay_transactions set state='settled',settled_at=now() where provider_order_no=t.provider_order_no;
  return 'settled';
end;
$function$;

CREATE OR REPLACE FUNCTION public.worker_open_wechat_backup(_order_id text, _buyer uuid, _hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o public.orders%rowtype; qr text; fee numeric;
begin
  select * into o from public.orders where id=_order_id for update;
  if not found or not coalesce((o.user_id is not null and o.user_id=_buyer) or
    (o.user_id is null and _hash ~ '^[a-f0-9]{64}$' and o.lookup_password_hash=_hash
      and (o.lookup_locked_until is null or o.lookup_locked_until<=now())),false)
    or o.is_recharge is true or o.status is distinct from 'pending_payment'
    or o.payment_status is distinct from 'pending' or o.paid_at is not null or o.payment_ref is not null
    or o.confirmed_at is not null or o.card_secret is not null or o.delivery_text is not null
    or o.expires_at is null or o.expires_at<=now() or o.amount is null or o.amount<=0
    or (o.goods_amount-coalesce(o.discount_amount,0)+coalesce(o.channel_fee,0)) is distinct from o.amount
    or (o.payment_method is not null and o.payment_method<>'wechat_backup')
    or exists(select 1 from public.zpay_transactions where order_id=o.id)
    or exists(select 1 from private.usdt_quotes where order_id=o.id)
  then return null; end if;
  if o.payment_method is null and not exists(
    select 1 from public.site_settings where key='checkout_channels' and value->'wechat_backup'->'enabled'='true'::jsonb
  ) then return null; end if;
  select value->'wechat_backup'->>'qr_url' into qr from public.site_settings where key='payment';
  if qr is null or qr !~ '^https://[^[:space:]]+$' then return null; end if;
  if o.payment_method is null then
    fee:=private.checkout_fee('wechat_backup',o.amount);
    update public.orders set payment_method='wechat_backup',channel_fee=fee,amount=o.amount+fee,updated_at=now() where id=o.id returning * into o;
  end if;
  return jsonb_build_object('qrUrl',qr,'amount',o.amount);
end;
$function$;

CREATE OR REPLACE FUNCTION public.usdt_open_quote(_order text, _network text, _buyer uuid, _hash text, _rate numeric, _recipient text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o public.orders%rowtype; q private.usdt_quotes%rowtype; base bigint; gap integer; fee numeric;
begin
 select * into o from public.orders where id=_order for update;
 if not found or not coalesce((_buyer is not null and o.user_id=_buyer) or
   (_hash ~ '^[a-f0-9]{64}$' and o.lookup_password_hash=_hash),false)
   or o.is_recharge is true then return null; end if;
 select * into q from private.usdt_quotes where order_id=_order;
 if found then
  if o.status not in ('pending_payment','paid_pending_delivery','completed') and not (o.status='closed' and coalesce(o.close_reason,'') in ('timeout_auto','customer_cancel')) then return null; end if;
  return to_jsonb(q)-'txid';
 end if;
 if exists(select 1 from public.site_settings where key='checkout_channels' and coalesce(value->('usdt_'||_network)->>'enabled',value->'usdt'->>'enabled')='false')
 then return null; end if;
 if o.status is distinct from 'pending_payment' or o.expires_at<=now() or o.expires_at is null
   or o.payment_method is not null or o.paid_at is not null or _network not in ('polygon','tron')
   or _rate is null or _rate not between 1 and 20 or o.amount is null or o.amount<=0
   or not exists(select 1 from public.products p where p.id=o.product_id and p.is_active and p.payment_methods ? 'usdt')
 then return null; end if;
 fee:=private.checkout_fee('usdt_'||_network,o.amount);
 o.amount:=o.amount+fee;
 base:=ceil(o.amount/_rate*1000000);
 perform pg_advisory_xact_lock(hashtextextended(_network,832));
 select n into gap from generate_series(0,9999) n
   where not exists(select 1 from private.usdt_quotes where network=_network and amount_units=base+n) limit 1;
 if gap is null then return null; end if;
 insert into private.usdt_quotes(order_id,network,amount_cny,amount_units,cny_rate,recipient,expires_at)
 values(_order,_network,o.amount,base+gap,_rate,_recipient,o.expires_at) returning * into q;
 update public.orders set payment_method='usdt',channel_fee=fee,amount=o.amount,updated_at=now() where id=_order;
 return to_jsonb(q)-'txid';
end;
$function$;

CREATE OR REPLACE FUNCTION private.pay_balance_quote(_order_id text,_expected numeric)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  uid uuid:=auth.uid();
  o public.orders%rowtype;
  balance numeric; fee numeric;
  ids uuid[];
  codes text;
  delivery_body text;
begin
  select * into o from public.orders where id=_order_id and user_id=uid for update;
  if not found then return '订单不可用'; end if;
  if o.status='completed' and o.payment_method='balance' then return null; end if;
  if exists(select 1 from public.site_settings where key='checkout_channels' and value->'balance'->>'enabled'='false')
    then return '账户余额支付当前已隐藏'; end if;
  if o.status is distinct from 'pending_payment' or o.expires_at is null or o.expires_at<=now()
    or o.is_recharge is true or o.paid_at is not null or o.payment_method is not null
    or o.amount is null or o.amount<=0 or o.goods_amount-coalesce(o.discount_amount,0) is distinct from o.amount
    or exists(select 1 from public.zpay_transactions where order_id=o.id) then return '订单不可使用余额支付'; end if;
  if not exists(
    select 1 from public.products p cross join public.site_settings s
    where p.id=o.product_id and p.is_active and p.delivery_method='auto' and s.key='checkout_channels'
      and exists(select 1 from (values ('alipay'),('alipay_qr'),('alipay_backup'),('wechat')) c(key)
        where p.payment_methods ? c.key and s.value->c.key->>'enabled'='true')
  ) then return '商品当前不可使用余额支付'; end if;

  fee:=private.checkout_fee('balance',o.amount);
  o.amount:=o.amount+fee;
  if (_expected is null and fee>0) or (_expected is not null and o.amount<>_expected) then return '应付金额已更新，请刷新后确认'; end if;
  select available_balance into balance from public.user_wallets where user_id=uid for update;
  if coalesce(balance,0)<o.amount then return '账户余额不足'; end if;
  select text_to_deliver into delivery_body from private.order_delivery_config where order_id=o.id;
  if delivery_body is null then
    select array_agg(c.id),string_agg(c.code,E'\n' order by c.created_at,c.id) into ids,codes
    from (select id,code,created_at from public.card_secrets where product_id=o.product_id
      and status='unused' and order_id is null order by created_at,id limit o.quantity for update skip locked) c;
    if coalesce(cardinality(ids),0)<>o.quantity then return '卡密库存不足，余额未扣除'; end if;
    update public.card_secrets set status='used',order_id=o.id,used_at=now() where id=any(ids);
  end if;
  update public.user_wallets set available_balance=available_balance-o.amount,total_spent=total_spent+o.amount,updated_at=now()
  where user_id=uid returning available_balance into balance;
  insert into public.wallet_transactions(user_id,order_id,kind,amount,balance_after,note)
  values(uid,o.id,'spend',-o.amount,balance,'余额支付');
  update public.orders set payment_method='balance',channel_fee=fee,amount=o.amount,payment_status='confirmed',status='completed',
    paid_at=now(),confirmed_at=now(),updated_at=now(),card_secret=codes,delivery_text=delivery_body,
    timeline=coalesce(timeline,'[]'::jsonb)||jsonb_build_object('at',now(),'label','余额支付并完成交付')
    where id=o.id;
  return null;
end;
$function$;

revoke all on function private.pay_balance_quote(text,numeric) from public,anon,authenticated;

create or replace function public.order_pay_with_balance(_order_id text) returns text
language sql security definer set search_path='' as $$ select private.pay_balance_quote(_order_id,null) $$;

CREATE OR REPLACE FUNCTION public.worker_customer_operation(_operation text, _ip inet, _buyer uuid, _input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if _ip is null or private.store_access_blocked(_ip,_buyer) then
    return jsonb_build_object('blocked',true);
  end if;
  if _operation='lookup' then
    if exists(select 1 from public.orders where id=_input->>'_order_id' and private.store_access_blocked(null,user_id))
    then return jsonb_build_object('data',null); end if;
    return jsonb_build_object('data',public.fresh_order_lookup(_input->>'_order_id',_input->>'_contact',_input->>'_password_hash'));
  end if;
  if _buyer is null then return jsonb_build_object('error','请先登录'); end if;
  if _operation='orders' then
    return jsonb_build_object('data',(select coalesce(jsonb_agg(
      (to_jsonb(o)-'lookup_password_hash'-'lookup_fail_count'-'lookup_locked_until') ||
      jsonb_build_object('zpay_transactions', (
        select jsonb_build_object('provider_order_no',t.provider_order_no,'provider_trade_no',t.provider_trade_no)
        from public.zpay_transactions t where t.order_id=o.id
      )) order by o.created_at desc,o.id),'[]'::jsonb) from (
        select * from public.orders where user_id=_buyer
          and (_input->>'_order_id' is null or id=_input->>'_order_id')
        order by created_at desc,id limit 1000
      ) o));
  end if;
  perform set_config('request.jwt.claim.sub',_buyer::text,true);
  if _operation='recharge' then
    return jsonb_build_object('data',public.create_wallet_recharge((_input->>'_amount')::numeric));
  elsif _operation='balance' then
    return jsonb_build_object('data',private.pay_balance_quote(_input->>'_order_id',(_input->>'expectedAmount')::numeric));
  end if;
  raise exception 'Invalid operation';
exception when raise_exception then
  if _operation='recharge' then return jsonb_build_object('error',sqlerrm); end if;
  raise;
end;
$function$;

update public.products set payment_methods=payment_methods || '["alipay_backup"]'::jsonb
where (payment_methods ? 'alipay' or payment_methods ? 'alipay_qr') and not payment_methods ? 'alipay_backup';

update public.site_settings set value=value || '{"alipay_backup":{"enabled":false,"rate":0}}'::jsonb
where key='checkout_channels' and not value ? 'alipay_backup';

create function public.worker_chpay_configured() returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from vault.secrets where name='chpay_v1_merchant_key')
$$;
create function public.worker_save_chpay_key(_actor uuid,_key text) returns boolean
language plpgsql security definer set search_path='' as $$
declare secret_id uuid;
begin
 if not coalesce(public.has_role(_actor,'admin'),false) or _key is null or length(_key)<>32 then return false; end if;
 perform pg_advisory_xact_lock(hashtextextended('chpay_v1_merchant_key',1486));
 select id into secret_id from vault.secrets where name='chpay_v1_merchant_key';
 if found then perform vault.update_secret(secret_id,_key);
 else perform vault.create_secret(_key,'chpay_v1_merchant_key'); end if;
 return true;
end;
$$;
revoke all on function public.worker_chpay_configured(),public.worker_save_chpay_key(uuid,text) from public,anon,authenticated;
grant execute on function public.worker_chpay_configured(),public.worker_save_chpay_key(uuid,text) to service_role;
