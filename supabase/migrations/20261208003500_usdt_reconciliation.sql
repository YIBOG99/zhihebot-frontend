create table private.usdt_quotes (
 order_id text primary key references public.orders(id),
 network text not null check (network in ('polygon','tron')),
 amount_cny numeric not null,
 amount_units bigint not null check (amount_units>0),
 cny_rate numeric not null check (cny_rate between 1 and 20),
 recipient text not null,
 created_at timestamptz not null default now(),
 expires_at timestamptz not null,
 txid text,
 verified_at timestamptz,
 unique(network,amount_units),
 unique(network,txid)
);
create index usdt_quotes_pending_idx on private.usdt_quotes(expires_at) where verified_at is null;
revoke all on private.usdt_quotes from public,anon,authenticated;

create function public.usdt_open_quote(_order text,_network text,_buyer uuid,_hash text,_rate numeric,_recipient text)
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

create function public.usdt_pending_quotes()
returns jsonb language sql security definer set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(pending)),'[]'::jsonb) from (
  select q.* from private.usdt_quotes q join public.orders o on o.id=q.order_id
  where q.verified_at is null and o.status='pending_payment' and q.expires_at>now()-interval '2 hours'
  order by q.created_at desc limit 100
 ) pending
$$;

create function public.usdt_confirm_transfer(_order text,_network text,_txid text,_units bigint,_recipient text,_mined timestamptz)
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
 if o.status is distinct from 'pending_payment' or o.payment_method is distinct from 'usdt'
   or o.amount is distinct from q.amount_cny or o.paid_at is not null then return false; end if;
 update private.usdt_quotes set txid=_txid,verified_at=now() where order_id=_order;
 update public.orders set status='paid_pending_delivery',payment_status='confirmed',paid_at=_mined,
   confirmed_at=now(),payment_ref=_txid,payment_audit_source='usdt',payment_audit_at=now(),updated_at=now(),
   timeline=coalesce(timeline,'[]'::jsonb)||jsonb_build_object('at',now(),'label','USDT 链上到账已核对')
 where id=_order;
 return true;
exception when unique_violation then return false;
end;
$$;
revoke all on function public.usdt_open_quote(text,text,uuid,text,numeric,text),
 public.usdt_pending_quotes(),public.usdt_confirm_transfer(text,text,text,bigint,text,timestamptz) from public,anon,authenticated;
grant execute on function public.usdt_open_quote(text,text,uuid,text,numeric,text),
 public.usdt_pending_quotes(),public.usdt_confirm_transfer(text,text,text,bigint,text,timestamptz) to service_role;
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
    )) or exists (
      select 1 from public.zpay_transactions t where t.order_id=new.id and t.state in ('paid','settled')
        and t.paid_at is not null and t.provider_trade_no=new.payment_ref and t.amount=new.amount
        and new.payment_method='zpay_'||t.channel
    )
  ) then return new; end if;
  raise exception '缺少已核验的付款流水，已拦截交付' using errcode='23514';
end;
$$;

create or replace function public.order_confirm_payment(_order_id text)
returns table(ok boolean, message text) language plpgsql security definer set search_path='' as $$
declare
 o public.orders%rowtype;
 provider_no text;
 result text;
 ids uuid[];
 codes text;
 body text;
begin
 if not public.has_role(auth.uid(),'admin') then raise exception 'admin access required' using errcode='42501'; end if;
 if not exists(select 1 from private.usdt_quotes where order_id=_order_id) then
  select provider_order_no into provider_no from public.zpay_transactions
    where order_id=_order_id and state in ('paid','settled');
  if not found then return query select false,'此订单尚未收到 ZPAY 的已付款确认'; return; end if;
  result:=public.zpay_fulfill_verified_checkout(provider_no);
  return query select result='settled', case result when 'settled' then '订单已完成发货'
    when 'stock_pending' then '卡密库存不足，补货后会自动重试' else '当前订单需核对付款记录' end;
  return;
 end if;
 select * into o from public.orders where id=_order_id for update;
 if o.status='completed' then return query select true,'订单已完成发货'; return; end if;
 if o.status is distinct from 'paid_pending_delivery' or o.payment_status is distinct from 'confirmed'
   or not exists(select 1 from private.usdt_quotes q where q.order_id=o.id and q.verified_at is not null
      and q.txid=o.payment_ref and q.amount_cny=o.amount)
 then return query select false,'此订单尚未完成 USDT 链上核账'; return; end if;
 select text_to_deliver into body from private.order_delivery_config where order_id=o.id;
 if body is null then
  select array_agg(c.id),string_agg(c.code,E'\n' order by c.created_at,c.id) into ids,codes
  from (select id,code,created_at from public.card_secrets where product_id=o.product_id
   and status='unused' and order_id is null order by created_at,id limit o.quantity for update skip locked) c;
  if coalesce(cardinality(ids),0)<>o.quantity then return query select false,'卡密库存不足，补货后请重试'; return; end if;
  update public.card_secrets set status='used',order_id=o.id,used_at=now() where id=any(ids);
 end if;
 update public.orders set status='completed',card_secret=codes,delivery_text=body,updated_at=now(),
   timeline=coalesce(timeline,'[]'::jsonb)||jsonb_build_object('at',now(),'label','管理员交付 USDT 订单') where id=o.id;
 return query select true,'订单已完成发货';
end;
$$;
create or replace function public.order_customer_cancel(_order_id text) returns text
language plpgsql security definer set search_path='' as $$
declare o public.orders%rowtype; viewer uuid := auth.uid();
begin
  if viewer is null then return '请先登录'; end if;
  select * into o from public.orders where id=_order_id and user_id=viewer for update;
  if not found then return '订单不存在'; end if;
  if o.status='closed' and o.close_reason='customer_cancel' then return null; end if;
  if o.paid_at is not null or o.payment_ref is not null or o.payment_status='confirmed' or o.card_secret is not null
    or o.payment_method='usdt' or exists(select 1 from public.zpay_transactions where order_id=o.id) then
    return '订单已进入支付流程，请先查看付款结果。';
  end if;
  if o.status is distinct from 'pending_payment' then return '当前订单状态无法取消，请刷新后查看。'; end if;
  update public.orders set status='closed',payment_status='cancelled',close_reason='customer_cancel',updated_at=now(),
    timeline=coalesce(timeline,'[]'::jsonb)||jsonb_build_array(jsonb_build_object('at',now(),'label','客户取消订单'))
    where id=o.id;
  return null;
end;
$$;

-- Offer the new channel on existing storefront products. Per-product settings remain editable.
update public.products
set payment_methods=coalesce(payment_methods,'[]'::jsonb)||'["usdt"]'::jsonb
where is_active and coalesce(jsonb_typeof(payment_methods),'array')='array'
 and not coalesce(payment_methods ? 'usdt',false);
