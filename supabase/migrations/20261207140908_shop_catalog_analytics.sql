alter table public.products add column detail_images jsonb not null default '{}'::jsonb
  check (jsonb_typeof(detail_images)='object');

create function public.admin_save_product_catalog(
  _id text, _payload jsonb, _create boolean, _mode text, _body text, _email boolean, _children text[]
) returns void language plpgsql security definer set search_path='' as $$
begin
  if not coalesce(public.has_role(auth.uid(),'admin'),false) then
    raise exception '需要管理员权限' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(7361241);
  if _children is not null and (
    _id=any(_children)
    or (cardinality(_children)>0 and exists(select 1 from public.products where id=_id and parent_code is not null))
    or exists(
      select 1 from unnest(_children) as child(id)
      left join public.products p on p.id=child.id
      where p.id is null or (p.parent_code is not null and p.parent_code<>_id)
        or exists(select 1 from public.products c where c.parent_code=child.id)
    )
  ) then raise exception '规格关系已变化，请刷新后选择未分组且没有子规格的商品'; end if;

  perform public.admin_save_product_delivery(_id,_payload,_create,_mode,_body,_email);
  update public.products set detail_images=coalesce(_payload->'detail_images','{}'::jsonb) where id=_id;
  if _children is not null then
    update public.products set parent_code=null where parent_code=_id and not (id=any(_children));
    update public.products set parent_code=_id where id=any(_children) and parent_code is distinct from _id;
  end if;
end;
$$;
revoke all on function public.admin_save_product_catalog(text,jsonb,boolean,text,text,boolean,text[]) from public,anon,authenticated;
grant execute on function public.admin_save_product_catalog(text,jsonb,boolean,text,text,boolean,text[]) to authenticated;

create or replace function public.admin_suspect_buyers(_threshold integer default 5)
returns table(contact_type text,contact_value text,display_value text,total_orders bigint,
  paid_orders bigint,unpaid_orders bigint,last_order_at timestamptz)
language sql stable security definer set search_path='' as $$
  with records as (
    select o.created_at,o.user_id,lower(nullif(btrim(o.contact_email),'')) as email,
      nullif(regexp_replace(coalesce(o.contact_phone,''),'[^0-9+]','','g'),'') as phone,
      coalesce(o.payment_status='confirmed' or o.paid_at is not null,false) as paid
    from public.orders o
    where o.is_recharge is not true and (select public.has_role(auth.uid(),'admin'))
  ), identities as (
    select r.*,v.kind,v.identifier from records r cross join lateral
      (values ('email',r.email), ('phone',r.phone), ('user',r.user_id::text)) v(kind,identifier)
    where v.identifier is not null
  )
  select i.kind,i.identifier,i.identifier,count(*),0::bigint,count(*),max(i.created_at)
  from identities i
  group by i.kind,i.identifier
  having count(*)>greatest(coalesce(_threshold,5),1) and not bool_or(i.paid)
    and not bool_or(exists (
      select 1 from records r where r.paid
      and (r.email=i.email or r.phone=i.phone or r.user_id=i.user_id)
    ))
  order by count(*) desc,max(i.created_at) desc;
$$;
revoke all on function public.admin_suspect_buyers(integer) from public,anon,authenticated;
grant execute on function public.admin_suspect_buyers(integer) to authenticated;

create function public.admin_store_report(_start date,_end date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  start_at timestamptz;
  end_at timestamptz;
begin
  if not coalesce(public.has_role(auth.uid(),'admin'),false) then
    raise exception '需要管理员权限' using errcode='42501';
  end if;
  if _start is null or _end is null or _end-_start not between 0 and 365 then
    raise exception '请选择不超过 366 天的日期区间';
  end if;
  start_at := _start::timestamp at time zone 'Asia/Shanghai';
  end_at := (_end+1)::timestamp at time zone 'Asia/Shanghai';
  return (
    with paid as (
      select (coalesce(o.paid_at,o.confirmed_at,o.created_at) at time zone 'Asia/Shanghai')::date as day,
        o.amount,coalesce(o.payment_method,'unknown') as channel
      from public.orders o
      where o.is_recharge is not true and (o.payment_status='confirmed' or o.paid_at is not null)
        and coalesce(o.paid_at,o.confirmed_at,o.created_at)>=start_at
        and coalesce(o.paid_at,o.confirmed_at,o.created_at)<end_at
    ), visitors as (
      select v.day,count(*) as visits from public.daily_visitors v
      where v.day between _start and _end group by v.day
    ), revenue as (
      select p.day,sum(p.amount) as amount from paid p group by p.day
    ), days as (
      select _start+n as day from generate_series(0,_end-_start) n
    ), channels as (
      select p.channel,count(*) as orders,sum(p.amount) as amount from paid p group by p.channel
    )
    select jsonb_build_object(
      'days',(select jsonb_agg(jsonb_build_object('day',d.day,'visits',coalesce(v.visits,0),'amount',coalesce(r.amount,0)) order by d.day)
       from days d left join visitors v using(day) left join revenue r using(day)),
      'channels',(select coalesce(jsonb_agg(to_jsonb(c) order by c.orders desc,c.channel),'[]'::jsonb) from channels c)
    )
  );
end;
$$;
revoke all on function public.admin_store_report(date,date) from public,anon,authenticated;
grant execute on function public.admin_store_report(date,date) to authenticated;
create or replace function public.store_public_metrics() returns jsonb
language sql stable security definer set search_path = ''
as $$
  with order_totals as (
    select product_id, sum(quantity) as units,
      count(*) filter (where payment_status='confirmed' or paid_at is not null) as paid
    from public.orders where is_recharge is not true group by product_id
  )
  select jsonb_build_object(
    'active_products', (select count(*) from public.products where is_active and parent_code is null),
    'display_sales_base', (select coalesce(sum(sold_base),0) from public.products),
    'completed_orders', (select coalesce(sum(paid),0) from order_totals),
    'product_sales', (
      select coalesce(jsonb_object_agg(p.id,coalesce(t.units,0)),'{}'::jsonb)
      from public.products p left join order_totals t on t.product_id=p.id where p.is_active
    )
  );
$$;
