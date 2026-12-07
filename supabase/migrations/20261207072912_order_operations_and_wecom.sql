-- Display stock levels are managed by staff. Card allocation still checks actual unused cards.
drop trigger if exists refresh_catalog_stock on public.card_secrets;
alter table public.products alter column stock_level set default 'many';
update public.products set stock_level='many'
where stock_level is null or stock_level not in ('many','few','some');
alter table public.products add constraint products_display_stock_check
  check (stock_level is not null and stock_level in ('many','few','some'));

create table public.order_client_meta (
  order_id text primary key references public.orders(id) on delete cascade,
  ip inet,
  country text,
  region text,
  city text,
  captured_at timestamptz not null default now()
);
alter table public.order_client_meta enable row level security;
revoke all on public.order_client_meta from public,anon,authenticated;
grant select on public.order_client_meta to authenticated;
create policy admin_read_order_client_meta on public.order_client_meta for select to authenticated
  using (public.has_role(auth.uid(),'admin'));

create extension if not exists supabase_vault with schema vault;
create table private.wecom_order_outbox (
  order_id text primary key references public.orders(id) on delete cascade,
  next_attempt_at timestamptz not null default now(),
  attempts integer not null default 0,
  sent_at timestamptz
);
revoke all on private.wecom_order_outbox from public,anon,authenticated;
create index wecom_order_outbox_due on private.wecom_order_outbox(next_attempt_at) where sent_at is null;

create function private.order_operations_timeline() returns trigger
language plpgsql set search_path='' as $$
declare channel_name text;
begin
  if tg_op='INSERT' then
    new.timeline := coalesce(new.timeline,'[]'::jsonb)
      || jsonb_build_object('at',new.created_at,'label','客户提交订单');
  elsif new.payment_method is distinct from old.payment_method then
    channel_name := case new.payment_method
      when 'zpay_alipay1' then '支付宝1'
      when 'zpay_alipay2' then '支付宝2'
      when 'zpay_wechat' then '微信支付' end;
    if channel_name is not null then
      new.timeline := coalesce(new.timeline,'[]'::jsonb)
        || jsonb_build_object('at',now(),'label','客户选择' || channel_name || '，已创建支付单');
    end if;
  end if;
  return new;
end;
$$;
create trigger order_operations_timeline before insert or update of payment_method on public.orders
for each row execute function private.order_operations_timeline();

create function private.queue_new_order_wecom() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into private.wecom_order_outbox(order_id) values(new.id) on conflict do nothing;
  return new;
end;
$$;
create trigger queue_new_order_wecom after insert on public.orders
for each row execute function private.queue_new_order_wecom();

create function private.order_payment_needs_review() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.state='review' and old.state is distinct from new.state then
    update public.orders set timeline=coalesce(timeline,'[]'::jsonb) ||
      jsonb_build_object('at',now(),'label','收款凭证需要人工复核')
    where id=new.order_id;
  end if;
  return new;
end;
$$;
create trigger order_payment_needs_review after update of state on public.zpay_transactions
for each row execute function private.order_payment_needs_review();

create function public.create_order_from_worker(
  _buyer uuid, _id text, _product_id text, _quantity int, _email text, _phone text,
  _lookup_hash text, _note text, _amount numeric, _coupon text,
  _ip inet, _country text, _region text, _city text
) returns table(ok boolean, order_id text, message text, discount numeric, channel_fee numeric)
language plpgsql security definer set search_path='' as $$
declare r record;
begin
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
end;
$$;

create function public.admin_find_orders_by_card(_code text) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare results jsonb;
begin
  if not public.has_role(auth.uid(),'admin') then
    raise exception 'admin access required' using errcode='42501';
  end if;
  if _code is null or length(btrim(_code)) not between 1 and 8192 then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(result),'[]'::jsonb) into results from (
    select o.id,o.contact_email,o.contact_phone,o.amount,o.status,o.payment_method,o.payment_ref,
      o.quantity,o.created_at,o.timeline,o.expires_at,o.product_snapshot->>'title' as title,
      c.used_at,host(m.ip) as ip,m.country,m.region,m.city
    from public.card_secrets c join public.orders o on o.id=c.order_id
    left join public.order_client_meta m on m.order_id=o.id
    where c.code=btrim(_code) and c.status='used'
    order by c.used_at desc nulls last limit 50
  ) result;
  return results;
end;
$$;

create function public.wecom_claim_new_orders(_order_id text default null)
returns table(order_id text, lease int, title text, amount numeric, quantity int, created_at timestamptz, webhook text)
language sql security definer set search_path='' as $$
  with secret as (
    select decrypted_secret as url from vault.decrypted_secrets
    where name='wecom_order_webhook' limit 1
  ), due as (
    select q.order_id from private.wecom_order_outbox q
    where q.sent_at is null and q.next_attempt_at<=now()
      and (_order_id is null or q.order_id=_order_id) and exists(select 1 from secret)
    order by q.next_attempt_at,q.order_id limit 5 for update skip locked
  ), claimed as (
    update private.wecom_order_outbox q set attempts=attempts+1,next_attempt_at=now()+interval '2 minutes'
    from due where q.order_id=due.order_id returning q.order_id,q.attempts
  )
  select o.id,claimed.attempts,o.product_snapshot->>'title',o.amount,o.quantity,o.created_at,secret.url
  from claimed join public.orders o on o.id=claimed.order_id cross join secret;
