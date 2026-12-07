alter table public.zpay_transactions drop constraint zpay_transactions_provider_order_no_check;
alter table public.zpay_transactions add constraint zpay_transactions_provider_order_no_check
  check (provider_order_no ~ '^([0-9]{32}|ZH[0-9]{8}[A-Z0-9]{6})$');

alter table public.products add column fulfillment_mode text not null default 'card' check (fulfillment_mode in ('card','text'));
alter table public.products add column email_delivery boolean not null default false;
alter table public.orders add column delivery_text text;
create table private.product_delivery_text (
  product_id text primary key references public.products(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 6000)
);
create table private.order_delivery_config (
  order_id text primary key references public.orders(id) on delete cascade,
  text_to_deliver text,
  email_delivery boolean not null
);
revoke all on private.product_delivery_text,private.order_delivery_config from public,anon,authenticated;

create function public.admin_product_delivery(_product_id text) returns text
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.has_role(auth.uid(),'admin') then raise exception 'admin required' using errcode='42501'; end if;
  return (select body from private.product_delivery_text where product_id=_product_id);
end;
$$;
create function public.admin_set_product_delivery(_product_id text,_mode text,_body text,_email boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
  if not public.has_role(auth.uid(),'admin') then raise exception 'admin required' using errcode='42501'; end if;
  if _mode is null or _mode not in ('card','text') or length(coalesce(_body,''))>6000
    or (_mode='text' and nullif(btrim(_body),'') is null) then raise exception '请填写有效交付文本'; end if;
  update public.products set fulfillment_mode=_mode,email_delivery=coalesce(_email,false) where id=_product_id;
  if not found then raise exception '商品不存在'; end if;
  if nullif(btrim(_body),'') is not null then
    insert into private.product_delivery_text values(_product_id,btrim(_body))
      on conflict(product_id) do update set body=excluded.body;
  end if;
end;
$$;
revoke execute on function public.admin_product_delivery(text),public.admin_set_product_delivery(text,text,text,boolean) from public,anon;
grant execute on function public.admin_product_delivery(text),public.admin_set_product_delivery(text,text,text,boolean) to authenticated;

create function private.snapshot_order_delivery() returns trigger
language plpgsql security definer set search_path='' as $$
declare mode text; send_email boolean; body text;
begin
  select p.fulfillment_mode,p.email_delivery into mode,send_email from public.products p where p.id=new.product_id for share;
  if mode is null then return new; end if;
  if send_email and coalesce(new.contact_email,'') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception using errcode='ZP001', message='此商品需要有效的收件邮箱';
  end if;
  if mode='text' then
    select t.body into body from private.product_delivery_text t where t.product_id=new.product_id;
    if body is null then raise exception using errcode='ZP002', message='商品交付内容尚未配置'; end if;
  end if;
  insert into private.order_delivery_config values(new.id,body,send_email);
  return new;
end;
$$;
create trigger snapshot_order_delivery after insert on public.orders for each row execute function private.snapshot_order_delivery();
revoke execute on function private.snapshot_order_delivery() from public,anon,authenticated;

create table private.delivery_email_outbox (
  order_id text primary key references public.orders(id) on delete cascade,
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  sent_at timestamptz
);
revoke all on private.delivery_email_outbox from public,anon,authenticated;
create index delivery_email_due on private.delivery_email_outbox(next_attempt_at) where sent_at is null;
create function private.queue_delivery_email() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.status='completed' and old.status is distinct from new.status and new.contact_email is not null
    and (new.delivery_text is not null or new.card_secret is not null)
    and exists(select 1 from private.order_delivery_config where order_id=new.id and email_delivery)
  then insert into private.delivery_email_outbox(order_id) values(new.id) on conflict do nothing; end if;
  return new;
end;
$$;
create trigger queue_delivery_email after update of status on public.orders for each row execute function private.queue_delivery_email();
revoke execute on function private.queue_delivery_email() from public,anon,authenticated;

create function public.claim_delivery_emails() returns table(order_id text,lease integer,recipient text,title text,body text,redeem_url text)
language sql security definer set search_path='' as $$
 with due as (
   select q.order_id from private.delivery_email_outbox q
   where q.sent_at is null and q.next_attempt_at<=now()
   order by q.next_attempt_at,q.order_id limit 5 for update skip locked
 ), claimed as (
   update private.delivery_email_outbox q set next_attempt_at=now()+interval '2 minutes',attempts=q.attempts+1
   from due where q.order_id=due.order_id returning q.order_id,q.attempts
 )
 select o.id,c.attempts,o.contact_email,o.product_snapshot->>'title',
   coalesce(o.delivery_text,o.card_secret),case when o.delivery_text is null then o.product_snapshot->>'redeem_url' end
 from claimed c join public.orders o on o.id=c.order_id;
$$;
create function public.complete_delivery_email(_order_id text,_lease integer,_sent boolean) returns void
language sql security definer set search_path='' as $$
 update private.delivery_email_outbox
 set sent_at=case when _sent then now() end,
     next_attempt_at=now()+make_interval(secs=>least(3600,30*power(2,least(attempts,7))))
 where order_id=_order_id and attempts=_lease and sent_at is null;
$$;
revoke execute on function public.claim_delivery_emails(),public.complete_delivery_email(text,integer,boolean) from public,anon,authenticated;
grant execute on function public.claim_delivery_emails(),public.complete_delivery_email(text,integer,boolean) to service_role;
CREATE OR REPLACE FUNCTION public.zpay_start_hosted_checkout(_order_id text, _channel text, _user_id uuid, _lookup_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  o public.orders%rowtype;
  t public.zpay_transactions%rowtype;
  method text;
  rate numeric := 4.6;
  billing jsonb;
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

  if o.is_recharge then
    payment_name := '智核商城余额充值';
  else
    select left(regexp_replace(title, '[&=[:cntrl:]]', ' ', 'g'), 100)
      into payment_name from public.products where id = o.product_id;
    if nullif(btrim(payment_name),'') is null then return jsonb_build_object('error', 'ORDER_UNAVAILABLE'); end if;
  end if;

  select * into t from public.zpay_transactions where order_id = o.id
    order by created_at desc, provider_order_no desc limit 1;
  if found then
    if t.state = 'created' and t.channel = _channel and o.payment_method = method and t.amount = o.amount then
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

  if _channel in ('alipay1','alipay2') then
    select value into billing from public.site_settings where key = 'billing';
    if coalesce(billing->>'alipay_fee_rate','') ~ '^[0-9]{1,2}(\.[0-9]{1,8})?$' then
      rate := (billing->>'alipay_fee_rate')::numeric;
      if rate > 20 then rate := 4.6; end if;
    end if;
    if billing->>'fee_enabled' is distinct from 'false' then fee := round(base * rate / 100, 2); end if;
  end if;

  provider_no := o.id;
  insert into public.zpay_transactions(provider_order_no, order_id, channel, amount)
    values (provider_no, o.id, _channel, base + fee);
  update public.orders set payment_method = method, channel_fee = fee, amount = base + fee, updated_at = now()
    where id = o.id;
  return jsonb_build_object('provider_order_no', provider_no, 'channel', _channel, 'amount', base + fee, 'name', payment_name);
end;
$function$;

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
    'amount',o.amount,'status',o.status,'card_secret',case when o.status='completed' then o.card_secret end,
    'delivery_text',case when o.status='completed' then o.delivery_text end,'timeline',o.timeline,'created_at',o.created_at,'expires_at',o.expires_at,'close_reason',o.close_reason);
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

create function public.admin_save_product_delivery(_id text,_payload jsonb,_create boolean,_mode text,_body text,_email boolean)
returns void language plpgsql security definer set search_path='' as $$
declare p public.products%rowtype;
begin
  if not public.has_role(auth.uid(),'admin') then raise exception 'admin required' using errcode='42501'; end if;
  p := jsonb_populate_record(null::public.products,_payload);
  if _create then
    insert into public.products(id,category_slug,badge,title,subtitle,price,original_price,cover_url,redeem_url,stock_level,sold_base,tips_title,tips_body,risk_title,risk_body,official_title,official_body,support_title,support_body,faq,payment_methods,is_active,is_hot,sort_order,commission,updated_at)
    values(_id,p.category_slug,p.badge,p.title,p.subtitle,p.price,p.original_price,p.cover_url,p.redeem_url,p.stock_level,p.sold_base,p.tips_title,p.tips_body,p.risk_title,p.risk_body,p.official_title,p.official_body,p.support_title,p.support_body,p.faq,p.payment_methods,p.is_active,p.is_hot,p.sort_order,p.commission,p.updated_at);
  else
    update public.products set (category_slug,badge,title,subtitle,price,original_price,cover_url,redeem_url,stock_level,sold_base,tips_title,tips_body,risk_title,risk_body,official_title,official_body,support_title,support_body,faq,payment_methods,is_active,is_hot,sort_order,commission,updated_at) =
      (p.category_slug,p.badge,p.title,p.subtitle,p.price,p.original_price,p.cover_url,p.redeem_url,p.stock_level,p.sold_base,p.tips_title,p.tips_body,p.risk_title,p.risk_body,p.official_title,p.official_body,p.support_title,p.support_body,p.faq,p.payment_methods,p.is_active,p.is_hot,p.sort_order,p.commission,p.updated_at)
    where id=_id;
  end if;
  perform public.admin_set_product_delivery(_id,_mode,_body,_email);
end;
$$;
revoke execute on function public.admin_save_product_delivery(text,jsonb,boolean,text,text,boolean) from public,anon;
grant execute on function public.admin_save_product_delivery(text,jsonb,boolean,text,text,boolean) to authenticated;
