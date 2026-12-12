alter table public.products add column archived_at timestamptz,
  add constraint archived_products_off_sale check (archived_at is null or is_active is false);

create function public.admin_archive_product(_id text) returns integer
language plpgsql security definer set search_path='' as $$
declare detached integer;
begin
  if public.has_role(auth.uid(),'admin') is not true then raise exception '仅管理员可删除商品'; end if;
  update public.products set archived_at=now(), updated_at=now(), is_active=false, is_hot=false, parent_code=null
    where id=_id and archived_at is null;
  if not found then raise exception '商品已删除或不存在，请刷新列表'; end if;
  update public.products set parent_code=null, is_active=false, updated_at=now()
    where parent_code=_id and archived_at is null;
  get diagnostics detached=row_count;
  return detached;
end $$;
revoke all on function public.admin_archive_product(text) from public,anon;
grant execute on function public.admin_archive_product(text) to authenticated;