$$;

create function public.wecom_complete_order(_order_id text,_lease int,_delivered boolean) returns void
language sql security definer set search_path='' as $$
  update private.wecom_order_outbox
  set sent_at=case when _delivered then now() end,
      next_attempt_at=now()+make_interval(secs=>least(3600,30*power(2,least(attempts,7))))
  where order_id=_order_id and attempts=_lease and sent_at is null;
$$;

revoke execute on function private.order_operations_timeline(),private.queue_new_order_wecom(),
  private.order_payment_needs_review() from public,anon,authenticated;
revoke execute on function public.create_order_from_worker(uuid,text,text,int,text,text,text,text,numeric,text,inet,text,text,text),
  public.wecom_claim_new_orders(text),public.wecom_complete_order(text,int,boolean) from public,anon,authenticated;
grant execute on function public.create_order_from_worker(uuid,text,text,int,text,text,text,text,numeric,text,inet,text,text,text),
  public.wecom_claim_new_orders(text),public.wecom_complete_order(text,int,boolean) to service_role;
revoke execute on function public.admin_find_orders_by_card(text) from public,anon;
grant execute on function public.admin_find_orders_by_card(text) to authenticated;

create or replace function public.order_create(
  _id text, _product_id text, _product_snapshot jsonb, _quantity integer,
  _contact_email text, _contact_phone text, _lookup_password_hash text,
  _note text, _amount numeric, _coupon_code text default null,
  _challenge_id text default null, _challenge_answer text default null,
  _payment_method text default null, _is_recharge boolean default false
) returns table(ok boolean,order_id text,message text,discount numeric,channel_fee numeric)
language plpgsql security definer set search_path = '' as $$
declare
  p public.products%rowtype;
  due numeric;
  email text := nullif(lower(btrim(_contact_email)), '');
  phone text := nullif(public.normalize_contact('phone', _contact_phone), '');
  rule jsonb;
  cap int := 8;
  age_seconds int := 300;
  recent int;
begin
  if _id is null or _id !~ '^ZH[0-9]{8}[A-Z0-9]{6}$'
    or _quantity is null or _quantity not between 1 and 10
    or _lookup_password_hash is null or _lookup_password_hash !~ '^[a-f0-9]{64}$'
    or (email is null and phone is null) or length(email)>254 or length(phone)>30
    or _is_recharge or _coupon_code is not null or _payment_method is not null then
    return query select false,null::text,'请检查下单信息',0::numeric,0::numeric;
    return;
  end if;
  select * into p from public.products where id=_product_id and is_active and delivery_method='auto' and price>0;
  if not found then
    return query select false,null::text,'商品不可售',0::numeric,0::numeric;
    return;
  end if;
  due := p.price*_quantity;
  if _amount is distinct from due then
    return query select false,null::text,'商品金额已更新，请刷新后重试',0::numeric,0::numeric;
    return;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(coalesce(email, phone),0));
  if exists (select 1 from public.blocked_customers b where b.is_active
      and ((b.contact_type='email' and b.contact_value=email) or (b.contact_type='phone' and b.contact_value=phone))) then
    return query select false,null::text,'您暂时无法下单，请联系商家',0::numeric,0::numeric;
    return;
  end if;
  select value into rule from public.site_settings where key='captcha';
  if (rule->>'max_orders') ~ '^[0-9]{1,3}$' then cap := least(100,(rule->>'max_orders')::int); end if;
  if (rule->>'cap_window_seconds') ~ '^[0-9]{1,4}$' then
    age_seconds := greatest(1,least(3600,(rule->>'cap_window_seconds')::int *
      case when rule->>'cap_window_unit'='minutes' then 60 else 1 end));
  end if;
  if not exists (select 1 from public.rate_limit_whitelist w where w.is_active
      and ((w.contact_type='email' and w.contact_value=email) or (w.contact_type='phone' and w.contact_value=phone))) then
    select count(*) into recent from public.orders
      where created_at>now()-make_interval(secs=>age_seconds)
      and ((email is not null and contact_email=email)
        or (phone is not null and public.normalize_contact('phone',contact_phone)=phone));
    if recent>=cap then
      insert into public.rate_limit_blocks(contact_type,contact_value,user_id,window_seconds,max_orders,recent_count)
        values (case when email is null then 'phone' else 'email' end,coalesce(email,phone),auth.uid(),age_seconds,cap,recent);
      return query select false,null::text,'下单频繁，请稍后再试',0::numeric,0::numeric;
      return;
    end if;
  end if;
  insert into public.orders(id,user_id,product_id,product_snapshot,quantity,contact_email,contact_phone,
    lookup_password_hash,note,amount,goods_amount,expires_at)
  values (_id,auth.uid(),p.id,jsonb_build_object('title',p.title,'price',p.price,'subtitle',p.subtitle,'redeem_url',p.redeem_url),
    _quantity,email,nullif(btrim(_contact_phone),''),_lookup_password_hash,left(_note,1000),due,due,now()+interval '30 minutes');
  return query select true,_id,null::text,0::numeric,0::numeric;
exception when unique_violation then
  return query select false,null::text,'订单号重复，请重试',0::numeric,0::numeric;
end;
$$;
