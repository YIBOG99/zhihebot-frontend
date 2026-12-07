create table public.user_wallets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id),
  available_balance numeric(12,2) not null default 0 check (available_balance >= 0),
  frozen_amount numeric(12,2) not null default 0 check (frozen_amount >= 0),
  total_recharged numeric(12,2) not null default 0 check (total_recharged >= 0),
  total_spent numeric(12,2) not null default 0 check (total_spent >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.wallet_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id),
  order_id text references public.orders(id),
  kind text not null,
  amount numeric(12,2) not null,
  balance_after numeric(12,2) not null check (balance_after >= 0),
  note text,
  ref text,
  created_at timestamptz not null default now()
);
create index wallet_transactions_user_recent on public.wallet_transactions(user_id,created_at desc,id);
alter table public.user_wallets enable row level security;
alter table public.wallet_transactions enable row level security;
revoke all on public.user_wallets,public.wallet_transactions from public,anon,authenticated;
grant select on public.user_wallets,public.wallet_transactions to authenticated;
create policy wallet_read_own on public.user_wallets for select to authenticated using ((select auth.uid())=user_id);
create policy wallet_transactions_read_own on public.wallet_transactions for select to authenticated using ((select auth.uid())=user_id);

create function public.my_wallet() returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  viewer uuid := auth.uid();
  wallet public.user_wallets%rowtype;
  history jsonb;
begin
  if viewer is null then raise exception 'login required' using errcode='42501'; end if;
  select * into wallet from public.user_wallets where user_id=viewer;
  select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc,t.id),'[]'::jsonb) into history
  from (select id,kind,amount,balance_after,order_id,note,created_at from public.wallet_transactions
        where user_id=viewer order by created_at desc,id limit 20) t;
  return jsonb_build_object('available',coalesce(wallet.available_balance,0),'frozen',coalesce(wallet.frozen_amount,0),
    'total_recharged',coalesce(wallet.total_recharged,0),'total_spent',coalesce(wallet.total_spent,0),'transactions',history);
end;
$$;
revoke execute on function public.my_wallet() from public,anon;
grant execute on function public.my_wallet() to authenticated;

create function public.order_customer_cancel(_order_id text) returns text
language plpgsql security definer set search_path='' as $$
declare o public.orders%rowtype; viewer uuid := auth.uid();
begin
  if viewer is null then return '请先登录'; end if;
  select * into o from public.orders where id=_order_id and user_id=viewer for update;
  if not found then return '订单不存在'; end if;
  if o.status='closed' and o.close_reason='customer_cancel' then return null; end if;
  if o.paid_at is not null or o.payment_ref is not null or o.payment_status='confirmed' or o.card_secret is not null
    or exists(select 1 from public.zpay_transactions where order_id=o.id) then
    return '订单已进入支付流程，请先查看付款结果。';
  end if;
  if o.status is distinct from 'pending_payment' then return '当前订单状态无法取消，请刷新后查看。'; end if;
  update public.orders set status='closed',payment_status='cancelled',close_reason='customer_cancel',updated_at=now(),
    timeline=coalesce(timeline,'[]'::jsonb)||jsonb_build_array(jsonb_build_object('at',now(),'label','客户取消订单'))
    where id=o.id;
  return null;
end;
$$;
revoke execute on function public.order_customer_cancel(text) from public,anon;
grant execute on function public.order_customer_cancel(text) to authenticated;

create policy customer_read_own_zpay_transaction on public.zpay_transactions for select to authenticated
  using (exists(select 1 from public.orders o where o.id=order_id and o.user_id=(select auth.uid())));
