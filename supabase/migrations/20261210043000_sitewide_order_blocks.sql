create table private.site_block_keys (
  source_order text not null,
  kind text not null check(kind in ('account','email','phone','ip','device')),
  value text not null,
  actor uuid not null,
  primary key(source_order,kind,value)
);
create index site_block_match on private.site_block_keys(kind,value);
alter table private.site_block_keys enable row level security;
revoke all on private.site_block_keys from public,anon,authenticated;

create function public.admin_site_block(_order text,_action text) returns integer
language plpgsql security definer set search_path='' as $$
declare buyer uuid; affected integer;
begin
  if not coalesce(public.has_role(auth.uid(),'admin'),false) then raise exception '仅管理员可操作'; end if;
  perform pg_advisory_xact_lock(hashtextextended(_order,983));
  if _action='release' then
    delete from private.site_block_keys where source_order=_order;
    get diagnostics affected=row_count;
    return affected;
  end if;
  if _action is distinct from 'block' then raise exception '操作无效'; end if;
  select user_id into buyer from public.orders where id=_order;
  if not found then raise exception '订单不存在'; end if;
  if buyer is not null and public.has_role(buyer,'admin') then raise exception '此订单属于管理员'; end if;
  insert into private.site_block_keys
  select distinct _order,k.kind,k.value,auth.uid() from public.orders o
  left join public.order_client_meta m on m.order_id=o.id
  left join public.store_order_devices d on d.order_id=o.id
  left join auth.users u on u.id=o.user_id
  cross join lateral (values ('email',public.normalize_contact('email',o.contact_email)),
    ('phone',public.normalize_contact('phone',o.contact_phone)),('account',o.user_id::text),
    ('email',public.normalize_contact('email',u.email)),('phone',public.normalize_contact('phone',u.phone)),
    ('ip',host(m.ip)),('device',d.device_hash)) k(kind,value)
  where (o.id=_order or o.user_id=buyer) and nullif(k.value,'') is not null
  on conflict do nothing;
  select count(*) into affected from private.site_block_keys where source_order=_order;
  return affected;
end $$;
create function public.admin_site_block_list() returns table(order_id text,identifiers bigint)
language plpgsql stable security definer set search_path='' as $$
begin
  if not coalesce(public.has_role(auth.uid(),'admin'),false) then raise exception '仅管理员可操作'; end if;
  return query select source_order,count(*) from private.site_block_keys group by source_order order by source_order desc;
end $$;
revoke all on function public.admin_site_block(text,text),public.admin_site_block_list() from public,anon;
grant execute on function public.admin_site_block(text,text),public.admin_site_block_list() to authenticated;

create function public.worker_site_denied(_ip inet,_device text,_buyer uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from private.site_block_keys where (kind,value) in
    (('ip',host(_ip)),('device',_device),('account',_buyer::text)))
    or exists(select 1 from auth.users u join private.site_block_keys k on
      (k.kind='email' and u.email_confirmed_at is not null and k.value=lower(u.email))
      or (k.kind='phone' and u.phone_confirmed_at is not null and k.value=public.normalize_contact('phone',u.phone))
      where u.id=_buyer)
$$;
revoke all on function public.worker_site_denied(inet,text,uuid) from public,anon,authenticated;
grant execute on function public.worker_site_denied(inet,text,uuid) to service_role;

create function private.guard_site_blocked_order() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists(select 1 from private.site_block_keys where (kind,value) in
    (('email',public.normalize_contact('email',new.contact_email)),
     ('phone',public.normalize_contact('phone',new.contact_phone)),('account',new.user_id::text))) then
    raise exception '暂时无法下单，请联系客服';
  end if;
  return new;
end $$;
revoke all on function private.guard_site_blocked_order() from public,anon,authenticated;
create trigger guard_site_blocked_order before insert on public.orders
for each row execute function private.guard_site_blocked_order();
