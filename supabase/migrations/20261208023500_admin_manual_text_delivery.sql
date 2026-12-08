alter table public.zpay_transactions add column last_check_result text;
create function public.zpay_save_check_result(_provider_order_no text,_result text)
returns void language sql set search_path='' as $$
 update public.zpay_transactions set last_check_result=left(_result,64)
 where provider_order_no=_provider_order_no;
$$;
revoke all on function public.zpay_save_check_result(text,text) from public,anon,authenticated;
grant execute on function public.zpay_save_check_result(text,text) to service_role;

create table private.admin_payment_evidence (
 order_id text primary key references public.orders(id),
 payment_method text not null,
 payment_ref text not null check (length(payment_ref) between 6 and 128),
 amount numeric not null check (amount>0),
 actor uuid not null,
 checked_at timestamptz not null default now(),
 unique (payment_method,payment_ref)
);
revoke all on private.admin_payment_evidence from public,anon,authenticated;

create function public.admin_manual_paid_text_delivery(_order_id text,_body text,_reference text,_amount numeric)
returns void language plpgsql security definer set search_path='' as $$
declare o public.orders%rowtype; t public.zpay_transactions%rowtype; actor uuid:=auth.uid();
begin
 if not public.has_role(actor,'admin') then raise exception '需要管理员权限' using errcode='42501'; end if;
 if coalesce(length(btrim(_body)),0) not between 1 and 6000 then raise exception '发货文本须为 1–6000 字'; end if;
 if coalesce(length(btrim(_reference)),0) not between 6 and 128 or _amount is null then
  raise exception '请输入商户后台的收款流水号及实收金额'; end if;
 select * into t from public.zpay_transactions where order_id=_order_id for update;
 select * into o from public.orders where id=_order_id for update;
 if not found then raise exception '订单不存在'; end if;
 if o.status='completed' and o.payment_audit_source='admin_verified'
   and o.payment_ref=btrim(_reference) and o.amount=_amount and o.delivery_text=btrim(_body) then return; end if;
 if o.status not in ('pending_payment','pay_processing') or o.payment_status is distinct from 'pending'
   or o.is_recharge or o.card_secret is not null or o.delivery_text is not null or o.paid_at is not null
   or o.payment_ref is not null or o.amount is distinct from _amount
   or o.payment_method is null or o.payment_method in ('balance','usdt')
   or (t.order_id is not null and t.state is distinct from 'created')
 then raise exception '订单状态或实收金额有变化，请刷新后核对'; end if;
 perform pg_advisory_xact_lock(hashtextextended(btrim(_reference),30016));
 if exists(select 1 from public.zpay_transactions where provider_trade_no=btrim(_reference) and order_id<>_order_id)
   or exists(select 1 from private.admin_payment_evidence where payment_ref=btrim(_reference))
 then raise exception '该收款流水号已经用于另一笔订单'; end if;
 insert into private.admin_payment_evidence(order_id,payment_method,payment_ref,amount,actor)
 values(o.id,o.payment_method,btrim(_reference),_amount,actor);
 update public.orders set status='completed',payment_status='confirmed',payment_ref=btrim(_reference),
  paid_at=now(),confirmed_at=now(),payment_audit_source='admin_verified',payment_audit_at=now(),updated_at=now(),
  delivery_text=btrim(_body),timeline=coalesce(timeline,'[]'::jsonb)||jsonb_build_array(
   jsonb_build_object('at',now(),'label','管理员核实到账并文本发货'))
 where id=o.id;
end;
$$;
revoke all on function public.admin_manual_paid_text_delivery(text,text,text,numeric) from public,anon,authenticated;
grant execute on function public.admin_manual_paid_text_delivery(text,text,text,numeric) to authenticated;

create or replace function public.zpay_guard_inflight_order() returns trigger
language plpgsql set search_path = ''
as $$
begin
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

create or replace function private.require_order_payment_evidence()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.status is distinct from 'completed' then return new; end if;
  if tg_op='UPDATE' and old.status='completed' and old.card_secret is not distinct from new.card_secret
    and old.delivery_text is not distinct from new.delivery_text then return new; end if;
  if new.payment_status='confirmed' and new.paid_at is not null and (
    (new.payment_method='balance' and exists (
      select 1 from public.wallet_transactions w where w.order_id=new.id and w.user_id=new.user_id
        and w.kind='spend' and w.amount=-new.amount
    )) or (new.payment_method='usdt' and exists (
      select 1 from private.usdt_quotes q where q.order_id=new.id and q.verified_at is not null
        and q.txid=new.payment_ref and q.amount_cny=new.amount
    )) or (new.payment_audit_source='admin_verified' and exists (
      select 1 from private.admin_payment_evidence e where e.order_id=new.id and e.amount=new.amount
        and e.payment_ref=new.payment_ref and e.payment_method=new.payment_method
    )) or exists (
      select 1 from public.zpay_transactions t where t.order_id=new.id and t.state in ('paid','settled')
        and t.paid_at is not null and t.provider_trade_no=new.payment_ref and t.amount=new.amount
        and new.payment_method='zpay_'||t.channel
    )
  ) then return new; end if;
  raise exception '缺少已核验的付款流水，已拦截交付' using errcode='23514';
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
  if o.status is distinct from 'pending_payment' or o.payment_method is distinct from method or o.amount is distinct from t.amount then
    update public.zpay_transactions set state='review',provider_trade_no=_trade_no,paid_at=now()
      where provider_order_no=t.provider_order_no;
    return 'review';
  end if;
  update public.orders set status='paid_pending_delivery',payment_ref=_trade_no,paid_at=now(),
    payment_status='confirmed',confirmed_at=now(),payment_audit_source='zpay',payment_audit_at=now(),updated_at=now(),
    timeline=coalesce(timeline,'[]'::jsonb)||jsonb_build_object('at',now(),'label','ZPAY 自动核账成功')
    where id=o.id;
  update public.zpay_transactions set state='paid',provider_trade_no=_trade_no,paid_at=now()
    where provider_order_no=t.provider_order_no;
  return 'paid';
end;
$$;
