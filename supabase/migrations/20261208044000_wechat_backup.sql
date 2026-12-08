create function public.worker_open_wechat_backup(_order_id text, _buyer uuid, _hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o public.orders%rowtype; qr text;
begin
  select * into o from public.orders where id=_order_id for update;
  if not found or not coalesce((o.user_id is not null and o.user_id=_buyer) or
    (o.user_id is null and _hash ~ '^[a-f0-9]{64}$' and o.lookup_password_hash=_hash
      and (o.lookup_locked_until is null or o.lookup_locked_until<=now())),false)
    or o.is_recharge is true or o.status is distinct from 'pending_payment'
    or o.payment_status is distinct from 'pending' or o.paid_at is not null or o.payment_ref is not null
    or o.confirmed_at is not null or o.card_secret is not null or o.delivery_text is not null
    or o.expires_at is null or o.expires_at<=now() or o.amount is null or o.amount<=0
    or o.goods_amount is distinct from o.amount or coalesce(o.channel_fee,0)<>0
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
    update public.orders set payment_method='wechat_backup',updated_at=now() where id=o.id;
  end if;
  return jsonb_build_object('qrUrl',qr,'amount',o.amount);
end;
$$;
revoke all on function public.worker_open_wechat_backup(text,uuid,text) from public,anon,authenticated;
grant execute on function public.worker_open_wechat_backup(text,uuid,text) to service_role;

create or replace function public.admin_manual_paid_text_delivery(_order_id text,_body text,_reference text,_amount numeric)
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
 if not coalesce((o.status in ('pending_payment','pay_processing') and o.payment_status='pending')
     or (o.payment_method='wechat_backup' and o.status='closed' and o.close_reason='timeout_auto' and o.payment_status='cancelled'),false)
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
  paid_at=now(),confirmed_at=now(),close_reason=null,closed_from_status=null,payment_audit_source='admin_verified',payment_audit_at=now(),updated_at=now(),
  delivery_text=btrim(_body),timeline=coalesce(timeline,'[]'::jsonb)||jsonb_build_array(
   jsonb_build_object('at',now(),'label','管理员核实到账并文本发货'))
 where id=o.id;
end;
$$;
