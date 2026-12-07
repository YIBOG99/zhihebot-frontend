-- Supabase may grant anon EXECUTE explicitly when creating public functions.
revoke execute on function public.admin_dashboard(integer),
 public.customer_block(text,text,text), public.customer_unblock(uuid),
 public.admin_suspect_buyers(integer), public.rate_limit_whitelist_add(text,text,text),
 public.rate_limit_whitelist_remove(uuid) from public, anon;
revoke execute on function public.normalize_contact(text,text) from public,anon,authenticated;
revoke all on public.blocked_customers,public.rate_limit_whitelist,public.rate_limit_blocks from public,anon;
