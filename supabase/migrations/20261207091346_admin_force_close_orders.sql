alter table public.orders add column closed_from_status text;

create or replace function public.order_close(_order_id text) returns text
language plpgsql security definer set search_path='' as $$
declare o public.orders%rowtype; t public.zpay_transactions%rowtype;
begin
  if not public.has_role(auth.uid(),'admin') then
    raise exception 'admin access required' using errcode='42501';
  end if;
  select * into t from public.zpay_transactions where order_id=_order_id for update;
  select * into o from public.orders where id=_order_id for update;
  if not found then return '订单不存在'; end if;
  if o.status='closed' then return null; end if;
  update public.orders set status='closed',close_reason='manual_admin',closed_from_status=o.status,
    payment_status=case when o.payment_status='confirmed' or o.paid_at is not null or o.status='completed'
      or t.state in ('paid','settled','review') then o.payment_status else 'cancelled' end,
    updated_at=now(),timeline=coalesce(timeline,'[]'::jsonb)||jsonb_build_array(
      jsonb_build_object('at',now(),'label','管理员强制关闭订单'))
    where id=o.id;
  if t.state='paid' then
    update public.zpay_transactions set state='review' where provider_order_no=t.provider_order_no;
  end if;
  return null;
end;
$$;
revoke execute on function public.order_close(text) from public,anon;
grant execute on function public.order_close(text) to authenticated;

create or replace function public.zpay_guard_inflight_order() returns trigger
language plpgsql set search_path = ''
as $$
begin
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

CREATE OR REPLACE FUNCTION public.zpay_fulfill_verified_checkout(_provider_order_no text)
 RETURNS text
 LANGUAGE plpgsql SECURITY DEFINER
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
  select text_to_deliver into delivery_body from private.order_delivery_config where order_id=o.id;
  if delivery_body is null then
  select array_agg(c.id), string_agg(c.code,E'\n' order by c.created_at,c.id) into ids,codes
    from (select id,code,created_at from public.card_secrets where product_id=o.product_id
      and status='unused' and order_id is null order by created_at,id limit o.quantity for update skip locked) c;
  if coalesce(cardinality(ids),0)<>o.quantity then return 'stock_pending'; end if;
  update public.card_secrets set status='used',order_id=o.id,used_at=now() where id=any(ids);
  end if;
  update public.orders set status='completed',card_secret=codes,delivery_text=delivery_body,updated_at=now(),
    timeline=coalesce(timeline,'[]'::jsonb)||jsonb_build_object('at',now(),'label','ZPAY 自动发货完成') where id=o.id;
  update public.zpay_transactions set state='settled',settled_at=now() where provider_order_no=t.provider_order_no;
  return 'settled';
end;
$function$;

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
    'amount',o.amount,'status',o.status,'closed_from_status',o.closed_from_status,'card_secret',case when o.status='completed' or (o.status='closed' and o.closed_from_status='completed') then o.card_secret end,
    'delivery_text',case when o.status='completed' or (o.status='closed' and o.closed_from_status='completed') then o.delivery_text end,'customer_messages',o.customer_messages,'timeline',o.timeline,'created_at',o.created_at,'expires_at',o.expires_at,'close_reason',o.close_reason);
end;
$function$;
