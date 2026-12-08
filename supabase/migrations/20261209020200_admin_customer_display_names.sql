create or replace function public.admin_customers(_search text,_offset integer)
returns table(id uuid,username text,email text,phone text,created_at timestamptz,last_sign_in_at timestamptz,
  verified_at timestamptz,balance numeric,block_id uuid,is_admin boolean)
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.has_role(auth.uid(),'admin') then raise exception 'admin required' using errcode='42501'; end if;
  return query select u.id,coalesce(
      names.nickname,
      case when names.profile_name !~* '^u_[[:xdigit:]]{32}$' then names.profile_name end,
      case when names.signup_name !~* '^u_[[:xdigit:]]{32}$' then names.signup_name end,
      nullif(u.email::text,''), nullif(coalesce(p.contact_phone,u.phone),''), '未设置昵称'
    ),u.email::text,coalesce(p.contact_phone,u.phone)::text,
    u.created_at,u.last_sign_in_at,u.email_confirmed_at,coalesce(w.available_balance,0),b.id,public.has_role(u.id,'admin')
    from auth.users u left join public.profiles p on p.id=u.id
    left join public.user_wallets w on w.user_id=u.id
    left join public.store_access_blocks b on b.user_id=u.id
    cross join lateral (select
      nullif(btrim(u.raw_user_meta_data->>'display_name'),'') as nickname,
      nullif(btrim(p.username),'') as profile_name,
      nullif(btrim(u.raw_user_meta_data->>'username'),'') as signup_name
    ) names
    where coalesce(_search,'')='' or strpos(lower(concat_ws(' ',u.id,names.nickname,names.profile_name,names.signup_name,u.email,p.contact_phone,u.phone)),lower(left(_search,150)))>0
    order by u.created_at desc,u.id limit 31 offset greatest(coalesce(_offset,0),0);
end;
$$;
