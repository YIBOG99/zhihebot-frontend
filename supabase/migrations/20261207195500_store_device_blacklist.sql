create table public.store_order_devices (
  order_id text primary key references public.orders(id) on delete cascade,
  device_hash text not null check (device_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now()
);
create index store_order_devices_recent on public.store_order_devices(created_at desc, order_id);
alter table public.store_order_devices enable row level security;
revoke all on public.store_order_devices from public, anon, authenticated;
grant select on public.store_order_devices to authenticated;
create policy admin_read_store_order_devices on public.store_order_devices for select to authenticated
using ((select public.has_role(auth.uid(),'admin')));

create table public.store_device_blocks (
  device_hash text primary key check (device_hash ~ '^[a-f0-9]{64}$'),
  reason text not null default '' check (length(reason)<=300),
  created_at timestamptz not null default now(),
  created_by uuid not null default auth.uid()
);
alter table public.store_device_blocks enable row level security;
revoke all on public.store_device_blocks from public, anon, authenticated;
grant select, insert, delete on public.store_device_blocks to authenticated;
create policy admin_manage_store_device_blocks on public.store_device_blocks for all to authenticated
using ((select public.has_role(auth.uid(),'admin')))
with check ((select public.has_role(auth.uid(),'admin')) and created_by=auth.uid());

create function public.worker_purchase_blocked(_ip inet,_buyer uuid,_device text,_order_id text default null)
returns boolean language sql stable security definer set search_path='' as $$
  select _ip is null or _device is null or _device !~ '^[a-f0-9]{64}$'
  or private.store_access_blocked(_ip,_buyer)
  or exists(select 1 from public.store_device_blocks where device_hash=_device)
  or exists(select 1 from public.orders o where o.id=_order_id and (
    private.store_access_blocked(null,o.user_id) or exists(
      select 1 from public.store_order_devices d join public.store_device_blocks b using(device_hash) where d.order_id=o.id
    )
  ))
$$;

create function public.worker_create_order_with_device(
  _buyer uuid,_id text,_product_id text,_quantity integer,_email text,_phone text,_lookup_hash text,_note text,
  _amount numeric,_coupon text,_ip inet,_country text,_region text,_city text,_device text
) returns table(ok boolean,order_id text,message text,discount numeric,channel_fee numeric,expires_at timestamptz)
language plpgsql security definer set search_path='' as $$
declare r record;
begin
  if public.worker_purchase_blocked(_ip,_buyer,_device,_id) then
    return query select false,null::text,'暂时无法下单，请联系客服'::text,null::numeric,null::numeric,null::timestamptz;
    return;
  end if;
  select * into r from public.create_order_for_checkout(_buyer,_id,_product_id,_quantity,_email,_phone,
    _lookup_hash,_note,_amount,_coupon,_ip,_country,_region,_city);
  if r.ok then
    insert into public.store_order_devices(order_id,device_hash) values (r.order_id,_device)
    on conflict on constraint store_order_devices_pkey do nothing;
  end if;
  return query select r.ok,r.order_id,r.message,r.discount,r.channel_fee,r.expires_at;
end;
$$;
revoke all on function public.worker_purchase_blocked(inet,uuid,text,text),
 public.worker_create_order_with_device(uuid,text,text,integer,text,text,text,text,numeric,text,inet,text,text,text,text)
 from public,anon,authenticated;
grant execute on function public.worker_purchase_blocked(inet,uuid,text,text),
 public.worker_create_order_with_device(uuid,text,text,integer,text,text,text,text,numeric,text,inet,text,text,text,text)
 to service_role;
