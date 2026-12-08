create or replace function public.order_pay_with_balance(_order_id text) returns text
language plpgsql security definer set search_path='' as $$
declare
  uid uuid:=auth.uid();
  o public.orders%rowtype;
  balance numeric;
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
    or o.amount is null or o.amount<=0 or o.goods_amount is distinct from o.amount
    or exists(select 1 from public.zpay_transactions where order_id=o.id) then return '订单不可使用余额支付'; end if;
  if not exists(
    select 1 from public.products p cross join public.site_settings s
    where p.id=o.product_id and p.is_active and p.delivery_method='auto' and s.key='checkout_channels'
      and exists(select 1 from (values ('alipay'),('alipay_qr'),('wechat')) c(key)
        where p.payment_methods ? c.key and s.value->c.key->>'enabled'='true')
  ) then return '商品当前不可使用余额支付'; end if;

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
  update public.orders set payment_method='balance',payment_status='confirmed',status='completed',
    paid_at=now(),confirmed_at=now(),updated_at=now(),card_secret=codes,delivery_text=delivery_body,
    timeline=coalesce(timeline,'[]'::jsonb)||jsonb_build_object('at',now(),'label','余额支付并完成交付')
    where id=o.id;
  return null;
end;
$$;

create or replace function public.usdt_open_quote(_order text,_network text,_buyer uuid,_hash text,_rate numeric,_recipient text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o public.orders%rowtype; q private.usdt_quotes%rowtype; base bigint; gap integer;
begin
 select * into o from public.orders where id=_order for update;
 if not found or not coalesce((_buyer is not null and o.user_id=_buyer) or
   (_hash ~ '^[a-f0-9]{64}$' and o.lookup_password_hash=_hash),false)
   or o.is_recharge is true then return null; end if;
 select * into q from private.usdt_quotes where order_id=_order;
 if found then
  if o.status not in ('pending_payment','paid_pending_delivery','completed') then return null; end if;
  return to_jsonb(q)-'txid';
 end if;
 if exists(select 1 from public.site_settings where key='checkout_channels' and value->'usdt'->>'enabled'='false')
 then return null; end if;
 if o.status is distinct from 'pending_payment' or o.expires_at<=now() or o.expires_at is null
   or o.payment_method is not null or o.paid_at is not null or _network not in ('polygon','tron')
   or _rate is null or _rate not between 1 and 20 or o.amount is null or o.amount<=0
   or not exists(select 1 from public.products p where p.id=o.product_id and p.is_active and p.payment_methods ? 'usdt')
 then return null; end if;
 base:=ceil(o.amount/_rate*100)*10000;
 perform pg_advisory_xact_lock(hashtextextended(_network,832));
 select n into gap from generate_series(0,9999) n
   where not exists(select 1 from private.usdt_quotes where network=_network and amount_units=base+n) limit 1;
 if gap is null then return null; end if;
 insert into private.usdt_quotes(order_id,network,amount_cny,amount_units,cny_rate,recipient,expires_at)
 values(_order,_network,o.amount,base+gap,_rate,_recipient,o.expires_at) returning * into q;
 update public.orders set payment_method='usdt',updated_at=now() where id=_order;
 return to_jsonb(q)-'txid';
end;
$$;
