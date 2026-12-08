create or replace function public.zpay_guard_inflight_order() returns trigger
language plpgsql set search_path = ''
as $$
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
