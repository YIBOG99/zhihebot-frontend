create function public.order_pay_with_balance(_order_id text) returns text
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
revoke all on function public.order_pay_with_balance(text) from public,anon,authenticated;
grant execute on function public.order_pay_with_balance(text) to authenticated;

create function public.wallet_refund_order(_order_id text) returns text
language plpgsql security definer set search_path='' as $$
declare
  o public.orders%rowtype;
  balance numeric;
begin
  if not coalesce(public.has_role(auth.uid(),'admin'),false) then return '需要管理员权限'; end if;
  select * into o from public.orders where id=_order_id and payment_method='balance' for update;
  if not found or o.user_id is null or (o.status<>'completed' and o.closed_from_status is distinct from 'completed')
    or not exists(select 1 from public.wallet_transactions where order_id=o.id and kind='spend' and amount=-o.amount)
    then return '未找到可退款的余额订单'; end if;
  if exists(select 1 from public.wallet_transactions where order_id=o.id and kind='refund') then return '这笔订单已退款'; end if;
  update public.user_wallets set available_balance=available_balance+o.amount,updated_at=now()
    where user_id=o.user_id returning available_balance into balance;
  if not found then return '钱包不可用'; end if;
  insert into public.wallet_transactions(user_id,order_id,kind,amount,balance_after,note)
    values(o.user_id,o.id,'refund',o.amount,balance,'余额订单退款');
  return null;
end;
$$;
revoke all on function public.wallet_refund_order(text) from public,anon,authenticated;
grant execute on function public.wallet_refund_order(text) to authenticated;
