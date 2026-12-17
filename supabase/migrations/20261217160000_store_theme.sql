create table private.store_theme (
 singleton boolean primary key default true check(singleton),
 mode text not null default 'night' check(mode in ('day','night','auto')),
 starts text not null default '07:00' check(starts ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
 ends text not null default '19:00' check(ends ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and starts<>ends),
 secret_hash text,
 retry_after timestamptz,
 changed_by uuid, changed_at timestamptz
);
alter table private.store_theme enable row level security;
revoke all on private.store_theme from public, anon, authenticated;
insert into private.store_theme default values;

create function public.read_store_theme() returns jsonb language sql security definer set search_path='' as $$
 select jsonb_build_object('mode',mode,'start',starts,'end',ends,'now',floor(extract(epoch from clock_timestamp())*1000))
 from private.store_theme where singleton;
$$;
create function public.save_store_theme(_mode text,_start text,_end text,_password text)
returns text language plpgsql security definer set search_path='' as $$
declare t private.store_theme;
begin
 if not exists(select 1 from public.user_roles where user_id=auth.uid() and role='admin') then
   raise insufficient_privilege;
 end if;
 select * into strict t from private.store_theme where singleton for update;
 if t.retry_after>clock_timestamp() then return 'wait'; end if;
 if t.secret_hash is null or _password is null or octet_length(_password) not between 1 and 72
    or extensions.crypt(_password,t.secret_hash) is distinct from t.secret_hash then
   update private.store_theme set retry_after=clock_timestamp()+interval '5 seconds' where singleton;
   return 'invalid';
 end if;
 update private.store_theme set mode=_mode,starts=_start,ends=_end,retry_after=null,
   changed_by=auth.uid(),changed_at=clock_timestamp() where singleton;
 return 'ok';
end;
$$;
revoke all on function public.save_store_theme(text,text,text,text),public.read_store_theme() from public, anon, authenticated;
grant execute on function public.read_store_theme() to anon, authenticated;
grant execute on function public.save_store_theme(text,text,text,text) to authenticated;
