create function public.admin_optimize_sku(_category text default null)
returns integer
language plpgsql security definer set search_path='' as $$
declare changed integer;
begin
  if not public.has_role(auth.uid(),'admin') then
    raise exception 'admin required' using errcode='42501';
  end if;
  if _category is not null and not exists (
    select 1 from public.categories where slug=_category
  ) then
    raise exception '商品专区不存在' using errcode='22023';
  end if;

  with ranked as (
    select id, row_number() over (
      partition by category_slug order by price asc nulls last, id
    ) * 10 as position
    from public.products where _category is null or category_slug=_category
  )
  update public.products p set sort_order=r.position, updated_at=now()
  from ranked r where p.id=r.id and p.sort_order is distinct from r.position;

  get diagnostics changed = row_count;
  return changed;
end;
$$;
revoke all on function public.admin_optimize_sku(text) from public, anon, authenticated;
grant execute on function public.admin_optimize_sku(text) to authenticated;
