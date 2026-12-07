create function public.zpay_claim_return_check(_provider_order_no text) returns boolean
language sql set search_path='' as $$
 with claimed as (
  update public.zpay_transactions set last_checked_at=now()
  where provider_order_no=_provider_order_no and state='created'
   and created_at>now()-interval '7 days'
   and (last_checked_at is null or last_checked_at<=now()-interval '30 seconds')
  returning 1
 )
 select exists(select 1 from claimed);
$$;
revoke execute on function public.zpay_claim_return_check(text) from public,anon,authenticated;
grant execute on function public.zpay_claim_return_check(text) to service_role;
grant select on public.zpay_transactions to authenticated;
create policy admin_read_zpay_transactions on public.zpay_transactions for select to authenticated using(public.has_role(auth.uid(),'admin'));
