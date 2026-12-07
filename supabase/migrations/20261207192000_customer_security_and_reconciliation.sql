create table public.store_access_blocks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  ip inet,
  reason text not null default '' check (length(reason)<=300),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  check (num_nonnulls(user_id,ip)=1),
  check (ip is null or masklen(ip)=case family(ip) when 4 then 32 else 128 end),
  unique (user_id),
  unique (ip)
);
alter table public.store_access_blocks enable row level security;
revoke all on public.store_access_blocks from public,anon,authenticated;
grant select,insert,delete on public.store_access_blocks to authenticated;
create policy admin_access_blocks on public.store_access_blocks for all to authenticated
using (public.has_role(auth.uid(),'admin')) with check (
  public.has_role(auth.uid(),'admin')
  and (user_id is null or not public.has_role(user_id,'admin'))
  and created_by=auth.uid()
);

create function private.store_access_blocked(_ip inet,_buyer uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.store_access_blocks where ip=_ip or user_id=_buyer)
$$;
revoke all on function private.store_access_blocked(inet,uuid) from public,anon,authenticated;

create function public.worker_store_access_blocked(_ip inet,_buyer uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select private.store_access_blocked(_ip,_buyer)
$$;
revoke all on function public.worker_store_access_blocked(inet,uuid) from public,anon,authenticated;
grant execute on function public.worker_store_access_blocked(inet,uuid) to service_role;

create function public.worker_customer_operation(_operation text,_ip inet,_buyer uuid,_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if _ip is null or private.store_access_blocked(_ip,_buyer) then
    return jsonb_build_object('blocked',true);
  end if;
  if _operation='lookup' then
    if exists(select 1 from public.orders where id=_input->>'_order_id' and private.store_access_blocked(null,user_id))
    then return jsonb_build_object('data',null); end if;
    return jsonb_build_object('data',public.fresh_order_lookup(_input->>'_order_id',_input->>'_contact',_input->>'_password_hash'));
  end if;
  if _buyer is null then return jsonb_build_object('error','请先登录'); end if;
  if _operation='orders' then
    return jsonb_build_object('data',(select coalesce(jsonb_agg(
      (to_jsonb(o)-'lookup_password_hash'-'lookup_fail_count'-'lookup_locked_until') ||
      jsonb_build_object('zpay_transactions', (
        select jsonb_build_object('provider_order_no',t.provider_order_no,'provider_trade_no',t.provider_trade_no)
        from public.zpay_transactions t where t.order_id=o.id
      )) order by o.created_at desc,o.id),'[]'::jsonb) from (
        select * from public.orders where user_id=_buyer
          and (_input->>'_order_id' is null or id=_input->>'_order_id')
        order by created_at desc,id limit 1000
      ) o));
  end if;
  perform set_config('request.jwt.claim.sub',_buyer::text,true);
  if _operation='recharge' then
    return jsonb_build_object('data',public.create_wallet_recharge((_input->>'_amount')::numeric));
  elsif _operation='balance' then
    return jsonb_build_object('data',public.order_pay_with_balance(_input->>'_order_id'));
  end if;
  raise exception 'Invalid operation';
exception when raise_exception then
  if _operation='recharge' then return jsonb_build_object('error',sqlerrm); end if;
  raise;
end;
$$;
revoke all on function public.worker_customer_operation(text,inet,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.worker_customer_operation(text,inet,uuid,jsonb) to service_role;

create function public.admin_customers(_search text,_offset integer)
returns table(id uuid,username text,email text,phone text,created_at timestamptz,last_sign_in_at timestamptz,
  verified_at timestamptz,balance numeric,block_id uuid,is_admin boolean)
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.has_role(auth.uid(),'admin') then raise exception 'admin required' using errcode='42501'; end if;
  return query select u.id,p.username::text,u.email::text,coalesce(p.contact_phone,u.phone)::text,
    u.created_at,u.last_sign_in_at,u.email_confirmed_at,coalesce(w.available_balance,0),b.id,public.has_role(u.id,'admin')
    from auth.users u left join public.profiles p on p.id=u.id
    left join public.user_wallets w on w.user_id=u.id
    left join public.store_access_blocks b on b.user_id=u.id
    where coalesce(_search,'')='' or strpos(lower(concat_ws(' ',u.id,p.username,u.email,p.contact_phone,u.phone)),lower(left(_search,150)))>0
    order by u.created_at desc,u.id limit 31 offset greatest(coalesce(_offset,0),0);
end;
$$;

create function public.admin_customer_detail(_id uuid,_offset integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not public.has_role(auth.uid(),'admin') then raise exception 'admin required' using errcode='42501'; end if;
  return jsonb_build_object(
    'recharged',coalesce((select total_recharged from public.user_wallets where user_id=_id),0),
    'spent',coalesce((select total_spent from public.user_wallets where user_id=_id),0),
    'orders',coalesce((select jsonb_agg(to_jsonb(history) order by history.created_at desc,history.id)
      from (select o.id,o.product_snapshot->>'title' as title,o.amount,o.status,o.payment_status,o.payment_method,o.created_at,o.quantity
        from public.orders o where user_id=_id order by o.created_at desc,o.id limit 31 offset greatest(coalesce(_offset,0),0)) history),'[]'::jsonb)
  );
end;
$$;
revoke all on function public.admin_customers(text,integer),public.admin_customer_detail(uuid,integer) from public,anon,authenticated;
grant execute on function public.admin_customers(text,integer),public.admin_customer_detail(uuid,integer) to authenticated;

alter table public.orders enable row level security;
create function public.store_account_can_read_orders()
returns boolean language sql stable security definer set search_path='' as $$
  select not private.store_access_blocked(null,auth.uid())
$$;
revoke all on function public.store_account_can_read_orders() from public,anon,authenticated;
grant execute on function public.store_account_can_read_orders() to authenticated;
create policy blocked_accounts_cannot_read_orders on public.orders as restrictive for select to authenticated
using ((select public.store_account_can_read_orders()));

-- Enforce payment evidence at the database boundary before any new completion.
create function private.require_order_payment_evidence()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.status is distinct from 'completed' then return new; end if;
  if tg_op='UPDATE' and old.status='completed' and old.card_secret is not distinct from new.card_secret
    and old.delivery_text is not distinct from new.delivery_text then return new; end if;
  if new.payment_status='confirmed' and new.paid_at is not null and (
    (new.payment_method='balance' and exists (
      select 1 from public.wallet_transactions w where w.order_id=new.id and w.user_id=new.user_id
        and w.kind='spend' and w.amount=-new.amount
    )) or exists (
      select 1 from public.zpay_transactions t where t.order_id=new.id and t.state in ('paid','settled')
        and t.paid_at is not null and t.provider_trade_no=new.payment_ref and t.amount=new.amount
        and new.payment_method='zpay_'||t.channel
    )
  ) then return new; end if;
  raise exception '缺少已核验的付款流水，已拦截交付' using errcode='23514';
end;
$$;
revoke all on function private.require_order_payment_evidence() from public,anon,authenticated;
create trigger require_order_payment_evidence before insert or update of status,card_secret,delivery_text on public.orders
for each row execute function private.require_order_payment_evidence();
