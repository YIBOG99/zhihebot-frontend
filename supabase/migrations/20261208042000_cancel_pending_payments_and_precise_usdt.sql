create or replace function private.customer_cancel_order(_id text,_buyer uuid,_contact text,_hash text)
returns text language plpgsql set search_path='' as $$
declare o public.orders%rowtype;
begin
 select * into o from public.orders where id=_id for update;
 if not found or not coalesce(
   (_buyer is not null and o.user_id=_buyer) or
   (o.user_id is null and _contact is not null and btrim(_contact)<>'' and
    (o.contact_email=lower(btrim(_contact)) or o.contact_phone=btrim(_contact))
    and _hash ~ '^[a-f0-9]{64}$' and o.lookup_password_hash=_hash and
    (o.lookup_locked_until is null or o.lookup_locked_until<=now())),false)
 then return '订单不存在或无权取消'; end if;
 if o.status='closed' and o.close_reason='customer_cancel' then return null; end if;
 if o.status not in ('pending_payment','pay_processing') or o.paid_at is not null or o.confirmed_at is not null
   or o.payment_status is distinct from 'pending' or o.payment_ref is not null or o.card_secret is not null
   or o.delivery_text is not null
   or exists(select 1 from public.zpay_transactions where order_id=o.id and
      (state<>'created' or paid_at is not null or provider_trade_no is not null))
   or exists(select 1 from private.usdt_quotes where order_id=o.id and verified_at is not null)
 then return '订单已到账或不能关闭，请刷新后查看订单状态。'; end if;
 update public.orders set status='closed',payment_status='cancelled',close_reason='customer_cancel',
  closed_from_status=o.status,updated_at=now(),timeline=coalesce(timeline,'[]'::jsonb)||jsonb_build_array(
   jsonb_build_object('at',now(),'label','客户主动取消订单')) where id=o.id;
 return null;
end;
$$;

create or replace function public.zpay_guard_inflight_order() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.status='closed' and old.payment_status='pending' and (
    (new.close_reason='timeout_auto' and old.expires_at<=now()
      and current_user=(select pg_get_userbyid(proowner) from pg_proc where oid='public.worker_close_expired_orders()'::regprocedure))
    or (new.close_reason='customer_cancel'
      and current_user=(select pg_get_userbyid(proowner) from pg_proc where oid='private.customer_cancel_order(text,uuid,text,text)'::regprocedure))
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
 base:=ceil(o.amount/_rate*1000000);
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

create or replace function public.zpay_record_verified_payment(_provider_order_no text,_trade_no text,_amount numeric)
returns text language plpgsql set search_path = '' as $$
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
  method := case t.channel when 'alipay1' then 'zpay_alipay1' when 'alipay2' then 'zpay_alipay2' else 'zpay_wechat' end;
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
    payment_status='confirmed',confirmed_at=now(),payment_audit_source='zpay',payment_audit_at=now(),updated_at=now(),
    timeline=coalesce(timeline,'[]'::jsonb)||jsonb_build_object('at',now(),'label','ZPAY 自动核账成功')
    where id=o.id;
  update public.zpay_transactions set state='paid',provider_trade_no=_trade_no,paid_at=now()
    where provider_order_no=t.provider_order_no;
  return 'paid';
end;
$$;

create or replace function public.usdt_confirm_transfer(_order text,_network text,_txid text,_units bigint,_recipient text,_mined timestamptz)
returns boolean language plpgsql security definer set search_path='' as $$
declare o public.orders%rowtype; q private.usdt_quotes%rowtype;
begin
 select * into o from public.orders where id=_order for update;
 if not found then return false; end if;
 select * into q from private.usdt_quotes where order_id=_order for update;
 if not found or _txid is null or _txid !~ '^[a-f0-9]{64}$'
   or q.network is distinct from _network or q.amount_units is distinct from _units
   or q.recipient is distinct from _recipient or _mined is null
   or _mined<date_trunc('second',q.created_at) or _mined>q.expires_at
 then return false; end if;
 if q.verified_at is not null then return q.txid=_txid; end if;
 if (o.status is distinct from 'pending_payment' and not (o.status='closed' and coalesce(o.close_reason,'') in ('timeout_auto','customer_cancel'))) or o.payment_method is distinct from 'usdt'
   or o.amount is distinct from q.amount_cny or o.paid_at is not null then return false; end if;
 update private.usdt_quotes set txid=_txid,verified_at=now() where order_id=_order;
 update public.orders set status='paid_pending_delivery',close_reason=null,closed_from_status=null,payment_status='confirmed',paid_at=_mined,
   confirmed_at=now(),payment_ref=_txid,payment_audit_source='usdt',payment_audit_at=now(),updated_at=now(),
   timeline=coalesce(timeline,'[]'::jsonb)||jsonb_build_object('at',now(),'label','USDT 链上到账已核对')
 where id=_order;
 return true;
exception when unique_violation then return false;
end;
$$;

create or replace function public.usdt_pending_quotes()
returns jsonb language sql security definer set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(pending)),'[]'::jsonb) from (
  select q.* from private.usdt_quotes q join public.orders o on o.id=q.order_id
  where q.verified_at is null and (o.status='pending_payment' or (o.status='closed' and o.close_reason in ('timeout_auto','customer_cancel'))) and q.expires_at>now()-interval '2 hours'
  order by q.created_at desc limit 100
 ) pending
$$;
