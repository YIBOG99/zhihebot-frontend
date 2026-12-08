create or replace function public.usdt_open_quote(_order text,_network text,_buyer uuid,_hash text,_rate numeric,_recipient text)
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
 if exists(select 1 from public.site_settings where key='checkout_channels' and coalesce(value->('usdt_'||_network)->>'enabled',value->'usdt'->>'enabled')='false')
 then return null; end if;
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
