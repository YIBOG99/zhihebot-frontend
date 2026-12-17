create table private.usdt_wallets (
 network text primary key check(network in ('polygon','tron')),
 address text not null check(case network when 'polygon' then address ~ '^0x[0-9a-fA-F]{40}$'
 else address ~ '^T[1-9A-HJ-NP-Za-km-z]{33}$' end),
 updated_at timestamptz not null default now()
);
alter table private.usdt_wallets enable row level security;
revoke all on private.usdt_wallets from public, anon, authenticated;
insert into private.usdt_wallets(network,address) values
 ('polygon','0xabd616cb63d86a4904a761343c434c5d41f9cd13'),
 ('tron','TQYdpZKzUCrbGpuPgjrTerKwG5pAbapQtr');

create function public.worker_usdt_wallets(_network text default null, _previous text default null, _address text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if _network is not null then
  update private.usdt_wallets set address=_address, updated_at=now()
    where network=_network and address=_previous;
  if not found then return null; end if;
 end if;
 return (select jsonb_object_agg(network,address) from private.usdt_wallets);
end;
$$;
revoke all on function public.worker_usdt_wallets(text,text,text) from public,anon,authenticated;
grant execute on function public.worker_usdt_wallets(text,text,text) to service_role;
